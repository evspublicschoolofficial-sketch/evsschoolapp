import React, { useCallback, useEffect, useState } from 'react';
import { getStaffAuthHeaders, setStoredStaffToken } from '../utils/feeRecoveryHelper';
import { downloadSchoolBackupZip, getPublicShareOrigin } from './TrialStatusBanner';

interface TenantSchoolWorkspaceProps {
  initialSchoolId: string;
  initialSchoolName?: string;
  onLogout: () => void;
}

type TenantTab = 'home' | 'students' | 'fees' | 'attendance' | 'staff' | 'notices' | 'settings';

export const TenantSchoolWorkspace: React.FC<TenantSchoolWorkspaceProps> = ({
  initialSchoolId,
  initialSchoolName = '',
  onLogout,
}) => {
  const [tab, setTab] = useState<TenantTab>('home');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [school, setSchool] = useState<any>({
    school_id: initialSchoolId,
    school_name: initialSchoolName || initialSchoolId,
    owner_name: '',
    phone: '',
    email: '',
    city: '',
    referral_code: '',
  });
  const [license, setLicense] = useState<any>(null);
  const [currentUserId, setCurrentUserId] = useState<string>('');
  const [students, setStudents] = useState<any[]>([]);
  const [fees, setFees] = useState<any[]>([]);
  const [attendance, setAttendance] = useState<any[]>([]);
  const [staff, setStaff] = useState<any[]>([]);
  const [notices, setNotices] = useState<any[]>([]);
  const [referrals, setReferrals] = useState<any>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  // Forms
  const [stuName, setStuName] = useState('');
  const [stuClass, setStuClass] = useState('');
  const [stuRoll, setStuRoll] = useState('');
  const [stuFather, setStuFather] = useState('');
  const [stuMobile, setStuMobile] = useState('');
  const [stuMonthlyFee, setStuMonthlyFee] = useState('');
  const [stuSearch, setStuSearch] = useState('');

  const [feeStudentId, setFeeStudentId] = useState('');
  const [feeStudentName, setFeeStudentName] = useState('');
  const [feeClass, setFeeClass] = useState('');
  const [feeAmount, setFeeAmount] = useState('');
  const [feeMonth, setFeeMonth] = useState(new Date().toLocaleString('en-US', { month: 'short', year: 'numeric' }));
  const [feeMode, setFeeMode] = useState('Cash');
  const [feeDate, setFeeDate] = useState(new Date().toISOString().slice(0, 10));

  const [attDate, setAttDate] = useState(new Date().toISOString().slice(0, 10));
  const [attDraft, setAttDraft] = useState<Record<string, 'Present' | 'Absent' | 'Leave'>>({});
  const [attSaving, setAttSaving] = useState(false);

  const [stfName, setStfName] = useState('');
  const [stfMobile, setStfMobile] = useState('');
  const [stfDesig, setStfDesig] = useState('Teacher');
  const [stfClass, setStfClass] = useState('');
  const [stfPass, setStfPass] = useState('');

  const [ntcTitle, setNtcTitle] = useState('');
  const [ntcMessage, setNtcMessage] = useState('');
  const [ntcAudience, setNtcAudience] = useState('All');

  const [profName, setProfName] = useState('');
  const [profOwner, setProfOwner] = useState('');
  const [profCity, setProfCity] = useState('');
  const [profEmail, setProfEmail] = useState('');

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 3500);
  };

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`/api/tenant/workspace?_t=${Date.now()}`, {
        credentials: 'include',
        headers: getStaffAuthHeaders(false),
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        setStoredStaffToken('');
        onLogout();
        return;
      }
      if (!res.ok || !data?.success) {
        setErrorMsg(data?.error || 'डेटा लोड नहीं हो सका।');
        return;
      }
      setSchool(data.school || {});
      setLicense(data.license || null);
      if (data.user?.userId) setCurrentUserId(String(data.user.userId));
      setStudents(Array.isArray(data.students) ? data.students : []);
      setFees(Array.isArray(data.fees) ? data.fees : []);
      setAttendance(Array.isArray(data.attendance) ? data.attendance : []);
      setStaff(Array.isArray(data.staff) ? data.staff : []);
      setNotices(Array.isArray(data.notices) ? data.notices : []);
      setReferrals(data.referrals || null);

      setProfName(data.school?.school_name || '');
      setProfOwner(data.school?.owner_name || '');
      setProfCity(data.school?.city || '');
      setProfEmail(data.school?.email || '');
    } catch {
      setErrorMsg('नेटवर्क त्रुटि — कृपया पुनः प्रयास करें।');
    } finally {
      setLoading(false);
    }
  }, [onLogout]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    document.title = `${school?.school_name || 'My School'} — School ERP`;
  }, [school?.school_name]);

  useEffect(() => {
    const nextDraft: Record<string, 'Present' | 'Absent' | 'Leave'> = {};
    for (const s of students) {
      const existing = attendance.find((a) => a.Date === attDate && a.Student_ID === s.Student_ID);
      nextDraft[s.Student_ID] =
        existing?.Status === 'Absent' ? 'Absent' : existing?.Status === 'Leave' ? 'Leave' : 'Present';
    }
    setAttDraft(nextDraft);
  }, [attDate, students, attendance]);

  const isReadOnly = Boolean(license?.isReadOnly);

  const handleLogoutClick = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
    } catch {}
    setStoredStaffToken('');
    onLogout();
  };

  const handleBackup = async () => {
    setBackupBusy(true);
    const out = await downloadSchoolBackupZip();
    setBackupBusy(false);
    if (out.ok) notify('ok', 'आपके स्कूल का CSV/ZIP बैकअप डाउनलोड हो गया!');
    else notify('err', out.error || 'बैकअप डाउनलोड विफल');
  };

  const apiMutate = async (url: string, method: 'POST' | 'DELETE', body?: any) => {
    const res = await fetch(url, {
      method,
      credentials: 'include',
      headers: getStaffAuthHeaders(method === 'POST'),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      notify('err', data?.error || 'कार्रवाई पूरी नहीं हो सकी।');
      return null;
    }
    return data;
  };

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const out = await apiMutate('/api/tenant/students', 'POST', {
      studentName: stuName,
      className: stuClass,
      rollNumber: stuRoll,
      fatherName: stuFather,
      parentMobile: stuMobile,
      monthlyFee: Number(stuMonthlyFee) || 0,
    });
    if (out) {
      setStuName('');
      setStuRoll('');
      setStuFather('');
      setStuMobile('');
      setStuMonthlyFee('');
      notify('ok', 'छात्र जुड़ गया!');
      loadWorkspace();
    }
  };

  const handleAddFee = async (e: React.FormEvent) => {
    e.preventDefault();
    const out = await apiMutate('/api/tenant/fees', 'POST', {
      studentId: feeStudentId,
      studentName: feeStudentName,
      className: feeClass,
      amountPaid: Number(feeAmount) || 0,
      monthLabel: feeMonth,
      paymentMode: feeMode,
      paymentDate: feeDate,
    });
    if (out) {
      setFeeAmount('');
      notify('ok', `रसीद ${out.fee?.Receipt_No || ''} सेव हो गई!`);
      loadWorkspace();
    }
  };

  const handleSaveAttendance = async () => {
    if (students.length === 0) return;
    setAttSaving(true);
    const records = students.map((s) => ({
      studentId: s.Student_ID,
      studentName: s.Student_Name,
      className: s.Class,
      status: attDraft[s.Student_ID] || 'Present',
    }));
    const out = await apiMutate('/api/tenant/attendance', 'POST', { date: attDate, records });
    setAttSaving(false);
    if (out) {
      notify('ok', `${out.count} छात्रों की हाज़िरी सेव हो गई!`);
      loadWorkspace();
    }
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    const out = await apiMutate('/api/tenant/staff', 'POST', {
      name: stfName,
      mobile: stfMobile,
      designation: stfDesig,
      assignedClass: stfClass,
      password: stfPass,
    });
    if (out) {
      setStfName('');
      setStfMobile('');
      setStfClass('');
      setStfPass('');
      notify('ok', 'स्टाफ सदस्य जुड़ गया!');
      loadWorkspace();
    }
  };

  const handleAddNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    const out = await apiMutate('/api/tenant/notices', 'POST', {
      title: ntcTitle,
      message: ntcMessage,
      audience: ntcAudience,
    });
    if (out) {
      setNtcTitle('');
      setNtcMessage('');
      notify('ok', 'नोटिस प्रकाशित हो गया!');
      loadWorkspace();
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const out = await apiMutate('/api/tenant/profile', 'POST', {
      schoolName: profName,
      ownerName: profOwner,
      city: profCity,
      email: profEmail,
    });
    if (out) {
      notify('ok', 'स्कूल प्रोफ़ाइल अपडेट हो गई!');
      loadWorkspace();
    }
  };

  const totalFees = fees.reduce((s, f) => s + (Number(f.Amount_Paid) || 0), 0);
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayPresent = attendance.filter((a) => a.Date === todayStr && a.Status === 'Present').length;
  const filteredStudents = students.filter((s) =>
    `${s.Student_Name} ${s.Class} ${s.Father_Name} ${s.Parent_Mobile}`.toLowerCase().includes(stuSearch.trim().toLowerCase())
  );

  const ownRefCode = referrals?.referralCode || school?.referral_code || '';
  const ownRefLink = ownRefCode
    ? `${getPublicShareOrigin()}/?signup=1&ref=${encodeURIComponent(ownRefCode)}`
    : '';

  const NAV: Array<{ id: TenantTab; icon: string; label: string }> = [
    { id: 'home', icon: 'fa-house', label: 'डैशबोर्ड' },
    { id: 'students', icon: 'fa-user-graduate', label: 'छात्र' },
    { id: 'fees', icon: 'fa-indian-rupee-sign', label: 'फ़ीस' },
    { id: 'attendance', icon: 'fa-calendar-check', label: 'हाज़िरी' },
    { id: 'staff', icon: 'fa-chalkboard-user', label: 'स्टाफ' },
    { id: 'notices', icon: 'fa-bullhorn', label: 'नोटिस' },
    { id: 'settings', icon: 'fa-gear', label: 'प्रोफ़ाइल / रेफरल' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 font-sans">
      {/* Dynamic Tenant Header (Zero E.V.S. branding!) */}
      <header className="bg-slate-900 text-white border-b-4 border-emerald-400 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center shrink-0">
              <i className="fa-solid fa-school text-lg"></i>
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-lg font-extrabold truncate">
                {school?.school_name || initialSchoolName || 'My School'}
              </h1>
              <div className="text-[11px] text-slate-300 flex items-center gap-2 flex-wrap">
                <span className="font-mono">{school?.school_id || initialSchoolId}</span>
                {school?.city && <span>• {school.city}</span>}
                {license && (
                  <span
                    className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                      isReadOnly ? 'bg-rose-500/30 text-rose-200' : 'bg-emerald-500/30 text-emerald-200'
                    }`}
                  >
                    {isReadOnly
                      ? 'Read-Only मोड'
                      : license.daysRemaining !== null
                      ? `${license.plan} · ${license.daysRemaining} दिन शेष`
                      : license.plan}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleBackup}
              disabled={backupBusy}
              className="hidden sm:flex px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-bold items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <i className={`fa-solid ${backupBusy ? 'fa-spinner fa-spin' : 'fa-file-zipper'}`}></i>
              <span>बैकअप ZIP</span>
            </button>
            <button
              type="button"
              onClick={handleLogoutClick}
              className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-right-from-bracket"></i>
              <span>लॉगआउट</span>
            </button>
          </div>
        </div>

        {/* Tab Bar */}
        <nav className="max-w-6xl mx-auto px-3 pb-2 flex items-center gap-1.5 overflow-x-auto">
          {NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                tab === item.id
                  ? 'bg-emerald-400 text-slate-950'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
              }`}
            >
              <i className={`fa-solid ${item.icon}`}></i>
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-5 space-y-4">
        {toast && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs sm:text-sm font-bold shadow-sm border ${
              toast.kind === 'ok'
                ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                : 'bg-rose-50 text-rose-900 border-rose-300'
            }`}
          >
            {toast.text}
          </div>
        )}

        {(isReadOnly || (license?.daysRemaining !== null && license?.daysRemaining <= 7)) && (
          <div
            className={`rounded-2xl border-2 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm ${
              isReadOnly ? 'bg-rose-50 border-rose-300 text-rose-950' : 'bg-amber-50 border-amber-300 text-amber-950'
            }`}
          >
            <div className="font-bold">
              {isReadOnly
                ? 'आपका फ्री ट्रायल समाप्त हो गया है — पोर्टल अभी Read-Only मोड में है। आपका सारा डेटा सुरक्षित है और आप ZIP बैकअप कभी भी डाउनलोड कर सकते हैं।'
                : `ट्रायल समाप्त होने में ${license.daysRemaining} दिन शेष हैं (${license.expiryDate})।`}
            </div>
            <button
              type="button"
              onClick={handleBackup}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold text-xs cursor-pointer shrink-0 w-fit"
            >
              बैकअप ZIP डाउनलोड
            </button>
          </div>
        )}

        {loading ? (
          <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center text-slate-500 font-bold">
            <i className="fa-solid fa-spinner fa-spin mr-2"></i>
            आपका स्कूल डैशबोर्ड लोड हो रहा है...
          </div>
        ) : errorMsg ? (
          <div className="bg-rose-50 rounded-2xl border border-rose-200 p-6 text-center text-rose-900 font-bold">
            {errorMsg}
          </div>
        ) : (
          <>
            {tab === 'home' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
                    <div className="text-xs font-bold text-slate-500">कुल छात्र</div>
                    <div className="text-2xl font-black text-slate-900 mt-1">{students.length}</div>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
                    <div className="text-xs font-bold text-slate-500">कुल फ़ीस जमा</div>
                    <div className="text-2xl font-black text-emerald-700 mt-1">₹{totalFees.toLocaleString('en-IN')}</div>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
                    <div className="text-xs font-bold text-slate-500">आज उपस्थित</div>
                    <div className="text-2xl font-black text-blue-700 mt-1">{todayPresent}</div>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
                    <div className="text-xs font-bold text-slate-500">कुल स्टाफ</div>
                    <div className="text-2xl font-black text-indigo-700 mt-1">{staff.length}</div>
                  </div>
                </div>

                {students.length === 0 && (
                  <div className="bg-emerald-50 rounded-3xl border-2 border-emerald-200 p-6 space-y-2">
                    <h2 className="text-lg font-black text-emerald-950">
                      स्वागत है, {school?.owner_name || 'प्रबंधक'}! आपका बिल्कुल नया स्कूल तैयार है
                    </h2>
                    <p className="text-xs sm:text-sm text-emerald-900">
                      यह डैशबोर्ड पूरी तरह ज़ीरो से शुरू हुआ है और सिर्फ़ आपके स्कूल (<strong>{school?.school_id}</strong>) का डेटा दिखाता है।
                      जब भी आप दोबारा अपने मोबाइल नंबर और पासवर्ड से लॉगिन करेंगे, ठीक यहीं से चालू होगा।
                    </p>
                    <div className="flex flex-wrap gap-2 pt-2">
                      <button type="button" onClick={() => setTab('students')} className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold cursor-pointer">
                        पहला छात्र जोड़ें →
                      </button>
                      <button type="button" onClick={() => setTab('staff')} className="px-4 py-2 rounded-xl bg-white border border-emerald-300 text-emerald-900 text-xs font-extrabold cursor-pointer">
                        टीचर / स्टाफ जोड़ें
                      </button>
                    </div>
                  </div>
                )}

                <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <h3 className="font-extrabold text-sm text-slate-900">त्वरित कार्य</h3>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      { t: 'students' as TenantTab, icon: 'fa-user-plus', label: 'छात्र जोड़ें', cls: 'bg-sky-50 text-sky-900 border-sky-200' },
                      { t: 'fees' as TenantTab, icon: 'fa-receipt', label: 'फ़ीस रसीद काटें', cls: 'bg-emerald-50 text-emerald-900 border-emerald-200' },
                      { t: 'attendance' as TenantTab, icon: 'fa-clipboard-check', label: 'हाज़िरी लगाएँ', cls: 'bg-amber-50 text-amber-900 border-amber-200' },
                      { t: 'notices' as TenantTab, icon: 'fa-bullhorn', label: 'नोटिस भेजें', cls: 'bg-purple-50 text-purple-900 border-purple-200' },
                    ].map((a) => (
                      <button
                        key={a.t}
                        type="button"
                        onClick={() => setTab(a.t)}
                        className={`p-3 rounded-xl border font-bold text-xs flex items-center gap-2 cursor-pointer ${a.cls}`}
                      >
                        <i className={`fa-solid ${a.icon}`}></i>
                        <span>{a.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === 'students' && (
              <div className="space-y-4">
                <form onSubmit={handleAddStudent} className="bg-white rounded-2xl border border-slate-200 p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <h3 className="sm:col-span-3 font-extrabold text-sm">नया छात्र जोड़ें</h3>
                  <input required value={stuName} onChange={(e) => setStuName(e.target.value)} placeholder="छात्र का नाम *" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <input required value={stuClass} onChange={(e) => setStuClass(e.target.value)} placeholder="कक्षा (जैसे: 5th / Nursery) *" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <input value={stuRoll} onChange={(e) => setStuRoll(e.target.value)} placeholder="रोल नंबर" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <input value={stuFather} onChange={(e) => setStuFather(e.target.value)} placeholder="पिता का नाम" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <input value={stuMobile} maxLength={10} onChange={(e) => setStuMobile(e.target.value.replace(/\D/g, ''))} placeholder="अभिभावक मोबाइल" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <input type="number" value={stuMonthlyFee} onChange={(e) => setStuMonthlyFee(e.target.value)} placeholder="मासिक फ़ीस (₹)" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <button type="submit" disabled={isReadOnly} className="sm:col-span-3 w-fit px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50">
                    छात्र सेव करें
                  </button>
                </form>

                <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-extrabold text-sm">छात्र सूची ({filteredStudents.length})</h3>
                    <input value={stuSearch} onChange={(e) => setStuSearch(e.target.value)} placeholder="नाम, कक्षा या मोबाइल खोजें..." className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs w-full sm:w-64" />
                  </div>
                  {filteredStudents.length === 0 ? (
                    <div className="text-center py-6 text-xs text-slate-500">अभी कोई छात्र नहीं जोड़ा गया है।</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-100 text-slate-700">
                          <tr>
                            <th className="p-2.5">नाम</th>
                            <th className="p-2.5">कक्षा</th>
                            <th className="p-2.5">रोल</th>
                            <th className="p-2.5">पिता</th>
                            <th className="p-2.5">मोबाइल</th>
                            <th className="p-2.5">फ़ीस</th>
                            <th className="p-2.5 text-right">हटाएँ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredStudents.map((s) => (
                            <tr key={s.record_key}>
                              <td className="p-2.5 font-bold">{s.Student_Name}</td>
                              <td className="p-2.5">{s.Class}</td>
                              <td className="p-2.5">{s.Roll_Number || '-'}</td>
                              <td className="p-2.5">{s.Father_Name || '-'}</td>
                              <td className="p-2.5 font-mono">{s.Parent_Mobile || '-'}</td>
                              <td className="p-2.5">₹{s.Monthly_Fee || 0}</td>
                              <td className="p-2.5 text-right">
                                {!isReadOnly && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const out = await apiMutate(`/api/tenant/students/${encodeURIComponent(s.record_key)}`, 'DELETE');
                                      if (out) { notify('ok', 'छात्र हटाया गया।'); loadWorkspace(); }
                                    }}
                                    className="text-rose-600 hover:underline font-bold cursor-pointer"
                                  >
                                    हटाएँ
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'fees' && (
              <div className="space-y-4">
                <form onSubmit={handleAddFee} className="bg-white rounded-2xl border border-slate-200 p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <h3 className="sm:col-span-3 font-extrabold text-sm">नई फ़ीस रसीद दर्ज करें</h3>
                  {students.length > 0 && (
                    <select
                      value={feeStudentId}
                      onChange={(e) => {
                        const sid = e.target.value;
                        setFeeStudentId(sid);
                        const st = students.find((x) => x.Student_ID === sid);
                        if (st) {
                          setFeeStudentName(st.Student_Name);
                          setFeeClass(st.Class);
                          if (st.Monthly_Fee) setFeeAmount(String(st.Monthly_Fee));
                        }
                      }}
                      className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                      disabled={isReadOnly}
                    >
                      <option value="">-- छात्र चुनें --</option>
                      {students.map((s) => (
                        <option key={s.Student_ID} value={s.Student_ID}>{s.Student_Name} ({s.Class})</option>
                      ))}
                    </select>
                  )}
                  <input required value={feeStudentName} onChange={(e) => setFeeStudentName(e.target.value)} placeholder="छात्र का नाम *" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <input value={feeClass} onChange={(e) => setFeeClass(e.target.value)} placeholder="कक्षा" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <input required type="number" min="1" value={feeAmount} onChange={(e) => setFeeAmount(e.target.value)} placeholder="जमा राशि (₹) *" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <input value={feeMonth} onChange={(e) => setFeeMonth(e.target.value)} placeholder="महीना" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <select value={feeMode} onChange={(e) => setFeeMode(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white" disabled={isReadOnly}>
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="Bank">Bank</option>
                  </select>
                  <input type="date" value={feeDate} onChange={(e) => setFeeDate(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <button type="submit" disabled={isReadOnly} className="sm:col-span-3 w-fit px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50">
                    रसीद सेव करें
                  </button>
                </form>

                <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="font-extrabold text-sm">फ़ीस इतिहास ({fees.length})</h3>
                    <span className="text-xs font-black text-emerald-700">कुल: ₹{totalFees.toLocaleString('en-IN')}</span>
                  </div>
                  {fees.length === 0 ? (
                    <div className="text-center py-6 text-xs text-slate-500">अभी कोई फ़ीस रसीद नहीं कटी है।</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-100">
                          <tr>
                            <th className="p-2.5">रसीद</th>
                            <th className="p-2.5">छात्र</th>
                            <th className="p-2.5">कक्षा</th>
                            <th className="p-2.5">माह</th>
                            <th className="p-2.5">राशि</th>
                            <th className="p-2.5">मोड</th>
                            <th className="p-2.5">तिथि</th>
                            <th className="p-2.5 text-right">हटाएँ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {fees.map((f) => (
                            <tr key={f.record_key}>
                              <td className="p-2.5 font-mono">{f.Receipt_No}</td>
                              <td className="p-2.5 font-bold">{f.Student_Name}</td>
                              <td className="p-2.5">{f.Class || '-'}</td>
                              <td className="p-2.5">{f.Month_Label}</td>
                              <td className="p-2.5 font-bold text-emerald-700">₹{f.Amount_Paid}</td>
                              <td className="p-2.5">{f.Payment_Mode}</td>
                              <td className="p-2.5">{f.Payment_Date}</td>
                              <td className="p-2.5 text-right">
                                {!isReadOnly && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const out = await apiMutate(`/api/tenant/fees/${encodeURIComponent(f.record_key)}`, 'DELETE');
                                      if (out) { notify('ok', 'रसीद हटाई गई।'); loadWorkspace(); }
                                    }}
                                    className="text-rose-600 hover:underline font-bold cursor-pointer"
                                  >
                                    हटाएँ
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'attendance' && (
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-extrabold text-sm">दैनिक हाज़िरी</h3>
                  <div className="flex items-center gap-2">
                    <input type="date" value={attDate} onChange={(e) => setAttDate(e.target.value)} className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs" />
                    <button type="button" onClick={handleSaveAttendance} disabled={isReadOnly || attSaving || students.length === 0} className="px-4 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50">
                      {attSaving ? 'सेव हो रहा...' : 'हाज़िरी सेव करें'}
                    </button>
                  </div>
                </div>
                {students.length === 0 ? (
                  <div className="text-center py-6 text-xs text-slate-500">हाज़िरी के लिए पहले "छात्र" टैब में छात्र जोड़ें।</div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {students.map((s) => (
                      <div key={s.Student_ID} className="py-2.5 flex items-center justify-between gap-3">
                        <div>
                          <div className="text-sm font-bold">{s.Student_Name}</div>
                          <div className="text-[11px] text-slate-500">{s.Class}</div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {(['Present', 'Absent', 'Leave'] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              disabled={isReadOnly}
                              onClick={() => setAttDraft((prev) => ({ ...prev, [s.Student_ID]: st }))}
                              className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer border ${
                                attDraft[s.Student_ID] === st
                                  ? st === 'Present'
                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                    : st === 'Absent'
                                    ? 'bg-rose-600 text-white border-rose-600'
                                    : 'bg-amber-500 text-white border-amber-500'
                                  : 'bg-white text-slate-600 border-slate-300'
                              }`}
                            >
                              {st === 'Present' ? 'उपस्थित' : st === 'Absent' ? 'अनुपस्थित' : 'छुट्टी'}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'staff' && (
              <div className="space-y-4">
                <form onSubmit={handleAddStaff} className="bg-white rounded-2xl border border-slate-200 p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <h3 className="sm:col-span-3 font-extrabold text-sm">नया टीचर / स्टाफ जोड़ें</h3>
                  <input required value={stfName} onChange={(e) => setStfName(e.target.value)} placeholder="पूरा नाम *" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <input required maxLength={10} value={stfMobile} onChange={(e) => setStfMobile(e.target.value.replace(/\D/g, ''))} placeholder="मोबाइल नंबर (10 अंक) *" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <select value={stfDesig} onChange={(e) => setStfDesig(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white" disabled={isReadOnly}>
                    <option value="Teacher">Teacher</option>
                    <option value="Principal">Principal</option>
                    <option value="Accountant">Accountant</option>
                    <option value="Clerk">Clerk</option>
                  </select>
                  <input value={stfClass} onChange={(e) => setStfClass(e.target.value)} placeholder="ज़िम्मेदारी / कक्षा" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <input type="password" value={stfPass} onChange={(e) => setStfPass(e.target.value)} placeholder="लॉगिन पासवर्ड (कम से कम 6 अक्षर)" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <button type="submit" disabled={isReadOnly} className="px-5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50">
                    स्टाफ सेव करें
                  </button>
                </form>

                <div className="bg-white rounded-2xl border border-slate-200 p-4 divide-y divide-slate-100">
                  {staff.map((m) => {
                    const isSelf = Boolean(currentUserId && (m.User_ID === currentUserId || m.record_key === currentUserId));
                    return (
                      <div key={m.record_key || m.User_ID} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <div className="font-bold text-slate-900">
                            {m.Name} <span className="text-slate-500">({m.Designation})</span>
                          </div>
                          <div className="text-slate-500 font-mono">
                            {m.Mobile_number} {m.Assigned_Class ? `• ${m.Assigned_Class}` : ''}
                          </div>
                        </div>
                        {isSelf ? (
                          <span className="text-slate-400 font-semibold text-[11px]">आप</span>
                        ) : (
                          !isReadOnly && (
                            <button
                              type="button"
                              onClick={async () => {
                                const out = await apiMutate(`/api/tenant/staff/${encodeURIComponent(m.record_key || m.User_ID)}`, 'DELETE');
                                if (out) { notify('ok', 'स्टाफ हटाया गया।'); loadWorkspace(); }
                              }}
                              className="text-rose-600 font-bold cursor-pointer"
                            >
                              हटाएँ
                            </button>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {tab === 'notices' && (
              <div className="space-y-4">
                <form onSubmit={handleAddNotice} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <h3 className="font-extrabold text-sm">नया नोटिस प्रकाशित करें</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input required value={ntcTitle} onChange={(e) => setNtcTitle(e.target.value)} placeholder="नोटिस शीर्षक *" className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                    <select value={ntcAudience} onChange={(e) => setNtcAudience(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white" disabled={isReadOnly}>
                      <option value="All">सभी के लिए</option>
                      <option value="Parents">अभिभावक</option>
                      <option value="Staff">स्टाफ</option>
                    </select>
                  </div>
                  <textarea required rows={3} value={ntcMessage} onChange={(e) => setNtcMessage(e.target.value)} placeholder="पूरा संदेश लिखें..." className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  <button type="submit" disabled={isReadOnly} className="px-5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50">
                    नोटिस प्रकाशित करें
                  </button>
                </form>

                <div className="space-y-2.5">
                  {notices.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center text-xs text-slate-500">अभी कोई नोटिस नहीं है।</div>
                  ) : (
                    notices.map((n) => (
                      <div key={n.record_key} className="bg-white rounded-2xl border border-slate-200 p-4 flex items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-extrabold">{n.Title}</div>
                          <div className="text-xs text-slate-600 mt-1">{n.Message}</div>
                          <div className="text-[11px] text-slate-400 mt-1">{n.Date} • {n.Audience}</div>
                        </div>
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={async () => {
                              const out = await apiMutate(`/api/tenant/notices/${encodeURIComponent(n.record_key)}`, 'DELETE');
                              if (out) { notify('ok', 'नोटिस हटाया गया।'); loadWorkspace(); }
                            }}
                            className="text-xs text-rose-600 font-bold cursor-pointer shrink-0"
                          >
                            हटाएँ
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {tab === 'settings' && (
              <div className="space-y-4">
                <form onSubmit={handleSaveProfile} className="bg-white rounded-2xl border border-slate-200 p-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <h3 className="sm:col-span-2 font-extrabold text-sm">स्कूल प्रोफ़ाइल संपादित करें</h3>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">स्कूल का नाम</label>
                    <input value={profName} onChange={(e) => setProfName(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">प्रबंधक / प्रिंसिपल</label>
                    <input value={profOwner} onChange={(e) => setProfOwner(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">शहर / ज़िला</label>
                    <input value={profCity} onChange={(e) => setProfCity(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">ईमेल</label>
                    <input value={profEmail} onChange={(e) => setProfEmail(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" disabled={isReadOnly} />
                  </div>
                  <button type="submit" disabled={isReadOnly} className="sm:col-span-2 w-fit px-5 py-2 rounded-xl bg-slate-900 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50">
                    प्रोफ़ाइल सेव करें
                  </button>
                </form>

                <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <h3 className="font-extrabold text-sm">आपका रेफरल लिंक व क्रेडिट</h3>
                  <div className="text-xl font-black font-mono text-emerald-700">{ownRefCode}</div>
                  {ownRefLink && (
                    <div className="text-xs font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 break-all">
                      {ownRefLink}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(ownRefLink);
                          notify('ok', 'रेफरल लिंक कॉपी हो गया!');
                        } catch {}
                      }}
                      className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
                    >
                      लिंक कॉपी करें
                    </button>
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(`अपने स्कूल के लिए School ERP का 30 दिन का निःशुल्क ट्रायल शुरू करें — छात्र, फ़ीस, हाज़िरी और स्टाफ प्रबंधन के लिए अलग सुरक्षित डैशबोर्ड:\n${ownRefLink}`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 rounded-xl bg-green-600 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <i className="fa-brands fa-whatsapp"></i>
                      <span>WhatsApp पर शेयर</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleBackup}
                      disabled={backupBusy}
                      className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                    >
                      {backupBusy ? 'तैयार हो रहा...' : 'ZIP बैकअप डाउनलोड'}
                    </button>
                  </div>
                  <div className="text-xs text-slate-500">
                    कुल रेफरल: <strong>{referrals?.totalReferred ?? 0}</strong> · Pending: <strong>{referrals?.pendingCount ?? 0}</strong> · उपलब्ध क्रेडिट: <strong>₹{referrals?.availableCredit ?? 0}</strong>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
};
