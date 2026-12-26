import type { ManagerTabId } from '../components/ManagerLeftSidebar';
import type { TeacherTabId } from '../components/TeacherLeftSidebar';
import type { ParentSectionId } from '../components/ParentLeftSidebar';

export type ModuleFeatureKey =
  | 'fees'
  | 'vanTracking'
  | 'examsReports'
  | 'staffPayroll'
  | 'proAcademics';

export type LicensePlanType = 'Pro' | 'Basic' | 'Trial';

export interface LicenseModulesMap {
  fees: boolean;
  vanTracking: boolean;
  examsReports: boolean;
  staffPayroll: boolean;
  proAcademics: boolean;
}

export interface SchoolLicenseState {
  schoolId: string;
  schoolName: string;
  plan: LicensePlanType;
  status: string;
  expiryDate: string;
  daysRemaining: number | null;
  isLocked: boolean;
  isReadOnly?: boolean;
  lockReason: 'none' | 'inactive' | 'expired' | 'suspended';
  lockMessage: string;
  referralCode?: string;
  modules: LicenseModulesMap;
  supportName: string;
  supportPhone: string;
  supportWhatsapp: string;
  source: 'master_sheet' | 'supabase_tenant' | 'env' | 'default_open';
  checkedAt: string;
}

export const DEFAULT_UNLOCKED_LICENSE: SchoolLicenseState = {
  schoolId: 'SCH001',
  schoolName: '',
  plan: 'Pro',
  status: 'Active',
  expiryDate: '',
  daysRemaining: null,
  isLocked: false,
  isReadOnly: false,
  lockReason: 'none',
  lockMessage: '',
  referralCode: '',
  modules: {
    fees: true,
    vanTracking: true,
    examsReports: true,
    staffPayroll: true,
    proAcademics: true,
  },
  supportName: 'App Admin Support',
  supportPhone: '',
  supportWhatsapp: '',
  source: 'default_open',
  checkedAt: '',
};

export interface ModulePackageMeta {
  key: ModuleFeatureKey;
  titleHi: string;
  titleEn: string;
  subtitleHi: string;
  subtitleEn: string;
  iconClass: string;
  includedItemsHi: string[];
  includedItemsEn: string[];
}

export const MODULE_PACKAGE_INFO: Record<ModuleFeatureKey, ModulePackageMeta> = {
  fees: {
    key: 'fees',
    titleHi: 'फीस व अकाउंट्स पैकेज',
    titleEn: 'Fees & Accounts Package',
    subtitleHi: 'शुल्क संग्रह, डिजिटल रसीदें, बकाया रजिस्टर व वसूली CRM',
    subtitleEn: 'Fee collection, digital receipts, dues register & recovery CRM',
    iconClass: 'fa-solid fa-file-invoice-dollar',
    includedItemsHi: [
      'फीस कलेक्शन व तुरंत प्रिंट / WhatsApp रसीद',
      'कक्षा-वार 12-माह Fee Register (CSV व A4 PDF)',
      'UPI पेमेंट स्क्रीनशॉट वेरिफिकेशन व बकाया अलर्ट',
      'ऑटो/वैन रूट फीस व Teacher Fee Recovery CRM',
    ],
    includedItemsEn: [
      'Instant fee collection with print & WhatsApp receipts',
      'Class-wise 12-month Fee Register (CSV & A4 PDF)',
      'UPI screenshot verification & dues alert reminders',
      'Auto/Van route fees & Teacher Fee Recovery CRM',
    ],
  },
  vanTracking: {
    key: 'vanTracking',
    titleHi: 'लाइव वैन GPS ट्रैकिंग पैकेज',
    titleEn: 'Live Van GPS & Transport',
    subtitleHi: 'मैनेजर व पेरेंट्स के लिए लाइव वैन लोकेशन और स्टॉपेज ETA',
    subtitleEn: 'Live van location & stop ETA alerts for manager and parents',
    iconClass: 'fa-solid fa-van-shuttle',
    includedItemsHi: [
      'हर 6.5 सेकंड में लाइव GPS लोकेशन और मैप रूट',
      'स्टॉपेज ETA और ड्राइवर SOS आपातकालीन अलर्ट',
      'Dedicated Driver Background GPS APK सपोर्ट',
    ],
    includedItemsEn: [
      'Live GPS location & map route updates every 6.5 seconds',
      'Stoppage ETA alerts & driver SOS emergency button',
      'Dedicated Driver Background GPS APK support',
    ],
  },
  examsReports: {
    key: 'examsReports',
    titleHi: 'परीक्षा, रिपोर्ट कार्ड व हॉल पास पैकेज',
    titleEn: 'Exams, Report Cards & Hall Pass',
    subtitleHi: 'तिमाही/छमाही/सालाना मार्कशीट PDF और सीटिंग प्लान',
    subtitleEn: 'Quarterly/Half-Yearly/Annual marksheet PDF & exam seating plan',
    iconClass: 'fa-solid fa-graduation-cap',
    includedItemsHi: [
      'डिजिटल मार्कशीट व ऑटो क्लास रैंक कैलकुलेशन',
      '9-पास/पेज परीक्षा हॉल पास व Datesheet PDF',
      '6-रूम परीक्षा सीटिंग प्लान व रूम ड्यूटी चार्ट',
    ],
    includedItemsEn: [
      'Digital marksheets & automatic class rank calculation',
      '9-pass/page exam hall pass & printable datesheet PDF',
      '6-room exam seating plan & invigilator duty chart',
    ],
  },
  staffPayroll: {
    key: 'staffPayroll',
    titleHi: 'स्टाफ हाजिरी व सैलरी पेरोल पैकेज',
    titleEn: 'Staff Geofence Attendance & Payroll',
    subtitleHi: 'कैंपस GPS लॉक के साथ स्टाफ उपस्थिति और मासिक वेतन रिपोर्ट',
    subtitleEn: 'Campus GPS-locked staff attendance & monthly payroll report',
    iconClass: 'fa-solid fa-clipboard-user',
    includedItemsHi: [
      'कैंपस QR + GPS लोकेशन जियोफेंस चेक-इन / चेक-आउट',
      'शिफ्ट टाइमिंग, लेट-मार्क और ओवरटाइम नियम',
      'मासिक स्टाफ पेरोल, कटौती व सैलरी स्लिप एक्सपोर्ट',
    ],
    includedItemsEn: [
      'Campus QR + GPS geofenced check-in / check-out',
      'Shift timings, late-mark & overtime rules',
      'Monthly staff payroll, deductions & salary slip export',
    ],
  },
  proAcademics: {
    key: 'proAcademics',
    titleHi: 'Pro एकेडमिक्स व ग्रोथ पैकेज',
    titleEn: 'Pro Academics, FLN & Marketing',
    subtitleHi: 'मास्टर टाइमटेबल, शिक्षक लीडरबोर्ड, FLN और एडमिशन पोस्टर',
    subtitleEn: 'Master timetable, teacher leaderboard, FLN & admission posters',
    iconClass: 'fa-solid fa-trophy',
    includedItemsHi: [
      'मास्टर टाइमटेबल, सेक्शन, प्रमोशन व टीचर सब्स्टीट्यूशन',
      'शिक्षक असाइनमेंट ट्रैकर व 100-पॉइंट शिक्षक लीडरबोर्ड',
      'वीकली टेस्ट, सिलेबस प्लानर व FLN 90-Day कौशल प्रगति',
      'अभिभावक रिव्यू संग्रह व 1-क्लिक एडमिशन मार्केटिंग पोस्टर',
    ],
    includedItemsEn: [
      'Master timetable, sections, promotion & teacher substitution',
      'Teacher assignment tracker & 100-point leaderboard',
      'Weekly tests, syllabus planner & FLN 90-day skill tracker',
      'Parent reviews & 1-click admission marketing posters',
    ],
  },
};

export function getRequiredModuleForManagerTab(tab: ManagerTabId): ModuleFeatureKey | null {
  switch (tab) {
    case 'fees':
    case 'autoTransport':
      return 'fees';
    case 'vanTracking':
      return 'vanTracking';
    case 'reportCards':
    case 'hallPass':
      return 'examsReports';
    case 'staffAttendance':
      return 'staffPayroll';
    case 'teacherPerformance':
    case 'student_progress':
    case 'academics':
    case 'teacherAssignments':
    case 'parentReviews':
      return 'proAcademics';
    default:
      return null;
  }
}

export function getRequiredModuleForTeacherTab(tab: TeacherTabId): ModuleFeatureKey | null {
  switch (tab) {
    case 'fee_recovery':
      return 'fees';
    case 'report_card':
    case 'seating_plan':
      return 'examsReports';
    case 'staff_attendance':
      return 'staffPayroll';
    case 'performance':
    case 'syllabus':
    case 'weekly_tests':
    case 'student_progress':
    case 'timetable':
    case 'assignments':
      return 'proAcademics';
    default:
      return null;
  }
}

export function getRequiredModuleForParentSection(sec: ParentSectionId): ModuleFeatureKey | null {
  switch (sec) {
    case 'fees':
      return 'fees';
    case 'vanTracking':
      return 'vanTracking';
    case 'reportCard':
    case 'hallPass':
      return 'examsReports';
    case 'timetable':
    case 'reviews':
      return 'proAcademics';
    default:
      return null;
  }
}

export function isModuleEnabled(
  license: SchoolLicenseState | null | undefined,
  mod: ModuleFeatureKey | null
): boolean {
  if (!mod || !license) return true;
  if (license.isLocked) return false;
  return license.modules[mod] !== false;
}

export async function fetchLicenseStatus(forceRefresh = false): Promise<SchoolLicenseState> {
  try {
    const qs = forceRefresh ? `refresh=1&_t=${Date.now()}` : `_t=${Date.now()}`;
    const res = await fetch(`/api/license-status?${qs}`, {
      headers: { 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.license && typeof data.license === 'object') {
        return data.license as SchoolLicenseState;
      }
    }
  } catch {}
  return DEFAULT_UNLOCKED_LICENSE;
}

export const MASTER_CONTROL_APPS_SCRIPT_CODE = `// =========================================================================
// MASTER CONTROL SHEET APPS SCRIPT (ONLY FOR APP OWNER / YOUR GOOGLE DRIVE)
// Controls Trial Expiry, Active/Locked Status, and 5 Pro Modules across schools.
// Steps:
// 1. Open a brand-new blank Google Sheet in YOUR Google Drive.
// 2. Extensions -> Apps Script -> Paste this entire code -> Save.
// 3. Run "setupMasterControlSheet" once to create the "Schools_Control" tab.
// 4. Optional Security: Script Properties -> Add MASTER_CONTROL_SECRET.
// 5. Deploy -> New deployment -> Web app (Execute as: Me, Who has access: Anyone).
// 6. Copy the Web App URL into Vercel server env: MASTER_CONTROL_URL
// =========================================================================

var CONTROL_SHEET_NAME = "Schools_Control";
var CONTROL_HEADERS = [
  "School_ID",
  "School_Name",
  "Plan",
  "Status",
  "Expiry_Date",
  "Fees_Module",
  "Van_Tracking",
  "Exams_Reports",
  "Staff_Payroll",
  "Pro_Academics",
  "Lock_Message",
  "Notes"
];

function setupMasterControlSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(CONTROL_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONTROL_SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(CONTROL_HEADERS);
    sheet.appendRow([
      "SCH001",
      "E.V.S. Public School",
      "Pro",
      "Active",
      "2099-12-31",
      true,
      true,
      true,
      true,
      true,
      "",
      "Primary school - permanent active"
    ]);
    sheet.appendRow([
      "SCH002",
      "Demo / Trial School",
      "Trial",
      "Active",
      "2026-12-31",
      true,
      false,
      false,
      false,
      false,
      "",
      "Sample starter/trial school"
    ]);
    sheet.getRange(1, 1, 1, CONTROL_HEADERS.length).setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return { success: true, sheet: CONTROL_SHEET_NAME };
}

function parseFlag_(val, fallbackVal) {
  if (val === true || val === 1) return true;
  if (val === false || val === 0) return false;
  var s = String(val === undefined || val === null ? "" : val).trim().toLowerCase();
  if (!s) return fallbackVal;
  if (s === "true" || s === "1" || s === "yes" || s === "on" || s === "y") return true;
  if (s === "false" || s === "0" || s === "no" || s === "off" || s === "n") return false;
  return fallbackVal;
}

function formatDateYMD_(val) {
  if (!val) return "";
  if (Object.prototype.toString.call(val) === "[object Date]" && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, "Asia/Kolkata", "yyyy-MM-dd");
  }
  return String(val).trim().slice(0, 10);
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  var expectedSecret = "";
  try {
    expectedSecret = String(PropertiesService.getScriptProperties().getProperty("MASTER_CONTROL_SECRET") || "").trim();
  } catch (err) {}

  if (expectedSecret && String(params.secret || "").trim() !== expectedSecret) {
    return jsonOut_({ success: false, error: "Unauthorized secret" });
  }

  var action = String(params.action || "getSchoolLicense").trim();
  if (action === "ping") {
    return jsonOut_({ success: true, status: "Master Control Active" });
  }

  var targetId = String(params.schoolId || "").trim().toUpperCase();
  if (!targetId) {
    return jsonOut_({ success: false, error: "Missing schoolId" });
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(CONTROL_SHEET_NAME);
  if (!sheet) {
    return jsonOut_({ success: false, error: "Control sheet not initialized" });
  }

  var rows = sheet.getDataRange().getValues();
  if (rows.length < 2) {
    return jsonOut_({ success: false, found: false });
  }

  var headers = rows[0].map(function(h) { return String(h || "").trim(); });
  var colIdx = {};
  for (var c = 0; c < headers.length; c++) {
    colIdx[headers[c].toLowerCase()] = c;
  }

  for (var r = 1; r < rows.length; r++) {
    var row = rows[r];
    var rowId = String(row[colIdx["school_id"] !== undefined ? colIdx["school_id"] : 0] || "").trim().toUpperCase();
    if (rowId === targetId) {
      var getVal = function(key, idxFallback) {
        var idx = colIdx[key] !== undefined ? colIdx[key] : idxFallback;
        return idx < row.length ? row[idx] : "";
      };
      return jsonOut_({
        success: true,
        found: true,
        license: {
          schoolId: rowId,
          schoolName: String(getVal("school_name", 1) || "").trim(),
          plan: String(getVal("plan", 2) || "Pro").trim(),
          status: String(getVal("status", 3) || "Active").trim(),
          expiryDate: formatDateYMD_(getVal("expiry_date", 4)),
          modules: {
            fees: parseFlag_(getVal("fees_module", 5), true),
            vanTracking: parseFlag_(getVal("van_tracking", 6), true),
            examsReports: parseFlag_(getVal("exams_reports", 7), true),
            staffPayroll: parseFlag_(getVal("staff_payroll", 8), true),
            proAcademics: parseFlag_(getVal("pro_academics", 9), true)
          },
          lockMessage: String(getVal("lock_message", 10) || "").trim()
        }
      });
    }
  }

  return jsonOut_({ success: true, found: false });
}
`;
