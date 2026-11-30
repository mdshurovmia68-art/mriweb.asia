import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Lock,
  Maximize2,
  Minimize2,
  Play,
  PlayCircle,
  Video,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { CATEGORY_META, Course, Enrollment, PAYMENT_NUMBER, PaymentMethod, VideoPublishStatus } from '../types';
import {
  formatVideoSourceLabel,
  getExternalVideoOpenUrl,
  getIntroVideoStatus,
  getLessonVideoStatus,
  parseVideoUrl,
} from '../utils/video';
import { SafeImage } from './SafeImage';
import { VideoPreview } from './VideoPreview';

interface CourseDetailPageProps {
  course: Course;
  initialVideoKey?: string | null;
  onBack: () => void;
  user: User | null;
  isAdmin?: boolean;
  existingEnrollment?: Enrollment;
  onOpenAuth: () => void;
}

interface VideoSlot {
  key: string;
  badgeLabel: string;
  title: string;
  url: string;
  status: VideoPublishStatus;
  isUnlocked: boolean;
  isIntro?: boolean;
}

export function CourseDetailPage({
  course,
  initialVideoKey = null,
  onBack,
  user,
  isAdmin = false,
  existingEnrollment,
  onOpenAuth,
}: CourseDetailPageProps) {
  const [studentName, setStudentName] = useState(user?.displayName || '');
  const [contactInfo, setContactInfo] = useState(user?.email || user?.phoneNumber || '');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bkash');
  const [transactionId, setTransactionId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [copied, setCopied] = useState(false);
  const [isTheaterExpanded, setIsTheaterExpanded] = useState(false);
  const playerWrapperRef = useRef<HTMLDivElement | null>(null);

  const meta = CATEGORY_META[course.category];
  const isEnrolledActive = existingEnrollment?.status === 'active';
  const isEnrolledPending = existingEnrollment?.status === 'pending';
  const canWatchPaidLessons = isEnrolledActive || isAdmin;

  const introStatus = getIntroVideoStatus(course);
  const canSeeIntro = Boolean(course.videoUrl?.trim()) && (isAdmin || introStatus === 'published');

  const videoSlots = useMemo<VideoSlot[]>(() => {
    const slots: VideoSlot[] = [];
    course.lessons.forEach((lesson, idx) => {
      const status = getLessonVideoStatus(course, idx);
      if (!isAdmin && status === 'unpublished') {
        return;
      }
      slots.push({
        key: `lesson-${idx}`,
        badgeLabel: `ভিডিও ${slots.length + 1}`,
        title: lesson,
        url: canWatchPaidLessons || idx === 0 ? course.lessonVideos?.[idx] || '' : '',
        status,
        isUnlocked: canWatchPaidLessons || idx === 0,
      });
    });
    return slots;
  }, [course, canWatchPaidLessons, isAdmin]);

  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(initialVideoKey);

  useEffect(() => {
    // Only initialize or recover selection when opening a course, switching initialVideoKey,
    // or if the selected slot was removed — never interrupt an active video during live updates.
    setSelectedSlotKey((prev) => {
      if (initialVideoKey) {
        if (initialVideoKey === 'intro' && canSeeIntro) return 'intro';
        if (videoSlots.some((s) => s.key === initialVideoKey)) return initialVideoKey;
      }
      if (prev) {
        if (prev === 'intro' && canSeeIntro) return prev;
        if (videoSlots.some((s) => s.key === prev)) return prev;
      }
      if (canSeeIntro) return 'intro';
      const firstPlayable = videoSlots.find((s) => s.url);
      if (firstPlayable) return firstPlayable.key;
      if (videoSlots.length > 0) return videoSlots[0].key;
      return null;
    });
  }, [course.id, initialVideoKey, canSeeIntro, videoSlots]);

  const activeSlot = useMemo<VideoSlot | null>(() => {
    if (!selectedSlotKey) return null;
    if (selectedSlotKey === 'intro' && canSeeIntro && course.videoUrl) {
      return {
        key: 'intro',
        badgeLabel: 'ইন্ট্রো ভিডিও',
        title: 'কোর্স পরিচিতি ও প্রিভিউ',
        url: course.videoUrl,
        status: introStatus,
        isUnlocked: true,
        isIntro: true,
      };
    }
    return videoSlots.find((s) => s.key === selectedSlotKey) || null;
  }, [selectedSlotKey, canSeeIntro, course.videoUrl, introStatus, videoSlots]);

  const parsedActiveVideo = activeSlot?.url ? parseVideoUrl(activeSlot.url) : null;
  const externalFallbackUrl =
    activeSlot?.isUnlocked && parsedActiveVideo?.type === 'iframe'
      ? getExternalVideoOpenUrl(activeSlot.url)
      : null;

  const handleCopyNumber = async () => {
    try {
      await navigator.clipboard.writeText(PAYMENT_NUMBER);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleToggleFullscreenOrExpand = async () => {
    const el = playerWrapperRef.current;
    if (el && typeof el.requestFullscreen === 'function' && !document.fullscreenElement) {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        // Fallback to in-app theater overlay below if fullscreen is blocked by iOS/iframe
      }
    } else if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
        return;
      } catch {
        // ignore exit error
      }
    }
    setIsTheaterExpanded((prev) => !prev);
  };

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');

    if (course.isStarterPreview) {
      setErrorMsg(
        'এই কোর্সটি প্রিভিউ মোডে রয়েছে। এডমিন (mdshurovmia68@gmail.com) লগইন করে কোর্সটি ডেটাবেসে সিঙ্ক করার পর এনরোলমেন্ট নেওয়া যাবে।'
      );
      return;
    }

    const cleanName = (studentName || user.displayName || 'শিক্ষার্থী').trim().slice(0, 80);
    const cleanContact = (contactInfo || user.email || user.phoneNumber || 'verified-user')
      .trim()
      .slice(0, 120);
    const cleanTx = transactionId.trim().slice(0, 64);

    if (cleanName.length < 1) {
      setErrorMsg('আপনার পূর্ণ নাম লিখুন।');
      return;
    }
    if (cleanContact.length < 3) {
      setErrorMsg('ইমেইল বা মোবাইল নাম্বার লিখুন।');
      return;
    }
    if (cleanTx.length < 3) {
      setErrorMsg('সঠিক ট্রানজেকশন আইডি (Transaction ID) লিখুন (কমপক্ষে ৩ অক্ষর)।');
      return;
    }

    setSubmitting(true);
    const enrollmentRef = doc(collection(db, 'enrollments'));
    const path = `enrollments/${enrollmentRef.id}`;

    try {
      await setDoc(enrollmentRef, {
        courseId: course.id,
        courseTitle: course.title.slice(0, 120),
        category: course.category,
        userId: user.uid,
        studentName: cleanName,
        contactInfo: cleanContact,
        paymentMethod,
        transactionId: cleanTx,
        amountPaid: Number(course.price),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSuccessMsg(
        'আপনার এনরোলমেন্ট অনুরোধ সফলভাবে জমা হয়েছে। এডমিন যাচাই করার সাথে সাথেই সব ভিডিও আনলক হবে।'
      );
      setTransactionId('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="py-8 sm:py-12 min-h-[80vh]">
      <div className="max-w-[1200px] mx-auto px-6">
        {/* Top Back Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 mb-8 border-b border-black/10">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-black/15 bg-white text-sm font-medium text-[#141416] hover:bg-black/5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>সকল কোর্সে ফিরুন</span>
          </button>

          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#52525B]">
            <span className={meta.accentClass}>{meta.bnLabel} ক্যাটাগরি</span>
            <span aria-hidden="true">·</span>
            <span>{course.duration}</span>
            <span aria-hidden="true">·</span>
            <span>মেন্টর: {course.instructor}</span>
          </div>
        </div>

        {/* Main Layout: Full-width when unlocked/active, or 8+4 split when checkout needed */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left / Main Stage: Big Video Player + Big Video 1, 2, 3, 4 Grid */}
          <div className={canWatchPaidLessons ? 'lg:col-span-12 space-y-8' : 'lg:col-span-8 space-y-8'}>
            {/* Course Heading */}
            <div>
              <h1 className="text-2xl sm:text-4xl font-bold text-[#141416] leading-tight mb-2 [text-wrap:balance]">
                {course.title}
              </h1>
              <p className="text-base text-[#52525B] leading-relaxed">{course.subtitle}</p>
            </div>

            {/* Big Theater Video Player */}
            <div
              className={
                isTheaterExpanded
                  ? 'fixed inset-0 z-50 bg-black flex flex-col justify-between'
                  : 'bg-white border border-black/10 rounded-2xl overflow-hidden'
              }
            >
              <div
                ref={playerWrapperRef}
                className={
                  isTheaterExpanded
                    ? 'flex-1 w-full bg-black relative min-h-0'
                    : 'aspect-video min-h-[260px] sm:min-h-[360px] w-full bg-[#141416] relative'
                }
              >
                {activeSlot && activeSlot.isUnlocked && parsedActiveVideo ? (
                  <VideoPreview
                    key={`${course.id}-${activeSlot.key}-${activeSlot.url}`}
                    url={activeSlot.url}
                    title={activeSlot.title}
                    posterUrl={course.imageUrl}
                  />
                ) : (
                  <>
                    <SafeImage
                      src={course.imageUrl}
                      alt={course.title}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent flex flex-col justify-end p-6 sm:p-8 text-white">
                      {activeSlot && !activeSlot.isUnlocked ? (
                        <div className="space-y-2 max-w-lg">
                          <div className="inline-flex items-center gap-2 text-sm font-semibold text-amber-300">
                            <Lock className="w-4 h-4" />
                            <span>{activeSlot.badgeLabel} লক করা আছে</span>
                          </div>
                          <p className="text-sm text-white/85">
                            এই ক্লাসটি দেখতে ডান পাশ থেকে বিকাশ, নগদ বা রকেটের মাধ্যমে এনরোলমেন্ট
                            সম্পন্ন করুন।
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2 max-w-lg">
                          <p className="text-sm font-medium text-white/90">
                            নিচের তালিকা থেকে যেকোনো ভিডিও সিলেক্ট করে ক্লাস শুরু করুন।
                          </p>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Player Status Bar */}
              <div className="px-6 py-4 bg-white border-t border-black/10 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <PlayCircle className="w-5 h-5 text-[#141416] shrink-0" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#52525B]">
                      <span>{activeSlot ? activeSlot.badgeLabel : 'ভিডিও প্লেয়ার'}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-medium ${meta.accentClass}`}>
                        {meta.bnLabel} ক্যাটাগরি
                      </span>
                      {activeSlot?.status === 'unpublished' && (
                        <span className="text-amber-700 font-semibold">· অপ্রকাশিত (Unpublished)</span>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-[#141416] truncate">
                      {activeSlot
                        ? activeSlot.url
                          ? activeSlot.title
                          : `${activeSlot.title} (ভিডিও এখনো যুক্ত করা হয়নি)`
                        : 'নিচ থেকে ভিডিও নির্বাচন করুন'}
                    </p>
                    {activeSlot?.isUnlocked && activeSlot.url && (
                      <p className="text-[11px] font-mono text-[#52525B] truncate mt-0.5">
                        {formatVideoSourceLabel(activeSlot.url)}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {activeSlot?.isUnlocked && parsedActiveVideo && (
                    <button
                      type="button"
                      onClick={() => void handleToggleFullscreenOrExpand()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-black/15 bg-[#FAF9F6] text-xs font-medium text-[#141416] hover:bg-black/5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {isTheaterExpanded ? (
                        <>
                          <Minimize2 className="w-3.5 h-3.5" />
                          <span>ছোট করুন</span>
                        </>
                      ) : (
                        <>
                          <Maximize2 className="w-3.5 h-3.5" />
                          <span>বড় স্ক্রিন</span>
                        </>
                      )}
                    </button>
                  )}
                  {externalFallbackUrl && (
                    <a
                      href={externalFallbackUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-black/15 bg-[#FAF9F6] text-xs font-medium text-[#141416] hover:bg-black/5 transition-colors whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>নতুন ট্যাবে দেখুন</span>
                    </a>
                  )}
                  {canSeeIntro && (
                    <button
                      type="button"
                      onClick={() => setSelectedSlotKey('intro')}
                      className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        selectedSlotKey === 'intro'
                          ? 'bg-[#141416] text-white'
                          : 'border border-black/15 text-[#141416] hover:bg-black/5'
                      }`}
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>ইন্ট্রো ভিডিও দেখুন</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Big Video Options: ভিডিও ১, ভিডিও ২, ভিডিও ৩, ভিডিও ৪ ... */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-semibold text-[#141416]">
                    কোর্সের ভিডিওসমূহ ({videoSlots.length}টি)
                  </h2>
                  <p className="text-sm text-[#52525B]">
                    {canWatchPaidLessons
                      ? 'আপনার জন্য সবগুলো ভিডিও আনলক করা রয়েছে — ক্লিক করে দেখুন'
                      : 'ভিডিও ১ ফ্রি প্রিভিউ · বাকি ভিডিওগুলো এনরোল করলে আনলক হবে'}
                  </p>
                </div>

                {isEnrolledActive && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="w-4 h-4" />
                    সক্রিয় এনরোলমেন্ট
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {videoSlots.map((slot, idx) => {
                  const isSelected = selectedSlotKey === slot.key;
                  const hasVideo = Boolean(slot.url);
                  return (
                    <button
                      key={slot.key}
                      type="button"
                      onClick={() => {
                        setSelectedSlotKey(slot.key);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className={`text-left p-5 sm:p-6 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-4 ${
                        isSelected
                          ? 'bg-[#141416] text-white border-[#141416] shadow-sm'
                          : slot.isUnlocked
                          ? 'bg-white text-[#141416] border-black/15 hover:border-black/40 hover:-translate-y-0.5'
                          : 'bg-[#F3F1EC] text-[#52525B] border-black/10 hover:border-black/25'
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-lg sm:text-xl font-bold ${
                              isSelected ? 'text-white' : 'text-[#141416]'
                            }`}
                          >
                            {slot.badgeLabel}
                          </span>
                          <span
                            aria-hidden="true"
                            className={isSelected ? 'text-white/40' : 'text-black/20'}
                          >
                            ·
                          </span>
                          <span
                            className={`text-xs font-medium ${
                              isSelected
                                ? 'text-white/80'
                                : idx === 0
                                ? 'text-emerald-700'
                                : slot.isUnlocked
                                ? 'text-[#52525B]'
                                : 'text-amber-800'
                            }`}
                          >
                            {idx === 0 && !canWatchPaidLessons
                              ? 'ফ্রি প্রিভিউ'
                              : slot.isUnlocked
                              ? hasVideo
                                ? 'ভিডিও প্রস্তুত'
                                : 'শীঘ্রই আসছে'
                              : 'লক করা'}
                          </span>
                        </div>

                        <p
                          className={`text-sm font-medium line-clamp-2 ${
                            isSelected ? 'text-white/90' : 'text-[#52525B]'
                          }`}
                        >
                          {slot.title}
                        </p>
                      </div>

                      <div
                        className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                          isSelected
                            ? 'bg-white text-[#141416]'
                            : slot.isUnlocked
                            ? 'bg-[#F3F1EC] text-[#141416]'
                            : 'bg-white/70 text-[#52525B]'
                        }`}
                      >
                        {slot.isUnlocked ? (
                          hasVideo ? (
                            <Play className="w-5 h-5 fill-current" />
                          ) : (
                            <Video className="w-5 h-5" />
                          )
                        ) : (
                          <Lock className="w-5 h-5" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Course Thumbnail & Description */}
            <div className="bg-white border border-black/10 rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row gap-6 items-start">
              <div className="w-full sm:w-48 aspect-[4/3] rounded-xl overflow-hidden border border-black/10 bg-[#EAE6DD] shrink-0">
                <SafeImage
                  src={course.imageUrl}
                  fallbackSrc={meta.defaultImage}
                  alt={course.title}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#52525B] mb-2">
                  <span className={`font-semibold ${meta.accentClass}`}>
                    {meta.bnLabel} ক্যাটাগরি
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{course.duration}</span>
                </div>
                <h3 className="text-lg font-semibold text-[#141416] mb-2">কোর্স পরিচিতি</h3>
                <p className="text-sm sm:text-base text-[#52525B] leading-relaxed whitespace-pre-line">
                  {course.description}
                </p>
              </div>
            </div>
          </div>

          {/* Right Column: Enrollment & Checkout (shown when not yet active/admin) */}
          {!canWatchPaidLessons && (
            <aside className="lg:col-span-4 bg-white border border-black/10 rounded-2xl p-6 sm:p-7 sticky top-24">
              <div className="mb-6 pb-6 border-b border-black/10">
                <p className="text-xs font-medium text-[#52525B] mb-1">কোর্স ফি</p>
                <div className="flex items-baseline gap-3">
                  <span className="text-3xl font-bold font-mono tabular-nums text-[#141416]">
                    ৳{course.price.toLocaleString('en-US')}
                  </span>
                  {course.originalPrice > course.price && (
                    <span className="text-base font-mono tabular-nums text-[#52525B] line-through">
                      ৳{course.originalPrice.toLocaleString('en-US')}
                    </span>
                  )}
                </div>
              </div>

              {isEnrolledPending ? (
                <div className="p-5 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                  <div className="flex items-center gap-2 text-amber-800 font-semibold text-sm">
                    <Clock className="w-5 h-5" />
                    <span>পেমেন্ট যাচাইকরণাধীন (Pending)</span>
                  </div>
                  <p className="text-xs text-amber-800 leading-relaxed">
                    ট্রানজেকশন আইডি:{' '}
                    <span className="font-mono font-semibold">
                      {existingEnrollment?.transactionId}
                    </span>
                    । এডমিন অনুমোদন করার সাথে সাথেই সব ভিডিও আনলক হবে।
                  </p>
                </div>
              ) : !user ? (
                <div className="space-y-4">
                  <p className="text-sm text-[#52525B] leading-relaxed">
                    সবগুলো ভিডিও আনলক করতে অনুগ্রহ করে আপনার জিমেইল দিয়ে লগইন করে এনরোল করুন।
                  </p>
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="w-full py-3 px-5 bg-[#141416] text-white text-sm font-medium rounded-lg hover:bg-black/85 transition-colors cursor-pointer"
                  >
                    জিমেইল দিয়ে লগইন করুন
                  </button>
                </div>
              ) : (
                <form onSubmit={handleCheckout} className="space-y-4">
                  {errorMsg && (
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                      {errorMsg}
                    </div>
                  )}
                  {successMsg && (
                    <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                      {successMsg}
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-[#52525B] mb-1">
                      শিক্ষার্থীর নাম
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={studentName}
                      onChange={(e) => setStudentName(e.target.value)}
                      placeholder="আপনার পূর্ণ নাম"
                      className="w-full px-3.5 py-2 bg-[#FAF9F6] border border-black/15 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#141416]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#52525B] mb-1">
                      যোগাযোগ (জিমেইল বা মোবাইল)
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={contactInfo}
                      onChange={(e) => setContactInfo(e.target.value)}
                      placeholder="example@gmail.com / +88017..."
                      className="w-full px-3.5 py-2 bg-[#FAF9F6] border border-black/15 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#141416]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#52525B] mb-1.5">
                      পেমেন্ট মাধ্যম নির্বাচন করুন
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'bkash', label: 'বিকাশ' },
                          { id: 'nagad', label: 'নগদ' },
                          { id: 'rocket', label: 'রকেট' },
                        ] as const
                      ).map((pm) => (
                        <button
                          key={pm.id}
                          type="button"
                          onClick={() => setPaymentMethod(pm.id)}
                          className={`py-2 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            paymentMethod === pm.id
                              ? 'bg-[#141416] text-white border-[#141416]'
                              : 'bg-white text-[#141416] border-black/15 hover:bg-black/5'
                          }`}
                        >
                          {pm.label}
                        </button>
                      ))}
                    </div>

                    <div className="mt-3 p-3.5 rounded-lg bg-[#FAF9F6] border border-black/15 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs text-[#52525B]">
                          {paymentMethod === 'bkash'
                            ? 'বিকাশ'
                            : paymentMethod === 'nagad'
                            ? 'নগদ'
                            : 'রকেট'}{' '}
                          Personal (Send Money)
                        </p>
                        <p className="text-base font-bold font-mono tabular-nums text-[#141416] mt-0.5">
                          {PAYMENT_NUMBER}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleCopyNumber}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-black/15 bg-white text-xs font-medium text-[#141416] hover:bg-black/5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {copied ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-700" />
                            কপি হয়েছে
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            কপি
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#52525B] mb-1">
                      ট্রানজেকশন আইডি (Transaction ID)
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={64}
                      value={transactionId}
                      onChange={(e) => setTransactionId(e.target.value)}
                      placeholder="যেমন: BKS92837410"
                      className="w-full px-3.5 py-2 bg-[#FAF9F6] border border-black/15 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#141416]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-3 px-5 bg-[#141416] text-white text-sm font-medium rounded-lg hover:bg-black/85 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {submitting ? 'জমা হচ্ছে...' : 'এনরোলমেন্ট সম্পন্ন করুন'}
                  </button>
                </form>
              )}
            </aside>
          )}
        </div>
      </div>
    </section>
  );
}
