import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { ManagerPeriodBellPanel } from './ManagerPeriodBellPanel';
import {
  WEEKDAYS,
  WEEKDAY_LABELS_HI,
  STANDARD_CLASS_ORDER,
  isClassDisabledForSchool,
  normalizeClassToCanonicalKey,
  AcademicsSheetSyncStatus,
  AcademicsSupabaseSyncStatus,
  ProposalConflictDetail,
  applyTeacherProposalsToTimetableAndSections,
  autoFillTimetableForSession,
  computeClassSubjectCoverage,
  computeTeacherWorkloadMap,
  copySchoolDayTimetable,
  createPromotionLogId,
  detectClassSubjectsFromExistingData,
  detectProposalConflicts,
  ensureCustomSubjectInList,
  fetchAcademicsSheetSyncStatus,
  fetchAcademicsSyncBundleStatus,
  findFreeAndBusyTeachersAtSlot,
  findTeacherConflictsAtSlot,
  flushAcademicsToSheetNow,
  formatTime12Hr,
  getCombinedPeerTargets,
  getNextClassSuggestion,
  getPeriodSetForClass,
  getSubjectTargetWeeklyPeriods,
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
    options?: {
      deletedAssignmentIds?: string[];
      deletedProposalIds?: string[];
      immediateSync?: boolean;
      clearAllProposals?: boolean;
    }
  ) => Promise<{
    success?: boolean;
    serverOk?: boolean;
    supabaseSynced?: boolean;
    supabaseError?: string;
    supabaseState?: AcademicsSupabaseSyncStatus;
    sheetSynced?: boolean;
    sheetQueued?: boolean;
    sheetError?: string;
    sheetSyncState?: AcademicsSheetSyncStatus;
  } | void> | void;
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
  const [subTab, setSubTab] = useState<AcademicsSubTab>(initialSubTab || 'master');
  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);
  const [saving, setSaving] = useState(false);
  const [isSheetSyncing, setIsSheetSyncing] = useState(false);
  const [lastSheetSyncState, setLastSheetSyncState] = useState<'idle' | 'queued' | 'synced' | 'local_only'>('idle');
  const [lastSheetSyncError, setLastSheetSyncError] = useState<string>('');
  const [supabaseSyncState, setSupabaseSyncState] = useState<AcademicsSupabaseSyncStatus | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const latestConfigRef = useRef<AcademicsConfigSnapshot>(config);
  useEffect(() => {
    latestConfigRef.current = config;
  }, [config]);

  useEffect(() => {
    let active = true;
    void fetchAcademicsSyncBundleStatus().then(({ sheetSyncState, supabaseState }) => {
      if (!active) return;
      if (supabaseState) setSupabaseSyncState(supabaseState);
      if (sheetSyncState) {
        if (sheetSyncState.status === 'synced') {
          setLastSheetSyncState('synced');
          setLastSheetSyncError('');
        } else if (sheetSyncState.status === 'queued' || sheetSyncState.status === 'syncing') {
          setLastSheetSyncState('queued');
        } else if (sheetSyncState.status === 'error') {
          setLastSheetSyncState('local_only');
          setLastSheetSyncError(sheetSyncState.error || '');
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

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

  const allKnownClassKeys = useMemo(() => {
    const keys = new Set<string>(STANDARD_CLASS_ORDER);
    Object.keys(classMap || {}).forEach((k) => {
      const ck = k.trim();
      if (ck) keys.add(ck);
    });
    config.sections.forEach((s) => {
      const ck = s.classKey.trim();
      if (ck) keys.add(ck);
    });
    students.forEach((st) => {
      const c = String(st.Class || '').trim();
      if (c && !keys.has(c)) {
        const foundKey = Object.entries(classMap || {}).find(
          ([, name]) => String(name || '').toLowerCase() === c.toLowerCase()
        )?.[0];
        if (!foundKey) keys.add(c);
      }
    });
    return Array.from(keys);
  }, [classMap, config.sections, students]);

  const allClassKeys = useMemo(() => {
    return allKnownClassKeys.filter((ck) => !isClassDisabledForSchool(ck, config.disabledClassKeys));
  }, [allKnownClassKeys, config.disabledClassKeys]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  const pollBackgroundSyncCompletion = () => {
    setTimeout(async () => {
      const { sheetSyncState: st, supabaseState: sb } = await fetchAcademicsSyncBundleStatus();
      if (sb) setSupabaseSyncState(sb);
      if (!st) return;
      if (st.status === 'synced') {
        setLastSheetSyncState('synced');
        setLastSheetSyncError('');
      } else if (st.status === 'error') {
        setLastSheetSyncState('local_only');
        setLastSheetSyncError(st.error || '');
      } else if (st.status === 'queued' || st.status === 'syncing') {
        pollBackgroundSyncCompletion();
      }
    }, 2000);
  };

  const commitConfig = async (
    next: AcademicsConfigSnapshot,
    msg?: string,
    options?: {
      deletedAssignmentIds?: string[];
      deletedProposalIds?: string[];
      immediateSync?: boolean;
      clearAllProposals?: boolean;
    }
  ) => {
    latestConfigRef.current = next;
    // Immediate optimistic local UI update (0ms wait)
    if (onLocalConfigUpdated) {
      onLocalConfigUpdated(next);
    }
    if (msg) {
      showToast(msg);
    }
    setSaving(true);
    try {
      const res = await onSaveConfig(next, options);
      if (res && typeof res === 'object') {
        if (res.supabaseState) {
          setSupabaseSyncState(res.supabaseState);
        }
        if (res.success === false) {
          setLastSheetSyncState('local_only');
          const errReason = res.sheetError || res.supabaseError || 'कृपया दोबारा लॉगिन या सेटिंग जांचें';
          setLastSheetSyncError(errReason);
          showToast(`⚠️ सर्वर/Sheet पर सेव नहीं हो सका: ${errReason}`);
        } else if (res.sheetQueued) {
          setLastSheetSyncState('queued');
          setLastSheetSyncError('');
          pollBackgroundSyncCompletion();
        } else if (res.sheetSynced) {
          setLastSheetSyncState('synced');
          setLastSheetSyncError('');
          if (msg && options?.immediateSync) showToast(`${msg} · ☁️ Sheet सिंक ✓`);
        } else {
          setLastSheetSyncState('local_only');
          setLastSheetSyncError(res.sheetError || res.sheetSyncState?.error || '');
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const handleFlushSheetNow = async () => {
    if (isSheetSyncing) return;
    setIsSheetSyncing(true);
    try {
      const res = await flushAcademicsToSheetNow();
      if (res.supabaseState) {
        setSupabaseSyncState(res.supabaseState);
      }
      if (res.sheetSynced) {
        setLastSheetSyncState('synced');
        setLastSheetSyncError('');
        showToast('☁️ सभी बदलाव Google Sheet व Supabase में सेव हो गए!');
      } else {
        setLastSheetSyncState('local_only');
        const errText = res.sheetError || res.sheetSyncState?.error || 'Apps Script जाँचें';
        setLastSheetSyncError(errText);
        showToast(
          res.supabaseSynced
            ? `Supabase लाइव सिंक ✓ (पर Google Sheet त्रुटि: ${errText})`
            : `⚠️ ${errText}`
        );
      }
    } finally {
      setIsSheetSyncing(false);
    }
  };

  const handleManualSheetRefresh = async () => {
    if (!onRefreshFromSheet || isSheetSyncing) return;
    setIsSheetSyncing(true);
    try {
      // Push any queued/unsynced local edits before pulling so new periods are never lost
      const { sheetSyncState: st, supabaseState: sb } = await fetchAcademicsSyncBundleStatus();
      if (sb) setSupabaseSyncState(sb);
      if (
        lastSheetSyncState === 'queued' ||
        lastSheetSyncState === 'local_only' ||
        st?.status === 'queued' ||
        st?.status === 'syncing' ||
        st?.status === 'error'
      ) {
        const flushRes = await flushAcademicsToSheetNow();
        if (flushRes.supabaseState) setSupabaseSyncState(flushRes.supabaseState);
        if (!flushRes.sheetSynced && !flushRes.supabaseSynced) {
          setLastSheetSyncState('local_only');
          const errText = flushRes.sheetError || flushRes.sheetSyncState?.error || 'Apps Script जाँचें';
          setLastSheetSyncError(errText);
          showToast(
            `⚠️ पहले स्थानीय बदलाव सिंक नहीं हो सके (${errText}) — मौजूदा टाइमटेबल सुरक्षित रखा गया है`
          );
          return;
        }
        if (flushRes.sheetSynced) {
          setLastSheetSyncState('synced');
          setLastSheetSyncError('');
        }
      }
      const ok = await onRefreshFromSheet();
      if (ok !== false) {
        showToast('🔄 लाइव Academics व Timetable डेटा सिंक हो गया!');
      } else {
        setLastSheetSyncState('local_only');
        showToast('⚠️ Sheet से सिंक नहीं हो सका — Apps Script Deploy/URL जाँचें');
      }
    } catch (e: any) {
      setLastSheetSyncState('local_only');
      setLastSheetSyncError(e?.message || 'Sheet सिंक त्रुटि');
      showToast('⚠️ सिंक करते समय त्रुटि आई');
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
  const [confirmClearProposals, setConfirmClearProposals] = useState(false);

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
    // Automatically push verified timetable & sections to Google Sheet in background
    flushAcademicsToSheetNow()
      .then((res) => {
        if (res.sheetSynced) {
          setLastSheetSyncState('synced');
        }
      })
      .catch(() => {});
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
  const [showMissingSubjectsPanel, setShowMissingSubjectsPanel] = useState<boolean>(false);
  const [showWholeSchoolCopyBar, setShowWholeSchoolCopyBar] = useState<boolean>(false);
  const [wholeSchoolCopyDays, setWholeSchoolCopyDays] = useState<WeekdayKey[]>(['Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
  const [wholeSchoolCopyMode, setWholeSchoolCopyMode] = useState<'fill_empty' | 'replace'>('fill_empty');
  const [showSubjectMatrixModal, setShowSubjectMatrixModal] = useState<boolean>(false);
  const [showMasterMoreTools, setShowMasterMoreTools] = useState<boolean>(false);
  const [matrixCopySourceId, setMatrixCopySourceId] = useState<string>('');
  const [matrixCopyTargets, setMatrixCopyTargets] = useState<string[]>([]);
  const [matrixQuickSubName, setMatrixQuickSubName] = useState<string>('');

  const masterPeriodSet = useMemo(
    () => config.periodSets.find((p) => p.id === masterPeriodSetId) || config.periodSets[0],
    [config.periodSets, masterPeriodSetId]
  );

  const allWeekConflicts = useMemo(
    () => scanTimetableConflicts(config, teachers),
    [config, teachers]
  );

  const allClassCoverage = useMemo(() => {
    return allClassSectionTargets.map((target) => ({
      ...target,
      coverage: computeClassSubjectCoverage({
        config,
        classKey: target.classKey,
        sectionName: target.sectionName,
        teachers,
      }),
    }));
  }, [allClassSectionTargets, config, teachers]);

  const totalMissingPeriodsSchool = useMemo(
    () => allClassCoverage.reduce((sum, item) => sum + item.coverage.missingPeriodsCount, 0),
    [allClassCoverage]
  );

  const handleAutoDetectSubjectsFromData = async () => {
    const res = detectClassSubjectsFromExistingData({
      config,
      allClassSectionTargets,
    });
    if (res.addedLinks === 0 && res.nextSubjects.length === config.subjects.length) {
      showToast('ℹ️ पहले से मौजूद टाइमटेबल/प्रस्ताव के सभी विषय पहले ही जुड़े हुए हैं');
      return;
    }
    await commitConfig(
      { ...config, subjects: res.nextSubjects, sections: res.nextSections },
      `✅ ${res.updatedClasses} कक्षाओं में ${res.addedLinks} विषय अपने-आप जुड़ गए!`
    );
  };

  const handleWholeSchoolDayCopy = async () => {
    const res = copySchoolDayTimetable({
      config,
      sourceDay: masterDay,
      targetDays: wholeSchoolCopyDays,
      mode: wholeSchoolCopyMode,
    });
    if (res.copiedCount === 0) {
      showToast(`⚠️ ${WEEKDAY_LABELS_HI[masterDay]} में कोई पीरियड नहीं मिला या चुने गए स्लॉट पहले से भरे हैं`);
      return;
    }
    await commitConfig(
      { ...config, timetable: res.nextTimetable },
      `✅ पूरे स्कूल के ${res.copiedCount} पीरियड ${WEEKDAY_LABELS_HI[masterDay]} से कॉपी हो गए!`
    );
    setShowWholeSchoolCopyBar(false);
  };

  const handleAutoFillRemainingPeriods = async () => {
    const res = autoFillTimetableForSession({
      config,
      teachers,
      allClassSectionTargets,
    });
    if (res.placedCount === 0) {
      showToast(
        res.unplacedCount > 0
          ? `⚠️ खाली स्लॉट/बिना टकराव टीचर नहीं मिले (${res.unplacedNotes[0] || ''})`
          : '✅ सभी कक्षाओं के निर्धारित विषय-पीरियड पहले से पूरे हैं!'
      );
      return;
    }
    await commitConfig(
      { ...config, timetable: res.nextTimetable },
      `✨ ${res.placedCount} बचे हुए पीरियड बिना किसी टकराव अपने-आप सेट हो गए!${res.unplacedCount > 0 ? ` (${res.unplacedCount} शेष)` : ''}`
    );
  };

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
    applyDays: WeekdayKey[];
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
    sectionOverride?: string,
    presetSubjectId?: string
  ) => {
    const targetClassKey = classKeyOverride || ttClassKey;
    const targetSection = sectionOverride || effectiveTtSection;
    const existing = getTimetableCell(day, slot.id, targetClassKey, targetSection);
    const secCfg = config.sections.find(
      (s) =>
        s.classKey.toLowerCase() === targetClassKey.toLowerCase() &&
        s.sectionName.toLowerCase() === targetSection.toLowerCase()
    );
    const defaultSubjectId = presetSubjectId || existing?.subjectId || secCfg?.subjectIds?.[0] || config.subjects[0]?.id || '';
    const isKnownSub = config.subjects.some((s) => s.id === defaultSubjectId);
    const mappedTeacher =
      (presetSubjectId && secCfg?.subjectTeachers?.[presetSubjectId]) ||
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
      applyDays: [day],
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
    const targetDays = editingCell.applyDays.length > 0 ? editingCell.applyDays : [editingCell.day];
    const out: Array<TimetableEntry & { conflictDay: WeekdayKey }> = [];
    for (const d of targetDays) {
      const dayConflicts = findTeacherConflictsAtSlot(config.timetable, {
        sessionId: config.activeSessionId,
        day: d,
        periodId: editingCell.slot.id,
        teacherId: editingCell.teacherId,
        ignoreClassKey: editingCell.classKey,
        ignoreSectionName: editingCell.sectionName,
        subjectId: editingCell.subjectId,
        subjectName: resolvedSubName,
        combinedWith: editingCell.combinedTargets,
      }).filter((c) => !selectedSet.has(`${c.classKey}::${c.sectionName}`.toLowerCase()));
      dayConflicts.forEach((c) => out.push({ ...c, conflictDay: d }));
    }
    return out;
  }, [editingCell, config.timetable, config.subjects, config.activeSessionId]);

  const handleSaveTimetableCell = async () => {
    if (!editingCell) return;
    const baseCfg = latestConfigRef.current;
    let workingSubjects = [...baseCfg.subjects];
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
    const targetDays = editingCell.applyDays.length > 0 ? editingCell.applyDays : [editingCell.day];
    const targetDaySet = new Set(targetDays);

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

    const preserved = baseCfg.timetable.filter((e) => {
      if (
        e.sessionId === baseCfg.activeSessionId &&
        targetDaySet.has(e.day) &&
        e.periodId === editingCell.slot.id
      ) {
        const k = `${e.classKey}::${e.sectionName}`.toLowerCase();
        if (replaceTargetSet.has(k)) return false;
      }
      return true;
    });

    const newEntries: TimetableEntry[] = [];
    for (const d of targetDays) {
      for (const targetKey of selectedTargets) {
        const [ck, secName = 'A'] = targetKey.split('::');
        const peers = selectedTargets.filter((k) => k.toLowerCase() !== targetKey.toLowerCase());
        newEntries.push({
          id: `${baseCfg.activeSessionId}::${ck}::${secName}::${d}::${editingCell.slot.id}`,
          sessionId: baseCfg.activeSessionId,
          classKey: ck,
          sectionName: secName,
          day: d,
          periodId: editingCell.slot.id,
          subjectId: subj.id,
          subjectName: subj.name,
          teacherId: teacher?.User_ID || '',
          teacherName: teacher?.Name || 'Unassigned',
          roomNumber: editingCell.roomNumber.trim(),
          combinedWith: peers.length > 0 ? peers : undefined,
        });
      }
    }

    let nextSections = baseCfg.sections;
    if (editingCell.syncSubjectTeacher && teacher?.User_ID) {
      nextSections = [...baseCfg.sections];
      selectedTargets.forEach((targetKey) => {
        const [ck, secName = 'A'] = targetKey.split('::');
        const idx = nextSections.findIndex(
          (s) =>
            s.classKey.toLowerCase() === ck.toLowerCase() &&
            s.sectionName.toLowerCase() === secName.toLowerCase()
        );
        if (idx >= 0) {
          const cur = nextSections[idx];
          const nextSubIds = (cur.subjectIds || []).includes(subj.id)
            ? cur.subjectIds || []
            : [...(cur.subjectIds || []), subj.id];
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
    const dayLabel =
      targetDays.length === WEEKDAYS.length
        ? 'पूरा सप्ताह (सोम–शनि)'
        : targetDays.length === 1
        ? WEEKDAY_LABELS_HI[targetDays[0]]
        : `${targetDays.length} दिन`;

    setEditingCell(null);
    await commitConfig(
      { ...baseCfg, subjects: workingSubjects, timetable: [...preserved, ...newEntries], sections: nextSections },
      combinedCount > 1
        ? `✅ ${dayLabel} (${editingCell.slot.label}) — ${combinedCount} Combined कक्षाओं के लिए तुरंत सेव!`
        : `✅ ${dayLabel} (${editingCell.slot.label}) तुरंत सेव!`
    );
  };

  const handleDeleteTimetableCell = async () => {
    if (!editingCell) return;
    const baseCfg = latestConfigRef.current;
    const currentTarget = `${editingCell.classKey}::${editingCell.sectionName}`.toLowerCase();
    const targetDays = editingCell.applyDays.length > 0 ? editingCell.applyDays : [editingCell.day];
    const deleteIds = new Set(
      targetDays.map(
        (d) =>
          `${baseCfg.activeSessionId}::${editingCell.classKey}::${editingCell.sectionName}::${d}::${editingCell.slot.id}`.toLowerCase()
      )
    );
    const targetDaySet = new Set(targetDays);

    const filtered = baseCfg.timetable
      .filter((e) => !deleteIds.has(e.id.toLowerCase()))
      .map((e) => {
        if (
          e.sessionId === baseCfg.activeSessionId &&
          targetDaySet.has(e.day) &&
          e.periodId === editingCell.slot.id &&
          Array.isArray(e.combinedWith)
        ) {
          const nextCombined = e.combinedWith.filter((k) => k.toLowerCase() !== currentTarget);
          return { ...e, combinedWith: nextCombined.length > 0 ? nextCombined : undefined };
        }
        return e;
      });
    setEditingCell(null);
    await commitConfig(
      { ...baseCfg, timetable: filtered },
      targetDays.length > 1
        ? `🗑️ ${targetDays.length} दिनों से (${editingCell.slot.label}) तुरंत हटाया गया`
        : '🗑️ पीरियड तुरंत हटाया गया'
    );
  };

  const handleCopyDayTimetable = async () => {
    const baseCfg = latestConfigRef.current;
    const sourceEntries = baseCfg.timetable.filter(
      (e) =>
        e.sessionId === baseCfg.activeSessionId &&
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
    const preserved = baseCfg.timetable.filter(
      (e) =>
        !(
          e.sessionId === baseCfg.activeSessionId &&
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
          id: `${baseCfg.activeSessionId}::${ttClassKey}::${effectiveTtSection}::${tDay}::${src.periodId}`,
          day: tDay,
        });
      }
    }

    await commitConfig(
      { ...baseCfg, timetable: [...preserved, ...clones] },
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

  const handleToggleSchoolClassActive = async (classKey: string) => {
    const canonical = normalizeClassToCanonicalKey(classKey) || classKey;
    const currentDisabled = Array.isArray(config.disabledClassKeys) ? config.disabledClassKeys : [];
    const currentlyDisabled = isClassDisabledForSchool(canonical, currentDisabled);

    if (!currentlyDisabled && allClassKeys.length <= 1) {
      showToast('⚠️ कम से कम 1 कक्षा स्कूल में सक्रिय रहनी चाहिए');
      return;
    }

    const nextDisabled = currentlyDisabled
      ? currentDisabled.filter(
          (dk) =>
            dk.toLowerCase() !== canonical.toLowerCase() &&
            normalizeClassToCanonicalKey(dk).toLowerCase() !== canonical.toLowerCase()
        )
      : Array.from(new Set([...currentDisabled, canonical]));

    const clsLabel = getClassName(canonical);
    await commitConfig(
      { ...config, disabledClassKeys: nextDisabled },
      currentlyDisabled
        ? `✅ कक्षा "${clsLabel}" इस स्कूल के लिए चालू (Active) कर दी गई`
        : `✅ कक्षा "${clsLabel}" इस स्कूल के लिए बंद (Hidden) कर दी गई — अन्य स्कूलों में यह चालू रहेगी`
    );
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

  useEffect(() => {
    if (allClassKeys.length === 0) return;
    if (!allClassKeys.includes(ttClassKey)) setTtClassKey(allClassKeys[0]);
    if (!allClassKeys.includes(secFilterClass)) {
      const nextCk = allClassKeys[0];
      setSecFilterClass(nextCk);
      const firstSec = config.sections.find((s) => s.classKey.toLowerCase() === nextCk.toLowerCase());
      if (firstSec) setSelectedSectionId(firstSec.id);
    }
    if (!allClassKeys.includes(subClassKey)) setSubClassKey(allClassKeys[0]);
    if (!allClassKeys.includes(promoFromClass)) setPromoFromClass(allClassKeys[0]);
  }, [allClassKeys, ttClassKey, secFilterClass, subClassKey, promoFromClass, config.sections]);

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

        {/* Compact Session, Supabase & Sheet Sync Footer Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 text-[11px]">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            {supabaseSyncState?.configured && (
              supabaseSyncState.synced ? (
                <span className="inline-flex items-center gap-1 text-emerald-800 font-bold">
                  <i className="fa-solid fa-database text-emerald-600"></i>
                  <span>Supabase लाइव ✓</span>
                </span>
              ) : supabaseSyncState.error ? (
                <span className="inline-flex items-center gap-1 text-rose-700 font-bold" title={supabaseSyncState.error}>
                  <i className="fa-solid fa-database text-rose-600"></i>
                  <span className="truncate max-w-[260px]">Supabase: {supabaseSyncState.error}</span>
                </span>
              ) : null
            )}
            {lastSheetSyncState === 'queued' && (
              <span className="inline-flex items-center gap-2 text-indigo-800 font-black">
                <span>⏳ Sheet बैकग्राउंड में सेव हो रहा है...</span>
                <button
                  type="button"
                  onClick={handleFlushSheetNow}
                  disabled={isSheetSyncing}
                  className="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold cursor-pointer"
                >
                  अभी सेव करें
                </button>
              </span>
            )}
            {lastSheetSyncState === 'synced' && (
              <span className="text-emerald-800 font-bold flex items-center gap-1">
                <i className="fa-solid fa-cloud-arrow-up text-emerald-600"></i>
                <span>✓ Sheet ऑटो-सिंक चालू</span>
              </span>
            )}
            {lastSheetSyncState === 'local_only' && (
              <span className="inline-flex flex-wrap items-center gap-1.5 text-amber-900 font-bold">
                <span>
                  ⚠️ Sheet सिंक त्रुटि:{' '}
                  <span className="font-semibold text-rose-700">
                    {lastSheetSyncError || 'Apps Script URL/अनुमति जांचें'}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={handleFlushSheetNow}
                  disabled={isSheetSyncing}
                  className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-bold cursor-pointer disabled:opacity-60"
                >
                  पुनः सिंक करें
                </button>
                {onOpenSheetSetup && (
                  <button
                    type="button"
                    onClick={onOpenSheetSetup}
                    className="px-2 py-0.5 rounded border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-950 text-[10px] font-bold cursor-pointer"
                  >
                    सेटिंग खोलें
                  </button>
                )}
              </span>
            )}
          </div>

          {onRefreshFromSheet && (
            <button
              type="button"
              onClick={handleManualSheetRefresh}
              disabled={isSheetSyncing}
              className="px-2.5 py-1 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-60 text-emerald-900 text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <i
                className={`fa-solid ${isSheetSyncing ? 'fa-circle-notch fa-spin' : 'fa-arrows-rotate'}`}
                aria-hidden="true"
              ></i>
              <span>{isSheetSyncing ? 'सिंक...' : 'लाइव रीफ्रेश'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Simplified 4-Tab Navigation + Optional Manager Teaching Link */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-2 rounded-2xl border border-slate-200">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              {
                id: 'master',
                match: subTab === 'master' || subTab === 'timetable',
                label: '🏫 मास्टर टाइमटेबल',
                badge: 0,
              },
              {
                id: 'proposals',
                match: subTab === 'proposals',
                label: '📥 टीचर वेरिफाई इनबॉक्स',
                badge: pendingProposalsCount,
              },
              {
                id: 'sections',
                match: subTab === 'sections',
                label: '📚 सेक्शन व विषय',
                badge: 0,
              },
              {
                id: 'workload',
                match: subTab === 'workload' || subTab === 'periods' || subTab === 'sessions',
                label: '⚙️ स्कूल सेटअप, बदली व सत्र',
                badge: 0,
              },
            ] as Array<{ id: AcademicsSubTab; match: boolean; label: string; badge: number }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs sm:text-[13px] font-bold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                tab.match
                  ? 'bg-[#0c2340] text-amber-300'
                  : tab.badge > 0
                  ? 'bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300'
                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              {tab.badge > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-black tabular-nums">
                  {tab.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {activeTeachingManager && (
          <button
            type="button"
            onClick={() => setSubTab(subTab === 'my_teaching' ? 'master' : 'my_teaching')}
            className={`px-3 py-2 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 border transition-colors ${
              subTab === 'my_teaching'
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-200'
            }`}
          >
            👨‍🏫 मेरी टीचिंग{activeManagerPendingAssignmentsCount > 0 ? ` (${activeManagerPendingAssignmentsCount})` : ''}
          </button>
        )}
      </div>

      {/* Sub-navigation strip when inside Operations & Settings (Substitution / Bell Sets / Sessions) */}
      {(subTab === 'workload' || subTab === 'periods' || subTab === 'sessions') && (
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-50 p-1.5 rounded-xl border border-slate-200">
          {(
            [
              { id: 'workload', label: '🔄 बदली व खाली टीचर (Substitution)' },
              { id: 'periods', label: '🕒 पीरियड टाइमिंग (Bell Sets)' },
              { id: 'sessions', label: '🎓 सत्र व प्रमोशन (Session Rollover)' },
            ] as Array<{ id: AcademicsSubTab; label: string }>
          ).map((op) => (
            <button
              key={op.id}
              type="button"
              onClick={() => setSubTab(op.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                subTab === op.id
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {op.label}
            </button>
          ))}
        </div>
      )}

      {/* TODAY ABSENT TEACHER -> AUTO SUBSTITUTION SUGGESTION STRIP */}
      {subTab === 'master' && absentOrLeaveToday.length > 0 && (() => {
        const todayDate = getTodayDateString();
        const todayWd = getTodayWeekdayKey();
        const absentTeacherIds = new Set(absentOrLeaveToday.map((r) => String(r.userId || '').trim().toLowerCase()));
        const absentNames = new Set(absentOrLeaveToday.map((r) => String(r.userName || '').trim().toLowerCase()));
        const affectedPeriods = config.timetable.filter((e) => {
          if (e.sessionId !== config.activeSessionId || e.day !== todayWd) return false;
          const tId = String(e.teacherId || '').trim().toLowerCase();
          const tNm = String(e.teacherName || '').trim().toLowerCase();
          return (tId && absentTeacherIds.has(tId)) || (tNm && absentNames.has(tNm));
        });
        return (
          <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3.5 space-y-2.5 no-print">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-black text-amber-950 flex items-center gap-2">
                <i className="fa-solid fa-user-clock text-rose-600"></i>
                <span>
                  आज छुट्टी / अनुपस्थित टीचर ({absentOrLeaveToday.map((r) => r.userName).join(', ')}) —{' '}
                  {affectedPeriods.length > 0
                    ? `${affectedPeriods.length} पीरियड में बदली की ज़रूरत`
                    : 'कोई प्रभावित पीरियड नहीं'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSubTab('workload')}
                className="px-2.5 py-1 rounded-lg bg-[#0c2340] text-amber-300 text-[11px] font-bold cursor-pointer"
              >
                पूरा बदली रजिस्टर →
              </button>
            </div>
            {affectedPeriods.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                {affectedPeriods.slice(0, 6).map((entry) => {
                  const alreadySub = config.substitutions.find(
                    (s) =>
                      s.date === todayDate &&
                      s.periodId === entry.periodId &&
                      s.classKey === entry.classKey &&
                      s.sectionName === entry.sectionName
                  );
                  const slotObj = masterPeriodSet.slots.find((sl) => sl.id === entry.periodId);
                  const fb = findFreeAndBusyTeachersAtSlot(
                    config.timetable,
                    config.substitutions,
                    config.activeSessionId,
                    todayWd,
                    entry.periodId,
                    todayDate,
                    teachers
                  );
                  const eligibleFree = fb.freeTeachers.filter(
                    (ft) => !absentTeacherIds.has(String(ft.User_ID || '').trim().toLowerCase())
                  );
                  return (
                    <div key={entry.id} className="bg-white rounded-xl border border-amber-200 p-2.5 text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-1 font-bold text-slate-900">
                        <span>{getClassName(entry.classKey)}-{entry.sectionName} · {entry.subjectName}</span>
                        <span className="text-[11px] text-slate-500">{slotObj?.label || entry.periodId}</span>
                      </div>
                      <div className="text-[11px] text-rose-700">अनुपस्थित: {entry.teacherName}</div>
                      {alreadySub ? (
                        <div className="text-[11px] font-bold text-emerald-700">
                          ✓ बदली तय: {alreadySub.substituteTeacherName}
                        </div>
                      ) : eligibleFree.length > 0 ? (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {eligibleFree.slice(0, 3).map((ft) => (
                            <button
                              key={ft.User_ID || ft.Name}
                              type="button"
                              disabled={saving}
                              onClick={async () => {
                                const newSub: TeacherSubstitution = {
                                  id: `sub_${Date.now().toString(36)}`,
                                  sessionId: config.activeSessionId,
                                  date: todayDate,
                                  day: todayWd,
                                  periodId: entry.periodId,
                                  periodLabel: slotObj?.label || entry.periodId,
                                  classKey: entry.classKey,
                                  sectionName: entry.sectionName,
                                  subjectName: entry.subjectName,
                                  originalTeacherId: entry.teacherId || '',
                                  originalTeacherName: entry.teacherName || '',
                                  substituteTeacherId: ft.User_ID,
                                  substituteTeacherName: ft.Name,
                                  reason: 'Auto Substitution (Staff Absent)',
                                  createdAt: new Date().toISOString(),
                                };
                                await commitConfig(
                                  { ...config, substitutions: [newSub, ...config.substitutions] },
                                  `✅ ${ft.Name} को ${getClassName(entry.classKey)}-${entry.sectionName} की बदली दी गई`
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer"
                            >
                              + {ft.Name.split(' ')[0]} को दें
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="text-[10px] text-amber-800">इस पीरियड में कोई खाली शिक्षक नहीं</div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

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
            {pendingProposalsCount > 0 && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2 no-print">
                <div className="text-xs text-amber-950 font-semibold">
                  📥 {pendingProposalsCount} टीचर / क्लास-टीचर प्रस्ताव Verify के लिए तैयार हैं — 1-क्लिक में टाइमटेबल व Google Sheet में सेव करें।
                </div>
                <button
                  type="button"
                  onClick={() => setSubTab('proposals')}
                  className="px-3.5 py-1.5 rounded-xl bg-[#0c2340] text-amber-300 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
                >
                  Verify Inbox खोलें ({pendingProposalsCount}) →
                </button>
              </div>
            )}

            {/* Master Header + Summary + Clean 3-Action Toolbar */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900">
                    🏫 पूरे स्कूल का मास्टर टाइमटेबल
                  </h3>
                  <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {filledCount} / {totalPossibleSlots} सेट · {allClassSectionTargets.length} कक्षाएं
                    {combinedSlotCount > 0 ? ` · ${combinedSlotCount} Combined` : ''}
                  </div>
                </div>
                <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200 no-print">
                  <button
                    type="button"
                    onClick={() => setSubTab('master')}
                    className="px-2.5 py-1 rounded-lg bg-white text-slate-900 shadow-xs text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    पूरा स्कूल (1 दिन)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('timetable')}
                    className="px-2.5 py-1 rounded-lg text-slate-600 hover:text-slate-900 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    कक्षा-वार (Mon–Sat)
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 relative">
                <button
                  type="button"
                  onClick={() => setShowSubjectMatrixModal(true)}
                  className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-200 text-xs font-bold cursor-pointer no-print whitespace-nowrap shrink-0"
                >
                  📚 विषय सेटअप
                </button>
                <button
                  type="button"
                  onClick={() => setShowMissingSubjectsPanel((v) => !v)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer no-print transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    totalMissingPeriodsSchool > 0
                      ? 'bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300'
                      : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200'
                  }`}
                >
                  🔍 छूटे विषय ({totalMissingPeriodsSchool})
                </button>
                {allWeekConflicts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowConflictResolver((v) => !v)}
                    className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer no-print whitespace-nowrap shrink-0 tabular-nums"
                  >
                    🔧 टकराव ({allWeekConflicts.length})
                  </button>
                )}
                <div className="relative no-print">
                  <button
                    type="button"
                    onClick={() => setShowMasterMoreTools((v) => !v)}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    🛠️ टूल्स ▾
                  </button>
                  {showMasterMoreTools && (
                    <div className="absolute right-0 mt-1.5 w-56 bg-white rounded-xl border border-slate-200 shadow-lg z-30 p-1.5 space-y-1 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setShowWholeSchoolCopyBar((v) => !v);
                          setShowMasterMoreTools(false);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 font-semibold text-slate-800 cursor-pointer"
                      >
                        📅 दिन कॉपी (Mon → Week)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowMasterMoreTools(false);
                          handleAutoFillRemainingPeriods();
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-emerald-50 font-semibold text-emerald-800 cursor-pointer"
                      >
                        ✨ बचे पीरियड Auto-Fill
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowConflictResolver((v) => !v);
                          setShowMasterMoreTools(false);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 font-semibold text-slate-800 cursor-pointer tabular-nums"
                      >
                        🔧 टकराव जांचें ({allWeekConflicts.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowMasterMoreTools(false);
                          window.print();
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 font-semibold text-slate-800 cursor-pointer"
                      >
                        🖨️ प्रिंट चार्ट
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* MISSING SUBJECTS PER CLASS TRACKER */}
            {showMissingSubjectsPanel && (
              <div className="p-4 rounded-2xl border border-amber-300 bg-amber-50/60 space-y-3 no-print">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs sm:text-sm font-black text-slate-900">
                      🔍 कक्षा-वाइज छूटे हुए विषय और साप्ताहिक पीरियड (Missing Subject Tracker · Mon–Sat)
                    </h4>
                    <p className="text-[11px] text-slate-700 mt-0.5">
                      यह चार्ट आपके Class × Subject सेटअप के आधार पर दिखाता है कि किस कक्षा में कौन-सा विषय अभी कितना बाकी है। किसी छूटे विषय पर क्लिक करके सीधे आज का खाली पीरियड भरें।
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAutoDetectSubjectsFromData}
                      className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-indigo-50 border border-indigo-300 text-indigo-900 text-xs font-bold cursor-pointer whitespace-nowrap"
                    >
                      ⚡ पुराने डेटा से Auto-Detect
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSubjectMatrixModal(true)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#0c2340] text-amber-300 text-xs font-black cursor-pointer whitespace-nowrap"
                    >
                      📚 विषय चार्ट बदलें
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowMissingSubjectsPanel(false)}
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      बंद करें ✕
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-amber-200 bg-white">
                  <table className="w-full min-w-[720px] text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-900 text-white">
                        <th className="p-2.5 text-left font-black w-32">कक्षा / सेक्शन</th>
                        <th className="p-2.5 text-center font-black w-28">कुल विषय</th>
                        <th className="p-2.5 text-center font-black w-32">सेट / लक्ष्य (Mon–Sat)</th>
                        <th className="p-2.5 text-left font-black">छूटे हुए विषय (Missing — क्लिक करके सीधे सेट करें)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {allClassCoverage.map(({ id, label, classKey, sectionName, coverage }) => {
                        const missingItems = coverage.items.filter((it) => it.remaining > 0);
                        return (
                          <tr key={id} className="hover:bg-slate-50/70">
                            <td className="p-2.5 font-black text-slate-900 whitespace-nowrap">
                              {label}
                            </td>
                            <td className="p-2.5 text-center font-bold text-slate-700 tabular-nums">
                              {coverage.totalSubjectsCount} विषय
                            </td>
                            <td className="p-2.5 text-center font-black tabular-nums">
                              <span
                                className={
                                  coverage.missingPeriodsCount === 0 && coverage.totalSubjectsCount > 0
                                    ? 'text-emerald-700'
                                    : 'text-amber-800'
                                }
                              >
                                {coverage.totalScheduledPeriods} / {coverage.totalTargetPeriods}
                              </span>
                            </td>
                            <td className="p-2.5">
                              {coverage.totalSubjectsCount === 0 ? (
                                <button
                                  type="button"
                                  onClick={() => setShowSubjectMatrixModal(true)}
                                  className="text-xs font-bold text-indigo-700 underline cursor-pointer"
                                >
                                  + इस कक्षा के विषय चुनें
                                </button>
                              ) : missingItems.length === 0 ? (
                                <span className="text-xs font-black text-emerald-700">
                                  ✅ सभी विषय पूरे हैं ({coverage.emptySlotsCount} अतिरिक्त स्लॉट खाली)
                                </span>
                              ) : (
                                <div className="flex flex-wrap gap-1.5">
                                  {missingItems.map((it) => {
                                    const firstEmptySlot = teachingSlots.find(
                                      (sl) => !getTimetableCell(masterDay, sl.id, classKey, sectionName)
                                    );
                                    return (
                                      <button
                                        key={it.subject.id}
                                        type="button"
                                        onClick={() => {
                                          if (firstEmptySlot) {
                                            openTimetableCellEditor(
                                              masterDay,
                                              firstEmptySlot,
                                              classKey,
                                              sectionName,
                                              it.subject.id
                                            );
                                          } else {
                                            showToast(
                                              `ℹ️ ${WEEKDAY_LABELS_HI[masterDay]} में ${label} के सभी पीरियड भरे हैं — दूसरा दिन चुनें`
                                            );
                                          }
                                        }}
                                        title={
                                          firstEmptySlot
                                            ? `${WEEKDAY_LABELS_HI[masterDay]} · ${firstEmptySlot.label} में ${it.subject.name} सेट करें`
                                            : `${WEEKDAY_LABELS_HI[masterDay]} भरा है`
                                        }
                                        className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-900 text-[11px] font-bold cursor-pointer tabular-nums"
                                      >
                                        {it.subject.name} ({it.scheduledCount}/{it.targetPerWeek})
                                        {it.assignedTeacherName ? ` · ${it.assignedTeacherName.split(' ')[0]}` : ''}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* WHOLE-SCHOOL DAY COPY BAR */}
            {showWholeSchoolCopyBar && (
              <div className="p-4 rounded-2xl border border-indigo-200 bg-indigo-50/70 space-y-3 no-print">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs sm:text-sm font-black text-slate-900">
                      📅 पूरे स्कूल का टाइमटेबल कॉपी करें ({WEEKDAY_LABELS_HI[masterDay]} → अन्य दिन)
                    </h4>
                    <p className="text-[11px] text-slate-600">
                      सभी कक्षाओं का {WEEKDAY_LABELS_HI[masterDay]} का टाइमटेबल चुने हुए दिनों में 1 क्लिक में कॉपी करें।
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowWholeSchoolCopyBar(false)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    बंद करें ✕
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-slate-700">कहाँ कॉपी करें:</span>
                  {WEEKDAYS.filter((d) => d !== masterDay).map((d) => {
                    const checked = wholeSchoolCopyDays.includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() =>
                          setWholeSchoolCopyDays((prev) =>
                            checked ? prev.filter((x) => x !== d) : [...prev, d]
                          )
                        }
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                          checked
                            ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        {checked ? '✓ ' : ''}{WEEKDAY_LABELS_HI[d]}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-800">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="wholeSchoolCopyMode"
                        checked={wholeSchoolCopyMode === 'fill_empty'}
                        onChange={() => setWholeSchoolCopyMode('fill_empty')}
                        className="accent-indigo-600"
                      />
                      <span>केवल खाली स्लॉट भरें (सुरक्षित)</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="wholeSchoolCopyMode"
                        checked={wholeSchoolCopyMode === 'replace'}
                        onChange={() => setWholeSchoolCopyMode('replace')}
                        className="accent-rose-600"
                      />
                      <span>चुने दिनों को पूरा बदलें (Overwrite)</span>
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={handleWholeSchoolDayCopy}
                    disabled={wholeSchoolCopyDays.filter((d) => d !== masterDay).length === 0}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-black cursor-pointer shadow-xs whitespace-nowrap"
                  >
                    📋 सभी कक्षाओं में कॉपी करें
                  </button>
                </div>
              </div>
            )}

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
            initialViewMode="master_setup"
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
                <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setSubTab('master')}
                    className="px-2.5 py-1 rounded-lg text-slate-600 hover:text-slate-900 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    पूरा स्कूल (1 दिन)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('timetable')}
                    className="px-2.5 py-1 rounded-lg bg-white text-slate-900 shadow-xs text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    कक्षा-वार (Mon–Sat)
                  </button>
                </div>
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

        const groupedByTeacher = new Map<
          string,
          {
            key: string;
            teacherId: string;
            teacherName: string;
            isClassBundle: boolean;
            classLabel?: string;
            subjectCount?: number;
            items: TeacherPeriodProposal[];
          }
        >();
        filteredProposals.forEach((p) => {
          const isCt = p.proposalScope === 'class_teacher' && p.classKeys.length > 0;
          const k = isCt
            ? `ct::${p.classKeys[0].toLowerCase()}::${(p.sectionName || 'A').toLowerCase()}`
            : `self::${(p.teacherId || p.teacherName).toLowerCase()}`;
          if (!groupedByTeacher.has(k)) {
            const clsLabel = isCt ? `${getClassName(p.classKeys[0])}-${p.sectionName || 'A'}` : undefined;
            groupedByTeacher.set(k, {
              key: k,
              teacherId: p.submittedById || p.teacherId,
              teacherName: isCt
                ? `📋 Class Teacher: ${p.submittedByName || p.teacherName || 'Teacher'} (${clsLabel})`
                : p.teacherName || 'Teacher',
              isClassBundle: isCt,
              classLabel: clsLabel,
              subjectCount: Array.isArray(p.classSubjectIds) ? p.classSubjectIds.length : 0,
              items: [],
            });
          } else if (isCt && Array.isArray(p.classSubjectIds) && p.classSubjectIds.length > 0) {
            const grp = groupedByTeacher.get(k)!;
            grp.subjectCount = p.classSubjectIds.length;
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

              {/* Filter Tabs + Clear All Old Proposals Action */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap gap-2">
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

                {sessionProposals.length > 0 && (
                  confirmClearProposals ? (
                    <div className="flex flex-wrap items-center gap-1.5 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-xl">
                      <span className="text-[11px] font-bold text-rose-800">
                        सभी {sessionProposals.length} पुराने प्रपोज़ल हमेशा के लिए हटाएँ? (फाइनल टाइमटेबल सुरक्षित रहेगा)
                      </span>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={async () => {
                          const removedIds = sessionProposals.map((p) => p.id).filter(Boolean);
                          const keepOthers = (config.teacherProposals || []).filter(
                            (p) => p.sessionId !== config.activeSessionId
                          );
                          setConfirmClearProposals(false);
                          await commitConfig(
                            { ...config, teacherProposals: keepOthers },
                            `🧹 ${removedIds.length} पुराने प्रपोज़ल हटाए गए — अब केवल फाइनल मास्टर टाइमटेबल लाइव है!`,
                            {
                              deletedProposalIds: removedIds,
                              clearAllProposals: true,
                              immediateSync: true,
                            }
                          );
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black cursor-pointer disabled:opacity-60"
                      >
                        हाँ, साफ़ करें
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearProposals(false)}
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 text-[11px] font-bold cursor-pointer"
                      >
                        रद्द करें
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearProposals(true)}
                      className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer transition-colors"
                    >
                      🗑️ सभी पुराने प्रपोज़ल साफ़ करें
                    </button>
                  )
                )}
              </div>
            </div>

            {teacherGroups.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
                <div className="text-2xl">📭</div>
                <div className="text-sm font-black text-slate-800">
                  इस श्रेणी में कोई टीचर पीरियड प्रस्ताव नहीं है
                </div>
                <p className="text-xs text-slate-500">
                  जब शिक्षक Teacher Portal → "मास्टर टाइमटेबल" या "मेरी क्लास व विषय (Class Teacher)" से पीरियड भेजेंगे, तो वे तुरंत यहाँ Verify के लिए दिखेंगे।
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
                      key={group.key}
                      className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden"
                    >
                      {/* Teacher / Class Teacher Bundle Header */}
                      <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="w-8 h-8 rounded-xl bg-[#0c2340] text-amber-300 flex items-center justify-center font-black text-xs">
                            {group.isClassBundle ? 'CT' : group.teacherName.slice(0, 2).toUpperCase()}
                          </span>
                          <div>
                            <div className="text-sm font-black text-slate-900">{group.teacherName}</div>
                            <div className="text-[11px] text-slate-500 font-semibold tabular-nums">
                              {group.items.length} पीरियड · {groupPendingTotal} लंबित
                              {group.subjectCount && group.subjectCount > 0 ? ` · ${group.subjectCount} विषय सेटअप शामिल` : ''}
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
                                      {group.isClassBundle && prop.teacherName && (
                                        <span className="text-xs font-bold text-slate-700">
                                          · {prop.teacherName}
                                        </span>
                                      )}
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
        <div className="space-y-5">
          {/* School Active Classes Toggle Bar (Per-School Customization: e.g. Class 6 ON/OFF) */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  🏫 मेरे स्कूल की सक्रिय कक्षाएं (School Active Classes)
                </h3>
                <p className="text-xs text-slate-500">
                  जो कक्षा आपके स्कूल में नहीं चलती (जैसे Class 6th) उसे यहाँ 1-क्लिक में बंद करें — यह केवल आपके स्कूल में छिपेगी, दूसरे स्कूलों में सभी कक्षाएं चालू रहेंगी।
                </p>
              </div>
              <span className="text-xs font-black px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 border border-slate-200">
                सक्रिय: {allClassKeys.length} / {allKnownClassKeys.length} कक्षाएं
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {allKnownClassKeys.map((ck) => {
                const isDisabled = isClassDisabledForSchool(ck, config.disabledClassKeys);
                const label = getClassName(ck);
                return (
                  <button
                    key={ck}
                    type="button"
                    onClick={() => handleToggleSchoolClassActive(ck)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                      isDisabled
                        ? 'bg-rose-50/80 text-rose-700 border-rose-200 line-through opacity-80 hover:opacity-100'
                        : 'bg-emerald-50 text-emerald-900 border-emerald-300 hover:bg-emerald-100'
                    }`}
                    title={isDisabled ? 'क्लिक करके इस कक्षा को चालू करें' : 'क्लिक करके इस कक्षा को अपने स्कूल में बंद करें'}
                  >
                    <span>{isDisabled ? '✕' : '✓'}</span>
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Sections & Class Teacher */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-sm sm:text-base font-black text-slate-900">
                  कक्षा सेक्शन व विषय-शिक्षक मैपिंग
                </h3>
                <p className="text-xs text-slate-500">
                  सेक्शन (A/B/C), क्लास टीचर, विषय-टीचर और साप्ताहिक पीरियड संख्या सेट करें
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleAutoDetectSubjectsFromData}
                  className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  ⚡ टाइमटेबल से Auto-Detect
                </button>
                <button
                  type="button"
                  onClick={() => setShowSubjectMatrixModal(true)}
                  className="px-3 py-1.5 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black cursor-pointer whitespace-nowrap"
                >
                  📊 एक साथ सभी क्लास चार्ट
                </button>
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
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                value={getSubjectTargetWeeklyPeriods(activeSectionObj, subj)}
                                onChange={(e) => {
                                  const num = Number(e.target.value);
                                  const nextWeekly = {
                                    ...(activeSectionObj.subjectWeeklyPeriods || {}),
                                    [subj.id]: Number.isFinite(num) ? num : 6,
                                  };
                                  handleUpdateSectionConfig(
                                    {
                                      ...activeSectionObj,
                                      subjectWeeklyPeriods: nextWeekly,
                                    },
                                    `✅ ${subj.name}: ${num} पीरियड/सप्ताह सेव हुआ`
                                  );
                                }}
                                title="हफ़्ते में कितने पीरियड (Mon-Sat)"
                                className="px-2 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 text-xs font-bold text-indigo-950 tabular-nums"
                              >
                                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map((n) => (
                                  <option key={n} value={n}>
                                    {n} पीरियड/सप्ताह
                                  </option>
                                ))}
                              </select>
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
                            </div>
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
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 3: PERIOD TIMING SETS                                     */}
      {/* ================================================================= */}
      {subTab === 'periods' && (
        <div className="space-y-4">
          <ManagerPeriodBellPanel />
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
      {/* CELL EDITOR MODAL FOR TIMETABLE (MULTI-DAY + SMART MATCH PICKER)  */}
      {/* ================================================================= */}
      {editingCell && (() => {
        const cellCoverage = computeClassSubjectCoverage({
          config,
          classKey: editingCell.classKey,
          sectionName: editingCell.sectionName,
          teachers,
        });
        const missingItemsForCell = cellCoverage.items.filter((it) => it.remaining > 0);
        const freeBusyOnDay = findFreeAndBusyTeachersAtSlot(
          config.timetable,
          config.substitutions,
          config.activeSessionId,
          editingCell.day,
          editingCell.slot.id,
          getTodayDateString(),
          teachers
        );
        const freeTeacherIds = new Set(
          freeBusyOnDay.freeTeachers.map((t) => String(t.User_ID || '').trim().toLowerCase())
        );

        const applyDays = editingCell.applyDays;
        const setDaysPreset = (days: WeekdayKey[]) =>
          setEditingCell({ ...editingCell, applyDays: days });
        const toggleSingleDay = (d: WeekdayKey) => {
          const exists = applyDays.includes(d);
          if (exists && applyDays.length === 1) return;
          setDaysPreset(exists ? applyDays.filter((x) => x !== d) : [...applyDays, d]);
        };

        return (
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => {
              if (e.target === e.currentTarget) setEditingCell(null);
            }}
            className="fixed inset-0 z-[130] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          >
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg my-auto overflow-hidden">
              <div className="bg-[#0c2340] text-white px-4 py-3 flex items-center justify-between">
                <div>
                  <h4 className="font-black text-sm text-amber-300">
                    {getClassName(editingCell.classKey)} - Section {editingCell.sectionName}
                  </h4>
                  <p className="text-[11px] text-blue-100">
                    {editingCell.slot.label} ({formatTime12Hr(editingCell.slot.startTime)} – {formatTime12Hr(editingCell.slot.endTime)})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingCell(null)}
                  className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              <div className="p-4 space-y-3 max-h-[82vh] overflow-y-auto">
                {/* 1. MULTI-DAY SELECTOR (WHOLE WEEK / 3 DAYS / CUSTOM DAYS) */}
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-900">
                      📅 किन दिनों पर लागू करें / हटाएं ({applyDays.length} दिन चयनित):
                    </span>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => setDaysPreset([editingCell.day])}
                        className={`px-2 py-1 rounded-md text-[10px] font-bold border cursor-pointer ${
                          applyDays.length === 1 && applyDays[0] === editingCell.day
                            ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        सिर्फ़ {WEEKDAY_LABELS_HI[editingCell.day]}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDaysPreset([...WEEKDAYS])}
                        className={`px-2 py-1 rounded-md text-[10px] font-bold border cursor-pointer ${
                          applyDays.length === WEEKDAYS.length
                            ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        पूरा सप्ताह (6 दिन)
                      </button>
                      <button
                        type="button"
                        onClick={() => setDaysPreset(['Monday', 'Tuesday', 'Wednesday'])}
                        className={`px-2 py-1 rounded-md text-[10px] font-bold border cursor-pointer ${
                          applyDays.length === 3 && applyDays.includes('Monday') && applyDays.includes('Wednesday')
                            ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        सोम–बुध (3 दिन)
                      </button>
                      <button
                        type="button"
                        onClick={() => setDaysPreset(['Thursday', 'Friday', 'Saturday'])}
                        className={`px-2 py-1 rounded-md text-[10px] font-bold border cursor-pointer ${
                          applyDays.length === 3 && applyDays.includes('Thursday') && applyDays.includes('Saturday')
                            ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        गुरु–शनि (3 दिन)
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-6 gap-1">
                    {WEEKDAYS.map((d) => {
                      const active = applyDays.includes(d);
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => toggleSingleDay(d)}
                          className={`py-1.5 rounded-lg text-[11px] font-black border cursor-pointer transition-colors ${
                            active
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {WEEKDAY_LABELS_HI[d].slice(0, 4)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. SMART MISSING SUBJECTS + FREE TEACHER PICKER */}
                {missingItemsForCell.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-1.5">
                    <div className="text-[11px] font-black text-amber-950">
                      ✨ इस कक्षा के छूटे विषय (1-क्लिक चुनें · टीचर स्थिति सहित):
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                      {missingItemsForCell.map((it) => {
                        const isFree = it.assignedTeacherId
                          ? freeTeacherIds.has(it.assignedTeacherId.trim().toLowerCase())
                          : false;
                        return (
                          <button
                            key={it.subject.id}
                            type="button"
                            onClick={() => {
                              setEditingCell({
                                ...editingCell,
                                subjectId: it.subject.id,
                                customSubjectName: '',
                                teacherId: it.assignedTeacherId || editingCell.teacherId,
                              });
                            }}
                            className={`px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                              editingCell.subjectId === it.subject.id
                                ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                                : isFree
                                ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-950 border-emerald-300'
                                : 'bg-white hover:bg-amber-100 text-slate-800 border-amber-300'
                            }`}
                          >
                            {it.subject.name} ({it.scheduledCount}/{it.targetPerWeek})
                            {it.assignedTeacherName
                              ? ` · ${it.assignedTeacherName.split(' ')[0]} ${isFree ? '✓ Free' : '⚠️ Busy'}`
                              : ''}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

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
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    शिक्षक (Teacher · Free शिक्षक सबसे ऊपर)
                  </label>
                  <select
                    value={editingCell.teacherId}
                    onChange={(e) => setEditingCell({ ...editingCell, teacherId: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                  >
                    <option value="">-- शिक्षक चुनें --</option>
                    {teachers
                      .slice()
                      .sort((a, b) => {
                        const aFree = freeTeacherIds.has(String(a.User_ID || '').trim().toLowerCase()) ? 0 : 1;
                        const bFree = freeTeacherIds.has(String(b.User_ID || '').trim().toLowerCase()) ? 0 : 1;
                        return aFree - bFree;
                      })
                      .map((t) => {
                        const isFree = freeTeacherIds.has(String(t.User_ID || '').trim().toLowerCase());
                        return (
                          <option key={t.User_ID} value={t.User_ID}>
                            {t.Name} {isFree ? '✓ (Free)' : `⚠️ (${WEEKDAY_LABELS_HI[editingCell.day]} व्यस्त)`}
                          </option>
                        );
                      })}
                  </select>
                </div>

                {editingCellConflicts.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-xs text-rose-800">
                    <div className="font-black flex items-center gap-1.5">
                      <i className="fa-solid fa-triangle-exclamation"></i>
                      <span>शिक्षक टकराव चेतावनी (Double-Booking Conflict)!</span>
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {editingCellConflicts.slice(0, 4).map((c, ci) => (
                        <div key={`${c.id}-${ci}`}>
                          {WEEKDAY_LABELS_HI[c.conflictDay]}: {getClassName(c.classKey)}-{c.sectionName} ({c.subjectName})
                        </div>
                      ))}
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
                      <span className="text-[11px] font-black text-emerald-800">
                        +{editingCell.combinedTargets.length} जोड़ी गईं
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-emerald-900 leading-snug">
                    यदि यही शिक्षक इसी पीरियड में 2 या अधिक कक्षाओं (जैसे M1 + M2 या 7th + 8th) को एक साथ पढ़ाते हैं, तो उन्हें यहाँ टिक करें:
                  </p>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pt-0.5">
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

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={handleDeleteTimetableCell}
                    className="px-3 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-black cursor-pointer"
                  >
                    {applyDays.length > 1 ? `🗑️ ${applyDays.length} दिनों से हटाएं` : '🗑️ हटाएं'}
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingCell(null)}
                      className="px-3 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                    >
                      रद्द करें
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveTimetableCell}
                      className="px-4 py-2.5 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black cursor-pointer"
                    >
                      {applyDays.length > 1 ? `✅ ${applyDays.length} दिनों में सेव करें` : '✅ सेव करें'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================================================================= */}
      {/* WHOLE-SCHOOL CLASS × SUBJECT SETUP MATRIX MODAL                   */}
      {/* ================================================================= */}
      {showSubjectMatrixModal && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowSubjectMatrixModal(false);
          }}
          className="fixed inset-0 z-[135] bg-slate-950/65 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="bg-[#0c2340] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-black text-sm sm:text-base text-amber-300">
                  📚 किस कक्षा में कौन-से और कितने विषय (Whole-School Class × Subject Setup)
                </h4>
                <p className="text-[11px] text-blue-100">
                  हर कक्षा के सामने विषय चुनें और उसके साप्ताहिक पीरियड (जैसे 6 रोज़, 2-3 दिन या ✕ नहीं) एक ही स्क्रीन पर सेट करें।
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSubjectMatrixModal(false)}
                className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            {/* Matrix Action Bar: Auto-Detect + Quick Add Subject + Copy Class Subjects */}
            <div className="p-3 bg-slate-50 border-b border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleAutoDetectSubjectsFromData}
                  className="px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 text-xs font-black cursor-pointer whitespace-nowrap"
                >
                  ⚡ पहले से बने टाइमटेबल / प्रस्ताव से Auto-Detect करें
                </button>

                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    value={matrixQuickSubName}
                    onChange={(e) => setMatrixQuickSubName(e.target.value)}
                    placeholder="नया विषय जोड़ें (जैसे: Urdu, Moral)..."
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold w-56"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!matrixQuickSubName.trim()) return;
                      const ensured = ensureCustomSubjectInList(config.subjects, matrixQuickSubName);
                      if (!ensured.added) {
                        showToast(`ℹ️ "${ensured.subject.name}" पहले से लिस्ट में है`);
                        setMatrixQuickSubName('');
                        return;
                      }
                      setMatrixQuickSubName('');
                      await commitConfig(
                        { ...config, subjects: ensured.subjects },
                        `✅ नया विषय "${ensured.subject.name}" जुड़ गया!`
                      );
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#0c2340] text-amber-300 text-xs font-black cursor-pointer whitespace-nowrap"
                  >
                    + नया विषय
                  </button>
                </div>
              </div>

              {/* Copy Class Subjects to Other Classes */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 text-xs">
                <span className="font-black text-slate-700">📋 एक कक्षा के विषय दूसरी में कॉपी करें:</span>
                <select
                  value={matrixCopySourceId || allClassSectionTargets[0]?.id || ''}
                  onChange={(e) => setMatrixCopySourceId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-slate-900"
                >
                  {allClassSectionTargets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} से
                    </option>
                  ))}
                </select>
                <span className="text-slate-500 font-bold">→ चुनें कहाँ कॉपी करें:</span>
                <div className="flex flex-wrap gap-1 max-w-xl">
                  {allClassSectionTargets
                    .filter((t) => t.id !== (matrixCopySourceId || allClassSectionTargets[0]?.id))
                    .map((t) => {
                      const sel = matrixCopyTargets.includes(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() =>
                            setMatrixCopyTargets((prev) =>
                              sel ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                            )
                          }
                          className={`px-2 py-1 rounded-md text-[11px] font-bold border cursor-pointer ${
                            sel
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          {sel ? '✓ ' : ''}{t.label}
                        </button>
                      );
                    })}
                </div>
                <button
                  type="button"
                  disabled={matrixCopyTargets.length === 0}
                  onClick={async () => {
                    const srcId = matrixCopySourceId || allClassSectionTargets[0]?.id;
                    const srcSec = config.sections.find((s) => s.id.toLowerCase() === String(srcId || '').toLowerCase());
                    if (!srcSec) return;
                    const nextSections = [...config.sections];
                    for (const tid of matrixCopyTargets) {
                      const targetMeta = allClassSectionTargets.find((x) => x.id === tid);
                      if (!targetMeta) continue;
                      const idx = nextSections.findIndex((s) => s.id.toLowerCase() === tid.toLowerCase());
                      if (idx >= 0) {
                        nextSections[idx] = {
                          ...nextSections[idx],
                          subjectIds: [...(srcSec.subjectIds || [])],
                          subjectWeeklyPeriods: { ...(srcSec.subjectWeeklyPeriods || {}) },
                        };
                      } else {
                        nextSections.push({
                          id: tid,
                          classKey: targetMeta.classKey,
                          sectionName: targetMeta.sectionName,
                          subjectIds: [...(srcSec.subjectIds || [])],
                          subjectWeeklyPeriods: { ...(srcSec.subjectWeeklyPeriods || {}) },
                          subjectTeachers: {},
                        });
                      }
                    }
                    const cnt = matrixCopyTargets.length;
                    setMatrixCopyTargets([]);
                    await commitConfig(
                      { ...config, sections: nextSections },
                      `✅ ${cnt} कक्षाओं में विषय व पीरियड संख्या कॉपी हो गई!`
                    );
                  }}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-black cursor-pointer whitespace-nowrap"
                >
                  कॉपी लागू करें ({matrixCopyTargets.length})
                </button>
              </div>
            </div>

            {/* Matrix Table */}
            <div className="flex-1 overflow-auto p-3">
              <table className="w-full min-w-[900px] border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-white sticky top-0 z-20">
                    <th className="p-2.5 text-left font-black sticky left-0 z-30 bg-slate-900 min-w-[140px] border-r border-white/15">
                      कक्षा (कुल विषय · पीरियड)
                    </th>
                    {config.subjects.map((subj) => (
                      <th key={subj.id} className="p-2 text-center font-bold border-r border-white/15 min-w-[92px]">
                        <div className="truncate max-w-[90px] mx-auto" title={subj.name}>
                          {subj.name}
                        </div>
                        <div className="text-[10px] font-mono text-amber-300">{subj.code}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {allClassSectionTargets.map((target, rIdx) => {
                    const secCfg = config.sections.find(
                      (s) =>
                        s.classKey.toLowerCase() === target.classKey.toLowerCase() &&
                        s.sectionName.toLowerCase() === target.sectionName.toLowerCase()
                    );
                    const subIds = secCfg?.subjectIds || [];
                    const totalPeriodsForClass = subIds.reduce((sum, sid) => {
                      const sObj = config.subjects.find((x) => x.id === sid);
                      return sObj ? sum + getSubjectTargetWeeklyPeriods(secCfg, sObj) : sum;
                    }, 0);

                    const updateCellSubject = async (subj: AcademicSubject, nextCount: number) => {
                      const nextSections = [...config.sections];
                      const idx = nextSections.findIndex(
                        (s) =>
                          s.classKey.toLowerCase() === target.classKey.toLowerCase() &&
                          s.sectionName.toLowerCase() === target.sectionName.toLowerCase()
                      );
                      const baseSec: ClassSectionConfig =
                        idx >= 0
                          ? { ...nextSections[idx] }
                          : {
                              id: `${target.classKey}::${target.sectionName}`,
                              classKey: target.classKey,
                              sectionName: target.sectionName,
                              subjectIds: [],
                              subjectTeachers: {},
                              subjectWeeklyPeriods: {},
                            };
                      const prevIds = baseSec.subjectIds || [];
                      const nextWeekly = { ...(baseSec.subjectWeeklyPeriods || {}) };
                      let nextIds = [...prevIds];
                      if (nextCount <= 0) {
                        nextIds = prevIds.filter((id) => id !== subj.id);
                        delete nextWeekly[subj.id];
                      } else {
                        if (!nextIds.includes(subj.id)) nextIds.push(subj.id);
                        nextWeekly[subj.id] = nextCount;
                      }
                      const updatedSec: ClassSectionConfig = {
                        ...baseSec,
                        subjectIds: nextIds,
                        subjectWeeklyPeriods: nextWeekly,
                      };
                      if (idx >= 0) nextSections[idx] = updatedSec;
                      else nextSections.push(updatedSec);
                      await commitConfig({ ...config, sections: nextSections });
                    };

                    return (
                      <tr key={target.id} className={rIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}>
                        <td className="p-2 sticky left-0 z-10 bg-slate-100 border-r border-slate-300 font-black text-slate-900 whitespace-nowrap">
                          <div>{target.label}</div>
                          <div className="text-[10px] font-bold text-indigo-800 tabular-nums">
                            {subIds.length} विषय · {totalPeriodsForClass} पीरियड/सप्ताह
                          </div>
                        </td>
                        {config.subjects.map((subj) => {
                          const enabled = subIds.includes(subj.id);
                          const wkCount = enabled ? getSubjectTargetWeeklyPeriods(secCfg, subj) : 0;
                          return (
                            <td key={subj.id} className="p-1.5 text-center border-r border-slate-200">
                              <select
                                value={enabled ? wkCount : 0}
                                onChange={(e) => updateCellSubject(subj, Number(e.target.value))}
                                className={`w-full px-1.5 py-1.5 rounded-lg border text-[11px] font-black cursor-pointer tabular-nums ${
                                  enabled
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                                    : 'bg-white border-slate-200 text-slate-400'
                                }`}
                              >
                                <option value={0}>— नहीं</option>
                                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map((n) => (
                                  <option key={n} value={n}>
                                    ✓ {n}/सप्ताह
                                  </option>
                                ))}
                              </select>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 font-semibold">
                बदलाव करते ही अपने-आप तुरंत सेव होता है — ऊपर दिए गए “छूटे विषय” और “Auto-Fill” इन्हीं संख्याओं से चलते हैं।
              </span>
              <button
                type="button"
                onClick={() => setShowSubjectMatrixModal(false)}
                className="px-4 py-2 rounded-xl bg-[#0c2340] text-amber-300 font-black cursor-pointer"
              >
                पूरा हुआ · बंद करें ✓
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AcademicsManagerView;
