import React, { useState } from 'react';
import { Download, MoreVertical, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'footer';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'header' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  // Hide install triggers when already running inside installed standalone app
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuideModal(true);
  };

  // In the compact top header, only show when Chrome/Android install prompt is ready OR on iOS Safari
  if (variant === 'header' && !isInstallable && !isIOS) {
    return null;
  }

  return (
    <>
      {variant === 'header' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-black/15 bg-white text-xs font-medium text-[#141416] hover:bg-black/5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          title="M.R.I Exparte অ্যাপ ইনস্টল করুন"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden xs:inline sm:inline">অ্যাপ ইনস্টল</span>
          <span className="xs:hidden sm:hidden">অ্যাপ</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="inline-flex items-center gap-1.5 hover:text-[#141416] cursor-pointer"
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span>অ্যাপ ইনস্টল করুন</span>
        </button>
      )}

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
        >
          <div className="w-full max-w-sm rounded-xl bg-white border border-black/10 p-6 relative">
            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              aria-label="বন্ধ করুন"
              className="absolute top-4 right-4 p-2 text-[#52525B] hover:text-[#141416] rounded-lg hover:bg-black/5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3 mb-3">
              <img
                src="/logo.png"
                alt="M.R.I Exparte Logo"
                className="w-11 h-11 rounded-xl object-contain shrink-0"
              />
              <div>
                <p className="text-[11px] font-medium text-[#52525B]">হোম স্ক্রিন অ্যাপ</p>
                <h3 id="pwa-guide-title" className="text-lg font-semibold text-[#141416]">
                  M.R.I Exparte ইনস্টল
                </h3>
              </div>
            </div>

            {isIOS ? (
              <div className="space-y-3 text-sm text-[#52525B] leading-relaxed">
                <p>iPhone বা iPad-এ সরাসরি অ্যাপ হিসেবে ব্যবহার করতে:</p>
                <ol className="space-y-2 list-decimal list-inside text-xs sm:text-sm text-[#141416]">
                  <li className="flex items-start gap-2">
                    <Share className="w-4 h-4 mt-0.5 shrink-0 text-[#1D4ED8]" />
                    <span>
                      Safari ব্রাউজারের নিচের/উপরের <strong>Share</strong> বাটনে ট্যাপ করুন।
                    </span>
                  </li>
                  <li>
                    নিচে স্ক্রল করে <strong>Add to Home Screen</strong> নির্বাচন করে{' '}
                    <strong>Add</strong> চাপুন।
                  </li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3 text-sm text-[#52525B] leading-relaxed">
                <p>Android Google Chrome-এ অ্যাপটি ইনস্টল করতে:</p>
                <ol className="space-y-2 text-xs sm:text-sm text-[#141416]">
                  <li className="flex items-start gap-2">
                    <MoreVertical className="w-4 h-4 mt-0.5 shrink-0 text-[#141416]" />
                    <span>
                      ব্রাউজারের উপরের ডানদিকে <strong>⋮ (থ্রি-ডট মেনু)</strong>-তে ট্যাপ করুন।
                    </span>
                  </li>
                  <li className="pl-6">
                    তারপর <strong>Add to Home screen</strong> অথবা <strong>Install app</strong>{' '}
                    নির্বাচন করুন।
                  </li>
                </ol>
                <p className="text-xs text-[#52525B] bg-[#FAF9F6] border border-black/10 rounded-lg p-3">
                  ইনস্টল হলে অ্যাড্রেস বার ছাড়াই সম্পূর্ণ অ্যাপ মোডে দ্রুত ওপেন হবে।
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="mt-5 w-full rounded-lg bg-[#141416] py-2.5 text-xs font-medium text-white hover:bg-black/85 cursor-pointer"
            >
              বুঝেছি
            </button>
          </div>
        </div>
      )}
    </>
  );
};
