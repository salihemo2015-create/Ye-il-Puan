import React from 'react';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';

export const LoadingSkeleton: React.FC<{ rows?: number }> = ({ rows = 3 }) => (
  <div className="space-y-4 animate-pulse" aria-label="Yükleniyor">
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-28 rounded-2xl bg-white border border-[#DCE7DE] p-5">
          <div className="h-3 w-24 bg-[#DCE7DE] rounded mb-3" />
          <div className="h-7 w-32 bg-[#E8F5EC] rounded" />
        </div>
      ))}
    </div>
    <div className="h-64 rounded-2xl bg-white border border-[#DCE7DE]" />
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="bg-white border border-[#DCE7DE] rounded-2xl p-8 text-center flex flex-col items-center justify-center">
    <div className="w-12 h-12 rounded-2xl bg-[#E8F5EC] text-[#178653] flex items-center justify-center mb-3">
      <Inbox className="w-6 h-6" />
    </div>
    <h3 className="text-base font-semibold text-[#19372A] mb-1">{title}</h3>
    <p className="text-sm text-[#718277] max-w-md mb-4">{description}</p>
    {action}
  </div>
);

export const ErrorBanner: React.FC<{
  message: string;
  onRetry?: () => void;
}> = ({ message, onRetry }) => (
  <div
    role="alert"
    className="bg-[#D95757]/10 border border-[#D95757]/30 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
  >
    <div className="flex items-start gap-3">
      <AlertTriangle className="w-5 h-5 text-[#D95757] shrink-0 mt-0.5" />
      <p className="text-sm text-[#19372A] font-medium">{message}</p>
    </div>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#DCE7DE] text-xs font-semibold text-[#19372A] hover:bg-[#F5F8F5] shrink-0 whitespace-nowrap"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        Tekrar Dene
      </button>
    )}
  </div>
);
