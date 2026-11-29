import { useEffect, useMemo, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { isMediaAssetUrl, resolveMediaDataUrl } from '../firebase';
import { getImageCandidates } from '../utils/image';

interface SafeImageProps {
  src: string;
  alt: string;
  fallbackSrc?: string;
  className?: string;
}

export function SafeImage({ src, alt, fallbackSrc, className = '' }: SafeImageProps) {
  const cleanSrc = (src || '').trim();
  const isMediaRef = isMediaAssetUrl(cleanSrc);

  const [resolvedState, setResolvedState] = useState<{
    forSrc: string;
    dataUrl: string;
    done: boolean;
  }>({
    forSrc: cleanSrc,
    dataUrl: '',
    done: !isMediaRef,
  });

  useEffect(() => {
    let cancelled = false;
    if (!isMediaAssetUrl(cleanSrc)) {
      return;
    }

    void resolveMediaDataUrl(cleanSrc)
      .then((dataUrl) => {
        if (!cancelled) {
          setResolvedState({ forSrc: cleanSrc, dataUrl, done: true });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedState({ forSrc: cleanSrc, dataUrl: '', done: true });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cleanSrc]);

  const resolvingMedia =
    isMediaRef && (resolvedState.forSrc !== cleanSrc || !resolvedState.done);
  const resolvedMediaSrc =
    isMediaRef && resolvedState.forSrc === cleanSrc ? resolvedState.dataUrl : '';

  const candidates = useMemo(() => {
    const primary = isMediaRef
      ? resolvedMediaSrc
        ? [resolvedMediaSrc]
        : []
      : getImageCandidates(cleanSrc);
    const fallback =
      fallbackSrc && fallbackSrc !== cleanSrc ? getImageCandidates(fallbackSrc) : [];
    return Array.from(new Set([...primary, ...fallback]));
  }, [isMediaRef, resolvedMediaSrc, cleanSrc, fallbackSrc]);

  const [attemptState, setAttemptState] = useState<{ key: string; index: number }>({
    key: '',
    index: 0,
  });
  const candidateKey = `${cleanSrc}::${resolvedMediaSrc}::${fallbackSrc || ''}`;
  const attemptIndex = attemptState.key === candidateKey ? attemptState.index : 0;

  if (resolvingMedia) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#EAE6DD] animate-pulse ${className}`}
        role="img"
        aria-label={alt}
      />
    );
  }

  const currentSrc = candidates[attemptIndex];

  if (!currentSrc) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#EAE6DD] via-[#F3F1EC] to-[#E2DDD3] text-[#52525B] p-6 text-center ${className}`}
        role="img"
        aria-label={alt}
      >
        <BookOpen className="w-8 h-8 mb-2 opacity-60" />
        <span className="text-xs font-medium line-clamp-2 max-w-[200px]">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={currentSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() =>
        setAttemptState((prev) => ({
          key: candidateKey,
          index: prev.key === candidateKey ? prev.index + 1 : 1,
        }))
      }
      className={className}
    />
  );
}
