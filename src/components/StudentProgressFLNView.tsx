import React, { useEffect, useMemo, useState } from 'react';
import { getSchoolConfig } from '../config/schoolConfig';
import {
  AcademicsConfigSnapshot,
  FlnAssessmentRecord,
  FlnPracticeLogRecord,
  FlnProgressSnapshot,
  FlnRuleRating,
  FlnSkillKey,
  FlnSpotCheckRecord,
  FlnSupportLevel,
  FlnWeeklyBehaviorRecord,
  HomeworkTrackerRecord,
  Student,
  StudentBehaviorRecord,
} from '../types';
import {
  EMPTY_FLN_SNAPSHOT,
  FLN_CLASS_GROUP_RUBRICS,
  FLN_FIVE_BEHAVIOR_RULES,
  FLN_LEVEL_META,
  FLN_MICRO_GAPS,
  FLN_RULE_RATING_META,
  FLN_SKILL_ORDER,
  FLN_STRETCH_GOALS,
  computeClassGroupComparison,
  computeClassPracticeAdherence,
  computeCyclePairComparison,
  computeSkillMovementSummary,
  computeStudentFlnInsights,
  computeTopClassMicroGaps,
  fetchFlnProgressSnapshot,
  formatSkillLevelShortCode,
  getAssessmentAverageScore,
  getAssessmentDominantLevel,
  getFlnCyclesForSession,
  getIsoWeekInfo,
  loadLocalFlnSnapshot,
  resolveFlnClassGroup,
  resolveTeacherFlnScope,
  saveFlnAssessmentsBatchDualSync,
  saveFlnPracticeLogDualSync,
  saveFlnSpotCheckDualSync,
  saveFlnWeeklyBehaviorBatchDualSync,
} from '../utils/flnProgressHelper';
import { normalizeClassToken, resolveStudentSection } from '../utils/classPerformanceReportHelper';
import { getLocalDateYMD, getLocalTimestamp } from '../utils/localTime';
import { CLIENT_TAB_ID, realtimeSync } from '../utils/realtimeSync';

interface StudentProgressFLNViewProps {
  students: Student[];
  behaviorList: StudentBehaviorRecord[];
  homeworkTracker?: HomeworkTrackerRecord[];
  classMap?: Record<string, string>;
  academicsConfig?: AcademicsConfigSnapshot;
  isManager: boolean;
  currentUser: {
    id?: string;
    name?: string;
    role?: string;
    assignedClass?: string;
    assignedSubjects?: string;
  };
}

const LEVEL_KEYS: FlnSupportLevel[] = [
  'not_assessed',
  'group_3',
  'group_2',
  'group_1',
  'group_1_plus',
];

const getClassSortOrder = (cls: string): number => {
  const t = normalizeClassToken(cls);
  if (!t) return 999;
  if (t.includes('play') || t.includes('pn') || t.includes('pre')) return 0;
  if (t.includes('nur')) return 1;
  if (t.includes('lkg') || t === 'm1') return 2;
  if (t.includes('ukg') || t === 'm2' || t === 'm3') return 3;
  const m = t.match(/\d+/);
  if (m) return 10 + parseInt(m[0], 10);
  return 500;
};

type StudentDraftState = {
  skills: Record<FlnSkillKey, FlnSupportLevel>;
  microGaps: string[];
  stretchGoals: string[];
  actionPlan: string;
  teacherNote: string;
};

export const StudentProgressFLNView: React.FC<StudentProgressFLNViewProps> = ({
  students,
  behaviorList = [],
  homeworkTracker = [],
  classMap = {},
  academicsConfig,
  isManager,
  currentUser,
}) => {
  const [snapshot, setSnapshot] = useState<FlnProgressSnapshot>(() => loadLocalFlnSnapshot() || EMPTY_FLN_SNAPSHOT);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const selectedSession = academicsConfig?.activeSessionId || '2026-27';
  const cycleOptions = useMemo(() => getFlnCyclesForSession(selectedSession), [selectedSession]);
  const [selectedCycleId, setSelectedCycleId] = useState<string>('baseline');

  useEffect(() => {
    if (!cycleOptions.some((c) => c.id === selectedCycleId)) {
      setSelectedCycleId(cycleOptions[0]?.id || 'baseline');
    }
  }, [cycleOptions, selectedCycleId]);

  const teacherScope = useMemo(
    () =>
      resolveTeacherFlnScope({
        isManager,
        teacherId: currentUser.id,
        teacherName: currentUser.name,
        assignedClass: currentUser.assignedClass,
        assignedSubjects: currentUser.assignedSubjects,
        academicsConfig,
      }),
    [isManager, currentUser, academicsConfig]
  );

  const getDisplayClassName = (raw: string): string => {
    const clean = String(raw || '').trim();
    if (!clean) return 'Unknown';
    return classMap[clean] || classMap[clean.toUpperCase()] || clean;
  };

  const classOptions = useMemo(() => {
    const map = new Map<string, string>();
    students.forEach((s) => {
      const raw = String(s.Class || '').trim();
      if (!raw) return;
      const norm = normalizeClassToken(raw);
      if (norm && !map.has(norm)) map.set(norm, raw);
    });
    let list = Array.from(map.values()).sort((a, b) => getClassSortOrder(a) - getClassSortOrder(b));
    if (!teacherScope.isManager && teacherScope.assignedClassTokens.length > 0) {
      const scoped = list.filter((c) =>
        teacherScope.assignedClassTokens.includes(normalizeClassToken(c))
      );
      if (scoped.length > 0) list = scoped;
    }
    return list;
  }, [students, teacherScope]);

  const [activeSubTab, setActiveSubTab] = useState<'assess' | 'school_levels' | 'comparison' | 'routine' | 'spot_check'>('assess');
  const [selectedClass, setSelectedClass] = useState<string>(() => classOptions[0] || '');
  const [selectedSection, setSelectedSection] = useState<string>('ALL');
  const [levelFilter, setLevelFilter] = useState<'all' | FlnSupportLevel>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showRubricGuide, setShowRubricGuide] = useState<boolean>(false);
  const [unlockBaseline, setUnlockBaseline] = useState<boolean>(false);
  const [expandedStudentId, setExpandedStudentId] = useState<string | null>(null);

  // School-wide Level / Group Board states
  const [schoolClassFilter, setSchoolClassFilter] = useState<string>('ALL');
  const [schoolLevelFilter, setSchoolLevelFilter] = useState<'all' | FlnSupportLevel>('all');
  const [schoolCycleId, setSchoolCycleId] = useState<string>('__latest__');
  const [schoolSkillScope, setSchoolSkillScope] = useState<'overall' | FlnSkillKey>('overall');
  const [schoolSortBy, setSchoolSortBy] = useState<
    'weakest_first' | 'strongest_first' | 'class_roll' | 'low_attendance' | 'name_az'
  >('weakest_first');

  // Phase 3 comparison states
  const [compareCycleA, setCompareCycleA] = useState<string>('baseline');
  const [compareCycleB, setCompareCycleB] = useState<string>('__latest__');
  const [compareStatusFilter, setCompareStatusFilter] = useState<
    'all' | 'improved' | 'stagnant' | 'mastered' | 'incomplete'
  >('all');
  const [editingPlanStudentId, setEditingPlanStudentId] = useState<string | null>(null);
  const [editingPlanText, setEditingPlanText] = useState<string>('');
  const [savingInlinePlan, setSavingInlinePlan] = useState<boolean>(false);

  // Phase 4 states: Daily 30-min Practice Log + Weekly 5 Behavior Rules + Manager Spot Check
  const todayIstYmd = getLocalDateYMD();
  const [practiceDate, setPracticeDate] = useState<string>(todayIstYmd);
  const [practiceReading, setPracticeReading] = useState<boolean>(true);
  const [practiceWriting, setPracticeWriting] = useState<boolean>(true);
  const [practiceMaths, setPracticeMaths] = useState<boolean>(true);
  const [practiceSpeaking, setPracticeSpeaking] = useState<boolean>(false);
  const [practiceNote, setPracticeNote] = useState<string>('');
  const [savingPractice, setSavingPractice] = useState<boolean>(false);

  const [weekOffset, setWeekOffset] = useState<number>(0);
  const activeWeekInfo = useMemo(() => getIsoWeekInfo(todayIstYmd, weekOffset), [todayIstYmd, weekOffset]);
  type WeeklyBehaviorDraft = {
    rulePunctual: FlnRuleRating;
    ruleCleanliness: FlnRuleRating;
    ruleRespect: FlnRuleRating;
    ruleResponsibility: FlnRuleRating;
    ruleSafety: FlnRuleRating;
    note: string;
  };
  const [weeklyBehaviorDrafts, setWeeklyBehaviorDrafts] = useState<Record<string, WeeklyBehaviorDraft>>({});
  const [savingWeeklyBehavior, setSavingWeeklyBehavior] = useState<boolean>(false);

  const [spotDate, setSpotDate] = useState<string>(todayIstYmd);
  const [spotDurationMinutes, setSpotDurationMinutes] = useState<number>(60);
  const [spotTeacherName, setSpotTeacherName] = useState<string>('');
  const [spotObservedRwm, setSpotObservedRwm] = useState<boolean>(true);
  const [spotBooklessSummary, setSpotBooklessSummary] = useState<string>('');
  const [spotWeakSkill, setSpotWeakSkill] = useState<string>('');
  const [spotNextStep, setSpotNextStep] = useState<string>('');
  const [savingSpotCheck, setSavingSpotCheck] = useState<boolean>(false);

  // Draft edits keyed by Student_ID for active session + cycle
  const [draftsByStudent, setDraftsByStudent] = useState<Record<string, StudentDraftState>>({});

  useEffect(() => {
    if (classOptions.length > 0 && !classOptions.includes(selectedClass)) {
      setSelectedClass(classOptions[0]);
    }
  }, [classOptions, selectedClass]);

  const loadSnapshot = async (force = false) => {
    setIsLoading(true);
    try {
      const res = await fetchFlnProgressSnapshot(force);
      setSnapshot(res.snapshot);
      if (force) {
        setStatusNotice({
          type: 'ok',
          text: res.sheetSynced
            ? 'Google Sheet और सर्वर से नवीनतम प्रगति डेटा सिंक हो गया।'
            : 'डिवाइस व सर्वर कैश से डेटा अपडेट हुआ।',
        });
      }
    } catch {
      setStatusNotice({ type: 'err', text: 'प्रगति डेटा लोड करने में समस्या आई।' });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadSnapshot(false);
    const unsub = realtimeSync.subscribe((evt) => {
      if (evt.entity === 'fln_progress' && evt.originTabId !== CLIENT_TAB_ID) {
        loadSnapshot(false);
      }
    });
    return unsub;
  }, []);

  const availableSections = useMemo(() => {
    const normCls = normalizeClassToken(selectedClass);
    const set = new Set<string>();
    (academicsConfig?.sections || []).forEach((sec) => {
      if (normalizeClassToken(sec.classKey) === normCls && sec.sectionName?.trim()) {
        set.add(sec.sectionName.trim().toUpperCase());
      }
    });
    students.forEach((st) => {
      if (normalizeClassToken(st.Class) !== normCls) return;
      const sec = resolveStudentSection(st, academicsConfig);
      if (sec) set.add(sec);
    });
    return Array.from(set).sort();
  }, [students, selectedClass, academicsConfig]);

  useEffect(() => {
    if (selectedSection !== 'ALL' && !availableSections.includes(selectedSection)) {
      setSelectedSection('ALL');
    }
  }, [availableSections, selectedSection]);

  const classStudents = useMemo(() => {
    const normCls = normalizeClassToken(selectedClass);
    return students
      .filter((st) => {
        if (normCls && normalizeClassToken(st.Class) !== normCls) return false;
        if (selectedSection !== 'ALL') {
          const sec = resolveStudentSection(st, academicsConfig);
          if (sec !== selectedSection) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ra = Number(a.Roll_Number || 9999);
        const rb = Number(b.Roll_Number || 9999);
        if (ra !== rb) return ra - rb;
        return String(a.Student_Name || '').localeCompare(String(b.Student_Name || ''));
      });
  }, [students, selectedClass, selectedSection, academicsConfig]);

  const activeClassGroup = useMemo(() => resolveFlnClassGroup(selectedClass), [selectedClass]);
  const activeRubricMeta = FLN_CLASS_GROUP_RUBRICS[activeClassGroup];
  const activeCycleMeta = useMemo(
    () => cycleOptions.find((c) => c.id === selectedCycleId) || cycleOptions[0],
    [cycleOptions, selectedCycleId]
  );

  // Saved assessments lookup for active session + selected cycle and baseline
  const savedForActiveCycle = useMemo(() => {
    const map = new Map<string, FlnAssessmentRecord>();
    snapshot.assessments
      .filter((a) => a.sessionId === selectedSession && a.cycleId === selectedCycleId)
      .forEach((a) => {
        const sid = String(a.studentId || '').trim();
        if (sid) map.set(sid, a);
      });
    return map;
  }, [snapshot.assessments, selectedSession, selectedCycleId]);

  const baselineMap = useMemo(() => {
    const map = new Map<string, FlnAssessmentRecord>();
    snapshot.assessments
      .filter((a) => a.sessionId === selectedSession && (a.isBaseline || a.cycleId === 'baseline'))
      .forEach((a) => {
        const sid = String(a.studentId || '').trim();
        if (sid) map.set(sid, a);
      });
    return map;
  }, [snapshot.assessments, selectedSession]);

  // Clear local drafts when switching session, cycle, or class
  useEffect(() => {
    setDraftsByStudent({});
    setExpandedStudentId(null);
    setUnlockBaseline(false);
  }, [selectedSession, selectedCycleId, selectedClass]);

  const getStudentEffectiveState = (studentId: string): StudentDraftState => {
    if (draftsByStudent[studentId]) return draftsByStudent[studentId];
    const saved = savedForActiveCycle.get(studentId);
    if (saved) {
      return {
        skills: {
          reading: saved.skills?.reading || 'not_assessed',
          writing: saved.skills?.writing || 'not_assessed',
          maths: saved.skills?.maths || 'not_assessed',
          speaking: saved.skills?.speaking || 'not_assessed',
        },
        microGaps: Array.isArray(saved.microGaps) ? saved.microGaps : [],
        stretchGoals: Array.isArray(saved.stretchGoals) ? saved.stretchGoals : [],
        actionPlan: saved.actionPlan || '',
        teacherNote: saved.teacherNote || '',
      };
    }
    return {
      skills: {
        reading: 'not_assessed',
        writing: 'not_assessed',
        maths: 'not_assessed',
        speaking: 'not_assessed',
      },
      microGaps: [],
      stretchGoals: [],
      actionPlan: '',
      teacherNote: '',
    };
  };

  const isRowLocked = (studentId: string): boolean => {
    if (!activeCycleMeta?.isBaseline) return false;
    const saved = savedForActiveCycle.get(studentId);
    if (!saved) return false;
    return !(isManager && unlockBaseline);
  };

  const updateStudentDraft = (studentId: string, updater: (prev: StudentDraftState) => StudentDraftState) => {
    if (isRowLocked(studentId)) return;
    setDraftsByStudent((prev) => {
      const base = prev[studentId] || getStudentEffectiveState(studentId);
      return {
        ...prev,
        [studentId]: updater(base),
      };
    });
  };

  const handleSetSkillLevel = (studentId: string, skill: FlnSkillKey, level: FlnSupportLevel) => {
    if (!teacherScope.allowedSkills.includes(skill)) return;
    updateStudentDraft(studentId, (prev) => ({
      ...prev,
      skills: {
        ...prev.skills,
        [skill]: level,
      },
    }));
  };

  const toggleMicroGap = (studentId: string, gapId: string) => {
    updateStudentDraft(studentId, (prev) => {
      const exists = prev.microGaps.includes(gapId);
      return {
        ...prev,
        microGaps: exists ? prev.microGaps.filter((g) => g !== gapId) : [...prev.microGaps, gapId],
      };
    });
  };

  const toggleStretchGoal = (studentId: string, goalId: string) => {
    updateStudentDraft(studentId, (prev) => {
      const exists = prev.stretchGoals.includes(goalId);
      return {
        ...prev,
        stretchGoals: exists
          ? prev.stretchGoals.filter((g) => g !== goalId)
          : [...prev.stretchGoals, goalId],
      };
    });
  };

  // KPI summary across selected classStudents
  const kpiSummary = useMemo(() => {
    const counts: Record<'total' | 'assessed' | FlnSupportLevel, number> = {
      total: classStudents.length,
      assessed: 0,
      not_assessed: 0,
      group_3: 0,
      group_2: 0,
      group_1: 0,
      group_1_plus: 0,
    };
    classStudents.forEach((st) => {
      const sid = String(st.Student_ID || '').trim();
      const stState = getStudentEffectiveState(sid);
      const pseudoRec: FlnAssessmentRecord = {
        id: '',
        studentId: sid,
        studentName: st.Student_Name,
        className: st.Class,
        classGroup: activeClassGroup,
        sessionId: selectedSession,
        cycleId: selectedCycleId,
        cycleLabel: activeCycleMeta?.labelHi || '',
        isBaseline: Boolean(activeCycleMeta?.isBaseline),
        subject: 'All Foundational',
        skills: stState.skills,
        microGaps: stState.microGaps,
        stretchGoals: stState.stretchGoals,
        actionPlan: stState.actionPlan,
        teacherNote: stState.teacherNote,
        assessedBy: '',
        assessedByRole: '',
        assessedDate: '',
        updatedAt: '',
      };
      const dom = getAssessmentDominantLevel(pseudoRec);
      counts[dom] += 1;
      if (dom !== 'not_assessed') counts.assessed += 1;
    });
    return counts;
  }, [classStudents, draftsByStudent, savedForActiveCycle, activeClassGroup, selectedSession, selectedCycleId, activeCycleMeta]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return classStudents.filter((st) => {
      const sid = String(st.Student_ID || '').trim();
      if (q) {
        const hay = `${st.Student_Name} ${st.Father_Name || ''} ${sid} ${st.Roll_Number || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (levelFilter !== 'all') {
        const stState = getStudentEffectiveState(sid);
        const dom = getAssessmentDominantLevel({
          id: '',
          studentId: sid,
          studentName: st.Student_Name,
          className: st.Class,
          classGroup: activeClassGroup,
          sessionId: selectedSession,
          cycleId: selectedCycleId,
          cycleLabel: '',
          isBaseline: false,
          subject: 'All Foundational',
          skills: stState.skills,
          microGaps: [],
          stretchGoals: [],
          actionPlan: '',
          teacherNote: '',
          assessedBy: '',
          assessedByRole: '',
          assessedDate: '',
          updatedAt: '',
        });
        if (dom !== levelFilter) return false;
      }
      return true;
    });
  }, [classStudents, searchQuery, levelFilter, draftsByStudent, savedForActiveCycle]);

  const dirtyStudentIds = useMemo(() => Object.keys(draftsByStudent), [draftsByStudent]);

  const handleBatchSave = async () => {
    if (dirtyStudentIds.length === 0) return;
    setIsSaving(true);
    setStatusNotice(null);
    const nowIst = getLocalTimestamp();
    const todayYmd = getLocalDateYMD();

    try {
      const recordsToSave: FlnAssessmentRecord[] = [];
      dirtyStudentIds.forEach((sid) => {
        const st = classStudents.find((item) => String(item.Student_ID || '').trim() === sid);
        if (!st) return;
        const draft = draftsByStudent[sid];
        if (!draft) return;
        recordsToSave.push({
          id: `FLN-${selectedSession}-${selectedCycleId}-${sid}`,
          studentId: sid,
          studentName: st.Student_Name,
          className: st.Class,
          classGroup: activeClassGroup,
          sessionId: selectedSession,
          cycleId: selectedCycleId,
          cycleLabel: activeCycleMeta?.labelHi || selectedCycleId,
          isBaseline: Boolean(activeCycleMeta?.isBaseline),
          subject:
            teacherScope.assignedSubjects.length > 0 && !teacherScope.isClassTeacher
              ? teacherScope.assignedSubjects.join(', ')
              : 'All Foundational',
          skills: draft.skills,
          microGaps: draft.microGaps,
          stretchGoals: draft.stretchGoals,
          actionPlan: draft.actionPlan.trim(),
          teacherNote: draft.teacherNote.trim(),
          assessedBy: currentUser.name || 'Teacher',
          assessedById: currentUser.id || '',
          assessedByRole: teacherScope.roleSummaryHi,
          assessedDate: todayYmd,
          updatedAt: nowIst,
        });
      });

      const res = await saveFlnAssessmentsBatchDualSync({
        records: recordsToSave,
        allowBaselineOverwrite: isManager && unlockBaseline,
      });

      setSnapshot(res.snapshot);
      setDraftsByStudent({});
      realtimeSync.broadcastUpdate('fln_progress', 'assessments_batch');
      setStatusNotice({
        type: 'ok',
        text: res.sheetSynced
          ? `${recordsToSave.length} विद्यार्थियों की प्रगति सफलतापूर्वक सर्वर व Google Sheet में सेव हो गई।`
          : `${recordsToSave.length} विद्यार्थियों की प्रगति सर्वर पर सेव हो गई। (${res.sheetError || 'Google Sheet सिंक कतार में'})`,
      });
    } catch {
      setStatusNotice({
        type: 'err',
        text: 'प्रगति सेव करते समय नेटवर्क समस्या आई—कृपया पुनः प्रयास करें।',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const hasSavedBaselineInClass = useMemo(
    () => classStudents.some((st) => baselineMap.has(String(st.Student_ID || '').trim())),
    [classStudents, baselineMap]
  );

  // Phase 3: 15-Day Progress Insights, Cycle Comparison, Stagnant Queue & Root Causes
  const scopedSchoolStudents = useMemo(() => {
    if (teacherScope.isManager || teacherScope.assignedClassTokens.length === 0) return students;
    const filtered = students.filter((st) =>
      teacherScope.assignedClassTokens.includes(normalizeClassToken(st.Class))
    );
    return filtered.length > 0 ? filtered : students;
  }, [students, teacherScope]);

  const schoolInsights = useMemo(
    () =>
      computeStudentFlnInsights({
        students: scopedSchoolStudents,
        assessments: snapshot.assessments,
        sessionId: selectedSession,
        behaviorList,
        homeworkTracker,
      }),
    [scopedSchoolStudents, snapshot.assessments, selectedSession, behaviorList, homeworkTracker]
  );

  const classInsights = useMemo(() => {
    const idSet = new Set(classStudents.map((s) => String(s.Student_ID || '').trim().toLowerCase()));
    return schoolInsights.filter((ins) => idSet.has(ins.studentId.toLowerCase()));
  }, [schoolInsights, classStudents]);

  // Whole-School Level & Group Board Data (All Classes + Sortable Student Directory)
  const schoolDirectoryRows = useMemo(() => {
    const cycleMap = new Map<string, FlnAssessmentRecord>();
    if (schoolCycleId !== '__latest__') {
      snapshot.assessments
        .filter((a) => (!a.sessionId || a.sessionId === selectedSession) && a.cycleId === schoolCycleId)
        .forEach((a) => {
          const sid = String(a.studentId || '').trim().toLowerCase();
          if (sid) cycleMap.set(sid, a);
        });
    }

    const levelRankMap: Record<FlnSupportLevel, number> = {
      group_3: 1,
      group_2: 2,
      group_1: 3,
      group_1_plus: 4,
      not_assessed: 5,
    };

    return schoolInsights.map((ins) => {
      const sidLower = ins.studentId.toLowerCase();
      const record = schoolCycleId === '__latest__' ? ins.latestRecord : cycleMap.get(sidLower) || null;
      const level: FlnSupportLevel =
        schoolSkillScope === 'overall'
          ? getAssessmentDominantLevel(record)
          : record?.skills?.[schoolSkillScope] || 'not_assessed';
      const avgScore =
        schoolSkillScope === 'overall'
          ? getAssessmentAverageScore(record)
          : FLN_LEVEL_META[level].score > 0
          ? FLN_LEVEL_META[level].score
          : null;

      return {
        insight: ins,
        record,
        level,
        levelRank: levelRankMap[level],
        avgScore,
        rawClass: String(ins.student.Class || '').trim(),
        normClass: normalizeClassToken(ins.student.Class || ''),
        displayClass: getDisplayClassName(ins.student.Class || ''),
        classOrder: getClassSortOrder(ins.student.Class || ''),
      };
    });
  }, [schoolInsights, snapshot.assessments, selectedSession, schoolCycleId, schoolSkillScope, classMap]);

  const schoolLevelSummaryCounts = useMemo(() => {
    const base =
      schoolClassFilter === 'ALL'
        ? schoolDirectoryRows
        : schoolDirectoryRows.filter((r) => r.normClass === normalizeClassToken(schoolClassFilter));
    const counts: Record<'total' | 'assessed' | FlnSupportLevel, number> = {
      total: base.length,
      assessed: 0,
      group_3: 0,
      group_2: 0,
      group_1: 0,
      group_1_plus: 0,
      not_assessed: 0,
    };
    base.forEach((r) => {
      counts[r.level] += 1;
      if (r.level !== 'not_assessed') counts.assessed += 1;
    });
    return counts;
  }, [schoolDirectoryRows, schoolClassFilter]);

  const schoolClassMatrix = useMemo(() => {
    const map = new Map<
      string,
      {
        rawClass: string;
        normClass: string;
        displayName: string;
        classOrder: number;
        total: number;
        assessed: number;
        group_3: number;
        group_2: number;
        group_1: number;
        group_1_plus: number;
        not_assessed: number;
      }
    >();

    schoolDirectoryRows.forEach((r) => {
      const key = r.normClass || 'unknown';
      const existing = map.get(key) || {
        rawClass: r.rawClass,
        normClass: r.normClass,
        displayName: r.displayClass,
        classOrder: r.classOrder,
        total: 0,
        assessed: 0,
        group_3: 0,
        group_2: 0,
        group_1: 0,
        group_1_plus: 0,
        not_assessed: 0,
      };
      existing.total += 1;
      existing[r.level] += 1;
      if (r.level !== 'not_assessed') existing.assessed += 1;
      map.set(key, existing);
    });

    return Array.from(map.values()).sort((a, b) => a.classOrder - b.classOrder);
  }, [schoolDirectoryRows]);

  const filteredSortedSchoolRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const normFilterCls = schoolClassFilter === 'ALL' ? '' : normalizeClassToken(schoolClassFilter);

    const list = schoolDirectoryRows.filter((r) => {
      if (normFilterCls && r.normClass !== normFilterCls) return false;
      if (schoolLevelFilter !== 'all' && r.level !== schoolLevelFilter) return false;
      if (q) {
        const hay = `${r.insight.student.Student_Name} ${r.insight.student.Father_Name || ''} ${r.insight.studentId} ${r.insight.student.Roll_Number || ''} ${r.displayClass} ${r.insight.student.Parent_Mobile || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return list.slice().sort((a, b) => {
      if (schoolSortBy === 'weakest_first') {
        if (a.levelRank !== b.levelRank) return a.levelRank - b.levelRank;
        const sa = a.avgScore ?? 99;
        const sb = b.avgScore ?? 99;
        if (sa !== sb) return sa - sb;
        if (a.classOrder !== b.classOrder) return a.classOrder - b.classOrder;
        return String(a.insight.student.Student_Name || '').localeCompare(String(b.insight.student.Student_Name || ''));
      }
      if (schoolSortBy === 'strongest_first') {
        const orderA = a.level === 'not_assessed' ? 99 : 5 - a.levelRank;
        const orderB = b.level === 'not_assessed' ? 99 : 5 - b.levelRank;
        if (orderA !== orderB) return orderA - orderB;
        const sa = a.avgScore ?? -1;
        const sb = b.avgScore ?? -1;
        if (sa !== sb) return sb - sa;
        if (a.classOrder !== b.classOrder) return a.classOrder - b.classOrder;
        return String(a.insight.student.Student_Name || '').localeCompare(String(b.insight.student.Student_Name || ''));
      }
      if (schoolSortBy === 'low_attendance') {
        const aa = a.insight.attendancePct ?? 999;
        const ab = b.insight.attendancePct ?? 999;
        if (aa !== ab) return aa - ab;
        if (a.levelRank !== b.levelRank) return a.levelRank - b.levelRank;
        return String(a.insight.student.Student_Name || '').localeCompare(String(b.insight.student.Student_Name || ''));
      }
      if (schoolSortBy === 'name_az') {
        return String(a.insight.student.Student_Name || '').localeCompare(String(b.insight.student.Student_Name || ''));
      }
      // class_roll default
      if (a.classOrder !== b.classOrder) return a.classOrder - b.classOrder;
      const ra = Number(a.insight.student.Roll_Number || 9999);
      const rb = Number(b.insight.student.Roll_Number || 9999);
      if (ra !== rb) return ra - rb;
      return String(a.insight.student.Student_Name || '').localeCompare(String(b.insight.student.Student_Name || ''));
    });
  }, [schoolDirectoryRows, schoolClassFilter, schoolLevelFilter, searchQuery, schoolSortBy]);

  const handleExportSchoolLevelsCsv = () => {
    const levelLabelShort = (lvl: FlnSupportLevel) => {
      if (lvl === 'group_3') return 'समूह 3 (स्तर 1)';
      if (lvl === 'group_2') return 'समूह 2 (स्तर 2)';
      if (lvl === 'group_1') return 'समूह 1 (स्तर 3)';
      if (lvl === 'group_1_plus') return 'समूह 1+ (स्तर 4)';
      return 'जाँच बाकी';
    };
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'क्रम',
      'Student_ID',
      'विद्यार्थी नाम',
      'कक्षा',
      'रोल नंबर',
      'पिता का नाम',
      'मोबाइल',
      'वर्तमान समूह/स्तर',
      'औसत स्कोर (4 में से)',
      'पढ़ना',
      'लिखना',
      'गणित',
      'बोलना',
      'हाजिरी %',
      'होमवर्क %',
      '15-दिन उपाय',
    ];
    const rows = filteredSortedSchoolRows.map((r, idx) => [
      idx + 1,
      r.insight.studentId,
      r.insight.student.Student_Name,
      r.displayClass,
      r.insight.student.Roll_Number || '',
      r.insight.student.Father_Name || '',
      r.insight.student.Parent_Mobile || '',
      levelLabelShort(r.level),
      r.avgScore ?? '',
      FLN_LEVEL_META[r.record?.skills?.reading || 'not_assessed'].shortHi,
      FLN_LEVEL_META[r.record?.skills?.writing || 'not_assessed'].shortHi,
      FLN_LEVEL_META[r.record?.skills?.maths || 'not_assessed'].shortHi,
      FLN_LEVEL_META[r.record?.skills?.speaking || 'not_assessed'].shortHi,
      r.insight.attendancePct ?? '',
      r.insight.homeworkPct ?? '',
      r.record?.actionPlan || '',
    ]);
    const csv = '\uFEFF' + [headers, ...rows].map((row) => row.map(esc).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FLN_School_Level_List_${schoolCycleId}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const comparisonRows = useMemo(
    () =>
      computeCyclePairComparison({
        insights: classInsights,
        assessments: snapshot.assessments,
        sessionId: selectedSession,
        cycleAId: compareCycleA,
        cycleBId: compareCycleB,
      }),
    [classInsights, snapshot.assessments, selectedSession, compareCycleA, compareCycleB]
  );

  const skillMovementStats = useMemo(
    () => computeSkillMovementSummary(comparisonRows),
    [comparisonRows]
  );

  const classGroupSummaryRows = useMemo(
    () => computeClassGroupComparison(schoolInsights),
    [schoolInsights]
  );

  const topClassMicroGaps = useMemo(
    () => computeTopClassMicroGaps(comparisonRows),
    [comparisonRows]
  );

  const practiceAdherence = useMemo(
    () =>
      computeClassPracticeAdherence({
        practiceLogs: snapshot.practiceLogs,
        sessionId: selectedSession,
        className: selectedClass,
        todayYmd: todayIstYmd,
      }),
    [snapshot.practiceLogs, selectedSession, selectedClass, todayIstYmd]
  );

  const topImproversRows = useMemo(
    () =>
      comparisonRows
        .filter(
          (r) =>
            (r.delta !== null && r.delta > 0) ||
            r.levelB === 'group_1_plus' ||
            (r.recordB?.stretchGoals && r.recordB.stretchGoals.length > 0)
        )
        .sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0))
        .slice(0, 8),
    [comparisonRows]
  );

  const handlePrintComparisonReport = () => {
    document.body.classList.add('printing-fln-report');
    const cleanup = () => {
      document.body.classList.remove('printing-fln-report');
    };
    const onAfterPrint = () => {
      cleanup();
      window.removeEventListener('afterprint', onAfterPrint);
    };
    window.addEventListener('afterprint', onAfterPrint);
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1500);
    }, 100);
  };

  const stagnantAlertRows = useMemo(
    () =>
      comparisonRows.filter(
        (r) =>
          r.insight.isStagnant ||
          r.statusTag === 'stagnant' ||
          r.statusTag === 'dropped' ||
          (r.levelB === 'group_3' &&
            ((r.insight.attendancePct !== null && r.insight.attendancePct < 75) ||
              (r.insight.homeworkPct !== null && r.insight.homeworkPct < 60)))
      ),
    [comparisonRows]
  );

  const filteredComparisonRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return comparisonRows.filter((row) => {
      if (q) {
        const hay = `${row.insight.student.Student_Name} ${row.insight.student.Father_Name || ''} ${row.insight.studentId} ${row.insight.student.Roll_Number || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (compareStatusFilter !== 'all') {
        if (compareStatusFilter === 'stagnant') {
          return row.statusTag === 'stagnant' || row.statusTag === 'dropped';
        }
        if (row.statusTag !== compareStatusFilter) return false;
      }
      return true;
    });
  }, [comparisonRows, searchQuery, compareStatusFilter]);

  const comparisonKpis = useMemo(() => {
    const total = comparisonRows.length;
    const assessedA = comparisonRows.filter((r) => r.levelA !== 'not_assessed').length;
    const assessedB = comparisonRows.filter((r) => r.levelB !== 'not_assessed').length;
    const improved = comparisonRows.filter((r) => r.delta !== null && r.delta > 0).length;
    const stagnantOrDropped = stagnantAlertRows.length;
    const group1PlusReady = comparisonRows.filter(
      (r) => r.levelB === 'group_1' || r.levelB === 'group_1_plus'
    ).length;
    return { total, assessedA, assessedB, improved, stagnantOrDropped, group1PlusReady };
  }, [comparisonRows, stagnantAlertRows]);

  const handleSaveInlineActionPlan = async (row: (typeof comparisonRows)[number]) => {
    const cleanPlan = editingPlanText.trim();
    const targetRec = row.recordB || row.insight.latestRecord || row.recordA;
    const targetCycleId =
      targetRec?.cycleId ||
      (compareCycleB !== '__latest__'
        ? compareCycleB
        : cycleOptions[1]?.id || cycleOptions[0]?.id || 'cycle_1');
    const targetCycleLabel =
      cycleOptions.find((c) => c.id === targetCycleId)?.labelHi || targetCycleId;

    if (targetCycleId === 'baseline' && targetRec && !(isManager && unlockBaseline)) {
      setStatusNotice({
        type: 'err',
        text: 'Baseline लॉक है—अगले 15-दिन चक्र (Cycle 1+) चुनकर Action Plan सेव करें।',
      });
      return;
    }

    setSavingInlinePlan(true);
    const nowIst = getLocalTimestamp();
    const todayYmd = getLocalDateYMD();

    try {
      const updatedRec: FlnAssessmentRecord = {
        id: targetRec?.id || `FLN-${selectedSession}-${targetCycleId}-${row.insight.studentId}`,
        studentId: row.insight.studentId,
        studentName: row.insight.student.Student_Name,
        className: row.insight.student.Class,
        classGroup: row.insight.classGroup,
        sessionId: selectedSession,
        cycleId: targetCycleId,
        cycleLabel: targetRec?.cycleLabel || targetCycleLabel,
        isBaseline: targetCycleId === 'baseline',
        subject: targetRec?.subject || 'All Foundational',
        skills: targetRec?.skills || {
          reading: 'not_assessed',
          writing: 'not_assessed',
          maths: 'not_assessed',
          speaking: 'not_assessed',
        },
        microGaps: targetRec?.microGaps || [],
        stretchGoals: targetRec?.stretchGoals || [],
        actionPlan: cleanPlan,
        teacherNote: targetRec?.teacherNote || '',
        assessedBy: currentUser.name || 'Teacher',
        assessedById: currentUser.id || '',
        assessedByRole: teacherScope.roleSummaryHi,
        assessedDate: todayYmd,
        updatedAt: nowIst,
      };

      const res = await saveFlnAssessmentsBatchDualSync({
        records: [updatedRec],
        allowBaselineOverwrite: isManager && unlockBaseline,
      });
      setSnapshot(res.snapshot);
      setEditingPlanStudentId(null);
      setEditingPlanText('');
      realtimeSync.broadcastUpdate('fln_progress', 'action_plan');
      setStatusNotice({
        type: 'ok',
        text: `${row.insight.student.Student_Name} का 15-दिन उपाय (Action Plan) सहेजा गया।`,
      });
    } catch {
      setStatusNotice({
        type: 'err',
        text: 'Action Plan सहेजने में नेटवर्क समस्या आई।',
      });
    } finally {
      setSavingInlinePlan(false);
    }
  };

  // Phase 4: Practice Log, Weekly 5-Rule Behavior Grid, and Manager Spot Check helpers
  const classPracticeLogs = useMemo(() => {
    const normCls = normalizeClassToken(selectedClass);
    return snapshot.practiceLogs
      .filter(
        (l) =>
          (!l.sessionId || l.sessionId === selectedSession) &&
          normalizeClassToken(l.className) === normCls
      )
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }, [snapshot.practiceLogs, selectedSession, selectedClass]);

  // Sync practice form with saved entry when date/class/session changes
  useEffect(() => {
    const normCls = normalizeClassToken(selectedClass);
    const existing = snapshot.practiceLogs.find(
      (l) =>
        (!l.sessionId || l.sessionId === selectedSession) &&
        l.date === practiceDate &&
        normalizeClassToken(l.className) === normCls
    );
    if (existing) {
      setPracticeReading(Boolean(existing.readingDone));
      setPracticeWriting(Boolean(existing.writingDone));
      setPracticeMaths(Boolean(existing.mathsDone));
      setPracticeSpeaking(Boolean(existing.speakingDone));
      setPracticeNote(existing.note || '');
    } else {
      setPracticeReading(true);
      setPracticeWriting(true);
      setPracticeMaths(true);
      setPracticeSpeaking(false);
      setPracticeNote('');
    }
  }, [practiceDate, selectedClass, selectedSession, snapshot.practiceLogs]);

  const handleSavePracticeLog = async () => {
    if (!selectedClass) return;
    setSavingPractice(true);
    setStatusNotice(null);
    const nowIst = getLocalTimestamp();
    const subj =
      teacherScope.assignedSubjects.length > 0 && !teacherScope.isClassTeacher
        ? teacherScope.assignedSubjects.join(', ')
        : 'All Foundational';
    const rec: FlnPracticeLogRecord = {
      id: `PRAC-${selectedSession}-${practiceDate}-${selectedClass}-${subj}`,
      sessionId: selectedSession,
      date: practiceDate,
      className: selectedClass,
      subject: subj,
      readingDone: practiceReading,
      writingDone: practiceWriting,
      mathsDone: practiceMaths,
      speakingDone: practiceSpeaking,
      note: practiceNote.trim(),
      loggedBy: currentUser.name || 'Teacher',
      loggedById: currentUser.id || '',
      updatedAt: nowIst,
    };

    try {
      const res = await saveFlnPracticeLogDualSync(rec);
      setSnapshot(res.snapshot);
      realtimeSync.broadcastUpdate('fln_progress', 'practice_log');
      setStatusNotice({
        type: 'ok',
        text: `${getDisplayClassName(selectedClass)} का ${practiceDate} का 20–30 मिनट अभ्यास सहेजा गया।`,
      });
    } catch {
      setStatusNotice({
        type: 'err',
        text: 'दैनिक अभ्यास सहेजते समय नेटवर्क समस्या आई।',
      });
    } finally {
      setSavingPractice(false);
    }
  };

  // Clear local weekly drafts when switching week, class, or session
  useEffect(() => {
    setWeeklyBehaviorDrafts({});
  }, [activeWeekInfo.weekKey, selectedClass, selectedSession]);

  const savedWeeklyBehaviorMap = useMemo(() => {
    const map = new Map<string, FlnWeeklyBehaviorRecord>();
    snapshot.weeklyBehaviors
      .filter(
        (w) =>
          (!w.sessionId || w.sessionId === selectedSession) &&
          w.weekKey === activeWeekInfo.weekKey
      )
      .forEach((w) => {
        const sid = String(w.studentId || '').trim();
        if (sid) map.set(sid, w);
      });
    return map;
  }, [snapshot.weeklyBehaviors, selectedSession, activeWeekInfo.weekKey]);

  const getWeeklyBehaviorState = (studentId: string): WeeklyBehaviorDraft => {
    if (weeklyBehaviorDrafts[studentId]) return weeklyBehaviorDrafts[studentId];
    const saved = savedWeeklyBehaviorMap.get(studentId);
    if (saved) {
      return {
        rulePunctual: saved.rulePunctual || 'good',
        ruleCleanliness: saved.ruleCleanliness || 'good',
        ruleRespect: saved.ruleRespect || 'good',
        ruleResponsibility: saved.ruleResponsibility || 'good',
        ruleSafety: saved.ruleSafety || 'good',
        note: saved.note || '',
      };
    }
    return {
      rulePunctual: 'good',
      ruleCleanliness: 'good',
      ruleRespect: 'good',
      ruleResponsibility: 'good',
      ruleSafety: 'good',
      note: '',
    };
  };

  const cycleRuleRating = (studentId: string, ruleKey: (typeof FLN_FIVE_BEHAVIOR_RULES)[number]['key']) => {
    const order: FlnRuleRating[] = ['good', 'improved', 'needs_attention'];
    setWeeklyBehaviorDrafts((prev) => {
      const base = prev[studentId] || getWeeklyBehaviorState(studentId);
      const nextRating = order[(order.indexOf(base[ruleKey]) + 1) % order.length];
      return {
        ...prev,
        [studentId]: {
          ...base,
          [ruleKey]: nextRating,
        },
      };
    });
  };

  const handleMarkAllGoodForWeek = () => {
    const next: Record<string, WeeklyBehaviorDraft> = { ...weeklyBehaviorDrafts };
    classStudents.forEach((st) => {
      const sid = String(st.Student_ID || '').trim();
      if (!sid) return;
      const existing = getWeeklyBehaviorState(sid);
      next[sid] = {
        rulePunctual: 'good',
        ruleCleanliness: 'good',
        ruleRespect: 'good',
        ruleResponsibility: 'good',
        ruleSafety: 'good',
        note: existing.note,
      };
    });
    setWeeklyBehaviorDrafts(next);
  };

  const handleSaveWeeklyBehaviorBatch = async () => {
    if (classStudents.length === 0) return;
    setSavingWeeklyBehavior(true);
    setStatusNotice(null);
    const nowIst = getLocalTimestamp();

    try {
      const recordsToSave: FlnWeeklyBehaviorRecord[] = classStudents
        .map((st) => {
          const sid = String(st.Student_ID || '').trim();
          if (!sid) return null;
          const draft = getWeeklyBehaviorState(sid);
          return {
            id: `WBEH-${selectedSession}-${activeWeekInfo.weekKey}-${sid}`,
            sessionId: selectedSession,
            weekKey: activeWeekInfo.weekKey,
            weekLabel: activeWeekInfo.weekLabel,
            studentId: sid,
            studentName: st.Student_Name,
            className: st.Class,
            rulePunctual: draft.rulePunctual,
            ruleCleanliness: draft.ruleCleanliness,
            ruleRespect: draft.ruleRespect,
            ruleResponsibility: draft.ruleResponsibility,
            ruleSafety: draft.ruleSafety,
            note: draft.note.trim(),
            loggedBy: currentUser.name || 'Teacher',
            loggedById: currentUser.id || '',
            updatedAt: nowIst,
          } as FlnWeeklyBehaviorRecord;
        })
        .filter((x): x is FlnWeeklyBehaviorRecord => x !== null);

      const res = await saveFlnWeeklyBehaviorBatchDualSync(recordsToSave);
      setSnapshot(res.snapshot);
      setWeeklyBehaviorDrafts({});
      realtimeSync.broadcastUpdate('fln_progress', 'weekly_behavior');
      setStatusNotice({
        type: 'ok',
        text: `${activeWeekInfo.weekLabel} के 5 व्यवहार नियम (${recordsToSave.length} विद्यार्थी) सहेजे गए।`,
      });
    } catch {
      setStatusNotice({
        type: 'err',
        text: 'साप्ताहिक व्यवहार सहेजने में नेटवर्क समस्या आई।',
      });
    } finally {
      setSavingWeeklyBehavior(false);
    }
  };

  const sessionSpotChecks = useMemo(
    () =>
      snapshot.spotChecks
        .filter((s) => !s.sessionId || s.sessionId === selectedSession)
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))),
    [snapshot.spotChecks, selectedSession]
  );

  const latestSpotCheckForClass = useMemo(() => {
    const normCls = normalizeClassToken(selectedClass);
    return sessionSpotChecks.find((s) => normalizeClassToken(s.className) === normCls) || null;
  }, [sessionSpotChecks, selectedClass]);

  const handleSaveSpotCheck = async () => {
    if (!isManager || !selectedClass) return;
    setSavingSpotCheck(true);
    setStatusNotice(null);
    const nowIst = getLocalTimestamp();
    const clampedMinutes = Math.min(180, Math.max(5, Math.round(Number(spotDurationMinutes) || 60)));
    const rec: FlnSpotCheckRecord = {
      id: `SPOT-${selectedSession}-${spotDate}-${Date.now().toString(36)}`,
      sessionId: selectedSession,
      date: spotDate,
      className: selectedClass,
      teacherName: spotTeacherName.trim() || 'Class Teacher',
      durationMinutes: clampedMinutes,
      observedReadingWritingMaths: spotObservedRwm,
      booklessSpotCheckSummary: spotBooklessSummary.trim(),
      weakSkillNoted: spotWeakSkill.trim(),
      nextStepNote: spotNextStep.trim(),
      checkedBy: currentUser.name || 'Principal / Manager',
      checkedById: currentUser.id || '',
      updatedAt: nowIst,
    };

    try {
      const res = await saveFlnSpotCheckDualSync(rec);
      setSnapshot(res.snapshot);
      setSpotBooklessSummary('');
      setSpotWeakSkill('');
      setSpotNextStep('');
      realtimeSync.broadcastUpdate('fln_progress', 'spot_check');
      setStatusNotice({
        type: 'ok',
        text: `${getDisplayClassName(selectedClass)} का ${clampedMinutes}-मिनट Spot Check रिकॉर्ड सहेजा गया।`,
      });
    } catch {
      setStatusNotice({
        type: 'err',
        text: 'Spot Check सहेजने में समस्या आई।',
      });
    } finally {
      setSavingSpotCheck(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              विद्यार्थी कौशल प्रगति (FLN व 90-Day ट्रैकर)
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              <span>{activeRubricMeta.labelHi}</span>
              <span aria-hidden="true"> · </span>
              <span>भूमिका: {teacherScope.roleSummaryHi}</span>
              <span aria-hidden="true"> · </span>
              <span>स्थायी Student ID आधारित रिकॉर्ड</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
            {(activeSubTab === 'comparison' || activeSubTab === 'school_levels') && (
              <button
                type="button"
                onClick={handlePrintComparisonReport}
                className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <i className="fa-solid fa-print mr-1.5" aria-hidden="true"></i>
                प्रिंट रिपोर्ट (A4)
              </button>
            )}

            {activeSubTab === 'school_levels' && (
              <button
                type="button"
                onClick={handleExportSchoolLevelsCsv}
                className="px-3.5 py-2 border border-emerald-600 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold rounded-lg cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <i className="fa-solid fa-file-excel mr-1.5" aria-hidden="true"></i>
                Excel / CSV डाउनलोड
              </button>
            )}

            {activeSubTab === 'assess' && (
              <button
                type="button"
                onClick={() => setShowRubricGuide((v) => !v)}
                className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <i className="fa-solid fa-book-open mr-1.5" aria-hidden="true"></i>
                {showRubricGuide ? 'जाँच पैमाना छिपाएं' : 'जाँच पैमाना देखें'}
              </button>
            )}

            <button
              type="button"
              onClick={() => loadSnapshot(true)}
              disabled={isLoading}
              className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <i className={`fa-solid fa-rotate mr-1.5 ${isLoading ? 'fa-spin' : ''}`} aria-hidden="true"></i>
              Sheet से सिंक करें
            </button>

            {activeSubTab === 'assess' && (
              <button
                type="button"
                onClick={handleBatchSave}
                disabled={dirtyStudentIds.length === 0 || isSaving}
                className={`px-4 py-2 text-xs font-bold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  dirtyStudentIds.length > 0
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                }`}
              >
                <i className={`fa-solid ${isSaving ? 'fa-circle-notch fa-spin' : 'fa-floppy-disk'} mr-1.5`} aria-hidden="true"></i>
                {dirtyStudentIds.length > 0
                  ? `${dirtyStudentIds.length} बदलाव सेव करें`
                  : 'सभी बदलाव सेव हैं'}
              </button>
            )}
          </div>
        </div>

        {/* Sub-Navigation Tabs inside FLN Tracker */}
        <div className="mt-4 pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveSubTab('assess')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-2 border ${
                activeSubTab === 'assess'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-clipboard-check" aria-hidden="true"></i>
              <span>1. जांच व ग्रुप भरें</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('school_levels')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-2 border ${
                activeSubTab === 'school_levels'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-layer-group" aria-hidden="true"></i>
              <span>2. पूरे स्कूल की ग्रुप सूची</span>
              {schoolLevelSummaryCounts.group_3 > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                    activeSubTab === 'school_levels'
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  समूह 3: {schoolLevelSummaryCounts.group_3}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('comparison')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-2 border ${
                activeSubTab === 'comparison'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-chart-line" aria-hidden="true"></i>
              <span>3. सुधार तुलना (15-दिन)</span>
              {stagnantAlertRows.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                    activeSubTab === 'comparison'
                      ? 'bg-rose-500 text-white'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {stagnantAlertRows.length} ध्यान
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('routine')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-2 border ${
                activeSubTab === 'routine'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-calendar-week" aria-hidden="true"></i>
              <span>4. नियम व अभ्यास</span>
            </button>
            {isManager && (
              <button
                type="button"
                onClick={() => setActiveSubTab('spot_check')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-2 border ${
                  activeSubTab === 'spot_check'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <i className="fa-solid fa-user-shield" aria-hidden="true"></i>
                <span>5. निरीक्षण (Spot Check)</span>
              </button>
            )}
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {activeSubTab === 'school_levels'
              ? `पूरे स्कूल में कुल विद्यार्थी: ${scopedSchoolStudents.length}`
              : `कक्षा में कुल विद्यार्थी: ${classStudents.length}`}
          </span>
        </div>

        {/* Selectors Row */}
        {activeSubTab === 'school_levels' ? (
          <div className="mt-3 pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 no-print">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">चक्र (Cycle)</label>
              <select
                value={schoolCycleId}
                onChange={(e) => setSchoolCycleId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-medium"
              >
                <option value="__latest__">नवीनतम आकलन (Latest)</option>
                {cycleOptions.map((cyc) => (
                  <option key={cyc.id} value={cyc.id}>
                    {cyc.labelHi}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">कक्षा फ़िल्टर (Class)</label>
              <select
                value={schoolClassFilter}
                onChange={(e) => setSchoolClassFilter(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-medium"
              >
                <option value="ALL">सभी कक्षाएँ (पूरा स्कूल · {scopedSchoolStudents.length})</option>
                {classOptions.map((cls) => (
                  <option key={cls} value={cls}>
                    {getDisplayClassName(cls)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">कौशल आधार (Skill Level)</label>
              <select
                value={schoolSkillScope}
                onChange={(e) => setSchoolSkillScope(e.target.value as 'overall' | FlnSkillKey)}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-medium"
              >
                <option value="overall">समग्र स्तर (सभी 4 कौशल)</option>
                <option value="reading">पढ़ना (Reading)</option>
                <option value="writing">लिखना (Writing)</option>
                <option value="maths">गणित (Maths)</option>
                <option value="speaking">बोलना (Speaking)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">खोजें (नाम / ID / मोबाइल)</label>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="नाम, ID, कक्षा या नंबर..."
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900"
              />
            </div>
          </div>
        ) : (
        <div className="mt-3 pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">

          {activeSubTab === 'assess' ? (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">आकलन चक्र (Cycle)</label>
              <select
                value={selectedCycleId}
                onChange={(e) => setSelectedCycleId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-medium"
              >
                {cycleOptions.map((cyc) => (
                  <option key={cyc.id} value={cyc.id}>
                    {cyc.labelHi}
                  </option>
                ))}
              </select>
            </div>
          ) : activeSubTab === 'comparison' ? (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">तुलना चक्र (पहले बनाम अब)</label>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={compareCycleA}
                  onChange={(e) => setCompareCycleA(e.target.value)}
                  className="w-full px-2 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-medium"
                  title="प्रारंभिक तुलना चक्र"
                >
                  {cycleOptions.map((cyc) => (
                    <option key={cyc.id} value={cyc.id}>
                      {cyc.shortLabel}
                    </option>
                  ))}
                </select>
                <select
                  value={compareCycleB}
                  onChange={(e) => setCompareCycleB(e.target.value)}
                  className="w-full px-2 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-medium"
                  title="नया तुलना चक्र"
                >
                  <option value="__latest__">नवीनतम चक्र</option>
                  {cycleOptions.map((cyc) => (
                    <option key={cyc.id} value={cyc.id}>
                      {cyc.shortLabel}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : activeSubTab === 'routine' ? (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">सप्ताह (5-नियम समीक्षा)</label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setWeekOffset((w) => w - 1)}
                  className="px-2.5 py-2 text-xs bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
                  title="पिछला सप्ताह"
                >
                  ‹
                </button>
                <div className="flex-1 px-2 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-semibold text-center truncate tabular-nums">
                  {activeWeekInfo.weekLabel}
                </div>
                <button
                  type="button"
                  onClick={() => setWeekOffset((w) => Math.min(0, w + 1))}
                  className="px-2.5 py-2 text-xs bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
                  title="अगला सप्ताह"
                >
                  ›
                </button>
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">निरीक्षण समय (मिनट)</label>
              <div className="px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-semibold tabular-nums">
                {spotDurationMinutes} मिनट ({Math.max(1, Math.round(spotDurationMinutes / 4))}×4 कदम)
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">कक्षा (Class)</label>
            <select
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-medium"
            >
              {classOptions.length === 0 ? (
                <option value="">कोई कक्षा नहीं</option>
              ) : (
                classOptions.map((cls) => (
                  <option key={cls} value={cls}>
                    {getDisplayClassName(cls)}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">सेक्शन / खोज</label>
            <div className="flex gap-2">
              {availableSections.length > 0 && (
                <select
                  value={selectedSection}
                  onChange={(e) => setSelectedSection(e.target.value)}
                  className="px-2.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-medium shrink-0"
                >
                  <option value="ALL">सभी</option>
                  {availableSections.map((sec) => (
                    <option key={sec} value={sec}>
                      Sec {sec}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="नाम या ID खोजें..."
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900"
              />
            </div>
          </div>
        </div>
        )}

        {/* Status / Baseline Lock Notice */}
        {statusNotice && (
          <div
            className={`mt-3 px-3.5 py-2.5 rounded-lg border text-xs font-semibold flex items-center justify-between gap-2 ${
              statusNotice.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span>{statusNotice.text}</span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer px-1"
            >
              ✕
            </button>
          </div>
        )}

        {activeSubTab === 'assess' && activeCycleMeta?.isBaseline && hasSavedBaselineInClass && (
          <div className="mt-3 px-3.5 py-2.5 rounded-lg border border-amber-200 bg-amber-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-amber-900">
            <div className="font-medium">
              <i className="fa-solid fa-lock mr-1.5" aria-hidden="true"></i>
              <strong>Baseline रिकॉर्ड सुरक्षित (लॉक) हैं:</strong> पहले से सेव किए गए शुरुआती स्तर नहीं बदलेंगे ताकि 15-दिन और फरवरी की असली तुलना पक्की रहे। (जिन बच्चों की जाँच बाकी है, उन्हें अभी जोड़ा जा सकता है।)
            </div>
            {isManager && (
              <button
                type="button"
                onClick={() => setUnlockBaseline((v) => !v)}
                className="px-3 py-1.5 rounded-lg border border-amber-400 bg-white hover:bg-amber-100 text-amber-900 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                {unlockBaseline ? 'लॉक वापस लगाएं' : 'Manager: Baseline संपादित करें'}
              </button>
            )}
          </div>
        )}
      </div>

      {activeSubTab === 'school_levels' && (
        <div id="printable-fln-comparison-sheet" className="space-y-4">
          {/* Print Header */}
          <div className="hidden print:block border-b-2 border-slate-900 pb-3 mb-3">
            <div className="text-lg font-bold text-slate-900">
              {getSchoolConfig().schoolDisplayName} — पूरे स्कूल की FLN स्तर/समूह रिपोर्ट
            </div>
            <div className="text-xs text-slate-600 mt-1">
              सत्र: {selectedSession} · कक्षा: {schoolClassFilter === 'ALL' ? 'पूरा स्कूल' : getDisplayClassName(schoolClassFilter)} · कुल दिख रहे छात्र: {filteredSortedSchoolRows.length}
            </div>
          </div>

          {/* Interactive School-Wide Group / Level Cards */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  पूरे स्कूल के स्तर-वार समूह ({schoolClassFilter === 'ALL' ? 'सभी कक्षाएँ' : getDisplayClassName(schoolClassFilter)})
                </h3>
                <p className="text-xs text-slate-500">
                  किसी भी समूह कार्ड पर क्लिक करके नीचे उन सभी बच्चों की सूची देखें व शॉर्ट करें (समूह 3 = स्तर 1 से समूह 1+ = स्तर 4)
                </p>
              </div>
              <span className="text-xs font-semibold text-slate-600 tabular-nums">
                जाँच पूर्ण: {schoolLevelSummaryCounts.assessed} / {schoolLevelSummaryCounts.total}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <button
                type="button"
                onClick={() => setSchoolLevelFilter('all')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer tabular-nums ${
                  schoolLevelFilter === 'all'
                    ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                    : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="text-[11px] opacity-80 font-semibold">सभी विद्यार्थी</div>
                <div className="text-xl font-black mt-0.5">{schoolLevelSummaryCounts.total}</div>
                <div className="text-[10px] opacity-75 mt-0.5">100% सूची</div>
              </button>

              {(
                [
                  { key: 'group_3', title: 'समूह 3 (स्तर 1)', sub: 'अतिरिक्त सहायता' },
                  { key: 'group_2', title: 'समूह 2 (स्तर 2)', sub: 'संकेत के साथ' },
                  { key: 'group_1', title: 'समूह 1 (स्तर 3)', sub: 'स्वतंत्र अभ्यास' },
                  { key: 'group_1_plus', title: 'समूह 1+ (स्तर 4)', sub: 'उत्कृष्ट विस्तार' },
                  { key: 'not_assessed', title: 'जाँच बाकी', sub: 'आकलन शेष' },
                ] as const
              ).map((item) => {
                const meta = FLN_LEVEL_META[item.key];
                const cnt = schoolLevelSummaryCounts[item.key];
                const pct =
                  schoolLevelSummaryCounts.total > 0
                    ? Math.round((cnt / schoolLevelSummaryCounts.total) * 100)
                    : 0;
                const isActive = schoolLevelFilter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setSchoolLevelFilter(isActive ? 'all' : item.key)}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer tabular-nums ${
                      isActive ? meta.activeBtnClass : meta.badgeClass
                    }`}
                  >
                    <div className="text-[11px] font-bold flex items-center justify-between gap-1">
                      <span>{item.title}</span>
                      <i className={`fa-solid ${meta.icon}`} aria-hidden="true"></i>
                    </div>
                    <div className="text-xl font-black mt-0.5">{cnt}</div>
                    <div className="text-[10px] opacity-80 mt-0.5">
                      {item.sub} · {pct}%
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Clickable Class x Group Matrix Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
              <h3 className="text-sm font-bold text-slate-900">
                कक्षा-वार समूह संख्या मैट्रिक्स (संख्या पर क्लिक करें — वही बच्चे नीचे खुलेंगे)
              </h3>
              <span className="text-xs text-slate-500">Play से Class 8 तक हर क्लास का स्तर</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3.5 py-2.5 font-bold">कक्षा</th>
                    <th className="px-3 py-2.5 font-bold text-right">कुल</th>
                    <th className="px-3 py-2.5 font-bold text-right text-rose-700">समूह 3 (स्तर 1)</th>
                    <th className="px-3 py-2.5 font-bold text-right text-amber-700">समूह 2 (स्तर 2)</th>
                    <th className="px-3 py-2.5 font-bold text-right text-emerald-700">समूह 1 (स्तर 3)</th>
                    <th className="px-3 py-2.5 font-bold text-right text-indigo-700">समूह 1+ (स्तर 4)</th>
                    <th className="px-3 py-2.5 font-bold text-right text-slate-500">जाँच बाकी</th>
                    <th className="px-3.5 py-2.5 font-bold text-right">जाँच %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {schoolClassMatrix.map((row) => {
                    const isSelectedRow =
                      schoolClassFilter !== 'ALL' &&
                      normalizeClassToken(schoolClassFilter) === row.normClass;
                    const assessedPct = row.total > 0 ? Math.round((row.assessed / row.total) * 100) : 0;
                    const pickCell = (lvl: 'all' | FlnSupportLevel) => {
                      setSchoolClassFilter(row.rawClass || row.normClass);
                      setSchoolLevelFilter(lvl);
                    };
                    return (
                      <tr
                        key={row.normClass || row.displayName}
                        className={isSelectedRow ? 'bg-slate-100/90' : 'hover:bg-slate-50/70'}
                      >
                        <td className="px-3.5 py-2.5 font-bold text-slate-900 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => pickCell('all')}
                            className="hover:underline text-left cursor-pointer"
                          >
                            {row.displayName}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold">{row.total}</td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={row.group_3 === 0}
                            onClick={() => pickCell('group_3')}
                            className={`px-2 py-0.5 rounded font-bold ${
                              row.group_3 > 0
                                ? 'bg-rose-50 text-rose-800 hover:bg-rose-100 cursor-pointer border border-rose-200'
                                : 'text-slate-300'
                            }`}
                          >
                            {row.group_3}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={row.group_2 === 0}
                            onClick={() => pickCell('group_2')}
                            className={`px-2 py-0.5 rounded font-bold ${
                              row.group_2 > 0
                                ? 'bg-amber-50 text-amber-800 hover:bg-amber-100 cursor-pointer border border-amber-200'
                                : 'text-slate-300'
                            }`}
                          >
                            {row.group_2}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={row.group_1 === 0}
                            onClick={() => pickCell('group_1')}
                            className={`px-2 py-0.5 rounded font-bold ${
                              row.group_1 > 0
                                ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer border border-emerald-200'
                                : 'text-slate-300'
                            }`}
                          >
                            {row.group_1}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={row.group_1_plus === 0}
                            onClick={() => pickCell('group_1_plus')}
                            className={`px-2 py-0.5 rounded font-bold ${
                              row.group_1_plus > 0
                                ? 'bg-indigo-50 text-indigo-800 hover:bg-indigo-100 cursor-pointer border border-indigo-200'
                                : 'text-slate-300'
                            }`}
                          >
                            {row.group_1_plus}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-right text-slate-600">
                          {row.not_assessed > 0 ? (
                            <button
                              type="button"
                              onClick={() => pickCell('not_assessed')}
                              className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
                            >
                              {row.not_assessed}
                            </button>
                          ) : (
                            '0'
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-semibold text-slate-700">
                          {assessedPct}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Sortable School-Wide Student Directory Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  विद्यार्थी स्तर सूची ({filteredSortedSchoolRows.length} विद्यार्थी)
                </h3>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  सक्रिय फ़िल्टर:{' '}
                  <strong>{schoolClassFilter === 'ALL' ? 'पूरा स्कूल' : getDisplayClassName(schoolClassFilter)}</strong>
                  {' · '}
                  <strong>
                    {schoolLevelFilter === 'all' ? 'सभी स्तर' : FLN_LEVEL_META[schoolLevelFilter].labelHi}
                  </strong>
                  {(schoolClassFilter !== 'ALL' || schoolLevelFilter !== 'all' || searchQuery) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSchoolClassFilter('ALL');
                        setSchoolLevelFilter('all');
                        setSearchQuery('');
                      }}
                      className="ml-2 text-indigo-700 hover:underline font-semibold cursor-pointer no-print"
                    >
                      फ़िल्टर साफ़ करें
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 no-print">
                <label className="text-xs font-semibold text-slate-600 whitespace-nowrap">क्रम (Sort):</label>
                <select
                  value={schoolSortBy}
                  onChange={(e) => setSchoolSortBy(e.target.value as any)}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-semibold"
                >
                  <option value="weakest_first">सबसे कमज़ोर पहले (समूह 3 → 1+)</option>
                  <option value="strongest_first">सबसे तेज़ पहले (समूह 1+ → 3)</option>
                  <option value="class_roll">कक्षा व रोल नंबर अनुसार</option>
                  <option value="low_attendance">कम हाज़िरी पहले</option>
                  <option value="name_az">नाम (A–Z)</option>
                </select>
                <button
                  type="button"
                  onClick={handlePrintComparisonReport}
                  className="px-3 py-1.5 rounded-lg bg-[#0c2340] hover:bg-blue-950 text-amber-300 text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <i className="fa-solid fa-print"></i>
                  <span>प्रिंट PDF</span>
                </button>
              </div>
            </div>

            {filteredSortedSchoolRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                इस फ़िल्टर में कोई विद्यार्थी नहीं मिला।
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2.5 font-bold">#</th>
                      <th className="px-3.5 py-2.5 font-bold">विद्यार्थी · पिता / मोबाइल</th>
                      <th className="px-3 py-2.5 font-bold">कक्षा</th>
                      <th className="px-3.5 py-2.5 font-bold">स्तर / समूह</th>
                      <th className="px-3.5 py-2.5 font-bold">4 कौशल (प · लि · ग · बो)</th>
                      <th className="px-3 py-2.5 font-bold">हाज़िरी · HW</th>
                      <th className="px-3.5 py-2.5 font-bold">कमी / 15-दिन उपाय</th>
                      <th className="px-3 py-2.5 font-bold text-right no-print">कार्रवाई</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 align-top">
                    {filteredSortedSchoolRows.map((row, idx) => {
                      const st = row.insight.student;
                      const sid = row.insight.studentId;
                      const meta = FLN_LEVEL_META[row.level];
                      const plan = row.record?.actionPlan || row.insight.latestRecord?.actionPlan || '';
                      return (
                        <tr key={sid || idx} className="hover:bg-slate-50/70">
                          <td className="px-3 py-3 text-slate-400 tabular-nums">{idx + 1}</td>
                          <td className="px-3.5 py-3">
                            <div className="font-bold text-slate-900">{st.Student_Name}</div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              ID: {sid}
                              {st.Roll_Number ? ` · Roll ${st.Roll_Number}` : ''}
                              {st.Father_Name ? ` · पिता: ${st.Father_Name}` : ''}
                            </div>
                            {st.Parent_Mobile && (
                              <div className="text-[11px] text-slate-500 tabular-nums">
                                📞 {st.Parent_Mobile}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 font-semibold text-slate-800 whitespace-nowrap">
                            {row.displayClass}
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-bold ${meta.badgeClass}`}
                            >
                              <i className={`fa-solid ${meta.icon}`} aria-hidden="true"></i>
                              <span>{meta.shortHi}</span>
                            </span>
                            {row.avgScore !== null && (
                              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                                औसत: <strong>{row.avgScore}</strong> / 4
                              </div>
                            )}
                          </td>
                          <td className="px-3.5 py-3">
                            <div className="flex flex-wrap gap-1 tabular-nums">
                              {FLN_SKILL_ORDER.map((sk) => {
                                const skLvl = row.record?.skills?.[sk] || 'not_assessed';
                                const skMeta = FLN_LEVEL_META[skLvl];
                                const prefix =
                                  sk === 'reading'
                                    ? 'प'
                                    : sk === 'writing'
                                    ? 'लि'
                                    : sk === 'maths'
                                    ? 'ग'
                                    : 'बो';
                                return (
                                  <span
                                    key={sk}
                                    className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${skMeta.badgeClass}`}
                                    title={FLN_LEVEL_META[skLvl].labelHi}
                                  >
                                    {prefix}: {formatSkillLevelShortCode(skLvl)}
                                  </span>
                                );
                              })}
                            </div>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap tabular-nums text-[11px]">
                            <div>
                              हाज़िरी:{' '}
                              <span
                                className={`font-bold ${
                                  row.insight.attendancePct !== null && row.insight.attendancePct < 75
                                    ? 'text-rose-700'
                                    : 'text-slate-800'
                                }`}
                              >
                                {row.insight.attendancePct !== null ? `${row.insight.attendancePct}%` : '—'}
                              </span>
                            </div>
                            <div className="text-slate-500">
                              HW:{' '}
                              <span className="font-semibold text-slate-700">
                                {row.insight.homeworkPct !== null ? `${row.insight.homeworkPct}%` : '—'}
                              </span>
                            </div>
                          </td>
                          <td className="px-3.5 py-3 max-w-xs text-[11px]">
                            {plan ? (
                              <div className="text-emerald-800 font-medium">{plan}</div>
                            ) : row.insight.rootCauseHints.length > 0 ? (
                              <div className="text-rose-700">{row.insight.rootCauseHints.join(' · ')}</div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right whitespace-nowrap no-print">
                            <button
                              type="button"
                              onClick={() => {
                                const matchingCls =
                                  classOptions.find((c) => normalizeClassToken(c) === row.normClass) || row.rawClass;
                                if (matchingCls) setSelectedClass(matchingCls);
                                setLevelFilter('all');
                                setSearchQuery('');
                                setExpandedStudentId(sid);
                                setActiveSubTab('assess');
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
                            >
                              आकलन खोलें
                            </button>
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
      )}

      {activeSubTab === 'assess' && (
        <>

      {/* KPI Strip (Tabular Numerals + Filter Buttons) */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setLevelFilter('all')}
            className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
              levelFilter === 'all'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            सभी छात्र: {kpiSummary.total}
          </button>

          {LEVEL_KEYS.map((lvlKey) => {
            const meta = FLN_LEVEL_META[lvlKey];
            const isActive = levelFilter === lvlKey;
            return (
              <button
                key={lvlKey}
                type="button"
                onClick={() => setLevelFilter(isActive ? 'all' : lvlKey)}
                className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums flex items-center gap-1.5 ${
                  isActive ? meta.activeBtnClass : meta.badgeClass
                }`}
              >
                <i className={`fa-solid ${meta.icon}`} aria-hidden="true"></i>
                <span>
                  {meta.shortHi}: {kpiSummary[lvlKey]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Class-Wise 4-Skill Rubric Guide */}
      {showRubricGuide && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-sm font-bold text-slate-900">
              {activeRubricMeta.labelHi} — शिक्षक जाँच पैमाना (2–3 मिनट प्रति बच्चा)
            </h3>
            <span className="text-xs text-slate-500 whitespace-nowrap">
              {teacherScope.isClassTeacher
                ? 'Class Teacher: सभी 4 कौशल'
                : `Subject Teacher अनुमति: ${teacherScope.allowedSkills.map((k) => activeRubricMeta.rubrics[k].labelHi).join(', ')}`}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {FLN_SKILL_ORDER.map((sk) => {
              const r = activeRubricMeta.rubrics[sk];
              const isAllowed = teacherScope.allowedSkills.includes(sk);
              return (
                <div
                  key={sk}
                  className={`p-3 rounded-lg border ${
                    isAllowed ? 'border-slate-200 bg-slate-50/70' : 'border-slate-100 bg-slate-50/40 opacity-60'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-900 mb-1">{r.labelHi}</div>
                  <div className="text-xs text-slate-700 leading-relaxed">{r.benchmarkHi}</div>
                  <div className="text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-200">
                    जाँच तरीका: {r.checkPromptHi}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Students Assessment List */}
      {filteredStudents.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <p className="text-sm font-semibold text-slate-700">
            चुनी हुई कक्षा या फ़िल्टर में कोई विद्यार्थी नहीं मिला।
          </p>
          <p className="text-xs text-slate-500 mt-1">
            कृपया ऊपर से कक्षा बदलें या खोज बॉक्स साफ़ करें।
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredStudents.map((student) => {
            const sid = String(student.Student_ID || '').trim();
            const state = getStudentEffectiveState(sid);
            const savedRecord = savedForActiveCycle.get(sid);
            const baselineRec = baselineMap.get(sid);
            const isLocked = isRowLocked(sid);
            const isDirty = Boolean(draftsByStudent[sid]);
            const isExpanded = expandedStudentId === sid;

            const pseudoRec: FlnAssessmentRecord = {
              id: '',
              studentId: sid,
              studentName: student.Student_Name,
              className: student.Class,
              classGroup: activeClassGroup,
              sessionId: selectedSession,
              cycleId: selectedCycleId,
              cycleLabel: '',
              isBaseline: false,
              subject: 'All Foundational',
              skills: state.skills,
              microGaps: state.microGaps,
              stretchGoals: state.stretchGoals,
              actionPlan: state.actionPlan,
              teacherNote: state.teacherNote,
              assessedBy: '',
              assessedByRole: '',
              assessedDate: '',
              updatedAt: '',
            };
            const domLevel = getAssessmentDominantLevel(pseudoRec);
            const domMeta = FLN_LEVEL_META[domLevel];
            const baselineDom = baselineRec ? getAssessmentDominantLevel(baselineRec) : null;
            const showStretchArea =
              domLevel === 'group_1' ||
              domLevel === 'group_1_plus' ||
              FLN_SKILL_ORDER.some(
                (k) => state.skills[k] === 'group_1' || state.skills[k] === 'group_1_plus'
              );

            return (
              <div
                key={sid}
                className={`bg-white border rounded-xl p-4 transition-colors ${
                  isDirty ? 'border-emerald-400 bg-emerald-50/10' : 'border-slate-200'
                }`}
              >
                {/* Row Header */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm sm:text-base font-bold text-slate-900">
                        {student.Student_Name}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">
                        ID: {sid}
                        {student.Roll_Number ? ` · Roll ${student.Roll_Number}` : ''}
                        {student.Father_Name ? ` · पिता: ${student.Father_Name}` : ''}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
                      <span className={`font-semibold ${domLevel === 'group_3' ? 'text-rose-700' : domLevel === 'group_2' ? 'text-amber-700' : domLevel === 'group_1' || domLevel === 'group_1_plus' ? 'text-emerald-700' : 'text-slate-600'}`}>
                        <i className={`fa-solid ${domMeta.icon} mr-1`} aria-hidden="true"></i>
                        {domMeta.labelHi}
                      </span>
                      {!activeCycleMeta?.isBaseline && baselineDom && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Baseline: {FLN_LEVEL_META[baselineDom].shortHi}</span>
                        </>
                      )}
                      {savedRecord?.assessedBy && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>जाँचकर्ता: {savedRecord.assessedBy} ({savedRecord.assessedDate})</span>
                        </>
                      )}
                      {isLocked && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 font-semibold">
                            <i className="fa-solid fa-lock mr-1" aria-hidden="true"></i>
                            Baseline लॉक
                          </span>
                        </>
                      )}
                      {isDirty && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700 font-semibold">असहेजा बदलाव (Unsaved)</span>
                        </>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedStudentId(isExpanded ? null : sid)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
                  >
                    <i className={`fa-solid ${isExpanded ? 'fa-chevron-up' : 'fa-sliders'} mr-1.5`} aria-hidden="true"></i>
                    कमी टैग व Action Plan
                    {(state.microGaps.length > 0 || state.stretchGoals.length > 0 || state.actionPlan) && (
                      <span className="ml-1 tabular-nums">
                        ({state.microGaps.length + state.stretchGoals.length})
                      </span>
                    )}
                  </button>
                </div>

                {/* 4 Skill Assessment Matrix */}
                <div className="mt-3 space-y-2.5">
                  {FLN_SKILL_ORDER.map((skillKey) => {
                    const rubric = activeRubricMeta.rubrics[skillKey];
                    const currentLvl = state.skills[skillKey];
                    const canEditSkill = !isLocked && teacherScope.allowedSkills.includes(skillKey);

                    return (
                      <div
                        key={skillKey}
                        className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 py-1.5 border-b border-slate-100 last:border-b-0"
                      >
                        <div className="min-w-0 lg:w-64">
                          <div className="text-xs font-bold text-slate-800">{rubric.labelHi}</div>
                          <div className="text-[11px] text-slate-500 truncate" title={rubric.benchmarkHi}>
                            {rubric.benchmarkHi}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {LEVEL_KEYS.map((lvlKey) => {
                            const lvlMeta = FLN_LEVEL_META[lvlKey];
                            const isSelected = currentLvl === lvlKey;
                            return (
                              <button
                                key={lvlKey}
                                type="button"
                                disabled={!canEditSkill}
                                onClick={() => handleSetSkillLevel(sid, skillKey, lvlKey)}
                                title={lvlMeta.descHi}
                                className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                                  isSelected ? lvlMeta.activeBtnClass : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                } ${!canEditSkill ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                              >
                                <i className={`fa-solid ${lvlMeta.icon} text-[11px]`} aria-hidden="true"></i>
                                <span>{lvlMeta.shortHi}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Expandable Micro-Gaps, Group 1+ Stretch & 15-Day Action Plan */}
                {isExpanded && (
                  <div className="mt-4 pt-4 border-t border-slate-200 space-y-4">
                    <div>
                      <div className="text-xs font-bold text-slate-800 mb-2">
                        सटीक कमी चुनें (ताकि शिक्षक व प्रिंसिपल को असली कारण दिखे):
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {FLN_MICRO_GAPS.map((gap) => {
                          const checked = state.microGaps.includes(gap.id);
                          return (
                            <button
                              key={gap.id}
                              type="button"
                              disabled={isLocked}
                              onClick={() => toggleMicroGap(sid, gap.id)}
                              className={`text-left px-3 py-2 rounded-lg border text-xs font-medium transition-colors flex items-center gap-2 ${
                                checked
                                  ? 'bg-rose-50 border-rose-300 text-rose-900 font-semibold'
                                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                              } ${isLocked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                            >
                              <i
                                className={`fa-solid ${checked ? 'fa-square-check text-rose-600' : 'fa-square text-slate-300'}`}
                                aria-hidden="true"
                              ></i>
                              <span>{gap.labelHi}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {showStretchArea && (
                      <div>
                        <div className="text-xs font-bold text-indigo-900 mb-2">
                          समूह 1 / 1+ दक्षता विस्तार लक्ष्य (तेज़ बच्चों की अगली तरक्की के लिए):
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {FLN_STRETCH_GOALS.map((goal) => {
                            const checked = state.stretchGoals.includes(goal.id);
                            return (
                              <button
                                key={goal.id}
                                type="button"
                                disabled={isLocked}
                                onClick={() => toggleStretchGoal(sid, goal.id)}
                                className={`text-left px-3 py-2 rounded-lg border text-xs font-medium transition-colors flex items-center gap-2 ${
                                  checked
                                    ? 'bg-indigo-50 border-indigo-300 text-indigo-900 font-semibold'
                                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                                } ${isLocked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                              >
                                <i
                                  className={`fa-solid ${checked ? 'fa-award text-indigo-600' : 'fa-circle text-slate-300'}`}
                                  aria-hidden="true"
                                ></i>
                                <span>{goal.labelHi}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          अगले 15 दिन का उपाय (Action Plan)
                        </label>
                        <input
                          type="text"
                          disabled={isLocked}
                          value={state.actionPlan}
                          onChange={(e) =>
                            updateStudentDraft(sid, (prev) => ({
                              ...prev,
                              actionPlan: e.target.value,
                            }))
                          }
                          placeholder="जैसे: रोज़ 10 मिनट मात्रा अभ्यास + बिना हासिल जोड़"
                          className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 disabled:opacity-60"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          शिक्षक टिप्पणी (Teacher Note)
                        </label>
                        <input
                          type="text"
                          disabled={isLocked}
                          value={state.teacherNote}
                          onChange={(e) =>
                            updateStudentDraft(sid, (prev) => ({
                              ...prev,
                              teacherNote: e.target.value,
                            }))
                          }
                          placeholder="बच्चे की प्रगति या सहायता से जुड़ी संक्षिप्त टिप्पणी"
                          className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 disabled:opacity-60"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* PHASE 3 + 5: 15-DAY PROGRESS COMPARISON, PRINT SHEET, TOP GAPS & PRACTICE CORRELATION */}
      {activeSubTab === 'comparison' && (
        <div id="printable-fln-comparison-sheet" className="space-y-4">
          {/* Print-Only Official School Header */}
          <div className="hidden print:block border-b-2 border-slate-800 pb-3 mb-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-lg font-black text-slate-900">{getSchoolConfig().schoolName}</div>
                <div className="text-xs font-bold text-slate-700">
                  विद्यार्थी बुनियादी कौशल प्रगति व 15-दिवसीय तुलना रिपोर्ट ({selectedSession})
                </div>
              </div>
              <div className="text-right text-xs text-slate-700 tabular-nums">
                <div>कक्षा: {getDisplayClassName(selectedClass)} {selectedSection !== 'ALL' ? `(${selectedSection})` : ''}</div>
                <div>
                  तुलना: {cycleOptions.find((c) => c.id === compareCycleA)?.shortLabel || compareCycleA} बनाम{' '}
                  {compareCycleB === '__latest__'
                    ? 'नवीनतम चक्र'
                    : cycleOptions.find((c) => c.id === compareCycleB)?.shortLabel || compareCycleB}
                </div>
                <div>प्रिंट दिनांक: {todayIstYmd}</div>
              </div>
            </div>
          </div>

          {/* Comparison KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-xs text-slate-500 font-medium">कुल विद्यार्थी</div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{comparisonKpis.total}</div>
              <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                Baseline: {comparisonKpis.assessedA} · नया चक्र: {comparisonKpis.assessedB}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-xs text-slate-500 font-medium">कौशल में सुधार (↑)</div>
              <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">{comparisonKpis.improved}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">पिछले चक्र से ऊपर बढ़े</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-xs text-slate-500 font-medium">ध्यान जरूरी (Stagnant)</div>
              <div className="text-2xl font-bold text-rose-700 mt-1 tabular-nums">
                {comparisonKpis.stagnantOrDropped}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">2 चक्र स्थिर या कम हाजिरी</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-xs text-slate-500 font-medium">समूह 1 / 1+ तैयार</div>
              <div className="text-2xl font-bold text-indigo-700 mt-1 tabular-nums">
                {comparisonKpis.group1PlusReady}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">स्वतंत्र या आगे के लक्ष्य</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5 col-span-2 lg:col-span-1 no-print">
              <div className="text-xs text-slate-500 font-medium">फ़िल्टर स्थिति</div>
              <select
                value={compareStatusFilter}
                onChange={(e) => setCompareStatusFilter(e.target.value as any)}
                className="w-full mt-1.5 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-semibold"
              >
                <option value="all">सभी दिखाएं ({comparisonRows.length})</option>
                <option value="improved">सुधार हुआ ↑</option>
                <option value="stagnant">अटके / ध्यान जरूरी !</option>
                <option value="mastered">समूह 1 / 1+ पूर्ण</option>
                <option value="incomplete">अधूरा आकलन</option>
              </select>
            </div>
          </div>

          {/* Class Intelligence Strip: Practice Adherence + Top Common Class Weaknesses */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between gap-2 mb-2">
                <h3 className="text-sm font-bold text-slate-900">
                  दैनिक अभ्यास बनाम सुधार ({getDisplayClassName(selectedClass)})
                </h3>
                <span className="text-xs font-bold text-emerald-700 tabular-nums">
                  पिछले 15 दिन: {practiceAdherence.last15DaysLogged} दिन अभ्यास
                </span>
              </div>
              <p className="text-xs text-slate-500 mb-3">
                नियमित 20–30 मिनट अभ्यास से ही अगले चक्र में बच्चों का स्तर ऊपर जाता है
              </p>
              <div className="grid grid-cols-4 gap-2 text-center tabular-nums">
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">पठन</div>
                  <div className="text-sm font-bold text-slate-900">{practiceAdherence.readingDays} दिन</div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">लेखन</div>
                  <div className="text-sm font-bold text-slate-900">{practiceAdherence.writingDays} दिन</div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">गणित</div>
                  <div className="text-sm font-bold text-slate-900">{practiceAdherence.mathsDays} दिन</div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">बोलना</div>
                  <div className="text-sm font-bold text-slate-900">{practiceAdherence.speakingDays} दिन</div>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between gap-2 mb-2">
                <h3 className="text-sm font-bold text-slate-900">
                  कक्षा की सबसे आम कमियाँ (Top Focus Areas)
                </h3>
                <span className="text-xs text-slate-500">कल के अभ्यास की प्राथमिकता</span>
              </div>
              {topClassMicroGaps.length === 0 ? (
                <p className="text-xs text-slate-500 mt-3">
                  आकलन में बच्चों के कमी टैग चुनने के बाद यहाँ कक्षा की प्रमुख कमियाँ स्वतः दिखेंगी।
                </p>
              ) : (
                <div className="space-y-2 mt-2">
                  {topClassMicroGaps.map((gap, idx) => (
                    <div key={gap.id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-800 font-medium truncate">
                        {idx + 1}. {gap.labelHi}
                      </span>
                      <span className="font-bold text-rose-700 tabular-nums whitespace-nowrap shrink-0">
                        {gap.count} बच्चे ({gap.pctOfAssessed}%)
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 4-Skill Progress Breakdown */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mb-3">
              <h3 className="text-sm font-bold text-slate-900">
                4 कौशलों में 15-दिन का बदलाव ({getDisplayClassName(selectedClass)})
              </h3>
              <span className="text-xs text-slate-500">
                समूह 1 व 1+ में पहुँचे बच्चों का प्रतिशत (पहले बनाम अब)
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {skillMovementStats.map((st) => {
                const rubric = activeRubricMeta.rubrics[st.skill];
                const pctDiff = st.proficientPctB - st.proficientPctA;
                return (
                  <div key={st.skill} className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">{rubric.labelHi}</span>
                      <span
                        className={`text-xs font-bold tabular-nums ${
                          pctDiff > 0
                            ? 'text-emerald-700'
                            : pctDiff < 0
                            ? 'text-rose-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {pctDiff > 0 ? `+${pctDiff}% ↑` : pctDiff < 0 ? `${pctDiff}% ↓` : '0% →'}
                      </span>
                    </div>
                    <div className="mt-2 flex items-baseline justify-between text-xs text-slate-600 tabular-nums">
                      <span>पहले: {st.proficientPctA}%</span>
                      <span className="font-bold text-slate-900">अब: {st.proficientPctB}%</span>
                    </div>
                    <div className="mt-2 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 rounded-full transition-all"
                        style={{ width: `${Math.min(100, Math.max(0, st.proficientPctB))}%` }}
                      />
                    </div>
                    <div className="mt-2 text-[11px] text-slate-600 flex items-center justify-between tabular-nums">
                      <span>सुधार: {st.improvedCount} बच्चे</span>
                      <span>समूह 3 से निकले: {st.exitedGroup3Count}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Stagnant / Low-Attendance Root Cause Alert Panel */}
          {stagnantAlertRows.length > 0 && (
            <div className="bg-white border border-rose-200 rounded-xl p-4 sm:p-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mb-3">
                <h3 className="text-sm font-bold text-rose-900 flex items-center gap-2">
                  <i className="fa-solid fa-triangle-exclamation text-rose-600" aria-hidden="true"></i>
                  <span>तुरंत ध्यान देने योग्य विद्यार्थी ({stagnantAlertRows.length}) — कारण व 15-दिन उपाय</span>
                </h3>
                <span className="text-xs text-slate-500">
                  2 चक्र से स्थिर स्तर, या कम हाजिरी (&lt;75%) / अधूरा होमवर्क (&lt;60%)
                </span>
              </div>

              <div className="space-y-2.5">
                {stagnantAlertRows.map((row) => {
                  const sid = row.insight.studentId;
                  const isEditingThis = editingPlanStudentId === sid;
                  const activePlan =
                    row.recordB?.actionPlan || row.insight.latestRecord?.actionPlan || row.recordA?.actionPlan || '';

                  return (
                    <div
                      key={sid}
                      className="p-3 rounded-lg border border-slate-200 bg-rose-50/40 space-y-2"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900">
                              {row.insight.student.Student_Name}
                            </span>
                            <span className="text-xs text-slate-500 tabular-nums">
                              ID: {sid} · स्तर: {FLN_LEVEL_META[row.levelB].shortHi}
                            </span>
                            {row.insight.attendancePct !== null && (
                              <span
                                className={`text-xs font-semibold tabular-nums ${
                                  row.insight.attendancePct < 75 ? 'text-rose-700' : 'text-slate-600'
                                }`}
                              >
                                · हाजिरी {row.insight.attendancePct}%
                              </span>
                            )}
                            {row.insight.homeworkPct !== null && (
                              <span
                                className={`text-xs font-semibold tabular-nums ${
                                  row.insight.homeworkPct < 60 ? 'text-amber-700' : 'text-slate-600'
                                }`}
                              >
                                · होमवर्क {row.insight.homeworkPct}%
                              </span>
                            )}
                          </div>

                          <div className="text-xs text-slate-700 mt-1">
                            <span className="font-semibold text-rose-800">संभावित कारण: </span>
                            {row.insight.rootCauseHints.length > 0
                              ? row.insight.rootCauseHints.join(' · ')
                              : 'पिछले चक्र से स्तर में बदलाव नहीं — 1-से-1 अभ्यास और जाँच आवश्यक'}
                          </div>

                          {activePlan && !isEditingThis && (
                            <div className="text-xs text-emerald-800 mt-1">
                              <span className="font-semibold">तय 15-दिन उपाय: </span>
                              {activePlan}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPlanStudentId(isEditingThis ? null : sid);
                              setEditingPlanText(activePlan);
                            }}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            <i className="fa-solid fa-pen mr-1" aria-hidden="true"></i>
                            {activePlan ? 'उपाय बदलें' : '15-दिन उपाय लिखें'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveSubTab('assess');
                              setExpandedStudentId(sid);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            जाँच खोलें
                          </button>
                        </div>
                      </div>

                      {isEditingThis && (
                        <div className="pt-2 border-t border-rose-200 flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={editingPlanText}
                            onChange={(e) => setEditingPlanText(e.target.value)}
                            placeholder="अगले 15 दिनों का ठोस अभ्यास (जैसे: रोज़ 10 मिनट मात्रा कार्ड + 2 अंक जोड़)"
                            className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                          />
                          <button
                            type="button"
                            disabled={savingInlinePlan}
                            onClick={() => handleSaveInlineActionPlan(row)}
                            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap disabled:opacity-50"
                          >
                            {savingInlinePlan ? 'सेव हो रहा है...' : 'उपाय सेव करें'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Student-by-Student Baseline vs Cycle Comparison Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
              <h3 className="text-sm font-bold text-slate-900">
                विद्यार्थी-वार 15-दिन तुलना ({getDisplayClassName(selectedClass)})
              </h3>
              <span className="text-xs text-slate-500 tabular-nums">
                दिख रहे: {filteredComparisonRows.length} / {comparisonRows.length}
              </span>
            </div>

            {filteredComparisonRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                इस फ़िल्टर में कोई विद्यार्थी रिकॉर्ड नहीं मिला।
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3.5 py-2.5 font-bold">विद्यार्थी</th>
                      <th className="px-3.5 py-2.5 font-bold">पहला चक्र (Baseline)</th>
                      <th className="px-3.5 py-2.5 font-bold">नया चक्र (अंतिम)</th>
                      <th className="px-3.5 py-2.5 font-bold">बदलाव (कौशल-वार छलांग)</th>
                      <th className="px-3.5 py-2.5 font-bold">हाजिरी · होमवर्क</th>
                      <th className="px-3.5 py-2.5 font-bold">15-दिन उपाय व टिप्पणी</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredComparisonRows.map((row) => {
                      const st = row.insight.student;
                      const sid = row.insight.studentId;
                      const metaA = FLN_LEVEL_META[row.levelA];
                      const metaB = FLN_LEVEL_META[row.levelB];
                      const activePlan =
                        row.recordB?.actionPlan || row.insight.latestRecord?.actionPlan || row.recordA?.actionPlan || '';

                      return (
                        <tr key={sid} className="hover:bg-slate-50/70 align-top">
                          <td className="px-3.5 py-3 whitespace-nowrap">
                            <div className="font-bold text-slate-900">{st.Student_Name}</div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              ID: {sid}
                              {st.Roll_Number ? ` · Roll ${st.Roll_Number}` : ''}
                            </div>
                          </td>

                          <td className="px-3.5 py-3">
                            <div className="font-semibold text-slate-800 whitespace-nowrap">
                              {metaA.shortHi}
                              {row.avgA !== null && (
                                <span className="text-slate-500 font-normal ml-1 tabular-nums">
                                  ({row.avgA})
                                </span>
                              )}
                            </div>
                            {row.recordA && (
                              <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap gap-1.5 tabular-nums">
                                {FLN_SKILL_ORDER.map((sk) => (
                                  <span key={sk}>
                                    {sk === 'reading' ? 'प' : sk === 'writing' ? 'लि' : sk === 'maths' ? 'ग' : 'बो'}:
                                    {formatSkillLevelShortCode(row.recordA?.skills?.[sk] || 'not_assessed')}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>

                          <td className="px-3.5 py-3">
                            <div
                              className={`font-semibold whitespace-nowrap ${
                                row.levelB === 'group_3'
                                  ? 'text-rose-700'
                                  : row.levelB === 'group_2'
                                  ? 'text-amber-700'
                                  : row.levelB === 'group_1' || row.levelB === 'group_1_plus'
                                  ? 'text-emerald-700'
                                  : 'text-slate-500'
                              }`}
                            >
                              {metaB.shortHi}
                              {row.avgB !== null && (
                                <span className="text-slate-500 font-normal ml-1 tabular-nums">
                                  ({row.avgB})
                                </span>
                              )}
                            </div>
                            {row.recordB && (
                              <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap gap-1.5 tabular-nums">
                                {FLN_SKILL_ORDER.map((sk) => (
                                  <span key={sk}>
                                    {sk === 'reading' ? 'प' : sk === 'writing' ? 'लि' : sk === 'maths' ? 'ग' : 'बो'}:
                                    {formatSkillLevelShortCode(row.recordB?.skills?.[sk] || 'not_assessed')}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>

                          <td className="px-3.5 py-3">
                            {row.delta !== null ? (
                              <span
                                className={`font-bold tabular-nums whitespace-nowrap ${
                                  row.delta > 0
                                    ? 'text-emerald-700'
                                    : row.delta < 0
                                    ? 'text-rose-700'
                                    : 'text-slate-600'
                                }`}
                              >
                                {row.delta > 0
                                  ? `+${row.delta} ↑ सुधार`
                                  : row.delta < 0
                                  ? `${row.delta} ↓ गिरावट`
                                  : '0.0 → स्थिर'}
                              </span>
                            ) : (
                              <span className="text-slate-400">2 चक्र प्रतीक्षित</span>
                            )}
                            {row.recordA && row.recordB && row.recordA.id !== row.recordB.id && (
                              <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
                                {FLN_SKILL_ORDER.map((sk) => {
                                  const lA = row.recordA?.skills?.[sk] || 'not_assessed';
                                  const lB = row.recordB?.skills?.[sk] || 'not_assessed';
                                  const sA = FLN_LEVEL_META[lA].score;
                                  const sB = FLN_LEVEL_META[lB].score;
                                  if (sA === 0 || sB === 0) return null;
                                  const diff = sB - sA;
                                  const labelPrefix =
                                    sk === 'reading' ? 'प' : sk === 'writing' ? 'लि' : sk === 'maths' ? 'ग' : 'बो';
                                  return (
                                    <span
                                      key={sk}
                                      className={
                                        diff > 0
                                          ? 'text-emerald-700 font-semibold'
                                          : diff < 0
                                          ? 'text-rose-700 font-semibold'
                                          : lB === 'group_3'
                                          ? 'text-rose-600'
                                          : 'text-slate-500'
                                      }
                                    >
                                      {labelPrefix}:{formatSkillLevelShortCode(lA)}→{formatSkillLevelShortCode(lB)}
                                      {diff > 0 ? '↑' : diff < 0 ? '↓' : ''}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                            {row.resolvedGapsBetweenAB.length > 0 && (
                              <div className="text-[11px] text-emerald-700 mt-1">
                                ✓ {row.resolvedGapsBetweenAB.length} कमी दूर हुई
                              </div>
                            )}
                            {row.activeGapsAtB.length > 0 && (
                              <div className="text-[11px] text-rose-700 mt-0.5">
                                बाकी कमी: {row.activeGapsAtB.length}
                              </div>
                            )}
                          </td>

                          <td className="px-3.5 py-3 whitespace-nowrap tabular-nums">
                            <div>
                              हाजिरी:{' '}
                              <span
                                className={`font-semibold ${
                                  row.insight.attendancePct !== null && row.insight.attendancePct < 75
                                    ? 'text-rose-700'
                                    : 'text-slate-800'
                                }`}
                              >
                                {row.insight.attendancePct !== null ? `${row.insight.attendancePct}%` : '—'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              होमवर्क:{' '}
                              <span
                                className={`font-semibold ${
                                  row.insight.homeworkPct !== null && row.insight.homeworkPct < 60
                                    ? 'text-amber-700'
                                    : 'text-slate-700'
                                }`}
                              >
                                {row.insight.homeworkPct !== null ? `${row.insight.homeworkPct}%` : '—'}
                              </span>
                            </div>
                          </td>

                          <td className="px-3.5 py-3 max-w-xs">
                            {activePlan ? (
                              <div className="text-slate-800">{activePlan}</div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveSubTab('assess');
                                  setExpandedStudentId(sid);
                                }}
                                className="text-indigo-700 hover:underline font-semibold cursor-pointer no-print"
                              >
                                + उपाय / कमी जोड़ें
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Top Improvers & Group 1+ Stretch Achievers */}
          {topImproversRows.length > 0 && (
            <div className="bg-white border border-emerald-200 rounded-xl p-4 sm:p-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mb-3">
                <h3 className="text-sm font-bold text-emerald-900">
                  तेज़ सुधार करने वाले व समूह 1+ विद्यार्थी (प्रोत्साहन सूची)
                </h3>
                <span className="text-xs text-slate-500">
                  जिन बच्चों ने स्तर सुधारा या अगले स्तर के लक्ष्य पूरे किए
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {topImproversRows.map((row) => (
                  <div key={row.insight.studentId} className="p-3 rounded-lg border border-slate-200 bg-emerald-50/40">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {row.insight.student.Student_Name}
                      </span>
                      {row.delta !== null && row.delta > 0 && (
                        <span className="text-xs font-bold text-emerald-700 tabular-nums shrink-0">
                          +{row.delta} ↑
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-600 mt-1">
                      {FLN_LEVEL_META[row.levelA].shortHi} → <strong>{FLN_LEVEL_META[row.levelB].shortHi}</strong>
                    </div>
                    {row.resolvedGapsBetweenAB.length > 0 && (
                      <div className="text-[11px] text-emerald-800 mt-0.5 tabular-nums">
                        ✓ {row.resolvedGapsBetweenAB.length} पुरानी कमी सुधरी
                      </div>
                    )}
                    {row.recordB?.stretchGoals && row.recordB.stretchGoals.length > 0 && (
                      <div className="text-[11px] text-indigo-800 mt-0.5 tabular-nums">
                        ★ {row.recordB.stretchGoals.length} विस्तार लक्ष्य सक्रिय
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Class-Group Summary Comparison Table (Pre-Primary / 1-2 / 3-5 / 6-8) */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                कक्षा-समूह अनुसार संपूर्ण प्रगति (Pre-Primary, 1–2, 3–5, 6–8)
              </h3>
              <span className="text-xs text-slate-500">
                {isManager ? 'पूरा स्कूल' : 'आपकी कक्षाएँ'}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3.5 py-2.5 font-bold">कक्षा-समूह</th>
                    <th className="px-3.5 py-2.5 font-bold text-right">कुल छात्र</th>
                    <th className="px-3.5 py-2.5 font-bold text-right">Baseline पूर्ण</th>
                    <th className="px-3.5 py-2.5 font-bold text-right">नवीनतम जाँच</th>
                    <th className="px-3.5 py-2.5 font-bold text-right">सुधार (↑)</th>
                    <th className="px-3.5 py-2.5 font-bold text-right">अटके (Stagnant)</th>
                    <th className="px-3.5 py-2.5 font-bold text-right">समूह 1 / 1+</th>
                    <th className="px-3.5 py-2.5 font-bold text-right">औसत हाजिरी</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {classGroupSummaryRows.map((cg) => (
                    <tr key={cg.classGroup} className="hover:bg-slate-50/70">
                      <td className="px-3.5 py-2.5 font-bold text-slate-900">{cg.labelHi}</td>
                      <td className="px-3.5 py-2.5 text-right">{cg.totalStudents}</td>
                      <td className="px-3.5 py-2.5 text-right">{cg.baselineAssessed}</td>
                      <td className="px-3.5 py-2.5 text-right">{cg.latestAssessed}</td>
                      <td className="px-3.5 py-2.5 text-right font-bold text-emerald-700">
                        {cg.improvedCount}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-bold text-rose-700">
                        {cg.stagnantCount}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-bold text-indigo-700">
                        {cg.group1PlusReadyCount}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        {cg.avgAttendancePct !== null ? `${cg.avgAttendancePct}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Print-Only Signature Footer */}
          <div className="hidden print:grid grid-cols-2 gap-12 pt-10 mt-6 border-t border-slate-300 text-xs text-slate-700">
            <div>
              <div className="border-t border-slate-500 pt-1.5 font-semibold">
                कक्षा / विषय शिक्षक के हस्ताक्षर
              </div>
            </div>
            <div className="text-right">
              <div className="border-t border-slate-500 pt-1.5 font-semibold inline-block min-w-[200px] text-center">
                प्रिंसिपल / स्कूल प्रबंधक के हस्ताक्षर
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PHASE 4A: DAILY 30-MIN PRACTICE LOG & WEEKLY 5 BEHAVIOR RULES GRID */}
      {activeSubTab === 'routine' && (
        <div className="space-y-4">
          {/* Daily 20-30 Min Practice Log Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  रोज़ का 20–30 मिनट बुनियादी अभ्यास लॉग ({getDisplayClassName(selectedClass)})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  I Do (समझाएं) → We Do (साथ करें) → You Do (स्वयं कराएं) · केवल टिक लगाएं और सेव करें
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="date"
                  value={practiceDate}
                  onChange={(e) => setPracticeDate(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-semibold"
                />
                <button
                  type="button"
                  disabled={savingPractice || !selectedClass}
                  onClick={handleSavePracticeLog}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {savingPractice ? 'सेव हो रहा है...' : 'आज का अभ्यास सेव करें'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {[
                {
                  key: 'reading',
                  label: '10 मिनट पढ़ना',
                  desc: 'ध्वनि, शब्द, वाक्य या अनुच्छेद पठन',
                  checked: practiceReading,
                  toggle: () => setPracticeReading((v) => !v),
                },
                {
                  key: 'writing',
                  label: '10 मिनट लिखना',
                  desc: 'अक्षर, श्रुतलेख व स्वयं वाक्य लेखन',
                  checked: practiceWriting,
                  toggle: () => setPracticeWriting((v) => !v),
                },
                {
                  key: 'maths',
                  label: '10 मिनट गणित',
                  desc: 'गिनती, पहाड़े, हासिल-उधार व सवाल',
                  checked: practiceMaths,
                  toggle: () => setPracticeMaths((v) => !v),
                },
                {
                  key: 'speaking',
                  label: '5–10 मिनट बोलना',
                  desc: 'बातचीत, कहानी व झिझक दूर करना',
                  checked: practiceSpeaking,
                  toggle: () => setPracticeSpeaking((v) => !v),
                },
              ].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={item.toggle}
                  className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                    item.checked
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold">{item.label}</span>
                    <i
                      className={`fa-solid ${
                        item.checked ? 'fa-square-check text-emerald-600' : 'fa-square text-slate-300'
                      }`}
                      aria-hidden="true"
                    ></i>
                  </div>
                  <div className="text-[11px] text-slate-600 mt-1">{item.desc}</div>
                </button>
              ))}
            </div>

            <input
              type="text"
              value={practiceNote}
              onChange={(e) => setPracticeNote(e.target.value)}
              placeholder="आज किस कौशल पर विशेष अभ्यास कराया गया? (वैकल्पिक — जैसे: मात्रा मिलान और बिना किताब जोड़)"
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900"
            />

            {classPracticeLogs.length > 0 && (
              <div className="pt-3 border-t border-slate-200">
                <div className="text-xs font-bold text-slate-700 mb-2">
                  पिछले अभ्यास रिकॉर्ड ({getDisplayClassName(selectedClass)})
                </div>
                <div className="flex flex-wrap gap-2">
                  {classPracticeLogs.slice(0, 7).map((log) => (
                    <button
                      key={log.id}
                      type="button"
                      onClick={() => setPracticeDate(log.date)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] text-slate-700 cursor-pointer tabular-nums"
                    >
                      <span className="font-bold text-slate-900">{log.date}</span>
                      <span className="mx-1.5">·</span>
                      <span>
                        {[
                          log.readingDone ? 'पठन' : null,
                          log.writingDone ? 'लेखन' : null,
                          log.mathsDone ? 'गणित' : null,
                          log.speakingDone ? 'बोलना' : null,
                        ]
                          .filter(Boolean)
                          .join(', ') || 'रिकॉर्ड'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Weekly 5 Clear Behavior Rules Grid (1-Screen Bulk Check) */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  5 स्पष्ट व्यवहार नियम — साप्ताहिक वर्ग ग्रिड ({activeWeekInfo.weekLabel})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  रोज़ हर बच्चे पर 5 नियम भरने की ज़रूरत नहीं — हफ़्ते में 1 बार जाँचें (सिर्फ़ बदलने के लिए सेल पर टैप करें: अच्छा → सुधार → ध्यान)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleMarkAllGoodForWeek}
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <i className="fa-solid fa-check-double mr-1.5 text-emerald-600" aria-hidden="true"></i>
                  सभी में &quot;✓ अच्छा&quot; भरें
                </button>
                <button
                  type="button"
                  disabled={savingWeeklyBehavior || classStudents.length === 0}
                  onClick={handleSaveWeeklyBehaviorBatch}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {savingWeeklyBehavior ? 'सेव हो रहा है...' : 'पूरा सप्ताह सेव करें'}
                </button>
              </div>
            </div>

            {classStudents.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                चुनी हुई कक्षा में कोई विद्यार्थी नहीं है।
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3.5 py-2.5 font-bold">विद्यार्थी</th>
                      {FLN_FIVE_BEHAVIOR_RULES.map((rule) => (
                        <th key={rule.key} className="px-2.5 py-2.5 font-bold text-center whitespace-nowrap" title={rule.labelHi}>
                          {rule.shortHi}
                        </th>
                      ))}
                      <th className="px-3.5 py-2.5 font-bold">अपवाद / विशेष टिप्पणी (यदि हो)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {classStudents.map((st) => {
                      const sid = String(st.Student_ID || '').trim();
                      const bState = getWeeklyBehaviorState(sid);
                      return (
                        <tr key={sid} className="hover:bg-slate-50/70">
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <div className="font-bold text-slate-900">{st.Student_Name}</div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              ID: {sid}
                              {st.Roll_Number ? ` · Roll ${st.Roll_Number}` : ''}
                            </div>
                          </td>
                          {FLN_FIVE_BEHAVIOR_RULES.map((rule) => {
                            const rating = bState[rule.key];
                            const meta = FLN_RULE_RATING_META[rating];
                            return (
                              <td key={rule.key} className="px-2 py-2.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => cycleRuleRating(sid, rule.key)}
                                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${meta.btnClass}`}
                                  title={`${rule.labelHi}: बदलने के लिए क्लिक करें`}
                                >
                                  {meta.shortHi}
                                </button>
                              </td>
                            );
                          })}
                          <td className="px-3.5 py-2.5 min-w-[200px]">
                            <input
                              type="text"
                              value={bState.note}
                              onChange={(e) =>
                                setWeeklyBehaviorDrafts((prev) => ({
                                  ...prev,
                                  [sid]: {
                                    ...(prev[sid] || bState),
                                    note: e.target.value,
                                  },
                                }))
                              }
                              placeholder="जैसे: आज साफ कॉपी लाया / मदद की"
                              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
                            />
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
      )}

      {/* PHASE 4B: MANAGER / PRINCIPAL FLEXIBLE SPOT CHECK */}
      {activeSubTab === 'spot_check' && isManager && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  प्रबंधक / प्रिंसिपल निरीक्षण (बिना किताब Spot Check)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  आप अपनी सुविधा अनुसार निरीक्षण का समय कम या ज़्यादा (5 से 180 मिनट) रख सकते हैं
                </p>
              </div>
              {latestSpotCheckForClass && (
                <span className="text-xs text-slate-600 tabular-nums">
                  {getDisplayClassName(selectedClass)} अंतिम निरीक्षण: {latestSpotCheckForClass.date} (
                  {latestSpotCheckForClass.durationMinutes || 60} मिनट)
                </span>
              )}
            </div>

            {/* Flexible Duration Selector */}
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">
                  निरीक्षण अवधि चुनें (सुझाव: 60 मिनट, पर आप कम या ज़्यादा कर सकते हैं):
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[20, 30, 45, 60, 90].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setSpotDurationMinutes(mins)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer tabular-nums ${
                        spotDurationMinutes === mins
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {mins} मिनट
                    </button>
                  ))}
                  <div className="flex items-center gap-1 ml-1">
                    <input
                      type="number"
                      min={5}
                      max={180}
                      value={spotDurationMinutes}
                      onChange={(e) => setSpotDurationMinutes(Math.max(5, Math.min(180, Number(e.target.value) || 20)))}
                      className="w-16 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 font-bold text-center tabular-nums"
                      title="अपनी मर्जी के मिनट लिखें (5–180)"
                    />
                    <span className="text-xs text-slate-600">मिनट</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px] text-slate-600">
                <div className="p-2 rounded bg-white border border-slate-200">
                  <strong className="text-slate-800 tabular-nums">
                    {Math.max(2, Math.round(spotDurationMinutes * 0.25))} मि.:
                  </strong>{' '}
                  1–2 कक्षा देखें (पठन/लेखन हो रहा है या नहीं)
                </div>
                <div className="p-2 rounded bg-white border border-slate-200">
                  <strong className="text-slate-800 tabular-nums">
                    {Math.max(2, Math.round(spotDurationMinutes * 0.25))} मि.:
                  </strong>{' '}
                  शिक्षक से चर्चा व पीछे छूटे बच्चों की समीक्षा
                </div>
                <div className="p-2 rounded bg-white border border-slate-200">
                  <strong className="text-slate-800 tabular-nums">
                    {Math.max(2, Math.round(spotDurationMinutes * 0.25))} मि.:
                  </strong>{' '}
                  बिना किताब 3–4 बच्चों की छोटी मौखिक/लिखित जाँच
                </div>
                <div className="p-2 rounded bg-white border border-slate-200">
                  <strong className="text-slate-800 tabular-nums">
                    {Math.max(2, spotDurationMinutes - 3 * Math.max(2, Math.round(spotDurationMinutes * 0.25)))} मि.:
                  </strong>{' '}
                  नोट्स व अगले सप्ताह का कदम तय करना
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">तारीख</label>
                <input
                  type="date"
                  value={spotDate}
                  onChange={(e) => setSpotDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-semibold"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">कक्षा शिक्षक / विषय शिक्षक का नाम</label>
                <input
                  type="text"
                  value={spotTeacherName}
                  onChange={(e) => setSpotTeacherName(e.target.value)}
                  placeholder="जैसे: सुनीता मैम / अमित सर"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => setSpotObservedRwm((v) => !v)}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-semibold text-left flex items-center justify-between cursor-pointer ${
                    spotObservedRwm
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  <span>बच्चे स्वयं पढ़/लिख/हल कर रहे थे</span>
                  <i
                    className={`fa-solid ${
                      spotObservedRwm ? 'fa-square-check text-emerald-600' : 'fa-square text-slate-300'
                    }`}
                    aria-hidden="true"
                  ></i>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  बिना किताब Spot Check का नतीजा
                </label>
                <input
                  type="text"
                  value={spotBooklessSummary}
                  onChange={(e) => setSpotBooklessSummary(e.target.value)}
                  placeholder="जैसे: 5 में से 3 बच्चों ने बिना देखे अनुच्छेद पढ़ा"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  कौन-सी कमी दिखी?
                </label>
                <input
                  type="text"
                  value={spotWeakSkill}
                  onChange={(e) => setSpotWeakSkill(e.target.value)}
                  placeholder="जैसे: उधार वाले घटाव व 'इ/ई' की मात्रा में अटक"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  अगला कदम (शिक्षक के लिए सहायता/निर्देश)
                </label>
                <input
                  type="text"
                  value={spotNextStep}
                  onChange={(e) => setSpotNextStep(e.target.value)}
                  placeholder="जैसे: अगले 5 दिन समूह 3 के 4 बच्चों को बोर्ड की जगह कार्ड से कराएं"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingSpotCheck || !selectedClass}
                onClick={handleSaveSpotCheck}
                className="px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                {savingSpotCheck ? 'सेव हो रहा है...' : 'Spot Check निरीक्षण सेव करें'}
              </button>
            </div>
          </div>

          {/* Past Spot Checks History Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                पिछले निरीक्षण रिकॉर्ड (Spot Check इतिहास)
              </h3>
              <span className="text-xs text-slate-500 tabular-nums">कुल रिकॉर्ड: {sessionSpotChecks.length}</span>
            </div>
            {sessionSpotChecks.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                अभी तक कोई Spot Check रिकॉर्ड दर्ज नहीं किया गया है।
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3.5 py-2.5 font-bold">तारीख · समय</th>
                      <th className="px-3.5 py-2.5 font-bold">कक्षा · शिक्षक</th>
                      <th className="px-3.5 py-2.5 font-bold">बिना किताब जाँच</th>
                      <th className="px-3.5 py-2.5 font-bold">कमी दिखी</th>
                      <th className="px-3.5 py-2.5 font-bold">अगला कदम</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 align-top">
                    {sessionSpotChecks.map((sc) => (
                      <tr key={sc.id} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-3 whitespace-nowrap tabular-nums">
                          <div className="font-bold text-slate-900">{sc.date}</div>
                          <div className="text-[11px] text-slate-500">{sc.durationMinutes || 60} मिनट</div>
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-900">{getDisplayClassName(sc.className)}</div>
                          <div className="text-[11px] text-slate-500">{sc.teacherName || '—'}</div>
                        </td>
                        <td className="px-3.5 py-3 max-w-xs">
                          <span
                            className={`text-[11px] font-semibold ${
                              sc.observedReadingWritingMaths ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {sc.observedReadingWritingMaths ? '✓ सक्रिय अभ्यास देखा गया' : '! सुधार आवश्यक'}
                          </span>
                          {sc.booklessSpotCheckSummary && (
                            <div className="text-slate-700 mt-0.5">{sc.booklessSpotCheckSummary}</div>
                          )}
                        </td>
                        <td className="px-3.5 py-3 max-w-xs text-rose-800">{sc.weakSkillNoted || '—'}</td>
                        <td className="px-3.5 py-3 max-w-xs text-slate-800">{sc.nextStepNote || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
