import React, { useMemo, useState } from 'react';
import {
  AcademicsConfigSnapshot,
  ManagerTeacherAssignment,
  SchoolUser,
  TeacherAssignmentCategory,
  TeacherAssignmentPriority,
  TeacherAssignmentSubmission,
} from '../types';
import {
  createTeacherAssignmentId,
  fetchAcademicsConfigFromServer,
  getTeacherAssignmentSubmission,
  getTeachersOnly,
  isAssignmentTargetedToTeacher,
  isManagerDesignation,
  resolveTeacherCanonicalId,
} from '../utils/academicsHelper';
import {
  buildStaffGroupPendingWhatsappMessage,
  buildTeacherTaskWhatsappMessage,
  buildWhatsappUrl,
  logWhatsappAlertBackup,
} from '../utils/whatsappReminders';
import { getLocalTimestamp } from '../utils/localTime';
import { useLanguage } from '../contexts/LanguageContext';

interface ManagerTeacherAssignmentsViewProps {
  config: AcademicsConfigSnapshot;
  users: SchoolUser[];
  managerName: string;
  onSaveConfig: (
    next: AcademicsConfigSnapshot,
    options?: { deletedAssignmentIds?: string[]; deletedProposalIds?: string[] }
  ) => Promise<{ sheetSynced?: boolean; sheetError?: string } | void> | void;
  onRefreshFromServer?: () => Promise<boolean | void> | void;
  onOpenTimetableInbox?: () => void;
  onOpenManagerTeaching?: () => void;
}

const getAssignmentPresets = (isEn: boolean): Array<{
  category: TeacherAssignmentCategory;
  label: string;
  title: string;
  description: string;
  priority: TeacherAssignmentPriority;
  dueLabel: string;
}> => [
  {
    category: 'timetable_periods',
    label: isEn ? 'Send Periods & Timetable' : 'पीरियड व टाइमटेबल भेजें',
    title: isEn
      ? 'Select and submit all your periods, classes, and subjects'
      : 'अपने सभी पीरियड, कक्षा और विषय चुनकर भेजें',
    description: isEn
      ? 'Please open "Submit My Timetable & Periods", choose your classes (both if combined) and subjects for Period 1 to Period 8, and submit.'
      : 'कृपया "मेरा टाइमटेबल व पीरियड भेजें" में जाकर पीरियड 1 से 8 तक अपनी कक्षाएं (संयुक्त होने पर दोनों) व विषय चुनकर सबमिट करें।',
    priority: 'urgent',
    dueLabel: isEn ? 'Today by 5:00 PM' : 'आज शाम 5:00 बजे तक',
  },
  {
    category: 'exam_marks',
    label: isEn ? 'Enter Exam Marks' : 'परीक्षा अंक भरें',
    title: isEn
      ? 'Enter and submit exam marks for your classes and subjects'
      : 'अपनी कक्षा व विषय के परीक्षा अंक भरकर भेजें',
    description: isEn
      ? 'Please open the Marksheet & Report Card portal, enter marks for all students, and submit for verification.'
      : 'कृपया मार्कशीट व रिपोर्ट कार्ड पोर्टल में जाकर सभी छात्रों के अंक दर्ज करें और सत्यापन के लिए भेजें।',
    priority: 'urgent',
    dueLabel: isEn ? 'Tomorrow Afternoon' : 'कल दोपहर तक',
  },
  {
    category: 'syllabus',
    label: isEn ? 'Update Monthly Syllabus' : 'मासिक सिलेबस अपडेट करें',
    title: isEn
      ? 'Update this month syllabus planner and completed chapters'
      : 'इस माह का सिलेबस प्लानर व पूर्ण अध्याय अपडेट करें',
    description: isEn
      ? 'Please mark taught chapters as Completed in the syllabus planner and submit next week plan.'
      : 'कृपया सिलेबस प्लानर में पढ़ाए गए अध्यायों को पूर्ण मार्क करें और अगले सप्ताह की योजना भेजें।',
    priority: 'normal',
    dueLabel: isEn ? 'By This Saturday' : 'इस शनिवार तक',
  },
  {
    category: 'weekly_test',
    label: isEn ? 'Enter Weekly Test Scores' : 'साप्ताहिक टेस्ट दर्ज करें',
    title: isEn
      ? 'Save this week test scores on the portal'
      : 'इस सप्ताह के टेस्ट अंक पोर्टल में सेव करें',
    description: isEn
      ? 'Please enter and submit test marks for all students in the Weekly Tests section.'
      : 'कृपया साप्ताहिक टेस्ट अनुभाग में सभी छात्रों के टेस्ट नंबर दर्ज कर सबमिट करें।',
    priority: 'normal',
    dueLabel: isEn ? 'Saturday Evening' : 'शनिवार शाम तक',
  },
  {
    category: 'exam_seating',
    label: isEn ? 'Exam Room Duty' : 'परीक्षा रूम ड्यूटी',
    title: isEn
      ? 'Verify assigned exam room and seating plan'
      : 'आवंटित परीक्षा रूम व सीटिंग प्लान चेक कर छात्रों को भेजें',
    description: isEn
      ? 'Please open Exam Room & Seating Plan to verify student attendance and assigned seats.'
      : 'कृपया परीक्षा रूम व सीटिंग प्लान खोलकर अपने रूम के सभी छात्रों की उपस्थिति व सीट जांचें।',
    priority: 'urgent',
    dueLabel: isEn ? 'Before Exam Starts' : 'परीक्षा शुरू होने से पहले',
  },
  {
    category: 'custom',
    label: isEn ? 'Custom / Other Task' : 'कस्टम / अन्य कार्य',
    title: '',
    description: '',
    priority: 'normal',
    dueLabel: isEn ? 'Today Evening' : 'आज शाम तक',
  },
];

export const ManagerTeacherAssignmentsView: React.FC<ManagerTeacherAssignmentsViewProps> = ({
  config,
  users,
  managerName,
  onSaveConfig,
  onRefreshFromServer,
  onOpenTimetableInbox,
  onOpenManagerTeaching,
}) => {
  const { isEn } = useLanguage();
  const assignmentPresets = useMemo(() => getAssignmentPresets(isEn), [isEn]);
  const teachers = useMemo(() => getTeachersOnly(users), [users]);

  const [category, setCategory] = useState<TeacherAssignmentCategory>('timetable_periods');
  const [title, setTitle] = useState<string>(assignmentPresets[0].title);
  const [description, setDescription] = useState<string>(assignmentPresets[0].description);
  const [priority, setPriority] = useState<TeacherAssignmentPriority>('urgent');
  const [dueLabel, setDueLabel] = useState<string>(assignmentPresets[0].dueLabel);
  const [targetAll, setTargetAll] = useState<boolean>(true);
  const [selectedTeacherIds, setSelectedTeacherIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [sheetSyncBanner, setSheetSyncBanner] = useState<'idle' | 'synced' | 'server_only'>('idle');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [revisionBox, setRevisionBox] = useState<{ taskId: string; teacherKey: string; text: string } | null>(null);
  const [waiveBox, setWaiveBox] = useState<{ taskId: string; teacherKey: string; text: string } | null>(null);
  const [closeReasonBox, setCloseReasonBox] = useState<{ taskId: string; text: string } | null>(null);

  const assignments = useMemo(
    () =>
      (config.teacherAssignments || [])
        .filter((a) => a.sessionId === config.activeSessionId)
        .slice()
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    [config.teacherAssignments, config.activeSessionId]
  );

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 4000);
  };

  const handleManualRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      let synced = false;
      if (onRefreshFromServer) {
        const res = await onRefreshFromServer();
        synced = res !== false;
      } else {
        await fetchAcademicsConfigFromServer(true);
      }
      setSheetSyncBanner(synced ? 'synced' : 'server_only');
      showToast(
        synced
          ? (isEn
              ? 'Latest teacher assignments and Sheet data updated.'
              : 'सभी शिक्षकों के ताज़ा असाइनमेंट व शीट डेटा अपडेट हो गए!')
          : (isEn
              ? 'Assignments refreshed from server (check Apps Script deployment for cross-device sync).'
              : 'सर्वर से ताज़ा असाइनमेंट अपडेट हो गए (अन्य डिवाइस से सिंक के लिए Apps Script डिप्लॉय जांचें)')
      );
    } catch {
      showToast(isEn ? 'Could not refresh. Please try again.' : 'रिफ्रेश करने में समस्या आई, कृपया पुनः प्रयास करें');
    } finally {
      setRefreshing(false);
    }
  };

  const applyPreset = (preset: ReturnType<typeof getAssignmentPresets>[number]) => {
    setCategory(preset.category);
    if (preset.title) setTitle(preset.title);
    if (preset.description) setDescription(preset.description);
    setPriority(preset.priority);
    setDueLabel(preset.dueLabel);
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast(isEn ? 'Please enter an assignment title.' : 'कृपया कार्य का शीर्षक लिखें');
      return;
    }
    if (!targetAll && selectedTeacherIds.length === 0) {
      showToast(
        isEn
          ? 'Please select at least 1 teacher or choose "All Teachers".'
          : 'कृपया कम से कम 1 शिक्षक चुनें या "सभी शिक्षक" चुनें'
      );
      return;
    }

    setSaving(true);
    try {
      const newTask: ManagerTeacherAssignment = {
        id: createTeacherAssignmentId(),
        sessionId: config.activeSessionId,
        title: title.trim(),
        description: description.trim(),
        category,
        priority,
        dueLabel: dueLabel.trim(),
        targetTeacherIds: targetAll ? ['ALL'] : selectedTeacherIds,
        createdBy: managerName || 'Manager',
        createdAt: getLocalTimestamp(),
        isClosed: false,
        submissions: {},
      };

      const nextCfg: AcademicsConfigSnapshot = {
        ...config,
        teacherAssignments: [newTask, ...(config.teacherAssignments || [])],
      };
      const res = await onSaveConfig(nextCfg);
      const synced = Boolean(res && typeof res === 'object' && res.sheetSynced);
      setSheetSyncBanner(synced ? 'synced' : 'server_only');
      setExpandedTaskId(newTask.id);
      if (category === 'custom') {
        setTitle('');
        setDescription('');
      }
      showToast(
        synced
          ? (isEn
              ? 'Assignment sent to selected teachers and saved to Google Sheet.'
              : 'असाइनमेंट सभी चयनित शिक्षकों के पोर्टल पर भेज दिया गया व शीट में सेव हुआ!')
          : (isEn
              ? 'Assignment saved on portal (deploy new Apps Script version for 2-way Sheet sync).'
              : 'असाइनमेंट पोर्टल पर सेव हुआ (2-वे शीट सिंक के लिए Apps Script नया वर्ज़न डिप्लॉय करें)')
      );
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateTeacherSubStatus = async (
    taskId: string,
    teacher: SchoolUser,
    status: 'verified' | 'revision' | 'waived',
    feedback?: string
  ) => {
    const canonicalId = resolveTeacherCanonicalId(teacher) || String(teacher.Name || '').trim();
    const tKey = canonicalId.toLowerCase();
    const aliasTokens = new Set(
      [teacher.User_ID, teacher.Username, teacher.Mobile_number, teacher.Name, canonicalId]
        .map((v) => String(v || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const nowTs = getLocalTimestamp();
    const nextList = (config.teacherAssignments || []).map((a) => {
      if (a.id !== taskId) return a;
      const existingSub = getTeacherAssignmentSubmission(a, teacher);
      const cleanedSubs: Record<string, TeacherAssignmentSubmission> = {};
      (Object.entries(a.submissions || {}) as Array<[string, TeacherAssignmentSubmission]>).forEach(
        ([k, val]) => {
          const keyLower = k.trim().toLowerCase();
          const valIdLower = String(val?.teacherId || '').trim().toLowerCase();
          const valNameLower = String(val?.teacherName || '').trim().toLowerCase();
          if (
            keyLower !== tKey &&
            (aliasTokens.has(keyLower) ||
              (valIdLower && aliasTokens.has(valIdLower)) ||
              (valNameLower && aliasTokens.has(valNameLower)))
          ) {
            return;
          }
          cleanedSubs[k] = val;
        }
      );
      const trimmedReason = String(feedback || '').trim();
      cleanedSubs[tKey] = {
        ...existingSub,
        teacherId: canonicalId,
        teacherName: teacher.Name || existingSub.teacherName || canonicalId,
        status,
        verifiedBy: status === 'waived' ? existingSub.verifiedBy || '' : (managerName || 'Manager'),
        verifiedAt: status === 'waived' ? existingSub.verifiedAt || '' : nowTs,
        managerFeedback: status === 'revision'
          ? trimmedReason || (isEn ? 'Please revise and resubmit.' : 'कृपया सुधार करके पुनः भेजें')
          : status === 'verified'
          ? ''
          : existingSub.managerFeedback || '',
        waivedReason: status === 'waived'
          ? trimmedReason || (isEn ? 'Removed by Manager' : 'मैनेजर द्वारा हटाया गया')
          : '',
        waivedBy: status === 'waived' ? (managerName || 'Manager') : '',
        waivedAt: status === 'waived' ? nowTs : '',
      };
      return {
        ...a,
        submissions: cleanedSubs,
      };
    });
    const res = await onSaveConfig({ ...config, teacherAssignments: nextList });
    if (res && typeof res === 'object') {
      setSheetSyncBanner(res.sheetSynced ? 'synced' : 'server_only');
    }
    setRevisionBox(null);
    setWaiveBox(null);
    showToast(
      status === 'verified'
        ? (isEn ? `${teacher.Name}'s work has been verified.` : `${teacher.Name} का कार्य सत्यापित हो गया!`)
        : status === 'waived'
        ? (isEn ? `Removed task for ${teacher.Name} with reason.` : `${teacher.Name} के लिए यह कार्य कारण सहित हटाया गया।`)
        : (isEn ? `Sent back to ${teacher.Name} for revision.` : `${teacher.Name} को सुधार के लिए पुनः भेजा गया`)
    );
  };

  const handleVerifyAllSubmittedForTask = async (task: ManagerTeacherAssignment) => {
    const nowTs = getLocalTimestamp();
    const targetTeachers = teachers.filter((t) => isAssignmentTargetedToTeacher(task, t));
    const nextSubs = { ...(task.submissions || {}) };
    let count = 0;

    for (const t of targetTeachers) {
      const sub = getTeacherAssignmentSubmission(task, t);
      if (sub.status === 'submitted') {
        const canonicalId = resolveTeacherCanonicalId(t) || String(t.Name || '').trim();
        const k = canonicalId.toLowerCase();
        nextSubs[k] = {
          ...sub,
          teacherId: canonicalId,
          teacherName: t.Name || sub.teacherName || canonicalId,
          status: 'verified',
          verifiedBy: managerName || 'Manager',
          verifiedAt: nowTs,
        };
        count++;
      }
    }

    // Also verify any submitted entries stored under keys not matching targetTeachers directly
    Object.entries(nextSubs).forEach(([k, val]) => {
      if (val?.status === 'submitted') {
        nextSubs[k] = {
          ...val,
          status: 'verified',
          verifiedBy: managerName || 'Manager',
          verifiedAt: nowTs,
        };
        count++;
      }
    });

    if (count === 0) return;
    const nextList = (config.teacherAssignments || []).map((a) =>
      a.id === task.id ? { ...a, submissions: nextSubs } : a
    );
    await onSaveConfig({ ...config, teacherAssignments: nextList });
    showToast(
      isEn
        ? `${count} teacher submission(s) verified.`
        : `${count} शिक्षकों के भेजे हुए कार्य सत्यापित हो गए!`
    );
  };

  const handleToggleCloseTask = async (taskId: string, reason?: string) => {
    const nowTs = getLocalTimestamp();
    const nextList = (config.teacherAssignments || []).map((a) => {
      if (a.id !== taskId) return a;
      if (a.isClosed) {
        return { ...a, isClosed: false, closedReason: '', closedBy: '', closedAt: '' };
      }
      return {
        ...a,
        isClosed: true,
        closedReason: String(reason || '').trim(),
        closedBy: managerName || 'Manager',
        closedAt: nowTs,
      };
    });
    await onSaveConfig({ ...config, teacherAssignments: nextList });
    setCloseReasonBox(null);
  };

  const handleDeleteTask = async (taskId: string) => {
    const nextList = (config.teacherAssignments || []).filter((a) => a.id !== taskId);
    await onSaveConfig(
      { ...config, teacherAssignments: nextList },
      { deletedAssignmentIds: [taskId] }
    );
    showToast(isEn ? 'Assignment deleted.' : 'असाइनमेंट हटाया गया');
  };

  return (
    <div className="space-y-5 animate-fadeIn">
      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-[140] px-4 py-3 rounded-xl bg-[#0c2340] text-amber-300 font-bold text-xs sm:text-sm shadow-2xl border border-amber-400/50">
          {toastMsg}
        </div>
      )}

      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#0c2340] text-amber-300 flex items-center justify-center text-lg shrink-0">
              <i className="fa-solid fa-thumbtack" aria-hidden="true"></i>
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                {isEn ? 'Assign & Track Teacher Tasks' : 'शिक्षकों को कार्य सौंपें व ट्रैक करें'}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {isEn
                  ? 'Every task sent here appears as an urgent assignment at the top of each teacher portal so they complete and submit it quickly.'
                  : 'यहाँ से जो भी कार्य भेजेंगे वह हर शिक्षक के पोर्टल में सबसे ऊपर ज़रूरी कार्य की तरह दिखेगा ताकि वे तुरंत पूरा करके भेजें।'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={refreshing}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black cursor-pointer flex items-center gap-1.5 shadow-xs"
            >
              <i
                className={`fa-solid ${refreshing ? 'fa-circle-notch fa-spin' : 'fa-arrows-rotate'}`}
                aria-hidden="true"
              ></i>
              <span>{refreshing ? (isEn ? 'Refreshing...' : 'रिफ्रेश हो रहा...') : (isEn ? 'Live Sync' : 'लाइव रिफ्रेश')}</span>
            </button>
            {onOpenManagerTeaching && (
              <button
                type="button"
                onClick={onOpenManagerTeaching}
                className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black cursor-pointer shadow-xs"
              >
                {isEn ? 'My Teaching Classes →' : 'मेरी कक्षाएँ जोड़ें →'}
              </button>
            )}
            {onOpenTimetableInbox && (
              <button
                type="button"
                onClick={onOpenTimetableInbox}
                className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 text-xs font-black cursor-pointer"
              >
                {isEn ? 'Teacher Period Verification Inbox →' : 'टीचर पीरियड सत्यापन इनबॉक्स →'}
              </button>
            )}
          </div>
        </div>
        {sheetSyncBanner === 'server_only' && (
          <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-[11px] font-bold text-amber-950">
            {isEn ? (
              <>To sync assignments submitted from other phones or shared links, please deploy a <span className="font-black">New Version</span> of <span className="underline">Sheet Sync → Apps Script Code</span>.</>
            ) : (
              <>अन्य मोबाइल या शेयर लिंक से आने वाले असाइनमेंट भी एक साथ दिखने के लिए कृपया <span className="underline">शीट सिंक → Apps Script कोड</span> का एक बार <span className="font-black">नया वर्ज़न डिप्लॉय</span> करें।</>
            )}
          </div>
        )}
      </div>

      {/* Create Assignment Form */}
      <form
        onSubmit={handleCreateAssignment}
        className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4"
      >
        <div>
          <label className="block text-xs font-black text-slate-800 mb-2">
            {isEn ? '1. Choose Task Type (Quick Presets):' : '1. कार्य का प्रकार चुनें:'}
          </label>
          <div className="flex flex-wrap gap-1.5">
            {assignmentPresets.map((p) => (
              <button
                key={p.category}
                type="button"
                onClick={() => applyPreset(p)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition-all ${
                  category === p.category
                    ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="md:col-span-2">
            <label className="block text-xs font-bold text-slate-700 mb-1">
              {isEn ? 'Assignment Title *' : 'कार्य का शीर्षक *'}
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isEn ? 'e.g. Submit all your periods by today evening' : 'जैसे: आज शाम तक सभी टीचर अपने पीरियड चुनकर भेजें'}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm font-bold text-slate-900"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isEn ? 'Priority' : 'प्राथमिकता'}
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TeacherAssignmentPriority)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
              >
                <option value="urgent">{isEn ? 'Urgent' : 'तुरंत (अत्यावश्यक)'}</option>
                <option value="normal">{isEn ? 'Normal' : 'सामान्य'}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isEn ? 'Due Time' : 'अंतिम समय'}
              </label>
              <input
                type="text"
                value={dueLabel}
                onChange={(e) => setDueLabel(e.target.value)}
                placeholder={isEn ? 'Today by 5 PM' : 'आज शाम 5 बजे तक'}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
              />
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            {isEn ? 'Instructions for Teachers' : 'शिक्षकों के लिए निर्देश'}
          </label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={isEn ? 'Clearly describe what teachers should complete and submit...' : 'स्पष्ट लिखें कि शिक्षक को क्या पूरा करके भेजना है...'}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-800"
          />
        </div>

        {/* Target Teachers */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-700">
              {isEn ? 'Assign To:' : 'किस शिक्षक को भेजना है:'}
            </span>
            <button
              type="button"
              onClick={() => setTargetAll(true)}
              className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                targetAll
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              {isEn ? `All Teachers & Teaching Managers (${teachers.length})` : `सभी शिक्षक व टीचिंग मैनेजर (${teachers.length})`}
            </button>
            <button
              type="button"
              onClick={() => setTargetAll(false)}
              className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                !targetAll
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              {isEn ? 'Select Specific Teachers' : 'चुनिंदा शिक्षक चुनें'}
            </button>
          </div>

          {!targetAll && (
            <div className="flex flex-wrap gap-1.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              {teachers.map((t, tIdx) => {
                const tid = resolveTeacherCanonicalId(t) || String(t.Name || `teacher_${tIdx}`);
                const checked = selectedTeacherIds.includes(tid);
                const isMgr = isManagerDesignation(t);
                return (
                  <button
                    key={tid}
                    type="button"
                    onClick={() =>
                      setSelectedTeacherIds((prev) =>
                        checked ? prev.filter((id) => id !== tid) : [...prev, tid]
                      )
                    }
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                      checked
                        ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {checked ? '✓ ' : ''}
                    {t.Name}
                    {isMgr ? (isEn ? ' (Manager)' : ' (मैनेजर)') : ''}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-[#0c2340] hover:bg-[#10316b] disabled:opacity-60 text-amber-300 text-xs sm:text-sm font-black cursor-pointer shadow-sm"
          >
            {saving
              ? (isEn ? 'Sending...' : 'भेजा जा रहा है...')
              : (isEn ? 'Send Assignment Now' : 'शिक्षकों को असाइनमेंट भेजें')}
          </button>
        </div>
      </form>

      {/* Active & Past Assignments Tracker */}
      <div className="space-y-3">
        <h3 className="text-sm font-black text-slate-900">
          {isEn
            ? `Sent Assignments & Live Progress (${assignments.length})`
            : `भेजे गए असाइनमेंट व लाइव प्रगति (${assignments.length})`}
        </h3>

        {assignments.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-500">
            {isEn
              ? 'No assignments created yet. Use the form above to assign tasks to teachers.'
              : 'अभी तक कोई असाइनमेंट नहीं बनाया गया है। ऊपर से 1-क्लिक में शिक्षकों को कार्य भेजें।'}
          </div>
        ) : (
          assignments.map((task) => {
            const targetTeachers = teachers.filter((t) => isAssignmentTargetedToTeacher(task, t));
            const matchedTokens = new Set<string>();
            const subRows = targetTeachers.map((t) => {
              const sub = getTeacherAssignmentSubmission(task, t);
              [t.User_ID, t.Username, t.Mobile_number, t.Name, sub.teacherId, sub.teacherName]
                .map((v) => String(v || '').trim().toLowerCase())
                .filter(Boolean)
                .forEach((tok) => matchedTokens.add(tok));
              return { teacher: t, sub };
            });

            // Include any submissions stored under unmapped keys/IDs so no teacher submission is ever hidden
            (Object.entries(task.submissions || {}) as Array<[string, TeacherAssignmentSubmission]>).forEach(
              ([k, entrySub]) => {
                if (!entrySub || entrySub.status === 'assigned') return;
                const kLow = k.trim().toLowerCase();
                const idLow = String(entrySub.teacherId || '').trim().toLowerCase();
                const nameLow = String(entrySub.teacherName || '').trim().toLowerCase();
                if (
                  (kLow && matchedTokens.has(kLow)) ||
                  (idLow && matchedTokens.has(idLow)) ||
                  (nameLow && matchedTokens.has(nameLow))
                ) {
                  return;
                }
                if (kLow) matchedTokens.add(kLow);
                if (idLow) matchedTokens.add(idLow);
                if (nameLow) matchedTokens.add(nameLow);
                subRows.push({
                  teacher: {
                    User_ID: entrySub.teacherId || k,
                    Name: entrySub.teacherName || entrySub.teacherId || k,
                    Username: entrySub.teacherId || k,
                    Password: '',
                    Mobile_number: '',
                    Designation: 'Teacher',
                  } as SchoolUser,
                  sub: entrySub,
                });
              }
            );

            const submittedCount = subRows.filter((r) => r.sub.status === 'submitted').length;
            const verifiedCount = subRows.filter((r) => r.sub.status === 'verified').length;
            const waivedCount = subRows.filter((r) => r.sub.status === 'waived').length;
            const pendingRows = subRows.filter(
              (r) => r.sub.status === 'assigned' || r.sub.status === 'revision'
            );
            const pendingCount = pendingRows.length;
            const doneTotal = submittedCount + verifiedCount + waivedCount;
            const totalTargetCount = subRows.length;
            const pct = totalTargetCount > 0 ? Math.round((doneTotal / totalTargetCount) * 100) : 0;
            const isExpanded = expandedTaskId === task.id;
            const groupWaMsg =
              pendingCount > 0
                ? buildStaffGroupPendingWhatsappMessage({
                    taskTitle: task.title,
                    dueLabel: task.dueLabel,
                    pendingTeacherNames: pendingRows.map((r) => r.teacher.Name),
                    senderName: managerName || 'Manager',
                  })
                : '';

            return (
              <div
                key={task.id}
                className={`bg-white rounded-2xl border shadow-sm overflow-hidden ${
                  task.isClosed ? 'border-slate-200 opacity-75' : 'border-slate-200'
                }`}
              >
                <div className="p-4 space-y-2.5">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {task.priority === 'urgent' && (
                          <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black">
                            {isEn ? 'URGENT' : 'अत्यावश्यक'}
                          </span>
                        )}
                        {task.isClosed ? (
                          <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-black">
                            {isEn ? 'Closed' : 'बंद'}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-black">
                            {isEn ? 'Live' : 'सक्रिय'}
                          </span>
                        )}
                        {task.dueLabel && (
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 text-[10px] font-bold">
                            {task.dueLabel}
                          </span>
                        )}
                        <span className="text-[11px] text-slate-400">{task.createdAt}</span>
                      </div>
                      <div className="text-sm font-black text-slate-900">{task.title}</div>
                      {task.description && <p className="text-xs text-slate-600">{task.description}</p>}
                      {task.isClosed && task.closedReason && (
                        <p className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-lg inline-block">
                          {isEn
                            ? `Closed Reason (${task.closedBy || 'Manager'}): ${task.closedReason}`
                            : `बंद करने का कारण (${task.closedBy || 'Manager'}): ${task.closedReason}`}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {submittedCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleVerifyAllSubmittedForTask(task)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer"
                        >
                          {isEn ? `Verify Submitted (${submittedCount})` : `भेजे गए (${submittedCount}) सत्यापित करें`}
                        </button>
                      )}
                      {!task.isClosed && pendingCount > 0 && (
                        <>
                          <a
                            href={buildWhatsappUrl('', groupWaMsg)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() =>
                              logWhatsappAlertBackup({
                                alertType: 'WhatsApp Alert',
                                recipientType: 'Staff',
                                recipientId: 'STAFF_GROUP',
                                recipientName: 'School Staff Group',
                                classOrRole: 'Teachers',
                                summary: `Assignment Group Reminder: ${task.title} (${pendingCount} pending)`,
                                sentBy: managerName || 'Manager',
                              }).catch(() => {})
                            }
                            className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-xs font-black flex items-center gap-1.5"
                            title={isEn ? 'Send list of pending teachers to Staff Group' : 'सभी बाकी टीचर्स के नाम की लिस्ट स्टाफ ग्रुप में भेजें'}
                          >
                            <i className="fa-brands fa-whatsapp text-emerald-600 text-sm"></i>
                            <span>{isEn ? `Group Reminder (${pendingCount})` : `ग्रुप रिमाइंडर (${pendingCount})`}</span>
                          </a>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard?.writeText(groupWaMsg);
                                showToast(
                                  isEn
                                    ? 'WhatsApp list of pending teachers copied.'
                                    : 'बाकी शिक्षकों की WhatsApp लिस्ट कॉपी हो गई!'
                                );
                              } catch {
                                showToast(
                                  isEn
                                    ? 'Could not copy — click Group Reminder directly.'
                                    : 'कॉपी नहीं हो सका — सीधे ग्रुप रिमाइंडर दबाएं'
                                );
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                            title={isEn ? 'Copy WhatsApp reminder message' : 'WhatsApp रिमाइंडर संदेश कॉपी करें'}
                          >
                            {isEn ? 'Copy' : 'कॉपी'}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedTaskId(isExpanded ? null : task.id)}
                        className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-bold cursor-pointer border border-indigo-200"
                      >
                        {isExpanded
                          ? (isEn ? 'Hide List ▲' : 'सूची छुपाएं ▲')
                          : (isEn ? `Teacher Status (${doneTotal}/${totalTargetCount}) ▼` : `शिक्षक स्थिति (${doneTotal}/${totalTargetCount}) ▼`)}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (task.isClosed) {
                            handleToggleCloseTask(task.id);
                          } else {
                            setCloseReasonBox(
                              closeReasonBox?.taskId === task.id
                                ? null
                                : { taskId: task.id, text: task.closedReason || '' }
                            );
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                      >
                        {task.isClosed
                          ? (isEn ? 'Reopen' : 'पुनः खोलें')
                          : (isEn ? 'Close' : 'कारण सहित हटाएँ')}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTask(task.id)}
                        className="px-2 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer"
                        title={isEn ? 'Delete' : 'हटाएं'}
                      >
                        <i className="fa-solid fa-trash"></i>
                      </button>
                    </div>
                  </div>

                  {closeReasonBox?.taskId === task.id && !task.isClosed && (
                    <div className="flex flex-col sm:flex-row gap-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200">
                      <input
                        type="text"
                        value={closeReasonBox.text}
                        onChange={(e) => setCloseReasonBox({ ...closeReasonBox, text: e.target.value })}
                        placeholder={
                          isEn
                            ? 'Write reason to close/remove for all teachers...'
                            : 'सभी टीचर्स से यह कार्य हटाने का कारण लिखें (जैसे: जरूरत नहीं / मास्टर टाइमटेबल लागू)...'
                        }
                        className="flex-1 px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-xs text-slate-900"
                      />
                      <button
                        type="button"
                        disabled={!closeReasonBox.text.trim()}
                        onClick={() => handleToggleCloseTask(task.id, closeReasonBox.text)}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-black cursor-pointer whitespace-nowrap"
                      >
                        {isEn ? 'Confirm Close' : 'कारण लिखकर बंद करें'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCloseReasonBox(null)}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                      >
                        {isEn ? 'Cancel' : 'रद्द'}
                      </button>
                    </div>
                  )}

                  {/* Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between text-[11px] font-bold text-slate-600">
                      <span>
                        {isEn ? (
                          <>
                            Progress: {doneTotal}/{totalTargetCount} done ({pct}%) ·{' '}
                            <span className="text-amber-700">{pendingCount} pending</span> ·{' '}
                            <span className="text-indigo-700">{submittedCount} awaiting review</span> ·{' '}
                            <span className="text-emerald-700">{verifiedCount} verified</span>
                            {waivedCount > 0 && <> · <span className="text-slate-600">{waivedCount} waived</span></>}
                          </>
                        ) : (
                          <>
                            प्रगति: {doneTotal}/{totalTargetCount} पूर्ण ({pct}%) ·{' '}
                            <span className="text-amber-700">{pendingCount} बाकी</span> ·{' '}
                            <span className="text-indigo-700">{submittedCount} सत्यापन बाकी</span> ·{' '}
                            <span className="text-emerald-700">{verifiedCount} स्वीकृत</span>
                            {waivedCount > 0 && <> · <span className="text-slate-600">{waivedCount} हटाए गए</span></>}
                          </>
                        )}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Teacher-by-Teacher Status Table */}
                {isExpanded && (
                  <div className="border-t border-slate-200 bg-slate-50/70 divide-y divide-slate-200">
                    {subRows.map(({ teacher, sub }, rowIdx) => {
                      const tKey = (resolveTeacherCanonicalId(teacher) || String(teacher.Name || `row_${rowIdx}`))
                        .trim()
                        .toLowerCase();
                      const isRev =
                        revisionBox?.taskId === task.id && revisionBox?.teacherKey === tKey;
                      const isWaive =
                        waiveBox?.taskId === task.id && waiveBox?.teacherKey === tKey;
                      return (
                        <div key={`${tKey}_${rowIdx}`} className="px-4 py-2.5 space-y-2">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-black text-slate-900">{teacher.Name}</span>
                                {sub.status === 'verified' && (
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
                                    {isEn ? 'Verified' : 'स्वीकृत'}
                                  </span>
                                )}
                                {sub.status === 'submitted' && (
                                  <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-black">
                                    {isEn ? 'Submitted' : 'भेजा गया'}
                                  </span>
                                )}
                                {sub.status === 'revision' && (
                                  <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-black">
                                    {isEn ? 'Needs Revision' : 'सुधार हेतु वापस'}
                                  </span>
                                )}
                                {sub.status === 'waived' && (
                                  <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[10px] font-black">
                                    {isEn ? 'Removed' : 'कारण सहित हटाया गया'}
                                  </span>
                                )}
                                {sub.status === 'assigned' && (
                                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black">
                                    {isEn ? 'Pending' : 'बाकी'}
                                  </span>
                                )}
                              </div>
                              {sub.status === 'waived' && sub.waivedReason && (
                                <div className="text-[11px] font-semibold text-slate-600">
                                  {isEn
                                    ? `Reason (${sub.waivedBy || 'Manager'}): ${sub.waivedReason}`
                                    : `कारण (${sub.waivedBy || 'Manager'}): ${sub.waivedReason}`}
                                </div>
                              )}
                              {sub.note && (
                                <div className="text-[11px] text-slate-600">
                                  {isEn ? 'Teacher Note:' : 'टीचर नोट:'} "{sub.note}" {sub.submittedAt ? `(${sub.submittedAt})` : ''}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-1.5 shrink-0">
                              {(sub.status === 'assigned' || sub.status === 'revision') && (() => {
                                const singleMsg = buildTeacherTaskWhatsappMessage({
                                  teacherName: teacher.Name,
                                  taskTitle: task.title,
                                  dueLabel: task.dueLabel,
                                  instructions: task.description,
                                  isRevision: sub.status === 'revision',
                                  revisionNote: sub.managerFeedback,
                                  senderName: managerName || 'Manager',
                                });
                                return (
                                  <a
                                    href={buildWhatsappUrl(teacher.Mobile_number, singleMsg)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={() =>
                                      logWhatsappAlertBackup({
                                        alertType: 'WhatsApp Alert',
                                        recipientType: 'Staff',
                                        recipientId: teacher.User_ID || teacher.Name,
                                        recipientName: teacher.Name,
                                        classOrRole: teacher.Designation || 'Teacher',
                                        mobile: teacher.Mobile_number || '',
                                        summary: `Assignment Reminder (${task.title}): ${teacher.Name}`,
                                        sentBy: managerName || 'Manager',
                                      }).catch(() => {})
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-900 text-[11px] font-black flex items-center gap-1"
                                    title={
                                      teacher.Mobile_number
                                        ? (isEn ? `Send WhatsApp reminder to ${teacher.Mobile_number}` : `${teacher.Mobile_number} पर WhatsApp रिमाइंडर भेजें`)
                                        : (isEn ? 'Send WhatsApp reminder' : 'WhatsApp पर रिमाइंडर भेजें')
                                    }
                                  >
                                    <i className="fa-brands fa-whatsapp text-emerald-600"></i>
                                    <span>{isEn ? 'Remind' : 'याद दिलाएं'}</span>
                                  </a>
                                );
                              })()}
                              {sub.status !== 'verified' && sub.status !== 'waived' && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateTeacherSubStatus(task.id, teacher, 'verified')}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black cursor-pointer"
                                >
                                  {isEn ? 'Verify' : 'सत्यापित करें'}
                                </button>
                              )}
                              {(sub.status === 'assigned' || sub.status === 'revision') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRevisionBox(null);
                                    setWaiveBox(
                                      isWaive
                                        ? null
                                        : { taskId: task.id, teacherKey: tKey, text: sub.waivedReason || '' }
                                    );
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-slate-200 hover:bg-rose-100 text-slate-800 hover:text-rose-800 text-[11px] font-bold cursor-pointer"
                                >
                                  {isEn ? 'Remove (Reason)' : 'हटाएँ (कारण)'}
                                </button>
                              )}
                              {sub.status !== 'assigned' && sub.status !== 'waived' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWaiveBox(null);
                                    setRevisionBox(
                                      isRev
                                        ? null
                                        : { taskId: task.id, teacherKey: tKey, text: sub.managerFeedback || '' }
                                    );
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 text-[11px] font-bold cursor-pointer"
                                >
                                  {isEn ? 'Request Revision' : 'फिर से कराएं'}
                                </button>
                              )}
                            </div>
                          </div>

                          {isWaive && (
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                value={waiveBox.text}
                                onChange={(e) =>
                                  setWaiveBox({ ...waiveBox, text: e.target.value })
                                }
                                placeholder={
                                  isEn
                                    ? 'Write reason to remove this task for this teacher...'
                                    : 'कारण लिखें (जैसे: छुट्टी पर / पहले से पूर्ण / लागू नहीं)...'
                                }
                                className="flex-1 px-2.5 py-1.5 rounded-lg border border-rose-300 bg-white text-xs"
                              />
                              <button
                                type="button"
                                disabled={!waiveBox.text.trim()}
                                onClick={() =>
                                  handleUpdateTeacherSubStatus(task.id, teacher, 'waived', waiveBox.text)
                                }
                                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-black cursor-pointer"
                              >
                                {isEn ? 'Confirm Remove' : 'कारण लिखकर हटाएँ'}
                              </button>
                            </div>
                          )}

                          {isRev && (
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                value={revisionBox.text}
                                onChange={(e) =>
                                  setRevisionBox({ ...revisionBox, text: e.target.value })
                                }
                                placeholder={isEn ? 'Write revision message...' : 'सुधार संदेश लिखें...'}
                                className="flex-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateTeacherSubStatus(task.id, teacher, 'revision', revisionBox.text)
                                }
                                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-black cursor-pointer"
                              >
                                {isEn ? 'Send Back' : 'वापस भेजें'}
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
          })
        )}
      </div>
    </div>
  );
};

export default ManagerTeacherAssignmentsView;
