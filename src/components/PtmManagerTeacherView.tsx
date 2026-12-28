import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Student } from '../types';
import {
  buildPtmAbsentFollowUpUrl,
  buildPtmInviteWhatsAppUrl,
  exportPtmCsvWithBom,
  formatPtmDateDisplay,
  formatTime12h,
  PTM_QUICK_REMARKS,
  type PtmAttendanceStatus,
  type PtmAttendeeType,
  type PtmRecord,
  type PtmSession,
} from '../types/ptm';
import { getStaffAuthHeaders } from '../utils/feeRecoveryHelper';
import { useSchoolConfig } from '../hooks/useSchoolConfig';

interface PtmManagerTeacherViewProps {
  mode: 'manager' | 'teacher';
  currentLang: 'en' | 'hi';
  students: Student[];
  getClassName: (s: Student) => string;
  assignedClass?: string;
}

const getStudentIdStr = (s: Student): string =>
  String(s.Student_ID || s.Admission_No || '').trim();
const getStudentNameStr = (s: Student): string =>
  String(s.Student_Name || 'Student').trim();
const getStudentMobileStr = (s: Student): string =>
  String(s.Parent_Mobile || '').trim();
const getStudentDuesNum = (s: Student): number => {
  const n = Number(s.Balance_Amount ?? s.Total_Due ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

export const PtmManagerTeacherView: React.FC<PtmManagerTeacherViewProps> = ({
  mode,
  currentLang,
  students,
  getClassName,
  assignedClass = '',
}) => {
  const isEn = currentLang === 'en';
  const schoolCfg = useSchoolConfig();
  const isManager = mode === 'manager';

  const [loading, setLoading] = useState(true);
  const [sessions, setSessions] = useState<PtmSession[]>([]);
  const [records, setRecords] = useState<PtmRecord[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [classFilter, setClassFilter] = useState<string>(isManager ? 'All' : assignedClass || 'All');
  const [statusFilter, setStatusFilter] = useState<'all' | 'attended' | 'absent' | 'going' | 'pending'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Inline drafts per student key
  const [drafts, setDrafts] = useState<
    Record<string, { attendanceStatus: PtmAttendanceStatus; attendee: PtmAttendeeType; note: string; followUpDate: string }>
  >({});
  const [savingKey, setSavingKey] = useState<string>('');

  // Create / Edit session modal state (manager only)
  const [formOpen, setFormOpen] = useState(false);
  const [savingSession, setSavingSession] = useState(false);
  const [editingId, setEditingId] = useState<string>('');
  const [fTitle, setFTitle] = useState('Parent-Teacher Meeting (PTM)');
  const [fDate, setFDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [fStart, setFStart] = useState('09:00');
  const [fEnd, setFEnd] = useState('12:30');
  const [fVenue, setFVenue] = useState('');
  const [fClass, setFClass] = useState('All');
  const [fSlotMinutes, setFSlotMinutes] = useState<number>(0);
  const [fShowDues, setFShowDues] = useState(false);
  const [fNotes, setFNotes] = useState('');
  const [fStatus, setFStatus] = useState<'upcoming' | 'completed' | 'cancelled'>('upcoming');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string>('');

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 3500);
  };

  const fetchOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/ptm/overview?_t=${Date.now()}`, {
        credentials: 'include',
        headers: getStaffAuthHeaders(false),
        cache: 'no-store',
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        const list: PtmSession[] = Array.isArray(data.sessions) ? data.sessions : [];
        setSessions(list);
        setRecords(Array.isArray(data.records) ? data.records : []);
        setSelectedSessionId((prev) => {
          if (prev && list.some((s) => s.id === prev)) return prev;
          return list[0]?.id || '';
        });
      }
    } catch {
      showToast('err', isEn ? 'Could not load PTM records.' : 'PTM डेटा लोड नहीं हो सका।');
    } finally {
      setLoading(false);
    }
  }, [isEn]);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => {
      const cls = getClassName(s);
      if (cls) set.add(cls);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [students, getClassName]);

  const visibleSessions = useMemo(() => {
    if (isManager) return sessions;
    const myCls = (assignedClass || '').trim().toLowerCase();
    return sessions.filter((s) => {
      const tc = (s.targetClass || 'All').trim().toLowerCase();
      return tc === 'all' || !myCls || myCls === 'all' || tc === myCls;
    });
  }, [sessions, isManager, assignedClass]);

  const activeSession = useMemo(
    () => visibleSessions.find((s) => s.id === selectedSessionId) || visibleSessions[0] || null,
    [visibleSessions, selectedSessionId]
  );

  const recordMap = useMemo(() => {
    const m = new Map<string, PtmRecord>();
    if (!activeSession) return m;
    for (const r of records) {
      if (r.sessionId === activeSession.id) {
        m.set(String(r.studentId || '').toLowerCase(), r);
      }
    }
    return m;
  }, [records, activeSession]);

  const sessionStudents = useMemo(() => {
    if (!activeSession) return [];
    const targetCls = (activeSession.targetClass || 'All').trim().toLowerCase();
    return students.filter((s) => {
      const sCls = (getClassName(s) || '').trim().toLowerCase();
      if (targetCls !== 'all' && sCls !== targetCls) return false;
      if (!isManager && assignedClass && assignedClass.toLowerCase() !== 'all') {
        if (sCls !== assignedClass.trim().toLowerCase()) return false;
      }
      return Boolean(getStudentIdStr(s));
    });
  }, [students, activeSession, getClassName, isManager, assignedClass]);

  const filteredStudents = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return sessionStudents.filter((s) => {
      const cls = getClassName(s);
      if (isManager && classFilter !== 'All' && cls !== classFilter) return false;
      const sid = getStudentIdStr(s);
      const rec = recordMap.get(sid.toLowerCase());
      const att = rec?.attendanceStatus || 'pending';
      const rsvp = rec?.rsvpStatus || 'pending';
      if (statusFilter === 'attended' && att !== 'attended') return false;
      if (statusFilter === 'absent' && att !== 'absent') return false;
      if (statusFilter === 'going' && rsvp !== 'going') return false;
      if (statusFilter === 'pending' && att !== 'pending') return false;
      if (q) {
        const hay = `${getStudentNameStr(s)} ${sid} ${s.Father_Name || ''} ${getStudentMobileStr(s)} ${cls}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sessionStudents, getClassName, isManager, classFilter, recordMap, statusFilter, searchTerm]);

  const summary = useMemo(() => {
    let attended = 0;
    let absent = 0;
    let going = 0;
    let pending = 0;
    const byClass: Record<string, { total: number; attended: number; absent: number }> = {};
    for (const s of sessionStudents) {
      const cls = getClassName(s) || 'Other';
      if (!byClass[cls]) byClass[cls] = { total: 0, attended: 0, absent: 0 };
      byClass[cls].total++;
      const rec = recordMap.get(getStudentIdStr(s).toLowerCase());
      if (rec?.attendanceStatus === 'attended') {
        attended++;
        byClass[cls].attended++;
      } else if (rec?.attendanceStatus === 'absent') {
        absent++;
        byClass[cls].absent++;
      } else {
        pending++;
      }
      if (rec?.rsvpStatus === 'going') going++;
    }
    return { total: sessionStudents.length, attended, absent, going, pending, byClass };
  }, [sessionStudents, recordMap, getClassName]);

  const openCreateForm = () => {
    setEditingId('');
    setFTitle('Parent-Teacher Meeting (PTM)');
    setFDate(new Date().toISOString().slice(0, 10));
    setFStart('09:00');
    setFEnd('12:30');
    setFVenue('');
    setFClass('All');
    setFSlotMinutes(0);
    setFShowDues(false);
    setFNotes('');
    setFStatus('upcoming');
    setFormOpen(true);
  };

  const openEditForm = (s: PtmSession) => {
    setEditingId(s.id);
    setFTitle(s.title);
    setFDate(s.date);
    setFStart(s.startTime);
    setFEnd(s.endTime);
    setFVenue(s.venue);
    setFClass(s.targetClass || 'All');
    setFSlotMinutes(s.slotMinutes || 0);
    setFShowDues(Boolean(s.showDues));
    setFNotes(s.notes || '');
    setFStatus(s.status || 'upcoming');
    setFormOpen(true);
  };

  const handleSaveSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fDate) return;
    setSavingSession(true);
    try {
      const res = await fetch('/api/ptm/sessions', {
        method: 'POST',
        credentials: 'include',
        headers: getStaffAuthHeaders(true),
        body: JSON.stringify({
          id: editingId || undefined,
          title: fTitle.trim() || 'Parent-Teacher Meeting (PTM)',
          date: fDate,
          startTime: fStart,
          endTime: fEnd,
          venue: fVenue.trim(),
          targetClass: fClass,
          slotMinutes: fSlotMinutes,
          showDues: fShowDues,
          notes: fNotes.trim(),
          status: fStatus,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        showToast('err', data?.error || (isEn ? 'Failed to save PTM schedule.' : 'PTM सेव नहीं हो सका।'));
        return;
      }
      setFormOpen(false);
      await fetchOverview();
      setSelectedSessionId(data.session.id);
      showToast('ok', isEn ? 'PTM schedule saved.' : 'PTM शेड्यूल सेव हो गया!');
    } finally {
      setSavingSession(false);
    }
  };

  const handleDeleteSession = async (id: string) => {
    try {
      const res = await fetch(`/api/ptm/sessions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: getStaffAuthHeaders(false),
      });
      if (!res.ok) {
        showToast('err', isEn ? 'Could not delete PTM.' : 'PTM हटाया नहीं जा सका।');
        return;
      }
      setDeleteConfirmId('');
      await fetchOverview();
      showToast('ok', isEn ? 'PTM deleted.' : 'PTM शेड्यूल हटा दिया गया।');
    } catch {
      showToast('err', isEn ? 'Network error.' : 'नेटवर्क त्रुटि।');
    }
  };

  const getDraft = (s: Student) => {
    const sid = getStudentIdStr(s);
    const key = `${activeSession?.id || ''}__${sid}`;
    const existing = drafts[key];
    if (existing) return existing;
    const rec = recordMap.get(sid.toLowerCase());
    return {
      attendanceStatus: rec?.attendanceStatus || 'pending',
      attendee: (rec?.attendee || '') as PtmAttendeeType,
      note: rec?.note || '',
      followUpDate: rec?.followUpDate || '',
    };
  };

  const updateDraft = (
    s: Student,
    patch: Partial<{ attendanceStatus: PtmAttendanceStatus; attendee: PtmAttendeeType; note: string; followUpDate: string }>
  ) => {
    if (!activeSession) return;
    const sid = getStudentIdStr(s);
    const key = `${activeSession.id}__${sid}`;
    const current = getDraft(s);
    setDrafts((prev) => ({ ...prev, [key]: { ...current, ...patch } }));
  };

  const saveStudentRecord = async (s: Student, override?: Partial<{ attendanceStatus: PtmAttendanceStatus; attendee: PtmAttendeeType; note: string; followUpDate: string }>) => {
    if (!activeSession) return;
    const sid = getStudentIdStr(s);
    const key = `${activeSession.id}__${sid}`;
    const current = { ...getDraft(s), ...(override || {}) };
    setDrafts((prev) => ({ ...prev, [key]: current }));
    setSavingKey(key);
    try {
      const res = await fetch('/api/ptm/records', {
        method: 'POST',
        credentials: 'include',
        headers: getStaffAuthHeaders(true),
        body: JSON.stringify({
          sessionId: activeSession.id,
          studentId: sid,
          studentName: getStudentNameStr(s),
          className: getClassName(s),
          parentMobile: getStudentMobileStr(s),
          attendanceStatus: current.attendanceStatus,
          attendee: current.attendee,
          note: current.note,
          followUpDate: current.followUpDate,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        showToast('err', data?.error || (isEn ? 'Save failed.' : 'सेव नहीं हो सका।'));
        return;
      }
      setRecords((prev) => {
        const idx = prev.findIndex((r) => r.sessionId === activeSession.id && r.studentId.toLowerCase() === sid.toLowerCase());
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = data.record;
          return next;
        }
        return [...prev, data.record];
      });
      showToast('ok', isEn ? `Saved for ${getStudentNameStr(s)}` : `${getStudentNameStr(s)} का रिकॉर्ड सेव हो गया।`);
    } finally {
      setSavingKey('');
    }
  };

  const handleExportCsv = () => {
    if (!activeSession) return;
    exportPtmCsvWithBom(
      activeSession,
      filteredStudents.map((s) => {
        const sid = getStudentIdStr(s);
        const rec = recordMap.get(sid.toLowerCase());
        const d = getDraft(s);
        return {
          studentId: sid,
          studentName: getStudentNameStr(s),
          className: getClassName(s),
          parentMobile: getStudentMobileStr(s),
          rsvpStatus: rec?.rsvpStatus || 'pending',
          preferredSlot: rec?.preferredSlot || '',
          attendanceStatus: d.attendanceStatus,
          attendee: d.attendee,
          note: d.note,
          followUpDate: d.followUpDate,
        };
      })
    );
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-[#0c2340] text-white rounded-2xl p-4 sm:p-5 border-b-4 border-amber-400 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-extrabold flex items-center gap-2 text-amber-300">
            <i className="fa-solid fa-handshake"></i>
            <span>{isEn ? 'PTM Management Desk' : 'PTM (अभिभावक-शिक्षक बैठक) प्रबंधन'}</span>
          </h2>
          <p className="text-xs text-slate-300 mt-0.5">
            {isManager
              ? isEn
                ? 'Schedule PTMs, track parent RSVP & attendance, export registers, and send WhatsApp reminders.'
                : 'PTM शेड्यूल बनाएँ, अभिभावक RSVP व उपस्थिति ट्रैक करें, रजिस्टर प्रिंट करें व अनुपस्थित रिमाइंडर भेजें।'
              : isEn
              ? `Mark parent attendance, add concise feedback notes, and schedule follow-ups (${assignedClass || 'Your Class'}).`
              : `अभिभावकों की उपस्थिति दर्ज करें, 1-लाइन फ़ीडबैक लिखें और अगली मुलाक़ात तय करें (${assignedClass || 'आपकी कक्षा'})।`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={fetchOverview}
            className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <i className={`fa-solid fa-rotate-right ${loading ? 'fa-spin' : ''}`}></i>
            <span>{isEn ? 'Refresh' : 'ताज़ा करें'}</span>
          </button>
          {isManager && (
            <button
              type="button"
              onClick={openCreateForm}
              className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#0c2340] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-plus"></i>
              <span>{isEn ? 'New PTM Schedule' : 'नया PTM शेड्यूल'}</span>
            </button>
          )}
        </div>
      </div>

      {toast && (
        <div
          className={`px-4 py-2.5 rounded-xl text-xs font-bold border ${
            toast.kind === 'ok'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Session Selector Strip */}
      {loading && visibleSessions.length === 0 ? (
        <div className="bg-white rounded-2xl p-10 text-center text-slate-500 text-sm font-semibold border border-slate-200">
          <i className="fa-solid fa-circle-notch fa-spin mr-2 text-indigo-600"></i>
          {isEn ? 'Loading PTM schedules...' : 'PTM शेड्यूल लोड हो रहे हैं...'}
        </div>
      ) : visibleSessions.length === 0 ? (
        <div className="bg-white rounded-2xl p-8 text-center border border-dashed border-slate-300 space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto text-xl">
            <i className="fa-solid fa-calendar-plus"></i>
          </div>
          <h3 className="text-base font-bold text-slate-800">
            {isEn ? 'No PTM scheduled yet' : 'अभी कोई PTM शेड्यूल नहीं बना है'}
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {isManager
              ? isEn
                ? 'Create your first PTM schedule to let teachers record meeting notes and parents confirm RSVP.'
                : 'पहला PTM शेड्यूल बनाएँ ताकि शिक्षक नोट्स लिख सकें और अभिभावक RSVP दर्ज कर सकें।'
              : isEn
              ? 'The school manager has not scheduled a PTM for your class yet.'
              : 'प्रबंधक द्वारा अभी आपकी कक्षा के लिए कोई PTM शेड्यूल नहीं किया गया है।'}
          </p>
          {isManager && (
            <button
              type="button"
              onClick={openCreateForm}
              className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
            >
              {isEn ? 'Create First PTM' : 'पहला PTM बनाएँ'}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {visibleSessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedSessionId(s.id)}
                className={`px-3.5 py-2.5 rounded-xl border text-left shrink-0 transition-colors cursor-pointer ${
                  activeSession?.id === s.id
                    ? 'bg-indigo-700 text-white border-indigo-700'
                    : 'bg-white text-slate-800 border-slate-200 hover:border-indigo-400'
                }`}
              >
                <div className="text-xs font-extrabold whitespace-nowrap">{s.title}</div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    activeSession?.id === s.id ? 'text-indigo-100' : 'text-slate-500'
                  }`}
                >
                  {formatPtmDateDisplay(s.date, currentLang)} · {s.targetClass === 'All' ? (isEn ? 'All Classes' : 'सभी कक्षाएँ') : s.targetClass}
                </div>
              </button>
            ))}
          </div>

          {activeSession && (
            <div className="space-y-4">
              {/* Active Session Details + Actions */}
              <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-extrabold text-slate-900">{activeSession.title}</h3>
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                        activeSession.status === 'completed'
                          ? 'bg-emerald-100 text-emerald-800'
                          : activeSession.status === 'cancelled'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-indigo-100 text-indigo-800'
                      }`}
                    >
                      {activeSession.status === 'completed'
                        ? isEn ? 'Completed' : 'पूर्ण'
                        : activeSession.status === 'cancelled'
                        ? isEn ? 'Cancelled' : 'रद्द'
                        : isEn ? 'Upcoming' : 'आगामी'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 font-medium">
                    <span>
                      <i className="fa-regular fa-calendar mr-1 text-indigo-600"></i>
                      {formatPtmDateDisplay(activeSession.date, currentLang)}
                    </span>
                    <span>
                      <i className="fa-regular fa-clock mr-1 text-indigo-600"></i>
                      {formatTime12h(activeSession.startTime)} – {formatTime12h(activeSession.endTime)}
                    </span>
                    {activeSession.venue && (
                      <span>
                        <i className="fa-solid fa-location-dot mr-1 text-indigo-600"></i>
                        {activeSession.venue}
                      </span>
                    )}
                    <span>
                      <i className="fa-solid fa-chalkboard-user mr-1 text-indigo-600"></i>
                      {activeSession.targetClass === 'All' ? (isEn ? 'All Classes' : 'सभी कक्षाएँ') : activeSession.targetClass}
                    </span>
                  </div>
                  {activeSession.notes && (
                    <p className="text-xs text-slate-500 pt-0.5">{activeSession.notes}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <a
                    href={buildPtmInviteWhatsAppUrl(schoolCfg.schoolDisplayName, activeSession)}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                  >
                    <i className="fa-brands fa-whatsapp"></i>
                    <span>{isEn ? 'Share Invite' : 'WhatsApp आमंत्रण'}</span>
                  </a>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-file-csv text-emerald-700"></i>
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer print:hidden"
                  >
                    <i className="fa-solid fa-print text-indigo-700"></i>
                    <span>{isEn ? 'Print' : 'प्रिंट'}</span>
                  </button>
                  {isManager && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditForm(activeSession)}
                        className="px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold cursor-pointer"
                      >
                        <i className="fa-solid fa-pen mr-1"></i>
                        {isEn ? 'Edit' : 'बदलें'}
                      </button>
                      {deleteConfirmId === activeSession.id ? (
                        <button
                          type="button"
                          onClick={() => handleDeleteSession(activeSession.id)}
                          className="px-3 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
                        >
                          {isEn ? 'Confirm Delete' : 'पक्का हटाएँ'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(activeSession.id)}
                          className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer"
                        >
                          <i className="fa-solid fa-trash"></i>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Live Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {[
                  { label: isEn ? 'Total' : 'कुल छात्र', val: summary.total, cls: 'bg-slate-50 border-slate-200 text-slate-900' },
                  { label: isEn ? 'RSVP Going' : 'RSVP आने वाले', val: summary.going, cls: 'bg-indigo-50 border-indigo-200 text-indigo-900' },
                  { label: isEn ? 'Attended' : 'उपस्थित', val: summary.attended, cls: 'bg-emerald-50 border-emerald-200 text-emerald-900' },
                  { label: isEn ? 'Absent' : 'अनुपस्थित', val: summary.absent, cls: 'bg-rose-50 border-rose-200 text-rose-900' },
                  { label: isEn ? 'Pending' : 'बाकी', val: summary.pending, cls: 'bg-amber-50 border-amber-200 text-amber-900' },
                ].map((c) => (
                  <div key={c.label} className={`rounded-xl border p-3 ${c.cls}`}>
                    <div className="text-[11px] font-semibold opacity-80">{c.label}</div>
                    <div className="text-xl font-extrabold mt-0.5 tabular-nums">{c.val}</div>
                  </div>
                ))}
              </div>

              {/* Class-wise breakdown for Manager */}
              {isManager && Object.keys(summary.byClass).length > 1 && (
                <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-wrap gap-2 items-center">
                  <span className="text-xs font-bold text-slate-600 mr-1">
                    {isEn ? 'Class-wise:' : 'कक्षा-वार:'}
                  </span>
                  {(Object.entries(summary.byClass) as Array<[string, { total: number; attended: number; absent: number }]>)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([cls, stat]) => (
                      <button
                        key={cls}
                        type="button"
                        onClick={() => setClassFilter(classFilter === cls ? 'All' : cls)}
                        className={`px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer ${
                          classFilter === cls
                            ? 'bg-indigo-700 text-white border-indigo-700'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-400'
                        }`}
                      >
                        {cls}: <span className="font-bold">{stat.attended}/{stat.total}</span>
                      </button>
                    ))}
                </div>
              )}

              {/* Search & Filter Toolbar */}
              <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={isEn ? 'Search student name, ID or mobile...' : 'छात्र नाम, ID या मोबाइल खोजें...'}
                  className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold focus:border-indigo-600 outline-none"
                />
                {isManager && (
                  <select
                    value={classFilter}
                    onChange={(e) => setClassFilter(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-slate-50"
                  >
                    <option value="All">{isEn ? 'All Classes' : 'सभी कक्षाएँ'}</option>
                    {classOptions.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                )}
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as any)}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-slate-50"
                >
                  <option value="all">{isEn ? 'All Status' : 'सभी स्थिति'}</option>
                  <option value="going">{isEn ? 'RSVP: Going' : 'RSVP: आने वाले'}</option>
                  <option value="attended">{isEn ? 'Attended' : 'उपस्थित'}</option>
                  <option value="absent">{isEn ? 'Absent' : 'अनुपस्थित'}</option>
                  <option value="pending">{isEn ? 'Not Marked' : 'बाकी'}</option>
                </select>
              </div>

              {/* Student PTM Register Cards */}
              <div className="space-y-2.5">
                {filteredStudents.length === 0 ? (
                  <div className="bg-white rounded-2xl p-8 text-center text-xs font-semibold text-slate-500 border border-slate-200">
                    {isEn ? 'No students match this filter.' : 'इस फ़िल्टर में कोई छात्र नहीं मिला।'}
                  </div>
                ) : (
                  filteredStudents.map((s) => {
                    const sid = getStudentIdStr(s);
                    const sName = getStudentNameStr(s);
                    const sCls = getClassName(s);
                    const mob = getStudentMobileStr(s);
                    const dues = getStudentDuesNum(s);
                    const rec = recordMap.get(sid.toLowerCase());
                    const draft = getDraft(s);
                    const key = `${activeSession.id}__${sid}`;
                    const isSaving = savingKey === key;

                    return (
                      <div
                        key={sid}
                        className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 space-y-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-extrabold text-slate-900 text-sm">{sName}</span>
                              <span className="text-[11px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                                {sCls} · {sid}
                              </span>
                              {activeSession.showDues && dues > 0 && (
                                <span className="text-[11px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-md">
                                  {isEn ? `Due: ₹${dues}` : `बकाया: ₹${dues}`}
                                </span>
                              )}
                              {rec?.rsvpStatus === 'going' && (
                                <span className="text-[11px] font-bold text-indigo-800 bg-indigo-100 px-2 py-0.5 rounded-md">
                                  {isEn ? 'RSVP: Coming' : 'RSVP: आएँगे'}
                                  {rec.preferredSlot ? ` (${rec.preferredSlot})` : ''}
                                </span>
                              )}
                              {rec?.rsvpStatus === 'unavailable' && (
                                <span className="text-[11px] font-bold text-slate-700 bg-slate-200 px-2 py-0.5 rounded-md">
                                  {isEn ? 'RSVP: Busy' : 'RSVP: व्यस्त'}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {s.Father_Name ? `${isEn ? 'Father' : 'पिता'}: ${s.Father_Name} · ` : ''}
                              {mob || '-'}
                            </div>
                          </div>

                          {/* Attendance Quick Buttons */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => saveStudentRecord(s, { attendanceStatus: 'attended' })}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border transition-colors ${
                                draft.attendanceStatus === 'attended'
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-white text-emerald-800 border-emerald-300 hover:bg-emerald-50'
                              }`}
                            >
                              <i className="fa-solid fa-check mr-1"></i>
                              {isEn ? 'Attended' : 'आए'}
                            </button>
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => saveStudentRecord(s, { attendanceStatus: 'absent' })}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border transition-colors ${
                                draft.attendanceStatus === 'absent'
                                  ? 'bg-rose-600 text-white border-rose-600'
                                  : 'bg-white text-rose-800 border-rose-300 hover:bg-rose-50'
                              }`}
                            >
                              <i className="fa-solid fa-xmark mr-1"></i>
                              {isEn ? 'Absent' : 'नहीं आए'}
                            </button>
                            {draft.attendanceStatus === 'absent' && mob && (
                              <a
                                href={buildPtmAbsentFollowUpUrl(
                                  schoolCfg.schoolDisplayName,
                                  activeSession,
                                  sName,
                                  sCls,
                                  mob
                                )}
                                target="_blank"
                                rel="noreferrer"
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-1 hover:bg-emerald-100"
                              >
                                <i className="fa-brands fa-whatsapp"></i>
                                <span>{isEn ? 'Remind' : 'रिमाइंडर'}</span>
                              </a>
                            )}
                          </div>
                        </div>

                        {/* Attendee + Note + Follow-up */}
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2 pt-2 border-t border-slate-100">
                          <select
                            value={draft.attendee}
                            onChange={(e) => updateDraft(s, { attendee: e.target.value as PtmAttendeeType })}
                            className="md:col-span-2 px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold bg-slate-50"
                          >
                            <option value="">{isEn ? 'Who met?' : 'कौन मिले?'}</option>
                            <option value="Father">{isEn ? 'Father' : 'पिता'}</option>
                            <option value="Mother">{isEn ? 'Mother' : 'माता'}</option>
                            <option value="Guardian">{isEn ? 'Guardian' : 'अभिभावक'}</option>
                            <option value="Other">{isEn ? 'Other' : 'अन्य'}</option>
                          </select>
                          <input
                            type="text"
                            value={draft.note}
                            onChange={(e) => updateDraft(s, { note: e.target.value })}
                            placeholder={isEn ? '1-line meeting feedback / action point...' : '1-लाइन मीटिंग निष्कर्ष / सुझाव लिखें...'}
                            className="md:col-span-6 px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium outline-none focus:border-indigo-600"
                          />
                          <input
                            type="date"
                            value={draft.followUpDate}
                            onChange={(e) => updateDraft(s, { followUpDate: e.target.value })}
                            title={isEn ? 'Next follow-up date' : 'अगली मुलाक़ात की तारीख़'}
                            className="md:col-span-2 px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold bg-slate-50"
                          />
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => saveStudentRecord(s)}
                            className="md:col-span-2 px-3 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            {isSaving ? (
                              <i className="fa-solid fa-spinner fa-spin"></i>
                            ) : isEn ? (
                              'Save Note'
                            ) : (
                              'सेव करें'
                            )}
                          </button>
                        </div>

                        {/* Quick Remarks */}
                        <div className="flex flex-wrap gap-1.5">
                          {PTM_QUICK_REMARKS.slice(0, 4).map((q) => {
                            const txt = isEn ? q.en : q.hi;
                            return (
                              <button
                                key={q.en}
                                type="button"
                                onClick={() => updateDraft(s, { note: txt })}
                                className="text-[10px] font-semibold px-2 py-1 rounded-md bg-slate-100 hover:bg-indigo-50 hover:text-indigo-800 text-slate-600 cursor-pointer transition-colors"
                              >
                                + {txt}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Create / Edit PTM Modal (Manager) */}
      {isManager && formOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3">
          <form
            onSubmit={handleSaveSession}
            className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 overflow-hidden"
          >
            <div className="bg-[#0c2340] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="text-base font-extrabold text-amber-300">
                {editingId
                  ? isEn ? 'Edit PTM Schedule' : 'PTM शेड्यूल बदलें'
                  : isEn ? 'Create PTM Schedule' : 'नया PTM शेड्यूल बनाएँ'}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            <div className="p-5 space-y-3 text-slate-800 max-h-[80vh] overflow-y-auto">
              <div>
                <label className="block text-xs font-bold mb-1">{isEn ? 'PTM Title' : 'PTM का नाम'}</label>
                <input
                  type="text"
                  required
                  value={fTitle}
                  onChange={(e) => setFTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-bold mb-1">{isEn ? 'Date' : 'तारीख़'}</label>
                  <input
                    type="date"
                    required
                    value={fDate}
                    onChange={(e) => setFDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">{isEn ? 'Start Time' : 'शुरू समय'}</label>
                  <input
                    type="time"
                    value={fStart}
                    onChange={(e) => setFStart(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">{isEn ? 'End Time' : 'समाप्ति समय'}</label>
                  <input
                    type="time"
                    value={fEnd}
                    onChange={(e) => setFEnd(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold mb-1">{isEn ? 'Class Scope' : 'कक्षा चुनें'}</label>
                  <select
                    value={fClass}
                    onChange={(e) => setFClass(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-slate-50"
                  >
                    <option value="All">{isEn ? 'All Classes' : 'सभी कक्षाएँ'}</option>
                    {classOptions.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">{isEn ? 'Time Slot Duration' : 'टाइम स्लॉट (वैकल्पिक)'}</label>
                  <select
                    value={fSlotMinutes}
                    onChange={(e) => setFSlotMinutes(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-slate-50"
                  >
                    <option value={0}>{isEn ? 'No slots (Open)' : 'कोई स्लॉट नहीं (ओपन)'}</option>
                    <option value={15}>15 {isEn ? 'min slots' : 'मिनट स्लॉट'}</option>
                    <option value={20}>20 {isEn ? 'min slots' : 'मिनट स्लॉट'}</option>
                    <option value={30}>30 {isEn ? 'min slots' : 'मिनट स्लॉट'}</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold mb-1">{isEn ? 'Venue / Room' : 'स्थान / कमरा नंबर'}</label>
                  <input
                    type="text"
                    value={fVenue}
                    onChange={(e) => setFVenue(e.target.value)}
                    placeholder={isEn ? 'e.g. Respective Classrooms' : 'जैसे: अपनी-अपनी कक्षा'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">{isEn ? 'Status' : 'स्थिति'}</label>
                  <select
                    value={fStatus}
                    onChange={(e) => setFStatus(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-slate-50"
                  >
                    <option value="upcoming">{isEn ? 'Upcoming' : 'आगामी'}</option>
                    <option value="completed">{isEn ? 'Completed' : 'पूर्ण'}</option>
                    <option value="cancelled">{isEn ? 'Cancelled' : 'रद्द'}</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">{isEn ? 'Special Instructions' : 'विशेष निर्देश (वैकल्पिक)'}</label>
                <textarea
                  rows={2}
                  value={fNotes}
                  onChange={(e) => setFNotes(e.target.value)}
                  placeholder={isEn ? 'e.g. Please bring student diary & report card.' : 'जैसे: कृपया बच्चे की डायरी व रिपोर्ट कार्ड साथ लाएँ।'}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fShowDues}
                  onChange={(e) => setFShowDues(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>
                  {isEn
                    ? 'Show pending fee badge to teachers during PTM'
                    : 'PTM के दौरान शिक्षकों को बकाया फीस बैज दिखाएँ'}
                </span>
              </label>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200 cursor-pointer"
              >
                {isEn ? 'Cancel' : 'रद्द करें'}
              </button>
              <button
                type="submit"
                disabled={savingSession}
                className="px-5 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
              >
                {savingSession
                  ? isEn ? 'Saving...' : 'सेव हो रहा है...'
                  : isEn ? 'Save PTM Schedule' : 'शेड्यूल सेव करें'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
