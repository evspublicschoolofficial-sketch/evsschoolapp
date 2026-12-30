import React, { useState } from 'react';

interface DemoSandboxBarProps {
  currentLang: 'en' | 'hi';
  onStartRealTrial: () => void;
}

const DEMO_LOCAL_KEYS = [
  'evs_custom_students',
  'evs_custom_fee_records',
  'evs_custom_homework',
  'evs_custom_behavior',
  'evs_custom_users',
  'evs_custom_notices',
  'school_certificates_cache_v1_DEMO',
  'school_staff_handover_cache_v1_DEMO',
];

export const DemoSandboxBar: React.FC<DemoSandboxBarProps> = ({
  currentLang,
  onStartRealTrial,
}) => {
  const isEn = currentLang === 'en';
  const [confirming, setConfirming] = useState(false);

  const handleResetDemo = () => {
    try {
      for (const k of DEMO_LOCAL_KEYS) localStorage.removeItem(k);
    } catch {}
    window.location.reload();
  };

  return (
    <div className="no-print bg-gradient-to-r from-[#0c2340] via-[#10316b] to-indigo-900 text-white px-3 sm:px-5 py-2 border-b-2 border-amber-400 flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs">
      <div className="flex items-center gap-2 font-bold min-w-0">
        <span className="px-2 py-0.5 rounded bg-amber-400 text-[#0c2340] font-black text-[10px] shrink-0">
          DEMO • SUPER
        </span>
        <span className="truncate">
          {isEn
            ? 'Safe Demo Mode — changes stay in your phone/browser only (0 KB DB used).'
            : 'सेफ़ डेमो मोड — आपके बदलाव सिर्फ़ इसी फ़ोन में रहेंगे, डेटाबेस सुरक्षित (0 KB)!'}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {confirming ? (
          <>
            <button
              type="button"
              onClick={handleResetDemo}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-extrabold cursor-pointer"
            >
              {isEn ? 'Yes, Reset' : 'हाँ, रीसेट करें'}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold cursor-pointer"
            >
              {isEn ? 'Cancel' : 'नहीं'}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold cursor-pointer flex items-center gap-1"
          >
            <i className="fa-solid fa-rotate-left text-[10px]"></i>
            <span>{isEn ? 'Reset Demo' : 'डेमो रीसेट'}</span>
          </button>
        )}
        <button
          type="button"
          onClick={onStartRealTrial}
          className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#0c2340] font-extrabold cursor-pointer"
        >
          {isEn ? 'Start 14-Day Real Trial' : '14 दिन का असली ट्रायल'}
        </button>
      </div>
    </div>
  );
};
