import { useEffect, useState } from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';
import { invalidateMediaCache, isMediaAssetUrl, resolveMediaDataUrl } from '../firebase';
import { parseVideoUrl } from '../utils/video';

interface VideoPreviewProps {
  url: string;
  title: string;
  posterUrl?: string;
  className?: string;
}

export function VideoPreview({ url, title, posterUrl, className = '' }: VideoPreviewProps) {
  const cleanUrl = url.trim();
  const isMediaRef = isMediaAssetUrl(cleanUrl);
  const [retryCount, setRetryCount] = useState(0);
  const [loadProgress, setLoadProgress] = useState(0);
  const [resolvedState, setResolvedState] = useState<{
    forUrl: string;
    src: string;
    error: boolean;
  }>({
    forUrl: isMediaRef ? '' : cleanUrl,
    src: isMediaRef ? '' : cleanUrl,
    error: false,
  });

  const [resolvedPosterSrc, setResolvedPosterSrc] = useState<string | undefined>(
    posterUrl && !isMediaAssetUrl(posterUrl) ? posterUrl : undefined
  );
  const [playerErrorForSrc, setPlayerErrorForSrc] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    if (!isMediaAssetUrl(cleanUrl)) {
      setResolvedState({ forUrl: cleanUrl, src: cleanUrl, error: false });
      return;
    }

    setLoadProgress(0);
    void resolveMediaDataUrl(cleanUrl, (pct) => {
      if (!cancelled) {
        setLoadProgress(pct);
      }
    })
      .then((dataUrl) => {
        if (!cancelled) {
          setResolvedState({
            forUrl: cleanUrl,
            src: dataUrl || '',
            error: !dataUrl,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedState({ forUrl: cleanUrl, src: '', error: true });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cleanUrl, retryCount]);

  useEffect(() => {
    let cancelled = false;
    if (!posterUrl) {
      setResolvedPosterSrc(undefined);
      return;
    }
    if (!isMediaAssetUrl(posterUrl)) {
      setResolvedPosterSrc(posterUrl);
      return;
    }
    void resolveMediaDataUrl(posterUrl).then((dataUrl) => {
      if (!cancelled && dataUrl) {
        setResolvedPosterSrc(dataUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [posterUrl]);

  const resolvingMedia = isMediaRef && resolvedState.forUrl !== cleanUrl;
  const effectiveUrl = isMediaRef ? resolvedState.src : cleanUrl;
  const parsed = parseVideoUrl(effectiveUrl);
  const loadError =
    (isMediaRef && resolvedState.forUrl === cleanUrl && resolvedState.error) ||
    (parsed !== null && playerErrorForSrc === parsed.src);

  const handleRetry = () => {
    invalidateMediaCache(cleanUrl);
    setPlayerErrorForSrc(null);
    setResolvedState({ forUrl: '', src: '', error: false });
    setRetryCount((c) => c + 1);
  };

  if (resolvingMedia) {
    return (
      <div
        className={`w-full h-full flex flex-col items-center justify-center gap-3 bg-[#141416] text-white/85 px-6 ${className}`}
      >
        <div className="text-xs font-medium">
          ভিডিও লোড হচ্ছে{loadProgress > 0 ? ` (${loadProgress}%)` : '...'}
        </div>
        <div className="w-48 max-w-full h-1.5 bg-white/15 rounded-full overflow-hidden">
          <div
            className="h-full bg-white transition-all duration-200"
            style={{ width: `${Math.max(8, loadProgress)}%` }}
          />
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        className={`w-full h-full flex flex-col items-center justify-center bg-[#141416] text-white/85 p-5 text-center ${className}`}
      >
        <AlertCircle className="w-6 h-6 text-amber-400 mb-1.5" />
        <p className="text-xs font-medium">ভিডিওটি লোড করা যাচ্ছে না</p>
        <p className="text-[11px] text-white/60 mt-0.5 mb-3">
          ইন্টারনেট সংযোগ যাচাই করে পুনরায় চেষ্টা করুন
        </p>
        <button
          type="button"
          onClick={handleRetry}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-[#141416] text-xs font-medium hover:bg-white/90 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>আবার চেষ্টা করুন</span>
        </button>
      </div>
    );
  }

  if (!parsed) return null;

  if (parsed.type === 'iframe') {
    return (
      <iframe
        src={parsed.src}
        title={title}
        className={`w-full h-full border-0 ${className}`}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
    );
  }

  return (
    <video
      key={parsed.src}
      src={parsed.src}
      poster={resolvedPosterSrc}
      controls
      controlsList="nodownload"
      playsInline
      preload={parsed.src.startsWith('blob:') ? 'auto' : 'metadata'}
      onError={() => setPlayerErrorForSrc(parsed.src)}
      className={`w-full h-full object-contain bg-black ${className}`}
    />
  );
}
