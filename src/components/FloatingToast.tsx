import React, { useEffect, useRef } from 'react';

export type FloatingToastKind = 'success' | 'error' | 'warning' | 'info';

export interface FloatingToastProps {
  message: string | null;
  kind?: FloatingToastKind;
  durationMs?: number;
  onClose: () => void;
}

const stripLeadingToastEmoji = (msg: string): string => {
  return msg
    .replace(/^(?:✅|❌|⚠️|⚠|⏳|🔄|🆕|ℹ️|ℹ|🎉|📌)\s*/u, '')
    .trim();
};

export const detectToastKind = (message: string): FloatingToastKind => {
  const raw = (message || '').trim();
  const lower = raw.toLowerCase();

  if (
    raw.startsWith('❌') ||
    lower.includes('त्रुटि') ||
    lower.includes('असफल') ||
    lower.includes('failed') ||
    lower.includes('error') ||
    lower.includes('सीमा पूर्ण') ||
    lower.includes('limit reached') ||
    lower.includes('अनुमति नहीं') ||
    lower.includes('cannot ')
  ) {
    return 'error';
  }

  if (
    raw.startsWith('⚠') ||
    lower.includes('चेतावनी') ||
    lower.includes('कृपया') ||
    lower.includes('warning') ||
    lower.includes('local') && lower.includes('सुरक्षित') ||
    lower.includes('सिंक नहीं हो पाया') ||
    lower.includes('पूरी करें')
  ) {
    return 'warning';
  }

  if (
    raw.startsWith('⏳') ||
    raw.startsWith('🔄') ||
    raw.startsWith('🆕') ||
    raw.startsWith('ℹ') ||
    lower.includes('हो रहा है') ||
    lower.includes('किया जा रहा है') ||
    lower.includes('सिंक हो रहे') ||
    lower.includes('लोड हो रहा') ||
    lower.includes('syncing') ||
    lower.includes('loading')
  ) {
    return 'info';
  }

  return 'success';
};

const TOAST_STYLES: Record<
  FloatingToastKind,
  {
    border: string;
    iconBg: string;
    iconClass: string;
    barColor: string;
    labelHi: string;
    labelEn: string;
    titleColor: string;
  }
> = {
  success: {
    border: 'border-emerald-200 shadow-emerald-900/15',
    iconBg: 'bg-emerald-500 text-white',
    iconClass: 'fa-solid fa-check',
    barColor: 'bg-emerald-500',
    labelHi: 'सफल',
    labelEn: 'Success',
    titleColor: 'text-emerald-700',
  },
  error: {
    border: 'border-rose-200 shadow-rose-900/15',
    iconBg: 'bg-rose-500 text-white',
    iconClass: 'fa-solid fa-xmark',
    barColor: 'bg-rose-500',
    labelHi: 'त्रुटि',
    labelEn: 'Error',
    titleColor: 'text-rose-700',
  },
  warning: {
    border: 'border-amber-200 shadow-amber-900/15',
    iconBg: 'bg-amber-500 text-white',
    iconClass: 'fa-solid fa-exclamation',
    barColor: 'bg-amber-500',
    labelHi: 'सूचना',
    labelEn: 'Notice',
    titleColor: 'text-amber-700',
  },
  info: {
    border: 'border-indigo-200 shadow-indigo-900/15',
    iconBg: 'bg-[#0c2340] text-amber-300',
    iconClass: 'fa-solid fa-arrows-rotate fa-spin',
    barColor: 'bg-indigo-600',
    labelHi: 'प्रगति में',
    labelEn: 'Working',
    titleColor: 'text-indigo-700',
  },
};

export const emitFloatingToast = (
  message: string,
  kind?: FloatingToastKind,
  durationMs?: number
) => {
  if (typeof window === 'undefined' || !message) return;
  window.dispatchEvent(
    new CustomEvent('evs:toast', {
      detail: { message, kind, durationMs },
    })
  );
};

export const FloatingToast: React.FC<FloatingToastProps> = ({
  message,
  kind,
  durationMs,
  onClose,
}) => {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const resolvedKind: FloatingToastKind = kind || (message ? detectToastKind(message) : 'success');
  const effectiveDuration =
    durationMs ?? (resolvedKind === 'error' || resolvedKind === 'warning' ? 5000 : resolvedKind === 'info' ? 6500 : 3800);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => {
      onCloseRef.current();
    }, effectiveDuration);
    return () => window.clearTimeout(timer);
  }, [message, effectiveDuration]);

  if (!message) return null;

  const style = TOAST_STYLES[resolvedKind];
  const displayMessage = stripLeadingToastEmoji(message);

  return (
    <div
      key={`${resolvedKind}:${message}`}
      role={resolvedKind === 'error' ? 'alert' : 'status'}
      aria-live={resolvedKind === 'error' ? 'assertive' : 'polite'}
      className={`no-print fixed top-4 left-1/2 z-[200] w-[calc(100vw-24px)] max-w-md bg-white/98 backdrop-blur-md rounded-2xl border-2 shadow-2xl overflow-hidden animate-toast-slide-down ${style.border}`}
    >
      <div className="px-3.5 py-3 flex items-start gap-3">
        <span
          className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-black shrink-0 shadow-sm mt-0.5 ${style.iconBg}`}
        >
          <i className={style.iconClass} aria-hidden="true"></i>
        </span>

        <div className="flex-1 min-w-0">
          <div className={`text-[11px] font-extrabold uppercase tracking-wide leading-none mb-1 ${style.titleColor}`}>
            {style.labelHi}
          </div>
          <p className="text-[13px] sm:text-sm font-bold text-slate-900 leading-snug break-words">
            {displayMessage}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="बंद करें"
          className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 flex items-center justify-center cursor-pointer transition-colors shrink-0"
        >
          <i className="fa-solid fa-xmark text-xs" aria-hidden="true"></i>
        </button>
      </div>

      {/* Auto-close progress bar */}
      <div className="h-1 w-full bg-slate-100 overflow-hidden">
        <div
          className={`h-full w-full ${style.barColor} ${
            resolvedKind === 'info' ? 'animate-pulse' : 'animate-toast-progress'
          }`}
          style={
            resolvedKind === 'info'
              ? undefined
              : { animationDuration: `${effectiveDuration}ms` }
          }
        />
      </div>
    </div>
  );
};

export default FloatingToast;
