import type { AcademicsConfigSnapshot, PeriodSlot, SchoolUser, TimetableEntry, WeekdayKey } from '../types';
import { getLocalDateYMD } from './localTime';

export type PeriodBellTone = 'school_bell' | 'soft_chime';
export type PeriodBellScope = 'mine' | 'all';

export interface PeriodBellSettings {
  enabled: boolean;
  preAlert2Min: boolean;
  scope: PeriodBellScope;
  vibrate: boolean;
  browserNotifications: boolean;
  tone: PeriodBellTone;
}

export const DEFAULT_PERIOD_BELL_SETTINGS: PeriodBellSettings = {
  enabled: false,
  preAlert2Min: true,
  scope: 'mine',
  vibrate: true,
  browserNotifications: false,
  tone: 'school_bell',
};

const STORAGE_KEY_BELL = 'evs_period_bell_settings_v1';
const STORAGE_KEY_FIRED = 'evs_period_bell_fired_v1';

export function loadPeriodBellSettings(): PeriodBellSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_BELL);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          ...DEFAULT_PERIOD_BELL_SETTINGS,
          ...parsed,
        };
      }
    }
  } catch {}
  return { ...DEFAULT_PERIOD_BELL_SETTINGS };
}

export function savePeriodBellSettings(settings: PeriodBellSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY_BELL, JSON.stringify(settings));
  } catch {}
}

export function parseSlotTimeToMinutes(t?: string): number {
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
}

export function hasBellAlreadyFired(key: string): boolean {
  try {
    const today = getLocalDateYMD();
    const raw = localStorage.getItem(STORAGE_KEY_FIRED);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.date !== today || !Array.isArray(parsed.keys)) return false;
    return parsed.keys.includes(key);
  } catch {
    return false;
  }
}

export function markBellFired(key: string): void {
  try {
    const today = getLocalDateYMD();
    let keys: string[] = [];
    const raw = localStorage.getItem(STORAGE_KEY_FIRED);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.date === today && Array.isArray(parsed.keys)) {
        keys = parsed.keys;
      }
    }
    if (!keys.includes(key)) {
      keys.push(key);
      localStorage.setItem(STORAGE_KEY_FIRED, JSON.stringify({ date: today, keys: keys.slice(-80) }));
    }
  } catch {}
}

// Shared AudioContext so mobile browsers keep audio unlocked after user gesture
let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctx();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function unlockBellAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  } catch {}
}

/**
 * Synthesizes a realistic school bell or gentle chime completely offline using Web Audio API.
 */
export function playPeriodBellSound(
  kind: 'start' | 'warning' | 'break',
  tone: PeriodBellTone = 'school_bell'
): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;

    const ringBellStrike = (offset: number, duration: number, baseFreq: number, peakGain: number) => {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const osc3 = ctx.createOscillator();
      const gain = ctx.createGain();

      if (tone === 'school_bell') {
        osc1.type = 'triangle';
        osc2.type = 'sine';
        osc3.type = 'sine';
        osc1.frequency.setValueAtTime(baseFreq, now + offset);
        osc2.frequency.setValueAtTime(baseFreq * 2.02, now + offset);
        osc3.frequency.setValueAtTime(baseFreq * 3.01, now + offset);
      } else {
        osc1.type = 'sine';
        osc2.type = 'sine';
        osc3.type = 'sine';
        osc1.frequency.setValueAtTime(baseFreq, now + offset);
        osc2.frequency.setValueAtTime(baseFreq * 1.5, now + offset);
        osc3.frequency.setValueAtTime(baseFreq * 2, now + offset);
      }

      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + duration);

      osc1.connect(gain);
      osc2.connect(gain);
      osc3.connect(gain);
      gain.connect(ctx.destination);

      osc1.start(now + offset);
      osc2.start(now + offset);
      osc3.start(now + offset);
      osc1.stop(now + offset + duration + 0.05);
      osc2.stop(now + offset + duration + 0.05);
      osc3.stop(now + offset + duration + 0.05);
    };

    if (kind === 'warning') {
      // Gentle single alert chime 2 minutes before period change
      ringBellStrike(0, 0.55, tone === 'school_bell' ? 784 : 659.25, 0.16);
      ringBellStrike(0.28, 0.65, tone === 'school_bell' ? 659.25 : 523.25, 0.13);
    } else if (kind === 'break') {
      // Longer warm triple chime for lunch/break
      ringBellStrike(0, 0.65, 659.25, 0.18);
      ringBellStrike(0.42, 0.65, 784, 0.2);
      ringBellStrike(0.84, 1.0, 1046.5, 0.22);
    } else {
      // Clear double school bell strike for period start
      if (tone === 'school_bell') {
        ringBellStrike(0, 0.75, 880, 0.24);
        ringBellStrike(0.18, 0.75, 932, 0.18);
        ringBellStrike(0.62, 0.9, 880, 0.24);
        ringBellStrike(0.8, 0.95, 932, 0.18);
      } else {
        ringBellStrike(0, 0.7, 523.25, 0.18);
        ringBellStrike(0.25, 0.85, 659.25, 0.2);
      }
    }
  } catch {}
}

export function vibrateDevice(kind: 'start' | 'warning' | 'break'): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (kind === 'warning') {
        navigator.vibrate([120, 80, 120]);
      } else if (kind === 'break') {
        navigator.vibrate([250, 100, 250, 100, 350]);
      } else {
        navigator.vibrate([280, 120, 280]);
      }
    }
  } catch {}
}

export function triggerPeriodBrowserNotification(title: string, body: string): void {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    new Notification(title, {
      body,
      tag: 'evs-period-bell',
      renotify: true,
    } as NotificationOptions);
  } catch {}
}

export async function requestBellNotificationPermission(): Promise<'granted' | 'denied' | 'default' | 'unsupported'> {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') return 'denied';
    return await Notification.requestPermission();
  } catch {
    return 'unsupported';
  }
}

export function findPeriodSlot(
  config: AcademicsConfigSnapshot,
  periodId: string,
  classKey?: string
): PeriodSlot | undefined {
  const sets = config.periodSets || [];
  if (classKey) {
    const matchedSet = sets.find(
      (ps) => Array.isArray(ps.assignedClassKeys) && ps.assignedClassKeys.includes(classKey)
    );
    const hit = matchedSet?.slots?.find((s) => s.id === periodId);
    if (hit) return hit;
  }
  for (const ps of sets) {
    const hit = ps.slots?.find((s) => s.id === periodId);
    if (hit) return hit;
  }
  return undefined;
}

export function entryMatchesTeacher(entry: TimetableEntry, teacherUser: SchoolUser): boolean {
  const myId = String(teacherUser?.User_ID || teacherUser?.Username || '').trim().toLowerCase();
  const myUsername = String(teacherUser?.Username || '').trim().toLowerCase();
  const myName = String(teacherUser?.Name || '').trim().toLowerCase().replace(/\s+/g, ' ');

  const eId = String(entry.teacherId || '').trim().toLowerCase();
  const eName = String(entry.teacherName || '').trim().toLowerCase().replace(/\s+/g, ' ');

  if (myId && eId && eId === myId) return true;
  if (myUsername && eId && eId === myUsername) return true;
  if (myName && eName && eName === myName) return true;
  return false;
}

const WEEKDAY_TO_ICS_BYDAY: Record<WeekdayKey, { byday: string; jsDay: number }> = {
  Monday: { byday: 'MO', jsDay: 1 },
  Tuesday: { byday: 'TU', jsDay: 2 },
  Wednesday: { byday: 'WE', jsDay: 3 },
  Thursday: { byday: 'TH', jsDay: 4 },
  Friday: { byday: 'FR', jsDay: 5 },
  Saturday: { byday: 'SA', jsDay: 6 },
};

function escapeIcsText(val: string): string {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatIcsLocalDateTime(d: Date, minutesFromMidnight: number): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hr = String(Math.floor(minutesFromMidnight / 60)).padStart(2, '0');
  const min = String(minutesFromMidnight % 60).padStart(2, '0');
  return `${yyyy}${mm}${dd}T${hr}${min}00`;
}

function getNextDateForJsDay(jsDay: number): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  const diff = (jsDay - d.getDay() + 7) % 7;
  d.setDate(d.getDate() + diff);
  return d;
}

export interface BuildIcsOptions {
  config: AcademicsConfigSnapshot;
  teacherUser: SchoolUser;
  getClassName: (cls?: string | null) => string;
  scope: PeriodBellScope;
  preAlert2Min: boolean;
  isEn: boolean;
}

export function buildTimetableIcsContent(opts: BuildIcsOptions): { content: string; eventCount: number } {
  const { config, teacherUser, getClassName, scope, preAlert2Min, isEn } = opts;
  const now = new Date();
  const dtStamp =
    `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}` +
    `T${String(now.getUTCHours()).padStart(2, '0')}${String(now.getUTCMinutes()).padStart(2, '0')}${String(now.getUTCSeconds()).padStart(2, '0')}Z`;

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//School Portal//Timetable Period Bell//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(isEn ? `School Timetable - ${teacherUser?.Name || 'Teacher'}` : `स्कूल टाइमटेबल - ${teacherUser?.Name || 'शिक्षक'}`)}`,
  ];

  let eventCount = 0;

  const pushEvent = (uid: string, title: string, description: string, location: string, jsDay: number, byday: string, startMin: number, endMin: number) => {
    const startDate = getNextDateForJsDay(jsDay);
    const safeEnd = endMin > startMin ? endMin : startMin + 40;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART:${formatIcsLocalDateTime(startDate, startMin)}`);
    lines.push(`DTEND:${formatIcsLocalDateTime(startDate, safeEnd)}`);
    lines.push(`RRULE:FREQ=WEEKLY;BYDAY=${byday}`);
    lines.push(`SUMMARY:${escapeIcsText(title)}`);
    if (description) lines.push(`DESCRIPTION:${escapeIcsText(description)}`);
    if (location) lines.push(`LOCATION:${escapeIcsText(location)}`);
    if (preAlert2Min) {
      lines.push('BEGIN:VALARM');
      lines.push('TRIGGER:-PT2M');
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${escapeIcsText(isEn ? `In 2 min: ${title}` : `2 मिनट में शुरू: ${title}`)}`);
      lines.push('END:VALARM');
    }
    lines.push('BEGIN:VALARM');
    lines.push('TRIGGER:PT0M');
    lines.push('ACTION:DISPLAY');
    lines.push(`DESCRIPTION:${escapeIcsText(isEn ? `Starts now: ${title}` : `अब शुरू: ${title}`)}`);
    lines.push('END:VALARM');
    lines.push('END:VEVENT');
    eventCount++;
  };

  if (scope === 'mine') {
    const myEntries = (config.timetable || []).filter(
      (e) => e.sessionId === config.activeSessionId && entryMatchesTeacher(e, teacherUser)
    );
    for (const entry of myEntries) {
      const wd = WEEKDAY_TO_ICS_BYDAY[entry.day];
      if (!wd) continue;
      const slot = findPeriodSlot(config, entry.periodId, entry.classKey);
      if (!slot) continue;
      const startMin = parseSlotTimeToMinutes(slot.startTime);
      const endMin = parseSlotTimeToMinutes(slot.endTime);
      if (startMin === -1) continue;
      const cls = getClassName(entry.classKey);
      const title = isEn
        ? `${slot.label}: Class ${cls} - ${entry.subjectName}`
        : `${slot.label}: कक्षा ${cls} - ${entry.subjectName}`;
      const location = entry.roomNumber ? `Room ${entry.roomNumber}` : '';
      const desc = isEn
        ? `Class ${cls}${entry.sectionName ? ` (${entry.sectionName})` : ''} | ${entry.subjectName}`
        : `कक्षा ${cls}${entry.sectionName ? ` (${entry.sectionName})` : ''} | ${entry.subjectName}`;
      pushEvent(
        `period-${entry.day}-${entry.periodId}-${entry.classKey}-${teacherUser?.User_ID || 't'}@schoolportal`,
        title,
        desc,
        location,
        wd.jsDay,
        wd.byday,
        startMin,
        endMin
      );
    }
  } else {
    const slots = config.periodSets?.[0]?.slots || [];
    for (const slot of slots) {
      const startMin = parseSlotTimeToMinutes(slot.startTime);
      const endMin = parseSlotTimeToMinutes(slot.endTime);
      if (startMin === -1) continue;
      const title = slot.isBreak
        ? (isEn ? `School Break: ${slot.label}` : `ब्रेक / लंच: ${slot.label}`)
        : (isEn ? `School Bell: ${slot.label}` : `स्कूल बेल: ${slot.label}`);
      pushEvent(
        `all-slot-${slot.id}@schoolportal`,
        title,
        isEn ? 'Master school bell schedule (Mon–Sat)' : 'मास्टर स्कूल बेल समय-सारणी (सोम–शनि)',
        '',
        1,
        'MO,TU,WE,TH,FR,SA',
        startMin,
        endMin
      );
    }
  }

  lines.push('END:VCALENDAR');
  return { content: lines.join('\r\n'), eventCount };
}

export function downloadTimetableIcs(opts: BuildIcsOptions): { ok: boolean; eventCount: number } {
  const { content, eventCount } = buildTimetableIcsContent(opts);
  if (eventCount === 0) return { ok: false, eventCount: 0 };
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = String(opts.teacherUser?.Name || 'teacher')
    .trim()
    .replace(/[^a-zA-Z0-9\u0900-\u097F_-]+/g, '_')
    .slice(0, 24);
  a.href = url;
  a.download = `school_period_alarms_${safeName || 'timetable'}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { ok: true, eventCount };
}
