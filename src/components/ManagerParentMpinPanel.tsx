import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getStaffAuthHeaders } from '../utils/feeRecoveryHelper';

interface FamilyMpinRow {
  mobileLast10: string;
  fatherName: string;
  studentNames: string[];
  studentCount: number;
  classes: string[];
  hasDob: boolean;
  hasAdmission: boolean;
  mpinSet: boolean;
  setAt: string;
  resetAt: string;
  resetBy: string;
  isLocked: boolean;
  lockedUntilMs: number;
  remainingMinutes: number;
  failedAttempts: number;
}

interface ManagerParentMpinPanelProps {
  currentLang: 'en' | 'hi';
  getClassName: (code: string) => string;
  apiUrl: string;
}

export const ManagerParentMpinPanel: React.FC<ManagerParentMpinPanelProps> = ({
  currentLang,
  getClassName,
  apiUrl,
}) => {
  const isEn = currentLang === 'en';
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [schoolCode, setSchoolCode] = useState<string>('EVS');
  const [families, setFamilies] = useState<FamilyMpinRow[]>([]);
  const [stats, setStats] = useState({
    totalFamilies: 0,
    mpinSetCount: 0,
    pendingSetupCount: 0,
    lockedCount: 0,
  });
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'set' | 'pending' | 'locked'>('all');
  const [resettingMobile, setResettingMobile] = useState<string | null>(null);
  const [lastResetBanner, setLastResetBanner] = useState<{ mobile: string; whatsappHref: string } | null>(null);

  const loadFamilies = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = getStaffAuthHeaders(false);
      headers['x-apps-script-url'] = apiUrl;
      const res = await fetch('/api/parent-auth/manager-families', {
        credentials: 'include',
        headers,
        signal: AbortSignal.timeout(12000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error || (isEn ? 'Unable to load family MPIN list.' : 'पैरेंट MPIN सूची लोड नहीं हो सकी।'));
        return;
      }
      setSchoolCode(String(data.schoolCode || 'EVS'));
      setFamilies(Array.isArray(data.families) ? data.families : []);
      if (data.stats) setStats(data.stats);
    } catch {
      setError(isEn ? 'Network error loading MPIN status.' : 'नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।');
    } finally {
      setLoading(false);
    }
  }, [apiUrl, isEn]);

  useEffect(() => {
    loadFamilies();
  }, [loadFamilies]);

  const handleReset = async (fam: FamilyMpinRow) => {
    setResettingMobile(fam.mobileLast10);
    setError(null);
    try {
      const headers = getStaffAuthHeaders(true);
      headers['x-apps-script-url'] = apiUrl;
      headers['X-Requested-With'] = 'XMLHttpRequest';
      const res = await fetch('/api/parent-auth/manager-reset', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ mobile: fam.mobileLast10 }),
        signal: AbortSignal.timeout(12000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error || (isEn ? 'Failed to reset MPIN.' : 'MPIN रीसेट नहीं हो सका।'));
        return;
      }
      setLastResetBanner({
        mobile: fam.mobileLast10,
        whatsappHref: String(data.whatsappHref || ''),
      });
      await loadFamilies();
    } catch {
      setError(isEn ? 'Network error while resetting MPIN.' : 'MPIN रीसेट करते समय नेटवर्क त्रुटि।');
    } finally {
      setResettingMobile(null);
    }
  };

  const filteredFamilies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return families.filter((f) => {
      if (filter === 'set' && !f.mpinSet) return false;
      if (filter === 'pending' && f.mpinSet) return false;
      if (filter === 'locked' && !f.isLocked) return false;
      if (!q) return true;
      return (
        f.mobileLast10.includes(q) ||
        f.fatherName.toLowerCase().includes(q) ||
        f.studentNames.some((n) => n.toLowerCase().includes(q)) ||
        f.classes.some((c) => getClassName(c).toLowerCase().includes(q) || c.toLowerCase().includes(q))
      );
    });
  }, [families, filter, search, getClassName]);

  return (
    <div className="space-y-4">
      {/* Privacy reassurance banner */}
      <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-start gap-2.5 text-xs text-indigo-950">
          <i className="fa-solid fa-shield-halved text-indigo-600 text-base mt-0.5 shrink-0"></i>
          <div>
            <div className="font-extrabold">
              {isEn
                ? `School Code: ${schoolCode} · Zero-Knowledge MPIN Privacy`
                : `स्कूल कोड: ${schoolCode} · किसी का भी MPIN मैनेजर को नहीं दिखता`}
            </div>
            <p className="text-[11px] text-indigo-800 mt-0.5">
              {isEn
                ? 'One MPIN covers all children under the same mobile number. If a parent forgets their MPIN, click Reset and send the ready WhatsApp note.'
                : 'एक ही मोबाइल नंबर के सभी बच्चों के लिए 1 MPIN काम करता है। अगर कोई पैरेंट MPIN भूल जाएं, तो नीचे "रीसेट करें" दबाएं और WhatsApp सूचना भेज दें।'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadFamilies}
          disabled={loading}
          className="px-3 py-2 rounded-xl bg-white border border-indigo-200 text-xs font-bold text-indigo-900 hover:bg-indigo-100 flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
        >
          <i className={`fa-solid fa-rotate-right ${loading ? 'fa-spin' : ''}`}></i>
          <span>{isEn ? 'Refresh' : 'रिफ्रेश'}</span>
        </button>
      </div>

      {/* Last reset confirmation + 1-click WhatsApp send */}
      {lastResetBanner && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-emerald-900 font-semibold flex items-center gap-2">
            <i className="fa-solid fa-circle-check text-emerald-600 text-base"></i>
            <span>
              {isEn
                ? `MPIN cleared for +91 ${lastResetBanner.mobile}. They can now create a fresh MPIN using DOB/Admission No.`
                : `+91 ${lastResetBanner.mobile} का MPIN रीसेट हो गया! अब पैरेंट DOB या Admission नं. डालकर नया MPIN बना सकते हैं।`}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {lastResetBanner.whatsappHref && (
              <a
                href={lastResetBanner.whatsappHref}
                target="_blank"
                rel="noreferrer"
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs"
              >
                <i className="fa-brands fa-whatsapp text-sm"></i>
                <span>{isEn ? 'Notify on WhatsApp' : 'WhatsApp पर बताएं'}</span>
              </a>
            )}
            <button
              type="button"
              onClick={() => setLastResetBanner(null)}
              className="px-2 py-1.5 text-emerald-700 hover:text-emerald-950 text-xs font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <i className="fa-solid fa-triangle-exclamation text-rose-600"></i>
          <span>{error}</span>
        </div>
      )}

      {/* Summary Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <span className="text-[11px] text-slate-500 font-medium block">
            {isEn ? 'Total Families' : 'कुल परिवार'}
          </span>
          <span className="text-lg font-bold text-slate-900 tabular-nums">{stats.totalFamilies}</span>
        </div>
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
          <span className="text-[11px] text-emerald-800 font-medium block">
            {isEn ? 'MPIN Set' : 'MPIN बन चुका'}
          </span>
          <span className="text-lg font-bold text-emerald-900 tabular-nums">{stats.mpinSetCount}</span>
        </div>
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
          <span className="text-[11px] text-amber-800 font-medium block">
            {isEn ? 'Pending First Setup' : 'पहली बार बाकी'}
          </span>
          <span className="text-lg font-bold text-amber-900 tabular-nums">{stats.pendingSetupCount}</span>
        </div>
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
          <span className="text-[11px] text-rose-800 font-medium block">
            {isEn ? 'Temporarily Locked' : 'लॉक खाते'}
          </span>
          <span className="text-lg font-bold text-rose-900 tabular-nums">{stats.lockedCount}</span>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-xs pointer-events-none">
            <i className="fa-solid fa-magnifying-glass"></i>
          </span>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isEn ? 'Search mobile, student or father name...' : 'मोबाइल, बच्चे या पिता का नाम खोजें...'}
            className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm outline-none focus:border-blue-800"
          />
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              { id: 'all', hi: 'सभी', en: 'All' },
              { id: 'set', hi: 'MPIN सेट', en: 'Set' },
              { id: 'pending', hi: 'बाकी', en: 'Pending' },
              { id: 'locked', hi: 'लॉक', en: 'Locked' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                filter === tab.id
                  ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {isEn ? tab.en : tab.hi}
            </button>
          ))}
        </div>
      </div>

      {/* Family List */}
      {loading && families.length === 0 ? (
        <div className="text-center py-10 text-slate-500 text-xs font-semibold">
          <i className="fa-solid fa-spinner fa-spin mr-2"></i>
          {isEn ? 'Loading family accounts...' : 'परिवारों की सूची लोड हो रही है...'}
        </div>
      ) : filteredFamilies.length === 0 ? (
        <div className="text-center py-10 text-slate-400 text-xs">
          {isEn ? 'No matching family found.' : 'कोई परिवार नहीं मिला।'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredFamilies.map((fam) => {
            const isBusy = resettingMobile === fam.mobileLast10;
            return (
              <div
                key={fam.mobileLast10}
                className={`p-3.5 rounded-2xl border bg-white space-y-2.5 ${
                  fam.isLocked ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-black text-slate-900 tabular-nums">
                      +91 {fam.mobileLast10}
                    </div>
                    {fam.fatherName && (
                      <div className="text-xs text-slate-600 font-medium truncate">
                        {isEn ? 'Father:' : 'पिता:'} {fam.fatherName}
                      </div>
                    )}
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                      fam.isLocked
                        ? 'bg-rose-100 text-rose-800 border border-rose-200'
                        : fam.mpinSet
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                        : 'bg-amber-100 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {fam.isLocked
                      ? isEn
                        ? `Locked (${fam.remainingMinutes}m)`
                        : `लॉक (${fam.remainingMinutes} मि.)`
                      : fam.mpinSet
                      ? isEn
                        ? 'MPIN Active'
                        : 'MPIN सेट है'
                      : isEn
                      ? 'Pending Setup'
                      : 'सेट बाकी'}
                  </span>
                </div>

                <div className="text-[11px] text-slate-700 bg-slate-50 border border-slate-100 rounded-xl p-2 space-y-1">
                  <div className="font-bold text-slate-800">
                    {fam.studentCount} {isEn ? (fam.studentCount > 1 ? 'Children:' : 'Child:') : 'बच्चे:'}{' '}
                    <span className="font-normal text-slate-700">{fam.studentNames.join(', ')}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                    <span>{fam.classes.map((c) => getClassName(c) || c).join(', ')}</span>
                    <span>•</span>
                    <span>
                      {fam.hasDob
                        ? isEn
                          ? 'DOB Ready'
                          : 'DOB उपलब्ध'
                        : fam.hasAdmission
                        ? isEn
                          ? 'Adm No. Ready'
                          : 'Admission नं. उपलब्ध'
                        : isEn
                        ? 'Add DOB/Adm'
                        : 'DOB/Adm जोड़ें'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleReset(fam)}
                    className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 ${
                      fam.isLocked || fam.mpinSet
                        ? 'bg-[#0c2340] hover:bg-[#10316b] text-amber-300'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                    }`}
                  >
                    <i className={`fa-solid ${isBusy ? 'fa-spinner fa-spin' : 'fa-rotate-left'}`}></i>
                    <span>
                      {fam.isLocked
                        ? isEn
                          ? 'Unlock & Reset MPIN'
                          : 'अनलॉक व MPIN रीसेट'
                        : fam.mpinSet
                        ? isEn
                          ? 'Reset MPIN'
                          : 'MPIN रीसेट करें'
                        : isEn
                        ? 'Clear Lock / Resend Info'
                        : 'रीसेट व WhatsApp मैसेज'}
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
