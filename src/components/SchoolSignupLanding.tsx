import React, { useEffect, useState } from 'react';
import { setStoredStaffToken } from '../utils/feeRecoveryHelper';

interface SchoolSignupLandingProps {
  initialRefCode?: string;
  onExitToPortal: () => void;
  onSignedIn?: (session: { schoolId: string; schoolName: string }) => void;
}

export function isReferralSignupUrl(): { active: boolean; refCode: string } {
  try {
    const params = new URLSearchParams(window.location.search);
    const refCode = String(params.get('ref') || params.get('referral') || '')
      .trim()
      .toUpperCase()
      .slice(0, 24);
    const signupFlag = String(params.get('signup') || params.get('onboarding') || '')
      .trim()
      .toLowerCase();
    const path = String(window.location.pathname || '').replace(/\/+$/, '').toLowerCase();
    const active =
      Boolean(refCode) ||
      signupFlag === '1' ||
      signupFlag === 'true' ||
      signupFlag === 'yes' ||
      path === '/signup' ||
      path === '/register';
    return { active, refCode };
  } catch {
    return { active: false, refCode: '' };
  }
}

export const SchoolSignupLanding: React.FC<SchoolSignupLandingProps> = ({
  initialRefCode = '',
  onExitToPortal,
  onSignedIn,
}) => {
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [lang, setLang] = useState<'hi' | 'en'>('hi');

  // Signup state
  const [schoolName, setSchoolName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [city, setCity] = useState('');
  const [email, setEmail] = useState('');
  const [referralCode, setReferralCode] = useState(initialRefCode);
  const [showManualRef, setShowManualRef] = useState(false);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [fallbackResult, setFallbackResult] = useState<any>(null);

  // Returning school login state
  const [loginId, setLoginId] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [showLoginPass, setShowLoginPass] = useState(false);

  useEffect(() => {
    const prevTitle = document.title;
    document.title =
      mode === 'signup'
        ? lang === 'hi'
          ? 'School ERP — नया स्कूल रजिस्ट्रेशन'
          : 'School ERP — School Registration'
        : lang === 'hi'
        ? 'School ERP — स्कूल लॉगिन'
        : 'School ERP — School Login';
    return () => {
      document.title = prevTitle;
    };
  }, [lang, mode]);

  useEffect(() => {
    if (initialRefCode) setReferralCode(initialRefCode);
  }, [initialRefCode]);

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const cleanPhone = phone.replace(/\D/g, '').slice(-10);
    if (!schoolName.trim() || !ownerName.trim() || cleanPhone.length < 10) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया स्कूल का नाम, अपना नाम और 10 अंकों का सही मोबाइल नंबर दर्ज करें।'
          : 'Please enter school name, principal/owner name, and a 10-digit mobile number.'
      );
      return;
    }
    if (password.length < 6) {
      setErrorMsg(
        lang === 'hi'
          ? 'पासवर्ड कम से कम 6 अक्षर का होना चाहिए।'
          : 'Password must be at least 6 characters long.'
      );
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg(
        lang === 'hi'
          ? 'दोनों पासवर्ड एक जैसे नहीं हैं।'
          : 'Both passwords must match.'
      );
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/saas/signup', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({
          schoolName: schoolName.trim(),
          ownerName: ownerName.trim(),
          phone: cleanPhone,
          password,
          city: city.trim(),
          email: email.trim(),
          referralCode: referralCode.trim().toUpperCase(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.tenant) {
        if (data.staffToken) {
          setStoredStaffToken(String(data.staffToken));
          if (onSignedIn) {
            onSignedIn({
              schoolId: String(data.tenant.schoolId),
              schoolName: String(data.tenant.schoolName),
            });
            return;
          }
        }
        setFallbackResult(data);
      } else {
        setErrorMsg(
          data?.error ||
            (lang === 'hi'
              ? 'रजिस्ट्रेशन पूरा नहीं हो सका। कृपया पुनः प्रयास करें।'
              : 'Could not complete registration. Please try again.')
        );
      }
    } catch {
      setErrorMsg(
        lang === 'hi' ? 'नेटवर्क समस्या आ गई। कृपया दोबारा कोशिश करें।' : 'Network error. Please try again.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!loginId.trim() || !loginPass.trim()) {
      setErrorMsg(
        lang === 'hi' ? 'कृपया मोबाइल नंबर और पासवर्ड भरें।' : 'Please enter your mobile number and password.'
      );
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth/staff-session', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({
          username: loginId.trim(),
          mobile: loginId.trim(),
          password: loginPass.trim(),
          portalType: 'manager',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.staffToken) {
        setStoredStaffToken(String(data.staffToken));
        if (data.isTenant && data.schoolId && onSignedIn) {
          onSignedIn({ schoolId: String(data.schoolId), schoolName: String(data.schoolName || '') });
          return;
        }
        onExitToPortal();
      } else {
        setErrorMsg(
          data?.error ||
            (lang === 'hi' ? 'गलत मोबाइल नंबर या पासवर्ड।' : 'Invalid mobile number or password.')
        );
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।' : 'Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const benefits =
    lang === 'hi'
      ? [
          {
            idx: '01',
            title: 'हर स्कूल का पूरी तरह अलग डेटाबेस',
            desc: 'आपके छात्र, फ़ीस, हाज़िरी और स्टाफ रिकॉर्ड केवल आपके खाते में सुरक्षित रहते हैं।',
          },
          {
            idx: '02',
            title: '30 दिन का पूर्ण निःशुल्क ट्रायल',
            desc: 'बिना किसी कार्ड या अग्रिम भुगतान के तुरंत अपना स्कूल सेटअप करें।',
          },
          {
            idx: '03',
            title: 'सुरक्षित Excel / ZIP बैकअप',
            desc: 'ट्रायल के दौरान या बाद में भी आपका डेटा कभी भी डाउनलोड के लिए उपलब्ध रहता है।',
          },
        ]
      : [
          {
            idx: '01',
            title: 'Completely isolated school workspace',
            desc: 'Your students, fees, attendance, and staff stay private to your own account.',
          },
          {
            idx: '02',
            title: '30-day complimentary trial',
            desc: 'Get started immediately with no card details or upfront payment.',
          },
          {
            idx: '03',
            title: 'Export your data anytime',
            desc: 'One-click Excel-ready CSV/ZIP backups remain available whenever you need them.',
          },
        ];

  const inputClass =
    'w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-colors';

  return (
    <div className="min-h-screen flex flex-col bg-[#f8fafc] text-slate-900 font-sans">
      {/* Clean single-row SaaS top bar */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-5 sm:px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 shrink-0">
            <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
              <rect width="28" height="28" rx="7" fill="#0f172a" />
              <path d="M14 7L22 11.2L14 15.4L6 11.2L14 7Z" fill="#10b981" />
              <path d="M9.5 14V18.2C9.5 19.6 11.5 20.8 14 20.8C16.5 20.8 18.5 19.6 18.5 18.2V14L14 16.4L9.5 14Z" fill="#f8fafc" />
            </svg>
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              School ERP
            </span>
          </div>

          <button
            type="button"
            onClick={() => setLang((prev) => (prev === 'hi' ? 'en' : 'hi'))}
            className="px-3.5 py-1.5 rounded-lg border border-slate-200 hover:border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            {lang === 'hi' ? 'English' : 'हिन्दी'}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-5 sm:px-6 py-8 sm:py-12">
        {fallbackResult ? (
          <div className="max-w-lg mx-auto bg-white rounded-2xl border border-slate-200 p-7 sm:p-8 space-y-5">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-slate-900">
                {lang === 'hi' ? 'आपका स्कूल खाता तैयार है' : 'Your school account is ready'}
              </h2>
              <p className="text-sm text-slate-600">
                {lang === 'hi'
                  ? 'नीचे दी गई School ID संभालकर रखें और अब लॉगिन करें।'
                  : 'Save your School ID below and sign in to begin.'}
              </p>
            </div>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl px-4 text-sm">
              <div className="py-3 flex justify-between gap-4">
                <span className="text-slate-500">School ID</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {fallbackResult.tenant.schoolId}
                </span>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <span className="text-slate-500">{lang === 'hi' ? 'स्कूल नाम' : 'School Name'}</span>
                <span className="font-semibold text-slate-900">{fallbackResult.tenant.schoolName}</span>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <span className="text-slate-500">{lang === 'hi' ? 'ट्रायल अंतिम तिथि' : 'Trial Valid Until'}</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {String(fallbackResult.tenant.trialEndsAt).slice(0, 10)}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setFallbackResult(null);
                setMode('login');
              }}
              className="w-full py-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold cursor-pointer transition-colors"
            >
              {lang === 'hi' ? 'अब लॉगिन करें' : 'Sign in now'}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
            {/* Left value narrative column */}
            <section className="lg:col-span-5 space-y-6 lg:pt-4">
              <div className="space-y-3">
                <p className="text-xs font-semibold text-emerald-700 tracking-wide">
                  {lang === 'hi' ? '30 दिन निःशुल्क ट्रायल' : '30-day complimentary trial'}
                </p>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 leading-tight [text-wrap:balance]">
                  {lang === 'hi'
                    ? 'अपने स्कूल का डिजिटल प्रबंधन शुरू करें'
                    : 'Start managing your school in one private workspace'}
                </h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {lang === 'hi'
                    ? 'छात्र रिकॉर्ड, फ़ीस रसीद, दैनिक हाज़िरी, स्टाफ और नोटिस — एक ही साफ़ और सुरक्षित डैशबोर्ड पर।'
                    : 'Admissions, fee receipts, daily attendance, staff records, and notices in a single clean portal built for schools.'}
                </p>
              </div>

              <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
                {benefits.map((b) => (
                  <div key={b.idx} className="py-4 flex gap-3.5 items-start">
                    <span className="font-mono text-xs font-semibold text-slate-400 tabular-nums pt-0.5 shrink-0">
                      {b.idx}
                    </span>
                    <div className="space-y-0.5">
                      <h2 className="text-sm font-semibold text-slate-900">{b.title}</h2>
                      <p className="text-xs text-slate-600 leading-relaxed">{b.desc}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-1 flex flex-col gap-2.5">
                <a
                  href="https://demo-school-erp-liard.vercel.app/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-900 transition-colors w-full sm:w-fit"
                >
                  <span>{lang === 'hi' ? 'पूरा लाइव डेमो देखें' : 'Explore Live Full Demo'}</span>
                  <span aria-hidden="true">→</span>
                </a>
                {initialRefCode && (
                  <p className="text-xs text-slate-500">
                    {lang === 'hi'
                      ? 'पार्टनर आमंत्रण लिंक से आपका 30 दिन का निःशुल्क ट्रायल स्वतः लागू हो गया है।'
                      : 'Your 30-day complimentary trial has been applied automatically via partner invite.'}
                  </p>
                )}
              </div>
            </section>

            {/* Right form column */}
            <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden">
              {/* Segmented mode switch */}
              <div className="p-2 bg-slate-100/90 border-b border-slate-200 flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setErrorMsg('');
                  }}
                  className={`flex-1 py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                    mode === 'signup'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lang === 'hi' ? 'नया स्कूल रजिस्टर करें' : 'Register New School'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setErrorMsg('');
                  }}
                  className={`flex-1 py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                    mode === 'login'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lang === 'hi' ? 'लॉगिन करें' : 'Sign In'}
                </button>
              </div>

              {mode === 'signup' ? (
                <form onSubmit={handleSignup} className="p-6 sm:p-8 space-y-5">
                  <div className="space-y-1">
                    <h2 className="text-lg font-bold text-slate-900">
                      {lang === 'hi' ? 'नए स्कूल की जानकारी भरें' : 'Create your school account'}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {lang === 'hi'
                        ? 'सभी * वाली जानकारी भरना आवश्यक है। अगली बार आप मोबाइल नंबर और पासवर्ड से लॉगिन करेंगे।'
                        : 'Fields marked * are required. Use your mobile number and password to return anytime.'}
                    </p>
                  </div>

                  {errorMsg && (
                    <div
                      role="alert"
                      className="rounded-lg bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-semibold text-rose-800"
                    >
                      {errorMsg}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'hi' ? 'स्कूल का पूरा नाम *' : 'School Full Name *'}
                      </label>
                      <input
                        required
                        value={schoolName}
                        onChange={(e) => setSchoolName(e.target.value)}
                        placeholder={lang === 'hi' ? 'उदाहरण: Sunrise Public School' : 'e.g. Sunrise Public School'}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'hi' ? 'प्रिंसिपल / प्रबंधक का नाम *' : 'Principal / Owner Name *'}
                      </label>
                      <input
                        required
                        value={ownerName}
                        onChange={(e) => setOwnerName(e.target.value)}
                        placeholder={lang === 'hi' ? 'आपका पूरा नाम' : 'Full name'}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'hi' ? 'मोबाइल नंबर (लॉगिन ID) *' : 'Mobile Number (Login ID) *'}
                      </label>
                      <input
                        required
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                        placeholder="98XXXXXXXX"
                        className={`${inputClass} tabular-nums font-mono`}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'hi' ? 'पासवर्ड बनाएं (6+ अक्षर) *' : 'Create Password (6+ chars) *'}
                      </label>
                      <div className="relative">
                        <input
                          required
                          type={showPass ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={lang === 'hi' ? 'नया पासवर्ड लिखें' : 'Enter password'}
                          className={`${inputClass} pr-10`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPass((v) => !v)}
                          aria-label={showPass ? 'Hide password' : 'Show password'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                        >
                          <i className={`fa-regular ${showPass ? 'fa-eye-slash' : 'fa-eye'} text-sm`}></i>
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'hi' ? 'पासवर्ड दोबारा लिखें *' : 'Confirm Password *'}
                      </label>
                      <input
                        required
                        type={showPass ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder={lang === 'hi' ? 'पासवर्ड पुष्टि करें' : 'Re-enter password'}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'hi' ? 'शहर / ज़िला' : 'City / District'}
                      </label>
                      <input
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        placeholder={lang === 'hi' ? 'आपका शहर' : 'Your city'}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'hi' ? 'ईमेल (वैकल्पिक)' : 'Email (optional)'}
                      </label>
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="office@school.com"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  {/* Keep partner referral code silent when applied via URL; allow manual entry only if no invite link */}
                  {!initialRefCode && (
                    <div>
                      {!showManualRef ? (
                        <button
                          type="button"
                          onClick={() => setShowManualRef(true)}
                          className="text-xs font-medium text-slate-500 hover:text-slate-900 underline cursor-pointer"
                        >
                          {lang === 'hi' ? 'क्या आपके पास रेफरल कोड है?' : 'Have a referral code?'}
                        </button>
                      ) : (
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                            {lang === 'hi' ? 'रेफरल कोड (वैकल्पिक)' : 'Referral Code (optional)'}
                          </label>
                          <input
                            value={referralCode}
                            onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                            placeholder={lang === 'hi' ? 'कोड दर्ज करें' : 'Enter code'}
                            className={`${inputClass} font-mono uppercase`}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  <div className="pt-1">
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full py-3 px-6 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-60 transition-colors"
                    >
                      {busy
                        ? lang === 'hi'
                          ? 'खाता तैयार हो रहा है...'
                          : 'Creating workspace...'
                        : lang === 'hi'
                        ? 'निःशुल्क खाता बनाएं'
                        : 'Create Free Account'}
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleLogin} className="p-6 sm:p-8 space-y-5">
                  <div className="space-y-1">
                    <h2 className="text-lg font-bold text-slate-900">
                      {lang === 'hi' ? 'अपने स्कूल खाते में लॉगिन करें' : 'Sign in to your school account'}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {lang === 'hi'
                        ? 'रजिस्ट्रेशन के समय बनाया गया मोबाइल नंबर और पासवर्ड दर्ज करें।'
                        : 'Enter your registered mobile number and password.'}
                    </p>
                  </div>

                  {errorMsg && (
                    <div
                      role="alert"
                      className="rounded-lg bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-semibold text-rose-800"
                    >
                      {errorMsg}
                    </div>
                  )}

                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'hi' ? 'मोबाइल नंबर' : 'Mobile Number'}
                      </label>
                      <input
                        required
                        type="tel"
                        inputMode="numeric"
                        value={loginId}
                        onChange={(e) => setLoginId(e.target.value)}
                        placeholder="98XXXXXXXX"
                        className={`${inputClass} tabular-nums font-mono`}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'hi' ? 'पासवर्ड' : 'Password'}
                      </label>
                      <div className="relative">
                        <input
                          required
                          type={showLoginPass ? 'text' : 'password'}
                          value={loginPass}
                          onChange={(e) => setLoginPass(e.target.value)}
                          placeholder="••••••"
                          className={`${inputClass} pr-10`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowLoginPass((v) => !v)}
                          aria-label={showLoginPass ? 'Hide password' : 'Show password'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                        >
                          <i className={`fa-regular ${showLoginPass ? 'fa-eye-slash' : 'fa-eye'} text-sm`}></i>
                        </button>
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-3 px-6 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-60 transition-colors"
                  >
                    {busy
                      ? lang === 'hi'
                        ? 'सत्यापन हो रहा है...'
                        : 'Signing in...'
                      : lang === 'hi'
                      ? 'लॉगिन करें'
                      : 'Sign In'}
                  </button>
                </form>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Clean neutral footer — zero link back to EVS Public School portal */}
      <footer className="py-5 border-t border-slate-200 bg-white">
        <div className="max-w-5xl mx-auto px-5 sm:px-6 text-center text-xs text-slate-500">
          {lang === 'hi'
            ? 'School ERP · प्रत्येक विद्यालय के लिए निजी और सुरक्षित डिजिटल प्लेटफ़ॉर्म'
            : 'School ERP · Private and secure digital workspace for every school'}
        </div>
      </footer>
    </div>
  );
};
