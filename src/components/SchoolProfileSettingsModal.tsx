import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  clearLocalSchoolConfigOverride,
  getSchoolConfig,
  isOwnerToolsEnabled,
  saveSchoolConfigToServer,
  type SchoolProfileConfig,
} from '../config/schoolConfig';
import { setAppsScriptUrl } from '../utils/busTrackingService';
import { updateSchoolLocation } from '../utils/schoolLocationService';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { MASTER_CONTROL_APPS_SCRIPT_CODE } from '../config/licenseConfig';
import { useLanguage } from '../contexts/LanguageContext';

interface SchoolProfileSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  managerName?: string;
}

export const SchoolProfileSettingsModal: React.FC<SchoolProfileSettingsModalProps> = ({
  isOpen,
  onClose,
  managerName = 'Manager',
}) => {
  const { isEn } = useLanguage();
  const activeConfig = useSchoolConfig();
  const ownerTools = isOwnerToolsEnabled(activeConfig);
  const [form, setForm] = useState<SchoolProfileConfig>(activeConfig);
  const [activeTab, setActiveTab] = useState<'profile' | 'clone'>('profile');
  const [saving, setSaving] = useState(false);
  const [detectingGps, setDetectingGps] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedEnv, setCopiedEnv] = useState(false);
  const [copiedMasterScript, setCopiedMasterScript] = useState(false);
  const [logoPreviewError, setLogoPreviewError] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const logoFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setForm(getSchoolConfig());
      setActiveTab('profile');
      setStatusMsg(null);
      setCopiedEnv(false);
      setLogoPreviewError(false);
    }
  }, [isOpen]);

  const vercelEnvSnippet = useMemo(() => {
    const code = (form.schoolCode || 'SCHOOL').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'SCHOOL';
    const lat = Number.isFinite(Number(form.campusLat)) ? Number(form.campusLat) : 30.07152;
    const lng = Number.isFinite(Number(form.campusLng)) ? Number(form.campusLng) : 77.473969;
    const radius = Number.isFinite(Number(form.campusRadiusMeters)) ? Number(form.campusRadiusMeters) : 4000;
    const mapsUrl = form.campusMapsUrl?.trim() || `https://www.google.com/maps?q=${lat},${lng}`;
    return [
      `VITE_SCHOOL_NAME="${form.schoolName}"`,
      `VITE_SCHOOL_DISPLAY_NAME="${form.schoolDisplayName}"`,
      `VITE_SCHOOL_SHORT_NAME="${form.schoolShortName}"`,
      `VITE_SCHOOL_CODE="${code}"`,
      `VITE_SCHOOL_LOCALITY="${form.schoolLocality}"`,
      `VITE_SCHOOL_ADDRESS="${form.schoolAddress}"`,
      `VITE_SCHOOL_PHONE="${form.schoolPhone}"`,
      `VITE_SCHOOL_UPI_NAME="${form.defaultPayeeName}"`,
      `VITE_PWA_SHORT_NAME="${form.pwaShortName}"`,
      `VITE_DEFAULT_LANGUAGE="${form.defaultLanguage || 'en'}"`,
      `VITE_SCHOOL_LAT="${lat}"`,
      `VITE_SCHOOL_LNG="${lng}"`,
      `VITE_SCHOOL_RADIUS_METERS="${radius}"`,
      `VITE_SCHOOL_MAPS_URL="${mapsUrl}"`,
      `VITE_APPS_SCRIPT_URL="${form.defaultScriptUrl}"`,
      `APPS_SCRIPT_URL="${form.defaultScriptUrl}"`,
      `VITE_CLEAN_TEMPLATE="${form.cleanTemplate ? 'true' : 'false'}"`,
      `CLEAN_TEMPLATE="${form.cleanTemplate ? 'true' : 'false'}"`,
      `OWNER_TOOLS="false"`,
      `VITE_APK_APP_NAME="${form.apkAppName}"`,
      `VITE_APK_PACKAGE_ID="${form.apkPackageId}"`,
      `SCHOOL_ID="SCH002"`,
      `MASTER_CONTROL_URL=""`,
      `MASTER_CONTROL_SECRET=""`,
      `LICENSE_PLAN="Trial"`,
      `SUPPORT_NAME="App Admin Support"`,
      `SUPPORT_WHATSAPP=""`,
    ].join('\n');
  }, [form]);

  if (!isOpen) return null;

  const handleField = <K extends keyof SchoolProfileConfig>(key: K, value: SchoolProfileConfig[K]) => {
    if (key === 'schoolLogoUrl') setLogoPreviewError(false);
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatusMsg({
        type: 'error',
        text: isEn ? 'Please select an image file (PNG, JPG or WebP).' : 'कृपया केवल इमेज फ़ाइल (PNG, JPG या WebP) चुनें।',
      });
      return;
    }
    setUploadingLogo(true);
    setStatusMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxSide = 256;
          const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(32, Math.round((img.width || maxSide) * scale));
          const h = Math.max(32, Math.round((img.height || maxSide) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas unavailable');
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const outputType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          const dataUrl =
            outputType === 'image/png'
              ? canvas.toDataURL('image/png')
              : canvas.toDataURL('image/jpeg', 0.86);
          setLogoPreviewError(false);
          setForm((prev) => ({ ...prev, schoolLogoUrl: dataUrl }));
          setStatusMsg({
            type: 'success',
            text: isEn
              ? 'Logo ready. Click "Save Profile" below to apply it to the header.'
              : 'लोगो तैयार है। हेडर पर लगाने के लिए नीचे "प्रोफ़ाइल सेव करें" दबाएं।',
          });
        } catch {
          setStatusMsg({
            type: 'error',
            text: isEn ? 'Could not process this image. Try another file.' : 'इस फ़ोटो को प्रोसेस नहीं कर सके। दूसरी फ़ाइल चुनें।',
          });
        } finally {
          setUploadingLogo(false);
        }
      };
      img.onerror = () => {
        setUploadingLogo(false);
        setStatusMsg({
          type: 'error',
          text: isEn ? 'Invalid image file.' : 'अमान्य इमेज फ़ाइल है।',
        });
      };
      img.src = String(reader.result || '');
    };
    reader.onerror = () => {
      setUploadingLogo(false);
      setStatusMsg({
        type: 'error',
        text: isEn ? 'Failed to read image file.' : 'फ़ाइल पढ़ने में समस्या आई।',
      });
    };
    reader.readAsDataURL(file);
  };

  const handleDetectCurrentGps = () => {
    if (!navigator.geolocation) {
      setStatusMsg({ type: 'error', text: isEn ? 'Browser GPS is not available on this device.' : 'इस डिवाइस में ब्राउज़र GPS उपलब्ध नहीं है।' });
      return;
    }
    setDetectingGps(true);
    setStatusMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setForm((prev) => ({
          ...prev,
          campusLat: lat,
          campusLng: lng,
          campusMapsUrl: `https://www.google.com/maps?q=${lat},${lng}`,
        }));
        setDetectingGps(false);
        setStatusMsg({
          type: 'success',
          text: isEn
            ? `Current GPS location detected: ${lat}, ${lng} (Click Save Profile below)`
            : `वर्तमान GPS लोकेशन प्राप्त हुई: ${lat}, ${lng} (नीचे "प्रोफ़ाइल सेव करें" दबाएं)`,
        });
      },
      (err) => {
        setDetectingGps(false);
        setStatusMsg({
          type: 'error',
          text: isEn
            ? `Could not detect GPS (${err.message}). Please enter manually.`
            : `GPS लोकेशन नहीं मिल सकी (${err.message})। कृपया हाथ से दर्ज करें।`,
        });
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.schoolName.trim()) {
      setStatusMsg({ type: 'error', text: isEn ? 'Please enter the official school name.' : 'कृपया स्कूल का मुख्य नाम दर्ज करें।' });
      return;
    }

    setSaving(true);
    setStatusMsg(null);
    try {
      const cleanCode =
        form.schoolCode
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 12) || 'SCHOOL';
      const lat = Number(form.campusLat) || 30.07152;
      const lng = Number(form.campusLng) || 77.473969;
      const radius = Math.max(50, Number(form.campusRadiusMeters) || 4000);
      const nextMapsUrl =
        form.campusMapsUrl?.trim() || `https://www.google.com/maps?q=${lat},${lng}`;

      const payload: Partial<SchoolProfileConfig> = {
        ...form,
        schoolCode: ownerTools ? cleanCode : activeConfig.schoolCode,
        schoolDisplayName: form.schoolDisplayName.trim() || form.schoolName.trim(),
        schoolShortName: form.schoolShortName.trim() || cleanCode,
        schoolLogoUrl: form.schoolLogoUrl?.trim() || '/icon.svg',
        defaultPayeeName: form.defaultPayeeName.trim() || form.schoolDisplayName.trim() || form.schoolName.trim(),
        pwaShortName: form.pwaShortName.trim() || `${cleanCode} School`,
        campusLat: lat,
        campusLng: lng,
        campusRadiusMeters: radius,
        campusMapsUrl: nextMapsUrl,
        defaultScriptUrl: ownerTools ? form.defaultScriptUrl : activeConfig.defaultScriptUrl,
        cleanTemplate: ownerTools ? form.cleanTemplate : activeConfig.cleanTemplate,
        apkAppName: ownerTools ? form.apkAppName.trim() || `${cleanCode} Driver GPS` : activeConfig.apkAppName,
        apkPackageId: ownerTools
          ? form.apkPackageId.trim() || `com.school.${cleanCode.toLowerCase()}.driver`
          : activeConfig.apkPackageId,
      };

      await saveSchoolConfigToServer(payload, managerName);

      if (ownerTools && payload.defaultScriptUrl && payload.defaultScriptUrl.startsWith('https://script.google.com/macros/s/')) {
        setAppsScriptUrl(payload.defaultScriptUrl);
      }

      await updateSchoolLocation(
        {
          lat,
          lng,
          name: payload.schoolName || form.schoolName,
          address: payload.schoolAddress || form.schoolAddress,
          radiusMeters: radius,
          mapsUrl: nextMapsUrl,
        },
        managerName
      ).catch(() => {});

      setStatusMsg({
        type: 'success',
        text: isEn
          ? 'School profile saved successfully. Updates are live across receipts, QR codes, and notices.'
          : 'स्कूल प्रोफ़ाइल सफलतापूर्वक सेव हो गई। सभी रसीदों, QR कोड व सूचनाओं पर नया नाम तुरंत लागू हो गया है।',
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: err?.message || (isEn ? 'Failed to save. Please try again.' : 'सेव करने में समस्या आई। कृपया पुनः प्रयास करें।'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = async () => {
    clearLocalSchoolConfigOverride();
    const resetCfg = getSchoolConfig();
    setForm(resetCfg);
    setStatusMsg({
      type: 'success',
      text: isEn
        ? 'Local override cleared. Server defaults are applied.'
        : 'लोकल ओवरराइड साफ़ कर दिया गया है। सर्वर डिफ़ॉल्ट लागू हो गए हैं।',
    });
  };

  const handleCopyEnv = async () => {
    try {
      await navigator.clipboard.writeText(vercelEnvSnippet);
      setCopiedEnv(true);
      setTimeout(() => setCopiedEnv(false), 3000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = vercelEnvSnippet;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedEnv(true);
      setTimeout(() => setCopiedEnv(false), 3000);
    }
  };

  const handleCopyMasterScript = async () => {
    try {
      await navigator.clipboard.writeText(MASTER_CONTROL_APPS_SCRIPT_CODE);
      setCopiedMasterScript(true);
      setTimeout(() => setCopiedMasterScript(false), 3000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = MASTER_CONTROL_APPS_SCRIPT_CODE;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedMasterScript(true);
      setTimeout(() => setCopiedMasterScript(false), 3000);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[125] bg-slate-950/75 backdrop-blur-xs flex items-start justify-center p-3 sm:p-5 overflow-y-auto animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl max-w-3xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#0c2340] px-5 py-4 text-white flex items-center justify-between gap-3 shrink-0 border-b border-amber-400/35">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center font-black text-lg shrink-0">
              <i className="fa-solid fa-school-flag" aria-hidden="true"></i>
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-white truncate">
                {ownerTools
                  ? (isEn ? 'School Profile & White-Label Setup' : 'स्कूल प्रोफ़ाइल व व्हाइट-लेबल सेटअप')
                  : (isEn ? 'School Profile Settings' : 'स्कूल प्रोफ़ाइल सेटिंग्स')}
              </h2>
              <p className="text-xs text-amber-200 truncate">
                {ownerTools
                  ? (isEn
                      ? 'Update school name, address, GPS location, Google Script, and Clone guide'
                      : 'स्कूल का नाम, पता, GPS लोकेशन, Google Script और नए स्कूल के लिए क्लोन गाइड')
                  : (isEn
                      ? 'Update school name, address, contact number, and campus GPS location'
                      : 'विद्यालय का नाम, पता, संपर्क नंबर और कैंपस GPS लोकेशन अपडेट करें')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0 transition-colors"
            aria-label={isEn ? 'Close' : 'बंद करें'}
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        {/* Sub-Navigation Tabs (Clone & APK tab visible ONLY in Owner Mode) */}
        {ownerTools && (
          <div className="px-5 pt-3 pb-2 bg-slate-50 border-b border-slate-200 flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'profile'
                  ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-sliders"></i>
              <span>{isEn ? '1. Edit School Profile' : '1. स्कूल नाम व लोकेशन'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('clone')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'clone'
                  ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-clone"></i>
              <span>{isEn ? '2. Deploy for Another School (Clone & APK)' : '2. दूसरे स्कूल में डिप्लॉय करें'}</span>
            </button>
          </div>
        )}

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4 text-xs text-slate-800">
          {statusMsg && (
            <div
              className={`p-3 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
                statusMsg.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              <i
                className={`fa-solid mt-0.5 shrink-0 ${
                  statusMsg.type === 'success' ? 'fa-circle-check text-emerald-600' : 'fa-triangle-exclamation text-rose-600'
                }`}
              ></i>
              <span>{statusMsg.text}</span>
            </div>
          )}

          {(!ownerTools || activeTab === 'profile') ? (
            <form id="school-profile-form" onSubmit={handleSave} className="space-y-4">
              {/* School Logo Upload / URL Card */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center gap-3.5">
                <div className="w-16 h-16 rounded-2xl bg-[#0c2340] border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                  {form.schoolLogoUrl &&
                  form.schoolLogoUrl !== '/icon.svg' &&
                  !logoPreviewError ? (
                    <img
                      src={form.schoolLogoUrl}
                      alt={form.schoolDisplayName || 'School Logo'}
                      referrerPolicy="no-referrer"
                      onError={() => setLogoPreviewError(true)}
                      className="w-full h-full object-cover bg-white"
                    />
                  ) : (
                    <i className="fa-solid fa-shield-halved text-2xl text-amber-300" aria-hidden="true"></i>
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-2">
                  <div>
                    <div className="font-bold text-slate-900 text-xs sm:text-sm">
                      {isEn ? 'School Logo (replaces header shield)' : 'स्कूल लोगो (ऊपर शील्ड आइकन की जगह दिखेगा)'}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {isEn
                        ? 'Upload PNG/JPG from phone or computer, or paste an image link.'
                        : 'फ़ोन या कंप्यूटर से PNG/JPG अपलोड करें, या इमेज लिंक पेस्ट करें।'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={logoFileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleLogoFileChange}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingLogo}
                      onClick={() => logoFileInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-xl bg-[#0c2340] hover:bg-[#13325b] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
                    >
                      <i className={`fa-solid ${uploadingLogo ? 'fa-spinner fa-spin' : 'fa-upload'} text-[11px]`} aria-hidden="true"></i>
                      <span>{uploadingLogo ? (isEn ? 'Preparing...' : 'तैयार हो रहा...') : isEn ? 'Upload Logo' : 'लोगो अपलोड करें'}</span>
                    </button>
                    {form.schoolLogoUrl && form.schoolLogoUrl !== '/icon.svg' && (
                      <button
                        type="button"
                        onClick={() => handleField('schoolLogoUrl', '/icon.svg')}
                        className="px-3 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold cursor-pointer transition-colors"
                      >
                        {isEn ? 'Reset to Shield' : 'हटाएँ'}
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={form.schoolLogoUrl?.startsWith('data:') ? '' : form.schoolLogoUrl === '/icon.svg' ? '' : form.schoolLogoUrl || ''}
                    onChange={(e) => handleField('schoolLogoUrl', e.target.value.trim() || '/icon.svg')}
                    placeholder={
                      form.schoolLogoUrl?.startsWith('data:')
                        ? (isEn ? 'Custom logo uploaded (click Save Profile below)' : 'कस्टम लोगो अपलोड है (नीचे सेव करें दबाएं)')
                        : (isEn ? 'Or paste logo image URL (https://...)' : 'या लोगो इमेज लिंक पेस्ट करें (https://...)')
                    }
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-[11px] font-medium outline-none focus:border-[#0c2340]"
                  />
                </div>
              </div>

              {/* Identity Group */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Official School Name (Uppercase Header)' : 'स्कूल का आधिकारिक नाम'} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.schoolName}
                    onChange={(e) => handleField('schoolName', e.target.value)}
                    placeholder={isEn ? 'e.g. GREEN VALLEY PUBLIC SCHOOL' : 'उदा. ग्रीन वैली पब्लिक स्कूल'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold outline-none focus:border-blue-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Portal & Message Display Name' : 'पोर्टल व मैसेज नाम'}
                  </label>
                  <input
                    type="text"
                    value={form.schoolDisplayName}
                    onChange={(e) => handleField('schoolDisplayName', e.target.value)}
                    placeholder={isEn ? 'e.g. Green Valley Public School' : 'उदा. ग्रीन वैली पब्लिक स्कूल'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold outline-none focus:border-blue-900"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Short Name / Watermark' : 'संक्षिप्त नाम / वॉटरमार्क'}
                  </label>
                  <input
                    type="text"
                    value={form.schoolShortName}
                    onChange={(e) => handleField('schoolShortName', e.target.value)}
                    placeholder={isEn ? 'e.g. G.V.P.S.' : 'उदा. जी.वी.पी.एस.'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold outline-none focus:border-blue-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'School Code (For QR & Storage ID)' : 'स्कूल कोड (QR व स्टोरेज ID के लिए)'}
                  </label>
                  <input
                    type="text"
                    value={form.schoolCode}
                    readOnly={!ownerTools}
                    onChange={(e) => {
                      if (!ownerTools) return;
                      handleField(
                        'schoolCode',
                        e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)
                      );
                    }}
                    placeholder={isEn ? 'e.g. GVPS (A-Z, 0-9 only)' : 'उदा. GVPS (केवल A-Z, 0-9)'}
                    className={`w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold uppercase outline-none ${
                      ownerTools ? 'focus:border-blue-900' : 'bg-slate-100 text-slate-500 cursor-not-allowed'
                    }`}
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Town / City (Locality Subtitle)' : 'कस्बा / शहर'}
                  </label>
                  <input
                    type="text"
                    value={form.schoolLocality}
                    onChange={(e) => handleField('schoolLocality', e.target.value)}
                    placeholder={isEn ? 'e.g. Saharanpur' : 'उदा. सहारनपुर'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 outline-none focus:border-blue-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Contact Phone Number' : 'संपर्क मोबाइल नंबर'}
                  </label>
                  <input
                    type="text"
                    value={form.schoolPhone}
                    onChange={(e) => handleField('schoolPhone', e.target.value)}
                    placeholder={isEn ? 'e.g. 9876543210' : 'उदा. 9876543210'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 tabular-nums outline-none focus:border-blue-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isEn ? 'Full School Address' : 'स्कूल का पूरा पता'}
                </label>
                <input
                  type="text"
                  value={form.schoolAddress}
                  onChange={(e) => handleField('schoolAddress', e.target.value)}
                  placeholder={isEn ? 'Enter complete campus address' : 'पूरा कैंपस पता दर्ज करें'}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 outline-none focus:border-blue-900"
                />
              </div>

              {/* Branding & Payment */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-slate-100">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'UPI / Receipt Default Payee Name' : 'UPI / रसीद प्राप्तकर्ता नाम'}
                  </label>
                  <input
                    type="text"
                    value={form.defaultPayeeName}
                    onChange={(e) => handleField('defaultPayeeName', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 outline-none focus:border-blue-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Mobile Home-Screen Name (PWA)' : 'मोबाइल होम-स्क्रीन नाम'}
                  </label>
                  <input
                    type="text"
                    value={form.pwaShortName}
                    onChange={(e) => handleField('pwaShortName', e.target.value)}
                    placeholder={isEn ? 'Maximum 14 characters' : 'अधिकतम 14 अक्षर'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 outline-none focus:border-blue-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Default Portal Language (First Open)' : 'डिफ़ॉल्ट पोर्टल भाषा'}
                  </label>
                  <select
                    value={form.defaultLanguage || 'en'}
                    onChange={(e) => handleField('defaultLanguage', e.target.value === 'hi' ? 'hi' : 'en')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold outline-none focus:border-blue-900"
                  >
                    <option value="en">{isEn ? 'English (Default for English Medium Schools)' : 'अंग्रेज़ी (English)'}</option>
                    <option value="hi">{isEn ? 'Hindi' : 'हिंदी (डिफ़ॉल्ट)'}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Parent Greeting Style' : 'अभिभावक अभिवादन शैली'}
                  </label>
                  <select
                    value={form.parentGreeting || 'Assalamualaikum, Respected Parent'}
                    onChange={(e) => handleField('parentGreeting', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold outline-none focus:border-blue-900"
                  >
                    <option value="Assalamualaikum, Respected Parent">
                      {isEn ? 'Assalamualaikum, Respected Parent' : 'अस्सलामुअलैकुम, आदरणीय अभिभावक'}
                    </option>
                    <option value="Namaste, Respected Parent">
                      {isEn ? 'Namaste, Respected Parent' : 'नमस्ते, आदरणीय अभिभावक'}
                    </option>
                    <option value="Good Morning, Respected Parent">
                      {isEn ? 'Good Morning, Respected Parent' : 'सुप्रभात, आदरणीय अभिभावक'}
                    </option>
                    <option value="Respected Parent">
                      {isEn ? 'Respected Parent (Standard)' : 'आदरणीय अभिभावक (सामान्य)'}
                    </option>
                  </select>
                </div>
              </div>

              {/* Campus GPS Coordinates */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-900 flex items-center gap-1.5">
                    <i className="fa-solid fa-location-dot text-rose-600"></i>
                    <span>
                      {isEn
                        ? 'Campus GPS Location (For Van Tracking & Staff QR Attendance)'
                        : 'कैंपस GPS लोकेशन (वैन ट्रैकिंग व स्टाफ QR हाजिरी के लिए)'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleDetectCurrentGps}
                    disabled={detectingGps}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <i className={`fa-solid ${detectingGps ? 'fa-spinner fa-spin' : 'fa-crosshairs'}`}></i>
                    <span>
                      {detectingGps
                        ? (isEn ? 'Detecting location...' : 'लोकेशन ली जा रही है...')
                        : (isEn ? 'Fill Current GPS Location' : 'वर्तमान GPS लोकेशन भरें')}
                    </span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {isEn ? 'Latitude' : 'अक्षांश (Latitude)'}
                    </label>
                    <input
                      type="number"
                      step="0.000001"
                      value={form.campusLat}
                      onChange={(e) => handleField('campusLat', parseFloat(e.target.value) || 0)}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono tabular-nums bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {isEn ? 'Longitude' : 'देशांतर (Longitude)'}
                    </label>
                    <input
                      type="number"
                      step="0.000001"
                      value={form.campusLng}
                      onChange={(e) => handleField('campusLng', parseFloat(e.target.value) || 0)}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono tabular-nums bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {isEn ? 'Radius (Meters)' : 'दायरा (मीटर)'}
                    </label>
                    <input
                      type="number"
                      min={50}
                      max={20000}
                      value={form.campusRadiusMeters}
                      onChange={(e) => handleField('campusRadiusMeters', parseInt(e.target.value, 10) || 4000)}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono tabular-nums bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Google Apps Script URL + Clean Mode (Owner Mode only) */}
              {ownerTools && (
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      {isEn ? 'Master Google Apps Script Web App URL' : 'मास्टर Google Apps Script Web App URL'}
                    </label>
                    <input
                      type="url"
                      value={form.defaultScriptUrl}
                      onChange={(e) => handleField('defaultScriptUrl', e.target.value)}
                      placeholder="https://script.google.com/macros/s/.../exec"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-[11px] outline-none focus:border-blue-900"
                    />
                  </div>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(form.cleanTemplate)}
                      onChange={(e) => handleField('cleanTemplate', e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-[#0c2340] rounded cursor-pointer shrink-0"
                    />
                    <span>
                      <strong className="text-slate-900 block">
                        {isEn ? 'Clean Template Mode (Empty Start for New Schools)' : 'क्लीन टेम्पलेट मोड (नए स्कूल के लिए खाली शुरुआत)'}
                      </strong>
                      <span className="text-[11px] text-slate-600">
                        {isEn
                          ? 'When enabled, sample route/van/bus numbers (like 121212) stay hidden — only real data from this school Google Sheet is shown.'
                          : 'इसे चालू रखने पर पुराने सैंपल रूट/वैन/बस नंबर (जैसे 121212) अपने आप नहीं दिखेंगे — केवल इसी स्कूल की Google Sheet का असली डेटा दिखेगा।'}
                      </span>
                    </span>
                  </label>
                </div>
              )}
            </form>
          ) : (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 space-y-2">
                <div className="font-extrabold text-indigo-950 flex items-center gap-2">
                  <i className="fa-solid fa-layer-group text-indigo-600"></i>
                  <span>
                    {isEn
                      ? 'How to set up a separate app & storage for a new school?'
                      : 'नए स्कूल के लिए अलग ऐप व स्टोरेज कैसे सेट करें?'}
                  </span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[11px] text-indigo-900 leading-relaxed">
                  {isEn ? (
                    <>
                      <li>
                        <strong>Data Storage (Google Sheet):</strong> Create a blank Google Sheet in the new school Google account, paste the full <code>Code.gs</code> from <em>Sheet &amp; Script Setup</em>, deploy it, and copy the new Web App URL.
                      </li>
                      <li>
                        <strong>Separate Website (Vercel):</strong> Deploy this repository from GitHub to a new Vercel project and paste the <strong>Environment Variables</strong> below so name, address, GPS, and storage stay isolated for the new school.
                      </li>
                      <li>
                        <strong>Driver GPS APK:</strong> Run <em>Actions → Build Driver Background GPS APK</em> in GitHub with the new school name, live server URL, and Package ID.
                      </li>
                    </>
                  ) : (
                    <>
                      <li>
                        <strong>डेटा स्टोरेज (Google Sheet):</strong> नए स्कूल के Google अकाउंट में एक नई खाली Google Sheet बनाएं, <em>Sheet &amp; Script Setup</em> से पूरा <code>Code.gs</code> कॉपी-पेस्ट करके डिप्लॉय करें और नया Web App URL प्राप्त करें।
                      </li>
                      <li>
                        <strong>अलग वेबसाइट (Vercel):</strong> इसी कोड को GitHub से नए Vercel प्रोजेक्ट में डिप्लॉय करें और नीचे दिए गए <strong>Environment Variables</strong> पेस्ट करें — इससे नाम, पता, GPS और स्टोरेज अपने आप नए स्कूल के लिए अलग हो जाएंगे।
                      </li>
                      <li>
                        <strong>ड्राइवर GPS APK:</strong> GitHub Repository के <em>Actions → Build Driver Background GPS APK</em> में नए स्कूल का नाम, लाइव सर्वर URL और Package ID डालकर नया APK बनाएं।
                      </li>
                    </>
                  )}
                </ol>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Driver APK App Name' : 'ड्राइवर APK ऐप नाम'}
                  </label>
                  <input
                    type="text"
                    value={form.apkAppName}
                    onChange={(e) => handleField('apkAppName', e.target.value)}
                    placeholder={isEn ? 'e.g. GVPS Driver GPS' : 'उदा. GVPS Driver GPS'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold outline-none focus:border-blue-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Android Package ID' : 'Android पैकेज ID'}
                  </label>
                  <input
                    type="text"
                    value={form.apkPackageId}
                    onChange={(e) => handleField('apkPackageId', e.target.value)}
                    placeholder={isEn ? 'e.g. com.school.gvps.driver' : 'उदा. com.school.gvps.driver'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono outline-none focus:border-blue-900"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-bold text-slate-800">
                    {isEn ? 'Vercel / .env Variables (1-Click Copy)' : 'Vercel / .env वेरिएबल्स (1-क्लिक कॉपी)'}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyEnv}
                    className="px-3 py-1.5 rounded-lg bg-[#0c2340] hover:bg-[#13315c] text-amber-300 font-bold text-[11px] flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className={`fa-solid ${copiedEnv ? 'fa-check text-emerald-300' : 'fa-copy'}`}></i>
                    <span>
                      {copiedEnv
                        ? (isEn ? 'Copied!' : 'कॉपी हो गया!')
                        : (isEn ? 'Copy Environment Variables' : 'वेरिएबल्स कॉपी करें')}
                    </span>
                  </button>
                </div>
                <pre className="p-3.5 rounded-2xl bg-slate-950 text-emerald-300 font-mono text-[11px] overflow-x-auto leading-relaxed border border-slate-800 select-all">
                  {vercelEnvSnippet}
                </pre>
              </div>

              {/* Master Control Sheet Script (Owner Only) */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
                      <i className="fa-solid fa-shield-halved text-amber-600"></i>
                      <span>
                        {isEn
                          ? 'Master Control Sheet Setup (App Owner Only)'
                          : 'मास्टर कंट्रोल शीट सेटअप (केवल ऐप ओनर के लिए)'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {isEn
                        ? 'Create a Master Sheet in your personal Google Drive to toggle Trial, Expiry, and 5 Pro packages for any school in one click.'
                        : 'अपने निजी Google Drive में एक Master Sheet बनाकर किसी भी स्कूल का ट्रायल, एक्सपायरी और 5 प्रो पैकेज 1-क्लिक से चालू/बंद करें।'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyMasterScript}
                    className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#0c2340] font-bold text-[11px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <i className={`fa-solid ${copiedMasterScript ? 'fa-check text-emerald-700' : 'fa-copy'}`}></i>
                    <span>
                      {copiedMasterScript
                        ? (isEn ? 'Master Script Copied!' : 'मास्टर स्क्रिप्ट कॉपी हो गई!')
                        : (isEn ? 'Copy Master Control Script' : 'मास्टर कंट्रोल स्क्रिप्ट कॉपी करें')}
                    </span>
                  </button>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-700 leading-relaxed">
                  {isEn ? (
                    <>
                      <li>Open a blank Sheet in your Drive → paste the copied code inside <em>Extensions → Apps Script</em>.</li>
                      <li>Run <code>setupMasterControlSheet</code> once (this creates the <code>Schools_Control</code> tab).</li>
                      <li>Click <em>Deploy → New deployment → Web app (Anyone)</em> and set the URL in Vercel <code>MASTER_CONTROL_URL</code> (along with <code>SCHOOL_ID</code>).</li>
                    </>
                  ) : (
                    <>
                      <li>अपने Drive में नई खाली शीट खोलें → <em>Extensions → Apps Script</em> में ऊपर कॉपी किया गया कोड पेस्ट करें।</li>
                      <li><code>setupMasterControlSheet</code> फ़ंक्शन को 1 बार रन करें (इससे <code>Schools_Control</code> टैब बन जाएगी)।</li>
                      <li><em>Deploy → New deployment → Web app (Anyone)</em> करके URL को Vercel के <code>MASTER_CONTROL_URL</code> में डालें (और <code>SCHOOL_ID</code> सेट करें)।</li>
                    </>
                  )}
                </ol>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={handleResetDefaults}
            className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs cursor-pointer"
          >
            {isEn ? 'Reset Defaults' : 'डिफ़ॉल्ट रीसेट करें'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs cursor-pointer"
            >
              {isEn ? 'Close' : 'बंद करें'}
            </button>
            {(!ownerTools || activeTab === 'profile') && (
              <button
                type="submit"
                form="school-profile-form"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
              >
                <i className={`fa-solid ${saving ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`}></i>
                <span>
                  {saving
                    ? (isEn ? 'Saving...' : 'सेव हो रहा है...')
                    : (isEn ? 'Save Profile' : 'प्रोफ़ाइल सेव करें')}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SchoolProfileSettingsModal;
