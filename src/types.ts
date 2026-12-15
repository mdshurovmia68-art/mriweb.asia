export type CourseCategory = 'diamond' | 'gold' | 'platinum';
export type VideoPublishStatus = 'published' | 'unpublished';

export interface Course {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  category: CourseCategory;
  price: number;
  originalPrice: number;
  duration: string;
  instructor: string;
  lessons: string[];
  videoUrl?: string;
  introVideoStatus?: VideoPublishStatus;
  lessonVideos?: string[];
  lessonStatuses?: VideoPublishStatus[];
  imageUrl: string;
  isArchived: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  isStarterPreview?: boolean;
}

export interface Announcement {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  isPublished: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SitePoster {
  imageUrl: string;
  title: string;
  telegramUrl?: string;
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface DailyPost {
  id: string;
  title: string;
  description: string;
  buttonText: string;
  imageUrl: string;
  isPublished: boolean;
  publishedAt?: unknown;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CategoryImage {
  category: CourseCategory;
  imageUrl: string;
  updatedBy?: string;
  updatedAt?: unknown;
}

export type SupportTicketStatus = 'open' | 'resolved';

export interface SupportTicket {
  id: string;
  userId: string;
  studentName: string;
  email: string;
  subject: string;
  message: string;
  status: SupportTicketStatus;
  adminReply: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReferralProfile {
  uid: string;
  referralCode: string;
  referredByCode: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReferralClaim {
  id: string;
  claimedByUid: string;
  claimedByName: string;
  referrerUid: string;
  referralCode: string;
  createdAt?: unknown;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  authMethod: 'google' | 'phone';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  phone: string;
  updatedAt?: unknown;
}

export interface StudentRecord extends UserProfile {
  email?: string;
  phone?: string;
}

export type EnrollmentStatus = 'pending' | 'active' | 'cancelled';
export type PaymentMethod = 'bkash' | 'nagad' | 'rocket' | 'card' | 'direct';

export const SITE_DOMAIN = 'https://mriweb.asia';
export const SITE_HOSTNAME = 'mriweb.asia';
export const PAYMENT_NUMBER = '01951606661';
export const PAYMENT_TYPE_LABEL = 'Personal (Send Money)';
export const DEFAULT_HERO_POSTER = '/src/assets/images/hero_academy_studio_1795181252393.jpg';

export interface Enrollment {
  id: string;
  courseId: string;
  courseTitle: string;
  category: CourseCategory;
  userId: string;
  studentName: string;
  contactInfo: string;
  paymentMethod: PaymentMethod;
  transactionId: string;
  amountPaid: number;
  status: EnrollmentStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const ADMIN_EMAIL = 'mdshurovmia68@gmail.com';

export const CATEGORY_META: Record<
  CourseCategory,
  {
    bnLabel: string;
    enLabel: string;
    tagline: string;
    accentClass: string;
    borderClass: string;
    surfaceClass: string;
    defaultImage: string;
  }
> = {
  diamond: {
    bnLabel: 'ডায়মন্ড',
    enLabel: 'Diamond',
    tagline: 'মাস্টারক্লাস ও ইন্ডাস্ট্রি প্রজেক্ট',
    accentClass: 'text-[#1D4ED8]',
    borderClass: 'border-[#1D4ED8]/20',
    surfaceClass: 'bg-[#EFF6FF]',
    defaultImage: '/src/assets/images/tier_diamond_course_1795181252315.jpg',
  },
  gold: {
    bnLabel: 'গোল্ড',
    enLabel: 'Gold',
    tagline: 'প্রফেশনাল ক্যারিয়ার ও স্কিল বুস্ট',
    accentClass: 'text-[#B45309]',
    borderClass: 'border-[#B45309]/20',
    surfaceClass: 'bg-[#FFFBEB]',
    defaultImage: '/src/assets/images/tier_gold_course_1795181252388.jpg',
  },
  platinum: {
    bnLabel: 'প্লাটিনাম',
    enLabel: 'Platinum',
    tagline: 'এক্সিকিউটিভ ও ১-টু-১ মেন্টরশিপ',
    accentClass: 'text-[#334155]',
    borderClass: 'border-[#334155]/25',
    surfaceClass: 'bg-[#F1F5F9]',
    defaultImage: '/src/assets/images/tier_platinum_course_1795181251562.jpg',
  },
};
