import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowUpRight,
  Award,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Gem,
  Headphones,
  LayoutGrid,
  Megaphone,
  Play,
  Save,
  Send,
  Share2,
  Users,
  XCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  Announcement,
  CATEGORY_META,
  Course,
  CourseCategory,
  Enrollment,
  ReferralClaim,
  ReferralProfile,
  SupportTicket,
  UserPrivateInfo,
  UserProfile,
} from '../types';
import {
  formatVideoSourceLabel,
  getPublishedCourseVideos,
  pickPrimaryEnrollmentForCourse,
} from '../utils/video';
import { SafeImage } from './SafeImage';

export type DashboardSectionKey =
  | 'my-courses'
  | 'all-courses'
  | 'diamond-courses'
  | 'platinum-courses'
  | 'gold-courses'
  | 'support'
  | 'referral';

export interface DashboardQuickButtonsProps {
  activeKey: DashboardSectionKey | null;
  enrollmentsCount: number;
  courses: Course[];
  referralCount: number;
  isSignedIn: boolean;
  onSelect: (key: DashboardSectionKey) => void;
}

const WHATSAPP_SUPPORT_URL = 'https://wa.me/8801951606661';

export function DashboardQuickButtons({
  activeKey,
  enrollmentsCount,
  courses,
  referralCount,
  isSignedIn,
  onSelect,
}: DashboardQuickButtonsProps) {
  const activeCourses = useMemo(() => courses.filter((c) => !c.isArchived), [courses]);

  const dashboardButtons: {
    key: DashboardSectionKey;
    label: string;
    enSub: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
    href?: string;
  }[] = [
    {
      key: 'my-courses',
      label: 'আমার কোর্স',
      enSub: 'My Courses',
      icon: BookOpen,
      count: isSignedIn ? enrollmentsCount : undefined,
    },
    {
      key: 'all-courses',
      label: 'সকল কোর্স',
      enSub: 'All Courses',
      icon: LayoutGrid,
      count: activeCourses.length,
    },
    {
      key: 'diamond-courses',
      label: 'ডায়মন্ড কোর্স',
      enSub: 'Diamond',
      icon: Gem,
      count: activeCourses.filter((c) => c.category === 'diamond').length,
    },
    {
      key: 'platinum-courses',
      label: 'প্লাটিনাম কোর্স',
      enSub: 'Platinum',
      icon: Crown,
      count: activeCourses.filter((c) => c.category === 'platinum').length,
    },
    {
      key: 'gold-courses',
      label: 'গোল্ড কোর্স',
      enSub: 'Gold',
      icon: Award,
      count: activeCourses.filter((c) => c.category === 'gold').length,
    },
    {
      key: 'support',
      label: 'আমার সাপোর্ট',
      enSub: 'WhatsApp · 01951606661',
      icon: Headphones,
      href: WHATSAPP_SUPPORT_URL,
    },
    {
      key: 'referral',
      label: 'রেফারেল',
      enSub: 'Referral',
      icon: Share2,
      count: isSignedIn ? referralCount : undefined,
    },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
      {dashboardButtons.map((btn) => {
        const Icon = btn.icon;
        const isActive = activeKey === btn.key;
        const sharedClass = `flex flex-col items-start justify-between p-4 rounded-xl border text-left transition-all cursor-pointer min-h-[92px] ${
          isActive
            ? 'bg-[#141416] text-white border-[#141416] shadow-sm'
            : 'bg-white text-[#141416] border-black/10 hover:border-black/30 hover:-translate-y-0.5'
        }`;

        const innerContent = (
          <>
            <div className="w-full flex items-center justify-between gap-2 mb-2.5">
              <Icon
                className={`w-5 h-5 shrink-0 ${
                  btn.href
                    ? 'text-emerald-700'
                    : isActive
                    ? 'text-white'
                    : 'text-[#141416]'
                }`}
              />
              {btn.href ? (
                <ArrowUpRight className="w-4 h-4 shrink-0 text-emerald-700" />
              ) : (
                typeof btn.count === 'number' && (
                  <span
                    className={`text-xs font-mono tabular-nums font-semibold ${
                      isActive ? 'text-white/80' : 'text-[#52525B]'
                    }`}
                  >
                    {btn.count}
                  </span>
                )
              )}
            </div>
            <div>
              <div className="text-sm font-semibold leading-tight">{btn.label}</div>
              <div
                className={`text-[11px] mt-0.5 ${
                  btn.href
                    ? 'text-emerald-700 font-medium'
                    : isActive
                    ? 'text-white/70'
                    : 'text-[#52525B]'
                }`}
              >
                {btn.enSub}
              </div>
            </div>
          </>
        );

        if (btn.href) {
          return (
            <a
              key={btn.key}
              href={btn.href}
              target="_blank"
              rel="noopener noreferrer"
              className={sharedClass}
            >
              {innerContent}
            </a>
          );
        }

        return (
          <button
            key={btn.key}
            type="button"
            onClick={() => onSelect(btn.key)}
            className={sharedClass}
          >
            {innerContent}
          </button>
        );
      })}
    </div>
  );
}

interface StudentDashboardProps {
  user: User;
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  enrollments: Enrollment[];
  courses: Course[];
  announcements: Announcement[];
  onOpenCourse: (course: Course, videoKey?: string) => void;
  activeSection?: DashboardSectionKey;
  onChangeSection?: (section: DashboardSectionKey) => void;
  onReferralCountChange?: (count: number) => void;
  hideQuickButtons?: boolean;
}

export function StudentDashboard({
  user,
  profile,
  privateInfo,
  enrollments,
  courses,
  announcements,
  onOpenCourse,
  activeSection: controlledSection,
  onChangeSection,
  onReferralCountChange,
  hideQuickButtons = false,
}: StudentDashboardProps) {
  const [internalSection, setInternalSection] = useState<DashboardSectionKey>('my-courses');
  const activeSection = controlledSection ?? internalSection;
  const setActiveSection = (section: DashboardSectionKey) => {
    setInternalSection(section);
    onChangeSection?.(section);
  };

  // Profile state
  const [displayName, setDisplayName] = useState(profile?.displayName || user.displayName || '');
  const [phone, setPhone] = useState(privateInfo?.phone || user.phoneNumber || '');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Support state
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [supportSubject, setSupportSubject] = useState('');
  const [supportMessage, setSupportMessage] = useState('');
  const [sendingSupport, setSendingSupport] = useState(false);
  const [supportSuccess, setSupportSuccess] = useState('');
  const [supportError, setSupportError] = useState('');

  // Referral state
  const [referralProfile, setReferralProfile] = useState<ReferralProfile | null>(null);
  const [referralClaims, setReferralClaims] = useState<ReferralClaim[]>([]);
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);

  useEffect(() => {
    if (profile?.displayName) {
      setDisplayName(profile.displayName);
    }
  }, [profile?.displayName]);

  useEffect(() => {
    if (privateInfo?.phone !== undefined) {
      setPhone(privateInfo.phone);
    }
  }, [privateInfo?.phone]);

  // Listen to user's own support tickets
  useEffect(() => {
    if (!user.emailVerified) return;
    const q = query(collection(db, 'supportTickets'), where('userId', '==', user.uid));
    const unsub = onSnapshot(
      q,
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
        setTickets(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'supportTickets')
    );
    return () => unsub();
  }, [user.uid, user.emailVerified]);

  // Ensure user's Referral profile & lookup code exist in Firestore, and load Referral claims
  useEffect(() => {
    if (!user.emailVerified) return;

    const initReferral = async () => {
      const refDoc = doc(db, 'referrals', user.uid);
      try {
        const snap = await getDoc(refDoc);
        if (snap.exists()) {
          setReferralProfile(snap.data() as ReferralProfile);
        } else {
          const code = `SHUROV-${user.uid.slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}`;
          const newRefProfile: ReferralProfile = {
            uid: user.uid,
            referralCode: code,
            referredByCode: '',
          };
          await setDoc(refDoc, {
            ...newRefProfile,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          try {
            const lookupRef = doc(db, 'referralCodes', code);
            const lookupSnap = await getDoc(lookupRef);
            if (!lookupSnap.exists()) {
              await setDoc(lookupRef, {
                code,
                ownerUid: user.uid,
                createdAt: serverTimestamp(),
              });
            }
          } catch {
            // ignore if already registered
          }
          setReferralProfile(newRefProfile);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `referrals/${user.uid}`);
      }
    };

    void initReferral();

    const claimsQuery = query(
      collection(db, 'referralClaims'),
      where('referrerUid', '==', user.uid)
    );
    const unsubClaims = onSnapshot(
      claimsQuery,
      (snap) => {
        const list: ReferralClaim[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ReferralClaim, 'id'>),
        }));
        list.sort((a, b) => {
          const tA = (a.createdAt as { seconds?: number })?.seconds ?? 0;
          const tB = (b.createdAt as { seconds?: number })?.seconds ?? 0;
          return tB - tA;
        });
        setReferralClaims(list);
        onReferralCountChange?.(list.length);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'referralClaims')
    );

    return () => unsubClaims();
  }, [user.uid, user.emailVerified, onReferralCountChange]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = displayName.trim().slice(0, 80);
    const cleanPhone = phone.trim().slice(0, 25);
    if (!cleanName) return;

    setSaving(true);
    setSaveMessage('');
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        displayName: cleanName,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }

    try {
      await updateDoc(doc(db, 'users', user.uid, 'private', 'info'), {
        email: (privateInfo?.email ?? user.email ?? '').slice(0, 120),
        phone: cleanPhone,
        updatedAt: serverTimestamp(),
      });
      setSaveMessage('প্রোফাইল তথ্য সংরক্ষিত হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/private/info`);
    } finally {
      setSaving(false);
    }
  };

  const handleCancelPending = async (enrollmentId: string) => {
    setCancellingId(enrollmentId);
    const path = `enrollments/${enrollmentId}`;
    try {
      await updateDoc(doc(db, 'enrollments', enrollmentId), {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    } finally {
      setCancellingId(null);
    }
  };

  const handleSubmitSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    setSupportError('');
    setSupportSuccess('');

    const cleanSubject = supportSubject.trim().slice(0, 120);
    const cleanMessage = supportMessage.trim().slice(0, 2000);
    if (cleanSubject.length < 3) {
      setSupportError('বিষয় কমপক্ষে ৩ অক্ষরের লিখুন।');
      return;
    }
    if (cleanMessage.length < 5) {
      setSupportError('সমস্যার বিবরণ কমপক্ষে ৫ অক্ষরের লিখুন।');
      return;
    }

    setSendingSupport(true);
    try {
      const ref = doc(collection(db, 'supportTickets'));
      await setDoc(ref, {
        userId: user.uid,
        studentName: (profile?.displayName || user.displayName || 'শিক্ষার্থী').slice(0, 80),
        email: (privateInfo?.email || user.email || '').slice(0, 120),
        subject: cleanSubject,
        message: cleanMessage,
        status: 'open',
        adminReply: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSupportSubject('');
      setSupportMessage('');
      setSupportSuccess('আপনার সাপোর্ট বার্তা এডমিনের কাছে পাঠানো হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'supportTickets');
    } finally {
      setSendingSupport(false);
    }
  };

  const referralCode =
    referralProfile?.referralCode ||
    `SHUROV-${user.uid.slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}`;
  const referralLink = `${window.location.origin}/?ref=${encodeURIComponent(referralCode)}`;

  const handleCopyText = async (text: string, type: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      setTimeout(() => setCopiedType(null), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const activeCourses = useMemo(() => courses.filter((c) => !c.isArchived), [courses]);

  const activeApprovedCourses = useMemo(() => {
    const seen = new Set<string>();
    const list: Course[] = [];
    enrollments.forEach((e) => {
      if (e.status !== 'active' || seen.has(e.courseId)) return;
      const found = activeCourses.find((c) => c.id === e.courseId);
      if (found) {
        seen.add(e.courseId);
        list.push(found);
      }
    });
    return list;
  }, [enrollments, activeCourses]);

  const approvedFeedVideos = useMemo(() => {
    return activeApprovedCourses.flatMap((course) => {
      const vids = getPublishedCourseVideos(course);
      return vids.map((video) => ({ course, video }));
    });
  }, [activeApprovedCourses]);

  const filteredCourseList = useMemo(() => {
    if (activeSection === 'diamond-courses') {
      return activeCourses.filter((c) => c.category === 'diamond');
    }
    if (activeSection === 'platinum-courses') {
      return activeCourses.filter((c) => c.category === 'platinum');
    }
    if (activeSection === 'gold-courses') {
      return activeCourses.filter((c) => c.category === 'gold');
    }
    return activeCourses;
  }, [activeCourses, activeSection]);

  const statusBadge = (status: Enrollment['status']) => {
    if (status === 'active') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="w-4 h-4" />
          সক্রিয় (Active)
        </span>
      );
    }
    if (status === 'pending') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800">
          <Clock className="w-4 h-4" />
          যাচাইকরণাধীন (Pending)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B]">
        <XCircle className="w-4 h-4" />
        বাতিল (Cancelled)
      </span>
    );
  };

  const renderCategoryTitle = (section: DashboardSectionKey) => {
    const map: Record<DashboardSectionKey, string> = {
      'my-courses': 'আমার এনরোল করা কোর্স',
      'all-courses': 'সকল কোর্সসমূহ',
      'diamond-courses': 'ডায়মন্ড ক্যাটাগরির কোর্স',
      'platinum-courses': 'প্লাটিনাম ক্যাটাগরির কোর্স',
      'gold-courses': 'গোল্ড ক্যাটাগরির কোর্স',
      support: 'আমার সাপোর্ট কেন্দ্র',
      referral: 'রেফারেল প্রোগ্রাম',
    };
    return map[section];
  };

  return (
    <section id="my-courses" className="py-8 sm:py-10 border-b border-black/10 bg-[#FAF9F6]">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 space-y-7">
        {/* Top Heading */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-[#52525B] mb-1">শিক্ষার্থী ড্যাশবোর্ড</p>
            <h2 className="text-2xl sm:text-3xl font-semibold text-[#141416]">
              স্বাগতম, {profile?.displayName || user.displayName || 'শিক্ষার্থী'}
            </h2>
          </div>
          <p className="text-xs text-[#52525B] font-mono">
            {privateInfo?.email || user.email}
          </p>
        </div>

        {!hideQuickButtons && (
          <DashboardQuickButtons
            activeKey={activeSection}
            enrollmentsCount={enrollments.length}
            courses={courses}
            referralCount={referralClaims.length}
            isSignedIn={true}
            onSelect={setActiveSection}
          />
        )}

        {/* Section Content Switcher */}
        {activeSection === 'my-courses' && (
          <div className="space-y-8">
            {approvedFeedVideos.length > 0 && (
              <div className="bg-white border border-black/10 rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-black/10">
                  <div className="flex items-center gap-2">
                    <Play className="w-4 h-4 text-emerald-700 fill-current" />
                    <h3 className="text-base font-semibold text-[#141416]">
                      আপনার প্রকাশিত ক্লাস ও ভিডিওসমূহ ({approvedFeedVideos.length}টি)
                    </h3>
                  </div>
                  <span className="text-xs text-emerald-800 font-medium">
                    লাইভ রিয়েল-টাইম আপডেট
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {approvedFeedVideos.map(({ course, video }) => {
                    const meta = CATEGORY_META[course.category];
                    return (
                      <button
                        key={`${course.id}-${video.key}`}
                        type="button"
                        onClick={() => onOpenCourse(course, video.key)}
                        className="text-left p-3.5 rounded-xl border border-black/10 bg-[#FAF9F6] hover:border-black/35 hover:bg-white transition-all cursor-pointer flex items-center gap-3.5"
                      >
                        <div className="w-20 h-16 rounded-lg overflow-hidden border border-black/10 bg-[#EAE6DD] shrink-0 relative">
                          <SafeImage
                            src={course.imageUrl}
                            fallbackSrc={meta.defaultImage}
                            alt={course.title}
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
                            <Play className="w-4 h-4 text-white fill-current" />
                          </div>
                        </div>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className={`font-semibold ${meta.accentClass}`}>
                              {meta.bnLabel}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-emerald-800">
                              {video.badgeLabel}
                            </span>
                          </div>
                          <p className="text-sm font-semibold text-[#141416] truncate">
                            {video.title}
                          </p>
                          <p className="text-xs text-[#52525B] truncate">
                            {course.title}
                          </p>
                          <p className="text-[10px] font-mono text-[#52525B] truncate">
                            {formatVideoSourceLabel(video.url)}
                          </p>
                        </div>

                        <span className="px-3 py-1.5 rounded-lg bg-[#141416] text-white text-xs font-medium shrink-0 whitespace-nowrap">
                          দেখুন
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left 8 cols: Enrolled Courses with Thumbnails */}
              <div className="lg:col-span-8 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-black/10">
                  <h3 className="text-lg font-semibold text-[#141416]">
                    {renderCategoryTitle('my-courses')} ({enrollments.length})
                  </h3>
                  <span className="text-xs text-[#52525B]">রিয়েল-টাইম Firestore রেকর্ড</span>
                </div>

              {enrollments.length === 0 ? (
                <div className="bg-white border border-black/10 rounded-xl p-10 text-center">
                  <BookOpen className="w-8 h-8 text-[#52525B] mx-auto mb-3 opacity-60" />
                  <p className="text-base font-medium text-[#141416] mb-1">
                    এখনো কোনো কোর্সে এনরোল করা হয়নি
                  </p>
                  <p className="text-sm text-[#52525B] mb-5">
                    উপরের সকল কোর্স, ডায়মন্ড, প্লাটিনাম বা গোল্ড বাটনে ক্লিক করে আপনার পছন্দের
                    কোর্স বেছে নিন।
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveSection('all-courses')}
                    className="px-4 py-2 rounded-lg bg-[#141416] text-white text-xs font-medium hover:bg-black/85 cursor-pointer"
                  >
                    সকল কোর্স দেখুন
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {enrollments.map((item) => {
                    const matchedCourse = courses.find(
                      (c) => c.id === item.courseId && !c.isArchived
                    );
                    const meta = CATEGORY_META[matchedCourse?.category || item.category];
                    const thumbSrc = matchedCourse?.imageUrl || meta.defaultImage;
                    const publishedVideos = matchedCourse
                      ? getPublishedCourseVideos(matchedCourse)
                      : [];

                    return (
                      <div
                        key={item.id}
                        className="bg-white border border-black/10 rounded-xl overflow-hidden p-4 sm:p-5 space-y-4"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="flex items-start gap-4 min-w-0">
                            <div className="w-24 sm:w-28 aspect-[4/3] rounded-lg overflow-hidden border border-black/10 bg-[#EAE6DD] shrink-0">
                              <SafeImage
                                src={thumbSrc}
                                fallbackSrc={meta.defaultImage}
                                alt={matchedCourse?.title || item.courseTitle}
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="space-y-1.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-2 text-xs text-[#52525B]">
                                <span className={`font-medium ${meta.accentClass}`}>
                                  {meta.bnLabel}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  ৳{item.amountPaid.toLocaleString('en-US')}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono truncate max-w-[140px]">
                                  Txn: {item.transactionId}
                                </span>
                              </div>
                              <h4 className="text-base font-semibold text-[#141416] line-clamp-2">
                                {matchedCourse?.title || item.courseTitle}
                              </h4>
                              {matchedCourse?.description && (
                                <p className="text-xs text-[#52525B] line-clamp-2 leading-relaxed">
                                  {matchedCourse.description}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-3">
                                {statusBadge(item.status)}
                                {item.status === 'active' && matchedCourse && (
                                  <span className="text-xs font-medium text-[#1D4ED8]">
                                    প্রকাশিত ভিডিও: {publishedVideos.length}টি
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            {matchedCourse ? (
                              <button
                                type="button"
                                onClick={() => onOpenCourse(matchedCourse)}
                                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#141416] text-white text-xs font-medium hover:bg-black/85 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <span>{item.status === 'active' ? 'ক্লাস দেখুন' : 'বিস্তারিত'}</span>
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <span className="text-xs text-[#52525B]">
                                কোর্সটি বর্তমানে অপ্রকাশিত
                              </span>
                            )}
                            {item.status === 'pending' && (
                              <button
                                type="button"
                                disabled={cancellingId === item.id}
                                onClick={() => handleCancelPending(item.id)}
                                className="px-3.5 py-2.5 rounded-lg border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                {cancellingId === item.id ? 'বাতিল হচ্ছে...' : 'বাতিল করুন'}
                              </button>
                            )}
                          </div>
                        </div>

                        {item.status === 'active' && matchedCourse && (
                          <div className="pt-3.5 border-t border-black/10 space-y-2.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-[#141416]">
                                প্রকাশিত কোর্স ভিডিওসমূহ ({publishedVideos.length})
                              </span>
                              <span className="text-[#52525B]">রিয়েল-টাইম আপডেট সক্রিয়</span>
                            </div>

                            {publishedVideos.length === 0 ? (
                              <p className="text-xs text-[#52525B]">
                                এডমিন নতুন ভিডিও Publish করার সাথে সাথেই এখানে স্বয়ংক্রিয়ভাবে যুক্ত হবে।
                              </p>
                            ) : (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                {publishedVideos.map((vid) => (
                                  <button
                                    key={vid.key}
                                    type="button"
                                    onClick={() => onOpenCourse(matchedCourse, vid.key)}
                                    className="text-left p-3 rounded-lg border border-black/10 bg-[#FAF9F6] hover:border-black/35 hover:bg-white transition-colors cursor-pointer flex items-center justify-between gap-3"
                                  >
                                    <div className="min-w-0 space-y-0.5">
                                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800">
                                        <span>{vid.badgeLabel}</span>
                                        <span aria-hidden="true">·</span>
                                        <span>Published</span>
                                      </div>
                                      <p className="text-xs font-semibold text-[#141416] truncate">
                                        {vid.title}
                                      </p>
                                      <p className="text-[10px] font-mono text-[#52525B] truncate">
                                        {formatVideoSourceLabel(vid.url)}
                                      </p>
                                    </div>
                                    <span className="text-xs font-medium text-[#141416] shrink-0 inline-flex items-center gap-1">
                                      দেখুন
                                      <ArrowUpRight className="w-3.5 h-3.5" />
                                    </span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right 4 cols: Private Profile */}
            <div className="lg:col-span-4 bg-white border border-black/10 rounded-xl p-6">
              <h3 className="text-base font-semibold text-[#141416] mb-1">ব্যক্তিগত তথ্য</h3>
              <p className="text-xs text-[#52525B] mb-5">
                আপনার ইমেইল ও ফোন নাম্বার শুধুমাত্র আপনার ও এডমিনের জন্য সুরক্ষিত।
              </p>

              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#52525B] mb-1">নাম</label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg border border-black/15 text-sm focus:outline-none focus:ring-2 focus:ring-[#141416]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52525B] mb-1">
                    জিমেইল (ভেরিফায়েড)
                  </label>
                  <input
                    type="text"
                    disabled
                    value={privateInfo?.email || user.email || '—'}
                    className="w-full px-3.5 py-2 rounded-lg border border-black/10 bg-[#F3F1EC] text-sm text-[#52525B]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52525B] mb-1">
                    ফোন নাম্বার
                  </label>
                  <input
                    type="tel"
                    maxLength={25}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+88017XXXXXXXX"
                    className="w-full px-3.5 py-2 rounded-lg border border-black/15 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#141416]"
                  />
                </div>

                {saveMessage && (
                  <p className="text-xs font-medium text-emerald-700">{saveMessage}</p>
                )}

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-[#141416] text-white text-sm font-medium rounded-lg hover:bg-black/85 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  {saving ? 'সংরক্ষণ হচ্ছে...' : 'তথ্য আপডেট করুন'}
                </button>
              </form>
            </div>
            </div>
          </div>
        )}

        {/* Course Category Views (All / Diamond / Platinum / Gold) */}
        {(activeSection === 'all-courses' ||
          activeSection === 'diamond-courses' ||
          activeSection === 'platinum-courses' ||
          activeSection === 'gold-courses') && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-black/10">
              <h3 className="text-lg font-semibold text-[#141416]">
                {renderCategoryTitle(activeSection)} ({filteredCourseList.length})
              </h3>
              <span className="text-xs text-[#52525B]">
                যেকোনো কোর্সে ক্লিক করে সরাসরি ভিডিও ক্লাস পেজ খুলুন
              </span>
            </div>

            {filteredCourseList.length === 0 ? (
              <div className="bg-white border border-black/10 rounded-xl p-10 text-center">
                <p className="text-base font-medium text-[#141416] mb-1">
                  এই ক্যাটাগরিতে এখনো কোনো কোর্স প্রকাশিত হয়নি
                </p>
                <p className="text-sm text-[#52525B]">
                  অন্যান্য ক্যাটাগরি বা সকল কোর্স দেখুন।
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredCourseList.map((course) => {
                  const meta = CATEGORY_META[course.category as CourseCategory];
                  const enrollment = pickPrimaryEnrollmentForCourse(enrollments, course.id);
                  const publishedCount = getPublishedCourseVideos(course).length;
                  return (
                    <article
                      key={course.id}
                      onClick={() => onOpenCourse(course)}
                      className="bg-white border border-black/10 rounded-xl overflow-hidden flex flex-col justify-between cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 hover:shadow-md"
                    >
                      <div>
                        <div className="aspect-[4/3] bg-[#EAE6DD] overflow-hidden">
                          <SafeImage
                            src={course.imageUrl}
                            fallbackSrc={meta.defaultImage}
                            alt={course.title}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="p-5">
                          <div className="flex items-center gap-2 text-xs text-[#52525B] mb-1.5">
                            <span className={`font-semibold ${meta.accentClass}`}>
                              {meta.bnLabel}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{course.duration}</span>
                            {publishedCount > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-emerald-700 font-medium">
                                  {publishedCount}টি ভিডিও
                                </span>
                              </>
                            )}
                          </div>
                          <h4 className="text-base font-semibold text-[#141416] mb-1.5">
                            {course.title}
                          </h4>
                          <p className="text-xs sm:text-sm text-[#52525B] line-clamp-2">
                            {course.description || course.subtitle}
                          </p>
                        </div>
                      </div>

                      <div className="px-5 py-3.5 border-t border-black/5 flex items-center justify-between gap-3">
                        <span className="text-base font-bold font-mono tabular-nums text-[#141416]">
                          ৳{course.price.toLocaleString('en-US')}
                        </span>
                        <span className="px-3.5 py-2 rounded-lg bg-[#141416] text-white text-xs font-medium">
                          {enrollment?.status === 'active'
                            ? 'ক্লাস দেখুন'
                            : enrollment?.status === 'pending'
                            ? 'অপেক্ষমান'
                            : 'এনরোল করুন'}
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Section 6: My Support */}
        {activeSection === 'support' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 bg-white border border-black/10 rounded-xl p-6">
              <div className="flex items-center gap-2 mb-3 pb-3 border-b border-black/10">
                <Headphones className="w-5 h-5 text-[#141416]" />
                <h3 className="text-base font-semibold text-[#141416]">
                  সরাসরি এডমিন সাপোর্ট অনুরোধ
                </h3>
              </div>

              {supportError && (
                <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {supportError}
                </div>
              )}
              {supportSuccess && (
                <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  {supportSuccess}
                </div>
              )}

              <form onSubmit={handleSubmitSupport} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#52525B] mb-1">
                    সমস্যার বিষয় (Subject) *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={supportSubject}
                    onChange={(e) => setSupportSubject(e.target.value)}
                    placeholder="যেমন: পেমেন্ট অনুমোদন বা কোর্স ভিডিও সম্পর্কিত প্রশ্ন"
                    className="w-full px-3.5 py-2 border border-black/15 rounded-lg text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52525B] mb-1">
                    বিস্তারিত বার্তা *
                  </label>
                  <textarea
                    rows={4}
                    required
                    maxLength={2000}
                    value={supportMessage}
                    onChange={(e) => setSupportMessage(e.target.value)}
                    placeholder="আপনার সমস্যার বিস্তারিত লিখে পাঠান..."
                    className="w-full px-3.5 py-2 border border-black/15 rounded-lg text-sm"
                  />
                </div>

                <button
                  type="submit"
                  disabled={sendingSupport}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#141416] text-white text-sm font-medium hover:bg-black/85 disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>{sendingSupport ? 'পাঠানো হচ্ছে...' : 'সাপোর্ট মেসেজ পাঠান'}</span>
                </button>
              </form>
            </div>

            <div className="lg:col-span-7 bg-white border border-black/10 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-black/10 flex items-center justify-between">
                <h3 className="text-base font-semibold text-[#141416]">
                  আমার সাপোর্ট টিকেটসমূহ ({tickets.length})
                </h3>
                <span className="text-xs text-[#52525B]">রিয়েল-টাইম আপডেট</span>
              </div>

              {tickets.length === 0 ? (
                <div className="p-10 text-center text-sm text-[#52525B]">
                  আপনার কোনো সাপোর্ট টিকেট এখনো জমা দেওয়া হয়নি।
                </div>
              ) : (
                <div className="divide-y divide-black/10">
                  {tickets.map((t) => (
                    <div key={t.id} className="p-5 sm:p-6 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-[#141416]">{t.subject}</h4>
                        <span
                          className={`text-xs font-semibold ${
                            t.status === 'resolved' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {t.status === 'resolved' ? 'সমাধান হয়েছে' : 'অপেক্ষমান'}
                        </span>
                      </div>
                      <p className="text-sm text-[#52525B] whitespace-pre-line">{t.message}</p>
                      {t.adminReply && (
                        <div className="mt-3 p-3.5 rounded-lg bg-[#FAF9F6] border border-black/10">
                          <p className="text-xs font-semibold text-[#141416] mb-1">
                            এডমিনের উত্তর:
                          </p>
                          <p className="text-sm text-[#141416] whitespace-pre-line">
                            {t.adminReply}
                          </p>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Section 7: Referral */}
        {activeSection === 'referral' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-6 bg-white border border-black/10 rounded-xl p-6 space-y-5">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <Share2 className="w-5 h-5 text-[#141416]" />
                  <h3 className="text-lg font-semibold text-[#141416]">
                    আপনার ইউনিক রেফারেল কোড ও লিংক
                  </h3>
                </div>
                <p className="text-xs sm:text-sm text-[#52525B]">
                  আপনার বন্ধুদের এই লিংকটি শেয়ার করুন। তারা এই লিংক দিয়ে একাউন্ট খুললে নিচে
                  রিয়েল-টাইমে যুক্ত হবে।
                </p>
              </div>

              <div className="p-4 rounded-xl bg-[#FAF9F6] border border-black/10 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs text-[#52525B]">রেফারেল কোড</p>
                  <p className="text-lg font-bold font-mono text-[#141416] mt-0.5">
                    {referralCode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyText(referralCode, 'code')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-black/15 bg-white text-xs font-medium text-[#141416] hover:bg-black/5 cursor-pointer"
                >
                  {copiedType === 'code' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                      কপি হয়েছে
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      কোড কপি
                    </>
                  )}
                </button>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#52525B]">
                  শেয়ার করার রেফারেল লিংক
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    readOnly
                    value={referralLink}
                    className="flex-1 px-3.5 py-2 bg-[#F3F1EC] border border-black/10 rounded-lg text-xs font-mono text-[#141416]"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopyText(referralLink, 'link')}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#141416] text-white text-xs font-medium hover:bg-black/85 cursor-pointer whitespace-nowrap"
                  >
                    {copiedType === 'link' ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        লিংক কপি হয়েছে
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        লিংক কপি করুন
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6 bg-white border border-black/10 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-black/10 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#141416]" />
                  <h3 className="text-base font-semibold text-[#141416]">
                    রেফার করা শিক্ষার্থী ({referralClaims.length})
                  </h3>
                </div>
                <span className="text-xs text-[#52525B]">যাচাইকৃত Firestore রেকর্ড</span>
              </div>

              {referralClaims.length === 0 ? (
                <div className="p-10 text-center text-sm text-[#52525B]">
                  আপনার রেফারেল লিংকের মাধ্যমে এখনো কেউ যুক্ত হননি।
                </div>
              ) : (
                <div className="divide-y divide-black/10">
                  {referralClaims.map((claim) => (
                    <div key={claim.id} className="px-6 py-4 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium text-[#141416]">{claim.claimedByName}</p>
                        <p className="text-xs text-[#52525B] font-mono">
                          Code: {claim.referralCode}
                        </p>
                      </div>
                      <span className="text-xs font-medium text-emerald-700">যুক্ত হয়েছেন</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Published Announcements Section (Firebase Live) */}
        {announcements.length > 0 && (
          <div className="bg-white border border-black/10 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-black/10">
              <div className="flex items-center gap-2">
                <Megaphone className="w-5 h-5 text-[#1D4ED8]" />
                <h3 className="text-base font-semibold text-[#141416]">
                  জরুরি ঘোষণা ও নোটিশ ({announcements.length})
                </h3>
              </div>
              <span className="text-xs text-[#52525B]">এডমিন আপডেট</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {announcements.map((ann) => (
                <div
                  key={ann.id}
                  className="rounded-xl border border-black/10 bg-[#FAF9F6] overflow-hidden flex flex-col sm:flex-row"
                >
                  {ann.imageUrl && (
                    <div className="sm:w-36 aspect-[16/10] sm:aspect-auto bg-[#EAE6DD] shrink-0">
                      <SafeImage
                        src={ann.imageUrl}
                        alt={ann.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <div className="p-4 flex-1 min-w-0">
                    <h4 className="text-sm font-semibold text-[#141416] mb-1">{ann.title}</h4>
                    <p className="text-xs sm:text-sm text-[#52525B] leading-relaxed whitespace-pre-line">
                      {ann.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
