import React, { useState, useMemo, useRef, useEffect } from 'react';
import { getLocalDateYMD } from '../utils/localTime';
import { getSchoolConfig } from '../config/schoolConfig';
import { EVS_CLOSE_OVERLAY_EVENT } from '../utils/backNavigation';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
} from 'recharts';
import { StudentRecordForScan } from './StudentQRScannerModal';
import { FeeCollectionRecord } from './AddFeeModal';
import { OfficialFeeReceiptModal } from './OfficialFeeReceiptModal';
import { FeeMasterModal } from './FeeMasterModal';
import { FamilyFeeCollectionModal } from './FamilyFeeCollectionModal';
import { ClassFeeRegisterView, RegisterFilterMode } from './ClassFeeRegisterView';
import { ManagerFeePromisesView } from './ManagerFeePromisesView';
import { FeePromiseRecord, FeeRecoverySnapshot, SchoolUser, Student, UpiPaymentRequest, UpiSettings } from '../types';
import { getEffectivePromiseState } from '../utils/feePromiseHelper';
import { lazyWithRetry } from '../utils/lazyRetry';
import { loadLocalFeeRecoverySnapshot } from '../utils/feeRecoveryHelper';
import {
  computeStudentFeeMetrics,
  computeSchoolFeeTotals,
  computeReceiptBalance,
  calculateStudentSummary,
  isStudentFeeExempt,
  computeWaivedStudentsSummary,
  computeDiscountedStudentsSummary,
  computeCurrentMonthFeeTriggerSummary,
  getStudentHeadPaymentStatus,
  isAdmissionFeeRecord,
  isReversedFeeRecord,
} from '../utils/feeCalculation';

const FeeRecoveryWorkspace = lazyWithRetry(() =>
  import('./FeeRecoveryWorkspace').then((m) => ({ default: m.FeeRecoveryWorkspace }))
);
import {
  buildFamilyGroups,
  buildFamilyWhatsappDueReminder,
  FamilyFeeSummary,
} from '../utils/familyFeeHelper';
import {
  APPS_SCRIPT_FEE_CODE,
  FREE_STUDENTS_UPDATED_EVENT,
  FEE_MASTER_UPDATED_EVENT,
  tagStudentWaiver,
  tagStudentMonthlyDiscount,
  getStudentMonthlyDiscount,
  getStandardFeeAmount,
  isFreeStudent,
  syncFeeWaiversWithServer,
} from '../utils/feeMaster';
import {
  DEFAULT_UPI_SETTINGS,
  loadLocalUpiSettings,
  fetchUpiSettingsFromServer,
  saveUpiSettingsToServer,
  fetchUpiPaymentsFromServer,
  verifyUpiPaymentOnServer,
  subscribeUpiUpdates,
  compressReceiptImageFile,
  syncAllUpiBackupToSheet,
} from '../utils/upiFeeHelper';
import { openWhatsappAlert, buildFeeDueReminderMessage } from '../utils/whatsappReminders';
import { useLanguage } from '../contexts/LanguageContext';

const LEDGER_FEE_TYPE_DISPLAY_MAP: Record<string, { en: string; hi: string }> = {
  'Monthly Tuition Fee (मासिक शिक्षण शुल्क)': { en: 'Monthly Tuition Fee', hi: 'मासिक शिक्षण शुल्क' },
  'Advance Fee Deposit (अग्रिम शुल्क जमा)': { en: 'Advance Fee Deposit', hi: 'अग्रिम शुल्क जमा' },
  'Admission Fee (प्रवेश शुल्क)': { en: 'Admission Fee', hi: 'प्रवेश शुल्क' },
  'Examination Fee (परीक्षा शुल्क)': { en: 'Examination Fee', hi: 'परीक्षा शुल्क' },
  'Annual Charges (वार्षिक शुल्क)': { en: 'Annual Charges', hi: 'वार्षिक शुल्क' },
  'Transportation / Bus Fee (वाहन शुल्क)': { en: 'Transportation / Bus Fee', hi: 'वाहन शुल्क' },
  'Books & Stationery (पुस्तकालय / पुस्तकें)': { en: 'Books & Stationery', hi: 'पुस्तकालय / पुस्तकें' },
  'School Uniform Fee (यूनिफॉर्म)': { en: 'School Uniform Fee', hi: 'यूनिफॉर्म शुल्क' },
  'Late Fee / Fine (विलंब शुल्क)': { en: 'Late Fee / Fine', hi: 'विलंब शुल्क / जुर्माना' },
  'Miscellaneous / Other (अन्य)': { en: 'Miscellaneous / Other', hi: 'विविध / अन्य' },
};

const LEDGER_MONTH_HI_MAP: Record<string, string> = {
  January: 'जनवरी',
  February: 'फ़रवरी',
  March: 'मार्च',
  April: 'अप्रैल',
  May: 'मई',
  June: 'जून',
  July: 'जुलाई',
  August: 'अगस्त',
  September: 'सितंबर',
  October: 'अक्टूबर',
  November: 'नवंबर',
  December: 'दिसंबर',
  'Quarter 1 (Apr-Jun)': 'तिमाही 1 (अप्रैल–जून)',
  'Quarter 2 (Jul-Sep)': 'तिमाही 2 (जुलाई–सितंबर)',
  'Quarter 3 (Oct-Dec)': 'तिमाही 3 (अक्टूबर–दिसंबर)',
  'Quarter 4 (Jan-Mar)': 'तिमाही 4 (जनवरी–मार्च)',
  'Full Academic Session': 'संपूर्ण शैक्षणिक सत्र',
  'Advance Deposit': 'अग्रिम जमा',
};

const formatLedgerFeeType = (val: string, isEn: boolean): string => {
  const mapped = LEDGER_FEE_TYPE_DISPLAY_MAP[val];
  if (mapped) return isEn ? mapped.en : mapped.hi;
  const cleanEn = String(val || '').split('(')[0].trim();
  if (isEn) return cleanEn || val;
  const m = String(val || '').match(/\(([^)]+)\)/);
  return m ? m[1].trim() : val;
};

const formatLedgerMonth = (val: string, isEn: boolean): string => {
  if (!val) return '';
  if (isEn) return val;
  return LEDGER_MONTH_HI_MAP[val] || val;
};

// Academic session months mapping (April through March)
const ACADEMIC_MONTHS = [
  { key: 'apr', name: 'April', short: 'Apr', hindi: 'अप्रैल', order: 1 },
  { key: 'may', name: 'May', short: 'May', hindi: 'मई', order: 2 },
  { key: 'jun', name: 'June', short: 'Jun', hindi: 'जून', order: 3 },
  { key: 'jul', name: 'July', short: 'Jul', hindi: 'जुलाई', order: 4 },
  { key: 'aug', name: 'August', short: 'Aug', hindi: 'अगस्त', order: 5 },
  { key: 'sep', name: 'September', short: 'Sep', hindi: 'सितंबर', order: 6 },
  { key: 'oct', name: 'October', short: 'Oct', hindi: 'अक्टूबर', order: 7 },
  { key: 'nov', name: 'November', short: 'Nov', hindi: 'नवंबर', order: 8 },
  { key: 'dec', name: 'December', short: 'Dec', hindi: 'दिसंबर', order: 9 },
  { key: 'jan', name: 'January', short: 'Jan', hindi: 'जनवरी', order: 10 },
  { key: 'feb', name: 'February', short: 'Feb', hindi: 'फ़रवरी', order: 11 },
  { key: 'mar', name: 'March', short: 'Mar', hindi: 'मार्च', order: 12 },
];

export const LEDGER_FEE_TYPES = [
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

export const LEDGER_MONTHS = [
  'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December', 'January', 'February', 'March',
  'Quarter 1 (Apr-Jun)', 'Quarter 2 (Jul-Sep)', 'Quarter 3 (Oct-Dec)', 'Quarter 4 (Jan-Mar)', 'Full Academic Session', 'Advance Deposit'
];

// Helper to extract academic month from a fee collection record
const extractMonthInfo = (
  fee: FeeCollectionRecord
): { key: string; name: string; short: string; order: number } => {
  const monthStr = String(fee.Month || '').toLowerCase().trim();
  const dateStr = String(fee.Date || '').toLowerCase().trim();

  // 1. Direct match in Month string
  for (const m of ACADEMIC_MONTHS) {
    if (
      monthStr === m.key ||
      monthStr.startsWith(m.key) ||
      monthStr.includes(m.name.toLowerCase()) ||
      monthStr.includes(m.hindi)
    ) {
      return { key: m.key, name: m.name, short: m.short, order: m.order };
    }
  }

  // 2. Check Date(yyyy, m, d) format from Google Sheets
  if (dateStr.includes('date(')) {
    const match = dateStr.match(/date\((\d+),\s*(\d+)/i);
    if (match) {
      const monthIdx = Number(match[2]); // 0 to 11
      const academicMap: Record<number, { key: string; name: string; short: string; order: number }> = {
        3: { key: 'apr', name: 'April', short: 'Apr', order: 1 },
        4: { key: 'may', name: 'May', short: 'May', order: 2 },
        5: { key: 'jun', name: 'June', short: 'Jun', order: 3 },
        6: { key: 'jul', name: 'July', short: 'Jul', order: 4 },
        7: { key: 'aug', name: 'August', short: 'Aug', order: 5 },
        8: { key: 'sep', name: 'September', short: 'Sep', order: 6 },
        9: { key: 'oct', name: 'October', short: 'Oct', order: 7 },
        10: { key: 'nov', name: 'November', short: 'Nov', order: 8 },
        11: { key: 'dec', name: 'December', short: 'Dec', order: 9 },
        0: { key: 'jan', name: 'January', short: 'Jan', order: 10 },
        1: { key: 'feb', name: 'February', short: 'Feb', order: 11 },
        2: { key: 'mar', name: 'March', short: 'Mar', order: 12 },
      };
      if (academicMap[monthIdx]) return academicMap[monthIdx];
    }
  }

  // 3. YYYY-MM-DD
  const partsHyphen = dateStr.split('-');
  if (partsHyphen.length === 3 && partsHyphen[0].length === 4) {
    const moNum = parseInt(partsHyphen[1], 10);
    const academicMonthByNum: Record<number, { key: string; name: string; short: string; order: number }> = {
      4: { key: 'apr', name: 'April', short: 'Apr', order: 1 },
      5: { key: 'may', name: 'May', short: 'May', order: 2 },
      6: { key: 'jun', name: 'June', short: 'Jun', order: 3 },
      7: { key: 'jul', name: 'July', short: 'Jul', order: 4 },
      8: { key: 'aug', name: 'August', short: 'Aug', order: 5 },
      9: { key: 'sep', name: 'September', short: 'Sep', order: 6 },
      10: { key: 'oct', name: 'October', short: 'Oct', order: 7 },
      11: { key: 'nov', name: 'November', short: 'Nov', order: 8 },
      12: { key: 'dec', name: 'December', short: 'Dec', order: 9 },
      1: { key: 'jan', name: 'January', short: 'Jan', order: 10 },
      2: { key: 'feb', name: 'February', short: 'Feb', order: 11 },
      3: { key: 'mar', name: 'March', short: 'Mar', order: 12 },
    };
    if (academicMonthByNum[moNum]) return academicMonthByNum[moNum];
  }

  // 4. DD/MM/YYYY
  const partsSlash = dateStr.split('/');
  if (partsSlash.length === 3) {
    const moNum = parseInt(partsSlash[1], 10);
    const academicMonthByNum: Record<number, { key: string; name: string; short: string; order: number }> = {
      4: { key: 'apr', name: 'April', short: 'Apr', order: 1 },
      5: { key: 'may', name: 'May', short: 'May', order: 2 },
      6: { key: 'jun', name: 'June', short: 'Jun', order: 3 },
      7: { key: 'jul', name: 'July', short: 'Jul', order: 4 },
      8: { key: 'aug', name: 'August', short: 'Aug', order: 5 },
      9: { key: 'sep', name: 'September', short: 'Sep', order: 6 },
      10: { key: 'oct', name: 'October', short: 'Oct', order: 7 },
      11: { key: 'nov', name: 'November', short: 'Nov', order: 8 },
      12: { key: 'dec', name: 'December', short: 'Dec', order: 9 },
      1: { key: 'jan', name: 'January', short: 'Jan', order: 10 },
      2: { key: 'feb', name: 'February', short: 'Feb', order: 11 },
      3: { key: 'mar', name: 'March', short: 'Mar', order: 12 },
    };
    if (academicMonthByNum[moNum]) return academicMonthByNum[moNum];
  }

  // 5. Quarter checks
  if (monthStr.includes('q1') || monthStr.includes('quarter 1')) {
    return { key: 'apr', name: 'April (Q1)', short: 'Q1-Apr', order: 1 };
  }
  if (monthStr.includes('q2') || monthStr.includes('quarter 2')) {
    return { key: 'jul', name: 'July (Q2)', short: 'Q2-Jul', order: 4 };
  }
  if (monthStr.includes('q3') || monthStr.includes('quarter 3')) {
    return { key: 'oct', name: 'October (Q3)', short: 'Q3-Oct', order: 7 };
  }
  if (monthStr.includes('q4') || monthStr.includes('quarter 4')) {
    return { key: 'jan', name: 'January (Q4)', short: 'Q4-Jan', order: 10 };
  }

  // 6. Generic JS Date fallback
  try {
    const d = new Date(dateStr);
    if (!isNaN(d.getTime())) {
      const mo = d.getMonth();
      const academicMap: Record<number, { key: string; name: string; short: string; order: number }> = {
        3: { key: 'apr', name: 'April', short: 'Apr', order: 1 },
        4: { key: 'may', name: 'May', short: 'May', order: 2 },
        5: { key: 'jun', name: 'June', short: 'Jun', order: 3 },
        6: { key: 'jul', name: 'July', short: 'Jul', order: 4 },
        7: { key: 'aug', name: 'August', short: 'Aug', order: 5 },
        8: { key: 'sep', name: 'September', short: 'Sep', order: 6 },
        9: { key: 'oct', name: 'October', short: 'Oct', order: 7 },
        10: { key: 'nov', name: 'November', short: 'Nov', order: 8 },
        11: { key: 'dec', name: 'December', short: 'Dec', order: 9 },
        0: { key: 'jan', name: 'January', short: 'Jan', order: 10 },
        1: { key: 'feb', name: 'February', short: 'Feb', order: 11 },
        2: { key: 'mar', name: 'March', short: 'Mar', order: 12 },
      };
      if (academicMap[mo]) return academicMap[mo];
    }
  } catch {}

  const fallbackName = fee.Month || 'Current';
  return {
    key: fallbackName.toLowerCase().slice(0, 4),
    name: fallbackName,
    short: fallbackName.slice(0, 3),
    order: 99,
  };
};

// Custom tooltip for fee collection trends chart
const TrendsTooltip: React.FC<any> = ({ active, payload, label }) => {
  const { isEn } = useLanguage();
  if (active && payload && payload.length) {
    const data = payload[0]?.payload || {};
    return (
      <div className="bg-slate-950/95 text-white p-3.5 rounded-2xl shadow-xl border border-slate-700/80 text-xs space-y-2 min-w-[210px] backdrop-blur-md">
        <div className="font-bold text-amber-300 border-b border-slate-700/80 pb-1.5 flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <i className="fa-solid fa-calendar-day text-[11px] text-amber-400"></i>
            <span>{data.monthFull || label}</span>
          </span>
          <span className="text-[10px] text-slate-300 bg-white/10 px-2 py-0.5 rounded-md font-mono">
            {data.receiptCount || 0} {isEn ? 'receipts' : 'रसीदें'}
          </span>
        </div>
        <div className="space-y-1">
          <div className="flex items-center justify-between text-emerald-400">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
              <span>{isEn ? 'Collected:' : 'जमा वसूली:'}</span>
            </span>
            <span className="font-extrabold font-mono text-[13px]">
              ₹{(data.collected || 0).toLocaleString('en-IN')}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-300">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-slate-400"></span>
              <span>{isEn ? 'Total Billed:' : 'कुल देय:'}</span>
            </span>
            <span className="font-medium font-mono">
              ₹{(data.totalBilled || 0).toLocaleString('en-IN')}
            </span>
          </div>
          <div className="flex items-center justify-between text-rose-400">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-rose-400"></span>
              <span>{isEn ? 'Pending Due:' : 'शेष बकाया:'}</span>
            </span>
            <span className="font-medium font-mono">
              ₹{(data.balance || 0).toLocaleString('en-IN')}
            </span>
          </div>
        </div>
        <div className="pt-1.5 border-t border-slate-800 text-[10px] text-slate-400 flex items-center justify-between">
          <span>{isEn ? 'Recovery Rate:' : 'वसूली दक्षता:'}</span>
          <span className="font-bold text-emerald-300">{data.recoveryRate || 0}%</span>
        </div>
        {data.topMode && (
          <div className="text-[10px] text-slate-400 flex items-center justify-between">
            <span>{isEn ? 'Top Mode:' : 'प्रमुख माध्यम:'}</span>
            <span className="font-medium text-amber-300">{data.topMode}</span>
          </div>
        )}
      </div>
    );
  }
  return null;
};

interface ManagerFeeDashboardProps {
  students: StudentRecordForScan[];
  feeRecords: FeeCollectionRecord[];
  feeBalances: Record<string, number>;
  classMap?: Record<string, string>;
  getClassName?: (c: string | undefined | null) => string;
  getStudentPhoto?: (s: StudentRecordForScan | null | undefined) => string;
  onOpenAddFeeModal: (studentId?: string) => void;
  onTriggerQRScan: () => void;
  onRefreshFees: () => void;
  loadingFees?: boolean;
  managerName?: string;
  initialSelectedStudent?: StudentRecordForScan | null;
  onClearBalance?: (student: StudentRecordForScan, currentDue: number) => void;
  onEditFee?: (updatedRecord: FeeCollectionRecord, originalReceiptNo: string) => Promise<void> | void;
  onDeleteFee?: (receiptNo: string, studentId: string) => Promise<boolean | void> | void;
  onAddFeeRecord?: (newRec: FeeCollectionRecord, sendWhatsApp: boolean) => Promise<void> | void;
  onApproveUpiPayment?: (newRec: FeeCollectionRecord, sendWhatsApp: boolean) => Promise<void> | void;
  externalFamilyTarget?: FamilyFeeSummary | null;
  onClearExternalFamilyTarget?: () => void;
  feePromises?: FeePromiseRecord[];
  onFeePromisesUpdated?: (next: FeePromiseRecord[]) => void;
  usersList?: SchoolUser[];
  currentManagerUser?: SchoolUser | null;
  feeRecoverySnapshot?: FeeRecoverySnapshot;
  onFeeRecoverySnapshotUpdated?: (next: FeeRecoverySnapshot) => void;
  onReverseFee?: (fee: FeeCollectionRecord, reason: string) => Promise<boolean | void> | void;
  externalJumpTarget?: {
    view?: 'trends' | 'student' | 'family' | 'allLedger' | 'classRegister' | 'upiQueue' | 'feeWaivers' | 'promises' | 'recovery';
    action?: 'open_fee_master' | 'open_upi_settings' | 'open_recovery_controls';
    epoch: number;
  } | null;
  onOpenSettingsHub?: (section?: 'fees_setup' | 'permissions') => void;
}

export const ManagerFeeDashboard: React.FC<ManagerFeeDashboardProps> = ({
  students,
  feeRecords,
  feeBalances,
  getClassName = (c) => c || 'N/A',
  getStudentPhoto,
  onOpenAddFeeModal,
  onTriggerQRScan,
  onRefreshFees,
  loadingFees = false,
  managerName = 'School Manager',
  initialSelectedStudent = null,
  onClearBalance,
  onEditFee,
  onDeleteFee,
  onAddFeeRecord,
  onApproveUpiPayment,
  externalFamilyTarget = null,
  onClearExternalFamilyTarget,
  feePromises = [],
  onFeePromisesUpdated,
  usersList = [],
  currentManagerUser = null,
  feeRecoverySnapshot,
  onFeeRecoverySnapshotUpdated,
  onReverseFee,
  externalJumpTarget = null,
  onOpenSettingsHub,
}) => {
  const { isEn } = useLanguage();
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [selectedStudent, setSelectedStudent] = useState<StudentRecordForScan | null>(initialSelectedStudent);
  const [waiverVersion, setWaiverVersion] = useState<number>(0);

  useEffect(() => {
    const handleWaiverChange = () => setWaiverVersion((v) => v + 1);
    window.addEventListener(FREE_STUDENTS_UPDATED_EVENT, handleWaiverChange);
    window.addEventListener(FEE_MASTER_UPDATED_EVENT, handleWaiverChange);
    return () => {
      window.removeEventListener(FREE_STUDENTS_UPDATED_EVENT, handleWaiverChange);
      window.removeEventListener(FEE_MASTER_UPDATED_EVENT, handleWaiverChange);
    };
  }, []);
  const [localRecoverySnapshot, setLocalRecoverySnapshot] = useState<FeeRecoverySnapshot>(() =>
    loadLocalFeeRecoverySnapshot()
  );
  const effectiveRecoverySnapshot = feeRecoverySnapshot || localRecoverySnapshot;
  const handleRecoverySnapshotUpdate = (next: FeeRecoverySnapshot) => {
    if (onFeeRecoverySnapshotUpdated) {
      onFeeRecoverySnapshotUpdated(next);
    } else {
      setLocalRecoverySnapshot(next);
    }
  };
  const [activeViewMode, setActiveViewMode] = useState<'trends' | 'student' | 'family' | 'allLedger' | 'classRegister' | 'upiQueue' | 'feeWaivers' | 'promises' | 'recovery'>('trends');
  const [registerInitialFilter, setRegisterInitialFilter] = useState<RegisterFilterMode>('all');
  const [registerFilterEpoch, setRegisterFilterEpoch] = useState<number>(0);
  const [promiseTargetStudentId, setPromiseTargetStudentId] = useState<string | null>(null);
  const [promiseTargetEpoch, setPromiseTargetEpoch] = useState<number>(0);

  const urgentPromisesCount = useMemo(() => {
    const todayYmd = getLocalDateYMD();
    return feePromises.filter((p) => {
      if (p.status !== 'Pending') return false;
      const due = Number(feeBalances[p.studentId] ?? feeBalances[p.studentId.toLowerCase()] ?? 0);
      const st = getEffectivePromiseState(p, due, todayYmd);
      return st === 'due_today' || st === 'overdue';
    }).length;
  }, [feePromises, feeBalances]);
  const [waiverSearchQuery, setWaiverSearchQuery] = useState<string>('');
  const [customWaiverDiscMap, setCustomWaiverDiscMap] = useState<Record<string, string>>({});
  const [syncingWaiversSheet, setSyncingWaiversSheet] = useState<boolean>(false);
  const [waiverSyncMsg, setWaiverSyncMsg] = useState<string | null>(null);
  const [familySearchQuery, setFamilySearchQuery] = useState<string>('');
  const [familyFilterMode, setFamilyFilterMode] = useState<'all' | 'multi' | 'dues'>('multi');
  const [selectedFamilyKey, setSelectedFamilyKey] = useState<string>('');
  const [familyModalOpen, setFamilyModalOpen] = useState<boolean>(false);
  const [familyModalTarget, setFamilyModalTarget] = useState<FamilyFeeSummary | null>(null);
  const [ledgerSearch, setLedgerSearch] = useState<string>('');
  const [ledgerClassFilter, setLedgerClassFilter] = useState<string>('all');
  const [copiedReceipt, setCopiedReceipt] = useState<string | null>(null);
  const [printingReceiptRecord, setPrintingReceiptRecord] = useState<{
    student: Student;
    fee: FeeCollectionRecord;
  } | null>(null);

  // Feature 6: School UPI Settings & Parent Online Payment Verification Queue
  const [upiSettings, setUpiSettings] = useState<UpiSettings>(() => loadLocalUpiSettings());
  const [upiSettingsForm, setUpiSettingsForm] = useState<UpiSettings>(() => loadLocalUpiSettings());
  const [showUpiSettingsModal, setShowUpiSettingsModal] = useState<boolean>(false);
  const [savingUpiSettings, setSavingUpiSettings] = useState<boolean>(false);
  const [upiPayments, setUpiPayments] = useState<UpiPaymentRequest[]>([]);
  const [upiStatusFilter, setUpiStatusFilter] = useState<'Pending' | 'Approved' | 'Rejected' | 'all'>('Pending');
  const [upiSearchTerm, setUpiSearchTerm] = useState<string>('');
  const [verifyingUpiId, setVerifyingUpiId] = useState<string | null>(null);
  const [rejectingUpiId, setRejectingUpiId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [upiScreenshotPreview, setUpiScreenshotPreview] = useState<string | null>(null);
  const [upiActionBanner, setUpiActionBanner] = useState<string | null>(null);
  const [syncingUpiBackup, setSyncingUpiBackup] = useState<boolean>(false);

  // Edit Fee Modal State for Manager
  const [editingFee, setEditingFee] = useState<FeeCollectionRecord | null>(null);
  const [editReceiptNo, setEditReceiptNo] = useState<string>('');
  const [editDate, setEditDate] = useState<string>('');
  const [editFeeType, setEditFeeType] = useState<string>('Monthly Tuition Fee (मासिक शिक्षण शुल्क)');
  const [editMonth, setEditMonth] = useState<string>('September');
  const [editTotalAmount, setEditTotalAmount] = useState<string>('0');
  const [editAmountPaid, setEditAmountPaid] = useState<string>('0');
  const [editPaymentMode, setEditPaymentMode] = useState<string>('Cash');
  const [editReceivedBy, setEditReceivedBy] = useState<string>(managerName);
  const [editIsSubmitting, setEditIsSubmitting] = useState<boolean>(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Delete Fee Modal State for Manager
  const [deletingFee, setDeletingFee] = useState<FeeCollectionRecord | null>(null);
  const [deleteIsSubmitting, setDeleteIsSubmitting] = useState<boolean>(false);

  // Reverse Fee Receipt Modal State for Admin
  const [reversingFee, setReversingFee] = useState<FeeCollectionRecord | null>(null);
  const [reverseReason, setReverseReason] = useState<string>('');
  const [reverseError, setReverseError] = useState<string | null>(null);
  const [reverseIsSubmitting, setReverseIsSubmitting] = useState<boolean>(false);

  // Split Lumpsum Receipt -> Separate Admission Fee Modal State
  const [splittingFee, setSplittingFee] = useState<FeeCollectionRecord | null>(null);
  const [splitAdmAmount, setSplitAdmAmount] = useState<string>('1000');
  const [splitTuitionMonth, setSplitTuitionMonth] = useState<string>('');
  const [splitIsSubmitting, setSplitIsSubmitting] = useState<boolean>(false);
  const [splitError, setSplitError] = useState<string | null>(null);

  // Monthly Fee Trends state controls
  const [trendsMetricFilter, setTrendsMetricFilter] = useState<'all' | 'collectionOnly' | 'collectionVsDue'>('all');
  const [trendsScope, setTrendsScope] = useState<'allSession' | 'activeOnly'>('allSession');
  const [trendsClassFilter, setTrendsClassFilter] = useState<string>('all');
  const [showAppsScriptModal, setShowAppsScriptModal] = useState<boolean>(false);
  const [appsScriptCopied, setAppsScriptCopied] = useState<boolean>(false);
  const [isFeeMasterModalOpen, setIsFeeMasterModalOpen] = useState<boolean>(false);
  const [showFeeSettingsMenu, setShowFeeSettingsMenu] = useState<boolean>(false);
  const [recoverySubTabJump, setRecoverySubTabJump] = useState<{
    subTab: 'queue' | 'classes' | 'installments' | 'targets' | 'controls';
    epoch: number;
  } | null>(null);

  // School Ledger section ref for auto-scrolling
  const ledgerSectionRef = useRef<HTMLDivElement | null>(null);

  // Sync initial student if provided from parent (e.g. after QR scan)
  React.useEffect(() => {
    if (initialSelectedStudent) {
      setSelectedStudent(initialSelectedStudent);
      setActiveViewMode('student');
    }
  }, [initialSelectedStudent]);

  // Handle jump actions from centralized Settings Hub
  React.useEffect(() => {
    if (!externalJumpTarget) return;
    if (externalJumpTarget.view) {
      setActiveViewMode(externalJumpTarget.view);
    }
    if (externalJumpTarget.action === 'open_fee_master') {
      setIsFeeMasterModalOpen(true);
    } else if (externalJumpTarget.action === 'open_upi_settings') {
      setUpiSettingsForm(upiSettings);
      setShowUpiSettingsModal(true);
    } else if (externalJumpTarget.action === 'open_recovery_controls') {
      setActiveViewMode('recovery');
      setRecoverySubTabJump({ subTab: 'controls', epoch: externalJumpTarget.epoch });
    }
  }, [externalJumpTarget?.epoch]);

  // Load & subscribe to UPI Settings and Parent Online Fee Proofs
  React.useEffect(() => {
    fetchUpiSettingsFromServer()
      .then((s) => {
        setUpiSettings(s);
        setUpiSettingsForm(s);
      })
      .catch(() => {});
    fetchUpiPaymentsFromServer().then(setUpiPayments).catch(() => {});

    const unsub = subscribeUpiUpdates((kind) => {
      if (kind === 'settings' || kind === 'all') {
        fetchUpiSettingsFromServer().then((s) => {
          setUpiSettings(s);
          setUpiSettingsForm(s);
        }).catch(() => {});
      }
      if (kind === 'payments' || kind === 'all') {
        fetchUpiPaymentsFromServer().then(setUpiPayments).catch(() => {});
      }
    });
    return unsub;
  }, []);

  // Dismiss topmost open Fee Dashboard modal when mobile Back button is pressed
  React.useEffect(() => {
    const handleBackOverlay = (e: Event) => {
      if (e.defaultPrevented) return;
      if (upiScreenshotPreview) {
        e.preventDefault();
        setUpiScreenshotPreview(null);
      } else if (printingReceiptRecord) {
        e.preventDefault();
        setPrintingReceiptRecord(null);
      } else if (splittingFee) {
        e.preventDefault();
        setSplittingFee(null);
      } else if (reversingFee) {
        e.preventDefault();
        setReversingFee(null);
      } else if (deletingFee) {
        e.preventDefault();
        setDeletingFee(null);
      } else if (editingFee) {
        e.preventDefault();
        setEditingFee(null);
      } else if (familyModalOpen) {
        e.preventDefault();
        setFamilyModalOpen(false);
      } else if (isFeeMasterModalOpen) {
        e.preventDefault();
        setIsFeeMasterModalOpen(false);
      } else if (showUpiSettingsModal) {
        e.preventDefault();
        setShowUpiSettingsModal(false);
      } else if (showAppsScriptModal) {
        e.preventDefault();
        setShowAppsScriptModal(false);
      }
    };
    window.addEventListener(EVS_CLOSE_OVERLAY_EVENT, handleBackOverlay);
    return () => window.removeEventListener(EVS_CLOSE_OVERLAY_EVENT, handleBackOverlay);
  }, [
    upiScreenshotPreview,
    printingReceiptRecord,
    splittingFee,
    reversingFee,
    deletingFee,
    editingFee,
    familyModalOpen,
    isFeeMasterModalOpen,
    showUpiSettingsModal,
    showAppsScriptModal,
  ]);

  const pendingUpiCount = useMemo(
    () => upiPayments.filter((p) => p.status === 'Pending').length,
    [upiPayments]
  );

  const filteredUpiPayments = useMemo(() => {
    const q = upiSearchTerm.trim().toLowerCase();
    return upiPayments.filter((p) => {
      const matchStatus = upiStatusFilter === 'all' || p.status === upiStatusFilter;
      const matchSearch =
        !q ||
        String(p.studentName || '').toLowerCase().includes(q) ||
        String(p.studentId || '').toLowerCase().includes(q) ||
        String(p.utrNumber || '').toLowerCase().includes(q) ||
        String(p.payerName || '').toLowerCase().includes(q);
      return matchStatus && matchSearch;
    });
  }, [upiPayments, upiStatusFilter, upiSearchTerm]);

  const handleApproveUpiSubmission = async (pay: UpiPaymentRequest, sendWhatsApp: boolean) => {
    setVerifyingUpiId(pay.id);
    setUpiActionBanner(null);
    try {
      const receiptNo = `UPI-${Date.now().toString().slice(-6)}`;
      const verifyRes = await verifyUpiPaymentOnServer({
        id: pay.id,
        status: 'Approved',
        receiptNumber: receiptNo,
        verifiedBy: managerName,
      });

      if (!verifyRes.success) {
        setUpiActionBanner(isEn ? `⚠️ Verification failed: ${verifyRes.error || 'Error'}` : `⚠️ सत्यापन विफल: ${verifyRes.error || 'त्रुटि'}`);
        return;
      }

      const matchedStudent = students.find(
        (s) => String(s.Student_ID || '').trim().toLowerCase() === String(pay.studentId || '').trim().toLowerCase()
      );
      const currentBal = matchedStudent
        ? computeStudentFeeMetrics(matchedStudent, feeRecords).dueBalance
        : 0;
      const nextBal = Math.max(0, currentBal - Number(pay.amount || 0));

      const newFeeRec: FeeCollectionRecord = {
        Receipt_Number: receiptNo,
        Student_ID: pay.studentId,
        Date: pay.paymentDate || getLocalDateYMD(),
        Fee_Type: pay.feeType || 'Monthly Tuition Fee',
        Month: pay.month || 'Current',
        Total_Amount: Number(pay.amount || 0),
        Discount_Amount: 0,
        Net_Payable: Number(pay.amount || 0),
        Amount_Paid: Number(pay.amount || 0),
        Balance_Amount: nextBal,
        Payment_Mode: `UPI (${pay.paymentApp || 'Online'})`,
        Received_By: managerName,
        Notes: `UTR: ${pay.utrNumber}${pay.payerName ? ` · Payer: ${pay.payerName}` : ''}`,
      };

      if (onApproveUpiPayment) {
        await onApproveUpiPayment(newFeeRec, sendWhatsApp);
      }

      const latest = await fetchUpiPaymentsFromServer();
      setUpiPayments(latest);
      setUpiActionBanner(
        verifyRes.sheetSynced
          ? isEn
            ? `✅ ₹${Number(pay.amount).toLocaleString('en-IN')} for ${pay.studentName} verified and saved as receipt #${receiptNo} in Google Sheet ('UPI_Payments' + 'Fee_Collection')!`
            : `✅ ${pay.studentName} के ₹${Number(pay.amount).toLocaleString('en-IN')} सत्यापित होकर पक्की रसीद #${receiptNo} व Google Sheet ('UPI_Payments' + 'Fee_Collection') में सेव हो गई!`
          : isEn
          ? `✅ Receipt #${receiptNo} issued for ${pay.studentName} (₹${Number(pay.amount).toLocaleString('en-IN')})! (UPI_Payments Sheet backup: ${verifyRes.sheetError || 'Deploy updated Apps Script'})`
          : `✅ ${pay.studentName} के ₹${Number(pay.amount).toLocaleString('en-IN')} की रसीद #${receiptNo} जारी हो गई! (UPI_Payments Sheet बैकअप: ${verifyRes.sheetError || 'नया Apps Script Deploy करें'})`
      );
      setTimeout(() => setUpiActionBanner(null), 6000);
    } finally {
      setVerifyingUpiId(null);
    }
  };

  const handleRejectUpiSubmission = async (pay: UpiPaymentRequest) => {
    setVerifyingUpiId(pay.id);
    setUpiActionBanner(null);
    try {
      const verifyRes = await verifyUpiPaymentOnServer({
        id: pay.id,
        status: 'Rejected',
        managerNote: rejectReason.trim() || (isEn ? 'UTR / payment details did not match' : 'UTR / भुगतान विवरण मेल नहीं खाया'),
        verifiedBy: managerName,
      });
      if (verifyRes.success) {
        setRejectingUpiId(null);
        setRejectReason('');
        const latest = await fetchUpiPaymentsFromServer();
        setUpiPayments(latest);
        setUpiActionBanner(
          isEn
            ? `❌ ${pay.studentName} (UTR: ${pay.utrNumber}) rejected.`
            : `❌ ${pay.studentName} (UTR: ${pay.utrNumber}) अस्वीकृत किया गया।`
        );
        setTimeout(() => setUpiActionBanner(null), 5000);
      }
    } finally {
      setVerifyingUpiId(null);
    }
  };

  // Robust date parser supporting Google Visualization Date(Y,M,D), ISO strings, and Indian formats
  const parseGVizOrStandardDate = (dateVal: any): Date | null => {
    if (!dateVal) return null;
    if (dateVal instanceof Date && !isNaN(dateVal.getTime())) return dateVal;
    const str = String(dateVal).trim();
    if (!str) return null;

    // Handle Google Visualization Date(2026,9,2) or Date(2026, 9, 2)
    const gvizMatch = str.match(/Date\((\d+),\s*(\d+),\s*(\d+)(?:,\s*(\d+))?(?:,\s*(\d+))?(?:,\s*(\d+))?\)/i);
    if (gvizMatch) {
      const y = parseInt(gvizMatch[1], 10);
      const m = parseInt(gvizMatch[2], 10); // 0-indexed in JS GViz
      const d = parseInt(gvizMatch[3], 10);
      const hr = gvizMatch[4] ? parseInt(gvizMatch[4], 10) : 0;
      const min = gvizMatch[5] ? parseInt(gvizMatch[5], 10) : 0;
      const sec = gvizMatch[6] ? parseInt(gvizMatch[6], 10) : 0;
      return new Date(y, m, d, hr, min, sec);
    }

    // Handle DD/MM/YYYY or DD-MM-YYYY
    const parts = str.split(/[-/]/);
    if (parts.length === 3) {
      if (parts[0].length === 4) {
        // YYYY-MM-DD
        const d = new Date(str);
        if (!isNaN(d.getTime())) return d;
      } else if (parts[2].length === 4) {
        // DD/MM/YYYY
        const day = parseInt(parts[0], 10);
        const mon = parseInt(parts[1], 10) - 1;
        const yr = parseInt(parts[2], 10);
        const d = new Date(yr, mon, day);
        if (!isNaN(d.getTime())) return d;
      }
    }

    const d = new Date(str);
    if (!isNaN(d.getTime())) return d;
    return null;
  };

  // Format date helper with robust parsing
  const formatDate = (dateStr: string | null | undefined): string => {
    if (!dateStr) return '—';
    const parsed = parseGVizOrStandardDate(dateStr);
    if (parsed) {
      return `${parsed.getDate().toString().padStart(2, '0')}/${(parsed.getMonth() + 1)
        .toString()
        .padStart(2, '0')}/${parsed.getFullYear()}`;
    }
    return String(dateStr);
  };

  const getSafePaymentMode = (mode?: string, fee?: FeeCollectionRecord) => {
    if (fee?.Receipt_Number?.startsWith('BILL-') || fee?.Received_By?.toLowerCase().includes('auto-bill')) {
      return 'Due';
    }
    const m = String(mode || 'Cash').trim();
    if (!m || !isNaN(Number(m)) || m.startsWith('-') || /^\d+$/.test(m)) {
      return 'Cash';
    }
    return m;
  };
  const handleNavigateToLedger = () => {
    setActiveViewMode('allLedger');
    setTimeout(() => {
      if (ledgerSectionRef.current) {
        ledgerSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        const el = document.getElementById('school-ledger-section');
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
  };

  // Get balance for any student
  const getStudentBalance = (student: StudentRecordForScan | null | undefined): number => {
    if (!student) return 0;
    const sId = String(student.Student_ID || '').trim().toLowerCase();
    if (sId && feeBalances[sId] !== undefined) {
      return feeBalances[sId];
    }
    if (student.Balance_Amount !== undefined && student.Balance_Amount !== null && student.Balance_Amount !== '') {
      const num = Number(student.Balance_Amount);
      return isNaN(num) ? 0 : num;
    }
    return 0;
  };

  // Start editing a fee record
  const handleStartEditFee = (fee: FeeCollectionRecord) => {
    setEditingFee(fee);
    setEditReceiptNo(fee.Receipt_Number || '');
    let cleanDate = fee.Date || getLocalDateYMD();
    if (cleanDate.includes('T')) cleanDate = cleanDate.split('T')[0];
    setEditDate(cleanDate);
    setEditFeeType(fee.Fee_Type || 'Monthly Tuition Fee (मासिक शिक्षण शुल्क)');
    setEditMonth(fee.Month || 'September');
    setEditTotalAmount(fee.Total_Amount !== null && fee.Total_Amount !== undefined ? String(fee.Total_Amount) : '0');
    setEditAmountPaid(fee.Amount_Paid !== null && fee.Amount_Paid !== undefined ? String(fee.Amount_Paid) : '0');
    setEditPaymentMode(fee.Payment_Mode || 'Cash');
    setEditReceivedBy(fee.Received_By || managerName);
    setEditError(null);
  };

  // Real-time calculated balance in Edit modal (allows negative for advance payments)
  const editCalculatedBalance = useMemo(() => {
    const isAdvance = editFeeType.toLowerCase().includes('advance') || editFeeType.includes('अग्रिम');
    const total = isAdvance ? 0 : (editTotalAmount.trim() === '' ? 0 : (parseFloat(editTotalAmount) || 0));
    const paid = editAmountPaid.trim() === '' ? 0 : (parseFloat(editAmountPaid) || 0);
    return total - paid;
  }, [editFeeType, editTotalAmount, editAmountPaid]);

  // Save edited fee record
  const handleSaveEditFee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFee) return;
    setEditError(null);

    const isAdvance = editFeeType.toLowerCase().includes('advance') || editFeeType.includes('अग्रिम');
    const total = isAdvance ? 0 : (editTotalAmount.trim() === '' ? 0 : parseFloat(editTotalAmount));
    const paid = editAmountPaid.trim() === '' ? 0 : parseFloat(editAmountPaid);

    if (isNaN(total) || total < 0) {
      setEditError(isEn ? 'Total payable amount is invalid.' : 'कुल देय राशि अमान्य है।');
      return;
    }
    if (isNaN(paid) || paid < 0) {
      setEditError(isEn ? 'Please enter a valid paid amount.' : 'कृपया वैध जमा राशि दर्ज करें।');
      return;
    }

    setEditIsSubmitting(true);
    try {
      const cleanFeeType = editFeeType.split('(')[0].trim();
      const updated: FeeCollectionRecord = {
        ...editingFee,
        Receipt_Number: editReceiptNo.trim() || editingFee.Receipt_Number,
        Date: editDate,
        Fee_Type: cleanFeeType,
        Month: editMonth.trim(),
        Total_Amount: total,
        Amount_Paid: paid,
        Balance_Amount: editCalculatedBalance,
        Payment_Mode: editPaymentMode,
        Received_By: editReceivedBy.trim(),
      };

      if (onEditFee) {
        await onEditFee(updated, editingFee.Receipt_Number || '');
      }
      setEditingFee(null);
    } catch (err: any) {
      setEditError(err.message || (isEn ? 'Error: Could not update record.' : 'त्रुटि: रिकॉर्ड अपडेट नहीं हो सका।'));
    } finally {
      setEditIsSubmitting(false);
    }
  };

  // Open custom in-app Delete Confirmation Modal
  const handleDeleteFeeClick = (fee: FeeCollectionRecord) => {
    setDeletingFee(fee);
  };

  // Confirm delete fee record
  const handleConfirmDelete = async () => {
    if (!deletingFee) return;
    setDeleteIsSubmitting(true);
    try {
      if (onDeleteFee) {
        await onDeleteFee(deletingFee.Receipt_Number || '', deletingFee.Student_ID || '');
      }
      if (editingFee && editingFee.Receipt_Number === deletingFee.Receipt_Number) {
        setEditingFee(null);
      }
      setDeletingFee(null);
    } catch (err) {
      console.error('Error deleting fee record:', err);
    } finally {
      setDeleteIsSubmitting(false);
    }
  };

  // Open Admin Receipt Reversal Modal
  const handleStartReverseFee = (fee: FeeCollectionRecord) => {
    setReversingFee(fee);
    setReverseReason('');
    setReverseError(null);
  };

  const handleConfirmReverseFee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversingFee || !onReverseFee) return;
    const cleanReason = reverseReason.trim();
    if (cleanReason.length < 3) {
      setReverseError(isEn ? 'Please enter a clear reversal reason (at least 3 characters).' : 'कृपया रसीद रिवर्स करने का स्पष्ट कारण लिखें (कम से कम 3 अक्षर)।');
      return;
    }
    setReverseError(null);
    setReverseIsSubmitting(true);
    try {
      const result = await onReverseFee(reversingFee, cleanReason);
      if (result !== false) {
        if (editingFee && editingFee.Receipt_Number === reversingFee.Receipt_Number) {
          setEditingFee(null);
        }
        setReversingFee(null);
      } else {
        setReverseError(isEn ? 'Could not reverse receipt. Please try again.' : 'रसीद रिवर्स नहीं हो सकी। कृपया पुनः प्रयास करें।');
      }
    } catch (err: any) {
      setReverseError(err?.message || (isEn ? 'Error reversing receipt.' : 'रसीद रिवर्स करने में त्रुटि हुई।'));
    } finally {
      setReverseIsSubmitting(false);
    }
  };

  const addRecordFn = onAddFeeRecord || onApproveUpiPayment;

  const handleStartSplitFee = (fee: FeeCollectionRecord) => {
    const matchedStudent = students.find(
      (s) => String(s.Student_ID || '').toLowerCase() === String(fee.Student_ID || '').toLowerCase()
    );
    const paidAmt = Math.max(0, Number(fee.Amount_Paid) || 0);
    const headSt = matchedStudent ? getStudentHeadPaymentStatus(matchedStudent as Student, feeRecords) : null;
    const stdAdm = matchedStudent
      ? getStandardFeeAmount(matchedStudent.Class, 'Admission Fee', matchedStudent as any) || 1000
      : 1000;
    const suggestedAdm = headSt
      ? headSt.admission.remaining > 0
        ? Math.min(paidAmt, headSt.admission.remaining)
        : Math.min(paidAmt, stdAdm)
      : Math.min(paidAmt, stdAdm);

    // Strip "April" cleanly if user had multi-month list containing April alongside others
    const rawMonth = String(fee.Month || '').trim();
    const monthParts = rawMonth
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    const withoutApril = monthParts.filter((p) => !/^april$/i.test(p));
    const suggestedTuitionMonth =
      withoutApril.length > 0 && monthParts.length > 1
        ? withoutApril.join(', ')
        : rawMonth || 'Multi-Month Tuition';

    setSplittingFee(fee);
    setSplitAdmAmount(String(Math.max(1, suggestedAdm)));
    setSplitTuitionMonth(suggestedTuitionMonth);
    setSplitError(null);
  };

  const handleConfirmSplitFee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!splittingFee || !onEditFee) return;
    setSplitError(null);

    const origPaid = Math.max(0, Number(splittingFee.Amount_Paid) || 0);
    const origTotal = Math.max(0, Number(splittingFee.Total_Amount) || 0);
    const origDisc = Math.max(0, Number((splittingFee as any).Discount_Amount || (splittingFee as any).Discount || 0) || 0);
    const admAmt = parseFloat(splitAdmAmount);

    if (!Number.isFinite(admAmt) || admAmt <= 0) {
      setSplitError(isEn ? 'Please enter a valid Admission Fee amount (₹1 or more).' : 'कृपया प्रवेश शुल्क की सही राशि दर्ज करें (₹1 या अधिक)।');
      return;
    }
    if (admAmt > origPaid) {
      setSplitError(
        isEn
          ? `Admission amount cannot exceed total receipt amount of ₹${origPaid.toLocaleString('en-IN')}.`
          : `प्रवेश शुल्क राशि रसीद में जमा कुल ₹${origPaid.toLocaleString('en-IN')} से अधिक नहीं हो सकती।`
      );
      return;
    }

    const matchedStudent = students.find(
      (s) => String(s.Student_ID || '').toLowerCase() === String(splittingFee.Student_ID || '').toLowerCase()
    );
    const admStandard = matchedStudent
      ? getStandardFeeAmount(matchedStudent.Class, 'Admission Fee', matchedStudent as any) || admAmt
      : admAmt;
    const origReceiptNo = String(splittingFee.Receipt_Number || '').trim();
    const isFullAdmission = admAmt >= origPaid;

    if (!isFullAdmission && !addRecordFn) {
      setSplitError(isEn ? 'Handler for creating a new receipt is not available.' : 'सिस्टम में नई रसीद जोड़ने का हैंडलर उपलब्ध नहीं है।');
      return;
    }

    setSplitIsSubmitting(true);
    try {
      if (isFullAdmission) {
        // Entire receipt was actually Admission Fee (no tuition remaining)
        const nextTotal = Math.max(admStandard, admAmt);
        const updatedAdm: FeeCollectionRecord = {
          ...splittingFee,
          Fee_Type: 'Admission Fee',
          Month: 'Session / One-Time',
          Total_Amount: nextTotal,
          Net_Payable: Math.max(0, nextTotal - origDisc),
          Amount_Paid: admAmt,
          Balance_Amount: Math.max(0, nextTotal - origDisc - admAmt),
          Notes: `${splittingFee.Notes ? splittingFee.Notes + ' • ' : ''}Reallocated from ${splittingFee.Fee_Type} (${splittingFee.Month}) to Admission Fee`,
        };
        await onEditFee(updatedAdm, origReceiptNo);
      } else {
        // Partial split: reduce Tuition receipt by admAmt and add separate Admission Fee receipt
        const remTuitionPaid = Math.max(0, origPaid - admAmt);
        const remTuitionTotal = origTotal > admAmt ? origTotal - admAmt : remTuitionPaid + origDisc;
        const tuitionNet = Math.max(0, remTuitionTotal - origDisc);
        const cleanTuMonth = splitTuitionMonth.trim() || splittingFee.Month || 'Multi-Month Tuition';

        const updatedTuition: FeeCollectionRecord = {
          ...splittingFee,
          Month: cleanTuMonth,
          Total_Amount: remTuitionTotal,
          Net_Payable: tuitionNet,
          Amount_Paid: remTuitionPaid,
          Balance_Amount: tuitionNet - remTuitionPaid,
          Notes: `${splittingFee.Notes ? splittingFee.Notes + ' • ' : ''}${isEn ? `₹${admAmt} Admission Fee separated` : `₹${admAmt} प्रवेश शुल्क अलग किया गया`}`,
        };
        await onEditFee(updatedTuition, origReceiptNo);

        // Generate unique Admission receipt number derived from original
        const existingRecSet = new Set(
          feeRecords.map((r) => String(r.Receipt_Number || '').trim().toLowerCase())
        );
        let admRecNo = `${origReceiptNo}-ADM`;
        let suffixIdx = 2;
        while (existingRecSet.has(admRecNo.toLowerCase())) {
          admRecNo = `${origReceiptNo}-ADM${suffixIdx++}`;
        }

        const admTotal = Math.max(admStandard, admAmt);
        const admRecord: FeeCollectionRecord = {
          Receipt_Number: admRecNo,
          Student_ID: String(splittingFee.Student_ID || '').trim(),
          Date: splittingFee.Date || getLocalDateYMD(),
          Fee_Type: 'Admission Fee',
          Month: 'Session / One-Time',
          Total_Amount: admTotal,
          Discount_Amount: 0,
          Net_Payable: admTotal,
          Amount_Paid: admAmt,
          Balance_Amount: Math.max(0, admTotal - admAmt),
          Payment_Mode: splittingFee.Payment_Mode || 'Cash',
          Received_By: splittingFee.Received_By || managerName,
          Notes: isEn
            ? `Admission Fee separated from lumpsum receipt #${origReceiptNo}`
            : `लमसम रसीद #${origReceiptNo} से अलग किया गया प्रवेश शुल्क`,
        };
        await addRecordFn!(admRecord, false);
      }

      setSplittingFee(null);
      if (editingFee && editingFee.Receipt_Number === splittingFee.Receipt_Number) {
        setEditingFee(null);
      }
    } catch (err: any) {
      setSplitError(err?.message || (isEn ? 'Error splitting receipt.' : 'रसीद विभाजन में त्रुटि हुई।'));
    } finally {
      setSplitIsSubmitting(false);
    }
  };

  // Filter students for the search bar & suggestions
  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      const q = searchTerm.toLowerCase().trim();
      const matchSearch =
        q === '' ||
        String(s.Student_Name || '').toLowerCase().includes(q) ||
        String(s.Student_ID || '').toLowerCase().includes(q) ||
        String(s.Roll_Number || '').toLowerCase().includes(q) ||
        String(s.Admission_Number || '').toLowerCase().includes(q) ||
        String(s.Parent_Mobile || '').includes(q) ||
        String(s['Village/rRoute'] || s.Village || '').toLowerCase().includes(q) ||
        getClassName(s.Class).toLowerCase().includes(q);

      const matchClass =
        classFilter === 'all' ||
        String(s.Class || '').toLowerCase() === classFilter.toLowerCase() ||
        getClassName(s.Class).toLowerCase() === classFilter.toLowerCase();

      return matchSearch && matchClass;
    });
  }, [students, searchTerm, classFilter, getClassName]);

  // All families grouped by normalized 10-digit Parent Mobile
  const allFamilyGroups = useMemo(() => {
    return buildFamilyGroups(students as Student[], feeRecords);
  }, [students, feeRecords, waiverVersion]);

  // Filtered family groups for Family Fee tab
  const filteredFamilies = useMemo(() => {
    const q = familySearchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    return allFamilyGroups.filter((fam) => {
      if (familyFilterMode === 'multi' && fam.members.length < 2) return false;
      if (familyFilterMode === 'dues' && fam.totalDue <= 0) return false;
      if (!q) return true;
      if (qDigits.length >= 3 && fam.mobileKey.includes(qDigits)) return true;
      if (fam.fatherName.toLowerCase().includes(q) || fam.displayMobile.toLowerCase().includes(q)) return true;
      return fam.members.some(
        (m) =>
          String(m.student.Student_Name || '').toLowerCase().includes(q) ||
          String(m.student.Student_ID || '').toLowerCase().includes(q) ||
          String(m.student.Roll_Number || '').toLowerCase().includes(q)
      );
    });
  }, [allFamilyGroups, familySearchQuery, familyFilterMode]);

  // Quick family matches detected from main searchTerm bar (e.g., when typing a phone number)
  const searchBarMatchedFamilies = useMemo(() => {
    if (!searchTerm.trim()) return [];
    return buildFamilyGroups(students as Student[], feeRecords, searchTerm).filter(
      (f) => f.members.length > 1 || /^\d{4,}$/.test(searchTerm.trim().replace(/\D/g, ''))
    );
  }, [students, feeRecords, searchTerm, waiverVersion]);

  const activeSelectedFamily = useMemo(() => {
    if (selectedFamilyKey) {
      const exact = allFamilyGroups.find((f) => f.mobileKey === selectedFamilyKey);
      if (exact) return exact;
    }
    return filteredFamilies[0] || allFamilyGroups[0] || null;
  }, [allFamilyGroups, filteredFamilies, selectedFamilyKey]);

  React.useEffect(() => {
    if (externalFamilyTarget) {
      setFamilyModalTarget(externalFamilyTarget);
      setFamilyModalOpen(true);
      setSelectedFamilyKey(externalFamilyTarget.mobileKey);
      setActiveViewMode('family');
      onClearExternalFamilyTarget?.();
    }
  }, [externalFamilyTarget, onClearExternalFamilyTarget]);

  // Fee records strictly for the active selected student (Sorted descending: newest first)
  const studentFeeRecords = useMemo(() => {
    if (!selectedStudent) return [];
    const sid = String(selectedStudent.Student_ID || '').trim().toLowerCase();
    const list = feeRecords.filter((r) => {
      const rSid = String(r.Student_ID || '').trim().toLowerCase();
      return Boolean(rSid && (rSid === sid || sid.includes(rSid) || rSid.includes(sid)));
    });

    return [...list].sort((a, b) => {
      const dateA = parseGVizOrStandardDate(a.Date)?.getTime() || 0;
      const dateB = parseGVizOrStandardDate(b.Date)?.getTime() || 0;
      if (dateB !== dateA) return dateB - dateA;
      const recA = String(a.Receipt_Number || '');
      const recB = String(b.Receipt_Number || '');
      return recB.localeCompare(recA, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [selectedStudent, feeRecords]);

  // Student Fee Summary Metrics
  const studentFeeSummary = useMemo(() => {
    if (!selectedStudent) {
      return {
        totalFee: 0,
        totalPaid: 0,
        balance: 0,
        netBalance: 0,
        isDue: false,
        isAdvance: false,
        advanceAmount: 0,
        count: 0,
        elapsedMonths: 0,
        startMonth: 'April',
        currentMonth: 'October',
        monthlyTuition: 0,
        monthlyDiscount: 0,
        netMonthlyTuition: 0,
        admissionFee: 0,
        otherBilledFees: 0,
        itemizedOtherFees: [] as Array<{ type: string; amount: number; paid: number; balance: number }>,
        totalDiscount: 0,
        headStatus: null as ReturnType<typeof getStudentHeadPaymentStatus> | null,
      };
    }
    const summary = calculateStudentSummary(selectedStudent.Student_ID, feeRecords, selectedStudent);
    const headStatus = getStudentHeadPaymentStatus(selectedStudent as Student, feeRecords);
    return {
      totalFee: summary.totalBilledSessionFee,
      fullYearFee: summary.fullYearFee,
      monthlyTuition: summary.monthlyTuition,
      monthlyDiscount: summary.monthlyDiscount || 0,
      netMonthlyTuition: summary.netMonthlyTuition ?? Math.max(0, summary.monthlyTuition - (summary.monthlyDiscount || 0)),
      admissionFee: summary.admissionFee,
      admissionPaid: summary.admissionPaid || 0,
      admissionDue: summary.admissionDue || 0,
      tuitionBilled: summary.tuitionBilled || 0,
      tuitionPaid: summary.tuitionPaid || 0,
      tuitionDue: summary.tuitionDue || 0,
      otherBilledFees: summary.otherBilledFees || 0,
      itemizedOtherFees: summary.itemizedOtherFees || [],
      totalPaid: summary.totalPaid,
      totalDiscount: summary.totalDiscount || 0,
      balance: summary.currentDues,
      netBalance: summary.netBalance,
      isDue: summary.isDue,
      isAdvance: summary.isAdvance,
      advanceAmount: summary.advanceAmount,
      count: summary.recordsCount,
      elapsedMonths: summary.elapsedMonths,
      startMonth: summary.startMonth,
      currentMonth: summary.currentMonth,
      headStatus,
    };
  }, [selectedStudent, feeRecords, waiverVersion]);

  // Overall School Fee Metrics (Calculated on individual student totals to prevent duplicate entries)
  const schoolFeeTotals = useMemo(() => {
    const totals = computeSchoolFeeTotals(students, feeRecords);
    return {
      totalReceipts: totals.totalReceipts,
      collected: totals.totalCollected,
      balance: totals.totalPendingDues,
      totalAdvance: totals.totalAdvance,
      totalBilled: totals.totalBilled,
      totalDiscounts: totals.totalDiscounts,
    };
  }, [students, feeRecords, waiverVersion]);

  const waivedSummary = useMemo(() => {
    return computeWaivedStudentsSummary(students, feeRecords);
  }, [students, feeRecords, waiverVersion]);

  const discountedSummary = useMemo(() => {
    return computeDiscountedStudentsSummary(students as Student[], feeRecords);
  }, [students, feeRecords, waiverVersion]);

  const monthTriggerSummary = useMemo(() => {
    return computeCurrentMonthFeeTriggerSummary(students as Student[], feeRecords);
  }, [students, feeRecords, waiverVersion]);

  const waiverAddSearchCandidates = useMemo(() => {
    const q = waiverSearchQuery.toLowerCase().trim();
    if (!q) return [];
    return students
      .filter((st) => {
        if (isFreeStudent(st).isFree) return false;
        return (
          String(st.Student_Name || '').toLowerCase().includes(q) ||
          String(st.Student_ID || '').toLowerCase().includes(q) ||
          String(st.Roll_Number || '').toLowerCase().includes(q) ||
          String(st.Father_Name || '').toLowerCase().includes(q) ||
          getClassName(st.Class).toLowerCase().includes(q)
        );
      })
      .slice(0, 8);
  }, [students, waiverSearchQuery, waiverVersion, getClassName]);

  // Filtered All School Ledger (Default sorting order: Newest / Latest entries at the TOP)
  const filteredAllLedger = useMemo(() => {
    const list = feeRecords.filter((r) => {
      const q = ledgerSearch.toLowerCase().trim();
      const matchSearch =
        q === '' ||
        String(r.Receipt_Number || '').toLowerCase().includes(q) ||
        String(r.Student_ID || '').toLowerCase().includes(q) ||
        String(r.Fee_Type || '').toLowerCase().includes(q) ||
        String(r.Month || '').toLowerCase().includes(q);

      if (ledgerClassFilter === 'all') return matchSearch;

      const matchedStudent = students.find(
        (s) => String(s.Student_ID || '').toLowerCase() === String(r.Student_ID || '').toLowerCase()
      );
      const matchClass =
        matchedStudent &&
        (String(matchedStudent.Class || '').toLowerCase() === ledgerClassFilter.toLowerCase() ||
          getClassName(matchedStudent.Class).toLowerCase() === ledgerClassFilter.toLowerCase());

      return matchSearch && matchClass;
    });

    // Sort descending: newest entries at the TOP by Date, then by Receipt ID
    return [...list].sort((a, b) => {
      const dateA = parseGVizOrStandardDate(a.Date)?.getTime() || 0;
      const dateB = parseGVizOrStandardDate(b.Date)?.getTime() || 0;
      if (dateB !== dateA) return dateB - dateA;
      const recA = String(a.Receipt_Number || '');
      const recB = String(b.Receipt_Number || '');
      return recB.localeCompare(recA, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [feeRecords, ledgerSearch, ledgerClassFilter, students, getClassName]);

  // Distinct class list for filtering trends
  const trendsClassOptions = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => {
      if (s.Class) set.add(String(s.Class));
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [students]);

  // Fee records filtered by class for trends (exclude reversed receipts)
  const trendsFeeRecords = useMemo(() => {
    const active = feeRecords.filter((r) => !isReversedFeeRecord(r));
    if (trendsClassFilter === 'all') return active;
    return active.filter((r) => {
      const matched = students.find(
        (s) => String(s.Student_ID || '').toLowerCase() === String(r.Student_ID || '').toLowerCase()
      );
      if (!matched) return false;
      return (
        String(matched.Class || '').toLowerCase() === trendsClassFilter.toLowerCase() ||
        getClassName(matched.Class).toLowerCase() === trendsClassFilter.toLowerCase()
      );
    });
  }, [feeRecords, trendsClassFilter, students, getClassName]);

  // Monthly aggregated data for Recharts LineChart
  const monthlyTrendsData = useMemo(() => {
    // 12 Academic months template
    const monthMap: Record<
      string,
      {
        monthKey: string;
        monthShort: string;
        monthFull: string;
        order: number;
        collected: number;
        totalBilled: number;
        balance: number;
        receiptCount: number;
        modes: Record<string, number>;
      }
    > = {};

    ACADEMIC_MONTHS.forEach((m) => {
      monthMap[m.key] = {
        monthKey: m.key,
        monthShort: m.short,
        monthFull: m.name,
        order: m.order,
        collected: 0,
        totalBilled: 0,
        balance: 0,
        receiptCount: 0,
        modes: {},
      };
    });

    const extraMonths: Record<string, (typeof monthMap)[string]> = {};

    trendsFeeRecords.forEach((fee) => {
      const monthInfo = extractMonthInfo(fee);
      const paid = Number(fee.Amount_Paid) || 0;
      const billed = Number(fee.Total_Amount) || 0;
      const mode = String(fee.Payment_Mode || 'Cash').trim() || 'Cash';

      let target = monthMap[monthInfo.key];
      if (!target) {
        if (!extraMonths[monthInfo.key]) {
          extraMonths[monthInfo.key] = {
            monthKey: monthInfo.key,
            monthShort: monthInfo.short,
            monthFull: monthInfo.name,
            order: monthInfo.order,
            collected: 0,
            totalBilled: 0,
            balance: 0,
            receiptCount: 0,
            modes: {},
          };
        }
        target = extraMonths[monthInfo.key];
      }

      target.collected += paid;
      target.totalBilled += billed;
      target.receiptCount += 1;
      target.modes[mode] = (target.modes[mode] || 0) + 1;
    });

    let combined = [...Object.values(monthMap), ...Object.values(extraMonths)];
    combined.sort((a, b) => a.order - b.order);

    if (trendsScope === 'activeOnly') {
      const active = combined.filter((m) => m.receiptCount > 0 || m.collected > 0);
      if (active.length > 0) {
        combined = active;
      }
    }

    let prevCollected: number | null = null;
    return combined.map((m) => {
      // 1. FORMULA CORRECTION FOR MONTHLY DUE:
      // Net_Due = Math.max(0, Billed_Amount - Paid_Amount)
      // For May & June (Billed ₹750, Paid ₹750) -> Net Due MUST show ₹0 (Cleared)
      // For July (Billed ₹750, Paid ₹600) -> Net Due MUST show ₹150 (Pending balance)
      const netDue = Math.max(0, m.totalBilled - m.collected);

      // 2. COLLECTION EFFICIENCY (%) FORMULA:
      // Efficiency = Billed_Amount > 0 ? Math.min(100, Math.round((Paid_Amount / Billed_Amount) * 100)) : 0
      // For July (600 / 750 * 100), Efficiency shows 80%
      const recoveryRate =
        m.totalBilled > 0
          ? Math.min(100, Math.round((m.collected / m.totalBilled) * 100))
          : 0;

      let topMode = 'Cash';
      let maxCount = 0;
      Object.entries(m.modes).forEach(([k, cnt]) => {
        const countNum = Number(cnt) || 0;
        if (countNum > maxCount) {
          maxCount = countNum;
          topMode = k;
        }
      });

      const avgPerReceipt = m.receiptCount > 0 ? Math.round(m.collected / m.receiptCount) : 0;

      let growthPct: number | null = null;
      if (prevCollected !== null && prevCollected > 0) {
        growthPct = Math.round(((m.collected - prevCollected) / prevCollected) * 100);
      }
      if (m.collected > 0) {
        prevCollected = m.collected;
      }

      return {
        ...m,
        balance: netDue,
        avgPerReceipt,
        recoveryRate,
        growthPct,
        topMode,
      };
    });
  }, [trendsFeeRecords, trendsScope]);

  // Overall KPIs for the trends summary
  // 3. SESSION TOTAL ROW RE-CALCULATION:
  // Total Billed = SUM of all monthly billed amounts.
  // Total Paid = SUM of all monthly paid amounts.
  // Total Session Due = Total Billed - Total Paid (Ensure total due correctly sums up to ₹2,550 instead of ₹4,650).
  const trendsKPIs = useMemo(() => {
    let totalCollected = 0;
    let totalBilled = 0;
    let totalReceipts = 0;
    let peakMonth: { name: string; amount: number; receipts: number } | null = null;
    const modeCounts: Record<string, number> = {};

    monthlyTrendsData.forEach((m) => {
      totalCollected += m.collected;
      totalBilled += m.totalBilled;
      totalReceipts += m.receiptCount;

      if (!peakMonth || m.collected > peakMonth.amount) {
        if (m.collected > 0) {
          peakMonth = { name: m.monthFull, amount: m.collected, receipts: m.receiptCount };
        }
      }

      Object.entries(m.modes).forEach(([mode, cnt]) => {
        modeCounts[mode] = (modeCounts[mode] || 0) + (Number(cnt) || 0);
      });
    });

    const totalBalance = Math.max(0, totalBilled - totalCollected);
    const activeMonthsCount = monthlyTrendsData.filter((m) => m.collected > 0).length || 1;
    const avgMonthly = Math.round(totalCollected / activeMonthsCount);
    const overallRecovery =
      totalBilled > 0 ? Math.min(100, Math.round((totalCollected / totalBilled) * 100)) : 0;

    let topOverallMode = 'Cash';
    let maxModeCount = 0;
    Object.entries(modeCounts).forEach(([mode, cnt]) => {
      const countNum = Number(cnt) || 0;
      if (countNum > maxModeCount) {
        maxModeCount = countNum;
        topOverallMode = mode;
      }
    });

    return {
      totalCollected,
      totalBilled,
      totalBalance,
      totalReceipts,
      peakMonth,
      avgMonthly,
      overallRecovery,
      topOverallMode,
      activeMonthsCount,
    };
  }, [monthlyTrendsData]);

  // WhatsApp Fee Statement Share
  const handleShareFeeStatement = () => {
    if (!selectedStudent) return;
    const parentMobile = String(selectedStudent.Parent_Mobile || selectedStudent.Mobile_Number || '').replace(
      /\D/g,
      ''
    );
    const studentName = selectedStudent.Student_Name || (isEn ? 'Student' : 'छात्र');
    const className = getClassName(selectedStudent.Class);
    const schoolName = getSchoolConfig().schoolDisplayName;

    const message = isEn
      ? `*${schoolName} - Student Fee Statement*\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `👤 *Student:* ${studentName}\n` +
        `🆔 *Student ID:* ${selectedStudent.Student_ID || 'N/A'}\n` +
        `🏫 *Class:* ${className} | Roll No: ${selectedStudent.Roll_Number || 'N/A'}\n` +
        `👨‍👦 *Guardian:* ${selectedStudent.Father_Name || '—'}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `💰 *Session Total Due:* ₹${studentFeeSummary.totalFee.toLocaleString('en-IN')}\n` +
        `✅ *Total Paid:* ₹${studentFeeSummary.totalPaid.toLocaleString('en-IN')}\n` +
        `⚠️ *Current Balance Due:* ₹${studentFeeSummary.balance.toLocaleString('en-IN')}\n` +
        `📄 *Total Receipts:* ${studentFeeSummary.count}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `${
          studentFeeSummary.isDue
            ? `⚠️ *Notice:* Please deposit the pending fee (₹${studentFeeSummary.balance.toLocaleString('en-IN')}) at the school office on time.`
            : `🎉 *Thank you:* All fees for your child are fully paid.`
        }\n` +
        `_${schoolName} Office_`
      : `*${schoolName} - छात्र फीस स्टेटमेंट*\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `👤 *विद्यार्थी:* ${studentName}\n` +
        `🆔 *छात्र ID:* ${selectedStudent.Student_ID || 'N/A'}\n` +
        `🏫 *कक्षा:* ${className} | रोल नंबर: ${selectedStudent.Roll_Number || 'N/A'}\n` +
        `👨‍👦 *अभिभावक:* ${selectedStudent.Father_Name || '—'}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `💰 *सत्र कुल देय:* ₹${studentFeeSummary.totalFee.toLocaleString('en-IN')}\n` +
        `✅ *कुल जमा राशि:* ₹${studentFeeSummary.totalPaid.toLocaleString('en-IN')}\n` +
        `⚠️ *वर्तमान शेष बकाया:* ₹${studentFeeSummary.balance.toLocaleString('en-IN')}\n` +
        `📄 *रसीदों की संख्या:* ${studentFeeSummary.count}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `${
          studentFeeSummary.isDue
            ? `⚠️ *सूचना:* कृपया विद्यालय में समय पर बकाया फीस (₹${studentFeeSummary.balance.toLocaleString('en-IN')}) जमा कराना सुनिश्चित करें।`
            : `🎉 *धन्यवाद:* आपके बच्चे का समस्त शुल्क पूर्ण रूप से चुकता है।`
        }\n` +
        `_${schoolName} कार्यालय_`;

    const encoded = encodeURIComponent(message);
    const waUrl =
      parentMobile.length >= 10
        ? `https://wa.me/91${parentMobile.slice(-10)}?text=${encoded}`
        : `https://wa.me/?text=${encoded}`;
    window.open(waUrl, '_blank');
  };

  // WhatsApp Single Receipt Share
  const handleShareSingleReceipt = (fee: FeeCollectionRecord) => {
    const matchedStudent = students.find(
      (s) => String(s.Student_ID || '').toLowerCase() === String(fee.Student_ID || '').toLowerCase()
    );
    const studentName = matchedStudent?.Student_Name || fee.Student_ID;
    const className = matchedStudent ? getClassName(matchedStudent.Class) : 'N/A';
    const parentMobile = String(matchedStudent?.Parent_Mobile || '').replace(/\D/g, '');

    const schoolCfg = getSchoolConfig();
    const message = isEn
      ? `*${schoolCfg.schoolName} (${schoolCfg.schoolDisplayName})*\n` +
        `*Official Fee Payment Receipt*\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `📄 *Receipt No:* ${fee.Receipt_Number || 'REC-N/A'}\n` +
        `📅 *Payment Date:* ${formatDate(fee.Date)}\n` +
        `👤 *Student:* ${studentName} (ID: ${fee.Student_ID})\n` +
        `🏫 *Class:* ${className}\n` +
        `🏷️ *Fee Type:* ${formatLedgerFeeType(fee.Fee_Type || 'Monthly Tuition Fee', true)}\n` +
        `🗓️ *Period / Month:* ${fee.Month || 'Current'}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `💵 *Total Fee Amount:* ₹${(fee.Total_Amount || 0).toLocaleString('en-IN')}\n` +
        `✅ *Amount Paid:* ₹${(fee.Amount_Paid || 0).toLocaleString('en-IN')}\n` +
        `⚠️ *Balance Due:* ₹${(fee.Balance_Amount || 0).toLocaleString('en-IN')}\n` +
        `💳 *Payment Mode:* ${fee.Payment_Mode || 'Cash'}\n` +
        `✍️ *Received By:* ${fee.Received_By || managerName}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `_Thank you for the fee payment. ${schoolCfg.schoolDisplayName}_`
      : `*${schoolCfg.schoolName} (${schoolCfg.schoolDisplayName})*\n` +
        `*आधिकारिक फीस भुगतान रसीद*\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `📄 *रसीद सं:* ${fee.Receipt_Number || 'REC-N/A'}\n` +
        `📅 *भुगतान दिनांक:* ${formatDate(fee.Date)}\n` +
        `👤 *छात्र:* ${studentName} (ID: ${fee.Student_ID})\n` +
        `🏫 *कक्षा:* ${className}\n` +
        `🏷️ *शुल्क प्रकार:* ${formatLedgerFeeType(fee.Fee_Type || 'मासिक शिक्षण शुल्क', false)}\n` +
        `🗓️ *अवधि / माह:* ${fee.Month || 'Current'}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `💵 *कुल शुल्क राशि:* ₹${(fee.Total_Amount || 0).toLocaleString('en-IN')}\n` +
        `✅ *जमा की गई राशि:* ₹${(fee.Amount_Paid || 0).toLocaleString('en-IN')}\n` +
        `⚠️ *शेष बकाया राशि:* ₹${(fee.Balance_Amount || 0).toLocaleString('en-IN')}\n` +
        `💳 *भुगतान माध्यम:* ${fee.Payment_Mode || 'Cash'}\n` +
        `✍️ *प्राप्तकर्ता:* ${fee.Received_By || managerName}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `_शुल्क भुगतान के लिए धन्यवाद। ${schoolCfg.schoolDisplayName}_`;

    const encoded = encodeURIComponent(message);
    const waUrl =
      parentMobile.length >= 10
        ? `https://wa.me/91${parentMobile.slice(-10)}?text=${encoded}`
        : `https://wa.me/?text=${encoded}`;
    window.open(waUrl, '_blank');
  };

  // Print Student Statement
  const handlePrintStatement = () => {
    window.print();
  };

  return (
    <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-visible space-y-6 animate-fadeIn">
      {/* 1. TOP HEADER & PRIMARY ACTIONS */}
      <div className="bg-gradient-to-r from-[#0c2340] via-[#10316b] to-[#0c2340] rounded-t-3xl p-6 text-white">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-13 h-13 rounded-2xl bg-gradient-to-br from-amber-400 to-amber-500 text-slate-950 flex items-center justify-center text-2xl font-black shadow-lg shadow-amber-500/20 border-2 border-amber-300 shrink-0">
              <i className="fa-solid fa-file-invoice-dollar"></i>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/30 text-[10px] font-bold tracking-wider uppercase">
                  {isEn ? 'Manager Fee & Accounts Hub' : 'मैनेजर फीस एवं एकाउंट्स हब'}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                  {isEn ? 'Live Sheets Sync' : 'लाइव शीट सिंक'}
                </span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black tracking-tight mt-0.5">
                {isEn ? 'Student Fee Management & QR History' : 'छात्र फीस प्रबंधन एवं क्यूआर इतिहास'}
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                {isEn
                  ? 'Scan any student QR or search by name to view fee history, collect new fees, and send WhatsApp receipts'
                  : 'किसी भी बच्चे का क्यूआर स्कैन करके या नाम डालकर फीस का इतिहास देखें, नई फीस जमा करें और व्हाट्सएप रसीद भेजें'}
              </p>
            </div>
          </div>

          {/* Quick Action Buttons (Daily Actions + Consolidated Settings Menu) */}
          <div className="flex flex-wrap items-center gap-2 shrink-0 relative">
            <button
              type="button"
              onClick={() => onOpenAddFeeModal(selectedStudent?.Student_ID)}
              className="px-4 py-2.5 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-600 text-white font-black rounded-xl text-xs flex items-center gap-2 shadow-md cursor-pointer transition-all active:scale-95"
            >
              <i className="fa-solid fa-plus-circle text-amber-300 text-base"></i>
              <span>{isEn ? '+ Collect Fee' : '+ नई फ़ीस जमा करें'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setFamilyModalTarget(activeSelectedFamily);
                setFamilyModalOpen(true);
              }}
              className="px-3.5 py-2.5 bg-indigo-500/80 hover:bg-indigo-500 text-white font-black rounded-xl text-xs flex items-center gap-1.5 cursor-pointer transition-all active:scale-95 border border-indigo-300/40 shadow-sm"
              title={isEn ? 'View & collect fees for all siblings in a family by mobile number' : 'मोबाइल नंबर से एक परिवार के सभी बच्चों की कुल फीस देखें व 1 जगह से जमा करें'}
            >
              <i className="fa-solid fa-people-roof text-amber-300"></i>
              <span>{isEn ? 'Family Fee' : 'परिवार फीस'}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveViewMode('trends')}
              className={`px-3.5 py-2.5 font-bold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer transition-all active:scale-95 ${
                activeViewMode === 'trends'
                  ? 'bg-amber-400 text-slate-950 shadow-md ring-2 ring-amber-300'
                  : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
              title={isEn ? 'View monthly fee collection trends and summary chart' : 'मासिक फीस वसूली ट्रेंड्स एवं सारांश चार्ट देखें'}
            >
              <i className="fa-solid fa-chart-line text-sm text-amber-300"></i>
              <span>{isEn ? 'Monthly Trends' : 'मासिक ट्रेंड्स'}</span>
            </button>

            {/* Single Settings Hub Button (with fallback dropdown if standalone) */}
            {onOpenSettingsHub ? (
              <button
                type="button"
                onClick={() => onOpenSettingsHub('fees_setup')}
                className="px-3.5 py-2.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer transition-all border bg-white/10 hover:bg-white/20 text-amber-200 border-white/20"
                title={isEn ? 'Open Fee Master, UPI QR, village routes, and school settings' : 'फ़ीस मास्टर, UPI QR, गाँव रूट और स्कूल सेटिंग्स खोलें'}
              >
                <i className="fa-solid fa-sliders"></i>
                <span>{isEn ? 'Fee & School Settings' : 'फ़ीस व स्कूल सेटिंग्स'}</span>
              </button>
            ) : (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowFeeSettingsMenu((v) => !v)}
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer transition-all border ${
                    showFeeSettingsMenu
                      ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-md'
                      : 'bg-white/10 hover:bg-white/20 text-amber-200 border-white/20'
                  }`}
                  title={isEn ? 'Fee Master, UPI QR, and Apps Script settings' : 'फीस मास्टर, UPI QR और Apps Script सेटिंग्स'}
                >
                  <i className="fa-solid fa-gear"></i>
                  <span>{isEn ? 'Fee Settings' : 'फीस सेटिंग्स'}</span>
                  <i className={`fa-solid fa-chevron-${showFeeSettingsMenu ? 'up' : 'down'} text-[10px]`}></i>
                </button>

                {showFeeSettingsMenu && (
                  <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-white text-slate-900 shadow-2xl border border-slate-200 p-2 z-50 space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShowFeeSettingsMenu(false);
                        setIsFeeMasterModalOpen(true);
                      }}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-amber-50 text-left text-xs font-black text-slate-900 flex items-center gap-2.5 cursor-pointer"
                    >
                      <i className="fa-solid fa-sliders text-amber-600 w-4 text-center"></i>
                      <span>{isEn ? 'Fee Master Settings (Class Fees)' : 'फीस मास्टर सेटिंग्स'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowFeeSettingsMenu(false);
                        setUpiSettingsForm(upiSettings);
                        setShowUpiSettingsModal(true);
                      }}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-emerald-50 text-left text-xs font-black text-slate-900 flex items-center gap-2.5 cursor-pointer"
                    >
                      <i className="fa-solid fa-qrcode text-emerald-600 w-4 text-center"></i>
                      <span>{isEn ? 'UPI QR Payment Settings' : 'UPI QR पेमेंट सेटिंग्स'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowFeeSettingsMenu(false);
                        setShowAppsScriptModal(true);
                      }}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-indigo-50 text-left text-xs font-bold text-slate-800 flex items-center gap-2.5 cursor-pointer border-t border-slate-100 pt-2.5"
                    >
                      <i className="fa-solid fa-code text-indigo-600 w-4 text-center"></i>
                      <span>{isEn ? 'Auto Monthly Fee (Apps Script)' : 'ऑटो मासिक फीस (Apps Script)'}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={onRefreshFees}
              disabled={loadingFees}
              className="px-3 py-2.5 bg-white/10 hover:bg-white/20 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
              title={isEn ? 'Refresh Fee Records' : 'फीस रिकॉर्ड रीफ्रेश करें'}
            >
              <i className={`fa-solid fa-rotate-right ${loadingFees ? 'fa-spin' : ''}`}></i>
              <span className="hidden sm:inline">{isEn ? 'Refresh' : 'रीफ्रेश'}</span>
            </button>
          </div>
        </div>

        {/* Global Summary Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mt-6 pt-5 border-t border-white/10 text-slate-200">
          {/* Card 1: Total Receipts (Clickable to jump to School Ledger) */}
          <div
            onClick={handleNavigateToLedger}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleNavigateToLedger();
              }
            }}
            className="bg-white/5 hover:bg-white/15 backdrop-blur-xs p-3 rounded-2xl border border-white/10 hover:border-amber-400/50 cursor-pointer transition-all duration-200 hover:scale-[1.02] active:scale-98 group shadow-sm flex flex-col justify-between"
            title={isEn ? 'Click to jump directly to All School Ledger' : "क्लिक करें: सीधे 'समस्त स्कूल लेजर' पर जाएं"}
          >
            <div className="flex items-center justify-between">
              <div className="text-[10px] text-slate-300 uppercase tracking-wider font-semibold group-hover:text-amber-200 transition-colors">
                {isEn ? 'Total Receipts' : 'कुल स्कूल रसीदें'}
              </div>
              <span className="text-[9px] text-amber-300 bg-amber-400/20 px-1.5 py-0.5 rounded font-bold group-hover:bg-amber-400 group-hover:text-slate-950 transition-colors flex items-center gap-1">
                <span>{isEn ? 'Ledger' : 'लेजर'}</span>
                <i className="fa-solid fa-arrow-down text-[8px]"></i>
              </span>
            </div>
            <div className="text-lg sm:text-xl font-black text-amber-300 mt-1 flex items-baseline justify-between">
              <span>{schoolFeeTotals.totalReceipts}</span>
              <span className="text-[10px] font-bold text-slate-300 group-hover:text-amber-200 flex items-center gap-1">
                <span>{isEn ? 'View' : 'देखें'}</span>
                <i className="fa-solid fa-chevron-right text-[8px]"></i>
              </span>
            </div>
          </div>

          <div className="bg-white/5 backdrop-blur-xs p-3 rounded-2xl border border-white/10 flex flex-col justify-between">
            <div className="text-[10px] text-slate-300 uppercase tracking-wider font-semibold">
              {isEn ? 'Total Collected' : 'प्राप्त कुल राशि'}
            </div>
            <div className="text-lg sm:text-xl font-black text-emerald-300 mt-1">
              ₹{schoolFeeTotals.collected.toLocaleString('en-IN')}
            </div>
          </div>

          <div className="bg-white/5 backdrop-blur-xs p-3 rounded-2xl border border-white/10 flex flex-col justify-between">
            <div className="text-[10px] text-slate-300 uppercase tracking-wider font-semibold">
              {isEn ? 'Pending Dues' : 'अपेक्षित कुल बकाया'}
            </div>
            <div className="text-lg sm:text-xl font-black text-rose-300 mt-1">
              ₹{schoolFeeTotals.balance.toLocaleString('en-IN')}
            </div>
          </div>

          {/* Card 4: Total Advance Fee */}
          <div className="bg-white/5 backdrop-blur-xs p-3 rounded-2xl border border-white/10 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <div className="text-[10px] text-slate-300 uppercase tracking-wider font-semibold">
                {isEn ? 'Total Advance Fee' : 'कुल अग्रिम जमा'}
              </div>
              <span className="text-[9px] font-black uppercase px-1.5 py-0.2 rounded bg-purple-400/25 text-purple-200 border border-purple-400/40">
                {isEn ? 'Advance' : 'अग्रिम'}
              </span>
            </div>
            <div className="text-lg sm:text-xl font-black text-purple-300 mt-1">
              ₹{(schoolFeeTotals.totalAdvance || 0).toLocaleString('en-IN')}
            </div>
          </div>

          {/* Card 5: Fee Waiver Summary (Clickable to jump to Fee Waivers Tab) */}
          <div
            onClick={() => setActiveViewMode('feeWaivers')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setActiveViewMode('feeWaivers');
              }
            }}
            className="col-span-2 sm:col-span-1 bg-amber-400/15 hover:bg-amber-400/25 backdrop-blur-xs p-3 rounded-2xl border border-amber-300/35 hover:border-amber-300 cursor-pointer transition-all duration-200 flex flex-col justify-between shadow-sm"
            title={isEn ? 'Click to view all students with fee waivers or monthly discounts' : 'क्लिक करें: फीस माफी वाले सभी छात्रों की पूरी सूची देखें'}
          >
            <div className="flex items-center justify-between gap-1">
              <div className="text-[10px] text-amber-200 uppercase tracking-wider font-semibold">
                {isEn ? 'Waivers / Discounts' : 'माफी / मासिक छूट'}
              </div>
              <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-400 text-slate-950">
                {waivedSummary.totalWaivedStudents + discountedSummary.totalDiscountedStudents} {isEn ? 'students' : 'छात्र'}
              </span>
            </div>
            <div className="text-lg sm:text-xl font-black text-amber-300 mt-1 flex items-baseline justify-between gap-1">
              <span>₹{(waivedSummary.totalWaivedAmountTillDate + discountedSummary.totalDiscountTillDate).toLocaleString('en-IN')}</span>
              <span className="text-[10px] font-bold text-amber-200">{isEn ? 'List →' : 'सूची →'}</span>
            </div>
          </div>
        </div>

        {/* Current-Month Triggered Tuition & Zero-Paid Quick Strip */}
        <div className="mt-3 pt-3 border-t border-white/10 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-xs tabular-nums">
          <div className="flex flex-wrap items-center gap-2 text-slate-200">
            <span className="px-2.5 py-1 rounded-xl bg-white/10 border border-white/15 font-bold text-amber-200 flex items-center gap-1.5">
              <i className="fa-solid fa-calendar-check"></i>
              <span>
                {isEn
                  ? `${monthTriggerSummary.currentMonthName} ${monthTriggerSummary.currentYear} Auto-Trigger: ${monthTriggerSummary.triggeredStudentsCount} students · ₹${monthTriggerSummary.totalTriggeredAmount.toLocaleString('en-IN')}`
                  : `${formatLedgerMonth(monthTriggerSummary.currentMonthName, false)} ${monthTriggerSummary.currentYear} ऑटो-ट्रिगर: ${monthTriggerSummary.triggeredStudentsCount} छात्र · ₹${monthTriggerSummary.totalTriggeredAmount.toLocaleString('en-IN')}`}
              </span>
            </span>
            <span className="px-2 py-1 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 font-semibold text-[11px]">
              {isEn
                ? `✓ Paid this month: ${monthTriggerSummary.paidThisMonthCount} students (₹${monthTriggerSummary.collectedThisMonthFromTrigger.toLocaleString('en-IN')})`
                : `✓ इस माह जमा: ${monthTriggerSummary.paidThisMonthCount} छात्र (₹${monthTriggerSummary.collectedThisMonthFromTrigger.toLocaleString('en-IN')})`}
            </span>
            <span className="px-2 py-1 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-200 font-semibold text-[11px]">
              {isEn
                ? `⏳ Pending this month: ${monthTriggerSummary.pendingThisMonthCount} students (₹${monthTriggerSummary.pendingThisMonthFromTrigger.toLocaleString('en-IN')})`
                : `⏳ इस माह बाकी: ${monthTriggerSummary.pendingThisMonthCount} छात्र (₹${monthTriggerSummary.pendingThisMonthFromTrigger.toLocaleString('en-IN')})`}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setRegisterInitialFilter('zero_paid');
              setRegisterFilterEpoch((e) => e + 1);
              setActiveViewMode('classRegister');
            }}
            className="px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-100 font-bold text-[11px] flex items-center justify-between lg:justify-start gap-2 cursor-pointer transition-colors shrink-0"
            title={isEn ? 'Students who have paid ₹0 across the entire session so far' : 'वे छात्र जिनकी पूरे सत्र में अभी तक ₹0 फीस जमा हुई है'}
          >
            <span>
              {isEn ? (
                <>🚫 ₹0 Paid so far: <strong>{monthTriggerSummary.neverPaidCount} students</strong> (₹{monthTriggerSummary.neverPaidTotalDue.toLocaleString('en-IN')} due)</>
              ) : (
                <>🚫 अभी तक ₹0 जमा: <strong>{monthTriggerSummary.neverPaidCount} छात्र</strong> (₹{monthTriggerSummary.neverPaidTotalDue.toLocaleString('en-IN')} बकाया)</>
              )}
            </span>
            <span className="text-amber-300 font-black">{isEn ? 'Class Register →' : 'क्लास रजिस्टर →'}</span>
          </button>
        </div>
      </div>

      {/* 2. SEARCH & DISCOVERY BAR */}
      <div className="px-6 space-y-4">
        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
          {/* Main Search Input */}
          <div className="relative flex-1">
            <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 text-sm pointer-events-none">
              <i className="fa-solid fa-magnifying-glass"></i>
            </span>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={isEn ? 'Search student name, ID (e.g. 57dd106d), roll no, or mobile...' : 'छात्र का नाम, आईडी (जैसे 57dd106d), रोल नंबर, या मोबाइल नंबर लिखें...'}
              className="w-full pl-10 pr-10 py-3 rounded-2xl border border-slate-300 focus:border-blue-900 focus:ring-2 focus:ring-blue-900/20 text-xs sm:text-sm outline-none bg-slate-50/70 focus:bg-white transition-all shadow-2xs"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 text-sm cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>

          {/* QR Scan Button */}
          <button
            type="button"
            onClick={onTriggerQRScan}
            className="px-4 py-3 bg-amber-400 hover:bg-amber-500 text-slate-950 font-black rounded-2xl text-xs flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95 shrink-0"
            title={isEn ? 'Scan QR Code' : 'QR कोड स्कैन करें'}
          >
            <i className="fa-solid fa-camera"></i>
            <span>{isEn ? 'Scan QR' : 'QR कोड स्कैन'}</span>
          </button>

          {/* Clean 5-Tab Main Navigation Bar (Class Register & All School Ledger stay front-and-center) */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-2xl shrink-0 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveViewMode('student')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeViewMode === 'student' || activeViewMode === 'family'
                  ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              <i className="fa-solid fa-user-graduate text-xs"></i>
              <span>{isEn ? '💵 Fees & Account' : '💵 फ़ीस जमा व खाता'}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveViewMode('classRegister')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeViewMode === 'classRegister'
                  ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              <i className="fa-solid fa-table-list text-xs"></i>
              <span>{isEn ? '📒 Class Register' : '📒 क्लास रजिस्टर'}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveViewMode('allLedger')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeViewMode === 'allLedger'
                  ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              <i className="fa-solid fa-book text-xs"></i>
              <span>{isEn ? '📚 School Ledger' : '📚 समस्त स्कूल लेजर'}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveViewMode('recovery')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeViewMode === 'recovery' || activeViewMode === 'promises' || activeViewMode === 'feeWaivers'
                  ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              <i className="fa-solid fa-headset text-xs"></i>
              <span>{isEn ? '📞 Recovery, Promises & Waivers' : '📞 बकाया वसूली, वादे व छूट'}</span>
              {urgentPromisesCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-black tabular-nums">
                  {urgentPromisesCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveViewMode('upiQueue')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeViewMode === 'upiQueue'
                  ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              <i className="fa-solid fa-mobile-screen-button text-xs"></i>
              <span>{isEn ? '📱 UPI Verify' : '📱 UPI सत्यापन'}</span>
              {pendingUpiCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-black tabular-nums">
                  {pendingUpiCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Search Results Dropdown when user types */}
        {searchTerm.trim().length > 0 && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-2 animate-fadeIn max-h-72 overflow-y-auto">
            {searchBarMatchedFamilies.length > 0 && (
              <div className="p-2.5 bg-indigo-50 border border-indigo-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-bold text-indigo-950 flex items-center gap-2">
                  <i className="fa-solid fa-people-roof text-indigo-600"></i>
                  <span>
                    {isEn ? (
                      <>
                        Family Match ({searchBarMatchedFamilies[0].fatherName} • 📱 {searchBarMatchedFamilies[0].displayMobile} •{' '}
                        {searchBarMatchedFamilies[0].members.length} children): Total Due{' '}
                      </>
                    ) : (
                      <>
                        परिवार मिलान ({searchBarMatchedFamilies[0].fatherName} • 📱 {searchBarMatchedFamilies[0].displayMobile} •{' '}
                        {searchBarMatchedFamilies[0].members.length} बच्चे): कुल बकाया{' '}
                      </>
                    )}
                    <strong className="text-rose-700">₹{searchBarMatchedFamilies[0].totalDue.toLocaleString('en-IN')}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFamilyKey(searchBarMatchedFamilies[0].mobileKey);
                      setFamilySearchQuery(searchBarMatchedFamilies[0].displayMobile);
                      setActiveViewMode('family');
                      setSearchTerm('');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-100 text-indigo-900 border border-indigo-300 font-bold text-[11px] cursor-pointer"
                  >
                    {isEn ? 'View All Children' : 'सभी बच्चे देखें'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFamilyModalTarget(searchBarMatchedFamilies[0]);
                      setFamilyModalOpen(true);
                      setSearchTerm('');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-black text-[11px] cursor-pointer"
                  >
                    {isEn ? 'Collect Together →' : '1 जगह से फीस जमा करें →'}
                  </button>
                </div>
              </div>
            )}
            <div className="text-[11px] font-bold text-slate-500 flex items-center justify-between px-1">
              <span>{isEn ? `Search Results (${filteredStudents.length} found)` : `खोज परिणाम (${filteredStudents.length} छात्र मिले)`}</span>
              <span>{isEn ? 'Click a student to view complete fee history' : 'छात्र पर क्लिक करके उसका पूरा फीस इतिहास देखें'}</span>
            </div>
            {filteredStudents.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">
                {isEn ? `No student found matching '${searchTerm}'` : `'${searchTerm}' से मिलता-जुलता कोई छात्र नहीं मिला`}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {filteredStudents.slice(0, 9).map((st) => (
                  <button
                    key={st.Student_ID}
                    type="button"
                    onClick={() => {
                      setSelectedStudent(st);
                      setActiveViewMode('student');
                      setSearchTerm('');
                    }}
                    className="p-2.5 bg-white hover:bg-amber-50/70 border border-slate-200 hover:border-amber-300 rounded-xl text-left flex items-center gap-2.5 text-xs transition-colors cursor-pointer group"
                  >
                    <div className="w-9 h-9 rounded-xl bg-[#0c2340] text-amber-400 font-bold flex items-center justify-center text-xs shrink-0 overflow-hidden">
                      {Boolean(getStudentPhoto && getStudentPhoto(st)) ? (
                        <img
                          src={getStudentPhoto(st) || undefined}
                          alt={st.Student_Name}
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            (e.target as HTMLElement).style.display = 'none';
                          }}
                        />
                      ) : (
                        st.Student_Name?.charAt(0) || 'S'
                      )}
                    </div>
                    <div className="truncate flex-1 min-w-0">
                      <div className="font-bold text-slate-900 truncate group-hover:text-blue-900">
                        {st.Student_Name}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {getClassName(st.Class)} • ID: <span className="font-mono font-bold">{st.Student_ID}</span>
                      </div>
                    </div>
                    <i className="fa-solid fa-chevron-right text-[10px] text-slate-300 group-hover:text-amber-600 shrink-0"></i>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Sub-navigation Strip for Unified Fee Account (Student / Family) */}
      {(activeViewMode === 'student' || activeViewMode === 'family') && (
        <div className="px-6 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveViewMode('student')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer flex items-center gap-1.5 ${
              activeViewMode === 'student'
                ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <i className="fa-solid fa-user-graduate"></i>
            <span>{isEn ? '👤 Single Student Fee History' : '👤 एक छात्र फ़ीस इतिहास'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveViewMode('family')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer flex items-center gap-1.5 ${
              activeViewMode === 'family'
                ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <i className="fa-solid fa-people-roof"></i>
            <span>{isEn ? '👨‍👧‍👦 Family / Mobile Fees' : '👨‍👧‍👦 पूरा परिवार / मोबाइल फ़ीस'}</span>
          </button>
        </div>
      )}

      {/* Sub-navigation Strip for Unified Recovery, Promises & Waivers */}
      {(activeViewMode === 'recovery' || activeViewMode === 'promises' || activeViewMode === 'feeWaivers') && (
        <div className="px-6 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveViewMode('recovery')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer flex items-center gap-1.5 ${
              activeViewMode === 'recovery'
                ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <i className="fa-solid fa-headset"></i>
            <span>{isEn ? '📞 Call & Dues Recovery Queue' : '📞 कॉल व बकाया वसूली कतार'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveViewMode('promises')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer flex items-center gap-1.5 ${
              activeViewMode === 'promises'
                ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <i className="fa-solid fa-handshake"></i>
            <span>{isEn ? `🤝 Fee Promises (${feePromises.filter((p) => p.status === 'Pending').length})` : `🤝 फ़ीस वादे (${feePromises.filter((p) => p.status === 'Pending').length})`}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveViewMode('feeWaivers')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer flex items-center gap-1.5 ${
              activeViewMode === 'feeWaivers'
                ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <i className="fa-solid fa-hand-holding-heart"></i>
            <span>
              {isEn
                ? `🎁 Waivers & Monthly Discounts (${waivedSummary.totalWaivedStudents + discountedSummary.totalDiscountedStudents})`
                : `🎁 माफ़ी व मासिक छूट (${waivedSummary.totalWaivedStudents + discountedSummary.totalDiscountedStudents})`}
            </span>
          </button>
        </div>
      )}

      {/* 2.5 VIEW MODE: MONTHLY FEE COLLECTION TRENDS & SUMMARY (RECHARTS) */}
      {activeViewMode === 'trends' && (
        <div className="px-6 pb-6 space-y-6 animate-fadeIn">
          {/* Section Banner Header */}
          <div className="bg-gradient-to-br from-slate-900 via-[#0c2340] to-slate-900 text-white rounded-3xl p-6 border border-slate-800 shadow-md">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold uppercase tracking-wider">
                    {isEn ? 'Executive Analytics' : 'वित्तीय विश्लेषण'}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 text-[10px] font-bold">
                    {isEn ? 'Live Trends' : 'लाइव ट्रेंड्स'}
                  </span>
                </div>
                <h3 className="text-xl sm:text-2xl font-black mt-1 text-white">
                  {isEn ? 'Monthly Fee Collection Analysis & Financial Trends' : 'मासिक फीस वसूली विश्लेषण एवं वित्तीय ट्रेंड्स'}
                </h3>
                <p className="text-xs text-slate-300 mt-1 max-w-2xl">
                  {isEn
                    ? 'Chronological analysis of monthly fee collection, total billed, and pending dues across the school. Track financial progress month by month with the line chart.'
                    : 'संपूर्ण विद्यालय के मासिक शुल्क संग्रहण, कुल देय एवं शेष बकाया का क्रमिक विश्लेषण। रेखा ग्राफ के माध्यम से प्रत्येक माह की वित्तीय प्रगति का अवलोकन करें।'}
                </p>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer transition-colors border border-white/10"
                  title={isEn ? 'Print Summary Report' : 'सारांश रिपोर्ट प्रिंट करें'}
                >
                  <i className="fa-solid fa-print"></i>
                  <span>{isEn ? 'Print Summary' : 'प्रिंट सारांश'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAddFeeModal()}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer transition-all shadow-md active:scale-95"
                >
                  <i className="fa-solid fa-plus-circle text-amber-300"></i>
                  <span>{isEn ? '+ Collect Fee' : '+ नई फीस जमा'}</span>
                </button>
              </div>
            </div>

            {/* Top Key Metrics Row */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mt-6 pt-5 border-t border-white/10">
              {/* Total Collected */}
              <div className="bg-white/5 backdrop-blur-xs p-3.5 rounded-2xl border border-white/10">
                <span className="text-[10px] text-slate-300 uppercase tracking-wider font-semibold block">
                  {isEn ? 'Total Collected' : 'कुल संचित वसूली'}
                </span>
                <span className="text-xl sm:text-2xl font-black text-emerald-300 mt-1 block">
                  ₹{trendsKPIs.totalCollected.toLocaleString('en-IN')}
                </span>
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  {isEn ? `${trendsKPIs.totalReceipts} receipts recorded` : `कुल ${trendsKPIs.totalReceipts} रसीदें दर्ज`}
                </span>
              </div>

              {/* Peak Collection Month */}
              <div className="bg-white/5 backdrop-blur-xs p-3.5 rounded-2xl border border-white/10">
                <span className="text-[10px] text-slate-300 uppercase tracking-wider font-semibold block">
                  {isEn ? 'Peak Month' : 'उच्चतम वसूली माह'}
                </span>
                <span className="text-xl sm:text-2xl font-black text-amber-300 mt-1 block truncate">
                  {trendsKPIs.peakMonth ? trendsKPIs.peakMonth.name : '—'}
                </span>
                <span className="text-[10px] text-amber-200/80 mt-0.5 block">
                  {trendsKPIs.peakMonth
                    ? `₹${trendsKPIs.peakMonth.amount.toLocaleString('en-IN')} (${trendsKPIs.peakMonth.receipts} ${isEn ? 'receipts' : 'रसीदें'})`
                    : (isEn ? 'No records' : 'कोई रिकॉर्ड नहीं')}
                </span>
              </div>

              {/* Average Monthly */}
              <div className="bg-white/5 backdrop-blur-xs p-3.5 rounded-2xl border border-white/10">
                <span className="text-[10px] text-slate-300 uppercase tracking-wider font-semibold block">
                  {isEn ? 'Avg Monthly' : 'औसत मासिक संग्रह'}
                </span>
                <span className="text-xl sm:text-2xl font-black text-sky-300 mt-1 block">
                  ₹{trendsKPIs.avgMonthly.toLocaleString('en-IN')}
                </span>
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  {isEn ? `Average across ${trendsKPIs.activeMonthsCount} active months` : `सक्रिय ${trendsKPIs.activeMonthsCount} महीनों का औसत`}
                </span>
              </div>

              {/* Collection Recovery Rate */}
              <div className="bg-white/5 backdrop-blur-xs p-3.5 rounded-2xl border border-white/10">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-slate-300 uppercase tracking-wider font-semibold block">
                    {isEn ? 'Recovery Rate' : 'वसूली दर'}
                  </span>
                  <span className="text-[9px] px-1.5 py-0.2 rounded font-extrabold uppercase bg-emerald-500/30 text-emerald-300 border border-emerald-400/30">
                    {trendsKPIs.overallRecovery}%
                  </span>
                </div>
                <span className="text-xl sm:text-2xl font-black text-emerald-400 mt-1 block">
                  {trendsKPIs.overallRecovery}%
                </span>
                <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden mt-1.5">
                  <div
                    className="bg-emerald-400 h-full rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.max(0, trendsKPIs.overallRecovery))}%` }}
                  ></div>
                </div>
              </div>

              {/* Top Payment Mode */}
              <div className="bg-white/5 backdrop-blur-xs p-3.5 rounded-2xl border border-white/10 col-span-2 lg:col-span-1">
                <span className="text-[10px] text-slate-300 uppercase tracking-wider font-semibold block">
                  {isEn ? 'Top Payment Mode' : 'प्रमुख भुगतान माध्यम'}
                </span>
                <span className="text-xl sm:text-2xl font-black text-purple-300 mt-1 block flex items-center gap-1.5">
                  <i className="fa-solid fa-money-bill-transfer text-base text-purple-400"></i>
                  <span>{trendsKPIs.topOverallMode}</span>
                </span>
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  {isEn ? 'Most preferred by parents' : 'अधिकांश अभिभावकों की पसंद'}
                </span>
              </div>
            </div>
          </div>

          {/* Interactive Chart Control Toolbar */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            {/* Metric Mode Filter */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-slate-600 mr-1 flex items-center gap-1">
                <i className="fa-solid fa-sliders text-amber-600 text-[11px]"></i>
                <span>{isEn ? 'Chart Metrics:' : 'चार्ट मेट्रिक्स:'}</span>
              </span>
              <button
                type="button"
                onClick={() => setTrendsMetricFilter('all')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  trendsMetricFilter === 'all'
                    ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                    : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                {isEn ? 'All Financials' : 'समस्त वित्तीय आंकड़े'}
              </button>
              <button
                type="button"
                onClick={() => setTrendsMetricFilter('collectionOnly')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  trendsMetricFilter === 'collectionOnly'
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                {isEn ? 'Collection Only' : 'केवल वसूली ट्रेंड'}
              </button>
              <button
                type="button"
                onClick={() => setTrendsMetricFilter('collectionVsDue')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  trendsMetricFilter === 'collectionVsDue'
                    ? 'bg-rose-700 text-white shadow-xs'
                    : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                {isEn ? 'Paid vs Due' : 'वसूली बनाम बकाया'}
              </button>
            </div>

            {/* Scope & Class Filter Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Scope Selector */}
              <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setTrendsScope('allSession')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    trendsScope === 'allSession'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title={isEn ? 'Show all 12 months of the academic session' : 'शैक्षणिक सत्र के सभी 12 माह दिखाएं'}
                >
                  {isEn ? 'Full Session (12m)' : 'पूरा सत्र (12 माह)'}
                </button>
                <button
                  type="button"
                  onClick={() => setTrendsScope('activeOnly')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    trendsScope === 'activeOnly'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title={isEn ? 'Show only months with fee transactions' : 'केवल वही माह जिनमें फीस जमा हुई है'}
                >
                  {isEn ? 'Active Months' : 'सक्रिय माह'}
                </button>
              </div>

              {/* Class Filter */}
              <div className="flex items-center gap-1.5">
                <select
                  value={trendsClassFilter}
                  onChange={(e) => setTrendsClassFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs bg-white outline-none font-semibold text-slate-800"
                >
                  <option value="all">{isEn ? 'Class: All Classes' : 'कक्षा: सभी कक्षाएँ'}</option>
                  {trendsClassOptions.map((c) => (
                    <option key={c} value={c}>
                      {isEn ? 'Class' : 'कक्षा'}: {getClassName(c)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* RECHARTS LINE CHART CONTAINER */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 font-bold flex items-center justify-center text-sm border border-emerald-200 shrink-0">
                  <i className="fa-solid fa-chart-line"></i>
                </div>
                <div>
                  <h4 className="text-base font-black text-slate-900">
                    {isEn ? 'Fee Collection Trend Chart' : 'मासिक फीस वसूली प्रवृत्ति रेखा'}
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    {trendsClassFilter === 'all'
                      ? (isEn ? 'Monthly collection progress across all classes' : 'समस्त कक्षाओं के लिए मासिक संग्रहण प्रगति')
                      : (isEn
                          ? `Monthly collection progress for Class ${getClassName(trendsClassFilter)}`
                          : `कक्षा ${getClassName(trendsClassFilter)} के लिए मासिक संग्रहण प्रगति`)}
                  </span>
                </div>
              </div>

              {/* Live Legend indicator */}
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-emerald-200"></span>
                  <span className="font-semibold text-slate-700">{isEn ? 'Collected (Paid)' : 'जमा वसूली'}</span>
                </div>
                {trendsMetricFilter === 'all' && (
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-1 bg-slate-900 border-t-2 border-dashed border-slate-900"></span>
                    <span className="font-semibold text-slate-700">{isEn ? 'Total Billed' : 'कुल देय'}</span>
                  </div>
                )}
                {(trendsMetricFilter === 'all' || trendsMetricFilter === 'collectionVsDue') && (
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-full bg-rose-500 ring-2 ring-rose-200"></span>
                    <span className="font-semibold text-slate-700">{isEn ? 'Pending Due' : 'शेष बकाया'}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Recharts LineChart Component */}
            <div className="w-full pt-2" style={{ minHeight: '340px' }}>
              <ResponsiveContainer width="100%" height={340}>
                <LineChart
                  data={monthlyTrendsData}
                  margin={{ top: 20, right: 30, left: 15, bottom: 10 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                  <XAxis
                    dataKey="monthShort"
                    tick={{ fill: '#334155', fontSize: 12, fontWeight: 700 }}
                    tickLine={false}
                    axisLine={{ stroke: '#cbd5e1' }}
                  />
                  <YAxis
                    tick={{ fill: '#64748b', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(val) =>
                      `₹${val >= 1000 ? `${(val / 1000).toFixed(0)}k` : val}`
                    }
                  />
                  <Tooltip content={<TrendsTooltip />} />
                  <Legend
                    wrapperStyle={{ paddingTop: '16px', fontSize: '12px', fontWeight: 600 }}
                  />
                  {trendsKPIs.avgMonthly > 0 && (
                    <ReferenceLine
                      y={trendsKPIs.avgMonthly}
                      stroke="#94a3b8"
                      strokeDasharray="4 4"
                      label={{
                        value: `Avg: ₹${trendsKPIs.avgMonthly.toLocaleString('en-IN')}`,
                        position: 'insideTopRight',
                        fill: '#64748b',
                        fontSize: 10,
                        fontWeight: 600,
                      }}
                    />
                  )}
                  <Line
                    type="monotone"
                    dataKey="collected"
                    name={isEn ? 'Collection (₹)' : 'फीस वसूली (₹)'}
                    stroke="#10b981"
                    strokeWidth={3}
                    dot={{ r: 5, fill: '#10b981', stroke: '#ffffff', strokeWidth: 2 }}
                    activeDot={{ r: 7, fill: '#059669', stroke: '#ffffff', strokeWidth: 3 }}
                  />
                  {trendsMetricFilter === 'all' && (
                    <Line
                      type="monotone"
                      dataKey="totalBilled"
                      name={isEn ? 'Total Billed (₹)' : 'कुल देय शुल्क (₹)'}
                      stroke="#0c2340"
                      strokeWidth={2}
                      strokeDasharray="4 4"
                      dot={{ r: 3, fill: '#0c2340' }}
                    />
                  )}
                  {(trendsMetricFilter === 'all' || trendsMetricFilter === 'collectionVsDue') && (
                    <Line
                      type="monotone"
                      dataKey="balance"
                      name={isEn ? 'Pending Due (₹)' : 'शेष बकाया (₹)'}
                      stroke="#f43f5e"
                      strokeWidth={2}
                      dot={{ r: 4, fill: '#f43f5e', stroke: '#ffffff', strokeWidth: 1 }}
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between text-xs text-slate-500 pt-2 border-t border-slate-100">
              <span className="flex items-center gap-1.5">
                <i className="fa-solid fa-circle-info text-amber-500"></i>
                <span>{isEn ? 'Hover over any point on the chart to inspect that month in detail.' : 'चार्ट के किसी भी बिंदु पर होवर करके उस माह का विस्तृत विवरण देखें।'}</span>
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                {isEn ? `${monthlyTrendsData.length} months analyzed` : `कुल ${monthlyTrendsData.length} माह विश्लेषित`}
              </span>
            </div>
          </div>

          {/* MONTHLY BREAKDOWN TABLE & DRILLDOWN */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 font-bold flex items-center justify-center text-sm border border-amber-200 shrink-0">
                  <i className="fa-solid fa-table-list"></i>
                </div>
                <div>
                  <h4 className="text-base font-black text-slate-900">
                    {isEn ? 'Monthly Breakdown Table' : 'मासिक विवरण एवं वित्तीय संतुलन तालिका'}
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    {isEn
                      ? 'Fee collection, billed totals, recovery efficiency, and month-over-month growth'
                      : 'प्रत्येक शैक्षणिक माह का शुल्क संग्रहण, देय राशि, वसूली दक्षता एवं माह-दर-माह वृद्धि'}
                  </span>
                </div>
              </div>

              <div className="text-xs text-slate-500">
                {isEn ? 'Active transaction months: ' : 'सक्रिय लेनदेन माह: '}<strong>{trendsKPIs.activeMonthsCount}</strong>
              </div>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-slate-200">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-[#0c2340] text-amber-300 uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-4 py-3">{isEn ? 'Month' : 'माह'}</th>
                    <th className="px-3 py-3 text-center">{isEn ? 'Receipts' : 'रसीदें'}</th>
                    <th className="px-4 py-3 text-right">{isEn ? 'Paid (₹)' : 'जमा वसूली (₹)'}</th>
                    <th className="px-4 py-3 text-right">{isEn ? 'Billed (₹)' : 'कुल देय (₹)'}</th>
                    <th className="px-4 py-3 text-right">{isEn ? 'Net Due (₹)' : 'शुद्ध बकाया (₹)'}</th>
                    <th className="px-3.5 py-3 text-center">{isEn ? 'Efficiency %' : 'वसूली दक्षता %'}</th>
                    <th className="px-3.5 py-3 text-center">{isEn ? 'Trend' : 'वृद्धि दर'}</th>
                    <th className="px-3.5 py-3">{isEn ? 'Top Mode' : 'प्रमुख माध्यम'}</th>
                    <th className="px-3 py-3 text-center">{isEn ? 'Ledger' : 'लेजर देखें'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {monthlyTrendsData.map((m) => {
                    const isPeak =
                      trendsKPIs.peakMonth &&
                      trendsKPIs.peakMonth.name === m.monthFull &&
                      m.collected > 0;
                    const hasData = m.receiptCount > 0 || m.collected > 0;

                    return (
                      <tr
                        key={m.monthKey}
                        className={`hover:bg-slate-50 transition-colors ${
                          isPeak ? 'bg-amber-50/40 font-semibold' : ''
                        }`}
                      >
                        {/* Month Name */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">{m.monthFull}</span>
                            {isPeak && (
                              <span className="px-1.5 py-0.5 rounded-md bg-amber-400 text-slate-950 font-black text-[9px] uppercase tracking-wider">
                                Peak 🏆
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Receipts Count */}
                        <td className="px-3 py-3 text-center whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md font-mono text-[11px] font-bold ${
                              m.receiptCount > 0
                                ? 'bg-blue-50 text-blue-900 border border-blue-200'
                                : 'text-slate-400'
                            }`}
                          >
                            {m.receiptCount}
                          </span>
                        </td>

                        {/* Amount Collected */}
                        <td className="px-4 py-3 text-right whitespace-nowrap font-black font-mono text-emerald-700 text-sm">
                          ₹{m.collected.toLocaleString('en-IN')}
                        </td>

                        {/* Total Billed */}
                        <td className="px-4 py-3 text-right whitespace-nowrap font-mono text-slate-600">
                          ₹{m.totalBilled.toLocaleString('en-IN')}
                        </td>

                        {/* Balance / Net Due */}
                        <td className="px-4 py-3 text-right whitespace-nowrap font-mono font-bold">
                          {m.balance === 0 && m.totalBilled > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <i className="fa-solid fa-circle-check text-[10px]"></i>
                              <span>{isEn ? '₹0 (Cleared)' : '₹0 (पूर्ण चुकता)'}</span>
                            </span>
                          ) : m.balance > 0 ? (
                            <span className="text-rose-700 font-extrabold">
                              ₹{m.balance.toLocaleString('en-IN')}
                            </span>
                          ) : (
                            <span className="text-slate-400">₹0</span>
                          )}
                        </td>

                        {/* Collection Efficiency (%) */}
                        <td className="px-3.5 py-3 text-center whitespace-nowrap">
                          {m.totalBilled > 0 ? (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                m.recoveryRate >= 80
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : m.recoveryRate >= 50
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {m.recoveryRate}%
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>

                        {/* Growth % vs Previous Month */}
                        <td className="px-3.5 py-3 text-center whitespace-nowrap">
                          {m.growthPct !== null ? (
                            <span
                              className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded text-[10px] font-bold ${
                                m.growthPct > 0
                                  ? 'text-emerald-700 bg-emerald-50'
                                  : m.growthPct < 0
                                  ? 'text-rose-700 bg-rose-50'
                                  : 'text-slate-500 bg-slate-50'
                              }`}
                            >
                              <i
                                className={`fa-solid ${
                                  m.growthPct > 0
                                    ? 'fa-arrow-up text-[9px]'
                                    : m.growthPct < 0
                                    ? 'fa-arrow-down text-[9px]'
                                    : 'fa-minus text-[9px]'
                                }`}
                              ></i>
                              <span>{Math.abs(m.growthPct)}%</span>
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>

                        {/* Top Payment Mode */}
                        <td className="px-3.5 py-3 whitespace-nowrap text-slate-600">
                          {hasData ? (
                            <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-slate-700">
                              {m.topMode}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>

                        {/* Action: Jump to ledger */}
                        <td className="px-3 py-3 text-center whitespace-nowrap">
                          {m.receiptCount > 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                setLedgerSearch(m.monthFull);
                                setActiveViewMode('allLedger');
                              }}
                              className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 rounded-lg font-bold text-[10px] cursor-pointer transition-colors"
                              title={isEn ? `View all receipts for ${m.monthFull}` : `${m.monthFull} की समस्त रसीदें देखें`}
                            >
                              {isEn ? `Receipts (${m.receiptCount}) →` : `रसीदें (${m.receiptCount}) →`}
                            </button>
                          ) : (
                            <span className="text-slate-300 text-[10px]">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>

                {/* Table Footer with Summary Totals */}
                <tfoot className="bg-slate-100 text-slate-900 font-extrabold text-xs border-t-2 border-slate-300">
                  <tr>
                    <td className="px-4 py-3">{isEn ? 'Session Total' : 'सत्र कुल योग'}</td>
                    <td className="px-3 py-3 text-center font-mono font-bold text-blue-900">
                      {trendsKPIs.totalReceipts}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-black text-emerald-800 text-sm">
                      ₹{trendsKPIs.totalCollected.toLocaleString('en-IN')}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-800">
                      ₹{trendsKPIs.totalBilled.toLocaleString('en-IN')}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-rose-800">
                      ₹{trendsKPIs.totalBalance.toLocaleString('en-IN')}
                    </td>
                    <td className="px-3.5 py-3 text-center text-emerald-800">
                      {trendsKPIs.overallRecovery}%
                    </td>
                    <td className="px-3.5 py-3 text-center text-slate-400">—</td>
                    <td className="px-3.5 py-3 text-slate-700 font-normal">
                      {trendsKPIs.topOverallMode}
                    </td>
                    <td className="px-3 py-3 text-center">
                      <button
                        type="button"
                        onClick={() => {
                          setLedgerSearch('');
                          setActiveViewMode('allLedger');
                        }}
                        className="text-blue-900 font-bold hover:underline text-[10px] cursor-pointer"
                      >
                        {isEn ? 'Full Ledger →' : 'पूर्ण लेजर →'}
                      </button>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 3. VIEW MODE: STUDENT FEE PROFILE & HISTORY */}
      {activeViewMode === 'student' && (
        <div className="px-6 pb-6 space-y-6">
          {/* Selected Student Card */}
          {selectedStudent ? (
            <div className="bg-gradient-to-br from-slate-50 via-white to-amber-50/30 rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-sm space-y-5">
              {/* Profile Header */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 pb-5 border-b border-slate-200/80">
                <div className="flex items-start sm:items-center gap-4">
                  {/* Photo */}
                  <div className="w-20 h-20 sm:w-22 sm:h-22 rounded-2xl bg-[#0c2340] text-amber-400 font-black text-2xl flex items-center justify-center border-2 border-amber-300 shadow-md shrink-0 overflow-hidden">
                    {Boolean(getStudentPhoto && getStudentPhoto(selectedStudent)) ? (
                      <img
                        src={getStudentPhoto(selectedStudent) || undefined}
                        alt={selectedStudent.Student_Name}
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          (e.target as HTMLElement).style.display = 'none';
                        }}
                      />
                    ) : (
                      selectedStudent.Student_Name?.charAt(0) || 'S'
                    )}
                  </div>

                  {/* Details */}
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-xl sm:text-2xl font-black text-slate-900">
                        {selectedStudent.Student_Name}
                      </h3>
                      <span className="px-3 py-1 rounded-xl bg-[#0c2340] text-amber-300 font-extrabold text-xs">
                        {isEn ? 'Class' : 'कक्षा'} {getClassName(selectedStudent.Class)}
                      </span>
                      {selectedStudent.Roll_Number && (
                        <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-semibold text-xs border border-slate-200">
                          {isEn ? 'Roll' : 'रोल'} #{selectedStudent.Roll_Number}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-y-1 gap-x-3 text-xs text-slate-600 pt-0.5">
                      <div>
                        <span className="text-slate-400">{isEn ? 'Student ID:' : 'छात्र आईडी:'}</span>{' '}
                        <span className="font-mono font-bold text-blue-950">{selectedStudent.Student_ID}</span>
                      </div>
                      <span className="text-slate-300">•</span>
                      <div>
                        <span className="text-slate-400">{isEn ? 'Adm No:' : 'प्रवेश सं.:'}</span>{' '}
                        <span className="font-semibold text-slate-800">
                          {selectedStudent.Admission_Number || '—'}
                        </span>
                      </div>
                      <span className="text-slate-300">•</span>
                      <div>
                        <span className="text-slate-400">{isEn ? "Father's Name:" : 'पिता का नाम:'}</span>{' '}
                        <span className="font-semibold text-slate-800">
                          {selectedStudent.Father_Name || '—'}
                        </span>
                      </div>
                      <span className="text-slate-300">•</span>
                      <div className="flex items-center gap-1">
                        <span className="text-slate-400">{isEn ? 'Session Start Month:' : 'सत्र प्रारंभ माह:'}</span>{' '}
                        <span className="font-bold text-blue-900 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 text-[11px]">
                          {formatLedgerMonth(selectedStudent.Session_Start_Month || 'April', isEn)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-y-1 gap-x-3 text-xs text-slate-500 pt-0.5">
                      {selectedStudent.Parent_Mobile && (
                        <div className="flex items-center gap-1.5">
                          <i className="fa-solid fa-phone text-[10px] text-slate-400"></i>
                          <span>{selectedStudent.Parent_Mobile}</span>
                        </div>
                      )}
                      {(selectedStudent['Village/rRoute'] || selectedStudent.Village) && (
                        <div className="flex items-center gap-1.5">
                          <i className="fa-solid fa-location-dot text-[10px] text-slate-400"></i>
                          <span>{selectedStudent['Village/rRoute'] || selectedStudent.Village}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Quick Action Toolbar for this student */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenAddFeeModal(selectedStudent.Student_ID)}
                    className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl text-xs flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                  >
                    <i className="fa-solid fa-plus-circle text-amber-300 text-sm"></i>
                    <span>{isEn ? '+ Collect Student Fee' : '+ इस छात्र की फीस जमा करें'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleShareFeeStatement}
                    className="px-3.5 py-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold rounded-xl text-xs flex items-center gap-1.5 border border-emerald-300 cursor-pointer transition-colors shadow-2xs"
                    title={isEn ? 'Send Statement via WhatsApp' : 'व्हाट्सएप पर फीस विवरण भेजें'}
                  >
                    <i className="fa-brands fa-whatsapp text-emerald-600 text-sm"></i>
                    <span>{isEn ? 'WhatsApp Statement' : 'व्हाट्सएप विवरण'}</span>
                  </button>

                  {studentFeeSummary.isDue && (
                    <button
                      type="button"
                      onClick={() => {
                        const msg = buildFeeDueReminderMessage({
                          studentName: selectedStudent.Student_Name || selectedStudent.Student_ID,
                          className: getClassName(selectedStudent.Class),
                          studentId: selectedStudent.Student_ID,
                          fatherName: selectedStudent.Father_Name,
                          pendingAmount: studentFeeSummary.balance,
                        });
                        openWhatsappAlert(selectedStudent.Parent_Mobile, msg, {
                          alertType: 'Fee Due Reminder',
                          recipientType: 'Parent',
                          recipientId: selectedStudent.Student_ID,
                          recipientName: selectedStudent.Student_Name || selectedStudent.Student_ID,
                          classOrRole: getClassName(selectedStudent.Class),
                          amount: studentFeeSummary.balance,
                          sentBy: managerName,
                        });
                      }}
                      className="px-3.5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
                      title={isEn ? 'Send 1-click due reminder on WhatsApp' : 'बकाया फीस जमा करने हेतु अभिभावक को 1-क्लिक रिमाइंडर भेजें'}
                    >
                      <i className="fa-brands fa-whatsapp text-sm"></i>
                      <span>{isEn ? 'Due Reminder' : 'बकाया रिमाइंडर'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setPromiseTargetStudentId(selectedStudent.Student_ID);
                      setPromiseTargetEpoch((prev) => prev + 1);
                      setActiveViewMode('promises');
                    }}
                    className="px-3.5 py-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 font-bold rounded-xl text-xs flex items-center gap-1.5 border border-indigo-200 cursor-pointer transition-colors shadow-2xs"
                    title={isEn ? 'Record a payment promise date from the parent' : 'अभिभावक द्वारा बताई गई फीस जमा करने की तारीख (वादा) मैन्युअली दर्ज करें'}
                  >
                    <i className="fa-solid fa-handshake text-indigo-600 text-sm"></i>
                    <span>{isEn ? '🤝 Add Promise' : '🤝 वादा जोड़ें'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handlePrintStatement}
                    className="px-3 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs flex items-center gap-1.5 border border-slate-300 cursor-pointer transition-colors"
                    title={isEn ? 'Print Statement' : 'स्टेटमेंट प्रिंट करें'}
                  >
                    <i className="fa-solid fa-print text-xs"></i>
                    <span>{isEn ? 'Print' : 'प्रिंट'}</span>
                  </button>
                </div>
              </div>

              {/* Financial Metrics Cards for this student */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-4 rounded-2xl bg-white border border-slate-200/90 shadow-2xs flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] text-slate-500 font-bold block">
                        {isEn
                          ? `Session Due (till ${studentFeeSummary.currentMonth})`
                          : `सत्र देय (${formatLedgerMonth(studentFeeSummary.currentMonth, false)} तक)`}
                      </span>
                      {studentFeeSummary.monthlyTuition > 0 && (
                        <span className="text-[10px] font-bold text-blue-900 bg-blue-50 px-1.5 py-0.2 rounded border border-blue-200">
                          {studentFeeSummary.monthlyDiscount > 0
                            ? `₹${studentFeeSummary.netMonthlyTuition}/${isEn ? 'mo' : 'माह'} (-₹${studentFeeSummary.monthlyDiscount} ${isEn ? 'off' : 'छूट'})`
                            : `₹${studentFeeSummary.monthlyTuition}/${isEn ? 'mo' : 'माह'}`}
                        </span>
                      )}
                    </div>
                    <span className="text-xl sm:text-2xl font-black text-slate-800 mt-1 block">
                      ₹{studentFeeSummary.totalFee.toLocaleString('en-IN')}
                    </span>
                    {studentFeeSummary.elapsedMonths > 0 && (
                      <span className="text-[10px] text-indigo-700 font-medium block mt-1">
                        {studentFeeSummary.elapsedMonths} {isEn ? 'mo' : 'माह'} × ₹{studentFeeSummary.monthlyTuition} (₹{(studentFeeSummary.monthlyTuition * studentFeeSummary.elapsedMonths).toLocaleString('en-IN')})
                        {studentFeeSummary.monthlyDiscount > 0 ? ` - ${isEn ? 'Disc' : 'छूट'} ₹${(studentFeeSummary.monthlyDiscount * studentFeeSummary.elapsedMonths).toLocaleString('en-IN')}` : ''}
                        {studentFeeSummary.admissionFee > 0 ? ` + ${isEn ? 'Adm' : 'प्रवेश'} ₹${studentFeeSummary.admissionFee.toLocaleString('en-IN')}` : ''}
                        {studentFeeSummary.otherBilledFees > 0 ? ` + ${isEn ? 'Books/Other' : 'पुस्तकें/अन्य'} ₹${studentFeeSummary.otherBilledFees.toLocaleString('en-IN')}` : ''}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-400 mt-1 pt-1 border-t border-slate-100 block">
                    {isEn ? 'Full 12-mo session: ' : 'पूर्ण 12 माह सत्र: '}₹{(studentFeeSummary.fullYearFee || (studentFeeSummary.monthlyTuition * 12 + (studentFeeSummary.admissionFee || 0))).toLocaleString('en-IN')}
                  </span>
                </div>

                <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 shadow-2xs flex flex-col justify-between">
                  <div>
                    <span className="text-[11px] text-emerald-700 font-bold block">
                      {isEn ? 'Total Paid' : 'कुल जमा राशि'}
                    </span>
                    <span className="text-xl sm:text-2xl font-black text-emerald-900 mt-1 block">
                      ₹{studentFeeSummary.totalPaid.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <span className="text-[10px] text-emerald-700 mt-1 pt-1 border-t border-emerald-200/50 block">
                    {isEn ? `${studentFeeSummary.count} receipts issued` : `कुल ${studentFeeSummary.count} रसीदें जारी`}
                  </span>
                </div>

                <div
                  className={`p-4 rounded-2xl border shadow-2xs flex flex-col justify-between ${
                    studentFeeSummary.isAdvance
                      ? 'bg-purple-50 border-purple-300 text-purple-950'
                      : studentFeeSummary.isDue
                      ? 'bg-rose-50 border-rose-300 text-rose-950'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span
                        className={`text-[11px] font-bold uppercase tracking-wide ${
                          studentFeeSummary.isAdvance
                            ? 'text-purple-700'
                            : studentFeeSummary.isDue
                            ? 'text-rose-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {studentFeeSummary.isAdvance
                          ? (isEn ? 'Advance Balance' : 'अग्रिम जमा')
                          : studentFeeSummary.isDue
                          ? (isEn
                              ? `Current Due (till ${studentFeeSummary.currentMonth})`
                              : `वर्तमान बकाया (${formatLedgerMonth(studentFeeSummary.currentMonth, false)} तक)`)
                          : (isEn ? 'Fee Status' : 'बकाया स्थिति')}
                      </span>
                      <span
                        className={`text-[9px] px-1.5 py-0.2 rounded font-extrabold uppercase ${
                          studentFeeSummary.isAdvance
                            ? 'bg-purple-200 text-purple-900'
                            : studentFeeSummary.isDue
                            ? 'bg-rose-200 text-rose-900'
                            : 'bg-emerald-200 text-emerald-900'
                        }`}
                      >
                        {studentFeeSummary.isAdvance
                          ? (isEn ? 'ADVANCE' : 'अग्रिम')
                          : studentFeeSummary.isDue
                          ? (isEn ? 'PENDING' : 'बकाया')
                          : (isEn ? 'CLEARED' : 'पूर्ण')}
                      </span>
                    </div>
                    <span
                      className={`text-xl sm:text-2xl font-black mt-1 block ${
                        studentFeeSummary.isAdvance
                          ? 'text-purple-900'
                          : studentFeeSummary.isDue
                          ? 'text-rose-900'
                          : 'text-emerald-900'
                      }`}
                    >
                      {studentFeeSummary.isAdvance
                        ? `-₹${studentFeeSummary.advanceAmount.toLocaleString('en-IN')}`
                        : `₹${studentFeeSummary.balance.toLocaleString('en-IN')}`}
                    </span>
                  </div>
                  <span className="text-[10px] opacity-80 mt-1 pt-1 border-t border-slate-200/50 block">
                    {studentFeeSummary.isDue
                      ? studentFeeSummary.totalDiscount > 0
                        ? (isEn
                            ? `Due ₹${studentFeeSummary.totalFee.toLocaleString('en-IN')} - Disc ₹${studentFeeSummary.totalDiscount.toLocaleString('en-IN')} - Paid ₹${studentFeeSummary.totalPaid.toLocaleString('en-IN')}`
                            : `देय ₹${studentFeeSummary.totalFee.toLocaleString('en-IN')} - छूट ₹${studentFeeSummary.totalDiscount.toLocaleString('en-IN')} - जमा ₹${studentFeeSummary.totalPaid.toLocaleString('en-IN')}`)
                        : (isEn
                            ? `Due ₹${studentFeeSummary.totalFee.toLocaleString('en-IN')} - Paid ₹${studentFeeSummary.totalPaid.toLocaleString('en-IN')}`
                            : `देय ₹${studentFeeSummary.totalFee.toLocaleString('en-IN')} - जमा ₹${studentFeeSummary.totalPaid.toLocaleString('en-IN')}`)
                      : studentFeeSummary.isAdvance
                      ? (isEn ? 'Adjusted in future fees' : 'भविष्य के शुल्क में समायोजित')
                      : (isEn ? 'All due fees fully paid' : 'सभी देय शुल्क पूर्ण चुकता')}
                  </span>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 shadow-2xs flex flex-col justify-between">
                  <div>
                    <span className="text-[11px] text-slate-500 font-medium block">
                      {isEn ? 'Receipts / Discounts' : 'कुल रसीदें / विशेष छूट'}
                    </span>
                    <span className="text-xl sm:text-2xl font-black text-slate-800 mt-1 block">
                      {studentFeeSummary.count} {isEn ? 'receipts' : 'रसीदें'}
                    </span>
                    {studentFeeSummary.totalDiscount > 0 && (
                      <div className="mt-1 text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 inline-block">
                        {isEn ? 'Discount: ' : 'छूट / रियायत: '}-₹{studentFeeSummary.totalDiscount.toLocaleString('en-IN')}
                      </div>
                    )}
                  </div>

                  {studentFeeSummary.isDue && onClearBalance && (
                    <button
                      type="button"
                      onClick={() => onClearBalance(selectedStudent, studentFeeSummary.balance)}
                      className="text-[11px] font-bold text-rose-700 hover:text-rose-900 hover:underline cursor-pointer text-left pt-1"
                    >
                      {isEn ? 'Clear balance to ₹0 →' : 'बकाया हटाकर ₹0 करें →'}
                    </button>
                  )}
                </div>
              </div>

              {/* Itemized Fee Head Category Status (Admission, Tuition, Books, Exam, etc.) */}
              <div className="p-4 rounded-2xl bg-white border border-slate-200/90 shadow-2xs space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                  <span className="font-black text-slate-800 flex items-center gap-1.5">
                    <i className="fa-solid fa-layer-group text-blue-900"></i>
                    <span>{isEn ? 'Fee Head Category-Wise Breakdown' : 'मद-वार फीस स्थिति'}</span>
                  </span>
                  <span className="text-[11px] text-slate-400 font-medium">
                    {isEn
                      ? 'Each fee head (Admission, Tuition, Books) is tracked separately'
                      : 'प्रत्येक शुल्क मद (प्रवेश, शिक्षण, पुस्तकें) अलग-अलग खाते में सुरक्षित'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {/* Head 1: Admission Fee */}
                  <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200/80 flex items-center justify-between">
                    <div>
                      <div className="text-[11px] font-bold text-amber-950 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                        <span>{isEn ? 'Admission Fee' : 'प्रवेश शुल्क'}</span>
                      </div>
                      <div className="text-xs text-amber-900 mt-0.5">
                        {isEn ? 'Standard: ' : 'मानक देय: '}<strong>₹{studentFeeSummary.admissionFee.toLocaleString('en-IN')}</strong> • {isEn ? 'Paid: ' : 'जमा: '}<strong>₹{(studentFeeSummary.admissionPaid || 0).toLocaleString('en-IN')}</strong>
                      </div>
                    </div>
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${
                      (studentFeeSummary.admissionDue || 0) <= 0 && studentFeeSummary.admissionFee > 0
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : (studentFeeSummary.admissionDue || 0) > 0
                        ? 'bg-rose-100 text-rose-800 border-rose-300'
                        : 'bg-slate-100 text-slate-700 border-slate-300'
                    }`}>
                      {(studentFeeSummary.admissionDue || 0) <= 0 && studentFeeSummary.admissionFee > 0
                        ? (isEn ? 'Paid' : 'पूर्ण चुकता')
                        : (studentFeeSummary.admissionDue || 0) > 0
                        ? (isEn ? `Due ₹${(studentFeeSummary.admissionDue || 0).toLocaleString('en-IN')}` : `बकाया ₹${(studentFeeSummary.admissionDue || 0).toLocaleString('en-IN')}`)
                        : (isEn ? 'N/A / ₹0' : 'कोई देय नहीं / ₹0')}
                    </span>
                  </div>

                  {/* Head 2: Monthly Tuition */}
                  <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-200/80 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-bold text-blue-950 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-blue-600"></span>
                        <span>{isEn ? `Monthly Tuition (${studentFeeSummary.elapsedMonths} mo)` : `मासिक शिक्षण शुल्क (${studentFeeSummary.elapsedMonths} माह)`}</span>
                      </div>
                      <div className="text-xs text-blue-900 mt-0.5">
                        {isEn ? 'Billed: ' : 'देय: '}<strong>₹{(studentFeeSummary.tuitionBilled ?? (studentFeeSummary.monthlyTuition * studentFeeSummary.elapsedMonths)).toLocaleString('en-IN')}</strong> • {isEn ? 'Paid: ' : 'जमा: '}<strong>₹{(studentFeeSummary.tuitionPaid || 0).toLocaleString('en-IN')}</strong>
                      </div>
                      {studentFeeSummary.monthlyDiscount > 0 && (
                        <div className="text-[10px] font-bold text-amber-800 mt-0.5">
                          {isEn
                            ? `🎁 Monthly Discount: -₹${studentFeeSummary.monthlyDiscount}/mo (Net ₹${studentFeeSummary.netMonthlyTuition}/mo)`
                            : `🎁 मासिक छूट: -₹${studentFeeSummary.monthlyDiscount}/माह (नेट ₹${studentFeeSummary.netMonthlyTuition}/माह)`}
                        </div>
                      )}
                    </div>
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border shrink-0 ${
                      isStudentFeeExempt(selectedStudent) && (studentFeeSummary.tuitionDue || 0) <= 0
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : (studentFeeSummary.tuitionDue || 0) <= 0
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-rose-100 text-rose-800 border-rose-300'
                    }`}>
                      {isStudentFeeExempt(selectedStudent) && (studentFeeSummary.tuitionDue || 0) <= 0
                        ? (isEn ? 'Waived (₹0 Auto)' : 'ट्यूशन माफ (₹0 Auto)')
                        : (studentFeeSummary.tuitionDue || 0) <= 0
                        ? (isEn ? 'Paid' : 'पूर्ण चुकता')
                        : (isEn ? `Due ₹${(studentFeeSummary.tuitionDue || 0).toLocaleString('en-IN')}` : `बकाया ₹${(studentFeeSummary.tuitionDue || 0).toLocaleString('en-IN')}`)}
                    </span>
                  </div>

                  {/* Head 3: Books, Exams & Other */}
                  <div className="p-3 rounded-xl bg-purple-50/60 border border-purple-200/80 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-bold text-purple-950 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-purple-600"></span>
                          <span>{isEn ? 'Books / Exam (1×/2×/3×) / Other' : 'पुस्तकें / परीक्षा (1×/2×/3×) / अन्य'}</span>
                        </div>
                        <div className="text-xs text-purple-900 mt-0.5">
                          {isEn ? 'Billed: ' : 'बिल: '}<strong>₹{studentFeeSummary.otherBilledFees.toLocaleString('en-IN')}</strong>
                          {studentFeeSummary.itemizedOtherFees?.length > 0 && (
                            <span className="text-[10px] text-purple-700 block truncate max-w-[200px]" title={studentFeeSummary.itemizedOtherFees.map(f => `${f.type}: ₹${f.paid}/${f.amount}`).join(' • ')}>
                              {studentFeeSummary.itemizedOtherFees.map(f => `${f.type}: ₹${f.paid}/${f.amount}`).join(' • ')}
                            </span>
                          )}
                        </div>
                      </div>
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border shrink-0 ${
                        studentFeeSummary.otherBilledFees === 0
                          ? 'bg-slate-100 text-slate-600 border-slate-300'
                          : (studentFeeSummary.itemizedOtherFees.reduce((acc, f) => acc + f.balance, 0) <= 0)
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : 'bg-rose-100 text-rose-800 border-rose-300'
                      }`}>
                        {studentFeeSummary.otherBilledFees === 0
                          ? (isEn ? 'No extra due' : 'कोई अतिरिक्त बकाया नहीं')
                          : (studentFeeSummary.itemizedOtherFees.reduce((acc, f) => acc + f.balance, 0) <= 0)
                          ? (isEn ? 'Paid' : 'पूर्ण चुकता')
                          : (isEn
                              ? `Due ₹${studentFeeSummary.itemizedOtherFees.reduce((acc, f) => acc + f.balance, 0).toLocaleString('en-IN')}`
                              : `बकाया ₹${studentFeeSummary.itemizedOtherFees.reduce((acc, f) => acc + f.balance, 0).toLocaleString('en-IN')}`)}
                      </span>
                    </div>
                    {studentFeeSummary.headStatus && (
                      <div className="flex flex-wrap items-center gap-1 text-[10px] pt-1 border-t border-purple-200/60">
                        <span className={`px-1.5 py-0.5 rounded font-bold border ${
                          studentFeeSummary.headStatus.books.isPaid
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            : studentFeeSummary.headStatus.books.isPartial
                            ? 'bg-amber-100 text-amber-800 border-amber-300'
                            : 'bg-white text-slate-600 border-slate-200'
                        }`}>
                          {isEn ? '📚 Books: ' : '📚 पुस्तकें: '}{studentFeeSummary.headStatus.books.isPaid
                            ? (isEn ? 'Paid ✓' : 'जमा ✓')
                            : studentFeeSummary.headStatus.books.isPartial
                            ? (isEn ? `Due ₹${studentFeeSummary.headStatus.books.remaining}` : `शेष ₹${studentFeeSummary.headStatus.books.remaining}`)
                            : (isEn ? 'Pending' : 'लंबित')}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded font-bold border ${
                          studentFeeSummary.headStatus.exam.isFullYearPaid
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            : studentFeeSummary.headStatus.exam.paidTermsCount > 0
                            ? 'bg-indigo-100 text-indigo-900 border-indigo-300'
                            : 'bg-white text-slate-600 border-slate-200'
                        }`}>
                          {isEn ? '📝 Exam: ' : '📝 परीक्षा: '}
                          {studentFeeSummary.headStatus.exam.isFullYearPaid
                            ? (isEn ? 'All 3 Terms Paid (3× ✓)' : 'तीनों टर्म जमा (3× ✓)')
                            : isEn
                            ? `1st ${studentFeeSummary.headStatus.exam.term1Paid ? '✓' : '—'} | 2nd ${studentFeeSummary.headStatus.exam.term2Paid ? '✓' : '—'} | 3rd ${studentFeeSummary.headStatus.exam.term3Paid ? '✓' : '—'}`
                            : `प्रथम ${studentFeeSummary.headStatus.exam.term1Paid ? '✓' : '—'} | द्वितीय ${studentFeeSummary.headStatus.exam.term2Paid ? '✓' : '—'} | तृतीय ${studentFeeSummary.headStatus.exam.term3Paid ? '✓' : '—'}`}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Complete Fee History Table for this Student */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                    <i className="fa-solid fa-clock-rotate-left text-amber-600"></i>
                    <span>
                      {isEn
                        ? `${selectedStudent.Student_Name}'s Complete Fee Payment History`
                        : `${selectedStudent.Student_Name} का संपूर्ण फीस भुगतान इतिहास`}
                    </span>
                  </h4>

                  <span className="text-xs text-slate-500">
                    {isEn ? (
                      <>Total <strong>{studentFeeRecords.length}</strong> payment records</>
                    ) : (
                      <>कुल <strong>{studentFeeRecords.length}</strong> भुगतान रिकॉर्ड उपलब्ध</>
                    )}
                  </span>
                </div>

                {studentFeeRecords.length === 0 ? (
                  <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-300 text-slate-500 space-y-3">
                    <i className="fa-solid fa-receipt text-3xl text-slate-300 block"></i>
                    <div className="font-bold text-slate-700 text-sm">
                      {isEn ? 'No fee payments recorded for this student yet' : 'इस छात्र के लिए अभी कोई फीस भुगतान दर्ज नहीं है'}
                    </div>
                    <p className="text-xs text-slate-400 max-w-sm mx-auto">
                      {isEn
                        ? 'Click the button below to create the first fee receipt. Payments update the student balance immediately.'
                        : 'पहली फीस रसीद बनाने के लिए नीचे दिए गए बटन पर क्लिक करें। रसीद बनाते ही छात्र के खाते में जमा जुड़ जाएगा।'}
                    </p>
                    <button
                      type="button"
                      onClick={() => onOpenAddFeeModal(selectedStudent.Student_ID)}
                      className="px-4 py-2 bg-[#0c2340] text-amber-300 font-bold rounded-xl text-xs hover:bg-[#10316b] cursor-pointer inline-flex items-center gap-2 shadow-sm"
                    >
                      <i className="fa-solid fa-plus-circle text-amber-400"></i>
                      <span>{isEn ? '+ Create First Fee Receipt' : '+ इस छात्र की पहली फीस रसीद बनाएं'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full text-left text-xs text-slate-700">
                      <thead className="bg-[#0c2340] text-amber-300 uppercase tracking-wider text-[10px]">
                        <tr>
                          <th className="px-3.5 py-3">{isEn ? 'Receipt No' : 'रसीद सं.'}</th>
                          <th className="px-3.5 py-3">{isEn ? 'Date' : 'तिथि'}</th>
                          <th className="px-3.5 py-3">{isEn ? 'Fee Type' : 'शुल्क प्रकार'}</th>
                          <th className="px-3.5 py-3">{isEn ? 'Month / Duration' : 'माह / अवधि'}</th>
                          <th className="px-3.5 py-3 text-right">{isEn ? 'Total Fee' : 'कुल शुल्क'}</th>
                          <th className="px-3.5 py-3 text-right">{isEn ? 'Discount' : 'छूट'}</th>
                          <th className="px-3.5 py-3 text-right">{isEn ? 'Paid (₹)' : 'जमा (₹)'}</th>
                          <th className="px-3.5 py-3 text-right">{isEn ? 'Balance' : 'शेष'}</th>
                          <th className="px-3.5 py-3">{isEn ? 'Payment Mode' : 'माध्यम'}</th>
                          <th className="px-3.5 py-3">{isEn ? 'Received By' : 'प्राप्तकर्ता'}</th>
                          <th className="px-3.5 py-3">{isEn ? 'Remarks' : 'टिप्पणी'}</th>
                          <th className="px-3.5 py-3 text-center">{isEn ? 'Actions' : 'कार्य'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 bg-white">
                        {studentFeeRecords.map((fee, idx) => {
                          const recBal = computeReceiptBalance(fee);
                          const isReversed = isReversedFeeRecord(fee);

                          return (
                            <tr
                              key={fee.Receipt_Number || idx}
                              className={`transition-colors ${
                                isReversed ? 'bg-rose-50/45 opacity-75' : 'hover:bg-slate-50/80'
                              }`}
                            >
                              <td className="px-3.5 py-3 font-mono font-bold text-blue-950 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <span className={isReversed ? 'line-through text-rose-700' : ''}>
                                    {fee.Receipt_Number || `REC-${idx + 1}`}
                                  </span>
                                  {isReversed && (
                                    <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-black uppercase">
                                      REVERSED
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3.5 py-3 text-slate-500 whitespace-nowrap">
                                {formatDate(fee.Date)}
                              </td>
                              <td className="px-3.5 py-3 font-medium text-slate-800 whitespace-nowrap">
                                <div className={isReversed ? 'line-through text-slate-500' : ''}>
                                  {fee.Fee_Type || 'Monthly Tuition Fee'}
                                </div>
                                {(fee as any).Allocations_Summary && (
                                  <div className="text-[10px] text-indigo-700 font-bold max-w-[170px] truncate" title={(fee as any).Allocations_Summary}>
                                    {(fee as any).Allocations_Summary}
                                  </div>
                                )}
                              </td>
                              <td className="px-3.5 py-3 text-slate-600 whitespace-nowrap">
                                {fee.Month || '—'}
                              </td>
                              <td className="px-3.5 py-3 text-right font-medium text-slate-700 whitespace-nowrap">
                                <div className={isReversed ? 'line-through text-slate-400' : ''}>
                                  ₹{(fee.Total_Amount || 0).toLocaleString('en-IN')}
                                </div>
                              </td>
                              <td className="px-3.5 py-3 text-right font-medium text-amber-700 whitespace-nowrap">
                                {Number((fee as any).Discount_Amount || (fee as any).Discount || 0) > 0 ? `₹${Number((fee as any).Discount_Amount || (fee as any).Discount).toLocaleString('en-IN')}` : '—'}
                              </td>
                              <td className="px-3.5 py-3 text-right font-bold text-emerald-700 whitespace-nowrap">
                                <span className={isReversed ? 'line-through text-rose-600' : ''}>
                                  ₹{(fee.Amount_Paid || 0).toLocaleString('en-IN')}
                                </span>
                              </td>
                              <td className="px-3.5 py-3 text-right whitespace-nowrap">
                                {isReversed ? (
                                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800">
                                    Reversed
                                  </span>
                                ) : recBal.isAdvance ? (
                                  <span className="px-2 py-0.5 rounded text-[11px] font-black bg-purple-100 text-purple-900 border border-purple-200 inline-flex items-center gap-1">
                                    <span>-₹{Math.abs(recBal.balance).toLocaleString('en-IN')}</span>
                                    <span className="text-[9px] uppercase font-bold text-purple-700 bg-purple-200/80 px-1 py-0.2 rounded">
                                      Adv
                                    </span>
                                  </span>
                                ) : recBal.isPending ? (
                                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-rose-100 text-rose-800">
                                    ₹{recBal.balance.toLocaleString('en-IN')}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-100 text-emerald-800">
                                    ₹0
                                  </span>
                                )}
                              </td>
                              <td className="px-3.5 py-3 text-slate-600 whitespace-nowrap">
                                <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-slate-700">
                                  {getSafePaymentMode(fee.Payment_Mode, fee)}
                                </span>
                              </td>
                              <td className="px-3.5 py-3 text-slate-600 whitespace-nowrap">
                                {fee.Received_By || managerName}
                              </td>
                              <td className="px-3.5 py-3 text-slate-600">
                                {isReversed ? (
                                  <span className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-900 border border-rose-200">
                                    {isEn ? 'Reversed: ' : 'रिवर्स: '}{fee.Reversal_Reason || (isEn ? 'Reversed by Admin' : 'प्रबंधक द्वारा रिवर्स')}
                                  </span>
                                ) : fee.Remarks || fee.Notes ? (
                                  <span className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                                    {fee.Remarks || fee.Notes}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="px-3.5 py-3 text-center whitespace-nowrap">
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const st = (selectedStudent || students.find((s) => String(s.Student_ID).toLowerCase() === String(fee.Student_ID).toLowerCase())) as Student;
                                      if (st) setPrintingReceiptRecord({ student: st, fee });
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-900 hover:bg-blue-800 text-amber-300 font-bold text-[11px] transition-colors shadow-2xs cursor-pointer"
                                    title={isEn ? 'Print / PDF Official Receipt' : 'आधिकारिक रसीद प्रिंट / PDF करें'}
                                  >
                                    <i className="fa-solid fa-print text-xs"></i>
                                    <span>{isEn ? 'Print' : 'प्रिंट'}</span>
                                  </button>
                                  {!isReversed && (
                                    <button
                                      type="button"
                                      onClick={() => handleShareSingleReceipt(fee)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] transition-colors shadow-2xs cursor-pointer"
                                      title={isEn ? 'Share WhatsApp Receipt with Parent' : 'अभिभावक को व्हाट्सएप रसीद भेजें'}
                                    >
                                      <i className="fa-brands fa-whatsapp text-xs"></i>
                                      <span>{isEn ? 'Receipt' : 'रसीद'}</span>
                                    </button>
                                  )}
                                  {onEditFee && !isReversed && (
                                    <button
                                      type="button"
                                      onClick={() => handleStartEditFee(fee)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-[11px] transition-colors shadow-2xs cursor-pointer"
                                      title={isEn ? 'Edit Fee Entry' : 'इस फीस प्रविष्टि को संपादित करें'}
                                    >
                                      <i className="fa-solid fa-pen-to-square text-xs"></i>
                                      <span>{isEn ? 'Edit' : 'एडिट'}</span>
                                    </button>
                                  )}
                                  {onEditFee && !isReversed && !isAdmissionFeeRecord(fee.Fee_Type) && (Number(fee.Amount_Paid) || 0) > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => handleStartSplitFee(fee)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-bold text-[11px] transition-colors shadow-2xs cursor-pointer"
                                      title={isEn ? 'Split Admission Fee out of this receipt' : 'इस रसीद में से प्रवेश शुल्क अलग करें'}
                                    >
                                      <i className="fa-solid fa-scissors text-xs"></i>
                                      <span>{isEn ? 'Split Adm' : 'एडमिशन अलग करें'}</span>
                                    </button>
                                  )}
                                  {onReverseFee && !isReversed && (
                                    <button
                                      type="button"
                                      onClick={() => handleStartReverseFee(fee)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-bold text-[11px] transition-colors shadow-2xs cursor-pointer"
                                      title={isEn ? 'Cancel / Safe Reverse with reason' : 'कारण लिखकर रसीद रद्द / रिवर्स करें'}
                                    >
                                      <i className="fa-solid fa-rotate-left text-xs"></i>
                                      <span>{isEn ? 'Reverse' : 'रद्द / रिवर्स'}</span>
                                    </button>
                                  )}
                                  {onDeleteFee && !isReversed && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteFeeClick(fee)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] transition-colors shadow-2xs cursor-pointer"
                                      title={isEn ? 'Delete Fee Entry' : 'इस फीस प्रविष्टि को हटाएं'}
                                    >
                                      <i className="fa-solid fa-trash-can text-xs"></i>
                                      <span>{isEn ? 'Delete' : 'हटाएं'}</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="p-12 text-center bg-slate-50 rounded-3xl border border-slate-200 text-slate-500 space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center mx-auto text-2xl">
                <i className="fa-solid fa-id-badge"></i>
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-800">
                  {isEn ? 'Search a student name or scan QR to view fee details' : 'किसी भी छात्र की फीस देखने हेतु नाम या QR स्कैन करें'}
                </h3>
                <p className="text-xs text-slate-400 max-w-md mx-auto mt-1">
                  {isEn
                    ? "Type the student's name, ID, or roll number in the search bar above, or tap 'Scan QR' to scan their ID card."
                    : "ऊपर दिए गए सर्च बार में छात्र का नाम, आईडी या रोल नंबर टाइप करें अथवा 'QR स्कैन करें' बटन से बच्चे के आई-कार्ड का क्यूआर कोड स्कैन करें।"}
                </p>
              </div>

              <div className="flex flex-wrap justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActiveViewMode('trends')}
                  className="px-4 py-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold rounded-xl text-xs cursor-pointer flex items-center gap-2 transition-colors shadow-2xs"
                >
                  <i className="fa-solid fa-chart-line text-emerald-700"></i>
                  <span>{isEn ? 'View Monthly Fee Trends' : 'मासिक फीस ट्रेंड्स सारांश देखें'}</span>
                </button>

                <button
                  type="button"
                  onClick={onTriggerQRScan}
                  className="px-4 py-2.5 bg-amber-400 hover:bg-amber-500 text-slate-950 font-black rounded-xl text-xs flex items-center gap-2 shadow-xs cursor-pointer"
                >
                  <i className="fa-solid fa-qrcode"></i>
                  <span>{isEn ? 'Scan QR Code' : 'QR कोड स्कैन करें'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenAddFeeModal()}
                  className="px-4 py-2.5 bg-[#0c2340] text-amber-300 font-bold rounded-xl text-xs hover:bg-[#10316b] cursor-pointer flex items-center gap-2"
                >
                  <i className="fa-solid fa-plus-circle"></i>
                  <span>{isEn ? '+ Collect Fee' : '+ नई फीस जमा करें'}</span>
                </button>
              </div>

              {/* Sample Quick Student Shortcuts */}
              {students.length > 0 && (
                <div className="pt-6 border-t border-slate-200/80 max-w-xl mx-auto">
                  <span className="text-[11px] font-bold text-slate-400 block mb-2">
                    {isEn ? 'Quick Student Select:' : 'त्वरित छात्र चयन:'}
                  </span>
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {students.slice(0, 6).map((st) => (
                      <button
                        key={st.Student_ID}
                        type="button"
                        onClick={() => setSelectedStudent(st)}
                        className="px-3 py-1.5 rounded-xl bg-white hover:bg-blue-50 border border-slate-200 text-xs font-semibold text-slate-700 hover:text-blue-900 cursor-pointer transition-colors"
                      >
                        {st.Student_Name} ({getClassName(st.Class)})
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 4. VIEW MODE: ALL SCHOOL FEE LEDGER */}
      {activeViewMode === 'allLedger' && (
        <div ref={ledgerSectionRef} id="school-ledger-section" className="px-6 pb-6 space-y-4 scroll-mt-6">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-xs pointer-events-none">
                <i className="fa-solid fa-magnifying-glass"></i>
              </span>
              <input
                type="text"
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder={isEn ? 'Search receipt no, student ID, fee type...' : 'रसीद संख्या, छात्र आईडी, शुल्क प्रकार से खोजें...'}
                className="w-full pl-8 pr-3.5 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-blue-900"
              />
            </div>

            <div className="text-xs text-slate-500">
              {isEn ? 'Total Receipts: ' : 'कुल रसीदें: '}<strong>{filteredAllLedger.length}</strong>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-[#0c2340] text-amber-300 uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-3.5 py-3">{isEn ? 'Receipt No' : 'रसीद सं.'}</th>
                  <th className="px-3.5 py-3">{isEn ? 'Date' : 'तिथि'}</th>
                  <th className="px-3.5 py-3">{isEn ? 'Student Name & ID' : 'छात्र नाम व आईडी'}</th>
                  <th className="px-3.5 py-3">{isEn ? 'Fee Type' : 'शुल्क प्रकार'}</th>
                  <th className="px-3.5 py-3">{isEn ? 'Month' : 'माह'}</th>
                  <th className="px-3.5 py-3 text-right">{isEn ? 'Total Fee' : 'कुल शुल्क'}</th>
                  <th className="px-3.5 py-3 text-right">{isEn ? 'Discount' : 'छूट'}</th>
                  <th className="px-3.5 py-3 text-right">{isEn ? 'Paid' : 'जमा'}</th>
                  <th className="px-3.5 py-3 text-right">{isEn ? 'Balance' : 'शेष'}</th>
                  <th className="px-3.5 py-3">{isEn ? 'Mode' : 'माध्यम'}</th>
                  <th className="px-3.5 py-3">{isEn ? 'Received By' : 'प्राप्तकर्ता'}</th>
                  <th className="px-3.5 py-3">{isEn ? 'Remarks' : 'टिप्पणी'}</th>
                  <th className="px-3.5 py-3 text-center">{isEn ? 'Action' : 'कार्य'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {filteredAllLedger.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="text-center py-10 text-slate-400">
                      {isEn ? 'No fee records found' : 'कोई फीस रिकॉर्ड नहीं मिला'}
                    </td>
                  </tr>
                ) : (
                  filteredAllLedger.map((fee, idx) => {
                    const matchedStudent = students.find(
                      (s) => String(s.Student_ID || '').toLowerCase() === String(fee.Student_ID || '').toLowerCase()
                    );
                    const studentName = matchedStudent?.Student_Name || fee.Student_ID;
                    const classNameStr = matchedStudent?.Class ? getClassName(matchedStudent.Class) : '';
                    const recBal = computeReceiptBalance(fee);
                    const isReversed = isReversedFeeRecord(fee);

                    return (
                      <tr
                        key={fee.Receipt_Number || idx}
                        className={`transition-colors ${
                          isReversed ? 'bg-rose-50/45 opacity-75' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-3.5 py-2.5 font-mono font-bold text-blue-950 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className={isReversed ? 'line-through text-rose-700' : ''}>
                              {fee.Receipt_Number || `REC-${idx + 1}`}
                            </span>
                            {isReversed && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-black uppercase">
                                REVERSED
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-500 whitespace-nowrap">
                          {formatDate(fee.Date)}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (matchedStudent) {
                                setSelectedStudent(matchedStudent);
                                setActiveViewMode('student');
                              }
                            }}
                            className="text-left font-bold text-blue-900 hover:underline cursor-pointer"
                          >
                            {studentName}
                          </button>
                          <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                            <span className="font-mono">{fee.Student_ID}</span>
                            {classNameStr && (
                              <>
                                <span>•</span>
                                <span className="font-medium text-slate-700">{classNameStr}</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                          <div className={isReversed ? 'line-through text-slate-500' : ''}>
                            {fee.Fee_Type || 'Monthly Tuition'}
                          </div>
                          {(fee as any).Allocations_Summary && (
                            <div className="text-[10px] text-indigo-700 font-bold max-w-[170px] truncate" title={(fee as any).Allocations_Summary}>
                              {(fee as any).Allocations_Summary}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-600 whitespace-nowrap">
                          {fee.Month || '—'}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-medium text-slate-700 whitespace-nowrap">
                          <div className={isReversed ? 'line-through text-slate-400' : ''}>
                            ₹{(fee.Total_Amount || 0).toLocaleString('en-IN')}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-medium text-amber-700 whitespace-nowrap">
                          {Number((fee as any).Discount_Amount || (fee as any).Discount || 0) > 0 ? `₹${Number((fee as any).Discount_Amount || (fee as any).Discount).toLocaleString('en-IN')}` : '—'}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-bold text-emerald-700 whitespace-nowrap">
                          <span className={isReversed ? 'line-through text-rose-600' : ''}>
                            ₹{(fee.Amount_Paid || 0).toLocaleString('en-IN')}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                          {isReversed ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800">
                              Reversed
                            </span>
                          ) : recBal.isAdvance ? (
                            <span className="px-2 py-0.5 rounded text-[11px] font-black bg-purple-100 text-purple-900 border border-purple-200 inline-flex items-center gap-1">
                              <span>-₹{Math.abs(recBal.balance).toLocaleString('en-IN')}</span>
                              <span className="text-[9px] uppercase font-bold text-purple-700 bg-purple-200/80 px-1 py-0.2 rounded">
                                Adv
                              </span>
                            </span>
                          ) : recBal.isPending ? (
                            <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-rose-100 text-rose-800">
                              ₹{recBal.balance.toLocaleString('en-IN')}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-100 text-emerald-800">
                              ₹0
                            </span>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-600 whitespace-nowrap">
                          <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-slate-700">
                            {getSafePaymentMode(fee.Payment_Mode, fee)}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-600 whitespace-nowrap">
                          {fee.Received_By || managerName}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-600">
                          {isReversed ? (
                            <span className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-900 border border-rose-200">
                              {isEn ? 'Reversed: ' : 'रिवर्स: '}{fee.Reversal_Reason || (isEn ? 'Reversed by Admin' : 'प्रबंधक द्वारा रिवर्स')}
                            </span>
                          ) : fee.Remarks || fee.Notes ? (
                            <span className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                              {fee.Remarks || fee.Notes}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                const st = (selectedStudent || students.find((s) => String(s.Student_ID).toLowerCase() === String(fee.Student_ID).toLowerCase())) as Student;
                                if (st) setPrintingReceiptRecord({ student: st, fee });
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-900 hover:bg-blue-800 text-amber-300 font-bold text-[11px] transition-colors shadow-2xs cursor-pointer"
                              title={isEn ? 'Print / PDF Official Receipt' : 'आधिकारिक रसीद प्रिंट / PDF करें'}
                            >
                              <i className="fa-solid fa-print text-xs"></i>
                              <span>{isEn ? 'Print' : 'प्रिंट'}</span>
                            </button>
                            {!isReversed && (
                              <button
                                type="button"
                                onClick={() => handleShareSingleReceipt(fee)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] transition-colors shadow-2xs cursor-pointer"
                                title={isEn ? 'Share WhatsApp Receipt' : 'व्हाट्सएप रसीद भेजें'}
                              >
                                <i className="fa-brands fa-whatsapp text-xs"></i>
                                <span>{isEn ? 'Receipt' : 'रसीद'}</span>
                              </button>
                            )}
                            {onEditFee && !isReversed && (
                              <button
                                type="button"
                                onClick={() => handleStartEditFee(fee)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-[11px] transition-colors shadow-2xs cursor-pointer"
                                title={isEn ? 'Edit Fee Entry' : 'इस फीस प्रविष्टि को संपादित करें'}
                              >
                                <i className="fa-solid fa-pen-to-square text-xs"></i>
                                <span>{isEn ? 'Edit' : 'एडिट'}</span>
                              </button>
                            )}
                            {onEditFee && !isReversed && !isAdmissionFeeRecord(fee.Fee_Type) && (Number(fee.Amount_Paid) || 0) > 0 && (
                              <button
                                type="button"
                                onClick={() => handleStartSplitFee(fee)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-700 hover:bg-indigo-800 text-white font-bold text-[11px] transition-colors shadow-2xs cursor-pointer"
                                title={isEn ? 'Split Admission Fee out of this receipt' : 'इस रसीद में से प्रवेश शुल्क अलग करें'}
                              >
                                <i className="fa-solid fa-scissors text-xs"></i>
                                <span>{isEn ? 'Split Adm' : 'एडमिशन अलग'}</span>
                              </button>
                            )}
                            {onReverseFee && !isReversed && (
                              <button
                                type="button"
                                onClick={() => handleStartReverseFee(fee)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-orange-600 hover:bg-orange-700 text-white font-bold text-[11px] transition-colors shadow-2xs cursor-pointer"
                                title={isEn ? 'Cancel / Safe Reverse with reason' : 'कारण लिखकर रसीद रद्द / रिवर्स करें'}
                              >
                                <i className="fa-solid fa-rotate-left text-xs"></i>
                                <span>{isEn ? 'Reverse' : 'रद्द / रिवर्स'}</span>
                              </button>
                            )}
                            {onDeleteFee && !isReversed && (
                              <button
                                type="button"
                                onClick={() => handleDeleteFeeClick(fee)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] transition-colors shadow-2xs cursor-pointer"
                                title={isEn ? 'Delete Fee Entry' : 'इस फीस प्रविष्टि को हटाएं'}
                              >
                                <i className="fa-solid fa-trash-can text-xs"></i>
                                <span>{isEn ? 'Delete' : 'हटाएं'}</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4B. VIEW MODE: CLASS-WISE FEE REGISTER & LEDGER RECONCILIATION */}
      {activeViewMode === 'classRegister' && (
        <div className="px-6 pb-6 animate-fadeIn">
          <ClassFeeRegisterView
            students={students as unknown as Student[]}
            feeRecords={feeRecords}
            getClassName={getClassName}
            onOpenAddFeeModal={onOpenAddFeeModal}
            initialFilterMode={registerInitialFilter}
            filterEpoch={registerFilterEpoch}
            onSelectStudentProfile={(st) => {
              setSelectedStudent(st as unknown as StudentRecordForScan);
              setActiveViewMode('student');
            }}
          />
        </div>
      )}

      {/* 5. VIEW MODE: FEATURE 6 — UPI ONLINE PAYMENT VERIFICATION QUEUE */}
      {activeViewMode === 'upiQueue' && (
        <div className="px-6 pb-6 space-y-5 animate-fadeIn">
          {/* Header Banner */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h3 className="text-base sm:text-lg font-black text-slate-900 flex items-center gap-2">
                <i className="fa-solid fa-mobile-screen-button text-emerald-600"></i>
                <span>{isEn ? 'Parent UPI Payment Verification Queue' : 'अभिभावक UPI भुगतान सत्यापन कतार'}</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {isEn
                  ? 'Verify UTR numbers and screenshots submitted from the Parent Portal and issue official receipts in 1 click.'
                  : 'अभिभावकों द्वारा पैरेंट पोर्टल से भेजे गए UTR नंबर व स्क्रीनशॉट जांचें और 1-क्लिक में पक्की रसीद जारी करें।'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="text-xs px-3 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold text-slate-700">
                {isEn ? 'School UPI ID:' : 'स्कूल UPI ID:'}{' '}
                <span className="font-mono font-bold text-[#0c2340]">
                  {upiSettings.upiId || (isEn ? 'Not set' : 'सेट नहीं है')}
                </span>
              </div>
              <button
                type="button"
                disabled={syncingUpiBackup}
                onClick={async () => {
                  setSyncingUpiBackup(true);
                  setUpiActionBanner(null);
                  try {
                    const syncRes = await syncAllUpiBackupToSheet(upiSettings, upiPayments);
                    setUpiActionBanner(
                      syncRes.sheetSynced
                        ? isEn
                          ? `✅ All ${upiPayments.length} UPI records and settings backed up to Google Sheet ('UPI_Payments' & 'UPI_Settings')!`
                          : `✅ सभी ${upiPayments.length} UPI रिकॉर्ड व सेटिंग्स Google Sheet ('UPI_Payments' व 'UPI_Settings') में बैकअप हो गए!`
                        : isEn
                          ? `⚠️ Backup could not sync to Google Sheet: ${syncRes.sheetError || 'Please deploy the updated Apps Script code'}`
                          : `⚠️ बैकअप Google Sheet में नहीं जा सका: ${syncRes.sheetError || 'कृपया नया Apps Script कोड डिप्लॉय करें'}`
                    );
                  } finally {
                    setSyncingUpiBackup(false);
                  }
                }}
                className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
                title={isEn ? 'Back up all UPI payments and settings to Google Sheet' : 'सभी UPI पेमेंट्स और सेटिंग्स को Google Sheet में बैकअप करें'}
              >
                <i className={`fa-solid ${syncingUpiBackup ? 'fa-spinner fa-spin' : 'fa-cloud-arrow-up'}`}></i>
                <span>{syncingUpiBackup ? (isEn ? 'Syncing...' : 'सिंक...') : (isEn ? 'Sheet Backup' : 'शीट बैकअप')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const headers = ['Payment_ID', 'Date', 'Student_ID', 'Student_Name', 'Class', 'Amount', 'UTR_Number', 'App', 'Fee_Type', 'Month', 'Status', 'Receipt_No', 'Verified_By'];
                  const lines = [headers.join(',')];
                  upiPayments.forEach((p) => {
                    lines.push(
                      [
                        `"${p.id}"`,
                        `"${p.paymentDate}"`,
                        `"${p.studentId}"`,
                        `"${String(p.studentName || '').replace(/"/g, '""')}"`,
                        `"${String(p.className || '')}"`,
                        p.amount,
                        `"${p.utrNumber}"`,
                        `"${p.paymentApp}"`,
                        `"${p.feeType}"`,
                        `"${p.month}"`,
                        `"${p.status}"`,
                        `"${p.receiptNumber || ''}"`,
                        `"${p.verifiedBy || ''}"`,
                      ].join(',')
                    );
                  });
                  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
                  const link = document.createElement('a');
                  link.href = URL.createObjectURL(blob);
                  link.download = `${getSchoolConfig().schoolCode}_UPI_Payments_Backup_${getLocalDateYMD()}.csv`;
                  link.click();
                }}
                className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                title={isEn ? 'Download CSV file' : 'CSV फाइल डाउनलोड करें'}
              >
                <i className="fa-solid fa-file-csv text-emerald-700"></i>
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setUpiSettingsForm(upiSettings);
                  setShowUpiSettingsModal(true);
                }}
                className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <i className="fa-solid fa-gear"></i>
                <span>{isEn ? 'UPI QR Settings' : 'UPI QR सेटिंग्स'}</span>
              </button>
            </div>
          </div>

          {upiActionBanner && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-bold flex items-center justify-between">
              <span>{upiActionBanner}</span>
              <button
                type="button"
                onClick={() => setUpiActionBanner(null)}
                className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
              >
                ✕
              </button>
            </div>
          )}

          {/* Filter Toolbar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-xl text-xs font-bold">
              {(['Pending', 'Approved', 'Rejected', 'all'] as const).map((st) => {
                const count =
                  st === 'all'
                    ? upiPayments.length
                    : upiPayments.filter((p) => p.status === st).length;
                const label =
                  st === 'Pending'
                    ? (isEn ? 'Pending' : 'लंबित')
                    : st === 'Approved'
                    ? (isEn ? 'Approved' : 'स्वीकृत')
                    : st === 'Rejected'
                    ? (isEn ? 'Rejected' : 'अस्वीकृत')
                    : (isEn ? 'All' : 'सभी');
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setUpiStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-lg cursor-pointer transition-all ${
                      upiStatusFilter === st
                        ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label} ({count})
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-64">
              <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
              <input
                type="text"
                value={upiSearchTerm}
                onChange={(e) => setUpiSearchTerm(e.target.value)}
                placeholder={isEn ? 'Search UTR number or student...' : 'UTR नंबर या छात्र खोजें...'}
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-blue-900"
              />
            </div>
          </div>

          {/* Queue Cards */}
          {filteredUpiPayments.length === 0 ? (
            <div className="p-12 text-center bg-slate-50 rounded-3xl border border-dashed border-slate-300 text-slate-500">
              <i className="fa-solid fa-circle-check text-4xl text-emerald-500 mb-2"></i>
              <div className="font-bold text-slate-800 text-sm">
                {isEn
                  ? 'No online UPI payment requests in this category'
                  : 'इस श्रेणी में कोई ऑनलाइन UPI भुगतान अनुरोध नहीं है'}
              </div>
              <p className="text-xs text-slate-400 mt-1">
                {isEn
                  ? 'When parents pay fees and submit a UTR from the Parent Portal, it will appear here immediately.'
                  : 'जब अभिभावक पैरेंट पोर्टल से फीस जमा करके UTR दर्ज करेंगे, तो यहाँ तुरंत दिखाई देगा।'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredUpiPayments.map((pay) => {
                const matchedStudent = students.find(
                  (s) => String(s.Student_ID || '').toLowerCase() === String(pay.studentId || '').toLowerCase()
                );
                const isProcessing = verifyingUpiId === pay.id;

                return (
                  <div
                    key={pay.id}
                    className={`p-4 rounded-2xl border transition-all space-y-3 ${
                      pay.status === 'Pending'
                        ? 'bg-amber-50/40 border-amber-300'
                        : pay.status === 'Approved'
                        ? 'bg-emerald-50/30 border-emerald-200'
                        : 'bg-rose-50/30 border-rose-200'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      {/* Left Info */}
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-black text-slate-900 text-sm sm:text-base">
                            {pay.studentName}
                          </h4>
                          <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 font-bold text-[11px]">
                            {isEn ? 'Class' : 'कक्षा'} {pay.className || (matchedStudent ? getClassName(matchedStudent.Class) : 'N/A')}
                          </span>
                          <span className="font-mono text-[11px] bg-white px-2 py-0.5 rounded border border-slate-200 text-slate-600">
                            ID: {pay.studentId}
                          </span>
                          {pay.status === 'Pending' && (
                            <span className="px-2.5 py-0.5 rounded-full bg-amber-200 text-amber-950 font-black text-[10px]">
                              {isEn ? '⏳ Verification Pending' : '⏳ सत्यापन लंबित'}
                            </span>
                          )}
                          {pay.status === 'Approved' && (
                            <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 font-black text-[10px]">
                              {isEn ? `✅ Approved · #${pay.receiptNumber}` : `✅ स्वीकृत · #${pay.receiptNumber}`}
                            </span>
                          )}
                          {pay.status === 'Rejected' && (
                            <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-900 font-black text-[10px]">
                              {isEn ? '❌ Rejected' : '❌ अस्वीकृत'}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 tabular-nums">
                          <span className="font-black text-emerald-800 text-base">
                            ₹{Number(pay.amount || 0).toLocaleString('en-IN')}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span>
                            {formatLedgerFeeType(pay.feeType, isEn)} ({formatLedgerMonth(pay.month, isEn)})
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="font-mono font-bold text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-200">
                            UTR: {pay.utrNumber}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span>{pay.paymentApp || 'UPI'}</span>
                          <span className="text-slate-300">·</span>
                          <span>{pay.paymentDate}</span>
                        </div>

                        <div className="text-[11px] text-slate-500 flex flex-wrap gap-3">
                          {pay.payerName && <span>{isEn ? 'Sender:' : 'भेजने वाला:'} <b>{pay.payerName}</b></span>}
                          {pay.parentMobile && <span>{isEn ? 'Phone:' : 'फ़ोन:'} <b>{pay.parentMobile}</b></span>}
                          {pay.notes && <span>{isEn ? 'Note:' : 'नोट:'} &quot;{pay.notes}&quot;</span>}
                          {pay.managerNote && (
                            <span className="text-rose-700 font-bold">{isEn ? 'Office Note:' : 'कार्यालय टिप्पणी:'} {pay.managerNote}</span>
                          )}
                        </div>
                      </div>

                      {/* Right Actions */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {pay.screenshotData && (
                          <button
                            type="button"
                            onClick={() => setUpiScreenshotPreview(pay.screenshotData || null)}
                            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                          >
                            <i className="fa-regular fa-image text-indigo-600"></i>
                            <span>{isEn ? 'View Screenshot' : 'स्क्रीनशॉट देखें'}</span>
                          </button>
                        )}

                        {pay.status === 'Pending' && (
                          <>
                            <button
                              type="button"
                              disabled={isProcessing}
                              onClick={() => handleApproveUpiSubmission(pay, false)}
                              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                            >
                              <i className={`fa-solid ${isProcessing ? 'fa-spinner fa-spin' : 'fa-check-double'}`}></i>
                              <span>{isEn ? 'Approve & Issue Receipt' : 'अप्रूव व रसीद जारी करें'}</span>
                            </button>

                            <button
                              type="button"
                              disabled={isProcessing}
                              onClick={() => handleApproveUpiSubmission(pay, true)}
                              className="px-3 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                              title={isEn ? 'Approve and send WhatsApp receipt' : 'अप्रूव करके व्हाट्सएप रसीद भी भेजें'}
                            >
                              <i className="fa-brands fa-whatsapp text-emerald-400"></i>
                              <span>{isEn ? 'Approve + WhatsApp' : 'अप्रूव + व्हाट्सएप'}</span>
                            </button>

                            <button
                              type="button"
                              disabled={isProcessing}
                              onClick={() => {
                                setRejectingUpiId(rejectingUpiId === pay.id ? null : pay.id);
                                setRejectReason('');
                              }}
                              className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-300 font-bold text-xs cursor-pointer transition-colors"
                            >
                              {isEn ? '✕ Reject' : '✕ अस्वीकार'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Inline Reject Confirmation */}
                    {rejectingUpiId === pay.id && (
                      <div className="p-3 bg-white rounded-xl border border-rose-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 text-xs">
                        <input
                          type="text"
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder={isEn ? 'Enter rejection reason (e.g., UTR not received in bank)...' : 'अस्वीकार करने का कारण लिखें (उदा. बैंक में यह UTR प्राप्त नहीं हुआ)...'}
                          className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 outline-none focus:border-rose-600"
                        />
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleRejectUpiSubmission(pay)}
                            disabled={isProcessing}
                            className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                          >
                            {isEn ? 'Confirm Reject' : 'पुष्टि करें'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRejectingUpiId(null)}
                            className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                          >
                            {isEn ? 'Cancel' : 'रद्द'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 3.4 VIEW MODE: FEE WAIVER DIRECTORY & WAIVED AMOUNT REPORT */}
      {activeViewMode === 'feeWaivers' && (
        <div className="px-6 pb-6 space-y-5 animate-fadeIn">
          {/* Summary Banner */}
          <div className="rounded-3xl bg-gradient-to-br from-[#0c2340] via-[#10316b] to-slate-900 text-white p-5 sm:p-6 space-y-4 shadow-md">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/30 text-[10px] font-black uppercase">
                    {isEn ? 'Tuition Fee Waiver Only' : 'केवल शिक्षण शुल्क माफी'}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                    {isEn
                      ? "Google Sheet ('Fee_Waivers' tab) + Server 2-Way Synced"
                      : "Google Sheet ('Fee_Waivers' टैब) + सर्वर 2-वे सिंक"}
                  </span>
                </div>
                <h3 className="text-lg sm:text-xl font-black mt-1">
                  {isEn
                    ? '🎁 Tuition Fee Waiver Directory & Total Waived Summary'
                    : '🎁 केवल ट्यूशन फीस माफी वाले छात्रों की सूची व कुल माफ शुल्क हिसाब'}
                </h3>
                <p className="text-xs text-blue-200 mt-0.5">
                  {isEn ? (
                    <>
                      For waived students, <strong>only monthly tuition fee remains ₹0</strong> (excluded from pending dues). Admission, exam, books, transport, and other fees still apply in full.
                    </>
                  ) : (
                    <>
                      माफी वाले छात्रों की <strong>केवल मासिक ट्यूशन फीस ₹0</strong> रहेगी (बकाया शुल्क में नहीं जुड़ेगी)। एडमिशन, एग्जाम, बुक्स व ऑटो आदि अन्य सभी फीस पूरी ली जाएंगी।
                    </>
                  )}
                </p>
              </div>

              <button
                type="button"
                disabled={syncingWaiversSheet}
                onClick={async () => {
                  setSyncingWaiversSheet(true);
                  setWaiverSyncMsg(null);
                  const res = await syncFeeWaiversWithServer(true);
                  setSyncingWaiversSheet(false);
                  setWaiverSyncMsg(
                    res.sheetSynced
                      ? isEn
                        ? `✅ Successfully synced ${res.total} records with Google Sheet ('Fee_Waivers' tab)!`
                        : `✅ Google Sheet ('Fee_Waivers' टैब) से ${res.total} रिकॉर्ड सफलतापूर्वक सिंक हो गए!`
                      : isEn
                        ? `✅ Server and device memory synced (${res.total} records). Update Apps Script for 2-way Sheet sync.`
                        : `✅ सर्वर व फोन मेमोरी सिंक हो गई (${res.total} रिकॉर्ड)। शीट 2-वे सिंक के लिए Apps Script अपडेट करें।`
                  );
                  setTimeout(() => setWaiverSyncMsg(null), 5000);
                }}
                className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs flex items-center gap-1.5 shadow-sm shrink-0 cursor-pointer disabled:opacity-60"
              >
                <i className={`fa-solid fa-cloud-arrow-up ${syncingWaiversSheet ? 'fa-spin' : ''}`}></i>
                <span>{syncingWaiversSheet ? (isEn ? 'Syncing...' : 'सिंक हो रहा है...') : (isEn ? 'Sync to Google Sheet' : 'Google Sheet में सिंक करें')}</span>
              </button>
            </div>

            {waiverSyncMsg && (
              <div className="px-3.5 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs font-semibold">
                {waiverSyncMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="bg-white/10 border border-white/15 rounded-2xl p-3.5">
                <div className="text-[10px] uppercase tracking-wider text-blue-200 font-bold">
                  {isEn ? 'Total Waived Students' : 'कुल ट्यूशन माफी छात्र'}
                </div>
                <div className="text-2xl font-black text-amber-300 mt-0.5 tabular-nums">
                  {isEn ? `${waivedSummary.totalWaivedStudents} students` : `${waivedSummary.totalWaivedStudents} बच्चे`}
                </div>
                <div className="text-[11px] text-blue-100 mt-0.5">
                  {isEn ? `Out of ${students.length} students` : `कुल ${students.length} छात्रों में से`}
                </div>
              </div>

              <div className="bg-white/10 border border-white/15 rounded-2xl p-3.5">
                <div className="text-[10px] uppercase tracking-wider text-blue-200 font-bold">
                  {isEn ? 'Tuition Waived Till Date' : 'अब तक माफ ट्यूशन फीस'}
                </div>
                <div className="text-2xl font-black text-emerald-300 mt-0.5 tabular-nums">
                  ₹{waivedSummary.totalWaivedAmountTillDate.toLocaleString('en-IN')}
                </div>
                <div className="text-[11px] text-blue-100 mt-0.5">
                  {isEn ? 'Monthly tuition only (admission/exam apply)' : 'केवल मासिक ट्यूशन माफ (एडमिशन/एग्जाम लागू)'}
                </div>
              </div>

              <div className="bg-white/10 border border-white/15 rounded-2xl p-3.5">
                <div className="text-[10px] uppercase tracking-wider text-blue-200 font-bold">
                  {isEn ? 'Full Session (12 mo) Waived' : 'पूरे सत्र (12 माह) ट्यूशन माफ'}
                </div>
                <div className="text-2xl font-black text-white mt-0.5 tabular-nums">
                  ₹{waivedSummary.totalAnnualWaivedAmount.toLocaleString('en-IN')}
                </div>
                <div className="text-[11px] text-blue-100 mt-0.5">
                  {isEn ? 'Estimated annual tuition concession' : 'वार्षिक अनुमानित ट्यूशन छूट'}
                </div>
              </div>

              <div className="bg-white/10 border border-white/15 rounded-2xl p-3.5">
                <div className="text-[10px] uppercase tracking-wider text-blue-200 font-bold">
                  {isEn ? 'Permanent Monthly Discount' : 'स्थायी मासिक छूट'}
                </div>
                <div className="text-2xl font-black text-amber-300 mt-0.5 tabular-nums">
                  {isEn ? `${discountedSummary.totalDiscountedStudents} students` : `${discountedSummary.totalDiscountedStudents} छात्र`}
                </div>
                <div className="text-[11px] text-blue-100 mt-0.5">
                  {isEn
                    ? `Saved till date ₹${discountedSummary.totalDiscountTillDate.toLocaleString('en-IN')} • ₹${discountedSummary.totalMonthlySavings.toLocaleString('en-IN')}/mo`
                    : `अब तक छूट ₹${discountedSummary.totalDiscountTillDate.toLocaleString('en-IN')} • ₹${discountedSummary.totalMonthlySavings.toLocaleString('en-IN')}/माह`}
                </div>
              </div>
            </div>
          </div>

          {/* Storage Location Info Banner */}
          <div className="px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
            <div>
              {isEn ? (
                <>
                  <strong className="text-slate-900">💾 Where are records saved?</strong>{' '}
                  Saved in the Google Sheet <strong>&apos;Fee_Waivers&apos;</strong> tab + server backup + device memory (also reads <code>Fee_Waiver</code> and <code>Monthly_Discount</code> from the <em>Students</em> tab).
                </>
              ) : (
                <>
                  <strong className="text-slate-900">💾 रिकॉर्ड कहाँ सेव होता है?</strong>{' '}
                  Google Sheet के <strong>&apos;Fee_Waivers&apos;</strong> टैब + सर्वर बैकअप + फोन मेमोरी में सुरक्षित होता है (साथ ही <em>Students</em> टैब में <code>Fee_Waiver</code> और <code>Monthly_Discount</code> भी पढ़ा जाता है)।
                </>
              )}
            </div>
          </div>

          {/* Quick 1-Click Add Student to Fee Waiver or Permanent Monthly Tuition Discount */}
          <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                <i className="fa-solid fa-user-plus text-amber-700"></i>
                <span>
                  {isEn
                    ? 'Add student to 100% tuition waiver or monthly discount (₹50 / ₹100 / custom)'
                    : 'नया छात्र 100% ट्यूशन माफी या मासिक छूट (₹50 / ₹100 / कस्टम) में जोड़ें'}
                </span>
              </div>
              <span className="text-[11px] text-amber-800">
                {isEn
                  ? 'Auto-applies to Google Sheet and monthly fee collection as soon as tagged'
                  : 'टैग करते ही Google Sheet व हर महीने फीस कलेक्शन में ऑटो-छूट लागू होगी'}
              </span>
            </div>

            <div className="relative">
              <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
              <input
                type="text"
                value={waiverSearchQuery}
                onChange={(e) => setWaiverSearchQuery(e.target.value)}
                placeholder={isEn ? 'Search student name, ID, or class to add waiver or monthly discount...' : 'छात्र का नाम, आईडी या क्लास लिखकर ट्यूशन माफी या ₹50/₹100 मासिक छूट जोड़ें...'}
                className="w-full pl-9 pr-8 py-2.5 rounded-xl border border-amber-300 bg-white text-xs outline-none focus:border-blue-900"
              />
              {waiverSearchQuery && (
                <button
                  type="button"
                  onClick={() => setWaiverSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xs cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>

            {waiverAddSearchCandidates.length > 0 && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 pt-1">
                {waiverAddSearchCandidates.map((cand) => {
                  const existingMoDisc = getStudentMonthlyDiscount(cand).monthlyDiscount;
                  const customVal = customWaiverDiscMap[cand.Student_ID] ?? (existingMoDisc > 0 ? String(existingMoDisc) : '50');
                  return (
                    <div
                      key={cand.Student_ID}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-amber-200 rounded-xl p-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate flex items-center gap-1.5">
                          <span>{cand.Student_Name}</span>
                          {existingMoDisc > 0 && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                              ₹{existingMoDisc}/{isEn ? 'mo' : 'माह'}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {isEn ? 'Class' : 'कक्षा'} {getClassName(cand.Class)} • ID: {cand.Student_ID} • {isEn ? 'Father:' : 'पिता:'} {cand.Father_Name || '—'}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            tagStudentMonthlyDiscount(cand.Student_ID, 50, isEn ? 'Permanent monthly discount ₹50/mo' : 'स्थायी मासिक छूट ₹50/माह');
                            setWaiverSearchQuery('');
                          }}
                          className="px-2 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 font-black text-[10px] border border-amber-300 cursor-pointer"
                        >
                          +₹50/{isEn ? 'mo' : 'माह'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            tagStudentMonthlyDiscount(cand.Student_ID, 100, isEn ? 'Permanent monthly discount ₹100/mo' : 'स्थायी मासिक छूट ₹100/माह');
                            setWaiverSearchQuery('');
                          }}
                          className="px-2 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 font-black text-[10px] border border-amber-300 cursor-pointer"
                        >
                          +₹100/{isEn ? 'mo' : 'माह'}
                        </button>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min="0"
                            value={customVal}
                            onChange={(e) =>
                              setCustomWaiverDiscMap((prev) => ({
                                ...prev,
                                [cand.Student_ID]: e.target.value,
                              }))
                            }
                            className="w-14 px-1.5 py-1 rounded-lg border border-slate-300 text-[10px] font-bold outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const amt = Math.max(0, Math.round(Number(customVal) || 0));
                              tagStudentMonthlyDiscount(
                                cand.Student_ID,
                                amt,
                                amt > 0 ? (isEn ? `Permanent monthly discount ₹${amt}/mo` : `स्थायी मासिक छूट ₹${amt}/माह`) : ''
                              );
                              setWaiverSearchQuery('');
                            }}
                            className="px-2 py-1 rounded-lg bg-[#0c2340] text-amber-300 font-bold text-[10px] cursor-pointer"
                          >
                            {isEn ? 'Set' : 'सेट'}
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            tagStudentWaiver(cand.Student_ID, true, isEn ? 'Tuition Fee Waived Only' : 'केवल ट्यूशन फीस माफ');
                            setWaiverSearchQuery('');
                          }}
                          className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] cursor-pointer"
                        >
                          {isEn ? '+100% Waive' : '+100% माफ'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Permanent Monthly Tuition Discount Table (₹50 / ₹100 / Custom per month) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center text-xs">
                  🎁
                </span>
                <span>
                  {isEn
                    ? 'Students with Permanent Monthly Tuition Discount (₹50 / ₹100 / Custom)'
                    : 'स्थायी मासिक ट्यूशन छूट वाले छात्र (₹50 / ₹100 / कस्टम प्रति माह)'}
                </span>
              </h4>
              <span className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                {isEn
                  ? `Total ${discountedSummary.totalDiscountedStudents} students • ₹${discountedSummary.totalMonthlySavings.toLocaleString('en-IN')}/mo savings`
                  : `कुल ${discountedSummary.totalDiscountedStudents} छात्र • ₹${discountedSummary.totalMonthlySavings.toLocaleString('en-IN')}/माह बचत`}
              </span>
            </div>

            {discountedSummary.discountedStudents.length === 0 ? (
              <div className="text-center py-6 bg-slate-50 rounded-2xl border border-dashed border-slate-300 text-slate-500 text-xs">
                {isEn
                  ? 'No student has a permanent monthly discount set yet. Add one in 1 click using the search box above.'
                  : 'अभी किसी भी छात्र पर स्थायी ₹50/₹100 मासिक छूट सेट नहीं है। ऊपर सर्च बॉक्स से 1 क्लिक में जोड़ें।'}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-amber-200 bg-white">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-amber-900 text-amber-100 uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="px-4 py-2.5">{isEn ? 'Student' : 'छात्र'}</th>
                      <th className="px-4 py-2.5">{isEn ? 'Class / Period' : 'क्लास / माह'}</th>
                      <th className="px-4 py-2.5 text-right">{isEn ? 'Base Tuition' : 'मूल ट्यूशन'}</th>
                      <th className="px-4 py-2.5 text-right">{isEn ? 'Monthly Discount' : 'मासिक छूट'}</th>
                      <th className="px-4 py-2.5 text-right">{isEn ? 'Net Tuition' : 'नेट ट्यूशन'}</th>
                      <th className="px-4 py-2.5 text-right">{isEn ? 'Total Saved' : 'अब तक कुल छूट'}</th>
                      <th className="px-4 py-2.5 text-center">{isEn ? 'Change / Remove' : 'बदलें / हटाएं'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100">
                    {discountedSummary.discountedStudents.map((d) => (
                      <tr key={d.student.Student_ID} className="hover:bg-amber-50/40">
                        <td className="px-4 py-2.5">
                          <div className="font-bold text-slate-900">{d.student.Student_Name}</div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            {d.student.Student_ID} • {isEn ? 'Father:' : 'पिता:'} {d.student.Father_Name || '—'}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-900 font-bold border border-blue-200 text-[10px]">
                            {getClassName(d.student.Class)}
                          </span>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {formatLedgerMonth(d.startMonth, isEn)} → {formatLedgerMonth(d.currentMonth, isEn)} ({d.elapsedMonths} {isEn ? 'mo' : 'माह'})
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                          ₹{d.grossMonthlyTuition.toLocaleString('en-IN')}/{isEn ? 'mo' : 'माह'}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-950 font-black border border-amber-300">
                            -₹{d.monthlyDiscount.toLocaleString('en-IN')}/{isEn ? 'mo' : 'माह'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-black text-emerald-700 tabular-nums">
                          ₹{d.netMonthlyTuition.toLocaleString('en-IN')}/{isEn ? 'mo' : 'माह'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-bold text-slate-800 tabular-nums">
                          ₹{d.discountTillDate.toLocaleString('en-IN')}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => tagStudentMonthlyDiscount(d.student.Student_ID, 50, isEn ? 'Permanent monthly discount ₹50/mo' : 'स्थायी मासिक छूट ₹50/माह')}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer ${
                                d.monthlyDiscount === 50 ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]' : 'bg-white text-slate-700 border-slate-300'
                              }`}
                            >
                              ₹50
                            </button>
                            <button
                              type="button"
                              onClick={() => tagStudentMonthlyDiscount(d.student.Student_ID, 100, isEn ? 'Permanent monthly discount ₹100/mo' : 'स्थायी मासिक छूट ₹100/माह')}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer ${
                                d.monthlyDiscount === 100 ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]' : 'bg-white text-slate-700 border-slate-300'
                              }`}
                            >
                              ₹100
                            </button>
                            <button
                              type="button"
                              onClick={() => tagStudentMonthlyDiscount(d.student.Student_ID, 0, '')}
                              className="px-2 py-0.5 rounded bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-[10px] font-bold cursor-pointer"
                            >
                              {isEn ? 'Remove' : 'हटाएं'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Waived Students Detailed Table */}
          {waivedSummary.waivedStudents.length === 0 ? (
            <div className="text-center py-12 bg-slate-50 rounded-2xl border border-dashed border-slate-300 text-slate-500">
              <i className="fa-solid fa-hand-holding-heart text-4xl mb-3 text-amber-400"></i>
              <p className="font-bold text-sm text-slate-700">
                {isEn
                  ? 'No students are currently in the 100% tuition fee waiver list'
                  : 'अभी कोई भी छात्र 100% ट्यूशन फीस माफी सूची में नहीं है'}
              </p>
              <p className="text-xs mt-1">
                {isEn
                  ? 'Use the search box above to tag any student with "100% Waive" in 1 click.'
                  : 'ऊपर दिए गए सर्च बॉक्स से किसी भी छात्र को 1 क्लिक में "100% माफ" टैग कर सकते हैं।'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-[#0c2340] text-amber-300 uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-4 py-3">{isEn ? 'Student' : 'छात्र'}</th>
                    <th className="px-4 py-3">{isEn ? 'Class / Session' : 'क्लास / सत्र'}</th>
                    <th className="px-4 py-3">{isEn ? 'Waiver Status' : 'माफी स्थिति'}</th>
                    <th className="px-4 py-3 text-right">{isEn ? 'Monthly Tuition Waived' : 'मासिक ट्यूशन माफ'}</th>
                    <th className="px-4 py-3 text-right">{isEn ? 'Other Fees (Adm/Exam/Books)' : 'अन्य फीस (एडमिशन/एग्जाम/बुक्स)'}</th>
                    <th className="px-4 py-3 text-right">{isEn ? 'Waived Till Date' : 'अब तक कुल माफ'}</th>
                    <th className="px-4 py-3 text-right">{isEn ? 'Full Session (12 mo)' : 'पूरा सत्र (12 माह)'}</th>
                    <th className="px-4 py-3 text-center">{isEn ? 'Action' : 'कार्रवाई'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {waivedSummary.waivedStudents.map((w) => (
                    <tr key={w.student.Student_ID} className="hover:bg-amber-50/40 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{w.student.Student_Name}</div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {w.student.Student_ID} • {isEn ? 'Father:' : 'पिता:'} {w.student.Father_Name || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-900 font-bold border border-blue-200 text-[11px]">
                          {getClassName(w.student.Class)}
                        </span>
                        <div className="text-[10px] text-slate-500 mt-1">
                          {formatLedgerMonth(w.startMonth, isEn)} → {formatLedgerMonth(w.currentMonth, isEn)} ({w.elapsedMonths} {isEn ? 'mo' : 'माह'})
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-block px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold text-[10px]">
                          {w.reason}
                        </span>
                        <div className="text-[10px] text-slate-500 mt-1">
                          {isEn ? 'Tuition ₹0 in pending dues' : 'ट्यूशन बकाया शुल्क में ₹0'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className="font-bold text-slate-900">
                          ₹{w.tuitionWaivedTillDate.toLocaleString('en-IN')}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          ₹{w.monthlyTuitionRate}/{isEn ? 'mo' : 'माह'} × {w.elapsedMonths}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className="font-bold text-slate-800">
                          {isEn ? 'Due' : 'देय'} ₹{w.otherChargedFees.toLocaleString('en-IN')}
                        </div>
                        <div className={`text-[10px] font-semibold ${w.remainingDueOnOtherFees > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                          {w.remainingDueOnOtherFees > 0
                            ? isEn
                              ? `Paid ₹${w.totalPaidByStudent.toLocaleString('en-IN')} • Due ₹${w.remainingDueOnOtherFees.toLocaleString('en-IN')}`
                              : `जमा ₹${w.totalPaidByStudent.toLocaleString('en-IN')} • शेष ₹${w.remainingDueOnOtherFees.toLocaleString('en-IN')}`
                            : isEn
                              ? `Paid ₹${w.totalPaidByStudent.toLocaleString('en-IN')} (Clear ✓)`
                              : `जमा ₹${w.totalPaidByStudent.toLocaleString('en-IN')} (चुकता ✓)`}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <span className="px-2 py-1 rounded-lg bg-amber-100 text-amber-950 font-black border border-amber-300">
                          ₹{w.totalWaivedTillDate.toLocaleString('en-IN')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-blue-900 tabular-nums">
                        ₹{w.annualWaivedTotal.toLocaleString('en-IN')}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <button
                          type="button"
                          onClick={() => tagStudentWaiver(w.student.Student_ID, false, '')}
                          className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-[11px] font-bold cursor-pointer transition-colors"
                          title={isEn ? 'Remove fee waiver' : 'फीस माफी हटाएं'}
                        >
                          {isEn ? 'Remove' : 'हटाएं'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 3.45 VIEW MODE: FEE PROMISES (2-WAY SHEET SYNC) */}
      {activeViewMode === 'promises' && (
        <ManagerFeePromisesView
          promises={feePromises}
          onPromisesUpdated={(next) => onFeePromisesUpdated?.(next)}
          students={students}
          feeBalances={feeBalances}
          getClassName={getClassName}
          managerName={managerName}
          onOpenAddFeeModal={onOpenAddFeeModal}
          preselectedStudentId={promiseTargetStudentId}
          preselectEpoch={promiseTargetEpoch}
        />
      )}

      {/* 3.46 VIEW MODE: FEE RECOVERY CRM, INSTALLMENTS, TARGETS & STAFF ROLES */}
      {activeViewMode === 'recovery' && (
        <div className="px-4 sm:px-6 pb-6 animate-fadeIn">
          <React.Suspense
            fallback={
              <div className="p-8 text-center rounded-2xl bg-slate-50 border border-slate-200 text-slate-600 text-xs font-bold">
                <i className="fa-solid fa-circle-notch fa-spin mr-2 text-blue-900"></i>
                {isEn ? 'Loading Fee Recovery CRM...' : 'फीस वसूली CRM लोड हो रहा है...'}
              </div>
            }
          >
            <FeeRecoveryWorkspace
              students={students as unknown as Student[]}
              feeRecords={feeRecords}
              feePromises={feePromises}
              usersList={usersList}
              currentUser={
                currentManagerUser || {
                  Name: managerName,
                  Designation: 'Manager',
                  User_ID: 'MANAGER',
                }
              }
              effectiveRole="admin"
              snapshot={effectiveRecoverySnapshot}
              onSnapshotUpdated={handleRecoverySnapshotUpdate}
              onPromisesUpdated={(next) => onFeePromisesUpdated?.(next)}
              getClassName={getClassName}
              onOpenAddFeeModal={(studentId) => onOpenAddFeeModal(studentId)}
              onOpenStudentLedger={(st) => {
                setSelectedStudent(st as unknown as StudentRecordForScan);
                setActiveViewMode('student');
              }}
              onRefreshFees={onRefreshFees}
              initialSubTab={recoverySubTabJump?.subTab}
              subTabEpoch={recoverySubTabJump?.epoch}
            />
          </React.Suspense>
        </div>
      )}

      {/* 3.5 VIEW MODE: FAMILY / MULTI-CHILD FEE BY MOBILE NUMBER */}
      {activeViewMode === 'family' && (
        <div className="px-6 pb-6 space-y-5 animate-fadeIn">
          {/* Header & Mobile Search Toolbar */}
          <div className="rounded-3xl bg-gradient-to-br from-indigo-950 via-[#0c2340] to-slate-900 text-white p-5 sm:p-6 space-y-4 shadow-md">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/30 text-[10px] font-black uppercase">
                    {isEn ? 'Family Fee Counter' : 'पारिवारिक शुल्क काउंटर'}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                    {allFamilyGroups.filter((f) => f.members.length > 1).length}{' '}
                    {isEn ? 'Multi-child families' : 'मल्टी-चाइल्ड परिवार'}
                  </span>
                </div>
                <h3 className="text-lg sm:text-xl font-black mt-1">
                  {isEn
                    ? 'View total fees for all children by mobile number and collect in one place'
                    : 'मोबाइल नंबर से सभी बच्चों की कुल फीस देखें व एक जगह से जमा करें'}
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  {isEn
                    ? "Enter the parent's 10-digit mobile number, father's name, or any child's name to view combined dues and issue one receipt."
                    : 'अभिभावक का 10 अंकों का मोबाइल नंबर, पिता का नाम या किसी बच्चे का नाम लिखें — एक साथ सभी बच्चों की फीस व संयुक्त रसीद पाएं।'}
                </p>
              </div>
              {activeSelectedFamily && (
                <button
                  type="button"
                  onClick={() => {
                    setFamilyModalTarget(activeSelectedFamily);
                    setFamilyModalOpen(true);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-black text-xs flex items-center gap-2 shadow-md cursor-pointer shrink-0"
                >
                  <i className="fa-solid fa-layer-group text-amber-300"></i>
                  <span>{isEn ? 'Collect Combined Fee' : 'एक जगह से फीस जमा करें'}</span>
                </button>
              )}
            </div>

            {/* Search & Filters */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <div className="relative flex-1">
                <i className="fa-solid fa-mobile-screen-button absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-300 text-sm"></i>
                <input
                  type="text"
                  value={familySearchQuery}
                  onChange={(e) => {
                    setFamilySearchQuery(e.target.value);
                    setSelectedFamilyKey('');
                  }}
                  placeholder={
                    isEn
                      ? "Enter mobile number (e.g. 9876543210), father's name, or child's name..."
                      : 'मोबाइल नंबर (उदा. 9876543210), पिता का नाम या बच्चे का नाम डालें...'
                  }
                  className="w-full pl-10 pr-8 py-2.5 rounded-xl bg-white text-slate-900 placeholder-slate-400 text-xs sm:text-sm font-bold outline-none focus:ring-2 focus:ring-amber-400"
                />
                {familySearchQuery && (
                  <button
                    type="button"
                    onClick={() => setFamilySearchQuery('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xs cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 bg-white/10 p-1 rounded-xl text-xs font-bold shrink-0">
                <button
                  type="button"
                  onClick={() => setFamilyFilterMode('multi')}
                  className={`px-3 py-1.5 rounded-lg cursor-pointer transition-colors ${
                    familyFilterMode === 'multi'
                      ? 'bg-amber-400 text-slate-950 font-black'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {isEn ? '2+ Children' : '2+ बच्चे वाले'} ({allFamilyGroups.filter((f) => f.members.length > 1).length})
                </button>
                <button
                  type="button"
                  onClick={() => setFamilyFilterMode('dues')}
                  className={`px-3 py-1.5 rounded-lg cursor-pointer transition-colors ${
                    familyFilterMode === 'dues'
                      ? 'bg-amber-400 text-slate-950 font-black'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {isEn ? 'With Dues' : 'बकाया वाले'} ({allFamilyGroups.filter((f) => f.totalDue > 0).length})
                </button>
                <button
                  type="button"
                  onClick={() => setFamilyFilterMode('all')}
                  className={`px-3 py-1.5 rounded-lg cursor-pointer transition-colors ${
                    familyFilterMode === 'all'
                      ? 'bg-amber-400 text-slate-950 font-black'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {isEn ? 'All' : 'सभी'} ({allFamilyGroups.length})
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* LEFT: Matching Families Directory */}
            <div className="lg:col-span-5 space-y-2.5 max-h-[600px] overflow-y-auto pr-1">
              {filteredFamilies.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-300 text-xs text-slate-500">
                  {isEn
                    ? 'No family matched this filter or search. Click "All" above or enter a valid mobile number.'
                    : "इस फ़िल्टर/खोज से कोई परिवार नहीं मिला। ऊपर 'सभी' बटन दबाकर या सही मोबाइल नंबर डालकर देखें।"}
                </div>
              ) : (
                filteredFamilies.slice(0, 60).map((fam) => {
                  const isActive = activeSelectedFamily?.mobileKey === fam.mobileKey;
                  return (
                    <button
                      key={fam.mobileKey}
                      type="button"
                      onClick={() => setSelectedFamilyKey(fam.mobileKey)}
                      className={`w-full text-left p-3.5 rounded-2xl border transition-all cursor-pointer space-y-2 ${
                        isActive
                          ? 'bg-blue-50/90 border-[#0c2340] ring-2 ring-[#0c2340]/20 shadow-sm'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-black text-xs text-indigo-900">
                              📱 {fam.displayMobile}
                            </span>
                            <span className="px-2 py-0.2 rounded-full bg-indigo-100 text-indigo-900 text-[10px] font-black">
                              {fam.members.length} {isEn ? 'children' : 'बच्चे'}
                            </span>
                          </div>
                          <div className="font-black text-slate-900 text-sm truncate mt-0.5">
                            {fam.fatherName}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="text-[10px] text-slate-500 block">{isEn ? 'Total Due' : 'कुल बकाया'}</span>
                          <span
                            className={`font-black text-sm tabular-nums ${
                              fam.totalDue > 0 ? 'text-rose-700' : 'text-emerald-700'
                            }`}
                          >
                            ₹{fam.totalDue.toLocaleString('en-IN')}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {fam.members.map((m) => (
                          <span
                            key={m.student.Student_ID}
                            className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-bold text-slate-700"
                          >
                            {m.student.Student_Name} ({getClassName(m.student.Class)})
                            {m.dueAmount > 0 ? ` · ₹${m.dueAmount}` : ' · ✓'}
                          </span>
                        ))}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* RIGHT: Active Family Detail & Combined Action Panel */}
            <div className="lg:col-span-7">
              {activeSelectedFamily ? (
                <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-5 shadow-xs">
                  {/* Family Master Header */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2.5 py-0.5 rounded-full bg-[#0c2340] text-amber-300 text-[11px] font-black">
                          {isEn
                            ? `${activeSelectedFamily.members.length} children linked`
                            : `${activeSelectedFamily.members.length} बच्चे जुड़े हैं`}
                        </span>
                        <span className="font-mono text-xs font-bold text-slate-700">
                          📱 {activeSelectedFamily.displayMobile}
                        </span>
                      </div>
                      <h4 className="text-lg font-black text-slate-900 mt-1">
                        {isEn ? 'Parent:' : 'अभिभावक:'} {activeSelectedFamily.fatherName}
                      </h4>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setFamilyModalTarget(activeSelectedFamily);
                          setFamilyModalOpen(true);
                        }}
                        className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <i className="fa-solid fa-indian-rupee-sign"></i>
                        <span>{isEn ? 'Collect Combined Fee' : 'एक जगह से फीस जमा करें'}</span>
                      </button>

                      {activeSelectedFamily.displayMobile !== 'N/A' && (
                        <button
                          type="button"
                          onClick={() => {
                            const msg = buildFamilyWhatsappDueReminder(activeSelectedFamily, getClassName);
                            openWhatsappAlert(activeSelectedFamily.displayMobile, msg, {
                              alertType: 'Fee Due Reminder',
                              recipientType: 'Parent',
                              recipientId: activeSelectedFamily.mobileKey,
                              recipientName: activeSelectedFamily.fatherName,
                              classOrRole: `${activeSelectedFamily.members.length} Children`,
                              amount: activeSelectedFamily.totalDue,
                              sentBy: managerName,
                            });
                          }}
                          className="px-3.5 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white font-black text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                        >
                          <i className="fa-brands fa-whatsapp text-sm"></i>
                          <span>{isEn ? 'Family Reminder' : 'परिवार रिमाइंडर'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 4 Family Totals (Mirrors Single-Student Current-Month Metrics) */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] text-slate-500 font-bold block">
                          {isEn
                            ? `Session Due (till ${formatLedgerMonth(activeSelectedFamily.currentMonth, true)})`
                            : `सत्र देय (${formatLedgerMonth(activeSelectedFamily.currentMonth, false)} तक)`}
                        </span>
                        {activeSelectedFamily.totalNetMonthlyTuition > 0 && (
                          <span className="text-[9px] font-bold text-blue-900 bg-blue-100 px-1.5 py-0.2 rounded">
                            ₹{activeSelectedFamily.totalNetMonthlyTuition.toLocaleString('en-IN')}/{isEn ? 'mo' : 'माह'}
                            {activeSelectedFamily.totalMonthlyDiscount > 0 ? ` (-₹${activeSelectedFamily.totalMonthlyDiscount})` : ''}
                          </span>
                        )}
                      </div>
                      <strong className="text-base font-black text-slate-900 tabular-nums mt-0.5 block">
                        ₹{activeSelectedFamily.totalBilled.toLocaleString('en-IN')}
                      </strong>
                      <span className="text-[10px] text-indigo-700 block mt-0.5">
                        {isEn ? 'Tuition' : 'ट्यूशन'} ₹{activeSelectedFamily.totalTuitionBilled.toLocaleString('en-IN')}
                        {activeSelectedFamily.totalAdmissionFee > 0 ? ` + ${isEn ? 'Adm' : 'प्रवेश'} ₹${activeSelectedFamily.totalAdmissionFee.toLocaleString('en-IN')}` : ''}
                        {activeSelectedFamily.totalOtherBilled > 0 ? ` + ${isEn ? 'Other' : 'अन्य'} ₹${activeSelectedFamily.totalOtherBilled.toLocaleString('en-IN')}` : ''}
                      </span>
                    </div>
                    <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200">
                      <span className="text-[10px] text-emerald-700 font-bold block">{isEn ? 'Total Paid' : 'कुल जमा राशि'}</span>
                      <strong className="text-base font-black text-emerald-900 tabular-nums mt-0.5 block">
                        ₹{activeSelectedFamily.totalPaid.toLocaleString('en-IN')}
                      </strong>
                      <span className="text-[10px] text-emerald-700 block mt-0.5">
                        {isEn
                          ? `${activeSelectedFamily.members.reduce((s, m) => s + (m.metrics.receiptsCount || 0), 0)} receipts issued`
                          : `कुल ${activeSelectedFamily.members.reduce((s, m) => s + (m.metrics.receiptsCount || 0), 0)} रसीदें जारी`}
                      </span>
                    </div>
                    <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200">
                      <span className="text-[10px] text-amber-800 font-bold block">{isEn ? 'Total Discount' : 'कुल छूट / रियायत'}</span>
                      <strong className="text-base font-black text-amber-900 tabular-nums mt-0.5 block">
                        ₹{activeSelectedFamily.totalDiscount.toLocaleString('en-IN')}
                      </strong>
                      {activeSelectedFamily.totalAdvance > 0 && (
                        <span className="text-[10px] text-purple-700 font-bold block mt-0.5">
                          {isEn ? 'Advance:' : 'अग्रिम:'} -₹{activeSelectedFamily.totalAdvance.toLocaleString('en-IN')}
                        </span>
                      )}
                    </div>
                    <div className="p-3 rounded-2xl bg-rose-50 border border-rose-300">
                      <span className="text-[10px] text-rose-800 font-bold block">
                        {isEn
                          ? `Current Due (till ${formatLedgerMonth(activeSelectedFamily.currentMonth, true)})`
                          : `वर्तमान बकाया (${formatLedgerMonth(activeSelectedFamily.currentMonth, false)} तक)`}
                      </span>
                      <strong className={`text-lg font-black tabular-nums mt-0.5 block ${activeSelectedFamily.totalDue > 0 ? 'text-rose-900' : 'text-emerald-800'}`}>
                        ₹{activeSelectedFamily.totalDue.toLocaleString('en-IN')}
                      </strong>
                      <span className="text-[10px] text-rose-700 block mt-0.5">
                        {isEn
                          ? `Due ₹${activeSelectedFamily.totalBilled.toLocaleString('en-IN')} - Paid ₹${activeSelectedFamily.totalPaid.toLocaleString('en-IN')}`
                          : `देय ₹${activeSelectedFamily.totalBilled.toLocaleString('en-IN')} - जमा ₹${activeSelectedFamily.totalPaid.toLocaleString('en-IN')}`}
                      </span>
                    </div>
                  </div>

                  {/* All Children List for This Family */}
                  <div className="space-y-3">
                    <div className="text-xs font-black text-slate-800 flex items-center justify-between">
                      <span>
                        {isEn
                          ? `All children linked to this mobile number (${activeSelectedFamily.members.length})`
                          : `इस मोबाइल नंबर से जुड़े सभी बच्चे (${activeSelectedFamily.members.length})`}
                      </span>
                      <span className="text-[11px] font-medium text-slate-500">
                        {isEn
                          ? `Calculated per child till ${formatLedgerMonth(activeSelectedFamily.currentMonth, true)}`
                          : `प्रत्येक बच्चे की सिंगल-स्टूडेंट की तरह ${formatLedgerMonth(activeSelectedFamily.currentMonth, false)} तक की गणना`}
                      </span>
                    </div>

                    {activeSelectedFamily.members.map((m, idx) => {
                      const st = m.student;
                      return (
                        <div
                          key={st.Student_ID}
                          className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 hover:bg-white transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="w-6 h-6 rounded-lg bg-[#0c2340] text-amber-300 text-[11px] font-black flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <span className="font-black text-slate-900 text-sm">{st.Student_Name}</span>
                              <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 text-[10px] font-bold">
                                {getClassName(st.Class)}
                              </span>
                              <span className="font-mono text-[10px] text-slate-500">
                                ID: {st.Student_ID} {st.Roll_Number ? `• ${isEn ? 'Roll:' : 'रोल:'} ${st.Roll_Number}` : ''}
                              </span>
                              {isStudentFeeExempt(st) && (
                                <span className="px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                  {isEn ? 'Tuition Waived' : 'ट्यूशन माफ'}
                                </span>
                              )}
                            </div>

                            <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-8">
                              <span>
                                {isEn
                                  ? `Session Due (till ${formatLedgerMonth(m.currentMonth, true)}):`
                                  : `सत्र देय (${formatLedgerMonth(m.currentMonth, false)} तक):`}{' '}
                                <strong className="text-slate-900">₹{m.metrics.totalSessionFee.toLocaleString('en-IN')}</strong>
                                <span className="text-indigo-700 font-medium">
                                  {' '}({m.elapsedMonths} {isEn ? 'mo' : 'माह'} × ₹{(m.metrics.monthlyTuition || 0).toLocaleString('en-IN')}
                                  {(m.metrics.admissionFee || 0) > 0 ? ` + ${isEn ? 'Adm' : 'प्रवेश'} ₹${m.metrics.admissionFee!.toLocaleString('en-IN')}` : ''}
                                  {(m.metrics.otherBilledFees || 0) > 0 ? ` + ${isEn ? 'Other' : 'अन्य'} ₹${m.metrics.otherBilledFees!.toLocaleString('en-IN')}` : ''})
                                </span>
                              </span>
                              <span>·</span>
                              <span className="text-emerald-700 font-bold">
                                {isEn ? 'Paid:' : 'जमा:'} ₹{m.metrics.totalPaid.toLocaleString('en-IN')}
                              </span>
                              {(m.metrics.totalDiscount || 0) > 0 && (
                                <>
                                  <span>·</span>
                                  <span className="text-amber-700 font-bold">
                                    {isEn ? 'Discount:' : 'छूट:'} -₹{m.metrics.totalDiscount.toLocaleString('en-IN')}
                                  </span>
                                </>
                              )}
                              {(m.metrics.admissionDue || 0) > 0 && (
                                <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                                  {isEn ? 'Adm Due:' : 'प्रवेश बकाया:'} ₹{m.metrics.admissionDue}
                                </span>
                              )}
                              {(m.metrics.tuitionDue || 0) > 0 && (
                                <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-900 text-[10px] font-bold">
                                  {isEn ? 'Tuition Due:' : 'ट्यूशन बकाया:'} ₹{m.metrics.tuitionDue}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 pl-8 sm:pl-0">
                            <div className="text-right">
                              <span className="text-[10px] text-slate-500 block">
                                {m.advanceAmount > 0 ? (isEn ? 'Advance Credit' : 'अग्रिम जमा') : (isEn ? 'Balance Due' : 'शेष बकाया')}
                              </span>
                              <strong
                                className={`text-sm font-black tabular-nums ${
                                  m.dueAmount > 0
                                    ? 'text-rose-700'
                                    : m.advanceAmount > 0
                                    ? 'text-purple-700'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {m.advanceAmount > 0
                                  ? `-₹${m.advanceAmount.toLocaleString('en-IN')}`
                                  : `₹${m.dueAmount.toLocaleString('en-IN')}`}
                              </strong>
                            </div>

                            <button
                              type="button"
                              onClick={() => onOpenAddFeeModal(st.Student_ID)}
                              className="px-3 py-1.5 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-black text-[11px] cursor-pointer whitespace-nowrap"
                            >
                              {isEn ? '+ Collect Fee' : '+ फीस जमा करें'}
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setSelectedStudent(st as any);
                                setActiveViewMode('student');
                              }}
                              className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold text-[11px] cursor-pointer whitespace-nowrap"
                            >
                              {isEn ? 'History' : 'इतिहास'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="p-12 text-center bg-slate-50 rounded-3xl border border-dashed border-slate-300 text-slate-500 text-xs">
                  {isEn
                    ? 'Select a family from the list on the left or enter a mobile number above.'
                    : 'बाईं ओर सूची से किसी परिवार को चुनें या ऊपर मोबाइल नंबर लिखें।'}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Fee Record Modal for Manager */}
      {editingFee && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-3 sm:p-4 backdrop-blur-xs animate-fadeIn overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-xl w-full overflow-hidden shadow-2xl border border-slate-200 my-auto max-h-[92vh] flex flex-col">
            {/* Modal Header */}
            <div className="bg-[#0c2340] px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-bold text-base shadow-sm">
                  <i className="fa-solid fa-pen-to-square"></i>
                </div>
                <div>
                  <h3 className="text-base font-bold text-amber-300 leading-tight">
                    {isEn ? 'Edit Fee Receipt' : 'फीस रसीद संपादित करें'}
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    {isEn ? 'Receipt No:' : 'रसीद संख्या:'}{' '}
                    <span className="font-mono text-amber-200">#{editingFee.Receipt_Number}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingFee(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-sm cursor-pointer transition-colors"
              >
                ✕
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleSaveEditFee} className="p-5 overflow-y-auto space-y-4 flex-1">
              {editError && (
                <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-rose-900 text-xs font-semibold flex items-center gap-2">
                  <i className="fa-solid fa-circle-exclamation text-rose-600 text-sm"></i>
                  <span>{editError}</span>
                </div>
              )}

              {!isAdmissionFeeRecord(editingFee.Fee_Type) && (Number(editingFee.Amount_Paid) || 0) > 0 && (
                <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-indigo-950">
                    {isEn
                      ? '✂️ Was Admission Fee included in this lumpsum/tuition receipt?'
                      : '✂️ क्या इस लमसम/ट्यूशन रसीद में प्रवेश शुल्क भी जुड़ा हुआ था?'}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleStartSplitFee(editingFee)}
                    className="px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-black text-[11px] cursor-pointer flex items-center gap-1"
                  >
                    <i className="fa-solid fa-scissors"></i>
                    <span>{isEn ? 'Split Admission Fee' : 'प्रवेश शुल्क अलग करें'}</span>
                  </button>
                </div>
              )}

              {/* Student Info Card */}
              {(() => {
                const matched = students.find((s) => String(s.Student_ID).toLowerCase() === String(editingFee.Student_ID).toLowerCase());
                return (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2.5">
                      <div className="w-10 h-10 rounded-full bg-blue-900 text-amber-300 font-bold flex items-center justify-center text-sm">
                        {matched?.Student_Name ? matched.Student_Name.charAt(0) : 'S'}
                      </div>
                      <div>
                        <div className="font-bold text-slate-900 text-sm">{matched?.Student_Name || editingFee.Student_ID}</div>
                        <div className="text-[11px] text-slate-500">
                          ID: <span className="font-mono text-slate-700 font-bold">{editingFee.Student_ID}</span>
                          {matched?.Class && <span> • {isEn ? 'Class:' : 'कक्षा:'} {getClassName(matched.Class)}</span>}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Receipt Number & Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Receipt No' : 'रसीद संख्या'} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={editReceiptNo}
                    onChange={(e) => setEditReceiptNo(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs focus:border-blue-800 outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Payment Date' : 'भुगतान तिथि'} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:border-blue-800 outline-none"
                  />
                </div>
              </div>

              {/* Fee Type & Month */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Fee Type' : 'शुल्क प्रकार'} <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={editFeeType}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditFeeType(val);
                      if (val.toLowerCase().includes('advance') || val.includes('अग्रिम')) {
                        setEditTotalAmount('0');
                      }
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:border-blue-800 outline-none bg-white font-medium"
                  >
                    {[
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
                    ].map((ft) => (
                      <option key={ft} value={ft}>
                        {formatLedgerFeeType(ft, isEn)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Fee Month / Period' : 'माह / अवधि'} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={editMonth}
                    onChange={(e) => setEditMonth(e.target.value)}
                    placeholder={isEn ? 'e.g. September, Quarter 1' : 'उदा. सितंबर, तिमाही 1'}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:border-blue-800 outline-none bg-white font-medium"
                  />
                </div>
              </div>

              {/* Financials: Total, Paid, Balance */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Total Amount (₹)' : 'कुल देय (₹)'}{' '}
                    <span className="text-[10px] text-slate-400 font-normal">
                      {(editFeeType.toLowerCase().includes('advance') || editFeeType.includes('अग्रिम'))
                        ? (isEn ? '(₹0 for advance)' : '(अग्रिम में ₹0)')
                        : ''}
                    </span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={editTotalAmount}
                    onChange={(e) => setEditTotalAmount(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-sm font-bold text-slate-800 outline-none focus:border-blue-800 bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-emerald-800 mb-1">
                    {isEn ? 'Amount Paid (₹)' : 'जमा राशि (₹)'} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="10"
                    value={editAmountPaid}
                    onChange={(e) => setEditAmountPaid(e.target.value)}
                    required
                    className="w-full px-3 py-1.5 rounded-lg border border-emerald-300 text-sm font-bold text-emerald-900 outline-none focus:border-emerald-600 bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {editCalculatedBalance < 0
                      ? (isEn ? 'Advance Credit (₹)' : 'अग्रिम जमा (₹)')
                      : (isEn ? 'Balance Due (₹)' : 'शेष बकाया (₹)')}
                  </label>
                  <div
                    className={`w-full px-3 py-1.5 rounded-lg border text-sm font-black flex items-center justify-between ${
                      editCalculatedBalance < 0
                        ? 'bg-purple-100 border-purple-300 text-purple-950'
                        : editCalculatedBalance > 0
                        ? 'bg-rose-50 border-rose-300 text-rose-800'
                        : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    }`}
                  >
                    <span>
                      {editCalculatedBalance < 0
                        ? `-₹${Math.abs(editCalculatedBalance).toLocaleString('en-IN')}`
                        : `₹${editCalculatedBalance.toLocaleString('en-IN')}`}
                    </span>
                    <span
                      className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                        editCalculatedBalance < 0
                          ? 'bg-purple-200 text-purple-900'
                          : editCalculatedBalance === 0
                          ? 'bg-emerald-200 text-emerald-900'
                          : 'bg-rose-200 text-rose-900'
                      }`}
                    >
                      {editCalculatedBalance < 0
                        ? (isEn ? 'Advance' : 'अग्रिम')
                        : editCalculatedBalance === 0
                        ? (isEn ? 'Clear' : 'चुकता')
                        : (isEn ? 'Due' : 'बाकी')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Payment Mode & Received By */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Payment Mode' : 'भुगतान माध्यम'}
                  </label>
                  <select
                    value={editPaymentMode}
                    onChange={(e) => setEditPaymentMode(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:border-blue-800 outline-none bg-white font-medium"
                  >
                    <option value="Cash">{isEn ? 'Cash' : 'नकद'}</option>
                    <option value="UPI / Online">{isEn ? 'UPI / PhonePe / Paytm / GPay' : 'UPI / ऑनलाइन'}</option>
                    <option value="Bank Transfer">{isEn ? 'Bank Transfer / NEFT / IMPS' : 'बैंक ट्रांसफर'}</option>
                    <option value="Cheque">{isEn ? 'Cheque / Demand Draft' : 'चेक / डिमांड ड्राफ्ट'}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Received By' : 'प्राप्तकर्ता'}
                  </label>
                  <input
                    type="text"
                    value={editReceivedBy}
                    onChange={(e) => setEditReceivedBy(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:border-blue-800 outline-none bg-white"
                  />
                </div>
              </div>

              {/* Form Action Buttons */}
              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditingFee(null)}
                  disabled={editIsSubmitting}
                  className="px-4 py-2 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                >
                  {isEn ? 'Cancel' : 'रद्द करें'}
                </button>
                <button
                  type="submit"
                  disabled={editIsSubmitting}
                  className="px-5 py-2 rounded-xl bg-blue-900 hover:bg-blue-950 text-amber-300 text-xs font-bold shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {editIsSubmitting ? (
                    <>
                      <i className="fa-solid fa-circle-notch fa-spin"></i>
                      <span>{isEn ? 'Updating...' : 'अपडेट हो रहा है...'}</span>
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-floppy-disk"></i>
                      <span>{isEn ? 'Save Changes' : 'अपडेट सेव करें'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Split Lumpsum Receipt -> Separate Admission Fee Modal */}
      {splittingFee && (
        <div className="fixed inset-0 z-[60] bg-black/75 flex items-start justify-center p-3 sm:p-4 backdrop-blur-xs animate-fadeIn overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200 my-auto max-h-[92vh] flex flex-col">
            <div className="bg-indigo-950 px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-bold text-base shadow-sm">
                  <i className="fa-solid fa-scissors"></i>
                </div>
                <div>
                  <h3 className="text-base font-bold text-amber-300 leading-tight">
                    {isEn ? 'Split Admission Fee from Receipt' : 'रसीद से प्रवेश शुल्क अलग करें'}
                  </h3>
                  <p className="text-[11px] text-indigo-200">
                    {isEn ? 'Receipt' : 'रसीद'} #{splittingFee.Receipt_Number} • {isEn ? 'Total Paid' : 'कुल जमा'} ₹{(Number(splittingFee.Amount_Paid) || 0).toLocaleString('en-IN')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSplittingFee(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleConfirmSplitFee} className="p-5 overflow-y-auto space-y-4 text-slate-800 text-xs">
              {splitError && (
                <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-rose-900 font-semibold">
                  {splitError}
                </div>
              )}

              {(() => {
                const matched = students.find(
                  (s) => String(s.Student_ID).toLowerCase() === String(splittingFee.Student_ID).toLowerCase()
                );
                const headSt = matched ? getStudentHeadPaymentStatus(matched as Student, feeRecords) : null;
                const origPaid = Math.max(0, Number(splittingFee.Amount_Paid) || 0);
                const admVal = Math.max(0, parseFloat(splitAdmAmount) || 0);
                const remTuition = Math.max(0, origPaid - admVal);
                const isFullAdm = admVal >= origPaid && origPaid > 0;
                return (
                  <>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                      <div className="flex items-center justify-between">
                        <strong className="text-sm text-slate-900">
                          {matched?.Student_Name || splittingFee.Student_ID}
                        </strong>
                        <span className="font-mono text-[11px] text-slate-600">
                          {matched?.Class ? getClassName(matched.Class) : ''}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        {isEn ? 'Current receipt:' : 'वर्तमान रसीद:'}{' '}
                        <strong>{formatLedgerFeeType(splittingFee.Fee_Type, isEn)}</strong> ({formatLedgerMonth(splittingFee.Month || '—', isEn)}) • {isEn ? 'Paid:' : 'जमा:'} <strong>₹{origPaid.toLocaleString('en-IN')}</strong>
                      </div>
                      {headSt && (
                        <div className="text-[11px] font-bold text-indigo-900">
                          {isEn
                            ? `Admission status: Standard ₹${headSt.admission.standardFee.toLocaleString('en-IN')} • Due ₹${headSt.admission.remaining.toLocaleString('en-IN')}`
                            : `प्रवेश शुल्क स्थिति: मानक ₹${headSt.admission.standardFee.toLocaleString('en-IN')} • बाकी ₹${headSt.admission.remaining.toLocaleString('en-IN')}`}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        {isEn
                          ? 'How much of this receipt was Admission Fee? (₹)'
                          : 'इस रसीद में से प्रवेश शुल्क कितना था? (₹)'}{' '}
                        <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={origPaid}
                        step="1"
                        value={splitAdmAmount}
                        onChange={(e) => setSplitAdmAmount(e.target.value)}
                        required
                        className="w-full px-3 py-2 rounded-xl border border-indigo-300 text-sm font-black text-indigo-950 outline-none focus:border-indigo-700"
                      />
                    </div>

                    {!isFullAdm && (
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          {isEn
                            ? `Month label for remaining Tuition (₹${remTuition.toLocaleString('en-IN')}):`
                            : `बची हुई ट्यूशन राशि (₹${remTuition.toLocaleString('en-IN')}) के लिए माह लेबल:`}
                        </label>
                        <input
                          type="text"
                          value={splitTuitionMonth}
                          onChange={(e) => setSplitTuitionMonth(e.target.value)}
                          placeholder={isEn ? 'e.g. May, June or Multi-Month Tuition' : 'जैसे: May, June या Multi-Month Tuition'}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold outline-none focus:border-indigo-700"
                        />
                        <p className="text-[10px] text-slate-500 mt-1">
                          {isEn
                            ? 'If this student did not owe April tuition and you want to clear the April label, enter the correct month here.'
                            : 'यदि इस बच्चे की अप्रैल की फीस नहीं थी और आप अप्रैल से जुड़ा लेबल हटाना चाहते हैं, तो यहाँ सही महीना लिख दें।'}
                        </p>
                      </div>
                    )}

                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1">
                      <div className="font-black text-emerald-950">
                        {isEn ? 'Result after saving:' : 'सेव होने के बाद परिणाम:'}
                      </div>
                      {isFullAdm ? (
                        <div className="text-[11px] text-emerald-900">
                          {isEn ? (
                            <>
                              • This entire receipt (#{splittingFee.Receipt_Number}) will convert to <strong>Admission Fee (₹{admVal.toLocaleString('en-IN')})</strong> and be removed from April/Tuition automatically!
                            </>
                          ) : (
                            <>
                              • यह पूरी रसीद (#{splittingFee.Receipt_Number}) <strong>प्रवेश शुल्क (₹{admVal.toLocaleString('en-IN')})</strong> में बदल जाएगी — अप्रैल/ट्यूशन से अपने आप हट जाएगी!
                            </>
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="text-[11px] text-emerald-900">
                            {isEn ? (
                              <>1. Receipt #{splittingFee.Receipt_Number}: keeps <strong>Tuition ₹{remTuition.toLocaleString('en-IN')}</strong>.</>
                            ) : (
                              <>1. रसीद #{splittingFee.Receipt_Number}: <strong>ट्यूशन ₹{remTuition.toLocaleString('en-IN')}</strong> रह जाएगी।</>
                            )}
                          </div>
                          <div className="text-[11px] text-emerald-900">
                            {isEn ? (
                              <>2. New entry #{splittingFee.Receipt_Number}-ADM: records <strong>Admission Fee ₹{admVal.toLocaleString('en-IN')}</strong>.</>
                            ) : (
                              <>2. नई प्रविष्टि #{splittingFee.Receipt_Number}-ADM: <strong>प्रवेश शुल्क ₹{admVal.toLocaleString('en-IN')}</strong> दर्ज होगी।</>
                            )}
                          </div>
                          <div className="text-[10px] font-bold text-emerald-800 pt-0.5">
                            {isEn
                              ? `Total paid remains unchanged (₹${origPaid.toLocaleString('en-IN')}) — only the Admission and Tuition split is corrected!`
                              : `कुल जमा राशि वही (₹${origPaid.toLocaleString('en-IN')}) रहेगी — केवल प्रवेश व ट्यूशन का हिसाब सही हो जाएगा!`}
                          </div>
                        </>
                      )}
                    </div>

                    <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setSplittingFee(null)}
                        disabled={splitIsSubmitting}
                        className="px-4 py-2 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold cursor-pointer"
                      >
                        {isEn ? 'Cancel' : 'रद्द करें'}
                      </button>
                      <button
                        type="submit"
                        disabled={splitIsSubmitting}
                        className="px-5 py-2 rounded-xl bg-indigo-900 hover:bg-indigo-950 text-amber-300 font-black shadow-md flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <i className={`fa-solid ${splitIsSubmitting ? 'fa-spinner fa-spin' : 'fa-check'}`}></i>
                        <span>{splitIsSubmitting ? (isEn ? 'Updating...' : 'अपडेट हो रहा है...') : (isEn ? 'Split & Save Admission Fee' : 'प्रवेश शुल्क अलग कर सेव करें')}</span>
                      </button>
                    </div>
                  </>
                );
              })()}
            </form>
          </div>
        </div>
      )}

      {/* Delete Fee Confirmation Modal for Manager */}
      {deletingFee && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-3 sm:p-4 backdrop-blur-xs animate-fadeIn overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-md w-full overflow-hidden shadow-2xl border border-slate-200 my-auto max-h-[92vh] flex flex-col">
            {/* Modal Header */}
            <div className="bg-rose-700 px-5 py-4 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white/20 text-white flex items-center justify-center font-bold text-base">
                  <i className="fa-solid fa-triangle-exclamation"></i>
                </div>
                <div>
                  <h3 className="text-base font-bold leading-tight">
                    {isEn ? 'Permanently Delete Fee Receipt' : 'फीस रसीद स्थायी रूप से हटाएं'}
                  </h3>
                  <p className="text-[11px] text-rose-100">
                    {isEn ? 'Delete Fee Receipt Confirmation' : 'रसीद हटाने की पुष्टि'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeletingFee(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4">
              <p className="text-xs text-slate-700 leading-relaxed">
                {isEn
                  ? "Are you sure you want to permanently delete this fee receipt? It will be removed from the ledger, reports, and the student's fee balance."
                  : 'क्या आप वाकई इस फीस रसीद को स्थायी रूप से हटाना चाहते हैं? यह प्रविष्टि लेजर, रिपोर्ट और छात्र के फीस बैलेंस से हटा दी जाएगी।'}
              </p>

              <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl space-y-2 text-xs">
                {(() => {
                  const matched = students.find((s) => String(s.Student_ID).toLowerCase() === String(deletingFee.Student_ID).toLowerCase());
                  return (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 font-medium">{isEn ? 'Student Name:' : 'छात्र का नाम:'}</span>
                        <span className="font-bold text-slate-900">{matched?.Student_Name || deletingFee.Student_ID}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 font-medium">{isEn ? 'Student ID:' : 'छात्र ID:'}</span>
                        <span className="font-mono font-bold text-slate-700">{deletingFee.Student_ID}</span>
                      </div>
                    </>
                  );
                })()}
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">{isEn ? 'Receipt No:' : 'रसीद संख्या:'}</span>
                  <span className="font-mono font-bold text-rose-800">#{deletingFee.Receipt_Number}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">{isEn ? 'Amount Paid:' : 'जमा राशि:'}</span>
                  <span className="font-bold text-emerald-800 text-sm">₹{Number(deletingFee.Amount_Paid || 0).toLocaleString('en-IN')}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">{isEn ? 'Month / Fee Type:' : 'माह / शुल्क प्रकार:'}</span>
                  <span className="font-medium text-slate-800">{formatLedgerMonth(deletingFee.Month || '—', isEn)} • {formatLedgerFeeType(deletingFee.Fee_Type || 'Monthly Tuition Fee (मासिक शिक्षण शुल्क)', isEn)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">{isEn ? 'Payment Date:' : 'भुगतान तिथि:'}</span>
                  <span className="font-medium text-slate-700">{formatDate(deletingFee.Date)}</span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setDeletingFee(null)}
                  disabled={deleteIsSubmitting}
                  className="px-4 py-2 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                >
                  {isEn ? 'Cancel' : 'रद्द करें'}
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={deleteIsSubmitting}
                  className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {deleteIsSubmitting ? (
                    <>
                      <i className="fa-solid fa-circle-notch fa-spin"></i>
                      <span>{isEn ? 'Deleting...' : 'हटाया जा रहा है...'}</span>
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-trash-can"></i>
                      <span>{isEn ? 'Yes, Delete Permanently' : 'हाँ, स्थायी रूप से हटाएं'}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Safe Receipt Reversal Modal (Audit-Logged) */}
      {reversingFee && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs animate-fadeIn overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-orange-200 overflow-hidden my-auto max-h-[92vh] flex flex-col">
            <div className="bg-gradient-to-r from-orange-700 to-rose-700 px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-white/15 flex items-center justify-center text-white text-base">
                  <i className="fa-solid fa-rotate-left"></i>
                </div>
                <div>
                  <h3 className="text-base font-bold">{isEn ? 'Safe Reverse Receipt' : 'रसीद सुरक्षित रिवर्स करें'}</h3>
                  <p className="text-[11px] text-orange-100">
                    {isEn ? 'Audit log stays intact and dues reconcile automatically' : 'ऑडिट लॉग सुरक्षित रहेगा व बकाया सही रीकन्साइल होगा'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReversingFee(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-sm cursor-pointer transition-colors"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleConfirmReverseFee} className="p-5 overflow-y-auto space-y-4">
              {reverseError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-semibold flex items-center gap-2">
                  <i className="fa-solid fa-triangle-exclamation"></i>
                  <span>{reverseError}</span>
                </div>
              )}

              <div className="bg-orange-50 border border-orange-200 rounded-xl p-3 text-xs text-orange-950 leading-relaxed">
                {isEn ? (
                  <>
                    This receipt will not be permanently deleted; it will be marked <strong>REVERSED</strong> so the full audit history is preserved and total collections and student dues adjust automatically.
                  </>
                ) : (
                  <>
                    यह रसीद स्थायी रूप से डिलीट नहीं होगी बल्कि <strong>REVERSED</strong> के रूप में चिह्नित होगी ताकि पूरा ऑडिट इतिहास बना रहे और कुल वसूली व छात्र का बकाया अपने आप समायोजित हो जाए।
                  </>
                )}
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">{isEn ? 'Receipt No:' : 'रसीद संख्या:'}</span>
                  <span className="font-mono font-bold text-orange-900">#{reversingFee.Receipt_Number}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">{isEn ? 'Student ID:' : 'छात्र ID:'}</span>
                  <span className="font-mono font-bold text-slate-800">{reversingFee.Student_ID}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">{isEn ? 'Amount Paid:' : 'जमा राशि:'}</span>
                  <span className="font-bold text-emerald-800">₹{Number(reversingFee.Amount_Paid || 0).toLocaleString('en-IN')}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">{isEn ? 'Mode / Date:' : 'माध्यम / तिथि:'}</span>
                  <span className="font-medium text-slate-700">{reversingFee.Payment_Mode || 'Cash'} • {formatDate(reversingFee.Date)}</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  {isEn ? 'Reason for reversal (Required for audit) *' : 'रद्द / रिवर्स करने का कारण (ऑडिट हेतु अनिवार्य) *'}
                </label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {(isEn
                    ? [
                        'Entered in wrong student account',
                        'Duplicate receipt',
                        'Incorrect amount entered',
                        'Cheque / UPI payment failed',
                      ]
                    : [
                        'गलत छात्र के खाते में दर्ज',
                        'डुप्लीकेट रसीद',
                        'गलत राशि दर्ज हो गई',
                        'चेक / UPI भुगतान विफल',
                      ]
                  ).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setReverseReason(preset)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer transition-colors ${
                        reverseReason === preset
                          ? 'bg-orange-600 text-white border-orange-700'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={3}
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder={isEn ? 'e.g. Entered in wrong account / Duplicate receipt / Cheque bounced...' : 'जैसे: गलत छात्र के खाते में चढ़ गई / डुप्लीकेट रसीद / चेक बाउंस...'}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-orange-600"
                  required
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setReversingFee(null)}
                  disabled={reverseIsSubmitting}
                  className="px-4 py-2 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                >
                  {isEn ? 'Cancel' : 'रद्द करें'}
                </button>
                <button
                  type="submit"
                  disabled={reverseIsSubmitting}
                  className="px-5 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {reverseIsSubmitting ? (
                    <>
                      <i className="fa-solid fa-circle-notch fa-spin"></i>
                      <span>{isEn ? 'Reversing...' : 'रिवर्स हो रहा है...'}</span>
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-rotate-left"></i>
                      <span>{isEn ? 'Yes, Reverse Receipt' : 'हाँ, रसीद रिवर्स करें'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Official Printable Fee Receipt Modal for Manager */}
      <OfficialFeeReceiptModal
        isOpen={Boolean(printingReceiptRecord)}
        onClose={() => setPrintingReceiptRecord(null)}
        student={printingReceiptRecord?.student}
        feeRecord={printingReceiptRecord?.fee}
        schoolName={getSchoolConfig().schoolName}
        managerName={managerName}
      />

      {/* Google Apps Script Monthly Dues Trigger Code Modal */}
      {showAppsScriptModal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-xs animate-fadeIn overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col">
            <div className="bg-gradient-to-r from-[#0c2340] to-indigo-950 px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center font-black text-base shadow-sm">
                  <i className="fa-solid fa-clock"></i>
                </div>
                <div>
                  <h3 className="text-base font-bold text-amber-300">
                    {isEn ? 'Monthly Fee Auto-Generation (Google Apps Script Trigger)' : 'मासिक फीस ऑटो-जेनरेशन (Google Apps Script ट्रिगर)'}
                  </h3>
                  <p className="text-[11px] text-blue-200">
                    {isEn
                      ? 'Code to automatically add monthly tuition dues for active students on the 1st of every month'
                      : 'हर महीने की 1 तारीख को सक्रिय छात्रों के खाते में मासिक फीस स्वतः जोड़ने हेतु कोड'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAppsScriptModal(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-sm cursor-pointer transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs text-slate-800">
              {/* Highlight cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200">
                  <div className="font-bold text-amber-950 flex items-center gap-1.5 mb-1">
                    <i className="fa-solid fa-bolt text-amber-600"></i>
                    <span>generateMonthlyDues()</span>
                  </div>
                  <p className="text-[11px] text-amber-900 leading-relaxed">
                    {isEn
                      ? "Runs automatically via a time-driven trigger on the 1st of every month and prepares monthly dues for all non-waived students from the 'Students' sheet."
                      : "यह फ़ंक्शन हर महीने की 1 तारीख को टाइम-ड्रिवन ट्रिगर से अपने आप चलता है और 'Students' शीट से सभी नॉन-फ्री छात्रों का मासिक बिल तैयार करता है।"}
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200">
                  <div className="font-bold text-emerald-950 flex items-center gap-1.5 mb-1">
                    <i className="fa-solid fa-graduation-cap text-emerald-600"></i>
                    <span>{isEn ? 'Tuition Fee Waiver Protection' : 'ट्यूशन फीस माफी छात्र सुरक्षा'}</span>
                  </div>
                  <p className="text-[11px] text-emerald-900 leading-relaxed">
                    {isEn ? (
                      <>
                        For students tagged in &apos;Fee_Waivers&apos; or &apos;RTE&apos;, <strong>only monthly tuition fee stays ₹0</strong> and is excluded from pending dues. Admission, exam, books, transport, and other fees still apply in full.
                      </>
                    ) : (
                      <>
                        जिन छात्रों पर &apos;Fee_Waivers&apos; टैब या &apos;RTE&apos; टैग है, उनकी <strong>केवल मासिक ट्यूशन फीस ₹0</strong> रहती है और बकाया शुल्क में नहीं जुड़ती। एडमिशन, एग्जाम, बुक्स, ऑटो आदि अन्य सभी फीस पूरी ली जाती हैं।
                      </>
                    )}
                  </p>
                </div>
              </div>

              {/* Instructions */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                  <i className="fa-solid fa-list-ol text-blue-900"></i>
                  <span>{isEn ? '3 simple steps to set up in Google Sheets:' : 'गूगल शीट में सेटअप करने के 3 आसान कदम:'}</span>
                </div>
                <ol className="list-decimal list-inside space-y-1.5 text-[11px] text-slate-700 pl-1">
                  {isEn ? (
                    <>
                      <li>Open your Google Sheet and click <strong>Extensions &gt; Apps Script</strong> from the top menu.</li>
                      <li>Click the blue <strong>&quot;Copy Full Apps Script Code&quot;</strong> button below and paste it into the Apps Script editor.</li>
                      <li>Select the <code>installMonthlyFeeTrigger</code> function in the editor and click <strong>Run</strong> (activates the 1 AM auto-trigger on the 1st of every month).</li>
                    </>
                  ) : (
                    <>
                      <li>अपनी Google Sheet खोलें और ऊपर मेन्यू में <strong>Extensions &gt; Apps Script</strong> पर क्लिक करें।</li>
                      <li>नीचे दिए गए नीले बटन <strong>&quot;पूरा Apps Script कोड कॉपी करें&quot;</strong> पर क्लिक करें और Apps Script एडिटर में पेस्ट कर दें।</li>
                      <li>एडिटर में <code>installMonthlyFeeTrigger</code> फंक्शन चुनकर <strong>Run</strong> दबाएँ (यह हर 1 तारीख को रात 1 बजे का ऑटो ट्रिगर सक्रिय कर देगा)।</li>
                    </>
                  )}
                </ol>
              </div>

              {/* Code Preview Box */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-bold text-slate-700 flex items-center gap-1.5">
                    <i className="fa-solid fa-file-code text-indigo-700"></i>
                    <span>{isEn ? 'Code.gs (Apps Script Code)' : 'Code.gs (Apps Script कोड)'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(APPS_SCRIPT_FEE_CODE);
                        setAppsScriptCopied(true);
                        setTimeout(() => setAppsScriptCopied(false), 3000);
                      } catch {
                        const ta = document.createElement('textarea');
                        ta.value = APPS_SCRIPT_FEE_CODE;
                        document.body.appendChild(ta);
                        ta.select();
                        document.execCommand('copy');
                        document.body.removeChild(ta);
                        setAppsScriptCopied(true);
                        setTimeout(() => setAppsScriptCopied(false), 3000);
                      }
                    }}
                    className="px-3 py-1 bg-blue-900 hover:bg-blue-800 text-amber-300 font-bold text-xs rounded-lg flex items-center gap-1.5 shadow-2xs cursor-pointer"
                  >
                    <i className={`fa-solid ${appsScriptCopied ? 'fa-check text-emerald-300' : 'fa-copy'}`}></i>
                    <span>
                      {appsScriptCopied
                        ? (isEn ? 'Code Copied! ✓' : 'कोड कॉपी हो गया! ✓')
                        : (isEn ? 'Copy Full Apps Script Code' : 'पूरा Apps Script कोड कॉपी करें')}
                    </span>
                  </button>
                </div>
                <pre className="p-3.5 bg-slate-950 text-emerald-400 font-mono text-[10px] rounded-2xl max-h-56 overflow-y-auto leading-relaxed border border-slate-800">
                  {APPS_SCRIPT_FEE_CODE}
                </pre>
              </div>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setShowAppsScriptModal(false)}
                className="px-5 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs cursor-pointer"
              >
                {isEn ? 'Close' : 'बंद करें'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fee Master Setup Modal (Option B: Auto-creates Fee_Master in Google Sheets) */}
      <FeeMasterModal
        isOpen={isFeeMasterModalOpen}
        onClose={() => setIsFeeMasterModalOpen(false)}
        onFeeMasterUpdated={() => {
          if (onRefreshFees) onRefreshFees();
        }}
      />

      {/* FEATURE 6: SCHOOL UPI SETTINGS MODAL */}
      {showUpiSettingsModal && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/75 backdrop-blur-xs flex items-start justify-center p-3 sm:p-5 animate-fadeIn"
          onClick={() => setShowUpiSettingsModal(false)}
        >
          <div
            className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-gradient-to-r from-[#0c2340] to-[#10316b] px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-black">
                  <i className="fa-solid fa-qrcode"></i>
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    {isEn ? 'School UPI QR Payment Settings' : 'स्कूल UPI QR पेमेंट सेटिंग्स'}
                  </h3>
                  <p className="text-[11px] text-amber-200">
                    {isEn ? 'Enable live fee payment QR code in the Parent Portal' : 'पैरेंट पोर्टल में लाइव शुल्क भुगतान QR कोड सक्रिय करें'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowUpiSettingsModal(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setSavingUpiSettings(true);
                try {
                  const res = await saveUpiSettingsToServer(upiSettingsForm);
                  setUpiSettings(res.settings);
                  setShowUpiSettingsModal(false);
                  setUpiActionBanner(
                    res.sheetSynced
                      ? isEn
                        ? `✅ School UPI settings (${res.settings.upiId}) saved to server and Google Sheet ('UPI_Settings')!`
                        : `✅ स्कूल UPI सेटिंग्स (${res.settings.upiId}) सर्वर व Google Sheet ('UPI_Settings') में सेव हो गईं!`
                      : isEn
                        ? `✅ UPI settings saved on app server. (Sheet backup: ${res.sheetError || 'Deploy updated Apps Script'})`
                        : `✅ UPI सेटिंग्स ऐप सर्वर पर सेव हो गईं। (शीट बैकअप: ${res.sheetError || 'नया Apps Script डिप्लॉय करें'})`
                  );
                } finally {
                  setSavingUpiSettings(false);
                }
              }}
              className="p-5 overflow-y-auto flex-1 space-y-4 text-xs text-slate-800"
            >
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isEn ? 'School UPI ID (VPA)' : 'स्कूल UPI ID (VPA)'} <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={upiSettingsForm.upiId}
                  onChange={(e) => setUpiSettingsForm({ ...upiSettingsForm, upiId: e.target.value })}
                  placeholder={isEn ? 'e.g. evspublicschool@sbi or 9876543210@ybl' : 'उदा. evspublicschool@sbi या 9876543210@ybl'}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-sm outline-none focus:border-blue-900"
                />
                <span className="text-[11px] text-slate-500 block mt-0.5">
                  {isEn
                    ? 'Once set, parents will see a dynamic QR code and UPI Pay button pre-filled with their dues.'
                    : 'इसे भरते ही अभिभावकों को उनकी बकाया राशि के साथ डायनामिक QR कोड व UPI Pay बटन दिखने लगेगा।'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Account / Payee Name' : 'खाता / स्कूल नाम'}
                  </label>
                  <input
                    type="text"
                    value={upiSettingsForm.payeeName}
                    onChange={(e) => setUpiSettingsForm({ ...upiSettingsForm, payeeName: e.target.value })}
                    placeholder={getSchoolConfig().schoolDisplayName}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold outline-none focus:border-blue-900"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Bank Name (Optional)' : 'बैंक का नाम (वैकल्पिक)'}
                  </label>
                  <input
                    type="text"
                    value={upiSettingsForm.bankName || ''}
                    onChange={(e) => setUpiSettingsForm({ ...upiSettingsForm, bankName: e.target.value })}
                    placeholder={isEn ? 'e.g. State Bank of India' : 'उदा. भारतीय स्टेट बैंक'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 outline-none focus:border-blue-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isEn ? 'Instructions for Parents' : 'अभिभावकों के लिए निर्देश'}
                </label>
                <textarea
                  rows={2}
                  value={upiSettingsForm.instructions || ''}
                  onChange={(e) => setUpiSettingsForm({ ...upiSettingsForm, instructions: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 outline-none focus:border-blue-900"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isEn ? 'Upload Static Bank QR Image (Optional)' : 'वैकल्पिक बैंक QR फोटो अपलोड करें'}
                </label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const compressed = await compressReceiptImageFile(file);
                      setUpiSettingsForm({ ...upiSettingsForm, staticQrImage: compressed });
                    } catch {}
                  }}
                  className="w-full text-[11px] file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-blue-50 file:text-blue-900 cursor-pointer"
                />
                {upiSettingsForm.staticQrImage && (
                  <div className="mt-2 flex items-center gap-3">
                    <img
                      src={upiSettingsForm.staticQrImage}
                      alt="Static QR"
                      className="w-16 h-16 rounded-xl border border-slate-200 object-contain"
                    />
                    <button
                      type="button"
                      onClick={() => setUpiSettingsForm({ ...upiSettingsForm, staticQrImage: '' })}
                      className="text-rose-600 font-bold text-xs hover:underline cursor-pointer"
                    >
                      {isEn ? 'Remove Image' : 'फोटो हटाएं'}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowUpiSettingsModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold cursor-pointer"
                >
                  {isEn ? 'Cancel' : 'रद्द करें'}
                </button>
                <button
                  type="submit"
                  disabled={savingUpiSettings}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black cursor-pointer disabled:opacity-50"
                >
                  {savingUpiSettings
                    ? (isEn ? 'Saving...' : 'सेव हो रहा है...')
                    : (isEn ? '✓ Save UPI Settings' : '✓ UPI सेटिंग्स सेव करें')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SCREENSHOT LIGHTBOX FOR VERIFICATION QUEUE */}
      {upiScreenshotPreview && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/80 flex items-start justify-center p-4"
          onClick={() => setUpiScreenshotPreview(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-lg w-full my-auto max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#0c2340] text-white flex items-center justify-between shrink-0">
              <span className="font-bold text-xs">{isEn ? 'Parent Payment Proof Screenshot' : 'भुगतान स्क्रीनशॉट'}</span>
              <button
                type="button"
                onClick={() => setUpiScreenshotPreview(null)}
                className="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1 flex items-center justify-center bg-slate-50">
              <img src={upiScreenshotPreview} alt="Parent UPI proof" className="max-h-[72vh] rounded-xl object-contain" />
            </div>
          </div>
        </div>
      )}

      {/* COMBINED MULTI-CHILD FAMILY FEE COLLECTION & PRINTABLE RECEIPT MODAL */}
      <FamilyFeeCollectionModal
        isOpen={familyModalOpen}
        onClose={() => {
          setFamilyModalOpen(false);
          setFamilyModalTarget(null);
        }}
        students={students as Student[]}
        feeRecords={feeRecords}
        initialFamily={familyModalTarget}
        managerName={managerName}
        getClassName={getClassName}
        onAddFeeRecord={async (rec, sendWa) => {
          if (onApproveUpiPayment) {
            await onApproveUpiPayment(rec, sendWa);
          }
        }}
      />
    </div>
  );
};
