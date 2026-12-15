import { useEffect, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Check, Pencil, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { DEFAULT_HERO_POSTER, SitePoster } from '../types';

export function normalizeTelegramUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('@')) {
    const handle = trimmed.slice(1).trim();
    return handle ? `https://t.me/${handle}` : '';
  }
  if (/^(t\.me|telegram\.me)\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (!/\s/.test(trimmed)) {
    return `https://t.me/${trimmed}`;
  }
  return '';
}

function TelegramIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M21.48 3.63a1.34 1.34 0 0 0-1.36-.2L2.83 10.1a1.26 1.26 0 0 0 .06 2.38l4.46 1.44 1.72 5.47a1 1 0 0 0 1.64.44l2.48-2.4 4.53 3.33a1.32 1.32 0 0 0 2.08-.8l2.58-14.95a1.34 1.34 0 0 0-.9-1.38Zm-4.02 3.85-7.65 6.87-.3 3.24-1.31-4.16 9.26-5.95Z" />
    </svg>
  );
}

interface FloatingCommunityButtonsProps {
  telegramUrl?: string;
  isAdmin?: boolean;
  adminUid?: string;
  currentPoster?: SitePoster | null;
}

export function FloatingCommunityButtons({
  telegramUrl,
  isAdmin = false,
  adminUid,
  currentPoster,
}: FloatingCommunityButtonsProps) {
  const resolvedUrl = normalizeTelegramUrl(telegramUrl);
  const [panelOpen, setPanelOpen] = useState(false);
  const [draftUrl, setDraftUrl] = useState(telegramUrl || '');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDraftUrl(telegramUrl || '');
  }, [telegramUrl]);

  const handleSaveTelegramLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !adminUid) return;
    setErrorMsg('');
    setSavedNotice(false);

    const raw = draftUrl.trim();
    const normalized = raw ? normalizeTelegramUrl(raw) : '';
    if (raw && !normalized) {
      setErrorMsg('সঠিক টেলিগ্রাম চ্যানেল লিংক দিন (যেমন: https://t.me/channel বা @channel)।');
      return;
    }

    setSaving(true);
    try {
      const cleanImageUrl = (currentPoster?.imageUrl || DEFAULT_HERO_POSTER).slice(0, 1000);
      const cleanTitle = (
        currentPoster?.title || 'M.R.I WEB আধুনিক স্টুডিও ও লার্নিং ডেস্ক'
      ).slice(0, 120);

      await setDoc(doc(db, 'siteSettings', 'homepage'), {
        imageUrl: cleanImageUrl,
        title: cleanTitle,
        telegramUrl: normalized.slice(0, 300),
        updatedBy: adminUid,
        updatedAt: serverTimestamp(),
      });
      setSavedNotice(true);
      setTimeout(() => {
        setPanelOpen(false);
        setSavedNotice(false);
      }, 900);
    } catch (err) {
      setErrorMsg('লিংক সেভ করা যায়নি। আবার চেষ্টা করুন।');
      handleFirestoreError(err, OperationType.WRITE, 'siteSettings/homepage');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-40 flex flex-col items-end gap-2.5 pb-[env(safe-area-inset-bottom)]">
      {panelOpen && (
        <div className="w-[280px] sm:w-[310px] rounded-xl bg-white border border-black/15 shadow-xl p-3.5 text-xs text-[#141416]">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="font-semibold text-[#141416]">টেলিগ্রাম চ্যানেল</span>
            <button
              type="button"
              onClick={() => {
                setPanelOpen(false);
                setErrorMsg('');
              }}
              aria-label="বন্ধ করুন"
              className="p-1 text-[#52525B] hover:text-[#141416] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {isAdmin && adminUid ? (
            <form onSubmit={handleSaveTelegramLink} noValidate className="space-y-2.5">
              <p className="text-[11px] text-[#52525B] leading-relaxed">
                আপনার টেলিগ্রাম চ্যানেলের লিংক এখানে সেভ করলে বাটনটি সরাসরি কাজ করবে।
              </p>
              <input
                type="text"
                maxLength={300}
                value={draftUrl}
                onChange={(e) => setDraftUrl(e.target.value)}
                placeholder="https://t.me/your_channel বা @channel"
                className="w-full px-3 py-2 border border-black/15 rounded-lg text-xs font-mono bg-[#FAF9F6] focus:outline-none focus:border-[#0088CC]"
              />
              {errorMsg && <p className="text-[11px] text-red-700">{errorMsg}</p>}
              {savedNotice && (
                <p className="text-[11px] text-emerald-700 inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" />
                  সেভ হয়েছে!
                </p>
              )}
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2 px-3 rounded-lg bg-[#0088CC] text-white text-xs font-semibold hover:bg-[#0077B5] disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'সেভ হচ্ছে...' : 'লিংক সেভ করুন'}
              </button>
            </form>
          ) : (
            <p className="leading-relaxed text-[#52525B]">
              টেলিগ্রাম চ্যানেলের লিংক খুব শীঘ্রই যুক্ত করা হবে।
            </p>
          )}
        </div>
      )}

      <div className="flex items-center gap-1.5">
        {isAdmin && resolvedUrl && (
          <button
            type="button"
            onClick={() => setPanelOpen((prev) => !prev)}
            aria-label="টেলিগ্রাম চ্যানেলের লিংক পরিবর্তন করুন"
            title="টেলিগ্রাম লিংক সেটিংস"
            className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-white border border-black/15 text-[#141416] shadow-lg shadow-black/10 hover:bg-[#FAF9F6] active:scale-[0.98] transition-all cursor-pointer"
          >
            <Pencil className="w-4 h-4" />
          </button>
        )}

        {resolvedUrl ? (
          <a
            href={resolvedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2.5 px-3.5 sm:px-4 py-2.5 sm:py-3 rounded-xl bg-[#0088CC] text-white text-xs sm:text-sm font-semibold shadow-lg shadow-black/15 hover:bg-[#0077B5] active:scale-[0.98] transition-all whitespace-nowrap min-h-[44px]"
          >
            <TelegramIcon className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
            <span>টেলিগ্রাম চ্যানেল</span>
          </a>
        ) : (
          <button
            type="button"
            onClick={() => setPanelOpen((prev) => !prev)}
            className="inline-flex items-center gap-2.5 px-3.5 sm:px-4 py-2.5 sm:py-3 rounded-xl bg-[#0088CC] text-white text-xs sm:text-sm font-semibold shadow-lg shadow-black/15 hover:bg-[#0077B5] active:scale-[0.98] transition-all whitespace-nowrap min-h-[44px] cursor-pointer"
          >
            <TelegramIcon className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
            <span>টেলিগ্রাম চ্যানেল</span>
          </button>
        )}
      </div>
    </div>
  );
}
