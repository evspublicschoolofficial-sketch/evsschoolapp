import React, { useEffect, useMemo, useState } from 'react';
import { FeeCollectionRecord, Student } from '../types';
import { getLocalDateYMD } from '../utils/localTime';
import { getSchoolConfig } from '../config/schoolConfig';
import {
  buildFamilyGroups,
  buildFamilyWhatsappPaymentReceipt,
  computeFamilyFeeSummary,
  distributeLumpSumAcrossFamily,
  FamilyFeeSummary,
} from '../utils/familyFeeHelper';
import {
  FREE_STUDENTS_UPDATED_EVENT,
  getStandardFeeAmount,
  getStudentMonthlyDiscount,
} from '../utils/feeMaster';
import {
  getStudentHeadPaymentStatus,
  isAdmissionFeeRecord,
  isBooksFeeRecord,
  isExamFeeRecord,
  isStudentFeeExempt,
  isTuitionFeeRecord,
  StudentHeadPaymentStatus,
} from '../utils/feeCalculation';
import { openWhatsappAlert } from '../utils/whatsappReminders';
import { useLanguage } from '../contexts/LanguageContext';

interface FamilyFeeCollectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  students: Student[];
  feeRecords: FeeCollectionRecord[];
  initialFamily?: FamilyFeeSummary | null;
  managerName?: string;
  getClassName: (c?: string | null) => string;
  onAddFeeRecord: (record: FeeCollectionRecord, sendWhatsApp: boolean) => Promise<void> | void;
}

interface ChildPaymentRowState {
  selected: boolean;
  feeType: string;
  month: string;
  totalAmount: string;
  discountAmount: string;
  amountPaid: string;
}

interface SavedCombinedReceiptData {
  family: FamilyFeeSummary;
  batchReceiptId: string;
  date: string;
  paymentMode: string;
  receivedBy: string;
  notes: string;
  items: Array<{
    student: Student;
    feeType: string;
    month: string;
    receiptNumber: string;
    totalAmount: number;
    discount: number;
    amountPaid: number;
    remainingBalance: number;
  }>;
}

const FEE_TYPES = [
  'Monthly Tuition Fee (मासिक शिक्षण शुल्क)',
  'Admission Fee (प्रवेश शुल्क)',
  'Examination Fee (परीक्षा शुल्क)',
  'Annual Charges (वार्षिक शुल्क)',
  'Transportation / Bus Fee (वाहन शुल्क)',
  'Books & Stationery (पुस्तकालय / पुस्तकें)',
  'Advance Fee Deposit (अग्रिम शुल्क जमा)',
  'Miscellaneous / Other (अन्य)',
];

const EXAM_TERM_OPTIONS = [
  '1st Term Exam (प्रथम टर्म / तिमाही - 1×)',
  '2nd Term Exam (द्वितीय टर्म / छमाही - 1×)',
  '3rd / Annual Exam (वार्षिक परीक्षा - 1×)',
  '2 Terms Exam: 1st + 2nd Term (दो टर्म एक साथ - 2×)',
  '2 Terms Exam: 2nd + 3rd Term (दो टर्म एक साथ - 2×)',
  '2 Terms Exam: 1st + 3rd Term (दो टर्म एक साथ - 2×)',
  'Full Year Exam (तीनों टर्म एक साथ / 3× All 3 Terms)',
];

const MONTHS_OPTIONS = [
  'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December', 'January', 'February', 'March',
  'Multi-Month Dues', 'Advance Deposit',
  ...EXAM_TERM_OPTIONS,
];

const FEE_TYPE_HI_MAP: Record<string, string> = {
  'Monthly Tuition Fee': 'मासिक शिक्षण शुल्क',
  'Admission Fee': 'प्रवेश शुल्क',
  'Examination Fee': 'परीक्षा शुल्क',
  'Annual Charges': 'वार्षिक शुल्क',
  'Transportation / Bus Fee': 'वाहन / बस शुल्क',
  'Books & Stationery': 'पुस्तकें व स्टेशनरी',
  'Advance Fee Deposit': 'अग्रिम शुल्क जमा',
  'Miscellaneous / Other': 'विविध / अन्य शुल्क',
};

const MONTH_HI_MAP: Record<string, string> = {
  April: 'अप्रैल',
  May: 'मई',
  June: 'जून',
  July: 'जुलाई',
  August: 'अगस्त',
  September: 'सितंबर',
  October: 'अक्टूबर',
  November: 'नवंबर',
  December: 'दिसंबर',
  January: 'जनवरी',
  February: 'फ़रवरी',
  March: 'मार्च',
  'Multi-Month Dues': 'बहु-माह बकाया',
  'Advance Deposit': 'अग्रिम जमा',
  'Full Academic Session': 'पूर्ण शैक्षणिक सत्र',
};

const EXAM_TERM_LABEL_MAP: Record<string, { en: string; hi: string }> = {
  [EXAM_TERM_OPTIONS[0]]: { en: '1st Term Exam (Quarterly - 1×)', hi: 'प्रथम टर्म परीक्षा (तिमाही - 1×)' },
  [EXAM_TERM_OPTIONS[1]]: { en: '2nd Term Exam (Half-Yearly - 1×)', hi: 'द्वितीय टर्म परीक्षा (छमाही - 1×)' },
  [EXAM_TERM_OPTIONS[2]]: { en: '3rd / Annual Exam (1×)', hi: 'तृतीय / वार्षिक परीक्षा (1×)' },
  [EXAM_TERM_OPTIONS[3]]: { en: '2 Terms Exam: 1st + 2nd (2×)', hi: 'दो टर्म परीक्षा: 1st + 2nd (2×)' },
  [EXAM_TERM_OPTIONS[4]]: { en: '2 Terms Exam: 2nd + 3rd (2×)', hi: 'दो टर्म परीक्षा: 2nd + 3rd (2×)' },
  [EXAM_TERM_OPTIONS[5]]: { en: '2 Terms Exam: 1st + 3rd (2×)', hi: 'दो टर्म परीक्षा: 1st + 3rd (2×)' },
  [EXAM_TERM_OPTIONS[6]]: { en: 'Full Year Exam (All 3 Terms - 3×)', hi: 'पूरे वर्ष की परीक्षा (तीनों टर्म - 3×)' },
};

const formatFeeTypeLabel = (ft: string, isEn: boolean): string => {
  const base = ft.split('(')[0].trim();
  return isEn ? base : FEE_TYPE_HI_MAP[base] || base;
};

const formatPeriodLabel = (val: string, isEn: boolean): string => {
  if (EXAM_TERM_LABEL_MAP[val]) return isEn ? EXAM_TERM_LABEL_MAP[val].en : EXAM_TERM_LABEL_MAP[val].hi;
  return isEn ? val : MONTH_HI_MAP[val] || val;
};

const formatPayModeLabel = (mode: string, isEn: boolean): string => {
  if (isEn) return mode;
  if (mode === 'Cash') return 'नकद';
  if (mode === 'UPI / Online') return 'यूपीआई / ऑनलाइन';
  if (mode === 'Bank Transfer') return 'बैंक ट्रांसफर';
  if (mode === 'Cheque') return 'चेक';
  return mode;
};

export const FamilyFeeCollectionModal: React.FC<FamilyFeeCollectionModalProps> = ({
  isOpen,
  onClose,
  students,
  feeRecords,
  initialFamily = null,
  managerName = 'School Manager',
  getClassName,
  onAddFeeRecord,
}) => {
  const { isEn } = useLanguage();
  const [mobileSearch, setMobileSearch] = useState<string>('');
  const [activeFamilyKey, setActiveFamilyKey] = useState<string>('');
  const [date, setDate] = useState<string>(() => getLocalDateYMD());
  const [paymentMode, setPaymentMode] = useState<string>('Cash');
  const [receivedBy, setReceivedBy] = useState<string>(managerName);
  const [globalFeeType, setGlobalFeeType] = useState<string>('Monthly Tuition Fee (मासिक शिक्षण शुल्क)');
  const [globalMonth, setGlobalMonth] = useState<string>(() => {
    const m = new Date().toLocaleString('en-US', { month: 'long' });
    return MONTHS_OPTIONS.includes(m) ? m : 'April';
  });
  const [notes, setNotes] = useState<string>('');
  const [lumpSumInput, setLumpSumInput] = useState<string>('');
  const [rowsState, setRowsState] = useState<Record<string, ChildPaymentRowState>>({});
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sendWhatsappOnSave, setSendWhatsappOnSave] = useState<boolean>(true);
  const [savedReceipt, setSavedReceipt] = useState<SavedCombinedReceiptData | null>(null);

  const matchingFamilies = useMemo(() => {
    return buildFamilyGroups(students, feeRecords, mobileSearch);
  }, [students, feeRecords, mobileSearch]);

  const activeFamily = useMemo<FamilyFeeSummary | null>(() => {
    if (activeFamilyKey) {
      const exact = buildFamilyGroups(students, feeRecords).find((f) => f.mobileKey === activeFamilyKey);
      if (exact) return exact;
    }
    if (initialFamily) {
      return computeFamilyFeeSummary(
        initialFamily.members.map((m) => m.student),
        feeRecords
      );
    }
    return matchingFamilies[0] || null;
  }, [activeFamilyKey, initialFamily, students, feeRecords, matchingFamilies]);

  // Reset state when modal opens or active family switches
  useEffect(() => {
    if (!isOpen) return;
    setSavedReceipt(null);
    setErrorMsg(null);
    setDate(getLocalDateYMD());
    setReceivedBy(managerName || 'School Manager');
    setLumpSumInput('');
    setNotes('');
    if (initialFamily) {
      setActiveFamilyKey(initialFamily.mobileKey);
      setMobileSearch(initialFamily.displayMobile !== 'N/A' ? initialFamily.displayMobile : '');
    } else {
      setActiveFamilyKey('');
      setMobileSearch('');
    }
  }, [isOpen, initialFamily, managerName]);

  const [collectionScope, setCollectionScope] = useState<'monthly' | 'total_due'>('monthly');
  const [examTermChoice, setExamTermChoice] = useState<string>(EXAM_TERM_OPTIONS[0]);
  const [waiverVersion, setWaiverVersion] = useState<number>(0);

  useEffect(() => {
    const handler = () => setWaiverVersion((v) => v + 1);
    window.addEventListener(FREE_STUDENTS_UPDATED_EVENT, handler);
    return () => window.removeEventListener(FREE_STUDENTS_UPDATED_EVENT, handler);
  }, []);

  // Precompute Admission / Books / Exam (1x/3x) lock status per member
  const memberHeadStatusMap = useMemo(() => {
    const map: Record<string, StudentHeadPaymentStatus> = {};
    if (!activeFamily) return map;
    activeFamily.members.forEach((m) => {
      map[m.student.Student_ID] = getStudentHeadPaymentStatus(m.student, feeRecords);
    });
    return map;
  }, [activeFamily, feeRecords, waiverVersion]);

  const computeRowSuggestionForHead = (
    st: Student,
    feeTypeVal: string,
    monthVal: string,
    hs?: StudentHeadPaymentStatus
  ) => {
    const status = hs || getStudentHeadPaymentStatus(st, feeRecords);
    if (isAdmissionFeeRecord(feeTypeVal)) {
      if (status.admission.isPaid) {
        return {
          isLocked: true,
          lockReason: isEn ? 'Admission fee already paid ✓' : 'प्रवेश शुल्क पहले से जमा ✓',
          suggestedTotal: 0,
          suggestedDiscount: 0,
          suggestedPaid: 0,
          partialNote: '',
        };
      }
      const amt = status.admission.isPartial ? status.admission.remaining : status.admission.standardFee;
      return {
        isLocked: false,
        lockReason: '',
        suggestedTotal: amt,
        suggestedDiscount: 0,
        suggestedPaid: amt,
        partialNote: status.admission.isPartial
          ? isEn
            ? `Previously paid ₹${status.admission.settled.toLocaleString('en-IN')} • Remaining only ₹${amt.toLocaleString('en-IN')}`
            : `पहले जमा ₹${status.admission.settled.toLocaleString('en-IN')} • केवल शेष ₹${amt.toLocaleString('en-IN')}`
          : '',
      };
    }

    if (isBooksFeeRecord(feeTypeVal)) {
      if (status.books.isPaid) {
        return {
          isLocked: true,
          lockReason: isEn ? 'Books fee already paid ✓' : 'पुस्तक शुल्क पहले से जमा ✓',
          suggestedTotal: 0,
          suggestedDiscount: 0,
          suggestedPaid: 0,
          partialNote: '',
        };
      }
      const amt = status.books.isPartial ? status.books.remaining : status.books.standardFee;
      return {
        isLocked: false,
        lockReason: '',
        suggestedTotal: amt,
        suggestedDiscount: 0,
        suggestedPaid: amt,
        partialNote: status.books.isPartial
          ? isEn
            ? `Previously paid ₹${status.books.settled.toLocaleString('en-IN')} • Remaining only ₹${amt.toLocaleString('en-IN')}`
            : `पहले जमा ₹${status.books.settled.toLocaleString('en-IN')} • केवल शेष ₹${amt.toLocaleString('en-IN')}`
          : '',
      };
    }

    if (isExamFeeRecord(feeTypeVal)) {
      const mLow = String(monthVal || '').toLowerCase();
      const isFullYear = /(3x|3×|all\s*3|three\s*term|तीनों\s*टर्म|full\s*year|full\s*session|पूरे\s*साल|remaining\s*terms|बचे\s*हुए)/i.test(mLow);
      const isTwoTerms = !isFullYear && /(2x|2×|2\s*terms?|two\s*terms?|दो\s*टर्म|1st\s*[+&]\s*2nd|2nd\s*[+&]\s*3rd|1st\s*[+&]\s*3rd)/i.test(mLow);
      const isT1 = !isFullYear && /(1st\s*term|1st\s*[+&]|term\s*1|प्रथम|तिमाही)/i.test(mLow);
      const isT2 = !isFullYear && /(2nd\s*term|2nd\s*[+&]|[+&]\s*2nd|term\s*2|half|द्वितीय|अर्धवार्षिक|छमाही)/i.test(mLow);
      const isT3 = !isFullYear && /(3rd\s*term|[+&]\s*3rd|term\s*3|annual|तृतीय|वार्षिक)/i.test(mLow);

      if (status.exam.isFullYearPaid) {
        return {
          isLocked: true,
          lockReason: isEn ? 'Full year exam fee (3×) paid ✓' : 'पूरे साल की परीक्षा फीस (3×) जमा ✓',
          suggestedTotal: 0,
          suggestedDiscount: 0,
          suggestedPaid: 0,
          partialNote: '',
        };
      }

      if (isTwoTerms) {
        const chosenPaidCount =
          (isT1 && status.exam.term1Paid ? 1 : 0) +
          (isT2 && status.exam.term2Paid ? 1 : 0) +
          (isT3 && status.exam.term3Paid ? 1 : 0);
        const totalChosen = (isT1 ? 1 : 0) + (isT2 ? 1 : 0) + (isT3 ? 1 : 0) || 2;

        if (chosenPaidCount >= totalChosen || status.exam.remainingTermsCount === 0) {
          return {
            isLocked: true,
            lockReason: isEn ? 'Both selected terms already paid ✓' : 'ये दोनों टर्म पहले से जमा ✓',
            suggestedTotal: 0,
            suggestedDiscount: 0,
            suggestedPaid: 0,
            partialNote: '',
          };
        }

        const payableTerms = Math.max(1, totalChosen - chosenPaidCount);
        const amt = status.exam.perTermFee * payableTerms;
        return {
          isLocked: false,
          lockReason: '',
          suggestedTotal: amt,
          suggestedDiscount: 0,
          suggestedPaid: amt,
          partialNote:
            chosenPaidCount > 0
              ? isEn
                ? `1 term already paid • Remaining ${payableTerms} term(s) only (₹${amt.toLocaleString('en-IN')})`
                : `1 टर्म पहले से जमा • केवल शेष ${payableTerms} टर्म (₹${amt.toLocaleString('en-IN')})`
              : isEn
              ? `2 terms combined (2 × ₹${status.exam.perTermFee.toLocaleString('en-IN')})`
              : `2 टर्म एक साथ (2 × ₹${status.exam.perTermFee.toLocaleString('en-IN')})`,
        };
      }

      if (isT1 && status.exam.term1Paid) {
        return {
          isLocked: true,
          lockReason: isEn ? '1st Term exam fee already paid ✓' : 'प्रथम टर्म परीक्षा फीस पहले से जमा ✓',
          suggestedTotal: 0,
          suggestedDiscount: 0,
          suggestedPaid: 0,
          partialNote: '',
        };
      }
      if (isT2 && status.exam.term2Paid) {
        return {
          isLocked: true,
          lockReason: isEn ? '2nd Term exam fee already paid ✓' : 'द्वितीय टर्म परीक्षा फीस पहले से जमा ✓',
          suggestedTotal: 0,
          suggestedDiscount: 0,
          suggestedPaid: 0,
          partialNote: '',
        };
      }
      if (isT3 && status.exam.term3Paid) {
        return {
          isLocked: true,
          lockReason: isEn ? '3rd Term exam fee already paid ✓' : 'तृतीय टर्म परीक्षा फीस पहले से जमा ✓',
          suggestedTotal: 0,
          suggestedDiscount: 0,
          suggestedPaid: 0,
          partialNote: '',
        };
      }

      const amt = isFullYear
        ? status.exam.remainingFullYearAmount > 0
          ? status.exam.remainingFullYearAmount
          : status.exam.fullYearFee
        : status.exam.perTermFee;

      return {
        isLocked: false,
        lockReason: '',
        suggestedTotal: amt,
        suggestedDiscount: 0,
        suggestedPaid: amt,
        partialNote:
          isFullYear && status.exam.paidTermsCount > 0
            ? isEn
              ? `${status.exam.paidTermsCount} term(s) paid • ${status.exam.remainingTermsCount} remaining`
              : `${status.exam.paidTermsCount} टर्म जमा • बचे ${status.exam.remainingTermsCount} टर्म`
            : '',
      };
    }

    if (isTuitionFeeRecord(feeTypeVal)) {
      if (isStudentFeeExempt(st)) {
        return {
          isLocked: false,
          lockReason: '',
          suggestedTotal: 0,
          suggestedDiscount: 0,
          suggestedPaid: 0,
          partialNote: '',
        };
      }
      const stdTuition = getStandardFeeAmount(st.Class, 'Monthly Tuition Fee', st as any) || 450;
      const monthlyDisc = Math.min(stdTuition, getStudentMonthlyDiscount(st as any).monthlyDiscount);
      const netTuition = Math.max(0, stdTuition - monthlyDisc);
      return {
        isLocked: false,
        lockReason: '',
        suggestedTotal: stdTuition,
        suggestedDiscount: monthlyDisc,
        suggestedPaid: netTuition,
        partialNote: '',
      };
    }

    const isAdv = feeTypeVal.toLowerCase().includes('advance') || feeTypeVal.includes('अग्रिम');
    const stdAmt = isAdv ? 0 : getStandardFeeAmount(st.Class, feeTypeVal, st as any);
    return {
      isLocked: false,
      lockReason: '',
      suggestedTotal: isAdv ? 0 : stdAmt,
      suggestedDiscount: 0,
      suggestedPaid: isAdv ? 500 : stdAmt,
      partialNote: '',
    };
  };

  // Helper to apply either 1-month tuition (simple single-student default) or total current-month dues
  const applyCollectionScope = (scope: 'monthly' | 'total_due', fam: FamilyFeeSummary | null) => {
    if (!fam) return;
    setCollectionScope(scope);
    const defaultMonth = fam.currentMonth || new Date().toLocaleString('en-US', { month: 'long' });
    const cleanMonth = MONTHS_OPTIONS.includes(defaultMonth) ? defaultMonth : 'April';
    setGlobalFeeType('Monthly Tuition Fee (मासिक शिक्षण शुल्क)');
    setGlobalMonth(scope === 'total_due' ? 'Multi-Month Dues' : cleanMonth);

    const nextRows: Record<string, ChildPaymentRowState> = {};
    fam.members.forEach((m) => {
      const st = m.student;
      const due = m.dueAmount;
      const isExempt = isStudentFeeExempt(st);
      const stdTuition = isExempt
        ? 0
        : (m.metrics.monthlyTuition || getStandardFeeAmount(st.Class, 'Monthly Tuition Fee', st as any) || 450);
      const monthlyDisc = isExempt
        ? 0
        : Math.min(stdTuition, m.metrics.monthlyDiscount ?? getStudentMonthlyDiscount(st as any).monthlyDiscount);
      const netTuition = Math.max(0, stdTuition - monthlyDisc);

      if (scope === 'total_due') {
        const targetAmt = due > 0 ? due : netTuition;
        nextRows[st.Student_ID] = {
          selected: due > 0 || fam.totalDue === 0,
          feeType: 'Monthly Tuition Fee (मासिक शिक्षण शुल्क)',
          month: 'Multi-Month Dues',
          totalAmount: String(targetAmt),
          discountAmount: '0',
          amountPaid: String(targetAmt),
        };
      } else {
        const payAmt = due > 0 && due < netTuition ? due : netTuition;
        const totAmt = due > 0 && due < netTuition ? due : stdTuition;
        const discAmt = due > 0 && due < netTuition ? 0 : monthlyDisc;
        nextRows[st.Student_ID] = {
          selected: netTuition > 0 || due > 0 || fam.totalDue === 0,
          feeType: 'Monthly Tuition Fee (मासिक शिक्षण शुल्क)',
          month: cleanMonth,
          totalAmount: String(totAmt),
          discountAmount: String(discAmt),
          amountPaid: String(payAmt),
        };
      }
    });
    setRowsState(nextRows);
  };

  // Populate child rows whenever activeFamily changes (defaults to simple 1-month fee like single student)
  useEffect(() => {
    if (!isOpen || !activeFamily) return;
    applyCollectionScope('monthly', activeFamily);
  }, [isOpen, activeFamily?.mobileKey, waiverVersion]);

  const handleApplyGlobalFeeType = (newType: string) => {
    setGlobalFeeType(newType);
    const defaultTargetMonth = isExamFeeRecord(newType)
      ? examTermChoice
      : isAdmissionFeeRecord(newType) || isBooksFeeRecord(newType)
      ? 'Full Academic Session'
      : globalMonth;
    if (isExamFeeRecord(newType)) {
      setGlobalMonth(examTermChoice);
    }
    if (!activeFamily) return;
    setRowsState((prev) => {
      const next = { ...prev };
      activeFamily.members.forEach((m) => {
        const st = m.student;
        const cur = next[st.Student_ID];
        if (!cur) return;
        const sugg = computeRowSuggestionForHead(
          st,
          newType,
          defaultTargetMonth,
          memberHeadStatusMap[st.Student_ID]
        );
        next[st.Student_ID] = {
          ...cur,
          selected: !sugg.isLocked,
          feeType: newType,
          month: isExamFeeRecord(newType) ? examTermChoice : cur.month,
          totalAmount: String(sugg.suggestedTotal),
          discountAmount: String(sugg.suggestedDiscount),
          amountPaid: String(sugg.suggestedPaid),
        };
      });
      return next;
    });
  };

  const handleApplyGlobalExamTerm = (termPeriod: string) => {
    setExamTermChoice(termPeriod);
    setGlobalMonth(termPeriod);
    if (!activeFamily) return;
    setRowsState((prev) => {
      const next = { ...prev };
      activeFamily.members.forEach((m) => {
        const st = m.student;
        const cur = next[st.Student_ID];
        if (!cur) return;
        const sugg = computeRowSuggestionForHead(
          st,
          globalFeeType,
          termPeriod,
          memberHeadStatusMap[st.Student_ID]
        );
        next[st.Student_ID] = {
          ...cur,
          selected: !sugg.isLocked,
          feeType: globalFeeType,
          month: termPeriod,
          totalAmount: String(sugg.suggestedTotal),
          discountAmount: '0',
          amountPaid: String(sugg.suggestedPaid),
        };
      });
      return next;
    });
  };

  const handleApplyGlobalMonth = (newMonth: string) => {
    if (isExamFeeRecord(globalFeeType) && EXAM_TERM_OPTIONS.includes(newMonth)) {
      handleApplyGlobalExamTerm(newMonth);
      return;
    }
    setGlobalMonth(newMonth);
    setRowsState((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((id) => {
        next[id] = { ...next[id], month: newMonth };
      });
      return next;
    });
  };

  const handleFillFullDues = () => {
    applyCollectionScope('total_due', activeFamily);
  };

  const handleAutoSplitLumpSum = () => {
    if (!activeFamily) return;
    const lump = Number(lumpSumInput);
    if (!lump || lump <= 0) {
      setErrorMsg(
        isEn
          ? 'Please enter ₹1 or more to auto-split.'
          : 'कृपया ऑटो-बाँटने के लिए ₹1 या उससे अधिक राशि दर्ज करें।'
      );
      return;
    }
    setErrorMsg(null);
    const checkedMembers = activeFamily.members.filter(
      (m) => rowsState[m.student.Student_ID]?.selected !== false
    );
    const targetMembers = checkedMembers.length > 0 ? checkedMembers : activeFamily.members;
    const splitMap = distributeLumpSumAcrossFamily(targetMembers, lump);

    setRowsState((prev) => {
      const next = { ...prev };
      activeFamily.members.forEach((m) => {
        const sId = m.student.Student_ID;
        const alloc = splitMap[sId] || 0;
        const cur = next[sId];
        if (!cur) return;
        next[sId] = {
          ...cur,
          selected: alloc > 0,
          totalAmount: String(alloc),
          amountPaid: String(alloc),
        };
      });
      return next;
    });
  };

  const totals = useMemo(() => {
    if (!activeFamily) {
      return { selectedCount: 0, grandTotal: 0, grandDiscount: 0, grandPaid: 0, remainingDue: 0 };
    }
    let selectedCount = 0;
    let grandTotal = 0;
    let grandDiscount = 0;
    let grandPaid = 0;
    let remainingDue = 0;

    activeFamily.members.forEach((m) => {
      const row = rowsState[m.student.Student_ID];
      const sugg = row
        ? computeRowSuggestionForHead(
            m.student,
            row.feeType,
            row.month,
            memberHeadStatusMap[m.student.Student_ID]
          )
        : null;
      if (!row || !row.selected || sugg?.isLocked) {
        remainingDue += m.dueAmount;
        return;
      }
      selectedCount++;
      const tot = Math.max(0, Number(row.totalAmount) || 0);
      const disc = Math.max(0, Number(row.discountAmount) || 0);
      const paid = Math.max(0, Number(row.amountPaid) || 0);
      grandTotal += tot;
      grandDiscount += disc;
      grandPaid += paid;

      const isTuition = isTuitionFeeRecord(row.feeType);
      const isAdmission = isAdmissionFeeRecord(row.feeType);
      if (isTuition) {
        const alreadyCountedMoDisc =
          collectionScope === 'total_due' ? 0 : (m.metrics.monthlyDiscount || 0);
        const extraDisc = Math.max(0, disc - alreadyCountedMoDisc);
        remainingDue += Math.max(0, m.dueAmount - paid - extraDisc);
      } else if (isAdmission) {
        remainingDue += Math.max(0, m.dueAmount - paid - disc);
      } else {
        const extraHeadBal = Math.max(0, tot - disc - paid);
        remainingDue += m.dueAmount + extraHeadBal;
      }
    });

    return { selectedCount, grandTotal, grandDiscount, grandPaid, remainingDue };
  }, [activeFamily, rowsState, memberHeadStatusMap, collectionScope]);

  const handleSubmitCombined = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!activeFamily) {
      setErrorMsg(
        isEn
          ? 'Please search by mobile number or parent name first.'
          : 'कृपया पहले मोबाइल नंबर या अभिभावक खोजें।'
      );
      return;
    }

    const chosenMembers = activeFamily.members.filter((m) => {
      const r = rowsState[m.student.Student_ID];
      if (!r || !r.selected) return false;
      const sugg = computeRowSuggestionForHead(
        m.student,
        r.feeType,
        r.month,
        memberHeadStatusMap[m.student.Student_ID]
      );
      if (sugg.isLocked) return false;
      return (Number(r.amountPaid) || 0) > 0 || (Number(r.discountAmount) || 0) > 0;
    });

    if (chosenMembers.length === 0) {
      setErrorMsg(
        isEn
          ? 'Please select at least 1 eligible child and enter a payment amount.'
          : 'कृपया कम से कम 1 पात्र बच्चे का चयन करें और उसकी जमा राशि दर्ज करें।'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const batchId = `FAM-${Date.now().toString().slice(-6)}`;
      const savedItems: SavedCombinedReceiptData['items'] = [];

      for (let i = 0; i < chosenMembers.length; i++) {
        const m = chosenMembers[i];
        const row = rowsState[m.student.Student_ID];
        const cleanFeeType = row.feeType.split('(')[0].trim();
        const totalAmt = Math.max(0, Number(row.totalAmount) || 0);
        const discAmt = Math.max(0, Number(row.discountAmount) || 0);
        const paidAmt = Math.max(0, Number(row.amountPaid) || 0);
        const netPay = Math.max(0, totalAmt - discAmt);
        const balAfter = netPay - paidAmt;
        const recNo = `${batchId}-${i + 1}`;
        const isTuition = isTuitionFeeRecord(row.feeType);
        const isAdmission = isAdmissionFeeRecord(row.feeType);
        const alreadyCountedMoDisc =
          isTuition && collectionScope !== 'total_due' ? (m.metrics.monthlyDiscount || 0) : 0;
        const extraDisc = Math.max(0, discAmt - alreadyCountedMoDisc);
        const remainingStudentDue = isTuition || isAdmission
          ? Math.max(0, m.dueAmount - paidAmt - extraDisc)
          : m.dueAmount + Math.max(0, netPay - paidAmt);

        const record: FeeCollectionRecord = {
          Receipt_Number: recNo,
          Student_ID: String(m.student.Student_ID || '').trim(),
          Date: date,
          Fee_Type: cleanFeeType,
          Month: row.month,
          Total_Amount: totalAmt,
          Discount_Amount: discAmt,
          Net_Payable: netPay,
          Amount_Paid: paidAmt,
          Balance_Amount: balAfter,
          Payment_Mode: paymentMode,
          Received_By: receivedBy.trim() || managerName,
          Notes:
            notes.trim() ||
            `Family Combined Receipt (${batchId} • ${chosenMembers.length} Children)`,
        };

        await onAddFeeRecord(record, false);
        savedItems.push({
          student: m.student,
          feeType: cleanFeeType,
          month: row.month,
          receiptNumber: recNo,
          totalAmount: totalAmt,
          discount: discAmt,
          amountPaid: paidAmt,
          remainingBalance: remainingStudentDue,
        });
      }

      if (sendWhatsappOnSave && activeFamily.displayMobile !== 'N/A') {
        const waMsg = buildFamilyWhatsappPaymentReceipt({
          family: activeFamily,
          date,
          paymentMode,
          receivedBy: receivedBy.trim() || managerName,
          paidItems: savedItems,
          getClassName,
        });
        openWhatsappAlert(activeFamily.displayMobile, waMsg, {
          alertType: 'Fee Due Reminder',
          recipientType: 'Parent',
          recipientId: activeFamily.mobileKey,
          recipientName: activeFamily.fatherName,
          classOrRole: `${savedItems.length} Children`,
          amount: totals.grandPaid,
          sentBy: receivedBy.trim() || managerName,
        });
      }

      setSavedReceipt({
        family: activeFamily,
        batchReceiptId: batchId,
        date,
        paymentMode,
        receivedBy: receivedBy.trim() || managerName,
        notes: notes.trim(),
        items: savedItems,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || (isEn ? 'Failed to save combined family fee.' : 'संयुक्त फीस सेव करने में त्रुटि हुई।'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePrintCombinedReceipt = () => {
    document.body.classList.add('printing-family-receipt');
    const cleanup = () => {
      document.body.classList.remove('printing-family-receipt');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1200);
    }, 60);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-start justify-center p-3 sm:p-4 backdrop-blur-xs animate-fadeIn overflow-y-auto">
      <div className="bg-white rounded-3xl max-w-4xl w-full overflow-hidden shadow-2xl border border-slate-200 my-auto max-h-[95vh] flex flex-col">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0c2340] via-[#10316b] to-[#0c2340] px-5 py-4 text-white flex items-center justify-between shrink-0 no-print">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center text-lg font-black shadow-sm">
              <i className="fa-solid fa-people-roof"></i>
            </div>
            <div>
              <h3 className="text-base font-black text-amber-300 leading-tight">
                {savedReceipt
                  ? isEn
                    ? 'Combined Family Fee Receipt'
                    : 'संयुक्त पारिवारिक फीस रसीद'
                  : isEn
                  ? 'Family Fee Counter (Collect by Mobile Number)'
                  : 'मोबाइल नंबर से सभी बच्चों की एक जगह फीस जमा'}
              </h3>
              <p className="text-[11px] text-slate-300">
                {isEn
                  ? 'Collect fees for one, selected, or all children in a family from a single screen and print a combined receipt'
                  : 'एक ही स्क्रीन से परिवार के किसी एक, चुनिंदा या सभी बच्चों की फीस जमा करें व संयुक्त रसीद प्रिंट करें'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-sm cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* BODY */}
        <div className="p-5 overflow-y-auto flex-1 space-y-5 text-slate-800">
          {savedReceipt ? (
            /* PRINTABLE COMBINED FAMILY RECEIPT VIEW */
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-950 text-xs font-bold flex flex-wrap items-center justify-between gap-2 no-print">
                <div className="flex items-center gap-2">
                  <i className="fa-solid fa-circle-check text-emerald-600 text-base"></i>
                  <span>
                    {isEn
                      ? `Success! Total ₹${savedReceipt.items.reduce((s, i) => s + i.amountPaid, 0).toLocaleString('en-IN')} collected for ${savedReceipt.items.length} child(ren) and saved to records & Google Sheet.`
                      : `सफलता! ${savedReceipt.items.length} बच्चों की कुल ₹${savedReceipt.items.reduce((s, i) => s + i.amountPaid, 0).toLocaleString('en-IN')} फीस रिकॉर्ड व Google Sheet में दर्ज हो गई है।`}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePrintCombinedReceipt}
                    className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <i className="fa-solid fa-print"></i>
                    <span>{isEn ? 'Print Combined Receipt' : 'संयुक्त रसीद प्रिंट करें'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const waMsg = buildFamilyWhatsappPaymentReceipt({
                        family: savedReceipt.family,
                        date: savedReceipt.date,
                        paymentMode: savedReceipt.paymentMode,
                        receivedBy: savedReceipt.receivedBy,
                        paidItems: savedReceipt.items,
                        getClassName,
                      });
                      openWhatsappAlert(savedReceipt.family.displayMobile, waMsg, {
                        alertType: 'Fee Due Reminder',
                        recipientType: 'Parent',
                        recipientId: savedReceipt.family.mobileKey,
                        recipientName: savedReceipt.family.fatherName,
                        classOrRole: `${savedItemsCount(savedReceipt)} Children`,
                        amount: savedReceipt.items.reduce((s, i) => s + i.amountPaid, 0),
                        sentBy: savedReceipt.receivedBy,
                      });
                    }}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <i className="fa-brands fa-whatsapp text-sm"></i>
                    <span>{isEn ? 'Send WhatsApp Receipt' : 'WhatsApp रसीद भेजें'}</span>
                  </button>
                </div>
              </div>

              {/* Printable Sheet */}
              <div
                id="printable-family-receipt-sheet"
                className="bg-white border-2 border-[#0c2340] rounded-2xl p-6 space-y-5 shadow-sm"
              >
                <div className="border-b-2 border-[#0c2340] pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-[10px] font-black uppercase tracking-widest text-amber-700">
                      {isEn ? 'OFFICIAL COMBINED FAMILY FEE RECEIPT' : 'आधिकारिक संयुक्त पारिवारिक शुल्क रसीद'}
                    </div>
                    <h2 className="text-xl font-black text-[#0c2340]">{getSchoolConfig().schoolName}</h2>
                    <p className="text-xs text-slate-600">
                      {isEn ? 'Combined Family Fee Receipt • Batch ID: ' : 'संयुक्त पारिवारिक शुल्क रसीद • बैच सं: '}
                      <span className="font-mono font-bold">#{savedReceipt.batchReceiptId}</span>
                    </p>
                  </div>
                  <div className="text-left sm:text-right text-xs space-y-0.5">
                    <div>
                      {isEn ? 'Date' : 'दिनांक'}: <strong>{savedReceipt.date}</strong>
                    </div>
                    <div>
                      {isEn ? 'Payment Mode' : 'भुगतान माध्यम'}: <strong>{formatPayModeLabel(savedReceipt.paymentMode, isEn)}</strong>
                    </div>
                    <div>
                      {isEn ? 'Received By' : 'प्राप्तकर्ता'}: <strong>{savedReceipt.receivedBy}</strong>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[10px]">{isEn ? 'Parent / Father Name' : 'अभिभावक / पिता का नाम'}</span>
                    <strong className="text-slate-900 text-sm">{savedReceipt.family.fatherName}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">{isEn ? 'Registered Mobile Number' : 'पंजीकृत मोबाइल नंबर'}</span>
                    <strong className="font-mono text-slate-900 text-sm">{savedReceipt.family.displayMobile}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">{isEn ? 'Children Included' : 'शामिल बच्चे'}</span>
                    <strong className="text-slate-900 text-sm">
                      {savedReceipt.items.length} {isEn ? 'Student(s)' : 'छात्र'}
                    </strong>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-300">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#0c2340] text-amber-300 uppercase text-[10px]">
                      <tr>
                        <th className="px-3 py-2.5">{isEn ? 'Receipt No.' : 'रसीद सं.'}</th>
                        <th className="px-3 py-2.5">{isEn ? 'Student & Class' : 'छात्र व कक्षा'}</th>
                        <th className="px-3 py-2.5">{isEn ? 'Head & Period' : 'मद व माह'}</th>
                        <th className="px-3 py-2.5 text-right">{isEn ? 'Payable ₹' : 'देय ₹'}</th>
                        <th className="px-3 py-2.5 text-right">{isEn ? 'Discount ₹' : 'छूट ₹'}</th>
                        <th className="px-3 py-2.5 text-right">{isEn ? 'Paid ₹' : 'जमा ₹'}</th>
                        <th className="px-3 py-2.5 text-right">{isEn ? 'Balance ₹' : 'शेष ₹'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {savedReceipt.items.map((it) => (
                        <tr key={it.receiptNumber}>
                          <td className="px-3 py-2.5 font-mono font-bold text-blue-950">#{it.receiptNumber}</td>
                          <td className="px-3 py-2.5">
                            <div className="font-bold text-slate-900">{it.student.Student_Name}</div>
                            <div className="text-[10px] text-slate-500">
                              {getClassName(it.student.Class)} • ID: {it.student.Student_ID}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-slate-700">
                            <div>{formatFeeTypeLabel(it.feeType, isEn)}</div>
                            <div className="text-[10px] text-slate-500">{formatPeriodLabel(it.month, isEn)}</div>
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">₹{it.totalAmount.toLocaleString('en-IN')}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-amber-700">
                            {it.discount > 0 ? `-₹${it.discount.toLocaleString('en-IN')}` : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums font-black text-emerald-700">
                            ₹{it.amountPaid.toLocaleString('en-IN')}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums font-bold text-rose-700">
                            ₹{it.remainingBalance.toLocaleString('en-IN')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-100 font-black text-slate-900 border-t-2 border-slate-300">
                      <tr>
                        <td colSpan={4} className="px-3 py-2.5 text-right">
                          {isEn ? 'GRAND TOTAL:' : 'कुल योग:'}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-amber-800">
                          ₹{savedReceipt.items.reduce((s, i) => s + i.discount, 0).toLocaleString('en-IN')}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-emerald-800 text-sm">
                          ₹{savedReceipt.items.reduce((s, i) => s + i.amountPaid, 0).toLocaleString('en-IN')}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-rose-800">
                          ₹{savedReceipt.items.reduce((s, i) => s + i.remainingBalance, 0).toLocaleString('en-IN')}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {savedReceipt.notes && (
                  <div className="text-xs text-slate-600 bg-slate-50 px-3 py-2 rounded-lg border border-slate-200">
                    <strong>{isEn ? 'Notes / Remarks:' : 'नोट / टिप्पणी:'}</strong> {savedReceipt.notes}
                  </div>
                )}

                <div className="flex items-center justify-between pt-4 border-t border-dashed border-slate-300 text-[11px] text-slate-500">
                  <span>
                    {isEn
                      ? 'Note: This digital combined fee receipt has been saved in school records.'
                      : 'नोट: यह डिजिटल संयुक्त शुल्क रसीद विद्यालय रिकॉर्ड में सुरक्षित कर ली गई है।'}
                  </span>
                  <span className="font-bold text-slate-800">
                    {isEn ? `Signature (${savedReceipt.receivedBy})` : `हस्ताक्षर (${savedReceipt.receivedBy})`}
                  </span>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 no-print">
                <button
                  type="button"
                  onClick={() => setSavedReceipt(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer"
                >
                  {isEn ? 'Collect for Another Family' : 'एक और परिवार की फीस जमा करें'}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-black text-xs cursor-pointer"
                >
                  {isEn ? 'Done' : 'बंद करें'}
                </button>
              </div>
            </div>
          ) : (
            /* COLLECTION FORM */
            <form onSubmit={handleSubmitCombined} className="space-y-4">
              {errorMsg && (
                <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-rose-900 text-xs font-bold flex items-center gap-2">
                  <i className="fa-solid fa-circle-exclamation text-rose-600"></i>
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Search / Switch Family by Mobile Number */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
                <label className="block text-xs font-black text-slate-800">
                  {isEn
                    ? '📱 Search Parent Mobile Number, Father Name, or Student:'
                    : '📱 अभिभावक का मोबाइल नंबर, पिता का नाम या छात्र खोजें:'}
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={mobileSearch}
                    onChange={(e) => {
                      setMobileSearch(e.target.value);
                      setActiveFamilyKey('');
                    }}
                    placeholder={
                      isEn
                        ? '10-digit mobile number (e.g. 9876543210), father or student name...'
                        : '10 अंकों का मोबाइल नंबर (उदा. 9876543210), पिता या छात्र का नाम...'
                    }
                    className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold outline-none focus:border-blue-900"
                  />
                  {mobileSearch.trim() && matchingFamilies.length > 1 && (
                    <select
                      value={activeFamily?.mobileKey || ''}
                      onChange={(e) => setActiveFamilyKey(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold outline-none"
                    >
                      {matchingFamilies.slice(0, 15).map((f) => (
                        <option key={f.mobileKey} value={f.mobileKey}>
                          {isEn
                            ? `${f.fatherName} (${f.displayMobile}) — ${f.members.length} children • Due ₹${f.totalDue}`
                            : `${f.fatherName} (${f.displayMobile}) — ${f.members.length} बच्चे • बकाया ₹${f.totalDue}`}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              {activeFamily ? (
                <>
                  {/* Family Overview Banner (Simple Single-Student-Style Current Month Summary) */}
                  <div className="rounded-2xl bg-gradient-to-r from-indigo-50 via-blue-50 to-emerald-50 border border-indigo-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded-full bg-[#0c2340] text-amber-300 text-[10px] font-black">
                          {isEn
                            ? `${activeFamily.members.length} children linked`
                            : `${activeFamily.members.length} बच्चे जुड़े हैं`}
                        </span>
                        <span className="font-mono text-xs font-bold text-indigo-900">
                          📱 {activeFamily.displayMobile}
                        </span>
                        {activeFamily.totalNetMonthlyTuition > 0 && (
                          <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 text-[10px] font-bold">
                            {isEn
                              ? `Monthly Tuition Total: ₹${activeFamily.totalNetMonthlyTuition.toLocaleString('en-IN')}/mo`
                              : `मासिक ट्यूशन कुल: ₹${activeFamily.totalNetMonthlyTuition.toLocaleString('en-IN')}/माह`}
                            {activeFamily.totalMonthlyDiscount > 0 && (
                              <span className="text-amber-800 ml-1">
                                ({isEn ? 'Disc' : 'छूट'} -₹{activeFamily.totalMonthlyDiscount})
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                      <h4 className="font-black text-slate-900 text-base">
                        {isEn ? 'Parent' : 'अभिभावक'}: {activeFamily.fatherName}
                      </h4>
                      <p className="text-[11px] text-slate-700 font-medium">
                        {isEn
                          ? `Session Payable (till ${formatPeriodLabel(activeFamily.currentMonth, true)}): `
                          : `सत्र देय (${formatPeriodLabel(activeFamily.currentMonth, false)} तक): `}
                        <strong className="text-slate-900">₹{activeFamily.totalBilled.toLocaleString('en-IN')}</strong>
                        {' '}• {isEn ? 'Total Paid' : 'कुल जमा'}:{' '}
                        <strong className="text-emerald-700">₹{activeFamily.totalPaid.toLocaleString('en-IN')}</strong>
                        {activeFamily.totalDiscount > 0 && (
                          <>
                            {' '}• {isEn ? 'Discount' : 'छूट'}:{' '}
                            <strong className="text-amber-700">-₹{activeFamily.totalDiscount.toLocaleString('en-IN')}</strong>
                          </>
                        )}
                      </p>
                    </div>

                    <div className="bg-white rounded-xl px-4 py-2.5 border border-rose-200 text-right shrink-0">
                      <span className="text-[10px] text-slate-500 font-bold block">
                        {isEn
                          ? `Current Due (till ${formatPeriodLabel(activeFamily.currentMonth, true)})`
                          : `वर्तमान बकाया (${formatPeriodLabel(activeFamily.currentMonth, false)} तक)`}
                      </span>
                      <span className={`text-xl font-black tabular-nums ${activeFamily.totalDue > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                        ₹{activeFamily.totalDue.toLocaleString('en-IN')}
                      </span>
                    </div>
                  </div>

                  {/* Simple Quick Mode Switcher (1 Month vs Total Current Dues + Optional Lump-Sum Split) */}
                  <div className="bg-amber-50/90 border border-amber-300 rounded-2xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => applyCollectionScope('monthly', activeFamily)}
                        className={`px-3 py-2 rounded-xl text-xs font-black border cursor-pointer transition-colors ${
                          collectionScope === 'monthly'
                            ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                            : 'bg-white text-slate-800 border-amber-300 hover:bg-amber-100'
                        }`}
                      >
                        {isEn
                          ? `1 Month Fee (${formatPeriodLabel(activeFamily.currentMonth, true)}: ₹${activeFamily.totalNetMonthlyTuition.toLocaleString('en-IN')})`
                          : `1 माह की फीस (${formatPeriodLabel(activeFamily.currentMonth, false)}: ₹${activeFamily.totalNetMonthlyTuition.toLocaleString('en-IN')})`}
                      </button>
                      <button
                        type="button"
                        onClick={handleFillFullDues}
                        className={`px-3 py-2 rounded-xl text-xs font-black border cursor-pointer transition-colors ${
                          collectionScope === 'total_due'
                            ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                            : 'bg-white text-amber-950 border-amber-300 hover:bg-amber-100'
                        }`}
                      >
                        {isEn
                          ? `Total Due (till ${formatPeriodLabel(activeFamily.currentMonth, true)}: ₹${activeFamily.totalDue.toLocaleString('en-IN')})`
                          : `कुल बकाया (${formatPeriodLabel(activeFamily.currentMonth, false)} तक: ₹${activeFamily.totalDue.toLocaleString('en-IN')})`}
                      </button>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="number"
                        min="0"
                        value={lumpSumInput}
                        onChange={(e) => setLumpSumInput(e.target.value)}
                        placeholder={isEn ? 'Lump Sum ₹ (e.g. 1500)' : 'एकमुश्त ₹ (जैसे 1500)'}
                        className="w-36 px-3 py-2 rounded-xl border border-amber-400 bg-white font-bold text-xs text-slate-900 outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleAutoSplitLumpSum}
                        className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs cursor-pointer shadow-2xs"
                      >
                        {isEn ? 'Auto Split' : 'ऑटो बाँटें'}
                      </button>
                    </div>
                  </div>

                  {/* Shared Metadata Row */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isEn ? 'Date' : 'दिनांक'}</label>
                      <input
                        type="date"
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-300 outline-none focus:border-blue-900"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isEn ? 'Payment Mode' : 'भुगतान माध्यम'}</label>
                      <select
                        value={paymentMode}
                        onChange={(e) => setPaymentMode(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold outline-none"
                      >
                        <option value="Cash">{isEn ? 'Cash' : 'नकद'}</option>
                        <option value="UPI / Online">{isEn ? 'UPI / Online' : 'यूपीआई / ऑनलाइन'}</option>
                        <option value="Bank Transfer">{isEn ? 'Bank Transfer' : 'बैंक ट्रांसफर'}</option>
                        <option value="Cheque">{isEn ? 'Cheque' : 'चेक'}</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isEn ? 'Fee Head (All)' : 'सभी बच्चों की मद'}</label>
                      <select
                        value={globalFeeType}
                        onChange={(e) => handleApplyGlobalFeeType(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold outline-none"
                      >
                        {FEE_TYPES.map((ft) => (
                          <option key={ft} value={ft}>
                            {formatFeeTypeLabel(ft, isEn)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isEn ? 'Month / Period' : 'माह / अवधि'}</label>
                      <select
                        value={globalMonth}
                        onChange={(e) => handleApplyGlobalMonth(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold outline-none"
                      >
                        {MONTHS_OPTIONS.map((m) => (
                          <option key={m} value={m}>
                            {formatPeriodLabel(m, isEn)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isEn ? 'Received By' : 'प्राप्तकर्ता'}</label>
                      <input
                        type="text"
                        value={receivedBy}
                        onChange={(e) => setReceivedBy(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-300 outline-none"
                      />
                    </div>
                  </div>

                  {/* Option A Global Exam Term Switcher when Examination Fee is selected */}
                  {isExamFeeRecord(globalFeeType) && (
                    <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-black text-indigo-950 flex items-center gap-1.5">
                          <i className="fa-solid fa-file-signature text-indigo-600"></i>
                          <span>
                            {isEn
                              ? 'Select exam term for all children (1×, 2× two terms, or 3× full year)'
                              : 'सभी बच्चों के लिए परीक्षा टर्म चुनें (1×, 2× दो टर्म, या 3× पूरे साल)'}
                          </span>
                        </span>
                        <span className="text-[10px] font-semibold text-indigo-800">
                          {isEn
                            ? 'Children who already paid this term or 3× exam fee are auto-locked/adjusted ✓'
                            : 'जिन बच्चों की यह टर्म या 3× परीक्षा फीस पहले से जमा है वे अपने-आप लॉक/समायोजित हो जाएंगे ✓'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {[
                          { label: isEn ? '1st Term (1×)' : 'प्रथम टर्म (1×)', period: EXAM_TERM_OPTIONS[0] },
                          { label: isEn ? '2nd Term (1×)' : 'द्वितीय टर्म (1×)', period: EXAM_TERM_OPTIONS[1] },
                          { label: isEn ? '3rd / Annual (1×)' : 'तृतीय / वार्षिक (1×)', period: EXAM_TERM_OPTIONS[2] },
                          { label: isEn ? '1st + 2nd Term (2×)' : '1st + 2nd टर्म (2×)', period: EXAM_TERM_OPTIONS[3] },
                          { label: isEn ? '2nd + 3rd Term (2×)' : '2nd + 3rd टर्म (2×)', period: EXAM_TERM_OPTIONS[4] },
                          { label: isEn ? 'All 3 Terms (3×)' : 'तीनों टर्म एक साथ (3×)', period: EXAM_TERM_OPTIONS[6] },
                        ].map((opt) => (
                          <button
                            key={opt.period}
                            type="button"
                            onClick={() => handleApplyGlobalExamTerm(opt.period)}
                            className={`px-3 py-2 rounded-xl text-xs font-black border cursor-pointer transition-all ${
                              examTermChoice === opt.period
                                ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                                : 'bg-white text-slate-800 border-indigo-200 hover:border-indigo-400'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Multi-Child Editable Breakdown */}
                  <div className="space-y-2.5">
                    {activeFamily.members.map((m) => {
                      const st = m.student;
                      const hs = memberHeadStatusMap[st.Student_ID];
                      const row = rowsState[st.Student_ID] || {
                        selected: true,
                        feeType: globalFeeType,
                        month: globalMonth,
                        totalAmount: String(m.dueAmount),
                        discountAmount: '0',
                        amountPaid: String(m.dueAmount),
                      };
                      const rowSugg = computeRowSuggestionForHead(st, row.feeType, row.month, hs);
                      const isRowLocked = rowSugg.isLocked;
                      const paidNum = Math.max(0, Number(row.amountPaid) || 0);
                      const discNum = Math.max(0, Number(row.discountAmount) || 0);
                      const totNum = Math.max(0, Number(row.totalAmount) || 0);
                      const isTuition = isTuitionFeeRecord(row.feeType);
                      const isAdmission = isAdmissionFeeRecord(row.feeType);
                      const alreadyCountedMoDisc =
                        isTuition && collectionScope !== 'total_due' ? (m.metrics.monthlyDiscount || 0) : 0;
                      const extraDisc = Math.max(0, discNum - alreadyCountedMoDisc);
                      const balAfter = isTuition || isAdmission
                        ? Math.max(0, m.dueAmount - paidNum - extraDisc)
                        : m.dueAmount + Math.max(0, totNum - discNum - paidNum);
                      const childMoDisc = isStudentFeeExempt(st) ? 0 : (m.metrics.monthlyDiscount || 0);

                      return (
                        <div
                          key={st.Student_ID}
                          className={`p-3.5 rounded-2xl border transition-all ${
                            isRowLocked
                              ? 'bg-emerald-50/40 border-emerald-300 opacity-85'
                              : row.selected
                              ? 'bg-white border-blue-300 shadow-xs'
                              : 'bg-slate-50 border-slate-200 opacity-70'
                          }`}
                        >
                          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                            {/* Left: Checkbox + Child Info */}
                            <label className={`flex items-start gap-2.5 min-w-0 flex-1 ${isRowLocked ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                              <input
                                type="checkbox"
                                checked={row.selected && !isRowLocked}
                                disabled={isRowLocked}
                                onChange={(e) =>
                                  setRowsState((prev) => ({
                                    ...prev,
                                    [st.Student_ID]: { ...row, selected: e.target.checked },
                                  }))
                                }
                                className="mt-1 w-4 h-4 accent-[#0c2340] rounded cursor-pointer disabled:cursor-not-allowed"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-black text-slate-900 text-sm">{st.Student_Name}</span>
                                  <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 text-[10px] font-bold">
                                    {getClassName(st.Class)}
                                  </span>
                                  <span className="font-mono text-[10px] text-slate-500">ID: {st.Student_ID}</span>
                                  {childMoDisc > 0 && (
                                    <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">
                                      {isEn
                                        ? `🎁 ₹${childMoDisc}/mo discount (Net ₹${m.metrics.netMonthlyTuition})`
                                        : `🎁 ₹${childMoDisc}/माह छूट (नेट ₹${m.metrics.netMonthlyTuition})`}
                                    </span>
                                  )}
                                  {isRowLocked && (
                                    <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-400 text-[10px] font-black inline-flex items-center gap-1">
                                      <i className="fa-solid fa-lock text-[9px]"></i>
                                      <span>{rowSugg.lockReason}</span>
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1">
                                  <span>
                                    {isEn
                                      ? `Session (till ${formatPeriodLabel(m.currentMonth, true)}): `
                                      : `सत्र (${formatPeriodLabel(m.currentMonth, false)} तक): `}
                                    <strong>₹{m.metrics.totalSessionFee.toLocaleString('en-IN')}</strong>
                                    <span className="text-slate-500">
                                      {' '}({m.elapsedMonths} {isEn ? 'mo' : 'माह'} × ₹{(m.metrics.monthlyTuition || 0).toLocaleString('en-IN')}
                                      {childMoDisc > 0 ? ` - ${isEn ? 'Disc' : 'छूट'} ₹${(childMoDisc * m.elapsedMonths).toLocaleString('en-IN')}` : ''}
                                      {(m.metrics.admissionFee || 0) > 0 ? ` + ${isEn ? 'Adm' : 'प्रवेश'} ₹${m.metrics.admissionFee!.toLocaleString('en-IN')}` : ''}
                                      {(m.metrics.otherBilledFees || 0) > 0 ? ` + ${isEn ? 'Other' : 'अन्य'} ₹${m.metrics.otherBilledFees!.toLocaleString('en-IN')}` : ''})
                                    </span>
                                  </span>
                                  <span>·</span>
                                  <span className="text-emerald-700 font-bold">
                                    {isEn ? 'Paid' : 'जमा'}: ₹{m.metrics.totalPaid.toLocaleString('en-IN')}
                                  </span>
                                  <span>·</span>
                                  <span>
                                    {isEn ? 'Due' : 'बकाया'}:{' '}
                                    <strong className={m.dueAmount > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                                      ₹{m.dueAmount.toLocaleString('en-IN')}
                                    </strong>
                                  </span>
                                </div>
                                {rowSugg.partialNote && !isRowLocked && (
                                  <div className="text-[10px] font-bold text-amber-800 mt-0.5">
                                    ℹ️ {rowSugg.partialNote}
                                  </div>
                                )}
                              </div>
                            </label>

                            {/* Right: Inputs */}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end text-xs">
                              <div>
                                <span className="block text-[10px] font-bold text-slate-500 mb-0.5">
                                  {isEn ? 'Fee Head' : 'मद'}
                                </span>
                                <select
                                  disabled={!row.selected && !isRowLocked}
                                  value={row.feeType}
                                  onChange={(e) => {
                                    const newType = e.target.value;
                                    const nextMonth = isExamFeeRecord(newType)
                                      ? EXAM_TERM_OPTIONS.includes(row.month)
                                        ? row.month
                                        : examTermChoice
                                      : row.month;
                                    const sugg = computeRowSuggestionForHead(st, newType, nextMonth, hs);
                                    setRowsState((prev) => ({
                                      ...prev,
                                      [st.Student_ID]: {
                                        ...row,
                                        selected: !sugg.isLocked,
                                        feeType: newType,
                                        month: nextMonth,
                                        totalAmount: String(sugg.suggestedTotal),
                                        discountAmount: String(sugg.suggestedDiscount),
                                        amountPaid: String(sugg.suggestedPaid),
                                      },
                                    }));
                                  }}
                                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold"
                                >
                                  {FEE_TYPES.map((ft) => {
                                    const lockLabel =
                                      (isAdmissionFeeRecord(ft) && hs?.admission.isPaid) ||
                                      (isBooksFeeRecord(ft) && hs?.books.isPaid) ||
                                      (isExamFeeRecord(ft) && hs?.exam.isFullYearPaid)
                                        ? isEn
                                          ? ' (Paid ✓)'
                                          : ' (जमा ✓)'
                                        : '';
                                    return (
                                      <option key={ft} value={ft}>
                                        {formatFeeTypeLabel(ft, isEn)}{lockLabel}
                                      </option>
                                    );
                                  })}
                                </select>
                              </div>
                              <div>
                                <span className="block text-[10px] font-bold text-slate-500 mb-0.5">
                                  {isEn ? 'Discount ₹' : 'छूट ₹'}
                                </span>
                                <input
                                  type="number"
                                  min="0"
                                  disabled={!row.selected || isRowLocked}
                                  value={row.discountAmount}
                                  onChange={(e) =>
                                    setRowsState((prev) => ({
                                      ...prev,
                                      [st.Student_ID]: { ...row, discountAmount: e.target.value },
                                    }))
                                  }
                                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-bold text-amber-800 disabled:bg-slate-100"
                                />
                              </div>
                              <div>
                                <span className="block text-[10px] font-bold text-slate-500 mb-0.5">
                                  {isEn ? 'Paid ₹ *' : 'जमा ₹ *'}
                                </span>
                                <input
                                  type="number"
                                  min="0"
                                  disabled={!row.selected || isRowLocked}
                                  value={row.amountPaid}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setRowsState((prev) => ({
                                      ...prev,
                                      [st.Student_ID]: {
                                        ...row,
                                        amountPaid: val,
                                        totalAmount: collectionScope === 'total_due' ? String((Number(val) || 0) + (Number(row.discountAmount) || 0)) : row.totalAmount,
                                      },
                                    }));
                                  }}
                                  className="w-full px-2.5 py-1.5 rounded-lg border-2 border-emerald-500 bg-emerald-50/40 font-black text-emerald-900 disabled:bg-slate-100 disabled:border-slate-200"
                                />
                              </div>
                              <div className="text-right">
                                <span className="block text-[10px] font-bold text-slate-500">
                                  {isEn ? 'New Balance' : 'नया शेष'}
                                </span>
                                <span
                                  className={`font-black text-xs ${
                                    balAfter > 0 ? 'text-rose-700' : 'text-emerald-700'
                                  }`}
                                >
                                  ₹{balAfter.toLocaleString('en-IN')}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Notes & WhatsApp Toggle */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center pt-1">
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={
                        isEn
                          ? 'Combined receipt note / remarks (Optional)...'
                          : 'संयुक्त रसीद टिप्पणी / नोट (वैकल्पिक)...'
                      }
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-blue-900"
                    />
                    <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sendWhatsappOnSave}
                        onChange={(e) => setSendWhatsappOnSave(e.target.checked)}
                        className="w-4 h-4 accent-emerald-600 rounded"
                      />
                      <span>
                        {isEn
                          ? 'Send combined WhatsApp receipt to parent on save'
                          : 'सेव करते ही अभिभावक को संयुक्त WhatsApp रसीद भेजें'}
                      </span>
                    </label>
                  </div>

                  {/* Grand Total Summary & Submit Bar */}
                  <div className="bg-[#0c2340] text-white rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <div>
                        <span className="text-slate-300 block text-[10px]">
                          {isEn ? 'Selected Children' : 'चुने गए बच्चे'}
                        </span>
                        <strong className="text-amber-300 text-base">{totals.selectedCount}</strong>
                      </div>
                      <div>
                        <span className="text-slate-300 block text-[10px]">
                          {isEn ? 'Total Paid Amount' : 'कुल जमा राशि'}
                        </span>
                        <strong className="text-emerald-300 text-lg tabular-nums">
                          ₹{totals.grandPaid.toLocaleString('en-IN')}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-300 block text-[10px]">
                          {isEn ? 'Remaining Family Due' : 'बचा पारिवारिक बकाया'}
                        </span>
                        <strong className="text-rose-300 text-base tabular-nums">
                          ₹{totals.remainingDue.toLocaleString('en-IN')}
                        </strong>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isSubmitting || totals.selectedCount === 0}
                      className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-black text-xs flex items-center justify-center gap-2 shadow-md cursor-pointer disabled:opacity-50"
                    >
                      <i className={`fa-solid ${isSubmitting ? 'fa-spinner fa-spin' : 'fa-check-double'}`}></i>
                      <span>
                        {isSubmitting
                          ? isEn
                            ? 'Saving all receipts...'
                            : 'सभी रसीदें सेव हो रही हैं...'
                          : isEn
                          ? `Collect ₹${totals.grandPaid.toLocaleString('en-IN')} & Generate Receipt`
                          : `₹${totals.grandPaid.toLocaleString('en-IN')} जमा करें व संयुक्त रसीद बनाएँ`}
                      </span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="p-10 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-300 text-xs text-slate-500">
                  {isEn
                    ? 'Enter a mobile number, father name, or student name above to search a family.'
                    : 'ऊपर मोबाइल नंबर, पिता का नाम या छात्र का नाम डालकर परिवार खोजें।'}
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

function savedItemsCount(r: SavedCombinedReceiptData): number {
  return r.items.length;
}
