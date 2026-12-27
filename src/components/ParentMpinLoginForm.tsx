import React, { useEffect, useRef, useState } from 'react';
import { buildManagerContactLinks } from '../utils/parentExtrasHelper';
import { type SchoolProfileConfig } from '../config/schoolConfig';

interface ParentMpinLoginFormProps {
  schoolCfg: SchoolProfileConfig;
  currentLang: 'en' | 'hi';
  mobileValue: string;
  onMobileChange: (val: string) => void;
  apiUrl: string;
  onAuthenticated: (matchedChildren: any[], mobileLast10: string) => void;
  variant?: 'home' | 'portal';
}

type Step = 'identify' | 'enter_mpin' | 'setup_mpin';

export const ParentMpinLoginForm: React.FC<ParentMpinLoginFormProps> = ({
  schoolCfg,
  currentLang,
  mobileValue,
  onMobileChange,
  apiUrl,
  onAuthenticated,
  variant = 'home',
}) => {
  const isEn = currentLang === 'en';
  const [schoolCode, setSchoolCode] = useState<string>(schoolCfg.schoolCode || 'EVS');
  const userEditedSchoolCodeRef = useRef<boolean>(false);
  const [step, setStep] = useState<Step>('identify');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!userEditedSchoolCodeRef.current && schoolCfg.schoolCode) {
      setSchoolCode(schoolCfg.schoolCode);
    }
  }, [schoolCfg.schoolCode]);

  // Metadata returned by /check (never exposes student PII or MPIN)
  const [childrenCount, setChildrenCount] = useState<number>(1);
  const [hasDob, setHasDob] = useState<boolean>(false);
  const [hasAdmission, setHasAdmission] = useState<boolean>(true);
  const [verifyMode, setVerifyMode] = useState<'dob' | 'admission'>('dob');

  // Step 2 inputs
  const [mpin, setMpin] = useState<string>('');
  const [confirmMpin, setConfirmMpin] = useState<string>('');
  const [showMpin, setShowMpin] = useState<boolean>(false);
  const [dobInput, setDobInput] = useState<string>('');
  const [admissionInput, setAdmissionInput] = useState<string>('');
  const [lockedMinutes, setLockedMinutes] = useState<number>(0);

  const mobileLast10 = mobileValue.replace(/\D/g, '').slice(-10);

  const resetToIdentify = () => {
    setStep('identify');
    setMpin('');
    setConfirmMpin('');
    setDobInput('');
    setAdmissionInput('');
    setErrorMsg(null);
    setLockedMinutes(0);
  };

  const handleCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLockedMinutes(0);

    const cleanCode = schoolCode.trim().toUpperCase();
    if (!cleanCode) {
      setErrorMsg(isEn ? 'Please enter the School Code.' : 'कृपया स्कूल कोड दर्ज करें।');
      return;
    }
    if (mobileLast10.length !== 10) {
      setErrorMsg(
        isEn
          ? 'Please enter your 10-digit registered mobile number.'
          : 'कृपया स्कूल में दर्ज 10-अंकीय मोबाइल नंबर लिखें।'
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/parent-auth/check', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'x-apps-script-url': apiUrl,
        },
        body: JSON.stringify({ schoolCode: cleanCode, mobile: mobileLast10 }),
        signal: AbortSignal.timeout(12000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setErrorMsg(
          data?.error ||
            (isEn
              ? 'Could not verify this number. Please check School Code and mobile number.'
              : 'यह नंबर सत्यापित नहीं हो सका। कृपया स्कूल कोड व मोबाइल नंबर जांचें।')
        );
        return;
      }

      setChildrenCount(Number(data.childrenCount || 1));
      const dobAvail = Boolean(data.hasDob);
      const admAvail = Boolean(data.hasAdmission);
      setHasDob(dobAvail);
      setHasAdmission(admAvail);
      setVerifyMode(dobAvail ? 'dob' : 'admission');

      if (data.isLocked) {
        setLockedMinutes(Number(data.remainingMinutes || 15));
      }

      setMpin('');
      setConfirmMpin('');
      setStep(data.hasMpin ? 'enter_mpin' : 'setup_mpin');
    } catch {
      setErrorMsg(
        isEn
          ? 'Network error. Please check your internet connection and try again.'
          : 'इंटरनेट कनेक्शन जांचें और दोबारा प्रयास करें।'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleMpinLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanMpin = mpin.replace(/\D/g, '');
    if (cleanMpin.length !== 4) {
      setErrorMsg(isEn ? 'Please enter your 4-digit MPIN.' : 'कृपया अपना 4-अंक का MPIN दर्ज करें।');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/parent-auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'x-apps-script-url': apiUrl,
        },
        body: JSON.stringify({
          schoolCode: schoolCode.trim().toUpperCase(),
          mobile: mobileLast10,
          mpin: cleanMpin,
        }),
        signal: AbortSignal.timeout(12000),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 409 && data?.code === 'MPIN_NOT_SET') {
        setStep('setup_mpin');
        setMpin('');
        setConfirmMpin('');
        setErrorMsg(data.error || null);
        return;
      }
      if (!res.ok || !data?.success || !Array.isArray(data.matchedChildren)) {
        if (data?.code === 'LOCKED') {
          setLockedMinutes(Number(data.remainingMinutes || 15));
        }
        setErrorMsg(
          data?.error || (isEn ? 'Incorrect MPIN. Please try again.' : 'गलत MPIN! कृपया दोबारा जांचें।')
        );
        return;
      }
      onAuthenticated(data.matchedChildren, mobileLast10);
    } catch {
      setErrorMsg(isEn ? 'Network error. Please try again.' : 'नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupMpin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanMpin = mpin.replace(/\D/g, '');
    const cleanConfirm = confirmMpin.replace(/\D/g, '');

    if (verifyMode === 'dob' && !dobInput.trim()) {
      setErrorMsg(
        isEn
          ? 'Please enter any one child\'s Date of Birth.'
          : 'कृपया किसी भी एक बच्चे की जन्मतिथि (DOB) दर्ज करें।'
      );
      return;
    }
    if (verifyMode === 'admission' && !admissionInput.trim()) {
      setErrorMsg(
        isEn
          ? 'Please enter any one child\'s Admission Number or Student ID.'
          : 'कृपया किसी भी एक बच्चे का Admission नंबर दर्ज करें।'
      );
      return;
    }
    if (cleanMpin.length !== 4) {
      setErrorMsg(isEn ? 'Please choose a 4-digit MPIN.' : 'कृपया 4 अंकों का MPIN चुनें।');
      return;
    }
    if (cleanMpin !== cleanConfirm) {
      setErrorMsg(isEn ? 'Both MPIN entries do not match.' : 'दोनों बार लिखा गया MPIN एक जैसा नहीं है।');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/parent-auth/setup-mpin', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'x-apps-script-url': apiUrl,
        },
        body: JSON.stringify({
          schoolCode: schoolCode.trim().toUpperCase(),
          mobile: mobileLast10,
          dob: verifyMode === 'dob' ? dobInput.trim() : '',
          admissionNo: verifyMode === 'admission' ? admissionInput.trim() : '',
          mpin: cleanMpin,
        }),
        signal: AbortSignal.timeout(12000),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 403 && data?.code === 'MPIN_ALREADY_SET') {
        setStep('enter_mpin');
        setMpin('');
        setConfirmMpin('');
        setErrorMsg(data.error || null);
        return;
      }
      if (!res.ok || !data?.success || !Array.isArray(data.matchedChildren)) {
        if (data?.code === 'LOCKED') {
          setLockedMinutes(Number(data.remainingMinutes || 15));
        }
        setErrorMsg(
          data?.error ||
            (isEn
              ? 'Verification failed. Please check the entered details.'
              : 'सत्यापन सफल नहीं हुआ। कृपया सही जानकारी दर्ज करें।')
        );
        return;
      }
      onAuthenticated(data.matchedChildren, mobileLast10);
    } catch {
      setErrorMsg(isEn ? 'Network error. Please try again.' : 'नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।');
    } finally {
      setSubmitting(false);
    }
  };

  // Manager-only WhatsApp link for Forgotten MPIN or Office help (NEVER teacher/driver numbers!)
  const managerResetMsg = isEn
    ? `Hello, please reset the Parent App MPIN for School Code ${schoolCode.trim().toUpperCase()} and Mobile ${mobileLast10 || '(enter number)'}.`
    : `नमस्ते, कृपया मेरे स्कूल ऐप (${schoolCode.trim().toUpperCase()}) का MPIN रीसेट कर दें। मेरा पंजीकृत मोबाइल नंबर: ${mobileLast10 || '(नंबर लिखें)'}`;
  const managerLinks = buildManagerContactLinks(schoolCfg.schoolPhone, managerResetMsg);

  const primaryBtnCls =
    variant === 'portal'
      ? 'w-full py-3 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 hover:text-amber-200 font-bold text-sm rounded-xl shadow-md transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50'
      : 'w-full py-3.5 px-6 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm sm:text-base rounded-xl shadow-md shadow-indigo-600/20 hover:shadow-lg transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-98';

  return (
    <div className="space-y-4">
      {step === 'identify' && (
        <form onSubmit={handleCheck} className="space-y-3.5">
          {/* School Code */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <i className="fa-solid fa-school text-indigo-600"></i>
                <span>{isEn ? 'School Code' : 'स्कूल कोड (School Code)'}</span>
              </span>
              <span className="text-[10px] text-slate-500 font-medium">
                {isEn ? 'Auto-filled' : 'पहले से भरा हुआ'}
              </span>
            </label>
            <input
              type="text"
              value={schoolCode}
              onChange={(e) => {
                userEditedSchoolCodeRef.current = true;
                setSchoolCode(e.target.value.toUpperCase());
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder={schoolCfg.schoolCode || 'SCHOOL'}
              maxLength={20}
              className="w-full px-3.5 py-2.5 bg-white text-slate-900 font-bold tracking-wider uppercase text-sm rounded-xl border border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20 outline-none"
            />
          </div>

          {/* Registered Mobile */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <i className="fa-solid fa-phone text-indigo-600"></i>
                <span>{isEn ? 'Registered Mobile Number' : 'पंजीकृत मोबाइल नंबर'}</span>
              </span>
              <span className="text-[10px] text-emerald-700 font-bold flex items-center gap-1">
                <i className="fa-solid fa-shield-halved"></i>
                {isEn ? 'MPIN Protected' : 'MPIN सुरक्षा'}
              </span>
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500 font-semibold text-sm">
                <span>+91</span>
                <span className="mx-2 text-slate-300">|</span>
              </div>
              <input
                type="tel"
                inputMode="numeric"
                maxLength={15}
                value={mobileValue}
                onChange={(e) => {
                  onMobileChange(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder={isEn ? 'Enter 10-digit mobile' : '10-अंकीय मोबाइल नंबर डालें'}
                className="w-full pl-16 pr-10 py-3 bg-white text-slate-900 font-bold text-base rounded-xl border border-slate-300 focus:border-indigo-600 focus:ring-4 focus:ring-indigo-500/15 outline-none transition-all placeholder:text-slate-400 placeholder:font-normal"
                autoFocus
              />
              {mobileValue && (
                <button
                  type="button"
                  onClick={() => onMobileChange('')}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          <button type="submit" disabled={submitting || mobileLast10.length < 10} className={primaryBtnCls}>
            {submitting ? (
              <>
                <i className="fa-solid fa-spinner fa-spin"></i>
                <span>{isEn ? 'Checking...' : 'जांच हो रही है...'}</span>
              </>
            ) : (
              <>
                <span>{isEn ? 'Continue' : 'आगे बढ़ें'}</span>
                <i className="fa-solid fa-arrow-right"></i>
              </>
            )}
          </button>
        </form>
      )}

      {step === 'enter_mpin' && (
        <form onSubmit={handleMpinLogin} className="space-y-4">
          <div className="flex items-center justify-between bg-indigo-50 border border-indigo-200 rounded-xl px-3.5 py-2.5 text-xs">
            <div className="min-w-0">
              <div className="font-bold text-indigo-950 truncate">
                {schoolCode.trim().toUpperCase()} · +91 {mobileLast10}
              </div>
              <div className="text-[11px] text-indigo-700">
                {childrenCount > 1
                  ? isEn
                    ? `1 MPIN unlocks all ${childrenCount} children`
                    : `एक ही MPIN से सभी ${childrenCount} बच्चे खुलेंगे`
                  : isEn
                  ? 'Enter your 4-digit MPIN to login'
                  : 'लॉगिन के लिए अपना 4-अंक का MPIN डालें'}
              </div>
            </div>
            <button
              type="button"
              onClick={resetToIdentify}
              className="text-[11px] font-bold text-indigo-700 hover:underline shrink-0 ml-2 cursor-pointer"
            >
              {isEn ? 'Change' : 'बदलें'}
            </button>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              <i className="fa-solid fa-lock text-indigo-600 mr-1.5"></i>
              {isEn ? 'Enter 4-Digit MPIN' : '4-अंक का MPIN दर्ज करें'}
            </label>
            <div className="relative">
              <input
                type={showMpin ? 'text' : 'password'}
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                value={mpin}
                onChange={(e) => {
                  setMpin(e.target.value.replace(/\D/g, '').slice(0, 4));
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="••••"
                autoFocus
                className="w-full px-4 py-3.5 bg-white text-slate-900 font-black text-2xl tracking-[0.65em] text-center rounded-xl border border-slate-300 focus:border-indigo-600 focus:ring-4 focus:ring-indigo-500/15 outline-none"
              />
              <button
                type="button"
                onClick={() => setShowMpin((v) => !v)}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-700 cursor-pointer"
                title={showMpin ? 'Hide MPIN' : 'Show MPIN'}
              >
                <i className={`fa-solid ${showMpin ? 'fa-eye-slash' : 'fa-eye'}`}></i>
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || mpin.length !== 4 || lockedMinutes > 0}
            className={primaryBtnCls}
          >
            {submitting ? (
              <>
                <i className="fa-solid fa-spinner fa-spin"></i>
                <span>{isEn ? 'Verifying...' : 'सत्यापन हो रहा है...'}</span>
              </>
            ) : (
              <>
                <i className="fa-solid fa-arrow-right-to-bracket"></i>
                <span>{isEn ? 'Login Securely' : 'सुरक्षित लॉगिन करें'}</span>
              </>
            )}
          </button>

          {/* Forgot MPIN -> Parent WhatsApps Manager (Manager-only number!) */}
          <div className="pt-2 border-t border-slate-200/80 text-center space-y-1.5">
            <p className="text-[11px] text-slate-600 font-medium">
              {isEn ? 'Forgot your MPIN?' : 'MPIN भूल गए?'}
            </p>
            {managerLinks ? (
              <a
                href={managerLinks.whatsappHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-bold transition-colors"
              >
                <i className="fa-brands fa-whatsapp text-sm text-emerald-600"></i>
                <span>
                  {isEn ? 'Message School Office to Reset MPIN' : 'WhatsApp पर ऑफिस से MPIN रीसेट मांगें'}
                </span>
              </a>
            ) : (
              <p className="text-[11px] text-amber-700 font-semibold">
                {isEn
                  ? 'Please contact the School Manager/Office to reset your MPIN.'
                  : 'कृपया स्कूल ऑफिस / मैनेजर से मिलकर अपना MPIN रीसेट करवाएं।'}
              </p>
            )}
          </div>
        </form>
      )}

      {step === 'setup_mpin' && (
        <form onSubmit={handleSetupMpin} className="space-y-3.5">
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-xs">
            <div className="flex items-center justify-between">
              <div className="font-extrabold text-amber-950 flex items-center gap-1.5">
                <i className="fa-solid fa-key text-amber-600"></i>
                <span>{isEn ? 'First-Time MPIN Setup' : 'पहली बार अपना MPIN बनाएं'}</span>
              </div>
              <button
                type="button"
                onClick={resetToIdentify}
                className="text-[11px] font-bold text-amber-800 hover:underline cursor-pointer"
              >
                {isEn ? 'Change' : 'बदलें'}
              </button>
            </div>
            <p className="text-[11px] text-amber-800 mt-1">
              {childrenCount > 1
                ? isEn
                  ? `Verify any 1 child below. This single MPIN will open all ${childrenCount} children.`
                  : `किसी भी 1 बच्चे की पहचान लिखें — इसी एक MPIN से आपके सभी ${childrenCount} बच्चे दिखेंगे।`
                : isEn
                ? 'Verify your child once and choose your own secret 4-digit MPIN.'
                : 'एक बार बच्चे की जानकारी मिलाकर अपना गुप्त 4-अंक का MPIN बनाएं।'}
            </p>
          </div>

          {/* Verify child by DOB or Admission Number */}
          {hasDob && hasAdmission && (
            <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setVerifyMode('dob')}
                className={`py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  verifyMode === 'dob' ? 'bg-white text-indigo-800 shadow-xs' : 'text-slate-600'
                }`}
              >
                {isEn ? 'Date of Birth' : 'जन्मतिथि (DOB)'}
              </button>
              <button
                type="button"
                onClick={() => setVerifyMode('admission')}
                className={`py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  verifyMode === 'admission' ? 'bg-white text-indigo-800 shadow-xs' : 'text-slate-600'
                }`}
              >
                {isEn ? 'Admission No.' : 'Admission नं.'}
              </button>
            </div>
          )}

          {verifyMode === 'dob' ? (
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isEn ? "Child's Date of Birth (DOB)" : 'किसी भी बच्चे की जन्मतिथि (DOB)'}
              </label>
              <input
                type="date"
                value={dobInput}
                onChange={(e) => {
                  setDobInput(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                className="w-full px-3.5 py-2.5 bg-white text-slate-900 font-bold text-sm rounded-xl border border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20 outline-none"
              />
            </div>
          ) : (
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isEn ? "Child's Admission No. / Student ID" : 'बच्चे का Admission नंबर / Student ID'}
              </label>
              <input
                type="text"
                value={admissionInput}
                onChange={(e) => {
                  setAdmissionInput(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder={isEn ? 'e.g. 125 or S-9031319' : 'जैसे 125 या S-9031319'}
                className="w-full px-3.5 py-2.5 bg-white text-slate-900 font-bold text-sm rounded-xl border border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20 outline-none"
              />
            </div>
          )}

          {/* Create & Confirm MPIN */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                {isEn ? 'New 4-Digit MPIN' : 'नया 4-अंक MPIN'}
              </label>
              <input
                type={showMpin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={4}
                value={mpin}
                onChange={(e) => {
                  setMpin(e.target.value.replace(/\D/g, '').slice(0, 4));
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="••••"
                className="w-full px-3 py-2.5 bg-white text-slate-900 font-black text-lg tracking-[0.35em] text-center rounded-xl border border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                {isEn ? 'Confirm MPIN' : 'दोबारा लिखें'}
              </label>
              <input
                type={showMpin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={4}
                value={confirmMpin}
                onChange={(e) => {
                  setConfirmMpin(e.target.value.replace(/\D/g, '').slice(0, 4));
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="••••"
                className="w-full px-3 py-2.5 bg-white text-slate-900 font-black text-lg tracking-[0.35em] text-center rounded-xl border border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20 outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-500">
              {isEn ? 'Avoid 1234 or 0000' : '1234 या 0000 जैसा आसान न रखें'}
            </span>
            <button
              type="button"
              onClick={() => setShowMpin((v) => !v)}
              className="text-indigo-700 font-bold hover:underline cursor-pointer"
            >
              {showMpin ? (isEn ? 'Hide' : 'छिपाएं') : isEn ? 'Show' : 'देखें'}
            </button>
          </div>

          <button
            type="submit"
            disabled={submitting || mpin.length !== 4 || confirmMpin.length !== 4 || lockedMinutes > 0}
            className={primaryBtnCls}
          >
            {submitting ? (
              <>
                <i className="fa-solid fa-spinner fa-spin"></i>
                <span>{isEn ? 'Saving MPIN...' : 'MPIN सेव हो रहा है...'}</span>
              </>
            ) : (
              <>
                <i className="fa-solid fa-shield-check"></i>
                <span>{isEn ? 'Save MPIN & Login' : 'MPIN सेव करें और लॉगिन करें'}</span>
              </>
            )}
          </button>

          {managerLinks && (
            <div className="text-center pt-1">
              <a
                href={managerLinks.whatsappHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 hover:underline"
              >
                <i className="fa-brands fa-whatsapp text-emerald-600"></i>
                <span>
                  {isEn ? "Don't know DOB / Admission No.? Message Office" : 'जन्मतिथि/Admission नं. पता नहीं? ऑफिस में पूछें'}
                </span>
              </a>
            </div>
          )}
        </form>
      )}

      {/* Error / Lockout Alert */}
      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2 animate-fadeIn">
          <i className="fa-solid fa-circle-exclamation text-rose-600 text-sm mt-0.5 shrink-0"></i>
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
};
