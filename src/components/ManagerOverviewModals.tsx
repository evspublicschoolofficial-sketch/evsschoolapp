import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { EVS_CLOSE_OVERLAY_EVENT } from '../utils/backNavigation';
import { Student, FeeCollectionRecord, StudentBehaviorRecord, FeePromiseRecord } from '../types';
import { StudentAvatar } from './StudentAvatar';
import { getSchoolConfig, isCleanTemplateMode } from '../config/schoolConfig';
import {
  computeStudentFeeMetrics,
  computeSchoolFeeTotals,
  computeWaivedStudentsSummary,
  computeCurrentMonthFeeTriggerSummary,
  CurrentMonthFeeTriggerStudentItem,
} from '../utils/feeCalculation';
import { FREE_STUDENTS_UPDATED_EVENT, FEE_MASTER_UPDATED_EVENT, tagStudentWaiver } from '../utils/feeMaster';
import {
  openWhatsappAlert,
  buildAbsentAlertMessage,
  buildFeeDueReminderMessage,
  buildFeePromiseReminderMessage,
  buildWhatsappUrl,
  logWhatsappAlertBackup,
  normalizeWhatsappDigits,
  loadLocalWhatsappLogs,
  fetchWhatsappLogsFromServer,
  WHATSAPP_LOGS_UPDATED_EVENT,
  WhatsappAlertLog,
} from '../utils/whatsappReminders';
import { formatPromiseDateDisplay, getEffectivePromiseState, saveFeePromiseToServer } from '../utils/feePromiseHelper';
import { getLocalDateYMD } from '../utils/localTime';
import {
  loadLocalSeatingWorkflow,
  loadLocalSeatingHistory,
  normalizeExamDateKey,
  fetchExamSeatingPlanSnapshot,
  fetchExamSeatingHistory,
  generateCustomSeatingPlan,
  ExamSeatingSnapshot,
  ExamSeatingHistoryEntry,
} from '../utils/seatingPlanHelper';
import {
  loadLocalHallPassConfig,
  fetchHallPassConfigFromServer,
  hasDatesheetExamOnDate,
  getStudentExamPaperForAndAfterDate,
} from '../utils/hallPassHelper';
import { useLanguage } from '../contexts/LanguageContext';

interface ManagerOverviewModalsProps {
  students: Student[];
  feeRecords: FeeCollectionRecord[];
  feeBalances: Record<string, number>;
  behaviorList: StudentBehaviorRecord[];
  classMap: Record<string, string>;
  getClassName: (classId: string) => string;
  getStudentPhoto: (student: Student) => string;
  loadingStudents?: boolean;
  loadingFees?: boolean;
  loadingBehavior?: boolean;
  onSelectStudent?: (student: Student) => void;
  onOpenAddStudent?: () => void;
  onSyncStudent?: (student: Student) => Promise<{ success: boolean; error?: string }>;
  onSyncAllPending?: () => Promise<void>;
  onOpenSyncSettings?: () => void;
  onDeleteStudent?: (studentId: string, studentName: string) => Promise<boolean>;
  onRequestDeleteStudent?: (student: Student) => void;
  onOpenAttendanceCalendar?: (student?: Student) => void;
  onSaveBatchAttendance?: (records: Partial<StudentBehaviorRecord>[]) => Promise<void> | void;
  feePromises?: FeePromiseRecord[];
  onFeePromisesUpdated?: (next: FeePromiseRecord[]) => void;
  managerName?: string;
  feesLocked?: boolean;
  onLockedFeesClick?: () => void;
}

export type ManagerModalType = 'totalStudents' | 'feesOverview' | 'attendanceOverview' | 'absentToday' | 'faultyBehavior' | null;

export const getStudentPhone = (student?: any): string => {
  if (!student) return '';
  const raw =
    student.Parent_Mobile ||
    student['Parent_Mobile'] ||
    student['Parent Mobile'] ||
    student.Mobile_number ||
    student.Mobile ||
    student.phone ||
    '';
  return String(raw).trim();
};

export const formatIndianCurrency = (num: number): string => {
  return Number(num || 0).toLocaleString('en-IN');
};

const isRecordPresentRobust = (rec: any): boolean => {
  if (!rec) return true;
  const val =
    rec.Is_Present !== undefined
      ? rec.Is_Present
      : rec.is_present !== undefined
      ? rec.is_present
      : rec.attendance;
  if (val === false || val === 0) return false;
  if (val === true || val === 1) return true;
  const s = String(val ?? '').trim().toLowerCase();
  if (s === 'absent' || s === 'no' || s === 'false' || s === '0' || s === 'a' || s === 'anupasthit') return false;
  if (s === 'present' || s === 'yes' || s === 'true' || s === '1' || s === 'p' || s === 'upasthit') return true;
  return true;
};

export const ManagerOverviewModals: React.FC<ManagerOverviewModalsProps> = ({
  students,
  feeRecords,
  feeBalances,
  behaviorList,
  classMap,
  getClassName,
  getStudentPhoto,
  loadingStudents = false,
  loadingFees = false,
  loadingBehavior = false,
  onSelectStudent,
  onOpenAddStudent,
  onSyncStudent,
  onSyncAllPending,
  onOpenSyncSettings,
  onDeleteStudent,
  onRequestDeleteStudent,
  onOpenAttendanceCalendar,
  onSaveBatchAttendance,
  feePromises = [],
  onFeePromisesUpdated,
  managerName = 'School Manager',
  feesLocked = false,
  onLockedFeesClick,
}) => {
  const { isEn } = useLanguage();
  const [inlinePromiseStudentId, setInlinePromiseStudentId] = useState<string | null>(null);
  const [inlinePromiseDate, setInlinePromiseDate] = useState<string>(() => getLocalDateYMD());
  const [inlinePromiseAmount, setInlinePromiseAmount] = useState<string>('500');
  const [inlinePromiseNotes, setInlinePromiseNotes] = useState<string>('');
  const [savingInlinePromise, setSavingInlinePromise] = useState<boolean>(false);

  const activePromiseByStudentId = useMemo(() => {
    const map = new Map<string, FeePromiseRecord>();
    feePromises.forEach((p) => {
      if (p.status === 'Pending' || p.status === 'Overdue') {
        const key = String(p.studentId || '').trim().toLowerCase();
        if (key && !map.has(key)) {
          map.set(key, p);
        }
      }
    });
    return map;
  }, [feePromises]);
  const [activeModal, setActiveModal] = useState<ManagerModalType>(null);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [feeTab, setFeeTab] = useState<
    'collected' | 'pending' | 'neverPaid' | 'waived' | 'monthTriggered' | 'monthCollected' | 'monthPending'
  >('collected');
  const [attendanceDateTab, setAttendanceDateTab] = useState<'today' | 'recent'>('today');
  const [syncingStudentId, setSyncingStudentId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState<boolean>(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [sentAlertIds, setSentAlertIds] = useState<Record<string, boolean>>({});
  const [absentSentRecords, setAbsentSentRecords] = useState<
    Record<string, { time: string; sentBy?: string; source?: 'whatsapp' | 'manual'; unmarked?: boolean }>
  >(() => {
    try {
      const raw = localStorage.getItem('evs_sent_absent_wa_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return {};
  });
  const [absentSentFilter, setAbsentSentFilter] = useState<'all' | 'pending' | 'sent' | 'streak'>('all');
  const [waiverVersion, setWaiverVersion] = useState<number>(0);
  const [batchSenderOpen, setBatchSenderOpen] = useState<boolean>(false);
  const [batchIndex, setBatchIndex] = useState<number>(0);
  const [batchCopiedNotice, setBatchCopiedNotice] = useState<boolean>(false);
  const [absentAlertDayType, setAbsentAlertDayType] = useState<'normal' | 'exam'>('normal');
  const [absentExamLabel, setAbsentExamLabel] = useState<string>('');
  const [activeHallPassConfig, setActiveHallPassConfig] = useState(() => loadLocalHallPassConfig());
  const [absentSubTab, setAbsentSubTab] = useState<'send' | 'logs'>('send');
  const [whatsappLogs, setWhatsappLogs] = useState<WhatsappAlertLog[]>(() => loadLocalWhatsappLogs());
  const [loadingWaLogs, setLoadingWaLogs] = useState<boolean>(false);
  const [waLogTypeFilter, setWaLogTypeFilter] = useState<'ALL' | 'Absent Alert' | 'Fee Due Reminder' | 'Staff Salary Slip'>('ALL');
  const [waLogDateFilter, setWaLogDateFilter] = useState<string>('');
  const [attendanceOverviewTab, setAttendanceOverviewTab] = useState<'classes' | 'pending'>('classes');
  const [seatingSnapshotData, setSeatingSnapshotData] = useState<ExamSeatingSnapshot | null>(null);
  const [seatingHistoryList, setSeatingHistoryList] = useState<ExamSeatingHistoryEntry[]>(() => loadLocalSeatingHistory());
  const [loadingSeatingLookup, setLoadingSeatingLookup] = useState<boolean>(false);
  const [pendingRoomFilter, setPendingRoomFilter] = useState<string>('ALL');
  const [selectedPendingIds, setSelectedPendingIds] = useState<Record<string, boolean>>({});
  const [confirmPendingAction, setConfirmPendingAction] = useState<{ mode: 'selected' | 'all_filtered'; count: number } | null>(null);
  const [savingPendingBatch, setSavingPendingBatch] = useState<boolean>(false);
  const [pendingActionNotice, setPendingActionNotice] = useState<string | null>(null);

  // Card 5 (Faulty Behaviour) smart filters & Resolve persistence
  const [faultyDateWindow, setFaultyDateWindow] = useState<'today' | '7d' | '30d' | 'all'>('7d');
  const [faultyCategoryFilter, setFaultyCategoryFilter] = useState<'all' | 'discipline' | 'hygiene' | 'homework'>('all');
  const [faultyShowResolved, setFaultyShowResolved] = useState<boolean>(false);
  const [faultyNotice, setFaultyNotice] = useState<string | null>(null);
  const [resolvedBehaviorMap, setResolvedBehaviorMap] = useState<Record<string, { resolvedAt: string; resolvedBy: string }>>(() => {
    try {
      const raw = localStorage.getItem('evs_resolved_behavior_ids_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return {};
  });

  useEffect(() => {
    const refresh = () => setWaiverVersion((v) => v + 1);
    const refreshWaLogs = () => setWhatsappLogs(loadLocalWhatsappLogs());
    window.addEventListener(FREE_STUDENTS_UPDATED_EVENT, refresh);
    window.addEventListener(FEE_MASTER_UPDATED_EVENT, refresh);
    window.addEventListener(WHATSAPP_LOGS_UPDATED_EVENT, refreshWaLogs);
    return () => {
      window.removeEventListener(FREE_STUDENTS_UPDATED_EVENT, refresh);
      window.removeEventListener(FEE_MASTER_UPDATED_EVENT, refresh);
      window.removeEventListener(WHATSAPP_LOGS_UPDATED_EVENT, refreshWaLogs);
    };
  }, []);

  // Handle ESC key & mobile Back button to dismiss modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeModal) {
        setActiveModal(null);
      }
    };
    const handleBackOverlay = (e: Event) => {
      if (!e.defaultPrevented && activeModal) {
        e.preventDefault();
        setActiveModal(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener(EVS_CLOSE_OVERLAY_EVENT, handleBackOverlay);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener(EVS_CLOSE_OVERLAY_EVENT, handleBackOverlay);
    };
  }, [activeModal]);

  // Class options for filtering
  const classOptions = useMemo(() => {
    const set = new Set<string>();
    Object.keys(classMap).forEach((c) => set.add(c));
    students.forEach((s) => s.Class && set.add(String(s.Class).trim()));
    return Array.from(set).filter(Boolean).sort((a, b) => {
      const numA = parseInt(String(a).replace(/\D/g, ''), 10);
      const numB = parseInt(String(b).replace(/\D/g, ''), 10);
      if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
      return String(a).localeCompare(String(b), undefined, { numeric: true });
    });
  }, [students, classMap]);

  // Student quick lookup map (exact lowercase + unique compact alphanumeric fallback)
  const { studentMap, compactStudentMap } = useMemo(() => {
    const map = new Map<string, Student>();
    const compact = new Map<string, Student | null>();
    students.forEach((s) => {
      if (s.Student_ID) {
        const clean = String(s.Student_ID).toLowerCase().trim();
        map.set(clean, s);
        const stripped = clean.replace(/[^a-z0-9]/g, '');
        if (stripped) {
          compact.set(stripped, compact.has(stripped) && compact.get(stripped) !== s ? null : s);
        }
      }
    });
    return { studentMap: map, compactStudentMap: compact };
  }, [students]);

  // Helper to find student by ID
  const findStudent = (id?: string | null): Student | undefined => {
    if (!id) return undefined;
    const clean = String(id).toLowerCase().trim();
    const exact = studentMap.get(clean);
    if (exact) return exact;
    const stripped = clean.replace(/[^a-z0-9]/g, '');
    const fuzzy = stripped ? compactStudentMap.get(stripped) : undefined;
    return fuzzy || undefined;
  };

  // Format ISO UTC timestamps (e.g. 2026-10-25T18:30:00.000Z) & sheet dates into readable Indian format
  const formatReceiptDate = (raw?: string | null): string => {
    const str = String(raw || '').trim();
    if (!str) return 'N/A';
    const monthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthsHi = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
    const pickMonth = (mIdx: number) => (isEn ? monthsEn[mIdx] : monthsHi[mIdx]);

    if (/^\d{4}-\d{2}-\d{2}T/.test(str)) {
      const parsed = new Date(str);
      if (!isNaN(parsed.getTime())) {
        try {
          const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).formatToParts(parsed);
          const d = Number(parts.find((p) => p.type === 'day')?.value || 0);
          const m = Number(parts.find((p) => p.type === 'month')?.value || 0);
          const y = parts.find((p) => p.type === 'year')?.value || '';
          if (d >= 1 && m >= 1 && m <= 12 && y) {
            return `${d} ${pickMonth(m - 1)} ${y}`;
          }
        } catch {
          return `${parsed.getDate()} ${pickMonth(parsed.getMonth())} ${parsed.getFullYear()}`;
        }
      }
    }

    const ymd = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (ymd) {
      const m = Number(ymd[2]);
      if (m >= 1 && m <= 12) return `${Number(ymd[3])} ${pickMonth(m - 1)} ${ymd[1]}`;
    }

    const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmy) {
      const m = Number(dmy[2]);
      if (m >= 1 && m <= 12) return `${Number(dmy[1])} ${pickMonth(m - 1)} ${dmy[3]}`;
    }

    return str;
  };

  // Current Date info
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayDmy = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`;
  const todayYmd = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const currentMonthNum = pad(now.getMonth() + 1);
  const currentMonthLong = now.toLocaleString('en-US', { month: 'long' }).toLowerCase();
  const currentMonthShort = now.toLocaleString('en-US', { month: 'short' }).toLowerCase();

  // Reset search and filters whenever modal opens/changes (and auto-detect Exam Day + Datesheet)
  useEffect(() => {
    setSearchTerm('');
    setClassFilter('all');
    setBatchSenderOpen(false);
    setBatchIndex(0);
    setBatchCopiedNotice(false);
    if (activeModal === 'faultyBehavior') {
      setFaultyShowResolved(false);
      setFaultyNotice(null);
    }
    if (activeModal === 'attendanceOverview') {
      setAttendanceOverviewTab('classes');
      setPendingRoomFilter('ALL');
      setSelectedPendingIds({});
      setConfirmPendingAction(null);
      setPendingActionNotice(null);
      setLoadingSeatingLookup(true);
      setSeatingHistoryList(loadLocalSeatingHistory());
      Promise.all([
        fetchExamSeatingPlanSnapshot(false).catch(() => null),
        fetchExamSeatingHistory(false).catch(() => null),
      ])
        .then(([snap, histRes]) => {
          if (snap) setSeatingSnapshotData(snap);
          if (histRes?.entries) setSeatingHistoryList(histRes.entries);
        })
        .finally(() => setLoadingSeatingLookup(false));
    }

    if (activeModal === 'absentToday') {
      setAbsentSubTab('send');
      setAbsentSentFilter('all');
      try {
        const raw = localStorage.getItem('evs_sent_absent_wa_v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') setAbsentSentRecords(parsed);
        }
      } catch {}
      setWhatsappLogs(loadLocalWhatsappLogs());
      setLoadingWaLogs(true);
      fetchWhatsappLogsFromServer(true)
        .then((logs) => {
          if (Array.isArray(logs)) setWhatsappLogs(logs);
        })
        .catch(() => {})
        .finally(() => setLoadingWaLogs(false));

      const applyExamDetection = (hpCfg: ReturnType<typeof loadLocalHallPassConfig>) => {
        try {
          const wf = loadLocalSeatingWorkflow();
          const hist = loadLocalSeatingHistory();
          const todayNorm = normalizeExamDateKey(todayYmd);
          const matchHist = hist.find((h) => normalizeExamDateKey(h.examDate) === todayNorm);
          const hasDatesheetExam = hasDatesheetExamOnDate(hpCfg, todayYmd);
          const hasTodayExamPlan =
            Boolean(matchHist) ||
            (wf && normalizeExamDateKey(wf.examDate) === todayNorm) ||
            hasDatesheetExam;
          if (hasTodayExamPlan) {
            setAbsentAlertDayType('exam');
            const autoLabel = matchHist
              ? `${matchHist.examType}${matchHist.examShift ? ` · ${matchHist.examShift}` : ''}`
              : wf?.examShift ||
                (hpCfg.customExamTitle?.trim() || `${hpCfg.examType} (${hpCfg.session})`);
            setAbsentExamLabel(autoLabel);
          } else {
            const savedMode = localStorage.getItem('evs_absent_alert_day_mode_v1');
            setAbsentAlertDayType(savedMode === 'exam' ? 'exam' : 'normal');
          }
        } catch {}
      };

      const localHp = loadLocalHallPassConfig();
      setActiveHallPassConfig(localHp);
      applyExamDetection(localHp);

      fetchHallPassConfigFromServer(false)
        .then((fresh) => {
          if (fresh) {
            setActiveHallPassConfig(fresh);
            applyExamDetection(fresh);
          }
        })
        .catch(() => {});
    }
  }, [activeModal, todayYmd]);

  // 1. Total Students Metrics
  const totalStudentsCount = students.length;
  const activeClassCount = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => s.Class && set.add(String(s.Class).trim()));
    return set.size;
  }, [students]);

  // 2. Fees Overview Metrics
  const isFeeThisMonth = (f: FeeCollectionRecord) => {
    const m = (f.Month || '').toLowerCase().trim();
    if (m.includes(currentMonthLong) || m.includes(currentMonthShort) || m === currentMonthNum) {
      return true;
    }
    const d = String(f.Date || '').trim();
    if (d.includes(`-${currentMonthNum}-`) || d.includes(`/${currentMonthNum}/`) || d.startsWith(`${now.getFullYear()}-${currentMonthNum}`)) {
      return true;
    }
    return false;
  };

  // Fees collected this month
  const collectedThisMonthList = useMemo(() => {
    return feeRecords.filter((f) => {
      const amt = Number(f.Amount_Paid) || 0;
      return amt > 0 && isFeeThisMonth(f);
    });
  }, [feeRecords, currentMonthLong, currentMonthShort, currentMonthNum, now]);

  // Fallback: If no records are stamped this month yet, show recent payments
  const effectiveCollectedList = useMemo(() => {
    if (collectedThisMonthList.length > 0) return collectedThisMonthList;
    return feeRecords.filter((f) => (Number(f.Amount_Paid) || 0) > 0);
  }, [collectedThisMonthList, feeRecords]);

  const totalCollectedThisMonth = useMemo(() => {
    if (collectedThisMonthList.length > 0) {
      return collectedThisMonthList.reduce((acc, f) => acc + (Number(f.Amount_Paid) || 0), 0);
    }
    return feeRecords.reduce((acc, f) => acc + (Number(f.Amount_Paid) || 0), 0);
  }, [collectedThisMonthList, feeRecords]);

  // Overall School Fee Metrics (Calculated on individual student totals)
  const schoolFeeTotals = useMemo(() => {
    return computeSchoolFeeTotals(students, feeRecords);
  }, [students, feeRecords, waiverVersion]);

  const waivedSummary = useMemo(() => {
    return computeWaivedStudentsSummary(students, feeRecords);
  }, [students, feeRecords, waiverVersion]);

  const monthTriggerSummary = useMemo(() => {
    return computeCurrentMonthFeeTriggerSummary(students, feeRecords);
  }, [students, feeRecords, waiverVersion]);

  // Pending Fees List: Students with unpaid dues (calculated per individual student)
  const pendingFeesList = useMemo(() => {
    const list: { student: Student; pendingAmount: number; totalPaid: number; lastDate?: string }[] = [];
    students.forEach((st) => {
      const metrics = computeStudentFeeMetrics(st, feeRecords);
      if (metrics.hasDues) {
        list.push({ student: st, pendingAmount: metrics.dueBalance, totalPaid: metrics.totalPaid || 0 });
      }
    });
    return list.sort((a, b) => b.pendingAmount - a.pendingAmount);
  }, [students, feeRecords, waiverVersion]);

  const totalPendingAmount = useMemo(() => {
    return schoolFeeTotals.totalPendingDues;
  }, [schoolFeeTotals]);

  // 3. Absent Students Metrics
  // Check if date matches today
  const isDateToday = (dStr?: string): boolean => {
    if (!dStr) return false;
    const clean = String(dStr).trim();
    return (
      clean === todayDmy ||
      clean === todayYmd ||
      clean === `${now.getDate()}/${now.getMonth() + 1}/${now.getFullYear()}` ||
      clean.startsWith(todayYmd)
    );
  };

  const todayAttendanceRecords = useMemo(() => {
    return behaviorList.filter((b) => isDateToday(b.Date));
  }, [behaviorList, todayDmy, todayYmd]);

  // 3B. Today's Overall & Class-wise Attendance Overview (% Present vs % Absent)
  // Keep first (newest) record per student so older Sheet rows can never overwrite recent Absent edits
  const todayStatusByStudent = useMemo(() => {
    const map = new Map<
      string,
      { studentId: string; isPresent: boolean; classId: string; record: StudentBehaviorRecord }
    >();
    todayAttendanceRecords.forEach((rec) => {
      const cleanId = String(rec.Student_ID || '').trim().toLowerCase();
      if (!cleanId || map.has(cleanId)) return;
      const st = studentMap.get(cleanId);
      const isPresent = isRecordPresentRobust(rec);
      map.set(cleanId, {
        studentId: rec.Student_ID,
        isPresent,
        classId: String(st?.Class || rec.Class || '').trim(),
        record: rec,
      });
    });
    return map;
  }, [todayAttendanceRecords, studentMap]);

  const todayAbsentRecords = useMemo(() => {
    const abs: StudentBehaviorRecord[] = [];
    todayStatusByStudent.forEach((entry) => {
      if (!entry.isPresent) abs.push(entry.record);
    });
    return abs;
  }, [todayStatusByStudent]);

  // Latest recorded date if today has no attendance records submitted yet
  const latestRecordedDate = useMemo(() => {
    if (behaviorList.length === 0) return '';
    const sorted = [...behaviorList].sort((a, b) => {
      return String(b.Date || '').localeCompare(String(a.Date || ''));
    });
    return sorted[0]?.Date || '';
  }, [behaviorList]);

  const recentAbsentRecords = useMemo(() => {
    if (todayAbsentRecords.length > 0) return todayAbsentRecords;
    if (!latestRecordedDate) return [];
    const seen = new Set<string>();
    return behaviorList.filter((b) => {
      if (b.Date !== latestRecordedDate || isRecordPresentRobust(b)) return false;
      const sid = String(b.Student_ID || '').trim().toLowerCase();
      if (sid && seen.has(sid)) return false;
      if (sid) seen.add(sid);
      return true;
    });
  }, [todayAbsentRecords, latestRecordedDate, behaviorList]);

  // Effective absent count for summary card
  const effectiveAbsentCount = todayAttendanceRecords.length > 0 ? todayAbsentRecords.length : recentAbsentRecords.length;

  const todayAttendanceOverview = useMemo(() => {
    let presentCount = 0;
    let absentCount = 0;

    todayStatusByStudent.forEach((entry) => {
      if (entry.isPresent) presentCount += 1;
      else absentCount += 1;
    });

    const markedCount = presentCount + absentCount;
    const presentPercent = markedCount > 0 ? Math.round((presentCount / markedCount) * 1000) / 10 : 0;
    const absentPercent = markedCount > 0 ? Math.round((100 - presentPercent) * 10) / 10 : 0;
    const coveragePercent =
      totalStudentsCount > 0 ? Math.min(100, Math.round((markedCount / totalStudentsCount) * 1000) / 10) : 0;

    const classStatsMap = new Map<
      string,
      {
        classKey: string;
        className: string;
        enrolledCount: number;
        presentCount: number;
        absentCount: number;
      }
    >();

    const ensureClassBucket = (rawClass: string) => {
      const cleanKey = String(rawClass || '').trim() || 'Unassigned';
      const resolvedLabel = cleanKey === 'Unassigned' ? 'Unassigned' : getClassName(cleanKey) || cleanKey;
      const normKey = resolvedLabel.toLowerCase();
      if (!classStatsMap.has(normKey)) {
        classStatsMap.set(normKey, {
          classKey: cleanKey,
          className: resolvedLabel,
          enrolledCount: 0,
          presentCount: 0,
          absentCount: 0,
        });
      }
      return classStatsMap.get(normKey)!;
    };

    students.forEach((st) => {
      const bucket = ensureClassBucket(String(st.Class || ''));
      bucket.enrolledCount += 1;
    });

    todayStatusByStudent.forEach((entry) => {
      const bucket = ensureClassBucket(entry.classId);
      if (entry.isPresent) bucket.presentCount += 1;
      else bucket.absentCount += 1;
    });

    const classBreakdown = Array.from(classStatsMap.values())
      .map((item) => {
        const marked = item.presentCount + item.absentCount;
        const presentPct = marked > 0 ? Math.round((item.presentCount / marked) * 1000) / 10 : 0;
        const absentPct = marked > 0 ? Math.round((100 - presentPct) * 10) / 10 : 0;
        return {
          ...item,
          markedCount: marked,
          unmarkedCount: Math.max(0, item.enrolledCount - marked),
          presentPct,
          absentPct,
        };
      })
      .sort((a, b) => {
        const numA = parseInt(String(a.className).replace(/\D/g, ''), 10);
        const numB = parseInt(String(b.className).replace(/\D/g, ''), 10);
        if (!isNaN(numA) && !isNaN(numB) && numA !== numB) return numA - numB;
        return a.className.localeCompare(b.className, undefined, { numeric: true });
      });

    return {
      presentCount,
      absentCount,
      markedCount,
      unmarkedCount: Math.max(0, totalStudentsCount - markedCount),
      presentPercent,
      absentPercent,
      coveragePercent,
      classBreakdown,
    };
  }, [todayStatusByStudent, students, totalStudentsCount, classMap]);

  const filteredClassAttendance = useMemo(() => {
    const term = searchTerm.toLowerCase().trim();
    return todayAttendanceOverview.classBreakdown.filter((item) => {
      const matchSearch =
        !term ||
        item.className.toLowerCase().includes(term) ||
        item.classKey.toLowerCase().includes(term) ||
        `class ${item.className}`.toLowerCase().includes(term);

      const matchClass =
        classFilter === 'all' ||
        item.classKey.toLowerCase() === classFilter.toLowerCase() ||
        item.className.toLowerCase() === getClassName(classFilter).toLowerCase();

      return matchSearch && matchClass;
    });
  }, [todayAttendanceOverview.classBreakdown, searchTerm, classFilter, classMap]);

  // 3C. Pending Students + Exam Room Lookup (to verify unmarked students room-by-room & mark Absent in 1 click)
  const studentExamRoomLookup = useMemo(() => {
    const roomByStudentId = new Map<
      string,
      {
        roomNumber: string;
        benchNumber: number;
        seatPosition: string;
        invigilator: string;
        roomCheckInStatus?: string;
        examDate?: string;
      }
    >();
    const todayNorm = normalizeExamDateKey(todayYmd);
    let sourceLabel = '';

    const indexSheetRows = (rows: any[], label: string) => {
      rows.forEach((r) => {
        const sid = String(r.studentId || r.Student_ID || '').trim().toLowerCase();
        if (!sid) return;
        roomByStudentId.set(sid, {
          roomNumber: String(r.roomNo || r.Room_Number || 'Room'),
          benchNumber: Number(r.benchNo || r.Bench_Number || 1),
          seatPosition: String(r.seatPosition || r.Seat_Position || ''),
          invigilator: String(r.invigilator || r.Invigilator || ''),
          roomCheckInStatus: String(r.roomCheckInStatus || r.Room_CheckIn_Status || 'Pending'),
          examDate: String(r.examDate || r.Exam_Date || ''),
        });
      });
      sourceLabel = label;
    };

    const todayHist = seatingHistoryList.find((h) => normalizeExamDateKey(h.examDate) === todayNorm);
    if (todayHist && todayHist.rows?.length > 0) {
      indexSheetRows(
        todayHist.rows,
        isEn ? `Today's Saved Seating Plan (${todayDmy})` : `आज का सेव सिटिंग प्लान (${todayDmy})`
      );
    } else if (
      seatingSnapshotData?.rows?.length &&
      (seatingSnapshotData.rows.some((r) => normalizeExamDateKey(r.examDate) === todayNorm) ||
        normalizeExamDateKey(
          seatingSnapshotData.approvedConfig?.examDate || seatingSnapshotData.draftConfig?.examDate
        ) === todayNorm)
    ) {
      indexSheetRows(
        seatingSnapshotData.rows,
        isEn ? `Today's Seating Plan (${todayDmy})` : `आज का सिटिंग प्लान (${todayDmy})`
      );
    } else {
      const activeCfg =
        seatingSnapshotData?.approvedConfig ||
        seatingSnapshotData?.draftConfig ||
        loadLocalSeatingWorkflow();
      if (activeCfg && Array.isArray(activeCfg.rooms) && activeCfg.rooms.length > 0) {
        const builtPlan = generateCustomSeatingPlan({
          students,
          getClassName,
          roomConfigs: activeCfg.rooms,
          seatsPerBench: activeCfg.seatsPerBench || 3,
          mode: activeCfg.mode || 'anti_cheating_mixed',
        });
        builtPlan.rooms.forEach((rm) => {
          rm.benches.forEach((bench) => {
            bench.seats.forEach((seat) => {
              const sid = String(seat.student.Student_ID || '').trim().toLowerCase();
              if (!sid) return;
              roomByStudentId.set(sid, {
                roomNumber: rm.roomNumber,
                benchNumber: bench.benchNumber,
                seatPosition: seat.seatPosition,
                invigilator: rm.invigilator || '',
                roomCheckInStatus: 'Pending',
                examDate: activeCfg.examDate || todayYmd,
              });
            });
          });
        });
        if (roomByStudentId.size > 0) {
          sourceLabel =
            normalizeExamDateKey(activeCfg.examDate) === todayNorm
              ? isEn
                ? `Seating Plan (${todayDmy})`
                : `सिटिंग प्लान (${todayDmy})`
              : isEn
              ? `Active Seating Plan (${activeCfg.examDate || todayDmy})`
              : `चालू सिटिंग प्लान (${activeCfg.examDate || todayDmy})`;
        }
      } else if (seatingSnapshotData?.rows?.length) {
        indexSheetRows(
          seatingSnapshotData.rows,
          isEn
            ? `Seating Plan (${seatingSnapshotData.rows[0]?.examDate || todayDmy})`
            : `सिटिंग प्लान (${seatingSnapshotData.rows[0]?.examDate || todayDmy})`
        );
      } else if (seatingHistoryList.length > 0 && seatingHistoryList[0].rows?.length > 0) {
        indexSheetRows(
          seatingHistoryList[0].rows,
          isEn
            ? `Latest Seating Plan (${seatingHistoryList[0].examDate})`
            : `नवीनतम सिटिंग प्लान (${seatingHistoryList[0].examDate})`
        );
      }
    }

    return { roomByStudentId, sourceLabel };
  }, [seatingHistoryList, seatingSnapshotData, students, todayYmd, todayDmy, classMap, isEn]);

  const allPendingStudentsWithRooms = useMemo(() => {
    const list: Array<{
      student: Student;
      className: string;
      roomInfo: {
        roomNumber: string;
        benchNumber: number;
        seatPosition: string;
        invigilator: string;
        roomCheckInStatus?: string;
        examDate?: string;
      } | null;
    }> = [];

    students.forEach((st) => {
      const cleanId = String(st.Student_ID || '').trim().toLowerCase();
      if (!cleanId) return;
      if (todayStatusByStudent.has(cleanId)) return; // Already marked Present or Absent today
      const className = getClassName(st.Class);
      const roomInfo = studentExamRoomLookup.roomByStudentId.get(cleanId) || null;
      list.push({ student: st, className, roomInfo });
    });

    return list.sort((a, b) => {
      const rA = a.roomInfo?.roomNumber || 'zzz_Unassigned';
      const rB = b.roomInfo?.roomNumber || 'zzz_Unassigned';
      const rCmp = rA.localeCompare(rB, undefined, { numeric: true });
      if (rCmp !== 0) return rCmp;
      const bCmp = (a.roomInfo?.benchNumber || 999) - (b.roomInfo?.benchNumber || 999);
      if (bCmp !== 0) return bCmp;
      return String(a.student.Student_Name || '').localeCompare(String(b.student.Student_Name || ''));
    });
  }, [students, todayStatusByStudent, studentExamRoomLookup, classMap]);

  const pendingRoomSummaryList = useMemo(() => {
    const map = new Map<string, { roomKey: string; roomLabel: string; invigilator: string; count: number }>();
    allPendingStudentsWithRooms.forEach(({ roomInfo }) => {
      const key = roomInfo ? roomInfo.roomNumber : 'UNASSIGNED';
      const label = roomInfo ? roomInfo.roomNumber : (isEn ? 'Unassigned Room' : 'बिना रूम आवंटन');
      const existing = map.get(key) || {
        roomKey: key,
        roomLabel: label,
        invigilator: roomInfo?.invigilator || '',
        count: 0,
      };
      existing.count += 1;
      if (!existing.invigilator && roomInfo?.invigilator) {
        existing.invigilator = roomInfo.invigilator;
      }
      map.set(key, existing);
    });
    return Array.from(map.values()).sort((a, b) => {
      if (a.roomKey === 'UNASSIGNED') return 1;
      if (b.roomKey === 'UNASSIGNED') return -1;
      return a.roomLabel.localeCompare(b.roomLabel, undefined, { numeric: true });
    });
  }, [allPendingStudentsWithRooms, isEn]);

  const filteredPendingStudents = useMemo(() => {
    const term = searchTerm.toLowerCase().trim();
    return allPendingStudentsWithRooms.filter(({ student, className, roomInfo }) => {
      if (pendingRoomFilter !== 'ALL') {
        const key = roomInfo ? roomInfo.roomNumber : 'UNASSIGNED';
        if (key !== pendingRoomFilter) return false;
      }
      const matchClass =
        classFilter === 'all' ||
        String(student.Class || '').toLowerCase() === classFilter.toLowerCase() ||
        className.toLowerCase() === getClassName(classFilter).toLowerCase();
      if (!matchClass) return false;
      if (term) {
        const hay = `${student.Student_Name} ${student.Student_ID} ${student.Roll_Number} ${className} ${getStudentPhone(student)} ${roomInfo?.roomNumber || ''} ${roomInfo?.invigilator || ''}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [allPendingStudentsWithRooms, pendingRoomFilter, classFilter, searchTerm, classMap]);

  const selectedPendingCount = useMemo(
    () => filteredPendingStudents.filter((p) => Boolean(selectedPendingIds[p.student.Student_ID])).length,
    [filteredPendingStudents, selectedPendingIds]
  );

  const handleMarkPendingStudents = async (
    items: typeof allPendingStudentsWithRooms,
    isPresent: boolean
  ) => {
    if (!onSaveBatchAttendance || items.length === 0) return;
    setSavingPendingBatch(true);
    setConfirmPendingAction(null);
    try {
      const records: Partial<StudentBehaviorRecord>[] = items.map(({ student, roomInfo }) => ({
        Student_ID: student.Student_ID,
        Date: todayYmd,
        Class: student.Class,
        attendance_only: !isPresent ? false : true,
        Is_Present: isPresent,
        is_present: isPresent ? 'Present' : 'Absent',
        Good_Manners: isPresent
          ? isEn
            ? 'Attendance Only (Verified)'
            : 'केवल उपस्थिति (सत्यापित)'
          : isEn
          ? 'N/A (Absent)'
          : 'लागू नहीं (अनुपस्थित)',
        Remark: isPresent
          ? roomInfo
            ? isEn
              ? `Verified & marked present by manager in ${roomInfo.roomNumber}`
              : `प्रबंधक द्वारा ${roomInfo.roomNumber} में सत्यापित व उपस्थित`
            : isEn
            ? 'Verified & marked present by manager'
            : 'प्रबंधक द्वारा सत्यापित व उपस्थित'
          : roomInfo
          ? isEn
            ? `Absent during exam verification (${roomInfo.roomNumber}, Bench #${roomInfo.benchNumber})`
            : `परीक्षा सत्यापन (${roomInfo.roomNumber}, Bench #${roomInfo.benchNumber}) के दौरान अनुपस्थित`
          : isEn
          ? 'Absent during manager verification'
          : 'प्रबंधक सत्यापन के दौरान अनुपस्थित',
      }));
      await onSaveBatchAttendance(records);
      const cleared: Record<string, boolean> = { ...selectedPendingIds };
      items.forEach(({ student }) => {
        delete cleared[student.Student_ID];
      });
      setSelectedPendingIds(cleared);
      setPendingActionNotice(
        isPresent
          ? isEn
            ? `✅ ${items.length} student(s) marked Present.`
            : `✅ ${items.length} छात्र को उपस्थित दर्ज कर दिया गया।`
          : isEn
          ? `🚨 ${items.length} remaining student(s) marked Absent for today (${todayDmy}). You can now send batch WhatsApp alerts.`
          : `🚨 ${items.length} शेष छात्रों को आज (${todayDmy}) अनुपस्थित दर्ज कर दिया गया। अब आप इन्हें एक साथ WhatsApp अलर्ट भेज सकते हैं।`
      );
    } finally {
      setSavingPendingBatch(false);
    }
  };

  // 4. Faulty Behaviour Students Metrics (Excludes Absent & Attendance-Only records!)
  type FaultyCategory = 'discipline' | 'hygiene' | 'homework';

  const getBehaviorRecordKey = (rec: StudentBehaviorRecord): string =>
    String(rec.Behavior_ID || `${rec.Student_ID || ''}_${rec.Date || ''}`).trim();

  const isAttendanceOnlyOrAbsentRecord = (rec: StudentBehaviorRecord): boolean => {
    if (!rec) return true;
    if (rec.attendance_only === true || (rec as any).Attendance_Only === true) return true;
    const bId = String(rec.Behavior_ID || '').trim().toUpperCase();
    if (bId.startsWith('ATT-')) return true;
    if (rec.Is_Present === false) return true;
    const presentStr = String(rec.is_present || '').trim().toLowerCase();
    if (presentStr === 'absent' || presentStr === 'false' || presentStr === '0' || presentStr === 'no') return true;
    const gm = String(rec.Good_Manners || '').trim();
    if (
      gm === 'केवल उपस्थिति (QR)' ||
      gm === 'केवल उपस्थिति (हाजिरी रजिस्टर)' ||
      gm === 'केवल उपस्थिति (सत्यापित)' ||
      gm === 'Not Marked (QR Attendance)' ||
      gm === 'N/A' ||
      gm === '—' ||
      gm === 'लागू नहीं (अनुपस्थित)' ||
      gm === 'N/A (Absent)' ||
      gm === 'Attendance Only (Verified)'
    ) {
      return true;
    }
    const rem = String(rec.Remark || '').trim();
    if (
      /Student is absent today|आज छात्र विद्यालय में अनुपस्थित रहा|QR स्कैन द्वारा केवल उपस्थिति|कक्षा रजिस्टर द्वारा केवल उपस्थिति|Attendance Only|Marked Present \(Attendance Only\)|के दौरान अनुपस्थित|सत्यापित व उपस्थित|Verified & marked present|Absent during exam verification|Absent during manager verification/i.test(
        rem
      )
    ) {
      return true;
    }
    return false;
  };

  const isFaultyRecord = (
    rec: StudentBehaviorRecord
  ): { isFaulty: boolean; issue: string; categories: FaultyCategory[] } => {
    // Never flag Absent students or Attendance-Only rows as behavioral/hygiene caution
    if (isAttendanceOnlyOrAbsentRecord(rec)) {
      return { isFaulty: false, issue: '', categories: [] };
    }

    const issues: string[] = [];
    const catSet = new Set<FaultyCategory>();

    // Discipline checkbox unchecked (ignore if explicitly N/A)
    const rawDiscStr = String((rec as any).discipline ?? '').trim().toLowerCase();
    if (rec.Discipline === false && rawDiscStr !== 'n/a') {
      issues.push(isEn ? 'Discipline Flagged' : 'अनुशासनहीनता चिह्नित');
      catSet.add('discipline');
    }

    // Remark analysis for negative/warning notes
    const remark = (rec.Remark || '').trim();
    const lowerRemark = remark.toLowerCase();

    const homeworkKeywords = [
      'homework incomplete', 'homework not brought', 'incomplete homework', 'होमवर्क अधूरा', 'होमवर्क नहीं'
    ];
    const hygieneKeywords = [
      'not bathed', 'unwashed', 'nails are untidy', 'overgrown', 'hair is untidy', 'needs haircut',
      'uniform is untidy', 'uniform', 'साफ-सफाई', 'नाखून', 'नहा', 'यूनिफॉर्म', 'बाल'
    ];
    const disciplineKeywords = [
      'faulty', 'bad', 'poor', 'warning', 'fight', 'fighting', 'shout', 'shouting',
      'late', 'disturb', 'disturbing', 'aggressive', 'careless',
      'action', 'caution', 'complaint', 'मारपीट', 'लड़ाई', 'शिकायत', 'शरारत',
      'not listening', 'rudeness', 'rude', 'cheat', 'abuse', 'शोर', 'गाली', 'देरी'
    ];

    const hasHwKw = homeworkKeywords.some((kw) => lowerRemark.includes(kw));
    const hasHygKw = hygieneKeywords.some((kw) => lowerRemark.includes(kw));
    const hasDiscKw = disciplineKeywords.some((kw) => lowerRemark.includes(kw));

    if (hasHwKw) catSet.add('homework');
    if (hasHygKw) catSet.add('hygiene');
    if (hasDiscKw) catSet.add('discipline');

    if (hasHwKw || hasHygKw || hasDiscKw || lowerRemark.includes('incomplete')) {
      issues.push(remark);
    }

    // Good manners poor/needs improvement
    const manners = (rec.Good_Manners || '').trim().toLowerCase();
    if (['bad', 'poor', 'needs improvement', 'unsatisfactory', 'खराब', 'सुधार की आवश्यकता'].includes(manners)) {
      issues.push(isEn ? `Manners: ${rec.Good_Manners}` : `शिष्टाचार: ${rec.Good_Manners}`);
      catSet.add('discipline');
    }

    // All hygiene neglected (only on genuine Present + Conduct records)
    if (rec.Is_Bathed === false && rec.Nails_Clean === false && rec.Uniform_clean === false) {
      issues.push(isEn ? 'Hygiene Neglected' : 'साफ-सफाई उपेक्षित');
      catSet.add('hygiene');
    }

    // AI Feedback warning
    const feedback = (rec.AI_Feedback || '').toLowerCase();
    if (feedback.includes('caution') || feedback.includes('warning') || feedback.includes('attention needed')) {
      issues.push(isEn ? 'AI Caution' : 'AI चेतावनी');
      catSet.add('discipline');
    }

    if (issues.length > 0) {
      if (catSet.size === 0) catSet.add('discipline');
      return { isFaulty: true, issue: issues.join(' · '), categories: Array.from(catSet) };
    }
    return { isFaulty: false, issue: '', categories: [] };
  };

  const getDateDiffDaysFromToday = (dateStr?: string): number | null => {
    const clean = String(dateStr || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
    const tToday = Date.parse(`${todayYmd}T00:00:00Z`);
    const tRec = Date.parse(`${clean}T00:00:00Z`);
    if (Number.isNaN(tToday) || Number.isNaN(tRec)) return null;
    return Math.round((tToday - tRec) / 86400000);
  };

  const allGenuineFaultyItems = useMemo(() => {
    const list: Array<{
      record: StudentBehaviorRecord;
      recKey: string;
      student?: Student;
      issue: string;
      categories: FaultyCategory[];
      diffDays: number | null;
      isResolved: boolean;
    }> = [];
    behaviorList.forEach((rec) => {
      const { isFaulty, issue, categories } = isFaultyRecord(rec);
      if (isFaulty) {
        const recKey = getBehaviorRecordKey(rec);
        const student = findStudent(rec.Student_ID);
        const diffDays = getDateDiffDaysFromToday(rec.Date);
        list.push({
          record: rec,
          recKey,
          student,
          issue,
          categories,
          diffDays,
          isResolved: Boolean(resolvedBehaviorMap[recKey]),
        });
      }
    });
    return list.sort((a, b) => String(b.record.Date || '').localeCompare(String(a.record.Date || '')));
  }, [behaviorList, studentMap, resolvedBehaviorMap, todayYmd, isEn]);

  const faultyRecent7dStudentCount = useMemo(() => {
    const ids = new Set<string>();
    allGenuineFaultyItems.forEach((item) => {
      if (!item.isResolved && item.diffDays !== null && item.diffDays >= 0 && item.diffDays <= 6) {
        ids.add(String(item.record.Student_ID || item.recKey).trim().toLowerCase());
      }
    });
    return ids.size;
  }, [allGenuineFaultyItems]);

  const faultyAllUnresolvedStudentCount = useMemo(() => {
    const ids = new Set<string>();
    allGenuineFaultyItems.forEach((item) => {
      if (!item.isResolved) {
        ids.add(String(item.record.Student_ID || item.recKey).trim().toLowerCase());
      }
    });
    return ids.size;
  }, [allGenuineFaultyItems]);

  const handleResolveStudentFaults = (recKeys: string[], studentLabel: string, resolve = true) => {
    if (recKeys.length === 0) return;
    setResolvedBehaviorMap((prev) => {
      const next = { ...prev };
      if (resolve) {
        const stamp = new Date().toISOString();
        recKeys.forEach((k) => {
          next[k] = { resolvedAt: stamp, resolvedBy: managerName || 'Manager' };
        });
      } else {
        recKeys.forEach((k) => {
          delete next[k];
        });
      }
      try {
        localStorage.setItem('evs_resolved_behavior_ids_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
    setFaultyNotice(
      resolve
        ? isEn
          ? `✅ ${studentLabel}'s case marked as Resolved.`
          : `✅ ${studentLabel} का मामला "हल हो गया" मार्क कर दिया गया।`
        : isEn
        ? `↩️ ${studentLabel}'s case reopened.`
        : `↩️ ${studentLabel} का मामला पुनः सक्रिय कर दिया गया।`
    );
    setTimeout(() => setFaultyNotice(null), 4000);
  };

  // Filtered Student List for Card 1 Modal
  const filteredAllStudents = useMemo(() => {
    return students.filter((s) => {
      const term = searchTerm.toLowerCase().trim();
      const matchSearch =
        !term ||
        String(s.Student_Name || '').toLowerCase().includes(term) ||
        String(s.Roll_Number || '').toLowerCase().includes(term) ||
        String(s.Admission_Number || '').toLowerCase().includes(term) ||
        String(s.Student_ID || '').toLowerCase().includes(term) ||
        String(getStudentPhone(s)).toLowerCase().includes(term) ||
        getClassName(s.Class).toLowerCase().includes(term);

      const matchClass =
        classFilter === 'all' ||
        String(s.Class || '').toLowerCase() === classFilter.toLowerCase() ||
        getClassName(s.Class).toLowerCase() === classFilter.toLowerCase();

      return matchSearch && matchClass;
    });
  }, [students, searchTerm, classFilter, classMap]);

  // Filtered Collected Fees for Card 2 Modal
  const filteredCollectedFees = useMemo(() => {
    return effectiveCollectedList.filter((f) => {
      const st = findStudent(f.Student_ID);
      const term = searchTerm.toLowerCase().trim();
      const matchSearch =
        !term ||
        String(f.Receipt_Number || '').toLowerCase().includes(term) ||
        String(f.Student_ID || '').toLowerCase().includes(term) ||
        String(f.Fee_Type || '').toLowerCase().includes(term) ||
        (st && String(st.Student_Name || '').toLowerCase().includes(term)) ||
        (st && String(getStudentPhone(st)).toLowerCase().includes(term));

      const matchClass =
        classFilter === 'all' ||
        (st && (String(st.Class || '').toLowerCase() === classFilter.toLowerCase() ||
                getClassName(st.Class).toLowerCase() === classFilter.toLowerCase()));

      return matchSearch && matchClass;
    });
  }, [effectiveCollectedList, searchTerm, classFilter, studentMap]);

  // Filtered Pending Fees for Card 2 Modal
  const filteredPendingFees = useMemo(() => {
    return pendingFeesList.filter(({ student }) => {
      const term = searchTerm.toLowerCase().trim();
      const matchSearch =
        !term ||
        String(student.Student_Name || '').toLowerCase().includes(term) ||
        String(student.Roll_Number || '').toLowerCase().includes(term) ||
        String(student.Student_ID || '').toLowerCase().includes(term) ||
        String(getStudentPhone(student)).toLowerCase().includes(term) ||
        getClassName(student.Class).toLowerCase().includes(term);

      const matchClass =
        classFilter === 'all' ||
        String(student.Class || '').toLowerCase() === classFilter.toLowerCase() ||
        getClassName(student.Class).toLowerCase() === classFilter.toLowerCase();

      return matchSearch && matchClass;
    });
  }, [pendingFeesList, searchTerm, classFilter]);

  // Filtered Zero-Paid (Never Paid Any Fee Till Date) Students for Card 2 Modal
  const filteredNeverPaidFees = useMemo(() => {
    return filteredPendingFees.filter((item) => (item.totalPaid || 0) <= 0);
  }, [filteredPendingFees]);

  // Shared filter helper for current-month trigger card drill-downs
  const filterTriggerItems = (items: CurrentMonthFeeTriggerStudentItem[]) => {
    const term = searchTerm.toLowerCase().trim();
    return items.filter(({ student }) => {
      const matchSearch =
        !term ||
        String(student.Student_Name || '').toLowerCase().includes(term) ||
        String(student.Roll_Number || '').toLowerCase().includes(term) ||
        String(student.Student_ID || '').toLowerCase().includes(term) ||
        String(student.Father_Name || '').toLowerCase().includes(term) ||
        String(getStudentPhone(student)).toLowerCase().includes(term) ||
        getClassName(student.Class).toLowerCase().includes(term);

      const matchClass =
        classFilter === 'all' ||
        String(student.Class || '').toLowerCase() === classFilter.toLowerCase() ||
        getClassName(student.Class).toLowerCase() === classFilter.toLowerCase();

      return matchSearch && matchClass;
    });
  };

  const filteredMonthTriggered = useMemo(
    () => filterTriggerItems(monthTriggerSummary.triggeredStudents),
    [monthTriggerSummary.triggeredStudents, searchTerm, classFilter]
  );
  const filteredMonthWaived = useMemo(
    () => filterTriggerItems(monthTriggerSummary.waivedStudents),
    [monthTriggerSummary.waivedStudents, searchTerm, classFilter]
  );
  const filteredMonthPaid = useMemo(
    () => filterTriggerItems(monthTriggerSummary.paidThisMonthStudents),
    [monthTriggerSummary.paidThisMonthStudents, searchTerm, classFilter]
  );
  const filteredMonthPartial = useMemo(
    () => filterTriggerItems(monthTriggerSummary.partialThisMonthStudents),
    [monthTriggerSummary.partialThisMonthStudents, searchTerm, classFilter]
  );
  const filteredMonthPending = useMemo(
    () => filterTriggerItems(monthTriggerSummary.pendingThisMonthStudents),
    [monthTriggerSummary.pendingThisMonthStudents, searchTerm, classFilter]
  );

  // Filtered Waived Students for Card 2 Modal ('waived' sub-tab)
  const filteredWaivedStudents = useMemo(() => {
    return waivedSummary.waivedStudents.filter(({ student }) => {
      const term = searchTerm.toLowerCase().trim();
      const matchSearch =
        !term ||
        String(student.Student_Name || '').toLowerCase().includes(term) ||
        String(student.Roll_Number || '').toLowerCase().includes(term) ||
        String(student.Student_ID || '').toLowerCase().includes(term) ||
        String(student.Father_Name || '').toLowerCase().includes(term) ||
        String(getStudentPhone(student)).toLowerCase().includes(term) ||
        getClassName(student.Class).toLowerCase().includes(term);

      const matchClass =
        classFilter === 'all' ||
        String(student.Class || '').toLowerCase() === classFilter.toLowerCase() ||
        getClassName(student.Class).toLowerCase() === classFilter.toLowerCase();

      return matchSearch && matchClass;
    });
  }, [waivedSummary.waivedStudents, searchTerm, classFilter]);

  // Filtered Absentees for Card 3 Modal
  const currentAbsentSource = attendanceDateTab === 'today' && todayAbsentRecords.length > 0 ? todayAbsentRecords : recentAbsentRecords;

  const filteredAbsentees = useMemo(() => {
    return currentAbsentSource.filter((rec) => {
      const st = findStudent(rec.Student_ID);
      const term = searchTerm.toLowerCase().trim();
      const matchSearch =
        !term ||
        String(rec.Student_ID || '').toLowerCase().includes(term) ||
        (st && String(st.Student_Name || '').toLowerCase().includes(term)) ||
        (st && String(st.Roll_Number || '').toLowerCase().includes(term)) ||
        (st && String(getStudentPhone(st)).toLowerCase().includes(term)) ||
        getClassName(rec.Class).toLowerCase().includes(term);

      const matchClass =
        classFilter === 'all' ||
        String(rec.Class || '').toLowerCase() === classFilter.toLowerCase() ||
        getClassName(rec.Class).toLowerCase() === classFilter.toLowerCase();

      return matchSearch && matchClass;
    });
  }, [currentAbsentSource, searchTerm, classFilter, studentMap]);

  const getAbsentCanonicalKey = (studentId?: string | number | null, rawDate?: string | null) => {
    const cleanId = String(studentId || '').trim().toLowerCase();
    const normDate = normalizeExamDateKey(rawDate || todayYmd);
    return `absent_${cleanId}_${normDate}`;
  };

  const persistAbsentSentRecords = (
    updater: (
      prev: Record<string, { time: string; sentBy?: string; source?: 'whatsapp' | 'manual'; unmarked?: boolean }>
    ) => Record<string, { time: string; sentBy?: string; source?: 'whatsapp' | 'manual'; unmarked?: boolean }>
  ) => {
    setAbsentSentRecords((prev) => {
      const next = updater(prev);
      try {
        // Keep only recent entries (approx. 500 keys) so localStorage stays compact
        const keys = Object.keys(next);
        const pruned =
          keys.length > 500
            ? Object.fromEntries(keys.slice(keys.length - 500).map((k) => [k, next[k]]))
            : next;
        localStorage.setItem('evs_sent_absent_wa_v1', JSON.stringify(pruned));
        return pruned;
      } catch {
        return next;
      }
    });
  };

  const markAbsentAlertSent = (
    studentId: string,
    rawDate?: string | null,
    source: 'whatsapp' | 'manual' = 'whatsapp'
  ) => {
    const key = getAbsentCanonicalKey(studentId, rawDate);
    const timeStr = new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    persistAbsentSentRecords((prev) => ({
      ...prev,
      [key]: { time: timeStr, sentBy: 'Manager', source, unmarked: false },
    }));
  };

  const unmarkAbsentAlertSent = (studentId: string, rawDate?: string | null) => {
    const key = getAbsentCanonicalKey(studentId, rawDate);
    persistAbsentSentRecords((prev) => ({
      ...prev,
      [key]: { time: '', unmarked: true },
    }));
  };

  const absentLogInfoMap = useMemo(() => {
    const map = new Map<string, { time: string; sentBy?: string; source: 'whatsapp' }>();
    whatsappLogs.forEach((log) => {
      if (log.alertType !== 'Absent Alert') return;
      const cleanId = String(log.recipientId || '').trim().toLowerCase();
      if (!cleanId) return;
      const key = getAbsentCanonicalKey(cleanId, log.date);
      if (!map.has(key)) {
        map.set(key, {
          time: String(log.time || '').trim(),
          sentBy: String(log.sentBy || 'Manager').trim(),
          source: 'whatsapp',
        });
      }
    });
    return map;
  }, [whatsappLogs]);

  const getAbsentSentInfo = (studentId?: string | number | null, rawDate?: string | null) => {
    const key = getAbsentCanonicalKey(studentId, rawDate);
    const localRec = absentSentRecords[key];
    if (localRec?.unmarked) return null;
    if (localRec) return localRec;
    return absentLogInfoMap.get(key) || null;
  };

  const formatShortDmy = (ymd: string): string => {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}` : ymd;
  };

  // Multi-day attendance history lookup per student (newest record per student+date wins)
  const attendanceHistoryByStudent = useMemo(() => {
    const byStudent = new Map<string, Map<string, boolean>>();
    behaviorList.forEach((b) => {
      const sid = String(b.Student_ID || '').trim().toLowerCase();
      if (!sid || !b.Date) return;
      const dateKey = normalizeExamDateKey(b.Date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return;
      let dateMap = byStudent.get(sid);
      if (!dateMap) {
        dateMap = new Map<string, boolean>();
        byStudent.set(sid, dateMap);
      }
      if (!dateMap.has(dateKey)) {
        dateMap.set(dateKey, isRecordPresentRobust(b));
      }
    });
    return byStudent;
  }, [behaviorList]);

  const computeStudentAbsenceStreak = (studentId?: string | number | null, refRawDate?: string | null) => {
    const sid = String(studentId || '').trim().toLowerCase();
    const refYmd = normalizeExamDateKey(refRawDate || todayYmd);
    const dateMap = attendanceHistoryByStudent.get(sid);
    if (!dateMap || dateMap.size === 0) {
      return {
        consecutiveDays: 1,
        absentLast30Days: 1,
        recordedLast30Days: 1,
        recentDates: [{ dateYmd: refYmd, shortLabel: formatShortDmy(refYmd), isPresent: false }],
        consecutiveDateLabels: [formatShortDmy(refYmd)],
      };
    }

    const sortedDates: string[] = Array.from(dateMap.keys() as Iterable<string>)
      .filter((d) => d <= refYmd)
      .sort((a, b) => b.localeCompare(a)); // newest first

    let consecutiveDays = 0;
    const consecutiveDateLabels: string[] = [];
    for (const d of sortedDates) {
      const present = Boolean(dateMap.get(d));
      if (!present) {
        consecutiveDays += 1;
        consecutiveDateLabels.push(formatShortDmy(d));
      } else {
        break;
      }
    }
    if (consecutiveDays === 0) {
      consecutiveDays = 1;
      consecutiveDateLabels.push(formatShortDmy(refYmd));
    }

    const refMs = Date.parse(`${refYmd}T00:00:00Z`);
    let absentLast30Days = 0;
    let recordedLast30Days = 0;
    for (const d of sortedDates) {
      const dMs = Date.parse(`${d}T00:00:00Z`);
      if (Number.isFinite(refMs) && Number.isFinite(dMs) && refMs - dMs <= 30 * 86400000) {
        recordedLast30Days += 1;
        if (!dateMap.get(d)) absentLast30Days += 1;
      }
    }

    const recentDates = sortedDates
      .slice(0, 7)
      .reverse()
      .map((d) => ({
        dateYmd: d,
        shortLabel: formatShortDmy(d),
        isPresent: Boolean(dateMap.get(d)),
      }));

    return {
      consecutiveDays,
      absentLast30Days: Math.max(absentLast30Days, consecutiveDays),
      recordedLast30Days: Math.max(recordedLast30Days, consecutiveDays),
      recentDates,
      consecutiveDateLabels: consecutiveDateLabels.reverse(),
    };
  };

  // Summary counts for Dashboard Card 4 (across all current absentees)
  const continuousAbsentSummary = useMemo(() => {
    const source = todayAttendanceRecords.length > 0 ? todayAbsentRecords : recentAbsentRecords;
    let twoPlusCount = 0;
    let fourPlusCount = 0;
    source.forEach((rec) => {
      const stats = computeStudentAbsenceStreak(rec.Student_ID, rec.Date || todayYmd);
      if (stats.consecutiveDays >= 2) twoPlusCount += 1;
      if (stats.consecutiveDays >= 4) fourPlusCount += 1;
    });
    return { twoPlusCount, fourPlusCount };
  }, [todayAttendanceRecords.length, todayAbsentRecords, recentAbsentRecords, attendanceHistoryByStudent, todayYmd]);

  const batchQueueItems = useMemo(() => {
    const mapped = filteredAbsentees.map((rec) => {
      const st = findStudent(rec.Student_ID);
      const phone = getStudentPhone(st);
      const digits = normalizeWhatsappDigits(phone);
      const hasValidPhone = digits.length >= 12;
      const absentKey = getAbsentCanonicalKey(rec.Student_ID, rec.Date || todayYmd);
      const sentInfo = getAbsentSentInfo(rec.Student_ID, rec.Date || todayYmd);
      const isSent = Boolean(sentInfo);
      const streakStats = computeStudentAbsenceStreak(rec.Student_ID, rec.Date || todayYmd);
      const studentName = st?.Student_Name || `Student ${rec.Student_ID}`;
      const rawClass = rec.Class || st?.Class || '';
      const className = getClassName(rawClass);
      const paperInfo =
        absentAlertDayType === 'exam'
          ? getStudentExamPaperForAndAfterDate(
              activeHallPassConfig,
              rawClass,
              className,
              rec.Date || todayYmd
            )
          : null;
      const message = buildAbsentAlertMessage({
        studentName,
        className,
        rollNumber: st?.Roll_Number,
        dateStr: rec.Date || todayDmy,
        remark: rec.Remark,
        isExamDay: absentAlertDayType === 'exam',
        examLabel: absentExamLabel,
        todayPaper: paperInfo?.todayPaper,
        nextPaperText: paperInfo?.nextPaperText,
        consecutiveAbsentDays: streakStats.consecutiveDays,
        absentDateLabels: streakStats.consecutiveDateLabels,
      });
      const whatsappUrl = buildWhatsappUrl(phone, message);
      return {
        rec,
        student: st,
        phone,
        hasValidPhone,
        absentKey,
        sentInfo,
        isSent,
        streakStats,
        studentName,
        className,
        paperInfo,
        message,
        whatsappUrl,
      };
    });
    // Float longest continuous absentees to the top so Manager/Principal see urgent cases first
    return mapped.sort((a, b) => {
      if (b.streakStats.consecutiveDays !== a.streakStats.consecutiveDays) {
        return b.streakStats.consecutiveDays - a.streakStats.consecutiveDays;
      }
      return b.streakStats.absentLast30Days - a.streakStats.absentLast30Days;
    });
  }, [
    filteredAbsentees,
    studentMap,
    absentSentRecords,
    absentLogInfoMap,
    attendanceHistoryByStudent,
    todayDmy,
    todayYmd,
    absentAlertDayType,
    absentExamLabel,
    activeHallPassConfig,
  ]);

  const batchSentCount = useMemo(
    () => batchQueueItems.filter((item) => item.isSent).length,
    [batchQueueItems]
  );
  const batchUnsentCount = batchQueueItems.length - batchSentCount;
  const batchStreakCount = useMemo(
    () => batchQueueItems.filter((item) => item.streakStats.consecutiveDays >= 2).length,
    [batchQueueItems]
  );
  const batchCriticalStreakCount = useMemo(
    () => batchQueueItems.filter((item) => item.streakStats.consecutiveDays >= 4).length,
    [batchQueueItems]
  );
  const visibleAbsentees = useMemo(() => {
    if (absentSentFilter === 'pending') return batchQueueItems.filter((i) => !i.isSent);
    if (absentSentFilter === 'sent') return batchQueueItems.filter((i) => i.isSent);
    if (absentSentFilter === 'streak') {
      return batchQueueItems.filter((i) => i.streakStats.consecutiveDays >= 2);
    }
    return batchQueueItems;
  }, [batchQueueItems, absentSentFilter]);
  const safeBatchIndex =
    batchQueueItems.length > 0 ? Math.min(batchIndex, batchQueueItems.length - 1) : 0;
  const currentBatchItem = batchQueueItems[safeBatchIndex] || null;

  const absentGroupSummaryText = useMemo(() => {
    const dateLabel =
      attendanceDateTab === 'today' ? todayDmy : latestRecordedDate || todayDmy;
    const schoolCfg = getSchoolConfig();
    const heading =
      absentAlertDayType === 'exam'
        ? isEn
          ? `*${schoolCfg.schoolName} — Exam Absentee List (${dateLabel})*`
          : `*${schoolCfg.schoolName} — परीक्षा अनुपस्थित छात्र सूची (${dateLabel})*`
        : isEn
        ? `*${schoolCfg.schoolName} — Absentee List (${dateLabel})*`
        : `*${schoolCfg.schoolName} — अनुपस्थित छात्र सूची (${dateLabel})*`;
    const examLine =
      absentAlertDayType === 'exam' && absentExamLabel.trim()
        ? isEn
          ? `Exam: ${absentExamLabel.trim()}\n`
          : `परीक्षा: ${absentExamLabel.trim()}\n`
        : '';
    const lines = batchQueueItems.map(
      (item, idx) =>
        `${idx + 1}. ${item.studentName} (${isEn ? 'Class' : 'कक्षा'} ${item.className}${
          item.student?.Roll_Number ? `, ${isEn ? 'Roll' : 'रोल'} ${item.student.Roll_Number}` : ''
        })${item.phone ? ` — ${item.phone}` : ''}`
    );
    return (
      `${heading}\n` +
      examLine +
      (isEn
        ? `Total Absent: ${batchQueueItems.length} student(s)\n`
        : `कुल अनुपस्थित: ${batchQueueItems.length} छात्र\n`) +
      `━━━━━━━━━━━━━━━━━━\n` +
      lines.join('\n')
    );
  }, [batchQueueItems, attendanceDateTab, todayDmy, latestRecordedDate, absentAlertDayType, absentExamLabel, isEn]);

  const advanceToNextUnsent = (fromIdx: number, newlySentKey?: string) => {
    if (batchQueueItems.length <= 1) return;
    for (let offset = 1; offset <= batchQueueItems.length; offset++) {
      const candIdx = (fromIdx + offset) % batchQueueItems.length;
      const cand = batchQueueItems[candIdx];
      if (!cand) continue;
      const candIsSent = cand.absentKey === newlySentKey ? true : cand.isSent;
      if (!candIsSent) {
        setBatchIndex(candIdx);
        return;
      }
    }
    setBatchIndex((fromIdx + 1) % batchQueueItems.length);
  };

  const filteredWhatsappLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return whatsappLogs.filter((log) => {
      if (waLogTypeFilter !== 'ALL' && log.alertType !== waLogTypeFilter) return false;
      if (waLogDateFilter && String(log.date || '').trim() !== waLogDateFilter) return false;
      if (q) {
        const hay = `${log.recipientName} ${log.recipientId} ${log.classOrRole} ${log.mobile} ${log.summary} ${log.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [whatsappLogs, waLogTypeFilter, waLogDateFilter, searchTerm]);

  // Filtered & Student-Grouped Faulty Behaviour for Card 5 Modal
  const filteredFaultyGroupedStudents = useMemo(() => {
    const term = searchTerm.toLowerCase().trim();
    const groups = new Map<
      string,
      {
        studentKey: string;
        student?: Student;
        latestRecord: StudentBehaviorRecord;
        classNameVal: string;
        recKeys: string[];
        issues: string[];
        categories: Set<FaultyCategory>;
        occurrences: number;
        latestDate: string;
        latestRemark: string;
      }
    >();

    allGenuineFaultyItems.forEach((item) => {
      if (faultyShowResolved ? !item.isResolved : item.isResolved) return;

      // Date window filter
      if (faultyDateWindow === 'today') {
        if (item.diffDays !== 0) return;
      } else if (faultyDateWindow === '7d') {
        if (item.diffDays === null || item.diffDays < 0 || item.diffDays > 6) return;
      } else if (faultyDateWindow === '30d') {
        if (item.diffDays === null || item.diffDays < 0 || item.diffDays > 29) return;
      }

      // Category filter
      if (faultyCategoryFilter !== 'all' && !item.categories.includes(faultyCategoryFilter)) {
        return;
      }

      const { record, student, issue, categories, recKey } = item;
      const matchSearch =
        !term ||
        String(record.Student_ID || '').toLowerCase().includes(term) ||
        (student && String(student.Student_Name || '').toLowerCase().includes(term)) ||
        (student && String(getStudentPhone(student)).toLowerCase().includes(term)) ||
        issue.toLowerCase().includes(term) ||
        getClassName(record.Class).toLowerCase().includes(term);

      const matchClass =
        classFilter === 'all' ||
        String(record.Class || '').toLowerCase() === classFilter.toLowerCase() ||
        getClassName(record.Class).toLowerCase() === classFilter.toLowerCase();

      if (!matchSearch || !matchClass) return;

      const sKey = String(record.Student_ID || recKey).trim().toLowerCase();
      const existing = groups.get(sKey);
      if (!existing) {
        groups.set(sKey, {
          studentKey: sKey,
          student,
          latestRecord: record,
          classNameVal: record.Class || student?.Class || '',
          recKeys: [recKey],
          issues: [issue],
          categories: new Set(categories),
          occurrences: 1,
          latestDate: String(record.Date || ''),
          latestRemark: String(record.Remark || '').trim(),
        });
      } else {
        existing.occurrences += 1;
        existing.recKeys.push(recKey);
        if (!existing.issues.includes(issue)) existing.issues.push(issue);
        categories.forEach((c) => existing.categories.add(c));
      }
    });

    return Array.from(groups.values()).sort((a, b) => {
      if (b.latestDate !== a.latestDate) return b.latestDate.localeCompare(a.latestDate);
      return b.occurrences - a.occurrences;
    });
  }, [
    allGenuineFaultyItems,
    faultyShowResolved,
    faultyDateWindow,
    faultyCategoryFilter,
    searchTerm,
    classFilter,
  ]);

  return (
    <>
      {/* 5 DYNAMIC SUMMARY CARDS IN MANAGER DASHBOARD HEADER */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        {/* CARD 1: TOTAL STUDENTS */}
        <button
          type="button"
          id="manager-card-total-students"
          onClick={() => setActiveModal('totalStudents')}
          className="group relative bg-gradient-to-br from-[#ffffff] to-[#eff6ff] p-4.5 rounded-2xl shadow-sm hover:shadow-xl border border-[#bfdbfe] border-t-4 border-t-[#2563eb] transition-all text-left cursor-pointer flex flex-col justify-between hover:-translate-y-0.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#2563eb] to-[#4f46e5] text-white shadow-md shadow-blue-500/25 flex items-center justify-center text-lg font-bold group-hover:scale-105 transition-transform">
              <i className="fa-solid fa-user-graduate"></i>
            </div>
            <span className="text-[11px] font-bold text-[#1d4ed8] bg-[#dbeafe] px-2.5 py-0.5 rounded-full">
              {activeClassCount} Classes
            </span>
          </div>

          <div className="mt-3.5">
            <span className="text-[11px] font-bold text-[#1e40af] block">
              {isEn ? 'Total Students' : 'कुल छात्र'}
            </span>
            <div className="flex items-baseline gap-2 mt-1 tabular-nums">
              <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0f172a]">
                {loadingStudents ? '...' : totalStudentsCount}
              </span>
              <span className="text-xs text-[#3b82f6] font-semibold">
                {isEn ? 'Enrolled' : 'नामांकित'}
              </span>
            </div>
          </div>

          <div className="mt-3.5 pt-2.5 border-t border-[#dbeafe] flex items-center justify-between text-xs text-[#2563eb] font-bold group-hover:text-[#1d4ed8]">
            <span>{isEn ? 'View Full Directory' : 'पूरी सूची देखें'}</span>
            <i className="fa-solid fa-arrow-right text-[11px] group-hover:translate-x-0.5 transition-transform"></i>
          </div>
        </button>

        {/* CARD 2: FEES OVERVIEW */}
        <button
          type="button"
          id="manager-card-fees-overview"
          onClick={() => {
            if (feesLocked && onLockedFeesClick) {
              onLockedFeesClick();
              return;
            }
            setActiveModal('feesOverview');
          }}
          className={`group relative p-4.5 rounded-2xl shadow-sm border transition-all text-left cursor-pointer flex flex-col justify-between ${
            feesLocked
              ? 'bg-slate-50 border-slate-200 hover:border-amber-300 text-slate-700'
              : 'bg-gradient-to-br from-[#ffffff] to-[#ecfdf5] hover:shadow-xl border-[#a7f3d0] border-t-4 border-t-[#059669] hover:-translate-y-0.5'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center text-lg font-bold group-hover:scale-105 transition-transform ${
                feesLocked
                  ? 'bg-slate-200 text-slate-600'
                  : 'bg-gradient-to-br from-[#059669] to-[#10b981] text-white shadow-md shadow-emerald-500/25'
              }`}
            >
              <i className={feesLocked ? 'fa-solid fa-lock' : 'fa-solid fa-file-invoice-dollar'}></i>
            </div>
            {feesLocked ? (
              <span className="text-[11px] font-bold text-amber-800 bg-amber-100 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                <i className="fa-solid fa-lock text-[10px]"></i>
                <span>{isEn ? 'Pro Module' : 'प्रो मॉड्यूल'}</span>
              </span>
            ) : (
              <span className="text-[11px] font-bold text-[#047857] bg-[#d1fae5] px-2.5 py-0.5 rounded-full">
                {isEn ? '₹ Accounts Live' : '₹ खाते लाइव'}
              </span>
            )}
          </div>

          <div className="mt-3.5">
            <span className={`text-[11px] font-bold block ${feesLocked ? 'text-slate-600' : 'text-[#065f46]'}`}>
              {isEn ? 'Fees Overview' : 'शुल्क सारांश'}
            </span>
            {feesLocked ? (
              <div className="mt-1.5 text-xs text-slate-600 font-semibold leading-relaxed">
                {isEn
                  ? 'Activate the Pro plan to unlock fee collection, digital receipts, and dues CRM.'
                  : 'फीस संग्रह, डिजिटल रसीदें व बकाया CRM अनलॉक करने के लिए प्रो प्लान सक्रिय करें।'}
              </div>
            ) : (
              <>
                <div className="flex items-baseline gap-2 mt-1 tabular-nums">
                  <span className="text-xl sm:text-2xl font-extrabold tracking-tight text-[#047857]">
                    {loadingFees ? '...' : `₹${formatIndianCurrency(schoolFeeTotals.totalCollected)}`}
                  </span>
                  <span className="text-[11px] text-[#059669] font-semibold">
                    {isEn ? 'Collected' : 'जमा'}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-700 font-medium flex items-center gap-1.5 flex-wrap tabular-nums">
                  <span className="text-[#e11d48] font-bold">₹{formatIndianCurrency(totalPendingAmount)}</span>
                  <span>{isEn ? 'Pending' : 'बकाया'}</span>
                  <span className="text-[10px] font-bold text-slate-500">
                    {isEn
                      ? `(till ${monthTriggerSummary.sessionRangeLabel} · ${monthTriggerSummary.pendingStudentsCount} students)`
                      : `(${monthTriggerSummary.sessionRangeLabel} तक · ${monthTriggerSummary.pendingStudentsCount} छात्र)`}
                  </span>
                  {schoolFeeTotals.totalAdvance > 0 && (
                    <span className="text-[#4f46e5] font-bold text-[11px]">
                      · ₹{formatIndianCurrency(schoolFeeTotals.totalAdvance)} {isEn ? 'Advance' : 'अग्रिम'}
                    </span>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] font-bold tabular-nums">
                  <span className="text-indigo-900 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                    {isEn
                      ? `${monthTriggerSummary.currentMonthShort} Due: ${monthTriggerSummary.triggeredStudentsCount} students (₹${formatIndianCurrency(monthTriggerSummary.totalTriggeredAmount)})`
                      : `${monthTriggerSummary.currentMonthShort} ट्रिगर: ${monthTriggerSummary.triggeredStudentsCount} छात्र (₹${formatIndianCurrency(monthTriggerSummary.totalTriggeredAmount)})`}
                  </span>
                  <span className="text-rose-800 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md">
                    {isEn
                      ? `₹0 Paid: ${monthTriggerSummary.neverPaidCount} students`
                      : `₹0 जमा: ${monthTriggerSummary.neverPaidCount} छात्र`}
                  </span>
                  <span className="text-[#b45309] bg-[#fef3c7] px-2 py-0.5 rounded-md">
                    {isEn
                      ? `Waived: ${waivedSummary.totalWaivedStudents} (₹${formatIndianCurrency(waivedSummary.totalWaivedAmountTillDate)})`
                      : `माफी: ${waivedSummary.totalWaivedStudents} (₹${formatIndianCurrency(waivedSummary.totalWaivedAmountTillDate)})`}
                  </span>
                </div>
              </>
            )}
          </div>

          <div
            className={`mt-3.5 pt-2.5 border-t flex items-center justify-between text-xs font-bold ${
              feesLocked
                ? 'border-slate-200 text-amber-800'
                : 'border-[#d1fae5] text-[#059669] group-hover:text-[#047857]'
            }`}
          >
            <span>
              {feesLocked
                ? (isEn ? 'View Unlock / Upgrade' : 'अनलॉक / अपग्रेड देखें')
                : (isEn ? 'Collected vs Pending' : 'जमा बनाम बकाया')}
            </span>
            <i className={`fa-solid ${feesLocked ? 'fa-lock' : 'fa-arrow-right group-hover:translate-x-0.5 transition-transform'} text-[11px]`}></i>
          </div>
        </button>

        {/* CARD 3: ATTENDANCE OVERVIEW (TODAY'S PRESENT vs ABSENT %) */}
        <button
          type="button"
          id="manager-card-attendance-overview"
          onClick={() => setActiveModal('attendanceOverview')}
          className="group relative bg-gradient-to-br from-[#ffffff] to-[#f0fdfa] p-4.5 rounded-2xl shadow-sm hover:shadow-xl border border-[#99f6e4] border-t-4 border-t-[#0d9488] transition-all text-left cursor-pointer flex flex-col justify-between hover:-translate-y-0.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#0d9488] to-[#06b6d4] text-white shadow-md shadow-teal-500/25 flex items-center justify-center text-lg font-bold group-hover:scale-105 transition-transform">
              <i className="fa-solid fa-chart-pie"></i>
            </div>
            <span className="text-[11px] font-bold text-[#0f766e] bg-[#ccfbf1] px-2.5 py-0.5 rounded-full tabular-nums">
              {todayDmy}
            </span>
          </div>

          <div className="mt-3.5">
            <span className="text-[11px] font-bold text-[#115e59] block">
              {isEn ? 'Attendance Overview' : 'उपस्थिति दर'}
            </span>
            {loadingBehavior ? (
              <div className="text-xl font-bold text-slate-400 mt-1">...</div>
            ) : (
              <>
                <div className="flex items-baseline justify-between gap-2 mt-1 tabular-nums">
                  <div>
                    <span className="text-2xl sm:text-[26px] font-extrabold tracking-tight text-[#047857]">
                      {todayAttendanceOverview.presentPercent}%
                    </span>
                    <span className="text-[11px] font-bold text-[#059669] ml-1">
                      {isEn ? 'Present' : 'उपस्थित'}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-sm sm:text-base font-extrabold text-[#e11d48]">
                      {todayAttendanceOverview.absentPercent}%
                    </span>
                    <span className="text-[11px] font-semibold text-[#e11d48] ml-1">
                      {isEn ? 'Absent' : 'अनुपस्थित'}
                    </span>
                  </div>
                </div>

                {/* Split Percentage Bar */}
                <div
                  className="mt-2 h-2.5 w-full bg-[#e2e8f0] rounded-full overflow-hidden flex"
                  aria-label={`Present ${todayAttendanceOverview.presentPercent}%, Absent ${todayAttendanceOverview.absentPercent}%`}
                >
                  {todayAttendanceOverview.markedCount > 0 && (
                    <>
                      <div
                        className="bg-[#10b981] h-full transition-all duration-300"
                        style={{ width: `${todayAttendanceOverview.presentPercent}%` }}
                      />
                      <div
                        className="bg-[#f43f5e] h-full transition-all duration-300"
                        style={{ width: `${todayAttendanceOverview.absentPercent}%` }}
                      />
                    </>
                  )}
                </div>

                <div className="mt-1.5 text-[11px] text-slate-600 font-semibold tabular-nums">
                  {todayAttendanceOverview.markedCount > 0 ? (
                    <span>
                      {isEn
                        ? `${todayAttendanceOverview.presentCount} P · ${todayAttendanceOverview.absentCount} A (${todayAttendanceOverview.markedCount}/${totalStudentsCount} Marked)`
                        : `${todayAttendanceOverview.presentCount} उप. · ${todayAttendanceOverview.absentCount} अनु. (${todayAttendanceOverview.markedCount}/${totalStudentsCount} दर्ज)`}
                    </span>
                  ) : (
                    <span>
                      {isEn
                        ? `Attendance not marked today (${totalStudentsCount} students)`
                        : `आज की हाजिरी अभी दर्ज नहीं (${totalStudentsCount} छात्र)`}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="mt-3.5 pt-2.5 border-t border-[#ccfbf1] flex items-center justify-between text-xs text-[#0d9488] font-bold group-hover:text-[#0f766e]">
            <span>{isEn ? 'Class-wise Present %' : 'कक्षावार उपस्थिति %'}</span>
            <i className="fa-solid fa-arrow-right text-[11px] group-hover:translate-x-0.5 transition-transform"></i>
          </div>
        </button>

        {/* CARD 4: ABSENT STUDENTS TODAY */}
        <button
          type="button"
          id="manager-card-absent-today"
          onClick={() => setActiveModal('absentToday')}
          className="group relative bg-gradient-to-br from-[#ffffff] to-[#fff1f2] p-4.5 rounded-2xl shadow-sm hover:shadow-xl border border-[#fecdd3] border-t-4 border-t-[#e11d48] transition-all text-left cursor-pointer flex flex-col justify-between hover:-translate-y-0.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#e11d48] to-[#f43f5e] text-white shadow-md shadow-rose-500/25 flex items-center justify-center text-lg font-bold group-hover:scale-105 transition-transform">
              <i className="fa-solid fa-user-xmark"></i>
            </div>
            <span className="text-[11px] font-bold text-[#be123c] bg-[#ffe4e6] px-2.5 py-0.5 rounded-full">
              {isEn ? "Today's Absentees" : 'आज अनुपस्थित'}
            </span>
          </div>

          <div className="mt-3.5">
            <span className="text-[11px] font-bold text-[#9f1239] block">
              {isEn ? 'Absent Students' : 'अनुपस्थित छात्र'}
            </span>
            <div className="flex items-baseline gap-2 mt-1 tabular-nums">
              <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#e11d48]">
                {loadingBehavior ? '...' : effectiveAbsentCount}
              </span>
              <span className="text-xs text-[#be123c] font-semibold">
                {todayAttendanceRecords.length > 0
                  ? (isEn ? 'Marked Today' : 'आज दर्ज')
                  : (isEn ? 'Recent' : 'हालिया')}
              </span>
            </div>
            {!loadingBehavior && continuousAbsentSummary.twoPlusCount > 0 && (
              <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black bg-amber-100 text-amber-950 border border-amber-300">
                <span>
                  {continuousAbsentSummary.fourPlusCount > 0
                    ? (isEn
                        ? `${continuousAbsentSummary.fourPlusCount} absent 4+ days straight`
                        : `${continuousAbsentSummary.fourPlusCount} छात्र 4+ दिन से लगातार अनुपस्थित`)
                    : (isEn
                        ? `${continuousAbsentSummary.twoPlusCount} absent 2+ days straight`
                        : `${continuousAbsentSummary.twoPlusCount} छात्र 2+ दिन से लगातार अनुपस्थित`)}
                </span>
              </div>
            )}
          </div>

          <div className="mt-3.5 pt-2.5 border-t border-[#ffe4e6] flex items-center justify-between text-xs text-[#e11d48] font-bold group-hover:text-[#be123c]">
            <span>{isEn ? 'View & Call Parents' : 'देखें व अभिभावक को कॉल करें'}</span>
            <i className="fa-solid fa-arrow-right text-[11px] group-hover:translate-x-0.5 transition-transform"></i>
          </div>
        </button>

        {/* CARD 5: FAULTY BEHAVIOUR STUDENTS */}
        <button
          type="button"
          id="manager-card-faulty-behavior"
          onClick={() => setActiveModal('faultyBehavior')}
          className="group relative bg-gradient-to-br from-[#ffffff] to-[#fffbeb] p-4.5 rounded-2xl shadow-sm hover:shadow-xl border border-[#fde68a] border-t-4 border-t-[#f59e0b] transition-all text-left cursor-pointer flex flex-col justify-between hover:-translate-y-0.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#f59e0b] to-[#ea580c] text-white shadow-md shadow-amber-500/25 flex items-center justify-center text-lg font-bold group-hover:scale-105 transition-transform">
              <i className="fa-solid fa-triangle-exclamation"></i>
            </div>
            <span className="text-[11px] font-bold text-[#b45309] bg-[#fef3c7] px-2.5 py-0.5 rounded-full">
              {isEn ? 'Requires Caution' : 'सावधानी आवश्यक'}
            </span>
          </div>

          <div className="mt-3.5">
            <span className="text-[11px] font-bold text-[#92400e] block">
              {isEn ? 'Faulty Behaviour' : 'आचरण व अनुशासन'}
            </span>
            <div className="flex items-baseline gap-2 mt-1 tabular-nums">
              <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#d97706]">
                {loadingBehavior ? '...' : faultyRecent7dStudentCount}
              </span>
              <span className="text-xs text-[#b45309] font-semibold">
                {isEn ? 'Active (7 Days)' : 'सक्रिय (7 दिन)'}
                {faultyAllUnresolvedStudentCount > faultyRecent7dStudentCount
                  ? ` · ${faultyAllUnresolvedStudentCount} ${isEn ? 'All' : 'कुल'}`
                  : ''}
              </span>
            </div>
          </div>

          <div className="mt-3.5 pt-2.5 border-t border-[#fef3c7] flex items-center justify-between text-xs text-[#d97706] font-bold group-hover:text-[#b45309]">
            <span>{isEn ? 'Action Required' : 'कार्रवाई आवश्यक'}</span>
            <i className="fa-solid fa-arrow-right text-[11px] group-hover:translate-x-0.5 transition-transform"></i>
          </div>
        </button>
      </div>

      {/* ========================================================================= */}
      {/* INTERACTIVE FULL-SCREEN / RESPONSIVE SLIDE-OVER MODALS                    */}
      {/* ========================================================================= */}
      {activeModal && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[110] overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-start justify-center p-2.5 sm:p-5 animate-fadeIn"
          onClick={() => setActiveModal(null)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] my-auto flex flex-col overflow-hidden animate-scaleUp text-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            {/* MODAL HEADER */}
            <div className="px-5 py-4 bg-gradient-to-r from-[#1e3a8a] via-[#312e81] to-[#4338ca] text-white flex items-center justify-between gap-4 border-b-4 border-[#fbbf24] shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#fbbf24] to-[#f97316] text-[#0f172a] flex items-center justify-center text-lg font-black shrink-0 shadow-sm">
                  {activeModal === 'totalStudents' && <i className="fa-solid fa-users"></i>}
                  {activeModal === 'feesOverview' && <i className="fa-solid fa-file-invoice-dollar"></i>}
                  {activeModal === 'attendanceOverview' && <i className="fa-solid fa-chart-pie"></i>}
                  {activeModal === 'absentToday' && <i className="fa-solid fa-user-xmark"></i>}
                  {activeModal === 'faultyBehavior' && <i className="fa-solid fa-triangle-exclamation"></i>}
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-extrabold text-white">
                    {activeModal === 'totalStudents' && (isEn ? 'Enrolled Students Directory' : 'कुल नामांकित छात्र सूची')}
                    {activeModal === 'feesOverview' && (isEn ? 'School Fees Overview' : 'स्कूल फीस सारांश')}
                    {activeModal === 'attendanceOverview' && (isEn ? "Today's Attendance Overview" : 'आज की कक्षावार उपस्थिति')}
                    {activeModal === 'absentToday' && (isEn ? 'Absent Students Today' : 'आज अनुपस्थित छात्र')}
                    {activeModal === 'faultyBehavior' && (isEn ? 'Faulty Behaviour & Caution Records' : 'आचरण व अनुशासन रिकॉर्ड')}
                  </h3>
                  <p className="text-xs text-[#fde68a] font-medium tabular-nums">
                    {activeModal === 'totalStudents' && (isEn
                      ? `Total ${students.length} students enrolled across ${activeClassCount} classes`
                      : `${activeClassCount} कक्षाओं में कुल ${students.length} छात्र नामांकित`)}
                    {activeModal === 'feesOverview' && (isEn
                      ? `Collected ₹${formatIndianCurrency(totalCollectedThisMonth)} · Pending ₹${formatIndianCurrency(totalPendingAmount)}`
                      : `जमा ₹${formatIndianCurrency(totalCollectedThisMonth)} · बकाया ₹${formatIndianCurrency(totalPendingAmount)}`)}
                    {activeModal === 'attendanceOverview' && (isEn
                      ? `${todayDmy} · Present ${todayAttendanceOverview.presentPercent}% vs Absent ${todayAttendanceOverview.absentPercent}% (${todayAttendanceOverview.markedCount}/${totalStudentsCount} Marked)`
                      : `${todayDmy} · उपस्थित ${todayAttendanceOverview.presentPercent}% बनाम अनुपस्थित ${todayAttendanceOverview.absentPercent}% (${todayAttendanceOverview.markedCount}/${totalStudentsCount} दर्ज)`)}
                    {activeModal === 'absentToday' && (isEn
                      ? `${effectiveAbsentCount} students absent · Call parents directly`
                      : `${effectiveAbsentCount} छात्र अनुपस्थित · अभिभावकों को सीधे कॉल करें`)}
                    {activeModal === 'faultyBehavior' && (isEn
                      ? `${filteredFaultyGroupedStudents.length} students (${
                          faultyDateWindow === 'today'
                            ? 'Today'
                            : faultyDateWindow === '7d'
                            ? 'Last 7 Days'
                            : faultyDateWindow === '30d'
                            ? 'Last 30 Days'
                            : 'All Dates'
                        }) · Genuine behaviour records only`
                      : `${filteredFaultyGroupedStudents.length} छात्र (${
                          faultyDateWindow === 'today'
                            ? 'आज'
                            : faultyDateWindow === '7d'
                            ? 'पिछले 7 दिन'
                            : faultyDateWindow === '30d'
                            ? 'पिछले 30 दिन'
                            : 'सभी तारीखें'
                        }) · केवल वास्तविक आचरण व अनुशासन`)}
                  </p>
                </div>
              </div>

              {/* Close Button */}
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                title={isEn ? 'Close' : 'बंद करें'}
                aria-label={isEn ? 'Close Modal' : 'मोडल बंद करें'}
              >
                <i className="fa-solid fa-xmark text-base"></i>
              </button>
            </div>

            {/* SEARCH & FILTER CONTROLS */}
            <div className="p-3 sm:p-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 shrink-0">
              <div className="relative flex-1">
                <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={isEn ? 'Search student name, roll, class, or phone...' : 'छात्र का नाम, रोल नंबर, कक्षा या फ़ोन से खोजें...'}
                  className="w-full pl-9 pr-8 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
                  >
                    ✕
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value)}
                  className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="all">{isEn ? 'All Classes' : 'सभी कक्षाएं'}</option>
                  {classOptions.map((c) => (
                    <option key={c} value={c}>
                      {isEn ? `Class ${getClassName(c)}` : `कक्षा ${getClassName(c)}`}
                    </option>
                  ))}
                </select>

                {/* Quick Add Student button inside Total Students Modal */}
                {activeModal === 'totalStudents' && onOpenAddStudent && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveModal(null);
                      onOpenAddStudent();
                    }}
                    className="px-3 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors shrink-0"
                    title={isEn ? 'Add New Student' : 'नया छात्र जोड़ें'}
                  >
                    <i className="fa-solid fa-user-plus text-[11px]"></i>
                    <span className="hidden sm:inline">{isEn ? 'Add Student' : 'नया छात्र जोड़ें'}</span>
                  </button>
                )}

                {/* Sub-tabs for Fees Modal */}
                {activeModal === 'feesOverview' && (
                  <div className="flex flex-wrap bg-slate-200/80 p-0.5 rounded-xl text-xs font-bold shrink-0 gap-0.5">
                    <button
                      type="button"
                      onClick={() => setFeeTab('collected')}
                      className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${
                        feeTab === 'collected'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      {isEn ? `Collected (${filteredCollectedFees.length})` : `जमा (${filteredCollectedFees.length})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFeeTab('pending')}
                      className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${
                        feeTab === 'pending'
                          ? 'bg-rose-600 text-white shadow-xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      {isEn ? `Pending (${filteredPendingFees.length})` : `बकाया (${filteredPendingFees.length})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFeeTab('neverPaid')}
                      className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${
                        feeTab === 'neverPaid'
                          ? 'bg-red-800 text-white shadow-xs'
                          : 'text-red-800 bg-red-50/70 hover:bg-red-100'
                      }`}
                      title={isEn ? 'Students with ₹0 collected this session' : 'वे छात्र जिनकी पूरे सत्र में अभी तक ₹0 फीस जमा हुई है'}
                    >
                      {isEn ? `₹0 Paid (${filteredNeverPaidFees.length})` : `₹0 जमा (${filteredNeverPaidFees.length})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFeeTab('waived')}
                      className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${
                        feeTab === 'waived'
                          ? 'bg-amber-500 text-slate-950 shadow-xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      {isEn ? `Waived (${filteredWaivedStudents.length})` : `माफी (${filteredWaivedStudents.length})`}
                    </button>
                  </div>
                )}

                {/* Sub-tabs for Absentees Modal if attendance logged on multiple dates */}
                {activeModal === 'absentToday' && latestRecordedDate && (
                  <div className="flex bg-slate-200/80 p-0.5 rounded-xl text-xs font-bold shrink-0">
                    <button
                      type="button"
                      onClick={() => setAttendanceDateTab('today')}
                      className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                        attendanceDateTab === 'today'
                          ? 'bg-blue-900 text-white shadow-xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      {isEn ? 'Today' : 'आज'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAttendanceDateTab('recent')}
                      className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                        attendanceDateTab === 'recent'
                          ? 'bg-blue-900 text-white shadow-xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      {isEn ? `Recent (${latestRecordedDate})` : `हालिया (${latestRecordedDate})`}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* MODAL BODY (SCROLLABLE LIST) */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {/* ================================================================= */}
              {/* MODAL 1: TOTAL ENROLLED STUDENTS LIST                             */}
              {/* ================================================================= */}
              {activeModal === 'totalStudents' && (
                <>
                  {/* Google Sheet Sync Notice and Direct Access Banner */}
                  <div className="bg-gradient-to-r from-blue-50 via-indigo-50 to-emerald-50 border border-blue-200 p-3.5 rounded-2xl text-xs space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-blue-950 font-bold">
                        <i className="fa-solid fa-file-excel text-emerald-600 text-sm"></i>
                        <span>{isEn ? "Google Sheet ('Students' Tab) Live Status" : "Google Sheet ('Students' टैब) लाइव स्टेटस"}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {!isCleanTemplateMode() && (
                          <a
                            href="https://docs.google.com/spreadsheets/d/1AHQowKTK_xrPHTzH85nR3Hm3PsL6J5F7_KTZ7QytERU/edit"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1 bg-white hover:bg-slate-100 text-blue-900 border border-blue-300 rounded-lg font-bold text-[11px] shadow-2xs flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <i className="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                            <span>{isEn ? 'Open Google Sheet' : 'Google Sheet खोलें'}</span>
                          </a>
                        )}
                        {onOpenSyncSettings && (
                          <button
                            type="button"
                            onClick={onOpenSyncSettings}
                            className="px-2.5 py-1 bg-blue-900 hover:bg-blue-800 text-white rounded-lg font-bold text-[11px] shadow-2xs flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <i className="fa-solid fa-gear text-[10px]"></i>
                            <span>{isEn ? 'Sync Settings' : 'सिंक सेटिंग्स'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="text-[11px] text-slate-700 bg-white/70 p-2.5 rounded-xl border border-blue-100 leading-relaxed space-y-1">
                      {isEn ? (
                        <>
                          <div>💡 <strong>Note:</strong> All students are saved in the <strong>'Students'</strong> tab of the Google Sheet. (The first <em>'Student'</em> tab is for staff login.)</div>
                          <div className="text-slate-600 text-[10px]">
                            📌 Rows 2–5 contain earlier students, while newer entries may appear lower down due to blank formula rows. You can remove unwanted test students directly using the 🗑️ button.
                          </div>
                        </>
                      ) : (
                        <>
                          <div>💡 <strong>ध्यान दें:</strong> स्कूल के सभी छात्र गूगल शीट में नीचे दिए गए <strong>'Students'</strong> टैब में दर्ज होते हैं। (पहला <em>'Student'</em> टैब स्टाफ लॉगिन का है)।</div>
                          <div className="text-slate-600 text-[10px]">
                            📌 गूगल शीट में ऊपर 4 पुराने छात्र (Row 2-5) हैं, और नये छात्र खाली फॉर्मूला पंक्तियों के कारण नीचे (Row 995+) आ गए थे। आप यहाँ किसी भी अनावश्यक टेस्ट छात्र को 🗑️ (हटाएं) बटन से सीधे हटा सकते हैं।
                          </div>
                        </>
                      )}
                    </div>

                    {/* Unsynced Students Warning & Bulk Sync */}
                    {students.some((s: any) => s._isCustom && !s._sheetSynced) && (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 bg-amber-100/80 border border-amber-300 rounded-xl text-amber-950 font-medium">
                        <div className="flex items-center gap-2">
                          <i className="fa-solid fa-triangle-exclamation text-amber-600"></i>
                          <span>
                            {isEn
                              ? `${students.filter((s: any) => s._isCustom && !s._sheetSynced).length} student(s) are pending sync to Google Sheet.`
                              : `${students.filter((s: any) => s._isCustom && !s._sheetSynced).length} छात्र अभी Google Sheet में सिंक होना बाकी हैं।`}
                          </span>
                        </div>
                        {onSyncAllPending && (
                          <button
                            type="button"
                            onClick={async () => {
                              setSyncingAll(true);
                              setSyncNotice(null);
                              try {
                                await onSyncAllPending();
                                setSyncNotice(isEn ? '✅ Sync completed!' : '✅ सिंक प्रक्रिया पूर्ण हुई!');
                              } catch (e: any) {
                                setSyncNotice(isEn ? `⚠️ Error: ${e.message}` : `⚠️ एरर: ${e.message}`);
                              } finally {
                                setSyncingAll(false);
                                setTimeout(() => setSyncNotice(null), 5000);
                              }
                            }}
                            disabled={syncingAll}
                            className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold shadow-xs cursor-pointer transition-colors disabled:opacity-50 flex items-center gap-1.5 self-start sm:self-auto shrink-0"
                          >
                            <i className={`fa-solid fa-arrows-rotate ${syncingAll ? 'fa-spin' : ''}`}></i>
                            <span>
                              {syncingAll
                                ? isEn ? 'Syncing...' : 'सिंक हो रहा...'
                                : isEn ? 'Sync All to Sheet' : 'सभी को Sheet में सिंक करें'}
                            </span>
                          </button>
                        )}
                      </div>
                    )}

                    {/* Temporary Notification Alert */}
                    {syncNotice && (() => {
                      const isErr = syncNotice.includes('⚠️') || syncNotice.includes('एरर') || syncNotice.includes('Error') || syncNotice.includes('नहीं हो सका') || syncNotice.includes('failed');
                      return (
                        <div
                          className={`p-2.5 rounded-xl text-xs font-bold flex items-start gap-2 border ${
                            isErr
                              ? 'bg-rose-50 border-rose-300 text-rose-900'
                              : 'bg-emerald-100 border-emerald-300 text-emerald-900'
                          }`}
                        >
                          <i
                            className={`fa-solid mt-0.5 shrink-0 ${
                              isErr
                                ? 'fa-triangle-exclamation text-rose-600'
                                : 'fa-circle-check text-emerald-600'
                            }`}
                          ></i>
                          <span className="break-words min-w-0">{syncNotice}</span>
                        </div>
                      );
                    })()}
                  </div>

                  {filteredAllStudents.length === 0 ? (
                    <div className="text-center py-12 text-slate-400">
                      <i className="fa-solid fa-user-slash text-4xl mb-3"></i>
                      <p className="font-semibold text-sm">{isEn ? 'No students found' : 'कोई छात्र नहीं मिला'}</p>
                      <p className="text-xs mt-1">{isEn ? 'Try changing the search term or class filter.' : 'खोज शब्द या कक्षा फ़िल्टर बदलें।'}</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {filteredAllStudents.map((st) => {
                        const phone = getStudentPhone(st);
                        const bal = feeBalances[String(st.Student_ID || '').toLowerCase()] ?? Number(st.Balance_Amount || 0);
                        const isCustom = Boolean((st as any)._isCustom);
                        const isSheetSynced = Boolean((st as any)._sheetSynced);
                        const isSyncingThis = syncingStudentId === st.Student_ID;

                        return (
                          <div
                            key={st.Student_ID}
                            className="bg-white p-3.5 rounded-2xl border border-slate-200 hover:border-blue-300 hover:shadow-xs transition-all flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <StudentAvatar
                                student={st}
                                photoUrl={getStudentPhoto(st)}
                                size="md"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <h4 className="font-extrabold text-sm text-slate-900 truncate">
                                    {st.Student_Name}
                                  </h4>
                                  <span className="text-[10px] font-bold px-1.5 py-0.2 bg-blue-100 text-blue-900 rounded">
                                    {isEn ? 'Class' : 'कक्षा'} {getClassName(st.Class)}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                                  <span>{isEn ? 'Roll' : 'रोल'}: {st.Roll_Number || 'N/A'}</span>
                                  <span>•</span>
                                  <span>ID: {st.Student_ID}</span>
                                </div>
                                {bal > 0 && (
                                  <div className="text-[10px] text-rose-600 font-semibold mt-0.5">
                                    {isEn ? 'Due' : 'बकाया'}: ₹{formatIndianCurrency(bal)}
                                  </div>
                                )}

                                {/* Google Sheet Sync Badges for Custom Added Students */}
                                {isCustom && (
                                  <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                    {isSheetSynced ? (
                                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                                        <i className="fa-solid fa-cloud-arrow-up text-emerald-600 text-[9px]"></i>
                                        <span>{isEn ? 'Sheet Synced ✓' : 'Sheet सिंक ✓'}</span>
                                      </span>
                                    ) : (
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-full inline-flex items-center gap-1 whitespace-nowrap">
                                          <i className="fa-solid fa-clock text-[9px] shrink-0"></i>
                                          <span>{isEn ? 'Sheet Sync Pending' : 'Sheet सिंक लंबित'}</span>
                                        </span>
                                        {onSyncStudent && (
                                          <button
                                            type="button"
                                            onClick={async () => {
                                              setSyncingStudentId(st.Student_ID);
                                              setSyncNotice(null);
                                              try {
                                                const res = await onSyncStudent(st);
                                                if (res.success) {
                                                  setSyncNotice(
                                                    isEn
                                                      ? `✅ ${st.Student_Name} saved to Google Sheet ('Students' tab)!`
                                                      : `✅ ${st.Student_Name} Google Sheet ('Students' टैब) में सुरक्षित हो गया!`
                                                  );
                                                } else {
                                                  const errText = String(res.error || (isEn ? 'Check Apps Script URL' : 'Apps Script URL जाँचें'));
                                                  const hint = errText.toLowerCase().includes('service error')
                                                    ? isEn
                                                      ? ' (Temporary Google Sheet server issue or heavy rows/photos — please retry in 1 minute)'
                                                      : ' (Google Sheet सर्वर की अस्थायी दिक्कत है या फ़ोटो/खाली पंक्तियाँ भारी हैं — 1 मिनट बाद दोबारा प्रयास करें)'
                                                    : '';
                                                  setSyncNotice(isEn ? `⚠️ Sync failed: ${errText}${hint}` : `⚠️ सिंक नहीं हो सका: ${errText}${hint}`);
                                                }
                                              } catch (e: any) {
                                                setSyncNotice(isEn ? `⚠️ Error: ${e.message}` : `⚠️ एरर: ${e.message}`);
                                              } finally {
                                                setSyncingStudentId(null);
                                                setTimeout(() => setSyncNotice(null), 8000);
                                              }
                                            }}
                                            disabled={isSyncingThis}
                                            className="text-[10px] font-bold text-blue-900 hover:text-white bg-blue-100 hover:bg-blue-700 border border-blue-300 px-2.5 py-0.5 rounded-full transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                                            title={isEn ? 'Add to Google Sheet now' : 'Google Sheet में अभी जोड़ें'}
                                          >
                                            <i className={`fa-solid fa-arrows-rotate text-[9px] shrink-0 ${isSyncingThis ? 'fa-spin' : ''}`}></i>
                                            <span>{isSyncingThis ? (isEn ? 'Syncing...' : 'सिंक...') : (isEn ? 'Add to Sheet' : 'Sheet में जोड़ें')}</span>
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Action Buttons */}
                            <div className="flex items-center gap-2 shrink-0">
                              {phone ? (
                                <a
                                  href={`tel:${phone}`}
                                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
                                  title={isEn ? `Call: ${phone}` : `कॉल करें: ${phone}`}
                                >
                                  <i className="fa-solid fa-phone text-[10px]"></i>
                                  <span className="hidden sm:inline">{isEn ? 'Call Parent' : 'कॉल करें'}</span>
                                </a>
                              ) : (
                                <span className="text-[10px] text-slate-400 bg-slate-100 px-2 py-1 rounded-lg">
                                  {isEn ? 'No Phone' : 'फ़ोन नहीं'}
                                </span>
                              )}

                              {onSelectStudent && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onSelectStudent(st);
                                    setActiveModal(null);
                                  }}
                                  className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                                  title={isEn ? 'View Profile' : 'प्रोफ़ाइल देखें'}
                                >
                                  <i className="fa-solid fa-eye"></i>
                                </button>
                              )}

                              {(onRequestDeleteStudent || onDeleteStudent) && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (onRequestDeleteStudent) {
                                      onRequestDeleteStudent(st);
                                    } else if (onDeleteStudent) {
                                      setSyncNotice(isEn ? `Removing student ${st.Student_Name}...` : `छात्र ${st.Student_Name} को हटाया जा रहा है...`);
                                      try {
                                        await onDeleteStudent(st.Student_ID, st.Student_Name || '');
                                        setSyncNotice(isEn ? `✅ Student "${st.Student_Name}" removed successfully!` : `✅ छात्र "${st.Student_Name}" को सफलतापूर्वक हटा दिया गया!`);
                                      } catch (e: any) {
                                        setSyncNotice(isEn ? `⚠️ Error: ${e.message}` : `⚠️ एरर: ${e.message}`);
                                      } finally {
                                        setTimeout(() => setSyncNotice(null), 4000);
                                      }
                                    }
                                  }}
                                  className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-600 border border-rose-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                                  title={isEn ? 'Delete Student' : 'छात्र हटाएं'}
                                >
                                  <i className="fa-solid fa-trash-can"></i>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {/* ================================================================= */}
              {/* MODAL 2: FEES OVERVIEW (COLLECTED HISTORY vs PENDING FEES)        */}
              {/* ================================================================= */}
              {activeModal === 'feesOverview' && (
                <>
                  {/* Current-Month Triggered Fee & Zero-Paid Quick Summary Strip (all 4 cards clickable) */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                    <button
                      type="button"
                      onClick={() => setFeeTab('monthTriggered')}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        feeTab === 'monthTriggered'
                          ? 'bg-indigo-700 border-indigo-800 text-white shadow-sm'
                          : 'bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-950'
                      }`}
                    >
                      <div className={`text-[10px] font-bold uppercase ${feeTab === 'monthTriggered' ? 'text-indigo-100' : 'text-indigo-800'}`}>
                        📅 {monthTriggerSummary.currentMonthName} {isEn ? 'Triggered →' : 'ट्रिगर →'}
                      </div>
                      <div className="text-sm font-black mt-0.5">
                        ₹{formatIndianCurrency(monthTriggerSummary.totalTriggeredAmount)}
                      </div>
                      <div className={`text-[10px] font-semibold ${feeTab === 'monthTriggered' ? 'text-indigo-100' : 'text-indigo-700'}`}>
                        {isEn
                          ? `${monthTriggerSummary.triggeredStudentsCount} active student(s)`
                          : `${monthTriggerSummary.triggeredStudentsCount} सक्रिय छात्र`}
                        {monthTriggerSummary.waivedStudentsCount > 0
                          ? isEn
                            ? ` (${monthTriggerSummary.waivedStudentsCount} waived)`
                            : ` (${monthTriggerSummary.waivedStudentsCount} माफ)`
                          : ''}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFeeTab('monthCollected')}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        feeTab === 'monthCollected'
                          ? 'bg-emerald-700 border-emerald-800 text-white shadow-sm'
                          : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-950'
                      }`}
                    >
                      <div className={`text-[10px] font-bold uppercase ${feeTab === 'monthCollected' ? 'text-emerald-100' : 'text-emerald-800'}`}>
                        ✓ {monthTriggerSummary.currentMonthShort} {isEn ? 'Collected →' : 'जमा (ट्रिगर) →'}
                      </div>
                      <div className="text-sm font-black mt-0.5">
                        ₹{formatIndianCurrency(monthTriggerSummary.collectedThisMonthFromTrigger)}
                      </div>
                      <div className={`text-[10px] font-semibold ${feeTab === 'monthCollected' ? 'text-emerald-100' : 'text-emerald-700'}`}>
                        {isEn
                          ? `${monthTriggerSummary.paidThisMonthCount} fully paid`
                          : `${monthTriggerSummary.paidThisMonthCount} छात्र पूर्ण जमा`}
                        {monthTriggerSummary.partialThisMonthCount > 0
                          ? isEn
                            ? ` · ${monthTriggerSummary.partialThisMonthCount} partial`
                            : ` · ${monthTriggerSummary.partialThisMonthCount} आंशिक`
                          : ''}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFeeTab('monthPending')}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        feeTab === 'monthPending'
                          ? 'bg-amber-600 border-amber-700 text-white shadow-sm'
                          : 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-950'
                      }`}
                    >
                      <div className={`text-[10px] font-bold uppercase ${feeTab === 'monthPending' ? 'text-amber-100' : 'text-amber-800'}`}>
                        ⏳ {monthTriggerSummary.currentMonthShort} {isEn ? 'Pending →' : 'बाकी (ट्रिगर) →'}
                      </div>
                      <div className="text-sm font-black mt-0.5">
                        ₹{formatIndianCurrency(monthTriggerSummary.pendingThisMonthFromTrigger)}
                      </div>
                      <div className={`text-[10px] font-semibold ${feeTab === 'monthPending' ? 'text-amber-100' : 'text-amber-800'}`}>
                        {isEn
                          ? `${monthTriggerSummary.pendingThisMonthCount} student(s) remaining`
                          : `${monthTriggerSummary.pendingThisMonthCount} छात्र शेष`}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFeeTab('neverPaid')}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        feeTab === 'neverPaid'
                          ? 'bg-red-800 border-red-900 text-white shadow-sm'
                          : 'bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-950'
                      }`}
                    >
                      <div className={`text-[10px] font-bold uppercase ${feeTab === 'neverPaid' ? 'text-rose-200' : 'text-rose-800'}`}>
                        {isEn ? '🚫 ₹0 Paid So Far →' : '🚫 अभी तक ₹0 जमा →'}
                      </div>
                      <div className="text-sm font-black mt-0.5">
                        {isEn
                          ? `${monthTriggerSummary.neverPaidCount} student(s)`
                          : `${monthTriggerSummary.neverPaidCount} छात्र`}
                      </div>
                      <div className={`text-[10px] font-semibold ${feeTab === 'neverPaid' ? 'text-rose-100' : 'text-rose-700'}`}>
                        {isEn ? 'Due' : 'बकाया'}: ₹{formatIndianCurrency(monthTriggerSummary.neverPaidTotalDue)}
                      </div>
                    </button>
                  </div>

                  {feeTab === 'collected' ? (
                    <div>
                      <div className="mb-3 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center justify-between">
                        <span>
                          <strong>{isEn ? 'Collected History:' : 'जमा शुल्क इतिहास:'}</strong>{' '}
                          {isEn ? 'Total' : 'कुल'} ₹{formatIndianCurrency(totalCollectedThisMonth)}
                        </span>
                        <span className="text-[11px] font-bold">
                          {isEn ? `${filteredCollectedFees.length} Receipts` : `${filteredCollectedFees.length} रसीदें`}
                        </span>
                      </div>

                      {filteredCollectedFees.length === 0 ? (
                        <div className="text-center py-12 text-slate-400">
                          <i className="fa-solid fa-receipt text-4xl mb-3"></i>
                          <p className="font-semibold text-sm">{isEn ? 'No receipts found' : 'कोई शुल्क रसीद नहीं मिली'}</p>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {filteredCollectedFees.map((f, idx) => {
                            const st = findStudent(f.Student_ID);
                            const phone = getStudentPhone(st);
                            const fallbackName = String((f as any).Student_Name || '').trim();
                            const displayName =
                              st?.Student_Name ||
                              fallbackName ||
                              `${isEn ? 'Student' : 'छात्र'} ${f.Student_ID}`;

                            return (
                              <div
                                key={f.Receipt_Number || idx}
                                className="bg-white p-3.5 rounded-2xl border border-slate-200 hover:border-emerald-300 hover:shadow-xs transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <StudentAvatar
                                    student={st}
                                    photoUrl={st ? getStudentPhoto(st) : ''}
                                    size="md"
                                  />
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <h4 className="font-extrabold text-sm text-slate-900">
                                        {displayName}
                                      </h4>
                                      {st?.Class ? (
                                        <span className="text-[10px] font-bold px-1.5 py-0.2 bg-blue-100 text-blue-900 rounded">
                                          {isEn ? 'Class' : 'कक्षा'} {getClassName(st.Class)}
                                        </span>
                                      ) : !st && (
                                        <span className="text-[10px] font-medium px-1.5 py-0.2 bg-slate-100 text-slate-500 rounded">
                                          {isEn ? 'ID not in active list' : 'सक्रिय सूची में नहीं'}
                                        </span>
                                      )}
                                      <span className="text-[10px] font-mono bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded">
                                        {isEn ? 'Receipt' : 'रसीद'}: {f.Receipt_Number || 'N/A'}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-1 flex-wrap">
                                      <span>{isEn ? 'Date' : 'तारीख'}: {formatReceiptDate(f.Date)}</span>
                                      <span>•</span>
                                      <span>{isEn ? 'Month' : 'महीना'}: {f.Month || 'N/A'}</span>
                                      <span>•</span>
                                      <span>{isEn ? 'Mode' : 'माध्यम'}: {f.Payment_Mode || (isEn ? 'Cash' : 'नकद')}</span>
                                      {f.Received_By && (
                                        <span>• {isEn ? 'Received By' : 'प्राप्तकर्ता'}: {f.Received_By}</span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                                  <div className="text-right">
                                    <div className="text-base font-black text-emerald-600">
                                      ₹{formatIndianCurrency(Number(f.Amount_Paid) || 0)}
                                    </div>
                                    <div className="text-[10px] text-slate-400 font-medium">
                                      {isEn ? 'Paid Successfully' : 'सफलतापूर्वक जमा'}
                                    </div>
                                  </div>

                                  {phone && (
                                    <a
                                      href={`tel:${phone}`}
                                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
                                      title={isEn ? `Call parent: ${phone}` : `अभिभावक को कॉल करें: ${phone}`}
                                    >
                                      <i className="fa-solid fa-phone text-[10px]"></i>
                                      <span className="hidden sm:inline">{isEn ? 'Call Parent' : 'कॉल करें'}</span>
                                    </a>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : feeTab === 'waived' ? (
                    <div className="space-y-3">
                      <div className="px-3.5 py-2.5 rounded-xl bg-blue-50 border border-blue-200 text-[11px] text-blue-950 flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {isEn ? (
                            <>
                              <strong>💾 Persistent Storage:</strong> Google Sheet (<strong>&apos;Fee_Waivers&apos;</strong> tab) + Server + Device Memory (2-way sync) • <strong>Rule:</strong> Only monthly tuition fee is ₹0 (excluded from pending dues) — admission, exam, books, transport, and other fees still apply.
                            </>
                          ) : (
                            <>
                              <strong>💾 स्थायी स्टोरेज:</strong> Google Sheet (<strong>&apos;Fee_Waivers&apos;</strong> टैब) + सर्वर + फोन मेमोरी (2-Way सिंक) • <strong>नियम:</strong> केवल मासिक ट्यूशन फीस ₹0 (बकाया में नहीं जुड़ेगी) — एडमिशन, एग्जाम, बुक्स, ऑटो आदि अन्य सभी फीस ली जाएंगी।
                            </>
                          )}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-xl">
                          <div className="text-[10px] font-bold text-amber-800 uppercase">
                            {isEn ? 'Total Tuition Waived Students' : 'कुल ट्यूशन माफी छात्र'}
                          </div>
                          <div className="text-lg font-black text-amber-950 tabular-nums">
                            {isEn
                              ? `${waivedSummary.totalWaivedStudents} students`
                              : `${waivedSummary.totalWaivedStudents} बच्चे`}
                          </div>
                        </div>
                        <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl">
                          <div className="text-[10px] font-bold text-emerald-800 uppercase">
                            {isEn ? 'Tuition Waived Till Date' : 'अब तक माफ ट्यूशन फीस'}
                          </div>
                          <div className="text-lg font-black text-emerald-900 tabular-nums">
                            ₹{formatIndianCurrency(waivedSummary.totalWaivedAmountTillDate)}
                          </div>
                          <div className="text-[10px] text-emerald-700">
                            {isEn
                              ? 'Monthly tuition only (admission/exam/books apply)'
                              : 'केवल मासिक ट्यूशन (एडमिशन/एग्जाम/बुक्स लागू)'}
                          </div>
                        </div>
                        <div className="px-3.5 py-2.5 bg-blue-50 border border-blue-200 rounded-xl">
                          <div className="text-[10px] font-bold text-blue-800 uppercase">
                            {isEn ? 'Full Session (12 mo) Tuition Waived' : 'पूरे सत्र (12 माह) ट्यूशन माफ'}
                          </div>
                          <div className="text-lg font-black text-blue-950 tabular-nums">
                            ₹{formatIndianCurrency(waivedSummary.totalAnnualWaivedAmount)}
                          </div>
                          {schoolFeeTotals.totalDiscounts > 0 && (
                            <div className="text-[10px] text-blue-700">
                              {isEn
                                ? `+ Receipt discounts: ₹${formatIndianCurrency(schoolFeeTotals.totalDiscounts)}`
                                : `+ रसीद छूट/रियायत: ₹${formatIndianCurrency(schoolFeeTotals.totalDiscounts)}`}
                            </div>
                          )}
                        </div>
                      </div>

                      {filteredWaivedStudents.length === 0 ? (
                        <div className="text-center py-10 text-slate-500 bg-slate-50 rounded-2xl border border-dashed border-slate-300">
                          <i className="fa-solid fa-hand-holding-heart text-3xl mb-2 text-amber-500"></i>
                          <p className="font-bold text-sm text-slate-700">
                            {isEn ? 'No fee-waived students found' : 'कोई फीस माफी छात्र नहीं मिला'}
                          </p>
                          <p className="text-xs mt-1 max-w-md mx-auto">
                            {isEn
                              ? 'To waive tuition fees for a student, edit the student profile or go to "Fee Collection & Accounts → Fee Waivers".'
                              : 'किसी बच्चे को ट्यूशन फीस माफी में जोड़ने के लिए छात्र प्रोफाइल एडिट करें या "फीस संग्रह और खाते → 🎁 फीस माफी" टैब में जाकर टैग करें।'}
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {filteredWaivedStudents.map((w) => (
                            <div
                              key={w.student.Student_ID}
                              className="bg-white p-3.5 rounded-2xl border border-amber-200 hover:shadow-xs transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <StudentAvatar
                                  student={w.student}
                                  photoUrl={getStudentPhoto(w.student)}
                                  size="md"
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <h4 className="font-extrabold text-sm text-slate-900">
                                      {w.student.Student_Name}
                                    </h4>
                                    <span className="text-[10px] font-bold px-1.5 py-0.2 bg-blue-100 text-blue-900 rounded">
                                      {isEn ? 'Class' : 'कक्षा'} {getClassName(w.student.Class)}
                                    </span>
                                    <span className="text-[10px] font-bold px-1.5 py-0.2 bg-amber-100 text-amber-900 border border-amber-300 rounded">
                                      {isEn ? 'Tuition Only Waived (₹0)' : 'केवल ट्यूशन माफ (₹0)'}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5 flex-wrap">
                                    <span>{isEn ? 'Father' : 'पिता'}: {w.student.Father_Name || 'N/A'}</span>
                                    <span>•</span>
                                    <span className="font-mono">ID: {w.student.Student_ID}</span>
                                    <span>•</span>
                                    <span>
                                      {isEn
                                        ? `Session: ${w.startMonth} → ${w.currentMonth} (${w.elapsedMonths} mo)`
                                        : `सत्र: ${w.startMonth} → ${w.currentMonth} (${w.elapsedMonths} माह)`}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-emerald-700 font-semibold mt-1 flex flex-wrap items-center gap-2">
                                    <span>
                                      {isEn
                                        ? `Monthly tuition ₹${formatIndianCurrency(w.monthlyTuitionRate)} × ${w.elapsedMonths} mo = ₹${formatIndianCurrency(w.tuitionWaivedTillDate)} waived`
                                        : `मासिक ट्यूशन ₹${formatIndianCurrency(w.monthlyTuitionRate)} × ${w.elapsedMonths} माह = ₹${formatIndianCurrency(w.tuitionWaivedTillDate)} माफ`}
                                    </span>
                                    {w.otherChargedFees > 0 && (
                                      <span className="text-slate-600">
                                        {isEn
                                          ? `• Other dues (admission/exam/books): ₹${formatIndianCurrency(w.otherChargedFees)}`
                                          : `• अन्य देय (एडमिशन/एग्जाम/बुक्स): ₹${formatIndianCurrency(w.otherChargedFees)}`}
                                        {w.remainingDueOnOtherFees > 0
                                          ? isEn
                                            ? ` (Due ₹${formatIndianCurrency(w.remainingDueOnOtherFees)})`
                                            : ` (शेष ₹${formatIndianCurrency(w.remainingDueOnOtherFees)})`
                                          : isEn
                                          ? ' (Fully Paid ✓)'
                                          : ' (पूर्ण चुकता ✓)'}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                                <div className="text-right">
                                  <div className="text-base font-black text-amber-700 tabular-nums">
                                    ₹{formatIndianCurrency(w.totalWaivedTillDate)} {isEn ? 'Waived' : 'माफ'}
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    {isEn ? 'Full session' : 'पूरा सत्र'}: ₹{formatIndianCurrency(w.annualWaivedTotal)}
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => tagStudentWaiver(w.student.Student_ID, false, '')}
                                  className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-[11px] font-bold cursor-pointer transition-colors"
                                  title={isEn ? 'Remove fee waiver tag from this student' : 'इस छात्र से फीस माफी टैग हटाएं'}
                                >
                                  {isEn ? 'Remove Waiver' : 'माफी हटाएं'}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : feeTab === 'monthTriggered' || feeTab === 'monthCollected' || feeTab === 'monthPending' ? (() => {
                    const isTriggeredTab = feeTab === 'monthTriggered';
                    const isMonthCollectedTab = feeTab === 'monthCollected';
                    const isMonthPendingTab = feeTab === 'monthPending';

                    const renderTriggerStudentRow = (
                      item: CurrentMonthFeeTriggerStudentItem,
                      variant: 'triggered' | 'paid' | 'partial' | 'pending' | 'waived'
                    ) => {
                      const { student, monthlyRate, currentMonthSettled, currentMonthDue, totalDue, totalPaid, waivedReason } = item;
                      const phone = getStudentPhone(student);
                      const alertKey = `fee_${student.Student_ID}`;
                      const isSent = Boolean(sentAlertIds[alertKey]);

                      const borderCls =
                        variant === 'paid'
                          ? 'hover:border-emerald-300'
                          : variant === 'partial'
                          ? 'hover:border-teal-300'
                          : variant === 'pending'
                          ? 'hover:border-amber-300'
                          : variant === 'waived'
                          ? 'bg-slate-50/70 border-slate-200'
                          : 'hover:border-indigo-300';

                      const amountDisplay =
                        variant === 'paid' || variant === 'partial'
                          ? currentMonthSettled
                          : variant === 'pending'
                          ? currentMonthDue
                          : monthlyRate;

                      const amountColor =
                        variant === 'paid'
                          ? 'text-emerald-600'
                          : variant === 'partial'
                          ? 'text-teal-700'
                          : variant === 'pending'
                          ? 'text-amber-700'
                          : variant === 'waived'
                          ? 'text-slate-500'
                          : 'text-indigo-700';

                      const amountLabel =
                        variant === 'paid'
                          ? isEn ? `${monthTriggerSummary.currentMonthShort} Paid` : `${monthTriggerSummary.currentMonthShort} पूर्ण जमा`
                          : variant === 'partial'
                          ? isEn ? `${monthTriggerSummary.currentMonthShort} Settled` : `${monthTriggerSummary.currentMonthShort} आंशिक जमा`
                          : variant === 'pending'
                          ? isEn ? `${monthTriggerSummary.currentMonthShort} Due` : `${monthTriggerSummary.currentMonthShort} बाकी`
                          : variant === 'waived'
                          ? isEn ? 'Waived' : 'माफ'
                          : isEn ? 'Monthly Fee' : 'मासिक फीस';

                      return (
                        <div
                          key={`${variant}-${student.Student_ID}`}
                          className={`bg-white p-3.5 rounded-2xl border border-slate-200 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${borderCls}`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <StudentAvatar
                              student={student}
                              photoUrl={getStudentPhoto(student)}
                              size="md"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h4 className="font-extrabold text-sm text-slate-900">
                                  {student.Student_Name || student.Student_ID}
                                </h4>
                                <span className="text-[10px] font-bold px-1.5 py-0.2 bg-blue-100 text-blue-900 rounded">
                                  {isEn ? 'Class' : 'कक्षा'} {getClassName(student.Class)}
                                </span>
                                {student.Roll_Number && (
                                  <span className="text-[10px] text-slate-500">
                                    {isEn ? 'Roll' : 'रोल'}: {student.Roll_Number}
                                  </span>
                                )}
                                {variant === 'paid' && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.2 bg-emerald-100 text-emerald-800 rounded">
                                    ✓ {isEn ? 'Fully Paid' : 'पूर्ण जमा'}
                                  </span>
                                )}
                                {variant === 'partial' && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.2 bg-teal-100 text-teal-800 rounded">
                                    {isEn ? `Partial (₹${formatIndianCurrency(currentMonthDue)} left)` : `आंशिक (₹${formatIndianCurrency(currentMonthDue)} शेष)`}
                                  </span>
                                )}
                                {variant === 'triggered' && item.status === 'paid' && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.2 bg-emerald-100 text-emerald-800 rounded">
                                    ✓ {isEn ? 'Paid' : 'जमा'}
                                  </span>
                                )}
                                {variant === 'triggered' && item.status === 'partial' && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.2 bg-teal-100 text-teal-800 rounded">
                                    {isEn ? 'Partial' : 'आंशिक'}
                                  </span>
                                )}
                                {variant === 'triggered' && item.status === 'pending' && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.2 bg-amber-100 text-amber-800 rounded">
                                    ⏳ {isEn ? 'Pending' : 'बाकी'}
                                  </span>
                                )}
                                {variant === 'waived' && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.2 bg-slate-200 text-slate-700 rounded">
                                    {waivedReason || (isEn ? 'Tuition Waived' : 'ट्यूशन माफ')}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-1 flex-wrap">
                                <span>{isEn ? 'Father' : 'पिता'}: {student.Father_Name || 'N/A'}</span>
                                <span>•</span>
                                <span>ID: {student.Student_ID}</span>
                                {variant !== 'waived' && (
                                  <>
                                    <span>•</span>
                                    <span>
                                      {isEn ? 'Session Paid' : 'सत्र जमा'}: ₹{formatIndianCurrency(totalPaid)}
                                    </span>
                                  </>
                                )}
                                {totalDue > 0 && variant !== 'waived' && (
                                  <>
                                    <span>•</span>
                                    <span className="text-rose-600 font-semibold">
                                      {isEn ? 'Total Due' : 'कुल बकाया'}: ₹{formatIndianCurrency(totalDue)}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                            <div className="text-right tabular-nums mr-1">
                              <div className={`text-base font-black ${amountColor}`}>
                                ₹{formatIndianCurrency(amountDisplay)}
                              </div>
                              <div className="text-[10px] text-slate-400 font-semibold">
                                {amountLabel}
                              </div>
                            </div>

                            {(variant === 'pending' || (variant === 'triggered' && item.status !== 'paid')) && (
                              <button
                                type="button"
                                onClick={() => {
                                  const msg = buildFeeDueReminderMessage({
                                    studentName: student.Student_Name || student.Student_ID,
                                    className: getClassName(student.Class),
                                    studentId: student.Student_ID,
                                    fatherName: student.Father_Name,
                                    pendingAmount: totalDue > 0 ? totalDue : currentMonthDue,
                                  });
                                  openWhatsappAlert(phone, msg, {
                                    alertType: 'Fee Due Reminder',
                                    recipientType: 'Parent',
                                    recipientId: student.Student_ID,
                                    recipientName: student.Student_Name || student.Student_ID,
                                    classOrRole: getClassName(student.Class),
                                    amount: totalDue > 0 ? totalDue : currentMonthDue,
                                    sentBy: 'Manager',
                                  });
                                  setSentAlertIds((prev) => ({ ...prev, [alertKey]: true }));
                                }}
                                className={`px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 shadow-xs transition-colors cursor-pointer ${
                                  isSent
                                    ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                }`}
                              >
                                <i className="fa-brands fa-whatsapp text-xs"></i>
                                <span>{isSent ? (isEn ? 'Sent' : 'भेजा ✓') : 'WA'}</span>
                              </button>
                            )}

                            {phone && (
                              <a
                                href={`tel:${phone}`}
                                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold flex items-center gap-1 shadow-xs transition-colors"
                                title={isEn ? `Call parent: ${phone}` : `अभिभावक को कॉल करें: ${phone}`}
                              >
                                <i className="fa-solid fa-phone text-[10px]"></i>
                                <span className="hidden sm:inline">{isEn ? 'Call' : 'कॉल'}</span>
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    };

                    const paidAmountSum = filteredMonthPaid.reduce((s, r) => s + r.currentMonthSettled, 0);
                    const partialAmountSum = filteredMonthPartial.reduce((s, r) => s + r.currentMonthSettled, 0);
                    const triggeredAmountSum = filteredMonthTriggered.reduce((s, r) => s + r.monthlyRate, 0);
                    const pendingAmountSum = filteredMonthPending.reduce((s, r) => s + r.currentMonthDue, 0);

                    return (
                      <div className="space-y-3">
                        <div
                          className={`px-3 py-2.5 border rounded-xl text-xs flex flex-wrap items-center justify-between gap-2 ${
                            isMonthCollectedTab
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                              : isMonthPendingTab
                              ? 'bg-amber-50 border-amber-200 text-amber-950'
                              : 'bg-indigo-50 border-indigo-200 text-indigo-950'
                          }`}
                        >
                          <div className="min-w-0">
                            {isMonthCollectedTab ? (
                              isEn ? (
                                <>
                                  <strong>✓ {monthTriggerSummary.currentMonthName} Tuition Settled:</strong>{' '}
                                  ₹{formatIndianCurrency(paidAmountSum + partialAmountSum)} ({filteredMonthPaid.length} fully paid
                                  {filteredMonthPartial.length > 0 ? `, ${filteredMonthPartial.length} partial` : ''}) · includes advance & cleared dues up to {monthTriggerSummary.currentMonthShort}
                                </>
                              ) : (
                                <>
                                  <strong>✓ {monthTriggerSummary.currentMonthName} जमा (ट्रिगर):</strong>{' '}
                                  ₹{formatIndianCurrency(paidAmountSum + partialAmountSum)} ({filteredMonthPaid.length} पूर्ण जमा
                                  {filteredMonthPartial.length > 0 ? `, ${filteredMonthPartial.length} आंशिक` : ''}) · जिनका {monthTriggerSummary.currentMonthShort} तक ट्यूशन बकाया ₹0 है या एडवांस जमा है
                                </>
                              )
                            ) : isMonthPendingTab ? (
                              isEn ? (
                                <>
                                  <strong>⏳ {monthTriggerSummary.currentMonthName} Pending (Trigger):</strong>{' '}
                                  ₹{formatIndianCurrency(pendingAmountSum)} remaining across {filteredMonthPending.length} student(s)
                                </>
                              ) : (
                                <>
                                  <strong>⏳ {monthTriggerSummary.currentMonthName} बाकी (ट्रिगर):</strong>{' '}
                                  {filteredMonthPending.length} छात्रों पर ₹{formatIndianCurrency(pendingAmountSum)} इस महीने का ट्यूशन शुल्क शेष है
                                </>
                              )
                            ) : (
                              isEn ? (
                                <>
                                  <strong>📅 {monthTriggerSummary.currentMonthName} Monthly Trigger:</strong>{' '}
                                  {filteredMonthTriggered.length} active billed (₹{formatIndianCurrency(triggeredAmountSum)}) · {filteredMonthWaived.length} tuition waived
                                </>
                              ) : (
                                <>
                                  <strong>📅 {monthTriggerSummary.currentMonthName} मासिक ट्रिगर:</strong>{' '}
                                  {filteredMonthTriggered.length} सक्रिय छात्र (₹{formatIndianCurrency(triggeredAmountSum)}) · {filteredMonthWaived.length} ट्यूशन माफ छात्र
                                </>
                              )
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setFeeTab('collected')}
                            className="px-2.5 py-1 rounded-lg bg-white/90 hover:bg-white border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer shrink-0"
                          >
                            {isEn ? '← All Receipts' : '← सभी रसीदें'}
                          </button>
                        </div>

                        {isMonthCollectedTab && (
                          <div className="space-y-4">
                            <div>
                              <div className="text-[11px] font-extrabold text-emerald-800 uppercase mb-2 flex items-center justify-between">
                                <span>{isEn ? 'Fully Paid Students' : 'पूर्ण जमा छात्र'} ({filteredMonthPaid.length})</span>
                                <span className="tabular-nums">₹{formatIndianCurrency(paidAmountSum)}</span>
                              </div>
                              {filteredMonthPaid.length === 0 ? (
                                <div className="text-center py-8 bg-slate-50 border border-dashed border-slate-200 rounded-xl text-xs text-slate-500">
                                  {isEn ? 'No students matched as fully paid for this month.' : 'इस फ़िल्टर में कोई पूर्ण जमा छात्र नहीं मिला।'}
                                </div>
                              ) : (
                                <div className="space-y-2.5">
                                  {filteredMonthPaid.map((item) => renderTriggerStudentRow(item, 'paid'))}
                                </div>
                              )}
                            </div>

                            {filteredMonthPartial.length > 0 && (
                              <div>
                                <div className="text-[11px] font-extrabold text-teal-800 uppercase mb-2 flex items-center justify-between">
                                  <span>
                                    {isEn
                                      ? `Partially Settled (included in total)`
                                      : `आंशिक जमा (कुल राशि में शामिल)`}{' '}
                                    ({filteredMonthPartial.length})
                                  </span>
                                  <span className="tabular-nums">₹{formatIndianCurrency(partialAmountSum)}</span>
                                </div>
                                <div className="space-y-2.5">
                                  {filteredMonthPartial.map((item) => renderTriggerStudentRow(item, 'partial'))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {isMonthPendingTab && (
                          filteredMonthPending.length === 0 ? (
                            <div className="text-center py-12 text-emerald-700">
                              <i className="fa-solid fa-circle-check text-4xl mb-3 text-emerald-500"></i>
                              <p className="font-semibold text-sm">
                                {isEn ? 'No pending tuition for this month!' : 'इस महीने की कोई ट्यूशन फीस बाकी नहीं!'}
                              </p>
                            </div>
                          ) : (
                            <div className="space-y-2.5">
                              {filteredMonthPending.map((item) => renderTriggerStudentRow(item, 'pending'))}
                            </div>
                          )
                        )}

                        {isTriggeredTab && (
                          <div className="space-y-4">
                            <div>
                              <div className="text-[11px] font-extrabold text-indigo-800 uppercase mb-2 flex items-center justify-between">
                                <span>{isEn ? 'Active Billed Students' : 'सक्रिय बिल वाले छात्र'} ({filteredMonthTriggered.length})</span>
                                <span className="tabular-nums">₹{formatIndianCurrency(triggeredAmountSum)}</span>
                              </div>
                              {filteredMonthTriggered.length === 0 ? (
                                <div className="text-center py-8 text-slate-400 text-xs">
                                  {isEn ? 'No matching students found.' : 'कोई छात्र नहीं मिला।'}
                                </div>
                              ) : (
                                <div className="space-y-2.5">
                                  {filteredMonthTriggered.map((item) => renderTriggerStudentRow(item, 'triggered'))}
                                </div>
                              )}
                            </div>

                            {filteredMonthWaived.length > 0 && (
                              <div>
                                <div className="text-[11px] font-extrabold text-slate-600 uppercase mb-2">
                                  {isEn ? 'Tuition Waived Students (Excluded from Billing)' : 'ट्यूशन माफ छात्र (बिल में शामिल नहीं)'} ({filteredMonthWaived.length})
                                </div>
                                <div className="space-y-2">
                                  {filteredMonthWaived.map((item) => renderTriggerStudentRow(item, 'waived'))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })() : (() => {
                    const isZeroPaidTab = feeTab === 'neverPaid';
                    const activePendingRows = isZeroPaidTab ? filteredNeverPaidFees : filteredPendingFees;
                    const activeTabTotalDue = activePendingRows.reduce((s, r) => s + r.pendingAmount, 0);

                    return (
                    <div>
                      <div className={`mb-3 px-3 py-2 border rounded-xl text-xs flex flex-wrap items-center justify-between gap-2 ${
                        isZeroPaidTab
                          ? 'bg-red-50 border-red-300 text-red-950'
                          : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}>
                        <span>
                          {isZeroPaidTab ? (
                            isEn ? (
                              <>
                                <strong>🚫 ₹0 Paid So Far:</strong> Total due ₹{formatIndianCurrency(activeTabTotalDue)} · No fee receipt has been recorded yet this session
                              </>
                            ) : (
                              <>
                                <strong>🚫 अभी तक ₹0 जमा (एक भी पैसा जमा नहीं):</strong> कुल बकाया ₹{formatIndianCurrency(activeTabTotalDue)} · इन अभिभावकों ने सत्र में अभी तक एक भी रसीद जमा नहीं की है
                              </>
                            )
                          ) : isEn ? (
                            <>
                              <strong>Pending Dues (up to {monthTriggerSummary.sessionRangeLabel}):</strong> Total due ₹{formatIndianCurrency(activeTabTotalDue)} · Send 1-click WhatsApp reminder to parents
                            </>
                          ) : (
                            <>
                              <strong>बकाया शुल्क सूची ({monthTriggerSummary.sessionRangeLabel} तक):</strong> कुल बकाया ₹{formatIndianCurrency(activeTabTotalDue)} · 1-क्लिक में अभिभावक को WhatsApp रिमाइंडर भेजें
                            </>
                          )}
                        </span>
                        <span className="text-[11px] font-bold">
                          {isEn ? `${activePendingRows.length} student(s)` : `${activePendingRows.length} छात्र`}
                        </span>
                      </div>

                      {activePendingRows.length === 0 ? (
                        <div className="text-center py-12 text-slate-400">
                          <i className="fa-solid fa-circle-check text-4xl mb-3 text-emerald-500"></i>
                          <p className="font-semibold text-sm text-emerald-700">
                            {isZeroPaidTab
                              ? isEn
                                ? 'Great! No student has ₹0 paid this session.'
                                : 'शानदार! कोई ऐसा छात्र नहीं बचा जिसकी ₹0 फीस जमा हो।'
                              : isEn
                              ? 'No pending fees!'
                              : 'कोई बकाया नहीं!'}
                          </p>
                          <p className="text-xs mt-1">
                            {isZeroPaidTab
                              ? isEn
                                ? 'All matching students have paid at least some fee.'
                                : 'सभी चयनित छात्रों ने कम से कम कुछ न कुछ फीस जमा की है।'
                              : isEn
                              ? 'All matching students have cleared their fees.'
                              : 'सभी चयनित छात्रों की फीस जमा है।'}
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {activePendingRows.map(({ student, pendingAmount, totalPaid }) => {
                            const phone = getStudentPhone(student);
                            const alertKey = `fee_${student.Student_ID}`;
                            const isSent = Boolean(sentAlertIds[alertKey]);
                            const activePromise = activePromiseByStudentId.get(
                              String(student.Student_ID || '').trim().toLowerCase()
                            );
                            const promiseState = activePromise
                              ? getEffectivePromiseState(activePromise, pendingAmount)
                              : null;

                            const isEditingThisPromise = inlinePromiseStudentId === student.Student_ID;

                            return (
                              <div
                                key={student.Student_ID}
                                className="bg-white p-3.5 rounded-2xl border border-slate-200 hover:border-rose-300 hover:shadow-xs transition-all space-y-2.5"
                              >
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                  <div className="flex items-center gap-3 min-w-0">
                                    <StudentAvatar
                                      student={student}
                                      photoUrl={getStudentPhoto(student)}
                                      size="md"
                                    />
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <h4 className="font-extrabold text-sm text-slate-900">
                                          {student.Student_Name}
                                        </h4>
                                        <span className="text-[10px] font-bold px-1.5 py-0.2 bg-blue-100 text-blue-900 rounded">
                                          {isEn ? 'Class' : 'कक्षा'} {getClassName(student.Class)}
                                        </span>
                                        <span className="text-[10px] text-slate-500">
                                          {isEn ? 'Roll' : 'रोल'}: {student.Roll_Number || 'N/A'}
                                        </span>
                                        {(totalPaid || 0) <= 0 && (
                                          <span className="text-[10px] font-black px-1.5 py-0.2 bg-red-100 text-red-900 border border-red-300 rounded">
                                            {isEn ? '🚫 ₹0 Paid' : '🚫 ₹0 जमा'}
                                          </span>
                                        )}
                                        {activePromise && promiseState && promiseState !== 'cancelled' && promiseState !== 'fulfilled' && (
                                          <span
                                            className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${
                                              promiseState === 'overdue'
                                                ? 'bg-rose-100 text-rose-800 border-rose-300'
                                                : promiseState === 'due_today'
                                                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                                                  : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                            }`}
                                          >
                                            🤝 {isEn ? 'Promise' : 'वादा'}: ₹{formatIndianCurrency(activePromise.promisedAmount)} · {formatPromiseDateDisplay(activePromise.promisedDate)}
                                            {promiseState === 'due_today'
                                              ? isEn ? ' (Today)' : ' (आज)'
                                              : promiseState === 'overdue'
                                              ? isEn ? ' (Overdue)' : ' (अवधि बीती)'
                                              : ''}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-1">
                                        <span>{isEn ? 'Father' : 'पिता'}: {student.Father_Name || 'N/A'}</span>
                                        <span>•</span>
                                        <span>ID: {student.Student_ID}</span>
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center justify-between sm:justify-end gap-2 sm:gap-2.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 flex-wrap">
                                    <div className="text-right mr-1 tabular-nums">
                                      <div className="text-base font-black text-rose-600">
                                        ₹{formatIndianCurrency(pendingAmount)}
                                      </div>
                                      <div className="text-[10px] text-rose-500 font-semibold uppercase tracking-wider">
                                        {isEn ? 'Pending Due' : 'बकाया राशि'}
                                      </div>
                                    </div>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (isEditingThisPromise) {
                                          setInlinePromiseStudentId(null);
                                          return;
                                        }
                                        setInlinePromiseStudentId(student.Student_ID);
                                        setInlinePromiseDate(activePromise?.promisedDate || getLocalDateYMD());
                                        setInlinePromiseAmount(String(activePromise?.promisedAmount || pendingAmount));
                                        setInlinePromiseNotes(activePromise?.notes || '');
                                      }}
                                      className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                                        isEditingThisPromise
                                          ? 'bg-indigo-700 text-white border-indigo-700'
                                          : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border-indigo-200'
                                      }`}
                                      title={isEn ? 'Add or update parent payment promise' : 'मैनेजर द्वारा अभिभावक का फीस जमा वादा जोड़ें या बदलें'}
                                    >
                                      <i className="fa-solid fa-handshake text-[11px]"></i>
                                      <span>
                                        {activePromise
                                          ? isEn ? 'Edit Promise' : 'वादा बदलें'
                                          : isEn ? '+ Add Promise' : '+ वादा जोड़ें'}
                                      </span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        const msg =
                                          activePromise && promiseState && promiseState !== 'cancelled' && promiseState !== 'fulfilled'
                                            ? buildFeePromiseReminderMessage({
                                                studentName: student.Student_Name || student.Student_ID,
                                                className: getClassName(student.Class),
                                                studentId: student.Student_ID,
                                                fatherName: student.Father_Name,
                                                promisedAmount: activePromise.promisedAmount,
                                                promisedDate: activePromise.promisedDate,
                                                pendingAmount,
                                                isOverdue: promiseState === 'overdue',
                                              })
                                            : buildFeeDueReminderMessage({
                                                studentName: student.Student_Name || student.Student_ID,
                                                className: getClassName(student.Class),
                                                studentId: student.Student_ID,
                                                fatherName: student.Father_Name,
                                                pendingAmount,
                                              });
                                        openWhatsappAlert(phone, msg, {
                                          alertType: 'Fee Due Reminder',
                                          recipientType: 'Parent',
                                          recipientId: student.Student_ID,
                                          recipientName: student.Student_Name || student.Student_ID,
                                          classOrRole: getClassName(student.Class),
                                          amount: pendingAmount,
                                          sentBy: 'Manager',
                                        });
                                        setSentAlertIds((prev) => ({ ...prev, [alertKey]: true }));
                                      }}
                                      className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer ${
                                        isSent
                                          ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                                          : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                      }`}
                                      title={
                                        phone
                                          ? isEn ? `Send WhatsApp fee reminder: ${phone}` : `WhatsApp बकाया रिमाइंडर भेजें: ${phone}`
                                          : isEn ? 'Open WhatsApp reminder' : 'WhatsApp रिमाइंडर खोलें'
                                      }
                                    >
                                      <i className="fa-brands fa-whatsapp text-sm"></i>
                                      <span>{isSent ? (isEn ? 'Sent ✓' : 'भेजा गया ✓') : 'WhatsApp'}</span>
                                    </button>

                                    {phone ? (
                                      <a
                                        href={`tel:${phone}`}
                                        className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
                                        title={isEn ? `Call for fee reminder: ${phone}` : `फीस याद दिलाने हेतु कॉल करें: ${phone}`}
                                      >
                                        <i className="fa-solid fa-phone text-[10px]"></i>
                                        <span>{isEn ? 'Call' : 'कॉल'}</span>
                                      </a>
                                    ) : (
                                      <span className="text-[10px] text-slate-400 bg-slate-100 px-2 py-1 rounded-lg">
                                        {isEn ? 'No Contact' : 'संपर्क नहीं'}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {isEditingThisPromise && (
                                  <form
                                    onSubmit={async (e) => {
                                      e.preventDefault();
                                      const amt = Math.max(1, Number(inlinePromiseAmount) || pendingAmount);
                                      setSavingInlinePromise(true);
                                      try {
                                        const res = await saveFeePromiseToServer({
                                          studentId: student.Student_ID,
                                          studentName: student.Student_Name || student.Student_ID,
                                          className: getClassName(student.Class),
                                          fatherName: student.Father_Name || '',
                                          parentMobile: phone,
                                          totalDueAtPromise: pendingAmount,
                                          promisedAmount: amt,
                                          promisedDate: inlinePromiseDate,
                                          notes:
                                            inlinePromiseNotes.trim() ||
                                            (isEn
                                              ? 'Recorded by manager from pending list (office/call)'
                                              : 'मैनेजर द्वारा बकाया सूची (कार्यालय/कॉल) से दर्ज'),
                                          createdBy: `Manager (${managerName})`,
                                        });
                                        onFeePromisesUpdated?.(res.promises);
                                        setInlinePromiseStudentId(null);
                                        setSyncNotice(
                                          isEn
                                            ? `🤝 Promise for ${student.Student_Name} (${formatPromiseDateDisplay(inlinePromiseDate)} · ₹${formatIndianCurrency(amt)}) saved!`
                                            : `🤝 ${student.Student_Name} का वादा (${formatPromiseDateDisplay(inlinePromiseDate)} · ₹${formatIndianCurrency(amt)}) सेव हो गया!`
                                        );
                                        setTimeout(() => setSyncNotice(null), 4000);
                                      } finally {
                                        setSavingInlinePromise(false);
                                      }
                                    }}
                                    className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end text-xs"
                                  >
                                    <div className="sm:col-span-3">
                                      <label className="block font-bold text-indigo-950 mb-1 text-[11px]">
                                        {isEn ? 'Promise Date *' : 'वादा तारीख *'}
                                      </label>
                                      <input
                                        type="date"
                                        required
                                        value={inlinePromiseDate}
                                        onChange={(e) => setInlinePromiseDate(e.target.value)}
                                        className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white font-bold outline-none"
                                      />
                                    </div>
                                    <div className="sm:col-span-3">
                                      <label className="block font-bold text-indigo-950 mb-1 text-[11px]">
                                        {isEn ? 'Promise Amount (₹) *' : 'वादा राशि (₹) *'}
                                      </label>
                                      <input
                                        type="number"
                                        min="1"
                                        required
                                        value={inlinePromiseAmount}
                                        onChange={(e) => setInlinePromiseAmount(e.target.value)}
                                        className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white font-black text-emerald-800 outline-none"
                                      />
                                    </div>
                                    <div className="sm:col-span-4">
                                      <label className="block font-bold text-indigo-950 mb-1 text-[11px]">
                                        {isEn ? 'Notes (call/visit)' : 'नोट (कॉल/बातचीत)'}
                                      </label>
                                      <input
                                        type="text"
                                        value={inlinePromiseNotes}
                                        onChange={(e) => setInlinePromiseNotes(e.target.value)}
                                        placeholder={isEn ? 'e.g. Parent promised on the 5th' : 'जैसे: अभिभावक ने 5 ता. कहा'}
                                        className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white outline-none"
                                      />
                                    </div>
                                    <div className="sm:col-span-2 flex gap-1.5">
                                      <button
                                        type="submit"
                                        disabled={savingInlinePromise}
                                        className="flex-1 px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-black cursor-pointer"
                                      >
                                        {savingInlinePromise ? '...' : (isEn ? 'Save ✓' : 'सेव ✓')}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setInlinePromiseStudentId(null)}
                                        className="px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 font-bold cursor-pointer"
                                      >
                                        ✕
                                      </button>
                                    </div>
                                  </form>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    );
                  })()}
                </>
              )}

              {/* ================================================================= */}
              {/* MODAL 2B: ATTENDANCE OVERVIEW (TODAY'S PRESENT vs ABSENT %)       */}
              {/* ================================================================= */}
              {activeModal === 'attendanceOverview' && (
                <div className="space-y-4">
                  {/* Overall Day Summary */}
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                          {isEn ? `Today's School Attendance Ratio (${todayDmy})` : `आज का विद्यालय उपस्थिति अनुपात (${todayDmy})`}
                        </div>
                        <div className="text-sm font-extrabold text-slate-900 mt-0.5 tabular-nums">
                          {todayAttendanceOverview.markedCount > 0
                            ? isEn
                              ? `${todayAttendanceOverview.presentCount} Present · ${todayAttendanceOverview.absentCount} Absent (${todayAttendanceOverview.markedCount}/${totalStudentsCount} marked)`
                              : `${todayAttendanceOverview.presentCount} उपस्थित · ${todayAttendanceOverview.absentCount} अनुपस्थित (${todayAttendanceOverview.markedCount}/${totalStudentsCount} चिह्नित)`
                            : isEn
                            ? `Attendance for today (${todayDmy}) has not been marked yet`
                            : `आज (${todayDmy}) की हाजिरी अभी दर्ज नहीं हुई है`}
                        </div>
                      </div>
                      {onOpenAttendanceCalendar && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenAttendanceCalendar();
                            setActiveModal(null);
                          }}
                          className="px-3.5 py-2 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold text-xs rounded-xl flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors self-start sm:self-auto shrink-0"
                        >
                          <i className="fa-solid fa-calendar-check text-amber-400"></i>
                          <span>{isEn ? 'Open Monthly Calendar' : 'मासिक कैलेंडर खोलें'}</span>
                        </button>
                      )}
                    </div>

                    {/* KPI Metrics Strip */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                      <div className="bg-white border border-emerald-200 rounded-xl p-3">
                        <div className="text-[11px] font-semibold text-emerald-700">
                          {isEn ? 'Present %' : 'उपस्थित %'}
                        </div>
                        <div className="text-2xl font-black text-emerald-700 mt-0.5">
                          {todayAttendanceOverview.presentPercent}%
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {isEn ? `${todayAttendanceOverview.presentCount} Students` : `${todayAttendanceOverview.presentCount} छात्र`}
                        </div>
                      </div>
                      <div className="bg-white border border-rose-200 rounded-xl p-3">
                        <div className="text-[11px] font-semibold text-rose-700">
                          {isEn ? 'Absent %' : 'अनुपस्थित %'}
                        </div>
                        <div className="text-2xl font-black text-rose-600 mt-0.5">
                          {todayAttendanceOverview.absentPercent}%
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {isEn ? `${todayAttendanceOverview.absentCount} Students` : `${todayAttendanceOverview.absentCount} छात्र`}
                        </div>
                      </div>
                      <div className="bg-white border border-slate-200 rounded-xl p-3">
                        <div className="text-[11px] font-semibold text-slate-600">
                          {isEn ? 'Marked Today' : 'आज चिह्नित'}
                        </div>
                        <div className="text-2xl font-black text-slate-900 mt-0.5">
                          {todayAttendanceOverview.markedCount}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {isEn ? `${todayAttendanceOverview.coveragePercent}% Coverage` : `${todayAttendanceOverview.coveragePercent}% कवरेज`}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAttendanceOverviewTab('pending')}
                        className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
                          todayAttendanceOverview.unmarkedCount > 0
                            ? 'bg-amber-50 border-amber-300 hover:bg-amber-100 ring-1 ring-amber-300/60'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                        title={isEn ? 'Tap to view exam rooms for remaining students and mark Absent' : 'शेष छात्रों का एग्जाम रूम देखने और अनुपस्थित करने के लिए टैप करें'}
                      >
                        <div className="text-[11px] font-black text-amber-800 flex items-center justify-between gap-1">
                          <span>{isEn ? 'Pending' : 'शेष छात्र'}</span>
                          <i className="fa-solid fa-door-open text-amber-600"></i>
                        </div>
                        <div className="text-2xl font-black text-amber-700 mt-0.5">
                          {todayAttendanceOverview.unmarkedCount}
                        </div>
                        <div className="text-[11px] text-amber-900 font-bold">
                          {isEn ? 'View Rooms / Mark Absent →' : 'रूम देखें / अनुपस्थित करें →'}
                        </div>
                      </button>
                    </div>

                    {/* Visual Stacked Bar */}
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-bold mb-1 tabular-nums">
                        <span className="text-emerald-700">
                          {isEn ? 'Present' : 'उपस्थित'}: {todayAttendanceOverview.presentPercent}%
                        </span>
                        <span className="text-rose-600">
                          {isEn ? 'Absent' : 'अनुपस्थित'}: {todayAttendanceOverview.absentPercent}%
                        </span>
                      </div>
                      <div className="h-3 w-full bg-slate-200 rounded-full overflow-hidden flex">
                        {todayAttendanceOverview.markedCount > 0 && (
                          <>
                            <div
                              className="bg-emerald-600 h-full transition-all duration-300"
                              style={{ width: `${todayAttendanceOverview.presentPercent}%` }}
                            />
                            <div
                              className="bg-rose-500 h-full transition-all duration-300"
                              style={{ width: `${todayAttendanceOverview.absentPercent}%` }}
                            />
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* SUB-TAB SWITCHER: PENDING ROOM CHECK & BULK ABSENT vs CLASS BREAKDOWN */}
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 p-1.5 rounded-2xl border border-slate-200">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setAttendanceOverviewTab('pending')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                          attendanceOverviewTab === 'pending'
                            ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                            : 'text-slate-700 hover:bg-white'
                        }`}
                      >
                        <i className="fa-solid fa-door-open"></i>
                        <span>{isEn ? 'Pending — Room Check & Bulk Absent' : 'शेष छात्र — रूम-वार जाँच व सामूहिक अनुपस्थित'}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-black tabular-nums ${
                            attendanceOverviewTab === 'pending'
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-amber-600 text-white'
                          }`}
                        >
                          {allPendingStudentsWithRooms.length}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setAttendanceOverviewTab('classes')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                          attendanceOverviewTab === 'classes'
                            ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                            : 'text-slate-700 hover:bg-white'
                        }`}
                      >
                        <i className="fa-solid fa-chalkboard-user"></i>
                        <span>
                          {isEn
                            ? `Class-wise Breakdown (${filteredClassAttendance.length})`
                            : `कक्षावार विश्लेषण (${filteredClassAttendance.length})`}
                        </span>
                      </button>
                    </div>
                    {studentExamRoomLookup.sourceLabel && (
                      <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
                        🏫 {studentExamRoomLookup.sourceLabel}
                      </span>
                    )}
                  </div>

                  {attendanceOverviewTab === 'pending' ? (
                    <div className="space-y-3">
                      {pendingActionNotice && (
                        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-950 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
                          <span>{pendingActionNotice}</span>
                          {todayAttendanceOverview.absentCount > 0 && (
                            <button
                              type="button"
                              onClick={() => setActiveModal('absentToday')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer inline-flex items-center gap-1.5"
                            >
                              <i className="fa-brands fa-whatsapp"></i>
                              <span>{isEn ? 'Send WhatsApp to Absentees →' : 'अनुपस्थित छात्रों को WhatsApp भेजें →'}</span>
                            </button>
                          )}
                        </div>
                      )}

                      {allPendingStudentsWithRooms.length === 0 ? (
                        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-8 text-center space-y-2">
                          <div className="text-3xl text-emerald-600">
                            <i className="fa-solid fa-circle-check"></i>
                          </div>
                          <div className="text-sm font-black text-emerald-950">
                            {isEn
                              ? `Today's attendance is complete for all ${totalStudentsCount} students!`
                              : `सभी ${totalStudentsCount} छात्रों की आज की हाजिरी पूरी हो चुकी है!`}
                          </div>
                          <p className="text-xs text-emerald-800">
                            {isEn ? 'No unmarked students remain.' : 'कोई भी छात्र अचिह्नित नहीं बचा है।'}
                          </p>
                        </div>
                      ) : (
                        <>
                          {/* Room-wise Filter Chips */}
                          <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-black text-[#0c2340] flex items-center gap-1.5">
                                <i className="fa-solid fa-building-columns text-amber-600"></i>
                                <span>
                                  {isEn
                                    ? 'Select an exam room to verify remaining students:'
                                    : 'एग्जाम रूम चुनकर जाँचें (किस रूम में कौन-से शेष बच्चे हैं):'}
                                </span>
                              </span>
                              {loadingSeatingLookup && (
                                <span className="text-[11px] font-bold text-slate-500">
                                  <i className="fa-solid fa-circle-notch fa-spin mr-1"></i>
                                  {isEn ? 'Loading rooms...' : 'रूम लोड हो रहे हैं...'}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setPendingRoomFilter('ALL');
                                  setConfirmPendingAction(null);
                                }}
                                className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition-colors ${
                                  pendingRoomFilter === 'ALL'
                                    ? 'bg-[#0c2340] text-amber-300'
                                    : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                                }`}
                              >
                                {isEn ? `All Rooms (${allPendingStudentsWithRooms.length})` : `सभी रूम (${allPendingStudentsWithRooms.length})`}
                              </button>
                              {pendingRoomSummaryList.map((rm) => {
                                const isAct = pendingRoomFilter === rm.roomKey;
                                return (
                                  <button
                                    key={rm.roomKey}
                                    type="button"
                                    onClick={() => {
                                      setPendingRoomFilter(rm.roomKey);
                                      setConfirmPendingAction(null);
                                    }}
                                    className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                                      isAct
                                        ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                                        : rm.roomKey === 'UNASSIGNED'
                                        ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                        : 'bg-amber-50 border border-amber-300 text-amber-950 hover:bg-amber-100'
                                    }`}
                                  >
                                    <span>🏫 {rm.roomLabel}</span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-black tabular-nums ${
                                        isAct ? 'bg-amber-400 text-slate-950' : 'bg-white text-slate-900'
                                      }`}
                                    >
                                      {rm.count}
                                    </span>
                                    {rm.invigilator && (
                                      <span className={`text-[10px] font-bold ${isAct ? 'text-blue-200' : 'text-slate-600'}`}>
                                        ({rm.invigilator})
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>

                            {/* Bulk Selection & 1-Click Absent Action Bar */}
                            {onSaveBatchAttendance && filteredPendingStudents.length > 0 && (
                              <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const next = { ...selectedPendingIds };
                                      filteredPendingStudents.forEach((p) => {
                                        next[p.student.Student_ID] = true;
                                      });
                                      setSelectedPendingIds(next);
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-black cursor-pointer"
                                  >
                                    {isEn
                                      ? `✓ Select All in List (${filteredPendingStudents.length})`
                                      : `✓ इस लिस्ट के सभी (${filteredPendingStudents.length}) चुनें`}
                                  </button>
                                  {selectedPendingCount > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => setSelectedPendingIds({})}
                                      className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-[11px] font-bold cursor-pointer"
                                    >
                                      {isEn ? `Clear Selection (${selectedPendingCount})` : `चयन साफ़ (${selectedPendingCount})`}
                                    </button>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  {selectedPendingCount > 0 && (
                                    <button
                                      type="button"
                                      disabled={savingPendingBatch}
                                      onClick={() =>
                                        setConfirmPendingAction({ mode: 'selected', count: selectedPendingCount })
                                      }
                                      className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-black cursor-pointer inline-flex items-center gap-1.5 shadow-xs"
                                    >
                                      <i className="fa-solid fa-user-xmark"></i>
                                      <span>
                                        {isEn
                                          ? `Mark Selected Absent (${selectedPendingCount})`
                                          : `चुने गए (${selectedPendingCount}) को अनुपस्थित करें`}
                                      </span>
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    disabled={savingPendingBatch}
                                    onClick={() =>
                                      setConfirmPendingAction({
                                        mode: 'all_filtered',
                                        count: filteredPendingStudents.length,
                                      })
                                    }
                                    className="px-3 py-1.5 rounded-xl bg-[#0c2340] hover:bg-blue-950 disabled:opacity-50 text-amber-300 text-xs font-black cursor-pointer inline-flex items-center gap-1.5 shadow-xs"
                                  >
                                    <i className="fa-solid fa-bolt"></i>
                                    <span>
                                      {pendingRoomFilter === 'ALL'
                                        ? isEn
                                          ? `Mark All Absent (${filteredPendingStudents.length})`
                                          : `एक साथ सभी (${filteredPendingStudents.length}) को अनुपस्थित करें`
                                        : isEn
                                        ? `Mark All in ${pendingRoomFilter} Absent (${filteredPendingStudents.length})`
                                        : `${pendingRoomFilter} के सभी (${filteredPendingStudents.length}) को अनुपस्थित करें`}
                                    </span>
                                  </button>
                                </div>
                              </div>
                            )}

                            {/* Inline Safe Confirmation Bar */}
                            {confirmPendingAction && (
                              <div className="rounded-xl bg-rose-50 border-2 border-rose-300 p-3 flex flex-wrap items-center justify-between gap-2">
                                <div className="text-xs font-black text-rose-950">
                                  {isEn ? (
                                    <>
                                      ⚠️ Have you confirmed with the room invigilator that these{' '}
                                      <span className="underline">{confirmPendingAction.count} student(s)</span> are absent today ({todayDmy})?
                                    </>
                                  ) : (
                                    <>
                                      ⚠️ क्या आपने रूम/निरीक्षक से पुष्टि कर ली है कि ये{' '}
                                      <span className="underline">{confirmPendingAction.count} छात्र</span> आज ({todayDmy}) नहीं आए हैं?
                                    </>
                                  )}
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={savingPendingBatch}
                                    onClick={() => {
                                      const targetItems =
                                        confirmPendingAction.mode === 'selected'
                                          ? filteredPendingStudents.filter((p) =>
                                              Boolean(selectedPendingIds[p.student.Student_ID])
                                            )
                                          : filteredPendingStudents;
                                      handleMarkPendingStudents(targetItems, false);
                                    }}
                                    className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-black cursor-pointer inline-flex items-center gap-1.5"
                                  >
                                    <i className={`fa-solid ${savingPendingBatch ? 'fa-circle-notch fa-spin' : 'fa-check'}`}></i>
                                    <span>
                                      {isEn
                                        ? `Yes, Save All (${confirmPendingAction.count}) as Absent`
                                        : `हाँ, सभी (${confirmPendingAction.count}) को अनुपस्थित सेव करें`}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingPendingBatch}
                                    onClick={() => setConfirmPendingAction(null)}
                                    className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-800 text-xs font-bold cursor-pointer"
                                  >
                                    {isEn ? 'Cancel' : 'रद्द करें'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Pending Student Cards with Exam Room, Bench & Invigilator */}
                          <div className="space-y-2">
                            {filteredPendingStudents.map(({ student, className, roomInfo }) => {
                              const checked = Boolean(selectedPendingIds[student.Student_ID]);
                              const phone = getStudentPhone(student);
                              return (
                                <div
                                  key={student.Student_ID}
                                  className={`rounded-2xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-all ${
                                    checked
                                      ? 'bg-rose-50/70 border-rose-400 shadow-xs'
                                      : 'bg-white border-slate-200 hover:border-amber-300'
                                  }`}
                                >
                                  <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                                    {onSaveBatchAttendance && (
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={(e) =>
                                          setSelectedPendingIds((prev) => ({
                                            ...prev,
                                            [student.Student_ID]: e.target.checked,
                                          }))
                                        }
                                        className="mt-1 sm:mt-0 w-4 h-4 accent-rose-600 rounded cursor-pointer shrink-0"
                                      />
                                    )}
                                    <StudentAvatar
                                      student={student}
                                      photoUrl={getStudentPhoto(student)}
                                      size="md"
                                    />
                                    <div className="min-w-0 space-y-1">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <h4 className="font-black text-sm text-slate-900">
                                          {student.Student_Name}
                                        </h4>
                                        <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-900 text-[10px] font-black">
                                          {isEn ? 'Class' : 'कक्षा'} {className}
                                        </span>
                                        <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                                          {isEn ? 'Roll' : 'रोल'}: {student.Roll_Number || '—'} · ID: {student.Student_ID}
                                        </span>
                                      </div>

                                      <div className="flex flex-wrap items-center gap-1.5">
                                        {roomInfo ? (
                                          <span className="px-2.5 py-0.5 rounded-lg bg-[#0c2340] text-amber-300 text-[11px] font-black inline-flex items-center gap-1.5 tabular-nums">
                                            <i className="fa-solid fa-door-open"></i>
                                            <span>
                                              {roomInfo.roomNumber} · {isEn ? 'Bench' : 'बेंच'} #{roomInfo.benchNumber}
                                              {roomInfo.seatPosition ? ` (${roomInfo.seatPosition})` : ''}
                                            </span>
                                            {roomInfo.invigilator && (
                                              <span className="text-blue-200 font-bold">
                                                · {isEn ? 'Invigilator' : 'निरीक्षक'}: {roomInfo.invigilator}
                                              </span>
                                            )}
                                          </span>
                                        ) : (
                                          <span className="px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-600 text-[10px] font-bold">
                                            {isEn ? 'No seating plan room assigned yet' : 'अभी सिटिंग प्लान रूम आवंटित नहीं'}
                                          </span>
                                        )}

                                        {roomInfo?.roomCheckInStatus === 'Sent to Room' && (
                                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-[10px] font-black">
                                            {isEn ? '✓ Marked Sent to Room by teacher' : '✓ टीचर ने रूम में भेजा मार्क किया है'}
                                          </span>
                                        )}
                                        {roomInfo?.roomCheckInStatus === 'Absent' && (
                                          <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-black">
                                            {isEn ? '✕ Marked Absent from room by teacher' : '✕ टीचर ने रूम से अनुपस्थित मार्क किया है'}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                                    {phone && (
                                      <a
                                        href={`tel:${phone}`}
                                        className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1"
                                        title={isEn ? `Call: ${phone}` : `कॉल करें: ${phone}`}
                                      >
                                        <i className="fa-solid fa-phone text-[10px]"></i>
                                        <span className="hidden md:inline">{isEn ? 'Call' : 'कॉल'}</span>
                                      </a>
                                    )}
                                    {onSaveBatchAttendance && (
                                      <>
                                        <button
                                          type="button"
                                          disabled={savingPendingBatch}
                                          onClick={() => handleMarkPendingStudents([{ student, className, roomInfo }], true)}
                                          className="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-600 text-emerald-800 hover:text-white border border-emerald-300 text-xs font-black cursor-pointer transition-colors"
                                          title={isEn ? 'Mark Present if the student is in the room' : 'यदि बच्चा रूम में मौजूद है तो उपस्थित मार्क करें'}
                                        >
                                          {isEn ? '✓ Present' : '✓ उपस्थित'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={savingPendingBatch}
                                          onClick={() => handleMarkPendingStudents([{ student, className, roomInfo }], false)}
                                          className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer transition-colors shadow-2xs"
                                          title={isEn ? 'Mark Absent' : 'अनुपस्थित मार्क करें'}
                                        >
                                          {isEn ? '✕ Absent' : '✕ अनुपस्थित'}
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </>
                      )}
                    </div>
                  ) : (
                    <>
                  {/* Class-wise Breakdown */}
                  {filteredClassAttendance.length === 0 ? (
                    <div className="text-center py-10 text-slate-400">
                      <i className="fa-solid fa-chalkboard text-4xl mb-3"></i>
                      <p className="font-semibold text-sm">{isEn ? 'No class records found' : 'कोई कक्षा रिकॉर्ड नहीं मिला'}</p>
                      <p className="text-xs mt-1">{isEn ? 'Try changing the search term or class filter.' : 'खोज शब्द या कक्षा फ़िल्टर बदलकर देखें।'}</p>
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
                      <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-700">
                        <span>{isEn ? 'Class-wise Present vs Absent %' : 'कक्षावार उपस्थिति बनाम अनुपस्थिति %'}</span>
                        <span className="tabular-nums">
                          {isEn ? `${filteredClassAttendance.length} Classes` : `${filteredClassAttendance.length} कक्षाएँ`}
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {filteredClassAttendance.map((cls) => (
                          <div
                            key={cls.className}
                            className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h4 className="font-extrabold text-sm text-slate-900">
                                  {isEn ? 'Class' : 'कक्षा'} {cls.className}
                                </h4>
                                <span className="text-xs text-slate-500 tabular-nums">
                                  {isEn
                                    ? `· ${cls.enrolledCount} Enrolled · ${cls.markedCount} Marked${cls.unmarkedCount > 0 ? ` · ${cls.unmarkedCount} Pending` : ''}`
                                    : `· ${cls.enrolledCount} नामांकित · ${cls.markedCount} चिह्नित${cls.unmarkedCount > 0 ? ` · ${cls.unmarkedCount} शेष` : ''}`}
                                </span>
                              </div>
                              <div className="mt-2 h-2 w-full max-w-md bg-slate-100 rounded-full overflow-hidden flex">
                                {cls.markedCount > 0 && (
                                  <>
                                    <div
                                      className="bg-emerald-600 h-full"
                                      style={{ width: `${cls.presentPct}%` }}
                                    />
                                    <div
                                      className="bg-rose-500 h-full"
                                      style={{ width: `${cls.absentPct}%` }}
                                    />
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-4 shrink-0 tabular-nums text-right">
                              <div>
                                <div className="text-sm font-black text-emerald-700">
                                  {cls.presentPct}%
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {isEn ? 'Present' : 'उपस्थित'} ({cls.presentCount})
                                </div>
                              </div>
                              <div className="h-7 w-px bg-slate-200" />
                              <div>
                                <div className="text-sm font-black text-rose-600">
                                  {cls.absentPct}%
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {isEn ? 'Absent' : 'अनुपस्थित'} ({cls.absentCount})
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                    </>
                  )}
                </div>
              )}

              {/* ================================================================= */}
              {/* MODAL 3: ABSENT STUDENTS TODAY                                    */}
              {/* ================================================================= */}
              {activeModal === 'absentToday' && (
                <>
                  {/* SUB-TAB SWITCHER: SEND ABSENT ALERTS VS WHATSAPP HISTORY LOGS */}
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 bg-slate-100 p-1.5 rounded-2xl border border-slate-200">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setAbsentSubTab('send')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                          absentSubTab === 'send'
                            ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                            : 'text-slate-700 hover:bg-white'
                        }`}
                      >
                        <i className="fa-solid fa-paper-plane"></i>
                        <span>{isEn ? `Absentees & Send (${filteredAbsentees.length})` : `अनुपस्थित छात्र व भेजें (${filteredAbsentees.length})`}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAbsentSubTab('logs');
                          setLoadingWaLogs(true);
                          fetchWhatsappLogsFromServer(true)
                            .then((logs) => {
                              if (Array.isArray(logs)) setWhatsappLogs(logs);
                            })
                            .catch(() => {})
                            .finally(() => setLoadingWaLogs(false));
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                          absentSubTab === 'logs'
                            ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                            : 'text-slate-700 hover:bg-white'
                        }`}
                      >
                        <i className="fa-solid fa-clock-rotate-left"></i>
                        <span>{isEn ? 'Sent WhatsApp Logs' : 'भेजे गए WhatsApp लॉग्स'}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-black tabular-nums ${
                            absentSubTab === 'logs'
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-emerald-600 text-white'
                          }`}
                        >
                          {whatsappLogs.length}
                        </span>
                      </button>
                    </div>
                    <span className="text-[10px] font-bold text-slate-600 px-2">
                      {isEn ? (
                        <>Synced with Google Sheet: <span className="text-[#0c2340]">WhatsApp_Alert_Logs</span></>
                      ) : (
                        <>Google Sheet: <span className="text-[#0c2340]">WhatsApp_Alert_Logs</span> से सिंक</>
                      )}
                    </span>
                  </div>

                  {absentSubTab === 'logs' ? (
                    <div className="space-y-3">
                      <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(
                            [
                              { id: 'ALL', label: isEn ? `All (${whatsappLogs.length})` : `सभी (${whatsappLogs.length})` },
                              { id: 'Absent Alert', label: isEn ? 'Absent Alerts' : 'अनुपस्थिति अलर्ट' },
                              { id: 'Fee Due Reminder', label: isEn ? 'Fee Reminders' : 'फ़ीस रिमाइंडर' },
                              { id: 'Staff Salary Slip', label: isEn ? 'Salary Slips' : 'सैलरी स्लिप' },
                            ] as const
                          ).map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setWaLogTypeFilter(t.id)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer transition-colors ${
                                waLogTypeFilter === t.id
                                  ? 'bg-[#0c2340] text-amber-300'
                                  : 'bg-white text-slate-700 border border-emerald-200 hover:bg-emerald-100'
                              }`}
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="date"
                            value={waLogDateFilter}
                            onChange={(e) => setWaLogDateFilter(e.target.value)}
                            className="px-2.5 py-1 rounded-lg border border-emerald-300 bg-white text-[11px] font-bold text-slate-800"
                            title={isEn ? 'Filter by date' : 'तारीख के अनुसार फ़िल्टर करें'}
                          />
                          {waLogDateFilter && (
                            <button
                              type="button"
                              onClick={() => setWaLogDateFilter('')}
                              className="px-2 py-1 rounded-lg bg-white border border-slate-300 text-[11px] font-bold text-slate-700 cursor-pointer"
                            >
                              {isEn ? 'Clear' : 'साफ़'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setLoadingWaLogs(true);
                              fetchWhatsappLogsFromServer(true)
                                .then((logs) => {
                                  if (Array.isArray(logs)) setWhatsappLogs(logs);
                                })
                                .catch(() => {})
                                .finally(() => setLoadingWaLogs(false));
                            }}
                            disabled={loadingWaLogs}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-black cursor-pointer inline-flex items-center gap-1"
                          >
                            <i className={`fa-solid fa-rotate ${loadingWaLogs ? 'fa-spin' : ''}`}></i>
                            <span>{isEn ? 'Refresh' : 'ताज़ा करें'}</span>
                          </button>
                        </div>
                      </div>

                      {filteredWhatsappLogs.length === 0 ? (
                        <div className="text-center py-10 bg-white rounded-2xl border border-slate-200 text-slate-500 text-xs font-bold">
                          {loadingWaLogs
                            ? isEn ? 'Loading WhatsApp logs...' : 'WhatsApp लॉग्स लोड हो रहे हैं...'
                            : isEn ? 'No sent WhatsApp logs found for this filter.' : 'इस फ़िल्टर में कोई भेजा गया WhatsApp लॉग नहीं मिला।'}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {filteredWhatsappLogs.map((log) => (
                            <div
                              key={log.id}
                              className="bg-white rounded-2xl border border-slate-200 p-3 space-y-1.5 hover:border-emerald-300 transition-colors"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-[10px] font-black">
                                    ✓ {log.alertType || 'WhatsApp Alert'}
                                  </span>
                                  <span className="text-xs font-black text-slate-900">
                                    {log.recipientName || (isEn ? 'Recipient' : 'प्राप्तकर्ता')}
                                  </span>
                                  {log.classOrRole && (
                                    <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-900 text-[10px] font-bold">
                                      {log.classOrRole}
                                    </span>
                                  )}
                                  {log.mobile && (
                                    <span className="text-[11px] font-bold text-emerald-800 tabular-nums">
                                      📞 {log.mobile}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] font-bold text-slate-500 tabular-nums">
                                  📅 {log.date} · 🕒 {log.time} · {log.sentBy || 'Manager'}
                                </div>
                              </div>
                              {log.summary && (
                                <div className="text-[11px] text-slate-700 bg-slate-50 border border-slate-100 rounded-xl px-2.5 py-1.5 whitespace-pre-wrap leading-relaxed">
                                  {log.summary}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                  <div
                    className={`mb-3 px-3 py-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                      batchQueueItems.length > 0 && batchUnsentCount === 0
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    <div className="space-y-0.5">
                      <div>
                        <strong>{isEn ? 'Absentees:' : 'अनुपस्थित छात्र:'}</strong>{' '}
                        {attendanceDateTab === 'today'
                          ? isEn ? `Today's attendance (${todayDmy})` : `आज की हाजिरी (${todayDmy})`
                          : isEn ? `Session date (${latestRecordedDate})` : `सत्र दिनांक (${latestRecordedDate})`}
                      </div>
                      {batchQueueItems.length > 0 && batchUnsentCount === 0 && (
                        <div className="text-[11px] font-black text-emerald-800">
                          {isEn
                            ? `✅ WhatsApp alerts sent to all ${batchQueueItems.length} students — no need to resend!`
                            : `✅ सभी ${batchQueueItems.length} छात्रों को WhatsApp संदेश जा चुका है — अब दोबारा भेजने की ज़रूरत नहीं!`}
                        </div>
                      )}
                      {batchCriticalStreakCount > 0 && (
                        <div className="text-[11px] font-black text-rose-900">
                          {isEn
                            ? `🚨 ${batchCriticalStreakCount} student(s) absent for 4+ consecutive days — shown first with a priority notice.`
                            : `🚨 ${batchCriticalStreakCount} छात्र 4+ दिन से लगातार अनुपस्थित हैं — सबसे ऊपर दिखाए गए हैं (विशेष नोटिस तैयार है)।`}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black tabular-nums">
                      <span className="px-2 py-0.5 rounded-lg bg-white/80 border border-current/20">
                        {isEn ? 'Total' : 'कुल'}: {batchQueueItems.length}
                      </span>
                      {batchStreakCount > 0 && (
                        <span className="px-2 py-0.5 rounded-lg bg-rose-100 text-rose-900 border border-rose-300">
                          {isEn ? `🚨 2+ Days Streak: ${batchStreakCount}` : `🚨 लगातार 2+ दिन: ${batchStreakCount}`}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 border border-emerald-300">
                        {isEn ? `✅ Sent: ${batchSentCount}` : `✅ भेजे गए: ${batchSentCount}`}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-amber-100 text-amber-900 border border-amber-300">
                        {isEn ? `⏳ Pending: ${batchUnsentCount}` : `⏳ बाकी: ${batchUnsentCount}`}
                      </span>
                    </div>
                  </div>

                  {onOpenAttendanceCalendar && (
                    <div className="mb-3 flex items-center justify-between gap-2 p-2.5 bg-blue-50/70 border border-blue-200/80 rounded-xl">
                      <span className="text-xs text-blue-900 font-bold flex items-center gap-1.5">
                        <i className="fa-solid fa-calendar-days text-blue-700"></i>
                        <span>{isEn ? 'Full school attendance calendar:' : 'पूरे स्कूल का उपस्थिति व अनुपस्थिति कैलेंडर:'}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onOpenAttendanceCalendar();
                          setActiveModal(null);
                        }}
                        className="px-3 py-1.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold text-xs rounded-xl flex items-center gap-1.5 shadow-2xs cursor-pointer transition-colors"
                      >
                        <i className="fa-solid fa-calendar-check text-amber-400"></i>
                        <span>{isEn ? '📅 Open Monthly Attendance Calendar' : '📅 मासिक हाजिरी कैलेंडर खोलें'}</span>
                      </button>
                    </div>
                  )}

                  {/* WHATSAPP MESSAGE MODE SWITCH: NORMAL DAY (HOMEWORK) VS EXAM DAY */}
                  <div className="mb-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-2.5 sm:p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black text-[#0c2340] flex items-center gap-1.5">
                        <i className="fa-solid fa-comment-dots text-amber-600"></i>
                        <span>{isEn ? 'Choose WhatsApp message type:' : 'WhatsApp संदेश का प्रकार चुनें:'}</span>
                      </span>
                      <div className="inline-flex items-center gap-1.5 bg-white p-1 rounded-xl border border-amber-200">
                        <button
                          type="button"
                          onClick={() => {
                            setAbsentAlertDayType('exam');
                            try {
                              localStorage.setItem('evs_absent_alert_day_mode_v1', 'exam');
                            } catch {}
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                            absentAlertDayType === 'exam'
                              ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <i className="fa-solid fa-file-signature"></i>
                          <span>{isEn ? '📝 Exam Day Alert' : '📝 परीक्षा दिवस अलर्ट'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAbsentAlertDayType('normal');
                            try {
                              localStorage.setItem('evs_absent_alert_day_mode_v1', 'normal');
                            } catch {}
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                            absentAlertDayType === 'normal'
                              ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <i className="fa-solid fa-book-open"></i>
                          <span>{isEn ? '🏫 Regular Day (Homework)' : '🏫 सामान्य दिन (होमवर्क)'}</span>
                        </button>
                      </div>
                    </div>

                    {absentAlertDayType === 'exam' && (
                      <div className="space-y-1.5 pt-1 border-t border-amber-200/70">
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                          <label className="text-[11px] font-black text-slate-800 shrink-0">
                            {isEn ? 'Exam Name (optional):' : 'परीक्षा का नाम (वैकल्पिक):'}
                          </label>
                          <input
                            type="text"
                            value={absentExamLabel}
                            onChange={(e) => setAbsentExamLabel(e.target.value)}
                            placeholder={isEn ? 'e.g. Half-Yearly (2026-27)' : 'जैसे: अर्धवार्षिक (2026-27)'}
                            className="flex-1 px-3 py-1.5 rounded-xl border border-amber-300 bg-white text-xs font-semibold text-slate-900"
                          />
                        </div>
                        <div className="text-[11px] font-bold text-emerald-900 flex items-center gap-1.5">
                          <i className="fa-solid fa-calendar-check text-emerald-700"></i>
                          <span>
                            {isEn
                              ? "Today's missed paper and the next exam paper from each student's class datesheet are automatically included."
                              : 'हर बच्चे की कक्षा के अनुसार Datesheet से आज का छूटा पेपर व अगला पेपर अपने-आप संदेश में जुड़ जाएगा।'}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* FAST BATCH WHATSAPP SENDER BAR & QUEUE RUNNER */}
                  {filteredAbsentees.length > 0 && (
                    <div className="mb-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                            <i className="fa-brands fa-whatsapp text-base"></i>
                          </div>
                          <div>
                            <div className="text-xs font-black text-emerald-950">
                              {isEn ? 'Fast Batch WhatsApp Sender' : 'फ़ास्ट बैच WhatsApp सेंडर (एक के बाद एक तेज़ सूचना)'}
                            </div>
                            <div className="text-[11px] font-semibold text-emerald-800 tabular-nums">
                              {isEn
                                ? `Sent: ${batchSentCount} / ${batchQueueItems.length} · Pending: ${batchUnsentCount}`
                                : `भेजे गए: ${batchSentCount} / ${batchQueueItems.length} · बाकी: ${batchUnsentCount}`}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (!batchSenderOpen) {
                                const firstUnsent = batchQueueItems.findIndex((i) => !i.isSent);
                                if (firstUnsent >= 0) setBatchIndex(firstUnsent);
                              }
                              setBatchSenderOpen((v) => !v);
                            }}
                            className={`px-3 py-1.5 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                              batchSenderOpen
                                ? 'bg-[#0c2340] text-amber-300'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                            }`}
                          >
                            <i className="fa-solid fa-bolt"></i>
                            <span>
                              {batchSenderOpen
                                ? isEn ? 'Close Batch Sender' : 'बैच सेंडर बंद करें'
                                : isEn
                                ? `Send Sequentially (${batchUnsentCount > 0 ? `${batchUnsentCount} left` : 'All done ✓'})`
                                : `क्रम से भेजें (${batchUnsentCount > 0 ? `${batchUnsentCount} बाकी` : 'सभी पूर्ण ✓'})`}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(absentGroupSummaryText);
                                setBatchCopiedNotice(true);
                                setTimeout(() => setBatchCopiedNotice(false), 2500);
                              } catch {}
                            }}
                            className="px-2.5 py-1.5 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            title={isEn ? 'Copy list of all absent students' : 'सभी अनुपस्थित छात्रों की लिस्ट कॉपी करें'}
                          >
                            <i className={`fa-solid ${batchCopiedNotice ? 'fa-check text-emerald-600' : 'fa-copy'}`}></i>
                            <span>{batchCopiedNotice ? (isEn ? 'Copied ✓' : 'कॉपी हो गया ✓') : (isEn ? 'Copy List' : 'लिस्ट कॉपी')}</span>
                          </button>

                          <a
                            href={buildWhatsappUrl('', absentGroupSummaryText)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1.5 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-900 text-xs font-bold inline-flex items-center gap-1.5"
                            title={isEn ? 'Share the full list to a WhatsApp group or teacher' : 'एक क्लिक में WhatsApp ग्रुप या टीचर को पूरी लिस्ट शेयर करें'}
                          >
                            <i className="fa-solid fa-share-nodes"></i>
                            <span>{isEn ? 'Share to Group' : 'ग्रुप में भेजें'}</span>
                          </a>
                        </div>
                      </div>

                      {batchSenderOpen && currentBatchItem && (
                        <div className="bg-white rounded-2xl border border-emerald-200 p-3.5 space-y-3 shadow-xs">
                          {/* Progress Bar */}
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 tabular-nums">
                              <span>
                                {isEn
                                  ? `Progress: ${batchSentCount}/${batchQueueItems.length} done`
                                  : `प्रगति: ${batchSentCount}/${batchQueueItems.length} पूर्ण`}
                              </span>
                              <span>
                                {isEn
                                  ? `Student #${safeBatchIndex + 1} / ${batchQueueItems.length}`
                                  : `छात्र #${safeBatchIndex + 1} / ${batchQueueItems.length}`}
                              </span>
                            </div>
                            <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-emerald-600 transition-all duration-300"
                                style={{
                                  width: `${
                                    batchQueueItems.length > 0
                                      ? Math.round((batchSentCount / batchQueueItems.length) * 100)
                                      : 0
                                  }%`,
                                }}
                              />
                            </div>
                          </div>

                          {batchUnsentCount === 0 && (
                            <div className="px-3 py-2 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-950 text-xs font-black text-center">
                              {isEn
                                ? `✅ WhatsApp alerts sent to all ${batchQueueItems.length} absent students!`
                                : `✅ सभी ${batchQueueItems.length} अनुपस्थित छात्रों को WhatsApp सूचना भेजी जा चुकी है!`}
                            </div>
                          )}

                          {/* Quick Jump Chips */}
                          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto py-0.5">
                            {batchQueueItems.map((item, idx) => {
                              const isActive = idx === safeBatchIndex;
                              return (
                                <button
                                  key={`chip-${item.absentKey}`}
                                  type="button"
                                  onClick={() => setBatchIndex(idx)}
                                  className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-all inline-flex items-center gap-1 ${
                                    isActive
                                      ? 'bg-[#0c2340] text-amber-300 ring-2 ring-amber-400'
                                      : item.isSent
                                      ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                                      : !item.hasValidPhone
                                      ? 'bg-rose-50 text-rose-800 border border-rose-200'
                                      : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                                  }`}
                                >
                                  <span className="tabular-nums">{idx + 1}.</span>
                                  <span className="max-w-[90px] truncate">{item.studentName}</span>
                                  {item.isSent && <span>✓</span>}
                                  {!item.isSent && !item.hasValidPhone && <span>⚠</span>}
                                </button>
                              );
                            })}
                          </div>

                          {/* Active Student Spotlight Card */}
                          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <StudentAvatar
                                  student={currentBatchItem.student}
                                  photoUrl={
                                    currentBatchItem.student ? getStudentPhoto(currentBatchItem.student) : ''
                                  }
                                  size="md"
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <h4 className="font-black text-sm text-slate-900">
                                      {currentBatchItem.studentName}
                                    </h4>
                                    <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-900 text-[10px] font-bold">
                                      {isEn ? 'Class' : 'कक्षा'} {currentBatchItem.className}
                                    </span>
                                    {currentBatchItem.streakStats.consecutiveDays >= 4 ? (
                                      <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black">
                                        {isEn
                                          ? `🚨 ${currentBatchItem.streakStats.consecutiveDays} Days Streak (Special Notice)`
                                          : `🚨 लगातार ${currentBatchItem.streakStats.consecutiveDays} दिन (विशेष नोटिस)`}
                                      </span>
                                    ) : currentBatchItem.streakStats.consecutiveDays >= 2 ? (
                                      <span className="px-2 py-0.5 rounded-full bg-amber-200 border border-amber-400 text-amber-950 text-[10px] font-black">
                                        {isEn
                                          ? `⚠️ Absent ${currentBatchItem.streakStats.consecutiveDays} Days in a Row`
                                          : `⚠️ लगातार ${currentBatchItem.streakStats.consecutiveDays} दिन से अनुपस्थित`}
                                      </span>
                                    ) : null}
                                    {currentBatchItem.isSent && (
                                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-900 text-[10px] font-black">
                                        {isEn ? '✅ Sent' : '✅ भेजा जा चुका है'}
                                        {currentBatchItem.sentInfo?.time ? ` (${currentBatchItem.sentInfo.time})` : ''}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] font-semibold text-slate-600 mt-0.5">
                                    {isEn ? 'Roll' : 'रोल'}: {currentBatchItem.student?.Roll_Number || 'N/A'} ·{' '}
                                    {isEn ? 'Father' : 'पिता'}:{' '}
                                    {currentBatchItem.student?.Father_Name || 'N/A'} ·{' '}
                                    {currentBatchItem.hasValidPhone ? (
                                      <span className="font-black text-emerald-800 tabular-nums">
                                        📞 {currentBatchItem.phone}
                                      </span>
                                    ) : (
                                      <span className="font-black text-rose-700">
                                        {isEn ? '⚠️ Mobile number not saved' : '⚠️ मोबाइल नंबर दर्ज नहीं है'}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBatchIndex(
                                      (safeBatchIndex - 1 + batchQueueItems.length) %
                                        batchQueueItems.length
                                    )
                                  }
                                  className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                                >
                                  {isEn ? '← Previous' : '← पिछला'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBatchIndex((safeBatchIndex + 1) % batchQueueItems.length)
                                  }
                                  className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                                >
                                  {isEn ? 'Skip / Next →' : 'छोड़ें / अगला →'}
                                </button>
                              </div>
                            </div>

                            {currentBatchItem.isSent && (
                              <div className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-black flex items-center justify-between gap-2">
                                <span>
                                  {isEn
                                    ? `✅ WhatsApp message already sent to this student${currentBatchItem.sentInfo?.time ? ` (${currentBatchItem.sentInfo.time})` : ''} — no need to resend.`
                                    : `✅ इस छात्र को WhatsApp मैसेज हो चुका है${currentBatchItem.sentInfo?.time ? ` (${currentBatchItem.sentInfo.time})` : ''} — दोबारा भेजने की ज़रूरत नहीं।`}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    unmarkAbsentAlertSent(
                                      currentBatchItem.rec.Student_ID,
                                      currentBatchItem.rec.Date || todayYmd
                                    )
                                  }
                                  className="text-[10px] font-bold text-slate-600 hover:text-rose-700 underline cursor-pointer shrink-0"
                                >
                                  {isEn ? 'Unmark' : 'अनमार्क करें'}
                                </button>
                              </div>
                            )}

                            <div className="bg-white border border-slate-200 rounded-xl p-2.5 text-[11px] text-slate-700 whitespace-pre-wrap max-h-28 overflow-y-auto leading-relaxed">
                              {currentBatchItem.message}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <a
                                href={currentBatchItem.whatsappUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => {
                                  const sentKey = currentBatchItem.absentKey;
                                  logWhatsappAlertBackup({
                                    alertType: 'Absent Alert',
                                    recipientType: 'Parent',
                                    recipientId: currentBatchItem.rec.Student_ID,
                                    recipientName: currentBatchItem.studentName,
                                    classOrRole: currentBatchItem.className,
                                    amount: 0,
                                    mobile: currentBatchItem.phone,
                                    summary: currentBatchItem.message.replace(/\*/g, '').slice(0, 200),
                                    sentBy: 'Manager',
                                  }).catch(() => {});
                                  markAbsentAlertSent(
                                    currentBatchItem.rec.Student_ID,
                                    currentBatchItem.rec.Date || todayYmd,
                                    'whatsapp'
                                  );
                                  setTimeout(() => {
                                    advanceToNextUnsent(safeBatchIndex, sentKey);
                                  }, 250);
                                }}
                                className={`flex-1 min-w-[210px] px-4 py-2.5 rounded-xl text-xs sm:text-sm font-black inline-flex items-center justify-center gap-2 transition-colors ${
                                  currentBatchItem.isSent
                                    ? 'bg-white hover:bg-emerald-50 text-emerald-900 border border-emerald-300'
                                    : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                                }`}
                              >
                                <i className="fa-brands fa-whatsapp text-base"></i>
                                <span>
                                  {currentBatchItem.isSent
                                    ? isEn
                                      ? `Resend (${currentBatchItem.studentName}) → Next`
                                      : `दोबारा भेजें (${currentBatchItem.studentName}) → अगला`
                                    : currentBatchItem.hasValidPhone
                                    ? isEn
                                      ? `Open WhatsApp & Send (${currentBatchItem.studentName}) → Next`
                                      : `WhatsApp खोलें व भेजें (${currentBatchItem.studentName}) → अगला`
                                    : isEn
                                    ? 'Open WhatsApp (Choose Contact) → Next'
                                    : 'WhatsApp खोलें (नंबर चुनें) → अगला'}
                                </span>
                              </a>

                              {!currentBatchItem.isSent && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const sentKey = currentBatchItem.absentKey;
                                    markAbsentAlertSent(
                                      currentBatchItem.rec.Student_ID,
                                      currentBatchItem.rec.Date || todayYmd,
                                      'manual'
                                    );
                                    advanceToNextUnsent(safeBatchIndex, sentKey);
                                  }}
                                  className="px-3 py-2.5 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-900 text-xs font-bold cursor-pointer"
                                >
                                  {isEn ? '✓ Mark Sent' : '✓ भेजा मार्क करें'}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Status Filter Tabs (All / Pending / Sent) */}
                  {batchQueueItems.length > 0 && (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200">
                        {(
                          [
                            { id: 'all', label: isEn ? `All (${batchQueueItems.length})` : `सभी (${batchQueueItems.length})` },
                            { id: 'pending', label: isEn ? `⏳ Pending (${batchUnsentCount})` : `⏳ बाकी (${batchUnsentCount})` },
                            { id: 'sent', label: isEn ? `✅ Sent (${batchSentCount})` : `✅ भेजे गए (${batchSentCount})` },
                            { id: 'streak', label: isEn ? `⚠️ 2+ Days (${batchStreakCount})` : `⚠️ लगातार 2+ दिन (${batchStreakCount})` },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setAbsentSentFilter(tab.id)}
                            className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-black cursor-pointer transition-colors tabular-nums ${
                              absentSentFilter === tab.id
                                ? tab.id === 'streak'
                                  ? 'bg-rose-700 text-white shadow-xs'
                                  : 'bg-[#0c2340] text-amber-300 shadow-xs'
                                : 'text-slate-700 hover:bg-white'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                      {loadingWaLogs && (
                        <span className="text-[11px] font-bold text-slate-500 inline-flex items-center gap-1.5">
                          <i className="fa-solid fa-rotate fa-spin text-emerald-600"></i>
                          {isEn ? 'Syncing sent messages...' : 'भेजे गए संदेश सिंक हो रहे हैं...'}
                        </span>
                      )}
                    </div>
                  )}

                  {filteredAbsentees.length === 0 ? (
                    <div className="text-center py-12 text-slate-400">
                      <i className="fa-solid fa-calendar-check text-4xl mb-3 text-emerald-500"></i>
                      <p className="font-semibold text-sm text-slate-800">
                        {isEn ? 'No absent students!' : 'कोई अनुपस्थित छात्र नहीं!'}
                      </p>
                      <p className="text-xs mt-1 text-slate-500">
                        {todayAttendanceRecords.length === 0
                          ? isEn
                            ? "No absences recorded in today's attendance sheet yet."
                            : 'आज की उपस्थिति शीट में अभी तक कोई अनुपस्थिति दर्ज नहीं है।'
                          : isEn
                          ? 'All students are marked present today.'
                          : 'आज सभी छात्र उपस्थित दर्ज हैं।'}
                      </p>
                    </div>
                  ) : visibleAbsentees.length === 0 ? (
                    <div className="text-center py-10 px-4 rounded-2xl border border-emerald-200 bg-emerald-50/60 space-y-2">
                      <p className="font-black text-sm text-emerald-950">
                        {absentSentFilter === 'pending'
                          ? isEn
                            ? '✅ WhatsApp sent to all absent students — none pending!'
                            : '✅ सभी अनुपस्थित छात्रों को WhatsApp भेजा जा चुका है — अब कोई बाकी नहीं है!'
                          : absentSentFilter === 'streak'
                          ? isEn
                            ? '✅ No student has been absent for 2+ consecutive days!'
                            : '✅ आज कोई भी छात्र लगातार 2 या अधिक दिन से अनुपस्थित नहीं है!'
                          : isEn
                          ? 'No WhatsApp messages have been sent yet.'
                          : 'अभी तक किसी छात्र को WhatsApp संदेश नहीं भेजा गया है।'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setAbsentSentFilter(absentSentFilter === 'pending' ? 'sent' : 'all')}
                        className="px-3 py-1.5 rounded-xl bg-white border border-emerald-300 text-emerald-900 text-xs font-bold cursor-pointer hover:bg-emerald-100"
                      >
                        {absentSentFilter === 'pending'
                          ? isEn ? 'View Sent Students' : 'भेजे गए छात्र देखें'
                          : isEn ? 'View All Students' : 'सभी छात्र देखें'}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {visibleAbsentees.map((item, idx) => {
                        const {
                          rec,
                          student: st,
                          phone,
                          isSent,
                          sentInfo,
                          streakStats,
                          className: classNameLabel,
                          paperInfo,
                          message: builtMsg,
                        } = item;
                        const isCriticalStreak = streakStats.consecutiveDays >= 4;
                        const isWarningStreak = streakStats.consecutiveDays >= 2 && !isCriticalStreak;

                        return (
                          <div
                            key={rec.Behavior_ID || `${rec.Student_ID}-${idx}`}
                            className={`p-3.5 rounded-2xl border transition-all flex flex-col gap-2.5 ${
                              isSent
                                ? 'bg-emerald-50/50 border-emerald-300 hover:border-emerald-400'
                                : isCriticalStreak
                                ? 'bg-rose-50/60 border-rose-400 ring-1 ring-rose-300 hover:shadow-sm'
                                : isWarningStreak
                                ? 'bg-amber-50/40 border-amber-300 hover:border-amber-400 hover:shadow-xs'
                                : 'bg-white border-rose-200 hover:border-rose-400 hover:shadow-xs'
                            }`}
                          >
                            {isCriticalStreak && (
                              <div className="px-2.5 py-1.5 rounded-xl bg-rose-600 text-white text-[11px] font-black flex flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5">
                                  <i className="fa-solid fa-triangle-exclamation"></i>
                                  <span>
                                    {isEn
                                      ? `🚨 Critical: Absent ${streakStats.consecutiveDays} consecutive days — send special Principal notice!`
                                      : `🚨 गंभीर: लगातार ${streakStats.consecutiveDays} दिन से अनुपस्थित — प्रधानाचार्य / विशेष नोटिस भेजें!`}
                                  </span>
                                </span>
                                <span className="text-[10px] font-bold bg-white/20 px-2 py-0.5 rounded-lg tabular-nums">
                                  {isEn
                                    ? `${streakStats.absentLast30Days} A in 30 days`
                                    : `30 दिन में कुल ${streakStats.absentLast30Days} दिन A`}
                                </span>
                              </div>
                            )}
                            {isWarningStreak && (
                              <div className="px-2.5 py-1 rounded-xl bg-amber-100 border border-amber-300 text-amber-950 text-[11px] font-black flex flex-wrap items-center justify-between gap-2">
                                <span>
                                  {isEn
                                    ? `⚠️ Absent ${streakStats.consecutiveDays} consecutive days (follow up regularly)`
                                    : `⚠️ लगातार ${streakStats.consecutiveDays} दिन से अनुपस्थित (नियमित फ़ॉलो-अप करें)`}
                                </span>
                                <span className="text-[10px] font-bold text-amber-900 tabular-nums">
                                  {isEn
                                    ? `${streakStats.absentLast30Days} A in 30 days`
                                    : `30 दिन में कुल ${streakStats.absentLast30Days} दिन A`}
                                </span>
                              </div>
                            )}
                            {isSent && (
                              <div className="px-2.5 py-1.5 rounded-xl bg-emerald-100/90 border border-emerald-300 text-emerald-950 text-[11px] font-black flex flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5">
                                  <i className="fa-solid fa-circle-check text-emerald-700"></i>
                                  <span>
                                    {isEn
                                      ? `WhatsApp sent${sentInfo?.time ? ` (${sentInfo.time})` : ''} — no need to resend`
                                      : `WhatsApp हो गया${sentInfo?.time ? ` (${sentInfo.time})` : ''} — दोबारा भेजने की ज़रूरत नहीं`}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    unmarkAbsentAlertSent(rec.Student_ID, rec.Date || todayYmd)
                                  }
                                  className="text-[10px] font-bold text-slate-600 hover:text-rose-700 inline-flex items-center gap-1 cursor-pointer"
                                  title={isEn ? 'Move back to pending if marked by mistake' : 'अगर गलती से मार्क हो गया हो तो वापस बाकी में डालें'}
                                >
                                  <i className="fa-solid fa-rotate-left text-[9px]"></i>
                                  <span>{isEn ? 'Unmark' : 'अनमार्क'}</span>
                                </button>
                              </div>
                            )}

                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <StudentAvatar
                                  student={st}
                                  photoUrl={st ? getStudentPhoto(st) : ''}
                                  size="md"
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <h4 className="font-extrabold text-sm text-slate-900">
                                      {st?.Student_Name || `${isEn ? 'Student' : 'छात्र'} ${rec.Student_ID}`}
                                    </h4>
                                    <span className="text-[10px] font-bold px-1.5 py-0.2 bg-blue-100 text-blue-900 rounded">
                                      {isEn ? 'Class' : 'कक्षा'} {classNameLabel}
                                    </span>
                                    <span className="text-[10px] font-bold px-2 py-0.2 bg-rose-100 text-rose-800 rounded-full">
                                      {isEn ? '❌ Absent' : '❌ अनुपस्थित'}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-1 flex-wrap">
                                    <span>{isEn ? 'Roll' : 'रोल'}: {st?.Roll_Number || 'N/A'}</span>
                                    <span>•</span>
                                    <span>{isEn ? 'Father' : 'पिता'}: {st?.Father_Name || 'N/A'}</span>
                                    <span>•</span>
                                    <span>{isEn ? 'Date' : 'तारीख'}: {rec.Date || todayDmy}</span>
                                  </div>
                                  {paperInfo && (paperInfo.todayPaper || paperInfo.nextPaperText) && (
                                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                      {paperInfo.todayPaper && (
                                        <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[10px] font-black text-amber-950">
                                          {isEn ? `📘 Today's Paper: ${paperInfo.todayPaper}` : `📘 आज का पेपर: ${paperInfo.todayPaper}`}
                                        </span>
                                      )}
                                      {paperInfo.nextPaperText && (
                                        <span className="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[10px] font-black text-blue-950">
                                          {isEn ? `📅 Next: ${paperInfo.nextPaperText}` : `📅 अगला: ${paperInfo.nextPaperText}`}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                  {streakStats.recentDates.length > 1 && (
                                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                      <span className="text-[10px] font-bold text-slate-500 mr-0.5">
                                        {isEn ? 'Recent record:' : 'पिछला रिकॉर्ड:'}
                                      </span>
                                      {streakStats.recentDates.map((d) => (
                                        <span
                                          key={`${rec.Student_ID}-${d.dateYmd}`}
                                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-black tabular-nums border ${
                                            d.isPresent
                                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                              : 'bg-rose-100 text-rose-900 border-rose-300'
                                          }`}
                                          title={
                                            d.isPresent
                                              ? isEn ? `${d.shortLabel}: Present` : `${d.shortLabel}: उपस्थित`
                                              : isEn ? `${d.shortLabel}: Absent` : `${d.shortLabel}: अनुपस्थित`
                                          }
                                        >
                                          {d.shortLabel} {d.isPresent ? 'P' : 'A'}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {rec.Remark && rec.Remark !== 'OK' && (
                                    <div className="text-[11px] text-slate-600 italic mt-0.5">
                                      {isEn ? 'Remark' : 'टिप्पणी'}: &quot;{rec.Remark}&quot;
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 flex-wrap">
                                {onOpenAttendanceCalendar && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onOpenAttendanceCalendar(st || undefined);
                                      setActiveModal(null);
                                    }}
                                    className="px-2.5 py-1.5 bg-blue-50 hover:bg-[#0c2340] hover:text-amber-300 text-blue-900 border border-blue-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                                    title={isEn ? "Open this student's monthly attendance calendar" : 'इस छात्र का मासिक हाजिरी कैलेंडर खोलें'}
                                  >
                                    <i className="fa-solid fa-calendar-days text-[10px]"></i>
                                    <span>{isEn ? 'Calendar' : 'कैलेंडर'}</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => {
                                    openWhatsappAlert(phone, builtMsg, {
                                      alertType: 'Absent Alert',
                                      recipientType: 'Parent',
                                      recipientId: rec.Student_ID,
                                      recipientName: st?.Student_Name || `Student ${rec.Student_ID}`,
                                      classOrRole: classNameLabel,
                                      amount: 0,
                                      sentBy: 'Manager',
                                    });
                                    markAbsentAlertSent(rec.Student_ID, rec.Date || todayYmd, 'whatsapp');
                                  }}
                                  className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                                    isSent
                                      ? 'bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300'
                                      : isCriticalStreak
                                      ? 'bg-rose-700 hover:bg-rose-800 text-white shadow-xs'
                                      : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                                  }`}
                                  title={
                                    isSent
                                      ? isEn ? 'Message already sent — resend if needed' : 'संदेश पहले ही भेजा जा चुका है — ज़रूरत हो तो दोबारा भेजें'
                                      : isCriticalStreak
                                      ? isEn ? `Send special Principal notice for ${streakStats.consecutiveDays} consecutive absences` : `लगातार ${streakStats.consecutiveDays} दिन अनुपस्थिति का विशेष प्रधानाचार्य नोटिस भेजें`
                                      : phone
                                      ? isEn ? `Send WhatsApp alert to parent: ${phone}` : `अभिभावक को WhatsApp सूचना भेजें: ${phone}`
                                      : isEn ? 'Open WhatsApp absence alert' : 'WhatsApp अनुपस्थिति अलर्ट खोलें'
                                  }
                                >
                                  <i className="fa-brands fa-whatsapp text-sm"></i>
                                  <span>
                                    {isSent
                                      ? isEn ? 'Resend' : 'दोबारा भेजें'
                                      : isCriticalStreak
                                      ? isEn ? 'Send Special Notice' : 'विशेष नोटिस भेजें'
                                      : streakStats.consecutiveDays >= 2
                                      ? isEn ? `${streakStats.consecutiveDays}-Day Notice` : `${streakStats.consecutiveDays} दिन नोटिस`
                                      : isEn ? 'WhatsApp Alert' : 'WhatsApp सूचना'}
                                  </span>
                                </button>

                                {phone ? (
                                  <a
                                    href={`tel:${phone}`}
                                    className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
                                    title={isEn ? `Call to inquire about absence: ${phone}` : `अनुपस्थिति के कारण जानने हेतु कॉल करें: ${phone}`}
                                  >
                                    <i className="fa-solid fa-phone text-[10px]"></i>
                                    <span>{isEn ? 'Call' : 'कॉल'}</span>
                                  </a>
                                ) : (
                                  <span className="text-[10px] text-slate-400 bg-slate-100 px-2.5 py-1 rounded-lg">
                                    {isEn ? 'No Phone' : 'फ़ोन नहीं'}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                    </>
                  )}
                </>
              )}

              {/* ================================================================= */}
              {/* MODAL 4: FAULTY BEHAVIOUR & CAUTION STUDENTS                      */}
              {/* ================================================================= */}
              {activeModal === 'faultyBehavior' && (
                <>
                  {/* Date Window + Category + Resolved Filter Toolbar */}
                  <div className="mb-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 p-2.5 rounded-2xl">
                      {/* Date Window Pills */}
                      <div className="flex flex-wrap items-center gap-1">
                        {(
                          [
                            { id: 'today', label: isEn ? 'Today' : 'आज' },
                            { id: '7d', label: isEn ? 'Last 7 Days' : 'पिछले 7 दिन' },
                            { id: '30d', label: isEn ? '30 Days' : '30 दिन' },
                            { id: 'all', label: isEn ? 'All Past' : 'सभी पुराने' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setFaultyDateWindow(opt.id)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                              faultyDateWindow === opt.id
                                ? 'bg-[#0c2340] text-amber-300 shadow-2xs'
                                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      {/* Category Filter */}
                      <div className="flex flex-wrap items-center gap-1">
                        {(
                          [
                            { id: 'all', label: isEn ? 'All Types' : 'सभी प्रकार' },
                            { id: 'discipline', label: isEn ? '🚨 Discipline' : '🚨 अनुशासन' },
                            { id: 'hygiene', label: isEn ? '🧼 Hygiene' : '🧼 साफ-सफाई' },
                            { id: 'homework', label: isEn ? '📚 Homework' : '📚 होमवर्क' },
                          ] as const
                        ).map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => setFaultyCategoryFilter(cat.id)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                              faultyCategoryFilter === cat.id
                                ? 'bg-amber-600 text-white shadow-2xs'
                                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {cat.label}
                          </button>
                        ))}
                      </div>

                      {/* Active vs Resolved Switch */}
                      <button
                        type="button"
                        onClick={() => setFaultyShowResolved(!faultyShowResolved)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer border transition-colors ${
                          faultyShowResolved
                            ? 'bg-emerald-600 text-white border-emerald-700'
                            : 'bg-white text-emerald-800 border-emerald-300 hover:bg-emerald-50'
                        }`}
                      >
                        {faultyShowResolved
                          ? isEn ? '✓ Showing Resolved' : '✓ हल किए गए दिख रहे हैं'
                          : isEn ? '✓ View Resolved' : '✓ हल किए गए देखें'}
                      </button>
                    </div>

                    <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {isEn ? (
                          <><strong>Accurate Conduct Report:</strong> Absent and attendance-only records are excluded · One combined card per student</>
                        ) : (
                          <><strong>सही आचरण रिपोर्ट:</strong> अनुपस्थित और केवल हाजिरी वाले छात्र अब यहाँ नहीं जुड़ेंगे · एक छात्र का एक संयुक्त कार्ड</>
                        )}
                      </span>
                      <span className="text-[11px] font-black tabular-nums">
                        {isEn
                          ? `${filteredFaultyGroupedStudents.length} student(s) (${faultyShowResolved ? 'Resolved' : 'Active'})`
                          : `${filteredFaultyGroupedStudents.length} छात्र (${faultyShowResolved ? 'हल किए गए' : 'सक्रिय'})`}
                      </span>
                    </div>

                    {faultyNotice && (
                      <div className="px-3 py-2 bg-emerald-50 border border-emerald-300 rounded-xl text-xs font-bold text-emerald-900">
                        {faultyNotice}
                      </div>
                    )}
                  </div>

                  {filteredFaultyGroupedStudents.length === 0 ? (
                    <div className="text-center py-10 text-slate-400 space-y-2.5">
                      <i className="fa-solid fa-award text-4xl text-amber-500"></i>
                      <p className="font-semibold text-sm text-slate-800">
                        {faultyShowResolved
                          ? isEn
                            ? 'No cases have been marked as resolved yet.'
                            : 'अभी तक कोई मामला हल किया हुआ मार्क नहीं किया गया है।'
                          : isEn
                          ? 'No conduct cautions in the selected period!'
                          : 'चुनी गई अवधि में कोई आचरण चेतावनी नहीं है!'}
                      </p>
                      <p className="text-xs text-slate-500">
                        {faultyShowResolved
                          ? isEn
                            ? 'Turn off "Showing Resolved" above to return to the active list.'
                            : 'सक्रिय सूची पर वापस जाने के लिए ऊपर "हल किए गए दिख रहे हैं" बटन बंद करें।'
                          : isEn
                          ? 'Absent and attendance-only records are automatically excluded.'
                          : 'अनुपस्थित और केवल हाजिरी वाले रिकॉर्ड अब अपने आप अलग कर दिए गए हैं।'}
                      </p>
                      {!faultyShowResolved && faultyDateWindow !== 'all' && faultyAllUnresolvedStudentCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setFaultyDateWindow('all')}
                          className="mt-2 px-4 py-2 rounded-xl bg-[#0c2340] hover:bg-blue-950 text-amber-300 text-xs font-bold cursor-pointer"
                        >
                          {isEn
                            ? `View Past Records (${faultyAllUnresolvedStudentCount} students)`
                            : `पिछले रिकॉर्ड देखें (${faultyAllUnresolvedStudentCount} छात्र)`}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {filteredFaultyGroupedStudents.map((grp) => {
                        const phone = getStudentPhone(grp.student);
                        const studentDisplayName = grp.student?.Student_Name || `${isEn ? 'Student' : 'छात्र'} ${grp.latestRecord.Student_ID}`;
                        const catLabels = Array.from(grp.categories).map((c) =>
                          c === 'discipline'
                            ? isEn ? '🚨 Discipline' : '🚨 अनुशासन'
                            : c === 'hygiene'
                            ? isEn ? '🧼 Hygiene' : '🧼 साफ-सफाई'
                            : isEn ? '📚 Homework' : '📚 होमवर्क'
                        );
                        const waText = isEn
                          ? `Hello, update from ${getSchoolConfig().schoolDisplayName}: A teacher has noted an attention item (${catLabels.join(', ')}) for your child ${studentDisplayName} (Class ${getClassName(grp.classNameVal)})${grp.latestRemark ? `: "${grp.latestRemark}"` : ''}. Kindly look into this.`
                          : `नमस्ते, ${getSchoolConfig().schoolDisplayName} से सूचना: आपके बच्चे ${studentDisplayName} (कक्षा ${getClassName(grp.classNameVal)}) के संबंध में शिक्षक द्वारा (${catLabels.join(', ')}) पर ध्यान देने का नोट दर्ज किया गया है${grp.latestRemark ? `: "${grp.latestRemark}"` : ''}। कृपया इस पर ध्यान दें।`;

                        return (
                          <div
                            key={grp.studentKey}
                            className="bg-white p-3.5 rounded-2xl border border-amber-200 hover:border-amber-400 hover:shadow-xs transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              <StudentAvatar
                                student={grp.student}
                                photoUrl={grp.student ? getStudentPhoto(grp.student) : ''}
                                size="md"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <h4 className="font-extrabold text-sm text-slate-900">
                                    {studentDisplayName}
                                  </h4>
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 bg-blue-100 text-blue-900 rounded">
                                    {isEn ? 'Class' : 'कक्षा'} {getClassName(grp.classNameVal)}
                                  </span>
                                  <span className="text-[10px] font-mono text-slate-500">
                                    {isEn ? 'Latest' : 'अंतिम'}: {grp.latestDate}
                                  </span>
                                  {grp.occurrences > 1 && (
                                    <span className="text-[10px] font-black px-1.5 py-0.5 bg-rose-100 text-rose-800 rounded">
                                      {isEn ? `🔁 Logged ${grp.occurrences}×` : `🔁 ${grp.occurrences} बार दर्ज`}
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {catLabels.map((lbl) => (
                                    <span
                                      key={lbl}
                                      className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900"
                                    >
                                      {lbl}
                                    </span>
                                  ))}
                                </div>
                                <div className="text-xs font-semibold text-amber-900 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200/80 mt-1.5">
                                  ⚠ {grp.issues[0]}
                                </div>
                                {grp.latestRemark && grp.latestRemark !== grp.issues[0] && (
                                  <div className="text-[11px] text-slate-600 mt-1">
                                    {isEn ? 'Teacher Remark' : 'शिक्षक टिप्पणी'}: <em>&quot;{grp.latestRemark}&quot;</em>
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                              {phone && (
                                <>
                                  <a
                                    href={`tel:${phone}`}
                                    className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
                                    title={isEn ? `Call parent: ${phone}` : `अभिभावक से बात करें: ${phone}`}
                                  >
                                    <i className="fa-solid fa-phone text-[10px]"></i>
                                    <span>{isEn ? 'Call' : 'कॉल'}</span>
                                  </a>
                                  <a
                                    href={buildWhatsappUrl(phone, waText)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1 shadow-xs transition-colors"
                                    title={isEn ? 'Notify parent on WhatsApp' : 'अभिभावक को WhatsApp पर सूचित करें'}
                                  >
                                    <i className="fa-brands fa-whatsapp text-xs"></i>
                                    <span>{isEn ? 'Alert' : 'अलर्ट'}</span>
                                  </a>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  handleResolveStudentFaults(grp.recKeys, studentDisplayName, !faultyShowResolved)
                                }
                                className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors border ${
                                  faultyShowResolved
                                    ? 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300'
                                    : 'bg-[#0c2340] hover:bg-blue-950 text-amber-300 border-[#0c2340]'
                                }`}
                                title={
                                  faultyShowResolved
                                    ? isEn ? 'Return to active list' : 'वापस सक्रिय सूची में भेजें'
                                    : isEn ? 'Mark resolved after follow-up' : 'बात हो जाने के बाद हल मार्क करें'
                                }
                              >
                                {faultyShowResolved
                                  ? isEn ? '↩️ Reopen' : '↩️ पुनः खोलें'
                                  : isEn ? '✓ Resolved' : '✓ हल हो गया'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* MODAL FOOTER */}
            <div className="px-5 py-3 bg-slate-100 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500 shrink-0">
              <span>
                <i className="fa-solid fa-shield-check text-emerald-600 mr-1.5"></i>
                {getSchoolConfig().schoolDisplayName} {isEn ? 'Manager Portal' : 'प्रबंधक पोर्टल'}
              </span>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-xl transition-colors cursor-pointer"
              >
                {isEn ? 'Close' : 'बंद करें'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default ManagerOverviewModals;
