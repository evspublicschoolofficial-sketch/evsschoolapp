import {
  AcademicsConfigSnapshot,
  ExamMarkRecord,
  ExamTermType,
  Student,
  WeeklyTestRecord,
} from '../types';
import {
  CURRENT_ACADEMIC_SESSION,
  DEFAULT_MAX_MARKS_BY_TERM,
  ENGLISH_SUBJECT_LABELS,
  REPORT_CARD_SUBJECTS,
  normalizeSubjectKey,
} from './reportCardHelper';

export type AssessmentStageKey = 'WT' | 'QT' | 'HY' | 'AN';

export interface AssessmentStageMeta {
  key: AssessmentStageKey;
  label: string;
  shortLabel: string;
  color: string;
}

export const ASSESSMENT_STAGES: AssessmentStageMeta[] = [
  { key: 'WT', label: 'Weekly Tests', shortLabel: 'WT', color: '#6366f1' },
  { key: 'QT', label: 'Quarterly (PT-1)', shortLabel: 'QT', color: '#2563eb' },
  { key: 'HY', label: 'Half-Yearly (HY)', shortLabel: 'HY', color: '#16a34a' },
  { key: 'AN', label: 'Annual Exam', shortLabel: 'AN', color: '#f59e0b' },
];

export interface SubjectStageScore {
  stageKey: AssessmentStageKey;
  shortLabel: string;
  label: string;
  color: string;
  avgPct: number | null;
  entryCount: number;
}

export interface SubjectClassPerformance {
  subjectKey: string;
  subjectLabel: string;
  classAvgPct: number;
  stages: SubjectStageScore[];
  evaluatedEntries: number;
}

export interface StudentPerformanceRow {
  student: Student;
  studentId: string;
  studentName: string;
  rollNumber: string;
  gender: 'Boy' | 'Girl' | 'Unspecified';
  section: string;
  stagePcts: Partial<Record<AssessmentStageKey, number>>;
  overallPct: number | null;
  grandObtained: number;
  grandMax: number;
  trendDelta: number | null;
  trendStatus: 'improved' | 'declined' | 'steady' | 'single';
  band: 'excellent' | 'good' | 'average' | 'needs_support' | 'unmarked';
  passed: boolean;
}

export interface PerformanceBandItem {
  key: 'excellent' | 'good' | 'average' | 'needs_support';
  label: string;
  rangeLabel: string;
  color: string;
  count: number;
  pct: number;
}

export interface PerformanceTrendPoint {
  key: AssessmentStageKey;
  shortLabel: string;
  label: string;
  avgPct: number;
  studentCount: number;
}

export interface ClassPerformanceReportData {
  classKey: string;
  classDisplayName: string;
  sectionLabel: string;
  session: string;
  totalStudents: number;
  evaluatedStudents: number;
  boysCount: number;
  girlsCount: number;
  unspecifiedGenderCount: number;
  classAveragePct: number;
  improvedCount: number;
  declinedCount: number;
  steadyCount: number;
  highestScorePct: number;
  highestScorerName: string;
  merit70Count: number;
  passCount: number;
  passPercentage: number;
  passThresholdPct: number;
  activeStages: AssessmentStageMeta[];
  subjects: SubjectClassPerformance[];
  bands: PerformanceBandItem[];
  trendPoints: PerformanceTrendPoint[];
  insights: string[];
  studentRows: StudentPerformanceRow[];
}

export const normalizeClassToken = (cls?: string | null): string =>
  String(cls || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/^class-?/, '')
    .replace(/(st|nd|rd|th)$/i, '');

export const parseStudentGender = (student: Student): 'Boy' | 'Girl' | 'Unspecified' => {
  const raw = String(
    student.Gender ??
      student.gender ??
      student.Sex ??
      student.sex ??
      ''
  )
    .trim()
    .toLowerCase();
  if (!raw) return 'Unspecified';
  if (
    raw === 'b' ||
    raw === 'm' ||
    raw.startsWith('boy') ||
    raw.startsWith('male') ||
    raw.includes('लड़का') ||
    raw.includes('छात्र')
  ) {
    return 'Boy';
  }
  if (
    raw === 'g' ||
    raw === 'f' ||
    raw.startsWith('girl') ||
    raw.startsWith('female') ||
    raw.includes('लड़की') ||
    raw.includes('छात्रा')
  ) {
    return 'Girl';
  }
  return 'Unspecified';
};

export const resolveStudentSection = (
  student: Student,
  academicsConfig?: AcademicsConfigSnapshot
): string => {
  const override = academicsConfig?.studentOverrides?.[student.Student_ID];
  const raw = String(
    override?.sectionName ||
      student.Section ||
      student.section ||
      student['Class_Section'] ||
      ''
  ).trim();
  return raw ? raw.toUpperCase() : '';
};

const cleanEnglishSubjectName = (rawLabel: string): { key: string; label: string } => {
  const safeRaw = String(rawLabel || 'General').trim();
  const key = normalizeSubjectKey(safeRaw) || safeRaw.toLowerCase();
  const stripped = safeRaw.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  const label =
    ENGLISH_SUBJECT_LABELS[key] ||
    (/^[A-Za-z0-9\s/&.-]+$/.test(stripped) ? stripped : safeRaw) ||
    'Other';
  return { key, label };
};

export const buildClassPerformanceReport = (params: {
  students: Student[];
  examMarks: ExamMarkRecord[];
  pendingMarks?: ExamMarkRecord[];
  weeklyTests: WeeklyTestRecord[];
  classKey: string;
  classDisplayName: string;
  sectionFilter?: string;
  session?: string;
  includeWeekly?: boolean;
  includePendingDrafts?: boolean;
  passThresholdPct?: number;
  academicsConfig?: AcademicsConfigSnapshot;
}): ClassPerformanceReportData => {
  const {
    students,
    examMarks,
    pendingMarks = [],
    weeklyTests,
    classKey,
    classDisplayName,
    sectionFilter = 'ALL',
    session = CURRENT_ACADEMIC_SESSION,
    includeWeekly = false,
    includePendingDrafts = false,
    passThresholdPct = 33,
    academicsConfig,
  } = params;

  const targetClassNorm = normalizeClassToken(classKey);
  const targetDisplayNorm = normalizeClassToken(classDisplayName);

  const classStudents = students.filter((st) => {
    const cNorm = normalizeClassToken(st.Class);
    const matchesClass =
      (targetClassNorm && cNorm === targetClassNorm) ||
      (targetDisplayNorm && cNorm === targetDisplayNorm);
    if (!matchesClass) return false;
    if (sectionFilter && sectionFilter !== 'ALL') {
      return resolveStudentSection(st, academicsConfig) === sectionFilter.toUpperCase();
    }
    return true;
  });

  const combinedExamMarks = includePendingDrafts ? [...examMarks, ...pendingMarks] : examMarks;
  const studentIdSet = new Set(
    classStudents.map((s) => String(s.Student_ID || '').trim().toLowerCase()).filter(Boolean)
  );

  // Deduplicate exam marks (latest updated_at wins per studentId + exam_type + subjectKey)
  const latestExamByKey = new Map<string, ExamMarkRecord>();
  [...combinedExamMarks]
    .sort((a, b) => String(a.updated_at || '').localeCompare(String(b.updated_at || '')))
    .forEach((em) => {
      const sid = String(em.student_id || '').trim().toLowerCase();
      if (!sid || !studentIdSet.has(sid)) return;
      if (em.session && session && em.session !== session) return;
      const subKey = normalizeSubjectKey(em.subject || 'General') || String(em.subject || '').toLowerCase();
      const mapKey = `${sid}::${em.exam_type}::${subKey}`;
      latestExamByKey.set(mapKey, em);
    });

  const validExamMarks = Array.from(latestExamByKey.values());
  const validWeeklyTests = includeWeekly
    ? weeklyTests.filter((wt) => studentIdSet.has(String(wt.student_id || '').trim().toLowerCase()))
    : [];

  // Map exam_type -> stageKey
  const termToStage = (term: ExamTermType): AssessmentStageKey => {
    if (term === 'Quarterly') return 'QT';
    if (term === 'Half-Yearly') return 'HY';
    return 'AN';
  };

  // Track subject accumulators: subjectKey -> { label, stage -> { obt, max, count }, totalObt, totalMax, entries }
  const subjectAccum = new Map<
    string,
    {
      key: string;
      label: string;
      stages: Record<AssessmentStageKey, { obt: number; max: number; count: number }>;
      totalObt: number;
      totalMax: number;
      entries: number;
    }
  >();

  const ensureSubject = (rawSubject: string) => {
    const { key, label } = cleanEnglishSubjectName(rawSubject);
    let rec = subjectAccum.get(key);
    if (!rec) {
      rec = {
        key,
        label,
        stages: {
          WT: { obt: 0, max: 0, count: 0 },
          QT: { obt: 0, max: 0, count: 0 },
          HY: { obt: 0, max: 0, count: 0 },
          AN: { obt: 0, max: 0, count: 0 },
        },
        totalObt: 0,
        totalMax: 0,
        entries: 0,
      };
      subjectAccum.set(key, rec);
    }
    return rec;
  };

  // Per-student stage accumulators
  const studentStageMap = new Map<
    string,
    Record<AssessmentStageKey, { obt: number; max: number; count: number }>
  >();

  const ensureStudentStages = (sid: string) => {
    let rec = studentStageMap.get(sid);
    if (!rec) {
      rec = {
        WT: { obt: 0, max: 0, count: 0 },
        QT: { obt: 0, max: 0, count: 0 },
        HY: { obt: 0, max: 0, count: 0 },
        AN: { obt: 0, max: 0, count: 0 },
      };
      studentStageMap.set(sid, rec);
    }
    return rec;
  };

  validWeeklyTests.forEach((wt) => {
    const sid = String(wt.student_id || '').trim().toLowerCase();
    const maxM = Math.max(1, Number(wt.max_marks) || 0);
    if (maxM <= 0) return;
    const obtM = wt.attendance_status === 'Absent' ? 0 : Math.max(0, Number(wt.marks_obtained) || 0);

    const sub = ensureSubject(wt.subject || 'General');
    sub.stages.WT.obt += obtM;
    sub.stages.WT.max += maxM;
    sub.stages.WT.count += 1;
    sub.totalObt += obtM;
    sub.totalMax += maxM;
    sub.entries += 1;

    const stRec = ensureStudentStages(sid);
    stRec.WT.obt += obtM;
    stRec.WT.max += maxM;
    stRec.WT.count += 1;
  });

  validExamMarks.forEach((em) => {
    const sid = String(em.student_id || '').trim().toLowerCase();
    const stageKey = termToStage(em.exam_type);
    const defaultMax = DEFAULT_MAX_MARKS_BY_TERM[em.exam_type] || 40;
    const maxM = Math.max(1, Number(em.max_marks) || defaultMax);
    const obtM = em.attendance_status === 'Absent' ? 0 : Math.max(0, Number(em.marks_obtained) || 0);

    const sub = ensureSubject(em.subject || 'General');
    sub.stages[stageKey].obt += obtM;
    sub.stages[stageKey].max += maxM;
    sub.stages[stageKey].count += 1;
    sub.totalObt += obtM;
    sub.totalMax += maxM;
    sub.entries += 1;

    const stRec = ensureStudentStages(sid);
    stRec[stageKey].obt += obtM;
    stRec[stageKey].max += maxM;
    stRec[stageKey].count += 1;
  });

  // Determine active stages that actually contain data (keep canonical order)
  const stageHasData: Record<AssessmentStageKey, boolean> = {
    WT: false,
    QT: false,
    HY: false,
    AN: false,
  };
  subjectAccum.forEach((s) => {
    (Object.keys(stageHasData) as AssessmentStageKey[]).forEach((k) => {
      if (s.stages[k].max > 0) stageHasData[k] = true;
    });
  });

  const activeStages = ASSESSMENT_STAGES.filter((st) => stageHasData[st.key]);
  const displayStages =
    activeStages.length > 0
      ? activeStages
      : ASSESSMENT_STAGES.filter((s) => (includeWeekly ? true : s.key !== 'WT'));

  // Build Student Rows
  let boysCount = 0;
  let girlsCount = 0;
  let unspecifiedGenderCount = 0;

  const studentRows: StudentPerformanceRow[] = classStudents
    .map((student) => {
      const sid = String(student.Student_ID || '').trim().toLowerCase();
      const gender = parseStudentGender(student);
      if (gender === 'Boy') boysCount++;
      else if (gender === 'Girl') girlsCount++;
      else unspecifiedGenderCount++;

      const stData = studentStageMap.get(sid);
      const stagePcts: Partial<Record<AssessmentStageKey, number>> = {};
      let grandObt = 0;
      let grandMax = 0;

      const stageOrder: AssessmentStageKey[] = ['WT', 'QT', 'HY', 'AN'];
      const completedStagePcts: number[] = [];

      stageOrder.forEach((k) => {
        if (stData && stData[k].max > 0) {
          const pct = Math.round((stData[k].obt / stData[k].max) * 1000) / 10;
          stagePcts[k] = pct;
          completedStagePcts.push(pct);
          grandObt += stData[k].obt;
          grandMax += stData[k].max;
        }
      });

      const overallPct = grandMax > 0 ? Math.round((grandObt / grandMax) * 1000) / 10 : null;

      let trendDelta: number | null = null;
      let trendStatus: StudentPerformanceRow['trendStatus'] = 'single';
      if (completedStagePcts.length >= 2) {
        const prev = completedStagePcts[completedStagePcts.length - 2];
        const curr = completedStagePcts[completedStagePcts.length - 1];
        trendDelta = Math.round((curr - prev) * 10) / 10;
        if (trendDelta >= 1) trendStatus = 'improved';
        else if (trendDelta <= -1) trendStatus = 'declined';
        else trendStatus = 'steady';
      }

      let band: StudentPerformanceRow['band'] = 'unmarked';
      if (overallPct !== null) {
        if (overallPct >= 90) band = 'excellent';
        else if (overallPct >= 75) band = 'good';
        else if (overallPct >= 60) band = 'average';
        else band = 'needs_support';
      }

      return {
        student,
        studentId: student.Student_ID,
        studentName: student.Student_Name || student.Student_ID,
        rollNumber: String(student.Roll_Number || '—'),
        gender,
        section: resolveStudentSection(student, academicsConfig),
        stagePcts,
        overallPct,
        grandObtained: Math.round(grandObt * 10) / 10,
        grandMax: Math.round(grandMax * 10) / 10,
        trendDelta,
        trendStatus,
        band,
        passed: overallPct !== null && overallPct >= passThresholdPct,
      };
    })
    .sort((a, b) => {
      const pa = a.overallPct ?? -1;
      const pb = b.overallPct ?? -1;
      if (pb !== pa) return pb - pa;
      return (parseInt(a.rollNumber, 10) || 999) - (parseInt(b.rollNumber, 10) || 999);
    });

  const evaluatedRows = studentRows.filter((r) => r.overallPct !== null);
  const evaluatedStudents = evaluatedRows.length;

  const classAveragePct =
    evaluatedStudents > 0
      ? Math.round(
          (evaluatedRows.reduce((acc, r) => acc + (r.overallPct || 0), 0) / evaluatedStudents) * 10
        ) / 10
      : 0;

  let improvedCount = 0;
  let declinedCount = 0;
  let steadyCount = 0;
  let merit70Count = 0;
  let passCount = 0;
  let highestScorePct = 0;
  let highestScorerName = '';

  evaluatedRows.forEach((r) => {
    const pct = r.overallPct || 0;
    if (pct > highestScorePct) {
      highestScorePct = pct;
      highestScorerName = r.studentName;
    }
    if (pct >= 70) merit70Count++;
    if (r.passed) passCount++;
    if (r.trendStatus === 'improved') improvedCount++;
    else if (r.trendStatus === 'declined') declinedCount++;
    else if (r.trendStatus === 'steady') steadyCount++;
  });

  const passPercentage =
    evaluatedStudents > 0 ? Math.round((passCount / evaluatedStudents) * 1000) / 10 : 0;

  // Subjects Breakdown sorted following REPORT_CARD_SUBJECTS order
  const subjects: SubjectClassPerformance[] = Array.from(subjectAccum.values())
    .filter((s) => s.totalMax > 0)
    .map((s) => ({
      subjectKey: s.key,
      subjectLabel: s.label,
      classAvgPct: Math.round((s.totalObt / s.totalMax) * 1000) / 10,
      evaluatedEntries: s.entries,
      stages: displayStages.map((stMeta) => {
        const stBucket = s.stages[stMeta.key];
        return {
          stageKey: stMeta.key,
          shortLabel: stMeta.shortLabel,
          label: stMeta.label,
          color: stMeta.color,
          avgPct: stBucket.max > 0 ? Math.round((stBucket.obt / stBucket.max) * 1000) / 10 : null,
          entryCount: stBucket.count,
        };
      }),
    }))
    .sort((a, b) => {
      const idxA = REPORT_CARD_SUBJECTS.findIndex((s) => normalizeSubjectKey(s) === a.subjectKey);
      const idxB = REPORT_CARD_SUBJECTS.findIndex((s) => normalizeSubjectKey(s) === b.subjectKey);
      const ra = idxA === -1 ? 999 : idxA;
      const rb = idxB === -1 ? 999 : idxB;
      if (ra !== rb) return ra - rb;
      return a.subjectLabel.localeCompare(b.subjectLabel);
    });

  // 4-Band Result Distribution
  const countByBand = {
    excellent: evaluatedRows.filter((r) => r.band === 'excellent').length,
    good: evaluatedRows.filter((r) => r.band === 'good').length,
    average: evaluatedRows.filter((r) => r.band === 'average').length,
    needs_support: evaluatedRows.filter((r) => r.band === 'needs_support').length,
  };

  const toBandPct = (count: number) =>
    evaluatedStudents > 0 ? Math.round((count / evaluatedStudents) * 1000) / 10 : 0;

  const bands: PerformanceBandItem[] = [
    {
      key: 'excellent',
      label: 'Excellent',
      rangeLabel: '≥ 90%',
      color: '#16a34a',
      count: countByBand.excellent,
      pct: toBandPct(countByBand.excellent),
    },
    {
      key: 'good',
      label: 'Good',
      rangeLabel: '75% – 89%',
      color: '#2563eb',
      count: countByBand.good,
      pct: toBandPct(countByBand.good),
    },
    {
      key: 'average',
      label: 'Average',
      rangeLabel: '60% – 74%',
      color: '#d97706',
      count: countByBand.average,
      pct: toBandPct(countByBand.average),
    },
    {
      key: 'needs_support',
      label: 'Needs Support',
      rangeLabel: '< 60%',
      color: '#dc2626',
      count: countByBand.needs_support,
      pct: toBandPct(countByBand.needs_support),
    },
  ];

  // Performance Trend across active assessment stages
  const trendPoints: PerformanceTrendPoint[] = activeStages
    .map((stMeta) => {
      const stageStudents = evaluatedRows.filter((r) => r.stagePcts[stMeta.key] !== undefined);
      const avg =
        stageStudents.length > 0
          ? Math.round(
              (stageStudents.reduce((acc, r) => acc + (r.stagePcts[stMeta.key] || 0), 0) /
                stageStudents.length) *
                10
            ) / 10
          : 0;
      return {
        key: stMeta.key,
        shortLabel: stMeta.shortLabel,
        label: stMeta.label,
        avgPct: avg,
        studentCount: stageStudents.length,
      };
    })
    .filter((pt) => pt.studentCount > 0);

  // Key Insights (100% factual & grounded in real computed metrics)
  const insights: string[] = [];
  if (evaluatedStudents > 0) {
    insights.push(
      `Overall class average: ${classAveragePct}% (${evaluatedStudents} of ${classStudents.length} students evaluated).`
    );
    if (improvedCount > 0 || declinedCount > 0) {
      insights.push(
        `${improvedCount} students showed improvement while ${declinedCount} declined compared to the previous exam.`
      );
    }
    if (countByBand.needs_support > 0) {
      insights.push(
        `${countByBand.needs_support} ${countByBand.needs_support === 1 ? 'student needs' : 'students need'} additional support (< 60%).`
      );
    } else {
      insights.push('All evaluated students scored 60% or above.');
    }
    if (subjects.length > 0) {
      const sortedSubs = [...subjects].sort((a, b) => b.classAvgPct - a.classAvgPct);
      const topSub = sortedSubs[0];
      const lowSub = sortedSubs.length > 1 ? sortedSubs[sortedSubs.length - 1] : null;
      if (lowSub && lowSub.subjectKey !== topSub.subjectKey && lowSub.classAvgPct < 75) {
        insights.push(
          `Top subject: ${topSub.subjectLabel} (${topSub.classAvgPct}%); ${lowSub.subjectLabel} (${lowSub.classAvgPct}%) needs focus.`
        );
      } else {
        insights.push(`Highest subject average in ${topSub.subjectLabel} (${topSub.classAvgPct}%).`);
      }
    }
    insights.push(
      `Pass percentage: ${passPercentage}% (${passCount} out of ${evaluatedStudents} students ≥ ${passThresholdPct}%).`
    );
  } else {
    insights.push('इस कक्षा के लिए अभी तक परीक्षा या साप्ताहिक टेस्ट के अंक दर्ज नहीं किए गए हैं।');
    insights.push('अंक दर्ज होते ही विषय-वार औसत, पास प्रतिशत और सुधार ग्राफ अपने-आप बन जाएंगे।');
  }

  return {
    classKey,
    classDisplayName,
    sectionLabel: sectionFilter === 'ALL' ? 'All Sections' : `Section ${sectionFilter}`,
    session,
    totalStudents: classStudents.length,
    evaluatedStudents,
    boysCount,
    girlsCount,
    unspecifiedGenderCount,
    classAveragePct,
    improvedCount,
    declinedCount,
    steadyCount,
    highestScorePct,
    highestScorerName,
    merit70Count,
    passCount,
    passPercentage,
    passThresholdPct,
    activeStages: displayStages,
    subjects,
    bands,
    trendPoints,
    insights,
    studentRows,
  };
};
