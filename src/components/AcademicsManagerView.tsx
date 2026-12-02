import React, { useEffect, useMemo, useState } from 'react';
import {
  AcademicSession,
  AcademicSubject,
  AcademicsConfigSnapshot,
  ClassSectionConfig,
  PeriodSetConfig,
  PeriodSlot,
  PromotionLogEntry,
  SchoolUser,
  StaffAttendanceRecord,
  Student,
  TeacherPeriodProposal,
  TeacherSubstitution,
  TimetableEntry,
  WeekdayKey,
} from '../types';
import {
  WEEKDAYS,
  WEEKDAY_LABELS_HI,
  STANDARD_CLASS_ORDER,
  ProposalConflictDetail,
  applyTeacherProposalsToTimetableAndSections,
  computeTeacherWorkloadMap,
  createPromotionLogId,
  detectProposalConflicts,
  ensureCustomSubjectInList,
  findFreeAndBusyTeachersAtSlot,
  findTeacherConflictsAtSlot,
  formatTime12Hr,
  getCombinedPeerTargets,
  getNextClassSuggestion,
  getPeriodSetForClass,
  getTeacherAssignmentSubmission,
  getTeachersOnly,
  getTodayDateString,
  getTodayWeekdayKey,
  isAssignmentTargetedToTeacher,
  isManagerDesignation,
  parseTimestampMs,
  resolveStudentClassAndSection,
  scanTimetableConflicts,
} from '../utils/academicsHelper';
import {
  buildStaffGroupPendingWhatsappMessage,
  buildTeacherTaskWhatsappMessage,
  buildWhatsappUrl,
  logWhatsappAlertBackup,
} from '../utils/whatsappReminders';
import { getLocalTimestamp } from '../utils/localTime';
import { TeacherTimetableView } from './TeacherTimetableView';
import { TeacherAssignmentsPanel } from './TeacherAssignmentsPanel';

type AcademicsSubTab =
  | 'master'
  | 'timetable'
  | 'my_teaching'
  | 'proposals'
  | 'sections'
  | 'periods'
  | 'workload'
  | 'sessions';

interface AcademicsManagerViewProps {
  config: AcademicsConfigSnapshot;
  onSaveConfig: (
    next: AcademicsConfigSnapshot,
    options?: { deletedAssignmentIds?: string[]; deletedProposalIds?: string[] }
  ) => Promise<{ sheetSynced?: boolean; sheetError?: string } | void> | void;
  onLocalConfigUpdated?: (nextConfig: AcademicsConfigSnapshot) => void;
  onRefreshFromSheet?: () => Promise<boolean | void> | void;
  onOpenSheetSetup?: () => void;
  students: Student[];
  users: SchoolUser[];
  staffAttendanceList: StaffAttendanceRecord[];
  classMap: Record<string, string>;
  getClassName: (cls: string) => string;
  managerName: string;
  managerUser?: SchoolUser | null;
  initialSubTab?: AcademicsSubTab;
  onPromoteStudentsApplied?: (
    overrides: Record<string, any>
  ) => void;
}

export const AcademicsManagerView: React.FC<AcademicsManagerViewProps> = ({
  config,
  onSaveConfig,
  onLocalConfigUpdated,
  onRefreshFromSheet,
  onOpenSheetSetup,
  students,
  users,
  staffAttendanceList,
  classMap,
  getClassName,
  managerName,
  managerUser,
  initialSubTab,
  onPromoteStudentsApplied,
}) => {
  const [subTab, setSubTab] = useState<AcademicsSubTab>(initialSubTab || 'timetable');
  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);
  const [saving, setSaving] = useState(false);
  const [isSheetSyncing, setIsSheetSyncing] = useState(false);
  const [lastSheetSyncState, setLastSheetSyncState] = useState<'idle' | 'synced' | 'local_only'>('idle');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const teachers = useMemo(() => getTeachersOnly(users), [users]);

  const teachingManagers = useMemo(() => {
    const mgrs = users.filter((u) => isManagerDesignation(u));
    if (mgrs.length > 0) return mgrs;
    return managerUser
      ? [managerUser]
      : [
          {
            Name: managerName || 'Manager',
            Designation: 'Manager',
            User_ID: 'MGR1',
            Username: 'mgr1',
            Mobile_number: '',
          } as SchoolUser,
        ];
  }, [users, managerUser, managerName]);

  const [selectedTeachingMgrKey, setSelectedTeachingMgrKey] = useState<string>(() => {
    if (managerUser) {
      return String(managerUser.User_ID || managerUser.Username || managerUser.Name || '').trim();
    }
    return '';
  });

  const activeTeachingManager = useMemo<SchoolUser>(() => {
    const keyLower = selectedTeachingMgrKey.trim().toLowerCase();
    if (keyLower) {
      const matched = teachingManagers.find(
        (m) =>
          String(m.User_ID || '').trim().toLowerCase() === keyLower ||
          String(m.Username || '').trim().toLowerCase() === keyLower ||
          String(m.Name || '').trim().toLowerCase() === keyLower
      );
      if (matched) return matched;
    }
    if (managerUser) {
      const mUid = String(managerUser.User_ID || '').trim().toLowerCase();
      const mName = String(managerUser.Name || '').trim().toLowerCase();
      const fromUsers = teachingManagers.find(
        (m) =>
          (mUid && String(m.User_ID || '').trim().toLowerCase() === mUid) ||
          (mName && String(m.Name || '').trim().toLowerCase() === mName)
      );
      if (fromUsers) return fromUsers;
      return managerUser;
    }
    return teachingManagers[0];
  }, [teachingManagers, selectedTeachingMgrKey, managerUser]);

  const activeManagerPendingAssignmentsCount = useMemo(() => {
    const targetUser = activeTeachingManager;
    if (!targetUser) return 0;
    return (config.teacherAssignments || []).filter(
      (a) =>
        a.sessionId === config.activeSessionId &&
        !a.isClosed &&
        isAssignmentTargetedToTeacher(a, targetUser) &&
        ['assigned', 'revision'].includes(getTeacherAssignmentSubmission(a, targetUser).status)
    ).length;
  }, [config.teacherAssignments, config.activeSessionId, activeTeachingManager]);

  const allClassKeys = useMemo(() => {
    const keys = new Set<string>(STANDARD_CLASS_ORDER);
    Object.keys(classMap || {}).forEach((k) => {
      if (k.trim()) keys.add(k.trim());
    });
    config.sections.forEach((s) => {
      if (s.classKey.trim()) keys.add(s.classKey.trim());
    });
    students.forEach((st) => {
      const c = String(st.Class || '').trim();
      if (c && !keys.has(c)) {
        // Match by name if possible
        const foundKey = Object.entries(classMap || {}).find(
          ([, name]) => String(name || '').toLowerCase() === c.toLowerCase()
        )?.[0];
        if (!foundKey) keys.add(c);
      }
    });
    return Array.from(keys);
  }, [classMap, config.sections, students]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  const commitConfig = async (
    next: AcademicsConfigSnapshot,
    msg?: string,
    options?: { deletedAssignmentIds?: string[]; deletedProposalIds?: string[] }
  ) => {
    setSaving(true);
    try {
      const res = await onSaveConfig(next, options);
      if (res && typeof res === 'object') {
        if (res.sheetSynced) {
          setLastSheetSyncState('synced');
          if (msg) showToast(`${msg} · ☁️ Sheet सिंक ✓`);
        } else {
          setLastSheetSyncState('local_only');
          if (msg) {
            showToast(
              `${msg} · ⚠️ सर्वर में सेव हुआ — Google Sheet सिंक के लिए Apps Script नया वर्शन Deploy करें`
            );
          }
        }
      } else if (msg) {
        showToast(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleManualSheetRefresh = async () => {
    if (!onRefreshFromSheet || isSheetSyncing) return;
    setIsSheetSyncing(true);
    try {
      const ok = await onRefreshFromSheet();
      if (ok !== false) {
        setLastSheetSyncState('synced');
        showToast('🔄 Google Sheet से Academics व Timetable डेटा सिंक हो गया!');
      } else {
        setLastSheetSyncState('local_only');
        showToast('⚠️ Sheet से सिंक नहीं हो सका — Apps Script Deploy/URL जाँचें');
      }
    } catch {
      setLastSheetSyncState('local_only');
      showToast('⚠️ Sheet से सिंक करते समय त्रुटि आई');
    } finally {
      setIsSheetSyncing(false);
    }
  };

  // =========================================================================
  // TAB 1B STATE: TEACHER PERIOD PROPOSALS VERIFICATION INBOX
  // =========================================================================
  const [proposalFilter, setProposalFilter] = useState<'pending' | 'approved' | 'conflicts' | 'rejected' | 'all'>('pending');
  const [editingProposal, setEditingProposal] = useState<TeacherPeriodProposal | null>(null);
  const [rejectingProposalId, setRejectingProposalId] = useState<string | null>(null);
  const [rejectReasonText, setRejectReasonText] = useState<string>('');

  const sessionProposals = useMemo(
    () => (config.teacherProposals || []).filter((p) => p.sessionId === config.activeSessionId),
    [config.teacherProposals, config.activeSessionId]
  );

  const proposalConflictsMap = useMemo(() => {
    const map = new Map<string, ProposalConflictDetail[]>();
    for (const p of sessionProposals) {
      map.set(p.id, detectProposalConflicts(p, sessionProposals, config.timetable));
    }
    return map;
  }, [sessionProposals, config.timetable]);

  const pendingProposalsCount = useMemo(
    () => sessionProposals.filter((p) => p.status === 'pending').length,
    [sessionProposals]
  );
  const approvedProposalsCount = useMemo(
    () => sessionProposals.filter((p) => p.status === 'approved').length,
    [sessionProposals]
  );
  const conflictProposalsCount = useMemo(
    () =>
      sessionProposals.filter(
        (p) => p.status !== 'rejected' && (proposalConflictsMap.get(p.id)?.length || 0) > 0
      ).length,
    [sessionProposals, proposalConflictsMap]
  );

  const handleVerifyProposalsBatch = async (proposalIds: string[], label: string) => {
    if (proposalIds.length === 0) {
      showToast('⚠️ वेरिफाई करने के लिए कोई प्रस्ताव नहीं मिला');
      return;
    }
    const nextCfg = applyTeacherProposalsToTimetableAndSections(
      config,
      proposalIds,
      managerName || 'Manager'
    );
    await commitConfig(nextCfg, label);
  };

  const handleSaveEditedProposal = async (andApprove: boolean) => {
    if (!editingProposal) return;
    if (editingProposal.classKeys.length === 0) {
      showToast('⚠️ कम से कम 1 कक्षा चुनें');
      return;
    }
    let workingSubjects = [...config.subjects];
    let resolvedProp = { ...editingProposal };
    const foundSub = workingSubjects.find((s) => s.id === resolvedProp.subjectId);
    if (!foundSub || resolvedProp.subjectId === '__custom__') {
      if (!String(resolvedProp.subjectName || '').trim()) {
        showToast('⚠️ कृपया विषय चुनें या विषय का नाम लिखें');
        return;
      }
      const ensured = ensureCustomSubjectInList(workingSubjects, resolvedProp.subjectName);
      workingSubjects = ensured.subjects;
      resolvedProp = {
        ...resolvedProp,
        subjectId: ensured.subject.id,
        subjectName: ensured.subject.name,
      };
    }

    const updatedList = (config.teacherProposals || []).map((p) =>
      p.id === resolvedProp.id ? { ...resolvedProp, status: 'pending' as const } : p
    );
    const baseNext = { ...config, subjects: workingSubjects, teacherProposals: updatedList };
    if (andApprove) {
      const finalNext = applyTeacherProposalsToTimetableAndSections(
        baseNext,
        [resolvedProp.id],
        managerName || 'Manager'
      );
      await commitConfig(finalNext, `✅ ${resolvedProp.teacherName} का पीरियड अपडेट व टाइमटेबल में सेव हो गया!`);
    } else {
      await commitConfig(baseNext, `✏️ ${resolvedProp.teacherName} का प्रस्ताव अपडेट किया गया`);
    }
    setEditingProposal(null);
  };

  const handleConfirmRejectProposal = async (proposalId: string) => {
    const nextList = (config.teacherProposals || []).map((p) =>
      p.id === proposalId
        ? {
            ...p,
            status: 'rejected' as const,
            managerNote: rejectReasonText.trim() || 'कृपया समय/पीरियड जांचकर पुनः भेजें',
            verifiedBy: managerName || 'Manager',
            verifiedAt: getLocalTimestamp(),
          }
        : p
    );
    await commitConfig({ ...config, teacherProposals: nextList }, '↩️ प्रस्ताव सुधार के लिए टीचर को वापस भेजा गया');
    setRejectingProposalId(null);
    setRejectReasonText('');
  };

  const handleDeleteProposal = async (proposalId: string) => {
    const nextList = (config.teacherProposals || []).filter((p) => p.id !== proposalId);
    await commitConfig(
      { ...config, teacherProposals: nextList },
      '🗑️ प्रस्ताव हटाया गया',
      { deletedProposalIds: [proposalId] }
    );
  };

  // =========================================================================
  // TAB 4 STATE: WEEKLY CLASS TIMETABLE BUILDER
  // =========================================================================
  const [ttClassKey, setTtClassKey] = useState<string>(allClassKeys[0] || 'C5');
  const availableSectionsForTt = useMemo(() => {
    const secs = config.sections.filter(
      (s) => s.classKey.toLowerCase() === ttClassKey.toLowerCase()
    );
    return secs.length > 0 ? secs : [{ id: `${ttClassKey}::A`, classKey: ttClassKey, sectionName: 'A' } as ClassSectionConfig];
  }, [config.sections, ttClassKey]);

  const [ttSection, setTtSection] = useState<string>('A');
  const effectiveTtSection = availableSectionsForTt.some((s) => s.sectionName === ttSection)
    ? ttSection
    : availableSectionsForTt[0]?.sectionName || 'A';

  const activePeriodSet = useMemo(
    () => getPeriodSetForClass(config, ttClassKey),
    [config, ttClassKey]
  );

  const allClassSectionTargets = useMemo(() => {
    const out: Array<{ id: string; classKey: string; sectionName: string; label: string }> = [];
    const seen = new Set<string>();
    const multiSecClasses = new Set<string>();
    const countMap = new Map<string, number>();
    config.sections.forEach((s) => {
      const k = s.classKey.toLowerCase();
      countMap.set(k, (countMap.get(k) || 0) + 1);
    });
    countMap.forEach((cnt, k) => {
      if (cnt > 1) multiSecClasses.add(k);
    });
    allClassKeys.forEach((ck) => {
      const secs = config.sections.filter((s) => s.classKey.toLowerCase() === ck.toLowerCase());
      const effectiveSecs =
        secs.length > 0 ? secs : [{ classKey: ck, sectionName: 'A' } as ClassSectionConfig];
      effectiveSecs.forEach((sec) => {
        const id = `${sec.classKey}::${sec.sectionName}`;
        const normId = id.toLowerCase();
        if (seen.has(normId)) return;
        seen.add(normId);
        const showSec = multiSecClasses.has(ck.toLowerCase()) || sec.sectionName !== 'A';
        out.push({
          id,
          classKey: sec.classKey,
          sectionName: sec.sectionName,
          label: showSec ? `${getClassName(sec.classKey)}-${sec.sectionName}` : getClassName(sec.classKey),
        });
      });
    });
    return out;
  }, [allClassKeys, config.sections, classMap]);

  // =========================================================================
  // TAB 1M STATE: MASTER SCHOOL TIMETABLE (ALL CLASSES x ALL PERIODS)
  // =========================================================================
  const [masterDay, setMasterDay] = useState<WeekdayKey>(getTodayWeekdayKey());
  const [masterAxis, setMasterAxis] = useState<'class_by_period' | 'teacher_by_period'>('class_by_period');
  const [masterHighlightTeacherId, setMasterHighlightTeacherId] = useState<string>('');
  const [masterPeriodSetId, setMasterPeriodSetId] = useState<string>(config.periodSets[0]?.id || 'pset_morning');
  const [showConflictResolver, setShowConflictResolver] = useState<boolean>(false);
  const [showMissingStaffWa, setShowMissingStaffWa] = useState<boolean>(false);

  const masterPeriodSet = useMemo(
    () => config.periodSets.find((p) => p.id === masterPeriodSetId) || config.periodSets[0],
    [config.periodSets, masterPeriodSetId]
  );

  const allWeekConflicts = useMemo(
    () => scanTimetableConflicts(config, teachers),
    [config, teachers]
  );

  const handleQuickSwapConflictTeacher = async (
    entry: TimetableEntry,
    newTeacher: SchoolUser
  ) => {
    const nextTimetable = config.timetable.map((e) => {
      if (e.id === entry.id) {
        return {
          ...e,
          teacherId: newTeacher.User_ID || newTeacher.Name,
          teacherName: newTeacher.Name,
          combinedWith: undefined,
        };
      }
      return e;
    });
    await commitConfig(
      { ...config, timetable: nextTimetable },
      `✅ ${getClassName(entry.classKey)}-${entry.sectionName} (${WEEKDAY_LABELS_HI[entry.day]}) अब ${newTeacher.Name} को दे दिया गया!`
    );
  };

  const handleQuickMoveConflictSlot = async (
    entry: TimetableEntry,
    targetSlot: PeriodSlot
  ) => {
    const currentKeyLower = `${entry.classKey}::${entry.sectionName}`.toLowerCase();
    const newId = `${config.activeSessionId}::${entry.classKey}::${entry.sectionName}::${entry.day}::${targetSlot.id}`;
    const nextTimetable = config.timetable
      .filter((e) => e.id !== entry.id && e.id !== newId)
      .map((e) => {
        if (
          e.sessionId === config.activeSessionId &&
          e.day === entry.day &&
          e.periodId === entry.periodId &&
          Array.isArray(e.combinedWith)
        ) {
          const filtered = e.combinedWith.filter((k) => k.toLowerCase() !== currentKeyLower);
          return { ...e, combinedWith: filtered.length > 0 ? filtered : undefined };
        }
        return e;
      });
    nextTimetable.push({
      ...entry,
      id: newId,
      periodId: targetSlot.id,
      combinedWith: undefined,
    });
    await commitConfig(
      { ...config, timetable: nextTimetable },
      `✅ ${getClassName(entry.classKey)}-${entry.sectionName} (${entry.subjectName}) को ${targetSlot.label} में शिफ्ट किया गया!`
    );
  };

  const handleQuickDeleteConflictEntry = async (entry: TimetableEntry) => {
    const currentKeyLower = `${entry.classKey}::${entry.sectionName}`.toLowerCase();
    const nextTimetable = config.timetable
      .filter((e) => e.id !== entry.id)
      .map((e) => {
        if (
          e.sessionId === config.activeSessionId &&
          e.day === entry.day &&
          e.periodId === entry.periodId &&
          Array.isArray(e.combinedWith)
        ) {
          const filtered = e.combinedWith.filter((k) => k.toLowerCase() !== currentKeyLower);
          return { ...e, combinedWith: filtered.length > 0 ? filtered : undefined };
        }
        return e;
      });
    await commitConfig(
      { ...config, timetable: nextTimetable },
      `🗑️ ${getClassName(entry.classKey)}-${entry.sectionName} (${WEEKDAY_LABELS_HI[entry.day]}) हटाया गया`
    );
  };

  const handleCopyWaText = async (text: string, msg = '📋 WhatsApp संदेश कॉपी हो गया!') => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        showToast(msg);
      } else {
        showToast('⚠️ कॉपी सपोर्ट उपलब्ध नहीं — सीधे WhatsApp बटन दबाएं');
      }
    } catch {
      showToast('⚠️ कॉपी नहीं हो सका — सीधे WhatsApp बटन दबाएं');
    }
  };

  // Cell Editor Modal State (shared between Single-Class Grid & Master School Grid)
  const [editingCell, setEditingCell] = useState<{
    classKey: string;
    sectionName: string;
    day: WeekdayKey;
    slot: PeriodSlot;
    subjectId: string;
    customSubjectName: string;
    teacherId: string;
    roomNumber: string;
    combinedTargets: string[];
    initialCombinedTargets: string[];
    syncSubjectTeacher: boolean;
  } | null>(null);

  const [copySourceDay, setCopySourceDay] = useState<WeekdayKey>('Monday');
  const [copyTargetMode, setCopyTargetMode] = useState<'all' | WeekdayKey>('all');

  const getTimetableCell = (
    day: WeekdayKey,
    periodId: string,
    classKeyOverride?: string,
    sectionOverride?: string
  ): TimetableEntry | undefined => {
    const ck = (classKeyOverride || ttClassKey).toLowerCase();
    const sec = (sectionOverride || effectiveTtSection).toLowerCase();
    return config.timetable.find(
      (e) =>
        e.sessionId === config.activeSessionId &&
        e.classKey.toLowerCase() === ck &&
        e.sectionName.toLowerCase() === sec &&
        e.day === day &&
        e.periodId === periodId
    );
  };

  const openTimetableCellEditor = (
    day: WeekdayKey,
    slot: PeriodSlot,
    classKeyOverride?: string,
    sectionOverride?: string
  ) => {
    const targetClassKey = classKeyOverride || ttClassKey;
    const targetSection = sectionOverride || effectiveTtSection;
    const existing = getTimetableCell(day, slot.id, targetClassKey, targetSection);
    const secCfg = config.sections.find(
      (s) =>
        s.classKey.toLowerCase() === targetClassKey.toLowerCase() &&
        s.sectionName.toLowerCase() === targetSection.toLowerCase()
    );
    const defaultSubjectId = existing?.subjectId || secCfg?.subjectIds?.[0] || config.subjects[0]?.id || '';
    const isKnownSub = config.subjects.some((s) => s.id === defaultSubjectId);
    const mappedTeacher =
      existing?.teacherId ||
      (defaultSubjectId && secCfg?.subjectTeachers?.[defaultSubjectId]) ||
      secCfg?.classTeacherId ||
      '';
    const existingPeers = getCombinedPeerTargets(config.timetable, existing).map(
      (p) => `${p.classKey}::${p.sectionName}`
    );
    const currentKeyLower = `${targetClassKey}::${targetSection}`.toLowerCase();
    const initialCombined = Array.from(
      new Set([
        ...existingPeers,
        ...((existing?.combinedWith || []).filter((k) => k.toLowerCase() !== currentKeyLower)),
      ])
    );
    setEditingCell({
      classKey: targetClassKey,
      sectionName: targetSection,
      day,
      slot,
      subjectId: isKnownSub ? defaultSubjectId : '__custom__',
      customSubjectName: isKnownSub ? '' : existing?.subjectName || '',
      teacherId: mappedTeacher,
      roomNumber: existing?.roomNumber || secCfg?.roomNumber || '',
      combinedTargets: initialCombined,
      initialCombinedTargets: initialCombined,
      syncSubjectTeacher: true,
    });
  };

  const editingCellConflicts = useMemo(() => {
    if (!editingCell || !editingCell.teacherId) return [];
    const subjObj = config.subjects.find((s) => s.id === editingCell.subjectId);
    const resolvedSubName =
      editingCell.subjectId === '__custom__' ? editingCell.customSubjectName : subjObj?.name;
    const selectedSet = new Set(editingCell.combinedTargets.map((k) => k.toLowerCase()));
    return findTeacherConflictsAtSlot(config.timetable, {
      sessionId: config.activeSessionId,
      day: editingCell.day,
      periodId: editingCell.slot.id,
      teacherId: editingCell.teacherId,
      ignoreClassKey: editingCell.classKey,
      ignoreSectionName: editingCell.sectionName,
      subjectId: editingCell.subjectId,
      subjectName: resolvedSubName,
      combinedWith: editingCell.combinedTargets,
    }).filter((c) => !selectedSet.has(`${c.classKey}::${c.sectionName}`.toLowerCase()));
  }, [editingCell, config.timetable, config.subjects, config.activeSessionId]);

  const handleSaveTimetableCell = async () => {
    if (!editingCell) return;
    let workingSubjects = [...config.subjects];
    let subj = workingSubjects.find((s) => s.id === editingCell.subjectId);
    if (editingCell.subjectId === '__custom__' || !subj) {
      if (!editingCell.customSubjectName.trim()) {
        showToast('⚠️ कृपया विषय चुनें या नया विषय लिखें');
        return;
      }
      const ensured = ensureCustomSubjectInList(workingSubjects, editingCell.customSubjectName);
      subj = ensured.subject;
      workingSubjects = ensured.subjects;
    }
    const teacher = teachers.find((t) => t.User_ID === editingCell.teacherId);

    const currentTarget = `${editingCell.classKey}::${editingCell.sectionName}`;
    const selectedTargets = Array.from(
      new Set([currentTarget, ...editingCell.combinedTargets])
    );
    const deselectedTargets = editingCell.initialCombinedTargets.filter(
      (k) => !selectedTargets.some((s) => s.toLowerCase() === k.toLowerCase())
    );

    const replaceTargetSet = new Set(
      [...selectedTargets, ...deselectedTargets].map((k) => k.toLowerCase())
    );

    const preserved = config.timetable.filter((e) => {
      if (
        e.sessionId === config.activeSessionId &&
        e.day === editingCell.day &&
        e.periodId === editingCell.slot.id
      ) {
        const k = `${e.classKey}::${e.sectionName}`.toLowerCase();
        if (replaceTargetSet.has(k)) return false;
      }
      return true;
    });

    const newEntries: TimetableEntry[] = selectedTargets.map((targetKey) => {
      const [ck, secName = 'A'] = targetKey.split('::');
      const peers = selectedTargets.filter((k) => k.toLowerCase() !== targetKey.toLowerCase());
      return {
        id: `${config.activeSessionId}::${ck}::${secName}::${editingCell.day}::${editingCell.slot.id}`,
        sessionId: config.activeSessionId,
        classKey: ck,
        sectionName: secName,
        day: editingCell.day,
        periodId: editingCell.slot.id,
        subjectId: subj.id,
        subjectName: subj.name,
        teacherId: teacher?.User_ID || '',
        teacherName: teacher?.Name || 'Unassigned',
        roomNumber: editingCell.roomNumber.trim(),
        combinedWith: peers.length > 0 ? peers : undefined,
      };
    });

    let nextSections = config.sections;
    if (editingCell.syncSubjectTeacher && teacher?.User_ID) {
      nextSections = [...config.sections];
      selectedTargets.forEach((targetKey) => {
        const [ck, secName = 'A'] = targetKey.split('::');
        const idx = nextSections.findIndex(
          (s) =>
            s.classKey.toLowerCase() === ck.toLowerCase() &&
            s.sectionName.toLowerCase() === secName.toLowerCase()
        );
        if (idx >= 0) {
          const cur = nextSections[idx];
          const nextSubIds = cur.subjectIds.includes(subj.id)
            ? cur.subjectIds
            : [...cur.subjectIds, subj.id];
          nextSections[idx] = {
            ...cur,
            subjectIds: nextSubIds,
            subjectTeachers: {
              ...(cur.subjectTeachers || {}),
              [subj.id]: teacher.User_ID,
            },
          };
        } else {
          nextSections.push({
            id: `${ck}::${secName}`,
            classKey: ck,
            sectionName: secName,
            subjectIds: [subj.id],
            subjectTeachers: { [subj.id]: teacher.User_ID },
          });
        }
      });
    }

    const combinedCount = selectedTargets.length;
    await commitConfig(
      { ...config, subjects: workingSubjects, timetable: [...preserved, ...newEntries], sections: nextSections },
      combinedCount > 1
        ? `✅ ${WEEKDAY_LABELS_HI[editingCell.day]} (${editingCell.slot.label}) — ${combinedCount} Combined कक्षाओं के लिए सेव हो गया!`
        : `✅ ${WEEKDAY_LABELS_HI[editingCell.day]} (${editingCell.slot.label}) सेव हो गया`
    );
    setEditingCell(null);
  };

  const handleDeleteTimetableCell = async () => {
    if (!editingCell) return;
    const currentTarget = `${editingCell.classKey}::${editingCell.sectionName}`.toLowerCase();
    const entryId = `${config.activeSessionId}::${editingCell.classKey}::${editingCell.sectionName}::${editingCell.day}::${editingCell.slot.id}`;
    const filtered = config.timetable
      .filter((e) => e.id !== entryId)
      .map((e) => {
        if (
          e.sessionId === config.activeSessionId &&
          e.day === editingCell.day &&
          e.periodId === editingCell.slot.id &&
          Array.isArray(e.combinedWith)
        ) {
          const nextCombined = e.combinedWith.filter((k) => k.toLowerCase() !== currentTarget);
          return { ...e, combinedWith: nextCombined.length > 0 ? nextCombined : undefined };
        }
        return e;
      });
    await commitConfig({ ...config, timetable: filtered }, '🗑️ पीरियड हटाया गया');
    setEditingCell(null);
  };

  const handleCopyDayTimetable = async () => {
    const sourceEntries = config.timetable.filter(
      (e) =>
        e.sessionId === config.activeSessionId &&
        e.classKey.toLowerCase() === ttClassKey.toLowerCase() &&
        e.sectionName.toLowerCase() === effectiveTtSection.toLowerCase() &&
        e.day === copySourceDay
    );
    if (sourceEntries.length === 0) {
      showToast(`⚠️ ${WEEKDAY_LABELS_HI[copySourceDay]} में कोई पीरियड सेट नहीं है`);
      return;
    }
    const targetDays: WeekdayKey[] =
      copyTargetMode === 'all'
        ? WEEKDAYS.filter((d) => d !== copySourceDay)
        : copyTargetMode !== copySourceDay
        ? [copyTargetMode]
        : [];
    if (targetDays.length === 0) {
      showToast('⚠️ कॉपी करने के लिए अलग दिन चुनें');
      return;
    }

    const targetDaySet = new Set(targetDays);
    const preserved = config.timetable.filter(
      (e) =>
        !(
          e.sessionId === config.activeSessionId &&
          e.classKey.toLowerCase() === ttClassKey.toLowerCase() &&
          e.sectionName.toLowerCase() === effectiveTtSection.toLowerCase() &&
          targetDaySet.has(e.day)
        )
    );

    const clones: TimetableEntry[] = [];
    for (const tDay of targetDays) {
      for (const src of sourceEntries) {
        clones.push({
          ...src,
          id: `${config.activeSessionId}::${ttClassKey}::${effectiveTtSection}::${tDay}::${src.periodId}`,
          day: tDay,
        });
      }
    }

    await commitConfig(
      { ...config, timetable: [...preserved, ...clones] },
      `✅ ${WEEKDAY_LABELS_HI[copySourceDay]} का टाइमटेबल कॉपी हो गया!`
    );
  };

  // =========================================================================
  // TAB 2 STATE: SECTIONS, SUBJECTS & SUBJECT-TEACHER MAPPING
  // =========================================================================
  const [secFilterClass, setSecFilterClass] = useState<string>(allClassKeys[0] || 'C5');
  const [newSectionName, setNewSectionName] = useState<string>('B');
  const [newSectionRoom, setNewSectionRoom] = useState<string>('');
  const [selectedSectionId, setSelectedSectionId] = useState<string>(`${allClassKeys[0] || 'C5'}::A`);
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectCode, setNewSubjectCode] = useState('');
  const [newSubjectElective, setNewSubjectElective] = useState(false);

  const sectionsForSelectedClass = useMemo(() => {
    return config.sections.filter((s) => s.classKey.toLowerCase() === secFilterClass.toLowerCase());
  }, [config.sections, secFilterClass]);

  const activeSectionObj = useMemo(() => {
    return (
      config.sections.find((s) => s.id === selectedSectionId) ||
      sectionsForSelectedClass[0] ||
      config.sections[0]
    );
  }, [config.sections, selectedSectionId, sectionsForSelectedClass]);

  const handleAddSection = async () => {
    const cleanName = newSectionName.trim().toUpperCase();
    if (!cleanName) return;
    const id = `${secFilterClass}::${cleanName}`;
    if (config.sections.some((s) => s.id.toLowerCase() === id.toLowerCase())) {
      showToast('⚠️ यह सेक्शन इस कक्षा में पहले से मौजूद है');
      return;
    }
    const newSec: ClassSectionConfig = {
      id,
      classKey: secFilterClass,
      sectionName: cleanName,
      roomNumber: newSectionRoom.trim() || `Room ${secFilterClass}-${cleanName}`,
      classTeacherId: '',
      classTeacherName: '',
      subjectIds: config.subjects.slice(0, 6).map((s) => s.id),
      subjectTeachers: {},
    };
    await commitConfig({ ...config, sections: [...config.sections, newSec] }, `✅ Section ${cleanName} जोड़ा गया`);
    setSelectedSectionId(id);
    setNewSectionName('');
    setNewSectionRoom('');
  };

  const handleUpdateSectionConfig = async (updated: ClassSectionConfig, msg?: string) => {
    const nextSections = config.sections.map((s) => (s.id === updated.id ? updated : s));
    await commitConfig({ ...config, sections: nextSections }, msg);
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newSubjectName.trim();
    if (!name) return;
    const code = (newSubjectCode.trim() || name.slice(0, 3)).toUpperCase();
    const subj: AcademicSubject = {
      id: `sub_${Date.now().toString(36)}`,
      name,
      code,
      isElective: newSubjectElective,
      colorHex: '#2563eb',
    };
    await commitConfig({ ...config, subjects: [...config.subjects, subj] }, `✅ विषय "${name}" जोड़ा गया`);
    setNewSubjectName('');
    setNewSubjectCode('');
    setNewSubjectElective(false);
  };

  const handleAssignStudentSection = async (student: Student, sectionName: string) => {
    const idKey = String(student.Student_ID || '').trim().toLowerCase();
    if (!idKey) return;
    const current = resolveStudentClassAndSection(student, config.studentOverrides);
    const nextOverrides = {
      ...config.studentOverrides,
      [idKey]: {
        studentId: student.Student_ID,
        classKey: current.classKey || student.Class,
        sectionName,
        sessionId: config.activeSessionId,
        status: 'Active' as const,
        updatedAt: new Date().toISOString(),
      },
    };
    await commitConfig(
      { ...config, studentOverrides: nextOverrides },
      `✅ ${student.Student_Name} को Section ${sectionName} में रखा गया`
    );
    onPromoteStudentsApplied?.(nextOverrides);
  };

  // =========================================================================
  // TAB 3 STATE: PERIOD TIMING SETS
  // =========================================================================
  const [selectedPeriodSetId, setSelectedPeriodSetId] = useState<string>(
    config.periodSets[0]?.id || 'pset_morning'
  );
  const [newPeriodSetName, setNewPeriodSetName] = useState('');
  const activeEditingPeriodSet =
    config.periodSets.find((p) => p.id === selectedPeriodSetId) || config.periodSets[0];

  const handleAddPeriodSet = async () => {
    const name = newPeriodSetName.trim();
    if (!name) return;
    const newSet: PeriodSetConfig = {
      id: `pset_${Date.now().toString(36)}`,
      name,
      assignedClassKeys: [],
      slots: [
        { id: `sp1_${Date.now()}`, periodNumber: 1, label: 'Period 1', startTime: '08:00', endTime: '08:40' },
        { id: `sp2_${Date.now()}`, periodNumber: 2, label: 'Period 2', startTime: '08:40', endTime: '09:20' },
        { id: `sbrk_${Date.now()}`, periodNumber: 0, label: 'Lunch Break', startTime: '09:20', endTime: '09:45', isBreak: true },
        { id: `sp3_${Date.now()}`, periodNumber: 3, label: 'Period 3', startTime: '09:45', endTime: '10:25' },
      ],
    };
    await commitConfig(
      { ...config, periodSets: [...config.periodSets, newSet] },
      `✅ Period Set "${name}" बनाया गया`
    );
    setSelectedPeriodSetId(newSet.id);
    setNewPeriodSetName('');
  };

  const handleSavePeriodSet = async (updated: PeriodSetConfig, msg?: string) => {
    const nextSets = config.periodSets.map((p) => (p.id === updated.id ? updated : p));
    await commitConfig({ ...config, periodSets: nextSets }, msg);
  };

  // =========================================================================
  // TAB 5 STATE: TEACHER WORKLOAD, FREE TEACHER FINDER & SUBSTITUTION
  // =========================================================================
  const [finderDay, setFinderDay] = useState<WeekdayKey>(getTodayWeekdayKey());
  const [finderPeriodId, setFinderPeriodId] = useState<string>(
    activePeriodSet.slots.find((s) => !s.isBreak)?.id || 'p1'
  );
  const [finderDate, setFinderDate] = useState<string>(getTodayDateString());
  const [subClassKey, setSubClassKey] = useState<string>(allClassKeys[0] || 'C5');
  const [subSectionName, setSubSectionName] = useState<string>('A');
  const [subOrigTeacherId, setSubOrigTeacherId] = useState<string>('');
  const [subTargetTeacherId, setSubTargetTeacherId] = useState<string>('');
  const [subSubjectName, setSubSubjectName] = useState<string>('Revision / Combined Class');
  const [subReason, setSubReason] = useState<string>('Teacher On Leave');

  const workloadList = useMemo(
    () => computeTeacherWorkloadMap(config.timetable, config.activeSessionId, teachers),
    [config.timetable, config.activeSessionId, teachers]
  );

  const freeBusySlot = useMemo(
    () =>
      findFreeAndBusyTeachersAtSlot(
        config.timetable,
        config.substitutions,
        config.activeSessionId,
        finderDay,
        finderPeriodId,
        finderDate,
        teachers
      ),
    [config.timetable, config.substitutions, config.activeSessionId, finderDay, finderPeriodId, finderDate, teachers]
  );

  const absentOrLeaveToday = useMemo(() => {
    const today = getTodayDateString();
    return staffAttendanceList.filter(
      (r) => r.date === today && (r.status === 'Absent' || r.status === 'Leave' || r.status === 'Half-Day')
    );
  }, [staffAttendanceList]);

  const handleCreateSubstitution = async (e: React.FormEvent) => {
    e.preventDefault();
    const subTeacher = teachers.find((t) => t.User_ID === subTargetTeacherId);
    if (!subTeacher) {
      showToast('⚠️ कृपया बदली (Substitute) शिक्षक चुनें');
      return;
    }
    const origTeacher = teachers.find((t) => t.User_ID === subOrigTeacherId);
    const periodObj = activePeriodSet.slots.find((s) => s.id === finderPeriodId);
    const newSub: TeacherSubstitution = {
      id: `sub_${Date.now().toString(36)}`,
      sessionId: config.activeSessionId,
      date: finderDate,
      day: finderDay,
      periodId: finderPeriodId,
      periodLabel: periodObj?.label || finderPeriodId,
      classKey: subClassKey,
      sectionName: subSectionName,
      subjectName: subSubjectName.trim() || 'General Class',
      originalTeacherId: origTeacher?.User_ID || '',
      originalTeacherName: origTeacher?.Name || 'Regular Teacher',
      substituteTeacherId: subTeacher.User_ID,
      substituteTeacherName: subTeacher.Name,
      reason: subReason.trim(),
      createdAt: new Date().toISOString(),
    };
    await commitConfig(
      { ...config, substitutions: [newSub, ...config.substitutions] },
      `✅ ${subTeacher.Name} को ${getClassName(subClassKey)}-${subSectionName} का बदली कार्य सौंपा गया`
    );
  };

  // =========================================================================
  // TAB 1 STATE: ACADEMIC SESSIONS & YEAR-END PROMOTION WIZARD
  // =========================================================================
  const [newSessionId, setNewSessionId] = useState('2027-28');
  const [newSessionStart, setNewSessionStart] = useState('2027-04-01');
  const [newSessionEnd, setNewSessionEnd] = useState('2028-03-31');

  const [promoFromClass, setPromoFromClass] = useState<string>(allClassKeys[0] || 'C5');
  const [promoFromSection, setPromoFromSection] = useState<string>('A');
  const [promoToClass, setPromoToClass] = useState<string>(() =>
    getNextClassSuggestion(allClassKeys[0] || 'C5', allClassKeys)
  );
  const [promoToSection, setPromoToSection] = useState<string>('A');
  const [promoTargetSession, setPromoTargetSession] = useState<string>(config.activeSessionId);
  const [promoActionType, setPromoActionType] = useState<'Promote' | 'Detain' | 'Passout'>('Promote');
  const [selectedPromoStudentIds, setSelectedPromoStudentIds] = useState<string[]>([]);

  const promoSourceStudents = useMemo(() => {
    return students.filter((st) => {
      const res = resolveStudentClassAndSection(st, config.studentOverrides);
      const classMatch =
        res.classKey.toLowerCase() === promoFromClass.toLowerCase() ||
        getClassName(res.classKey).toLowerCase() === getClassName(promoFromClass).toLowerCase();
      const secMatch = res.sectionName.toLowerCase() === promoFromSection.toLowerCase();
      return classMatch && secMatch;
    });
  }, [students, config.studentOverrides, promoFromClass, promoFromSection, getClassName]);

  const handleAddSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = newSessionId.trim();
    if (!cleanId) return;
    if (config.sessions.some((s) => s.id.toLowerCase() === cleanId.toLowerCase())) {
      showToast('⚠️ यह सेशन पहले से मौजूद है');
      return;
    }
    const newSess: AcademicSession = {
      id: cleanId,
      name: `Session ${cleanId}`,
      startDate: newSessionStart,
      endDate: newSessionEnd,
      isActive: false,
      createdAt: new Date().toISOString(),
    };
    await commitConfig(
      { ...config, sessions: [...config.sessions, newSess] },
      `✅ नया सत्र ${cleanId} जोड़ा गया`
    );
  };

  const handleSwitchActiveSession = async (sessionId: string) => {
    const nextSessions = config.sessions.map((s) => ({
      ...s,
      isActive: s.id === sessionId,
    }));
    await commitConfig(
      { ...config, sessions: nextSessions, activeSessionId: sessionId },
      `✅ सक्रिय सत्र अब ${sessionId} है`
    );
  };

  const handleExecutePromotion = async () => {
    if (selectedPromoStudentIds.length === 0) {
      showToast('⚠️ कम से कम 1 छात्र चुनें');
      return;
    }
    const targetCls =
      promoActionType === 'Detain'
        ? promoFromClass
        : promoActionType === 'Passout'
        ? 'Passout'
        : promoToClass;
    const targetSec = promoActionType === 'Detain' ? promoFromSection : promoToSection;

    const nextOverrides = { ...config.studentOverrides };
    for (const sid of selectedPromoStudentIds) {
      const idKey = sid.trim().toLowerCase();
      nextOverrides[idKey] = {
        studentId: sid,
        classKey: targetCls,
        sectionName: targetSec,
        sessionId: promoTargetSession || config.activeSessionId,
        status: promoActionType === 'Promote' ? 'Promoted' : promoActionType === 'Detain' ? 'Detained' : 'Passout',
        updatedAt: new Date().toISOString(),
      };
    }

    const logEntry: PromotionLogEntry = {
      id: createPromotionLogId(),
      fromSession: config.activeSessionId,
      toSession: promoTargetSession || config.activeSessionId,
      fromClass: promoFromClass,
      fromSection: promoFromSection,
      toClass: targetCls,
      toSection: targetSec,
      studentCount: selectedPromoStudentIds.length,
      studentIds: selectedPromoStudentIds,
      actionType: promoActionType,
      performedBy: managerName || 'Manager',
      performedAt: new Date().toLocaleString('en-IN'),
    };

    await commitConfig(
      {
        ...config,
        studentOverrides: nextOverrides,
        promotionLogs: [logEntry, ...config.promotionLogs],
      },
      `🎓 ${selectedPromoStudentIds.length} छात्रों का ${promoActionType} सफलतापूर्वक पूरा हुआ!`
    );
    onPromoteStudentsApplied?.(nextOverrides);
    setSelectedPromoStudentIds([]);
  };

  const activeSessionObj = config.sessions.find((s) => s.id === config.activeSessionId);

  return (
    <div className="space-y-5 animate-fadeIn">
      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-[140] px-4 py-3 rounded-xl bg-[#0c2340] text-amber-300 font-bold text-xs sm:text-sm shadow-2xl border border-amber-400/50 flex items-center gap-2 animate-fadeIn">
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Top ERP Header Banner with Live Session Switcher & 2-Way Google Sheet Sync */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-12 h-12 rounded-2xl bg-[#0c2340] text-amber-300 flex items-center justify-center text-xl shrink-0 shadow-sm">
              <i className="fa-solid fa-calendar-week" aria-hidden="true"></i>
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-black text-slate-900">
                  Academics, Timetable &amp; Session ERP
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-black">
                  सक्रिय सत्र: {config.activeSessionId}
                </span>
                {saving && (
                  <span className="text-xs font-bold text-indigo-600 flex items-center gap-1">
                    <i className="fa-solid fa-circle-notch fa-spin"></i> सेव व सिंक हो रहा है...
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                शैक्षणिक सत्र, कक्षा सेक्शन, विषय-टीचर मैपिंग, पीरियड टाइमिंग, साप्ताहिक टाइमटेबल व छात्र प्रमोशन
              </p>
            </div>
          </div>

          {/* Session Switcher */}
          <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-2 rounded-xl border border-slate-200">
            <span className="text-[11px] font-bold text-slate-600 px-1.5">
              <i className="fa-solid fa-layer-group mr-1 text-indigo-600"></i>
              Session:
            </span>
            <select
              value={config.activeSessionId}
              onChange={(e) => handleSwitchActiveSession(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 cursor-pointer focus:border-indigo-600 focus:outline-none"
            >
              {config.sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.isActive ? '(Active)' : ''}
                </option>
              ))}
            </select>
            {activeSessionObj && (
              <span className="text-[11px] text-slate-500 font-medium px-1">
                {activeSessionObj.startDate} → {activeSessionObj.endDate}
              </span>
            )}
          </div>
        </div>

        {/* 2-Way Google Sheet Sync Status & Controls */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-3 border-t border-slate-100 bg-slate-50/70 -mx-1 px-3 py-2.5 rounded-xl">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="font-black text-slate-700 flex items-center gap-1.5 mr-1">
              <i className="fa-solid fa-cloud-arrow-up text-emerald-600"></i>
              2-Way Google Sheet Tabs:
            </span>
            {['Academics_Config', 'Class_Sections', 'Class_Timetable', 'Teacher_Substitutions', 'Teacher_Period_Proposals'].map(
              (tabName) => (
                <span
                  key={tabName}
                  className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700 font-bold"
                >
                  {tabName}
                </span>
              )
            )}
            {lastSheetSyncState === 'synced' && (
              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200 font-black">
                ✓ Sheet सिंक सक्रिय
              </span>
            )}
            {lastSheetSyncState === 'local_only' && (
              <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-200 font-black">
                ⚠️ नया Apps Script Deploy आवश्यक
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onRefreshFromSheet && (
              <button
                type="button"
                onClick={handleManualSheetRefresh}
                disabled={isSheetSyncing}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <i
                  className={`fa-solid ${isSheetSyncing ? 'fa-circle-notch fa-spin' : 'fa-arrows-rotate'}`}
                  aria-hidden="true"
                ></i>
                <span>{isSheetSyncing ? 'सिंक हो रहा...' : '🔄 Sheet से सिंक करें'}</span>
              </button>
            )}
            {onOpenSheetSetup && (
              <button
                type="button"
                onClick={onOpenSheetSetup}
                className="px-3 py-1.5 rounded-lg bg-[#0c2340] hover:bg-slate-800 text-amber-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <i className="fa-solid fa-code" aria-hidden="true"></i>
                <span>⚙️ Apps Script कोड</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Sub-Navigation Pills */}
      <div className="flex flex-wrap gap-2 bg-white p-2 rounded-2xl border border-slate-200 shadow-xs">
        {(
          [
            { id: 'master', label: '🏫 मास्टर टाइमटेबल (पूरा स्कूल)', icon: 'fa-border-all', badge: 0 },
            { id: 'timetable', label: 'कक्षा-वार टाइमटेबल (Class-wise)', icon: 'fa-table-cells', badge: 0 },
            {
              id: 'my_teaching',
              label: '👨‍🏫 मेरी क्लासेस / टीचिंग (Manager)',
              icon: 'fa-chalkboard-user',
              badge: activeManagerPendingAssignmentsCount,
            },
            {
              id: 'proposals',
              label: 'टीचर प्रस्ताव व वेरिफाई (Teacher Inbox)',
              icon: 'fa-inbox',
              badge: pendingProposalsCount,
            },
            { id: 'sections', label: 'सेक्शन व विषय (Sections & Subjects)', icon: 'fa-chalkboard', badge: 0 },
            { id: 'periods', label: 'पीरियड टाइमिंग (Period Sets)', icon: 'fa-clock', badge: 0 },
            { id: 'workload', label: 'टीचर लोड व बदली (Free Teacher)', icon: 'fa-user-clock', badge: 0 },
            { id: 'sessions', label: 'सत्र व प्रमोशन (Session & Rollover)', icon: 'fa-graduation-cap', badge: 0 },
          ] as Array<{ id: AcademicsSubTab; label: string; icon: string; badge: number }>
        ).map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3.5 py-2.5 rounded-xl text-xs sm:text-[13px] font-bold flex items-center gap-2 transition-all cursor-pointer ${
                active
                  ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                  : tab.badge > 0
                  ? 'bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300'
                  : tab.id === 'master'
                  ? 'bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200'
                  : tab.id === 'my_teaching'
                  ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-950 border border-emerald-200'
                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200'
              }`}
            >
              <i className={`fa-solid ${tab.icon}`} aria-hidden="true"></i>
              <span>{tab.label}</span>
              {tab.badge > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black tabular-nums">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ================================================================= */}
      {/* SUB-TAB 1M: MASTER SCHOOL TIMETABLE (ALL CLASSES + ALL PERIODS)   */}
      {/* ================================================================= */}
      {subTab === 'master' && (() => {
        const teachingSlots = masterPeriodSet.slots.filter((s) => !s.isBreak);
        const totalPossibleSlots = allClassSectionTargets.length * teachingSlots.length;
        let filledCount = 0;
        let combinedSlotCount = 0;
        let conflictSlotCount = 0;

        for (const target of allClassSectionTargets) {
          for (const slot of teachingSlots) {
            const cell = getTimetableCell(masterDay, slot.id, target.classKey, target.sectionName);
            if (cell) {
              filledCount++;
              const peers = getCombinedPeerTargets(config.timetable, cell);
              if (peers.length > 0) combinedSlotCount++;
              if (
                cell.teacherId &&
                findTeacherConflictsAtSlot(config.timetable, {
                  sessionId: config.activeSessionId,
                  day: masterDay,
                  periodId: slot.id,
                  teacherId: cell.teacherId,
                  ignoreClassKey: target.classKey,
                  ignoreSectionName: target.sectionName,
                  subjectId: cell.subjectId,
                  subjectName: cell.subjectName,
                  combinedWith: cell.combinedWith,
                }).length > 0
              ) {
                conflictSlotCount++;
              }
            }
          }
        }

        const highlightTeacherNorm = masterHighlightTeacherId.trim().toLowerCase();
        const freeTeachersByPeriod = new Map<string, SchoolUser[]>();
        for (const slot of teachingSlots) {
          const fb = findFreeAndBusyTeachersAtSlot(
            config.timetable,
            config.substitutions,
            config.activeSessionId,
            masterDay,
            slot.id,
            getTodayDateString(),
            teachers
          );
          freeTeachersByPeriod.set(slot.id, fb.freeTeachers);
        }

        return (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
            {/* Master Header + Summary */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-sm sm:text-base font-black text-slate-900 flex items-center gap-2">
                  <span>🏫 पूरे स्कूल का मास्टर टाइमटेबल (Master School Timetable)</span>
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  सभी कक्षाएं ({allClassSectionTargets.length}) और सभी पीरियड ({teachingSlots.length}) एक ही स्क्रीन पर — किसी भी बॉक्स पर क्लिक करके सीधे एडिट भी कर सकते हैं।
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-black tabular-nums">
                  ✅ {filledCount} / {totalPossibleSlots} पीरियड सेट
                </span>
                {combinedSlotCount > 0 && (
                  <span className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 text-[11px] font-black tabular-nums">
                    🔗 {combinedSlotCount} Combined
                  </span>
                )}
                {conflictSlotCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowConflictResolver((v) => !v)}
                    className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 border border-rose-300 text-rose-900 text-[11px] font-black cursor-pointer tabular-nums"
                  >
                    ⚠️ {conflictSlotCount} आज टकराव
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowConflictResolver((v) => !v)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer no-print transition-colors ${
                    allWeekConflicts.length > 0
                      ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs'
                      : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300'
                  }`}
                >
                  🔧 {allWeekConflicts.length > 0 ? `1-क्लिक टकराव समाधान (${allWeekConflicts.length})` : 'टकराव जांचें (0)'}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer no-print"
                >
                  <i className="fa-solid fa-print mr-1.5"></i>प्रिंट चार्ट
                </button>
              </div>
            </div>

            {/* 1-CLICK SMART CONFLICT RESOLVER PANEL */}
            {showConflictResolver && (
              <div className="p-4 rounded-2xl border border-rose-200 bg-rose-50/50 space-y-3 no-print">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs sm:text-sm font-black text-slate-900">
                      🔧 1-क्लिक टकराव समाधान (Smart Conflict Resolver · Mon–Sat)
                    </h4>
                    <p className="text-[11px] text-slate-600">
                      जहाँ एक ही शिक्षक एक साथ 2 अलग कक्षाओं में बुक हैं, वहाँ नीचे से खाली शिक्षक को दें या खाली पीरियड में 1 क्लिक में शिफ्ट करें।
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowConflictResolver(false)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    बंद करें ✕
                  </button>
                </div>

                {allWeekConflicts.length === 0 ? (
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-300 text-xs font-black text-emerald-900 text-center">
                    ✅ बहुत बढ़िया! पूरे सप्ताह (सोमवार से शनिवार) में कोई भी टीचर टकराव नहीं है।
                  </div>
                ) : (
                  <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                    {allWeekConflicts
                      .slice()
                      .sort((a, b) => (a.day === masterDay ? -1 : b.day === masterDay ? 1 : 0))
                      .map((cg) => (
                        <div
                          key={cg.id}
                          className="bg-white rounded-xl border border-rose-300 p-3 space-y-2.5 shadow-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                            <div className="text-xs font-black text-rose-900">
                              📅 {WEEKDAY_LABELS_HI[cg.day]} · {cg.slot.label} ({formatTime12Hr(cg.slot.startTime)}) —{' '}
                              <span className="text-slate-900">{cg.teacherName}</span> एक साथ{' '}
                              {cg.entries.length} कक्षाओं में हैं
                            </div>
                            <span className="text-[11px] font-bold text-emerald-800">
                              {cg.freeTeachers.length} खाली शिक्षक उपलब्ध
                            </span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {cg.entries.map(({ entry, freeShiftSlots }) => (
                              <div
                                key={entry.id}
                                className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="font-black text-slate-900">
                                    {getClassName(entry.classKey)}-{entry.sectionName} ·{' '}
                                    <span className="text-indigo-800">{entry.subjectName}</span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openTimetableCellEditor(
                                          cg.day,
                                          cg.slot,
                                          entry.classKey,
                                          entry.sectionName
                                        )
                                      }
                                      className="px-2 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-bold text-slate-700 cursor-pointer"
                                    >
                                      ✏️ एडिट
                                    </button>
                                    <button
                                      type="button"
                                      disabled={saving}
                                      onClick={() => handleQuickDeleteConflictEntry(entry)}
                                      className="px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-[10px] font-bold text-rose-700 cursor-pointer"
                                    >
                                      🗑️ हटाएं
                                    </button>
                                  </div>
                                </div>

                                {cg.freeTeachers.length > 0 && (
                                  <div className="space-y-1">
                                    <div className="text-[10px] font-bold text-slate-600">
                                      1-क्लिक में खाली शिक्षक को दें:
                                    </div>
                                    <div className="flex flex-wrap gap-1">
                                      {cg.freeTeachers.slice(0, 5).map((ft) => (
                                        <button
                                          key={ft.User_ID || ft.Name}
                                          type="button"
                                          disabled={saving}
                                          onClick={() => handleQuickSwapConflictTeacher(entry, ft)}
                                          className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[10px] font-black cursor-pointer"
                                        >
                                          → {ft.Name.split(' ')[0]}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {freeShiftSlots.length > 0 && (
                                  <div className="space-y-1">
                                    <div className="text-[10px] font-bold text-slate-600">
                                      या {cg.teacherName.split(' ')[0]} के खाली पीरियड में शिफ्ट करें:
                                    </div>
                                    <div className="flex flex-wrap gap-1">
                                      {freeShiftSlots.slice(0, 4).map((fs) => (
                                        <button
                                          key={fs.id}
                                          type="button"
                                          disabled={saving}
                                          onClick={() => handleQuickMoveConflictSlot(entry, fs)}
                                          className="px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-[10px] font-black cursor-pointer"
                                        >
                                          ⏰ {fs.label}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            {/* Day Tabs + View Mode + Teacher Highlight */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              {/* Day Selector */}
              <div className="flex flex-wrap items-center gap-1.5">
                {WEEKDAYS.map((wd) => {
                  const isActive = masterDay === wd;
                  const isToday = getTodayWeekdayKey() === wd;
                  return (
                    <button
                      key={wd}
                      type="button"
                      onClick={() => setMasterDay(wd)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black border cursor-pointer transition-all ${
                        isActive
                          ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {WEEKDAY_LABELS_HI[wd]}
                      {isToday && (
                        <span className={`ml-1 text-[9px] px-1 rounded ${isActive ? 'bg-amber-400 text-slate-950' : 'bg-emerald-100 text-emerald-800'}`}>
                          आज
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Matrix Axis Toggle + Highlight Filter */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
                  <button
                    type="button"
                    onClick={() => setMasterAxis('class_by_period')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer transition-colors ${
                      masterAxis === 'class_by_period'
                        ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    🏫 कक्षा × पीरियड
                  </button>
                  <button
                    type="button"
                    onClick={() => setMasterAxis('teacher_by_period')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer transition-colors ${
                      masterAxis === 'teacher_by_period'
                        ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    👩‍🏫 शिक्षक × पीरियड
                  </button>
                </div>

                {config.periodSets.length > 1 && (
                  <select
                    value={masterPeriodSet.id}
                    onChange={(e) => setMasterPeriodSetId(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800"
                  >
                    {config.periodSets.map((ps) => (
                      <option key={ps.id} value={ps.id}>
                        {ps.name}
                      </option>
                    ))}
                  </select>
                )}

                {masterAxis === 'class_by_period' && (
                  <select
                    value={masterHighlightTeacherId}
                    onChange={(e) => setMasterHighlightTeacherId(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50/70 text-xs font-bold text-indigo-950"
                  >
                    <option value="">🔍 शिक्षक हाइलाइट (सभी)</option>
                    {teachers.map((t) => (
                      <option key={t.User_ID} value={t.User_ID}>
                        {t.Name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {/* AXIS 1: CLASS x PERIOD MASTER GRID */}
            {masterAxis === 'class_by_period' && (
              <div className="overflow-x-auto rounded-xl border border-slate-300 shadow-xs">
                <table className="w-full min-w-[980px] border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#0c2340] text-white">
                      <th className="p-2.5 text-left font-black border-r border-white/15 sticky left-0 z-20 bg-[#0c2340] min-w-[120px]">
                        कक्षा / सेक्शन
                      </th>
                      {masterPeriodSet.slots.map((slot) => (
                        <th
                          key={slot.id}
                          className={`p-2 text-center font-bold border-r border-white/15 last:border-r-0 ${
                            slot.isBreak ? 'bg-amber-900/60 text-amber-200 w-24' : 'min-w-[125px]'
                          }`}
                        >
                          <div className="font-black">{slot.label}</div>
                          <div className="text-[10px] font-medium text-amber-300 whitespace-nowrap">
                            {formatTime12Hr(slot.startTime)}–{formatTime12Hr(slot.endTime)}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {allClassSectionTargets.map((target, rIdx) => (
                      <tr
                        key={target.id}
                        className={`border-b border-slate-200 ${rIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}`}
                      >
                        <td className="p-2 font-black text-slate-900 bg-slate-100 border-r border-slate-300 sticky left-0 z-10 whitespace-nowrap">
                          <div>{target.label}</div>
                          <div className="text-[10px] font-semibold text-slate-500">
                            {target.classKey} · Sec {target.sectionName}
                          </div>
                        </td>
                        {masterPeriodSet.slots.map((slot) => {
                          if (slot.isBreak) {
                            return (
                              <td
                                key={slot.id}
                                className="p-1.5 text-center bg-amber-50/70 border-r border-amber-200 text-[10px] font-bold text-amber-900"
                              >
                                Break
                              </td>
                            );
                          }
                          const cell = getTimetableCell(masterDay, slot.id, target.classKey, target.sectionName);
                          const peers = getCombinedPeerTargets(config.timetable, cell);
                          const hasConflict =
                            cell &&
                            cell.teacherId &&
                            findTeacherConflictsAtSlot(config.timetable, {
                              sessionId: config.activeSessionId,
                              day: masterDay,
                              periodId: slot.id,
                              teacherId: cell.teacherId,
                              ignoreClassKey: target.classKey,
                              ignoreSectionName: target.sectionName,
                              subjectId: cell.subjectId,
                              subjectName: cell.subjectName,
                              combinedWith: cell.combinedWith,
                            }).length > 0;
                          const matchesHighlight =
                            Boolean(highlightTeacherNorm) &&
                            cell &&
                            (String(cell.teacherId || '').trim().toLowerCase() === highlightTeacherNorm ||
                              String(cell.teacherName || '').trim().toLowerCase() === highlightTeacherNorm);
                          const dimmedByHighlight = Boolean(highlightTeacherNorm) && !matchesHighlight;

                          return (
                            <td
                              key={slot.id}
                              className="p-1 border-r border-slate-200 last:border-r-0 align-top"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  openTimetableCellEditor(masterDay, slot, target.classKey, target.sectionName)
                                }
                                title={`${target.label} · ${slot.label} — क्लिक करके एडिट करें`}
                                className={`w-full min-h-[58px] p-1.5 rounded-lg border text-left transition-all cursor-pointer flex flex-col justify-between ${
                                  hasConflict
                                    ? 'bg-rose-50 border-rose-400 hover:bg-rose-100'
                                    : matchesHighlight
                                    ? 'bg-amber-100 border-amber-500 ring-2 ring-amber-400 shadow-xs'
                                    : peers.length > 0
                                    ? 'bg-emerald-50/80 border-emerald-300 hover:bg-emerald-100'
                                    : cell
                                    ? 'bg-indigo-50/70 border-indigo-200 hover:bg-indigo-100'
                                    : 'bg-white border-dashed border-slate-200 hover:border-indigo-300 text-slate-400'
                                } ${dimmedByHighlight ? 'opacity-35' : ''}`}
                              >
                                {cell ? (
                                  <>
                                    <div className="font-black text-[11px] text-slate-900 leading-tight flex items-center justify-between gap-1">
                                      <span className="truncate">{cell.subjectName}</span>
                                      {hasConflict && (
                                        <i
                                          className="fa-solid fa-triangle-exclamation text-rose-600 shrink-0"
                                          title="Double Booking Conflict!"
                                        ></i>
                                      )}
                                    </div>
                                    <div className="text-[10px] font-bold text-indigo-800 truncate mt-0.5">
                                      {cell.teacherName}
                                    </div>
                                    {peers.length > 0 && (
                                      <div className="text-[9px] font-black text-emerald-900 bg-emerald-100 border border-emerald-300 rounded px-1 mt-0.5 truncate">
                                        🔗 +{peers.map((p) => getClassName(p.classKey)).join(', ')}
                                      </div>
                                    )}
                                  </>
                                ) : (
                                  <div className="flex-1 flex items-center justify-center text-[10px] font-semibold">
                                    + सेट
                                  </div>
                                )}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}

                    {/* Bottom Summary Row: Free Teachers in Each Period */}
                    <tr className="bg-emerald-50 border-t-2 border-emerald-300">
                      <td className="p-2 font-black text-emerald-950 sticky left-0 z-10 bg-emerald-100 border-r border-emerald-300">
                        <div>🆓 खाली शिक्षक</div>
                        <div className="text-[10px] font-semibold text-emerald-800">(Free Teachers)</div>
                      </td>
                      {masterPeriodSet.slots.map((slot) => {
                        if (slot.isBreak) {
                          return (
                            <td key={slot.id} className="p-1.5 text-center bg-amber-50 border-r border-amber-200 text-[10px] font-bold text-amber-800">
                              सभी फ्री
                            </td>
                          );
                        }
                        const freeList = freeTeachersByPeriod.get(slot.id) || [];
                        return (
                          <td
                            key={slot.id}
                            className="p-1.5 border-r border-emerald-200 last:border-r-0 align-top"
                          >
                            <div className="text-[10px] font-black text-emerald-900 mb-0.5">
                              {freeList.length} Free:
                            </div>
                            <div className="text-[10px] text-emerald-800 leading-snug">
                              {freeList.length > 0
                                ? freeList.map((t) => t.Name.split(' ')[0]).join(', ')
                                : 'कोई नहीं'}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            {/* AXIS 2: TEACHER x PERIOD MASTER GRID */}
            {masterAxis === 'teacher_by_period' && (
              <div className="overflow-x-auto rounded-xl border border-slate-300 shadow-xs">
                <table className="w-full min-w-[980px] border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#0c2340] text-white">
                      <th className="p-2.5 text-left font-black border-r border-white/15 sticky left-0 z-20 bg-[#0c2340] min-w-[150px]">
                        शिक्षक (Teacher)
                      </th>
                      {masterPeriodSet.slots.map((slot) => (
                        <th
                          key={slot.id}
                          className={`p-2 text-center font-bold border-r border-white/15 last:border-r-0 ${
                            slot.isBreak ? 'bg-amber-900/60 text-amber-200 w-24' : 'min-w-[130px]'
                          }`}
                        >
                          <div className="font-black">{slot.label}</div>
                          <div className="text-[10px] font-medium text-amber-300 whitespace-nowrap">
                            {formatTime12Hr(slot.startTime)}–{formatTime12Hr(slot.endTime)}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {teachers.map((teacher, tIdx) => {
                      const tUid = String(teacher.User_ID || '').trim().toLowerCase();
                      const tUname = String(teacher.Username || '').trim().toLowerCase();
                      const tName = String(teacher.Name || '').trim().toLowerCase();
                      const isMatchTeacher = (e: TimetableEntry) => {
                        const eId = String(e.teacherId || '').trim().toLowerCase();
                        const eNm = String(e.teacherName || '').trim().toLowerCase();
                        return (tUid && eId === tUid) || (tUname && eId === tUname) || (tName && eNm === tName);
                      };

                      const teacherDayEntries = config.timetable.filter(
                        (e) =>
                          e.sessionId === config.activeSessionId &&
                          e.day === masterDay &&
                          isMatchTeacher(e)
                      );

                      return (
                        <tr
                          key={teacher.User_ID || teacher.Name}
                          className={`border-b border-slate-200 ${tIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}`}
                        >
                          <td className="p-2 font-black text-slate-900 bg-slate-100 border-r border-slate-300 sticky left-0 z-10 whitespace-nowrap">
                            <div>{teacher.Name}</div>
                            <div className="text-[10px] font-semibold text-indigo-700">
                              आज {teacherDayEntries.length} कक्षा एंट्री
                            </div>
                          </td>
                          {masterPeriodSet.slots.map((slot) => {
                            if (slot.isBreak) {
                              return (
                                <td
                                  key={slot.id}
                                  className="p-1.5 text-center bg-amber-50/70 border-r border-amber-200 text-[10px] font-bold text-amber-900"
                                >
                                  Break
                                </td>
                              );
                            }
                            const slotCells = teacherDayEntries.filter((e) => e.periodId === slot.id);
                            const distinctSubs = new Set(slotCells.map((c) => c.subjectName.trim().toLowerCase()));
                            const isConflict = slotCells.length > 1 && distinctSubs.size > 1;
                            const firstCell = slotCells[0];

                            return (
                              <td
                                key={slot.id}
                                className="p-1 border-r border-slate-200 last:border-r-0 align-top"
                              >
                                {firstCell ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openTimetableCellEditor(
                                        masterDay,
                                        slot,
                                        firstCell.classKey,
                                        firstCell.sectionName
                                      )
                                    }
                                    className={`w-full min-h-[54px] p-1.5 rounded-lg border text-left cursor-pointer transition-all ${
                                      isConflict
                                        ? 'bg-rose-50 border-rose-400'
                                        : slotCells.length > 1
                                        ? 'bg-emerald-50 border-emerald-300'
                                        : 'bg-indigo-50/80 border-indigo-200 hover:bg-indigo-100'
                                    }`}
                                  >
                                    <div className="font-black text-[11px] text-slate-900 leading-tight">
                                      {slotCells.map((c) => getClassName(c.classKey)).join(' + ')}
                                    </div>
                                    <div className="text-[10px] font-bold text-indigo-800 truncate mt-0.5">
                                      {Array.from(new Set(slotCells.map((c) => c.subjectName))).join(' / ')}
                                    </div>
                                    {isConflict && (
                                      <div className="text-[9px] font-black text-rose-700 mt-0.5">
                                        ⚠️ 2 अलग विषय!
                                      </div>
                                    )}
                                  </button>
                                ) : (
                                  <div className="w-full min-h-[54px] p-1.5 rounded-lg bg-emerald-50/40 border border-dashed border-emerald-200 flex items-center justify-center text-[10px] font-bold text-emerald-700">
                                    Free (खाली)
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}

      {/* ================================================================= */}
      {/* SUB-TAB 1T: TEACHING MANAGERS (MY CLASSES, SUBJECTS & PERIODS)    */}
      {/* ================================================================= */}
      {subTab === 'my_teaching' && activeTeachingManager && (
        <div className="space-y-4">
          {/* Teaching Manager Switcher Card (Supports Both / Multiple Managers) */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm sm:text-base font-black text-slate-900">
                👨‍🏫 मैनेजर टीचिंग शेड्यूल (Manager Classes &amp; Period Setup)
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                स्कूल के दोनों मैनेजर यहाँ से अपनी कक्षाएं, पीरियड व विषय (EVS, SST या कोई भी कस्टम विषय जैसे English Grammar) सीधे मास्टर टाइमटेबल में जोड़ सकते हैं।
              </p>
            </div>

            {teachingManagers.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 bg-slate-50 p-1.5 rounded-xl border border-slate-200 shrink-0">
                <span className="text-[11px] font-bold text-slate-600 px-1.5">मैनेजर चुनें:</span>
                {teachingManagers.map((mgr) => {
                  const mgrKey = String(mgr.User_ID || mgr.Username || mgr.Name || '').trim();
                  const isActive =
                    String(activeTeachingManager.User_ID || activeTeachingManager.Name || '')
                      .trim()
                      .toLowerCase() ===
                    String(mgr.User_ID || mgr.Name || '')
                      .trim()
                      .toLowerCase();
                  return (
                    <button
                      key={mgrKey || mgr.Name}
                      type="button"
                      onClick={() => setSelectedTeachingMgrKey(mgrKey)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer transition-all ${
                        isActive
                          ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                          : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
                      }`}
                    >
                      👔 {mgr.Name}
                    </button>
                  );
                })}
                {(() => {
                  const otherPartner = teachingManagers.find(
                    (m) =>
                      String(m.User_ID || m.Name || '')
                        .trim()
                        .toLowerCase() !==
                      String(activeTeachingManager.User_ID || activeTeachingManager.Name || '')
                        .trim()
                        .toLowerCase()
                  );
                  if (!otherPartner) return null;
                  const waMsg = buildTeacherTaskWhatsappMessage({
                    teacherName: otherPartner.Name,
                    taskTitle: 'अपनी कक्षाएं, विषय व पीरियड टाइमटेबल में सेट/अपडेट करें',
                    dueLabel: 'आज ही',
                    instructions:
                      'कृपया Manager Portal -> Academics -> मेरी क्लासेस / टीचिंग में जाकर अपने पीरियड सेव कर दें ताकि मास्टर टाइमटेबल पूरा हो सके।',
                    senderName: managerName || 'Manager',
                  });
                  return (
                    <a
                      href={buildWhatsappUrl(otherPartner.Mobile_number, waMsg)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() =>
                        logWhatsappAlertBackup({
                          alertType: 'WhatsApp Alert',
                          recipientType: 'Staff',
                          recipientId: otherPartner.User_ID || otherPartner.Name,
                          recipientName: otherPartner.Name,
                          classOrRole: 'Partner Manager',
                          mobile: otherPartner.Mobile_number || '',
                          summary: `Partner Manager Timetable Reminder: ${otherPartner.Name}`,
                          sentBy: managerName || 'Manager',
                        }).catch(() => {})
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1 whitespace-nowrap"
                      title={`${otherPartner.Name} को WhatsApp पर याद दिलाएं`}
                    >
                      <i className="fa-brands fa-whatsapp"></i>
                      <span>{otherPartner.Name.split(' ')[0]} को याद दिलाएं</span>
                    </a>
                  );
                })()}
              </div>
            )}
          </div>

          <TeacherAssignmentsPanel
            config={config}
            teacherUser={activeTeachingManager}
            mode="home_banner"
            onOpenTargetModule={(_tab, openPeriodSubmission) => {
              if (openPeriodSubmission) {
                setSubTab('my_teaching');
              }
            }}
            onConfigUpdated={(nextCfg) => {
              if (onLocalConfigUpdated) {
                onLocalConfigUpdated(nextCfg);
              }
            }}
            currentLang="hi"
          />

          <TeacherTimetableView
            config={config}
            teacherUser={activeTeachingManager}
            allUsers={users}
            classMap={classMap}
            getClassName={getClassName}
            currentLang="hi"
            isTeachingManager={true}
            initialViewMode="submit_periods"
            onConfigUpdated={(nextCfg) => {
              if (onLocalConfigUpdated) {
                onLocalConfigUpdated(nextCfg);
              }
            }}
          />
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 1: WEEKLY CLASS TIMETABLE BUILDER                         */}
      {/* ================================================================= */}
      {subTab === 'timetable' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
          {pendingProposalsCount > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-xs text-amber-950">
                <span className="font-black">
                  📥 {pendingProposalsCount} टीचर पीरियड प्रस्ताव वेरिफिकेशन के लिए आए हैं!
                </span>{' '}
                इन्हें वेरिफाई करते ही टाइमटेबल व Google Sheet अपने-आप भर जाएगा।
              </div>
              <button
                type="button"
                onClick={() => setSubTab('proposals')}
                className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black cursor-pointer whitespace-nowrap shrink-0"
              >
                प्रस्ताव देखें व Verify करें →
              </button>
            </div>
          )}
          {/* Controls Row */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="flex flex-wrap items-center gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">कक्षा चुनें (Class)</label>
                <select
                  value={ttClassKey}
                  onChange={(e) => setTtClassKey(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-bold text-slate-900 cursor-pointer"
                >
                  {allClassKeys.map((ck) => (
                    <option key={ck} value={ck}>
                      {getClassName(ck)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">सेक्शन (Section)</label>
                <select
                  value={effectiveTtSection}
                  onChange={(e) => setTtSection(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-bold text-slate-900 cursor-pointer"
                >
                  {availableSectionsForTt.map((sec) => (
                    <option key={sec.id} value={sec.sectionName}>
                      Section {sec.sectionName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="pt-4 sm:pt-5 flex flex-wrap items-center gap-2">
                <span className="px-3 py-1.5 rounded-xl bg-blue-50 text-blue-900 border border-blue-200 text-xs font-bold inline-flex items-center gap-1.5">
                  <i className="fa-solid fa-clock text-blue-700"></i>
                  {activePeriodSet.name}
                </span>
                <button
                  type="button"
                  onClick={() => setSubTab('master')}
                  className="px-3 py-1.5 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black cursor-pointer shadow-xs"
                >
                  🏫 पूरा स्कूल एक साथ देखें (Master View) →
                </button>
                {allWeekConflicts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowConflictResolver(true);
                      setSubTab('master');
                    }}
                    className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer shadow-xs"
                  >
                    🔧 टकराव ठीक करें ({allWeekConflicts.length}) →
                  </button>
                )}
              </div>
            </div>

            {/* Copy Day Tool + Print */}
            <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
              <span className="text-[11px] font-bold text-slate-700">Copy Day:</span>
              <select
                value={copySourceDay}
                onChange={(e) => setCopySourceDay(e.target.value as WeekdayKey)}
                className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800"
              >
                {WEEKDAYS.map((d) => (
                  <option key={d} value={d}>
                    {WEEKDAY_LABELS_HI[d]}
                  </option>
                ))}
              </select>
              <span className="text-slate-400 text-xs">→</span>
              <select
                value={copyTargetMode}
                onChange={(e) => setCopyTargetMode(e.target.value as 'all' | WeekdayKey)}
                className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800"
              >
                <option value="all">सभी अन्य दिन (All Days)</option>
                {WEEKDAYS.map((d) => (
                  <option key={d} value={d}>
                    {WEEKDAY_LABELS_HI[d]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleCopyDayTimetable}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
              >
                <i className="fa-solid fa-copy mr-1"></i> कॉपी करें
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer no-print"
              >
                <i className="fa-solid fa-print mr-1"></i> प्रिंट
              </button>
            </div>
          </div>

          <div className="text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
            <span>
              <i className="fa-solid fa-circle-info text-indigo-600 mr-1"></i>
              किसी भी पीरियड बॉक्स पर क्लिक करके विषय, शिक्षक और कमरा नंबर सेट करें (एक ही समय पर डबल टीचर बुकिंग होने पर चेतावनी अपने आप दिखेगी)।
            </span>
          </div>

          {/* Interactive Weekly Grid */}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[780px] border-collapse text-xs">
              <thead>
                <tr className="bg-[#0c2340] text-white">
                  <th className="p-2.5 text-left font-bold border-r border-white/15 w-32">
                    पीरियड / समय
                  </th>
                  {WEEKDAYS.map((day) => (
                    <th key={day} className="p-2.5 text-center font-bold border-r border-white/15 last:border-r-0">
                      <div>{WEEKDAY_LABELS_HI[day]}</div>
                      <div className="text-[10px] font-medium text-amber-300">{day}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activePeriodSet.slots.map((slot) => {
                  if (slot.isBreak) {
                    return (
                      <tr key={slot.id} className="bg-amber-50/90 border-t border-b border-amber-200">
                        <td className="p-2 font-black text-amber-900 border-r border-amber-200">
                          <div>{slot.label}</div>
                          <div className="text-[10px] font-semibold">
                            {formatTime12Hr(slot.startTime)} – {formatTime12Hr(slot.endTime)}
                          </div>
                        </td>
                        <td colSpan={6} className="p-2 text-center font-black text-amber-900 tracking-wide">
                          <i className="fa-solid fa-utensils mr-1.5"></i>
                          मध्याह्न अवकाश (LUNCH / RECESS BREAK)
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={slot.id} className="border-b border-slate-200 hover:bg-slate-50/60">
                      <td className="p-2.5 bg-slate-50 border-r border-slate-200 align-top">
                        <div className="font-black text-slate-900">{slot.label}</div>
                        <div className="text-[10px] font-semibold text-slate-500 mt-0.5 whitespace-nowrap">
                          {formatTime12Hr(slot.startTime)} – {formatTime12Hr(slot.endTime)}
                        </div>
                      </td>
                      {WEEKDAYS.map((day) => {
                        const cell = getTimetableCell(day, slot.id);
                        const combinedPeers = getCombinedPeerTargets(config.timetable, cell);
                        const hasConflict =
                          cell &&
                          cell.teacherId &&
                          findTeacherConflictsAtSlot(config.timetable, {
                            sessionId: config.activeSessionId,
                            day,
                            periodId: slot.id,
                            teacherId: cell.teacherId,
                            ignoreClassKey: ttClassKey,
                            ignoreSectionName: effectiveTtSection,
                            subjectId: cell.subjectId,
                            subjectName: cell.subjectName,
                            combinedWith: cell.combinedWith,
                          }).length > 0;
                        return (
                          <td
                            key={day}
                            className="p-1.5 border-r border-slate-200 last:border-r-0 align-top"
                          >
                            <button
                              type="button"
                              onClick={() => openTimetableCellEditor(day, slot)}
                              className={`w-full min-h-[66px] p-2 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                                hasConflict
                                  ? 'bg-rose-50 border-rose-400 hover:bg-rose-100'
                                  : combinedPeers.length > 0
                                  ? 'bg-emerald-50/80 hover:bg-emerald-100/80 border-emerald-300'
                                  : cell
                                  ? 'bg-indigo-50/70 hover:bg-indigo-100/80 border-indigo-200'
                                  : 'bg-white hover:bg-slate-50 border-dashed border-slate-300 text-slate-400'
                              }`}
                            >
                              {cell ? (
                                <>
                                  <div className="font-extrabold text-slate-900 text-xs leading-tight flex items-center justify-between gap-1">
                                    <span className="truncate">{cell.subjectName}</span>
                                    {hasConflict && (
                                      <i
                                        className="fa-solid fa-triangle-exclamation text-rose-600 shrink-0"
                                        title="Teacher double-booked!"
                                      ></i>
                                    )}
                                  </div>
                                  <div className="text-[11px] font-semibold text-indigo-800 truncate mt-1">
                                    <i className="fa-solid fa-user-tie mr-1 text-[10px]"></i>
                                    {cell.teacherName}
                                  </div>
                                  {combinedPeers.length > 0 && (
                                    <div
                                      className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-[9px] font-black text-emerald-900 truncate max-w-full"
                                      title={`Combined with: ${combinedPeers
                                        .map((p) => getClassName(p.classKey))
                                        .join(', ')}`}
                                    >
                                      <span>🔗 +{combinedPeers.map((p) => getClassName(p.classKey)).join(', ')}</span>
                                    </div>
                                  )}
                                  {cell.roomNumber && (
                                    <div className="text-[10px] text-slate-500 truncate mt-0.5">
                                      {cell.roomNumber}
                                    </div>
                                  )}
                                </>
                              ) : (
                                <div className="flex-1 flex items-center justify-center text-[11px] font-semibold">
                                  + जोड़ें
                                </div>
                              )}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 1B: TEACHER PERIOD PROPOSALS VERIFICATION INBOX           */}
      {/* ================================================================= */}
      {subTab === 'proposals' && (() => {
        const filteredProposals = sessionProposals.filter((p) => {
          if (proposalFilter === 'pending') return p.status === 'pending';
          if (proposalFilter === 'approved') return p.status === 'approved';
          if (proposalFilter === 'rejected') return p.status === 'rejected';
          if (proposalFilter === 'conflicts') {
            return p.status !== 'rejected' && (proposalConflictsMap.get(p.id)?.length || 0) > 0;
          }
          return true;
        });

        const groupedByTeacher = new Map<string, { teacherId: string; teacherName: string; items: TeacherPeriodProposal[] }>();
        filteredProposals.forEach((p) => {
          const k = (p.teacherId || p.teacherName).toLowerCase();
          if (!groupedByTeacher.has(k)) {
            groupedByTeacher.set(k, {
              teacherId: p.teacherId,
              teacherName: p.teacherName || 'Teacher',
              items: [],
            });
          }
          groupedByTeacher.get(k)!.items.push(p);
        });

        const teacherGroups = Array.from(groupedByTeacher.values()).sort((a, b) => {
          const aPend = a.items.filter((x) => x.status === 'pending').length;
          const bPend = b.items.filter((x) => x.status === 'pending').length;
          if (bPend !== aPend) return bPend - aPend;
          return a.teacherName.localeCompare(b.teacherName);
        });

        const cleanPendingIds = sessionProposals
          .filter((p) => p.status === 'pending' && (proposalConflictsMap.get(p.id)?.length || 0) === 0)
          .map((p) => p.id);

        const staffWithoutPeriods = teachers.filter((t) => {
          const tUid = String(t.User_ID || '').trim().toLowerCase();
          const tUname = String(t.Username || '').trim().toLowerCase();
          const tName = String(t.Name || '').trim().toLowerCase();
          const hasProposal = sessionProposals.some((p) => {
            const pId = String(p.teacherId || '').trim().toLowerCase();
            const pName = String(p.teacherName || '').trim().toLowerCase();
            return (tUid && pId === tUid) || (tUname && pId === tUname) || (tName && pName === tName);
          });
          if (hasProposal) return false;
          const hasTimetable = config.timetable.some((e) => {
            if (e.sessionId !== config.activeSessionId) return false;
            const eId = String(e.teacherId || '').trim().toLowerCase();
            const eName = String(e.teacherName || '').trim().toLowerCase();
            return (tUid && eId === tUid) || (tUname && eId === tUname) || (tName && eName === tName);
          });
          return !hasTimetable;
        });

        const missingStaffGroupWaMsg = buildStaffGroupPendingWhatsappMessage({
          taskTitle: 'अपने सभी पीरियड, कक्षाएं और विषय चुनकर भेजें (Timetable Submission)',
          dueLabel: 'आज शाम तक',
          pendingTeacherNames: staffWithoutPeriods.map((u) => u.Name),
          senderName: managerName || 'Manager',
        });

        return (
          <div className="space-y-4">
            {/* Top Summary & Master Actions */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm sm:text-base font-black text-slate-900">
                    📥 टीचर पीरियड प्रस्ताव वेरिफिकेशन (Teacher Submissions → Timetable)
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    शिक्षकों द्वारा भेजे गए पीरियड, कक्षा और विषय यहाँ जांचें। टकराव न होने पर 1-क्लिक में Verify करें — टाइमटेबल व Google Sheet अपने-आप अपडेट हो जाएगी!
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onRefreshFromSheet && (
                    <button
                      type="button"
                      onClick={handleManualSheetRefresh}
                      disabled={isSheetSyncing}
                      className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-black cursor-pointer flex items-center gap-1.5 shadow-sm"
                    >
                      <i
                        className={`fa-solid ${isSheetSyncing ? 'fa-circle-notch fa-spin' : 'fa-arrows-rotate'}`}
                        aria-hidden="true"
                      ></i>
                      <span>{isSheetSyncing ? 'रिफ्रेश हो रहा...' : '🔄 लाइव रिफ्रेश'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      handleVerifyProposalsBatch(
                        cleanPendingIds,
                        `✅ ${cleanPendingIds.length} बिना-टकराव वाले प्रस्ताव Verify होकर Timetable व Sheet में सेव हो गए!`
                      )
                    }
                    disabled={cleanPendingIds.length === 0 || saving}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black cursor-pointer shadow-sm"
                  >
                    ⚡ सभी सुरक्षित ({cleanPendingIds.length}) Verify &amp; Timetable Save करें
                  </button>
                  {staffWithoutPeriods.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowMissingStaffWa((v) => !v)}
                      className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-xs font-black cursor-pointer flex items-center gap-1.5"
                    >
                      <i className="fa-brands fa-whatsapp text-emerald-600 text-sm"></i>
                      <span>बाकी स्टाफ को याद दिलाएं ({staffWithoutPeriods.length})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSubTab('timetable')}
                    className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-bold cursor-pointer"
                  >
                    📅 टाइमटेबल ग्रिड देखें →
                  </button>
                </div>
              </div>

              {/* Staff Who Still Haven't Submitted Periods + WhatsApp Reminder */}
              {showMissingStaffWa && staffWithoutPeriods.length > 0 && (
                <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-300 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="text-xs font-black text-emerald-950">
                      📲 इन {staffWithoutPeriods.length} शिक्षकों ने अभी तक अपने पीरियड नहीं भेजे हैं:
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <a
                        href={buildWhatsappUrl('', missingStaffGroupWaMsg)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() =>
                          logWhatsappAlertBackup({
                            alertType: 'WhatsApp Alert',
                            recipientType: 'Staff',
                            recipientId: 'STAFF_GROUP',
                            recipientName: 'School Staff Group',
                            classOrRole: 'Teachers',
                            summary: `Staff Group Timetable Reminder (${staffWithoutPeriods.length} pending)`,
                            sentBy: managerName || 'Manager',
                          }).catch(() => {})
                        }
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5"
                      >
                        <i className="fa-brands fa-whatsapp"></i>
                        <span>ग्रुप में पूरी लिस्ट भेजें</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => handleCopyWaText(missingStaffGroupWaMsg)}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-emerald-300 text-emerald-900 text-xs font-bold cursor-pointer"
                      >
                        📋 लिस्ट कॉपी करें
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {staffWithoutPeriods.map((u) => {
                      const singleMsg = buildTeacherTaskWhatsappMessage({
                        teacherName: u.Name,
                        taskTitle: 'अपने पीरियड, कक्षाएं और विषय चुनकर भेजें',
                        dueLabel: 'आज शाम तक',
                        instructions:
                          'कृपया Teacher Portal -> मेरा टाइमटेबल व कक्षाएं -> अपना पीरियड भेजें खोलकर अपनी सभी कक्षाएं सबमिट करें।',
                        senderName: managerName || 'Manager',
                      });
                      return (
                        <a
                          key={u.User_ID || u.Name}
                          href={buildWhatsappUrl(u.Mobile_number, singleMsg)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() =>
                            logWhatsappAlertBackup({
                              alertType: 'WhatsApp Alert',
                              recipientType: 'Staff',
                              recipientId: u.User_ID || u.Name,
                              recipientName: u.Name,
                              classOrRole: u.Designation || 'Teacher',
                              mobile: u.Mobile_number || '',
                              summary: `Timetable Pending Reminder: ${u.Name}`,
                              sentBy: managerName || 'Manager',
                            }).catch(() => {})
                          }
                          className="px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-100 border border-emerald-200 text-xs font-bold text-slate-900 flex items-center gap-1.5"
                          title={u.Mobile_number ? `WhatsApp: ${u.Mobile_number}` : 'WhatsApp पर भेजें'}
                        >
                          <i className="fa-brands fa-whatsapp text-emerald-600"></i>
                          <span>{u.Name}</span>
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Filter Tabs */}
              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                {(
                  [
                    { id: 'pending', label: `⏳ लंबित (${pendingProposalsCount})` },
                    { id: 'conflicts', label: `⚠️ टकराव (${conflictProposalsCount})` },
                    { id: 'approved', label: `✅ स्वीकृत (${approvedProposalsCount})` },
                    {
                      id: 'rejected',
                      label: `↩️ वापस भेजे (${sessionProposals.filter((p) => p.status === 'rejected').length})`,
                    },
                    { id: 'all', label: `📋 सभी (${sessionProposals.length})` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setProposalFilter(f.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border transition-colors ${
                      proposalFilter === f.id
                        ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {teacherGroups.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
                <div className="text-2xl">📭</div>
                <div className="text-sm font-black text-slate-800">
                  इस श्रेणी में कोई टीचर पीरियड प्रस्ताव नहीं है
                </div>
                <p className="text-xs text-slate-500">
                  जब शिक्षक Teacher Portal → "मेरा टाइमटेबल व कक्षाएं" → "📝 अपना पीरियड भेजें" से अपना शेड्यूल सबमिट करेंगे, तो वह तुरंत यहाँ दिखेगा।
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {teacherGroups.map((group) => {
                  const groupPendingCleanIds = group.items
                    .filter((p) => p.status === 'pending' && (proposalConflictsMap.get(p.id)?.length || 0) === 0)
                    .map((p) => p.id);
                  const groupPendingTotal = group.items.filter((p) => p.status === 'pending').length;

                  return (
                    <div
                      key={group.teacherId || group.teacherName}
                      className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden"
                    >
                      {/* Teacher Group Header */}
                      <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="w-8 h-8 rounded-xl bg-[#0c2340] text-amber-300 flex items-center justify-center font-black text-xs">
                            {group.teacherName.slice(0, 2).toUpperCase()}
                          </span>
                          <div>
                            <div className="text-sm font-black text-slate-900">{group.teacherName}</div>
                            <div className="text-[11px] text-slate-500 font-semibold">
                              {group.items.length} प्रविष्टियां · {groupPendingTotal} लंबित
                            </div>
                          </div>
                        </div>

                        {groupPendingCleanIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              handleVerifyProposalsBatch(
                                groupPendingCleanIds,
                                `✅ ${group.teacherName} के ${groupPendingCleanIds.length} पीरियड Verify व Timetable में Save हो गए!`
                              )
                            }
                            disabled={saving}
                            className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer shadow-xs"
                          >
                            ✅ {group.teacherName} के सभी सुरक्षित ({groupPendingCleanIds.length}) Verify करें
                          </button>
                        )}
                      </div>

                      {/* Proposals List */}
                      <div className="divide-y divide-slate-100">
                        {group.items
                          .slice()
                          .sort((a, b) => a.periodId.localeCompare(b.periodId))
                          .map((prop) => {
                            const conflicts = proposalConflictsMap.get(prop.id) || [];
                            const isRejecting = rejectingProposalId === prop.id;
                            const isAllWeek = prop.days.length === WEEKDAYS.length;

                            return (
                              <div key={prop.id} className="p-3.5 sm:p-4 space-y-2.5">
                                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                                  <div className="space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="px-2.5 py-0.5 rounded-lg bg-[#0c2340] text-amber-300 text-xs font-black">
                                        {prop.periodLabel}
                                      </span>
                                      <span className="text-xs sm:text-sm font-black text-slate-900">
                                        {prop.classKeys.map((ck) => `${getClassName(ck)}-${prop.sectionName}`).join(' + ')}
                                      </span>
                                      {prop.classKeys.length > 1 && (
                                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-black">
                                          🔗 Combined Class
                                        </span>
                                      )}
                                      <span className="px-2.5 py-0.5 rounded-lg bg-indigo-50 text-indigo-900 border border-indigo-200 text-xs font-bold">
                                        {prop.subjectName}
                                      </span>
                                      {prop.status === 'approved' && (
                                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
                                          ✅ Timetable में सेव
                                        </span>
                                      )}
                                      {prop.status === 'pending' && (
                                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black">
                                          ⏳ Pending
                                        </span>
                                      )}
                                      {prop.status === 'rejected' && (
                                        <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-black">
                                          ↩️ वापस भेजा गया
                                        </span>
                                      )}
                                    </div>

                                    <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-1">
                                      <span>
                                        <strong>दिन:</strong>{' '}
                                        {isAllWeek
                                          ? 'पूरा सप्ताह (Mon–Sat)'
                                          : prop.days.map((d) => WEEKDAY_LABELS_HI[d]).join(', ')}
                                      </span>
                                      {prop.roomNumber && (
                                        <span>
                                          <strong>कमरा:</strong> {prop.roomNumber}
                                        </span>
                                      )}
                                      {prop.submittedAt && (
                                        <span className="text-slate-400">भेजा गया: {prop.submittedAt}</span>
                                      )}
                                    </div>
                                  </div>

                                  {/* Row Actions */}
                                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleVerifyProposalsBatch(
                                          [prop.id],
                                          `✅ ${prop.teacherName} (${prop.periodLabel}) Verify होकर Timetable में Save हो गया!`
                                        )
                                      }
                                      disabled={saving}
                                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer"
                                    >
                                      {prop.status === 'approved' ? '🔄 पुनः Save करें' : '✅ Verify & Save'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingProposal({ ...prop })}
                                      className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold cursor-pointer border border-indigo-200"
                                    >
                                      ✏️ सुधारें
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRejectingProposalId(isRejecting ? null : prop.id);
                                        setRejectReasonText(prop.managerNote || '');
                                      }}
                                      className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold cursor-pointer border border-amber-200"
                                    >
                                      ↩️ वापस भेजें
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteProposal(prop.id)}
                                      className="px-2 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer border border-rose-200"
                                      title="प्रस्ताव हटाएं"
                                    >
                                      <i className="fa-solid fa-trash"></i>
                                    </button>
                                  </div>
                                </div>

                                {/* Conflict Alerts */}
                                {conflicts.length > 0 && (
                                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-xs text-rose-900 space-y-1">
                                    <div className="font-black flex items-center gap-1.5">
                                      <i className="fa-solid fa-triangle-exclamation text-rose-600"></i>
                                      <span>टकराव चेतावनी (Conflict Detected):</span>
                                    </div>
                                    {conflicts.map((c, cIdx) => (
                                      <div key={cIdx} className="text-[11px]">
                                        •{' '}
                                        {c.type === 'self_overlap'
                                          ? `इसी शिक्षक ने ${WEEKDAY_LABELS_HI[c.day]} को इसी पीरियड में दूसरा विषय (${c.subjectName}) भी चुना है।`
                                          : c.type === 'existing_timetable'
                                          ? `${getClassName(c.classKey)}-${c.sectionName} (${WEEKDAY_LABELS_HI[c.day]}) के टाइमटेबल में पहले से ${c.otherTeacherName} (${c.subjectName}) सेट हैं।`
                                          : `${getClassName(c.classKey)}-${c.sectionName} (${WEEKDAY_LABELS_HI[c.day]}) के लिए ${c.otherTeacherName} (${c.subjectName}) ने भी प्रस्ताव भेजा है।`}
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {/* Reject Inline Reason Box */}
                                {isRejecting && (
                                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row gap-2">
                                    <input
                                      type="text"
                                      value={rejectReasonText}
                                      onChange={(e) => setRejectReasonText(e.target.value)}
                                      placeholder="सुधार का कारण लिखें (जैसे: Period 2 में दूसरे सर की क्लास है, Period 3 चुनें)"
                                      className="flex-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-semibold"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleConfirmRejectProposal(prop.id)}
                                      className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer"
                                    >
                                      टीचर को वापस भेजें
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Inline Edit Modal for Teacher Proposal */}
            {editingProposal && (
              <div
                role="dialog"
                aria-modal="true"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setEditingProposal(null);
                }}
                className="fixed inset-0 z-[130] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
              >
                <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
                  <div className="bg-[#0c2340] text-white px-4 py-3 flex items-center justify-between">
                    <div>
                      <h4 className="font-black text-sm text-amber-300">
                        प्रस्ताव सुधारें — {editingProposal.teacherName}
                      </h4>
                      <p className="text-[11px] text-blue-100">
                        सही पीरियड, कक्षाएं व विषय जांचकर सीधे Verify &amp; Timetable Save करें
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingProposal(null)}
                      className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                    >
                      <i className="fa-solid fa-xmark"></i>
                    </button>
                  </div>

                  <div className="p-4 space-y-3 max-h-[80vh] overflow-y-auto">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">पीरियड (Period)</label>
                        <select
                          value={editingProposal.periodId}
                          onChange={(e) => {
                            const slot = (config.periodSets[0]?.slots || []).find(
                              (s) => s.id === e.target.value
                            );
                            setEditingProposal({
                              ...editingProposal,
                              periodId: e.target.value,
                              periodLabel: slot?.label || e.target.value,
                            });
                          }}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                        >
                          {(config.periodSets[0]?.slots || [])
                            .filter((s) => !s.isBreak)
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.label} ({formatTime12Hr(s.startTime)})
                              </option>
                            ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">विषय (Subject)</label>
                        {(() => {
                          const isKnownSub = config.subjects.some((s) => s.id === editingProposal.subjectId);
                          const isCustomMode =
                            editingProposal.subjectId === '__custom__' ||
                            (!isKnownSub && Boolean(editingProposal.subjectName));
                          return (
                            <div className="space-y-1.5">
                              <select
                                value={isCustomMode ? '__custom__' : editingProposal.subjectId}
                                onChange={(e) => {
                                  if (e.target.value === '__custom__') {
                                    setEditingProposal({
                                      ...editingProposal,
                                      subjectId: '__custom__',
                                      subjectName: isKnownSub ? '' : editingProposal.subjectName,
                                    });
                                  } else {
                                    const sub = config.subjects.find((s) => s.id === e.target.value);
                                    setEditingProposal({
                                      ...editingProposal,
                                      subjectId: e.target.value,
                                      subjectName: sub?.name || e.target.value,
                                    });
                                  }
                                }}
                                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                              >
                                {config.subjects.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.name} ({s.code})
                                  </option>
                                ))}
                                <option value="__custom__">✍️ अन्य / खुद विषय लिखें</option>
                              </select>
                              {isCustomMode && (
                                <input
                                  type="text"
                                  value={editingProposal.subjectName}
                                  onChange={(e) =>
                                    setEditingProposal({
                                      ...editingProposal,
                                      subjectId: '__custom__',
                                      subjectName: e.target.value,
                                    })
                                  }
                                  placeholder="जैसे: English Grammar, EVS, SST"
                                  className="w-full px-3 py-1.5 rounded-xl border-2 border-indigo-400 bg-white text-xs font-bold"
                                />
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        कक्षाएं (Combined होने पर एक से अधिक चुनें)
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {allClassKeys.map((ck) => {
                          const checked = editingProposal.classKeys.some(
                            (k) => k.toLowerCase() === ck.toLowerCase()
                          );
                          return (
                            <button
                              key={ck}
                              type="button"
                              onClick={() => {
                                const next = checked
                                  ? editingProposal.classKeys.filter((k) => k.toLowerCase() !== ck.toLowerCase())
                                  : [...editingProposal.classKeys, ck];
                                setEditingProposal({ ...editingProposal, classKeys: next });
                              }}
                              className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                                checked
                                  ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                                  : 'bg-white text-slate-700 border-slate-300'
                              }`}
                            >
                              {checked ? '✓ ' : ''}
                              {getClassName(ck)}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">सेक्शन</label>
                        <input
                          type="text"
                          value={editingProposal.sectionName}
                          onChange={(e) =>
                            setEditingProposal({ ...editingProposal, sectionName: e.target.value || 'A' })
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">कमरा नं.</label>
                        <input
                          type="text"
                          value={editingProposal.roomNumber || ''}
                          onChange={(e) =>
                            setEditingProposal({ ...editingProposal, roomNumber: e.target.value })
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setEditingProposal(null)}
                        className="px-3 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                      >
                        रद्द करें
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveEditedProposal(false)}
                        className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                      >
                        सिर्फ अपडेट करें
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveEditedProposal(true)}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer"
                      >
                        ✅ Save &amp; Timetable में Verify करें
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* ================================================================= */}
      {/* SUB-TAB 2: CLASS SECTIONS, SUBJECTS & SUBJECT-TEACHER MAPPING     */}
      {/* ================================================================= */}
      {subTab === 'sections' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Sections & Class Teacher */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-sm sm:text-base font-black text-slate-900">
                  कक्षा सेक्शन व विषय-शिक्षक मैपिंग
                </h3>
                <p className="text-xs text-slate-500">
                  सेक्शन (A/B/C), क्लास टीचर और हर विषय का टीचर सेट करें
                </p>
              </div>
              <select
                value={secFilterClass}
                onChange={(e) => {
                  const ck = e.target.value;
                  setSecFilterClass(ck);
                  const first = config.sections.find((s) => s.classKey.toLowerCase() === ck.toLowerCase());
                  if (first) setSelectedSectionId(first.id);
                }}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-bold text-slate-900 cursor-pointer"
              >
                {allClassKeys.map((ck) => (
                  <option key={ck} value={ck}>
                    Class {getClassName(ck)}
                  </option>
                ))}
              </select>
            </div>

            {/* Add New Section Bar */}
            <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <span className="text-xs font-bold text-slate-700">नया सेक्शन जोड़ें:</span>
              <input
                type="text"
                value={newSectionName}
                onChange={(e) => setNewSectionName(e.target.value)}
                placeholder="जैसे: B या C"
                className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
              />
              <input
                type="text"
                value={newSectionRoom}
                onChange={(e) => setNewSectionRoom(e.target.value)}
                placeholder="Room No (वैकल्पिक)"
                className="w-36 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
              />
              <button
                type="button"
                onClick={handleAddSection}
                className="px-3 py-1.5 rounded-lg bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-bold cursor-pointer"
              >
                + सेक्शन जोड़ें
              </button>
            </div>

            {/* Section Selector Pills */}
            <div className="flex flex-wrap gap-2">
              {sectionsForSelectedClass.map((sec) => {
                const active = activeSectionObj?.id === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setSelectedSectionId(sec.id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold border cursor-pointer transition-all ${
                      active
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {getClassName(sec.classKey)} - Section {sec.sectionName}
                    {sec.roomNumber ? ` (${sec.roomNumber})` : ''}
                  </button>
                );
              })}
            </div>

            {/* Active Section Settings */}
            {activeSectionObj && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      क्लास टीचर (Class Teacher)
                    </label>
                    <select
                      value={activeSectionObj.classTeacherId || ''}
                      onChange={(e) => {
                        const t = teachers.find((u) => u.User_ID === e.target.value);
                        handleUpdateSectionConfig(
                          {
                            ...activeSectionObj,
                            classTeacherId: t?.User_ID || '',
                            classTeacherName: t?.Name || '',
                          },
                          '✅ क्लास टीचर अपडेट हुआ'
                        );
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800"
                    >
                      <option value="">-- क्लास टीचर चुनें --</option>
                      {teachers.map((t) => (
                        <option key={t.User_ID} value={t.User_ID}>
                          {t.Name} ({t.Designation})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      कमरा नंबर (Room No.)
                    </label>
                    <input
                      type="text"
                      value={activeSectionObj.roomNumber || ''}
                      onChange={(e) =>
                        handleUpdateSectionConfig({
                          ...activeSectionObj,
                          roomNumber: e.target.value,
                        })
                      }
                      placeholder="जैसे: Room 5"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800"
                    />
                  </div>
                </div>

                {/* Subject-Teacher Mapping Table */}
                <div className="space-y-2">
                  <div className="text-xs font-black text-slate-800">
                    इस सेक्शन के विषय और विषय-अध्यापक (Subject-Teacher Mapping):
                  </div>
                  <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
                    {config.subjects.map((subj) => {
                      const isEnabled = (activeSectionObj.subjectIds || []).includes(subj.id);
                      const assignedTeacherId = activeSectionObj.subjectTeachers?.[subj.id] || '';
                      return (
                        <div
                          key={subj.id}
                          className="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800">
                            <input
                              type="checkbox"
                              checked={isEnabled}
                              onChange={(e) => {
                                const prevIds = activeSectionObj.subjectIds || [];
                                const nextIds = e.target.checked
                                  ? Array.from(new Set([...prevIds, subj.id]))
                                  : prevIds.filter((id) => id !== subj.id);
                                handleUpdateSectionConfig({
                                  ...activeSectionObj,
                                  subjectIds: nextIds,
                                });
                              }}
                              className="w-4 h-4 accent-indigo-600 cursor-pointer"
                            />
                            <span>{subj.name}</span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                              {subj.code}
                            </span>
                            {subj.isElective && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">
                                Elective
                              </span>
                            )}
                          </label>

                          {isEnabled && (
                            <select
                              value={assignedTeacherId}
                              onChange={(e) => {
                                const nextMap = {
                                  ...(activeSectionObj.subjectTeachers || {}),
                                  [subj.id]: e.target.value,
                                };
                                handleUpdateSectionConfig(
                                  {
                                    ...activeSectionObj,
                                    subjectTeachers: nextMap,
                                  },
                                  `✅ ${subj.name} का शिक्षक सेव हुआ`
                                );
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-800"
                            >
                              <option value="">-- टीचर असाइन करें --</option>
                              {teachers.map((t) => (
                                <option key={t.User_ID} value={t.User_ID}>
                                  {t.Name}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* Quick Student Section Assignment */}
            <div className="pt-2 space-y-2">
              <div className="text-xs font-black text-slate-900">
                कक्षा {getClassName(secFilterClass)} के छात्रों का सेक्शन बदलें:
              </div>
              <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                {students
                  .filter((st) => {
                    const res = resolveStudentClassAndSection(st, config.studentOverrides);
                    return (
                      res.classKey.toLowerCase() === secFilterClass.toLowerCase() ||
                      getClassName(res.classKey).toLowerCase() === getClassName(secFilterClass).toLowerCase()
                    );
                  })
                  .map((st) => {
                    const res = resolveStudentClassAndSection(st, config.studentOverrides);
                    return (
                      <div key={st.Student_ID} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-bold text-slate-900">{st.Student_Name}</span>
                          <span className="text-slate-500 ml-2">Roll: {st.Roll_Number}</span>
                        </div>
                        <select
                          value={res.sectionName}
                          onChange={(e) => handleAssignStudentSection(st, e.target.value)}
                          className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                        >
                          {sectionsForSelectedClass.map((sec) => (
                            <option key={sec.id} value={sec.sectionName}>
                              Section {sec.sectionName}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
              </div>
            </div>
          </div>

          {/* Right: Subject Master */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4 h-fit">
            <h3 className="text-sm sm:text-base font-black text-slate-900 border-b border-slate-200 pb-2.5">
              विषय मास्टर (Subject Master)
            </h3>

            <form onSubmit={handleAddSubject} className="space-y-2.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <div className="text-xs font-bold text-slate-700">नया विषय जोड़ें</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  placeholder="विषय का नाम (जैसे: Moral Science)"
                  required
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                />
                <input
                  type="text"
                  value={newSubjectCode}
                  onChange={(e) => setNewSubjectCode(e.target.value)}
                  placeholder="Code (जैसे: MSC)"
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                />
              </div>
              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newSubjectElective}
                    onChange={(e) => setNewSubjectElective(e.target.checked)}
                    className="w-4 h-4 accent-indigo-600"
                  />
                  <span>वैकल्पिक विषय (Elective)</span>
                </label>
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-bold cursor-pointer"
                >
                  + विषय जोड़ें
                </button>
              </div>
            </form>

            <div className="space-y-1.5 max-h-[420px] overflow-y-auto">
              {config.subjects.map((s) => (
                <div
                  key={s.id}
                  className="p-2.5 rounded-xl border border-slate-200 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 font-mono font-bold text-[11px]">
                      {s.code}
                    </span>
                    <span className="font-bold text-slate-900">{s.name}</span>
                    {s.isElective && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold">
                        Elective
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const nextSubjects = config.subjects.filter((sub) => sub.id !== s.id);
                      commitConfig({ ...config, subjects: nextSubjects }, `🗑️ "${s.name}" हटाया गया`);
                    }}
                    className="text-rose-500 hover:text-rose-700 px-2 py-1 cursor-pointer"
                    title="हटाएं"
                  >
                    <i className="fa-solid fa-trash-can"></i>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 3: PERIOD TIMING SETS                                     */}
      {/* ================================================================= */}
      {subTab === 'periods' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h3 className="text-sm sm:text-base font-black text-slate-900">
                पीरियड टाइमिंग सेट (Period Sets &amp; School Bell Timings)
              </h3>
              <p className="text-xs text-slate-500">
                गर्मी/सर्दी या अलग कक्षाओं के लिए पीरियड का समय और लंच ब्रेक तय करें
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newPeriodSetName}
                onChange={(e) => setNewPeriodSetName(e.target.value)}
                placeholder="नया सेट नाम (जैसे: Exam Half-Day)"
                className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
              />
              <button
                type="button"
                onClick={handleAddPeriodSet}
                className="px-3 py-2 rounded-xl bg-[#0c2340] text-amber-300 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                + नया सेट
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {config.periodSets.map((ps) => (
              <button
                key={ps.id}
                type="button"
                onClick={() => setSelectedPeriodSetId(ps.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                  activeEditingPeriodSet?.id === ps.id
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                {ps.name}
              </button>
            ))}
          </div>

          {activeEditingPeriodSet && (
            <div className="space-y-4">
              {/* Assigned Classes */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="text-xs font-black text-slate-800">
                  यह पीरियड सेट किन कक्षाओं पर लागू होगा (Assign Classes):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const hasAll = activeEditingPeriodSet.assignedClassKeys.includes('ALL');
                      handleSavePeriodSet(
                        {
                          ...activeEditingPeriodSet,
                          assignedClassKeys: hasAll ? [] : ['ALL'],
                        },
                        '✅ पीरियड सेट क्लास अपडेट हुई'
                      );
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                      activeEditingPeriodSet.assignedClassKeys.includes('ALL')
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    सभी कक्षाएं (All Classes)
                  </button>
                  {allClassKeys.map((ck) => {
                    const active = activeEditingPeriodSet.assignedClassKeys.includes(ck);
                    return (
                      <button
                        key={ck}
                        type="button"
                        onClick={() => {
                          const filtered = activeEditingPeriodSet.assignedClassKeys.filter(
                            (x) => x !== 'ALL'
                          );
                          const next = active
                            ? filtered.filter((x) => x !== ck)
                            : [...filtered, ck];
                          handleSavePeriodSet({
                            ...activeEditingPeriodSet,
                            assignedClassKeys: next,
                          });
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        {getClassName(ck)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Slots Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-700 font-bold">
                    <tr>
                      <th className="p-2.5 text-left">नाम (Label)</th>
                      <th className="p-2.5 text-left">प्रकार</th>
                      <th className="p-2.5 text-left">Start Time</th>
                      <th className="p-2.5 text-left">End Time</th>
                      <th className="p-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {activeEditingPeriodSet.slots.map((slot, idx) => (
                      <tr key={slot.id} className={slot.isBreak ? 'bg-amber-50/60' : 'bg-white'}>
                        <td className="p-2">
                          <input
                            type="text"
                            value={slot.label}
                            onChange={(e) => {
                              const nextSlots = [...activeEditingPeriodSet.slots];
                              nextSlots[idx] = { ...slot, label: e.target.value };
                              handleSavePeriodSet({ ...activeEditingPeriodSet, slots: nextSlots });
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-300 font-bold w-40"
                          />
                        </td>
                        <td className="p-2">
                          <select
                            value={slot.isBreak ? 'break' : 'class'}
                            onChange={(e) => {
                              const nextSlots = [...activeEditingPeriodSet.slots];
                              nextSlots[idx] = {
                                ...slot,
                                isBreak: e.target.value === 'break',
                              };
                              handleSavePeriodSet({ ...activeEditingPeriodSet, slots: nextSlots });
                            }}
                            className="px-2 py-1 rounded-lg border border-slate-300 font-semibold"
                          >
                            <option value="class">Class Period</option>
                            <option value="break">Lunch / Break</option>
                          </select>
                        </td>
                        <td className="p-2">
                          <input
                            type="time"
                            value={slot.startTime}
                            onChange={(e) => {
                              const nextSlots = [...activeEditingPeriodSet.slots];
                              nextSlots[idx] = { ...slot, startTime: e.target.value };
                              handleSavePeriodSet({ ...activeEditingPeriodSet, slots: nextSlots });
                            }}
                            className="px-2 py-1 rounded-lg border border-slate-300 font-mono"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="time"
                            value={slot.endTime}
                            onChange={(e) => {
                              const nextSlots = [...activeEditingPeriodSet.slots];
                              nextSlots[idx] = { ...slot, endTime: e.target.value };
                              handleSavePeriodSet({ ...activeEditingPeriodSet, slots: nextSlots });
                            }}
                            className="px-2 py-1 rounded-lg border border-slate-300 font-mono"
                          />
                        </td>
                        <td className="p-2 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              const nextSlots = activeEditingPeriodSet.slots.filter(
                                (_, i) => i !== idx
                              );
                              handleSavePeriodSet(
                                { ...activeEditingPeriodSet, slots: nextSlots },
                                '🗑️ स्लॉट हटाया गया'
                              );
                            }}
                            className="text-rose-600 hover:text-rose-800 px-2 py-1 cursor-pointer"
                          >
                            <i className="fa-solid fa-trash-can"></i>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const nextNum =
                      activeEditingPeriodSet.slots.filter((s) => !s.isBreak).length + 1;
                    const newSlot: PeriodSlot = {
                      id: `p_${Date.now().toString(36)}`,
                      periodNumber: nextNum,
                      label: `Period ${nextNum}`,
                      startTime: '13:45',
                      endTime: '14:20',
                    };
                    handleSavePeriodSet(
                      {
                        ...activeEditingPeriodSet,
                        slots: [...activeEditingPeriodSet.slots, newSlot],
                      },
                      '✅ नया पीरियड जोड़ा गया'
                    );
                  }}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                >
                  + नया Period जोड़ें
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const newSlot: PeriodSlot = {
                      id: `brk_${Date.now().toString(36)}`,
                      periodNumber: 0,
                      label: 'Short Break',
                      startTime: '10:40',
                      endTime: '11:00',
                      isBreak: true,
                    };
                    handleSavePeriodSet(
                      {
                        ...activeEditingPeriodSet,
                        slots: [...activeEditingPeriodSet.slots, newSlot],
                      },
                      '✅ Break जोड़ा गया'
                    );
                  }}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  + Break / Lunch जोड़ें
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 4: TEACHER WORKLOAD, FREE TEACHER FINDER & SUBSTITUTION   */}
      {/* ================================================================= */}
      {subTab === 'workload' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Free Teacher Finder + Assign Substitution */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="text-sm sm:text-base font-black text-slate-900">
                खाली शिक्षक खोजें व अस्थायी बदली (Find Free Teacher &amp; Substitution)
              </h3>
              <p className="text-xs text-slate-500">
                किसी भी दिन और पीरियड में देखें कौन-से शिक्षक खाली हैं और तुरंत Substitution असाइन करें
              </p>
            </div>

            {absentOrLeaveToday.length > 0 && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
                <div className="font-black mb-1">
                  <i className="fa-solid fa-user-xmark mr-1"></i>
                  आज छुट्टी / अनुपस्थित स्टाफ ({absentOrLeaveToday.length}):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {absentOrLeaveToday.map((r) => (
                    <span key={r.id} className="px-2 py-0.5 rounded-lg bg-white border border-rose-200 font-bold">
                      {r.name} ({r.status})
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">तारीख (Date)</label>
                <input
                  type="date"
                  value={finderDate}
                  onChange={(e) => setFinderDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">दिन (Day)</label>
                <select
                  value={finderDay}
                  onChange={(e) => setFinderDay(e.target.value as WeekdayKey)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                >
                  {WEEKDAYS.map((d) => (
                    <option key={d} value={d}>
                      {WEEKDAY_LABELS_HI[d]} ({d})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">पीरियड (Period)</label>
                <select
                  value={finderPeriodId}
                  onChange={(e) => setFinderPeriodId(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                >
                  {activePeriodSet.slots
                    .filter((s) => !s.isBreak)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label} ({formatTime12Hr(s.startTime)})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2">
                <div className="text-xs font-black text-emerald-900">
                  ✅ खाली शिक्षक (Free Teachers · {freeBusySlot.freeTeachers.length})
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {freeBusySlot.freeTeachers.map((t) => (
                    <div
                      key={t.User_ID}
                      className="p-2 rounded-lg bg-white border border-emerald-200 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <div className="font-bold text-slate-900">{t.Name}</div>
                        <div className="text-[10px] text-slate-500">{t.Assigned_Subjects || t.Designation}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSubTargetTeacherId(t.User_ID)}
                        className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer"
                      >
                        चुनें
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="text-xs font-black text-slate-800">
                  📚 व्यस्त शिक्षक (Busy · {freeBusySlot.busyTeachers.length})
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {freeBusySlot.busyTeachers.length === 0 ? (
                    <p className="text-[11px] text-slate-500">इस पीरियड में अभी कोई क्लास असाइन नहीं है।</p>
                  ) : (
                    freeBusySlot.busyTeachers.map(({ teacher, assignmentLabel }) => (
                      <div
                        key={teacher.User_ID}
                        className="p-2 rounded-lg bg-white border border-slate-200 text-xs"
                      >
                        <div className="font-bold text-slate-900">{teacher.Name}</div>
                        <div className="text-[10px] text-indigo-700 font-semibold">{assignmentLabel}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Assign Substitution Form */}
            <form onSubmit={handleCreateSubstitution} className="p-4 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-3">
              <div className="text-xs font-black text-indigo-950">
                <i className="fa-solid fa-repeat mr-1.5"></i>
                बदली ड्यूटी असाइन करें (Assign Substitution)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={subClassKey}
                  onChange={(e) => setSubClassKey(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                >
                  {allClassKeys.map((ck) => (
                    <option key={ck} value={ck}>
                      {getClassName(ck)}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={subSectionName}
                  onChange={(e) => setSubSectionName(e.target.value.toUpperCase())}
                  placeholder="Section (A)"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                />
                <input
                  type="text"
                  value={subSubjectName}
                  onChange={(e) => setSubSubjectName(e.target.value)}
                  placeholder="विषय / गतिविधि"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={subOrigTeacherId}
                  onChange={(e) => setSubOrigTeacherId(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                >
                  <option value="">छुट्टी वाले टीचर (वैकल्पिक)</option>
                  {teachers.map((t) => (
                    <option key={t.User_ID} value={t.User_ID}>
                      {t.Name}
                    </option>
                  ))}
                </select>
                <select
                  value={subTargetTeacherId}
                  onChange={(e) => setSubTargetTeacherId(e.target.value)}
                  required
                  className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                >
                  <option value="">-- बदली टीचर चुनें --</option>
                  {teachers.map((t) => (
                    <option key={t.User_ID} value={t.User_ID}>
                      {t.Name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={subReason}
                  onChange={(e) => setSubReason(e.target.value)}
                  placeholder="कारण"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-bold cursor-pointer"
              >
                + बदली असाइन करें
              </button>
            </form>

            {/* Recent Substitutions */}
            {config.substitutions.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-black text-slate-800">हाल के बदली असाइनमेंट:</div>
                {config.substitutions.slice(0, 6).map((s) => (
                  <div
                    key={s.id}
                    className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900">{s.substituteTeacherName}</span>
                      <span className="text-slate-600">
                        {' '}→ {getClassName(s.classKey)}-{s.sectionName} ({s.periodLabel}, {s.date})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        commitConfig({
                          ...config,
                          substitutions: config.substitutions.filter((x) => x.id !== s.id),
                        })
                      }
                      className="text-rose-600 cursor-pointer"
                    >
                      <i className="fa-solid fa-xmark"></i>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right: Weekly Teacher Workload */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3 h-fit">
            <h3 className="text-sm sm:text-base font-black text-slate-900 border-b border-slate-200 pb-2.5">
              शिक्षक साप्ताहिक कार्यभार (Teacher Workload)
            </h3>
            <div className="space-y-2.5 max-h-[540px] overflow-y-auto">
              {workloadList.map(({ teacher, periodsPerWeek, classes, subjects }) => (
                <div
                  key={teacher.User_ID}
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-xs sm:text-sm text-slate-900">{teacher.Name}</div>
                    <span className="px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[11px] font-black tabular-nums">
                      {periodsPerWeek} Periods/Week
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 rounded-full"
                      style={{ width: `${Math.min(100, Math.round((periodsPerWeek / 42) * 100))}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>कक्षाएं: {classes.length > 0 ? classes.join(', ') : '—'}</span>
                    <span>विषय: {subjects.length > 0 ? subjects.join(', ') : '—'}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 5: SESSIONS & YEAR-END STUDENT PROMOTION WIZARD           */}
      {/* ================================================================= */}
      {subTab === 'sessions' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Sessions List */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4 h-fit">
            <h3 className="text-sm sm:text-base font-black text-slate-900 border-b border-slate-200 pb-2.5">
              शैक्षणिक सत्र प्रबंधन (Academic Sessions)
            </h3>

            <form onSubmit={handleAddSession} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="text-xs font-bold text-slate-700">नया शैक्षणिक सत्र जोड़ें</div>
              <input
                type="text"
                value={newSessionId}
                onChange={(e) => setNewSessionId(e.target.value)}
                placeholder="जैसे: 2027-28"
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold"
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500">Start Date</label>
                  <input
                    type="date"
                    value={newSessionStart}
                    onChange={(e) => setNewSessionStart(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500">End Date</label>
                  <input
                    type="date"
                    value={newSessionEnd}
                    onChange={(e) => setNewSessionEnd(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-bold cursor-pointer"
              >
                + नया सत्र जोड़ें
              </button>
            </form>

            <div className="space-y-2">
              {config.sessions.map((sess) => (
                <div
                  key={sess.id}
                  className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
                    sess.isActive
                      ? 'bg-emerald-50 border-emerald-300'
                      : 'bg-white border-slate-200'
                  }`}
                >
                  <div>
                    <div className="font-black text-xs sm:text-sm text-slate-900 flex items-center gap-2">
                      <span>{sess.name}</span>
                      {sess.isActive && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                          Active
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {sess.startDate} से {sess.endDate}
                    </div>
                  </div>
                  {!sess.isActive && (
                    <button
                      type="button"
                      onClick={() => handleSwitchActiveSession(sess.id)}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                    >
                      सक्रिय करें
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Right: Year-End Student Promotion Wizard */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
            <div className="border-b border-slate-200 pb-2.5">
              <h3 className="text-sm sm:text-base font-black text-slate-900">
                Year-End Rollover / छात्र कक्षा प्रमोशन (Promote Students)
              </h3>
              <p className="text-xs text-slate-500">
                साल के अंत में छात्रों को अगली कक्षा में प्रमोट करें या पिछली कक्षा में रोकें (Detain / Passout)
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">मौजूदा कक्षा (From)</label>
                <select
                  value={promoFromClass}
                  onChange={(e) => {
                    const ck = e.target.value;
                    setPromoFromClass(ck);
                    setPromoToClass(getNextClassSuggestion(ck, allClassKeys));
                    setSelectedPromoStudentIds([]);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                >
                  {allClassKeys.map((ck) => (
                    <option key={ck} value={ck}>
                      {getClassName(ck)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">From Section</label>
                <input
                  type="text"
                  value={promoFromSection}
                  onChange={(e) => setPromoFromSection(e.target.value.toUpperCase())}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Action</label>
                <select
                  value={promoActionType}
                  onChange={(e) => setPromoActionType(e.target.value as 'Promote' | 'Detain' | 'Passout')}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                >
                  <option value="Promote">Promote (अगली कक्षा)</option>
                  <option value="Detain">Detain (उसी कक्षा में)</option>
                  <option value="Passout">Passout / TC</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">लक्ष्य सत्र</label>
                <select
                  value={promoTargetSession}
                  onChange={(e) => setPromoTargetSession(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                >
                  {config.sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {promoActionType === 'Promote' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-indigo-50/60 p-3 rounded-xl border border-indigo-200">
                <div>
                  <label className="block text-[11px] font-bold text-indigo-900 mb-1">नई कक्षा (Promote To Class)</label>
                  <select
                    value={promoToClass}
                    onChange={(e) => setPromoToClass(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-indigo-300 bg-white text-xs font-bold"
                  >
                    {allClassKeys.map((ck) => (
                      <option key={ck} value={ck}>
                        {getClassName(ck)}
                      </option>
                    ))}
                    <option value="Passout">Passout / Alumni</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-indigo-900 mb-1">To Section</label>
                  <input
                    type="text"
                    value={promoToSection}
                    onChange={(e) => setPromoToSection(e.target.value.toUpperCase())}
                    className="w-full px-2.5 py-2 rounded-lg border border-indigo-300 bg-white text-xs font-bold"
                  />
                </div>
              </div>
            )}

            {/* Student Selection List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-800">
                  छात्र चुनें ({selectedPromoStudentIds.length} / {promoSourceStudents.length} चयनित)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedPromoStudentIds(promoSourceStudents.map((s) => s.Student_ID))}
                    className="text-xs font-bold text-indigo-700 hover:underline cursor-pointer"
                  >
                    सभी चुनें
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedPromoStudentIds([])}
                    className="text-xs font-bold text-slate-500 hover:underline cursor-pointer"
                  >
                    साफ़ करें
                  </button>
                </div>
              </div>

              <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                {promoSourceStudents.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    इस कक्षा/सेक्शन में कोई छात्र नहीं मिला।
                  </div>
                ) : (
                  promoSourceStudents.map((st) => {
                    const checked = selectedPromoStudentIds.includes(st.Student_ID);
                    return (
                      <label
                        key={st.Student_ID}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedPromoStudentIds((prev) =>
                                e.target.checked
                                  ? [...prev, st.Student_ID]
                                  : prev.filter((id) => id !== st.Student_ID)
                              );
                            }}
                            className="w-4 h-4 accent-indigo-600"
                          />
                          <div>
                            <div className="font-bold text-slate-900">{st.Student_Name}</div>
                            <div className="text-[11px] text-slate-500">
                              Adm: {st.Admission_Number} · Roll: {st.Roll_Number} · Father: {st.Father_Name}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-bold text-slate-600">
                          {getClassName(st.Class)}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>

              <button
                type="button"
                onClick={handleExecutePromotion}
                disabled={selectedPromoStudentIds.length === 0}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs sm:text-sm font-black cursor-pointer shadow-sm"
              >
                <i className="fa-solid fa-graduation-cap mr-1.5"></i>
                चयनित {selectedPromoStudentIds.length} छात्रों को {promoActionType} करें
              </button>
            </div>

            {config.promotionLogs.length > 0 && (
              <div className="pt-3 border-t border-slate-200 space-y-1.5">
                <div className="text-xs font-black text-slate-800">प्रमोशन इतिहास (Promotion Log):</div>
                {config.promotionLogs.slice(0, 5).map((log) => (
                  <div
                    key={log.id}
                    className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] flex items-center justify-between gap-2"
                  >
                    <span>
                      <strong>{log.studentCount} छात्र</strong> ({getClassName(log.fromClass)}-{log.fromSection} →{' '}
                      {getClassName(log.toClass)}-{log.toSection}) · {log.actionType}
                    </span>
                    <span className="text-slate-500">{log.performedAt}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* CELL EDITOR MODAL FOR TIMETABLE                                   */}
      {/* ================================================================= */}
      {editingCell && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingCell(null);
          }}
          className="fixed inset-0 z-[130] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-[#0c2340] text-white px-4 py-3 flex items-center justify-between">
              <div>
                <h4 className="font-black text-sm text-amber-300">
                  {getClassName(editingCell.classKey)} - Section {editingCell.sectionName}
                </h4>
                <p className="text-[11px] text-blue-100">
                  {WEEKDAY_LABELS_HI[editingCell.day]} · {editingCell.slot.label} (
                  {formatTime12Hr(editingCell.slot.startTime)} – {formatTime12Hr(editingCell.slot.endTime)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">विषय (Subject)</label>
                <div className="space-y-1.5">
                  <select
                    value={editingCell.subjectId}
                    onChange={(e) => {
                      const sid = e.target.value;
                      if (sid === '__custom__') {
                        setEditingCell({ ...editingCell, subjectId: '__custom__' });
                        return;
                      }
                      const secCfg = config.sections.find(
                        (s) =>
                          s.classKey.toLowerCase() === editingCell.classKey.toLowerCase() &&
                          s.sectionName.toLowerCase() === editingCell.sectionName.toLowerCase()
                      );
                      const autoTeacher = secCfg?.subjectTeachers?.[sid] || editingCell.teacherId;
                      setEditingCell({
                        ...editingCell,
                        subjectId: sid,
                        customSubjectName: '',
                        teacherId: autoTeacher,
                      });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                  >
                    {config.subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                    <option value="__custom__">
                      ✍️ अन्य / खुद विषय लिखें (जैसे: English Grammar...)
                    </option>
                  </select>
                  {editingCell.subjectId === '__custom__' && (
                    <input
                      type="text"
                      value={editingCell.customSubjectName}
                      onChange={(e) =>
                        setEditingCell({ ...editingCell, customSubjectName: e.target.value })
                      }
                      placeholder="विषय का नाम लिखें (जैसे: English Grammar, EVS, SST)"
                      className="w-full px-3 py-2 rounded-xl border-2 border-indigo-400 bg-white text-xs font-bold text-slate-900 focus:outline-none"
                    />
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">शिक्षक (Teacher)</label>
                <select
                  value={editingCell.teacherId}
                  onChange={(e) => setEditingCell({ ...editingCell, teacherId: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                >
                  <option value="">-- शिक्षक चुनें --</option>
                  {teachers.map((t) => (
                    <option key={t.User_ID} value={t.User_ID}>
                      {t.Name}
                    </option>
                  ))}
                </select>
              </div>

              {editingCellConflicts.length > 0 && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-xs text-rose-800">
                  <div className="font-black flex items-center gap-1.5">
                    <i className="fa-solid fa-triangle-exclamation"></i>
                    <span>शिक्षक टकराव चेतावनी (Double-Booking Conflict)!</span>
                  </div>
                  <div className="mt-1">
                    यह शिक्षक इसी समय पहले से पढ़ा रहे हैं:{' '}
                    {editingCellConflicts
                      .map((c) => `${getClassName(c.classKey)}-${c.sectionName} (${c.subjectName})`)
                      .join(', ')}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">कमरा नं. (Room No.)</label>
                <input
                  type="text"
                  value={editingCell.roomNumber}
                  onChange={(e) => setEditingCell({ ...editingCell, roomNumber: e.target.value })}
                  placeholder="जैसे: Room 4"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                />
              </div>

              {/* Combined Multi-Class Assignment Box */}
              <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
                    <span>🔗 Combined Classes (एक साथ पढ़ने वाली कक्षाएं)</span>
                  </label>
                  {editingCell.combinedTargets.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-700 text-white text-[10px] font-black">
                      +{editingCell.combinedTargets.length} जोड़ी गईं
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-emerald-900 leading-snug">
                  यदि यही शिक्षक इसी पीरियड में 2 या अधिक कक्षाओं (जैसे M1 + M2 या 7th + 8th) को एक साथ पढ़ाते हैं, तो उन्हें यहाँ टिक करें:
                </p>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pt-0.5">
                  {allClassSectionTargets
                    .filter(
                      (t) =>
                        t.id.toLowerCase() !== `${editingCell.classKey}::${editingCell.sectionName}`.toLowerCase()
                    )
                    .map((target) => {
                      const isChecked = editingCell.combinedTargets.some(
                        (k) => k.toLowerCase() === target.id.toLowerCase()
                      );
                      return (
                        <button
                          key={target.id}
                          type="button"
                          onClick={() => {
                            const next = isChecked
                              ? editingCell.combinedTargets.filter(
                                  (k) => k.toLowerCase() !== target.id.toLowerCase()
                                )
                              : [...editingCell.combinedTargets, target.id];
                            setEditingCell({ ...editingCell, combinedTargets: next });
                          }}
                          className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                            isChecked
                              ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-100/60'
                          }`}
                        >
                          {isChecked ? '✓ ' : '+ '}
                          {target.label}
                        </button>
                      );
                    })}
                </div>
                <label className="flex items-center gap-2 pt-1 text-[11px] font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingCell.syncSubjectTeacher}
                    onChange={(e) =>
                      setEditingCell({ ...editingCell, syncSubjectTeacher: e.target.checked })
                    }
                    className="rounded accent-emerald-700"
                  />
                  <span>सभी चुनी कक्षाओं के Subject-Teacher व Marks Entry एक्सेस में भी सेव करें</span>
                </label>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleDeleteTimetableCell}
                  className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer"
                >
                  हटाएं
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingCell(null)}
                    className="px-3 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    रद्द करें
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveTimetableCell}
                    className="px-4 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black cursor-pointer"
                  >
                    सेव करें
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AcademicsManagerView;
