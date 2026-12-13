import React, { useState, useEffect } from 'react';
import { useSchoolConfig } from '../hooks/useSchoolConfig';

interface InstallAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  canPromptInstall?: boolean;
  onTriggerNativeInstall?: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  isStandalone?: boolean;
  isIOS?: boolean;
  isInAppBrowser?: boolean;
}

export const InstallAppModal: React.FC<InstallAppModalProps> = ({
  isOpen,
  onClose,
  canPromptInstall = false,
  onTriggerNativeInstall,
  isStandalone: propStandalone,
  isIOS: propIOS,
  isInAppBrowser: propInApp,
}) => {
  const schoolCfg = useSchoolConfig();
  const [fallbackIOS, setFallbackIOS] = useState(false);
  const [fallbackInApp, setFallbackInApp] = useState(false);
  const [fallbackStandalone, setFallbackStandalone] = useState(false);
  const [copied, setCopied] = useState(false);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const ua = window.navigator.userAgent.toLowerCase();
    const isIOSDevice = /iphone|ipad|ipod/.test(ua);
    setFallbackIOS(isIOSDevice);

    const inApp =
      /wv|fbav|fban|instagram|whatsapp|telegram|line|snapchat/.test(ua) ||
      (isIOSDevice && !/safari/.test(ua));
    setFallbackInApp(inApp);

    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setFallbackStandalone(standalone);
  }, []);

  const isIOS = propIOS ?? fallbackIOS;
  const isInAppBrowser = propInApp ?? fallbackInApp;
  const isStandalone = propStandalone ?? fallbackStandalone;

  const handleCopyLink = () => {
    try {
      const url = window.location.origin || window.location.href;
      navigator.clipboard?.writeText(url).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 3000);
      });
    } catch {
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    }
  };

  const handleNativeInstall = async () => {
    if (!onTriggerNativeInstall || installing) return;
    setInstalling(true);
    try {
      const res = await onTriggerNativeInstall();
      if (res === 'accepted') {
        onClose();
      }
    } finally {
      setInstalling(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-start justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-sm overflow-y-auto animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl shadow-2xl max-w-lg w-full my-auto max-h-[92vh] flex flex-col overflow-hidden border-2 border-amber-400 animate-scaleUp"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0c2340] via-[#10316b] to-[#0c2340] text-white p-5 relative shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-400 text-[#0c2340] flex items-center justify-center font-black text-2xl shadow-md shrink-0">
              <i className="fa-solid fa-mobile-screen-button text-slate-950"></i>
            </div>
            <div className="pr-8">
              <span className="text-[11px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/40">
                Android &amp; iPhone • Install Guide
              </span>
              <h3 className="text-base sm:text-xl font-black text-white mt-1 leading-snug">
                Install School App / स्कूल ऐप इंस्टॉल करें
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="absolute top-4 right-4 w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition cursor-pointer"
            title="Close / बंद करें"
          >
            <i className="fa-solid fa-xmark text-lg"></i>
          </button>
        </div>

        {/* Content Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-4 text-slate-800 text-sm">
          {isStandalone ? (
            <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-center space-y-2">
              <div className="w-12 h-12 rounded-full bg-emerald-500 text-white flex items-center justify-center text-xl mx-auto shadow-md">
                <i className="fa-solid fa-circle-check"></i>
              </div>
              <h4 className="font-black text-base">
                App Installed! / ऐप पहले से इंस्टॉल है
              </h4>
              <p className="text-xs text-emerald-800">
                You can open {schoolCfg.schoolDisplayName} Portal directly from your phone&apos;s home screen.
                <br />
                यह ऐप आपकी होम स्क्रीन पर पहले से मौजूद है।
              </p>
            </div>
          ) : (
            <>
              {/* One-tap Native Install Button if browser prompt is ready */}
              {canPromptInstall && onTriggerNativeInstall && (
                <div className="p-3.5 rounded-2xl bg-emerald-50 border-2 border-emerald-300 space-y-2.5">
                  <div className="text-xs font-extrabold text-emerald-950">
                    One-Tap Direct Install Available / 1-टैप में सीधा इंस्टॉल उपलब्ध है:
                  </div>
                  <button
                    type="button"
                    onClick={handleNativeInstall}
                    disabled={installing}
                    className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm flex items-center justify-center gap-2 shadow-md cursor-pointer transition active:scale-98 disabled:opacity-60"
                  >
                    <i className={`fa-solid ${installing ? 'fa-spinner fa-spin' : 'fa-download'}`}></i>
                    <span>
                      {installing ? 'Installing...' : 'Install School App Now / अभी इंस्टॉल करें'}
                    </span>
                  </button>
                </div>
              )}

              {/* In-App Browser Warning (WhatsApp / Instagram / FB) */}
              {isInAppBrowser && (
                <div className="p-3.5 bg-amber-50 border-2 border-amber-400 rounded-2xl text-xs space-y-2">
                  <div className="flex items-start gap-2 text-amber-950 font-black">
                    <i className="fa-solid fa-triangle-exclamation text-amber-600 text-base mt-0.5 shrink-0"></i>
                    <div>
                      <span className="block text-amber-950 font-extrabold">
                        Opened inside WhatsApp / Social App Browser
                      </span>
                      <span className="text-[11px] font-medium text-amber-900 block mt-0.5 leading-relaxed">
                        In-app browsers block app installation. Tap the top-right menu (⋮) and choose{' '}
                        <strong>&quot;Open in Chrome&quot;</strong> (Android) or{' '}
                        <strong>&quot;Open in Safari&quot;</strong> (iPhone), or copy the link below:
                      </span>
                      <span className="text-[11px] font-medium text-amber-800 block mt-1 leading-relaxed">
                        WhatsApp ब्राउज़र में इंस्टॉल बटन काम नहीं करता। कृपया ऊपर (⋮) दबाकर{' '}
                        <strong>Chrome / Safari</strong> में खोलें या नीचे से लिंक कॉपी करें।
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleCopyLink}
                      className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs flex items-center gap-1.5 shadow-xs cursor-pointer transition"
                    >
                      <i className={`fa-solid ${copied ? 'fa-check text-emerald-950' : 'fa-copy'}`}></i>
                      <span>{copied ? 'Link Copied! / कॉपी हो गया!' : 'Copy App Link / लिंक कॉपी करें'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Primary Guide for Android (Chrome) — shown first when not iOS */}
              {!isIOS && (
                <div className="space-y-2.5">
                  <h4 className="font-black text-slate-900 text-sm flex items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center text-xs font-black shrink-0">
                      <i className="fa-brands fa-android"></i>
                    </span>
                    <span>Android (Chrome) — 2 Easy Steps / 2 आसान चरण</span>
                  </h4>

                  <div className="flex items-start gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-200">
                    <div className="w-6 h-6 rounded-full bg-[#0c2340] text-amber-300 font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                      1
                    </div>
                    <div className="space-y-0.5">
                      <div className="font-extrabold text-slate-900 text-xs sm:text-sm">
                        Tap the Three-Dot Menu (⋮) in Chrome
                      </div>
                      <div className="text-[11px] text-slate-700 leading-relaxed">
                        Open in Chrome and tap the <strong>three-dot menu (⋮)</strong> at the top-right corner.
                      </div>
                      <div className="text-[11px] text-slate-600 leading-relaxed">
                        Chrome ब्राउज़र में ऊपर दाईं ओर <strong>तीन बिंदुओं (⋮)</strong> पर टैप करें।
                      </div>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200">
                    <div className="w-6 h-6 rounded-full bg-emerald-600 text-white font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                      2
                    </div>
                    <div className="space-y-0.5">
                      <div className="font-extrabold text-slate-900 text-xs sm:text-sm">
                        Tap &quot;Install app&quot; or &quot;Add to Home screen&quot;
                      </div>
                      <div className="text-[11px] text-slate-700 leading-relaxed">
                        Select <strong>&quot;Install app&quot;</strong> (or <strong>&quot;Add to Home screen&quot;</strong>) and confirm <strong>&quot;Install&quot;</strong>.
                      </div>
                      <div className="text-[11px] text-slate-600 leading-relaxed">
                        <strong>&quot;Install app&quot;</strong> या <strong>&quot;Add to Home screen&quot;</strong> चुनें और Install पर दबाएँ।
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Step-by-Step iOS Safari Guide */}
              <div className="space-y-2.5">
                <h4 className="font-black text-slate-900 text-sm flex items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-[#0c2340] text-amber-300 flex items-center justify-center text-xs font-black shrink-0">
                    <i className="fa-brands fa-apple"></i>
                  </span>
                  <span>iPhone / iPad (Safari) — Easy Steps / आसान चरण</span>
                </h4>

                <div className="flex items-start gap-3 p-3 rounded-2xl bg-amber-50/60 border border-amber-200">
                  <div className="w-6 h-6 rounded-full bg-amber-500 text-slate-950 font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </div>
                  <div className="space-y-0.5">
                    <div className="font-extrabold text-slate-900 text-xs sm:text-sm flex items-center gap-1.5 flex-wrap">
                      <span>Open in Safari &amp; Tap Share</span>
                      <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-lg bg-blue-600 text-white text-[10px] font-bold">
                        <i className="fa-solid fa-arrow-up-from-bracket mr-1"></i> Share (⎋)
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-700 leading-relaxed">
                      In <strong>Safari</strong>, tap the <strong>Share (⎋)</strong> button at the bottom of the screen.
                    </div>
                    <div className="text-[11px] text-slate-600 leading-relaxed">
                      <strong>Safari</strong> ब्राउज़र में नीचे बीच में बने <strong>Share (⎋)</strong> बटन पर टैप करें।
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-3 p-3 rounded-2xl bg-blue-50/70 border border-blue-200">
                  <div className="w-6 h-6 rounded-full bg-blue-900 text-white font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </div>
                  <div className="space-y-0.5">
                    <div className="font-extrabold text-slate-900 text-xs sm:text-sm">
                      Tap &quot;Add to Home Screen&quot; → &quot;Add&quot;
                    </div>
                    <div className="text-[11px] text-slate-700 leading-relaxed">
                      Scroll down and select <strong>&quot;Add to Home Screen&quot;</strong>, then tap <strong>&quot;Add&quot;</strong>.
                    </div>
                    <div className="text-[11px] text-slate-600 leading-relaxed">
                      मेनू में नीचे जाकर <strong>&quot;Add to Home Screen&quot;</strong> चुनें और ऊपर <strong>&quot;Add&quot;</strong> दबाएँ।
                    </div>
                  </div>
                </div>
              </div>

              {/* Android Guide shown below when user is on iPhone (helpful if parent has both phones) */}
              {isIOS && (
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-[11px] text-slate-700 space-y-1">
                  <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
                    <i className="fa-brands fa-android text-emerald-600"></i>
                    <span>For Android Phones (Android फ़ोन के लिए):</span>
                  </div>
                  <p>
                    Open in <strong>Chrome</strong> → Tap the three-dot menu <strong>(⋮)</strong> → Select{' '}
                    <strong>&quot;Install app&quot;</strong> or <strong>&quot;Add to Home screen&quot;</strong>.
                  </p>
                </div>
              )}
            </>
          )}

          {/* Quick link copy bar */}
          <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <span className="text-slate-500 font-medium text-[11px] truncate max-w-full">
              App URL:{' '}
              <code className="bg-slate-100 text-slate-800 px-1.5 py-0.5 rounded font-mono">
                {typeof window !== 'undefined' ? window.location.host : ''}
              </code>
            </span>

            <button
              type="button"
              onClick={handleCopyLink}
              className="px-3 py-1.5 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-xs flex items-center gap-1.5 cursor-pointer transition shrink-0"
            >
              <i className={`fa-solid ${copied ? 'fa-check text-emerald-600' : 'fa-copy'}`}></i>
              <span>{copied ? 'Copied! / कॉपी हो गया' : 'Copy Link'}</span>
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 font-bold">
            <i className="fa-solid fa-shield-halved text-emerald-600"></i>
            <span>{schoolCfg.schoolDisplayName} App</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-[#0c2340] hover:bg-slate-900 text-white font-black text-xs cursor-pointer shadow-md transition"
          >
            Done / समझ गया
          </button>
        </div>
      </div>
    </div>
  );
};
