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

interface TenantCrmProfile {
  schoolId: string;
  ownerName: string;
  ownerRole: string;
  phone: string;
  altPhone: string;
  email: string;
  city: string;
  address: string;
  leadStatus: 'new' | 'called' | 'interested' | 'paid' | 'inactive';
  followUpNote: string;
  followUpDate: string;
  lastLoginAt: string;
  lastLoginBy: string;
  lastLoginRole: string;
  lastLoginPortal: string;
  loginCount: number;
  updatedAt: string;
}

interface DemoLeadRow {
  id: string;
  schoolName: string;
  contactName: string;
  role: string;
  phone: string;
  altPhone: string;
  email: string;
  city: string;
  note: string;
  sourceSchoolId: string;
  source: string;
  status: 'new' | 'called' | 'interested' | 'converted' | 'closed';
  followUpNote: string;
  followUpDate: string;
  createdAt: string;
  updatedAt: string;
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
  crmProfile?: TenantCrmProfile;
  usage?: { activeStudents: number; totalStudentRows: number; inactiveExcludedCount: number };
  billingSummary?: SchoolBillingSnapshot;
}

const CRM_STATUS_META: Record<string, { label: string; cls: string }> = {
  new: { label: 'New (नया)', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  called: { label: 'Called (बात हुई)', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  interested: { label: 'Interested (इच्छुक)', cls: 'bg-violet-50 text-violet-800 border-violet-200' },
  paid: { label: 'Paid (ग्राहक)', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  converted: { label: 'Converted (शुरू)', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  inactive: { label: 'Inactive', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  closed: { label: 'Closed', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

const formatIstShort = (iso?: string): string => {
  if (!iso) return 'अभी तक नहीं';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 16);
  try {
    return new Date(ms).toLocaleString('hi-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
};

const buildWaLink = (phoneRaw: string, text: string): string => {
  const digits = String(phoneRaw || '').replace(/\D/g, '').slice(-10);
  if (digits.length < 10) return '';
  return `https://wa.me/91${digits}?text=${encodeURIComponent(text)}`;
};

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
  const [sRole, setSRole] = useState('Principal');
  const [sPhone, setSPhone] = useState('');
  const [sAltPhone, setSAltPhone] = useState('');
  const [sEmail, setSEmail] = useState('');
  const [sCity, setSCity] = useState('');
  const [sAddress, setSAddress] = useState('');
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
  const [demoLeads, setDemoLeads] = useState<DemoLeadRow[]>([]);
  const [saSubView, setSaSubView] = useState<'schools' | 'leads'>('schools');
  const [defaultTrialDays, setDefaultTrialDays] = useState(14);
  const [defaultCreditInr, setDefaultCreditInr] = useState(0);
  const [customDateMap, setCustomDateMap] = useState<Record<string, string>>({});
  const [creditDraftMap, setCreditDraftMap] = useState<Record<string, string>>({});
  const [billingOpenMap, setBillingOpenMap] = useState<Record<string, boolean>>({});
  const [billingDraftMap, setBillingDraftMap] = useState<Record<string, TenantBillingConfig>>({});
  const [billingBusyId, setBillingBusyId] = useState<string | null>(null);
  const [crmOpenMap, setCrmOpenMap] = useState<Record<string, boolean>>({});
  const [crmDraftMap, setCrmDraftMap] = useState<Record<string, Partial<TenantCrmProfile>>>({});
  const [crmBusyId, setCrmBusyId] = useState<string | null>(null);
  const [leadDraftMap, setLeadDraftMap] = useState<Record<string, { status?: string; followUpNote?: string; followUpDate?: string }>>({});
  const [leadBusyId, setLeadBusyId] = useState<string | null>(null);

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
        setDemoLeads(Array.isArray(data.demoLeads) ? data.demoLeads : []);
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
          ownerRole: sRole,
          phone: sPhone,
          altPhone: sAltPhone,
          email: sEmail,
          city: sCity,
          address: sAddress,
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
        setSAltPhone('');
        setSEmail('');
        setSCity('');
        setSAddress('');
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

  const getCrmDraft = (t: TenantRow): TenantCrmProfile => {
    const base: TenantCrmProfile = t.crmProfile || {
      schoolId: t.school_id,
      ownerName: t.owner_name || '',
      ownerRole: 'Principal / Manager',
      phone: t.phone || '',
      altPhone: '',
      email: t.email || '',
      city: t.city || '',
      address: '',
      leadStatus: 'new',
      followUpNote: '',
      followUpDate: '',
      lastLoginAt: '',
      lastLoginBy: '',
      lastLoginRole: '',
      lastLoginPortal: '',
      loginCount: 0,
      updatedAt: '',
    };
    const draft = crmDraftMap[t.school_id];
    return draft ? { ...base, ...draft } : base;
  };

  const patchCrmDraft = (t: TenantRow, patch: Partial<TenantCrmProfile>) => {
    const cur = getCrmDraft(t);
    setCrmDraftMap((m) => ({ ...m, [t.school_id]: { ...cur, ...patch } }));
  };

  const saveTenantCrm = async (schoolId: string, patch: Partial<TenantCrmProfile>) => {
    if (!saToken) return;
    setCrmBusyId(schoolId);
    try {
      const res = await fetch(`/api/saas/super-admin/tenants/${encodeURIComponent(schoolId)}/crm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saToken}` },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        showToast('ok', 'संपर्क व फॉलो-अप जानकारी सेव हो गई!');
        setCrmDraftMap((m) => {
          const next = { ...m };
          delete next[schoolId];
          return next;
        });
        await loadSaDashboard(saToken);
      } else {
        showToast('err', data?.error || 'संपर्क सेव नहीं हो पाया');
      }
    } catch {
      showToast('err', 'नेटवर्क त्रुटि');
    } finally {
      setCrmBusyId(null);
    }
  };

  const saveDemoLead = async (leadId: string, patch: { status?: string; followUpNote?: string; followUpDate?: string }) => {
    if (!saToken) return;
    setLeadBusyId(leadId);
    try {
      const res = await fetch(`/api/saas/super-admin/demo-leads/${encodeURIComponent(leadId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saToken}` },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        showToast('ok', 'डेमो लीड अपडेट हो गई!');
        await loadSaDashboard(saToken);
      } else {
        showToast('err', data?.error || 'अपडेट विफल');
      }
    } catch {
      showToast('err', 'नेटवर्क त्रुटि');
    } finally {
      setLeadBusyId(null);
    }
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
                    <label className="block text-xs font-bold text-slate-700 mb-1">आपका पद</label>
                    <select value={sRole} onChange={(e) => setSRole(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
                      <option value="Principal">Principal (प्रिंसिपल)</option>
                      <option value="Director">Director (डायरेक्टर)</option>
                      <option value="Manager">Manager (मैनेजर)</option>
                      <option value="Owner">Owner (मालिक)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">मुख्य मोबाइल नंबर (10 अंक) *</label>
                    <input required maxLength={10} value={sPhone} onChange={(e) => setSPhone(e.target.value.replace(/\D/g, ''))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">अल्टरनेटिव मोबाइल (वैकल्पिक)</label>
                    <input maxLength={10} value={sAltPhone} onChange={(e) => setSAltPhone(e.target.value.replace(/\D/g, ''))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" placeholder="दूसरा संपर्क नंबर" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">शहर / ज़िला</label>
                    <input value={sCity} onChange={(e) => setSCity(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">जीमेल / ईमेल (वैकल्पिक)</label>
                    <input type="email" value={sEmail} onChange={(e) => setSEmail(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" placeholder="school@gmail.com" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">रेफरल कोड (वैकल्पिक)</label>
                    <input value={sRef} onChange={(e) => setSRef(e.target.value.toUpperCase())} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono" placeholder="जैसे: SCH-MAIN01" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">स्कूल का पूरा पता / ब्लॉक (वैकल्पिक)</label>
                    <input value={sAddress} onChange={(e) => setSAddress(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" placeholder="ग्राम / मोहल्ला / सड़क / पिनकोड" />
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

                  {/* Super Admin View Switcher: Schools vs Demo Leads */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setSaSubView('schools')}
                        className={`px-3.5 py-2 rounded-xl text-xs font-extrabold cursor-pointer border transition-colors ${
                          saSubView === 'schools'
                            ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <i className="fa-solid fa-school mr-1.5"></i>
                        सभी स्कूल ({tenants.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSaSubView('leads')}
                        className={`px-3.5 py-2 rounded-xl text-xs font-extrabold cursor-pointer border transition-colors flex items-center gap-1.5 ${
                          saSubView === 'leads'
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50'
                        }`}
                      >
                        <i className="fa-solid fa-phone-volume"></i>
                        <span>Demo Leads ({demoLeads.length})</span>
                        {demoLeads.filter((l) => l.status === 'new').length > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-[#0c2340] text-[10px] font-black">
                            {demoLeads.filter((l) => l.status === 'new').length} नया
                          </span>
                        )}
                      </button>
                    </div>
                    <button type="button" onClick={() => loadSaDashboard(saToken)} className="text-xs font-bold text-blue-700 cursor-pointer">
                      <i className={`fa-solid fa-rotate-right mr-1 ${saBusy ? 'fa-spin' : ''}`}></i>
                      रिफ्रेश
                    </button>
                  </div>

                  {/* Demo Leads & Callback Requests Sub-View */}
                  {saSubView === 'leads' && (
                    <div className="space-y-3">
                      {demoLeads.length === 0 ? (
                        <div className="p-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-center text-xs text-slate-600">
                          <div className="font-extrabold text-slate-800 mb-1">अभी कोई डेमो कॉलबैक लीड नहीं आई है</div>
                          <div>जैसे ही कोई प्रिंसिपल डेमो ऐप में “कॉलबैक / मदद” फॉर्म भरेगा, उसकी पूरी जानकारी यहाँ दिखेगी।</div>
                        </div>
                      ) : (
                        demoLeads.map((lead) => {
                          const lDraft = leadDraftMap[lead.id] || {};
                          const curStatus = lDraft.status ?? lead.status ?? 'new';
                          const curNote = lDraft.followUpNote ?? lead.followUpNote ?? '';
                          const curDate = lDraft.followUpDate ?? lead.followUpDate ?? '';
                          const statusMeta = CRM_STATUS_META[curStatus] || CRM_STATUS_META.new;
                          const waHref = buildWaLink(
                            lead.phone,
                            `नमस्ते ${lead.contactName} जी (${lead.schoolName}), आपने School ERP का डेमो देखा था। क्या हम 5 मिनट में आपका फ्री ट्रायल सेटअप करवा दें?`
                          );
                          const altWaHref = lead.altPhone
                            ? buildWaLink(
                                lead.altPhone,
                                `नमस्ते ${lead.contactName} जी (${lead.schoolName}), School ERP डेमो सहायता हेतु संपर्क।`
                              )
                            : '';

                          return (
                            <div key={lead.id} className="p-4 rounded-2xl border border-slate-200 bg-white space-y-2.5 shadow-xs">
                              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                                <div>
                                  <div className="font-extrabold text-slate-900 flex items-center gap-2 flex-wrap text-sm">
                                    <span>{lead.schoolName}</span>
                                    <span className={`text-[10px] font-black px-2 py-0.5 rounded border ${statusMeta.cls}`}>
                                      {statusMeta.label}
                                    </span>
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                                      {lead.source === 'demo_app' ? 'Demo App' : 'Portal'}
                                    </span>
                                  </div>
                                  <div className="text-xs text-slate-700 font-semibold mt-1">
                                    <i className="fa-solid fa-user-tie text-indigo-600 mr-1"></i>
                                    {lead.contactName} ({lead.role || 'Principal / Manager'})
                                    {lead.city ? ` · ${lead.city}` : ''}
                                  </div>
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    आया: {formatIstShort(lead.createdAt)}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {lead.phone && (
                                    <a
                                      href={`tel:+91${lead.phone}`}
                                      className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold flex items-center gap-1"
                                    >
                                      <i className="fa-solid fa-phone text-[10px]"></i>
                                      <span>{lead.phone}</span>
                                    </a>
                                  )}
                                  {waHref && (
                                    <a
                                      href={waHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1"
                                    >
                                      <i className="fa-brands fa-whatsapp"></i>
                                      <span>WhatsApp</span>
                                    </a>
                                  )}
                                  {lead.email && lead.email.includes('@') && (
                                    <a
                                      href={`mailto:${lead.email}?subject=${encodeURIComponent(`School ERP Demo - ${lead.schoolName}`)}`}
                                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-bold flex items-center gap-1"
                                    >
                                      <i className="fa-solid fa-envelope text-[10px]"></i>
                                      <span>Email</span>
                                    </a>
                                  )}
                                </div>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-slate-700 bg-slate-50 rounded-xl px-3 py-2 border border-slate-100">
                                <div>
                                  <strong>अल्टरनेटिव नंबर:</strong>{' '}
                                  {lead.altPhone ? (
                                    <span className="inline-flex items-center gap-1.5">
                                      <a href={`tel:+91${lead.altPhone}`} className="text-blue-700 font-bold underline">
                                        {lead.altPhone}
                                      </a>
                                      {altWaHref && (
                                        <a href={altWaHref} target="_blank" rel="noopener noreferrer" className="text-emerald-700 font-bold">
                                          (WA)
                                        </a>
                                      )}
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </div>
                                <div>
                                  <strong>जीमेल / ईमेल:</strong> {lead.email || '—'}
                                </div>
                                {lead.note && (
                                  <div className="sm:col-span-2 text-slate-800">
                                    <strong>मैसेज:</strong> {lead.note}
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <select
                                  value={curStatus}
                                  onChange={(e) =>
                                    setLeadDraftMap((m) => ({
                                      ...m,
                                      [lead.id]: { ...m[lead.id], status: e.target.value },
                                    }))
                                  }
                                  className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-bold bg-white"
                                >
                                  <option value="new">New (नया)</option>
                                  <option value="called">Called (बात हुई)</option>
                                  <option value="interested">Interested (इच्छुक)</option>
                                  <option value="converted">Converted (शुरू)</option>
                                  <option value="closed">Closed</option>
                                </select>
                                <input
                                  type="date"
                                  value={curDate}
                                  onChange={(e) =>
                                    setLeadDraftMap((m) => ({
                                      ...m,
                                      [lead.id]: { ...m[lead.id], followUpDate: e.target.value },
                                    }))
                                  }
                                  className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                                  title="अगली कॉल तारीख"
                                />
                                <input
                                  value={curNote}
                                  onChange={(e) =>
                                    setLeadDraftMap((m) => ({
                                      ...m,
                                      [lead.id]: { ...m[lead.id], followUpNote: e.target.value },
                                    }))
                                  }
                                  placeholder="फॉलो-अप नोट लिखें (जैसे: सोमवार सुबह कॉल)"
                                  className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                                />
                                <button
                                  type="button"
                                  disabled={leadBusyId === lead.id}
                                  onClick={() =>
                                    saveDemoLead(lead.id, {
                                      status: curStatus,
                                      followUpNote: curNote,
                                      followUpDate: curDate,
                                    })
                                  }
                                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                                >
                                  {leadBusyId === lead.id ? 'सेव...' : 'सेव करें'}
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {/* Schools Control List */}
                  {saSubView === 'schools' && (
                  <div className="space-y-3">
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
                      const isCrmOpen = Boolean(crmOpenMap[t.school_id]);
                      const crm = t.crmProfile || getCrmDraft(t);
                      const crmDraft = getCrmDraft(t);
                      const crmMeta = CRM_STATUS_META[crm.leadStatus || 'new'] || CRM_STATUS_META.new;
                      const waHref = buildWaLink(
                        crm.phone,
                        `नमस्ते ${crm.ownerName || 'सर/मैम'} जी (${t.school_name}), School ERP के बारे में सहायता हेतु संपर्क कर रहे हैं।`
                      );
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
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${crmMeta.cls}`}>
                                  {crmMeta.label}
                                </span>
                                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-amber-100 text-amber-800">कोड: {t.referral_code}</span>
                              </div>
                              <div className="text-xs text-slate-500 mt-0.5">
                                अंतिम तिथि: <strong>{expStr}</strong> ({daysLeft !== null ? `${daysLeft} दिन` : '-'})
                                {crm.lastLoginAt ? (
                                  <span className="ml-2 text-indigo-700 font-semibold">
                                    · आखिरी लॉगिन: {formatIstShort(crm.lastLoginAt)} ({crm.lastLoginBy || 'Staff'} · {crm.loginCount || 1} बार)
                                  </span>
                                ) : (
                                  <span className="ml-2 text-slate-400">· अभी तक लॉगिन लॉग नहीं</span>
                                )}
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

                          {/* Principal / Manager Contact Box */}
                          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div className="text-xs text-slate-800 space-y-0.5 min-w-0">
                                <div className="font-extrabold flex items-center gap-1.5 flex-wrap">
                                  <i className="fa-solid fa-user-tie text-indigo-700"></i>
                                  <span>{crm.ownerName || 'नाम दर्ज नहीं'}</span>
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
                                    {crm.ownerRole || 'Principal / Manager'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-x-3 gap-y-0.5 flex-wrap text-[11px] text-slate-600">
                                  <span><strong>मोबाइल:</strong> {crm.phone || '—'}</span>
                                  <span><strong>अल्टरनेटिव:</strong> {crm.altPhone || '—'}</span>
                                  <span className="break-all"><strong>जीमेल:</strong> {crm.email || '—'}</span>
                                  <span><strong>शहर:</strong> {crm.city || '—'}</span>
                                  {crm.address && <span><strong>पता:</strong> {crm.address}</span>}
                                </div>
                                {(crm.followUpNote || crm.followUpDate) && (
                                  <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 mt-1 inline-block">
                                    <strong>फॉलो-अप{crm.followUpDate ? ` (${crm.followUpDate})` : ''}:</strong> {crm.followUpNote || 'कॉल रिमाइंडर सेट'}
                                  </div>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                                {crm.phone && (
                                  <a
                                    href={`tel:+91${crm.phone}`}
                                    className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold flex items-center gap-1"
                                  >
                                    <i className="fa-solid fa-phone text-[10px]"></i>
                                    <span>कॉल</span>
                                  </a>
                                )}
                                {waHref && (
                                  <a
                                    href={waHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1"
                                  >
                                    <i className="fa-brands fa-whatsapp"></i>
                                    <span>WhatsApp</span>
                                  </a>
                                )}
                                {crm.email && crm.email.includes('@') && (
                                  <a
                                    href={`mailto:${crm.email}?subject=${encodeURIComponent(`School ERP - ${t.school_name}`)}`}
                                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-bold flex items-center gap-1"
                                  >
                                    <i className="fa-solid fa-envelope text-[10px]"></i>
                                    <span>Gmail</span>
                                  </a>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setCrmOpenMap((m) => ({ ...m, [t.school_id]: !m[t.school_id] }))}
                                  className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-bold cursor-pointer flex items-center gap-1"
                                >
                                  <i className="fa-solid fa-pen-to-square text-[10px]"></i>
                                  <span>{isCrmOpen ? 'बंद करें' : 'संपर्क / नोट'}</span>
                                </button>
                              </div>
                            </div>

                            {isCrmOpen && (
                              <div className="pt-2 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">प्रिंसिपल / मैनेजर नाम</label>
                                  <input
                                    value={crmDraft.ownerName}
                                    onChange={(e) => patchCrmDraft(t, { ownerName: e.target.value })}
                                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">पद (Role)</label>
                                  <input
                                    value={crmDraft.ownerRole}
                                    onChange={(e) => patchCrmDraft(t, { ownerRole: e.target.value })}
                                    placeholder="Principal / Director"
                                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">CRM स्थिति</label>
                                  <select
                                    value={crmDraft.leadStatus}
                                    onChange={(e) => patchCrmDraft(t, { leadStatus: e.target.value as TenantCrmProfile['leadStatus'] })}
                                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-bold"
                                  >
                                    <option value="new">New (नया)</option>
                                    <option value="called">Called (बात हुई)</option>
                                    <option value="interested">Interested (इच्छुक)</option>
                                    <option value="paid">Paid (ग्राहक)</option>
                                    <option value="inactive">Inactive</option>
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">मुख्य मोबाइल</label>
                                  <input
                                    maxLength={10}
                                    value={crmDraft.phone}
                                    onChange={(e) => patchCrmDraft(t, { phone: e.target.value.replace(/\D/g, '') })}
                                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">अल्टरनेटिव मोबाइल</label>
                                  <input
                                    maxLength={10}
                                    value={crmDraft.altPhone}
                                    onChange={(e) => patchCrmDraft(t, { altPhone: e.target.value.replace(/\D/g, '') })}
                                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">जीमेल / ईमेल</label>
                                  <input
                                    type="email"
                                    value={crmDraft.email}
                                    onChange={(e) => patchCrmDraft(t, { email: e.target.value })}
                                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">शहर / ज़िला</label>
                                  <input
                                    value={crmDraft.city}
                                    onChange={(e) => patchCrmDraft(t, { city: e.target.value })}
                                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">पूरा पता</label>
                                  <input
                                    value={crmDraft.address}
                                    onChange={(e) => patchCrmDraft(t, { address: e.target.value })}
                                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">अगली कॉल तारीख</label>
                                  <input
                                    type="date"
                                    value={crmDraft.followUpDate}
                                    onChange={(e) => patchCrmDraft(t, { followUpDate: e.target.value })}
                                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                                  />
                                </div>
                                <div className="sm:col-span-2 flex items-end gap-2">
                                  <div className="flex-1">
                                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">फॉलो-अप नोट</label>
                                    <input
                                      value={crmDraft.followUpNote}
                                      onChange={(e) => patchCrmDraft(t, { followUpNote: e.target.value })}
                                      placeholder="बातचीत का सार लिखें..."
                                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    disabled={crmBusyId === t.school_id}
                                    onClick={() => saveTenantCrm(t.school_id, crmDraft)}
                                    className="px-3.5 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-extrabold cursor-pointer disabled:opacity-50 shrink-0"
                                  >
                                    {crmBusyId === t.school_id ? 'सेव...' : 'संपर्क सेव'}
                                  </button>
                                </div>
                              </div>
                            )}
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
                  )}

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
