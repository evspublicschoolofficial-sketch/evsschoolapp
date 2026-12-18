import React, { useEffect, useMemo, useState } from 'react';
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
  const activeConfig = useSchoolConfig();
  const ownerTools = isOwnerToolsEnabled(activeConfig);
  const [form, setForm] = useState<SchoolProfileConfig>(activeConfig);
  const [activeTab, setActiveTab] = useState<'profile' | 'clone'>('profile');
  const [saving, setSaving] = useState(false);
  const [detectingGps, setDetectingGps] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedEnv, setCopiedEnv] = useState(false);
  const [copiedMasterScript, setCopiedMasterScript] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setForm(getSchoolConfig());
      setActiveTab('profile');
      setStatusMsg(null);
      setCopiedEnv(false);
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
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleDetectCurrentGps = () => {
    if (!navigator.geolocation) {
      setStatusMsg({ type: 'error', text: 'इस डिवाइस में ब्राउज़र GPS उपलब्ध नहीं है।' });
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
          text: `वर्तमान GPS लोकेशन प्राप्त हुई: ${lat}, ${lng} (सेव करने के लिए नीचे "Save Profile" दबाएं)`,
        });
      },
      (err) => {
        setDetectingGps(false);
        setStatusMsg({
          type: 'error',
          text: `GPS लोकेशन नहीं मिल सकी (${err.message}). कृपया अक्षांश/देशांतर हाथ से दर्ज करें।`,
        });
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.schoolName.trim()) {
      setStatusMsg({ type: 'error', text: 'कृपया स्कूल का मुख्य नाम (School Name) दर्ज करें।' });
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
        text: 'स्कूल प्रोफ़ाइल व ब्रांडिंग सफलतापूर्वक सेव हो गई! पूरे पोर्टल, रसीदों, QR कोड व सूचनाओं पर नया नाम तुरंत लागू हो गया है।',
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: err?.message || 'सेव करने में समस्या आई। कृपया पुनः प्रयास करें।',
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
      text: 'लोकल ओवरराइड साफ़ कर दिया गया है (Environment / Server डिफ़ॉल्ट लागू)।',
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
        <div className="bg-gradient-to-r from-[#0c2340] via-[#13315c] to-[#1e3a8a] px-5 py-4 text-white flex items-center justify-between gap-3 shrink-0 border-b-4 border-amber-400">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center font-black text-lg shrink-0">
              <i className="fa-solid fa-school-flag" aria-hidden="true"></i>
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-white truncate">
                {ownerTools ? 'स्कूल प्रोफ़ाइल व व्हाइट-लेबल सेटअप' : 'स्कूल प्रोफ़ाइल सेटिंग्स'}
              </h2>
              <p className="text-xs text-amber-200 truncate">
                {ownerTools
                  ? 'स्कूल का नाम, पता, GPS लोकेशन, Google Script और नए स्कूल के लिए Clone गाइड'
                  : 'विद्यालय का नाम, पता, संपर्क नंबर और कैंपस GPS लोकेशन अपडेट करें'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0 transition-colors"
            aria-label="Close"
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
              <span>1. स्कूल नाम व लोकेशन (Edit Profile)</span>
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
              <span>2. दूसरे स्कूल में Deploy करें (Clone &amp; APK)</span>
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
              {/* Identity Group */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    स्कूल का आधिकारिक नाम (Uppercase Header) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.schoolName}
                    onChange={(e) => handleField('schoolName', e.target.value)}
                    placeholder="उदा. GREEN VALLEY PUBLIC SCHOOL"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold outline-none focus:border-blue-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    पोर्टल व मैसेज नाम (Display Name)
                  </label>
                  <input
                    type="text"
                    value={form.schoolDisplayName}
                    onChange={(e) => handleField('schoolDisplayName', e.target.value)}
                    placeholder="उदा. Green Valley Public School"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold outline-none focus:border-blue-900"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    संक्षिप्त नाम / वॉटरमार्क (Short Name)
                  </label>
                  <input
                    type="text"
                    value={form.schoolShortName}
                    onChange={(e) => handleField('schoolShortName', e.target.value)}
                    placeholder="उदा. G.V.P.S."
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold outline-none focus:border-blue-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    स्कूल कोड (QR व Storage ID के लिए)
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
                    placeholder="उदा. GVPS (केवल A-Z, 0-9)"
                    className={`w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold uppercase outline-none ${
                      ownerTools ? 'focus:border-blue-900' : 'bg-slate-100 text-slate-500 cursor-not-allowed'
                    }`}
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    कस्बा / शहर (Locality Subtitle)
                  </label>
                  <input
                    type="text"
                    value={form.schoolLocality}
                    onChange={(e) => handleField('schoolLocality', e.target.value)}
                    placeholder="उदा. Saharanpur"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 outline-none focus:border-blue-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    मोबाइल नंबर (Contact Phone)
                  </label>
                  <input
                    type="text"
                    value={form.schoolPhone}
                    onChange={(e) => handleField('schoolPhone', e.target.value)}
                    placeholder="उदा. 9876543210"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 tabular-nums outline-none focus:border-blue-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  पूरा पता (Full School Address)
                </label>
                <input
                  type="text"
                  value={form.schoolAddress}
                  onChange={(e) => handleField('schoolAddress', e.target.value)}
                  placeholder="पूरा कैंपस पता दर्ज करें"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 outline-none focus:border-blue-900"
                />
              </div>

              {/* Branding & Payment */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-slate-100">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    UPI / रसीद प्राप्तकर्ता नाम (Default Payee)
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
                    मोबाइल होम-स्क्रीन नाम (PWA Short Name)
                  </label>
                  <input
                    type="text"
                    value={form.pwaShortName}
                    onChange={(e) => handleField('pwaShortName', e.target.value)}
                    placeholder="अधिकतम 14 अक्षर"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 outline-none focus:border-blue-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    डिफ़ॉल्ट पोर्टल भाषा (Default Language on First Open)
                  </label>
                  <select
                    value={form.defaultLanguage || 'en'}
                    onChange={(e) => handleField('defaultLanguage', e.target.value === 'hi' ? 'hi' : 'en')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold outline-none focus:border-blue-900"
                  >
                    <option value="en">English (Default for English Medium Schools)</option>
                    <option value="hi">हिंदी (Hindi Default)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    अभिभावक अभिवादन (Parent Greeting Style)
                  </label>
                  <select
                    value={form.parentGreeting || 'Assalamualaikum, Respected Parent'}
                    onChange={(e) => handleField('parentGreeting', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold outline-none focus:border-blue-900"
                  >
                    <option value="Assalamualaikum, Respected Parent">Assalamualaikum, Respected Parent</option>
                    <option value="Namaste, Respected Parent">Namaste, Respected Parent (नमस्ते)</option>
                    <option value="Good Morning, Respected Parent">Good Morning, Respected Parent</option>
                    <option value="Respected Parent">Respected Parent (सामान्य)</option>
                  </select>
                </div>
              </div>

              {/* Campus GPS Coordinates */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-900 flex items-center gap-1.5">
                    <i className="fa-solid fa-location-dot text-rose-600"></i>
                    <span>कैंपस GPS लोकेशन (वैन ट्रैकिंग व स्टाफ QR हाजिरी के लिए)</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleDetectCurrentGps}
                    disabled={detectingGps}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <i className={`fa-solid ${detectingGps ? 'fa-spinner fa-spin' : 'fa-crosshairs'}`}></i>
                    <span>{detectingGps ? 'लोकेशन ली जा रही है...' : 'वर्तमान GPS लोकेशन भरें'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">Latitude</label>
                    <input
                      type="number"
                      step="0.000001"
                      value={form.campusLat}
                      onChange={(e) => handleField('campusLat', parseFloat(e.target.value) || 0)}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono tabular-nums bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">Longitude</label>
                    <input
                      type="number"
                      step="0.000001"
                      value={form.campusLng}
                      onChange={(e) => handleField('campusLng', parseFloat(e.target.value) || 0)}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono tabular-nums bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">Radius (Meters)</label>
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
                      मास्टर Google Apps Script Web App URL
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
                        Clean Template Mode (नए स्कूल के लिए खाली शुरुआत)
                      </strong>
                      <span className="text-[11px] text-slate-600">
                        इसे चालू रखने पर पुराने सैंपल रूट/वैन/बस नंबर (जैसे 121212) अपने आप नहीं दिखेंगे — केवल इसी स्कूल की Google Sheet का असली डेटा दिखेगा।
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
                  <span>नए स्कूल के लिए अलग ऐप व स्टोरेज कैसे सेट करें?</span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[11px] text-indigo-900 leading-relaxed">
                  <li>
                    <strong>डेटा स्टोरेज (Google Sheet):</strong> नए स्कूल के Google अकाउंट में एक नई खाली Google Sheet बनाएं, <em>Sheet &amp; Script Setup</em> से पूरा <code>Code.gs</code> कॉपी-पेस्ट करके Deploy करें और नया Web App URL प्राप्त करें।
                  </li>
                  <li>
                    <strong>अलग वेबसाइट (Vercel):</strong> इसी कोड को GitHub से नए Vercel प्रोजेक्ट में Deploy करें और नीचे दिए गए <strong>Environment Variables</strong> पेस्ट करें — इससे नाम, पता, GPS और स्टोरेज अपने आप नए स्कूल के लिए अलग हो जाएंगे।
                  </li>
                  <li>
                    <strong>Driver GPS APK:</strong> GitHub Repository के <em>Actions → Build Driver Background GPS APK</em> में नए स्कूल का नाम, Live Server URL और Package ID डालकर नया APK बनाएं।
                  </li>
                </ol>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Driver APK App Name</label>
                  <input
                    type="text"
                    value={form.apkAppName}
                    onChange={(e) => handleField('apkAppName', e.target.value)}
                    placeholder="उदा. GVPS Driver GPS"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold outline-none focus:border-blue-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Android Package ID</label>
                  <input
                    type="text"
                    value={form.apkPackageId}
                    onChange={(e) => handleField('apkPackageId', e.target.value)}
                    placeholder="उदा. com.school.gvps.driver"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono outline-none focus:border-blue-900"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-bold text-slate-800">
                    Vercel / `.env` Variables (1-Click Copy)
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyEnv}
                    className="px-3 py-1.5 rounded-lg bg-[#0c2340] hover:bg-[#13315c] text-amber-300 font-bold text-[11px] flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className={`fa-solid ${copiedEnv ? 'fa-check text-emerald-300' : 'fa-copy'}`}></i>
                    <span>{copiedEnv ? 'कॉपी हो गया! ✓' : 'Environment Variables कॉपी करें'}</span>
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
                      <span>Master Control Sheet Setup (केवल App Owner के लिए)</span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      अपने निजी Google Drive में एक Master Sheet बनाकर किसी भी स्कूल का Trial, Expiry और 5 Pro पैकेज 1-क्लिक से ON/OFF करें।
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyMasterScript}
                    className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#0c2340] font-bold text-[11px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <i className={`fa-solid ${copiedMasterScript ? 'fa-check text-emerald-700' : 'fa-copy'}`}></i>
                    <span>{copiedMasterScript ? 'Master Script कॉपी हो गया! ✓' : 'Master Control Script कॉपी करें'}</span>
                  </button>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-700 leading-relaxed">
                  <li>अपने Drive में नई खाली Sheet खोलें → <em>Extensions → Apps Script</em> में ऊपर कॉपी किया गया कोड पेस्ट करें।</li>
                  <li><code>setupMasterControlSheet</code> फ़ंक्शन को 1 बार Run करें (इससे <code>Schools_Control</code> टैब बन जाएगी)।</li>
                  <li><em>Deploy → New deployment → Web app (Anyone)</em> करके URL को Vercel के <code>MASTER_CONTROL_URL</code> में डालें (और <code>SCHOOL_ID</code> सेट करें)।</li>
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
            डिफ़ॉल्ट रीसेट करें
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs cursor-pointer"
            >
              बंद करें
            </button>
            {(!ownerTools || activeTab === 'profile') && (
              <button
                type="submit"
                form="school-profile-form"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
              >
                <i className={`fa-solid ${saving ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`}></i>
                <span>{saving ? 'सेव हो रहा है...' : 'प्रोफ़ाइल सेव करें (Save)'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SchoolProfileSettingsModal;
