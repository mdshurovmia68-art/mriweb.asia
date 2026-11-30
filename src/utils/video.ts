import { Course, Enrollment, VideoPublishStatus } from '../types';

export interface ParsedVideoSource {
  type: 'iframe' | 'video';
  src: string;
}

export function parseVideoUrl(rawUrl?: string): ParsedVideoSource | null {
  if (!rawUrl) return null;
  const url = rawUrl.trim();
  if (!url) return null;

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();

    // YouTube
    if (host.includes('youtube.com')) {
      const v = parsed.searchParams.get('v');
      if (v) {
        return { type: 'iframe', src: `https://www.youtube.com/embed/${v}?rel=0` };
      }
      if (
        parsed.pathname.startsWith('/embed/') ||
        parsed.pathname.startsWith('/shorts/') ||
        parsed.pathname.startsWith('/live/')
      ) {
        const id = parsed.pathname.split('/')[2];
        if (id) {
          return { type: 'iframe', src: `https://www.youtube.com/embed/${id}?rel=0` };
        }
      }
    }
    if (host === 'youtu.be') {
      const id = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
      if (id) {
        return { type: 'iframe', src: `https://www.youtube.com/embed/${id}?rel=0` };
      }
    }

    // Google Drive (/file/d/ID, /file/u/0/d/ID, /open?id=ID, /uc?id=ID)
    if (host.includes('drive.google.com') || host.includes('docs.google.com')) {
      const pathMatch = parsed.pathname.match(/\/(?:file\/(?:u\/\d+\/)?)?d\/([a-zA-Z0-9_-]+)/);
      const idFromQuery = parsed.searchParams.get('id');
      const driveId = pathMatch?.[1] || idFromQuery;
      if (driveId) {
        return { type: 'iframe', src: `https://drive.google.com/file/d/${driveId}/preview` };
      }
    }

    // Vimeo
    if (host.includes('vimeo.com')) {
      const id = parsed.pathname.replace(/^\//, '').split('/')[0];
      if (id && /^\d+$/.test(id)) {
        return { type: 'iframe', src: `https://player.vimeo.com/video/${id}` };
      }
    }

    return { type: 'video', src: url };
  } catch {
    return { type: 'video', src: url };
  }
}

export function getExternalVideoOpenUrl(rawUrl?: string): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    return null;
  }
  const parsed = parseVideoUrl(trimmed);
  if (parsed?.type !== 'iframe') return null;
  return trimmed;
}

export function getIntroVideoStatus(course: Pick<Course, 'introVideoStatus'>): VideoPublishStatus {
  return course.introVideoStatus === 'unpublished' ? 'unpublished' : 'published';
}

export function getLessonVideoStatus(
  course: Pick<Course, 'lessonStatuses'>,
  index: number
): VideoPublishStatus {
  const status = course.lessonStatuses?.[index];
  return status === 'unpublished' ? 'unpublished' : 'published';
}

export interface PublishedCourseVideoItem {
  key: string;
  badgeLabel: string;
  title: string;
  url: string;
}

export function getPublishedCourseVideos(
  course: Pick<Course, 'videoUrl' | 'introVideoStatus' | 'lessons' | 'lessonVideos' | 'lessonStatuses'>
): PublishedCourseVideoItem[] {
  const items: PublishedCourseVideoItem[] = [];
  if (course.videoUrl?.trim() && getIntroVideoStatus(course) === 'published') {
    items.push({
      key: 'intro',
      badgeLabel: 'ইন্ট্রো ভিডিও',
      title: 'কোর্স পরিচিতি ও প্রিভিউ',
      url: course.videoUrl.trim(),
    });
  }
  let visibleLessonNumber = 0;
  course.lessons.forEach((lessonTitle, idx) => {
    if (getLessonVideoStatus(course, idx) === 'unpublished') {
      return;
    }
    visibleLessonNumber += 1;
    const rawVideo = course.lessonVideos?.[idx]?.trim() || '';
    if (rawVideo) {
      items.push({
        key: `lesson-${idx}`,
        badgeLabel: `ভিডিও ${visibleLessonNumber}`,
        title: lessonTitle,
        url: rawVideo,
      });
    }
  });
  return items;
}

export function pickPrimaryEnrollmentForCourse(
  enrollments: Enrollment[],
  courseId: string
): Enrollment | undefined {
  const matching = enrollments.filter((e) => e.courseId === courseId);
  if (matching.length === 0) return undefined;
  return (
    matching.find((e) => e.status === 'active') ||
    matching.find((e) => e.status === 'pending') ||
    matching[0]
  );
}

export function formatVideoSourceLabel(rawUrl?: string): string {
  const url = (rawUrl || '').trim();
  if (!url) return '';
  if (url.startsWith('media://')) {
    return `ডিরেক্ট আপলোড ভিডিও (${url})`;
  }
  return url;
}
