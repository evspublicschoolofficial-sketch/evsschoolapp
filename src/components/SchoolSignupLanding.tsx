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

  // Signup form
  const [schoolName, setSchoolName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [city, setCity] = useState('');
  const [email, setEmail] = useState('');
  const [referralCode, setReferralCode] = useState(initialRefCode);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [fallbackResult, setFallbackResult] = useState<any>(null);

  // Login form (for returning schools)
  const [loginId, setLoginId] = useState('');
  const [loginPass, setLoginPass] = useState('');

  useEffect(() => {
    const prevTitle = document.title;
    document.title =
      mode === 'signup'
        ? lang === 'hi'
          ? 'School ERP — नया स्कूल रजिस्टर करें'
          : 'School ERP — Register New School'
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
          ? 'कृपया स्कूल का नाम, अपना नाम और 10 अंकों का सही मोबाइल नंबर भरें।'
          : 'Please enter school name, owner name, and a valid 10-digit mobile number.'
      );
      return;
    }
    if (password.length < 6) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया कम से कम 6 अक्षर का पासवर्ड बनाएं (इसी से आप दोबारा लॉगिन करेंगे)।'
          : 'Please create a password with at least 6 characters.'
      );
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg(lang === 'hi' ? 'दोनों पासवर्ड एक जैसे नहीं हैं।' : 'Passwords do not match.');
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
            (lang === 'hi' ? 'रजिस्ट्रेशन पूरा नहीं हो सका। कृपया फिर प्रयास करें।' : 'Registration failed. Please try again.')
        );
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'नेटवर्क समस्या आ गई। कृपया दोबारा कोशिश करें।' : 'Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!loginId.trim() || !loginPass.trim()) {
      setErrorMsg(lang === 'hi' ? 'कृपया मोबाइल नंबर और पासवर्ड भरें।' : 'Enter mobile number and password.');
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
        setErrorMsg(data?.error || (lang === 'hi' ? 'गलत मोबाइल नंबर या पासवर्ड।' : 'Invalid mobile number or password.'));
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'नेटवर्क त्रुटि।' : 'Network error.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 font-sans">
      <header className="bg-slate-900 text-white border-b-4 border-emerald-400">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center shadow-sm shrink-0">
              <i className="fa-solid fa-graduation-cap text-lg"></i>
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-extrabold tracking-tight leading-tight">School ERP</h1>
              <p className="text-[11px] sm:text-xs text-slate-300">
                {lang === 'hi' ? 'हर स्कूल का अलग व निजी खाता • 30 दिन फ्री ट्रायल' : 'Private workspace per school • 30-Day Free Trial'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setLang((prev) => (prev === 'hi' ? 'en' : 'hi'))}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold text-amber-300 cursor-pointer shrink-0"
          >
            {lang === 'hi' ? 'English' : 'हिन्दी'}
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-6 py-8">
        {fallbackResult ? (
          <div className="bg-white rounded-3xl border-2 border-emerald-300 shadow-lg p-6 space-y-3 text-sm">
            <h2 className="text-lg font-black text-emerald-950">🎉 खाता सफलतापूर्वक बन गया!</h2>
            <div>School ID: <strong className="font-mono">{fallbackResult.tenant.schoolId}</strong></div>
            <div>School Name: <strong>{fallbackResult.tenant.schoolName}</strong></div>
            <div>Trial Valid Until: <strong>{String(fallbackResult.tenant.trialEndsAt).slice(0, 10)}</strong></div>
            <button type="button" onClick={() => { setFallbackResult(null); setMode('login'); }} className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs cursor-pointer">
              अब लॉगिन करें
            </button>
          </div>
        ) : (
          <div className="bg-white rounded-3xl border border-slate-200 shadow-lg overflow-hidden">
            {/* Mode Switcher */}
            <div className="flex border-b border-slate-200 bg-slate-100 p-1.5 gap-1.5">
              <button
                type="button"
                onClick={() => { setMode('signup'); setErrorMsg(''); }}
                className={`flex-1 py-2.5 rounded-2xl text-xs sm:text-sm font-extrabold cursor-pointer transition-colors ${
                  mode === 'signup' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lang === 'hi' ? 'नया स्कूल रजिस्टर करें' : 'Register New School'}
              </button>
              <button
                type="button"
                onClick={() => { setMode('login'); setErrorMsg(''); }}
                className={`flex-1 py-2.5 rounded-2xl text-xs sm:text-sm font-extrabold cursor-pointer transition-colors ${
                  mode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lang === 'hi' ? 'पहले से खाता है? लॉगिन करें' : 'Already Registered? Login'}
              </button>
            </div>

            {mode === 'signup' ? (
              <form onSubmit={handleSignup} className="p-6 sm:p-8 space-y-4">
                <div className="space-y-1">
                  <h2 className="text-lg sm:text-xl font-black text-slate-900">
                    {lang === 'hi' ? 'PhonePe जैसा आसान सेटअप — बिल्कुल ज़ीरो से' : 'Fresh Blank School Setup'}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600">
                    {lang === 'hi'
                      ? 'अपना मोबाइल नंबर और पासवर्ड बनाएं। रजिस्टर होते ही सीधे आपका ख़ाली स्कूल डैशबोर्ड खुलेगा — और दोबारा लॉगिन करने पर ठीक वहीं से चालू होगा।'
                      : 'Create your mobile & password to launch your own blank school workspace immediately.'}
                  </p>
                  {initialRefCode && (
                    <div className="inline-flex items-center gap-2 text-xs font-extrabold bg-amber-100 text-amber-900 border border-amber-300 px-3 py-1 rounded-xl mt-1">
                      <i className="fa-solid fa-tag"></i>
                      <span>{lang === 'hi' ? `रेफरल कोड लागू: ${initialRefCode}` : `Referral code applied: ${initialRefCode}`}</span>
                    </div>
                  )}
                </div>

                {errorMsg && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-bold text-rose-800">{errorMsg}</div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {lang === 'hi' ? 'स्कूल का पूरा नाम *' : 'School Full Name *'}
                    </label>
                    <input required value={schoolName} onChange={(e) => setSchoolName(e.target.value)} placeholder="जैसे: Sunrise Public School" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {lang === 'hi' ? 'प्रबंधक / प्रिंसिपल का नाम *' : 'Owner / Principal Name *'}
                    </label>
                    <input required value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="आपका पूरा नाम" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {lang === 'hi' ? 'मोबाइल नंबर (यही लॉगिन ID होगा) *' : 'Mobile Number (Login ID) *'}
                    </label>
                    <input required type="tel" inputMode="numeric" maxLength={10} value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} placeholder="98XXXXXXXX" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {lang === 'hi' ? 'पासवर्ड बनाएं (कम से कम 6 अक्षर) *' : 'Create Password (min 6 chars) *'}
                    </label>
                    <input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {lang === 'hi' ? 'पासवर्ड दोबारा लिखें *' : 'Confirm Password *'}
                    </label>
                    <input required type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="••••••" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {lang === 'hi' ? 'शहर / ज़िला' : 'City / District'}
                    </label>
                    <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="जैसे: सहारनपुर, यूपी" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {lang === 'hi' ? 'ईमेल (वैकल्पिक)' : 'Email (optional)'}
                    </label>
                    <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="school@example.com" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {lang === 'hi' ? 'रेफरल कोड (वैकल्पिक)' : 'Referral Code (optional)'}
                    </label>
                    <input value={referralCode} onChange={(e) => setReferralCode(e.target.value.toUpperCase())} placeholder="जैसे: SCH-MAIN01" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono uppercase" />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <i className={`fa-solid ${busy ? 'fa-spinner fa-spin' : 'fa-rocket'}`}></i>
                  <span>{busy ? (lang === 'hi' ? 'आपका स्कूल तैयार हो रहा है...' : 'Setting up...') : (lang === 'hi' ? 'खाता बनाएं और डैशबोर्ड खोलें' : 'Create School & Open Dashboard')}</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="p-6 sm:p-8 space-y-4">
                <h2 className="text-lg font-black text-slate-900">
                  {lang === 'hi' ? 'अपने स्कूल अकाउंट में लॉगिन करें' : 'Login to Your School Account'}
                </h2>
                <p className="text-xs text-slate-600">
                  {lang === 'hi' ? 'वही मोबाइल नंबर और पासवर्ड डालें जो रजिस्ट्रेशन के वक्त बनाया था — आपका स्कूल ठीक वहीं से खुलेगा।' : 'Enter your registered mobile and password to resume where you left off.'}
                </p>
                {errorMsg && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-bold text-rose-800">{errorMsg}</div>
                )}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">मोबाइल नंबर / यूजरनेम</label>
                  <input required value={loginId} onChange={(e) => setLoginId(e.target.value)} placeholder="98XXXXXXXX" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">पासवर्ड</label>
                  <input required type="password" value={loginPass} onChange={(e) => setLoginPass(e.target.value)} placeholder="••••••" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {busy ? 'जाँच हो रही है...' : 'लॉगिन करें'}
                </button>
              </form>
            )}
          </div>
        )}
      </main>

      <footer className="py-4 text-center text-xs text-slate-500 border-t border-slate-200 bg-white">
        <button type="button" onClick={onExitToPortal} className="hover:text-slate-800 underline cursor-pointer">
          {lang === 'hi' ? 'मुख्य पोर्टल खोलें' : 'Open Main Portal'}
        </button>
      </footer>
    </div>
  );
};
