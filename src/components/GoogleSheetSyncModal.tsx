import React, { useState, useEffect } from 'react';
import {
  GOOGLE_APPS_SCRIPT_CODE,
  ROUTE_STOPS_ADDON_SNIPPET,
  testGoogleSheetSync,
  getAppsScriptUrl,
  setAppsScriptUrl,
  DEFAULT_API_URL,
  SheetSyncDiagnostic,
} from '../utils/busTrackingService';
import { SupabasePhase1Panel } from './SupabasePhase1Panel';

interface GoogleSheetSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const GoogleSheetSyncModal: React.FC<GoogleSheetSyncModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [copied, setCopied] = useState<boolean>(false);
  const [modalTab, setModalTab] = useState<'sheet' | 'supabase'>('sheet');
  const [codeTab, setCodeTab] = useState<'snippet' | 'full'>('snippet');
  const [testing, setTesting] = useState<boolean>(false);
  const [customUrl, setCustomUrl] = useState<string>(getAppsScriptUrl());
  const [urlSaved, setUrlSaved] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<SheetSyncDiagnostic | null>(null);
  const [triggerActionLoading, setTriggerActionLoading] = useState<string | null>(null);
  const [pendingTriggerAction, setPendingTriggerAction] = useState<'generatePastDues' | 'generateMonthlyDues' | null>(null);
  const [triggerActionResult, setTriggerActionResult] = useState<{ action: string; message: string; success: boolean } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setCustomUrl(getAppsScriptUrl());
      setTestResult(null);
      setTriggerActionResult(null);
      setUrlSaved(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleRunTriggerAction = (actionName: 'generatePastDues' | 'generateMonthlyDues') => {
    setPendingTriggerAction(actionName);
  };

  const executeTriggerAction = async (actionName: 'generatePastDues' | 'generateMonthlyDues') => {
    setPendingTriggerAction(null);
    setTriggerActionLoading(actionName);
    setTriggerActionResult(null);
    try {
      const activeUrl = customUrl.trim() || getAppsScriptUrl();
      const payload = { appsScriptUrl: activeUrl, action: actionName };

      let resData: any = null;
      try {
        const proxyRes = await fetch('/api/forward-apps-script', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (proxyRes.ok) {
          resData = await proxyRes.json();
        }
      } catch {}

      if (!resData) {
        const directRes = await fetch(`${activeUrl}${activeUrl.includes('?') ? '&' : '?'}action=${actionName}`);
        if (directRes.ok) {
          resData = await directRes.json();
        }
      }

      if (resData && (resData.status === 'success' || resData.success)) {
        setTriggerActionResult({
          action: actionName,
          message: resData.message || (actionName === 'generatePastDues' ? 'पूर्व महीनों का बकाया शुल्क सफलतापूर्वक बैकफिल हो गया!' : 'इस माह का मासिक शुल्क सफलतापूर्वक सृजित हो गया!'),
          success: true,
        });
      } else {
        setTriggerActionResult({
          action: actionName,
          message: resData?.message || 'Apps Script निष्पादन पूरा हुआ।',
          success: resData?.status !== 'error',
        });
      }
    } catch (e: any) {
      setTriggerActionResult({
        action: actionName,
        message: e.message || 'त्रुटि हुई। कृपया Apps Script Web App URL और परमिशन की जाँच करें।',
        success: false,
      });
    } finally {
      setTriggerActionLoading(null);
    }
  };

  const handleCopyCode = async () => {
    const textToCopy = codeTab === 'snippet' ? ROUTE_STOPS_ADDON_SNIPPET : GOOGLE_APPS_SCRIPT_CODE;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = textToCopy;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    }
  };

  const handleSaveUrl = () => {
    const success = setAppsScriptUrl(customUrl);
    if (success) {
      setUrlSaved(true);
      setTimeout(() => setUrlSaved(false), 2500);
      handleTestConnection(customUrl);
    }
  };

  const handleResetUrl = () => {
    setCustomUrl(DEFAULT_API_URL);
    setAppsScriptUrl('');
    setUrlSaved(true);
    setTimeout(() => setUrlSaved(false), 2500);
    handleTestConnection(DEFAULT_API_URL);
  };

  const handleTestConnection = async (overrideUrl?: string) => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testGoogleSheetSync(overrideUrl || customUrl);
      setTestResult(res);
    } catch (e: any) {
      setTestResult({
        configured: false,
        statusType: 'network_error',
        message: e.message || 'परीक्षण असफल',
        details: 'कृपया इंटरनेट कनेक्शन जाँचें अथवा सुनिश्चित करें कि URL सही है।',
        testedUrl: overrideUrl || customUrl,
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div
      id="google-sheet-sync-modal"
      className="fixed inset-0 z-[125] flex items-start justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-200"
    >
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl my-auto max-h-[92vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="p-4 sm:p-5 bg-gradient-to-r from-blue-900 to-indigo-950 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-400 text-lg">
              <i className="fa-solid fa-file-excel"></i>
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black tracking-tight">
                Google Sheet ऑटोमेशन व लाइव सिंक सेटअप
              </h2>
              <p className="text-[11px] sm:text-xs text-blue-200">
                होमवर्क, दैनिक आचरण, ट्रैकर, फीस और बस लोकेशन को गूगल शीट में स्वतः जोड़ने हेतु गाइड
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 text-slate-800 text-xs sm:text-sm">
          {/* Top Switcher: Google Sheet Sync vs Supabase Phase 1 */}
          <div className="inline-flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-2xl border border-slate-200">
            <button
              type="button"
              onClick={() => setModalTab('sheet')}
              className={`px-3.5 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                modalTab === 'sheet'
                  ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              <i className="fa-solid fa-table"></i>
              <span>Google Sheet सिंक</span>
            </button>
            <button
              type="button"
              onClick={() => setModalTab('supabase')}
              className={`px-3.5 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                modalTab === 'supabase'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              <i className="fa-solid fa-database"></i>
              <span>Supabase (Phase 3)</span>
            </button>
          </div>

          {modalTab === 'supabase' ? (
            <SupabasePhase1Panel />
          ) : (
            <>
          {/* Important Explanation Card */}
          <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 space-y-2">
            <div className="flex items-center gap-2 font-black text-amber-950">
              <i className="fa-solid fa-circle-exclamation text-amber-600 text-base"></i>
              <span>कोड डालने के बाद भी लोकेशन क्यों नहीं आ रही थी?</span>
            </div>
            <p className="text-xs text-amber-900 leading-relaxed">
              Google Apps Script में <strong>केवल 'Save' (डिस्क आइकन) दबाने से नया कोड लाइव नहीं होता है!</strong> जब तक आप ऊपर <strong>Deploy &gt; Manage deployments</strong> में जाकर <strong>'New version'</strong> नहीं चुनेंगे, तब तक पुराना कोड ही चलता रहता है और 'Invalid Action' एरर आता है।
            </p>
          </div>

          {/* Web App URL Configuration */}
          <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-slate-900 text-xs flex items-center gap-1.5">
                <i className="fa-solid fa-link text-blue-700"></i>
                <span>Apps Script Web App URL:</span>
              </span>
              <button
                type="button"
                onClick={handleResetUrl}
                className="text-[11px] text-blue-700 hover:text-blue-900 font-semibold cursor-pointer underline"
              >
                डिफ़ॉल्ट URL रीसेट करें
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 font-mono text-[11px] text-slate-800 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 outline-none"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleSaveUrl}
                  className="px-3.5 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-xs cursor-pointer shrink-0 shadow-xs flex items-center gap-1"
                >
                  <i className="fa-solid fa-floppy-disk"></i>
                  <span>{urlSaved ? 'सहेजा गया ✓' : 'सेव करें'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleTestConnection()}
                  disabled={testing}
                  className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs cursor-pointer shrink-0 shadow-xs flex items-center gap-1 disabled:opacity-50"
                >
                  <i className={`fa-solid fa-satellite-dish ${testing ? 'fa-spin' : ''}`}></i>
                  <span>{testing ? 'जाँच...' : 'टेस्ट करें'}</span>
                </button>
              </div>
            </div>

            {/* Test Diagnostic Result */}
            {testResult && (
              <div
                className={`p-3 rounded-xl text-xs space-y-1 ${
                  testResult.statusType === 'success'
                    ? 'bg-emerald-50 text-emerald-900 border border-emerald-300'
                    : testResult.statusType === 'old_version'
                    ? 'bg-amber-50 text-amber-950 border border-amber-300'
                    : 'bg-rose-50 text-rose-900 border border-rose-300'
                }`}
              >
                <div className="font-bold flex items-center gap-2">
                  <i
                    className={`fa-solid ${
                      testResult.statusType === 'success'
                        ? 'fa-circle-check text-emerald-600'
                        : testResult.statusType === 'old_version'
                        ? 'fa-triangle-exclamation text-amber-600'
                        : 'fa-circle-xmark text-rose-600'
                    }`}
                  ></i>
                  <span>{testResult.message}</span>
                </div>
                {testResult.details && (
                  <p className="text-[11px] leading-relaxed text-slate-700 pl-5">
                    {testResult.details}
                  </p>
                )}
              </div>
            )}

            {/* Trigger Result Banner */}
            {triggerActionResult && (
              <div
                className={`p-3 rounded-xl text-xs space-y-1 ${
                  triggerActionResult.success
                    ? 'bg-emerald-50 text-emerald-900 border border-emerald-300'
                    : 'bg-rose-50 text-rose-900 border border-rose-300'
                }`}
              >
                <div className="font-bold flex items-center gap-2">
                  <i
                    className={`fa-solid ${
                      triggerActionResult.success
                        ? 'fa-circle-check text-emerald-600'
                        : 'fa-circle-xmark text-rose-600'
                    }`}
                  ></i>
                  <span>{triggerActionResult.message}</span>
                </div>
              </div>
            )}
          </div>

          {/* Quick Actions: Automated Billing & Dues Backfill */}
          <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-blue-50/80 via-indigo-50/60 to-purple-50/80 border border-blue-200/90 space-y-3">
            <div>
              <h4 className="font-black text-slate-900 text-xs sm:text-sm flex items-center gap-2">
                <i className="fa-solid fa-wand-magic-sparkles text-blue-700"></i>
                <span>ऑटोमैटिक फीस जेनरेशन टूल्स (Automated Billing & Dues Backfill)</span>
              </h4>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Google Apps Script के नए फंक्शंस को ऐप से सीधे एक क्लिक में चलाएँ:
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => handleRunTriggerAction('generatePastDues')}
                disabled={Boolean(triggerActionLoading)}
                className="p-3 bg-white hover:bg-blue-50 border border-blue-300 rounded-xl text-left cursor-pointer transition-all shadow-2xs group disabled:opacity-50"
              >
                <div className="flex items-center gap-2 font-bold text-blue-950 text-xs">
                  <i className={`fa-solid ${triggerActionLoading === 'generatePastDues' ? 'fa-spinner fa-spin' : 'fa-clock-rotate-left'} text-blue-700`}></i>
                  <span>पूर्व माह बकाया बैकफिल (Past Dues)</span>
                </div>
                <div className="text-[10px] text-slate-500 mt-1 leading-normal">
                  छात्र के <strong>Session_Start_Month</strong> से चालू माह तक के बिल स्वतः जोड़ेगा।
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleRunTriggerAction('generateMonthlyDues')}
                disabled={Boolean(triggerActionLoading)}
                className="p-3 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-xl text-left cursor-pointer transition-all shadow-2xs group disabled:opacity-50"
              >
                <div className="flex items-center gap-2 font-bold text-emerald-950 text-xs">
                  <i className={`fa-solid ${triggerActionLoading === 'generateMonthlyDues' ? 'fa-spinner fa-spin' : 'fa-bolt-lightning'} text-emerald-600`}></i>
                  <span>चालू माह शुल्क सृजित करें (Monthly Dues)</span>
                </div>
                <div className="text-[10px] text-slate-500 mt-1 leading-normal">
                  1 तारीख वाले ऑटो-ट्रिगर को अभी तुरंत चलाकर नए बिल जोड़ेगा।
                </div>
              </button>
            </div>

            {pendingTriggerAction && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex flex-wrap items-center justify-between gap-2 animate-fadeIn">
                <span className="font-bold">
                  {pendingTriggerAction === 'generatePastDues'
                    ? 'क्या आप Google Sheet में पूर्व महीनों के बिलिंग रिकॉर्ड जोड़ना चाहते हैं? (यदि आप रसीदें सीधे भरते हैं, तो इसकी जरूरत नहीं है)'
                    : 'क्या आप चालू माह का नया बिल Google Sheet में जोड़ना चाहते हैं?'}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => executeTriggerAction(pendingTriggerAction)}
                    className="px-3 py-1 rounded-lg bg-[#0c2340] text-amber-300 font-bold hover:bg-blue-950 cursor-pointer"
                  >
                    हां, चलाएं
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingTriggerAction(null)}
                    className="px-3 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold hover:bg-slate-100 cursor-pointer"
                  >
                    रद्द करें
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Code Selection Tabs: Snippet vs Full */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <span className="font-black text-slate-900 text-xs sm:text-sm flex items-center gap-2">
                <i className="fa-solid fa-code text-indigo-600"></i>
                <span>Apps Script कोड विकल्प:</span>
              </span>
              <div className="flex bg-slate-100 p-1 rounded-xl gap-1">
                <button
                  type="button"
                  onClick={() => setCodeTab('snippet')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                    codeTab === 'snippet'
                      ? 'bg-blue-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ⚡ छोटा स्टॉपेज कोड (पुराना कोड सुरक्षित)
                </button>
                <button
                  type="button"
                  onClick={() => setCodeTab('full')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    codeTab === 'full'
                      ? 'bg-blue-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  📄 पूरा कोड (नया सेटअप)
                </button>
              </div>
            </div>

            {codeTab === 'snippet' ? (
              /* Snippet Mode Instructions */
              <div className="space-y-2">
                <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs space-y-1.5">
                  <div className="font-black flex items-center gap-1.5 text-emerald-900">
                    <i className="fa-solid fa-circle-check text-emerald-600"></i>
                    <span>आपको पुराना कोड हटाने या बदलने की बिल्कुल जरूरत नहीं है!</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-emerald-900">
                    अपने पुराने <strong>Code.gs</strong> में सिर्फ नीचे दिया गया छोटा स्निपेट जोड़ें। आपका पुराना सभी डाटा (फीस, अटेंडेंस, आदि) यथावत रहेगा।
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2 pl-1">
                  <div className="flex items-start gap-2.5 p-2 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="w-5 h-5 rounded-md bg-blue-100 text-blue-900 text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5">
                      1
                    </span>
                    <p className="text-xs text-slate-700">
                      Apps Script में <code>function doGet(e)</code> के अंदर <code>action === 'getRouteStops'</code> और <code>action === 'saveRouteStops'</code> दोनों जोड़ें।
                    </p>
                  </div>

                  <div className="flex items-start gap-2.5 p-2 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="w-5 h-5 rounded-md bg-blue-100 text-blue-900 text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5">
                      2
                    </span>
                    <p className="text-xs text-slate-700">
                      <code>function doPost(e)</code> के अंदर <code>action == 'saveRouteStops'</code> की जाँच जोड़ें।
                    </p>
                  </div>

                  <div className="flex items-start gap-2.5 p-2 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="w-5 h-5 rounded-md bg-blue-100 text-blue-900 text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5">
                      3
                    </span>
                    <p className="text-xs text-slate-700">
                      नीचे दिए गए दोनों फंक्शन्स (<code>handleSaveRouteStops</code> और <code>handleGetRouteStops</code>) को <code>Code.gs</code> के सबसे नीचे पेस्ट कर दें।
                    </p>
                  </div>

                  <div className="flex items-start gap-2.5 p-2 rounded-xl bg-amber-50 border border-amber-300">
                    <span className="w-5 h-5 rounded-md bg-amber-500 text-slate-950 text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5">
                      4
                    </span>
                    <p className="text-xs text-amber-950 font-bold">
                      Deploy &gt; Manage deployments &gt; ✏️ Edit &gt; Version: <strong>"New version"</strong> &gt; <strong>Deploy</strong> दबाएँ!
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              /* Full Mode Instructions */
              <div className="space-y-2">
                <div className="grid grid-cols-1 gap-2 pl-1">
                  <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="w-5 h-5 rounded-md bg-blue-100 text-blue-900 text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5">
                      1
                    </span>
                    <p className="text-xs text-slate-700">
                      Google Sheet में <strong>Extensions</strong> &gt; <strong>Apps Script</strong> खोलें।
                    </p>
                  </div>
                  <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="w-5 h-5 rounded-md bg-blue-100 text-blue-900 text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5">
                      2
                    </span>
                    <p className="text-xs text-slate-700">
                      नीचे दिया गया पूरा कोड कॉपी करें और <code>Code.gs</code> में पेस्ट करें।
                    </p>
                  </div>
                  <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-amber-50 border border-amber-300">
                    <span className="w-5 h-5 rounded-md bg-amber-500 text-slate-950 text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5">
                      3
                    </span>
                    <p className="text-xs text-amber-950 font-bold">
                      Deploy &gt; Manage deployments &gt; ✏️ Edit &gt; Version: "New version" &gt; Deploy.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Apps Script Code Preview Box */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-slate-900 text-xs flex items-center gap-1.5">
                <i className="fa-solid fa-code text-blue-700"></i>
                <span>
                  {codeTab === 'snippet'
                    ? 'छोटा स्टॉपेज कोड (Code.gs में जोड़ने हेतु):'
                    : 'पूरा Apps Script कोड (Code.gs):'}
                </span>
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer shadow-xs ${
                  copied
                    ? 'bg-emerald-600 text-white'
                    : 'bg-blue-900 hover:bg-blue-800 text-white'
                }`}
              >
                <i className={`fa-solid ${copied ? 'fa-check' : 'fa-copy'}`}></i>
                <span>
                  {copied
                    ? 'कॉपी हो गया! ✓'
                    : codeTab === 'snippet'
                    ? 'छोटा स्टॉपेज कोड कॉपी करें'
                    : 'पूरा Apps Script कोड कॉपी करें'}
                </span>
              </button>
            </div>

            <div className="relative rounded-2xl bg-slate-900 p-4 text-emerald-400 font-mono text-[11px] leading-relaxed max-h-52 overflow-y-auto border border-slate-800 shadow-inner">
              <pre className="whitespace-pre-wrap">
                {codeTab === 'snippet' ? ROUTE_STOPS_ADDON_SNIPPET : GOOGLE_APPS_SCRIPT_CODE}
              </pre>
            </div>
          </div>
            </>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-3.5 sm:p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">
            सभी 30 टैब (2-Way सिंक): Fee_Promises, Academics_Config, Class_Sections, Class_Timetable, Teacher_Substitutions, Parent_Reviews, Fee_Waivers, Hall_Pass_Config, Exam_Datesheet, Exam_Marks, Report_Cards_Backup, Weekly_Tests, Teacher_Performance, Syllabus_Tracker, School_Holidays, WhatsApp_Alert_Logs, Staff_Salary_Config, Staff_Salary_Payroll, UPI_Settings, UPI_Payments, Bus_Tracking, Route_Stops
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
          >
            समझ गया (बंद करें)
          </button>
        </div>
      </div>
    </div>
  );
};
