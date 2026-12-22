import React, { useEffect, useMemo, useState } from 'react';
import {
  EffectiveFeeRecoveryRole,
  FeeCollectionRecord,
  FeeFollowUpChannel,
  FeeFollowUpRecord,
  FeeFollowUpStatus,
  FeeInstallmentItem,
  FeeInstallmentPlan,
  FeePromiseRecord,
  FeeRecoverySnapshot,
  SchoolUser,
  StaffFeeRecoveryRole,
  Student,
} from '../types';
import { getLocalDateYMD, getLocalMonthYM, formatLocalDateTime } from '../utils/localTime';
import { getStudentHeadPaymentStatus, normalizeStudentId } from '../utils/feeCalculation';
import { saveFeePromiseToServer, formatPromiseDateDisplay } from '../utils/feePromiseHelper';
import {
  buildRecoveryStudentRows,
  classMatchesTeacherScope,
  computeClassRecoveryBreakdown,
  computeStaffRecoveryPerformance,
  fetchFeeRecoveryBundle,
  getPrimaryStaffRoleKey,
  getStaffConfiguredRole,
  isAdminDesignation,
  parseAssignedClassList,
  RecoveryFilterMode,
  RecoveryStudentRow,
  resolveUserFeeRecoveryRole,
  saveFeeFollowupOnServer,
  saveFeeInstallmentPlanOnServer,
  saveFeeRecoveryConfigOnServer,
  saveRecoveryTargetOnServer,
  triggerRecoveryWhatsappAndLog,
} from '../utils/feeRecoveryHelper';
import { useLanguage } from '../contexts/LanguageContext';

interface FeeRecoveryWorkspaceProps {
  students: Student[];
  feeRecords: FeeCollectionRecord[];
  feePromises: FeePromiseRecord[];
  usersList: SchoolUser[];
  currentUser: Partial<SchoolUser> | null;
  effectiveRole: EffectiveFeeRecoveryRole;
  snapshot: FeeRecoverySnapshot;
  onSnapshotUpdated: (next: FeeRecoverySnapshot) => void;
  onPromisesUpdated?: (next: FeePromiseRecord[]) => void;
  getClassName: (c: string | undefined | null) => string;
  onOpenAddFeeModal?: (studentId: string) => void;
  onOpenStudentLedger?: (student: Student) => void;
  onRefreshFees?: () => void;
  initialSubTab?: RecoverySubTab;
  subTabEpoch?: number;
}

type RecoverySubTab = 'queue' | 'classes' | 'installments' | 'targets' | 'controls';

const FOLLOWUP_STATUS_OPTIONS: Array<{ value: FeeFollowUpStatus; en: string; hi: string; color: string }> = [
  { value: 'Called', en: '📞 Called', hi: '📞 कॉल पर बात हुई', color: 'bg-blue-100 text-blue-900 border-blue-200' },
  { value: 'Promised', en: '🤝 Payment Promised', hi: '🤝 भुगतान का वादा', color: 'bg-amber-100 text-amber-950 border-amber-300' },
  { value: 'Partial Paid', en: '💵 Partial Paid', hi: '💵 आंशिक भुगतान', color: 'bg-emerald-100 text-emerald-900 border-emerald-200' },
  { value: 'WhatsApp Sent', en: '💬 WhatsApp Sent', hi: '💬 WhatsApp रिमाइंडर भेजा', color: 'bg-teal-100 text-teal-900 border-teal-200' },
  { value: 'No Answer', en: '📵 No Answer', hi: '📵 कॉल रिसीव नहीं', color: 'bg-slate-100 text-slate-800 border-slate-300' },
  { value: 'Switched Off', en: '📴 Switched Off', hi: '📴 फोन बंद', color: 'bg-slate-200 text-slate-900 border-slate-300' },
  { value: 'Visit Scheduled', en: '🏫 Office Visit Scheduled', hi: '🏫 ऑफिस विज़िट तय', color: 'bg-indigo-100 text-indigo-900 border-indigo-200' },
  { value: 'Dispute', en: '⚠️ Under Review / Dispute', hi: '⚠️ जांच / विवाद', color: 'bg-rose-100 text-rose-900 border-rose-200' },
  { value: 'Settled', en: '✅ Settled', hi: '✅ पूर्ण चुकता', color: 'bg-emerald-200 text-emerald-950 border-emerald-300' },
];

const getStatusBadgeClass = (st?: string): string => {
  const hit = FOLLOWUP_STATUS_OPTIONS.find((o) => o.value === st);
  return hit?.color || 'bg-slate-100 text-slate-800 border-slate-200';
};

const getFollowupStatusLabel = (st: string | undefined, isEn: boolean): string => {
  const hit = FOLLOWUP_STATUS_OPTIONS.find((o) => o.value === st);
  if (!hit) return st || '';
  return isEn ? hit.en.replace(/^[^\w\s₹]+\s*/, '') : hit.hi.replace(/^[^\u0900-\u097Fa-zA-Z0-9]+\s*/, '');
};

const getChannelLabel = (ch: FeeFollowUpChannel, isEn: boolean): string => {
  if (isEn) return ch;
  if (ch === 'Call') return 'कॉल';
  if (ch === 'WhatsApp') return 'WhatsApp';
  if (ch === 'Office Visit') return 'ऑफिस भेंट';
  return ch;
};

const getInstallmentStatusLabel = (st: string, isEn: boolean): string => {
  if (isEn) return st;
  if (st === 'Paid') return 'जमा';
  if (st === 'Overdue') return 'अतिदेय';
  if (st === 'Pending') return 'लंबित';
  if (st === 'Partial') return 'आंशिक';
  return st;
};

export const FeeRecoveryWorkspace: React.FC<FeeRecoveryWorkspaceProps> = ({
  students,
  feeRecords,
  feePromises,
  usersList,
  currentUser,
  effectiveRole,
  snapshot,
  onSnapshotUpdated,
  onPromisesUpdated,
  getClassName,
  onOpenAddFeeModal,
  onOpenStudentLedger,
  onRefreshFees,
  initialSubTab,
  subTabEpoch = 0,
}) => {
  const { isEn } = useLanguage();
  const isAdmin = effectiveRole === 'admin';
  const isFeeIncharge = effectiveRole === 'fee_incharge';
  const isClassTeacher = effectiveRole === 'class_teacher';
  const canCollectPayments = isAdmin || isFeeIncharge;

  const [subTab, setSubTab] = useState<RecoverySubTab>(initialSubTab || 'queue');
  const [filterMode, setFilterMode] = useState<RecoveryFilterMode>('today_queue');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [villageFilter, setVillageFilter] = useState<string>('all');
  const [agingFilter, setAgingFilter] = useState<'all' | 'overdue_1' | 'overdue_2plus'>('all');
  const [feeHeadFilter, setFeeHeadFilter] = useState<'all' | 'tuition' | 'exam' | 'transport' | 'admission' | 'books'>('all');
  const [dueRangeFilter, setDueRangeFilter] = useState<'all' | '1_1000' | '1001_3000' | '3000_plus'>('all');
  const [recoverySortBy, setRecoverySortBy] = useState<'urgency' | 'due_desc' | 'due_asc' | 'name_asc'>('urgency');
  const [showMoreRecoveryFilters, setShowMoreRecoveryFilters] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [expandedStudentId, setExpandedStudentId] = useState<string | null>(null);
  const [isSyncingBundle, setIsSyncingBundle] = useState<boolean>(false);
  const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, subTabEpoch]);

  // Follow-up Modal State
  const [followupTarget, setFollowupTarget] = useState<RecoveryStudentRow | null>(null);
  const [fChannel, setFChannel] = useState<FeeFollowUpChannel>('Call');
  const [fStatus, setFStatus] = useState<FeeFollowUpStatus>('Called');
  const [fNote, setFNote] = useState<string>('');
  const [fNextDate, setFNextDate] = useState<string>(() =>
    getLocalDateYMD(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000))
  );
  const [fPromisedAmt, setFPromisedAmt] = useState<string>('');
  const [fPromisedDate, setFPromisedDate] = useState<string>(() => getLocalDateYMD());
  const [fSaving, setFSaving] = useState<boolean>(false);

  // Installment Plan Modal State
  const [planTarget, setPlanTarget] = useState<RecoveryStudentRow | null>(null);
  const [planCount, setPlanCount] = useState<number>(3);
  const [planFirstDate, setPlanFirstDate] = useState<string>(() => getLocalDateYMD());
  const [planGapDays, setPlanGapDays] = useState<number>(15);
  const [planItems, setPlanItems] = useState<FeeInstallmentItem[]>([]);
  const [planNotes, setPlanNotes] = useState<string>('');
  const [planSaving, setPlanSaving] = useState<boolean>(false);

  // Targets & Staff Role Controls State
  const [targetMonth, setTargetMonth] = useState<string>(() => getLocalMonthYM());
  const [editingTargetInput, setEditingTargetInput] = useState<Record<string, string>>({});
  const [savingTargetKey, setSavingTargetKey] = useState<string | null>(null);
  const [savingRoleKey, setSavingRoleKey] = useState<string | null>(null);
  const [staffSearch, setStaffSearch] = useState<string>('');
  const [auditSearch, setAuditSearch] = useState<string>('');

  const showToast = (type: 'success' | 'error', text: string) => {
    setFeedbackBanner({ type, text });
    setTimeout(() => setFeedbackBanner(null), 4500);
  };

  useEffect(() => {
    if (subTab === 'controls' && !isAdmin) setSubTab('queue');
    if (subTab === 'targets' && isClassTeacher) setSubTab('queue');
    if (subTab === 'classes' && isClassTeacher) setSubTab('queue');
  }, [subTab, isAdmin, isClassTeacher]);

  // Scoped students list (strictly enforced by assigned classes for Class Teachers)
  const scopedStudents = useMemo(() => {
    if (!isClassTeacher) return students;
    const assignedRaw = currentUser?.Assigned_Class || '';
    if (!parseAssignedClassList(assignedRaw).length) return [];
    return students.filter((st) => classMatchesTeacherScope(st.Class, assignedRaw, getClassName));
  }, [students, isClassTeacher, currentUser?.Assigned_Class, getClassName]);

  const allRecoveryRows = useMemo(
    () =>
      buildRecoveryStudentRows({
        students: scopedStudents,
        feeRecords,
        promises: feePromises,
        followups: snapshot.followups || [],
        installments: snapshot.installments || [],
        getClassName,
      }),
    [scopedStudents, feeRecords, feePromises, snapshot.followups, snapshot.installments, getClassName]
  );

  const dueOnlyRows = useMemo(() => allRecoveryRows.filter((r) => r.dueBalance > 0), [allRecoveryRows]);

  const queueCounts = useMemo(() => {
    let todayQueue = 0;
    let overduePromise = 0;
    let overdueInstallment = 0;
    let zeroPaid = 0;
    let highDue = 0;
    let dispute = 0;
    let totalDueAmt = 0;

    dueOnlyRows.forEach((r) => {
      totalDueAmt += r.dueBalance;
      const isToday =
        r.promiseState === 'due_today' ||
        r.promiseState === 'overdue' ||
        r.isTodayFollowUp ||
        r.isOverdueFollowUp ||
        r.hasDueTodayInstallment ||
        r.hasOverdueInstallment;
      if (isToday) todayQueue += 1;
      if (r.promiseState === 'overdue') overduePromise += 1;
      if (r.hasOverdueInstallment) overdueInstallment += 1;
      if (r.isZeroPaid) zeroPaid += 1;
      if (r.dueBalance >= 2500) highDue += 1;
      if (r.latestFollowUp?.status === 'Dispute') dispute += 1;
    });

    return {
      allDue: dueOnlyRows.length,
      todayQueue,
      overduePromise,
      overdueInstallment,
      zeroPaid,
      highDue,
      dispute,
      totalDueAmt,
      totalPaidStudents: allRecoveryRows.length - dueOnlyRows.length,
    };
  }, [allRecoveryRows, dueOnlyRows]);

  const classOptionsForFilter = useMemo(() => {
    const map = new Map<string, string>();
    scopedStudents.forEach((st) => {
      const k = String(st.Class || '').trim();
      if (k && !map.has(k)) map.set(k, getClassName(k));
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
  }, [scopedStudents, getClassName]);

  const villageOptionsForFilter = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    scopedStudents.forEach((st) => {
      const rawV = String((st as any)['Village/rRoute'] || st.Village || '').trim();
      const key = rawV ? rawV.toLowerCase() : '__local__';
      const label = rawV || (isEn ? 'Local / No Route' : 'स्थानीय / बिना रूट');
      const prev = map.get(key);
      if (prev) prev.count += 1;
      else map.set(key, { label, count: 1 });
    });
    return Array.from(map.entries())
      .map(([key, info]) => ({ key, ...info }))
      .sort((a, b) => a.label.localeCompare(b.label, 'hi', { sensitivity: 'base' }));
  }, [scopedStudents, isEn]);

  const filteredQueueRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = allRecoveryRows.filter((r) => {
      if (classFilter !== 'all' && r.classKey.toLowerCase() !== classFilter.toLowerCase()) {
        return false;
      }
      if (villageFilter !== 'all') {
        const rawV = String((r.student as any)['Village/rRoute'] || r.student.Village || '').trim();
        const vKey = rawV ? rawV.toLowerCase() : '__local__';
        if (vKey !== villageFilter) return false;
      }
      if (agingFilter !== 'all') {
        if (r.dueBalance <= 0) return false;
        const netMonthly = Math.max(0, Number(r.metrics.netMonthlyTuition ?? r.metrics.monthlyTuition ?? 0));
        const exactOverdueMonths = netMonthly > 0 ? r.dueBalance / netMonthly : 1;
        const isHeavyOverdue = exactOverdueMonths >= 2;
        if (agingFilter === 'overdue_2plus' && !isHeavyOverdue) return false;
        if (agingFilter === 'overdue_1' && isHeavyOverdue) return false;
      }
      if (feeHeadFilter !== 'all') {
        const otherFees = r.metrics.itemizedOtherFees || [];
        const headStatus = getStudentHeadPaymentStatus(r.student, feeRecords);
        if (feeHeadFilter === 'tuition' && !((r.metrics.tuitionDue ?? 0) > 0)) return false;
        if (feeHeadFilter === 'admission' && !((r.metrics.admissionDue ?? 0) > 0)) return false;
        if (
          feeHeadFilter === 'books' &&
          !(headStatus.books.remaining > 0 || otherFees.some((f) => /book|पुस्तक|stationary/i.test(f.type) && f.balance > 0))
        )
          return false;
        if (
          feeHeadFilter === 'exam' &&
          !(!headStatus.exam.isFullYearPaid || otherFees.some((f) => /exam|परीक्षा/i.test(f.type) && f.balance > 0))
        )
          return false;
        if (
          feeHeadFilter === 'transport' &&
          !(
            otherFees.some((f) => /transport|वाहन|bus|van|auto/i.test(f.type) && f.balance > 0) ||
            (r.dueBalance > 0 && Boolean((r.student as any)['Village/rRoute'] || r.student.Village))
          )
        )
          return false;
      }
      if (dueRangeFilter === '1_1000' && !(r.dueBalance >= 1 && r.dueBalance <= 1000)) return false;
      if (dueRangeFilter === '1001_3000' && !(r.dueBalance >= 1001 && r.dueBalance <= 3000)) return false;
      if (dueRangeFilter === '3000_plus' && !(r.dueBalance > 3000)) return false;

      if (q) {
        const hay = `${r.student.Student_Name} ${r.student.Student_ID} ${r.student.Father_Name} ${r.student.Parent_Mobile} ${r.classLabel} ${(r.student as any)['Village/rRoute'] || r.student.Village || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      switch (filterMode) {
        case 'settled':
          return r.dueBalance <= 0;
        case 'today_queue':
          if (r.dueBalance <= 0) return false;
          return (
            r.promiseState === 'due_today' ||
            r.promiseState === 'overdue' ||
            r.isTodayFollowUp ||
            r.isOverdueFollowUp ||
            r.hasDueTodayInstallment ||
            r.hasOverdueInstallment ||
            r.isZeroPaid
          );
        case 'overdue_promise':
          return r.dueBalance > 0 && r.promiseState === 'overdue';
        case 'overdue_installment':
          return r.dueBalance > 0 && r.hasOverdueInstallment;
        case 'zero_paid':
          return r.isZeroPaid;
        case 'high_due':
          return r.dueBalance >= 2500;
        case 'dispute':
          return r.dueBalance > 0 && r.latestFollowUp?.status === 'Dispute';
        case 'all':
        default:
          return r.dueBalance > 0;
      }
    });

    if (recoverySortBy === 'due_desc') {
      return [...list].sort((a, b) => b.dueBalance - a.dueBalance);
    }
    if (recoverySortBy === 'due_asc') {
      return [...list].sort((a, b) => a.dueBalance - b.dueBalance);
    }
    if (recoverySortBy === 'name_asc') {
      return [...list].sort((a, b) =>
        String(a.student.Student_Name || '').localeCompare(String(b.student.Student_Name || ''), 'en', { sensitivity: 'base' })
      );
    }
    return list;
  }, [
    allRecoveryRows,
    classFilter,
    villageFilter,
    agingFilter,
    feeHeadFilter,
    dueRangeFilter,
    recoverySortBy,
    feeRecords,
    searchTerm,
    filterMode,
  ]);

  const classBreakdown = useMemo(() => computeClassRecoveryBreakdown(allRecoveryRows), [allRecoveryRows]);

  const staffPerfRows = useMemo(
    () =>
      computeStaffRecoveryPerformance({
        users: usersList,
        config: snapshot.config,
        followups: snapshot.followups || [],
        feeRecords,
        monthKey: targetMonth,
      }),
    [usersList, snapshot.config, snapshot.followups, feeRecords, targetMonth]
  );

  // Collected amount across school or class in selected month
  const monthCollectedSummary = useMemo(() => {
    const byClass = new Map<string, number>();
    let totalMonthCollected = 0;
    const sidToClass = new Map<string, string>();
    students.forEach((s) => {
      if (s.Student_ID) sidToClass.set(String(s.Student_ID).trim().toLowerCase(), String(s.Class || '').trim());
    });

    feeRecords.forEach((r) => {
      const amt = Number(r.Amount_Paid) || 0;
      if (amt <= 0) return;
      const st = String(r.Status || '').trim().toLowerCase();
      if (st === 'reversed' || st === 'cancelled' || st === 'void') return;
      const rawDate = String(r.Date || '').trim();
      const dmy = rawDate.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
      const ymd = dmy
        ? `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`
        : rawDate.slice(0, 10);
      if (!ymd.startsWith(targetMonth)) return;

      totalMonthCollected += amt;
      const clsKey = sidToClass.get(String(r.Student_ID || '').trim().toLowerCase()) || '';
      if (clsKey) {
        byClass.set(clsKey, (byClass.get(clsKey) || 0) + amt);
      }
    });
    return { totalMonthCollected, byClass };
  }, [feeRecords, students, targetMonth]);

  const handleManualRefresh = async () => {
    setIsSyncingBundle(true);
    try {
      const res = await fetchFeeRecoveryBundle(true);
      onSnapshotUpdated(res.snapshot);
      if (onRefreshFees) onRefreshFees();
      showToast(
        'success',
        res.sheetSynced
          ? isEn
            ? '✅ Recovery data & Google Sheet sync refreshed!'
            : '✅ वसूली डेटा व Google Sheet सिंक ताज़ा हो गया!'
          : isEn
          ? '✅ Local and server data updated.'
          : '✅ लोकल व सर्वर डेटा अपडेट किया गया।'
      );
    } catch {
      showToast('error', isEn ? 'Failed to refresh recovery data.' : 'डेटा रिफ्रेश करने में समस्या आई।');
    } finally {
      setIsSyncingBundle(false);
    }
  };

  // Open Follow-up Modal
  const openFollowUpModal = (row: RecoveryStudentRow, presetChannel: FeeFollowUpChannel = 'Call') => {
    setFollowupTarget(row);
    setFChannel(presetChannel);
    setFStatus(presetChannel === 'WhatsApp' ? 'WhatsApp Sent' : 'Called');
    setFNote('');
    setFNextDate(getLocalDateYMD(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)));
    setFPromisedAmt(String(Math.max(0, Math.round(row.dueBalance))));
    setFPromisedDate(getLocalDateYMD(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)));
  };

  const handleSaveFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followupTarget || fSaving) return;
    setFSaving(true);
    try {
      const promisedAmtNum = fStatus === 'Promised' ? Math.max(0, Number(fPromisedAmt) || 0) : undefined;
      const promisedDt = fStatus === 'Promised' ? fPromisedDate : undefined;

      const res = await saveFeeFollowupOnServer({
        studentId: followupTarget.student.Student_ID,
        studentName: followupTarget.student.Student_Name,
        className: followupTarget.student.Class,
        fatherName: followupTarget.student.Father_Name,
        parentMobile: String(followupTarget.student.Parent_Mobile || ''),
        channel: fChannel,
        status: fStatus,
        outcomeNote: fNote.trim() || `${fChannel} - ${fStatus}`,
        nextFollowUpDate: fStatus === 'Settled' ? '' : fNextDate,
        dueAtContact: followupTarget.dueBalance,
        promisedAmount: promisedAmtNum,
        promisedDate: promisedDt,
        createdBy: currentUser?.Name || 'Staff',
        createdById: currentUser?.User_ID || currentUser?.Username || '',
        createdByRole: effectiveRole,
      });

      if (!res.ok) {
        showToast('error', res.error || (isEn ? 'Failed to save follow-up.' : 'फॉलो-अप सेव करने में त्रुटि हुई।'));
        return;
      }

      onSnapshotUpdated(res.snapshot);

      // Sync with Fee Promises module if staff recorded a payment promise
      if (fStatus === 'Promised' && promisedAmtNum && promisedAmtNum > 0 && promisedDt) {
        const prRes = await saveFeePromiseToServer({
          studentId: followupTarget.student.Student_ID,
          studentName: followupTarget.student.Student_Name,
          className: followupTarget.student.Class,
          fatherName: followupTarget.student.Father_Name,
          parentMobile: String(followupTarget.student.Parent_Mobile || ''),
          totalDueAtPromise: followupTarget.dueBalance,
          promisedAmount: promisedAmtNum,
          promisedDate: promisedDt,
          notes: fNote.trim() || `Recovery follow-up by ${currentUser?.Name || 'Staff'}`,
          createdBy: `${currentUser?.Name || 'Staff'} (${effectiveRole})`,
        });
        if (onPromisesUpdated && Array.isArray(prRes.promises)) {
          onPromisesUpdated(prRes.promises);
        }
      }

      showToast(
        'success',
        isEn
          ? `✅ Follow-up saved for ${followupTarget.student.Student_Name}${res.sheetSynced ? ' (Google Sheet synced ✓)' : ''}!`
          : `✅ ${followupTarget.student.Student_Name} का फॉलो-अप दर्ज हो गया${res.sheetSynced ? ' (Google Sheet सिंक ✓)' : ''}!`
      );
      setFollowupTarget(null);
    } finally {
      setFSaving(false);
    }
  };

  // Build default installment split
  const regenerateInstallmentItems = (totalDue: number, count: number, firstDateStr: string, gapDays: number): FeeInstallmentItem[] => {
    const safeCount = Math.max(2, Math.min(6, count));
    const total = Math.max(100, Math.round(totalDue));
    const perPart = Math.floor(total / safeCount / 10) * 10 || Math.floor(total / safeCount);
    const items: FeeInstallmentItem[] = [];
    const baseDate = new Date(`${firstDateStr || getLocalDateYMD()}T09:00:00`);
    let runningSum = 0;

    for (let i = 0; i < safeCount; i++) {
      const dt = new Date(baseDate.getTime() + i * gapDays * 24 * 60 * 60 * 1000);
      const amt = i === safeCount - 1 ? Math.max(0, total - runningSum) : perPart;
      runningSum += amt;
      items.push({
        installmentNo: i + 1,
        dueDate: getLocalDateYMD(dt),
        amount: amt,
        paidAmount: 0,
        status: 'Pending',
      });
    }
    return items;
  };

  const openInstallmentModal = (row: RecoveryStudentRow) => {
    setPlanTarget(row);
    const initialCount = 3;
    const startDt = getLocalDateYMD(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000));
    setPlanCount(initialCount);
    setPlanFirstDate(startDt);
    setPlanGapDays(15);
    setPlanNotes(row.activePlan?.notes || '');
    setPlanItems(
      row.activePlan?.installments?.length
        ? row.reconciledInstallments
        : regenerateInstallmentItems(row.dueBalance, initialCount, startDt, 15)
    );
  };

  const handleSaveInstallmentPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planTarget || planSaving) return;
    setPlanSaving(true);
    try {
      const res = await saveFeeInstallmentPlanOnServer({
        id: planTarget.activePlan?.id,
        studentId: planTarget.student.Student_ID,
        studentName: planTarget.student.Student_Name,
        className: planTarget.student.Class,
        fatherName: planTarget.student.Father_Name,
        parentMobile: String(planTarget.student.Parent_Mobile || ''),
        totalDueAtPlan: planTarget.dueBalance,
        planTitle: isEn
          ? `${planItems.length}-Installment Plan (₹${planTarget.dueBalance.toLocaleString('en-IN')})`
          : `${planItems.length}-किस्त योजना (₹${planTarget.dueBalance.toLocaleString('en-IN')})`,
        installments: planItems,
        notes: planNotes.trim(),
        status: 'Active',
        createdBy: currentUser?.Name || 'Staff',
        createdById: currentUser?.User_ID || currentUser?.Username || '',
      });
      if (!res.ok) {
        showToast('error', res.error || (isEn ? 'Could not save installment plan.' : 'किस्त योजना सेव नहीं हो सकी।'));
        return;
      }
      onSnapshotUpdated(res.snapshot);
      showToast(
        'success',
        isEn
          ? `✅ ${planItems.length}-installment plan saved for ${planTarget.student.Student_Name}!`
          : `✅ ${planTarget.student.Student_Name} की ${planItems.length}-किस्त योजना सेव हो गई!`
      );
      setPlanTarget(null);
    } finally {
      setPlanSaving(false);
    }
  };

  // Dynamic Teacher Role Controls (Admin-only)
  const handleToggleGlobalTeacherRecovery = async () => {
    if (!isAdmin || savingRoleKey) return;
    setSavingRoleKey('__global__');
    try {
      const nextVal = !snapshot.config.globalTeacherRecoveryEnabled;
      const res = await saveFeeRecoveryConfigOnServer({
        globalTeacherRecoveryEnabled: nextVal,
        updatedBy: currentUser?.Name || 'Manager',
        reason: nextVal
          ? isEn
            ? 'Enabled Fee Recovery for all Class Teachers'
            : 'सभी Class Teachers के लिए Fee Recovery चालू किया गया'
          : isEn
          ? 'Disabled Fee Recovery for all Class Teachers'
          : 'सभी Class Teachers के लिए Fee Recovery बंद किया गया',
      });
      if (!res.ok) {
        showToast('error', res.error || (isEn ? 'Could not update setting.' : 'सेटिंग अपडेट नहीं हो सकी।'));
        return;
      }
      onSnapshotUpdated(res.snapshot);
      showToast(
        'success',
        nextVal
          ? isEn
            ? '✅ Fee Recovery portal enabled for all Class Teachers.'
            : '✅ सभी Class Teachers के लिए Fee Recovery पोर्टल चालू कर दिया गया।'
          : isEn
          ? '🚫 Fee Recovery disabled for regular Class Teachers (Admin/Fee Incharge remain active).'
          : '🚫 सामान्य Class Teachers के लिए Fee Recovery बंद कर दिया गया (केवल Admin/Fee Incharge सक्रिय रहेंगे)।'
      );
    } finally {
      setSavingRoleKey(null);
    }
  };

  const handleSetStaffRecoveryRole = async (staffUser: SchoolUser, role: StaffFeeRecoveryRole) => {
    if (!isAdmin || savingRoleKey) return;
    const key = getPrimaryStaffRoleKey(staffUser);
    if (!key) return;
    setSavingRoleKey(key);
    try {
      const label =
        role === 'fee_incharge'
          ? isEn
            ? 'Fee Incharge (All school fees & receipts)'
            : 'Fee Incharge (पूरे स्कूल की फीस व रसीद)'
          : role === 'class_teacher'
          ? isEn
            ? 'Class Teacher (Own class only)'
            : 'Class Teacher (केवल अपनी कक्षा)'
          : isEn
          ? 'Off'
          : 'बंद';
      const res = await saveFeeRecoveryConfigOnServer({
        targetUserKey: key,
        targetUserName: staffUser.Name,
        role,
        updatedBy: currentUser?.Name || 'Manager',
        reason: isEn
          ? `${staffUser.Name} (${staffUser.Designation}) role -> ${label}`
          : `${staffUser.Name} (${staffUser.Designation}) का रोल -> ${label}`,
      });
      if (!res.ok) {
        showToast('error', res.error || (isEn ? 'Could not update staff role.' : 'स्टाफ रोल अपडेट नहीं हो सका।'));
        return;
      }
      onSnapshotUpdated(res.snapshot);
      showToast(
        'success',
        isEn
          ? `✅ ${staffUser.Name} set to '${label}'!`
          : `✅ ${staffUser.Name} को '${label}' रोल सेट कर दिया गया!`
      );
    } finally {
      setSavingRoleKey(null);
    }
  };

  const handleSaveTarget = async (scopeType: 'School' | 'Class' | 'Staff', scopeKey: string, scopeLabel: string) => {
    if (!isAdmin) return;
    const mapKey = `${targetMonth}::${scopeType}::${scopeKey}`;
    const amount = Math.max(0, Math.round(Number(editingTargetInput[mapKey] ?? 0)));
    setSavingTargetKey(mapKey);
    try {
      const res = await saveRecoveryTargetOnServer({
        monthKey: targetMonth,
        scopeType,
        scopeKey,
        scopeLabel,
        targetAmount: amount,
        updatedBy: currentUser?.Name || 'Manager',
      });
      if (!res.ok) {
        showToast('error', res.error || (isEn ? 'Could not save target.' : 'लक्ष्य सेव नहीं हो सका।'));
        return;
      }
      onSnapshotUpdated(res.snapshot);
      showToast(
        'success',
        isEn
          ? `✅ Monthly target for ${scopeLabel} saved: ₹${amount.toLocaleString('en-IN')}!`
          : `✅ ${scopeLabel} का मासिक लक्ष्य ₹${amount.toLocaleString('en-IN')} सेव हुआ!`
      );
    } finally {
      setSavingTargetKey(null);
    }
  };

  const getTargetAmount = (scopeType: 'School' | 'Class' | 'Staff', scopeKey: string): number => {
    const hit = (snapshot.targets || []).find(
      (t) => t.monthKey === targetMonth && t.scopeType === scopeType && t.scopeKey === scopeKey
    );
    return hit ? hit.targetAmount : 0;
  };

  const activePlansList = useMemo(() => {
    const allowedIds = new Set(scopedStudents.map((s) => normalizeStudentId(s.Student_ID)));
    return (snapshot.installments || []).filter((pl) => {
      if (isClassTeacher && !allowedIds.has(normalizeStudentId(pl.studentId))) return false;
      return true;
    });
  }, [snapshot.installments, scopedStudents, isClassTeacher]);

  const roleBadgeInfo = isAdmin
    ? {
        title: isEn ? 'Admin / Manager Full Control' : 'प्रबंधक पूर्ण नियंत्रण',
        cls: 'bg-amber-400 text-slate-950',
      }
    : isFeeIncharge
    ? {
        title: isEn ? 'Fee Incharge (All Classes + Collection)' : 'शुल्क प्रभारी (सभी कक्षाएं + संग्रह)',
        cls: 'bg-emerald-400 text-slate-950',
      }
    : {
        title: `${isEn ? 'Class Teacher' : 'कक्षा शिक्षक'} (${
          parseAssignedClassList(currentUser?.Assigned_Class)
            .map((c) => getClassName(c))
            .join(', ') || (isEn ? 'No Class' : 'कोई कक्षा नहीं')
        })`,
        cls: 'bg-sky-400 text-slate-950',
      };

  return (
    <div className="space-y-4 pb-4 animate-fadeIn">
      {/* Top Role Banner + Action Controls */}
      <div className="bg-gradient-to-r from-[#0c2340] via-[#13315c] to-[#1e3a8a] text-white rounded-2xl p-4 sm:p-5 shadow-md border border-amber-400/30">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-black text-amber-300 flex items-center gap-2">
                <i className="fa-solid fa-hand-holding-dollar"></i>
                <span>{isEn ? 'Fee Recovery CRM' : 'फीस वसूली प्रबंधन'}</span>
              </h2>
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-black ${roleBadgeInfo.cls}`}>
                {roleBadgeInfo.title}
              </span>
            </div>
            <p className="text-xs text-blue-100/90 mt-1">
              {isClassTeacher
                ? isEn
                  ? 'You can call, message on WhatsApp, and log follow-ups for due students in your assigned class only.'
                  : 'आपको केवल आपकी आवंटित कक्षा के बकाया छात्रों पर कॉल, WhatsApp व फॉलो-अप दर्ज करने की अनुमति है।'
                : isFeeIncharge
                ? isEn
                  ? 'You have full school access for dues recovery, follow-ups, installment plans, and fee receipt collection.'
                  : 'आपको पूरे स्कूल की बकाया वसूली, फॉलो-अप, किस्त योजना और फीस रसीद जमा करने का अधिकार प्राप्त है।'
                : isEn
                ? 'Full management control: daily call queue, installment plans, staff targets, receipt audits, and teacher role access controls.'
                : 'पूर्ण प्रबंधन नियंत्रण: दैनिक कॉल कतार, किस्त प्लान, स्टाफ लक्ष्य, रसीद ऑडिट और टीचर रोल ऑन/ऑफ कंट्रोल।'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isSyncingBundle}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <i className={`fa-solid fa-rotate-right ${isSyncingBundle ? 'fa-spin' : ''}`}></i>
              <span>{isEn ? 'Sync / Refresh' : 'सिंक / रिफ्रेश'}</span>
            </button>
          </div>
        </div>

        {/* Mobile-friendly KPI Summary */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-4">
          <div className="bg-white/10 rounded-xl p-2.5 border border-white/15">
            <div className="text-[10px] text-blue-100 font-semibold">{isEn ? 'Total Due Students' : 'कुल बकाया छात्र'}</div>
            <div className="text-base sm:text-lg font-black text-white tabular-nums">
              {queueCounts.allDue} <span className="text-xs font-bold text-amber-300">(₹{queueCounts.totalDueAmt.toLocaleString('en-IN')})</span>
            </div>
          </div>
          <div className="bg-white/10 rounded-xl p-2.5 border border-white/15">
            <div className="text-[10px] text-amber-200 font-semibold">{isEn ? "Today's Call / Overdue Queue" : 'आज कॉल / ओवरड्यू कतार'}</div>
            <div className="text-base sm:text-lg font-black text-amber-300 tabular-nums">
              {queueCounts.todayQueue} {isEn ? 'students' : 'छात्र'}
            </div>
          </div>
          <div className="bg-white/10 rounded-xl p-2.5 border border-white/15">
            <div className="text-[10px] text-rose-200 font-semibold">{isEn ? '₹0 Paid (Never Paid)' : '₹0 जमा (कभी भुगतान नहीं)'}</div>
            <div className="text-base sm:text-lg font-black text-rose-300 tabular-nums">
              {queueCounts.zeroPaid} {isEn ? 'students' : 'छात्र'}
            </div>
          </div>
          <div className="bg-white/10 rounded-xl p-2.5 border border-white/15">
            <div className="text-[10px] text-emerald-200 font-semibold">{isEn ? 'Fully Settled Students' : 'पूर्ण चुकता छात्र'}</div>
            <div className="text-base sm:text-lg font-black text-emerald-300 tabular-nums">
              {queueCounts.totalPaidStudents} {isEn ? 'students' : 'छात्र'}
            </div>
          </div>
        </div>
      </div>

      {feedbackBanner && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 animate-fadeIn ${
            feedbackBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-rose-50 border-rose-300 text-rose-950'
          }`}
        >
          <span>{feedbackBanner.text}</span>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="text-xs font-black px-2 py-0.5 rounded hover:bg-black/5 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setSubTab('queue')}
          className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap cursor-pointer transition-colors flex items-center gap-1.5 ${
            subTab === 'queue'
              ? 'bg-[#0c2340] text-amber-300 shadow-sm'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <i className="fa-solid fa-phone-volume"></i>
          <span>{isEn ? `📋 Call & Follow-Up Queue (${queueCounts.allDue})` : `📋 कॉल व फॉलो-अप कतार (${queueCounts.allDue})`}</span>
        </button>

        {!isClassTeacher && (
          <button
            type="button"
            onClick={() => setSubTab('classes')}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap cursor-pointer transition-colors flex items-center gap-1.5 ${
              subTab === 'classes'
                ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <i className="fa-solid fa-school"></i>
            <span>{isEn ? `🏫 Class-Wise Dues (${classBreakdown.length})` : `🏫 क्लास-वार बकाया (${classBreakdown.length})`}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setSubTab('installments')}
          className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap cursor-pointer transition-colors flex items-center gap-1.5 ${
            subTab === 'installments'
              ? 'bg-[#0c2340] text-amber-300 shadow-sm'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <i className="fa-solid fa-calendar-days"></i>
          <span>{isEn ? `📅 Installment Plans (${activePlansList.length})` : `📅 किस्त योजना (${activePlansList.length})`}</span>
        </button>

        {!isClassTeacher && (
          <button
            type="button"
            onClick={() => setSubTab('targets')}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap cursor-pointer transition-colors flex items-center gap-1.5 ${
              subTab === 'targets'
                ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <i className="fa-solid fa-bullseye"></i>
            <span>{isEn ? '🎯 Targets & Staff Report' : '🎯 लक्ष्य व स्टाफ रिपोर्ट'}</span>
          </button>
        )}

        {isAdmin && (
          <button
            type="button"
            onClick={() => setSubTab('controls')}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap cursor-pointer transition-colors flex items-center gap-1.5 ${
              subTab === 'controls'
                ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <i className="fa-solid fa-user-shield"></i>
            <span>{isEn ? '🛡️ Teacher Roles & Audit Log' : '🛡️ टीचर रोल कंट्रोल व ऑडिट लॉग'}</span>
          </button>
        )}
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: DAILY CALL QUEUE & FOLLOW-UP CRM                               */}
      {/* ===================================================================== */}
      {subTab === 'queue' && (
        <div className="space-y-3">
          {/* Filters Bar */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-3 shadow-2xs">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'today_queue', label: isEn ? `🔥 Today's Priority (${queueCounts.todayQueue})` : `🔥 आज की प्राथमिकता (${queueCounts.todayQueue})` },
                  { id: 'all', label: isEn ? `All Dues (${queueCounts.allDue})` : `सभी बकाया (${queueCounts.allDue})` },
                  { id: 'zero_paid', label: isEn ? `🚨 ₹0 Paid (${queueCounts.zeroPaid})` : `🚨 ₹0 जमा (${queueCounts.zeroPaid})` },
                  { id: 'overdue_promise', label: isEn ? `⏰ Overdue Promise (${queueCounts.overduePromise})` : `⏰ वादा ओवरड्यू (${queueCounts.overduePromise})` },
                  { id: 'overdue_installment', label: isEn ? `📅 Overdue Installment (${queueCounts.overdueInstallment})` : `📅 किस्त ओवरड्यू (${queueCounts.overdueInstallment})` },
                  { id: 'high_due', label: isEn ? `💎 ₹2,500+ Due (${queueCounts.highDue})` : `💎 ₹2,500+ बकाया (${queueCounts.highDue})` },
                  { id: 'dispute', label: isEn ? `⚠️ Dispute/Review (${queueCounts.dispute})` : `⚠️ विवाद/समीक्षा (${queueCounts.dispute})` },
                  { id: 'settled', label: isEn ? `✅ Settled (${queueCounts.totalPaidStudents})` : `✅ चुकता (${queueCounts.totalPaidStudents})` },
                ] as Array<{ id: RecoveryFilterMode; label: string }>
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setFilterMode(pill.id)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer transition-colors ${
                    filterMode === pill.id
                      ? 'bg-[#0c2340] text-amber-300'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <div className="sm:col-span-2 relative">
                <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={
                    isEn
                      ? 'Search student name, ID, father name, village, or mobile...'
                      : 'छात्र का नाम, ID, पिता का नाम, गाँव या मोबाइल खोजें...'
                  }
                  className="w-full pl-8 pr-3 py-2.5 rounded-xl border border-slate-300 text-xs focus:border-[#0c2340] focus:outline-none"
                />
              </div>

              <select
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold bg-white focus:border-[#0c2340] focus:outline-none"
              >
                <option value="all">
                  {isClassTeacher
                    ? isEn
                      ? 'All My Assigned Classes'
                      : 'मेरी सभी आवंटित कक्षाएं'
                    : isEn
                    ? 'All Classes'
                    : 'सभी कक्षाएं'}
                </option>
                {classOptionsForFilter.map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setShowMoreRecoveryFilters((v) => !v)}
                className={`px-3 py-2 rounded-xl text-xs font-extrabold border flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  showMoreRecoveryFilters ||
                  villageFilter !== 'all' ||
                  agingFilter !== 'all' ||
                  feeHeadFilter !== 'all' ||
                  dueRangeFilter !== 'all' ||
                  recoverySortBy !== 'urgency'
                    ? 'bg-indigo-700 text-white border-indigo-700'
                    : 'bg-slate-50 text-indigo-900 border-indigo-200 hover:bg-indigo-50'
                }`}
              >
                <i className="fa-solid fa-sliders text-[11px]"></i>
                <span>{isEn ? 'Village / Month / Range Filters' : 'गाँव / माह / रेंज फ़िल्टर'}</span>
              </button>
            </div>

            {showMoreRecoveryFilters && (
              <div className="pt-2 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 animate-fadeIn">
                <select
                  value={villageFilter}
                  onChange={(e) => setVillageFilter(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold bg-white outline-none"
                  aria-label={isEn ? 'Select village or route' : 'गाँव या रूट चुनें'}
                >
                  <option value="all">{isEn ? 'Village / Route: All' : 'गाँव / रूट: सभी'}</option>
                  {villageOptionsForFilter.map((v) => (
                    <option key={v.key} value={v.key}>
                      {v.label} ({v.count})
                    </option>
                  ))}
                </select>

                <select
                  value={agingFilter}
                  onChange={(e) => setAgingFilter(e.target.value as any)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold bg-white outline-none"
                  aria-label={isEn ? 'Overdue duration' : 'माह बकाया अवधि'}
                >
                  <option value="all">{isEn ? 'Overdue: 1 & 2+ Months' : 'अवधि: 1 व 2+ माह सभी'}</option>
                  <option value="overdue_1">{isEn ? '🟡 1 Month / Partial Due' : '🟡 1 माह / आंशिक बकाया'}</option>
                  <option value="overdue_2plus">{isEn ? '🔴 2+ Months Overdue' : '🔴 2+ माह बकाया'}</option>
                </select>

                <select
                  value={feeHeadFilter}
                  onChange={(e) => setFeeHeadFilter(e.target.value as any)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold bg-white outline-none"
                  aria-label={isEn ? 'Select fee head' : 'फीस टाइप चुनें'}
                >
                  <option value="all">{isEn ? 'Fee Head: All Heads' : 'फ़ीस टाइप: सभी हेड'}</option>
                  <option value="tuition">{isEn ? '📘 Monthly Tuition Due' : '📘 मासिक शिक्षण बकाया'}</option>
                  <option value="exam">{isEn ? '📝 Exam Fee Due' : '📝 परीक्षा शुल्क बकाया'}</option>
                  <option value="transport">{isEn ? '🚐 Van / Transport Due' : '🚐 वाहन शुल्क बकाया'}</option>
                  <option value="admission">{isEn ? '🎓 Admission Fee Due' : '🎓 प्रवेश शुल्क बकाया'}</option>
                  <option value="books">{isEn ? '📚 Books Due' : '📚 पुस्तक शुल्क बकाया'}</option>
                </select>

                <select
                  value={dueRangeFilter}
                  onChange={(e) => setDueRangeFilter(e.target.value as any)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold bg-white outline-none"
                  aria-label={isEn ? 'Due range' : 'बकाया रेंज'}
                >
                  <option value="all">{isEn ? 'Due Range: All Amounts' : 'बकाया रेंज: सभी राशियाँ'}</option>
                  <option value="1_1000">₹1 – ₹1,000</option>
                  <option value="1001_3000">₹1,001 – ₹3,000</option>
                  <option value="3000_plus">{isEn ? '₹3,000+ (Priority)' : '₹3,000+ (प्राथमिकता)'}</option>
                </select>

                <div className="flex items-center gap-1.5">
                  <select
                    value={recoverySortBy}
                    onChange={(e) => setRecoverySortBy(e.target.value as any)}
                    className="flex-1 px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white outline-none"
                    aria-label={isEn ? 'Sort order' : 'क्रम बदलें'}
                  >
                    <option value="urgency">{isEn ? 'Sort: By Urgency' : 'क्रम: प्राथमिकता अनुसार'}</option>
                    <option value="due_desc">{isEn ? '💰 Highest Due First' : '💰 सबसे ज़्यादा बकाया पहले'}</option>
                    <option value="due_asc">{isEn ? '⬇️ Lowest Due First' : '⬇️ कम बकाया पहले'}</option>
                    <option value="name_asc">{isEn ? '🔤 Name (A–Z)' : '🔤 नाम अनुसार (A–Z)'}</option>
                  </select>
                  {(villageFilter !== 'all' ||
                    agingFilter !== 'all' ||
                    feeHeadFilter !== 'all' ||
                    dueRangeFilter !== 'all' ||
                    recoverySortBy !== 'urgency') && (
                    <button
                      type="button"
                      onClick={() => {
                        setVillageFilter('all');
                        setAgingFilter('all');
                        setFeeHeadFilter('all');
                        setDueRangeFilter('all');
                        setRecoverySortBy('urgency');
                      }}
                      className="px-2.5 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold cursor-pointer"
                      title={isEn ? 'Reset filters' : 'फ़िल्टर रीसेट करें'}
                    >
                      <i className="fa-solid fa-rotate-left"></i>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Student Cards */}
          {filteredQueueRows.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-slate-500 text-xs">
              <i className="fa-solid fa-circle-check text-3xl text-emerald-500 mb-2 block"></i>
              <p className="font-bold text-slate-700 text-sm">
                {isEn ? 'No due students found for this filter.' : 'इस फ़िल्टर में कोई छात्र बकाया नहीं मिला।'}
              </p>
              <p className="mt-1">
                {isEn ? 'Try switching filters or clearing your search.' : 'अन्य फ़िल्टर चुनकर या खोज साफ करके देखें।'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredQueueRows.slice(0, 120).map((row) => {
                const { student, dueBalance, totalPaid, latestFollowUp, activePromise, promiseState, nextDueInstallment } = row;
                const sid = student.Student_ID;
                const isExpanded = expandedStudentId === sid;
                const cleanTel = String(student.Parent_Mobile || '').replace(/\D/g, '');

                return (
                  <div
                    key={sid}
                    className={`bg-white rounded-2xl border p-3.5 sm:p-4 shadow-2xs space-y-3 transition-all ${
                      promiseState === 'overdue' || row.hasOverdueInstallment
                        ? 'border-rose-300 bg-rose-50/20'
                        : row.isZeroPaid
                        ? 'border-amber-300 bg-amber-50/20'
                        : 'border-slate-200'
                    }`}
                  >
                    {/* Row Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="font-black text-slate-900 text-sm truncate">
                            {student.Student_Name}
                          </h3>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold">
                            {row.classLabel}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[10px] font-bold">
                            {row.urgencyLabel}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          ID: <span className="font-mono font-semibold text-slate-700">{sid}</span>
                          {student.Father_Name ? ` · ${isEn ? 'Father' : 'पिता'}: ${student.Father_Name}` : ''}
                        </div>
                        {student.Parent_Mobile && (
                          <div className="text-[11px] text-slate-600 font-semibold mt-0.5">
                            📱 {student.Parent_Mobile}
                          </div>
                        )}
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-[10px] text-slate-500 font-semibold">{isEn ? 'Total Due' : 'कुल बकाया'}</div>
                        <div
                          className={`text-base sm:text-lg font-black tabular-nums ${
                            dueBalance > 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          ₹{dueBalance.toLocaleString('en-IN')}
                        </div>
                        <div className="text-[10px] text-emerald-700 font-bold tabular-nums">
                          {isEn ? 'Paid' : 'जमा'}: ₹{totalPaid.toLocaleString('en-IN')}
                        </div>
                      </div>
                    </div>

                    {/* Active Promise / Installment / Last Follow-up Strip */}
                    {(activePromise || nextDueInstallment || latestFollowUp) && (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-[11px] space-y-1">
                        {activePromise && promiseState !== 'cancelled' && promiseState !== 'fulfilled' && (
                          <div className="flex flex-wrap items-center justify-between gap-1 text-amber-950 font-semibold">
                            <span>
                              🤝 {isEn ? 'Promise' : 'वादा'}: <strong>₹{activePromise.promisedAmount.toLocaleString('en-IN')}</strong> ({formatPromiseDateDisplay(activePromise.promisedDate)})
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-black ${
                                promiseState === 'overdue'
                                  ? 'bg-rose-600 text-white'
                                  : promiseState === 'due_today'
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'bg-blue-100 text-blue-900'
                              }`}
                            >
                              {promiseState === 'overdue'
                                ? isEn
                                  ? 'Overdue'
                                  : 'अतिदेय'
                                : promiseState === 'due_today'
                                ? isEn
                                  ? 'Due Today'
                                  : 'आज तय'
                                : isEn
                                ? 'Upcoming'
                                : 'आगामी'}
                            </span>
                          </div>
                        )}

                        {nextDueInstallment && (
                          <div className="flex flex-wrap items-center justify-between gap-1 text-indigo-950 font-semibold">
                            <span>
                              📅 {isEn ? 'Installment' : 'किस्त'} #{nextDueInstallment.installmentNo}: <strong>₹{nextDueInstallment.amount.toLocaleString('en-IN')}</strong> ({formatPromiseDateDisplay(nextDueInstallment.dueDate)})
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-black ${
                                nextDueInstallment.status === 'Overdue'
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-indigo-100 text-indigo-900'
                              }`}
                            >
                              {getInstallmentStatusLabel(nextDueInstallment.status, isEn)}
                            </span>
                          </div>
                        )}

                        {latestFollowUp && (
                          <div className="flex flex-wrap items-center justify-between gap-1 text-slate-700">
                            <span className="truncate">
                              <span className={`inline-block px-1.5 py-0.2 rounded border text-[10px] font-bold mr-1 ${getStatusBadgeClass(latestFollowUp.status)}`}>
                                {getFollowupStatusLabel(latestFollowUp.status, isEn)}
                              </span>
                              {latestFollowUp.outcomeNote}
                            </span>
                            {latestFollowUp.nextFollowUpDate && (
                              <span className="text-[10px] font-bold text-slate-500 shrink-0">
                                {isEn ? 'Next' : 'अगला'}: {formatPromiseDateDisplay(latestFollowUp.nextFollowUpDate)}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Android-Friendly 1-Tap Action Buttons */}
                    <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5">
                      {cleanTel.length >= 10 && (
                        <a
                          href={`tel:${cleanTel.slice(-10)}`}
                          onClick={() => openFollowUpModal(row, 'Call')}
                          className="min-h-[40px] px-3 py-2 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <i className="fa-solid fa-phone"></i>
                          <span>{isEn ? '📞 Call' : '📞 कॉल करें'}</span>
                        </a>
                      )}

                      <button
                        type="button"
                        onClick={async () => {
                          const res = await triggerRecoveryWhatsappAndLog({
                            student,
                            dueBalance,
                            nextDueInstallment,
                            actorName: currentUser?.Name || 'Staff',
                            actorId: currentUser?.User_ID || currentUser?.Username || '',
                            actorRole: effectiveRole,
                            getClassName,
                          });
                          if (res.snapshot) onSnapshotUpdated(res.snapshot);
                          showToast(
                            'success',
                            isEn
                              ? `💬 WhatsApp reminder opened & logged for ${student.Student_Name}!`
                              : `💬 ${student.Student_Name} को WhatsApp रिमाइंडर खोलकर लॉग दर्ज किया गया!`
                          );
                        }}
                        className="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <i className="fa-brands fa-whatsapp"></i>
                        <span>WhatsApp</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openFollowUpModal(row, 'Call')}
                        className="min-h-[40px] px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <i className="fa-solid fa-note-sticky"></i>
                        <span>{isEn ? 'Log Follow-Up' : 'फ़ॉलो-अप दर्ज'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openInstallmentModal(row)}
                        className="min-h-[40px] px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <i className="fa-solid fa-calendar-plus"></i>
                        <span>{isEn ? 'Installments' : 'किस्त प्लान'}</span>
                      </button>

                      {canCollectPayments && onOpenAddFeeModal && (
                        <button
                          type="button"
                          onClick={() => onOpenAddFeeModal(sid)}
                          className="min-h-[40px] px-3 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-black text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <i className="fa-solid fa-indian-rupee-sign"></i>
                          <span>{isEn ? 'Collect Fee' : 'फीस जमा करें'}</span>
                        </button>
                      )}

                      {onOpenStudentLedger && (
                        <button
                          type="button"
                          onClick={() => onOpenStudentLedger(student)}
                          className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[11px] flex items-center justify-center gap-1 cursor-pointer transition-colors"
                        >
                          <i className="fa-solid fa-receipt"></i>
                          <span>{isEn ? 'Ledger' : 'लेजर'}</span>
                        </button>
                      )}

                      {row.studentFollowUps.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedStudentId(isExpanded ? null : sid)}
                          className="min-h-[40px] px-2.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <i className={`fa-solid ${isExpanded ? 'fa-chevron-up' : 'fa-clock-rotate-left'}`}></i>
                          <span>{isEn ? `History (${row.studentFollowUps.length})` : `इतिहास (${row.studentFollowUps.length})`}</span>
                        </button>
                      )}
                    </div>

                    {/* Expandable Contact History Timeline */}
                    {isExpanded && row.studentFollowUps.length > 0 && (
                      <div className="pt-2 border-t border-slate-200 space-y-1.5 max-h-48 overflow-y-auto">
                        <div className="text-[10px] font-black text-slate-500 uppercase">
                          {isEn ? 'Parent Contact Timeline' : 'अभिभावक संपर्क इतिहास'}
                        </div>
                        {row.studentFollowUps.map((f) => (
                          <div key={f.id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className={`px-1.5 py-0.2 rounded border text-[10px] font-bold ${getStatusBadgeClass(f.status)}`}>
                                {getChannelLabel(f.channel, isEn)} · {getFollowupStatusLabel(f.status, isEn)}
                              </span>
                              <span className="text-[10px] text-slate-400">
                                {formatLocalDateTime(f.createdAt, f.createdAt)}
                              </span>
                            </div>
                            <p className="text-slate-700 font-medium">{f.outcomeNote}</p>
                            <div className="text-[10px] text-slate-500 flex flex-wrap justify-between gap-1">
                              <span>{isEn ? 'By' : 'द्वारा'}: <strong>{f.createdBy}</strong></span>
                              {f.nextFollowUpDate && (
                                <span>
                                  {isEn ? 'Next Call' : 'अगला कॉल'}: {formatPromiseDateDisplay(f.nextFollowUpDate)}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: CLASS-WISE DUES BREAKDOWN                                      */}
      {/* ===================================================================== */}
      {subTab === 'classes' && !isClassTeacher && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {classBreakdown.map((cls) => (
            <div key={cls.classKey} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-black text-slate-900 text-sm">{cls.classLabel}</h3>
                  <p className="text-[11px] text-slate-500">
                    {isEn ? `Total ${cls.totalStudents} students · Due: ` : `कुल ${cls.totalStudents} छात्र · बकाया: `}
                    <strong className="text-rose-700">{cls.dueStudentsCount}</strong>
                    {cls.zeroPaidCount > 0 && (
                      <span className="text-amber-700 font-bold">
                        {isEn ? ` · ₹0 Paid: ${cls.zeroPaidCount}` : ` · ₹0 जमा: ${cls.zeroPaidCount}`}
                      </span>
                    )}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-xl text-xs font-black tabular-nums ${
                    cls.recoveryPct >= 80
                      ? 'bg-emerald-100 text-emerald-900'
                      : cls.recoveryPct >= 50
                      ? 'bg-amber-100 text-amber-950'
                      : 'bg-rose-100 text-rose-900'
                  }`}
                >
                  {isEn ? `${cls.recoveryPct}% recovered` : `${cls.recoveryPct}% वसूली`}
                </span>
              </div>

              <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full transition-all"
                  style={{ width: `${cls.recoveryPct}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="text-[10px] text-emerald-800 font-semibold">{isEn ? 'Total Collected' : 'कुल जमा'}</div>
                  <div className="font-black text-emerald-900 tabular-nums">₹{cls.totalCollected.toLocaleString('en-IN')}</div>
                </div>
                <div className="p-2 rounded-xl bg-rose-50 border border-rose-200">
                  <div className="text-[10px] text-rose-800 font-semibold">{isEn ? 'Total Pending Due' : 'कुल शेष बकाया'}</div>
                  <div className="font-black text-rose-900 tabular-nums">₹{cls.totalPending.toLocaleString('en-IN')}</div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setClassFilter(cls.classKey);
                  setFilterMode('all');
                  setSubTab('queue');
                }}
                className="w-full min-h-[38px] rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold text-xs cursor-pointer transition-colors"
              >
                {isEn ? 'Open Due Students in This Class →' : 'इस कक्षा के बकाया छात्र खोलें →'}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: INSTALLMENT PLANS                                              */}
      {/* ===================================================================== */}
      {subTab === 'installments' && (
        <div className="space-y-3">
          {activePlansList.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-slate-500 text-xs">
              <i className="fa-solid fa-calendar-check text-3xl text-indigo-400 mb-2 block"></i>
              <p className="font-bold text-slate-800 text-sm">
                {isEn ? 'No installment plans created yet.' : 'अभी कोई किस्त योजना नहीं बनी है।'}
              </p>
              <p className="mt-1">
                {isEn
                  ? 'Tap "📅 Installments" on any student card in the call queue to set up a 2–6 installment schedule.'
                  : 'कॉल कतार में किसी भी छात्र के कार्ड पर "📅 किस्त प्लान" दबाकर 2–6 किस्तों का शेड्यूल बनाएं।'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {activePlansList.map((pl) => {
                const matchedRow = allRecoveryRows.find(
                  (r) => r.student.Student_ID.toLowerCase() === pl.studentId.toLowerCase()
                );
                const liveInst = matchedRow?.reconciledInstallments || pl.installments;
                return (
                  <div key={pl.id} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 shadow-2xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="font-black text-slate-900 text-sm">
                          {pl.studentName} <span className="text-xs font-bold text-slate-500">({getClassName(pl.className)})</span>
                        </h4>
                        <div className="text-[11px] text-slate-500">
                          {pl.planTitle} · {isEn ? 'Created by' : 'बनाया'}: {pl.createdBy}
                        </div>
                      </div>
                      <span className="text-xs font-black text-rose-700 tabular-nums">
                        {isEn ? 'Due' : 'शेष'}: ₹{(matchedRow?.dueBalance ?? pl.totalDueAtPlan).toLocaleString('en-IN')}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {liveInst.map((item) => (
                        <div
                          key={item.installmentNo}
                          className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between ${
                            item.status === 'Paid'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                              : item.status === 'Overdue'
                              ? 'bg-rose-50 border-rose-200 text-rose-900'
                              : 'bg-slate-50 border-slate-200 text-slate-800'
                          }`}
                        >
                          <span className="font-bold">
                            {isEn ? 'Installment' : 'किस्त'} #{item.installmentNo} · {formatPromiseDateDisplay(item.dueDate)}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="font-black tabular-nums">₹{item.amount.toLocaleString('en-IN')}</span>
                            <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-white/80">
                              {getInstallmentStatusLabel(item.status, isEn)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>

                    {matchedRow && (
                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openInstallmentModal(matchedRow)}
                          className="flex-1 min-h-[38px] rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 font-bold text-xs border border-indigo-200 cursor-pointer"
                        >
                          {isEn ? 'Edit Plan' : 'योजना संपादित करें'}
                        </button>
                        {canCollectPayments && onOpenAddFeeModal && matchedRow.dueBalance > 0 && (
                          <button
                            type="button"
                            onClick={() => onOpenAddFeeModal(matchedRow.student.Student_ID)}
                            className="flex-1 min-h-[38px] rounded-xl bg-[#0c2340] text-amber-300 font-bold text-xs cursor-pointer"
                          >
                            {isEn ? 'Collect Installment' : 'किस्त जमा करें'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: RECOVERY TARGETS & STAFF PERFORMANCE                           */}
      {/* ===================================================================== */}
      {subTab === 'targets' && !isClassTeacher && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-black text-slate-900 text-sm">
                  {isEn ? '🎯 Monthly Recovery Targets' : '🎯 मासिक वसूली लक्ष्य'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {isEn
                    ? 'School-wide and class-wise recovery target vs actual collection for the selected month'
                    : 'चयनित माह के लिए स्कूल व कक्षा-वार लक्ष्य बनाम वास्तविक वसूली'}
                </p>
              </div>
              <input
                type="month"
                value={targetMonth}
                onChange={(e) => setTargetMonth(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white"
              />
            </div>

            {/* School-wide Target Card */}
            {(() => {
              const schoolKey = `${targetMonth}::School::ALL`;
              const savedSchoolTarget = getTargetAmount('School', 'ALL');
              const inputVal = editingTargetInput[schoolKey] ?? String(savedSchoolTarget || '');
              const actualSchool = monthCollectedSummary.totalMonthCollected;
              const pct = savedSchoolTarget > 0 ? Math.min(100, Math.round((actualSchool / savedSchoolTarget) * 100)) : 0;

              return (
                <div className="p-4 rounded-2xl bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-black text-emerald-950">
                        {isEn
                          ? `🏫 Whole School Monthly Target (${targetMonth})`
                          : `🏫 संपूर्ण विद्यालय मासिक लक्ष्य (${targetMonth})`}
                      </div>
                      <div className="text-xs text-emerald-800 mt-0.5">
                        {isEn ? 'Actual Collection' : 'वास्तविक संग्रह'}:{' '}
                        <strong className="text-base tabular-nums">₹{actualSchool.toLocaleString('en-IN')}</strong>
                        {savedSchoolTarget > 0 && (
                          <span>
                            {' '}
                            / {isEn ? 'Target' : 'लक्ष्य'} ₹{savedSchoolTarget.toLocaleString('en-IN')} ({pct}%)
                          </span>
                        )}
                      </div>
                    </div>

                    {isAdmin && (
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          step={500}
                          placeholder={isEn ? 'Target ₹' : 'लक्ष्य ₹'}
                          value={inputVal}
                          onChange={(e) => setEditingTargetInput((p) => ({ ...p, [schoolKey]: e.target.value }))}
                          className="w-32 px-3 py-2 rounded-xl border border-emerald-300 text-xs font-bold bg-white"
                        />
                        <button
                          type="button"
                          disabled={savingTargetKey === schoolKey}
                          onClick={() =>
                            handleSaveTarget('School', 'ALL', isEn ? 'School Total' : 'पूरा विद्यालय')
                          }
                          className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                        >
                          {savingTargetKey === schoolKey
                            ? isEn
                              ? 'Saving...'
                              : 'सेव...'
                            : isEn
                            ? 'Save'
                            : 'सेव करें'}
                        </button>
                      </div>
                    )}
                  </div>
                  {savedSchoolTarget > 0 && (
                    <div className="w-full h-2.5 rounded-full bg-white border border-emerald-200 overflow-hidden">
                      <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Class Targets */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {classBreakdown.map((cls) => {
                const mapKey = `${targetMonth}::Class::${cls.classKey}`;
                const savedAmt = getTargetAmount('Class', cls.classKey);
                const actualAmt = monthCollectedSummary.byClass.get(cls.classKey) || 0;
                const val = editingTargetInput[mapKey] ?? String(savedAmt || '');
                const pct = savedAmt > 0 ? Math.min(100, Math.round((actualAmt / savedAmt) * 100)) : 0;

                return (
                  <div key={cls.classKey} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-black text-slate-900">{cls.classLabel}</span>
                      <span className="font-bold text-emerald-800 tabular-nums">
                        {isEn ? 'Paid' : 'जमा'}: ₹{actualAmt.toLocaleString('en-IN')}
                      </span>
                    </div>
                    {savedAmt > 0 && (
                      <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                        <div className="h-full bg-indigo-600 rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                    {isAdmin ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          step={500}
                          placeholder={isEn ? 'Target ₹' : 'लक्ष्य ₹'}
                          value={val}
                          onChange={(e) => setEditingTargetInput((p) => ({ ...p, [mapKey]: e.target.value }))}
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white font-bold"
                        />
                        <button
                          type="button"
                          disabled={savingTargetKey === mapKey}
                          onClick={() => handleSaveTarget('Class', cls.classKey, cls.classLabel)}
                          className="px-3 py-1.5 rounded-lg bg-[#0c2340] text-amber-300 text-xs font-bold cursor-pointer"
                        >
                          {isEn ? 'Save' : 'सेव'}
                        </button>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-600">
                        {isEn ? 'Target' : 'लक्ष्य'}: <strong>₹{savedAmt.toLocaleString('en-IN')}</strong> ({pct}%)
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Staff Recovery Performance Report */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-2xs">
            <h3 className="font-black text-slate-900 text-sm">
              {isEn ? `📊 Staff Recovery Performance Report (${targetMonth})` : `📊 स्टाफ वसूली प्रदर्शन रिपोर्ट (${targetMonth})`}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 text-slate-700 uppercase text-[10px]">
                  <tr>
                    <th className="px-3 py-2.5">{isEn ? 'Staff Name' : 'स्टाफ नाम'}</th>
                    <th className="px-3 py-2.5">{isEn ? 'Role' : 'भूमिका'}</th>
                    <th className="px-3 py-2.5 text-center">{isEn ? 'Calls' : 'कॉल'}</th>
                    <th className="px-3 py-2.5 text-center">WhatsApp</th>
                    <th className="px-3 py-2.5 text-center">{isEn ? 'Promises' : 'वादे लिए'}</th>
                    <th className="px-3 py-2.5 text-right">{isEn ? 'Monthly Collection' : 'मासिक संग्रह'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {staffPerfRows.map((sp) => (
                    <tr key={sp.staffKey} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-bold text-slate-900">
                        {sp.staffName}
                        <span className="block text-[10px] text-slate-500 font-normal">{sp.designation}</span>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-slate-700">
                          {sp.effectiveRole === 'admin'
                            ? isEn
                              ? 'Admin'
                              : 'प्रबंधक'
                            : sp.effectiveRole === 'fee_incharge'
                            ? isEn
                              ? 'Fee Incharge'
                              : 'शुल्क प्रभारी'
                            : isEn
                            ? 'Class Teacher'
                            : 'कक्षा शिक्षक'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-center font-bold tabular-nums">{sp.callsCount}</td>
                      <td className="px-3 py-2.5 text-center font-bold tabular-nums text-emerald-700">{sp.whatsappCount}</td>
                      <td className="px-3 py-2.5 text-center font-bold tabular-nums text-amber-800">{sp.promisesSecured}</td>
                      <td className="px-3 py-2.5 text-right font-black tabular-nums text-blue-950">
                        ₹{sp.collectedAmountInMonth.toLocaleString('en-IN')} ({sp.receiptsInMonth})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: ADMIN ROLE CONTROLS (ON/OFF TEACHER ACCESS) & AUDIT LOG        */}
      {/* ===================================================================== */}
      {subTab === 'controls' && isAdmin && (
        <div className="space-y-4">
          {/* Master Global Switch + Per-Staff Role Switcher */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-amber-50 border border-amber-300">
              <div>
                <h3 className="font-black text-slate-900 text-sm flex items-center gap-2">
                  <i className="fa-solid fa-toggle-on text-amber-700"></i>
                  <span>
                    {isEn ? 'Global Teacher Recovery Access' : 'टीचर फीस वसूली मास्टर स्विच'}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-700 mt-0.5">
                  {isEn ? (
                    <>
                      Turning this off hides the recovery tab from regular Class Teachers (staff marked as{' '}
                      <strong>Fee Incharge</strong> remain active).
                    </>
                  ) : (
                    <>
                      इसे बंद करने पर सामान्य कक्षा शिक्षकों के पोर्टल से वसूली टैब हट जाएगा (जिसे आपने{' '}
                      <strong>शुल्क प्रभारी</strong> बनाया है वह सक्रिय रहेगा)।
                    </>
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={savingRoleKey === '__global__'}
                onClick={handleToggleGlobalTeacherRecovery}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-black shrink-0 cursor-pointer transition-colors ${
                  snapshot.config.globalTeacherRecoveryEnabled
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-rose-600 hover:bg-rose-700 text-white'
                }`}
              >
                {snapshot.config.globalTeacherRecoveryEnabled
                  ? isEn
                    ? '✅ All Class Teachers: ON'
                    : '✅ सभी कक्षा शिक्षक: चालू'
                  : isEn
                  ? '🚫 Regular Teachers: OFF'
                  : '🚫 सामान्य शिक्षक: बंद'}
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="font-black text-slate-900 text-sm">
                  {isEn
                    ? 'Switch Any Staff Role Instantly (Off / Class Teacher / Fee Incharge)'
                    : 'प्रत्येक टीचर / स्टाफ की भूमिका तुरंत बदलें (बंद / कक्षा शिक्षक / शुल्क प्रभारी)'}
                </h4>
                <p className="text-[11px] text-slate-500">
                  {isEn
                    ? "Switch any teacher to 'Fee Incharge' (all fees & receipts), 'Class Teacher' (own class only), or 'Off' anytime — no separate login needed."
                    : "किसी भी टीचर को जब चाहें 'शुल्क प्रभारी' (पूरे स्कूल की फीस व रसीद), 'कक्षा शिक्षक' (केवल अपनी कक्षा), या 'बंद' करें — अलग लॉगिन की जरूरत नहीं।"}
                </p>
              </div>
              <input
                type="text"
                value={staffSearch}
                onChange={(e) => setStaffSearch(e.target.value)}
                placeholder={isEn ? 'Search staff...' : 'स्टाफ खोजें...'}
                className="px-3 py-2 rounded-xl border border-slate-300 text-xs w-full sm:w-56"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {usersList
                .filter((u) => !isAdminDesignation(u.Designation))
                .filter((u) => {
                  const q = staffSearch.trim().toLowerCase();
                  if (!q) return true;
                  return `${u.Name} ${u.Username} ${u.User_ID} ${u.Designation}`.toLowerCase().includes(q);
                })
                .map((staff) => {
                  const sKey = getPrimaryStaffRoleKey(staff);
                  const configuredRole = getStaffConfiguredRole(staff, snapshot.config);
                  const effectiveNow = resolveUserFeeRecoveryRole(staff, snapshot.config);
                  const isBusy = savingRoleKey === sKey;
                  const classesDisp = parseAssignedClassList(staff.Assigned_Class)
                    .map((c) => getClassName(c))
                    .join(', ');

                  return (
                    <div
                      key={sKey || staff.Name}
                      className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-black text-slate-900 text-xs sm:text-sm">{staff.Name}</div>
                          <div className="text-[11px] text-slate-500">
                            {staff.Designation || (isEn ? 'Teacher' : 'शिक्षक')}
                            {classesDisp
                              ? ` · ${isEn ? 'Class' : 'कक्षा'}: ${classesDisp}`
                              : isEn
                              ? ' · No class'
                              : ' · कोई कक्षा नहीं'}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                            effectiveNow === 'fee_incharge'
                              ? 'bg-emerald-100 text-emerald-900'
                              : effectiveNow === 'class_teacher'
                              ? 'bg-sky-100 text-sky-900'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {effectiveNow === 'fee_incharge'
                            ? isEn
                              ? 'Fee Incharge Active'
                              : 'शुल्क प्रभारी सक्रिय'
                            : effectiveNow === 'class_teacher'
                            ? isEn
                              ? 'Class Teacher Active'
                              : 'कक्षा शिक्षक सक्रिय'
                            : isEn
                            ? 'OFF'
                            : 'बंद'}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'off', label: isEn ? '🚫 Off' : '🚫 बंद', activeCls: 'bg-rose-600 text-white border-rose-700' },
                            { id: 'class_teacher', label: isEn ? '🏫 Own Class' : '🏫 अपनी क्लास', activeCls: 'bg-sky-700 text-white border-sky-800' },
                            { id: 'fee_incharge', label: isEn ? '💼 Fee Incharge' : '💼 शुल्क प्रभारी', activeCls: 'bg-emerald-700 text-white border-emerald-800' },
                          ] as Array<{ id: StaffFeeRecoveryRole; label: string; activeCls: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSetStaffRecoveryRole(staff, opt.id)}
                            className={`min-h-[36px] px-2 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                              configuredRole === opt.id
                                ? opt.activeCls
                                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>

          {/* Immutable Audit Log Viewer */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-black text-slate-900 text-sm">
                  {isEn ? '📜 Financial & Role Change Audit Logs' : '📜 वित्तीय व रोल परिवर्तन ऑडिट लॉग'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {isEn
                    ? 'Protected history of receipt edits, reversals, deletes, and role changes (Admin-only)'
                    : 'रसीद एडिट, रिवर्सल, डिलीट व रोल बदलने का सुरक्षित इतिहास (केवल प्रबंधक द्वारा दर्शनीय)'}
                </p>
              </div>
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder={isEn ? 'Search receipt, student, or reason...' : 'रसीद, छात्र या कारण खोजें...'}
                className="px-3 py-2 rounded-xl border border-slate-300 text-xs w-full sm:w-56"
              />
            </div>

            {(snapshot.auditLogs || []).length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                {isEn ? 'No audit entries recorded yet.' : 'अभी कोई ऑडिट एंट्री दर्ज नहीं हुई है।'}
              </div>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {(snapshot.auditLogs || [])
                  .filter((l) => {
                    const q = auditSearch.trim().toLowerCase();
                    if (!q) return true;
                    return `${l.action} ${l.receiptNumber || ''} ${l.studentName || ''} ${l.reason} ${l.actorName}`.toLowerCase().includes(q);
                  })
                  .map((log) => (
                    <div key={log.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-black ${
                              log.action === 'REVERSE' || log.action === 'DELETE'
                                ? 'bg-rose-100 text-rose-900'
                                : log.action === 'ROLE_CHANGE'
                                ? 'bg-amber-100 text-amber-950'
                                : 'bg-blue-100 text-blue-900'
                            }`}
                          >
                            {log.action}
                          </span>
                          {log.receiptNumber && (
                            <span className="font-mono font-bold text-slate-900">#{log.receiptNumber}</span>
                          )}
                          {log.studentName && <span className="font-bold text-slate-700">{log.studentName}</span>}
                        </div>
                        <span className="text-[10px] text-slate-500">{formatLocalDateTime(log.createdAt, log.createdAt)}</span>
                      </div>
                      <p className="text-slate-800 font-semibold">{log.reason}</p>
                      <div className="text-[10px] text-slate-500 flex flex-wrap gap-3">
                        <span>{isEn ? 'By' : 'द्वारा'}: <strong>{log.actorName}</strong></span>
                        {log.beforeSummary && <span>{isEn ? 'Before' : 'पहले'}: {log.beforeSummary}</span>}
                        {log.afterSummary && <span>{isEn ? 'After' : 'बाद में'}: {log.afterSummary}</span>}
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* FOLLOW-UP ENTRY MODAL                                                 */}
      {/* ===================================================================== */}
      {followupTarget && (
        <div className="fixed inset-0 z-[75] bg-black/70 flex items-center justify-center p-3 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full overflow-hidden shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col">
            <div className="bg-[#0c2340] px-4 py-3.5 text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black text-amber-300">
                  {isEn ? 'Log Follow-Up & Contact Details' : 'फ़ॉलो-अप व संपर्क विवरण दर्ज करें'}
                </h3>
                <p className="text-[11px] text-blue-100">
                  {followupTarget.student.Student_Name} ({followupTarget.classLabel}) · {isEn ? 'Due' : 'बकाया'}: ₹{followupTarget.dueBalance.toLocaleString('en-IN')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFollowupTarget(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveFollowUp} className="p-4 space-y-3 overflow-y-auto text-xs">
              <div className="grid grid-cols-3 gap-1.5">
                {(['Call', 'WhatsApp', 'Office Visit'] as FeeFollowUpChannel[]).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setFChannel(ch)}
                    className={`min-h-[38px] rounded-xl border font-bold cursor-pointer ${
                      fChannel === ch
                        ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    {getChannelLabel(ch, isEn)}
                  </button>
                ))}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isEn ? 'Outcome Status' : 'बातचीत की स्थिति'}
                </label>
                <select
                  value={fStatus}
                  onChange={(e) => setFStatus(e.target.value as FeeFollowUpStatus)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white font-semibold"
                >
                  {FOLLOWUP_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {isEn ? opt.en : opt.hi}
                    </option>
                  ))}
                </select>
              </div>

              {fStatus === 'Promised' && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-bold text-amber-950 mb-1">
                      {isEn ? 'Promised Amount (₹)' : 'वादा राशि (₹)'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={fPromisedAmt}
                      onChange={(e) => setFPromisedAmt(e.target.value)}
                      required
                      className="w-full px-2.5 py-2 rounded-lg border border-amber-300 bg-white font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-amber-950 mb-1">
                      {isEn ? 'Payment Date' : 'भुगतान तारीख'}
                    </label>
                    <input
                      type="date"
                      value={fPromisedDate}
                      onChange={(e) => setFPromisedDate(e.target.value)}
                      required
                      className="w-full px-2.5 py-2 rounded-lg border border-amber-300 bg-white font-bold"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isEn ? 'Parent Response / Outcome Note' : 'अभिभावक ने क्या कहा / नोट'}
                </label>
                <textarea
                  rows={3}
                  value={fNote}
                  onChange={(e) => setFNote(e.target.value)}
                  placeholder={
                    isEn
                      ? 'e.g. Father promised to deposit ₹1,500 by Friday...'
                      : 'जैसे: पिताजी ने शुक्रवार तक ₹1,500 जमा करने का आश्वासन दिया...'
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-[#0c2340] focus:outline-none"
                />
              </div>

              {fStatus !== 'Settled' && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Next Follow-Up Date' : 'अगली फॉलो-अप तारीख'}
                  </label>
                  <input
                    type="date"
                    value={fNextDate}
                    onChange={(e) => setFNextDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                  />
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFollowupTarget(null)}
                  className="flex-1 min-h-[40px] rounded-xl border border-slate-300 font-bold text-slate-700 cursor-pointer"
                >
                  {isEn ? 'Cancel' : 'रद्द करें'}
                </button>
                <button
                  type="submit"
                  disabled={fSaving}
                  className="flex-1 min-h-[40px] rounded-xl bg-[#0c2340] text-amber-300 font-black cursor-pointer disabled:opacity-50"
                >
                  {fSaving ? (isEn ? 'Saving...' : 'सेव हो रहा...') : isEn ? 'Save' : 'सेव करें'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* INSTALLMENT PLAN BUILDER MODAL                                        */}
      {/* ===================================================================== */}
      {planTarget && (
        <div className="fixed inset-0 z-[75] bg-black/70 flex items-center justify-center p-3 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col">
            <div className="bg-indigo-950 px-4 py-3.5 text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black text-amber-300">
                  {isEn ? 'Create Installment Schedule' : 'किस्त योजना बनाएं'}
                </h3>
                <p className="text-[11px] text-indigo-200">
                  {planTarget.student.Student_Name} · {isEn ? 'Total Due' : 'कुल बकाया'}: ₹{planTarget.dueBalance.toLocaleString('en-IN')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPlanTarget(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveInstallmentPlan} className="p-4 space-y-3 overflow-y-auto text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'No. of Installments' : 'किस्तों की संख्या'}
                  </label>
                  <select
                    value={planCount}
                    onChange={(e) => {
                      const nextC = Number(e.target.value);
                      setPlanCount(nextC);
                      setPlanItems(regenerateInstallmentItems(planTarget.dueBalance, nextC, planFirstDate, planGapDays));
                    }}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-bold"
                  >
                    {[2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        {isEn ? `${n} Installments` : `${n} किस्तें`}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'First Due Date' : 'पहली किस्त तारीख'}
                  </label>
                  <input
                    type="date"
                    value={planFirstDate}
                    onChange={(e) => {
                      const d = e.target.value;
                      setPlanFirstDate(d);
                      setPlanItems(regenerateInstallmentItems(planTarget.dueBalance, planCount, d, planGapDays));
                    }}
                    className="w-full px-2 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isEn ? 'Interval (Days)' : 'अंतर (दिन)'}
                  </label>
                  <select
                    value={planGapDays}
                    onChange={(e) => {
                      const g = Number(e.target.value);
                      setPlanGapDays(g);
                      setPlanItems(regenerateInstallmentItems(planTarget.dueBalance, planCount, planFirstDate, g));
                    }}
                    className="w-full px-2 py-2 rounded-lg border border-slate-300 bg-white font-bold"
                  >
                    <option value={7}>{isEn ? '7 Days' : '7 दिन'}</option>
                    <option value={15}>{isEn ? '15 Days' : '15 दिन'}</option>
                    <option value={30}>{isEn ? '30 Days (Monthly)' : '30 दिन (मासिक)'}</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                {planItems.map((inst, idx) => (
                  <div key={inst.installmentNo} className="grid grid-cols-12 gap-2 items-center p-2 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="col-span-3 font-bold text-slate-700">
                      {isEn ? 'Inst.' : 'किस्त'} #{inst.installmentNo}
                    </span>
                    <input
                      type="date"
                      value={inst.dueDate}
                      onChange={(e) => {
                        const next = [...planItems];
                        next[idx] = { ...next[idx], dueDate: e.target.value };
                        setPlanItems(next);
                      }}
                      className="col-span-5 px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    />
                    <input
                      type="number"
                      min={0}
                      value={inst.amount}
                      onChange={(e) => {
                        const next = [...planItems];
                        next[idx] = { ...next[idx], amount: Math.max(0, Number(e.target.value) || 0) };
                        setPlanItems(next);
                      }}
                      className="col-span-4 px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-black text-right"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isEn ? 'Note (Optional)' : 'टिप्पणी (वैकल्पिक)'}
                </label>
                <input
                  type="text"
                  value={planNotes}
                  onChange={(e) => setPlanNotes(e.target.value)}
                  placeholder={
                    isEn
                      ? 'e.g. Agreed with parent for 3 installments'
                      : 'जैसे: अभिभावक की सहमति से 3 किस्तों में भुगतान'
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPlanTarget(null)}
                  className="flex-1 min-h-[40px] rounded-xl border border-slate-300 font-bold text-slate-700 cursor-pointer"
                >
                  {isEn ? 'Cancel' : 'रद्द करें'}
                </button>
                <button
                  type="submit"
                  disabled={planSaving}
                  className="flex-1 min-h-[40px] rounded-xl bg-indigo-900 text-amber-300 font-black cursor-pointer disabled:opacity-50"
                >
                  {planSaving
                    ? isEn
                      ? 'Saving...'
                      : 'सेव हो रहा...'
                    : isEn
                    ? 'Save Installment Plan'
                    : 'किस्त प्लान सेव करें'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default FeeRecoveryWorkspace;
