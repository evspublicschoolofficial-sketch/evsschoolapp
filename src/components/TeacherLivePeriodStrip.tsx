import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AcademicsConfigSnapshot, SchoolUser } from '../types';
import { getTodayWeekdayKey } from '../utils/academicsHelper';
import { getLocalDateYMD } from '../utils/localTime';
import { findHolidayForDate, loadLocalSchoolHolidays } from '../utils/schoolHolidaysHelper';
import {
  buildAnnouncementText,
  collectAllUniquePeriodSlots,
  downloadTimetableIcs,
  entryMatchesTeacher,
  fetchSchoolBellConfigFromServer,
  findPeriodSlot,
  formatMinutesAsClock,
  getBellNotificationStatus,
  hasBellAlreadyFired,
  installAutoAudioUnlock,
  isInsideIframe,
  isWithinBellWindow,
  loadLocalSchoolBellConfig,
  loadTeacherBellPrefs,
  markBellFired,
  parseSlotTimeToMinutes,
  PeriodBellKind,
  playFullPeriodBellAlert,
  requestBellNotificationPermission,
  resolvePeriodStrikeNumber,
  saveTeacherBellPrefs,
  SchoolPeriodBellConfig,
  stopAllBellAudio,
  subscribeSchoolBellConfigUpdates,
  TeacherBellLocalPrefs,
  triggerPeriodBrowserNotification,
  unlockBellAudio,
} from '../utils/periodBellHelper';

interface TeacherLivePeriodStripProps {
  config: AcademicsConfigSnapshot;
  teacherUser: SchoolUser;
  getClassName: (cls?: string | null) => string;
  currentLang: 'en' | 'hi';
  onOpenTimetable: () => void;
}

interface ActiveBellBanner {
  kind: PeriodBellKind;
  title: string;
  subtitle: string;
  detailLine?: string;
}

const TONE_LABELS_HI: Record<SchoolPeriodBellConfig['tone'], string> = {
  brass_bell: 'असली पीतल की घंटी',
  temple_gong: 'गहरी घंटी (Gong)',
  soft_chime: 'हल्की मीठी टोन',
  custom_audio: 'कस्टम स्कूल बेल',
};

const TONE_LABELS_EN: Record<SchoolPeriodBellConfig['tone'], string> = {
  brass_bell: 'Brass School Bell',
  temple_gong: 'Deep Gong',
  soft_chime: 'Soft Chime',
  custom_audio: 'Custom School Bell',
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
  const [schoolBellCfg, setSchoolBellCfg] = useState<SchoolPeriodBellConfig>(() => loadLocalSchoolBellConfig());
  const [prefs, setPrefs] = useState<TeacherBellLocalPrefs>(() => loadTeacherBellPrefs());
  const [isBellPanelOpen, setIsBellPanelOpen] = useState(false);
  const [activeBanner, setActiveBanner] = useState<ActiveBellBanner | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const bannerTimerRef = useRef<number | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const inIframe = useMemo(() => isInsideIframe(), []);
  const notifStatus = useMemo(() => getBellNotificationStatus(), [prefs.browserNotifications]);

  // Load & live-subscribe to Manager's database-saved school bell settings + auto-unlock audio on first touch
  useEffect(() => {
    installAutoAudioUnlock();
    fetchSchoolBellConfigFromServer(false).then(setSchoolBellCfg).catch(() => {});
    return subscribeSchoolBellConfigUpdates((latest) => {
      setSchoolBellCfg(latest);
    });
  }, []);

  const showTempStatus = (msg: string) => {
    setStatusMsg(msg);
    if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => setStatusMsg(null), 5000);
  };

  const dismissBanner = () => {
    stopAllBellAudio();
    setActiveBanner(null);
    if (bannerTimerRef.current) {
      window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
  };

  const showBanner = (banner: ActiveBellBanner) => {
    setActiveBanner(banner);
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = window.setTimeout(() => setActiveBanner(null), 35000);
  };

  const updatePrefs = (patch: Partial<TeacherBellLocalPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveTeacherBellPrefs(next);
      return next;
    });
  };

  // Effective ON/OFF: respects Manager master switch + optional teacher mute override
  const isBellEffectivelyOn =
    schoolBellCfg.masterEnabled && (schoolBellCfg.allowTeacherMute ? prefs.localEnabled : true);
  const effectivePreAlert2Min =
    prefs.preAlert2MinOverride !== undefined ? prefs.preAlert2MinOverride : schoolBellCfg.preAlert2Min;

  // Poll clock every 5 seconds + immediately on tab/screen wake-up so bells never miss a minute
  useEffect(() => {
    const syncNow = () => {
      const d = new Date();
      setNowMinutes(d.getHours() * 60 + d.getMinutes());
    };
    const timer = window.setInterval(syncNow, 5000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncNow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', syncNow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', syncNow);
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
      if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    };
  }, []);

  const todayContext = useMemo(() => {
    const todayYmd = getLocalDateYMD();
    const isSunday = new Date().getDay() === 0;
    const holiday = findHolidayForDate(todayYmd, loadLocalSchoolHolidays());
    return {
      todayYmd,
      isSunday,
      holiday,
      isPausedToday: schoolBellCfg.pauseOnHolidays && (isSunday || Boolean(holiday)),
    };
  }, [nowMinutes, schoolBellCfg.pauseOnHolidays]);

  const scheduleData = useMemo(() => {
    const todayWeekday = getTodayWeekdayKey();
    const allSlots = collectAllUniquePeriodSlots(config);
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

    const nonBreakStartMins = allSlots
      .filter((s) => !s.isBreak)
      .map((s) => parseSlotTimeToMinutes(s.startTime))
      .filter((m) => m > 0)
      .sort((a, b) => a - b);
    const firstNonBreakSlotStartMin = nonBreakStartMins.length > 0 ? nonBreakStartMins[0] : -1;

    const lastNonBreakSlotEndMin = allSlots
      .filter((s) => !s.isBreak)
      .reduce((mx, s) => Math.max(mx, parseSlotTimeToMinutes(s.endTime)), -1);

    return { allSlots, myTodayEntries, slotOrder, firstNonBreakSlotStartMin, lastNonBreakSlotEndMin };
  }, [config, teacherUser]);

  // Automatic Loud Indian School Bell:
  // Prayer Start (30m before P1) / Prayer End / Period N (N strikes!) / Lunch Start & End / Full Dismissal (15 strikes!)
  useEffect(() => {
    if (!isBellEffectivelyOn || todayContext.isPausedToday) return;

    const { allSlots, myTodayEntries, firstNonBreakSlotStartMin, lastNonBreakSlotEndMin } = scheduleData;
    const { todayYmd } = todayContext;

    const fireBell = (
      dedupKey: string,
      kind: PeriodBellKind,
      title: string,
      subtitle: string,
      announcementText: string,
      detailLine?: string,
      periodNumber?: number
    ) => {
      if (hasBellAlreadyFired(dedupKey)) return;
      markBellFired(dedupKey);
      const strikes = playFullPeriodBellAlert({
        kind,
        config: schoolBellCfg,
        periodNumber,
        announcementText,
        vibrate: schoolBellCfg.vibrate,
      });
      if (prefs.browserNotifications && !inIframe) {
        triggerPeriodBrowserNotification(title, subtitle);
      }
      const strikeLabel =
        kind === 'start' || kind === 'warning'
          ? `${strikes} ${isEn ? 'bell' : 'टन'}`
          : isEn
          ? 'Long continuous bell'
          : 'लंबी लगातार घंटी';
      showBanner({
        kind,
        title,
        subtitle,
        detailLine: detailLine ? `${detailLine} · ${strikeLabel}` : strikeLabel,
      });
    };

    // 1. Morning Prayer Assembly Start & End Continuous Bells (ALWAYS active school-wide)
    if (schoolBellCfg.prayerBellEnabled && firstNonBreakSlotStartMin > 0) {
      const prayerStartMin = firstNonBreakSlotStartMin - (schoolBellCfg.prayerStartMinutesBeforeFirst || 30);
      const prayerEndBefore = schoolBellCfg.prayerEndMinutesBeforeFirst || 0;
      const prayerEndMin = prayerEndBefore > 0 ? firstNonBreakSlotStartMin - prayerEndBefore : -1;

      if (prayerStartMin >= 0 && isWithinBellWindow(nowMinutes, prayerStartMin, 1)) {
        fireBell(
          `${todayYmd}_prayer_start`,
          'prayer_start',
          isEn ? 'Morning Prayer Assembly' : 'प्रार्थना सभा शुरू (लंबी घंटी)',
          isEn
            ? `Assembly bell (${formatMinutesAsClock(prayerStartMin)})`
            : `सभी छात्र व शिक्षक मैदान में पहुँचें (${formatMinutesAsClock(prayerStartMin)})`,
          buildAnnouncementText({
            kind: 'prayer_start',
            config: schoolBellCfg,
            periodLabel: '',
            fallbackIsEn: isEn,
          })
        );
        return;
      }

      if (prayerEndMin >= 0 && isWithinBellWindow(nowMinutes, prayerEndMin, 1)) {
        fireBell(
          `${todayYmd}_prayer_end`,
          'prayer_end',
          isEn ? 'Prayer Assembly Over' : 'प्रार्थना समाप्त (लंबी घंटी)',
          isEn
            ? `Proceed to classes (${formatMinutesAsClock(prayerEndMin)})`
            : `सभी अपनी-अपनी कक्षाओं में चलें (${formatMinutesAsClock(prayerEndMin)})`,
          buildAnnouncementText({
            kind: 'prayer_end',
            config: schoolBellCfg,
            periodLabel: '',
            fallbackIsEn: isEn,
          })
        );
        return;
      }
    }

    // 2. Lunch / Break Start & End Continuous Bells (ALWAYS active school-wide)
    for (const slot of allSlots.filter((s) => s.isBreak)) {
      const bs = parseSlotTimeToMinutes(slot.startTime);
      const be = parseSlotTimeToMinutes(slot.endTime);
      if (bs !== -1 && isWithinBellWindow(nowMinutes, bs, 1)) {
        fireBell(
          `${todayYmd}_break_start_${slot.id}`,
          'break',
          isEn ? `${slot.label} Started` : `${slot.label} शुरू (लंबी घंटी)`,
          isEn ? 'Break / Lunch time' : 'लंच / ब्रेक का समय हो गया है',
          buildAnnouncementText({
            kind: 'break',
            config: schoolBellCfg,
            periodLabel: slot.label,
            fallbackIsEn: isEn,
          }),
          slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : slot.startTime
        );
        return;
      }
      if (be !== -1 && isWithinBellWindow(nowMinutes, be, 1)) {
        fireBell(
          `${todayYmd}_break_end_${slot.id}`,
          'break_end',
          isEn ? `${slot.label} Over` : `${slot.label} समाप्त (लंबी घंटी)`,
          isEn ? 'Return to classes' : 'कृपया सभी अपनी कक्षाओं में लौट आएँ',
          buildAnnouncementText({
            kind: 'break_end',
            config: schoolBellCfg,
            periodLabel: slot.label,
            fallbackIsEn: isEn,
          }),
          slot.endTime
        );
        return;
      }
    }

    // 3. Full School Dismissal Continuous Bell (15 strikes!)
    if (lastNonBreakSlotEndMin > 0 && isWithinBellWindow(nowMinutes, lastNonBreakSlotEndMin, 1)) {
      fireBell(
        `${todayYmd}_dismissal`,
        'dismissal',
        isEn ? 'Full School Dismissal' : 'पूरी छुट्टी (लंबी घंटी)',
        isEn ? 'All school periods finished today' : 'आज के सभी पीरियड समाप्त हो गए हैं',
        buildAnnouncementText({
          kind: 'dismissal',
          config: schoolBellCfg,
          periodLabel: '',
          fallbackIsEn: isEn,
        })
      );
      return;
    }

    // 4. Period Bells (exact countable strikes matching Period Number: P1=1 ton, P2=2 ton, P3=3 ton...)
    if (prefs.scope === 'mine') {
      for (const entry of myTodayEntries) {
        const slot = findPeriodSlot(config, entry.periodId, entry.classKey);
        if (!slot || slot.isBreak) continue;
        const startMin = parseSlotTimeToMinutes(slot.startTime);
        if (startMin === -1) continue;
        const strikeNum = resolvePeriodStrikeNumber(slot, allSlots);
        const cls = getClassName(entry.classKey);
        const room = entry.roomNumber ? ` · R-${entry.roomNumber}` : '';
        const detail = `${isEn ? 'Class' : 'कक्षा'} ${cls} (${entry.subjectName})${room}`;
        const timeRange = slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : slot.startTime;

        if (isWithinBellWindow(nowMinutes, startMin, 1)) {
          fireBell(
            `${todayYmd}_start_${slot.id}_${entry.classKey}`,
            'start',
            isEn ? `Now: ${slot.label}` : `अब शुरू: ${slot.label}`,
            detail,
            buildAnnouncementText({
              kind: 'start',
              config: schoolBellCfg,
              periodLabel: slot.label,
              classLabel: cls,
              subjectName: entry.subjectName,
              roomNumber: entry.roomNumber,
              fallbackIsEn: isEn,
            }),
            timeRange,
            strikeNum
          );
          return;
        }
        if (effectivePreAlert2Min && isWithinBellWindow(nowMinutes, startMin - 2, 1)) {
          fireBell(
            `${todayYmd}_warn_${slot.id}_${entry.classKey}`,
            'warning',
            isEn ? `In 2 min: ${slot.label}` : `2 मिनट में शुरू: ${slot.label}`,
            detail,
            buildAnnouncementText({
              kind: 'warning',
              config: schoolBellCfg,
              periodLabel: slot.label,
              classLabel: cls,
              subjectName: entry.subjectName,
              roomNumber: entry.roomNumber,
              fallbackIsEn: isEn,
            }),
            timeRange
          );
          return;
        }
      }
    } else {
      for (const slot of allSlots.filter((s) => !s.isBreak)) {
        const startMin = parseSlotTimeToMinutes(slot.startTime);
        if (startMin === -1) continue;
        const strikeNum = resolvePeriodStrikeNumber(slot, allSlots);
        const myEntry = myTodayEntries.find((e) => e.periodId === slot.id);
        const cls = myEntry ? getClassName(myEntry.classKey) : undefined;
        const clsDetail = myEntry
          ? `${isEn ? 'Class' : 'कक्षा'} ${cls} (${myEntry.subjectName})${myEntry.roomNumber ? ` · R-${myEntry.roomNumber}` : ''}`
          : isEn
          ? 'School Period Change'
          : 'सभी कक्षाओं के लिए पीरियड बदल गया';
        const timeRange = slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : slot.startTime;

        if (isWithinBellWindow(nowMinutes, startMin, 1)) {
          fireBell(
            `${todayYmd}_all_start_${slot.id}`,
            'start',
            isEn ? `Now: ${slot.label}` : `अब शुरू: ${slot.label}`,
            clsDetail,
            buildAnnouncementText({
              kind: 'start',
              config: schoolBellCfg,
              periodLabel: slot.label,
              classLabel: cls,
              subjectName: myEntry?.subjectName,
              roomNumber: myEntry?.roomNumber,
              fallbackIsEn: isEn,
            }),
            timeRange,
            strikeNum
          );
          return;
        }
        if (effectivePreAlert2Min && isWithinBellWindow(nowMinutes, startMin - 2, 1)) {
          fireBell(
            `${todayYmd}_all_warn_${slot.id}`,
            'warning',
            isEn ? `In 2 min: ${slot.label}` : `2 मिनट में शुरू: ${slot.label}`,
            clsDetail,
            buildAnnouncementText({
              kind: 'warning',
              config: schoolBellCfg,
              periodLabel: slot.label,
              classLabel: cls,
              subjectName: myEntry?.subjectName,
              roomNumber: myEntry?.roomNumber,
              fallbackIsEn: isEn,
            }),
            timeRange
          );
          return;
        }
      }
    }
  }, [
    nowMinutes,
    isBellEffectivelyOn,
    effectivePreAlert2Min,
    schoolBellCfg,
    prefs.scope,
    prefs.browserNotifications,
    inIframe,
    scheduleData,
    todayContext,
    config,
    getClassName,
    isEn,
  ]);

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
        currentText: isEn ? `Holiday: ${todayContext.holiday.title}` : `अवकाश: ${todayContext.holiday.title}`,
        currentSub: '',
        nextText: schoolBellCfg.pauseOnHolidays
          ? isEn
            ? 'Bell auto-paused today'
            : 'आज बेल अपने-आप शांत है'
          : isEn
          ? 'View timetable'
          : 'टाइमटेबल देखें',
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
          runningSlot.startTime && runningSlot.endTime ? `${runningSlot.startTime}–${runningSlot.endTime}` : '';
      } else {
        const currentEntry = myTodayEntries.find((e) => e.periodId === runningSlot.id);
        if (currentEntry) {
          const f = formatEntry(currentEntry);
          currentText = f.main;
          currentSub = f.sub;
        } else {
          currentText = isEn ? `${runningSlot.label} · Free Period` : `${runningSlot.label} · फ़्री पीरियड`;
          currentSub =
            runningSlot.startTime && runningSlot.endTime ? `${runningSlot.startTime}–${runningSlot.endTime}` : '';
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
  }, [scheduleData, todayContext, schoolBellCfg.pauseOnHolidays, config, getClassName, isEn, nowMinutes]);

  if (!periodInfo) return null;

  const handleToggleLocalBell = () => {
    if (!schoolBellCfg.masterEnabled) {
      showTempStatus(
        isEn
          ? 'School bell is currently turned OFF by the Manager.'
          : 'अभी मैनेजर द्वारा स्कूल बेल बंद रखी गई है।'
      );
      return;
    }
    if (!schoolBellCfg.allowTeacherMute) {
      showTempStatus(
        isEn
          ? 'Bell ON/OFF is controlled by Manager settings.'
          : 'बेल चालू/बंद करने की अनुमति मैनेजर सेटिंग में लॉक है।'
      );
      return;
    }
    const nextEnabled = !prefs.localEnabled;
    if (nextEnabled) {
      unlockBellAudio();
      playFullPeriodBellAlert({
        kind: 'warning',
        config: schoolBellCfg,
        announcementText: isEn ? 'Period bell is now ON' : 'पीरियड बेल चालू हो गई है',
        vibrate: schoolBellCfg.vibrate,
      });
      showTempStatus(isEn ? 'Period bell turned ON on this phone!' : 'इस फ़ोन पर पीरियड बेल चालू हो गई!');
    } else {
      stopAllBellAudio();
      showTempStatus(isEn ? 'Period bell muted on this phone.' : 'इस फ़ोन पर पीरियड बेल बंद कर दी गई।');
    }
    updatePrefs({ localEnabled: nextEnabled });
  };

  const handleToggleBrowserNotification = async () => {
    if (prefs.browserNotifications) {
      updatePrefs({ browserNotifications: false });
      return;
    }
    const perm = await requestBellNotificationPermission();
    if (perm === 'granted') {
      updatePrefs({ browserNotifications: true });
      showTempStatus(isEn ? 'Mobile notifications enabled!' : 'मोबाइल नोटिफिकेशन चालू हो गया!');
    } else if (perm === 'iframe_blocked') {
      showTempStatus(
        isEn
          ? 'Preview window does not allow notifications. Use Phone Alarm (.ics) or open the live link directly in Chrome.'
          : 'प्रीव्यू विंडो में नोटिफिकेशन बंद रहता है। लॉक-स्क्रीन अलार्म के लिए नीचे "फ़ोन अलार्म (.ics)" जोड़ें या लाइव लिंक सीधे Chrome में खोलें।'
      );
    } else if (perm === 'denied') {
      showTempStatus(
        isEn
          ? 'Notifications are blocked in browser Site Settings. Use Phone Alarm (.ics) instead.'
          : 'ब्राउज़र Site Settings में नोटिफिकेशन बंद है। लॉक-स्क्रीन अलर्ट के लिए "फ़ोन अलार्म (.ics)" डाउनलोड करें।'
      );
    } else {
      showTempStatus(
        isEn
          ? 'Use Phone Alarm (.ics) for reliable lock-screen alerts.'
          : 'स्क्रीन बंद होने पर पक्के अलार्म के लिए "फ़ोन अलार्म (.ics)" जोड़ें।'
      );
    }
  };

  const handleTestBell = (kind: PeriodBellKind = 'start', periodNumber?: number) => {
    unlockBellAudio();
    const pLabel =
      kind === 'prayer_start'
        ? isEn
          ? 'Morning Prayer'
          : 'प्रार्थना सभा'
        : kind === 'prayer_end'
        ? isEn
          ? 'Prayer Over'
          : 'प्रार्थना समाप्त'
        : kind === 'break'
        ? isEn
          ? 'Lunch Break'
          : 'लंच ब्रेक'
        : kind === 'break_end'
        ? isEn
          ? 'Break Over'
          : 'लंच समाप्त'
        : kind === 'dismissal'
        ? isEn
          ? 'School Dismissal'
          : 'पूरी छुट्टी'
        : isEn
        ? `Period ${periodNumber || 2}`
        : `पीरियड ${periodNumber || 2}`;

    const announcement = buildAnnouncementText({
      kind,
      config: schoolBellCfg,
      periodLabel: pLabel,
      classLabel: kind === 'start' || kind === 'warning' ? '5' : undefined,
      subjectName: kind === 'start' || kind === 'warning' ? (isEn ? 'Maths' : 'गणित') : undefined,
      roomNumber: kind === 'start' || kind === 'warning' ? '3' : undefined,
      fallbackIsEn: isEn,
    });
    const strikes = playFullPeriodBellAlert({
      kind,
      config: schoolBellCfg,
      periodNumber,
      announcementText: announcement,
      vibrate: schoolBellCfg.vibrate,
    });
    showBanner({
      kind,
      title:
        kind === 'prayer_start'
          ? isEn
            ? 'Morning Prayer Bell'
            : 'प्रार्थना सभा शुरू (लंबी घंटी)'
          : kind === 'prayer_end'
          ? isEn
            ? 'Prayer Over Bell'
            : 'प्रार्थना समाप्त (लंबी घंटी)'
          : kind === 'break'
          ? isEn
            ? 'Lunch Break Start Bell'
            : 'लंच शुरू (लंबी घंटी)'
          : kind === 'break_end'
          ? isEn
            ? 'Lunch Break Over Bell'
            : 'लंच समाप्त (लंबी घंटी)'
          : kind === 'dismissal'
          ? isEn
            ? 'Full School Dismissal Bell'
            : 'पूरी छुट्टी (लंबी घंटी)'
          : isEn
          ? `Now: ${pLabel} (${strikes} bell)`
          : `अब शुरू: ${pLabel} (${strikes} टन)`,
      subtitle:
        kind === 'start' || kind === 'warning'
          ? isEn
            ? 'Class 5 (Maths) · R-3'
            : 'कक्षा 5 (गणित) · R-3'
          : isEn
          ? 'Long continuous brass bell'
          : 'लगातार बजने वाली तेज़ स्कूल बेल',
      detailLine: schoolBellCfg.voiceEnabled
        ? isEn
          ? 'Full sound + Voice Alert'
          : 'फुल साउंड + हिंदी अनाउंसमेंट'
        : TONE_LABELS_HI[schoolBellCfg.tone],
    });
  };

  const handleExportIcs = () => {
    const res = downloadTimetableIcs({
      config,
      teacherUser,
      getClassName,
      scope: prefs.scope,
      preAlert2Min: effectivePreAlert2Min,
      bellConfig: schoolBellCfg,
      isEn,
    });
    if (res.ok) {
      showTempStatus(
        isEn
          ? `Downloaded ${res.eventCount} period alarm(s) — open the .ics file to save in Google/Apple Calendar.`
          : `${res.eventCount} पीरियड अलार्म फ़ाइल डाउनलोड हुई — खोलकर Google/Apple कैलेंडर में सेव करें।`
      );
    } else {
      showTempStatus(
        isEn
          ? 'No timed periods found yet in master timetable.'
          : 'मास्टर टाइमटेबल में अभी समय वाले पीरियड नहीं मिले।'
      );
    }
  };

  return (
    <div className="space-y-2">
      {/* Bold Animated Ringing Bell Overlay Card */}
      {activeBanner && (
        <div
          className={`fixed top-3 left-1/2 -translate-x-1/2 z-[100] w-[92vw] max-w-md rounded-2xl border-2 shadow-2xl p-4 flex items-start justify-between gap-3 ${
            activeBanner.kind === 'warning'
              ? 'bg-amber-50 border-amber-500 text-amber-950'
              : activeBanner.kind === 'prayer_start' || activeBanner.kind === 'prayer_end'
              ? 'bg-orange-50 border-orange-500 text-orange-950'
              : activeBanner.kind === 'break' || activeBanner.kind === 'break_end'
              ? 'bg-sky-50 border-sky-500 text-sky-950'
              : activeBanner.kind === 'dismissal'
              ? 'bg-indigo-50 border-indigo-600 text-indigo-950'
              : 'bg-emerald-50 border-emerald-600 text-emerald-950'
          }`}
          role="alert"
        >
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 text-white text-lg shadow-sm animate-bounce ${
                activeBanner.kind === 'warning'
                  ? 'bg-amber-500 text-slate-950'
                  : activeBanner.kind === 'prayer_start' || activeBanner.kind === 'prayer_end'
                  ? 'bg-orange-500'
                  : activeBanner.kind === 'break' || activeBanner.kind === 'break_end'
                  ? 'bg-sky-600'
                  : activeBanner.kind === 'dismissal'
                  ? 'bg-indigo-700'
                  : 'bg-emerald-600'
              }`}
            >
              <i
                className={`fa-solid ${
                  activeBanner.kind === 'prayer_start' || activeBanner.kind === 'prayer_end'
                    ? 'fa-hands-praying'
                    : activeBanner.kind === 'break' || activeBanner.kind === 'break_end'
                    ? 'fa-mug-hot'
                    : activeBanner.kind === 'warning'
                    ? 'fa-hourglass-half'
                    : 'fa-bell'
                }`}
                aria-hidden="true"
              ></i>
            </div>
            <div className="min-w-0">
              <div className="font-black text-sm leading-tight">{activeBanner.title}</div>
              <div className="text-xs font-bold opacity-90 mt-0.5">{activeBanner.subtitle}</div>
              {activeBanner.detailLine && (
                <div className="text-[11px] opacity-75 mt-0.5">{activeBanner.detailLine}</div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={dismissBanner}
            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black shrink-0 cursor-pointer"
          >
            {isEn ? 'Stop' : 'बंद करें'}
          </button>
        </div>
      )}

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
            isBellEffectivelyOn
              ? 'bg-amber-400 hover:bg-amber-300 border-amber-500/70 text-slate-950 shadow-2xs'
              : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600'
          }`}
          title={isEn ? 'Period Bell & Phone Alarm' : 'पीरियड बेल व फ़ोन अलार्म'}
          aria-expanded={isBellPanelOpen}
        >
          <i
            className={`fa-solid ${isBellEffectivelyOn ? 'fa-bell' : 'fa-bell-slash'} text-sm`}
            aria-hidden="true"
          ></i>
          <span className="hidden sm:inline">{isEn ? 'Bell' : 'बेल'}</span>
        </button>
      </div>

      {/* Inline Bell & Phone Alarm Control Panel */}
      {isBellPanelOpen && (
        <div className="p-3.5 rounded-2xl bg-white border border-indigo-200 shadow-md space-y-3 text-xs text-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div>
              <div className="flex items-center gap-2 font-black text-slate-900">
                <i className="fa-solid fa-bell text-amber-500" aria-hidden="true"></i>
                <span>{isEn ? 'School Bell & Phone Alarm' : 'पीरियड बेल व फ़ोन अलार्म'}</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {isEn
                  ? `School tone: ${TONE_LABELS_EN[schoolBellCfg.tone]}${schoolBellCfg.voiceEnabled ? ' + Voice Alert' : ''}`
                  : `स्कूल आवाज़: ${TONE_LABELS_HI[schoolBellCfg.tone]}${schoolBellCfg.voiceEnabled ? ' + हिंदी बोलने वाला अलर्ट' : ''}`}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleLocalBell}
                className={`px-3 py-1.5 rounded-lg font-bold text-xs cursor-pointer transition-colors ${
                  isBellEffectivelyOn
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                }`}
              >
                {isBellEffectivelyOn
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
            <label className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
              <span className="font-semibold text-slate-700">
                {isEn ? '2-min early warning bell' : '2 मिनट पहले चेतावनी घंटी'}
              </span>
              <input
                type="checkbox"
                checked={effectivePreAlert2Min}
                onChange={(e) => updatePrefs({ preAlert2MinOverride: e.target.checked })}
                className="w-4 h-4 accent-indigo-600 cursor-pointer"
              />
            </label>

            <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200">
              <span className="font-semibold text-slate-700 shrink-0">
                {isEn ? 'Alert for:' : 'अलर्ट किसके लिए:'}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => updatePrefs({ scope: 'mine' })}
                  className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                    prefs.scope === 'mine'
                      ? 'bg-[#0c2340] text-amber-300'
                      : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  {isEn ? 'My Periods' : 'मेरे पीरियड'}
                </button>
                <button
                  type="button"
                  onClick={() => updatePrefs({ scope: 'all' })}
                  className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                    prefs.scope === 'all'
                      ? 'bg-[#0c2340] text-amber-300'
                      : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  {isEn ? 'All' : 'सभी'}
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleTestBell('start', 1)}
              className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer"
            >
              🔔 1 टन (P1)
            </button>
            <button
              type="button"
              onClick={() => handleTestBell('start', 2)}
              className="px-2.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs cursor-pointer"
            >
              🔔🔔 2 टन (P2)
            </button>
            <button
              type="button"
              onClick={() => handleTestBell('start', 3)}
              className="px-2.5 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white font-bold text-xs cursor-pointer"
            >
              🔔🔔🔔 3 टन (P3)
            </button>
            <button
              type="button"
              onClick={() => handleTestBell('prayer_start')}
              className="px-2.5 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-xs cursor-pointer"
            >
              🙏 {isEn ? 'Prayer' : 'प्रार्थना'}
            </button>
            <button
              type="button"
              onClick={() => handleTestBell('break')}
              className="px-2.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs cursor-pointer"
            >
              ☕ {isEn ? 'Lunch' : 'लंच'}
            </button>
            <button
              type="button"
              onClick={() => handleTestBell('dismissal')}
              className="px-2.5 py-1.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white font-bold text-xs cursor-pointer"
            >
              🏁 {isEn ? 'Dismissal' : 'छुट्टी'}
            </button>

            <button
              type="button"
              onClick={handleExportIcs}
              className="px-3 py-1.5 rounded-xl bg-[#0c2340] hover:bg-slate-800 text-amber-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <i className="fa-regular fa-calendar-plus text-[11px]" aria-hidden="true"></i>
              <span>{isEn ? 'Phone Alarm (.ics)' : 'फ़ोन अलार्म (.ics) जोड़ें'}</span>
            </button>

            {/* Hide noisy "Blocked" notification button inside preview iFrames */}
            {!inIframe && notifStatus !== 'unsupported' && (
              <button
                type="button"
                onClick={handleToggleBrowserNotification}
                className={`px-3 py-1.5 rounded-xl border font-bold text-xs flex items-center gap-1.5 cursor-pointer ${
                  prefs.browserNotifications && notifStatus === 'granted'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                }`}
              >
                <i className="fa-solid fa-mobile-screen-button text-[11px]" aria-hidden="true"></i>
                <span>
                  {prefs.browserNotifications && notifStatus === 'granted'
                    ? isEn
                      ? 'Alert: ON'
                      : 'नोटिफिकेशन: चालू'
                    : notifStatus === 'denied'
                    ? isEn
                      ? 'Notification Info'
                      : 'नोटिफिकेशन जानकारी'
                    : isEn
                    ? 'Allow Alerts'
                    : 'नोटिफिकेशन चालू करें'}
                </span>
              </button>
            )}
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            {inIframe
              ? isEn
                ? 'Sound & animated bell card work right here! For lock-screen alerts when Chrome is closed, tap "Phone Alarm (.ics)" and open it in Google/Apple Calendar.'
                : 'यहाँ पीतल की घंटी, हिंदी अनाउंसमेंट और हिलता बेल कार्ड अभी लाइव बजेंगे! स्क्रीन बंद या ऐप बंद होने पर भी अलार्म बजाने के लिए "फ़ोन अलार्म (.ics)" जोड़ें।'
              : isEn
              ? 'Bell stays auto-silent on Sundays & holidays. Tap "Phone Alarm (.ics)" to add recurring alarms directly to your phone calendar.'
              : 'रविवार व स्कूल छुट्टी के दिन बेल अपने-आप शांत रहेगी। स्क्रीन लॉक होने पर भी अलार्म के लिए "फ़ोन अलार्म (.ics)" से अपने फ़ोन कैलेंडर में जोड़ें।'}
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
