import React, { useState, useEffect } from 'react';
import {
  ClassFeeConfig,
  CLASS_META_LIST,
  DEFAULT_FEE_CONFIG,
  getActiveFeeMasterConfig,
  saveActiveFeeMasterConfig,
  syncFeeMasterToGoogleSheet,
  fetchFeeMasterDirectGViz,
} from '../utils/feeMaster';
import { getAppsScriptUrl, GOOGLE_APPS_SCRIPT_CODE } from '../utils/busTrackingService';
import {
  ACADEMICS_UPDATED_EVENT,
  isClassDisabledForSchool,
  loadLocalAcademicsConfig,
} from '../utils/academicsHelper';
import { useLanguage } from '../contexts/LanguageContext';

interface FeeMasterModalProps {
  isOpen: boolean;
  onClose: () => void;
  apiUrl?: string;
  onFeeMasterUpdated?: () => void;
  disabledClassKeys?: string[];
}

export const FeeMasterModal: React.FC<FeeMasterModalProps> = ({
  isOpen,
  onClose,
  apiUrl = getAppsScriptUrl(),
  onFeeMasterUpdated,
  disabledClassKeys,
}) => {
  const { isEn } = useLanguage();
  const [configMap, setConfigMap] = useState<Record<string, ClassFeeConfig>>(() => getActiveFeeMasterConfig());
  const [activeGroup, setActiveGroup] = useState<'All' | 'Pre-Primary' | 'Primary' | 'Middle'>('All');
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [confirmResetPending, setConfirmResetPending] = useState<boolean>(false);

  const [showDeployGuide, setShowDeployGuide] = useState<boolean>(false);
  const [localDisabledKeys, setLocalDisabledKeys] = useState<string[]>(
    () => loadLocalAcademicsConfig().disabledClassKeys || []
  );

  useEffect(() => {
    const syncDisabled = () => {
      setLocalDisabledKeys(loadLocalAcademicsConfig().disabledClassKeys || []);
    };
    window.addEventListener(ACADEMICS_UPDATED_EVENT, syncDisabled as EventListener);
    return () => {
      window.removeEventListener(ACADEMICS_UPDATED_EVENT, syncDisabled as EventListener);
    };
  }, []);

  const effectiveDisabledKeys = disabledClassKeys !== undefined ? disabledClassKeys : localDisabledKeys;

  // Sync directly from Google Sheet when modal opens
  useEffect(() => {
    if (isOpen) {
      setConfirmResetPending(false);
      setLocalDisabledKeys(loadLocalAcademicsConfig().disabledClassKeys || []);
      fetchFeeMasterDirectGViz().then((fresh) => {
        if (fresh && Object.keys(fresh).length > 0) {
          setConfigMap(fresh);
        } else {
          setConfigMap(getActiveFeeMasterConfig());
        }
      });
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleFieldChange = (classKey: string, field: keyof ClassFeeConfig, value: string) => {
    const num = Math.max(0, parseInt(value, 10) || 0);
    setConfigMap((prev) => {
      const current = prev[classKey] || { ...DEFAULT_FEE_CONFIG };
      return {
        ...prev,
        [classKey]: {
          ...current,
          [field]: num,
        },
      };
    });
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_CODE);
      setCopiedCode(true);
      setShowDeployGuide(true);
      setSaveSuccessMsg(
        isEn
          ? '📋 New Apps Script code copied to clipboard! Follow the 4 steps below to deploy in Google Sheet.'
          : '📋 नया Apps Script कोड क्लिपबोर्ड पर कॉपी हो गया! नीचे दिए गए 4 स्टेप्स को देखकर Google Sheet में डिप्लॉय करें।'
      );
      setTimeout(() => {
        setCopiedCode(false);
      }, 5000);
    } catch {
      setSaveSuccessMsg(isEn ? '⚠️ Could not copy to clipboard.' : '⚠️ क्लिपबोर्ड पर कॉपी नहीं हो सका।');
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    setSaveSuccessMsg(null);
    try {
      // 1. Save to local storage
      saveActiveFeeMasterConfig(configMap);

      // 2. Sync to Google Sheets (Option B: Auto-creates Fee_Master tab in spreadsheet)
      if (apiUrl) {
        const syncRes = await syncFeeMasterToGoogleSheet(configMap, apiUrl);
        console.log('Fee Master Sheet sync result:', syncRes);
        if (syncRes.message) {
          setSaveSuccessMsg(`✅ ${syncRes.message}`);
        } else {
          setSaveSuccessMsg(
            isEn
              ? '✅ School Fee Master (4 heads: Admission, Tuition, Exam, Books) saved to Google Sheet!'
              : '✅ स्कूल फीस मास्टर (केवल 4 फीस: एडमिशन, ट्यूशन, एग्जाम, बुक्स) Google Sheet में सुरक्षित हो गया!'
          );
        }
      } else {
        setSaveSuccessMsg(isEn ? '✅ School Fee Master saved locally!' : '✅ स्कूल फीस मास्टर स्थानीय रूप से सुरक्षित हो गया!');
      }

      if (onFeeMasterUpdated) {
        onFeeMasterUpdated();
      }
      setTimeout(() => setSaveSuccessMsg(null), 5000);
    } catch (e: any) {
      setSaveSuccessMsg(
        isEn
          ? `⚠️ Saved locally! (${e.message || 'Sheet sync note'})`
          : `⚠️ स्थानीय रूप से सुरक्षित हो गया! (${e.message || 'शीट सिंक नोट'})`
      );
      setTimeout(() => setSaveSuccessMsg(null), 5000);
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetDefaults = () => {
    setConfirmResetPending(true);
  };

  const confirmResetDefaults = () => {
    localStorage.removeItem('evs_fee_master_config');
    const def = getActiveFeeMasterConfig();
    setConfigMap(def);
    setConfirmResetPending(false);
    setSaveSuccessMsg(
      isEn
        ? 'Default 4-fee structure loaded. Click Save to make it permanent.'
        : 'डिफ़ॉल्ट 4-फीस स्ट्रक्चर लोड हो गया है। इसे स्थायी करने के लिए सेव दबाएं।'
    );
    setTimeout(() => setSaveSuccessMsg(null), 3500);
  };

  const isMiddleSixthDisabled = isClassDisabledForSchool('6th', effectiveDisabledKeys);
  const filteredClasses = CLASS_META_LIST.filter(
    (c) =>
      !isClassDisabledForSchool(c.key, effectiveDisabledKeys) &&
      (activeGroup === 'All' || c.group === activeGroup)
  );

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-xs animate-fadeIn overflow-y-auto">
      <div className="bg-white rounded-3xl max-w-4xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0c2340] via-[#10316b] to-[#0c2340] px-5 py-4 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center font-black text-base shadow-sm">
              <i className="fa-solid fa-file-invoice-dollar"></i>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-amber-300">
                  {isEn ? 'School Fee Master (4 Core Fee Heads)' : 'स्कूल फीस मास्टर (केवल 4 मुख्य फीस)'}
                </h3>
                <span className="text-[10px] bg-emerald-500/25 text-emerald-200 border border-emerald-400/30 px-2 py-0.5 rounded-full font-bold">
                  {isEn ? '4 Fee Heads' : '4 फीस हेड'}
                </span>
              </div>
              <p className="text-[11px] text-blue-200">
                {isEn
                  ? '1. Admission Fee • 2. Tuition Fee • 3. Exam Fee • 4. Books Fee (Transport fee is configured separately by route)'
                  : '1. एडमिशन फीस • 2. ट्यूशन फीस • 3. एग्जाम फीस • 4. बुक्स फीस (ऑटो/वाहन फीस रूट अनुसार अलग है)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-sm cursor-pointer transition-colors"
            title={isEn ? 'Close' : 'बंद करें'}
            aria-label={isEn ? 'Close' : 'बंद करें'}
          >
            ✕
          </button>
        </div>

        {/* Info Banner */}
        <div className="bg-amber-50/80 px-5 py-2.5 border-b border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex items-center gap-2 text-amber-950 font-semibold">
            <i className="fa-solid fa-circle-info text-amber-600"></i>
            <span>
              {isEn ? (
                <><strong>Note:</strong> Only <strong>4 fee heads</strong> are managed here. Default admission fee for M1 (Nursery) and 4th is ₹1000 (editable anytime).</>
              ) : (
                <><strong>स्पष्टीकरण:</strong> स्कूल में सिर्फ <strong>4 फीस हेड</strong> हैं। M1 (नर्सरी) और 4th का एडमिशन शुल्क डिफ़ॉल्ट ₹1000 है (आप इसे यहाँ कोई भी मान देकर बदल सकते हैं)।</>
              )}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyCode}
              className="px-3 py-1 bg-amber-200 hover:bg-amber-300 text-amber-950 rounded-lg text-xs font-bold cursor-pointer transition-colors flex items-center gap-1.5 shadow-2xs"
            >
              <i className={`fa-solid ${copiedCode ? 'fa-check text-emerald-700' : 'fa-code'}`}></i>
              <span>
                {copiedCode
                  ? isEn ? 'Code Copied!' : 'कोड कॉपी हो गया!'
                  : isEn ? 'Copy Apps Script Code' : 'Apps Script कोड कॉपी करें'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowDeployGuide(!showDeployGuide)}
              className="px-2.5 py-1 bg-blue-100 hover:bg-blue-200 text-blue-900 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
            >
              <i className="fa-solid fa-book-open mr-1"></i>
              {showDeployGuide
                ? isEn ? 'Hide Guide' : 'गाइड छिपाएं'
                : isEn ? 'How to Deploy?' : 'डिप्लॉय कैसे करें?'}
            </button>
            <button
              type="button"
              onClick={handleResetDefaults}
              className="px-3 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
            >
              {isEn ? 'Load Defaults' : 'डिफ़ॉल्ट लोड करें'}
            </button>
          </div>
        </div>

        {/* Expandable Deploy Steps Guide */}
        {showDeployGuide && (
          <div className="bg-gradient-to-r from-blue-900 to-indigo-950 text-white p-4 border-b border-blue-800 text-xs shrink-0 animate-fadeIn space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-amber-300 flex items-center gap-2">
                <i className="fa-solid fa-circle-question"></i>
                {isEn
                  ? 'How to update and deploy new code in Google Apps Script (4 essential steps):'
                  : 'Google Apps Script में पुराना हटाकर नया कोड कैसे डिप्लॉय करें? (4 आवश्यक स्टेप्स):'}
              </span>
              <button
                type="button"
                onClick={() => setShowDeployGuide(false)}
                className="text-white/60 hover:text-white cursor-pointer text-xs"
              >
                {isEn ? '✕ Close' : '✕ बंद करें'}
              </button>
            </div>
            {isEn ? (
              <>
                <ol className="list-decimal list-inside space-y-1.5 text-blue-100 text-[11px] leading-relaxed">
                  <li>Open your Google Sheet and click <strong>Extensions &gt; Apps Script</strong> from the top menu.</li>
                  <li>In <code>Code.gs</code>, press <strong>Ctrl + A</strong> and <strong>Delete</strong> the old code.</li>
                  <li>Press <strong>Ctrl + V</strong> to paste the newly copied code from above and click 💾 <strong>Save (Ctrl + S)</strong>.</li>
                  <li className="text-amber-200 font-bold bg-white/10 p-1.5 rounded-lg border border-amber-400/30">
                    ⭐ Most Important: Click <strong>Deploy &gt; Manage deployments</strong> ➔ click Edit ✏️ ➔ set <strong>Version</strong> to <strong>&quot;New version&quot;</strong> ➔ click <strong>Deploy</strong>!
                  </li>
                </ol>
                <p className="text-[10px] text-emerald-300 font-medium">
                  ✓ Once the new version is deployed, any class fee changes saved here sync cleanly to Google Sheet without creating extra columns.
                </p>
              </>
            ) : (
              <>
                <ol className="list-decimal list-inside space-y-1.5 text-blue-100 text-[11px] leading-relaxed">
                  <li>अपनी Google Sheet खोलें और ऊपर मेनू में <strong>Extensions &gt; Apps Script</strong> पर क्लिक करें।</li>
                  <li><code>Code.gs</code> में जाकर <strong>Ctrl + A</strong> दबाएं और पूरा पुराना कोड <strong>Delete</strong> कर दें।</li>
                  <li>यहाँ ऊपर दिए <strong>&quot;Apps Script कोड कॉपी करें&quot;</strong> बटन से कॉपी किया गया नया कोड <strong>Ctrl + V</strong> करके पेस्ट करें और 💾 <strong>Save (Ctrl + S)</strong> दबाएं।</li>
                  <li className="text-amber-200 font-bold bg-white/10 p-1.5 rounded-lg border border-amber-400/30">
                    ⭐ सबसे महत्वपूर्ण: ऊपर दाएँ नीले बटन <strong>Deploy &gt; Manage deployments</strong> पर जाएँ ➔ पेंसिल ✏️ दबाएँ ➔ <strong>Version</strong> में <strong>&quot;New version&quot;</strong> चुनें ➔ फिर <strong>Deploy</strong> दबाएँ!
                  </li>
                </ol>
                <p className="text-[10px] text-emerald-300 font-medium">
                  ✓ नया वर्शन डिप्लॉय होते ही आप ऐप में जिस भी कक्षा की एडमिशन फीस बदलेंगे, वह गूगल शीट में तुरंत सेव हो जाएगी और फालतू कॉलम भी नहीं बनेंगे।
                </p>
              </>
            )}
          </div>
        )}

        {/* Toolbar & Filters */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          {/* Group Filter Tabs */}
          <div className="flex items-center gap-1.5 p-1 bg-slate-200/80 rounded-xl">
            {(['All', 'Pre-Primary', 'Primary', 'Middle'] as const).map((grp) => (
              <button
                key={grp}
                type="button"
                onClick={() => setActiveGroup(grp)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeGroup === grp
                    ? 'bg-blue-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {grp === 'All'
                  ? isEn ? 'All Classes' : 'सभी कक्षाएं'
                  : grp === 'Pre-Primary'
                  ? isEn ? 'Pre-Primary (Play–UKG)' : 'प्री-प्राइमरी (Play-UKG)'
                  : grp === 'Primary'
                  ? isEn ? 'Primary (1st–5th)' : 'प्राइमरी (1st-5th)'
                  : isMiddleSixthDisabled
                  ? isEn ? 'Middle (7th–8th)' : 'मिडिल (7th-8th)'
                  : isEn ? 'Middle (6th–8th)' : 'मिडिल (6th-8th)'}
              </button>
            ))}
          </div>
        </div>

        {/* Inline Reset Confirmation Banner */}
        {confirmResetPending && (
          <div className="mx-5 mt-3 p-3 bg-amber-50 border border-amber-300 rounded-xl text-amber-950 text-xs flex flex-wrap items-center justify-between gap-2 shrink-0 animate-fadeIn">
            <span className="font-bold">
              {isEn
                ? 'Are you sure you want to reset all class fees to school default rates?'
                : 'क्या आप सभी कक्षाओं की फीस स्कूल डिफ़ॉल्ट दरों पर रीसेट करना चाहते हैं?'}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={confirmResetDefaults}
                className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
              >
                {isEn ? 'Yes, Reset' : 'हां, रीसेट करें'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmResetPending(false)}
                className="px-3 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold hover:bg-slate-100 cursor-pointer"
              >
                {isEn ? 'Cancel' : 'रद्द करें'}
              </button>
            </div>
          </div>
        )}

        {/* Success Alert */}
        {saveSuccessMsg && (
          <div className="mx-5 mt-3 p-3 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-950 text-xs font-bold flex items-center gap-2 animate-fadeIn shrink-0">
            <i className="fa-solid fa-circle-check text-emerald-600 text-base"></i>
            <span>{saveSuccessMsg}</span>
          </div>
        )}

        {/* Fee Master Table */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          <div className="overflow-x-auto rounded-2xl border border-slate-200 shadow-2xs">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0c2340] text-amber-300 uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-3.5 py-3">{isEn ? 'Class' : 'कक्षा'}</th>
                  <th className="px-3.5 py-3 text-right">{isEn ? '1. Admission Fee (₹)' : '1. एडमिशन फीस (₹)'}</th>
                  <th className="px-3.5 py-3 text-right">{isEn ? '2. Tuition Fee (/mo ₹)' : '2. ट्यूशन फीस (/माह ₹)'}</th>
                  <th className="px-3.5 py-3 text-right">{isEn ? '3. Exam Fee (₹)' : '3. एग्जाम फीस (₹)'}</th>
                  <th className="px-3.5 py-3 text-right">{isEn ? '4. Books Fee (₹)' : '4. बुक्स फीस (₹)'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {filteredClasses.map((cls) => {
                  const cfg = configMap[cls.key] || DEFAULT_FEE_CONFIG;
                  return (
                    <tr key={cls.key} className="hover:bg-slate-50 transition-colors">
                      {/* Class Badge */}
                      <td className="px-3.5 py-3">
                        <div className="font-bold text-slate-900 text-sm">{cls.name}</div>
                        <div className="text-[10px] text-slate-500 font-medium">
                          {isEn ? cls.group : `${cls.hindiName} • `}
                          {!isEn && <span className="font-semibold text-blue-900">{cls.group}</span>}
                        </div>
                      </td>

                      {/* Admission Fee */}
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min="0"
                          step="100"
                          value={cfg.admissionFee}
                          onChange={(e) => handleFieldChange(cls.key, 'admissionFee', e.target.value)}
                          className="w-28 px-2.5 py-1.5 text-right rounded-lg border border-slate-300 font-bold text-slate-900 focus:border-blue-900 outline-none text-xs bg-slate-50/50 focus:bg-white"
                        />
                      </td>

                      {/* Monthly Tuition Fee */}
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min="0"
                          step="50"
                          value={cfg.monthlyTuition}
                          onChange={(e) => handleFieldChange(cls.key, 'monthlyTuition', e.target.value)}
                          className="w-28 px-2.5 py-1.5 text-right rounded-lg border border-blue-300 font-black text-blue-950 focus:border-blue-900 outline-none text-xs bg-blue-50/30 focus:bg-white"
                        />
                      </td>

                      {/* Examination Fee */}
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min="0"
                          step="50"
                          value={cfg.examFee}
                          onChange={(e) => handleFieldChange(cls.key, 'examFee', e.target.value)}
                          className="w-28 px-2.5 py-1.5 text-right rounded-lg border border-slate-300 font-semibold text-slate-800 focus:border-blue-900 outline-none text-xs bg-slate-50/50 focus:bg-white"
                        />
                      </td>

                      {/* Books Fee */}
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min="0"
                          step="50"
                          value={cfg.booksFee}
                          onChange={(e) => handleFieldChange(cls.key, 'booksFee', e.target.value)}
                          className="w-28 px-2.5 py-1.5 text-right rounded-lg border border-slate-300 font-semibold text-slate-800 focus:border-blue-900 outline-none text-xs bg-slate-50/50 focus:bg-white"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Google Sheet Tab Guide Box */}
          <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 text-blue-950 text-xs space-y-2">
            <div className="flex items-center gap-2 font-bold text-blue-900">
              <i className="fa-solid fa-table text-blue-700 text-sm"></i>
              <span>
                {isEn
                  ? "How to create the 'Fee_Master' tab in Google Sheet (or auto-sync):"
                  : "Google Sheet में 'Fee_Master' टैब कैसे बनाएं (या ऑटो-सिंक करें):"}
              </span>
            </div>
            <p className="text-[11px] text-blue-900 leading-relaxed">
              {isEn ? (
                <>To create the tab manually, click <strong>+ (Add Sheet)</strong> in your Google Sheet and name it <strong>&apos;Fee_Master&apos;</strong>. Add these 6 column headers in Row 1:</>
              ) : (
                <>अगर आप Google Sheet में खुद मैन्युअल टैब बनाना चाहते हैं, तो अपनी शीट में <strong>+ (Add Sheet)</strong> दबाएं और उसका नाम <strong>&apos;Fee_Master&apos;</strong> रखें। पहली पंक्ति (Row 1 Header) में यह 6 कॉलम लिख दें:</>
              )}
            </p>
            <div className="bg-white p-2.5 rounded-xl border border-blue-200 font-mono text-[11px] text-slate-800 overflow-x-auto font-bold select-all">
              Class | Class-Name | Admission_Fee | Tuition_Fee | Exam_Fee | Books_Fee
            </div>
            <p className="text-[11px] text-slate-600">
              {isEn ? (
                <>Or click the green <strong>&quot;Save &amp; Sync Fee Structure&quot;</strong> button below to sync automatically to Google Sheet.</>
              ) : (
                <>या फिर नीचे दिए गए हरे बटन <strong>&quot;फीस स्ट्रक्चर सहेजें&quot;</strong> पर क्लिक करें, यह स्वतः Google Sheet में सुरक्षित हो जाएगा।</>
              )}
            </p>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between shrink-0">
          <div className="text-[11px] text-slate-500 hidden sm:block">
            {isEn
              ? '* 4 core fee heads: Admission, Monthly Tuition, Exam & Books.'
              : '* 4 मुख्य फीस: प्रवेश, मासिक शिक्षण, परीक्षा व पुस्तकें।'}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100 cursor-pointer"
            >
              {isEn ? 'Close' : 'बंद करें'}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="px-6 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs flex items-center gap-2 shadow-md cursor-pointer disabled:opacity-50 transition-all active:scale-95"
            >
              {isSaving ? (
                <>
                  <i className="fa-solid fa-spinner fa-spin"></i>
                  <span>{isEn ? 'Saving to Google Sheet...' : 'गूगल शीट में सुरक्षित हो रहा है...'}</span>
                </>
              ) : (
                <>
                  <i className="fa-solid fa-floppy-disk"></i>
                  <span>{isEn ? 'Save & Sync Fee Structure' : 'फीस स्ट्रक्चर सहेजें'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
