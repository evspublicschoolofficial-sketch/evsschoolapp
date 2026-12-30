import React, { useEffect, useState, useCallback } from 'react';
import type { SchoolLicenseState, LicenseModulesMap, SchoolBillingSnapshot } from '../config/licenseConfig';
import {
  PLAN_CATALOG,
  PLAN_ORDER,
  calculateSchoolBilling,
  createDefaultBillingConfig,
  type BillingCycle,
  type PlanCode,
  type PostExpiryMode,
  type TenantBillingConfig,
} from '../config/planCatalog';
import { isOwnerToolsEnabled } from '../config/schoolConfig';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { downloadSchoolBackupZip, getPublicShareOrigin } from './TrialStatusBanner';
import { StudentUsageBanner } from './StudentUsageBanner';

export type SaasHubTab = 'signup' | 'referral' | 'super_admin';

interface SaasOwnerHubProps {
  isOpen: boolean;
  initialTab?: SaasHubTab;
  license: SchoolLicenseState;
  onClose: () => void;
  onRefreshLicense: (force?: boolean) => Promise<SchoolLicenseState>;
}

interface TenantRow {
  school_id: string;
  school_name: string;
  owner_name: string;
  phone: string;
  email: string;
  city: string;
  plan: PlanCode | 'free';
  status: 'active' | 'read_only' | 'suspended';
  trial_ends_at: string;
  enabled_modules: LicenseModulesMap;
  referral_code: string;
  referred_by_code: string;
  notes: string;
  billingConfig?: Partial<TenantBillingConfig> | null;
  usage?: { activeStudents: number; totalStudentRows: number; inactiveExcludedCount: number };
  billingSummary?: SchoolBillingSnapshot;
}

interface LedgerRow {
  id: string;
  referrer_school_id: string;
  referred_school_id: string;
  referred_school_name: string;
  amount_inr: number;
  status: 'pending' | 'available' | 'used';
  created_at: string;
}

const MODULE_LABELS: Array<{ key: keyof LicenseModulesMap; label: string }> = [
  { key: 'fees', label: 'फीस' },
  { key: 'examsReports', label: 'परीक्षा/मार्कशीट' },
  { key: 'staffPayroll', label: 'स्टाफ/सैलरी' },
  { key: 'certificates', label: 'TC/सर्टिफिकेट' },
  { key: 'vanTracking', label: 'वैन GPS' },
  { key: 'proAcademics', label: 'Pro एकेडमिक्स' },
  { key: 'reviewsPosters', label: 'रिव्यू/पोस्टर' },
  { key: 'sheetSync', label: 'Sheet सिंक' },
  { key: 'staffHandover', label: 'स्टाफ एग्ज़िट' },
];

export const SaasOwnerHub: React.FC<SaasOwnerHubProps> = ({
  isOpen,
  initialTab = 'referral',
  license,
  onClose,
  onRefreshLicense,
}) => {
  const schoolCfg = useSchoolConfig();
  const showSuperAdminTab = isOwnerToolsEnabled(schoolCfg);
  const [tab, setTab] = useState<SaasHubTab>(
    initialTab === 'super_admin' && !isOwnerToolsEnabled(schoolCfg) ? 'referral' : initialTab
  );
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Signup state
  const [sName, setSName] = useState('');
  const [sOwner, setSOwner] = useState('');
  const [sPhone, setSPhone] = useState('');
  const [sEmail, setSEmail] = useState('');
  const [sCity, setSCity] = useState('');
  const [sRef, setSRef] = useState('');
  const [signupBusy, setSignupBusy] = useState(false);
  const [signupResult, setSignupResult] = useState<any>(null);

  // Referral & backup state
  const [refData, setRefData] = useState<{
    referralCode: string;
    summary: { totalReferred: number; pendingCount: number; availableCredit: number; usedCredit: number };
    entries: Array<{ id: string; referredSchoolName: string; amountInr: number; status: string; createdAt: string }>;
  } | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  // Super-Admin state (token strictly in React memory — never localStorage)
  const [saConfigured, setSaConfigured] = useState<boolean | null>(null);
  const [saToken, setSaToken] = useState<string>('');
  const [saPassInput, setSaPassInput] = useState('');
  const [saBusy, setSaBusy] = useState(false);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [defaultTrialDays, setDefaultTrialDays] = useState(14);
  const [defaultCreditInr, setDefaultCreditInr] = useState(0);
  const [customDateMap, setCustomDateMap] = useState<Record<string, string>>({});
  const [creditDraftMap, setCreditDraftMap] = useState<Record<string, string>>({});
  const [billingOpenMap, setBillingOpenMap] = useState<Record<string, boolean>>({});
  const [billingDraftMap, setBillingDraftMap] = useState<Record<string, TenantBillingConfig>>({});
  const [billingBusyId, setBillingBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab === 'super_admin' && !showSuperAdminTab ? 'referral' : initialTab);
      setToast(null);
      try {
        const params = new URLSearchParams(window.location.search);
        const ref = String(params.get('ref') || params.get('referral') || '')
          .trim()
          .toUpperCase()
          .slice(0, 24);
        if (ref) setSRef(ref);
      } catch {}
    }
  }, [isOpen, initialTab, showSuperAdminTab]);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 4000);
  };

  const loadReferrals = useCallback(async () => {
    try {
      const res = await fetch(`/api/saas/referrals?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json();
      if (data?.success) setRefData(data);
    } catch {}
  }, []);

  const loadSaStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/saas/super-admin/status?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json();
      if (data?.success) {
        setSaConfigured(Boolean(data.configured));
        setDefaultTrialDays(Number(data.defaultTrialDays) || 14);
        setDefaultCreditInr(Number(data.defaultReferralCreditInr) || 0);
      }
    } catch {}
  }, []);

  const loadSaDashboard = useCallback(async (tok: string) => {
    if (!tok) return;
    setSaBusy(true);
    try {
      const res = await fetch(`/api/saas/super-admin/tenants?_t=${Date.now()}`, {
        headers: { Authorization: `Bearer ${tok}` },
        cache: 'no-store',
      });
      if (res.status === 401) {
        setSaToken('');
        return;
      }
      const data = await res.json();
      if (data?.success) {
        setTenants(Array.isArray(data.tenants) ? data.tenants : []);
        setLedger(Array.isArray(data.ledger) ? data.ledger : []);
        if (data.config) {
          setDefaultTrialDays(Number(data.config.defaultTrialDays) || 14);
          setDefaultCreditInr(Number(data.config.defaultReferralCreditInr) || 0);
        }
      }
    } catch {
      showToast('err', 'सुपर-एडमिन डेटा लोड नहीं हो सका।');
    } finally {
      setSaBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    if (tab === 'referral') loadReferrals();
    if (tab === 'super_admin') {
      loadSaStatus();
      if (saToken) loadSaDashboard(saToken);
    }
  }, [isOpen, tab, saToken, loadReferrals, loadSaStatus, loadSaDashboard]);

  if (!isOpen) return null;

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSignupBusy(true);
    try {
      const res = await fetch('/api/saas/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schoolName: sName,
          ownerName: sOwner,
          phone: sPhone,
          email: sEmail,
          city: sCity,
          referralCode: sRef,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        setSignupResult(data);
        showToast('ok', `${data.trialDays} दिन का फ्री ट्रायल शुरू हो गया!`);
        setSName('');
        setSOwner('');
        setSPhone('');
        setSEmail('');
        setSCity('');
        setSRef('');
      } else {
        showToast('err', data?.error || 'साइनअप विफल');
      }
    } catch {
      showToast('err', 'नेटवर्क त्रुटि');
    } finally {
      setSignupBusy(false);
    }
  };

  const handleBackupDownload = async () => {
    setBackupBusy(true);
    const out = await downloadSchoolBackupZip(saToken || undefined);
    setBackupBusy(false);
    if (out.ok) showToast('ok', 'सभी 6 CSV फ़ाइलों वाला UTF-8 BOM ZIP डाउनलोड हो गया!');
    else showToast('err', out.error || 'डाउनलोड विफल');
  };

  const handleSaAuth = async (mode: 'claim' | 'login') => {
    setSaBusy(true);
    try {
      const res = await fetch(`/api/saas/super-admin/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: saPassInput }),
      });
      const data = await res.json();
      if (res.ok && data?.success && data?.token) {
        setSaToken(data.token);
        setSaConfigured(true);
        setSaPassInput('');
        showToast('ok', mode === 'claim' ? 'Super-Admin पासवर्ड सेट व लॉगिन सफल!' : 'लॉगिन सफल!');
      } else {
        showToast('err', data?.error || 'सत्यापन विफल');
      }
    } catch {
      showToast('err', 'नेटवर्क त्रुटि');
    } finally {
      setSaBusy(false);
    }
  };

  const updateTenant = async (schoolId: string, patch: Record<string, any>) => {
    if (!saToken) return;
    try {
      const res = await fetch(`/api/saas/super-admin/tenants/${encodeURIComponent(schoolId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saToken}` },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        showToast('ok', `${schoolId} अपडेट हो गया!`);
        await loadSaDashboard(saToken);
        await onRefreshLicense(true);
      } else {
        showToast('err', data?.error || 'अपडेट विफल');
      }
    } catch {
      showToast('err', 'नेटवर्क त्रुटि');
    }
  };

  const saveTenantBilling = async (schoolId: string, patch: Partial<TenantBillingConfig>) => {
    if (!saToken) return;
    setBillingBusyId(schoolId);
    try {
      const res = await fetch(`/api/saas/super-admin/tenants/${encodeURIComponent(schoolId)}/billing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saToken}` },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        showToast('ok', `${schoolId} की बिलिंग / Extra Seats सेव हो गई!`);
        await loadSaDashboard(saToken);
        await onRefreshLicense(true);
      } else {
        showToast('err', data?.error || 'बिलिंग सेव विफल');
      }
    } catch {
      showToast('err', 'नेटवर्क त्रुटि');
    } finally {
      setBillingBusyId(null);
    }
  };

  const getBillingDraft = (t: TenantRow): TenantBillingConfig => {
    const existing = billingDraftMap[t.school_id];
    if (existing) return existing;
    return { ...createDefaultBillingConfig(t.plan), ...(t.billingConfig || {}) };
  };

  const setBillingDraft = (t: TenantRow, patch: Partial<TenantBillingConfig>) => {
    const cur = getBillingDraft(t);
    setBillingDraftMap((m) => ({ ...m, [t.school_id]: { ...cur, ...patch } }));
  };

  const updateLedgerEntry = async (ledgerId: string, patch: Record<string, any>) => {
    if (!saToken) return;
    try {
      const res = await fetch(`/api/saas/super-admin/referrals/${encodeURIComponent(ledgerId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saToken}` },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        showToast('ok', 'रेफरल क्रेडिट अपडेट हो गया!');
        await loadSaDashboard(saToken);
      } else {
        showToast('err', data?.error || 'अपडेट विफल');
      }
    } catch {
      showToast('err', 'नेटवर्क त्रुटि');
    }
  };

  const saveGlobalSettings = async () => {
    if (!saToken) return;
    try {
      const res = await fetch('/api/saas/super-admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saToken}` },
        body: JSON.stringify({
          defaultTrialDays,
          defaultReferralCreditInr: defaultCreditInr,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        showToast('ok', 'डिफ़ॉल्ट ट्रायल व क्रेडिट सेटिंग सेव हो गई!');
      } else {
        showToast('err', data?.error || 'सेव विफल');
      }
    } catch {
      showToast('err', 'नेटवर्क त्रुटि');
    }
  };

  const activeRefCode = refData?.referralCode || license.referralCode || `${license.schoolId.slice(0, 3)}-MAIN01`;
  const referralLink = activeRefCode
    ? `${getPublicShareOrigin()}/?signup=1&ref=${encodeURIComponent(activeRefCode)}`
    : '';
  const shareText = referralLink
    ? `अपने स्कूल के लिए School ERP का 14 दिन का निःशुल्क ट्रायल शुरू करें — छात्र, फ़ीस, हाज़िरी और स्टाफ प्रबंधन के लिए अलग सुरक्षित डैशबोर्ड:\n${referralLink}`
    : '';

  const copyReferralLink = async () => {
    if (!referralLink) return;
    try {
      await navigator.clipboard.writeText(referralLink);
      showToast('ok', 'रेफरल लिंक कॉपी हो गया!');
    } catch {
      showToast('err', 'लिंक कॉपी नहीं हो सका।');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white w-full max-w-4xl max-h-[92vh] rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-[#0c2340] text-white px-5 py-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold flex items-center gap-2 text-amber-300">
              <i className="fa-solid fa-crown"></i>
              <span>{showSuperAdminTab ? 'SaaS ट्रायल, रेफरल व सुपर-एडमिन हब' : 'ट्रायल, बैकअप व रेफरल हब'}</span>
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              वर्तमान स्कूल: {license.schoolId} · प्लान: {license.plan} ·{' '}
              {license.isReadOnly ? 'Read-Only मोड' : license.daysRemaining !== null ? `${license.daysRemaining} दिन शेष` : 'सक्रिय'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50 px-3 pt-2 gap-1 overflow-x-auto">
          {[
            { id: 'referral' as SaasHubTab, label: 'रेफरल व बैकअप', icon: 'fa-gift' },
            { id: 'signup' as SaasHubTab, label: 'नया स्कूल (14 दिन फ्री)', icon: 'fa-school' },
            ...(showSuperAdminTab
              ? [{ id: 'super_admin' as SaasHubTab, label: 'सुपर-एडमिन कंट्रोल', icon: 'fa-shield-halved' }]
              : []),
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-4 py-2.5 text-xs sm:text-sm font-bold rounded-t-xl flex items-center gap-2 whitespace-nowrap cursor-pointer border-b-2 transition-colors ${
                tab === t.id
                  ? 'bg-white text-blue-900 border-blue-900'
                  : 'text-slate-600 border-transparent hover:text-slate-900'
              }`}
            >
              <i className={`fa-solid ${t.icon}`}></i>
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {toast && (
          <div
            className={`mx-5 mt-3 px-4 py-2 rounded-xl text-xs font-bold ${
              toast.kind === 'ok' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            {toast.text}
          </div>
        )}

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-5 text-slate-800">
          {tab === 'referral' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-extrabold text-emerald-950">1-क्लिक सुरक्षित स्कूल डेटा बैकअप (ZIP)</h3>
                  <p className="text-xs text-emerald-800 mt-0.5">
                    students, fee_structures, fee_payments, attendance_students, staff (बिना पासवर्ड), exams_marks — हिंदी सही दिखने के लिए UTF-8 BOM के साथ।
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleBackupDownload}
                  disabled={backupBusy}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-2 shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <i className={`fa-solid ${backupBusy ? 'fa-spinner fa-spin' : 'fa-file-zipper'}`}></i>
                  <span>{backupBusy ? 'तैयार हो रहा है...' : 'ZIP डाउनलोड करें'}</span>
                </button>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-slate-500">आपका स्कूल रेफरल कोड</div>
                    <div className="text-2xl font-black font-mono text-blue-900 tracking-wide">
                      {refData?.referralCode || license.referralCode || `${license.schoolId.slice(0, 3)}-MAIN01`}
                    </div>
                  </div>
                  {shareText && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={copyReferralLink}
                        className="px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer"
                      >
                        <i className="fa-solid fa-link text-amber-300"></i>
                        <span>लिंक कॉपी करें</span>
                      </button>
                      <a
                        href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-4 py-2.5 rounded-xl bg-green-600 hover:bg-green-700 text-white text-xs font-extrabold flex items-center gap-2 w-fit"
                      >
                        <i className="fa-brands fa-whatsapp text-base"></i>
                        <span>WhatsApp पर शेयर करें</span>
                      </a>
                    </div>
                  )}
                </div>
                {referralLink && (
                  <div className="text-[11px] font-mono text-slate-600 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 break-all">
                    {referralLink}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <div className="p-3 rounded-xl bg-white border border-slate-200 text-center">
                    <div className="text-lg font-black text-slate-900">{refData?.summary.totalReferred ?? 0}</div>
                    <div className="text-[11px] text-slate-500 font-bold">कुल रेफरल</div>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-amber-200 text-center">
                    <div className="text-lg font-black text-amber-700">{refData?.summary.pendingCount ?? 0}</div>
                    <div className="text-[11px] text-amber-700 font-bold">Pending</div>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-emerald-200 text-center">
                    <div className="text-lg font-black text-emerald-700">₹{refData?.summary.availableCredit ?? 0}</div>
                    <div className="text-[11px] text-emerald-700 font-bold">उपलब्ध क्रेडिट</div>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-blue-200 text-center">
                    <div className="text-lg font-black text-blue-700">₹{refData?.summary.usedCredit ?? 0}</div>
                    <div className="text-[11px] text-blue-700 font-bold">उपयोग किया क्रेडिट</div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  रेफरल क्रेडिट नकद नहीं मिलता — यह भविष्य के पेड रिन्यूअल पर बिल में घटाया जाएगा। क्रेडिट राशि सुपर-एडमिन द्वारा तय की जाएगी।
                </p>
              </div>
            </div>
          )}

          {tab === 'signup' && (
            <div className="space-y-4">
              {signupResult?.tenant ? (
                <div className="p-5 rounded-2xl bg-emerald-50 border-2 border-emerald-300 space-y-2 text-sm">
                  <div className="font-black text-emerald-900 text-base">
                    🎉 {signupResult.trialDays} दिन का फ्री ट्रायल शुरू हो गया!
                  </div>
                  <div>स्कूल ID: <strong className="font-mono">{signupResult.tenant.schoolId}</strong></div>
                  <div>स्कूल नाम: <strong>{signupResult.tenant.schoolName}</strong></div>
                  <div>आपका रेफरल कोड: <strong className="font-mono">{signupResult.tenant.referralCode}</strong></div>
                  <div>ट्रायल अंतिम तिथि: <strong>{String(signupResult.tenant.trialEndsAt).slice(0, 10)}</strong></div>
                  {signupResult.referralRecorded && (
                    <div className="text-xs font-bold text-emerald-800">
                      रेफरल कोड दर्ज हो गया है (सुपर-एडमिन की मंज़ूरी के लिए Pending में है)।
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setSignupResult(null)}
                    className="mt-2 px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  >
                    एक और स्कूल जोड़ें
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSignupSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">स्कूल का नाम *</label>
                    <input required value={sName} onChange={(e) => setSName(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" placeholder="जैसे: Sunrise Public School" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">आपका नाम (प्रबंधक/प्रिंसिपल) *</label>
                    <input required value={sOwner} onChange={(e) => setSOwner(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">मोबाइल नंबर (10 अंक) *</label>
                    <input required maxLength={10} value={sPhone} onChange={(e) => setSPhone(e.target.value.replace(/\D/g, ''))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">शहर / ज़िला</label>
                    <input value={sCity} onChange={(e) => setSCity(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">ईमेल (वैकल्पिक)</label>
                    <input type="email" value={sEmail} onChange={(e) => setSEmail(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">रेफरल कोड (वैकल्पिक)</label>
                    <input value={sRef} onChange={(e) => setSRef(e.target.value.toUpperCase())} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono" placeholder="जैसे: SCH-MAIN01" />
                  </div>
                  <div className="sm:col-span-2 pt-1">
                    <button
                      type="submit"
                      disabled={signupBusy}
                      className="w-full py-3 rounded-xl bg-blue-900 hover:bg-blue-800 text-amber-300 font-extrabold text-sm cursor-pointer disabled:opacity-60"
                    >
                      {signupBusy ? 'रजिस्टर हो रहा है...' : '14 दिन का फ्री ट्रायल शुरू करें'}
                    </button>
                  </div>
                  <div className="sm:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2">
                    {PLAN_ORDER.map((pk) => {
                      const p = PLAN_CATALOG[pk];
                      return (
                        <div key={pk} className={`rounded-xl border p-2.5 text-xs ${p.badgeClass}`}>
                          <div className="font-black flex items-center justify-between gap-1">
                            <span>{p.labelHi}</span>
                            <span className="text-[11px]">₹{p.foundingOfferPriceInr}</span>
                          </div>
                          {p.regularYearlyPriceInr > 0 && (
                            <div className="text-[10px] opacity-80">
                              <span className="line-through mr-1">₹{p.regularYearlyPriceInr}/वर्ष</span>
                              <span>(31 मार्च 2027 तक)</span>
                            </div>
                          )}
                          <div className="text-[10px] font-bold mt-1">
                            ≤{p.baseStudentLimit} छात्र · ≤{p.baseStaffLimit} स्टाफ · {p.baseVanLimit} वैन
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </form>
              )}
            </div>
          )}

          {tab === 'super_admin' && (
            <div className="space-y-4">
              {!saToken ? (
                <div className="max-w-md mx-auto p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                  <h3 className="text-sm font-extrabold text-slate-900">
                    {saConfigured === false ? 'पहली बार Super-Admin पासवर्ड सेट करें' : 'Super-Admin लॉगिन'}
                  </h3>
                  <p className="text-xs text-slate-600">
                    {saConfigured === false
                      ? 'यह पासवर्ड सर्वर पर सुरक्षित रूप से सेव होगा और केवल आप ही सभी स्कूलों का ट्रायल बढ़ा/घटा सकेंगे।'
                      : 'सभी स्कूलों का ट्रायल, प्लान, मॉड्यूल और रेफरल क्रेडिट नियंत्रित करने के लिए अपना पासवर्ड डालें।'}
                  </p>
                  <input
                    type="password"
                    value={saPassInput}
                    onChange={(e) => setSaPassInput(e.target.value)}
                    placeholder={saConfigured === false ? 'कम से कम 6 अक्षर/अंक' : 'Super-Admin पासवर्ड'}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm"
                  />
                  <button
                    type="button"
                    disabled={saBusy || !saPassInput}
                    onClick={() => handleSaAuth(saConfigured === false ? 'claim' : 'login')}
                    className="w-full py-2.5 rounded-xl bg-[#0c2340] text-amber-300 font-extrabold text-sm cursor-pointer disabled:opacity-60"
                  >
                    {saConfigured === false ? 'पासवर्ड सेट करके खोलें' : 'लॉगिन करें'}
                  </button>
                </div>
              ) : (
                <div className="space-y-5">
                  {/* Global defaults */}
                  <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                    <div className="grid grid-cols-2 gap-3 flex-1">
                      <div>
                        <label className="block text-[11px] font-bold text-blue-900 mb-1">डिफ़ॉल्ट ट्रायल (दिन)</label>
                        <input
                          type="number"
                          min={1}
                          value={defaultTrialDays}
                          onChange={(e) => setDefaultTrialDays(Math.max(1, Number(e.target.value) || 30))}
                          className="w-full px-3 py-1.5 rounded-lg border border-blue-300 bg-white text-sm font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-blue-900 mb-1">डिफ़ॉल्ट रेफरल क्रेडिट (₹ — बाद में तय करें)</label>
                        <input
                          type="number"
                          min={0}
                          value={defaultCreditInr}
                          onChange={(e) => setDefaultCreditInr(Math.max(0, Number(e.target.value) || 0))}
                          className="w-full px-3 py-1.5 rounded-lg border border-blue-300 bg-white text-sm font-bold"
                        />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button type="button" onClick={saveGlobalSettings} className="px-4 py-2 rounded-xl bg-blue-900 text-white text-xs font-extrabold cursor-pointer">
                        सेव करें
                      </button>
                      <button type="button" onClick={() => setSaToken('')} className="px-3 py-2 rounded-xl bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer">
                        लॉक
                      </button>
                    </div>
                  </div>

                  {/* Schools Control List */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-extrabold text-slate-900">सभी स्कूल ({tenants.length})</h3>
                      <button type="button" onClick={() => loadSaDashboard(saToken)} className="text-xs font-bold text-blue-700 cursor-pointer">
                        🔄 रिफ्रेश
                      </button>
                    </div>

                    {tenants.map((t) => {
                      const expStr = String(t.billingConfig?.valid_until || t.trial_ends_at || '').slice(0, 10);
                      const daysLeft = expStr ? Math.ceil((Date.parse(t.trial_ends_at) - Date.now()) / 86400000) : null;
                      const normalizedPlan: PlanCode =
                        t.plan === 'super' || t.plan === 'pro' || t.plan === 'simple' ? t.plan : t.plan === 'free' ? 'simple' : 'trial';
                      const planDef = PLAN_CATALOG[normalizedPlan];
                      const usage = t.usage || { activeStudents: 0, totalStudentRows: 0, inactiveExcludedCount: 0 };
                      const summary =
                        t.billingSummary ||
                        calculateSchoolBilling({
                          plan: normalizedPlan,
                          billingConfig: t.billingConfig || null,
                          activeStudents: usage.activeStudents,
                          totalStudentRows: usage.totalStudentRows,
                          inactiveExcludedCount: usage.inactiveExcludedCount,
                        });
                      const isBillingOpen = Boolean(billingOpenMap[t.school_id]);
                      const draft = getBillingDraft(t);
                      const previewBilling = calculateSchoolBilling({
                        plan: draft.plan_code,
                        billingConfig: draft,
                        activeStudents: usage.activeStudents,
                        totalStudentRows: usage.totalStudentRows,
                        inactiveExcludedCount: usage.inactiveExcludedCount,
                      });
                      const curExtra = Number(t.billingConfig?.extra_student_seats ?? summary.extraStudentSeats ?? 0) || 0;

                      return (
                        <div key={t.school_id} className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3 shadow-xs">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                              <div className="font-extrabold text-slate-900 flex items-center gap-2 flex-wrap">
                                <span>{t.school_name}</span>
                                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-700">{t.school_id}</span>
                                <span className={`text-[10px] font-black px-2 py-0.5 rounded border ${planDef.badgeClass}`}>
                                  {planDef.labelHi} · ₹{summary.effectivePriceInr}
                                  {summary.strikeThroughPriceInr > 0 && summary.effectivePriceInr < summary.strikeThroughPriceInr && (
                                    <span className="line-through ml-1 opacity-70">₹{summary.strikeThroughPriceInr}</span>
                                  )}
                                </span>
                                {summary.offerLabel && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                    {summary.offerLabel}
                                  </span>
                                )}
                                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-amber-100 text-amber-800">कोड: {t.referral_code}</span>
                              </div>
                              <div className="text-xs text-slate-500 mt-0.5">
                                {t.owner_name} {t.phone ? `· ${t.phone}` : ''} {t.city ? `· ${t.city}` : ''} · अंतिम तिथि: <strong>{expStr}</strong> ({daysLeft !== null ? `${daysLeft} दिन` : '-'})
                              </div>
                            </div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <select
                                value={normalizedPlan}
                                onChange={(e) => updateTenant(t.school_id, { plan: e.target.value })}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold bg-slate-50"
                              >
                                <option value="trial">Trial (₹0 · 30)</option>
                                <option value="simple">Simple (₹499 · 150)</option>
                                <option value="pro">Pro (₹999 · 350)</option>
                                <option value="super">Super (₹1,499 · 600+)</option>
                              </select>
                              <select
                                value={t.status}
                                onChange={(e) => updateTenant(t.school_id, { status: e.target.value })}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold bg-slate-50"
                              >
                                <option value="active">Active</option>
                                <option value="read_only">Read-Only</option>
                                <option value="suspended">Suspended</option>
                              </select>
                            </div>
                          </div>

                          {/* Live Student Usage Counter */}
                          <StudentUsageBanner
                            billing={summary}
                            schoolId={t.school_id}
                            schoolName={t.school_name}
                            compact
                            showAddonRequest={false}
                            currentLang="hi"
                          />

                          {/* Quick Extra Student Seat Add-on Controls */}
                          <div className="flex items-center justify-between gap-2 flex-wrap bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] font-bold text-slate-700">Extra सीट Add-on ({curExtra}):</span>
                              {[20, 50, 100].map((inc) => (
                                <button
                                  key={inc}
                                  type="button"
                                  disabled={billingBusyId === t.school_id}
                                  onClick={() => saveTenantBilling(t.school_id, { extra_student_seats: curExtra + inc })}
                                  className="px-2 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 text-[11px] font-extrabold border border-amber-300 cursor-pointer disabled:opacity-50"
                                >
                                  +{inc}
                                </button>
                              ))}
                              {curExtra > 0 && (
                                <button
                                  type="button"
                                  disabled={billingBusyId === t.school_id}
                                  onClick={() => saveTenantBilling(t.school_id, { extra_student_seats: 0 })}
                                  className="px-2 py-1 rounded-lg bg-white hover:bg-rose-50 text-rose-700 text-[11px] font-bold border border-rose-200 cursor-pointer"
                                >
                                  रीसेट
                                </button>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                setBillingOpenMap((m) => ({ ...m, [t.school_id]: !m[t.school_id] }))
                              }
                              className="px-2.5 py-1 rounded-lg bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-[11px] font-extrabold cursor-pointer flex items-center gap-1"
                            >
                              <i className={`fa-solid ${isBillingOpen ? 'fa-chevron-up' : 'fa-sliders'}`}></i>
                              <span>Custom Offer / बिलिंग</span>
                            </button>
                          </div>

                          {/* Expandable Custom School Offer / Pricing Override Form */}
                          {isBillingOpen && (
                            <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-300 space-y-3 text-xs">
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                <div className="col-span-2">
                                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">Offer Label (जैसे: Founding Offer / Referral)</label>
                                  <input
                                    value={draft.offer_label}
                                    onChange={(e) => setBillingDraft(t, { offer_label: e.target.value })}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                                    placeholder="उदा. Principal Referral"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">बिलिंग साइकिल</label>
                                  <select
                                    value={draft.billing_cycle}
                                    onChange={(e) => setBillingDraft(t, { billing_cycle: e.target.value as BillingCycle })}
                                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                                  >
                                    <option value="one_time_mar_2027">ऑफर (31 मार्च 2027 तक)</option>
                                    <option value="yearly">सालाना (Yearly)</option>
                                    <option value="monthly">मासिक (Monthly)</option>
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">कस्टम तय राशि (₹)</label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={draft.custom_amount_inr ?? ''}
                                    onChange={(e) =>
                                      setBillingDraft(t, {
                                        custom_amount_inr: e.target.value === '' ? null : Number(e.target.value),
                                      })
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                                    placeholder="खाली = प्लान रेट"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">Extra छात्र सीट</label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={draft.extra_student_seats}
                                    onChange={(e) =>
                                      setBillingDraft(t, { extra_student_seats: Math.max(0, Number(e.target.value) || 0) })
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">प्रति-छात्र Add-on दर (₹)</label>
                                  <input
                                    type="number"
                                    min={0}
                                    step="0.5"
                                    value={draft.per_student_rate_inr}
                                    onChange={(e) =>
                                      setBillingDraft(t, { per_student_rate_inr: Math.max(0, Number(e.target.value) || 0) })
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">छूट (%)</label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    value={draft.discount_percent}
                                    onChange={(e) =>
                                      setBillingDraft(t, { discount_percent: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">फ्लैट छूट (₹)</label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={draft.flat_discount_inr}
                                    onChange={(e) =>
                                      setBillingDraft(t, { flat_discount_inr: Math.max(0, Number(e.target.value) || 0) })
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">Grace Days</label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={30}
                                    value={draft.grace_days}
                                    onChange={(e) =>
                                      setBillingDraft(t, { grace_days: Math.max(0, Math.min(30, Number(e.target.value) || 0)) })
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">समाप्ति पर मोड</label>
                                  <select
                                    value={draft.post_expiry_mode}
                                    onChange={(e) => setBillingDraft(t, { post_expiry_mode: e.target.value as PostExpiryMode })}
                                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                                  >
                                    <option value="read_only">Read-Only (सुरक्षित)</option>
                                    <option value="locked">Hard Locked</option>
                                  </select>
                                </div>
                                <div className="col-span-2">
                                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">आंतरिक नोट (किसने / क्यों ऑफ़र दिया)</label>
                                  <input
                                    value={draft.notes}
                                    onChange={(e) => setBillingDraft(t, { notes: e.target.value })}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                                    placeholder="उदा. ग्रामीण स्कूल विशेष छूट"
                                  />
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-amber-200">
                                <div className="text-[11px] font-extrabold text-slate-800">
                                  कुल सीमा: <span className="text-blue-900">{previewBilling.effectiveStudentLimit} छात्र</span> ·{' '}
                                  अंतिम देय: <span className="text-emerald-700 text-sm">₹{previewBilling.effectivePriceInr}</span>
                                  {previewBilling.addonPriceInr > 0 && (
                                    <span className="text-slate-500 font-bold"> (बेस ₹{previewBilling.basePriceInr} + Add-on ₹{previewBilling.addonPriceInr})</span>
                                  )}
                                  {previewBilling.discountInr > 0 && (
                                    <span className="text-rose-700 font-bold"> − छूट ₹{previewBilling.discountInr}</span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  disabled={billingBusyId === t.school_id}
                                  onClick={() => saveTenantBilling(t.school_id, draft)}
                                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                                >
                                  {billingBusyId === t.school_id ? 'सेव हो रहा है...' : 'बिलिंग व ऑफ़र सेव करें'}
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Extend / Reduce Trial */}
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[11px] font-bold text-slate-600">समय बदलें:</span>
                            <button type="button" onClick={() => updateTenant(t.school_id, { adjustDays: 30 })} className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-xs font-bold cursor-pointer">+30 दिन</button>
                            <button type="button" onClick={() => updateTenant(t.school_id, { adjustDays: 14 })} className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold cursor-pointer">+14 दिन</button>
                            <button type="button" onClick={() => updateTenant(t.school_id, { adjustDays: -7 })} className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-800 border border-rose-200 text-xs font-bold cursor-pointer">-7 दिन</button>
                            <input
                              type="date"
                              value={customDateMap[t.school_id] ?? expStr}
                              onChange={(e) => setCustomDateMap((m) => ({ ...m, [t.school_id]: e.target.value }))}
                              className="px-2 py-1 rounded-lg border border-slate-300 text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => updateTenant(t.school_id, { trial_ends_at: customDateMap[t.school_id] || expStr })}
                              className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
                            >
                              तारीख सेट
                            </button>
                          </div>

                          {/* Individual Module Switches (All 9 Packages) */}
                          <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-slate-100">
                            <span className="text-[11px] font-bold text-slate-600">मॉड्यूल (9):</span>
                            {MODULE_LABELS.map((m) => {
                              const on = t.enabled_modules?.[m.key] !== false;
                              return (
                                <button
                                  key={m.key}
                                  type="button"
                                  onClick={() =>
                                    updateTenant(t.school_id, {
                                      enabled_modules: { ...t.enabled_modules, [m.key]: !on },
                                    })
                                  }
                                  className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer ${
                                    on ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-100 text-slate-500 border-slate-200'
                                  }`}
                                >
                                  {on ? '✓ ' : '✕ '}
                                  {m.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Referral Ledger Approval */}
                  <div className="space-y-2 pt-2 border-t border-slate-200">
                    <h3 className="text-sm font-extrabold text-slate-900">रेफरल क्रेडिट लेजर ({ledger.length})</h3>
                    {ledger.length === 0 ? (
                      <div className="text-xs text-slate-500 p-3 rounded-xl bg-slate-50">अभी कोई रेफरल एंट्री नहीं है।</div>
                    ) : (
                      ledger.map((row) => (
                        <div key={row.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                          <div>
                            <strong>{row.referrer_school_id}</strong> → {row.referred_school_name} ({row.referred_school_id})
                          </div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <input
                              type="number"
                              min={0}
                              value={creditDraftMap[row.id] ?? String(row.amount_inr)}
                              onChange={(e) => setCreditDraftMap((m) => ({ ...m, [row.id]: e.target.value }))}
                              className="w-20 px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                            />
                            <select
                              value={row.status}
                              onChange={(e) =>
                                updateLedgerEntry(row.id, {
                                  status: e.target.value,
                                  amount_inr: Number(creditDraftMap[row.id] ?? row.amount_inr) || 0,
                                })
                              }
                              className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                            >
                              <option value="pending">Pending</option>
                              <option value="available">Available</option>
                              <option value="used">Used</option>
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                updateLedgerEntry(row.id, {
                                  amount_inr: Number(creditDraftMap[row.id] ?? row.amount_inr) || 0,
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer"
                            >
                              सेव ₹
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
