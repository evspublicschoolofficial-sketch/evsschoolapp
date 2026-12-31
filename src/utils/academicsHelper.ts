import {
  AcademicSession,
  AcademicSubject,
  AcademicsConfigSnapshot,
  ClassSectionConfig,
  ManagerTeacherAssignment,
  PeriodSetConfig,
  PeriodSlot,
  PromotionLogEntry,
  SchoolUser,
  Student,
  StudentAcademicOverride,
  TeacherAssignmentSubmission,
  TeacherPeriodProposal,
  TeacherSubstitution,
  TimetableEntry,
  WeekdayKey,
} from '../types';
import { getLocalDateYMD, getLocalTimestamp } from './localTime';
import { saveToPhoneMemory } from './phoneMemoryCache';
import { realtimeSync } from './realtimeSync';
import { getAppsScriptUrl } from './busTrackingService';
import { directGetFromSheet, directPostToSheet, dualSyncWriteToSheet } from './sheetDirectSync';
import { getStaffAuthHeaders } from './feeRecoveryHelper';
import { getSchoolConfig } from '../config/schoolConfig';

export const ACADEMICS_CONFIG_STORAGE_KEY = 'evs_academics_config_v1';
export const ACADEMICS_UPDATED_EVENT = 'evs-academics-updated';

export const parseTimestampMs = (val?: unknown): number => {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number' && !Number.isNaN(val)) return val;
  const raw = String(val).trim();
  if (!raw) return 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const ms = Date.parse(`${raw}T00:00:00+05:30`);
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(raw)) {
    const iso = raw.replace(' ', 'T') + (raw.length === 16 ? ':00' : '') + '+05:30';
    const ms = Date.parse(iso);
    return Number.isNaN(ms) ? 0 : ms;
  }
  const dmy = raw.match(/^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (dmy) {
    const yyyy = dmy[3];
    const mm = dmy[2].padStart(2, '0');
    const dd = dmy[1].padStart(2, '0');
    const hh = (dmy[4] || '00').padStart(2, '0');
    const mi = (dmy[5] || '00').padStart(2, '0');
    const ss = (dmy[6] || '00').padStart(2, '0');
    const ms = Date.parse(`${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}+05:30`);
    return Number.isNaN(ms) ? 0 : ms;
  }
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? 0 : ms;
};

const pickNewerSubmission = (
  a?: TeacherAssignmentSubmission,
  b?: TeacherAssignmentSubmission
): TeacherAssignmentSubmission | undefined => {
  if (!a) return b;
  if (!b) return a;
  if (a.status === 'assigned' && b.status !== 'assigned') return b;
  if (b.status === 'assigned' && a.status !== 'assigned') return a;
  const msA = parseTimestampMs(a.verifiedAt || a.submittedAt);
  const msB = parseTimestampMs(b.verifiedAt || b.submittedAt);
  if (msA > 0 && msB > 0 && msA !== msB) return msB > msA ? b : a;
  const rank: Record<string, number> = { assigned: 1, submitted: 2, revision: 3, verified: 4 };
  if ((rank[b.status] || 1) !== (rank[a.status] || 1)) {
    return (rank[b.status] || 1) > (rank[a.status] || 1) ? b : a;
  }
  return msB > msA ? b : a;
};

const mergeAcademicsConfigsSafely = (
  baseCfg: AcademicsConfigSnapshot,
  sheetCfg: AcademicsConfigSnapshot
): AcademicsConfigSnapshot => {
  const propMap = new Map<string, TeacherPeriodProposal>();
  (baseCfg.teacherProposals || []).forEach((p) => propMap.set(p.id, p));
  (sheetCfg.teacherProposals || []).forEach((p) => {
    const prev = propMap.get(p.id);
    if (!prev) {
      propMap.set(p.id, p);
      return;
    }
    const pMs = parseTimestampMs(prev.verifiedAt || prev.submittedAt);
    const dMs = parseTimestampMs(p.verifiedAt || p.submittedAt);
    if (dMs > pMs) {
      propMap.set(p.id, p);
    } else if (dMs === pMs && prev.status === 'pending' && p.status !== 'pending') {
      propMap.set(p.id, p);
    }
  });

  const assignMap = new Map<string, ManagerTeacherAssignment>();
  (baseCfg.teacherAssignments || []).forEach((a) => assignMap.set(a.id, a));
  (sheetCfg.teacherAssignments || []).forEach((a) => {
    const prev = assignMap.get(a.id);
    if (!prev) {
      assignMap.set(a.id, a);
      return;
    }
    const mergedSubs: Record<string, TeacherAssignmentSubmission> = {};
    for (const [k, v] of Object.entries(prev.submissions || {})) {
      const ck = String(v?.teacherId || k || '').trim().toLowerCase();
      if (ck) {
        const picked = pickNewerSubmission(mergedSubs[ck], v);
        if (picked) mergedSubs[ck] = picked;
      }
    }
    for (const [k, v] of Object.entries(a.submissions || {})) {
      const ck = String(v?.teacherId || k || '').trim().toLowerCase();
      if (ck) {
        const picked = pickNewerSubmission(mergedSubs[ck], v);
        if (picked) mergedSubs[ck] = picked;
      }
    }
    assignMap.set(a.id, {
      ...prev,
      submissions: mergedSubs,
    });
  });

  const baseMs = parseTimestampMs(baseCfg.updatedAt);
  const sheetMs = parseTimestampMs(sheetCfg.updatedAt);
  const takeSheetCore =
    baseMs === 0 ||
    sheetMs > baseMs ||
    (sheetMs === baseMs && !baseCfg.timetable?.length && Boolean(sheetCfg.timetable?.length));

  return {
    ...baseCfg,
    activeSessionId: takeSheetCore
      ? sheetCfg.activeSessionId || baseCfg.activeSessionId
      : baseCfg.activeSessionId || sheetCfg.activeSessionId,
    sessions: takeSheetCore
      ? sheetCfg.sessions?.length
        ? sheetCfg.sessions
        : baseCfg.sessions
      : baseCfg.sessions?.length
      ? baseCfg.sessions
      : sheetCfg.sessions,
    subjects: takeSheetCore
      ? sheetCfg.subjects?.length
        ? sheetCfg.subjects
        : baseCfg.subjects
      : baseCfg.subjects?.length
      ? baseCfg.subjects
      : sheetCfg.subjects,
    periodSets: takeSheetCore
      ? sheetCfg.periodSets?.length
        ? sheetCfg.periodSets
        : baseCfg.periodSets
      : baseCfg.periodSets?.length
      ? baseCfg.periodSets
      : sheetCfg.periodSets,
    sections: takeSheetCore
      ? sheetCfg.sections?.length
        ? sheetCfg.sections
        : baseCfg.sections
      : baseCfg.sections?.length
      ? baseCfg.sections
      : sheetCfg.sections,
    timetable: takeSheetCore
      ? sheetCfg.timetable?.length
        ? sheetCfg.timetable
        : baseCfg.timetable
      : baseCfg.timetable,
    substitutions: takeSheetCore
      ? sheetCfg.substitutions?.length
        ? sheetCfg.substitutions
        : baseCfg.substitutions
      : baseCfg.substitutions,
    disabledClassKeys: takeSheetCore
      ? sheetCfg.disabledClassKeys?.length
        ? sheetCfg.disabledClassKeys
        : baseCfg.disabledClassKeys
      : baseCfg.disabledClassKeys,
    studentOverrides: takeSheetCore
      ? sheetCfg.studentOverrides && Object.keys(sheetCfg.studentOverrides).length > 0
        ? sheetCfg.studentOverrides
        : baseCfg.studentOverrides
      : baseCfg.studentOverrides,
    promotionLogs: takeSheetCore
      ? sheetCfg.promotionLogs?.length
        ? sheetCfg.promotionLogs
        : baseCfg.promotionLogs
      : baseCfg.promotionLogs,
    updatedAt: takeSheetCore
      ? sheetCfg.updatedAt || baseCfg.updatedAt
      : baseCfg.updatedAt || sheetCfg.updatedAt,
    updatedBy: takeSheetCore
      ? sheetCfg.updatedBy || baseCfg.updatedBy
      : baseCfg.updatedBy || sheetCfg.updatedBy,
    teacherProposals: Array.from(propMap.values()),
    teacherAssignments: Array.from(assignMap.values()),
  };
};

export const WEEKDAYS: WeekdayKey[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

export const WEEKDAY_LABELS_HI: Record<WeekdayKey, string> = {
  Monday: 'सोमवार',
  Tuesday: 'मंगलवार',
  Wednesday: 'बुधवार',
  Thursday: 'गुरुवार',
  Friday: 'शुक्रवार',
  Saturday: 'शनिवार',
};

export const CLASS_MATCH_ALIASES: Record<string, string[]> = {
  C1: ['c1', 'play', 'play group', 'playgroup', 'play class'],
  C2: ['c2', 'm1', 'nursery', 'nur', 'nursery (m1)'],
  C3: ['c3', 'm2', 'lkg', 'l.k.g', 'lkg (m2)'],
  C4: ['c4', 'm3', 'ukg', 'u.k.g', 'ukg (m3)'],
  C5: ['c5', '1st', 'class 1', 'class 1st', '1', 'कक्षा 1'],
  C6: ['c6', '2nd', 'class 2', 'class 2nd', '2', 'कक्षा 2'],
  C7: ['c7', '3rd', 'class 3', 'class 3rd', '3', 'कक्षा 3'],
  C8: ['c8', '4th', 'class 4', 'class 4th', '4', 'कक्षा 4'],
  C9: ['c9', '5th', 'class 5', 'class 5th', '5', 'कक्षा 5'],
  C10: ['c10', '6th', 'class 6', 'class 6th', '6', 'कक्षा 6'],
  C11: ['c11', '7th', 'class 7', 'class 7th', '7', 'कक्षा 7'],
  C12: ['c12', '8th', 'class 8', 'class 8th', '8', 'कक्षा 8'],
};

export const normalizeClassToCanonicalKey = (classVal?: string | null): string => {
  const raw = String(classVal || '').trim();
  if (!raw) return '';
  const low = raw.toLowerCase().replace(/\s+/g, ' ');
  for (const [canon, aliases] of Object.entries(CLASS_MATCH_ALIASES)) {
    if (aliases.includes(low)) return canon;
  }
  return raw.toUpperCase();
};

export const isClassDisabledForSchool = (
  classVal?: string | null,
  disabledClassKeys?: string[]
): boolean => {
  if (!Array.isArray(disabledClassKeys) || disabledClassKeys.length === 0) return false;
  const raw = String(classVal || '').trim();
  if (!raw) return false;
  const targetCanon = normalizeClassToCanonicalKey(raw);
  const targetLow = raw.toLowerCase();
  return disabledClassKeys.some((dk) => {
    const clean = String(dk || '').trim();
    if (!clean) return false;
    return (
      clean.toLowerCase() === targetLow ||
      normalizeClassToCanonicalKey(clean) === targetCanon
    );
  });
};

export const isDeletedSchoolClass = (classVal?: string | null): boolean => {
  // Retained as backward-compatible wrapper reading current local config's disabledClassKeys
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ACADEMICS_CONFIG_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      return isClassDisabledForSchool(classVal, parsed?.disabledClassKeys);
    }
  } catch {}
  return false;
};

export const STANDARD_CLASS_ORDER: string[] = [
  'C1',
  'C2',
  'C3',
  'C4',
  'C5',
  'C6',
  'C7',
  'C8',
  'C9',
  'C10',
  'C11',
  'C12',
];

export const DEFAULT_ACADEMIC_SESSIONS: AcademicSession[] = [
  {
    id: '2025-26',
    name: 'Session 2025-26',
    startDate: '2025-04-01',
    endDate: '2026-03-31',
    isActive: false,
  },
  {
    id: '2026-27',
    name: 'Session 2026-27',
    startDate: '2026-04-01',
    endDate: '2027-03-31',
    isActive: true,
  },
];

export const DEFAULT_ACADEMIC_SUBJECTS: AcademicSubject[] = [
  { id: 'sub_hindi', name: 'Hindi', code: 'HIN', colorHex: '#e11d48' },
  { id: 'sub_hin_grammar', name: 'Hindi Grammar', code: 'HGR', colorHex: '#be123c' },
  { id: 'sub_english', name: 'English', code: 'ENG', colorHex: '#2563eb' },
  { id: 'sub_eng_grammar', name: 'English Grammar', code: 'EGR', colorHex: '#1d4ed8' },
  { id: 'sub_math', name: 'Mathematics', code: 'MATH', colorHex: '#7c3aed' },
  { id: 'sub_science', name: 'Science', code: 'SCI', colorHex: '#059669' },
  { id: 'sub_evs', name: 'EVS', code: 'EVS', colorHex: '#0d9488' },
  { id: 'sub_sst', name: 'Social Science (SST)', code: 'SST', colorHex: '#0284c7' },
  { id: 'sub_urdu', name: 'Urdu / Arabic', code: 'URD', colorHex: '#b45309' },
  { id: 'sub_computer', name: 'Computer', code: 'CMP', colorHex: '#4f46e5' },
  { id: 'sub_gk', name: 'GK / Moral Education', code: 'GK', colorHex: '#d97706' },
  { id: 'sub_art', name: 'Drawing / Art', code: 'ART', isElective: true, colorHex: '#db2777' },
  { id: 'sub_sanskrit', name: 'Sanskrit', code: 'SAN', isElective: true, colorHex: '#ea580c' },
  { id: 'sub_pe', name: 'PT & Conversation', code: 'PT', isElective: true, colorHex: '#16a34a' },
];

export const DEFAULT_PERIOD_SLOTS: PeriodSlot[] = [
  { id: 'p1', periodNumber: 1, label: 'Period 1', startTime: '08:00', endTime: '08:40' },
  { id: 'p2', periodNumber: 2, label: 'Period 2', startTime: '08:40', endTime: '09:20' },
  { id: 'p3', periodNumber: 3, label: 'Period 3', startTime: '09:20', endTime: '10:00' },
  { id: 'p4', periodNumber: 4, label: 'Period 4', startTime: '10:00', endTime: '10:40' },
  { id: 'lunch', periodNumber: 0, label: 'Lunch Break', startTime: '10:40', endTime: '11:05', isBreak: true },
  { id: 'p5', periodNumber: 5, label: 'Period 5', startTime: '11:05', endTime: '11:45' },
  { id: 'p6', periodNumber: 6, label: 'Period 6', startTime: '11:45', endTime: '12:25' },
  { id: 'p7', periodNumber: 7, label: 'Period 7', startTime: '12:25', endTime: '13:05' },
  { id: 'p8', periodNumber: 8, label: 'Period 8', startTime: '13:05', endTime: '13:45' },
];

export const DEFAULT_PERIOD_SETS: PeriodSetConfig[] = [
  {
    id: 'pset_morning',
    name: 'Morning Regular Shift (08:00 AM – 01:45 PM)',
    assignedClassKeys: ['ALL'],
    slots: DEFAULT_PERIOD_SLOTS,
  },
  {
    id: 'pset_winter',
    name: 'Winter Shift (09:00 AM – 02:30 PM)',
    assignedClassKeys: [],
    slots: [
      { id: 'wp1', periodNumber: 1, label: 'Period 1', startTime: '09:00', endTime: '09:40' },
      { id: 'wp2', periodNumber: 2, label: 'Period 2', startTime: '09:40', endTime: '10:20' },
      { id: 'wp3', periodNumber: 3, label: 'Period 3', startTime: '10:20', endTime: '11:00' },
      { id: 'wp4', periodNumber: 4, label: 'Period 4', startTime: '11:00', endTime: '11:40' },
      { id: 'wlunch', periodNumber: 0, label: 'Lunch Break', startTime: '11:40', endTime: '12:05', isBreak: true },
      { id: 'wp5', periodNumber: 5, label: 'Period 5', startTime: '12:05', endTime: '12:45' },
      { id: 'wp6', periodNumber: 6, label: 'Period 6', startTime: '12:45', endTime: '13:25' },
      { id: 'wp7', periodNumber: 7, label: 'Period 7', startTime: '13:25', endTime: '14:00' },
      { id: 'wp8', periodNumber: 8, label: 'Period 8', startTime: '14:00', endTime: '14:30' },
    ],
  },
];

export const DEFAULT_CLASS_SECTIONS: ClassSectionConfig[] = STANDARD_CLASS_ORDER.map((classKey, idx) => ({
  id: `${classKey}::A`,
  classKey,
  sectionName: 'A',
  roomNumber: `Room ${idx + 1}`,
  classTeacherId: '',
  classTeacherName: '',
  subjectIds:
    idx <= 3
      ? ['sub_hindi', 'sub_english', 'sub_math', 'sub_evs', 'sub_gk', 'sub_art', 'sub_pe']
      : ['sub_hindi', 'sub_english', 'sub_math', 'sub_science', 'sub_evs', 'sub_sst', 'sub_computer', 'sub_gk'],
  subjectTeachers: {},
}));

export const DEFAULT_ACADEMICS_CONFIG: AcademicsConfigSnapshot = {
  sessions: DEFAULT_ACADEMIC_SESSIONS,
  activeSessionId: '2026-27',
  subjects: DEFAULT_ACADEMIC_SUBJECTS,
  sections: DEFAULT_CLASS_SECTIONS,
  periodSets: DEFAULT_PERIOD_SETS,
  timetable: [],
  substitutions: [],
  studentOverrides: {},
  promotionLogs: [],
  teacherProposals: [],
  teacherAssignments: [],
};

let cachedAcademicsConfig: AcademicsConfigSnapshot | null = null;

export const normalizeTeacherAssignments = (raw: any): ManagerTeacherAssignment[] => {
  if (!Array.isArray(raw)) return [];
  const out: ManagerTeacherAssignment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    const title = String(item.title || '').trim();
    if (!id || !title) continue;
    const targetTeacherIds = Array.isArray(item.targetTeacherIds)
      ? item.targetTeacherIds.map((x: any) => String(x || '').trim()).filter(Boolean)
      : ['ALL'];
    const rawSubs = item.submissions && typeof item.submissions === 'object' ? item.submissions : {};
    const subs: Record<string, TeacherAssignmentSubmission> = {};
    for (const [k, v] of Object.entries(rawSubs)) {
      if (!v || typeof v !== 'object') continue;
      const subObj = v as any;
      const tId = String(subObj.teacherId || k || '').trim();
      if (!tId) continue;
      const stRaw = String(subObj.status || 'assigned').toLowerCase();
      const status: TeacherAssignmentSubmission['status'] =
        stRaw === 'submitted' || stRaw === 'verified' || stRaw === 'revision' || stRaw === 'waived'
          ? stRaw
          : 'assigned';
      subs[tId.toLowerCase()] = {
        teacherId: tId,
        teacherName: String(subObj.teacherName || '').trim(),
        status,
        note: subObj.note ? String(subObj.note).trim() : '',
        submittedAt: subObj.submittedAt ? String(subObj.submittedAt).trim() : '',
        verifiedBy: subObj.verifiedBy ? String(subObj.verifiedBy).trim() : '',
        verifiedAt: subObj.verifiedAt ? String(subObj.verifiedAt).trim() : '',
        managerFeedback: subObj.managerFeedback ? String(subObj.managerFeedback).trim() : '',
        waivedReason: subObj.waivedReason ? String(subObj.waivedReason).trim() : '',
        waivedBy: subObj.waivedBy ? String(subObj.waivedBy).trim() : '',
        waivedAt: subObj.waivedAt ? String(subObj.waivedAt).trim() : '',
      };
    }
    out.push({
      id,
      sessionId: String(item.sessionId || '2026-27').trim(),
      title,
      description: item.description ? String(item.description).trim() : '',
      category: (item.category || 'custom') as ManagerTeacherAssignment['category'],
      priority: item.priority === 'urgent' ? 'urgent' : 'normal',
      dueDate: item.dueDate ? String(item.dueDate).trim() : '',
      dueLabel: item.dueLabel ? String(item.dueLabel).trim() : '',
      targetTeacherIds: targetTeacherIds.length > 0 ? targetTeacherIds : ['ALL'],
      createdBy: String(item.createdBy || 'Manager').trim(),
      createdAt: String(item.createdAt || '').trim(),
      isClosed: Boolean(item.isClosed),
      closedReason: item.closedReason ? String(item.closedReason).trim() : '',
      closedBy: item.closedBy ? String(item.closedBy).trim() : '',
      closedAt: item.closedAt ? String(item.closedAt).trim() : '',
      submissions: subs,
    });
  }
  return out;
};

export const normalizeTeacherProposals = (raw: any): TeacherPeriodProposal[] => {
  if (!Array.isArray(raw)) return [];
  const validDays = new Set<string>(WEEKDAYS);
  const out: TeacherPeriodProposal[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    const teacherId = String(item.teacherId || '').trim();
    const periodId = String(item.periodId || '').trim();
    if (!id || !teacherId || !periodId) continue;
    const classKeys = Array.isArray(item.classKeys)
      ? item.classKeys.map((c: any) => String(c || '').trim()).filter(Boolean)
      : item.classKey
      ? [String(item.classKey).trim()]
      : [];
    const days = Array.isArray(item.days)
      ? (item.days.map((d: any) => String(d || '').trim()).filter((d: string) => validDays.has(d)) as WeekdayKey[])
      : [...WEEKDAYS];
    const statusRaw = String(item.status || 'pending').toLowerCase();
    const status: TeacherPeriodProposal['status'] =
      statusRaw === 'approved' ? 'approved' : statusRaw === 'rejected' ? 'rejected' : 'pending';
    const proposalScope: 'self' | 'class_teacher' | undefined =
      item.proposalScope === 'class_teacher'
        ? 'class_teacher'
        : item.proposalScope === 'self'
        ? 'self'
        : undefined;
    out.push({
      id,
      sessionId: String(item.sessionId || '2026-27').trim(),
      teacherId,
      teacherName: String(item.teacherName || '').trim(),
      periodId,
      periodLabel: String(item.periodLabel || periodId).trim(),
      classKeys,
      sectionName: String(item.sectionName || 'A').trim() || 'A',
      subjectId: String(item.subjectId || '').trim(),
      subjectName: String(item.subjectName || '').trim(),
      days: days.length > 0 ? days : [...WEEKDAYS],
      roomNumber: item.roomNumber ? String(item.roomNumber).trim() : '',
      note: item.note ? String(item.note).trim() : '',
      status,
      managerNote: item.managerNote ? String(item.managerNote).trim() : '',
      submittedAt: String(item.submittedAt || '').trim(),
      verifiedBy: item.verifiedBy ? String(item.verifiedBy).trim() : '',
      verifiedAt: item.verifiedAt ? String(item.verifiedAt).trim() : '',
      ...(proposalScope ? { proposalScope } : {}),
      ...(item.submittedById ? { submittedById: String(item.submittedById).trim() } : {}),
      ...(item.submittedByName ? { submittedByName: String(item.submittedByName).trim() } : {}),
      ...(Array.isArray(item.classSubjectIds)
        ? { classSubjectIds: item.classSubjectIds.map((x: any) => String(x || '').trim()).filter(Boolean) }
        : {}),
      ...(item.classSubjectTeachers && typeof item.classSubjectTeachers === 'object'
        ? { classSubjectTeachers: { ...item.classSubjectTeachers } }
        : {}),
      ...(item.classSubjectWeeklyPeriods && typeof item.classSubjectWeeklyPeriods === 'object'
        ? { classSubjectWeeklyPeriods: { ...item.classSubjectWeeklyPeriods } }
        : {}),
    });
  }
  return out;
};

export const normalizeAcademicsConfig = (raw: any): AcademicsConfigSnapshot => {
  const base = raw && typeof raw === 'object' ? raw : {};
  const sessions: AcademicSession[] =
    Array.isArray(base.sessions) && base.sessions.length > 0
      ? base.sessions
      : DEFAULT_ACADEMIC_SESSIONS;
  const activeSession =
    sessions.find((s) => s.id === base.activeSessionId) ||
    sessions.find((s) => s.isActive) ||
    sessions[0];

  const normalizedSubjects: AcademicSubject[] =
    Array.isArray(base.subjects) && base.subjects.length > 0
      ? base.subjects.map((sub: AcademicSubject) => {
          if (
            sub &&
            sub.id === 'sub_pe' &&
            /^(games\s*\/\s*pt|pt|conversation)$/i.test(String(sub.name || '').trim())
          ) {
            return { ...sub, name: 'PT & Conversation' };
          }
          if (
            sub &&
            sub.id === 'sub_evs' &&
            /^evs\s*\/\s*social\s*science$/i.test(String(sub.name || '').trim())
          ) {
            return { ...sub, name: 'EVS', code: 'EVS' };
          }
          return sub;
        })
      : DEFAULT_ACADEMIC_SUBJECTS;

  const finalSubjects: AcademicSubject[] = [...normalizedSubjects];
  if (
    !finalSubjects.some(
      (s) => s.id === 'sub_sst' || /^(sst|social\s*science|social\s*studies)/i.test(String(s.name || '').trim())
    )
  ) {
    const evsIdx = finalSubjects.findIndex((s) => s.id === 'sub_evs');
    const sstObj: AcademicSubject = { id: 'sub_sst', name: 'Social Science (SST)', code: 'SST', colorHex: '#0284c7' };
    if (evsIdx >= 0) {
      finalSubjects.splice(evsIdx + 1, 0, sstObj);
    } else {
      finalSubjects.push(sstObj);
    }
  }

  const disabledClassKeys: string[] = Array.isArray(base.disabledClassKeys)
    ? Array.from(
        new Set(
          base.disabledClassKeys
            .map((ck: any) => normalizeClassToCanonicalKey(String(ck || '').trim()))
            .filter(Boolean)
        )
      )
    : [];

  const rawSections: ClassSectionConfig[] =
    Array.isArray(base.sections) && base.sections.length > 0
      ? base.sections
      : DEFAULT_CLASS_SECTIONS;

  const rawPeriodSets: PeriodSetConfig[] =
    Array.isArray(base.periodSets) && base.periodSets.length > 0
      ? base.periodSets
      : DEFAULT_PERIOD_SETS;

  return {
    sessions: sessions.map((s) => ({ ...s, isActive: s.id === activeSession.id })),
    activeSessionId: activeSession.id,
    subjects: finalSubjects,
    sections: rawSections.length > 0 ? rawSections : DEFAULT_CLASS_SECTIONS,
    periodSets: rawPeriodSets,
    timetable: Array.isArray(base.timetable) ? base.timetable : [],
    substitutions: Array.isArray(base.substitutions) ? base.substitutions : [],
    studentOverrides:
      base.studentOverrides && typeof base.studentOverrides === 'object'
        ? base.studentOverrides
        : {},
    promotionLogs: Array.isArray(base.promotionLogs) ? base.promotionLogs : [],
    teacherProposals: normalizeTeacherProposals(base.teacherProposals),
    teacherAssignments: normalizeTeacherAssignments(base.teacherAssignments),
    disabledClassKeys,
    updatedAt: base.updatedAt ? String(base.updatedAt) : undefined,
    updatedBy: base.updatedBy ? String(base.updatedBy) : undefined,
  };
};

export const loadLocalAcademicsConfig = (): AcademicsConfigSnapshot => {
  if (cachedAcademicsConfig) return cachedAcademicsConfig;
  try {
    const raw = localStorage.getItem(ACADEMICS_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = normalizeAcademicsConfig(JSON.parse(raw));
      cachedAcademicsConfig = parsed;
      return parsed;
    }
  } catch {}
  return DEFAULT_ACADEMICS_CONFIG;
};

export const saveLocalAcademicsConfig = (cfg: AcademicsConfigSnapshot): AcademicsConfigSnapshot => {
  const normalized = normalizeAcademicsConfig(cfg);
  cachedAcademicsConfig = normalized;
  try {
    saveToPhoneMemory(ACADEMICS_CONFIG_STORAGE_KEY, normalized);
    window.dispatchEvent(new CustomEvent(ACADEMICS_UPDATED_EVENT, { detail: normalized }));
  } catch {}
  return normalized;
};

export const invalidateAcademicsCache = () => {
  cachedAcademicsConfig = null;
};

export const fetchAcademicsConfigFromServer = async (
  forceRefresh = false
): Promise<AcademicsConfigSnapshot> => {
  const local = loadLocalAcademicsConfig();
  if (!forceRefresh && cachedAcademicsConfig) {
    return cachedAcademicsConfig;
  }
  const activeUrl = (getAppsScriptUrl() || '').trim();
  let serverCfg: AcademicsConfigSnapshot | null = null;
  let serverSheetSynced = false;
  let serverSheetSyncStatus: AcademicsSheetSyncStatus['status'] | '' = '';
  let serverSupabaseSynced = false;
  let serverStorageSource = '';
  try {
    const res = await fetch(
      forceRefresh ? '/api/academics-config?refresh=1' : '/api/academics-config',
      {
        headers: activeUrl ? { 'x-apps-script-url': activeUrl } : undefined,
        signal: AbortSignal.timeout(18000),
      }
    );
    if (res.ok) {
      const data = await res.json();
      if (data?.config) {
        serverCfg = normalizeAcademicsConfig(data.config);
        serverSheetSynced = Boolean(data.sheetSynced);
        serverSheetSyncStatus = data?.sheetSyncState?.status || '';
        serverSupabaseSynced = Boolean(data?.supabaseState?.synced);
        serverStorageSource = String(data?.storageSource || '');
      }
    }
  } catch {}

  const serverHasUnsyncedChanges =
    Boolean(serverCfg) &&
    (serverSheetSyncStatus === 'queued' ||
      serverSheetSyncStatus === 'syncing' ||
      serverSheetSyncStatus === 'error');

  // If Supabase served live config (primary source of truth), never overwrite with stale Google Sheet
  if (serverCfg && (serverHasUnsyncedChanges || serverSupabaseSynced || serverStorageSource === 'supabase')) {
    return saveLocalAcademicsConfig(serverCfg);
  }

  const schoolCfgForSheet = getSchoolConfig();
  const blockDirectSheetFallback =
    schoolCfgForSheet.schoolCode.toUpperCase().startsWith('DEMO') ||
    (schoolCfgForSheet.cleanTemplate && !schoolCfgForSheet.defaultScriptUrl);

  if (!blockDirectSheetFallback && (!serverCfg || (forceRefresh && !serverSheetSynced)) && activeUrl) {
    try {
      const directRes = await directGetFromSheet('getAcademicsConfig', activeUrl);
      if (directRes.ok && directRes.json?.config) {
        const directCfg = normalizeAcademicsConfig(directRes.json.config);
        const baseForMerge = serverCfg || (local.updatedAt ? local : null);
        return saveLocalAcademicsConfig(
          baseForMerge ? mergeAcademicsConfigsSafely(baseForMerge, directCfg) : directCfg
        );
      }
    } catch {}
  }
  if (serverCfg) {
    return saveLocalAcademicsConfig(serverCfg);
  }
  return local;
};

export const syncAcademicsConfigFromSheetWithStatus = async (): Promise<{
  sheetSynced: boolean;
  supabaseSynced?: boolean;
  storageSource?: string;
  config: AcademicsConfigSnapshot;
}> => {
  invalidateAcademicsCache();
  const local = loadLocalAcademicsConfig();
  const activeUrl = (getAppsScriptUrl() || '').trim();
  let serverCfg: AcademicsConfigSnapshot | null = null;
  let serverSheetSyncStatus: AcademicsSheetSyncStatus['status'] | '' = '';
  try {
    const res = await fetch('/api/academics-config?refresh=1', {
      headers: activeUrl ? { 'x-apps-script-url': activeUrl } : undefined,
      signal: AbortSignal.timeout(18000),
    });
    if (res.ok) {
      const data = await res.json();
      serverSheetSyncStatus = data?.sheetSyncState?.status || '';
      if (data?.config) {
        serverCfg = saveLocalAcademicsConfig(data.config);
      }
      if (data?.supabaseState?.synced && serverCfg) {
        return {
          sheetSynced: Boolean(data?.sheetSynced),
          supabaseSynced: true,
          storageSource: String(data?.storageSource || 'supabase'),
          config: serverCfg,
        };
      }
      if (data?.sheetSynced && serverCfg) {
        return { sheetSynced: true, supabaseSynced: false, config: serverCfg };
      }
    }
  } catch {}

  const serverHasUnsyncedChanges =
    Boolean(serverCfg) &&
    (serverSheetSyncStatus === 'queued' ||
      serverSheetSyncStatus === 'syncing' ||
      serverSheetSyncStatus === 'error');
  if (serverCfg && serverHasUnsyncedChanges) {
    return { sheetSynced: false, config: serverCfg };
  }

  const schoolCfgSync = getSchoolConfig();
  const blockDirectSheetFallback =
    schoolCfgSync.schoolCode.toUpperCase().startsWith('DEMO') ||
    (schoolCfgSync.cleanTemplate && !schoolCfgSync.defaultScriptUrl);

  if (!blockDirectSheetFallback && activeUrl) {
    try {
      const directRes = await directGetFromSheet('getAcademicsConfig', activeUrl);
      if (directRes.ok && directRes.json?.config) {
        const directCfg = normalizeAcademicsConfig(directRes.json.config);
        const baseForMerge = serverCfg || (local.updatedAt ? local : null);
        const resolvedCfg = saveLocalAcademicsConfig(
          baseForMerge ? mergeAcademicsConfigsSafely(baseForMerge, directCfg) : directCfg
        );
        return { sheetSynced: true, config: resolvedCfg };
      }
    } catch {}
  }

  return { sheetSynced: false, config: serverCfg || local };
};

export interface AcademicsSheetSyncStatus {
  status: 'idle' | 'queued' | 'syncing' | 'synced' | 'error';
  pendingCount: number;
  lastSyncedAt?: string;
  error?: string;
}

export interface AcademicsSupabaseSyncStatus {
  configured: boolean;
  synced: boolean;
  lastSyncedAt?: string;
  error?: string;
}

export const fetchAcademicsSyncBundleStatus = async (): Promise<{
  sheetSyncState: AcademicsSheetSyncStatus | null;
  supabaseState: AcademicsSupabaseSyncStatus | null;
}> => {
  try {
    const res = await fetch('/api/academics-config/sync-status', {
      credentials: 'include',
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const json = await res.json();
      return {
        sheetSyncState: json?.sheetSyncState || null,
        supabaseState: json?.supabaseState || null,
      };
    }
  } catch {}
  return { sheetSyncState: null, supabaseState: null };
};

export const fetchAcademicsSheetSyncStatus = async (): Promise<AcademicsSheetSyncStatus | null> => {
  const bundle = await fetchAcademicsSyncBundleStatus();
  return bundle.sheetSyncState;
};

export const flushAcademicsToSheetNow = async (): Promise<{
  sheetSynced: boolean;
  sheetError?: string;
  sheetSyncState?: AcademicsSheetSyncStatus;
  supabaseSynced?: boolean;
  supabaseError?: string;
  supabaseState?: AcademicsSupabaseSyncStatus;
}> => {
  try {
    const res = await fetch('/api/academics-config/flush', {
      method: 'POST',
      credentials: 'include',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify({ appsScriptUrl: (getAppsScriptUrl() || '').trim() }),
      signal: AbortSignal.timeout(25000),
    });
    if (res.ok) {
      const json = await res.json();
      return {
        sheetSynced: Boolean(json?.sheetSynced),
        sheetError: json?.sheetError,
        sheetSyncState: json?.sheetSyncState,
        supabaseSynced: Boolean(json?.supabaseSynced),
        supabaseError: json?.supabaseError,
        supabaseState: json?.supabaseState,
      };
    }
  } catch (e: any) {
    return { sheetSynced: false, sheetError: e?.message || 'Flush failed' };
  }
  return { sheetSynced: false, sheetError: 'Server flush unavailable' };
};

export const saveAcademicsConfigToServer = async (
  nextConfig: AcademicsConfigSnapshot,
  updatedBy = 'Manager',
  options?: {
    deletedAssignmentIds?: string[];
    deletedProposalIds?: string[];
    immediateSync?: boolean;
    clearAllProposals?: boolean;
  }
): Promise<{
  success: boolean;
  serverOk?: boolean;
  supabaseSynced?: boolean;
  supabaseError?: string;
  supabaseState?: AcademicsSupabaseSyncStatus;
  sheetSynced: boolean;
  sheetQueued?: boolean;
  sheetError?: string;
  sheetSyncState?: AcademicsSheetSyncStatus;
  config: AcademicsConfigSnapshot;
}> => {
  const activeUrl = (getAppsScriptUrl() || '').trim();
  const payloadConfig: AcademicsConfigSnapshot = normalizeAcademicsConfig({
    ...nextConfig,
    updatedAt: getLocalTimestamp(),
    updatedBy,
  });
  const savedLocal = saveLocalAcademicsConfig(payloadConfig);

  const syncRes = await dualSyncWriteToSheet({
    apiPath: '/api/academics-config',
    apiBody: {
      config: payloadConfig,
      deletedAssignmentIds: options?.deletedAssignmentIds,
      deletedProposalIds: options?.deletedProposalIds,
      immediateSync: options?.immediateSync === true,
      clearAllProposals: options?.clearAllProposals === true,
    },
    directPayload: {
      action: 'saveAcademicsConfig',
      config: payloadConfig,
      deletedAssignmentIds: options?.deletedAssignmentIds,
      deletedProposalIds: options?.deletedProposalIds,
      clearAllProposals: options?.clearAllProposals === true,
    },
    overrideUrl: activeUrl,
    extraHeaders: getStaffAuthHeaders(false),
  });

  const resolvedCfg = syncRes.data?.config
    ? saveLocalAcademicsConfig(syncRes.data.config)
    : savedLocal;

  realtimeSync.broadcastUpdate('academics', 'updateAcademicsConfig', {
    activeSessionId: resolvedCfg.activeSessionId,
  });

  return {
    success: Boolean(syncRes.serverOk || syncRes.sheetSynced || syncRes.data?.supabaseSynced),
    serverOk: Boolean(syncRes.serverOk),
    supabaseSynced: Boolean(syncRes.data?.supabaseSynced),
    supabaseError: syncRes.data?.supabaseError,
    supabaseState: syncRes.data?.supabaseState,
    sheetSynced: syncRes.sheetSynced,
    sheetQueued: Boolean(syncRes.data?.sheetQueued),
    sheetError: syncRes.sheetError || syncRes.data?.sheetSyncState?.error,
    sheetSyncState: syncRes.data?.sheetSyncState,
    config: resolvedCfg,
  };
};

export const getTodayWeekdayKey = (): WeekdayKey => {
  const dayIndex = new Date().getDay(); // 0=Sun, 1=Mon, ... 6=Sat
  const map: Record<number, WeekdayKey> = {
    0: 'Monday',
    1: 'Monday',
    2: 'Tuesday',
    3: 'Wednesday',
    4: 'Thursday',
    5: 'Friday',
    6: 'Saturday',
  };
  return map[dayIndex] || 'Monday';
};

export const getNextClassSuggestion = (
  currentClassKey: string,
  orderedKeys: string[] = STANDARD_CLASS_ORDER
): string => {
  const clean = String(currentClassKey || '').trim();
  const idx = orderedKeys.findIndex((k) => k.toLowerCase() === clean.toLowerCase());
  if (idx >= 0 && idx < orderedKeys.length - 1) {
    return orderedKeys[idx + 1];
  }
  if (idx === orderedKeys.length - 1) {
    return 'Passout / Alumni';
  }
  return clean;
};

export const resolveStudentClassAndSection = (
  student: Student,
  overrides?: Record<string, StudentAcademicOverride>
): { classKey: string; sectionName: string; status: string } => {
  const idKey = String(student.Student_ID || '').trim().toLowerCase();
  const ov = overrides && idKey ? overrides[idKey] : undefined;
  const classKey = String(ov?.classKey || student.Class || '').trim();
  const sectionName = String(ov?.sectionName || (student as any).Section || 'A').trim() || 'A';
  const status = ov?.status || 'Active';
  return { classKey, sectionName, status };
};

export const applyAcademicOverridesToStudents = (
  students: Student[],
  overrides?: Record<string, StudentAcademicOverride>
): Student[] => {
  if (!overrides || Object.keys(overrides).length === 0) return students;
  return students.map((st) => {
    const idKey = String(st.Student_ID || '').trim().toLowerCase();
    const ov = idKey ? overrides[idKey] : undefined;
    if (!ov) return st;
    return {
      ...st,
      Class: ov.classKey || st.Class,
      Section: ov.sectionName || (st as any).Section || 'A',
      Academic_Session: ov.sessionId || (st as any).Academic_Session,
      Academic_Status: ov.status || 'Active',
    };
  });
};

export const getPeriodSetForClass = (
  config: AcademicsConfigSnapshot,
  classKey: string
): PeriodSetConfig => {
  const clean = String(classKey || '').trim().toLowerCase();
  const specific = config.periodSets.find((ps) =>
    ps.assignedClassKeys.some((k) => k.trim().toLowerCase() === clean)
  );
  if (specific) return specific;
  const fallbackAll = config.periodSets.find((ps) =>
    ps.assignedClassKeys.some((k) => k.trim().toUpperCase() === 'ALL')
  );
  return fallbackAll || config.periodSets[0] || DEFAULT_PERIOD_SETS[0];
};

const normSubjMatchToken = (subjectId?: string, subjectName?: string): string => {
  const nameClean = String(subjectName || '').trim().toLowerCase();
  if (nameClean) return nameClean.replace(/\s+/g, ' ');
  return String(subjectId || '').trim().toLowerCase();
};

const toTargetKey = (classKey: string, sectionName: string): string =>
  `${String(classKey || '').trim().toLowerCase()}::${String(sectionName || 'A').trim().toLowerCase()}`;

export const isCombinedPeerSlot = (
  entry: TimetableEntry,
  target: {
    classKey: string;
    sectionName: string;
    teacherId?: string;
    subjectId?: string;
    subjectName?: string;
    combinedWith?: string[];
  }
): boolean => {
  const entryTarget = toTargetKey(entry.classKey, entry.sectionName);
  const selfTarget = toTargetKey(target.classKey, target.sectionName);
  if (entryTarget === selfTarget) return false;

  const tId = String(target.teacherId || '').trim().toLowerCase();
  const eTId = String(entry.teacherId || '').trim().toLowerCase();
  if (!tId || !eTId || tId !== eTId) return false;

  const targetCombinedSet = new Set(
    (target.combinedWith || []).map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)
  );
  const entryCombinedSet = new Set(
    (entry.combinedWith || []).map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)
  );
  if (targetCombinedSet.has(entryTarget) || entryCombinedSet.has(selfTarget)) {
    return true;
  }

  // Same teacher + same subject at the exact same slot is treated as a combined class seamlessly
  // (works even after Google Sheet reloads that do not store an explicit Combined_With column)
  const targetSubId = String(target.subjectId || '').trim().toLowerCase();
  const entrySubId = String(entry.subjectId || '').trim().toLowerCase();
  if (targetSubId && entrySubId && targetSubId === entrySubId) return true;

  const targetSubName = normSubjMatchToken(target.subjectId, target.subjectName);
  const entrySubName = normSubjMatchToken(entry.subjectId, entry.subjectName);
  return Boolean(targetSubName && entrySubName && targetSubName === entrySubName);
};

export const getCombinedPeerTargets = (
  timetable: TimetableEntry[],
  cell?: TimetableEntry | null
): TimetableEntry[] => {
  if (!cell || !cell.teacherId) return [];
  return timetable.filter(
    (other) =>
      other.sessionId === cell.sessionId &&
      other.day === cell.day &&
      other.periodId === cell.periodId &&
      isCombinedPeerSlot(other, {
        classKey: cell.classKey,
        sectionName: cell.sectionName,
        teacherId: cell.teacherId,
        subjectId: cell.subjectId,
        subjectName: cell.subjectName,
        combinedWith: cell.combinedWith,
      })
  );
};

export const findTeacherConflictsAtSlot = (
  timetable: TimetableEntry[],
  params: {
    sessionId: string;
    day: WeekdayKey;
    periodId: string;
    teacherId: string;
    ignoreClassKey?: string;
    ignoreSectionName?: string;
    subjectId?: string;
    subjectName?: string;
    combinedWith?: string[];
  }
): TimetableEntry[] => {
  const tId = String(params.teacherId || '').trim().toLowerCase();
  if (!tId) return [];
  return timetable.filter((entry) => {
    if (entry.sessionId !== params.sessionId) return false;
    if (entry.day !== params.day || entry.periodId !== params.periodId) return false;
    if (String(entry.teacherId || '').trim().toLowerCase() !== tId) return false;
    if (
      params.ignoreClassKey &&
      params.ignoreSectionName &&
      entry.classKey.toLowerCase() === params.ignoreClassKey.toLowerCase() &&
      entry.sectionName.toLowerCase() === params.ignoreSectionName.toLowerCase()
    ) {
      return false;
    }
    if (
      params.ignoreClassKey &&
      params.ignoreSectionName &&
      isCombinedPeerSlot(entry, {
        classKey: params.ignoreClassKey,
        sectionName: params.ignoreSectionName,
        teacherId: params.teacherId,
        subjectId: params.subjectId,
        subjectName: params.subjectName,
        combinedWith: params.combinedWith,
      })
    ) {
      return false;
    }
    return true;
  });
};

export const isManagerDesignation = (user?: Partial<SchoolUser> | null): boolean => {
  if (!user) return false;
  const des = String(user.Designation || '').toLowerCase();
  const uid = String(user.User_ID || '').toLowerCase();
  const uname = String(user.Username || '').toLowerCase();
  return (
    /manager|admin|principal|director|प्रबंधक/.test(des) ||
    uid.startsWith('mgr') ||
    uname.startsWith('mgr')
  );
};

export const ensureCustomSubjectInList = (
  subjects: AcademicSubject[],
  rawName: string
): { subject: AcademicSubject; subjects: AcademicSubject[]; added: boolean } => {
  const cleanName = String(rawName || '').trim().replace(/\s+/g, ' ');
  const existing = subjects.find(
    (s) =>
      String(s.name || '').trim().toLowerCase() === cleanName.toLowerCase() ||
      (cleanName.length <= 5 && String(s.code || '').trim().toLowerCase() === cleanName.toLowerCase())
  );
  if (existing) {
    return { subject: existing, subjects, added: false };
  }
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 18);
  const words = cleanName.split(/\s+/).filter(Boolean);
  const derivedCode =
    words.length >= 2
      ? words
          .slice(0, 3)
          .map((w) => w.charAt(0).toUpperCase())
          .join('')
      : cleanName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() || 'SUB';
  const palette = ['#2563eb', '#0d9488', '#7c3aed', '#0284c7', '#e11d48', '#d97706', '#059669'];
  const created: AcademicSubject = {
    id: `sub_custom_${slug || 'x'}_${Date.now().toString(36).slice(-4)}`,
    name: cleanName,
    code: derivedCode,
    colorHex: palette[subjects.length % palette.length],
  };
  return {
    subject: created,
    subjects: [...subjects, created],
    added: true,
  };
};

export const getTeachersOnly = (users: SchoolUser[]): SchoolUser[] => {
  return users.filter((u) => {
    const des = String(u.Designation || '').toLowerCase();
    const isDriver = des.includes('driver') || des.includes('van') || des.includes('bus');
    return !isDriver;
  });
};

export const computeTeacherWorkloadMap = (
  timetable: TimetableEntry[],
  sessionId: string,
  teachers: SchoolUser[]
): Array<{
  teacher: SchoolUser;
  periodsPerWeek: number;
  classes: string[];
  subjects: string[];
  entries: TimetableEntry[];
}> => {
  const activeEntries = timetable.filter((e) => e.sessionId === sessionId);
  return teachers
    .map((teacher) => {
      const tId = String(teacher.User_ID || '').trim().toLowerCase();
      const tName = String(teacher.Name || '').trim().toLowerCase();
      const mine = activeEntries.filter((e) => {
        const eId = String(e.teacherId || '').trim().toLowerCase();
        const eName = String(e.teacherName || '').trim().toLowerCase();
        return (tId && eId === tId) || (tName && eName === tName);
      });
      const uniqueSlotKeys = new Set(mine.map((m) => `${m.day}::${m.periodId}`));
      const classes = Array.from(new Set(mine.map((m) => `${m.classKey}-${m.sectionName}`)));
      const subjects = Array.from(new Set(mine.map((m) => m.subjectName).filter(Boolean)));
      return {
        teacher,
        periodsPerWeek: uniqueSlotKeys.size,
        classes,
        subjects,
        entries: mine,
      };
    })
    .sort((a, b) => b.periodsPerWeek - a.periodsPerWeek);
};

export const findFreeAndBusyTeachersAtSlot = (
  timetable: TimetableEntry[],
  substitutions: TeacherSubstitution[],
  sessionId: string,
  day: WeekdayKey,
  periodId: string,
  dateYMD: string,
  teachers: SchoolUser[]
): {
  freeTeachers: SchoolUser[];
  busyTeachers: Array<{ teacher: SchoolUser; assignmentLabel: string }>;
} => {
  const freeTeachers: SchoolUser[] = [];
  const busyTeachers: Array<{ teacher: SchoolUser; assignmentLabel: string }> = [];

  for (const teacher of teachers) {
    const tId = String(teacher.User_ID || '').trim().toLowerCase();
    const regularList = timetable.filter(
      (e) =>
        e.sessionId === sessionId &&
        e.day === day &&
        e.periodId === periodId &&
        String(e.teacherId || '').trim().toLowerCase() === tId
    );
    const sub = substitutions.find(
      (s) =>
        s.sessionId === sessionId &&
        s.date === dateYMD &&
        s.periodId === periodId &&
        String(s.substituteTeacherId || '').trim().toLowerCase() === tId
    );
    if (sub) {
      busyTeachers.push({
        teacher,
        assignmentLabel: `Substitution: ${sub.classKey}-${sub.sectionName} (${sub.subjectName})`,
      });
    } else if (regularList.length > 0) {
      const first = regularList[0];
      const classLabel = regularList.map((r) => `${r.classKey}-${r.sectionName}`).join(' + ');
      busyTeachers.push({
        teacher,
        assignmentLabel: `${classLabel} (${first.subjectName})`,
      });
    } else {
      freeTeachers.push(teacher);
    }
  }

  return { freeTeachers, busyTeachers };
};

export const getCurrentTimeMinutesIST = (): number => {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const h = Number(parts.find((p) => p.type === 'hour')?.value || 0);
    const m = Number(parts.find((p) => p.type === 'minute')?.value || 0);
    return (h === 24 ? 0 : h) * 60 + m;
  } catch {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }
};

export const parseHHMMToMinutes = (hhmm: string): number => {
  const [h, m] = String(hhmm || '00:00').split(':').map((n) => Number(n) || 0);
  return h * 60 + m;
};

export const formatTime12Hr = (hhmm: string): string => {
  const [hRaw, mRaw] = String(hhmm || '08:00').split(':').map((n) => Number(n) || 0);
  const suffix = hRaw >= 12 ? 'PM' : 'AM';
  const h12 = hRaw % 12 === 0 ? 12 : hRaw % 12;
  return `${h12}:${String(mRaw).padStart(2, '0')} ${suffix}`;
};

export const getTodayDateString = (): string => getLocalDateYMD();

export const createPromotionLogId = (): string =>
  `promo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

export const createTeacherProposalId = (teacherId: string, periodId: string): string =>
  `prop_${String(teacherId || 't').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)}_${String(periodId || 'p')}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;

export const submitTeacherPeriodProposalsToServer = async (params: {
  sessionId: string;
  teacherId: string;
  teacherName: string;
  proposals: TeacherPeriodProposal[];
  proposalScope?: 'self' | 'class_teacher';
  targetClassKey?: string;
  targetSectionName?: string;
}): Promise<{
  success: boolean;
  sheetSynced: boolean;
  sheetError?: string;
  config: AcademicsConfigSnapshot;
}> => {
  const activeUrl = (getAppsScriptUrl() || '').trim();
  const normalizedList = normalizeTeacherProposals(params.proposals);
  const scope: 'self' | 'class_teacher' = params.proposalScope === 'class_teacher' ? 'class_teacher' : 'self';
  const targetClsLower = String(params.targetClassKey || '').trim().toLowerCase();
  const targetSecLower = String(params.targetSectionName || 'A').trim().toLowerCase() || 'a';

  const syncRes = await dualSyncWriteToSheet({
    apiPath: '/api/teacher-period-proposals',
    apiBody: {
      sessionId: params.sessionId,
      teacherId: params.teacherId,
      teacherName: params.teacherName,
      proposalScope: scope,
      targetClassKey: params.targetClassKey || '',
      targetSectionName: params.targetSectionName || 'A',
      proposals: normalizedList,
    },
    directPayload: {
      action: 'saveTeacherPeriodProposals',
      sessionId: params.sessionId,
      teacherId: params.teacherId,
      teacherName: params.teacherName,
      proposalScope: scope,
      targetClassKey: params.targetClassKey || '',
      targetSectionName: params.targetSectionName || 'A',
      proposals: normalizedList,
    },
    overrideUrl: activeUrl,
    extraHeaders: getStaffAuthHeaders(false),
  });

  const localCurrent = loadLocalAcademicsConfig();
  const tidLower = String(params.teacherId || '').trim().toLowerCase();
  const tNameLower = String(params.teacherName || '').trim().toLowerCase();
  const otherProposals = (localCurrent.teacherProposals || []).filter((p) => {
    if (p.sessionId !== params.sessionId) return true;
    const pScope = p.proposalScope === 'class_teacher' ? 'class_teacher' : 'self';
    if (scope === 'class_teacher') {
      if (pScope !== 'class_teacher') return true;
      const pSubId = String(p.submittedById || '').trim().toLowerCase();
      const pClasses = (p.classKeys || []).map((c) => c.trim().toLowerCase());
      const pSec = String(p.sectionName || 'A').trim().toLowerCase() || 'a';
      const matchesTarget = targetClsLower && pClasses.includes(targetClsLower) && pSec === targetSecLower;
      if (matchesTarget && (!pSubId || pSubId === tidLower)) return false;
      return true;
    }
    if (pScope === 'class_teacher') return true;
    const pTid = String(p.teacherId || '').trim().toLowerCase();
    const pName = String(p.teacherName || '').trim().toLowerCase();
    if (tidLower && pTid === tidLower) return false;
    if (!pTid && tNameLower && pName === tNameLower) return false;
    return true;
  });

  const nextConfig = syncRes.data?.config
    ? normalizeAcademicsConfig(syncRes.data.config)
    : normalizeAcademicsConfig({
        ...localCurrent,
        teacherProposals: [...otherProposals, ...normalizedList],
      });

  let finalSheetSynced = syncRes.sheetSynced;
  let finalSheetError = syncRes.sheetError;
  if (!finalSheetSynced && activeUrl) {
    const fallbackSave = await directPostToSheet(
      {
        action: 'saveAcademicsConfig',
        config: nextConfig,
      },
      activeUrl
    );
    if (fallbackSave.ok) {
      finalSheetSynced = true;
      finalSheetError = undefined;
    } else if (fallbackSave.error) {
      finalSheetError = fallbackSave.error;
    }
  }

  const savedLocal = saveLocalAcademicsConfig(nextConfig);
  realtimeSync.broadcastUpdate('academics', 'teacherProposalSubmitted', {
    teacherId: params.teacherId,
    sessionId: params.sessionId,
  });

  return {
    success: syncRes.serverOk || finalSheetSynced,
    sheetSynced: finalSheetSynced,
    sheetError: finalSheetError,
    config: savedLocal,
  };
};

export interface ProposalConflictDetail {
  type: 'other_proposal' | 'existing_timetable' | 'self_overlap';
  otherTeacherName: string;
  classKey: string;
  sectionName: string;
  day: WeekdayKey;
  periodId: string;
  subjectName: string;
}

export const detectProposalConflicts = (
  proposal: TeacherPeriodProposal,
  allProposals: TeacherPeriodProposal[],
  timetable: TimetableEntry[]
): ProposalConflictDetail[] => {
  const conflicts: ProposalConflictDetail[] = [];
  const pTid = String(proposal.teacherId || '').trim().toLowerCase();
  const pSec = String(proposal.sectionName || 'A').trim().toLowerCase();
  const pClassSet = new Set(proposal.classKeys.map((c) => c.trim().toLowerCase()));
  const pDaySet = new Set(proposal.days);
  const seenKeys = new Set<string>();

  // 1. Check against other active (non-rejected) proposals
  for (const other of allProposals) {
    if (other.id === proposal.id) continue;
    if (other.sessionId !== proposal.sessionId) continue;
    if (other.status === 'rejected') continue;
    if (other.periodId !== proposal.periodId) continue;

    const oTid = String(other.teacherId || '').trim().toLowerCase();
    const oSec = String(other.sectionName || 'A').trim().toLowerCase();
    const overlappingDays = other.days.filter((d) => pDaySet.has(d));
    if (overlappingDays.length === 0) continue;

    if (oTid === pTid) {
      // Same teacher in same period & same day -> check if different subject (non-combined double work)
      const sameSub =
        (other.subjectId && proposal.subjectId && other.subjectId === proposal.subjectId) ||
        normSubjMatchToken(other.subjectId, other.subjectName) ===
          normSubjMatchToken(proposal.subjectId, proposal.subjectName);
      if (!sameSub) {
        const d = overlappingDays[0];
        const key = `self::${other.id}::${d}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          conflicts.push({
            type: 'self_overlap',
            otherTeacherName: other.teacherName,
            classKey: other.classKeys[0] || '',
            sectionName: other.sectionName,
            day: d,
            periodId: proposal.periodId,
            subjectName: other.subjectName,
          });
        }
      }
      continue;
    }

    if (oSec !== pSec) continue;
    for (const oc of other.classKeys) {
      if (pClassSet.has(oc.trim().toLowerCase())) {
        const d = overlappingDays[0];
        const key = `prop::${other.id}::${oc.toLowerCase()}::${d}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          conflicts.push({
            type: 'other_proposal',
            otherTeacherName: other.teacherName,
            classKey: oc,
            sectionName: other.sectionName,
            day: d,
            periodId: proposal.periodId,
            subjectName: other.subjectName,
          });
        }
      }
    }
  }

  // 2. Check against existing Timetable entries belonging to a DIFFERENT teacher
  for (const tt of timetable) {
    if (tt.sessionId !== proposal.sessionId) continue;
    if (tt.periodId !== proposal.periodId) continue;
    if (!pDaySet.has(tt.day)) continue;
    if (String(tt.sectionName || 'A').trim().toLowerCase() !== pSec) continue;
    if (!pClassSet.has(String(tt.classKey || '').trim().toLowerCase())) continue;

    const ttTid = String(tt.teacherId || '').trim().toLowerCase();
    if (!ttTid || ttTid === pTid) continue;

    const key = `tt::${tt.classKey.toLowerCase()}::${tt.day}::${ttTid}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      conflicts.push({
        type: 'existing_timetable',
        otherTeacherName: tt.teacherName || 'Other Teacher',
        classKey: tt.classKey,
        sectionName: tt.sectionName,
        day: tt.day,
        periodId: tt.periodId,
        subjectName: tt.subjectName,
      });
    }
  }

  return conflicts;
};

export const applyTeacherProposalsToTimetableAndSections = (
  config: AcademicsConfigSnapshot,
  proposalIdsToApprove: string[],
  verifierName: string
): AcademicsConfigSnapshot => {
  const idSet = new Set(proposalIdsToApprove);
  const nowTs = getLocalTimestamp();
  const currentProposals = normalizeTeacherProposals(config.teacherProposals);
  const approvedList: TeacherPeriodProposal[] = [];

  const nextProposals = currentProposals.map((p) => {
    if (!idSet.has(p.id)) return p;
    const upd: TeacherPeriodProposal = {
      ...p,
      status: 'approved',
      managerNote: '',
      verifiedBy: verifierName,
      verifiedAt: nowTs,
    };
    approvedList.push(upd);
    return upd;
  });

  if (approvedList.length === 0) {
    return { ...config, teacherProposals: nextProposals };
  }

  // Track exact cell IDs to replace in timetable
  const replaceIds = new Set<string>();
  const generatedEntries: TimetableEntry[] = [];

  for (const prop of approvedList) {
    const cleanClasses = Array.from(new Set(prop.classKeys.map((c) => c.trim()).filter(Boolean)));
    const secName = String(prop.sectionName || 'A').trim() || 'A';
    const targetKeys = cleanClasses.map((ck) => `${ck}::${secName}`);

    for (const day of prop.days) {
      for (const ck of cleanClasses) {
        const selfTarget = `${ck}::${secName}`;
        const peers = targetKeys.filter((k) => k.toLowerCase() !== selfTarget.toLowerCase());
        const entryId = `${prop.sessionId}::${ck}::${secName}::${day}::${prop.periodId}`;
        replaceIds.add(entryId.toLowerCase());
        generatedEntries.push({
          id: entryId,
          sessionId: prop.sessionId,
          classKey: ck,
          sectionName: secName,
          day,
          periodId: prop.periodId,
          subjectId: prop.subjectId,
          subjectName: prop.subjectName,
          teacherId: prop.teacherId,
          teacherName: prop.teacherName,
          roomNumber: prop.roomNumber || '',
          combinedWith: peers.length > 0 ? peers : undefined,
        });
      }
    }
  }

  // Preserve unaffected timetable cells, and merge generated cells (last wins if duplicate in batch)
  const mergedMap = new Map<string, TimetableEntry>();
  for (const existing of config.timetable) {
    const k = `${existing.sessionId}::${existing.classKey}::${existing.sectionName}::${existing.day}::${existing.periodId}`.toLowerCase();
    if (!replaceIds.has(k)) {
      mergedMap.set(k, existing);
    }
  }
  for (const gen of generatedEntries) {
    const k = gen.id.toLowerCase();
    mergedMap.set(k, gen);
  }

  // Sync Class_Sections subjectIds, subjectTeachers & optional classWeeklyTargets
  const nextSections = [...config.sections];
  for (const prop of approvedList) {
    const secName = String(prop.sectionName || 'A').trim() || 'A';
    const hasBundleMeta =
      Array.isArray(prop.classSubjectIds) ||
      (prop.classSubjectTeachers && Object.keys(prop.classSubjectTeachers).length > 0) ||
      (prop.classSubjectWeeklyPeriods && Object.keys(prop.classSubjectWeeklyPeriods).length > 0);
    if ((!prop.subjectId || !prop.teacherId) && !hasBundleMeta) continue;
    for (const ck of prop.classKeys) {
      const idx = nextSections.findIndex(
        (s) =>
          s.classKey.toLowerCase() === ck.toLowerCase() &&
          s.sectionName.toLowerCase() === secName.toLowerCase()
      );
      if (idx >= 0) {
        const cur = nextSections[idx];
        const prevSubIds = Array.isArray(cur.subjectIds) ? cur.subjectIds : [];
        let nextSubIds = Array.isArray(prop.classSubjectIds) && prop.classSubjectIds.length > 0
          ? Array.from(new Set(prop.classSubjectIds))
          : [...prevSubIds];
        if (prop.subjectId && !nextSubIds.includes(prop.subjectId)) {
          nextSubIds = [...nextSubIds, prop.subjectId];
        }
        const nextTeacherMap: Record<string, string> = {
          ...(cur.subjectTeachers || {}),
          ...(prop.classSubjectTeachers || {}),
          ...(prop.subjectId && prop.teacherId ? { [prop.subjectId]: prop.teacherId } : {}),
        };
        const nextWeeklyMap: Record<string, number> = {
          ...(cur.subjectWeeklyPeriods || {}),
          ...(prop.classSubjectWeeklyPeriods || {}),
        };
        nextSections[idx] = {
          ...cur,
          subjectIds: nextSubIds,
          subjectTeachers: nextTeacherMap,
          ...(Object.keys(nextWeeklyMap).length > 0 ? { subjectWeeklyPeriods: nextWeeklyMap } : {}),
        };
      } else {
        const nextSubIds = Array.isArray(prop.classSubjectIds) && prop.classSubjectIds.length > 0
          ? Array.from(new Set([...prop.classSubjectIds, ...(prop.subjectId ? [prop.subjectId] : [])]))
          : prop.subjectId
          ? [prop.subjectId]
          : [];
        const nextTeacherMap: Record<string, string> = {
          ...(prop.classSubjectTeachers || {}),
          ...(prop.subjectId && prop.teacherId ? { [prop.subjectId]: prop.teacherId } : {}),
        };
        nextSections.push({
          id: `${ck}::${secName}`,
          classKey: ck,
          sectionName: secName,
          roomNumber: prop.roomNumber || '',
          subjectIds: nextSubIds,
          subjectTeachers: nextTeacherMap,
          ...(prop.classSubjectWeeklyPeriods && Object.keys(prop.classSubjectWeeklyPeriods).length > 0
            ? { subjectWeeklyPeriods: { ...prop.classSubjectWeeklyPeriods } }
            : {}),
        });
      }
    }
  }

  return normalizeAcademicsConfig({
    ...config,
    timetable: Array.from(mergedMap.values()),
    sections: nextSections,
    teacherProposals: nextProposals,
  });
};

export const resolveTeacherCanonicalId = (
  teacherUser?: Partial<Pick<SchoolUser, 'User_ID' | 'Username' | 'Mobile_number' | 'Name'>> | null
): string => {
  if (!teacherUser) return '';
  return String(
    teacherUser.User_ID ||
      teacherUser.Username ||
      teacherUser.Mobile_number ||
      teacherUser.Name ||
      ''
  ).trim();
};

export const createTeacherAssignmentId = (): string =>
  `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

export const isAssignmentTargetedToTeacher = (
  assignment: ManagerTeacherAssignment,
  teacherUser: Partial<Pick<SchoolUser, 'User_ID' | 'Username' | 'Mobile_number' | 'Name'>>
): boolean => {
  const targets = (assignment.targetTeacherIds || []).map((t) => String(t || '').trim().toLowerCase());
  if (targets.includes('all') || targets.length === 0) return true;
  const uid = String(teacherUser.User_ID || '').trim().toLowerCase();
  const uname = String(teacherUser.Username || '').trim().toLowerCase();
  const mobile = String(teacherUser.Mobile_number || '').trim().toLowerCase();
  const name = String(teacherUser.Name || '').trim().toLowerCase();
  return (
    (Boolean(uid) && targets.includes(uid)) ||
    (Boolean(uname) && targets.includes(uname)) ||
    (Boolean(mobile) && targets.includes(mobile)) ||
    (Boolean(name) && targets.includes(name))
  );
};

export const getTeacherAssignmentSubmission = (
  assignment: ManagerTeacherAssignment,
  teacherUser: Partial<Pick<SchoolUser, 'User_ID' | 'Username' | 'Mobile_number' | 'Name'>>
): TeacherAssignmentSubmission => {
  const canonicalId = resolveTeacherCanonicalId(teacherUser);
  const subs = assignment.submissions || {};
  const keysToTry = Array.from(
    new Set(
      [
        teacherUser.User_ID,
        teacherUser.Username,
        teacherUser.Mobile_number,
        teacherUser.Name,
      ]
        .map((x) => String(x || '').trim().toLowerCase())
        .filter(Boolean)
    )
  );

  let best: TeacherAssignmentSubmission | null = null;
  const consider = (cand?: TeacherAssignmentSubmission) => {
    if (!cand) return;
    best = pickNewerSubmission(best || undefined, cand) || cand;
  };

  for (const k of keysToTry) {
    if (subs[k]) consider(subs[k]);
  }
  const keySet = new Set(keysToTry);
  for (const val of Object.values(subs)) {
    const vTid = String(val?.teacherId || '').trim().toLowerCase();
    const vName = String(val?.teacherName || '').trim().toLowerCase();
    if ((vTid && keySet.has(vTid)) || (vName && keySet.has(vName))) {
      consider(val);
    }
  }

  if (best) return best;
  return {
    teacherId: canonicalId,
    teacherName: teacherUser.Name || '',
    status: 'assigned',
  };
};

export const submitTeacherAssignmentCompletionToServer = async (params: {
  assignmentId: string;
  teacherId: string;
  teacherName: string;
  note?: string;
  assignmentMeta?: Partial<ManagerTeacherAssignment>;
}): Promise<{
  success: boolean;
  sheetSynced: boolean;
  sheetError?: string;
  config: AcademicsConfigSnapshot;
}> => {
  const activeUrl = (getAppsScriptUrl() || '').trim();
  const nowTs = getLocalTimestamp();
  const effectiveId = String(params.teacherId || params.teacherName || '').trim();
  const resolvedNote = params.note || 'कार्य पूरा करके भेजा गया';

  const syncRes = await dualSyncWriteToSheet({
    apiPath: '/api/teacher-assignments/submit',
    apiBody: {
      assignmentId: params.assignmentId,
      teacherId: effectiveId,
      teacherName: params.teacherName,
      note: resolvedNote,
      submittedAt: nowTs,
      assignmentMeta: params.assignmentMeta,
    },
    directPayload: {
      action: 'submitTeacherAssignment',
      assignmentId: params.assignmentId,
      teacherId: effectiveId,
      teacherName: params.teacherName,
      note: resolvedNote,
      submittedAt: nowTs,
      assignmentMeta: params.assignmentMeta,
    },
    overrideUrl: activeUrl,
  });

  const localCurrent = loadLocalAcademicsConfig();
  const tKey = effectiveId.toLowerCase();
  const hasLocalAssignment = (localCurrent.teacherAssignments || []).some((a) => a.id === params.assignmentId);
  const submissionRecord: TeacherAssignmentSubmission = {
    teacherId: effectiveId,
    teacherName: params.teacherName,
    status: 'submitted',
    note: resolvedNote,
    submittedAt: nowTs,
  };
  const nextAssignments: ManagerTeacherAssignment[] = hasLocalAssignment
    ? (localCurrent.teacherAssignments || []).map((a) => {
        if (a.id !== params.assignmentId) return a;
        return {
          ...a,
          submissions: {
            ...(a.submissions || {}),
            [tKey]: {
              ...(a.submissions?.[tKey] || {}),
              ...submissionRecord,
            },
          },
        };
      })
    : [
        {
          id: params.assignmentId,
          sessionId: String(params.assignmentMeta?.sessionId || localCurrent.activeSessionId || '2026-27'),
          title: String(params.assignmentMeta?.title || 'प्रबंधन असाइनमेंट'),
          description: String(params.assignmentMeta?.description || ''),
          category: (params.assignmentMeta?.category as any) || 'custom',
          priority: params.assignmentMeta?.priority === 'urgent' ? 'urgent' : 'normal',
          dueDate: String(params.assignmentMeta?.dueDate || ''),
          dueLabel: String(params.assignmentMeta?.dueLabel || ''),
          targetTeacherIds: Array.isArray(params.assignmentMeta?.targetTeacherIds)
            ? params.assignmentMeta.targetTeacherIds
            : ['ALL'],
          createdBy: String(params.assignmentMeta?.createdBy || 'Manager'),
          createdAt: String(params.assignmentMeta?.createdAt || nowTs),
          isClosed: false,
          submissions: { [tKey]: submissionRecord },
        },
        ...(localCurrent.teacherAssignments || []),
      ];

  const baseUpdatedConfig = syncRes.data?.config
    ? normalizeAcademicsConfig(syncRes.data.config)
    : normalizeAcademicsConfig({ ...localCurrent, teacherAssignments: nextAssignments });

  let finalSheetSynced = syncRes.sheetSynced;
  let finalSheetError = syncRes.sheetError;

  // Client fallback for older Apps Script deployments when submitTeacherAssignment failed / updated: false
  if (!finalSheetSynced && activeUrl) {
    const fallbackSave = await directPostToSheet(
      {
        action: 'saveAcademicsConfig',
        config: baseUpdatedConfig,
      },
      activeUrl
    );
    if (fallbackSave.ok) {
      finalSheetSynced = true;
      finalSheetError = undefined;
    } else if (fallbackSave.error) {
      finalSheetError = fallbackSave.error;
    }
  }

  if (!syncRes.serverOk && !finalSheetSynced) {
    return {
      success: false,
      sheetSynced: false,
      sheetError: finalSheetError || 'सर्वर व Google Sheet से संपर्क नहीं हो सका',
      config: localCurrent,
    };
  }

  const savedLocal = saveLocalAcademicsConfig(baseUpdatedConfig);
  realtimeSync.broadcastUpdate('academics', 'teacherAssignmentSubmitted', {
    assignmentId: params.assignmentId,
    teacherId: effectiveId,
  });

  return {
    success: true,
    sheetSynced: finalSheetSynced,
    sheetError: finalSheetError,
    config: savedLocal,
  };
};

export interface TimetableConflictEntrySuggestion {
  entry: TimetableEntry;
  freeShiftSlots: PeriodSlot[];
}

export interface TimetableConflictGroup {
  id: string;
  day: WeekdayKey;
  periodId: string;
  slot: PeriodSlot;
  teacherId: string;
  teacherName: string;
  entries: TimetableConflictEntrySuggestion[];
  freeTeachers: SchoolUser[];
}

export const scanTimetableConflicts = (
  config: AcademicsConfigSnapshot,
  teachers: SchoolUser[],
  dayFilter?: WeekdayKey
): TimetableConflictGroup[] => {
  const sessionId = config.activeSessionId;
  const todayDate = getTodayDateString();
  const targetDays = dayFilter ? [dayFilter] : WEEKDAYS;
  const allKnownSlots = config.periodSets.flatMap((ps) => ps.slots);
  const groups: TimetableConflictGroup[] = [];

  for (const day of targetDays) {
    const dayEntries = config.timetable.filter(
      (e) => e.sessionId === sessionId && e.day === day
    );
    const bySlotTeacher = new Map<string, TimetableEntry[]>();
    for (const entry of dayEntries) {
      const tId = String(entry.teacherId || '').trim();
      if (!tId) continue;
      const key = `${entry.periodId}::${tId.toLowerCase()}`;
      const list = bySlotTeacher.get(key) || [];
      list.push(entry);
      bySlotTeacher.set(key, list);
    }

    bySlotTeacher.forEach((entries, key) => {
      if (entries.length < 2) return;
      const periodId = entries[0].periodId;
      const hasRealConflict = entries.some(
        (entry) =>
          findTeacherConflictsAtSlot(config.timetable, {
            sessionId,
            day,
            periodId,
            teacherId: entry.teacherId,
            ignoreClassKey: entry.classKey,
            ignoreSectionName: entry.sectionName,
            subjectId: entry.subjectId,
            subjectName: entry.subjectName,
            combinedWith: entry.combinedWith,
          }).length > 0
      );
      if (!hasRealConflict) return;

      const slot: PeriodSlot =
        allKnownSlots.find((s) => s.id === periodId) || {
          id: periodId,
          periodNumber: 0,
          label: periodId,
          startTime: '08:00',
          endTime: '08:40',
        };
      const freeBusy = findFreeAndBusyTeachersAtSlot(
        config.timetable,
        config.substitutions,
        sessionId,
        day,
        periodId,
        todayDate,
        teachers
      );

      const tIdLower = String(entries[0].teacherId || '').trim().toLowerCase();
      const entrySuggestions: TimetableConflictEntrySuggestion[] = entries.map((entry) => {
        const classPeriodSet = getPeriodSetForClass(config, entry.classKey);
        const freeShiftSlots = classPeriodSet.slots.filter((candSlot) => {
          if (candSlot.isBreak || candSlot.id === periodId) return false;
          const teacherBusyThere = dayEntries.some(
            (other) =>
              other.periodId === candSlot.id &&
              String(other.teacherId || '').trim().toLowerCase() === tIdLower
          );
          if (teacherBusyThere) return false;
          const classBusyThere = dayEntries.some(
            (other) =>
              other.periodId === candSlot.id &&
              other.classKey.toLowerCase() === entry.classKey.toLowerCase() &&
              other.sectionName.toLowerCase() === entry.sectionName.toLowerCase()
          );
          return !classBusyThere;
        });
        return { entry, freeShiftSlots };
      });

      groups.push({
        id: `${day}::${key}`,
        day,
        periodId,
        slot,
        teacherId: entries[0].teacherId,
        teacherName: entries[0].teacherName || 'Teacher',
        entries: entrySuggestions,
        freeTeachers: freeBusy.freeTeachers,
      });
    });
  }

  return groups;
};

// =========================================================================
// CLASS-WISE SUBJECT COVERAGE, AUTO-DETECT, WHOLE-SCHOOL COPY & AUTO-FILL
// =========================================================================

export const getDefaultWeeklyPeriodsForSubject = (subject: AcademicSubject): number => {
  const label = `${subject.name || ''} ${subject.code || ''}`.toLowerCase();
  if (/(computer|cmp|sanskrit|san\b)/i.test(label)) return 3;
  if (subject.isElective || /(gk|moral|art|draw|pt|pe|conv|music|craft|lib)/i.test(label)) return 2;
  return 6;
};

export const getSubjectTargetWeeklyPeriods = (
  section: ClassSectionConfig | undefined,
  subject: AcademicSubject
): number => {
  const raw = section?.subjectWeeklyPeriods?.[subject.id];
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.min(18, Math.round(raw));
  }
  return getDefaultWeeklyPeriodsForSubject(subject);
};

export interface ClassSubjectCoverageItem {
  subject: AcademicSubject;
  targetPerWeek: number;
  scheduledCount: number;
  remaining: number;
  assignedTeacherId: string;
  assignedTeacherName: string;
}

export interface ClassSubjectCoverageSummary {
  classKey: string;
  sectionName: string;
  items: ClassSubjectCoverageItem[];
  unlistedScheduledNames: string[];
  totalSubjectsCount: number;
  totalTargetPeriods: number;
  totalScheduledPeriods: number;
  missingSubjectsCount: number;
  missingPeriodsCount: number;
  totalPossibleSlots: number;
  emptySlotsCount: number;
}

export const computeClassSubjectCoverage = (params: {
  config: AcademicsConfigSnapshot;
  classKey: string;
  sectionName: string;
  teachers?: SchoolUser[];
}): ClassSubjectCoverageSummary => {
  const { config, classKey, sectionName, teachers = [] } = params;
  const ckLower = classKey.trim().toLowerCase();
  const secLower = sectionName.trim().toLowerCase();
  const secCfg = config.sections.find(
    (s) => s.classKey.trim().toLowerCase() === ckLower && s.sectionName.trim().toLowerCase() === secLower
  );
  const periodSet = getPeriodSetForClass(config, classKey);
  const teachingSlots = periodSet.slots.filter((s) => !s.isBreak);
  const totalPossibleSlots = teachingSlots.length * WEEKDAYS.length;

  const classEntries = config.timetable.filter(
    (e) =>
      e.sessionId === config.activeSessionId &&
      e.classKey.trim().toLowerCase() === ckLower &&
      e.sectionName.trim().toLowerCase() === secLower
  );

  const assignedIds = Array.isArray(secCfg?.subjectIds) ? secCfg!.subjectIds! : [];
  const items: ClassSubjectCoverageItem[] = [];
  const matchedEntryIds = new Set<string>();

  for (const sid of assignedIds) {
    const subj = config.subjects.find((s) => s.id === sid);
    if (!subj) continue;
    const subNameLower = subj.name.trim().toLowerCase();
    const matching = classEntries.filter(
      (e) => e.subjectId === subj.id || e.subjectName.trim().toLowerCase() === subNameLower
    );
    matching.forEach((m) => matchedEntryIds.add(m.id));
    const scheduledCount = matching.length;
    const targetPerWeek = getSubjectTargetWeeklyPeriods(secCfg, subj);
    const remaining = Math.max(0, targetPerWeek - scheduledCount);
    const mappedTid = secCfg?.subjectTeachers?.[subj.id] || '';
    const mappedTeacher = teachers.find(
      (t) =>
        String(t.User_ID || '').trim().toLowerCase() === mappedTid.trim().toLowerCase() ||
        String(t.Username || '').trim().toLowerCase() === mappedTid.trim().toLowerCase()
    );
    items.push({
      subject: subj,
      targetPerWeek,
      scheduledCount,
      remaining,
      assignedTeacherId: mappedTeacher?.User_ID || mappedTid,
      assignedTeacherName: mappedTeacher?.Name || '',
    });
  }

  const unlistedSet = new Set<string>();
  classEntries.forEach((e) => {
    if (!matchedEntryIds.has(e.id) && e.subjectName.trim()) {
      unlistedSet.add(e.subjectName.trim());
    }
  });

  const totalTargetPeriods = items.reduce((sum, it) => sum + it.targetPerWeek, 0);
  const missingSubjectsCount = items.filter((it) => it.remaining > 0).length;
  const missingPeriodsCount = items.reduce((sum, it) => sum + it.remaining, 0);

  return {
    classKey,
    sectionName,
    items,
    unlistedScheduledNames: Array.from(unlistedSet),
    totalSubjectsCount: items.length,
    totalTargetPeriods,
    totalScheduledPeriods: classEntries.length,
    missingSubjectsCount,
    missingPeriodsCount,
    totalPossibleSlots,
    emptySlotsCount: Math.max(0, totalPossibleSlots - classEntries.length),
  };
};

export const detectClassSubjectsFromExistingData = (params: {
  config: AcademicsConfigSnapshot;
  allClassSectionTargets: Array<{ classKey: string; sectionName: string }>;
}): {
  nextSubjects: AcademicSubject[];
  nextSections: ClassSectionConfig[];
  addedLinks: number;
  updatedClasses: number;
} => {
  const { config, allClassSectionTargets } = params;
  let workingSubjects = [...config.subjects];
  const nextSections: ClassSectionConfig[] = config.sections.map((s) => ({
    ...s,
    subjectIds: Array.isArray(s.subjectIds) ? [...s.subjectIds] : [],
    subjectTeachers: { ...(s.subjectTeachers || {}) },
    subjectWeeklyPeriods: { ...(s.subjectWeeklyPeriods || {}) },
  }));

  const findOrCreateSection = (classKey: string, sectionName: string): ClassSectionConfig => {
    let found = nextSections.find(
      (s) =>
        s.classKey.trim().toLowerCase() === classKey.trim().toLowerCase() &&
        s.sectionName.trim().toLowerCase() === sectionName.trim().toLowerCase()
    );
    if (!found) {
      found = {
        id: `${classKey}::${sectionName}`,
        classKey,
        sectionName,
        subjectIds: [],
        subjectTeachers: {},
        subjectWeeklyPeriods: {},
      };
      nextSections.push(found);
    }
    return found;
  };

  allClassSectionTargets.forEach((t) => findOrCreateSection(t.classKey, t.sectionName));

  let addedLinks = 0;
  const touchedSections = new Set<string>();

  const ensureSubjectForTarget = (
    classKey: string,
    sectionName: string,
    subjectId: string,
    subjectName: string,
    teacherId?: string
  ) => {
    let subj = workingSubjects.find(
      (s) =>
        s.id === subjectId ||
        (subjectName && s.name.trim().toLowerCase() === subjectName.trim().toLowerCase())
    );
    if (!subj && subjectName.trim()) {
      const ensured = ensureCustomSubjectInList(workingSubjects, subjectName);
      subj = ensured.subject;
      workingSubjects = ensured.subjects;
    }
    if (!subj) return;

    const sec = findOrCreateSection(classKey, sectionName);
    sec.subjectIds = sec.subjectIds || [];
    sec.subjectTeachers = sec.subjectTeachers || {};
    sec.subjectWeeklyPeriods = sec.subjectWeeklyPeriods || {};

    if (!sec.subjectIds.includes(subj.id)) {
      sec.subjectIds.push(subj.id);
      if (sec.subjectWeeklyPeriods[subj.id] === undefined) {
        sec.subjectWeeklyPeriods[subj.id] = getDefaultWeeklyPeriodsForSubject(subj);
      }
      addedLinks++;
      touchedSections.add(sec.id);
    }
    if (teacherId && !sec.subjectTeachers[subj.id]) {
      sec.subjectTeachers[subj.id] = teacherId;
    }
  };

  // 1. Scan active session timetable entries
  config.timetable
    .filter((e) => e.sessionId === config.activeSessionId)
    .forEach((entry) => {
      ensureSubjectForTarget(
        entry.classKey,
        entry.sectionName || 'A',
        entry.subjectId,
        entry.subjectName,
        entry.teacherId
      );
    });

  // 2. Scan active session teacher proposals (approved or pending)
  (config.teacherProposals || [])
    .filter((p) => p.sessionId === config.activeSessionId && p.status !== 'rejected')
    .forEach((prop) => {
      (prop.classKeys || []).forEach((ck) => {
        ensureSubjectForTarget(
          ck,
          prop.sectionName || 'A',
          prop.subjectId,
          prop.subjectName,
          prop.teacherId
        );
      });
    });

  return {
    nextSubjects: workingSubjects,
    nextSections,
    addedLinks,
    updatedClasses: touchedSections.size,
  };
};

export const copySchoolDayTimetable = (params: {
  config: AcademicsConfigSnapshot;
  sourceDay: WeekdayKey;
  targetDays: WeekdayKey[];
  mode: 'fill_empty' | 'replace';
}): { nextTimetable: TimetableEntry[]; copiedCount: number } => {
  const { config, sourceDay, targetDays, mode } = params;
  const cleanTargets = targetDays.filter((d) => d !== sourceDay);
  if (cleanTargets.length === 0) {
    return { nextTimetable: config.timetable, copiedCount: 0 };
  }
  const sourceEntries = config.timetable.filter(
    (e) => e.sessionId === config.activeSessionId && e.day === sourceDay
  );
  if (sourceEntries.length === 0) {
    return { nextTimetable: config.timetable, copiedCount: 0 };
  }

  let working =
    mode === 'replace'
      ? config.timetable.filter(
          (e) => !(e.sessionId === config.activeSessionId && cleanTargets.includes(e.day))
        )
      : [...config.timetable];

  let copiedCount = 0;
  for (const targetDay of cleanTargets) {
    for (const src of sourceEntries) {
      const existsIdx = working.findIndex(
        (e) =>
          e.sessionId === config.activeSessionId &&
          e.day === targetDay &&
          e.periodId === src.periodId &&
          e.classKey.trim().toLowerCase() === src.classKey.trim().toLowerCase() &&
          e.sectionName.trim().toLowerCase() === src.sectionName.trim().toLowerCase()
      );
      if (existsIdx >= 0 && mode === 'fill_empty') continue;

      const cloned: TimetableEntry = {
        ...src,
        id: `${config.activeSessionId}::${src.classKey}::${src.sectionName}::${targetDay}::${src.periodId}`,
        day: targetDay,
      };
      if (existsIdx >= 0) {
        working[existsIdx] = cloned;
      } else {
        working.push(cloned);
      }
      copiedCount++;
    }
  }

  return { nextTimetable: working, copiedCount };
};

export const autoFillTimetableForSession = (params: {
  config: AcademicsConfigSnapshot;
  teachers: SchoolUser[];
  allClassSectionTargets: Array<{ classKey: string; sectionName: string; label: string }>;
}): {
  nextTimetable: TimetableEntry[];
  placedCount: number;
  unplacedCount: number;
  unplacedNotes: string[];
} => {
  const { config, teachers, allClassSectionTargets } = params;
  const working = [...config.timetable];
  const sessionId = config.activeSessionId;

  interface NeedItem {
    classKey: string;
    sectionName: string;
    classLabel: string;
    subject: AcademicSubject;
    teacherId: string;
    teacherName: string;
    remaining: number;
    roomNumber: string;
  }

  const needs: NeedItem[] = [];
  for (const target of allClassSectionTargets) {
    const cov = computeClassSubjectCoverage({
      config: { ...config, timetable: working },
      classKey: target.classKey,
      sectionName: target.sectionName,
      teachers,
    });
    const secCfg = config.sections.find(
      (s) =>
        s.classKey.trim().toLowerCase() === target.classKey.trim().toLowerCase() &&
        s.sectionName.trim().toLowerCase() === target.sectionName.trim().toLowerCase()
    );
    for (const item of cov.items) {
      if (item.remaining <= 0) continue;
      needs.push({
        classKey: target.classKey,
        sectionName: target.sectionName,
        classLabel: target.label,
        subject: item.subject,
        teacherId: item.assignedTeacherId || '',
        teacherName: item.assignedTeacherName || '',
        remaining: item.remaining,
        roomNumber: secCfg?.roomNumber || '',
      });
    }
  }

  // Place subjects that already have a dedicated teacher first so they aren't blocked by unassigned fills
  needs.sort((a, b) => {
    const aHasT = a.teacherId ? 0 : 1;
    const bHasT = b.teacherId ? 0 : 1;
    if (aHasT !== bHasT) return aHasT - bHasT;
    return b.remaining - a.remaining;
  });

  let placedCount = 0;
  let unplacedCount = 0;
  const unplacedNotes: string[] = [];

  for (const need of needs) {
    const periodSet = getPeriodSetForClass(config, need.classKey);
    const teachingSlots = periodSet.slots.filter((s) => !s.isBreak);
    let left = need.remaining;

    // Pass 1: Spread across days that don't yet have this subject
    // Pass 2: Any remaining open day/slot if target > 6
    for (let pass = 0; pass < 2 && left > 0; pass++) {
      for (const day of WEEKDAYS) {
        if (left <= 0) break;
        const alreadyHasSubjectOnDay = working.some(
          (e) =>
            e.sessionId === sessionId &&
            e.day === day &&
            e.classKey.trim().toLowerCase() === need.classKey.trim().toLowerCase() &&
            e.sectionName.trim().toLowerCase() === need.sectionName.trim().toLowerCase() &&
            (e.subjectId === need.subject.id ||
              e.subjectName.trim().toLowerCase() === need.subject.name.trim().toLowerCase())
        );
        if (pass === 0 && alreadyHasSubjectOnDay) continue;

        for (const slot of teachingSlots) {
          if (left <= 0) break;
          const cellOccupied = working.some(
            (e) =>
              e.sessionId === sessionId &&
              e.day === day &&
              e.periodId === slot.id &&
              e.classKey.trim().toLowerCase() === need.classKey.trim().toLowerCase() &&
              e.sectionName.trim().toLowerCase() === need.sectionName.trim().toLowerCase()
          );
          if (cellOccupied) continue;

          let chosenTeacherId = need.teacherId;
          let chosenTeacherName = need.teacherName;

          if (chosenTeacherId) {
            const conflicts = findTeacherConflictsAtSlot(working, {
              sessionId,
              day,
              periodId: slot.id,
              teacherId: chosenTeacherId,
              ignoreClassKey: need.classKey,
              ignoreSectionName: need.sectionName,
              subjectId: need.subject.id,
              subjectName: need.subject.name,
            });
            if (conflicts.length > 0) continue;
          } else {
            // Find any free teacher (prefer one whose Assigned_Subjects mentions this subject)
            const fb = findFreeAndBusyTeachersAtSlot(
              working,
              config.substitutions,
              sessionId,
              day,
              slot.id,
              getTodayDateString(),
              teachers
            );
            const subLower = need.subject.name.trim().toLowerCase();
            const preferred = fb.freeTeachers.find((t) =>
              String(t.Assigned_Subjects || '').toLowerCase().includes(subLower)
            );
            const picked = preferred || fb.freeTeachers[0];
            if (picked) {
              chosenTeacherId = picked.User_ID;
              chosenTeacherName = picked.Name;
            }
          }

          working.push({
            id: `${sessionId}::${need.classKey}::${need.sectionName}::${day}::${slot.id}`,
            sessionId,
            classKey: need.classKey,
            sectionName: need.sectionName,
            day,
            periodId: slot.id,
            subjectId: need.subject.id,
            subjectName: need.subject.name,
            teacherId: chosenTeacherId,
            teacherName: chosenTeacherName || 'Unassigned',
            roomNumber: need.roomNumber,
          });
          placedCount++;
          left--;
          if (pass === 0) break; // move to next day so subject spreads across week
        }
      }
    }

    if (left > 0) {
      unplacedCount += left;
      unplacedNotes.push(`${need.classLabel}: ${need.subject.name} (${left} स्लॉट नहीं मिला)`);
    }
  }

  return {
    nextTimetable: working,
    placedCount,
    unplacedCount,
    unplacedNotes: unplacedNotes.slice(0, 8),
  };
};




