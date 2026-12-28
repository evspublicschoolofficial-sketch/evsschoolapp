import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Student } from '../types';
import {
  formatPtmDateDisplay,
  formatTime12h,
  generatePtmTimeSlots,
  type PtmRecord,
  type PtmRsvpStatus,
  type PtmSession,
} from '../types/ptm';

interface ParentPtmViewProps {
  student: Student;
  getClassName: (s: Student) => string;
  currentLang: 'en' | 'hi';
  onOpenReviews?: () => void;
}

export const ParentPtmView: React.FC<ParentPtmViewProps> = ({
  student,
  getClassName,
  currentLang,
  onOpenReviews,
}) => {
  const isEn = currentLang === 'en';
  const studentId = String(student.Student_ID || student.Admission_No || '').trim();
  const studentName = String(student.Student_Name || 'Student').trim();
  const className = getClassName(student);

  const [loading, setLoading] = useState(true);
  const [sessions, setSessions] = useState<PtmSession[]>([]);
  const [records, setRecords] = useState<PtmRecord[]>([]);
  const [slotChoice, setSlotChoice] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string>('');
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 3500);
  };

  const fetchPtm = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/ptm/overview?_t=${Date.now()}`, {
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        cache: 'no-store',
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setSessions(Array.isArray(data.sessions) ? data.sessions : []);
        setRecords(Array.isArray(data.records) ? data.records : []);
      }
    } catch {
      showToast('err', isEn ? 'Could not load PTM updates.' : 'PTM जानकारी लोड नहीं हो सकी।');
    } finally {
      setLoading(false);
    }
  }, [isEn]);

  useEffect(() => {
    fetchPtm();
  }, [fetchPtm]);

  const relevantSessions = useMemo(() => {
    const myCls = className.trim().toLowerCase();
    return sessions.filter((s) => {
      const tc = (s.targetClass || 'All').trim().toLowerCase();
      return tc === 'all' || tc === myCls;
    });
  }, [sessions, className]);

  const recordBySession = useMemo(() => {
    const m = new Map<string, PtmRecord>();
    for (const r of records) {
      if (String(r.studentId || '').trim().toLowerCase() === studentId.toLowerCase()) {
        m.set(r.sessionId, r);
      }
    }
    return m;
  }, [records, studentId]);

  const handleRsvp = async (session: PtmSession, rsvpStatus: PtmRsvpStatus) => {
    setSavingId(session.id);
    try {
      const preferredSlot = slotChoice[session.id] ?? recordBySession.get(session.id)?.preferredSlot ?? '';
      const res = await fetch('/api/ptm/rsvp', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          sessionId: session.id,
          studentId,
          studentName,
          className,
          rsvpStatus,
          preferredSlot: rsvpStatus === 'going' ? preferredSlot : '',
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        showToast('err', data?.error || (isEn ? 'Could not save RSVP.' : 'RSVP सेव नहीं हो सका।'));
        return;
      }
      setRecords((prev) => {
        const idx = prev.findIndex(
          (r) => r.sessionId === session.id && r.studentId.toLowerCase() === studentId.toLowerCase()
        );
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = data.record;
          return next;
        }
        return [...prev, data.record];
      });
      showToast(
        'ok',
        rsvpStatus === 'going'
          ? isEn ? 'Confirmed! We look forward to meeting you.' : 'पुष्टि हो गई! विद्यालय में आपका स्वागत है।'
          : isEn ? 'Updated as unavailable.' : 'आपकी स्थिति अपडेट हो गई।'
      );
    } finally {
      setSavingId('');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <i className="fa-solid fa-handshake text-indigo-700"></i>
            <span>{isEn ? 'PTM & Teacher Meetings' : 'PTM (अभिभावक-शिक्षक बैठक)'}</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {studentName} · {className}
          </p>
        </div>
        <button
          type="button"
          onClick={fetchPtm}
          className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
        >
          <i className={`fa-solid fa-rotate-right mr-1 ${loading ? 'fa-spin' : ''}`}></i>
          {isEn ? 'Refresh' : 'ताज़ा करें'}
        </button>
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

      {loading && relevantSessions.length === 0 ? (
        <div className="p-8 text-center text-xs font-semibold text-slate-500">
          <i className="fa-solid fa-circle-notch fa-spin mr-2 text-indigo-600"></i>
          {isEn ? 'Loading PTM schedule...' : 'PTM जानकारी लोड हो रही है...'}
        </div>
      ) : relevantSessions.length === 0 ? (
        <div className="p-8 rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-center space-y-2">
          <i className="fa-regular fa-calendar text-2xl text-slate-400"></i>
          <p className="text-sm font-bold text-slate-700">
            {isEn ? 'No PTM scheduled currently' : 'अभी कोई PTM निर्धारित नहीं है'}
          </p>
          <p className="text-xs text-slate-500">
            {isEn
              ? 'When the school schedules a meeting, it will appear right here.'
              : 'जब विद्यालय अगली बैठक तय करेगा, उसकी तारीख़ और समय यहाँ दिखाई देगा।'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {relevantSessions.map((s) => {
            const rec = recordBySession.get(s.id);
            const slots = generatePtmTimeSlots(s.startTime, s.endTime, s.slotMinutes);
            const selectedSlot = slotChoice[s.id] ?? rec?.preferredSlot ?? slots[0] ?? '';
            const isUpcoming = s.status === 'upcoming';
            const isBusy = savingId === s.id;

            return (
              <div
                key={s.id}
                className={`rounded-2xl border p-4 space-y-3 ${
                  isUpcoming
                    ? 'bg-indigo-50/50 border-indigo-200'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm sm:text-base font-extrabold text-slate-900">{s.title}</h4>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600 mt-1 font-medium">
                      <span>
                        <i className="fa-regular fa-calendar mr-1 text-indigo-600"></i>
                        {formatPtmDateDisplay(s.date, currentLang)}
                      </span>
                      <span>
                        <i className="fa-regular fa-clock mr-1 text-indigo-600"></i>
                        {formatTime12h(s.startTime)} – {formatTime12h(s.endTime)}
                      </span>
                      {s.venue && (
                        <span>
                          <i className="fa-solid fa-location-dot mr-1 text-indigo-600"></i>
                          {s.venue}
                        </span>
                      )}
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-1 rounded-md ${
                      rec?.attendanceStatus === 'attended'
                        ? 'bg-emerald-100 text-emerald-800'
                        : rec?.attendanceStatus === 'absent'
                        ? 'bg-rose-100 text-rose-800'
                        : isUpcoming
                        ? 'bg-indigo-100 text-indigo-800'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {rec?.attendanceStatus === 'attended'
                      ? isEn ? 'Attended' : 'उपस्थिति दर्ज'
                      : rec?.attendanceStatus === 'absent'
                      ? isEn ? 'Missed' : 'अनुपस्थित'
                      : isUpcoming
                      ? isEn ? 'Upcoming' : 'आगामी'
                      : isEn ? 'Completed' : 'पूर्ण'}
                  </span>
                </div>

                {s.notes && (
                  <p className="text-xs text-slate-700 bg-white/80 px-3 py-2 rounded-xl border border-slate-200">
                    {s.notes}
                  </p>
                )}

                {/* RSVP controls for Upcoming PTMs */}
                {isUpcoming && (
                  <div className="pt-2 border-t border-indigo-200/70 space-y-2.5">
                    {slots.length > 0 && (
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          {isEn ? 'Preferred Time Slot (Optional)' : 'अपनी सुविधा का समय चुनें (वैकल्पिक)'}
                        </label>
                        <select
                          value={selectedSlot}
                          onChange={(e) => setSlotChoice((p) => ({ ...p, [s.id]: e.target.value }))}
                          className="w-full sm:w-auto px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                        >
                          {slots.map((slot) => (
                            <option key={slot} value={slot}>{slot}</option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleRsvp(s, 'going')}
                        className={`px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer border transition-colors ${
                          rec?.rsvpStatus === 'going'
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white text-emerald-800 border-emerald-400 hover:bg-emerald-50'
                        }`}
                      >
                        <i className="fa-solid fa-check mr-1.5"></i>
                        {isEn ? 'I Will Attend' : 'मैं आऊँगा / आऊँगी'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleRsvp(s, 'unavailable')}
                        className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer border transition-colors ${
                          rec?.rsvpStatus === 'unavailable'
                            ? 'bg-slate-700 text-white border-slate-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {isEn ? 'Unable to Attend' : 'व्यस्त हूँ, बाद में मिलूँगा'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Teacher feedback summary */}
                {(rec?.note || rec?.followUpDate) && (
                  <div className="bg-white rounded-xl border border-emerald-200 p-3 space-y-1">
                    <div className="text-[11px] font-extrabold text-emerald-800 flex items-center gap-1.5">
                      <i className="fa-solid fa-chalkboard-user"></i>
                      <span>{isEn ? "Teacher's Meeting Summary" : 'शिक्षक का मीटिंग सारांश / सुझाव'}</span>
                    </div>
                    {rec.note && <p className="text-xs text-slate-800 font-medium">{rec.note}</p>}
                    {rec.followUpDate && (
                      <p className="text-[11px] text-amber-800 font-bold">
                        {isEn ? 'Next Follow-up: ' : 'अगली मुलाक़ात: '}
                        {formatPtmDateDisplay(rec.followUpDate, currentLang)}
                      </p>
                    )}
                    {onOpenReviews && rec.attendanceStatus === 'attended' && (
                      <button
                        type="button"
                        onClick={onOpenReviews}
                        className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-700 hover:underline cursor-pointer"
                      >
                        <i className="fa-solid fa-star text-amber-500"></i>
                        <span>{isEn ? 'Share school feedback / review' : 'विद्यालय के बारे में अपना अनुभव (रिव्यू) लिखें'}</span>
                      </button>
                    )}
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
