import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'অপ্রত্যাশিত ত্রুটি ঘটেছে।',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Application ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAF9F6] text-[#141416] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-black/10 rounded-xl p-8">
            <div className="flex items-center gap-3 text-red-700 mb-4">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h2 className="text-xl font-semibold">সিস্টেমে একটি ত্রুটি হয়েছে</h2>
            </div>
            <p className="text-sm text-[#52525B] leading-relaxed mb-6">
              ডেটাবেস বা নেটওয়ার্ক সংযোগে সাময়িক সমস্যা হয়েছে। নিচের বাটনে ক্লিক করে পেজটি রিলোড করুন।
            </p>
            <div className="bg-[#F3F1EC] border border-black/5 rounded-lg p-3 mb-6 text-xs font-mono text-[#52525B] break-all max-h-32 overflow-auto">
              {this.state.message}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#141416] text-white text-sm font-medium rounded-lg hover:bg-black/85 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              আবার চেষ্টা করুন
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
