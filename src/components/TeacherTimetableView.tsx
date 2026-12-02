import React, { useEffect, useMemo, useState } from 'react';
import {
  AcademicsConfigSnapshot,
  SchoolUser,
  TeacherPeriodProposal,
  WeekdayKey,
} from '../types';
import {
  STANDARD_CLASS_ORDER,
  WEEKDAYS,
  WEEKDAY_LABELS_HI,
  applyTeacherProposalsToTimetableAndSections,
  computeTeacherWorkloadMap,
  createTeacherProposalId,
  ensureCustomSubjectInList,
  fetchAcademicsConfigFromServer,
  findFreeAndBusyTeachersAtSlot,
  formatTime12Hr,
  getCurrentTimeMinutesIST,
  getPeriodSetForClass,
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
  initialViewMode?: 'my_schedule' | 'submit_periods' | 'class_timetable' | 'free_teachers';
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
  const [viewMode, setViewMode] = useState<
    'my_schedule' | 'submit_periods' | 'class_timetable' | 'free_teachers'
  >(initialViewMode || 'my_schedule');

  useEffect(() => {
    if (initialViewMode) {
      setViewMode(initialViewMode);
    }
  }, [initialViewMode]);
  const todayDay = getTodayWeekdayKey();
  const todayDate = getTodayDateString();
  const nowMinutes = getCurrentTimeMinutesIST();
  const teachers = useMemo(() => getTeachersOnly(allUsers), [allUsers]);

  const defaultPeriodSet = config.periodSets[0];
  const [finderDay, setFinderDay] = useState<WeekdayKey>(todayDay);
  const [finderPeriodId, setFinderPeriodId] = useState<string>(
    defaultPeriodSet?.slots.find((s) => !s.isBreak)?.id || 'p1'
  );

  const canonicalTeacherId = resolveTeacherCanonicalId(teacherUser);
  const myTeacherId = String(teacherUser.User_ID || canonicalTeacherId || '').trim().toLowerCase();
  const myTeacherUsername = String(teacherUser.Username || '').trim().toLowerCase();
  const myTeacherName = String(teacherUser.Name || '').trim().toLowerCase();

  const allClassKeys = useMemo(() => {
    const keys = new Set<string>(STANDARD_CLASS_ORDER);
    Object.keys(classMap || {}).forEach((k) => {
      if (k.trim()) keys.add(k.trim());
    });
    config.sections.forEach((s) => {
      if (s.classKey.trim()) keys.add(s.classKey.trim());
    });
    return Array.from(keys);
  }, [classMap, config.sections]);

  const myEntries = useMemo(() => {
    return config.timetable.filter((e) => {
      if (e.sessionId !== config.activeSessionId) return false;
      const eId = String(e.teacherId || '').trim().toLowerCase();
      const eName = String(e.teacherName || '').trim().toLowerCase();
      return (
        (myTeacherId && eId === myTeacherId) ||
        (myTeacherUsername && eId === myTeacherUsername) ||
        (myTeacherName && eName === myTeacherName)
      );
    });
  }, [config.timetable, config.activeSessionId, myTeacherId, myTeacherUsername, myTeacherName]);

  const myTodaySubstitutions = useMemo(() => {
    return config.substitutions.filter((s) => {
      if (s.sessionId !== config.activeSessionId || s.date !== todayDate) return false;
      const sId = String(s.substituteTeacherId || '').trim().toLowerCase();
      return (myTeacherId && sId === myTeacherId) || (myTeacherUsername && sId === myTeacherUsername);
    });
  }, [config.substitutions, config.activeSessionId, todayDate, myTeacherId, myTeacherUsername]);

  const myWorkload = useMemo(() => {
    const list = computeTeacherWorkloadMap(config.timetable, config.activeSessionId, [teacherUser]);
    return list[0] || { periodsPerWeek: myEntries.length, classes: [], subjects: [] };
  }, [config.timetable, config.activeSessionId, teacherUser, myEntries.length]);

  const myAssignedClassRaw = String(teacherUser.Assigned_Class || '').split(/[,;|]/)[0]?.trim() || 'C5';
  const [selectedClassKey, setSelectedClassKey] = useState<string>(myAssignedClassRaw);
  const [selectedSection, setSelectedSection] = useState<string>('A');

  const classPeriodSet = useMemo(
    () => getPeriodSetForClass(config, selectedClassKey),
    [config, selectedClassKey]
  );

  const freeBusyResult = useMemo(
    () =>
      findFreeAndBusyTeachersAtSlot(
        config.timetable,
        config.substitutions,
        config.activeSessionId,
        finderDay,
        finderPeriodId,
        todayDate,
        teachers
      ),
    [config.timetable, config.substitutions, config.activeSessionId, finderDay, finderPeriodId, todayDate, teachers]
  );

  const allSlots = defaultPeriodSet?.slots || [];
  const teachingSlots = useMemo(() => allSlots.filter((s) => !s.isBreak), [allSlots]);

  // =========================================================================
  // TEACHER PERIOD PROPOSAL BUILDER (Teacher -> Manager Verification)
  // =========================================================================
  const myServerProposals = useMemo(() => {
    return (config.teacherProposals || []).filter((p) => {
      if (p.sessionId !== config.activeSessionId) return false;
      const pId = String(p.teacherId || '').trim().toLowerCase();
      const pName = String(p.teacherName || '').trim().toLowerCase();
      return (
        (myTeacherId && pId === myTeacherId) ||
        (myTeacherUsername && pId === myTeacherUsername) ||
        (myTeacherName && pName === myTeacherName)
      );
    });
  }, [config.teacherProposals, config.activeSessionId, myTeacherId, myTeacherUsername, myTeacherName]);

  const [draftProposals, setDraftProposals] = useState<TeacherPeriodProposal[]>(myServerProposals);
  const [customSubRows, setCustomSubRows] = useState<Record<string, boolean>>({});
  const [isDirty, setIsDirty] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [submitBanner, setSubmitBanner] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setIsDirty(false);
    setCustomSubRows({});
    setSubmitBanner(null);
    setDraftProposals(myServerProposals);
  }, [myTeacherId, myTeacherName, config.activeSessionId]);

  useEffect(() => {
    if (!isDirty) {
      setDraftProposals(myServerProposals);
    }
  }, [myServerProposals, isDirty]);

  const proposalStats = useMemo(() => {
    const active = draftProposals;
    return {
      total: active.length,
      pending: active.filter((p) => p.status === 'pending').length,
      approved: active.filter((p) => p.status === 'approved').length,
      rejected: active.filter((p) => p.status === 'rejected').length,
    };
  }, [draftProposals]);

  const handleAddPeriodRow = (slotId: string, slotLabel: string) => {
    const defaultSub = config.subjects[0];
    const defaultCls =
      allClassKeys.find((k) => k.toLowerCase() === myAssignedClassRaw.toLowerCase()) ||
      allClassKeys[0] ||
      'C1';
    const nextRow: TeacherPeriodProposal = {
      id: createTeacherProposalId(canonicalTeacherId || teacherUser.Name, slotId),
      sessionId: config.activeSessionId,
      teacherId: canonicalTeacherId || teacherUser.Name,
      teacherName: teacherUser.Name,
      periodId: slotId,
      periodLabel: slotLabel,
      classKeys: [defaultCls],
      sectionName: 'A',
      subjectId: defaultSub?.id || 'sub_hindi',
      subjectName: defaultSub?.name || 'Hindi',
      days: [...WEEKDAYS],
      roomNumber: '',
      note: '',
      status: 'pending',
      submittedAt: getLocalTimestamp(),
    };
    setDraftProposals((prev) => [...prev, nextRow]);
    setIsDirty(true);
    setSubmitBanner(null);
  };

  const handleUpdateProposalRow = (
    rowId: string,
    patch: Partial<TeacherPeriodProposal>,
    markPendingIfChanged = true
  ) => {
    setDraftProposals((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        return {
          ...row,
          ...patch,
          status: markPendingIfChanged ? 'pending' : row.status,
          managerNote: markPendingIfChanged ? '' : row.managerNote,
        };
      })
    );
    setIsDirty(true);
    setSubmitBanner(null);
  };

  const handleToggleProposalClass = (rowId: string, classKey: string) => {
    setDraftProposals((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const exists = row.classKeys.some((k) => k.toLowerCase() === classKey.toLowerCase());
        const nextClasses = exists
          ? row.classKeys.filter((k) => k.toLowerCase() !== classKey.toLowerCase())
          : [...row.classKeys, classKey];
        return {
          ...row,
          classKeys: nextClasses,
          status: 'pending',
          managerNote: '',
        };
      })
    );
    setIsDirty(true);
    setSubmitBanner(null);
  };

  const handleToggleProposalDay = (rowId: string, day: WeekdayKey) => {
    setDraftProposals((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const exists = row.days.includes(day);
        const nextDays = exists
          ? row.days.filter((d) => d !== day)
          : WEEKDAYS.filter((wd) => wd === day || row.days.includes(wd));
        return {
          ...row,
          days: nextDays,
          status: 'pending',
          managerNote: '',
        };
      })
    );
    setIsDirty(true);
    setSubmitBanner(null);
  };

  const handleRemoveProposalRow = (rowId: string) => {
    setDraftProposals((prev) => prev.filter((r) => r.id !== rowId));
    setIsDirty(true);
    setSubmitBanner(null);
  };

  const handleImportFromCurrentTimetable = () => {
    if (myEntries.length === 0) return;
    // Group by (periodId, subjectId, sectionName) and merge days & combined classes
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
      });
    });

    setDraftProposals(imported);
    setIsDirty(true);
    setSubmitBanner({
      type: 'success',
      text: `मौजूदा टाइमटेबल से ${imported.length} पीरियड प्रविष्टियां लोड की गईं — जांचकर "मैनेजर को भेजें" दबाएं।`,
    });
  };

  const handleRefreshTimetableData = async () => {
    setIsRefreshing(true);
    try {
      const fresh = await fetchAcademicsConfigFromServer(true);
      onConfigUpdated?.(fresh);
      setSubmitBanner({
        type: 'success',
        text: isDirty
          ? '🔄 नया डेटा लोड हो गया (आपके अनसेव बदलाव सुरक्षित रखे गए हैं)।'
          : '🔄 टाइमटेबल और पीरियड स्थिति ताज़ा हो गई!',
      });
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSubmitAllToManager = async (directApprove = false) => {
    if (draftProposals.length === 0) {
      setSubmitBanner({
        type: 'error',
        text: 'कृपया पहले कम से कम 1 पीरियड चुनें ("+ इस पीरियड में क्लास सेट करें" बटन दबाएं)। खाली प्रविष्टि नहीं भेजी जा सकती।',
      });
      return;
    }
    for (const row of draftProposals) {
      if (row.classKeys.length === 0) {
        setSubmitBanner({
          type: 'error',
          text: `${row.periodLabel}: कृपया कम से कम 1 कक्षा (Class) चुनें।`,
        });
        return;
      }
      if (!String(row.subjectName || '').trim()) {
        setSubmitBanner({
          type: 'error',
          text: `${row.periodLabel}: कृपया विषय (Subject) चुनें या कस्टम विषय का नाम लिखें।`,
        });
        return;
      }
      if (row.days.length === 0) {
        setSubmitBanner({
          type: 'error',
          text: `${row.periodLabel}: कृपया कम से कम 1 दिन चुनें।`,
        });
        return;
      }
    }

    setIsSubmitting(true);
    setSubmitBanner(null);
    const nowTs = getLocalTimestamp();
    const effectiveTeacherId = canonicalTeacherId || teacherUser.Name;

    let workingSubjects = [...config.subjects];
    let subjectsAdded = false;
    const prepared: TeacherPeriodProposal[] = draftProposals.map((row) => {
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
              note: `मैनेजर टीचिंग शेड्यूल (${prepared.length} स्लॉट) सीधे टाइमटेबल में सेव किया गया`,
            });
            if (assignRes.success) {
              latestConfig = assignRes.config;
            }
          } catch {}
        }

        setDraftProposals(prepared);
        setCustomSubRows({});
        setIsDirty(false);
        onConfigUpdated?.(latestConfig);
        setSubmitBanner({
          type: saveRes.sheetSynced ? 'success' : 'warning',
          text: saveRes.sheetSynced
            ? `✅ ${teacherUser.Name} के ${prepared.length} पीरियड सीधे स्कूल व मास्टर टाइमटेबल में सेव और Google Sheet में सिंक हो गए!`
            : `✅ ${teacherUser.Name} के ${prepared.length} पीरियड स्कूल टाइमटेबल में सेव हो गए! (Google Sheet सिंक के लिए Apps Script जांचें)`,
        });
        return;
      }

      const res = await submitTeacherPeriodProposalsToServer({
        sessionId: config.activeSessionId,
        teacherId: effectiveTeacherId,
        teacherName: teacherUser.Name,
        proposals: prepared,
      });
      if (!res.success) {
        setSubmitBanner({
          type: 'error',
          text: `⚠️ प्रस्ताव सर्वर/शीट तक नहीं पहुंचा: ${res.sheetError || 'इंटरनेट जांचकर पुनः प्रयास करें'}`,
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
            note: `पीरियड व विषय शेड्यूल (${prepared.length} स्लॉट) सबमिट किया गया`,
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
          if (assignRes.success) {
            latestConfig = assignRes.config;
          }
        } catch {}
      }
      setDraftProposals(prepared);
      setCustomSubRows({});
      setIsDirty(false);
      onConfigUpdated?.(latestConfig);
      setSubmitBanner({
        type: res.sheetSynced ? 'success' : 'warning',
        text: res.sheetSynced
          ? `✅ आपके ${prepared.length} पीरियड प्रस्ताव मैनेजर को भेज दिए गए हैं और Google Sheet में सिंक हो गए!`
          : `⚠️ आपके ${prepared.length} पीरियड प्रस्ताव ऐप सर्वर पर सेव हो गए हैं, लेकिन Google Sheet में सिंक नहीं हो सके (${res.sheetError || 'Sheet कनेक्शन त्रुटि'})। कृपया कुछ देर बाद "ताज़ा करें" या पुनः सबमिट करें।`,
      });
    } catch {
      setSubmitBanner({
        type: 'error',
        text: 'प्रस्ताव भेजते समय त्रुटि आई — कृपया इंटरनेट जांचकर पुनः प्रयास करें।',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const availableSectionsForPeriod = useMemo(() => {
    const secs = Array.from(new Set(config.sections.map((s) => s.sectionName || 'A')));
    return secs.length > 0 ? secs : ['A'];
  }, [config.sections]);

  return (
    <div className="space-y-4 animate-fadeIn">
      {/* Header Summary Card */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-black text-slate-900">
              {currentLang === 'en' ? 'My Timetable & Period Setup' : 'मेरा टाइमटेबल व पीरियड चयन'}
            </h2>
            <span className="px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[11px] font-black">
              Session {config.activeSessionId}
            </span>
            {proposalStats.pending > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-black">
                ⏳ {proposalStats.pending} Pending Verification
              </span>
            )}
            {proposalStats.rejected > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 text-[11px] font-black">
                ⚠️ {proposalStats.rejected} सुधार हेतु
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            कुल साप्ताहिक पीरियड: <strong>{myWorkload.periodsPerWeek} Periods/Week</strong> · आज बदली ड्यूटी:{' '}
            <strong>{myTodaySubstitutions.length}</strong>
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'my_schedule', label: currentLang === 'en' ? 'My Timetable' : 'मेरा टाइमटेबल' },
            {
              id: 'submit_periods',
              label:
                currentLang === 'en'
                  ? '📝 Submit My Periods'
                  : '📝 अपना पीरियड भेजें',
            },
            { id: 'class_timetable', label: currentLang === 'en' ? 'Class Timetable' : 'कक्षा टाइमटेबल' },
            { id: 'free_teachers', label: currentLang === 'en' ? 'Free Teachers' : 'खाली शिक्षक' },
          ].map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setViewMode(btn.id as any)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                viewMode === btn.id
                  ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                  : btn.id === 'submit_periods'
                  ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              {btn.label}
            </button>
          ))}
          <button
            type="button"
            onClick={handleRefreshTimetableData}
            disabled={isRefreshing}
            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 cursor-pointer flex items-center gap-1.5"
            title="ताज़ा टाइमटेबल व स्थिति लोड करें"
          >
            <i className={`fa-solid fa-rotate-right ${isRefreshing ? 'fa-spin' : ''}`}></i>
            <span>{isRefreshing ? 'ताज़ा हो रहा है...' : 'ताज़ा करें'}</span>
          </button>
        </div>
      </div>

      {/* Mode 1: My Schedule (Today + Full Week Grid) */}
      {viewMode === 'my_schedule' && (
        <div className="space-y-4">
          {/* Quick CTA Banner to Submit/Update Periods for Manager Verification */}
          <div className="bg-gradient-to-r from-indigo-50 via-blue-50 to-emerald-50 border border-indigo-200 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#0c2340] text-amber-300 flex items-center justify-center shrink-0">
                <i className="fa-solid fa-paper-plane" aria-hidden="true"></i>
              </div>
              <div className="text-xs">
                <div className="font-black text-slate-900">
                  {myServerProposals.length === 0
                    ? 'आप किस पीरियड में कौन सी क्लास व विषय पढ़ाते हैं? सीधे मैनेजर को भेजें!'
                    : `आपके ${myServerProposals.length} पीरियड प्रस्ताव दर्ज हैं (${proposalStats.approved} स्वीकृत, ${proposalStats.pending} लंबित)`}
                </div>
                <p className="text-slate-600 mt-0.5">
                  एक से अधिक कक्षाएं (जैसे M1+M2 या 7th+8th Combined) भी एक ही पीरियड में चुन सकते हैं — मैनेजर वेरिफाई करके सीधे Sheet में टाइमटेबल बना देंगे।
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setViewMode('submit_periods')}
              className="px-4 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black whitespace-nowrap cursor-pointer shadow-xs shrink-0"
            >
              📝 पीरियड चुनें व भेजें →
            </button>
          </div>

          {myTodaySubstitutions.length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-2">
              <div className="text-xs sm:text-sm font-black text-amber-950">
                <i className="fa-solid fa-repeat mr-1.5"></i>
                आज आपकी बदली (Substitution) ड्यूटी:
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {myTodaySubstitutions.map((sub) => (
                  <div key={sub.id} className="p-2.5 rounded-xl bg-white border border-amber-200 text-xs">
                    <div className="font-bold text-slate-900">
                      {sub.periodLabel} · {getClassName(sub.classKey)}-{sub.sectionName}
                    </div>
                    <div className="text-slate-600">
                      विषय: {sub.subjectName} (मूल शिक्षक: {sub.originalTeacherName})
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Today's Timeline */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900">
                आज की कक्षाएं ({WEEKDAY_LABELS_HI[todayDay]} · {todayDate})
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {allSlots.map((slot) => {
                if (slot.isBreak) {
                  return (
                    <div
                      key={slot.id}
                      className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-col justify-center"
                    >
                      <div className="font-black">{slot.label}</div>
                      <div className="text-[11px]">
                        {formatTime12Hr(slot.startTime)} – {formatTime12Hr(slot.endTime)}
                      </div>
                    </div>
                  );
                }
                const slotEntries = myEntries.filter((e) => e.day === todayDay && e.periodId === slot.id);
                const entry = slotEntries[0];
                const subEntry = myTodaySubstitutions.find((s) => s.periodId === slot.id);
                const startM = parseHHMMToMinutes(slot.startTime);
                const endM = parseHHMMToMinutes(slot.endTime);
                const isLiveNow = nowMinutes >= startM && nowMinutes <= endM;
                return (
                  <div
                    key={slot.id}
                    className={`p-3 rounded-xl border text-xs transition-all ${
                      isLiveNow
                        ? 'bg-emerald-50 border-emerald-400 ring-2 ring-emerald-400/30'
                        : entry || subEntry
                        ? 'bg-indigo-50/70 border-indigo-200'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-bold text-slate-900">
                      <span>{slot.label}</span>
                      {isLiveNow && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px]">
                          LIVE
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 mb-1.5">
                      {formatTime12Hr(slot.startTime)} – {formatTime12Hr(slot.endTime)}
                    </div>
                    {subEntry ? (
                      <div className="font-bold text-amber-900">
                        [Substitution] {getClassName(subEntry.classKey)}-{subEntry.sectionName} · {subEntry.subjectName}
                      </div>
                    ) : entry ? (
                      <div>
                        <div className="font-black text-indigo-900">
                          {slotEntries.length > 1
                            ? slotEntries.map((x) => `${getClassName(x.classKey)}-${x.sectionName}`).join(' + ')
                            : `${getClassName(entry.classKey)} - Sec ${entry.sectionName}`}
                        </div>
                        <div className="text-slate-700 font-semibold">{entry.subjectName}</div>
                      </div>
                    ) : (
                      <div className="text-[11px] font-semibold text-emerald-700">Free Period (खाली)</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Full Weekly Matrix */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
            <h3 className="text-sm font-black text-slate-900">पूरा साप्ताहिक टाइमटेबल (Mon–Sat)</h3>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[720px] border-collapse text-xs">
                <thead>
                  <tr className="bg-[#0c2340] text-white">
                    <th className="p-2.5 text-left border-r border-white/15">Period</th>
                    {WEEKDAYS.map((day) => (
                      <th key={day} className="p-2.5 text-center border-r border-white/15 last:border-r-0">
                        {WEEKDAY_LABELS_HI[day]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {allSlots.map((slot) => {
                    if (slot.isBreak) {
                      return (
                        <tr key={slot.id} className="bg-amber-50 border-y border-amber-200">
                          <td className="p-2 font-bold text-amber-900">{slot.label}</td>
                          <td colSpan={6} className="p-2 text-center font-bold text-amber-900">
                            Lunch / Break ({formatTime12Hr(slot.startTime)} – {formatTime12Hr(slot.endTime)})
                          </td>
                        </tr>
                      );
                    }
                    return (
                      <tr key={slot.id} className="border-b border-slate-200">
                        <td className="p-2 bg-slate-50 border-r border-slate-200 font-bold">
                          <div>{slot.label}</div>
                          <div className="text-[10px] text-slate-500">
                            {formatTime12Hr(slot.startTime)}
                          </div>
                        </td>
                        {WEEKDAYS.map((day) => {
                          const cells = myEntries.filter((e) => e.day === day && e.periodId === slot.id);
                          const cell = cells[0];
                          return (
                            <td key={day} className="p-2 border-r border-slate-200 last:border-r-0 text-center">
                              {cell ? (
                                <div className="p-1.5 rounded-lg bg-indigo-50 border border-indigo-200">
                                  <div className="font-black text-indigo-950">
                                    {cells.length > 1
                                      ? cells.map((c) => getClassName(c.classKey)).join(' + ')
                                      : `${getClassName(cell.classKey)}-${cell.sectionName}`}
                                  </div>
                                  <div className="text-[11px] text-slate-700">{cell.subjectName}</div>
                                </div>
                              ) : (
                                <span className="text-slate-300">—</span>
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
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODE 1B: TEACHER SUBMIT MY PERIODS TO MANAGER FOR VERIFICATION    */}
      {/* ================================================================= */}
      {viewMode === 'submit_periods' && (
        <div className="space-y-4">
          {/* Instructions & Action Header */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-black text-slate-900 flex items-center gap-2">
                  <span>
                    {isTeachingManager
                      ? `👨‍🏫 ${teacherUser.Name} — अपनी कक्षाएं, विषय व पीरियड सेट करें`
                      : '📝 अपने पीरियड, कक्षा और विषय चुनकर मैनेजर को भेजें'}
                  </span>
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  हर पीरियड (Period 1 से {teachingSlots.length}) में अपनी कक्षा(एं) और विषय चुनें (या ड्रॉपडाउन में "अन्य / खुद विषय लिखें" चुनकर English Grammar, EVS, SST आदि लिखें)।
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {myEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={handleImportFromCurrentTimetable}
                    className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer border border-slate-300"
                  >
                    <i className="fa-solid fa-download mr-1.5"></i>
                    मौजूदा टाइमटेबल से भरें
                  </button>
                )}
                {isTeachingManager ? (
                  <button
                    type="button"
                    onClick={() => handleSubmitAllToManager(true)}
                    disabled={isSubmitting}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-black cursor-pointer shadow-sm flex items-center gap-1.5"
                  >
                    <i
                      className={`fa-solid ${isSubmitting ? 'fa-circle-notch fa-spin' : 'fa-check-double'}`}
                      aria-hidden="true"
                    ></i>
                    <span>{isSubmitting ? 'सेव हो रहा है...' : '✅ सीधे टाइमटेबल में सेव करें'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSubmitAllToManager(false)}
                    disabled={isSubmitting}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-black cursor-pointer shadow-sm flex items-center gap-1.5"
                  >
                    <i
                      className={`fa-solid ${isSubmitting ? 'fa-circle-notch fa-spin' : 'fa-paper-plane'}`}
                      aria-hidden="true"
                    ></i>
                    <span>{isSubmitting ? 'भेजा जा रहा है...' : 'मैनेजर को भेजें (Submit)'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Status Strip */}
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-[11px] font-bold">
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700">
                कुल दर्ज स्लॉट: {proposalStats.total}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                ✅ स्वीकृत (Timetable में सेव): {proposalStats.approved}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
                ⏳ मैनेजर वेरिफिकेशन बाकी: {proposalStats.pending}
              </span>
              {proposalStats.rejected > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-800 border border-rose-200">
                  ⚠️ सुधार के लिए वापस: {proposalStats.rejected}
                </span>
              )}
              {isDirty && (
                <span className="px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-900 border border-indigo-300">
                  ● बदलाव सेव/सबमिट होना बाकी है
                </span>
              )}
            </div>

            {submitBanner && (
              <div
                className={`p-3 rounded-xl border text-xs font-bold ${
                  submitBanner.type === 'success'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : submitBanner.type === 'warning'
                    ? 'bg-amber-50 border-amber-300 text-amber-950'
                    : 'bg-rose-50 border-rose-300 text-rose-900'
                }`}
              >
                {submitBanner.text}
              </div>
            )}
          </div>

          {/* Period-by-Period Builder Cards */}
          <div className="space-y-3">
            {teachingSlots.map((slot) => {
              const slotRows = draftProposals.filter((p) => p.periodId === slot.id);
              const isConfigured = slotRows.length > 0;
              return (
                <div
                  key={slot.id}
                  className={`rounded-2xl border p-4 transition-all ${
                    isConfigured
                      ? 'bg-white border-indigo-200 shadow-sm'
                      : 'bg-slate-50/70 border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`px-3 py-1 rounded-xl text-xs font-black ${
                          isConfigured
                            ? 'bg-[#0c2340] text-amber-300'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {slot.label}
                      </span>
                      <span className="text-xs font-semibold text-slate-500">
                        {formatTime12Hr(slot.startTime)} – {formatTime12Hr(slot.endTime)}
                      </span>
                      {!isConfigured && (
                        <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                          Free Period (खाली)
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleAddPeriodRow(slot.id, slot.label)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                        isConfigured
                          ? 'bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200'
                          : 'bg-[#0c2340] hover:bg-[#10316b] text-amber-300 shadow-xs'
                      }`}
                    >
                      {isConfigured ? '+ अलग दिन/क्लास जोड़ें' : '+ इस पीरियड में क्लास सेट करें'}
                    </button>
                  </div>

                  {slotRows.length > 0 && (
                    <div className="mt-3 space-y-3">
                      {slotRows.map((row, idx) => {
                        const isAllWeek = row.days.length === WEEKDAYS.length;
                        return (
                          <div
                            key={row.id}
                            className={`p-3.5 rounded-xl border space-y-3 ${
                              row.status === 'approved'
                                ? 'bg-emerald-50/40 border-emerald-300'
                                : row.status === 'rejected'
                                ? 'bg-rose-50/50 border-rose-300'
                                : 'bg-indigo-50/30 border-indigo-200'
                            }`}
                          >
                            {/* Row Header: Status + Delete */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                {slotRows.length > 1 && (
                                  <span className="text-[11px] font-black text-slate-600">
                                    विकल्प #{idx + 1}
                                  </span>
                                )}
                                {row.status === 'approved' && (
                                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[11px] font-black">
                                    ✅ मैनेजर द्वारा स्वीकृत {row.verifiedBy ? `(${row.verifiedBy})` : ''}
                                  </span>
                                )}
                                {row.status === 'pending' && (
                                  <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-black">
                                    ⏳ वेरिफिकेशन हेतु लंबित
                                  </span>
                                )}
                                {row.status === 'rejected' && (
                                  <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 text-[11px] font-black">
                                    ⚠️ सुधार करें / पुनः भेजें
                                  </span>
                                )}
                                {row.classKeys.length > 1 && (
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-700 text-white text-[10px] font-black">
                                    🔗 Combined ({row.classKeys.map((c) => getClassName(c)).join(' + ')})
                                  </span>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => handleRemoveProposalRow(row.id)}
                                className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold cursor-pointer border border-rose-200"
                              >
                                <i className="fa-solid fa-trash mr-1"></i> हटाएं
                              </button>
                            </div>

                            {row.status === 'rejected' && row.managerNote && (
                              <div className="p-2.5 rounded-lg bg-rose-100/80 border border-rose-300 text-xs text-rose-900 font-bold">
                                मैनेजर का संदेश: {row.managerNote}
                              </div>
                            )}

                            {/* Subject + Section + Room */}
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <div>
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                  विषय (Subject) *
                                </label>
                                {(() => {
                                  const isKnownSub = config.subjects.some((s) => s.id === row.subjectId);
                                  const isCustomMode =
                                    Boolean(customSubRows[row.id]) ||
                                    row.subjectId === '__custom__' ||
                                    (!isKnownSub && Boolean(row.subjectName));
                                  return (
                                    <div className="space-y-1.5">
                                      <select
                                        value={isCustomMode ? '__custom__' : row.subjectId}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          if (val === '__custom__') {
                                            setCustomSubRows((prev) => ({ ...prev, [row.id]: true }));
                                            handleUpdateProposalRow(row.id, {
                                              subjectId: '__custom__',
                                              subjectName: isKnownSub ? '' : row.subjectName,
                                            });
                                          } else {
                                            setCustomSubRows((prev) => ({ ...prev, [row.id]: false }));
                                            const subObj = config.subjects.find((s) => s.id === val);
                                            handleUpdateProposalRow(row.id, {
                                              subjectId: val,
                                              subjectName: subObj?.name || val,
                                            });
                                          }
                                        }}
                                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900"
                                      >
                                        {config.subjects.map((sub) => (
                                          <option key={sub.id} value={sub.id}>
                                            {sub.name} ({sub.code})
                                          </option>
                                        ))}
                                        <option value="__custom__">
                                          ✍️ अन्य / खुद विषय लिखें (जैसे: English Grammar...)
                                        </option>
                                      </select>
                                      {isCustomMode && (
                                        <input
                                          type="text"
                                          value={row.subjectName}
                                          onChange={(e) =>
                                            handleUpdateProposalRow(row.id, {
                                              subjectId: '__custom__',
                                              subjectName: e.target.value,
                                            })
                                          }
                                          placeholder="विषय का नाम लिखें (जैसे: English Grammar, EVS, SST)"
                                          className="w-full px-3 py-1.5 rounded-xl border-2 border-indigo-400 bg-white text-xs font-bold text-slate-900 focus:outline-none"
                                        />
                                      )}
                                    </div>
                                  );
                                })()}
                              </div>

                              <div>
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                  सेक्शन (Section)
                                </label>
                                <select
                                  value={row.sectionName}
                                  onChange={(e) =>
                                    handleUpdateProposalRow(row.id, { sectionName: e.target.value })
                                  }
                                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900"
                                >
                                  {availableSectionsForPeriod.map((sec) => (
                                    <option key={sec} value={sec}>
                                      Section {sec}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div>
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                  कमरा नं. / टिप्पणी (Optional)
                                </label>
                                <input
                                  type="text"
                                  value={row.roomNumber || ''}
                                  onChange={(e) =>
                                    handleUpdateProposalRow(row.id, { roomNumber: e.target.value })
                                  }
                                  placeholder="जैसे: Room 4"
                                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-900"
                                />
                              </div>
                            </div>

                            {/* Multi-Class Selection Chips */}
                            <div>
                              <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                                कक्षा चुनें (एक से अधिक कक्षाएं एक साथ पढ़ाते हैं तो सब पर क्लिक करें) *
                              </label>
                              <div className="flex flex-wrap gap-1.5">
                                {allClassKeys.map((ck) => {
                                  const selected = row.classKeys.some(
                                    (c) => c.toLowerCase() === ck.toLowerCase()
                                  );
                                  return (
                                    <button
                                      key={ck}
                                      type="button"
                                      onClick={() => handleToggleProposalClass(row.id, ck)}
                                      className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                                        selected
                                          ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                                      }`}
                                    >
                                      {selected ? '✓ ' : ''}
                                      {getClassName(ck)}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* Weekday Selection */}
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <span className="text-[11px] font-bold text-slate-600">दिन:</span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateProposalRow(row.id, {
                                    days: isAllWeek ? ['Monday'] : [...WEEKDAYS],
                                  })
                                }
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                                  isAllWeek
                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                    : 'bg-white text-slate-700 border-slate-300'
                                }`}
                              >
                                {isAllWeek ? '✓ पूरा सप्ताह (Mon–Sat)' : 'Mon–Sat सभी चुनें'}
                              </button>
                              {WEEKDAYS.map((wd) => {
                                const dayOn = row.days.includes(wd);
                                return (
                                  <button
                                    key={wd}
                                    type="button"
                                    onClick={() => handleToggleProposalDay(row.id, wd)}
                                    className={`px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                                      dayOn
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-white text-slate-500 border-slate-300'
                                    }`}
                                  >
                                    {SHORT_DAY_HI[wd]}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Bottom Submit Bar */}
          <div className="bg-white rounded-2xl border-2 border-emerald-300 shadow-md p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-700">
              <div className="font-black text-slate-900">
                सबमिट करने के लिए तैयार: {draftProposals.length} पीरियड प्रविष्टियां
              </div>
              <div>
                मैनेजर इन्हें वेरिफाई करके 1-क्लिक में पूरे स्कूल के टाइमटेबल व Google Sheet में सेव करेंगे।
              </div>
            </div>
            <button
              type="button"
              onClick={handleSubmitAllToManager}
              disabled={isSubmitting}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-black cursor-pointer shadow-sm flex items-center justify-center gap-2 shrink-0"
            >
              <i
                className={`fa-solid ${isSubmitting ? 'fa-circle-notch fa-spin' : 'fa-check-double'}`}
                aria-hidden="true"
              ></i>
              <span>{isSubmitting ? 'भेजा जा रहा है...' : '📤 मैनेजर को भेजें (Submit All)'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Mode 2: Class Timetable Viewer */}
      {viewMode === 'class_timetable' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedClassKey}
              onChange={(e) => setSelectedClassKey(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
            >
              {Array.from(new Set(config.sections.map((s) => s.classKey))).map((ck) => (
                <option key={ck} value={ck}>
                  {getClassName(ck)}
                </option>
              ))}
            </select>
            <select
              value={selectedSection}
              onChange={(e) => setSelectedSection(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
            >
              {config.sections
                .filter((s) => s.classKey.toLowerCase() === selectedClassKey.toLowerCase())
                .map((s) => (
                  <option key={s.id} value={s.sectionName}>
                    Section {s.sectionName}
                  </option>
                ))}
            </select>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[720px] border-collapse text-xs">
              <thead>
                <tr className="bg-[#0c2340] text-white">
                  <th className="p-2.5 text-left">Period</th>
                  {WEEKDAYS.map((day) => (
                    <th key={day} className="p-2.5 text-center">
                      {WEEKDAY_LABELS_HI[day]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {classPeriodSet.slots.map((slot) =>
                  slot.isBreak ? (
                    <tr key={slot.id} className="bg-amber-50 border-y border-amber-200">
                      <td className="p-2 font-bold text-amber-900">{slot.label}</td>
                      <td colSpan={6} className="p-2 text-center font-bold text-amber-900">
                        Lunch / Break
                      </td>
                    </tr>
                  ) : (
                    <tr key={slot.id} className="border-b border-slate-200">
                      <td className="p-2 bg-slate-50 font-bold border-r border-slate-200">
                        {slot.label}
                      </td>
                      {WEEKDAYS.map((day) => {
                        const cell = config.timetable.find(
                          (e) =>
                            e.sessionId === config.activeSessionId &&
                            e.classKey.toLowerCase() === selectedClassKey.toLowerCase() &&
                            e.sectionName.toLowerCase() === selectedSection.toLowerCase() &&
                            e.day === day &&
                            e.periodId === slot.id
                        );
                        return (
                          <td key={day} className="p-2 border-r border-slate-200 text-center">
                            {cell ? (
                              <div className="p-1.5 rounded-lg bg-slate-50 border border-slate-200">
                                <div className="font-bold text-slate-900">{cell.subjectName}</div>
                                <div className="text-[10px] text-indigo-700">{cell.teacherName}</div>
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
        </div>
      )}

      {/* Mode 3: Free Teacher Finder */}
      {viewMode === 'free_teachers' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            <select
              value={finderDay}
              onChange={(e) => setFinderDay(e.target.value as WeekdayKey)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
            >
              {WEEKDAYS.map((d) => (
                <option key={d} value={d}>
                  {WEEKDAY_LABELS_HI[d]}
                </option>
              ))}
            </select>
            <select
              value={finderPeriodId}
              onChange={(e) => setFinderPeriodId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
            >
              {allSlots
                .filter((s) => !s.isBreak)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({formatTime12Hr(s.startTime)})
                  </option>
                ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1.5">
              <div className="text-xs font-black text-emerald-900">
                Free Teachers ({freeBusyResult.freeTeachers.length})
              </div>
              {freeBusyResult.freeTeachers.map((t) => (
                <div key={t.User_ID} className="p-2 rounded-lg bg-white border border-emerald-200 text-xs font-bold">
                  {t.Name}
                </div>
              ))}
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
              <div className="text-xs font-black text-slate-800">
                In Class ({freeBusyResult.busyTeachers.length})
              </div>
              {freeBusyResult.busyTeachers.map(({ teacher, assignmentLabel }) => (
                <div key={teacher.User_ID} className="p-2 rounded-lg bg-white border border-slate-200 text-xs">
                  <div className="font-bold">{teacher.Name}</div>
                  <div className="text-[11px] text-indigo-700">{assignmentLabel}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TeacherTimetableView;
