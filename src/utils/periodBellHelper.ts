import type { AcademicsConfigSnapshot, PeriodSlot, SchoolUser, TimetableEntry, WeekdayKey } from '../types';
import { getLocalDateYMD } from './localTime';

export type PeriodBellTone = 'brass_bell' | 'temple_gong' | 'soft_chime' | 'custom_audio';
export type PeriodBellScope = 'mine' | 'all';
export type PeriodBellVoiceLang = 'hi' | 'en' | 'auto';
export type PeriodBellKind =
  | 'start'
  | 'warning'
  | 'prayer_start'
  | 'prayer_end'
  | 'break'
  | 'break_end'
  | 'dismissal';

/**
 * School-wide Period Bell & Voice Announcement configuration.
 * Stored in Supabase (app_module_records: module_key='period_bell_config')
 * and managed by the School Manager.
 */
export interface SchoolPeriodBellConfig {
  masterEnabled: boolean;
  tone: PeriodBellTone;
  customAudioDataUrl?: string;
  customAudioFileName?: string;
  volume: number; // 0.1 to 1.0 (default 1.0 full volume)
  loudnessBoost: boolean; // DynamicsCompressor + extra brass punch
  periodCountStrikes: boolean; // Period 1 = 1 strike, Period 2 = 2 strikes, Period 3 = 3 strikes...
  prayerBellEnabled: boolean; // Prayer start & end continuous bells
  prayerStartMinutesBeforeFirst: number; // Default 30 (e.g. 9:00 AM if P1 is 9:30 AM)
  prayerEndMinutesBeforeFirst: number; // Default 5 (e.g. 9:25 AM if P1 is 9:30 AM; 0 = disabled)
  preAlert2Min: boolean;
  voiceEnabled: boolean;
  voiceLang: PeriodBellVoiceLang;
  voicePrefixHi: string;
  voicePrefixEn: string;
  vibrate: boolean;
  pauseOnHolidays: boolean;
  allowTeacherMute: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_SCHOOL_BELL_CONFIG: SchoolPeriodBellConfig = {
  masterEnabled: true,
  tone: 'brass_bell',
  customAudioDataUrl: '',
  customAudioFileName: '',
  volume: 1.0,
  loudnessBoost: true,
  periodCountStrikes: true,
  prayerBellEnabled: true,
  prayerStartMinutesBeforeFirst: 30,
  prayerEndMinutesBeforeFirst: 5,
  preAlert2Min: true,
  voiceEnabled: true,
  voiceLang: 'hi',
  voicePrefixHi: 'ध्यान दें!',
  voicePrefixEn: 'Attention please!',
  vibrate: true,
  pauseOnHolidays: true,
  allowTeacherMute: true,
};

/**
 * Per-device Teacher preferences (merged with Manager's DB config).
 */
export interface TeacherBellLocalPrefs {
  localEnabled: boolean;
  scope: PeriodBellScope;
  browserNotifications: boolean;
  preAlert2MinOverride?: boolean;
}

export const DEFAULT_TEACHER_BELL_PREFS: TeacherBellLocalPrefs = {
  localEnabled: true,
  scope: 'all',
  browserNotifications: false,
};

const STORAGE_KEY_SCHOOL_BELL = 'evs_school_period_bell_config_v1';
const STORAGE_KEY_TEACHER_PREFS = 'evs_teacher_period_bell_prefs_v2';
const STORAGE_KEY_FIRED = 'evs_period_bell_fired_v2';
const BELL_CONFIG_EVENT = 'evs-period-bell-config-updated';

export const MAX_CUSTOM_AUDIO_BYTES = 1_400_000; // ~1.4 MB max MP3/WAV/OGG

export function isInsideIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export function sanitizeSchoolBellConfig(raw: any): SchoolPeriodBellConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  const validTones: PeriodBellTone[] = ['brass_bell', 'temple_gong', 'soft_chime', 'custom_audio'];
  const validLangs: PeriodBellVoiceLang[] = ['hi', 'en', 'auto'];
  const volRaw = Number(src.volume);
  const volume = Number.isFinite(volRaw) ? Math.min(1, Math.max(0.1, volRaw)) : DEFAULT_SCHOOL_BELL_CONFIG.volume;
  const tone: PeriodBellTone = validTones.includes(src.tone) ? src.tone : 'brass_bell';
  const voiceLang: PeriodBellVoiceLang = validLangs.includes(src.voiceLang) ? src.voiceLang : 'hi';
  const customAudioDataUrl =
    typeof src.customAudioDataUrl === 'string' && src.customAudioDataUrl.startsWith('data:audio/')
      ? src.customAudioDataUrl
      : '';
  const clampInt = (v: any, min: number, max: number, fallback: number) => {
    if (v === '' || v === null || v === undefined) return fallback;
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };

  return {
    masterEnabled: src.masterEnabled !== undefined ? Boolean(src.masterEnabled) : DEFAULT_SCHOOL_BELL_CONFIG.masterEnabled,
    tone: tone === 'custom_audio' && !customAudioDataUrl ? 'brass_bell' : tone,
    customAudioDataUrl,
    customAudioFileName: typeof src.customAudioFileName === 'string' ? src.customAudioFileName.slice(0, 120) : '',
    volume,
    loudnessBoost: src.loudnessBoost !== undefined ? Boolean(src.loudnessBoost) : DEFAULT_SCHOOL_BELL_CONFIG.loudnessBoost,
    periodCountStrikes:
      src.periodCountStrikes !== undefined ? Boolean(src.periodCountStrikes) : DEFAULT_SCHOOL_BELL_CONFIG.periodCountStrikes,
    prayerBellEnabled:
      src.prayerBellEnabled !== undefined ? Boolean(src.prayerBellEnabled) : DEFAULT_SCHOOL_BELL_CONFIG.prayerBellEnabled,
    prayerStartMinutesBeforeFirst: clampInt(src.prayerStartMinutesBeforeFirst, 5, 90, 30),
    prayerEndMinutesBeforeFirst: clampInt(src.prayerEndMinutesBeforeFirst, 0, 45, 5),
    preAlert2Min: src.preAlert2Min !== undefined ? Boolean(src.preAlert2Min) : DEFAULT_SCHOOL_BELL_CONFIG.preAlert2Min,
    voiceEnabled: src.voiceEnabled !== undefined ? Boolean(src.voiceEnabled) : DEFAULT_SCHOOL_BELL_CONFIG.voiceEnabled,
    voiceLang,
    voicePrefixHi:
      typeof src.voicePrefixHi === 'string' && src.voicePrefixHi.trim()
        ? src.voicePrefixHi.trim().slice(0, 60)
        : DEFAULT_SCHOOL_BELL_CONFIG.voicePrefixHi,
    voicePrefixEn:
      typeof src.voicePrefixEn === 'string' && src.voicePrefixEn.trim()
        ? src.voicePrefixEn.trim().slice(0, 60)
        : DEFAULT_SCHOOL_BELL_CONFIG.voicePrefixEn,
    vibrate: src.vibrate !== undefined ? Boolean(src.vibrate) : DEFAULT_SCHOOL_BELL_CONFIG.vibrate,
    pauseOnHolidays:
      src.pauseOnHolidays !== undefined ? Boolean(src.pauseOnHolidays) : DEFAULT_SCHOOL_BELL_CONFIG.pauseOnHolidays,
    allowTeacherMute:
      src.allowTeacherMute !== undefined ? Boolean(src.allowTeacherMute) : DEFAULT_SCHOOL_BELL_CONFIG.allowTeacherMute,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : undefined,
    updatedBy: typeof src.updatedBy === 'string' ? src.updatedBy : undefined,
  };
}

export function loadLocalSchoolBellConfig(): SchoolPeriodBellConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SCHOOL_BELL);
    if (raw) {
      return sanitizeSchoolBellConfig(JSON.parse(raw));
    }
  } catch {}
  return { ...DEFAULT_SCHOOL_BELL_CONFIG };
}

export function saveLocalSchoolBellConfig(cfg: SchoolPeriodBellConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY_SCHOOL_BELL, JSON.stringify(cfg));
    window.dispatchEvent(new CustomEvent(BELL_CONFIG_EVENT, { detail: cfg }));
  } catch {}
}

export function loadTeacherBellPrefs(): TeacherBellLocalPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_TEACHER_PREFS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          ...DEFAULT_TEACHER_BELL_PREFS,
          ...parsed,
        };
      }
    }
  } catch {}
  return { ...DEFAULT_TEACHER_BELL_PREFS };
}

export function saveTeacherBellPrefs(prefs: TeacherBellLocalPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY_TEACHER_PREFS, JSON.stringify(prefs));
  } catch {}
}

export async function fetchSchoolBellConfigFromServer(forceRefresh = false): Promise<SchoolPeriodBellConfig> {
  const local = loadLocalSchoolBellConfig();
  try {
    const res = await fetch(`/api/period-bell-config${forceRefresh ? '?refresh=1&' : '?'}_t=${Date.now()}`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.config && typeof data.config === 'object') {
        const clean = sanitizeSchoolBellConfig(data.config);
        saveLocalSchoolBellConfig(clean);
        return clean;
      }
    }
  } catch {}
  return local;
}

export async function saveSchoolBellConfigToServer(
  cfg: SchoolPeriodBellConfig
): Promise<{ ok: boolean; dbSynced: boolean; config: SchoolPeriodBellConfig; error?: string }> {
  const clean = sanitizeSchoolBellConfig(cfg);
  saveLocalSchoolBellConfig(clean);
  try {
    const res = await fetch('/api/period-bell-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: clean }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      const saved = sanitizeSchoolBellConfig(data.config || clean);
      saveLocalSchoolBellConfig(saved);
      return {
        ok: true,
        dbSynced: Boolean(data.dbSynced),
        config: saved,
      };
    }
    return {
      ok: false,
      dbSynced: false,
      config: clean,
      error: data?.error || 'Failed to save bell config',
    };
  } catch (e: any) {
    return {
      ok: false,
      dbSynced: false,
      config: clean,
      error: e?.message || 'Network error',
    };
  }
}

export function subscribeSchoolBellConfigUpdates(
  onUpdate: (cfg: SchoolPeriodBellConfig) => void
): () => void {
  const handleCustom = (ev: Event) => {
    const detail = (ev as CustomEvent)?.detail;
    if (detail && typeof detail === 'object') {
      onUpdate(sanitizeSchoolBellConfig(detail));
    }
  };
  const handleStorage = (ev: StorageEvent) => {
    if (ev.key === STORAGE_KEY_SCHOOL_BELL && ev.newValue) {
      try {
        onUpdate(sanitizeSchoolBellConfig(JSON.parse(ev.newValue)));
      } catch {}
    }
  };

  window.addEventListener(BELL_CONFIG_EVENT, handleCustom);
  window.addEventListener('storage', handleStorage);

  let ws: WebSocket | null = null;
  try {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${window.location.host}/ws/location`);
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg?.type === 'APP_DATA_UPDATED' && msg.entity === 'period_bell_config') {
          fetchSchoolBellConfigFromServer(true).then(onUpdate).catch(() => {});
        }
      } catch {}
    };
  } catch {}

  return () => {
    window.removeEventListener(BELL_CONFIG_EVENT, handleCustom);
    window.removeEventListener('storage', handleStorage);
    try {
      ws?.close();
    } catch {}
  };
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

export function formatMinutesAsClock(totalMinutes: number): string {
  const safe = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(safe / 60);
  const m = safe % 60;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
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
      localStorage.setItem(STORAGE_KEY_FIRED, JSON.stringify({ date: today, keys: keys.slice(-120) }));
    }
  } catch {}
}

// =========================================================================
// LOUD REALISTIC INDIAN SCHOOL BRASS BELL ENGINE + VOICE ANNOUNCEMENT
// Supports:
//  - Period 1 = 1 टन | Period 2 = 2 टन | Period 3 = 3 टन ... Period N = N टन!
//  - Prayer Start / End = Continuous rolling bell (10-12 rapid strikes!)
//  - Lunch / Break Start / End = Continuous rolling bell (10-12 rapid strikes!)
//  - School Dismissal = Extra-long continuous rolling bell (15 rapid strikes!)
// =========================================================================
let sharedAudioCtx: AudioContext | null = null;
let activeCustomAudioEl: HTMLAudioElement | null = null;
let activeMasterBus: GainNode | null = null;
let pendingSpeechTimer: number | null = null;

function getAudioContext(): AudioContext | null {
  try {
    const Ctx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctx();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

let autoUnlockInstalled = false;

export function isBellAudioUnlocked(): boolean {
  if (!sharedAudioCtx) return false;
  return sharedAudioCtx.state === 'running';
}

export function unlockBellAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    // Play a tiny silent buffer so iOS Safari / Android Chrome truly unlock the audio pipeline
    const buf = ctx.createBuffer(1, 1, ctx.sampleRate);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
  } catch {}
}

/**
 * Automatically unlocks the browser AudioContext on the very first user tap/click/key press
 * anywhere in the app so scheduled period bells are never silently blocked by autoplay rules.
 */
export function installAutoAudioUnlock(): () => void {
  if (typeof window === 'undefined') return () => {};
  const handleUnlock = () => {
    unlockBellAudio();
  };
  if (!autoUnlockInstalled) {
    autoUnlockInstalled = true;
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'touchstart', 'click', 'keydown'];
    const listener = () => {
      unlockBellAudio();
      if (sharedAudioCtx && sharedAudioCtx.state === 'running') {
        events.forEach((ev) => window.removeEventListener(ev, listener));
        autoUnlockInstalled = false;
      }
    };
    events.forEach((ev) => window.addEventListener(ev, listener, { passive: true }));
  }
  handleUnlock();
  return () => {};
}

export function stopAllBellAudio(): void {
  if (pendingSpeechTimer) {
    window.clearTimeout(pendingSpeechTimer);
    pendingSpeechTimer = null;
  }
  try {
    if (activeMasterBus) {
      activeMasterBus.disconnect();
      activeMasterBus = null;
    }
  } catch {}
  try {
    if (activeCustomAudioEl) {
      activeCustomAudioEl.pause();
      activeCustomAudioEl.currentTime = 0;
      activeCustomAudioEl = null;
    }
  } catch {}
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  } catch {}
}

/**
 * Creates a loud, punchy, distortion-free master output bus using a DynamicsCompressor.
 */
function createLoudOutputBus(ctx: AudioContext, volume: number, boost: boolean): GainNode {
  if (activeMasterBus) {
    try {
      activeMasterBus.disconnect();
    } catch {}
  }

  const bus = ctx.createGain();
  // Much louder than the earlier quiet 0.42 cap!
  bus.gain.setValueAtTime(boost ? Math.min(2.6, volume * 2.2) : volume * 1.1, ctx.currentTime);

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.setValueAtTime(-10, ctx.currentTime);
  comp.knee.setValueAtTime(12, ctx.currentTime);
  comp.ratio.setValueAtTime(8, ctx.currentTime);
  comp.attack.setValueAtTime(0.002, ctx.currentTime);
  comp.release.setValueAtTime(0.14, ctx.currentTime);

  const limiter = ctx.createGain();
  limiter.gain.setValueAtTime(0.98, ctx.currentTime);

  bus.connect(comp);
  comp.connect(limiter);
  limiter.connect(ctx.destination);
  activeMasterBus = bus;
  return bus;
}

/**
 * Generates a crisp metallic hammer-on-brass attack burst.
 */
function triggerMetalHammerStrike(
  ctx: AudioContext,
  dest: AudioNode,
  startTime: number,
  strength: number,
  centerFreq: number
): void {
  const bufferLen = Math.floor(ctx.sampleRate * 0.038);
  const buffer = ctx.createBuffer(1, bufferLen, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferLen; i++) {
    const env = Math.exp(-i / (bufferLen * 0.14));
    data[i] = (Math.random() * 2 - 1) * env;
  }

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(centerFreq, startTime);
  filter.Q.setValueAtTime(3.2, startTime);

  const g = ctx.createGain();
  g.gain.setValueAtTime(strength, startTime);
  g.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.042);

  noise.connect(filter);
  filter.connect(g);
  g.connect(dest);
  noise.start(startTime);
  noise.stop(startTime + 0.048);
}

/**
 * Plays ONE authentic resonant strike of a hanging Indian school brass bell ("टंनन!").
 */
function playSingleBellStrike(
  ctx: AudioContext,
  dest: AudioNode,
  startOffsetSec: number,
  fundamental: number,
  decaySec: number,
  amplitude: number,
  tone: PeriodBellTone
): void {
  const t = ctx.currentTime + startOffsetSec;

  const partials =
    tone === 'temple_gong'
      ? [
          { ratio: 0.5, amp: 0.72, decay: 1.25 },
          { ratio: 1.0, amp: 1.0, decay: 1.0 },
          { ratio: 1.503, amp: 0.5, decay: 0.8 },
          { ratio: 2.012, amp: 0.58, decay: 0.65 },
          { ratio: 2.76, amp: 0.36, decay: 0.5 },
          { ratio: 3.92, amp: 0.22, decay: 0.35 },
        ]
      : tone === 'soft_chime'
      ? [
          { ratio: 1.0, amp: 0.9, decay: 0.85 },
          { ratio: 1.5, amp: 0.5, decay: 0.7 },
          { ratio: 2.0, amp: 0.38, decay: 0.55 },
          { ratio: 3.0, amp: 0.18, decay: 0.36 },
        ]
      : [
          // Real heavy Indian school iron/brass bell ("टं... टं... टंनन!")
          { ratio: 1.0, amp: 1.0, decay: 1.0 },
          { ratio: 1.005, amp: 0.48, decay: 0.92 }, // metallic shimmer beat
          { ratio: 2.0, amp: 0.82, decay: 0.72 },
          { ratio: 2.756, amp: 0.68, decay: 0.55 }, // bright brass ring
          { ratio: 4.07, amp: 0.44, decay: 0.36 },
          { ratio: 5.404, amp: 0.28, decay: 0.24 },
        ];

  if (tone !== 'soft_chime') {
    triggerMetalHammerStrike(ctx, dest, t, amplitude * 0.95, fundamental * (tone === 'temple_gong' ? 2.5 : 4.1));
  }

  for (const p of partials) {
    const osc = ctx.createOscillator();
    osc.type = p.ratio === 1.0 && tone === 'brass_bell' ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(fundamental * p.ratio, t);

    const g = ctx.createGain();
    const peak = p.amp * amplitude * 0.52;
    const dur = Math.max(0.28, decaySec * p.decay);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.06);
  }
}

export function getDefaultStrikeCountForKind(
  kind: PeriodBellKind,
  periodNumber?: number,
  usePeriodCount = true
): number {
  if (kind === 'dismissal') return 15; // Extra-long continuous school-over bell
  if (kind === 'prayer_start' || kind === 'prayer_end') return 11; // Long rapid prayer bell ("टन टन टन...")
  if (kind === 'break' || kind === 'break_end') return 10; // Long rapid lunch/break bell
  if (kind === 'warning') return 1; // Single gentle warning strike
  // Period start: exact count matching periodNumber (1 = 1 ton, 2 = 2 ton, 3 = 3 ton...)
  if (usePeriodCount && typeof periodNumber === 'number' && periodNumber >= 1) {
    return Math.min(10, Math.round(periodNumber));
  }
  return 2;
}

export function playPeriodBellSound(
  kind: PeriodBellKind,
  config?: Partial<SchoolPeriodBellConfig>,
  strikeCountOverride?: number
): number {
  const tone: PeriodBellTone = config?.tone || 'brass_bell';
  const vol = Number.isFinite(Number(config?.volume))
    ? Math.min(1, Math.max(0.1, Number(config?.volume)))
    : 1.0;
  const boost = config?.loudnessBoost !== false;
  const strikes =
    typeof strikeCountOverride === 'number' && strikeCountOverride >= 1
      ? Math.min(18, Math.round(strikeCountOverride))
      : getDefaultStrikeCountForKind(kind, undefined, config?.periodCountStrikes !== false);

  // Custom uploaded MP3/WAV/OGG school bell file
  if (tone === 'custom_audio' && config?.customAudioDataUrl) {
    try {
      stopAllBellAudio();
      const audio = new Audio(config.customAudioDataUrl);
      audio.volume = vol;
      activeCustomAudioEl = audio;
      audio.play().catch(() => {
        playSynthesizedSequence(kind, 'brass_bell', vol, boost, strikes);
      });
      return kind === 'warning' ? 1600 : 3200;
    } catch {
      return playSynthesizedSequence(kind, 'brass_bell', vol, boost, strikes);
    }
  }

  return playSynthesizedSequence(kind, tone, vol, boost, strikes);
}

function playSynthesizedSequence(
  kind: PeriodBellKind,
  tone: PeriodBellTone,
  vol: number,
  boost: boolean,
  strikes: number
): number {
  const ctx = getAudioContext();
  if (!ctx) return 0;

  const basePitch =
    tone === 'temple_gong' ? 311.13 : tone === 'soft_chime' ? 659.25 : 739.99; // Bright ringing F#5 brass bell cuts through noise!

  const isContinuousLongBell =
    kind === 'prayer_start' ||
    kind === 'prayer_end' ||
    kind === 'break' ||
    kind === 'break_end' ||
    kind === 'dismissal';

  // Continuous rapid bell ("टन टन टन टन टन...") vs distinct countable period strikes ("टन ... टन ... टन")
  const gapSec = isContinuousLongBell ? 0.28 : strikes <= 3 ? 0.68 : 0.56;
  const decayBase = isContinuousLongBell ? 0.95 : 1.55;
  const totalMs = Math.round(((strikes - 1) * gapSec + decayBase + 0.35) * 1000);

  const scheduleAll = () => {
    try {
      const dest = createLoudOutputBus(ctx, vol, boost);
      for (let i = 0; i < strikes; i++) {
        const offset = i * gapSec;
        const isLast = i === strikes - 1;
        const pitchShift = isContinuousLongBell ? (i % 2 === 0 ? 1.0 : 1.03) : 1.0;
        const amp = kind === 'warning' ? 0.85 : isLast ? 1.1 : 1.0;
        const decay = isLast ? decayBase + 0.85 : decayBase;
        playSingleBellStrike(ctx, dest, offset, basePitch * pitchShift, decay, amp, tone);
      }
    } catch {}
  };

  try {
    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(() => {
          scheduleAll();
        })
        .catch(() => {
          scheduleAll();
        });
    } else {
      scheduleAll();
    }
    return totalMs;
  } catch {
    return 0;
  }
}

export function speakBellAnnouncement(
  text: string,
  langPref: PeriodBellVoiceLang = 'hi',
  volume = 1.0,
  delayMs = 0
): void {
  if (!text || typeof window === 'undefined' || !('speechSynthesis' in window)) return;

  const doSpeak = () => {
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      const voices = window.speechSynthesis.getVoices() || [];
      const wantHindi = langPref === 'hi' || (langPref === 'auto' && /[\u0900-\u097F]/.test(text));
      const matchedVoice = wantHindi
        ? voices.find((v) => v.lang.toLowerCase().startsWith('hi'))
        : voices.find((v) => v.lang.toLowerCase().startsWith('en-in')) ||
          voices.find((v) => v.lang.toLowerCase().startsWith('en'));

      if (matchedVoice) {
        utter.voice = matchedVoice;
        utter.lang = matchedVoice.lang;
      } else {
        utter.lang = wantHindi ? 'hi-IN' : 'en-IN';
      }
      utter.rate = wantHindi ? 0.94 : 0.98;
      utter.pitch = 1.0;
      utter.volume = Math.min(1, Math.max(0.2, volume));
      window.speechSynthesis.speak(utter);
    } catch {}
  };

  if (pendingSpeechTimer) {
    window.clearTimeout(pendingSpeechTimer);
  }
  if (delayMs > 0) {
    pendingSpeechTimer = window.setTimeout(() => {
      pendingSpeechTimer = null;
      doSpeak();
    }, delayMs);
  } else {
    doSpeak();
  }
}

export function vibrateDevice(kind: PeriodBellKind, strikes = 2): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (kind === 'warning') {
        navigator.vibrate([160]);
      } else if (
        kind === 'prayer_start' ||
        kind === 'prayer_end' ||
        kind === 'break' ||
        kind === 'break_end' ||
        kind === 'dismissal'
      ) {
        navigator.vibrate([300, 100, 300, 100, 300, 100, 450]);
      } else {
        const pattern: number[] = [];
        const n = Math.min(6, Math.max(1, strikes));
        for (let i = 0; i < n; i++) {
          pattern.push(280);
          if (i < n - 1) pattern.push(140);
        }
        navigator.vibrate(pattern);
      }
    }
  } catch {}
}

/**
 * Triggers the full loud bell experience: countable brass strikes / rolling bell + vibration + Hindi/English voice announcement!
 */
export function playFullPeriodBellAlert(opts: {
  kind: PeriodBellKind;
  config: SchoolPeriodBellConfig;
  periodNumber?: number;
  strikeCountOverride?: number;
  announcementText?: string;
  vibrate?: boolean;
}): number {
  const { kind, config, periodNumber, strikeCountOverride, announcementText, vibrate = config.vibrate } = opts;
  const strikes =
    typeof strikeCountOverride === 'number' && strikeCountOverride >= 1
      ? strikeCountOverride
      : getDefaultStrikeCountForKind(kind, periodNumber, config.periodCountStrikes);

  const bellDurationMs = playPeriodBellSound(kind, config, strikes);
  if (vibrate) vibrateDevice(kind, strikes);
  if (config.voiceEnabled && announcementText) {
    speakBellAnnouncement(announcementText, config.voiceLang, config.volume, Math.max(900, bellDurationMs - 450));
  }
  return strikes;
}

export function buildAnnouncementText(opts: {
  kind: PeriodBellKind;
  config: SchoolPeriodBellConfig;
  periodLabel: string;
  classLabel?: string;
  subjectName?: string;
  roomNumber?: string;
  fallbackIsEn?: boolean;
}): string {
  const { kind, config, periodLabel, classLabel, subjectName, roomNumber, fallbackIsEn } = opts;
  const useEn = config.voiceLang === 'en' || (config.voiceLang === 'auto' && Boolean(fallbackIsEn));

  if (useEn) {
    const prefix = config.voicePrefixEn || 'Attention please!';
    if (kind === 'prayer_start') return `${prefix} It is morning prayer assembly time.`;
    if (kind === 'prayer_end') return `${prefix} Prayer assembly is over. Please proceed to your classes.`;
    if (kind === 'break') return `${prefix} It is ${periodLabel || 'lunch break'} time.`;
    if (kind === 'break_end') return `${prefix} ${periodLabel || 'Lunch break'} is over. Please return to your classes.`;
    if (kind === 'dismissal') return `${prefix} School hours are over for today. Have a great day.`;
    const cls = classLabel ? `, Class ${classLabel}` : '';
    const sub = subjectName ? `, ${subjectName}` : '';
    const rm = roomNumber ? `, Room ${roomNumber}` : '';
    if (kind === 'warning') return `${prefix} In 2 minutes, ${periodLabel}${cls}${sub}.`;
    return `${prefix} ${periodLabel} has started${cls}${sub}${rm}.`;
  }

  const prefix = config.voicePrefixHi || 'ध्यान दें!';
  if (kind === 'prayer_start') return `${prefix} प्रार्थना सभा का समय हो गया है। कृपया सभी छात्र व शिक्षक मैदान में पहुँचें।`;
  if (kind === 'prayer_end') return `${prefix} प्रार्थना समाप्त हो गई है। कृपया सभी अपनी-अपनी कक्षाओं में चलें।`;
  if (kind === 'break') return `${prefix} अब ${periodLabel || 'लंच ब्रेक'} शुरू हो गया है।`;
  if (kind === 'break_end') return `${prefix} ${periodLabel || 'लंच ब्रेक'} समाप्त हो गया है। कृपया सभी अपनी कक्षाओं में लौट आएँ।`;
  if (kind === 'dismissal') return `${prefix} आज की पूरी छुट्टी हो गई है। सभी छात्र सुरक्षित घर जाएँ।`;
  const cls = classLabel ? `, कक्षा ${classLabel}` : '';
  const sub = subjectName ? `, ${subjectName}` : '';
  const rm = roomNumber ? `, कमरा नंबर ${roomNumber}` : '';
  if (kind === 'warning') return `${prefix} 2 मिनट में ${periodLabel} शुरू होने वाला है${cls}${sub}।`;
  return `${prefix} अब ${periodLabel} शुरू हो गया है${cls}${sub}${rm}।`;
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

export type BellNotificationPermResult = 'granted' | 'denied' | 'default' | 'unsupported' | 'iframe_blocked';

export function getBellNotificationStatus(): BellNotificationPermResult {
  if (isInsideIframe()) return 'iframe_blocked';
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function requestBellNotificationPermission(): Promise<BellNotificationPermResult> {
  if (isInsideIframe()) return 'iframe_blocked';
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

/**
 * Collects unique slots from active period sets only (assignedClassKeys includes 'ALL' or is non-empty),
 * falling back to the first configured set. Never mixes inactive shift templates into the active bell schedule.
 */
export function collectAllUniquePeriodSlots(config: AcademicsConfigSnapshot): PeriodSlot[] {
  const sets = config.periodSets || [];
  if (sets.length === 0) return [];
  const activeSets = sets.filter(
    (ps) => Array.isArray(ps.assignedClassKeys) && ps.assignedClassKeys.length > 0
  );
  const chosenSets = activeSets.length > 0 ? activeSets : [sets[0]];
  const seen = new Set<string>();
  const result: PeriodSlot[] = [];
  for (const ps of chosenSets) {
    for (const slot of ps.slots || []) {
      const startKey = `${slot.startTime || ''}::${Boolean(slot.isBreak)}`;
      if (seen.has(slot.id) || (slot.startTime && seen.has(startKey))) continue;
      seen.add(slot.id);
      if (slot.startTime) seen.add(startKey);
      result.push(slot);
    }
  }
  return result;
}

/**
 * Matches the target minute with a small wake-up grace window (default 1 min) so throttled/sleeping tabs still ring.
 */
export function isWithinBellWindow(nowMinutes: number, targetMinutes: number, graceMinutes = 1): boolean {
  if (targetMinutes < 0) return false;
  return nowMinutes >= targetMinutes && nowMinutes <= targetMinutes + graceMinutes;
}

/**
 * Resolves the countable bell strike number (1, 2, 3...) for a period slot.
 */
export function resolvePeriodStrikeNumber(slot: PeriodSlot, allSlots: PeriodSlot[]): number {
  if (typeof slot.periodNumber === 'number' && slot.periodNumber >= 1) {
    return slot.periodNumber;
  }
  const m = String(slot.label || '').match(/(\d+)/);
  if (m) {
    const n = Number(m[1]);
    if (n >= 1) return n;
  }
  const nonBreakIdx = allSlots.filter((s) => !s.isBreak).findIndex((s) => s.id === slot.id);
  return nonBreakIdx >= 0 ? nonBreakIdx + 1 : 1;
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
  bellConfig?: SchoolPeriodBellConfig;
  isEn: boolean;
}

export function buildTimetableIcsContent(opts: BuildIcsOptions): { content: string; eventCount: number } {
  const { config, teacherUser, getClassName, scope, preAlert2Min, bellConfig, isEn } = opts;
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
    `X-WR-CALNAME:${escapeIcsText(isEn ? `School Bell - ${teacherUser?.Name || 'Teacher'}` : `स्कूल बेल अलार्म - ${teacherUser?.Name || 'शिक्षक'}`)}`,
  ];

  let eventCount = 0;

  const pushEvent = (
    uid: string,
    title: string,
    description: string,
    location: string,
    jsDay: number,
    byday: string,
    startMin: number,
    endMin: number,
    includePreAlert = preAlert2Min
  ) => {
    const startDate = getNextDateForJsDay(jsDay);
    const safeEnd = endMin > startMin ? endMin : startMin + 10;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART:${formatIcsLocalDateTime(startDate, startMin)}`);
    lines.push(`DTEND:${formatIcsLocalDateTime(startDate, safeEnd)}`);
    lines.push(`RRULE:FREQ=WEEKLY;BYDAY=${byday}`);
    lines.push(`SUMMARY:${escapeIcsText(title)}`);
    if (description) lines.push(`DESCRIPTION:${escapeIcsText(description)}`);
    if (location) lines.push(`LOCATION:${escapeIcsText(location)}`);
    if (includePreAlert) {
      lines.push('BEGIN:VALARM');
      lines.push('TRIGGER:-PT2M');
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${escapeIcsText(isEn ? `In 2 min: ${title}` : `2 मिनट में: ${title}`)}`);
      lines.push('END:VALARM');
    }
    lines.push('BEGIN:VALARM');
    lines.push('TRIGGER:PT0M');
    lines.push('ACTION:DISPLAY');
    lines.push(`DESCRIPTION:${escapeIcsText(title)}`);
    lines.push('END:VALARM');
    lines.push('END:VEVENT');
    eventCount++;
  };

  const allSlots = config.periodSets?.[0]?.slots || [];
  const firstPeriodStartMin = allSlots
    .filter((s) => !s.isBreak)
    .map((s) => parseSlotTimeToMinutes(s.startTime))
    .filter((m) => m > 0)
    .sort((a, b) => a - b)[0];
  const lastPeriodEndMin = allSlots
    .filter((s) => !s.isBreak)
    .map((s) => parseSlotTimeToMinutes(s.endTime))
    .filter((m) => m > 0)
    .sort((a, b) => b - a)[0];

  // Always include Prayer Start/End, Break Start/End & Full Dismissal alarms (Mon-Sat)
  if (bellConfig?.prayerBellEnabled !== false && firstPeriodStartMin) {
    const startBefore = bellConfig?.prayerStartMinutesBeforeFirst ?? 30;
    const endBefore = bellConfig?.prayerEndMinutesBeforeFirst ?? 5;
    if (startBefore > 0 && firstPeriodStartMin - startBefore >= 0) {
      pushEvent(
        `prayer-start@schoolportal`,
        isEn ? 'Prayer Assembly Start Bell' : 'प्रार्थना सभा शुरू (लंबी घंटी)',
        isEn ? 'Continuous prayer bell' : 'लगातार घंटी — प्रार्थना सभा शुरू',
        '',
        1,
        'MO,TU,WE,TH,FR,SA',
        firstPeriodStartMin - startBefore,
        firstPeriodStartMin - Math.max(endBefore, 0),
        false
      );
    }
    if (endBefore > 0 && firstPeriodStartMin - endBefore >= 0) {
      pushEvent(
        `prayer-end@schoolportal`,
        isEn ? 'Prayer Assembly End Bell' : 'प्रार्थना समाप्त (लंबी घंटी)',
        isEn ? 'Continuous bell — proceed to classes' : 'लगातार घंटी — कक्षाओं में चलें',
        '',
        1,
        'MO,TU,WE,TH,FR,SA',
        firstPeriodStartMin - endBefore,
        firstPeriodStartMin,
        false
      );
    }
  }

  for (const slot of allSlots.filter((s) => s.isBreak)) {
    const bs = parseSlotTimeToMinutes(slot.startTime);
    const be = parseSlotTimeToMinutes(slot.endTime);
    if (bs !== -1) {
      pushEvent(
        `break-start-${slot.id}@schoolportal`,
        isEn ? `${slot.label} Start Bell` : `${slot.label} शुरू (लंबी घंटी)`,
        isEn ? 'Continuous lunch/break bell' : 'लगातार घंटी — लंच/ब्रेक शुरू',
        '',
        1,
        'MO,TU,WE,TH,FR,SA',
        bs,
        be > bs ? be : bs + 20,
        false
      );
    }
    if (be !== -1) {
      pushEvent(
        `break-end-${slot.id}@schoolportal`,
        isEn ? `${slot.label} Over Bell` : `${slot.label} समाप्त (लंबी घंटी)`,
        isEn ? 'Continuous bell — back to classes' : 'लगातार घंटी — कक्षाओं में लौटें',
        '',
        1,
        'MO,TU,WE,TH,FR,SA',
        be,
        be + 5,
        false
      );
    }
  }

  if (lastPeriodEndMin) {
    pushEvent(
      `school-dismissal@schoolportal`,
      isEn ? 'Full School Dismissal Bell' : 'पूरी छुट्टी की घंटी (लंबी बेल)',
      isEn ? 'School hours finished' : 'आज की पूरी छुट्टी हो गई',
      '',
      1,
      'MO,TU,WE,TH,FR,SA',
      lastPeriodEndMin,
      lastPeriodEndMin + 5,
      false
    );
  }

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
      const strikes = resolvePeriodStrikeNumber(slot, allSlots);
      const cls = getClassName(entry.classKey);
      const title = isEn
        ? `${slot.label} (${strikes} bell): Class ${cls} - ${entry.subjectName}`
        : `${slot.label} (${strikes} टन): कक्षा ${cls} - ${entry.subjectName}`;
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
    for (const slot of allSlots.filter((s) => !s.isBreak)) {
      const startMin = parseSlotTimeToMinutes(slot.startTime);
      const endMin = parseSlotTimeToMinutes(slot.endTime);
      if (startMin === -1) continue;
      const strikes = resolvePeriodStrikeNumber(slot, allSlots);
      const title = isEn
        ? `${slot.label} (${strikes} bell)`
        : `${slot.label} (${strikes} टन)`;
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
