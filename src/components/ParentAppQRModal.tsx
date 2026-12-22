import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { buildWhatsappUrl } from '../utils/whatsappReminders';
import { getParentGreeting, getSchoolConfig, getScopedStorageKey, isCleanTemplateMode } from '../config/schoolConfig';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { useLanguage } from '../contexts/LanguageContext';

interface ParentAppQRModalProps {
  isOpen: boolean;
  onClose: () => void;
  schoolName?: string;
  schoolAddress?: string;
}

const getAppQrStorageKey = () => {
  const cfg = getSchoolConfig();
  return cfg.schoolCode === 'EVS' ? 'evs_parent_app_qr_url_v2' : getScopedStorageKey('parent_app_qr_url_v2', cfg);
};
const OFFICIAL_PARENT_APP_URL = 'https://evsschoolapp.vercel.app';

const getDefaultAppOrigin = (): string => {
  const cfg = getSchoolConfig();
  if (typeof window === 'undefined') return isCleanTemplateMode(cfg) ? '' : OFFICIAL_PARENT_APP_URL;
  try {
    const saved = localStorage.getItem(getAppQrStorageKey());
    if (saved && /^https?:\/\//i.test(saved.trim())) {
      return saved.trim().replace(/\/+$/, '');
    }
  } catch {}
  if (isCleanTemplateMode(cfg) && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return OFFICIAL_PARENT_APP_URL;
};

export const ParentAppQRModal: React.FC<ParentAppQRModalProps> = ({
  isOpen,
  onClose,
  schoolName,
  schoolAddress,
}) => {
  const schoolCfg = useSchoolConfig();
  const { bi, isEn } = useLanguage();
  const effectiveSchoolName = schoolName || schoolCfg.schoolName;
  const effectiveSchoolAddress = schoolAddress || schoolCfg.schoolAddress;
  const [appUrl, setAppUrl] = useState<string>(getDefaultAppOrigin);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [editingUrl, setEditingUrl] = useState<boolean>(false);

  const effectiveUrl = useMemo(() => {
    const trimmed = appUrl.trim().replace(/\/+$/, '');
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (typeof window !== 'undefined' && isCleanTemplateMode(schoolCfg)) {
      return window.location.origin.replace(/\/+$/, '');
    }
    return OFFICIAL_PARENT_APP_URL;
  }, [appUrl, schoolCfg]);

  const isDevPreviewUrl = /ais-dev-/i.test(effectiveUrl) || /localhost/i.test(effectiveUrl);

  useEffect(() => {
    if (!isOpen || !effectiveUrl) return;
    let cancelled = false;
    QRCode.toDataURL(effectiveUrl, {
      width: 800,
      margin: 2,
      color: {
        dark: '#000000',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'H',
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch((err) => {
        console.error('Failed to generate Parent App QR:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, effectiveUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const cleanupPrint = () => {
      document.body.classList.remove('printing-parent-qr-card');
    };
    window.addEventListener('afterprint', cleanupPrint);
    return () => {
      window.removeEventListener('afterprint', cleanupPrint);
      cleanupPrint();
    };
  }, [isOpen]);

  const whatsappShareUrl = useMemo(() => {
    const msg =
      `*${effectiveSchoolName} — Official Parent Mobile App*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `*${getParentGreeting(schoolCfg)},*\n\n` +
      `You can now check daily attendance, homework, school notices, live van tracking, and fee receipts directly on your phone using the official *${schoolCfg.schoolDisplayName} App*.\n\n` +
      `🔗 *Open & Install School App:*\n${effectiveUrl}\n\n` +
      `📲 *How to Install (2 Easy Steps):*\n` +
      `1. Open the link above in *Chrome* (Android) or *Safari* (iPhone).\n` +
      `2. Tap *"Install School App"* (or *Share → Add to Home Screen* on iPhone).\n\n` +
      `_(स्कूल ऐप इंस्टॉल करने के लिए ऊपर दिए लिंक को खोलें और "Install School App" पर टैप करें।)_\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `_Warm Regards,_\n` +
      `*Administration Office — ${effectiveSchoolName}*`;
    return buildWhatsappUrl('', msg);
  }, [effectiveSchoolName, schoolCfg.schoolDisplayName, effectiveUrl]);

  if (!isOpen) return null;

  const fallbackDefaultUrl =
    isCleanTemplateMode(schoolCfg) && typeof window !== 'undefined'
      ? window.location.origin.replace(/\/+$/, '')
      : OFFICIAL_PARENT_APP_URL;

  const handleSaveCustomUrl = (nextVal: string) => {
    setAppUrl(nextVal);
    try {
      const storageKey = getAppQrStorageKey();
      const cleaned = nextVal.trim().replace(/\/+$/, '');
      if (cleaned && cleaned !== fallbackDefaultUrl && /^https?:\/\//i.test(cleaned)) {
        localStorage.setItem(storageKey, cleaned);
      } else if (!cleaned || cleaned === fallbackDefaultUrl) {
        localStorage.removeItem(storageKey);
      }
    } catch {}
  };

  const handleResetUrl = () => {
    setAppUrl(fallbackDefaultUrl);
    setEditingUrl(false);
    try {
      localStorage.removeItem(getAppQrStorageKey());
    } catch {}
  };

  const handlePrint = () => {
    document.body.classList.add('printing-parent-qr-card');
    window.print();
    setTimeout(() => {
      document.body.classList.remove('printing-parent-qr-card');
    }, 1500);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard?.writeText(effectiveUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-start justify-center bg-slate-950/75 p-3 sm:p-5 backdrop-blur-sm overflow-y-auto animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl shadow-2xl border-2 border-[#0c2340] max-w-2xl w-full my-auto max-h-[94vh] flex flex-col overflow-hidden animate-scaleUp"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Top Toolbar (Hidden when Printing) */}
        <div className="bg-gradient-to-r from-[#0c2340] via-[#10316b] to-[#0c2340] text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center font-black text-lg shadow-sm shrink-0">
              <i className="fa-solid fa-qrcode"></i>
            </div>
            <div className="min-w-0">
              <h3 className="font-black text-sm sm:text-base text-amber-300 truncate">
                {bi('Parent App QR Code & Printable Notice Card', 'पेरेंट ऐप QR कोड व प्रिंटेबल नोटिस कार्ड')}
              </h3>
              <p className="text-[11px] text-slate-200 truncate">
                {bi(
                  'Printable QR poster for notice boards, fee desks & PTM meetings',
                  'नोटिस बोर्ड, फीस रसीद डेस्क और PTM मीटिंग के लिए प्रिंटेबल QR पोस्टर'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-rose-600 text-white flex items-center justify-center transition cursor-pointer shrink-0"
            title={bi('Close', 'बंद करें')}
          >
            <i className="fa-solid fa-xmark text-base"></i>
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 bg-slate-100/80 flex-1">
          {/* Optional URL Verify / Edit Controls (No Print) */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5 shadow-2xs no-print">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-700 flex items-center gap-2 min-w-0">
                <i className="fa-solid fa-link text-indigo-600 shrink-0"></i>
                <span className="truncate">
                  QR Destination URL:{' '}
                  <code className="bg-slate-100 text-slate-900 px-1.5 py-0.5 rounded font-mono text-[11px]">
                    {effectiveUrl}
                  </code>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditingUrl((v) => !v)}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold cursor-pointer transition shrink-0"
              >
                {editingUrl ? 'Hide URL Editor' : 'Change / Verify URL'}
              </button>
            </div>

            {isDevPreviewUrl && (
              <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-[11px] text-amber-950 flex items-start gap-2">
                <i className="fa-solid fa-triangle-exclamation text-amber-600 mt-0.5 shrink-0"></i>
                <span>
                  Note: You are currently on a preview/local link. Before printing permanent Notice Board posters, click{' '}
                  <strong>&quot;Change / Verify URL&quot;</strong> above and paste your public Shared App URL if different.
                </span>
              </div>
            )}

            {editingUrl && (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                <input
                  type="url"
                  value={appUrl}
                  onChange={(e) => handleSaveCustomUrl(e.target.value)}
                  placeholder={OFFICIAL_PARENT_APP_URL}
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-300 focus:border-indigo-600 text-xs font-mono outline-none"
                />
                <button
                  type="button"
                  onClick={handleResetUrl}
                  className="px-3 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold cursor-pointer shrink-0"
                >
                  Reset to Default
                </button>
              </div>
            )}
          </div>

          {/* ===================================================================== */}
          {/* PRINTABLE SINGLE-PAGE A4/LETTER QR NOTICE CARD                        */}
          {/* ===================================================================== */}
          <div
            id="printable-parent-app-qr-card"
            className="bg-white rounded-3xl border-4 border-[#0c2340] shadow-lg overflow-hidden mx-auto max-w-xl"
          >
            {/* Card School Header */}
            <div className="bg-[#0c2340] text-white px-6 py-5 text-center border-b-4 border-amber-400 qr-print-header">
              <div className="inline-flex items-center justify-center gap-2 px-3 py-1 rounded-full bg-amber-400 text-[#0c2340] text-[10px] font-black uppercase tracking-widest mb-2">
                <i className="fa-solid fa-mobile-screen-button"></i>
                <span>{bi('Official Parent Mobile App', 'आधिकारिक अभिभावक मोबाइल ऐप')}</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-black tracking-wide text-white">
                {schoolName}
              </h1>
              <p className="text-xs text-amber-200 font-semibold mt-0.5">{schoolAddress}</p>
            </div>

            {/* Card Body */}
            <div className="px-6 py-6 sm:px-8 sm:py-7 text-center space-y-5 bg-white qr-print-body">
              {/* Main Headline */}
              <div className="space-y-1 qr-print-headline">
                <h2 className="text-lg sm:text-xl font-black text-[#0c2340] leading-tight">
                  {bi('Scan to Open & Install School App', 'स्कूल ऐप खोलने और इंस्टॉल करने के लिए स्कैन करें')}
                </h2>
              </div>

              {/* High-Contrast QR Frame */}
              <div className="inline-flex flex-col items-center justify-center p-4 bg-white rounded-3xl border-4 border-[#0c2340] shadow-sm qr-print-frame">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={bi('Scan to Open & Install School App QR Code', 'स्कूल ऐप इंस्टॉल करने हेतु QR कोड')}
                    className="w-56 h-56 sm:w-64 sm:h-64 object-contain"
                  />
                ) : (
                  <div className="w-56 h-56 sm:w-64 sm:h-64 flex items-center justify-center text-slate-400 text-xs font-bold">
                    {bi('Generating High-Contrast QR...', 'हाई-कॉन्ट्रास्ट QR बन रहा है...')}
                  </div>
                )}
              </div>

              {/* 2-Step Instructions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left qr-print-steps">
                <div className="p-3.5 rounded-2xl bg-slate-50 border-2 border-slate-200 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[#0c2340] text-amber-300 font-black text-xs flex items-center justify-center shrink-0">
                      1
                    </span>
                    <span className="font-black text-xs sm:text-sm text-slate-900">
                      {bi('Scan QR Code', 'QR कोड स्कैन करें')}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-slate-800 leading-snug">
                    {bi(
                      'Scan QR code with your phone camera or Google Lens.',
                      'फ़ोन के कैमरे या Google Lens से ऊपर दिया QR कोड स्कैन करें।'
                    )}
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl bg-amber-50/70 border-2 border-amber-300 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-emerald-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                      2
                    </span>
                    <span className="font-black text-xs sm:text-sm text-slate-900">
                      {bi('Install App', 'ऐप इंस्टॉल करें')}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-slate-800 leading-snug">
                    {isEn ? (
                      <>
                        Tap <strong>&quot;Install School App&quot;</strong> (or on iPhone: <strong>Share → Add to Home Screen</strong>).
                      </>
                    ) : (
                      <>
                        <strong>&quot;Install School App&quot;</strong> दबाएँ (iPhone में Share → Add to Home Screen चुनें)।
                      </>
                    )}
                  </p>
                </div>
              </div>

              {/* Portal Benefits & Link Strip */}
              <div className="pt-3 border-t-2 border-dashed border-slate-300 space-y-1.5 qr-print-footer">
                <div className="text-[11px] font-bold text-slate-700">
                  {bi(
                    'Attendance • Homework • Fee Receipts • Report Cards • Live Van GPS',
                    'हाज़िरी • होमवर्क • फीस रसीद • रिपोर्ट कार्ड • लाइव वैन GPS'
                  )}
                </div>
                <div className="text-[11px] font-mono font-bold text-[#0c2340] break-all bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200 inline-block qr-print-url">
                  {effectiveUrl}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Action Bar (Hidden when Printing) */}
        <div className="p-4 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0 no-print">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-2.5 rounded-xl bg-[#0c2340] hover:bg-slate-900 text-amber-300 font-black text-xs sm:text-sm flex items-center gap-2 shadow-md cursor-pointer transition active:scale-95"
            >
              <i className="fa-solid fa-print"></i>
              <span>{bi('Print QR Card', 'QR कार्ड प्रिंट करें')}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyLink}
              className="px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 border border-slate-300 font-bold text-xs sm:text-sm flex items-center gap-1.5 cursor-pointer transition"
            >
              <i className={`fa-solid ${copied ? 'fa-check text-emerald-600' : 'fa-copy text-slate-600'}`}></i>
              <span>{copied ? bi('Copied!', 'कॉपी हो गया!') : bi('Copy Link', 'लिंक कॉपी करें')}</span>
            </button>

            <a
              href={whatsappShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs sm:text-sm flex items-center gap-1.5 shadow-sm transition"
            >
              <i className="fa-brands fa-whatsapp text-base"></i>
              <span>{bi('Share on WhatsApp', 'WhatsApp पर शेयर करें')}</span>
            </a>

            {qrDataUrl && (
              <a
                href={qrDataUrl}
                download={`${schoolCfg.schoolCode || 'School'}-App-QR.png`}
                className="px-3 py-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-xs flex items-center gap-1.5 transition"
                title={bi('Download QR image PNG', 'QR इमेज डाउनलोड करें')}
              >
                <i className="fa-solid fa-download"></i>
                <span className="hidden sm:inline">{bi('Save PNG', 'PNG सेव करें')}</span>
              </a>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs cursor-pointer transition ml-auto"
          >
            {bi('Close', 'बंद करें')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ParentAppQRModal;
