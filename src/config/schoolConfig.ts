export interface SchoolProfileConfig {
  schoolName: string; // Uppercase / formal header & receipt title, e.g. "E.V.S. PUBLIC SCHOOL"
  schoolDisplayName: string; // Title case display name, e.g. "E.V.S. Public School"
  schoolShortName: string; // Receipt watermark / short monogram, e.g. "E.V.S."
  schoolCode: string; // Short alphanumeric code for QR/cache/IDs, e.g. "EVS"
  schoolAddress: string; // Full campus address
  schoolLocality: string; // Town / area subtitle, e.g. "Chilkana Sultanpur"
  schoolPhone: string;
  schoolLogoUrl: string;
  campusLat: number;
  campusLng: number;
  campusRadiusMeters: number;
  campusMapsUrl: string;
  defaultPayeeName: string;
  pwaShortName: string;
  defaultLanguage?: 'en' | 'hi';
  parentGreeting?: string;
  defaultScriptUrl: string;
  cleanTemplate: boolean;
  ownerToolsEnabled?: boolean;
  apkAppName: string;
  apkPackageId: string;
  updatedAt?: string;
  updatedBy?: string;
}

const LOCAL_OVERRIDE_KEY = 'school_profile_config_override_v1';
export const SCHOOL_CONFIG_UPDATED_EVENT = 'school-profile-config-updated';

const FALLBACK_EVS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbwVy51K14qu6IXipAZXP4NspFcAUHpLcYv8-zjhkYnBlUI17TzGi_KaJU9TRmNT8D5vvQ/exec';

function readViteEnv(key: string): string {
  try {
    const env = (import.meta as any)?.env;
    const val = env?.[key];
    return typeof val === 'string' ? val.trim() : '';
  } catch {
    return '';
  }
}

function parseBoolEnv(val: string, fallback = false): boolean {
  if (!val) return fallback;
  return val.toLowerCase() === 'true' || val === '1' || val.toLowerCase() === 'yes';
}

function parseNumEnv(val: string, fallback: number): number {
  if (!val) return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeCode(raw: string, fallback = 'EVS'): string {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
  return cleaned || fallback;
}

function deriveCustomShortName(displayName: string, schoolCode: string, kind: 'pwa' | 'short' | 'apk' | 'pkg'): string {
  const cleanName = String(displayName || '').trim();
  const isCustomName = Boolean(cleanName) && !/^(e\.?\s*v\.?\s*s\.?|evs\b)/i.test(cleanName);
  const words = cleanName.replace(/[^a-zA-Z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const firstWord = words[0] || '';
  const compactDisplay = cleanName
    .replace(/\s+public\s+school$/i, ' School')
    .replace(/\s+high\s+school$/i, ' School')
    .trim();

  if (kind === 'pkg') {
    if (schoolCode !== 'EVS') return `com.school.${schoolCode.toLowerCase()}.driver`;
    if (isCustomName && firstWord) return `com.school.${firstWord.toLowerCase().replace(/[^a-z0-9]/g, '') || 'custom'}.driver`;
    return 'com.evspublicschool.driver';
  }
  if (kind === 'pwa') {
    if (schoolCode !== 'EVS') {
      return isCustomName && compactDisplay.length <= 16 ? compactDisplay : `${schoolCode} School`;
    }
    if (isCustomName) {
      return (compactDisplay.length <= 16 ? compactDisplay : `${firstWord} School`.slice(0, 16)).trim();
    }
    return 'EVS School';
  }
  if (kind === 'apk') {
    if (schoolCode !== 'EVS') return `${schoolCode} Driver GPS`;
    if (isCustomName && firstWord) return `${firstWord} Driver GPS`.slice(0, 24).trim();
    return 'EVS Driver GPS';
  }
  if (schoolCode !== 'EVS') return schoolCode;
  if (isCustomName && firstWord) return firstWord.slice(0, 12);
  return 'E.V.S.';
}

function buildEnvDefaults(): SchoolProfileConfig {
  const schoolName = readViteEnv('VITE_SCHOOL_NAME') || 'E.V.S. PUBLIC SCHOOL';
  const schoolDisplayName = readViteEnv('VITE_SCHOOL_DISPLAY_NAME') || schoolName;
  const schoolCode = sanitizeCode(readViteEnv('VITE_SCHOOL_CODE'), 'EVS');
  const schoolShortName =
    readViteEnv('VITE_SCHOOL_SHORT_NAME') || deriveCustomShortName(schoolDisplayName, schoolCode, 'short');
  const schoolAddress =
    readViteEnv('VITE_SCHOOL_ADDRESS') || 'Saharanpur road, Chilkana Sultanpur, Chilkana, Uttar Pradesh 247231';
  const schoolLocality = readViteEnv('VITE_SCHOOL_LOCALITY') || 'Chilkana Sultanpur';
  const schoolPhone = readViteEnv('VITE_SCHOOL_PHONE') || '';
  const schoolLogoUrl = readViteEnv('VITE_SCHOOL_LOGO_URL') || '/icon.svg';
  const campusLat = parseNumEnv(readViteEnv('VITE_SCHOOL_LAT'), 30.07152);
  const campusLng = parseNumEnv(readViteEnv('VITE_SCHOOL_LNG'), 77.473969);
  const campusRadiusMeters = parseNumEnv(readViteEnv('VITE_SCHOOL_RADIUS_METERS'), 4000);
  const campusMapsUrl =
    readViteEnv('VITE_SCHOOL_MAPS_URL') || `https://www.google.com/maps?q=${campusLat},${campusLng}`;
  const defaultPayeeName = readViteEnv('VITE_SCHOOL_UPI_NAME') || schoolDisplayName;
  const pwaShortName =
    readViteEnv('VITE_PWA_SHORT_NAME') || deriveCustomShortName(schoolDisplayName, schoolCode, 'pwa');
  const rawDefaultLang = readViteEnv('VITE_DEFAULT_LANGUAGE').toLowerCase();
  const defaultLanguage: 'en' | 'hi' = rawDefaultLang === 'hi' ? 'hi' : 'en';
  const parentGreeting = readViteEnv('VITE_PARENT_GREETING') || 'Assalamualaikum, Respected Parent';
  const defaultScriptUrl = readViteEnv('VITE_APPS_SCRIPT_URL') || FALLBACK_EVS_SCRIPT_URL;
  const cleanTemplate = parseBoolEnv(readViteEnv('VITE_CLEAN_TEMPLATE'), schoolCode !== 'EVS');
  const apkAppName =
    readViteEnv('VITE_APK_APP_NAME') || deriveCustomShortName(schoolDisplayName, schoolCode, 'apk');
  const apkPackageId =
    readViteEnv('VITE_APK_PACKAGE_ID') || deriveCustomShortName(schoolDisplayName, schoolCode, 'pkg');

  return {
    schoolName,
    schoolDisplayName,
    schoolShortName,
    schoolCode,
    schoolAddress,
    schoolLocality,
    schoolPhone,
    schoolLogoUrl,
    campusLat,
    campusLng,
    campusRadiusMeters,
    campusMapsUrl,
    defaultPayeeName,
    pwaShortName,
    defaultLanguage,
    parentGreeting,
    defaultScriptUrl,
    cleanTemplate,
    ownerToolsEnabled: !cleanTemplate && schoolCode === 'EVS',
    apkAppName,
    apkPackageId,
  };
}

function readWindowInjectedConfig(): Partial<SchoolProfileConfig> {
  try {
    if (typeof window !== 'undefined' && (window as any).__SCHOOL_CONFIG__) {
      return (window as any).__SCHOOL_CONFIG__;
    }
  } catch {}
  return {};
}

function readLocalOverride(): Partial<SchoolProfileConfig> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_OVERRIDE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const { ownerToolsEnabled: _ignored, ...safeRest } = parsed;
      return safeRest;
    }
    return {};
  } catch {
    return {};
  }
}

function mergeConfig(base: SchoolProfileConfig, ...patches: Partial<SchoolProfileConfig>[]): SchoolProfileConfig {
  let acc: SchoolProfileConfig = { ...base };
  for (const patch of patches) {
    if (!patch || typeof patch !== 'object') continue;
    const nextLat =
      typeof patch.campusLat === 'number' && Number.isFinite(patch.campusLat) ? patch.campusLat : acc.campusLat;
    const nextLng =
      typeof patch.campusLng === 'number' && Number.isFinite(patch.campusLng) ? patch.campusLng : acc.campusLng;
    const nextRadius =
      typeof patch.campusRadiusMeters === 'number' && Number.isFinite(patch.campusRadiusMeters)
        ? patch.campusRadiusMeters
        : acc.campusRadiusMeters;

    const nextName = typeof patch.schoolName === 'string' && patch.schoolName.trim() ? patch.schoolName.trim() : acc.schoolName;
    const nextDisplay =
      typeof patch.schoolDisplayName === 'string' && patch.schoolDisplayName.trim()
        ? patch.schoolDisplayName.trim()
        : patch.schoolName && patch.schoolName.trim()
        ? patch.schoolName.trim()
        : acc.schoolDisplayName;
    const nextCode =
      typeof patch.schoolCode === 'string' && patch.schoolCode.trim()
        ? sanitizeCode(patch.schoolCode, acc.schoolCode)
        : acc.schoolCode;

    acc = {
      ...acc,
      ...patch,
      schoolName: nextName,
      schoolDisplayName: nextDisplay,
      schoolCode: nextCode,
      schoolShortName:
        typeof patch.schoolShortName === 'string' && patch.schoolShortName.trim()
          ? patch.schoolShortName.trim()
          : acc.schoolShortName,
      schoolAddress:
        typeof patch.schoolAddress === 'string' && patch.schoolAddress.trim()
          ? patch.schoolAddress.trim()
          : acc.schoolAddress,
      schoolLocality:
        typeof patch.schoolLocality === 'string' && patch.schoolLocality.trim()
          ? patch.schoolLocality.trim()
          : acc.schoolLocality,
      schoolPhone: typeof patch.schoolPhone === 'string' ? patch.schoolPhone.trim() : acc.schoolPhone,
      schoolLogoUrl:
        typeof patch.schoolLogoUrl === 'string' && patch.schoolLogoUrl.trim()
          ? patch.schoolLogoUrl.trim()
          : acc.schoolLogoUrl,
      campusLat: nextLat,
      campusLng: nextLng,
      campusRadiusMeters: nextRadius,
      campusMapsUrl:
        typeof patch.campusMapsUrl === 'string' && patch.campusMapsUrl.trim()
          ? patch.campusMapsUrl.trim()
          : acc.campusMapsUrl,
      defaultPayeeName:
        typeof patch.defaultPayeeName === 'string' && patch.defaultPayeeName.trim()
          ? patch.defaultPayeeName.trim()
          : acc.defaultPayeeName,
      pwaShortName:
        typeof patch.pwaShortName === 'string' && patch.pwaShortName.trim()
          ? patch.pwaShortName.trim()
          : acc.pwaShortName,
      defaultLanguage:
        patch.defaultLanguage === 'hi' || patch.defaultLanguage === 'en'
          ? patch.defaultLanguage
          : acc.defaultLanguage,
      parentGreeting:
        typeof patch.parentGreeting === 'string' && patch.parentGreeting.trim()
          ? patch.parentGreeting.trim()
          : acc.parentGreeting,
      defaultScriptUrl:
        typeof patch.defaultScriptUrl === 'string' && patch.defaultScriptUrl.trim()
          ? patch.defaultScriptUrl.trim()
          : acc.defaultScriptUrl,
      cleanTemplate: typeof patch.cleanTemplate === 'boolean' ? patch.cleanTemplate : acc.cleanTemplate,
    };
  }
  return acc;
}

let cachedConfig: SchoolProfileConfig = mergeConfig(
  buildEnvDefaults(),
  readWindowInjectedConfig(),
  readLocalOverride()
);

export function getSchoolConfig(): SchoolProfileConfig {
  return cachedConfig;
}

export function getParentGreeting(cfg: SchoolProfileConfig = cachedConfig): string {
  return (cfg.parentGreeting || '').trim() || 'Assalamualaikum, Respected Parent';
}

export function isCleanTemplateMode(cfg: SchoolProfileConfig = cachedConfig): boolean {
  return Boolean(cfg.cleanTemplate) || sanitizeCode(cfg.schoolCode, 'EVS') !== 'EVS';
}

export function isOwnerToolsEnabled(cfg: SchoolProfileConfig = cachedConfig): boolean {
  if (typeof cfg.ownerToolsEnabled === 'boolean') {
    return cfg.ownerToolsEnabled;
  }
  return !isCleanTemplateMode(cfg);
}

export function applyDocumentBranding(cfg: SchoolProfileConfig = cachedConfig): void {
  if (typeof document === 'undefined') return;
  try {
    const portalTitle = `${cfg.schoolDisplayName} Portal`;
    if (document.title !== portalTitle) {
      document.title = portalTitle;
    }
    const desc = `Official Web Portal for ${cfg.schoolDisplayName} featuring Parent Portal, Teacher Dashboard, Manager Dashboard, and Driver Portal with real-time GPS van tracking.`;
    const setMeta = (selector: string, val: string) => {
      const node = document.querySelector(selector);
      if (node) node.setAttribute('content', val);
    };
    setMeta('meta[name="description"]', desc);
    setMeta('meta[property="og:title"]', portalTitle);
    setMeta('meta[property="og:description"]', desc);
    const shortLabel = cfg.pwaShortName || cfg.schoolShortName;
    setMeta('meta[name="apple-mobile-web-app-title"]', shortLabel);

    const hasCustomLogo = Boolean(cfg.schoolLogoUrl && cfg.schoolLogoUrl !== '/icon.svg');
    const logoVersion = encodeURIComponent(String(cfg.updatedAt || '1').replace(/[^A-Za-z0-9]/g, '').slice(0, 16) || '1');
    const isEvsSchool = /^e\.?\s*v\.?\s*s\.?\s+public\s+school$/i.test(cfg.schoolDisplayName.trim());

    const manifestLink = document.querySelector('link[rel="manifest"]');
    if (manifestLink) {
      const isCustomBranding =
        !isEvsSchool ||
        hasCustomLogo ||
        Boolean(shortLabel && shortLabel.trim() !== 'EVS School');
      const nextHref = isCustomBranding
        ? `/api/manifest.webmanifest?name=${encodeURIComponent(portalTitle)}&short_name=${encodeURIComponent(shortLabel)}&v=${logoVersion}`
        : `/manifest.webmanifest?v=${logoVersion}`;
      if (manifestLink.getAttribute('href') !== nextHref) {
        manifestLink.setAttribute('href', nextHref);
      }
    }

    // Update browser tab favicon & iOS Home Screen icon dynamically
    const iconHref = hasCustomLogo
      ? `/api/school-logo?v=${logoVersion}`
      : isEvsSchool
      ? '/favicon.png'
      : `/api/school-logo?v=${logoVersion}`;

    const faviconLinks = document.querySelectorAll('link[rel="icon"]');
    faviconLinks.forEach((lnk) => {
      if (lnk.getAttribute('href') !== iconHref) {
        lnk.setAttribute('href', iconHref);
      }
    });

    const appleHref = hasCustomLogo || !isEvsSchool ? `/api/school-logo?v=${logoVersion}` : '/apple-touch-icon.png';
    const appleLinks = document.querySelectorAll('link[rel="apple-touch-icon"]');
    appleLinks.forEach((lnk) => {
      if (lnk.getAttribute('href') !== appleHref) {
        lnk.setAttribute('href', appleHref);
      }
    });
  } catch {}
}

export function saveLocalSchoolConfigOverride(patch: Partial<SchoolProfileConfig>): SchoolProfileConfig {
  const nextOverride = { ...readLocalOverride(), ...patch };
  try {
    localStorage.setItem(LOCAL_OVERRIDE_KEY, JSON.stringify(nextOverride));
  } catch {}
  cachedConfig = mergeConfig(buildEnvDefaults(), readWindowInjectedConfig(), nextOverride);
  applyDocumentBranding(cachedConfig);
  try {
    window.dispatchEvent(new CustomEvent(SCHOOL_CONFIG_UPDATED_EVENT, { detail: cachedConfig }));
  } catch {}
  return cachedConfig;
}

export function clearLocalSchoolConfigOverride(): SchoolProfileConfig {
  try {
    localStorage.removeItem(LOCAL_OVERRIDE_KEY);
  } catch {}
  cachedConfig = mergeConfig(buildEnvDefaults(), readWindowInjectedConfig());
  applyDocumentBranding(cachedConfig);
  try {
    window.dispatchEvent(new CustomEvent(SCHOOL_CONFIG_UPDATED_EVENT, { detail: cachedConfig }));
  } catch {}
  return cachedConfig;
}

export async function syncSchoolConfigFromServer(): Promise<SchoolProfileConfig> {
  try {
    const res = await fetch(`/api/school-config?_t=${Date.now()}`, {
      headers: { 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const data = await res.json();
      const serverCfg = data?.config || data;
      if (serverCfg && typeof serverCfg === 'object' && serverCfg.schoolName) {
        if (typeof window !== 'undefined') {
          (window as any).__SCHOOL_CONFIG__ = serverCfg;
        }
        const localOv = readLocalOverride();
        const serverTs = serverCfg.updatedAt ? Date.parse(String(serverCfg.updatedAt)) || 0 : 0;
        const localTs = localOv?.updatedAt ? Date.parse(String(localOv.updatedAt)) || 0 : 0;
        cachedConfig =
          serverTs > 0 && serverTs >= localTs
            ? mergeConfig(buildEnvDefaults(), serverCfg)
            : mergeConfig(buildEnvDefaults(), serverCfg, localOv);
        applyDocumentBranding(cachedConfig);
        try {
          window.dispatchEvent(new CustomEvent(SCHOOL_CONFIG_UPDATED_EVENT, { detail: cachedConfig }));
        } catch {}
      }
    }
  } catch {}
  return cachedConfig;
}

export async function saveSchoolConfigToServer(
  patch: Partial<SchoolProfileConfig>,
  updatedBy = 'Manager'
): Promise<SchoolProfileConfig> {
  const nextLocal = saveLocalSchoolConfigOverride({ ...patch, updatedBy });
  try {
    const res = await fetch('/api/school-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...nextLocal, updatedBy }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.config) {
        if (typeof window !== 'undefined') {
          (window as any).__SCHOOL_CONFIG__ = data.config;
        }
        cachedConfig = mergeConfig(buildEnvDefaults(), data.config, readLocalOverride());
        applyDocumentBranding(cachedConfig);
        try {
          window.dispatchEvent(new CustomEvent(SCHOOL_CONFIG_UPDATED_EVENT, { detail: cachedConfig }));
        } catch {}
      }
    }
  } catch {}
  return cachedConfig;
}

export function getCampusQrPrefix(cfg: SchoolProfileConfig = cachedConfig): string {
  return `${sanitizeCode(cfg.schoolCode, 'EVS')}-CAMPUS-ATTENDANCE`;
}

export function getStudentQrPrefix(cfg: SchoolProfileConfig = cachedConfig): string {
  return `${sanitizeCode(cfg.schoolCode, 'EVS')}-STUDENT:`;
}

export function matchesCampusAttendanceQr(raw: string, cfg: SchoolProfileConfig = cachedConfig): boolean {
  const clean = String(raw || '').trim().toUpperCase();
  if (!clean) return false;
  const code = sanitizeCode(cfg.schoolCode, 'EVS');
  if (clean.includes(`${code}-CAMPUS-ATTENDANCE`) || clean.includes('SCHOOL-CAMPUS-ATTENDANCE')) {
    return true;
  }
  // Legacy EVS QR compatibility when running as EVS
  if (!isCleanTemplateMode(cfg) && clean.includes('EVS-CAMPUS-ATTENDANCE')) {
    return true;
  }
  return false;
}

export function extractStudentIdFromQr(raw: string, cfg: SchoolProfileConfig = cachedConfig): string | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const code = sanitizeCode(cfg.schoolCode, 'EVS');
  const dynamicMatch = clean.match(new RegExp(`(?:${code}|EVS|SCHOOL)[-_]STUDENT:\\s*([a-zA-Z0-9_-]+)`, 'i'));
  if (dynamicMatch && dynamicMatch[1]) {
    return dynamicMatch[1].trim();
  }
  return null;
}

export function getScopedStorageKey(baseKey: string, cfg: SchoolProfileConfig = cachedConfig): string {
  const code = sanitizeCode(cfg.schoolCode, 'EVS').toLowerCase();
  return `${code}_${baseKey}`;
}
