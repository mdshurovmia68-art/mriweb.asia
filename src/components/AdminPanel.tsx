import React, { useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Archive,
  ArchiveRestore,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Headphones,
  Image as ImageIcon,
  Megaphone,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import { STARTER_COURSES } from '../data/starterCourses';
import {
  checkStorageBucketStatus,
  db,
  deleteStorageFileByUrl,
  FIREBASE_PROJECT_ID,
  FIREBASE_STORAGE_BUCKET,
  formatFirestoreErrorMessage,
  handleFirestoreError,
  isManagedMediaUrl,
  isStoragePermissionError,
  isValidImageFile,
  isValidVideoFile,
  OperationType,
  startStorageUpload,
  StorageBucketStatus,
  UploadProgressInfo,
} from '../firebase';
import {
  ADMIN_EMAIL,
  Announcement,
  CATEGORY_META,
  Course,
  CourseCategory,
  DailyPost,
  DEFAULT_HERO_POSTER,
  Enrollment,
  SitePoster,
  StudentRecord,
  SupportTicket,
  UserPrivateInfo,
  UserProfile,
  VideoPublishStatus,
} from '../types';
import { getIntroVideoStatus, getLessonVideoStatus, getPublishedCourseVideos } from '../utils/video';
import { normalizeTelegramUrl } from './FloatingCommunityButtons';
import { SafeImage } from './SafeImage';
import { VideoPreview } from './VideoPreview';

interface AdminPanelProps {
  user: User;
  courses: Course[];
  hasFirestoreCourses: boolean;
  sitePoster: SitePoster | null;
  categoryImages: Partial<Record<CourseCategory, string>>;
}

type AdminTab =
  | 'courses'
  | 'daily-posts'
  | 'category-images'
  | 'orders'
  | 'students'
  | 'announcements'
  | 'poster'
  | 'support';

const STORAGE_RULES_SNIPPET = `rules_version = '2';
service firebase.storage {
  match /b/{bucket}/o {
    function isAdmin() {
      return request.auth != null &&
        request.auth.token.email_verified == true &&
        request.auth.token.email == '${ADMIN_EMAIL}';
    }
    match /course-thumbnails/{allPaths=**} {
      allow read: if true;
      allow write, delete: if isAdmin();
    }
    match /announcements/{allPaths=**} {
      allow read: if true;
      allow write, delete: if isAdmin();
    }
    match /posters/{allPaths=**} {
      allow read: if true;
      allow write, delete: if isAdmin();
    }
    match /daily-posts/{allPaths=**} {
      allow read: if true;
      allow write, delete: if isAdmin();
    }
    match /category-images/{allPaths=**} {
      allow read: if true;
      allow write, delete: if isAdmin();
    }
    match /course-videos/{allPaths=**} {
      allow read: if true;
      allow write, delete: if isAdmin();
    }
  }
}`;

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AdminPanel({
  user,
  courses,
  hasFirestoreCourses,
  sitePoster,
  categoryImages,
}: AdminPanelProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('courses');
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [dailyPosts, setDailyPosts] = useState<DailyPost[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [seeding, setSeeding] = useState(false);

  // Course Create / Edit State
  const [showForm, setShowForm] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<CourseCategory>('diamond');
  const [price, setPrice] = useState('12500');
  const [originalPrice, setOriginalPrice] = useState('18000');
  const [duration, setDuration] = useState('১২ সপ্তাহ · ৩৬ লেসন');
  const [instructor, setInstructor] = useState('মোঃ শুরুভ মিয়া');
  const [videoUrl, setVideoUrl] = useState('');
  const [introVideoStatus, setIntroVideoStatus] = useState<VideoPublishStatus>('published');
  const [lessonItems, setLessonItems] = useState<
    { title: string; videoUrl: string; status: VideoPublishStatus }[]
  >([
    { title: 'মডিউল ০১: ফাউন্ডেশন', videoUrl: '', status: 'published' },
    { title: 'মডিউল ০২: প্র্যাকটিক্যাল প্রজেক্ট', videoUrl: '', status: 'published' },
  ]);
  const [imageUrl, setImageUrl] = useState(CATEGORY_META.diamond.defaultImage);
  const [courseIsArchived, setCourseIsArchived] = useState(false);
  const [savingCourse, setSavingCourse] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');

  // Rich Media Upload State
  const [uploadingTarget, setUploadingTarget] = useState<'intro' | 'thumbnail' | number | null>(
    null
  );
  const [uploadProgressInfo, setUploadProgressInfo] = useState<UploadProgressInfo>({
    percent: 0,
    bytesTransferred: 0,
    totalBytes: 0,
  });
  const [uploadError, setUploadError] = useState('');
  const [uploadErrorTarget, setUploadErrorTarget] = useState<'intro' | 'thumbnail' | number | null>(
    null
  );
  const [needsStorageGuide, setNeedsStorageGuide] = useState(false);
  const [copiedRules, setCopiedRules] = useState(false);
  const [storageStatus, setStorageStatus] = useState<'checking' | StorageBucketStatus>('checking');
  const [savingLinkTarget, setSavingLinkTarget] = useState<'intro' | number | null>(null);
  const activeUploadCancelRef = useRef<(() => void) | null>(null);

  const refreshStorageStatus = async () => {
    setStorageStatus('checking');
    const status = await checkStorageBucketStatus(true);
    setStorageStatus(status);
    if (status === 'ready') {
      setNeedsStorageGuide(false);
      setUploadError('');
      setAnnStorageGuide(false);
      setPosterStorageGuide(false);
      setDpStorageGuide(false);
      setCatStorageGuide(false);
    }
  };

  useEffect(() => {
    void checkStorageBucketStatus().then((status) => setStorageStatus(status));
  }, []);

  const [confirmDeleteCourseId, setConfirmDeleteCourseId] = useState<string | null>(null);
  const [deletingCourseId, setDeletingCourseId] = useState<string | null>(null);

  // Category Image Management State (Diamond, Gold, Platinum)
  const [catDrafts, setCatDrafts] = useState<Record<CourseCategory, string>>({
    diamond: categoryImages.diamond || CATEGORY_META.diamond.defaultImage,
    gold: categoryImages.gold || CATEGORY_META.gold.defaultImage,
    platinum: categoryImages.platinum || CATEGORY_META.platinum.defaultImage,
  });
  const [catDirty, setCatDirty] = useState<Record<CourseCategory, boolean>>({
    diamond: false,
    gold: false,
    platinum: false,
  });
  const [catUploading, setCatUploading] = useState<CourseCategory | null>(null);
  const [catUploadInfo, setCatUploadInfo] = useState<UploadProgressInfo>({
    percent: 0,
    bytesTransferred: 0,
    totalBytes: 0,
  });
  const [catSaving, setCatSaving] = useState<CourseCategory | null>(null);
  const [catDeleting, setCatDeleting] = useState<CourseCategory | null>(null);
  const [catError, setCatError] = useState<Partial<Record<CourseCategory, string>>>({});
  const [catSuccess, setCatSuccess] = useState<Partial<Record<CourseCategory, string>>>({});
  const [catStorageGuide, setCatStorageGuide] = useState(false);
  const [confirmDeleteCat, setConfirmDeleteCat] = useState<CourseCategory | null>(null);

  useEffect(() => {
    setCatDrafts((prev) => ({
      diamond: catDirty.diamond
        ? prev.diamond
        : categoryImages.diamond || CATEGORY_META.diamond.defaultImage,
      gold: catDirty.gold ? prev.gold : categoryImages.gold || CATEGORY_META.gold.defaultImage,
      platinum: catDirty.platinum
        ? prev.platinum
        : categoryImages.platinum || CATEGORY_META.platinum.defaultImage,
    }));
  }, [categoryImages, catDirty.diamond, catDirty.gold, catDirty.platinum]);

  // Daily Post Management State
  const [dpEditingPost, setDpEditingPost] = useState<DailyPost | null>(null);
  const [dpTitle, setDpTitle] = useState('');
  const [dpDescription, setDpDescription] = useState('');
  const [dpButtonText, setDpButtonText] = useState('কোর্সসমূহ দেখুন');
  const [dpImageUrl, setDpImageUrl] = useState(DEFAULT_HERO_POSTER);
  const [dpUploading, setDpUploading] = useState(false);
  const [dpUploadInfo, setDpUploadInfo] = useState<UploadProgressInfo>({
    percent: 0,
    bytesTransferred: 0,
    totalBytes: 0,
  });
  const [dpSaving, setDpSaving] = useState(false);
  const [dpError, setDpError] = useState('');
  const [dpSuccess, setDpSuccess] = useState('');
  const [dpStorageGuide, setDpStorageGuide] = useState(false);
  const [confirmDeleteDpId, setConfirmDeleteDpId] = useState<string | null>(null);
  const [deletingDpId, setDeletingDpId] = useState<string | null>(null);
  const [publishingDpId, setPublishingDpId] = useState<string | null>(null);

  // Announcement State
  const [annTitle, setAnnTitle] = useState('');
  const [annDesc, setAnnDesc] = useState('');
  const [annImageUrl, setAnnImageUrl] = useState('');
  const [annPublished, setAnnPublished] = useState(true);
  const [annUploading, setAnnUploading] = useState(false);
  const [annUploadInfo, setAnnUploadInfo] = useState<UploadProgressInfo>({
    percent: 0,
    bytesTransferred: 0,
    totalBytes: 0,
  });
  const [annError, setAnnError] = useState('');
  const [annSuccess, setAnnSuccess] = useState('');
  const [annSaving, setAnnSaving] = useState(false);
  const [annStorageGuide, setAnnStorageGuide] = useState(false);
  const [confirmDeleteAnnId, setConfirmDeleteAnnId] = useState<string | null>(null);

  // Homepage Poster State
  const [posterUrl, setPosterUrl] = useState(sitePoster?.imageUrl || DEFAULT_HERO_POSTER);
  const [posterTitle, setPosterTitle] = useState(
    sitePoster?.title || 'M.R.I WEB আধুনিক স্টুডিও ও লার্নিং ডেস্ক'
  );
  const [telegramUrl, setTelegramUrl] = useState(sitePoster?.telegramUrl || '');
  const [posterUploading, setPosterUploading] = useState(false);
  const [posterUploadInfo, setPosterUploadInfo] = useState<UploadProgressInfo>({
    percent: 0,
    bytesTransferred: 0,
    totalBytes: 0,
  });
  const [posterSaving, setPosterSaving] = useState(false);
  const [posterError, setPosterError] = useState('');
  const [posterSuccess, setPosterSuccess] = useState('');
  const [posterStorageGuide, setPosterStorageGuide] = useState(false);

  // Support Ticket Reply State
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [savingReplyId, setSavingReplyId] = useState<string | null>(null);

  // Direct Student Course Access Grant State
  const [grantCourseByUid, setGrantCourseByUid] = useState<Record<string, string>>({});
  const [grantingUid, setGrantingUid] = useState<string | null>(null);
  const [grantFeedback, setGrantFeedback] = useState('');

  useEffect(() => {
    if (sitePoster) {
      setPosterUrl(sitePoster.imageUrl);
      setPosterTitle(sitePoster.title || 'M.R.I WEB হোমপেজ পোস্টার');
      setTelegramUrl(sitePoster.telegramUrl || '');
    }
  }, [sitePoster]);

  // Load all enrollments
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'enrollments'),
      (snap) => {
        const list: Enrollment[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Enrollment, 'id'>),
        }));
        list.sort((a, b) => {
          const tA = (a.createdAt as { seconds?: number })?.seconds ?? 0;
          const tB = (b.createdAt as { seconds?: number })?.seconds ?? 0;
          return tB - tA;
        });
        setEnrollments(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'enrollments')
    );
    return () => unsub();
  }, []);

  // Load all registered students + private PII
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'users'),
      async (snap) => {
        const profiles = snap.docs.map((d) => d.data() as UserProfile);
        const enriched = await Promise.all(
          profiles.map(async (p) => {
            try {
              const privSnap = await getDoc(doc(db, 'users', p.uid, 'private', 'info'));
              if (privSnap.exists()) {
                const priv = privSnap.data() as UserPrivateInfo;
                return { ...p, email: priv.email, phone: priv.phone };
              }
            } catch {
              // ignore if private info missing
            }
            return p;
          })
        );
        setStudents(enriched);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'users')
    );
    return () => unsub();
  }, []);

  // Load all announcements
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'announcements'),
      (snap) => {
        const list: Announcement[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Announcement, 'id'>),
        }));
        list.sort((a, b) => {
          const tA = (a.createdAt as { seconds?: number })?.seconds ?? 0;
          const tB = (b.createdAt as { seconds?: number })?.seconds ?? 0;
          return tB - tA;
        });
        setAnnouncements(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'announcements')
    );
    return () => unsub();
  }, []);

  // Load all daily posts
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'dailyPosts'),
      (snap) => {
        const list: DailyPost[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DailyPost, 'id'>),
        }));
        list.sort((a, b) => {
          const tA =
            (a.publishedAt as { seconds?: number })?.seconds ??
            (a.updatedAt as { seconds?: number })?.seconds ??
            (a.createdAt as { seconds?: number })?.seconds ??
            0;
          const tB =
            (b.publishedAt as { seconds?: number })?.seconds ??
            (b.updatedAt as { seconds?: number })?.seconds ??
            (b.createdAt as { seconds?: number })?.seconds ??
            0;
          return tB - tA;
        });
        setDailyPosts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'dailyPosts')
    );
    return () => unsub();
  }, []);

  // Load all support tickets
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'supportTickets'),
      (snap) => {
        const list: SupportTicket[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<SupportTicket, 'id'>),
        }));
        list.sort((a, b) => {
          const tA = (a.createdAt as { seconds?: number })?.seconds ?? 0;
          const tB = (b.createdAt as { seconds?: number })?.seconds ?? 0;
          return tB - tA;
        });
        setSupportTickets(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'supportTickets')
    );
    return () => unsub();
  }, []);

  const handleCopyStorageRules = async () => {
    try {
      await navigator.clipboard.writeText(STORAGE_RULES_SNIPPET);
      setCopiedRules(true);
      setTimeout(() => setCopiedRules(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const resetForm = (cat: CourseCategory = 'diamond') => {
    activeUploadCancelRef.current?.();
    activeUploadCancelRef.current = null;
    setUploadingTarget(null);
    setUploadProgressInfo({ percent: 0, bytesTransferred: 0, totalBytes: 0 });
    setEditingCourse(null);
    setTitle('');
    setSubtitle('');
    setDescription('');
    setCategory(cat);
    setPrice('12500');
    setOriginalPrice('18000');
    setDuration('১২ সপ্তাহ · ৩৬ লেসন');
    setInstructor('মোঃ শুরুভ মিয়া');
    setVideoUrl('');
    setIntroVideoStatus('published');
    setLessonItems([
      { title: 'মডিউল ০১: মূল ধারণা ও ফাউন্ডেশন', videoUrl: '', status: 'published' },
      { title: 'মডিউল ০২: বাস্তব প্রজেক্ট অনুশীলন', videoUrl: '', status: 'published' },
    ]);
    setImageUrl(CATEGORY_META[cat].defaultImage);
    setCourseIsArchived(false);
    setFormError('');
    setFormSuccess('');
    setUploadError('');
    setUploadErrorTarget(null);
    setNeedsStorageGuide(false);
  };

  const openEditForm = (course: Course) => {
    activeUploadCancelRef.current?.();
    activeUploadCancelRef.current = null;
    setUploadingTarget(null);
    setEditingCourse(course);
    setTitle(course.title);
    setSubtitle(course.subtitle);
    setDescription(course.description);
    setCategory(course.category);
    setPrice(String(course.price));
    setOriginalPrice(String(course.originalPrice));
    setDuration(course.duration);
    setInstructor(course.instructor);
    setVideoUrl(course.videoUrl || '');
    setIntroVideoStatus(getIntroVideoStatus(course));
    const videos = course.lessonVideos || [];
    setLessonItems(
      course.lessons.map((l, idx) => ({
        title: l,
        videoUrl: videos[idx] || '',
        status: getLessonVideoStatus(course, idx),
      }))
    );
    setImageUrl(course.imageUrl);
    setCourseIsArchived(Boolean(course.isArchived));
    setFormError('');
    setFormSuccess('');
    setUploadError('');
    setUploadErrorTarget(null);
    setNeedsStorageGuide(false);
    setShowForm(true);
    setTimeout(() => {
      document.getElementById('course-editor-form')?.scrollIntoView({ behavior: 'smooth' });
    }, 30);
  };

  const syncExistingCourseMedia = async (
    courseId: string,
    payload: Partial<
      Pick<
        Course,
        | 'imageUrl'
        | 'videoUrl'
        | 'introVideoStatus'
        | 'lessons'
        | 'lessonVideos'
        | 'lessonStatuses'
        | 'isArchived'
      >
    >,
    errorTarget?: 'intro' | 'thumbnail' | number
  ) => {
    try {
      await updateDoc(doc(db, 'courses', courseId), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      const friendly = formatFirestoreErrorMessage(err, 'Firestore-এ পরিবর্তন সংরক্ষণ করা যায়নি');
      setFormError(friendly);
      if (errorTarget !== undefined) {
        setUploadErrorTarget(errorTarget);
        setUploadError(friendly);
      }
      throw err;
    }
  };

  const handleCancelActiveUpload = () => {
    const cancelledTarget = uploadingTarget;
    activeUploadCancelRef.current?.();
    activeUploadCancelRef.current = null;
    setUploadingTarget(null);
    setUploadProgressInfo({ percent: 0, bytesTransferred: 0, totalBytes: 0 });
    setUploadErrorTarget(cancelledTarget);
    setUploadError('আপলোড বাতিল করা হয়েছে।');
  };

  const handleCourseThumbnailUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploadError('');
    setUploadErrorTarget(null);
    setFormSuccess('');
    setNeedsStorageGuide(false);

    if (!isValidImageFile(file)) {
      setUploadErrorTarget('thumbnail');
      setUploadError('অনুগ্রহ করে একটি বৈধ ছবি ফাইল (JPG, PNG, WebP) নির্বাচন করুন।');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setUploadErrorTarget('thumbnail');
      setUploadError('ছবির সাইজ সর্বোচ্চ ১৫ MB হতে পারবে।');
      return;
    }

    const previousUrl = imageUrl;
    setUploadingTarget('thumbnail');
    setUploadProgressInfo({ percent: 0, bytesTransferred: 0, totalBytes: file.size });

    const { promise, cancel } = startStorageUpload(
      file,
      'course-thumbnails',
      'image',
      (info) => setUploadProgressInfo(info)
    );
    activeUploadCancelRef.current = cancel;

    try {
      const downloadUrl = await promise;
      setImageUrl(downloadUrl);

      if (editingCourse && !editingCourse.isStarterPreview) {
        await syncExistingCourseMedia(editingCourse.id, { imageUrl: downloadUrl }, 'thumbnail');
        setFormSuccess('নতুন থাম্বনেইল ছবি আপলোড ও সংরক্ষণ সম্পন্ন হয়েছে।');
      } else {
        setFormSuccess('থাম্বনেইল ছবি সফলভাবে আপলোড হয়েছে। নিচে "কোর্স সংরক্ষণ করুন" চাপুন।');
      }

      if (previousUrl && previousUrl !== downloadUrl && isManagedMediaUrl(previousUrl)) {
        void deleteStorageFileByUrl(previousUrl).catch(() => {});
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      setUploadErrorTarget('thumbnail');
      if (code === 'storage/canceled') {
        setUploadError('থাম্বনেইল আপলোড বাতিল করা হয়েছে।');
      } else if (isStoragePermissionError(err)) {
        setNeedsStorageGuide(true);
        setUploadError(
          `মিডিয়া আপলোড ত্রুটি (${code || 'permission'}): অনুগ্রহ করে পুনরায় চেষ্টা করুন।`
        );
      } else {
        setUploadError(formatFirestoreErrorMessage(err, 'থাম্বনেইল আপলোড ব্যর্থ হয়েছে'));
      }
    } finally {
      activeUploadCancelRef.current = null;
      setUploadingTarget(null);
      setUploadProgressInfo({ percent: 0, bytesTransferred: 0, totalBytes: 0 });
    }
  };

  const handleDeleteCourseThumbnail = async () => {
    setUploadError('');
    setFormSuccess('');
    const currentUrl = imageUrl;
    const fallbackImg = CATEGORY_META[category].defaultImage;
    try {
      if (isManagedMediaUrl(currentUrl)) {
        await deleteStorageFileByUrl(currentUrl);
      }
      setImageUrl(fallbackImg);
      if (editingCourse && !editingCourse.isStarterPreview) {
        await syncExistingCourseMedia(editingCourse.id, { imageUrl: fallbackImg });
      }
      setFormSuccess('থাম্বনেইল ছবি ডিলিট করা হয়েছে।');
    } catch (err) {
      setUploadError(
        'থাম্বনেইল ডিলিট করা যায়নি: ' + (err instanceof Error ? err.message : String(err))
      );
    }
  };

  const handleVideoUpload = async (file: File | undefined, target: 'intro' | number) => {
    if (!file) return;
    setUploadError('');
    setUploadErrorTarget(null);
    setFormSuccess('');
    setNeedsStorageGuide(false);

    if (!isValidVideoFile(file)) {
      setUploadErrorTarget(target);
      setUploadError('অনুগ্রহ করে একটি বৈধ ভিডিও ফাইল (MP4, WebM, MOV) নির্বাচন করুন।');
      return;
    }
    if (file.size > 500 * 1024 * 1024) {
      setUploadErrorTarget(target);
      setUploadError('ভিডিও ফাইলের সাইজ সর্বোচ্চ ৫০০ MB হতে পারবে।');
      return;
    }

    const previousUrl = target === 'intro' ? videoUrl : lessonItems[target]?.videoUrl || '';
    const folder = target === 'intro' ? 'course-videos/intro' : 'course-videos/lessons';

    setUploadingTarget(target);
    setUploadProgressInfo({ percent: 0, bytesTransferred: 0, totalBytes: file.size });

    const { promise, cancel } = startStorageUpload(file, folder, 'video', (info) =>
      setUploadProgressInfo(info)
    );
    activeUploadCancelRef.current = cancel;

    try {
      const downloadUrl = await promise;

      if (target === 'intro') {
        setVideoUrl(downloadUrl);
        if (editingCourse && !editingCourse.isStarterPreview) {
          await syncExistingCourseMedia(
            editingCourse.id,
            {
              videoUrl: downloadUrl,
              introVideoStatus,
            },
            'intro'
          );
          setFormSuccess(
            introVideoStatus === 'published'
              ? 'ইন্ট্রো ভিডিও আপলোড ও Publish সম্পন্ন হয়েছে।'
              : 'ইন্ট্রো ভিডিও আপলোড হয়েছে (Unpublished খসড়া অবস্থায় আছে)।'
          );
        } else {
          setFormSuccess('ইন্ট্রো ভিডিও সফলভাবে আপলোড হয়েছে। প্রিভিউ যাচাই করে কোর্স সংরক্ষণ করুন।');
        }
      } else {
        const nextItems = lessonItems.map((item, idx) =>
          idx === target
            ? {
                ...item,
                title: item.title.trim() || `মডিউল ${String(idx + 1).padStart(2, '0')}`,
                videoUrl: downloadUrl,
              }
            : item
        );
        setLessonItems(nextItems);
        if (editingCourse && !editingCourse.isStarterPreview) {
          const validSync = nextItems.filter((i) => i.title.trim().length > 0).slice(0, 30);
          if (validSync.length > 0) {
            await syncExistingCourseMedia(
              editingCourse.id,
              {
                lessons: validSync.map((i) => i.title.trim().slice(0, 120)),
                lessonVideos: validSync.map((i) => i.videoUrl.trim().slice(0, 1000)),
                lessonStatuses: validSync.map((i) => i.status),
              },
              target
            );
            setFormSuccess(
              nextItems[target]?.status === 'published'
                ? `লেসন ${target + 1}-এর ভিডিও আপলোড ও Publish সম্পন্ন হয়েছে।`
                : `লেসন ${target + 1}-এর ভিডিও আপলোড হয়েছে (Unpublished অবস্থায় সংরক্ষিত)।`
            );
          } else {
            setFormSuccess(`লেসন ${target + 1}-এর ভিডিও আপলোড হয়েছে।`);
          }
        } else {
          setFormSuccess(`লেসন ${target + 1}-এর ভিডিও আপলোড সম্পন্ন হয়েছে।`);
        }
      }

      if (previousUrl && previousUrl !== downloadUrl && isManagedMediaUrl(previousUrl)) {
        void deleteStorageFileByUrl(previousUrl).catch(() => {});
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      setUploadErrorTarget(target);
      if (code === 'storage/canceled') {
        setUploadError('ভিডিও আপলোড বাতিল করা হয়েছে।');
      } else if (code === 'storage/video-needs-storage-or-link') {
        setNeedsStorageGuide(false);
        setUploadError(
          err instanceof Error
            ? err.message
            : 'ভিডিও ফাইলটি ২৫০ MB-এর বেশি হলে একটু কমপ্রেস করে নিন অথবা Google Drive / YouTube লিংক ব্যবহার করুন।'
        );
      } else if (isStoragePermissionError(err)) {
        setNeedsStorageGuide(true);
        setUploadError(
          `মিডিয়া আপলোড ত্রুটি (${code || 'permission'}): ${
            err instanceof Error ? err.message : 'অনুমতি যাচাই ব্যর্থ হয়েছে। আবার লগইন করে চেষ্টা করুন।'
          }`
        );
      } else {
        setUploadError(formatFirestoreErrorMessage(err, 'ভিডিও আপলোড ব্যর্থ হয়েছে'));
      }
    } finally {
      activeUploadCancelRef.current = null;
      setUploadingTarget(null);
      setUploadProgressInfo({ percent: 0, bytesTransferred: 0, totalBytes: 0 });
    }
  };

  const handleDeleteVideo = async (target: 'intro' | number) => {
    setUploadError('');
    setFormSuccess('');
    const currentUrl = target === 'intro' ? videoUrl : lessonItems[target]?.videoUrl || '';
    if (!currentUrl) return;

    try {
      if (isManagedMediaUrl(currentUrl)) {
        await deleteStorageFileByUrl(currentUrl);
      }
      if (target === 'intro') {
        setVideoUrl('');
        if (editingCourse && !editingCourse.isStarterPreview) {
          await syncExistingCourseMedia(editingCourse.id, { videoUrl: '' });
        }
        setFormSuccess('ইন্ট্রো ভিডিও ডিলিট করা হয়েছে।');
      } else {
        const nextItems = lessonItems.map((item, idx) =>
          idx === target ? { ...item, videoUrl: '' } : item
        );
        setLessonItems(nextItems);
        if (editingCourse && !editingCourse.isStarterPreview) {
          const validSync = nextItems.filter((i) => i.title.trim().length > 0).slice(0, 30);
          if (validSync.length > 0) {
            await syncExistingCourseMedia(editingCourse.id, {
              lessons: validSync.map((i) => i.title.trim().slice(0, 120)),
              lessonVideos: validSync.map((i) => i.videoUrl.trim().slice(0, 1000)),
              lessonStatuses: validSync.map((i) => i.status),
            });
          }
        }
        setFormSuccess(`লেসন ${target + 1}-এর ভিডিও ডিলিট করা হয়েছে।`);
      }
    } catch (err) {
      setUploadErrorTarget(target);
      setUploadError(formatFirestoreErrorMessage(err, 'ভিডিও ডিলিট করা যায়নি'));
    }
  };

  const handleSaveVideoLink = async (target: 'intro' | number) => {
    setUploadError('');
    setUploadErrorTarget(null);
    setFormError('');
    setFormSuccess('');

    const rawUrl = (target === 'intro' ? videoUrl : lessonItems[target]?.videoUrl || '').trim();
    if (rawUrl.length > 1000) {
      setUploadErrorTarget(target);
      setUploadError('ভিডিও লিংকটি সর্বোচ্চ ১০০০ অক্ষরের মধ্যে হতে হবে।');
      return;
    }

    if (target === 'intro') {
      setVideoUrl(rawUrl);
    } else {
      setLessonItems((prev) =>
        prev.map((row, idx) =>
          idx === target
            ? {
                ...row,
                title: row.title.trim() || `মডিউল ${String(idx + 1).padStart(2, '0')}`,
                videoUrl: rawUrl,
              }
            : row
        )
      );
    }

    if (!editingCourse || editingCourse.isStarterPreview) {
      setFormSuccess(
        rawUrl
          ? 'ভিডিও লিংকটি প্রস্তুত হয়েছে। নিচে "কোর্স সংরক্ষণ করুন" বাটনে ক্লিক করে কোর্সটি ডেটাবেসে সেভ করুন।'
          : 'ভিডিও লিংক খালি করা হয়েছে। নিচে "কোর্স সংরক্ষণ করুন" ক্লিক করুন।'
      );
      return;
    }

    setSavingLinkTarget(target);
    try {
      if (target === 'intro') {
        await syncExistingCourseMedia(
          editingCourse.id,
          {
            videoUrl: rawUrl,
            introVideoStatus,
          },
          'intro'
        );
        setFormSuccess(
          rawUrl
            ? 'ইন্ট্রো ভিডিওর লিংক সফলভাবে Firebase-এ সংরক্ষিত হয়েছে!'
            : 'ইন্ট্রো ভিডিওর লিংক সরানো হয়েছে।'
        );
      } else {
        const nextItems = lessonItems.map((row, idx) =>
          idx === target
            ? {
                ...row,
                title: row.title.trim() || `মডিউল ${String(idx + 1).padStart(2, '0')}`,
                videoUrl: rawUrl,
              }
            : row
        );
        const validSync = nextItems.filter((i) => i.title.trim().length > 0).slice(0, 30);
        if (validSync.length === 0) {
          setUploadErrorTarget(target);
          setUploadError('কমপক্ষে ১টি লেসনের শিরোনাম লিখুন।');
          return;
        }
        await syncExistingCourseMedia(
          editingCourse.id,
          {
            lessons: validSync.map((i) => i.title.trim().slice(0, 120)),
            lessonVideos: validSync.map((i) => i.videoUrl.trim().slice(0, 1000)),
            lessonStatuses: validSync.map((i) => i.status),
          },
          target
        );
        setFormSuccess(
          rawUrl
            ? `ভিডিও ${target + 1}-এর লিংক সফলভাবে Firebase-এ সংরক্ষিত হয়েছে!`
            : `ভিডিও ${target + 1}-এর লিংক সরানো হয়েছে।`
        );
      }
    } catch {
      // Error already shown via syncExistingCourseMedia
    } finally {
      setSavingLinkTarget(null);
    }
  };

  const handleToggleIntroVideoStatus = async () => {
    const nextStatus: VideoPublishStatus =
      introVideoStatus === 'published' ? 'unpublished' : 'published';
    setIntroVideoStatus(nextStatus);
    setFormError('');
    setFormSuccess('');
    if (editingCourse && !editingCourse.isStarterPreview) {
      try {
        await syncExistingCourseMedia(editingCourse.id, { introVideoStatus: nextStatus });
        setFormSuccess(
          nextStatus === 'published'
            ? 'ইন্ট্রো ভিডিওটি Publish করা হয়েছে — সকল অনুমোদিত শিক্ষার্থী দেখতে পাবে।'
            : 'ইন্ট্রো ভিডিওটি Unpublished করা হয়েছে — শিক্ষার্থীরা এখন দেখতে পাবে না।'
        );
      } catch {
        setIntroVideoStatus(introVideoStatus);
      }
    }
  };

  const handleToggleLessonStatus = async (idx: number) => {
    const prevItems = lessonItems;
    const targetStatus: VideoPublishStatus =
      lessonItems[idx]?.status === 'published' ? 'unpublished' : 'published';
    const nextItems = lessonItems.map((row, i) =>
      i === idx
        ? {
            ...row,
            title: row.title.trim() || `মডিউল ${String(i + 1).padStart(2, '0')}`,
            status: targetStatus,
          }
        : row
    );
    setLessonItems(nextItems);
    setFormError('');
    setFormSuccess('');
    if (editingCourse && !editingCourse.isStarterPreview) {
      const validSync = nextItems.filter((i) => i.title.trim().length > 0).slice(0, 30);
      if (validSync.length > 0) {
        try {
          await syncExistingCourseMedia(editingCourse.id, {
            lessons: validSync.map((i) => i.title.trim().slice(0, 120)),
            lessonVideos: validSync.map((i) => i.videoUrl.trim().slice(0, 1000)),
            lessonStatuses: validSync.map((i) => i.status),
          });
          setFormSuccess(
            targetStatus === 'published'
              ? `ভিডিও ${idx + 1} Publish করা হয়েছে — অনুমোদিত শিক্ষার্থীরা এখন দেখতে পাবে।`
              : `ভিডিও ${idx + 1} Unpublished করা হয়েছে।`
          );
        } catch {
          setLessonItems(prevItems);
        }
      }
    }
  };

  const handleRemoveLessonRow = (idxToRemove: number) => {
    const removedUrl = lessonItems[idxToRemove]?.videoUrl;
    if (removedUrl && isManagedMediaUrl(removedUrl)) {
      void deleteStorageFileByUrl(removedUrl).catch(() => {});
    }
    setLessonItems((prev) => prev.filter((_, i) => i !== idxToRemove));
  };

  const handleSeedStarterCourses = async () => {
    setSeeding(true);
    try {
      for (const item of STARTER_COURSES) {
        const { isStarterPreview: _ignored, id, ...rest } = item;
        await setDoc(doc(db, 'courses', id), {
          ...rest,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'courses');
    } finally {
      setSeeding(false);
    }
  };

  const handleSaveCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');

    const cleanTitle = title.trim().slice(0, 120);
    const cleanSubtitle = subtitle.trim().slice(0, 200);
    const cleanDesc = description.trim().slice(0, 2000);
    const cleanDuration = duration.trim().slice(0, 60);
    const cleanInstructor = instructor.trim().slice(0, 80);
    const cleanImage = (imageUrl.trim() || CATEGORY_META[category].defaultImage).slice(0, 1000);
    const cleanIntroVideo = videoUrl.trim().slice(0, 1000);
    const parsedPrice = Math.max(0, Math.min(1000000, Number(price) || 0));
    const parsedOriginal = Math.max(parsedPrice, Math.min(1000000, Number(originalPrice) || 0));

    const validItems = lessonItems
      .map((item) => ({
        title: item.title.trim().slice(0, 120),
        videoUrl: item.videoUrl.trim().slice(0, 1000),
        status: item.status,
      }))
      .filter((item) => item.title.length > 0)
      .slice(0, 30);

    const lessons = validItems.map((i) => i.title);
    const lessonVideos = validItems.map((i) => i.videoUrl);
    const lessonStatuses = validItems.map((i) => i.status);

    if (cleanTitle.length < 3) {
      setFormError('কোর্সের শিরোনাম কমপক্ষে ৩ অক্ষরের হতে হবে।');
      return;
    }
    if (cleanSubtitle.length < 3) {
      setFormError('সাবটাইটেল কমপক্ষে ৩ অক্ষরের হতে হবে।');
      return;
    }
    if (cleanDesc.length < 10) {
      setFormError('বিস্তারিত বর্ণনা কমপক্ষে ১০ অক্ষরের হতে হবে।');
      return;
    }
    if (cleanDuration.length < 2) {
      setFormError('সময়কাল কমপক্ষে ২ অক্ষরের হতে হবে।');
      return;
    }
    if (cleanInstructor.length < 2) {
      setFormError('ইন্সট্রাক্টরের নাম কমপক্ষে ২ অক্ষরের হতে হবে।');
      return;
    }
    if (lessons.length === 0) {
      setFormError('কমপক্ষে ১টি মডিউল বা লেসন লিখুন।');
      return;
    }

    setSavingCourse(true);
    try {
      if (editingCourse && !editingCourse.isStarterPreview) {
        await updateDoc(doc(db, 'courses', editingCourse.id), {
          title: cleanTitle,
          subtitle: cleanSubtitle,
          description: cleanDesc,
          category,
          price: parsedPrice,
          originalPrice: parsedOriginal,
          duration: cleanDuration,
          instructor: cleanInstructor,
          lessons,
          videoUrl: cleanIntroVideo,
          introVideoStatus,
          lessonVideos,
          lessonStatuses,
          imageUrl: cleanImage,
          isArchived: courseIsArchived,
          updatedAt: serverTimestamp(),
        });
      } else {
        const ref = doc(collection(db, 'courses'));
        await setDoc(ref, {
          title: cleanTitle,
          subtitle: cleanSubtitle,
          description: cleanDesc,
          category,
          price: parsedPrice,
          originalPrice: parsedOriginal,
          duration: cleanDuration,
          instructor: cleanInstructor,
          lessons,
          videoUrl: cleanIntroVideo,
          introVideoStatus,
          lessonVideos,
          lessonStatuses,
          imageUrl: cleanImage,
          isArchived: courseIsArchived,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setShowForm(false);
      resetForm();
    } catch (err) {
      setFormError(formatFirestoreErrorMessage(err, 'কোর্সটি Firestore-এ সেভ করা যায়নি'));
    } finally {
      setSavingCourse(false);
    }
  };

  const handleToggleArchive = async (course: Course) => {
    if (course.isStarterPreview) return;
    try {
      await updateDoc(doc(db, 'courses', course.id), {
        isArchived: !course.isArchived,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `courses/${course.id}`);
    }
  };

  const handleDeleteCourse = async (course: Course) => {
    if (course.isStarterPreview) return;
    setDeletingCourseId(course.id);
    try {
      // Clean up any Firebase Storage assets associated with this course
      const mediaUrls = [
        course.imageUrl,
        course.videoUrl || '',
        ...(course.lessonVideos || []),
      ].filter((u) => isManagedMediaUrl(u));

      await Promise.allSettled(mediaUrls.map((u) => deleteStorageFileByUrl(u)));
      await deleteDoc(doc(db, 'courses', course.id));

      setConfirmDeleteCourseId(null);
      if (editingCourse?.id === course.id) {
        setShowForm(false);
        resetForm();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `courses/${course.id}`);
    } finally {
      setDeletingCourseId(null);
    }
  };

  const handleUpdateOrderStatus = async (
    enrollmentId: string,
    status: 'active' | 'cancelled'
  ) => {
    try {
      await updateDoc(doc(db, 'enrollments', enrollmentId), {
        status,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `enrollments/${enrollmentId}`);
    }
  };

  const handleGrantCourseAccess = async (student: StudentRecord) => {
    const publishedCourses = courses.filter((c) => !c.isArchived && !c.isStarterPreview);
    const chosenId = grantCourseByUid[student.uid] || publishedCourses[0]?.id || '';
    const targetCourse = publishedCourses.find((c) => c.id === chosenId);
    if (!targetCourse) {
      setGrantFeedback('কোনো প্রকাশিত কোর্স পাওয়া যায়নি। প্রথমে কোর্স Publish করুন।');
      return;
    }

    const alreadyActive = enrollments.some(
      (e) => e.userId === student.uid && e.courseId === targetCourse.id && e.status === 'active'
    );
    if (alreadyActive) {
      setGrantFeedback(`${student.displayName} ইতিমধ্যে "${targetCourse.title}" কোর্সে অনুমোদিত আছেন।`);
      return;
    }

    setGrantingUid(student.uid);
    setGrantFeedback('');
    try {
      const existingPending = enrollments.find(
        (e) => e.userId === student.uid && e.courseId === targetCourse.id && e.status === 'pending'
      );
      if (existingPending) {
        await updateDoc(doc(db, 'enrollments', existingPending.id), {
          status: 'active',
          updatedAt: serverTimestamp(),
        });
      } else {
        const ref = doc(collection(db, 'enrollments'));
        await setDoc(ref, {
          courseId: targetCourse.id,
          courseTitle: targetCourse.title.slice(0, 120),
          category: targetCourse.category,
          userId: student.uid,
          studentName: (student.displayName || 'শিক্ষার্থী').slice(0, 80),
          contactInfo: (student.email || student.phone || student.uid).slice(0, 120),
          paymentMethod: 'direct',
          transactionId: `ADMIN-${Date.now().toString().slice(-8)}`,
          amountPaid: Number(targetCourse.price),
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setGrantFeedback(`${student.displayName}-কে "${targetCourse.title}" কোর্সের অনুমোদন দেওয়া হয়েছে!`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'enrollments');
    } finally {
      setGrantingUid(null);
    }
  };

  // --- Announcement Handlers ---
  const handleAnnouncementImageUpload = async (file: File | undefined) => {
    if (!file) return;
    setAnnError('');
    setAnnStorageGuide(false);
    if (!isValidImageFile(file)) {
      setAnnError('অনুগ্রহ করে একটি বৈধ ছবি ফাইল নির্বাচন করুন।');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setAnnError('ছবির সাইজ সর্বোচ্চ ১৫ MB হতে পারবে।');
      return;
    }

    const prevUrl = annImageUrl;
    setAnnUploading(true);
    setAnnUploadInfo({ percent: 0, bytesTransferred: 0, totalBytes: file.size });
    const { promise } = startStorageUpload(file, 'announcements', 'image', (info) =>
      setAnnUploadInfo(info)
    );

    try {
      const url = await promise;
      setAnnImageUrl(url);
      if (prevUrl && prevUrl !== url && isManagedMediaUrl(prevUrl)) {
        void deleteStorageFileByUrl(prevUrl).catch(() => {});
      }
    } catch (err) {
      if (isStoragePermissionError(err)) {
        setAnnStorageGuide(true);
        setAnnError(
          'Firebase Storage-এ আপলোডের অনুমতি নেই। নিচের লিংক থেকে Storage Rules প্রকাশ করুন অথবা ছবির URL দিন।'
        );
      } else {
        setAnnError('ছবি আপলোড ব্যর্থ হয়েছে: ' + (err instanceof Error ? err.message : ''));
      }
    } finally {
      setAnnUploading(false);
      setAnnUploadInfo({ percent: 0, bytesTransferred: 0, totalBytes: 0 });
    }
  };

  const handleSaveAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setAnnError('');
    setAnnSuccess('');
    const cleanTitle = annTitle.trim().slice(0, 120);
    const cleanDesc = annDesc.trim().slice(0, 2000);
    const cleanImg = annImageUrl.trim().slice(0, 1000);

    if (cleanTitle.length < 3) {
      setAnnError('ঘোষণার শিরোনাম কমপক্ষে ৩ অক্ষরের হতে হবে।');
      return;
    }
    if (cleanDesc.length < 5) {
      setAnnError('ঘোষণার বিবরণ কমপক্ষে ৫ অক্ষরের হতে হবে।');
      return;
    }

    setAnnSaving(true);
    try {
      const ref = doc(collection(db, 'announcements'));
      await setDoc(ref, {
        title: cleanTitle,
        description: cleanDesc,
        imageUrl: cleanImg,
        isPublished: annPublished,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setAnnTitle('');
      setAnnDesc('');
      setAnnImageUrl('');
      setAnnPublished(true);
      setAnnSuccess(
        annPublished
          ? 'ঘোষণাটি সফলভাবে প্রকাশিত হয়েছে এবং সকল শিক্ষার্থীর ড্যাশবোর্ডে দেখাচ্ছে।'
          : 'ঘোষণাটি খসড়া হিসেবে সংরক্ষিত হয়েছে।'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'announcements');
    } finally {
      setAnnSaving(false);
    }
  };

  const handleToggleAnnouncementPublish = async (ann: Announcement) => {
    try {
      await updateDoc(doc(db, 'announcements', ann.id), {
        isPublished: !ann.isPublished,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `announcements/${ann.id}`);
    }
  };

  const handleDeleteAnnouncement = async (ann: Announcement) => {
    try {
      if (isManagedMediaUrl(ann.imageUrl)) {
        void deleteStorageFileByUrl(ann.imageUrl).catch(() => {});
      }
      await deleteDoc(doc(db, 'announcements', ann.id));
      setConfirmDeleteAnnId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `announcements/${ann.id}`);
    }
  };

  // --- Homepage Poster Handlers ---
  const handlePosterFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setPosterError('');
    setPosterSuccess('');
    setPosterStorageGuide(false);
    if (!isValidImageFile(file)) {
      setPosterError('অনুগ্রহ করে একটি বৈধ ছবি ফাইল (JPG, PNG, WebP) নির্বাচন করুন।');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setPosterError('পোস্টারের সাইজ সর্বোচ্চ ১৫ MB হতে পারবে।');
      return;
    }

    const prevUrl = posterUrl;
    setPosterUploading(true);
    setPosterUploadInfo({ percent: 0, bytesTransferred: 0, totalBytes: file.size });
    const { promise } = startStorageUpload(file, 'posters', 'image', (info) =>
      setPosterUploadInfo(info)
    );

    try {
      const url = await promise;
      setPosterUrl(url);

      // Immediately save real Download URL to Firestore (preserving Telegram URL)
      const cleanTitle = (posterTitle.trim() || 'M.R.I WEB হোমপেজ পোস্টার').slice(0, 120);
      const cleanTelegram = normalizeTelegramUrl(telegramUrl).slice(0, 300);
      await setDoc(doc(db, 'siteSettings', 'homepage'), {
        imageUrl: url,
        title: cleanTitle,
        telegramUrl: cleanTelegram,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      setPosterSuccess('নতুন পোস্টার আপলোড ও হোমপেজে স্বয়ংক্রিয়ভাবে আপডেট হয়েছে।');

      if (prevUrl && prevUrl !== url && isManagedMediaUrl(prevUrl)) {
        void deleteStorageFileByUrl(prevUrl).catch(() => {});
      }
    } catch (err) {
      if (isStoragePermissionError(err)) {
        setPosterStorageGuide(true);
        setPosterError(
          'Firebase Storage-এ পোস্টার আপলোডের অনুমতি নেই। Firebase Console থেকে Storage Rules প্রকাশ করুন অথবা ছবির URL দিন।'
        );
      } else {
        setPosterError('পোস্টার আপলোড করা যায়নি: ' + (err instanceof Error ? err.message : ''));
      }
    } finally {
      setPosterUploading(false);
      setPosterUploadInfo({ percent: 0, bytesTransferred: 0, totalBytes: 0 });
    }
  };

  const handleSavePoster = async (e: React.FormEvent) => {
    e.preventDefault();
    setPosterError('');
    setPosterSuccess('');
    const cleanUrl = posterUrl.trim().slice(0, 1000);
    const cleanTitle = (posterTitle.trim() || 'M.R.I WEB হোমপেজ পোস্টার').slice(0, 120);
    const rawTelegram = telegramUrl.trim();
    const cleanTelegram = rawTelegram ? normalizeTelegramUrl(rawTelegram).slice(0, 300) : '';

    if (!cleanUrl) {
      setPosterError('পোস্টারের ছবি আপলোড করুন অথবা ছবির URL দিন।');
      return;
    }
    if (rawTelegram && !cleanTelegram) {
      setPosterError('সঠিক টেলিগ্রাম চ্যানেল লিংক দিন (যেমন: https://t.me/channel বা @channel)।');
      return;
    }

    setPosterSaving(true);
    try {
      await setDoc(doc(db, 'siteSettings', 'homepage'), {
        imageUrl: cleanUrl,
        title: cleanTitle,
        telegramUrl: cleanTelegram,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      setTelegramUrl(cleanTelegram);
      setPosterSuccess('পোস্টার ও টেলিগ্রাম সেটিংস সফলভাবে সংরক্ষণ ও আপডেট হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'siteSettings/homepage');
    } finally {
      setPosterSaving(false);
    }
  };

  const handleResetDefaultPoster = async () => {
    setPosterError('');
    setPosterSuccess('');
    setPosterSaving(true);
    try {
      if (isManagedMediaUrl(posterUrl)) {
        void deleteStorageFileByUrl(posterUrl).catch(() => {});
      }
      const cleanTelegram = normalizeTelegramUrl(telegramUrl).slice(0, 300);
      await setDoc(doc(db, 'siteSettings', 'homepage'), {
        imageUrl: DEFAULT_HERO_POSTER,
        title: 'M.R.I WEB আধুনিক স্টুডিও ও লার্নিং ডেস্ক',
        telegramUrl: cleanTelegram,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      setPosterUrl(DEFAULT_HERO_POSTER);
      setPosterTitle('M.R.I WEB আধুনিক স্টুডিও ও লার্নিং ডেস্ক');
      setPosterSuccess('ডিফল্ট পোস্টার পুনরায় সেট করা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'siteSettings/homepage');
    } finally {
      setPosterSaving(false);
    }
  };

  // --- Daily Post Management Handlers ---
  const resetDailyPostForm = () => {
    setDpEditingPost(null);
    setDpTitle('');
    setDpDescription('');
    setDpButtonText('কোর্সসমূহ দেখুন');
    setDpImageUrl(DEFAULT_HERO_POSTER);
    setDpError('');
    setDpSuccess('');
    setDpStorageGuide(false);
  };

  const openEditDailyPost = (post: DailyPost) => {
    setDpEditingPost(post);
    setDpTitle(post.title);
    setDpDescription(post.description);
    setDpButtonText(post.buttonText);
    setDpImageUrl(post.imageUrl || DEFAULT_HERO_POSTER);
    setDpError('');
    setDpSuccess('');
    setDpStorageGuide(false);
    setTimeout(() => {
      document.getElementById('daily-post-editor-form')?.scrollIntoView({ behavior: 'smooth' });
    }, 30);
  };

  const handleDailyPostImageUpload = async (file: File | undefined) => {
    if (!file) return;
    setDpError('');
    setDpSuccess('');
    setDpStorageGuide(false);

    if (!isValidImageFile(file)) {
      setDpError('অনুগ্রহ করে একটি বৈধ ছবি ফাইল (JPG, PNG, WebP) নির্বাচন করুন।');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setDpError('ছবির সাইজ সর্বোচ্চ ১৫ MB হতে পারবে।');
      return;
    }

    const prevUrl = dpImageUrl;
    setDpUploading(true);
    setDpUploadInfo({ percent: 0, bytesTransferred: 0, totalBytes: file.size });
    const { promise } = startStorageUpload(file, 'daily-posts', 'image', (info) =>
      setDpUploadInfo(info)
    );

    try {
      const url = await promise;
      setDpImageUrl(url);
      setDpSuccess('পোস্টের ছবি সফলভাবে আপলোড হয়েছে। নিচ থেকে Publish বা Save করুন।');

      if (prevUrl && prevUrl !== url && isManagedMediaUrl(prevUrl)) {
        void deleteStorageFileByUrl(prevUrl).catch(() => {});
      }
    } catch (err) {
      if (isStoragePermissionError(err)) {
        setDpStorageGuide(true);
        setDpError(
          'Firebase Storage-এ আপলোডের অনুমতি নেই। Storage Rules প্রকাশ করুন অথবা ছবির URL দিন।'
        );
      } else {
        setDpError('ছবি আপলোড ব্যর্থ হয়েছে: ' + (err instanceof Error ? err.message : ''));
      }
    } finally {
      setDpUploading(false);
      setDpUploadInfo({ percent: 0, bytesTransferred: 0, totalBytes: 0 });
    }
  };

  const handleDeleteDailyPostImage = () => {
    if (isManagedMediaUrl(dpImageUrl)) {
      void deleteStorageFileByUrl(dpImageUrl).catch(() => {});
    }
    setDpImageUrl(DEFAULT_HERO_POSTER);
    setDpSuccess('ছবি সরিয়ে ডিফল্ট ছবি সেট করা হয়েছে।');
  };

  const handleSaveDailyPost = async (publishNow: boolean) => {
    setDpError('');
    setDpSuccess('');

    const cleanTitle = dpTitle.trim().slice(0, 140);
    const cleanDesc = dpDescription.trim().slice(0, 2000);
    const cleanBtn = dpButtonText.trim().slice(0, 60);
    const cleanImg = (dpImageUrl.trim() || DEFAULT_HERO_POSTER).slice(0, 1000);

    if (cleanTitle.length < 3) {
      setDpError('পোস্টের Title কমপক্ষে ৩ অক্ষরের হতে হবে।');
      return;
    }
    if (cleanDesc.length < 10) {
      setDpError('পোস্টের Description কমপক্ষে ১০ অক্ষরের হতে হবে।');
      return;
    }
    if (cleanBtn.length < 2) {
      setDpError('Button Text কমপক্ষে ২ অক্ষরের হতে হবে।');
      return;
    }
    if (!cleanImg) {
      setDpError('পোস্টের ছবি আপলোড করুন অথবা ছবির URL দিন।');
      return;
    }

    setDpSaving(true);
    try {
      if (dpEditingPost) {
        await updateDoc(doc(db, 'dailyPosts', dpEditingPost.id), {
          title: cleanTitle,
          description: cleanDesc,
          buttonText: cleanBtn,
          imageUrl: cleanImg,
          isPublished: publishNow,
          ...(publishNow ? { publishedAt: serverTimestamp() } : {}),
          updatedAt: serverTimestamp(),
        });
        setDpEditingPost(null);
      } else {
        const ref = doc(collection(db, 'dailyPosts'));
        await setDoc(ref, {
          title: cleanTitle,
          description: cleanDesc,
          buttonText: cleanBtn,
          imageUrl: cleanImg,
          isPublished: publishNow,
          publishedAt: serverTimestamp(),
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      setDpTitle('');
      setDpDescription('');
      setDpButtonText('কোর্সসমূহ দেখুন');
      setDpImageUrl(DEFAULT_HERO_POSTER);
      setDpSuccess(
        publishNow
          ? 'পোস্টটি Publish হয়েছে এবং হোমপেজে সাথে সাথেই আপডেট হয়েছে!'
          : 'পোস্টটি খসড়া (Draft) হিসেবে সংরক্ষিত হয়েছে।'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'dailyPosts');
    } finally {
      setDpSaving(false);
    }
  };

  const handlePublishDailyPost = async (post: DailyPost) => {
    setDpError('');
    setDpSuccess('');
    setPublishingDpId(post.id);
    try {
      await updateDoc(doc(db, 'dailyPosts', post.id), {
        isPublished: true,
        publishedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setDpSuccess(`"${post.title}" পোস্টটি হোমপেজে লাইভ (Publish) করা হয়েছে!`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `dailyPosts/${post.id}`);
    } finally {
      setPublishingDpId(null);
    }
  };

  const handleUnpublishDailyPost = async (post: DailyPost) => {
    setDpError('');
    setDpSuccess('');
    setPublishingDpId(post.id);
    try {
      await updateDoc(doc(db, 'dailyPosts', post.id), {
        isPublished: false,
        updatedAt: serverTimestamp(),
      });
      setDpSuccess(`"${post.title}" পোস্টটি খসড়ায় (Draft) সরানো হয়েছে।`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `dailyPosts/${post.id}`);
    } finally {
      setPublishingDpId(null);
    }
  };

  const handleDeleteDailyPost = async (post: DailyPost) => {
    setDeletingDpId(post.id);
    setDpError('');
    setDpSuccess('');
    try {
      if (isManagedMediaUrl(post.imageUrl)) {
        await deleteStorageFileByUrl(post.imageUrl).catch(() => {});
      }
      await deleteDoc(doc(db, 'dailyPosts', post.id));
      setConfirmDeleteDpId(null);
      if (dpEditingPost?.id === post.id) {
        resetDailyPostForm();
      }
      setDpSuccess('পোস্টটি স্থায়ীভাবে ডিলিট করা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `dailyPosts/${post.id}`);
    } finally {
      setDeletingDpId(null);
    }
  };

  // --- Category Image Management Handlers ---
  const handleCategoryImageUpload = async (tier: CourseCategory, file: File | undefined) => {
    if (!file) return;
    setCatError((prev) => ({ ...prev, [tier]: '' }));
    setCatSuccess((prev) => ({ ...prev, [tier]: '' }));
    setCatStorageGuide(false);

    if (!isValidImageFile(file)) {
      setCatError((prev) => ({
        ...prev,
        [tier]: 'অনুগ্রহ করে একটি বৈধ ছবি ফাইল (JPG, PNG, WebP) নির্বাচন করুন।',
      }));
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setCatError((prev) => ({
        ...prev,
        [tier]: 'ছবির সাইজ সর্বোচ্চ ১৫ MB হতে পারবে।',
      }));
      return;
    }

    const prevDraft = catDrafts[tier];
    const savedLiveUrl = categoryImages[tier];
    setCatUploading(tier);
    setCatUploadInfo({ percent: 0, bytesTransferred: 0, totalBytes: file.size });

    const { promise } = startStorageUpload(file, `category-images/${tier}`, 'image', (info) =>
      setCatUploadInfo(info)
    );

    try {
      const url = await promise;
      setCatDrafts((prev) => ({ ...prev, [tier]: url }));
      setCatDirty((prev) => ({ ...prev, [tier]: true }));
      setCatSuccess((prev) => ({
        ...prev,
        [tier]: 'নতুন ছবি আপলোড হয়েছে। হোমপেজে দেখাতে নিচে "Save Changes" বাটন চাপুন।',
      }));

      // Clean up any previous abandoned unsaved upload draft
      if (
        prevDraft &&
        prevDraft !== url &&
        prevDraft !== savedLiveUrl &&
        isManagedMediaUrl(prevDraft)
      ) {
        void deleteStorageFileByUrl(prevDraft).catch(() => {});
      }
    } catch (err) {
      if (isStoragePermissionError(err)) {
        setCatStorageGuide(true);
        setCatError((prev) => ({
          ...prev,
          [tier]: 'Firebase Storage-এ আপলোডের অনুমতি নেই। Storage Rules প্রকাশ করুন অথবা ছবির URL দিন।',
        }));
      } else {
        setCatError((prev) => ({
          ...prev,
          [tier]: 'ছবি আপলোড ব্যর্থ হয়েছে: ' + (err instanceof Error ? err.message : ''),
        }));
      }
    } finally {
      setCatUploading(null);
      setCatUploadInfo({ percent: 0, bytesTransferred: 0, totalBytes: 0 });
    }
  };

  const handleSaveCategoryImage = async (tier: CourseCategory) => {
    setCatError((prev) => ({ ...prev, [tier]: '' }));
    setCatSuccess((prev) => ({ ...prev, [tier]: '' }));

    const cleanUrl = (catDrafts[tier] || '').trim().slice(0, 1000);
    if (!cleanUrl) {
      setCatError((prev) => ({
        ...prev,
        [tier]: 'অনুগ্রহ করে গ্যালারি থেকে ছবি আপলোড করুন অথবা ছবির URL দিন।',
      }));
      return;
    }

    const oldSavedUrl = categoryImages[tier];
    setCatSaving(tier);
    try {
      await setDoc(doc(db, 'categoryImages', tier), {
        category: tier,
        imageUrl: cleanUrl,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });

      if (oldSavedUrl && oldSavedUrl !== cleanUrl && isManagedMediaUrl(oldSavedUrl)) {
        void deleteStorageFileByUrl(oldSavedUrl).catch(() => {});
      }

      setCatDirty((prev) => ({ ...prev, [tier]: false }));
      setCatSuccess((prev) => ({
        ...prev,
        [tier]: `${CATEGORY_META[tier].enLabel} ক্যাটাগরির ছবি Save ও হোমপেজে আপডেট হয়েছে!`,
      }));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `categoryImages/${tier}`);
    } finally {
      setCatSaving(null);
    }
  };

  const handleDeleteCategoryImage = async (tier: CourseCategory) => {
    setCatError((prev) => ({ ...prev, [tier]: '' }));
    setCatSuccess((prev) => ({ ...prev, [tier]: '' }));
    setCatDeleting(tier);

    const savedUrl = categoryImages[tier];
    const draftUrl = catDrafts[tier];

    try {
      if (isManagedMediaUrl(draftUrl) && draftUrl !== savedUrl) {
        await deleteStorageFileByUrl(draftUrl).catch(() => {});
      }
      if (isManagedMediaUrl(savedUrl)) {
        await deleteStorageFileByUrl(savedUrl).catch(() => {});
      }
      if (savedUrl) {
        await deleteDoc(doc(db, 'categoryImages', tier));
      }

      setCatDrafts((prev) => ({ ...prev, [tier]: CATEGORY_META[tier].defaultImage }));
      setCatDirty((prev) => ({ ...prev, [tier]: false }));
      setConfirmDeleteCat(null);
      setCatSuccess((prev) => ({
        ...prev,
        [tier]: 'পুরোনো ছবি ডিলিট করে ডিফল্ট ছবি ফিরিয়ে আনা হয়েছে।',
      }));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `categoryImages/${tier}`);
    } finally {
      setCatDeleting(null);
    }
  };

  // --- Support Reply Handler ---
  const handleReplySupportTicket = async (ticket: SupportTicket, newStatus: 'open' | 'resolved') => {
    const replyText = (replyDrafts[ticket.id] ?? ticket.adminReply ?? '').trim().slice(0, 2000);
    setSavingReplyId(ticket.id);
    try {
      await updateDoc(doc(db, 'supportTickets', ticket.id), {
        adminReply: replyText,
        status: newStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `supportTickets/${ticket.id}`);
    } finally {
      setSavingReplyId(null);
    }
  };

  const renderStorageSetupBox = () => (
    <div className="p-4 sm:p-5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-3">
      <p className="font-semibold text-sm">
        {storageStatus === 'not-activated'
          ? `Firebase প্রজেক্টে (${FIREBASE_PROJECT_ID}) এখনো Firebase Storage চালু করা হয়নি`
          : 'Firebase Storage অনুমতি ও Rules সেটআপ প্রয়োজন'}
      </p>
      <p className="leading-relaxed">
        ১. নিচের লিংক থেকে Firebase Console → <strong>Storage</strong> পেজ খুলুন ও{' '}
        <strong>Get started</strong> ক্লিক করে বাকেট (
        <span className="font-mono">{FIREBASE_STORAGE_BUCKET}</span>) চালু করুন।
        <br />
        ২. Storage → <strong>Rules</strong> ট্যাবে গিয়ে নিচের Rules পেস্ট করে{' '}
        <strong>Publish</strong> করুন।
        <br />
        ৩. চালু না করা পর্যন্ত নিচের ইনপুট বক্সে সরাসরি <strong>Google Drive</strong> (Anyone with
        the link) বা যেকোনো ছবির/ভিডিওর URL দিলেও কাজ করবে!
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/storage`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#141416] text-white font-medium hover:bg-black/85"
        >
          <span>Firebase Storage খুলুন</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
        <a
          href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/storage/rules`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1D4ED8] text-white font-medium hover:bg-blue-800"
        >
          <span>Storage Rules খুলুন</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
        <button
          type="button"
          onClick={handleCopyStorageRules}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-amber-300 text-amber-950 font-medium hover:bg-amber-100 cursor-pointer"
        >
          {copiedRules ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-700" />
              <span>Rules কপি হয়েছে</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Storage Rules কপি করুন</span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={() => void refreshStorageStatus()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-amber-300 text-amber-950 font-medium hover:bg-amber-100 cursor-pointer"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${storageStatus === 'checking' ? 'animate-spin' : ''}`}
          />
          <span>পুনরায় যাচাই করুন</span>
        </button>
      </div>
    </div>
  );

  const activeCoursesCount = courses.filter((c) => !c.isArchived).length;
  const pendingOrdersCount = enrollments.filter((e) => e.status === 'pending').length;
  const openTicketsCount = supportTickets.filter((t) => t.status === 'open').length;
  const confirmedRevenue = enrollments
    .filter((e) => e.status === 'active')
    .reduce((sum, e) => sum + e.amountPaid, 0);

  return (
    <section id="admin-panel" className="py-14 sm:py-16 bg-[#F3F1EC] border-t border-black/10">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-medium text-emerald-800 mb-1.5">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>যাচাইকৃত এডমিন ({ADMIN_EMAIL})</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-semibold text-[#141416]">
              এডমিন কন্ট্রোল প্যানেল
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {!hasFirestoreCourses && (
              <button
                type="button"
                disabled={seeding}
                onClick={handleSeedStarterCourses}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-black/20 bg-white text-sm font-medium text-[#141416] hover:bg-black/5 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap min-h-[44px]"
              >
                <RefreshCw className={`w-4 h-4 ${seeding ? 'animate-spin' : ''}`} />
                {seeding ? 'সিঙ্ক হচ্ছে...' : 'স্টার্টার কোর্স ডেটাবেসে সেভ করুন'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveTab('courses');
                resetForm('diamond');
                setShowForm(true);
              }}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#141416] text-white text-sm font-medium hover:bg-black/85 transition-colors cursor-pointer whitespace-nowrap min-h-[44px]"
            >
              <Plus className="w-4 h-4" />
              নতুন কোর্স যোগ করুন
            </button>
          </div>
        </div>

        {/* 4-column KPI strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-8">
          <div className="bg-white border border-black/10 rounded-xl p-4 sm:p-5">
            <p className="text-xs text-[#52525B] mb-1">সক্রিয় কোর্স</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#141416]">
              {activeCoursesCount}
            </p>
          </div>
          <div className="bg-white border border-black/10 rounded-xl p-4 sm:p-5">
            <p className="text-xs text-[#52525B] mb-1">অনুমোদন অপেক্ষমান</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#B45309]">
              {pendingOrdersCount}
            </p>
          </div>
          <div className="bg-white border border-black/10 rounded-xl p-4 sm:p-5">
            <p className="text-xs text-[#52525B] mb-1">মোট এনরোলমেন্ট</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#141416]">
              {enrollments.length}
            </p>
          </div>
          <div className="bg-white border border-black/10 rounded-xl p-4 sm:p-5">
            <p className="text-xs text-[#52525B] mb-1">নিশ্চিত আয় (সক্রিয়)</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-emerald-800">
              ৳{confirmedRevenue.toLocaleString('en-US')}
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 p-1.5 bg-white border border-black/10 rounded-xl mb-8">
          {(
            [
              { key: 'courses', label: `কোর্সসমূহ (${courses.length})` },
              { key: 'daily-posts', label: `Daily Post Management (${dailyPosts.length})` },
              { key: 'category-images', label: 'Manage Category Images' },
              { key: 'orders', label: `অর্ডার (${enrollments.length})` },
              { key: 'announcements', label: `ঘোষণা (${announcements.length})` },
              { key: 'poster', label: 'পোস্টার ও টেলিগ্রাম' },
              { key: 'support', label: `সাপোর্ট (${openTicketsCount})` },
              { key: 'students', label: `শিক্ষার্থী (${students.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap min-h-[42px] ${
                activeTab === tab.key
                  ? 'bg-[#141416] text-white'
                  : 'text-[#52525B] hover:text-[#141416] hover:bg-black/5'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Create / Edit Course Form */}
        {activeTab === 'courses' && showForm && (
          <div
            id="course-editor-form"
            className="bg-white border border-black/10 rounded-xl p-4 sm:p-8 mb-8"
          >
            <div className="flex items-center justify-between mb-6 pb-4 border-b border-black/10">
              <h3 className="text-lg sm:text-xl font-semibold text-[#141416]">
                {editingCourse ? 'কোর্স সম্পাদনা ও মিডিয়া আপলোড' : 'নতুন কোর্স তৈরি করুন'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  activeUploadCancelRef.current?.();
                  setShowForm(false);
                }}
                className="px-3 py-1.5 rounded-lg border border-black/10 text-xs sm:text-sm text-[#52525B] hover:text-[#141416] cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>

            {formError && (
              <div className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {formError}
              </div>
            )}
            {formSuccess && (
              <div className="mb-5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{formSuccess}</span>
              </div>
            )}

            {uploadError && (
              <div className="mb-5 space-y-3">
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950">
                  {uploadError}
                </div>
                {needsStorageGuide && renderStorageSetupBox()}
              </div>
            )}

            <form noValidate onSubmit={handleSaveCourse} className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Thumbnail Image Upload & Preview Section */}
              <div className="md:col-span-2 p-4 sm:p-5 rounded-xl bg-[#FAF9F6] border border-black/10 grid grid-cols-1 sm:grid-cols-12 gap-5 items-start">
                <div className="sm:col-span-5 space-y-2">
                  <div className="aspect-[4/3] rounded-lg overflow-hidden border border-black/10 bg-[#EAE6DD]">
                    <SafeImage
                      src={imageUrl || CATEGORY_META[category].defaultImage}
                      alt={title || 'কোর্স থাম্বনেইল প্রিভিউ'}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#52525B]">
                    <span>থাম্বনেইল প্রিভিউ</span>
                    <span
                      className={
                        isManagedMediaUrl(imageUrl)
                          ? 'text-emerald-700 font-medium'
                          : 'text-[#52525B]'
                      }
                    >
                      {isManagedMediaUrl(imageUrl)
                        ? 'Firebase-এ সংরক্ষিত'
                        : 'ডিফল্ট / কাস্টম URL'}
                    </span>
                  </div>
                </div>

                <div className="sm:col-span-7 space-y-3">
                  <div>
                    <h4 className="text-sm font-semibold text-[#141416] flex items-center gap-2">
                      <ImageIcon className="w-4 h-4" />
                      কোর্স থাম্বনেইল ছবি (Thumbnail Image) *
                    </h4>
                    <p className="text-xs text-[#52525B] mt-0.5">
                      মোবাইলের Gallery থেকে সরাসরি ছবি নির্বাচন করুন। আপলোড হলে আসল Download URL
                      স্বয়ংক্রিয়ভাবে যুক্ত হবে।
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="relative inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#141416] text-white text-xs font-medium hover:bg-black/85 cursor-pointer whitespace-nowrap min-h-[44px] flex-1 sm:flex-none">
                      <Upload className="w-4 h-4" />
                      <span>
                        {uploadingTarget === 'thumbnail'
                          ? `আপলোড হচ্ছে ${uploadProgressInfo.percent}%`
                          : isManagedMediaUrl(imageUrl)
                          ? 'ছবি পরিবর্তন করুন'
                          : 'গ্যালারি থেকে ছবি আপলোড'}
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/*"
                        disabled={uploadingTarget !== null}
                        onClick={(e) => {
                          e.currentTarget.value = '';
                        }}
                        onChange={(e) => {
                          const inputEl = e.currentTarget;
                          const file = inputEl.files?.[0];
                          void handleCourseThumbnailUpload(file).finally(() => {
                            inputEl.value = '';
                          });
                        }}
                        className="sr-only"
                      />
                    </label>

                    {uploadingTarget === 'thumbnail' && (
                      <button
                        type="button"
                        onClick={handleCancelActiveUpload}
                        className="inline-flex items-center gap-1 px-3 py-2.5 rounded-lg border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 min-h-[44px] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>বাতিল</span>
                      </button>
                    )}

                    {imageUrl && imageUrl !== CATEGORY_META[category].defaultImage && (
                      <button
                        type="button"
                        disabled={uploadingTarget !== null}
                        onClick={handleDeleteCourseThumbnail}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 min-h-[44px] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>ছবি ডিলিট</span>
                      </button>
                    )}
                  </div>

                  {uploadingTarget === 'thumbnail' && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#141416]">
                        <span>
                          {formatBytes(uploadProgressInfo.bytesTransferred)} /{' '}
                          {formatBytes(uploadProgressInfo.totalBytes)}
                          {uploadProgressInfo.statusText ? ` · ${uploadProgressInfo.statusText}` : ''}
                        </span>
                        <span className="font-semibold">{uploadProgressInfo.percent}%</span>
                      </div>
                      <div className="w-full h-2 bg-black/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#141416] transition-all duration-150"
                          style={{ width: `${uploadProgressInfo.percent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {uploadError && uploadErrorTarget === 'thumbnail' && (
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                      {uploadError}
                    </div>
                  )}

                  <input
                    type="text"
                    maxLength={1000}
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="ছবির Download URL (আপলোড হলে এখানে স্বয়ংক্রিয়ভাবে বসবে)"
                    className="w-full px-3.5 py-2 bg-white border border-black/15 rounded-lg text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#52525B] mb-1">
                  কোর্সের শিরোনাম *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="যেমন: ডায়মন্ড ওয়েব ডেভেলপমেন্ট বুটক্যাম্প"
                  className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#52525B] mb-1">
                  ক্যাটাগরি (ডায়মন্ড / গোল্ড / প্লাটিনাম) *
                </label>
                <select
                  value={category}
                  onChange={(e) => {
                    const cat = e.target.value as CourseCategory;
                    setCategory(cat);
                    if (
                      !editingCourse &&
                      Object.values(CATEGORY_META).some((m) => m.defaultImage === imageUrl)
                    ) {
                      setImageUrl(CATEGORY_META[cat].defaultImage);
                    }
                  }}
                  className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm bg-white"
                >
                  <option value="diamond">ডায়মন্ড (Diamond)</option>
                  <option value="gold">গোল্ড (Gold)</option>
                  <option value="platinum">প্লাটিনাম (Platinum)</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-[#52525B] mb-1">
                  সংক্ষিপ্ত সাবটাইটেল *
                </label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  placeholder="কোর্সটির মূল আউটকাম এক লাইনে লিখুন"
                  className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#52525B] mb-1">
                  বিক্রয় মূল্য (৳ টাকা) *
                </label>
                <input
                  type="number"
                  required
                  min={0}
                  max={1000000}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#52525B] mb-1">
                  পূর্বের মূল্য (৳ টাকা) *
                </label>
                <input
                  type="number"
                  required
                  min={0}
                  max={1000000}
                  value={originalPrice}
                  onChange={(e) => setOriginalPrice(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#52525B] mb-1">সময়কাল *</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#52525B] mb-1">
                  ইন্সট্রাক্টর / মেন্টর *
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={instructor}
                  onChange={(e) => setInstructor(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-[#52525B] mb-1">
                  কোর্সের বিস্তারিত বিবরণ *
                </label>
                <textarea
                  rows={3}
                  required
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm"
                />
              </div>

              <div className="md:col-span-2 p-4 rounded-xl bg-[#FAF9F6] border border-black/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-semibold text-[#141416]">
                    কোর্স স্ট্যাটাস (Course Publish Status)
                  </h4>
                  <p className="text-xs text-[#52525B] mt-0.5">
                    প্রকাশিত (Published) অবস্থায় থাকলে অনুমোদিত শিক্ষার্থীরা ও হোমপেজে কোর্সটি দেখতে পারবে।
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setCourseIsArchived(false)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                      !courseIsArchived
                        ? 'bg-emerald-700 text-white'
                        : 'bg-white border border-black/15 text-[#52525B] hover:text-[#141416]'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>প্রকাশিত (Published)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCourseIsArchived(true)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                      courseIsArchived
                        ? 'bg-amber-700 text-white'
                        : 'bg-white border border-black/15 text-[#52525B] hover:text-[#141416]'
                    }`}
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>অপ্রকাশিত (Unpublished)</span>
                  </button>
                </div>
              </div>

              {/* Intro / Preview Video Upload + Live Preview */}
              <div className="md:col-span-2 p-4 sm:p-5 rounded-xl bg-[#FAF9F6] border border-black/10 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-semibold text-[#141416] flex items-center gap-2">
                      <Video className="w-4 h-4" />
                      কোর্স প্রিভিউ / ইন্ট্রো ভিডিও (MP4)
                      <span
                        className={`text-[11px] font-semibold ${
                          introVideoStatus === 'published' ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        · {introVideoStatus === 'published' ? 'Published' : 'Unpublished'}
                      </span>
                    </h4>
                    <p className="text-xs text-[#52525B] mt-0.5">
                      মোবাইলের Gallery বা File Manager থেকে সরাসরি ৫–১০ মিনিটের ভিডিও (MP4, MOV, WebM — ২৫০ MB পর্যন্ত) আপলোড করুন অথবা বড় ভিডিওর লিংক দিন।
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleIntroVideoStatus()}
                      className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg text-xs font-medium cursor-pointer min-h-[44px] border ${
                        introVideoStatus === 'published'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      {introVideoStatus === 'published' ? (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          <span>Published</span>
                        </>
                      ) : (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>Unpublished</span>
                        </>
                      )}
                    </button>

                    <label className="relative inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#141416] text-white text-xs font-medium hover:bg-black/85 cursor-pointer whitespace-nowrap min-h-[44px]">
                      <Upload className="w-4 h-4" />
                      <span>
                        {uploadingTarget === 'intro'
                          ? `আপলোড হচ্ছে ${uploadProgressInfo.percent}%`
                          : videoUrl
                          ? 'ভিডিও পরিবর্তন'
                          : 'ফোন থেকে ভিডিও আপলোড'}
                      </span>
                      <input
                        type="file"
                        accept="video/*,.mp4,.mov,.webm,.m4v,.mkv,.3gp"
                        disabled={uploadingTarget !== null}
                        onClick={(e) => {
                          e.currentTarget.value = '';
                        }}
                        onChange={(e) => {
                          const inputEl = e.currentTarget;
                          const file = inputEl.files?.[0];
                          void handleVideoUpload(file, 'intro').finally(() => {
                            inputEl.value = '';
                          });
                        }}
                        className="sr-only"
                      />
                    </label>

                    {uploadingTarget === 'intro' && (
                      <button
                        type="button"
                        onClick={handleCancelActiveUpload}
                        className="inline-flex items-center gap-1 px-3 py-2.5 rounded-lg border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 min-h-[44px] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>বাতিল</span>
                      </button>
                    )}

                    {videoUrl && uploadingTarget !== 'intro' && (
                      <button
                        type="button"
                        onClick={() => handleDeleteVideo('intro')}
                        className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 min-h-[44px] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>ডিলিট</span>
                      </button>
                    )}
                  </div>
                </div>

                {uploadingTarget === 'intro' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums text-[#141416]">
                      <span className="truncate">
                        {formatBytes(uploadProgressInfo.bytesTransferred)} /{' '}
                        {formatBytes(uploadProgressInfo.totalBytes)}
                        {uploadProgressInfo.statusText ? ` · ${uploadProgressInfo.statusText}` : ''}
                      </span>
                      <span className="font-semibold shrink-0">{uploadProgressInfo.percent}%</span>
                    </div>
                    <div className="w-full h-2 bg-black/10 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#141416] transition-all duration-150"
                        style={{ width: `${uploadProgressInfo.percent}%` }}
                      />
                    </div>
                  </div>
                )}

                {uploadError && uploadErrorTarget === 'intro' && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                    {uploadError}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    maxLength={1000}
                    value={videoUrl}
                    onChange={(e) => setVideoUrl(e.target.value)}
                    placeholder="Google Drive লিংক (Anyone with the link) অথবা YouTube / MP4 URL দিন"
                    className="flex-1 px-3.5 py-2.5 bg-white border border-black/15 rounded-lg text-xs font-mono min-h-[44px]"
                  />
                  <button
                    type="button"
                    disabled={savingLinkTarget === 'intro' || uploadingTarget !== null}
                    onClick={() => void handleSaveVideoLink('intro')}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg border border-black/20 bg-white text-xs font-medium text-[#141416] hover:bg-black/5 disabled:opacity-50 cursor-pointer whitespace-nowrap min-h-[44px]"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingLinkTarget === 'intro' ? 'সেভ হচ্ছে...' : 'লিংক সেভ'}</span>
                  </button>
                </div>

                {videoUrl.trim() && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[#52525B]">
                      <span>ইন্ট্রো ভিডিও প্রিভিউ</span>
                      <span
                        className={
                          isManagedMediaUrl(videoUrl)
                            ? 'text-emerald-700 font-medium'
                            : 'text-[#52525B]'
                        }
                      >
                        {isManagedMediaUrl(videoUrl)
                          ? 'Firebase-এ সংরক্ষিত'
                          : 'এক্সটার্নাল ভিডিও লিংক'}
                      </span>
                    </div>
                    <div className="aspect-video w-full max-w-xl rounded-xl overflow-hidden border border-black/10 bg-black">
                      <VideoPreview
                        url={videoUrl}
                        title={title || 'ইন্ট্রো ভিডিও প্রিভিউ'}
                        posterUrl={imageUrl}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Lessons & Lesson Videos */}
              <div className="md:col-span-2 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="block text-sm font-semibold text-[#141416]">
                      কোর্সের মডিউল ও লেসন ভিডিও ({lessonItems.length}/৩০) *
                    </label>
                    <p className="text-xs text-[#52525B]">
                      প্রতিটি লেসনে মোবাইলের Gallery/File Manager থেকে সরাসরি ৫–১০ মিনিটের ভিডিও (২৫০ MB পর্যন্ত) আপলোড
                      করুন এবং Published/Unpublished স্ট্যাটাস নিয়ন্ত্রণ করুন।
                    </p>
                  </div>
                  {lessonItems.length < 30 && (
                    <button
                      type="button"
                      onClick={() =>
                        setLessonItems((prev) => [
                          ...prev,
                          {
                            title: `মডিউল ${String(prev.length + 1).padStart(2, '0')}: `,
                            videoUrl: '',
                            status: 'published',
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-black/15 text-xs font-medium text-[#141416] hover:bg-black/5 cursor-pointer whitespace-nowrap min-h-[40px]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      নতুন লেসন
                    </button>
                  )}
                </div>

                <div className="space-y-4">
                  {lessonItems.map((item, idx) => (
                    <div
                      key={idx}
                      className="p-4 rounded-xl border border-black/10 bg-[#FAF9F6] space-y-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#141416] w-14 shrink-0 tabular-nums">
                          ভিডিও {idx + 1}
                        </span>
                        <input
                          type="text"
                          required
                          maxLength={120}
                          value={item.title}
                          onChange={(e) =>
                            setLessonItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, title: e.target.value } : row
                              )
                            )
                          }
                          placeholder="লেসনের শিরোনাম"
                          className="flex-1 min-w-[180px] px-3 py-2 bg-white border border-black/15 rounded-lg text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => void handleToggleLessonStatus(idx)}
                          title="ভিডিও Published / Unpublished পরিবর্তন করুন"
                          className={`inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap ${
                            item.status === 'published'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                              : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                          }`}
                        >
                          {item.status === 'published' ? (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              <span>Published</span>
                            </>
                          ) : (
                            <>
                              <EyeOff className="w-3.5 h-3.5" />
                              <span>Unpublished</span>
                            </>
                          )}
                        </button>
                        {lessonItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveLessonRow(idx)}
                            aria-label="লেসন সরান"
                            className="p-2 text-[#52525B] hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:pl-16">
                        <input
                          type="text"
                          maxLength={1000}
                          value={item.videoUrl}
                          onChange={(e) =>
                            setLessonItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, videoUrl: e.target.value } : row
                              )
                            )
                          }
                          placeholder="Google Drive / YouTube লিংক দিন বা পাশের বাটন থেকে ভিডিও আপলোড করুন"
                          className="flex-1 px-3 py-2 bg-white border border-black/15 rounded-lg text-xs font-mono min-h-[42px]"
                        />

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={savingLinkTarget === idx || uploadingTarget !== null}
                            onClick={() => void handleSaveVideoLink(idx)}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-black/20 bg-white text-xs font-medium text-[#141416] hover:bg-black/5 disabled:opacity-50 cursor-pointer whitespace-nowrap min-h-[42px]"
                          >
                            <Save className="w-3.5 h-3.5" />
                            <span>{savingLinkTarget === idx ? 'সেভ হচ্ছে...' : 'লিংক সেভ'}</span>
                          </button>

                          <label className="relative inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#141416] text-white text-xs font-medium hover:bg-black/85 cursor-pointer whitespace-nowrap min-h-[42px] flex-1 sm:flex-none">
                            <Upload className="w-3.5 h-3.5" />
                            <span>
                              {uploadingTarget === idx
                                ? `${uploadProgressInfo.percent}%`
                                : item.videoUrl
                                ? 'পরিবর্তন'
                                : 'ভিডিও আপলোড'}
                            </span>
                            <input
                              type="file"
                              accept="video/*,.mp4,.mov,.webm,.m4v,.mkv,.3gp"
                              disabled={uploadingTarget !== null}
                              onClick={(e) => {
                                e.currentTarget.value = '';
                              }}
                              onChange={(e) => {
                                const inputEl = e.currentTarget;
                                const file = inputEl.files?.[0];
                                void handleVideoUpload(file, idx).finally(() => {
                                  inputEl.value = '';
                                });
                              }}
                              className="sr-only"
                            />
                          </label>

                          {uploadingTarget === idx && (
                            <button
                              type="button"
                              onClick={handleCancelActiveUpload}
                              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 min-h-[42px] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>বাতিল</span>
                            </button>
                          )}

                          {item.videoUrl && uploadingTarget !== idx && (
                            <button
                              type="button"
                              onClick={() => handleDeleteVideo(idx)}
                              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 min-h-[42px] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>ডিলিট</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {uploadingTarget === idx && (
                        <div className="sm:pl-16 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums text-[#141416]">
                            <span className="truncate">
                              {formatBytes(uploadProgressInfo.bytesTransferred)} /{' '}
                              {formatBytes(uploadProgressInfo.totalBytes)}
                              {uploadProgressInfo.statusText
                                ? ` · ${uploadProgressInfo.statusText}`
                                : ''}
                            </span>
                            <span className="font-semibold shrink-0">{uploadProgressInfo.percent}%</span>
                          </div>
                          <div className="h-2 bg-black/10 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#141416] transition-all duration-150"
                              style={{ width: `${uploadProgressInfo.percent}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {uploadError && uploadErrorTarget === idx && (
                        <div className="sm:pl-16">
                          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                            {uploadError}
                          </div>
                        </div>
                      )}

                      {item.videoUrl.trim() && (
                        <div className="sm:pl-16 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] text-[#52525B]">
                            <span>ভিডিও {idx + 1} প্রিভিউ</span>
                            <span
                              className={
                                isManagedMediaUrl(item.videoUrl)
                                  ? 'text-emerald-700 font-medium'
                                  : 'text-[#52525B]'
                              }
                            >
                              {isManagedMediaUrl(item.videoUrl)
                                ? 'Firebase-এ সংরক্ষিত'
                                : 'এক্সটার্নাল লিংক'}
                            </span>
                          </div>
                          <div className="aspect-video w-full max-w-md rounded-lg overflow-hidden border border-black/10 bg-black">
                            <VideoPreview
                              url={item.videoUrl}
                              title={item.title}
                              posterUrl={imageUrl}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {formError && (
                  <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                    {formError}
                  </div>
                )}
                {uploadError && (
                  <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950">
                    {uploadError}
                  </div>
                )}
                {formSuccess && (
                  <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{formSuccess}</span>
                  </div>
                )}
              </div>

              <div className="md:col-span-2 flex flex-wrap items-center justify-end gap-3 pt-3 border-t border-black/10">
                <button
                  type="button"
                  onClick={() => {
                    activeUploadCancelRef.current?.();
                    setShowForm(false);
                  }}
                  className="px-5 py-2.5 rounded-lg border border-black/15 text-sm font-medium text-[#52525B] cursor-pointer min-h-[44px]"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={savingCourse || uploadingTarget !== null}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-[#141416] text-white text-sm font-medium hover:bg-black/85 disabled:opacity-50 cursor-pointer min-h-[44px]"
                >
                  <Save className="w-4 h-4" />
                  <span>
                    {savingCourse
                      ? 'Firestore-এ সেভ হচ্ছে...'
                      : uploadingTarget !== null
                      ? 'আপলোড শেষ হওয়া পর্যন্ত অপেক্ষা করুন...'
                      : 'কোর্স সংরক্ষণ করুন'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Tab 1: Courses (Mobile Cards + Desktop Table) */}
        {activeTab === 'courses' && (
          <div className="bg-white border border-black/10 rounded-xl overflow-hidden">
            <div className="px-5 sm:px-6 py-4 border-b border-black/10 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-[#141416]">সকল কোর্স তালিকা</p>
              <span className="text-xs text-[#52525B]">
                এডিট বাটনে ক্লিক করে ছবি ও ভিডিও আপলোড/পরিবর্তন/ডিলিট করুন
              </span>
            </div>

            {/* Mobile Card Layout */}
            <div className="md:hidden divide-y divide-black/10">
              {courses.map((course) => {
                const meta = CATEGORY_META[course.category];
                const isConfirmingDelete = confirmDeleteCourseId === course.id;
                const totalVideoCount =
                  (course.lessonVideos?.filter(Boolean).length || 0) + (course.videoUrl ? 1 : 0);
                const publishedVideoCount = getPublishedCourseVideos(course).length;
                return (
                  <div key={course.id} className="p-4 space-y-3">
                    <div className="flex items-start gap-3.5">
                      <div className="w-20 h-16 rounded-lg overflow-hidden border border-black/10 bg-[#EAE6DD] shrink-0">
                        <SafeImage
                          src={course.imageUrl}
                          fallbackSrc={meta.defaultImage}
                          alt={course.title}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs mb-1">
                          <span className={`font-semibold ${meta.accentClass}`}>
                            {meta.bnLabel}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-semibold text-[#141416]">
                            ৳{course.price.toLocaleString('en-US')}
                          </span>
                        </div>
                        <h4 className="text-sm font-semibold text-[#141416] line-clamp-2">
                          {course.title}
                        </h4>
                        <p className="text-xs text-[#52525B] line-clamp-1 mt-0.5">
                          {course.description}
                        </p>
                        <p className="text-xs text-[#52525B] mt-0.5">
                          {publishedVideoCount}/{totalVideoCount}টি Published ভিডিও ·{' '}
                          {course.isStarterPreview ? (
                            <span className="text-amber-700 font-medium">প্রিভিউ (সিঙ্ক করুন)</span>
                          ) : course.isArchived ? (
                            <span className="text-amber-700 font-medium">Unpublished (খসড়া)</span>
                          ) : (
                            <span className="text-emerald-700 font-medium">Published (প্রকাশিত)</span>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditForm(course)}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-black/15 text-xs font-medium text-[#141416] hover:bg-black/5 cursor-pointer flex-1 min-h-[40px]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        এডিট / মিডিয়া
                      </button>
                      {!course.isStarterPreview && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleToggleArchive(course)}
                            className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg border border-black/15 text-xs font-medium text-[#52525B] min-h-[40px] cursor-pointer"
                          >
                            {course.isArchived ? (
                              <>
                                <ArchiveRestore className="w-3.5 h-3.5" />
                                Publish করুন
                              </>
                            ) : (
                              <>
                                <Archive className="w-3.5 h-3.5" />
                                Unpublish
                              </>
                            )}
                          </button>
                          {isConfirmingDelete ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={deletingCourseId === course.id}
                                onClick={() => handleDeleteCourse(course)}
                                className="px-3 py-2 rounded-lg bg-red-700 text-white text-xs font-medium min-h-[40px] cursor-pointer"
                              >
                                {deletingCourseId === course.id ? 'মুছছে...' : 'নিশ্চিত'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCourseId(null)}
                                className="px-2.5 py-2 rounded-lg border border-black/15 text-xs min-h-[40px] cursor-pointer"
                              >
                                না
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCourseId(course.id)}
                              className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg border border-red-200 text-xs font-medium text-red-700 min-h-[40px] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              ডিলিট
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-black/10 text-xs text-[#52525B] bg-[#FAF9F6]">
                    <th className="py-3 px-6 font-medium">কোর্স ও থাম্বনেইল</th>
                    <th className="py-3 px-4 font-medium">ক্যাটাগরি</th>
                    <th className="py-3 px-4 font-medium">মূল্য</th>
                    <th className="py-3 px-4 font-medium">স্ট্যাটাস</th>
                    <th className="py-3 px-6 font-medium text-right">অ্যাকশন</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5 text-sm">
                  {courses.map((course) => {
                    const meta = CATEGORY_META[course.category];
                    const isConfirmingDelete = confirmDeleteCourseId === course.id;
                    const totalVideoCount =
                      (course.lessonVideos?.filter(Boolean).length || 0) +
                      (course.videoUrl ? 1 : 0);
                    const publishedVideoCount = getPublishedCourseVideos(course).length;
                    return (
                      <tr key={course.id} className="hover:bg-[#FAF9F6]/60">
                        <td className="py-4 px-6">
                          <div className="flex items-center gap-3.5 min-w-[220px]">
                            <div className="w-16 h-12 rounded-lg overflow-hidden border border-black/10 bg-[#EAE6DD] shrink-0">
                              <SafeImage
                                src={course.imageUrl}
                                fallbackSrc={meta.defaultImage}
                                alt={course.title}
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="font-medium text-[#141416] truncate max-w-[260px]">
                                {course.title}
                              </div>
                              <div className="text-xs text-[#52525B] truncate max-w-[260px]">
                                {course.description}
                              </div>
                              <div className="text-xs text-[#52525B] mt-0.5">
                                {course.duration} · {publishedVideoCount}/{totalVideoCount}টি Published ভিডিও
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-4 px-4 whitespace-nowrap">
                          <span className={`text-xs font-medium ${meta.accentClass}`}>
                            {meta.bnLabel}
                          </span>
                        </td>
                        <td className="py-4 px-4 font-mono tabular-nums whitespace-nowrap">
                          ৳{course.price.toLocaleString('en-US')}
                        </td>
                        <td className="py-4 px-4 whitespace-nowrap">
                          {course.isStarterPreview ? (
                            <span className="text-xs text-amber-700 font-medium">
                              প্রিভিউ (সিঙ্ক করুন)
                            </span>
                          ) : course.isArchived ? (
                            <span className="text-xs text-amber-700 font-medium">
                              Unpublished (খসড়া)
                            </span>
                          ) : (
                            <span className="text-xs text-emerald-700 font-medium">
                              Published (প্রকাশিত)
                            </span>
                          )}
                        </td>
                        <td className="py-4 px-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditForm(course)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-black/15 text-xs font-medium text-[#141416] hover:bg-black/5 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              এডিট
                            </button>
                            {!course.isStarterPreview && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleArchive(course)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-black/15 text-xs font-medium text-[#52525B] hover:text-[#141416] hover:bg-black/5 cursor-pointer"
                                >
                                  {course.isArchived ? (
                                    <>
                                      <ArchiveRestore className="w-3.5 h-3.5" />
                                      Publish
                                    </>
                                  ) : (
                                    <>
                                      <Archive className="w-3.5 h-3.5" />
                                      Unpublish
                                    </>
                                  )}
                                </button>
                                {isConfirmingDelete ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={deletingCourseId === course.id}
                                      onClick={() => handleDeleteCourse(course)}
                                      className="px-2.5 py-1.5 rounded-md bg-red-700 text-white text-xs font-medium hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                                    >
                                      {deletingCourseId === course.id ? 'মুছছে...' : 'নিশ্চিত মুছুন'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteCourseId(null)}
                                      className="px-2 py-1.5 rounded-md border border-black/15 text-xs text-[#52525B] hover:bg-black/5 cursor-pointer"
                                    >
                                      না
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteCourseId(course.id)}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    ডিলিট
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 2: Orders */}
        {activeTab === 'orders' && (
          <div className="bg-white border border-black/10 rounded-xl overflow-hidden">
            {enrollments.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#52525B]">
                এখনো কোনো শিক্ষার্থীর অর্ডার বা এনরোলমেন্ট জমা পড়েনি।
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-black/10 text-xs text-[#52525B] bg-[#FAF9F6]">
                      <th className="py-3 px-6 font-medium">শিক্ষার্থী ও যোগাযোগ</th>
                      <th className="py-3 px-4 font-medium">কোর্স</th>
                      <th className="py-3 px-4 font-medium">পেমেন্ট ও TxnID</th>
                      <th className="py-3 px-4 font-medium">স্ট্যাটাস</th>
                      <th className="py-3 px-6 font-medium text-right">অনুমোদন</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5 text-sm">
                    {enrollments.map((order) => (
                      <tr key={order.id} className="hover:bg-[#FAF9F6]/60">
                        <td className="py-4 px-6">
                          <div className="font-medium text-[#141416]">{order.studentName}</div>
                          <div className="text-xs text-[#52525B]">{order.contactInfo}</div>
                        </td>
                        <td className="py-4 px-4">
                          <div className="font-medium text-[#141416]">{order.courseTitle}</div>
                          <div className="text-xs text-[#52525B]">
                            {CATEGORY_META[order.category].bnLabel} ·{' '}
                            <span className="font-mono tabular-nums">
                              ৳{order.amountPaid.toLocaleString('en-US')}
                            </span>
                          </div>
                        </td>
                        <td className="py-4 px-4 whitespace-nowrap">
                          <div className="text-xs font-medium text-[#141416]">
                            {order.paymentMethod === 'bkash'
                              ? 'বিকাশ (bKash)'
                              : order.paymentMethod === 'nagad'
                              ? 'নগদ (Nagad)'
                              : order.paymentMethod === 'rocket'
                              ? 'রকেট (Rocket)'
                              : order.paymentMethod}
                          </div>
                          <div className="text-xs font-mono text-[#52525B]">
                            {order.transactionId}
                          </div>
                        </td>
                        <td className="py-4 px-4 whitespace-nowrap">
                          {order.status === 'active' ? (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                              <CheckCircle2 className="w-4 h-4" />
                              সক্রিয়
                            </span>
                          ) : order.status === 'pending' ? (
                            <span className="text-xs font-medium text-amber-700">
                              যাচাইকরণাধীন
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#52525B]">
                              <XCircle className="w-4 h-4" />
                              বাতিল
                            </span>
                          )}
                        </td>
                        <td className="py-4 px-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {order.status !== 'active' && (
                              <button
                                type="button"
                                onClick={() => handleUpdateOrderStatus(order.id, 'active')}
                                className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-xs font-medium hover:bg-emerald-800 cursor-pointer"
                              >
                                অনুমোদন করুন
                              </button>
                            )}
                            {order.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => handleUpdateOrderStatus(order.id, 'cancelled')}
                                className="px-3 py-1.5 rounded-md border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50 cursor-pointer"
                              >
                                বাতিল
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Tab 1.5: Daily Post Management */}
        {activeTab === 'daily-posts' && (() => {
          const activeLivePost = dailyPosts.find((p) => p.isPublished);
          return (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Create / Edit Daily Post Form */}
              <div
                id="daily-post-editor-form"
                className="lg:col-span-5 bg-white border border-black/10 rounded-xl p-5 sm:p-6"
              >
                <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-black/10">
                  <div className="flex items-center gap-2">
                    <FileText className="w-5 h-5 text-[#141416]" />
                    <h3 className="text-lg font-semibold text-[#141416]">
                      {dpEditingPost ? 'পোস্ট এডিট করুন' : 'নতুন Daily Post তৈরি করুন'}
                    </h3>
                  </div>
                  {dpEditingPost && (
                    <button
                      type="button"
                      onClick={resetDailyPostForm}
                      className="px-2.5 py-1 rounded-md border border-black/15 text-xs text-[#52525B] hover:text-[#141416] cursor-pointer"
                    >
                      নতুন তৈরি
                    </button>
                  )}
                </div>

                {dpError && (
                  <div className="mb-4 space-y-2">
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                      {dpError}
                    </div>
                    {dpStorageGuide && renderStorageSetupBox()}
                  </div>
                )}

                {dpSuccess && (
                  <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{dpSuccess}</span>
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveDailyPost(true);
                  }}
                  className="space-y-4"
                >
                  <div>
                    <label className="block text-xs font-medium text-[#52525B] mb-1">
                      পোস্টের শিরোনাম (Title) *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={140}
                      value={dpTitle}
                      onChange={(e) => setDpTitle(e.target.value)}
                      placeholder="যেমন: আজকের বিশেষ ব্যাচ ও নতুন অফার"
                      className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#52525B] mb-1">
                      বিস্তারিত বিবরণ (Description) *
                    </label>
                    <textarea
                      rows={4}
                      required
                      maxLength={2000}
                      value={dpDescription}
                      onChange={(e) => setDpDescription(e.target.value)}
                      placeholder="হোমপেজের প্রধান অংশে যে বিবরণ দেখাতে চান তা লিখুন..."
                      className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#52525B] mb-1">
                      বাটনের লেখা (Button Text) *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={60}
                      value={dpButtonText}
                      onChange={(e) => setDpButtonText(e.target.value)}
                      placeholder="যেমন: কোর্সসমূহ দেখুন / এখনই ভর্তি হোন"
                      className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm"
                    />
                  </div>

                  {/* Mobile Image Upload + Preview */}
                  <div className="p-3.5 rounded-lg bg-[#FAF9F6] border border-black/10 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#141416]">
                        পোস্টের ছবি (মোবাইল গ্যালারি থেকে আপলোড) *
                      </span>
                      <div className="flex items-center gap-2">
                        <label className="relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#141416] text-white text-xs font-medium hover:bg-black/85 cursor-pointer whitespace-nowrap min-h-[40px]">
                          <Upload className="w-3.5 h-3.5" />
                          <span>
                            {dpUploading
                              ? `আপলোড ${dpUploadInfo.percent}%`
                              : 'গ্যালারি থেকে ছবি'}
                          </span>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/*"
                            disabled={dpUploading}
                            onChange={(e) => {
                              const inputEl = e.currentTarget;
                              const file = inputEl.files?.[0];
                              void handleDailyPostImageUpload(file).finally(() => {
                                inputEl.value = '';
                              });
                            }}
                            className="sr-only"
                          />
                        </label>
                        {dpImageUrl && dpImageUrl !== DEFAULT_HERO_POSTER && (
                          <button
                            type="button"
                            disabled={dpUploading}
                            onClick={handleDeleteDailyPostImage}
                            className="px-2.5 py-2 rounded-lg border border-red-200 bg-white text-xs text-red-700 min-h-[40px] cursor-pointer"
                          >
                            রিসেট
                          </button>
                        )}
                      </div>
                    </div>

                    {dpUploading && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                          <span>
                            {formatBytes(dpUploadInfo.bytesTransferred)} /{' '}
                            {formatBytes(dpUploadInfo.totalBytes)}
                          </span>
                          <span>{dpUploadInfo.percent}%</span>
                        </div>
                        <div className="h-2 bg-black/10 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#141416] transition-all"
                            style={{ width: `${dpUploadInfo.percent}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="aspect-[16/10] rounded-lg overflow-hidden border border-black/10 bg-white">
                      <SafeImage
                        src={dpImageUrl || DEFAULT_HERO_POSTER}
                        fallbackSrc={DEFAULT_HERO_POSTER}
                        alt={dpTitle || 'Daily Post প্রিভিউ'}
                        className="w-full h-full object-cover"
                      />
                    </div>

                    <input
                      type="text"
                      maxLength={1000}
                      value={dpImageUrl}
                      onChange={(e) => setDpImageUrl(e.target.value)}
                      placeholder="আপলোডকৃত ছবির URL অথবা সরাসরি ইমেজ লিংক"
                      className="w-full px-3 py-2 bg-white border border-black/15 rounded-md text-xs font-mono"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                    <button
                      type="submit"
                      disabled={dpSaving || dpUploading}
                      className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-emerald-700 text-white text-sm font-medium hover:bg-emerald-800 disabled:opacity-50 cursor-pointer min-h-[44px]"
                    >
                      <Save className="w-4 h-4" />
                      <span>
                        {dpSaving
                          ? 'Publish হচ্ছে...'
                          : dpEditingPost
                          ? 'আপডেট ও Publish করুন'
                          : 'Publish করুন'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={dpSaving || dpUploading}
                      onClick={() => void handleSaveDailyPost(false)}
                      className="px-4 py-2.5 rounded-lg border border-black/15 bg-white text-xs sm:text-sm font-medium text-[#141416] hover:bg-black/5 disabled:opacity-50 cursor-pointer min-h-[44px]"
                    >
                      খসড়া সেভ
                    </button>
                  </div>
                </form>
              </div>

              {/* Saved Daily Posts List */}
              <div className="lg:col-span-7 bg-white border border-black/10 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-black/10 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-[#141416]">
                      সংরক্ষিত Daily Posts ({dailyPosts.length})
                    </h3>
                    <p className="text-xs text-[#52525B] mt-0.5">
                      যে পোস্টটি সর্বশেষ Publish করা হবে সেটিই হোমপেজে দেখাবে (নতুন পোস্ট না দিলে সর্বশেষ পোস্টটিই স্থায়ী থাকবে)।
                    </p>
                  </div>
                </div>

                {dailyPosts.length === 0 ? (
                  <div className="p-10 text-center text-sm text-[#52525B]">
                    এখনো কোনো Daily Post তৈরি করা হয়নি। বাম পাশের ফর্ম থেকে প্রথম পোস্ট তৈরি করে Publish করুন।
                  </div>
                ) : (
                  <div className="divide-y divide-black/10">
                    {dailyPosts.map((post) => {
                      const isLiveOnHome = activeLivePost?.id === post.id;
                      const isEditingThis = dpEditingPost?.id === post.id;
                      return (
                        <div
                          key={post.id}
                          className={`p-5 sm:p-6 space-y-3 ${
                            isLiveOnHome ? 'bg-emerald-50/40' : ''
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                            <div className="flex items-start gap-4 min-w-0">
                              <div className="w-24 h-16 rounded-lg overflow-hidden border border-black/10 bg-[#EAE6DD] shrink-0">
                                <SafeImage
                                  src={post.imageUrl || DEFAULT_HERO_POSTER}
                                  alt={post.title}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2 text-xs mb-1">
                                  {isLiveOnHome ? (
                                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      হোমপেজে লাইভ (Active)
                                    </span>
                                  ) : post.isPublished ? (
                                    <span className="font-medium text-blue-700">
                                      পূর্বে প্রকাশিত (Published)
                                    </span>
                                  ) : (
                                    <span className="font-medium text-amber-700">
                                      খসড়া (Draft)
                                    </span>
                                  )}
                                  {isEditingThis && (
                                    <span className="text-[11px] font-medium text-[#1D4ED8]">
                                      · এডিট হচ্ছে
                                    </span>
                                  )}
                                </div>
                                <h4 className="text-base font-semibold text-[#141416]">
                                  {post.title}
                                </h4>
                                <p className="text-sm text-[#52525B] mt-1 whitespace-pre-line line-clamp-3">
                                  {post.description}
                                </p>
                                <p className="text-xs text-[#52525B] mt-2">
                                  বাটন লেখা:{' '}
                                  <span className="font-medium text-[#141416]">
                                    {post.buttonText}
                                  </span>
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {!isLiveOnHome ? (
                                <button
                                  type="button"
                                  disabled={publishingDpId === post.id}
                                  onClick={() => void handlePublishDailyPost(post)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-700 text-white text-xs font-medium hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  {publishingDpId === post.id
                                    ? 'Publish হচ্ছে...'
                                    : 'Publish করুন'}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={publishingDpId === post.id}
                                  onClick={() => void handleUnpublishDailyPost(post)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-black/15 text-xs font-medium text-[#52525B] hover:bg-black/5 disabled:opacity-50 cursor-pointer"
                                >
                                  <EyeOff className="w-3.5 h-3.5" />
                                  খসড়ায় নিন
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => openEditDailyPost(post)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-black/15 text-xs font-medium text-[#141416] hover:bg-black/5 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Edit
                              </button>

                              {confirmDeleteDpId === post.id ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={deletingDpId === post.id}
                                    onClick={() => void handleDeleteDailyPost(post)}
                                    className="px-2.5 py-1.5 rounded-md bg-red-700 text-white text-xs font-medium hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                                  >
                                    {deletingDpId === post.id ? 'মুছছে...' : 'নিশ্চিত মুছুন'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteDpId(null)}
                                    className="px-2 py-1.5 rounded-md border border-black/15 text-xs text-[#52525B] cursor-pointer"
                                  >
                                    না
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteDpId(post.id)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Delete
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* Tab 1.6: Manage Category Images (Diamond, Gold, Platinum) */}
        {activeTab === 'category-images' && (
          <div className="space-y-6">
            <div className="bg-white border border-black/10 rounded-xl p-5 sm:p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-lg sm:text-xl font-semibold text-[#141416]">
                    Manage Category Images (Diamond · Gold · Platinum)
                  </h3>
                  <p className="text-xs sm:text-sm text-[#52525B] mt-1">
                    মোবাইল গ্যালারি থেকে প্রতিটি ক্যাটাগরির নতুন ছবি নির্বাচন করুন, প্রিভিউ যাচাই
                    করুন এবং <strong>Save Changes</strong> চাপুন। Save করলে সাথে সাথেই হোমপেজের ছবি
                    আপডেট হবে।
                  </p>
                </div>
              </div>
              {catStorageGuide && <div className="mt-4">{renderStorageSetupBox()}</div>}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {(['diamond', 'gold', 'platinum'] as CourseCategory[]).map((tier) => {
                const meta = CATEGORY_META[tier];
                const savedUrl = categoryImages[tier];
                const draftUrl = catDrafts[tier] || savedUrl || meta.defaultImage;
                const isUploadingThis = catUploading === tier;
                const isSavingThis = catSaving === tier;
                const isDeletingThis = catDeleting === tier;
                const isDirty = catDirty[tier] || draftUrl !== (savedUrl || meta.defaultImage);
                const hasCustomOrDraft =
                  Boolean(savedUrl) || draftUrl !== meta.defaultImage;

                return (
                  <div
                    key={tier}
                    className="bg-white border border-black/10 rounded-xl overflow-hidden flex flex-col"
                  >
                    <div className="p-4 sm:p-5 border-b border-black/10 flex items-center justify-between gap-2">
                      <div>
                        <span className={`text-xs font-semibold ${meta.accentClass}`}>
                          {meta.enLabel} Category
                        </span>
                        <h4 className="text-base font-semibold text-[#141416]">
                          {meta.bnLabel} ক্যাটাগরি
                        </h4>
                      </div>
                      <span
                        className={`text-[11px] font-medium px-2 py-0.5 rounded-md ${
                          isDirty
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : savedUrl
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-[#FAF9F6] text-[#52525B] border border-black/10'
                        }`}
                      >
                        {isDirty ? 'Save বাকি' : savedUrl ? 'হোমপেজে লাইভ' : 'ডিফল্ট ছবি'}
                      </span>
                    </div>

                    {/* Preview Box */}
                    <div className="p-4 sm:p-5 space-y-4 flex-1 flex flex-col">
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-medium text-[#52525B]">
                          বর্তমান ছবি প্রিভিউ (Preview)
                        </p>
                        <div className="aspect-[4/3] rounded-lg overflow-hidden border border-black/10 bg-[#EAE6DD]">
                          <SafeImage
                            src={draftUrl}
                            fallbackSrc={meta.defaultImage}
                            alt={`${meta.bnLabel} ক্যাটাগরি প্রিভিউ`}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      </div>

                      {catError[tier] && (
                        <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                          {catError[tier]}
                        </div>
                      )}

                      {catSuccess[tier] && (
                        <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{catSuccess[tier]}</span>
                        </div>
                      )}

                      {isUploadingThis && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#141416]">
                            <span>
                              {formatBytes(catUploadInfo.bytesTransferred)} /{' '}
                              {formatBytes(catUploadInfo.totalBytes)}
                            </span>
                            <span className="font-semibold">{catUploadInfo.percent}%</span>
                          </div>
                          <div className="h-2 bg-black/10 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#141416] transition-all duration-150"
                              style={{ width: `${catUploadInfo.percent}%` }}
                            />
                          </div>
                        </div>
                      )}

                      <div className="space-y-2">
                        <label className="relative w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#141416] text-white text-xs sm:text-sm font-medium hover:bg-black/85 cursor-pointer min-h-[44px]">
                          <Upload className="w-4 h-4" />
                          <span>
                            {isUploadingThis
                              ? `আপলোড হচ্ছে ${catUploadInfo.percent}%`
                              : 'Change Image (গ্যালারি থেকে)'}
                          </span>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/*"
                            disabled={catUploading !== null || isSavingThis || isDeletingThis}
                            onChange={(e) => {
                              const inputEl = e.currentTarget;
                              const file = inputEl.files?.[0];
                              void handleCategoryImageUpload(tier, file).finally(() => {
                                inputEl.value = '';
                              });
                            }}
                            className="sr-only"
                          />
                        </label>

                        <input
                          type="text"
                          maxLength={1000}
                          value={draftUrl}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCatDrafts((prev) => ({ ...prev, [tier]: val }));
                            setCatDirty((prev) => ({ ...prev, [tier]: true }));
                          }}
                          placeholder="ছবির Download URL"
                          className="w-full px-3 py-2 bg-[#FAF9F6] border border-black/15 rounded-lg text-xs font-mono"
                        />
                      </div>

                      <div className="mt-auto pt-2 space-y-2">
                        <button
                          type="button"
                          disabled={
                            isUploadingThis || isSavingThis || isDeletingThis || !draftUrl.trim()
                          }
                          onClick={() => void handleSaveCategoryImage(tier)}
                          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-emerald-700 text-white text-xs sm:text-sm font-medium hover:bg-emerald-800 disabled:opacity-50 cursor-pointer min-h-[44px]"
                        >
                          <Save className="w-4 h-4" />
                          <span>{isSavingThis ? 'Save হচ্ছে...' : 'Save Changes'}</span>
                        </button>

                        {hasCustomOrDraft &&
                          (confirmDeleteCat === tier ? (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={isDeletingThis}
                                onClick={() => void handleDeleteCategoryImage(tier)}
                                className="flex-1 py-2 px-3 rounded-lg bg-red-700 text-white text-xs font-medium hover:bg-red-800 disabled:opacity-50 cursor-pointer min-h-[40px]"
                              >
                                {isDeletingThis ? 'ডিলিট হচ্ছে...' : 'নিশ্চিত ডিলিট করুন'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCat(null)}
                                className="px-3 py-2 rounded-lg border border-black/15 text-xs text-[#52525B] cursor-pointer min-h-[40px]"
                              >
                                না
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isUploadingThis || isSavingThis || isDeletingThis}
                              onClick={() => setConfirmDeleteCat(tier)}
                              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 cursor-pointer min-h-[40px]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>পুরোনো ছবি ডিলিট / ডিফল্ট ফিরুন</span>
                            </button>
                          ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Tab 3: Announcements */}
        {activeTab === 'announcements' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 bg-white border border-black/10 rounded-xl p-5 sm:p-6">
              <div className="flex items-center gap-2 mb-4 pb-3 border-b border-black/10">
                <Megaphone className="w-5 h-5 text-[#141416]" />
                <h3 className="text-lg font-semibold text-[#141416]">নতুন ঘোষণা তৈরি করুন</h3>
              </div>

              {annError && (
                <div className="mb-4 space-y-2">
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                    {annError}
                  </div>
                  {annStorageGuide && renderStorageSetupBox()}
                </div>
              )}

              {annSuccess && (
                <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  {annSuccess}
                </div>
              )}

              <form onSubmit={handleSaveAnnouncement} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#52525B] mb-1">
                    ঘোষণার শিরোনাম (Title) *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    placeholder="যেমন: নতুন ব্যাচে ভর্তি চলছে / বিশেষ অফার"
                    className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52525B] mb-1">
                    বিস্তারিত বিবরণ (Description) *
                  </label>
                  <textarea
                    rows={4}
                    required
                    maxLength={2000}
                    value={annDesc}
                    onChange={(e) => setAnnDesc(e.target.value)}
                    placeholder="সকল শিক্ষার্থীর উদ্দেশ্যে বিস্তারিত বার্তা লিখুন..."
                    className="w-full px-3.5 py-2.5 border border-black/15 rounded-lg text-sm"
                  />
                </div>

                <div className="p-3.5 rounded-lg bg-[#FAF9F6] border border-black/10 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#141416]">
                      ঘোষণার ছবি (ঐচ্ছিক)
                    </span>
                    <div className="flex items-center gap-2">
                      <label className="relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#141416] text-white text-xs font-medium hover:bg-black/85 cursor-pointer whitespace-nowrap min-h-[40px]">
                        <Upload className="w-3.5 h-3.5" />
                        <span>
                          {annUploading ? `আপলোড ${annUploadInfo.percent}%` : 'গ্যালারি থেকে ছবি'}
                        </span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/*"
                          disabled={annUploading}
                          onChange={(e) => {
                            const inputEl = e.currentTarget;
                            const file = inputEl.files?.[0];
                            void handleAnnouncementImageUpload(file).finally(() => {
                              inputEl.value = '';
                            });
                          }}
                          className="sr-only"
                        />
                      </label>
                      {annImageUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isManagedMediaUrl(annImageUrl)) {
                              void deleteStorageFileByUrl(annImageUrl).catch(() => {});
                            }
                            setAnnImageUrl('');
                          }}
                          className="px-2.5 py-2 rounded-lg border border-red-200 bg-white text-xs text-red-700 min-h-[40px] cursor-pointer"
                        >
                          মুছুন
                        </button>
                      )}
                    </div>
                  </div>

                  {annUploading && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                        <span>
                          {formatBytes(annUploadInfo.bytesTransferred)} /{' '}
                          {formatBytes(annUploadInfo.totalBytes)}
                        </span>
                        <span>{annUploadInfo.percent}%</span>
                      </div>
                      <div className="h-2 bg-black/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#141416] transition-all"
                          style={{ width: `${annUploadInfo.percent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {annImageUrl && (
                    <div className="aspect-[16/9] rounded-lg overflow-hidden border border-black/10 bg-white">
                      <SafeImage
                        src={annImageUrl}
                        alt="ঘোষণার প্রিভিউ"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}

                  <input
                    type="text"
                    maxLength={1000}
                    value={annImageUrl}
                    onChange={(e) => setAnnImageUrl(e.target.value)}
                    placeholder="অথবা ছবির URL দিন (ঐচ্ছিক)"
                    className="w-full px-3 py-2 bg-white border border-black/15 rounded-md text-xs font-mono"
                  />
                </div>

                <label className="flex items-center gap-2.5 text-sm text-[#141416] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={annPublished}
                    onChange={(e) => setAnnPublished(e.target.checked)}
                    className="w-4 h-4 rounded border-black/30"
                  />
                  <span>তৈরির সাথে সাথেই পাবলিশ করুন (সকল ইউজারের ড্যাশবোর্ডে দেখাবে)</span>
                </label>

                <button
                  type="submit"
                  disabled={annSaving || annUploading}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#141416] text-white text-sm font-medium hover:bg-black/85 disabled:opacity-50 cursor-pointer min-h-[44px]"
                >
                  {annSaving
                    ? 'সংরক্ষণ হচ্ছে...'
                    : annPublished
                    ? 'ঘোষণা পাবলিশ করুন'
                    : 'খসড়া সেভ করুন'}
                </button>
              </form>
            </div>

            <div className="lg:col-span-7 bg-white border border-black/10 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-black/10 flex items-center justify-between">
                <h3 className="text-base font-semibold text-[#141416]">
                  সকল ঘোষণা ({announcements.length})
                </h3>
                <span className="text-xs text-[#52525B]">রিয়েল-টাইম Firebase রেকর্ড</span>
              </div>

              {announcements.length === 0 ? (
                <div className="p-10 text-center text-sm text-[#52525B]">
                  এখনো কোনো ঘোষণা তৈরি করা হয়নি।
                </div>
              ) : (
                <div className="divide-y divide-black/10">
                  {announcements.map((ann) => (
                    <div key={ann.id} className="p-5 sm:p-6 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                        <div className="flex items-start gap-4 min-w-0">
                          {ann.imageUrl && (
                            <div className="w-20 h-16 rounded-lg overflow-hidden border border-black/10 bg-[#EAE6DD] shrink-0">
                              <SafeImage
                                src={ann.imageUrl}
                                alt={ann.title}
                                className="w-full h-full object-cover"
                              />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs mb-1">
                              <span
                                className={`font-semibold ${
                                  ann.isPublished ? 'text-emerald-700' : 'text-amber-700'
                                }`}
                              >
                                {ann.isPublished ? 'প্রকাশিত (Live)' : 'খসড়া (Draft)'}
                              </span>
                            </div>
                            <h4 className="text-base font-semibold text-[#141416]">{ann.title}</h4>
                            <p className="text-sm text-[#52525B] mt-1 whitespace-pre-line">
                              {ann.description}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleAnnouncementPublish(ann)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-black/15 text-xs font-medium text-[#141416] hover:bg-black/5 cursor-pointer"
                          >
                            {ann.isPublished ? (
                              <>
                                <EyeOff className="w-3.5 h-3.5" />
                                আনপাবলিশ
                              </>
                            ) : (
                              <>
                                <Eye className="w-3.5 h-3.5" />
                                পাবলিশ করুন
                              </>
                            )}
                          </button>

                          {confirmDeleteAnnId === ann.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleDeleteAnnouncement(ann)}
                                className="px-2.5 py-1.5 rounded-md bg-red-700 text-white text-xs font-medium hover:bg-red-800 cursor-pointer"
                              >
                                নিশ্চিত মুছুন
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteAnnId(null)}
                                className="px-2 py-1.5 rounded-md border border-black/15 text-xs text-[#52525B] cursor-pointer"
                              >
                                না
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAnnId(ann.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              ডিলিট
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 4: Change Homepage Poster */}
        {activeTab === 'poster' && (
          <div className="bg-white border border-black/10 rounded-xl p-5 sm:p-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 mb-6 border-b border-black/10">
              <div>
                <h3 className="text-xl font-semibold text-[#141416]">
                  হোমপেজ পোস্টার পরিবর্তন করুন (Change Poster)
                </h3>
                <p className="text-sm text-[#52525B] mt-1">
                  মোবাইল গ্যালারি থেকে নতুন পোস্টার আপলোড করে প্রিভিউ দেখুন; আপলোড সম্পন্ন হলেই
                  হোমপেজে সংরক্ষিত হবে।
                </p>
              </div>
              <button
                type="button"
                disabled={posterSaving}
                onClick={handleResetDefaultPoster}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-black/15 text-xs font-medium text-[#141416] hover:bg-black/5 cursor-pointer self-start min-h-[40px]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                ডিফল্ট পোস্টারে ফিরুন
              </button>
            </div>

            {posterError && (
              <div className="mb-5 space-y-2">
                <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {posterError}
                </div>
                {posterStorageGuide && renderStorageSetupBox()}
              </div>
            )}

            {posterSuccess && (
              <div className="mb-5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                {posterSuccess}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-7 space-y-2.5">
                <p className="text-xs font-medium text-[#52525B]">
                  পোস্টার প্রিভিউ (হোমপেজে যেমন দেখাবে)
                </p>
                <div className="aspect-[16/10] rounded-xl overflow-hidden border border-black/10 bg-[#EAE6DD]">
                  <SafeImage
                    src={posterUrl || DEFAULT_HERO_POSTER}
                    alt={posterTitle || 'হোমপেজ পোস্টার প্রিভিউ'}
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>

              <form onSubmit={handleSavePoster} className="lg:col-span-5 space-y-4">
                <div className="p-4 rounded-xl bg-[#FAF9F6] border border-black/10 space-y-3">
                  <p className="text-xs font-medium text-[#141416]">
                    ধাপ ১: মোবাইল গ্যালারি থেকে নতুন পোস্টার নির্বাচন করুন
                  </p>
                  <label className="relative w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#141416] text-white text-sm font-medium hover:bg-black/85 cursor-pointer min-h-[46px]">
                    <Upload className="w-4 h-4" />
                    <span>
                      {posterUploading
                        ? `আপলোড হচ্ছে ${posterUploadInfo.percent}%`
                        : 'গ্যালারি থেকে পোস্টার আপলোড করুন'}
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/*"
                      disabled={posterUploading}
                      onChange={(e) => {
                        const inputEl = e.currentTarget;
                        const file = inputEl.files?.[0];
                        void handlePosterFileUpload(file).finally(() => {
                          inputEl.value = '';
                        });
                      }}
                      className="sr-only"
                    />
                  </label>

                  {posterUploading && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                        <span>
                          {formatBytes(posterUploadInfo.bytesTransferred)} /{' '}
                          {formatBytes(posterUploadInfo.totalBytes)}
                        </span>
                        <span>{posterUploadInfo.percent}%</span>
                      </div>
                      <div className="h-2 bg-black/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#141416] transition-all"
                          style={{ width: `${posterUploadInfo.percent}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52525B] mb-1">
                    পোস্টার ছবির URL
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={1000}
                    value={posterUrl}
                    onChange={(e) => setPosterUrl(e.target.value)}
                    placeholder="আপলোডকৃত URL অথবা সরাসরি ইমেজ লিংক"
                    className="w-full px-3.5 py-2 border border-black/15 rounded-lg text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52525B] mb-1">
                    পোস্টারের শিরোনাম / ক্যাপশন
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={posterTitle}
                    onChange={(e) => setPosterTitle(e.target.value)}
                    placeholder="M.R.I WEB প্রিমিয়াম কোর্স প্ল্যাটফর্ম"
                    className="w-full px-3.5 py-2 border border-black/15 rounded-lg text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52525B] mb-1">
                    টেলিগ্রাম চ্যানেলের লিংক (ভাসমান বাটন)
                  </label>
                  <input
                    type="text"
                    maxLength={300}
                    value={telegramUrl}
                    onChange={(e) => setTelegramUrl(e.target.value)}
                    placeholder="https://t.me/your_channel অথবা @channel"
                    className="w-full px-3.5 py-2 border border-black/15 rounded-lg text-xs font-mono"
                  />
                  <p className="text-[11px] text-[#52525B] mt-1">
                    এখানে টেলিগ্রাম চ্যানেলের লিংক দিয়ে Save করলে স্ক্রিনের নিচের ভাসমান বাটনে ক্লিক করলেই চ্যানেল খুলবে।
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={posterSaving || posterUploading}
                  className="w-full inline-flex items-center justify-center gap-2 py-3 px-5 rounded-lg bg-emerald-700 text-white text-sm font-medium hover:bg-emerald-800 disabled:opacity-50 cursor-pointer min-h-[46px]"
                >
                  <Save className="w-4 h-4" />
                  <span>{posterSaving ? 'আপডেট হচ্ছে...' : 'Save ও Update করুন'}</span>
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Tab 5: Support Tickets */}
        {activeTab === 'support' && (
          <div className="bg-white border border-black/10 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-black/10 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Headphones className="w-4 h-4 text-[#141416]" />
                <h3 className="text-base font-semibold text-[#141416]">
                  শিক্ষার্থীদের সাপোর্ট টিকেট ({supportTickets.length})
                </h3>
              </div>
              <span className="text-xs text-[#52525B]">উত্তর দিলে শিক্ষার্থীর ড্যাশবোর্ডে দেখাবে</span>
            </div>

            {supportTickets.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#52525B]">
                এখনো কোনো সাপোর্ট টিকেট জমা পড়েনি।
              </div>
            ) : (
              <div className="divide-y divide-black/10">
                {supportTickets.map((ticket) => {
                  const draft = replyDrafts[ticket.id] ?? ticket.adminReply ?? '';
                  return (
                    <div key={ticket.id} className="p-6 space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 text-xs text-[#52525B] mb-1">
                            <span className="font-semibold text-[#141416]">
                              {ticket.studentName}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{ticket.email || 'ইমেইল নেই'}</span>
                          </div>
                          <h4 className="text-base font-semibold text-[#141416]">
                            {ticket.subject}
                          </h4>
                          <p className="text-sm text-[#52525B] mt-1 whitespace-pre-line">
                            {ticket.message}
                          </p>
                        </div>
                        <span
                          className={`text-xs font-semibold ${
                            ticket.status === 'resolved' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {ticket.status === 'resolved' ? 'সমাধান হয়েছে' : 'অপেক্ষমান (Open)'}
                        </span>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center pt-2">
                        <input
                          type="text"
                          maxLength={2000}
                          value={draft}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({ ...prev, [ticket.id]: e.target.value }))
                          }
                          placeholder="শিক্ষার্থীর জন্য আপনার উত্তর লিখুন..."
                          className="flex-1 px-3.5 py-2 border border-black/15 rounded-lg text-sm"
                        />
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={savingReplyId === ticket.id}
                            onClick={() => handleReplySupportTicket(ticket, 'resolved')}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#141416] text-white text-xs font-medium hover:bg-black/85 disabled:opacity-50 cursor-pointer whitespace-nowrap min-h-[40px]"
                          >
                            <Send className="w-3.5 h-3.5" />
                            উত্তর পাঠান ও সমাধান করুন
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Tab 6: Students */}
        {activeTab === 'students' && (() => {
          const grantableCourses = courses.filter((c) => !c.isArchived && !c.isStarterPreview);
          return (
            <div className="bg-white border border-black/10 rounded-xl overflow-hidden">
              {grantFeedback && (
                <div className="px-6 py-3 bg-emerald-50 border-b border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{grantFeedback}</span>
                </div>
              )}

              {students.length === 0 ? (
                <div className="p-10 text-center text-sm text-[#52525B]">
                  <Users className="w-8 h-8 mx-auto mb-2 opacity-50" />
                  এখনো কোনো নিবন্ধিত শিক্ষার্থী নেই।
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-black/10 text-xs text-[#52525B] bg-[#FAF9F6]">
                        <th className="py-3 px-6 font-medium">নাম</th>
                        <th className="py-3 px-4 font-medium">জিমেইল ও ফোন</th>
                        <th className="py-3 px-4 font-medium">অনুমোদিত কোর্স</th>
                        <th className="py-3 px-6 font-medium text-right">সরাসরি কোর্স এক্সেস দিন</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/5 text-sm">
                      {students.map((s) => {
                        const studentActiveEnrollments = enrollments.filter(
                          (e) => e.userId === s.uid && e.status === 'active'
                        );
                        const selectedGrantId =
                          grantCourseByUid[s.uid] || grantableCourses[0]?.id || '';
                        return (
                          <tr key={s.uid} className="hover:bg-[#FAF9F6]/60">
                            <td className="py-4 px-6 font-medium text-[#141416]">
                              {s.displayName}
                            </td>
                            <td className="py-4 px-4 text-xs font-mono text-[#52525B]">
                              <div>{s.email || '—'}</div>
                              {s.phone && <div className="mt-0.5">{s.phone}</div>}
                            </td>
                            <td className="py-4 px-4 text-xs">
                              {studentActiveEnrollments.length === 0 ? (
                                <span className="text-[#52525B]">এখনো অনুমোদিত নয়</span>
                              ) : (
                                <div className="space-y-1">
                                  {studentActiveEnrollments.map((ae) => (
                                    <div
                                      key={ae.id}
                                      className="inline-flex items-center gap-1 text-emerald-800 font-medium mr-2"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                      <span className="truncate max-w-[180px]">
                                        {ae.courseTitle}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="py-4 px-6 text-right">
                              {grantableCourses.length > 0 ? (
                                <div className="inline-flex flex-wrap items-center justify-end gap-2">
                                  <select
                                    value={selectedGrantId}
                                    onChange={(e) =>
                                      setGrantCourseByUid((prev) => ({
                                        ...prev,
                                        [s.uid]: e.target.value,
                                      }))
                                    }
                                    className="px-2.5 py-1.5 rounded-md border border-black/15 bg-white text-xs max-w-[200px]"
                                  >
                                    {grantableCourses.map((gc) => (
                                      <option key={gc.id} value={gc.id}>
                                        {gc.title}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    disabled={grantingUid === s.uid}
                                    onClick={() => void handleGrantCourseAccess(s)}
                                    className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-xs font-medium hover:bg-emerald-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                  >
                                    {grantingUid === s.uid ? 'অনুমোদন হচ্ছে...' : 'অনুমোদন দিন'}
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs text-[#52525B]">প্রকাশিত কোর্স নেই</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })()}
      </div>
    </section>
  );
}
