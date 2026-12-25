import React, { useEffect, useMemo, useState } from 'react';
import { AcademicsConfigSnapshot, SchoolUser, Student } from '../types';
import {
  WEEKDAYS,
  WEEKDAY_LABELS_HI,
  formatTime12Hr,
  getPeriodSetForClass,
  getTodayDateString,
  getTodayWeekdayKey,
  resolveStudentClassAndSection,
} from '../utils/academicsHelper';
import { parseSlotTimeToMinutes } from '../utils/periodBellHelper';

interface ParentTimetableViewProps {
  config: AcademicsConfigSnapshot;
  student: Student;
  users: SchoolUser[];
  getClassName: (cls: string) => string;
  currentLang: 'en' | 'hi';
}

export const ParentTimetableView: React.FC<ParentTimetableViewProps> = ({
  config,
  student,
  users,
  getClassName,
  currentLang,
}) => {
  const { classKey, sectionName } = resolveStudentClassAndSection(student, config.studentOverrides);
  const todayDay = getTodayWeekdayKey();
  const todayDate = getTodayDateString();
  const periodSet = useMemo(() => getPeriodSetForClass(config, classKey), [config, classKey]);
  const [nowMinutes, setNowMinutes] = useState(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });

  useEffect(() => {
    const id = window.setInterval(() => {
      const d = new Date();
      setNowMinutes(d.getHours() * 60 + d.getMinutes());
    }, 30000);
    return () => window.clearInterval(id);
  }, []);

  const runningSlot = useMemo(() => {
    return (
      periodSet.slots.find((slot) => {
        const s = parseSlotTimeToMinutes(slot.startTime);
        const e = parseSlotTimeToMinutes(slot.endTime);
        return s !== -1 && e !== -1 && nowMinutes >= s && nowMinutes < e;
      }) || null
    );
  }, [periodSet.slots, nowMinutes]);

  const sectionCfg = useMemo(() => {
    return config.sections.find(
      (s) =>
        s.classKey.toLowerCase() === classKey.toLowerCase() &&
        s.sectionName.toLowerCase() === sectionName.toLowerCase()
    );
  }, [config.sections, classKey, sectionName]);

  const classTimetable = useMemo(() => {
    return config.timetable.filter(
      (e) =>
        e.sessionId === config.activeSessionId &&
        (e.classKey.toLowerCase() === classKey.toLowerCase() ||
          getClassName(e.classKey).toLowerCase() === getClassName(classKey).toLowerCase()) &&
        e.sectionName.toLowerCase() === sectionName.toLowerCase()
    );
  }, [config.timetable, config.activeSessionId, classKey, sectionName, getClassName]);

  const todaySubs = useMemo(() => {
    return config.substitutions.filter(
      (s) =>
        s.sessionId === config.activeSessionId &&
        s.date === todayDate &&
        (s.classKey.toLowerCase() === classKey.toLowerCase() ||
          getClassName(s.classKey).toLowerCase() === getClassName(classKey).toLowerCase()) &&
        s.sectionName.toLowerCase() === sectionName.toLowerCase()
    );
  }, [config.substitutions, config.activeSessionId, todayDate, classKey, sectionName, getClassName]);

  const subjectTeachersList = useMemo(() => {
    if (!sectionCfg) return [];
    const subjIds = sectionCfg.subjectIds || [];
    return subjIds
      .map((sid) => {
        const subj = config.subjects.find((s) => s.id === sid);
        const tid = sectionCfg.subjectTeachers?.[sid] || '';
        const teacher = users.find((u) => u.User_ID === tid);
        return subj ? { subject: subj.name, teacherName: teacher?.Name || '—' } : null;
      })
      .filter(Boolean) as Array<{ subject: string; teacherName: string }>;
  }, [sectionCfg, config.subjects, users]);

  const weekdayLabel = (d: typeof WEEKDAYS[number]) => {
    if (currentLang !== 'en') return WEEKDAY_LABELS_HI[d];
    const map: Record<string, string> = {
      Mon: 'Monday',
      Tue: 'Tuesday',
      Wed: 'Wednesday',
      Thu: 'Thursday',
      Fri: 'Friday',
      Sat: 'Saturday',
      Sun: 'Sunday',
    };
    return map[d] || d;
  };

  return (
    <div className="space-y-4 animate-fadeIn">
      {/* Header */}
      <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-base sm:text-lg font-black text-slate-900">
            {currentLang === 'en'
              ? `Class Timetable: ${getClassName(classKey)} - Section ${sectionName}`
              : `कक्षा टाइमटेबल: ${getClassName(classKey)} - सेक्शन ${sectionName}`}
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            {currentLang === 'en' ? 'Session:' : 'सत्र:'} <strong>{config.activeSessionId}</strong>
            {sectionCfg?.classTeacherName ? (
              <>
                {' '}
                · {currentLang === 'en' ? 'Class Teacher:' : 'क्लास टीचर:'}{' '}
                <strong>{sectionCfg.classTeacherName}</strong>
              </>
            ) : null}
            {sectionCfg?.roomNumber ? <> · {sectionCfg.roomNumber}</> : null}
          </p>
        </div>
        <span className="px-3 py-1 rounded-full bg-[#0c2340] text-amber-300 text-xs font-black w-fit">
          {currentLang === 'en' ? `Today: ${weekdayLabel(todayDay)}` : `आज: ${WEEKDAY_LABELS_HI[todayDay]}`}
        </span>
      </div>

      {/* Live Current Period Strip */}
      {runningSlot && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
          <div className="font-black flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 animate-pulse" />
            <span>
              {currentLang === 'en' ? `Live Now: ${runningSlot.label}` : `अभी चल रहा है: ${runningSlot.label}`}
            </span>
            {!runningSlot.isBreak && (() => {
              const sub = todaySubs.find((s) => s.periodId === runningSlot.id);
              const ent = classTimetable.find((e) => e.day === todayDay && e.periodId === runningSlot.id);
              const subj = sub?.subjectName || ent?.subjectName;
              return subj ? <span className="font-bold text-emerald-800">· {subj}</span> : null;
            })()}
          </div>
          <span className="text-[11px] font-bold text-emerald-800 tabular-nums">
            {formatTime12Hr(runningSlot.startTime)} – {formatTime12Hr(runningSlot.endTime)}
          </span>
        </div>
      )}

      {/* Today's Classes Cards */}
      <div className="space-y-2">
        <div className="text-xs font-black text-slate-800">
          {currentLang === 'en'
            ? `Today's Periods (${weekdayLabel(todayDay)}):`
            : `आज के पीरियड (${WEEKDAY_LABELS_HI[todayDay]}):`}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {periodSet.slots.map((slot) => {
            const isNow = runningSlot?.id === slot.id;
            if (slot.isBreak) {
              return (
                <div
                  key={slot.id}
                  className={`p-3 rounded-xl border text-xs ${
                    isNow
                      ? 'bg-amber-100 border-amber-500 text-amber-950 ring-2 ring-amber-300'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <div className="font-black flex items-center justify-between gap-1">
                    <span>{slot.label}</span>
                    {isNow && <span className="text-[10px] font-black text-amber-800">{currentLang === 'en' ? 'NOW' : 'अभी'}</span>}
                  </div>
                  <div className="text-[11px]">
                    {formatTime12Hr(slot.startTime)} – {formatTime12Hr(slot.endTime)}
                  </div>
                </div>
              );
            }
            const entry = classTimetable.find((e) => e.day === todayDay && e.periodId === slot.id);
            const sub = todaySubs.find((s) => s.periodId === slot.id);
            return (
              <div
                key={slot.id}
                className={`p-3 rounded-xl border text-xs ${
                  isNow
                    ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-200'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between font-bold text-slate-500 text-[11px]">
                  <span className={isNow ? 'text-emerald-800 font-black' : ''}>
                    {slot.label} {isNow ? (currentLang === 'en' ? '• NOW' : '• अभी') : ''}
                  </span>
                  <span>{formatTime12Hr(slot.startTime)}</span>
                </div>
                {sub ? (
                  <div className="mt-1">
                    <div className="font-black text-amber-900">{sub.subjectName}</div>
                    <div className="text-[11px] text-indigo-700">
                      {currentLang === 'en' ? 'Substitute:' : 'बदली:'} {sub.substituteTeacherName}
                    </div>
                  </div>
                ) : entry ? (
                  <div className="mt-1">
                    <div className="font-black text-slate-900">{entry.subjectName}</div>
                    <div className="text-[11px] text-indigo-700">{entry.teacherName}</div>
                  </div>
                ) : (
                  <div className="mt-1 text-slate-400">
                    {currentLang === 'en' ? 'Not assigned yet' : 'अभी सेट नहीं है'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Full Week Timetable Matrix */}
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[700px] border-collapse text-xs">
          <thead>
            <tr className="bg-[#0c2340] text-white">
              <th className="p-2.5 text-left border-r border-white/15">
                {currentLang === 'en' ? 'Period / Time' : 'पीरियड / समय'}
              </th>
              {WEEKDAYS.map((day) => (
                <th key={day} className="p-2.5 text-center border-r border-white/15 last:border-r-0">
                  {weekdayLabel(day)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {periodSet.slots.map((slot) =>
              slot.isBreak ? (
                <tr key={slot.id} className="bg-amber-50 border-y border-amber-200">
                  <td className="p-2 font-bold text-amber-900">{slot.label}</td>
                  <td colSpan={6} className="p-2 text-center font-bold text-amber-900">
                    {currentLang === 'en' ? 'Lunch / Recess' : 'लंच / अवकाश'} ({formatTime12Hr(slot.startTime)} – {formatTime12Hr(slot.endTime)})
                  </td>
                </tr>
              ) : (
                <tr key={slot.id} className="border-b border-slate-200">
                  <td className="p-2 bg-slate-50 border-r border-slate-200 font-bold">
                    <div>{slot.label}</div>
                    <div className="text-[10px] text-slate-500">
                      {formatTime12Hr(slot.startTime)} – {formatTime12Hr(slot.endTime)}
                    </div>
                  </td>
                  {WEEKDAYS.map((day) => {
                    const entry = classTimetable.find((e) => e.day === day && e.periodId === slot.id);
                    return (
                      <td key={day} className="p-2 border-r border-slate-200 last:border-r-0 text-center">
                        {entry ? (
                          <div className="p-1.5 rounded-lg bg-indigo-50/70 border border-indigo-200">
                            <div className="font-bold text-slate-900">{entry.subjectName}</div>
                            <div className="text-[10px] text-indigo-800">{entry.teacherName}</div>
                          </div>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              )
            )}
          </tbody>
        </table>
      </div>

      {/* Subject Teachers Card */}
      {subjectTeachersList.length > 0 && (
        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <div className="text-xs font-black text-slate-900">
            {currentLang === 'en' ? 'Subject & Teacher Directory:' : 'विषय एवं अध्यापक सूची:'}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {subjectTeachersList.map((item, idx) => (
              <div key={idx} className="p-2.5 rounded-lg bg-white border border-slate-200 flex items-center justify-between text-xs">
                <span className="font-bold text-slate-800">{item.subject}</span>
                <span className="text-indigo-800 font-semibold">{item.teacherName}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default ParentTimetableView;
