import React, { useState, useMemo, useEffect } from 'react';
import { getLocalDateYMD } from '../utils/localTime';
import { StudentRecordForScan } from './StudentQRScannerModal';
import {
  computeStudentFeeMetrics,
  getStudentHeadPaymentStatus,
  isAdmissionFeeRecord,
  isBooksFeeRecord,
  isExamFeeRecord,
  isTuitionFeeRecord,
  reconcileFeeRecords,
} from '../utils/feeCalculation';
import {
  computeFamilyFeeSummary,
  FamilyFeeSummary,
  findSiblingsForStudent,
} from '../utils/familyFeeHelper';
import {
  FREE_STUDENTS_UPDATED_EVENT,
  getStandardFeeAmount,
  getStudentMonthlyDiscount,
  isFreeStudent,
  tagStudentMonthlyDiscount,
  tagStudentWaiver,
  simulateMultiMonthPaymentDistribution,
  ACADEMIC_SESSION_MONTHS,
} from '../utils/feeMaster';
import { FeeCollectionRecord } from '../types';
export type { FeeCollectionRecord };

interface AddFeeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onFeeAdded: (record: FeeCollectionRecord, sendWhatsApp: boolean) => Promise<void> | void;
  students: StudentRecordForScan[];
  feeRecords?: FeeCollectionRecord[];
  managerName?: string;
  classMap?: Record<string, string>;
  getClassName?: (c: string | undefined | null) => string;
  feeBalances?: Record<string, number>;
  onTriggerQRScan?: () => void;
  initialSelectedStudentId?: string;
  onOpenFamilyFeeModal?: (family: FamilyFeeSummary) => void;
}

export const MONTHS_LIST = [
  'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December', 'January', 'February', 'March',
  'Quarter 1 (Apr-Jun)', 'Quarter 2 (Jul-Sep)', 'Quarter 3 (Oct-Dec)', 'Quarter 4 (Jan-Mar)', 'Full Academic Session'
];

export const FEE_TYPES = [
  'Monthly Tuition Fee (मासिक शिक्षण शुल्क)',
  'Advance Fee Deposit (अग्रिम शुल्क जमा)',
  'Admission Fee (प्रवेश शुल्क)',
  'Examination Fee (परीक्षा शुल्क)',
  'Annual Charges (वार्षिक शुल्क)',
  'Transportation / Bus Fee (वाहन शुल्क)',
  'Books & Stationery (पुस्तकालय / पुस्तकें)',
  'School Uniform Fee (यूनिफॉर्म)',
  'Late Fee / Fine (विलंब शुल्क)',
  'Miscellaneous / Other (अन्य)',
];

/**
 * Returns dynamic period options and default period tailored to each specific fee type.
 * For example, Admission Fee defaults to Session/One-Time, Books to Book Set/Session, etc.
 */
export const getPeriodsForFeeType = (selectedFeeType: string): { defaultPeriod: string; options: string[] } => {
  const norm = selectedFeeType.toLowerCase();
  if (norm.includes('admission') || norm.includes('प्रवेश')) {
    return {
      defaultPeriod: 'सत्र 2026-27 (प्रवेश शुल्क / Annual)',
      options: [
        'सत्र 2026-27 (प्रवेश शुल्क / Annual)',
        'एकमुश्त (One-Time Admission)',
        'April (प्रवेश)', 'May (प्रवेश)', 'June (प्रवेश)', 'July (प्रवेश)',
        'August (प्रवेश)', 'September (प्रवेश)', 'October (प्रवेश)',
        'November (प्रवेश)', 'December (प्रवेश)', 'January (प्रवेश)',
        'February (प्रवेश)', 'March (प्रवेश)'
      ],
    };
  }
  if (norm.includes('book') || norm.includes('पुस्तक') || norm.includes('stationary')) {
    return {
      defaultPeriod: 'सत्र 2026-27 (पुस्तक सेट / Books Set)',
      options: [
        'सत्र 2026-27 (पुस्तक सेट / Books Set)',
        'एकमुश्त (One-Time)',
        'April (पुस्तकें)', 'May (पुस्तकें)', 'June (पुस्तकें)', 'July (पुस्तकें)',
        'August (पुस्तकें)', 'September (पुस्तकें)', 'October (पुस्तकें)',
        'November (पुस्तकें)', 'December (पुस्तकें)', 'January (पुस्तकें)',
        'February (पुस्तकें)', 'March (पुस्तकें)'
      ],
    };
  }
  if (norm.includes('exam') || norm.includes('परीक्षा')) {
    return {
      defaultPeriod: '1st Term Exam (प्रथम टर्म / तिमाही - 1×)',
      options: [
        '1st Term Exam (प्रथम टर्म / तिमाही - 1×)',
        '2nd Term Exam (द्वितीय टर्म / छमाही - 1×)',
        '3rd / Annual Exam (वार्षिक परीक्षा - 1×)',
        '2 Terms Exam: 1st + 2nd Term (दो टर्म एक साथ - 2×)',
        '2 Terms Exam: 2nd + 3rd Term (दो टर्म एक साथ - 2×)',
        '2 Terms Exam: 1st + 3rd Term (दो टर्म एक साथ - 2×)',
        'Full Year Exam (तीनों टर्म एक साथ / 3× All 3 Terms)',
        'Remaining Terms Exam (बचे हुए टर्म एक साथ)',
        'Half-Yearly Exam (छमाही परीक्षा)',
        'Annual Exam (वार्षिक परीक्षा)',
      ],
    };
  }
  if (norm.includes('uniform') || norm.includes('यूनिफॉर्म')) {
    return {
      defaultPeriod: 'सत्र 2026-27 (यूनिफॉर्म सेट)',
      options: [
        'सत्र 2026-27 (यूनिफॉर्म सेट)',
        'Winter Uniform (सर्दियों की वर्दी)',
        'Summer Uniform (गर्मियों की वर्दी)',
        'एकमुश्त (One-Time)'
      ],
    };
  }
  if (norm.includes('annual') || norm.includes('वार्षिक')) {
    return {
      defaultPeriod: 'Full Academic Session (वार्षिक शुल्क)',
      options: [
        'Full Academic Session (वार्षिक शुल्क)',
        'सत्र 2026-27',
        'Term 1',
        'Term 2'
      ],
    };
  }
  if (norm.includes('advance') || norm.includes('अग्रिम')) {
    return {
      defaultPeriod: 'Advance Fee Deposit (अग्रिम जमा)',
      options: [
        'Advance Fee Deposit (अग्रिम जमा)',
        ...MONTHS_LIST
      ],
    };
  }
  return {
    defaultPeriod: 'April',
    options: MONTHS_LIST,
  };
};

export const AddFeeModal: React.FC<AddFeeModalProps> = ({
  isOpen,
  onClose,
  onFeeAdded,
  students,
  feeRecords = [],
  managerName = 'Principal / Manager',
  getClassName = (c) => c || 'N/A',
  feeBalances = {},
  onTriggerQRScan,
  initialSelectedStudentId,
  onOpenFamilyFeeModal,
}) => {
  // Form State
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [selectedStudent, setSelectedStudent] = useState<StudentRecordForScan | null>(null);
  const [showStudentDropdown, setShowStudentDropdown] = useState<boolean>(false);
  const [waiverVersion, setWaiverVersion] = useState<number>(0);

  const [receiptNumber, setReceiptNumber] = useState<string>('');
  const [date, setDate] = useState<string>('');
  const [isAdvanceMode, setIsAdvanceMode] = useState<boolean>(false);
  const [isMultiMonthMode, setIsMultiMonthMode] = useState<boolean>(false);
  const [feeType, setFeeType] = useState<string>('Monthly Tuition Fee (मासिक शिक्षण शुल्क)');
  const [month, setMonth] = useState<string>('');
  
  // Financial inputs
  const [totalAmount, setTotalAmount] = useState<string>('600');
  const [discountAmount, setDiscountAmount] = useState<string>('0');
  const [amountPaid, setAmountPaid] = useState<string>('600');
  const [userManuallyEditedPaid, setUserManuallyEditedPaid] = useState<boolean>(false);

  const [paymentMode, setPaymentMode] = useState<string>('Cash');
  const [receivedBy, setReceivedBy] = useState<string>(managerName);
  const [remarks, setRemarks] = useState<string>('');
  const [sendWhatsAppImmediate, setSendWhatsAppImmediate] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showMonthlyDiscountEditor, setShowMonthlyDiscountEditor] = useState<boolean>(false);
  const [customMonthlyDiscInput, setCustomMonthlyDiscInput] = useState<string>('50');
  const [overridePaidLock, setOverridePaidLock] = useState<boolean>(false);

  useEffect(() => {
    const handler = () => setWaiverVersion((v) => v + 1);
    window.addEventListener(FREE_STUDENTS_UPDATED_EVENT, handler);
    return () => window.removeEventListener(FREE_STUDENTS_UPDATED_EVENT, handler);
  }, []);

  // 100% Free Student / Fee Waiver Check
  const freeStudentInfo = useMemo(() => {
    return isFreeStudent(selectedStudent as any);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStudent, waiverVersion]);

  // Permanent Per-Student Monthly Tuition Discount (₹50 / ₹100 / Custom)
  const monthlyDiscountInfo = useMemo(() => {
    return getStudentMonthlyDiscount(selectedStudent as any);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStudent, waiverVersion]);

  // Head-wise Paid/Locked Status (Admission, Books, Exam 1x / 3x)
  const headStatus = useMemo(() => {
    if (!selectedStudent) return null;
    return getStudentHeadPaymentStatus(selectedStudent as any, feeRecords);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStudent, feeRecords, waiverVersion]);

  // Compute selected student's fee metrics
  const studentMetrics = useMemo(() => {
    if (!selectedStudent) return null;
    return computeStudentFeeMetrics(selectedStudent as any, feeRecords);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStudent, feeRecords, waiverVersion]);

  // Siblings & Family Total Due (same Parent_Mobile)
  const selectedFamilySummary = useMemo(() => {
    if (!selectedStudent) return null;
    const sibs = findSiblingsForStudent(students as any, selectedStudent as any);
    if (sibs.length <= 1) return null;
    return computeFamilyFeeSummary(sibs, feeRecords);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStudent, students, feeRecords, waiverVersion]);

  // Current balance of selected student from computed metrics, feeBalances, or student record
  const currentPendingBalance = useMemo(() => {
    if (studentMetrics) return studentMetrics.dueBalance;
    if (!selectedStudent) return 0;
    const sId = String(selectedStudent.Student_ID || '').trim().toLowerCase();
    if (sId && feeBalances[sId] !== undefined) {
      return feeBalances[sId];
    }
    if (selectedStudent.Balance_Amount !== undefined && selectedStudent.Balance_Amount !== null) {
      const num = Number(selectedStudent.Balance_Amount);
      return isNaN(num) ? 0 : num;
    }
    return 0;
  }, [selectedStudent, studentMetrics, feeBalances]);

  // Fee Head Checks
  const isTuitionMode = useMemo(() => isTuitionFeeRecord(feeType), [feeType]);
  const isAdmissionMode = useMemo(() => isAdmissionFeeRecord(feeType), [feeType]);
  const isBooksMode = useMemo(() => isBooksFeeRecord(feeType), [feeType]);
  const isExamMode = useMemo(() => isExamFeeRecord(feeType), [feeType]);

  // Exam Term Detection for Option A (1x Term, 2x Two Terms, vs 3x Full Year)
  const examSelectionMeta = useMemo(() => {
    if (!isExamMode) return null;
    const mLow = String(month || '').toLowerCase();
    const isFullYear = /(3x|3×|all\s*3|three\s*term|तीनों\s*टर्म|full\s*year|full\s*session|पूरे\s*साल|remaining\s*terms|बचे\s*हुए)/i.test(mLow);
    const isTwoTerms = !isFullYear && /(2x|2×|2\s*terms?|two\s*terms?|दो\s*टर्म|1st\s*[+&]\s*2nd|2nd\s*[+&]\s*3rd|1st\s*[+&]\s*3rd)/i.test(mLow);
    const isTerm1 = !isFullYear && /(1st\s*term|1st\s*[+&]|term\s*1|quarter\s*1|प्रथम|तिमाही)/i.test(mLow);
    const isTerm2 = !isFullYear && /(2nd\s*term|2nd\s*[+&]|[+&]\s*2nd|term\s*2|half[\s-]*yearly|quarter\s*2|द्वितीय|अर्धवार्षिक|छमाही)/i.test(mLow);
    const isTerm3 = !isFullYear && /(3rd\s*term|[+&]\s*3rd|term\s*3|annual|तृतीय|वार्षिक)/i.test(mLow);
    return { isFullYear, isTwoTerms, isTerm1, isTerm2, isTerm3 };
  }, [isExamMode, month]);

  // Duplicate Payment Lock check (Admission, Books, Exam 1x / 2x / 3x Full Year)
  const duplicateLockInfo = useMemo(() => {
    if (!selectedStudent || !headStatus || isAdvanceMode || isMultiMonthMode) return null;

    if (isAdmissionMode && headStatus.admission.isPaid) {
      return {
        headLabel: 'प्रवेश शुल्क (Admission Fee)',
        message: `इस छात्र की प्रवेश शुल्क (₹${headStatus.admission.settled.toLocaleString('en-IN')}) पहले से जमा हो चुकी है। दोबारा प्रवेश शुल्क जमा करना लॉक है।`,
      };
    }
    if (isBooksMode && headStatus.books.isPaid) {
      return {
        headLabel: 'पुस्तकें व स्टेशनरी (Books Fee)',
        message: `इस छात्र की पुस्तकों की फीस (₹${headStatus.books.settled.toLocaleString('en-IN')}) पहले से जमा हो चुकी है। दोबारा जमा करना लॉक है।`,
      };
    }
    if (isExamMode) {
      if (headStatus.exam.isFullYearPaid) {
        return {
          headLabel: 'परीक्षा शुल्क (तीनों टर्म / 3×)',
          message: `इस छात्र की पूरे साल (सभी 3 टर्म) की परीक्षा शुल्क (₹${headStatus.exam.settled.toLocaleString('en-IN')}) पहले से जमा है — इस सत्र के लिए लॉक।`,
        };
      }
      if (examSelectionMeta?.isTwoTerms) {
        const { isTerm1, isTerm2, isTerm3 } = examSelectionMeta;
        const paidChosen: string[] = [];
        const unpaidChosen: string[] = [];
        if (isTerm1) (headStatus.exam.term1Paid ? paidChosen : unpaidChosen).push('1st Term');
        if (isTerm2) (headStatus.exam.term2Paid ? paidChosen : unpaidChosen).push('2nd Term');
        if (isTerm3) (headStatus.exam.term3Paid ? paidChosen : unpaidChosen).push('3rd Term');

        if (paidChosen.length >= 2 || headStatus.exam.remainingTermsCount === 0) {
          return {
            headLabel: `${paidChosen.join(' + ')} (2×) परीक्षा शुल्क`,
            message: `इस छात्र की ${paidChosen.join(' व ')} की परीक्षा शुल्क पहले से जमा है। कृपया केवल बचा हुआ टर्म (1×) चुनें।`,
          };
        }
        if (paidChosen.length === 1 && unpaidChosen.length >= 1) {
          return {
            headLabel: `${paidChosen[0]} पहले से जमा है`,
            message: `इस 2-टर्म पैक में से ${paidChosen[0]} पहले से जमा हो चुकी है। कृपया केवल ${unpaidChosen.join(' / ')} (1×) चुनें।`,
          };
        }
      } else {
        if (examSelectionMeta?.isTerm1 && headStatus.exam.term1Paid) {
          return {
            headLabel: '1st Term परीक्षा शुल्क',
            message: 'इस छात्र की 1st Term की परीक्षा शुल्क पहले से जमा है। कृपया 2nd / 3rd Term चुनें।',
          };
        }
        if (examSelectionMeta?.isTerm2 && headStatus.exam.term2Paid) {
          return {
            headLabel: '2nd Term परीक्षा शुल्क',
            message: 'इस छात्र की 2nd Term की परीक्षा शुल्क पहले से जमा है। कृपया कोई शेष टर्म चुनें।',
          };
        }
        if (examSelectionMeta?.isTerm3 && headStatus.exam.term3Paid) {
          return {
            headLabel: '3rd / Annual Term परीक्षा शुल्क',
            message: 'इस छात्र की 3rd / Annual Term की परीक्षा शुल्क पहले से जमा है।',
          };
        }
      }
    }
    return null;
  }, [selectedStudent, headStatus, isAdvanceMode, isMultiMonthMode, isAdmissionMode, isBooksMode, isExamMode, examSelectionMeta]);

  // Partial payment notice for Admission or Books
  const partialHeadNotice = useMemo(() => {
    if (!selectedStudent || !headStatus || isAdvanceMode || isMultiMonthMode) return null;
    if (isAdmissionMode && headStatus.admission.isPartial) {
      return `प्रवेश शुल्क ₹${headStatus.admission.standardFee.toLocaleString('en-IN')} में से ₹${headStatus.admission.settled.toLocaleString('en-IN')} पहले जमा है — केवल शेष ₹${headStatus.admission.remaining.toLocaleString('en-IN')} लिया जा रहा है।`;
    }
    if (isBooksMode && headStatus.books.isPartial) {
      return `पुस्तक शुल्क ₹${headStatus.books.standardFee.toLocaleString('en-IN')} में से ₹${headStatus.books.settled.toLocaleString('en-IN')} पहले जमा है — केवल शेष ₹${headStatus.books.remaining.toLocaleString('en-IN')} लिया जा रहा है।`;
    }
    return null;
  }, [selectedStudent, headStatus, isAdvanceMode, isMultiMonthMode, isAdmissionMode, isBooksMode]);

  // Reset override lock whenever context switches
  useEffect(() => {
    setOverridePaidLock(false);
  }, [selectedStudent?.Student_ID, feeType, month, isOpen]);

  // Standard fee lookup for current student and fee type
  const detectedStandardFee = useMemo(() => {
    if (!selectedStudent) return 600;
    if (freeStudentInfo.isFree && isTuitionMode) return 0;
    if (isAdvanceMode) return 0;
    if (isAdmissionMode && headStatus?.admission.isPartial) {
      return headStatus.admission.remaining;
    }
    if (isBooksMode && headStatus?.books.isPartial) {
      return headStatus.books.remaining;
    }
    if (isExamMode && headStatus) {
      if (examSelectionMeta?.isFullYear) {
        return headStatus.exam.remainingFullYearAmount > 0
          ? headStatus.exam.remainingFullYearAmount
          : headStatus.exam.fullYearFee;
      }
      if (examSelectionMeta?.isTwoTerms) {
        return headStatus.exam.perTermFee * 2;
      }
      return headStatus.exam.perTermFee;
    }
    return getStandardFeeAmount(selectedStudent.Class, feeType, selectedStudent as any);
  }, [
    selectedStudent,
    feeType,
    freeStudentInfo.isFree,
    isTuitionMode,
    isAdvanceMode,
    isAdmissionMode,
    isBooksMode,
    isExamMode,
    headStatus,
    examSelectionMeta,
  ]);

  // Multi-Month Pending Queue (Reconciled 100% with studentMetrics.dueBalance so top & bottom dues never mismatch)
  const pendingDuesQueue = useMemo(() => {
    if (!selectedStudent) return [];
    const sId = String(selectedStudent.Student_ID || '').toLowerCase().trim();
    const rawRecords = feeRecords.filter(
      (r) => String(r.Student_ID || '').toLowerCase().trim() === sId
    );
    const stRecords = reconcileFeeRecords(rawRecords);

    const exactNetDue = studentMetrics
      ? Math.max(0, Math.round(studentMetrics.dueBalance))
      : Math.max(0, Math.round(currentPendingBalance));

    if (exactNetDue <= 0) return [];

    const monthlyDiscount = monthlyDiscountInfo.monthlyDiscount;
    const baseMonthlyRate = freeStudentInfo.isFree
      ? 0
      : (studentMetrics?.monthlyTuition ??
          (getStandardFeeAmount(selectedStudent.Class, 'Monthly Tuition Fee', selectedStudent as any) || 450));
    const effectiveMonthlyRate = freeStudentInfo.isFree
      ? 0
      : (studentMetrics?.netMonthlyTuition ?? Math.max(0, baseMonthlyRate - monthlyDiscount));

    // Academic session months (Only for months >= student's Session_Start_Month up to CURRENT MONTH)
    const startMonth = (selectedStudent as any).Session_Start_Month || 'April';
    const startIdx = ACADEMIC_SESSION_MONTHS.findIndex(
      (m) => m.toLowerCase() === String(startMonth).trim().toLowerCase()
    );
    const validStartIdx = startIdx >= 0 ? startIdx : 0;

    const now = new Date();
    const curCalMonth = now.getMonth();
    const curAcadIdx = curCalMonth >= 3 ? curCalMonth - 3 : curCalMonth + 9;
    const maxMonthIdx = Math.max(0, Math.min(curAcadIdx, ACADEMIC_SESSION_MONTHS.length - 1));
    const applicableMonths = ACADEMIC_SESSION_MONTHS.slice(validStartIdx, maxMonthIdx + 1);

    // Map tuition payments & discounts sequentially across matched months without double-counting multi-month strings
    const settledPerMonth: Record<string, number> = {};
    let unallocatedTuitionCredit = 0;

    stRecords.forEach((r) => {
      if (!isTuitionFeeRecord(r.Fee_Type)) return;

      const m = String(r.Month || '').trim().toLowerCase();
      const paid = Number(r.Amount_Paid) || 0;
      const discount = Number((r as any).Discount_Amount || (r as any).Discount || 0) || 0;
      let totalSettled = paid + discount;
      if (totalSettled <= 0) return;

      const matchedMonths = m
        ? applicableMonths.filter((sessionMonth) => m.includes(sessionMonth.toLowerCase()))
        : [];

      if (matchedMonths.length > 0 && effectiveMonthlyRate > 0) {
        for (const sm of matchedMonths) {
          if (totalSettled <= 0) break;
          const already = settledPerMonth[sm] || 0;
          const capacity = Math.max(0, effectiveMonthlyRate - already);
          const apply = Math.min(totalSettled, capacity);
          if (apply > 0) {
            settledPerMonth[sm] = already + apply;
            totalSettled -= apply;
          }
        }
      }
      if (totalSettled > 0) {
        unallocatedTuitionCredit += totalSettled;
      }
    });

    const queue: Array<{ periodName: string; headType: string; dueAmount: number }> = [];

    // 1. Admission fee due (taken directly from reconciled studentMetrics so 0/waived/partial matches top card)
    const remainingAdmission = Math.max(0, Math.round(studentMetrics?.admissionDue || 0));
    if (remainingAdmission > 0) {
      queue.push({
        periodName: 'प्रवेश शुल्क (Admission Fee)',
        headType: 'Admission Fee',
        dueAmount: remainingAdmission,
      });
    }

    // 2. Non-Tuition / One-Time Billed Dues (Books, Exam, Uniform, etc.) from reconciled studentMetrics
    (studentMetrics?.itemizedOtherFees || []).forEach((item) => {
      const rem = Math.max(0, Math.round(item.balance || 0));
      if (rem > 0) {
        queue.push({
          periodName: item.type,
          headType: item.type,
          dueAmount: rem,
        });
      }
    });

    // 3. Monthly Tuition Dues (April..Current Month), carrying over any unallocated/excess tuition credit FIFO
    if (!freeStudentInfo.isFree && effectiveMonthlyRate > 0) {
      applicableMonths.forEach((m) => {
        const alreadySettled = settledPerMonth[m] || 0;
        let remaining = Math.max(0, effectiveMonthlyRate - alreadySettled);
        if (remaining > 0 && unallocatedTuitionCredit > 0) {
          const used = Math.min(remaining, unallocatedTuitionCredit);
          remaining -= used;
          unallocatedTuitionCredit -= used;
        }
        if (remaining > 0) {
          queue.push({ periodName: m, headType: 'Monthly Tuition Fee', dueAmount: remaining });
        }
      });
    }

    // 4. Reconcile queue total strictly against exactNetDue (accounts for Advance deposits, profile discounts, or overpayments)
    let queueSum = queue.reduce((sum, item) => sum + item.dueAmount, 0);
    if (queueSum > exactNetDue) {
      let excessCredit = queueSum - exactNetDue;
      // First deduct excess credit from oldest Monthly Tuition items
      for (const item of queue) {
        if (excessCredit <= 0) break;
        if (item.headType === 'Monthly Tuition Fee' && item.dueAmount > 0) {
          const cut = Math.min(item.dueAmount, excessCredit);
          item.dueAmount -= cut;
          excessCredit -= cut;
        }
      }
      // If any excess credit still remains (e.g. large Advance deposit), deduct from remaining items
      for (const item of queue) {
        if (excessCredit <= 0) break;
        if (item.dueAmount > 0) {
          const cut = Math.min(item.dueAmount, excessCredit);
          item.dueAmount -= cut;
          excessCredit -= cut;
        }
      }
    } else if (queueSum < exactNetDue) {
      queue.push({
        periodName: 'अन्य पिछला बकाया (Previous Balance)',
        headType: 'Monthly Tuition Fee',
        dueAmount: exactNetDue - queueSum,
      });
    }

    return queue.filter((item) => item.dueAmount > 0);
  }, [
    selectedStudent,
    feeRecords,
    studentMetrics,
    currentPendingBalance,
    freeStudentInfo.isFree,
    monthlyDiscountInfo.monthlyDiscount,
  ]);

  // Total pending across all chronological dues (Guaranteed to equal Math.max(0, currentPendingBalance))
  const totalPendingQueueAmount = useMemo(() => {
    return pendingDuesQueue.reduce((acc, item) => acc + item.dueAmount, 0);
  }, [pendingDuesQueue]);

  // Net Payable Calculation: (Standard Amount - Discount)
  const numTotalAmount = isAdvanceMode ? 0 : (totalAmount.trim() === '' ? 0 : (parseFloat(totalAmount) || 0));
  const numDiscountAmount = isAdvanceMode ? 0 : (discountAmount.trim() === '' ? 0 : (parseFloat(discountAmount) || 0));
  const netPayable = Math.max(0, numTotalAmount - numDiscountAmount);

  // Paid amount calculation
  const numPaidAmount = amountPaid.trim() === '' ? 0 : (parseFloat(amountPaid) || 0);

  // Balance calculation: Net Payable - Amount Paid (negative for advance)
  const calculatedBalance = useMemo(() => {
    if (isAdvanceMode) {
      return -numPaidAmount;
    }
    if (freeStudentInfo.isFree && isTuitionMode) {
      return 0;
    }
    return netPayable - numPaidAmount;
  }, [isAdvanceMode, freeStudentInfo.isFree, isTuitionMode, netPayable, numPaidAmount]);

  // Multi-Month Auto-Distribution Simulation
  const multiMonthResult = useMemo(() => {
    if (!isMultiMonthMode || pendingDuesQueue.length === 0) return null;
    return simulateMultiMonthPaymentDistribution(pendingDuesQueue, numPaidAmount, numDiscountAmount);
  }, [isMultiMonthMode, pendingDuesQueue, numPaidAmount, numDiscountAmount]);

  // Auto-apply permanent monthly tuition discount in Regular Tuition mode (and reset to 0 on other heads)
  useEffect(() => {
    if (!isOpen || !selectedStudent) return;
    if (freeStudentInfo.isFree && isTuitionMode) {
      setDiscountAmount('0');
    } else if (isAdvanceMode || isMultiMonthMode || !isTuitionMode) {
      setDiscountAmount('0');
    } else {
      const clampedDisc = Math.min(detectedStandardFee, Math.max(0, monthlyDiscountInfo.monthlyDiscount));
      setDiscountAmount(String(clampedDisc));
    }
  }, [
    isOpen,
    selectedStudent?.Student_ID,
    isTuitionMode,
    isAdvanceMode,
    isMultiMonthMode,
    freeStudentInfo.isFree,
    monthlyDiscountInfo.monthlyDiscount,
    detectedStandardFee,
  ]);

  // Auto-fill standard fee when student or feeType changes
  useEffect(() => {
    if (selectedStudent) {
      if (freeStudentInfo.isFree && isTuitionMode) {
        setTotalAmount('0');
        setDiscountAmount('0');
        if (!userManuallyEditedPaid) setAmountPaid('0');
      } else if (isAdvanceMode) {
        setTotalAmount('0');
        setDiscountAmount('0');
        if (!userManuallyEditedPaid && (amountPaid === '0' || amountPaid === '600')) {
          setAmountPaid('700');
        }
      } else if (isMultiMonthMode) {
        // Multi-month always defaults strictly to the exact reconciled pending total
        const targetTotal = totalPendingQueueAmount;
        setTotalAmount(String(targetTotal));
        const net = Math.max(0, targetTotal - numDiscountAmount);
        if (!userManuallyEditedPaid) {
          setAmountPaid(String(net));
        }
      } else {
        setTotalAmount(String(detectedStandardFee));
        const net = Math.max(0, detectedStandardFee - numDiscountAmount);
        if (!userManuallyEditedPaid) {
          setAmountPaid(String(net));
        }
      }
    }
  }, [
    selectedStudent,
    feeType,
    freeStudentInfo.isFree,
    isTuitionMode,
    isAdvanceMode,
    isMultiMonthMode,
    detectedStandardFee,
    totalPendingQueueAmount,
    numDiscountAmount,
    userManuallyEditedPaid,
  ]);

  // Update Net Payable whenever totalAmount or discountAmount changes
  useEffect(() => {
    if (!userManuallyEditedPaid && !isAdvanceMode && !(freeStudentInfo.isFree && isTuitionMode)) {
      const net = Math.max(0, numTotalAmount - numDiscountAmount);
      setAmountPaid(String(net));
    }
  }, [numTotalAmount, numDiscountAmount, isAdvanceMode, freeStudentInfo.isFree, isTuitionMode, userManuallyEditedPaid]);

  // Filter students based on search input
  const filteredStudents = useMemo(() => {
    if (!studentSearch.trim()) return [];
    const term = studentSearch.toLowerCase().trim();
    return students.filter((s) => {
      const name = String(s.Student_Name || '').toLowerCase();
      const id = String(s.Student_ID || '').toLowerCase();
      const adm = String(s.Admission_Number || '').toLowerCase();
      const roll = String(s.Roll_Number || '').toLowerCase();
      const cls = String(s.Class || '').toLowerCase();
      const mobile = String(s.Parent_Mobile || '');
      return (
        name.includes(term) ||
        id.includes(term) ||
        adm.includes(term) ||
        roll.includes(term) ||
        cls.includes(term) ||
        mobile.includes(term)
      );
    }).slice(0, 8);
  }, [students, studentSearch]);

  // Initialize form when opened
  useEffect(() => {
    if (isOpen) {
      const today = getLocalDateYMD();
      setDate(today);
      const randomSuffix = Math.floor(10000 + Math.random() * 90000);
      setReceiptNumber(`REC-${new Date().getFullYear()}-${randomSuffix}`);

      const curMonthIdx = new Date().getMonth();
      const monthNames = [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'
      ];
      setMonth(monthNames[curMonthIdx] || 'September');
      setReceivedBy(managerName || 'Principal / Manager');
      setErrorMsg(null);
      setUserManuallyEditedPaid(false);
      setDiscountAmount('0');
      setIsMultiMonthMode(false);
      setIsAdvanceMode(false);
      setShowMonthlyDiscountEditor(false);
      setOverridePaidLock(false);

      if (initialSelectedStudentId) {
        const found = students.find(
          (s) => String(s.Student_ID || '').toLowerCase() === initialSelectedStudentId.toLowerCase()
        );
        if (found) {
          setSelectedStudent(found);
          setStudentSearch(`${found.Student_Name} (${found.Student_ID})`);
        }
      } else {
        setSelectedStudent(null);
        setStudentSearch('');
      }
    }
  }, [isOpen, initialSelectedStudentId, managerName]);

  // Toggle Fee Waiver for selected student
  const handleToggleWaiver = () => {
    if (!selectedStudent) return;
    const newStatus = !freeStudentInfo.isFree;
    tagStudentWaiver(
      selectedStudent.Student_ID,
      newStatus,
      newStatus ? 'Tuition Fee Waived (केवल ट्यूशन फीस माफ)' : ''
    );
    setWaiverVersion((v) => v + 1);
  };

  // Save permanent monthly discount for selected student (₹50 / ₹100 / Custom)
  const handleSavePermanentMonthlyDiscount = (amt: number) => {
    if (!selectedStudent) return;
    const cleanAmt = Math.max(0, Math.round(Number(amt) || 0));
    tagStudentMonthlyDiscount(
      selectedStudent.Student_ID,
      cleanAmt,
      cleanAmt > 0 ? `स्थायी मासिक छूट ₹${cleanAmt}/माह` : ''
    );
    setWaiverVersion((v) => v + 1);
    setShowMonthlyDiscountEditor(false);
    setUserManuallyEditedPaid(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!selectedStudent) {
      setErrorMsg('कृपया पहले छात्र का चयन करें (Please select a student).');
      return;
    }
    if (duplicateLockInfo && !overridePaidLock) {
      setErrorMsg(duplicateLockInfo.message);
      return;
    }
    if (!receiptNumber.trim()) {
      setErrorMsg('कृपया रसीद संख्या (Receipt Number) दर्ज करें।');
      return;
    }

    if (isNaN(numTotalAmount) || numTotalAmount < 0) {
      setErrorMsg('कुल देय राशि अमान्य है।');
      return;
    }
    if (isNaN(numPaidAmount) || numPaidAmount < 0) {
      setErrorMsg('कृपया वैध जमा राशि दर्ज करें।');
      return;
    }

    setIsSubmitting(true);
    try {
      const cleanFeeType = isMultiMonthMode
        ? 'Multi-Month Tuition (मल्टी-मंथ फीस)'
        : feeType.split('(')[0].trim();

      const finalPaymentMode = numPaidAmount === 0 ? 'Due' : (paymentMode === 'Due' ? 'Cash' : paymentMode);
      const baseRecNo = receiptNumber.trim();
      const studentIdStr = String(selectedStudent.Student_ID || '').trim();
      const recBy = receivedBy.trim();

      if (isMultiMonthMode && multiMonthResult) {
        const admAlloc = multiMonthResult.allocations.find(
          (a) => a.headType === 'Admission Fee' && (a.allocatedAmount > 0 || a.billedAmount - a.remainingDue > 0)
        );
        const otherNonTuitionAllocs = multiMonthResult.allocations.filter(
          (a) =>
            a.headType !== 'Admission Fee' &&
            a.headType !== 'Monthly Tuition Fee' &&
            (a.allocatedAmount > 0 || a.billedAmount - a.remainingDue > 0)
        );
        const tuitionAllocs = multiMonthResult.allocations.filter(
          (a) => a.headType === 'Monthly Tuition Fee'
        );

        const settledOtherAllocs = [
          ...(admAlloc ? [admAlloc] : []),
          ...otherNonTuitionAllocs,
        ];

        const recordsToSave: FeeCollectionRecord[] = [];

        settledOtherAllocs.forEach((alloc, idx) => {
          const isAdm = alloc.headType === 'Admission Fee';
          const settledAmt = Math.max(0, alloc.billedAmount - alloc.remainingDue);
          const paidAmt = Math.max(0, alloc.allocatedAmount);
          const discAmt = Math.max(0, settledAmt - paidAmt);
          const headClean = isAdm ? 'Admission Fee' : alloc.headType.split('(')[0].trim();
          const suffix = isAdm ? 'ADM' : `H${idx + 1}`;
          recordsToSave.push({
            Receipt_Number:
              settledOtherAllocs.length === 1 && tuitionAllocs.every((t) => t.allocatedAmount === 0) && multiMonthResult.advanceExcess === 0
                ? baseRecNo
                : `${baseRecNo}-${suffix}`,
            Student_ID: studentIdStr,
            Date: date,
            Fee_Type: headClean,
            Month: 'Session / One-Time',
            Total_Amount: alloc.billedAmount,
            Discount_Amount: discAmt,
            Net_Payable: Math.max(0, alloc.billedAmount - discAmt),
            Amount_Paid: paidAmt,
            Balance_Amount: alloc.remainingDue,
            Payment_Mode: finalPaymentMode,
            Received_By: recBy,
            Notes: `Lumpsum Auto-Split (${baseRecNo})${remarks ? ' • ' + remarks : ''}`,
          });
        });

        const tuitionPaidSum = tuitionAllocs.reduce((sum, a) => sum + a.allocatedAmount, 0) + multiMonthResult.advanceExcess;
        const tuitionSettledSum = tuitionAllocs.reduce(
          (sum, a) => sum + Math.max(0, a.billedAmount - a.remainingDue),
          0
        ) + multiMonthResult.advanceExcess;
        const tuitionDiscSum = Math.max(0, tuitionSettledSum - tuitionPaidSum);
        const tuitionBilledSum = tuitionAllocs.reduce((sum, a) => sum + a.billedAmount, 0);
        const tuitionFullMonths = tuitionAllocs.filter((a) => a.status === 'SETTLED').map((a) => a.periodName);
        const tuitionPartial = tuitionAllocs.find((a) => a.status === 'PARTIAL');

        if (tuitionPaidSum > 0 || tuitionDiscSum > 0 || recordsToSave.length === 0) {
          const tuitionMonthLabel =
            tuitionFullMonths.length > 0
              ? tuitionFullMonths.join(', ')
              : tuitionPartial?.periodName || (multiMonthResult.advanceExcess > 0 ? 'Advance Deposit' : month);
          const tuitionNet = Math.max(0, tuitionBilledSum - tuitionDiscSum);
          recordsToSave.push({
            Receipt_Number: baseRecNo,
            Student_ID: studentIdStr,
            Date: date,
            Fee_Type: cleanFeeType,
            Month: tuitionMonthLabel,
            Total_Amount: tuitionBilledSum,
            Discount_Amount: tuitionDiscSum,
            Net_Payable: tuitionNet,
            Amount_Paid: tuitionPaidSum,
            Balance_Amount: tuitionNet - tuitionPaidSum,
            Payment_Mode: finalPaymentMode,
            Received_By: recBy,
            Allocations_Summary: multiMonthResult.coveredMonthsSummary,
            Notes:
              multiMonthResult.partialMonthNote ||
              remarks ||
              (settledOtherAllocs.length > 0 ? `Lumpsum Tuition (Admission अलग सेव)` : undefined),
          });
        }

        for (let i = 0; i < recordsToSave.length; i++) {
          const isLast = i === recordsToSave.length - 1;
          await onFeeAdded(recordsToSave[i], isLast ? sendWhatsAppImmediate : false);
        }
        onClose();
        return;
      }

      const receiptMonth = month;

      const newRec: FeeCollectionRecord = {
        Receipt_Number: baseRecNo,
        Student_ID: studentIdStr,
        Date: date,
        Fee_Type: cleanFeeType,
        Month: receiptMonth,
        Total_Amount: numTotalAmount,
        Discount_Amount: numDiscountAmount > 0 ? numDiscountAmount : 0,
        Net_Payable: netPayable,
        Amount_Paid: numPaidAmount,
        Balance_Amount: calculatedBalance,
        Payment_Mode: finalPaymentMode,
        Received_By: recBy,
        Allocations_Summary: multiMonthResult ? multiMonthResult.coveredMonthsSummary : undefined,
        Notes: multiMonthResult?.partialMonthNote || remarks || (numPaidAmount === 0 ? `${cleanFeeType} Due (बकाया)` : (freeStudentInfo.isFree && isTuitionMode ? '100% Tuition Waived' : undefined)),
      };

      await onFeeAdded(newRec, sendWhatsAppImmediate);
      onClose();
    } catch (err: any) {
      console.error('Error saving fee:', err);
      setErrorMsg(err.message || 'फीस रिकॉर्ड सेव करने में त्रुटि हुई।');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-3 sm:p-4 backdrop-blur-xs animate-fadeIn overflow-y-auto">
      <div className="bg-white rounded-2xl max-w-xl w-full overflow-hidden shadow-2xl border border-slate-200 my-auto max-h-[95vh] flex flex-col">
        {/* Modal Header */}
        <div className="bg-[#0c2340] px-5 py-4 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-bold text-base shadow-sm">
              <i className="fa-solid fa-file-invoice-dollar"></i>
            </div>
            <div>
              <h3 className="text-base font-bold text-amber-300 leading-tight">
                नई स्कूल फीस जमा करें (Fee Collection)
              </h3>
              <p className="text-[11px] text-slate-300">
                डायनामिक ऑटो-फीस, डिस्काउंट/छूट, 100% माफी एवं मल्टी-मंथ ऑटो आवंटन
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-sm cursor-pointer transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Modal Body / Form */}
        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 flex-1 text-slate-800">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-rose-900 text-xs font-semibold flex items-center gap-2">
              <i className="fa-solid fa-circle-exclamation text-rose-600 text-sm"></i>
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Student Search / Selection */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between">
              <span>
                छात्र का चयन करें (Select Student) <span className="text-rose-500">*</span>
              </span>
              {onTriggerQRScan && (
                <button
                  type="button"
                  onClick={onTriggerQRScan}
                  className="inline-flex items-center gap-1.5 text-[11px] font-bold text-blue-900 hover:text-blue-950 bg-blue-50 px-2.5 py-1 rounded-md border border-blue-200 cursor-pointer shadow-2xs hover:bg-blue-100"
                >
                  <i className="fa-solid fa-qrcode text-amber-600"></i>
                  <span>QR स्कैन करें</span>
                </button>
              )}
            </label>

            <div className="relative">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-xs pointer-events-none">
                    <i className="fa-solid fa-magnifying-glass"></i>
                  </span>
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => {
                      setStudentSearch(e.target.value);
                      setShowStudentDropdown(true);
                    }}
                    onFocus={() => setShowStudentDropdown(true)}
                    placeholder="छात्र का नाम, ID (e.g. 57dd106d), या रोल नंबर खोजें..."
                    className="w-full pl-8 pr-3.5 py-2 rounded-lg border border-slate-300 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 text-xs sm:text-sm outline-none bg-white"
                  />
                  {studentSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setStudentSearch('');
                        setSelectedStudent(null);
                      }}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>

                {onTriggerQRScan && (
                  <button
                    type="button"
                    onClick={onTriggerQRScan}
                    className="px-3 py-2 rounded-lg bg-amber-400 hover:bg-amber-500 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer shrink-0"
                    title="Scan Student QR Code"
                  >
                    <i className="fa-solid fa-qrcode"></i>
                    <span className="hidden sm:inline">Scan QR</span>
                  </button>
                )}
              </div>

              {/* Dropdown search suggestions */}
              {showStudentDropdown && filteredStudents.length > 0 && (
                <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-30 max-h-48 overflow-y-auto divide-y divide-slate-100">
                  {filteredStudents.map((st) => (
                    <div
                      key={st.Student_ID}
                      onClick={() => {
                        setSelectedStudent(st);
                        setStudentSearch(`${st.Student_Name} (${st.Student_ID})`);
                        setShowStudentDropdown(false);
                      }}
                      className="p-2.5 hover:bg-amber-50 cursor-pointer flex items-center justify-between text-xs transition-colors"
                    >
                      <div>
                        <span className="font-bold text-slate-900">{st.Student_Name}</span>
                        <div className="text-[10px] text-slate-500">
                          कक्षा: {getClassName(st.Class)} • रोल: {st.Roll_Number || 'N/A'} • Adm: {st.Admission_Number}
                        </div>
                      </div>
                      <span className="font-mono text-[10px] bg-slate-100 px-2 py-0.5 rounded text-slate-600">
                        {st.Student_ID}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Selected Student Preview Badge */}
            {selectedStudent && (
              <div className="mt-2.5 p-3 rounded-xl bg-gradient-to-r from-blue-50/90 to-indigo-50/60 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-full bg-[#0c2340] text-amber-300 flex items-center justify-center font-bold text-sm shrink-0 shadow-xs">
                    {selectedStudent.Student_Name ? selectedStudent.Student_Name.charAt(0) : 'S'}
                  </div>
                  <div>
                    <div className="font-bold text-slate-900 text-sm flex items-center gap-2">
                      <span>{selectedStudent.Student_Name}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 bg-blue-100 text-blue-900 rounded font-normal">
                        {selectedStudent.Student_ID}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 flex items-center gap-2 mt-0.5">
                      <span>कक्षा: <strong>{getClassName(selectedStudent.Class)}</strong></span>
                      <span>•</span>
                      <span>मानक फीस: <strong>₹{detectedStandardFee}</strong></span>
                      <span>•</span>
                      <span>पिता: {selectedStudent.Father_Name || 'N/A'}</span>
                    </div>
                  </div>
                </div>

                <div className="flex sm:flex-col items-center sm:items-end justify-between border-t sm:border-t-0 pt-2 sm:pt-0 border-blue-200">
                  <span className="text-[10px] text-slate-500 block">
                    {currentPendingBalance < 0 ? 'वर्तमान अग्रिम (Advance):' : 'वर्तमान बकाया (Dues):'}
                  </span>
                  <span
                    className={`text-xs font-black ${
                      currentPendingBalance < 0
                        ? 'text-purple-700 bg-purple-100 px-2 py-0.5 rounded border border-purple-200'
                        : currentPendingBalance > 0
                        ? 'text-rose-700 font-bold'
                        : 'text-emerald-700 font-bold'
                    }`}
                  >
                    {currentPendingBalance < 0
                      ? `-₹${Math.abs(currentPendingBalance).toLocaleString('en-IN')}`
                      : `₹${currentPendingBalance.toLocaleString('en-IN')}`}
                  </span>
                </div>
              </div>
            )}

            {/* Family / Siblings Quick-Switcher Bar inside AddFeeModal */}
            {selectedStudent && selectedFamilySummary && (
              <div className="mt-2.5 p-3 rounded-xl bg-indigo-50/80 border border-indigo-200 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-indigo-950 flex items-center gap-1.5">
                    <i className="fa-solid fa-people-roof text-indigo-600"></i>
                    <span>
                      एक परिवार ({selectedFamilySummary.members.length} बच्चे) • कुल बकाया:{' '}
                      <strong className="text-rose-700">₹{selectedFamilySummary.totalDue.toLocaleString('en-IN')}</strong>
                    </span>
                  </div>
                  {onOpenFamilyFeeModal && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenFamilyFeeModal(selectedFamilySummary);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold text-[10px] cursor-pointer flex items-center gap-1"
                    >
                      <i className="fa-solid fa-layer-group"></i>
                      <span>सभी बच्चों की 1 साथ जमा करें →</span>
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedFamilySummary.members.map((m) => {
                    const isActive = m.student.Student_ID === selectedStudent.Student_ID;
                    return (
                      <button
                        key={m.student.Student_ID}
                        type="button"
                        onClick={() => {
                          setSelectedStudent(m.student as any);
                          setStudentSearch(`${m.student.Student_Name} (${m.student.Student_ID})`);
                          setUserManuallyEditedPaid(false);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer flex items-center gap-1.5 ${
                          isActive
                            ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-100/60'
                        }`}
                      >
                        <span>{m.student.Student_Name}</span>
                        <span className="opacity-75 text-[10px]">({getClassName(m.student.Class)})</span>
                        {m.dueAmount > 0 && (
                          <span
                            className={`px-1 rounded text-[10px] ${
                              isActive ? 'bg-rose-500/30 text-rose-200' : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            ₹{m.dueAmount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 3. FREE STUDENT / 100% WAIVER PROMINENT BADGE */}
            {selectedStudent && freeStudentInfo.isFree && (
              <div className="mt-2.5 p-3 rounded-xl bg-gradient-to-r from-amber-500/15 via-emerald-500/15 to-amber-500/15 border-2 border-emerald-500/50 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center text-sm shadow-xs shrink-0">
                    <i className="fa-solid fa-graduation-cap"></i>
                  </div>
                  <div>
                    <div className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
                      <span>✨ केवल ट्यूशन फीस 100% माफ (Tuition Waived)</span>
                      <span className="px-1.5 py-0.2 rounded bg-emerald-200 text-emerald-900 text-[10px] font-bold">
                        FREE TUITION
                      </span>
                    </div>
                    <p className="text-[11px] text-emerald-900 mt-0.5">
                      {freeStudentInfo.reason} • <strong>केवल मासिक ट्यूशन फीस ₹0 है</strong> (Pending Dues में नहीं जुड़ेगी)। एडमिशन, एग्जाम, बुक्स, ऑटो आदि अन्य सभी फीस पूरी ली जाएंगी।
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleToggleWaiver}
                  className="px-2.5 py-1 text-[10px] font-bold text-emerald-800 bg-white hover:bg-emerald-100 rounded-lg border border-emerald-300 shadow-2xs cursor-pointer shrink-0 transition-colors"
                  title="माफी स्टेटस बदलें"
                >
                  माफी हटाएँ
                </button>
              </div>
            )}

            {/* Permanent Monthly Tuition Discount Badge & Quick Setter (₹50 / ₹100 / Custom) */}
            {selectedStudent && !freeStudentInfo.isFree && (
              <div className="mt-2 space-y-2">
                {monthlyDiscountInfo.monthlyDiscount > 0 ? (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] text-amber-950 flex items-center gap-2">
                      <span className="w-7 h-7 rounded-lg bg-amber-500 text-slate-950 flex items-center justify-center font-black shrink-0">
                        🎁
                      </span>
                      <div>
                        <div className="font-black">
                          स्थायी मासिक छूट: ₹{monthlyDiscountInfo.monthlyDiscount}/माह
                          {studentMetrics && (
                            <span className="ml-1.5 px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                              नेट ट्यूशन ₹{(studentMetrics.netMonthlyTuition ?? Math.max(0, (studentMetrics.monthlyTuition || 0) - monthlyDiscountInfo.monthlyDiscount)).toLocaleString('en-IN')}/माह
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-amber-800">
                          हर महीने ट्यूशन फीस जमा करते समय ₹{monthlyDiscountInfo.monthlyDiscount} अपने-आप घटेगा
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setCustomMonthlyDiscInput(String(monthlyDiscountInfo.monthlyDiscount || 50));
                          setShowMonthlyDiscountEditor((v) => !v);
                        }}
                        className="px-2 py-1 rounded-lg bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold cursor-pointer"
                      >
                        बदलें
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSavePermanentMonthlyDiscount(0)}
                        className="px-2 py-1 rounded-lg bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold cursor-pointer"
                      >
                        हटाएँ
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                    <button
                      type="button"
                      onClick={() => {
                        setCustomMonthlyDiscInput('50');
                        setShowMonthlyDiscountEditor((v) => !v);
                      }}
                      className="text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>🎁 स्थायी मासिक छूट सेट करें (₹50 / ₹100 / कस्टम)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleWaiver}
                      className="text-slate-500 hover:text-emerald-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <i className="fa-solid fa-tag text-[9px]"></i>
                      <span>100% ट्यूशन फीस माफ करें (Fee Waiver)</span>
                    </button>
                  </div>
                )}

                {showMonthlyDiscountEditor && (
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-bold text-slate-700">मासिक छूट:</span>
                      {[50, 100, 150, 200].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => handleSavePermanentMonthlyDiscount(preset)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-black border cursor-pointer ${
                            monthlyDiscountInfo.monthlyDiscount === preset
                              ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                              : 'bg-white text-slate-800 border-slate-300 hover:bg-amber-100'
                          }`}
                        >
                          ₹{preset}/माह
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="0"
                        value={customMonthlyDiscInput}
                        onChange={(e) => setCustomMonthlyDiscInput(e.target.value)}
                        placeholder="₹"
                        className="w-20 px-2 py-1 rounded-lg border border-slate-300 text-xs font-bold bg-white outline-none focus:border-blue-900"
                      />
                      <button
                        type="button"
                        onClick={() => handleSavePermanentMonthlyDiscount(Number(customMonthlyDiscInput) || 0)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                      >
                        सेव करें
                      </button>
                    </div>
                  </div>
                )}

                {monthlyDiscountInfo.monthlyDiscount > 0 && (
                  <div className="text-right">
                    <button
                      type="button"
                      onClick={handleToggleWaiver}
                      className="text-[10px] text-slate-500 hover:text-emerald-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <i className="fa-solid fa-tag text-[9px]"></i>
                      <span>या 100% ट्यूशन फीस माफ करें (Fee Waiver)</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Payment Mode Selector Tabs */}
            <div className="mt-3 grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200">
              {/* Tab 1: Regular Fee */}
              <button
                type="button"
                onClick={() => {
                  setIsAdvanceMode(false);
                  setIsMultiMonthMode(false);
                  if (feeType.includes('Advance') || feeType.includes('अग्रिम')) {
                    setFeeType('Monthly Tuition Fee (मासिक शिक्षण शुल्क)');
                  }
                  setUserManuallyEditedPaid(false);
                }}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                  !isAdvanceMode && !isMultiMonthMode
                    ? 'bg-blue-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
              >
                <i className="fa-solid fa-receipt"></i>
                <span>नियमित फीस (Single)</span>
              </button>

              {/* Tab 2: Multi-Month Auto-Distribution */}
              <button
                type="button"
                onClick={() => {
                  setIsAdvanceMode(false);
                  setIsMultiMonthMode(true);
                  setFeeType('Monthly Tuition Fee (मासिक शिक्षण शुल्क)');
                  setUserManuallyEditedPaid(false);
                }}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                  isMultiMonthMode
                    ? 'bg-indigo-700 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
              >
                <i className="fa-solid fa-calendar-days text-amber-300"></i>
                <span>मल्टी-मंथ (Lump Sum)</span>
              </button>

              {/* Tab 3: Advance Deposit */}
              <button
                type="button"
                onClick={() => {
                  setIsAdvanceMode(true);
                  setIsMultiMonthMode(false);
                  setFeeType('Advance Fee Deposit (अग्रिम शुल्क जमा)');
                  setTotalAmount('0');
                  setDiscountAmount('0');
                  setUserManuallyEditedPaid(false);
                }}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                  isAdvanceMode
                    ? 'bg-purple-700 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
              >
                <i className="fa-solid fa-bolt text-amber-300"></i>
                <span>अग्रिम जमा (Advance)</span>
              </button>
            </div>

            {/* Active Payment Mode Helper Banners */}
            {selectedStudent && !isAdvanceMode && !isMultiMonthMode && (
              <div className="mt-2.5 p-2.5 rounded-xl bg-blue-50/80 border border-blue-200 text-blue-950 text-[11px] flex items-start gap-2">
                <i className="fa-solid fa-receipt text-blue-700 mt-0.5 shrink-0"></i>
                <div>
                  <span className="font-bold">सिंगल फीस मोड (1 माह / 1 मद):</span> अभी केवल चुने गए शुल्क ({month || 'माह'}) की मानक दर <strong>₹{detectedStandardFee.toLocaleString('en-IN')}</strong> ली जा रही है। पुराना बकाया एक साथ जमा करने के लिए <strong>“मल्टी-मंथ (Lump Sum)”</strong> चुनें।
                </div>
              </div>
            )}

            {selectedStudent && isMultiMonthMode && (
              <div className="mt-2.5 p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-950 text-[11px] flex items-start gap-2">
                <i className="fa-solid fa-calendar-days text-indigo-700 mt-0.5 shrink-0"></i>
                <div>
                  <div className="font-bold">📅 एकमुश्त बकाया वसूली मोड (Lump Sum Active)</div>
                  <div className="text-indigo-800 mt-0.5">
                    अभिभावक कुल बकाए (<strong>₹{totalPendingQueueAmount.toLocaleString('en-IN')}</strong>) में से जितना पैसा दे रहे हैं, नीचे <strong>“अभी जमा की जा रही राशि”</strong> में लिखें — सिस्टम सबसे पुराने बकाए महीने से अपने आप काट लेगा।
                  </div>
                </div>
              </div>
            )}

            {/* Advance Deposit Banner */}
            {isAdvanceMode && (
              <div className="mt-2.5 p-2.5 rounded-xl bg-purple-50 border border-purple-200 text-purple-900 text-xs flex items-start gap-2">
                <i className="fa-solid fa-circle-info text-purple-700 mt-0.5"></i>
                <div>
                  <div className="font-bold">⚡ अग्रिम फीस जमा मोड (Advance Deposit Active)</div>
                  <div className="text-[11px] text-purple-700">
                    छात्र के खाते में यह राशि सीधे अग्रिम जमा (Advance) होगी। कोई नया बिल नहीं जुड़ेगा (Total = ₹0), जिससे शेष बैलेंस माइनस (-₹{numPaidAmount || 0}) में अग्रिम दर्ज होगा।
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Receipt Number & Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                रसीद संख्या (Receipt No) <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={receiptNumber}
                onChange={(e) => setReceiptNumber(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs focus:border-blue-800 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                भुगतान तिथि (Date) <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:border-blue-800 outline-none"
              />
            </div>
          </div>

          {/* Fee Type & Month */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                शुल्क प्रकार (Fee Type) <span className="text-rose-500">*</span>
              </label>
              <select
                value={feeType}
                onChange={(e) => {
                  const val = e.target.value;
                  setFeeType(val);
                  setUserManuallyEditedPaid(false);
                  const periods = getPeriodsForFeeType(val);
                  // Automatically switch the period when selecting non-tuition fees
                  if (!val.toLowerCase().includes('tuition') && !val.includes('शिक्षण')) {
                    setMonth(periods.defaultPeriod);
                  } else {
                    const curMonthIdx = new Date().getMonth();
                    const monthNames = [
                      'January', 'February', 'March', 'April', 'May', 'June',
                      'July', 'August', 'September', 'October', 'November', 'December'
                    ];
                    setMonth(monthNames[curMonthIdx] || 'September');
                  }
                  if (val.includes('Advance') || val.includes('अग्रिम')) {
                    setIsAdvanceMode(true);
                    setTotalAmount('0');
                    setDiscountAmount('0');
                  } else {
                    setIsAdvanceMode(false);
                  }
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:border-blue-800 outline-none bg-white font-medium"
              >
                {FEE_TYPES.map((ft) => {
                  const isAdmOpt = isAdmissionFeeRecord(ft);
                  const isBookOpt = isBooksFeeRecord(ft);
                  const isExamOpt = isExamFeeRecord(ft);
                  const paidTag =
                    (isAdmOpt && headStatus?.admission.isPaid) ||
                    (isBookOpt && headStatus?.books.isPaid) ||
                    (isExamOpt && headStatus?.exam.isFullYearPaid)
                      ? ' (✅ पहले से जमा ✓)'
                      : '';
                  return (
                    <option key={ft} value={ft}>
                      {ft}{paidTag}
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center justify-between">
                <span>माह / अवधि (Fee Period) <span className="text-rose-500">*</span></span>
                {(!feeType.toLowerCase().includes('tuition') && !feeType.includes('शिक्षण') && !isAdvanceMode) && (
                  <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200">
                    एकमुश्त / विशेष मद
                  </span>
                )}
              </label>
              <select
                value={month}
                onChange={(e) => {
                  setMonth(e.target.value);
                  setUserManuallyEditedPaid(false);
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:border-blue-800 outline-none bg-white font-medium"
              >
                {getPeriodsForFeeType(feeType).options.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Option A: Examination Fee Term Selector (1x Term, 2x Two Terms, vs 3x Full Year Lock) */}
          {selectedStudent && isExamMode && headStatus && !isAdvanceMode && !isMultiMonthMode && (
            <div className="p-3 rounded-xl bg-indigo-50/80 border border-indigo-200 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                <span className="font-black text-indigo-950 flex items-center gap-1.5">
                  <i className="fa-solid fa-file-signature text-indigo-600"></i>
                  <span>परीक्षा शुल्क टर्म चयन (1×, 2× दो टर्म, या 3× पूरे साल)</span>
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-indigo-200 text-indigo-900">
                  1× = ₹{headStatus.exam.perTermFee.toLocaleString('en-IN')} • 2× = ₹{(headStatus.exam.perTermFee * 2).toLocaleString('en-IN')} • 3× = ₹{headStatus.exam.fullYearFee.toLocaleString('en-IN')}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {[
                  {
                    label: '1st Term (1×)',
                    period: '1st Term Exam (प्रथम टर्म / तिमाही - 1×)',
                    paid: headStatus.exam.term1Paid,
                    partialPaid: false,
                    amt: headStatus.exam.perTermFee,
                  },
                  {
                    label: '2nd Term (1×)',
                    period: '2nd Term Exam (द्वितीय टर्म / छमाही - 1×)',
                    paid: headStatus.exam.term2Paid,
                    partialPaid: false,
                    amt: headStatus.exam.perTermFee,
                  },
                  {
                    label: '3rd / Annual (1×)',
                    period: '3rd / Annual Exam (वार्षिक परीक्षा - 1×)',
                    paid: headStatus.exam.term3Paid,
                    partialPaid: false,
                    amt: headStatus.exam.perTermFee,
                  },
                  {
                    label: '1st + 2nd Term (2×)',
                    period: '2 Terms Exam: 1st + 2nd Term (दो टर्म एक साथ - 2×)',
                    paid: headStatus.exam.term1Paid && headStatus.exam.term2Paid,
                    partialPaid: (headStatus.exam.term1Paid || headStatus.exam.term2Paid) && !(headStatus.exam.term1Paid && headStatus.exam.term2Paid),
                    amt: headStatus.exam.perTermFee * 2,
                  },
                  {
                    label: '2nd + 3rd Term (2×)',
                    period: '2 Terms Exam: 2nd + 3rd Term (दो टर्म एक साथ - 2×)',
                    paid: headStatus.exam.term2Paid && headStatus.exam.term3Paid,
                    partialPaid: (headStatus.exam.term2Paid || headStatus.exam.term3Paid) && !(headStatus.exam.term2Paid && headStatus.exam.term3Paid),
                    amt: headStatus.exam.perTermFee * 2,
                  },
                  {
                    label:
                      headStatus.exam.paidTermsCount > 0 && headStatus.exam.remainingTermsCount > 0
                        ? `बचे ${headStatus.exam.remainingTermsCount} टर्म (${headStatus.exam.remainingTermsCount}×)`
                        : 'तीनों टर्म (3×)',
                    period: 'Full Year Exam (तीनों टर्म एक साथ / 3× All 3 Terms)',
                    paid: headStatus.exam.isFullYearPaid,
                    partialPaid: false,
                    amt:
                      headStatus.exam.remainingFullYearAmount > 0
                        ? headStatus.exam.remainingFullYearAmount
                        : headStatus.exam.fullYearFee,
                  },
                ].map((opt) => {
                  const isActive = month === opt.period;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => {
                        setMonth(opt.period);
                        setUserManuallyEditedPaid(false);
                      }}
                      className={`p-2 rounded-lg border text-left transition-all cursor-pointer ${
                        opt.paid
                          ? isActive
                            ? 'bg-emerald-100 border-emerald-500 text-emerald-950'
                            : 'bg-emerald-50/70 border-emerald-300 text-emerald-900 opacity-85'
                          : opt.partialPaid
                          ? isActive
                            ? 'bg-amber-100 border-amber-500 text-amber-950'
                            : 'bg-amber-50/70 border-amber-300 text-amber-900'
                          : isActive
                          ? 'bg-[#0c2340] border-[#0c2340] text-amber-300 shadow-xs'
                          : 'bg-white border-slate-200 text-slate-800 hover:border-indigo-400'
                      }`}
                    >
                      <div className="text-[11px] font-black flex items-center justify-between gap-1">
                        <span>{opt.label}</span>
                        {opt.paid && <span className="text-[9px] text-emerald-700 font-bold">✓ जमा</span>}
                        {!opt.paid && opt.partialPaid && (
                          <span className="text-[9px] text-amber-800 font-bold">1 जमा</span>
                        )}
                      </div>
                      <div className={`text-[10px] font-bold mt-0.5 ${isActive && !opt.paid && !opt.partialPaid ? 'text-white' : 'text-slate-600'}`}>
                        {opt.paid ? 'जमा हो चुका ✓' : `₹${opt.amt.toLocaleString('en-IN')}`}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Duplicate Payment Lock Banner (Admission / Books / Paid Exam Term or 3x Full Year) */}
          {duplicateLockInfo && (
            <div className="p-3 rounded-xl bg-rose-50 border-2 border-rose-300 text-rose-950 text-xs space-y-2">
              <div className="flex items-start gap-2">
                <i className="fa-solid fa-lock text-rose-600 text-sm mt-0.5 shrink-0"></i>
                <div>
                  <div className="font-black text-rose-900">
                    🔒 {duplicateLockInfo.headLabel} — पहले से जमा (Paid ✓)
                  </div>
                  <div className="text-[11px] text-rose-800 mt-0.5">
                    {duplicateLockInfo.message}
                  </div>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-[11px] font-bold text-rose-900 bg-white px-2.5 py-1.5 rounded-lg border border-rose-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={overridePaidLock}
                  onChange={(e) => setOverridePaidLock(e.target.checked)}
                  className="w-3.5 h-3.5 accent-rose-600 rounded"
                />
                <span>फिर भी मैन्युअल रूप से दोबारा रसीद दर्ज करें (Override Lock)</span>
              </label>
            </div>
          )}

          {/* Partial Payment Notice for Admission / Books */}
          {partialHeadNotice && !duplicateLockInfo && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-[11px] font-semibold flex items-center gap-2">
              <i className="fa-solid fa-circle-info text-amber-600 text-sm shrink-0"></i>
              <span>{partialHeadNotice}</span>
            </div>
          )}

          {/* Fee Head Segregation Confirmation Banner */}
          {(!feeType.toLowerCase().includes('tuition') && !feeType.includes('शिक्षण') && !isAdvanceMode && !duplicateLockInfo) && (
            <div className="p-2.5 rounded-xl bg-blue-50/80 border border-blue-200 text-blue-900 text-[11px] flex items-center gap-2">
              <i className="fa-solid fa-circle-check text-blue-600 text-sm shrink-0"></i>
              <span>
                यह राशि केवल <strong>{feeType.split('(')[0].trim()}</strong> खाते में जमा होगी। यह किसी भी माह की मासिक ट्यूशन फीस में नहीं कटेगी।
              </span>
            </div>
          )}

          {/* 4. MULTI-MONTH CHRONOLOGICAL AUTO-DISTRIBUTION PANEL */}
          {isMultiMonthMode && (
            <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-black text-indigo-950">
                  <i className="fa-solid fa-list-check text-indigo-600"></i>
                  <span>मल्टी-मंथ भुगतान आवंटन (Multi-Month Auto-Distribution)</span>
                </div>
                <span className="text-[10px] font-bold text-indigo-800 bg-indigo-100 px-2 py-0.5 rounded border border-indigo-200">
                  पुराने देय से नए देय तक
                </span>
              </div>

              {pendingDuesQueue.length > 0 ? (
                <>
                  <div className="text-[11px] text-indigo-900 leading-relaxed">
                    अभिभावक द्वारा दी गई एकमुश्त राशि (Lump Sum) पुराने बकाए (Oldest Pending Fee First) के क्रम में अपने आप विभाजित होगी।
                  </div>

                  {/* Chronological Pending Queue visual */}
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {pendingDuesQueue.map((item, idx) => {
                      const allocItem = multiMonthResult?.allocations.find(
                        (a) => a.periodName === item.periodName
                      );
                      const isSettled = allocItem?.status === 'SETTLED';
                      const isPartial = allocItem?.status === 'PARTIAL';

                      return (
                        <div
                          key={idx}
                          className={`p-2 rounded-lg text-xs flex items-center justify-between border transition-all ${
                            isSettled
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-semibold'
                              : isPartial
                              ? 'bg-amber-50 border-amber-300 text-amber-950 font-semibold'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] w-4 text-slate-400">
                              {idx + 1}.
                            </span>
                            <span className="font-bold">{item.periodName}</span>
                            <span className="text-[10px] text-slate-500">
                              (देय: ₹{item.dueAmount})
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {isSettled && (
                              <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.2 rounded flex items-center gap-1">
                                <i className="fa-solid fa-check text-[9px]"></i>
                                <span>पूर्ण चुकता (₹{allocItem?.allocatedAmount})</span>
                              </span>
                            )}
                            {isPartial && (
                              <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.2 rounded">
                                आंशिक ₹{allocItem?.allocatedAmount} (शेष ₹{allocItem?.remainingDue})
                              </span>
                            )}
                            {!isSettled && !isPartial && (
                              <span className="text-[10px] text-slate-400">लंबित (Pending)</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Summary of covered months */}
                  {multiMonthResult && (
                    <div className="p-2.5 rounded-lg bg-white border border-indigo-200 text-xs space-y-1.5">
                      <div className="font-bold text-indigo-950 flex items-center justify-between">
                        <span>रसीद में शामिल माह:</span>
                        <span className="text-emerald-700 font-black">
                          {multiMonthResult.fullyPaidMonths.length} माह पूर्ण चुकता
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-700">
                        {multiMonthResult.coveredMonthsSummary}
                      </div>
                      {multiMonthResult.allocations.some(
                        (a) => a.headType !== 'Monthly Tuition Fee' && a.allocatedAmount > 0
                      ) && (
                        <div className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-900">
                          ✨ Auto-Split सक्रिय: Admission/अन्य शुल्क अलग मद में और ट्यूशन अलग मद में सेव होगी (April में नहीं जुड़ेगा)।
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="text-xs text-indigo-700 italic">
                  इस छात्र का कोई पुराना बकाया नहीं है। पूरी राशि आगामी माहों हेतु अग्रिम (Advance) के रूप में ली जा सकती है।
                </div>
              )}
            </div>
          )}

          {/* 1 & 2. FINANCIALS GRID: Standard Fee, Discount/Concession, Net Payable, Paid Amount, Balance */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-extrabold text-slate-800 flex items-center gap-1.5">
                <i className="fa-solid fa-calculator text-blue-900"></i>
                <span>शुल्क गणना एवं छूट प्रणाली (Fee & Discount)</span>
              </span>
              {selectedStudent && (
                <span className="text-[10px] font-bold text-blue-900 bg-blue-100/80 px-2 py-0.5 rounded">
                  कक्षा: {getClassName(selectedStudent.Class)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Standard Fee / Total Pending Due */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center justify-between">
                  <span>{isMultiMonthMode ? 'कुल लंबित बकाया (Total Due ₹)' : 'मानक शुल्क (Standard Fee ₹)'}</span>
                  {isMultiMonthMode ? (
                    <span className="text-[10px] font-bold text-indigo-700">
                      ऊपर बकाए के बराबर: ₹{totalPendingQueueAmount.toLocaleString('en-IN')}
                    </span>
                  ) : (
                    detectedStandardFee > 0 && (
                      <span className="text-[10px] font-normal text-slate-500">
                        ऑटो दर: ₹{detectedStandardFee}
                      </span>
                    )
                  )}
                </label>
                {isAdvanceMode ? (
                  <div className="w-full px-3 py-1.5 rounded-lg border border-purple-200 bg-purple-50 text-sm font-bold text-purple-900 flex items-center justify-between">
                    <span>₹0</span>
                    <span className="text-[10px] font-semibold text-purple-700 bg-purple-200/80 px-1.5 py-0.5 rounded">
                      अग्रिम (No Bill)
                    </span>
                  </div>
                ) : (
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={totalAmount}
                    onChange={(e) => {
                      setTotalAmount(e.target.value);
                      setUserManuallyEditedPaid(false);
                    }}
                    placeholder="0"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-sm font-bold text-slate-800 outline-none focus:border-blue-800 bg-white"
                  />
                )}
              </div>

              {/* Discount / Concession Amount */}
              <div>
                <label className="block text-xs font-bold text-amber-900 mb-1 flex items-center justify-between">
                  <span>छूट / रियायत (Discount ₹)</span>
                  <span className="text-[10px] font-normal text-amber-700">कॉन्सेशन</span>
                </label>
                <input
                  type="number"
                  min="0"
                  step="10"
                  value={discountAmount}
                  onChange={(e) => {
                    setDiscountAmount(e.target.value);
                    setUserManuallyEditedPaid(false);
                  }}
                  disabled={isAdvanceMode}
                  placeholder="0"
                  className="w-full px-3 py-1.5 rounded-lg border border-amber-300 text-sm font-bold text-amber-900 outline-none focus:border-amber-600 bg-white disabled:opacity-50"
                />
              </div>
            </div>

            {/* Net Payable Breakdown Display */}
            {!isAdvanceMode && (
              <div className="p-2.5 rounded-lg bg-blue-50/70 border border-blue-200 text-xs flex items-center justify-between">
                <div>
                  <span className="text-slate-600 font-medium">
                    {isMultiMonthMode ? 'शुद्ध कुल बकाया (Net Due Payable):' : 'शुद्ध देय राशि (Net Payable):'}
                  </span>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {isMultiMonthMode ? 'कुल बकाया' : 'मानक'} ₹{numTotalAmount} - छूट ₹{numDiscountAmount}
                  </div>
                </div>
                <div className="text-base font-black text-blue-950">
                  ₹{netPayable.toLocaleString('en-IN')}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {/* Amount Paid */}
              <div>
                <label className="block text-xs font-bold text-emerald-800 mb-1">
                  {isAdvanceMode
                    ? 'अग्रिम जमा राशि (Advance Paid ₹)'
                    : isMultiMonthMode
                    ? 'अभी जमा की जा रही राशि (Received ₹)'
                    : 'जमा की जा रही राशि (Amount Paid ₹)'}{' '}
                  <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  min="0"
                  step="10"
                  value={amountPaid}
                  onChange={(e) => {
                    setAmountPaid(e.target.value);
                    setUserManuallyEditedPaid(true);
                  }}
                  required
                  placeholder={isAdvanceMode ? '700' : '600'}
                  className="w-full px-3 py-1.5 rounded-lg border border-emerald-300 text-sm font-bold text-emerald-900 outline-none focus:border-emerald-600 bg-white"
                />
              </div>

              {/* Real-time Balance / Advance */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {calculatedBalance < 0 ? 'अग्रिम जमा (Advance Payment ₹)' : 'शेष बकाया (Balance Due ₹)'}
                </label>
                <div
                  className={`w-full px-3 py-1.5 rounded-lg border text-sm font-black flex items-center justify-between ${
                    calculatedBalance < 0
                      ? 'bg-purple-100/90 border-purple-300 text-purple-950 shadow-2xs'
                      : calculatedBalance > 0
                      ? 'bg-rose-50 border-rose-300 text-rose-800'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  }`}
                >
                  <span>
                    {calculatedBalance < 0
                      ? `-₹${Math.abs(calculatedBalance).toLocaleString('en-IN')}`
                      : `₹${calculatedBalance.toLocaleString('en-IN')}`}
                  </span>
                  <span
                    className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                      calculatedBalance < 0
                        ? 'bg-purple-200 text-purple-900'
                        : calculatedBalance === 0
                        ? 'bg-emerald-200 text-emerald-900'
                        : 'bg-rose-200 text-rose-900'
                    }`}
                  >
                    {calculatedBalance < 0 ? 'Advance (अग्रिम)' : calculatedBalance === 0 ? 'Clear (पूर्ण)' : 'Due (बकाया)'}
                  </span>
                </div>
              </div>
            </div>

            {/* Quick-fill payment buttons */}
            {!isAdvanceMode && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
                <span className="text-slate-500 text-[10px] font-semibold">त्वरित चयन:</span>
                <button
                  type="button"
                  onClick={() => {
                    setAmountPaid(String(netPayable));
                    setPaymentMode((prev) => prev === 'Due' ? 'Cash' : prev);
                    setUserManuallyEditedPaid(true);
                  }}
                  className="px-2 py-0.5 rounded bg-emerald-100 hover:bg-emerald-200 text-emerald-950 font-bold cursor-pointer transition-colors"
                >
                  ✓ पूर्ण देय (₹{netPayable} जमा)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAmountPaid('0');
                    setPaymentMode('Due');
                    setUserManuallyEditedPaid(true);
                  }}
                  className="px-2 py-0.5 rounded bg-rose-100 hover:bg-rose-200 text-rose-950 font-bold cursor-pointer transition-colors"
                >
                  ⚠️ सिर्फ बकाया दर्ज करें (₹0 जमा, शेष ₹{netPayable} Due)
                </button>
                {detectedStandardFee > 0 && !isExamMode && !isAdmissionMode && !isBooksMode && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const amt = detectedStandardFee * 2;
                        const effectiveTotal = totalPendingQueueAmount > 0 ? totalPendingQueueAmount : amt;
                        setTotalAmount(String(effectiveTotal));
                        setAmountPaid(String(Math.max(0, amt - numDiscountAmount)));
                        setIsMultiMonthMode(true);
                        setUserManuallyEditedPaid(true);
                      }}
                      className="px-2 py-0.5 rounded bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold cursor-pointer transition-colors"
                    >
                      2 माह जमा (₹{detectedStandardFee * 2})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const amt = detectedStandardFee * 3;
                        const effectiveTotal = totalPendingQueueAmount > 0 ? totalPendingQueueAmount : amt;
                        setTotalAmount(String(effectiveTotal));
                        setAmountPaid(String(Math.max(0, amt - numDiscountAmount)));
                        setIsMultiMonthMode(true);
                        setUserManuallyEditedPaid(true);
                      }}
                      className="px-2 py-0.5 rounded bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold cursor-pointer transition-colors"
                    >
                      3 माह जमा (₹{detectedStandardFee * 3})
                    </button>
                  </>
                )}
                {totalPendingQueueAmount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setTotalAmount(String(totalPendingQueueAmount));
                      setAmountPaid(String(Math.max(0, totalPendingQueueAmount - numDiscountAmount)));
                      setIsMultiMonthMode(true);
                      setUserManuallyEditedPaid(true);
                    }}
                    className="px-2 py-0.5 rounded bg-indigo-100 hover:bg-indigo-200 text-indigo-900 font-black cursor-pointer transition-colors"
                  >
                    कुल बकाया (₹{totalPendingQueueAmount})
                  </button>
                )}
              </div>
            )}
          </div>

          {calculatedBalance < 0 && (
            <div className="p-2.5 rounded-xl bg-purple-50/90 border border-purple-200 text-purple-900 text-xs font-medium flex items-center gap-2">
              <i className="fa-solid fa-sparkles text-purple-600 text-sm"></i>
              <span>
                छात्र <strong>₹{Math.abs(calculatedBalance).toLocaleString('en-IN')}</strong> अग्रिम (Advance) जमा कर रहा है। रसीद में बैलेंस{' '}
                <strong className="font-mono">-₹{Math.abs(calculatedBalance).toLocaleString('en-IN')}</strong> दर्ज होगा।
              </span>
            </div>
          )}

          {/* Payment Mode & Received By */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                भुगतान माध्यम (Payment Mode)
              </label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:border-blue-800 outline-none bg-white font-medium"
              >
                <option value="Cash">Cash (नकद)</option>
                <option value="UPI / Online">UPI / PhonePe / Paytm / GPay</option>
                <option value="Bank Transfer">Bank Transfer / NEFT / IMPS</option>
                <option value="Cheque">Cheque / Demand Draft</option>
                <option value="Due">Due / Pending (बकाया - भुगतान लंबित)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                प्राप्तकर्ता (Received By)
              </label>
              <input
                type="text"
                value={receivedBy}
                onChange={(e) => setReceivedBy(e.target.value)}
                placeholder="Manager / Principal Name"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:border-blue-800 outline-none bg-white"
              />
            </div>
          </div>

          {/* Remarks (Optional) */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              टिप्पणी / रिमार्क (Optional Note)
            </label>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="e.g. 50% स्कॉलरशिप छूट, जुलाई व अगस्त का एकमुश्त भुगतान..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:border-blue-800 outline-none bg-white"
            />
          </div>

          {/* WhatsApp Direct Share Option */}
          <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <i className="fa-brands fa-whatsapp text-emerald-600 text-xl"></i>
              <div>
                <span className="text-xs font-bold text-emerald-950 block leading-tight">
                  माता-पिता को तत्काल व्हाट्सएप रसीद भेजें
                </span>
                <span className="text-[11px] text-emerald-700">
                  फीस जमा होते ही रसीद का मैसेज अभिभावक के नंबर पर खुलेगा
                </span>
              </div>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={sendWhatsAppImmediate}
                onChange={(e) => setSendWhatsAppImmediate(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
            </label>
          </div>
        </form>

        {/* Modal Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100 cursor-pointer"
          >
            रद्द करें (Cancel)
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting || Boolean(duplicateLockInfo && !overridePaidLock)}
            className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-2 shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting ? (
              <>
                <i className="fa-solid fa-spinner fa-spin"></i>
                <span>सहेज रहे हैं...</span>
              </>
            ) : duplicateLockInfo && !overridePaidLock ? (
              <>
                <i className="fa-solid fa-lock"></i>
                <span>पहले से जमा (लॉक ✓)</span>
              </>
            ) : (
              <>
                <i className="fa-solid fa-check"></i>
                <span>फीस रसीद दर्ज करें (Save Receipt)</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
