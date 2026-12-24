import { StaffSalaryConfig } from '../types';
import { StaffMonthlyReport } from './staffAttendanceMetrics';
import { getAppsScriptUrl } from './busTrackingService';
import { dualSyncWriteToSheet } from './sheetDirectSync';
import { getLocalTimestamp } from './localTime';

const SALARY_STORAGE_KEY = 'evs_staff_salary_config_v1';
const SALARY_EVENT = 'evs-staff-salary-updated';

export const DEFAULT_SALARY_VALUES: Omit<StaffSalaryConfig, 'userId'> = {
  baseSalary: 8000,
  paidLeaveDays: 1,
  lateThresholdDays: 2,
  latePenaltyPerDay: 0,
  lateDeductionPerMinute: 0,
  halfDayFactor: 0.5,
  overtimeHourlyRate: 0,
  extraDutyDayBonus: 0,
  allowances: 0,
  manualDeduction: 0,
};

export const getDefaultStaffSalaryConfig = (userId: string, name?: string): StaffSalaryConfig => ({
  userId,
  name,
  ...DEFAULT_SALARY_VALUES,
});

export const loadLocalSalaryConfigs = (): Record<string, StaffSalaryConfig> => {
  try {
    const raw = localStorage.getItem(SALARY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return {};
};

export const saveLocalSalaryConfigs = (configs: Record<string, StaffSalaryConfig>) => {
  try {
    localStorage.setItem(SALARY_STORAGE_KEY, JSON.stringify(configs));
    window.dispatchEvent(new CustomEvent(SALARY_EVENT, { detail: configs }));
  } catch {}
};

const parseConfigTs = (val?: string): number => {
  if (!val) return 0;
  const s = String(val).trim();
  if (!s) return 0;
  const isoCandidate = s.includes('T') ? s : s.replace(' ', 'T');
  const t = Date.parse(isoCandidate);
  return Number.isFinite(t) ? t : 0;
};

export const mergeSalaryConfigsByFreshness = (
  base: Record<string, StaffSalaryConfig>,
  incoming: Record<string, StaffSalaryConfig>
): Record<string, StaffSalaryConfig> => {
  const out: Record<string, StaffSalaryConfig> = { ...(base || {}) };
  if (!incoming || typeof incoming !== 'object') return out;
  for (const [k, inc] of Object.entries(incoming)) {
    if (!inc || typeof inc !== 'object') continue;
    const key = String(inc.userId || k).trim();
    if (!key) continue;
    const prev = out[key];
    if (!prev) {
      out[key] = inc;
      continue;
    }
    const prevTs = parseConfigTs(prev.updatedAt);
    const incTs = parseConfigTs(inc.updatedAt);
    if (incTs >= prevTs) {
      out[key] = inc;
    }
  }
  return out;
};

export const findSalaryConfigForStaff = (
  configs: Record<string, StaffSalaryConfig>,
  staff: { userId?: string; mobile?: string | number; name?: string; user?: { User_ID?: string; Username?: string; Mobile_number?: string | number } }
): StaffSalaryConfig | undefined => {
  if (!configs || typeof configs !== 'object') return undefined;
  const candidates = [
    staff.userId,
    staff.user?.User_ID,
    staff.user?.Username,
    staff.mobile,
    staff.user?.Mobile_number,
  ]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);

  for (const c of candidates) {
    if (configs[c]) return configs[c];
  }

  const lowerCandidates = new Set(candidates.map((c) => c.toLowerCase()));
  const mobileDigits = String(staff.mobile || staff.user?.Mobile_number || '').replace(/\D/g, '');
  const mobile10 = mobileDigits.length >= 10 ? mobileDigits.slice(-10) : '';

  for (const [k, v] of Object.entries(configs)) {
    if (!v) continue;
    const kl = String(k).trim().toLowerCase();
    const vl = String(v.userId || '').trim().toLowerCase();
    if (lowerCandidates.has(kl) || (vl && lowerCandidates.has(vl))) {
      return v;
    }
    if (mobile10) {
      const kDigits = k.replace(/\D/g, '');
      if (kDigits.length >= 10 && kDigits.slice(-10) === mobile10) return v;
    }
  }
  return undefined;
};

export const fetchSalaryConfigsFromServer = async (forceRefresh = false): Promise<Record<string, StaffSalaryConfig>> => {
  const local = loadLocalSalaryConfigs();
  try {
    const res = await fetch(`/api/staff-salary-config${forceRefresh ? '?refresh=1&' : '?'}_t=${Date.now()}`, {
      headers: { 'x-apps-script-url': getAppsScriptUrl() },
      cache: 'no-store',
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.configs && typeof data.configs === 'object') {
        const merged = mergeSalaryConfigsByFreshness(local, data.configs);
        saveLocalSalaryConfigs(merged);
        return merged;
      }
    }
  } catch {}
  return local;
};

export const saveStaffSalaryConfigToServer = async (
  config: StaffSalaryConfig
): Promise<{ configs: Record<string, StaffSalaryConfig>; sheetSynced: boolean; sheetError?: string }> => {
  const key = String(config.userId || '').trim();
  const payload: StaffSalaryConfig = {
    ...config,
    userId: key,
    updatedAt: getLocalTimestamp(),
  };

  const current = loadLocalSalaryConfigs();
  const nextLocal = { ...current, [key]: payload };
  saveLocalSalaryConfigs(nextLocal);

  const syncRes = await dualSyncWriteToSheet({
    apiPath: '/api/staff-salary-config',
    apiBody: { config: payload },
    directPayload: {
      action: 'saveStaffSalaryConfig',
      config: payload,
    },
  });

  if (syncRes.data?.configs && typeof syncRes.data.configs === 'object') {
    saveLocalSalaryConfigs(syncRes.data.configs);
    return {
      configs: syncRes.data.configs,
      sheetSynced: syncRes.sheetSynced,
      sheetError: syncRes.sheetError,
    };
  }
  return {
    configs: nextLocal,
    sheetSynced: syncRes.sheetSynced,
    sheetError: syncRes.sheetError,
  };
};

export interface StaffPayrollBackupRecord {
  payrollKey: string;
  monthKey: string;
  monthName: string;
  userId: string;
  name: string;
  role: string;
  mobile: string;
  workingDays: number;
  presentDays: number;
  absentDays: number;
  halfDays: number;
  lateDays: number;
  totalLateMinutes: number;
  extraOvertimeHours: number;
  extraDutyDays: number;
  baseSalary: number;
  totalAdditions: number;
  totalDeductions: number;
  netPayable: number;
  savedAt: string;
}

export const syncAllPayrollBackupToSheet = async (params: {
  records: StaffPayrollBackupRecord[];
  configs: Record<string, StaffSalaryConfig>;
}): Promise<{ serverOk: boolean; sheetSynced: boolean; sheetError?: string }> => {
  const res = await dualSyncWriteToSheet({
    apiPath: '/api/staff-salary-payroll',
    apiBody: {
      records: params.records,
      configs: params.configs,
    },
    directPayload: {
      action: 'saveStaffSalaryPayroll',
      records: params.records,
    },
  });

  if (params.configs && Object.keys(params.configs).length > 0 && !res.sheetSynced) {
    // Also try pushing configs directly if payroll needed fallback
    await dualSyncWriteToSheet({
      apiPath: '/api/staff-salary-config',
      apiBody: { config: Object.values(params.configs)[0] },
      directPayload: {
        action: 'saveStaffSalaryConfig',
        configs: params.configs,
      },
    }).catch(() => {});
  }

  return {
    serverOk: res.serverOk,
    sheetSynced: res.sheetSynced,
    sheetError: res.sheetError,
  };
};

export const subscribeSalaryConfigUpdates = (
  callback: (configs: Record<string, StaffSalaryConfig>) => void
): (() => void) => {
  const handleCustom = (e: any) => {
    if (e?.detail) callback(e.detail);
  };
  const handleStorage = (e: StorageEvent) => {
    if (e.key === SALARY_STORAGE_KEY && e.newValue) {
      try {
        callback(JSON.parse(e.newValue));
      } catch {}
    }
  };
  window.addEventListener(SALARY_EVENT, handleCustom);
  window.addEventListener('storage', handleStorage);

  let ws: WebSocket | null = null;
  try {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${window.location.host}/ws/location`);
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg?.type === 'APP_DATA_UPDATED' && msg.entity === 'staff_salary_config') {
          fetchSalaryConfigsFromServer().then(callback).catch(() => {});
        }
      } catch {}
    };
  } catch {}

  return () => {
    window.removeEventListener(SALARY_EVENT, handleCustom);
    window.removeEventListener('storage', handleStorage);
    try {
      ws?.close();
    } catch {}
  };
};

export interface StaffSalaryCalculation {
  config: StaffSalaryConfig;
  perDaySalary: number;
  baseSalary: number;
  chargeableAbsentDays: number;
  paidLeaveApplied: number;
  absentDeduction: number;
  halfDayDeduction: number;
  chargeableLateDays: number;
  lateDeduction: number;
  overtimePay: number;
  extraDutyBonusPay: number;
  allowances: number;
  manualDeduction: number;
  totalAdditions: number;
  totalDeductions: number;
  grossEarnings: number;
  netPayable: number;
}

export const calculateStaffMonthlySalary = (
  report: StaffMonthlyReport,
  rawConfig?: Partial<StaffSalaryConfig>
): StaffSalaryCalculation => {
  const config: StaffSalaryConfig = {
    userId: report.userId,
    name: report.name,
    ...DEFAULT_SALARY_VALUES,
    ...(rawConfig || {}),
  };

  const finiteOr = (val: any, fallback: number): number => {
    if (val === '' || val === null || val === undefined) return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };

  const baseSalary = Math.max(0, finiteOr(config.baseSalary, 0));
  const paidLeaveDays = Math.max(0, finiteOr(config.paidLeaveDays, 0));
  const lateThresholdDays = Math.max(0, finiteOr(config.lateThresholdDays, 0));
  const latePenaltyPerDay = Math.max(0, finiteOr(config.latePenaltyPerDay, 0));
  const lateDeductionPerMinute = Math.max(0, finiteOr(config.lateDeductionPerMinute, 0));
  const halfDayFactor = Math.min(1, Math.max(0, finiteOr(config.halfDayFactor, 0.5)));
  const overtimeHourlyRate = Math.max(0, finiteOr(config.overtimeHourlyRate, 0));
  const extraDutyDayBonus = Math.max(0, finiteOr(config.extraDutyDayBonus, 0));
  const allowances = Math.max(0, finiteOr(config.allowances, 0));
  const manualDeduction = Math.max(0, finiteOr(config.manualDeduction, 0));

  const denomDays = Math.max(report.workingDays, 1);
  const rawPerDaySalary = baseSalary / denomDays;
  const perDaySalary = Math.round(rawPerDaySalary);

  // Absent deduction after free paid leave allowance (use exact per-day rate to avoid rounding drift)
  const totalAbsent = Math.max(0, report.absentDays);
  const paidLeaveApplied = Math.min(totalAbsent, paidLeaveDays);
  const chargeableAbsentDays = Math.max(0, totalAbsent - paidLeaveDays);
  const absentDeduction = Math.round(chargeableAbsentDays * rawPerDaySalary);

  // Half-day deduction
  const halfDayDeduction = Math.round(Math.max(0, report.halfDays) * halfDayFactor * rawPerDaySalary);

  // Late deduction (excess late days + per-minute rate if configured)
  const chargeableLateDays = Math.max(0, report.lateDays - lateThresholdDays);
  const lateDayCut = chargeableLateDays * latePenaltyPerDay;
  const lateMinCut =
    lateThresholdDays === 0 || report.lateDays > lateThresholdDays
      ? Math.round(report.totalLateMinutes * lateDeductionPerMinute)
      : 0;
  const lateDeduction = Math.round(lateDayCut + lateMinCut);

  // Overtime & Extra Holiday Duty bonus
  const overtimePay = Math.round(Math.max(0, report.extraOvertimeHours) * overtimeHourlyRate);
  const extraDutyBonusPay = Math.round(Math.max(0, report.extraDutyDays) * extraDutyDayBonus);

  const totalAdditions = overtimePay + extraDutyBonusPay + allowances;
  const grossEarnings = baseSalary + totalAdditions;
  const totalDeductions = absentDeduction + halfDayDeduction + lateDeduction + manualDeduction;
  const netPayable = Math.max(0, Math.round(grossEarnings - totalDeductions));

  return {
    config,
    perDaySalary,
    baseSalary,
    chargeableAbsentDays,
    paidLeaveApplied,
    absentDeduction,
    halfDayDeduction,
    chargeableLateDays,
    lateDeduction,
    overtimePay,
    extraDutyBonusPay,
    allowances,
    manualDeduction,
    totalAdditions,
    totalDeductions,
    grossEarnings,
    netPayable,
  };
};
