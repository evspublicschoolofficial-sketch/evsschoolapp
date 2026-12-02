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
  onRefreshFromServer,
  onOpenTimetableInbox,
  onOpenManagerTeaching,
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
  const [refreshing, setRefreshing] = useState(false);
  const [sheetSyncBanner, setSheetSyncBanner] = useState<'idle' | 'synced' | 'server_only'>('idle');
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
          ? '🔄 सभी शिक्षकों के ताज़ा असाइनमेंट व Sheet डेटा अपडेट हो गए!'
          : '🔄 सर्वर से ताज़ा असाइनमेंट अपडेट हो गए (अन्य डिवाइस से सिंक के लिए Apps Script Deploy जांचें)'
      );
    } catch {
      showToast('⚠️ रिफ्रेश करने में समस्या आई, कृपया पुनः प्रयास करें');
    } finally {
      setRefreshing(false);
    }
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
      const synced = Boolean(res && typeof res === 'object' && res.sheetSynced);
      setSheetSyncBanner(synced ? 'synced' : 'server_only');
      setExpandedTaskId(newTask.id);
      if (category === 'custom') {
        setTitle('');
        setDescription('');
      }
      showToast(
        synced
          ? '✅ असाइनमेंट सभी चयनित शिक्षकों के पोर्टल पर भेज दिया गया व Sheet में सेव हुआ!'
          : '✅ असाइनमेंट पोर्टल पर सेव हुआ (2-वे Sheet सिंक के लिए Apps Script New Version Deploy करें)'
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
      cleanedSubs[tKey] = {
        ...existingSub,
        teacherId: canonicalId,
        teacherName: teacher.Name || existingSub.teacherName || canonicalId,
        status,
        verifiedBy: managerName || 'Manager',
        verifiedAt: nowTs,
        managerFeedback: status === 'revision' ? feedback || 'कृपया सुधार करके पुनः भेजें' : '',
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
    await onSaveConfig(
      { ...config, teacherAssignments: nextList },
      { deletedAssignmentIds: [taskId] }
    );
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
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
              <span>{refreshing ? 'रिफ्रेश हो रहा...' : '🔄 लाइव रिफ्रेश (Sync)'}</span>
            </button>
            {onOpenManagerTeaching && (
              <button
                type="button"
                onClick={onOpenManagerTeaching}
                className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black cursor-pointer shadow-xs"
              >
                👨‍🏫 मेरी क्लासेस जोड़ें (Manager Teaching) →
              </button>
            )}
            {onOpenTimetableInbox && (
              <button
                type="button"
                onClick={onOpenTimetableInbox}
                className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 text-xs font-black cursor-pointer"
              >
                📅 टीचर पीरियड वेरिफाई इनबॉक्स →
              </button>
            )}
          </div>
        </div>
        {sheetSyncBanner === 'server_only' && (
          <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-[11px] font-bold text-amber-950">
            ⚠️ अन्य मोबाइल या Shared Link से आने वाले असाइनमेंट भी एक साथ दिखने के लिए कृपया{' '}
            <span className="underline">Sheet Sync → ⚙️ Apps Script कोड</span> को एक बार{' '}
            <span className="font-black">New Version Deploy</span> करें।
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
              👥 सभी शिक्षक व टीचिंग मैनेजर ({teachers.length})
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
                    {isMgr ? ' (Manager)' : ''}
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
            const pendingRows = subRows.filter(
              (r) => r.sub.status === 'assigned' || r.sub.status === 'revision'
            );
            const pendingCount = pendingRows.length;
            const doneTotal = submittedCount + verifiedCount;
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
                            title="सभी Pending टीचर्स के नाम की लिस्ट Staff Group में भेजें"
                          >
                            <i className="fa-brands fa-whatsapp text-emerald-600 text-sm"></i>
                            <span>ग्रुप रिमाइंडर ({pendingCount})</span>
                          </a>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard?.writeText(groupWaMsg);
                                showToast('📋 Pending शिक्षकों की WhatsApp लिस्ट कॉपी हो गई!');
                              } catch {
                                showToast('⚠️ कॉपी नहीं हो सका — सीधे ग्रुप रिमाइंडर दबाएं');
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                            title="WhatsApp रिमाइंडर संदेश कॉपी करें"
                          >
                            📋 कॉपी
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedTaskId(isExpanded ? null : task.id)}
                        className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-bold cursor-pointer border border-indigo-200"
                      >
                        {isExpanded ? 'सूची छुपाएं ▲' : `शिक्षक स्थिति (${doneTotal}/${totalTargetCount}) ▼`}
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
                        प्रगति: {doneTotal}/{totalTargetCount} पूर्ण ({pct}%) ·{' '}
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
                    {subRows.map(({ teacher, sub }, rowIdx) => {
                      const tKey = (resolveTeacherCanonicalId(teacher) || String(teacher.Name || `row_${rowIdx}`))
                        .trim()
                        .toLowerCase();
                      const isRev =
                        revisionBox?.taskId === task.id && revisionBox?.teacherKey === tKey;
                      return (
                        <div key={`${tKey}_${rowIdx}`} className="px-4 py-2.5 space-y-2">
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
                                        ? `${teacher.Mobile_number} पर WhatsApp रिमाइंडर भेजें`
                                        : 'WhatsApp पर रिमाइंडर भेजें'
                                    }
                                  >
                                    <i className="fa-brands fa-whatsapp text-emerald-600"></i>
                                    <span>याद दिलाएं</span>
                                  </a>
                                );
                              })()}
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
