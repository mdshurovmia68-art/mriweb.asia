import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 right-4 sm:right-auto z-50 flex items-center gap-2 rounded-lg bg-[#141416] px-3.5 py-2.5 text-xs font-medium text-white shadow-lg border border-white/10"
    >
      <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
      <span>অফলাইন মোড — ক্যাশ করা অ্যাপ ডেটা ব্যবহার হচ্ছে</span>
    </div>
  );
};
