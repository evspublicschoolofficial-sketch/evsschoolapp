import React, { useEffect, useMemo, useState } from 'react';
import type { AcademicsConfigSnapshot, SchoolUser } from '../types';
import { getTodayWeekdayKey } from '../utils/academicsHelper';

interface TeacherLivePeriodStripProps {
  config: AcademicsConfigSnapshot;
  teacherUser: SchoolUser;
  getClassName: (cls?: string | null) => string;
  currentLang: 'en' | 'hi';
  onOpenTimetable: () => void;
}

const parseTimeToMinutes = (t?: string): number => {
  if (!t) return -1;
  const raw = String(t).trim().toUpperCase();
  const isPM = raw.includes('PM');
  const isAM = raw.includes('AM');
  const clean = raw.replace(/AM|PM/g, '').trim();
  const m = clean.match(/(\d{1,2}):(\d{2})/);
  if (!m) return -1;
  let hr = Number(m[1]);
  const min = Number(m[2]);
  if (Number.isNaN(hr) || Number.isNaN(min)) return -1;
  if (isPM && hr < 12) hr += 12;
  if (isAM && hr === 12) hr = 0;
  return hr * 60 + min;
};

export const TeacherLivePeriodStrip: React.FC<TeacherLivePeriodStripProps> = ({
  config,
  teacherUser,
  getClassName,
  currentLang,
  onOpenTimetable,
}) => {
  const isEn = currentLang === 'en';
  const [nowMinutes, setNowMinutes] = useState<number>(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });

  useEffect(() => {
    const timer = window.setInterval(() => {
      const d = new Date();
      setNowMinutes(d.getHours() * 60 + d.getMinutes());
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);

  const periodInfo = useMemo(() => {
    const todayWeekday = getTodayWeekdayKey();
    const myId = String(teacherUser?.User_ID || teacherUser?.Username || '').trim().toLowerCase();
    const myUsername = String(teacherUser?.Username || '').trim().toLowerCase();
    const myName = String(teacherUser?.Name || '').trim().toLowerCase();

    const allSlots = config.periodSets?.[0]?.slots || [];
    const slotOrder = (periodId: string) => {
      const idx = allSlots.findIndex((s) => s.id === periodId);
      return idx === -1 ? 999 : idx;
    };

    const myTodayEntries = (config.timetable || [])
      .filter((e) => {
        if (e.sessionId !== config.activeSessionId) return false;
        if (e.day !== todayWeekday) return false;
        const eId = String(e.teacherId || '').trim().toLowerCase();
        const eName = String(e.teacherName || '').trim().toLowerCase();
        return Boolean(
          (myId && eId && eId === myId) ||
          (myUsername && eId && eId === myUsername) ||
          (myName && eName && (eName === myName || eName.includes(myName) || myName.includes(eName)))
        );
      })
      .sort((a, b) => slotOrder(a.periodId) - slotOrder(b.periodId));

    const findSlot = (periodId: string) => allSlots.find((s) => s.id === periodId);

    const isSunday = new Date().getDay() === 0;
    if (isSunday) {
      return {
        hasSchedule: myTodayEntries.length > 0,
        currentText: isEn ? 'Sunday (Holiday)' : 'रविवार (अवकाश)',
        currentSub: '',
        nextText: isEn ? 'View Mon–Sat timetable' : 'सोम–शनि का टाइमटेबल देखें',
        nextSub: '',
      };
    }

    if (allSlots.length === 0 && myTodayEntries.length === 0) {
      return null;
    }

    // Check which slot is currently running right now
    const runningSlot = allSlots.find((slot) => {
      const start = parseTimeToMinutes(slot.startTime);
      const end = parseTimeToMinutes(slot.endTime);
      if (start === -1 || end === -1) return false;
      return nowMinutes >= start && nowMinutes < end;
    });

    const formatEntry = (entry: (typeof myTodayEntries)[number]) => {
      const sl = findSlot(entry.periodId);
      const cls = getClassName(entry.classKey);
      const room = entry.roomNumber ? ` · R-${entry.roomNumber}` : '';
      const time = sl?.startTime && sl?.endTime ? `${sl.startTime}–${sl.endTime}` : '';
      const label = sl?.label || entry.periodId;
      return {
        main: `${label} · ${isEn ? 'Class' : 'कक्षा'} ${cls} (${entry.subjectName})${room}`,
        sub: time,
      };
    };

    let currentText = '';
    let currentSub = '';
    let nextText = '';
    let nextSub = '';

    if (runningSlot) {
      if (runningSlot.isBreak) {
        currentText = isEn ? `Break (${runningSlot.label})` : `ब्रेक / लंच (${runningSlot.label})`;
        currentSub =
          runningSlot.startTime && runningSlot.endTime
            ? `${runningSlot.startTime}–${runningSlot.endTime}`
            : '';
      } else {
        const currentEntry = myTodayEntries.find((e) => e.periodId === runningSlot.id);
        if (currentEntry) {
          const f = formatEntry(currentEntry);
          currentText = f.main;
          currentSub = f.sub;
        } else {
          currentText = isEn ? `${runningSlot.label} · Free Period` : `${runningSlot.label} · फ़्री पीरियड`;
          currentSub =
            runningSlot.startTime && runningSlot.endTime
              ? `${runningSlot.startTime}–${runningSlot.endTime}`
              : '';
        }
      }

      const runningIdx = slotOrder(runningSlot.id);
      const nextEntry = myTodayEntries.find((e) => slotOrder(e.periodId) > runningIdx);
      if (nextEntry) {
        const f = formatEntry(nextEntry);
        nextText = f.main;
        nextSub = f.sub;
      } else {
        nextText = isEn ? 'No more classes today' : 'आज के पीरियड समाप्त';
      }
    } else if (myTodayEntries.length > 0) {
      // Outside active slot window (before school / after school / slot times not configured)
      const upcomingEntry = myTodayEntries.find((e) => {
        const sl = findSlot(e.periodId);
        const start = parseTimeToMinutes(sl?.startTime);
        return start !== -1 && start > nowMinutes;
      });
      const anyTimed = myTodayEntries.some((e) => parseTimeToMinutes(findSlot(e.periodId)?.startTime) !== -1);

      if (upcomingEntry) {
        const f = formatEntry(upcomingEntry);
        currentText = isEn ? 'No class right now' : 'अभी कोई पीरियड नहीं';
        nextText = f.main;
        nextSub = f.sub;
      } else if (anyTimed) {
        currentText = isEn ? 'School hours finished' : 'आज के पीरियड पूरे';
        nextText = isEn ? `${myTodayEntries.length} class(es) today` : `आज कुल ${myTodayEntries.length} पीरियड`;
      } else {
        // Fallback when period times aren't entered yet
        const first = formatEntry(myTodayEntries[0]);
        currentText = first.main;
        currentSub = first.sub;
        if (myTodayEntries[1]) {
          const second = formatEntry(myTodayEntries[1]);
          nextText = second.main;
          nextSub = second.sub;
        } else {
          nextText = isEn ? 'View full schedule' : 'पूरा टाइमटेबल देखें';
        }
      }
    } else {
      currentText = isEn ? 'No class scheduled today' : 'आज कोई पीरियड नहीं लगा है';
      nextText = isEn ? 'View weekly timetable' : 'साप्ताहिक टाइमटेबल देखें';
    }

    return { hasSchedule: myTodayEntries.length > 0, currentText, currentSub, nextText, nextSub };
  }, [config, teacherUser, getClassName, isEn, nowMinutes]);

  if (!periodInfo) return null;

  return (
    <button
      type="button"
      onClick={onOpenTimetable}
      className="w-full px-3 py-2 rounded-xl bg-indigo-50/90 hover:bg-indigo-100/80 border border-indigo-200/80 text-left transition-colors cursor-pointer grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-3 items-center shadow-2xs"
      title={isEn ? 'Open full timetable' : 'पूरा टाइमटेबल खोलें'}
    >
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-[11px] font-black text-indigo-900 whitespace-nowrap shrink-0 flex items-center gap-1">
          <i className="fa-solid fa-clock text-indigo-600 text-[10px]" aria-hidden="true"></i>
          <span>{isEn ? 'Now:' : 'अभी:'}</span>
        </span>
        <span className="text-xs font-bold text-slate-900 truncate">{periodInfo.currentText}</span>
        {periodInfo.currentSub && (
          <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap shrink-0 hidden md:inline">
            ({periodInfo.currentSub})
          </span>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 min-w-0 sm:border-l sm:border-indigo-200 sm:pl-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-black text-emerald-800 whitespace-nowrap shrink-0">
            {isEn ? 'Next:' : 'अगला:'}
          </span>
          <span className="text-xs font-bold text-slate-800 truncate">{periodInfo.nextText}</span>
          {periodInfo.nextSub && (
            <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap shrink-0 hidden md:inline">
              ({periodInfo.nextSub})
            </span>
          )}
        </div>
        <i className="fa-solid fa-chevron-right text-[10px] text-indigo-400 shrink-0" aria-hidden="true"></i>
      </div>
    </button>
  );
};

export default TeacherLivePeriodStrip;
