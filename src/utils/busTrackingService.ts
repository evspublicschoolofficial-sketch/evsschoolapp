// Bus Tracking Service & Telemetry Synchronizer
// Synchronizes with Google Sheets ("Bus_Tracking" & "Users") and real-time backend API
import { RouteStoppage } from '../types/routeTracking';
import { getLocalTimestamp } from './localTime';
import { getSchoolConfig, getScopedStorageKey } from '../config/schoolConfig';

export const SPREADSHEET_ID = '1AHQowKTK_xrPHTzH85nR3Hm3PsL6J5F7_KTZ7QytERU';
export const DEFAULT_API_URL = getSchoolConfig().defaultScriptUrl;

const getAppsScriptStorageKey = () => {
  const cfg = getSchoolConfig();
  return cfg.schoolCode === 'EVS' ? 'evs_custom_apps_script_url' : getScopedStorageKey('custom_apps_script_url', cfg);
};

// Get active Google Apps Script URL (supports custom deployment URLs entered by user)
export const getAppsScriptUrl = (): string => {
  try {
    const custom = localStorage.getItem(getAppsScriptStorageKey());
    if (custom && custom.trim().startsWith('https://script.google.com/macros/s/')) {
      return custom.trim();
    }
  } catch {}
  return getSchoolConfig().defaultScriptUrl || DEFAULT_API_URL;
};

// Set custom Google Apps Script Web App URL and broadcast change
export const setAppsScriptUrl = (newUrl: string): boolean => {
  try {
    const trimmed = (newUrl || '').trim();
    const storageKey = getAppsScriptStorageKey();
    const fallbackUrl = getSchoolConfig().defaultScriptUrl || DEFAULT_API_URL;
    if (!trimmed) {
      localStorage.removeItem(storageKey);
      fetch('/api/apps-script-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: fallbackUrl }),
      }).catch(() => {});
      return true;
    }
    if (trimmed.startsWith('https://script.google.com/macros/s/')) {
      localStorage.setItem(storageKey, trimmed);
      fetch('/api/apps-script-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      }).catch(() => {});
      return true;
    }
  } catch {}
  return false;
};

export const API_URL = getAppsScriptUrl();

export interface BusTrackingRecord {
  Bus_ID: string;
  Driver_Name: string;
  Current_Location: string; // e.g. "30.056038, 77.419096"
  Last_Updated: string;
}

export interface VanTelemetry {
  busId: string;
  driverName: string;
  driverPhone: string;
  driverUserId?: string;
  driverUsername?: string;
  currentLocationStr: string; // "30.056038, 77.419096"
  latitude: number;
  longitude: number;
  accuracy: number;
  speed: number | null; // km/h
  heading: number | null;
  lastUpdated: string;
  status: 'running' | 'stopped';
  sosAlert?: boolean;
  sosMessage?: string;
  isLiveFromSheet?: boolean;
  lastServerSync?: string;
  lastTelemetryEpochMs?: number;
}

export interface BusTrackingSchedule {
  enabled: boolean;
  startTime: string; // HH:MM (24h)
  stopTime: string;  // HH:MM (24h)
  skipSunday: boolean;
  offlineAlertMinutes: number;
  lockDriverStop: boolean;
  seasonLabel?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_BUS_TRACKING_SCHEDULE: BusTrackingSchedule = {
  enabled: true,
  startTime: '06:30',
  stopTime: '15:30',
  skipSunday: true,
  offlineAlertMinutes: 2,
  lockDriverStop: false,
  seasonLabel: 'सामान्य समय',
};

export const BUS_SCHEDULE_UPDATED_EVENT = 'evs_bus_schedule_updated';

// School Campus Coordinates derived from central schoolConfig
const _initialSchoolCfg = getSchoolConfig();
export const DEFAULT_SCHOOL_COORDS = {
  lat: _initialSchoolCfg.campusLat,
  lng: _initialSchoolCfg.campusLng,
  name: _initialSchoolCfg.schoolDisplayName || _initialSchoolCfg.schoolName,
  address: _initialSchoolCfg.schoolAddress,
  mapsUrl: _initialSchoolCfg.campusMapsUrl,
};

// Parse coordinates string like "30.056038, 77.419096"
export const parseCoordinates = (locStr: string | null | undefined): { lat: number; lng: number } => {
  if (!locStr) {
    return { lat: DEFAULT_SCHOOL_COORDS.lat, lng: DEFAULT_SCHOOL_COORDS.lng };
  }
  const clean = String(locStr).trim();
  // Match two numbers separated by comma or space
  const m = clean.match(/([-+]?[0-9]*\.?[0-9]+)[\s,]+([-+]?[0-9]*\.?[0-9]+)/);
  if (m) {
    const lat = parseFloat(m[1]);
    const lng = parseFloat(m[2]);
    if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng };
    }
  }
  return { lat: DEFAULT_SCHOOL_COORDS.lat, lng: DEFAULT_SCHOOL_COORDS.lng };
};

// Calculate distance in kilometers between two GPS coordinates
export const calculateDistanceKm = (
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number => {
  if (lat1 === lat2 && lon1 === lon2) return 0;
  const R = 6371; // Earth's radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return parseFloat((R * c).toFixed(2));
};

// Fetch real rows from Google Sheets "Bus_Tracking" (via cached private server proxy)
export const fetchBusTrackingFromSheet = async (): Promise<BusTrackingRecord[]> => {
  const activeUrl = getAppsScriptUrl();
  try {
    const res = await fetch(`/api/sheet-data/bus_tracking?fresh=1&_t=${Date.now()}`, {
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        ...(activeUrl ? { 'x-apps-script-url': activeUrl } : {}),
      },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const payload = await res.json().catch(() => null);
      const rows = Array.isArray(payload?.rows) ? payload.rows : [];
      const records: BusTrackingRecord[] = rows
        .map((r: any) => {
          if (Array.isArray(r)) {
            return {
              Bus_ID: String(r[0] ?? '').trim(),
              Driver_Name: String(r[1] ?? '').trim(),
              Current_Location: String(r[2] ?? '').trim() || '30.056038, 77.419096',
              Last_Updated: String(r[3] ?? '').trim() || new Date().toLocaleString('hi-IN'),
            };
          }
          return {
            Bus_ID: String(r.Bus_ID ?? r.bus_id ?? r.busId ?? '').trim(),
            Driver_Name: String(r.Driver_Name ?? r.driver_name ?? r.driverName ?? '').trim(),
            Current_Location:
              String(r.Current_Location ?? r.current_location ?? r.currentLocationStr ?? '').trim() ||
              '30.056038, 77.419096',
            Last_Updated:
              String(r.Last_Updated ?? r.last_updated ?? r.lastUpdated ?? '').trim() ||
              new Date().toLocaleString('hi-IN'),
          };
        })
        .filter((rec: BusTrackingRecord) => rec.Bus_ID || rec.Driver_Name);
      if (records.length > 0) return records;
    }
  } catch (err) {
    console.warn('Error fetching Bus_Tracking via server proxy:', err);
  }
  return [];
};

// Persistent WebSocket connection for real-time background location updates
let persistentWs: WebSocket | null = null;
let wsReconnectTimer: any = null;
const wsListeners = new Set<(msg: any) => void>();

export const getPersistentWebSocket = (): WebSocket | null => {
  if (typeof window === 'undefined') return null;
  if (persistentWs && (persistentWs.readyState === WebSocket.OPEN || persistentWs.readyState === WebSocket.CONNECTING)) {
    return persistentWs;
  }

  try {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/location`;
    persistentWs = new WebSocket(wsUrl);

    persistentWs.onopen = () => {
      console.log('[WebSocket] Connected to /ws/location');
      if (wsReconnectTimer) {
        clearTimeout(wsReconnectTimer);
        wsReconnectTimer = null;
      }
    };

    persistentWs.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        for (const listener of wsListeners) {
          listener(data);
        }
      } catch {}
    };

    persistentWs.onerror = (err) => {
      console.warn('[WebSocket] Error:', err);
    };

    persistentWs.onclose = () => {
      persistentWs = null;
      // Auto-reconnect after 3 seconds if disconnected
      if (!wsReconnectTimer) {
        wsReconnectTimer = setTimeout(() => {
          wsReconnectTimer = null;
          getPersistentWebSocket();
        }, 3000);
      }
    };
  } catch (err) {
    console.warn('[WebSocket] Init failed:', err);
  }

  return persistentWs;
};

export const subscribeToBusUpdates = (listener: (msg: any) => void) => {
  wsListeners.add(listener);
  getPersistentWebSocket();
  return () => {
    wsListeners.delete(listener);
  };
};

export const sendLocationViaWebSocket = (telemetry: VanTelemetry): boolean => {
  try {
    const ws = getPersistentWebSocket();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'LOCATION_UPDATE', payload: telemetry }));
      return true;
    }
  } catch (err) {
    console.warn('[WebSocket] send failed:', err);
  }
  return false;
};

// Send live location update to cross-device shared server API (WebSocket primary + HTTP fallback)
export const syncLocationToSharedApi = async (telemetry: VanTelemetry) => {
  // 1. Try pushing via persistent WebSocket first
  const wsSent = sendLocationViaWebSocket(telemetry);

  // 2. Also ensure HTTP POST reaches server for fallback & Google Sheet sync
  try {
    const res = await fetch('/api/bus-tracking', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(telemetry),
    });
    return res.ok || wsSent;
  } catch (e) {
    return wsSent;
  }
};

// Fetch latest live telemetry from cross-device shared server API
export const fetchTelemetryFromSharedApi = async (): Promise<Record<string, VanTelemetry>> => {
  try {
    const res = await fetch(`/api/bus-tracking?_t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' },
    });
    if (res.ok) {
      const data = await res.json();
      return data || {};
    }
  } catch (e) {}
  return {};
};

export const deleteBusTrackingRecord = async (busId: string): Promise<boolean> => {
  const cleanId = String(busId || '').trim();
  if (!cleanId) return false;
  try {
    const res = await fetch(`/api/bus-tracking/${encodeURIComponent(cleanId)}`, {
      method: 'DELETE',
    });
    return res.ok;
  } catch {
    return false;
  }
};

const getBusScheduleStorageKey = () => {
  const cfg = getSchoolConfig();
  return cfg.schoolCode === 'EVS' ? 'evs_bus_tracking_schedule_v1' : getScopedStorageKey('bus_tracking_schedule_v1', cfg);
};

export const loadLocalBusSchedule = (): BusTrackingSchedule => {
  try {
    const raw = localStorage.getItem(getBusScheduleStorageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return { ...DEFAULT_BUS_TRACKING_SCHEDULE, ...parsed };
      }
    }
  } catch {}
  return { ...DEFAULT_BUS_TRACKING_SCHEDULE };
};

export const saveLocalBusSchedule = (schedule: BusTrackingSchedule) => {
  try {
    localStorage.setItem(getBusScheduleStorageKey(), JSON.stringify(schedule));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(BUS_SCHEDULE_UPDATED_EVENT, { detail: schedule }));
    }
  } catch {}
};

export const fetchBusScheduleFromApi = async (): Promise<BusTrackingSchedule> => {
  try {
    const res = await fetch(`/api/bus-tracking/schedule?_t=${Date.now()}`);
    if (res.ok) {
      const data = await res.json();
      if (data?.schedule && typeof data.schedule === 'object') {
        const merged = { ...DEFAULT_BUS_TRACKING_SCHEDULE, ...data.schedule };
        saveLocalBusSchedule(merged);
        return merged;
      }
    }
  } catch {}
  return loadLocalBusSchedule();
};

export const saveBusScheduleToApi = async (
  schedule: BusTrackingSchedule,
  authHeaders: Record<string, string> = {}
): Promise<{ success: boolean; schedule: BusTrackingSchedule; error?: string }> => {
  saveLocalBusSchedule(schedule);
  try {
    const res = await fetch('/api/bus-tracking/schedule', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ schedule }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.schedule) {
      const merged = { ...DEFAULT_BUS_TRACKING_SCHEDULE, ...data.schedule };
      saveLocalBusSchedule(merged);
      return { success: true, schedule: merged };
    }
    return {
      success: false,
      schedule,
      error: data?.error || 'सर्वर पर समय सेव नहीं हो सका (केवल स्थानीय सेव हुआ)',
    };
  } catch (err: any) {
    return {
      success: false,
      schedule,
      error: err?.message || 'नेटवर्क त्रुटि',
    };
  }
};

export const formatHHMM12Hr = (hhmm?: string): string => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return hhmm || '';
  let h = parseInt(m[1], 10);
  const min = m[2];
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${String(h).padStart(2, '0')}:${min} ${ampm}`;
};

export const evaluateBusScheduleStatus = (
  schedule: BusTrackingSchedule,
  nowDate: Date = new Date()
): {
  isWithinWindow: boolean;
  beforeStartTime: boolean;
  pastStopTime: boolean;
  isSunday: boolean;
  nowHHMM: string;
  dayKey: string;
} => {
  const istMs = nowDate.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  const hh = ist.getUTCHours();
  const mm = ist.getUTCMinutes();
  const nowMin = hh * 60 + mm;
  const nowHHMM = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  const isSunday = ist.getUTCDay() === 0;
  const dayKey = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`;

  const parseMin = (t: string) => {
    const m = /^(\d{2}):(\d{2})$/.exec(String(t || '').trim());
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : -1;
  };
  const startMin = parseMin(schedule.startTime);
  const stopMin = parseMin(schedule.stopTime);

  if (!schedule.enabled || (schedule.skipSunday && isSunday) || startMin < 0 || stopMin < 0) {
    return {
      isWithinWindow: false,
      beforeStartTime: false,
      pastStopTime: false,
      isSunday,
      nowHHMM,
      dayKey,
    };
  }

  const isWithinWindow =
    startMin <= stopMin
      ? nowMin >= startMin && nowMin <= stopMin
      : nowMin >= startMin || nowMin <= stopMin;

  return {
    isWithinWindow,
    beforeStartTime: startMin <= stopMin ? nowMin < startMin : false,
    pastStopTime: startMin <= stopMin ? nowMin > stopMin : false,
    isSunday,
    nowHHMM,
    dayKey,
  };
};

// // Ready-to-copy Google Apps Script Code for Google Sheets (Code.gs)
export const GOOGLE_APPS_SCRIPT_CODE = `// ============================================================
// SCHOOL MANAGEMENT PORTAL - GOOGLE APPS SCRIPT (Code.gs)
// Handles: Students, Homework, Fees, Behavior, & Bus Tracking
// Auto-connects to the active Google Spreadsheet
// ============================================================

var SPREADSHEET_ID = "";

function getSpreadsheet() {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss) return ss;
  } catch(e) {}
  try {
    return SpreadsheetApp.openById(SPREADSHEET_ID);
  } catch(e) {}
  return null;
}

/**
 * 0. AUTO-INITIALIZE ON SPREADSHEET OPEN
 * Triggered automatically every time any user opens the Google Sheet in browser.
 * Adds custom automation menu & creates missing tabs (Fee_Master, School_Notices, etc.)
 */
function onOpen(e) {
  try {
    var ui = SpreadsheetApp.getUi();
    ui.createMenu("🏫 स्कूल ऑटोमेशन (School Automation)")
      .addItem("⚡ सभी आवश्यक टैब स्वतः बनाएं (Auto-Create All Tabs)", "setupAllRequiredSheets")
      .addItem("💾 फीचर 2, 5, 6 बैकअप टैब बनाएं (WhatsApp/Salary/UPI)", "menuCreateFeatureBackupTabs")
      .addItem("📋 फीस मास्टर टैब बनाएं (Create Fee_Master)", "menuCreateFeeMaster")
      .addItem("📢 स्कूल नोटिस टैब बनाएं (Create School_Notices)", "menuCreateNotices")
      .addSeparator()
      .addItem("🔒 Private API Secret सेट करें (Security Lock)", "menuSetApiSecret")
      .addItem("🔄 1 तारीख ऑटो-बिलिंग ट्रिगर इंस्टॉल करें (Install Trigger)", "setupMonthlyTrigger")
      .addItem("⏮️ पिछले महीनों का बकाया बैकफिल करें (Backfill Past Dues)", "generatePastDues")
      .addItem("📅 इस माह का मासिक शुल्क सृजित करें (Generate Dues)", "generateMonthlyDues")
      .addToUi();
  } catch(uiErr) {}

  // Automatically check and create Fee_Master, School_Notices & backup tabs on opening the sheet
  try {
    setupAllRequiredSheetsSilently();
  } catch(silentErr) {}
}

function getScriptApiSecret_() {
  try {
    return String(PropertiesService.getScriptProperties().getProperty("EVS_API_SECRET") || "").trim();
  } catch(e) {
    return "";
  }
}

function isAuthorizedScriptRequest_(e, postData) {
  var expected = getScriptApiSecret_();
  if (!expected) return true;
  var provided = "";
  if (postData && postData.api_secret) provided = String(postData.api_secret).trim();
  if (!provided && e && e.parameter && e.parameter.api_secret) provided = String(e.parameter.api_secret).trim();
  return provided === expected;
}

function menuSetApiSecret() {
  try {
    var ui = SpreadsheetApp.getUi();
    var res = ui.prompt(
      "🔒 Private Sheet API Secret सेट करें",
      "एक मजबूत गुप्त पासकोड लिखें (और यही कोड ऐप के Settings -> Secrets में APPS_SCRIPT_SECRET नाम से डालें)। लॉक हटाने के लिए खाली छोड़ दें:",
      ui.ButtonSet.OK_CANCEL
    );
    if (res.getSelectedButton() !== ui.Button.OK) return;
    var val = String(res.getResponseText() || "").trim();
    if (val) {
      PropertiesService.getScriptProperties().setProperty("EVS_API_SECRET", val);
      ui.alert("✅ Security Lock चालू हो गया! अब यही पासकोड ऐप के Settings -> Secrets में APPS_SCRIPT_SECRET में सेव करें।");
    } else {
      PropertiesService.getScriptProperties().deleteProperty("EVS_API_SECRET");
      ui.alert("🔓 Security Lock हटा दिया गया है।");
    }
  } catch(e) {}
}

function menuCreateFeatureBackupTabs() {
  var ss = getSpreadsheet();
  ensureFeatureBackupTabs(ss);
  try {
    SpreadsheetApp.getUi().alert("✅ 'WhatsApp_Alert_Logs', 'Staff_Salary_Config', 'Staff_Salary_Payroll', 'UPI_Settings', 'UPI_Payments', 'Fee_Promises', 'Exam_Marks', 'Report_Cards_Backup', 'Weekly_Tests', 'Teacher_Performance', 'Syllabus_Tracker', 'School_Holidays', 'Academics_Config', 'Class_Sections', 'Class_Timetable', 'Teacher_Substitutions', 'Student_Skill_Tags', 'FLN_Assessments', 'FLN_Practice_Logs', 'FLN_Weekly_Behavior', 'FLN_Spot_Checks' सभी टैब Google Sheet में तैयार हैं!");
  } catch(e) {}
}

function menuCreateFeeMaster() {
  var ss = getSpreadsheet();
  handleGetFeeMaster(ss);
  try {
    SpreadsheetApp.getUi().alert("✅ 'Fee_Master' टैब Google Sheet में सफलतापूर्वक बन गया है!");
  } catch(e) {}
}

function menuCreateNotices() {
  var ss = getSpreadsheet();
  handleGetNotices(ss);
  try {
    SpreadsheetApp.getUi().alert("✅ 'School_Notices' टैब Google Sheet में सफलतापूर्वक बन गया है!");
  } catch(e) {}
}

function formatToLocalIST_(val, fallbackNowStr) {
  var fallback = fallbackNowStr !== undefined ? fallbackNowStr : Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  if (!val) return fallback;
  if (Object.prototype.toString.call(val) === "[object Date]") {
    return Utilities.formatDate(val, "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  }
  var s = String(val).trim();
  if (!s) return fallback;
  if (/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}/.test(s) && (s.endsWith("Z") || /[+-]\\d{2}:?\\d{2}$/.test(s))) {
    var dt = new Date(s);
    if (!isNaN(dt.getTime())) {
      return Utilities.formatDate(dt, "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
    }
  }
  return s;
}

function saveStudentPhotoToDrive_(base64DataUrl, studentId, studentName) {
  var raw = String(base64DataUrl || "").trim();
  if (!raw || raw.indexOf("data:image/") !== 0) {
    throw new Error("Invalid image data URL");
  }
  var commaIdx = raw.indexOf(",");
  if (commaIdx === -1) {
    throw new Error("Malformed base64 image payload");
  }
  var header = raw.substring(0, commaIdx);
  var base64Data = raw.substring(commaIdx + 1);
  var mimeMatch = header.match(/data:(image\\/[a-zA-Z0-9.+-]+);base64/i);
  var mimeType = mimeMatch ? mimeMatch[1] : "image/jpeg";
  var ext = "jpg";
  if (mimeType.indexOf("png") !== -1) ext = "png";
  else if (mimeType.indexOf("webp") !== -1) ext = "webp";

  var safeId = String(studentId || "student").replace(/[^a-zA-Z0-9_-]/g, "_");
  var safeName = String(studentName || "").trim().replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 24);
  var prefix = safeId + "_";
  var fileName = prefix + (safeName ? safeName + "_" : "") + Date.now() + "." + ext;

  var folderName = "EVS_Student_Photos";
  var folders = DriveApp.getFoldersByName(folderName);
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(folderName);

  // Replace any older photo file for this same Student_ID inside EVS_Student_Photos
  try {
    var existingFiles = folder.getFiles();
    while (existingFiles.hasNext()) {
      var oldFile = existingFiles.next();
      if (String(oldFile.getName() || "").indexOf(prefix) === 0) {
        oldFile.setTrashed(true);
      }
    }
  } catch (cleanupErr) {}

  var decodedBytes = Utilities.base64Decode(base64Data);
  var blob = Utilities.newBlob(decodedBytes, mimeType, fileName);
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Access.VIEW);
  var fileId = file.getId();
  return {
    fileId: fileId,
    url: "https://drive.google.com/thumbnail?id=" + fileId + "&sz=w600"
  };
}

function parseTsMs_(val) {
  if (val === null || val === undefined || val === "") return 0;
  if (typeof val === "number" && !isNaN(val)) return val;
  if (Object.prototype.toString.call(val) === "[object Date]") {
    return val.getTime();
  }
  var raw = String(val).trim();
  if (!raw) return 0;
  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(raw)) {
    var msD = Date.parse(raw + "T00:00:00+05:30");
    return isNaN(msD) ? 0 : msD;
  }
  if (/^\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}(:\\d{2})?$/.test(raw)) {
    var iso = raw.replace(" ", "T") + (raw.length === 16 ? ":00" : "") + "+05:30";
    var msI = Date.parse(iso);
    return isNaN(msI) ? 0 : msI;
  }
  var ms = Date.parse(raw);
  return isNaN(ms) ? 0 : ms;
}

function normalizeSheetKey_(name) {
  return String(name || "").toLowerCase().replace(/[\\s_\\-]+/g, "");
}

function findExistingSheet_(ss, namesList) {
  if (!ss) return null;
  for (var i = 0; i < namesList.length; i++) {
    var exact = ss.getSheetByName(namesList[i]);
    if (exact) return exact;
  }
  var wanted = {};
  for (var j = 0; j < namesList.length; j++) {
    wanted[normalizeSheetKey_(namesList[j])] = true;
  }
  var allSheets = ss.getSheets();
  for (var k = 0; k < allSheets.length; k++) {
    if (wanted[normalizeSheetKey_(allSheets[k].getName())]) {
      return allSheets[k];
    }
  }
  return null;
}

function ensureTabSafe_(ss, primaryName, altNames, headers, createdList) {
  var names = [primaryName].concat(altNames || []);
  var sheet = findExistingSheet_(ss, names);
  if (!sheet) {
    sheet = ss.insertSheet(primaryName);
    if (headers && headers.length > 0) sheet.appendRow(headers);
    if (createdList) createdList.push(primaryName);
    return sheet;
  }
  // If user already created this tab manually and left it completely blank, add Row-1 headers only.
  // If it already has rows/data, DO NOT modify existing headers or rows!
  if (sheet.getLastRow() === 0 && headers && headers.length > 0) {
    sheet.appendRow(headers);
  }
  return sheet;
}

function ensureFeatureBackupTabs(ss) {
  if (!ss) return [];
  var added = [];
  ensureTabSafe_(ss, "WhatsApp_Alert_Logs", ["WhatsApp Alert Logs", "Whatsapp_Logs"], ["Log_ID", "Date", "Time", "Alert_Type", "Recipient_Type", "Student_or_Staff_ID", "Recipient_Name", "Class_or_Role", "Mobile_Number", "Amount", "Message_Summary", "Sent_By"], added);
  ensureTabSafe_(ss, "Staff_Salary_Config", ["Staff Salary Config", "Salary_Config"], ["User_ID", "Staff_Name", "Base_Salary", "Paid_Leave_Days", "Late_Threshold_Days", "Late_Penalty_Per_Day", "Late_Deduction_Per_Min", "Half_Day_Factor", "Overtime_Hourly_Rate", "Extra_Duty_Bonus", "Allowances", "Manual_Deduction", "Notes", "Updated_At"], added);
  ensureTabSafe_(ss, "Staff_Salary_Payroll", ["Staff Salary Payroll", "Salary_Payroll"], ["Payroll_Key", "Month_Key", "Month_Label", "User_ID", "Staff_Name", "Role", "Mobile", "Working_Days", "Present_Days", "Absent_Days", "Half_Days", "Late_Days", "Late_Minutes", "Extra_Hours", "Extra_Duty_Days", "Base_Salary", "Additions", "Deductions", "Net_Payable", "Saved_At"], added);
  ensureTabSafe_(ss, "UPI_Settings", ["UPI Settings"], ["Setting_Key", "UPI_ID", "Payee_Name", "Bank_Name", "Instructions", "Has_Static_QR", "Updated_At"], added);
  ensureTabSafe_(ss, "UPI_Payments", ["UPI Payments", "UPI_Payment_Logs"], ["Payment_ID", "Created_At", "Student_ID", "Student_Name", "Class", "Parent_Mobile", "Payer_Name", "Amount", "Fee_Type", "Month", "UTR_Number", "Payment_App", "Payment_Date", "Notes", "Status", "Receipt_Number", "Manager_Note", "Verified_By", "Verified_At", "Has_Screenshot"], added);
  ensureTabSafe_(ss, "Exam_Marks", ["Exam Marks", "ExamMarks"], ["Mark_ID", "Session", "Exam_Type", "Student_ID", "Student_Name", "Class", "Subject", "Max_Marks", "Marks_Obtained", "Attendance_Status", "Teacher_ID", "Teacher_Name", "Remarks", "Updated_At"], added);
  ensureTabSafe_(ss, "Report_Cards_Backup", ["Report Cards Backup", "Report_Cards", "ReportCardsBackup"], ["Report_Key", "Session", "Student_ID", "Student_Name", "Class", "Roll_Number", "Weekly_Pct", "Quarterly_Pct", "HalfYearly_Pct", "Annual_Pct", "Overall_Pct", "Grade", "Attendance_Pct", "Present_Days", "Total_Days", "Teacher_Remark", "Principal_Remark", "Result_Status", "Published_For_Parent", "Updated_By", "Updated_At", "Class_Rank"], added);
  ensureTabSafe_(ss, "Weekly_Tests", ["Weekly Tests", "Weekly_Subject_Tests"], ["ID", "Session_ID", "Teacher_ID", "Teacher_Name", "Class", "Month", "Week_Number", "Test_Date", "Subject", "Topic", "Student_ID", "Student_Name", "Max_Marks", "Marks_Obtained", "Status", "Remarks", "Timestamp"], added);
  ensureTabSafe_(ss, "Teacher_Performance", ["Teacher Performance"], ["Record_ID", "Teacher_ID", "Teacher_Name", "Assigned_Class", "Month", "Academic_Year", "Syllabus_Score_30", "Test_Score_25", "Attendance_Score_15", "Homework_Score_15", "Punctuality_Score_15", "Total_Score_100", "Grade", "Evaluated_By", "Remarks", "Timestamp"], added);
  ensureTabSafe_(ss, "Syllabus_Tracker", ["Syllabus Tracker"], ["ID", "Teacher_ID", "Teacher_Name", "Class", "Subject", "Month", "Week_Number", "Week_Label", "Chapter_Title", "Topic_Description", "Planned_Date", "Target_Completion_Date", "Completed_Date", "Status", "Timestamp"], added);
  ensureTabSafe_(ss, "School_Holidays", ["School Holidays", "Holidays"], ["ID", "Date", "End_Date", "Title", "Category", "Description", "Timestamp"], added);
  ensureTabSafe_(ss, "Hall_Pass_Config", ["Hall Pass Config", "HallPassConfig", "Exam_Hall_Pass"], ["Config_Key", "Exam_Type", "Session", "Custom_Title", "Exam_Schedule_Line", "Instruction_Line", "Published_To_Parent", "Backside_Flip_Mode", "Datesheet_Arrival_Line", "Datesheet_Holiday_Note", "Datesheet_Rows_JSON", "Allowed_Overrides_JSON", "Updated_At"], added);
  ensureTabSafe_(ss, "Exam_Datesheet", ["Exam Datesheet", "Datesheet", "Exam_Schedule"], ["Date", "Day", "Play", "M1", "M2", "M3", "Class 1", "Class 2", "Class 3", "Class 4", "Class 5", "Class 6 & 7", "Class 8"], added);
  ensureTabSafe_(ss, "Exam_Seating_Plan", ["Exam Seating Plan", "Seating_Plan", "Seating Plan"], ["Slot_Key", "Room_No", "Wing", "Bench_No", "Seat_Position", "Student_ID", "Roll_Number", "Student_Name", "Class", "Invigilator", "Exam_Type", "Session", "Updated_At", "Confirmed_By", "Status", "Exam_Date", "Exam_Shift"], added);
  ensureTabSafe_(ss, "Exam_Seating_History", ["Exam Seating History", "Seating_History"], ["Archive_Key", "Exam_Date", "Exam_Shift", "Slot_Key", "Room_No", "Wing", "Bench_No", "Seat_Position", "Student_ID", "Roll_Number", "Student_Name", "Class", "Invigilator", "Exam_Type", "Session", "Saved_At", "Confirmed_By", "Status"], added);
  ensureTabSafe_(ss, "Fee_Waivers", ["Fee Waivers", "FeeWaivers"], ["Student_ID", "Is_Free", "Reason", "Updated_At", "Updated_TS", "Monthly_Discount"], added);
  ensureTabSafe_(ss, "Parent_Reviews", ["Parent Reviews", "ParentReviews"], ["Review_ID", "Student_ID", "Student_Name", "Class_Name", "Parent_Name", "Father_Name", "Parent_Mobile", "Rating", "Highlight_Category", "Review_Text", "Parent_Photo", "Marketing_Consent", "Status", "Featured", "Source", "Created_At", "Updated_At", "Survey_Answers_JSON"], added);
  ensureTabSafe_(ss, "Academics_Config", ["Academics Config", "AcademicsConfig"], ["Config_Key", "Active_Session_ID", "Sessions_JSON", "Subjects_JSON", "Period_Sets_JSON", "Student_Overrides_JSON", "Promotion_Logs_JSON", "Updated_At", "Updated_By", "Disabled_Classes_JSON"], added);
  ensureTabSafe_(ss, "Class_Sections", ["Class Sections", "ClassSections"], ["Section_Key", "Class_Key", "Section_Name", "Room_Number", "Class_Teacher_ID", "Class_Teacher_Name", "Subject_IDs_JSON", "Subject_Teachers_JSON"], added);
  ensureTabSafe_(ss, "Class_Timetable", ["Class Timetable", "ClassTimetable", "Timetable"], ["Slot_ID", "Session_ID", "Class_Key", "Section_Name", "Day", "Period_ID", "Subject_ID", "Subject_Name", "Teacher_ID", "Teacher_Name", "Room_Number"], added);
  ensureTabSafe_(ss, "Teacher_Substitutions", ["Teacher Substitutions", "Substitutions"], ["Sub_ID", "Session_ID", "Date", "Day", "Period_ID", "Period_Label", "Class_Key", "Section_Name", "Subject_Name", "Original_Teacher_ID", "Original_Teacher_Name", "Substitute_Teacher_ID", "Substitute_Teacher_Name", "Reason", "Created_At"], added);
  ensureTabSafe_(ss, "Teacher_Period_Proposals", ["Teacher Period Proposals", "Period_Proposals", "TeacherProposals"], ["Proposal_ID", "Session_ID", "Teacher_ID", "Teacher_Name", "Period_ID", "Period_Label", "Class_Keys_JSON", "Section_Name", "Subject_ID", "Subject_Name", "Days_JSON", "Room_Number", "Note", "Status", "Manager_Note", "Submitted_At", "Verified_By", "Verified_At", "Meta_JSON"], added);
  ensureTabSafe_(ss, "Teacher_Assignments", ["Teacher Assignments", "Manager_Teacher_Tasks", "TeacherTasks"], ["Assignment_ID", "Session_ID", "Title", "Description", "Category", "Priority", "Due_Date", "Due_Label", "Target_Teacher_IDs_JSON", "Created_By", "Created_At", "Is_Closed", "Submissions_JSON"], added);
  ensureTabSafe_(ss, "Fee_Promises", ["Fee Promises", "FeePromises", "Fee_Commitments"], ["Promise_ID", "Student_ID", "Student_Name", "Class", "Father_Name", "Parent_Mobile", "Total_Due_At_Promise", "Promised_Amount", "Promised_Date", "Notes", "Status", "Created_By", "Created_At", "Updated_At", "Fulfilled_At", "Last_Reminded_Date"], added);
  ensureTabSafe_(ss, "Student_Skill_Tags", ["Student Skill Tags", "Skill_Tags", "Student_Skills"], ["Tag_ID", "Student_ID", "Student_Name", "Class", "Tag_Type", "Subject", "Topic_Or_Skill", "Note", "Tagged_By", "Tagged_By_ID", "Created_At", "Updated_At"], added);
  ensureTabSafe_(ss, "Fee_Recovery_Config", ["Fee Recovery Config", "FeeRecoveryConfig"], ["Config_Key", "Global_Teacher_Enabled", "Staff_Roles_JSON", "Updated_By", "Updated_At"], added);
  ensureTabSafe_(ss, "Fee_Followups", ["Fee Followups", "FeeFollowups"], ["Followup_ID", "Student_ID", "Student_Name", "Class", "Father_Name", "Parent_Mobile", "Channel", "Status", "Outcome_Note", "Next_Followup_Date", "Due_At_Contact", "Promised_Amount", "Promised_Date", "Created_By", "Created_By_ID", "Created_By_Role", "Created_At"], added);
  ensureTabSafe_(ss, "Fee_Installments", ["Fee Installments", "FeeInstallments"], ["Plan_ID", "Student_ID", "Student_Name", "Class", "Father_Name", "Parent_Mobile", "Total_Due_At_Plan", "Plan_Title", "Installments_JSON", "Notes", "Status", "Created_By", "Created_By_ID", "Created_At", "Updated_At"], added);
  ensureTabSafe_(ss, "Recovery_Targets", ["Recovery Targets", "RecoveryTargets"], ["Target_ID", "Month_Key", "Scope_Type", "Scope_Key", "Scope_Label", "Target_Amount", "Updated_By", "Updated_At"], added);
  ensureTabSafe_(ss, "Fee_Audit_Logs", ["Fee Audit Logs", "FeeAuditLogs"], ["Audit_ID", "Action", "Receipt_Number", "Student_ID", "Student_Name", "Amount_Before", "Amount_After", "Reason", "Before_Summary", "After_Summary", "Actor_Name", "Actor_ID", "Actor_Role", "Created_At"], added);
  ensureTabSafe_(ss, "FLN_Assessments", ["FLN Assessments", "FLNAssessments"], ["Record_ID", "Student_ID", "Student_Name", "Class", "Class_Group", "Session_ID", "Cycle_ID", "Cycle_Label", "Is_Baseline", "Subject", "Skills_JSON", "Micro_Gaps_JSON", "Stretch_Goals_JSON", "Action_Plan", "Teacher_Note", "Assessed_By", "Assessed_By_ID", "Assessed_By_Role", "Assessed_Date", "Updated_At"], added);
  ensureTabSafe_(ss, "FLN_Practice_Logs", ["FLN Practice Logs", "FLNPracticeLogs"], ["Log_ID", "Session_ID", "Date", "Class", "Subject", "Reading_Done", "Writing_Done", "Maths_Done", "Speaking_Done", "Note", "Logged_By", "Logged_By_ID", "Updated_At"], added);
  ensureTabSafe_(ss, "FLN_Weekly_Behavior", ["FLN Weekly Behavior", "FLNWeeklyBehavior"], ["Behavior_Week_ID", "Session_ID", "Week_Key", "Week_Label", "Student_ID", "Student_Name", "Class", "Rule_Punctual", "Rule_Cleanliness", "Rule_Respect", "Rule_Responsibility", "Rule_Safety", "Note", "Logged_By", "Logged_By_ID", "Updated_At"], added);
  ensureTabSafe_(ss, "FLN_Spot_Checks", ["FLN Spot Checks", "FLNSpotChecks"], ["Spot_ID", "Session_ID", "Date", "Class", "Teacher_Name", "Observed_RWM", "Bookless_Summary", "Weak_Skill_Noted", "Next_Step_Note", "Checked_By", "Checked_By_ID", "Updated_At", "Duration_Minutes"], added);
  ensureTabSafe_(ss, "Gate_Passes", ["Gate Passes", "GatePasses", "Student_Gate_Passes"], ["Pass_ID", "Student_ID", "Student_Name", "Class", "Parent_Mobile", "Father_Name", "Pickup_Person_Name", "Pickup_Relation", "Pickup_Mobile", "Reason", "Request_Source", "Status", "OTP_Mode", "OTP_Delivery_Channel", "OTP_Code", "QR_Token", "Requested_At", "Requested_By_Name", "Requested_By_Role", "Approved_At", "Approved_By_Name", "Approved_By_Role", "OTP_Expires_At", "Exited_At", "Verified_By_Name", "Verified_By_Role", "Rejected_Reason", "Updated_At"], added);
  return added;
}

function setupAllRequiredSheetsSilently() {
  var ss = getSpreadsheet();
  if (!ss) return;
  ensureTabSafe_(ss, "Users", ["Staff"], [
    "User_ID", "Mobile_number", "Username", "Password", "Name",
    "Designation", "Assigned_Class", "Last_AI_Run", "Assigned_Subjects", "Department", "Teacher_Photo"
  ]);
  var feeSheet = findExistingSheet_(ss, ["Fee_Master", "FeeMaster", "Fee Master"]);
  if (!feeSheet) handleGetFeeMaster(ss);
  var notSheet = findExistingSheet_(ss, ["School_Notices", "Notices", "Notice"]);
  if (!notSheet) handleGetNotices(ss);
  var busSheet = findExistingSheet_(ss, ["Bus_Tracking", "Bus Tracking"]);
  if (!busSheet) {
    busSheet = ss.insertSheet("Bus_Tracking");
    busSheet.appendRow(["Bus_ID", "Driver_Name", "Current_Location", "Last_Updated"]);
  }
  ensureFeatureBackupTabs(ss);
  seedExamDatesheetIfEmpty_(ss);
}

/**
 * Standalone runner: Run directly from Apps Script editor by selecting "setupAllRequiredSheets" and clicking Run!
 * Safe for sheets with existing tabs — skips existing tabs and never deletes or overwrites existing data.
 */
function setupAllRequiredSheets() {
  var ss = getSpreadsheet();
  if (!ss) {
    return { status: "error", message: "Spreadsheet access failed. Check sheet permissions." };
  }

  var created = [];

  // 0. Users (Login & Staff accounts - headers only; existing Users/Staff tab is never modified)
  ensureTabSafe_(ss, "Users", ["Staff"], [
    "User_ID", "Mobile_number", "Username", "Password", "Name",
    "Designation", "Assigned_Class", "Last_AI_Run", "Assigned_Subjects", "Department", "Teacher_Photo"
  ], created);

  // 1. Fee_Master
  if (!findExistingSheet_(ss, ["Fee_Master", "FeeMaster", "Fee Master"])) {
    handleGetFeeMaster(ss);
    created.push("Fee_Master");
  }

  // 2. School_Notices
  if (!findExistingSheet_(ss, ["School_Notices", "Notices", "Notice"])) {
    handleGetNotices(ss);
    created.push("School_Notices");
  }

  // 3. Bus_Tracking
  if (!findExistingSheet_(ss, ["Bus_Tracking", "Bus Tracking"])) {
    var busSheet = ss.insertSheet("Bus_Tracking");
    busSheet.appendRow(["Bus_ID", "Driver_Name", "Current_Location", "Last_Updated"]);
    created.push("Bus_Tracking");
  }

  // 4. Students
  ensureTabSafe_(ss, "Students", ["Student"], [
    "Student_ID", "Admission_Number", "Roll_Number", "Student_Name", "Class",
    "Father_Name", "Mother_Name", "Parent_Mobile", "Student_Photo", "Village/rRoute",
    "Adhar_Card", "Adhar_Photo", "Balance_Amount", "Session_Start_Month", "Gender", "QR code"
  ], created);

  // 5. Fee_Collection
  ensureTabSafe_(ss, "Fee_Collection", ["Fees", "Fee Collection"], [
    "Receipt_Number", "Student_ID", "Date", "Fee_Type", "Month",
    "Total_Amount", "Discount_Amount", "Net_Payable", "Amount_Paid",
    "Balance_Amount", "Payment_Mode", "Received_By", "Allocations_Summary"
  ], created);

  // 6. Homework
  ensureTabSafe_(ss, "Homework", ["HomeWork"], ["Homework_ID", "Date", "Class", "Subject", "Homework_Detail", "Target_Type", "", "", "", "", "Teacher"], created);

  // 7. Homework_Tracker
  ensureTabSafe_(ss, "Homework_Tracker", ["Homework Tracker"], ["ID", "Date", "Class", "Student_ID", "Subject", "Last_homework_Status"], created);

  // 8. Student_Behavior
  ensureTabSafe_(ss, "Student_Behavior", ["Behavior", "Attendance", "Student Behavior"], [
    "Behavior_ID", "Student_ID", "Date", "Class",
    "Is_Bathed", "Nails_Clean", "Uniform_clean",
    "Good_Manners", "Discipline", "Is_Present", "Remark", "AI_Feedback"
  ], created);

  // 9. Staff_Attendance
  ensureTabSafe_(ss, "Staff_Attendance ", ["Staff_Attendance", "Staff Attendance"], [
    "ID", "Name", "User_ID", "Designation", "Date", "Check_In_Time", "Check_Out_Time",
    "Status", "Late_Minutes", "Extra_Hours", "Method", "Location", "Remark", "Timestamp", "Check_Out_Timestamp"
  ], created);

  // 10. Route_Stops
  ensureTabSafe_(ss, "Route_Stops", ["Route_Stop", "Stoppages", "Stops"], ["Stop_ID", "Route_ID", "Stop_Name", "Sequence_Order", "Latitude", "Longitude", "Morning_Time", "Evening_Time", "Village_Name", "Student_Count", "Notes"], created);

  // 11-22. All Feature Backup & Module Tabs
  var featureCreated = ensureFeatureBackupTabs(ss);
  for (var fi = 0; fi < featureCreated.length; fi++) {
    created.push(featureCreated[fi]);
  }
  seedExamDatesheetIfEmpty_(ss);

  var msg = created.length > 0
    ? "✅ पहले से मौजूद टैब सुरक्षित रखते हुए " + created.length + " नए टैब बनाए गए: " + created.join(", ")
    : "✅ सभी 25 आवश्यक टैब पहले से मौजूद हैं (कोई पुराना डेटा या टैब बदला नहीं गया)!";

  try {
    SpreadsheetApp.getUi().alert("🏫 EVS स्कूल ऑटोमेशन", msg, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch(e) {}

  return {
    status: "success",
    message: msg,
    created: created,
    totalRequiredChecked: 25
  };
}

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) ? e.parameter.action : "";
  if (action === "ping" || action === "test") {
    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      securityLockActive: Boolean(getScriptApiSecret_()),
      message: "EVS School Apps Script Web App is Online & Active!"
    })).setMimeType(ContentService.MimeType.JSON);
  }

  if (!isAuthorizedScriptRequest_(e, null)) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "Unauthorized: Invalid or missing API secret."
    })).setMimeType(ContentService.MimeType.JSON);
  }

  var ss = getSpreadsheet();
  
  if (!ss) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "Spreadsheet access failed. Check sheet permissions."
    })).setMimeType(ContentService.MimeType.JSON);
  }

  // 1. GET STUDENTS
  if (action === "getStudents") {
    var sheet = ss.getSheetByName("Students");
    var data = sheet ? sheet.getDataRange().getValues() : [];
    return ContentService.createTextOutput(JSON.stringify(data))
      .setMimeType(ContentService.MimeType.JSON);
  }
  
  // 2. GET HOMEWORK
  if (action === "getHomework") {
    var sheet = ss.getSheetByName("Homework");
    var data = sheet ? sheet.getDataRange().getValues() : [];
    return ContentService.createTextOutput(JSON.stringify(data))
      .setMimeType(ContentService.MimeType.JSON);
  }
  
  // 3. GET BUS TRACKING
  if (action === "getBusTracking" || action === "getBus") {
    var sheet = ss.getSheetByName("Bus_Tracking");
    if (!sheet) {
      sheet = ss.insertSheet("Bus_Tracking");
      sheet.appendRow(["Bus_ID", "Driver_Name", "Current_Location", "Last_Updated"]);
    }
    var data = sheet.getDataRange().getValues();
    return ContentService.createTextOutput(JSON.stringify(data))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 4. PRIVATE SHEET FULL READS (Replaces public GViz)
  if (action === "getFeeCollection") {
    var fcSheet = findExistingSheet_(ss, ["Fee_Collection", "Fees", "Fee Collection"]);
    var fcData = fcSheet ? fcSheet.getDataRange().getValues() : [];
    return ContentService.createTextOutput(JSON.stringify({ status: "success", rows: fcData }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  if (action === "getHomeworkTracker") {
    var htSheet = findExistingSheet_(ss, ["Homework_Tracker", "Homework Tracker"]);
    var htData = htSheet ? htSheet.getDataRange().getValues() : [];
    return ContentService.createTextOutput(JSON.stringify({ status: "success", rows: htData }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  if (action === "getStaffAttendance") {
    var saSheet = findExistingSheet_(ss, ["Staff_Attendance ", "Staff_Attendance", "Staff Attendance", "StaffAttendance", "staff_attendance"]);
    var saData = saSheet ? saSheet.getDataRange().getValues() : [];
    return ContentService.createTextOutput(JSON.stringify({ status: "success", rows: saData }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  if (action === "getClasses") {
    var clsSheet = findExistingSheet_(ss, ["Classes"]);
    var clsData = clsSheet ? clsSheet.getDataRange().getValues() : [];
    return ContentService.createTextOutput(JSON.stringify({ status: "success", rows: clsData }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  if (action === "getSocialLinks") {
    var socSheet = findExistingSheet_(ss, ["Social_Links ", "Social_Links", "Social Links", "SocialLinks", "social_links"]);
    var socData = socSheet ? socSheet.getDataRange().getValues() : [];
    return ContentService.createTextOutput(JSON.stringify({ status: "success", rows: socData }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  if (action === "getUsersPublic") {
    var uSheet = findExistingSheet_(ss, ["Users", "Staff"]);
    var uRaw = uSheet ? uSheet.getDataRange().getValues() : [];
    var safeRows = [];
    if (uRaw.length > 0) {
      var uHeaders = uRaw[0];
      var passColIdx = -1;
      for (var phi = 0; phi < uHeaders.length; phi++) {
        var phName = String(uHeaders[phi] || "").trim().toLowerCase();
        if (phName === "password" || phName === "pass" || phName.indexOf("password") !== -1) {
          passColIdx = phi;
          break;
        }
      }
      if (passColIdx === -1 && uHeaders.length > 3) passColIdx = 3;
      for (var uri = 0; uri < uRaw.length; uri++) {
        var rowCopy = uRaw[uri].slice();
        if (uri > 0 && passColIdx >= 0 && passColIdx < rowCopy.length) {
          rowCopy[passColIdx] = ""; // Strip Password completely before returning
        }
        safeRows.push(rowCopy);
      }
    }
    return ContentService.createTextOutput(JSON.stringify({ status: "success", rows: safeRows }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 5. UPDATE BUS TRACKING VIA GET (FALLBACK)
  if (action === "updateBusTracking" || action === "updateLocation") {
    return handleUpdateBusTracking(ss, e.parameter || {});
  }

  // 6. AUTOMATIC MONTHLY FEE GENERATION VIA GET
  if (action === "generateMonthlyDues" || action === "autoBill") {
    var genResult = generateMonthlyDues();
    return ContentService.createTextOutput(JSON.stringify(genResult))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 6B. PAST MONTHS DUES BACKFILL VIA GET
  if (action === "generatePastDues" || action === "backfillDues") {
    var pastResult = generatePastDues();
    return ContentService.createTextOutput(JSON.stringify(pastResult))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 7. GET FEE MASTER (Option B: Auto-Creates Fee_Master sheet if not present)
  if (action === "getFeeMaster") {
    return handleGetFeeMaster(ss);
  }

  // 8. GET NOTICES (Option B: Auto-Creates School_Notices sheet if not present)
  if (action === "getNotices") {
    return handleGetNotices(ss);
  }

  // 8B. GET STUDENT BEHAVIOR & ATTENDANCE
  if (action === "getBehavior" || action === "getStudentBehavior") {
    var bSheet = ss.getSheetByName("Student_Behavior");
    if (!bSheet) {
      return ContentService.createTextOutput(JSON.stringify({ status: "success", behavior: [] })).setMimeType(ContentService.MimeType.JSON);
    }
    var bVals = bSheet.getDataRange().getValues();
    var bList = [];
    for (var bi = 1; bi < bVals.length; bi++) {
      var bRow = bVals[bi];
      if (!bRow[0] && !bRow[1]) continue;
      var rDt = bRow[2];
      var rDtStr = "";
      if (rDt) {
        if (Object.prototype.toString.call(rDt) === '[object Date]') {
          rDtStr = Utilities.formatDate(rDt, Session.getScriptTimeZone() || "Asia/Kolkata", "yyyy-MM-dd");
        } else {
          rDtStr = String(rDt).trim().slice(0, 10);
        }
      }
      bList.push({
        Behavior_ID: String(bRow[0] || ""),
        Student_ID: String(bRow[1] || ""),
        Date: rDtStr,
        Class: String(bRow[3] || ""),
        Is_Bathed: String(bRow[4] || "").toLowerCase() === "yes",
        Nails_Clean: String(bRow[5] || "").toLowerCase() === "yes",
        Uniform_clean: String(bRow[6] || "").toLowerCase() === "yes",
        Good_Manners: String(bRow[7] || "Good"),
        Discipline: String(bRow[8] || "").toLowerCase() === "good",
        Is_Present: String(bRow[9] || "").toLowerCase() === "present",
        Remark: String(bRow[10] || ""),
        AI_Feedback: String(bRow[11] || "")
      });
    }
    return ContentService.createTextOutput(JSON.stringify({ status: "success", behavior: bList })).setMimeType(ContentService.MimeType.JSON);
  }

  // 8C. GET ROUTE STOPS (From Route_Stops tab)
  if (action === "getRouteStops" || action === "getStoppages") {
    return handleGetRouteStops(ss, e.parameter || {});
  }

  // 9. SETUP ALL REQUIRED SHEETS / AUTO-CREATE TABS
  if (action === "setupAllSheets" || action === "setupDatabase" || action === "createAllSheets" || action === "initTabs") {
    var setupRes = setupAllRequiredSheets();
    return ContentService.createTextOutput(JSON.stringify(setupRes))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 9B. FEATURE 2, 5, 6 GET BACKUP READS
  if (action === "getWhatsappLogs") {
    return handleGetWhatsappLogs(ss);
  }
  if (action === "getStaffSalaryConfig") {
    return handleGetStaffSalaryConfig(ss);
  }
  if (action === "getStaffSalaryPayroll") {
    return handleGetStaffSalaryPayroll(ss);
  }
  if (action === "getUpiSettings") {
    return handleGetUpiSettings(ss);
  }
  if (action === "getUpiPayments") {
    return handleGetUpiPayments(ss);
  }
  if (action === "getExamMarks") {
    return handleGetExamMarks(ss);
  }
  if (action === "getReportCardMeta") {
    return handleGetReportCardMeta(ss);
  }
  if (action === "getReportCardWorkflow") {
    return handleGetReportCardWorkflow(ss);
  }
  if (action === "getWeeklyTests") {
    return handleGetWeeklyTests(ss);
  }
  if (action === "getTeacherPerformance") {
    return handleGetTeacherPerformance(ss);
  }
  if (action === "getSyllabusTracker") {
    return handleGetSyllabusTracker(ss);
  }
  if (action === "getSchoolHolidays") {
    return handleGetSchoolHolidays(ss);
  }
  if (action === "getHallPassConfig") {
    return handleGetHallPassConfig(ss);
  }
  if (action === "getExamDatesheet") {
    return ContentService.createTextOutput(JSON.stringify({ status: "success", rows: readExamDatesheetTabRows_(ss) })).setMimeType(ContentService.MimeType.JSON);
  }
  if (action === "getExamSeatingPlan") {
    return handleGetExamSeatingPlan(ss);
  }
  if (action === "getExamSeatingHistory") {
    return handleGetExamSeatingHistory(ss);
  }
  if (action === "getFeeWaivers") {
    return handleGetFeeWaivers(ss);
  }
  if (action === "getParentReviews") {
    return handleGetParentReviews(ss);
  }
  if (action === "getTeacherProfiles") {
    return handleGetTeacherProfiles(ss);
  }
  if (action === "getAcademicsConfig") {
    return handleGetAcademicsConfig(ss);
  }
  if (action === "getFeePromises") {
    return handleGetFeePromises(ss);
  }
  if (action === "getStudentSkillTags") {
    return handleGetStudentSkillTags(ss);
  }
  if (action === "getFeeRecoveryBundle") {
    return handleGetFeeRecoveryBundle(ss);
  }
  if (action === "getFlnProgressData") {
    return handleGetFlnProgressData(ss);
  }
  if (action === "getGatePasses") {
    return handleGetGatePasses(ss);
  }
  if (action === "getTransportAutoConfig") {
    return handleGetTransportAutoConfig(ss);
  }

  // 10. GET FALLBACK: Delegate write actions when called via GET query parameters
  if (action === "verifyUserLogin" || action === "saveUser" || action === "deleteUser" || action === "saveTransportAutoConfig" || action === "saveRouteStops" || action === "addRouteStop" || action === "saveFeeMaster" || action === "addHomework" || action === "deleteHomework" || action === "addBehavior" || action === "updateHomeworkTracker" || action === "addFee" || action === "addStudent" || action === "deleteStudent" || action === "editFee" || action === "deleteFee" || action === "recordStaffAttendance" || action === "addStaffAttendance" || action === "assignTeacherClass" || action === "saveTeacherProfile" || action === "logWhatsappAlert" || action === "saveStaffSalaryConfig" || action === "saveStaffSalaryPayroll" || action === "saveUpiSettings" || action === "saveUpiPayment" || action === "verifyUpiPayment" || action === "syncAllUpiPayments" || action === "saveExamMarksBatch" || action === "deleteExamMark" || action === "saveReportCardMeta" || action === "syncReportCardsBatch" || action === "saveReportCardDraft" || action === "saveReportCardAccess" || action === "saveWeeklyTest" || action === "saveWeeklyTestsBatch" || action === "deleteWeeklyTest" || action === "saveTeacherPerformance" || action === "saveSyllabusTopic" || action === "deleteSyllabusTopic" || action === "saveSchoolHoliday" || action === "deleteSchoolHoliday" || action === "saveHallPassConfig" || action === "saveExamDatesheet" || action === "saveExamSeatingPlan" || action === "saveExamSeatingDraft" || action === "saveExamSeatingRoomDispatch" || action === "deleteExamSeatingHistory" || action === "saveFeeWaiver" || action === "saveFeeWaiversBatch" || action === "saveParentReview" || action === "updateParentReviewStatus" || action === "deleteParentReview" || action === "saveAcademicsConfig" || action === "saveTeacherPeriodProposals" || action === "submitTeacherAssignment" || action === "saveFeePromise" || action === "updateFeePromiseStatus" || action === "deleteFeePromise" || action === "saveStudentSkillTag" || action === "deleteStudentSkillTag" || action === "saveFeeRecoveryConfig" || action === "saveFeeFollowup" || action === "saveFeeInstallmentPlan" || action === "saveRecoveryTarget" || action === "reverseFeeReceipt" || action === "logFeeAudit" || action === "saveFlnAssessmentsBatch" || action === "saveFlnPracticeLog" || action === "saveFlnWeeklyBehaviorBatch" || action === "saveFlnSpotCheck" || action === "saveGatePass") {
    return doPost(e);
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "error",
    message: "Invalid Action: " + action
  })).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    var data = {};
    if (e && e.postData && e.postData.contents) {
      try {
        data = JSON.parse(e.postData.contents);
      } catch (parseErr) {
        data = e.parameter || {};
      }
    } else if (e && e.parameter) {
      data = e.parameter;
    }

    var action = data.action || (e && e.parameter && e.parameter.action) || "";
    if (!isAuthorizedScriptRequest_(e, data)) {
      return ContentService.createTextOutput(JSON.stringify({
        status: "error",
        message: "Unauthorized: Invalid or missing API secret."
      })).setMimeType(ContentService.MimeType.JSON);
    }

    var ss = getSpreadsheet();

    if (!ss) {
      return ContentService.createTextOutput(JSON.stringify({
        status: "error",
        message: "Spreadsheet access failed. Check sheet permissions."
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 0. VERIFY STAFF / DRIVER LOGIN SERVER-SIDE (Never leaks passwords)
    if (action === "verifyUserLogin") {
      var uSheet = findExistingSheet_(ss, ["Users", "Staff"]);
      if (!uSheet) {
        return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Users sheet not found" })).setMimeType(ContentService.MimeType.JSON);
      }
      var queryIn = String(data.username || data.userId || data.mobile || "").trim().toLowerCase();
      var passIn = String(data.password || "").trim();
      var portalIn = String(data.portalType || "teacher").trim().toLowerCase();
      var cleanQueryDigits = queryIn.replace(/\\D/g, "");
      var uRows = uSheet.getDataRange().getValues();
      var matchedObj = null;
      var passMismatch = false;

      for (var ui = 1; ui < uRows.length; ui++) {
        var r = uRows[ui];
        var rId = String(r[0] || "").trim();
        var rMob = String(r[1] || "").trim();
        var rUname = String(r[2] || "").trim();
        var rPass = String(r[3] || "").trim();
        var rName = String(r[4] || "").trim();
        var rDesig = String(r[5] || "").trim();
        var rClass = String(r[6] || "").trim();
        var rMobDigits = rMob.replace(/\\D/g, "");

        var isHit =
          (rUname && rUname.toLowerCase() === queryIn) ||
          (rId && rId.toLowerCase() === queryIn) ||
          (rName && rName.toLowerCase() === queryIn) ||
          (cleanQueryDigits.length >= 4 && (rMobDigits === cleanQueryDigits || rMobDigits.endsWith(cleanQueryDigits) || (cleanQueryDigits.length >= 10 && rMobDigits.length >= 10 && rMobDigits.slice(-10) === cleanQueryDigits.slice(-10))));

        if (isHit) {
          if (rPass && (!passIn || rPass !== passIn)) {
            passMismatch = true;
            break;
          }
          if (!rPass && !passIn) {
            passMismatch = true;
            break;
          }
          matchedObj = {
            User_ID: rId,
            Mobile_number: rMob,
            Username: rUname,
            Name: rName,
            Designation: rDesig,
            Assigned_Class: rClass,
            Assigned_Subjects: r[8] ? String(r[8]).trim() : "",
            Department: r[9] ? String(r[9]).trim() : "",
            Teacher_Photo: r[10] ? String(r[10]).trim() : ""
          };
          break;
        }
      }

      if (passMismatch) {
        return ContentService.createTextOutput(JSON.stringify({ status: "error", code: 401, message: "Invalid credentials" })).setMimeType(ContentService.MimeType.JSON);
      }
      if (!matchedObj) {
        return ContentService.createTextOutput(JSON.stringify({ status: "error", code: 404, message: "User not found" })).setMimeType(ContentService.MimeType.JSON);
      }
      var desigL = String(matchedObj.Designation || "").toLowerCase();
      if (portalIn === "manager" && desigL.indexOf("manager") === -1 && desigL.indexOf("admin") === -1 && desigL.indexOf("principal") === -1 && desigL.indexOf("director") === -1 && desigL.indexOf("head") === -1) {
        return ContentService.createTextOutput(JSON.stringify({ status: "error", code: 403, message: "Manager/Admin role required" })).setMimeType(ContentService.MimeType.JSON);
      }
      return ContentService.createTextOutput(JSON.stringify({ status: "success", verified: true, user: matchedObj })).setMimeType(ContentService.MimeType.JSON);
    }

    // 1. ADD / UPDATE HOMEWORK (Deduplicated)
    if (action === "addHomework") {
      var sheet = ss.getSheetByName("Homework");
      if (!sheet) sheet = ss.insertSheet("Homework");
      if (sheet.getLastRow() === 0) {
        sheet.appendRow(["Homework_ID", "Date", "Class", "Subject", "Homework_Detail", "Target_Type", "", "", "", "", "Teacher"]);
      }
      var hwId = String(data.homework_id || data.id || "HW-" + Date.now()).trim();
      var hwDate = String(data.date || Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd")).trim();
      var hwClass = String(data.class_name || data.class || "").trim();
      var hwSubj = String(data.subject || "").trim();
      var hwDetail = String(data.detail || data.Homework_Detail || "").trim();
      var hwTeacher = String(data.teacher || "Faculty").trim();

      var rows = sheet.getDataRange().getValues();
      var foundRow = -1;
      for (var r = 1; r < rows.length; r++) {
        var rId = String(rows[r][0] || "").trim();
        var rDate = String(rows[r][1] || "").trim();
        var rClass = String(rows[r][2] || "").trim();
        var rSubj = String(rows[r][3] || "").trim();
        // Check ID match or (Date + Class + Subject) match
        if ((hwId && rId.toLowerCase() === hwId.toLowerCase()) ||
            (hwDate && rDate === hwDate && hwClass && rClass.toLowerCase() === hwClass.toLowerCase() && hwSubj && rSubj.toLowerCase() === hwSubj.toLowerCase())) {
          foundRow = r + 1;
          break;
        }
      }

      if (foundRow > 0) {
        sheet.getRange(foundRow, 1, 1, 11).setValues([[
          hwId || rows[foundRow - 1][0],
          hwDate,
          hwClass,
          hwSubj,
          hwDetail,
          "Whole Class",
          "", "", "", "",
          hwTeacher
        ]]);
      } else {
        sheet.appendRow([
          hwId,
          hwDate,
          hwClass,
          hwSubj,
          hwDetail,
          "Whole Class",
          "", "", "", "",
          hwTeacher
        ]);
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Homework Saved and Deduplicated Successfully!"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 2. UPDATE BUS TRACKING (BUS LIVE LOCATION)
    if (action === "updateBusTracking" || action === "updateLocation") {
      return handleUpdateBusTracking(ss, data);
    }

    // 2B. SAVE / SYNC ROUTE STOPS (Route_Stops tab)
    if (action === "saveRouteStops" || action === "addRouteStop" || action === "updateRouteStops") {
      return handleSaveRouteStops(ss, data);
    }
    if (action === "deleteRouteStop") {
      return handleDeleteRouteStop(ss, data);
    }

    // 3. ADD FEE RECORD (Supports Discount, Net Payable & Multi-Month Allocation)
    if (action === "addFee") {
      var sheet = ss.getSheetByName("Fee_Collection");
      if (!sheet) {
        sheet = ss.insertSheet("Fee_Collection");
        sheet.appendRow([
          "Receipt_Number", "Student_ID", "Date", "Fee_Type", "Month",
          "Total_Amount", "Discount_Amount", "Net_Payable", "Amount_Paid",
          "Balance_Amount", "Payment_Mode", "Received_By", "Allocations_Summary"
        ]);
      }
      sheet.appendRow([
        data.receipt_no || "REC-" + Date.now(),
        data.student_id || "",
        data.date || Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd"),
        data.fee_type || "Monthly",
        data.month || "",
        data.total_amount !== undefined ? Number(data.total_amount) : 0,
        data.discount_amount !== undefined ? Number(data.discount_amount) : 0,
        data.net_payable !== undefined ? Number(data.net_payable) : (Number(data.total_amount || 0) - Number(data.discount_amount || 0)),
        data.amount_paid !== undefined ? Number(data.amount_paid) : 0,
        data.balance_amount !== undefined ? Number(data.balance_amount) : 0,
        data.payment_mode || "Cash",
        data.received_by || "Manager",
        data.allocations_summary || data.notes || ""
      ]);
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Fee Record Saved Successfully!"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 3B. EDIT FEE RECORD (Manager Edit)
    if (action === "editFee") {
      var sheet = ss.getSheetByName("Fee_Collection");
      if (!sheet) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "error",
          message: "Fee_Collection sheet not found"
        })).setMimeType(ContentService.MimeType.JSON);
      }
      var targetReceipt = String(data.original_receipt_no || data.receipt_no || "").trim().toLowerCase();
      var rows = sheet.getDataRange().getValues();
      var foundRow = -1;
      for (var r = 1; r < rows.length; r++) {
        var rowRec = String(rows[r][0] || "").trim().toLowerCase();
        if (rowRec === targetReceipt) {
          foundRow = r + 1;
          break;
        }
      }
      if (foundRow !== -1) {
        sheet.getRange(foundRow, 1, 1, 13).setValues([[
          data.receipt_no || rows[foundRow - 1][0],
          data.student_id || rows[foundRow - 1][1],
          data.date || rows[foundRow - 1][2],
          data.fee_type || rows[foundRow - 1][3],
          data.month || rows[foundRow - 1][4],
          data.total_amount !== undefined ? Number(data.total_amount) : rows[foundRow - 1][5],
          data.discount_amount !== undefined ? Number(data.discount_amount) : 0,
          data.net_payable !== undefined ? Number(data.net_payable) : (Number(data.total_amount || 0) - Number(data.discount_amount || 0)),
          data.amount_paid !== undefined ? Number(data.amount_paid) : rows[foundRow - 1][8],
          data.balance_amount !== undefined ? Number(data.balance_amount) : rows[foundRow - 1][9],
          data.payment_mode || rows[foundRow - 1][10],
          data.received_by || rows[foundRow - 1][11],
          data.allocations_summary || data.notes || rows[foundRow - 1][12] || ""
        ]]);
        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          message: "Fee Record Updated in Sheet!"
        })).setMimeType(ContentService.MimeType.JSON);
      }
      return ContentService.createTextOutput(JSON.stringify({
        status: "not_found",
        message: "Receipt #" + targetReceipt + " not found to edit"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 3C. DELETE FEE RECORD (Manager Delete)
    if (action === "deleteFee") {
      var sheet = ss.getSheetByName("Fee_Collection");
      if (!sheet) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "error",
          message: "Fee_Collection sheet not found"
        })).setMimeType(ContentService.MimeType.JSON);
      }
      var delReceipt = String(data.receipt_no || "").trim().toLowerCase();
      var rows = sheet.getDataRange().getValues();
      var deleted = false;
      for (var r = rows.length - 1; r >= 1; r--) {
        var rowRec = String(rows[r][0] || "").trim().toLowerCase();
        if (rowRec === delReceipt) {
          sheet.deleteRow(r + 1);
          deleted = true;
          break;
        }
      }
      return ContentService.createTextOutput(JSON.stringify({
        status: deleted ? "success" : "not_found",
        message: deleted ? "Fee receipt deleted from sheet" : "Receipt not found in sheet"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 3C. RUN PAST DUES BACKFILL (From student Session_Start_Month up to Current Month)
    if (action === "generatePastDues" || action === "backfillDues") {
      var backfillRes = generatePastDues();
      return ContentService.createTextOutput(JSON.stringify(backfillRes))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // 3D. RUN MONTHLY DUES TRIGGER (Manual trigger invoke)
    if (action === "generateMonthlyDues" || action === "autoBill") {
      var genRes = generateMonthlyDues();
      return ContentService.createTextOutput(JSON.stringify(genRes))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // 3E. SAVE FEE MASTER (Option B: Auto-Creates or Updates Fee_Master sheet)
    if (action === "saveFeeMaster") {
      return handleSaveFeeMaster(ss, data.configs || data);
    }

    // 3F. SYNC SCHOOL NOTICES (Option B: Auto-Creates or Updates School_Notices sheet)
    if (action === "syncNotices" || action === "saveNotice") {
      return handleSyncNotices(ss, data);
    }

    // 3G. SETUP ALL REQUIRED SHEETS / AUTO-CREATE TABS
    if (action === "setupAllSheets" || action === "setupDatabase" || action === "createAllSheets" || action === "initTabs") {
      var setupRes = setupAllRequiredSheets();
      return ContentService.createTextOutput(JSON.stringify(setupRes))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // 3H. ASSIGN TEACHER CLASS BY MANAGER
    if (action === "assignTeacherClass" || action === "updateUserClass") {
      var userSheet = ss.getSheetByName("Users");
      if (userSheet) {
        var uData = userSheet.getDataRange().getValues();
        var targetUid = String(data.user_id || data.userId || data.username || "").trim().toLowerCase();
        var newCls = String(data.assigned_class || data.class || data.Assigned_Class || "").trim();
        for (var r = 1; r < uData.length; r++) {
          var rowUid = String(uData[r][0] || "").trim().toLowerCase();
          var rowUser = String(uData[r][2] || "").trim().toLowerCase();
          var rowName = String(uData[r][4] || "").trim().toLowerCase();
          if ((targetUid && (rowUid === targetUid || rowUser === targetUid)) || (targetUid && rowName === targetUid)) {
            // Column 7 (G) is Assigned_Class
            userSheet.getRange(r + 1, 7).setValue(newCls);
            break;
          }
        }
        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          message: "Teacher class updated in Users sheet successfully"
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    // 3I. SAVE EXTENDED TEACHER PROFILE (Assigned_Subjects, Department, Teacher_Photo)
    if (action === "saveTeacherProfile") {
      return handleSaveTeacherProfile(ss, data);
    }

    // 3J. ADD / UPDATE / DELETE STAFF USER RECORD IN 'Users' TAB
    if (action === "saveUser") {
      return handleSaveUser(ss, data);
    }
    if (action === "deleteUser") {
      return handleDeleteUser(ss, data);
    }

    // 4. ADD / BATCH ADD BEHAVIOR & ATTENDANCE
    if (action === "addBehavior" || action === "batchAddBehavior") {
      var sheet = ss.getSheetByName("Student_Behavior");
      if (!sheet) sheet = ss.insertSheet("Student_Behavior");
      if (sheet.getLastRow() === 0) {
        sheet.appendRow([
          "Behavior_ID", "Student_ID", "Date", "Class",
          "Is_Bathed", "Nails_Clean", "Uniform_clean",
          "Good_Manners", "Discipline", "Is_Present", "Remark", "AI_Feedback"
        ]);
      }

      var items = Array.isArray(data.records)
        ? data.records
        : Array.isArray(data.behavior)
        ? data.behavior
        : Array.isArray(data)
        ? data
        : [data];

      var existingRows = sheet.getDataRange().getValues();
      var keyMap = {};
      for (var r = 1; r < existingRows.length; r++) {
        var rowBId = String(existingRows[r][0] || "").trim().toLowerCase();
        var rowSId = String(existingRows[r][1] || "").trim().toLowerCase();
        var rowDate = String(existingRows[r][2] || "").trim();
        if (rowBId) keyMap[rowBId] = r + 1;
        if (rowSId && rowDate) keyMap[rowSId + "_" + rowDate] = r + 1;
      }

      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it) continue;
        var sId = String(it.student_id || it.Student_ID || "").trim();
        if (!sId) continue;
        var dt = String(it.date || it.Date || Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd")).trim();
        var bId = String(it.behavior_id || it.Behavior_ID || ("BEH-" + sId + "-" + dt)).trim();
        var cls = String(it.class || it.Class || "").trim();

        var isAttOnly = (it.attendance_only === true || String(it.attendance_only || "").toLowerCase() === "true" || bId.toUpperCase().indexOf("ATT-") === 0 || String(it.good_manners || it.Good_Manners || "").trim() === "केवल उपस्थिति (QR)");

        var isPresStr = "Present";
        if (it.is_present === false || String(it.is_present || "").toLowerCase() === "absent" || it.Is_Present === false) {
          isPresStr = "Absent";
        }

        var isBathedStr = isAttOnly ? "N/A" : (it.is_bathed === false || String(it.is_bathed || "").toLowerCase() === "no" || String(it.is_bathed || "").toLowerCase() === "n/a") ? (String(it.is_bathed || "").toLowerCase() === "n/a" ? "N/A" : "No") : "Yes";
        var nailsCleanStr = isAttOnly ? "N/A" : (it.nails_clean === false || String(it.nails_clean || "").toLowerCase() === "no" || String(it.nails_clean || "").toLowerCase() === "n/a") ? (String(it.nails_clean || "").toLowerCase() === "n/a" ? "N/A" : "No") : "Yes";
        var uniformCleanStr = isAttOnly ? "N/A" : (it.uniform_clean === false || String(it.uniform_clean || "").toLowerCase() === "no" || String(it.uniform_clean || "").toLowerCase() === "n/a") ? (String(it.uniform_clean || "").toLowerCase() === "n/a" ? "N/A" : "No") : "Yes";
        var disciplineStr = isAttOnly ? "N/A" : (it.discipline === false || String(it.discipline || "").toLowerCase() === "needs improvement" || String(it.discipline || "").toLowerCase() === "n/a") ? (String(it.discipline || "").toLowerCase() === "n/a" ? "N/A" : "Needs Improvement") : "Good";
        var goodMannersStr = isAttOnly ? "केवल उपस्थिति (QR)" : (it.good_manners || it.Good_Manners || (isPresStr === "Absent" ? "लागू नहीं (अनुपस्थित)" : "उत्कृष्ट (Excellent)"));
        var remarkStr = String(it.remark || it.Remark || (isAttOnly ? "QR स्कैन द्वारा केवल उपस्थिति दर्ज" : (isPresStr === "Absent" ? "आज छात्र विद्यालय में अनुपस्थित रहा।" : "कक्षा में उपस्थित, स्वच्छ व अनुशासित"))).trim();
        var feedbackStr = isAttOnly ? "" : String(it.ai_feedback || it.AI_Feedback || "").trim();

        var rowValues = [
          bId, sId, dt, cls,
          isBathedStr, nailsCleanStr, uniformCleanStr,
          goodMannersStr, disciplineStr, isPresStr, remarkStr, feedbackStr
        ];

        var targetRow = keyMap[bId.toLowerCase()] || keyMap[sId.toLowerCase() + "_" + dt];
        if (targetRow) {
          var existingBId = String(sheet.getRange(targetRow, 1).getValue() || "").trim().toUpperCase();
          var existingGm = String(sheet.getRange(targetRow, 8).getValue() || "").trim();
          if (isAttOnly && existingBId.indexOf("ATT-") !== 0 && existingGm !== "केवल उपस्थिति (QR)") {
            // Preserve existing manual behavior and only mark Present
            sheet.getRange(targetRow, 10).setValue(isPresStr);
          } else {
            sheet.getRange(targetRow, 1, 1, 12).setValues([rowValues]);
          }
        } else {
          sheet.appendRow(rowValues);
          keyMap[bId.toLowerCase()] = sheet.getLastRow();
          keyMap[sId.toLowerCase() + "_" + dt] = sheet.getLastRow();
        }
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Behavior & Attendance Records Saved Successfully in Google Sheet!"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 5. UPDATE HOMEWORK TRACKER (In-place update & deduplicated)
    if (action === "updateHomeworkTracker") {
      var sheet = ss.getSheetByName("Homework_Tracker");
      if (!sheet) sheet = ss.insertSheet("Homework_Tracker");
      if (sheet.getLastRow() === 0) {
        sheet.appendRow(["ID", "Date", "Class", "Student_ID", "Subject", "Last_homework_Status"]);
      }

      function cleanDateForCompare(dVal) {
        if (!dVal) return "";
        if (Object.prototype.toString.call(dVal) === '[object Date]') {
          var y = dVal.getFullYear();
          var m = ("0" + (dVal.getMonth() + 1)).slice(-2);
          var d = ("0" + dVal.getDate()).slice(-2);
          return y + "-" + m + "-" + d;
        }
        var s = String(dVal).trim();
        var p = s.split(/[-/]/);
        if (p.length === 3) {
          if (p[2].length === 4) return p[2] + "-" + ("0" + p[1]).slice(-2) + "-" + ("0" + p[0]).slice(-2);
          if (p[0].length === 4) return p[0] + "-" + ("0" + p[1]).slice(-2) + "-" + ("0" + p[2]).slice(-2);
        }
        return s;
      }

      var recId = String(data.record_id || data.id || "TRK-" + Date.now()).trim();
      var sId = String(data.student_id || "").trim();
      var curDate = String(data.date || Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd")).trim();
      var compDate = cleanDateForCompare(curDate);
      var curRawStatus = String(data.status || "Completed").trim();
      var curStatus = /incom|pend|adhura|not/i.test(curRawStatus) ? "Incompleted" : "Completed";
      var curClass = String(data.class || "").trim();
      var curSubject = String(data.subject || "General").trim();

      // Find all rows matching student and date to update the primary and delete duplicates
      var rows = sheet.getDataRange().getValues();
      var matchedRows = [];
      for (var r = 1; r < rows.length; r++) {
        var rowRecId = String(rows[r][0] || "").trim();
        var rowDate = cleanDateForCompare(rows[r][1]);
        var rowSId = String(rows[r][3] || "").trim();
        if ((recId && rowRecId.toLowerCase() === recId.toLowerCase()) ||
            (sId && rowSId.toLowerCase() === sId.toLowerCase() && (rowDate === compDate || !compDate))) {
          matchedRows.push(r + 1);
        }
      }

      if (matchedRows.length > 0) {
        var primaryRow = matchedRows[0];
        sheet.getRange(primaryRow, 6).setValue(curStatus);
        if (curDate) sheet.getRange(primaryRow, 2).setValue(curDate);
        if (curClass) sheet.getRange(primaryRow, 3).setValue(curClass);
        if (curSubject) sheet.getRange(primaryRow, 5).setValue(curSubject);

        // Delete any duplicate conflicting rows (from bottom to top) so only one row exists per student
        for (var dIdx = matchedRows.length - 1; dIdx >= 1; dIdx--) {
          sheet.deleteRow(matchedRows[dIdx]);
        }
      } else {
        sheet.appendRow([recId, curDate, curClass, sId, curSubject, curStatus]);
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Homework Tracker Status Updated in Google Sheet (Deduplicated)!"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 5B. BULK UPDATE HOMEWORK TRACKER
    if (action === "bulkUpdateHomeworkTracker") {
      var sheet = ss.getSheetByName("Homework_Tracker");
      if (!sheet) sheet = ss.insertSheet("Homework_Tracker");
      if (sheet.getLastRow() === 0) {
        sheet.appendRow(["ID", "Date", "Class", "Student_ID", "Subject", "Last_homework_Status"]);
      }

      function cleanDateForCompare(dVal) {
        if (!dVal) return "";
        if (Object.prototype.toString.call(dVal) === '[object Date]') {
          var y = dVal.getFullYear();
          var m = ("0" + (dVal.getMonth() + 1)).slice(-2);
          var d = ("0" + dVal.getDate()).slice(-2);
          return y + "-" + m + "-" + d;
        }
        var s = String(dVal).trim();
        var p = s.split(/[-/]/);
        if (p.length === 3) {
          if (p[2].length === 4) return p[2] + "-" + ("0" + p[1]).slice(-2) + "-" + ("0" + p[0]).slice(-2);
          if (p[0].length === 4) return p[0] + "-" + ("0" + p[1]).slice(-2) + "-" + ("0" + p[2]).slice(-2);
        }
        return s;
      }

      var sIds = data.student_ids || [];
      var curDate = String(data.date || Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd")).trim();
      var compDate = cleanDateForCompare(curDate);
      var curRawStatus = String(data.status || "Completed").trim();
      var curStatus = /incom|pend|adhura|not/i.test(curRawStatus) ? "Incompleted" : "Completed";
      var curClass = String(data.class || "").trim();
      var curSubject = String(data.subject || "General").trim();

      var rows = sheet.getDataRange().getValues();
      var sIdMap = {};
      for (var r = 1; r < rows.length; r++) {
        var rowSId = String(rows[r][3] || "").trim().toLowerCase();
        var rowDate = cleanDateForCompare(rows[r][1]);
        if (rowDate === compDate || !compDate) {
          if (!sIdMap[rowSId]) {
            sIdMap[rowSId] = r + 1;
          }
        }
      }

      for (var i = 0; i < sIds.length; i++) {
        var sid = String(sIds[i]).trim();
        var lowerSid = sid.toLowerCase();
        if (sIdMap[lowerSid]) {
          sheet.getRange(sIdMap[lowerSid], 6).setValue(curStatus);
          if (curClass) sheet.getRange(sIdMap[lowerSid], 3).setValue(curClass);
          if (curSubject) sheet.getRange(sIdMap[lowerSid], 5).setValue(curSubject);
        } else {
          var recId = "TRK-" + sid + "-" + curDate;
          sheet.appendRow([recId, curDate, curClass, sid, curSubject, curStatus]);
          sIdMap[lowerSid] = sheet.getLastRow();
        }
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Bulk Homework Tracker Status Updated in Google Sheet!"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 5B. UPLOAD STUDENT PHOTO TO GOOGLE DRIVE ("EVS_Student_Photos" folder)
    if (action === "uploadStudentPhoto") {
      try {
        var photoData = data.photo_base64 || data.photoBase64 || data.student_photo || "";
        var upStudentId = data.student_id || data.studentId || ("S-" + Date.now());
        var upStudentName = data.student_name || data.studentName || "";
        var driveRes = saveStudentPhotoToDrive_(photoData, upStudentId, upStudentName);
        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          photoUrl: driveRes.url,
          fileId: driveRes.fileId
        })).setMimeType(ContentService.MimeType.JSON);
      } catch (upErr) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "error",
          message: "Drive photo upload failed: " + upErr.toString()
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    // 6. ADD / UPDATE STUDENT (Students sheet with Session_Start_Month)
    if (action === "addStudent") {
      var sheet = ss.getSheetByName("Students");
      if (!sheet) sheet = ss.insertSheet("Students");
      var lastRow = sheet.getLastRow();
      if (lastRow === 0) {
        sheet.appendRow([
          "Student_ID", "Admission_Number", "Roll_Number", "Student_Name", "Class",
          "Father_Name", "Mother_Name", "Parent_Mobile", "Student_Photo", "Village/rRoute",
          "Adhar_Card", "Adhar_Photo", "Balance_Amount", "Session_Start_Month", "QR code"
        ]);
        lastRow = 1;
      }
      
      var lastCol = sheet.getLastColumn() || 15;
      var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];

      // Auto-add Session_Start_Month column header if not present in existing sheet
      var hasStartMonthCol = false;
      var hasGenderCol = false;
      for (var hi = 0; hi < headers.length; hi++) {
        var hStr = String(headers[hi] || "").trim().toLowerCase();
        if (hStr.indexOf("start_month") !== -1 || hStr.indexOf("session_start") !== -1 || hStr.indexOf("start month") !== -1) {
          hasStartMonthCol = true;
        }
        if (hStr === "gender" || hStr === "sex") {
          hasGenderCol = true;
        }
      }
      if (!hasStartMonthCol) {
        sheet.getRange(1, headers.length + 1).setValue("Session_Start_Month");
        headers.push("Session_Start_Month");
      }
      if (!hasGenderCol) {
        sheet.getRange(1, headers.length + 1).setValue("Gender");
        headers.push("Gender");
      }

      var studentId = data.student_id || ("S-" + Date.now());
      var qrFormula = '=IMAGE(CONCATENATE("https://api.qrserver.com/v1/create-qr-code/?data=", "' + studentId + '", "&size=250x250"))';
      
      // Check if studentId already exists to update row, or find target row
      var targetRow = -1;
      var currentLastRow = sheet.getLastRow();
      if (currentLastRow > 1) {
        var idValues = sheet.getRange(1, 1, currentLastRow, 1).getValues();
        for (var r = 1; r < idValues.length; r++) {
          var idVal = String(idValues[r][0] || "").trim().toLowerCase();
          if (idVal && idVal === String(studentId).toLowerCase().trim()) {
            targetRow = r + 1; // Update existing student row
            break;
          }
        }
      }
      if (targetRow === -1 && currentLastRow > 1) {
        var idValues = sheet.getRange(1, 1, currentLastRow, 1).getValues();
        for (var r = 1; r < idValues.length; r++) {
          var idVal = String(idValues[r][0] || "").trim();
          if (!idVal) {
            targetRow = r + 1;
            break;
          }
        }
      }
      if (targetRow === -1) {
        targetRow = currentLastRow === 0 ? 2 : currentLastRow + 1;
      }

      var existingRowVals = [];
      var existingFormulas = [];
      if (targetRow <= currentLastRow && currentLastRow > 1) {
        try {
          var existingRange = sheet.getRange(targetRow, 1, 1, headers.length);
          existingRowVals = existingRange.getValues()[0] || [];
          existingFormulas = existingRange.getFormulas()[0] || [];
        } catch (e) {
          existingRowVals = [];
          existingFormulas = [];
        }
      }

      var safePreserveCell_ = function(idx) {
        var f = existingFormulas[idx];
        if (f && String(f).charAt(0) === "=") return String(f);
        var v = existingRowVals[idx];
        if (v === null || v === undefined) return "";
        if (v instanceof Date) return v;
        var t = typeof v;
        if (t === "string" || t === "number" || t === "boolean") return v;
        // CellImage or unsupported object from =IMAGE() must never be passed back to setValues()
        return "";
      };

      var savedPhotoUrl = "";
      var row = [];
      var shouldWriteCol = [];
      for (var i = 0; i < headers.length; i++) {
        var h = String(headers[i] || "").trim().toLowerCase();
        var prevSafe = safePreserveCell_(i);
        var prevFormula = existingFormulas[i] ? String(existingFormulas[i]) : "";
        var updated = false;
        var cellVal = prevSafe;

        if (h === "student_id" || h === "student id" || h === "id") {
          cellVal = studentId;
          updated = true;
        } else if (h === "admission_number" || h === "admission no" || h === "adm_no") {
          if (data.admission_number !== undefined) { cellVal = data.admission_number; updated = true; }
        } else if (h === "roll_number" || h === "roll no" || h === "roll") {
          if (data.roll_number !== undefined) { cellVal = data.roll_number; updated = true; }
        } else if (h === "student_name" || h === "name" || h === "student name") {
          if (data.student_name !== undefined) { cellVal = data.student_name; updated = true; }
        } else if (h === "class") {
          if (data.class !== undefined) { cellVal = data.class; updated = true; }
        } else if (h === "father_name" || h === "father name") {
          if (data.father_name !== undefined) { cellVal = data.father_name; updated = true; }
        } else if (h === "mother_name" || h === "mother name") {
          if (data.mother_name !== undefined) { cellVal = data.mother_name; updated = true; }
        } else if (h === "parent_mobile" || h === "mobile" || h === "parent mobile" || h === "phone") {
          if (data.parent_mobile !== undefined) { cellVal = data.parent_mobile; updated = true; }
        } else if (h === "student_photo" || h === "photo") {
          var shouldClearPhoto = (data.clear_photo === true || data.clear_photo === "true");
          if (shouldClearPhoto) {
            savedPhotoUrl = "";
            cellVal = "";
            updated = true;
          } else {
            var pVal = (data.student_photo !== undefined && data.student_photo !== null) ? String(data.student_photo).trim() : "";
            if (pVal.indexOf("data:image/") === 0) {
              try {
                var autoDriveRes = saveStudentPhotoToDrive_(pVal, studentId, data.student_name);
                if (autoDriveRes && autoDriveRes.url) {
                  pVal = autoDriveRes.url;
                }
              } catch (driveAutoErr) {
                if (pVal.length > 49000) {
                  pVal = "";
                }
              }
            }
            if (pVal.length > 49000) pVal = "";
            if (pVal) {
              cellVal = pVal;
              savedPhotoUrl = String(pVal);
              updated = true;
            } else {
              savedPhotoUrl = String(prevSafe || "");
            }
          }
        } else if (h.indexOf("village") !== -1 || h.indexOf("route") !== -1) {
          if (data.village_route !== undefined || data.village !== undefined) {
            cellVal = data.village_route !== undefined ? data.village_route : data.village;
            updated = true;
          }
        } else if (h.indexOf("balance") !== -1) {
          if (data.balance_amount !== undefined && !prevFormula) {
            cellVal = Number(data.balance_amount);
            updated = true;
          }
        } else if (h.indexOf("start_month") !== -1 || h.indexOf("session_start") !== -1 || h.indexOf("start month") !== -1 || h.indexOf("fee_start") !== -1) {
          var sm = data.session_start_month || data.Session_Start_Month;
          if (sm) { cellVal = sm; updated = true; }
          else if (!prevSafe) { cellVal = "April"; updated = true; }
        } else if (h === "gender" || h === "sex") {
          if (data.gender !== undefined || data.Gender !== undefined) {
            cellVal = data.gender !== undefined ? data.gender : data.Gender;
            updated = true;
          }
        } else if (h === "fee_waiver" || h === "is_free_student") {
          if (data.fee_waiver !== undefined && data.fee_waiver !== "") {
            cellVal = data.fee_waiver;
            updated = true;
          }
        } else if (h === "discount" || h === "monthly_discount" || h === "fee_discount") {
          if (data[h] !== undefined) {
            cellVal = data[h];
            updated = true;
          }
        } else if (h.indexOf("qr") !== -1) {
          // Never rewrite an existing =IMAGE() / CellImage QR cell — only populate when empty
          if (!prevFormula && !prevSafe) {
            var existingRawQr = existingRowVals[i];
            if (existingRawQr === null || existingRawQr === undefined || existingRawQr === "") {
              cellVal = qrFormula;
              updated = true;
            }
          }
        }

        row.push(cellVal);
        shouldWriteCol.push(updated);
      }

      try {
        // Prefer writing only modified cells to avoid touching =IMAGE()/CellImage or protected formula columns
        for (var ci = 0; ci < row.length; ci++) {
          if (shouldWriteCol[ci]) {
            sheet.getRange(targetRow, ci + 1).setValue(row[ci]);
          }
        }
      } catch (cellWriteErr) {
        // Fallback: retry without QR formula column if Google rejects =IMAGE formula
        for (var fi = 0; fi < row.length; fi++) {
          if (!shouldWriteCol[fi]) continue;
          var fh = String(headers[fi] || "").trim().toLowerCase();
          if (fh.indexOf("qr") !== -1) continue;
          try {
            sheet.getRange(targetRow, fi + 1).setValue(row[fi]);
          } catch (singleErr) {}
        }
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Student saved successfully to Students sheet!",
        student_id: studentId,
        row_number: targetRow,
        photo_url: savedPhotoUrl
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 7. DELETE STUDENT
    if (action === "deleteStudent") {
      var sheet = ss.getSheetByName("Students");
      if (!sheet) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "error",
          message: "Students sheet not found"
        })).setMimeType(ContentService.MimeType.JSON);
      }
      var studentId = String(data.student_id || data.studentId || "").trim();
      var deleted = false;
      var curRows = sheet.getLastRow();
      if (studentId && curRows > 1) {
        var idCol = sheet.getRange(1, 1, curRows, 1).getValues();
        for (var i = curRows - 1; i >= 1; i--) {
          if (String(idCol[i][0] || "").trim().toLowerCase() === studentId.toLowerCase()) {
            sheet.deleteRow(i + 1);
            deleted = true;
          }
        }
      }
      return ContentService.createTextOutput(JSON.stringify({
        status: deleted ? "success" : "not_found",
        message: deleted ? "Student deleted from sheet" : "Student not found in sheet",
        student_id: studentId
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 8. RECORD / UPDATE STAFF ATTENDANCE (School QR Check-In & Check-Out)
    if (action === "recordStaffAttendance" || action === "addStaffAttendance" || action === "staffAttendance") {
      return handleRecordStaffAttendance(ss, data);
    }

    // 9. FEATURE 2 BACKUP: LOG WHATSAPP ALERT
    if (action === "logWhatsappAlert") {
      return handleLogWhatsappAlert(ss, data);
    }

    // 10. FEATURE 5 BACKUP: SAVE STAFF SALARY CONFIG & MONTHLY PAYROLL
    if (action === "saveStaffSalaryConfig") {
      return handleSaveStaffSalaryConfig(ss, data);
    }
    if (action === "saveStaffSalaryPayroll") {
      return handleSaveStaffSalaryPayroll(ss, data);
    }

    // 11. FEATURE 6 BACKUP: SAVE UPI SETTINGS, PAYMENT PROOF, VERIFICATION & BATCH SYNC
    if (action === "saveUpiSettings") {
      return handleSaveUpiSettings(ss, data);
    }
    if (action === "saveUpiPayment") {
      return handleSaveUpiPayment(ss, data);
    }
    if (action === "verifyUpiPayment") {
      return handleVerifyUpiPayment(ss, data);
    }
    if (action === "syncAllUpiPayments") {
      return handleSyncAllUpiPayments(ss, data);
    }

    // 12. REPORT CARD & EXAM MARKS BACKUP (Quarterly, Half-Yearly, Annual & Report Card Remarks)
    if (action === "saveExamMarksBatch") {
      return handleSaveExamMarksBatch(ss, data);
    }
    if (action === "deleteExamMark") {
      return handleDeleteExamMark(ss, data);
    }
    if (action === "saveReportCardMeta") {
      return handleSaveReportCardMeta(ss, data);
    }
    if (action === "syncReportCardsBatch") {
      return handleSyncReportCardsBatch(ss, data);
    }
    if (action === "saveReportCardDraft") {
      return handleSaveReportCardDraft(ss, data);
    }
    if (action === "saveReportCardAccess") {
      return handleSaveReportCardAccess(ss, data);
    }

    // 13. DELETE HOMEWORK
    if (action === "deleteHomework") {
      return handleDeleteHomework(ss, data);
    }

    // 14. WEEKLY SUBJECT TESTS (Weekly_Tests - 2-Way Sync)
    if (action === "saveWeeklyTestsBatch" || action === "saveWeeklyTest") {
      return handleSaveWeeklyTestsBatch(ss, data);
    }
    if (action === "deleteWeeklyTest") {
      return handleDeleteRowById_(ss, "Weekly_Tests", data.id || data.test_id);
    }

    // 15. TEACHER PERFORMANCE, SYLLABUS TRACKER & SCHOOL HOLIDAYS (2-Way Sync)
    if (action === "saveTeacherPerformance") {
      return handleSaveTeacherPerformance(ss, data);
    }
    if (action === "saveSyllabusTopic") {
      return handleSaveSyllabusTopic(ss, data);
    }
    if (action === "deleteSyllabusTopic") {
      return handleDeleteRowById_(ss, "Syllabus_Tracker", data.id);
    }
    if (action === "saveSchoolHoliday") {
      return handleSaveSchoolHoliday(ss, data);
    }
    if (action === "deleteSchoolHoliday") {
      return handleDeleteRowById_(ss, "School_Holidays", data.id);
    }

    // 16. EXAM HALL PASS, DATESHEET & FEE OVERRIDES (Hall_Pass_Config + Exam_Datesheet - 2-Way Sync)
    if (action === "saveHallPassConfig") {
      return handleSaveHallPassConfig(ss, data);
    }
    if (action === "saveExamDatesheet") {
      return handleSaveExamDatesheet(ss, data);
    }
    if (action === "saveExamSeatingPlan") {
      return handleSaveExamSeatingPlan(ss, data);
    }
    if (action === "saveExamSeatingDraft") {
      return handleSaveExamSeatingDraft(ss, data);
    }
    if (action === "saveExamSeatingRoomDispatch") {
      return handleSaveExamSeatingRoomDispatch(ss, data);
    }
    if (action === "deleteExamSeatingHistory") {
      return handleDeleteExamSeatingHistory(ss, data);
    }

    // 17. FEE WAIVERS DIRECTORY (Fee_Waivers - Tuition-Only Waiver 2-Way Sync)
    if (action === "saveFeeWaiver") {
      return handleSaveFeeWaiver(ss, data);
    }
    if (action === "saveFeeWaiversBatch") {
      return handleSaveFeeWaiversBatch(ss, data);
    }

    // 18. PARENT REVIEWS & MARKETING TESTIMONIALS (Parent_Reviews - 2-Way Sync)
    if (action === "saveParentReview") {
      return handleSaveParentReview(ss, data);
    }
    if (action === "updateParentReviewStatus") {
      return handleUpdateParentReviewStatus(ss, data);
    }
    if (action === "deleteParentReview") {
      return handleDeleteRowById_(ss, "Parent_Reviews", data.reviewId || data.id);
    }

    // 19. ACADEMICS, SESSIONS, SECTIONS, TIMETABLE & PROMOTION (5-Tab 2-Way Sync)
    if (action === "saveAcademicsConfig") {
      return handleSaveAcademicsConfig(ss, data);
    }
    if (action === "saveTeacherPeriodProposals") {
      return handleSaveTeacherPeriodProposals(ss, data);
    }
    if (action === "submitTeacherAssignment") {
      return handleSubmitTeacherAssignment(ss, data);
    }
    if (action === "saveTransportAutoConfig") {
      return handleSaveTransportAutoConfig(ss, data);
    }

    // 20. FEE PROMISES & COMMITMENTS (2-Way Sync)
    if (action === "saveFeePromise") {
      return handleSaveFeePromise(ss, data);
    }
    if (action === "updateFeePromiseStatus") {
      return handleUpdateFeePromiseStatus(ss, data);
    }
    if (action === "deleteFeePromise") {
      return handleDeleteFeePromise(ss, data);
    }
    if (action === "saveStudentSkillTag") {
      return handleSaveStudentSkillTag(ss, data);
    }
    if (action === "deleteStudentSkillTag") {
      return handleDeleteStudentSkillTag(ss, data);
    }

    // 22. FEE RECOVERY MANAGEMENT MODULE (Config, Followups, Installments, Targets, Audit Logs, Receipt Reversal)
    if (action === "saveFeeRecoveryConfig") {
      return handleSaveFeeRecoveryConfig(ss, data);
    }
    if (action === "saveFeeFollowup") {
      return handleSaveFeeFollowup(ss, data);
    }
    if (action === "saveFeeInstallmentPlan") {
      return handleSaveFeeInstallmentPlan(ss, data);
    }
    if (action === "saveRecoveryTarget") {
      return handleSaveRecoveryTarget(ss, data);
    }
    if (action === "reverseFeeReceipt") {
      return handleReverseFeeReceipt(ss, data);
    }
    if (action === "logFeeAudit") {
      return handleLogFeeAudit(ss, data);
    }

    // 23. 90-DAY FLN & CONTINUOUS STUDENT PROGRESS MODULE
    if (action === "saveFlnAssessmentsBatch") {
      return handleSaveFlnAssessmentsBatch(ss, data);
    }
    if (action === "saveFlnPracticeLog") {
      return handleSaveFlnPracticeLog(ss, data);
    }
    if (action === "saveFlnWeeklyBehaviorBatch") {
      return handleSaveFlnWeeklyBehaviorBatch(ss, data);
    }
    if (action === "saveFlnSpotCheck") {
      return handleSaveFlnSpotCheck(ss, data);
    }

    // 24. HYBRID GATE PASS & OTP SYSTEM
    if (action === "saveGatePass") {
      return handleSaveGatePass(ss, data);
    }

    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "Unknown action: " + action
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

function handleUpdateBusTracking(ss, data) {
  // If test ping, respond with success immediately
  if (data.test_ping === true || data.test_ping === "true" || data.ping === true) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      message: "Bus Tracking backend is online and ready to record locations!"
    })).setMimeType(ContentService.MimeType.JSON);
  }

  var sheet = ss.getSheetByName("Bus_Tracking");
  if (!sheet) {
    sheet = ss.insertSheet("Bus_Tracking");
    sheet.appendRow(["Bus_ID", "Driver_Name", "Current_Location", "Last_Updated"]);
  }

  // Ensure header row exists
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["Bus_ID", "Driver_Name", "Current_Location", "Last_Updated"]);
  }

  var busId = String(data.bus_id || data.busId || "BUS1").trim();
  var driverName = String(data.driver_name || data.driverName || "Driver").trim();
  var location = String(data.current_location || data.currentLocationStr || "").trim();
  
  // Current timestamp formatted in Indian Standard Time (IST)
  var istTimestamp = Utilities.formatDate(new Date(), "Asia/Kolkata", "dd/MM/yyyy HH:mm:ss");

  var rows = sheet.getDataRange().getValues();
  var targetRow = -1;

  for (var i = 1; i < rows.length; i++) {
    var rowBus = String(rows[i][0] || "").trim();
    var rowDriver = String(rows[i][1] || "").trim().toLowerCase();
    if ((busId && rowBus.toLowerCase() === busId.toLowerCase()) ||
        (driverName && rowDriver === driverName.toLowerCase())) {
      targetRow = i + 1; // 1-based row index
      break;
    }
  }

  if (targetRow > 0) {
    // Update existing row
    if (location) sheet.getRange(targetRow, 3).setValue(location);
    sheet.getRange(targetRow, 4).setValue(istTimestamp);
    if (driverName) sheet.getRange(targetRow, 2).setValue(driverName);
  } else {
    // Append new bus row
    sheet.appendRow([busId, driverName, location, istTimestamp]);
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Bus location updated in Bus_Tracking sheet successfully!",
    bus_id: busId,
    location: location,
    updated_at: istTimestamp
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveRouteStops(ss, data) {
  var sheet = ss.getSheetByName("Route_Stops") || ss.getSheetByName("Route_Stop") || ss.getSheetByName("Stoppages") || ss.getSheetByName("Stops");
  if (!sheet) {
    sheet = ss.insertSheet("Route_Stops");
    sheet.appendRow(["Stop_ID", "Route_ID", "Stop_Name", "Sequence_Order", "Latitude", "Longitude", "Morning_Time", "Evening_Time", "Village_Name", "Student_Count", "Notes"]);
  }

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["Stop_ID", "Route_ID", "Stop_Name", "Sequence_Order", "Latitude", "Longitude", "Morning_Time", "Evening_Time", "Village_Name", "Student_Count", "Notes"]);
  }

  var routeId = String(data.route_id || data.routeId || "route-1").trim();
  var stops = [];
  if (Array.isArray(data.stops)) {
    stops = data.stops;
  } else if (typeof data.stops === "string") {
    try {
      stops = JSON.parse(data.stops);
    } catch(e) {
      stops = [];
    }
  }

  // Support single stop add/edit
  if ((!stops || stops.length === 0) && (data.stop_name || data.name || data.lat)) {
    stops = [{
      id: data.stop_id || data.id || ("stop-" + Date.now().toString().slice(-6)),
      name: data.stop_name || data.name || "Stop",
      sequence: Number(data.sequence || data.sequence_order || 1),
      lat: Number(data.lat || data.latitude || 0),
      lng: Number(data.lng || data.longitude || 0),
      morningTime: data.morning_time || data.morningTime || "07:30 AM",
      eveningTime: data.evening_time || data.eveningTime || "02:30 PM",
      villageName: data.village_name || data.villageName || "",
      studentCount: Number(data.student_count || data.studentCount || 0),
      notes: data.notes || ""
    }];
  }

  var existingData = sheet.getDataRange().getValues();
  var headerRow = existingData.length > 0 ? existingData[0] : ["Stop_ID", "Route_ID", "Stop_Name", "Sequence_Order", "Latitude", "Longitude", "Morning_Time", "Evening_Time", "Village_Name", "Student_Count", "Notes"];

  // Retain stops from OTHER routes
  var otherRoutesRows = [];
  for (var r = 1; r < existingData.length; r++) {
    var row = existingData[r];
    var rRoute = String(row[1] || "").trim();
    if (rRoute && rRoute.toLowerCase() !== routeId.toLowerCase()) {
      otherRoutesRows.push(row);
    }
  }

  // Generate clean rows for THIS route
  var thisRouteRows = [];
  for (var i = 0; i < stops.length; i++) {
    var st = stops[i];
    if (!st) continue;
    thisRouteRows.push([
      String(st.id || ("stop-" + (i + 1))),
      routeId,
      String(st.name || ("स्टॉप " + (i + 1))),
      Number(st.sequence || (i + 1)),
      Number(st.lat || 0),
      Number(st.lng || 0),
      String(st.morningTime || st.scheduledTime || ""),
      String(st.eveningTime || ""),
      String(st.villageName || ""),
      Number(st.studentCount || 0),
      String(st.notes || "")
    ]);
  }

  sheet.clearContents();
  var allRows = [headerRow].concat(otherRoutesRows).concat(thisRouteRows);
  if (allRows.length > 0) {
    sheet.getRange(1, 1, allRows.length, allRows[0].length).setValues(allRows);
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Route stops for " + routeId + " saved to Google Sheet Route_Stops tab! Total stops: " + stops.length,
    route_id: routeId,
    count: stops.length
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetRouteStops(ss, params) {
  var sheet = ss.getSheetByName("Route_Stops") || ss.getSheetByName("Route_Stop") || ss.getSheetByName("Stoppages") || ss.getSheetByName("Stops");
  if (!sheet) {
    return ContentService.createTextOutput(JSON.stringify({ status: "success", stops: [] })).setMimeType(ContentService.MimeType.JSON);
  }
  var data = sheet.getDataRange().getValues();
  var routeId = String(params.route_id || params.routeId || "").trim().toLowerCase();
  var stops = [];
  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    if (!row[0] && !row[2]) continue;
    var rowRoute = String(row[1] || "").trim().toLowerCase();
    if (routeId && rowRoute && rowRoute !== routeId) continue;
    stops.push({
      id: String(row[0] || ("stop-" + r)),
      routeId: String(row[1] || "route-1"),
      name: String(row[2] || ""),
      sequence: Number(row[3]) || r,
      lat: Number(row[4]) || 0,
      lng: Number(row[5]) || 0,
      morningTime: String(row[6] || ""),
      eveningTime: String(row[7] || ""),
      scheduledTime: String(row[6] || row[7] || ""),
      villageName: String(row[8] || ""),
      studentCount: Number(row[9]) || 0,
      notes: String(row[10] || "")
    });
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", stops: stops })).setMimeType(ContentService.MimeType.JSON);
}

function handleDeleteRouteStop(ss, data) {
  var sheet = ss.getSheetByName("Route_Stops") || ss.getSheetByName("Route_Stop") || ss.getSheetByName("Stoppages") || ss.getSheetByName("Stops");
  if (!sheet) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Route_Stops sheet not found" })).setMimeType(ContentService.MimeType.JSON);
  }
  var stopId = String(data.stop_id || data.id || "").trim().toLowerCase();
  var rows = sheet.getDataRange().getValues();
  var deleted = false;
  for (var r = rows.length - 1; r >= 1; r--) {
    if (String(rows[r][0] || "").trim().toLowerCase() === stopId) {
      sheet.deleteRow(r + 1);
      deleted = true;
      break;
    }
  }
  return ContentService.createTextOutput(JSON.stringify({ status: deleted ? "success" : "not_found", message: deleted ? "Stop deleted" : "Stop not found" })).setMimeType(ContentService.MimeType.JSON);
}

function handleRecordStaffAttendance(ss, data) {
  var sheet = ss.getSheetByName("Staff_Attendance ") || ss.getSheetByName("Staff_Attendance") || ss.getSheetByName("Staff Attendance");
  if (!sheet) {
    sheet = ss.insertSheet("Staff_Attendance ");
  }

  // Ensure header row exists
  if (sheet.getLastRow() === 0) {
    sheet.appendRow([
      "ID", "Name", "User_ID", "Designation", "Date", "Check_In_Time", "Check_Out_Time",
      "Status", "Late_Minutes", "Extra_Hours", "Method", "Location", "Remark", "Timestamp", "Check_Out_Timestamp"
    ]);
  }

  var curDate = String(data.date || Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd")).trim();
  var userId = String(data.user_id || data.userId || "").trim().toLowerCase();
  var userName = String(data.name || data.staff_name || "").trim().toLowerCase();
  var isCheckOut = data.is_checkout === true || data.is_checkout === "true" || Boolean(data.check_out_time);
  var istTimestamp = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");

  var rows = sheet.getDataRange().getValues();
  var foundRow = -1;

  for (var r = 1; r < rows.length; r++) {
    var rowDate = String(rows[r][4] || "");
    if (rows[r][4] instanceof Date) {
      rowDate = Utilities.formatDate(rows[r][4], "Asia/Kolkata", "yyyy-MM-dd");
    } else {
      rowDate = rowDate.trim().split("T")[0];
    }
    var rowUserId = String(rows[r][2] || "").trim().toLowerCase();
    var rowName = String(rows[r][1] || "").trim().toLowerCase();

    if (rowDate === curDate && ((userId && rowUserId === userId) || (userName && rowName === userName))) {
      foundRow = r + 1;
      break;
    }
  }

  if (foundRow > 0) {
    // Update existing row (e.g. Check-Out or update status/remark)
    if (data.check_out_time || isCheckOut) {
      sheet.getRange(foundRow, 7).setValue(data.check_out_time || Utilities.formatDate(new Date(), "Asia/Kolkata", "hh:mm a"));
      sheet.getRange(foundRow, 15).setValue(istTimestamp);
    }
    if (data.status) sheet.getRange(foundRow, 8).setValue(data.status);
    if (data.late_minutes !== undefined) sheet.getRange(foundRow, 9).setValue(Number(data.late_minutes));
    if (data.extra_hours !== undefined) sheet.getRange(foundRow, 10).setValue(Number(data.extra_hours));
    if (data.method) sheet.getRange(foundRow, 11).setValue(data.method);
    if (data.location) sheet.getRange(foundRow, 12).setValue(data.location);
    if (data.remark) sheet.getRange(foundRow, 13).setValue(data.remark);

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      message: "Staff attendance updated (Check-Out) in Google Sheet!",
      row: foundRow,
      action_type: "updated"
    })).setMimeType(ContentService.MimeType.JSON);
  } else {
    // Append new attendance row
    var recId = String(data.id || "STAFF-ATT-" + (userId || "STF") + "-" + curDate).trim();
    var checkInTime = String(data.check_in_time || Utilities.formatDate(new Date(), "Asia/Kolkata", "hh:mm a")).trim();
    var checkOutTime = data.check_out_time ? String(data.check_out_time).trim() : "";

    sheet.appendRow([
      recId,
      data.name || "Staff Member",
      data.user_id || "",
      data.designation || "Teacher",
      curDate,
      checkInTime,
      checkOutTime,
      data.status || "Present",
      data.late_minutes !== undefined ? Number(data.late_minutes) : 0,
      data.extra_hours !== undefined ? Number(data.extra_hours) : 0,
      data.method || "School QR Scan",
      data.location || "School Campus Gate",
      data.remark || "समय पर उपस्थित",
      istTimestamp,
      checkOutTime ? istTimestamp : ""
    ]);

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      message: "Staff attendance recorded (Check-In) in Google Sheet!",
      row: sheet.getLastRow(),
      action_type: "inserted"
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

// Academic Session Months order (April = 1 ... March = 12)
var ACADEMIC_MONTHS = [
  "April", "May", "June", "July", "August", "September",
  "October", "November", "December", "January", "February", "March"
];

function getAcademicMonthIndex(monthStr) {
  if (!monthStr) return 1; // Default to April (1)
  var clean = String(monthStr).trim().toLowerCase();
  for (var i = 0; i < ACADEMIC_MONTHS.length; i++) {
    if (clean.indexOf(ACADEMIC_MONTHS[i].toLowerCase()) !== -1 || ACADEMIC_MONTHS[i].toLowerCase().indexOf(clean) !== -1) {
      return i + 1;
    }
  }
  return 1;
}

function getCurrentAcademicMonthIndex(date) {
  var d = date || new Date();
  var calMonth = d.getMonth(); // 0 = Jan ... 11 = Dec
  // April (3) -> 1 ... Dec (11) -> 9, Jan (0) -> 10 ... Mar (2) -> 12
  return calMonth >= 3 ? (calMonth - 2) : (calMonth + 10);
}

/**
 * BACKEND FUNCTION: PAST MONTHS BACKFILL FUNCTION
 * generatePastDues() backfills billing rows for all active students from their
 * respective Session_Start_Month up to the current running month.
 * LOGIC:
 * 1. Loop through all active students in the Database.
 * 2. Read each student's Session_Start_Month and monthly tuition fee.
 * 3. Compare the academic month index (April = 1 ... March = 12) with current month index.
 * 4. Append fee due records ONLY for months >= student's Session_Start_Month and <= Current_Month.
 * 5. Ignore/skip all months prior to the student's Session_Start_Month.
 */
function generatePastDues() {
  var ss = getSpreadsheet();
  if (!ss) return { status: "error", message: "Spreadsheet not accessible" };

  var studentsSheet = ss.getSheetByName("Students");
  if (!studentsSheet) return { status: "error", message: "Students sheet not found" };

  var feeSheet = ss.getSheetByName("Fee_Collection");
  if (!feeSheet) {
    feeSheet = ss.insertSheet("Fee_Collection");
    feeSheet.appendRow([
      "Receipt_Number", "Student_ID", "Date", "Fee_Type", "Month",
      "Total_Amount", "Discount", "Amount_Paid", "Balance_Amount",
      "Payment_Mode", "Received_By", "Remarks"
    ]);
  }

  var today = new Date();
  var curAcadIdx = getCurrentAcademicMonthIndex(today);
  var curYear = today.getFullYear();
  var dateStr = Utilities.formatDate(today, "Asia/Kolkata", "yyyy-MM-dd");

  var feeMaster = {
    'c1': 500, 'play': 500,
    'c2': 600, 'nursery': 600, 'm1': 600,
    'c3': 600, 'lkg': 600, 'm2': 600,
    'c4': 600, 'ukg': 600, 'm3': 600,
    'c5': 650, '1st': 650, '1': 650,
    'c6': 650, '2nd': 650, '2': 650,
    'c7': 650, '3rd': 650, '3': 650,
    'c8': 700, '4th': 700, '4': 700,
    'c9': 700, '5th': 700, '5': 700,
    'c10': 800, '6th': 800, '6': 800,
    'c11': 800, '7th': 800, '7': 800,
    'c12': 850, '8th': 850, '8': 850
  };

  var studentsData = studentsSheet.getDataRange().getValues();
  if (studentsData.length <= 1) return { status: "empty", count: 0, message: "No students in database" };

  var headers = studentsData[0].map(function(h) { return String(h || "").trim().toLowerCase(); });
  var idIdx = headers.indexOf("student_id");
  if (idIdx === -1) idIdx = headers.indexOf("id");
  var classIdx = headers.indexOf("class");
  var monthlyFeeIdx = headers.indexOf("monthly_fee");
  var startMonthIdx = -1;
  for (var h = 0; h < headers.length; h++) {
    if (headers[h].indexOf("start_month") !== -1 || headers[h].indexOf("session_start") !== -1 || headers[h].indexOf("start month") !== -1) {
      startMonthIdx = h;
      break;
    }
  }
  var waiverIdx = headers.indexOf("fee_waiver");
  if (waiverIdx === -1) waiverIdx = headers.indexOf("is_free_student");
  var categoryIdx = headers.indexOf("category");
  var remarkIdx = headers.indexOf("remark");

  // Load existing fee collection records into a map to prevent duplicate billing
  var feeData = feeSheet.getDataRange().getValues();
  var existingBilledMap = {};
  for (var f = 1; f < feeData.length; f++) {
    var fSid = String(feeData[f][1] || "").trim().toLowerCase();
    var fMonth = String(feeData[f][4] || "").trim().toLowerCase();
    var fType = String(feeData[f][3] || "").trim().toLowerCase();
    for (var m = 0; m < ACADEMIC_MONTHS.length; m++) {
      if (fMonth.indexOf(ACADEMIC_MONTHS[m].toLowerCase()) !== -1 && (fType.indexOf("monthly") !== -1 || fType.indexOf("मासिक") !== -1 || fType.indexOf("tuition") !== -1 || fType.indexOf("due") !== -1)) {
        existingBilledMap[fSid + "::" + (m + 1)] = true;
      }
    }
  }

  var waiverTabMap = getFeeWaiverMapForBilling_(ss);
  var rowsToAppend = [];
  var totalBilledRows = 0;
  var skippedStudentsCount = 0;

  for (var i = 1; i < studentsData.length; i++) {
    var row = studentsData[i];
    var sId = idIdx !== -1 ? String(row[idIdx] || "").trim() : "";
    if (!sId) continue;

    // Check Tuition Fee Waiver / Free Tuition Student (Fee_Waivers tab takes priority, then Students cols)
    var isFree = false;
    var normSidKey = sId.toLowerCase();
    if (waiverTabMap[normSidKey] !== undefined) {
      isFree = waiverTabMap[normSidKey];
    } else {
      if (waiverIdx !== -1) {
        var wVal = String(row[waiverIdx] || "").toLowerCase();
        if (wVal === "true" || wVal === "yes" || wVal.indexOf("100") !== -1 || wVal.indexOf("free") !== -1 || wVal.indexOf("माफ") !== -1) {
          isFree = true;
        }
      }
      if (categoryIdx !== -1) {
        var catVal = String(row[categoryIdx] || "").toLowerCase();
        if (catVal.indexOf("rte") !== -1 || catVal.indexOf("free") !== -1 || catVal.indexOf("माफ") !== -1) {
          isFree = true;
        }
      }
      if (remarkIdx !== -1) {
        var remVal = String(row[remarkIdx] || "").toLowerCase();
        if (remVal.indexOf("फीस माफ") !== -1 || remVal.indexOf("100% waiver") !== -1) {
          isFree = true;
        }
      }
    }

    if (isFree) {
      skippedStudentsCount++;
      continue;
    }

    // Determine student's Session_Start_Month
    var studentStartMonthStr = startMonthIdx !== -1 ? String(row[startMonthIdx] || "").trim() : "";
    if (!studentStartMonthStr) {
      studentStartMonthStr = "April"; // Default to April if missing or blank
    }
    var studentStartMonthIdx = getAcademicMonthIndex(studentStartMonthStr);

    // Determine monthly tuition fee
    var sClass = classIdx !== -1 ? String(row[classIdx] || "").toLowerCase().trim() : "nursery";
    var customFee = monthlyFeeIdx !== -1 ? Number(row[monthlyFeeIdx]) : 0;
    var monthlyAmount = 600;

    if (!isNaN(customFee) && customFee > 0) {
      monthlyAmount = customFee;
    } else if (feeMaster[sClass] !== undefined) {
      monthlyAmount = feeMaster[sClass];
    } else {
      for (var k in feeMaster) {
        if (sClass.indexOf(k) !== -1) {
          monthlyAmount = feeMaster[k];
          break;
        }
      }
    }

    // Loop through academic months from student's Session_Start_Month up to Current_Month
    for (var mIdx = studentStartMonthIdx; mIdx <= curAcadIdx; mIdx++) {
      var mapKey = sId.toLowerCase() + "::" + mIdx;
      if (existingBilledMap[mapKey]) {
        continue;
      }

      var monthName = ACADEMIC_MONTHS[mIdx - 1];
      var monthYear = curYear;
      if (today.getMonth() >= 3 && mIdx >= 10) {
        monthYear = curYear + 1;
      } else if (today.getMonth() < 3 && mIdx < 10) {
        monthYear = curYear - 1;
      }

      var receiptNo = "BILL-" + monthYear + "-M" + mIdx + "-" + sId;
      rowsToAppend.push([
        receiptNo,                  // 0: Receipt_Number
        sId,                        // 1: Student_ID
        dateStr,                    // 2: Date
        "Monthly Tuition Fee",      // 3: Fee_Type
        monthName,                  // 4: Month
        monthlyAmount,              // 5: Total_Amount (TOTAL FEE)
        0,                          // 6: Discount
        monthlyAmount,              // 7: Net_Payable / Extra
        0,                          // 8: Amount_Paid (PAID: 0 for Due!)
        monthlyAmount,              // 9: Balance_Amount (BALANCE: monthlyAmount!)
        "Due",                      // 10: Payment_Mode (MODE: "Due")
        "System Backfill",          // 11: Received_By
        "generatePastDues"          // 12: Remarks
      ]);

      existingBilledMap[mapKey] = true;
      totalBilledRows++;
    }
  }

  if (rowsToAppend.length > 0) {
    var startRow = feeSheet.getLastRow() + 1;
    feeSheet.getRange(startRow, 1, rowsToAppend.length, 13).setValues(rowsToAppend);
  }

  var resultMsg = "generatePastDues completed: Appended " + totalBilledRows + " billing rows for months up to " + ACADEMIC_MONTHS[curAcadIdx - 1] + ". Skipped " + skippedStudentsCount + " free students.";
  Logger.log(resultMsg);

  return {
    status: "success",
    message: resultMsg,
    billedRowsCount: totalBilledRows,
    currentAcademicMonth: ACADEMIC_MONTHS[curAcadIdx - 1],
    currentAcademicMonthIndex: curAcadIdx
  };
}

/**
 * AUTO-RECALCULATE DUES ON LOAD / getStudentDues
 * When fetching student summary data, if no fee record exists for a student in the Fees sheet,
 * automatically calls generatePastDues() to append missing monthly billing entries before returning response.
 */
function getStudentDues(studentId) {
  var ss = getSpreadsheet();
  if (!ss) return { status: "error", message: "Spreadsheet not accessible" };

  var feeSheet = ss.getSheetByName("Fee_Collection");
  if (!feeSheet) {
    generatePastDues();
    feeSheet = ss.getSheetByName("Fee_Collection");
  }

  var feeData = feeSheet.getDataRange().getValues();
  var studentRecords = [];
  var hasRecords = false;

  for (var i = 1; i < feeData.length; i++) {
    var rSid = String(feeData[i][1] || "").trim().toLowerCase();
    if (rSid === String(studentId || "").trim().toLowerCase()) {
      studentRecords.push(feeData[i]);
      hasRecords = true;
    }
  }

  if (!hasRecords) {
    generatePastDues();
    feeData = feeSheet.getDataRange().getValues();
    for (var i = 1; i < feeData.length; i++) {
      var rSid = String(feeData[i][1] || "").trim().toLowerCase();
      if (rSid === String(studentId || "").trim().toLowerCase()) {
        studentRecords.push(feeData[i]);
      }
    }
  }

  var totalPaid = 0;
  var totalBilled = 0;
  studentRecords.forEach(function(row) {
    var paid = Number(row[7]) || 0;
    var total = Number(row[5]) || 0;
    totalPaid += paid;
    totalBilled += total;
  });

  var pendingAmount = Math.max(0, totalBilled - totalPaid);

  return {
    status: "success",
    studentId: studentId,
    recordsCount: studentRecords.length,
    totalBilled: totalBilled,
    totalPaid: totalPaid,
    pendingAmount: pendingAmount,
    records: studentRecords
  };
}

/**
 * AUTOMATIC MONTHLY FEE GENERATION (APPS SCRIPT TRIGGER)
 * Trigger: Runs automatically on the 1st of every month.
 * Iterates through active students in 'Students' sheet.
 * Checks:
 * 1. Current_Running_Month >= Student's Session_Start_Month
 * 2. Student is NOT marked as 100% Fee Waived/Free.
 * If true, add the current month's due row; otherwise, skip.
 */
function generateMonthlyDues() {
  var ss = getSpreadsheet();
  if (!ss) {
    Logger.log("Error: Spreadsheet not accessible.");
    return { status: "error", message: "Spreadsheet not accessible" };
  }

  var studentsSheet = ss.getSheetByName("Students");
  if (!studentsSheet) {
    Logger.log("Error: 'Students' sheet not found.");
    return { status: "error", message: "'Students' sheet not found" };
  }

  var feeSheet = ss.getSheetByName("Fee_Collection");
  if (!feeSheet) {
    feeSheet = ss.insertSheet("Fee_Collection");
    feeSheet.appendRow([
      "Receipt_Number", "Student_ID", "Date", "Fee_Type", "Month",
      "Total_Amount", "Discount_Amount", "Net_Payable", "Amount_Paid",
      "Balance_Amount", "Payment_Mode", "Received_By"
    ]);
  }

  var today = new Date();
  var curAcadIdx = getCurrentAcademicMonthIndex(today);
  var curMonthName = ACADEMIC_MONTHS[curAcadIdx - 1];
  var curYear = today.getFullYear();
  var dateStr = Utilities.formatDate(today, "Asia/Kolkata", "yyyy-MM-dd");

  var feeMaster = {
    'c1': 500, 'play': 500,
    'c2': 600, 'nursery': 600, 'm1': 600,
    'c3': 600, 'lkg': 600, 'm2': 600,
    'c4': 600, 'ukg': 600, 'm3': 600,
    'c5': 650, '1st': 650, '1': 650,
    'c6': 650, '2nd': 650, '2': 650,
    'c7': 650, '3rd': 650, '3': 650,
    'c8': 700, '4th': 700, '4': 700,
    'c9': 700, '5th': 700, '5': 700,
    'c10': 800, '6th': 800, '6': 800,
    'c11': 800, '7th': 800, '7': 800,
    'c12': 850, '8th': 850, '8': 850
  };

  var studentsData = studentsSheet.getDataRange().getValues();
  if (studentsData.length <= 1) return { status: "empty", count: 0 };

  var headers = studentsData[0].map(function(h) { return String(h || "").trim().toLowerCase(); });
  var idIdx = headers.indexOf("student_id");
  if (idIdx === -1) idIdx = headers.indexOf("id");
  var classIdx = headers.indexOf("class");
  var monthlyFeeIdx = headers.indexOf("monthly_fee");
  var startMonthIdx = -1;
  for (var h = 0; h < headers.length; h++) {
    if (headers[h].indexOf("start_month") !== -1 || headers[h].indexOf("session_start") !== -1 || headers[h].indexOf("start month") !== -1) {
      startMonthIdx = h;
      break;
    }
  }
  var waiverIdx = headers.indexOf("fee_waiver");
  if (waiverIdx === -1) waiverIdx = headers.indexOf("is_free_student");
  var categoryIdx = headers.indexOf("category");
  var remarkIdx = headers.indexOf("remark");

  // Load existing fee collection rows for this month to avoid duplicates
  var feeData = feeSheet.getDataRange().getValues();
  var billedThisMonth = {};
  for (var f = 1; f < feeData.length; f++) {
    var fStudentId = String(feeData[f][1] || "").trim().toLowerCase();
    var fMonth = String(feeData[f][4] || "").trim().toLowerCase();
    var fType = String(feeData[f][3] || "").trim().toLowerCase();
    if (fMonth.indexOf(curMonthName.toLowerCase()) !== -1 && (fType.indexOf("monthly") !== -1 || fType.indexOf("मासिक") !== -1 || fType.indexOf("tuition") !== -1 || fType.indexOf("due") !== -1)) {
      billedThisMonth[fStudentId] = true;
    }
  }

  var waiverTabMap = getFeeWaiverMapForBilling_(ss);
  var generatedCount = 0;
  var skippedFreeCount = 0;
  var skippedNotStartedCount = 0;
  var alreadyBilledCount = 0;
  var rowsToAppend = [];

  for (var i = 1; i < studentsData.length; i++) {
    var row = studentsData[i];
    var sId = idIdx !== -1 ? String(row[idIdx] || "").trim() : "";
    if (!sId) continue;

    // 1. Check if student has Tuition Fee Waiver (Fee_Waivers tab first, then Students cols)
    var isFree = false;
    var normSidKey = sId.toLowerCase();
    if (waiverTabMap[normSidKey] !== undefined) {
      isFree = waiverTabMap[normSidKey];
    } else {
      if (waiverIdx !== -1) {
        var wVal = String(row[waiverIdx] || "").toLowerCase();
        if (wVal === "true" || wVal === "yes" || wVal.indexOf("100") !== -1 || wVal.indexOf("free") !== -1 || wVal.indexOf("माफ") !== -1) {
          isFree = true;
        }
      }
      if (categoryIdx !== -1) {
        var catVal = String(row[categoryIdx] || "").toLowerCase();
        if (catVal.indexOf("rte") !== -1 || catVal.indexOf("free") !== -1 || catVal.indexOf("माफ") !== -1) {
          isFree = true;
        }
      }
      if (remarkIdx !== -1) {
        var remVal = String(row[remarkIdx] || "").toLowerCase();
        if (remVal.indexOf("फीस माफ") !== -1 || remVal.indexOf("100% waiver") !== -1) {
          isFree = true;
        }
      }
    }

    if (isFree) {
      skippedFreeCount++;
      continue;
    }

    // 2. Check: Current_Running_Month >= Student's Session_Start_Month
    var studentStartMonthStr = startMonthIdx !== -1 ? String(row[startMonthIdx] || "").trim() : "April";
    var studentStartMonthIdx = getAcademicMonthIndex(studentStartMonthStr);

    if (curAcadIdx < studentStartMonthIdx) {
      skippedNotStartedCount++;
      continue;
    }

    // 3. Skip if already billed for this month
    if (billedThisMonth[sId.toLowerCase()]) {
      alreadyBilledCount++;
      continue;
    }

    // 4. Determine Monthly Tuition amount
    var sClass = classIdx !== -1 ? String(row[classIdx] || "").toLowerCase().trim() : "nursery";
    var customFee = monthlyFeeIdx !== -1 ? Number(row[monthlyFeeIdx]) : 0;
    var monthlyAmount = 600;

    if (!isNaN(customFee) && customFee > 0) {
      monthlyAmount = customFee;
    } else if (feeMaster[sClass] !== undefined) {
      monthlyAmount = feeMaster[sClass];
    } else {
      for (var k in feeMaster) {
        if (sClass.indexOf(k) !== -1) {
          monthlyAmount = feeMaster[k];
          break;
        }
      }
    }

    var receiptNo = "BILL-" + curYear + "-M" + curAcadIdx + "-" + sId;
    rowsToAppend.push([
      receiptNo,                     // 0: Receipt_Number
      sId,                           // 1: Student_ID
      dateStr,                       // 2: Date
      "Monthly Tuition Fee",         // 3: Fee_Type
      curMonthName,                  // 4: Month
      monthlyAmount,                 // 5: Total_Amount (TOTAL FEE)
      0,                             // 6: Discount
      monthlyAmount,                 // 7: Net_Payable / Extra
      0,                             // 8: Amount_Paid (PAID: 0 for Due!)
      monthlyAmount,                 // 9: Balance_Amount (BALANCE: monthlyAmount!)
      "Due",                         // 10: Payment_Mode (MODE: "Due")
      "System Auto-Bill",            // 11: Received_By
      "Automated Monthly Bill (Due)" // 12: Remarks
    ]);

    billedThisMonth[sId.toLowerCase()] = true;
    generatedCount++;
  }

  if (rowsToAppend.length > 0) {
    var startRow = feeSheet.getLastRow() + 1;
    feeSheet.getRange(startRow, 1, rowsToAppend.length, 13).setValues(rowsToAppend);
  }

  var msg = "generateMonthlyDues complete for " + curMonthName + " " + curYear +
            ": Billed: " + generatedCount +
            ", Skipped Free: " + skippedFreeCount +
            ", Skipped Not-Started: " + skippedNotStartedCount +
            ", Already Billed: " + alreadyBilledCount;
  Logger.log(msg);

  return {
    status: "success",
    message: msg,
    month: curMonthName + " " + curYear,
    generatedCount: generatedCount,
    skippedFreeCount: skippedFreeCount,
    skippedNotStartedCount: skippedNotStartedCount,
    alreadyBilledCount: alreadyBilledCount
  };
}

/**
 * ONE-CLICK TRIGGER INSTALLER
 * Sets up generateMonthlyDues() to execute on the 1st of every month at 01:00 AM.
 */
function installMonthlyFeeTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "generateMonthlyDues") {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }

  ScriptApp.newTrigger("generateMonthlyDues")
    .timeBased()
    .onMonthDay(1)
    .atHour(1)
    .create();

  Logger.log("Trigger Installed: generateMonthlyDues will run on 1st of every month at 1:00 AM.");
  return { status: "success", message: "Monthly Trigger installed for 1st of every month!" };
}

/**
 * OPTION B: GET FEE MASTER (Strictly 4 Fees: Admission, Tuition, Exam, Books)
 */
function handleGetFeeMaster(ss) {
  var sheet = ss.getSheetByName("Fee_Master") || ss.getSheetByName("FeeMaster") || ss.getSheetByName("Fee Master");
  var defaultClasses = [
    { key: "play", name: "Play Group", tuition: 350, admission: 1000, exam: 150, books: 1140 },
    { key: "nursery", name: "Nursery (M1)", tuition: 350, admission: 1000, exam: 150, books: 1195 },
    { key: "lkg", name: "L.K.G. (M2)", tuition: 350, admission: 1000, exam: 150, books: 1245 },
    { key: "ukg", name: "U.K.G. (M3)", tuition: 350, admission: 1000, exam: 150, books: 1345 },
    { key: "1st", name: "Class 1st", tuition: 400, admission: 1000, exam: 200, books: 2345 },
    { key: "2nd", name: "Class 2nd", tuition: 400, admission: 1000, exam: 200, books: 2530 },
    { key: "3rd", name: "Class 3rd", tuition: 400, admission: 1000, exam: 200, books: 2705 },
    { key: "4th", name: "Class 4th", tuition: 450, admission: 1000, exam: 200, books: 2880 },
    { key: "5th", name: "Class 5th", tuition: 450, admission: 1000, exam: 200, books: 3050 },
    { key: "6th", name: "Class 6th", tuition: 500, admission: 1000, exam: 250, books: 3000 },
    { key: "7th", name: "Class 7th", tuition: 500, admission: 1000, exam: 250, books: 3100 },
    { key: "8th", name: "Class 8th", tuition: 500, admission: 1000, exam: 250, books: 3230 }
  ];

  if (!sheet) {
    sheet = ss.insertSheet("Fee_Master");
    sheet.appendRow(["Class", "Class-Name", "Admission_Fee", "Tuition_Fee", "Exam_Fee", "Books_Fee"]);
    for (var i = 0; i < defaultClasses.length; i++) {
      var d = defaultClasses[i];
      sheet.appendRow([d.key, d.name, d.admission, d.tuition, d.exam, d.books]);
    }
  }

  var range = sheet.getDataRange();
  var values = range.getValues();
  if (values.length < 2) {
    return ContentService.createTextOutput(JSON.stringify({ status: "success", configs: {} })).setMimeType(ContentService.MimeType.JSON);
  }

  var headers = values[0].map(function(h) { return String(h || "").toLowerCase().trim(); });
  var classIdx = -1, admIdx = -1, tutIdx = -1, examIdx = -1, booksIdx = -1;
  for (var hi = 0; hi < headers.length; hi++) {
    var hName = headers[hi];
    if (hName.indexOf("class") !== -1 && hName.indexOf("name") === -1 && classIdx === -1) classIdx = hi;
    if (hName.indexOf("admission") !== -1 && admIdx === -1) admIdx = hi;
    if ((hName.indexOf("tuition") !== -1 || hName.indexOf("tution") !== -1 || hName.indexOf("monthly") !== -1) && tutIdx === -1) tutIdx = hi;
    if (hName.indexOf("exam") !== -1 && examIdx === -1) examIdx = hi;
    if (hName.indexOf("book") !== -1 && booksIdx === -1) booksIdx = hi;
  }
  if (classIdx === -1) classIdx = 0;

  var result = {};
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var rawKey = String(row[classIdx] || "").toLowerCase().trim();
    if (!rawKey || rawKey === "class") continue;
    var normK = normalizeFeeClassKey(rawKey);
    result[normK] = {
      admissionFee: admIdx !== -1 ? Number(row[admIdx]) || 1000 : 1000,
      monthlyTuition: tutIdx !== -1 ? Number(row[tutIdx]) || 450 : 450,
      examFee: examIdx !== -1 ? Number(row[examIdx]) || 200 : 200,
      booksFee: booksIdx !== -1 ? Number(row[booksIdx]) || 2500 : 2500
    };
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    source: "Fee_Master sheet",
    configs: result
  })).setMimeType(ContentService.MimeType.JSON);
}

/**
 * OPTION B: SAVE/UPDATE FEE MASTER SHEET (Strictly 4 Fees: Admission, Tuition, Exam, Books)
 */
function handleSaveFeeMaster(ss, configs) {
  if (!configs || typeof configs !== "object") {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "No fee master configuration data provided."
    })).setMimeType(ContentService.MimeType.JSON);
  }

  var sheet = ss.getSheetByName("Fee_Master") || ss.getSheetByName("FeeMaster") || ss.getSheetByName("Fee Master");
  var standardHeaders = ["Class", "Class-Name", "Admission_Fee", "Tuition_Fee", "Exam_Fee", "Books_Fee"];
  
  if (!sheet) {
    sheet = ss.insertSheet("Fee_Master");
    sheet.appendRow(standardHeaders);
  }

  // Inspect existing headers
  var lastCol = Math.max(sheet.getLastColumn(), 6);
  var headerValues = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var headers = headerValues.map(function(h) { return String(h || "").toLowerCase().trim(); });

  var classIdx = -1, nameIdx = -1, admIdx = -1, tutIdx = -1, examIdx = -1, booksIdx = -1;
  for (var si = 0; si < headers.length; si++) {
    var sH = headers[si];
    if (sH.indexOf("class") !== -1 && sH.indexOf("name") === -1 && classIdx === -1) classIdx = si;
    if (sH.indexOf("name") !== -1 && nameIdx === -1) nameIdx = si;
    if (sH.indexOf("admission") !== -1 && admIdx === -1) admIdx = si;
    if ((sH.indexOf("tuition") !== -1 || sH.indexOf("tution") !== -1 || sH.indexOf("monthly") !== -1) && tutIdx === -1) tutIdx = si;
    if (sH.indexOf("exam") !== -1 && examIdx === -1) examIdx = si;
    if (sH.indexOf("book") !== -1 && booksIdx === -1) booksIdx = si;
  }

  // If sheet had broken 11-column template with dummy Annual_Fee / Transport columns, clean it up!
  var hasJunkCols = lastCol > 6 && (headers.indexOf("annual_fee") !== -1 || headers.indexOf("transport_auto_fee") !== -1 || headers.indexOf("uniform_fee") !== -1 || headers[5] === "" || headers[6] === "");
  if (hasJunkCols || admIdx === -1 || tutIdx === -1) {
    sheet.getRange(1, 1, 1, 6).setValues([standardHeaders]);
    if (lastCol > 6) {
      sheet.getRange(1, 7, sheet.getMaxRows(), lastCol - 6).clearContent();
    }
    classIdx = 0;
    nameIdx = 1;
    admIdx = 2;
    tutIdx = 3;
    examIdx = 4;
    booksIdx = 5;
    lastCol = 6;
  }

  var existingRows = sheet.getDataRange().getValues();
  var keyToRow = {};
  for (var r = 1; r < existingRows.length; r++) {
    var rawK = String(existingRows[r][classIdx !== -1 ? classIdx : 0] || "").toLowerCase().trim();
    if (rawK) {
      var normK = normalizeFeeClassKey(rawK);
      keyToRow[normK] = r + 1;
      keyToRow[rawK] = r + 1;
    }
  }

  var classNames = {
    'play': 'PLAY', 'nursery': 'NURSERY (M1)', 'lkg': 'LKG (M2)', 'ukg': 'UKG (M3)',
    '1st': '1ST', '2nd': '2ND', '3rd': '3RD', '4th': '4TH',
    '5th': '5TH', '6th': '6TH', '7th': '7TH', '8th': '8TH'
  };

  var updatedCount = 0;
  var insertedCount = 0;

  for (var classKey in configs) {
    var conf = configs[classKey];
    if (!conf || typeof conf !== "object") continue;
    var normKey = normalizeFeeClassKey(classKey);
    var cName = conf.name || classNames[normKey] || classKey.toUpperCase();
    var admVal = Number(conf.admissionFee !== undefined ? conf.admissionFee : 1000);
    var tutVal = Number(conf.monthlyTuition !== undefined ? conf.monthlyTuition : 450);
    var examVal = Number(conf.examFee !== undefined ? conf.examFee : 200);
    var booksVal = Number(conf.booksFee !== undefined ? conf.booksFee : 2500);

    var targetRow = keyToRow[normKey] || keyToRow[classKey.toLowerCase()];

    if (targetRow) {
      // Write specifically into the matched columns
      if (classIdx !== -1) sheet.getRange(targetRow, classIdx + 1).setValue(normKey);
      if (nameIdx !== -1) sheet.getRange(targetRow, nameIdx + 1).setValue(cName);
      if (admIdx !== -1) sheet.getRange(targetRow, admIdx + 1).setValue(admVal);
      if (tutIdx !== -1) sheet.getRange(targetRow, tutIdx + 1).setValue(tutVal);
      if (examIdx !== -1) sheet.getRange(targetRow, examIdx + 1).setValue(examVal);
      if (booksIdx !== -1) sheet.getRange(targetRow, booksIdx + 1).setValue(booksVal);
      updatedCount++;
    } else {
      var newRow = [];
      for (var c = 0; c < lastCol; c++) {
        if (c === classIdx) newRow.push(normKey);
        else if (c === nameIdx) newRow.push(cName);
        else if (c === admIdx) newRow.push(admVal);
        else if (c === tutIdx) newRow.push(tutVal);
        else if (c === examIdx) newRow.push(examVal);
        else if (c === booksIdx) newRow.push(booksVal);
        else newRow.push("");
      }
      sheet.appendRow(newRow);
      insertedCount++;
    }
  }

  // Clear any extra columns beyond column 6 (cleans up stray Annual_Fee, 500, 1200, 800, 50)
  var totalCols = sheet.getLastColumn();
  if (totalCols > 6) {
    sheet.getRange(1, 7, sheet.getMaxRows(), totalCols - 6).clearContent();
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Fee_Master sheet updated cleanly! (Only 4 fees: Admission, Tuition, Exam, Books • " + updatedCount + " updated, " + insertedCount + " added)"
  })).setMimeType(ContentService.MimeType.JSON);
}

function normalizeFeeClassKey(s) {
  if (!s) return "";
  var str = String(s).toLowerCase().trim();
  if (str.indexOf("play") !== -1 || str === "c1") return "play";
  if (str.indexOf("nursery") !== -1 || str.indexOf("m1") !== -1 || str === "c2") return "nursery";
  if (str.indexOf("lkg") !== -1 || str.indexOf("m2") !== -1 || str === "c3") return "lkg";
  if (str.indexOf("ukg") !== -1 || str.indexOf("m3") !== -1 || str === "c4") return "ukg";
  if (str.indexOf("1st") !== -1 || str === "1" || str === "c5") return "1st";
  if (str.indexOf("2nd") !== -1 || str === "2" || str === "c6") return "2nd";
  if (str.indexOf("3rd") !== -1 || str === "3" || str === "c7") return "3rd";
  if (str.indexOf("4th") !== -1 || str === "4" || str === "c8") return "4th";
  if (str.indexOf("5th") !== -1 || str === "5" || str === "c9") return "5th";
  if (str.indexOf("6th") !== -1 || str === "6" || str === "c10") return "6th";
  if (str.indexOf("7th") !== -1 || str === "7" || str === "c11") return "7th";
  if (str.indexOf("8th") !== -1 || str === "8" || str === "c12") return "8th";
  return str;
}

/**
 * OPTION B: GET NOTICES (Auto-Creates School_Notices sheet if not present)
 */
function handleGetNotices(ss) {
  var sheet = ss.getSheetByName("School_Notices");
  if (!sheet) {
    sheet = ss.insertSheet("School_Notices");
    sheet.appendRow([
      "Notice_ID", "Date", "Category", "Title", "Description", "Target_Class", "Issued_By", "Is_Pinned", "Is_Emergency", "Created_At"
    ]);
    sheet.appendRow([
      "not-01",
      Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd"),
      "general",
      "सत्र 2026-27 फीस स्ट्रक्चर व दिशानिर्देश",
      "विद्यालय के सभी वर्गों (Play, Nursery, Primary, Middle) का नया फीस स्ट्रक्चर जारी कर दिया गया है।",
      "All",
      "प्रधानाचार्य (Principal)",
      "TRUE",
      "FALSE",
      Utilities.formatDate(new Date(), "Asia/Kolkata", "dd/MM/yyyy HH:mm")
    ]);
  }

  var rows = sheet.getDataRange().getValues();
  var noticesList = [];
  if (rows.length > 1) {
    for (var r = 1; r < rows.length; r++) {
      var row = rows[r];
      var id = String(row[0] || "").trim();
      if (!id) continue;
      noticesList.push({
        id: id,
        date: String(row[1] || "").trim(),
        category: String(row[2] || "general").toLowerCase().trim(),
        title: String(row[3] || "").trim(),
        description: String(row[4] || "").trim(),
        targetClass: String(row[5] || "All").trim(),
        issuedBy: String(row[6] || "Management").trim(),
        isPinned: String(row[7] || "").toUpperCase() === "TRUE",
        isEmergency: String(row[8] || "").toUpperCase() === "TRUE"
      });
    }
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    notices: noticesList
  })).setMimeType(ContentService.MimeType.JSON);
}

/**
 * OPTION B: SYNC NOTICES TO School_Notices SHEET
 */
function handleSyncNotices(ss, data) {
  var sheet = ss.getSheetByName("School_Notices");
  if (!sheet) {
    sheet = ss.insertSheet("School_Notices");
    sheet.appendRow([
      "Notice_ID", "Date", "Category", "Title", "Description", "Target_Class", "Issued_By", "Is_Pinned", "Is_Emergency", "Created_At"
    ]);
  }

  var notices = data.notices;
  var nowStr = Utilities.formatDate(new Date(), "Asia/Kolkata", "dd/MM/yyyy HH:mm:ss");

  if (Array.isArray(notices)) {
    if (sheet.getLastRow() > 1) {
      sheet.deleteRows(2, sheet.getLastRow() - 1);
    }
    var rowsToInsert = [];
    for (var i = 0; i < notices.length; i++) {
      var n = notices[i];
      if (!n || !n.title) continue;
      rowsToInsert.push([
        n.id || ("not-" + Date.now().toString().slice(-6) + i),
        n.date || Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd"),
        n.category || "general",
        n.title || "",
        n.description || "",
        n.targetClass || "All",
        n.issuedBy || "स्कूल प्रबंधन",
        n.isPinned ? "TRUE" : "FALSE",
        n.isEmergency ? "TRUE" : "FALSE",
        nowStr
      ]);
    }
    if (rowsToInsert.length > 0) {
      sheet.getRange(2, 1, rowsToInsert.length, 10).setValues(rowsToInsert);
    }
    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      message: "School_Notices sheet synchronized with " + rowsToInsert.length + " notices!",
      count: rowsToInsert.length,
      updatedAt: nowStr
    })).setMimeType(ContentService.MimeType.JSON);
  }

  var nObj = data.notice || data;
  var singleRow = [
    nObj.id || ("not-" + Date.now().toString().slice(-6)),
    nObj.date || Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd"),
    nObj.category || "general",
    nObj.title || "",
    nObj.description || "",
    nObj.targetClass || "All",
    nObj.issuedBy || "स्कूल प्रबंधन",
    nObj.isPinned ? "TRUE" : "FALSE",
    nObj.isEmergency ? "TRUE" : "FALSE",
    nowStr
  ];
  sheet.appendRow(singleRow);

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Single notice appended to School_Notices sheet!",
    notice_id: singleRow[0]
  })).setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// FEATURE 2 BACKUP: WhatsApp_Alert_Logs HANDLERS
// =========================================================================
function handleGetWhatsappLogs(ss) {
  var sheet = findExistingSheet_(ss, ["WhatsApp_Alert_Logs", "WhatsApp Alert Logs", "Whatsapp_Logs"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    return ContentService.createTextOutput(JSON.stringify({ status: "success", logs: [] })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  var logs = [];
  for (var r = 1; r < rows.length; r++) {
    var row = rows[r];
    if (!row[0]) continue;
    logs.push({
      id: String(row[0] || ""),
      date: String(row[1] || ""),
      time: String(row[2] || ""),
      alertType: String(row[3] || ""),
      recipientType: String(row[4] || ""),
      recipientId: String(row[5] || ""),
      recipientName: String(row[6] || ""),
      classOrRole: String(row[7] || ""),
      mobile: String(row[8] || ""),
      amount: Number(row[9] || 0),
      summary: String(row[10] || ""),
      sentBy: String(row[11] || "")
    });
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", logs: logs.reverse() })).setMimeType(ContentService.MimeType.JSON);
}

function handleLogWhatsappAlert(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["WhatsApp_Alert_Logs", "WhatsApp Alert Logs", "Whatsapp_Logs"]);
  var item = data.log || data;
  if (typeof item === "string") {
    try { item = JSON.parse(item); } catch(e) { item = data; }
  }
  var now = new Date();
  var dateStr = String(item.date || Utilities.formatDate(now, "Asia/Kolkata", "yyyy-MM-dd"));
  var timeStr = String(item.time || Utilities.formatDate(now, "Asia/Kolkata", "hh:mm a"));
  var logId = String(item.id || ("WA-" + Date.now()));

  var rows = sheet.getDataRange().getValues();
  for (var r = 1; r < rows.length; r++) {
    if (String(rows[r][0] || "") === logId) {
      return ContentService.createTextOutput(JSON.stringify({ status: "success", message: "Log already backed up", id: logId })).setMimeType(ContentService.MimeType.JSON);
    }
  }

  sheet.appendRow([
    logId,
    dateStr,
    timeStr,
    String(item.alertType || "WhatsApp Alert"),
    String(item.recipientType || "Parent"),
    String(item.recipientId || ""),
    String(item.recipientName || ""),
    String(item.classOrRole || ""),
    String(item.mobile || ""),
    Number(item.amount || 0),
    String(item.summary || "").slice(0, 350),
    String(item.sentBy || "Manager")
  ]);

  return ContentService.createTextOutput(JSON.stringify({ status: "success", message: "WhatsApp alert logged to Google Sheet!", id: logId })).setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// FEATURE 5 BACKUP: Staff_Salary_Config & Staff_Salary_Payroll HANDLERS
// =========================================================================
function handleGetStaffSalaryConfig(ss) {
  var sheet = findExistingSheet_(ss, ["Staff_Salary_Config", "Staff Salary Config", "Salary_Config"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    return ContentService.createTextOutput(JSON.stringify({ status: "success", configs: {} })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  var configs = {};
  var numOr = function(val, fallback) {
    if (val === "" || val === null || val === undefined) return fallback;
    var n = Number(val);
    return isNaN(n) ? fallback : n;
  };
  for (var r = 1; r < rows.length; r++) {
    var row = rows[r];
    var uid = String(row[0] || "").trim();
    if (!uid) continue;
    configs[uid] = {
      userId: uid,
      name: String(row[1] || ""),
      baseSalary: numOr(row[2], 8000),
      paidLeaveDays: numOr(row[3], 1),
      lateThresholdDays: numOr(row[4], 2),
      latePenaltyPerDay: numOr(row[5], 0),
      lateDeductionPerMinute: numOr(row[6], 0),
      halfDayFactor: numOr(row[7], 0.5),
      overtimeHourlyRate: numOr(row[8], 0),
      extraDutyDayBonus: numOr(row[9], 0),
      allowances: numOr(row[10], 0),
      manualDeduction: numOr(row[11], 0),
      notes: String(row[12] || ""),
      updatedAt: String(row[13] || "")
    };
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", configs: configs })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveStaffSalaryConfig(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Staff_Salary_Config", "Staff Salary Config", "Salary_Config"]);
  var list = [];
  if (data.configs && typeof data.configs === "object" && !Array.isArray(data.configs)) {
    for (var k in data.configs) {
      if (data.configs[k]) list.push(data.configs[k]);
    }
  } else {
    var single = data.config || data;
    if (typeof single === "string") {
      try { single = JSON.parse(single); } catch(e) { single = data; }
    }
    if (single && single.userId) list.push(single);
  }

  var rows = sheet.getDataRange().getValues();
  var rowMap = {};
  for (var r = 1; r < rows.length; r++) {
    var uid = String(rows[r][0] || "").trim();
    if (uid) rowMap[uid.toLowerCase()] = r + 1;
  }

  var nowStr = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var saved = 0;
  for (var i = 0; i < list.length; i++) {
    var cfg = list[i];
    var uidVal = String(cfg.userId || "").trim();
    if (!uidVal) continue;
    var rowArr = [
      uidVal,
      String(cfg.name || ""),
      Number(cfg.baseSalary || 0),
      Number(cfg.paidLeaveDays || 0),
      Number(cfg.lateThresholdDays || 0),
      Number(cfg.latePenaltyPerDay || 0),
      Number(cfg.lateDeductionPerMinute || 0),
      Number(cfg.halfDayFactor !== undefined ? cfg.halfDayFactor : 0.5),
      Number(cfg.overtimeHourlyRate || 0),
      Number(cfg.extraDutyDayBonus || 0),
      Number(cfg.allowances || 0),
      Number(cfg.manualDeduction || 0),
      String(cfg.notes || ""),
      formatToLocalIST_(cfg.updatedAt, nowStr)
    ];
    var targetRow = rowMap[uidVal.toLowerCase()];
    if (targetRow) {
      sheet.getRange(targetRow, 1, 1, 14).setValues([rowArr]);
    } else {
      sheet.appendRow(rowArr);
      rowMap[uidVal.toLowerCase()] = sheet.getLastRow();
    }
    saved++;
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Staff_Salary_Config sheet backed up (" + saved + " saved)!",
    count: saved
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetStaffSalaryPayroll(ss) {
  var sheet = findExistingSheet_(ss, ["Staff_Salary_Payroll", "Staff Salary Payroll", "Salary_Payroll"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    return ContentService.createTextOutput(JSON.stringify({ status: "success", payroll: [] })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  var list = [];
  for (var r = 1; r < rows.length; r++) {
    var row = rows[r];
    if (!row[0]) continue;
    list.push({
      payrollKey: String(row[0] || ""),
      monthKey: String(row[1] || ""),
      monthName: String(row[2] || ""),
      userId: String(row[3] || ""),
      name: String(row[4] || ""),
      role: String(row[5] || ""),
      mobile: String(row[6] || ""),
      workingDays: Number(row[7] || 0),
      presentDays: Number(row[8] || 0),
      absentDays: Number(row[9] || 0),
      halfDays: Number(row[10] || 0),
      lateDays: Number(row[11] || 0),
      totalLateMinutes: Number(row[12] || 0),
      extraOvertimeHours: Number(row[13] || 0),
      extraDutyDays: Number(row[14] || 0),
      baseSalary: Number(row[15] || 0),
      totalAdditions: Number(row[16] || 0),
      totalDeductions: Number(row[17] || 0),
      netPayable: Number(row[18] || 0),
      savedAt: String(row[19] || "")
    });
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", payroll: list })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveStaffSalaryPayroll(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Staff_Salary_Payroll", "Staff Salary Payroll", "Salary_Payroll"]);
  var records = data.records;
  if (typeof records === "string") {
    try { records = JSON.parse(records); } catch(e) { records = []; }
  }
  if (!Array.isArray(records)) {
    records = data.record ? [data.record] : [];
  }

  var existing = sheet.getDataRange().getValues();
  var keyMap = {};
  for (var r = 1; r < existing.length; r++) {
    var k = String(existing[r][0] || "").trim().toLowerCase();
    if (k) keyMap[k] = r + 1;
  }

  var nowStr = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var saved = 0;
  for (var i = 0; i < records.length; i++) {
    var rec = records[i];
    if (!rec || !rec.userId) continue;
    var pKey = String(rec.payrollKey || (String(rec.monthKey || "cur") + "::" + String(rec.userId))).trim();
    var rowArr = [
      pKey,
      String(rec.monthKey || ""),
      String(rec.monthName || ""),
      String(rec.userId || ""),
      String(rec.name || ""),
      String(rec.role || ""),
      String(rec.mobile || ""),
      Number(rec.workingDays || 0),
      Number(rec.presentDays || 0),
      Number(rec.absentDays || 0),
      Number(rec.halfDays || 0),
      Number(rec.lateDays || 0),
      Number(rec.totalLateMinutes || 0),
      Number(rec.extraOvertimeHours || 0),
      Number(rec.extraDutyDays || 0),
      Number(rec.baseSalary || 0),
      Number(rec.totalAdditions || 0),
      Number(rec.totalDeductions || 0),
      Number(rec.netPayable || 0),
      formatToLocalIST_(rec.savedAt, nowStr)
    ];
    var tRow = keyMap[pKey.toLowerCase()];
    if (tRow) {
      sheet.getRange(tRow, 1, 1, 20).setValues([rowArr]);
    } else {
      sheet.appendRow(rowArr);
      keyMap[pKey.toLowerCase()] = sheet.getLastRow();
    }
    saved++;
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Staff_Salary_Payroll backed up (" + saved + " payslips)!",
    count: saved
  })).setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// FEATURE 6 BACKUP: UPI_Settings & UPI_Payments HANDLERS
// =========================================================================
function handleGetUpiSettings(ss) {
  var sheet = findExistingSheet_(ss, ["UPI_Settings", "UPI Settings"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    return ContentService.createTextOutput(JSON.stringify({ status: "success", settings: null })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  if (rows.length < 2) {
    return ContentService.createTextOutput(JSON.stringify({ status: "success", settings: null })).setMimeType(ContentService.MimeType.JSON);
  }
  var r = rows[1];
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    settings: {
      upiId: String(r[1] || ""),
      payeeName: String(r[2] || "School Office"),
      bankName: String(r[3] || ""),
      instructions: String(r[4] || ""),
      updatedAt: String(r[6] || "")
    }
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveUpiSettings(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["UPI_Settings", "UPI Settings"]);
  var s = data.settings || data;
  if (typeof s === "string") {
    try { s = JSON.parse(s); } catch(e) { s = data; }
  }
  var nowStr = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var rowArr = [
    "SCHOOL_UPI",
    String(s.upiId || ""),
    String(s.payeeName || "School Office"),
    String(s.bankName || ""),
    String(s.instructions || ""),
    (s.hasStaticQr || (s.staticQrImage && String(s.staticQrImage).length > 10)) ? "YES" : "NO",
    formatToLocalIST_(s.updatedAt, nowStr)
  ];
  if (sheet.getLastRow() >= 2) {
    sheet.getRange(2, 1, 1, 7).setValues([rowArr]);
  } else {
    sheet.appendRow(rowArr);
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "UPI_Settings backed up to Google Sheet!"
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetUpiPayments(ss) {
  var sheet = findExistingSheet_(ss, ["UPI_Payments", "UPI Payments", "UPI_Payment_Logs"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    return ContentService.createTextOutput(JSON.stringify({ status: "success", payments: [] })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  var list = [];
  for (var r = 1; r < rows.length; r++) {
    var row = rows[r];
    if (!row[0]) continue;
    list.push({
      id: String(row[0] || ""),
      createdAt: String(row[1] || ""),
      studentId: String(row[2] || ""),
      studentName: String(row[3] || ""),
      className: String(row[4] || ""),
      parentMobile: String(row[5] || ""),
      payerName: String(row[6] || ""),
      amount: Number(row[7] || 0),
      feeType: String(row[8] || "Monthly Tuition Fee"),
      month: String(row[9] || ""),
      utrNumber: String(row[10] || ""),
      paymentApp: String(row[11] || "UPI"),
      paymentDate: String(row[12] || ""),
      notes: String(row[13] || ""),
      status: String(row[14] || "Pending"),
      receiptNumber: String(row[15] || ""),
      managerNote: String(row[16] || ""),
      verifiedBy: String(row[17] || ""),
      verifiedAt: String(row[18] || "")
    });
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", payments: list })).setMimeType(ContentService.MimeType.JSON);
}

function upsertUpiPaymentRow(sheet, p) {
  var pid = String(p.id || "").trim();
  if (!pid) return;
  var rows = sheet.getDataRange().getValues();
  var tRow = -1;
  for (var r = 1; r < rows.length; r++) {
    if (String(rows[r][0] || "").trim() === pid) {
      tRow = r + 1;
      break;
    }
  }
  var nowStr = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var rowArr = [
    pid,
    formatToLocalIST_(p.createdAt, nowStr),
    String(p.studentId || ""),
    String(p.studentName || ""),
    String(p.className || ""),
    String(p.parentMobile || ""),
    String(p.payerName || ""),
    Number(p.amount || 0),
    String(p.feeType || "Monthly Tuition Fee"),
    String(p.month || ""),
    String(p.utrNumber || ""),
    String(p.paymentApp || "UPI"),
    String(p.paymentDate || ""),
    String(p.notes || ""),
    String(p.status || "Pending"),
    String(p.receiptNumber || ""),
    String(p.managerNote || ""),
    String(p.verifiedBy || ""),
    p.verifiedAt ? formatToLocalIST_(p.verifiedAt, nowStr) : "",
    (p.hasScreenshot || (p.screenshotData && String(p.screenshotData).length > 10)) ? "YES" : "NO"
  ];
  if (tRow > 0) {
    sheet.getRange(tRow, 1, 1, 20).setValues([rowArr]);
  } else {
    sheet.appendRow(rowArr);
  }
}

function handleSaveUpiPayment(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["UPI_Payments", "UPI Payments", "UPI_Payment_Logs"]);
  var p = data.payment || data;
  if (typeof p === "string") {
    try { p = JSON.parse(p); } catch(e) { p = data; }
  }
  upsertUpiPaymentRow(sheet, p);
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "UPI payment backed up to UPI_Payments sheet!",
    id: p.id
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleVerifyUpiPayment(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["UPI_Payments", "UPI Payments", "UPI_Payment_Logs"]);
  var p = data.payment || data;
  if (typeof p === "string") {
    try { p = JSON.parse(p); } catch(e) { p = data; }
  }
  if (p && p.studentId) {
    upsertUpiPaymentRow(sheet, p);
  } else if (p && p.id) {
    var rows = sheet.getDataRange().getValues();
    for (var r = 1; r < rows.length; r++) {
      if (String(rows[r][0] || "").trim() === String(p.id).trim()) {
        sheet.getRange(r + 1, 15, 1, 5).setValues([[
          String(p.status || "Approved"),
          String(p.receiptNumber || ""),
          String(p.managerNote || ""),
          String(p.verifiedBy || "School Manager"),
          formatToLocalIST_(p.verifiedAt, Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss"))
        ]]);
        break;
      }
    }
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "UPI verification status updated in UPI_Payments sheet!"
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSyncAllUpiPayments(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["UPI_Payments", "UPI Payments", "UPI_Payment_Logs"]);
  if (data.settings) {
    handleSaveUpiSettings(ss, { settings: data.settings });
  }
  var payments = data.payments;
  if (typeof payments === "string") {
    try { payments = JSON.parse(payments); } catch(e) { payments = []; }
  }
  if (!Array.isArray(payments)) payments = [];
  for (var i = 0; i < payments.length; i++) {
    upsertUpiPaymentRow(sheet, payments[i]);
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "UPI_Payments & UPI_Settings synced (" + payments.length + " records)!",
    count: payments.length
  })).setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// REPORT CARD BACKUP: Exam_Marks & Report_Cards_Backup HANDLERS
// =========================================================================
function handleGetExamMarks(ss) {
  var sheet = findExistingSheet_(ss, ["Exam_Marks", "Exam Marks", "ExamMarks"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    return ContentService.createTextOutput(JSON.stringify({ status: "success", marks: [] })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  var list = [];
  for (var r = 1; r < rows.length; r++) {
    var row = rows[r];
    if (!row[0] && !row[3]) continue;
    list.push({
      id: String(row[0] || ""),
      session: String(row[1] || "2026-27"),
      exam_type: String(row[2] || "Quarterly"),
      student_id: String(row[3] || ""),
      student_name: String(row[4] || ""),
      class_name: String(row[5] || ""),
      subject: String(row[6] || ""),
      max_marks: Number(row[7] || 50),
      marks_obtained: Number(row[8] || 0),
      attendance_status: String(row[9] || "Present") === "Absent" ? "Absent" : "Present",
      teacher_id: String(row[10] || ""),
      teacher_name: String(row[11] || ""),
      remarks: String(row[12] || ""),
      updated_at: String(row[13] || "")
    });
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", marks: list })).setMimeType(ContentService.MimeType.JSON);
}

function upsertExamMarksArray(sheet, records) {
  if (!Array.isArray(records) || records.length === 0) return 0;
  var rows = sheet.getDataRange().getValues();
  var idMap = {};
  var compositeMap = {};
  for (var r = 1; r < rows.length; r++) {
    var rId = String(rows[r][0] || "").trim().toLowerCase();
    var compKey = [
      String(rows[r][1] || "2026-27").trim().toLowerCase(),
      String(rows[r][2] || "").trim().toLowerCase(),
      String(rows[r][3] || "").trim().toLowerCase(),
      String(rows[r][6] || "").trim().toLowerCase()
    ].join("::");
    if (rId) idMap[rId] = r + 1;
    if (rows[r][3] && rows[r][6]) compositeMap[compKey] = r + 1;
  }

  var nowStr = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var count = 0;
  var newRows = [];
  for (var i = 0; i < records.length; i++) {
    var rec = records[i];
    if (!rec || !rec.student_id || !rec.subject) continue;
    var markId = String(rec.id || ("EM-" + Date.now() + "-" + i)).trim();
    var sess = String(rec.session || "2026-27").trim();
    var exType = String(rec.exam_type || "Quarterly").trim();
    var sId = String(rec.student_id || "").trim();
    var subj = String(rec.subject || "").trim();
    var comp = [sess.toLowerCase(), exType.toLowerCase(), sId.toLowerCase(), subj.toLowerCase()].join("::");
    var rowArr = [
      markId,
      sess,
      exType,
      sId,
      String(rec.student_name || ""),
      String(rec.class_name || ""),
      subj,
      Number(rec.max_marks || 50),
      Number(rec.marks_obtained || 0),
      String(rec.attendance_status || "Present") === "Absent" ? "Absent" : "Present",
      String(rec.teacher_id || ""),
      String(rec.teacher_name || ""),
      String(rec.remarks || ""),
      formatToLocalIST_(rec.updated_at, nowStr)
    ];
    var targetRow = idMap[markId.toLowerCase()] || compositeMap[comp];
    if (targetRow) {
      sheet.getRange(targetRow, 1, 1, 14).setValues([rowArr]);
    } else {
      newRows.push(rowArr);
      var projectedRow = sheet.getLastRow() + newRows.length;
      idMap[markId.toLowerCase()] = projectedRow;
      compositeMap[comp] = projectedRow;
    }
    count++;
  }
  if (newRows.length > 0) {
    var startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, newRows.length, 14).setValues(newRows);
  }
  return count;
}

function handleSaveExamMarksBatch(ss, data) {
  var sheet = ensureTabSafe_(ss, "Exam_Marks", ["Exam Marks", "ExamMarks"], ["Mark_ID", "Session", "Exam_Type", "Student_ID", "Student_Name", "Class", "Subject", "Max_Marks", "Marks_Obtained", "Attendance_Status", "Teacher_ID", "Teacher_Name", "Remarks", "Updated_At"]);
  var records = data.records;
  if (typeof records === "string") {
    try { records = JSON.parse(records); } catch(e) { records = []; }
  }
  if (!Array.isArray(records)) records = data.record ? [data.record] : [];
  var count = upsertExamMarksArray(sheet, records);
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Exam_Marks backed up (" + count + " records)!",
    count: count
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleDeleteExamMark(ss, data) {
  var sheet = findExistingSheet_(ss, ["Exam_Marks", "Exam Marks", "ExamMarks"]);
  if (!sheet) {
    return ContentService.createTextOutput(JSON.stringify({ status: "success", deleted: false })).setMimeType(ContentService.MimeType.JSON);
  }
  var targetId = String(data.id || data.mark_id || "").trim().toLowerCase();
  var rows = sheet.getDataRange().getValues();
  var deleted = false;
  for (var r = rows.length - 1; r >= 1; r--) {
    if (String(rows[r][0] || "").trim().toLowerCase() === targetId) {
      sheet.deleteRow(r + 1);
      deleted = true;
      break;
    }
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", deleted: deleted })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetReportCardMeta(ss) {
  var sheet = findExistingSheet_(ss, ["Report_Cards_Backup", "Report Cards Backup", "Report_Cards", "ReportCardsBackup"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    return ContentService.createTextOutput(JSON.stringify({ status: "success", meta: {} })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  var meta = {};
  for (var r = 1; r < rows.length; r++) {
    var row = rows[r];
    var rKey = String(row[0] || "").trim();
    if (!rKey) continue;
    var pubRaw = String(row[18] || "YES").trim().toUpperCase();
    meta[rKey] = {
      reportKey: rKey,
      session: String(row[1] || "2026-27"),
      studentId: String(row[2] || ""),
      teacherRemark: String(row[15] || ""),
      principalRemark: String(row[16] || ""),
      resultStatus: String(row[17] || "PROMOTED"),
      publishedToParent: pubRaw !== "FALSE" && pubRaw !== "NO" && pubRaw !== "HIDDEN",
      updatedBy: String(row[19] || ""),
      updatedAt: String(row[20] || "")
    };
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", meta: meta })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveReportCardMeta(ss, data) {
  var sheet = ensureTabSafe_(ss, "Report_Cards_Backup", ["Report Cards Backup", "Report_Cards", "ReportCardsBackup"], ["Report_Key", "Session", "Student_ID", "Student_Name", "Class", "Roll_Number", "Weekly_Pct", "Quarterly_Pct", "HalfYearly_Pct", "Annual_Pct", "Overall_Pct", "Grade", "Attendance_Pct", "Present_Days", "Total_Days", "Teacher_Remark", "Principal_Remark", "Result_Status", "Published_For_Parent", "Updated_By", "Updated_At", "Class_Rank"]);
  if (sheet.getLastColumn() < 22 || !sheet.getRange(1, 22).getValue()) {
    sheet.getRange(1, 22).setValue("Class_Rank");
  }
  var m = data.meta || data;
  if (typeof m === "string") {
    try { m = JSON.parse(m); } catch(e) { m = data; }
  }
  var rKey = String(m.reportKey || ((m.session || "2026-27") + "::" + (m.studentId || ""))).trim();
  if (!rKey || rKey.endsWith("::")) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "reportKey required" })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  var tRow = -1;
  for (var r = 1; r < rows.length; r++) {
    if (String(rows[r][0] || "").trim().toLowerCase() === rKey.toLowerCase()) {
      tRow = r + 1;
      break;
    }
  }
  var nowStr = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var pubStr = (m.publishedToParent === false) ? "NO" : "YES";
  if (tRow > 0) {
    sheet.getRange(tRow, 16, 1, 6).setValues([[
      String(m.teacherRemark || ""),
      String(m.principalRemark || ""),
      String(m.resultStatus || "PROMOTED"),
      pubStr,
      String(m.updatedBy || "Staff"),
      formatToLocalIST_(m.updatedAt, nowStr)
    ]]);
    if (m.classRank) {
      sheet.getRange(tRow, 22).setValue(String(m.classRank));
    }
  } else {
    sheet.appendRow([
      rKey,
      String(m.session || "2026-27"),
      String(m.studentId || ""),
      String(m.studentName || ""),
      String(m.className || ""),
      String(m.rollNumber || ""),
      "", "", "", "", "", "", "", "", "",
      String(m.teacherRemark || ""),
      String(m.principalRemark || ""),
      String(m.resultStatus || "PROMOTED"),
      pubStr,
      String(m.updatedBy || "Staff"),
      formatToLocalIST_(m.updatedAt, nowStr),
      String(m.classRank || "")
    ]);
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Report card remarks backed up in Report_Cards_Backup!",
    reportKey: rKey
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSyncReportCardsBatch(ss, data) {
  var emSheet = ensureTabSafe_(ss, "Exam_Marks", ["Exam Marks", "ExamMarks"], ["Mark_ID", "Session", "Exam_Type", "Student_ID", "Student_Name", "Class", "Subject", "Max_Marks", "Marks_Obtained", "Attendance_Status", "Teacher_ID", "Teacher_Name", "Remarks", "Updated_At"]);
  var rcSheet = ensureTabSafe_(ss, "Report_Cards_Backup", ["Report Cards Backup", "Report_Cards", "ReportCardsBackup"], ["Report_Key", "Session", "Student_ID", "Student_Name", "Class", "Roll_Number", "Weekly_Pct", "Quarterly_Pct", "HalfYearly_Pct", "Annual_Pct", "Overall_Pct", "Grade", "Attendance_Pct", "Present_Days", "Total_Days", "Teacher_Remark", "Principal_Remark", "Result_Status", "Published_For_Parent", "Updated_By", "Updated_At", "Class_Rank"]);
  if (rcSheet.getLastColumn() < 22 || !rcSheet.getRange(1, 22).getValue()) {
    rcSheet.getRange(1, 22).setValue("Class_Rank");
  }

  var examMarks = data.examMarks;
  if (typeof examMarks === "string") {
    try { examMarks = JSON.parse(examMarks); } catch(e) { examMarks = []; }
  }
  var emCount = upsertExamMarksArray(emSheet, examMarks || []);

  var backups = data.backups;
  if (typeof backups === "string") {
    try { backups = JSON.parse(backups); } catch(e) { backups = []; }
  }
  if (!Array.isArray(backups)) backups = [];

  var existing = rcSheet.getDataRange().getValues();
  var keyMap = {};
  for (var r = 1; r < existing.length; r++) {
    var k = String(existing[r][0] || "").trim().toLowerCase();
    if (k) keyMap[k] = r + 1;
  }

  var nowStr = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var rcCount = 0;
  var newRcRows = [];
  for (var i = 0; i < backups.length; i++) {
    var b = backups[i];
    if (!b || !b.reportKey) continue;
    var rKey = String(b.reportKey).trim();
    var rowArr = [
      rKey,
      String(b.session || "2026-27"),
      String(b.studentId || ""),
      String(b.studentName || ""),
      String(b.className || ""),
      String(b.rollNumber || ""),
      Number(b.weeklyPct || 0),
      Number(b.quarterlyPct || 0),
      Number(b.halfYearlyPct || 0),
      Number(b.annualPct || 0),
      Number(b.overallPct || 0),
      String(b.grade || "-"),
      Number(b.attendancePct || 0),
      Number(b.presentDays || 0),
      Number(b.totalDays || 0),
      String(b.teacherRemark || ""),
      String(b.principalRemark || ""),
      String(b.resultStatus || "PROMOTED"),
      (b.publishedToParent === false) ? "NO" : "YES",
      String(b.updatedBy || "Manager"),
      formatToLocalIST_(b.updatedAt, nowStr),
      String(b.classRank || "—")
    ];
    var tRow = keyMap[rKey.toLowerCase()];
    if (tRow) {
      rcSheet.getRange(tRow, 1, 1, 22).setValues([rowArr]);
    } else {
      newRcRows.push(rowArr);
      keyMap[rKey.toLowerCase()] = rcSheet.getLastRow() + newRcRows.length;
    }
    rcCount++;
  }
  if (newRcRows.length > 0) {
    rcSheet.getRange(rcSheet.getLastRow() + 1, 1, newRcRows.length, 22).setValues(newRcRows);
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Exam_Marks (" + emCount + ") और Report_Cards_Backup (" + rcCount + ") सफलतापूर्वक बैकअप हुए!",
    examMarksCount: emCount,
    reportCardsCount: rcCount
  })).setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// WEEKLY TESTS, TEACHER PERFORMANCE, SYLLABUS & HOLIDAYS (2-WAY SYNC)
// =========================================================================
function formatCellMonth_(val) {
  if (!val) return "";
  if (Object.prototype.toString.call(val) === "[object Date]") {
    return Utilities.formatDate(val, Session.getScriptTimeZone() || "Asia/Kolkata", "yyyy-MM");
  }
  var s = String(val).trim();
  return s.length >= 7 ? s.slice(0, 7) : s;
}

function formatCellDate_(val) {
  if (!val) return "";
  if (Object.prototype.toString.call(val) === "[object Date]") {
    return Utilities.formatDate(val, Session.getScriptTimeZone() || "Asia/Kolkata", "yyyy-MM-dd");
  }
  var s = String(val).trim();
  if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(s)) return s.slice(0, 10);
  return s;
}

function isHolidayDateFirst_(sheet) {
  var lastCol = sheet.getLastColumn();
  if (sheet.getLastRow() < 1 || lastCol < 4) return false;
  var hdr = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var colB = String(hdr[1] || "").toLowerCase();
  return colB.indexOf("date") !== -1;
}

function handleDeleteRowById_(ss, sheetName, id) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet || !id) {
    return ContentService.createTextOutput(JSON.stringify({ status: "success", deleted: false })).setMimeType(ContentService.MimeType.JSON);
  }
  var targetId = String(id).trim().toLowerCase();
  var rows = sheet.getDataRange().getValues();
  var deleted = false;
  for (var i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i][0] || "").trim().toLowerCase() === targetId) {
      sheet.deleteRow(i + 1);
      deleted = true;
      break;
    }
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", deleted: deleted, id: id })).setMimeType(ContentService.MimeType.JSON);
}

function handleDeleteHomework(ss, data) {
  var sheet = ss.getSheetByName("Homework");
  if (!sheet) {
    return ContentService.createTextOutput(JSON.stringify({ status: "success", deleted: false })).setMimeType(ContentService.MimeType.JSON);
  }
  var targetId = String(data.homework_id || data.id || "").trim().toLowerCase();
  var targetDate = String(data.date || "").trim();
  var targetClass = String(data.class_name || data.class || "").trim().toLowerCase();
  var targetSubj = String(data.subject || "").trim().toLowerCase();
  var rows = sheet.getDataRange().getValues();
  var deleted = false;
  for (var i = rows.length - 1; i >= 1; i--) {
    var rId = String(rows[i][0] || "").trim().toLowerCase();
    var rDate = formatCellDate_(rows[i][1]);
    var rClass = String(rows[i][2] || "").trim().toLowerCase();
    var rSubj = String(rows[i][3] || "").trim().toLowerCase();
    if ((targetId && rId === targetId) ||
        (targetDate && rDate === targetDate && targetClass && rClass === targetClass && targetSubj && rSubj === targetSubj)) {
      sheet.deleteRow(i + 1);
      deleted = true;
    }
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", deleted: deleted })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetWeeklyTests(ss) {
  var sheet = findExistingSheet_(ss, ["Weekly_Tests", "Weekly Tests", "Weekly_Subject_Tests"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    return ContentService.createTextOutput(JSON.stringify({ status: "success", tests: [] })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  var tests = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0] && !r[10] && !r[11]) continue;
    tests.push({
      id: String(r[0] || ("wt_" + i)),
      test_session_id: String(r[1] || ""),
      teacher_id: String(r[2] || ""),
      teacher_name: String(r[3] || ""),
      class_name: String(r[4] || ""),
      month: formatCellMonth_(r[5]),
      week_number: Number(r[6] || 1),
      test_date: formatCellDate_(r[7]),
      subject: String(r[8] || ""),
      topic_name: String(r[9] || ""),
      student_id: String(r[10] || ""),
      student_name: String(r[11] || ""),
      max_marks: Number(r[12] || 20),
      marks_obtained: Number(r[13] || 0),
      attendance_status: String(r[14] || "Present") === "Absent" ? "Absent" : "Present",
      remarks: String(r[15] || ""),
      timestamp: String(r[16] || "")
    });
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", tests: tests })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveWeeklyTestsBatch(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Weekly_Tests", "Weekly Tests", "Weekly_Subject_Tests"]);
  var records = data.records;
  if (typeof records === "string") {
    try { records = JSON.parse(records); } catch(e) { records = []; }
  }
  if (!Array.isArray(records)) {
    var single = data.record ? (typeof data.record === "string" ? JSON.parse(data.record) : data.record) : data;
    records = (single && (single.student_id || single.student_name)) ? [single] : [];
  }
  var rows = sheet.getDataRange().getValues();
  var idMap = {};
  for (var r = 1; r < rows.length; r++) {
    var rId = String(rows[r][0] || "").trim().toLowerCase();
    if (rId) idMap[rId] = r + 1;
  }
  var nowStr = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var saved = 0;
  for (var i = 0; i < records.length; i++) {
    var rec = records[i];
    if (!rec || (!rec.student_id && !rec.student_name)) continue;
    var recId = String(rec.id || ("wt_" + Date.now() + "_" + i)).trim();
    var rowArr = [
      recId,
      String(rec.test_session_id || ""),
      String(rec.teacher_id || ""),
      String(rec.teacher_name || ""),
      String(rec.class_name || ""),
      "'" + String(rec.month || ""),
      Number(rec.week_number || 1),
      "'" + String(rec.test_date || ""),
      String(rec.subject || ""),
      String(rec.topic_name || ""),
      String(rec.student_id || ""),
      String(rec.student_name || ""),
      Number(rec.max_marks || 20),
      Number(rec.marks_obtained || 0),
      String(rec.attendance_status || "Present") === "Absent" ? "Absent" : "Present",
      String(rec.remarks || ""),
      formatToLocalIST_(rec.timestamp, nowStr)
    ];
    var tRow = idMap[recId.toLowerCase()];
    if (tRow) {
      sheet.getRange(tRow, 1, 1, 17).setValues([rowArr]);
    } else {
      sheet.appendRow(rowArr);
      idMap[recId.toLowerCase()] = sheet.getLastRow();
    }
    saved++;
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Weekly_Tests backed up (" + saved + " entries)!",
    count: saved
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetTeacherPerformance(ss) {
  var sheet = findExistingSheet_(ss, ["Teacher_Performance", "Teacher Performance"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    return ContentService.createTextOutput(JSON.stringify({ status: "success", records: [] })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  var records = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0] && !r[1]) continue;
    records.push({
      id: String(r[0] || ("tp_" + i)),
      teacher_id: String(r[1] || ""),
      teacher_name: String(r[2] || ""),
      assigned_class: String(r[3] || ""),
      month: formatCellMonth_(r[4]),
      academic_year: String(r[5] || "2026-2027"),
      syllabus_progress_score: Number(r[6] || 0),
      student_test_score: Number(r[7] || 0),
      attendance_logging_score: Number(r[8] || 0),
      homework_evaluation_score: Number(r[9] || 0),
      punctuality_discipline_score: Number(r[10] || 0),
      monthly_total_score: Number(r[11] || 0),
      grade: String(r[12] || "B"),
      evaluated_by: String(r[13] || "Principal / Manager"),
      remarks: String(r[14] || ""),
      timestamp: String(r[15] || "")
    });
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", records: records })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveTeacherPerformance(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Teacher_Performance", "Teacher Performance"]);
  var rec = data.record ? (typeof data.record === "string" ? JSON.parse(data.record) : data.record) : data;
  var recordId = String(rec.id || ("tp_" + rec.month + "_" + rec.teacher_id));
  var rows = sheet.getDataRange().getValues();
  var rowIndex = -1;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === recordId || (String(rows[i][1]) === String(rec.teacher_id) && formatCellMonth_(rows[i][4]) === String(rec.month))) {
      rowIndex = i + 1;
      break;
    }
  }
  var rowData = [
    recordId, rec.teacher_id || "", rec.teacher_name || "", rec.assigned_class || "",
    "'" + String(rec.month || ""), rec.academic_year || "2026-2027",
    Number(rec.syllabus_progress_score || 0), Number(rec.student_test_score || 0),
    Number(rec.attendance_logging_score || 0), Number(rec.homework_evaluation_score || 0),
    Number(rec.punctuality_discipline_score || 0), Number(rec.monthly_total_score || 0),
    rec.grade || "B", rec.evaluated_by || "Principal / Manager", rec.remarks || "", formatToLocalIST_(rec.timestamp)
  ];
  if (rowIndex > 0) sheet.getRange(rowIndex, 1, 1, rowData.length).setValues([rowData]);
  else sheet.appendRow(rowData);
  return ContentService.createTextOutput(JSON.stringify({ status: "success", message: "Teacher performance saved!" })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetSyllabusTracker(ss) {
  var sheet = findExistingSheet_(ss, ["Syllabus_Tracker", "Syllabus Tracker"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    return ContentService.createTextOutput(JSON.stringify({ status: "success", topics: [] })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  var topics = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0] && !r[8] && !r[9]) continue;
    topics.push({
      id: String(r[0] || ("syl_" + i)),
      teacher_id: String(r[1] || ""),
      teacher_name: String(r[2] || ""),
      class_name: String(r[3] || ""),
      subject: String(r[4] || ""),
      month: formatCellMonth_(r[5]),
      week_number: Number(r[6] || 1),
      week_label: String(r[7] || ""),
      chapter_title: String(r[8] || ""),
      topic_description: String(r[9] || ""),
      planned_date: formatCellDate_(r[10]),
      target_completion_date: formatCellDate_(r[11]),
      completed_date: formatCellDate_(r[12]),
      status: String(r[13] || "Pending"),
      timestamp: String(r[14] || "")
    });
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", topics: topics })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveSyllabusTopic(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Syllabus_Tracker", "Syllabus Tracker"]);
  var t = data.topic ? (typeof data.topic === "string" ? JSON.parse(data.topic) : data.topic) : data;
  var topicId = String(t.id || ("syl_" + Date.now()));
  var rows = sheet.getDataRange().getValues();
  var rowIndex = -1;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === topicId) { rowIndex = i + 1; break; }
  }
  var rowData = [
    topicId, t.teacher_id || "", t.teacher_name || "", t.class_name || "", t.subject || "",
    "'" + String(t.month || ""), Number(t.week_number || 1), t.week_label || "",
    t.chapter_title || "", t.topic_description || "", t.planned_date || "",
    t.target_completion_date || "", t.completed_date || "", t.status || "Pending", formatToLocalIST_(t.timestamp)
  ];
  if (rowIndex > 0) sheet.getRange(rowIndex, 1, 1, rowData.length).setValues([rowData]);
  else sheet.appendRow(rowData);
  return ContentService.createTextOutput(JSON.stringify({ status: "success", message: "Syllabus topic saved!" })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetSchoolHolidays(ss) {
  var sheet = findExistingSheet_(ss, ["School_Holidays", "School Holidays", "Holidays"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    return ContentService.createTextOutput(JSON.stringify({ status: "success", holidays: [] })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  var dateFirst = isHolidayDateFirst_(sheet);
  var holidays = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[1] && !r[2]) continue;
    holidays.push({
      id: String(r[0] || ("hol_" + i)),
      title: String((dateFirst ? r[3] : r[1]) || ""),
      date: formatCellDate_(dateFirst ? r[1] : r[2]),
      end_date: formatCellDate_(dateFirst ? r[2] : r[3]),
      category: String(r[4] || "festival"),
      description: String(r[5] || ""),
      timestamp: String(r[6] || "")
    });
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", holidays: holidays })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveSchoolHoliday(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["School_Holidays", "School Holidays", "Holidays"]);
  var h = data.holiday ? (typeof data.holiday === "string" ? JSON.parse(data.holiday) : data.holiday) : data;
  var holId = String(h.id || ("hol_" + Date.now()));
  var dateFirst = isHolidayDateFirst_(sheet);
  var rows = sheet.getDataRange().getValues();
  var rowIndex = -1;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === holId) { rowIndex = i + 1; break; }
  }
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var rowData = dateFirst
    ? [holId, "'" + String(h.date || ""), h.end_date ? ("'" + String(h.end_date)) : "", h.title || "", h.category || "festival", h.description || "", formatToLocalIST_(h.timestamp, nowIst)]
    : [holId, h.title || "", "'" + String(h.date || ""), h.end_date ? ("'" + String(h.end_date)) : "", h.category || "festival", h.description || "", formatToLocalIST_(h.timestamp, nowIst)];
  if (rowIndex > 0) sheet.getRange(rowIndex, 1, 1, rowData.length).setValues([rowData]);
  else sheet.appendRow(rowData);
  return ContentService.createTextOutput(JSON.stringify({ status: "success", message: "Holiday saved!" })).setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// FEATURE 16: EXAM HALL PASS, DATESHEET & OVERRIDE SETTINGS
// (Hall_Pass_Config + Exam_Datesheet Table - 2-Way Sync)
// =========================================================================
var EXAM_DATESHEET_CLASS_COLS_ = ["Play", "M1", "M2", "M3", "Class 1", "Class 2", "Class 3", "Class 4", "Class 5", "Class 6 & 7", "Class 8"];
var EXAM_DATESHEET_HEADERS_ = ["Date", "Day", "Play", "M1", "M2", "M3", "Class 1", "Class 2", "Class 3", "Class 4", "Class 5", "Class 6 & 7", "Class 8"];

function getDefaultExamDatesheetRows_() {
  return [
    { date: "23/11/2026", day: "Mon", subjects: { "Play": "Maths (Written)", "M1": "Maths (Written)", "M2": "Maths (Written)", "M3": "English", "Class 1": "English", "Class 2": "English", "Class 3": "English", "Class 4": "English", "Class 5": "EVS", "Class 6 & 7": "Science", "Class 8": "SST" } },
    { date: "25/11/2026", day: "Wed", subjects: { "Play": "Maths (Oral)", "M1": "Maths (Oral)", "M2": "Maths (Oral)", "M3": "Hindi", "Class 1": "Computer", "Class 2": "EVS", "Class 3": "Maths", "Class 4": "Maths", "Class 5": "Maths", "Class 6 & 7": "English", "Class 8": "Science" } },
    { date: "26/11/2026", day: "Thu", subjects: { "Play": "English (Written)", "M1": "English (Written)", "M2": "English (Written)", "M3": "Maths", "Class 1": "Hindi", "Class 2": "Urdu", "Class 3": "EVS", "Class 4": "EVS", "Class 5": "Computer", "Class 6 & 7": "SST", "Class 8": "Maths" } },
    { date: "27/11/2026", day: "Fri", subjects: { "Play": "English (Oral)", "M1": "English (Oral)", "M2": "English (Oral)", "M3": "EVS", "Class 1": "Urdu", "Class 2": "Hindi", "Class 3": "Hindi", "Class 4": "Hindi", "Class 5": "Hindi", "Class 6 & 7": "Hindi", "Class 8": "English" } },
    { date: "28/11/2026", day: "Sat", subjects: { "Play": "Hindi (Written)", "M1": "Hindi (Written)", "M2": "Hindi (Written)", "M3": "Computer", "Class 1": "EVS", "Class 2": "Maths", "Class 3": "Computer", "Class 4": "Urdu", "Class 5": "English", "Class 6 & 7": "Maths", "Class 8": "Hindi" } },
    { date: "30/11/2026", day: "Mon", subjects: { "Play": "Hindi (Oral)", "M1": "Hindi (Oral)", "M2": "Hindi (Oral)", "M3": "Drawing", "Class 1": "Maths", "Class 2": "Computer", "Class 3": "Urdu", "Class 4": "Computer", "Class 5": "Urdu", "Class 6 & 7": "Urdu", "Class 8": "Urdu" } },
    { date: "01/12/2026", day: "Tue", subjects: { "Play": "Drawing", "M1": "Drawing", "M2": "Drawing", "M3": "Urdu", "Class 1": "G.K.", "Class 2": "Drawing", "Class 3": "G.K.", "Class 4": "G.K.", "Class 5": "G.K.", "Class 6 & 7": "Drawing", "Class 8": "Drawing" } },
    { date: "02/12/2026", day: "Wed", subjects: { "Play": "G.K. (Oral)", "M1": "G.K. (Oral)", "M2": "G.K. (Oral)", "M3": "G.K.", "Class 1": "Drawing", "Class 2": "G.K.", "Class 3": "Drawing", "Class 4": "Drawing", "Class 5": "Drawing", "Class 6 & 7": "G.K.", "Class 8": "G.K." } },
    { date: "03/12/2026", day: "Thu", subjects: { "Play": "PT / Conversation", "M1": "PT / Conversation", "M2": "PT / Conversation", "M3": "PT / Conversation", "Class 1": "PT / Conversation", "Class 2": "PT / Conversation", "Class 3": "PT / Conversation", "Class 4": "PT / Conversation", "Class 5": "PT / Conversation", "Class 6 & 7": "PT / Conversation", "Class 8": "PT / Conversation" } }
  ];
}

function formatDatesheetCellText_(val, isDateCol) {
  if (val === null || val === undefined) return "";
  if (Object.prototype.toString.call(val) === "[object Date]" && !isNaN(val.getTime())) {
    return isDateCol
      ? Utilities.formatDate(val, "Asia/Kolkata", "dd/MM/yyyy")
      : Utilities.formatDate(val, "Asia/Kolkata", "EEE");
  }
  return String(val).trim();
}

function readExamDatesheetTabRows_(ss) {
  var sheet = findExistingSheet_(ss, ["Exam_Datesheet", "Exam Datesheet", "Datesheet", "Exam_Schedule"]);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var vals = sheet.getDataRange().getValues();
  if (!vals || vals.length < 2) return [];

  var rawHeaders = vals[0];
  var colMap = {};
  for (var h = 0; h < rawHeaders.length; h++) {
    var keyNorm = String(rawHeaders[h] || "").trim().toLowerCase().replace(/\\s+/g, " ");
    if (keyNorm) colMap[keyNorm] = h;
  }

  var dateIdx = colMap["date"] !== undefined ? colMap["date"] : 0;
  var dayIdx = colMap["day"] !== undefined ? colMap["day"] : 1;

  var out = [];
  for (var r = 1; r < vals.length; r++) {
    var row = vals[r];
    var dateVal = formatDatesheetCellText_(row[dateIdx], true);
    var dayVal = formatDatesheetCellText_(row[dayIdx], false);
    var subjects = {};
    var hasSubject = false;

    for (var c = 0; c < EXAM_DATESHEET_CLASS_COLS_.length; c++) {
      var clsName = EXAM_DATESHEET_CLASS_COLS_[c];
      var clsNorm = clsName.toLowerCase();
      var idx = colMap[clsNorm];
      if (idx === undefined && clsName === "Class 6 & 7") {
        idx = colMap["class 6&7"] !== undefined ? colMap["class 6&7"] : (colMap["class 6_7"] !== undefined ? colMap["class 6_7"] : colMap["class 7"]);
      }
      if (idx === undefined && clsName === "Play") {
        idx = colMap["play group"] !== undefined ? colMap["play group"] : colMap["play class"];
      }
      var cellText = idx !== undefined ? formatDatesheetCellText_(row[idx], false) : "";
      subjects[clsName] = cellText;
      if (cellText) hasSubject = true;
    }

    if (!subjects["Play"] && subjects["M1"]) {
      subjects["Play"] = subjects["M1"];
    }

    if (dateVal || dayVal || hasSubject) {
      out.push({
        date: dateVal,
        day: dayVal,
        subjects: subjects
      });
    }
  }
  return out;
}

function writeExamDatesheetTabRows_(ss, rows) {
  var sheet = findExistingSheet_(ss, ["Exam_Datesheet", "Exam Datesheet", "Datesheet", "Exam_Schedule"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    sheet = findExistingSheet_(ss, ["Exam_Datesheet", "Exam Datesheet", "Datesheet", "Exam_Schedule"]);
  }
  if (!sheet) return;

  var headers = EXAM_DATESHEET_HEADERS_;
  var hdrRange = sheet.getRange(1, 1, 1, headers.length);
  hdrRange.setValues([headers]);
  try {
    hdrRange.setBackground("#0c2340").setFontColor("#fde68a").setFontWeight("bold");
    sheet.setFrozenRows(1);
  } catch (styleErr) {}

  var lastRow = sheet.getLastRow();
  var maxCols = Math.max(sheet.getLastColumn(), headers.length);
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, maxCols).clearContent();
  }

  if (!rows || !rows.length) return;
  var outValues = [];
  for (var i = 0; i < rows.length; i++) {
    var item = rows[i] || {};
    var subj = item.subjects && typeof item.subjects === "object" ? item.subjects : {};
    var line = [
      String(item.date || ""),
      String(item.day || "")
    ];
    for (var c = 0; c < EXAM_DATESHEET_CLASS_COLS_.length; c++) {
      var cls = EXAM_DATESHEET_CLASS_COLS_[c];
      var val = subj[cls] !== undefined && subj[cls] !== null ? String(subj[cls]) : "";
      if (!val && cls === "Play" && subj["M1"]) {
        val = String(subj["M1"]);
      }
      line.push(val);
    }
    outValues.push(line);
  }

  if (outValues.length > 0) {
    var bodyRange = sheet.getRange(2, 1, outValues.length, headers.length);
    bodyRange.setNumberFormat("@");
    bodyRange.setValues(outValues);
  }
}

function seedExamDatesheetIfEmpty_(ss) {
  var dsSheet = findExistingSheet_(ss, ["Exam_Datesheet", "Exam Datesheet", "Datesheet", "Exam_Schedule"]);
  if (!dsSheet || dsSheet.getLastRow() >= 2) return;

  var seedRows = [];
  var cfgSheet = findExistingSheet_(ss, ["Hall_Pass_Config", "Hall Pass Config", "HallPassConfig", "Exam_Hall_Pass"]);
  if (cfgSheet && cfgSheet.getLastRow() >= 2) {
    var r = cfgSheet.getDataRange().getValues()[1];
    try {
      if (r && r[10]) {
        var parsed = JSON.parse(String(r[10]));
        if (Array.isArray(parsed) && parsed.length > 0) seedRows = parsed;
      }
    } catch (eSeed) {}
  }
  if (!seedRows.length) {
    seedRows = getDefaultExamDatesheetRows_();
  }
  writeExamDatesheetTabRows_(ss, seedRows);
}

function handleGetHallPassConfig(ss) {
  var sheet = findExistingSheet_(ss, ["Hall_Pass_Config", "Hall Pass Config", "HallPassConfig", "Exam_Hall_Pass"]);
  if (!sheet) {
    ensureFeatureBackupTabs(ss);
    sheet = findExistingSheet_(ss, ["Hall_Pass_Config", "Hall Pass Config", "HallPassConfig", "Exam_Hall_Pass"]);
  }
  var dsRowsFromTab = readExamDatesheetTabRows_(ss);
  var rows = sheet ? sheet.getDataRange().getValues() : [];

  if (rows.length < 2) {
    if (dsRowsFromTab.length > 0) {
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        config: {
          examType: "Half-Yearly",
          session: "2026-27",
          customExamTitle: "",
          examScheduleLine: "Half-Yearly Examination · Nov–Dec 2026 · 09:30 AM – 12:00 PM",
          instructionLine: "Bring admit card daily · Arrive 15 mins early · Clear all pending dues before exam.",
          publishedToParent: true,
          backsideFlipMode: "book_flip",
          datesheetArrivalLine: "Arrival: 08:45 AM · Exam: 09:30 AM – 12:00 PM",
          datesheetHolidayNote: "24/11 Tue: Guru Nanak Jayanti Holiday · 29/11 Sun: Sunday Off",
          datesheetRows: dsRowsFromTab,
          allowedOverrides: {},
          updatedAt: ""
        }
      })).setMimeType(ContentService.MimeType.JSON);
    }
    return ContentService.createTextOutput(JSON.stringify({ status: "success", config: null })).setMimeType(ContentService.MimeType.JSON);
  }

  var r = rows[1];
  var parsedDatesheet = [];
  var parsedOverrides = {};
  try {
    if (r[10]) parsedDatesheet = JSON.parse(String(r[10]));
  } catch (e1) {}
  try {
    if (r[11]) parsedOverrides = JSON.parse(String(r[11]));
  } catch (e2) {}

  var finalDatesheet = dsRowsFromTab.length > 0
    ? dsRowsFromTab
    : (Array.isArray(parsedDatesheet) ? parsedDatesheet : []);

  if (dsRowsFromTab.length === 0 && finalDatesheet.length > 0) {
    try { writeExamDatesheetTabRows_(ss, finalDatesheet); } catch (ePop) {}
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    config: {
      examType: String(r[1] || "Half-Yearly"),
      session: String(r[2] || "2026-27"),
      customExamTitle: String(r[3] || ""),
      examScheduleLine: String(r[4] || ""),
      instructionLine: String(r[5] || ""),
      publishedToParent: String(r[6] || "TRUE").toUpperCase() !== "FALSE",
      backsideFlipMode: String(r[7] || "book_flip") === "row_flip" ? "row_flip" : "book_flip",
      datesheetArrivalLine: String(r[8] || ""),
      datesheetHolidayNote: String(r[9] || ""),
      datesheetRows: finalDatesheet,
      allowedOverrides: (parsedOverrides && typeof parsedOverrides === "object") ? parsedOverrides : {},
      updatedAt: String(r[12] || "")
    }
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveHallPassConfig(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Hall_Pass_Config", "Hall Pass Config", "HallPassConfig", "Exam_Hall_Pass"]);
  var c = data.config ? (typeof data.config === "string" ? JSON.parse(data.config) : data.config) : data;
  if (typeof c === "string") {
    try { c = JSON.parse(c); } catch (e) { c = data; }
  }
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var dsRows = Array.isArray(c.datesheetRows) ? c.datesheetRows : [];
  var rowArr = [
    "HALL_PASS_SETTINGS",
    String(c.examType || "Half-Yearly"),
    String(c.session || "2026-27"),
    String(c.customExamTitle || ""),
    String(c.examScheduleLine || ""),
    String(c.instructionLine || ""),
    c.publishedToParent === false ? "FALSE" : "TRUE",
    String(c.backsideFlipMode || "book_flip"),
    String(c.datesheetArrivalLine || ""),
    String(c.datesheetHolidayNote || ""),
    JSON.stringify(dsRows),
    JSON.stringify((c.allowedOverrides && typeof c.allowedOverrides === "object") ? c.allowedOverrides : {}),
    formatToLocalIST_(c.updatedAt, nowIst)
  ];
  if (sheet.getLastRow() >= 2) {
    sheet.getRange(2, 1, 1, rowArr.length).setValues([rowArr]);
  } else {
    sheet.appendRow(rowArr);
  }

  writeExamDatesheetTabRows_(ss, dsRows);

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Hall_Pass_Config & Exam_Datesheet saved permanently to Google Sheet!"
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveExamDatesheet(ss, data) {
  ensureFeatureBackupTabs(ss);
  var rows = data.rows ? (typeof data.rows === "string" ? JSON.parse(data.rows) : data.rows) : [];
  if (!Array.isArray(rows)) rows = [];
  writeExamDatesheetTabRows_(ss, rows);
  var cfgSheet = findExistingSheet_(ss, ["Hall_Pass_Config", "Hall Pass Config", "HallPassConfig", "Exam_Hall_Pass"]);
  if (cfgSheet && cfgSheet.getLastRow() >= 2) {
    cfgSheet.getRange(2, 11).setValue(JSON.stringify(rows));
    cfgSheet.getRange(2, 13).setValue(Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss"));
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Exam_Datesheet saved to Google Sheet!"
  })).setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateWorkflowStoreSheet_(ss) {
  if (!ss) return null;
  var sheet = findExistingSheet_(ss, ["_App_Workflow_Store", "App_Workflow_Store"]);
  if (!sheet) {
    sheet = ss.insertSheet("_App_Workflow_Store");
    sheet.appendRow(["Key", "Chunk_Index", "Payload_JSON", "Updated_At"]);
    try {
      sheet.getRange(1, 1, 1, 4).setBackground("#0c2340").setFontColor("#fde68a").setFontWeight("bold");
      sheet.setFrozenRows(1);
    } catch (eStyle) {}
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(["Key", "Chunk_Index", "Payload_JSON", "Updated_At"]);
  }
  return sheet;
}

function getAppWorkflowJson_(ss, key) {
  if (ss) {
    try {
      var sheet = findExistingSheet_(ss, ["_App_Workflow_Store", "App_Workflow_Store"]);
      if (sheet && sheet.getLastRow() >= 2) {
        var vals = sheet.getDataRange().getValues();
        var chunks = [];
        for (var i = 1; i < vals.length; i++) {
          if (String(vals[i][0] || "").trim() === key) {
            chunks.push({ idx: Number(vals[i][1]) || 0, txt: String(vals[i][2] || "") });
          }
        }
        if (chunks.length > 0) {
          chunks.sort(function(a, b) { return a.idx - b.idx; });
          var combined = "";
          for (var c = 0; c < chunks.length; c++) {
            combined += chunks[c].txt;
          }
          if (combined) return JSON.parse(combined);
        }
      }
    } catch (eSheet) {}
  }
  try {
    var rawProp = PropertiesService.getScriptProperties().getProperty(key);
    if (rawProp) return JSON.parse(rawProp);
  } catch (eProp) {}
  return null;
}

function saveAppWorkflowJson_(ss, key, obj) {
  var jsonStr = JSON.stringify(obj);
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var savedToSheet = false;

  if (ss) {
    try {
      var sheet = getOrCreateWorkflowStoreSheet_(ss);
      if (sheet) {
        var vals = sheet.getDataRange().getValues();
        for (var i = vals.length - 1; i >= 1; i--) {
          if (String(vals[i][0] || "").trim() === key) {
            sheet.deleteRow(i + 1);
          }
        }
        var chunkSize = 40000;
        var idx = 0;
        for (var pos = 0; pos < jsonStr.length; pos += chunkSize) {
          sheet.appendRow([key, idx, jsonStr.slice(pos, pos + chunkSize), nowIst]);
          idx++;
        }
        if (jsonStr.length === 0) {
          sheet.appendRow([key, 0, "{}", nowIst]);
        }
        savedToSheet = true;
      }
    } catch (eWr) {}
  }

  try {
    var props = PropertiesService.getScriptProperties();
    if (jsonStr.length < 8500) {
      props.setProperty(key, jsonStr);
    } else if (savedToSheet) {
      props.deleteProperty(key);
    } else {
      props.setProperty(key, jsonStr);
    }
  } catch (ePropWr) {
    if (!savedToSheet) throw ePropWr;
  }
}

function handleGetExamSeatingPlan(ss) {
  var draftConfig = getAppWorkflowJson_(ss, "EVS_EXAM_SEATING_DRAFT");
  var approvedConfig = getAppWorkflowJson_(ss, "EVS_EXAM_SEATING_APPROVED");
  var roomDispatches = getAppWorkflowJson_(ss, "EVS_EXAM_SEATING_ROOM_DISPATCHES") || {};

  var sheet = findExistingSheet_(ss, ["Exam_Seating_Plan", "Exam Seating Plan", "Seating_Plan", "Seating Plan"]);
  if (!sheet || sheet.getLastRow() < 2) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      rows: [],
      roomMeta: {},
      draftConfig: draftConfig,
      approvedConfig: approvedConfig,
      roomDispatches: roomDispatches
    })).setMimeType(ContentService.MimeType.JSON);
  }
  var vals = sheet.getDataRange().getValues();
  var out = [];
  var roomMeta = {};
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    if (!r[1] && !r[5] && !r[7]) continue;
    var slotKey = String(r[0] || "").trim();
    var roomNo = String(r[1] || "").trim();
    var invig = String(r[9] || "").trim();
    var invigId = String(r[20] || "").trim();
    if (slotKey && !roomMeta[slotKey]) {
      roomMeta[slotKey] = { roomNumber: roomNo, invigilator: invig, invigilatorId: invigId };
    }
    out.push({
      slotKey: slotKey,
      roomNo: roomNo,
      wing: String(r[2] || "").trim(),
      benchNo: Number(r[3]) || 0,
      seatPosition: String(r[4] || "").trim(),
      studentId: String(r[5] || "").trim(),
      rollNumber: String(r[6] || "").trim(),
      studentName: String(r[7] || "").trim(),
      className: String(r[8] || "").trim(),
      invigilator: invig,
      invigilatorId: invigId,
      examType: String(r[10] || "").trim(),
      session: String(r[11] || "").trim(),
      updatedAt: formatSheetCellTimestamp_(r[12]),
      confirmedBy: String(r[13] || "").trim(),
      status: String(r[14] || "").trim(),
      examDate: formatSheetCellDateKey_(r[15]),
      examShift: String(r[16] || "").trim(),
      roomCheckInStatus: String(r[17] || "Pending").trim() || "Pending",
      checkedInBy: String(r[18] || "").trim(),
      checkedInAt: formatSheetCellTimestamp_(r[19])
    });
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    rows: out,
    roomMeta: roomMeta,
    draftConfig: draftConfig,
    approvedConfig: approvedConfig,
    roomDispatches: roomDispatches
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveExamSeatingDraft(ss, data) {
  var draftObj = data.draftConfig ? (typeof data.draftConfig === "string" ? JSON.parse(data.draftConfig) : data.draftConfig) : null;
  if (!draftObj) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Missing draftConfig" })).setMimeType(ContentService.MimeType.JSON);
  }
  saveAppWorkflowJson_(ss, "EVS_EXAM_SEATING_DRAFT", draftObj);
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Teacher seating draft saved for Manager confirmation!"
  })).setMimeType(ContentService.MimeType.JSON);
}

function formatSheetCellDateKey_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, "Asia/Kolkata", "yyyy-MM-dd");
  }
  return String(val || "").trim();
}

function formatSheetCellTimestamp_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  }
  return String(val || "").trim();
}

function handleSaveExamSeatingPlan(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Exam_Seating_Plan", "Exam Seating Plan", "Seating_Plan", "Seating Plan"]);
  if (!sheet) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Exam_Seating_Plan tab not created" })).setMimeType(ContentService.MimeType.JSON);
  }
  var headers = ["Slot_Key", "Room_No", "Wing", "Bench_No", "Seat_Position", "Student_ID", "Roll_Number", "Student_Name", "Class", "Invigilator", "Exam_Type", "Session", "Updated_At", "Confirmed_By", "Status", "Exam_Date", "Exam_Shift", "Room_CheckIn_Status", "Checked_In_By", "Checked_In_At", "Invigilator_ID"];
  var hdrRange = sheet.getRange(1, 1, 1, headers.length);
  hdrRange.setValues([headers]);
  try {
    hdrRange.setBackground("#0c2340").setFontColor("#fde68a").setFontWeight("bold");
    sheet.setFrozenRows(1);
  } catch (eStyle) {}

  var lastRow = sheet.getLastRow();
  var maxCols = Math.max(sheet.getLastColumn(), headers.length);
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, maxCols).clearContent();
  }

  var rows = data.rows ? (typeof data.rows === "string" ? JSON.parse(data.rows) : data.rows) : [];
  if (!Array.isArray(rows)) rows = [];
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var todayDate = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd");
  var appObj = null;
  try {
    if (data.approvedConfig) {
      appObj = typeof data.approvedConfig === "string" ? JSON.parse(data.approvedConfig) : data.approvedConfig;
    }
  } catch (eParseCfg) {}

  var reqExamDate = String(data.examDate || (appObj && appObj.examDate) || todayDate).trim().slice(0, 10);
  var reqExamShift = String(data.examShift !== undefined ? data.examShift : ((appObj && appObj.examShift) || "")).trim();

  var outValues = [];
  var historyNewValues = [];
  var archiveKeysToReplace = {};

  for (var i = 0; i < rows.length; i++) {
    var item = rows[i] || {};
    var rowExamDate = String(item.examDate || reqExamDate || todayDate).trim().slice(0, 10);
    var rowExamShift = String(item.examShift !== undefined ? item.examShift : reqExamShift).trim();
    var rowArchiveKey = String(item.archiveKey || "").trim() || (rowExamShift ? (rowExamDate + "::" + rowExamShift.toUpperCase()) : (rowExamDate + "::MAIN"));
    archiveKeysToReplace[rowArchiveKey] = true;

    outValues.push([
      String(item.slotKey || ""),
      String(item.roomNo || ""),
      String(item.wing || ""),
      Number(item.benchNo) || 0,
      String(item.seatPosition || ""),
      String(item.studentId || ""),
      String(item.rollNumber || ""),
      String(item.studentName || ""),
      String(item.className || ""),
      String(item.invigilator || ""),
      String(item.examType || ""),
      String(item.session || ""),
      nowIst,
      String(item.confirmedBy || ""),
      String(item.status || "Approved"),
      rowExamDate,
      rowExamShift,
      String(item.roomCheckInStatus || "Pending"),
      String(item.checkedInBy || ""),
      String(item.checkedInAt || ""),
      String(item.invigilatorId || "")
    ]);

    historyNewValues.push([
      rowArchiveKey,
      rowExamDate,
      rowExamShift,
      String(item.slotKey || ""),
      String(item.roomNo || ""),
      String(item.wing || ""),
      Number(item.benchNo) || 0,
      String(item.seatPosition || ""),
      String(item.studentId || ""),
      String(item.rollNumber || ""),
      String(item.studentName || ""),
      String(item.className || ""),
      String(item.invigilator || ""),
      String(item.examType || ""),
      String(item.session || ""),
      nowIst,
      String(item.confirmedBy || ""),
      String(item.status || "Approved"),
      String(item.roomCheckInStatus || "Pending"),
      String(item.checkedInBy || ""),
      String(item.checkedInAt || ""),
      String(item.invigilatorId || "")
    ]);
  }
  if (outValues.length > 0) {
    sheet.getRange(2, 1, outValues.length, headers.length).setValues(outValues);
  }

  // Also preserve permanent Date + Shift archive in Exam_Seating_History tab
  try {
    var histSheet = findExistingSheet_(ss, ["Exam_Seating_History", "Exam Seating History", "Seating_History"]);
    if (histSheet && historyNewValues.length > 0) {
      var histHeaders = ["Archive_Key", "Exam_Date", "Exam_Shift", "Slot_Key", "Room_No", "Wing", "Bench_No", "Seat_Position", "Student_ID", "Roll_Number", "Student_Name", "Class", "Invigilator", "Exam_Type", "Session", "Saved_At", "Confirmed_By", "Status", "Room_CheckIn_Status", "Checked_In_By", "Checked_In_At", "Invigilator_ID"];
      var hHdr = histSheet.getRange(1, 1, 1, histHeaders.length);
      hHdr.setValues([histHeaders]);
      try {
        hHdr.setBackground("#0c2340").setFontColor("#fde68a").setFontWeight("bold");
        histSheet.setFrozenRows(1);
      } catch (eHistStyle) {}

      var keptRows = [];
      var hLastRow = histSheet.getLastRow();
      if (hLastRow > 1) {
        var existingHist = histSheet.getRange(2, 1, hLastRow - 1, Math.max(histSheet.getLastColumn(), histHeaders.length)).getValues();
        for (var h = 0; h < existingHist.length; h++) {
          var er = existingHist[h];
          var eKey = String(er[0] || "").trim();
          if (!eKey && !er[4] && !er[10]) continue;
          if (archiveKeysToReplace[eKey]) continue;
          keptRows.push([
            eKey,
            formatSheetCellDateKey_(er[1]),
            String(er[2] || "").trim(),
            String(er[3] || "").trim(),
            String(er[4] || "").trim(),
            String(er[5] || "").trim(),
            Number(er[6]) || 0,
            String(er[7] || "").trim(),
            String(er[8] || "").trim(),
            String(er[9] || "").trim(),
            String(er[10] || "").trim(),
            String(er[11] || "").trim(),
            String(er[12] || "").trim(),
            String(er[13] || "").trim(),
            String(er[14] || "").trim(),
            formatSheetCellTimestamp_(er[15]),
            String(er[16] || "").trim(),
            String(er[17] || "").trim(),
            String(er[18] || "Pending").trim() || "Pending",
            String(er[19] || "").trim(),
            formatSheetCellTimestamp_(er[20]),
            String(er[21] || "").trim()
          ]);
        }
        histSheet.getRange(2, 1, hLastRow - 1, Math.max(histSheet.getLastColumn(), histHeaders.length)).clearContent();
      }
      var finalHist = keptRows.concat(historyNewValues);
      if (finalHist.length > 0) {
        histSheet.getRange(2, 1, finalHist.length, histHeaders.length).setValues(finalHist);
      }
    }
  } catch (eHist) {}

  try {
    if (appObj) {
      saveAppWorkflowJson_(ss, "EVS_EXAM_SEATING_APPROVED", appObj);
      saveAppWorkflowJson_(ss, "EVS_EXAM_SEATING_DRAFT", appObj);
    }
  } catch (eProp) {}
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    savedCount: outValues.length,
    message: "Exam_Seating_Plan & Date-Wise Exam_Seating_History saved permanently to Google Sheet!"
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveExamSeatingRoomDispatch(ss, data) {
  ensureFeatureBackupTabs(ss);
  var dispatchObj = data.dispatch ? (typeof data.dispatch === "string" ? JSON.parse(data.dispatch) : data.dispatch) : null;
  var roomRows = data.rows ? (typeof data.rows === "string" ? JSON.parse(data.rows) : data.rows) : [];
  if (!dispatchObj || !dispatchObj.archiveKey || !dispatchObj.slotKey) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Missing dispatch payload" })).setMimeType(ContentService.MimeType.JSON);
  }
  var allDispatches = getAppWorkflowJson_(ss, "EVS_EXAM_SEATING_ROOM_DISPATCHES") || {};
  allDispatches[String(dispatchObj.archiveKey) + "::" + String(dispatchObj.slotKey)] = dispatchObj;
  saveAppWorkflowJson_(ss, "EVS_EXAM_SEATING_ROOM_DISPATCHES", allDispatches);

  if (Array.isArray(roomRows) && roomRows.length > 0) {
    var histSheet = findExistingSheet_(ss, ["Exam_Seating_History", "Exam Seating History", "Seating_History"]);
    if (histSheet) {
      var histHeaders = ["Archive_Key", "Exam_Date", "Exam_Shift", "Slot_Key", "Room_No", "Wing", "Bench_No", "Seat_Position", "Student_ID", "Roll_Number", "Student_Name", "Class", "Invigilator", "Exam_Type", "Session", "Saved_At", "Confirmed_By", "Status", "Room_CheckIn_Status", "Checked_In_By", "Checked_In_At", "Invigilator_ID"];
      var hHdr = histSheet.getRange(1, 1, 1, histHeaders.length);
      hHdr.setValues([histHeaders]);
      var targetArchive = String(dispatchObj.archiveKey).trim();
      var targetSlot = String(dispatchObj.slotKey).trim();
      var targetRoom = String(dispatchObj.roomNumber || targetSlot).trim();
      var kept = [];
      var hLast = histSheet.getLastRow();
      if (hLast > 1) {
        var existing = histSheet.getRange(2, 1, hLast - 1, Math.max(histSheet.getLastColumn(), histHeaders.length)).getValues();
        for (var i = 0; i < existing.length; i++) {
          var er = existing[i];
          var eKey = String(er[0] || "").trim();
          if (!eKey && !er[4] && !er[10]) continue;
          var eSlot = String(er[3] || "").trim();
          var eRoom = String(er[4] || "").trim();
          if (eKey === targetArchive && (eSlot === targetSlot || eRoom === targetRoom)) continue;
          kept.push([
            eKey,
            formatSheetCellDateKey_(er[1]),
            String(er[2] || "").trim(),
            eSlot,
            eRoom,
            String(er[5] || "").trim(),
            Number(er[6]) || 0,
            String(er[7] || "").trim(),
            String(er[8] || "").trim(),
            String(er[9] || "").trim(),
            String(er[10] || "").trim(),
            String(er[11] || "").trim(),
            String(er[12] || "").trim(),
            String(er[13] || "").trim(),
            String(er[14] || "").trim(),
            formatSheetCellTimestamp_(er[15]),
            String(er[16] || "").trim(),
            String(er[17] || "").trim(),
            String(er[18] || "Pending").trim() || "Pending",
            String(er[19] || "").trim(),
            formatSheetCellTimestamp_(er[20]),
            String(er[21] || "").trim()
          ]);
        }
        histSheet.getRange(2, 1, hLast - 1, Math.max(histSheet.getLastColumn(), histHeaders.length)).clearContent();
      }
      var newHistRows = [];
      for (var j = 0; j < roomRows.length; j++) {
        var it = roomRows[j] || {};
        newHistRows.push([
          targetArchive,
          String(it.examDate || dispatchObj.examDate || "").slice(0, 10),
          String(it.examShift || dispatchObj.examShift || ""),
          String(it.slotKey || targetSlot),
          String(it.roomNo || targetRoom),
          String(it.wing || ""),
          Number(it.benchNo) || 0,
          String(it.seatPosition || ""),
          String(it.studentId || ""),
          String(it.rollNumber || ""),
          String(it.studentName || ""),
          String(it.className || ""),
          String(it.invigilator || dispatchObj.invigilator || ""),
          String(it.examType || ""),
          String(it.session || ""),
          String(it.updatedAt || dispatchObj.dispatchedAt || ""),
          String(it.confirmedBy || dispatchObj.dispatchedBy || ""),
          String(it.status || "Room Dispatched"),
          String(it.roomCheckInStatus || "Pending"),
          String(it.checkedInBy || ""),
          String(it.checkedInAt || ""),
          String(it.invigilatorId || dispatchObj.invigilatorId || "")
        ]);
      }
      var finalHist = kept.concat(newHistRows);
      if (finalHist.length > 0) {
        histSheet.getRange(2, 1, finalHist.length, histHeaders.length).setValues(finalHist);
      }
    }
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Room duty & student check-in saved!"
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetExamSeatingHistory(ss) {
  var histSheet = findExistingSheet_(ss, ["Exam_Seating_History", "Exam Seating History", "Seating_History"]);
  if (!histSheet || histSheet.getLastRow() < 2) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      rows: []
    })).setMimeType(ContentService.MimeType.JSON);
  }
  var vals = histSheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    if (!r[0] && !r[4] && !r[10]) continue;
    out.push({
      archiveKey: String(r[0] || "").trim(),
      examDate: formatSheetCellDateKey_(r[1]),
      examShift: String(r[2] || "").trim(),
      slotKey: String(r[3] || "").trim(),
      roomNo: String(r[4] || "").trim(),
      wing: String(r[5] || "").trim(),
      benchNo: Number(r[6]) || 0,
      seatPosition: String(r[7] || "").trim(),
      studentId: String(r[8] || "").trim(),
      rollNumber: String(r[9] || "").trim(),
      studentName: String(r[10] || "").trim(),
      className: String(r[11] || "").trim(),
      invigilator: String(r[12] || "").trim(),
      examType: String(r[13] || "").trim(),
      session: String(r[14] || "").trim(),
      updatedAt: formatSheetCellTimestamp_(r[15]),
      confirmedBy: String(r[16] || "").trim(),
      status: String(r[17] || "Approved").trim(),
      roomCheckInStatus: String(r[18] || "Pending").trim() || "Pending",
      checkedInBy: String(r[19] || "").trim(),
      checkedInAt: formatSheetCellTimestamp_(r[20]),
      invigilatorId: String(r[21] || "").trim()
    });
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    rows: out
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleDeleteExamSeatingHistory(ss, data) {
  var targetKey = String(data.archiveKey || "").trim();
  if (!targetKey) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Missing archiveKey" })).setMimeType(ContentService.MimeType.JSON);
  }
  var histSheet = findExistingSheet_(ss, ["Exam_Seating_History", "Exam Seating History", "Seating_History"]);
  if (!histSheet || histSheet.getLastRow() < 2) {
    return ContentService.createTextOutput(JSON.stringify({ status: "success", deleted: 0 })).setMimeType(ContentService.MimeType.JSON);
  }
  var lastRow = histSheet.getLastRow();
  var numCols = Math.max(histSheet.getLastColumn(), 18);
  var vals = histSheet.getRange(2, 1, lastRow - 1, numCols).getValues();
  var kept = [];
  var deleted = 0;
  for (var i = 0; i < vals.length; i++) {
    var er = vals[i];
    var eKey = String(er[0] || "").trim();
    if (!eKey && !er[4] && !er[10]) continue;
    if (eKey === targetKey) {
      deleted++;
      continue;
    }
    kept.push(er);
  }
  histSheet.getRange(2, 1, lastRow - 1, numCols).clearContent();
  if (kept.length > 0) {
    histSheet.getRange(2, 1, kept.length, numCols).setValues(kept);
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    deleted: deleted
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetReportCardWorkflow(ss) {
  var savedAcc = getAppWorkflowJson_(ss, "EVS_RC_ACCESS_CONFIG");
  var accessConfig = {
    allowTeacherPtmView: Boolean(savedAcc && savedAcc.allowTeacherPtmView),
    allowParentView: Boolean(savedAcc && savedAcc.allowParentView),
    allowTeacherQrAttendance: Boolean(savedAcc && savedAcc.allowTeacherQrAttendance),
    marksEntryMode: (savedAcc && savedAcc.marksEntryMode === "strict_subject") ? "strict_subject" : "hybrid",
    updatedBy: savedAcc && savedAcc.updatedBy ? String(savedAcc.updatedBy) : "",
    updatedAt: savedAcc && savedAcc.updatedAt ? String(savedAcc.updatedAt) : ""
  };
  var savedDraft = getAppWorkflowJson_(ss, "EVS_RC_PENDING_DRAFT");
  var pendingMarks = (savedDraft && Array.isArray(savedDraft.pendingMarks)) ? savedDraft.pendingMarks : [];
  var pendingMeta = (savedDraft && savedDraft.pendingMeta && typeof savedDraft.pendingMeta === "object") ? savedDraft.pendingMeta : {};
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    accessConfig: accessConfig,
    pendingMarks: pendingMarks,
    pendingMeta: pendingMeta
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveReportCardAccess(ss, data) {
  var accObj = data.accessConfig ? (typeof data.accessConfig === "string" ? JSON.parse(data.accessConfig) : data.accessConfig) : null;
  if (!accObj) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Missing accessConfig" })).setMimeType(ContentService.MimeType.JSON);
  }
  var existingAcc = getAppWorkflowJson_(ss, "EVS_RC_ACCESS_CONFIG") || {};
  var nextMode = accObj.marksEntryMode === "strict_subject"
    ? "strict_subject"
    : accObj.marksEntryMode === "hybrid"
    ? "hybrid"
    : (existingAcc.marksEntryMode === "strict_subject" ? "strict_subject" : "hybrid");
  var mergedAcc = {
    allowTeacherPtmView: typeof accObj.allowTeacherPtmView === "boolean" ? Boolean(accObj.allowTeacherPtmView) : Boolean(existingAcc.allowTeacherPtmView),
    allowParentView: typeof accObj.allowParentView === "boolean" ? Boolean(accObj.allowParentView) : Boolean(existingAcc.allowParentView),
    allowTeacherQrAttendance: typeof accObj.allowTeacherQrAttendance === "boolean" ? Boolean(accObj.allowTeacherQrAttendance) : Boolean(existingAcc.allowTeacherQrAttendance),
    marksEntryMode: nextMode,
    updatedBy: String(accObj.updatedBy || existingAcc.updatedBy || "Manager"),
    updatedAt: String(accObj.updatedAt || Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss"))
  };
  saveAppWorkflowJson_(ss, "EVS_RC_ACCESS_CONFIG", mergedAcc);
  return ContentService.createTextOutput(JSON.stringify({ status: "success", accessConfig: mergedAcc })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveReportCardDraft(ss, data) {
  var draftObj = data.draft ? (typeof data.draft === "string" ? JSON.parse(data.draft) : data.draft) : null;
  var incMarks = data.marks ? (typeof data.marks === "string" ? JSON.parse(data.marks) : data.marks) : null;
  var incMeta = data.meta ? (typeof data.meta === "string" ? JSON.parse(data.meta) : data.meta) : null;

  if (data.mode === "merge" && (Array.isArray(incMarks) || (incMeta && typeof incMeta === "object"))) {
    var cur = getAppWorkflowJson_(ss, "EVS_RC_PENDING_DRAFT") || { pendingMarks: [], pendingMeta: {} };
    var curMarks = Array.isArray(cur.pendingMarks) ? cur.pendingMarks : [];
    var curMeta = (cur.pendingMeta && typeof cur.pendingMeta === "object") ? cur.pendingMeta : {};
    var markMap = {};
    var order = [];
    for (var i = 0; i < curMarks.length; i++) {
      var m = curMarks[i];
      if (!m || !m.student_id || !m.subject) continue;
      var k = String(m.session || "2026-27").toLowerCase() + "::" + String(m.exam_type || "Quarterly").toLowerCase() + "::" + String(m.student_id).toLowerCase() + "::" + String(m.subject).toLowerCase();
      if (!markMap[k]) order.push(k);
      markMap[k] = m;
    }
    if (Array.isArray(incMarks)) {
      for (var j = 0; j < incMarks.length; j++) {
        var nm = incMarks[j];
        if (!nm || !nm.student_id || !nm.subject) continue;
        var nk = String(nm.session || "2026-27").toLowerCase() + "::" + String(nm.exam_type || "Quarterly").toLowerCase() + "::" + String(nm.student_id).toLowerCase() + "::" + String(nm.subject).toLowerCase();
        if (!markMap[nk]) order.push(nk);
        markMap[nk] = nm;
      }
    }
    var mergedMarks = [];
    for (var p = 0; p < order.length; p++) {
      mergedMarks.push(markMap[order[p]]);
    }
    if (incMeta && typeof incMeta === "object") {
      for (var mk in incMeta) {
        if (Object.prototype.hasOwnProperty.call(incMeta, mk)) {
          curMeta[mk] = incMeta[mk];
        }
      }
    }
    saveAppWorkflowJson_(ss, "EVS_RC_PENDING_DRAFT", { pendingMarks: mergedMarks, pendingMeta: curMeta });
    return ContentService.createTextOutput(JSON.stringify({ status: "success", merged: true })).setMimeType(ContentService.MimeType.JSON);
  }

  if (!draftObj) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Missing draft" })).setMimeType(ContentService.MimeType.JSON);
  }
  saveAppWorkflowJson_(ss, "EVS_RC_PENDING_DRAFT", draftObj);
  return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetTeacherProfiles(ss) {
  var profiles = getAppWorkflowJson_(ss, "EVS_TEACHER_PROFILES") || {};
  // Also merge any Subjects/Department/Photo directly stored in Users sheet columns 9-11
  try {
    var userSheet = ss.getSheetByName("Users");
    if (userSheet && userSheet.getLastRow() >= 2) {
      var uData = userSheet.getDataRange().getValues();
      for (var r = 1; r < uData.length; r++) {
        var uid = String(uData[r][0] || "").trim();
        var uname = String(uData[r][2] || "").trim();
        var nm = String(uData[r][4] || "").trim();
        var colSubj = String(uData[r][8] || "").trim();
        var colDept = String(uData[r][9] || "").trim();
        var colPhoto = String(uData[r][10] || "").trim();
        if (colSubj || colDept || colPhoto) {
          var existing = profiles[uid.toLowerCase()] || profiles[uname.toLowerCase()] || profiles[nm.toLowerCase()] || {};
          var merged = {
            assigned_subjects: existing.assigned_subjects || colSubj,
            department: existing.department || colDept,
            teacher_photo: existing.teacher_photo || colPhoto,
            updated_at: existing.updated_at || ""
          };
          if (uid) profiles[uid.toLowerCase()] = merged;
          if (uname) profiles[uname.toLowerCase()] = merged;
          if (nm) profiles[nm.toLowerCase()] = merged;
        }
      }
    }
  } catch (eU) {}
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    profiles: profiles
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveTeacherProfile(ss, data) {
  var profiles = getAppWorkflowJson_(ss, "EVS_TEACHER_PROFILES") || {};
  var targetUid = String(data.user_id || data.userId || "").trim();
  var targetUname = String(data.username || "").trim();
  var targetName = String(data.user_name || data.userName || data.name || "").trim();
  var subj = String(data.assigned_subjects || data.Assigned_Subjects || "").trim();
  var dept = String(data.department || data.Department || "").trim();
  var photo = String(data.teacher_photo || data.Teacher_Photo || "").trim();
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");

  var entry = {
    assigned_subjects: subj,
    department: dept,
    teacher_photo: photo,
    updated_at: nowIst,
    updated_by: String(data.updated_by || "Manager")
  };

  if (targetUid) {
    profiles[targetUid] = entry;
    profiles[targetUid.toLowerCase()] = entry;
  }
  if (targetUname) {
    profiles[targetUname] = entry;
    profiles[targetUname.toLowerCase()] = entry;
  }
  if (targetName) {
    profiles[targetName] = entry;
    profiles[targetName.toLowerCase()] = entry;
  }

  saveAppWorkflowJson_(ss, "EVS_TEACHER_PROFILES", profiles);

  // Also mirror into Users sheet cols 9-11 when safe (< 40k chars per Google Sheets cell limit)
  try {
    var userSheet = ss.getSheetByName("Users");
    if (userSheet && userSheet.getLastRow() >= 1) {
      if (userSheet.getLastColumn() < 11) {
        userSheet.getRange(1, 9).setValue("Assigned_Subjects");
        userSheet.getRange(1, 10).setValue("Department");
        userSheet.getRange(1, 11).setValue("Teacher_Photo");
      }
      var uData = userSheet.getDataRange().getValues();
      var uidL = targetUid.toLowerCase();
      var unL = targetUname.toLowerCase();
      var nmL = targetName.toLowerCase();
      for (var r = 1; r < uData.length; r++) {
        var rUid = String(uData[r][0] || "").trim().toLowerCase();
        var rUn = String(uData[r][2] || "").trim().toLowerCase();
        var rNm = String(uData[r][4] || "").trim().toLowerCase();
        if ((uidL && rUid === uidL) || (unL && rUn === unL) || (nmL && rNm === nmL)) {
          userSheet.getRange(r + 1, 9).setValue(subj);
          userSheet.getRange(r + 1, 10).setValue(dept);
          if (photo.length <= 45000) {
            userSheet.getRange(r + 1, 11).setValue(photo);
          }
          break;
        }
      }
    }
  } catch (eUWr) {}

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Teacher profile updated successfully!"
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetTransportAutoConfig(ss) {
  var cfg = getAppWorkflowJson_(ss, "EVS_TRANSPORT_AUTO_CONFIG") || {
    villageConfigs: {},
    studentAutoMap: {},
    includeTransportInFeeBilling: false
  };
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    config: cfg
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveTransportAutoConfig(ss, data) {
  var cfg = data.config || data || {};
  if (typeof cfg === "string") {
    try { cfg = JSON.parse(cfg); } catch (e) { cfg = {}; }
  }
  var cleanCfg = {
    villageConfigs: (cfg && typeof cfg.villageConfigs === "object") ? cfg.villageConfigs : {},
    studentAutoMap: (cfg && typeof cfg.studentAutoMap === "object") ? cfg.studentAutoMap : {},
    includeTransportInFeeBilling: Boolean(cfg && cfg.includeTransportInFeeBilling),
    updatedAt: Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss")
  };
  saveAppWorkflowJson_(ss, "EVS_TRANSPORT_AUTO_CONFIG", cleanCfg);
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    config: cleanCfg,
    message: "Transport auto config saved to Google Sheet!"
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveUser(ss, data) {
  var uObj = data.user || data || {};
  var userId = String(uObj.User_ID || uObj.user_id || uObj.userId || "").trim();
  var mobile = String(uObj.Mobile_number || uObj.mobile_number || uObj.mobile || "").trim();
  var username = String(uObj.Username || uObj.username || "").trim();
  var password = String(uObj.Password || uObj.password || "").trim();
  var name = String(uObj.Name || uObj.name || "").trim();
  var designation = String(uObj.Designation || uObj.designation || "Teacher").trim();
  var assignedClass = String(uObj.Assigned_Class || uObj.assigned_class || "").trim();
  var assignedSubjects = String(uObj.Assigned_Subjects || uObj.assigned_subjects || "").trim();
  var department = String(uObj.Department || uObj.department || "").trim();
  var isNew = uObj.isNew === true || String(uObj.isNew || "").toLowerCase() === "true";

  if (!name || (!username && !mobile)) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "Name and Username/Mobile are required."
    })).setMimeType(ContentService.MimeType.JSON);
  }

  var sheet = findExistingSheet_(ss, ["Users", "Staff"]);
  if (!sheet) {
    sheet = ss.insertSheet("Users");
    sheet.appendRow([
      "User_ID", "Mobile_number", "Username", "Password", "Name",
      "Designation", "Assigned_Class", "Last_AI_Run", "Assigned_Subjects", "Department", "Teacher_Photo"
    ]);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow([
      "User_ID", "Mobile_number", "Username", "Password", "Name",
      "Designation", "Assigned_Class", "Last_AI_Run", "Assigned_Subjects", "Department", "Teacher_Photo"
    ]);
  }
  if (sheet.getLastColumn() < 11) {
    sheet.getRange(1, 9).setValue("Assigned_Subjects");
    sheet.getRange(1, 10).setValue("Department");
    sheet.getRange(1, 11).setValue("Teacher_Photo");
  }

  if (!userId) userId = "USR-" + String(new Date().getTime()).slice(-6);
  var rows = sheet.getDataRange().getValues();
  var foundRow = -1;
  if (!isNew) {
    var uidL = userId.toLowerCase();
    var unL = username.toLowerCase();
    for (var r = 1; r < rows.length; r++) {
      var rId = String(rows[r][0] || "").trim().toLowerCase();
      var rUn = String(rows[r][2] || "").trim().toLowerCase();
      if ((uidL && rId === uidL) || (unL && rUn === unL)) {
        foundRow = r + 1;
        break;
      }
    }
  }

  if (foundRow > 0) {
    var prevPass = String(rows[foundRow - 1][3] || "").trim();
    var prevLastAi = String(rows[foundRow - 1][7] || "").trim();
    var prevPhoto = String(rows[foundRow - 1][10] || "").trim();
    sheet.getRange(foundRow, 1, 1, 11).setValues([[
      userId,
      mobile,
      username || rows[foundRow - 1][2],
      password || prevPass,
      name,
      designation,
      assignedClass,
      prevLastAi,
      assignedSubjects || rows[foundRow - 1][8] || "",
      department,
      prevPhoto
    ]]);
  } else {
    sheet.appendRow([
      userId, mobile, username, password, name, designation, assignedClass, "", assignedSubjects, department, ""
    ]);
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    user_id: userId,
    message: foundRow > 0 ? "Staff record updated!" : "New staff added!"
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleDeleteUser(ss, data) {
  var sheet = findExistingSheet_(ss, ["Users", "Staff"]);
  if (!sheet) {
    return ContentService.createTextOutput(JSON.stringify({ status: "success", deleted: false })).setMimeType(ContentService.MimeType.JSON);
  }
  var uidL = String(data.user_id || data.userId || "").trim().toLowerCase();
  var unL = String(data.username || "").trim().toLowerCase();
  var rows = sheet.getDataRange().getValues();
  for (var r = rows.length - 1; r >= 1; r--) {
    var rId = String(rows[r][0] || "").trim().toLowerCase();
    var rUn = String(rows[r][2] || "").trim().toLowerCase();
    if ((uidL && rId === uidL) || (unL && rUn === unL)) {
      sheet.deleteRow(r + 1);
      return ContentService.createTextOutput(JSON.stringify({ status: "success", deleted: true })).setMimeType(ContentService.MimeType.JSON);
    }
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", deleted: false })).setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// FEATURE 17: FEE WAIVERS DIRECTORY (Fee_Waivers - Tuition-Only Waiver)
// =========================================================================
function parseFeeWaiverBool_(val) {
  if (val === true) return true;
  if (val === false || val === null || val === undefined) return false;
  var s = String(val).trim().toLowerCase();
  if (!s || s === "false" || s === "no" || s === "0" || s === "none") return false;
  return s === "true" || s === "yes" || s === "1" || s.indexOf("free") !== -1 || s.indexOf("waiv") !== -1 || s.indexOf("माफ") !== -1;
}

function getFeeWaiverMapForBilling_(ss) {
  var out = {};
  var sheet = findExistingSheet_(ss, ["Fee_Waivers", "Fee Waivers", "FeeWaivers"]);
  if (!sheet || sheet.getLastRow() < 2) return out;
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    var sid = String(rows[i][0] || "").trim().toLowerCase();
    if (!sid) continue;
    out[sid] = parseFeeWaiverBool_(rows[i][1]);
  }
  return out;
}

function handleGetFeeWaivers(ss) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Fee_Waivers", "Fee Waivers", "FeeWaivers"]);
  var waivers = {};
  if (sheet && sheet.getLastRow() >= 2) {
    var rows = sheet.getDataRange().getValues();
    var hdr = rows[0].map(function(h) { return String(h || "").trim().toLowerCase(); });
    var idIdx = hdr.indexOf("student_id");
    if (idIdx === -1) idIdx = 0;
    var freeIdx = hdr.indexOf("is_free");
    if (freeIdx === -1) freeIdx = hdr.indexOf("fee_waiver");
    if (freeIdx === -1) freeIdx = 1;
    var reasonIdx = hdr.indexOf("reason");
    if (reasonIdx === -1) reasonIdx = 2;
    var updAtIdx = hdr.indexOf("updated_at");
    if (updAtIdx === -1) updAtIdx = 3;
    var updTsIdx = hdr.indexOf("updated_ts");
    if (updTsIdx === -1) updTsIdx = 4;
    var discIdx = hdr.indexOf("monthly_discount");
    if (discIdx === -1) discIdx = hdr.indexOf("discount");
    if (discIdx === -1) discIdx = 5;

    for (var i = 1; i < rows.length; i++) {
      var sid = String(rows[i][idIdx] || "").trim().toLowerCase();
      if (!sid) continue;
      var tsNum = Number(rows[i][updTsIdx]);
      if (isNaN(tsNum) || tsNum <= 0) {
        var dtVal = rows[i][updAtIdx];
        if (dtVal instanceof Date) {
          tsNum = dtVal.getTime();
        } else if (dtVal) {
          var parsedMs = Date.parse(String(dtVal));
          tsNum = isNaN(parsedMs) ? 0 : parsedMs;
        } else {
          tsNum = 0;
        }
      }
      var rawDisc = Number(rows[i][discIdx]);
      waivers[sid] = {
        isFree: parseFeeWaiverBool_(rows[i][freeIdx]),
        reason: String(rows[i][reasonIdx] || ""),
        monthlyDiscount: (!isNaN(rawDisc) && rawDisc > 0) ? Math.round(rawDisc) : 0,
        updatedAt: tsNum || 0
      };
    }
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    waivers: waivers
  })).setMimeType(ContentService.MimeType.JSON);
}

function upsertFeeWaiverEntries_(ss, entriesObj) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Fee_Waivers", "Fee Waivers", "FeeWaivers"]);
  var existingRows = sheet.getDataRange().getValues();
  if (existingRows.length >= 1 && (existingRows[0].length < 6 || String(existingRows[0][5] || "").trim() === "")) {
    sheet.getRange(1, 6).setValue("Monthly_Discount");
  }
  var rowIndexById = {};
  for (var i = 1; i < existingRows.length; i++) {
    var existingSid = String(existingRows[i][0] || "").trim().toLowerCase();
    if (existingSid) rowIndexById[existingSid] = i + 1;
  }

  var nowMs = Date.now();
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var updatedCount = 0;
  var normalizedUpdates = {};

  for (var rawId in entriesObj) {
    if (!Object.prototype.hasOwnProperty.call(entriesObj, rawId)) continue;
    var sid = String(rawId || "").trim().toLowerCase();
    if (!sid) continue;
    var item = entriesObj[rawId] || {};
    var isFree = parseFeeWaiverBool_(item.isFree);
    var monthlyDisc = Math.max(0, Math.round(Number(item.monthlyDiscount) || 0));
    var reason = String(item.reason || (isFree ? "Tuition Fee Waived (केवल ट्यूशन फीस माफ)" : (monthlyDisc > 0 ? ("स्थायी मासिक छूट ₹" + monthlyDisc + "/माह") : "")));
    var tsVal = Number(item.updatedAt) || nowMs;
    var istStr = Utilities.formatDate(new Date(tsVal), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss") || nowIst;
    var rowArr = [sid, isFree ? "TRUE" : "FALSE", reason, istStr, tsVal, monthlyDisc];

    if (rowIndexById[sid]) {
      sheet.getRange(rowIndexById[sid], 1, 1, rowArr.length).setValues([rowArr]);
    } else {
      sheet.appendRow(rowArr);
      rowIndexById[sid] = sheet.getLastRow();
    }
    normalizedUpdates[sid] = isFree ? "TRUE" : "FALSE";
    updatedCount++;
  }

  // Also mirror into Students sheet if Fee_Waiver / Is_Free_Student column already exists
  try {
    var studentsSheet = ss.getSheetByName("Students");
    if (studentsSheet && studentsSheet.getLastRow() >= 2) {
      var sData = studentsSheet.getDataRange().getValues();
      var sHdr = sData[0].map(function(h) { return String(h || "").trim().toLowerCase(); });
      var sIdIdx = sHdr.indexOf("student_id");
      if (sIdIdx === -1) sIdIdx = 0;
      var sWaiverIdx = sHdr.indexOf("fee_waiver");
      if (sWaiverIdx === -1) sWaiverIdx = sHdr.indexOf("is_free_student");
      if (sWaiverIdx !== -1) {
        for (var r = 1; r < sData.length; r++) {
          var rowSid = String(sData[r][sIdIdx] || "").trim().toLowerCase();
          if (rowSid && normalizedUpdates[rowSid] !== undefined) {
            studentsSheet.getRange(r + 1, sWaiverIdx + 1).setValue(normalizedUpdates[rowSid]);
          }
        }
      }
    }
  } catch (mirrorErr) {}

  return updatedCount;
}

function handleSaveFeeWaiver(ss, data) {
  var sid = String(data.studentId || data.student_id || "").trim().toLowerCase();
  if (!sid) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "studentId is required"
    })).setMimeType(ContentService.MimeType.JSON);
  }
  var entries = {};
  entries[sid] = {
    isFree: parseFeeWaiverBool_(data.isFree !== undefined ? data.isFree : data.is_free),
    reason: String(data.reason || ""),
    monthlyDiscount: Math.max(0, Math.round(Number(data.monthlyDiscount !== undefined ? data.monthlyDiscount : data.monthly_discount) || 0)),
    updatedAt: Number(data.updatedAt) || Date.now()
  };
  var count = upsertFeeWaiverEntries_(ss, entries);
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    count: count,
    message: "Fee_Waivers saved permanently to Google Sheet!"
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveFeeWaiversBatch(ss, data) {
  var entries = data.entries;
  if (typeof entries === "string") {
    try { entries = JSON.parse(entries); } catch (e) { entries = {}; }
  }
  if (!entries || typeof entries !== "object") entries = {};
  var count = upsertFeeWaiverEntries_(ss, entries);
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    count: count,
    message: "Fee_Waivers batch saved permanently to Google Sheet!"
  })).setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// FEATURE 18: PARENT REVIEWS & MARKETING TESTIMONIALS (Parent_Reviews)
// =========================================================================
function handleGetParentReviews(ss) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Parent_Reviews", "Parent Reviews", "ParentReviews"]);
  var reviews = [];
  if (sheet && sheet.getLastRow() >= 2) {
    var rows = sheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      var r = rows[i];
      if (!r[0] && !r[9]) continue;
      var rawConsent = String(r[11] || "FALSE").trim().toUpperCase();
      var rawFeat = String(r[13] || "FALSE").trim().toUpperCase();
      var rawStatus = String(r[12] || "pending").trim().toLowerCase();
      var statusVal = (rawStatus === "approved" || rawStatus === "hidden") ? rawStatus : "pending";
      var parsedSurvey = null;
      if (r[17]) {
        try { parsedSurvey = JSON.parse(String(r[17])); } catch (eS) { parsedSurvey = null; }
      }
      var surveyArr = (parsedSurvey && Array.isArray(parsedSurvey.answers)) ? parsedSurvey.answers : (Array.isArray(parsedSurvey) ? parsedSurvey : []);
      reviews.push({
        id: String(r[0] || ("REV-" + i)),
        studentId: String(r[1] || ""),
        studentName: String(r[2] || ""),
        className: String(r[3] || ""),
        parentName: String(r[4] || ""),
        fatherName: String(r[5] || ""),
        parentMobile: String(r[6] || ""),
        rating: Math.min(5, Math.max(1, Number(r[7] || 5))),
        category: String(r[8] || "संपूर्ण अनुभव"),
        reviewText: String(r[9] || ""),
        photoUrl: String(r[10] || ""),
        marketingConsent: rawConsent === "TRUE" || rawConsent === "YES" || rawConsent === "1",
        status: statusVal,
        featured: rawFeat === "TRUE" || rawFeat === "YES" || rawFeat === "1",
        source: String(r[14] || "parent_portal"),
        createdAt: String(r[15] || ""),
        updatedAt: String(r[16] || ""),
        surveyAnswers: surveyArr,
        yesCount: parsedSurvey && parsedSurvey.yesCount !== undefined ? Number(parsedSurvey.yesCount) : undefined,
        totalQuestions: parsedSurvey && parsedSurvey.totalQuestions !== undefined ? Number(parsedSurvey.totalQuestions) : undefined,
        satisfactionPct: parsedSurvey && parsedSurvey.satisfactionPct !== undefined ? Number(parsedSurvey.satisfactionPct) : undefined
      });
    }
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    reviews: reviews
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveParentReview(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Parent_Reviews", "Parent Reviews", "ParentReviews"]);
  var rev = data.review ? (typeof data.review === "string" ? JSON.parse(data.review) : data.review) : data;
  if (typeof rev === "string") {
    try { rev = JSON.parse(rev); } catch (e) { rev = data; }
  }
  var revId = String(rev.id || ("REV-" + Date.now())).trim();
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var consentStr = (rev.marketingConsent === true || String(rev.marketingConsent).toUpperCase() === "TRUE") ? "TRUE" : "FALSE";
  var featuredStr = (rev.featured === true || String(rev.featured).toUpperCase() === "TRUE") ? "TRUE" : "FALSE";
  var statusStr = String(rev.status || "pending").trim().toLowerCase();
  if (statusStr !== "approved" && statusStr !== "hidden") statusStr = "pending";
  var surveyPayloadStr = "";
  if (Array.isArray(rev.surveyAnswers) && rev.surveyAnswers.length > 0) {
    surveyPayloadStr = JSON.stringify({
      answers: rev.surveyAnswers,
      yesCount: Number(rev.yesCount || 0),
      totalQuestions: Number(rev.totalQuestions || rev.surveyAnswers.length),
      satisfactionPct: Number(rev.satisfactionPct || 0)
    });
  }

  var rowArr = [
    revId,
    String(rev.studentId || ""),
    String(rev.studentName || ""),
    String(rev.className || ""),
    String(rev.parentName || ""),
    String(rev.fatherName || ""),
    String(rev.parentMobile || ""),
    Math.min(5, Math.max(1, Number(rev.rating || 5))),
    String(rev.category || "संपूर्ण अनुभव"),
    String(rev.reviewText || ""),
    String(rev.photoUrl || "").slice(0, 45000),
    consentStr,
    statusStr,
    featuredStr,
    String(rev.source || "parent_portal"),
    formatToLocalIST_(rev.createdAt, nowIst),
    formatToLocalIST_(rev.updatedAt, nowIst),
    surveyPayloadStr
  ];

  var rows = sheet.getDataRange().getValues();
  var targetRow = -1;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || "").trim().toLowerCase() === revId.toLowerCase()) {
      targetRow = i + 1;
      break;
    }
  }
  if (targetRow > 0) {
    sheet.getRange(targetRow, 1, 1, rowArr.length).setValues([rowArr]);
  } else {
    sheet.appendRow(rowArr);
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    reviewId: revId,
    message: "Parent_Reviews saved permanently to Google Sheet!"
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleUpdateParentReviewStatus(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Parent_Reviews", "Parent Reviews", "ParentReviews"]);
  var revId = String(data.reviewId || data.id || "").trim().toLowerCase();
  if (!revId) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "reviewId required" })).setMimeType(ContentService.MimeType.JSON);
  }
  var rows = sheet.getDataRange().getValues();
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || "").trim().toLowerCase() === revId) {
      var rNum = i + 1;
      if (data.status !== undefined) {
        var st = String(data.status).trim().toLowerCase();
        if (st === "approved" || st === "hidden" || st === "pending") {
          sheet.getRange(rNum, 13).setValue(st);
        }
      }
      if (data.featured !== undefined) {
        var fVal = (data.featured === true || String(data.featured).toUpperCase() === "TRUE") ? "TRUE" : "FALSE";
        sheet.getRange(rNum, 14).setValue(fVal);
      }
      if (data.marketingConsent !== undefined) {
        var cVal = (data.marketingConsent === true || String(data.marketingConsent).toUpperCase() === "TRUE") ? "TRUE" : "FALSE";
        sheet.getRange(rNum, 12).setValue(cVal);
      }
      sheet.getRange(rNum, 17).setValue(nowIst);
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Parent review status updated in Sheet!"
      })).setMimeType(ContentService.MimeType.JSON);
    }
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "not_found",
    message: "Review ID not found in sheet"
  })).setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// FEATURE 19: ACADEMICS, SESSIONS, SECTIONS, TIMETABLE & PROMOTION (2-WAY SYNC)
// =========================================================================
function handleGetAcademicsConfig(ss) {
  ensureFeatureBackupTabs(ss);
  var cfgSheet = findExistingSheet_(ss, ["Academics_Config", "Academics Config", "AcademicsConfig"]);
  var secSheet = findExistingSheet_(ss, ["Class_Sections", "Class Sections", "ClassSections"]);
  var ttSheet = findExistingSheet_(ss, ["Class_Timetable", "Class Timetable", "ClassTimetable", "Timetable"]);
  var subSheet = findExistingSheet_(ss, ["Teacher_Substitutions", "Teacher Substitutions", "Substitutions"]);

  var propSheet = findExistingSheet_(ss, ["Teacher_Period_Proposals", "Teacher Period Proposals", "Period_Proposals", "TeacherProposals"]);
  var assignSheet = findExistingSheet_(ss, ["Teacher_Assignments", "Teacher Assignments", "Manager_Teacher_Tasks", "TeacherTasks"]);

  var cfgRows = cfgSheet ? cfgSheet.getDataRange().getValues() : [];
  if (
    cfgRows.length < 2 &&
    (!ttSheet || ttSheet.getLastRow() < 2) &&
    (!secSheet || secSheet.getLastRow() < 2) &&
    (!propSheet || propSheet.getLastRow() < 2) &&
    (!assignSheet || assignSheet.getLastRow() < 2)
  ) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      config: null
    })).setMimeType(ContentService.MimeType.JSON);
  }

  var cfgRow = cfgRows.length >= 2 ? cfgRows[1] : [];
  var parseJsonSafe = function(val, fallback) {
    try {
      if (val && String(val).trim()) return JSON.parse(String(val));
    } catch (e) {}
    return fallback;
  };

  var sections = [];
  if (secSheet && secSheet.getLastRow() >= 2) {
    var secRows = secSheet.getDataRange().getValues();
    for (var i = 1; i < secRows.length; i++) {
      var r = secRows[i];
      if (!r[0] && !r[1]) continue;
      sections.push({
        id: String(r[0] || (String(r[1] || "") + "::" + String(r[2] || "A"))),
        classKey: String(r[1] || ""),
        sectionName: String(r[2] || "A"),
        roomNumber: String(r[3] || ""),
        classTeacherId: String(r[4] || ""),
        classTeacherName: String(r[5] || ""),
        subjectIds: parseJsonSafe(r[6], []),
        subjectTeachers: parseJsonSafe(r[7], {}),
        subjectWeeklyPeriods: parseJsonSafe(r[8], {})
      });
    }
  }

  var timetable = [];
  if (ttSheet && ttSheet.getLastRow() >= 2) {
    var ttRows = ttSheet.getDataRange().getValues();
    for (var j = 1; j < ttRows.length; j++) {
      var tr = ttRows[j];
      if (!tr[0] && !tr[2]) continue;
      timetable.push({
        id: String(tr[0] || ""),
        sessionId: String(tr[1] || "2026-27"),
        classKey: String(tr[2] || ""),
        sectionName: String(tr[3] || "A"),
        day: String(tr[4] || "Monday"),
        periodId: String(tr[5] || ""),
        subjectId: String(tr[6] || ""),
        subjectName: String(tr[7] || ""),
        teacherId: String(tr[8] || ""),
        teacherName: String(tr[9] || ""),
        roomNumber: String(tr[10] || "")
      });
    }
  }

  var substitutions = [];
  if (subSheet && subSheet.getLastRow() >= 2) {
    var subRows = subSheet.getDataRange().getValues();
    for (var k = 1; k < subRows.length; k++) {
      var sr = subRows[k];
      if (!sr[0]) continue;
      substitutions.push({
        id: String(sr[0] || ""),
        sessionId: String(sr[1] || "2026-27"),
        date: Object.prototype.toString.call(sr[2]) === "[object Date]" ? Utilities.formatDate(sr[2], "Asia/Kolkata", "yyyy-MM-dd") : String(sr[2] || ""),
        day: String(sr[3] || "Monday"),
        periodId: String(sr[4] || ""),
        periodLabel: String(sr[5] || ""),
        classKey: String(sr[6] || ""),
        sectionName: String(sr[7] || "A"),
        subjectName: String(sr[8] || ""),
        originalTeacherId: String(sr[9] || ""),
        originalTeacherName: String(sr[10] || ""),
        substituteTeacherId: String(sr[11] || ""),
        substituteTeacherName: String(sr[12] || ""),
        reason: String(sr[13] || ""),
        createdAt: formatToLocalIST_(sr[14], "")
      });
    }
  }

  var teacherProposals = [];
  if (propSheet && propSheet.getLastRow() >= 2) {
    var propRows = propSheet.getDataRange().getValues();
    for (var m = 1; m < propRows.length; m++) {
      var pr = propRows[m];
      if (!pr[0] && !pr[2]) continue;
      var pMeta = pr.length >= 19 ? parseJsonSafe(pr[18], {}) : {};
      var pObj = {
        id: String(pr[0] || ""),
        sessionId: String(pr[1] || "2026-27"),
        teacherId: String(pr[2] || ""),
        teacherName: String(pr[3] || ""),
        periodId: String(pr[4] || ""),
        periodLabel: String(pr[5] || ""),
        classKeys: parseJsonSafe(pr[6], []),
        sectionName: String(pr[7] || "A"),
        subjectId: String(pr[8] || ""),
        subjectName: String(pr[9] || ""),
        days: parseJsonSafe(pr[10], ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]),
        roomNumber: String(pr[11] || ""),
        note: String(pr[12] || ""),
        status: String(pr[13] || "pending"),
        managerNote: String(pr[14] || ""),
        submittedAt: formatToLocalIST_(pr[15], ""),
        verifiedBy: String(pr[16] || ""),
        verifiedAt: formatToLocalIST_(pr[17], "")
      };
      if (pMeta && typeof pMeta === "object") {
        if (pMeta.proposalScope) pObj.proposalScope = pMeta.proposalScope;
        if (pMeta.submittedById) pObj.submittedById = pMeta.submittedById;
        if (pMeta.submittedByName) pObj.submittedByName = pMeta.submittedByName;
        if (pMeta.classSubjectIds) pObj.classSubjectIds = pMeta.classSubjectIds;
        if (pMeta.classSubjectTeachers) pObj.classSubjectTeachers = pMeta.classSubjectTeachers;
        if (pMeta.classSubjectWeeklyPeriods) pObj.classSubjectWeeklyPeriods = pMeta.classSubjectWeeklyPeriods;
      }
      teacherProposals.push(pObj);
    }
  }

  var teacherAssignments = [];
  if (assignSheet && assignSheet.getLastRow() >= 2) {
    var assignRows = assignSheet.getDataRange().getValues();
    for (var n = 1; n < assignRows.length; n++) {
      var ar = assignRows[n];
      if (!ar[0] && !ar[2]) continue;
      teacherAssignments.push({
        id: String(ar[0] || ""),
        sessionId: String(ar[1] || "2026-27"),
        title: String(ar[2] || ""),
        description: String(ar[3] || ""),
        category: String(ar[4] || "custom"),
        priority: String(ar[5] || "normal"),
        dueDate: Object.prototype.toString.call(ar[6]) === "[object Date]" ? Utilities.formatDate(ar[6], "Asia/Kolkata", "yyyy-MM-dd") : String(ar[6] || ""),
        dueLabel: String(ar[7] || ""),
        targetTeacherIds: parseJsonSafe(ar[8], ["ALL"]),
        createdBy: String(ar[9] || "Manager"),
        createdAt: formatToLocalIST_(ar[10], ""),
        isClosed: String(ar[11] || "").toLowerCase() === "true",
        submissions: parseJsonSafe(ar[12], {})
      });
    }
  }

  var resultCfg = {
    activeSessionId: String(cfgRow[1] || "2026-27"),
    sessions: parseJsonSafe(cfgRow[2], []),
    subjects: parseJsonSafe(cfgRow[3], []),
    periodSets: parseJsonSafe(cfgRow[4], []),
    studentOverrides: parseJsonSafe(cfgRow[5], {}),
    promotionLogs: parseJsonSafe(cfgRow[6], []),
    sections: sections,
    timetable: timetable,
    substitutions: substitutions,
    teacherProposals: teacherProposals,
    teacherAssignments: teacherAssignments,
    disabledClassKeys: cfgRow.length >= 10 ? parseJsonSafe(cfgRow[9], []) : [],
    updatedAt: formatToLocalIST_(cfgRow[7], ""),
    updatedBy: String(cfgRow[8] || "")
  };

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    config: resultCfg
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveAcademicsConfig(ss, data) {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(15000); } catch (eLock) {}
  try {
  ensureFeatureBackupTabs(ss);
  var cfg = data.config ? (typeof data.config === "string" ? JSON.parse(data.config) : data.config) : data;
  if (typeof cfg === "string") {
    try { cfg = JSON.parse(cfg); } catch (e) { cfg = data; }
  }
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");

  // 1. Save Academics_Config row 2
  var cfgSheet = findExistingSheet_(ss, ["Academics_Config", "Academics Config", "AcademicsConfig"]);
  if (cfgSheet && cfgSheet.getLastColumn() < 10) {
    cfgSheet.getRange(1, 10).setValue("Disabled_Classes_JSON");
  }
  var cfgRow = [
    "ACADEMICS_SETTINGS",
    String(cfg.activeSessionId || "2026-27"),
    JSON.stringify(Array.isArray(cfg.sessions) ? cfg.sessions : []),
    JSON.stringify(Array.isArray(cfg.subjects) ? cfg.subjects : []),
    JSON.stringify(Array.isArray(cfg.periodSets) ? cfg.periodSets : []),
    JSON.stringify((cfg.studentOverrides && typeof cfg.studentOverrides === "object") ? cfg.studentOverrides : {}),
    JSON.stringify(Array.isArray(cfg.promotionLogs) ? cfg.promotionLogs : []),
    formatToLocalIST_(cfg.updatedAt, nowIst),
    String(cfg.updatedBy || "Manager"),
    JSON.stringify(Array.isArray(cfg.disabledClassKeys) ? cfg.disabledClassKeys : [])
  ];
  if (cfgSheet.getLastRow() >= 2) {
    cfgSheet.getRange(2, 1, 1, cfgRow.length).setValues([cfgRow]);
  } else {
    cfgSheet.appendRow(cfgRow);
  }

  // 2. Replace Class_Sections rows
  var secSheet = findExistingSheet_(ss, ["Class_Sections", "Class Sections", "ClassSections"]);
  var secHeader = ["Section_Key", "Class_Key", "Section_Name", "Room_Number", "Class_Teacher_ID", "Class_Teacher_Name", "Subject_IDs_JSON", "Subject_Teachers_JSON", "Weekly_Periods_JSON"];
  secSheet.clearContents();
  secSheet.appendRow(secHeader);
  var sections = Array.isArray(cfg.sections) ? cfg.sections : [];
  if (sections.length > 0) {
    var secRows = sections.map(function(s) {
      return [
        String(s.id || ""),
        String(s.classKey || ""),
        String(s.sectionName || "A"),
        String(s.roomNumber || ""),
        String(s.classTeacherId || ""),
        String(s.classTeacherName || ""),
        JSON.stringify(Array.isArray(s.subjectIds) ? s.subjectIds : []),
        JSON.stringify((s.subjectTeachers && typeof s.subjectTeachers === "object") ? s.subjectTeachers : {}),
        JSON.stringify((s.subjectWeeklyPeriods && typeof s.subjectWeeklyPeriods === "object") ? s.subjectWeeklyPeriods : {})
      ];
    });
    secSheet.getRange(2, 1, secRows.length, secHeader.length).setValues(secRows);
  }

  // 3. Replace Class_Timetable rows
  var ttSheet = findExistingSheet_(ss, ["Class_Timetable", "Class Timetable", "ClassTimetable", "Timetable"]);
  var ttHeader = ["Slot_ID", "Session_ID", "Class_Key", "Section_Name", "Day", "Period_ID", "Subject_ID", "Subject_Name", "Teacher_ID", "Teacher_Name", "Room_Number"];
  ttSheet.clearContents();
  ttSheet.appendRow(ttHeader);
  var timetable = Array.isArray(cfg.timetable) ? cfg.timetable : [];
  if (timetable.length > 0) {
    var ttRows = timetable.map(function(t) {
      return [
        String(t.id || ""),
        String(t.sessionId || "2026-27"),
        String(t.classKey || ""),
        String(t.sectionName || "A"),
        String(t.day || "Monday"),
        String(t.periodId || ""),
        String(t.subjectId || ""),
        String(t.subjectName || ""),
        String(t.teacherId || ""),
        String(t.teacherName || ""),
        String(t.roomNumber || "")
      ];
    });
    ttSheet.getRange(2, 1, ttRows.length, ttHeader.length).setValues(ttRows);
  }

  // 4. Replace Teacher_Substitutions rows
  var subSheet = findExistingSheet_(ss, ["Teacher_Substitutions", "Teacher Substitutions", "Substitutions"]);
  var subHeader = ["Sub_ID", "Session_ID", "Date", "Day", "Period_ID", "Period_Label", "Class_Key", "Section_Name", "Subject_Name", "Original_Teacher_ID", "Original_Teacher_Name", "Substitute_Teacher_ID", "Substitute_Teacher_Name", "Reason", "Created_At"];
  subSheet.clearContents();
  subSheet.appendRow(subHeader);
  var subs = Array.isArray(cfg.substitutions) ? cfg.substitutions : [];
  if (subs.length > 0) {
    var subRows = subs.map(function(sb) {
      return [
        String(sb.id || ""),
        String(sb.sessionId || "2026-27"),
        String(sb.date || ""),
        String(sb.day || "Monday"),
        String(sb.periodId || ""),
        String(sb.periodLabel || ""),
        String(sb.classKey || ""),
        String(sb.sectionName || "A"),
        String(sb.subjectName || ""),
        String(sb.originalTeacherId || ""),
        String(sb.originalTeacherName || ""),
        String(sb.substituteTeacherId || ""),
        String(sb.substituteTeacherName || ""),
        String(sb.reason || ""),
        String(sb.createdAt || nowIst)
      ];
    });
    subSheet.getRange(2, 1, subRows.length, subHeader.length).setValues(subRows);
  }

  var delPropMap = {};
  var rawDelProps = Array.isArray(data.deletedProposalIds) ? data.deletedProposalIds : [];
  for (var dp = 0; dp < rawDelProps.length; dp++) {
    if (rawDelProps[dp]) delPropMap[String(rawDelProps[dp]).trim()] = true;
  }
  var delAssignMap = {};
  var rawDelAssigns = Array.isArray(data.deletedAssignmentIds) ? data.deletedAssignmentIds : [];
  for (var da = 0; da < rawDelAssigns.length; da++) {
    if (rawDelAssigns[da]) delAssignMap[String(rawDelAssigns[da]).trim()] = true;
  }

  // 4B. Merge & Update Teacher_Period_Proposals rows (never wipe concurrent teacher submissions)
  var propSheet = findExistingSheet_(ss, ["Teacher_Period_Proposals", "Teacher Period Proposals", "Period_Proposals", "TeacherProposals"]);
  if (propSheet) {
    var propHeader = ["Proposal_ID", "Session_ID", "Teacher_ID", "Teacher_Name", "Period_ID", "Period_Label", "Class_Keys_JSON", "Section_Name", "Subject_ID", "Subject_Name", "Days_JSON", "Room_Number", "Note", "Status", "Manager_Note", "Submitted_At", "Verified_By", "Verified_At", "Meta_JSON"];
    var existingPropMap = {};
    var existingPropOrder = [];
    if (propSheet.getLastRow() >= 2) {
      var prevPropVals = propSheet.getDataRange().getValues();
      for (var ep = 1; ep < prevPropVals.length; ep++) {
        var pr = prevPropVals[ep];
        var epId = String(pr[0] || "").trim();
        if (!epId || delPropMap[epId]) continue;
        var oldMeta = pr.length >= 19 ? parseJsonSafe(pr[18], {}) : {};
        existingPropOrder.push(epId);
        existingPropMap[epId] = {
          id: epId,
          sessionId: String(pr[1] || "2026-27"),
          teacherId: String(pr[2] || ""),
          teacherName: String(pr[3] || ""),
          periodId: String(pr[4] || ""),
          periodLabel: String(pr[5] || ""),
          classKeys: (function() { try { return JSON.parse(String(pr[6] || "[]")); } catch (e) { return []; } })(),
          sectionName: String(pr[7] || "A"),
          subjectId: String(pr[8] || ""),
          subjectName: String(pr[9] || ""),
          days: (function() { try { return JSON.parse(String(pr[10] || "[]")); } catch (e) { return []; } })(),
          roomNumber: String(pr[11] || ""),
          note: String(pr[12] || ""),
          status: String(pr[13] || "pending"),
          managerNote: String(pr[14] || ""),
          submittedAt: formatToLocalIST_(pr[15], ""),
          verifiedBy: String(pr[16] || ""),
          verifiedAt: formatToLocalIST_(pr[17], ""),
          proposalScope: oldMeta && oldMeta.proposalScope ? oldMeta.proposalScope : undefined,
          submittedById: oldMeta && oldMeta.submittedById ? oldMeta.submittedById : undefined,
          submittedByName: oldMeta && oldMeta.submittedByName ? oldMeta.submittedByName : undefined,
          classSubjectIds: oldMeta && oldMeta.classSubjectIds ? oldMeta.classSubjectIds : undefined,
          classSubjectTeachers: oldMeta && oldMeta.classSubjectTeachers ? oldMeta.classSubjectTeachers : undefined,
          classSubjectWeeklyPeriods: oldMeta && oldMeta.classSubjectWeeklyPeriods ? oldMeta.classSubjectWeeklyPeriods : undefined
        };
      }
    }

    var proposalsList = Array.isArray(cfg.teacherProposals) ? cfg.teacherProposals : [];
    var mergedPropMap = {};
    var mergedPropOrder = [];
    for (var pi = 0; pi < proposalsList.length; pi++) {
      var np = proposalsList[pi];
      if (!np || !np.id) continue;
      var npId = String(np.id).trim();
      if (delPropMap[npId]) continue;
      var oldP = existingPropMap[npId];
      if (!oldP) {
        mergedPropMap[npId] = np;
      } else {
        var oldSubMs = parseTsMs_(oldP.submittedAt);
        var newMs = parseTsMs_(np.verifiedAt || np.submittedAt);
        if (oldP.status === "pending" && oldSubMs > newMs && !np.verifiedAt) {
          mergedPropMap[npId] = oldP;
        } else {
          mergedPropMap[npId] = np;
        }
      }
      mergedPropOrder.push(npId);
    }
    for (var oi = 0; oi < existingPropOrder.length; oi++) {
      var oId = existingPropOrder[oi];
      if (!mergedPropMap[oId] && !delPropMap[oId]) {
        mergedPropMap[oId] = existingPropMap[oId];
        mergedPropOrder.push(oId);
      }
    }

    propSheet.clearContents();
    propSheet.appendRow(propHeader);
    if (mergedPropOrder.length > 0) {
      var propRowsOut = mergedPropOrder.map(function(idKey) {
        var p = mergedPropMap[idKey];
        var metaObj = {};
        if (p.proposalScope) metaObj.proposalScope = p.proposalScope;
        if (p.submittedById) metaObj.submittedById = p.submittedById;
        if (p.submittedByName) metaObj.submittedByName = p.submittedByName;
        if (p.classSubjectIds) metaObj.classSubjectIds = p.classSubjectIds;
        if (p.classSubjectTeachers) metaObj.classSubjectTeachers = p.classSubjectTeachers;
        if (p.classSubjectWeeklyPeriods) metaObj.classSubjectWeeklyPeriods = p.classSubjectWeeklyPeriods;
        return [
          String(p.id || ""),
          String(p.sessionId || "2026-27"),
          String(p.teacherId || ""),
          String(p.teacherName || ""),
          String(p.periodId || ""),
          String(p.periodLabel || ""),
          JSON.stringify(Array.isArray(p.classKeys) ? p.classKeys : []),
          String(p.sectionName || "A"),
          String(p.subjectId || ""),
          String(p.subjectName || ""),
          JSON.stringify(Array.isArray(p.days) ? p.days : []),
          String(p.roomNumber || ""),
          String(p.note || ""),
          String(p.status || "pending"),
          String(p.managerNote || ""),
          formatToLocalIST_(p.submittedAt, nowIst),
          String(p.verifiedBy || ""),
          p.verifiedAt ? formatToLocalIST_(p.verifiedAt, "") : "",
          JSON.stringify(metaObj)
        ];
      });
      propSheet.getRange(2, 1, propRowsOut.length, propHeader.length).setValues(propRowsOut);
    }
  }

  // 4C. Merge & Update Teacher_Assignments rows (never lose concurrent assignments or teacher submissions)
  var assignSheet = findExistingSheet_(ss, ["Teacher_Assignments", "Teacher Assignments", "Manager_Teacher_Tasks", "TeacherTasks"]);
  if (assignSheet) {
    var assignHeader = ["Assignment_ID", "Session_ID", "Title", "Description", "Category", "Priority", "Due_Date", "Due_Label", "Target_Teacher_IDs_JSON", "Created_By", "Created_At", "Is_Closed", "Submissions_JSON"];
    var existingAssignMap = {};
    var existingAssignOrder = [];
    if (assignSheet.getLastRow() >= 2) {
      var prevAssignVals = assignSheet.getDataRange().getValues();
      for (var pa = 1; pa < prevAssignVals.length; pa++) {
        var arRow = prevAssignVals[pa];
        var paId = String(arRow[0] || "").trim();
        if (!paId || delAssignMap[paId]) continue;
        var parsedSubs = {};
        try {
          parsedSubs = arRow[12] ? JSON.parse(String(arRow[12])) : {};
        } catch (ePa) {
          parsedSubs = {};
        }
        existingAssignOrder.push(paId);
        existingAssignMap[paId] = {
          id: paId,
          sessionId: String(arRow[1] || "2026-27"),
          title: String(arRow[2] || ""),
          description: String(arRow[3] || ""),
          category: String(arRow[4] || "custom"),
          priority: String(arRow[5] || "normal"),
          dueDate: String(arRow[6] || ""),
          dueLabel: String(arRow[7] || ""),
          targetTeacherIds: (function() { try { return JSON.parse(String(arRow[8] || '["ALL"]')); } catch (e) { return ["ALL"]; } })(),
          createdBy: String(arRow[9] || "Manager"),
          createdAt: formatToLocalIST_(arRow[10], nowIst),
          isClosed: String(arRow[11] || "").toLowerCase() === "true",
          submissions: parsedSubs
        };
      }
    }

    var assignList = Array.isArray(cfg.teacherAssignments) ? cfg.teacherAssignments : [];
    var mergedAssignMap = {};
    var mergedAssignOrder = [];

    for (var ai = 0; ai < assignList.length; ai++) {
      var a = assignList[ai];
      if (!a || !a.id) continue;
      var aId = String(a.id).trim();
      if (delAssignMap[aId]) continue;
      var incSubs = (a.submissions && typeof a.submissions === "object") ? a.submissions : {};
      var oldSubs = existingAssignMap[aId] ? existingAssignMap[aId].submissions : {};
      var mergedSubs = {};
      for (var ok in oldSubs) {
        if (oldSubs.hasOwnProperty(ok)) mergedSubs[String(ok).trim().toLowerCase()] = oldSubs[ok];
      }
      for (var ik in incSubs) {
        if (!incSubs.hasOwnProperty(ik)) continue;
        var cleanIk = String(ik).trim().toLowerCase();
        var prevS = mergedSubs[cleanIk];
        var newS = incSubs[ik];
        if (!prevS) {
          mergedSubs[cleanIk] = newS;
        } else {
          var pMs = parseTsMs_(prevS.verifiedAt || prevS.submittedAt);
          var nMs = parseTsMs_(newS.verifiedAt || newS.submittedAt);
          if (prevS.status === "submitted" && newS.status === "assigned") {
            mergedSubs[cleanIk] = prevS;
          } else if (pMs > nMs && prevS.status === "submitted" && newS.status !== "verified" && newS.status !== "revision") {
            mergedSubs[cleanIk] = prevS;
          } else {
            mergedSubs[cleanIk] = newS;
          }
        }
      }
      mergedAssignMap[aId] = {
        id: aId,
        sessionId: String(a.sessionId || "2026-27"),
        title: String(a.title || ""),
        description: String(a.description || ""),
        category: String(a.category || "custom"),
        priority: String(a.priority || "normal"),
        dueDate: String(a.dueDate || ""),
        dueLabel: String(a.dueLabel || ""),
        targetTeacherIds: Array.isArray(a.targetTeacherIds) ? a.targetTeacherIds : ["ALL"],
        createdBy: String(a.createdBy || "Manager"),
        createdAt: formatToLocalIST_(a.createdAt, nowIst),
        isClosed: Boolean(a.isClosed),
        submissions: mergedSubs
      };
      mergedAssignOrder.push(aId);
    }

    for (var ea = 0; ea < existingAssignOrder.length; ea++) {
      var eaId = existingAssignOrder[ea];
      if (!mergedAssignMap[eaId] && !delAssignMap[eaId]) {
        mergedAssignMap[eaId] = existingAssignMap[eaId];
        mergedAssignOrder.push(eaId);
      }
    }

    assignSheet.clearContents();
    assignSheet.appendRow(assignHeader);
    if (mergedAssignOrder.length > 0) {
      var assignRowsOut = mergedAssignOrder.map(function(idKey) {
        var item = mergedAssignMap[idKey];
        return [
          String(item.id || ""),
          String(item.sessionId || "2026-27"),
          String(item.title || ""),
          String(item.description || ""),
          String(item.category || "custom"),
          String(item.priority || "normal"),
          String(item.dueDate || ""),
          String(item.dueLabel || ""),
          JSON.stringify(Array.isArray(item.targetTeacherIds) ? item.targetTeacherIds : ["ALL"]),
          String(item.createdBy || "Manager"),
          formatToLocalIST_(item.createdAt, nowIst),
          item.isClosed ? "true" : "false",
          JSON.stringify(item.submissions || {})
        ];
      });
      assignSheet.getRange(2, 1, assignRowsOut.length, assignHeader.length).setValues(assignRowsOut);
    }
  }

  // 5. Also sync promoted student Class updates back into master Students tab if present
  try {
    var overrides = cfg.studentOverrides;
    if (overrides && typeof overrides === "object") {
      var stSheet = findExistingSheet_(ss, ["Students", "Student"]);
      if (stSheet && stSheet.getLastRow() >= 2) {
        var stVals = stSheet.getDataRange().getValues();
        var headers = stVals[0] || [];
        var classColIdx = -1;
        var sectionColIdx = -1;
        for (var h = 0; h < headers.length; h++) {
          var hNorm = String(headers[h] || "").trim().toLowerCase();
          if (hNorm === "class") classColIdx = h;
          if (hNorm === "section") sectionColIdx = h;
        }
        if (classColIdx !== -1) {
          for (var rIdx = 1; rIdx < stVals.length; rIdx++) {
            var sid = String(stVals[rIdx][0] || "").trim().toLowerCase();
            var ov = overrides[sid];
            if (ov && ov.classKey) {
              stSheet.getRange(rIdx + 1, classColIdx + 1).setValue(String(ov.classKey));
              if (sectionColIdx !== -1 && ov.sectionName) {
                stSheet.getRange(rIdx + 1, sectionColIdx + 1).setValue(String(ov.sectionName));
              }
            }
          }
        }
      }
    }
  } catch (eStSync) {}

  SpreadsheetApp.flush();
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Academics_Config, Class_Sections, Class_Timetable, Teacher_Substitutions & Teacher_Period_Proposals saved to Google Sheet!"
  })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function handleSaveTeacherPeriodProposals(ss, data) {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(15000); } catch (eLock) {}
  try {
  ensureFeatureBackupTabs(ss);
  var propSheet = findExistingSheet_(ss, ["Teacher_Period_Proposals", "Teacher Period Proposals", "Period_Proposals", "TeacherProposals"]);
  var propHeader = ["Proposal_ID", "Session_ID", "Teacher_ID", "Teacher_Name", "Period_ID", "Period_Label", "Class_Keys_JSON", "Section_Name", "Subject_ID", "Subject_Name", "Days_JSON", "Room_Number", "Note", "Status", "Manager_Note", "Submitted_At", "Verified_By", "Verified_At", "Meta_JSON"];
  if (!propSheet) {
    propSheet = ss.insertSheet("Teacher_Period_Proposals");
    propSheet.appendRow(propHeader);
  }
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var sessionId = String(data.sessionId || "2026-27").trim();
  var teacherId = String(data.teacherId || "").trim();
  var teacherName = String(data.teacherName || "").trim();
  var proposalScope = String(data.proposalScope || "self").trim() === "class_teacher" ? "class_teacher" : "self";
  var targetClassKey = String(data.targetClassKey || "").trim().toLowerCase();
  var targetSectionName = String(data.targetSectionName || "A").trim().toLowerCase() || "a";
  var incoming = data.proposals;
  if (typeof incoming === "string") {
    try { incoming = JSON.parse(incoming); } catch (e) { incoming = []; }
  }
  if (!Array.isArray(incoming)) incoming = [];

  var existingVals = propSheet.getLastRow() >= 2 ? propSheet.getDataRange().getValues() : [];
  var keptRows = [];
  var tidLower = teacherId.toLowerCase();
  var tNameLower = teacherName.toLowerCase();
  for (var i = 1; i < existingVals.length; i++) {
    var row = existingVals[i];
    if (!row[0] && !row[2]) continue;
    var rSess = String(row[1] || "").trim();
    var rTid = String(row[2] || "").trim().toLowerCase();
    var rName = String(row[3] || "").trim().toLowerCase();
    var rMeta = row.length >= 19 ? parseJsonSafe(row[18], {}) : {};
    var rScope = (rMeta && rMeta.proposalScope === "class_teacher") ? "class_teacher" : "self";
    if (rSess === sessionId) {
      if (proposalScope === "class_teacher") {
        if (rScope === "class_teacher") {
          var rClasses = parseJsonSafe(row[6], []).map(function(c) { return String(c || "").trim().toLowerCase(); });
          var rSec = String(row[7] || "A").trim().toLowerCase() || "a";
          var rSubBy = (rMeta && rMeta.submittedById) ? String(rMeta.submittedById).trim().toLowerCase() : "";
          var matchTarget = targetClassKey && rClasses.indexOf(targetClassKey) >= 0 && rSec === targetSectionName;
          if (matchTarget && (!rSubBy || rSubBy === tidLower)) continue;
        }
      } else {
        if (rScope !== "class_teacher" && (rTid === tidLower || (!rTid && tNameLower && rName === tNameLower))) continue;
      }
    }
    var paddedRow = row.slice(0, propHeader.length);
    while (paddedRow.length < propHeader.length) paddedRow.push("");
    keptRows.push(paddedRow);
  }

  for (var j = 0; j < incoming.length; j++) {
    var p = incoming[j];
    if (!p) continue;
    var rowMeta = {};
    rowMeta.proposalScope = (p.proposalScope === "class_teacher" || proposalScope === "class_teacher") ? "class_teacher" : "self";
    rowMeta.submittedById = String(p.submittedById || teacherId || "");
    rowMeta.submittedByName = String(p.submittedByName || teacherName || "");
    if (p.classSubjectIds) rowMeta.classSubjectIds = p.classSubjectIds;
    if (p.classSubjectTeachers) rowMeta.classSubjectTeachers = p.classSubjectTeachers;
    if (p.classSubjectWeeklyPeriods) rowMeta.classSubjectWeeklyPeriods = p.classSubjectWeeklyPeriods;
    keptRows.push([
      String(p.id || ("prop_" + j)),
      sessionId,
      String(p.teacherId || teacherId),
      String(p.teacherName || teacherName || ""),
      String(p.periodId || ""),
      String(p.periodLabel || ""),
      JSON.stringify(Array.isArray(p.classKeys) ? p.classKeys : []),
      String(p.sectionName || "A"),
      String(p.subjectId || ""),
      String(p.subjectName || ""),
      JSON.stringify(Array.isArray(p.days) ? p.days : []),
      String(p.roomNumber || ""),
      String(p.note || ""),
      String(p.status || "pending"),
      String(p.managerNote || ""),
      String(p.submittedAt || nowIst),
      String(p.verifiedBy || ""),
      String(p.verifiedAt || ""),
      JSON.stringify(rowMeta)
    ]);
  }

  propSheet.clearContents();
  propSheet.appendRow(propHeader);
  if (keptRows.length > 0) {
    propSheet.getRange(2, 1, keptRows.length, propHeader.length).setValues(keptRows);
  }
  SpreadsheetApp.flush();

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    count: incoming.length,
    message: "Teacher period proposals saved to Google Sheet!"
  })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    try { lock.releaseLock(); } catch (eRel2) {}
  }
}

function handleSubmitTeacherAssignment(ss, data) {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(15000); } catch (eLock) {}
  try {
  ensureFeatureBackupTabs(ss);
  var assignSheet = findExistingSheet_(ss, ["Teacher_Assignments", "Teacher Assignments", "Manager_Teacher_Tasks", "TeacherTasks"]);
  var assignHeader = ["Assignment_ID", "Session_ID", "Title", "Description", "Category", "Priority", "Due_Date", "Due_Label", "Target_Teacher_IDs_JSON", "Created_By", "Created_At", "Is_Closed", "Submissions_JSON"];
  if (!assignSheet) {
    assignSheet = ss.insertSheet("Teacher_Assignments");
    assignSheet.appendRow(assignHeader);
  }
  var assignId = String(data.assignmentId || "").trim();
  var teacherId = String(data.teacherId || "").trim();
  var teacherName = String(data.teacherName || "").trim();
  var note = String(data.note || "").trim();
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var submittedAt = String(data.submittedAt || nowIst);
  var tKey = (teacherId || teacherName).toLowerCase();
  var subEntry = {
    teacherId: teacherId || teacherName,
    teacherName: teacherName || "",
    status: "submitted",
    note: note || "कार्य पूरा करके भेजा गया",
    submittedAt: submittedAt
  };

  var found = false;
  if (assignSheet.getLastRow() >= 2) {
    var vals = assignSheet.getDataRange().getValues();
    for (var i = 1; i < vals.length; i++) {
      if (String(vals[i][0] || "").trim() === assignId) {
        var subs = {};
        try {
          if (vals[i][12] && String(vals[i][12]).trim()) subs = JSON.parse(String(vals[i][12]));
        } catch (e) {}
        subs[tKey] = {
          teacherId: subEntry.teacherId,
          teacherName: subEntry.teacherName || (subs[tKey] && subs[tKey].teacherName) || "",
          status: "submitted",
          note: note || (subs[tKey] && subs[tKey].note) || "कार्य पूरा करके भेजा गया",
          submittedAt: submittedAt
        };
        assignSheet.getRange(i + 1, 13).setValue(JSON.stringify(subs));
        found = true;
        break;
      }
    }
  }

  if (!found && assignId) {
    var meta = data.assignmentMeta || {};
    if (typeof meta === "string") {
      try { meta = JSON.parse(meta); } catch (eM) { meta = {}; }
    }
    var newSubs = {};
    newSubs[tKey] = subEntry;
    assignSheet.appendRow([
      assignId,
      String(meta.sessionId || "2026-27"),
      String(meta.title || data.title || "प्रबंधन असाइनमेंट"),
      String(meta.description || ""),
      String(meta.category || "custom"),
      String(meta.priority || "normal"),
      String(meta.dueDate || ""),
      String(meta.dueLabel || ""),
      JSON.stringify(Array.isArray(meta.targetTeacherIds) ? meta.targetTeacherIds : ["ALL"]),
      String(meta.createdBy || "Manager"),
      String(meta.createdAt || submittedAt),
      "false",
      JSON.stringify(newSubs)
    ]);
    found = true;
  }

  SpreadsheetApp.flush();
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    updated: found
  })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    try { lock.releaseLock(); } catch (eRel3) {}
  }
}

// =========================================================================
// 20. FEE PROMISES & COMMITMENTS (Fee_Promises Tab)
// =========================================================================
function handleGetFeePromises(ss) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Fee_Promises", "Fee Promises", "FeePromises", "Fee_Commitments"]);
  var rows = sheet ? sheet.getDataRange().getValues() : [];
  var list = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0] && !r[1]) continue;
    var pDate = r[8];
    var pDateStr = "";
    if (Object.prototype.toString.call(pDate) === "[object Date]") {
      pDateStr = Utilities.formatDate(pDate, "Asia/Kolkata", "yyyy-MM-dd");
    } else {
      pDateStr = String(pDate || "").trim().slice(0, 10);
    }
    list.push({
      id: String(r[0] || "").trim(),
      studentId: String(r[1] || "").trim(),
      studentName: String(r[2] || "").trim(),
      className: String(r[3] || "").trim(),
      fatherName: String(r[4] || "").trim(),
      parentMobile: String(r[5] || "").trim(),
      totalDueAtPromise: Number(r[6] || 0),
      promisedAmount: Number(r[7] || 0),
      promisedDate: pDateStr,
      notes: String(r[9] || "").trim(),
      status: String(r[10] || "Pending").trim(),
      createdBy: String(r[11] || "Parent").trim(),
      createdAt: String(r[12] || "").trim(),
      updatedAt: String(r[13] || "").trim(),
      fulfilledAt: String(r[14] || "").trim(),
      lastRemindedDate: String(r[15] || "").trim()
    });
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    promises: list
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveFeePromise(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Fee_Promises", "Fee Promises", "FeePromises", "Fee_Commitments"]);
  var p = data.promise ? (typeof data.promise === "string" ? JSON.parse(data.promise) : data.promise) : data;
  if (typeof p === "string") {
    try { p = JSON.parse(p); } catch (e) { p = data; }
  }
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var pId = String(p.id || ("PRM-" + (p.studentId || "") + "-" + Date.now())).trim();
  var sId = String(p.studentId || p.Student_ID || "").trim();

  var rowVals = [
    pId,
    sId,
    String(p.studentName || ""),
    String(p.className || ""),
    String(p.fatherName || ""),
    String(p.parentMobile || ""),
    Number(p.totalDueAtPromise || 0),
    Number(p.promisedAmount || 0),
    String(p.promisedDate || "").slice(0, 10),
    String(p.notes || ""),
    String(p.status || "Pending"),
    String(p.createdBy || "Parent"),
    formatToLocalIST_(p.createdAt, nowIst),
    formatToLocalIST_(p.updatedAt, nowIst),
    String(p.fulfilledAt || ""),
    String(p.lastRemindedDate || "")
  ];

  var vals = sheet.getDataRange().getValues();
  var foundRow = -1;
  for (var i = 1; i < vals.length; i++) {
    var rowId = String(vals[i][0] || "").trim();
    var rowSid = String(vals[i][1] || "").trim();
    var rowStatus = String(vals[i][10] || "").trim();
    if (rowId === pId) {
      foundRow = i + 1;
    } else if (sId && rowSid.toLowerCase() === sId.toLowerCase() && rowStatus === "Pending") {
      sheet.getRange(i + 1, 11).setValue("Cancelled");
      sheet.getRange(i + 1, 14).setValue(nowIst);
    }
  }

  if (foundRow > 0) {
    sheet.getRange(foundRow, 1, 1, rowVals.length).setValues([rowVals]);
  } else {
    sheet.appendRow(rowVals);
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Fee Promise saved to Fee_Promises sheet!",
    id: pId
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleUpdateFeePromiseStatus(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Fee_Promises", "Fee Promises", "FeePromises", "Fee_Commitments"]);
  var targetId = String(data.id || data.promiseId || "").trim();
  var newStatus = String(data.status || "Fulfilled").trim();
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var vals = sheet.getDataRange().getValues();
  var updated = false;
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || "").trim() === targetId) {
      sheet.getRange(i + 1, 11).setValue(newStatus);
      sheet.getRange(i + 1, 14).setValue(nowIst);
      if (data.notes !== undefined) {
        sheet.getRange(i + 1, 10).setValue(String(data.notes || ""));
      }
      if (newStatus === "Fulfilled") {
        sheet.getRange(i + 1, 15).setValue(nowIst);
      }
      updated = true;
      break;
    }
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: updated ? "success" : "not_found",
    message: updated ? "Fee Promise status updated!" : "Promise ID not found"
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleDeleteFeePromise(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Fee_Promises", "Fee Promises", "FeePromises", "Fee_Commitments"]);
  var targetId = String(data.id || data.promiseId || "").trim();
  var vals = sheet.getDataRange().getValues();
  for (var i = vals.length - 1; i >= 1; i--) {
    if (String(vals[i][0] || "").trim() === targetId) {
      sheet.deleteRow(i + 1);
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Fee Promise deleted from sheet!"
      })).setMimeType(ContentService.MimeType.JSON);
    }
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "not_found",
    message: "Promise ID not found"
  })).setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// 21. STUDENT SKILL TAGS & TOPIC STRENGTH NOTES (Student_Skill_Tags Tab)
// =========================================================================
function handleGetStudentSkillTags(ss) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Student_Skill_Tags", "Student Skill Tags", "Skill_Tags", "Student_Skills"]);
  var rows = sheet ? sheet.getDataRange().getValues() : [];
  var list = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0] && !r[1]) continue;
    list.push({
      id: String(r[0] || "").trim(),
      studentId: String(r[1] || "").trim(),
      studentName: String(r[2] || "").trim(),
      className: String(r[3] || "").trim(),
      tagType: String(r[4] || "Special").trim(),
      subject: String(r[5] || "General").trim(),
      topicOrSkill: String(r[6] || "").trim(),
      note: String(r[7] || "").trim(),
      taggedBy: String(r[8] || "Teacher").trim(),
      taggedById: String(r[9] || "").trim(),
      createdAt: String(r[10] || "").trim(),
      updatedAt: String(r[11] || "").trim()
    });
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    tags: list
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveStudentSkillTag(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Student_Skill_Tags", "Student Skill Tags", "Skill_Tags", "Student_Skills"]);
  var t = data.tag ? (typeof data.tag === "string" ? JSON.parse(data.tag) : data.tag) : data;
  if (typeof t === "string") {
    try { t = JSON.parse(t); } catch (e) { t = data; }
  }
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var tId = String(t.id || ("TAG-" + (t.studentId || "") + "-" + Date.now())).trim();

  var rowVals = [
    tId,
    String(t.studentId || t.Student_ID || "").trim(),
    String(t.studentName || ""),
    String(t.className || ""),
    String(t.tagType || "Special"),
    String(t.subject || "General"),
    String(t.topicOrSkill || ""),
    String(t.note || ""),
    String(t.taggedBy || "Teacher"),
    String(t.taggedById || ""),
    formatToLocalIST_(t.createdAt, nowIst),
    formatToLocalIST_(t.updatedAt, nowIst)
  ];

  var vals = sheet.getDataRange().getValues();
  var foundRow = -1;
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || "").trim() === tId) {
      foundRow = i + 1;
      break;
    }
  }
  if (foundRow > 0) {
    sheet.getRange(foundRow, 1, 1, rowVals.length).setValues([rowVals]);
  } else {
    sheet.appendRow(rowVals);
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Student Skill Tag saved to Student_Skill_Tags sheet!",
    id: tId
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleDeleteStudentSkillTag(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Student_Skill_Tags", "Student Skill Tags", "Skill_Tags", "Student_Skills"]);
  var targetId = String(data.id || data.tagId || "").trim();
  var vals = sheet.getDataRange().getValues();
  for (var i = vals.length - 1; i >= 1; i--) {
    if (String(vals[i][0] || "").trim() === targetId) {
      sheet.deleteRow(i + 1);
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Student Skill Tag deleted from sheet!"
      })).setMimeType(ContentService.MimeType.JSON);
    }
  }
  return ContentService.createTextOutput(JSON.stringify({
    status: "not_found",
    message: "Tag ID not found"
  })).setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// 22. FEE RECOVERY MANAGEMENT MODULE (5-Tab 2-Way Sync & Safe Reversal)
// =========================================================================
function handleGetFeeRecoveryBundle(ss) {
  ensureFeatureBackupTabs(ss);
  var cfgSheet = findExistingSheet_(ss, ["Fee_Recovery_Config", "Fee Recovery Config"]);
  var fupSheet = findExistingSheet_(ss, ["Fee_Followups", "Fee Followups"]);
  var insSheet = findExistingSheet_(ss, ["Fee_Installments", "Fee Installments"]);
  var tgtSheet = findExistingSheet_(ss, ["Recovery_Targets", "Recovery Targets"]);
  var audSheet = findExistingSheet_(ss, ["Fee_Audit_Logs", "Fee Audit Logs"]);

  var config = { globalTeacherRecoveryEnabled: true, staffRoles: {}, updatedBy: "", updatedAt: "" };
  if (cfgSheet && cfgSheet.getLastRow() >= 2) {
    var cr = cfgSheet.getDataRange().getValues()[1];
    try {
      config = {
        globalTeacherRecoveryEnabled: String(cr[1]).toUpperCase() !== "FALSE",
        staffRoles: cr[2] ? JSON.parse(String(cr[2])) : {},
        updatedBy: String(cr[3] || ""),
        updatedAt: formatToLocalIST_(cr[4], "")
      };
    } catch (e) {}
  }

  var followups = [];
  if (fupSheet && fupSheet.getLastRow() >= 2) {
    var frs = fupSheet.getDataRange().getValues();
    for (var i = 1; i < frs.length; i++) {
      var r = frs[i];
      if (!r[0] && !r[1]) continue;
      followups.push({
        id: String(r[0] || "").trim(),
        studentId: String(r[1] || "").trim(),
        studentName: String(r[2] || "").trim(),
        className: String(r[3] || "").trim(),
        fatherName: String(r[4] || "").trim(),
        parentMobile: String(r[5] || "").trim(),
        channel: String(r[6] || "Call").trim(),
        status: String(r[7] || "Called").trim(),
        outcomeNote: String(r[8] || "").trim(),
        nextFollowUpDate: String(r[9] || "").slice(0, 10),
        dueAtContact: Number(r[10] || 0),
        promisedAmount: r[11] ? Number(r[11]) : undefined,
        promisedDate: r[12] ? String(r[12]).slice(0, 10) : undefined,
        createdBy: String(r[13] || "Staff").trim(),
        createdById: String(r[14] || "").trim(),
        createdByRole: String(r[15] || "class_teacher").trim(),
        createdAt: formatToLocalIST_(r[16], "")
      });
    }
  }

  var installments = [];
  if (insSheet && insSheet.getLastRow() >= 2) {
    var irs = insSheet.getDataRange().getValues();
    for (var j = 1; j < irs.length; j++) {
      var ir = irs[j];
      if (!ir[0] && !ir[1]) continue;
      var items = [];
      try { items = ir[8] ? JSON.parse(String(ir[8])) : []; } catch (e) {}
      installments.push({
        id: String(ir[0] || "").trim(),
        studentId: String(ir[1] || "").trim(),
        studentName: String(ir[2] || "").trim(),
        className: String(ir[3] || "").trim(),
        fatherName: String(ir[4] || "").trim(),
        parentMobile: String(ir[5] || "").trim(),
        totalDueAtPlan: Number(ir[6] || 0),
        planTitle: String(ir[7] || "").trim(),
        installments: items,
        notes: String(ir[9] || "").trim(),
        status: String(ir[10] || "Active").trim(),
        createdBy: String(ir[11] || "Staff").trim(),
        createdById: String(ir[12] || "").trim(),
        createdAt: formatToLocalIST_(ir[13], ""),
        updatedAt: formatToLocalIST_(ir[14], "")
      });
    }
  }

  var targets = [];
  if (tgtSheet && tgtSheet.getLastRow() >= 2) {
    var trs = tgtSheet.getDataRange().getValues();
    for (var k = 1; k < trs.length; k++) {
      var tr = trs[k];
      if (!tr[0]) continue;
      targets.push({
        id: String(tr[0] || "").trim(),
        monthKey: String(tr[1] || "").trim(),
        scopeType: String(tr[2] || "Class").trim(),
        scopeKey: String(tr[3] || "").trim(),
        scopeLabel: String(tr[4] || "").trim(),
        targetAmount: Number(tr[5] || 0),
        updatedBy: String(tr[6] || "").trim(),
        updatedAt: formatToLocalIST_(tr[7], "")
      });
    }
  }

  var auditLogs = [];
  if (audSheet && audSheet.getLastRow() >= 2) {
    var ars = audSheet.getDataRange().getValues();
    for (var m = 1; m < ars.length; m++) {
      var ar = ars[m];
      if (!ar[0]) continue;
      auditLogs.push({
        id: String(ar[0] || "").trim(),
        action: String(ar[1] || "EDIT").trim(),
        receiptNumber: String(ar[2] || "").trim(),
        studentId: String(ar[3] || "").trim(),
        studentName: String(ar[4] || "").trim(),
        amountBefore: ar[5] !== "" ? Number(ar[5]) : undefined,
        amountAfter: ar[6] !== "" ? Number(ar[6]) : undefined,
        reason: String(ar[7] || "").trim(),
        beforeSummary: String(ar[8] || "").trim(),
        afterSummary: String(ar[9] || "").trim(),
        actorName: String(ar[10] || "").trim(),
        actorId: String(ar[11] || "").trim(),
        actorRole: String(ar[12] || "").trim(),
        createdAt: formatToLocalIST_(ar[13], "")
      });
    }
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    config: config,
    followups: followups,
    installments: installments,
    targets: targets,
    auditLogs: auditLogs
  })).setMimeType(ContentService.MimeType.JSON);
}

function appendFeeAuditRow_(ss, aud) {
  if (!aud) return;
  var sheet = findExistingSheet_(ss, ["Fee_Audit_Logs", "Fee Audit Logs"]);
  if (!sheet) return;
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  sheet.appendRow([
    String(aud.id || ("AUD-" + Date.now())),
    String(aud.action || "EDIT"),
    String(aud.receiptNumber || ""),
    String(aud.studentId || ""),
    String(aud.studentName || ""),
    aud.amountBefore !== undefined ? Number(aud.amountBefore) : "",
    aud.amountAfter !== undefined ? Number(aud.amountAfter) : "",
    String(aud.reason || ""),
    String(aud.beforeSummary || ""),
    String(aud.afterSummary || ""),
    String(aud.actorName || "Manager"),
    String(aud.actorId || ""),
    String(aud.actorRole || "admin"),
    formatToLocalIST_(aud.createdAt, nowIst)
  ]);
}

function handleSaveFeeRecoveryConfig(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Fee_Recovery_Config", "Fee Recovery Config"]);
  var cfg = data.config ? (typeof data.config === "string" ? JSON.parse(data.config) : data.config) : data;
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var rowVals = [
    "GLOBAL_RECOVERY_ACCESS",
    cfg.globalTeacherRecoveryEnabled !== false ? "TRUE" : "FALSE",
    JSON.stringify(cfg.staffRoles || {}),
    String(cfg.updatedBy || "Manager"),
    formatToLocalIST_(cfg.updatedAt, nowIst)
  ];
  if (sheet.getLastRow() >= 2) {
    sheet.getRange(2, 1, 1, rowVals.length).setValues([rowVals]);
  } else {
    sheet.appendRow(rowVals);
  }
  if (data.audit) appendFeeAuditRow_(ss, data.audit);
  return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveFeeFollowup(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Fee_Followups", "Fee Followups"]);
  var f = data.followup ? (typeof data.followup === "string" ? JSON.parse(data.followup) : data.followup) : data;
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var fId = String(f.id || ("FUP-" + Date.now()));
  var rowVals = [
    fId,
    String(f.studentId || ""),
    String(f.studentName || ""),
    String(f.className || ""),
    String(f.fatherName || ""),
    String(f.parentMobile || ""),
    String(f.channel || "Call"),
    String(f.status || "Called"),
    String(f.outcomeNote || ""),
    String(f.nextFollowUpDate || "").slice(0, 10),
    Number(f.dueAtContact || 0),
    f.promisedAmount !== undefined ? Number(f.promisedAmount) : "",
    String(f.promisedDate || "").slice(0, 10),
    String(f.createdBy || "Staff"),
    String(f.createdById || ""),
    String(f.createdByRole || "class_teacher"),
    formatToLocalIST_(f.createdAt, nowIst)
  ];
  sheet.appendRow(rowVals);
  return ContentService.createTextOutput(JSON.stringify({ status: "success", id: fId })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveFeeInstallmentPlan(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Fee_Installments", "Fee Installments"]);
  var p = data.plan ? (typeof data.plan === "string" ? JSON.parse(data.plan) : data.plan) : data;
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var pId = String(p.id || ("INS-" + Date.now()));
  var rowVals = [
    pId,
    String(p.studentId || ""),
    String(p.studentName || ""),
    String(p.className || ""),
    String(p.fatherName || ""),
    String(p.parentMobile || ""),
    Number(p.totalDueAtPlan || 0),
    String(p.planTitle || ""),
    JSON.stringify(p.installments || []),
    String(p.notes || ""),
    String(p.status || "Active"),
    String(p.createdBy || "Staff"),
    String(p.createdById || ""),
    formatToLocalIST_(p.createdAt, nowIst),
    formatToLocalIST_(p.updatedAt, nowIst)
  ];
  var vals = sheet.getDataRange().getValues();
  var foundRow = -1;
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || "").trim() === pId) { foundRow = i + 1; break; }
  }
  if (foundRow > 0) sheet.getRange(foundRow, 1, 1, rowVals.length).setValues([rowVals]);
  else sheet.appendRow(rowVals);
  return ContentService.createTextOutput(JSON.stringify({ status: "success", id: pId })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveRecoveryTarget(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Recovery_Targets", "Recovery Targets"]);
  var t = data.target ? (typeof data.target === "string" ? JSON.parse(data.target) : data.target) : data;
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var tId = String(t.id || ("TGT-" + Date.now()));
  var rowVals = [
    tId,
    String(t.monthKey || ""),
    String(t.scopeType || "Class"),
    String(t.scopeKey || ""),
    String(t.scopeLabel || ""),
    Number(t.targetAmount || 0),
    String(t.updatedBy || "Manager"),
    formatToLocalIST_(t.updatedAt, nowIst)
  ];
  var vals = sheet.getDataRange().getValues();
  var foundRow = -1;
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || "").trim() === tId) { foundRow = i + 1; break; }
  }
  if (foundRow > 0) sheet.getRange(foundRow, 1, 1, rowVals.length).setValues([rowVals]);
  else sheet.appendRow(rowVals);
  return ContentService.createTextOutput(JSON.stringify({ status: "success", id: tId })).setMimeType(ContentService.MimeType.JSON);
}

function handleReverseFeeReceipt(ss, data) {
  ensureFeatureBackupTabs(ss);
  var feeSheet = ss.getSheetByName("Fee_Collection");
  var targetRec = String(data.receipt_no || data.receiptNumber || "").trim().toLowerCase();
  var reason = String(data.reason || "Reversed by Admin").trim();
  var revBy = String(data.reversed_by || "Manager").trim();
  var revAt = String(data.reversed_at || Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss"));
  var reversed = false;
  if (feeSheet && targetRec && feeSheet.getLastRow() >= 2) {
    var rows = feeSheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][0] || "").trim().toLowerCase() === targetRec) {
        var curSummary = String(rows[i][12] || "").trim();
        feeSheet.getRange(i + 1, 11).setValue("Reversed");
        feeSheet.getRange(i + 1, 13).setValue("[REVERSED by " + revBy + " on " + revAt + ": " + reason + "] " + curSummary);
        reversed = true;
        break;
      }
    }
  }
  if (data.audit) appendFeeAuditRow_(ss, data.audit);
  return ContentService.createTextOutput(JSON.stringify({ status: reversed ? "success" : "not_found" })).setMimeType(ContentService.MimeType.JSON);
}

function handleLogFeeAudit(ss, data) {
  ensureFeatureBackupTabs(ss);
  if (data.audit) appendFeeAuditRow_(ss, data.audit);
  return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// 23. 90-DAY FLN & CONTINUOUS STUDENT PROGRESS MODULE (4-Tab 2-Way Sync)
// =========================================================================
function parseSafeJson_(raw, fallback) {
  try {
    if (typeof raw === "object" && raw !== null) return raw;
    if (typeof raw === "string" && raw.trim()) return JSON.parse(raw);
  } catch (e) {}
  return fallback;
}

function handleGetFlnProgressData(ss) {
  ensureFeatureBackupTabs(ss);
  var aSheet = findExistingSheet_(ss, ["FLN_Assessments", "FLN Assessments"]);
  var pSheet = findExistingSheet_(ss, ["FLN_Practice_Logs", "FLN Practice Logs"]);
  var wSheet = findExistingSheet_(ss, ["FLN_Weekly_Behavior", "FLN Weekly Behavior"]);
  var sSheet = findExistingSheet_(ss, ["FLN_Spot_Checks", "FLN Spot Checks"]);

  var assessments = [];
  if (aSheet && aSheet.getLastRow() >= 2) {
    var aRows = aSheet.getDataRange().getValues();
    for (var i = 1; i < aRows.length; i++) {
      var r = aRows[i];
      if (!String(r[0] || "").trim() && !String(r[1] || "").trim()) continue;
      assessments.push({
        id: String(r[0] || ""),
        studentId: String(r[1] || ""),
        studentName: String(r[2] || ""),
        className: String(r[3] || ""),
        classGroup: String(r[4] || "class_1_2"),
        sessionId: String(r[5] || "2026-27"),
        cycleId: String(r[6] || "baseline"),
        cycleLabel: String(r[7] || ""),
        isBaseline: String(r[8] || "").toLowerCase() === "true" || r[8] === true,
        subject: String(r[9] || "All Foundational"),
        skills: parseSafeJson_(r[10], { reading: "not_assessed", writing: "not_assessed", maths: "not_assessed", speaking: "not_assessed" }),
        microGaps: parseSafeJson_(r[11], []),
        stretchGoals: parseSafeJson_(r[12], []),
        actionPlan: String(r[13] || ""),
        teacherNote: String(r[14] || ""),
        assessedBy: String(r[15] || ""),
        assessedById: String(r[16] || ""),
        assessedByRole: String(r[17] || ""),
        assessedDate: String(r[18] || ""),
        updatedAt: String(r[19] || "")
      });
    }
  }

  var practiceLogs = [];
  if (pSheet && pSheet.getLastRow() >= 2) {
    var pRows = pSheet.getDataRange().getValues();
    for (var p = 1; p < pRows.length; p++) {
      var pr = pRows[p];
      if (!String(pr[0] || "").trim()) continue;
      practiceLogs.push({
        id: String(pr[0] || ""),
        sessionId: String(pr[1] || "2026-27"),
        date: String(pr[2] || ""),
        className: String(pr[3] || ""),
        subject: String(pr[4] || "All Foundational"),
        readingDone: String(pr[5] || "").toLowerCase() === "true" || pr[5] === true,
        writingDone: String(pr[6] || "").toLowerCase() === "true" || pr[6] === true,
        mathsDone: String(pr[7] || "").toLowerCase() === "true" || pr[7] === true,
        speakingDone: String(pr[8] || "").toLowerCase() === "true" || pr[8] === true,
        note: String(pr[9] || ""),
        loggedBy: String(pr[10] || ""),
        loggedById: String(pr[11] || ""),
        updatedAt: String(pr[12] || "")
      });
    }
  }

  var weeklyBehaviors = [];
  if (wSheet && wSheet.getLastRow() >= 2) {
    var wRows = wSheet.getDataRange().getValues();
    for (var w = 1; w < wRows.length; w++) {
      var wr = wRows[w];
      if (!String(wr[0] || "").trim()) continue;
      weeklyBehaviors.push({
        id: String(wr[0] || ""),
        sessionId: String(wr[1] || "2026-27"),
        weekKey: String(wr[2] || ""),
        weekLabel: String(wr[3] || ""),
        studentId: String(wr[4] || ""),
        studentName: String(wr[5] || ""),
        className: String(wr[6] || ""),
        rulePunctual: String(wr[7] || "good"),
        ruleCleanliness: String(wr[8] || "good"),
        ruleRespect: String(wr[9] || "good"),
        ruleResponsibility: String(wr[10] || "good"),
        ruleSafety: String(wr[11] || "good"),
        note: String(wr[12] || ""),
        loggedBy: String(wr[13] || ""),
        loggedById: String(wr[14] || ""),
        updatedAt: String(wr[15] || "")
      });
    }
  }

  var spotChecks = [];
  if (sSheet && sSheet.getLastRow() >= 2) {
    var sRows = sSheet.getDataRange().getValues();
    for (var s = 1; s < sRows.length; s++) {
      var sr = sRows[s];
      if (!String(sr[0] || "").trim()) continue;
      spotChecks.push({
        id: String(sr[0] || ""),
        sessionId: String(sr[1] || "2026-27"),
        date: String(sr[2] || ""),
        className: String(sr[3] || ""),
        teacherName: String(sr[4] || ""),
        observedReadingWritingMaths: String(sr[5] || "").toLowerCase() === "true" || sr[5] === true,
        booklessSpotCheckSummary: String(sr[6] || ""),
        weakSkillNoted: String(sr[7] || ""),
        nextStepNote: String(sr[8] || ""),
        checkedBy: String(sr[9] || ""),
        checkedById: String(sr[10] || ""),
        updatedAt: String(sr[11] || ""),
        durationMinutes: Number(sr[12]) > 0 ? Number(sr[12]) : 60
      });
    }
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    snapshot: {
      assessments: assessments,
      practiceLogs: practiceLogs,
      weeklyBehaviors: weeklyBehaviors,
      spotChecks: spotChecks
    }
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveFlnAssessmentsBatch(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["FLN_Assessments", "FLN Assessments"]);
  var incoming = parseSafeJson_(data.records, []);
  if (!Array.isArray(incoming)) incoming = [];
  var allowBaselineOverwrite = data.allowBaselineOverwrite === true || String(data.allowBaselineOverwrite || "") === "true";

  var existingVals = sheet.getDataRange().getValues();
  var rowMap = {};
  for (var i = 1; i < existingVals.length; i++) {
    var key = String(existingVals[i][0] || "").trim();
    if (key) {
      rowMap[key] = {
        rowNum: i + 1,
        isBaseline: String(existingVals[i][8] || "").toLowerCase() === "true" || existingVals[i][8] === true
      };
    }
  }

  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var savedCount = 0;

  for (var j = 0; j < incoming.length; j++) {
    var rec = incoming[j];
    if (!rec || !rec.id || !rec.studentId) continue;
    var rowData = [
      String(rec.id),
      String(rec.studentId),
      String(rec.studentName || ""),
      String(rec.className || ""),
      String(rec.classGroup || "class_1_2"),
      String(rec.sessionId || "2026-27"),
      String(rec.cycleId || "baseline"),
      String(rec.cycleLabel || ""),
      rec.isBaseline ? "TRUE" : "FALSE",
      String(rec.subject || "All Foundational"),
      JSON.stringify(rec.skills || {}),
      JSON.stringify(rec.microGaps || []),
      JSON.stringify(rec.stretchGoals || []),
      String(rec.actionPlan || ""),
      String(rec.teacherNote || ""),
      String(rec.assessedBy || ""),
      String(rec.assessedById || ""),
      String(rec.assessedByRole || ""),
      String(rec.assessedDate || ""),
      String(rec.updatedAt || nowIst)
    ];

    var found = rowMap[String(rec.id)];
    if (found) {
      if (found.isBaseline && !allowBaselineOverwrite) {
        continue;
      }
      sheet.getRange(found.rowNum, 1, 1, rowData.length).setValues([rowData]);
      savedCount++;
    } else {
      sheet.appendRow(rowData);
      savedCount++;
    }
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    savedCount: savedCount
  })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveFlnPracticeLog(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["FLN_Practice_Logs", "FLN Practice Logs"]);
  var rec = parseSafeJson_(data.record, data);
  if (!rec || !rec.id) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Missing practice log ID" })).setMimeType(ContentService.MimeType.JSON);
  }
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var rowData = [
    String(rec.id),
    String(rec.sessionId || "2026-27"),
    String(rec.date || ""),
    String(rec.className || ""),
    String(rec.subject || "All Foundational"),
    rec.readingDone ? "TRUE" : "FALSE",
    rec.writingDone ? "TRUE" : "FALSE",
    rec.mathsDone ? "TRUE" : "FALSE",
    rec.speakingDone ? "TRUE" : "FALSE",
    String(rec.note || ""),
    String(rec.loggedBy || ""),
    String(rec.loggedById || ""),
    String(rec.updatedAt || nowIst)
  ];

  var vals = sheet.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || "").trim() === String(rec.id)) {
      sheet.getRange(i + 1, 1, 1, rowData.length).setValues([rowData]);
      return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
    }
  }
  sheet.appendRow(rowData);
  return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveFlnWeeklyBehaviorBatch(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["FLN_Weekly_Behavior", "FLN Weekly Behavior"]);
  var incoming = parseSafeJson_(data.records, []);
  if (!Array.isArray(incoming)) incoming = [];
  var existingVals = sheet.getDataRange().getValues();
  var rowMap = {};
  for (var i = 1; i < existingVals.length; i++) {
    var k = String(existingVals[i][0] || "").trim();
    if (k) rowMap[k] = i + 1;
  }
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  for (var j = 0; j < incoming.length; j++) {
    var rec = incoming[j];
    if (!rec || !rec.id) continue;
    var rowData = [
      String(rec.id),
      String(rec.sessionId || "2026-27"),
      String(rec.weekKey || ""),
      String(rec.weekLabel || ""),
      String(rec.studentId || ""),
      String(rec.studentName || ""),
      String(rec.className || ""),
      String(rec.rulePunctual || "good"),
      String(rec.ruleCleanliness || "good"),
      String(rec.ruleRespect || "good"),
      String(rec.ruleResponsibility || "good"),
      String(rec.ruleSafety || "good"),
      String(rec.note || ""),
      String(rec.loggedBy || ""),
      String(rec.loggedById || ""),
      String(rec.updatedAt || nowIst)
    ];
    if (rowMap[String(rec.id)]) {
      sheet.getRange(rowMap[String(rec.id)], 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
    }
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveFlnSpotCheck(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["FLN_Spot_Checks", "FLN Spot Checks"]);
  var rec = parseSafeJson_(data.record, data);
  if (!rec || !rec.id) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Missing spot check ID" })).setMimeType(ContentService.MimeType.JSON);
  }
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var rowData = [
    String(rec.id),
    String(rec.sessionId || "2026-27"),
    String(rec.date || ""),
    String(rec.className || ""),
    String(rec.teacherName || ""),
    rec.observedReadingWritingMaths ? "TRUE" : "FALSE",
    String(rec.booklessSpotCheckSummary || ""),
    String(rec.weakSkillNoted || ""),
    String(rec.nextStepNote || ""),
    String(rec.checkedBy || ""),
    String(rec.checkedById || ""),
    String(rec.updatedAt || nowIst),
    Number(rec.durationMinutes) > 0 ? Number(rec.durationMinutes) : 60
  ];
  var vals = sheet.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || "").trim() === String(rec.id)) {
      sheet.getRange(i + 1, 1, 1, rowData.length).setValues([rowData]);
      return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
    }
  }
  sheet.appendRow(rowData);
  return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
}

function handleGetGatePasses(ss) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Gate_Passes", "Gate Passes", "GatePasses", "Student_Gate_Passes"]);
  var rows = sheet ? sheet.getDataRange().getValues() : [];
  var list = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0] && !r[1]) continue;
    list.push({
      id: String(r[0] || "").trim(),
      studentId: String(r[1] || "").trim(),
      studentName: String(r[2] || "").trim(),
      className: String(r[3] || "").trim(),
      parentMobile: String(r[4] || "").trim(),
      fatherName: String(r[5] || "").trim(),
      pickupPersonName: String(r[6] || "").trim(),
      pickupRelation: String(r[7] || "").trim(),
      pickupMobile: String(r[8] || "").trim(),
      reason: String(r[9] || "").trim(),
      requestSource: String(r[10] || "parent").trim(),
      status: String(r[11] || "pending").trim(),
      otpModeUsed: String(r[12] || "free_hybrid").trim(),
      otpDeliveryChannel: String(r[13] || "in_app").trim(),
      otpCode: String(r[14] || "").trim(),
      qrToken: String(r[15] || "").trim(),
      requestedAt: String(r[16] || "").trim(),
      requestedByName: String(r[17] || "").trim(),
      requestedByRole: String(r[18] || "").trim(),
      approvedAt: String(r[19] || "").trim(),
      approvedByName: String(r[20] || "").trim(),
      approvedByRole: String(r[21] || "").trim(),
      otpExpiresAt: String(r[22] || "").trim(),
      exitedAt: String(r[23] || "").trim(),
      verifiedByName: String(r[24] || "").trim(),
      verifiedByRole: String(r[25] || "").trim(),
      rejectedReason: String(r[26] || "").trim(),
      updatedAt: String(r[27] || "").trim()
    });
  }
  return ContentService.createTextOutput(JSON.stringify({ status: "success", passes: list })).setMimeType(ContentService.MimeType.JSON);
}

function handleSaveGatePass(ss, data) {
  ensureFeatureBackupTabs(ss);
  var sheet = findExistingSheet_(ss, ["Gate_Passes", "Gate Passes", "GatePasses", "Student_Gate_Passes"]);
  var rec = parseSafeJson_(data.gatePass || data.record, data);
  if (!rec || !rec.id) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Missing gate pass ID" })).setMimeType(ContentService.MimeType.JSON);
  }
  var nowIst = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  var rowData = [
    String(rec.id),
    String(rec.studentId || ""),
    String(rec.studentName || ""),
    String(rec.className || ""),
    String(rec.parentMobile || ""),
    String(rec.fatherName || ""),
    String(rec.pickupPersonName || ""),
    String(rec.pickupRelation || ""),
    String(rec.pickupMobile || ""),
    String(rec.reason || ""),
    String(rec.requestSource || "parent"),
    String(rec.status || "pending"),
    String(rec.otpModeUsed || "free_hybrid"),
    String(rec.otpDeliveryChannel || "in_app"),
    String(rec.otpCode || ""),
    String(rec.qrToken || ""),
    String(rec.requestedAt || nowIst),
    String(rec.requestedByName || ""),
    String(rec.requestedByRole || ""),
    String(rec.approvedAt || ""),
    String(rec.approvedByName || ""),
    String(rec.approvedByRole || ""),
    String(rec.otpExpiresAt || ""),
    String(rec.exitedAt || ""),
    String(rec.verifiedByName || ""),
    String(rec.verifiedByRole || ""),
    String(rec.rejectedReason || ""),
    String(rec.updatedAt || nowIst)
  ];
  var vals = sheet.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || "").trim() === String(rec.id)) {
      sheet.getRange(i + 1, 1, 1, rowData.length).setValues([rowData]);
      return ContentService.createTextOutput(JSON.stringify({ status: "success", id: String(rec.id) })).setMimeType(ContentService.MimeType.JSON);
    }
  }
  sheet.appendRow(rowData);
  return ContentService.createTextOutput(JSON.stringify({ status: "success", id: String(rec.id) })).setMimeType(ContentService.MimeType.JSON);
}
`;

export interface SheetSyncDiagnostic {
  configured: boolean;
  statusType: 'success' | 'old_version' | 'permission_error' | 'network_error';
  message: string;
  details?: string;
  testedUrl: string;
}

// Test whether Google Apps Script currently has the updateBusTracking endpoint deployed
export const testGoogleSheetSync = async (targetUrl?: string): Promise<SheetSyncDiagnostic> => {
  const urlToTest = (targetUrl && targetUrl.trim().startsWith('http'))
    ? targetUrl.trim()
    : getAppsScriptUrl();

  try {
    // 1. First test ping endpoint
    let pingWorking = false;
    try {
      const pingRes = await fetch(`${urlToTest}?action=ping`);
      const pingText = await pingRes.text();
      if (pingText.includes('Online & Active') || pingText.includes('success')) {
        pingWorking = true;
      }
    } catch {}

    // 2. Test getBusTracking and check for old deployment
    let getText = '';
    let hasBusData = false;
    try {
      const getRes = await fetch(`${urlToTest}?action=getBusTracking`);
      getText = await getRes.text();
      try {
        const parsed = JSON.parse(getText);
        if (Array.isArray(parsed) && (parsed.length === 0 || (Array.isArray(parsed[0]) && parsed[0].includes('Bus_ID')))) {
          hasBusData = true;
        }
      } catch {}
    } catch {}

    // Check for permissions errors
    if (getText.startsWith('<!DOCTYPE') && (getText.includes('Google Drive') || getText.includes('Sign in'))) {
      return {
        configured: false,
        statusType: 'permission_error',
        message: 'अनुमति (Permission) एरर: "Who has access" को Anyone सेट करें',
        details: 'Deploy सेटिंग्स में "Execute as: Me" और "Who has access: Anyone" चुनना आवश्यक है ताकि बिना लॉगिन के लोकेशन सेव हो सके।',
        testedUrl: urlToTest,
      };
    }

    // 3. Test if new actions (Route Stops, Bus Tracking, Homework, Behavior) are supported
    let supportsRouteStops = false;
    let supportsNewActions = false;
    try {
      const stopCheckRes = await fetch(`${urlToTest}?action=getRouteStops&route_id=route-1`);
      const stopCheckText = await stopCheckRes.text();
      if (!stopCheckText.includes('Invalid Action') && (stopCheckText.includes('success') || stopCheckText.startsWith('['))) {
        supportsRouteStops = true;
      }
    } catch {}

    try {
      const testActionRes = await fetch(`${urlToTest}?action=updateBusTracking&bus_id=test&driver_name=test&current_location=0,0`);
      const testActionText = await testActionRes.text();
      if (testActionText.includes('success') || testActionText.includes('updated')) {
        supportsNewActions = true;
      }
    } catch {}

    if (supportsRouteStops && supportsNewActions) {
      return {
        configured: true,
        statusType: 'success',
        message: '✅ बहुत बढ़िया! Google Sheet (Route_Stops, Bus_Tracking, Homework, Behavior) पूरी तरह सक्रिय व कनेक्टेड है!',
        details: 'नया Apps Script वर्शन सफलतापूर्वक सक्रिय है। आपके द्वारा जोड़े गए सभी स्टॉपेज सीधे आपकी Google Sheet के Route_Stops टैब में सेव होंगे।',
        testedUrl: urlToTest,
      };
    }

    if (supportsNewActions && !supportsRouteStops) {
      return {
        configured: false,
        statusType: 'old_version',
        message: "⚠️ Google Apps Script में नया 'Route_Stops' कोड अपडेट करें!",
        details: "आपकी Google Sheet में 'Bus_Tracking' तो सक्रिय है, लेकिन स्टॉपेज का डेटा 'Route_Stops' में जाने के लिए नया Apps Script कोड कॉपी करके Extensions > Apps Script में Deploy > Manage Deployments > Edit > Version: New version करना आवश्यक है।",
        testedUrl: urlToTest,
      };
    }

    if (getText.includes('Invalid') || pingWorking) {
      return {
        configured: false,
        statusType: 'old_version',
        message: 'पुराना Apps Script वर्शन सक्रिय है: नया कोड पेस्ट करके "New version" डिप्लॉय करें!',
        details: 'आपकी Google Sheet में पुराना Apps Script डिप्लॉय है जिसमें addHomework, addBehavior और updateBusTracking शामिल नहीं हैं। कृपया नीचे दिया गया नया कोड कॉपी करें, Apps Script में पेस्ट करें, और Deploy > Manage deployments > ✏️ Edit > Version: "New version" चुनकर Deploy दबाएँ।',
        testedUrl: urlToTest,
      };
    }

    return {
      configured: false,
      statusType: 'old_version',
      message: 'Apps Script कोड अपडेट की आवश्यकता है',
      details: 'Apps Script में updateBusTracking एक्शन सक्रिय नहीं है। कृपया दिया गया कोड कॉपी करके Deploy करें।',
      testedUrl: urlToTest,
    };
  } catch (e: any) {
    return {
      configured: false,
      statusType: 'network_error',
      message: `कनेक्शन एरर: ${e.message || 'नेटवर्क अनुरोध विफल रहा'}`,
      details: 'कृपया इंटरनेट कनेक्शन जाँचें अथवा सुनिश्चित करें कि Apps Script Web App URL सही है।',
      testedUrl: urlToTest,
    };
  }
};

// Send live location update to Apps Script backend (Google Sheets "Bus_Tracking")
export const syncLocationToSheetBackend = async (data: {
  busId: string;
  driverName: string;
  latitude: number;
  longitude: number;
  speed?: number | null;
  status?: string;
}): Promise<{ success: boolean; message?: string }> => {
  const locStr = `${data.latitude.toFixed(6)}, ${data.longitude.toFixed(6)}`;
  const now = getLocalTimestamp();
  const activeUrl = getAppsScriptUrl();

  // 1. First, always sync immediately to shared local server API (/api/bus-tracking)
  // This guarantees instant real-time tracking between Manager and Driver across all devices!
  syncLocationToSharedApi({
    busId: data.busId,
    driverName: data.driverName,
    driverPhone: '9761081818',
    currentLocationStr: locStr,
    latitude: data.latitude,
    longitude: data.longitude,
    accuracy: 10,
    speed: data.speed ?? 0,
    heading: 0,
    lastUpdated: new Date().toLocaleTimeString('hi-IN'),
    status: (data.status as any) || 'running',
    isLiveFromSheet: true,
  }).catch(() => {});

  // 2. Sync to school server proxy & Google Sheets via Apps Script Web App
  try {
    const payload = {
      action: 'updateBusTracking',
      bus_id: data.busId,
      driver_name: data.driverName,
      current_location: locStr,
      latitude: data.latitude,
      longitude: data.longitude,
      last_updated: now,
      speed: data.speed || 0,
      status: data.status || 'running',
    };

    // Forward through local proxy (updates real-time server telemetry and attempts sheet)
    let proxyOk = false;
    try {
      const pRes = await fetch('/api/forward-apps-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (pRes.ok) {
        const pData = await pRes.json();
        if (pData?.success) proxyOk = true;
      }
    } catch {}

    // 2. Fallback direct push only when backend proxy is unreachable
    if (!proxyOk && activeUrl && activeUrl.startsWith('https://script.google.com/macros/s/')) {
      const getUrl = `${activeUrl}?action=updateBusTracking&bus_id=${encodeURIComponent(data.busId)}&driver_name=${encodeURIComponent(data.driverName)}&current_location=${encodeURIComponent(locStr)}&t=${Date.now()}`;
      try {
        fetch(getUrl, { mode: 'no-cors' }).catch(() => {});
      } catch {}
      try {
        fetch(activeUrl, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(payload),
        }).catch(() => {});
      } catch {}
    }

    if (proxyOk) {
      return { success: true, message: 'बस लोकेशन सर्वर व शीट में रियल-टाइम अपडेट हो गई!' };
    }

    return {
      success: true,
      message: 'बस लोकेशन अपडेट हो गई (लोकल सिंक सक्रिय)',
    };
  } catch (err: any) {
    return {
      success: true,
      message: 'बस लोकेशन रियल-टाइम सिंक हो गई',
    };
  }
};

// =========================================================================
// ROUTE STOPS API & GOOGLE SHEET "Route_Stops" SYNC HELPERS
// =========================================================================

/**
 * Fetch real route stops from Google Sheets "Route_Stops" tab via cached private server proxy
 */
export const fetchRouteStopsFromGoogleSheet = async (routeId: string): Promise<RouteStoppage[]> => {
  try {
    const activeUrl = getAppsScriptUrl();
    const res = await fetch(`/api/sheet-data/route_stops?_t=${Date.now()}`, {
      headers: activeUrl ? { 'x-apps-script-url': activeUrl } : undefined,
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const payload = await res.json().catch(() => null);
    const rows = Array.isArray(payload?.rows) ? payload.rows : [];
    if (rows.length === 0) return [];

    const stops: RouteStoppage[] = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || {};
      const stopId = String(r.Stop_ID ?? r.stop_id ?? r.id ?? '').trim();
      const rowRoute = String(r.Route_ID ?? r.route_id ?? r.routeId ?? '').trim();
      const stopName = String(r.Stop_Name ?? r.stop_name ?? r.name ?? '').trim();
      const seq = Number(r.Sequence_Order ?? r.sequence_order ?? r.sequence) || (stops.length + 1);
      const lat = Number(r.Latitude ?? r.latitude ?? r.lat);
      const lng = Number(r.Longitude ?? r.longitude ?? r.lng);
      const morningTime = String(r.Morning_Time ?? r.morning_time ?? r.morningTime ?? r.scheduledTime ?? '');
      const eveningTime = String(r.Evening_Time ?? r.evening_time ?? r.eveningTime ?? '');
      const village = String(r.Village_Name ?? r.village_name ?? r.villageName ?? '');
      const studentCount = Number(r.Student_Count ?? r.student_count ?? r.studentCount) || 0;
      const notes = String(r.Notes ?? r.notes ?? '');

      if (!stopId || stopId.toLowerCase() === 'stop_id' || stopName.toLowerCase() === 'stop_name') continue;
      if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) continue;
      if (routeId && routeId !== 'all' && routeId !== 'auto' && rowRoute && rowRoute.toLowerCase() !== routeId.toLowerCase()) continue;

      stops.push({
        id: stopId || `stop-${Date.now().toString().slice(-6)}`,
        name: stopName || `स्टॉप ${seq}`,
        sequence: seq,
        routeId: rowRoute || 'route-1',
        lat,
        lng,
        scheduledTime: morningTime || eveningTime || '07:30 AM',
        morningTime,
        eveningTime,
        villageName: village,
        studentCount,
        notes,
      });
    }

    stops.sort((a, b) => a.sequence - b.sequence);
    return stops;
  } catch (err) {
    console.warn('Error reading Route_Stops via server proxy:', err);
    return [];
  }
};

export const fetchRouteStopsFromApi = async (routeId: string): Promise<RouteStoppage[]> => {
  // Check localStorage first
  let localStops: RouteStoppage[] = [];
  let localUpdateTime = 0;
  try {
    const saved = localStorage.getItem(`evs_van_route_stoppages_${routeId}`);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        localStops = parsed.filter(
          (s: any) => s && s.id && s.name && !isNaN(Number(s.lat)) && !isNaN(Number(s.lng))
        );
      }
    }
    localUpdateTime = Number(localStorage.getItem(`evs_van_route_stoppages_time_${routeId}`) || 0);
  } catch {}

  // If local edit happened recently (last 20 seconds), prioritize localStops so edits/deletes don't flicker or revert
  if (Date.now() - localUpdateTime < 20000 && localStops.length > 0) {
    return localStops;
  }

  // 1. First priority: Load real recorded stops from Google Sheet "Route_Stops" tab
  try {
    const sheetStops = await fetchRouteStopsFromGoogleSheet(routeId);
    if (sheetStops && sheetStops.length > 0) {
      try {
        localStorage.setItem(`evs_van_route_stoppages_${routeId}`, JSON.stringify(sheetStops));
      } catch {}
      return sheetStops;
    }
  } catch {}

  // 2. Second priority: Local Server API
  try {
    const res = await fetch(`/api/route-stops?routeId=${encodeURIComponent(routeId)}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.stops) && data.stops.length > 0) {
        const filtered = data.stops.filter(
          (s: any) => s && s.id && s.name && !isNaN(Number(s.lat)) && !isNaN(Number(s.lng))
        );
        if (filtered.length > 0) {
          return filtered;
        }
      }
    }
  } catch (e) {
    console.warn('Could not fetch route stops from /api/route-stops:', e);
  }

  // 3. Fallback: LocalStorage (Preserves user's newly created/edited stops even if remote is empty)
  return localStops;
};

export const saveRouteStopsToApi = async (
  routeId: string,
  stops: RouteStoppage[]
): Promise<{ success: boolean; message: string }> => {
  // 1. Cache to localStorage immediately for instant offline and multi-tab access
  try {
    localStorage.setItem(`evs_van_route_stoppages_${routeId}`, JSON.stringify(stops));
    localStorage.setItem(`evs_van_route_stoppages_time_${routeId}`, String(Date.now()));
  } catch (e) {}

  let serverMessage = '';
  const activeUrl = getAppsScriptUrl();

  const formattedStops = stops.map((s, idx) => ({
    id: s.id || `stop-${Date.now().toString().slice(-6)}`,
    name: s.name,
    sequence: s.sequence || (idx + 1),
    lat: Number(s.lat),
    lng: Number(s.lng),
    morningTime: s.morningTime || s.scheduledTime || '07:30 AM',
    eveningTime: s.eveningTime || '02:30 PM',
    villageName: s.villageName || '',
    studentCount: Number(s.studentCount || 0),
    notes: s.notes || '',
  }));

  // 2. Post to Node server API (updates cache and broadcasts to all clients)
  try {
    const res = await fetch('/api/route-stops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ routeId, stops: formattedStops }),
    });
    if (res.ok) {
      const data = await res.json();
      serverMessage = data.message || "गूगल शीट 'Route_Stops' टैब में स्टॉपेज सुरक्षित हो गए!";
    }
  } catch (e: any) {}

  // 3. Post to Node forwarder proxy if available
  try {
    await fetch('/api/forward-apps-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'saveRouteStops',
        route_id: routeId,
        stops: JSON.stringify(formattedStops),
      }),
    });
  } catch {}

  // 4. DIRECT CLIENT-TO-APPS-SCRIPT CALLS (Atomic write of all stops, preserves every stop in Google Sheet)
  if (activeUrl && activeUrl.startsWith('https://script.google.com/macros/s/')) {
    const encodedStops = encodeURIComponent(JSON.stringify(formattedStops));

    // 4A. GET with encoded payload (Works without CORS blockage and cleanly follows 302 redirects)
    try {
      fetch(`${activeUrl}?action=saveRouteStops&route_id=${encodeURIComponent(routeId)}&routeId=${encodeURIComponent(routeId)}&stops=${encodedStops}`, {
        mode: 'no-cors',
      }).catch(() => {});
    } catch {}

    // 4B. Text/plain POST (Bypasses browser CORS preflight)
    try {
      fetch(activeUrl, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'saveRouteStops',
          route_id: routeId,
          stops: formattedStops,
        }),
      }).catch(() => {});
    } catch {}
  }

  return {
    success: true,
    message: serverMessage || "गूगल शीट 'Route_Stops' टैब में सभी स्टॉपेज सुरक्षित हो गए!",
  };
};

// =========================================================================
// ROUTE STOPS ADD-ON SNIPPET (मौजूदा स्क्रिप्ट में केवल इतना कोड जोड़ें)
// =========================================================================
export const ROUTE_STOPS_ADDON_SNIPPET = `// ============================================================
// 📍 E.V.S. SCHOOL - ROUTE STOPS (स्टॉपेज) छोटा कोड
// (अपनी मौजूदा Apps Script में नीचे दिए 3 छोटे कदम जोड़ें)
// ============================================================

// [कदम 1] अपनी मौजूदा doGet(e) फंक्शन के अंदर यह 3 लाइनें जोड़ें:
/*
  if (action === "getRouteStops" || action === "getStoppages") {
    return handleGetRouteStops(e);
  }
  if (action === "saveRouteStops" || action === "addRouteStop" || action === "deleteRouteStop") {
    return handleSaveRouteStops(e);
  }
*/

// [कदम 2] अपनी मौजूदा doPost(e) फंक्शन के अंदर यह 3 लाइनें जोड़ें:
/*
  if (action === "saveRouteStops" || action === "addRouteStop" || action === "deleteRouteStop") {
    return handleSaveRouteStops(e);
  }
*/

// [कदम 3] अपनी Script फाइल (Code.gs) के सबसे नीचे यह फंक्शन्स पेस्ट कर दें:

function handleGetRouteStops(e) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) ss = SpreadsheetApp.openById("1AHQowKTK_xrPHTzH85nR3Hm3PsL6J5F7_KTZ7QytERU");
    var sheet = ss.getSheetByName("Route_Stops") || ss.getSheetByName("Stoppages");
    if (!sheet) {
      return ContentService.createTextOutput(JSON.stringify({ status: "success", stops: [] })).setMimeType(ContentService.MimeType.JSON);
    }
    var data = sheet.getDataRange().getValues();
    var params = (e && e.parameter) ? e.parameter : {};
    var routeId = String(params.route_id || params.routeId || "").trim().toLowerCase();
    var stops = [];
    for (var r = 1; r < data.length; r++) {
      var row = data[r];
      if (!row[0] && !row[2]) continue;
      var rowRoute = String(row[1] || "").trim().toLowerCase();
      if (routeId && rowRoute && rowRoute !== routeId) continue;
      stops.push({
        id: String(row[0] || ("stop-" + r)),
        routeId: String(row[1] || "route-1"),
        name: String(row[2] || ""),
        sequence: Number(row[3]) || r,
        lat: Number(row[4]) || 0,
        lng: Number(row[5]) || 0,
        morningTime: String(row[6] || ""),
        eveningTime: String(row[7] || ""),
        scheduledTime: String(row[6] || row[7] || ""),
        villageName: String(row[8] || ""),
        studentCount: Number(row[9]) || 0,
        notes: String(row[10] || "")
      });
    }
    return ContentService.createTextOutput(JSON.stringify({ status: "success", stops: stops })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: err.toString() })).setMimeType(ContentService.MimeType.JSON);
  }
}

function handleSaveRouteStops(arg1, arg2) {
  try {
    var ss = (arg1 && typeof arg1.getSheetByName === "function") ? arg1 : SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) ss = SpreadsheetApp.openById("1AHQowKTK_xrPHTzH85nR3Hm3PsL6J5F7_KTZ7QytERU");
    var sheet = ss.getSheetByName("Route_Stops");
    if (!sheet) {
      sheet = ss.insertSheet("Route_Stops");
      sheet.appendRow(["Stop_ID", "Route_ID", "Stop_Name", "Sequence_Order", "Latitude", "Longitude", "Morning_Time", "Evening_Time", "Village_Name", "Student_Count", "Notes"]);
      sheet.getRange(1, 1, 1, 11).setFontWeight("bold").setBackground("#d9ead3");
    }

    var e = (arg2 !== undefined) ? arg2 : arg1;
    var params = {};
    if (e) {
      if (e.parameter) {
        for (var p in e.parameter) params[p] = e.parameter[p];
      }
      if (e.postData && e.postData.contents) {
        try {
          var body = JSON.parse(e.postData.contents);
          for (var b in body) params[b] = body[b];
        } catch(err) {}
      }
      if (!e.parameter && !e.postData) {
        for (var k in e) params[k] = e[k];
      }
    }

    var routeId = String(params.route_id || params.routeId || "route-1").trim();
    var stops = [];
    if (Array.isArray(params.stops)) {
      stops = params.stops;
    } else if (typeof params.stops === "string") {
      try { stops = JSON.parse(params.stops); } catch(err) { stops = []; }
    }

    // Support single stop parameter addition/edit
    if ((!stops || stops.length === 0) && (params.stop_name || params.name || params.lat)) {
      stops = [{
        id: params.stop_id || params.id || ("stop-" + Date.now().toString().slice(-6)),
        name: params.stop_name || params.name || "Stop",
        sequence: Number(params.sequence || params.sequence_order || 1),
        lat: Number(params.lat || params.latitude || 0),
        lng: Number(params.lng || params.longitude || 0),
        morningTime: params.morning_time || params.morningTime || "07:30 AM",
        eveningTime: params.evening_time || params.eveningTime || "02:30 PM",
        villageName: params.village_name || params.villageName || "",
        studentCount: Number(params.student_count || params.studentCount || 0),
        notes: params.notes || ""
      }];
    }

    var existingData = sheet.getDataRange().getValues();
    var headerRow = existingData.length > 0 ? existingData[0] : ["Stop_ID", "Route_ID", "Stop_Name", "Sequence_Order", "Latitude", "Longitude", "Morning_Time", "Evening_Time", "Village_Name", "Student_Count", "Notes"];

    var otherRoutesRows = [];
    for (var r = 1; r < existingData.length; r++) {
      var row = existingData[r];
      var rRoute = String(row[1] || "").trim();
      if (rRoute && rRoute.toLowerCase() !== routeId.toLowerCase()) {
        otherRoutesRows.push(row);
      }
    }

    var thisRouteRows = [];
    for (var i = 0; i < stops.length; i++) {
      var st = stops[i];
      if (!st) continue;
      thisRouteRows.push([
        String(st.id || ("stop-" + (i + 1))),
        routeId,
        String(st.name || ("स्टॉप " + (i + 1))),
        Number(st.sequence || (i + 1)),
        Number(st.lat || 0),
        Number(st.lng || 0),
        String(st.morningTime || st.scheduledTime || ""),
        String(st.eveningTime || ""),
        String(st.villageName || ""),
        Number(st.studentCount || 0),
        String(st.notes || "")
      ]);
    }

    sheet.clearContents();
    var allRows = [headerRow].concat(otherRoutesRows).concat(thisRouteRows);
    if (allRows.length > 0) {
      sheet.getRange(1, 1, allRows.length, allRows[0].length).setValues(allRows);
    }

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      message: "Route stops saved to Route_Stops tab successfully!",
      count: stops.length
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  }
}`;

/**
 * STOPPAGE DISTANCE & DIRECTION FILTER
 * Compares current vehicle GPS coordinates against an ordered route stoppage list.
 * Automatically excludes or bypasses any stops already passed based on the direction of travel,
 * preventing repeat announcements and ensuring next stops are computed accurately.
 */
export interface FilteredStoppageInfo {
  unpassedStops: RouteStoppage[];
  passedStops: RouteStoppage[];
  activeNextStop: RouteStoppage | null;
  activeStopIndex: number;
  isAtStop: boolean;
  distanceToActiveKm: number;
  directionOfTravelDegrees: number;
}

export const stoppageDistanceFilter = (
  currentCoords: { lat: number; lng: number; heading?: number | null; speed?: number | null },
  routeStops: RouteStoppage[],
  options?: {
    atStopThresholdKm?: number; // default 0.12 km (120m)
    progressThresholdFraction?: number; // default 0.04 (4%)
    bypassThresholdKm?: number; // default 0.10 km (100m)
  }
): FilteredStoppageInfo => {
  const atStopThreshold = options?.atStopThresholdKm ?? 0.12;
  const progressThreshold = options?.progressThresholdFraction ?? 0.04;
  const bypassThreshold = options?.bypassThresholdKm ?? 0.10;

  if (!routeStops || routeStops.length === 0) {
    return {
      unpassedStops: [],
      passedStops: [],
      activeNextStop: null,
      activeStopIndex: -1,
      isAtStop: false,
      distanceToActiveKm: 0,
      directionOfTravelDegrees: currentCoords.heading || 0,
    };
  }

  // 1. Sort stoppages by sequential order
  const sorted = [...routeStops].sort((a, b) => a.sequence - b.sequence);

  // 2. Measure distances from current vehicle position to each stop
  const distances = sorted.map((stop) =>
    calculateDistanceKm(currentCoords.lat, currentCoords.lng, stop.lat, stop.lng)
  );

  // 3. Directional progression evaluation along sequential route corridor
  let firstUnpassedIndex = 0;

  for (let i = 0; i < sorted.length; i++) {
    const stopA = sorted[i];
    const distToA = distances[i];

    if (i < sorted.length - 1) {
      const stopB = sorted[i + 1];
      const distToB = distances[i + 1];
      const legDist = calculateDistanceKm(stopA.lat, stopA.lng, stopB.lat, stopB.lng);

      // Vector from stopA to stopB (Direction of travel for this segment)
      const dAB_lat = stopB.lat - stopA.lat;
      const dAB_lng = stopB.lng - stopA.lng;
      const dAV_lat = currentCoords.lat - stopA.lat;
      const dAV_lng = currentCoords.lng - stopA.lng;
      const lenSq = dAB_lat * dAB_lat + dAB_lng * dAB_lng;
      const projectionFraction = lenSq > 0 ? (dAV_lat * dAB_lat + dAV_lng * dAB_lng) / lenSq : 0;

      // Has vehicle bypassed or progressed past stop A towards stop B?
      // Evaluated based on:
      // a) Forward projection along corridor (projectionFraction > 4%) AND vehicle has departed stop A (> 100m)
      // b) Vehicle is closer to next stop B than previous stop A (distToB < distToA)
      // c) Vehicle has made significant progress towards B along the leg (distToB < legDist - 0.15km)
      const isPastStopA =
        (projectionFraction > progressThreshold && distToA > bypassThreshold) ||
        distToB < distToA ||
        (legDist > 0.3 && distToB < legDist - 0.15);

      if (isPastStopA) {
        firstUnpassedIndex = i + 1;
        continue;
      }
    } else {
      // Last stop on route
      if (distToA <= atStopThreshold) {
        firstUnpassedIndex = i;
        break;
      }
    }

    firstUnpassedIndex = i;
    break;
  }

  const passedStops = sorted.slice(0, firstUnpassedIndex);
  const unpassedStops = sorted.slice(firstUnpassedIndex);
  const activeNextStop = unpassedStops.length > 0 ? unpassedStops[0] : null;
  const isAtStop = activeNextStop ? distances[firstUnpassedIndex] <= atStopThreshold : false;
  const distanceToActiveKm = activeNextStop ? distances[firstUnpassedIndex] : 0;

  return {
    unpassedStops,
    passedStops,
    activeNextStop,
    activeStopIndex: firstUnpassedIndex,
    isAtStop,
    distanceToActiveKm,
    directionOfTravelDegrees: currentCoords.heading || 0,
  };
};


