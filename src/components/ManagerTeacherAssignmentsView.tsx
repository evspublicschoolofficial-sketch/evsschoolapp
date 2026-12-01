import React, { useMemo, useState } from 'react';
import {
  AcademicsConfigSnapshot,
  ManagerTeacherAssignment,
  SchoolUser,
  TeacherAssignmentCategory,
  TeacherAssignmentPriority,
} from '../types';
import {
  createTeacherAssignmentId,
  getTeacherAssignmentSubmission,
  getTeachersOnly,
  isAssignmentTargetedToTeacher,
} from '../utils/academicsHelper';
import { getLocalTimestamp } from '../utils/localTime';

interface ManagerTeacherAssignmentsViewProps {
  config: AcademicsConfigSnapshot;
  users: SchoolUser[];
  managerName: string;
  onSaveConfig: (
    next: AcademicsConfigSnapshot
  ) => Promise<{ sheetSynced?: boolean; sheetError?: string } | void> | void;
  onOpenTimetableInbox?: () => void;
}

const ASSIGNMENT_PRESETS: Array<{
  category: TeacherAssignmentCategory;
  label: string;
  title: string;
  description: string;
  priority: TeacherAssignmentPriority;
  dueLabel: string;
}> = [
  {
    category: 'timetable_periods',
    label: '📅 पीरियड व टाइमटेबल भेजें',
    title: 'अपने सभी पीरियड, कक्षा और विषय चुनकर भेजें',
    description:
      'कृपया "मेरा टाइमटेबल व पीरियड भेजें" में जाकर Period 1 से Period 8 तक अपनी कक्षाएं (Combined होने पर दोनों) व विषय चुनकर सबमिट करें।',
    priority: 'urgent',
    dueLabel: 'आज शाम 5:00 बजे तक',
  },
  {
    category: 'exam_marks',
    label: '📊 परीक्षा अंक (Marks) भरें',
    title: 'अपनी कक्षा व विषय के परीक्षा अंक (Marks) भरकर भेजें',
    description:
      'कृपया मार्कशीट व रिपोर्ट कार्ड पोर्टल में जाकर सभी छात्रों के अंक दर्ज करें और वेरिफिकेशन के लिए भेजें।',
    priority: 'urgent',
    dueLabel: 'कल दोपहर तक',
  },
  {
    category: 'syllabus',
    label: '📚 मासिक सिलेबस अपडेट करें',
    title: 'इस माह का सिलेबस प्लानर व पूर्ण अध्याय अपडेट करें',
    description:
      'कृपया सिलेबस प्लानर में पढ़ाए गए अध्यायों को Completed मार्क करें और अगले सप्ताह की योजना भेजें।',
    priority: 'normal',
    dueLabel: 'इस शनिवार तक',
  },
  {
    category: 'weekly_test',
    label: '📝 साप्ताहिक टेस्ट दर्ज करें',
    title: 'इस सप्ताह के टेस्ट अंक पोर्टल में सेव करें',
    description:
      'कृपया Weekly Tests अनुभाग में सभी छात्रों के टेस्ट नंबर दर्ज कर सबमिट करें।',
    priority: 'normal',
    dueLabel: 'शनिवार शाम तक',
  },
  {
    category: 'exam_seating',
    label: '🪑 परीक्षा रूम ड्यूटी',
    title: 'आवंटित परीक्षा रूम व सीटिंग प्लान चेक कर छात्रों को भेजें',
    description:
      'कृपया एग्जाम रूम व सीटिंग प्लान खोलकर अपने रूम के सभी छात्रों की उपस्थिति व सीट जांचें।',
    priority: 'urgent',
    dueLabel: 'परीक्षा शुरू होने से पहले',
  },
  {
    category: 'custom',
    label: '✍️ कस्टम / अन्य कार्य',
    title: '',
    description: '',
    priority: 'normal',
    dueLabel: 'आज शाम तक',
  },
];

export const ManagerTeacherAssignmentsView: React.FC<ManagerTeacherAssignmentsViewProps> = ({
  config,
  users,
  managerName,
  onSaveConfig,
  onOpenTimetableInbox,
}) => {
  const teachers = useMemo(() => getTeachersOnly(users), [users]);

  const [category, setCategory] = useState<TeacherAssignmentCategory>('timetable_periods');
  const [title, setTitle] = useState<string>(ASSIGNMENT_PRESETS[0].title);
  const [description, setDescription] = useState<string>(ASSIGNMENT_PRESETS[0].description);
  const [priority, setPriority] = useState<TeacherAssignmentPriority>('urgent');
  const [dueLabel, setDueLabel] = useState<string>('आज शाम 5:00 बजे तक');
  const [targetAll, setTargetAll] = useState<boolean>(true);
  const [selectedTeacherIds, setSelectedTeacherIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [revisionBox, setRevisionBox] = useState<{ taskId: string; teacherKey: string; text: string } | null>(null);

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

  const applyPreset = (preset: (typeof ASSIGNMENT_PRESETS)[number]) => {
    setCategory(preset.category);
    if (preset.title) setTitle(preset.title);
    if (preset.description) setDescription(preset.description);
    setPriority(preset.priority);
    setDueLabel(preset.dueLabel);
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('⚠️ कृपया कार्य का शीर्षक (Title) लिखें');
      return;
    }
    if (!targetAll && selectedTeacherIds.length === 0) {
      showToast('⚠️ कृपया कम से कम 1 शिक्षक चुनें या "सभी शिक्षक" चुनें');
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
      setExpandedTaskId(newTask.id);
      if (category === 'custom') {
        setTitle('');
        setDescription('');
      }
      showToast(
        res && typeof res === 'object' && res.sheetSynced
          ? '✅ असाइनमेंट सभी चयनित शिक्षकों के पोर्टल पर भेज दिया गया व Sheet में सेव हुआ!'
          : '✅ असाइनमेंट शिक्षकों के पोर्टल पर लाइव भेज दिया गया!'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateTeacherSubStatus = async (
    taskId: string,
    teacher: SchoolUser,
    status: 'verified' | 'revision',
    feedback?: string
  ) => {
    const tKey = String(teacher.User_ID || '').trim().toLowerCase();
    const nowTs = getLocalTimestamp();
    const nextList = (config.teacherAssignments || []).map((a) => {
      if (a.id !== taskId) return a;
      const existingSub = getTeacherAssignmentSubmission(a, teacher);
      return {
        ...a,
        submissions: {
          ...(a.submissions || {}),
          [tKey]: {
            ...existingSub,
            teacherId: teacher.User_ID,
            teacherName: teacher.Name,
            status,
            verifiedBy: managerName || 'Manager',
            verifiedAt: nowTs,
            managerFeedback: status === 'revision' ? feedback || 'कृपया सुधार करके पुनः भेजें' : '',
          },
        },
      };
    });
    await onSaveConfig({ ...config, teacherAssignments: nextList });
    setRevisionBox(null);
    showToast(
      status === 'verified'
        ? `✅ ${teacher.Name} का कार्य Verify हो गया!`
        : `↩️ ${teacher.Name} को सुधार के लिए पुनः भेजा गया`
    );
  };

  const handleVerifyAllSubmittedForTask = async (task: ManagerTeacherAssignment) => {
    const nowTs = getLocalTimestamp();
    const targetTeachers = teachers.filter((t) => isAssignmentTargetedToTeacher(task, t));
    const nextSubs = { ...(task.submissions || {}) };
    let count = 0;
    for (const t of targetTeachers) {
      const k = String(t.User_ID || '').trim().toLowerCase();
      if (nextSubs[k]?.status === 'submitted') {
        nextSubs[k] = {
          ...nextSubs[k],
          status: 'verified',
          verifiedBy: managerName || 'Manager',
          verifiedAt: nowTs,
        };
        count++;
      }
    }
    if (count === 0) return;
    const nextList = (config.teacherAssignments || []).map((a) =>
      a.id === task.id ? { ...a, submissions: nextSubs } : a
    );
    await onSaveConfig({ ...config, teacherAssignments: nextList });
    showToast(`✅ ${count} शिक्षकों के भेजे हुए कार्य Verify हो गए!`);
  };

  const handleToggleCloseTask = async (taskId: string) => {
    const nextList = (config.teacherAssignments || []).map((a) =>
      a.id === taskId ? { ...a, isClosed: !a.isClosed } : a
    );
    await onSaveConfig({ ...config, teacherAssignments: nextList });
  };

  const handleDeleteTask = async (taskId: string) => {
    const nextList = (config.teacherAssignments || []).filter((a) => a.id !== taskId);
    await onSaveConfig({ ...config, teacherAssignments: nextList });
    showToast('🗑️ असाइनमेंट हटाया गया');
  };

  return (
    <div className="space-y-5 animate-fadeIn">
      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-[140] px-4 py-3 rounded-xl bg-[#0c2340] text-amber-300 font-bold text-xs sm:text-sm shadow-2xl border border-amber-400/50">
          {toastMsg}
        </div>
      )}

      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#0c2340] text-amber-300 flex items-center justify-center text-lg shrink-0">
            <i className="fa-solid fa-thumbtack" aria-hidden="true"></i>
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-slate-900">
              📌 शिक्षकों को कार्य सौंपें व ट्रैक करें (Teacher Assignments)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              यहाँ से जो भी कार्य भेजेंगे वह हर शिक्षक के पोर्टल में सबसे ऊपर Urgent Assignment की तरह दिखेगा ताकि वे तुरंत पूरा करके भेजें।
            </p>
          </div>
        </div>
        {onOpenTimetableInbox && (
          <button
            type="button"
            onClick={onOpenTimetableInbox}
            className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 text-xs font-black cursor-pointer shrink-0"
          >
            📅 टीचर पीरियड वेरिफाई इनबॉक्स →
          </button>
        )}
      </div>

      {/* Create Assignment Form */}
      <form
        onSubmit={handleCreateAssignment}
        className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4"
      >
        <div>
          <label className="block text-xs font-black text-slate-800 mb-2">
            1. कार्य का प्रकार चुनें (Quick Presets):
          </label>
          <div className="flex flex-wrap gap-1.5">
            {ASSIGNMENT_PRESETS.map((p) => (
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
              कार्य का शीर्षक (Assignment Title) *
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="जैसे: आज शाम तक सभी टीचर अपने पीरियड चुनकर भेजें"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm font-bold text-slate-900"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">प्राथमिकता</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TeacherAssignmentPriority)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
              >
                <option value="urgent">🔴 Urgent (तुरंत)</option>
                <option value="normal">🟡 Normal</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">अंतिम समय</label>
              <input
                type="text"
                value={dueLabel}
                onChange={(e) => setDueLabel(e.target.value)}
                placeholder="आज शाम 5 बजे तक"
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
              />
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            शिक्षकों के लिए निर्देश (Instructions)
          </label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="स्पष्ट लिखें कि शिक्षक को क्या पूरा करके भेजना है..."
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-800"
          />
        </div>

        {/* Target Teachers */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-700">किस शिक्षक को भेजना है:</span>
            <button
              type="button"
              onClick={() => setTargetAll(true)}
              className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                targetAll
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              👥 सभी शिक्षक ({teachers.length})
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
              🎯 चुनिंदा शिक्षक चुनें
            </button>
          </div>

          {!targetAll && (
            <div className="flex flex-wrap gap-1.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              {teachers.map((t) => {
                const checked = selectedTeacherIds.includes(t.User_ID);
                return (
                  <button
                    key={t.User_ID}
                    type="button"
                    onClick={() =>
                      setSelectedTeacherIds((prev) =>
                        checked ? prev.filter((id) => id !== t.User_ID) : [...prev, t.User_ID]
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
            {saving ? 'भेजा जा रहा है...' : '📤 शिक्षकों को असाइनमेंट भेजें (Assign Now)'}
          </button>
        </div>
      </form>

      {/* Active & Past Assignments Tracker */}
      <div className="space-y-3">
        <h3 className="text-sm font-black text-slate-900">
          भेजे गए असाइनमेंट व लाइव प्रगति ({assignments.length})
        </h3>

        {assignments.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-500">
            अभी तक कोई असाइनमेंट नहीं बनाया गया है। ऊपर से 1-क्लिक में शिक्षकों को कार्य भेजें।
          </div>
        ) : (
          assignments.map((task) => {
            const targetTeachers = teachers.filter((t) => isAssignmentTargetedToTeacher(task, t));
            const subRows = targetTeachers.map((t) => ({
              teacher: t,
              sub: getTeacherAssignmentSubmission(task, t),
            }));
            const submittedCount = subRows.filter((r) => r.sub.status === 'submitted').length;
            const verifiedCount = subRows.filter((r) => r.sub.status === 'verified').length;
            const pendingCount = subRows.filter(
              (r) => r.sub.status === 'assigned' || r.sub.status === 'revision'
            ).length;
            const doneTotal = submittedCount + verifiedCount;
            const pct = targetTeachers.length > 0 ? Math.round((doneTotal / targetTeachers.length) * 100) : 0;
            const isExpanded = expandedTaskId === task.id;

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
                            🔴 URGENT
                          </span>
                        )}
                        {task.isClosed ? (
                          <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-black">
                            बंद (Closed)
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-black">
                            सक्रिय (Live)
                          </span>
                        )}
                        {task.dueLabel && (
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 text-[10px] font-bold">
                            ⏰ {task.dueLabel}
                          </span>
                        )}
                        <span className="text-[11px] text-slate-400">{task.createdAt}</span>
                      </div>
                      <div className="text-sm font-black text-slate-900">{task.title}</div>
                      {task.description && <p className="text-xs text-slate-600">{task.description}</p>}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {submittedCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleVerifyAllSubmittedForTask(task)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer"
                        >
                          ✅ भेजे गए ({submittedCount}) Verify करें
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedTaskId(isExpanded ? null : task.id)}
                        className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-bold cursor-pointer border border-indigo-200"
                      >
                        {isExpanded ? 'सूची छुपाएं ▲' : `शिक्षक स्थिति (${doneTotal}/${targetTeachers.length}) ▼`}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleCloseTask(task.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                      >
                        {task.isClosed ? 'पुनः खोलें' : 'बंद करें'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTask(task.id)}
                        className="px-2 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer"
                        title="हटाएं"
                      >
                        <i className="fa-solid fa-trash"></i>
                      </button>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between text-[11px] font-bold text-slate-600">
                      <span>
                        प्रगति: {doneTotal}/{targetTeachers.length} पूर्ण ({pct}%) ·{' '}
                        <span className="text-amber-700">{pendingCount} बाकी</span> ·{' '}
                        <span className="text-indigo-700">{submittedCount} वेरिफिकेशन बाकी</span> ·{' '}
                        <span className="text-emerald-700">{verifiedCount} स्वीकृत</span>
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
                    {subRows.map(({ teacher, sub }) => {
                      const tKey = String(teacher.User_ID || '').trim().toLowerCase();
                      const isRev =
                        revisionBox?.taskId === task.id && revisionBox?.teacherKey === tKey;
                      return (
                        <div key={teacher.User_ID} className="px-4 py-2.5 space-y-2">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-black text-slate-900">{teacher.Name}</span>
                                {sub.status === 'verified' && (
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
                                    ✅ स्वीकृत
                                  </span>
                                )}
                                {sub.status === 'submitted' && (
                                  <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-black">
                                    📤 भेजा गया
                                  </span>
                                )}
                                {sub.status === 'revision' && (
                                  <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-black">
                                    ↩️ सुधार हेतु वापस
                                  </span>
                                )}
                                {sub.status === 'assigned' && (
                                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black">
                                    ⏳ बाकी
                                  </span>
                                )}
                              </div>
                              {sub.note && (
                                <div className="text-[11px] text-slate-600">
                                  टीचर नोट: "{sub.note}" {sub.submittedAt ? `(${sub.submittedAt})` : ''}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-1.5 shrink-0">
                              {sub.status !== 'verified' && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateTeacherSubStatus(task.id, teacher, 'verified')}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black cursor-pointer"
                                >
                                  ✅ Verify करें
                                </button>
                              )}
                              {sub.status !== 'assigned' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevisionBox(
                                      isRev
                                        ? null
                                        : { taskId: task.id, teacherKey: tKey, text: sub.managerFeedback || '' }
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 text-[11px] font-bold cursor-pointer"
                                >
                                  ↩️ फिर से कराएं
                                </button>
                              )}
                            </div>
                          </div>

                          {isRev && (
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                value={revisionBox.text}
                                onChange={(e) =>
                                  setRevisionBox({ ...revisionBox, text: e.target.value })
                                }
                                placeholder="सुधार संदेश लिखें..."
                                className="flex-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateTeacherSubStatus(task.id, teacher, 'revision', revisionBox.text)
                                }
                                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-black cursor-pointer"
                              >
                                वापस भेजें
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
