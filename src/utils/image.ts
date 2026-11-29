export function extractGoogleDriveFileId(rawUrl?: string): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (!parsed.hostname.toLowerCase().includes('drive.google.com')) return null;
    const fileMatch = parsed.pathname.match(/\/file\/d\/([^/]+)/);
    return fileMatch?.[1] || parsed.searchParams.get('id') || null;
  } catch {
    return null;
  }
}

export function getImageCandidates(rawUrl?: string): string[] {
  if (!rawUrl) return [];
  const url = rawUrl.trim();
  if (!url) return [];

  const driveId = extractGoogleDriveFileId(url);
  if (driveId) {
    return [
      `https://drive.google.com/thumbnail?id=${driveId}&sz=w1200`,
      `https://lh3.googleusercontent.com/d/${driveId}=w1200`,
      `https://drive.google.com/uc?export=view&id=${driveId}`,
    ];
  }

  return [url];
}

export function normalizeImageUrl(rawUrl?: string): string {
  const candidates = getImageCandidates(rawUrl);
  return candidates[0] || '';
}
