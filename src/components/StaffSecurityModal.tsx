import React, { useCallback, useEffect, useState } from 'react';
import { getStaffAuthHeaders } from '../utils/feeRecoveryHelper';

interface StaffSecurityModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang: 'en' | 'hi';
  userName?: string;
  designation?: string;
  apiUrl: string;
}

export const StaffSecurityModal: React.FC<StaffSecurityModalProps> = ({
  isOpen,
  onClose,
  currentLang,
  userName,
  designation,
  apiUrl,
}) => {
  const isEn = currentLang === 'en';
  const [tab, setTab] = useState<'mpin' | 'password'>('mpin');
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [hasMpin, setHasMpin] = useState(false);
  const [mpinSetAt, setMpinSetAt] = useState('');

  // MPIN form
  const [newMpin, setNewMpin] = useState('');
  const [confirmMpin, setConfirmMpin] = useState('');
  const [showMpin, setShowMpin] = useState(false);

  // Password form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const fetchStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const headers = getStaffAuthHeaders(false);
      if (apiUrl) headers['x-apps-script-url'] = apiUrl;
      const res = await fetch('/api/staff-auth/my-security-status', {
        credentials: 'include',
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const data = await res.json();
        setHasMpin(Boolean(data?.hasMpin));
        setMpinSetAt(String(data?.mpinSetAt || ''));
      }
    } catch {}
    setLoadingStatus(false);
  }, [apiUrl]);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setNewMpin('');
    setConfirmMpin('');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    fetchStatus();
  }, [isOpen, fetchStatus]);

  if (!isOpen) return null;

  const handleSaveMpin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    const clean = newMpin.replace(/\D/g, '');
    const cleanC = confirmMpin.replace(/\D/g, '');
    if (clean.length !== 4) {
      setErrorMsg(isEn ? 'Please enter a 4-digit MPIN.' : 'कृपया 4 अंकों का MPIN दर्ज करें।');
      return;
    }
    if (clean !== cleanC) {
      setErrorMsg(isEn ? 'Both MPIN entries do not match.' : 'दोनों बार लिखा गया MPIN एक जैसा नहीं है।');
      return;
    }

    setSubmitting(true);
    try {
      const headers = getStaffAuthHeaders(true);
      headers['X-Requested-With'] = 'XMLHttpRequest';
      if (apiUrl) headers['x-apps-script-url'] = apiUrl;
      const res = await fetch('/api/staff-auth/set-mpin', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ mpin: clean }),
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setErrorMsg(data?.error || (isEn ? 'Could not save MPIN.' : 'MPIN सेव नहीं हो सका।'));
        return;
      }
      setHasMpin(true);
      setMpinSetAt(String(data.mpinSetAt || ''));
      setNewMpin('');
      setConfirmMpin('');
      setSuccessMsg(
        isEn
          ? 'Your 4-digit MPIN is saved! You can now login quickly with MPIN or Password.'
          : 'आपका 4-अंक का MPIN सेव हो गया! अब आप MPIN या पासवर्ड दोनों से लॉगिन कर सकते हैं।'
      );
    } catch {
      setErrorMsg(isEn ? 'Network error. Please try again.' : 'नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveMpin = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const headers = getStaffAuthHeaders(true);
      headers['X-Requested-With'] = 'XMLHttpRequest';
      if (apiUrl) headers['x-apps-script-url'] = apiUrl;
      const res = await fetch('/api/staff-auth/remove-mpin', {
        method: 'POST',
        credentials: 'include',
        headers,
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setErrorMsg(data?.error || (isEn ? 'Could not remove MPIN.' : 'MPIN हटाया नहीं जा सका।'));
        return;
      }
      setHasMpin(false);
      setMpinSetAt('');
      setSuccessMsg(
        isEn
          ? 'MPIN removed. You can continue logging in with your password.'
          : 'MPIN हटा दिया गया। अब आप पहले की तरह पासवर्ड से लॉगिन कर सकते हैं।'
      );
    } catch {
      setErrorMsg(isEn ? 'Network error. Please try again.' : 'नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।');
    } finally {
      setSubmitting(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!currentPassword.trim() || !newPassword.trim()) {
      setErrorMsg(isEn ? 'Please enter current and new passwords.' : 'कृपया पुराना और नया पासवर्ड दोनों दर्ज करें।');
      return;
    }
    if (newPassword.trim().length < 4) {
      setErrorMsg(isEn ? 'New password must be at least 4 characters.' : 'नया पासवर्ड कम से कम 4 अक्षरों का रखें।');
      return;
    }
    if (newPassword.trim() !== confirmPassword.trim()) {
      setErrorMsg(isEn ? 'New passwords do not match.' : 'दोनों नया पासवर्ड एक जैसा नहीं है।');
      return;
    }

    setSubmitting(true);
    try {
      const headers = getStaffAuthHeaders(true);
      headers['X-Requested-With'] = 'XMLHttpRequest';
      if (apiUrl) headers['x-apps-script-url'] = apiUrl;
      const res = await fetch('/api/staff-auth/change-password', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          currentPassword: currentPassword.trim(),
          newPassword: newPassword.trim(),
        }),
        signal: AbortSignal.timeout(12000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setErrorMsg(data?.error || (isEn ? 'Could not update password.' : 'पासवर्ड बदला नहीं जा सका।'));
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccessMsg(
        isEn
          ? 'Password updated securely!'
          : 'आपका नया पासवर्ड सुरक्षित रूप से सेव हो गया है!'
      );
    } catch {
      setErrorMsg(isEn ? 'Network error. Please try again.' : 'नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden animate-fadeIn">
        {/* Header */}
        <div className="bg-[#0c2340] px-5 py-4 text-white border-b-4 border-amber-400 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center text-base shrink-0">
              <i className="fa-solid fa-key"></i>
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold truncate">
                {isEn ? 'Password & MPIN Settings' : 'पासवर्ड / MPIN बदलें'}
              </h3>
              <p className="text-[11px] text-blue-100/90 truncate">
                {userName || 'Staff'} {designation ? `· ${designation}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
            aria-label={isEn ? 'Close' : 'बंद करें'}
          >
            ✕
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Tab Switcher */}
          <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-2xl">
            <button
              type="button"
              onClick={() => {
                setTab('mpin');
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              className={`py-2 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                tab === 'mpin'
                  ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <i className="fa-solid fa-shield-halved"></i>
              <span>{isEn ? '4-Digit MPIN' : '4-अंक MPIN'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('password');
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              className={`py-2 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                tab === 'password'
                  ? 'bg-white text-[#0c2340] border border-slate-200 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <i className="fa-solid fa-lock"></i>
              <span>{isEn ? 'Change Password' : 'पासवर्ड बदलें'}</span>
            </button>
          </div>

          {tab === 'mpin' ? (
            <form onSubmit={handleSaveMpin} className="space-y-3.5">
              <div
                className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                  hasMpin
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <div className="flex items-center gap-2 font-bold">
                  <i className={`fa-solid ${hasMpin ? 'fa-circle-check text-emerald-600' : 'fa-circle-info text-amber-600'}`}></i>
                  <span>
                    {loadingStatus
                      ? isEn ? 'Checking status...' : 'जांच हो रही है...'
                      : hasMpin
                      ? isEn ? 'Quick MPIN is Active' : 'आपका 4-अंक MPIN चालू है'
                      : isEn ? 'No MPIN Set Yet' : 'अभी MPIN सेट नहीं है'}
                  </span>
                </div>
                {hasMpin && mpinSetAt && (
                  <span className="text-[10px] font-medium text-emerald-700 shrink-0">{mpinSetAt.split(' ')[0]}</span>
                )}
              </div>

              <p className="text-[11px] text-slate-600 leading-relaxed">
                {isEn
                  ? 'Set a secret 4-digit MPIN for faster login. Your password continues to work too, and nobody (not even Manager) can see your MPIN.'
                  : 'झटपट लॉगिन के लिए 4-अंक का गुप्त MPIN बनाएं। आपका पासवर्ड भी पहले की तरह चलता रहेगा — और किसी को (मैनेजर को भी) आपका MPIN नहीं दिखेगा।'}
              </p>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {hasMpin ? (isEn ? 'New 4-Digit MPIN' : 'नया MPIN') : (isEn ? 'Choose 4-Digit MPIN' : '4-अंक MPIN')}
                  </label>
                  <input
                    type={showMpin ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={4}
                    value={newMpin}
                    onChange={(e) => setNewMpin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="••••"
                    className="w-full px-3 py-2.5 bg-white text-slate-900 font-black text-lg tracking-[0.35em] text-center rounded-xl border border-slate-300 focus:border-indigo-600 outline-none"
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
                    onChange={(e) => setConfirmMpin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="••••"
                    className="w-full px-3 py-2.5 bg-white text-slate-900 font-black text-lg tracking-[0.35em] text-center rounded-xl border border-slate-300 focus:border-indigo-600 outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-500">{isEn ? 'Avoid 1234 or 0000' : '1234 या 0000 न रखें'}</span>
                <button
                  type="button"
                  onClick={() => setShowMpin((v) => !v)}
                  className="text-indigo-700 font-bold hover:underline cursor-pointer"
                >
                  {showMpin ? (isEn ? 'Hide' : 'छिपाएं') : isEn ? 'Show' : 'देखें'}
                </button>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={submitting || newMpin.length !== 4 || confirmMpin.length !== 4}
                  className="flex-1 py-2.5 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold text-xs cursor-pointer disabled:opacity-50"
                >
                  {submitting
                    ? isEn ? 'Saving...' : 'सेव हो रहा है...'
                    : hasMpin
                    ? isEn ? 'Update MPIN' : 'MPIN बदलें'
                    : isEn ? 'Save MPIN' : 'MPIN सेव करें'}
                </button>
                {hasMpin && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleRemoveMpin}
                    className="px-3.5 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold text-xs cursor-pointer disabled:opacity-50"
                  >
                    {isEn ? 'Remove' : 'हटाएं'}
                  </button>
                )}
              </div>
            </form>
          ) : (
            <form onSubmit={handleChangePassword} className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isEn ? 'Current Password' : 'पुराना पासवर्ड'}
                </label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder={isEn ? 'Enter current password' : 'अभी का पासवर्ड लिखें'}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-indigo-600 text-sm outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isEn ? 'New Password (min 4 chars)' : 'नया पासवर्ड (कम से कम 4 अक्षर)'}
                </label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={isEn ? 'Enter new password' : 'नया पासवर्ड लिखें'}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-indigo-600 text-sm outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isEn ? 'Confirm New Password' : 'नया पासवर्ड दोबारा लिखें'}
                </label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={isEn ? 'Re-enter new password' : 'दोबारा नया पासवर्ड लिखें'}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-indigo-600 text-sm outline-none"
                />
              </div>
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => setShowPasswords((v) => !v)}
                  className="text-[11px] font-bold text-indigo-700 hover:underline cursor-pointer"
                >
                  {showPasswords ? (isEn ? 'Hide Passwords' : 'पासवर्ड छिपाएं') : isEn ? 'Show Passwords' : 'पासवर्ड देखें'}
                </button>
              </div>
              <button
                type="submit"
                disabled={submitting || !currentPassword || !newPassword || !confirmPassword}
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
              >
                {submitting
                  ? isEn ? 'Updating...' : 'अपडेट हो रहा है...'
                  : isEn ? 'Update Password' : 'नया पासवर्ड सेव करें'}
              </button>
            </form>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2">
              <i className="fa-solid fa-circle-exclamation text-rose-600 mt-0.5 shrink-0"></i>
              <span>{errorMsg}</span>
            </div>
          )}
          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-start gap-2">
              <i className="fa-solid fa-circle-check text-emerald-600 mt-0.5 shrink-0"></i>
              <span>{successMsg}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
