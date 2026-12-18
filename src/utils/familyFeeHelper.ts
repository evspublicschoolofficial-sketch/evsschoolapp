import { FeeCollectionRecord, Student } from '../types';
import {
  computeStudentFeeMetrics,
  normalizeStudentId,
  StudentFeeMetrics,
} from './feeCalculation';
import { getParentGreeting, getSchoolConfig } from '../config/schoolConfig';

export interface FamilyMemberFeeSummary {
  student: Student;
  metrics: StudentFeeMetrics;
  dueAmount: number;
  advanceAmount: number;
  startMonth: string;
  currentMonth: string;
  elapsedMonths: number;
}

export interface FamilyFeeSummary {
  mobileKey: string;
  displayMobile: string;
  fatherName: string;
  currentMonth: string;
  members: FamilyMemberFeeSummary[];
  totalBilled: number;
  totalAdmissionFee: number;
  totalTuitionBilled: number;
  totalOtherBilled: number;
  totalPaid: number;
  totalDiscount: number;
  totalDue: number;
  totalAdvance: number;
  netBalance: number;
  totalMonthlyTuition: number;
  totalMonthlyDiscount: number;
  totalNetMonthlyTuition: number;
}

/**
 * Normalizes a phone/mobile string to its last 10 digits for reliable family grouping
 */
export const normalizeMobile10 = (mobile?: string | null): string => {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

const getStudentMobileValue = (s?: Student | null): string => {
  if (!s) return '';
  return String(s.Parent_Mobile || (s as any).Mobile_Number || (s as any).Mobile || '').trim();
};

/**
 * Finds all students sharing the given mobile number (full 10-digit or >=4-digit suffix)
 */
export const findFamilyStudentsByMobile = (students: Student[], mobileQuery: string): Student[] => {
  const digits = String(mobileQuery || '').replace(/\D/g, '');
  if (digits.length < 4) return [];
  const normQuery = digits.length >= 10 ? digits.slice(-10) : digits;

  return students.filter((s) => {
    const rawMob = normalizeMobile10(getStudentMobileValue(s));
    if (!rawMob) return false;
    if (normQuery.length >= 10) {
      return rawMob === normQuery;
    }
    return rawMob.includes(normQuery) || rawMob.endsWith(normQuery);
  });
};

/**
 * Returns all students belonging to the same family mobile as the target student
 */
export const findSiblingsForStudent = (
  students: Student[],
  target: Student | null | undefined
): Student[] => {
  if (!target) return [];
  const targetMob = normalizeMobile10(getStudentMobileValue(target));
  if (!targetMob || targetMob.length < 6) return [target];
  const matched = students.filter(
    (s) => normalizeMobile10(getStudentMobileValue(s)) === targetMob
  );
  return matched.length > 0 ? matched : [target];
};

/**
 * Computes combined fee summary across a list of family children
 * using the exact same single-student current-month calculation (computeStudentFeeMetrics).
 */
export const computeFamilyFeeSummary = (
  familyStudents: Student[],
  feeRecords: FeeCollectionRecord[]
): FamilyFeeSummary => {
  // Deduplicate by Student_ID while preserving order
  const seen = new Set<string>();
  const uniqueStudents: Student[] = [];
  familyStudents.forEach((s) => {
    const key = normalizeStudentId(s.Student_ID);
    if (key && !seen.has(key)) {
      seen.add(key);
      uniqueStudents.push(s);
    }
  });

  const members: FamilyMemberFeeSummary[] = uniqueStudents.map((student) => {
    const metrics = computeStudentFeeMetrics(student, feeRecords);
    return {
      student,
      metrics,
      dueAmount: metrics.dueBalance > 0 ? metrics.dueBalance : 0,
      advanceAmount: metrics.isAdvance ? metrics.advanceAmount : 0,
      startMonth: metrics.startMonth || String(student.Session_Start_Month || 'April'),
      currentMonth: metrics.currentMonth || new Date().toLocaleString('en-US', { month: 'long' }),
      elapsedMonths: metrics.elapsedMonths ?? 1,
    };
  });

  const first = uniqueStudents[0];
  const rawMobile = getStudentMobileValue(first);
  const mobileKey = normalizeMobile10(rawMobile) || `no-mobile-${normalizeStudentId(first?.Student_ID)}`;
  const fatherName =
    uniqueStudents.map((s) => String(s.Father_Name || '').trim()).find(Boolean) || 'अभिभावक (Parent)';
  const currentMonth =
    members[0]?.currentMonth || new Date().toLocaleString('en-US', { month: 'long' });

  let totalBilled = 0;
  let totalAdmissionFee = 0;
  let totalTuitionBilled = 0;
  let totalOtherBilled = 0;
  let totalPaid = 0;
  let totalDiscount = 0;
  let totalDue = 0;
  let totalAdvance = 0;
  let totalMonthlyTuition = 0;
  let totalMonthlyDiscount = 0;
  let totalNetMonthlyTuition = 0;

  members.forEach((m) => {
    totalBilled += m.metrics.totalSessionFee || 0;
    totalAdmissionFee += m.metrics.admissionFee || 0;
    totalTuitionBilled += m.metrics.tuitionBilled || 0;
    totalOtherBilled += m.metrics.otherBilledFees || 0;
    totalPaid += m.metrics.totalPaid || 0;
    totalDiscount += m.metrics.totalDiscount || 0;
    const grossMo = m.metrics.monthlyTuition || 0;
    const discMo = Math.min(grossMo, m.metrics.monthlyDiscount || 0);
    const netMo = m.metrics.netMonthlyTuition ?? Math.max(0, grossMo - discMo);
    totalMonthlyTuition += grossMo;
    totalMonthlyDiscount += discMo;
    totalNetMonthlyTuition += netMo;
    if (m.metrics.dueBalance > 0) {
      totalDue += m.metrics.dueBalance;
    } else if (m.metrics.dueBalance < 0) {
      totalAdvance += Math.abs(m.metrics.dueBalance);
    }
  });

  return {
    mobileKey,
    displayMobile: mobileKey.length === 10 && /^\d+$/.test(mobileKey) ? mobileKey : rawMobile || 'N/A',
    fatherName,
    currentMonth,
    members,
    totalBilled,
    totalAdmissionFee,
    totalTuitionBilled,
    totalOtherBilled,
    totalPaid,
    totalDiscount,
    totalDue,
    totalAdvance,
    netBalance: totalDue - totalAdvance,
    totalMonthlyTuition,
    totalMonthlyDiscount,
    totalNetMonthlyTuition,
  };
};

/**
 * Groups all students into Family groups keyed by 10-digit Parent Mobile
 * (Students without valid mobile are kept as single-member families keyed by ID)
 */
export const buildFamilyGroups = (
  students: Student[],
  feeRecords: FeeCollectionRecord[],
  query?: string
): FamilyFeeSummary[] => {
  const map = new Map<string, Student[]>();

  students.forEach((st) => {
    const mob = normalizeMobile10(getStudentMobileValue(st));
    const key = mob.length >= 6 ? mob : `single::${normalizeStudentId(st.Student_ID)}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(st);
  });

  const allFamilies: FamilyFeeSummary[] = [];
  map.forEach((groupStudents) => {
    if (groupStudents.length > 0) {
      allFamilies.push(computeFamilyFeeSummary(groupStudents, feeRecords));
    }
  });

  // Sort: Multi-child families first, then by highest pending due descending
  allFamilies.sort((a, b) => {
    if (b.members.length !== a.members.length) {
      return b.members.length - a.members.length;
    }
    return b.totalDue - a.totalDue;
  });

  const q = String(query || '').trim().toLowerCase();
  if (!q) return allFamilies;

  const qDigits = q.replace(/\D/g, '');
  return allFamilies.filter((fam) => {
    if (qDigits.length >= 3 && fam.mobileKey.includes(qDigits)) return true;
    if (fam.fatherName.toLowerCase().includes(q)) return true;
    if (fam.displayMobile.toLowerCase().includes(q)) return true;
    return fam.members.some(
      (m) =>
        String(m.student.Student_Name || '').toLowerCase().includes(q) ||
        String(m.student.Student_ID || '').toLowerCase().includes(q) ||
        String(m.student.Roll_Number || '').toLowerCase().includes(q) ||
        String(m.student.Admission_Number || '').toLowerCase().includes(q)
    );
  });
};

/**
 * Fairly allocates a lump-sum payment across family children in order of pending due.
 * If excess remains after settling all children's dues, adds remaining to first child as advance.
 */
export const distributeLumpSumAcrossFamily = (
  members: FamilyMemberFeeSummary[],
  lumpSumAmount: number
): Record<string, number> => {
  const allocation: Record<string, number> = {};
  let remaining = Math.max(0, Math.round(Number(lumpSumAmount) || 0));

  members.forEach((m) => {
    const sId = m.student.Student_ID;
    const due = Math.max(0, m.dueAmount || 0);
    if (remaining <= 0 || due <= 0) {
      allocation[sId] = 0;
      return;
    }
    const payForChild = Math.min(due, remaining);
    allocation[sId] = payForChild;
    remaining -= payForChild;
  });

  // If money still remains after clearing all dues, put into the first child as advance
  if (remaining > 0 && members.length > 0) {
    const firstId = members[0].student.Student_ID;
    allocation[firstId] = (allocation[firstId] || 0) + remaining;
  }

  return allocation;
};

/**
 * Builds one combined WhatsApp due reminder covering all children of a family
 */
export const buildFamilyWhatsappDueReminder = (
  family: FamilyFeeSummary,
  _getClassName?: (c?: string | null) => string
): string => {
  const childLines = family.members
    .map((m, idx) => {
      const idText = m.student.Student_ID ? ` (ID: ${m.student.Student_ID})` : '';
      const dueStr =
        m.dueAmount > 0
          ? `Pending ₹${m.dueAmount.toLocaleString('en-IN')}`
          : m.advanceAmount > 0
          ? `Advance -₹${m.advanceAmount.toLocaleString('en-IN')}`
          : `Cleared ✓`;
      return `${idx + 1}. *${m.student.Student_Name}*${idText} — Total: ₹${m.metrics.totalSessionFee.toLocaleString('en-IN')} | Paid: ₹${m.metrics.totalPaid.toLocaleString('en-IN')} | *${dueStr}*`;
    })
    .join('\n');

  const cfg = getSchoolConfig();
  return (
    `*${cfg.schoolName} — Family Fee Statement*\n` +
    `_(${family.members.length} ${family.members.length === 1 ? 'Child' : 'Children'} • Up to ${family.currentMonth})_\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `*${getParentGreeting()},*\n\n` +
    `Please find below the updated school fee summary for your family:\n\n` +
    `👨‍👧‍👦 *Parent / Guardian:* ${family.fatherName}\n` +
    `📱 *Mobile:* ${family.displayMobile}\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `${childLines}\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `💵 *Total Fee (${family.currentMonth}):* ₹${family.totalBilled.toLocaleString('en-IN')}\n` +
    (family.totalDiscount > 0 ? `🎁 *Total Concession:* ₹${family.totalDiscount.toLocaleString('en-IN')}\n` : '') +
    `✅ *Total Paid So Far:* ₹${family.totalPaid.toLocaleString('en-IN')}\n` +
    `⚠️ *Net Pending Due:* *₹${family.totalDue.toLocaleString('en-IN')}*\n\n` +
    `Kindly clear the pending dues at the School Office or via *Parent Portal → School Fees (UPI QR)* at your earliest convenience.\n` +
    `_(कृपया यदि आपने शुल्क जमा कर दिया है, तो इस संदेश को अनदेखा करें।)_\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_Warm Regards,_\n` +
    `*Accounts Department — ${cfg.schoolDisplayName}*`
  );
};

/**
 * Builds one combined WhatsApp receipt after multi-child fee payment
 */
export const buildFamilyWhatsappPaymentReceipt = (params: {
  family: FamilyFeeSummary;
  date: string;
  paymentMode: string;
  receivedBy: string;
  paidItems: Array<{
    student: Student;
    feeType: string;
    month: string;
    receiptNumber: string;
    amountPaid: number;
    discount: number;
    remainingBalance: number;
  }>;
  getClassName?: (c?: string | null) => string;
}): string => {
  const totalPaidNow = params.paidItems.reduce((s, it) => s + it.amountPaid, 0);
  const totalDiscNow = params.paidItems.reduce((s, it) => s + it.discount, 0);
  const lines = params.paidItems
    .map((it, idx) => {
      const idText = it.student.Student_ID ? ` (ID: ${it.student.Student_ID})` : '';
      return (
        `${idx + 1}. *${it.student.Student_Name}*${idText}\n` +
        `   Receipt: #${it.receiptNumber} | Paid: *₹${it.amountPaid.toLocaleString('en-IN')}*` +
        (it.discount > 0 ? ` | Discount: ₹${it.discount.toLocaleString('en-IN')}` : '') +
        ` | Balance Due: ₹${Math.max(0, it.remainingBalance).toLocaleString('en-IN')}`
      );
    })
    .join('\n');

  const cfg = getSchoolConfig();
  return (
    `*${cfg.schoolName} — Official Combined Fee Receipt*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `*${getParentGreeting()},*\n\n` +
    `Thank you for your fee payment. Please find your official receipt details below:\n\n` +
    `📅 *Date:* ${params.date}\n` +
    `👨‍👧‍👦 *Parent / Guardian:* ${params.family.fatherName} (${params.family.displayMobile})\n` +
    `💳 *Payment Mode:* ${params.paymentMode}\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `${lines}\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `✅ *Total Paid Today:* *₹${totalPaidNow.toLocaleString('en-IN')}*\n` +
    (totalDiscNow > 0 ? `🎁 *Total Concession:* ₹${totalDiscNow.toLocaleString('en-IN')}\n` : '') +
    `✍️ *Received By:* ${params.receivedBy}\n\n` +
    `_(शुल्क भुगतान के लिए धन्यवाद। कृपया यह रसीद सुरक्षित रखें।)_\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_Warm Regards,_\n` +
    `*Accounts Department — ${cfg.schoolDisplayName}*`
  );
};
