import {
  EffectiveFeeRecoveryRole,
  FeeAuditLogRecord,
  FeeCollectionRecord,
  FeeFollowUpChannel,
  FeeFollowUpRecord,
  FeeFollowUpStatus,
  FeeInstallmentItem,
  FeeInstallmentPlan,
  FeePromiseRecord,
  FeeRecoveryAccessConfig,
  FeeRecoverySnapshot,
  RecoveryTargetRecord,
  SchoolUser,
  StaffFeeRecoveryRole,
  Student,
} from '../types';
import { getAppsScriptUrl } from './busTrackingService';
import {
  computeStudentFeeMetrics,
  isReversedFeeRecord,
  normalizeStudentId,
  StudentFeeMetrics,
} from './feeCalculation';
import { getEffectivePromiseState, EffectivePromiseState } from './feePromiseHelper';
import { getLocalDateYMD, getLocalMonthYM, getLocalTimestamp } from './localTime';
import { saveToPhoneMemory } from './phoneMemoryCache';
import { realtimeSync } from './realtimeSync';
import { directGetFromSheet, directPostToSheet } from './sheetDirectSync';
import {
  buildFeeDueReminderMessage,
  buildWhatsappUrl,
  logWhatsappAlertBackup,
  normalizeWhatsappDigits,
} from './whatsappReminders';

export const FEE_RECOVERY_STORAGE_KEY = 'evs_fee_recovery_snapshot_v1';
export const FEE_RECOVERY_UPDATED_EVENT = 'evs-fee-recovery-updated';
export const STAFF_TOKEN_STORAGE_KEY = 'evs_staff_session_token_v1';
export const REVERSED_RECEIPTS_STORAGE_KEY = 'evs_reversed_receipts_map_v1';

export const DEFAULT_FEE_RECOVERY_CONFIG: FeeRecoveryAccessConfig = {
  globalTeacherRecoveryEnabled: true,
  staffRoles: {},
};

export const EMPTY_FEE_RECOVERY_SNAPSHOT: FeeRecoverySnapshot = {
  config: DEFAULT_FEE_RECOVERY_CONFIG,
  followups: [],
  installments: [],
  targets: [],
  auditLogs: [],
};

// =========================================================================
// STAFF SESSION TOKEN (IN-MEMORY + HttpOnly COOKIE) & SERVER PERMISSIONS
// =========================================================================

let inMemoryStaffToken = '';

if (typeof window !== 'undefined') {
  try {
    // Clean up any legacy token previously persisted in localStorage
    localStorage.removeItem(STAFF_TOKEN_STORAGE_KEY);
  } catch {}
}

export const getStoredStaffToken = (): string => {
  return inMemoryStaffToken;
};

export const setStoredStaffToken = (token: string) => {
  inMemoryStaffToken = String(token || '').trim();
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(STAFF_TOKEN_STORAGE_KEY);
    } catch {}
  }
};

export const getStaffAuthHeaders = (includeJson = false): Record<string, string> => {
  const token = getStoredStaffToken();
  const activeUrl = (getAppsScriptUrl() || '').trim();
  return {
    ...(includeJson ? { 'Content-Type': 'application/json' } : {}),
    'X-Requested-With': 'XMLHttpRequest',
    ...(token
      ? {
          Authorization: `Bearer ${token}`,
          'x-staff-token': token,
        }
      : {}),
    ...(activeUrl ? { 'x-apps-script-url': activeUrl } : {}),
  };
};

export const ensureStaffSessionToken = async (
  user: Partial<SchoolUser> | null | undefined,
  portalType: 'manager' | 'teacher' | 'driver' | 'guard',
  password?: string,
  authMode: 'password' | 'mpin' = 'password'
): Promise<{
  token: string;
  effectiveRole: EffectiveFeeRecoveryRole;
  user?: SchoolUser;
  config?: FeeRecoveryAccessConfig;
  isTenant?: boolean;
  schoolId?: string;
  schoolName?: string;
  error?: string;
  status?: number;
}> => {
  const activeUrl = (getAppsScriptUrl() || '').trim();
  const cleanPassword = String(password || '').trim();

  // When explicit password or MPIN is supplied (Login action), verify against server + Apps Script
  if (cleanPassword) {
    try {
      const res = await fetch('/api/auth/staff-session', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          ...(activeUrl ? { 'x-apps-script-url': activeUrl } : {}),
        },
        body: JSON.stringify({
          username: user?.Username || user?.User_ID || user?.Name || '',
          userId: user?.User_ID || '',
          mobile: user?.Mobile_number || '',
          password: cleanPassword,
          ...(authMode === 'mpin' ? { authMode: 'mpin', mpin: cleanPassword.replace(/\D/g, '') } : {}),
          portalType,
        }),
        signal: AbortSignal.timeout(12000),
      });
      const contentType = String(res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        return {
          token: '',
          effectiveRole: 'none',
          error: `सर्वर लॉगिन API उपलब्ध नहीं है (HTTP ${res.status || 404})। कृपया नवीनतम कोड Vercel पर डिप्लॉय करें।`,
          status: res.status || 404,
        };
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        if (data?.staffToken) {
          setStoredStaffToken(String(data.staffToken));
        }
        if (data?.config) {
          const current = loadLocalFeeRecoverySnapshot();
          saveLocalFeeRecoverySnapshot({
            ...current,
            config: normalizeRecoveryConfig(data.config),
          });
        }
        return {
          token: String(data?.staffToken || ''),
          effectiveRole: (data?.effectiveRole as EffectiveFeeRecoveryRole) || 'none',
          user: data?.user as SchoolUser | undefined,
          config: data?.config ? normalizeRecoveryConfig(data.config) : undefined,
          isTenant: Boolean(data?.isTenant),
          schoolId: data?.schoolId ? String(data.schoolId) : undefined,
          schoolName: data?.schoolName ? String(data.schoolName) : undefined,
        };
      }
      const rawErr = String(data?.error || '').trim();
      return {
        token: '',
        effectiveRole: 'none',
        error:
          rawErr.toLowerCase() === 'user not found'
            ? 'यह यूजरनेम या मोबाइल नंबर इस स्कूल के रिकॉर्ड में नहीं मिला।'
            : rawErr || 'अमान्य यूजरनेम या पासवर्ड',
        status: res.status,
      };
    } catch (err: any) {
      return {
        token: '',
        effectiveRole: 'none',
        error: err?.message || 'सर्वर से संपर्क नहीं हो सका',
        status: 0,
      };
    }
  }

  // Without explicit password (e.g., mount / background check), inspect active HttpOnly server session only
  try {
    const sessRes = await fetch('/api/auth/session', {
      credentials: 'include',
      headers: getStaffAuthHeaders(false),
      signal: AbortSignal.timeout(6000),
    });
    if (sessRes.ok) {
      const sess = await sessRes.json().catch(() => null);
      if (sess?.staff) {
        return {
          token: getStoredStaffToken(),
          effectiveRole: (sess.staff.effectiveRole as EffectiveFeeRecoveryRole) || 'none',
        };
      }
    }
  } catch {}
  return { token: getStoredStaffToken(), effectiveRole: 'none', status: 401 };
};

// =========================================================================
// ROLE & CLASS SCOPE RESOLUTION (PARITY WITH SERVER)
// =========================================================================

export const isAdminDesignation = (designation?: string | null): boolean => {
  const d = String(designation || '').trim().toLowerCase();
  return (
    d.includes('manager') ||
    d.includes('admin') ||
    d.includes('principal') ||
    d.includes('director') ||
    d.includes('head')
  );
};

export const getStaffRoleKeys = (user: Partial<SchoolUser> | null | undefined): string[] => {
  if (!user) return [];
  const raw = [user.User_ID, user.Username, user.Name]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);
  return Array.from(new Set(raw));
};

export const getPrimaryStaffRoleKey = (user: Partial<SchoolUser> | null | undefined): string => {
  const raw = String(user?.User_ID || user?.Username || user?.Name || '')
    .trim()
    .toLowerCase();
  return raw;
};

export const getStaffConfiguredRole = (
  user: Partial<SchoolUser> | null | undefined,
  config: FeeRecoveryAccessConfig
): StaffFeeRecoveryRole => {
  const staffRoles = config?.staffRoles || {};
  for (const key of getStaffRoleKeys(user)) {
    const val = staffRoles[key];
    if (val === 'off' || val === 'class_teacher' || val === 'fee_incharge') {
      return val;
    }
  }
  return 'class_teacher';
};

export const resolveUserFeeRecoveryRole = (
  user: Partial<SchoolUser> | null | undefined,
  config?: FeeRecoveryAccessConfig | null
): EffectiveFeeRecoveryRole => {
  if (!user) return 'none';
  if (isAdminDesignation(user.Designation)) return 'admin';

  const cfg = config || DEFAULT_FEE_RECOVERY_CONFIG;
  const staffRoles = cfg.staffRoles || {};
  for (const key of getStaffRoleKeys(user)) {
    const explicit = staffRoles[key];
    if (explicit === 'fee_incharge') return 'fee_incharge';
    if (explicit === 'off') return 'none';
    if (explicit === 'class_teacher') {
      return cfg.globalTeacherRecoveryEnabled ? 'class_teacher' : 'none';
    }
  }
  return cfg.globalTeacherRecoveryEnabled ? 'class_teacher' : 'none';
};

export const parseAssignedClassList = (val: string | string[] | null | undefined): string[] => {
  if (!val) return [];
  if (Array.isArray(val)) {
    return Array.from(new Set(val.map((s) => String(s || '').trim()).filter(Boolean)));
  }
  const s = String(val).trim();
  if (!s) return [];
  if (s.startsWith('[') && s.endsWith(']')) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((item) => String(item || '').trim()).filter(Boolean)));
      }
    } catch {}
  }
  return Array.from(
    new Set(
      s
        .split(/[,;|]+/)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
};

export const classMatchesTeacherScope = (
  studentClass: string | undefined | null,
  teacherAssignedClass: string | string[] | undefined | null,
  getClassName?: (c: string | undefined | null) => string
): boolean => {
  const assignedList = parseAssignedClassList(teacherAssignedClass);
  if (assignedList.length === 0) return false;

  const sRaw = String(studentClass || '').trim().toLowerCase();
  const sDisplay = getClassName ? String(getClassName(studentClass) || '').trim().toLowerCase() : sRaw;
  if (!sRaw && !sDisplay) return false;

  return assignedList.some((token) => {
    const tRaw = String(token || '').trim().toLowerCase();
    const tDisplay = getClassName ? String(getClassName(token) || '').trim().toLowerCase() : tRaw;
    if (!tRaw) return false;
    return (
      sRaw === tRaw ||
      (sDisplay && sDisplay === tRaw) ||
      (tDisplay && sRaw === tDisplay) ||
      (sDisplay && tDisplay && sDisplay === tDisplay)
    );
  });
};

// =========================================================================
// NORMALIZATION & LOCAL PERSISTENCE
// =========================================================================

export const normalizeRecoveryConfig = (raw: any): FeeRecoveryAccessConfig => {
  const staffRoles: Record<string, StaffFeeRecoveryRole> = {};
  if (raw?.staffRoles && typeof raw.staffRoles === 'object') {
    for (const [k, v] of Object.entries(raw.staffRoles)) {
      const clean = String(k || '').trim().toLowerCase();
      if (!clean) continue;
      if (v === 'off' || v === 'class_teacher' || v === 'fee_incharge') {
        staffRoles[clean] = v;
      }
    }
  }
  return {
    globalTeacherRecoveryEnabled:
      typeof raw?.globalTeacherRecoveryEnabled === 'boolean'
        ? raw.globalTeacherRecoveryEnabled
        : true,
    staffRoles,
    updatedBy: raw?.updatedBy ? String(raw.updatedBy) : undefined,
    updatedAt: raw?.updatedAt ? String(raw.updatedAt) : undefined,
  };
};

export const loadLocalFeeRecoverySnapshot = (): FeeRecoverySnapshot => {
  try {
    const raw = localStorage.getItem(FEE_RECOVERY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        config: normalizeRecoveryConfig(parsed?.config),
        followups: Array.isArray(parsed?.followups) ? parsed.followups : [],
        installments: Array.isArray(parsed?.installments) ? parsed.installments : [],
        targets: Array.isArray(parsed?.targets) ? parsed.targets : [],
        auditLogs: Array.isArray(parsed?.auditLogs) ? parsed.auditLogs : [],
      };
    }
  } catch {}
  return EMPTY_FEE_RECOVERY_SNAPSHOT;
};

export const saveLocalFeeRecoverySnapshot = (snapshot: FeeRecoverySnapshot): FeeRecoverySnapshot => {
  const normalized: FeeRecoverySnapshot = {
    config: normalizeRecoveryConfig(snapshot?.config),
    followups: Array.isArray(snapshot?.followups) ? snapshot.followups : [],
    installments: Array.isArray(snapshot?.installments) ? snapshot.installments : [],
    targets: Array.isArray(snapshot?.targets) ? snapshot.targets : [],
    auditLogs: Array.isArray(snapshot?.auditLogs) ? snapshot.auditLogs : [],
  };
  try {
    saveToPhoneMemory(FEE_RECOVERY_STORAGE_KEY, normalized);
    window.dispatchEvent(new CustomEvent(FEE_RECOVERY_UPDATED_EVENT, { detail: normalized }));
  } catch {}
  return normalized;
};

// Reversed receipts persistent local cache (ensures GViz sheet rows stay marked Reversed immediately)
export const loadLocalReversedReceiptsMap = (): Record<
  string,
  { reason: string; reversedBy: string; reversedAt: string }
> => {
  try {
    const raw = localStorage.getItem(REVERSED_RECEIPTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return {};
};

export const saveLocalReversedReceipt = (
  receiptNo: string,
  meta: { reason: string; reversedBy: string; reversedAt: string }
) => {
  const clean = String(receiptNo || '').replace(/^#/, '').trim().toLowerCase();
  if (!clean) return;
  try {
    const map = loadLocalReversedReceiptsMap();
    map[clean] = meta;
    localStorage.setItem(REVERSED_RECEIPTS_STORAGE_KEY, JSON.stringify(map));
  } catch {}
};

// =========================================================================
// DUAL-SYNC API FUNCTIONS (SERVER + GOOGLE APPS SCRIPT)
// =========================================================================

export const fetchFeeRecoveryBundle = async (
  forceRefresh = false
): Promise<{ snapshot: FeeRecoverySnapshot; sheetSynced: boolean }> => {
  const local = loadLocalFeeRecoverySnapshot();
  const activeUrl = (getAppsScriptUrl() || '').trim();
  try {
    const res = await fetch(`/api/fee-recovery/bundle${forceRefresh ? '?refresh=1' : ''}`, {
      credentials: 'include',
      headers: getStaffAuthHeaders(false),
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.success) {
        const saved = saveLocalFeeRecoverySnapshot({
          config: normalizeRecoveryConfig(data.config),
          followups: Array.isArray(data.followups) ? data.followups : local.followups,
          installments: Array.isArray(data.installments) ? data.installments : local.installments,
          targets: Array.isArray(data.targets) ? data.targets : local.targets,
          auditLogs: Array.isArray(data.auditLogs) ? data.auditLogs : local.auditLogs,
        });
        return { snapshot: saved, sheetSynced: Boolean(data.sheetSynced) };
      }
    }
  } catch {}

  if (activeUrl) {
    try {
      const directRes = await directGetFromSheet('getFeeRecoveryBundle', activeUrl);
      if (directRes.ok && directRes.json) {
        const d = directRes.json;
        const saved = saveLocalFeeRecoverySnapshot({
          config: normalizeRecoveryConfig(d.config),
          followups: Array.isArray(d.followups) ? d.followups : local.followups,
          installments: Array.isArray(d.installments) ? d.installments : local.installments,
          targets: Array.isArray(d.targets) ? d.targets : local.targets,
          auditLogs: Array.isArray(d.auditLogs) ? d.auditLogs : local.auditLogs,
        });
        return { snapshot: saved, sheetSynced: true };
      }
    } catch {}
  }

  return { snapshot: local, sheetSynced: false };
};

export const saveFeeRecoveryConfigOnServer = async (params: {
  globalTeacherRecoveryEnabled?: boolean;
  staffRoles?: Record<string, StaffFeeRecoveryRole>;
  targetUserKey?: string;
  targetUserName?: string;
  role?: StaffFeeRecoveryRole;
  reason?: string;
  updatedBy?: string;
}): Promise<{
  ok: boolean;
  snapshot: FeeRecoverySnapshot;
  sheetSynced: boolean;
  error?: string;
}> => {
  const current = loadLocalFeeRecoverySnapshot();
  const nextStaffRoles: Record<string, StaffFeeRecoveryRole> = {
    ...(current.config?.staffRoles || {}),
    ...(params.staffRoles || {}),
  };
  if (params.targetUserKey && params.role) {
    nextStaffRoles[String(params.targetUserKey).trim().toLowerCase()] = params.role;
  }
  const optimisticConfig: FeeRecoveryAccessConfig = {
    globalTeacherRecoveryEnabled:
      typeof params.globalTeacherRecoveryEnabled === 'boolean'
        ? params.globalTeacherRecoveryEnabled
        : current.config.globalTeacherRecoveryEnabled,
    staffRoles: nextStaffRoles,
    updatedBy: params.updatedBy || current.config.updatedBy || 'Manager',
    updatedAt: getLocalTimestamp(),
  };

  const activeUrl = (getAppsScriptUrl() || '').trim();

  try {
    const res = await fetch('/api/fee-recovery/config', {
      method: 'POST',
      credentials: 'include',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify({ ...params, appsScriptUrl: activeUrl }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.success) {
        const nextSnap = saveLocalFeeRecoverySnapshot({
          ...current,
          config: normalizeRecoveryConfig(data.config || optimisticConfig),
          auditLogs: data.auditLog
            ? [data.auditLog, ...current.auditLogs.filter((l) => l.id !== data.auditLog.id)]
            : current.auditLogs,
        });
        realtimeSync.broadcastUpdate('fee_recovery', 'config', { targetUserKey: params.targetUserKey });
        return { ok: true, snapshot: nextSnap, sheetSynced: Boolean(data.sheetSynced) };
      }
    } else if (res.status === 401 || res.status === 403) {
      const errJson = await res.json().catch(() => null);
      return {
        ok: false,
        snapshot: current,
        sheetSynced: false,
        error: errJson?.error || 'केवल अधिकृत Manager/Admin ही रोल बदल सकते हैं।',
      };
    }
  } catch {}

  // Static deployment fallback -> direct Apps Script sync
  const nextSnap = saveLocalFeeRecoverySnapshot({
    ...current,
    config: optimisticConfig,
  });
  const directRes = await directPostToSheet(
    {
      action: 'saveFeeRecoveryConfig',
      config: optimisticConfig,
    },
    activeUrl
  );
  realtimeSync.broadcastUpdate('fee_recovery', 'config', { targetUserKey: params.targetUserKey });
  return {
    ok: true,
    snapshot: nextSnap,
    sheetSynced: directRes.ok,
    error: directRes.ok ? undefined : directRes.error,
  };
};

export const saveFeeFollowupOnServer = async (params: {
  id?: string;
  studentId: string;
  studentName: string;
  className: string;
  fatherName?: string;
  parentMobile: string;
  channel: FeeFollowUpChannel;
  status: FeeFollowUpStatus;
  outcomeNote: string;
  nextFollowUpDate?: string;
  dueAtContact: number;
  promisedAmount?: number;
  promisedDate?: string;
  createdBy: string;
  createdById?: string;
  createdByRole: EffectiveFeeRecoveryRole | string;
}): Promise<{
  ok: boolean;
  followup?: FeeFollowUpRecord;
  snapshot: FeeRecoverySnapshot;
  sheetSynced: boolean;
  error?: string;
}> => {
  const current = loadLocalFeeRecoverySnapshot();
  const nowIst = getLocalTimestamp();
  const entry: FeeFollowUpRecord = {
    id: params.id || `FUP-${params.studentId}-${Date.now().toString(36)}`,
    studentId: String(params.studentId).trim(),
    studentName: String(params.studentName || params.studentId).trim(),
    className: String(params.className || '').trim(),
    fatherName: String(params.fatherName || '').trim(),
    parentMobile: String(params.parentMobile || '').trim(),
    channel: params.channel || 'Call',
    status: params.status || 'Called',
    outcomeNote: String(params.outcomeNote || '').trim(),
    nextFollowUpDate: params.nextFollowUpDate ? String(params.nextFollowUpDate).trim().slice(0, 10) : '',
    dueAtContact: Math.max(0, Number(params.dueAtContact || 0)),
    promisedAmount: params.promisedAmount ? Math.max(0, Number(params.promisedAmount)) : undefined,
    promisedDate: params.promisedDate ? String(params.promisedDate).trim().slice(0, 10) : undefined,
    createdBy: String(params.createdBy || 'Staff').trim(),
    createdById: String(params.createdById || '').trim(),
    createdByRole: params.createdByRole,
    createdAt: nowIst,
  };

  const activeUrl = (getAppsScriptUrl() || '').trim();
  try {
    const res = await fetch('/api/fee-recovery/followups', {
      method: 'POST',
      credentials: 'include',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify({ followup: entry, appsScriptUrl: activeUrl }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.success) {
        const nextSnap = saveLocalFeeRecoverySnapshot({
          ...current,
          followups: Array.isArray(data.followups)
            ? data.followups
            : [data.followup || entry, ...current.followups.filter((f) => f.id !== entry.id)],
        });
        realtimeSync.broadcastUpdate('fee_recovery', 'followup', { studentId: entry.studentId });
        return {
          ok: true,
          followup: data.followup || entry,
          snapshot: nextSnap,
          sheetSynced: Boolean(data.sheetSynced),
        };
      }
    } else if (res.status === 401 || res.status === 403) {
      const errJson = await res.json().catch(() => null);
      return {
        ok: false,
        snapshot: current,
        sheetSynced: false,
        error: errJson?.error || 'अनुमति अस्वीकृत (Unauthorized)',
      };
    }
  } catch {}

  const nextSnap = saveLocalFeeRecoverySnapshot({
    ...current,
    followups: [entry, ...current.followups.filter((f) => f.id !== entry.id)],
  });
  const directRes = await directPostToSheet(
    { action: 'saveFeeFollowup', followup: entry },
    activeUrl
  );
  realtimeSync.broadcastUpdate('fee_recovery', 'followup', { studentId: entry.studentId });
  return {
    ok: true,
    followup: entry,
    snapshot: nextSnap,
    sheetSynced: directRes.ok,
    error: directRes.ok ? undefined : directRes.error,
  };
};

export const saveFeeInstallmentPlanOnServer = async (
  planInput: Omit<FeeInstallmentPlan, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<{
  ok: boolean;
  plan?: FeeInstallmentPlan;
  snapshot: FeeRecoverySnapshot;
  sheetSynced: boolean;
  error?: string;
}> => {
  const current = loadLocalFeeRecoverySnapshot();
  const nowIst = getLocalTimestamp();
  const plan: FeeInstallmentPlan = {
    ...planInput,
    id: planInput.id || `INS-${planInput.studentId}-${Date.now().toString(36)}`,
    createdAt: nowIst,
    updatedAt: nowIst,
  };
  const activeUrl = (getAppsScriptUrl() || '').trim();

  try {
    const res = await fetch('/api/fee-recovery/installments', {
      method: 'POST',
      credentials: 'include',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify({ plan, appsScriptUrl: activeUrl }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.success) {
        const nextSnap = saveLocalFeeRecoverySnapshot({
          ...current,
          installments: Array.isArray(data.installments)
            ? data.installments
            : [data.plan || plan, ...current.installments.filter((p) => p.id !== plan.id)],
        });
        realtimeSync.broadcastUpdate('fee_recovery', 'installment', { studentId: plan.studentId });
        return {
          ok: true,
          plan: data.plan || plan,
          snapshot: nextSnap,
          sheetSynced: Boolean(data.sheetSynced),
        };
      }
    } else if (res.status === 401 || res.status === 403) {
      const errJson = await res.json().catch(() => null);
      return {
        ok: false,
        snapshot: current,
        sheetSynced: false,
        error: errJson?.error || 'अनुमति अस्वीकृत (Unauthorized)',
      };
    }
  } catch {}

  const nextSnap = saveLocalFeeRecoverySnapshot({
    ...current,
    installments: [plan, ...current.installments.filter((p) => p.id !== plan.id)],
  });
  const directRes = await directPostToSheet(
    { action: 'saveFeeInstallmentPlan', plan },
    activeUrl
  );
  realtimeSync.broadcastUpdate('fee_recovery', 'installment', { studentId: plan.studentId });
  return {
    ok: true,
    plan,
    snapshot: nextSnap,
    sheetSynced: directRes.ok,
    error: directRes.ok ? undefined : directRes.error,
  };
};

export const saveRecoveryTargetOnServer = async (params: {
  id?: string;
  monthKey: string;
  scopeType: 'School' | 'Class' | 'Staff';
  scopeKey: string;
  scopeLabel: string;
  targetAmount: number;
  updatedBy: string;
}): Promise<{
  ok: boolean;
  target?: RecoveryTargetRecord;
  snapshot: FeeRecoverySnapshot;
  sheetSynced: boolean;
  error?: string;
}> => {
  const current = loadLocalFeeRecoverySnapshot();
  const nowIst = getLocalTimestamp();
  const target: RecoveryTargetRecord = {
    id: params.id || `TGT-${params.monthKey}-${params.scopeType}-${params.scopeKey}`,
    monthKey: params.monthKey,
    scopeType: params.scopeType,
    scopeKey: params.scopeKey,
    scopeLabel: params.scopeLabel,
    targetAmount: Math.max(0, Math.round(Number(params.targetAmount) || 0)),
    updatedBy: params.updatedBy || 'Manager',
    updatedAt: nowIst,
  };
  const activeUrl = (getAppsScriptUrl() || '').trim();

  try {
    const res = await fetch('/api/fee-recovery/targets', {
      method: 'POST',
      credentials: 'include',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify({ target, appsScriptUrl: activeUrl }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.success) {
        const nextSnap = saveLocalFeeRecoverySnapshot({
          ...current,
          targets: Array.isArray(data.targets)
            ? data.targets
            : [data.target || target, ...current.targets.filter((x) => x.id !== target.id)],
        });
        realtimeSync.broadcastUpdate('fee_recovery', 'target', { id: target.id });
        return {
          ok: true,
          target: data.target || target,
          snapshot: nextSnap,
          sheetSynced: Boolean(data.sheetSynced),
        };
      }
    } else if (res.status === 401 || res.status === 403) {
      const errJson = await res.json().catch(() => null);
      return {
        ok: false,
        snapshot: current,
        sheetSynced: false,
        error: errJson?.error || 'केवल अधिकृत Manager/Admin ही लक्ष्य निर्धारित कर सकते हैं।',
      };
    }
  } catch {}

  const nextSnap = saveLocalFeeRecoverySnapshot({
    ...current,
    targets: [target, ...current.targets.filter((x) => x.id !== target.id)],
  });
  const directRes = await directPostToSheet(
    { action: 'saveRecoveryTarget', target },
    activeUrl
  );
  realtimeSync.broadcastUpdate('fee_recovery', 'target', { id: target.id });
  return {
    ok: true,
    target,
    snapshot: nextSnap,
    sheetSynced: directRes.ok,
    error: directRes.ok ? undefined : directRes.error,
  };
};

export const reverseFeeReceiptOnServer = async (params: {
  receiptNumber: string;
  studentId: string;
  studentName?: string;
  amountBefore?: number;
  paymentMode?: string;
  reason: string;
  reversedBy?: string;
}): Promise<{
  ok: boolean;
  sheetSynced: boolean;
  auditLog?: FeeAuditLogRecord;
  error?: string;
}> => {
  const activeUrl = (getAppsScriptUrl() || '').trim();
  const nowIst = getLocalTimestamp();

  saveLocalReversedReceipt(params.receiptNumber, {
    reason: params.reason,
    reversedBy: params.reversedBy || 'Manager',
    reversedAt: nowIst,
  });

  try {
    const res = await fetch('/api/fee-recovery/reverse-receipt', {
      method: 'POST',
      credentials: 'include',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify({ ...params, appsScriptUrl: activeUrl }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.success) {
        const current = loadLocalFeeRecoverySnapshot();
        if (Array.isArray(data.auditLogs)) {
          saveLocalFeeRecoverySnapshot({ ...current, auditLogs: data.auditLogs });
        } else if (data.auditLog) {
          saveLocalFeeRecoverySnapshot({
            ...current,
            auditLogs: [data.auditLog, ...current.auditLogs],
          });
        }
        return {
          ok: true,
          sheetSynced: Boolean(data.sheetSynced),
          auditLog: data.auditLog,
        };
      }
    } else if (res.status === 401 || res.status === 403) {
      const errJson = await res.json().catch(() => null);
      return {
        ok: false,
        sheetSynced: false,
        error: errJson?.error || 'केवल अधिकृत Manager/Admin ही रसीद रिवर्स कर सकते हैं।',
      };
    }
  } catch {}

  const directRes = await directPostToSheet(
    {
      action: 'reverseFeeReceipt',
      receipt_no: params.receiptNumber,
      student_id: params.studentId,
      reason: params.reason,
      reversed_by: params.reversedBy || 'Manager',
      reversed_at: nowIst,
    },
    activeUrl
  );
  return {
    ok: true,
    sheetSynced: directRes.ok,
    error: directRes.ok ? undefined : directRes.error,
  };
};

// =========================================================================
// RECOVERY QUEUE, INSTALLMENT RECONCILIATION & REPORTS
// =========================================================================

export type RecoveryFilterMode =
  | 'all'
  | 'today_queue'
  | 'overdue_promise'
  | 'overdue_installment'
  | 'zero_paid'
  | 'high_due'
  | 'dispute'
  | 'settled';

export interface RecoveryStudentRow {
  student: Student;
  classKey: string;
  classLabel: string;
  metrics: StudentFeeMetrics;
  dueBalance: number;
  totalPaid: number;
  latestFollowUp: FeeFollowUpRecord | null;
  studentFollowUps: FeeFollowUpRecord[];
  activePromise: FeePromiseRecord | null;
  promiseState: EffectivePromiseState | null;
  activePlan: FeeInstallmentPlan | null;
  reconciledInstallments: FeeInstallmentItem[];
  hasOverdueInstallment: boolean;
  hasDueTodayInstallment: boolean;
  nextDueInstallment: FeeInstallmentItem | null;
  isZeroPaid: boolean;
  isTodayFollowUp: boolean;
  isOverdueFollowUp: boolean;
  urgencyScore: number;
  urgencyLabel: string;
}

const normalizeDatePrefix = (val?: string | null): string => {
  const s = String(val || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const d = new Date(s);
  return !isNaN(d.getTime()) ? getLocalDateYMD(d) : '';
};

export const reconcilePlanInstallments = (
  plan: FeeInstallmentPlan,
  studentReceipts: FeeCollectionRecord[],
  currentDueBalance: number,
  todayYmd = getLocalDateYMD()
): FeeInstallmentItem[] => {
  const planDate = normalizeDatePrefix(plan.createdAt) || todayYmd;
  const paidSincePlan = studentReceipts
    .filter((r) => !isReversedFeeRecord(r))
    .filter((r) => {
      const rDate = normalizeDatePrefix(r.Date);
      return !rDate || rDate >= planDate;
    })
    .reduce((sum, r) => sum + (Number(r.Amount_Paid) || 0), 0);

  let remainingCredit = currentDueBalance <= 0 ? Number.MAX_SAFE_INTEGER : paidSincePlan;

  return (plan.installments || []).map((inst) => {
    if (inst.status === 'Waived') return inst;
    const amt = Math.max(0, Number(inst.amount) || 0);
    if (currentDueBalance <= 0 || remainingCredit >= amt) {
      remainingCredit = Math.max(0, remainingCredit - amt);
      return {
        ...inst,
        paidAmount: amt,
        status: 'Paid',
      };
    }
    const partial = remainingCredit > 0 ? remainingCredit : Number(inst.paidAmount || 0);
    remainingCredit = 0;
    const dueYmd = String(inst.dueDate || '').slice(0, 10);
    const isOverdue = Boolean(dueYmd && dueYmd < todayYmd);
    return {
      ...inst,
      paidAmount: partial,
      status: isOverdue ? 'Overdue' : 'Pending',
    };
  });
};

export const buildRecoveryStudentRows = (params: {
  students: Student[];
  feeRecords: FeeCollectionRecord[];
  promises: FeePromiseRecord[];
  followups: FeeFollowUpRecord[];
  installments: FeeInstallmentPlan[];
  getClassName: (c: string | undefined | null) => string;
}): RecoveryStudentRow[] => {
  const { students, feeRecords, promises, followups, installments, getClassName } = params;
  const todayYmd = getLocalDateYMD();
  const activeRecords = feeRecords.filter((r) => !isReversedFeeRecord(r));

  const receiptsBySid = new Map<string, FeeCollectionRecord[]>();
  activeRecords.forEach((r) => {
    const sid = normalizeStudentId(r.Student_ID);
    if (!sid) return;
    if (!receiptsBySid.has(sid)) receiptsBySid.set(sid, []);
    receiptsBySid.get(sid)!.push(r);
  });

  const followupsBySid = new Map<string, FeeFollowUpRecord[]>();
  followups.forEach((f) => {
    const sid = normalizeStudentId(f.studentId);
    if (!sid) return;
    if (!followupsBySid.has(sid)) followupsBySid.set(sid, []);
    followupsBySid.get(sid)!.push(f);
  });

  const promiseBySid = new Map<string, FeePromiseRecord>();
  promises.forEach((p) => {
    if (p.status === 'Cancelled') return;
    const sid = normalizeStudentId(p.studentId);
    if (!sid) return;
    if (!promiseBySid.has(sid)) promiseBySid.set(sid, p);
  });

  const planBySid = new Map<string, FeeInstallmentPlan>();
  installments.forEach((pl) => {
    if (pl.status === 'Cancelled') return;
    const sid = normalizeStudentId(pl.studentId);
    if (!sid) return;
    if (!planBySid.has(sid)) planBySid.set(sid, pl);
  });

  const rows: RecoveryStudentRow[] = [];
  const seen = new Set<string>();

  students.forEach((st) => {
    if (!st || !st.Student_ID) return;
    const sid = normalizeStudentId(st.Student_ID);
    if (seen.has(sid)) return;
    seen.add(sid);

    const stReceipts = receiptsBySid.get(sid) || [];
    const metrics = computeStudentFeeMetrics(st, stReceipts);
    const dueBalance = Math.max(0, metrics.dueBalance);
    const totalPaid = Math.max(0, metrics.totalPaid);

    const stFollowUps = [...(followupsBySid.get(sid) || [])].sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
    const latestFollowUp = stFollowUps[0] || null;
    const activePromise = promiseBySid.get(sid) || null;
    const promiseState = activePromise
      ? getEffectivePromiseState(activePromise, dueBalance, todayYmd)
      : null;

    const activePlan = planBySid.get(sid) || null;
    const reconciledInstallments = activePlan
      ? reconcilePlanInstallments(activePlan, stReceipts, dueBalance, todayYmd)
      : [];
    const hasOverdueInstallment = reconciledInstallments.some((i) => i.status === 'Overdue');
    const hasDueTodayInstallment = reconciledInstallments.some(
      (i) => i.status === 'Pending' && String(i.dueDate || '').slice(0, 10) === todayYmd
    );
    const nextDueInstallment =
      reconciledInstallments.find((i) => i.status === 'Overdue' || i.status === 'Pending') || null;

    const nextDate = String(latestFollowUp?.nextFollowUpDate || '').slice(0, 10);
    const isTodayFollowUp = Boolean(nextDate && nextDate === todayYmd && dueBalance > 0);
    const isOverdueFollowUp = Boolean(nextDate && nextDate < todayYmd && dueBalance > 0);
    const isZeroPaid = dueBalance > 0 && totalPaid <= 0;

    let urgencyScore = 0;
    let urgencyLabel = dueBalance > 0 ? 'सामान्य बकाया' : 'चुकता (Paid)';

    if (dueBalance > 0) {
      if (promiseState === 'overdue') {
        urgencyScore += 100;
        urgencyLabel = 'वादा ओवरड्यू';
      } else if (hasOverdueInstallment) {
        urgencyScore += 92;
        urgencyLabel = 'किस्त ओवरड्यू';
      } else if (promiseState === 'due_today' || isTodayFollowUp || hasDueTodayInstallment) {
        urgencyScore += 85;
        urgencyLabel = 'आज फॉलो-अप / वादा';
      } else if (isOverdueFollowUp) {
        urgencyScore += 78;
        urgencyLabel = 'फॉलो-अप बाकी';
      } else if (isZeroPaid) {
        urgencyScore += 70;
        urgencyLabel = '₹0 जमा (Never Paid)';
      } else if (dueBalance >= 2500) {
        urgencyScore += 60;
        urgencyLabel = 'हाई बकाया';
      } else {
        urgencyScore += Math.min(50, Math.round(dueBalance / 100));
      }
      if (latestFollowUp?.status === 'Dispute') {
        urgencyScore += 10;
        urgencyLabel = 'विवाद / समीक्षा (Dispute)';
      }
    }

    rows.push({
      student: st,
      classKey: String(st.Class || '').trim(),
      classLabel: getClassName(st.Class),
      metrics,
      dueBalance,
      totalPaid,
      latestFollowUp,
      studentFollowUps: stFollowUps,
      activePromise,
      promiseState,
      activePlan,
      reconciledInstallments,
      hasOverdueInstallment,
      hasDueTodayInstallment,
      nextDueInstallment,
      isZeroPaid,
      isTodayFollowUp,
      isOverdueFollowUp,
      urgencyScore,
      urgencyLabel,
    });
  });

  return rows.sort((a, b) => {
    if (b.urgencyScore !== a.urgencyScore) return b.urgencyScore - a.urgencyScore;
    return b.dueBalance - a.dueBalance;
  });
};

export interface ClassRecoveryBreakdownRow {
  classKey: string;
  classLabel: string;
  totalStudents: number;
  dueStudentsCount: number;
  zeroPaidCount: number;
  totalBilled: number;
  totalCollected: number;
  totalPending: number;
  recoveryPct: number;
}

export const computeClassRecoveryBreakdown = (
  rows: RecoveryStudentRow[]
): ClassRecoveryBreakdownRow[] => {
  const byClass = new Map<string, ClassRecoveryBreakdownRow>();
  rows.forEach((r) => {
    const key = r.classKey || 'Unknown';
    if (!byClass.has(key)) {
      byClass.set(key, {
        classKey: key,
        classLabel: r.classLabel || key,
        totalStudents: 0,
        dueStudentsCount: 0,
        zeroPaidCount: 0,
        totalBilled: 0,
        totalCollected: 0,
        totalPending: 0,
        recoveryPct: 0,
      });
    }
    const bucket = byClass.get(key)!;
    bucket.totalStudents += 1;
    if (r.dueBalance > 0) bucket.dueStudentsCount += 1;
    if (r.isZeroPaid) bucket.zeroPaidCount += 1;
    bucket.totalBilled += r.metrics.totalSessionFee || 0;
    bucket.totalCollected += r.totalPaid;
    bucket.totalPending += r.dueBalance;
  });

  const list = Array.from(byClass.values()).map((c) => {
    const denom = Math.max(1, c.totalCollected + c.totalPending);
    const pct = c.totalPending === 0 && c.totalCollected > 0 ? 100 : Math.min(100, Math.round((c.totalCollected / denom) * 100));
    return { ...c, recoveryPct: pct };
  });

  return list.sort((a, b) => b.totalPending - a.totalPending);
};

export interface StaffRecoveryPerformanceRow {
  staffKey: string;
  staffName: string;
  designation: string;
  effectiveRole: EffectiveFeeRecoveryRole;
  totalContacts: number;
  callsCount: number;
  whatsappCount: number;
  promisesSecured: number;
  collectedAmountInMonth: number;
  receiptsInMonth: number;
}

export const computeStaffRecoveryPerformance = (params: {
  users: SchoolUser[];
  config: FeeRecoveryAccessConfig;
  followups: FeeFollowUpRecord[];
  feeRecords: FeeCollectionRecord[];
  monthKey?: string; // YYYY-MM
}): StaffRecoveryPerformanceRow[] => {
  const { users, config, followups, feeRecords, monthKey = getLocalMonthYM() } = params;
  const activeRecords = feeRecords.filter((r) => !isReversedFeeRecord(r));

  const map = new Map<string, StaffRecoveryPerformanceRow>();
  const ensureStaff = (name: string, key: string, designation = 'Staff', role: EffectiveFeeRecoveryRole = 'class_teacher') => {
    const cleanKey = (key || name).trim().toLowerCase();
    if (!cleanKey) return null;
    if (!map.has(cleanKey)) {
      map.set(cleanKey, {
        staffKey: cleanKey,
        staffName: name || key,
        designation,
        effectiveRole: role,
        totalContacts: 0,
        callsCount: 0,
        whatsappCount: 0,
        promisesSecured: 0,
        collectedAmountInMonth: 0,
        receiptsInMonth: 0,
      });
    }
    return map.get(cleanKey)!;
  };

  users.forEach((u) => {
    const role = resolveUserFeeRecoveryRole(u, config);
    if (role !== 'none') {
      ensureStaff(u.Name, getPrimaryStaffRoleKey(u), u.Designation, role);
    }
  });

  const findRowForActor = (actorName?: string, actorId?: string) => {
    const idLow = String(actorId || '').trim().toLowerCase();
    const nameLow = String(actorName || '').trim().toLowerCase();
    if (idLow && map.has(idLow)) return map.get(idLow)!;
    for (const row of map.values()) {
      if (nameLow && row.staffName.trim().toLowerCase() === nameLow) return row;
    }
    return ensureStaff(actorName || actorId || 'Staff', idLow || nameLow);
  };

  followups.forEach((f) => {
    const fDate = normalizeDatePrefix(f.createdAt);
    if (monthKey && fDate && !fDate.startsWith(monthKey)) return;
    const row = findRowForActor(f.createdBy, f.createdById);
    if (!row) return;
    row.totalContacts += 1;
    if (f.channel === 'Call') row.callsCount += 1;
    if (f.channel === 'WhatsApp') row.whatsappCount += 1;
    if (f.status === 'Promised' || (f.promisedAmount && f.promisedAmount > 0)) {
      row.promisesSecured += 1;
    }
  });

  activeRecords.forEach((r) => {
    const rDate = normalizeDatePrefix(r.Date);
    if (monthKey && (!rDate || !rDate.startsWith(monthKey))) return;
    const receiver = String(r.Received_By || '').trim();
    if (!receiver) return;
    const row = findRowForActor(receiver, '');
    if (!row) return;
    row.receiptsInMonth += 1;
    row.collectedAmountInMonth += Number(r.Amount_Paid) || 0;
  });

  return Array.from(map.values()).sort(
    (a, b) =>
      b.totalContacts + b.receiptsInMonth * 2 - (a.totalContacts + a.receiptsInMonth * 2) ||
      b.collectedAmountInMonth - a.collectedAmountInMonth
  );
};

export const buildRecoveryWhatsappReminderUrl = (params: {
  student: Student;
  dueBalance: number;
  nextDueInstallment?: FeeInstallmentItem | null;
  customNote?: string;
}): { url: string; message: string } => {
  const { student, dueBalance, nextDueInstallment, customNote } = params;
  let message = buildFeeDueReminderMessage({
    studentName: student.Student_Name,
    studentId: student.Student_ID,
    fatherName: student.Father_Name,
    pendingAmount: dueBalance,
  });

  if (nextDueInstallment) {
    const parts = String(nextDueInstallment.dueDate || '').split('-');
    const dispDate = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : nextDueInstallment.dueDate;
    message += `\n\n📅 *Upcoming / Due Installment #${nextDueInstallment.installmentNo}:* ₹${Number(
      nextDueInstallment.amount || 0
    ).toLocaleString('en-IN')} (Due: ${dispDate})`;
  }
  if (customNote && customNote.trim()) {
    message += `\n📝 *Note:* ${customNote.trim()}`;
  }

  return {
    url: buildWhatsappUrl(student.Parent_Mobile, message),
    message,
  };
};

export const triggerRecoveryWhatsappAndLog = async (params: {
  student: Student;
  dueBalance: number;
  nextDueInstallment?: FeeInstallmentItem | null;
  actorName: string;
  actorId?: string;
  actorRole: EffectiveFeeRecoveryRole;
  getClassName: (c: string | undefined | null) => string;
}): Promise<{ snapshot?: FeeRecoverySnapshot }> => {
  const { student, dueBalance, nextDueInstallment, actorName, actorId, actorRole, getClassName } = params;
  const { url, message } = buildRecoveryWhatsappReminderUrl({
    student,
    dueBalance,
    nextDueInstallment,
  });

  window.open(url, '_blank', 'noopener,noreferrer');

  const classDisplay = getClassName(student.Class);
  logWhatsappAlertBackup({
    alertType: 'Fee Due Reminder',
    recipientType: 'Parent',
    recipientId: student.Student_ID,
    recipientName: student.Student_Name,
    classOrRole: classDisplay,
    mobile: normalizeWhatsappDigits(student.Parent_Mobile) || String(student.Parent_Mobile || ''),
    amount: dueBalance,
    summary: message.replace(/\*/g, '').slice(0, 350),
    sentBy: actorName,
  }).catch(() => {});

  const res = await saveFeeFollowupOnServer({
    studentId: student.Student_ID,
    studentName: student.Student_Name,
    className: student.Class,
    fatherName: student.Father_Name,
    parentMobile: String(student.Parent_Mobile || ''),
    channel: 'WhatsApp',
    status: 'WhatsApp Sent',
    outcomeNote: `WhatsApp पर ₹${dueBalance.toLocaleString('en-IN')} बकाया रिमाइंडर भेजा गया`,
    nextFollowUpDate: getLocalDateYMD(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)),
    dueAtContact: dueBalance,
    createdBy: actorName,
    createdById: actorId,
    createdByRole: actorRole,
  });

  return { snapshot: res.snapshot };
};
