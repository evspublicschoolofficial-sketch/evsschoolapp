import React, { useMemo, useState } from 'react';
import {
  AcademicsConfigSnapshot,
  ManagerTeacherAssignment,
  SchoolUser,
  TeacherAssignmentCategory,
} from '../types';
import {
  fetchAcademicsConfigFromServer,
  getTeacherAssignmentSubmission,
  isAssignmentTargetedToTeacher,
  parseTimestampMs,
  resolveTeacherCanonicalId,
  submitTeacherAssignmentCompletionToServer,
} from '../utils/academicsHelper';
import type { TeacherTabId } from './TeacherLeftSidebar';

export interface TeacherAssignedRoomSummary {
  roomNumber: string;
  totalStudents: number;
  sentCount: number;
  examDate?: string;
}

interface TeacherAssignmentsPanelProps {
  config: AcademicsConfigSnapshot;
  teacherUser: SchoolUser;
  teacherAssignedRooms?: TeacherAssignedRoomSummary[];
  mode?: 'home_banner' | 'full_page';
  onOpenTargetModule: (tab: TeacherTabId, openPeriodSubmission?: boolean) => void;
  onConfigUpdated: (nextConfig: AcademicsConfigSnapshot) => void;
  currentLang?: 'en' | 'hi';
}

const CATEGORY_META: Record<
  TeacherAssignmentCategory,
  {
    labelHi: string;
    labelEn: string;
    iconClass: string;
    targetTab: TeacherTabId;
    openPeriodSubmission?: boolean;
    actionLabelHi: string;
    actionLabelEn: string;
  }
> = {
  timetable_periods: {
    labelHi: 'पीरियड व टाइमटेबल',
    labelEn: 'Periods & Timetable',
    iconClass: 'fa-solid fa-calendar-week',
    targetTab: 'timetable',
    openPeriodSubmission: true,
    actionLabelHi: 'पीरियड चुनें व भेजें',
    actionLabelEn: 'Select & Submit Periods',
  },
  exam_marks: {
    labelHi: 'परीक्षा अंक व रिपोर्ट कार्ड',
    labelEn: 'Exam Marks & Report Card',
    iconClass: 'fa-solid fa-graduation-cap',
    targetTab: 'report_card',
    actionLabelHi: 'अंक दर्ज करें व भेजें',
    actionLabelEn: 'Enter & Submit Marks',
  },
  exam_seating: {
    labelHi: 'परीक्षा रूम व सीटिंग ड्यूटी',
    labelEn: 'Exam Room & Seating Duty',
    iconClass: 'fa-solid fa-chair',
    targetTab: 'seating_plan',
    actionLabelHi: 'रूम ड्यूटी संभालें',
    actionLabelEn: 'Manage Room Duty',
  },
  syllabus: {
    labelHi: 'सिलेबस प्लानर',
    labelEn: 'Syllabus Planner',
    iconClass: 'fa-solid fa-book-bookmark',
    targetTab: 'syllabus',
    actionLabelHi: 'सिलेबस अपडेट करें',
    actionLabelEn: 'Update Syllabus',
  },
  weekly_test: {
    labelHi: 'साप्ताहिक टेस्ट',
    labelEn: 'Weekly Test',
    iconClass: 'fa-solid fa-file-pen',
    targetTab: 'weekly_tests',
    actionLabelHi: 'टेस्ट अंक दर्ज करें',
    actionLabelEn: 'Enter Test Marks',
  },
  homework: {
    labelHi: 'गृहकार्य व डायरी',
    labelEn: 'Homework & Diary',
    iconClass: 'fa-solid fa-cloud-arrow-up',
    targetTab: 'upload',
    actionLabelHi: 'होमवर्क डालें',
    actionLabelEn: 'Post Homework',
  },
  custom: {
    labelHi: 'प्रबंधन कार्य',
    labelEn: 'Management Task',
    iconClass: 'fa-solid fa-clipboard-list',
    targetTab: 'assignments',
    actionLabelHi: 'विवरण देखें',
    actionLabelEn: 'View Details',
  },
};

export const TeacherAssignmentsPanel: React.FC<TeacherAssignmentsPanelProps> = ({
  config,
  teacherUser,
  teacherAssignedRooms = [],
  mode = 'home_banner',
  onOpenTargetModule,
  onConfigUpdated,
  currentLang = 'hi',
}) => {
  const isEn = currentLang === 'en';
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [completionNote, setCompletionNote] = useState<string>('');
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toastMsg, setToastMsg] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [fullFilter, setFullFilter] = useState<'actionable' | 'submitted' | 'verified' | 'all'>(
    'actionable'
  );

  const teacherMatchKeys = useMemo(() => {
    return new Set(
      [
        teacherUser.User_ID,
        teacherUser.Username,
        teacherUser.Mobile_number,
        teacherUser.Name,
      ]
        .map((v) => String(v || '').trim().toLowerCase())
        .filter(Boolean)
    );
  }, [teacherUser]);

  // Direct Manager-assigned tasks targeting this teacher
  const myManagerAssignments = useMemo(() => {
    const list = (config.teacherAssignments || []).filter(
      (a) =>
        a.sessionId === config.activeSessionId &&
        !a.isClosed &&
        isAssignmentTargetedToTeacher(a, teacherUser)
    );
    return list.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority === 'urgent' ? -1 : 1;
      return parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
    });
  }, [config.teacherAssignments, config.activeSessionId, teacherUser]);

  // Existing period proposals for this teacher
  const myProposals = useMemo(() => {
    return (config.teacherProposals || []).filter((p) => {
      if (p.sessionId !== config.activeSessionId) return false;
      const pTid = String(p.teacherId || '').trim().toLowerCase();
      const pName = String(p.teacherName || '').trim().toLowerCase();
      return (pTid && teacherMatchKeys.has(pTid)) || (pName && teacherMatchKeys.has(pName));
    });
  }, [config.teacherProposals, config.activeSessionId, teacherMatchKeys]);

  const rejectedProposalsCount = useMemo(
    () => myProposals.filter((p) => p.status === 'rejected').length,
    [myProposals]
  );

  // Smart System Auto-Assignments (only shown when genuinely pending!)
  const autoSystemTasks = useMemo(() => {
    const items: Array<{
      id: string;
      title: string;
      subtitle: string;
      urgent: boolean;
      badge: string;
      targetTab: TeacherTabId;
      openPeriodSubmission?: boolean;
      ctaLabel: string;
    }> = [];

    if (rejectedProposalsCount > 0) {
      items.push({
        id: 'auto_rejected_periods',
        title: isEn
          ? `Manager returned ${rejectedProposalsCount} period(s) for revision`
          : `मैनेजर ने आपके ${rejectedProposalsCount} पीरियड सुधार के लिए वापस भेजे हैं`,
        subtitle: isEn
          ? 'Please select the correct period/class and resubmit to the manager immediately.'
          : 'कृपया सही पीरियड/कक्षा चुनकर तुरंत मैनेजर को पुनः भेजें।',
        urgent: true,
        badge: isEn ? 'Revision Needed' : 'सुधार आवश्यक',
        targetTab: 'timetable',
        openPeriodSubmission: true,
        ctaLabel: isEn ? 'Fix & Resubmit →' : 'सुधारें व भेजें →',
      });
    } else {
      const hasManagerTimetableTask = myManagerAssignments.some(
        (a) =>
          a.category === 'timetable_periods' &&
          ['assigned', 'revision'].includes(getTeacherAssignmentSubmission(a, teacherUser).status)
      );
      const hasManagerMasterPeriods = (config.timetable || []).some((entry) => {
        if (entry.sessionId !== config.activeSessionId) return false;
        const eTid = String(entry.teacherId || '').trim().toLowerCase();
        const eName = String(entry.teacherName || '').trim().toLowerCase();
        return Boolean((eTid && teacherMatchKeys.has(eTid)) || (eName && teacherMatchKeys.has(eName)));
      });
      if (myProposals.length === 0 && !hasManagerTimetableTask && !hasManagerMasterPeriods) {
        items.push({
          id: 'auto_submit_periods',
          title: isEn
            ? 'Submit your periods, classes & subjects to Manager'
            : 'अपना पीरियड, कक्षा व विषय मैनेजर को भेजें',
          subtitle: isEn
            ? 'Select and submit all your periods (Period 1–8) for timetable preparation.'
            : 'टाइमटेबल तैयार करने हेतु अपने सभी पीरियड (पीरियड 1–8) चुनकर सबमिट करें।',
          urgent: false,
          badge: isEn ? 'Pending Task' : 'बाकी कार्य',
          targetTab: 'timetable',
          openPeriodSubmission: true,
          ctaLabel: isEn ? 'Fill & Submit Periods →' : 'पीरियड भरकर भेजें →',
        });
      }
    }

    const pendingRoomStudents = teacherAssignedRooms.reduce(
      (sum, r) => sum + Math.max(0, r.totalStudents - r.sentCount),
      0
    );
    if (pendingRoomStudents > 0) {
      items.push({
        id: 'auto_exam_room',
        title: isEn
          ? `Exam Room Duty: ${teacherAssignedRooms.map((r) => r.roomNumber).join(', ')}`
          : `परीक्षा रूम ड्यूटी: ${teacherAssignedRooms.map((r) => r.roomNumber).join(', ')}`,
        subtitle: isEn
          ? `${pendingRoomStudents} student(s) remain to be seated in the exam room as per seating plan.`
          : `${pendingRoomStudents} छात्रों को सीटिंग प्लान के अनुसार परीक्षा रूम में भेजना बाकी है।`,
        urgent: true,
        badge: isEn ? 'Room Duty' : 'रूम ड्यूटी',
        targetTab: 'seating_plan',
        ctaLabel: isEn ? 'Manage Room →' : 'रूम संभालें →',
      });
    }

    return items;
  }, [
    rejectedProposalsCount,
    myProposals.length,
    myManagerAssignments,
    teacherUser,
    teacherAssignedRooms,
    config.timetable,
    config.activeSessionId,
    teacherMatchKeys,
    isEn,
  ]);

  const categorizedManagerTasks = useMemo(() => {
    const actionable: Array<{ task: ManagerTeacherAssignment; subStatus: string; note?: string; feedback?: string }> = [];
    const submitted: Array<{ task: ManagerTeacherAssignment; subStatus: string; note?: string; submittedAt?: string }> = [];
    const verified: Array<{ task: ManagerTeacherAssignment; subStatus: string; note?: string; verifiedAt?: string }> = [];

    for (const task of myManagerAssignments) {
      const sub = getTeacherAssignmentSubmission(task, teacherUser);
      if (sub.status === 'assigned' || sub.status === 'revision') {
        actionable.push({
          task,
          subStatus: sub.status,
          note: sub.note,
          feedback: sub.managerFeedback,
        });
      } else if (sub.status === 'submitted') {
        submitted.push({
          task,
          subStatus: sub.status,
          note: sub.note,
          submittedAt: sub.submittedAt,
        });
      } else if (sub.status === 'verified') {
        verified.push({
          task,
          subStatus: sub.status,
          note: sub.note,
          verifiedAt: sub.verifiedAt,
        });
      }
    }
    return { actionable, submitted, verified };
  }, [myManagerAssignments, teacherUser]);

  const totalActionRequired = categorizedManagerTasks.actionable.length + autoSystemTasks.length;

  const handleRefreshTasks = async () => {
    setRefreshing(true);
    try {
      const fresh = await fetchAcademicsConfigFromServer(true);
      onConfigUpdated(fresh);
      setToastMsg({
        type: 'success',
        text: isEn ? '🔄 Assignment list refreshed!' : '🔄 असाइनमेंट सूची ताज़ा हो गई!',
      });
      setTimeout(() => setToastMsg(null), 2500);
    } finally {
      setRefreshing(false);
    }
  };

  const handleMarkCompleteAndSend = async (assignment: ManagerTeacherAssignment) => {
    const canonicalId = resolveTeacherCanonicalId(teacherUser);
    if (!canonicalId) {
      setToastMsg({
        type: 'error',
        text: isEn
          ? '⚠️ Teacher ID not found — please log in again.'
          : '⚠️ आपकी टीचर आईडी नहीं मिली — कृपया दोबारा लॉगिन करें।',
      });
      return;
    }
    if (
      assignment.category === 'timetable_periods' &&
      myProposals.length === 0 &&
      !completionNote.trim()
    ) {
      setToastMsg({
        type: 'error',
        text: isEn
          ? '⚠️ You have not submitted any periods yet — first open "Select & Submit Periods" to enter and submit your periods.'
          : '⚠️ आपने अभी कोई पीरियड सबमिट नहीं किया है — पहले "🚀 पीरियड चुनें व भेजें →" खोलकर अपने पीरियड भरें व सबमिट करें।',
      });
      return;
    }
    setSubmittingId(assignment.id);
    try {
      const res = await submitTeacherAssignmentCompletionToServer({
        assignmentId: assignment.id,
        teacherId: canonicalId,
        teacherName: teacherUser.Name,
        note:
          completionNote.trim() ||
          (isEn
            ? 'Task completed and sent to the Manager'
            : 'कार्य पूरा करके मैनेजर सर को भेज दिया गया है'),
        assignmentMeta: {
          sessionId: assignment.sessionId,
          title: assignment.title,
          description: assignment.description,
          category: assignment.category,
          priority: assignment.priority,
          dueDate: assignment.dueDate,
          dueLabel: assignment.dueLabel,
          targetTeacherIds: assignment.targetTeacherIds,
          createdBy: assignment.createdBy,
          createdAt: assignment.createdAt,
        },
      });
      if (!res.success) {
        setToastMsg({
          type: 'error',
          text: isEn
            ? `⚠️ Could not submit: ${res.sheetError || 'Please check your internet and try again'}`
            : `⚠️ भेजा नहीं जा सका: ${res.sheetError || 'इंटरनेट जांचकर दोबारा भेजें'}`,
        });
        return;
      }
      onConfigUpdated(res.config);
      setCompletingId(null);
      setCompletionNote('');
      setToastMsg({
        type: res.sheetSynced ? 'success' : 'warning',
        text: res.sheetSynced
          ? isEn
            ? `✅ "${assignment.title}" completed, sent to Manager, and saved to Google Sheet!`
            : `✅ "${assignment.title}" पूरा करके मैनेजर को भेज दिया गया और Google Sheet में सेव हो गया!`
          : isEn
          ? `⚠️ "${assignment.title}" was sent to the server, but could not sync to Google Sheet (${res.sheetError || 'Sheet error'}).`
          : `⚠️ "${assignment.title}" ऐप सर्वर पर भेजा गया, लेकिन Google Sheet में सिंक नहीं हो सका (${res.sheetError || 'Sheet त्रुटि'})।`,
      });
      setTimeout(() => setToastMsg(null), 5000);
    } finally {
      setSubmittingId(null);
    }
  };

  if (mode === 'home_banner') {
    if (totalActionRequired === 0 && categorizedManagerTasks.submitted.length === 0) {
      return null;
    }

    return (
      <div className="rounded-2xl border-2 border-amber-400 bg-gradient-to-br from-amber-50 via-white to-rose-50/40 shadow-md overflow-hidden animate-fadeIn">
        {/* Assignment Header Strip */}
        <div className="bg-[#0c2340] text-white px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b-2 border-amber-400">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-black text-sm shrink-0">
              <i className="fa-solid fa-thumbtack" aria-hidden="true"></i>
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs sm:text-sm font-black text-amber-300">
                  {isEn
                    ? '📌 Manager Work Assignments'
                    : '📌 मैनेजर द्वारा सौंपे गए कार्य'}
                </h3>
                {totalActionRequired > 0 ? (
                  <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black animate-pulse">
                    {isEn
                      ? `${totalActionRequired} task(s) need attention`
                      : `${totalActionRequired} कार्य तुरंत पूरे करें`}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-black">
                    {isEn ? '✓ All tasks submitted' : '✓ सभी कार्य भेजे जा चुके हैं'}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-blue-100">
                {isEn
                  ? 'Complete the tasks below and submit them to the Manager'
                  : 'नीचे दिए गए कार्य पूरे करके तुरंत मैनेजर सर को भेजें'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={handleRefreshTasks}
              disabled={refreshing}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/20 cursor-pointer whitespace-nowrap"
              title={isEn ? 'Refresh assignments' : 'ताज़ा असाइनमेंट लोड करें'}
            >
              <i className={`fa-solid fa-rotate-right ${refreshing ? 'fa-spin' : ''}`}></i>
            </button>
            <button
              type="button"
              onClick={() => onOpenTargetModule('assignments')}
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-300 text-xs font-bold border border-white/20 cursor-pointer whitespace-nowrap"
            >
              {isEn
                ? `All Assignments (${myManagerAssignments.length + autoSystemTasks.length}) →`
                : `सभी असाइनमेंट (${myManagerAssignments.length + autoSystemTasks.length}) →`}
            </button>
          </div>
        </div>

        {toastMsg && (
          <div
            className={`mx-4 mt-3 p-2.5 rounded-xl border text-xs font-black ${
              toastMsg.type === 'error'
                ? 'bg-rose-50 border-rose-300 text-rose-900'
                : toastMsg.type === 'warning'
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : 'bg-emerald-50 border-emerald-300 text-emerald-900'
            }`}
          >
            {toastMsg.text}
          </div>
        )}

        <div className="p-3.5 sm:p-4 space-y-2.5">
          {/* 1. Direct Manager Assignments Requiring Action */}
          {categorizedManagerTasks.actionable.map(({ task, subStatus, feedback }) => {
            const meta = CATEGORY_META[task.category] || CATEGORY_META.custom;
            const isCompleting = completingId === task.id;
            const isRevision = subStatus === 'revision';

            return (
              <div
                key={task.id}
                className={`p-3.5 rounded-xl border-2 bg-white shadow-xs space-y-2.5 ${
                  isRevision
                    ? 'border-rose-400 bg-rose-50/30'
                    : task.priority === 'urgent'
                    ? 'border-amber-400'
                    : 'border-indigo-200'
                }`}
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isRevision ? (
                        <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-black">
                          {isEn ? '↩️ Revise & Resubmit' : '↩️ सुधार कर पुनः भेजें'}
                        </span>
                      ) : task.priority === 'urgent' ? (
                        <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-black">
                          {isEn ? '🔴 URGENT ASSIGNMENT' : '🔴 अत्यावश्यक कार्य'}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 border border-amber-300 text-[10px] font-black">
                          {isEn ? '📌 ASSIGNMENT' : '📌 असाइनमेंट'}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold">
                        <i className={`${meta.iconClass} mr-1`}></i>
                        {isEn ? meta.labelEn : meta.labelHi}
                      </span>
                      {(task.dueLabel || task.dueDate) && (
                        <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-black">
                          {isEn
                            ? `⏰ Due: ${task.dueLabel || task.dueDate}`
                            : `⏰ अंतिम समय: ${task.dueLabel || task.dueDate}`}
                        </span>
                      )}
                    </div>

                    <div className="text-sm font-black text-slate-900">{task.title}</div>
                    {task.description && (
                      <p className="text-xs text-slate-600 leading-snug">{task.description}</p>
                    )}
                    {isRevision && feedback && (
                      <div className="p-2 rounded-lg bg-rose-100 border border-rose-300 text-xs text-rose-900 font-bold">
                        {isEn ? `Manager Note: ${feedback}` : `मैनेजर टिप्पणी: ${feedback}`}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {task.category !== 'custom' && (
                      <button
                        type="button"
                        onClick={() => onOpenTargetModule(meta.targetTab, meta.openPeriodSubmission)}
                        className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black cursor-pointer shadow-xs"
                      >
                        🚀 {isEn ? meta.actionLabelEn : meta.actionLabelHi} →
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setCompletingId(isCompleting ? null : task.id);
                        setCompletionNote('');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer shadow-xs"
                    >
                      {isEn ? '✅ Mark Complete & Send' : '✅ पूरा करके भेजें'}
                    </button>
                  </div>
                </div>

                {isCompleting && (
                  <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={completionNote}
                      onChange={(e) => setCompletionNote(e.target.value)}
                      placeholder={
                        isEn
                          ? 'Write a short note (e.g., all periods/marks submitted)'
                          : 'छोटा संदेश लिखें (जैसे: सभी पीरियड/अंक सबमिट कर दिए हैं)'
                      }
                      className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                    />
                    <button
                      type="button"
                      disabled={submittingId === task.id}
                      onClick={() => handleMarkCompleteAndSend(task)}
                      className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-black cursor-pointer shrink-0"
                    >
                      {submittingId === task.id
                        ? isEn
                          ? 'Sending...'
                          : 'भेजा जा रहा है...'
                        : isEn
                        ? '📤 Send to Manager'
                        : '📤 मैनेजर को भेजें'}
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {/* 2. Smart Auto-Detected Pending Assignments */}
          {autoSystemTasks.map((item) => (
            <div
              key={item.id}
              className={`p-3 rounded-xl border bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                item.urgent ? 'border-rose-300' : 'border-indigo-200'
              }`}
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                      item.urgent
                        ? 'bg-rose-100 text-rose-800 border border-rose-300'
                        : 'bg-indigo-100 text-indigo-800 border border-indigo-200'
                    }`}
                  >
                    📌 {item.badge}
                  </span>
                  <span className="text-xs sm:text-sm font-black text-slate-900">{item.title}</span>
                </div>
                <p className="text-[11px] text-slate-600">{item.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => onOpenTargetModule(item.targetTab, item.openPeriodSubmission)}
                className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black cursor-pointer whitespace-nowrap shrink-0"
              >
                {item.ctaLabel}
              </button>
            </div>
          ))}

          {/* 3. Summary strip for submitted tasks awaiting manager verification */}
          {categorizedManagerTasks.submitted.length > 0 && (
            <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center justify-between gap-2">
              <span className="font-bold">
                {isEn
                  ? `📤 ${categorizedManagerTasks.submitted.length} task(s) submitted (awaiting manager verification)`
                  : `📤 ${categorizedManagerTasks.submitted.length} कार्य आपने पूरा करके भेज दिए हैं (मैनेजर सत्यापन जारी है)`}
              </span>
              <button
                type="button"
                onClick={() => onOpenTargetModule('assignments')}
                className="text-emerald-800 underline font-black cursor-pointer text-[11px]"
              >
                {isEn ? 'View Status' : 'स्थिति देखें'}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // FULL PAGE MODE ("📌 मेरे असाइनमेंट / My Assignments")
  // =========================================================================
  const visibleTasks = useMemo(() => {
    if (fullFilter === 'actionable') return categorizedManagerTasks.actionable.map((x) => x.task);
    if (fullFilter === 'submitted') return categorizedManagerTasks.submitted.map((x) => x.task);
    if (fullFilter === 'verified') return categorizedManagerTasks.verified.map((x) => x.task);
    return myManagerAssignments;
  }, [fullFilter, categorizedManagerTasks, myManagerAssignments]);

  return (
    <div className="space-y-4 animate-fadeIn">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-black text-slate-900">
              {isEn ? '📌 My Assignments' : '📌 मैनेजर द्वारा दिए गए कार्य'}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {isEn
                ? 'All tasks assigned by the Manager appear here. Tap "Mark Complete & Send" once finished.'
                : 'प्रबंधक द्वारा सौंपे गए सभी कार्य यहाँ दिखते हैं। पूरा होते ही "पूरा करके भेजें" दबाएं।'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {
                  id: 'actionable',
                  label: isEn
                    ? `🔴 Pending (${categorizedManagerTasks.actionable.length})`
                    : `🔴 बाकी कार्य (${categorizedManagerTasks.actionable.length})`,
                },
                {
                  id: 'submitted',
                  label: isEn
                    ? `⏳ Submitted (${categorizedManagerTasks.submitted.length})`
                    : `⏳ भेजे गए (${categorizedManagerTasks.submitted.length})`,
                },
                {
                  id: 'verified',
                  label: isEn
                    ? `✅ Approved (${categorizedManagerTasks.verified.length})`
                    : `✅ स्वीकृत (${categorizedManagerTasks.verified.length})`,
                },
                {
                  id: 'all',
                  label: isEn
                    ? `📋 All (${myManagerAssignments.length})`
                    : `📋 सभी (${myManagerAssignments.length})`,
                },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFullFilter(f.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                  fullFilter === f.id
                    ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {f.label}
              </button>
            ))}
            <button
              type="button"
              onClick={handleRefreshTasks}
              disabled={refreshing}
              className="px-3 py-1.5 rounded-xl text-xs font-bold border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 cursor-pointer flex items-center gap-1.5"
              title={isEn ? 'Refresh assignments' : 'ताज़ा असाइनमेंट लोड करें'}
            >
              <i className={`fa-solid fa-rotate-right ${refreshing ? 'fa-spin' : ''}`}></i>
              <span>
                {refreshing
                  ? isEn
                    ? 'Refreshing...'
                    : 'ताज़ा हो रहा है...'
                  : isEn
                  ? 'Refresh'
                  : 'ताज़ा करें'}
              </span>
            </button>
          </div>
        </div>

        {toastMsg && (
          <div
            className={`p-3 rounded-xl border text-xs font-black ${
              toastMsg.type === 'error'
                ? 'bg-rose-50 border-rose-300 text-rose-900'
                : toastMsg.type === 'warning'
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : 'bg-emerald-50 border-emerald-300 text-emerald-900'
            }`}
          >
            {toastMsg.text}
          </div>
        )}
      </div>

      {/* Auto-Detected Urgent Actions inside full page too */}
      {fullFilter === 'actionable' && autoSystemTasks.length > 0 && (
        <div className="space-y-2">
          {autoSystemTasks.map((item) => (
            <div
              key={item.id}
              className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div>
                <span className="px-2 py-0.5 rounded bg-[#0c2340] text-amber-300 text-[10px] font-black">
                  ⚡ {item.badge}
                </span>
                <div className="text-sm font-black text-slate-900 mt-1">{item.title}</div>
                <p className="text-xs text-slate-600">{item.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => onOpenTargetModule(item.targetTab, item.openPeriodSubmission)}
                className="px-4 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black cursor-pointer shrink-0"
              >
                {item.ctaLabel}
              </button>
            </div>
          ))}
        </div>
      )}

      {visibleTasks.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
          <div className="text-2xl">✅</div>
          <div className="text-sm font-black text-slate-800">
            {isEn ? 'No tasks in this category' : 'इस श्रेणी में कोई कार्य नहीं है'}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleTasks.map((task) => {
            const sub = getTeacherAssignmentSubmission(task, teacherUser);
            const meta = CATEGORY_META[task.category] || CATEGORY_META.custom;
            const isCompleting = completingId === task.id;
            const canSubmit = sub.status === 'assigned' || sub.status === 'revision';

            return (
              <div
                key={task.id}
                className={`bg-white rounded-2xl border p-4 shadow-sm space-y-3 ${
                  sub.status === 'verified'
                    ? 'border-emerald-300 bg-emerald-50/20'
                    : sub.status === 'submitted'
                    ? 'border-indigo-200'
                    : task.priority === 'urgent' || sub.status === 'revision'
                    ? 'border-2 border-amber-400'
                    : 'border-slate-200'
                }`}
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {sub.status === 'verified' && (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-black">
                          {isEn ? '✅ Approved by Manager' : '✅ मैनेजर द्वारा स्वीकृत'}
                        </span>
                      )}
                      {sub.status === 'submitted' && (
                        <span className="px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[11px] font-black">
                          {isEn ? '📤 Submitted (Pending Verification)' : '📤 भेजा गया (सत्यापन बाकी)'}
                        </span>
                      )}
                      {sub.status === 'revision' && (
                        <span className="px-2.5 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-black">
                          {isEn ? '↩️ Revise & Resubmit' : '↩️ सुधार कर पुनः भेजें'}
                        </span>
                      )}
                      {sub.status === 'waived' && (
                        <span className="px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[11px] font-bold">
                          {isEn ? 'Removed by Manager' : 'मैनेजर द्वारा हटाया गया'}
                        </span>
                      )}
                      {sub.status === 'assigned' && (
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-black ${
                            task.priority === 'urgent'
                              ? 'bg-rose-600 text-white'
                              : 'bg-amber-100 text-amber-950'
                          }`}
                        >
                          {task.priority === 'urgent'
                            ? isEn
                              ? '🔴 URGENT'
                              : '🔴 अत्यावश्यक'
                            : isEn
                            ? '⏳ Pending'
                            : '⏳ कार्य बाकी'}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold">
                        {isEn ? meta.labelEn : meta.labelHi}
                      </span>
                      {(task.dueLabel || task.dueDate) && (
                        <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 text-[11px] font-bold">
                          ⏰ {task.dueLabel || task.dueDate}
                        </span>
                      )}
                    </div>

                    <h3 className="text-sm sm:text-base font-black text-slate-900">{task.title}</h3>
                    {task.description && <p className="text-xs text-slate-600">{task.description}</p>}
                    {sub.note && (
                      <p className="text-xs text-emerald-800 font-semibold">
                        {isEn ? 'Your Note:' : 'आपका नोट:'} "{sub.note}"{' '}
                        {sub.submittedAt ? `(${sub.submittedAt})` : ''}
                      </p>
                    )}
                    {sub.status === 'waived' && sub.waivedReason && (
                      <div className="p-2 rounded-lg bg-slate-100 border border-slate-200 text-xs text-slate-700 font-semibold">
                        {isEn
                          ? `Removed by Manager (${sub.waivedBy || 'Manager'}): ${sub.waivedReason}`
                          : `मैनेजर द्वारा हटाया गया (${sub.waivedBy || 'Manager'}): ${sub.waivedReason}`}
                      </div>
                    )}
                    {sub.managerFeedback && (
                      <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900 font-bold">
                        {isEn ? `Manager Message: ${sub.managerFeedback}` : `मैनेजर संदेश: ${sub.managerFeedback}`}
                      </div>
                    )}
                  </div>

                  {canSubmit && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {task.category !== 'custom' && (
                        <button
                          type="button"
                          onClick={() => onOpenTargetModule(meta.targetTab, meta.openPeriodSubmission)}
                          className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black cursor-pointer"
                        >
                          🚀 {isEn ? meta.actionLabelEn : meta.actionLabelHi} →
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setCompletingId(isCompleting ? null : task.id)}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer"
                      >
                        {isEn ? '✅ Mark Complete & Send' : '✅ पूरा करके भेजें'}
                      </button>
                    </div>
                  )}
                </div>

                {isCompleting && (
                  <div className="pt-2.5 border-t border-slate-200 flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={completionNote}
                      onChange={(e) => setCompletionNote(e.target.value)}
                      placeholder={
                        isEn
                          ? 'Write a note (optional — e.g., task completed)'
                          : 'टिप्पणी लिखें (वैकल्पिक — जैसे: काम पूरा हो गया)'
                      }
                      className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                    />
                    <button
                      type="button"
                      disabled={submittingId === task.id}
                      onClick={() => handleMarkCompleteAndSend(task)}
                      className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black cursor-pointer"
                    >
                      {submittingId === task.id
                        ? isEn
                          ? 'Sending...'
                          : 'भेजा जा रहा है...'
                        : isEn
                        ? '📤 Send to Manager'
                        : '📤 मैनेजर को भेजें'}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default TeacherAssignmentsPanel;
