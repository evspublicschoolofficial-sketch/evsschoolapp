import React from 'react';

interface ModuleSkeletonProps {
  label?: string;
  rows?: number;
}

export const ModuleSkeleton: React.FC<ModuleSkeletonProps> = ({ label, rows = 5 }) => {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label || 'Loading'}
      className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/90 shadow-xs space-y-5 animate-fadeIn"
    >
      {/* Header row skeleton */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2 min-w-[180px] flex-1">
          <div className="h-5 w-48 max-w-[75%] rounded-lg erp-skeleton" />
          <div className="h-3.5 w-72 max-w-[90%] rounded-md erp-skeleton" />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="h-9 w-24 rounded-xl erp-skeleton" />
          <div className="h-9 w-28 rounded-xl erp-skeleton" />
        </div>
      </div>

      {/* Stat summary row skeleton */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="rounded-2xl border border-slate-100 bg-slate-50/70 p-3.5 space-y-2"
          >
            <div className="h-3 w-16 rounded erp-skeleton" />
            <div className="h-6 w-20 rounded-md erp-skeleton" />
          </div>
        ))}
      </div>

      {/* Table / List rows skeleton */}
      <div className="rounded-2xl border border-slate-100 divide-y divide-slate-100 overflow-hidden">
        {Array.from({ length: rows }).map((_, idx) => (
          <div key={idx} className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-9 h-9 rounded-xl erp-skeleton shrink-0" />
              <div className="space-y-1.5 flex-1 min-w-0">
                <div className="h-3.5 w-40 max-w-[70%] rounded erp-skeleton" />
                <div className="h-3 w-56 max-w-[85%] rounded erp-skeleton" />
              </div>
            </div>
            <div className="h-7 w-16 rounded-lg erp-skeleton shrink-0" />
          </div>
        ))}
      </div>

      {label && <span className="sr-only">{label}</span>}
    </div>
  );
};

export default ModuleSkeleton;
