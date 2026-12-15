import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRight,
  LogOut,
  Megaphone,
  Search,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import { AuthModal } from './components/AuthModal';
import { CourseDetailPage } from './components/CourseDetailPage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FloatingCommunityButtons } from './components/FloatingCommunityButtons';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SafeImage } from './components/SafeImage';
import {
  DashboardQuickButtons,
  DashboardSectionKey,
  StudentDashboard,
} from './components/StudentDashboard';
import { STARTER_COURSES } from './data/starterCourses';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from './firebase';
import {
  ADMIN_EMAIL,
  Announcement,
  CATEGORY_META,
  CategoryImage,
  Course,
  CourseCategory,
  DailyPost,
  DEFAULT_HERO_POSTER,
  Enrollment,
  SITE_DOMAIN,
  SITE_HOSTNAME,
  SitePoster,
  UserPrivateInfo,
  UserProfile,
} from './types';
import { pickPrimaryEnrollmentForCourse } from './utils/video';

function MainApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);

  const [firestoreCourses, setFirestoreCourses] = useState<Course[]>([]);
  const [coursesLoaded, setCoursesLoaded] = useState(false);
  const [myEnrollments, setMyEnrollments] = useState<Enrollment[]>([]);
  const [publishedAnnouncements, setPublishedAnnouncements] = useState<Announcement[]>([]);
  const [publishedDailyPosts, setPublishedDailyPosts] = useState<DailyPost[]>([]);
  const [sitePoster, setSitePoster] = useState<SitePoster | null>(null);
  const [categoryImages, setCategoryImages] = useState<Partial<Record<CourseCategory, string>>>({});
  const [connectionWarning, setConnectionWarning] = useState<string | null>(null);

  const [selectedCategory, setSelectedCategory] = useState<'all' | CourseCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCourseId, setActiveCourseId] = useState<string | null>(() => {
    const hash = window.location.hash;
    if (hash.startsWith('#/course/')) {
      return decodeURIComponent(hash.replace('#/course/', ''));
    }
    return null;
  });
  const [initialVideoKey, setInitialVideoKey] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [dashboardSection, setDashboardSection] = useState<DashboardSectionKey>('my-courses');
  const [referralCount, setReferralCount] = useState(0);

  // Capture referral code from ?ref=CODE if present
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const refParam = params.get('ref')?.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (refParam && refParam.length >= 4 && refParam.length <= 32) {
      try {
        sessionStorage.setItem('shurov_pending_ref', refParam);
      } catch {
        // ignore storage restrictions
      }
    }
    void testFirestoreConnection().then((warning) => {
      if (warning) setConnectionWarning(warning);
    });
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const hash = window.location.hash;
      if (hash.startsWith('#/course/')) {
        setActiveCourseId(decodeURIComponent(hash.replace('#/course/', '')));
      } else {
        setActiveCourseId(null);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const autoSeededRef = useRef(false);

  const isAdmin = Boolean(
    user && user.emailVerified && user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()
  );

  // Auth listener + automatic profile & PII persistence
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);

      if (!currentUser) {
        setProfile(null);
        setPrivateInfo(null);
        setMyEnrollments([]);
        return;
      }

      if (!currentUser.emailVerified) {
        return;
      }

      const userDocRef = doc(db, 'users', currentUser.uid);
      const privDocRef = doc(db, 'users', currentUser.uid, 'private', 'info');

      try {
        const snap = await getDoc(userDocRef);
        if (!snap.exists()) {
          const newProfile: UserProfile = {
            uid: currentUser.uid,
            displayName: (
              currentUser.displayName ||
              currentUser.email?.split('@')[0] ||
              'শিক্ষার্থী'
            ).slice(0, 80),
            authMethod: 'google',
          };
          await setDoc(userDocRef, {
            ...newProfile,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setProfile(newProfile);

          // Attribute referral if user arrived via ?ref=CODE
          try {
            const pendingRef = sessionStorage.getItem('shurov_pending_ref');
            if (pendingRef) {
              const codeSnap = await getDoc(doc(db, 'referralCodes', pendingRef));
              if (codeSnap.exists()) {
                const lookup = codeSnap.data() as { code: string; ownerUid: string };
                if (lookup.ownerUid && lookup.ownerUid !== currentUser.uid) {
                  await setDoc(doc(db, 'referralClaims', currentUser.uid), {
                    claimedByUid: currentUser.uid,
                    claimedByName: newProfile.displayName,
                    referrerUid: lookup.ownerUid,
                    referralCode: lookup.code,
                    createdAt: serverTimestamp(),
                  });
                }
              }
              sessionStorage.removeItem('shurov_pending_ref');
            }
          } catch {
            // Referral attribution is best-effort and must not block sign-in
          }
        } else {
          setProfile(snap.data() as UserProfile);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${currentUser.uid}`);
      }

      try {
        const privSnap = await getDoc(privDocRef);
        if (!privSnap.exists()) {
          const newPriv: UserPrivateInfo = {
            uid: currentUser.uid,
            email: (currentUser.email || '').slice(0, 120),
            phone: '',
          };
          await setDoc(privDocRef, {
            ...newPriv,
            updatedAt: serverTimestamp(),
          });
          setPrivateInfo(newPriv);
        } else {
          setPrivateInfo(privSnap.data() as UserPrivateInfo);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${currentUser.uid}/private/info`);
      }
    });

    return () => unsub();
  }, []);

  // Courses listener: Admins see all (including archived), Public sees active only
  useEffect(() => {
    if (!authReady) return;
    const coursesQuery = isAdmin
      ? collection(db, 'courses')
      : query(collection(db, 'courses'), where('isArchived', '==', false));

    const unsub = onSnapshot(
      coursesQuery,
      (snap) => {
        const list: Course[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Course, 'id'>),
        }));
        list.sort((a, b) => {
          const tA =
            (a.updatedAt as { seconds?: number })?.seconds ??
            (a.createdAt as { seconds?: number })?.seconds ??
            0;
          const tB =
            (b.updatedAt as { seconds?: number })?.seconds ??
            (b.createdAt as { seconds?: number })?.seconds ??
            0;
          return tB - tA;
        });
        setFirestoreCourses(list);
        setCoursesLoaded(true);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'courses')
    );

    return () => unsub();
  }, [authReady, isAdmin]);

  // Live Homepage Poster listener
  useEffect(() => {
    if (!authReady) return;
    const unsub = onSnapshot(
      doc(db, 'siteSettings', 'homepage'),
      (snap) => {
        if (snap.exists()) {
          setSitePoster(snap.data() as SitePoster);
        } else {
          setSitePoster(null);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'siteSettings/homepage')
    );
    return () => unsub();
  }, [authReady]);

  // Published Announcements listener (public & all users)
  useEffect(() => {
    if (!authReady) return;
    const q = query(collection(db, 'announcements'), where('isPublished', '==', true));
    const unsub = onSnapshot(
      q,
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
        setPublishedAnnouncements(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'announcements')
    );
    return () => unsub();
  }, [authReady]);

  // Published Daily Posts listener (latest published post stays active on homepage)
  useEffect(() => {
    if (!authReady) return;
    const q = query(collection(db, 'dailyPosts'), where('isPublished', '==', true));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: DailyPost[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DailyPost, 'id'>),
        }));
        list.sort((a, b) => {
          const pA =
            (a.publishedAt as { seconds?: number })?.seconds ??
            (a.updatedAt as { seconds?: number })?.seconds ??
            (a.createdAt as { seconds?: number })?.seconds ??
            0;
          const pB =
            (b.publishedAt as { seconds?: number })?.seconds ??
            (b.updatedAt as { seconds?: number })?.seconds ??
            (b.createdAt as { seconds?: number })?.seconds ??
            0;
          return pB - pA;
        });
        setPublishedDailyPosts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'dailyPosts')
    );
    return () => unsub();
  }, [authReady]);

  // Live Category Images listener (Diamond, Gold, Platinum) via direct doc reads
  useEffect(() => {
    if (!authReady) return;
    const tiers: CourseCategory[] = ['diamond', 'gold', 'platinum'];
    const unsubs = tiers.map((tier) =>
      onSnapshot(
        doc(db, 'categoryImages', tier),
        (snap) => {
          setCategoryImages((prev) => {
            const next = { ...prev };
            if (snap.exists()) {
              const data = snap.data() as CategoryImage;
              if (typeof data.imageUrl === 'string' && data.imageUrl.trim().length > 0) {
                next[tier] = data.imageUrl;
              } else {
                delete next[tier];
              }
            } else {
              delete next[tier];
            }
            return next;
          });
        },
        (err) => handleFirestoreError(err, OperationType.GET, `categoryImages/${tier}`)
      )
    );
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady]);

  // Auto-seed starter courses into Firestore the first time the Admin signs in and DB is empty
  useEffect(() => {
    if (!isAdmin || !coursesLoaded || firestoreCourses.length > 0 || autoSeededRef.current || !user) {
      return;
    }
    autoSeededRef.current = true;
    (async () => {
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
      }
    })();
  }, [isAdmin, coursesLoaded, firestoreCourses.length, user]);

  // Student enrollments listener
  useEffect(() => {
    if (!authReady || !user) return;
    const q = query(collection(db, 'enrollments'), where('userId', '==', user.uid));
    const unsub = onSnapshot(
      q,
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
        setMyEnrollments(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'enrollments')
    );
    return () => unsub();
  }, [authReady, user]);

  // Display Firestore courses when present, else preview starter courses
  const displayCourses = useMemo<Course[]>(() => {
    if (firestoreCourses.length > 0) {
      return firestoreCourses;
    }
    return STARTER_COURSES.map((c) => ({ ...c, createdBy: 'preview' }));
  }, [firestoreCourses]);

  const publicActiveCourses = useMemo(() => {
    return displayCourses
      .filter((c) => !c.isArchived)
      .filter((c) => selectedCategory === 'all' || c.category === selectedCategory)
      .filter((c) => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return (
          c.title.toLowerCase().includes(q) ||
          c.subtitle.toLowerCase().includes(q) ||
          c.instructor.toLowerCase().includes(q)
        );
      });
  }, [displayCourses, selectedCategory, searchQuery]);

  const activeCourse = useMemo(() => {
    if (!activeCourseId) return null;
    return displayCourses.find((c) => c.id === activeCourseId) || null;
  }, [activeCourseId, displayCourses]);

  const openCoursePage = (course: Course, videoKey?: string) => {
    setInitialVideoKey(videoKey || null);
    setActiveCourseId(course.id);
    window.location.hash = `#/course/${encodeURIComponent(course.id)}`;
    window.scrollTo({ top: 0 });
  };

  const closeCoursePage = () => {
    setActiveCourseId(null);
    setInitialVideoKey(null);
    if (window.location.hash.startsWith('#/course/')) {
      window.history.pushState(null, '', window.location.pathname + window.location.search);
    }
    window.scrollTo({ top: 0 });
  };

  const navigateHomeSection = (sectionId: string) => {
    setActiveCourseId(null);
    setInitialVideoKey(null);
    if (window.location.hash.startsWith('#/course/')) {
      window.history.pushState(null, '', window.location.pathname + window.location.search);
    }
    setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
    }, 30);
  };

  const handleSelectTier = (tier: CourseCategory) => {
    setSelectedCategory(tier);
    document.getElementById('courses')?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleQuickButtonSelect = (key: DashboardSectionKey) => {
    if (key === 'all-courses') {
      setSelectedCategory('all');
    } else if (key === 'diamond-courses') {
      setSelectedCategory('diamond');
    } else if (key === 'platinum-courses') {
      setSelectedCategory('platinum');
    } else if (key === 'gold-courses') {
      setSelectedCategory('gold');
    }

    if (!user) {
      if (key === 'my-courses' || key === 'referral') {
        setAuthModalOpen(true);
        return;
      }
      setDashboardSection(key);
      setTimeout(() => {
        document.getElementById('courses')?.scrollIntoView({ behavior: 'smooth' });
      }, 20);
      return;
    }

    setDashboardSection(key);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F6] text-[#141416]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-[#FAF9F6]/95 backdrop-blur-sm border-b border-black/10">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-3.5 sm:py-4 flex items-center justify-between gap-3 sm:gap-8">
          {/* Zone 1: Logo + Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => navigateHomeSection('top')}
            className="inline-flex items-center gap-2.5 font-display text-lg sm:text-xl font-semibold tracking-tight text-[#141416] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/logo.png"
              alt="M.R.I WEB Logo"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg object-contain shrink-0"
            />
            <span>M.R.I WEB</span>
          </button>

          {/* Zone 2: Clean Text Nav Links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#52525B]">
            <button
              type="button"
              onClick={() => navigateHomeSection('tiers')}
              className="hover:text-[#141416] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              ক্যাটাগরি
            </button>
            <button
              type="button"
              onClick={() => navigateHomeSection('courses')}
              className="hover:text-[#141416] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              কোর্সসমূহ
            </button>
            {user && (
              <button
                type="button"
                onClick={() => navigateHomeSection('my-courses')}
                className="hover:text-[#141416] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                আমার কোর্স
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => navigateHomeSection('admin-panel')}
                className="text-[#1D4ED8] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                এডমিন প্যানেল
              </button>
            )}
          </nav>

          {/* Zone 3: 1 Primary Action + PWA Install when available */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <PWAInstallButton variant="header" />
            {user ? (
              <button
                type="button"
                onClick={() => signOut(auth)}
                className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg border border-black/15 bg-white text-xs font-medium text-[#141416] hover:bg-black/5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title="লগআউট করুন"
              >
                {isAdmin ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-[#1D4ED8]" />
                ) : (
                  <UserIcon className="w-3.5 h-3.5" />
                )}
                <span className="max-w-[96px] sm:max-w-[120px] truncate">
                  {profile?.displayName || user.displayName || user.email?.split('@')[0] || 'একাউন্ট'}
                </span>
                <LogOut className="w-3.5 h-3.5 text-[#52525B]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="px-3.5 sm:px-4 py-2 rounded-lg bg-[#141416] text-white text-xs font-medium hover:bg-black/85 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                লগইন করুন
              </button>
            )}
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {connectionWarning && (
          <div className="bg-amber-50 border-b border-amber-200 px-6 py-3">
            <div className="max-w-[1200px] mx-auto flex items-center gap-2.5 text-xs sm:text-sm text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{connectionWarning}</span>
            </div>
          </div>
        )}

        {activeCourse ? (
          <CourseDetailPage
            course={activeCourse}
            initialVideoKey={initialVideoKey}
            onBack={closeCoursePage}
            user={user}
            isAdmin={isAdmin}
            existingEnrollment={pickPrimaryEnrollmentForCourse(myEnrollments, activeCourse.id)}
            onOpenAuth={() => setAuthModalOpen(true)}
          />
        ) : (
          <>
            {/* Top Quick-Launch Navigation Buttons (Right at the start of the site) */}
            <section className="pt-5 pb-5 sm:pt-6 sm:pb-6 border-b border-black/10 bg-[#FAF9F6]">
              <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
                <DashboardQuickButtons
                  activeKey={user ? dashboardSection : null}
                  enrollmentsCount={myEnrollments.length}
                  courses={displayCourses}
                  referralCount={referralCount}
                  isSignedIn={Boolean(user)}
                  onSelect={handleQuickButtonSelect}
                />
              </div>
            </section>

            {/* Signed-in Student Dashboard immediately below the top buttons */}
            {user && (
              <StudentDashboard
                user={user}
                profile={profile}
                privateInfo={privateInfo}
                enrollments={myEnrollments}
                courses={displayCourses}
                announcements={publishedAnnouncements}
                onOpenCourse={(c, videoKey) => openCoursePage(c, videoKey)}
                activeSection={dashboardSection}
                onChangeSection={setDashboardSection}
                onReferralCountChange={setReferralCount}
                hideQuickButtons={true}
              />
            )}

            {/* Section 1: Editorial Hero Split (Dynamic Daily Post + Fallback) */}
        {(() => {
          const activeDailyPost = publishedDailyPosts[0] || null;
          const heroTitle =
            activeDailyPost?.title || 'দক্ষতা ও ক্যারিয়ার গঠনে তিন স্তরের প্রিমিয়াম কোর্স';
          const heroDescription =
            activeDailyPost?.description ||
            'ডায়মন্ড, গোল্ড এবং প্লাটিনাম ক্যাটাগরিতে সাজানো প্র্যাকটিক্যাল কারিকুলাম। আপনার জিমেইল দিয়ে এক ক্লিকে লগইন করে সহজেই এনরোল করুন এবং আজীবনের জন্য কোর্স এক্সেস পান।';
          const heroButtonText = activeDailyPost?.buttonText || 'কোর্সসমূহ দেখুন';
          const heroImageUrl =
            activeDailyPost?.imageUrl || sitePoster?.imageUrl || DEFAULT_HERO_POSTER;
          const heroImageAlt =
            activeDailyPost?.title ||
            sitePoster?.title ||
            'M.R.I WEB আধুনিক স্টুডিও ও লার্নিং ডেস্ক';

          return (
        <section className="py-12 lg:py-16">
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-center py-2">
                <p className="text-xs font-medium text-[#52525B] mb-4">
                  M.R.I WEB · এক্সক্লুসিভ অনলাইন কোর্স প্ল্যাটফর্ম
                </p>
                <h1 className="text-[clamp(2.15rem,4vw,3.4rem)] font-bold text-[#141416] leading-[1.18] tracking-tight mb-5 [text-wrap:balance]">
                  {heroTitle}
                </h1>
                <p className="text-base text-[#52525B] leading-relaxed max-w-xl mb-8 whitespace-pre-line">
                  {heroDescription}
                </p>

                <div className="flex flex-wrap items-center gap-4">
                  <a
                    href="#courses"
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[#141416] text-white text-sm font-medium hover:bg-black/85 transition-colors whitespace-nowrap"
                  >
                    <span>{heroButtonText}</span>
                    <ArrowRight className="w-4 h-4" />
                  </a>
                  {!user ? (
                    <button
                      type="button"
                      onClick={() => setAuthModalOpen(true)}
                      className="px-5 py-3 rounded-lg border border-black/15 bg-white text-sm font-medium text-[#141416] hover:bg-black/5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      জিমেইল দিয়ে লগইন
                    </button>
                  ) : isAdmin ? (
                    <a
                      href="#admin-panel"
                      className="px-5 py-3 rounded-lg border border-[#1D4ED8]/30 bg-white text-sm font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] transition-colors whitespace-nowrap"
                    >
                      এডমিন প্যানেল খুলুন
                    </a>
                  ) : (
                    <a
                      href="#my-courses"
                      className="px-5 py-3 rounded-lg border border-black/15 bg-white text-sm font-medium text-[#141416] hover:bg-black/5 transition-colors whitespace-nowrap"
                    >
                      আমার এনরোল করা কোর্স
                    </a>
                  )}
                </div>
              </div>

              <div className="lg:col-span-6">
                <div className="aspect-[4/3] lg:aspect-auto lg:h-full lg:min-h-[420px] rounded-xl overflow-hidden border border-black/10 bg-[#EAE6DD]">
                  <SafeImage
                    src={heroImageUrl}
                    fallbackSrc={DEFAULT_HERO_POSTER}
                    alt={heroImageAlt}
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
            </div>

            {/* 4-Column Metrics Strip */}
            <div className="mt-12 pt-8 border-t border-black/10 grid grid-cols-2 lg:grid-cols-4 gap-6">
              <div>
                <p className="text-2xl font-bold font-mono tabular-nums text-[#141416]">০৩টি</p>
                <p className="text-xs text-[#52525B] mt-1">ডায়মন্ড, গোল্ড ও প্লাটিনাম ক্যাটাগরি</p>
              </div>
              <div>
                <p className="text-2xl font-bold font-mono tabular-nums text-[#141416]">১০০%</p>
                <p className="text-xs text-[#52525B] mt-1">স্থায়ী ডেটা ও জিরো-ডিলিট সুরক্ষা</p>
              </div>
              <div>
                <p className="text-2xl font-bold font-mono tabular-nums text-[#141416]">২৪/৭</p>
                <p className="text-xs text-[#52525B] mt-1">নিরাপদ জিমেইল (Google) লগইন সুবিধা</p>
              </div>
              <div>
                <p className="text-2xl font-bold font-mono tabular-nums text-[#141416]">১-টু-১</p>
                <p className="text-xs text-[#52525B] mt-1">সরাসরি মেন্টরশিপ ও প্রজেক্ট ফিডব্যাক</p>
              </div>
            </div>
          </div>
        </section>
          );
        })()}

        {/* Published Announcements Notice Strip on Storefront */}
        {publishedAnnouncements.length > 0 && (
          <section className="py-10 bg-white border-t border-black/10">
            <div className="max-w-[1200px] mx-auto px-6 space-y-5">
              <div className="flex items-center gap-2">
                <Megaphone className="w-5 h-5 text-[#1D4ED8]" />
                <h2 className="text-xl font-semibold text-[#141416]">
                  সর্বশেষ ঘোষণা ও আপডেট ({publishedAnnouncements.length})
                </h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {publishedAnnouncements.slice(0, 4).map((ann) => (
                  <div
                    key={ann.id}
                    className="rounded-xl border border-black/10 bg-[#FAF9F6] overflow-hidden flex flex-col sm:flex-row"
                  >
                    {ann.imageUrl && (
                      <div className="sm:w-40 aspect-[16/10] sm:aspect-auto bg-[#EAE6DD] shrink-0">
                        <SafeImage
                          src={ann.imageUrl}
                          alt={ann.title}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <div className="p-5 flex-1 min-w-0">
                      <h3 className="text-base font-semibold text-[#141416] mb-1.5">
                        {ann.title}
                      </h3>
                      <p className="text-sm text-[#52525B] leading-relaxed whitespace-pre-line">
                        {ann.description}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Section 2: Three Categories Overview */}
        <section id="tiers" className="py-14 bg-white border-y border-black/10">
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="mb-10 max-w-xl">
              <p className="text-xs font-medium text-[#52525B] mb-1">কোর্স ক্যাটাগরি</p>
              <h2 className="text-3xl font-semibold text-[#141416]">
                আপনার লক্ষ্য অনুযায়ী ক্যাটাগরি নির্বাচন করুন
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              {(['diamond', 'gold', 'platinum'] as CourseCategory[]).map((tierKey, idx) => {
                const meta = CATEGORY_META[tierKey];
                const count = displayCourses.filter(
                  (c) => !c.isArchived && c.category === tierKey
                ).length;
                return (
                  <div
                    key={tierKey}
                    className="group border border-black/10 rounded-xl overflow-hidden bg-[#FAF9F6] flex flex-col transition-transform duration-200 hover:-translate-y-0.5"
                  >
                    <div className="aspect-[4/3] bg-[#EAE6DD] overflow-hidden">
                      <SafeImage
                        src={categoryImages[tierKey] || meta.defaultImage}
                        fallbackSrc={meta.defaultImage}
                        alt={`${meta.bnLabel} ক্যাটাগরি`}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-6 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center gap-2 text-xs text-[#52525B] mb-2">
                          <span className="font-mono tabular-nums">0{idx + 1}</span>
                          <span aria-hidden="true">·</span>
                          <span className={`font-semibold ${meta.accentClass}`}>
                            {meta.enLabel}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{count}টি কোর্স</span>
                        </div>
                        <h3 className="text-xl font-semibold text-[#141416] mb-1.5">
                          {meta.bnLabel} ক্যাটাগরি
                        </h3>
                        <p className="text-sm text-[#52525B] leading-relaxed mb-5">
                          {meta.tagline}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleSelectTier(tierKey)}
                        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#141416] hover:underline underline-offset-4 cursor-pointer self-start"
                      >
                        <span>এই ক্যাটাগরির কোর্স দেখুন</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Section 3: Course Catalog Grid */}
        <section id="courses" className="py-16">
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
              <div>
                <p className="text-xs font-medium text-[#52525B] mb-1">কোর্স ক্যাটালগ</p>
                <h2 className="text-3xl font-semibold text-[#141416]">সকল প্রিমিয়াম কোর্স</h2>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                {/* Segmented Filter Control */}
                <div className="flex items-center gap-1 p-1 bg-[#F3F1EC] rounded-lg overflow-x-auto">
                  {(
                    [
                      { key: 'all', label: 'সবগুলো' },
                      { key: 'diamond', label: 'ডায়মন্ড' },
                      { key: 'gold', label: 'গোল্ড' },
                      { key: 'platinum', label: 'প্লাটিনাম' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setSelectedCategory(item.key)}
                      className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        selectedCategory === item.key
                          ? 'bg-white text-[#141416] shadow-xs'
                          : 'text-[#52525B] hover:text-[#141416]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {/* Search Input */}
                <div className="relative">
                  <Search className="w-4 h-4 text-[#52525B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="কোর্স খুঁজুন..."
                    className="pl-9 pr-3.5 py-2 bg-white border border-black/15 rounded-lg text-sm w-full sm:w-56 focus:outline-none focus:ring-2 focus:ring-[#141416]"
                  />
                </div>
              </div>
            </div>

            {publicActiveCourses.length === 0 ? (
              <div className="bg-white border border-black/10 rounded-xl p-12 text-center">
                <p className="text-base font-medium text-[#141416] mb-1">
                  এই ফিল্টারে কোনো কোর্স পাওয়া যায়নি
                </p>
                <p className="text-sm text-[#52525B] mb-4">
                  অন্য ক্যাটাগরি নির্বাচন করুন অথবা সার্চ পরিবর্তন করুন।
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('all');
                    setSearchQuery('');
                  }}
                  className="px-4 py-2 rounded-lg border border-black/15 text-xs font-medium text-[#141416] hover:bg-black/5 cursor-pointer"
                >
                  সব কোর্স দেখুন
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                {publicActiveCourses.map((course) => {
                  const meta = CATEGORY_META[course.category];
                  const enrollment = pickPrimaryEnrollmentForCourse(myEnrollments, course.id);
                  return (
                    <article
                      key={course.id}
                      onClick={() => openCoursePage(course)}
                      className="bg-white border border-black/10 rounded-xl overflow-hidden flex flex-col justify-between cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 hover:shadow-md"
                    >
                      <div>
                        <div className="aspect-[4/3] bg-[#F3F1EC] overflow-hidden">
                          <SafeImage
                            src={course.imageUrl}
                            fallbackSrc={meta.defaultImage}
                            alt={course.title}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="p-6">
                          {/* Unboxed Metadata with separator */}
                          <div className="flex items-center gap-2 text-xs text-[#52525B] mb-2">
                            <span className={`font-semibold ${meta.accentClass}`}>
                              {meta.bnLabel}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{course.duration}</span>
                          </div>
                          <h3 className="text-lg font-semibold text-[#141416] leading-snug mb-2">
                            {course.title}
                          </h3>
                          <p className="text-sm text-[#52525B] line-clamp-2 leading-relaxed">
                            {course.subtitle}
                          </p>
                        </div>
                      </div>

                      <div className="px-6 py-4 border-t border-black/5 flex items-center justify-between gap-4">
                        <div className="flex items-baseline gap-2">
                          <span className="text-lg font-bold font-mono tabular-nums text-[#141416]">
                            ৳{course.price.toLocaleString('en-US')}
                          </span>
                          {course.originalPrice > course.price && (
                            <span className="text-xs font-mono tabular-nums text-[#52525B] line-through">
                              ৳{course.originalPrice.toLocaleString('en-US')}
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openCoursePage(course);
                          }}
                          className="px-4 py-2 rounded-lg bg-[#141416] text-white text-xs font-medium hover:bg-black/85 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {enrollment?.status === 'active'
                            ? 'কোর্স দেখুন'
                            : enrollment?.status === 'pending'
                            ? 'অপেক্ষমান'
                            : 'এনরোল করুন'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Section 5: Exclusive Admin Panel for mdshurovmia68@gmail.com */}
        {isAdmin && user && (
          <AdminPanel
            user={user}
            courses={displayCourses}
            hasFirestoreCourses={firestoreCourses.length > 0}
            sitePoster={sitePoster}
            categoryImages={categoryImages}
          />
        )}
          </>
        )}
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="border-t border-black/10 bg-white py-10">
        <div className="max-w-[1200px] mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#52525B]">
          <div className="flex items-center gap-2">
            <img
              src="/logo.png"
              alt="M.R.I WEB Logo"
              className="w-6 h-6 rounded-md object-contain shrink-0"
            />
            <span className="font-display font-semibold text-[#141416]">M.R.I WEB</span>
            <span className="mx-1">·</span>
            <a
              href={SITE_DOMAIN}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[#141416] hover:underline underline-offset-4"
            >
              {SITE_HOSTNAME}
            </a>
            <span className="mx-1">·</span>
            <span>বিকাশ / নগদ / রকেট (Personal): 01951606661</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6">
            <button
              type="button"
              onClick={() => navigateHomeSection('tiers')}
              className="hover:text-[#141416] cursor-pointer"
            >
              ক্যাটাগরি
            </button>
            <button
              type="button"
              onClick={() => navigateHomeSection('courses')}
              className="hover:text-[#141416] cursor-pointer"
            >
              কোর্সসমূহ
            </button>
            <PWAInstallButton variant="footer" />
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="hover:text-[#141416] cursor-pointer"
            >
              {user ? 'একাউন্ট' : 'সদস্য লগইন'}
            </button>
          </div>
        </div>
      </footer>

      <FloatingCommunityButtons
        telegramUrl={sitePoster?.telegramUrl}
        isAdmin={isAdmin}
        adminUid={user?.uid}
        currentPoster={sitePoster}
      />
      <OfflineIndicator />
      <AuthModal isOpen={authModalOpen} onClose={() => setAuthModalOpen(false)} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}
