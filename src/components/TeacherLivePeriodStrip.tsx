import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AcademicsConfigSnapshot, SchoolUser } from '../types';
import { getTodayWeekdayKey } from '../utils/academicsHelper';
import { getLocalDateYMD } from '../utils/localTime';
import { findHolidayForDate, loadLocalSchoolHolidays } from '../utils/schoolHolidaysHelper';
import {
  downloadTimetableIcs,
  entryMatchesTeacher,
  findPeriodSlot,
  hasBellAlreadyFired,
  loadPeriodBellSettings,
  markBellFired,
  parseSlotTimeToMinutes,
  PeriodBellSettings,
  playPeriodBellSound,
  requestBellNotificationPermission,
  savePeriodBellSettings,
  triggerPeriodBrowserNotification,
  unlockBellAudio,
  vibrateDevice,
} from '../utils/periodBellHelper';

interface TeacherLivePeriodStripProps {
  config: AcademicsConfigSnapshot;
  teacherUser: SchoolUser;
  getClassName: (cls?: string | null) => string;
  currentLang: 'en' | 'hi';
  onOpenTimetable: () => void;
}

interface ActiveBellBanner {
  kind: 'start' | 'warning' | 'break';
  title: string;
  subtitle: string;
}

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
  const [settings, setSettings] = useState<PeriodBellSettings>(() => loadPeriodBellSettings());
  const [isBellPanelOpen, setIsBellPanelOpen] = useState(false);
  const [activeBanner, setActiveBanner] = useState<ActiveBellBanner | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const bannerTimerRef = useRef<number | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const showTempStatus = (msg: string) => {
    setStatusMsg(msg);
    if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => setStatusMsg(null), 4000);
  };

  const showBanner = (banner: ActiveBellBanner) => {
    setActiveBanner(banner);
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = window.setTimeout(() => setActiveBanner(null), 45000);
  };

  const updateSettings = (patch: Partial<PeriodBellSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      savePeriodBellSettings(next);
      return next;
    });
  };

  // Poll every 15 seconds so period bells chime right on time
  useEffect(() => {
    const timer = window.setInterval(() => {
      const d = new Date();
      setNowMinutes(d.getHours() * 60 + d.getMinutes());
    }, 15000);
    return () => {
      window.clearInterval(timer);
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
      if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    };
  }, []);

  const todayContext = useMemo(() => {
    const todayYmd = getLocalDateYMD();
    const isSunday = new Date().getDay() === 0;
    const holiday = findHolidayForDate(todayYmd, loadLocalSchoolHolidays());
    return { todayYmd, isSunday, holiday, isOffDay: isSunday || Boolean(holiday) };
  }, [nowMinutes]);

  const scheduleData = useMemo(() => {
    const todayWeekday = getTodayWeekdayKey();
    const allSlots = config.periodSets?.[0]?.slots || [];
    const slotOrder = (periodId: string) => {
      const idx = allSlots.findIndex((s) => s.id === periodId);
      return idx === -1 ? 999 : idx;
    };

    const myTodayEntries = (config.timetable || [])
      .filter((e) => {
        if (e.sessionId !== config.activeSessionId) return false;
        if (e.day !== todayWeekday) return false;
        return entryMatchesTeacher(e, teacherUser);
      })
      .sort((a, b) => slotOrder(a.periodId) - slotOrder(b.periodId));

    return { allSlots, myTodayEntries, slotOrder };
  }, [config, teacherUser]);

  // Automatic Live Period Bell Trigger (strictly muted on Sundays & school calendar holidays)
  useEffect(() => {
    if (!settings.enabled || todayContext.isOffDay) return;

    const { allSlots, myTodayEntries } = scheduleData;
    const { todayYmd } = todayContext;

    const fireBell = (
      dedupKey: string,
      kind: 'start' | 'warning' | 'break',
      title: string,
      subtitle: string
    ) => {
      if (hasBellAlreadyFired(dedupKey)) return;
      markBellFired(dedupKey);
      playPeriodBellSound(kind, settings.tone);
      if (settings.vibrate) vibrateDevice(kind);
      if (settings.browserNotifications) {
        triggerPeriodBrowserNotification(title, subtitle);
      }
      showBanner({ kind, title, subtitle });
    };

    if (settings.scope === 'mine') {
      for (const entry of myTodayEntries) {
        const slot = findPeriodSlot(config, entry.periodId, entry.classKey);
        if (!slot) continue;
        const startMin = parseSlotTimeToMinutes(slot.startTime);
        if (startMin === -1) continue;
        const cls = getClassName(entry.classKey);
        const room = entry.roomNumber ? ` · R-${entry.roomNumber}` : '';
        const detail = `${isEn ? 'Class' : 'कक्षा'} ${cls} (${entry.subjectName})${room}`;
        const timeRange = slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : slot.startTime;

        if (nowMinutes === startMin) {
          fireBell(
            `${todayYmd}_start_${slot.id}_${entry.classKey}`,
            'start',
            isEn ? `Now: ${slot.label}` : `अब शुरू: ${slot.label}`,
            `${detail}${timeRange ? ` · ${timeRange}` : ''}`
          );
          return;
        }
        if (settings.preAlert2Min && nowMinutes === startMin - 2) {
          fireBell(
            `${todayYmd}_warn_${slot.id}_${entry.classKey}`,
            'warning',
            isEn ? `In 2 min: ${slot.label}` : `2 मिनट में शुरू: ${slot.label}`,
            `${detail}${timeRange ? ` · ${timeRange}` : ''}`
          );
          return;
        }
      }
    } else {
      for (const slot of allSlots) {
        const startMin = parseSlotTimeToMinutes(slot.startTime);
        if (startMin === -1) continue;
        const myEntry = myTodayEntries.find((e) => e.periodId === slot.id);
        const clsDetail = myEntry
          ? `${isEn ? 'Class' : 'कक्षा'} ${getClassName(myEntry.classKey)} (${myEntry.subjectName})${myEntry.roomNumber ? ` · R-${myEntry.roomNumber}` : ''}`
          : slot.isBreak
          ? isEn
            ? 'Break / Lunch Time'
            : 'ब्रेक / लंच समय'
          : isEn
          ? 'Free Period'
          : 'फ़्री पीरियड';
        const timeRange = slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : slot.startTime;

        if (nowMinutes === startMin) {
          fireBell(
            `${todayYmd}_all_start_${slot.id}`,
            slot.isBreak ? 'break' : 'start',
            slot.isBreak
              ? isEn
                ? `Break: ${slot.label}`
                : `ब्रेक / लंच: ${slot.label}`
              : isEn
              ? `Now: ${slot.label}`
              : `अब शुरू: ${slot.label}`,
            `${clsDetail}${timeRange ? ` · ${timeRange}` : ''}`
          );
          return;
        }
        if (settings.preAlert2Min && !slot.isBreak && nowMinutes === startMin - 2) {
          fireBell(
            `${todayYmd}_all_warn_${slot.id}`,
            'warning',
            isEn ? `In 2 min: ${slot.label}` : `2 मिनट में शुरू: ${slot.label}`,
            `${clsDetail}${timeRange ? ` · ${timeRange}` : ''}`
          );
          return;
        }
      }
    }
  }, [nowMinutes, settings, scheduleData, todayContext, config, getClassName, isEn]);

  const periodInfo = useMemo(() => {
    const { allSlots, myTodayEntries, slotOrder } = scheduleData;

    if (todayContext.isSunday) {
      return {
        hasSchedule: myTodayEntries.length > 0,
        currentText: isEn ? 'Sunday (Holiday)' : 'रविवार (अवकाश)',
        currentSub: '',
        nextText: isEn ? 'View Mon–Sat timetable' : 'सोम–शनि का टाइमटेबल देखें',
        nextSub: '',
      };
    }

    if (todayContext.holiday) {
      return {
        hasSchedule: myTodayEntries.length > 0,
        currentText: isEn
          ? `Holiday: ${todayContext.holiday.title}`
          : `अवकाश: ${todayContext.holiday.title}`,
        currentSub: '',
        nextText: isEn ? 'Bell auto-paused today' : 'आज बेल अपने-आप शांत है',
        nextSub: '',
      };
    }

    if (allSlots.length === 0 && myTodayEntries.length === 0) {
      return null;
    }

    const runningSlot = allSlots.find((slot) => {
      const start = parseSlotTimeToMinutes(slot.startTime);
      const end = parseSlotTimeToMinutes(slot.endTime);
      if (start === -1 || end === -1) return false;
      return nowMinutes >= start && nowMinutes < end;
    });

    const formatEntry = (entry: (typeof myTodayEntries)[number]) => {
      const sl = findPeriodSlot(config, entry.periodId, entry.classKey);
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
      const upcomingEntry = myTodayEntries.find((e) => {
        const sl = findPeriodSlot(config, e.periodId, e.classKey);
        const start = parseSlotTimeToMinutes(sl?.startTime);
        return start !== -1 && start > nowMinutes;
      });
      const anyTimed = myTodayEntries.some(
        (e) => parseSlotTimeToMinutes(findPeriodSlot(config, e.periodId, e.classKey)?.startTime) !== -1
      );

      if (upcomingEntry) {
        const f = formatEntry(upcomingEntry);
        currentText = isEn ? 'No class right now' : 'अभी कोई पीरियड नहीं';
        nextText = f.main;
        nextSub = f.sub;
      } else if (anyTimed) {
        currentText = isEn ? 'School hours finished' : 'आज के पीरियड पूरे';
        nextText = isEn ? `${myTodayEntries.length} class(es) today` : `आज कुल ${myTodayEntries.length} पीरियड`;
      } else {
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
  }, [scheduleData, todayContext, config, getClassName, isEn, nowMinutes]);

  if (!periodInfo) return null;

  const handleToggleBell = () => {
    const nextEnabled = !settings.enabled;
    if (nextEnabled) {
      unlockBellAudio();
      playPeriodBellSound('warning', settings.tone);
      showTempStatus(isEn ? 'Period bell turned ON' : 'पीरियड बेल चालू हो गई');
    } else {
      showTempStatus(isEn ? 'Period bell muted' : 'पीरियड बेल बंद कर दी गई');
    }
    updateSettings({ enabled: nextEnabled });
  };

  const handleToggleBrowserNotification = async () => {
    if (settings.browserNotifications) {
      updateSettings({ browserNotifications: false });
      return;
    }
    const perm = await requestBellNotificationPermission();
    if (perm === 'granted') {
      updateSettings({ browserNotifications: true });
      showTempStatus(isEn ? 'Browser notifications enabled' : 'मोबाइल नोटिफिकेशन चालू हो गया');
    } else if (perm === 'denied') {
      showTempStatus(
        isEn
          ? 'Notifications blocked in browser settings'
          : 'ब्राउज़र सेटिंग में नोटिफिकेशन ब्लॉक है'
      );
    } else {
      showTempStatus(
        isEn
          ? 'Use Calendar (.ics) alarm for lock-screen alerts'
          : 'स्क्रीन बंद होने पर अलर्ट के लिए कैलेंडर (.ics) जोड़ें'
      );
    }
  };

  const handleTestBell = () => {
    unlockBellAudio();
    playPeriodBellSound('start', settings.tone);
    if (settings.vibrate) vibrateDevice('start');
    showBanner({
      kind: 'start',
      title: isEn ? 'Test Bell: Period Started' : 'टेस्ट बेल: पीरियड शुरू',
      subtitle: isEn
        ? 'Your mobile bell & vibration are working!'
        : 'आपके मोबाइल की बेल और वाइब्रेशन काम कर रहे हैं!',
    });
  };

  const handleExportIcs = () => {
    const res = downloadTimetableIcs({
      config,
      teacherUser,
      getClassName,
      scope: settings.scope,
      preAlert2Min: settings.preAlert2Min,
      isEn,
    });
    if (res.ok) {
      showTempStatus(
        isEn
          ? `Added ${res.eventCount} period alarm(s) — open the downloaded .ics file to save in Calendar`
          : `${res.eventCount} पीरियड अलार्म फ़ाइल डाउनलोड हुई — खोलकर कैलेंडर में सेव करें`
      );
    } else {
      showTempStatus(
        isEn
          ? 'No timed periods found yet in master timetable'
          : 'मास्टर टाइमटेबल में अभी समय वाले पीरियड नहीं मिले'
      );
    }
  };

  return (
    <div className="space-y-2">
      {/* Main Slim Current/Next Period Strip + Bell Button */}
      <div className="flex items-stretch gap-1.5">
        <button
          type="button"
          onClick={onOpenTimetable}
          className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-indigo-50/90 hover:bg-indigo-100/80 border border-indigo-200/80 text-left transition-colors cursor-pointer grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-3 items-center shadow-2xs"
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

        <button
          type="button"
          onClick={() => setIsBellPanelOpen((v) => !v)}
          className={`px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
            settings.enabled
              ? 'bg-amber-400 hover:bg-amber-300 border-amber-500/70 text-slate-950 shadow-2xs'
              : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600'
          }`}
          title={isEn ? 'Period Bell & Phone Alarm (.ics)' : 'पीरियड बेल व फ़ोन अलार्म (.ics)'}
          aria-expanded={isBellPanelOpen}
        >
          <i
            className={`fa-solid ${settings.enabled ? 'fa-bell' : 'fa-bell-slash'} text-sm`}
            aria-hidden="true"
          ></i>
          <span className="hidden sm:inline">{isEn ? 'Bell' : 'बेल'}</span>
        </button>
      </div>

      {/* Live Period Bell Alert Banner */}
      {activeBanner && (
        <div
          className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-xs shadow-sm ${
            activeBanner.kind === 'warning'
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : activeBanner.kind === 'break'
              ? 'bg-sky-50 border-sky-300 text-sky-950'
              : 'bg-emerald-50 border-emerald-300 text-emerald-950'
          }`}
          role="alert"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <i
              className={`fa-solid ${
                activeBanner.kind === 'warning'
                  ? 'fa-hourglass-half text-amber-600'
                  : activeBanner.kind === 'break'
                  ? 'fa-mug-hot text-sky-600'
                  : 'fa-bell text-emerald-600'
              } text-base shrink-0`}
              aria-hidden="true"
            ></i>
            <div className="min-w-0">
              <div className="font-black leading-tight">{activeBanner.title}</div>
              <div className="text-[11px] opacity-90 truncate">{activeBanner.subtitle}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveBanner(null)}
            className="text-xs font-bold px-2 py-1 rounded-lg hover:bg-black/5 cursor-pointer shrink-0"
            aria-label={isEn ? 'Dismiss alert' : 'बंद करें'}
          >
            ✕
          </button>
        </div>
      )}

      {/* Compact Inline Bell & Phone Alarm Settings Panel */}
      {isBellPanelOpen && (
        <div className="p-3.5 rounded-2xl bg-white border border-indigo-200 shadow-md space-y-3 text-xs text-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <i className="fa-solid fa-bell text-amber-500" aria-hidden="true"></i>
              <span className="font-black text-slate-900">
                {isEn ? 'Period Bell & Phone Alarm' : 'पीरियड बेल व फ़ोन अलार्म'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleBell}
                className={`px-3 py-1 rounded-lg font-bold text-xs cursor-pointer transition-colors ${
                  settings.enabled
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                }`}
              >
                {settings.enabled
                  ? isEn
                    ? 'Bell: ON'
                    : 'बेल: चालू'
                  : isEn
                  ? 'Bell: OFF'
                  : 'बेल: बंद'}
              </button>
              <button
                type="button"
                onClick={() => setIsBellPanelOpen(false)}
                className="text-slate-400 hover:text-slate-700 px-1.5 cursor-pointer"
                aria-label={isEn ? 'Close' : 'बंद करें'}
              >
                ✕
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {/* 2-Min Warning Alert */}
            <label className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
              <span className="font-semibold text-slate-700">
                {isEn ? '2-min early alert' : '2 मिनट पहले चेतावनी अलर्ट'}
              </span>
              <input
                type="checkbox"
                checked={settings.preAlert2Min}
                onChange={(e) => updateSettings({ preAlert2Min: e.target.checked })}
                className="w-4 h-4 accent-indigo-600 cursor-pointer"
              />
            </label>

            {/* Vibration */}
            <label className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
              <span className="font-semibold text-slate-700">
                {isEn ? 'Phone vibration' : 'मोबाइल वाइब्रेशन'}
              </span>
              <input
                type="checkbox"
                checked={settings.vibrate}
                onChange={(e) => updateSettings({ vibrate: e.target.checked })}
                className="w-4 h-4 accent-indigo-600 cursor-pointer"
              />
            </label>

            {/* Scope */}
            <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200">
              <span className="font-semibold text-slate-700 shrink-0">
                {isEn ? 'Alert for:' : 'अलर्ट किसके लिए:'}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => updateSettings({ scope: 'mine' })}
                  className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                    settings.scope === 'mine'
                      ? 'bg-[#0c2340] text-amber-300'
                      : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  {isEn ? 'My Periods' : 'मेरे पीरियड'}
                </button>
                <button
                  type="button"
                  onClick={() => updateSettings({ scope: 'all' })}
                  className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                    settings.scope === 'all'
                      ? 'bg-[#0c2340] text-amber-300'
                      : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  {isEn ? 'All' : 'सभी'}
                </button>
              </div>
            </div>

            {/* Bell Tone */}
            <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200">
              <span className="font-semibold text-slate-700 shrink-0">
                {isEn ? 'Tone:' : 'आवाज़:'}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    updateSettings({ tone: 'school_bell' });
                    unlockBellAudio();
                    playPeriodBellSound('warning', 'school_bell');
                  }}
                  className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                    settings.tone === 'school_bell'
                      ? 'bg-[#0c2340] text-amber-300'
                      : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  {isEn ? 'School Bell' : 'स्कूल बेल'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateSettings({ tone: 'soft_chime' });
                    unlockBellAudio();
                    playPeriodBellSound('warning', 'soft_chime');
                  }}
                  className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                    settings.tone === 'soft_chime'
                      ? 'bg-[#0c2340] text-amber-300'
                      : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  {isEn ? 'Soft Chime' : 'हल्की टोन'}
                </button>
              </div>
            </div>
          </div>

          {/* Action Buttons: Test Bell, Browser Notification, and Option B (.ics Phone Calendar Alarm) */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleTestBell}
              className="px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-volume-high text-[11px]" aria-hidden="true"></i>
              <span>{isEn ? 'Test Bell' : 'बेल टेस्ट करें'}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleBrowserNotification}
              className={`px-3 py-1.5 rounded-xl border font-bold text-xs flex items-center gap-1.5 cursor-pointer ${
                settings.browserNotifications
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
              }`}
            >
              <i className="fa-solid fa-mobile-screen-button text-[11px]" aria-hidden="true"></i>
              <span>
                {settings.browserNotifications
                  ? isEn
                    ? 'Notifications: ON'
                    : 'नोटिफिकेशन: चालू'
                  : isEn
                  ? 'Enable Notifications'
                  : 'नोटिफिकेशन चालू करें'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleExportIcs}
              className="px-3 py-1.5 rounded-xl bg-[#0c2340] hover:bg-slate-800 text-amber-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <i className="fa-regular fa-calendar-plus text-[11px]" aria-hidden="true"></i>
              <span>{isEn ? 'Phone Alarm (.ics)' : 'फ़ोन अलार्म (.ics) डाउनलोड'}</span>
            </button>
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            {isEn
              ? 'In-app bell stays silent on Sundays & school holidays. For alerts even when the screen is locked or app is closed, tap "Phone Alarm (.ics)" and open it in Google/Apple Calendar.'
              : 'रविवार और स्कूल कैलेंडर की छुट्टी पर बेल अपने-आप शांत रहेगी। स्क्रीन लॉक या ऐप बंद होने पर भी अलार्म बजाने के लिए "फ़ोन अलार्म (.ics)" डाउनलोड कर Google/Apple कैलेंडर में खोलें।'}
          </p>

          {statusMsg && (
            <div className="px-3 py-1.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 font-bold text-[11px]">
              {statusMsg}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default TeacherLivePeriodStrip;
