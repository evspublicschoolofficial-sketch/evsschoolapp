import type { AcademicsConfigSnapshot, PeriodSlot, SchoolUser, TimetableEntry, WeekdayKey } from '../types';
import { getLocalDateYMD } from './localTime';

export type PeriodBellTone = 'brass_bell' | 'temple_gong' | 'soft_chime' | 'custom_audio';
export type PeriodBellScope = 'mine' | 'all';
export type PeriodBellVoiceLang = 'hi' | 'en' | 'auto';
export type PeriodBellKind = 'start' | 'warning' | 'break' | 'dismissal';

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
  volume: number; // 0.1 to 1.0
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
  volume: 0.9,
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
  localEnabled: false,
  scope: 'mine',
  browserNotifications: false,
};

const STORAGE_KEY_SCHOOL_BELL = 'evs_school_period_bell_config_v1';
const STORAGE_KEY_TEACHER_PREFS = 'evs_teacher_period_bell_prefs_v1';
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

  return {
    masterEnabled: src.masterEnabled !== undefined ? Boolean(src.masterEnabled) : DEFAULT_SCHOOL_BELL_CONFIG.masterEnabled,
    tone: tone === 'custom_audio' && !customAudioDataUrl ? 'brass_bell' : tone,
    customAudioDataUrl,
    customAudioFileName: typeof src.customAudioFileName === 'string' ? src.customAudioFileName.slice(0, 120) : '',
    volume,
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
      localStorage.setItem(STORAGE_KEY_FIRED, JSON.stringify({ date: today, keys: keys.slice(-100) }));
    }
  } catch {}
}

// =========================================================================
// AUTHENTIC BRASS SCHOOL BELL ("टंनन... टं... टं...") + VOICE ANNOUNCEMENT
// =========================================================================
let sharedAudioCtx: AudioContext | null = null;
let activeCustomAudioEl: HTMLAudioElement | null = null;
let pendingSpeechTimer: number | null = null;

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

export function stopAllBellAudio(): void {
  if (pendingSpeechTimer) {
    window.clearTimeout(pendingSpeechTimer);
    pendingSpeechTimer = null;
  }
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
 * Generates a realistic metallic strike burst (hammer hitting brass bell) using filtered noise.
 */
function triggerMetalHammerStrike(ctx: AudioContext, startTime: number, gainLevel: number, centerFreq: number): void {
  const bufferLen = Math.floor(ctx.sampleRate * 0.045);
  const buffer = ctx.createBuffer(1, bufferLen, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferLen; i++) {
    const env = Math.exp(-i / (bufferLen * 0.16));
    data[i] = (Math.random() * 2 - 1) * env;
  }

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(centerFreq, startTime);
  filter.Q.setValueAtTime(2.6, startTime);

  const g = ctx.createGain();
  g.gain.setValueAtTime(gainLevel * 0.65, startTime);
  g.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.05);

  noise.connect(filter);
  filter.connect(g);
  g.connect(ctx.destination);
  noise.start(startTime);
  noise.stop(startTime + 0.06);
}

/**
 * Plays a rich resonant hanging brass school bell using inharmonic partials
 * (real bell modes: 1.0, 2.0, 2.756, 4.07, 5.404) so it sounds like "टंननन... टं... टं..."!
 */
function playSynthesizedBellStrike(
  ctx: AudioContext,
  startOffset: number,
  fundamental: number,
  decaySec: number,
  volume: number,
  tone: PeriodBellTone
): void {
  const t = ctx.currentTime + startOffset;

  // Real metallic brass/gong partial ratios & decay multipliers
  const partials =
    tone === 'temple_gong'
      ? [
          { ratio: 0.5, amp: 0.55, decay: 1.25 },
          { ratio: 1.0, amp: 1.0, decay: 1.0 },
          { ratio: 1.503, amp: 0.42, decay: 0.8 },
          { ratio: 2.012, amp: 0.52, decay: 0.68 },
          { ratio: 2.76, amp: 0.3, decay: 0.52 },
          { ratio: 3.92, amp: 0.16, decay: 0.35 },
        ]
      : tone === 'soft_chime'
      ? [
          { ratio: 1.0, amp: 0.85, decay: 0.85 },
          { ratio: 1.5, amp: 0.45, decay: 0.7 },
          { ratio: 2.0, amp: 0.3, decay: 0.55 },
          { ratio: 3.0, amp: 0.14, decay: 0.38 },
        ]
      : [
          // Authentic brass school bell ("टंननन...")
          { ratio: 1.0, amp: 0.95, decay: 1.0 },
          { ratio: 1.004, amp: 0.35, decay: 0.95 }, // natural warm beating shimmer
          { ratio: 2.0, amp: 0.68, decay: 0.72 },
          { ratio: 2.756, amp: 0.56, decay: 0.55 }, // classic bell third partial
          { ratio: 4.07, amp: 0.32, decay: 0.38 },
          { ratio: 5.404, amp: 0.2, decay: 0.25 },
        ];

  const master = ctx.createGain();
  master.gain.setValueAtTime(volume * 0.42, t);
  master.connect(ctx.destination);

  if (tone !== 'soft_chime') {
    triggerMetalHammerStrike(ctx, t, volume * 0.42, fundamental * (tone === 'temple_gong' ? 2.4 : 4.2));
  }

  for (const p of partials) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(fundamental * p.ratio, t);

    const g = ctx.createGain();
    const peak = p.amp * 0.55;
    const dur = Math.max(0.25, decaySec * p.decay);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(g);
    g.connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.06);
  }
}

export function playPeriodBellSound(
  kind: PeriodBellKind,
  config?: Partial<SchoolPeriodBellConfig>
): number {
  const tone: PeriodBellTone = config?.tone || 'brass_bell';
  const vol = Number.isFinite(Number(config?.volume))
    ? Math.min(1, Math.max(0.1, Number(config?.volume)))
    : 0.9;

  // Custom uploaded MP3/WAV/OGG school bell file
  if (tone === 'custom_audio' && config?.customAudioDataUrl) {
    try {
      stopAllBellAudio();
      const audio = new Audio(config.customAudioDataUrl);
      audio.volume = vol;
      activeCustomAudioEl = audio;
      audio.play().catch(() => {
        // Fallback to synthesized brass bell if browser refuses custom audio element
        playSynthesizedSequence(kind, 'brass_bell', vol);
      });
      return kind === 'warning' ? 1600 : 2800;
    } catch {
      return playSynthesizedSequence(kind, 'brass_bell', vol);
    }
  }

  return playSynthesizedSequence(kind, tone, vol);
}

function playSynthesizedSequence(
  kind: PeriodBellKind,
  tone: PeriodBellTone,
  vol: number
): number {
  const ctx = getAudioContext();
  if (!ctx) return 0;
  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const basePitch =
      tone === 'temple_gong' ? 293.66 : tone === 'soft_chime' ? 587.33 : 659.25; // D4 gong / D5 chime / E5 classic brass bell

    if (kind === 'warning') {
      // Single gentle warning strike ("टं...")
      playSynthesizedBellStrike(ctx, 0, basePitch * 1.12, 1.5, vol * 0.72, tone);
      return 1200;
    }

    if (kind === 'break') {
      // Rolling lunch/break bell ("टंन... टंन... टंननन!")
      playSynthesizedBellStrike(ctx, 0, basePitch, 1.4, vol, tone);
      playSynthesizedBellStrike(ctx, 0.52, basePitch * 1.06, 1.5, vol, tone);
      playSynthesizedBellStrike(ctx, 1.04, basePitch * 1.19, 2.3, vol, tone);
      return 2400;
    }

    if (kind === 'dismissal') {
      // Long triple school-over bell
      playSynthesizedBellStrike(ctx, 0, basePitch, 1.5, vol, tone);
      playSynthesizedBellStrike(ctx, 0.6, basePitch, 1.5, vol, tone);
      playSynthesizedBellStrike(ctx, 1.2, basePitch * 1.26, 2.6, vol, tone);
      return 2700;
    }

    // Standard period change: crisp double brass bell ("टंनन... टंनन!")
    playSynthesizedBellStrike(ctx, 0, basePitch, 1.7, vol, tone);
    playSynthesizedBellStrike(ctx, 0.72, basePitch * 1.06, 2.1, vol, tone);
    return 1900;
  } catch {
    return 0;
  }
}

export function speakBellAnnouncement(
  text: string,
  langPref: PeriodBellVoiceLang = 'hi',
  volume = 0.9,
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

export function vibrateDevice(kind: PeriodBellKind): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (kind === 'warning') {
        navigator.vibrate([120, 80, 120]);
      } else if (kind === 'break' || kind === 'dismissal') {
        navigator.vibrate([260, 100, 260, 100, 380]);
      } else {
        navigator.vibrate([300, 120, 300]);
      }
    }
  } catch {}
}

/**
 * Triggers the full bell experience: authentic brass bell + vibration + Hindi/English voice announcement!
 */
export function playFullPeriodBellAlert(opts: {
  kind: PeriodBellKind;
  config: SchoolPeriodBellConfig;
  announcementText?: string;
  vibrate?: boolean;
}): void {
  const { kind, config, announcementText, vibrate = config.vibrate } = opts;
  const bellDurationMs = playPeriodBellSound(kind, config);
  if (vibrate) vibrateDevice(kind);
  if (config.voiceEnabled && announcementText) {
    speakBellAnnouncement(announcementText, config.voiceLang, config.volume, Math.max(900, bellDurationMs - 200));
  }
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
    if (kind === 'break') return `${prefix} It is ${periodLabel} time.`;
    if (kind === 'dismissal') return `${prefix} School periods for today are now finished.`;
    const cls = classLabel ? `, Class ${classLabel}` : '';
    const sub = subjectName ? `, ${subjectName}` : '';
    const rm = roomNumber ? `, Room ${roomNumber}` : '';
    if (kind === 'warning') return `${prefix} In 2 minutes, ${periodLabel}${cls}${sub}.`;
    return `${prefix} ${periodLabel} has started${cls}${sub}${rm}.`;
  }

  const prefix = config.voicePrefixHi || 'ध्यान दें!';
  if (kind === 'break') return `${prefix} अब ${periodLabel} का समय हो गया है।`;
  if (kind === 'dismissal') return `${prefix} आज के सभी पीरियड समाप्त हो गए हैं।`;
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

  const pushEvent = (
    uid: string,
    title: string,
    description: string,
    location: string,
    jsDay: number,
    byday: string,
    startMin: number,
    endMin: number
  ) => {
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
        ? isEn
          ? `School Break: ${slot.label}`
          : `ब्रेक / लंच: ${slot.label}`
        : isEn
        ? `School Bell: ${slot.label}`
        : `स्कूल बेल: ${slot.label}`;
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
