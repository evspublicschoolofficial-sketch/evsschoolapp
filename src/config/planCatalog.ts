// Single source of truth for the 4 SaaS plans, Founding Offers (till 31 Mar 2027),
// April 2027+ annual/per-student pricing, module presets, and billing calculations.

export type PlanCode = 'trial' | 'simple' | 'pro' | 'super';

export type FullModuleKey =
  | 'fees'
  | 'vanTracking'
  | 'examsReports'
  | 'staffPayroll'
  | 'proAcademics'
  | 'certificates'
  | 'staffHandover'
  | 'reviewsPosters'
  | 'sheetSync';

export type FullModulesMap = Record<FullModuleKey, boolean>;

export type BillingCycle = 'one_time_mar_2027' | 'monthly' | 'yearly';
export type PostExpiryMode = 'read_only' | 'locked';

export interface PlanDefinition {
  code: PlanCode;
  labelHi: string;
  labelEn: string;
  badgeClass: string;
  foundingOfferPriceInr: number; // valid till 2027-03-31
  regularYearlyPriceInr: number; // from 2027-04-01
  regularMonthlyApproxInr: number;
  defaultDurationDays: number;
  baseStudentLimit: number;
  baseStaffLimit: number;
  baseVanLimit: number;
  defaultPerStudentAddonRateInr: number; // per extra seat per cycle
  screenshotRetentionDays: number; // 0 = no deletion / Drive storage
  maxPhotoKb: number;
  defaultModules: FullModulesMap;
  highlightsHi: string[];
  highlightsEn: string[];
}

export const FOUNDING_OFFER_END_DATE = '2027-03-31';

export const PLAN_CATALOG: Record<PlanCode, PlanDefinition> = {
  trial: {
    code: 'trial',
    labelHi: 'फ़्री ट्रायल',
    labelEn: 'Free Trial',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
    foundingOfferPriceInr: 0,
    regularYearlyPriceInr: 0,
    regularMonthlyApproxInr: 0,
    defaultDurationDays: 14,
    baseStudentLimit: 30,
    baseStaffLimit: 3,
    baseVanLimit: 0,
    defaultPerStudentAddonRateInr: 0,
    screenshotRetentionDays: 7,
    maxPhotoKb: 15,
    defaultModules: {
      fees: false,
      vanTracking: false,
      examsReports: false,
      staffPayroll: false,
      proAcademics: false,
      certificates: false,
      staffHandover: false,
      reviewsPosters: false,
      sheetSync: false,
    },
    highlightsHi: ['14 दिन ट्रायल', '30 छात्र, 3 स्टाफ, 0 वैन', 'Read-Only समाप्ति'],
    highlightsEn: ['14-day trial', '30 students, 3 staff, 0 vans', 'Read-Only on expiry'],
  },
  simple: {
    code: 'simple',
    labelHi: 'सिंपल',
    labelEn: 'Simple',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-300',
    foundingOfferPriceInr: 499,
    regularYearlyPriceInr: 3999,
    regularMonthlyApproxInr: 333,
    defaultDurationDays: 91,
    baseStudentLimit: 150,
    baseStaffLimit: 8,
    baseVanLimit: 0,
    defaultPerStudentAddonRateInr: 4,
    screenshotRetentionDays: 15,
    maxPhotoKb: 15,
    defaultModules: {
      fees: true,
      vanTracking: false,
      examsReports: false,
      staffPayroll: false,
      proAcademics: false,
      certificates: false,
      staffHandover: false,
      reviewsPosters: false,
      sheetSync: false,
    },
    highlightsHi: ['150 छात्र, 8 स्टाफ, 0 वैन', 'फ़ीस, रसीद, हाजिरी व होमवर्क', '15 दिन स्क्रीनशॉट सफ़ाई'],
    highlightsEn: ['150 students, 8 staff, 0 vans', 'Fees, receipts, attendance & HW', '15-day screenshot cleanup'],
  },
  pro: {
    code: 'pro',
    labelHi: 'प्रो',
    labelEn: 'Pro',
    badgeClass: 'bg-amber-50 text-amber-950 border-amber-400',
    foundingOfferPriceInr: 999,
    regularYearlyPriceInr: 6999,
    regularMonthlyApproxInr: 583,
    defaultDurationDays: 91,
    baseStudentLimit: 350,
    baseStaffLimit: 18,
    baseVanLimit: 1,
    defaultPerStudentAddonRateInr: 3,
    screenshotRetentionDays: 30,
    maxPhotoKb: 15,
    defaultModules: {
      fees: true,
      vanTracking: false,
      examsReports: true,
      staffPayroll: true,
      proAcademics: false,
      certificates: true,
      staffHandover: false,
      reviewsPosters: false,
      sheetSync: false,
    },
    highlightsHi: [
      '350 छात्र, 18 स्टाफ, 1 वैन',
      'पूरा Exams, Report Card व Payroll',
      'TC / Bonafide / Character / NOC सर्टिफिकेट',
    ],
    highlightsEn: [
      '350 students, 18 staff, 1 van',
      'Full Exams, Report Cards & Payroll',
      'TC / Bonafide / Character / NOC Certificates',
    ],
  },
  super: {
    code: 'super',
    labelHi: 'सुपर',
    labelEn: 'Super',
    badgeClass: 'bg-[#0c2340] text-amber-300 border-[#0c2340]',
    foundingOfferPriceInr: 1499,
    regularYearlyPriceInr: 11999,
    regularMonthlyApproxInr: 1000,
    defaultDurationDays: 91,
    baseStudentLimit: 600,
    baseStaffLimit: 30,
    baseVanLimit: 5,
    defaultPerStudentAddonRateInr: 2,
    screenshotRetentionDays: 0,
    maxPhotoKb: 40,
    defaultModules: {
      fees: true,
      vanTracking: true,
      examsReports: true,
      staffPayroll: true,
      proAcademics: true,
      certificates: true,
      staffHandover: true,
      reviewsPosters: true,
      sheetSync: true,
    },
    highlightsHi: [
      '600+ छात्र, 30+ स्टाफ, 5 वैन',
      'वैन GPS, FLN, रिव्यू/पोस्टर व Sheet सिंक',
      'स्टाफ एग्ज़िट व हैंडओवर लॉक',
    ],
    highlightsEn: [
      '600+ students, 30+ staff, 5 vans',
      'Van GPS, FLN, Posters & Sheet Sync',
      'Staff Exit & Handover Lock',
    ],
  },
};

export const PLAN_ORDER: PlanCode[] = ['trial', 'simple', 'pro', 'super'];

export function normalizePlanCode(raw: string | undefined | null): PlanCode {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'super' || s === 'enterprise') return 'super';
  if (s === 'pro' || s === 'premium') return 'pro';
  if (s === 'simple' || s === 'basic' || s === 'free' || s === 'starter') return 'simple';
  return 'trial';
}

export function getPlanPresetModules(plan: PlanCode): FullModulesMap {
  return { ...PLAN_CATALOG[plan].defaultModules };
}

export interface TenantBillingConfig {
  plan_code: PlanCode;
  extra_student_seats: number;
  custom_limit_override: number | null;
  extra_staff_seats: number;
  extra_van_seats: number;
  offer_label: string;
  custom_amount_inr: number | null;
  discount_percent: number;
  flat_discount_inr: number;
  per_student_rate_inr: number;
  billing_cycle: BillingCycle;
  valid_until: string;
  grace_days: number;
  post_expiry_mode: PostExpiryMode;
  notes: string;
  updated_at?: string;
}

export function createDefaultBillingConfig(planRaw: string | undefined | null): TenantBillingConfig {
  const code = normalizePlanCode(planRaw);
  const def = PLAN_CATALOG[code];
  return {
    plan_code: code,
    extra_student_seats: 0,
    custom_limit_override: null,
    extra_staff_seats: 0,
    extra_van_seats: 0,
    offer_label: code === 'trial' ? '14-Day Free Trial' : 'Founding Offer (Till 31 Mar 2027)',
    custom_amount_inr: null,
    discount_percent: 0,
    flat_discount_inr: 0,
    per_student_rate_inr: def.defaultPerStudentAddonRateInr,
    billing_cycle: 'one_time_mar_2027',
    valid_until: '',
    grace_days: 3,
    post_expiry_mode: 'read_only',
    notes: '',
  };
}

export interface SchoolUsageCounts {
  activeStudents: number;
  totalStudentRows: number;
  inactiveExcludedCount: number;
  activeStaff: number;
  activeVans: number;
}

export type StudentUsageStatus = 'normal' | 'near_limit' | 'over_limit';

export interface SchoolBillingSummary {
  planCode: PlanCode;
  baseStudentLimit: number;
  extraStudentSeats: number;
  customLimitOverride: number | null;
  effectiveStudentLimit: number;
  effectiveStaffLimit: number;
  effectiveVanLimit: number;
  activeStudents: number;
  totalStudentRows: number;
  inactiveExcludedCount: number;
  studentUsagePct: number;
  usageStatus: StudentUsageStatus;
  canAddStudent: boolean;
  seatsRemaining: number;
  isFoundingOffer: boolean;
  basePriceInr: number;
  strikeThroughPriceInr: number;
  addonPriceInr: number;
  discountInr: number;
  effectivePriceInr: number;
  perStudentRateInr: number;
  offerLabel: string;
  billingCycle: BillingCycle;
  graceDays: number;
  postExpiryMode: PostExpiryMode;
  notes: string;
}

/**
 * Counts strictly active students for billing/seat limits.
 * TC issued, Left, Inactive, Archived, or Alumni records stay out of billing count!
 */
export function countActiveStudentsForBilling(students: any[]): {
  activeStudents: number;
  totalStudentRows: number;
  inactiveExcludedCount: number;
} {
  const list = Array.isArray(students) ? students : [];
  const inactiveRe = /\b(tc|left|inactive|archived|alumni|passed[_\s-]?out|dropped|withdrawn|deleted)\b/i;
  let active = 0;
  let excluded = 0;
  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const statusFields = [s.Status, s.status, s.Student_Status, s.student_status]
      .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
      .map((v) => String(v).trim())
      .join(' ');
    const isTcFlag =
      s.TC_Issued === true ||
      String(s.TC_Issued || '').toLowerCase() === 'yes' ||
      s.isArchived === true ||
      s.isInactive === true ||
      inactiveRe.test(statusFields);
    if (isTcFlag) {
      excluded++;
    } else {
      active++;
    }
  }
  return {
    activeStudents: active,
    totalStudentRows: list.length,
    inactiveExcludedCount: excluded,
  };
}

export function calculateSchoolBilling(params: {
  plan: string | undefined | null;
  billingConfig?: Partial<TenantBillingConfig> | null;
  activeStudents: number;
  totalStudentRows?: number;
  inactiveExcludedCount?: number;
  todayIso?: string;
}): SchoolBillingSummary {
  const planCode = normalizePlanCode(params.billingConfig?.plan_code || params.plan);
  const def = PLAN_CATALOG[planCode];
  const cfg = params.billingConfig || {};

  const extraSeats = Math.max(0, Math.round(Number(cfg.extra_student_seats || 0) || 0));
  const customOverride =
    cfg.custom_limit_override !== null &&
    cfg.custom_limit_override !== undefined &&
    Number.isFinite(Number(cfg.custom_limit_override)) &&
    Number(cfg.custom_limit_override) > 0
      ? Math.round(Number(cfg.custom_limit_override))
      : null;

  // effective_student_limit = custom_limit_override (if set) ELSE base_plan_student_limit + extra_student_seats
  const effectiveStudentLimit =
    customOverride !== null ? customOverride + extraSeats : def.baseStudentLimit + extraSeats;
  const effectiveStaffLimit = def.baseStaffLimit + Math.max(0, Math.round(Number(cfg.extra_staff_seats || 0) || 0));
  const effectiveVanLimit = def.baseVanLimit + Math.max(0, Math.round(Number(cfg.extra_van_seats || 0) || 0));

  const activeStudents = Math.max(0, Math.round(Number(params.activeStudents || 0) || 0));
  const totalStudentRows = Math.max(activeStudents, Math.round(Number(params.totalStudentRows ?? activeStudents) || 0));
  const inactiveExcludedCount = Math.max(
    0,
    Math.round(Number(params.inactiveExcludedCount ?? totalStudentRows - activeStudents) || 0)
  );

  const pct =
    effectiveStudentLimit > 0 ? Math.round((activeStudents / effectiveStudentLimit) * 100) : 0;
  const usageStatus: StudentUsageStatus =
    activeStudents > effectiveStudentLimit
      ? 'over_limit'
      : pct >= 85
        ? 'near_limit'
        : 'normal';

  const todayStr = (params.todayIso || new Date().toISOString()).slice(0, 10);
  const billingCycle: BillingCycle =
    cfg.billing_cycle === 'monthly' || cfg.billing_cycle === 'yearly' || cfg.billing_cycle === 'one_time_mar_2027'
      ? cfg.billing_cycle
      : todayStr <= FOUNDING_OFFER_END_DATE
        ? 'one_time_mar_2027'
        : 'yearly';

  const isFoundingOffer = billingCycle === 'one_time_mar_2027' || todayStr <= FOUNDING_OFFER_END_DATE;

  const basePriceInr =
    cfg.custom_amount_inr !== null &&
    cfg.custom_amount_inr !== undefined &&
    Number.isFinite(Number(cfg.custom_amount_inr)) &&
    Number(cfg.custom_amount_inr) >= 0
      ? Math.round(Number(cfg.custom_amount_inr))
      : billingCycle === 'one_time_mar_2027'
        ? def.foundingOfferPriceInr
        : billingCycle === 'monthly'
          ? def.regularMonthlyApproxInr
          : def.regularYearlyPriceInr;

  const strikeThroughPriceInr =
    billingCycle === 'one_time_mar_2027' ? def.regularYearlyPriceInr : 0;

  const perStudentRateInr =
    cfg.per_student_rate_inr !== undefined && Number.isFinite(Number(cfg.per_student_rate_inr))
      ? Math.max(0, Number(cfg.per_student_rate_inr))
      : def.defaultPerStudentAddonRateInr;

  const addonPriceInr = Math.round(extraSeats * perStudentRateInr);
  const subTotal = basePriceInr + addonPriceInr;

  const pctDiscount = Math.min(100, Math.max(0, Number(cfg.discount_percent || 0) || 0));
  const flatDiscount = Math.max(0, Math.round(Number(cfg.flat_discount_inr || 0) || 0));
  const discountInr = Math.min(subTotal, Math.round((subTotal * pctDiscount) / 100) + flatDiscount);
  const effectivePriceInr = Math.max(0, subTotal - discountInr);

  return {
    planCode,
    baseStudentLimit: customOverride !== null ? customOverride : def.baseStudentLimit,
    extraStudentSeats: extraSeats,
    customLimitOverride: customOverride,
    effectiveStudentLimit,
    effectiveStaffLimit,
    effectiveVanLimit,
    activeStudents,
    totalStudentRows,
    inactiveExcludedCount,
    studentUsagePct: pct,
    usageStatus,
    canAddStudent: activeStudents < effectiveStudentLimit,
    seatsRemaining: Math.max(0, effectiveStudentLimit - activeStudents),
    isFoundingOffer,
    basePriceInr,
    strikeThroughPriceInr,
    addonPriceInr,
    discountInr,
    effectivePriceInr,
    perStudentRateInr,
    offerLabel: String(cfg.offer_label || (isFoundingOffer ? 'Founding Offer' : '')).trim(),
    billingCycle,
    graceDays: Math.max(0, Math.min(30, Math.round(Number(cfg.grace_days ?? 3) || 0))),
    postExpiryMode: cfg.post_expiry_mode === 'locked' ? 'locked' : 'read_only',
    notes: String(cfg.notes || '').trim(),
  };
}
