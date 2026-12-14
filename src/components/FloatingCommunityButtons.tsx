import { useState } from 'react';
import { X } from 'lucide-react';

export const WHATSAPP_GROUP_URL =
  'https://chat.whatsapp.com/Fq06Eke5RCGL3exJUA8MyE?s=cl&p=a&iam=2';

// Add your Telegram Channel invite link here (e.g. 'https://t.me/your_channel')
export const TELEGRAM_CHANNEL_URL = '';

function WhatsAppIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12.03 2C6.51 2 2.04 6.47 2.04 11.99c0 1.76.46 3.48 1.33 5L2 22l5.15-1.35a9.95 9.95 0 0 0 4.88 1.27h.01c5.52 0 9.99-4.47 9.99-9.99C22.03 6.47 17.55 2 12.03 2Zm5.82 14.17c-.25.7-1.44 1.34-2 1.42-.51.08-1.16.11-1.88-.12-.44-.14-1-.33-1.72-.64-3.02-1.3-4.99-4.34-5.14-4.54-.15-.2-1.22-1.62-1.22-3.09 0-1.47.77-2.19 1.04-2.49.27-.3.59-.38.79-.38.2 0 .4 0 .57.01.18.01.43-.07.67.51.25.6.85 2.07.92 2.22.07.15.12.33.02.53-.1.2-.15.33-.3.5-.15.18-.32.39-.45.52-.15.15-.3.31-.13.61.18.3.78 1.29 1.68 2.09 1.15 1.03 2.13 1.35 2.43 1.5.3.15.48.13.66-.08.18-.2.75-.88.95-1.18.2-.3.4-.25.67-.15.27.1 1.74.82 2.04.97.3.15.5.23.57.35.07.13.07.73-.18 1.43Z" />
    </svg>
  );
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

export function FloatingCommunityButtons() {
  const [showTelegramNotice, setShowTelegramNotice] = useState(false);

  return (
    <div className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-40 flex flex-col items-end gap-2.5 pb-[env(safe-area-inset-bottom)]">
      {showTelegramNotice && (
        <div className="max-w-[260px] rounded-xl bg-white border border-black/15 shadow-lg p-3 text-xs text-[#141416] flex items-start gap-2">
          <p className="leading-relaxed flex-1">
            টেলিগ্রাম চ্যানেলের লিংক এখনো যুক্ত করা হয়নি। লিংক দিলে এখানে সরাসরি চ্যানেল চালু হয়ে যাবে।
          </p>
          <button
            type="button"
            onClick={() => setShowTelegramNotice(false)}
            aria-label="বার্তা বন্ধ করুন"
            className="p-1 text-[#52525B] hover:text-[#141416] cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {TELEGRAM_CHANNEL_URL ? (
        <a
          href={TELEGRAM_CHANNEL_URL}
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
          onClick={() => setShowTelegramNotice((prev) => !prev)}
          className="inline-flex items-center gap-2.5 px-3.5 sm:px-4 py-2.5 sm:py-3 rounded-xl bg-[#0088CC] text-white text-xs sm:text-sm font-semibold shadow-lg shadow-black/15 hover:bg-[#0077B5] active:scale-[0.98] transition-all whitespace-nowrap min-h-[44px] cursor-pointer"
        >
          <TelegramIcon className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
          <span>টেলিগ্রাম চ্যানেল</span>
        </button>
      )}

      <a
        href={WHATSAPP_GROUP_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-2.5 px-3.5 sm:px-4 py-2.5 sm:py-3 rounded-xl bg-[#16A34A] text-white text-xs sm:text-sm font-semibold shadow-lg shadow-black/15 hover:bg-[#15803D] active:scale-[0.98] transition-all whitespace-nowrap min-h-[44px]"
      >
        <WhatsAppIcon className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
        <span>হোয়াটসঅ্যাপ গ্রুপ</span>
      </a>
    </div>
  );
}
