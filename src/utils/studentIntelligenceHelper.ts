import {
  ExamMarkRecord,
  HomeworkTrackerRecord,
  Student,
  StudentBehaviorRecord,
  StudentSkillTagRecord,
  StudentStrengthCategory,
  WeeklyTestRecord,
} from '../types';
import { getAppsScriptUrl } from './busTrackingService';
import { directGetFromSheet, dualSyncWriteToSheet } from './sheetDirectSync';
import { normalizeSubjectKey } from './reportCardHelper';
import { normalizeClassToken } from './classPerformanceReportHelper';

export const STUDENT_SKILL_TAGS_STORAGE_KEY = 'evs_student_skill_tags_v1';

const SUBJECT_DISPLAY_MAP: Record<string, string> = {
  hindi: 'Hindi',
  english: 'English',
  mathematics: 'Mathematics',
  math: 'Mathematics',
  maths: 'Mathematics',
  science: 'Science',
  evs: 'EVS',
  socialstudies: 'Social Science',
  sst: 'Social Science',
  computer: 'Computer',
  gk: 'General Knowledge',
  urdu: 'Urdu / Arabic',
  sanskrit: 'Sanskrit',
  drawing: 'Drawing / Art',
};

const round1 = (n: number): number => Math.round(n * 10) / 10;

export const getCleanSubjectLabel = (rawSubject: string): { key: string; label: string } => {
  const safe = String(rawSubject || 'General').trim();
  const key = normalizeSubjectKey(safe) || safe.toLowerCase();
  if (SUBJECT_DISPLAY_MAP[key]) {
    return { key, label: SUBJECT_DISPLAY_MAP[key] };
  }
  const stripped = safe.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  if (/^[A-Za-z0-9\s/&.-]+$/.test(stripped) && stripped.length > 0) {
    return { key, label: stripped };
  }
  return { key, label: safe || 'General' };
};

export const normalizeTopicKey = (topicName: string): string =>
  String(topicName || '')
    .trim()
    .toLowerCase()
    .replace(/^(chapter|ch|lesson|unit|पाठ|अध्याय)\s*\d*\s*[:.-]?\s*/i, '')
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .trim();

export const loadLocalStudentSkillTags = (): StudentSkillTagRecord[] => {
  try {
    const raw = localStorage.getItem(STUDENT_SKILL_TAGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
};

export const saveLocalStudentSkillTags = (tags: StudentSkillTagRecord[]) => {
  try {
    localStorage.setItem(STUDENT_SKILL_TAGS_STORAGE_KEY, JSON.stringify(tags));
  } catch {}
};

export const fetchStudentSkillTagsFromServer = async (
  force = false
): Promise<{ tags: StudentSkillTagRecord[]; sheetSynced: boolean }> => {
  const local = loadLocalStudentSkillTags();
  const activeUrl = getAppsScriptUrl() || '';
  let mergedList: StudentSkillTagRecord[] = [...local];
  let sheetSynced = false;

  try {
    const res = await fetch(`/api/student-skill-tags${force ? '?fresh=1' : ''}`, {
      headers: { 'x-apps-script-url': activeUrl },
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      const json = await res.json();
      if (json?.success && Array.isArray(json.tags)) {
        sheetSynced = Boolean(json.sheetSynced);
        const map = new Map<string, StudentSkillTagRecord>();
        json.tags.forEach((item: StudentSkillTagRecord) => {
          if (item?.id) map.set(item.id, item);
        });
        local.forEach((item) => {
          if (item?.id && !map.has(item.id)) map.set(item.id, item);
        });
        mergedList = Array.from(map.values()).sort((a, b) =>
          String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
        );
      }
    }
  } catch {}

  if (!sheetSynced && activeUrl.startsWith('https://script.google.com/macros/s/')) {
    const directRes = await directGetFromSheet('getStudentSkillTags', activeUrl);
    if (directRes.ok && Array.isArray(directRes.json?.tags)) {
      sheetSynced = true;
      const map = new Map<string, StudentSkillTagRecord>();
      directRes.json.tags.forEach((item: StudentSkillTagRecord) => {
        if (item?.id) map.set(item.id, item);
      });
      mergedList.forEach((item) => {
        if (item?.id && !map.has(item.id)) map.set(item.id, item);
      });
      mergedList = Array.from(map.values()).sort((a, b) =>
        String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
      );
    }
  }

  saveLocalStudentSkillTags(mergedList);
  return { tags: mergedList, sheetSynced };
};

export const saveStudentSkillTagDualSync = async (
  tag: StudentSkillTagRecord
): Promise<{ tags: StudentSkillTagRecord[]; sheetSynced: boolean; sheetError?: string }> => {
  const local = loadLocalStudentSkillTags();
  const nextLocal = [tag, ...local.filter((t) => t.id !== tag.id)];
  saveLocalStudentSkillTags(nextLocal);

  const syncRes = await dualSyncWriteToSheet({
    apiPath: '/api/student-skill-tags',
    method: 'POST',
    apiBody: { tag },
    directPayload: { action: 'saveStudentSkillTag', tag },
  });

  if (Array.isArray(syncRes.data?.tags)) {
    saveLocalStudentSkillTags(syncRes.data.tags);
    return {
      tags: syncRes.data.tags,
      sheetSynced: syncRes.sheetSynced,
      sheetError: syncRes.sheetError,
    };
  }

  return {
    tags: nextLocal,
    sheetSynced: syncRes.sheetSynced,
    sheetError: syncRes.sheetError,
  };
};

export const deleteStudentSkillTagDualSync = async (
  id: string
): Promise<{ tags: StudentSkillTagRecord[]; sheetSynced: boolean }> => {
  const local = loadLocalStudentSkillTags();
  const nextLocal = local.filter((t) => t.id !== id);
  saveLocalStudentSkillTags(nextLocal);

  const syncRes = await dualSyncWriteToSheet({
    apiPath: `/api/student-skill-tags/${encodeURIComponent(id)}`,
    method: 'DELETE',
    directPayload: { action: 'deleteStudentSkillTag', id },
  });

  if (Array.isArray(syncRes.data?.tags)) {
    saveLocalStudentSkillTags(syncRes.data.tags);
    return { tags: syncRes.data.tags, sheetSynced: syncRes.sheetSynced };
  }

  return { tags: nextLocal, sheetSynced: syncRes.sheetSynced };
};

export interface StudentSubjectInsight {
  subjectKey: string;
  subjectLabel: string;
  avgPct: number;
  examPct: number | null;
  weeklyPct: number | null;
  status: 'Strong' | 'Good' | 'Weak';
  isTopInClass: boolean;
  testsCount: number;
  hwCompleted: number;
  hwTotal: number;
  hwPct: number | null;
}

export interface StudentTopicInsight {
  topicKey: string;
  topicName: string;
  subjectKey: string;
  subjectLabel: string;
  avgPct: number;
  attempts: number;
  lastDate: string;
  status: 'Special' | 'Good' | 'Weak';
}

export interface StudentIntelligenceProfile {
  student: Student;
  studentId: string;
  classKey: string;
  classDisplayName: string;
  overallPct: number | null;
  category: StudentStrengthCategory;
  trendDelta: number | null;
  weeklyAvgPct: number | null;
  examAvgPct: number | null;
  attendancePct: number | null;
  attendanceDays: number;
  homeworkPct: number | null;
  hwCompleted: number;
  hwIncomplete: number;
  hwTotal: number;
  subjectBreakdown: StudentSubjectInsight[];
  strongSubjects: StudentSubjectInsight[];
  weakSubjects: StudentSubjectInsight[];
  topicBreakdown: StudentTopicInsight[];
  specialTopics: StudentTopicInsight[];
  weakTopics: StudentTopicInsight[];
  manualTags: StudentSkillTagRecord[];
}

export interface ClassStrengthSummaryRow {
  classKey: string;
  classDisplayName: string;
  totalStudents: number;
  evaluatedCount: number;
  strongCount: number;
  goodCount: number;
  weakCount: number;
  unevaluatedCount: number;
  classAvgPct: number | null;
}

export interface TopicHotspotRow {
  topicKey: string;
  topicName: string;
  subjectKey: string;
  subjectLabel: string;
  totalTested: number;
  weakCount: number;
  specialCount: number;
  avgPct: number;
  classKeys: string[];
}

export interface SchoolIntelligenceResult {
  profiles: StudentIntelligenceProfile[];
  summary: {
    totalStudents: number;
    evaluatedCount: number;
    strongCount: number;
    goodCount: number;
    weakCount: number;
    unevaluatedCount: number;
    fallingCount: number;
    schoolAvgPct: number;
  };
  classRows: ClassStrengthSummaryRow[];
  availableSubjects: Array<{ key: string; label: string }>;
  topicHotspots: TopicHotspotRow[];
}

export function buildSchoolStudentIntelligence(params: {
  students: Student[];
  examMarks: ExamMarkRecord[];
  pendingMarks?: ExamMarkRecord[];
  weeklyTests: WeeklyTestRecord[];
  homeworkTracker: HomeworkTrackerRecord[];
  behaviorList: StudentBehaviorRecord[];
  skillTags: StudentSkillTagRecord[];
  classMap?: Record<string, string>;
  strongCutoff?: number;
  weakCutoff?: number;
  includePendingDrafts?: boolean;
}): SchoolIntelligenceResult {
  const {
    students,
    examMarks,
    pendingMarks = [],
    weeklyTests,
    homeworkTracker,
    behaviorList,
    skillTags,
    classMap = {},
    strongCutoff = 80,
    weakCutoff = 60,
    includePendingDrafts = false,
  } = params;

  const getDisplayClass = (raw: string): string => {
    const clean = String(raw || '').trim();
    if (!clean) return 'Unknown';
    return classMap[clean] || classMap[clean.toUpperCase()] || clean;
  };

  // Deduplicate exam marks (prefer approved over pending)
  const mergedExamMap = new Map<string, ExamMarkRecord>();
  const combinedExams = includePendingDrafts ? [...pendingMarks, ...examMarks] : [...examMarks];
  combinedExams.forEach((m) => {
    const sid = String(m.student_id || '').trim().toLowerCase();
    const sKey = normalizeSubjectKey(m.subject);
    if (!sid || !sKey) return;
    const dedupeKey = `${sid}::${m.exam_type}::${sKey}`;
    const existing = mergedExamMap.get(dedupeKey);
    if (!existing || existing.approval_status === 'pending_approval') {
      mergedExamMap.set(dedupeKey, m);
    }
  });

  // Group exams by student
  const examsByStudent = new Map<string, ExamMarkRecord[]>();
  mergedExamMap.forEach((m) => {
    const sid = String(m.student_id || '').trim().toLowerCase();
    const arr = examsByStudent.get(sid) || [];
    arr.push(m);
    examsByStudent.set(sid, arr);
  });

  // Deduplicate & group weekly tests by student
  const weeklyByStudent = new Map<string, WeeklyTestRecord[]>();
  const seenWeekly = new Set<string>();
  weeklyTests.forEach((wt) => {
    const sid = String(wt.student_id || '').trim().toLowerCase();
    if (!sid) return;
    const key = wt.id || `${sid}::${wt.test_date}::${wt.subject}::${wt.topic_name}`;
    if (seenWeekly.has(key)) return;
    seenWeekly.add(key);
    const arr = weeklyByStudent.get(sid) || [];
    arr.push(wt);
    weeklyByStudent.set(sid, arr);
  });

  // Group homework tracker by student
  const hwByStudent = new Map<string, HomeworkTrackerRecord[]>();
  homeworkTracker.forEach((hw) => {
    const sid = String(hw.Student_ID || '').trim().toLowerCase();
    if (!sid) return;
    const arr = hwByStudent.get(sid) || [];
    arr.push(hw);
    hwByStudent.set(sid, arr);
  });

  // Group behavior / attendance by student
  const attByStudent = new Map<string, { present: number; total: number }>();
  behaviorList.forEach((b) => {
    const sid = String(b.Student_ID || '').trim().toLowerCase();
    if (!sid) return;
    const cur = attByStudent.get(sid) || { present: 0, total: 0 };
    cur.total += 1;
    if (b.Is_Present === true || String(b.Is_Present).toLowerCase() === 'true') {
      cur.present += 1;
    }
    attByStudent.set(sid, cur);
  });

  // Group manual skill tags by student
  const tagsByStudent = new Map<string, StudentSkillTagRecord[]>();
  skillTags.forEach((t) => {
    const sid = String(t.studentId || '').trim().toLowerCase();
    if (!sid) return;
    const arr = tagsByStudent.get(sid) || [];
    arr.push(t);
    tagsByStudent.set(sid, arr);
  });

  const subjectDirectory = new Map<string, string>();

  // First pass: build raw student subject/topic breakdown
  const preliminaryProfiles = students.map((student) => {
    const sid = String(student.Student_ID || '').trim();
    const sidLower = sid.toLowerCase();
    const classKey = String(student.Class || '').trim();
    const classDisplayName = getDisplayClass(classKey);

    const sExams = examsByStudent.get(sidLower) || [];
    const sWeekly = weeklyByStudent.get(sidLower) || [];
    const sHw = hwByStudent.get(sidLower) || [];
    const att = attByStudent.get(sidLower);
    const manualTags = tagsByStudent.get(sidLower) || [];

    // Collect subject stats
    type SubjAcc = {
      label: string;
      examObt: number;
      examMax: number;
      wtObt: number;
      wtMax: number;
      wtCount: number;
      hwDone: number;
      hwTotal: number;
    };
    const subjMap = new Map<string, SubjAcc>();
    const ensureSubj = (rawSubj: string): { key: string; acc: SubjAcc } => {
      const { key, label } = getCleanSubjectLabel(rawSubj);
      subjectDirectory.set(key, label);
      let acc = subjMap.get(key);
      if (!acc) {
        acc = { label, examObt: 0, examMax: 0, wtObt: 0, wtMax: 0, wtCount: 0, hwDone: 0, hwTotal: 0 };
        subjMap.set(key, acc);
      }
      return { key, acc };
    };

    const termScores = new Map<'Quarterly' | 'Half-Yearly' | 'Annual', { obt: number; max: number }>();

    sExams.forEach((m) => {
      const maxM = Number(m.max_marks || 0);
      if (maxM <= 0) return;
      const isAbsent = m.attendance_status === 'Absent';
      const obt = isAbsent ? 0 : Number(m.marks_obtained || 0);
      const { acc } = ensureSubj(m.subject);
      acc.examObt += obt;
      acc.examMax += maxM;

      const tAcc = termScores.get(m.exam_type) || { obt: 0, max: 0 };
      tAcc.obt += obt;
      tAcc.max += maxM;
      termScores.set(m.exam_type, tAcc);
    });

    // Collect topic stats from weekly tests
    type TopicAcc = {
      topicName: string;
      subjectKey: string;
      subjectLabel: string;
      obt: number;
      max: number;
      attempts: number;
      lastDate: string;
    };
    const topicMap = new Map<string, TopicAcc>();
    const chronologicalWt: Array<{ date: string; pct: number }> = [];

    let totalWtObt = 0;
    let totalWtMax = 0;

    sWeekly.forEach((wt) => {
      const maxM = Number(wt.max_marks || 0);
      if (maxM <= 0) return;
      const isAbsent = wt.attendance_status === 'Absent';
      const obt = isAbsent ? 0 : Number(wt.marks_obtained || 0);
      const { key: subjKey, acc } = ensureSubj(wt.subject);
      acc.wtObt += obt;
      acc.wtMax += maxM;
      acc.wtCount += 1;

      totalWtObt += obt;
      totalWtMax += maxM;
      chronologicalWt.push({ date: String(wt.test_date || wt.month || ''), pct: (obt / maxM) * 100 });

      const cleanTopic = String(wt.topic_name || '').trim();
      if (cleanTopic) {
        const tNorm = normalizeTopicKey(cleanTopic) || cleanTopic.toLowerCase();
        const compositeKey = `${subjKey}::${tNorm}`;
        const existing = topicMap.get(compositeKey);
        if (existing) {
          existing.obt += obt;
          existing.max += maxM;
          existing.attempts += 1;
          if (wt.test_date && wt.test_date > existing.lastDate) {
            existing.lastDate = wt.test_date;
            existing.topicName = cleanTopic;
          }
        } else {
          topicMap.set(compositeKey, {
            topicName: cleanTopic,
            subjectKey: subjKey,
            subjectLabel: acc.label,
            obt,
            max: maxM,
            attempts: 1,
            lastDate: String(wt.test_date || ''),
          });
        }
      }
    });

    let hwCompleted = 0;
    let hwIncomplete = 0;
    sHw.forEach((hw) => {
      const done = String(hw.Last_homework_Status || '').toLowerCase() === 'completed';
      if (done) hwCompleted += 1;
      else hwIncomplete += 1;
      if (hw.Subject) {
        const { acc } = ensureSubj(hw.Subject);
        acc.hwTotal += 1;
        if (done) acc.hwDone += 1;
      }
    });

    const subjectBreakdown: StudentSubjectInsight[] = [];
    subjMap.forEach((acc, key) => {
      const examPct = acc.examMax > 0 ? round1((acc.examObt / acc.examMax) * 100) : null;
      const weeklyPct = acc.wtMax > 0 ? round1((acc.wtObt / acc.wtMax) * 100) : null;
      let avgPct: number | null = null;
      if (examPct !== null && weeklyPct !== null) {
        // Combine exam + weekly (70% exam, 30% weekly when both exist)
        avgPct = round1(examPct * 0.7 + weeklyPct * 0.3);
      } else if (examPct !== null) {
        avgPct = examPct;
      } else if (weeklyPct !== null) {
        avgPct = weeklyPct;
      }

      if (avgPct !== null) {
        const status: 'Strong' | 'Good' | 'Weak' =
          avgPct >= strongCutoff ? 'Strong' : avgPct >= weakCutoff ? 'Good' : 'Weak';
        subjectBreakdown.push({
          subjectKey: key,
          subjectLabel: acc.label,
          avgPct,
          examPct,
          weeklyPct,
          status,
          isTopInClass: false,
          testsCount: acc.wtCount + (examPct !== null ? 1 : 0),
          hwCompleted: acc.hwDone,
          hwTotal: acc.hwTotal,
          hwPct: acc.hwTotal > 0 ? round1((acc.hwDone / acc.hwTotal) * 100) : null,
        });
      }
    });

    subjectBreakdown.sort((a, b) => b.avgPct - a.avgPct);

    const topicBreakdown: StudentTopicInsight[] = [];
    topicMap.forEach((tAcc, tKey) => {
      if (tAcc.max <= 0) return;
      const avgPct = round1((tAcc.obt / tAcc.max) * 100);
      const status: 'Special' | 'Good' | 'Weak' =
        avgPct >= Math.max(strongCutoff, 85) ? 'Special' : avgPct >= weakCutoff ? 'Good' : 'Weak';
      topicBreakdown.push({
        topicKey: tKey,
        topicName: tAcc.topicName,
        subjectKey: tAcc.subjectKey,
        subjectLabel: tAcc.subjectLabel,
        avgPct,
        attempts: tAcc.attempts,
        lastDate: tAcc.lastDate,
        status,
      });
    });
    topicBreakdown.sort((a, b) => a.avgPct - b.avgPct);

    // Overall evaluation percentage
    const totalExamObt = sExams.reduce((s, m) => s + (m.attendance_status === 'Absent' ? 0 : Number(m.marks_obtained || 0)), 0);
    const totalExamMax = sExams.reduce((s, m) => s + Number(m.max_marks || 0), 0);
    const examAvgPct = totalExamMax > 0 ? round1((totalExamObt / totalExamMax) * 100) : null;
    const weeklyAvgPct = totalWtMax > 0 ? round1((totalWtObt / totalWtMax) * 100) : null;

    let overallPct: number | null = null;
    if (examAvgPct !== null && weeklyAvgPct !== null) {
      overallPct = round1(examAvgPct * 0.75 + weeklyAvgPct * 0.25);
    } else if (examAvgPct !== null) {
      overallPct = examAvgPct;
    } else if (weeklyAvgPct !== null) {
      overallPct = weeklyAvgPct;
    }

    const category: StudentStrengthCategory =
      overallPct === null
        ? 'Unevaluated'
        : overallPct >= strongCutoff
        ? 'Strong'
        : overallPct >= weakCutoff
        ? 'Good'
        : 'Weak';

    // Trend delta across stages (WT avg -> QT -> HY -> AN, or chronological WT if only WT exists)
    const stageValues: number[] = [];
    if (weeklyAvgPct !== null) stageValues.push(weeklyAvgPct);
    (['Quarterly', 'Half-Yearly', 'Annual'] as const).forEach((term) => {
      const t = termScores.get(term);
      if (t && t.max > 0) stageValues.push(round1((t.obt / t.max) * 100));
    });

    let trendDelta: number | null = null;
    if (stageValues.length >= 2) {
      trendDelta = round1(stageValues[stageValues.length - 1] - stageValues[0]);
    } else if (chronologicalWt.length >= 2) {
      chronologicalWt.sort((a, b) => a.date.localeCompare(b.date));
      trendDelta = round1(chronologicalWt[chronologicalWt.length - 1].pct - chronologicalWt[0].pct);
    }

    const attendancePct = att && att.total > 0 ? round1((att.present / att.total) * 100) : null;
    const hwTotal = hwCompleted + hwIncomplete;
    const homeworkPct = hwTotal > 0 ? round1((hwCompleted / hwTotal) * 100) : null;

    return {
      student,
      studentId: sid,
      classKey,
      classDisplayName,
      overallPct,
      category,
      trendDelta,
      weeklyAvgPct,
      examAvgPct,
      attendancePct,
      attendanceDays: att?.total || 0,
      homeworkPct,
      hwCompleted,
      hwIncomplete,
      hwTotal,
      subjectBreakdown,
      strongSubjects: subjectBreakdown.filter((s) => s.status === 'Strong'),
      weakSubjects: subjectBreakdown.filter((s) => s.status === 'Weak'),
      topicBreakdown,
      specialTopics: topicBreakdown.filter((t) => t.status === 'Special'),
      weakTopics: topicBreakdown.filter((t) => t.status === 'Weak'),
      manualTags,
    } satisfies StudentIntelligenceProfile;
  });

  // Mark class subject toppers (isTopInClass)
  const classSubjectTop = new Map<string, number>();
  preliminaryProfiles.forEach((p) => {
    const clsTok = normalizeClassToken(p.classKey);
    p.subjectBreakdown.forEach((sb) => {
      const k = `${clsTok}::${sb.subjectKey}`;
      const cur = classSubjectTop.get(k) ?? -1;
      if (sb.avgPct > cur) classSubjectTop.set(k, sb.avgPct);
    });
  });

  preliminaryProfiles.forEach((p) => {
    const clsTok = normalizeClassToken(p.classKey);
    p.subjectBreakdown.forEach((sb) => {
      const topVal = classSubjectTop.get(`${clsTok}::${sb.subjectKey}`);
      if (topVal !== undefined && topVal >= strongCutoff && sb.avgPct === topVal) {
        sb.isTopInClass = true;
      }
    });
  });

  // Aggregate summary & class rows
  let evaluatedCount = 0;
  let strongCount = 0;
  let goodCount = 0;
  let weakCount = 0;
  let unevaluatedCount = 0;
  let fallingCount = 0;
  let sumOverall = 0;

  const classMapAcc = new Map<string, ClassStrengthSummaryRow & { sumPct: number }>();

  preliminaryProfiles.forEach((p) => {
    if (p.category === 'Strong') strongCount += 1;
    else if (p.category === 'Good') goodCount += 1;
    else if (p.category === 'Weak') weakCount += 1;
    else unevaluatedCount += 1;

    if (p.overallPct !== null) {
      evaluatedCount += 1;
      sumOverall += p.overallPct;
    }
    if (p.trendDelta !== null && p.trendDelta <= -2) {
      fallingCount += 1;
    }

    const clsTok = normalizeClassToken(p.classKey) || 'unknown';
    let row = classMapAcc.get(clsTok);
    if (!row) {
      row = {
        classKey: p.classKey,
        classDisplayName: p.classDisplayName,
        totalStudents: 0,
        evaluatedCount: 0,
        strongCount: 0,
        goodCount: 0,
        weakCount: 0,
        unevaluatedCount: 0,
        classAvgPct: null,
        sumPct: 0,
      };
      classMapAcc.set(clsTok, row);
    }
    row.totalStudents += 1;
    if (p.category === 'Strong') row.strongCount += 1;
    else if (p.category === 'Good') row.goodCount += 1;
    else if (p.category === 'Weak') row.weakCount += 1;
    else row.unevaluatedCount += 1;

    if (p.overallPct !== null) {
      row.evaluatedCount += 1;
      row.sumPct += p.overallPct;
    }
  });

  const classRows: ClassStrengthSummaryRow[] = Array.from(classMapAcc.values())
    .map(({ sumPct, ...rest }) => ({
      ...rest,
      classAvgPct: rest.evaluatedCount > 0 ? round1(sumPct / rest.evaluatedCount) : null,
    }))
    .sort((a, b) => a.classDisplayName.localeCompare(b.classDisplayName, undefined, { numeric: true }));

  // Aggregate topic hotspots across all students
  const hotspotAcc = new Map<
    string,
    {
      topicKey: string;
      topicName: string;
      subjectKey: string;
      subjectLabel: string;
      totalTested: number;
      weakCount: number;
      specialCount: number;
      sumPct: number;
      classSet: Set<string>;
    }
  >();

  preliminaryProfiles.forEach((p) => {
    p.topicBreakdown.forEach((t) => {
      let item = hotspotAcc.get(t.topicKey);
      if (!item) {
        item = {
          topicKey: t.topicKey,
          topicName: t.topicName,
          subjectKey: t.subjectKey,
          subjectLabel: t.subjectLabel,
          totalTested: 0,
          weakCount: 0,
          specialCount: 0,
          sumPct: 0,
          classSet: new Set(),
        };
        hotspotAcc.set(t.topicKey, item);
      }
      item.totalTested += 1;
      item.sumPct += t.avgPct;
      if (t.status === 'Weak') item.weakCount += 1;
      if (t.status === 'Special') item.specialCount += 1;
      item.classSet.add(p.classKey);
    });
  });

  const topicHotspots: TopicHotspotRow[] = Array.from(hotspotAcc.values())
    .map((h) => ({
      topicKey: h.topicKey,
      topicName: h.topicName,
      subjectKey: h.subjectKey,
      subjectLabel: h.subjectLabel,
      totalTested: h.totalTested,
      weakCount: h.weakCount,
      specialCount: h.specialCount,
      avgPct: h.totalTested > 0 ? round1(h.sumPct / h.totalTested) : 0,
      classKeys: Array.from(h.classSet),
    }))
    .sort((a, b) => b.weakCount - a.weakCount || a.avgPct - b.avgPct);

  const availableSubjects = Array.from(subjectDirectory.entries())
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return {
    profiles: preliminaryProfiles,
    summary: {
      totalStudents: preliminaryProfiles.length,
      evaluatedCount,
      strongCount,
      goodCount,
      weakCount,
      unevaluatedCount,
      fallingCount,
      schoolAvgPct: evaluatedCount > 0 ? round1(sumOverall / evaluatedCount) : 0,
    },
    classRows,
    availableSubjects,
    topicHotspots,
  };
}
