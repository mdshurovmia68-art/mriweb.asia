import { useEffect, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ShieldCheck, X } from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import { ADMIN_EMAIL } from '../types';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function AuthModal({ isOpen, onClose }: AuthModalProps) {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setErrorMsg('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      await signInWithPopup(auth, googleProvider);
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google লগইন ব্যর্থ হয়েছে।';
      if (message.includes('popup-closed-by-user')) {
        setErrorMsg('লগইন পপ-আপটি বন্ধ করা হয়েছে। আবার চেষ্টা করুন।');
      } else {
        setErrorMsg('জিমেইল দিয়ে লগইন করতে সমস্যা হয়েছে: ' + message);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md bg-white border border-black/10 rounded-xl p-6 sm:p-8 relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="বন্ধ করুন"
          className="absolute top-5 right-5 p-2 text-[#52525B] hover:text-[#141416] rounded-lg hover:bg-black/5 transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="mb-6 flex items-center gap-3.5">
          <img
            src="/logo.png"
            alt="M.R.I Exparte Logo"
            className="w-12 h-12 rounded-xl object-contain shrink-0"
          />
          <div>
            <p className="text-xs font-medium text-[#52525B] mb-0.5">সদস্য ও এডমিন অ্যাক্সেস</p>
            <h2 id="auth-modal-title" className="text-xl sm:text-2xl font-semibold text-[#141416]">
              জিমেইল দিয়ে লগইন করুন
            </h2>
          </div>
        </div>

        {errorMsg && (
          <div className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 leading-relaxed">
            {errorMsg}
          </div>
        )}

        <div className="space-y-5">
          <p className="text-sm text-[#52525B] leading-relaxed">
            আপনার জিমেইল (Google) একাউন্ট দিয়ে এক ক্লিকেই নিরাপদভাবে লগইন করুন। এডমিন ইমেইল (
            <span className="font-mono text-xs text-[#141416]">{ADMIN_EMAIL}</span>) দিয়ে
            লগইন করলে সরাসরি এডমিন প্যানেল আনলক হবে।
          </p>

          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleSignIn}
            className="w-full flex items-center justify-center gap-3 py-3 px-4 bg-[#141416] text-white text-sm font-medium rounded-lg hover:bg-black/85 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" />
            {loading ? 'লগইন হচ্ছে...' : 'জিমেইল (Google) দিয়ে লগইন করুন'}
          </button>
        </div>
      </div>
    </div>
  );
}
