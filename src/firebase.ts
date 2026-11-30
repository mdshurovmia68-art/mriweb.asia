import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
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

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);

// Prevent long silent stalls when Firebase Storage bucket is not yet provisioned
storage.maxUploadRetryTime = 10000;
storage.maxOperationRetryTime = 10000;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';
export const FIREBASE_STORAGE_BUCKET = firebaseConfig.storageBucket;
export const MEDIA_URL_PREFIX = 'media://';

export interface UploadProgressInfo {
  percent: number;
  bytesTransferred: number;
  totalBytes: number;
  statusText?: string;
}

export interface CancellableUpload {
  promise: Promise<string>;
  cancel: () => void;
}

export type StorageBucketStatus = 'ready' | 'not-activated' | 'unknown';

const STORAGE_STATUS_CACHE_KEY = `mri_storage_status_${FIREBASE_PROJECT_ID}`;
let cachedBucketStatus: { status: StorageBucketStatus; checkedAt: number } | null = null;

function readPersistedBucketStatus(): { status: StorageBucketStatus; checkedAt: number } | null {
  try {
    const raw = localStorage.getItem(STORAGE_STATUS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { status?: StorageBucketStatus; checkedAt?: number };
    if (
      (parsed.status === 'ready' || parsed.status === 'not-activated') &&
      typeof parsed.checkedAt === 'number'
    ) {
      return { status: parsed.status, checkedAt: parsed.checkedAt };
    }
  } catch {
    // ignore storage access issues
  }
  return null;
}

function writePersistedBucketStatus(status: StorageBucketStatus) {
  if (status === 'unknown') return;
  const entry = { status, checkedAt: Date.now() };
  cachedBucketStatus = entry;
  try {
    localStorage.setItem(STORAGE_STATUS_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // ignore storage access issues
  }
}

export async function checkStorageBucketStatus(force = false): Promise<StorageBucketStatus> {
  if (!FIREBASE_STORAGE_BUCKET) return 'not-activated';
  const current = cachedBucketStatus ?? readPersistedBucketStatus();
  if (current) {
    cachedBucketStatus = current;
  }
  const ttl = current?.status === 'not-activated' ? 24 * 60 * 60 * 1000 : 5 * 60 * 1000;
  if (!force && current && Date.now() - current.checkedAt < ttl) {
    return current.status;
  }
  if (!force) {
    // Default cleanly to direct Firestore media path unless explicitly checked or marked ready
    return current?.status ?? 'not-activated';
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
  try {
    const res = await fetch(
      `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
        FIREBASE_STORAGE_BUCKET
      )}/o?maxResults=1`,
      { method: 'GET', signal: controller?.signal }
    );
    const status: StorageBucketStatus = res.status === 404 ? 'not-activated' : 'ready';
    writePersistedBucketStatus(status);
    return status;
  } catch {
    return current?.status ?? 'unknown';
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
    /\.(mp4|mov|webm|m4v|mkv|avi|3gp|mpeg|mpg|ts)$/i.test(file.name)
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

const FIRESTORE_VIDEO_CHUNK_BYTES = 512 * 1024;
const MAX_FIRESTORE_CHUNKED_VIDEO_BYTES = 250 * 1024 * 1024;
const MAX_FIRESTORE_VIDEO_CHUNKS = 1024;
const XHR_INACTIVITY_TIMEOUT_MS = 45000;
const XHR_TOTAL_TIMEOUT_MS = 120000;

function normalizeVideoMimeForStorage(file: File): 'video/mp4' | 'video/webm' | 'video/quicktime' {
  const inferred = inferContentType(file, 'video').toLowerCase();
  if (inferred.includes('webm')) return 'video/webm';
  if (inferred.includes('quicktime') || /\.mov$/i.test(file.name)) return 'video/quicktime';
  return 'video/mp4';
}

function formatSizeMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const step = 0x4000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += step) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return btoa(parts.join(''));
}

function firestoreDocResourcePath(relativeDocPath: string): string {
  return `projects/${FIREBASE_PROJECT_ID}/databases/${FIREBASE_DATABASE_ID}/documents/${relativeDocPath}`;
}

function firestoreCommitEndpoint(): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_PROJECT_ID
  )}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents:commit`;
}

type FirestoreRestError = Error & {
  code?: string;
  httpStatus?: number;
  firestoreStatus?: string;
};

function makeMediaError(message: string, code: string, httpStatus?: number, firestoreStatus?: string): FirestoreRestError {
  const err = new Error(message) as FirestoreRestError;
  err.code = code;
  if (httpStatus !== undefined) err.httpStatus = httpStatus;
  if (firestoreStatus !== undefined) err.firestoreStatus = firestoreStatus;
  return err;
}

function sendFirestoreCommitXhr(
  bodyJson: string,
  idToken: string,
  registerAbort: (abortFn: () => void) => () => void,
  onUploadBytes?: (loaded: number, total: number) => void
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;
    let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
    let totalTimer: ReturnType<typeof setTimeout> | null = null;
    let unregisterAbort: () => void = () => {};

    const cleanup = () => {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      if (totalTimer) clearTimeout(totalTimer);
      unregisterAbort();
    };

    const failWith = (err: FirestoreRestError) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const resetInactivity = () => {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      inactivityTimer = setTimeout(() => {
        try {
          xhr.abort();
        } catch {
          // ignore abort errors
        }
        failWith(
          makeMediaError(
            'ইন্টারনেট সংযোগে কোনো ডেটা যাচ্ছে না (ইনঅ্যাক্টিভিটি টাইমআউট)। ভালো 4G/Wi-Fi সংযোগে আবার চেষ্টা করুন।',
            'storage/write-timeout'
          )
        );
      }, XHR_INACTIVITY_TIMEOUT_MS);
    };

    totalTimer = setTimeout(() => {
      try {
        xhr.abort();
      } catch {
        // ignore abort errors
      }
      failWith(
        makeMediaError(
          'ইন্টারনেট স্পিড অত্যন্ত ধীর হওয়ায় আপলোড সম্পন্ন করা যায়নি। আবার চেষ্টা করুন বা Google Drive লিংক দিন।',
          'storage/write-timeout'
        )
      );
    }, XHR_TOTAL_TIMEOUT_MS);

    resetInactivity();

    unregisterAbort = registerAbort(() => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        xhr.abort();
      } catch {
        // ignore abort errors
      }
      reject(makeMediaError('Upload cancelled.', 'storage/canceled'));
    });

    xhr.open('POST', firestoreCommitEndpoint(), true);
    xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
    xhr.setRequestHeader('Content-Type', 'application/json');

    xhr.upload.onprogress = (ev) => {
      resetInactivity();
      if (onUploadBytes && ev.lengthComputable && ev.total > 0) {
        onUploadBytes(ev.loaded, ev.total);
      }
    };

    xhr.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }

      let serverStatus = '';
      let serverMessage = '';
      try {
        const parsed = JSON.parse(xhr.responseText) as {
          error?: { status?: string; message?: string; code?: number };
        };
        serverStatus = parsed?.error?.status || '';
        serverMessage = parsed?.error?.message || '';
      } catch {
        serverMessage = xhr.responseText?.slice(0, 200) || '';
      }

      if (xhr.status === 409 || serverStatus === 'ALREADY_EXISTS') {
        resolve();
        return;
      }

      const detail = serverMessage ? ` (${serverStatus || xhr.status}: ${serverMessage})` : ` (HTTP ${xhr.status})`;
      if (xhr.status === 401 || serverStatus === 'UNAUTHENTICATED') {
        failWith(makeMediaError(`লগইন সেশন মেয়াদোত্তীর্ণ${detail}`, 'auth/unauthenticated', xhr.status, serverStatus));
        return;
      }
      if (xhr.status === 403 || serverStatus === 'PERMISSION_DENIED') {
        failWith(
          makeMediaError(
            `এডমিন অ্যাকাউন্ট যাচাই হয়নি বা অনুমতি নেই${detail}`,
            'permission-denied',
            xhr.status,
            serverStatus
          )
        );
        return;
      }
      if (xhr.status === 429 || serverStatus === 'RESOURCE_EXHAUSTED' || serverMessage.toLowerCase().includes('quota')) {
        failWith(
          makeMediaError(
            `দৈনিক ফ্রি ডেটাবেস কোটা পূর্ণ হয়েছে (Quota exceeded)${detail}`,
            'resource-exhausted',
            xhr.status,
            serverStatus
          )
        );
        return;
      }
      failWith(
        makeMediaError(
          `সার্ভারে সংরক্ষণ ব্যর্থ হয়েছে${detail}`,
          `http-${xhr.status}`,
          xhr.status,
          serverStatus
        )
      );
    };

    xhr.onerror = () => {
      failWith(
        makeMediaError(
          'নেটওয়ার্ক সংযোগ পাওয়া যাচ্ছে না। মোবাইল ডেটা বা Wi-Fi যাচাই করে আবার চেষ্টা করুন।',
          'network-error'
        )
      );
    };

    xhr.onabort = () => {
      failWith(makeMediaError('Upload cancelled.', 'storage/canceled'));
    };

    xhr.send(bodyJson);
  });
}

async function commitWithRetry(
  buildPayload: () => string,
  getToken: (forceRefresh?: boolean) => Promise<string>,
  isCancelled: () => boolean,
  registerActiveAbort: (fn: () => void) => () => void,
  onUploadBytes?: (loaded: number, total: number) => void,
  attempts = 4
): Promise<void> {
  let lastError: unknown;
  let forceRefreshNext = false;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (isCancelled()) {
      throw makeMediaError('Upload cancelled.', 'storage/canceled');
    }
    try {
      const token = await getToken(forceRefreshNext);
      forceRefreshNext = false;
      await sendFirestoreCommitXhr(buildPayload(), token, registerActiveAbort, onUploadBytes);
      return;
    } catch (err) {
      lastError = err;
      const restErr = err as FirestoreRestError;
      if (isCancelled() || restErr.code === 'storage/canceled') {
        throw makeMediaError('Upload cancelled.', 'storage/canceled');
      }
      if (restErr.code === 'auth/unauthenticated') {
        forceRefreshNext = true;
      } else if (
        restErr.code === 'permission-denied' ||
        restErr.code === 'resource-exhausted' ||
        restErr.httpStatus === 400 ||
        restErr.firestoreStatus === 'INVALID_ARGUMENT'
      ) {
        throw err;
      }
      if (attempt < attempts - 1) {
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

async function cleanupPartialMediaChunks(
  mediaId: string,
  chunkIndices: number[],
  idToken?: string
) {
  try {
    const token = idToken || (await auth.currentUser?.getIdToken());
    if (token) {
      const pathsToDelete = [
        ...chunkIndices.map((idx) => firestoreDocResourcePath(`mediaFiles/${mediaId}/chunks/${idx}`)),
        firestoreDocResourcePath(`mediaFiles/${mediaId}`),
      ];
      for (let i = 0; i < pathsToDelete.length; i += 200) {
        const writes = pathsToDelete.slice(i, i + 200).map((name) => ({ delete: name }));
        await fetch(firestoreCommitEndpoint(), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ writes }),
        }).catch(() => {});
      }
      return;
    }
  } catch {
    // Fallback to SDK deletes below if REST token unavailable
  }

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
  isCancelled: () => boolean,
  registerAbort: (abortFn: () => void) => void
): Promise<string> {
  const activeUser = auth.currentUser;
  if (!activeUser) {
    throw new Error('আপলোড করার জন্য অনুগ্রহ করে এডমিন অ্যাকাউন্টে লগইন করুন।');
  }

  let cachedToken = await activeUser.getIdToken();
  const getToken = async (forceRefresh = false) => {
    if (forceRefresh) {
      cachedToken = await activeUser.getIdToken(true);
    }
    return cachedToken;
  };

  const activeAborts = new Set<() => void>();
  registerAbort(() => {
    Array.from(activeAborts).forEach((fn) => fn());
    activeAborts.clear();
  });

  const trackAbort = (fn: () => void) => {
    activeAborts.add(fn);
    return () => {
      activeAborts.delete(fn);
    };
  };

  const uid = activeUser.uid;
  const mediaId = doc(collection(db, 'mediaFiles')).id;

  if (kind === 'video') {
    if (!file.size || file.size <= 0) {
      throw makeMediaError(
        'নির্বাচিত ভিডিও ফাইলটি খালি (0 byte) অথবা মোবাইল ব্রাউজার থেকে পড়া যাচ্ছে না। অনুগ্রহ করে File Manager থেকে ফাইলটি নির্বাচন করুন।',
        'storage/empty-file'
      );
    }

    const totalBytes = file.size;
    const normalizedMime = normalizeVideoMimeForStorage(file);

    if (file.size > MAX_FIRESTORE_CHUNKED_VIDEO_BYTES) {
      throw makeMediaError(
        `আপনার নির্বাচিত ভিডিওটির সাইজ ${formatSizeMb(file.size)}। সরাসরি আপলোডের সর্বোচ্চ সীমা ২৫০ MB (৫–১০ মিনিটের 720p/480p MP4)। ফাইলটি একটু কমপ্রেস করে নিন অথবা Google Drive ("Anyone with the link") / YouTube লিংক দিন।`,
        'storage/video-needs-storage-or-link'
      );
    }

    // Fast single-document path for tiny clips (< 650 KB)
    if (file.size <= 650 * 1024 && (normalizedMime === 'video/mp4' || normalizedMime === 'video/webm')) {
      onProgress({
        percent: 20,
        bytesTransferred: Math.round(totalBytes * 0.2),
        totalBytes,
        statusText: 'ছোট ভিডিও প্রস্তুত হচ্ছে...',
      });
      const dataUrl = await readFileAsDataUrl(file);
      if (isCancelled()) {
        throw makeMediaError('Upload cancelled.', 'storage/canceled');
      }
      if (dataUrl.length <= 940000) {
        onProgress({
          percent: 50,
          bytesTransferred: Math.round(totalBytes * 0.5),
          totalBytes,
          statusText: 'ডেটাবেসে সেভ হচ্ছে...',
        });
        await commitWithRetry(
          () =>
            JSON.stringify({
              writes: [
                {
                  currentDocument: { exists: false },
                  update: {
                    name: firestoreDocResourcePath(`mediaFiles/${mediaId}`),
                    fields: {
                      id: { stringValue: mediaId },
                      kind: { stringValue: 'video' },
                      mimeType: { stringValue: normalizedMime },
                      sizeBytes: { integerValue: String(dataUrl.length) },
                      dataUrl: { stringValue: dataUrl },
                      createdBy: { stringValue: uid },
                    },
                  },
                  updateTransforms: [
                    { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                  ],
                },
              ],
            }),
          getToken,
          isCancelled,
          trackAbort,
          (loaded, total) => {
            const pct = Math.min(98, Math.max(50, Math.round((loaded / total) * 48) + 50));
            onProgress({
              percent: pct,
              bytesTransferred: Math.round((pct / 100) * totalBytes),
              totalBytes,
              statusText: 'ডেটাবেসে আপলোড হচ্ছে...',
            });
          }
        );
        mediaDataCache.set(mediaId, dataUrl);
        onProgress({ percent: 100, bytesTransferred: totalBytes, totalBytes });
        return `${MEDIA_URL_PREFIX}${mediaId}`;
      }
    }

    // Chunked binary Firestore upload via abortable REST commits (up to 250 MB / 5-10 min videos)
    const chunkCount = Math.max(1, Math.ceil(file.size / FIRESTORE_VIDEO_CHUNK_BYTES));
    if (chunkCount > MAX_FIRESTORE_VIDEO_CHUNKS) {
      throw makeMediaError(
        `আপনার ভিডিওটির সাইজ ${formatSizeMb(file.size)}। সরাসরি আপলোডের সীমা ২৫০ MB। অনুগ্রহ করে ছোট/কমপ্রেসড ফাইল নির্বাচন করুন অথবা Google Drive / YouTube লিংক দিন।`,
        'storage/video-needs-storage-or-link'
      );
    }

    onProgress({
      percent: 1,
      bytesTransferred: 0,
      totalBytes,
      statusText: `সার্ভার প্রস্তুত হচ্ছে (${chunkCount}টি খণ্ড)...`,
    });

    let manifestCreated = false;
    const writtenChunks: number[] = [];

    try {
      await commitWithRetry(
        () =>
          JSON.stringify({
            writes: [
              {
                currentDocument: { exists: false },
                update: {
                  name: firestoreDocResourcePath(`mediaFiles/${mediaId}`),
                  fields: {
                    id: { stringValue: mediaId },
                    kind: { stringValue: 'video' },
                    mimeType: { stringValue: normalizedMime },
                    sizeBytes: { integerValue: String(file.size) },
                    chunkCount: { integerValue: String(chunkCount) },
                    createdBy: { stringValue: uid },
                  },
                },
                updateTransforms: [
                  { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                ],
              },
            ],
          }),
        getToken,
        isCancelled,
        trackAbort
      );
      manifestCreated = true;

      onProgress({
        percent: 2,
        bytesTransferred: 0,
        totalBytes,
        statusText: `আপলোড শুরু হচ্ছে (০/${chunkCount} খণ্ড)...`,
      });

      let committedBytes = 0;
      let completedChunks = 0;
      let nextChunkIndex = 0;
      const inFlightBytes = new Map<number, number>();
      const concurrency = 2;

      const emitByteProgress = () => {
        let activeLoaded = 0;
        inFlightBytes.forEach((v) => {
          activeLoaded += v;
        });
        const totalTransferred = Math.min(totalBytes, committedBytes + activeLoaded);
        const pct = Math.min(99, Math.max(2, Math.round((totalTransferred / totalBytes) * 97) + 2));
        onProgress({
          percent: pct,
          bytesTransferred: totalTransferred,
          totalBytes,
          statusText: `খণ্ড ${Math.min(chunkCount, completedChunks + 1)}/${chunkCount} আপলোড হচ্ছে...`,
        });
      };

      const runWorker = async () => {
        while (true) {
          if (isCancelled()) {
            throw makeMediaError('Upload cancelled.', 'storage/canceled');
          }
          const chunkIndex = nextChunkIndex;
          nextChunkIndex += 1;
          if (chunkIndex >= chunkCount) break;

          const byteStart = chunkIndex * FIRESTORE_VIDEO_CHUNK_BYTES;
          const byteEnd = Math.min(file.size, byteStart + FIRESTORE_VIDEO_CHUNK_BYTES);
          const rawChunkLen = byteEnd - byteStart;
          const buffer = await file.slice(byteStart, byteEnd).arrayBuffer();
          const chunkBytes = new Uint8Array(buffer);
          const base64Data = uint8ArrayToBase64(chunkBytes);

          await commitWithRetry(
            () =>
              JSON.stringify({
                writes: [
                  {
                    currentDocument: { exists: false },
                    update: {
                      name: firestoreDocResourcePath(`mediaFiles/${mediaId}/chunks/${chunkIndex}`),
                      fields: {
                        index: { integerValue: String(chunkIndex) },
                        data: { bytesValue: base64Data },
                        createdBy: { stringValue: uid },
                      },
                    },
                    updateTransforms: [
                      { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                    ],
                  },
                ],
              }),
            getToken,
            isCancelled,
            trackAbort,
            (loaded, total) => {
              const ratio = total > 0 ? Math.min(1, loaded / total) : 0;
              inFlightBytes.set(chunkIndex, Math.round(rawChunkLen * ratio));
              emitByteProgress();
            }
          );

          inFlightBytes.delete(chunkIndex);
          writtenChunks.push(chunkIndex);
          completedChunks += 1;
          committedBytes = Math.min(totalBytes, committedBytes + rawChunkLen);
          emitByteProgress();
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, chunkCount) }, () => runWorker())
      );

      if (isCancelled()) {
        throw makeMediaError('Upload cancelled.', 'storage/canceled');
      }

      const objectUrl = URL.createObjectURL(file);
      mediaDataCache.set(mediaId, objectUrl);
      onProgress({
        percent: 100,
        bytesTransferred: totalBytes,
        totalBytes,
        statusText: 'আপলোড সম্পন্ন হয়েছে',
      });
      return `${MEDIA_URL_PREFIX}${mediaId}`;
    } catch (err) {
      if (manifestCreated) {
        void cleanupPartialMediaChunks(mediaId, writtenChunks, cachedToken).catch(() => {});
      }
      throw err;
    }
  }

  const totalBytes = file.size || 1;
  onProgress({
    percent: 20,
    bytesTransferred: Math.round(totalBytes * 0.2),
    totalBytes,
    statusText: 'ছবি অপটিমাইজ হচ্ছে...',
  });
  const { dataUrl, mimeType } = await compressImageToDataUrl(file);
  if (isCancelled()) {
    throw makeMediaError('Upload cancelled.', 'storage/canceled');
  }

  onProgress({
    percent: 60,
    bytesTransferred: Math.round(totalBytes * 0.6),
    totalBytes,
    statusText: 'ছবি আপলোড হচ্ছে...',
  });

  await commitWithRetry(
    () =>
      JSON.stringify({
        writes: [
          {
            currentDocument: { exists: false },
            update: {
              name: firestoreDocResourcePath(`mediaFiles/${mediaId}`),
              fields: {
                id: { stringValue: mediaId },
                kind: { stringValue: 'image' },
                mimeType: { stringValue: mimeType },
                sizeBytes: { integerValue: String(dataUrl.length) },
                dataUrl: { stringValue: dataUrl },
                createdBy: { stringValue: uid },
              },
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ],
      }),
    getToken,
    isCancelled,
    trackAbort
  );

  mediaDataCache.set(mediaId, dataUrl);
  onProgress({ percent: 100, bytesTransferred: totalBytes, totalBytes });
  return `${MEDIA_URL_PREFIX}${mediaId}`;
}

export function startStorageUpload(
  file: File,
  folderPath: string,
  kind: 'image' | 'video',
  onProgress: (info: UploadProgressInfo) => void
): CancellableUpload {
  let uploadTask: UploadTask | null = null;
  let firestoreAbort: (() => void) | null = null;
  let cancelledManually = false;
  let fellBackToFirestore = false;
  let stallTimer: ReturnType<typeof setTimeout> | null = null;

  const clearStallTimer = () => {
    if (stallTimer) {
      clearTimeout(stallTimer);
      stallTimer = null;
    }
  };

  const runFirestoreUpload = () =>
    uploadToFirestoreMediaCollection(
      file,
      kind,
      onProgress,
      () => cancelledManually,
      (abortFn) => {
        firestoreAbort = abortFn;
      }
    );

  const promise = new Promise<string>((resolve, reject) => {
    if (!auth.currentUser) {
      reject(new Error('আপলোড করার জন্য অনুগ্রহ করে এডমিন অ্যাকাউন্টে লগইন করুন।'));
      return;
    }

    void checkStorageBucketStatus().then(async (bucketStatus) => {
      if (cancelledManually) {
        reject(makeMediaError('Upload cancelled.', 'storage/canceled'));
        return;
      }

      if (bucketStatus !== 'ready') {
        try {
          const mediaRefUrl = await runFirestoreUpload();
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
          fellBackToFirestore = true;
          const taskToCancel = uploadTask;
          uploadTask = null;
          taskToCancel.cancel();
          writePersistedBucketStatus('not-activated');
          void runFirestoreUpload().then(resolve).catch(reject);
        }
      }, 8000);

      uploadTask.on(
        'state_changed',
        (snapshot) => {
          if (fellBackToFirestore) return;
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
          if (fellBackToFirestore) return;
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
            fellBackToFirestore = true;
            writePersistedBucketStatus('not-activated');
            void runFirestoreUpload().then(resolve).catch(reject);
            return;
          }
          reject(error);
        },
        async () => {
          clearStallTimer();
          if (fellBackToFirestore) return;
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
      if (firestoreAbort) {
        firestoreAbort();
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
    code === 'storage/unauthorized' ||
    code === 'storage/unauthenticated' ||
    code === 'storage/bucket-not-found' ||
    code === 'storage/project-not-found' ||
    msg.includes('storage/unauthorized') ||
    msg.includes('storage/bucket-not-found') ||
    msg.includes('not activated')
  );
}

export function formatFirestoreErrorMessage(
  err: unknown,
  fallback = 'ডেটাবেসে সংরক্ষণ ব্যর্থ হয়েছে।'
): string {
  const code = ((err as { code?: string })?.code || '').toLowerCase();
  const rawMsg = err instanceof Error ? err.message : String(err || '');
  const msg = rawMsg.toLowerCase();

  if (
    code.includes('resource-exhausted') ||
    msg.includes('quota') ||
    msg.includes('resource_exhausted') ||
    msg.includes('resource-exhausted')
  ) {
    return 'আজকের ফ্রি Firebase ডেটাবেস রাইট কোটা (Free daily write quota) পূর্ণ হয়ে গেছে। আগামীকাল কোটা রিসেট হলে আবার সেভ ও আপলোড করা যাবে। বড় ভিডিও সরাসরি আপলোড না করে Google Drive ("Anyone with the link") লিংক দিলে কোটা শেষ হবে না।';
  }
  if (code.includes('permission-denied') || msg.includes('permission') || msg.includes('insufficient')) {
    return 'এডমিন অ্যাকাউন্ট যাচাই হয়নি বা অনুমতি নেই। অনুগ্রহ করে mdshurovmia68@gmail.com দিয়ে লগইন করে আবার চেষ্টা করুন।';
  }
  if (code.includes('unauthenticated') || msg.includes('unauthenticated')) {
    return 'আপনার লগইন সেশন মেয়াদোত্তীর্ণ হয়েছে। অনুগ্রহ করে লগআউট করে পুনরায় জিমেইল দিয়ে লগইন করুন।';
  }
  if (code.includes('unavailable') || msg.includes('offline') || msg.includes('network')) {
    return 'Firebase সার্ভারের সাথে সংযোগ পাওয়া যাচ্ছে না। ইন্টারনেট সংযোগ যাচাই করে আবার চেষ্টা করুন।';
  }
  return rawMsg ? `${fallback} (${rawMsg})` : fallback;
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
