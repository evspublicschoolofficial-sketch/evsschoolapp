import React, { useEffect, useMemo, useState } from 'react';
import {
  ExamMarkRecord,
  HomeworkTrackerRecord,
  Student,
  StudentBehaviorRecord,
  StudentSkillTagRecord,
  StudentSkillTagType,
  WeeklyTestRecord,
} from '../types';
import {
  buildSchoolStudentIntelligence,
  deleteStudentSkillTagDualSync,
  fetchStudentSkillTagsFromServer,
  loadLocalStudentSkillTags,
  saveStudentSkillTagDualSync,
  StudentIntelligenceProfile,
} from '../utils/studentIntelligenceHelper';
import { normalizeClassToken } from '../utils/classPerformanceReportHelper';
import { getLocalTimestamp } from '../utils/localTime';
import { logWhatsappAlertBackup } from '../utils/whatsappReminders';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { getParentGreeting } from '../config/schoolConfig';

interface SchoolStudentIntelligenceViewProps {
  students: Student[];
  examMarks: ExamMarkRecord[];
  pendingMarks?: ExamMarkRecord[];
  weeklyTests: WeeklyTestRecord[];
  homeworkTracker?: HomeworkTrackerRecord[];
  behaviorList: StudentBehaviorRecord[];
  classMap?: Record<string, string>;
  isManager: boolean;
  currentUser: { id?: string; name?: string; role?: string; assignedClass?: string };
}

type CategoryFilter = 'all' | 'Weak' | 'Good' | 'Strong' | 'falling' | 'Unevaluated';
type SortOption =
  | 'weakest_first'
  | 'strongest_first'
  | 'subject_low'
  | 'subject_high'
  | 'topic_low'
  | 'biggest_drop'
  | 'most_improved'
  | 'hw_incomplete'
  | 'att_low';

const TAG_TYPE_META: Record<
  StudentSkillTagType,
  { label: string; badgeClass: string; icon: string }
> = {
  Special: {
    label: 'Special / Talent',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    icon: 'fa-star',
  },
  Weak_Topic: {
    label: 'Weak Topic / Need Help',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    icon: 'fa-triangle-exclamation',
  },
  Focus_Area: {
    label: 'Focus Area',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    icon: 'fa-bullseye',
  },
  Co_Curricular: {
    label: 'Co-Curricular / Activity',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    icon: 'fa-medal',
  },
};

const PRESET_SKILL_TOPICS = [
  'Reading Fluency',
  'Handwriting',
  'Mental Maths',
  'Fractions / Decimals',
  'English Grammar / Tense',
  'Hindi Matra / Spelling',
  'Science Concepts',
  'Spoken English',
  'Drawing & Art',
  'Sports / Discipline',
];

export const SchoolStudentIntelligenceView: React.FC<SchoolStudentIntelligenceViewProps> = ({
  students,
  examMarks,
  pendingMarks = [],
  weeklyTests,
  homeworkTracker = [],
  behaviorList,
  classMap = {},
  isManager,
  currentUser,
}) => {
  const schoolCfg = useSchoolConfig();
  const [skillTags, setSkillTags] = useState<StudentSkillTagRecord[]>(() =>
    loadLocalStudentSkillTags()
  );
  const [isSyncingTags, setIsSyncingTags] = useState<boolean>(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const [thresholdMode, setThresholdMode] = useState<'standard' | 'strict' | 'focus'>('standard');
  const { strongCutoff, weakCutoff } = useMemo(() => {
    if (thresholdMode === 'strict') return { strongCutoff: 85, weakCutoff: 60 };
    if (thresholdMode === 'focus') return { strongCutoff: 75, weakCutoff: 50 };
    return { strongCutoff: 80, weakCutoff: 60 };
  }, [thresholdMode]);

  const [includePendingDrafts, setIncludePendingDrafts] = useState<boolean>(false);
  const [selectedClass, setSelectedClass] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [selectedSubjectKey, setSelectedSubjectKey] = useState<string>('ALL');
  const [selectedTopicKey, setSelectedTopicKey] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<SortOption>('weakest_first');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isPrinting, setIsPrinting] = useState<boolean>(false);

  // Selected Student Modal State
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [tagTypeInput, setTagTypeInput] = useState<StudentSkillTagType>('Special');
  const [tagSubjectInput, setTagSubjectInput] = useState<string>('General');
  const [tagTopicInput, setTagTopicInput] = useState<string>('');
  const [tagNoteInput, setTagNoteInput] = useState<string>('');
  const [isSavingTag, setIsSavingTag] = useState<boolean>(false);

  useEffect(() => {
    fetchStudentSkillTagsFromServer(false)
      .then((res) => setSkillTags(res.tags))
      .catch(() => {});
  }, []);

  const handleManualSyncTags = async () => {
    setIsSyncingTags(true);
    setSyncNotice(null);
    try {
      const res = await fetchStudentSkillTagsFromServer(true);
      setSkillTags(res.tags);
      setSyncNotice(
        res.sheetSynced
          ? 'Google Sheet (Student_Skill_Tags) से सभी टैग्स सिंक हो गए!'
          : 'लोकल कैश अपडेट हुआ (Apps Script URL जोड़ने पर Sheet से 2-way सिंक होगा)।'
      );
    } catch {
      setSyncNotice('सिंक करने में समस्या आई।');
    } finally {
      setIsSyncingTags(false);
    }
  };

  // Scope students for Teacher if assignedClass is present
  const scopedStudents = useMemo(() => {
    if (isManager || !currentUser.assignedClass) return students;
    const assignedTokens = String(currentUser.assignedClass)
      .split(/[,/|]+/)
      .map((c) => normalizeClassToken(c))
      .filter(Boolean);
    if (assignedTokens.length === 0 || assignedTokens.includes('all')) return students;
    const filtered = students.filter((s) => assignedTokens.includes(normalizeClassToken(s.Class)));
    return filtered.length > 0 ? filtered : students;
  }, [students, isManager, currentUser.assignedClass]);

  const intelligence = useMemo(
    () =>
      buildSchoolStudentIntelligence({
        students: scopedStudents,
        examMarks,
        pendingMarks,
        weeklyTests,
        homeworkTracker,
        behaviorList,
        skillTags,
        classMap,
        strongCutoff,
        weakCutoff,
        includePendingDrafts: isManager && includePendingDrafts,
      }),
    [
      scopedStudents,
      examMarks,
      pendingMarks,
      weeklyTests,
      homeworkTracker,
      behaviorList,
      skillTags,
      classMap,
      strongCutoff,
      weakCutoff,
      isManager,
      includePendingDrafts,
    ]
  );

  // Scoped profiles by selected Class (so KPIs & topic hotspots match selected class when chosen)
  const classFilteredProfiles = useMemo(() => {
    if (selectedClass === 'ALL') return intelligence.profiles;
    const tok = normalizeClassToken(selectedClass);
    return intelligence.profiles.filter((p) => normalizeClassToken(p.classKey) === tok);
  }, [intelligence.profiles, selectedClass]);

  const scopedSummary = useMemo(() => {
    let evaluatedCount = 0;
    let strongCount = 0;
    let goodCount = 0;
    let weakCount = 0;
    let unevaluatedCount = 0;
    let fallingCount = 0;
    let sumPct = 0;
    classFilteredProfiles.forEach((p) => {
      if (p.category === 'Strong') strongCount += 1;
      else if (p.category === 'Good') goodCount += 1;
      else if (p.category === 'Weak') weakCount += 1;
      else unevaluatedCount += 1;

      if (p.overallPct !== null) {
        evaluatedCount += 1;
        sumPct += p.overallPct;
      }
      if (p.trendDelta !== null && p.trendDelta <= -2) {
        fallingCount += 1;
      }
    });
    return {
      totalStudents: classFilteredProfiles.length,
      evaluatedCount,
      strongCount,
      goodCount,
      weakCount,
      unevaluatedCount,
      fallingCount,
      avgPct: evaluatedCount > 0 ? Math.round((sumPct / evaluatedCount) * 10) / 10 : 0,
    };
  }, [classFilteredProfiles]);

  // Topics available for selected Class + Subject
  const filteredTopics = useMemo(() => {
    const map = new Map<
      string,
      {
        topicKey: string;
        topicName: string;
        subjectKey: string;
        subjectLabel: string;
        tested: number;
        weakCount: number;
        specialCount: number;
        sumPct: number;
      }
    >();

    classFilteredProfiles.forEach((p) => {
      p.topicBreakdown.forEach((t) => {
        if (selectedSubjectKey !== 'ALL' && t.subjectKey !== selectedSubjectKey) return;
        let acc = map.get(t.topicKey);
        if (!acc) {
          acc = {
            topicKey: t.topicKey,
            topicName: t.topicName,
            subjectKey: t.subjectKey,
            subjectLabel: t.subjectLabel,
            tested: 0,
            weakCount: 0,
            specialCount: 0,
            sumPct: 0,
          };
          map.set(t.topicKey, acc);
        }
        acc.tested += 1;
        acc.sumPct += t.avgPct;
        if (t.status === 'Weak') acc.weakCount += 1;
        if (t.status === 'Special') acc.specialCount += 1;
      });
    });

    return Array.from(map.values())
      .map((x) => ({
        ...x,
        avgPct: x.tested > 0 ? Math.round((x.sumPct / x.tested) * 10) / 10 : 0,
      }))
      .sort((a, b) => b.weakCount - a.weakCount || a.avgPct - b.avgPct);
  }, [classFilteredProfiles, selectedSubjectKey]);

  // Reset topic filter if no longer valid
  useEffect(() => {
    if (
      selectedTopicKey !== 'ALL' &&
      !filteredTopics.some((t) => t.topicKey === selectedTopicKey)
    ) {
      setSelectedTopicKey('ALL');
    }
  }, [filteredTopics, selectedTopicKey]);

  // Filter & Sort visible rows
  const visibleProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const list = classFilteredProfiles.filter((p) => {
      if (categoryFilter === 'Weak' && p.category !== 'Weak') return false;
      if (categoryFilter === 'Good' && p.category !== 'Good') return false;
      if (categoryFilter === 'Strong' && p.category !== 'Strong') return false;
      if (categoryFilter === 'Unevaluated' && p.category !== 'Unevaluated') return false;
      if (categoryFilter === 'falling' && (p.trendDelta === null || p.trendDelta > -2)) return false;

      if (selectedSubjectKey !== 'ALL') {
        const hasSubj =
          p.subjectBreakdown.some((s) => s.subjectKey === selectedSubjectKey) ||
          p.manualTags.some((t) => t.subject.toLowerCase().includes(selectedSubjectKey));
        if (!hasSubj) return false;
      }

      if (selectedTopicKey !== 'ALL') {
        const hasTopic = p.topicBreakdown.some((t) => t.topicKey === selectedTopicKey);
        if (!hasTopic) return false;
      }

      if (q) {
        const haystack = [
          p.student.Student_Name,
          p.studentId,
          p.student.Roll_Number,
          p.classDisplayName,
          ...p.subjectBreakdown.map((s) => s.subjectLabel),
          ...p.topicBreakdown.map((t) => t.topicName),
          ...p.manualTags.map((t) => `${t.topicOrSkill} ${t.subject} ${t.note || ''}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const getSubjectScore = (p: StudentIntelligenceProfile) => {
      if (selectedSubjectKey === 'ALL') return p.overallPct;
      return p.subjectBreakdown.find((s) => s.subjectKey === selectedSubjectKey)?.avgPct ?? null;
    };

    const getTopicScore = (p: StudentIntelligenceProfile) => {
      if (selectedTopicKey === 'ALL') return getSubjectScore(p);
      return p.topicBreakdown.find((t) => t.topicKey === selectedTopicKey)?.avgPct ?? null;
    };

    return [...list].sort((a, b) => {
      if (sortBy === 'weakest_first') {
        if (a.overallPct === null && b.overallPct === null) return 0;
        if (a.overallPct === null) return 1;
        if (b.overallPct === null) return -1;
        return a.overallPct - b.overallPct;
      }
      if (sortBy === 'strongest_first') {
        if (a.overallPct === null && b.overallPct === null) return 0;
        if (a.overallPct === null) return 1;
        if (b.overallPct === null) return -1;
        return b.overallPct - a.overallPct;
      }
      if (sortBy === 'subject_low') {
        const sa = getSubjectScore(a);
        const sb = getSubjectScore(b);
        if (sa === null && sb === null) return 0;
        if (sa === null) return 1;
        if (sb === null) return -1;
        return sa - sb;
      }
      if (sortBy === 'subject_high') {
        const sa = getSubjectScore(a);
        const sb = getSubjectScore(b);
        if (sa === null && sb === null) return 0;
        if (sa === null) return 1;
        if (sb === null) return -1;
        return sb - sa;
      }
      if (sortBy === 'topic_low') {
        const ta = getTopicScore(a);
        const tb = getTopicScore(b);
        if (ta === null && tb === null) return 0;
        if (ta === null) return 1;
        if (tb === null) return -1;
        return ta - tb;
      }
      if (sortBy === 'biggest_drop') {
        const da = a.trendDelta ?? 999;
        const db = b.trendDelta ?? 999;
        return da - db;
      }
      if (sortBy === 'most_improved') {
        const da = a.trendDelta ?? -999;
        const db = b.trendDelta ?? -999;
        return db - da;
      }
      if (sortBy === 'hw_incomplete') {
        return b.hwIncomplete - a.hwIncomplete;
      }
      if (sortBy === 'att_low') {
        const aa = a.attendancePct ?? 999;
        const ab = b.attendancePct ?? 999;
        return aa - ab;
      }
      return 0;
    });
  }, [
    classFilteredProfiles,
    categoryFilter,
    selectedSubjectKey,
    selectedTopicKey,
    searchQuery,
    sortBy,
  ]);

  const activeProfile = useMemo(
    () =>
      activeProfileId
        ? intelligence.profiles.find((p) => p.studentId === activeProfileId) || null
        : null,
    [activeProfileId, intelligence.profiles]
  );

  const handleSaveNewTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProfile || !tagTopicInput.trim()) return;
    setIsSavingTag(true);
    try {
      const nowIst = getLocalTimestamp();
      const newTag: StudentSkillTagRecord = {
        id: `TAG-${activeProfile.studentId}-${Date.now().toString(36)}`,
        studentId: activeProfile.studentId,
        studentName: activeProfile.student.Student_Name,
        className: activeProfile.classDisplayName,
        tagType: tagTypeInput,
        subject: tagSubjectInput.trim() || 'General',
        topicOrSkill: tagTopicInput.trim(),
        note: tagNoteInput.trim(),
        taggedBy: currentUser.name || (isManager ? 'Principal / Manager' : 'Teacher'),
        taggedById: currentUser.id || '',
        createdAt: nowIst,
        updatedAt: nowIst,
      };
      const res = await saveStudentSkillTagDualSync(newTag);
      setSkillTags(res.tags);
      setTagTopicInput('');
      setTagNoteInput('');
      setSyncNotice(
        res.sheetSynced
          ? `✅ ${activeProfile.student.Student_Name} का टैग Google Sheet (Student_Skill_Tags) में सेव हो गया!`
          : `⚡ ${activeProfile.student.Student_Name} का टैग पोर्टल में सेव हो गया!`
      );
    } finally {
      setIsSavingTag(false);
    }
  };

  const handleDeleteTag = async (id: string) => {
    const res = await deleteStudentSkillTagDualSync(id);
    setSkillTags(res.tags);
  };

  const handleSendWhatsAppGuidance = (p: StudentIntelligenceProfile) => {
    const mobile = String(p.student.Parent_Mobile || '').replace(/\D/g, '');
    const strongStr =
      p.strongSubjects.length > 0
        ? p.strongSubjects.slice(0, 3).map((s) => `${s.subjectLabel} (${s.avgPct}%)`).join(', ')
        : p.specialTopics.slice(0, 2).map((t) => `${t.topicName} (${t.avgPct}%)`).join(', ') || 'नियमित प्रयास';
    const weakSubjStr =
      p.weakSubjects.length > 0
        ? p.weakSubjects.slice(0, 3).map((s) => `${s.subjectLabel} (${s.avgPct}%)`).join(', ')
        : '';
    const weakTopicStr =
      p.weakTopics.length > 0
        ? p.weakTopics.slice(0, 3).map((t) => `${t.subjectLabel}: ${t.topicName} (${t.avgPct}%)`).join(', ')
        : '';

    const msg =
      `*${schoolCfg.schoolName} — Academic Guidance Report*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `*${getParentGreeting(schoolCfg)},*\n\n` +
      `Please find the subject-wise and topic-wise learning progress for your ward:\n\n` +
      `👤 *Student:* *${p.student.Student_Name}* (ID: ${p.studentId})\n` +
      `📊 *Overall Score:* ${p.overallPct !== null ? `${p.overallPct}%` : 'Evaluation in Progress'} (${p.category})\n` +
      `🌟 *Strong Areas:* ${strongStr}\n` +
      (weakSubjStr ? `⚠️ *Subjects Needing Focus:* ${weakSubjStr}\n` : '') +
      (weakTopicStr ? `📌 *Topics for Practice:* ${weakTopicStr}\n` : '') +
      (p.attendancePct !== null ? `📅 *Attendance:* ${p.attendancePct}%\n` : '') +
      (p.homeworkPct !== null ? `📝 *Homework Completion:* ${p.homeworkPct}%\n` : '') +
      `\n_(कृपया घर पर कमज़ोर टॉपिक का नियमित अभ्यास कराएँ। किसी भी सहायता के लिए विद्यालय में संपर्क करें।)_\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `_Warm Regards,_\n` +
      `*Academic Office — ${schoolCfg.schoolDisplayName}*`;

    logWhatsappAlertBackup({
      alertType: 'WhatsApp Alert',
      recipientType: 'Parent',
      recipientId: p.studentId,
      recipientName: p.student.Student_Name,
      classOrRole: p.classDisplayName,
      mobile,
      summary: msg.slice(0, 240),
      sentBy: currentUser.name || 'School Staff',
    });

    const encoded = encodeURIComponent(msg);
    const url =
      mobile.length >= 10
        ? `https://wa.me/91${mobile.slice(-10)}?text=${encoded}`
        : `https://wa.me/?text=${encoded}`;
    window.open(url, '_blank');
  };

  const handlePrintFilteredList = () => {
    setIsPrinting(true);
    document.body.classList.add('printing-performance-report');
    setTimeout(() => {
      window.print();
      setTimeout(() => {
        document.body.classList.remove('printing-performance-report');
        setIsPrinting(false);
      }, 300);
    }, 150);
  };

  const renderCategoryBadge = (cat: StudentIntelligenceProfile['category']) => {
    if (cat === 'Strong') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
          <i className="fa-solid fa-star text-[9px]"></i>
          Strong
        </span>
      );
    }
    if (cat === 'Good') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200 text-[11px] font-bold">
          <i className="fa-solid fa-thumbs-up text-[9px]"></i>
          Good
        </span>
      );
    }
    if (cat === 'Weak') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200 text-[11px] font-bold">
          <i className="fa-solid fa-triangle-exclamation text-[9px]"></i>
          Weak
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-semibold">
        Pending
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* TOP CONTROL HEADER */}
      <div className="no-print bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                School-Wide Student Strength, Subject & Topic Analyzer
              </h3>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 tabular-nums">
                Strong ≥ {strongCutoff}% · Weak &lt; {weakCutoff}%
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              पूरे स्कूल के Weak / Good / Strong बच्चे, Subject-wise पकड़, Weekly Test Topic कमज़ोरी व Special Talents एक ही जगह।
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={thresholdMode}
              onChange={(e) => setThresholdMode(e.target.value as 'standard' | 'strict' | 'focus')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800 whitespace-nowrap"
              title="Strong / Weak Cutoffs"
            >
              <option value="standard">Standard (≥80% Strong / &lt;60% Weak)</option>
              <option value="strict">Strict (≥85% Strong / &lt;60% Weak)</option>
              <option value="focus">Lenient (≥75% Strong / &lt;50% Weak)</option>
            </select>

            {isManager && pendingMarks.length > 0 && (
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-[11px] font-bold text-amber-900 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={includePendingDrafts}
                  onChange={(e) => setIncludePendingDrafts(e.target.checked)}
                  className="rounded border-amber-400"
                />
                <span>Pending Drafts ({pendingMarks.length})</span>
              </label>
            )}

            <button
              type="button"
              onClick={handleManualSyncTags}
              disabled={isSyncingTags}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <i className={`fa-solid fa-arrows-rotate ${isSyncingTags ? 'fa-spin' : 'text-emerald-600'}`}></i>
              <span>{isSyncingTags ? 'Syncing...' : 'Sync Skill Tags'}</span>
            </button>

            <button
              type="button"
              onClick={handlePrintFilteredList}
              disabled={isPrinting}
              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <i className="fa-solid fa-print"></i>
              <span>Print Remedial / Focus PDF</span>
            </button>
          </div>
        </div>

        {syncNotice && (
          <div className="mt-3 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center justify-between">
            <span>{syncNotice}</span>
            <button
              type="button"
              onClick={() => setSyncNotice(null)}
              className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}
      </div>

      {/* PRINTABLE WRAPPER */}
      <div id="printable-performance-report-sheet" className="space-y-4">
        {/* Print-only header */}
        <div className="hidden print:flex items-center justify-between border-b-2 border-slate-800 pb-2 mb-3">
          <div>
            <h1 className="text-lg font-black text-slate-900">
              {schoolCfg.schoolDisplayName} — Student Strength & Topic Focus List
            </h1>
            <p className="text-xs text-slate-600">
              Scope: {selectedClass === 'ALL' ? 'All Classes' : selectedClass} | Category: {categoryFilter} | Subject: {selectedSubjectKey} | Total Listed: {visibleProfiles.length}
            </p>
          </div>
          <div className="text-right text-xs text-slate-600 tabular-nums">
            School Avg: {scopedSummary.avgPct}% | Weak: {scopedSummary.weakCount} | Good: {scopedSummary.goodCount} | Strong: {scopedSummary.strongCount}
          </div>
        </div>

        {/* 4 CLICKABLE KPI CARDS */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`text-left rounded-2xl p-4 border transition cursor-pointer ${
              categoryFilter === 'all'
                ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                : 'bg-white text-slate-900 border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className={`text-[11px] font-bold uppercase tracking-wider ${categoryFilter === 'all' ? 'text-slate-300' : 'text-slate-500'}`}>
                {selectedClass === 'ALL' ? 'Total School Students' : `Class ${selectedClass}`}
              </span>
              <i className={`fa-solid fa-users text-sm ${categoryFilter === 'all' ? 'text-amber-300' : 'text-slate-400'}`}></i>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
              <span className="text-2xl font-black">{scopedSummary.totalStudents}</span>
              <span className={`text-xs font-semibold ${categoryFilter === 'all' ? 'text-slate-300' : 'text-slate-500'}`}>
                ({scopedSummary.evaluatedCount} evaluated · Avg {scopedSummary.avgPct}%)
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setCategoryFilter(categoryFilter === 'Strong' ? 'all' : 'Strong')}
            className={`text-left rounded-2xl p-4 border transition cursor-pointer ${
              categoryFilter === 'Strong'
                ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                : 'bg-white text-slate-900 border-slate-200 hover:border-emerald-300'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className={`text-[11px] font-bold uppercase tracking-wider ${categoryFilter === 'Strong' ? 'text-emerald-100' : 'text-emerald-700'}`}>
                Strong / Special (≥{strongCutoff}%)
              </span>
              <i className={`fa-solid fa-star text-sm ${categoryFilter === 'Strong' ? 'text-amber-300' : 'text-emerald-600'}`}></i>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
              <span className="text-2xl font-black">{scopedSummary.strongCount}</span>
              <span className={`text-xs font-semibold ${categoryFilter === 'Strong' ? 'text-emerald-100' : 'text-slate-500'}`}>
                {scopedSummary.evaluatedCount > 0
                  ? `${Math.round((scopedSummary.strongCount / scopedSummary.evaluatedCount) * 100)}% of evaluated`
                  : 'Click to filter'}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setCategoryFilter(categoryFilter === 'Good' ? 'all' : 'Good')}
            className={`text-left rounded-2xl p-4 border transition cursor-pointer ${
              categoryFilter === 'Good'
                ? 'bg-blue-700 text-white border-blue-700 shadow-sm'
                : 'bg-white text-slate-900 border-slate-200 hover:border-blue-300'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className={`text-[11px] font-bold uppercase tracking-wider ${categoryFilter === 'Good' ? 'text-blue-100' : 'text-blue-700'}`}>
                Good / Steady ({weakCutoff}–{strongCutoff - 1}%)
              </span>
              <i className={`fa-solid fa-thumbs-up text-sm ${categoryFilter === 'Good' ? 'text-blue-100' : 'text-blue-600'}`}></i>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
              <span className="text-2xl font-black">{scopedSummary.goodCount}</span>
              <span className={`text-xs font-semibold ${categoryFilter === 'Good' ? 'text-blue-100' : 'text-slate-500'}`}>
                {scopedSummary.evaluatedCount > 0
                  ? `${Math.round((scopedSummary.goodCount / scopedSummary.evaluatedCount) * 100)}% of evaluated`
                  : 'Click to filter'}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setCategoryFilter(categoryFilter === 'Weak' ? 'all' : 'Weak')}
            className={`text-left rounded-2xl p-4 border transition cursor-pointer ${
              categoryFilter === 'Weak'
                ? 'bg-rose-700 text-white border-rose-700 shadow-sm'
                : 'bg-white text-slate-900 border-slate-200 hover:border-rose-300'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className={`text-[11px] font-bold uppercase tracking-wider ${categoryFilter === 'Weak' ? 'text-rose-100' : 'text-rose-700'}`}>
                Weak / Focus (&lt;{weakCutoff}%)
              </span>
              <i className={`fa-solid fa-triangle-exclamation text-sm ${categoryFilter === 'Weak' ? 'text-amber-300' : 'text-rose-600'}`}></i>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
              <span className="text-2xl font-black">{scopedSummary.weakCount}</span>
              <span className={`text-xs font-semibold ${categoryFilter === 'Weak' ? 'text-rose-100' : 'text-slate-500'}`}>
                {scopedSummary.fallingCount > 0
                  ? `${scopedSummary.fallingCount} falling trend ↓`
                  : 'Click to filter'}
              </span>
            </div>
          </button>
        </div>

        {/* CLASS-BY-CLASS STRENGTH MATRIX (WHEN ALL CLASSES SELECTED) */}
        {selectedClass === 'ALL' && intelligence.classRows.length > 1 && (
          <div className="no-print bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
            <div className="flex items-center justify-between mb-2.5">
              <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                <i className="fa-solid fa-layer-group text-sky-600"></i>
                <span>Class-Wise Weak / Good / Strong Snapshot (क्लिक करके कक्षा चुनें)</span>
              </h4>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {intelligence.classRows.length} Classes
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
              {intelligence.classRows.map((row) => {
                const evalBase = Math.max(1, row.evaluatedCount);
                const sPct = Math.round((row.strongCount / evalBase) * 100);
                const gPct = Math.round((row.goodCount / evalBase) * 100);
                const wPct = Math.max(0, 100 - sPct - gPct);
                return (
                  <button
                    key={row.classKey}
                    type="button"
                    onClick={() => setSelectedClass(row.classKey)}
                    className="text-left p-2.5 rounded-xl border border-slate-200 hover:border-sky-400 hover:bg-sky-50/40 transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-black text-slate-900 truncate">
                        {row.classDisplayName}
                      </span>
                      <span className="text-[11px] font-bold text-slate-600 tabular-nums">
                        {row.classAvgPct !== null ? `${row.classAvgPct}%` : '—'}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                      {row.evaluatedCount > 0 && (
                        <>
                          <div className="bg-emerald-500 h-full" style={{ width: `${sPct}%` }} />
                          <div className="bg-blue-500 h-full" style={{ width: `${gPct}%` }} />
                          <div className="bg-rose-500 h-full" style={{ width: `${wPct}%` }} />
                        </>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[10px] font-bold tabular-nums">
                      <span className="text-emerald-700">S:{row.strongCount}</span>
                      <span className="text-blue-700">G:{row.goodCount}</span>
                      <span className="text-rose-700">W:{row.weakCount}</span>
                      <span className="text-slate-400">T:{row.totalStudents}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* TOPIC HOTSPOTS BAR (WEEKLY TEST TOPICS NEEDING ATTENTION) */}
        {filteredTopics.length > 0 && (
          <div className="no-print bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                <i className="fa-solid fa-fire text-rose-600"></i>
                <span>Topic-Wise Focus Hotspots (Weekly Tests से पहचाने गए टॉपिक)</span>
              </div>
              {selectedTopicKey !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSelectedTopicKey('ALL')}
                  className="text-[11px] font-bold text-sky-700 hover:underline cursor-pointer"
                >
                  Topic Filter हटाएँ
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {filteredTopics.slice(0, 10).map((tp) => {
                const isActive = selectedTopicKey === tp.topicKey;
                return (
                  <button
                    key={tp.topicKey}
                    type="button"
                    onClick={() => {
                      if (isActive) {
                        setSelectedTopicKey('ALL');
                      } else {
                        setSelectedSubjectKey(tp.subjectKey);
                        setSelectedTopicKey(tp.topicKey);
                        setSortBy('topic_low');
                      }
                    }}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer tabular-nums ${
                      isActive
                        ? 'bg-rose-700 text-white border-rose-700'
                        : tp.weakCount > 0
                        ? 'bg-rose-50 text-rose-900 border-rose-200 hover:bg-rose-100'
                        : 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100'
                    }`}
                  >
                    <span>
                      {tp.subjectLabel}: {tp.topicName}
                    </span>
                    <span className="opacity-80">
                      ({tp.weakCount} weak · {tp.avgPct}%)
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* MULTI-FILTER & SORT TOOLBAR */}
        <div className="no-print bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <div className="lg:col-span-2">
              <label className="block text-[10px] font-bold text-slate-500 mb-1">
                Search Student / Topic / Skill Tag
              </label>
              <div className="relative">
                <i className="fa-solid fa-magnifying-glass text-slate-400 text-xs absolute left-3 top-1/2 -translate-y-1/2"></i>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="नाम, Roll No, Topic या Skill खोजें..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-medium text-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-1">Class</label>
              <select
                value={selectedClass}
                onChange={(e) => setSelectedClass(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800"
              >
                <option value="ALL">All Classes ({intelligence.profiles.length})</option>
                {intelligence.classRows.map((r) => (
                  <option key={r.classKey} value={r.classKey}>
                    {r.classDisplayName} ({r.totalStudents})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-1">Category</label>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as CategoryFilter)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800"
              >
                <option value="all">All Categories</option>
                <option value="Weak">Weak (&lt;{weakCutoff}%)</option>
                <option value="Good">Good ({weakCutoff}–{strongCutoff - 1}%)</option>
                <option value="Strong">Strong (≥{strongCutoff}%)</option>
                <option value="falling">Falling Trend (↓)</option>
                <option value="Unevaluated">Not Evaluated Yet</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-1">Subject</label>
              <select
                value={selectedSubjectKey}
                onChange={(e) => setSelectedSubjectKey(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800"
              >
                <option value="ALL">All Subjects</option>
                {intelligence.availableSubjects.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-1">
                Topic / Sort By
              </label>
              <div className="flex gap-1.5">
                <select
                  value={selectedTopicKey}
                  onChange={(e) => setSelectedTopicKey(e.target.value)}
                  className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800"
                  title="Filter by Weekly Test Topic"
                >
                  <option value="ALL">All Topics</option>
                  {filteredTopics.map((tp) => (
                    <option key={tp.topicKey} value={tp.topicKey}>
                      {tp.topicName} ({tp.weakCount}W)
                    </option>
                  ))}
                </select>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                  className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800"
                  title="Sort Order"
                >
                  <option value="weakest_first">Weakest First</option>
                  <option value="strongest_first">Toppers First</option>
                  <option value="subject_low">Subject: Low→High</option>
                  <option value="subject_high">Subject: High→Low</option>
                  <option value="topic_low">Topic: Low→High</option>
                  <option value="biggest_drop">Biggest Drop ↓</option>
                  <option value="most_improved">Most Improved ↑</option>
                  <option value="hw_incomplete">HW Incomplete</option>
                  <option value="att_low">Low Attendance</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* STUDENT INTELLIGENCE TABLE */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
            <span className="font-black text-slate-800">
              Showing {visibleProfiles.length} of {classFilteredProfiles.length} Students
            </span>
            {(selectedClass !== 'ALL' ||
              categoryFilter !== 'all' ||
              selectedSubjectKey !== 'ALL' ||
              selectedTopicKey !== 'ALL' ||
              searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedClass('ALL');
                  setCategoryFilter('all');
                  setSelectedSubjectKey('ALL');
                  setSelectedTopicKey('ALL');
                  setSearchQuery('');
                }}
                className="no-print text-xs font-bold text-sky-700 hover:underline cursor-pointer"
              >
                Reset All Filters
              </button>
            )}
          </div>

          {visibleProfiles.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              चुने गए फ़िल्टर के अनुसार कोई छात्र नहीं मिला।
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 border-b border-slate-200 text-[11px] uppercase tracking-wider">
                    <th className="py-2.5 px-3 font-black">Student</th>
                    <th className="py-2.5 px-2.5 font-black text-center">Score & Level</th>
                    <th className="py-2.5 px-2.5 font-black text-center">Trend</th>
                    <th className="py-2.5 px-3 font-black">Strong Subjects & Special Topics</th>
                    <th className="py-2.5 px-3 font-black">Weak Subjects & Weak Topics</th>
                    <th className="py-2.5 px-2.5 font-black text-center">Att. / HW</th>
                    <th className="no-print py-2.5 px-3 font-black text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {visibleProfiles.slice(0, 200).map((p) => {
                    const subjScore =
                      selectedSubjectKey !== 'ALL'
                        ? p.subjectBreakdown.find((s) => s.subjectKey === selectedSubjectKey)
                        : null;
                    const topicScore =
                      selectedTopicKey !== 'ALL'
                        ? p.topicBreakdown.find((t) => t.topicKey === selectedTopicKey)
                        : null;

                    return (
                      <tr key={p.studentId} className="hover:bg-slate-50/80 align-top">
                        <td className="py-2.5 px-3">
                          <div className="font-black text-slate-900">{p.student.Student_Name}</div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {p.classDisplayName} · Roll {p.student.Roll_Number || '—'} · {p.studentId}
                          </div>
                          {p.manualTags.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {p.manualTags.slice(0, 2).map((tag) => {
                                const meta = TAG_TYPE_META[tag.tagType] || TAG_TYPE_META.Special;
                                return (
                                  <span
                                    key={tag.id}
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-bold ${meta.badgeClass}`}
                                  >
                                    <i className={`fa-solid ${meta.icon} text-[8px]`}></i>
                                    {tag.topicOrSkill}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-2.5 text-center tabular-nums">
                          <div className="font-black text-slate-900 text-sm">
                            {p.overallPct !== null ? `${p.overallPct}%` : '—'}
                          </div>
                          <div className="mt-0.5">{renderCategoryBadge(p.category)}</div>
                          {subjScore && (
                            <div className="mt-1 text-[10px] font-bold text-sky-800">
                              {subjScore.subjectLabel}: {subjScore.avgPct}%
                            </div>
                          )}
                          {topicScore && (
                            <div className="text-[10px] font-bold text-rose-700">
                              Topic: {topicScore.avgPct}%
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-2.5 text-center tabular-nums">
                          {p.trendDelta === null ? (
                            <span className="text-slate-400">—</span>
                          ) : p.trendDelta > 1 ? (
                            <span className="inline-flex items-center gap-0.5 font-black text-emerald-700">
                              ↑ +{p.trendDelta}%
                            </span>
                          ) : p.trendDelta < -1 ? (
                            <span className="inline-flex items-center gap-0.5 font-black text-rose-700">
                              ↓ {p.trendDelta}%
                            </span>
                          ) : (
                            <span className="font-bold text-slate-500">→ {p.trendDelta}%</span>
                          )}
                        </td>

                        <td className="py-2.5 px-3 max-w-[240px]">
                          <div className="flex flex-wrap gap-1">
                            {p.strongSubjects.slice(0, 3).map((s) => (
                              <span
                                key={s.subjectKey}
                                className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold tabular-nums"
                              >
                                {s.isTopInClass ? '★ ' : ''}
                                {s.subjectLabel} {s.avgPct}%
                              </span>
                            ))}
                            {p.specialTopics.slice(0, 2).map((t) => (
                              <span
                                key={t.topicKey}
                                className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-semibold tabular-nums"
                              >
                                Topic: {t.topicName} ({t.avgPct}%)
                              </span>
                            ))}
                            {p.strongSubjects.length === 0 && p.specialTopics.length === 0 && (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 max-w-[240px]">
                          <div className="flex flex-wrap gap-1">
                            {p.weakSubjects.slice(0, 3).map((s) => (
                              <span
                                key={s.subjectKey}
                                className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200 text-[10px] font-bold tabular-nums"
                              >
                                {s.subjectLabel} {s.avgPct}%
                              </span>
                            ))}
                            {p.weakTopics.slice(0, 2).map((t) => (
                              <span
                                key={t.topicKey}
                                className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200 text-[10px] font-semibold tabular-nums"
                              >
                                {t.topicName} ({t.avgPct}%)
                              </span>
                            ))}
                            {p.weakSubjects.length === 0 && p.weakTopics.length === 0 && (
                              <span className="text-[11px] text-emerald-700 font-semibold">
                                {p.overallPct !== null ? 'No weak subject/topic' : '—'}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-2.5 text-center tabular-nums text-[11px]">
                          <div className={p.attendancePct !== null && p.attendancePct < 75 ? 'text-rose-700 font-bold' : 'text-slate-700 font-semibold'}>
                            Att: {p.attendancePct !== null ? `${p.attendancePct}%` : '—'}
                          </div>
                          <div className={p.hwIncomplete > 2 ? 'text-amber-700 font-bold' : 'text-slate-500'}>
                            HW: {p.homeworkPct !== null ? `${p.homeworkPct}%` : '—'}
                          </div>
                        </td>

                        <td className="no-print py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveProfileId(p.studentId);
                                setTagSubjectInput(
                                  p.weakSubjects[0]?.subjectLabel ||
                                    p.strongSubjects[0]?.subjectLabel ||
                                    'General'
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Profile / Tag
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSendWhatsAppGuidance(p)}
                              className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                              title="Parent को WhatsApp मार्गदर्शन भेजें"
                            >
                              <i className="fa-brands fa-whatsapp"></i>
                            </button>
                          </div>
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

      {/* STUDENT FULL PROFILE & SKILL TAG MODAL */}
      {activeProfile && (
        <div className="no-print fixed inset-0 z-[120] bg-slate-950/70 backdrop-blur-xs flex items-start justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-3xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto flex flex-col max-h-[92vh]">
            {/* Modal Header */}
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-black">{activeProfile.student.Student_Name}</h3>
                  {renderCategoryBadge(activeProfile.category)}
                </div>
                <p className="text-xs text-slate-300 mt-0.5 tabular-nums">
                  {activeProfile.classDisplayName} · Roll No: {activeProfile.student.Roll_Number || '—'} · ID: {activeProfile.studentId} · Overall: {activeProfile.overallPct !== null ? `${activeProfile.overallPct}%` : 'Pending'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSendWhatsAppGuidance(activeProfile)}
                  className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black flex items-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-brands fa-whatsapp"></i>
                  <span>Send WhatsApp Report</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveProfileId(null)}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-5">
              {/* Root Cause Attendance & Homework Mini Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-500 block font-bold">Exam Average</span>
                  <strong className="text-base font-black text-slate-900">
                    {activeProfile.examAvgPct !== null ? `${activeProfile.examAvgPct}%` : '—'}
                  </strong>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-500 block font-bold">Weekly Tests Avg</span>
                  <strong className="text-base font-black text-slate-900">
                    {activeProfile.weeklyAvgPct !== null ? `${activeProfile.weeklyAvgPct}%` : '—'}
                  </strong>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-500 block font-bold">Attendance</span>
                  <strong className={`text-base font-black ${activeProfile.attendancePct !== null && activeProfile.attendancePct < 75 ? 'text-rose-700' : 'text-emerald-700'}`}>
                    {activeProfile.attendancePct !== null ? `${activeProfile.attendancePct}%` : '—'}
                  </strong>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-500 block font-bold">Homework Done</span>
                  <strong className="text-base font-black text-slate-900">
                    {activeProfile.homeworkPct !== null
                      ? `${activeProfile.homeworkPct}% (${activeProfile.hwCompleted}/${activeProfile.hwTotal})`
                      : '—'}
                  </strong>
                </div>
              </div>

              {/* Subject-wise Breakdown */}
              <div>
                <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider mb-2">
                  Subject-Wise Performance (मज़बूत और कमज़ोर विषय)
                </h4>
                {activeProfile.subjectBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-500">अभी कोई Subject अंक दर्ज नहीं हैं।</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {activeProfile.subjectBreakdown.map((sb) => (
                      <div
                        key={sb.subjectKey}
                        className="p-3 rounded-xl border border-slate-200 bg-white flex flex-col gap-1.5"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-black text-slate-900">
                            {sb.isTopInClass ? '★ ' : ''}
                            {sb.subjectLabel}
                          </span>
                          <span
                            className={`font-black tabular-nums ${
                              sb.status === 'Strong'
                                ? 'text-emerald-700'
                                : sb.status === 'Good'
                                ? 'text-blue-700'
                                : 'text-rose-700'
                            }`}
                          >
                            {sb.avgPct}% ({sb.status})
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              sb.status === 'Strong'
                                ? 'bg-emerald-500'
                                : sb.status === 'Good'
                                ? 'bg-blue-500'
                                : 'bg-rose-500'
                            }`}
                            style={{ width: `${Math.min(100, sb.avgPct)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-slate-500 tabular-nums">
                          <span>
                            Exam: {sb.examPct !== null ? `${sb.examPct}%` : '—'} | WT:{' '}
                            {sb.weeklyPct !== null ? `${sb.weeklyPct}%` : '—'}
                          </span>
                          {sb.hwPct !== null && <span>HW: {sb.hwPct}%</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Topic-wise Weekly Test Mastery */}
              <div>
                <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider mb-2">
                  Topic / Chapter Mastery (साप्ताहिक टेस्ट के अनुसार)
                </h4>
                {activeProfile.topicBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    इस छात्र के साप्ताहिक टेस्ट टॉपिक रिकॉर्ड अभी उपलब्ध नहीं हैं।
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {activeProfile.topicBreakdown.map((tp) => (
                      <div
                        key={tp.topicKey}
                        className={`px-3 py-1.5 rounded-xl border text-xs font-bold tabular-nums ${
                          tp.status === 'Special'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : tp.status === 'Good'
                            ? 'bg-blue-50 border-blue-200 text-blue-900'
                            : 'bg-rose-50 border-rose-200 text-rose-900'
                        }`}
                      >
                        <div>
                          {tp.subjectLabel} · {tp.topicName}
                        </div>
                        <div className="text-[10px] opacity-80">
                          {tp.avgPct}% ({tp.status}) · {tp.attempts} test
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Teacher / Manager Special & Focus Tags (Synced to Student_Skill_Tags Sheet) */}
              <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                    Teacher Special & Focus Tags (Google Sheet Synced)
                  </h4>
                  <span className="text-[10px] font-bold text-slate-500">
                    Tab: Student_Skill_Tags
                  </span>
                </div>

                {activeProfile.manualTags.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {activeProfile.manualTags.map((tag) => {
                      const meta = TAG_TYPE_META[tag.tagType] || TAG_TYPE_META.Special;
                      return (
                        <div
                          key={tag.id}
                          className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-xl border text-xs font-bold ${meta.badgeClass}`}
                        >
                          <i className={`fa-solid ${meta.icon} text-[10px]`}></i>
                          <span>
                            {tag.subject}: {tag.topicOrSkill}
                            {tag.note ? ` — ${tag.note}` : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteTag(tag.id)}
                            className="opacity-60 hover:opacity-100 cursor-pointer"
                            title="Remove Tag"
                          >
                            ✕
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <form onSubmit={handleSaveNewTag} className="space-y-2.5 pt-2 border-t border-slate-200">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={tagTypeInput}
                      onChange={(e) => setTagTypeInput(e.target.value as StudentSkillTagType)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800"
                    >
                      <option value="Special">🌟 Special / Talent</option>
                      <option value="Weak_Topic">⚠️ Weak Topic / Need Help</option>
                      <option value="Focus_Area">🎯 Focus Area</option>
                      <option value="Co_Curricular">🏅 Co-Curricular / Activity</option>
                    </select>

                    <input
                      type="text"
                      value={tagSubjectInput}
                      onChange={(e) => setTagSubjectInput(e.target.value)}
                      placeholder="विषय (उदा. Maths / General)"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800"
                    />

                    <input
                      type="text"
                      value={tagTopicInput}
                      onChange={(e) => setTagTopicInput(e.target.value)}
                      placeholder="Topic / Skill (उदा. Fractions / Handwriting)"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800"
                      required
                    />
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {PRESET_SKILL_TOPICS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setTagTopicInput(preset)}
                        className="px-2 py-0.5 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-700 cursor-pointer"
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={tagNoteInput}
                      onChange={(e) => setTagNoteInput(e.target.value)}
                      placeholder="संक्षिप्त टिप्पणी (वैकल्पिक, उदा. रोज़ 10 मिनट अभ्यास की ज़रूरत)"
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                    <button
                      type="submit"
                      disabled={isSavingTag}
                      className="px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-black cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    >
                      {isSavingTag ? 'Saving...' : '+ Add Skill / Topic Tag'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
