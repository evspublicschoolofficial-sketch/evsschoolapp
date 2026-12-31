import React, { useEffect, useState } from 'react';
import { emitFloatingToast } from './FloatingToast';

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

const DEMO_PROMPT_DISMISS_KEY = 'demo_callback_prompt_dismissed_v1';

export const DemoSandboxBar: React.FC<DemoSandboxBarProps> = ({
  currentLang,
  onStartRealTrial,
}) => {
  const isEn = currentLang === 'en';
  const [confirming, setConfirming] = useState(false);
  const [leadOpen, setLeadOpen] = useState(false);
  const [showSoftInvite, setShowSoftInvite] = useState(false);
  const [leadSubmitted, setLeadSubmitted] = useState(false);
  const [leadBusy, setLeadBusy] = useState(false);
  const [leadError, setLeadError] = useState<string | null>(null);

  const [schoolName, setSchoolName] = useState('');
  const [contactName, setContactName] = useState('');
  const [role, setRole] = useState('Principal');
  const [phone, setPhone] = useState('');
  const [altPhone, setAltPhone] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    try {
      if (sessionStorage.getItem(DEMO_PROMPT_DISMISS_KEY) === '1') return;
    } catch {}
    const timer = window.setTimeout(() => {
      setShowSoftInvite(true);
    }, 18000);
    return () => window.clearTimeout(timer);
  }, []);

  const dismissSoftInvite = () => {
    setShowSoftInvite(false);
    try {
      sessionStorage.setItem(DEMO_PROMPT_DISMISS_KEY, '1');
    } catch {}
  };

  const handleResetDemo = () => {
    try {
      for (const k of DEMO_LOCAL_KEYS) localStorage.removeItem(k);
    } catch {}
    window.location.reload();
  };

  const openLeadModal = () => {
    dismissSoftInvite();
    setLeadError(null);
    setLeadSubmitted(false);
    setLeadOpen(true);
  };

  const handleLeadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLeadError(null);
    const cleanPhone = phone.replace(/\D/g, '').slice(-10);
    if (!schoolName.trim() || !contactName.trim() || cleanPhone.length < 10) {
      setLeadError(
        isEn
          ? 'Please enter school name, your name, and a valid 10-digit mobile number.'
          : 'कृपया स्कूल का नाम, अपना नाम और 10 अंकों का मोबाइल नंबर दर्ज करें।'
      );
      return;
    }
    setLeadBusy(true);
    try {
      const res = await fetch('/api/saas/demo-lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schoolName: schoolName.trim(),
          contactName: contactName.trim(),
          role,
          phone: cleanPhone,
          altPhone: altPhone.replace(/\D/g, '').slice(-10),
          email: email.trim(),
          city: city.trim(),
          note: note.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setLeadSubmitted(true);
        emitFloatingToast(
          isEn
            ? 'Callback request saved! Our team will reach out shortly.'
            : 'आपका कॉलबैक अनुरोध सेव हो गया है! हमारी टीम जल्द संपर्क करेगी।',
          'success'
        );
        setSchoolName('');
        setContactName('');
        setPhone('');
        setAltPhone('');
        setEmail('');
        setCity('');
        setNote('');
      } else {
        setLeadError(data?.error || (isEn ? 'Could not submit request.' : 'अनुरोध सेव नहीं हो पाया।'));
      }
    } catch {
      setLeadError(isEn ? 'Network error. Please try again.' : 'नेटवर्क त्रुटि, कृपया पुनः प्रयास करें।');
    } finally {
      setLeadBusy(false);
    }
  };

  return (
    <>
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

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap">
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
            onClick={openLeadModal}
            className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white font-extrabold cursor-pointer flex items-center gap-1 shadow-sm"
          >
            <i className="fa-solid fa-phone-volume text-[10px]"></i>
            <span>{isEn ? 'Request Callback' : 'कॉलबैक / मदद'}</span>
          </button>
          <button
            type="button"
            onClick={onStartRealTrial}
            className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#0c2340] font-extrabold cursor-pointer"
          >
            {isEn ? 'Start 14-Day Real Trial' : '14 दिन का असली ट्रायल'}
          </button>
        </div>
      </div>

      {/* Gentle 1-time non-blocking invite card for Demo visitors */}
      {showSoftInvite && !leadOpen && (
        <div className="no-print fixed bottom-4 right-4 z-[130] w-[calc(100vw-32px)] max-w-sm bg-white rounded-2xl border-2 border-indigo-200 shadow-2xl p-4 space-y-2.5 animate-fadeIn">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-black text-[#0c2340] flex items-center gap-1.5">
                <i className="fa-solid fa-headset text-emerald-600"></i>
                <span>{isEn ? 'Want a Guided Setup Call?' : 'अपने स्कूल के नाम से डेमो चाहते हैं?'}</span>
              </div>
              <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                {isEn
                  ? 'Share your mobile number and our team will call you to set up your school in 10 minutes.'
                  : 'अपना मोबाइल नंबर छोड़ें — हमारी टीम 10 मिनट में आपका पूरा स्कूल सेटअप करवा देगी।'}
              </p>
            </div>
            <button
              type="button"
              onClick={dismissSoftInvite}
              aria-label={isEn ? 'Dismiss' : 'बंद करें'}
              className="w-6 h-6 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer shrink-0"
            >
              <i className="fa-solid fa-xmark text-xs"></i>
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openLeadModal}
              className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
            >
              {isEn ? 'Book Free Callback' : 'फ्री कॉलबैक बुक करें'}
            </button>
            <button
              type="button"
              onClick={dismissSoftInvite}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
            >
              {isEn ? 'Later' : 'अभी नहीं'}
            </button>
          </div>
        </div>
      )}

      {/* Demo Callback / Lead Capture Modal */}
      {leadOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLeadOpen(false);
          }}
          className="no-print fixed inset-0 z-[180] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fadeIn"
        >
          <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
            <div className="bg-[#0c2340] px-5 py-4 text-white flex items-center justify-between gap-3 border-b-4 border-amber-400">
              <div>
                <h3 className="text-base font-extrabold text-amber-300 flex items-center gap-2">
                  <i className="fa-solid fa-phone-volume"></i>
                  <span>{isEn ? 'Request Free Setup Call' : 'फ्री डेमो व कॉलबैक अनुरोध'}</span>
                </h3>
                <p className="text-[11px] text-blue-100 mt-0.5">
                  {isEn
                    ? 'Leave your contact so we can help your school get started.'
                    : 'अपनी जानकारी लिखें ताकि हम सीधे प्रिंसिपल/मैनेजर से संपर्क कर सकें।'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLeadOpen(false)}
                className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div className="p-5 overflow-y-auto">
              {leadSubmitted ? (
                <div className="text-center py-4 space-y-3">
                  <div className="w-14 h-14 mx-auto rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-2xl">
                    <i className="fa-solid fa-check"></i>
                  </div>
                  <h4 className="text-base font-black text-emerald-900">
                    {isEn ? 'Thank you! Request Received' : 'धन्यवाद! आपका अनुरोध मिल गया है'}
                  </h4>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {isEn
                      ? 'Our team will contact you shortly on your mobile number.'
                      : 'हमारी टीम जल्द ही आपके मोबाइल नंबर पर संपर्क करेगी।'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setLeadOpen(false)}
                    className="px-5 py-2.5 rounded-xl bg-[#0c2340] text-amber-300 text-xs font-extrabold cursor-pointer"
                  >
                    {isEn ? 'Continue Demo' : 'डेमो जारी रखें'}
                  </button>
                </div>
              ) : (
                <form onSubmit={handleLeadSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-slate-800">
                  {leadError && (
                    <div className="sm:col-span-2 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
                      {leadError}
                    </div>
                  )}
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isEn ? 'School Name *' : 'स्कूल का नाम *'}
                    </label>
                    <input
                      required
                      value={schoolName}
                      onChange={(e) => setSchoolName(e.target.value)}
                      placeholder={isEn ? 'e.g. Saraswati Vidya Mandir' : 'जैसे: सरस्वती विद्या मंदिर'}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isEn ? 'Your Name *' : 'आपका नाम *'}
                    </label>
                    <input
                      required
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder={isEn ? 'Principal / Manager Name' : 'प्रिंसिपल / मैनेजर नाम'}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isEn ? 'Role / Designation' : 'पद'}
                    </label>
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="Principal">Principal (प्रिंसिपल)</option>
                      <option value="Director">Director (डायरेक्टर)</option>
                      <option value="Manager">Manager (मैनेजर)</option>
                      <option value="Owner">Owner (मालिक)</option>
                      <option value="Office Admin">Office Admin (कार्यालय)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isEn ? 'Mobile Number (10 digits) *' : 'मुख्य मोबाइल (10 अंक) *'}
                    </label>
                    <input
                      required
                      maxLength={10}
                      inputMode="numeric"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                      placeholder="98XXXXXXXX"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isEn ? 'Alternate Number (optional)' : 'अल्टरनेटिव नंबर (वैकल्पिक)'}
                    </label>
                    <input
                      maxLength={10}
                      inputMode="numeric"
                      value={altPhone}
                      onChange={(e) => setAltPhone(e.target.value.replace(/\D/g, ''))}
                      placeholder="98XXXXXXXX"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isEn ? 'Gmail / Email (optional)' : 'जीमेल / ईमेल (वैकल्पिक)'}
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="school@gmail.com"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isEn ? 'City / District' : 'शहर / ज़िला'}
                    </label>
                    <input
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder={isEn ? 'e.g. Meerut, UP' : 'जैसे: मेरठ, उ.प्र.'}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isEn ? 'Anything specific you need? (optional)' : 'कोई विशेष जानकारी / छात्रों की संख्या (वैकल्पिक)'}
                    </label>
                    <textarea
                      rows={2}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder={isEn ? 'e.g. 250 students, need fees + van GPS' : 'जैसे: ~250 छात्र, फीस + वैन GPS चाहिए'}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2 pt-1 flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={leadBusy}
                      className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm cursor-pointer disabled:opacity-60"
                    >
                      {leadBusy
                        ? isEn ? 'Submitting...' : 'भेजा जा रहा है...'
                        : isEn ? 'Request Callback' : 'कॉलबैक अनुरोध भेजें'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLeadOpen(false)}
                      className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                    >
                      {isEn ? 'Close' : 'बंद करें'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
