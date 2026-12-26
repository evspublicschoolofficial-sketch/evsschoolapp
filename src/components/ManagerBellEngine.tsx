import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AcademicsConfigSnapshot } from '../types';
import { getLocalDateYMD } from '../utils/localTime';
import { findHolidayForDate, loadLocalSchoolHolidays } from '../utils/schoolHolidaysHelper';
import {
  buildAnnouncementText,
  collectAllUniquePeriodSlots,
  fetchSchoolBellConfigFromServer,
  formatMinutesAsClock,
  hasBellAlreadyFired,
  installAutoAudioUnlock,
  isInsideIframe,
  isWithinBellWindow,
  loadLocalSchoolBellConfig,
  markBellFired,
  parseSlotTimeToMinutes,
  PeriodBellKind,
  playFullPeriodBellAlert,
  resolvePeriodStrikeNumber,
  SchoolPeriodBellConfig,
  stopAllBellAudio,
  subscribeSchoolBellConfigUpdates,
  triggerPeriodBrowserNotification,
} from '../utils/periodBellHelper';

interface ManagerBellEngineProps {
  config: AcademicsConfigSnapshot;
  currentLang: 'en' | 'hi';
}

interface ActiveBellBanner {
  kind: PeriodBellKind;
  title: string;
  subtitle: string;
  detailLine?: string;
}

/**
 * Headless school-wide Period Bell engine for the Manager Portal.
 * Renders nothing unless a bell is actively ringing, so the dashboard stays clean.
 */
export const ManagerBellEngine: React.FC<ManagerBellEngineProps> = ({ config, currentLang }) => {
  const isEn = currentLang === 'en';
  const [nowMinutes, setNowMinutes] = useState<number>(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });
  const [schoolBellCfg, setSchoolBellCfg] = useState<SchoolPeriodBellConfig>(() => loadLocalSchoolBellConfig());
  const [activeBanner, setActiveBanner] = useState<ActiveBellBanner | null>(null);
  const bannerTimerRef = useRef<number | null>(null);
  const inIframe = useMemo(() => isInsideIframe(), []);

  useEffect(() => {
    installAutoAudioUnlock();
    fetchSchoolBellConfigFromServer(false).then(setSchoolBellCfg).catch(() => {});
    return subscribeSchoolBellConfigUpdates((latest) => {
      setSchoolBellCfg(latest);
    });
  }, []);

  // Poll every 5 seconds + wake up immediately when tab/phone returns to focus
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
    };
  }, []);

  const dismissBanner = () => {
    stopAllBellAudio();
    setActiveBanner(null);
    if (bannerTimerRef.current) {
      window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
  };

  const todayContext = useMemo(() => {
    const todayYmd = getLocalDateYMD();
    const isSunday = new Date().getDay() === 0;
    const holiday = findHolidayForDate(todayYmd, loadLocalSchoolHolidays());
    return {
      todayYmd,
      isPausedToday: schoolBellCfg.pauseOnHolidays && (isSunday || Boolean(holiday)),
    };
  }, [nowMinutes, schoolBellCfg.pauseOnHolidays]);

  const slotInfo = useMemo(() => {
    const allSlots = collectAllUniquePeriodSlots(config);
    const nonBreakStartMins = allSlots
      .filter((s) => !s.isBreak)
      .map((s) => parseSlotTimeToMinutes(s.startTime))
      .filter((m) => m > 0)
      .sort((a, b) => a - b);
    const firstNonBreakSlotStartMin = nonBreakStartMins.length > 0 ? nonBreakStartMins[0] : -1;
    const lastNonBreakSlotEndMin = allSlots
      .filter((s) => !s.isBreak)
      .reduce((mx, s) => Math.max(mx, parseSlotTimeToMinutes(s.endTime)), -1);
    return { allSlots, firstNonBreakSlotStartMin, lastNonBreakSlotEndMin };
  }, [config]);

  useEffect(() => {
    if (!schoolBellCfg.masterEnabled || todayContext.isPausedToday) return;

    const { allSlots, firstNonBreakSlotStartMin, lastNonBreakSlotEndMin } = slotInfo;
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
      if (!inIframe) {
        triggerPeriodBrowserNotification(title, subtitle);
      }
      const strikeLabel =
        kind === 'start' || kind === 'warning'
          ? `${strikes} ${isEn ? 'bell' : 'टन'}`
          : isEn
          ? 'Long continuous bell'
          : 'लंबी लगातार घंटी';
      setActiveBanner({
        kind,
        title,
        subtitle,
        detailLine: detailLine ? `${detailLine} · ${strikeLabel}` : strikeLabel,
      });
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = window.setTimeout(() => setActiveBanner(null), 35000);
    };

    // 1. Morning Prayer Assembly Start & End
    if (schoolBellCfg.prayerBellEnabled && firstNonBreakSlotStartMin > 0) {
      const prayerStartMin = firstNonBreakSlotStartMin - (schoolBellCfg.prayerStartMinutesBeforeFirst || 30);
      const prayerEndBefore = schoolBellCfg.prayerEndMinutesBeforeFirst || 0;
      const prayerEndMin = prayerEndBefore > 0 ? firstNonBreakSlotStartMin - prayerEndBefore : -1;

      if (isWithinBellWindow(nowMinutes, prayerStartMin, 1)) {
        fireBell(
          `${todayYmd}_prayer_start`,
          'prayer_start',
          isEn ? 'Morning Prayer Assembly' : 'प्रार्थना सभा शुरू (लंबी घंटी)',
          isEn
            ? `Assembly bell (${formatMinutesAsClock(prayerStartMin)})`
            : `सभी छात्र व शिक्षक मैदान में पहुँचें (${formatMinutesAsClock(prayerStartMin)})`,
          buildAnnouncementText({ kind: 'prayer_start', config: schoolBellCfg, periodLabel: '', fallbackIsEn: isEn })
        );
        return;
      }

      if (isWithinBellWindow(nowMinutes, prayerEndMin, 1)) {
        fireBell(
          `${todayYmd}_prayer_end`,
          'prayer_end',
          isEn ? 'Prayer Assembly Over' : 'प्रार्थना समाप्त (लंबी घंटी)',
          isEn
            ? `Proceed to classes (${formatMinutesAsClock(prayerEndMin)})`
            : `सभी अपनी-अपनी कक्षाओं में चलें (${formatMinutesAsClock(prayerEndMin)})`,
          buildAnnouncementText({ kind: 'prayer_end', config: schoolBellCfg, periodLabel: '', fallbackIsEn: isEn })
        );
        return;
      }
    }

    // 2. Break / Lunch Start & End
    for (const slot of allSlots.filter((s) => s.isBreak)) {
      const bs = parseSlotTimeToMinutes(slot.startTime);
      const be = parseSlotTimeToMinutes(slot.endTime);
      if (isWithinBellWindow(nowMinutes, bs, 1)) {
        fireBell(
          `${todayYmd}_break_start_${slot.id}`,
          'break',
          isEn ? `${slot.label} Started` : `${slot.label} शुरू (लंबी घंटी)`,
          isEn ? 'Break / Lunch time' : 'लंच / ब्रेक का समय हो गया है',
          buildAnnouncementText({ kind: 'break', config: schoolBellCfg, periodLabel: slot.label, fallbackIsEn: isEn }),
          slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : slot.startTime
        );
        return;
      }
      if (isWithinBellWindow(nowMinutes, be, 1)) {
        fireBell(
          `${todayYmd}_break_end_${slot.id}`,
          'break_end',
          isEn ? `${slot.label} Over` : `${slot.label} समाप्त (लंबी घंटी)`,
          isEn ? 'Return to classes' : 'कृपया सभी अपनी कक्षाओं में लौट आएँ',
          buildAnnouncementText({ kind: 'break_end', config: schoolBellCfg, periodLabel: slot.label, fallbackIsEn: isEn }),
          slot.endTime
        );
        return;
      }
    }

    // 3. Full Dismissal
    if (isWithinBellWindow(nowMinutes, lastNonBreakSlotEndMin, 1)) {
      fireBell(
        `${todayYmd}_dismissal`,
        'dismissal',
        isEn ? 'Full School Dismissal' : 'पूरी छुट्टी (लंबी घंटी)',
        isEn ? 'All school periods finished today' : 'आज के सभी पीरियड समाप्त हो गए हैं',
        buildAnnouncementText({ kind: 'dismissal', config: schoolBellCfg, periodLabel: '', fallbackIsEn: isEn })
      );
      return;
    }

    // 4. All School Period Changes (Period N = N strikes!)
    for (const slot of allSlots.filter((s) => !s.isBreak)) {
      const startMin = parseSlotTimeToMinutes(slot.startTime);
      if (startMin === -1) continue;
      const strikeNum = resolvePeriodStrikeNumber(slot, allSlots);
      const timeRange = slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : slot.startTime;

      if (isWithinBellWindow(nowMinutes, startMin, 1)) {
        fireBell(
          `${todayYmd}_all_start_${slot.id}`,
          'start',
          isEn ? `Now: ${slot.label}` : `अब शुरू: ${slot.label}`,
          isEn ? 'School Period Change' : 'सभी कक्षाओं के लिए पीरियड बदल गया',
          buildAnnouncementText({ kind: 'start', config: schoolBellCfg, periodLabel: slot.label, fallbackIsEn: isEn }),
          timeRange,
          strikeNum
        );
        return;
      }
      if (schoolBellCfg.preAlert2Min && isWithinBellWindow(nowMinutes, startMin - 2, 1)) {
        fireBell(
          `${todayYmd}_all_warn_${slot.id}`,
          'warning',
          isEn ? `In 2 min: ${slot.label}` : `2 मिनट में शुरू: ${slot.label}`,
          isEn ? 'Upcoming period alert' : 'अगला पीरियड शुरू होने वाला है',
          buildAnnouncementText({ kind: 'warning', config: schoolBellCfg, periodLabel: slot.label, fallbackIsEn: isEn }),
          timeRange
        );
        return;
      }
    }
  }, [nowMinutes, schoolBellCfg, slotInfo, todayContext, inIframe, isEn]);

  if (!activeBanner) return null;

  return (
    <div
      className={`fixed top-3 left-1/2 -translate-x-1/2 z-[120] w-[92vw] max-w-md rounded-2xl border-2 shadow-2xl p-4 flex items-start justify-between gap-3 ${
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
  );
};

export default ManagerBellEngine;
