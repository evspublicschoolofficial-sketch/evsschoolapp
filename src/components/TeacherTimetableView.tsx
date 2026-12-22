import React, { useEffect, useMemo, useState } from 'react';
import {
  AcademicsConfigSnapshot,
  SchoolUser,
  TeacherPeriodProposal,
  WeekdayKey,
} from '../types';
import {
  STANDARD_CLASS_ORDER,
  isClassDisabledForSchool,
  WEEKDAYS,
  WEEKDAY_LABELS_HI,
  applyTeacherProposalsToTimetableAndSections,
  computeTeacherWorkloadMap,
  createTeacherProposalId,
  detectProposalConflicts,
  ensureCustomSubjectInList,
  fetchAcademicsConfigFromServer,
  findFreeAndBusyTeachersAtSlot,
  findTeacherConflictsAtSlot,
  formatTime12Hr,
  getCurrentTimeMinutesIST,
  getPeriodSetForClass,
  getSubjectTargetWeeklyPeriods,
  getTeacherAssignmentSubmission,
  getTeachersOnly,
  getTodayDateString,
  getTodayWeekdayKey,
  isAssignmentTargetedToTeacher,
  parseHHMMToMinutes,
  resolveTeacherCanonicalId,
  saveAcademicsConfigToServer,
  submitTeacherAssignmentCompletionToServer,
  submitTeacherPeriodProposalsToServer,
} from '../utils/academicsHelper';
import { getLocalTimestamp } from '../utils/localTime';

interface TeacherTimetableViewProps {
  config: AcademicsConfigSnapshot;
  teacherUser: SchoolUser;
  allUsers: SchoolUser[];
  classMap?: Record<string, string>;
  getClassName: (cls: string) => string;
  currentLang: 'en' | 'hi';
  onConfigUpdated?: (nextConfig: AcademicsConfigSnapshot) => void;
  initialViewMode?:
    | 'my_schedule'
    | 'submit_periods'
    | 'class_timetable'
    | 'free_teachers'
    | 'master_setup'
    | 'class_teacher_setup';
  isTeachingManager?: boolean;
}

const SHORT_DAY_HI: Record<WeekdayKey, string> = {
  Monday: 'सोम',
  Tuesday: 'मंगल',
  Wednesday: 'बुध',
  Thursday: 'गुरु',
  Friday: 'शुक्र',
  Saturday: 'शनि',
};

const SHORT_DAY_EN: Record<WeekdayKey, string> = {
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
  Saturday: 'Sat',
};

const WEEKDAY_LABELS_EN: Record<WeekdayKey, string> = {
  Monday: 'Monday',
  Tuesday: 'Tuesday',
  Wednesday: 'Wednesday',
  Thursday: 'Thursday',
  Friday: 'Friday',
  Saturday: 'Saturday',
};

type TeacherPortalMode = 'master_setup' | 'class_teacher_setup';

interface QuickSlotModalState {
  periodId: string;
  periodLabel: string;
  primaryClassKey: string;
  sectionName: string;
  classKeys: string[];
  subjectId: string;
  subjectName: string;
  customSubjectMode: boolean;
  days: WeekdayKey[];
  roomNumber: string;
  existingDraftId?: string;
}

interface ClassPeriodDraftRow {
  periodId: string;
  periodLabel: string;
  startTime: string;
  endTime: string;
  subjectId: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  days: WeekdayKey[];
  roomNumber: string;
}

export const TeacherTimetableView: React.FC<TeacherTimetableViewProps> = ({
  config,
  teacherUser,
  allUsers,
  classMap,
  getClassName,
  currentLang,
  onConfigUpdated,
  initialViewMode,
  isTeachingManager = false,
}) => {
  const isEn = currentLang === 'en';
  const shortDay = (d: WeekdayKey) => (isEn ? SHORT_DAY_EN[d] : SHORT_DAY_HI[d]);
  const fullDay = (d: WeekdayKey) => (isEn ? WEEKDAY_LABELS_EN[d] : WEEKDAY_LABELS_HI[d]);
  const resolveInitialMode = (m?: TeacherTimetableViewProps['initialViewMode']): TeacherPortalMode => {
    if (m === 'class_teacher_setup') return 'class_teacher_setup';
    return 'master_setup';
  };

  const [viewMode, setViewMode] = useState<TeacherPortalMode>(() => resolveInitialMode(initialViewMode));
  const [gridSubView, setGridSubView] = useState<'master_day' | 'my_week'>('master_day');
  const [showFreeTeachersRow, setShowFreeTeachersRow] = useState(false);

  useEffect(() => {
    if (initialViewMode === 'class_teacher_setup') {
      setViewMode('class_teacher_setup');
    } else if (initialViewMode) {
      setViewMode('master_setup');
    }
  }, [initialViewMode]);

  const todayDay = getTodayWeekdayKey();
  const todayDate = getTodayDateString();
  const nowMinutes = getCurrentTimeMinutesIST();
  const [selectedDay, setSelectedDay] = useState<WeekdayKey>(todayDay);
  const teachers = useMemo(() => getTeachersOnly(allUsers), [allUsers]);

  const canonicalTeacherId = resolveTeacherCanonicalId(teacherUser);
  const myTeacherId = String(teacherUser.User_ID || canonicalTeacherId || '').trim().toLowerCase();
  const myTeacherUsername = String(teacherUser.Username || '').trim().toLowerCase();
  const myTeacherName = String(teacherUser.Name || '').trim().toLowerCase();

  const isMeTeacher = (tid?: string, tname?: string) => {
    const idLow = String(tid || '').trim().toLowerCase();
    const nameLow = String(tname || '').trim().toLowerCase();
    return Boolean(
      (myTeacherId && idLow === myTeacherId) ||
        (myTeacherUsername && idLow === myTeacherUsername) ||
        (myTeacherName && nameLow === myTeacherName)
    );
  };

  const allClassKeys = useMemo(() => {
    const keys = new Set<string>(STANDARD_CLASS_ORDER);
    Object.keys(classMap || {}).forEach((k) => {
      const ck = k.trim();
      if (ck) keys.add(ck);
    });
    config.sections.forEach((s) => {
      const ck = s.classKey.trim();
      if (ck) keys.add(ck);
    });
    return Array.from(keys).filter((ck) => !isClassDisabledForSchool(ck, config.disabledClassKeys));
  }, [classMap, config.sections, config.disabledClassKeys]);

  const classSectionTargets = useMemo(() => {
    const map = new Map<string, { classKey: string; sectionName: string; roomNumber?: string }>();
    allClassKeys.forEach((ck) => {
      const secs = config.sections.filter((s) => s.classKey.toLowerCase() === ck.toLowerCase());
      if (secs.length > 0) {
        secs.forEach((s) => {
          map.set(`${ck}::${s.sectionName}`.toLowerCase(), {
            classKey: ck,
            sectionName: s.sectionName || 'A',
            roomNumber: s.roomNumber,
          });
        });
      } else {
        map.set(`${ck}::a`, { classKey: ck, sectionName: 'A' });
      }
    });
    return Array.from(map.values());
  }, [allClassKeys, config.sections]);

  const defaultPeriodSet = config.periodSets[0];
  const allSlots = defaultPeriodSet?.slots || [];
  const teachingSlots = useMemo(() => allSlots.filter((s) => !s.isBreak), [allSlots]);

  const myEntries = useMemo(
    () =>
      config.timetable.filter(
        (e) => e.sessionId === config.activeSessionId && isMeTeacher(e.teacherId, e.teacherName)
      ),
    [config.timetable, config.activeSessionId, myTeacherId, myTeacherUsername, myTeacherName]
  );

  const myTodaySubstitutions = useMemo(
    () =>
      config.substitutions.filter(
        (s) =>
          s.sessionId === config.activeSessionId &&
          s.date === todayDate &&
          isMeTeacher(s.substituteTeacherId, s.substituteTeacherName)
      ),
    [config.substitutions, config.activeSessionId, todayDate, myTeacherId, myTeacherUsername, myTeacherName]
  );

  const myWorkload = useMemo(() => {
    const list = computeTeacherWorkloadMap(config.timetable, config.activeSessionId, [teacherUser]);
    return list[0] || { periodsPerWeek: myEntries.length, classes: [], subjects: [] };
  }, [config.timetable, config.activeSessionId, teacherUser, myEntries.length]);

  const myAssignedClasses = useMemo(() => {
    return String(teacherUser.Assigned_Class || '')
      .split(/[,;|]/)
      .map((x) => x.trim())
      .filter(Boolean);
  }, [teacherUser.Assigned_Class]);
  const myAssignedClassRaw = myAssignedClasses[0] || allClassKeys[0] || 'C5';

  // =========================================================================
  // 1. SELF PERIOD DRAFT (Master Grid Click-to-Set)
  // =========================================================================
  const myServerSelfProposals = useMemo(() => {
    return (config.teacherProposals || []).filter((p) => {
      if (p.sessionId !== config.activeSessionId) return false;
      if (p.proposalScope === 'class_teacher') return false;
      return isMeTeacher(p.teacherId, p.teacherName);
    });
  }, [config.teacherProposals, config.activeSessionId, myTeacherId, myTeacherUsername, myTeacherName]);

  const [draftProposals, setDraftProposals] = useState<TeacherPeriodProposal[]>(myServerSelfProposals);
  const [isDirty, setIsDirty] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [quickModal, setQuickModal] = useState<QuickSlotModalState | null>(null);
  const [submitBanner, setSubmitBanner] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setIsDirty(false);
    setSubmitBanner(null);
    setDraftProposals(myServerSelfProposals);
  }, [myTeacherId, myTeacherName, config.activeSessionId]);

  useEffect(() => {
    if (!isDirty) {
      setDraftProposals(myServerSelfProposals);
    }
  }, [myServerSelfProposals, isDirty]);

  const proposalStats = useMemo(() => {
    return {
      total: draftProposals.length,
      pending: draftProposals.filter((p) => p.status === 'pending').length,
      approved: draftProposals.filter((p) => p.status === 'approved').length,
      rejected: draftProposals.filter((p) => p.status === 'rejected').length,
    };
  }, [draftProposals]);

  // Other teachers' active pending proposals (to warn/show in Master Grid)
  const otherPendingProposals = useMemo(() => {
    return (config.teacherProposals || []).filter(
      (p) =>
        p.sessionId === config.activeSessionId &&
        p.status === 'pending' &&
        !isMeTeacher(p.teacherId, p.teacherName)
    );
  }, [config.teacherProposals, config.activeSessionId, myTeacherId, myTeacherUsername, myTeacherName]);

  const freeTeachersByPeriod = useMemo(() => {
    const m = new Map<string, SchoolUser[]>();
    for (const slot of teachingSlots) {
      const fb = findFreeAndBusyTeachersAtSlot(
        config.timetable,
        config.substitutions,
        config.activeSessionId,
        selectedDay,
        slot.id,
        todayDate,
        teachers
      );
      m.set(slot.id, fb.freeTeachers);
    }
    return m;
  }, [config.timetable, config.substitutions, config.activeSessionId, selectedDay, todayDate, teachers, teachingSlots]);

  // Combined list of all proposals (others + my current draft) for live collision preview
  const draftSelfConflicts = useMemo(() => {
    const others = (config.teacherProposals || []).filter(
      (p) =>
        p.sessionId === config.activeSessionId &&
        !(p.proposalScope !== 'class_teacher' && isMeTeacher(p.teacherId, p.teacherName))
    );
    const mergedAll = [...others, ...draftProposals];
    const map = new Map<string, string[]>();
    for (const row of draftProposals) {
      const list = detectProposalConflicts(row, mergedAll, config.timetable);
      if (list.length > 0) {
        map.set(
          row.id,
          list.map((c) =>
            c.type === 'self_overlap'
              ? isEn
                ? `${shortDay(c.day)}: Your own other subject (${c.subjectName})`
                : `${shortDay(c.day)}: आपका खुद का दूसरा विषय (${c.subjectName})`
              : isEn
              ? `${shortDay(c.day)} ${getClassName(c.classKey)}: Already assigned to ${c.otherTeacherName} (${c.subjectName})`
              : `${shortDay(c.day)} ${getClassName(c.classKey)}: पहले से ${c.otherTeacherName} (${c.subjectName})`
          )
        );
      }
    }
    return map;
  }, [config.teacherProposals, config.activeSessionId, config.timetable, draftProposals, getClassName, isEn]);

  const handleRefreshTimetableData = async () => {
    setIsRefreshing(true);
    try {
      const fresh = await fetchAcademicsConfigFromServer(true);
      onConfigUpdated?.(fresh);
      setSubmitBanner({
        type: 'success',
        text: isDirty
          ? isEn
            ? 'Fresh data loaded (your unsaved changes have been preserved).'
            : 'ताज़ा डेटा लोड हो गया (आपके अनसेव बदलाव सुरक्षित रखे गए हैं)।'
          : isEn
          ? 'Timetable and status refreshed.'
          : 'टाइमटेबल और स्थिति ताज़ा हो गई।',
      });
    } finally {
      setIsRefreshing(false);
    }
  };

  // Open Quick Cell Editor Modal on clicking any Master Grid cell or Top Day Period card
  const openQuickSlotModal = (params: {
    periodId: string;
    periodLabel: string;
    classKey?: string;
    sectionName?: string;
  }) => {
    const sec = params.sectionName || 'A';
    const ck = params.classKey || myAssignedClassRaw || allClassKeys[0] || 'C1';
    // Check if teacher already has a draft row at this period (matching classKey if specified)
    const matchingDraft = draftProposals.find(
      (p) =>
        p.periodId === params.periodId &&
        p.days.includes(selectedDay) &&
        (!params.classKey || p.classKeys.some((c) => c.toLowerCase() === ck.toLowerCase()))
    );
    const matchingLive = config.timetable.filter(
      (e) =>
        e.sessionId === config.activeSessionId &&
        e.day === selectedDay &&
        e.periodId === params.periodId &&
        (!params.classKey || e.classKey.toLowerCase() === ck.toLowerCase()) &&
        isMeTeacher(e.teacherId, e.teacherName)
    );

    const secObj = config.sections.find(
      (s) => s.classKey.toLowerCase() === ck.toLowerCase() && s.sectionName.toLowerCase() === sec.toLowerCase()
    );
    const defaultSub =
      config.subjects.find((s) => secObj?.subjectIds?.includes(s.id)) || config.subjects[0];

    const initialSubId =
      matchingDraft?.subjectId || matchingLive[0]?.subjectId || defaultSub?.id || 'sub_hindi';
    const initialSubName =
      matchingDraft?.subjectName || matchingLive[0]?.subjectName || defaultSub?.name || 'Hindi';
    const isKnown = config.subjects.some((s) => s.id === initialSubId);

    setQuickModal({
      periodId: params.periodId,
      periodLabel: params.periodLabel,
      primaryClassKey: ck,
      sectionName: matchingDraft?.sectionName || sec,
      classKeys:
        matchingDraft?.classKeys && matchingDraft.classKeys.length > 0
          ? [...matchingDraft.classKeys]
          : matchingLive.length > 0
          ? Array.from(new Set(matchingLive.map((m) => m.classKey)))
          : [ck],
      subjectId: initialSubId,
      subjectName: initialSubName,
      customSubjectMode: !isKnown && Boolean(initialSubName),
      days: matchingDraft?.days ? [...matchingDraft.days] : [...WEEKDAYS],
      roomNumber: matchingDraft?.roomNumber || matchingLive[0]?.roomNumber || secObj?.roomNumber || '',
      existingDraftId: matchingDraft?.id,
    });
  };

  const handleSaveQuickModalToDraft = (andSubmitImmediately = false) => {
    if (!quickModal) return;
    if (quickModal.classKeys.length === 0) {
      setSubmitBanner({
        type: 'error',
        text: isEn ? 'Please select at least 1 class.' : 'कृपया कम से कम 1 कक्षा चुनें।',
      });
      return;
    }
    if (!quickModal.subjectName.trim()) {
      setSubmitBanner({
        type: 'error',
        text: isEn ? 'Please select or enter a subject.' : 'कृपया विषय चुनें या लिखें।',
      });
      return;
    }
    if (quickModal.days.length === 0) {
      setSubmitBanner({
        type: 'error',
        text: isEn ? 'Please select at least 1 day.' : 'कृपया कम से कम 1 दिन चुनें।',
      });
      return;
    }

    const effectiveTeacherId = canonicalTeacherId || teacherUser.Name;
    const nowTs = getLocalTimestamp();
    const rowObj: TeacherPeriodProposal = {
      id: quickModal.existingDraftId || createTeacherProposalId(effectiveTeacherId, quickModal.periodId),
      sessionId: config.activeSessionId,
      teacherId: effectiveTeacherId,
      teacherName: teacherUser.Name,
      periodId: quickModal.periodId,
      periodLabel: quickModal.periodLabel,
      classKeys: quickModal.classKeys,
      sectionName: quickModal.sectionName || 'A',
      subjectId: quickModal.customSubjectMode ? '__custom__' : quickModal.subjectId,
      subjectName: quickModal.subjectName.trim(),
      days: quickModal.days,
      roomNumber: quickModal.roomNumber.trim(),
      note: '',
      status: 'pending',
      submittedAt: nowTs,
      proposalScope: 'self',
      submittedById: effectiveTeacherId,
      submittedByName: teacherUser.Name,
    };

    const nextList = quickModal.existingDraftId
      ? draftProposals.map((p) => (p.id === quickModal.existingDraftId ? rowObj : p))
      : [...draftProposals, rowObj];

    setDraftProposals(nextList);
    setIsDirty(true);
    setQuickModal(null);
    setSubmitBanner({
      type: 'success',
      text: isEn
        ? `${quickModal.periodLabel} (${quickModal.classKeys.map((c) => getClassName(c)).join('+')}) added to draft.`
        : `${quickModal.periodLabel} (${quickModal.classKeys.map((c) => getClassName(c)).join('+')}) ड्राफ्ट में जोड़ दिया गया।`,
    });

    if (andSubmitImmediately) {
      handleSubmitAllSelfToManager(isTeachingManager, nextList);
    }
  };

  const handleRemoveFromQuickModal = () => {
    if (!quickModal?.existingDraftId) return;
    setDraftProposals((prev) => prev.filter((p) => p.id !== quickModal.existingDraftId));
    setIsDirty(true);
    setQuickModal(null);
    setSubmitBanner({
      type: 'success',
      text: isEn
        ? 'Removed from draft — click "Send to Manager" to save.'
        : 'ड्राफ्ट से हटाया गया — सेव करने के लिए "मैनेजर को भेजें" दबाएं।',
    });
  };

  const handleImportMyLiveEntriesToDraft = () => {
    if (myEntries.length === 0) return;
    const groupMap = new Map<
      string,
      {
        periodId: string;
        subjectId: string;
        subjectName: string;
        sectionName: string;
        roomNumber: string;
        classes: Set<string>;
        days: Set<WeekdayKey>;
      }
    >();
    for (const e of myEntries) {
      const k = `${e.periodId}::${e.subjectId}::${e.sectionName || 'A'}`;
      if (!groupMap.has(k)) {
        groupMap.set(k, {
          periodId: e.periodId,
          subjectId: e.subjectId,
          subjectName: e.subjectName,
          sectionName: e.sectionName || 'A',
          roomNumber: e.roomNumber || '',
          classes: new Set<string>(),
          days: new Set<WeekdayKey>(),
        });
      }
      const g = groupMap.get(k)!;
      g.classes.add(e.classKey);
      g.days.add(e.day);
    }
    const effectiveTeacherId = canonicalTeacherId || teacherUser.Name;
    const imported: TeacherPeriodProposal[] = [];
    groupMap.forEach((g) => {
      const slot = teachingSlots.find((s) => s.id === g.periodId);
      imported.push({
        id: createTeacherProposalId(effectiveTeacherId, g.periodId),
        sessionId: config.activeSessionId,
        teacherId: effectiveTeacherId,
        teacherName: teacherUser.Name,
        periodId: g.periodId,
        periodLabel: slot?.label || g.periodId,
        classKeys: Array.from(g.classes),
        sectionName: g.sectionName,
        subjectId: g.subjectId,
        subjectName: g.subjectName,
        days: WEEKDAYS.filter((d) => g.days.has(d)),
        roomNumber: g.roomNumber,
        note: '',
        status: 'pending',
        submittedAt: getLocalTimestamp(),
        proposalScope: 'self',
        submittedById: effectiveTeacherId,
        submittedByName: teacherUser.Name,
      });
    });
    setDraftProposals(imported);
    setIsDirty(true);
    setSubmitBanner({
      type: 'success',
      text: isEn
        ? `Loaded ${imported.length} period(s) from the current timetable into draft.`
        : `मौजूदा टाइमटेबल से ${imported.length} पीरियड ड्राफ्ट में लोड किए गए।`,
    });
  };

  const handleSubmitAllSelfToManager = async (
    directApprove = false,
    overrideList?: TeacherPeriodProposal[]
  ) => {
    const listToSend = overrideList || draftProposals;
    if (listToSend.length === 0) {
      setSubmitBanner({
        type: 'error',
        text: isEn
          ? 'Please click on any empty period in the Master Grid and set at least 1 period first.'
          : 'कृपया पहले ऊपर या नीचे मास्टर ग्रिड में किसी खाली पीरियड पर क्लिक करके कम से कम 1 पीरियड सेट करें।',
      });
      return;
    }

    setIsSubmitting(true);
    setSubmitBanner(null);
    const nowTs = getLocalTimestamp();
    const effectiveTeacherId = canonicalTeacherId || teacherUser.Name;

    let workingSubjects = [...config.subjects];
    let subjectsAdded = false;
    const prepared: TeacherPeriodProposal[] = listToSend.map((row) => {
      let resolvedSubId = row.subjectId;
      let resolvedSubName = String(row.subjectName || '').trim();
      const existingById = workingSubjects.find((s) => s.id === resolvedSubId);
      if (!existingById || resolvedSubId === '__custom__') {
        const ensured = ensureCustomSubjectInList(workingSubjects, resolvedSubName);
        workingSubjects = ensured.subjects;
        if (ensured.added) subjectsAdded = true;
        resolvedSubId = ensured.subject.id;
        resolvedSubName = ensured.subject.name;
      } else {
        resolvedSubName = existingById.name;
      }
      return {
        ...row,
        subjectId: resolvedSubId,
        subjectName: resolvedSubName,
        sessionId: config.activeSessionId,
        teacherId: effectiveTeacherId,
        teacherName: teacherUser.Name,
        submittedAt: nowTs,
        proposalScope: 'self',
        submittedById: effectiveTeacherId,
        submittedByName: teacherUser.Name,
        status:
          directApprove && isTeachingManager
            ? 'approved'
            : row.status === 'approved'
            ? 'approved'
            : 'pending',
        verifiedBy: directApprove && isTeachingManager ? teacherUser.Name || 'Manager' : row.verifiedBy,
        verifiedAt: directApprove && isTeachingManager ? nowTs : row.verifiedAt,
      };
    });

    try {
      if (directApprove && isTeachingManager) {
        const tidLower = String(effectiveTeacherId || '').trim().toLowerCase();
        const tNameLower = String(teacherUser.Name || '').trim().toLowerCase();
        const otherProposals = (config.teacherProposals || []).filter((p) => {
          if (p.sessionId !== config.activeSessionId) return true;
          if (p.proposalScope === 'class_teacher') return true;
          const pTid = String(p.teacherId || '').trim().toLowerCase();
          const pName = String(p.teacherName || '').trim().toLowerCase();
          if (tidLower && pTid === tidLower) return false;
          if (!pTid && tNameLower && pName === tNameLower) return false;
          return true;
        });

        const baseForApply: AcademicsConfigSnapshot = {
          ...config,
          subjects: workingSubjects,
          teacherProposals: [...otherProposals, ...prepared],
        };
        const appliedConfig = applyTeacherProposalsToTimetableAndSections(
          baseForApply,
          prepared.map((p) => p.id),
          teacherUser.Name || 'Manager'
        );
        const saveRes = await saveAcademicsConfigToServer(appliedConfig, teacherUser.Name || 'Manager');
        if (!saveRes.success) {
          setSubmitBanner({
            type: 'error',
            text: isEn
              ? `Could not save timetable on server: ${saveRes.sheetError || 'Please check login or settings.'}`
              : `टाइमटेबल सर्वर पर सेव नहीं हो सका: ${saveRes.sheetError || 'कृपया दोबारा लॉगिन या सेटिंग जांचें।'}`,
          });
          return;
        }
        let latestConfig = saveRes.config;

        const openTimetableAssignments = (latestConfig.teacherAssignments || []).filter(
          (a) =>
            a.sessionId === config.activeSessionId &&
            !a.isClosed &&
            a.category === 'timetable_periods' &&
            isAssignmentTargetedToTeacher(a, teacherUser) &&
            ['assigned', 'revision'].includes(getTeacherAssignmentSubmission(a, teacherUser).status)
        );
        for (const task of openTimetableAssignments) {
          try {
            const assignRes = await submitTeacherAssignmentCompletionToServer({
              assignmentId: task.id,
              teacherId: effectiveTeacherId,
              teacherName: teacherUser.Name,
              note: isEn
                ? `Manager teaching schedule (${prepared.length} slots) saved directly`
                : `मैनेजर टीचिंग शेड्यूल (${prepared.length} स्लॉट) सीधे सेव किया गया`,
            });
            if (assignRes.success) latestConfig = assignRes.config;
          } catch {}
        }

        setDraftProposals(prepared);
        setIsDirty(false);
        onConfigUpdated?.(latestConfig);
        setSubmitBanner({
          type: 'success',
          text: isEn
            ? `${teacherUser.Name}'s ${prepared.length} period(s) saved directly to the master timetable and queued for Google Sheet sync.`
            : `${teacherUser.Name} के ${prepared.length} पीरियड सीधे मास्टर टाइमटेबल में सेव हो गए और Google Sheet में सिंक कतार में हैं।`,
        });
        return;
      }

      const res = await submitTeacherPeriodProposalsToServer({
        sessionId: config.activeSessionId,
        teacherId: effectiveTeacherId,
        teacherName: teacherUser.Name,
        proposalScope: 'self',
        proposals: prepared,
      });
      if (!res.success) {
        setSubmitBanner({
          type: 'error',
          text: isEn
            ? `Proposal did not reach server: ${res.sheetError || 'Please try again'}`
            : `प्रस्ताव सर्वर तक नहीं पहुंचा: ${res.sheetError || 'कृपया पुनः प्रयास करें'}`,
        });
        return;
      }
      let latestConfig = res.config;
      if (subjectsAdded) {
        try {
          const subSaveRes = await saveAcademicsConfigToServer(
            { ...latestConfig, subjects: workingSubjects },
            teacherUser.Name || 'Teacher'
          );
          latestConfig = subSaveRes.config;
        } catch {}
      }
      const openTimetableAssignments = (latestConfig.teacherAssignments || []).filter(
        (a) =>
          a.sessionId === config.activeSessionId &&
          !a.isClosed &&
          a.category === 'timetable_periods' &&
          isAssignmentTargetedToTeacher(a, teacherUser) &&
          ['assigned', 'revision'].includes(getTeacherAssignmentSubmission(a, teacherUser).status)
      );
      for (const task of openTimetableAssignments) {
        try {
          const assignRes = await submitTeacherAssignmentCompletionToServer({
            assignmentId: task.id,
            teacherId: effectiveTeacherId,
            teacherName: teacherUser.Name,
            note: isEn
              ? `Period schedule (${prepared.length} slots) submitted`
              : `पीरियड शेड्यूल (${prepared.length} स्लॉट) सबमिट किया गया`,
            assignmentMeta: {
              sessionId: task.sessionId,
              title: task.title,
              description: task.description,
              category: task.category,
              priority: task.priority,
              dueDate: task.dueDate,
              dueLabel: task.dueLabel,
              targetTeacherIds: task.targetTeacherIds,
              createdBy: task.createdBy,
              createdAt: task.createdAt,
            },
          });
          if (assignRes.success) latestConfig = assignRes.config;
        } catch {}
      }
      setDraftProposals(prepared);
      setIsDirty(false);
      onConfigUpdated?.(latestConfig);
      setSubmitBanner({
        type: res.sheetSynced ? 'success' : 'warning',
        text: res.sheetSynced
          ? isEn
            ? `Your ${prepared.length} period proposal(s) have been sent to the Manager — the timetable and Google Sheet will update once verified.`
            : `आपके ${prepared.length} पीरियड प्रस्ताव मैनेजर को भेज दिए गए हैं — सत्यापन होते ही टाइमटेबल व Google Sheet अपडेट हो जाएंगे।`
          : isEn
          ? `Your ${prepared.length} period proposal(s) were saved on the server (Google Sheet sync queued).`
          : `आपके ${prepared.length} पीरियड प्रस्ताव सर्वर पर सेव हो गए हैं (Google Sheet सिंक कतार में है)।`,
      });
    } catch {
      setSubmitBanner({
        type: 'error',
        text: isEn
          ? 'Error submitting proposal — please check your internet and try again.'
          : 'प्रस्ताव भेजते समय त्रुटि आई — कृपया इंटरनेट जांचकर पुनः प्रयास करें।',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // =========================================================================
  // 2. CLASS TEACHER FULL CLASS & SUBJECT SETUP BUILDER
  // =========================================================================
  const [ctClassKey, setCtClassKey] = useState<string>(myAssignedClassRaw);
  const [ctSectionName, setCtSectionName] = useState<string>('A');
  const [ctSubjectIds, setCtSubjectIds] = useState<string[]>([]);
  const [ctSubjectTeachers, setCtSubjectTeachers] = useState<Record<string, string>>({});
  const [ctWeeklyTargets, setCtWeeklyTargets] = useState<Record<string, number>>({});
  const [ctPeriodRows, setCtPeriodRows] = useState<ClassPeriodDraftRow[]>([]);
  const [ctCustomSubName, setCtCustomSubName] = useState('');
  const [ctIsSubmitting, setCtIsSubmitting] = useState(false);

  const ctSectionsForClass = useMemo(() => {
    const secs = config.sections.filter((s) => s.classKey.toLowerCase() === ctClassKey.toLowerCase());
    return secs.length > 0 ? secs : [{ id: `${ctClassKey}::A`, classKey: ctClassKey, sectionName: 'A' }];
  }, [config.sections, ctClassKey]);

  const ctPeriodSet = useMemo(
    () => getPeriodSetForClass(config, ctClassKey),
    [config, ctClassKey]
  );
  const ctTeachingSlots = useMemo(() => ctPeriodSet.slots.filter((s) => !s.isBreak), [ctPeriodSet]);

  const loadClassTeacherDraftFromConfig = (clsKey: string, secName: string) => {
    const secCfg = config.sections.find(
      (s) =>
        s.classKey.toLowerCase() === clsKey.toLowerCase() &&
        s.sectionName.toLowerCase() === secName.toLowerCase()
    );

    const existingCtProps = (config.teacherProposals || []).filter(
      (p) =>
        p.sessionId === config.activeSessionId &&
        p.proposalScope === 'class_teacher' &&
        p.classKeys.some((c) => c.toLowerCase() === clsKey.toLowerCase()) &&
        p.sectionName.toLowerCase() === secName.toLowerCase()
    );
    const metaProp = existingCtProps.find(
      (p) => Array.isArray(p.classSubjectIds) && p.classSubjectIds.length > 0
    );

    const baseSubIds =
      metaProp?.classSubjectIds && metaProp.classSubjectIds.length > 0
        ? metaProp.classSubjectIds
        : secCfg?.subjectIds && secCfg.subjectIds.length > 0
        ? secCfg.subjectIds
        : [];
    const baseSubTeachers = {
      ...(secCfg?.subjectTeachers || {}),
      ...(metaProp?.classSubjectTeachers || {}),
    };
    const baseWeekly: Record<string, number> = {};
    baseSubIds.forEach((sid) => {
      baseWeekly[sid] =
        metaProp?.classSubjectWeeklyPeriods?.[sid] ||
        getSubjectTargetWeeklyPeriods(secCfg, sid);
    });

    setCtSubjectIds(baseSubIds);
    setCtSubjectTeachers(baseSubTeachers);
    setCtWeeklyTargets(baseWeekly);

    const slots = getPeriodSetForClass(config, clsKey).slots.filter((s) => !s.isBreak);
    const rows: ClassPeriodDraftRow[] = slots.map((slot) => {
      // Prefer existing pending/approved class_teacher proposal, else existing live timetable (Monday or most frequent)
      const propMatch = existingCtProps.find((p) => p.periodId === slot.id);
      if (propMatch) {
        return {
          periodId: slot.id,
          periodLabel: slot.label,
          startTime: slot.startTime,
          endTime: slot.endTime,
          subjectId: propMatch.subjectId,
          subjectName: propMatch.subjectName,
          teacherId: propMatch.teacherId,
          teacherName: propMatch.teacherName,
          days: propMatch.days.length > 0 ? [...propMatch.days] : [...WEEKDAYS],
          roomNumber: propMatch.roomNumber || secCfg?.roomNumber || '',
        };
      }
      const liveMatches = config.timetable.filter(
        (e) =>
          e.sessionId === config.activeSessionId &&
          e.classKey.toLowerCase() === clsKey.toLowerCase() &&
          e.sectionName.toLowerCase() === secName.toLowerCase() &&
          e.periodId === slot.id
      );
      const primaryLive =
        liveMatches.find((e) => e.day === 'Monday') || liveMatches[0] || null;
      return {
        periodId: slot.id,
        periodLabel: slot.label,
        startTime: slot.startTime,
        endTime: slot.endTime,
        subjectId: primaryLive?.subjectId || '',
        subjectName: primaryLive?.subjectName || '',
        teacherId: primaryLive?.teacherId || '',
        teacherName: primaryLive?.teacherName || '',
        days:
          liveMatches.length > 0
            ? Array.from(new Set(liveMatches.map((m) => m.day)))
            : [...WEEKDAYS],
        roomNumber: primaryLive?.roomNumber || secCfg?.roomNumber || '',
      };
    });
    setCtPeriodRows(rows);
  };

  useEffect(() => {
    loadClassTeacherDraftFromConfig(ctClassKey, ctSectionName);
  }, [ctClassKey, ctSectionName, config.activeSessionId]);

  const handleCtAddCustomSubject = async () => {
    const clean = ctCustomSubName.trim();
    if (!clean) return;
    const ensured = ensureCustomSubjectInList(config.subjects, clean);
    if (!ctSubjectIds.includes(ensured.subject.id)) {
      setCtSubjectIds((prev) => [...prev, ensured.subject.id]);
      setCtWeeklyTargets((prev) => ({ ...prev, [ensured.subject.id]: 6 }));
    }
    setCtCustomSubName('');
    if (ensured.added) {
      try {
        const res = await saveAcademicsConfigToServer(
          { ...config, subjects: ensured.subjects },
          teacherUser.Name || 'Teacher'
        );
        onConfigUpdated?.(res.config);
      } catch {}
    }
  };

  const handleSubmitClassTeacherBundle = async (directApprove = false) => {
    const filledPeriods = ctPeriodRows.filter((r) => r.subjectId && r.teacherId && r.days.length > 0);
    if (ctSubjectIds.length === 0 && filledPeriods.length === 0) {
      setSubmitBanner({
        type: 'error',
        text: isEn
          ? 'Please select at least your class subjects or fill periods 1 to 8.'
          : 'कृपया कम से कम अपनी कक्षा के विषय चुनें या पीरियड 1 से 8 तक भरें।',
      });
      return;
    }

    setCtIsSubmitting(true);
    setSubmitBanner(null);
    const nowTs = getLocalTimestamp();
    const effectiveSenderId = canonicalTeacherId || teacherUser.Name;

    // Derive additional subjects from filledPeriods if user picked any extra subject
    const unionSubIds = Array.from(
      new Set([...ctSubjectIds, ...filledPeriods.map((r) => r.subjectId).filter(Boolean)])
    );
    const mergedTeacherMap: Record<string, string> = { ...ctSubjectTeachers };
    filledPeriods.forEach((r) => {
      if (r.subjectId && r.teacherId && !mergedTeacherMap[r.subjectId]) {
        mergedTeacherMap[r.subjectId] = r.teacherId;
      }
    });

    const bundleProposals: TeacherPeriodProposal[] = filledPeriods.map((r, idx) => ({
      id: createTeacherProposalId(`${ctClassKey}_${ctSectionName}`, r.periodId),
      sessionId: config.activeSessionId,
      teacherId: r.teacherId,
      teacherName: r.teacherName,
      periodId: r.periodId,
      periodLabel: r.periodLabel,
      classKeys: [ctClassKey],
      sectionName: ctSectionName || 'A',
      subjectId: r.subjectId,
      subjectName: r.subjectName,
      days: r.days,
      roomNumber: r.roomNumber || '',
      note: `Class Teacher Setup (${getClassName(ctClassKey)}-${ctSectionName})`,
      status: directApprove && isTeachingManager ? 'approved' : 'pending',
      submittedAt: nowTs,
      verifiedBy: directApprove && isTeachingManager ? teacherUser.Name || 'Manager' : '',
      verifiedAt: directApprove && isTeachingManager ? nowTs : '',
      proposalScope: 'class_teacher',
      submittedById: effectiveSenderId,
      submittedByName: teacherUser.Name,
      ...(idx === 0
        ? {
            classSubjectIds: unionSubIds,
            classSubjectTeachers: mergedTeacherMap,
            classSubjectWeeklyPeriods: { ...ctWeeklyTargets },
          }
        : {}),
    }));

    // Edge case: if class teacher only ticked subjects/teachers without period rows, create a 0-period curriculum note?
    // Practically teachers always set at least 1 period; if filledPeriods is 0, warn clearly:
    if (bundleProposals.length === 0) {
      setCtIsSubmitting(false);
      setSubmitBanner({
        type: 'error',
        text: isEn
          ? 'Please select a Subject and Teacher for at least 1 period in "Part 2: Periods 1–8" before submitting to the Manager.'
          : 'कृपया नीचे "भाग 2: पीरियड 1 से 8" में कम से कम 1 पीरियड में विषय और शिक्षक चुनें, फिर मैनेजर को भेजें।',
      });
      return;
    }

    try {
      if (directApprove && isTeachingManager) {
        const clsLow = ctClassKey.toLowerCase();
        const secLow = ctSectionName.toLowerCase();
        const keptProposals = (config.teacherProposals || []).filter((p) => {
          if (p.sessionId !== config.activeSessionId) return true;
          if (
            p.proposalScope === 'class_teacher' &&
            p.classKeys.some((c) => c.toLowerCase() === clsLow) &&
            p.sectionName.toLowerCase() === secLow
          ) {
            return false;
          }
          return true;
        });
        const applied = applyTeacherProposalsToTimetableAndSections(
          { ...config, teacherProposals: [...keptProposals, ...bundleProposals] },
          bundleProposals.map((p) => p.id),
          teacherUser.Name || 'Manager'
        );
        const saveRes = await saveAcademicsConfigToServer(applied, teacherUser.Name || 'Manager');
        if (!saveRes.success) {
          setSubmitBanner({
            type: 'error',
            text: isEn
              ? `Could not save timetable on server: ${saveRes.sheetError || 'Please check login or settings.'}`
              : `टाइमटेबल सर्वर पर सेव नहीं हो सका: ${saveRes.sheetError || 'कृपया दोबारा लॉगिन या सेटिंग जांचें।'}`,
          });
          return;
        }
        onConfigUpdated?.(saveRes.config);
        setSubmitBanner({
          type: 'success',
          text: isEn
            ? `All subjects and ${bundleProposals.length} period(s) for ${getClassName(ctClassKey)}-${ctSectionName} saved directly to the timetable!`
            : `${getClassName(ctClassKey)}-${ctSectionName} के सभी विषय व ${bundleProposals.length} पीरियड सीधे टाइमटेबल में सेव हो गए!`,
        });
        return;
      }

      const res = await submitTeacherPeriodProposalsToServer({
        sessionId: config.activeSessionId,
        teacherId: effectiveSenderId,
        teacherName: teacherUser.Name,
        proposalScope: 'class_teacher',
        targetClassKey: ctClassKey,
        targetSectionName: ctSectionName || 'A',
        proposals: bundleProposals,
      });

      if (!res.success) {
        setSubmitBanner({
          type: 'error',
          text: isEn
            ? `Proposal did not reach server: ${res.sheetError || 'Please try again'}`
            : `प्रस्ताव सर्वर तक नहीं पहुंचा: ${res.sheetError || 'कृपया पुनः प्रयास करें'}`,
        });
        return;
      }
      onConfigUpdated?.(res.config);
      setSubmitBanner({
        type: res.sheetSynced ? 'success' : 'warning',
        text: isEn
          ? `${unionSubIds.length} subject(s) and ${bundleProposals.length} period(s) for ${getClassName(ctClassKey)}-${ctSectionName} sent to the Manager! Once verified, the school timetable and Google Sheet will update.`
          : `${getClassName(ctClassKey)}-${ctSectionName} के ${unionSubIds.length} विषय और ${bundleProposals.length} पीरियड मैनेजर को भेज दिए गए! सत्यापन होते ही पूरा स्कूल टाइमटेबल व Google Sheet अपडेट हो जाएंगे।`,
      });
    } catch {
      setSubmitBanner({
        type: 'error',
        text: isEn
          ? 'Error sending class setup — please try again.'
          : 'क्लास सेटअप भेजने में त्रुटि आई — कृपया पुनः प्रयास करें।',
      });
    } finally {
      setCtIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 animate-fadeIn">
      {/* Clean SaaS Header + 2 Clear Modes */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900">
            {currentLang === 'en' ? 'School Master Timetable & Period Setup' : 'स्कूल मास्टर टाइमटेबल व पीरियड सेटअप'}
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-0.5 tabular-nums">
            <span>{isEn ? `Session ${config.activeSessionId}` : `सत्र ${config.activeSessionId}`}</span>
            <span aria-hidden="true">·</span>
            <span>
              {isEn ? 'My weekly periods:' : 'मेरे साप्ताहिक पीरियड:'}{' '}
              <strong className="text-slate-800">{myWorkload.periodsPerWeek}</strong>
            </span>
            {proposalStats.pending > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700 font-semibold">
                  {isEn ? `Pending proposals: ${proposalStats.pending}` : `लंबित प्रस्ताव: ${proposalStats.pending}`}
                </span>
              </>
            )}
            {proposalStats.rejected > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-rose-700 font-semibold">
                  {isEn ? `Needs revision: ${proposalStats.rejected}` : `सुधार हेतु: ${proposalStats.rejected}`}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setViewMode('master_setup')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'master_setup'
                  ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              {isEn ? '🏫 Master Timetable (Click Period)' : '🏫 मास्टर टाइमटेबल'}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('class_teacher_setup')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'class_teacher_setup'
                  ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              {isEn ? '📋 My Class & Subjects' : '📋 मेरी क्लास व विषय'}
            </button>
          </div>
          <button
            type="button"
            onClick={handleRefreshTimetableData}
            disabled={isRefreshing}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <i className={`fa-solid fa-rotate-right ${isRefreshing ? 'fa-spin' : ''}`} aria-hidden="true"></i>
            <span>{isRefreshing ? (isEn ? 'Refreshing...' : 'ताज़ा हो रहा...') : isEn ? 'Refresh' : 'ताज़ा करें'}</span>
          </button>
        </div>
      </div>

      {submitBanner && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold ${
            submitBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : submitBanner.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {submitBanner.text}
        </div>
      )}

      {/* ================================================================= */}
      {/* MODE 1: TEACHER MASTER TIMETABLE + 1-DAY CLICK-TO-SET             */}
      {/* ================================================================= */}
      {viewMode === 'master_setup' && (
        <div className="space-y-4">
          {myTodaySubstitutions.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-bold text-amber-950">
                {isEn ? "Today's Substitution Duty:" : 'आज आपकी बदली ड्यूटी:'}{' '}
                {myTodaySubstitutions
                  .map((s) => `${s.periodLabel} (${getClassName(s.classKey)}-${s.sectionName} · ${s.subjectName})`)
                  .join(' | ')}
              </div>
            </div>
          )}

          {/* Top Bar: Day Picker + View Switch + Submit Action */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              {/* Day Tabs */}
              <div className="flex flex-wrap items-center gap-1.5">
                {WEEKDAYS.map((day) => {
                  const active = selectedDay === day;
                  const isToday = day === todayDay;
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => setSelectedDay(day)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {shortDay(day)}
                      {isToday ? (isEn ? ' (Today)' : ' (आज)') : ''}
                    </button>
                  );
                })}
              </div>

              {/* Sub-view Switch + Load Live + Submit */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex p-0.5 bg-slate-100 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setGridSubView('master_day')}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 ${
                      gridSubView === 'master_day' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {isEn ? '1-Day Master Grid' : '1-दिन मास्टर ग्रिड'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setGridSubView('my_week')}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 ${
                      gridSubView === 'my_week' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {isEn ? 'My Full Week' : 'मेरा पूरा सप्ताह'}
                  </button>
                </div>

                {myEntries.length > 0 && draftProposals.length === 0 && (
                  <button
                    type="button"
                    onClick={handleImportMyLiveEntriesToDraft}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {isEn ? 'Load Current Timetable' : 'पुराना टाइमटेबल लोड करें'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleSubmitAllSelfToManager(isTeachingManager)}
                  disabled={isSubmitting || draftProposals.length === 0}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer shadow-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums"
                >
                  <i
                    className={`fa-solid ${isSubmitting ? 'fa-circle-notch fa-spin' : isTeachingManager ? 'fa-check-double' : 'fa-paper-plane'}`}
                    aria-hidden="true"
                  ></i>
                  <span>
                    {isSubmitting
                      ? isEn
                        ? 'Sending...'
                        : 'भेजा जा रहा...'
                      : isTeachingManager
                      ? isEn
                        ? `Save to Timetable (${draftProposals.length})`
                        : `सीधे टाइमटेबल में सेव करें (${draftProposals.length})`
                      : isEn
                      ? `Send to Manager (${draftProposals.length})`
                      : `मैनेजर को भेजें (${draftProposals.length})`}
                  </span>
                </button>
              </div>
            </div>

            {/* TOP STRIP: MY SELECTED DAY SCHEDULE (CLICK ANY PERIOD TO SET/CHANGE) */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-800">
                  {isEn
                    ? `My ${fullDay(selectedDay)} Schedule — click any period to set your class and subject:`
                    : `मेरा ${fullDay(selectedDay)} का टाइमटेबल — किसी भी पीरियड पर क्लिक करके अपनी क्लास व विषय सेट करें:`}
                </div>
                {draftSelfConflicts.size > 0 && (
                  <span className="text-xs font-bold text-rose-700">
                    {isEn
                      ? `⚠️ Conflict in ${draftSelfConflicts.size} slot(s)`
                      : `⚠️ ${draftSelfConflicts.size} स्लॉट में टकराव है`}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
                {allSlots.map((slot) => {
                  if (slot.isBreak) {
                    return (
                      <div
                        key={slot.id}
                        className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex flex-col justify-center"
                      >
                        <div className="font-bold">{slot.label}</div>
                        <div className="text-[10px] tabular-nums">
                          {formatTime12Hr(slot.startTime)}
                        </div>
                      </div>
                    );
                  }
                  const draftMatches = draftProposals.filter(
                    (p) => p.periodId === slot.id && p.days.includes(selectedDay)
                  );
                  const liveMatches = myEntries.filter(
                    (e) => e.day === selectedDay && e.periodId === slot.id
                  );
                  const startM = parseHHMMToMinutes(slot.startTime);
                  const endM = parseHHMMToMinutes(slot.endTime);
                  const isLiveNow = selectedDay === todayDay && nowMinutes >= startM && nowMinutes <= endM;
                  const firstDraft = draftMatches[0];
                  const firstLive = liveMatches[0];
                  const hasConflict = firstDraft ? draftSelfConflicts.has(firstDraft.id) : false;

                  return (
                    <button
                      key={slot.id}
                      type="button"
                      onClick={() =>
                        openQuickSlotModal({
                          periodId: slot.id,
                          periodLabel: slot.label,
                          classKey: firstDraft?.classKeys[0] || firstLive?.classKey,
                          sectionName: firstDraft?.sectionName || firstLive?.sectionName || 'A',
                        })
                      }
                      className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all min-h-[78px] flex flex-col justify-between ${
                        hasConflict
                          ? 'bg-rose-50 border-rose-300'
                          : firstDraft
                          ? firstDraft.status === 'approved'
                            ? 'bg-emerald-50 border-emerald-300'
                            : 'bg-amber-50 border-amber-300'
                          : firstLive
                          ? 'bg-indigo-50 border-indigo-200'
                          : 'bg-slate-50 hover:bg-indigo-50/40 border-dashed border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px] font-bold text-slate-900 tabular-nums">
                        <span>{slot.label}</span>
                        {isLiveNow && <span className="text-[10px] text-emerald-700 font-bold">LIVE</span>}
                      </div>
                      {firstDraft ? (
                        <div className="mt-1">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {firstDraft.classKeys.map((c) => getClassName(c)).join('+')}
                          </div>
                          <div className="text-[11px] text-slate-700 truncate">
                            {firstDraft.subjectName}
                          </div>
                          <div className="text-[10px] font-semibold mt-0.5 text-amber-800">
                            {hasConflict
                              ? isEn
                                ? '⚠️ Conflict'
                                : '⚠️ टकराव'
                              : firstDraft.status === 'approved'
                              ? isEn
                                ? '✓ Confirmed'
                                : '✓ पक्का'
                              : isEn
                              ? 'Draft / Pending'
                              : 'ड्राफ्ट / लंबित'}
                          </div>
                        </div>
                      ) : firstLive ? (
                        <div className="mt-1">
                          <div className="text-xs font-bold text-indigo-950 truncate">
                            {liveMatches.map((x) => getClassName(x.classKey)).join('+')}
                          </div>
                          <div className="text-[11px] text-slate-700 truncate">{firstLive.subjectName}</div>
                          <div className="text-[10px] text-indigo-700">
                            {isEn ? '✓ In Timetable' : '✓ टाइमटेबल में'}
                          </div>
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-500 mt-1">
                          {isEn ? '+ Set Period' : '+ पीरियड सेट करें'}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* MAIN GRID: MASTER TIMETABLE FOR SELECTED DAY OR FULL WEEK */}
            {gridSubView === 'master_day' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                  <div>
                    {isEn ? (
                      <>
                        <strong>Whole School — {fullDay(selectedDay)}:</strong> Click any empty box (or your own box).
                        <span className="ml-2 text-slate-400">
                          Blue = Confirmed · Yellow = Pending/Draft · Empty = Available
                        </span>
                      </>
                    ) : (
                      <>
                        <strong>पूरा स्कूल — {fullDay(selectedDay)}:</strong> किसी भी खाली बॉक्स (या अपने बॉक्स) पर क्लिक करें।
                        <span className="ml-2 text-slate-400">
                          नीला = पक्का टाइमटेबल · पीला = पेंडिंग/ड्राफ्ट · खाली = चुनने के लिए उपलब्ध
                        </span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowFreeTeachersRow((v) => !v)}
                    className="text-xs font-bold text-indigo-700 hover:text-indigo-900 cursor-pointer whitespace-nowrap"
                  >
                    {showFreeTeachersRow
                      ? isEn
                        ? 'Hide Free Teachers ↑'
                        : 'खाली टीचर छुपाएं ↑'
                      : isEn
                      ? 'Show Free Teachers per Period ↓'
                      : 'हर पीरियड में खाली टीचर देखें ↓'}
                  </button>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full min-w-[820px] border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#0c2340] text-white">
                        <th className="p-2.5 text-left border-r border-white/15 sticky left-0 bg-[#0c2340] z-10 min-w-[110px]">
                          {isEn ? 'Class / Section' : 'कक्षा / सेक्शन'}
                        </th>
                        {teachingSlots.map((slot) => (
                          <th key={slot.id} className="p-2 text-center border-r border-white/15 last:border-r-0 min-w-[115px]">
                            <div className="font-bold">{slot.label}</div>
                            <div className="text-[10px] text-blue-200 font-normal tabular-nums">
                              {formatTime12Hr(slot.startTime)}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {classSectionTargets.map((target) => {
                        const isMyClass = myAssignedClasses.some(
                          (c) => c.toLowerCase() === target.classKey.toLowerCase()
                        );
                        return (
                          <tr key={`${target.classKey}::${target.sectionName}`} className="hover:bg-slate-50/70">
                            <td className="p-2.5 bg-slate-50 border-r border-slate-200 font-bold text-slate-900 sticky left-0 z-10">
                              <div className="flex items-center justify-between gap-1">
                                <span>
                                  {getClassName(target.classKey)}
                                  {target.sectionName !== 'A' ? `-${target.sectionName}` : ''}
                                </span>
                                {isMyClass && (
                                  <span className="text-[10px] text-indigo-700 font-semibold">
                                    {isEn ? 'Mine' : 'मेरी'}
                                  </span>
                                )}
                              </div>
                            </td>

                            {teachingSlots.map((slot) => {
                              const liveCell = config.timetable.find(
                                (e) =>
                                  e.sessionId === config.activeSessionId &&
                                  e.day === selectedDay &&
                                  e.periodId === slot.id &&
                                  e.classKey.toLowerCase() === target.classKey.toLowerCase() &&
                                  e.sectionName.toLowerCase() === target.sectionName.toLowerCase()
                              );
                              const myDraftCell = draftProposals.find(
                                (p) =>
                                  p.periodId === slot.id &&
                                  p.days.includes(selectedDay) &&
                                  p.classKeys.some((c) => c.toLowerCase() === target.classKey.toLowerCase()) &&
                                  p.sectionName.toLowerCase() === target.sectionName.toLowerCase()
                              );
                              const otherPendingCell = otherPendingProposals.find(
                                (p) =>
                                  p.periodId === slot.id &&
                                  p.days.includes(selectedDay) &&
                                  p.classKeys.some((c) => c.toLowerCase() === target.classKey.toLowerCase()) &&
                                  p.sectionName.toLowerCase() === target.sectionName.toLowerCase()
                              );

                              const isMyLive = liveCell && isMeTeacher(liveCell.teacherId, liveCell.teacherName);

                              return (
                                <td
                                  key={slot.id}
                                  className="p-1.5 border-r border-slate-200 last:border-r-0 align-top"
                                >
                                  {myDraftCell ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openQuickSlotModal({
                                          periodId: slot.id,
                                          periodLabel: slot.label,
                                          classKey: target.classKey,
                                          sectionName: target.sectionName,
                                        })
                                      }
                                      className={`w-full p-2 rounded-lg border text-left cursor-pointer transition-colors ${
                                        draftSelfConflicts.has(myDraftCell.id)
                                          ? 'bg-rose-50 border-rose-300 text-rose-950'
                                          : 'bg-amber-50 border-amber-300 text-slate-900'
                                      }`}
                                    >
                                      <div className="font-bold truncate">{myDraftCell.subjectName}</div>
                                      <div className="text-[10px] text-amber-800 truncate">
                                        {isEn ? 'Me' : 'मैं'} ({myDraftCell.status === 'approved' ? (isEn ? '✓ Confirmed' : '✓ पक्का') : isEn ? 'Draft' : 'ड्राफ्ट'})
                                      </div>
                                    </button>
                                  ) : liveCell ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openQuickSlotModal({
                                          periodId: slot.id,
                                          periodLabel: slot.label,
                                          classKey: target.classKey,
                                          sectionName: target.sectionName,
                                        })
                                      }
                                      className={`w-full p-2 rounded-lg border text-left cursor-pointer transition-colors ${
                                        isMyLive
                                          ? 'bg-indigo-50 border-indigo-200 text-indigo-950'
                                          : 'bg-slate-100/80 border-slate-200 text-slate-700 hover:bg-slate-100'
                                      }`}
                                      title={
                                        isMyLive
                                          ? isEn
                                            ? 'Click to change your period'
                                            : 'अपना पीरियड बदलने के लिए क्लिक करें'
                                          : isEn
                                          ? `Already assigned to ${liveCell.teacherName} (${liveCell.subjectName})`
                                          : `पहले से ${liveCell.teacherName} (${liveCell.subjectName}) सेट हैं`
                                      }
                                    >
                                      <div className="font-bold truncate">{liveCell.subjectName}</div>
                                      <div className="text-[10px] truncate">
                                        {isMyLive ? (isEn ? 'Me (Assigned)' : 'मैं (सेट है)') : liveCell.teacherName || (isEn ? 'Teacher' : 'शिक्षक')}
                                      </div>
                                    </button>
                                  ) : otherPendingCell ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openQuickSlotModal({
                                          periodId: slot.id,
                                          periodLabel: slot.label,
                                          classKey: target.classKey,
                                          sectionName: target.sectionName,
                                        })
                                      }
                                      className="w-full p-2 rounded-lg border border-amber-200 bg-amber-50/50 text-left cursor-pointer"
                                    >
                                      <div className="font-semibold text-amber-900 truncate">
                                        {otherPendingCell.subjectName}
                                      </div>
                                      <div className="text-[10px] text-amber-700 truncate">
                                        {isEn ? `Proposed: ${otherPendingCell.teacherName}` : `प्रस्ताव: ${otherPendingCell.teacherName}`}
                                      </div>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openQuickSlotModal({
                                          periodId: slot.id,
                                          periodLabel: slot.label,
                                          classKey: target.classKey,
                                          sectionName: target.sectionName,
                                        })
                                      }
                                      className="w-full py-2.5 px-2 rounded-lg border border-dashed border-slate-200 hover:border-indigo-400 hover:bg-indigo-50/40 text-slate-400 hover:text-indigo-700 text-[11px] font-semibold cursor-pointer transition-colors"
                                    >
                                      {isEn ? '+ Select' : '+ चुनें'}
                                    </button>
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

                {/* Expandable Free Teachers Summary per Period */}
                {showFreeTeachersRow && (
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="text-xs font-bold text-slate-800">
                      {isEn
                        ? `Free Teachers per Period on ${fullDay(selectedDay)}:`
                        : `${fullDay(selectedDay)} को हर पीरियड में खाली शिक्षक:`}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                      {teachingSlots.map((slot) => {
                        const freeList = freeTeachersByPeriod.get(slot.id) || [];
                        return (
                          <div key={slot.id} className="p-2.5 rounded-xl bg-white border border-slate-200">
                            <div className="font-bold text-slate-900 tabular-nums">
                              {slot.label} · {isEn ? `${freeList.length} free` : `${freeList.length} खाली`}
                            </div>
                            <div className="text-[11px] text-slate-600 mt-1">
                              {freeList.length > 0
                                ? freeList.map((t) => t.Name).join(', ')
                                : isEn
                                ? 'None free'
                                : 'कोई खाली नहीं'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* MY FULL WEEKLY SCHEDULE */
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[720px] border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#0c2340] text-white">
                      <th className="p-2.5 text-left border-r border-white/15">{isEn ? 'Period' : 'पीरियड'}</th>
                      {WEEKDAYS.map((day) => (
                        <th key={day} className="p-2.5 text-center border-r border-white/15 last:border-r-0">
                          {fullDay(day)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {allSlots.map((slot) =>
                      slot.isBreak ? (
                        <tr key={slot.id} className="bg-amber-50 border-y border-amber-200">
                          <td className="p-2 font-bold text-amber-900">{slot.label}</td>
                          <td colSpan={6} className="p-2 text-center font-bold text-amber-900 tabular-nums">
                            {isEn ? 'Break' : 'मध्यांतर'} ({formatTime12Hr(slot.startTime)} – {formatTime12Hr(slot.endTime)})
                          </td>
                        </tr>
                      ) : (
                        <tr key={slot.id} className="border-b border-slate-200">
                          <td className="p-2 bg-slate-50 border-r border-slate-200 font-bold tabular-nums">
                            <div>{slot.label}</div>
                            <div className="text-[10px] text-slate-500">{formatTime12Hr(slot.startTime)}</div>
                          </td>
                          {WEEKDAYS.map((day) => {
                            const draftC = draftProposals.find(
                              (p) => p.periodId === slot.id && p.days.includes(day)
                            );
                            const liveCells = myEntries.filter((e) => e.day === day && e.periodId === slot.id);
                            return (
                              <td key={day} className="p-2 border-r border-slate-200 last:border-r-0 text-center">
                                {draftC ? (
                                  <div className="p-1.5 rounded-lg bg-amber-50 border border-amber-200">
                                    <div className="font-bold text-slate-900">
                                      {draftC.classKeys.map((c) => getClassName(c)).join(' + ')}
                                    </div>
                                    <div className="text-[11px] text-amber-900">{draftC.subjectName}</div>
                                  </div>
                                ) : liveCells.length > 0 ? (
                                  <div className="p-1.5 rounded-lg bg-indigo-50 border border-indigo-200">
                                    <div className="font-bold text-indigo-950">
                                      {liveCells.map((c) => getClassName(c.classKey)).join(' + ')}
                                    </div>
                                    <div className="text-[11px] text-slate-700">{liveCells[0].subjectName}</div>
                                  </div>
                                ) : (
                                  <span className="text-slate-300">—</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      )
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODE 2: CLASS TEACHER FULL CLASS SUBJECT + PERIODS BUILDER        */}
      {/* ================================================================= */}
      {viewMode === 'class_teacher_setup' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-5">
          {/* Header + Class Selector */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                {isEn
                  ? 'Set Subjects, Teachers & Periods for My Class'
                  : 'मेरी क्लास के विषय, शिक्षक व सभी पीरियड सेट करें'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {isEn
                  ? `Class Teacher can fill all subjects, assigned teachers, and Periods 1 to ${ctTeachingSlots.length} and submit once to the Manager.`
                  : `कक्षा अध्यापक अपनी क्लास के सारे विषय, हर विषय का शिक्षक और पीरियड 1 से ${ctTeachingSlots.length} भरकर एक बार में मैनेजर को भेज सकते हैं।`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={ctClassKey}
                onChange={(e) => {
                  setCtClassKey(e.target.value);
                  setCtSectionName('A');
                }}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900"
              >
                {allClassKeys.map((ck) => (
                  <option key={ck} value={ck}>
                    {getClassName(ck)}
                    {myAssignedClasses.some((m) => m.toLowerCase() === ck.toLowerCase())
                      ? isEn
                        ? ' (My Class)'
                        : ' (मेरी क्लास)'
                      : ''}
                  </option>
                ))}
              </select>
              <select
                value={ctSectionName}
                onChange={(e) => setCtSectionName(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900"
              >
                {ctSectionsForClass.map((s) => (
                  <option key={s.id} value={s.sectionName}>
                    {isEn ? 'Sec' : 'सेक्शन'} {s.sectionName}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => handleSubmitClassTeacherBundle(isTeachingManager)}
                disabled={ctIsSubmitting}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <i
                  className={`fa-solid ${ctIsSubmitting ? 'fa-circle-notch fa-spin' : 'fa-paper-plane'}`}
                  aria-hidden="true"
                ></i>
                <span>
                  {ctIsSubmitting
                    ? isEn
                      ? 'Sending...'
                      : 'भेजा जा रहा...'
                    : isTeachingManager
                    ? isEn
                      ? 'Save Directly to Timetable'
                      : 'सीधे टाइमटेबल में सेव करें'
                    : isEn
                    ? 'Send to Manager for Verification'
                    : 'मैनेजर को सत्यापन हेतु भेजें'}
                </span>
              </button>
            </div>
          </div>

          {/* Part 1: Class Subjects + Subject Teacher + Weekly Periods */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                  {isEn
                    ? `Part 1: Subjects & Teachers for ${getClassName(ctClassKey)}-${ctSectionName} (${ctSubjectIds.length} selected)`
                    : `भाग 1: ${getClassName(ctClassKey)}-${ctSectionName} के विषय और उनके शिक्षक (${ctSubjectIds.length} चुने गए)`}
                </h4>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={ctCustomSubName}
                  onChange={(e) => setCtCustomSubName(e.target.value)}
                  placeholder={isEn ? 'Add subject (e.g. GK / Computer)' : 'नया विषय जोड़ें (जैसे: सामान्य ज्ञान)'}
                  className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold w-52"
                />
                <button
                  type="button"
                  onClick={handleCtAddCustomSubject}
                  className="px-3 py-1.5 rounded-xl bg-[#0c2340] text-amber-300 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  {isEn ? '+ Add' : '+ जोड़ें'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {config.subjects.map((sub) => {
                const checked = ctSubjectIds.includes(sub.id);
                const mappedTid = ctSubjectTeachers[sub.id] || '';
                const weeklyTarget = ctWeeklyTargets[sub.id] ?? 6;
                return (
                  <div
                    key={sub.id}
                    className={`p-3 rounded-xl border space-y-2 transition-colors ${
                      checked ? 'bg-indigo-50/40 border-indigo-200' : 'bg-slate-50/50 border-slate-200'
                    }`}
                  >
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="flex items-center gap-2 text-xs font-bold text-slate-900">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setCtSubjectIds((prev) =>
                              checked ? prev.filter((id) => id !== sub.id) : [...prev, sub.id]
                            );
                          }}
                          className="w-4 h-4 accent-indigo-600"
                        />
                        <span>{sub.name}</span>
                      </span>
                      <span className="text-[11px] text-slate-400 font-mono">{sub.code}</span>
                    </label>

                    {checked && (
                      <div className="flex items-center gap-2">
                        <select
                          value={mappedTid}
                          onChange={(e) =>
                            setCtSubjectTeachers((prev) => ({ ...prev, [sub.id]: e.target.value }))
                          }
                          className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                        >
                          <option value="">{isEn ? '-- Select Teacher --' : '-- शिक्षक चुनें --'}</option>
                          {teachers.map((t) => (
                            <option key={t.User_ID} value={t.User_ID}>
                              {t.Name}
                            </option>
                          ))}
                        </select>
                        <select
                          value={weeklyTarget}
                          onChange={(e) =>
                            setCtWeeklyTargets((prev) => ({
                              ...prev,
                              [sub.id]: Number(e.target.value) || 6,
                            }))
                          }
                          className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 tabular-nums"
                          title={isEn ? 'Weekly periods' : 'हफ्ते में कुल पीरियड'}
                        >
                          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map((n) => (
                            <option key={n} value={n}>
                              {isEn ? `${n}/wk` : `${n}/सप्ताह`}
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

          {/* Part 2: Period 1 to N Builder */}
          <div className="space-y-3 pt-2 border-t border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                {isEn
                  ? `Part 2: Set All Periods (Period 1 to ${ctTeachingSlots.length}) for ${getClassName(ctClassKey)}-${ctSectionName}`
                  : `भाग 2: ${getClassName(ctClassKey)}-${ctSectionName} के सभी पीरियड (पीरियड 1 से ${ctTeachingSlots.length}) सेट करें`}
              </h4>
              <span className="text-xs text-slate-500">
                {isEn
                  ? 'Mapped teachers auto-fill when you select a subject'
                  : 'विषय चुनते ही ऊपर मैप किए गए शिक्षक अपने-आप भर जाएंगे'}
              </span>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[740px] border-collapse text-xs">
                <thead className="bg-slate-100 text-slate-700 font-bold">
                  <tr>
                    <th className="p-2.5 text-left">{isEn ? 'Period' : 'पीरियड'}</th>
                    <th className="p-2.5 text-left">{isEn ? 'Subject' : 'विषय'}</th>
                    <th className="p-2.5 text-left">{isEn ? 'Teacher' : 'शिक्षक'}</th>
                    <th className="p-2.5 text-left">{isEn ? 'Days' : 'दिन'}</th>
                    <th className="p-2.5 text-right">{isEn ? 'Action' : 'कार्य'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {ctPeriodRows.map((row, idx) => {
                    const orderedSubjects = [
                      ...config.subjects.filter((s) => ctSubjectIds.includes(s.id)),
                      ...config.subjects.filter((s) => !ctSubjectIds.includes(s.id)),
                    ];
                    const busyIdsOnMonday = new Set(
                      config.timetable
                        .filter(
                          (e) =>
                            e.sessionId === config.activeSessionId &&
                            e.day === 'Monday' &&
                            e.periodId === row.periodId &&
                            !(
                              e.classKey.toLowerCase() === ctClassKey.toLowerCase() &&
                              e.sectionName.toLowerCase() === ctSectionName.toLowerCase()
                            )
                        )
                        .map((e) => e.teacherId.toLowerCase())
                    );
                    const isAllWeek = row.days.length === WEEKDAYS.length;

                    return (
                      <tr key={row.periodId} className="bg-white">
                        <td className="p-2.5 font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          <div>{row.periodLabel}</div>
                          <div className="text-[10px] text-slate-500 font-normal">
                            {formatTime12Hr(row.startTime)}
                          </div>
                        </td>
                        <td className="p-2.5">
                          <select
                            value={row.subjectId}
                            onChange={(e) => {
                              const sid = e.target.value;
                              const sub = config.subjects.find((s) => s.id === sid);
                              const mappedTid = ctSubjectTeachers[sid] || row.teacherId;
                              const mappedTeacher = teachers.find((t) => t.User_ID === mappedTid);
                              setCtPeriodRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        subjectId: sid,
                                        subjectName: sub?.name || '',
                                        teacherId: mappedTid || '',
                                        teacherName: mappedTeacher?.Name || r.teacherName || '',
                                      }
                                    : r
                                )
                              );
                            }}
                            className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900"
                          >
                            <option value="">{isEn ? '-- Select Subject --' : '-- विषय चुनें --'}</option>
                            {orderedSubjects.map((s) => (
                              <option key={s.id} value={s.id}>
                                {ctSubjectIds.includes(s.id) ? '★ ' : ''}
                                {s.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-2.5">
                          <select
                            value={row.teacherId}
                            onChange={(e) => {
                              const tid = e.target.value;
                              const tObj = teachers.find((t) => t.User_ID === tid);
                              setCtPeriodRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, teacherId: tid, teacherName: tObj?.Name || '' }
                                    : r
                                )
                              );
                            }}
                            className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900"
                          >
                            <option value="">{isEn ? '-- Select Teacher --' : '-- शिक्षक चुनें --'}</option>
                            {teachers.map((t) => {
                              const isBusy = busyIdsOnMonday.has(t.User_ID.toLowerCase());
                              return (
                                <option key={t.User_ID} value={t.User_ID}>
                                  {t.Name} {isBusy ? (isEn ? '(Busy Mon)' : '(सोमवार व्यस्त)') : '✓'}
                                </option>
                              );
                            })}
                          </select>
                        </td>
                        <td className="p-2.5">
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setCtPeriodRows((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, days: isAllWeek ? ['Monday'] : [...WEEKDAYS] } : r
                                  )
                                )
                              }
                              className={`px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                                isAllWeek
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-white text-slate-700 border-slate-300'
                              }`}
                            >
                              {isAllWeek ? (isEn ? 'Mon–Sat' : 'सोम–शनि') : isEn ? 'Custom' : 'कस्टम'}
                            </button>
                            {!isAllWeek &&
                              WEEKDAYS.map((wd) => {
                                const on = row.days.includes(wd);
                                return (
                                  <button
                                    key={wd}
                                    type="button"
                                    onClick={() =>
                                      setCtPeriodRows((prev) =>
                                        prev.map((r, i) => {
                                          if (i !== idx) return r;
                                          const nextD = on
                                            ? r.days.filter((d) => d !== wd)
                                            : WEEKDAYS.filter((x) => x === wd || r.days.includes(x));
                                          return { ...r, days: nextD };
                                        })
                                      )
                                    }
                                    className={`px-1.5 py-1 rounded text-[10px] font-bold border cursor-pointer ${
                                      on
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-white text-slate-500 border-slate-200'
                                    }`}
                                  >
                                    {shortDay(wd)}
                                  </button>
                                );
                              })}
                          </div>
                        </td>
                        <td className="p-2.5 text-right">
                          {(row.subjectId || row.teacherId) && (
                            <button
                              type="button"
                              onClick={() =>
                                setCtPeriodRows((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, subjectId: '', subjectName: '', teacherId: '', teacherName: '' } : r
                                  )
                                )
                              }
                              className="px-2 py-1 rounded-lg text-rose-600 hover:bg-rose-50 text-[11px] font-bold cursor-pointer"
                            >
                              {isEn ? 'Clear' : 'साफ़ करें'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* QUICK PERIOD CLICK MODAL (Master Grid Cell Click)                 */}
      {/* ================================================================= */}
      {quickModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3"
          onClick={() => setQuickModal(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#0c2340] px-4 py-3 text-white flex items-center justify-between">
              <div>
                <h4 className="font-bold text-sm text-amber-300">
                  {quickModal.periodLabel} — {isEn ? 'Set Your Period' : 'अपना पीरियड सेट करें'}
                </h4>
                <div className="text-[11px] text-blue-100">
                  {teacherUser.Name} · {fullDay(selectedDay)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuickModal(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark" aria-hidden="true"></i>
              </button>
            </div>

            <div className="p-4 space-y-3.5 max-h-[82vh] overflow-y-auto text-xs">
              {/* Conflict Warning Banner inside Modal if someone else is already in selected cell */}
              {(() => {
                const liveOthers = config.timetable.filter(
                  (e) =>
                    e.sessionId === config.activeSessionId &&
                    e.periodId === quickModal.periodId &&
                    quickModal.days.includes(e.day) &&
                    quickModal.classKeys.some((c) => c.toLowerCase() === e.classKey.toLowerCase()) &&
                    e.sectionName.toLowerCase() === quickModal.sectionName.toLowerCase() &&
                    !isMeTeacher(e.teacherId, e.teacherName)
                );
                const selfBusy = findTeacherConflictsAtSlot(config.timetable, {
                  sessionId: config.activeSessionId,
                  day: selectedDay,
                  periodId: quickModal.periodId,
                  teacherId: canonicalTeacherId || teacherUser.Name,
                  ignoreClassKey: quickModal.primaryClassKey,
                  ignoreSectionName: quickModal.sectionName,
                  subjectId: quickModal.subjectId,
                  subjectName: quickModal.subjectName,
                });
                if (liveOthers.length === 0 && selfBusy.length === 0) return null;
                return (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 font-semibold space-y-1">
                    {liveOthers.length > 0 && (
                      <div>
                        {isEn
                          ? `⚠️ ${liveOthers[0].teacherName} (${liveOthers[0].subjectName}) is already assigned to ${getClassName(liveOthers[0].classKey)} in this period — the Manager can change it during verification.`
                          : `⚠️ ${getClassName(liveOthers[0].classKey)} में इस पीरियड में पहले से ${liveOthers[0].teacherName} (${liveOthers[0].subjectName}) सेट हैं — मैनेजर सत्यापन करके इसे बदल सकते हैं।`}
                      </div>
                    )}
                    {selfBusy.length > 0 && (
                      <div>
                        {isEn
                          ? `⚠️ You are already assigned to ${getClassName(selfBusy[0].classKey)} in this period.`
                          : `⚠️ आप इसी पीरियड में ${getClassName(selfBusy[0].classKey)} में पहले से सेट हैं।`}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Class Selection (Multi-Class Combined supported) */}
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">
                  {isEn
                    ? 'Select Class (tap multiple classes if combined)'
                    : 'कक्षा चुनें (एक से अधिक क्लास एक साथ पढ़ाते हैं तो सब पर क्लिक करें)'}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {allClassKeys.map((ck) => {
                    const active = quickModal.classKeys.some((c) => c.toLowerCase() === ck.toLowerCase());
                    return (
                      <button
                        key={ck}
                        type="button"
                        onClick={() =>
                          setQuickModal((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  classKeys: active
                                    ? prev.classKeys.filter((x) => x.toLowerCase() !== ck.toLowerCase())
                                    : [...prev.classKeys, ck],
                                }
                              : null
                          )
                        }
                        className={`px-2.5 py-1.5 rounded-lg font-bold border cursor-pointer ${
                          active
                            ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {active ? '✓ ' : ''}
                        {getClassName(ck)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Subject + Section + Room */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">{isEn ? 'Subject' : 'विषय'}</label>
                  <select
                    value={quickModal.customSubjectMode ? '__custom__' : quickModal.subjectId}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__custom__') {
                        setQuickModal((prev) =>
                          prev ? { ...prev, customSubjectMode: true, subjectId: '__custom__', subjectName: '' } : null
                        );
                      } else {
                        const sub = config.subjects.find((s) => s.id === val);
                        setQuickModal((prev) =>
                          prev
                            ? {
                                ...prev,
                                customSubjectMode: false,
                                subjectId: val,
                                subjectName: sub?.name || val,
                              }
                            : null
                        );
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900"
                  >
                    {config.subjects.map((sub) => (
                      <option key={sub.id} value={sub.id}>
                        {sub.name} ({sub.code})
                      </option>
                    ))}
                    <option value="__custom__">{isEn ? '✍️ Other / Custom Subject' : '✍️ अन्य / खुद विषय लिखें'}</option>
                  </select>
                  {quickModal.customSubjectMode && (
                    <input
                      type="text"
                      value={quickModal.subjectName}
                      onChange={(e) =>
                        setQuickModal((prev) => (prev ? { ...prev, subjectName: e.target.value } : null))
                      }
                      placeholder={isEn ? 'Enter subject name (e.g. English Grammar)' : 'विषय का नाम लिखें (जैसे: व्याकरण)'}
                      className="mt-1.5 w-full px-3 py-2 rounded-xl border border-indigo-400 font-bold"
                    />
                  )}
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isEn ? 'Section / Room' : 'सेक्शन / कमरा'}</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={quickModal.sectionName}
                      onChange={(e) =>
                        setQuickModal((prev) =>
                          prev ? { ...prev, sectionName: e.target.value || 'A' } : null
                        )
                      }
                      className="w-14 px-2 py-2 rounded-xl border border-slate-300 font-bold text-center"
                      placeholder="A"
                    />
                    <input
                      type="text"
                      value={quickModal.roomNumber}
                      onChange={(e) =>
                        setQuickModal((prev) => (prev ? { ...prev, roomNumber: e.target.value } : null))
                      }
                      className="flex-1 min-w-0 px-2.5 py-2 rounded-xl border border-slate-300 font-semibold"
                      placeholder={isEn ? 'Room' : 'कमरा'}
                    />
                  </div>
                </div>
              </div>

              {/* Apply Days Presets */}
              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700">
                  {isEn ? 'Apply to days:' : 'किन दिनों पर लागू करें:'}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: isEn ? `Only ${shortDay(selectedDay)}` : `सिर्फ़ ${shortDay(selectedDay)}`, days: [selectedDay] },
                    { label: isEn ? 'Full Week (6 Days)' : 'पूरा सप्ताह (6 दिन)', days: [...WEEKDAYS] },
                    { label: isEn ? 'Mon–Wed (3 Days)' : 'सोम–बुध (3 दिन)', days: ['Monday', 'Tuesday', 'Wednesday'] as WeekdayKey[] },
                    { label: isEn ? 'Thu–Sat (3 Days)' : 'गुरु–शनि (3 दिन)', days: ['Thursday', 'Friday', 'Saturday'] as WeekdayKey[] },
                  ].map((preset) => {
                    const isMatch =
                      preset.days.length === quickModal.days.length &&
                      preset.days.every((d) => quickModal.days.includes(d));
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          setQuickModal((prev) => (prev ? { ...prev, days: [...preset.days] } : null))
                        }
                        className={`px-2.5 py-1 rounded-lg font-bold border cursor-pointer ${
                          isMatch
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-slate-50 text-slate-700 border-slate-300'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap gap-1 pt-1">
                  {WEEKDAYS.map((wd) => {
                    const on = quickModal.days.includes(wd);
                    return (
                      <button
                        key={wd}
                        type="button"
                        onClick={() =>
                          setQuickModal((prev) => {
                            if (!prev) return null;
                            const nextD = on
                              ? prev.days.filter((x) => x !== wd)
                              : WEEKDAYS.filter((x) => x === wd || prev.days.includes(x));
                            return { ...prev, days: nextD };
                          })
                        }
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                          on
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-500 border-slate-200'
                        }`}
                      >
                        {shortDay(wd)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                <div>
                  {quickModal.existingDraftId && (
                    <button
                      type="button"
                      onClick={handleRemoveFromQuickModal}
                      className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold cursor-pointer border border-rose-200"
                    >
                      {isEn ? 'Remove from Draft' : 'ड्राफ्ट से हटाएं'}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSaveQuickModalToDraft(false)}
                    className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 font-bold cursor-pointer"
                  >
                    {isEn ? 'Add to Draft' : 'ड्राफ्ट में जोड़ें'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveQuickModalToDraft(true)}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                  >
                    {isEn ? 'Add & Send to Manager' : 'जोड़ें व मैनेजर को भेजें'}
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

export default TeacherTimetableView;
