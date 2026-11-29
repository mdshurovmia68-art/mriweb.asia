import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  Bytes,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  initializeFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  getStorage,
  ref,
  uploadBytesResumable,
  UploadTask,
} from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = initializeFirestore(
  app,
  { experimentalAutoDetectLongPolling: true },
  firebaseConfig.firestoreDatabaseId
);
export const auth = getAuth(app);
export const storage = getStorage(app);

// Prevent 10-minute silent 0% stalls when Firebase Storage bucket is not yet provisioned
storage.maxUploadRetryTime = 10000;
storage.maxOperationRetryTime = 10000;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_STORAGE_BUCKET = firebaseConfig.storageBucket;
export const MEDIA_URL_PREFIX = 'media://';

export interface UploadProgressInfo {
  percent: number;
  bytesTransferred: number;
  totalBytes: number;
}

export interface CancellableUpload {
  promise: Promise<string>;
  cancel: () => void;
}

export type StorageBucketStatus = 'ready' | 'not-activated' | 'unknown';

let cachedBucketStatus: { status: StorageBucketStatus; checkedAt: number } | null = null;

export async function checkStorageBucketStatus(force = false): Promise<StorageBucketStatus> {
  if (!FIREBASE_STORAGE_BUCKET) return 'not-activated';
  const ttl = cachedBucketStatus?.status === 'not-activated' ? 300000 : 30000;
  if (!force && cachedBucketStatus && Date.now() - cachedBucketStatus.checkedAt < ttl) {
    return cachedBucketStatus.status;
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 4000) : null;
  try {
    const res = await fetch(
      `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
        FIREBASE_STORAGE_BUCKET
      )}/o?maxResults=1`,
      { method: 'GET', signal: controller?.signal }
    );
    const status: StorageBucketStatus = res.status === 404 ? 'not-activated' : 'ready';
    cachedBucketStatus = { status, checkedAt: Date.now() };
    return status;
  } catch {
    return cachedBucketStatus?.status ?? 'unknown';
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

function inferExtension(file: File, kind: 'image' | 'video'): string {
  const nameMatch = file.name.match(/\.([a-zA-Z0-9]{2,5})$/);
  if (nameMatch?.[1]) return `.${nameMatch[1].toLowerCase()}`;
  const mime = file.type.toLowerCase();
  if (kind === 'image') {
    if (mime.includes('png')) return '.png';
    if (mime.includes('webp')) return '.webp';
    if (mime.includes('gif')) return '.gif';
    return '.jpg';
  }
  if (mime.includes('webm')) return '.webm';
  if (mime.includes('quicktime')) return '.mov';
  return '.mp4';
}

function inferContentType(file: File, kind: 'image' | 'video'): string {
  if (file.type && (file.type.startsWith('image/') || file.type.startsWith('video/'))) {
    return file.type;
  }
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (kind === 'image') {
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'gif') return 'image/gif';
    return 'image/jpeg';
  }
  if (ext === 'webm') return 'video/webm';
  if (ext === 'mov') return 'video/quicktime';
  return 'video/mp4';
}

export function isValidImageFile(file: File): boolean {
  return (
    file.type.startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name)
  );
}

export function isValidVideoFile(file: File): boolean {
  return (
    file.type.startsWith('video/') ||
    /\.(mp4|mov|webm|m4v|mkv|avi|3gp)$/i.test(file.name)
  );
}

export function isFirebaseStorageUrl(url?: string): boolean {
  if (!url) return false;
  return (
    url.includes('firebasestorage.googleapis.com') ||
    url.includes('firebasestorage.app') ||
    url.startsWith('gs://')
  );
}

export function isMediaAssetUrl(url?: string): boolean {
  return Boolean(url && url.startsWith(MEDIA_URL_PREFIX) && url.length > MEDIA_URL_PREFIX.length);
}

export function isManagedMediaUrl(url?: string): boolean {
  return isFirebaseStorageUrl(url) || isMediaAssetUrl(url);
}

const mediaDataCache = new Map<string, string>();
const pendingMediaReads = new Map<string, Promise<string>>();
const mediaProgressSubscribers = new Map<string, Set<(percent: number) => void>>();

export function invalidateMediaCache(url?: string) {
  if (!isMediaAssetUrl(url)) return;
  const mediaId = url!.slice(MEDIA_URL_PREFIX.length).trim();
  if (!mediaId) return;
  const cached = mediaDataCache.get(mediaId);
  if (cached && cached.startsWith('blob:')) {
    URL.revokeObjectURL(cached);
  }
  mediaDataCache.delete(mediaId);
}

async function getDocWithRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < attempts - 1) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

export async function resolveMediaDataUrl(
  url: string,
  onProgress?: (percent: number) => void
): Promise<string> {
  if (!isMediaAssetUrl(url)) return url;
  const mediaId = url.slice(MEDIA_URL_PREFIX.length).trim();
  if (!mediaId) return '';

  const cached = mediaDataCache.get(mediaId);
  if (cached) {
    onProgress?.(100);
    return cached;
  }

  let subscribers = mediaProgressSubscribers.get(mediaId);
  if (!subscribers) {
    subscribers = new Set();
    mediaProgressSubscribers.set(mediaId, subscribers);
  }
  if (onProgress) {
    subscribers.add(onProgress);
  }

  const notifyProgress = (pct: number) => {
    const subs = mediaProgressSubscribers.get(mediaId);
    if (!subs) return;
    subs.forEach((cb) => cb(pct));
  };

  const existingRead = pendingMediaReads.get(mediaId);
  if (existingRead) {
    return existingRead.finally(() => {
      if (onProgress) {
        mediaProgressSubscribers.get(mediaId)?.delete(onProgress);
      }
    });
  }

  const readPromise = (async () => {
    try {
      notifyProgress(2);
      const snap = await getDocWithRetry(() => getDoc(doc(db, 'mediaFiles', mediaId)));
      if (!snap.exists()) return '';
      const data = snap.data();
      const dataUrl = data?.dataUrl;
      if (typeof dataUrl === 'string' && dataUrl.length > 0) {
        mediaDataCache.set(mediaId, dataUrl);
        notifyProgress(100);
        return dataUrl;
      }

      const chunkCount = typeof data?.chunkCount === 'number' ? data.chunkCount : 0;
      if (chunkCount > 0) {
        const parts: Uint8Array[] = new Array(chunkCount);
        const batchSize = 8;
        let completedChunks = 0;
        for (let start = 0; start < chunkCount; start += batchSize) {
          const end = Math.min(chunkCount, start + batchSize);
          const indices = Array.from({ length: end - start }, (_, k) => start + k);
          await Promise.all(
            indices.map(async (idx) => {
              const chunkSnap = await getDocWithRetry(() =>
                getDoc(doc(db, 'mediaFiles', mediaId, 'chunks', String(idx)))
              );
              if (!chunkSnap.exists()) {
                throw new Error(`Missing media chunk ${idx}`);
              }
              const rawBytes = chunkSnap.data()?.data;
              if (rawBytes && typeof rawBytes.toUint8Array === 'function') {
                parts[idx] = rawBytes.toUint8Array();
              } else if (rawBytes instanceof Uint8Array) {
                parts[idx] = rawBytes;
              } else {
                throw new Error(`Invalid media chunk ${idx}`);
              }
              completedChunks += 1;
              notifyProgress(Math.min(99, Math.max(5, Math.round((completedChunks / chunkCount) * 95) + 4)));
            })
          );
        }
        const rawMime = typeof data?.mimeType === 'string' ? data.mimeType : 'video/mp4';
        const playableMime = rawMime === 'video/quicktime' ? 'video/mp4' : rawMime;
        const blob = new Blob(parts as BlobPart[], { type: playableMime });
        const objectUrl = URL.createObjectURL(blob);
        mediaDataCache.set(mediaId, objectUrl);
        notifyProgress(100);
        return objectUrl;
      }

      return '';
    } finally {
      pendingMediaReads.delete(mediaId);
      mediaProgressSubscribers.delete(mediaId);
    }
  })();

  pendingMediaReads.set(mediaId, readPromise);
  return readPromise;
}

async function loadImageElement(file: File): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('ছবিটি পড়া সম্ভব হয়নি।'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

async function compressImageToDataUrl(file: File): Promise<{
  dataUrl: string;
  mimeType: 'image/webp' | 'image/jpeg';
}> {
  const loaded = await loadImageElement(file);
  try {
    const dimensionTargets = [1080, 840, 640];
    const qualities = [0.82, 0.7, 0.56, 0.42];
    const maxAllowedChars = 880000;

    for (const maxDim of dimensionTargets) {
      const scale = Math.min(1, maxDim / Math.max(loaded.width || 1, loaded.height || 1));
      const targetW = Math.max(1, Math.round(loaded.width * scale));
      const targetH = Math.max(1, Math.round(loaded.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('ব্রাউজার ইমেজ কম্প্রেশন সমর্থন করছে না।');
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      loaded.draw(ctx, targetW, targetH);

      for (const quality of qualities) {
        const webpUrl = canvas.toDataURL('image/webp', quality);
        if (webpUrl.startsWith('data:image/webp') && webpUrl.length <= maxAllowedChars) {
          return { dataUrl: webpUrl, mimeType: 'image/webp' };
        }
        const jpegUrl = canvas.toDataURL('image/jpeg', quality);
        if (jpegUrl.startsWith('data:image/jpeg') && jpegUrl.length <= maxAllowedChars) {
          return { dataUrl: jpegUrl, mimeType: 'image/jpeg' };
        }
      }
    }

    throw new Error('ছবিটি অত্যন্ত বড়; অনুগ্রহ করে ছোট রেজোলিউশনের ছবি নির্বাচন করুন।');
  } finally {
    loaded.cleanup();
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('ফাইল পড়া যায়নি।'));
      }
    };
    reader.onerror = () => reject(new Error('ফাইল পড়া যায়নি।'));
    reader.readAsDataURL(file);
  });
}

const FIRESTORE_VIDEO_CHUNK_BYTES = 256 * 1024;
const MAX_FIRESTORE_CHUNKED_VIDEO_BYTES = 250 * 1024 * 1024;
const MAX_FIRESTORE_VIDEO_CHUNKS = 1024;
const FIRESTORE_WRITE_TIMEOUT_MS = 25000;

function normalizeVideoMimeForStorage(file: File): 'video/mp4' | 'video/webm' | 'video/quicktime' {
  const inferred = inferContentType(file, 'video').toLowerCase();
  if (inferred.includes('webm')) return 'video/webm';
  if (inferred.includes('quicktime') || /\.mov$/i.test(file.name)) return 'video/quicktime';
  return 'video/mp4';
}

function formatSizeMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(timeoutMessage) as Error & { code?: string };
      err.code = 'storage/write-timeout';
      reject(err);
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function setDocWithRetry(
  writeFn: () => Promise<void>,
  isCancelled: () => boolean,
  attempts = 4,
  timeoutMs = FIRESTORE_WRITE_TIMEOUT_MS
): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (isCancelled()) {
      const cancelErr = new Error('Upload cancelled.') as Error & { code?: string };
      cancelErr.code = 'storage/canceled';
      throw cancelErr;
    }
    try {
      await withTimeout(
        writeFn(),
        timeoutMs,
        'ইন্টারনেট স্পিড অত্যন্ত ধীর বা সংযোগ বিচ্ছিন্ন হয়েছে। ভালো 4G/Wi-Fi সংযোগে আবার চেষ্টা করুন অথবা Google Drive / YouTube লিংক দিন।'
      );
      return;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      // Do not retry deterministic permission or invalid-argument errors
      if (msg.includes('permission') || msg.includes('invalid-argument')) {
        throw err;
      }
      if (attempt < attempts - 1) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

async function cleanupPartialMediaChunks(mediaId: string, chunkIndices: number[]) {
  const batchSize = 10;
  for (let i = 0; i < chunkIndices.length; i += batchSize) {
    const slice = chunkIndices.slice(i, i + batchSize);
    await Promise.allSettled(
      slice.map((idx) => deleteDoc(doc(db, 'mediaFiles', mediaId, 'chunks', String(idx))))
    );
  }
  await Promise.allSettled([deleteDoc(doc(db, 'mediaFiles', mediaId))]);
}

async function uploadToFirestoreMediaCollection(
  file: File,
  kind: 'image' | 'video',
  onProgress: (info: UploadProgressInfo) => void,
  isCancelled: () => boolean
): Promise<string> {
  const totalBytes = file.size || 1;
  if (!auth.currentUser) {
    throw new Error('আপলোড করার জন্য অনুগ্রহ করে এডমিন অ্যাকাউন্টে লগইন করুন।');
  }

  if (kind === 'video') {
    const normalizedMime = normalizeVideoMimeForStorage(file);

    if (file.size > MAX_FIRESTORE_CHUNKED_VIDEO_BYTES) {
      const err = new Error(
        `আপনার নির্বাচিত ভিডিওটির সাইজ ${formatSizeMb(file.size)}। সরাসরি আপলোডের সর্বোচ্চ সীমা ২৫০ MB (৫–১০ মিনিটের 720p/480p MP4)। ফাইলটি একটু কমপ্রেস করে নিন অথবা Google Drive ("Anyone with the link") / YouTube লিংক দিন।`
      ) as Error & { code?: string };
      err.code = 'storage/video-needs-storage-or-link';
      throw err;
    }

    // Fast single-document path for tiny clips (< 650 KB)
    if (file.size <= 650 * 1024 && (normalizedMime === 'video/mp4' || normalizedMime === 'video/webm')) {
      onProgress({ percent: 25, bytesTransferred: Math.round(totalBytes * 0.25), totalBytes });
      const dataUrl = await readFileAsDataUrl(file);
      if (isCancelled()) {
        const cancelErr = new Error('Upload cancelled.') as Error & { code?: string };
        cancelErr.code = 'storage/canceled';
        throw cancelErr;
      }
      if (dataUrl.length <= 940000) {
        onProgress({ percent: 70, bytesTransferred: Math.round(totalBytes * 0.7), totalBytes });
        const mediaRef = doc(collection(db, 'mediaFiles'));
        await setDocWithRetry(
          () =>
            setDoc(mediaRef, {
              id: mediaRef.id,
              kind: 'video',
              mimeType: normalizedMime,
              sizeBytes: dataUrl.length,
              dataUrl,
              createdBy: auth.currentUser!.uid,
              createdAt: serverTimestamp(),
            }),
          isCancelled
        );
        mediaDataCache.set(mediaRef.id, dataUrl);
        onProgress({ percent: 100, bytesTransferred: totalBytes, totalBytes });
        return `${MEDIA_URL_PREFIX}${mediaRef.id}`;
      }
    }

    // Chunked binary Firestore upload for direct mobile videos (up to 250 MB / 5-10 min videos)
    const chunkCount = Math.max(1, Math.ceil(file.size / FIRESTORE_VIDEO_CHUNK_BYTES));
    if (chunkCount > MAX_FIRESTORE_VIDEO_CHUNKS) {
      const err = new Error(
        `আপনার ভিডিওটির সাইজ ${formatSizeMb(file.size)}। সরাসরি আপলোডের সীমা ২৫০ MB। অনুগ্রহ করে ছোট/কমপ্রেসড ফাইল নির্বাচন করুন অথবা Google Drive / YouTube লিংক দিন।`
      ) as Error & { code?: string };
      err.code = 'storage/video-needs-storage-or-link';
      throw err;
    }

    onProgress({ percent: 2, bytesTransferred: 0, totalBytes });
    const mediaRef = doc(collection(db, 'mediaFiles'));
    const uid = auth.currentUser.uid;
    let manifestCreated = false;
    const writtenChunks: number[] = [];

    try {
      await setDocWithRetry(
        () =>
          setDoc(mediaRef, {
            id: mediaRef.id,
            kind: 'video',
            mimeType: normalizedMime,
            sizeBytes: file.size,
            chunkCount,
            createdBy: uid,
            createdAt: serverTimestamp(),
          }),
        isCancelled,
        3,
        15000
      );
      manifestCreated = true;
      onProgress({ percent: 3, bytesTransferred: 0, totalBytes });

      let uploadedBytes = 0;
      const concurrency = 2;

      for (let startIdx = 0; startIdx < chunkCount; startIdx += concurrency) {
        if (isCancelled()) {
          const cancelErr = new Error('Upload cancelled.') as Error & { code?: string };
          cancelErr.code = 'storage/canceled';
          throw cancelErr;
        }

        const endIdx = Math.min(chunkCount, startIdx + concurrency);
        const batch = Array.from({ length: endIdx - startIdx }, (_, offset) => startIdx + offset);

        await Promise.all(
          batch.map(async (chunkIndex) => {
            const byteStart = chunkIndex * FIRESTORE_VIDEO_CHUNK_BYTES;
            const byteEnd = Math.min(file.size, byteStart + FIRESTORE_VIDEO_CHUNK_BYTES);
            const buffer = await file.slice(byteStart, byteEnd).arrayBuffer();
            const chunkBytes = new Uint8Array(buffer);

            await setDocWithRetry(
              () =>
                setDoc(doc(db, 'mediaFiles', mediaRef.id, 'chunks', String(chunkIndex)), {
                  index: chunkIndex,
                  data: Bytes.fromUint8Array(chunkBytes),
                  createdBy: uid,
                  createdAt: serverTimestamp(),
                }),
              isCancelled
            );
            writtenChunks.push(chunkIndex);
            uploadedBytes = Math.min(totalBytes, uploadedBytes + (byteEnd - byteStart));
            const pct = Math.min(99, Math.max(3, Math.round((uploadedBytes / totalBytes) * 96) + 3));
            onProgress({
              percent: pct,
              bytesTransferred: uploadedBytes,
              totalBytes,
            });
          })
        );
      }

      if (isCancelled()) {
        const cancelErr = new Error('Upload cancelled.') as Error & { code?: string };
        cancelErr.code = 'storage/canceled';
        throw cancelErr;
      }

      const objectUrl = URL.createObjectURL(file);
      mediaDataCache.set(mediaRef.id, objectUrl);
      onProgress({ percent: 100, bytesTransferred: totalBytes, totalBytes });
      return `${MEDIA_URL_PREFIX}${mediaRef.id}`;
    } catch (err) {
      if (manifestCreated) {
        await cleanupPartialMediaChunks(mediaRef.id, writtenChunks);
      }
      throw err;
    }
  }

  onProgress({ percent: 20, bytesTransferred: Math.round(totalBytes * 0.2), totalBytes });
  const { dataUrl, mimeType } = await compressImageToDataUrl(file);
  if (isCancelled()) {
    const cancelErr = new Error('Upload cancelled.') as Error & { code?: string };
    cancelErr.code = 'storage/canceled';
    throw cancelErr;
  }

  onProgress({ percent: 68, bytesTransferred: Math.round(totalBytes * 0.68), totalBytes });
  const mediaRef = doc(collection(db, 'mediaFiles'));
  await setDoc(mediaRef, {
    id: mediaRef.id,
    kind: 'image',
    mimeType,
    sizeBytes: dataUrl.length,
    dataUrl,
    createdBy: auth.currentUser.uid,
    createdAt: serverTimestamp(),
  });
  mediaDataCache.set(mediaRef.id, dataUrl);
  onProgress({ percent: 100, bytesTransferred: totalBytes, totalBytes });
  return `${MEDIA_URL_PREFIX}${mediaRef.id}`;
}

export function startStorageUpload(
  file: File,
  folderPath: string,
  kind: 'image' | 'video',
  onProgress: (info: UploadProgressInfo) => void
): CancellableUpload {
  let uploadTask: UploadTask | null = null;
  let cancelledManually = false;
  let stallTimer: ReturnType<typeof setTimeout> | null = null;

  const clearStallTimer = () => {
    if (stallTimer) {
      clearTimeout(stallTimer);
      stallTimer = null;
    }
  };

  const promise = new Promise<string>((resolve, reject) => {
    if (!auth.currentUser) {
      reject(new Error('আপলোড করার জন্য অনুগ্রহ করে এডমিন অ্যাকাউন্টে লগইন করুন।'));
      return;
    }

    void checkStorageBucketStatus().then(async (bucketStatus) => {
      if (cancelledManually) return;

      if (bucketStatus === 'not-activated') {
        try {
          const mediaRefUrl = await uploadToFirestoreMediaCollection(
            file,
            kind,
            onProgress,
            () => cancelledManually
          );
          resolve(mediaRefUrl);
        } catch (fallbackErr) {
          reject(fallbackErr);
        }
        return;
      }

      const baseName =
        file.name.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || kind;
      const ext = inferExtension(file, kind);
      const safeFileName = `${Date.now()}_${baseName.slice(0, 48)}${ext}`;
      const storageRef = ref(storage, `${folderPath}/${safeFileName}`);

      uploadTask = uploadBytesResumable(storageRef, file, {
        contentType: inferContentType(file, kind),
      });

      let hasProgressed = false;
      stallTimer = setTimeout(() => {
        if (!hasProgressed && uploadTask && !cancelledManually) {
          uploadTask.cancel();
          uploadTask = null;
          cachedBucketStatus = { status: 'not-activated', checkedAt: Date.now() };
          void uploadToFirestoreMediaCollection(
            file,
            kind,
            onProgress,
            () => cancelledManually
          )
            .then(resolve)
            .catch(reject);
        }
      }, 10000);

      uploadTask.on(
        'state_changed',
        (snapshot) => {
          if (snapshot.bytesTransferred > 0) {
            hasProgressed = true;
            clearStallTimer();
          }
          const total = snapshot.totalBytes || file.size || 1;
          const pct = Math.min(100, Math.round((snapshot.bytesTransferred / total) * 100));
          onProgress({
            percent: pct,
            bytesTransferred: snapshot.bytesTransferred,
            totalBytes: total,
          });
        },
        (error) => {
          clearStallTimer();
          if (cancelledManually) {
            reject(error);
            return;
          }
          const code = (error as { code?: string })?.code || '';
          if (
            code.includes('bucket-not-found') ||
            code.includes('project-not-found') ||
            code.includes('retry-limit-exceeded') ||
            code.includes('unknown')
          ) {
            cachedBucketStatus = { status: 'not-activated', checkedAt: Date.now() };
            void uploadToFirestoreMediaCollection(
              file,
              kind,
              onProgress,
              () => cancelledManually
            )
              .then(resolve)
              .catch(reject);
            return;
          }
          reject(error);
        },
        async () => {
          clearStallTimer();
          try {
            if (!uploadTask) {
              reject(new Error('Upload task missing.'));
              return;
            }
            const downloadUrl = await getDownloadURL(uploadTask.snapshot.ref);
            resolve(downloadUrl);
          } catch (err) {
            reject(err);
          }
        }
      );
    });
  });

  return {
    promise,
    cancel: () => {
      cancelledManually = true;
      clearStallTimer();
      if (uploadTask) {
        uploadTask.cancel();
      }
    },
  };
}

export function uploadStorageFile(
  file: File,
  folderPath: string,
  onProgress: (percent: number) => void
): Promise<string> {
  const kind = isValidVideoFile(file) ? 'video' : 'image';
  return startStorageUpload(file, folderPath, kind, (info) => onProgress(info.percent)).promise;
}

export function uploadCourseVideo(
  file: File,
  folder: string,
  onProgress: (percent: number) => void
): Promise<string> {
  return startStorageUpload(file, `course-videos/${folder}`, 'video', (info) =>
    onProgress(info.percent)
  ).promise;
}

export function uploadImageAsset(
  file: File,
  category: 'course-thumbnails' | 'announcements' | 'posters' | 'daily-posts' | 'category-images',
  onProgress: (percent: number) => void
): Promise<string> {
  return startStorageUpload(file, category, 'image', (info) => onProgress(info.percent)).promise;
}

export async function deleteStorageFileByUrl(url?: string): Promise<boolean> {
  if (!url) return false;
  if (isMediaAssetUrl(url)) {
    const mediaId = url.slice(MEDIA_URL_PREFIX.length).trim();
    if (!mediaId) return false;
    const cachedUrl = mediaDataCache.get(mediaId);
    if (cachedUrl && cachedUrl.startsWith('blob:')) {
      URL.revokeObjectURL(cachedUrl);
    }
    mediaDataCache.delete(mediaId);
    const mediaRef = doc(db, 'mediaFiles', mediaId);
    try {
      const snap = await getDoc(mediaRef);
      const chunkCount =
        snap.exists() && typeof snap.data()?.chunkCount === 'number'
          ? (snap.data()!.chunkCount as number)
          : 0;
      if (chunkCount > 0) {
        const batchSize = 10;
        for (let start = 0; start < chunkCount; start += batchSize) {
          const end = Math.min(chunkCount, start + batchSize);
          await Promise.allSettled(
            Array.from({ length: end - start }, (_, k) =>
              deleteDoc(doc(db, 'mediaFiles', mediaId, 'chunks', String(start + k)))
            )
          );
        }
      }
    } catch {
      // Proceed to delete parent manifest even if manifest lookup failed
    }
    await deleteDoc(mediaRef);
    return true;
  }
  if (!isFirebaseStorageUrl(url)) return false;
  try {
    const fileRef = ref(storage, url);
    await deleteObject(fileRef);
    return true;
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'storage/object-not-found') {
      return false;
    }
    throw err;
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isStoragePermissionError(err: unknown): boolean {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    code.includes('unauthorized') ||
    code.includes('unauthenticated') ||
    code.includes('bucket-not-found') ||
    code.includes('project-not-found') ||
    msg.includes('storage/unauthorized') ||
    msg.includes('storage/bucket-not-found') ||
    msg.includes('not activated') ||
    msg.includes('permission denied')
  );
}

export async function testFirestoreConnection(): Promise<string | null> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return null;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline') || msg.includes('unavailable')) {
      return 'Firebase Firestore সার্ভারের সাথে সংযোগ স্থাপন করা যাচ্ছে না। অনুগ্রহ করে ইন্টারনেট সংযোগ পরীক্ষা করুন।';
    }
    return null;
  }
}

void testFirestoreConnection();
