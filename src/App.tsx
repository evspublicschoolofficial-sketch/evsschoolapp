import React, { useState, useEffect, useMemo, useRef, Suspense } from 'react';
import type { StudentBehaviorInput } from './components/StudentBehaviorModal';
import { StudentAvatar } from './components/StudentAvatar';
import { compressStudentPhotoForUpload, uploadStudentPhotoToDrive } from './utils/studentPhotoUpload';
import { ManagerLeftSidebar, MANAGER_MENU_ITEMS, type ManagerTabId } from './components/ManagerLeftSidebar';
import { TeacherLeftSidebar, TEACHER_MENU_ITEMS, type TeacherTabId } from './components/TeacherLeftSidebar';
import { ParentLeftSidebar, PARENT_MENU_ITEMS, type ParentSectionId } from './components/ParentLeftSidebar';
import { SchoolNoticeBoard, DEFAULT_SEED_NOTICES } from './components/SchoolNoticeBoard';
import { EmergencyAlertBanner } from './components/EmergencyAlertBanner';
import {
  playSirenPreview,
  playAnnouncementPreview,
  speakAnnouncement,
  unlockAudioContext,
  isAnnouncementSeen,
  markAnnouncementSeen,
  EVS_ANNOUNCEMENT_SEEN_EVENT,
  EVS_SEEN_ANNOUNCEMENTS_KEY,
} from './utils/sirenAudio';
import { InstallAppModal } from './components/InstallAppModal';
import { ParentAppQRModal } from './components/ParentAppQRModal';
import { usePWAInstall } from './hooks/usePWAInstall';
import { AcademicsConfigSnapshot, ExamMarkRecord, FeePromiseRecord, FeeRecoverySnapshot, HallPassConfig, ReportCardRemarkRecord, SchoolNotice, StaffAttendanceRecord, WeeklyTestRecord } from './types';
import {
  ACADEMICS_CONFIG_STORAGE_KEY,
  applyAcademicOverridesToStudents,
  fetchAcademicsConfigFromServer,
  getTeacherAssignmentSubmission,
  invalidateAcademicsCache,
  isAssignmentTargetedToTeacher,
  loadLocalAcademicsConfig,
  saveAcademicsConfigToServer,
  syncAcademicsConfigFromSheetWithStatus,
} from './utils/academicsHelper';
import {
  fetchHallPassConfigFromServer,
  HALL_PASS_CONFIG_STORAGE_KEY,
  invalidateHallPassCache,
  loadLocalHallPassConfig,
} from './utils/hallPassHelper';
import {
  ExamSeatingHistoryEntry,
  ExamSeatingSnapshot,
  fetchExamSeatingHistory,
  fetchExamSeatingPlanSnapshot,
  findTeacherAssignedRooms,
  formatExamDateDisplay,
  invalidateSeatingPlanCache,
} from './utils/seatingPlanHelper';
import {
  fetchParentReviewsFromServer,
  loadLocalParentReviews,
  ParentReviewRecord,
} from './utils/parentReviewHelper';
import { FloatingSocialBar } from './components/FloatingSocialBar';
import { fetchFeeMasterDirectGViz, FREE_STUDENTS_UPDATED_EVENT, FEE_MASTER_UPDATED_EVENT, syncFeeWaiversWithServer } from './utils/feeMaster';
import { initGeolocationPrewarmer, syncSchoolLocationFromServer } from './utils/schoolLocationService';
import { computeStudentFeeMetrics, computeSchoolFeeTotals, getStudentHeadPaymentStatus, normalizeStudentId, reconcileFeeRecords, calculateStudentSummary, isStudentFeeExempt, isReversedFeeRecord } from './utils/feeCalculation';
import {
  classMatchesTeacherScope,
  ensureStaffSessionToken,
  fetchFeeRecoveryBundle,
  getPrimaryStaffRoleKey,
  getStaffAuthHeaders,
  getStaffConfiguredRole,
  isAdminDesignation,
  loadLocalFeeRecoverySnapshot,
  loadLocalReversedReceiptsMap,
  resolveUserFeeRecoveryRole,
  reverseFeeReceiptOnServer,
  saveFeeRecoveryConfigOnServer,
  setStoredStaffToken,
} from './utils/feeRecoveryHelper';
import { computeFamilyFeeSummary, FamilyFeeSummary, findFamilyStudentsByMobile, findSiblingsForStudent } from './utils/familyFeeHelper';
import { useFeeSettlementTransition, AnimatedSettledCurrency } from './components/FeeSettlementAnimator';
import { CLIENT_TAB_ID, realtimeSync } from './utils/realtimeSync';
import { AppLanguage, TRANSLATIONS } from './utils/translations';
import { useLanguage } from './contexts/LanguageContext';
import { NotificationPermissionBanner } from './components/NotificationPermissionBanner';
import { PWAHeaderUpdateButton, PWAUpdateBanner } from './components/PWAUpdateBanner';
import { reloadFullAppWithFreshSync } from './utils/pwaUpdater';
import { checkAndNotifyNewNotices, showDeviceNotification } from './utils/notificationService';
import {
  ensureWebPushSubscribed,
  fetchFeePromisesFromServer,
  formatPromiseDateDisplay,
  getEffectivePromiseState,
  invalidateFeePromisesCache,
  loadLocalFeePromises,
  markDeviceNotifiedTodayForPromise,
  updateFeePromiseStatusOnServer,
  wasDeviceNotifiedTodayForPromise,
} from './utils/feePromiseHelper';
import {
  CURRENT_ACADEMIC_SESSION,
  computeClassRanksMap,
  computeStudentReportCardData,
  EXAM_MARKS_STORAGE_KEY,
  fetchExamMarksFromServer,
  fetchReportCardMetaFromServer,
  fetchReportCardWorkflowFromServer,
  invalidateReportCardCache,
  loadLocalExamMarks,
  loadLocalReportCardMeta,
  loadLocalReportCardWorkflow,
  REPORT_CARD_META_STORAGE_KEY,
  REPORT_CARD_WORKFLOW_STORAGE_KEY,
  ReportCardWorkflowSnapshot,
  subscribeReportCardUpdates,
  updateReportCardAccessConfigOnServer,
} from './utils/reportCardHelper';
import { getLocalDateYMD, getLocalTimestamp } from './utils/localTime';
import {
  consumePendingFullReloadAfterUpdate,
  getSyncedBuildSignature,
  GITHUB_FULL_RELOAD_EVENT,
  hydrateKeysFromIndexedDB,
  saveRawToPhoneMemory,
  saveToPhoneMemory,
  setSyncedBuildSignature,
} from './utils/phoneMemoryCache';
import { lazyWithRetry } from './utils/lazyRetry';
import { dualSyncWriteToSheet } from './utils/sheetDirectSync';
import {
  fetchTeacherProfilesFromServer,
  findTeacherProfileInMap,
  parseAssignedSubjects,
  resizeTeacherPhotoToDataUrl,
  saveTeacherProfileDualSync,
  TEACHER_DEPARTMENT_OPTIONS,
  TEACHER_SUBJECT_OPTIONS,
} from './utils/teacherProfileHelper';

// High-speed on-demand code splitting (lazyWithRetry): Drops initial bundle size by ~85% and auto-recovers from stale deploy chunks!
const StudentAttendanceChart = lazyWithRetry(() => import('./components/StudentAttendanceChart'));
const ManagerFeeDashboard = lazyWithRetry(() => import('./components/ManagerFeeDashboard').then((m) => ({ default: m.ManagerFeeDashboard })));
const ManagerVanTracker = lazyWithRetry(() => import('./components/ManagerVanTracker').then((m) => ({ default: m.ManagerVanTracker })));
const DriverPortal = lazyWithRetry(() => import('./components/DriverPortal').then((m) => ({ default: m.DriverPortal })));
const ClassroomBulkAttendanceRegister = lazyWithRetry(() => import('./components/ClassroomBulkAttendanceRegister').then((m) => ({ default: m.ClassroomBulkAttendanceRegister })));
const TeacherHomeworkChecker = lazyWithRetry(() => import('./components/TeacherHomeworkChecker').then((m) => ({ default: m.TeacherHomeworkChecker })));
const StaffAttendanceView = lazyWithRetry(() => import('./components/StaffAttendanceView').then((m) => ({ default: m.StaffAttendanceView })));
const StaffAttendanceScannerModal = lazyWithRetry(() => import('./components/StaffAttendanceScannerModal').then((m) => ({ default: m.StaffAttendanceScannerModal })));
const StudentQRScannerModal = lazyWithRetry(() => import('./components/StudentQRScannerModal').then((m) => ({ default: m.StudentQRScannerModal })));
const QuickQrAttendanceModal = lazyWithRetry(() => import('./components/QuickQrAttendanceModal').then((m) => ({ default: m.QuickQrAttendanceModal })));
const StudentHomeworkQRTrackerModal = lazyWithRetry(() => import('./components/StudentHomeworkQRTrackerModal').then((m) => ({ default: m.StudentHomeworkQRTrackerModal })));
const GoogleSheetSyncModal = lazyWithRetry(() => import('./components/GoogleSheetSyncModal').then((m) => ({ default: m.GoogleSheetSyncModal })));
const VillageRouteAutoManager = lazyWithRetry(() => import('./components/VillageRouteAutoManager').then((m) => ({ default: m.VillageRouteAutoManager })));
const OfficialFeeReceiptModal = lazyWithRetry(() => import('./components/OfficialFeeReceiptModal').then((m) => ({ default: m.OfficialFeeReceiptModal })));
const AttendanceCalendarModal = lazyWithRetry(() => import('./components/AttendanceCalendarModal').then((m) => ({ default: m.AttendanceCalendarModal })));
const AddFeeModal = lazyWithRetry(() => import('./components/AddFeeModal').then((m) => ({ default: m.AddFeeModal })));
const AddStudentModal = lazyWithRetry(() => import('./components/AddStudentModal').then((m) => ({ default: m.AddStudentModal })));
const StudentBehaviorModal = lazyWithRetry(() => import('./components/StudentBehaviorModal').then((m) => ({ default: m.StudentBehaviorModal })));
const SchoolQRCodeModal = lazyWithRetry(() => import('./components/SchoolQRCodeModal').then((m) => ({ default: m.SchoolQRCodeModal })));
const ManagerOverviewModals = lazyWithRetry(() => import('./components/ManagerOverviewModals').then((m) => ({ default: m.ManagerOverviewModals })));
const TeacherPerformanceDashboard = lazyWithRetry(() => import('./components/TeacherPerformanceDashboard').then((m) => ({ default: m.TeacherPerformanceDashboard })));
const TeacherSyllabusPlanner = lazyWithRetry(() => import('./components/TeacherSyllabusPlanner').then((m) => ({ default: m.TeacherSyllabusPlanner })));
const WeeklySubjectTestManager = lazyWithRetry(() => import('./components/WeeklySubjectTestManager').then((m) => ({ default: m.WeeklySubjectTestManager })));
const ParentUpiFeeSection = lazyWithRetry(() => import('./components/ParentUpiFeeSection').then((m) => ({ default: m.ParentUpiFeeSection })));
const ParentFeePromiseCard = lazyWithRetry(() => import('./components/ParentFeePromiseCard').then((m) => ({ default: m.ParentFeePromiseCard })));
const ReportCardManagerView = lazyWithRetry(() => import('./components/ReportCardManagerView').then((m) => ({ default: m.ReportCardManagerView })));
const PrintableReportCard = lazyWithRetry(() => import('./components/PrintableReportCard').then((m) => ({ default: m.PrintableReportCard })));
const HallPassManagerView = lazyWithRetry(() => import('./components/HallPassManagerView').then((m) => ({ default: m.HallPassManagerView })));
const ExamSeatingPlanView = lazyWithRetry(() => import('./components/ExamSeatingPlanView').then((m) => ({ default: m.ExamSeatingPlanView })));
const ParentHallPassView = lazyWithRetry(() => import('./components/ParentHallPassView').then((m) => ({ default: m.ParentHallPassView })));
const ParentReviewSection = lazyWithRetry(() => import('./components/ParentReviewSection').then((m) => ({ default: m.ParentReviewSection })));
const ManagerParentReviewsView = lazyWithRetry(() => import('./components/ManagerParentReviewsView').then((m) => ({ default: m.ManagerParentReviewsView })));
const AcademicsManagerView = lazyWithRetry(() => import('./components/AcademicsManagerView').then((m) => ({ default: m.AcademicsManagerView })));
const TeacherTimetableView = lazyWithRetry(() => import('./components/TeacherTimetableView').then((m) => ({ default: m.TeacherTimetableView })));
const ParentTimetableView = lazyWithRetry(() => import('./components/ParentTimetableView').then((m) => ({ default: m.ParentTimetableView })));
const TeacherAssignmentsPanel = lazyWithRetry(() => import('./components/TeacherAssignmentsPanel').then((m) => ({ default: m.TeacherAssignmentsPanel })));
const ManagerTeacherAssignmentsView = lazyWithRetry(() => import('./components/ManagerTeacherAssignmentsView').then((m) => ({ default: m.ManagerTeacherAssignmentsView })));
const FeeRecoveryWorkspace = lazyWithRetry(() => import('./components/FeeRecoveryWorkspace').then((m) => ({ default: m.FeeRecoveryWorkspace })));
const StudentProgressFLNView = lazyWithRetry(() => import('./components/StudentProgressFLNView').then((m) => ({ default: m.StudentProgressFLNView })));
const SchoolProfileSettingsModal = lazyWithRetry(() => import('./components/SchoolProfileSettingsModal').then((m) => ({ default: m.SchoolProfileSettingsModal })));
const ParentGatePassView = lazyWithRetry(() => import('./components/ParentGatePassView').then((m) => ({ default: m.ParentGatePassView })));
const StaffGatePassManager = lazyWithRetry(() => import('./components/StaffGatePassManager').then((m) => ({ default: m.StaffGatePassManager })));
import type { GatePassConfig, GatePassRecord } from './types/gatePass';
import {
  DEFAULT_GATE_PASS_CONFIG,
  fetchGatePassConfig,
  fetchGatePasses,
  loadLocalGatePassConfig,
} from './utils/gatePassHelper';
import {
  applyDocumentBranding,
  getCampusQrPrefix,
  getSchoolConfig,
  getScopedStorageKey,
  isCleanTemplateMode,
  isOwnerToolsEnabled,
  syncSchoolConfigFromServer,
} from './config/schoolConfig';
import { useSchoolConfig } from './hooks/useSchoolConfig';
import { useSchoolLicense } from './hooks/useSchoolLicense';
import { LicenseLockScreen } from './components/LicenseLockScreen';
import { ModuleUpgradeModal } from './components/ModuleUpgradeModal';
import {
  getRequiredModuleForManagerTab,
  getRequiredModuleForParentSection,
  getRequiredModuleForTeacherTab,
  isModuleEnabled,
  type ModuleFeatureKey,
} from './config/licenseConfig';

// Non-inlined static asset paths (prevents 1.4 MB image bloat inside main JS bundle)
const studentFarahPhoto = '/assets/student_farah_1789483069291.jpg';
const studentNamraPhoto = '/assets/student_namra_1789483091505.jpg';

export const DEFAULT_SCRIPT_URL = getSchoolConfig().defaultScriptUrl;

export const getEffectiveApiUrl = (): string => {
  const cfg = getSchoolConfig();
  if (typeof window !== 'undefined') {
    const storageKey =
      cfg.schoolCode === 'EVS' ? 'evs_custom_apps_script_url' : getScopedStorageKey('custom_apps_script_url', cfg);
    const custom = localStorage.getItem(storageKey);
    if (custom && custom.trim().startsWith('https://script.google.com/macros/s/')) {
      return custom.trim();
    }
  }
  return cfg.defaultScriptUrl || DEFAULT_SCRIPT_URL;
};

export const getApiUrl = (): string => getEffectiveApiUrl();
const API_URL = DEFAULT_SCRIPT_URL;

// Types
export interface Student {
  Student_ID: string;
  Admission_Number: string | number;
  Roll_Number: string | number;
  Student_Name: string;
  Class: string;
  Father_Name: string;
  Mother_Name: string;
  Parent_Mobile: string | number;
  Student_Photo?: string;
  'Village/rRoute'?: string;
  Village?: string;
  Balance_Amount?: number | string;
  'QR code'?: string;
  'QR_code'?: string;
  QRCode?: string;
  qr_code?: string;
  [key: string]: any;
}

export interface FeeCollectionRecord {
  Receipt_Number?: string;
  Student_ID: string;
  Date?: string;
  Fee_Type?: string;
  Month?: string;
  Total_Amount?: number | null;
  Discount_Amount?: number | null;
  Net_Payable?: number | null;
  Amount_Paid?: number | null;
  Balance_Amount?: number | null;
  Payment_Mode?: string;
  Received_By?: string;
  Allocations_Summary?: string;
  Notes?: string;
  Status?: string;
  Reversal_Reason?: string;
  Reversed_By?: string;
  Reversed_At?: string;
}

export interface Homework {
  Homework_ID: string;
  Date: string;
  Class: string;
  Subject: string;
  Homework_Detail: string;
  Target_Type?: string;
  Student_ID?: string;
  Homework_Photo?: string;
  Homework_Photo_2?: string;
  Homework_PDF?: string;
  Teacher?: string;
  [key: string]: any;
}

// Homework Tracker Record (from Google Sheet: Homework_Tracker)
export interface HomeworkTrackerRecord {
  ID: string;
  Date: string;
  Class: string;
  Student_ID: string;
  Subject: string;
  Last_homework_Status: 'Completed' | 'Incompleted' | string;
}

// Student Behavior Record (from Google Sheet: Student_Behavior)
export interface StudentBehaviorRecord {
  Behavior_ID: string;
  Student_ID: string;
  Date: string;
  Class: string;
  Is_Bathed: boolean;
  Nails_Clean: boolean;
  Uniform_clean: boolean;
  Good_Manners: string;
  Discipline: boolean;
  Is_Present: boolean;
  Remark: string;
  AI_Feedback?: string;
  attendance_only?: boolean;
  [key: string]: any;
}

// School User / Staff Record (from Google Sheet: Users)
export interface SchoolUser {
  User_ID: string;
  Mobile_number: string | number;
  Username: string;
  Password?: string;
  Name: string;
  Designation: string;
  Assigned_Class?: string;
  Assigned_Subjects?: string;
  Department?: string;
  Teacher_Photo?: string;
  Last_AI_Run?: string;
}

// Helper to parse assigned class string or array into a clean array of class IDs/names
export const parseAssignedClasses = (val: string | string[] | null | undefined): string[] => {
  if (!val) return [];
  if (Array.isArray(val)) {
    return Array.from(new Set(val.map((s) => String(s || '').trim()).filter(Boolean)));
  }
  const s = String(val).trim();
  if (!s) return [];
  if (s.startsWith('[') && s.endsWith(']')) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((item) => String(item || '').trim()).filter(Boolean)));
      }
    } catch {}
  }
  const parts = s.split(/[,;|]+/).map((item) => item.trim()).filter(Boolean);
  return Array.from(new Set(parts));
};

// Helper to normalize any date into local YYYY-MM-DD standard format
export const normalizeDateISO = (val: any): string => {
  if (!val) return '';
  const s = String(val).trim();
  if (s.includes('Date(')) {
    const m = s.match(/Date\((\d+),(\d+),(\d+)/);
    if (m) {
      const y = m[1];
      const mo = String(Number(m[2]) + 1).padStart(2, '0');
      const d = String(m[3]).padStart(2, '0');
      return `${y}-${mo}-${d}`;
    }
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && (s.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(s))) {
    return getLocalDateYMD(s);
  }
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const d = dmy[1].padStart(2, '0');
    const m = dmy[2].padStart(2, '0');
    const y = dmy[3];
    return `${y}-${m}-${d}`;
  }
  const ymd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (ymd) {
    const y = ymd[1];
    const m = ymd[2].padStart(2, '0');
    const d = ymd[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return s;
};

// Robust helper to check if a behavior record is Present (true) or Absent (false)
export const isBehaviorPresent = (rec: any): boolean => {
  if (!rec) return true;
  const val =
    rec.Is_Present !== undefined
      ? rec.Is_Present
      : rec.is_present !== undefined
      ? rec.is_present
      : rec.isAttendancePresent !== undefined
      ? rec.isAttendancePresent
      : rec.attendance;
  if (val === false || val === 0) return false;
  if (val === true || val === 1) return true;
  const s = String(val ?? '').trim().toLowerCase();
  if (s === 'absent' || s === 'no' || s === 'false' || s === '0' || s === 'a' || s === 'anupasthit') return false;
  if (s === 'present' || s === 'yes' || s === 'true' || s === '1' || s === 'p' || s === 'upasthit') return true;
  return true;
};

// Helper to detect QR attendance-only records (where no manual behavior was entered by teacher)
export const isAttendanceOnlyRecord = (rec: any): boolean => {
  if (!rec) return false;
  if (rec.attendance_only === true || rec.Attendance_Only === true) return true;
  const bId = String(rec.Behavior_ID || rec.behavior_id || '').trim().toUpperCase();
  if (bId.startsWith('ATT-')) return true;
  const gm = String(rec.Good_Manners || rec.good_manners || '').trim();
  if (
    gm === 'केवल उपस्थिति (QR)' ||
    gm === 'केवल उपस्थिति (हाजिरी रजिस्टर)' ||
    gm === 'Not Marked (QR Attendance)' ||
    gm === 'N/A' ||
    gm === '—' ||
    gm === 'लागू नहीं (अनुपस्थित)'
  ) {
    return true;
  }
  const rem = String(rec.Remark || rec.remark || '').trim();
  if (/QR स्कैन द्वारा केवल उपस्थिति|कक्षा रजिस्टर द्वारा केवल उपस्थिति|Attendance Only/i.test(rem)) return true;
  return false;
};

const SPREADSHEET_ID = '1AHQowKTK_xrPHTzH85nR3Hm3PsL6J5F7_KTZ7QytERU';

// Default standard Class ID to Class Name dictionary (from Classes sheet)
const DEFAULT_CLASS_MAP: Record<string, string> = {
  C1: 'Play',
  C2: 'Nursery (M1)',
  C3: 'LKG (M2)',
  C4: 'UKG (M3)',
  C5: '1st',
  C6: '2nd',
  C7: '3rd',
  C8: '4th',
  C9: '5th',
  C10: '6th',
  C11: '7th',
  C12: '8th',
};

// LocalStorage Cache Keys & Constants for 0.1s Instant Load (Stale-While-Revalidate)
export const CACHE_KEY_STUDENTS = 'evs_cache_students';
export const CACHE_KEY_HOMEWORK = 'evs_cache_homework';
export const CACHE_KEY_CLASSES = 'evs_cache_classes';
export const CACHE_KEY_FEES_RECORDS = 'evs_cache_fees_records';
export const CACHE_KEY_FEES_BALANCES = 'evs_cache_fees_balances';
export const CACHE_KEY_HW_TRACKER = 'evs_cache_hw_tracker';
export const CACHE_KEY_BEHAVIOR = 'evs_cache_behavior';
export const CACHE_KEY_USERS = 'evs_cache_users';
export const CACHE_KEY_STAFF_ATTENDANCE = 'evs_cache_staff_attendance';
export const CACHE_KEY_TIMESTAMP = 'evs_cache_timestamp';
export const CACHE_TTL_MS = 60 * 60 * 1000; // 1 Hour Cache Expiration

export function getCachedData<T>(key: string, fallback: T): T {
  try {
    const item = localStorage.getItem(key);
    if (!item) return fallback;
    const parsed = JSON.parse(item);
    return parsed !== null && parsed !== undefined ? parsed : fallback;
  } catch {
    return fallback;
  }
}

// Convert Google Drive link or standard URL to an image link
export const formatImageUrl = (url: string | null | undefined): string => {
  if (!url) return '';
  const str = String(url).trim();
  if (!str) return '';
  // Check if Drive file URL
  const driveMatch =
    str.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    str.match(/[?&]id=([a-zA-Z0-9_-]+)/) ||
    str.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (driveMatch && driveMatch[1]) {
    // Automatically convert Google Drive URLs to direct viewable links: https://lh3.googleusercontent.com/d/FILE_ID
    return `https://lh3.googleusercontent.com/d/${driveMatch[1]}`;
  }
  return str;
};

// Homework Media Attachment definition
export interface HomeworkMediaItem {
  id: string;
  type: 'image' | 'pdf';
  title: string;
  labelHindi: string;
  fileName: string;
  url: string;
  fallbackUrl?: string;
  openUrl: string;
  isDrive: boolean;
  isAppSheet: boolean;
}

// Extract all valid photos and PDFs from a Homework object
export const extractHomeworkMedia = (hw: Homework): HomeworkMediaItem[] => {
  const items: HomeworkMediaItem[] = [];

  const processField = (
    val: string | undefined | null,
    defaultTitle: string,
    labelHindi: string,
    defaultType: 'image' | 'pdf'
  ) => {
    if (!val) return;
    const str = String(val).trim();
    if (!str || str === 'undefined' || str === 'null' || str === '—') return;

    const lower = str.toLowerCase();
    const isPdfExt = lower.includes('.pdf');
    const isImageExt = lower.includes('.jpg') || lower.includes('.jpeg') || lower.includes('.png') || lower.includes('.webp');
    const type: 'image' | 'pdf' = isPdfExt && !isImageExt ? 'pdf' : defaultType;
    const fileName = str.split('/').pop() || str;

    // 1. Google Drive Link
    const driveMatch = str.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || str.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    if (driveMatch && driveMatch[1]) {
      const fileId = driveMatch[1];
      if (type === 'image') {
        items.push({
          id: `${hw.Homework_ID}-${defaultTitle}`,
          type: 'image',
          title: defaultTitle,
          labelHindi,
          fileName,
          url: `https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`,
          fallbackUrl: `https://lh3.googleusercontent.com/d/${fileId}=w1200`,
          openUrl: `https://drive.google.com/file/d/${fileId}/view?usp=sharing`,
          isDrive: true,
          isAppSheet: false,
        });
      } else {
        items.push({
          id: `${hw.Homework_ID}-${defaultTitle}`,
          type: 'pdf',
          title: defaultTitle,
          labelHindi,
          fileName,
          url: `https://docs.google.com/viewer?url=${encodeURIComponent(`https://drive.google.com/uc?export=download&id=${fileId}`)}&embedded=true`,
          fallbackUrl: `https://drive.google.com/file/d/${fileId}/preview`,
          openUrl: `https://drive.google.com/file/d/${fileId}/view?usp=sharing`,
          isDrive: true,
          isAppSheet: false,
        });
      }
      return;
    }

    // 2. Direct Web URL (http:// or https://)
    if (str.startsWith('http://') || str.startsWith('https://')) {
      if (type === 'image') {
        items.push({
          id: `${hw.Homework_ID}-${defaultTitle}`,
          type: 'image',
          title: defaultTitle,
          labelHindi,
          fileName,
          url: str,
          fallbackUrl: str,
          openUrl: str,
          isDrive: false,
          isAppSheet: false,
        });
      } else {
        items.push({
          id: `${hw.Homework_ID}-${defaultTitle}`,
          type: 'pdf',
          title: defaultTitle,
          labelHindi,
          fileName,
          url: `https://docs.google.com/viewer?url=${encodeURIComponent(str)}&embedded=true`,
          openUrl: str,
          isDrive: false,
          isAppSheet: false,
        });
      }
      return;
    }

    // 3. AppSheet Relative Paths (e.g., Homework_Images/6407be5e.Homework_Photo.094535.jpg)
    const isAppSheet = str.includes('Homework_Images') || str.includes('Homework_Files_') || str.includes('/');
    // Use AppSheet table file URL candidate as well as drive search
    const appSheetUrl = `https://www.appsheet.com/template/gettablefileurl?appName=SchoolApp&tableName=Homework&fileName=${encodeURIComponent(str)}`;
    const driveSearchUrl = `https://drive.google.com/drive/search?q=${encodeURIComponent(fileName)}`;

    items.push({
      id: `${hw.Homework_ID}-${defaultTitle}`,
      type,
      title: defaultTitle,
      labelHindi,
      fileName,
      url: appSheetUrl,
      fallbackUrl: appSheetUrl,
      openUrl: driveSearchUrl,
      isDrive: false,
      isAppSheet,
    });
  };

  // Helper to find field value across common naming variations
  const findValue = (candidates: string[]): string | undefined => {
    for (const c of candidates) {
      if (hw[c] && String(hw[c]).trim() !== '') return String(hw[c]).trim();
    }
    for (const [k, v] of Object.entries(hw)) {
      const cleanK = k.toLowerCase().replace(/[^a-z0-9]/g, '');
      for (const c of candidates) {
        if (cleanK === c.toLowerCase().replace(/[^a-z0-9]/g, '') && v && String(v).trim() !== '') {
          return String(v).trim();
        }
      }
    }
    return undefined;
  };

  const photo1 = findValue(['Homework_Photo', 'Homework Photo', 'Homework_Photo_1', 'Homework Photo 1', 'Photo', 'Photo_1', 'Image', 'Image_1']);
  const photo2 = findValue(['Homework_Photo_2', 'Homework Photo 2', 'Photo_2', 'Image_2', 'Homework_Photo_Extra']);
  const pdfFile = findValue(['Homework_PDF', 'Homework PDF', 'PDF', 'Document', 'Homework_Doc', 'File']);

  processField(photo1, 'Homework Photo 1', 'गृहकार्य फ़ोटो 1', 'image');
  processField(photo2, 'Homework Photo 2', 'गृहकार्य फ़ोटो 2', 'image');
  processField(pdfFile, 'Homework PDF Document', 'गृहकार्य PDF फ़ाइल', 'pdf');

  return items;
};

// Official Student QR Code Component
interface StudentQRCodeCardProps {
  student: Student;
  classNameTitle?: string;
  photoUrl?: string;
  variant?: 'modal' | 'profile' | 'compact';
  onEnlarge?: () => void;
  onRemove?: () => void;
  hideClassAndAdmission?: boolean;
}

export const StudentQRCodeCard: React.FC<StudentQRCodeCardProps> = ({
  student,
  classNameTitle,
  photoUrl,
  variant = 'modal',
  onEnlarge,
  onRemove,
  hideClassAndAdmission = false,
}) => {
  const { bi } = useLanguage();
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [imageError, setImageError] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  // Check if student has raw QR value from Google Sheet
  const rawQR = String(
    student['QR code'] ||
    student['QR_code'] ||
    student['QRCode'] ||
    student['QR Code'] ||
    student.qr_code ||
    student.QR_Code ||
    student.qr ||
    ''
  ).trim();

  // Official Google Sheet Student QR code URL based on sheet formula:
  // =IMAGE(CONCATENATE("https://api.qrserver.com/v1/create-qr-code/?data=", A2, "&size=250x250"))
  const sheetQrUrl = useMemo(() => {
    if (rawQR && (rawQR.startsWith('http://') || rawQR.startsWith('https://') || rawQR.startsWith('data:image/'))) {
      return formatImageUrl(rawQR);
    }
    const studentId = String(student.Student_ID || '').trim();
    if (studentId) {
      return `https://api.qrserver.com/v1/create-qr-code/?data=${encodeURIComponent(studentId)}&size=250x250`;
    }
    return '';
  }, [rawQR, student.Student_ID]);

  // Is rawQR an image URL (Google Drive, qrserver or direct web image link)?
  const isImageUrl = useMemo(() => {
    if (sheetQrUrl) return true;
    if (!rawQR) return false;
    if (rawQR.startsWith('data:image/')) return true;
    if (rawQR.includes('drive.google.com') || rawQR.includes('googleusercontent.com') || rawQR.includes('qrserver.com')) return true;
    if (/^https?:\/\/.*\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(rawQR)) return true;
    return false;
  }, [rawQR, sheetQrUrl]);

  const formattedQrImageUrl = useMemo(() => {
    if (sheetQrUrl) return sheetQrUrl;
    if (isImageUrl) return formatImageUrl(rawQR);
    return '';
  }, [sheetQrUrl, isImageUrl, rawQR]);

  // Generate dynamic QR code matching Google Sheet student QR code logic (encodes student.Student_ID)
  useEffect(() => {
    let isMounted = true;
    const generateQR = async () => {
      try {
        const studentId = String(student.Student_ID || '').trim();
        // The QR code generated in the Google Sheet encodes the student's unique ID
        const textToEncode = (rawQR && !isImageUrl)
          ? rawQR
          : studentId;

        if (!textToEncode) return;

        const QRCodeLib = (await import('qrcode')).default || (await import('qrcode'));
        const url = await QRCodeLib.toDataURL(textToEncode, {
          width: 320,
          margin: 1.5,
          color: {
            dark: '#0c2340', // Deep Navy theme
            light: '#ffffff',
          },
          errorCorrectionLevel: 'H',
        });
        if (isMounted) {
          setQrDataUrl(url);
        }
      } catch (err) {
        console.error('Error generating student QR code:', err);
      }
    };
    generateQR();
    return () => {
      isMounted = false;
    };
  }, [student, rawQR, isImageUrl]);

  const effectiveQrSrc = (!imageError && formattedQrImageUrl) ? formattedQrImageUrl : qrDataUrl;

  const handleDownloadQR = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    // Prefer crisp data URL for direct download, fallback to effectiveQrSrc
    const downloadSrc = qrDataUrl || effectiveQrSrc;
    if (!downloadSrc) return;
    const a = document.createElement('a');
    a.href = downloadSrc;
    a.download = `${String(student.Student_Name || 'Student').replace(/[^a-zA-Z0-9_-]/g, '_')}_ID_${student.Student_ID}_QR.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleCopyID = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    navigator.clipboard.writeText(String(student.Student_ID || ''));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handlePrintCard = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    const sName = student.Student_Name || 'Student';
    const cName = classNameTitle || student.Class;
    const effectivePhoto = photoUrl || (student.Student_Photo ? formatImageUrl(student.Student_Photo) : '');
    const printQrSrc = qrDataUrl || effectiveQrSrc;

    const htmlContent = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Student ID Card - ${sName}</title>
          <style>
            @media print {
              body { background: white; padding: 0; }
              .no-print { display: none !important; }
            }
            body {
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
              background: #f1f5f9;
              padding: 24px;
              margin: 0;
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
            }
            .id-card {
              width: 330px;
              background: #ffffff;
              border-radius: 16px;
              border: 2px solid #0c2340;
              box-shadow: 0 8px 24px rgba(0,0,0,0.12);
              overflow: hidden;
            }
            .card-header {
              background: #0c2340;
              color: #fde047;
              padding: 16px;
              text-align: center;
            }
            .card-header h2 {
              margin: 0;
              font-size: 16px;
              font-weight: 800;
              letter-spacing: 0.5px;
            }
            .card-header p {
              margin: 4px 0 0;
              font-size: 10px;
              color: #93c5fd;
              font-weight: 600;
            }
            .card-body {
              padding: 16px 20px;
              text-align: center;
            }
            .photo-wrapper {
              margin-bottom: 12px;
            }
            .photo-wrapper img {
              width: 80px;
              height: 80px;
              border-radius: 14px;
              object-fit: cover;
              border: 2px solid #0c2340;
              display: inline-block;
            }
            .qr-wrapper {
              display: inline-block;
              background: white;
              padding: 8px;
              border: 2px solid #cbd5e1;
              border-radius: 12px;
              margin-bottom: 12px;
            }
            .qr-wrapper img {
              width: 140px;
              height: 140px;
              display: block;
            }
            .student-name {
              font-size: 16px;
              font-weight: 800;
              color: #0f172a;
              margin: 0 0 2px;
            }
            .student-class {
              font-size: 12px;
              font-weight: 700;
              color: #1e40af;
              margin: 0 0 12px;
            }
            .data-table {
              width: 100%;
              border-collapse: collapse;
              text-align: left;
              font-size: 11px;
            }
            .data-table td {
              padding: 4px 6px;
              border-bottom: 1px solid #f1f5f9;
            }
            .data-table td.lbl {
              color: #64748b;
              font-weight: 600;
              width: 44%;
            }
            .data-table td.val {
              color: #0f172a;
              font-weight: 700;
            }
            .card-footer {
              background: #f8fafc;
              border-top: 1px solid #e2e8f0;
              padding: 10px;
              font-size: 9px;
              color: #64748b;
              text-align: center;
              font-weight: 500;
            }
            .print-btn {
              margin-top: 16px;
              padding: 8px 18px;
              background: #0c2340;
              color: #fde047;
              border: none;
              border-radius: 8px;
              font-size: 12px;
              font-weight: bold;
              cursor: pointer;
            }
          </style>
        </head>
        <body>
          <div class="id-card">
            <div class="card-header">
              <h2>${getSchoolConfig().schoolName}</h2>
              <p>DIGITAL STUDENT IDENTIFICATION PASS</p>
            </div>
            <div class="card-body">
              ${effectivePhoto ? `
                <div class="photo-wrapper">
                  <img src="${effectivePhoto}" alt="${sName}" />
                </div>
              ` : ''}
              ${printQrSrc ? `
              <div class="qr-wrapper">
                <img src="${printQrSrc}" alt="QR" />
              </div>
              ` : ''}
              <div class="student-name">${sName}</div>
              ${hideClassAndAdmission ? `
                <div class="student-class" style="color: #0c2340; font-size: 13px; font-weight: 800; margin-bottom: 12px;">Roll Number: ${student.Roll_Number || '1'}</div>
              ` : `
                <div class="student-class">Class: ${cName} | Student ID: ${student.Student_ID}</div>
              `}
              <table class="data-table">
                ${hideClassAndAdmission ? `
                  <tr><td class="lbl">Roll Number:</td><td class="val">${student.Roll_Number || '1'}</td></tr>
                ` : `
                  <tr><td class="lbl">Admission No:</td><td class="val">${student.Admission_Number || '—'}</td></tr>
                  <tr><td class="lbl">Roll Number:</td><td class="val">${student.Roll_Number || '—'}</td></tr>
                `}
                <tr><td class="lbl">Father's Name:</td><td class="val">${student.Father_Name || '—'}</td></tr>
                <tr><td class="lbl">Mother's Name:</td><td class="val">${student.Mother_Name || '—'}</td></tr>
                <tr><td class="lbl">Parent Mobile:</td><td class="val">${student.Parent_Mobile || '—'}</td></tr>
                <tr><td class="lbl">Village / Route:</td><td class="val">${student['Village/rRoute'] || student.Village || '—'}</td></tr>
              </table>
            </div>
            <div class="card-footer">
              Official QR code for campus gate access & school records.
            </div>
          </div>
          <button class="print-btn no-print" onclick="window.print()">Print ID Pass</button>
          <script>
            window.onload = function() {
              setTimeout(function() { window.print(); }, 400);
            };
          </script>
        </body>
      </html>
    `;

    try {
      const printWindow = window.open('', '_blank', 'width=460,height=680');
      if (printWindow) {
        printWindow.document.write(htmlContent);
        printWindow.document.close();
        return;
      }
    } catch {
      // Window popup was blocked
    }

    // Fallback: create an invisible iframe to trigger print dialog safely in sandboxed / iframe views
    try {
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      document.body.appendChild(iframe);
      const doc = iframe.contentWindow?.document;
      if (doc) {
        doc.open();
        doc.write(htmlContent);
        doc.close();
        iframe.contentWindow?.focus();
        setTimeout(() => {
          iframe.contentWindow?.print();
          setTimeout(() => {
            if (document.body.contains(iframe)) {
              document.body.removeChild(iframe);
            }
          }, 1000);
        }, 500);
      }
    } catch (printErr) {
      console.error('Error printing student card:', printErr);
    }
  };

  // Compact variant (for table actions or thumbnails)
  if (variant === 'compact') {
    return (
      <div
        onClick={onEnlarge}
        className="flex items-center gap-1.5 p-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-white transition-all cursor-pointer shadow-2xs group"
        title="Click to view student QR code"
      >
        <div className="w-7 h-7 rounded bg-white border border-slate-200 flex items-center justify-center p-0.5 overflow-hidden shrink-0">
          {effectiveQrSrc ? (
            <img
              src={effectiveQrSrc || undefined}
              alt="QR"
              className="w-full h-full object-contain"
              onError={() => setImageError(true)}
            />
          ) : (
            <i className="fa-solid fa-qrcode text-slate-400 text-xs"></i>
          )}
        </div>
        <span className="text-[10px] font-bold text-[#0c2340] group-hover:text-blue-700 flex items-center gap-1 pr-1">
          <i className="fa-solid fa-qrcode text-amber-500"></i>
          QR
        </span>
      </div>
    );
  }

  // Profile variant (in Parent Portal)
  if (variant === 'profile') {
    return (
      <div className="bg-gradient-to-br from-slate-50 via-blue-50/40 to-slate-50 rounded-xl border border-blue-200/80 p-4 flex flex-col sm:flex-row items-center gap-4 shadow-2xs">
        {/* QR image preview */}
        <div
          onClick={onEnlarge}
          className="relative bg-white p-2.5 rounded-xl border-2 border-[#0c2340]/25 shadow-xs cursor-pointer hover:border-blue-700 transition-all group shrink-0"
          title="Click to zoom student QR code"
        >
          {effectiveQrSrc ? (
            <img
              src={effectiveQrSrc || undefined}
              alt={`QR Code of ${student.Student_Name}`}
              className="w-24 h-24 sm:w-28 sm:h-28 object-contain rounded-md"
              onError={() => setImageError(true)}
            />
          ) : (
            <div className="w-24 h-24 sm:w-28 sm:h-28 flex items-center justify-center text-slate-400">
              <i className="fa-solid fa-spinner fa-spin text-xl"></i>
            </div>
          )}
          <span className="absolute bottom-1.5 right-1.5 bg-[#0c2340] text-amber-300 text-[9px] font-bold px-1.5 py-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity">
            <i className="fa-solid fa-magnifying-glass-plus mr-0.5"></i>{bi('Zoom', 'ज़ूम')}
          </span>
        </div>

        {/* Text & Quick Actions */}
        <div className="flex-1 text-center sm:text-left space-y-2">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1.5">
            <span className="bg-[#0c2340] text-amber-300 text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full flex items-center gap-1.5 shadow-2xs">
              <i className="fa-solid fa-qrcode text-amber-400"></i>
              {bi('Student Official QR Code', 'छात्र आधिकारिक QR कोड')}
            </span>
            <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-200">
              {bi('Verified Student Pass', 'सत्यापित छात्र पास')}
            </span>
          </div>

          {hideClassAndAdmission ? (
            <div className="text-xs text-slate-700">
              <span className="font-semibold">{bi('Roll No:', 'रोल नंबर:')}</span>{' '}
              <span className="font-bold text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-200">
                {student.Roll_Number || '1'}
              </span>
            </div>
          ) : (
            <div className="text-xs text-slate-700">
              <span className="font-semibold">{bi('Student ID:', 'छात्र आईडी:')}</span>{' '}
              <span className="font-mono font-bold text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-200">
                {student.Student_ID}
              </span>
            </div>
          )}

          <p className="text-[11px] text-slate-500 leading-relaxed">
            {bi(
              'Present this QR code for gate entry, morning attendance tracking, and school fee counter verification.',
              'गेट प्रवेश, सुबह की हाजिरी और स्कूल फ़ीस काउंटर सत्यापन के लिए यह QR कोड दिखाएं।'
            )}
          </p>

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
            <button
              type="button"
              onClick={handleDownloadQR}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-bold transition-colors shadow-2xs cursor-pointer"
              title={bi('Download QR code image to your device', 'अपने डिवाइस पर QR कोड इमेज डाउनलोड करें')}
            >
              <i className="fa-solid fa-download text-[11px]"></i>
              <span>{bi('Download QR', 'QR डाउनलोड')}</span>
            </button>

            <button
              type="button"
              onClick={handlePrintCard}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-semibold transition-colors shadow-2xs cursor-pointer"
              title={bi('Print student ID card', 'छात्र आईडी कार्ड प्रिंट करें')}
            >
              <i className="fa-solid fa-print text-[11px] text-slate-500"></i>
              <span>{bi('Print ID Pass', 'आईडी पास प्रिंट')}</span>
            </button>

            {onEnlarge && (
              <button
                type="button"
                onClick={onEnlarge}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-blue-50 text-blue-900 border border-blue-200 text-xs font-semibold transition-colors cursor-pointer"
                title={bi('View enlarged QR code', 'बड़ा QR कोड देखें')}
              >
                <i className="fa-solid fa-expand text-[11px] text-blue-700"></i>
                <span>{bi('Enlarge', 'बड़ा देखें')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Modal variant (inside Manager Portal View Card modal)
  return (
    <div className="bg-slate-50/90 rounded-xl border border-slate-200 p-4 space-y-3">
      <div className="flex items-center justify-between border-b border-slate-200/80 pb-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-[#0c2340] text-amber-400 flex items-center justify-center text-xs font-bold shadow-2xs">
            <i className="fa-solid fa-qrcode"></i>
          </div>
          <div>
            <span className="text-xs font-bold text-slate-900 block leading-tight">{bi('Student Digital QR Code', 'छात्र डिजिटल QR कोड')}</span>
            <span className="text-[10px] text-slate-500 font-mono">ID: {student.Student_ID}</span>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] bg-blue-100 text-blue-900 font-bold px-2 py-0.5 rounded-full border border-blue-200">
            {bi('Official QR', 'आधिकारिक QR')}
          </span>
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              className="text-[11px] px-2 py-0.5 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold border border-rose-200 flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
              title={bi('Remove/Hide Pass', 'यह पास हटाएं / छिपाएं')}
            >
              <i className="fa-solid fa-trash-can text-[10px]"></i>
              <span>{bi('Remove Pass', 'पास हटाएं')}</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-4">
        {/* QR Code Container */}
        <div
          onClick={onEnlarge}
          className="relative bg-white p-2.5 rounded-xl border-2 border-[#0c2340]/25 shadow-xs cursor-pointer hover:border-blue-800 transition-all group shrink-0"
          title={bi('Click to view full size', 'पूरे आकार में देखने हेतु क्लिक करें')}
        >
          {effectiveQrSrc ? (
            <img
              src={effectiveQrSrc || undefined}
              alt={`QR of ${student.Student_Name}`}
              className="w-28 h-28 object-contain rounded-md"
              onError={() => setImageError(true)}
            />
          ) : (
            <div className="w-28 h-28 flex items-center justify-center text-slate-400">
              <i className="fa-solid fa-spinner fa-spin text-xl"></i>
            </div>
          )}
          <span className="absolute bottom-1.5 right-1.5 bg-[#0c2340] text-amber-300 text-[9px] font-bold px-1.5 py-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity">
            <i className="fa-solid fa-expand mr-0.5"></i>{bi('Zoom', 'ज़ूम')}
          </span>
        </div>

        {/* QR Meta and Actions */}
        <div className="flex-1 text-center sm:text-left space-y-2">
          <p className="text-xs text-slate-600 leading-relaxed">
            {bi(
              <>Official QR badge for <strong className="text-slate-900">{student.Student_Name}</strong> (Class {classNameTitle || student.Class}). Scan with any smartphone or barcode reader to verify student credentials.</>,
              <><strong className="text-slate-900">{student.Student_Name}</strong> (कक्षा {classNameTitle || student.Class}) का आधिकारिक QR बैज। छात्र विवरण सत्यापित करने के लिए किसी भी स्मार्टफोन या स्कैनर से स्कैन करें।</>
            )}
          </p>

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
            <button
              type="button"
              onClick={handleDownloadQR}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-bold transition-colors shadow-2xs cursor-pointer"
              title={bi('Download QR code as PNG image', 'PNG इमेज के रूप में QR डाउनलोड करें')}
            >
              <i className="fa-solid fa-download text-[11px]"></i>
              <span>{bi('Download QR', 'QR डाउनलोड')}</span>
            </button>

            <button
              type="button"
              onClick={handlePrintCard}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-semibold transition-colors shadow-2xs cursor-pointer"
              title={bi('Print ID card with QR code', 'QR कोड सहित आईडी कार्ड प्रिंट करें')}
            >
              <i className="fa-solid fa-print text-[11px] text-slate-500"></i>
              <span>{bi('Print ID Pass', 'आईडी पास प्रिंट')}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyID}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-semibold transition-colors shadow-2xs cursor-pointer"
              title={bi('Copy Student ID', 'छात्र आईडी कॉपी करें')}
            >
              <i className={`fa-solid ${copied ? 'fa-check text-emerald-600' : 'fa-copy text-slate-400'} text-[11px]`}></i>
              <span>{copied ? bi('Copied!', 'कॉपी हो गया!') : bi('Copy ID', 'आईडी कॉपी')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// Homework Media Attachment components
interface HomeworkMediaAttachmentListProps {
  homework: Homework;
  onOpenMedia: (item: HomeworkMediaItem) => void;
  compact?: boolean;
}

export const HomeworkMediaAttachmentList: React.FC<HomeworkMediaAttachmentListProps> = ({
  homework,
  onOpenMedia,
  compact = false,
}) => {
  const mediaItems = useMemo(() => extractHomeworkMedia(homework), [homework]);

  if (mediaItems.length === 0) return null;

  return (
    <div className={`mt-3 pt-3 border-t border-slate-100 ${compact ? 'space-y-2' : 'space-y-2.5'}`}>
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5 uppercase tracking-wide">
          <i className="fa-solid fa-paperclip text-blue-900"></i>
          संलग्न सामग्री / Attachments ({mediaItems.length})
        </span>
        <span className="text-[10px] text-slate-600 font-medium">Click to view/zoom</span>
      </div>

      <div className={`grid ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'} gap-2`}>
        {mediaItems.map((item) => (
          <HomeworkMediaCard key={item.id} item={item} onOpen={() => onOpenMedia(item)} />
        ))}
      </div>
    </div>
  );
};

interface HomeworkMediaCardProps {
  item: HomeworkMediaItem;
  onOpen: () => void;
}

const HomeworkMediaCard: React.FC<HomeworkMediaCardProps> = ({ item, onOpen }) => {
  const [loadFailed, setLoadFailed] = useState<boolean>(false);

  if (item.type === 'pdf') {
    return (
      <div
        onClick={onOpen}
        className="group flex items-center justify-between p-2.5 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100/80 hover:border-rose-300 transition-all cursor-pointer shadow-2xs"
      >
        <div className="flex items-center gap-2.5 min-w-0 pr-2">
          <div className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center text-sm shadow-xs shrink-0 group-hover:scale-105 transition-transform">
            <i className="fa-solid fa-file-pdf"></i>
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-rose-950 truncate">{item.labelHindi}</p>
            <p className="text-[10px] text-rose-700 truncate">{item.fileName}</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpen();
            }}
            className="px-2.5 py-1 rounded-lg bg-white text-rose-700 hover:bg-rose-600 hover:text-white border border-rose-300 text-[11px] font-bold transition-all flex items-center gap-1 shadow-2xs cursor-pointer"
          >
            <i className="fa-solid fa-eye text-[10px]"></i>
            <span>PDF पढ़ें</span>
          </button>
          <a
            href={item.openUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="px-2 py-1 rounded-lg bg-rose-600 text-white hover:bg-rose-700 text-[11px] font-bold transition-all flex items-center gap-1 shadow-2xs"
            title="सीधे नए टैब / Google Drive में खोलें"
          >
            <i className="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
            <span className="hidden sm:inline">खोलें</span>
          </a>
        </div>
      </div>
    );
  }

  // Image Card
  return (
    <div
      onClick={onOpen}
      className="group flex items-center justify-between p-2.5 rounded-xl border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 hover:border-blue-300 transition-all cursor-pointer shadow-2xs"
    >
      <div className="flex items-center gap-2.5 min-w-0 pr-2">
        <div className="relative w-10 h-10 rounded-lg overflow-hidden border border-blue-300/80 bg-white shrink-0 flex items-center justify-center shadow-2xs">
          {!loadFailed && Boolean(item.url && item.url.trim()) ? (
            <img
              src={item.url || undefined}
              alt={item.title}
              className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-200"
              onError={() => setLoadFailed(true)}
              loading="lazy"
            />
          ) : (
            <i className="fa-solid fa-image text-blue-900 text-lg"></i>
          )}
          <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
            <i className="fa-solid fa-magnifying-glass-plus text-white text-xs"></i>
          </div>
        </div>
        <div className="min-w-0">
          <p className="text-xs font-bold text-blue-950 truncate">{item.labelHindi}</p>
          <p className="text-[10px] text-blue-700 truncate">{item.fileName}</p>
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
          className="px-2.5 py-1 rounded-lg bg-white text-blue-900 hover:bg-blue-900 hover:text-white border border-blue-300 text-[11px] font-bold transition-all flex items-center gap-1 shadow-2xs cursor-pointer"
        >
          <i className="fa-solid fa-expand text-[10px]"></i>
          <span>फ़ोटो देखें</span>
        </button>
        <a
          href={item.openUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="px-2 py-1 rounded-lg bg-[#0c2340] text-amber-300 hover:bg-blue-950 text-[11px] font-bold transition-all flex items-center gap-1 shadow-2xs"
          title="सीधे नए टैब / Google Drive में खोलें"
        >
          <i className="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
          <span className="text-[10px] sm:text-[11px]">खोलें</span>
        </a>
      </div>
    </div>
  );
};

type TabType = 'home' | 'parent' | 'teacher' | 'manager' | 'driver' | 'guard';

export interface InitialSessionData {
  parentLoggedIn: boolean;
  selectedStudent: Student | null;
  parentChildren: Student[];
  parentMobileInput: string;
  managerUser: SchoolUser | null;
  teacherUser: SchoolUser | null;
  driverUser: SchoolUser | null;
  guardUser: SchoolUser | null;
  initialTab: TabType;
}

export const getSingleInitialSession = (): InitialSessionData => {
  if (typeof window === 'undefined') {
    return {
      parentLoggedIn: false,
      selectedStudent: null,
      parentChildren: [],
      parentMobileInput: '',
      managerUser: null,
      teacherUser: null,
      driverUser: null,
      guardUser: null,
      initialTab: 'home',
    };
  }

  try {
    let savedTab = (localStorage.getItem('evs_active_tab') || 'home') as TabType;
    if (!['home', 'parent', 'teacher', 'manager', 'driver', 'guard'].includes(savedTab)) {
      savedTab = 'home';
    }

    // Check URL parameters for explicit portal requested (e.g. ?portal=parent or ?role=parent or ?tab=parent)
    try {
      if (typeof window !== 'undefined' && window.location?.search) {
        const params = new URLSearchParams(window.location.search);
        const queryRole = (params.get('portal') || params.get('role') || params.get('tab') || '').toLowerCase();
        if (['home', 'parent', 'teacher', 'manager', 'driver', 'guard'].includes(queryRole)) {
          savedTab = queryRole as TabType;
          localStorage.setItem('evs_active_tab', savedTab);
        }
      }
    } catch {}

    const hasParent = localStorage.getItem('evs_parent_logged_in') === 'true';
    let parentStudent: Student | null = null;
    let parentChildrenList: Student[] = [];
    let parentMobile = localStorage.getItem('evs_parent_mobile_input') || '';
    if (hasParent) {
      try {
        const s = localStorage.getItem('evs_parent_selected_student');
        if (s) parentStudent = JSON.parse(s);
        const c = localStorage.getItem('evs_parent_children');
        if (c) parentChildrenList = JSON.parse(c);
      } catch {}
    }

    let manager: SchoolUser | null = null;
    const mStr = localStorage.getItem('evs_manager_user');
    if (mStr) {
      try {
        const parsedM = JSON.parse(mStr);
        if (parsedM) manager = { ...parsedM, Password: '' };
      } catch {}
    }

    let teacher: SchoolUser | null = null;
    const tStr = localStorage.getItem('evs_teacher_user');
    if (tStr) {
      try {
        const parsedT = JSON.parse(tStr);
        if (parsedT) teacher = { ...parsedT, Password: '' };
      } catch {}
    }

    let driver: SchoolUser | null = null;
    const dStr = localStorage.getItem('evs_logged_driver');
    if (dStr) {
      try {
        const parsedD = JSON.parse(dStr);
        if (parsedD) driver = { ...parsedD, Password: '' };
      } catch {}
    }

    let guard: SchoolUser | null = null;
    const gStr = localStorage.getItem('evs_guard_user');
    if (gStr) {
      try {
        const parsedG = JSON.parse(gStr);
        if (parsedG) guard = { ...parsedG, Password: '' };
      } catch {}
    }

    const finalParent = hasParent && !!parentStudent;

    return {
      parentLoggedIn: finalParent,
      selectedStudent: finalParent ? parentStudent : null,
      parentChildren: finalParent ? parentChildrenList : [],
      parentMobileInput: finalParent ? parentMobile : (localStorage.getItem('evs_parent_mobile_input') || ''),
      managerUser: manager,
      teacherUser: teacher,
      driverUser: driver,
      guardUser: guard,
      initialTab: savedTab,
    };
  } catch (e) {
    console.warn('Error reading single initial session:', e);
    return {
      parentLoggedIn: false,
      selectedStudent: null,
      parentChildren: [],
      parentMobileInput: '',
      managerUser: null,
      teacherUser: null,
      driverUser: null,
      guardUser: null,
      initialTab: 'home',
    };
  }
};

export default function App() {
  const schoolCfg = useSchoolConfig();
  const { license, loadingLicense, refreshLicense } = useSchoolLicense();
  const [upgradeModalModule, setUpgradeModalModule] = useState<ModuleFeatureKey | null>(null);
  const initialSession = useMemo(() => getSingleInitialSession(), []);

  // Global Language State (reactive across entire app + remembers user choice + school default)
  const { lang: currentLang, toggleLang: handleToggleLanguage, t } = useLanguage();

  const [activeTab, setActiveTab] = useState<TabType>(initialSession.initialTab);

  // Sync dynamic school branding from server and apply <title>/meta tags on launch
  useEffect(() => {
    applyDocumentBranding(getSchoolConfig());
    syncSchoolConfigFromServer().catch(() => {});
  }, []);

  // Persist activeTab so when user re-opens the app or browser, it opens exactly where they were
  useEffect(() => {
    try {
      localStorage.setItem('evs_active_tab', activeTab);
    } catch {}
  }, [activeTab]);

  // Immediate pre-warming of GPS location (server location sync runs only on initial seed / GitHub update / manual sync)
  useEffect(() => {
    initGeolocationPrewarmer();
  }, []);

  // LocalStorage cached initial states (0.1s instant render)
  const [students, setStudents] = useState<Student[]>(() => getCachedData<Student[]>(CACHE_KEY_STUDENTS, []));
  const [homeworkList, setHomeworkList] = useState<Homework[]>(() => getCachedData<Homework[]>(CACHE_KEY_HOMEWORK, []));
  const [loadingStudents, setLoadingStudents] = useState<boolean>(() => {
    try {
      const cached = localStorage.getItem(CACHE_KEY_STUDENTS);
      const ts = localStorage.getItem(CACHE_KEY_TIMESTAMP);
      return !cached && !ts;
    } catch {
      return false;
    }
  });
  const [loadingHomework, setLoadingHomework] = useState<boolean>(() => {
    try {
      const cached = localStorage.getItem(CACHE_KEY_HOMEWORK);
      const ts = localStorage.getItem(CACHE_KEY_TIMESTAMP);
      return !cached && !ts;
    } catch {
      return false;
    }
  });
  const [apiError, setApiError] = useState<string | null>(null);

  // Dynamic Class mapping state
  const [classMap, setClassMap] = useState<Record<string, string>>(() => getCachedData<Record<string, string>>(CACHE_KEY_CLASSES, DEFAULT_CLASS_MAP));
  // Fee Collection balance amounts by Student ID (lowercase)
  const [feeBalances, setFeeBalances] = useState<Record<string, number>>(() => getCachedData<Record<string, number>>(CACHE_KEY_FEES_BALANCES, {}));
  const [feeRecords, setFeeRecords] = useState<FeeCollectionRecord[]>(() => getCachedData<FeeCollectionRecord[]>(CACHE_KEY_FEES_RECORDS, []));
  const feeRecordsRef = useRef<FeeCollectionRecord[]>(feeRecords);
  useEffect(() => {
    feeRecordsRef.current = feeRecords;
  }, [feeRecords]);
  const [loadingFees, setLoadingFees] = useState<boolean>(false);
  const [waiverVersion, setWaiverVersion] = useState<number>(0);

  useEffect(() => {
    const handleWaiverUpdated = () => setWaiverVersion((v) => v + 1);
    window.addEventListener(FREE_STUDENTS_UPDATED_EVENT, handleWaiverUpdated);
    window.addEventListener(FEE_MASTER_UPDATED_EVENT, handleWaiverUpdated);
    return () => {
      window.removeEventListener(FREE_STUDENTS_UPDATED_EVENT, handleWaiverUpdated);
      window.removeEventListener(FEE_MASTER_UPDATED_EVENT, handleWaiverUpdated);
    };
  }, []);

  // Background Sync & Caching States
  const [isBackgroundSyncing, setIsBackgroundSyncing] = useState<boolean>(false);
  const [lastSyncTimestamp, setLastSyncTimestamp] = useState<number>(() => {
    try {
      const val = localStorage.getItem(CACHE_KEY_TIMESTAMP);
      return val ? parseInt(val, 10) || 0 : 0;
    } catch {
      return 0;
    }
  });
  const [syncToastMessage, setSyncToastMessage] = useState<string | null>(null);

  // Parent Portal State (persisted so parents stay on their child's portal on refresh)
  const [parentMobileInput, setParentMobileInput] = useState<string>(initialSession.parentMobileInput);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(initialSession.selectedStudent);
  const [parentChildren, setParentChildren] = useState<Student[]>(initialSession.parentChildren);
  const [parentLoggedIn, setParentLoggedIn] = useState<boolean>(initialSession.parentLoggedIn);
  const [homeSelectedRole, setHomeSelectedRole] = useState<'parent' | 'teacher' | 'manager' | 'driver' | 'guard'>('parent');

  // Hybrid Gate Pass + OTP States
  const [gatePassConfig, setGatePassConfig] = useState<GatePassConfig>(() => loadLocalGatePassConfig());
  const [gatePassesList, setGatePassesList] = useState<GatePassRecord[]>([]);
  const [gatePassRefreshing, setGatePassRefreshing] = useState<boolean>(false);

  const refreshGatePasses = async (forceRefresh = false) => {
    setGatePassRefreshing(true);
    try {
      const res = await fetchGatePasses({ forceRefresh });
      if (res.config) setGatePassConfig(res.config);
      if (res.ok) setGatePassesList(res.passes);
    } finally {
      setGatePassRefreshing(false);
    }
  };

  // PWA & Mobile App Installation States (beforeinstallprompt + appinstalled + standalone)
  const [showInstallModal, setShowInstallModal] = useState<boolean>(false);
  const [parentAppQrModalOpen, setParentAppQrModalOpen] = useState<boolean>(false);
  const {
    canPromptInstall,
    isStandalone: isStandaloneApp,
    isInstalled: isAppInstalled,
    isIOS: isIOSDevice,
    isInAppBrowser,
    justInstalledToast,
    dismissInstalledToast,
    triggerInstall,
  } = usePWAInstall();

  const handleInstallAppClick = async () => {
    if (canPromptInstall) {
      const outcome = await triggerInstall();
      if (outcome === 'unavailable') {
        setShowInstallModal(true);
      }
      return;
    }
    setShowInstallModal(true);
  };

  // Sync parent login session to localStorage
  useEffect(() => {
    try {
      if (parentLoggedIn) {
        localStorage.setItem('evs_parent_logged_in', 'true');
        if (selectedStudent) {
          localStorage.setItem('evs_parent_selected_student', JSON.stringify(selectedStudent));
        }
        if (parentChildren.length > 0) {
          localStorage.setItem('evs_parent_children', JSON.stringify(parentChildren));
        }
        if (parentMobileInput) {
          localStorage.setItem('evs_parent_mobile_input', parentMobileInput);
        }
      } else {
        localStorage.removeItem('evs_parent_logged_in');
        localStorage.removeItem('evs_parent_selected_student');
        localStorage.removeItem('evs_parent_children');
        localStorage.removeItem('evs_parent_mobile_input');
      }
    } catch {}
  }, [parentLoggedIn, selectedStudent, parentChildren, parentMobileInput]);

  // Keep cached Parent Portal selectedStudent & parentChildren synchronized with fresh Students sheet data
  useEffect(() => {
    if (!parentLoggedIn || students.length === 0) return;

    const byId = new Map<string, Student>();
    students.forEach((s) => {
      const id = normalizeStudentId(s.Student_ID);
      if (id) byId.set(id, s);
    });

    const primaryTarget = selectedStudent || parentChildren[0] || null;
    if (!primaryTarget) return;

    const freshPrimary = byId.get(normalizeStudentId(primaryTarget.Student_ID)) || primaryTarget;
    const autoSiblings = findSiblingsForStudent(students, freshPrimary);

    // Preserve any manually linked siblings as well as newly detected mobile siblings
    const mergedMap = new Map<string, Student>();
    parentChildren.forEach((c) => {
      const id = normalizeStudentId(c.Student_ID);
      if (id) mergedMap.set(id, byId.get(id) || c);
    });
    autoSiblings.forEach((c) => {
      const id = normalizeStudentId(c.Student_ID);
      if (id) mergedMap.set(id, byId.get(id) || c);
    });
    const nextChildren = Array.from(mergedMap.values());

    if (selectedStudent) {
      const updatedSel = byId.get(normalizeStudentId(selectedStudent.Student_ID));
      if (updatedSel && JSON.stringify(updatedSel) !== JSON.stringify(selectedStudent)) {
        setSelectedStudent(updatedSel);
      }
    }

    if (
      nextChildren.length > 0 &&
      (nextChildren.length !== parentChildren.length ||
        JSON.stringify(nextChildren) !== JSON.stringify(parentChildren))
    ) {
      setParentChildren(nextChildren);
    }
  }, [students, parentLoggedIn]);

  const [parentSearchAttempted, setParentSearchAttempted] = useState<boolean>(false);
  const [parentLoginSubmitting, setParentLoginSubmitting] = useState<boolean>(false);
  const [manualLinkOpen, setManualLinkOpen] = useState<boolean>(false);
  const [manualLinkInput, setManualLinkInput] = useState<string>('');
  const [manualLinkError, setManualLinkError] = useState<string | null>(null);
  const [manualLinkSuccess, setManualLinkSuccess] = useState<string | null>(null);
  const [hwFilterType, setHwFilterType] = useState<'all' | 'class' | 'student'>('all');
  const [hwDaysFilter, setHwDaysFilter] = useState<'latest' | 'all'>('latest');
  const [parentActiveSection, setParentActiveSection] = useState<ParentSectionId>('overview');
  const [isParentMenuOpen, setIsParentMenuOpen] = useState<boolean>(false);
  const [trackerStatusFilter, setTrackerStatusFilter] = useState<'all' | 'completed' | 'incompleted'>('all');

  // AI Daily Greeting & Activity Summary for Parent Portal
  const [aiGreeting, setAiGreeting] = useState<string>('');
  const [aiGreetingLoading, setAiGreetingLoading] = useState<boolean>(false);
  const [isAiGenerated, setIsAiGenerated] = useState<boolean>(false);
  const greetingCacheRef = useRef<Record<string, string>>({});

  // Custom student photos persisted in localStorage
  const [customPhotos, setCustomPhotos] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem('evs_student_photos');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const photoFileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [uploadingForStudentId, setUploadingForStudentId] = useState<string | null>(null);

  const saveStudentPhoto = (studentId: string, photoUrl: string) => {
    const sId = String(studentId || '').trim().toLowerCase();
    if (!sId) return;
    setCustomPhotos((prev) => {
      const updated = { ...prev };
      const cleanUrl = String(photoUrl || '').trim();
      if (cleanUrl) {
        updated[sId] = cleanUrl;
      } else {
        delete updated[sId];
      }
      try {
        localStorage.setItem('evs_student_photos', JSON.stringify(updated));
      } catch (e) {
        console.warn('Could not save photo to localStorage', e);
      }
      return updated;
    });
  };

  const handleTriggerPhotoUpload = (studentId: string) => {
    setUploadingForStudentId(studentId);
    if (photoFileInputRef.current) {
      photoFileInputRef.current.value = '';
      photoFileInputRef.current.click();
    }
  };

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetId = uploadingForStudentId;
    if (!file || !targetId) return;

    try {
      const matchedStudent = students.find(
        (st) => String(st.Student_ID || '').trim().toLowerCase() === targetId.trim().toLowerCase()
      );
      const compressed = await compressStudentPhotoForUpload(file);
      // Show compact thumbnail immediately
      saveStudentPhoto(targetId, compressed.compactDataUrl);

      const uploadRes = await uploadStudentPhotoToDrive({
        compressed,
        studentId: targetId,
        studentName: matchedStudent?.Student_Name || '',
        appsScriptUrl: getEffectiveApiUrl(),
      });

      saveStudentPhoto(targetId, uploadRes.url);

      if (matchedStudent) {
        const updatedStudent: Student = {
          ...matchedStudent,
          Student_Photo: uploadRes.url,
        };
        setStudents((prev) => {
          const next = prev.map((st) =>
            String(st.Student_ID || '').trim().toLowerCase() === targetId.trim().toLowerCase()
              ? updatedStudent
              : st
          );
          saveToPhoneMemory(CACHE_KEY_STUDENTS, next);
          return next;
        });
        syncStudentToSheet(updatedStudent).catch(() => {});
      }
    } catch (err) {
      console.warn('Inline photo compression/upload error:', err);
    }
  };

  const getStudentPhoto = (student: Student | null | undefined): string => {
    if (!student) return '';
    const sId = String(student.Student_ID || '').trim().toLowerCase();
    const sName = String(student.Student_Name || '').trim().toLowerCase();

    // 1. User/School uploaded custom photo from localStorage
    if (sId && customPhotos[sId]) {
      return customPhotos[sId];
    }
    // 2. Photo from Google Sheets record ("Photo" column or "Student_Photo" column)
    const sheetPhoto =
      (student as any).Photo ||
      student.Student_Photo ||
      (student as any).photo ||
      (student as any).student_photo ||
      (student as any).Photo_URL;
    if (sheetPhoto && String(sheetPhoto).trim()) {
      return formatImageUrl(sheetPhoto);
    }
    // 3. Realistic school portraits fallback
    if (sId === '57dd106d' || sName.includes('farah')) {
      return studentFarahPhoto;
    }
    if (sId === 'dfe3be96' || sName.includes('namra')) {
      return studentNamraPhoto;
    }
    return '';
  };

  // Media Viewer Lightbox State (for Photos and PDFs)
  const [activeMediaModal, setActiveMediaModal] = useState<HomeworkMediaItem | null>(null);
  const [mediaZoom, setMediaZoom] = useState<number>(1);
  const [mediaRotation, setMediaRotation] = useState<number>(0);

  // Homework Tracker State (from Google Sheet: Homework_Tracker)
  const [hwTrackerList, setHwTrackerList] = useState<HomeworkTrackerRecord[]>(() => getCachedData<HomeworkTrackerRecord[]>(CACHE_KEY_HW_TRACKER, []));
  const [loadingHwTracker, setLoadingHwTracker] = useState<boolean>(false);

  // Student Behavior State (from Google Sheet: Student_Behavior)
  const [behaviorList, setBehaviorList] = useState<StudentBehaviorRecord[]>(() => getCachedData<StudentBehaviorRecord[]>(CACHE_KEY_BEHAVIOR, []));
  const [loadingBehavior, setLoadingBehavior] = useState<boolean>(false);
  const [behaviorFilterDate, setBehaviorFilterDate] = useState<string>('all');
  const [copiedBehaviorReport, setCopiedBehaviorReport] = useState<string | null>(null);
  const [behaviorViewMode, setBehaviorViewMode] = useState<'cards' | 'table'>('cards');
  const [showAttendanceChart, setShowAttendanceChart] = useState<boolean>(false);

  // Digital Report Card State (Weekly Subject Tests + Quarterly/Half-Yearly/Annual Exam Marks + Remarks)
  const [weeklyTestsList, setWeeklyTestsList] = useState<WeeklyTestRecord[]>(() => {
    try {
      const raw = localStorage.getItem('evs_weekly_subject_tests_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });
  const [examMarksList, setExamMarksList] = useState<ExamMarkRecord[]>(() => loadLocalExamMarks());
  const [reportCardMetaMap, setReportCardMetaMap] = useState<Record<string, ReportCardRemarkRecord>>(() => loadLocalReportCardMeta());
  const [reportCardWorkflow, setReportCardWorkflow] = useState<ReportCardWorkflowSnapshot>(() => loadLocalReportCardWorkflow());
  const [hallPassConfig, setHallPassConfig] = useState<HallPassConfig>(() => loadLocalHallPassConfig());
  const [parentReviewsList, setParentReviewsList] = useState<ParentReviewRecord[]>(() => loadLocalParentReviews());
  const [feePromises, setFeePromises] = useState<FeePromiseRecord[]>(() => loadLocalFeePromises());
  const [feeRecoverySnapshot, setFeeRecoverySnapshot] = useState<FeeRecoverySnapshot>(() => loadLocalFeeRecoverySnapshot());
  const [savingStaffRecoveryKey, setSavingStaffRecoveryKey] = useState<string | null>(null);
  const [upiPrefillState, setUpiPrefillState] = useState<{ amount: number | null; epoch: number }>({
    amount: null,
    epoch: 0,
  });

  const [isFullAppReloading, setIsFullAppReloading] = useState<boolean>(false);
  const loadedModulesRef = useRef({
    reportCard: false,
    hallPass: false,
    parentReviews: false,
    qrAccess: false,
  });

  const refreshParentReviews = async (forceRefresh = false) => {
    if (!forceRefresh && loadedModulesRef.current.parentReviews && parentReviewsList.length > 0) {
      return;
    }
    try {
      const list = await fetchParentReviewsFromServer(forceRefresh);
      setParentReviewsList(list);
      loadedModulesRef.current.parentReviews = true;
    } catch {}
  };

  const ensureHallPassConfigLoaded = async (forceRefresh = false) => {
    if (!forceRefresh && loadedModulesRef.current.hallPass) {
      return hallPassConfig;
    }
    try {
      const fresh = await fetchHallPassConfigFromServer(forceRefresh);
      if (fresh) {
        setHallPassConfig(fresh);
        loadedModulesRef.current.hallPass = true;
      }
      return fresh;
    } catch {
      return null;
    }
  };

  const fetchReportCardAllData = async (forceRefresh = false) => {
    if (!forceRefresh && loadedModulesRef.current.reportCard) {
      return;
    }
    try {
      const activeUrl = getEffectiveApiUrl();
      const [wtRes, emRes, rcRes, wfRes, hpRes] = await Promise.allSettled([
        fetch(`/api/weekly-tests${forceRefresh ? '?refresh=1' : ''}`, {
          headers: { 'x-apps-script-url': activeUrl },
          cache: 'no-store',
        }).then((r) => (r.ok && r.headers.get('content-type')?.includes('application/json') ? r.json() : null)),
        fetchExamMarksFromServer(forceRefresh),
        fetchReportCardMetaFromServer(forceRefresh),
        fetchReportCardWorkflowFromServer(forceRefresh),
        fetchHallPassConfigFromServer(forceRefresh),
      ]);

      if (wtRes.status === 'fulfilled' && Array.isArray(wtRes.value)) {
        setWeeklyTestsList(wtRes.value);
        saveToPhoneMemory('evs_weekly_subject_tests_v1', wtRes.value);
      }
      if (emRes.status === 'fulfilled' && Array.isArray(emRes.value)) {
        setExamMarksList(emRes.value);
      }
      if (rcRes.status === 'fulfilled' && rcRes.value && typeof rcRes.value === 'object') {
        setReportCardMetaMap(rcRes.value);
      }
      if (wfRes.status === 'fulfilled' && wfRes.value && typeof wfRes.value === 'object') {
        setReportCardWorkflow(wfRes.value);
        if (typeof wfRes.value.accessConfig?.allowTeacherQrAttendance === 'boolean') {
          const qrAllowed = Boolean(wfRes.value.accessConfig.allowTeacherQrAttendance);
          setTeacherQrAttendanceAllowed((prev) => (prev === qrAllowed ? prev : qrAllowed));
          try {
            localStorage.setItem('evs_teacher_qr_attendance_allowed', qrAllowed ? 'true' : 'false');
          } catch {}
        }
      }
      if (hpRes.status === 'fulfilled' && hpRes.value && typeof hpRes.value === 'object') {
        setHallPassConfig(hpRes.value);
        loadedModulesRef.current.hallPass = true;
      }
      loadedModulesRef.current.reportCard = true;
    } catch {}
  };

  useEffect(() => {
    const unsub = subscribeReportCardUpdates(() => {
      try {
        const rawWt = localStorage.getItem('evs_weekly_subject_tests_v1');
        if (rawWt) {
          const parsedWt = JSON.parse(rawWt);
          if (Array.isArray(parsedWt)) setWeeklyTestsList(parsedWt);
        }
      } catch {}
      setExamMarksList(loadLocalExamMarks());
      setReportCardMetaMap(loadLocalReportCardMeta());
      const wf = loadLocalReportCardWorkflow();
      setReportCardWorkflow(wf);
      if (typeof wf?.accessConfig?.allowTeacherQrAttendance === 'boolean') {
        const qrAllowed = Boolean(wf.accessConfig.allowTeacherQrAttendance);
        setTeacherQrAttendanceAllowed((prev) => (prev === qrAllowed ? prev : qrAllowed));
        try {
          localStorage.setItem('evs_teacher_qr_attendance_allowed', qrAllowed ? 'true' : 'false');
        } catch {}
      }
    });
    return () => {
      unsub();
    };
  }, []);

  // Teacher Dashboard State
  const [hwDate, setHwDate] = useState<string>(getLocalDateYMD());
  const [hwClass, setHwClass] = useState<string>('C12');
  const [hwSubject, setHwSubject] = useState<string>('Mathematics');
  const [hwDetail, setHwDetail] = useState<string>('');
  const [hwSubmitting, setHwSubmitting] = useState<boolean>(false);
  const [hwSuccessMessage, setHwSuccessMessage] = useState<string | null>(null);
  const [hwErrorMessage, setHwErrorMessage] = useState<string | null>(null);

  // Users Sheet & Manager Authentication State
  const [usersList, setUsersList] = useState<SchoolUser[]>(() => getCachedData<SchoolUser[]>(CACHE_KEY_USERS, []));
  const [loadingUsers, setLoadingUsers] = useState<boolean>(false);
  const [managerUser, setManagerUser] = useState<SchoolUser | null>(initialSession.managerUser);
  const [managerLoginInput, setManagerLoginInput] = useState<string>('');
  const [managerPasswordInput, setManagerPasswordInput] = useState<string>('');
  const [managerLoginError, setManagerLoginError] = useState<string | null>(null);
  const [managerLoginSubmitting, setManagerLoginSubmitting] = useState<boolean>(false);
  const [showManagerPassword, setShowManagerPassword] = useState<boolean>(false);
  const [staffSearchTerm, setStaffSearchTerm] = useState<string>('');
  const [staffRoleFilter, setStaffRoleFilter] = useState<string>('all');
  const [managerFeeSearchTerm, setManagerFeeSearchTerm] = useState<string>('');

  // Selected/Active Teacher for Homework Upload
  const [activeTeacherName, setActiveTeacherName] = useState<string>('Mh salik');

  // Teacher Authentication & Dashboard State (Requires login from Users sheet)
  const [teacherUser, setTeacherUser] = useState<SchoolUser | null>(initialSession.teacherUser);

  // Dynamically resolved assigned class(es) for currently logged-in teacher
  const activeTeacherAssignedClass = useMemo(() => {
    if (!teacherUser) return '';
    const myId = String(teacherUser.User_ID || '').trim().toLowerCase();
    const myUsername = String(teacherUser.Username || '').trim().toLowerCase();
    const myName = String(teacherUser.Name || '').trim().toLowerCase();
    const myMobile = String(teacherUser.Mobile_number || '').replace(/\D/g, '');

    // 1. Look up live record in usersList
    const uMatch = usersList.find((u) => {
      const uId = String(u.User_ID || '').trim().toLowerCase();
      const uUser = String(u.Username || '').trim().toLowerCase();
      const uName = String(u.Name || '').trim().toLowerCase();
      const uMob = String(u.Mobile_number || '').replace(/\D/g, '');
      return (
        (myId && uId === myId) ||
        (myUsername && uUser === myUsername) ||
        (myName && (uName === myName || uName.includes(myName) || myName.includes(uName))) ||
        (myMobile && myMobile.length >= 10 && uMob.endsWith(myMobile.slice(-10)))
      );
    });
    if (uMatch?.Assigned_Class && String(uMatch.Assigned_Class).trim()) {
      return String(uMatch.Assigned_Class).trim();
    }

    // 2. Direct teacherUser property
    if (teacherUser.Assigned_Class && String(teacherUser.Assigned_Class).trim()) {
      return String(teacherUser.Assigned_Class).trim();
    }

    // 3. Check custom assignments from localStorage
    try {
      const saved = localStorage.getItem('evs_custom_teacher_class_assignments');
      if (saved) {
        const m = JSON.parse(saved);
        const hit =
          m[teacherUser.User_ID] ||
          m[myId] ||
          m[teacherUser.Username || ''] ||
          m[myUsername] ||
          m[teacherUser.Name || ''] ||
          m[myName];
        if (hit && String(hit).trim()) return String(hit).trim();
      }
    } catch {}

    return '';
  }, [teacherUser, usersList]);

  // Keep teacherUser state and localStorage in sync whenever assigned class changes
  useEffect(() => {
    if (teacherUser && activeTeacherAssignedClass && teacherUser.Assigned_Class !== activeTeacherAssignedClass) {
      setTeacherUser((prev) => {
        if (!prev) return prev;
        const upd = { ...prev, Assigned_Class: activeTeacherAssignedClass };
        try {
          localStorage.setItem('evs_teacher_user', JSON.stringify(upd));
        } catch {}
        return upd;
      });
    }
  }, [activeTeacherAssignedClass, teacherUser]);

  // Driver Authentication State (from Users sheet / Bus tracking)
  const [driverUser, setDriverUser] = useState<SchoolUser | null>(initialSession.driverUser);
  // Guard / Gatekeeper Authentication State
  const [guardUser, setGuardUser] = useState<SchoolUser | null>(initialSession.guardUser);
  const [guardLoginInput, setGuardLoginInput] = useState<string>('');
  const [guardPasswordInput, setGuardPasswordInput] = useState<string>('');
  const [guardLoginError, setGuardLoginError] = useState<string | null>(null);
  const [guardLoginSubmitting, setGuardLoginSubmitting] = useState<boolean>(false);

  const [driverMagicBusId, setDriverMagicBusId] = useState<string | undefined>(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('bus');
      return p ? p.trim() : undefined;
    } catch {
      return undefined;
    }
  });
  const [driverAutoTrackFromLink, setDriverAutoTrackFromLink] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('autoTrack') === '1' || params.get('autoTrack') === 'true';
    } catch {
      return false;
    }
  });
  const magicDriverAttemptedRef = useRef<boolean>(false);

  // 1-Click Magic Link Auto-Login ONLY for registered authorized drivers in Users sheet
  useEffect(() => {
    if (magicDriverAttemptedRef.current || usersList.length === 0) return;
    try {
      if (typeof window === 'undefined' || !window.location?.search) return;
      const params = new URLSearchParams(window.location.search);
      const qPortal = (params.get('portal') || params.get('role') || params.get('tab') || '').toLowerCase();
      const qPhone = (params.get('driverPhone') || params.get('driver') || '').replace(/\D/g, '').slice(-10);
      const qBus = (params.get('bus') || '').trim();
      const qAuto = params.get('autoTrack') === '1' || params.get('autoTrack') === 'true';

      if (qPortal === 'driver' && qPhone) {
        const matched = usersList.find((u) => {
          const uMobile = String(u.Mobile_number || '').replace(/\D/g, '').slice(-10);
          const isDriverRole =
            String(u.Designation || '').trim().toLowerCase() === 'driver' ||
            String(u.Name || '').trim().toLowerCase().includes('amjad');
          return isDriverRole && uMobile === qPhone;
        });

        if (matched) {
          magicDriverAttemptedRef.current = true;
          if (qBus) setDriverMagicBusId(qBus);
          if (qAuto) setDriverAutoTrackFromLink(true);
          purgeAllSessionsExcept('driver');
          setDriverUser(matched);
          setActiveTab('driver');
          try {
            localStorage.setItem('evs_logged_driver', JSON.stringify(matched));
            localStorage.setItem('evs_active_tab', 'driver');
          } catch {}
        }
      }
    } catch {}
  }, [usersList]);

  // Modal prompt when a user tries to access a different role while an active session exists
  const [roleSwitchModal, setRoleSwitchModal] = useState<{ targetRole: TabType; targetLabel: string } | null>(null);

  // Centralized Single-Active-Session descriptor
  const activeSession = useMemo(() => {
    if (managerUser) {
      return {
        role: 'manager' as const,
        labelHindi: 'स्कूल प्रबंधक (Manager)',
        name: managerUser.Name || 'Manager',
        userId: managerUser.User_ID,
      };
    }
    if (teacherUser) {
      return {
        role: 'teacher' as const,
        labelHindi: 'स्कूल शिक्षक (Teacher)',
        name: teacherUser.Name || 'Teacher',
        userId: teacherUser.User_ID,
      };
    }
    if (parentLoggedIn && selectedStudent) {
      return {
        role: 'parent' as const,
        labelHindi: 'अभिभावक (Parent)',
        name: selectedStudent.Student_Name,
        childId: selectedStudent.Student_ID,
      };
    }
    if (driverUser) {
      return {
        role: 'driver' as const,
        labelHindi: 'वैन ड्राइवर (Driver)',
        name: driverUser.Name || 'Driver',
        userId: driverUser.User_ID,
      };
    }
    if (guardUser) {
      return {
        role: 'guard' as const,
        labelHindi: 'स्कूल गार्ड (Guard)',
        name: guardUser.Name || 'Guard',
        userId: guardUser.User_ID,
      };
    }
    return null;
  }, [managerUser, teacherUser, parentLoggedIn, selectedStudent, driverUser, guardUser]);

  // Enforce single-session login across the entire device
  const purgeAllSessionsExcept = (roleKeep: 'parent' | 'manager' | 'teacher' | 'driver' | 'guard' | 'none') => {
    try {
      if (roleKeep !== 'parent') {
        setParentLoggedIn(false);
        setSelectedStudent(null);
        setParentChildren([]);
        setParentMobileInput('');
        setParentSearchAttempted(false);
        localStorage.removeItem('evs_parent_logged_in');
        localStorage.removeItem('evs_parent_selected_student');
        localStorage.removeItem('evs_parent_children');
        localStorage.removeItem('evs_parent_mobile');
        localStorage.removeItem('evs_parent_mobile_input');
      }
      if (roleKeep !== 'manager') {
        setManagerUser(null);
        setManagerLoginInput('');
        setManagerPasswordInput('');
        setManagerLoginError(null);
        localStorage.removeItem('evs_manager_user');
      }
      if (roleKeep !== 'teacher') {
        setTeacherUser(null);
        setTeacherLoginInput('');
        setTeacherPasswordInput('');
        setTeacherLoginError(null);
        localStorage.removeItem('evs_teacher_user');
      }
      if (roleKeep !== 'driver') {
        setDriverUser(null);
        localStorage.removeItem('evs_logged_driver');
      }
      if (roleKeep !== 'guard') {
        setGuardUser(null);
        setGuardLoginInput('');
        setGuardPasswordInput('');
        setGuardLoginError(null);
        localStorage.removeItem('evs_guard_user');
      }
      if (roleKeep === 'none') {
        setStoredStaffToken('');
        fetch('/api/auth/logout', {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        }).catch(() => {});
      }
    } catch (e) {
      console.warn('Error purging sessions:', e);
    }
  };

  // Allow seamless role navigation: users can freely switch between portals (Parent, Teacher, Manager, Driver, Home)
  const [teacherLoginInput, setTeacherLoginInput] = useState<string>('');
  const [teacherPasswordInput, setTeacherPasswordInput] = useState<string>('');
  const [teacherLoginError, setTeacherLoginError] = useState<string | null>(null);
  const [teacherLoginSubmitting, setTeacherLoginSubmitting] = useState<boolean>(false);
  const [showTeacherPassword, setShowTeacherPassword] = useState<boolean>(false);
  const [teacherPortalTab, setTeacherPortalTab] = useState<TeacherTabId>(() => {
    try {
      const saved = localStorage.getItem('evs_teacher_portal_tab');
      if (
        saved &&
        [
          'home',
          'assignments',
          'upload',
          'tracker',
          'submissions',
          'notices',
          'student_attendance',
          'behavior',
          'staff_attendance',
          'performance',
          'syllabus',
          'weekly_tests',
          'report_card',
          'seating_plan',
          'timetable',
          'fee_recovery',
          'student_progress',
        ].includes(saved)
      ) {
        return saved as TeacherTabId;
      }
    } catch {}
    return 'home';
  });
  const [timetableInitialMode, setTimetableInitialMode] = useState<'my_schedule' | 'submit_periods'>('my_schedule');
  const [academicsInitialSubTab, setAcademicsInitialSubTab] = useState<
    'master' | 'timetable' | 'my_teaching' | 'proposals'
  >('timetable');
  const [isTeacherMenuOpen, setIsTeacherMenuOpen] = useState<boolean>(false);

  // Staff Attendance States (School QR Code scanning & presence records)
  const [staffAttendanceList, setStaffAttendanceList] = useState<StaffAttendanceRecord[]>(() =>
    getCachedData<StaffAttendanceRecord[]>(CACHE_KEY_STAFF_ATTENDANCE, [])
  );
  const [loadingStaffAttendance, setLoadingStaffAttendance] = useState<boolean>(false);
  const [isStaffAttendanceScannerOpen, setIsStaffAttendanceScannerOpen] = useState<boolean>(false);
  const [isSchoolQrModalOpen, setIsSchoolQrModalOpen] = useState<boolean>(false);

  const [isRefreshingTeacherPortal, setIsRefreshingTeacherPortal] = useState<boolean>(false);
  const [behaviorDateFilter, setBehaviorDateFilter] = useState<string>('');
  const [behaviorClassFilter, setBehaviorClassFilter] = useState<string>('all');
  const [behaviorSearch, setBehaviorSearch] = useState<string>('');

  // Teacher Exam Room Duty (Morning Seating Assignment + Room Dispatch Sync)
  const [teacherSeatingSnapshot, setTeacherSeatingSnapshot] = useState<ExamSeatingSnapshot | null>(null);
  const [teacherSeatingHistory, setTeacherSeatingHistory] = useState<ExamSeatingHistoryEntry[]>([]);

  const refreshTeacherSeatingDuty = async (forceRefresh = false) => {
    try {
      const [snap, histRes] = await Promise.all([
        fetchExamSeatingPlanSnapshot(forceRefresh),
        fetchExamSeatingHistory(forceRefresh),
      ]);
      if (snap) setTeacherSeatingSnapshot(snap);
      if (histRes?.entries) setTeacherSeatingHistory(histRes.entries);
    } catch {}
  };

  useEffect(() => {
    if (activeTab === 'teacher' && teacherUser) {
      refreshTeacherSeatingDuty(false);
    }
  }, [activeTab, teacherUser?.User_ID]);

  useEffect(() => {
    try {
      localStorage.setItem('evs_teacher_portal_tab', teacherPortalTab);
    } catch {}
  }, [teacherPortalTab]);
  const [teacherTrackerSearch, setTeacherTrackerSearch] = useState<string>('');
  const [teacherTrackerClassFilter, setTeacherTrackerClassFilter] = useState<string>('all');
  const [teacherTrackerStatusFilter, setTeacherTrackerStatusFilter] = useState<'all' | 'Completed' | 'Incompleted'>('all');
  const [teacherTrackerViewMode, setTeacherTrackerViewMode] = useState<'by_homework' | 'all_records'>('by_homework');
  const [teacherSubmissionsFilter, setTeacherSubmissionsFilter] = useState<'my' | 'all'>('my');

  // QR Code Scanner Modal State (For searching students in Teacher & Manager portals)
  const [qrScannerOpen, setQrScannerOpen] = useState<boolean>(false);
  const [qrScannerTarget, setQrScannerTarget] = useState<
    'managerStudents' | 'managerHomework' | 'managerBehavior' | 'managerFees' | 'teacherTracker' | 'addFee' | 'quickHomeworkCheck' | null
  >(null);
  const [qrScannerSubtitle, setQrScannerSubtitle] = useState<string>('');

  // Student Homework QR Tracker Modal State (Teacher Portal - Check Yesterday's HW)
  const [hwTrackerModalOpen, setHwTrackerModalOpen] = useState<boolean>(false);
  const [selectedHwTrackerStudent, setSelectedHwTrackerStudent] = useState<Student | null>(null);

  // Student Behavior & Conduct Modal State (उपस्थिति, आचरण, स्वच्छता व रिमार्क)
  const [behaviorModalOpen, setBehaviorModalOpen] = useState<boolean>(false);
  const [selectedBehaviorStudent, setSelectedBehaviorStudent] = useState<Student | null>(null);
  const [bulkAttendanceModalOpen, setBulkAttendanceModalOpen] = useState<boolean>(false);
  const [bulkAttendanceInitialClass, setBulkAttendanceInitialClass] = useState<string>('');
  const [bulkAttendanceInitialMode, setBulkAttendanceInitialMode] = useState<'attendance' | 'conduct'>('attendance');
  const [quickQrAttendanceOpen, setQuickQrAttendanceOpen] = useState<boolean>(false);
  const [teacherQrAttendanceAllowed, setTeacherQrAttendanceAllowed] = useState<boolean>(() => {
    try {
      const directFlag = localStorage.getItem('evs_teacher_qr_attendance_allowed');
      if (directFlag === 'true') return true;
      const wf = loadLocalReportCardWorkflow();
      if (typeof wf?.accessConfig?.allowTeacherQrAttendance === 'boolean') {
        return wf.accessConfig.allowTeacherQrAttendance;
      }
      return directFlag === 'true';
    } catch {
      return false;
    }
  });
  const [teacherQrAttendanceToggleBusy, setTeacherQrAttendanceToggleBusy] = useState<boolean>(false);
  const [teacherQrStatusChecking, setTeacherQrStatusChecking] = useState<boolean>(false);
  const lastQrAccessMutationAtRef = useRef<number>(0);
  const lastTeacherQrBootCheckRef = useRef<string>('');
  const behaviorRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Add Fee Modal State (Manager & Principal fee collection)
  const [addFeeModalOpen, setAddFeeModalOpen] = useState<boolean>(false);
  const [addFeeInitialStudentId, setAddFeeInitialStudentId] = useState<string | undefined>(undefined);
  const [managerFamilyFeeTarget, setManagerFamilyFeeTarget] = useState<FamilyFeeSummary | null>(null);
  const [feeNotificationSuccess, setFeeNotificationSuccess] = useState<string | null>(null);

  // Add Student Modal State (Manager Portal: नया छात्र जोड़ें / संपादित करें)
  const [addStudentModalOpen, setAddStudentModalOpen] = useState<boolean>(false);
  const [studentToEdit, setStudentToEdit] = useState<Student | null>(null);
  const [studentNotificationSuccess, setStudentNotificationSuccess] = useState<string | null>(null);

  // Google Sheet Sync Modal State (Web App Script URL & Live Status)
  const [sheetSyncModalOpen, setSheetSyncModalOpen] = useState<boolean>(false);
  const [schoolProfileModalOpen, setSchoolProfileModalOpen] = useState<boolean>(false);

  // Official Printable Fee Receipt Modal State
  const [activeReceiptModalData, setActiveReceiptModalData] = useState<{
    student: Student;
    fee: FeeCollectionRecord;
  } | null>(null);

  // Attendance Calendar & Absent Alert Modal State
  const [isAttendanceCalendarOpen, setIsAttendanceCalendarOpen] = useState<boolean>(false);
  const [attendanceCalendarMode, setAttendanceCalendarMode] = useState<'calendar' | 'absent_list'>('calendar');

  // Persistent School Notices (with Emergency Siren Alert syncing across all portals)
  const [schoolNotices, setSchoolNotices] = useState<SchoolNotice[]>(() => {
    try {
      const stored = localStorage.getItem('evs_school_notices');
      if (stored !== null) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {
      console.warn('Could not read stored notices:', e);
    }
    return DEFAULT_SEED_NOTICES;
  });

  const handleUpdateSchoolNotices = (updatedNotices: SchoolNotice[]) => {
    setSchoolNotices(updatedNotices);
    saveToPhoneMemory('evs_school_notices', updatedNotices);
  };

  const [seenAnnouncementTick, setSeenAnnouncementTick] = useState<number>(0);

  useEffect(() => {
    const onSeen = () => setSeenAnnouncementTick((t) => t + 1);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === EVS_SEEN_ANNOUNCEMENTS_KEY) {
        setSeenAnnouncementTick((t) => t + 1);
      }
    };
    window.addEventListener(EVS_ANNOUNCEMENT_SEEN_EVENT, onSeen);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EVS_ANNOUNCEMENT_SEEN_EVENT, onSeen);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Background lock-screen / status-bar push notifications for parents & staff when school notices are published
  useEffect(() => {
    if (schoolNotices && schoolNotices.length > 0) {
      checkAndNotifyNewNotices(schoolNotices, currentLang);
    }
  }, [schoolNotices, currentLang]);

  // Selected Student for Manager Fee Explorer (Manager Portal)
  const [managerSelectedFeeStudent, setManagerSelectedFeeStudent] = useState<Student | null>(null);

  // Manager Dashboard State
  const [managerTab, setManagerTab] = useState<ManagerTabId>(() => {
    try {
      const saved = localStorage.getItem('evs_manager_tab');
      if (
        saved &&
        [
          'home',
          'students',
          'homework',
          'behavior',
          'fees',
          'users',
          'vanTracking',
          'attendance',
          'notices',
          'autoTransport',
          'staffAttendance',
          'teacherPerformance',
          'reportCards',
          'hallPass',
          'academics',
          'teacherAssignments',
          'parentReviews',
          'student_progress',
        ].includes(saved)
      ) {
        return saved as ManagerTabId;
      }
    } catch {}
    return 'home';
  });

  const [academicsConfig, setAcademicsConfig] = useState<AcademicsConfigSnapshot>(() =>
    loadLocalAcademicsConfig()
  );

  const handleSaveAcademicsConfig = async (
    nextConfig: AcademicsConfigSnapshot,
    options?: { deletedAssignmentIds?: string[]; deletedProposalIds?: string[] }
  ) => {
    setAcademicsConfig(nextConfig);
    const res = await saveAcademicsConfigToServer(
      nextConfig,
      managerUser?.Name || teacherUser?.Name || 'Manager',
      options
    );
    if (res?.config) {
      setAcademicsConfig(res.config);
    }
    return res;
  };

  const handleRefreshAcademicsFromSheet = async (): Promise<boolean> => {
    const res = await syncAcademicsConfigFromSheetWithStatus();
    if (res?.config) {
      setAcademicsConfig(res.config);
      if (
        res.config.studentOverrides &&
        Object.keys(res.config.studentOverrides).length > 0
      ) {
        setStudents((prev) =>
          applyAcademicOverridesToStudents(prev, res.config.studentOverrides)
        );
      }
    }
    return Boolean(res?.sheetSynced);
  };

  const handleApplyAcademicOverridesToStudents = (overrides: Record<string, any>) => {
    setStudents((prev) => applyAcademicOverridesToStudents(prev, overrides));
  };

  useEffect(() => {
    try {
      localStorage.setItem('evs_manager_tab', managerTab);
    } catch {}
  }, [managerTab]);
  const [isManagerMenuOpen, setIsManagerMenuOpen] = useState<boolean>(false);
  const [studentSearchTerm, setStudentSearchTerm] = useState<string>('');
  const [studentClassFilter, setStudentClassFilter] = useState<string>('all');
  const [studentFeeFilter, setStudentFeeFilter] = useState<'all' | 'unpaid' | 'overdue_1' | 'overdue_2plus' | 'paid'>('all');
  const [studentSortBy, setStudentSortBy] = useState<'default' | 'due_desc' | 'overdue_desc' | 'latest_paid' | 'name_asc' | 'roll_asc'>('default');
  const [studentVillageFilter, setStudentVillageFilter] = useState<string>('all');
  const [studentFeeHeadFilter, setStudentFeeHeadFilter] = useState<'all' | 'tuition' | 'exam' | 'transport' | 'admission' | 'books'>('all');
  const [studentAmountBracketFilter, setStudentAmountBracketFilter] = useState<'all' | '1_1000' | '1001_3000' | '3000_plus'>('all');
  const [hwSearchTerm, setHwSearchTerm] = useState<string>('');
  const [hwClassFilter, setHwClassFilter] = useState<string>('all');
  const [hwDateSortOrder, setHwDateSortOrder] = useState<'asc' | 'desc'>('desc');
  const [managerBehaviorSearch, setManagerBehaviorSearch] = useState<string>('');
  const [managerBehaviorClassFilter, setManagerBehaviorClassFilter] = useState<string>('all');
  const [managerBehaviorDateFilter, setManagerBehaviorDateFilter] = useState<string>('all');
  const [managerBehaviorSortOrder, setManagerBehaviorSortOrder] = useState<'asc' | 'desc'>('desc');
  const [selectedStudentDetail, setSelectedStudentDetail] = useState<Student | null>(null);
  const [hideModalPass, setHideModalPass] = useState<boolean>(false);
  const [hideModalFeeStatus, setHideModalFeeStatus] = useState<boolean>(false);
  const [selectedHomeworkDetail, setSelectedHomeworkDetail] = useState<Homework | null>(null);
  const [homeworkToDelete, setHomeworkToDelete] = useState<Homework | null>(null);
  const [isDeletingHomework, setIsDeletingHomework] = useState<boolean>(false);
  const [studentToDelete, setStudentToDelete] = useState<Student | null>(null);
  const [isDeletingStudent, setIsDeletingStudent] = useState<boolean>(false);
  const [previewQRStudent, setPreviewQRStudent] = useState<Student | null>(null);

  // Helper to parse Google Sheets 2D array output into objects
  const parseSheetData = (rawData: any[]): Record<string, any>[] => {
    if (!Array.isArray(rawData) || rawData.length === 0) return [];
    const headers = rawData[0];
    if (!Array.isArray(headers)) return [];

    const parsed: Record<string, any>[] = [];
    for (let i = 1; i < rawData.length; i++) {
      const row = rawData[i];
      if (!Array.isArray(row)) continue;
      // Check if row has at least one non-empty value
      const hasContent = row.some((cell) => cell !== null && cell !== undefined && String(cell).trim() !== '');
      if (!hasContent) continue;

      const item: Record<string, any> = {};
      headers.forEach((key, colIndex) => {
        if (key && typeof key === 'string') {
          item[key.trim()] = row[colIndex] ?? '';
        }
      });
      parsed.push(item);
    }
    return parsed;
  };

  // Helper to parse Google Sheets gviz JSON output into objects
  const parseGvizData = (jsonText: string): Record<string, any>[] => {
    try {
      const start = jsonText.indexOf('{');
      const end = jsonText.lastIndexOf('}');
      if (start === -1 || end === -1) return [];
      const data = JSON.parse(jsonText.slice(start, end + 1));
      const rawCols: any[] = data.table?.cols || [];
      const rows: any[] = data.table?.rows || [];
      const result: Record<string, any>[] = [];

      let colLabels = rawCols.map((c: any) => (c?.label || '').trim());
      const hasLabels = colLabels.some((l: string) => Boolean(l));

      let startRow = 0;
      if (!hasLabels && rows.length > 0) {
        // When Google Sheets hasn't frozen row 1, row 0 contains the column headers
        const headerCells = rows[0]?.c || [];
        colLabels = headerCells.map((cell: any, idx: number) => {
          const val = cell ? (cell.f !== undefined ? cell.f : cell.v) : '';
          return val ? String(val).trim() : (rawCols[idx]?.id || `Col_${idx}`);
        });
        startRow = 1;
      } else if (hasLabels && rows.length > 0) {
        // If row 0 is a duplicate header row matching colLabels, skip it
        const firstRowVals = (rows[0]?.c || []).map((c: any) => String(c?.v || c?.f || '').trim().toLowerCase());
        const isHeaderRow = firstRowVals.some((v: string, i: number) => Boolean(v) && colLabels[i] && v === colLabels[i].toLowerCase());
        if (isHeaderRow) {
          startRow = 1;
        }
      }

      for (let rIdx = startRow; rIdx < rows.length; rIdx++) {
        const r = rows[rIdx];
        const item: Record<string, any> = {};
        let hasValue = false;
        colLabels.forEach((col, idx) => {
          if (!col) return;
          const cell = r.c ? r.c[idx] : null;
          let val = cell ? (cell.f !== undefined ? cell.f : cell.v) : '';
          // If date string contains Date(YYYY,M,D)
          if (typeof val === 'string' && val.includes('Date(')) {
            const m = val.match(/Date\((\d+),(\d+),(\d+)/);
            if (m) {
              const y = m[1];
              const mo = String(Number(m[2]) + 1).padStart(2, '0');
              const d = String(m[3]).padStart(2, '0');
              val = `${d}/${mo}/${y}`;
            }
          }
          if (val !== undefined && val !== null && String(val).trim() !== '') {
            hasValue = true;
          }
          item[col] = val !== undefined && val !== null ? val : '';
        });
        if (hasValue) {
          result.push(item);
        }
      }
      return result;
    } catch (e) {
      console.warn('Error parsing gviz data:', e);
      return [];
    }
  };

  // Fetch Students via private backend proxy (supports Restricted/Private Google Sheet)
  const fetchStudents = async (silent = false) => {
    if (!silent && students.length === 0) {
      setLoadingStudents(true);
    }
    try {
      let parsed: Student[] = [];
      let success = false;
      const cacheBust = `_t=${Date.now()}`;

      try {
        const res = await fetch(`/api/sheet-data/students?fresh=1&${cacheBust}`, {
          credentials: 'include',
          headers: getStaffAuthHeaders(false),
          signal: AbortSignal.timeout(12000),
        });
        if (res.status === 401) {
          // Protected endpoint: visitor is not signed in yet
          return [];
        }
        if (res.ok) {
          const data = await res.json();
          const rawRows = Array.isArray(data?.rows) ? data.rows : [];
          parsed = rawRows as Student[];
          if (parsed.length > 0) {
            success = true;
          }
        }
      } catch (scriptErr) {
        console.warn('Server sheet-data students error:', scriptErr);
      }

      if (success && parsed.length > 0) {
        // Load persistent deleted students set from localStorage and server
        let deletedStudentsSet = new Set<string>();
        try {
          const storedDel = JSON.parse(localStorage.getItem('evs_deleted_students') || '[]');
          if (Array.isArray(storedDel)) {
            storedDel.forEach((id: string) => deletedStudentsSet.add(String(id || '').trim().toLowerCase()));
          }
        } catch {}

        try {
          const srvDel = await fetch('/api/deleted-students');
          if (srvDel.ok) {
            const srvData = await srvDel.json();
            if (Array.isArray(srvData?.students)) {
              srvData.students.forEach((id: string) => deletedStudentsSet.add(String(id || '').trim().toLowerCase()));
            }
          }
        } catch {}

        // Keep entries with at least a Student_Name or Student_ID, skipping header row and deleted students
        const valid = parsed
          .filter(
            (s) => {
              const name = String(s.Student_Name || '').trim();
              const sid = String(s.Student_ID || '').trim().toLowerCase();
              if (sid === 'student_id' || name.toLowerCase() === 'student_name') return false;
              if (name === '' && sid === '') return false;
              if (sid && deletedStudentsSet.has(sid)) return false;
              return true;
            }
          )
          .map((s) => {
            const existingQr = String(s['QR code'] || s['QR_code'] || s['QRCode'] || s.qr_code || '').trim();
            const sId = String(s.Student_ID || '').trim();
            if (!existingQr && sId) {
              s['QR code'] = `https://api.qrserver.com/v1/create-qr-code/?data=${encodeURIComponent(sId)}&size=250x250`;
            }
            s.Session_Start_Month =
              s.Session_Start_Month ||
              s.session_start_month ||
              s['Session_Start_Month'] ||
              s['Fee_Start_Month'] ||
              s['Start_Month'] ||
              'April';
            s.Gender = String(s.Gender ?? (s as any).gender ?? (s as any).Sex ?? (s as any).sex ?? '').trim();
            s.Section = String(s.Section ?? (s as any).section ?? '').trim();
            return s;
          });

        // Merge locally saved custom students so newly added students are NEVER overwritten or lost
        let customStudents: Student[] = [];
        try {
          const customStr = localStorage.getItem('evs_custom_students');
          if (customStr) {
            customStudents = JSON.parse(customStr);
          }
        } catch {}

        customStudents = customStudents.filter(
          (s) => !deletedStudentsSet.has(String(s.Student_ID || '').trim().toLowerCase())
        );

        const customById = new Map<string, any>();
        customStudents.forEach((s) => {
          const idKey = String(s.Student_ID || '').toLowerCase().trim();
          if (idKey) customById.set(idKey, s);
        });

        // Merge local fee/concession override fields when Sheet lacks explicit values,
        // and preserve unsynced local edits (_sheetSynced === false)
        const enrichedValid = valid.map((s) => {
          const idKey = String(s.Student_ID || '').toLowerCase().trim();
          const loc = customById.get(idKey);
          if (!loc) return s;

          if ((loc as any)._sheetSynced === false) {
            return { ...s, ...loc };
          }
          return {
            ...s,
            Fee_Waiver: s.Fee_Waiver || loc.Fee_Waiver,
            Is_Free_Student: s.Is_Free_Student !== undefined ? s.Is_Free_Student : loc.Is_Free_Student,
            Fee_Waiver_Reason: (s as any).Fee_Waiver_Reason || loc.Fee_Waiver_Reason,
            Discount: s.Discount !== undefined && s.Discount !== '' ? s.Discount : loc.Discount,
            Monthly_Discount: (s as any).Monthly_Discount !== undefined && (s as any).Monthly_Discount !== '' ? (s as any).Monthly_Discount : loc.Monthly_Discount,
            Fee_Discount: (s as any).Fee_Discount !== undefined && (s as any).Fee_Discount !== '' ? (s as any).Fee_Discount : loc.Fee_Discount,
            Admission_Fee: (s as any).Admission_Fee !== undefined && (s as any).Admission_Fee !== '' ? (s as any).Admission_Fee : loc.Admission_Fee,
            Monthly_Fee: (s as any).Monthly_Fee !== undefined && (s as any).Monthly_Fee !== '' ? (s as any).Monthly_Fee : loc.Monthly_Fee,
            Gender: s.Gender || loc.Gender,
            Section: s.Section || loc.Section,
          };
        });

        const parsedIdSet = new Set(
          enrichedValid.map((s) => String(s.Student_ID || '').toLowerCase().trim())
        );
        const uniqueCustom = customStudents.filter(
          (s) => !parsedIdSet.has(String(s.Student_ID || '').toLowerCase().trim())
        );
        const mergedStudents = applyAcademicOverridesToStudents(
          [...uniqueCustom, ...enrichedValid],
          loadLocalAcademicsConfig().studentOverrides
        );

        setStudents(mergedStudents);
        saveToPhoneMemory(CACHE_KEY_STUDENTS, mergedStudents);
        setApiError(null);
        return mergedStudents;
      } else {
        setStudents((prev) => {
          if (prev.length === 0) {
            setApiError('Unable to load students from Google Sheets.');
          }
          return prev;
        });
        return [];
      }
    } catch (err: any) {
      console.error('Error fetching students:', err);
      setStudents((prev) => {
        if (prev.length === 0) {
          setApiError(err.message || 'Unable to load students from Google Sheets.');
        }
        return prev;
      });
      return [];
    } finally {
      setLoadingStudents(false);
    }
  };

  // Fetch Homework with automatic fallback and LocalStorage caching
  const fetchHomework = async (silent: boolean | any = false, showToast = false) => {
    const isSilent = typeof silent === 'boolean' ? silent : false;
    if (!isSilent) {
      setLoadingHomework(true);
    }
    const cacheBust = `_t=${Date.now()}`;
    try {
      let parsed: Homework[] = [];
      let success = false;

      // 1. Fetch via private backend proxy (handles Apps Script secret + cache)
      try {
        const res = await fetch(`/api/sheet-data/homework?fresh=1&${cacheBust}`, {
          credentials: 'include',
          headers: getStaffAuthHeaders(false),
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) {
          const data = await res.json();
          const rawRows = Array.isArray(data?.rows) ? data.rows : [];
          parsed = rawRows as Homework[];
          if (parsed.length > 0) {
            success = true;
          }
        }
      } catch (scriptErr) {
        console.warn('Server sheet-data homework error:', scriptErr);
      }

      // 3. Load locally and server-persisted custom homework
      let serverCustomHw: Homework[] = [];
      try {
        const sRes = await fetch(`/api/homework?${cacheBust}`);
        if (sRes.ok) {
          const sData = await sRes.json();
          serverCustomHw = (sData?.homework || []) as Homework[];
        }
      } catch {}

      let localCustomHw: Homework[] = [];
      try {
        const saved = localStorage.getItem('evs_custom_homework');
        if (saved) {
          localCustomHw = JSON.parse(saved) as Homework[];
        }
      } catch {}

      // Load deleted homework IDs & composite keys from localStorage and server
      let deletedHomeworkSet = new Set<string>();
      try {
        const stored = JSON.parse(localStorage.getItem('evs_deleted_homework') || '[]') as string[];
        deletedHomeworkSet = new Set(stored.map((s) => String(s).trim().toLowerCase()));
      } catch {}

      try {
        const dRes = await fetch(`/api/deleted-homework?${cacheBust}`);
        if (dRes.ok) {
          const dData = await dRes.json();
          const serverList: string[] = dData?.deleted || [];
          serverList.forEach((s) => deletedHomeworkSet.add(String(s).trim().toLowerCase()));
        }
      } catch {}

      // 4. Merge all sources, prioritizing custom records and deduplicating
      const combined = [...serverCustomHw, ...localCustomHw, ...parsed];
      const seenIds = new Set<string>();
      const seenCompositeKeys = new Set<string>();
      const valid: Homework[] = [];

      for (const hw of combined) {
        if (!hw) continue;
        const id = String(hw.Homework_ID || '').trim();
        const detail = String(hw.Homework_Detail || '').trim();
        const subject = String(hw.Subject || '').trim();
        const rawClass = String(hw.Class || '').trim();

        // Skip header row if returned by GViz
        if (
          id.toLowerCase() === 'homework_id' ||
          subject.toLowerCase() === 'subject' ||
          detail.toLowerCase() === 'homework_detail'
        ) {
          continue;
        }

        const normDate = normalizeDateISO(hw.Date);
        const normClass = getClassName(rawClass).toLowerCase().trim() || rawClass.toLowerCase().trim();
        const normSubj = subject.toLowerCase().trim();
        const normDetail = detail.toLowerCase().trim().slice(0, 45);

        const compositeKey = `${normClass}_${normDate}_${normSubj}_${normDetail}`;
        const cleanId = id.toLowerCase();

        // Skip if marked as deleted
        if (cleanId && deletedHomeworkSet.has(cleanId)) {
          continue;
        }
        if (deletedHomeworkSet.has(compositeKey)) {
          continue;
        }

        // Strict Deduplication: skip if ID or composite (Class + Date + Subject + Detail) already seen
        if (cleanId && seenIds.has(cleanId)) {
          continue;
        }
        if (seenCompositeKeys.has(compositeKey)) {
          continue;
        }

        if (cleanId) seenIds.add(cleanId);
        seenCompositeKeys.add(compositeKey);
        valid.push({
          ...hw,
          Date: normDate,
        });
      }

      // Sort newest date first
      valid.sort((a, b) => {
        const dateA = new Date(normalizeDateISO(a.Date)).getTime() || 0;
        const dateB = new Date(normalizeDateISO(b.Date)).getTime() || 0;
        return dateB - dateA;
      });

      setHomeworkList(valid);
      saveToPhoneMemory(CACHE_KEY_HOMEWORK, valid);
      try {
        // Clean cached custom homework as well to prevent re-infecting on next reload
        const cleanedCustom = valid.filter((h) => (h as any)._isCustom || (h as any).isLocal);
        if (cleanedCustom.length > 0) {
          localStorage.setItem('evs_custom_homework', JSON.stringify(cleanedCustom));
        }
      } catch {}
      setApiError(null);

      if (showToast) {
        setSyncToastMessage('✅ हालिया होमवर्क सूची (Recent Homework) ताज़ा हो गई!');
        setTimeout(() => setSyncToastMessage(null), 3000);
      }
    } catch (err: any) {
      console.error('Error fetching homework:', err);
    } finally {
      setLoadingHomework(false);
    }
  };

  // Fetch dynamic Classes mapping via private backend proxy
  const fetchClasses = async () => {
    try {
      const res = await fetch(`/api/sheet-data/classes?_t=${Date.now()}`, {
        credentials: 'include',
        headers: getStaffAuthHeaders(false),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return;
      const data = await res.json();
      const rows = Array.isArray(data?.rows) ? data.rows : [];
      const newMap: Record<string, string> = { ...DEFAULT_CLASS_MAP };
      for (const r of rows) {
        if (!r || typeof r !== 'object') continue;
        const vals = Object.values(r);
        const cId = String(r.Class_ID ?? r.class_id ?? vals[0] ?? '').trim();
        const cName = String(r.Class_Name ?? r.class_name ?? r.Class ?? vals[1] ?? '').trim();
        if (cId && cName && cId.toLowerCase() !== 'class_id') {
          newMap[cId] = cName;
        }
      }
      setClassMap(newMap);
      saveToPhoneMemory(CACHE_KEY_CLASSES, newMap);
    } catch (err) {
      console.warn('Could not fetch classes sheet, using default class map:', err);
    }
  };

  // Fetch Fee Collection records and balance amounts by Student ID via private backend proxy
  const fetchFeeCollection = async (studentsList?: Student[]) => {
    if (feeRecords.length === 0) {
      setLoadingFees(true);
    }
    try {
      const res = await fetch(`/api/sheet-data/fee_collection?fresh=1&_t=${Date.now()}`, {
        credentials: 'include',
        headers: getStaffAuthHeaders(false),
        signal: AbortSignal.timeout(12000),
      });
      if (res.status === 401 || !res.ok) return;
      const data = await res.json();
      const rows = Array.isArray(data?.rows) ? data.rows : [];

      const pickField = (row: Record<string, any>, names: string[]): any => {
        if (!row || typeof row !== 'object') return undefined;
        const keys = Object.keys(row);
        for (const n of names) {
          const exact = keys.find((k) => k.trim().toLowerCase() === n);
          if (exact !== undefined && row[exact] !== undefined && row[exact] !== null && String(row[exact]).trim() !== '') {
            return row[exact];
          }
        }
        for (const n of names) {
          const partial = keys.find((k) => k.trim().toLowerCase().includes(n));
          if (partial !== undefined && row[partial] !== undefined && row[partial] !== null && String(row[partial]).trim() !== '') {
            return row[partial];
          }
        }
        return undefined;
      };

      const balances: Record<string, number> = {};
      const records: FeeCollectionRecord[] = [];
      const reversedMap = loadLocalReversedReceiptsMap();

      // Persistent set of deleted receipts from localStorage and server
      let deletedReceiptsSet = new Set<string>();
      try {
        const stored = JSON.parse(localStorage.getItem('evs_deleted_receipts') || '[]') as string[];
        deletedReceiptsSet = new Set(stored.map((s) => String(s).replace(/^#/, '').trim().toLowerCase()));
      } catch {}

      try {
        const serverDelResp = await fetch('/api/deleted-receipts');
        if (serverDelResp.ok) {
          const serverData = await serverDelResp.json();
          const serverList = (serverData?.receipts || []) as string[];
          serverList.forEach((s) => deletedReceiptsSet.add(String(s).replace(/^#/, '').trim().toLowerCase()));
        }
      } catch {}

      for (const r of rows) {
        if (!r || typeof r !== 'object') continue;
        const vals = Object.values(r);
        const receiptNo = String(pickField(r, ['receipt_number', 'receipt_no', 'receipt', 'rec_no']) ?? vals[0] ?? '').trim();
        const studentId = String(pickField(r, ['student_id', 'student id', 'studentid']) ?? vals[1] ?? '').trim();

        // Strictly omit deleted receipts
        const cleanRec = receiptNo.replace(/^#/, '').trim().toLowerCase();
        if (cleanRec && deletedReceiptsSet.has(cleanRec)) {
          continue;
        }

        let dateVal = pickField(r, ['date', 'tarikh']) ?? vals[2];
        if (dateVal && typeof dateVal === 'string' && dateVal.includes('Date(')) {
          const m = dateVal.match(/Date\((\d+),(\d+),(\d+)/);
          if (m) dateVal = `${m[1]}-${String(Number(m[2]) + 1).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
        }
        const feeType = String(pickField(r, ['fee_type', 'fee type', 'type']) ?? vals[3] ?? '').trim();
        const month = String(pickField(r, ['month', 'maheena']) ?? vals[4] ?? '').trim();

        const rawTotal = pickField(r, ['total_amount', 'total']) ?? vals[5];
        const totalAmt = rawTotal !== undefined && rawTotal !== null && rawTotal !== '' ? Number(rawTotal) : 0;

        const rawDiscount = pickField(r, ['discount', 'chhoot']);
        const discountAmt = rawDiscount !== undefined && rawDiscount !== null && rawDiscount !== '' ? Number(rawDiscount) : 0;

        // Correct column for Amount_Paid (Index 8 in 12/13-col sheet fallback)
        const rawPaid = pickField(r, ['amount_paid', 'paid']) ?? vals[8];
        let amtPaid = rawPaid !== undefined && rawPaid !== null && rawPaid !== '' ? Number(rawPaid) : 0;

        // Correct column for Balance_Amount (Index 9 in 12/13-col sheet fallback)
        const rawBal = pickField(r, ['balance_amount', 'balance', 'due']) ?? vals[9];
        let balAmt = rawBal !== undefined && rawBal !== null && rawBal !== '' ? Number(rawBal) : (totalAmt - amtPaid);

        let payMode = String(pickField(r, ['payment_mode', 'mode']) ?? vals[10] ?? 'Cash').trim();
        const receivedBy = String(pickField(r, ['received_by', 'receiver']) ?? vals[11] ?? '').trim();
        const rawNotes = String(pickField(r, ['notes', 'remarks', 'tippani']) ?? '').trim();
        const rawStatus = String(pickField(r, ['status', 'receipt_status', 'sthiti']) ?? '').trim();
        const rawRevReason = String(pickField(r, ['reversal_reason', 'reverse_reason']) ?? '').trim();
        const rawRevBy = String(pickField(r, ['reversed_by']) ?? '').trim();
        const rawRevAt = String(pickField(r, ['reversed_at']) ?? '').trim();
        const localRevMeta = cleanRec ? reversedMap[cleanRec] : undefined;
        const isSheetReversed =
          rawStatus.toLowerCase() === 'reversed' ||
          Boolean(rawRevReason) ||
          /\[reversed:/i.test(rawNotes);
        const finalStatus = isSheetReversed || localRevMeta ? 'Reversed' : (rawStatus || undefined);
        const finalRevReason =
          rawRevReason ||
          localRevMeta?.reason ||
          (rawNotes.match(/\[REVERSED:\s*([^\]]+)\]/i)?.[1]?.trim() || undefined);
        const finalRevBy = rawRevBy || localRevMeta?.reversedBy || undefined;
        const finalRevAt = rawRevAt || localRevMeta?.reversedAt || undefined;

        // Sanitize automated billing entries that may have been generated with shifted or inverted paid/due columns
        const isAutoBill = receiptNo.startsWith('BILL-') ||
          receivedBy.toLowerCase().includes('auto-bill') ||
          receivedBy.toLowerCase().includes('system') ||
          feeType.toLowerCase().includes('auto-bill') ||
          payMode.toLowerCase() === 'due';

        if (isAutoBill) {
          // If an auto-bill mistakenly stored total amount in Amount_Paid and 0 in Balance:
          if (amtPaid > 0 && balAmt === 0) {
            amtPaid = 0;
            balAmt = totalAmt > 0 ? totalAmt : amtPaid;
          }
          if (!payMode || payMode === 'Cash' || !isNaN(Number(payMode)) || payMode.startsWith('-')) {
            payMode = 'Due';
          }
        } else {
          if (!payMode || !isNaN(Number(payMode)) || payMode.startsWith('-') || /^\d+$/.test(payMode)) {
            payMode = 'Cash';
          }
        }

        if (studentId && studentId.toLowerCase() !== 'student_id') {
          records.push({
            Receipt_Number: receiptNo,
            Student_ID: studentId,
            Date: typeof dateVal === 'string' ? dateVal : String(dateVal || ''),
            Fee_Type: feeType,
            Month: month,
            Total_Amount: totalAmt,
            Discount_Amount: discountAmt,
            Amount_Paid: amtPaid,
            Balance_Amount: balAmt,
            Payment_Mode: payMode,
            Received_By: receivedBy,
            Notes: rawNotes || undefined,
            Status: finalStatus,
            Reversal_Reason: finalRevReason,
            Reversed_By: finalRevBy,
            Reversed_At: finalRevAt,
          });
        }
      }

      // Reconcile active records only; keep Reversed receipts visible with REVERSED badge but excluded from totals/balances
      const reversedRecords = records.filter(isReversedFeeRecord);
      const activeRawRecords = records.filter((r) => !isReversedFeeRecord(r));
      const reconciledActiveRecords = reconcileFeeRecords(activeRawRecords);
      const combinedRecords = [...reconciledActiveRecords, ...reversedRecords];

      // Compute student fee balances using real active Google Sheet records
      const effectiveStudents = studentsList && studentsList.length > 0 ? studentsList : students;
      effectiveStudents.forEach((st) => {
        const metrics = computeStudentFeeMetrics(st, reconciledActiveRecords);
        balances[normalizeStudentId(st.Student_ID)] = metrics.dueBalance;
      });

      // Clear any outdated local demo fee records
      try {
        localStorage.removeItem('evs_custom_fee_records');
      } catch {}

      setFeeBalances(balances);
      setFeeRecords(combinedRecords);
      feeRecordsRef.current = combinedRecords;
      saveToPhoneMemory(CACHE_KEY_FEES_BALANCES, balances);
      saveToPhoneMemory(CACHE_KEY_FEES_RECORDS, combinedRecords);
    } catch (err) {
      console.warn('Could not fetch fee collection sheet:', err);
    } finally {
      setLoadingFees(false);
    }
  };

  // Keep student fee balances reactive even when students and feeRecords arrive concurrently
  useEffect(() => {
    if (students.length === 0) return;
    const balances: Record<string, number> = {};
    students.forEach((st) => {
      const metrics = computeStudentFeeMetrics(st, feeRecords);
      balances[normalizeStudentId(st.Student_ID)] = metrics.dueBalance;
    });
    setFeeBalances(balances);
    saveToPhoneMemory(CACHE_KEY_FEES_BALANCES, balances);
  }, [students, feeRecords, waiverVersion]);

  // Fetch real School Notices via private backend proxy
  const fetchSchoolNotices = async () => {
    try {
      const res = await fetch(`/api/sheet-data/notices?_t=${Date.now()}`, {
        credentials: 'include',
        headers: getStaffAuthHeaders(false),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return;
      const data = await res.json();
      const rows = Array.isArray(data?.rows) ? data.rows : [];
      if (rows.length === 0) return;

      const pickField = (row: Record<string, any>, names: string[]): any => {
        if (!row || typeof row !== 'object') return undefined;
        const keys = Object.keys(row);
        for (const n of names) {
          const hit = keys.find((k) => k.trim().toLowerCase() === n || k.trim().toLowerCase().includes(n));
          if (hit !== undefined && row[hit] !== undefined && row[hit] !== null && String(row[hit]).trim() !== '') {
            return row[hit];
          }
        }
        return undefined;
      };

      const parsed: SchoolNotice[] = [];
      for (const r of rows) {
        if (!r || typeof r !== 'object') continue;
        const vals = Object.values(r);
        const title = String(pickField(r, ['title']) ?? vals[3] ?? '').trim();
        if (!title || title.toLowerCase() === 'title') continue;

        const id = String(pickField(r, ['notice_id', 'id']) ?? vals[0] ?? `not-${Date.now()}`);
        let dateVal = pickField(r, ['date', 'tarikh']) ?? vals[1];
        if (dateVal && typeof dateVal === 'string' && dateVal.includes('Date(')) {
          const m = dateVal.match(/Date\((\d+),(\d+),(\d+)/);
          if (m) dateVal = `${m[1]}-${String(Number(m[2]) + 1).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
        } else if (dateVal && typeof dateVal === 'string') {
          const d = new Date(dateVal);
          if (!isNaN(d.getTime())) dateVal = getLocalDateYMD(d);
        }

        const desc = String(pickField(r, ['description', 'desc', 'detail']) ?? vals[4] ?? '').trim();
        const cat = String(pickField(r, ['category']) ?? vals[2] ?? 'general').toLowerCase();
        const target = String(pickField(r, ['targetclass', 'target_class', 'class', 'target']) ?? vals[5] ?? 'All');
        const issued = String(pickField(r, ['issuedby', 'issued_by', 'issued']) ?? vals[6] ?? 'स्कूल प्रबंधन');
        const pinnedRaw = pickField(r, ['ispinned', 'is_pinned', 'pinned']) ?? vals[7];
        const emergRaw = pickField(r, ['isemergency', 'is_emergency', 'emergency']) ?? vals[8];
        const pinned = pinnedRaw === true || String(pinnedRaw || '').toLowerCase() === 'true';
        const emerg = emergRaw === true || String(emergRaw || '').toLowerCase() === 'true';

        parsed.push({
          id,
          title,
          description: desc,
          date: typeof dateVal === 'string' ? dateVal : getLocalDateYMD(),
          category: (cat as any) || 'general',
          targetClass: target,
          issuedBy: issued,
          isPinned: pinned,
          isEmergency: emerg,
        });
      }

      if (parsed.length > 0) {
        setSchoolNotices(parsed);
        saveToPhoneMemory('evs_school_notices', parsed);
      }
    } catch (err) {
      console.warn('Error fetching School_Notices sheet:', err);
    }
  };

  // Fetch real Fee Master via private backend proxy
  const fetchFeeMaster = async () => {
    if (isCleanTemplateMode(schoolCfg)) return;
    try {
      const config = await fetchFeeMasterDirectGViz(SPREADSHEET_ID);
      if (config) {
        console.log('Fee Master loaded from server:', config);
      }
    } catch (err) {
      console.warn('Error fetching Fee Master sheet:', err);
    }
  };

  // Fetch Homework Tracker records via private backend proxy
  const fetchHomeworkTracker = async (showToast = false, forceLoading = false) => {
    if (forceLoading || hwTrackerList.length === 0) {
      setLoadingHwTracker(true);
    }
    const cacheBust = `_t=${Date.now()}`;
    try {
      const records: HomeworkTrackerRecord[] = [];

      // 1. Fetch via private backend proxy
      try {
        const res = await fetch(`/api/sheet-data/homework_tracker?fresh=1&${cacheBust}`, {
          credentials: 'include',
          headers: getStaffAuthHeaders(false),
          signal: AbortSignal.timeout(10000),
        });
        if (res.status === 401) {
          return;
        }
        if (res.ok) {
          const data = await res.json();
          const rows = Array.isArray(data?.rows) ? data.rows : [];
          for (let i = 0; i < rows.length; i++) {
            const r = rows[i];
            if (!r || typeof r !== 'object') continue;
            const vals = Object.values(r);
            const rawCol0 = String(r.ID ?? r.id ?? vals[0] ?? '').trim();
            const dateVal = r.Date ?? r.date ?? vals[1] ?? '';
            let formattedDate = String(dateVal || '');
            if (typeof dateVal === 'string' && dateVal.includes('Date(')) {
              const m = dateVal.match(/Date\((\d+),(\d+),(\d+)/);
              if (m) {
                const y = m[1];
                const mo = String(Number(m[2]) + 1).padStart(2, '0');
                const d = String(m[3]).padStart(2, '0');
                formattedDate = `${d}/${mo}/${y}`;
              }
            }
            const rawCol2 = String(r.Class ?? r.class ?? vals[2] ?? '').trim();
            const rawCol3 = String(r.Student_ID ?? r.student_id ?? vals[3] ?? '').trim();
            const rawCol4 = String(r.Subject ?? r.subject ?? vals[4] ?? '').trim();
            const rawCol5 = String(r.Last_homework_Status ?? r.last_homework_status ?? r.Status ?? vals[5] ?? '').trim();

            if (
              rawCol0.toLowerCase() === 'id' ||
              rawCol3.toLowerCase() === 'student_id' ||
              rawCol5.toLowerCase() === 'last_homework_status' ||
              rawCol2.toLowerCase() === 'class'
            ) {
              continue;
            }

            let sId = rawCol3;
            const recId = rawCol0;
            if (!sId && rawCol0) {
              sId = rawCol0;
            }

            let normStatus: 'Completed' | 'Incompleted' = 'Completed';
            if (/incom|pend|adhura|not/i.test(rawCol5)) {
              normStatus = 'Incompleted';
            } else if (/comp|done|poora|yes/i.test(rawCol5)) {
              normStatus = 'Completed';
            } else if (rawCol5) {
              normStatus = rawCol5 as any;
            }

            if (rawCol0 || sId || rawCol5) {
              records.push({
                ID: recId || `HWT-${i + 1}`,
                Date: formattedDate,
                Class: rawCol2,
                Student_ID: sId,
                Subject: rawCol4 || 'General / All Subjects',
                Last_homework_Status: normStatus,
              });
            }
          }
        }
      } catch (sheetErr) {
        console.warn('Server fetchHomeworkTracker note:', sheetErr);
      }

      // 2. Load custom status overrides and newly added tracker entries from server API and localStorage
      let serverCustomTrk: HomeworkTrackerRecord[] = [];
      try {
        const sRes = await fetch(`/api/homework-tracker?${cacheBust}`);
        if (sRes.ok) {
          const sData = await sRes.json();
          serverCustomTrk = (sData?.records || []) as HomeworkTrackerRecord[];
        }
      } catch {}

      let localCustomTrk: HomeworkTrackerRecord[] = [];
      try {
        const savedCustom = localStorage.getItem('evs_custom_hw_tracker');
        if (savedCustom) {
          localCustomTrk = JSON.parse(savedCustom) as HomeworkTrackerRecord[];
        }
      } catch (e) {
        console.warn('Error reading custom homework tracker records:', e);
      }

      // Priority: Fresh custom entries first, then latest sheet rows (reversed so newer rows at bottom of sheet win)
      const sheetReversed = [...records].reverse();
      const combinedAll = [...serverCustomTrk, ...localCustomTrk, ...sheetReversed];

      const deduplicatedRecords: HomeworkTrackerRecord[] = [];
      const seenStudentDateKeys = new Set<string>();

      for (const rec of combinedAll) {
        if (!rec) continue;
        const sId = String(rec.Student_ID || rec.ID || '').trim().toLowerCase();
        if (!sId || sId === 'student_id' || sId === 'id') continue;

        const normDate = normalizeDateISO(rec.Date) || 'today';
        const normSubj = String(rec.Subject || 'General').trim().toLowerCase();
        const primaryKey = `${sId}_${normDate}_${normSubj}`;
        const studentDateKey = `${sId}_${normDate}`;

        // Ensure ONLY ONE authoritative status per student per date
        if (seenStudentDateKeys.has(primaryKey) || seenStudentDateKeys.has(studentDateKey)) {
          continue;
        }

        seenStudentDateKeys.add(primaryKey);
        seenStudentDateKeys.add(studentDateKey);

        let cleanStatus: 'Completed' | 'Incompleted' = 'Completed';
        const rawSt = String(rec.Last_homework_Status || '').toLowerCase();
        if (rawSt.includes('incom') || rawSt.includes('pend') || rawSt.includes('adhura') || rawSt.includes('not')) {
          cleanStatus = 'Incompleted';
        } else {
          cleanStatus = 'Completed';
        }

        deduplicatedRecords.push({
          ...rec,
          Date: normDate,
          Last_homework_Status: cleanStatus,
        });
      }

      // 3. If tracker records are still empty, synthesize student tracker entries from student list so teachers can immediately track
      if (deduplicatedRecords.length === 0 && students.length > 0) {
        const todayStr = getLocalDateYMD();
        for (const st of students) {
          if (!st.Student_ID) continue;
          deduplicatedRecords.push({
            ID: `TRK-${st.Student_ID}-${todayStr}`,
            Date: todayStr,
            Class: st.Class || '',
            Student_ID: st.Student_ID,
            Subject: 'General / All Subjects',
            Last_homework_Status: 'Incompleted',
          });
        }
      }

      setHwTrackerList(deduplicatedRecords);
      saveToPhoneMemory(CACHE_KEY_HW_TRACKER, deduplicatedRecords);
      try {
        // Keep custom tracker store clean as well
        const customOnly = deduplicatedRecords.filter((r) => r.ID.startsWith('TRK-') || (r as any)._isCustom);
        localStorage.setItem('evs_custom_hw_tracker', JSON.stringify(customOnly));
      } catch {}

      if (showToast) {
        setSyncToastMessage('✅ छात्र होमवर्क ट्रैकर डेटा (Homework Tracker) ताज़ा हो गया!');
        setTimeout(() => setSyncToastMessage(null), 3000);
      }
    } catch (err) {
      console.warn('Could not fetch Homework_Tracker sheet:', err);
    } finally {
      setLoadingHwTracker(false);
    }
  };

  // Fetch Student Behavior records from Google Sheets (Student_Behavior sheet)
  const fetchStudentBehavior = async (showToast = false, forceLoading = false) => {
    if (forceLoading || behaviorList.length === 0) {
      setLoadingBehavior(true);
    }
    const cacheBust = `_t=${Date.now()}`;
    try {
      const records: StudentBehaviorRecord[] = [];

      // 1. Fetch via private backend proxy
      try {
        const res = await fetch(`/api/sheet-data/behavior?fresh=1&${cacheBust}`, {
          credentials: 'include',
          headers: getStaffAuthHeaders(false),
          signal: AbortSignal.timeout(10000),
        });
        if (res.status === 401) {
          return;
        }
        if (res.ok) {
          const data = await res.json();
          const rows = Array.isArray(data?.rows) ? data.rows : [];

          const parseCleanlinessVal = (val: any): boolean => {
            if (val === false || val === 0) return false;
            if (val === true || val === 1) return true;
            const s = String(val ?? '').trim().toLowerCase();
            if (!s || s === 'no' || s === 'false' || s === '0' || s === 'needs improvement' || s === 'n/a' || s === 'na' || s === '—' || s === '-' || s === 'pending') {
              return false;
            }
            return true;
          };

          const parseIsPresentVal = (val: any): boolean => {
            if (val === false || val === 0) return false;
            if (val === true || val === 1) return true;
            const s = String(val ?? '').trim().toLowerCase();
            if (s === 'absent' || s === 'no' || s === 'false' || s === '0' || s === 'a' || s === 'anupasthit') return false;
            if (s === 'present' || s === 'yes' || s === 'true' || s === '1' || s === 'p' || s === 'upasthit') return true;
            return true;
          };

          for (const r of rows) {
            if (!r || typeof r !== 'object') continue;
            const vals = Object.values(r);
            const bId = String(r.Behavior_ID ?? r.behavior_id ?? vals[0] ?? '').trim();
            const sId = String(r.Student_ID ?? r.student_id ?? vals[1] ?? '').trim();

            if (bId.toLowerCase() === 'behavior_id' || sId.toLowerCase() === 'student_id') {
              continue;
            }

            const dateVal = r.Date ?? r.date ?? vals[2] ?? '';
            const formattedDate = normalizeDateISO(dateVal);
            const cls = String(r.Class ?? r.class ?? vals[3] ?? '').trim();
            const goodManners = String(r.Good_Manners ?? r.good_manners ?? vals[7] ?? '').trim();
            const isPresent = parseIsPresentVal(r.Is_Present ?? r.is_present ?? vals[9]);
            const remark = String(r.Remark ?? r.remark ?? vals[10] ?? '').trim();
            const aiFeedback = String(r.AI_Feedback ?? r.ai_feedback ?? vals[11] ?? '').trim();

            const isAttOnly =
              bId.toUpperCase().startsWith('ATT-') ||
              goodManners === 'केवल उपस्थिति (QR)' ||
              goodManners === 'केवल उपस्थिति (हाजिरी रजिस्टर)' ||
              goodManners === 'Not Marked (QR Attendance)' ||
              goodManners === 'N/A' ||
              goodManners === 'लागू नहीं (अनुपस्थित)' ||
              /QR स्कैन द्वारा केवल उपस्थिति|कक्षा रजिस्टर द्वारा केवल उपस्थिति|Attendance Only/i.test(remark);

            const isBathed = isAttOnly ? false : parseCleanlinessVal(r.Is_Bathed ?? r.is_bathed ?? vals[4]);
            const nailsClean = isAttOnly ? false : parseCleanlinessVal(r.Nails_Clean ?? r.nails_clean ?? vals[5]);
            const uniformClean = isAttOnly ? false : parseCleanlinessVal(r.Uniform_clean ?? r.Uniform_Clean ?? r.uniform_clean ?? vals[6]);
            const discipline = isAttOnly ? false : parseCleanlinessVal(r.Discipline ?? r.discipline ?? vals[8]);

            if (bId || sId) {
              records.push({
                Behavior_ID: bId,
                Student_ID: sId,
                Date: formattedDate,
                Class: cls,
                attendance_only: isAttOnly,
                Is_Present: isPresent,
                is_present: isPresent ? 'Present' : 'Absent',
                Is_Bathed: isBathed,
                Nails_Clean: nailsClean,
                Uniform_clean: uniformClean,
                Good_Manners: isAttOnly ? 'केवल उपस्थिति (QR)' : (goodManners || 'Good'),
                Discipline: discipline,
                Remark: remark || (isAttOnly ? 'QR स्कैन द्वारा केवल उपस्थिति दर्ज' : 'OK'),
                AI_Feedback: isAttOnly ? '' : aiFeedback,
              });
            }
          }
        }
      } catch (sheetErr) {
        console.warn('Server fetchStudentBehavior note:', sheetErr);
      }

      // 2. Merge server-persisted behavior records
      let serverCustomBeh: StudentBehaviorRecord[] = [];
      try {
        const sRes = await fetch(`/api/behavior?${cacheBust}`);
        if (sRes.ok) {
          const sData = await sRes.json();
          serverCustomBeh = (sData?.behavior || []) as StudentBehaviorRecord[];
        }
      } catch {}

      // 3. Merge localStorage custom behavior records
      let localCustomBeh: StudentBehaviorRecord[] = [];
      try {
        const saved = localStorage.getItem('evs_custom_behavior_records');
        if (saved) {
          localCustomBeh = JSON.parse(saved) as StudentBehaviorRecord[];
        }
      } catch {}

      const allBeh = [...serverCustomBeh, ...localCustomBeh, ...records];
      const seenBeh = new Set<string>();
      const mergedBeh: StudentBehaviorRecord[] = [];

      for (const b of allBeh) {
        if (!b) continue;
        const bIdKey = String(b.Behavior_ID || '').trim().toLowerCase();
        const sKey = `${String(b.Student_ID || '').toLowerCase()}_${b.Date}`;
        const key = bIdKey || sKey;
        if (key && !seenBeh.has(key)) {
          seenBeh.add(key);
          mergedBeh.push(b);
        }
      }

      setBehaviorList(mergedBeh);
      saveToPhoneMemory(CACHE_KEY_BEHAVIOR, mergedBeh);

      if (showToast) {
        setSyncToastMessage('✅ छात्र आचरण व अनुशासन डेटा (Student Behavior) ताज़ा हो गया!');
        setTimeout(() => setSyncToastMessage(null), 3000);
      }
    } catch (err) {
      console.warn('Could not fetch Student_Behavior sheet:', err);
    } finally {
      setLoadingBehavior(false);
    }
  };

  // Quiet initial fill for Teacher Portal: only loads datasets not already present in memory
  const fetchMissingTeacherData = async () => {
    const tasks: Promise<any>[] = [];
    if (homeworkList.length === 0) tasks.push(fetchHomework(true, false));
    if (hwTrackerList.length === 0) tasks.push(fetchHomeworkTracker(false, false));
    if (behaviorList.length === 0) tasks.push(fetchStudentBehavior(false, false));
    if (students.length === 0) tasks.push(fetchStudents(true));
    if (usersList.length === 0) tasks.push(fetchUsers());
    if (staffAttendanceList.length === 0) tasks.push(fetchStaffAttendance(true));
    if (!loadedModulesRef.current.qrAccess) tasks.push(syncTeacherQrAttendanceAccess(false, false));
    if (!loadedModulesRef.current.reportCard) tasks.push(fetchReportCardAllData(false));
    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
  };

  // Dedicated Complete Teacher Portal Refresh Handler (Manual button click)
  const handleRefreshTeacherPortal = async () => {
    setIsRefreshingTeacherPortal(true);
    setLoadingHwTracker(true);
    setLoadingBehavior(true);
    setLoadingHomework(true);
    invalidateHallPassCache();
    invalidateReportCardCache();
    invalidateSeatingPlanCache();
    loadedModulesRef.current = {
      reportCard: false,
      hallPass: false,
      parentReviews: false,
      qrAccess: false,
    };
    setSyncToastMessage('🔄 टीचर पोर्टल का पूरा डेटा (होमवर्क, ट्रैकर, आचरण, छात्र) रिफ्रेश हो रहा है...');
    try {
      await Promise.allSettled([
        fetchHomework(false, false),
        fetchHomeworkTracker(false, true),
        fetchStudentBehavior(false, true),
        fetchStudents(true),
        fetchUsers(),
        fetchSchoolNotices(),
        fetchStaffAttendance(true),
        syncTeacherQrAttendanceAccess(true, false),
        fetchReportCardAllData(true),
        refreshTeacherSeatingDuty(true),
        fetchAcademicsConfigFromServer(true)
          .then((cfg) => {
            if (cfg) {
              setAcademicsConfig(cfg);
              if (cfg.studentOverrides && Object.keys(cfg.studentOverrides).length > 0) {
                setStudents((prev) => applyAcademicOverridesToStudents(prev, cfg.studentOverrides));
              }
            }
          })
          .catch(() => null),
      ]);
      setSyncToastMessage('✅ टीचर पोर्टल (हाजिरी, अनुमतियाँ, रिपोर्ट कार्ड व छात्र डेटा) ताज़ा हो गया!');
      setTimeout(() => setSyncToastMessage(null), 3500);
    } catch (e) {
      console.warn('Teacher portal refresh note:', e);
    } finally {
      setIsRefreshingTeacherPortal(false);
      setLoadingHwTracker(false);
      setLoadingBehavior(false);
      setLoadingHomework(false);
    }
  };

  // Staff Attendance Fetch & Check-In Handlers
  // RULE (As requested by user):
  // 1. Google Sheet is the authoritative single source of truth.
  // 2. If Google Sheet contains records, display ONLY what is in the sheet (discard any ghost/phantom local records).
  // 3. Cache the Google Sheet records into localStorage so next time the app opens, it loads instantly from phone storage.
  // 4. Only if Google Sheet is unreachable or completely empty, fallback to cached data.
  const fetchStaffAttendance = async (silent = false): Promise<StaffAttendanceRecord[]> => {
    if (!silent) setLoadingStaffAttendance(true);

    const staffTabs = ['Staff_Attendance ', 'Staff_Attendance', 'Staff Attendance', 'StaffAttendance', 'staff_attendance'];

    const parseGvizDate = (raw: any): string => {
      if (!raw) return '';
      const m = String(raw).match(/Date\((\d+),(\d+),(\d+)/);
      if (m) {
        const y = m[1];
        const mo = String(Number(m[2]) + 1).padStart(2, '0');
        const d = String(m[3]).padStart(2, '0');
        return `${y}-${mo}-${d}`;
      }
      return String(raw).trim();
    };

    const parseGvizTime = (raw: any, isCheckOut = false): string | undefined => {
      if (!raw) return undefined;
      const s = String(raw).trim();
      const m = s.match(/Date\(\d+,\d+,\d+,(\d+),(\d+)/);
      if (m) {
        let h = Number(m[1]);
        const min = String(m[2]).padStart(2, '0');
        if (isCheckOut && h >= 1 && h <= 6) h += 12;
        const ampm = h >= 12 ? 'PM' : 'AM';
        const displayH = h % 12 || 12;
        return `${String(displayH).padStart(2, '0')}:${min} ${ampm}`;
      }
      const m2 = s.match(/^(\d{1,2}):(\d{2})$/);
      if (m2) {
        let h = Number(m2[1]);
        const min = m2[2];
        if (isCheckOut && h >= 1 && h <= 6) h += 12;
        const ampm = h >= 12 ? 'PM' : 'AM';
        const displayH = h % 12 || 12;
        return `${String(displayH).padStart(2, '0')}:${min} ${ampm}`;
      }
      return s;
    };

    let sheetRecords: StaffAttendanceRecord[] = [];
    let foundSheet = false;

    // Fetch via private backend proxy
    try {
      const res = await fetch(`/api/sheet-data/staff_attendance?fresh=1&_t=${Date.now()}`, {
        credentials: 'include',
        headers: getStaffAuthHeaders(false),
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const data = await res.json();
        const rows = Array.isArray(data?.rows) ? data.rows : [];
        if (rows.length > 0) {
          foundSheet = true;
          const pickField = (row: Record<string, any>, names: string[]): any => {
            if (!row || typeof row !== 'object') return undefined;
            const keys = Object.keys(row);
            for (const n of names) {
              const hit = keys.find((k) => k.trim().toLowerCase() === n || k.trim().toLowerCase().includes(n));
              if (hit !== undefined && row[hit] !== undefined && row[hit] !== null && String(row[hit]).trim() !== '') {
                return row[hit];
              }
            }
            return undefined;
          };

          const parsedList: StaffAttendanceRecord[] = [];
          for (const r of rows) {
            if (!r || typeof r !== 'object') continue;
            const vals = Object.values(r);
            const recUserId = String(pickField(r, ['user_id', 'uid', 'user']) ?? vals[2] ?? vals[0] ?? '').trim();
            const recName = String(pickField(r, ['name']) ?? vals[1] ?? 'Staff Member').trim();
            const rawDateVal = pickField(r, ['date']) ?? vals[4];
            const recDate = parseGvizDate(rawDateVal) || String(rawDateVal || '').trim();
            if (!recUserId || !recDate || recUserId.toLowerCase() === 'user_id') continue;

            const recId = String(pickField(r, ['id']) ?? `STAFF-ATT-${recUserId}-${recDate}`).trim();
            const rawInVal = pickField(r, ['check_in']) ?? vals[5];
            const rawOutVal = pickField(r, ['check_out']) ?? vals[6];
            const parsedIn = parseGvizTime(rawInVal, false) || (rawInVal ? String(rawInVal).trim() : undefined);
            const parsedOut = parseGvizTime(rawOutVal, true) || (rawOutVal ? String(rawOutVal).trim() : undefined);

            parsedList.push({
              id: recId,
              user_id: recUserId,
              name: recName,
              designation: String(pickField(r, ['desig']) ?? vals[3] ?? 'Teacher').trim(),
              date: recDate,
              check_in_time: parsedIn,
              check_out_time: parsedOut,
              status: String(pickField(r, ['status']) ?? vals[7] ?? 'Present').trim() as any,
              method: String(pickField(r, ['method']) ?? vals[10] ?? 'School QR Scan').trim() as any,
              location: String(pickField(r, ['loc']) ?? vals[11] ?? 'School Campus').trim(),
              remark: String(pickField(r, ['rem', 'note']) ?? vals[12] ?? '').trim(),
              timestamp: Date.now(),
              created_at: getLocalTimestamp(),
            });
          }
          sheetRecords = parsedList;
        }
      }
    } catch (gvizErr) {
      console.warn('Server Staff_Attendance fetch check:', gvizErr);
    }

    let finalList: StaffAttendanceRecord[] = [];

    if (foundSheet && sheetRecords.length > 0) {
      // 1. Google Sheet HAS DATA: As requested by user, ONLY show the Google Sheet data!
      // Discard any phantom local/mock records that are not in the sheet.
      finalList = sheetRecords.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

      // If a check-in just happened in this exact browser session within the last 30 seconds
      // and hasn't yet shown up in the sheet query due to Google CDN delay, preserve it
      const recentSessionCheckIns = staffAttendanceList.filter((r) => {
        const isRecent = r.timestamp && Date.now() - r.timestamp < 30000;
        const existsInSheet = sheetRecords.some(
          (sr) => sr.user_id === r.user_id && sr.date === r.date
        );
        return isRecent && !existsInSheet;
      });

      if (recentSessionCheckIns.length > 0) {
        finalList = [...recentSessionCheckIns, ...finalList];
      }

      // Save this authoritative sheet data into Phone Memory (localStorage + IndexedDB) so next time the app opens,
      // it loads this exact sheet data from phone storage without waiting!
      saveToPhoneMemory(CACHE_KEY_STAFF_ATTENDANCE, finalList);

      setStaffAttendanceList(finalList);
    } else {
      // 2. Google Sheet is completely empty or network offline:
      // ONLY then fallback to cached data from phone storage!
      try {
        const cached = localStorage.getItem(CACHE_KEY_STAFF_ATTENDANCE);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            finalList = parsed;
            setStaffAttendanceList(finalList);
          }
        }
      } catch {}
    }

    if (!silent) setLoadingStaffAttendance(false);
    return finalList;
  };

  const handleStaffCheckInSuccess = async (rec: Partial<StaffAttendanceRecord>, isCheckOut = false) => {
    const now = new Date();
    const dateStr = rec.date || getLocalDateYMD(now);
    const timeStr = rec.check_in_time || now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
    const recId = rec.id || `STAFF-ATT-${rec.user_id}-${dateStr}`;

    const targetUid = String(rec.user_id || '').trim().toLowerCase();
    const targetName = String(rec.name || '').trim().toLowerCase();
    const existingRecord = staffAttendanceList.find(
      (a) =>
        a.id === recId ||
        (a.date === dateStr &&
          ((targetUid && String(a.user_id || '').trim().toLowerCase() === targetUid) ||
           (targetName && String(a.name || '').trim().toLowerCase() === targetName)))
    );

    const checkInTime = isCheckOut
      ? (existingRecord?.check_in_time || rec.check_in_time || timeStr)
      : (rec.check_in_time || timeStr);

    const checkOutTime = isCheckOut
      ? (rec.check_out_time || timeStr)
      : existingRecord?.check_out_time;

    const newRecord: StaffAttendanceRecord = {
      id: recId,
      user_id: String(rec.user_id || ''),
      username: rec.username || '',
      name: rec.name || 'Staff Member',
      designation: rec.designation || 'Teacher',
      date: dateStr,
      check_in_time: checkInTime,
      check_out_time: checkOutTime,
      status: rec.status || 'Present',
      method: rec.method || 'School QR Scan',
      school_code: rec.school_code || `${schoolCfg.schoolCode}-CAMPUS-2026`,
      location: rec.location || 'School Campus Gate',
      remark: rec.remark || '',
      timestamp: Date.now(),
      created_at: existingRecord?.created_at || getLocalTimestamp(),
    };

    setStaffAttendanceList((prev) => {
      const idx = prev.findIndex(
        (a) =>
          a.id === recId ||
          (a.date === dateStr &&
            ((targetUid && String(a.user_id || '').trim().toLowerCase() === targetUid) ||
             (targetName && String(a.name || '').trim().toLowerCase() === targetName)))
      );
      let updated: StaffAttendanceRecord[];
      if (idx >= 0) {
        updated = [...prev];
        updated[idx] = {
          ...updated[idx],
          ...newRecord,
          check_in_time: updated[idx].check_in_time || newRecord.check_in_time,
          check_out_time: isCheckOut ? (rec.check_out_time || timeStr) : updated[idx].check_out_time,
        };
      } else {
        updated = [newRecord, ...prev];
      }
      saveToPhoneMemory(CACHE_KEY_STAFF_ATTENDANCE, updated);
      return updated;
    });

    // 1. Post to node server storage
    try {
      await fetch('/api/staff-attendance/checkin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newRecord),
      });
    } catch (e) {
      console.warn('Could not post staff attendance to server:', e);
    }

    // 2. Post to Google Apps Script forwarder & Google Sheet directly
    const appsScriptPayload = {
      action: 'recordStaffAttendance',
      ...newRecord,
      is_checkout: isCheckOut,
    };

    fetch('/api/forward-apps-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(appsScriptPayload),
    }).catch(() => {});

    try {
      const activeScriptUrl = getEffectiveApiUrl();
      fetch(activeScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(appsScriptPayload),
      }).catch(() => {});
    } catch {}

    setSyncToastMessage(
      isCheckOut
        ? `✅ प्रस्थान समय (${timeStr}) दर्ज हो गया!`
        : `✅ उपस्थिति (${timeStr}) सफलतापूर्वक दर्ज हुई!`
    );
    setTimeout(() => setSyncToastMessage(null), 3500);
  };

  // Today's attendance record for current logged-in teacher / manager / staff
  const myTodayAttendanceRecord = useMemo(() => {
    const activeStaff = teacherUser || managerUser;
    if (!activeStaff) return null;
    const myId = String(activeStaff.User_ID || activeStaff.Mobile_number || '').trim().toLowerCase();
    const myName = (activeStaff.Name || '').trim().toLowerCase();
    const myUsername = (activeStaff.Username || '').trim().toLowerCase();
    const todayStr = getLocalDateYMD();
    return staffAttendanceList.find((r) => {
      if (!r || r.date !== todayStr) return false;
      const rUid = String(r.user_id || '').trim().toLowerCase();
      const rName = String(r.name || '').trim().toLowerCase();
      const rUser = String(r.username || '').trim().toLowerCase();
      return (
        (myId && (rUid === myId || rUid.includes(myId) || myId.includes(rUid))) ||
        (myName && (rName === myName || rName.includes(myName) || myName.includes(rName))) ||
        (myUsername && rUser === myUsername)
      );
    }) || null;
  }, [staffAttendanceList, teacherUser, managerUser]);

  // Switch sections in Parent Portal cleanly with lazy loaders + Pro module guard
  const handleSelectParentSection = (sec: ParentSectionId) => {
    const reqMod = getRequiredModuleForParentSection(sec);
    if (!isModuleEnabled(license, reqMod)) {
      setUpgradeModalModule(reqMod);
      return;
    }
    if (sec === 'reportCard') {
      fetchReportCardAllData(false);
    } else if (sec === 'hallPass') {
      ensureHallPassConfigLoaded(false);
    } else if (sec === 'reviews') {
      refreshParentReviews(false);
    } else if (sec === 'gatePass') {
      refreshGatePasses(true).catch(() => {});
    }
    setParentActiveSection(sec);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Switch tabs in Teacher Portal cleanly with Pro module guard
  const handleSelectTeacherTab = (tab: TeacherTabId, preserveTimetableMode = false) => {
    const reqMod = getRequiredModuleForTeacherTab(tab);
    if (!isModuleEnabled(license, reqMod)) {
      setUpgradeModalModule(reqMod);
      return;
    }
    if (tab === 'timetable' && !preserveTimetableMode) {
      setTimetableInitialMode('my_schedule');
    }
    setTeacherPortalTab(tab);
    if (tab === 'assignments' || tab === 'timetable') {
      fetchAcademicsConfigFromServer(true)
        .then((cfg) => {
          if (cfg) setAcademicsConfig(cfg);
        })
        .catch(() => {});
    }
    if (tab === 'home') return;
    if (tab === 'tracker' && hwTrackerList.length === 0) {
      fetchHomeworkTracker(false, false);
    } else if (tab === 'submissions' && homeworkList.length === 0) {
      fetchHomework(true, false);
    } else if (tab === 'student_attendance' || tab === 'behavior') {
      if (behaviorList.length === 0) fetchStudentBehavior(false, false);
      syncTeacherQrAttendanceAccess(false, false);
    } else if (tab === 'staff_attendance' && staffAttendanceList.length === 0) {
      fetchStaffAttendance(true);
    } else if (tab === 'weekly_tests' || tab === 'report_card') {
      fetchReportCardAllData(false);
    } else if (tab === 'seating_plan') {
      ensureHallPassConfigLoaded(false);
      if (!teacherSeatingSnapshot) refreshTeacherSeatingDuty(false);
    } else if (tab === 'gate_pass') {
      refreshGatePasses(true).catch(() => {});
    } else if (tab === 'fee_recovery') {
      fetchFeeRecoveryBundle(true)
        .then((res) => {
          if (res?.snapshot) setFeeRecoverySnapshot(res.snapshot);
        })
        .catch(() => {});
      if (feeRecords.length === 0) fetchFeeCollection();
    }
  };

  const handleOpenTeacherTargetFromAssignment = (
    tab: TeacherTabId,
    openPeriodSubmission?: boolean
  ) => {
    const reqMod = getRequiredModuleForTeacherTab(tab);
    if (!isModuleEnabled(license, reqMod)) {
      setUpgradeModalModule(reqMod);
      return;
    }
    if (tab === 'timetable' && openPeriodSubmission) {
      setTimetableInitialMode('submit_periods');
      handleSelectTeacherTab(tab, true);
    } else {
      setTimetableInitialMode('my_schedule');
      handleSelectTeacherTab(tab);
    }
  };

  const openDriverPortalWithLicenseGuard = () => {
    if (!isModuleEnabled(license, 'vanTracking')) {
      setUpgradeModalModule('vanTracking');
      return;
    }
    setActiveTab('driver');
  };

  // Auto-guard if an active tab/section becomes locked via live Master Control refresh
  useEffect(() => {
    if (activeTab === 'driver' && !isModuleEnabled(license, 'vanTracking')) {
      setActiveTab('home');
      setUpgradeModalModule('vanTracking');
    }
    if (activeTab === 'manager' && managerTab !== 'home') {
      const req = getRequiredModuleForManagerTab(managerTab);
      if (!isModuleEnabled(license, req)) {
        setManagerTab('home');
      }
    }
    if (activeTab === 'teacher' && teacherPortalTab !== 'home') {
      const req = getRequiredModuleForTeacherTab(teacherPortalTab);
      if (!isModuleEnabled(license, req)) {
        setTeacherPortalTab('home');
      }
    }
    if (activeTab === 'parent' && parentActiveSection !== 'overview') {
      const req = getRequiredModuleForParentSection(parentActiveSection);
      if (!isModuleEnabled(license, req)) {
        setParentActiveSection('overview');
      }
    }
  }, [license, activeTab, managerTab, teacherPortalTab, parentActiveSection]);

  // Fetch Users records from Google Sheets (Users sheet)
  const fetchUsers = async (): Promise<SchoolUser[]> => {
    if (usersList.length === 0) {
      setLoadingUsers(true);
    }
    try {
      // 1. Read local and server overrides for teacher class assignments
      let assignedMap: Record<string, string> = {};
      try {
        const saved = localStorage.getItem('evs_custom_teacher_class_assignments');
        if (saved) assignedMap = { ...assignedMap, ...JSON.parse(saved) };
      } catch {}

      try {
        const sRes = await fetch('/api/teacher-class-assignments');
        if (sRes.ok) {
          const sData = await sRes.json();
          if (sData?.assignments && typeof sData.assignments === 'object') {
            assignedMap = { ...assignedMap, ...sData.assignments };
            try {
              localStorage.setItem('evs_custom_teacher_class_assignments', JSON.stringify(assignedMap));
            } catch {}
          }
        }
      } catch {}

      let teacherProfilesMap: Record<string, any> = {};
      try {
        teacherProfilesMap = await fetchTeacherProfilesFromServer(getEffectiveApiUrl(), false);
      } catch {}

      // 2. Fetch password-stripped Users via private backend proxy
      const res = await fetch(`/api/sheet-data/users_safe?_t=${Date.now()}`, {
        credentials: 'include',
        headers: getStaffAuthHeaders(false),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return [];
      const data = await res.json();
      const rows = Array.isArray(data?.rows) ? data.rows : [];
      const userRecords: SchoolUser[] = [];

      for (const r of rows) {
        if (!r || typeof r !== 'object') continue;
        const uId = String(r.User_ID ?? r.user_id ?? '').trim();
        const mobile = String(r.Mobile_number ?? r.mobile_number ?? r.Mobile ?? '').trim();
        const username = String(r.Username ?? r.username ?? '').trim();
        const name = String(r.Name ?? r.name ?? '').trim();
        const designation = String(r.Designation ?? r.designation ?? '').trim();
        let assignedClass = String(r.Assigned_Class ?? r.assigned_class ?? '').trim();
        const lastAiRun = String(r.Last_AI_Run ?? r.last_ai_run ?? '').trim();
        let assignedSubjects = String(r.Assigned_Subjects ?? r.assigned_subjects ?? '').trim();
        let department = String(r.Department ?? r.department ?? '').trim();
        let teacherPhoto = String(r.Teacher_Photo ?? r.teacher_photo ?? '').trim();

        // Check if override exists in assignedMap (case-insensitive keys for User_ID, Username, Name, Mobile)
        const keysToCheck = [
          uId,
          uId.toLowerCase(),
          username,
          username.toLowerCase(),
          name,
          name.toLowerCase(),
          mobile,
        ];
        for (const k of keysToCheck) {
          if (k && assignedMap[k] !== undefined && String(assignedMap[k]).trim()) {
            assignedClass = String(assignedMap[k]).trim();
            break;
          }
        }

        const profOverride = findTeacherProfileInMap(teacherProfilesMap, {
          userId: uId,
          username,
          name,
        });
        if (profOverride) {
          if (profOverride.assigned_subjects !== undefined && profOverride.assigned_subjects !== '') {
            assignedSubjects = String(profOverride.assigned_subjects).trim();
          }
          if (profOverride.department !== undefined && profOverride.department !== '') {
            department = String(profOverride.department).trim();
          }
          if (profOverride.teacher_photo !== undefined && profOverride.teacher_photo !== '') {
            teacherPhoto = String(profOverride.teacher_photo).trim();
          }
        }

        if (uId || username || mobile || name) {
          userRecords.push({
            User_ID: uId,
            Mobile_number: mobile,
            Username: username,
            Password: '',
            Name: name,
            Designation: designation,
            Assigned_Class: assignedClass,
            Assigned_Subjects: assignedSubjects,
            Department: department,
            Teacher_Photo: teacherPhoto,
            Last_AI_Run: lastAiRun,
          });
        }
      }
      setUsersList(userRecords);
      saveToPhoneMemory(CACHE_KEY_USERS, userRecords);

      // If active teacherUser is logged in, sync their Assigned_Class & profile metadata immediately!
      if (teacherUser) {
        const myUid = String(teacherUser.User_ID || '').toLowerCase();
        const myUname = String(teacherUser.Username || '').toLowerCase();
        const myNm = String(teacherUser.Name || '').toLowerCase();
        const updatedMe = userRecords.find(
          (u) =>
            (myUid && String(u.User_ID || '').toLowerCase() === myUid) ||
            (myUname && String(u.Username || '').toLowerCase() === myUname) ||
            (myNm && String(u.Name || '').toLowerCase() === myNm)
        );
        if (updatedMe) {
          setTeacherUser((prev) => {
            if (!prev) return prev;
            const upd = {
              ...prev,
              Assigned_Class: updatedMe.Assigned_Class || prev.Assigned_Class,
              Assigned_Subjects: updatedMe.Assigned_Subjects ?? prev.Assigned_Subjects,
              Department: updatedMe.Department ?? prev.Department,
              Teacher_Photo: updatedMe.Teacher_Photo ?? prev.Teacher_Photo,
            };
            try {
              localStorage.setItem('evs_teacher_user', JSON.stringify(upd));
            } catch {}
            return upd;
          });
        }
      }

      return userRecords;
    } catch (err) {
      console.warn('Could not fetch Users sheet:', err);
      return [];
    } finally {
      setLoadingUsers(false);
    }
  };

  // Format Class ID to human-readable Class Name (e.g. C12 -> 8th)
  const getClassName = (classIdOrName: string | null | undefined): string => {
    if (!classIdOrName) return 'N/A';
    const str = String(classIdOrName).trim();
    if (str.toLowerCase() === 'all') return 'All Classes';

    // Check direct match
    if (classMap[str]) return String(classMap[str]);
    if (classMap[str.toUpperCase()]) return String(classMap[str.toUpperCase()]);

    // Case-insensitive lookup
    const found = Object.entries(classMap).find(
      ([k]) => k.toLowerCase() === str.toLowerCase()
    );
    if (found && found[1]) return String(found[1]);

    // Already a name or custom name
    return str;
  };

  // Dynamic Teacher Fee Recovery Role (Admin/Manager can turn ON/OFF or assign Fee Incharge dynamically)
  const teacherRecoveryRole = useMemo(
    () => resolveUserFeeRecoveryRole(teacherUser, feeRecoverySnapshot.config),
    [teacherUser, feeRecoverySnapshot.config]
  );

  const teacherRecoveryDueCount = useMemo(() => {
    if (!teacherUser || teacherRecoveryRole === 'none') return 0;
    const isFullScope = teacherRecoveryRole === 'admin' || teacherRecoveryRole === 'fee_incharge';
    const assignedVal = activeTeacherAssignedClass || teacherUser.Assigned_Class || '';
    return students.filter((st) => {
      if (!isFullScope && !classMatchesTeacherScope(st.Class, assignedVal, getClassName)) {
        return false;
      }
      const due = Number(feeBalances[normalizeStudentId(st.Student_ID)] ?? 0);
      return due > 0;
    }).length;
  }, [teacherUser, teacherRecoveryRole, activeTeacherAssignedClass, students, feeBalances, classMap]);

  useEffect(() => {
    if (teacherPortalTab === 'fee_recovery' && teacherRecoveryRole === 'none') {
      setTeacherPortalTab('home');
      try {
        localStorage.setItem('evs_teacher_portal_tab', 'home');
      } catch {}
    }
  }, [teacherPortalTab, teacherRecoveryRole]);

  // Get student balance: Total Session Fee - Total Paid Amount (negative if advance, e.g. 600 - 700 = -100)
  const getStudentBalance = (student: Student | null | undefined): number => {
    if (!student) return 0;
    const metrics = computeStudentFeeMetrics(student, feeRecords);
    return metrics.dueBalance;
  };

  const teacherAssignedRooms = useMemo(() => {
    if (!teacherUser) return [];
    return findTeacherAssignedRooms({
      snapshot: teacherSeatingSnapshot,
      historyEntries: teacherSeatingHistory,
      students,
      getClassName,
      config: hallPassConfig,
      teacherId: teacherUser.User_ID,
      teacherName: teacherUser.Name,
      teacherUsername: teacherUser.Username,
    });
  }, [
    teacherUser,
    teacherSeatingSnapshot,
    teacherSeatingHistory,
    students,
    hallPassConfig,
    classMap,
  ]);

  const syncInFlightRef = useRef<boolean>(false);

  // Phone-Memory-First Synchronization:
  // Loads from Google Sheets & Server into Phone Memory (localStorage + IndexedDB) on first setup, manual sync, or GitHub update.
  const syncAllData = async (manual = false, forceFullAll = false) => {
    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    setIsBackgroundSyncing(true);
    if (manual || forceFullAll) {
      invalidateSeatingPlanCache();
      invalidateHallPassCache();
      invalidateReportCardCache();
      loadedModulesRef.current = {
        reportCard: false,
        hallPass: false,
        parentReviews: false,
        qrAccess: false,
      };
    }
    if (manual) {
      setSyncToastMessage('डेटा सिंक किया जा रहा है... (Syncing fresh records)');
    }
    try {
      // Run core data fetches in parallel so portal loads cleanly into Phone Memory
      const isParentMode = activeTab === 'parent' || parentLoggedIn;
      const shouldLoadAllModules = forceFullAll || manual || !isParentMode;
      const syncTasks: Promise<any>[] = [
        fetchStudents(true),
        fetchClasses(),
        fetchFeeCollection(),
        syncFeeWaiversWithServer(manual || forceFullAll),
        fetchSchoolNotices(),
        fetchHomework(true),
        fetchHomeworkTracker(),
        fetchStudentBehavior(),
        refreshParentReviews(manual || forceFullAll),
        fetchFeePromisesFromServer(true)
          .then((res) => {
            if (Array.isArray(res?.promises)) setFeePromises(res.promises);
          })
          .catch(() => null),
      ];

      // On first seed, GitHub update, manual sync, or staff portal load: reload ALL modules into Phone Memory
      if (shouldLoadAllModules) {
        syncTasks.push(
          fetchFeeMaster(),
          fetchUsers(),
          fetchStaffAttendance(true),
          fetchReportCardAllData(true),
          syncSchoolLocationFromServer().catch(() => null),
          fetchAcademicsConfigFromServer(true)
            .then((cfg) => {
              if (cfg) {
                setAcademicsConfig(cfg);
                if (cfg.studentOverrides && Object.keys(cfg.studentOverrides).length > 0) {
                  setStudents((prev) => applyAcademicOverridesToStudents(prev, cfg.studentOverrides));
                }
              }
            })
            .catch(() => null)
        );
      }

      await Promise.allSettled(syncTasks);
      const now = Date.now();
      setLastSyncTimestamp(now);
      await saveRawToPhoneMemory(CACHE_KEY_TIMESTAMP, String(now));
      const runningBuildId = typeof __APP_BUILD_ID__ !== 'undefined' && __APP_BUILD_ID__ ? String(__APP_BUILD_ID__) : 'dev';
      if (runningBuildId !== 'dev') {
        setSyncedBuildSignature(runningBuildId);
      }

      if (manual) {
        setSyncToastMessage('✅ ताज़ा डेटा फोन मेमोरी में सफलतापूर्वक अपडेट हो गया!');
        setTimeout(() => setSyncToastMessage(null), 3000);
      }
    } catch (err) {
      console.warn('Sync failed:', err);
      if (manual) {
        setSyncToastMessage('सिंक में त्रुटि हुई, फोन मेमोरी डेटा सुरक्षित है।');
        setTimeout(() => setSyncToastMessage(null), 3500);
      }
    } finally {
      setIsBackgroundSyncing(false);
      syncInFlightRef.current = false;
    }
  };

  // Formatted label for last sync time
  const getSyncTimeLabel = (): string => {
    if (!lastSyncTimestamp) return 'सिंक नहीं हुआ';
    const elapsedMinutes = Math.floor((Date.now() - lastSyncTimestamp) / 60000);
    if (elapsedMinutes < 1) return 'अभी-अभी';
    if (elapsedMinutes < 60) return `${elapsedMinutes}m पहले`;
    const elapsedHours = Math.floor(elapsedMinutes / 60);
    return `${elapsedHours}h पहले`;
  };

  // Sync a single student to Google Sheet
  const syncStudentToSheet = async (studentToSync: Student): Promise<{ success: boolean; error?: string; photoUrl?: string }> => {
    const cleanPhoto = String(studentToSync.Student_Photo || '').trim();
    const payload = {
      appsScriptUrl: getEffectiveApiUrl(),
      action: 'addStudent',
      student_id: studentToSync.Student_ID,
      admission_number: studentToSync.Admission_Number,
      roll_number: studentToSync.Roll_Number,
      student_name: studentToSync.Student_Name,
      class: studentToSync.Class,
      father_name: studentToSync.Father_Name,
      mother_name: studentToSync.Mother_Name,
      parent_mobile: studentToSync.Parent_Mobile,
      village: studentToSync['Village/rRoute'] || studentToSync.Village || '',
      village_route: studentToSync['Village/rRoute'] || studentToSync.Village || '',
      student_photo: cleanPhoto,
      clear_photo: !cleanPhoto,
      balance_amount: studentToSync.Balance_Amount || 0,
      session_start_month: studentToSync.Session_Start_Month || 'April',
      fee_waiver: (studentToSync as any).Fee_Waiver || '',
      gender: studentToSync.Gender || '',
    };

    let syncSuccess = false;
    let syncErrorDetail = '';
    let resolvedPhotoUrl = cleanPhoto;

    // Step A: Primary via server proxy (avoids CORS restrictions and attaches API secret)
    try {
      const proxyRes = await fetch('/api/forward-apps-script', {
        method: 'POST',
        credentials: 'include',
        headers: getStaffAuthHeaders(true),
        body: JSON.stringify(payload),
      });
      if (proxyRes.ok) {
        const data = await proxyRes.json();
        if (data.success) {
          syncSuccess = true;
          const returnedUrl = String(data?.data?.photo_url || data?.data?.photoUrl || '').trim();
          if (returnedUrl) resolvedPhotoUrl = returnedUrl;
        } else {
          syncErrorDetail = data.error || '';
        }
      } else {
        const errJson = await proxyRes.json().catch(() => null);
        syncErrorDetail = errJson?.error || `HTTP ${proxyRes.status}`;
      }
    } catch (e: any) {
      syncErrorDetail = e.message || '';
    }

    // Step B: Direct fallback if proxy was not successful
    if (!syncSuccess) {
      try {
        const directUrl = getEffectiveApiUrl();
        const directRes = await fetch(directUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(payload),
        });
        if (directRes.ok) {
          const directText = await directRes.text();
          if (directText.includes('success') || directText.includes('Student added')) {
            syncSuccess = true;
            try {
              const directJson = JSON.parse(directText);
              const returnedUrl = String(directJson?.photo_url || directJson?.photoUrl || '').trim();
              if (returnedUrl) resolvedPhotoUrl = returnedUrl;
            } catch {}
          }
        }
      } catch (directErr: any) {
        if (!syncErrorDetail) syncErrorDetail = directErr.message || '';
      }
    }

    if (syncSuccess) {
      const targetIdLower = String(studentToSync.Student_ID).toLowerCase().trim();
      const shouldUpdatePhoto = Boolean(resolvedPhotoUrl && resolvedPhotoUrl !== cleanPhoto);
      if (shouldUpdatePhoto) {
        saveStudentPhoto(studentToSync.Student_ID, resolvedPhotoUrl);
      }

      // Mark as sheet synced in state and storage
      setStudents((prev) =>
        prev.map((st) =>
          String(st.Student_ID).toLowerCase().trim() === targetIdLower
            ? {
                ...st,
                _sheetSynced: true,
                ...(shouldUpdatePhoto ? { Student_Photo: resolvedPhotoUrl } : {}),
              }
            : st
        )
      );
      if (shouldUpdatePhoto) {
        setSelectedStudentDetail((prev) =>
          prev && String(prev.Student_ID).toLowerCase().trim() === targetIdLower
            ? { ...prev, Student_Photo: resolvedPhotoUrl }
            : prev
        );
      }
      try {
        const saved = localStorage.getItem('evs_custom_students');
        if (saved) {
          const list: any[] = JSON.parse(saved);
          const updated = list.map((st) =>
            String(st.Student_ID).toLowerCase().trim() === targetIdLower
              ? {
                  ...st,
                  _sheetSynced: true,
                  ...(shouldUpdatePhoto ? { Student_Photo: resolvedPhotoUrl } : {}),
                }
              : st
          );
          localStorage.setItem('evs_custom_students', JSON.stringify(updated));
        }
      } catch {}
      // Refresh students silently in background to pull the latest sheet data
      setTimeout(() => fetchStudents(true), 1500);
    }

    return { success: syncSuccess, error: syncErrorDetail, photoUrl: resolvedPhotoUrl };
  };

  // Sync all pending unsynced custom students
  const syncAllPendingStudentsToSheet = async () => {
    const pending = students.filter((s) => (s as any)._isCustom && !(s as any)._sheetSynced);
    if (pending.length === 0) {
      setStudentNotificationSuccess('सभी छात्र पहले से ही Google Sheet से सिंक हैं!');
      setTimeout(() => setStudentNotificationSuccess(null), 3500);
      return;
    }
    setStudentNotificationSuccess(`${pending.length} लंबित छात्रों को Google Sheet में सिंक किया जा रहा है...`);
    let successCount = 0;
    for (const st of pending) {
      const res = await syncStudentToSheet(st);
      if (res.success) successCount++;
    }
    setStudentNotificationSuccess(`✅ ${successCount}/${pending.length} छात्र Google Sheet ('Students' टैब) में सिंक हो गए!`);
    setTimeout(() => setStudentNotificationSuccess(null), 5000);
  };

  // Manager: Handle Add Student with optimistic UI, local persistence and dual-channel Google Sheet sync
  const handleStudentAdded = async (newStudent: Student, sendWhatsApp = false): Promise<{ success: boolean; error?: string }> => {
    // 1. Tag student as custom and locally stored
    const customStudent: Student = {
      ...newStudent,
      _isCustom: true,
      _createdAt: getLocalTimestamp(),
      _sheetSynced: false,
    } as any;

    // 2. Persist in evs_custom_students so it is NEVER lost on page reload or GViz background fetch
    try {
      const saved = localStorage.getItem('evs_custom_students');
      const list: Student[] = saved ? JSON.parse(saved) : [];
      const updatedList = [
        customStudent,
        ...list.filter(
          (s) => String(s.Student_ID).toLowerCase().trim() !== String(newStudent.Student_ID).toLowerCase().trim()
        ),
      ];
      localStorage.setItem('evs_custom_students', JSON.stringify(updatedList));
    } catch (e) {
      console.warn('Error saving custom students list:', e);
    }

    // 3. Optimistically update local students state and CACHE_KEY_STUDENTS (in-place if updating)
    setStudents((prev) => {
      const existsIndex = prev.findIndex(
        (s) => String(s.Student_ID).toLowerCase().trim() === String(newStudent.Student_ID).toLowerCase().trim()
      );
      let updated: Student[];
      if (existsIndex >= 0) {
        updated = [...prev];
        updated[existsIndex] = { ...prev[existsIndex], ...customStudent };
      } else {
        updated = [customStudent, ...prev];
      }
      saveToPhoneMemory(CACHE_KEY_STUDENTS, updated);
      return updated;
    });

    // Also update selectedStudentDetail & local customPhotos override so photo edits/clears show immediately
    saveStudentPhoto(newStudent.Student_ID, String(newStudent.Student_Photo || '').trim());
    setSelectedStudentDetail((prev) => {
      if (prev && String(prev.Student_ID).toLowerCase().trim() === String(newStudent.Student_ID).toLowerCase().trim()) {
        return { ...prev, ...customStudent };
      }
      return prev;
    });

    setStudentNotificationSuccess(`छात्र ${newStudent.Student_Name} (${newStudent.Admission_Number || newStudent.Student_ID}) पोर्टल में सुरक्षित हो गया है! Google Sheet में सिंक किया जा रहा है...`);

    // 4. Sync to Google Sheet via syncStudentToSheet
    const syncResult = await syncStudentToSheet(customStudent);

    if (syncResult.success) {
      setStudentNotificationSuccess(`✅ छात्र ${newStudent.Student_Name} (${newStudent.Admission_Number || newStudent.Student_ID}) Google Sheet ('Students' टैब) व पोर्टल में सफलतापूर्वक जुड़ गया है!`);
      setTimeout(() => setStudentNotificationSuccess(null), 5000);
    } else {
      setStudentNotificationSuccess(
        `⚡ छात्र ${newStudent.Student_Name} पोर्टल में सुरक्षित हो गया है! Google Sheet सिंक लंबित है (Apps Script URL कनेक्ट करें)।`
      );
      setTimeout(() => setStudentNotificationSuccess(null), 8000);
    }

    // 5. Optional WhatsApp notification to parent
    if (sendWhatsApp && newStudent.Parent_Mobile) {
      const cleanMobile = String(newStudent.Parent_Mobile).replace(/\D/g, '');
      const msg =
        `*${schoolCfg.schoolName} — Admission Confirmation*\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `*Assalamualaikum, Respected Parent,*\n\n` +
        `We are pleased to welcome your ward to ${schoolCfg.schoolDisplayName}. Registration details are as follows:\n\n` +
        `👤 *Student Name:* *${newStudent.Student_Name}*\n` +
        `🆔 *Student ID:* ${newStudent.Student_ID}\n` +
        `📝 *Admission No:* ${newStudent.Admission_Number || 'N/A'}\n` +
        `🔢 *Roll No:* ${newStudent.Roll_Number || 'N/A'}\n` +
        `👨‍👩‍👦 *Parent / Guardian:* ${newStudent.Father_Name || newStudent.Mother_Name || 'N/A'}\n` +
        `📱 *Registered Mobile:* ${newStudent.Parent_Mobile}\n\n` +
        `You may log in to the *Parent Portal* using your registered mobile number to track daily attendance, homework, and fee details.\n` +
        `_(अपने पंजीकृत मोबाइल नंबर से लॉगिन करके बच्चे की दैनिक उपस्थिति, गृहकार्य व शुल्क की जानकारी देख सकते हैं।)_\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `_Warm Regards,_\n` +
        `*Admissions Office — ${schoolCfg.schoolDisplayName}*`;
      const encoded = encodeURIComponent(msg);
      const waUrl = cleanMobile.length >= 10
        ? `https://wa.me/91${cleanMobile.slice(-10)}?text=${encoded}`
        : `https://wa.me/?text=${encoded}`;
      window.open(waUrl, '_blank');
    }

    // Broadcast real-time update to all tabs and devices
    realtimeSync.broadcastUpdate('student', 'addStudent', newStudent);

    return syncResult;
  };

  // Manager: Delete student from portal and Google Sheet
  const handleDeleteStudent = async (studentId: string, studentName: string): Promise<boolean> => {
    const sId = String(studentId || '').trim();
    if (!sId) return false;
    setIsDeletingStudent(true);

    // 1. Persist to localStorage evs_deleted_students
    try {
      const stored = JSON.parse(localStorage.getItem('evs_deleted_students') || '[]');
      const list = Array.isArray(stored) ? stored : [];
      if (!list.map((x: string) => String(x).toLowerCase()).includes(sId.toLowerCase())) {
        list.push(sId);
        localStorage.setItem('evs_deleted_students', JSON.stringify(list));
      }
    } catch {}

    // 2. Remove from local students state immediately
    setStudents((prev) => {
      const updated = prev.filter((s) => String(s.Student_ID || '').trim().toLowerCase() !== sId.toLowerCase());
      saveToPhoneMemory(CACHE_KEY_STUDENTS, updated);
      return updated;
    });

    // 3. Remove from evs_custom_students in localStorage
    try {
      const saved = localStorage.getItem('evs_custom_students');
      if (saved) {
        const list: any[] = JSON.parse(saved);
        const filtered = list.filter((s) => String(s.Student_ID || '').trim().toLowerCase() !== sId.toLowerCase());
        localStorage.setItem('evs_custom_students', JSON.stringify(filtered));
      }
    } catch {}

    // 4. Clear selected student modal if open
    setSelectedStudentDetail((prev) => {
      if (prev && String(prev.Student_ID || '').trim().toLowerCase() === sId.toLowerCase()) {
        return null;
      }
      return prev;
    });

    // 5. Persist to backend server deleted students endpoint
    try {
      await fetch('/api/deleted-students', {
        method: 'POST',
        credentials: 'include',
        headers: getStaffAuthHeaders(true),
        body: JSON.stringify({ student_id: sId }),
      });
    } catch {}

    // 6. Forward delete request to Google Apps Script
    try {
      await fetch('/api/forward-apps-script', {
        method: 'POST',
        credentials: 'include',
        headers: getStaffAuthHeaders(true),
        body: JSON.stringify({
          action: 'deleteStudent',
          student_id: sId,
          appsScriptUrl: getEffectiveApiUrl(),
        }),
      });
    } catch (err) {
      console.warn('Could not forward delete request to Google Apps Script:', err);
    }

    // 7. Broadcast real-time update to all tabs and devices
    realtimeSync.broadcastUpdate('student', 'deleteStudent', { studentId: sId });

    setStudentToDelete(null);
    setIsDeletingStudent(false);
    setStudentNotificationSuccess(`छात्र "${studentName || sId}" को पोर्टल से सफलतापूर्वक हटा दिया गया!`);
    setTimeout(() => setStudentNotificationSuccess(null), 4000);
    return true;
  };

  // Instant Phone-Memory Launch + GitHub-Update-Triggered Full Reload + Live WebSocket Push
  useEffect(() => {
    let isMounted = true;

    // 1. Hydrate oversized datasets from IndexedDB Phone Memory in ~5-15ms and ONLY reload all sheets
    // if (a) this is the very first load on this phone, OR (b) a new GitHub update/build arrived.
    const bootstrapPhoneMemory = async () => {
      const pendingPostUpdate = consumePendingFullReloadAfterUpdate();
      const runningBuildId =
        typeof __APP_BUILD_ID__ !== 'undefined' && __APP_BUILD_ID__ ? String(__APP_BUILD_ID__) : 'dev';
      const prevBuildSig = getSyncedBuildSignature();
      const isBuildUpdated = Boolean(prevBuildSig && runningBuildId !== 'dev' && prevBuildSig !== runningBuildId);

      let hasCachedStudents = students.length > 0;
      let hasCachedHomework = homeworkList.length > 0;
      let hasTimestamp = lastSyncTimestamp > 0;

      // Always hydrate any oversized or missing keys from IndexedDB Phone Memory
      const hydrated = await hydrateKeysFromIndexedDB([
        CACHE_KEY_STUDENTS,
        CACHE_KEY_HOMEWORK,
        CACHE_KEY_CLASSES,
        CACHE_KEY_FEES_RECORDS,
        CACHE_KEY_FEES_BALANCES,
        CACHE_KEY_HW_TRACKER,
        CACHE_KEY_BEHAVIOR,
        CACHE_KEY_USERS,
        CACHE_KEY_STAFF_ATTENDANCE,
        'evs_school_notices',
        'evs_weekly_subject_tests_v1',
        EXAM_MARKS_STORAGE_KEY,
        REPORT_CARD_META_STORAGE_KEY,
        REPORT_CARD_WORKFLOW_STORAGE_KEY,
        HALL_PASS_CONFIG_STORAGE_KEY,
        CACHE_KEY_TIMESTAMP,
      ]);
      if (!isMounted) return;

      if (!hasCachedStudents && Array.isArray(hydrated[CACHE_KEY_STUDENTS]) && hydrated[CACHE_KEY_STUDENTS].length > 0) {
        setStudents(hydrated[CACHE_KEY_STUDENTS]);
        hasCachedStudents = true;
      }
      if (!hasCachedHomework && Array.isArray(hydrated[CACHE_KEY_HOMEWORK]) && hydrated[CACHE_KEY_HOMEWORK].length > 0) {
        setHomeworkList(hydrated[CACHE_KEY_HOMEWORK]);
        hasCachedHomework = true;
      }
      if (hydrated[CACHE_KEY_CLASSES] && Object.keys(hydrated[CACHE_KEY_CLASSES]).length > 0) {
        setClassMap(hydrated[CACHE_KEY_CLASSES]);
      }
      if (feeRecords.length === 0 && Array.isArray(hydrated[CACHE_KEY_FEES_RECORDS]) && hydrated[CACHE_KEY_FEES_RECORDS].length > 0) {
        setFeeRecords(hydrated[CACHE_KEY_FEES_RECORDS]);
      }
      if (Object.keys(feeBalances).length === 0 && hydrated[CACHE_KEY_FEES_BALANCES]) {
        setFeeBalances(hydrated[CACHE_KEY_FEES_BALANCES]);
      }
      if (hwTrackerList.length === 0 && Array.isArray(hydrated[CACHE_KEY_HW_TRACKER]) && hydrated[CACHE_KEY_HW_TRACKER].length > 0) {
        setHwTrackerList(hydrated[CACHE_KEY_HW_TRACKER]);
      }
      if (behaviorList.length === 0 && Array.isArray(hydrated[CACHE_KEY_BEHAVIOR]) && hydrated[CACHE_KEY_BEHAVIOR].length > 0) {
        setBehaviorList(hydrated[CACHE_KEY_BEHAVIOR]);
      }
      if (usersList.length === 0 && Array.isArray(hydrated[CACHE_KEY_USERS]) && hydrated[CACHE_KEY_USERS].length > 0) {
        setUsersList(hydrated[CACHE_KEY_USERS].map((u: any) => ({ ...u, Password: '' })));
      }
      if (staffAttendanceList.length === 0 && Array.isArray(hydrated[CACHE_KEY_STAFF_ATTENDANCE]) && hydrated[CACHE_KEY_STAFF_ATTENDANCE].length > 0) {
        setStaffAttendanceList(hydrated[CACHE_KEY_STAFF_ATTENDANCE]);
      }
      if (Array.isArray(hydrated['evs_school_notices']) && hydrated['evs_school_notices'].length > 0 && schoolNotices === DEFAULT_SEED_NOTICES) {
        setSchoolNotices(hydrated['evs_school_notices']);
      }
      if (weeklyTestsList.length === 0 && Array.isArray(hydrated['evs_weekly_subject_tests_v1']) && hydrated['evs_weekly_subject_tests_v1'].length > 0) {
        setWeeklyTestsList(hydrated['evs_weekly_subject_tests_v1']);
      }
      if (examMarksList.length === 0 && Array.isArray(hydrated[EXAM_MARKS_STORAGE_KEY]) && hydrated[EXAM_MARKS_STORAGE_KEY].length > 0) {
        setExamMarksList(hydrated[EXAM_MARKS_STORAGE_KEY]);
      }
      if (Object.keys(reportCardMetaMap).length === 0 && hydrated[REPORT_CARD_META_STORAGE_KEY]) {
        setReportCardMetaMap(hydrated[REPORT_CARD_META_STORAGE_KEY]);
      }
      if (hydrated[REPORT_CARD_WORKFLOW_STORAGE_KEY]) {
        setReportCardWorkflow((prev) => ({ ...prev, ...hydrated[REPORT_CARD_WORKFLOW_STORAGE_KEY] }));
      }
      if (hydrated[HALL_PASS_CONFIG_STORAGE_KEY]) {
        setHallPassConfig((prev) => ({ ...prev, ...hydrated[HALL_PASS_CONFIG_STORAGE_KEY] }));
      }
      if (!hasTimestamp && hydrated[CACHE_KEY_TIMESTAMP]) {
        const ts = parseInt(String(hydrated[CACHE_KEY_TIMESTAMP]), 10) || 0;
        if (ts > 0) {
          setLastSyncTimestamp(ts);
          hasTimestamp = true;
        }
      }

      if (hasCachedStudents) setLoadingStudents(false);
      if (hasCachedHomework) setLoadingHomework(false);

      const needsFirstEverSeed = !hasTimestamp || (!hasCachedStudents && !hasCachedHomework);

      let deferredWaiverTimer: ReturnType<typeof setTimeout> | null = null;
      let deferredStaleSyncTimer: ReturnType<typeof setTimeout> | null = null;

      if (pendingPostUpdate || isBuildUpdated) {
        setSyncToastMessage('🔄 नया अपडेट मिला — पूरा स्कूल डेटा फोन मेमोरी में ताज़ा लोड हो रहा है...');
        await syncAllData(false, true);
        if (isMounted) {
          setSyncToastMessage('✅ नया अपडेट व पूरा स्कूल डेटा फोन मेमोरी में सेव हो गया!');
          setTimeout(() => setSyncToastMessage(null), 4000);
        }
      } else if (needsFirstEverSeed) {
        // First time opening on this phone: load full school data & save into Phone Memory
        await syncAllData(false, true);
      } else {
        // Phone memory already populated & NO app update -> 0.05s instant open!
        // Never re-download already-loaded datasets automatically; user has manual header Reload button whenever needed.
        setLoadingStudents(false);
        setLoadingHomework(false);
        if (!prevBuildSig && runningBuildId !== 'dev') {
          setSyncedBuildSignature(runningBuildId);
        }
      }

      return undefined;
    };

    let cleanupDeferred: (() => void) | undefined;
    bootstrapPhoneMemory().then((cleanup) => {
      cleanupDeferred = cleanup;
    });

    // 2. Listen for live GitHub update events from pwaUpdater (automatically performs full reload into Phone Memory)
    const handleGitHubUpdateFullReload = async () => {
      if (!isMounted) return;
      setSyncToastMessage('🆕 नया ऐप अपडेट मिला — पूरा डेटा ताज़ा लोड हो रहा है...');
      await syncAllData(false, true);
      if (isMounted) {
        setSyncToastMessage('✅ नया डेटा फोन मेमोरी में सफलतापूर्वक अपडेट हो गया!');
        setTimeout(() => setSyncToastMessage(null), 4000);
      }
    };
    window.addEventListener(GITHUB_FULL_RELOAD_EVENT, handleGitHubUpdateFullReload);

    // 3. Subscribe to real-time push updates ONLY from OTHER tabs or OTHER devices (skip redundant same-tab echoes)
    const unsubscribe = realtimeSync.subscribe((event) => {
      if (event.action === 'visibility_change' || event.action === 'window_focus') return;
      const isSameTab = Boolean(event.originTabId && event.originTabId === CLIENT_TAB_ID);

      if (event.entity === 'exam_seating_plan') {
        if (!isSameTab) {
          invalidateSeatingPlanCache();
        }
        refreshTeacherSeatingDuty(!isSameTab);
        return;
      }

      // Same-tab writes already updated local React state immediately — never re-fetch Google Sheets!
      if (isSameTab) {
        return;
      }

      console.log('[RealtimeSync] Cross-tab/device refresh for entity:', event.entity);
      if (event.entity === 'fee') {
        fetchFeeCollection();
      } else if (event.entity === 'student') {
        if (event.action === 'deleteStudent' && event.data?.studentId) {
          const delId = String(event.data.studentId).trim().toLowerCase();
          setStudents((prev) => prev.filter((s) => String(s.Student_ID || '').trim().toLowerCase() !== delId));
          try {
            const stored = JSON.parse(localStorage.getItem('evs_deleted_students') || '[]');
            const list = Array.isArray(stored) ? stored : [];
            if (!list.map((x: string) => String(x).toLowerCase()).includes(delId)) {
              list.push(delId);
              localStorage.setItem('evs_deleted_students', JSON.stringify(list));
            }
          } catch {}
        }
        fetchStudents(true);
        fetchFeeCollection();
      } else if (event.entity === 'homework') {
        fetchHomework(true);
        fetchHomeworkTracker();
      } else if (event.entity === 'behavior') {
        fetchStudentBehavior();
      } else if (event.entity === 'users') {
        fetchUsers();
      } else if (event.entity === 'hall_pass_config') {
        invalidateHallPassCache();
        ensureHallPassConfigLoaded(true);
      } else if (event.entity === 'fee_waivers') {
        syncFeeWaiversWithServer();
      } else if (event.entity === 'parent_reviews') {
        refreshParentReviews(true);
      } else if (event.entity === 'fee_promises') {
        invalidateFeePromisesCache();
        fetchFeePromisesFromServer(true)
          .then((res) => {
            if (Array.isArray(res?.promises)) setFeePromises(res.promises);
          })
          .catch(() => {});
        return;
      } else if (event.entity === 'fee_recovery') {
        fetchFeeRecoveryBundle(true)
          .then((res) => {
            if (res?.snapshot) setFeeRecoverySnapshot(res.snapshot);
          })
          .catch(() => {});
        return;
      } else if (event.entity === 'academics') {
        invalidateAcademicsCache();
        fetchAcademicsConfigFromServer(true)
          .then((cfg) => {
            if (cfg) {
              setAcademicsConfig(cfg);
              if (cfg.studentOverrides && Object.keys(cfg.studentOverrides).length > 0) {
                setStudents((prev) => applyAcademicOverridesToStudents(prev, cfg.studentOverrides));
              }
            }
          })
          .catch(() => {});
        return;
      } else if (event.entity === 'teacher_qr_attendance_access' || event.entity === 'report_card_workflow') {
        if (Date.now() - lastQrAccessMutationAtRef.current < 2500) {
          return;
        }
        if (event.details && typeof event.details.enabled === 'boolean') {
          const nextEnabled = Boolean(event.details.enabled);
          setTeacherQrAttendanceAllowed((prev) => (prev === nextEnabled ? prev : nextEnabled));
          try {
            localStorage.setItem('evs_teacher_qr_attendance_allowed', nextEnabled ? 'true' : 'false');
          } catch {}
        }
        invalidateReportCardCache();
        fetchReportCardWorkflowFromServer(true)
          .then((wf) => {
            if (wf) {
              setReportCardWorkflow(wf);
              if (typeof wf.accessConfig?.allowTeacherQrAttendance === 'boolean') {
                const nextQr = Boolean(wf.accessConfig.allowTeacherQrAttendance);
                setTeacherQrAttendanceAllowed((prev) => (prev === nextQr ? prev : nextQr));
                try {
                  localStorage.setItem('evs_teacher_qr_attendance_allowed', nextQr ? 'true' : 'false');
                } catch {}
              }
            }
          })
          .catch(() => {});
        return;
      } else if (event.entity === 'exam_marks' || event.entity === 'report_card_meta' || event.entity === 'weekly_tests') {
        invalidateReportCardCache();
        loadedModulesRef.current.reportCard = false;
        fetchReportCardAllData(true);
        return;
      } else if (event.entity === 'gate_passes') {
        refreshGatePasses(true).catch(() => {});
        return;
      } else {
        syncAllData(false, false);
      }

      setSyncToastMessage('⚡ लाइव अपडेट: नया डेटा अपने-आप रिफ्रेश हो गया!');
      setTimeout(() => setSyncToastMessage(null), 3000);
    });

    // Load Manager-controlled Teacher QR Attendance permission cleanly from cache or server once per session
    syncTeacherQrAttendanceAccess(false, false);

    // Sync Gate Pass config & passes cleanly on load
    fetchGatePassConfig()
      .then((cfg) => {
        if (isMounted && cfg) setGatePassConfig(cfg);
      })
      .catch(() => {});

    // Sync Academics, Sessions & Timetable configuration cleanly on load
    fetchAcademicsConfigFromServer(true)
      .then((cfg) => {
        if (isMounted && cfg) {
          setAcademicsConfig(cfg);
          if (cfg.studentOverrides && Object.keys(cfg.studentOverrides).length > 0) {
            setStudents((prev) => applyAcademicOverridesToStudents(prev, cfg.studentOverrides));
          }
        }
      })
      .catch(() => {});

    // Sync Parent Fee Promises cleanly on load
    fetchFeePromisesFromServer(true)
      .then((res) => {
        if (isMounted && Array.isArray(res?.promises)) {
          setFeePromises(res.promises);
        }
      })
      .catch(() => {});

    // Verify active server HttpOnly cookie session on mount (auto-renew parent scope or clear stale unverified staff state)
    fetch('/api/auth/session', {
      credentials: 'include',
      headers: getStaffAuthHeaders(false),
      signal: AbortSignal.timeout(8000),
    })
      .then(async (res) => (res.ok ? res.json() : null))
      .then(async (sess) => {
        if (!isMounted) return;
        const hadStaff = Boolean(initialSession.managerUser || initialSession.teacherUser || initialSession.driverUser || initialSession.guardUser);
        if (hadStaff && !sess?.staff) {
          purgeAllSessionsExcept('none');
          return;
        }
        if (initialSession.parentLoggedIn && initialSession.selectedStudent && !sess?.parent) {
          const parentQuery = String(
            initialSession.selectedStudent.Student_ID || initialSession.parentMobileInput || ''
          ).trim();
          if (parentQuery) {
            try {
              const pRes = await fetch('/api/parent-login', {
                method: 'POST',
                credentials: 'include',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Requested-With': 'XMLHttpRequest',
                  'x-apps-script-url': getEffectiveApiUrl(),
                },
                body: JSON.stringify({ query: parentQuery }),
                signal: AbortSignal.timeout(10000),
              });
              if (pRes.ok && isMounted) {
                fetchStudents(true);
                fetchFeeCollection();
                fetchHomeworkTracker();
                fetchStudentBehavior();
              }
            } catch {}
          }
        }
        if (sess?.staff || sess?.parent) {
          fetchFeeRecoveryBundle(true)
            .then((r) => {
              if (isMounted && r?.snapshot) setFeeRecoverySnapshot(r.snapshot);
            })
            .catch(() => {});
        }
      })
      .catch(() => {});

    return () => {
      isMounted = false;
      if (cleanupDeferred) cleanupDeferred();
      window.removeEventListener(GITHUB_FULL_RELOAD_EVENT, handleGitHubUpdateFullReload);
      unsubscribe();
    };
  }, []);

  // Sync Teacher permissions & hall-pass config from cache first (plus quiet 45s diff-only check for remote toggles without UI reload)
  useEffect(() => {
    if (activeTab !== 'teacher' || !teacherUser) return;
    lastTeacherQrBootCheckRef.current = String(teacherUser.User_ID || teacherUser.Username || teacherUser.Name || 'teacher');
    syncTeacherQrAttendanceAccess(false, false);
    ensureHallPassConfigLoaded(false);
    ensureStaffSessionToken(teacherUser, 'teacher')
      .then(() => fetchFeeRecoveryBundle(true))
      .then((res) => {
        if (res?.snapshot) setFeeRecoverySnapshot(res.snapshot);
      })
      .catch(() => {});

    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (Date.now() - lastQrAccessMutationAtRef.current < 4000) return;
      fetchReportCardWorkflowFromServer(true)
        .then((wf) => {
          if (!wf) return;
          setReportCardWorkflow((prev) => {
            if (
              JSON.stringify(prev.accessConfig) === JSON.stringify(wf.accessConfig) &&
              prev.pendingMarks.length === wf.pendingMarks.length &&
              Object.keys(prev.pendingMeta || {}).length === Object.keys(wf.pendingMeta || {}).length
            ) {
              return prev;
            }
            return wf;
          });
          if (typeof wf.accessConfig?.allowTeacherQrAttendance === 'boolean') {
            const nextQr = Boolean(wf.accessConfig.allowTeacherQrAttendance);
            setTeacherQrAttendanceAllowed((prev) => (prev === nextQr ? prev : nextQr));
            try {
              localStorage.setItem('evs_teacher_qr_attendance_allowed', nextQr ? 'true' : 'false');
            } catch {}
          }
        })
        .catch(() => {});
    }, 45000);

    return () => window.clearInterval(timer);
  }, [activeTab, teacherUser]);

  // Auto-close Teacher's QR Attendance modal immediately if Manager disables permission live
  useEffect(() => {
    if (activeTab === 'teacher' && !teacherQrAttendanceAllowed && quickQrAttendanceOpen) {
      setQuickQrAttendanceOpen(false);
    }
  }, [activeTab, teacherQrAttendanceAllowed, quickQrAttendanceOpen]);

  // Live refresh & polling across Teacher & Manager portals (15s on Inbox/Timetable tabs, 30s on Portal Home)
  useEffect(() => {
    const isManagerPortal = activeTab === 'manager' && Boolean(managerUser);
    const isTeacherPortal = activeTab === 'teacher' && Boolean(teacherUser);
    if (!isManagerPortal && !isTeacherPortal) return;

    const isFastInbox =
      (isManagerPortal && (managerTab === 'teacherAssignments' || managerTab === 'academics')) ||
      (isTeacherPortal && (teacherPortalTab === 'assignments' || teacherPortalTab === 'timetable'));
    const pollMs = isFastInbox ? 15000 : 30000;

    let alive = true;
    const pullLatestAcademics = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      fetchAcademicsConfigFromServer(true)
        .then((cfg) => {
          if (alive && cfg) {
            setAcademicsConfig(cfg);
          }
        })
        .catch(() => {});
    };

    pullLatestAcademics();
    const timer = window.setInterval(pullLatestAcademics, pollMs);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [activeTab, managerUser, managerTab, teacherPortalTab, teacherUser]);

  // Parse Date string into comparable timestamp at midnight (00:00:00)
  const parseDateToTimestamp = (dateStr: string | null | undefined): number => {
    if (!dateStr) return 0;
    const str = String(dateStr).trim();
    if (!str) return 0;

    // ISO string or YYYY-MM-DD
    try {
      const d = new Date(str);
      if (!isNaN(d.getTime())) {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      }
    } catch {}

    // DD/MM/YYYY or DD-MM-YYYY
    const parts = str.split(/[-/]/);
    if (parts.length === 3) {
      let day = parseInt(parts[0], 10);
      let month = parseInt(parts[1], 10) - 1;
      let year = parseInt(parts[2], 10);
      if (parts[0].length === 4) {
        year = parseInt(parts[0], 10);
        month = parseInt(parts[1], 10) - 1;
        day = parseInt(parts[2], 10);
      }
      if (!isNaN(year) && !isNaN(month) && !isNaN(day)) {
        return new Date(year, month, day).getTime();
      }
    }
    return 0;
  };

  // Parent Portal: Server-verified Mobile / Student Lookup (issues HttpOnly scoped cookie)
  const handleParentLogin = async (e?: React.FormEvent, customQuery?: string) => {
    if (e) e.preventDefault();
    setParentSearchAttempted(true);
    setParentLoginSubmitting(true);

    const query = (customQuery !== undefined ? customQuery : parentMobileInput).trim();
    const cleanDigits = query.replace(/\D/g, '');
    const cleanLower = query.toLowerCase();

    if (!cleanDigits && !cleanLower) {
      setParentLoginSubmitting(false);
      return;
    }

    let matched: Student[] = [];
    let serverHandled = false;

    try {
      const res = await fetch('/api/parent-login', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'x-apps-script-url': getEffectiveApiUrl(),
        },
        body: JSON.stringify({ query }),
        signal: AbortSignal.timeout(12000),
      });
      const ct = String(res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && ct.includes('application/json')) {
        const data = await res.json();
        serverHandled = true;
        if (data?.success && Array.isArray(data.matchedChildren)) {
          matched = (data.matchedChildren as Student[]).map((s) => {
            const existingQr = String(s['QR code'] || s['QR_code'] || s['QRCode'] || s.qr_code || '').trim();
            const sId = String(s.Student_ID || '').trim();
            return {
              ...s,
              'QR code': existingQr || (sId ? `https://api.qrserver.com/v1/create-qr-code/?data=${encodeURIComponent(sId)}&size=250x250` : ''),
              Session_Start_Month:
                s.Session_Start_Month ||
                s.session_start_month ||
                s['Session_Start_Month'] ||
                s['Fee_Start_Month'] ||
                s['Start_Month'] ||
                'April',
              Gender: String(s.Gender ?? (s as any).gender ?? '').trim(),
              Section: String(s.Section ?? (s as any).section ?? '').trim(),
            };
          });
        }
      } else if (res.status === 404 && ct.includes('application/json')) {
        serverHandled = true;
        matched = [];
      } else if (res.status === 503 && ct.includes('application/json')) {
        const errData = await res.json().catch(() => null);
        if (errData?.error) setApiError(String(errData.error));
        serverHandled = true;
        matched = [];
      }
    } catch (err) {
      console.warn('Server parent-login fallback check:', err);
    }

    // Offline cache fallback only if server was unreachable (e.g. offline mode)
    if (!serverHandled) {
      const currentCached = getCachedData<Student[]>(CACHE_KEY_STUDENTS, students);
      const studentData = currentCached && currentCached.length > 0 ? currentCached : students;
      if (cleanDigits.length >= 4) {
        matched = findFamilyStudentsByMobile(studentData, cleanDigits);
      }
      if (matched.length === 0) {
        const byIdOrAdm = studentData.filter((s) => {
          const sId = String(s.Student_ID || '').trim().toLowerCase();
          const adm = String(s.Admission_Number || '').trim().toLowerCase();
          return sId === cleanLower || adm === cleanLower;
        });
        if (byIdOrAdm.length > 0) {
          const siblings = findSiblingsForStudent(studentData, byIdOrAdm[0]);
          matched = siblings.length > 0 ? siblings : byIdOrAdm;
        }
      }
    }

    setParentLoginSubmitting(false);

    if (matched.length > 0) {
      purgeAllSessionsExcept('parent');
      setParentChildren(matched);
      setSelectedStudent(matched[0]);
      setParentLoggedIn(true);
      setParentActiveSection('overview');
      setIsParentMenuOpen(false);
      setParentSearchAttempted(false);
      setActiveTab('parent');
      try {
        localStorage.setItem('evs_parent_logged_in', 'true');
        localStorage.setItem('evs_parent_selected_student', JSON.stringify(matched[0]));
        localStorage.setItem('evs_parent_children', JSON.stringify(matched));
        localStorage.setItem('evs_parent_mobile', query);
        localStorage.setItem('evs_parent_mobile_input', query);
        localStorage.setItem('evs_active_tab', 'parent');
      } catch {}

      // Fetch parent-scoped records immediately under the newly minted HttpOnly session cookie
      Promise.allSettled([
        fetchStudents(true),
        fetchFeeCollection(matched),
        fetchHomeworkTracker(false, false),
        fetchStudentBehavior(false, false),
        refreshGatePasses(true),
      ]).catch(() => {});
    } else {
      setParentChildren([]);
      setSelectedStudent(null);
      setParentLoggedIn(false);
    }
  };

  // Parent Portal: Link another child manually by Student ID or Admission No
  const handleLinkSibling = (e: React.FormEvent) => {
    e.preventDefault();
    setManualLinkError(null);
    setManualLinkSuccess(null);

    const input = manualLinkInput.trim().toLowerCase();
    const cleanDigits = input.replace(/\D/g, '');
    if (!input) return;

    const found = students.filter((s) => {
      const sId = String(s.Student_ID || '').trim().toLowerCase();
      const adm = String(s.Admission_Number || '').trim().toLowerCase();
      const rawMobile = String(s.Parent_Mobile || '').replace(/\D/g, '');

      const idMatch = sId === input;
      const admMatch = adm === input;
      const mobMatch = cleanDigits.length >= 4 && (rawMobile === cleanDigits || rawMobile.endsWith(cleanDigits));

      return idMatch || admMatch || mobMatch;
    });

    if (found.length === 0) {
      setManualLinkError('No student found matching this Student ID, Admission No, or Mobile number.');
      return;
    }

    // Check if already in parentChildren
    const existingIds = new Set(parentChildren.map((c) => c.Student_ID));
    const newChildren = found.filter((c) => !existingIds.has(c.Student_ID));

    if (newChildren.length === 0) {
      setManualLinkError('This student is already linked in your active session.');
      return;
    }

    const updated = [...parentChildren, ...newChildren];
    setParentChildren(updated);
    setSelectedStudent(newChildren[0]); // Switch to the newly linked child immediately
    setManualLinkSuccess(`Successfully linked ${newChildren.map((c) => c.Student_Name).join(', ')}!`);
    setManualLinkInput('');
  };

  const handleParentLogout = () => {
    purgeAllSessionsExcept('none');
    setManualLinkOpen(false);
    setManualLinkError(null);
    setManualLinkSuccess(null);
    setActiveTab('home');
  };

  // Parent Portal: Strict Class Homework filtered for the Last 3 Days
  const parentHomework = useMemo(() => {
    if (!selectedStudent) return [];
    const studentId = String(selectedStudent.Student_ID || '').trim().toLowerCase();
    const studentClass = String(selectedStudent.Class || '').trim().toLowerCase();
    const studentClassName = getClassName(selectedStudent.Class).trim().toLowerCase();

    // 1. Strict Class Filter: Must match child's class or be assigned specifically to child
    const classFiltered = homeworkList.filter((hw) => {
      const hwStudentId = String(hw.Student_ID || '').trim().toLowerCase();
      const hwClassVal = String(hw.Class || '').trim().toLowerCase();
      const hwClassName = getClassName(hw.Class).trim().toLowerCase();

      // If homework is specifically assigned to a different individual student, never show it to this child
      if (hwStudentId && hwStudentId !== studentId) {
        return false;
      }

      const isTargetStudent = Boolean(hwStudentId && hwStudentId === studentId);
      const isClassHw = Boolean(
        hwClassVal &&
        (hwClassVal === studentClass ||
          hwClassName === studentClassName ||
          hwClassVal === studentClassName ||
          hwClassName === studentClass ||
          studentClass.includes(hwClassVal) ||
          hwClassVal.includes(studentClass) ||
          (studentClassName !== 'n/a' && hwClassName !== 'n/a' && (studentClassName.includes(hwClassName) || hwClassName.includes(studentClassName))))
      );

      if (hwFilterType === 'student') {
        return isTargetStudent;
      }
      if (hwFilterType === 'class') {
        return isClassHw;
      }
      return isTargetStudent || isClassHw;
    });

    // 2. Date Filter: If hwDaysFilter === 'latest', show Today's homework, or if none today, show the previous 1 day's homework
    if (hwDaysFilter === 'latest') {
      // Find all distinct timestamps in this child's class homework sorted newest first
      const distinctTimestamps: number[] = Array.from(
        new Set<number>(classFiltered.map((h) => parseDateToTimestamp(h.Date)).filter((t): t is number => t > 0))
      ).sort((a: number, b: number) => b - a);

      if (distinctTimestamps.length === 0) {
        return classFiltered;
      }

      const now = new Date();
      const todayTs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

      // Check if today has homework
      const hasToday = distinctTimestamps.includes(todayTs);

      let targetTimestamp: number;
      if (hasToday) {
        targetTimestamp = todayTs;
      } else {
        // Find the single most recent previous day's homework
        const pastTs = distinctTimestamps.find((t) => t <= todayTs);
        targetTimestamp = pastTs !== undefined ? pastTs : distinctTimestamps[0];
      }

      return classFiltered.filter((hw) => {
        const ts = parseDateToTimestamp(hw.Date);
        return ts === targetTimestamp;
      });
    }

    return classFiltered;
  }, [selectedStudent, homeworkList, hwFilterType, hwDaysFilter, classMap]);

  // Helper to determine whether the displayed homework is from today or previous 1 day
  const currentHomeworkPeriodInfo = useMemo(() => {
    if (!selectedStudent || parentHomework.length === 0) {
      return { isToday: false, dateLabel: '', empty: true };
    }
    const distinctTimestamps: number[] = Array.from(
      new Set<number>(parentHomework.map((h) => parseDateToTimestamp(h.Date)).filter((t): t is number => t > 0))
    ).sort((a: number, b: number) => b - a);

    if (distinctTimestamps.length === 0) {
      return { isToday: false, dateLabel: '', empty: true };
    }

    const now = new Date();
    const todayTs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const activeTs = distinctTimestamps[0];
    const isToday = activeTs === todayTs;

    const d = new Date(activeTs);
    const dateLabel = `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()}`;

    return { isToday, dateLabel, empty: false };
  }, [selectedStudent, parentHomework]);

  // Homework Tracker records strictly matching ONLY the logged-in student (Student_ID, Record ID, or Class)
  const studentTrackerRecords = useMemo(() => {
    if (!selectedStudent) return [];
    const studentId = String(selectedStudent.Student_ID || '').trim().toLowerCase();
    const studentClass = String(selectedStudent.Class || '').trim().toLowerCase();
    const studentClassName = getClassName(selectedStudent.Class).trim().toLowerCase();

    return hwTrackerList.filter((rec) => {
      const recStudentId = String(rec.Student_ID || '').trim().toLowerCase();
      const recId = String(rec.ID || '').trim().toLowerCase();
      const recClass = String(rec.Class || '').trim().toLowerCase();
      const recClassName = getClassName(rec.Class).trim().toLowerCase();

      // If either recStudentId OR recId matches this student's ID (e.g. '57dd106d' for Farah)
      if (
        (recStudentId && (recStudentId === studentId || studentId.includes(recStudentId) || recStudentId.includes(studentId))) ||
        (recId && (recId === studentId || studentId.includes(recId) || recId.includes(studentId)))
      ) {
        return true;
      }

      // If the row specifies a class and no conflicting student ID
      if (recClass && (!recStudentId || recStudentId === studentId) && (!recId || recId === studentId)) {
        const isClassMatch =
          recClass === studentClass ||
          recClassName === studentClassName ||
          recClass === studentClassName ||
          recClassName === studentClass ||
          studentClass.includes(recClass) ||
          recClass.includes(studentClass);
        return isClassMatch;
      }

      return false;
    });
  }, [selectedStudent, hwTrackerList, classMap]);

  // Filtered tracker records by status (STRICTLY scoped to the active child)
  const filteredTrackerRecords = useMemo(() => {
    const list = studentTrackerRecords;
    if (trackerStatusFilter === 'all') return list;
    return list.filter((rec) => {
      const status = (rec.Last_homework_Status || '').toLowerCase();
      if (trackerStatusFilter === 'completed') {
        return status.includes('complete') && !status.includes('incom');
      }
      if (trackerStatusFilter === 'incompleted') {
        return status.includes('incom') || status.includes('pend');
      }
      return true;
    });
  }, [studentTrackerRecords, trackerStatusFilter]);

  // Tracker summary metrics strictly for this active child
  const trackerStats = useMemo(() => {
    const list = studentTrackerRecords;
    const total = list.length;
    const completed = list.filter((r) => {
      const s = (r.Last_homework_Status || '').toLowerCase();
      return s.includes('complete') && !s.includes('incom');
    }).length;
    const incompleted = list.filter((r) => {
      const s = (r.Last_homework_Status || '').toLowerCase();
      return s.includes('incom') || s.includes('pend');
    }).length;
    const rate = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, completed, incompleted, rate };
  }, [studentTrackerRecords]);

  // Look up tracker status for a given homework assignment
  const getHomeworkTrackerStatus = (hw: Homework): string | null => {
    if (!hw) return null;
    const hwSubj = String(hw.Subject || '').trim().toLowerCase();
    const hwDateTs = parseDateToTimestamp(hw.Date);

    const match = studentTrackerRecords.find((tr) => {
      const trSubj = String(tr.Subject || '').trim().toLowerCase();
      const trTs = parseDateToTimestamp(tr.Date);
      const sameSubj = trSubj && (trSubj === hwSubj || hwSubj.includes(trSubj) || trSubj.includes(hwSubj));
      const sameDate = trTs && hwDateTs && trTs === hwDateTs;
      return (sameSubj && sameDate) || (sameSubj && !trTs);
    });

    return match ? match.Last_homework_Status : null;
  };

  // Student Behavior: Records strictly for the selected student ONLY
  const studentBehaviorRecords = useMemo(() => {
    if (!selectedStudent) return [];
    const sid = String(selectedStudent.Student_ID || '').trim().toLowerCase();
    return behaviorList
      .filter((b) => {
        const bSid = String(b.Student_ID || '').trim().toLowerCase();
        return Boolean(bSid && (bSid === sid || sid.includes(bSid) || bSid.includes(sid)));
      })
      .sort((a, b) => {
        const tsA = parseDateToTimestamp(a.Date);
        const tsB = parseDateToTimestamp(b.Date);
        return tsB - tsA;
      });
  }, [selectedStudent, behaviorList]);

  // Latest behavior record for quick preview
  const latestBehaviorRecord = useMemo(() => {
    return studentBehaviorRecords.length > 0 ? studentBehaviorRecords[0] : null;
  }, [studentBehaviorRecords]);

  // AI Daily Greeting & Activity Summary for Parent Portal
  useEffect(() => {
    if (!parentLoggedIn || !selectedStudent) return;

    const sName = selectedStudent.Student_Name || 'छात्र';
    const sId = selectedStudent.Student_ID || sName;
    const isAbsent = Boolean(latestBehaviorRecord && !latestBehaviorRecord.Is_Present);
    const hwCount = parentHomework.length;
    const hwSubjects = Array.from(new Set(parentHomework.map((h) => h.Subject).filter(Boolean))).join(', ');
    const recordDate = latestBehaviorRecord?.Date || getLocalDateYMD();
    const remark = latestBehaviorRecord?.Remark || '';
    const cacheKey = `${sId}_${recordDate}_${isAbsent}_${hwCount}_${remark}`;

    // Instant smart rule-based greeting in active language (no redundant AI network call)
    let localGreeting = '';
    if (isAbsent) {
      localGreeting =
        currentLang === 'en'
          ? `Assalamualaikum, Respected Parent! ${sName} was marked absent today. We hope everything is well and safe at home. Please check today's missed assignments in the Homework section below.`
          : `Assalamualaikum, Respected Parent! आज ${sName} स्कूल में अनुपस्थित (Absent) रहे। आशा है कि वे स्वस्थ व सुरक्षित हैं। आज का छूटा हुआ गृहकार्य नीचे Homework अनुभाग में देखें।`;
    } else if (latestBehaviorRecord) {
      const hasManualBehavior = !isAttendanceOnlyRecord(latestBehaviorRecord);
      localGreeting =
        currentLang === 'en'
          ? `Assalamualaikum, Respected Parent! We are glad to inform you that ${sName} attended school today${
              hasManualBehavior ? ' and studied with good discipline and dedication' : ''
            }. ${
              hasManualBehavior && remark && !remark.toLowerCase().includes('fault')
                ? `Teacher's remark: "${remark}". `
                : ''
            }${
              hwCount > 0
                ? `Homework for ${hwSubjects || `${hwCount} subjects`} has been assigned today—please help your child complete it this evening.`
                : 'Daily attendance and homework details are available below.'
            }`
          : `Assalamualaikum, Respected Parent! हमें यह बताते हुए खुशी हो रही है कि आज ${sName} स्कूल में उपस्थित रहे${
              hasManualBehavior ? ' और अनुशासन व लगन के साथ पढ़ाई की' : ''
            }। ${
              hasManualBehavior && remark && !remark.toLowerCase().includes('fault')
                ? `शिक्षक की टिप्पणी: "${remark}"। `
                : ''
            }${hwCount > 0 ? `आज ${hwSubjects || `${hwCount} विषयों`} का गृहकार्य दिया गया है, कृपया शाम को पूरा करवाएं।` : 'दैनिक उपस्थिति व गृहकार्य विवरण नीचे उपलब्ध है।'}`;
    } else {
      localGreeting =
        currentLang === 'en'
          ? `Assalamualaikum, Respected Parent! ${sName}'s daily school activities, attendance, homework, and fee details are available below.`
          : `Assalamualaikum, Respected Parent! ${sName} की दैनिक स्कूल गतिविधियां, उपस्थिति, गृहकार्य व शुल्क विवरण नीचे उपलब्ध हैं।`;
    }

    setAiGreeting(localGreeting);
    setIsAiGenerated(false);
    setAiGreetingLoading(false);
  }, [selectedStudent?.Student_ID, selectedStudent?.Student_Name, parentLoggedIn, latestBehaviorRecord?.Date, latestBehaviorRecord?.Is_Present, latestBehaviorRecord?.Remark, parentHomework.length, currentLang]);

  // Filtered Behavior Records by date (STRICTLY manual behavior entered by teacher for active student)
  const filteredBehaviorRecords = useMemo(() => {
    const list = studentBehaviorRecords;
    return list
      .filter((rec) => !isAttendanceOnlyRecord(rec))
      .filter((rec) => {
        if (behaviorFilterDate === 'all') return true;
        return rec.Date === behaviorFilterDate;
      })
      .sort((a, b) => {
        const tsA = parseDateToTimestamp(a.Date);
        const tsB = parseDateToTimestamp(b.Date);
        return tsB - tsA;
      });
  }, [studentBehaviorRecords, behaviorFilterDate]);

  // Attendance summary includes QR Attendance-Only scans; Behavior habits strictly evaluate manual behavior entries
  const behaviorStats = useMemo(() => {
    const list = studentBehaviorRecords;
    const total = list.length;
    const presentCount = list.filter((b) => b.Is_Present).length;

    const manualList = list.filter((b) => !isAttendanceOnlyRecord(b));
    const behaviorEvaluatedCount = manualList.length;
    const bathedCount = manualList.filter((b) => b.Is_Present && b.Is_Bathed).length;
    const nailsCount = manualList.filter((b) => b.Is_Present && b.Nails_Clean).length;
    const uniformCount = manualList.filter((b) => b.Is_Present && b.Uniform_clean).length;
    const disciplineCount = manualList.filter((b) => b.Is_Present && b.Discipline).length;

    const presentManualRecs = manualList.filter((b) => b.Is_Present);
    let avgScore = 0;
    if (presentManualRecs.length > 0) {
      const totalPoints = presentManualRecs.reduce((acc, b) => {
        let pts = 1; // 1 pt for being present
        if (b.Is_Bathed) pts++;
        if (b.Nails_Clean) pts++;
        if (b.Uniform_clean) pts++;
        if (b.Discipline) pts++;
        return acc + pts;
      }, 0);
      avgScore = Math.round((totalPoints / (presentManualRecs.length * 5)) * 100);
    }

    return {
      total,
      presentCount,
      behaviorEvaluatedCount,
      bathedCount,
      nailsCount,
      uniformCount,
      disciplineCount,
      avgScore,
    };
  }, [studentBehaviorRecords]);

  // Distinct dates available in active student's behavior records
  const behaviorAvailableDates = useMemo(() => {
    const list = studentBehaviorRecords;
    const set = new Set<string>();
    list.forEach((b) => b.Date && set.add(b.Date));
    return Array.from(set);
  }, [studentBehaviorRecords]);

  // Fee Collection Records strictly matching ONLY the logged-in student
  const selectedStudentFeeRecords = useMemo(() => {
    if (!selectedStudent) return [];
    const sid = String(selectedStudent.Student_ID || '').trim().toLowerCase();
    return feeRecords.filter((r) => {
      const rSid = String(r.Student_ID || '').trim().toLowerCase();
      return Boolean(rSid && (rSid === sid || sid.includes(rSid) || rSid.includes(sid)));
    });
  }, [selectedStudent, feeRecords]);

  // Student Fee Summary (computed balance, total paid, etc.)
  const studentFeeSummary = useMemo(() => {
    if (!selectedStudent) {
      return {
        balance: 0,
        rawBalance: 0,
        totalPaid: 0,
        totalFee: 0,
        hasDues: false,
        isAdvance: false,
        advanceAmount: 0,
        receiptsCount: 0,
      };
    }
    const summary = calculateStudentSummary(selectedStudent.Student_ID, feeRecords, selectedStudent);
    return {
      balance: summary.currentDues,
      rawBalance: summary.netBalance,
      totalPaid: summary.totalPaid,
      totalFee: summary.totalBilledSessionFee,
      fullYearFee: summary.fullYearFee,
      monthlyTuition: summary.monthlyTuition,
      admissionFee: summary.admissionFee,
      otherBilledFees: summary.otherBilledFees,
      elapsedMonths: summary.elapsedMonths,
      currentMonth: summary.currentMonth,
      hasDues: summary.isDue,
      isAdvance: summary.isAdvance,
      advanceAmount: summary.advanceAmount,
      receiptsCount: summary.recordsCount,
    };
  }, [selectedStudent, feeRecords, waiverVersion]);

  // Combined Family Fee Summary when Parent has 2+ linked children on same mobile
  const parentFamilyFeeSummary = useMemo(() => {
    if (!parentChildren || parentChildren.length <= 1) return null;
    return computeFamilyFeeSummary(parentChildren, feeRecords);
  }, [parentChildren, feeRecords, waiverVersion]);

  // Debt-settlement animation states (Fee Due -> Paid / Cleared) for Parent Portal
  const studentFeeSettlement = useFeeSettlementTransition(
    selectedStudent?.Student_ID,
    studentFeeSummary.hasDues ? studentFeeSummary.balance : 0
  );
  const familyFeeSettlement = useFeeSettlementTransition(
    parentFamilyFeeSummary ? `family:${parentFamilyFeeSummary.mobileKey}` : null,
    parentFamilyFeeSummary ? parentFamilyFeeSummary.totalDue : 0
  );

  // Active Fee Promise for the currently selected student
  const selectedStudentActivePromise = useMemo(() => {
    if (!selectedStudent) return null;
    const sId = String(selectedStudent.Student_ID || '').trim().toLowerCase();
    return (
      feePromises.find(
        (p) =>
          (p.status === 'Pending' || p.status === 'Overdue') &&
          String(p.studentId || '').trim().toLowerCase() === sId
      ) || null
    );
  }, [selectedStudent, feePromises]);

  // All due/overdue Fee Promises across logged-in Parent's children
  const parentDueFeePromises = useMemo(() => {
    if (!parentLoggedIn) return [];
    const list = parentChildren.length > 0 ? parentChildren : selectedStudent ? [selectedStudent] : [];
    if (list.length === 0) return [];
    const todayYmd = getLocalDateYMD();
    const out: Array<{
      promise: FeePromiseRecord;
      student: Student;
      currentDue: number;
      state: 'due_today' | 'overdue';
    }> = [];

    for (const child of list) {
      const sId = String(child.Student_ID || '').trim().toLowerCase();
      const summary = calculateStudentSummary(child.Student_ID, feeRecords, child);
      if (!summary.isDue || summary.currentDues <= 0) continue;
      const promise = feePromises.find(
        (p) =>
          (p.status === 'Pending' || p.status === 'Overdue') &&
          String(p.studentId || '').trim().toLowerCase() === sId
      );
      if (!promise) continue;
      const state = getEffectivePromiseState(promise, summary.currentDues, todayYmd);
      if (state === 'due_today' || state === 'overdue') {
        out.push({
          promise,
          student: child,
          currentDue: summary.currentDues,
          state,
        });
      }
    }
    return out;
  }, [parentLoggedIn, parentChildren, selectedStudent, feeRecords, feePromises, waiverVersion]);

  // Auto-subscribe Web Push & send 1x/day device notification when a parent's promised fee date arrives
  useEffect(() => {
    if (!parentLoggedIn || (!selectedStudent && parentChildren.length === 0)) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

    const childIds = (parentChildren.length > 0 ? parentChildren : selectedStudent ? [selectedStudent] : [])
      .map((c) => c.Student_ID)
      .filter(Boolean);

    ensureWebPushSubscribed({
      role: 'parent',
      studentId: selectedStudent?.Student_ID || childIds[0],
      studentIds: childIds,
      mobile: selectedStudent?.Parent_Mobile || parentMobileInput || '',
      name: selectedStudent?.Father_Name || selectedStudent?.Student_Name || 'Parent',
    }).catch(() => {});

    if (parentDueFeePromises.length === 0) return;
    const todayYmd = getLocalDateYMD();
    for (const item of parentDueFeePromises) {
      if (wasDeviceNotifiedTodayForPromise(item.promise.id, todayYmd)) continue;
      markDeviceNotifiedTodayForPromise(item.promise.id, todayYmd);
      showDeviceNotification({
        title:
          item.state === 'overdue'
            ? `⚠️ फीस वादा तिथि निकल गई — ${item.student.Student_Name}`
            : `🔔 आज फीस जमा करने का वादा है — ${item.student.Student_Name}`,
        body: `आपने ${formatPromiseDateDisplay(item.promise.promisedDate)} को ₹${Number(
          item.promise.promisedAmount || 0
        ).toLocaleString('en-IN')} जमा करने का वादा किया था (कुल बकाया: ₹${Number(
          item.currentDue || 0
        ).toLocaleString('en-IN')})। ऐप में जाकर अपनी सुविधा अनुसार UPI से जमा करें।`,
        tag: `fee-promise-${item.promise.id}-${todayYmd}`,
        url: '/',
        requireInteraction: true,
      }).catch(() => {});
    }
  }, [parentLoggedIn, selectedStudent?.Student_ID, parentChildren.length, parentDueFeePromises]);

  // Attendance Trend Data (Last 30 Days) for Recharts Line Chart
  const attendanceChartData = useMemo(() => {
    if (!selectedStudent) return [];
    const sid = String(selectedStudent.Student_ID || '').trim().toLowerCase();
    const studentRecs = behaviorList.filter((b) => {
      const bSid = String(b.Student_ID || '').trim().toLowerCase();
      return Boolean(bSid && (bSid === sid || sid.includes(bSid) || bSid.includes(sid)));
    });

    // Sort chronologically (oldest to newest)
    const sorted = [...studentRecs].sort((a, b) => {
      const tsA = parseDateToTimestamp(a.Date);
      const tsB = parseDateToTimestamp(b.Date);
      return tsA - tsB;
    });

    if (sorted.length > 0) {
      const sliceRecs = sorted.slice(-30);
      let cumulativePresent = 0;
      let totalCount = 0;

      return sliceRecs.map((rec) => {
        totalCount += 1;
        if (rec.Is_Present) cumulativePresent += 1;
        const rate = Math.round((cumulativePresent / totalCount) * 100);

        let hygieneScore = 0;
        if (rec.Is_Bathed) hygieneScore += 25;
        if (rec.Nails_Clean) hygieneScore += 25;
        if (rec.Uniform_clean) hygieneScore += 25;
        if (rec.Discipline) hygieneScore += 25;

        const ts = parseDateToTimestamp(rec.Date);
        let dayLabel = rec.Date;
        if (ts) {
          const d = new Date(ts);
          dayLabel = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
        }

        return {
          dayLabel,
          rawDate: rec.Date,
          attendanceRate: rate,
          dailyStatus: rec.Is_Present ? 100 : 0,
          isPresent: rec.Is_Present,
          statusLabel: rec.Is_Present ? 'Present (उपस्थित)' : 'Absent (अनुपस्थित)',
          hygieneScore,
          remark: rec.Remark || (rec.Is_Present ? 'उपस्थित' : 'अनुपस्थित'),
          isBathed: rec.Is_Bathed,
          nailsClean: rec.Nails_Clean,
          uniformClean: rec.Uniform_clean,
          discipline: rec.Discipline,
        };
      });
    }

    // Default informative recent baseline
    const now = new Date();
    const fallback = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const dayLabel = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      fallback.push({
        dayLabel,
        rawDate: d.toLocaleDateString('en-IN'),
        attendanceRate: 100,
        dailyStatus: 100,
        isPresent: true,
        statusLabel: 'Present (उपस्थित)',
        hygieneScore: 100,
        remark: 'Regular attendance',
        isBathed: true,
        nailsClean: true,
        uniformClean: true,
        discipline: true,
      });
    }
    return fallback;
  }, [selectedStudent, behaviorList]);

  // Constructive guidance / Teacher Remark in active language
  const getBehaviorFeedback = (rec: StudentBehaviorRecord): string => {
    if (rec.AI_Feedback && rec.AI_Feedback.trim()) {
      const fb = rec.AI_Feedback.trim();
      if (fb.toLowerCase().includes('student was marked absent')) {
        return currentLang === 'en'
          ? 'The student was marked absent today. Daily attendance is essential for continuity in learning and syllabus progress.'
          : 'आज छात्र विद्यालय में अनुपस्थित रहा। पढ़ाई और पाठ्यक्रम की निरंतरता के लिए दैनिक उपस्थिति अत्यंत आवश्यक है।';
      }
      if (fb.toLowerCase().includes('exceptional daily standard')) {
        return currentLang === 'en'
          ? 'Exceptional daily standard! The student demonstrated complete hygiene, neat uniform, and exemplary discipline.'
          : 'उत्कृष्ट दैनिक आचरण! छात्र ने पूर्ण स्वच्छता, साफ़-सुथरी वर्दी और अनुकरणीय अनुशासन प्रदर्शित किया।';
      }
      return fb;
    }

    if (!rec.Is_Present) {
      return currentLang === 'en'
        ? 'The student was marked absent today. Daily attendance is essential for continuity in learning and syllabus progress.'
        : 'आज छात्र विद्यालय में अनुपस्थित रहा। पढ़ाई और पाठ्यक्रम की निरंतरता के लिए दैनिक उपस्थिति अत्यंत आवश्यक है।';
    }

    const missing: string[] = [];
    if (!rec.Is_Bathed) missing.push(currentLang === 'en' ? 'morning bath & personal hygiene' : 'सुबह का स्नान व शारीरिक स्वच्छता');
    if (!rec.Nails_Clean) missing.push(currentLang === 'en' ? 'trimmed & clean nails' : 'नाखूनों की समय पर कटाई व सफ़ाई');
    if (!rec.Uniform_clean) missing.push(currentLang === 'en' ? 'clean washed school uniform & shoes' : 'साफ़-सुथरी धुली हुई स्कूल यूनिफॉर्म व जूते');
    if (!rec.Discipline) missing.push(currentLang === 'en' ? 'classroom focus & disciplined conduct' : 'कक्षा में ध्यान व अनुशासित व्यवहार');

    if (missing.length === 0) {
      return currentLang === 'en'
        ? 'Wonderful daily conduct! The student showed great cleanliness, neat uniform, and commendable classroom discipline.'
        : 'शानदार दैनिक आचरण! छात्र ने पूर्ण स्वच्छता, साफ़-सुथरी वर्दी और प्रशंसनीय अनुशासन प्रदर्शित किया है।';
    }
    return currentLang === 'en'
      ? `Good effort today. Please encourage and support your child at home with: ${missing.join(', ')}.`
      : `आज का प्रयास सराहनीय है। कृपया घर पर बच्चे को निम्न बातों में सहयोग व प्रेरणा दें: ${missing.join(', ')}।`;
  };

  // WhatsApp Shareable Daily Report
  const shareBehaviorReport = (rec: StudentBehaviorRecord) => {
    const studentName = selectedStudent?.Student_Name || 'Student';

    let message = '';
    if (!rec.Is_Present) {
      message =
        `*${schoolCfg.schoolName} — Daily Attendance Notice*\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `*Assalamualaikum, Respected Parent,*\n\n` +
        `👤 *Student:* *${studentName}* (ID: ${rec.Student_ID})\n` +
        `📅 *Date:* ${rec.Date}\n` +
        `📍 *Attendance:* ❌ Absent\n` +
        `ℹ️ *Status:* Conduct & hygiene assessment is not applicable on absent days.\n` +
        (rec.Remark ? `📝 *Teacher Note:* ${rec.Remark}\n` : '') +
        `💡 *Guidance:* ${getBehaviorFeedback(rec)}\n\n` +
        `_(बच्चे की नियमित उपस्थिति पढ़ाई के लिए अत्यंत आवश्यक है।)_\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `_Warm Regards,_\n` +
        `*Administration Office — ${schoolCfg.schoolDisplayName}*`;
    } else {
      let pts = 0;
      if (rec.Is_Present) pts++;
      if (rec.Is_Bathed) pts++;
      if (rec.Nails_Clean) pts++;
      if (rec.Uniform_clean) pts++;
      if (rec.Discipline) pts++;
      const stars = '⭐'.repeat(pts) + '☆'.repeat(5 - pts);

      message =
        `*${schoolCfg.schoolName} — Daily Behavior & Hygiene Report*\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `*Assalamualaikum, Respected Parent,*\n\n` +
        `Please find today's conduct and hygiene update for your ward:\n\n` +
        `👤 *Student:* *${studentName}* (ID: ${rec.Student_ID})\n` +
        `📅 *Date:* ${rec.Date}\n` +
        `🏆 *Overall Score:* ${pts}/5 (${pts * 20}%) ${stars}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `📍 *Attendance:* ✅ Present\n` +
        `🚿 *Morning Hygiene:* ${rec.Is_Bathed ? '✅ Proper' : '⚠️ Needs Care'}\n` +
        `💅 *Nails Cleanliness:* ${rec.Nails_Clean ? '✅ Clean & Trimmed' : '⚠️ Needs Trimming'}\n` +
        `👔 *School Uniform:* ${rec.Uniform_clean ? '✅ Clean & Neat' : '⚠️ Needs Attention'}\n` +
        `🌟 *Good Manners:* ${rec.Good_Manners || 'Good'}\n` +
        `🛡️ *Class Discipline:* ${rec.Discipline ? '✅ Well Behaved' : '⚠️ Needs Improvement'}\n` +
        `📝 *Teacher Remark:* ${rec.Remark || 'Satisfactory'}\n` +
        `💡 *Guidance:* ${getBehaviorFeedback(rec)}\n\n` +
        `_(बच्चे के उत्तम आचरण व स्वच्छता में आपके सहयोग के लिए धन्यवाद।)_\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `_Warm Regards,_\n` +
        `*Student Welfare Desk — ${schoolCfg.schoolDisplayName}*`;
    }

    if (navigator.clipboard) {
      navigator.clipboard.writeText(message);
      setCopiedBehaviorReport(rec.Behavior_ID || rec.Date);
      setTimeout(() => setCopiedBehaviorReport(null), 3500);
    }

    const encoded = encodeURIComponent(message);
    const parentMobile = selectedStudent?.Mobile_Number || parentMobileInput || '';
    const cleanMobile = parentMobile.replace(/\D/g, '');
    const waUrl = cleanMobile.length >= 10
      ? `https://wa.me/91${cleanMobile.slice(-10)}?text=${encoded}`
      : `https://wa.me/?text=${encoded}`;
    window.open(waUrl, '_blank');
  };

  // Teacher Dashboard: Submit Homework
  const handleTeacherSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hwDetail.trim()) {
      setHwErrorMessage('Please enter homework details.');
      return;
    }

    setHwSubmitting(true);
    setHwSuccessMessage(null);
    setHwErrorMessage(null);

    const payload = {
      action: 'addHomework',
      homework_id: 'HW-' + Date.now(),
      date: hwDate,
      class_name: hwClass,
      subject: hwSubject,
      detail: hwDetail.trim(),
      teacher: activeTeacherName.trim() || 'Faculty',
    };

    const newHw: Homework = {
      Homework_ID: payload.homework_id,
      Date: payload.date,
      Class: payload.class_name,
      Subject: payload.subject,
      Homework_Detail: payload.detail,
      Target_Type: 'Whole Class',
      Teacher: payload.teacher,
    };

    // 1. Immediately update local state
    setHomeworkList((prev) => [newHw, ...prev]);

    // 2. Persist to localStorage
    try {
      const existing = localStorage.getItem('evs_custom_homework');
      const list: Homework[] = existing ? JSON.parse(existing) : [];
      list.unshift(newHw);
      localStorage.setItem('evs_custom_homework', JSON.stringify(list));
    } catch (e) {
      console.warn('Could not save homework to localStorage:', e);
    }

    // 3. Persist to school server API
    try {
      fetch('/api/homework', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {});
    } catch {}

    try {
      const activeScriptUrl = getEffectiveApiUrl();

      // Send to server forwarder & Google Apps Script
      fetch('/api/forward-apps-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {});

      // Direct Apps Script attempt (POST + GET fallback for 100% sheet sync)
      fetch(activeScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      }).catch(() => {});

      const getUrl = `${activeScriptUrl}?action=addHomework&homework_id=${encodeURIComponent(payload.homework_id)}&date=${encodeURIComponent(payload.date)}&class_name=${encodeURIComponent(payload.class_name)}&subject=${encodeURIComponent(payload.subject)}&detail=${encodeURIComponent(payload.detail)}&teacher=${encodeURIComponent(payload.teacher)}`;
      fetch(getUrl).catch(() => {});

      // Broadcast real-time update to all tabs and devices
      realtimeSync.broadcastUpdate('homework', 'addHomework', newHw);

      setHwSuccessMessage(`होमवर्क (${payload.subject} - Class ${getClassName(payload.class_name)}) सफलतापूर्वक सेव व अपलोड हो गया!`);
      setHwDetail('');

      // Silent background refetch
      setTimeout(() => {
        fetchHomework(true);
        fetchHomeworkTracker();
      }, 1000);
    } catch (err: any) {
      setHwSuccessMessage(`होमवर्क (${payload.subject}) ऐप में सुरक्षित हो गया!`);
      setHwDetail('');
    } finally {
      setHwSubmitting(false);
    }
  };

  // Manager: Filtered Students
  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      const matchSearch =
        studentSearchTerm === '' ||
        String(s.Student_Name || '').toLowerCase().includes(studentSearchTerm.toLowerCase()) ||
        String(s.Roll_Number || '').toLowerCase().includes(studentSearchTerm.toLowerCase()) ||
        String(s.Admission_Number || '').toLowerCase().includes(studentSearchTerm.toLowerCase()) ||
        String(s.Parent_Mobile || '').includes(studentSearchTerm) ||
        String(s['Village/rRoute'] || s.Village || '').toLowerCase().includes(studentSearchTerm.toLowerCase()) ||
        getClassName(s.Class).toLowerCase().includes(studentSearchTerm.toLowerCase()) ||
        String(s.Class || '').toLowerCase().includes(studentSearchTerm.toLowerCase());

      const matchClass =
        studentClassFilter === 'all' ||
        String(s.Class || '').toLowerCase() === studentClassFilter.toLowerCase() ||
        getClassName(s.Class).toLowerCase() === studentClassFilter.toLowerCase();

      return matchSearch && matchClass;
    });
  }, [students, studentSearchTerm, studentClassFilter, classMap]);

  // Manager: Fee Status Color-Coding, Aging Alerts, Sorting & Smart Filters for Student List
  const studentListFeeMonitoring = useMemo(() => {
    const parseFeeTs = (raw?: string): number => {
      const str = String(raw || '').trim();
      if (!str) return 0;
      const dmy = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
      if (dmy) {
        const dt = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
        return isNaN(dt.getTime()) ? 0 : dt.getTime();
      }
      const parsed = Date.parse(str);
      return isNaN(parsed) ? 0 : parsed;
    };

    // Single pass over feeRecords to find latest payment timestamp & transport receipts per student
    const latestPaymentMap = new Map<string, { ts: number; dateStr: string }>();
    const transportPaidIds = new Set<string>();
    feeRecords.forEach((r) => {
      const sid = normalizeStudentId(r.Student_ID);
      if (!sid) return;
      const paidAmt = Number(r.Amount_Paid) || 0;
      if (paidAmt > 0) {
        const ts = parseFeeTs(r.Date);
        const existing = latestPaymentMap.get(sid);
        if (!existing || ts >= existing.ts) {
          latestPaymentMap.set(sid, { ts, dateStr: String(r.Date || '').trim() });
        }
        if (/transport|वाहन|bus|van|auto/i.test(String(r.Fee_Type || ''))) {
          transportPaidIds.add(sid);
        }
      }
    });

    const autoCommuterIds = new Set<string>();
    try {
      const rawAutoMap = localStorage.getItem('evs_auto_students_map');
      if (rawAutoMap) {
        const parsedMap = JSON.parse(rawAutoMap);
        if (parsedMap && typeof parsedMap === 'object') {
          Object.entries(parsedMap).forEach(([k, v]) => {
            if (v) autoCommuterIds.add(normalizeStudentId(k));
          });
        }
      }
    } catch {}

    // Collect distinct villages/routes across filteredStudents for dropdown options
    const villageCountMap = new Map<string, { label: string; count: number }>();
    filteredStudents.forEach((s) => {
      const rawV = String(s['Village/rRoute'] || s.Village || '').trim();
      const key = rawV ? rawV.toLowerCase() : '__local__';
      const label = rawV || 'स्थानीय / बिना रूट';
      const prev = villageCountMap.get(key);
      if (prev) {
        prev.count += 1;
      } else {
        villageCountMap.set(key, { label, count: 1 });
      }
    });
    const villageOptions = Array.from(villageCountMap.entries())
      .map(([key, val]) => ({ key, label: val.label, count: val.count }))
      .sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));

    const baseItems = filteredStudents.map((s) => {
      const normId = normalizeStudentId(s.Student_ID);
      const metrics = computeStudentFeeMetrics(s, feeRecords);
      const headStatus = getStudentHeadPaymentStatus(s, feeRecords);
      const balance = metrics.dueBalance;
      const isUnpaid = balance > 0;

      const netMonthly = metrics.netMonthlyTuition || 0;
      const exactOverdueMonths = !isUnpaid
        ? 0
        : netMonthly > 0
        ? Math.max(0.1, ((metrics.tuitionDue ?? 0) > 0 ? (metrics.tuitionDue ?? 0) : balance) / netMonthly)
        : balance >= 1500
        ? 2
        : 1;
      const overdueMonthsCount = isUnpaid ? Math.max(1, Math.round(exactOverdueMonths)) : 0;
      const isHeavyOverdue = isUnpaid && exactOverdueMonths >= 2;
      const agingTier: 'paid' | 'overdue_1' | 'overdue_2plus' = !isUnpaid
        ? 'paid'
        : isHeavyOverdue
        ? 'overdue_2plus'
        : 'overdue_1';

      const rawV = String(s['Village/rRoute'] || s.Village || '').trim();
      const villageKey = rawV ? rawV.toLowerCase() : '__local__';

      const otherFees = metrics.itemizedOtherFees || [];
      const hasTuitionDue = (metrics.tuitionDue ?? 0) > 0;
      const hasAdmissionDue = (metrics.admissionDue ?? 0) > 0;
      const hasBooksDue =
        headStatus.books.remaining > 0 ||
        otherFees.some((f) => /book|पुस्तक|stationary/i.test(f.type) && f.balance > 0);
      const hasExamDue =
        !headStatus.exam.isFullYearPaid ||
        otherFees.some((f) => /exam|परीक्षा/i.test(f.type) && f.balance > 0);
      const hasTransportDue =
        otherFees.some((f) => /transport|वाहन|bus|van|auto/i.test(f.type) && f.balance > 0) ||
        (isUnpaid && normId !== '' && autoCommuterIds.has(normId) && !transportPaidIds.has(normId));

      const latestPay = normId ? latestPaymentMap.get(normId) : undefined;

      return {
        student: s,
        balance,
        isUnpaid,
        exactOverdueMonths,
        overdueMonthsCount,
        isHeavyOverdue,
        agingTier,
        villageKey,
        hasTuitionDue,
        hasAdmissionDue,
        hasBooksDue,
        hasExamDue,
        hasTransportDue,
        latestPayTs: latestPay?.ts || 0,
        latestPayDate: latestPay?.dateStr || '',
      };
    });

    // Apply Village, Fee Head, and Amount Bracket Smart Filters
    const scopedItems = baseItems.filter((item) => {
      if (studentVillageFilter !== 'all' && item.villageKey !== studentVillageFilter) {
        return false;
      }
      if (studentFeeHeadFilter === 'tuition' && !item.hasTuitionDue) return false;
      if (studentFeeHeadFilter === 'exam' && !item.hasExamDue) return false;
      if (studentFeeHeadFilter === 'transport' && !item.hasTransportDue) return false;
      if (studentFeeHeadFilter === 'admission' && !item.hasAdmissionDue) return false;
      if (studentFeeHeadFilter === 'books' && !item.hasBooksDue) return false;

      if (studentAmountBracketFilter === '1_1000' && !(item.balance >= 1 && item.balance <= 1000)) return false;
      if (studentAmountBracketFilter === '1001_3000' && !(item.balance >= 1001 && item.balance <= 3000)) return false;
      if (studentAmountBracketFilter === '3000_plus' && !(item.balance > 3000)) return false;

      return true;
    });

    const unpaidCount = scopedItems.filter((item) => item.isUnpaid).length;
    const overdue1Count = scopedItems.filter((item) => item.agingTier === 'overdue_1').length;
    const overdue2PlusCount = scopedItems.filter((item) => item.agingTier === 'overdue_2plus').length;
    const paidCount = scopedItems.filter((item) => !item.isUnpaid).length;
    const totalDueAmount = scopedItems.reduce((sum, item) => sum + (item.isUnpaid ? item.balance : 0), 0);

    // Apply status/aging pill filter
    const statusFiltered =
      studentFeeFilter === 'unpaid'
        ? scopedItems.filter((item) => item.isUnpaid)
        : studentFeeFilter === 'overdue_1'
        ? scopedItems.filter((item) => item.agingTier === 'overdue_1')
        : studentFeeFilter === 'overdue_2plus'
        ? scopedItems.filter((item) => item.agingTier === 'overdue_2plus')
        : studentFeeFilter === 'paid'
        ? scopedItems.filter((item) => !item.isUnpaid)
        : scopedItems;

    // Apply Sorting
    const displayed = [...statusFiltered];
    if (studentSortBy === 'due_desc') {
      displayed.sort((a, b) => b.balance - a.balance);
    } else if (studentSortBy === 'overdue_desc') {
      displayed.sort(
        (a, b) =>
          b.exactOverdueMonths - a.exactOverdueMonths || b.balance - a.balance
      );
    } else if (studentSortBy === 'latest_paid') {
      displayed.sort(
        (a, b) => b.latestPayTs - a.latestPayTs || a.balance - b.balance
      );
    } else if (studentSortBy === 'name_asc') {
      displayed.sort((a, b) =>
        String(a.student.Student_Name || '').localeCompare(
          String(b.student.Student_Name || ''),
          'en',
          { sensitivity: 'base' }
        )
      );
    } else if (studentSortBy === 'roll_asc') {
      displayed.sort((a, b) =>
        String(a.student.Roll_Number || a.student.Admission_Number || '').localeCompare(
          String(b.student.Roll_Number || b.student.Admission_Number || ''),
          undefined,
          { numeric: true, sensitivity: 'base' }
        )
      );
    }

    const hasActiveSmartFilters =
      studentFeeFilter !== 'all' ||
      studentSortBy !== 'default' ||
      studentVillageFilter !== 'all' ||
      studentFeeHeadFilter !== 'all' ||
      studentAmountBracketFilter !== 'all';

    return {
      items: scopedItems,
      displayed,
      unpaidCount,
      overdue1Count,
      overdue2PlusCount,
      paidCount,
      totalDueAmount,
      villageOptions,
      hasActiveSmartFilters,
    };
  }, [
    filteredStudents,
    feeRecords,
    studentFeeFilter,
    studentSortBy,
    studentVillageFilter,
    studentFeeHeadFilter,
    studentAmountBracketFilter,
  ]);

  // Manager: Filtered and Sorted Homework
  const filteredHomework = useMemo(() => {
    const filtered = homeworkList.filter((hw) => {
      const matchSearch =
        hwSearchTerm === '' ||
        String(hw.Subject || '').toLowerCase().includes(hwSearchTerm.toLowerCase()) ||
        String(hw.Homework_Detail || '').toLowerCase().includes(hwSearchTerm.toLowerCase()) ||
        String(hw.Homework_ID || '').toLowerCase().includes(hwSearchTerm.toLowerCase()) ||
        String(hw.Teacher || '').toLowerCase().includes(hwSearchTerm.toLowerCase()) ||
        getClassName(hw.Class).toLowerCase().includes(hwSearchTerm.toLowerCase()) ||
        String(hw.Class || '').toLowerCase().includes(hwSearchTerm.toLowerCase());

      const matchClass =
        hwClassFilter === 'all' ||
        String(hw.Class || '').toLowerCase() === hwClassFilter.toLowerCase() ||
        getClassName(hw.Class).toLowerCase() === hwClassFilter.toLowerCase();

      return matchSearch && matchClass;
    });

    return [...filtered].sort((a, b) => {
      const timeA = a.Date ? new Date(a.Date).getTime() : 0;
      const timeB = b.Date ? new Date(b.Date).getTime() : 0;
      const validA = !isNaN(timeA) ? timeA : 0;
      const validB = !isNaN(timeB) ? timeB : 0;

      if (validA !== validB) {
        return hwDateSortOrder === 'asc' ? validA - validB : validB - validA;
      }
      return hwDateSortOrder === 'asc'
        ? String(a.Date || '').localeCompare(String(b.Date || ''))
        : String(b.Date || '').localeCompare(String(a.Date || ''));
    });
  }, [homeworkList, hwSearchTerm, hwClassFilter, hwDateSortOrder, classMap]);

  // Manager: Filtered and Sorted Daily Behavior Records (excludes QR attendance-only scans)
  const filteredManagerBehavior = useMemo(() => {
    const filtered = behaviorList.filter((b) => {
      if (isAttendanceOnlyRecord(b)) return false;

      const matchSearch =
        managerBehaviorSearch === '' ||
        String(b.Student_ID || '').toLowerCase().includes(managerBehaviorSearch.toLowerCase()) ||
        String(b.Remark || '').toLowerCase().includes(managerBehaviorSearch.toLowerCase()) ||
        String(b.AI_Feedback || '').toLowerCase().includes(managerBehaviorSearch.toLowerCase()) ||
        String(b.Good_Manners || '').toLowerCase().includes(managerBehaviorSearch.toLowerCase()) ||
        getClassName(b.Class).toLowerCase().includes(managerBehaviorSearch.toLowerCase());

      const matchClass =
        managerBehaviorClassFilter === 'all' ||
        String(b.Class || '').toLowerCase() === managerBehaviorClassFilter.toLowerCase() ||
        getClassName(b.Class).toLowerCase() === managerBehaviorClassFilter.toLowerCase();

      const matchDate =
        managerBehaviorDateFilter === 'all' ||
        String(b.Date || '') === managerBehaviorDateFilter;

      return matchSearch && matchClass && matchDate;
    });

    return [...filtered].sort((a, b) => {
      const timeA = a.Date ? parseDateToTimestamp(a.Date) : 0;
      const timeB = b.Date ? parseDateToTimestamp(b.Date) : 0;
      if (timeA !== timeB) {
        return managerBehaviorSortOrder === 'asc' ? timeA - timeB : timeB - timeA;
      }
      return managerBehaviorSortOrder === 'asc'
        ? String(a.Date || '').localeCompare(String(b.Date || ''))
        : String(b.Date || '').localeCompare(String(a.Date || ''));
    });
  }, [behaviorList, managerBehaviorSearch, managerBehaviorClassFilter, managerBehaviorDateFilter, managerBehaviorSortOrder, classMap]);

  // Manager Login handler (Verified server-side via Apps Script / Server — zero client passwords)
  const handleManagerLogin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setManagerLoginError(null);

    const cleanInput = managerLoginInput.trim();
    const pass = managerPasswordInput.trim();

    if (!cleanInput) {
      setManagerLoginError('कृपया यूजरनेम, ईमेल या पंजीकृत 10-अंकीय मोबाइल नंबर दर्ज करें।');
      return;
    }
    if (!pass) {
      setManagerLoginError('कृपया पासवर्ड दर्ज करें।');
      return;
    }

    setManagerLoginSubmitting(true);
    try {
      const authResult = await ensureStaffSessionToken(
        { Username: cleanInput, User_ID: cleanInput, Mobile_number: cleanInput },
        'manager',
        pass
      );

      if (!authResult.token || !authResult.user) {
        setManagerLoginError(
          authResult.error || 'गलत यूजरनेम/मोबाइल या पासवर्ड! कृपया पुनः जांचें।'
        );
        return;
      }

      const safeUser: SchoolUser = { ...authResult.user, Password: '' };
      const desig = String(safeUser.Designation || '').trim().toLowerCase();
      const isManager =
        desig.includes('manager') ||
        desig.includes('admin') ||
        desig.includes('principal') ||
        desig.includes('director') ||
        desig.includes('head');

      if (!isManager) {
        setManagerLoginError(
          `यह खाता '${safeUser.Name}' (${safeUser.Designation || 'Staff'}) का है, जो स्कूल मैनेजर नहीं है। मैनेजर पोर्टल केवल स्कूल मैनेजर के लिए आरक्षित है।`
        );
        return;
      }

      // Successful server-verified login
      purgeAllSessionsExcept('manager');
      setManagerUser(safeUser);
      setManagerTab('home');
      setIsManagerMenuOpen(false);
      setActiveTab('manager');
      try {
        localStorage.setItem('evs_manager_user', JSON.stringify(safeUser));
        localStorage.setItem('evs_active_tab', 'manager');
        localStorage.setItem('evs_manager_tab', 'home');
      } catch (err) {
        console.warn('LocalStorage error:', err);
      }
      setManagerLoginInput('');
      setManagerPasswordInput('');
      setManagerLoginError(null);

      // Load protected school datasets under the newly issued staff session
      Promise.allSettled([
        fetchFeeRecoveryBundle(true).then((r) => setFeeRecoverySnapshot(r.snapshot)),
        fetchStudents(true),
        fetchFeeCollection(),
        fetchUsers(),
        fetchHomeworkTracker(false, false),
        fetchStudentBehavior(false, false),
        fetchStaffAttendance(true),
        refreshGatePasses(true),
      ]).catch(() => {});
    } finally {
      setManagerLoginSubmitting(false);
    }
  };

  const handleManagerLogout = () => {
    purgeAllSessionsExcept('none');
    setActiveTab('home');
  };

  // Teacher Authentication Handler (Verified server-side via Apps Script / Server — zero client passwords)
  const handleTeacherLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeacherLoginError(null);
    setTeacherLoginSubmitting(true);

    const query = teacherLoginInput.trim();
    const password = teacherPasswordInput.trim();

    if (!query || !password) {
      setTeacherLoginError('कृपया यूजरनेम/मोबाइल और पासवर्ड दोनों दर्ज करें।');
      setTeacherLoginSubmitting(false);
      return;
    }

    try {
      const authResult = await ensureStaffSessionToken(
        { Username: query, User_ID: query, Mobile_number: query },
        'teacher',
        password
      );

      if (!authResult.token || !authResult.user) {
        setTeacherLoginError(
          authResult.error || 'दर्ज किया गया यूजरनेम या पासवर्ड गलत है। कृपया पुनः प्रयास करें।'
        );
        return;
      }

      const user: SchoolUser = { ...authResult.user, Password: '' };

      // Designation check
      const desig = String(user.Designation || '').trim().toLowerCase();
      const isTeacherAllowed =
        desig.includes('teacher') ||
        desig.includes('faculty') ||
        desig.includes('instructor') ||
        desig.includes('incharge') ||
        desig.includes('head') ||
        desig.includes('manager') ||
        desig.includes('admin') ||
        desig.includes('principal') ||
        desig.includes('director') ||
        desig === '';

      if (!isTeacherAllowed) {
        setTeacherLoginError(`आपका पद '${user.Designation}' है। टीचर पोर्टल केवल अध्यापकों के लिए उपलब्ध है।`);
        return;
      }

      // Success
      purgeAllSessionsExcept('teacher');

      // Look for any persistent assignment from localStorage overrides
      let effectiveAssignedClass = user.Assigned_Class || '';
      try {
        const saved = localStorage.getItem('evs_custom_teacher_class_assignments');
        if (saved) {
          const m = JSON.parse(saved);
          const hit =
            m[user.User_ID] ||
            m[String(user.User_ID || '').toLowerCase()] ||
            m[user.Username || ''] ||
            m[String(user.Username || '').toLowerCase()] ||
            m[user.Name || ''] ||
            m[String(user.Name || '').toLowerCase()];
          if (hit && String(hit).trim()) {
            effectiveAssignedClass = String(hit).trim();
          }
        }
      } catch {}

      const resolvedUser: SchoolUser = { ...user, Assigned_Class: effectiveAssignedClass, Password: '' };
      setTeacherUser(resolvedUser);
      setTeacherPortalTab('home');
      setIsTeacherMenuOpen(false);
      setActiveTab('teacher');
      try {
        localStorage.setItem('evs_teacher_user', JSON.stringify(resolvedUser));
        localStorage.setItem('evs_active_tab', 'teacher');
        localStorage.setItem('evs_teacher_portal_tab', 'home');
      } catch (e) {
        console.warn('LocalStorage error:', e);
      }

      if (resolvedUser.Name) {
        setActiveTeacherName(resolvedUser.Name);
      }
      if (resolvedUser.Assigned_Class) {
        const firstCls = parseAssignedClasses(resolvedUser.Assigned_Class)[0] || resolvedUser.Assigned_Class;
        setHwClass(firstCls);
        setTeacherTrackerClassFilter(firstCls);
        setBehaviorClassFilter(firstCls);
      }
      setTeacherLoginInput('');
      setTeacherPasswordInput('');
      setTeacherLoginError(null);

      // Load protected school datasets + missing teacher datasets under newly minted staff session
      Promise.allSettled([
        fetchFeeRecoveryBundle(true).then((r) => setFeeRecoverySnapshot(r.snapshot)),
        fetchStudents(true),
        fetchFeeCollection(),
        fetchUsers(),
        fetchHomeworkTracker(false, false),
        fetchStudentBehavior(false, false),
        fetchStaffAttendance(true),
        refreshGatePasses(true),
      ]).catch(() => {});
      setTimeout(() => {
        fetchMissingTeacherData();
      }, 100);
    } finally {
      setTeacherLoginSubmitting(false);
    }
  };

  const handleTeacherLogout = () => {
    purgeAllSessionsExcept('none');
    setActiveTab('home');
  };

  // Guard / Gatekeeper Authentication Handlers
  const handleGuardLogin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setGuardLoginError(null);
    const cleanInput = guardLoginInput.trim();
    const pass = guardPasswordInput.trim();
    if (!cleanInput) {
      setGuardLoginError('कृपया यूजरनेम, यूजर आईडी या मोबाइल नंबर दर्ज करें।');
      return;
    }
    if (!pass) {
      setGuardLoginError('कृपया पासवर्ड दर्ज करें।');
      return;
    }
    setGuardLoginSubmitting(true);
    try {
      const authResult = await ensureStaffSessionToken(
        { Username: cleanInput, User_ID: cleanInput, Mobile_number: cleanInput },
        'guard',
        pass
      );
      if (!authResult.token || !authResult.user) {
        setGuardLoginError(authResult.error || 'अमान्य गार्ड/स्टाफ लॉगिन या पासवर्ड!');
        return;
      }
      const safeUser: SchoolUser = { ...authResult.user, Password: '' };
      purgeAllSessionsExcept('guard');
      setGuardUser(safeUser);
      setActiveTab('guard');
      try {
        localStorage.setItem('evs_guard_user', JSON.stringify(safeUser));
        localStorage.setItem('evs_active_tab', 'guard');
      } catch {}
      setGuardLoginInput('');
      setGuardPasswordInput('');
      setGuardLoginError(null);
      Promise.allSettled([fetchStudents(true), refreshGatePasses(true)]).catch(() => {});
    } finally {
      setGuardLoginSubmitting(false);
    }
  };

  const handleGuardLogout = () => {
    purgeAllSessionsExcept('none');
    setActiveTab('home');
  };

  // Driver Authentication Handlers
  const handleDriverLogin = (user: SchoolUser) => {
    purgeAllSessionsExcept('driver');
    setDriverUser(user);
    setActiveTab('driver');
    try {
      localStorage.setItem('evs_logged_driver', JSON.stringify(user));
      localStorage.setItem('evs_active_tab', 'driver');
    } catch (e) {
      console.warn('LocalStorage error:', e);
    }
  };

  const handleDriverLogout = () => {
    purgeAllSessionsExcept('none');
    setActiveTab('home');
  };

  // QR Code Scanner Result Dispatcher
  const handleQRScanned = (scannedValue: string, matchedStudent?: Student) => {
    const studentSearchVal = matchedStudent ? matchedStudent.Student_Name : scannedValue;
    const studentIdVal = matchedStudent ? matchedStudent.Student_ID : scannedValue;

    if (qrScannerTarget === 'managerStudents') {
      setStudentSearchTerm(studentSearchVal);
      if (matchedStudent?.Class) setStudentClassFilter(matchedStudent.Class);
    } else if (qrScannerTarget === 'managerHomework') {
      setHwSearchTerm(studentSearchVal);
      if (matchedStudent?.Class) setHwClassFilter(matchedStudent.Class);
    } else if (qrScannerTarget === 'managerBehavior') {
      setManagerBehaviorSearch(studentSearchVal);
      if (matchedStudent?.Class) setManagerBehaviorClassFilter(matchedStudent.Class);
    } else if (qrScannerTarget === 'managerFees') {
      setManagerFeeSearchTerm(studentSearchVal);
      const targetStudent =
        matchedStudent ||
        students.find(
          (s) =>
            String(s.Student_ID || '').toLowerCase() === scannedValue.toLowerCase() ||
            String(s.Admission_Number || '') === scannedValue
        );
      if (targetStudent) {
        setManagerSelectedFeeStudent(targetStudent);
      }
    } else if (qrScannerTarget === 'teacherTracker' || qrScannerTarget === 'quickHomeworkCheck') {
      setTeacherTrackerSearch(studentSearchVal);
      if (matchedStudent?.Class) setTeacherTrackerClassFilter(matchedStudent.Class);
      const targetStudent =
        matchedStudent ||
        students.find(
          (s) =>
            String(s.Student_ID || '').toLowerCase() === scannedValue.toLowerCase() ||
            String(s.Admission_Number || '') === scannedValue
        );
      if (targetStudent) {
        setSelectedHwTrackerStudent(targetStudent);
        setHwTrackerModalOpen(true);
      }
    } else if (qrScannerTarget === 'addFee') {
      setAddFeeInitialStudentId(studentIdVal);
      setAddFeeModalOpen(true);
    }
  };

  // Dedicated Handler for Saving Student Daily Behavior & Conduct Record (आचरण वगैरह — Teacher Manual Entry)
  const handleSaveStudentBehavior = (record: StudentBehaviorInput, sendWhatsApp: boolean) => {
    const isPres = Boolean(record.Is_Present);
    const dt = normalizeDateISO(record.Date || getLocalDateYMD());
    const sId = String(record.Student_ID || '').trim();
    const newRec: StudentBehaviorRecord = {
      Behavior_ID: isPres ? `BEH-${sId}-${dt}` : `ATT-${sId}-${dt}`,
      Student_ID: sId,
      Date: dt,
      Class: record.Class || '',
      attendance_only: !isPres,
      Is_Bathed: isPres ? Boolean(record.Is_Bathed) : false,
      Nails_Clean: isPres ? Boolean(record.Nails_Clean) : false,
      Uniform_clean: isPres ? Boolean(record.Uniform_clean) : false,
      Good_Manners: isPres ? (record.Good_Manners || 'उत्कृष्ट (Excellent)') : 'लागू नहीं (अनुपस्थित)',
      Discipline: isPres ? Boolean(record.Discipline) : false,
      Is_Present: isPres,
      is_present: isPres ? 'Present' : 'Absent',
      Remark: record.Remark || (isPres ? '' : 'आज छात्र विद्यालय में अनुपस्थित रहा।'),
      AI_Feedback: isPres
        ? ''
        : 'आज छात्र विद्यालय में अनुपस्थित रहा। पढ़ाई और पाठ्यक्रम की निरंतरता के लिए दैनिक उपस्थिति अत्यंत आवश्यक है।',
    };

    // Upsert by Student_ID + Date so manual behavior cleanly upgrades any earlier QR attendance-only row
    setBehaviorList((prev) => {
      const updated = prev.filter(
        (b) => !(String(b.Student_ID || '').trim().toLowerCase() === sId.toLowerCase() && normalizeDateISO(b.Date) === dt)
      );
      return [newRec, ...updated];
    });

    // Save to localStorage for instant persistence (upserting by Student_ID + Date)
    try {
      const existing = localStorage.getItem('evs_custom_behavior_records');
      const list: StudentBehaviorRecord[] = existing ? JSON.parse(existing) : [];
      const filtered = list.filter(
        (b) => !(String(b.Student_ID || '').trim().toLowerCase() === sId.toLowerCase() && normalizeDateISO(b.Date) === dt)
      );
      filtered.unshift(newRec);
      localStorage.setItem('evs_custom_behavior_records', JSON.stringify(filtered));
    } catch (e) {
      console.warn('localStorage error for behavior:', e);
    }

    // Sync to local server API & Google Apps Script in background
    const behPayload = {
      action: 'addBehavior',
      behavior_id: newRec.Behavior_ID,
      student_id: newRec.Student_ID,
      date: newRec.Date,
      class: newRec.Class,
      attendance_only: false,
      is_bathed: newRec.Is_Bathed,
      nails_clean: newRec.Nails_Clean,
      uniform_clean: newRec.Uniform_clean,
      good_manners: newRec.Good_Manners,
      discipline: newRec.Discipline,
      is_present: newRec.Is_Present,
      remark: newRec.Remark,
    };

    try {
      const activeScriptUrl = getEffectiveApiUrl();

      fetch('/api/behavior', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(behPayload),
      }).catch(() => {});

      fetch('/api/forward-apps-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(behPayload),
      }).catch(() => {});

      fetch(activeScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(behPayload),
      }).catch(() => {});

      // GET fallback for sheet sync
      const getUrl = `${activeScriptUrl}?action=addBehavior&behavior_id=${encodeURIComponent(behPayload.behavior_id)}&student_id=${encodeURIComponent(behPayload.student_id)}&date=${encodeURIComponent(behPayload.date)}&class=${encodeURIComponent(behPayload.class)}&is_bathed=${behPayload.is_bathed ? 'Yes' : 'No'}&nails_clean=${behPayload.nails_clean ? 'Yes' : 'No'}&uniform_clean=${behPayload.uniform_clean ? 'Yes' : 'No'}&good_manners=${encodeURIComponent(behPayload.good_manners)}&discipline=${behPayload.discipline ? 'Good' : 'Needs Improvement'}&is_present=${behPayload.is_present ? 'Present' : 'Absent'}&remark=${encodeURIComponent(behPayload.remark)}`;
      fetch(getUrl).catch(() => {});
    } catch {}

    // Broadcast real-time update to all tabs and devices
    realtimeSync.broadcastUpdate('behavior', 'addBehavior', newRec);

    setSyncToastMessage('✅ छात्र का आचरण व अनुशासन रिकॉर्ड सुरक्षित हो गया!');
    setTimeout(() => setSyncToastMessage(null), 3000);

    setTimeout(() => {
      fetchStudentBehavior();
    }, 1000);
  };

  // Batch Save Handler for Classroom Bulk Attendance & Conduct Register
  const handleSaveBatchBehavior = async (records: Partial<StudentBehaviorRecord>[]) => {
    if (!records || records.length === 0) return;

    const effectiveScriptUrl = getEffectiveApiUrl();

    // Standardize all fields with reliable presence detection and ISO dates
    const formattedRecords: StudentBehaviorRecord[] = records.map((rec) => {
      const sId = String(rec.Student_ID || (rec as any).student_id || '').trim();
      const rawDt = rec.Date || (rec as any).date || getLocalDateYMD();
      const dt = normalizeDateISO(rawDt);
      const cls = rec.Class || (rec as any).class || '';
      const bId = rec.Behavior_ID || (rec as any).behavior_id || `BEH-${sId}-${dt}`;
      const isPres = isBehaviorPresent(rec);
      const isAttOnly = isAttendanceOnlyRecord({ ...rec, Behavior_ID: bId });

      if (isAttOnly) {
        return {
          Behavior_ID: bId,
          Student_ID: sId,
          Date: dt,
          Class: cls,
          attendance_only: true,
          Is_Present: isPres,
          is_present: isPres ? 'Present' : 'Absent',
          Is_Bathed: false,
          is_bathed: 'N/A',
          Nails_Clean: false,
          nails_clean: 'N/A',
          Uniform_clean: false,
          uniform_clean: 'N/A',
          Good_Manners: rec.Good_Manners || 'केवल उपस्थिति (QR)',
          Discipline: false,
          discipline: 'N/A',
          Remark: rec.Remark || 'QR स्कैन द्वारा केवल उपस्थिति दर्ज',
          AI_Feedback: '',
        } as StudentBehaviorRecord;
      }

      const isBathed = isPres
        ? (rec.Is_Bathed === true || (rec as any).is_bathed === true || (rec.Is_Bathed !== false && (rec as any).is_bathed !== 'No'))
        : false;

      const nailsClean = isPres
        ? (rec.Nails_Clean === true || (rec as any).nails_clean === true || (rec.Nails_Clean !== false && (rec as any).nails_clean !== 'No'))
        : false;

      const uniformClean = isPres
        ? (rec.Uniform_clean === true || (rec as any).uniform_clean === true || (rec.Uniform_clean !== false && (rec as any).uniform_clean !== 'No'))
        : false;

      const disciplineGood = isPres
        ? (rec.Discipline === true || (rec as any).discipline === true || (rec.Discipline !== false && (rec as any).discipline !== 'Needs Improvement'))
        : false;

      return {
        Behavior_ID: bId,
        Student_ID: sId,
        Date: dt,
        Class: cls,
        attendance_only: false,
        Is_Present: isPres,
        is_present: isPres ? 'Present' : 'Absent',
        Is_Bathed: isBathed,
        is_bathed: isBathed ? 'Yes' : 'No',
        Nails_Clean: nailsClean,
        nails_clean: nailsClean ? 'Yes' : 'No',
        Uniform_clean: uniformClean,
        uniform_clean: uniformClean ? 'Yes' : 'No',
        Good_Manners: rec.Good_Manners || (isPres ? 'उत्कृष्ट (Excellent)' : 'लागू नहीं (अनुपस्थित)'),
        Discipline: disciplineGood,
        discipline: disciplineGood ? 'Good' : 'Needs Improvement',
        Remark: rec.Remark || (isPres ? 'कक्षा में उपस्थित, स्वच्छ व अनुशासित' : 'आज छात्र विद्यालय में अनुपस्थित रहा।'),
        AI_Feedback: rec.AI_Feedback || (isPres ? 'नियमित उपस्थिति व स्वच्छता बनाए रखें।' : 'आज छात्र विद्यालय में अनुपस्थित रहा।'),
      } as StudentBehaviorRecord;
    });

    // 1. Update React state immediately
    setBehaviorList((prev) => {
      const updated = [...prev];
      formattedRecords.forEach((fullRec) => {
        const sId = String(fullRec.Student_ID || '').trim().toLowerCase();
        const dt = fullRec.Date;
        const bId = fullRec.Behavior_ID;
        const idx = updated.findIndex(
          (b) =>
            b.Behavior_ID === bId ||
            (sId && String(b.Student_ID || '').trim().toLowerCase() === sId && b.Date === dt)
        );
        if (idx >= 0) {
          updated[idx] = fullRec;
        } else {
          updated.unshift(fullRec);
        }
      });
      return updated;
    });

    // 2. Persist in localStorage
    try {
      const existing = localStorage.getItem('evs_custom_behavior_records');
      const list: StudentBehaviorRecord[] = existing ? JSON.parse(existing) : [];
      formattedRecords.forEach((fullRec) => {
        const sId = String(fullRec.Student_ID || '').trim().toLowerCase();
        const dt = fullRec.Date;
        const bId = fullRec.Behavior_ID;
        const idx = list.findIndex(
          (b) =>
            b.Behavior_ID === bId ||
            (sId && String(b.Student_ID || '').trim().toLowerCase() === sId && b.Date === dt)
        );
        if (idx >= 0) {
          list[idx] = fullRec;
        } else {
          list.unshift(fullRec);
        }
      });
      localStorage.setItem('evs_custom_behavior_records', JSON.stringify(list));
    } catch (e) {
      console.warn('localStorage batch save error:', e);
    }

    // 3. Send batch to server API (server persists locally and forwards to Google Apps Script atomically)
    try {
      const apiRes = await fetch('/api/behavior', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          behavior: formattedRecords,
          appsScriptUrl: effectiveScriptUrl,
        }),
      });
      if (!apiRes.ok && effectiveScriptUrl) {
        // Direct browser fallback to Google Apps Script if server was offline
        fetch(effectiveScriptUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'batchAddBehavior',
            records: formattedRecords,
          }),
        }).catch(() => {});
      }
    } catch (apiErr) {
      console.warn('Server batch behavior error:', apiErr);
      if (effectiveScriptUrl) {
        fetch(effectiveScriptUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'batchAddBehavior',
            records: formattedRecords,
          }),
        }).catch(() => {});
      }
    }

    // 4. Debounced background sheet refresh so rapid QR scanning doesn't trigger repeated reloads
    if (behaviorRefreshTimerRef.current) {
      clearTimeout(behaviorRefreshTimerRef.current);
    }
    behaviorRefreshTimerRef.current = setTimeout(() => {
      fetchStudentBehavior(false);
    }, 2500);

    const presCount = formattedRecords.filter((r) => r.Is_Present).length;
    const absCount = formattedRecords.length - presCount;
    const allAttOnly = formattedRecords.every((r) => isAttendanceOnlyRecord(r));
    setSyncToastMessage(
      allAttOnly
        ? `✅ ${formattedRecords.length} छात्र की केवल QR हाजिरी (Present) सुरक्षित हो गई!`
        : `✅ ${formattedRecords.length} छात्रों की हाजिरी (${presCount} उपस्थित, ${absCount} अनुपस्थित) सुरक्षित हो गई!`
    );
    setTimeout(() => setSyncToastMessage(null), 3500);
  };

  // Manager & Permitted Teacher 1-Scan Instant QR Attendance Handler (Strictly Attendance-Only — NEVER overwrites or adds Behavior!)
  const handleInstantQrAttendance = async (student: Student, dateISO: string) => {
    const canManagerScan = Boolean(managerUser && activeTab === 'manager');
    const canTeacherScan = Boolean(teacherUser && activeTab === 'teacher' && teacherQrAttendanceAllowed);
    if (!canManagerScan && !canTeacherScan) return;

    const dt = normalizeDateISO(dateISO || getLocalDateYMD());
    const sId = String(student.Student_ID || '').trim();
    if (!sId) return;
    const scannerLabel = canManagerScan
      ? `Manager: ${managerUser?.Name || 'Manager'}`
      : `Teacher: ${teacherUser?.Name || 'Teacher'}`;

    // If teacher has already added manual behavior for this student today, keep all behavior fields intact & only mark Present
    const existingManual = behaviorList.find(
      (b) =>
        String(b.Student_ID || '').trim().toLowerCase() === sId.toLowerCase() &&
        normalizeDateISO(b.Date) === dt &&
        !isAttendanceOnlyRecord(b)
    );

    if (existingManual) {
      await handleSaveBatchBehavior([
        {
          ...existingManual,
          Is_Present: true,
          is_present: 'Present',
        },
      ]);
      return;
    }

    await handleSaveBatchBehavior([
      {
        Behavior_ID: `ATT-${sId}-${dt}`,
        Student_ID: sId,
        Date: dt,
        Class: student.Class || '',
        attendance_only: true,
        Is_Present: true,
        is_present: 'Present',
        Is_Bathed: false,
        is_bathed: 'N/A',
        Nails_Clean: false,
        nails_clean: 'N/A',
        Uniform_clean: false,
        uniform_clean: 'N/A',
        Good_Manners: 'केवल उपस्थिति (QR)',
        Discipline: false,
        discipline: 'N/A',
        Remark: `QR स्कैन द्वारा केवल उपस्थिति दर्ज (${scannerLabel})`,
        AI_Feedback: '',
      },
    ]);
  };

  // Sync Teacher QR Attendance & workflow permissions reliably across AI Studio & Vercel
  const syncTeacherQrAttendanceAccess = async (forceRefresh = false, showToast = false) => {
    if (!forceRefresh && !showToast && loadedModulesRef.current.qrAccess) {
      return;
    }
    if (showToast) setTeacherQrStatusChecking(true);
    try {
      const activeUrl = getEffectiveApiUrl();
      let resolvedEnabled: boolean | null = null;
      let serverSheetSynced = false;

      try {
        const r = await fetch(`/api/teacher-qr-attendance-access${forceRefresh ? '?refresh=1&' : '?'}_t=${Date.now()}`, {
          headers: { 'x-apps-script-url': activeUrl },
          cache: 'no-store',
        });
        if (r.ok && r.headers.get('content-type')?.includes('application/json')) {
          const data = await r.json();
          serverSheetSynced = Boolean(data?.sheetSynced);
          if (data?.access && typeof data.access.enabled === 'boolean' && (serverSheetSynced || (!forceRefresh && data.access.updatedAt))) {
            resolvedEnabled = Boolean(data.access.enabled);
          }
        }
      } catch {}

      // On Vercel (where /api/* returns HTML) OR whenever server didn't confirm Sheet sync, read directly from Google Apps Script workflow
      if (resolvedEnabled === null || !serverSheetSynced || forceRefresh) {
        try {
          const wf = await fetchReportCardWorkflowFromServer(forceRefresh || !serverSheetSynced);
          if (wf) {
            setReportCardWorkflow(wf);
            if (wf.accessConfig && typeof wf.accessConfig.allowTeacherQrAttendance === 'boolean') {
              resolvedEnabled = Boolean(wf.accessConfig.allowTeacherQrAttendance);
            }
          }
        } catch {}
      }

      if (resolvedEnabled !== null) {
        const finalVal = resolvedEnabled;
        setTeacherQrAttendanceAllowed((prev) => (prev === finalVal ? prev : finalVal));
        setReportCardWorkflow((prev) =>
          prev.accessConfig.allowTeacherQrAttendance === finalVal
            ? prev
            : {
                ...prev,
                accessConfig: {
                  ...prev.accessConfig,
                  allowTeacherQrAttendance: finalVal,
                },
              }
        );
        try {
          localStorage.setItem('evs_teacher_qr_attendance_allowed', finalVal ? 'true' : 'false');
        } catch {}
        if (showToast) {
          setSyncToastMessage(
            finalVal
              ? '✅ अनुमति चालू है! अब आप तुरंत QR हाजिरी स्कैनर खोल सकते हैं।'
              : '🔒 अभी मैनेजर द्वारा टीचर QR हाजिरी अनुमति बंद रखी गई है।'
          );
          setTimeout(() => setSyncToastMessage(null), 3500);
        }
      }
      loadedModulesRef.current.qrAccess = true;
    } catch {
      if (showToast) {
        setSyncToastMessage('⚠️ अनुमति स्थिति जांचने में समस्या आई।');
        setTimeout(() => setSyncToastMessage(null), 3000);
      }
    } finally {
      if (showToast) setTeacherQrStatusChecking(false);
    }
  };

  // Manager-Only Toggle: Enable / Disable Instant QR Attendance for Teachers (All Classes)
  const handleToggleTeacherQrAttendance = async (nextVal?: boolean) => {
    if (!managerUser) return;
    const targetEnabled = typeof nextVal === 'boolean' ? nextVal : !teacherQrAttendanceAllowed;
    const activeUrl = getEffectiveApiUrl();
    const managerName = managerUser.Name || 'Manager';
    lastQrAccessMutationAtRef.current = Date.now();
    setTeacherQrAttendanceToggleBusy(true);
    setTeacherQrAttendanceAllowed(targetEnabled);
    try {
      localStorage.setItem('evs_teacher_qr_attendance_allowed', targetEnabled ? 'true' : 'false');
    } catch {}
    try {
      // Save partial patch via workflow helper so latest allowTeacherPtmView & allowParentView are preserved from Sheet
      const wfRes = await updateReportCardAccessConfigOnServer({
        allowTeacherQrAttendance: targetEnabled,
        updatedBy: managerName,
      });
      if (wfRes?.snapshot) {
        setReportCardWorkflow(wfRes.snapshot);
      }

      let sheetSynced = Boolean(wfRes?.sheetSynced);
      if (!wfRes?.serverOk || !sheetSynced) {
        try {
          const r = await fetch('/api/teacher-qr-attendance-access', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-apps-script-url': activeUrl,
            },
            body: JSON.stringify({
              enabled: targetEnabled,
              updatedBy: managerName,
              appsScriptUrl: activeUrl,
            }),
          });
          if (r.ok && r.headers.get('content-type')?.includes('application/json')) {
            const json = await r.json();
            if (json?.sheetSynced) sheetSynced = true;
          }
        } catch {}
      }

      realtimeSync.broadcastUpdate('teacher_qr_attendance_access', 'update', { enabled: targetEnabled });
      realtimeSync.broadcastUpdate('report_card_workflow', 'access_updated', { enabled: targetEnabled });

      if (!sheetSynced && !wfRes?.serverOk) {
        setSyncToastMessage(`⚠️ अनुमति फोन में बदली गई, पर Google Sheet तक सेव नहीं हो सकी${wfRes?.sheetError ? `: ${wfRes.sheetError}` : '। कृपया Apps Script Sync जांचें।'}`);
      } else {
        setSyncToastMessage(
          targetEnabled
            ? `✅ टीचर्स के लिए तुरंत QR हाजिरी चालू हो गया${sheetSynced ? ' (Google Sheet क्लाउड सिंक पूर्ण)' : ''}!`
            : `🔒 टीचर्स के लिए तुरंत QR हाजिरी बंद कर दिया गया${sheetSynced ? ' (Google Sheet क्लाउड सिंक पूर्ण)' : ''}!`
        );
      }
      setTimeout(() => setSyncToastMessage(null), 4500);
    } catch {
      setSyncToastMessage('⚠️ अनुमति सेव करने में समस्या आई, कृपया पुनः प्रयास करें।');
      setTimeout(() => setSyncToastMessage(null), 3500);
    } finally {
      setTeacherQrAttendanceToggleBusy(false);
    }
  };

  // Handler for Manager to Assign Class(es) to Teachers/Staff (Supports 1, 2, 3 or more classes)
  const handleAssignClassToUser = async (userIdOrUsername: string, newClass: string | string[], userName?: string) => {
    const cleanId = String(userIdOrUsername || '').trim();
    const classesArray = Array.isArray(newClass)
      ? Array.from(new Set(newClass.map((s) => String(s || '').trim()).filter(Boolean)))
      : parseAssignedClasses(newClass);
    const cleanClass = classesArray.join(', ');
    const matchedUser = usersList.find(
      (u) =>
        (u.User_ID && u.User_ID.toLowerCase() === cleanId.toLowerCase()) ||
        (u.Username && u.Username.toLowerCase() === cleanId.toLowerCase()) ||
        (userName && u.Name && u.Name.toLowerCase() === userName.toLowerCase())
    );
    const resolvedUsername = matchedUser?.Username || (!matchedUser?.User_ID ? cleanId : undefined);

    // 1. Update React state for usersList
    setUsersList((prev) => {
      const updated = prev.map((u) => {
        const match =
          (u.User_ID && u.User_ID.toLowerCase() === cleanId.toLowerCase()) ||
          (u.Username && u.Username.toLowerCase() === cleanId.toLowerCase()) ||
          (userName && u.Name && u.Name.toLowerCase() === userName.toLowerCase());
        if (match) {
          return { ...u, Assigned_Class: cleanClass };
        }
        return u;
      });
      saveToPhoneMemory(CACHE_KEY_USERS, updated);
      return updated;
    });

    // 2. Persist in localStorage
    try {
      const saved = localStorage.getItem('evs_custom_teacher_class_assignments');
      const assignments = saved ? JSON.parse(saved) : {};
      assignments[cleanId] = cleanClass;
      assignments[cleanId.toLowerCase()] = cleanClass;
      if (resolvedUsername) {
        assignments[resolvedUsername] = cleanClass;
        assignments[resolvedUsername.toLowerCase()] = cleanClass;
      }
      if (userName) {
        assignments[userName] = cleanClass;
        assignments[userName.toLowerCase()] = cleanClass;
      }
      localStorage.setItem('evs_custom_teacher_class_assignments', JSON.stringify(assignments));
    } catch (e) {
      console.warn('localStorage error saving assignment:', e);
    }

    // 3. Update active teacherUser if currently logged in
    setTeacherUser((prev) => {
      if (!prev) return prev;
      const match =
        (prev.User_ID && prev.User_ID.toLowerCase() === cleanId.toLowerCase()) ||
        (prev.Username && prev.Username.toLowerCase() === cleanId.toLowerCase()) ||
        (userName && prev.Name && prev.Name.toLowerCase() === userName.toLowerCase());
      if (match) {
        const upd = { ...prev, Assigned_Class: cleanClass };
        try {
          localStorage.setItem('evs_teacher_user', JSON.stringify(upd));
        } catch {}
        if (classesArray.length > 0) {
          setHwClass(classesArray[0]);
          setTeacherTrackerClassFilter(classesArray[0]);
          setBehaviorClassFilter(classesArray[0]);
        }
        return upd;
      }
      return prev;
    });

    // 4. Dual-sync to backend server AND directly to Google Apps Script (so Vercel cross-device sync also succeeds!)
    const activeUrl = getEffectiveApiUrl();
    const syncRes = await dualSyncWriteToSheet({
      apiPath: '/api/assign-teacher-class',
      apiBody: {
        userId: cleanId,
        assignedClass: cleanClass,
        userName: userName,
        username: resolvedUsername,
        appsScriptUrl: activeUrl,
      },
      directPayload: {
        action: 'assignTeacherClass',
        user_id: cleanId,
        assigned_class: cleanClass,
        name: userName || '',
        username: resolvedUsername || '',
      },
      overrideUrl: activeUrl,
    });

    // 5. Broadcast real-time update across all connected tabs and devices
    realtimeSync.broadcastUpdate('users', 'assignTeacherClass', {
      userId: cleanId,
      assignedClass: cleanClass,
      userName: userName,
    });

    const classCount = classesArray.length;
    let clsTitle = 'हटा दी गई';
    if (classCount === 1) {
      clsTitle = `Class ${getClassName(classesArray[0])}`;
    } else if (classCount > 1) {
      clsTitle = `${classCount} कक्षाएं (${classesArray.map((c) => `Class ${getClassName(c)}`).join(', ')})`;
    }
    if (syncRes.sheetSynced || syncRes.serverOk) {
      setSyncToastMessage(`🎉 ${userName || 'अध्यापक'} को ${clsTitle} सफलतापूर्वक असाइन कर दी गई${syncRes.sheetSynced ? ' (Google Sheet सेव पूर्ण)' : ''}!`);
    } else {
      setSyncToastMessage(`⚠️ कक्षा स्थानीय रूप से बदली गई, पर Google Sheet में सेव नहीं हो सकी: ${syncRes.sheetError || 'कनेक्शन जांचें'}`);
    }
    setTimeout(() => setSyncToastMessage(null), 4000);
  };

  // Handler for Manager to save Extended Teacher Profile (Assigned Subjects, Department, Teacher Photo)
  const handleSaveTeacherProfile = async (
    user: SchoolUser,
    patch: { assigned_subjects?: string; department?: string; teacher_photo?: string }
  ) => {
    const cleanSubjects =
      patch.assigned_subjects !== undefined ? patch.assigned_subjects : String(user.Assigned_Subjects || '');
    const cleanDept =
      patch.department !== undefined ? patch.department : String(user.Department || '');
    const cleanPhoto =
      patch.teacher_photo !== undefined ? patch.teacher_photo : String(user.Teacher_Photo || '');

    const uidKey = String(user.User_ID || user.Username || user.Name || '').trim().toLowerCase();

    setUsersList((prev) => {
      const updated = prev.map((u) => {
        const match =
          (user.User_ID && u.User_ID && u.User_ID.toLowerCase() === user.User_ID.toLowerCase()) ||
          (user.Username && u.Username && u.Username.toLowerCase() === user.Username.toLowerCase()) ||
          (user.Name && u.Name && u.Name.toLowerCase() === user.Name.toLowerCase());
        if (!match) return u;
        return {
          ...u,
          Assigned_Subjects: cleanSubjects,
          Department: cleanDept,
          Teacher_Photo: cleanPhoto,
        };
      });
      saveToPhoneMemory(CACHE_KEY_USERS, updated);
      return updated;
    });

    setTeacherUser((prev) => {
      if (!prev) return prev;
      const pKey = String(prev.User_ID || prev.Username || prev.Name || '').trim().toLowerCase();
      if (pKey !== uidKey) return prev;
      const upd = {
        ...prev,
        Assigned_Subjects: cleanSubjects,
        Department: cleanDept,
        Teacher_Photo: cleanPhoto,
      };
      try {
        localStorage.setItem('evs_teacher_user', JSON.stringify(upd));
      } catch {}
      return upd;
    });

    const res = await saveTeacherProfileDualSync({
      userId: user.User_ID || user.Username,
      username: user.Username,
      userName: user.Name,
      assigned_subjects: cleanSubjects,
      department: cleanDept,
      teacher_photo: cleanPhoto,
      updated_by: managerUser?.Name || 'Manager',
      overrideUrl: getEffectiveApiUrl(),
    });

    if (res.sheetSynced || res.serverOk) {
      setSyncToastMessage(`✅ ${user.Name} की विषय/विभाग/फोटो प्रोफ़ाइल सेव हो गई!`);
    } else {
      setSyncToastMessage(`⚠️ प्रोफ़ाइल डिवाइस में सेव हुई, पर Google Sheet सिंक लंबित है।`);
    }
    setTimeout(() => setSyncToastMessage(null), 3500);
  };

  // Dedicated Handler for Student Homework QR Tracker Modal (Complete/Incomplete)
  const handleUpdateHomeworkStatusModal = (
    recordId: string,
    status: 'Completed' | 'Incompleted',
    studentId: string,
    subject?: string,
    date?: string,
    remark?: string
  ) => {
    const sId = String(studentId || '').trim();
    const cleanDate = normalizeDateISO(date || getLocalDateYMD());
    const recId = recordId || `TRK-${sId}-${cleanDate}`;
    const cleanSubj = subject || 'General';

    setHwTrackerList((prev) => {
      // Remove ANY existing conflicting record for this student on this date
      const filtered = prev.filter(
        (rec) =>
          !(
            (rec.ID && rec.ID === recId) ||
            (String(rec.Student_ID || '').toLowerCase().trim() === sId.toLowerCase() &&
              (normalizeDateISO(rec.Date) === cleanDate || !rec.Date))
          )
      );

      const studentObj = students.find(
        (s) => String(s.Student_ID || '').toLowerCase() === sId.toLowerCase()
      );

      const newRecord: HomeworkTrackerRecord = {
        ID: recId,
        Date: cleanDate,
        Class: studentObj?.Class || 'C12',
        Student_ID: sId,
        Subject: cleanSubj,
        Last_homework_Status: status,
      };

      const updated = [newRecord, ...filtered];
      try {
        localStorage.setItem('evs_custom_hw_tracker', JSON.stringify(updated));
      } catch (e) {
        console.warn('localStorage error:', e);
      }
      return updated;
    });

    const trkPayload = {
      action: 'updateHomeworkTracker',
      record_id: recId,
      student_id: sId,
      status: status,
      subject: cleanSubj,
      date: cleanDate,
      remark: remark,
    };

    try {
      const activeScriptUrl = getEffectiveApiUrl();

      fetch('/api/homework-tracker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(trkPayload),
      }).catch(() => {});

      fetch('/api/forward-apps-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(trkPayload),
      }).catch(() => {});

      fetch(activeScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(trkPayload),
      }).catch(() => {});

      const getUrl = `${activeScriptUrl}?action=updateHomeworkTracker&record_id=${encodeURIComponent(trkPayload.record_id)}&student_id=${encodeURIComponent(trkPayload.student_id)}&status=${encodeURIComponent(trkPayload.status)}&subject=${encodeURIComponent(trkPayload.subject)}&date=${encodeURIComponent(trkPayload.date)}`;
      fetch(getUrl).catch(() => {});
    } catch {}

    // Broadcast real-time update to all tabs and devices
    realtimeSync.broadcastUpdate('homework', 'updateHomeworkTracker', { recordId: recId, studentId: sId, status });
  };

  // One-Click Toggle Homework Tracker Status (Completed / Incompleted)
  const handleToggleHomeworkStatus = (recordId: string, currentStatus: string, studentId: string) => {
    const sId = String(studentId || '').trim();
    const nextStatus = (currentStatus || '').toLowerCase().includes('incom') ? 'Completed' : 'Incompleted';

    setHwTrackerList((prev) => {
      const matched = prev.find(
        (r) => r.ID === recordId || (sId && String(r.Student_ID || '').toLowerCase() === sId.toLowerCase())
      );
      const cleanDate = matched ? normalizeDateISO(matched.Date) : normalizeDateISO(getLocalDateYMD());

      // Filter out ANY older/conflicting records for this student on this date
      const filtered = prev.filter(
        (rec) =>
          !(
            rec.ID === recordId ||
            (sId && String(rec.Student_ID || '').toLowerCase().trim() === sId.toLowerCase().trim() &&
              (normalizeDateISO(rec.Date) === cleanDate || !rec.Date))
          )
      );

      const updatedRecord: HomeworkTrackerRecord = {
        ID: recordId || `TRK-${sId}-${cleanDate}`,
        Date: cleanDate,
        Class: matched?.Class || '',
        Student_ID: sId || matched?.Student_ID || '',
        Subject: matched?.Subject || 'General',
        Last_homework_Status: nextStatus,
      };

      const updated = [updatedRecord, ...filtered];
      try {
        localStorage.setItem('evs_custom_hw_tracker', JSON.stringify(updated));
      } catch (e) {
        console.warn('localStorage error:', e);
      }
      return updated;
    });

    // Background sync to server API and Apps Script
    const togglePayload = {
      action: 'updateHomeworkTracker',
      record_id: recordId,
      student_id: sId,
      status: nextStatus,
    };

    try {
      const activeScriptUrl = getEffectiveApiUrl();

      fetch('/api/homework-tracker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(togglePayload),
      }).catch(() => {});

      fetch('/api/forward-apps-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(togglePayload),
      }).catch(() => {});

      fetch(activeScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(togglePayload),
      }).catch(() => {});

      const getUrl = `${activeScriptUrl}?action=updateHomeworkTracker&record_id=${encodeURIComponent(togglePayload.record_id)}&student_id=${encodeURIComponent(togglePayload.student_id)}&status=${encodeURIComponent(togglePayload.status)}`;
      fetch(getUrl).catch(() => {});
    } catch {}

    // Broadcast real-time update to all tabs and devices
    realtimeSync.broadcastUpdate('homework', 'toggleHomeworkStatus', { recordId, studentId: sId, nextStatus });

    setSyncToastMessage(
      nextStatus === 'Completed'
        ? '✅ छात्र का होमवर्क पूर्ण (Completed) मार्क हो गया!'
        : '⚠️ छात्र का होमवर्क अपूर्ण (Incompleted) मार्क हो गया!'
    );
    setTimeout(() => setSyncToastMessage(null), 2500);
  };

  // 1-Click Set Individual Student Homework Status
  const handleSetStudentHomeworkStatus = (
    studentId: string,
    hwDate: string,
    hwClass: string,
    hwSubject: string,
    targetStatus: 'Completed' | 'Incompleted'
  ) => {
    const sId = String(studentId || '').trim();
    const cleanDate = normalizeDateISO(hwDate || getLocalDateYMD());
    const recId = `TRK-${sId}-${cleanDate}`;

    setHwTrackerList((prev) => {
      // Remove any prior records for this student on this date so no dual status occurs
      const filtered = prev.filter(
        (r) =>
          !(
            (r.ID && r.ID === recId) ||
            (String(r.Student_ID || r.ID || '').trim().toLowerCase() === sId.toLowerCase() &&
              (normalizeDateISO(r.Date) === cleanDate || !r.Date))
          )
      );

      const newRecord: HomeworkTrackerRecord = {
        ID: recId,
        Date: cleanDate,
        Class: hwClass || '',
        Student_ID: sId,
        Subject: hwSubject || 'General',
        Last_homework_Status: targetStatus,
      };

      const updated = [newRecord, ...filtered];
      try {
        localStorage.setItem('evs_custom_hw_tracker', JSON.stringify(updated));
      } catch (e) {
        console.warn('localStorage error:', e);
      }
      return updated;
    });

    // Sync to backend API & Google Apps Script
    const activeScriptUrl = getEffectiveApiUrl();
    const payload = {
      action: 'updateHomeworkTracker',
      record_id: recId,
      student_id: sId,
      date: cleanDate,
      class: hwClass,
      subject: hwSubject,
      status: targetStatus,
      appsScriptUrl: activeScriptUrl,
    };

    try {
      // 1. Forward through server proxy (guaranteed no-CORS, follows Google Apps Script redirects)
      fetch('/api/forward-apps-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {});

      // 2. Also save to server API endpoint
      fetch('/api/homework-tracker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {});

      // 3. Direct browser attempt to Apps Script
      fetch(activeScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      }).catch(() => {});

      // 4. GET query fallback
      const getUrl = `${activeScriptUrl}?action=updateHomeworkTracker&record_id=${encodeURIComponent(recId)}&student_id=${encodeURIComponent(sId)}&date=${encodeURIComponent(cleanDate)}&class=${encodeURIComponent(hwClass)}&subject=${encodeURIComponent(hwSubject)}&status=${encodeURIComponent(targetStatus)}`;
      fetch(getUrl).catch(() => {});
    } catch {}

    const matchedStudent = students.find((s) => String(s.Student_ID || '').toLowerCase() === sId.toLowerCase());
    const name = matchedStudent?.Student_Name || sId;
    setSyncToastMessage(
      targetStatus === 'Completed'
        ? `✅ ${name}: होमवर्क Complete (Google Sheet में दर्ज)`
        : `⚠️ ${name}: होमवर्क Incomplete (Google Sheet में दर्ज)`
    );
    setTimeout(() => setSyncToastMessage(null), 2500);
  };

  // Bulk Set Class Homework Status
  const handleBulkSetHomeworkStatus = (
    studentIds: string[],
    hwDate: string,
    hwClass: string,
    hwSubject: string,
    targetStatus: 'Completed' | 'Incompleted'
  ) => {
    const cleanDate = normalizeDateISO(hwDate || getLocalDateYMD());
    const idSet = new Set(studentIds.map((id) => String(id).trim().toLowerCase()));

    setHwTrackerList((prev) => {
      // Filter out existing records for all these students on this date to replace them cleanly
      const filtered = prev.filter(
        (r) =>
          !(
            idSet.has(String(r.Student_ID || r.ID || '').trim().toLowerCase()) &&
            (normalizeDateISO(r.Date) === cleanDate || !r.Date)
          )
      );

      const newRecords: HomeworkTrackerRecord[] = studentIds.map((sId) => ({
        ID: `TRK-${sId}-${cleanDate}`,
        Date: cleanDate,
        Class: hwClass || '',
        Student_ID: String(sId).trim(),
        Subject: hwSubject || 'General',
        Last_homework_Status: targetStatus,
      }));

      const updated = [...newRecords, ...filtered];
      try {
        localStorage.setItem('evs_custom_hw_tracker', JSON.stringify(updated));
      } catch (e) {
        console.warn('localStorage error:', e);
      }
      return updated;
    });

    const activeScriptUrl = getEffectiveApiUrl();
    const bulkPayload = {
      action: 'bulkUpdateHomeworkTracker',
      student_ids: studentIds,
      date: cleanDate,
      class: hwClass,
      subject: hwSubject,
      status: targetStatus,
      appsScriptUrl: activeScriptUrl,
    };

    // Forward bulk action to server forwarder & API
    try {
      fetch('/api/forward-apps-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bulkPayload),
      }).catch(() => {});

      fetch('/api/homework-tracker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bulkPayload),
      }).catch(() => {});

      fetch(activeScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(bulkPayload),
      }).catch(() => {});

      // For 100% Google Sheet compatibility across older and newer Apps Script deployments:
      // Also send individual record updates in parallel batches
      studentIds.forEach((sId) => {
        const single = {
          action: 'updateHomeworkTracker',
          record_id: `TRK-${sId}-${cleanDate}`,
          student_id: sId,
          date: cleanDate,
          class: hwClass,
          subject: hwSubject,
          status: targetStatus,
          appsScriptUrl: activeScriptUrl,
        };
        fetch('/api/forward-apps-script', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(single),
        }).catch(() => {});
      });
    } catch {}

    setSyncToastMessage(
      `✅ सभी ${studentIds.length} छात्रों का कार्य Google Sheet में '${targetStatus === 'Completed' ? 'Complete (पूर्ण)' : 'Incomplete'}' दर्ज हुआ!`
    );
    setTimeout(() => setSyncToastMessage(null), 3000);
  };

  // Add Fee Handler (Manager & Principal)
  const handleFeeAdded = async (newRec: FeeCollectionRecord, sendWhatsApp: boolean) => {
    // Update synchronously via ref so sequential multi-head split calls never overwrite each other
    const updatedRecords = [newRec, ...feeRecordsRef.current];
    feeRecordsRef.current = updatedRecords;
    setFeeRecords(updatedRecords);

    // Update fee balance mapping accurately via computeStudentFeeMetrics
    const sId = (newRec.Student_ID || '').toLowerCase();
    const targetStudent = students.find((s) => (s.Student_ID || '').toLowerCase() === sId);
    if (targetStudent) {
      const metrics = computeStudentFeeMetrics(targetStudent, updatedRecords);
      setFeeBalances((prev) => ({
        ...prev,
        [sId]: metrics.dueBalance,
      }));
      if (metrics.dueBalance <= 0) {
        const activeProms = feePromises.filter(
          (p) =>
            (p.status === 'Pending' || p.status === 'Overdue') &&
            String(p.studentId || '').trim().toLowerCase() === sId
        );
        activeProms.forEach((pr) => {
          updateFeePromiseStatusOnServer(pr.id, 'Fulfilled', 'फीस पूर्ण जमा होने पर स्वतः पूर्ण')
            .then((res) => {
              if (Array.isArray(res?.promises)) setFeePromises(res.promises);
            })
            .catch(() => {});
        });
      }
    } else if (sId && newRec.Balance_Amount !== null && newRec.Balance_Amount !== undefined) {
      setFeeBalances((prev) => ({
        ...prev,
        [sId]: newRec.Balance_Amount as number,
      }));
    }

    // Save to localStorage
    try {
      const existing = localStorage.getItem('evs_custom_fee_records');
      const list: FeeCollectionRecord[] = existing ? JSON.parse(existing) : [];
      list.unshift(newRec);
      localStorage.setItem('evs_custom_fee_records', JSON.stringify(list));
    } catch (e) {
      console.warn('Could not cache custom fee record:', e);
    }

    setFeeNotificationSuccess(
      `रसीद संख्या #${newRec.Receipt_Number} छात्र (${newRec.Student_ID}) के लिए ₹${newRec.Amount_Paid} सफलतापूर्वक दर्ज कर ली गई है!`
    );
    setTimeout(() => setFeeNotificationSuccess(null), 5000);

    // Send to Google Apps Script Web App API
    try {
      fetch(getEffectiveApiUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'addFee',
          receipt_no: newRec.Receipt_Number,
          student_id: newRec.Student_ID,
          date: newRec.Date,
          fee_type: newRec.Fee_Type,
          month: newRec.Month,
          total_amount: newRec.Total_Amount,
          discount_amount: (newRec as any).Discount_Amount || 0,
          net_payable: (newRec as any).Net_Payable !== undefined ? (newRec as any).Net_Payable : newRec.Total_Amount,
          amount_paid: newRec.Amount_Paid,
          balance_amount: newRec.Balance_Amount,
          payment_mode: newRec.Payment_Mode,
          received_by: newRec.Received_By || managerUser?.Name || teacherUser?.Name || 'School Manager',
          allocations_summary: (newRec as any).Allocations_Summary || '',
          notes: (newRec as any).Notes || '',
        }),
      }).catch((e) => console.warn('Background fee upload note:', e));
    } catch {}

    // Broadcast real-time update to all tabs and devices
    realtimeSync.broadcastUpdate('fee', 'addFee', newRec);

    // Send WhatsApp receipt if requested
    if (sendWhatsApp) {
      const st = students.find((s) => String(s.Student_ID || '').toLowerCase() === sId);
      const parentPhone = st ? String(st.Parent_Mobile || '').replace(/\D/g, '') : '';
      const discText = (newRec as any).Discount_Amount > 0
        ? `\n💵 *Standard Fee:* ₹${newRec.Total_Amount}\n🎁 *Concession / Discount:* -₹${(newRec as any).Discount_Amount}\n📌 *Net Payable:* ₹${(newRec as any).Net_Payable}`
        : `\n💵 *Total Fee:* ₹${newRec.Total_Amount}`;
      const allocText = (newRec as any).Allocations_Summary
        ? `\n📋 *Allocations:* ${(newRec as any).Allocations_Summary}`
        : '';

      const text =
        `*${schoolCfg.schoolName} — Official Fee Receipt*\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `*Assalamualaikum, Respected Parent,*\n\n` +
        `Thank you for your school fee payment. Receipt details are below:\n\n` +
        `🧾 *Receipt No:* ${newRec.Receipt_Number}\n` +
        `📅 *Date:* ${newRec.Date}\n` +
        `👤 *Student:* *${st?.Student_Name || newRec.Student_ID}* (ID: ${newRec.Student_ID})\n` +
        `🏷️ *Fee Type:* ${newRec.Fee_Type} (${newRec.Month})` +
        `${discText}\n` +
        `✅ *Amount Paid:* *₹${newRec.Amount_Paid}*\n` +
        `⚠️ *Balance Due:* *₹${newRec.Balance_Amount}*` +
        `${allocText}\n` +
        `💳 *Payment Mode:* ${newRec.Payment_Mode}\n` +
        `✍️ *Received By:* ${newRec.Received_By || managerUser?.Name || teacherUser?.Name || 'School Office'}\n\n` +
        `_(शुल्क भुगतान के लिए धन्यवाद। कृपया यह रसीद भविष्य के संदर्भ हेतु सुरक्षित रखें।)_\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `_Warm Regards,_\n` +
        `*Accounts Department — ${schoolCfg.schoolDisplayName}*`;

      const cleanPhone = parentPhone.length === 10 ? `91${parentPhone}` : parentPhone;
      const url = cleanPhone
        ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`
        : `https://wa.me/?text=${encodeURIComponent(text)}`;
      window.open(url, '_blank');
    }
  };

  // Edit Fee Record Handler (Manager/Admin Only — Server-Verified + Audit-Logged)
  const handleEditFee = async (updatedRec: FeeCollectionRecord, originalReceiptNo: string) => {
    const beforeRec = feeRecordsRef.current.find(
      (r) => r.Receipt_Number && r.Receipt_Number.toLowerCase() === originalReceiptNo.toLowerCase()
    );
    const sId = (updatedRec.Student_ID || '').toLowerCase();
    const targetStudent = students.find((s) => (s.Student_ID || '').toLowerCase() === sId);

    const editPayload = {
      action: 'editFee',
      original_receipt_no: originalReceiptNo,
      receipt_no: updatedRec.Receipt_Number,
      student_id: updatedRec.Student_ID,
      student_name: targetStudent?.Student_Name || updatedRec.Student_ID,
      date: updatedRec.Date,
      fee_type: updatedRec.Fee_Type,
      month: updatedRec.Month,
      total_amount: updatedRec.Total_Amount,
      amount_before: beforeRec ? Number(beforeRec.Amount_Paid || 0) : undefined,
      amount_paid: updatedRec.Amount_Paid,
      balance_amount: updatedRec.Balance_Amount,
      payment_mode: updatedRec.Payment_Mode,
      received_by: updatedRec.Received_By || managerUser?.Name || 'School Manager',
      before_summary: beforeRec
        ? `₹${Number(beforeRec.Amount_Paid || 0)} (${beforeRec.Fee_Type || ''} • ${beforeRec.Month || ''})`
        : '',
      after_summary: `₹${Number(updatedRec.Amount_Paid || 0)} (${updatedRec.Fee_Type || ''} • ${updatedRec.Month || ''})`,
    };

    try {
      const proxyRes = await fetch('/api/forward-apps-script', {
        method: 'POST',
        headers: getStaffAuthHeaders(true),
        body: JSON.stringify(editPayload),
      });
      if (proxyRes.status === 403) {
        const errJson = await proxyRes.json().catch(() => null);
        throw new Error(errJson?.error || 'केवल अधिकृत Manager/Admin ही फीस रसीद संपादित कर सकते हैं।');
      }
      if (!proxyRes.ok) {
        fetch(getEffectiveApiUrl(), {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(editPayload),
        }).catch((e) => console.warn('Background fee edit note:', e));
      }
    } catch (proxyErr: any) {
      if (String(proxyErr?.message || '').includes('Manager/Admin')) {
        throw proxyErr;
      }
      fetch(getEffectiveApiUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(editPayload),
      }).catch((e) => console.warn('Background fee edit note:', e));
    }

    const updatedRecords = feeRecordsRef.current.map((r) =>
      (r.Receipt_Number && r.Receipt_Number.toLowerCase() === originalReceiptNo.toLowerCase())
        ? updatedRec
        : r
    );
    feeRecordsRef.current = updatedRecords;
    setFeeRecords(updatedRecords);

    // Sync student balance
    if (targetStudent) {
      const metrics = computeStudentFeeMetrics(targetStudent, updatedRecords);
      setFeeBalances((prev) => ({
        ...prev,
        [sId]: metrics.dueBalance,
      }));
    }

    // Save to localStorage
    try {
      const existing = localStorage.getItem('evs_custom_fee_records');
      let list: FeeCollectionRecord[] = existing ? JSON.parse(existing) : [];
      let found = false;
      list = list.map((r) => {
        if (r.Receipt_Number && r.Receipt_Number.toLowerCase() === originalReceiptNo.toLowerCase()) {
          found = true;
          return updatedRec;
        }
        return r;
      });
      if (!found) {
        list.unshift(updatedRec);
      }
      localStorage.setItem('evs_custom_fee_records', JSON.stringify(list));
      saveToPhoneMemory(CACHE_KEY_FEES_RECORDS, updatedRecords);
    } catch (e) {
      console.warn('Could not update custom fee cache:', e);
    }

    setFeeNotificationSuccess(`रसीद #${updatedRec.Receipt_Number} सफलतापूर्वक संशोधित (Updated) कर दी गई!`);
    setTimeout(() => setFeeNotificationSuccess(null), 4000);

    // Broadcast real-time update to all tabs and devices
    realtimeSync.broadcastUpdate('fee', 'editFee', updatedRec);
  };

  // Delete Fee Record Handler (Manager/Admin Only — Audit-Logged)
  const handleDeleteFee = async (receiptNo: string, studentId: string) => {
    const cleanTargetReceipt = String(receiptNo || '').replace(/^#/, '').trim().toLowerCase();
    const targetRec = feeRecordsRef.current.find(
      (r) => String(r.Receipt_Number || '').replace(/^#/, '').trim().toLowerCase() === cleanTargetReceipt
    );
    const sId = (studentId || '').toLowerCase();
    const targetStudent = students.find((s) => (s.Student_ID || '').toLowerCase() === sId);

    const deletePayload = {
      action: 'deleteFee',
      receipt_no: receiptNo,
      student_id: studentId,
      student_name: targetStudent?.Student_Name || studentId,
      amount_before: targetRec ? Number(targetRec.Amount_Paid || 0) : undefined,
      before_summary: targetRec
        ? `Paid ₹${Number(targetRec.Amount_Paid || 0)} (${targetRec.Payment_Mode || 'Cash'})`
        : '',
      received_by: managerUser?.Name || 'Manager',
    };

    try {
      const proxyRes = await fetch('/api/forward-apps-script', {
        method: 'POST',
        headers: getStaffAuthHeaders(true),
        body: JSON.stringify(deletePayload),
      });
      if (proxyRes.status === 403) {
        const errJson = await proxyRes.json().catch(() => null);
        setSyncToastMessage(errJson?.error || 'केवल अधिकृत Manager/Admin ही रसीद हटा सकते हैं।');
        setTimeout(() => setSyncToastMessage(null), 4000);
        return false;
      }
      if (!proxyRes.ok) {
        fetch(getEffectiveApiUrl(), {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(deletePayload),
        }).catch((e) => console.warn('Background fee delete note:', e));
      }
    } catch {
      fetch(getEffectiveApiUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(deletePayload),
      }).catch((e) => console.warn('Background fee delete note:', e));
    }

    const updatedRecords = feeRecordsRef.current.filter((r) => {
      const rNo = String(r.Receipt_Number || '').replace(/^#/, '').trim().toLowerCase();
      if (cleanTargetReceipt && rNo === cleanTargetReceipt) {
        return false; // Exclude matched receipt
      }
      return true;
    });
    feeRecordsRef.current = updatedRecords;
    setFeeRecords(updatedRecords);

    // Sync student balance
    if (targetStudent) {
      const metrics = computeStudentFeeMetrics(targetStudent, updatedRecords);
      setFeeBalances((prev) => ({
        ...prev,
        [sId]: metrics.dueBalance,
      }));
    }

    // Save to evs_deleted_receipts persistent cache so it never reappears on fetch
    try {
      const stored = JSON.parse(localStorage.getItem('evs_deleted_receipts') || '[]') as string[];
      if (cleanTargetReceipt && !stored.includes(cleanTargetReceipt)) {
        stored.push(cleanTargetReceipt);
        localStorage.setItem('evs_deleted_receipts', JSON.stringify(stored));
      }
    } catch (e) {
      console.warn('Could not update evs_deleted_receipts:', e);
    }

    // Save to localStorage caches
    try {
      const existing = localStorage.getItem('evs_custom_fee_records');
      if (existing) {
        const list: FeeCollectionRecord[] = JSON.parse(existing);
        const filtered = list.filter((r) => {
          const rNo = String(r.Receipt_Number || '').replace(/^#/, '').trim().toLowerCase();
          return !(cleanTargetReceipt && rNo === cleanTargetReceipt);
        });
        localStorage.setItem('evs_custom_fee_records', JSON.stringify(filtered));
      }
      saveToPhoneMemory(CACHE_KEY_FEES_RECORDS, updatedRecords);
    } catch (e) {
      console.warn('Could not update cache after deleting fee:', e);
    }

    // Broadcast real-time update to all tabs and devices
    realtimeSync.broadcastUpdate('fee', 'deleteFee', { receiptNo, studentId });

    setFeeNotificationSuccess(`रसीद #${receiptNo} सफलतापूर्वक हटा दी गई!`);
    setTimeout(() => setFeeNotificationSuccess(null), 4000);

    try {
      fetch('/api/deleted-receipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receipt_no: receiptNo }),
      }).catch(() => null);
    } catch {}
    return true;
  };

  // Admin-Only Safe Receipt Reversal Handler (Audit-Logged, Reconciled without Double-Counting)
  const handleReverseFeeReceipt = async (fee: FeeCollectionRecord, reason: string): Promise<boolean> => {
    const receiptNo = String(fee.Receipt_Number || '').trim();
    const sId = String(fee.Student_ID || '').trim();
    if (!receiptNo) return false;
    const matchedStudent = students.find(
      (s) => String(s.Student_ID || '').trim().toLowerCase() === sId.toLowerCase()
    );
    const revRes = await reverseFeeReceiptOnServer({
      receiptNumber: receiptNo,
      studentId: sId,
      studentName: matchedStudent?.Student_Name || sId,
      amountBefore: Number(fee.Amount_Paid) || 0,
      paymentMode: fee.Payment_Mode || 'Cash',
      reason,
      reversedBy: managerUser?.Name || 'Manager',
    });
    if (!revRes.ok) {
      setSyncToastMessage(revRes.error || 'रसीद रिवर्स करने की अनुमति केवल Admin/Manager को है।');
      setTimeout(() => setSyncToastMessage(null), 4000);
      return false;
    }

    const nowTs = getLocalTimestamp();
    const cleanTarget = receiptNo.replace(/^#/, '').trim().toLowerCase();
    const updatedRecords = feeRecordsRef.current.map((r) => {
      const rNo = String(r.Receipt_Number || '').replace(/^#/, '').trim().toLowerCase();
      if (cleanTarget && rNo === cleanTarget) {
        return {
          ...r,
          Status: 'Reversed',
          Reversal_Reason: reason,
          Reversed_By: managerUser?.Name || 'Manager',
          Reversed_At: nowTs,
        };
      }
      return r;
    });
    feeRecordsRef.current = updatedRecords;
    setFeeRecords(updatedRecords);
    saveToPhoneMemory(CACHE_KEY_FEES_RECORDS, updatedRecords);

    if (matchedStudent) {
      const metrics = computeStudentFeeMetrics(matchedStudent, updatedRecords);
      setFeeBalances((prev) => ({
        ...prev,
        [normalizeStudentId(matchedStudent.Student_ID)]: metrics.dueBalance,
      }));
    }

    setFeeRecoverySnapshot(loadLocalFeeRecoverySnapshot());
    setFeeNotificationSuccess(`रसीद #${receiptNo} सुरक्षित रिवर्स कर दी गई व ऑडिट लॉग दर्ज हो गया!`);
    setTimeout(() => setFeeNotificationSuccess(null), 4500);
    realtimeSync.broadcastUpdate('fee', 'reverseFeeReceipt', { receiptNo, studentId: sId });
    return true;
  };

  // Delete Homework Handler (Teacher & Manager)
  const handleDeleteHomework = async (hw: Homework) => {
    if (!hw) return;
    setIsDeletingHomework(true);

    const hwId = String(hw.Homework_ID || '').trim();
    const cleanId = hwId.toLowerCase();
    const cleanSubject = String(hw.Subject || '').trim();
    const cleanDetail = String(hw.Homework_Detail || '').trim();
    const compositeKey = `${hw.Date}_${hw.Class}_${cleanSubject}_${cleanDetail}`.toLowerCase();

    // 1. Immediately remove from current React state
    setHomeworkList((prev) =>
      prev.filter((item) => {
        const itemId = String(item.Homework_ID || '').trim().toLowerCase();
        const itemComposite = `${item.Date}_${item.Class}_${String(item.Subject || '').trim()}_${String(item.Homework_Detail || '').trim()}`.toLowerCase();
        if (cleanId && itemId === cleanId) return false;
        if (itemComposite === compositeKey) return false;
        return true;
      })
    );

    // 2. Add to localStorage deleted homework cache
    try {
      const stored = JSON.parse(localStorage.getItem('evs_deleted_homework') || '[]') as string[];
      if (cleanId && !stored.includes(cleanId)) stored.push(cleanId);
      if (compositeKey && !stored.includes(compositeKey)) stored.push(compositeKey);
      localStorage.setItem('evs_deleted_homework', JSON.stringify(stored));
    } catch (e) {
      console.warn('Could not update evs_deleted_homework:', e);
    }

    // 3. Update localStorage custom homework
    try {
      const existing = localStorage.getItem('evs_custom_homework');
      if (existing) {
        const list: Homework[] = JSON.parse(existing);
        const filtered = list.filter((item) => {
          const itemId = String(item.Homework_ID || '').trim().toLowerCase();
          const itemComposite = `${item.Date}_${item.Class}_${String(item.Subject || '').trim()}_${String(item.Homework_Detail || '').trim()}`.toLowerCase();
          if (cleanId && itemId === cleanId) return false;
          if (itemComposite === compositeKey) return false;
          return true;
        });
        localStorage.setItem('evs_custom_homework', JSON.stringify(filtered));
      }
    } catch {}

    // 4. Update CACHE_KEY_HOMEWORK
    try {
      const cached = localStorage.getItem(CACHE_KEY_HOMEWORK);
      if (cached) {
        const list: Homework[] = JSON.parse(cached);
        const filtered = list.filter((item) => {
          const itemId = String(item.Homework_ID || '').trim().toLowerCase();
          const itemComposite = `${item.Date}_${item.Class}_${String(item.Subject || '').trim()}_${String(item.Homework_Detail || '').trim()}`.toLowerCase();
          if (cleanId && itemId === cleanId) return false;
          if (itemComposite === compositeKey) return false;
          return true;
        });
        saveToPhoneMemory(CACHE_KEY_HOMEWORK, filtered);
      }
    } catch {}

    // 5. Broadcast real-time update to all tabs and devices
    realtimeSync.broadcastUpdate('homework', 'deleteHomework', {
      homeworkId: hwId,
      compositeKey,
      class: hw.Class,
      date: hw.Date,
    });

    // 6. Notify backend server and Google Apps Script
    const payload = {
      action: 'deleteHomework',
      homework_id: hwId,
      composite_key: compositeKey,
      class_name: hw.Class,
      subject: hw.Subject,
      date: hw.Date,
      detail: hw.Homework_Detail,
    };

    try {
      fetch('/api/deleted-homework', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: hwId, composite_key: compositeKey }),
      }).catch(() => null);

      if (hwId) {
        fetch(`/api/homework/${encodeURIComponent(hwId)}`, {
          method: 'DELETE',
        }).catch(() => null);
      }

      fetch('/api/forward-apps-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => null);

      fetch(getEffectiveApiUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      }).catch(() => null);
    } catch {}

    setIsDeletingHomework(false);
    setHomeworkToDelete(null);
    if (selectedHomeworkDetail) {
      setSelectedHomeworkDetail(null);
    }

    setSyncToastMessage(`🗑️ Class ${getClassName(hw.Class)} का ${hw.Subject || 'गृहकार्य'} सफलतापूर्वक हटा दिया गया!`);
    setTimeout(() => setSyncToastMessage(null), 3500);
  };

  // Filtered Homework Tracker records for Teacher Dashboard (Strictly Deduplicated)
  const teacherFilteredTracker = useMemo(() => {
    const seenStudentDateKeys = new Set<string>();

    return hwTrackerList.filter((rec) => {
      // Join student name
      const matchedStudent = students.find(
        (s) =>
          String(s.Student_ID || '').toLowerCase() === String(rec.Student_ID || '').toLowerCase() ||
          String(s.Student_ID || '').toLowerCase() === String(rec.ID || '').toLowerCase()
      );
      const studentName = matchedStudent?.Student_Name || '';

      const sId = String(rec.Student_ID || rec.ID || '').toLowerCase().trim();
      const dt = normalizeDateISO(rec.Date) || 'today';
      const studentDateKey = `${sId}_${dt}`;

      // Deduplicate so a student is never listed twice in the tracker
      if (seenStudentDateKeys.has(studentDateKey)) {
        return false;
      }

      const matchClass =
        teacherTrackerClassFilter === 'all' ||
        String(rec.Class || '').toLowerCase() === teacherTrackerClassFilter.toLowerCase() ||
        getClassName(rec.Class).toLowerCase() === teacherTrackerClassFilter.toLowerCase() ||
        getClassName(rec.Class).toLowerCase() === getClassName(teacherTrackerClassFilter).toLowerCase() ||
        (Boolean(matchedStudent?.Class) && (
          String(matchedStudent?.Class).toLowerCase() === teacherTrackerClassFilter.toLowerCase() ||
          getClassName(matchedStudent?.Class).toLowerCase() === teacherTrackerClassFilter.toLowerCase() ||
          getClassName(matchedStudent?.Class).toLowerCase() === getClassName(teacherTrackerClassFilter).toLowerCase()
        ));

      const matchStatus =
        teacherTrackerStatusFilter === 'all' ||
        (teacherTrackerStatusFilter === 'Completed' &&
          (rec.Last_homework_Status || '').toLowerCase().includes('complete') &&
          !(rec.Last_homework_Status || '').toLowerCase().includes('incom')) ||
        (teacherTrackerStatusFilter === 'Incompleted' &&
          ((rec.Last_homework_Status || '').toLowerCase().includes('incom') ||
            (rec.Last_homework_Status || '').toLowerCase().includes('pend')));

      const matchSearch =
        teacherTrackerSearch === '' ||
        String(rec.Student_ID || '').toLowerCase().includes(teacherTrackerSearch.toLowerCase()) ||
        String(rec.ID || '').toLowerCase() === teacherTrackerSearch.toLowerCase() ||
        String(rec.Subject || '').toLowerCase().includes(teacherTrackerSearch.toLowerCase()) ||
        studentName.toLowerCase().includes(teacherTrackerSearch.toLowerCase());

      const passes = matchClass && matchStatus && matchSearch;
      if (passes) {
        seenStudentDateKeys.add(studentDateKey);
      }
      return passes;
    });
  }, [hwTrackerList, teacherTrackerClassFilter, teacherTrackerStatusFilter, teacherTrackerSearch, students, classMap, teacherUser]);

  // Filtered Users from Users Sheet (for Manager Users Tab)
  const filteredUsers = useMemo(() => {
    return usersList.filter((u) => {
      const matchesSearch =
        staffSearchTerm === '' ||
        String(u.Name || '').toLowerCase().includes(staffSearchTerm.toLowerCase()) ||
        String(u.Username || '').toLowerCase().includes(staffSearchTerm.toLowerCase()) ||
        String(u.Mobile_number || '').includes(staffSearchTerm) ||
        String(u.User_ID || '').toLowerCase().includes(staffSearchTerm.toLowerCase());

      const matchesRole =
        staffRoleFilter === 'all' ||
        String(u.Designation || '').toLowerCase() === staffRoleFilter.toLowerCase();

      return matchesSearch && matchesRole;
    });
  }, [usersList, staffSearchTerm, staffRoleFilter]);

  // Filtered Fees Records (for Manager Fees Tab)
  const filteredManagerFees = useMemo(() => {
    return feeRecords.filter((f) => {
      if (!managerFeeSearchTerm) return true;
      const term = managerFeeSearchTerm.toLowerCase();
      const matchedStudent = students.find(
        (s) => String(s.Student_ID || '').toLowerCase() === String(f.Student_ID || '').toLowerCase()
      );
      const studentName = matchedStudent?.Student_Name || '';
      return (
        String(f.Student_ID || '').toLowerCase().includes(term) ||
        String(f.Receipt_Number || '').toLowerCase().includes(term) ||
        String(f.Fee_Type || '').toLowerCase().includes(term) ||
        studentName.toLowerCase().includes(term)
      );
    });
  }, [feeRecords, managerFeeSearchTerm, students]);

  // Unique staff designations from usersList
  const staffRoleOptions = useMemo(() => {
    const roles = new Set<string>();
    usersList.forEach((u) => {
      if (u.Designation) roles.add(String(u.Designation).trim());
    });
    return Array.from(roles).filter(Boolean).sort();
  }, [usersList]);

  // Fee totals for Manager (Overall School Summary Total based on individual student totals)
  const managerFeeTotals = useMemo(() => {
    const totals = computeSchoolFeeTotals(
      students,
      filteredManagerFees.length === feeRecords.length ? feeRecords : filteredManagerFees
    );
    return {
      collected: totals.totalCollected,
      balance: totals.totalPendingDues,
      totalAdvance: totals.totalAdvance,
      totalBilled: totals.totalBilled,
    };
  }, [students, filteredManagerFees, feeRecords, waiverVersion]);

  // Unique classes from students and homework + standard classes
  const classOptions = useMemo(() => {
    const set = new Set<string>();
    Object.keys(classMap).forEach((c) => set.add(c));
    students.forEach((s) => s.Class && set.add(String(s.Class).trim()));
    homeworkList.forEach((h) => h.Class && set.add(String(h.Class).trim()));
    return Array.from(set).filter(Boolean).sort((a, b) => {
      const numA = parseInt(String(a).replace(/\D/g, ''), 10);
      const numB = parseInt(String(b).replace(/\D/g, ''), 10);
      if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
      return String(a).localeCompare(String(b), undefined, { numeric: true });
    });
  }, [students, homeworkList, classMap]);

  const classStudentCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    classOptions.forEach((c) => {
      const target = String(c).toLowerCase();
      counts[c] = students.filter(
        (s) =>
          String(s.Class || '').toLowerCase() === target ||
          getClassName(s.Class).toLowerCase() === target
      ).length;
    });
    return counts;
  }, [students, classOptions, classMap]);

  const selectedClassStudentCount = useMemo(() => {
    if (studentClassFilter === 'all') return students.length;
    if (classStudentCounts[studentClassFilter] !== undefined) {
      return classStudentCounts[studentClassFilter];
    }
    const target = studentClassFilter.toLowerCase();
    return students.filter(
      (s) =>
        String(s.Class || '').toLowerCase() === target ||
        getClassName(s.Class).toLowerCase() === target
    ).length;
  }, [students, studentClassFilter, classStudentCounts, classMap]);

  // Format Date cleanly
  const formatDate = (dateStr: string) => {
    if (!dateStr) return 'N/A';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return dateStr;
    }
  };

  // Helper color badges for subjects
  const getSubjectColor = (subject: string) => {
    const sub = (subject || '').toLowerCase();
    if (sub.includes('math')) return 'bg-blue-100 text-blue-800 border-blue-200';
    if (sub.includes('sci')) return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    if (sub.includes('eng')) return 'bg-purple-100 text-purple-800 border-purple-200';
    if (sub.includes('hin')) return 'bg-orange-100 text-orange-800 border-orange-200';
    if (sub.includes('comp')) return 'bg-indigo-100 text-indigo-800 border-indigo-200';
    if (sub.includes('evs')) return 'bg-teal-100 text-teal-800 border-teal-200';
    if (sub.includes('art')) return 'bg-rose-100 text-rose-800 border-rose-200';
    return 'bg-amber-100 text-amber-800 border-amber-200';
  };

  if (!loadingLicense && license.isLocked) {
    return (
      <LicenseLockScreen
        license={license}
        schoolConfig={schoolCfg}
        onRefresh={refreshLicense}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-b from-[#eef2ff] via-[#f0f9ff] to-[#f8fafc] text-slate-800 font-sans">
      {/* Main Header — Solid Royal Navy-Indigo with Golden Accent & Full Browser Compatibility */}
      <header className="bg-[#0c2340] bg-[linear-gradient(90deg,#0c2340_0%,#1e3a8a_55%,#312e81_100%)] text-[#ffffff] shadow-lg border-b-4 border-[#fbbf24] sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            {/* Logo, School Title & 1-Click Language Switcher */}
            <div className="flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
              <div
                className="flex items-center gap-3 cursor-pointer select-none"
                onClick={() => setActiveTab('home')}
              >
                {/* Crest Badge */}
                <div className="w-11 h-11 rounded-2xl bg-[#f59e0b] bg-[linear-gradient(135deg,#fbbf24_0%,#f97316_100%)] flex items-center justify-center shadow-md text-[#0f172a] border-2 border-[#fde68a] shrink-0">
                  <i className="fa-solid fa-shield-halved text-xl"></i>
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="text-base sm:text-xl font-extrabold tracking-tight text-[#ffffff] flex items-center gap-1.5">
                      {schoolCfg.schoolDisplayName}
                    </h1>
                    <span className="text-[11px] font-bold text-[#0f172a] bg-[#fde047] px-2 py-0.5 rounded-full shadow-xs">
                      {t.englishMediumBadge}
                    </span>
                  </div>
                  <p className="text-xs text-[#e0e7ff] font-medium mt-0.5">
                    {t.schoolTagline}
                  </p>
                </div>
              </div>

              {/* Top-Bar App Update Button + 1-Click Full App Reload + Language Switcher */}
              <div className="flex items-center gap-1.5 sm:gap-2 ml-auto sm:ml-4 shrink-0 flex-wrap justify-end">
                <button
                  type="button"
                  onClick={() => {
                    if (isFullAppReloading) return;
                    setIsFullAppReloading(true);
                    reloadFullAppWithFreshSync();
                  }}
                  disabled={isFullAppReloading}
                  className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-[#ffffff] border border-[#38bdf8] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs active:scale-95 shrink-0 disabled:opacity-60"
                  title={
                    currentLang === 'en'
                      ? 'Reload Full App & Fetch Fresh School Data'
                      : 'पूरी ऐप व ताज़ा डेटा को एक क्लिक में रीलोड करें (Full App Reload)'
                  }
                >
                  <i className={`fa-solid fa-arrows-rotate text-xs text-[#fde047] ${isFullAppReloading ? 'fa-spin' : ''}`} />
                  <span className="hidden sm:inline">
                    {isFullAppReloading
                      ? currentLang === 'en'
                        ? 'Reloading...'
                        : 'रीलोड हो रहा...'
                      : currentLang === 'en'
                      ? 'Reload App'
                      : 'पूरी ऐप रीलोड'}
                  </span>
                  <span className="sm:hidden">
                    {isFullAppReloading ? '...' : currentLang === 'en' ? 'Reload' : 'रीलोड'}
                  </span>
                </button>
                <PWAHeaderUpdateButton lang={currentLang} />

                {/* 1-Click Language Switcher */}
                <div className="flex items-center gap-1 bg-[#1e1b4b] p-1 rounded-xl border border-[#6366f1] shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleLanguage('en')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                      currentLang === 'en'
                        ? 'bg-[#fbbf24] text-[#0f172a] shadow-xs'
                        : 'text-[#e0e7ff] hover:text-[#ffffff] hover:bg-[#312e81]'
                    }`}
                    title="English Medium Mode (Default)"
                  >
                    <span className="text-sm">🇬🇧</span>
                    <span>English</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleLanguage('hi')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                      currentLang === 'hi'
                        ? 'bg-[#fbbf24] text-[#0f172a] shadow-xs'
                        : 'text-[#e0e7ff] hover:text-[#ffffff] hover:bg-[#312e81]'
                    }`}
                    title="हिन्दी मोड"
                  >
                    <span className="text-sm">🇮🇳</span>
                    <span>हिन्दी</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Navigation Bar: Only authenticated users see their specific portal header */}
            <nav className="flex items-center gap-2 overflow-x-auto pb-1 md:pb-0 scrollbar-none">
              {/* CASE 1: PARENT LOGGED IN */}
              {parentLoggedIn && selectedStudent && (
                <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                  {/* Child's Name Badge */}
                  <div className="flex items-center gap-2 bg-[#312e81] px-3 py-1.5 rounded-xl border border-[#818cf8] text-xs shrink-0">
                    <span className="w-2 h-2 rounded-full bg-[#34d399] animate-pulse"></span>
                    <span className="font-extrabold text-[#ffffff]">{selectedStudent.Student_Name}</span>
                  </div>

                  {/* Baki Fees (Remaining / Due Fees) */}
                  <button
                    type="button"
                    onClick={() => handleSelectParentSection('fees')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all duration-500 cursor-pointer shadow-xs active:scale-95 shrink-0 ${
                      studentFeeSummary.hasDues
                        ? 'bg-[#be123c] hover:bg-[#9f1239] text-[#ffffff] border-[#fda4af]'
                        : studentFeeSummary.isAdvance
                        ? 'bg-[#6d28d9] hover:bg-[#5b21b6] text-[#ffffff] border-[#c4b5fd]'
                        : 'bg-[#059669] hover:bg-[#047857] text-[#ffffff] border-[#6ee7b7]'
                    } ${studentFeeSettlement.justSettled ? 'animate-fee-card-settle ring-2 ring-emerald-300' : ''}`}
                    title={currentLang === 'en' ? 'Click to view fee details' : 'फ़ीस विवरण देखने हेतु क्लिक करें'}
                  >
                    <i
                      className={`fa-solid text-[11px] ${
                        studentFeeSummary.hasDues
                          ? 'fa-triangle-exclamation text-[#fde047]'
                          : studentFeeSummary.isAdvance
                          ? 'fa-hand-holding-dollar text-[#fde047]'
                          : 'fa-circle-check text-[#fde047]'
                      }`}
                    ></i>
                    <span className="text-[11px] font-medium text-[#ffffff]">
                      {studentFeeSummary.isAdvance
                        ? currentLang === 'en'
                          ? 'Advance Fee:'
                          : 'अग्रिम फ़ीस:'
                        : currentLang === 'en'
                        ? 'Due Fee:'
                        : 'बाकी फ़ीस:'}
                    </span>
                    <span
                      className={`font-black text-xs tabular-nums text-[#fde047] ${studentFeeSettlement.justSettled ? 'animate-fee-text-settle' : ''}`}
                    >
                      {studentFeeSettlement.justSettled && studentFeeSettlement.isCountingDown
                        ? `₹${studentFeeSettlement.displayAmount.toLocaleString('en-IN')}`
                        : studentFeeSummary.isAdvance
                        ? `-₹${studentFeeSummary.advanceAmount.toLocaleString('en-IN')}`
                        : `₹${studentFeeSummary.balance.toLocaleString('en-IN')}`}
                    </span>
                    {studentFeeSummary.hasDues ? (
                      <span className="text-[9px] uppercase tracking-wider font-extrabold px-1.5 py-0.5 rounded bg-[#fbbf24] text-[#0f172a] ml-0.5">
                        {currentLang === 'en' ? 'Due' : 'बाकी'}
                      </span>
                    ) : studentFeeSummary.isAdvance ? (
                      <span
                        className={`text-[9px] uppercase tracking-wider font-extrabold px-1.5 py-0.5 rounded bg-[#fbbf24] text-[#0f172a] ml-0.5 ${
                          studentFeeSettlement.justSettled ? 'animate-fee-badge-pop' : ''
                        }`}
                      >
                        {currentLang === 'en' ? 'Advance' : 'अग्रिम'}
                      </span>
                    ) : (
                      <span
                        className={`text-[9px] uppercase tracking-wider font-extrabold px-1.5 py-0.5 rounded bg-[#ffffff] text-[#047857] ml-0.5 ${
                          studentFeeSettlement.justSettled ? 'animate-fee-badge-pop' : ''
                        }`}
                      >
                        {currentLang === 'en' ? 'Paid ✓' : 'जमा ✓'}
                      </span>
                    )}
                  </button>

                  {/* Combined Family Due Badge in Header when 2+ children are linked */}
                  {parentFamilyFeeSummary && parentFamilyFeeSummary.members.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleSelectParentSection('fees')}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all duration-300 cursor-pointer shadow-xs active:scale-95 shrink-0 ${
                        parentFamilyFeeSummary.totalDue > 0
                          ? 'bg-[#d97706] hover:bg-[#b45309] text-[#ffffff] border-[#fde68a]'
                          : 'bg-[#059669] hover:bg-[#047857] text-[#ffffff] border-[#6ee7b7]'
                      } ${familyFeeSettlement.justSettled ? 'animate-fee-card-settle ring-2 ring-emerald-300' : ''}`}
                      title={
                        currentLang === 'en'
                          ? `View combined fee summary for all ${parentFamilyFeeSummary.members.length} children`
                          : `सभी ${parentFamilyFeeSummary.members.length} बच्चों की कुल संयुक्त फ़ीस देखें`
                      }
                    >
                      <i className="fa-solid fa-users text-[11px] text-[#fde047]"></i>
                      <span className="text-[11px] font-semibold">
                        {currentLang === 'en'
                          ? `Total (${parentFamilyFeeSummary.members.length} Kids):`
                          : `कुल (${parentFamilyFeeSummary.members.length} बच्चे):`}
                      </span>
                      <span className="font-black text-xs tabular-nums">
                        {familyFeeSettlement.justSettled && familyFeeSettlement.isCountingDown
                          ? `₹${familyFeeSettlement.displayAmount.toLocaleString('en-IN')}`
                          : parentFamilyFeeSummary.totalDue > 0
                          ? `₹${parentFamilyFeeSummary.totalDue.toLocaleString('en-IN')}`
                          : '₹0 ✓'}
                      </span>
                    </button>
                  )}

                  {/* Install School App button for parents */}
                  {!isStandaloneApp && !isAppInstalled && (
                    <button
                      type="button"
                      onClick={handleInstallAppClick}
                      className="px-3 py-1.5 rounded-xl bg-[#fbbf24] bg-[linear-gradient(90deg,#fbbf24_0%,#f59e0b_100%)] hover:bg-[#f59e0b] text-[#0f172a] text-xs font-black transition-all shadow-xs flex items-center gap-1.5 cursor-pointer shrink-0 active:scale-95"
                      title={
                        currentLang === 'en'
                          ? `Install ${schoolCfg.schoolShortName} School App on your phone`
                          : 'अपने फ़ोन में स्कूल ऐप इंस्टॉल करें'
                      }
                    >
                      <i className="fa-solid fa-download text-xs"></i>
                      <span className="hidden sm:inline">
                        {currentLang === 'en' ? 'Install School App' : 'स्कूल ऐप इंस्टॉल'}
                      </span>
                      <span className="sm:hidden">{t.installApp}</span>
                    </button>
                  )}

                  {/* Logout Button */}
                  <button
                    onClick={handleParentLogout}
                    className="px-3.5 py-1.5 rounded-xl bg-[#e11d48] hover:bg-[#be123c] text-[#ffffff] text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                    title={t.logout}
                  >
                    <i className="fa-solid fa-right-from-bracket"></i>
                    <span>{t.logout}</span>
                  </button>
                </div>
              )}

              {/* CASE 2: MANAGER LOGGED IN */}
              {managerUser && (
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 bg-[#fbbf24] bg-[linear-gradient(90deg,#fbbf24_0%,#f59e0b_100%)] text-[#0f172a] px-3 py-1.5 rounded-xl font-black text-xs shadow-xs">
                    <i className="fa-solid fa-user-tie"></i>
                    <span>
                      {currentLang === 'en' ? `Admin: ${managerUser.Name}` : `प्रबंधक: ${managerUser.Name}`}
                    </span>
                  </div>

                  {/* Background Sync Indicator & Manual Sync Button */}
                  <div className="flex items-center gap-1.5">
                    {isBackgroundSyncing ? (
                      <div
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#0284c7] border border-[#38bdf8] text-[#ffffff] text-xs font-bold shrink-0"
                        title={t.syncing}
                      >
                        <i className="fa-solid fa-arrows-rotate fa-spin text-[10px] text-[#fde047]"></i>
                        <span className="hidden sm:inline text-xs">{t.syncing}</span>
                      </div>
                    ) : (
                      <button
                        id="manual-sync-btn"
                        onClick={() => syncAllData(true)}
                        disabled={isBackgroundSyncing}
                        className="px-2.5 py-1.5 rounded-xl bg-[#0d9488] hover:bg-[#0f766e] text-[#ffffff] border border-[#5eead4] transition-colors text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 shadow-xs"
                        title={`${t.lastSync}: ${getSyncTimeLabel()}`}
                      >
                        <i className="fa-solid fa-rotate text-xs text-[#fde047]"></i>
                        <span className="hidden md:inline">{t.dataSync}</span>
                      </button>
                    )}
                  </div>

                  {/* Quick button to view Parent Portal or return to Manager */}
                  {activeTab === 'parent' ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('manager')}
                      className="px-2.5 py-1.5 rounded-xl bg-[#fbbf24] hover:bg-[#f59e0b] text-[#0f172a] transition-colors text-xs font-black flex items-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
                      title={currentLang === 'en' ? 'Back to Manager Portal' : 'प्रबंधक पोर्टल पर वापस जाएं'}
                    >
                      <i className="fa-solid fa-user-tie text-xs"></i>
                      <span>{currentLang === 'en' ? 'Manager Portal' : 'प्रबंधक पोर्टल'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveTab('parent')}
                      className="px-2.5 py-1.5 rounded-xl bg-[#6366f1] hover:bg-[#4f46e5] text-[#ffffff] border border-[#a5b4fc] transition-colors text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
                      title={currentLang === 'en' ? 'View Parent Portal' : 'अभिभावक पोर्टल देखें'}
                    >
                      <i className="fa-solid fa-user-group text-xs text-[#fde047]"></i>
                      <span className="hidden md:inline">{currentLang === 'en' ? 'Parent Portal' : 'अभिभावक पोर्टल'}</span>
                    </button>
                  )}

                  <button
                    onClick={handleManagerLogout}
                    className="px-3 py-1.5 rounded-xl bg-[#e11d48] hover:bg-[#be123c] text-[#ffffff] text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                    title={t.logout}
                  >
                    <i className="fa-solid fa-right-from-bracket"></i>
                    <span>{t.logout}</span>
                  </button>
                </div>
              )}

              {/* CASE 3: TEACHER LOGGED IN (and not manager) */}
              {teacherUser && !managerUser && (
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-2 bg-[#0284c7] bg-[linear-gradient(90deg,#0284c7_0%,#0ea5e9_100%)] px-3 py-1.5 rounded-xl border border-[#bae6fd] text-xs shadow-xs">
                    <span className="font-extrabold text-[#ffffff]">👩‍🏫 {teacherUser.Name}</span>
                    <span className="text-[11px] text-[#fef08a] font-bold">
                      · {currentLang === 'en' ? 'Teacher' : 'अध्यापक'}
                    </span>
                  </div>

                  {/* Quick button to view Parent Portal or return to Teacher */}
                  {activeTab === 'parent' ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('teacher')}
                      className="px-2.5 py-1.5 rounded-xl bg-[#fbbf24] hover:bg-[#f59e0b] text-[#0f172a] transition-colors text-xs font-black flex items-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
                      title={currentLang === 'en' ? 'Back to Teacher Portal' : 'शिक्षक पोर्टल पर वापस जाएं'}
                    >
                      <i className="fa-solid fa-chalkboard-user text-xs"></i>
                      <span>{currentLang === 'en' ? 'Teacher Portal' : 'शिक्षक पोर्टल'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveTab('parent')}
                      className="px-2.5 py-1.5 rounded-xl bg-[#6366f1] hover:bg-[#4f46e5] text-[#ffffff] border border-[#a5b4fc] transition-colors text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
                      title={currentLang === 'en' ? 'View Parent Portal' : 'अभिभावक पोर्टल देखें (View Parent Portal)'}
                    >
                      <i className="fa-solid fa-user-group text-xs text-[#fde047]"></i>
                      <span className="hidden sm:inline">{currentLang === 'en' ? 'Parent Portal' : 'अभिभावक पोर्टल'}</span>
                    </button>
                  )}

                  <button
                    onClick={handleTeacherLogout}
                    className="px-3.5 py-1.5 rounded-xl bg-[#e11d48] hover:bg-[#be123c] text-[#ffffff] text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                    title={t.logout}
                  >
                    <i className="fa-solid fa-right-from-bracket"></i>
                    <span>{t.logout}</span>
                  </button>
                </div>
              )}

              {/* CASE 4: UN-AUTHENTICATED - ON LOGIN SCREEN */}
              {!parentLoggedIn && !managerUser && !teacherUser && activeTab !== 'home' && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setActiveTab('home')}
                    className="px-3.5 py-1.5 rounded-xl bg-[#fbbf24] hover:bg-[#f59e0b] text-[#0f172a] text-xs font-black transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                    title={currentLang === 'en' ? 'Back to Role Selection' : 'भूमिका चयन पर वापस जाएं'}
                  >
                    <i className="fa-solid fa-arrow-left"></i>
                    <span>{currentLang === 'en' ? 'Role Selection' : 'भूमिका चयन'}</span>
                  </button>
                  {!isStandaloneApp && !isAppInstalled && (
                    <button
                      type="button"
                      onClick={handleInstallAppClick}
                      className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-black flex items-center gap-1.5 shadow-xs cursor-pointer transition-all active:scale-95 shrink-0"
                      title={
                        currentLang === 'en'
                          ? `Install ${schoolCfg.schoolShortName} School App`
                          : `${schoolCfg.schoolShortName} स्कूल ऐप इंस्टॉल करें`
                      }
                    >
                      <i className="fa-solid fa-download text-xs"></i>
                      <span className="hidden sm:inline">
                        {currentLang === 'en' ? 'Install School App' : 'स्कूल ऐप इंस्टॉल'}
                      </span>
                      <span className="sm:hidden">{currentLang === 'en' ? 'Install App' : 'ऐप इंस्टॉल'}</span>
                    </button>
                  )}
                  <span className="text-xs text-[#fde047] font-bold hidden sm:inline-flex items-center gap-1.5">
                    <i className="fa-solid fa-lock text-[10px]"></i>
                    <span>
                      {activeTab === 'parent'
                        ? (currentLang === 'en' ? 'Parent Verification' : 'अभिभावक सत्यापन')
                        : activeTab === 'manager'
                        ? (currentLang === 'en' ? 'Manager / Principal Login' : 'प्रबंधक / प्रधानाचार्य लॉगिन')
                        : activeTab === 'teacher'
                        ? (currentLang === 'en' ? 'Teacher Login' : 'शिक्षक लॉगिन')
                        : (currentLang === 'en' ? 'Driver Login' : 'ड्राइवर लॉगिन')}
                    </span>
                  </span>
                </div>
              )}

              {/* CASE 5: UN-AUTHENTICATED - ON HOME SCREEN */}
              {!parentLoggedIn && !managerUser && !teacherUser && activeTab === 'home' && (
                <div className="flex items-center gap-2">
                  {!isStandaloneApp && !isAppInstalled && (
                    <button
                      type="button"
                      onClick={handleInstallAppClick}
                      className="px-3.5 py-1.5 rounded-xl bg-[#fbbf24] bg-[linear-gradient(90deg,#fbbf24_0%,#f59e0b_100%)] hover:bg-[#f59e0b] text-[#0f172a] font-black text-xs flex items-center gap-1.5 shadow-sm cursor-pointer transition-all active:scale-95"
                      title={
                        currentLang === 'en'
                          ? `Install ${schoolCfg.schoolShortName} School App on Android, iPhone & Desktop`
                          : `${schoolCfg.schoolShortName} स्कूल ऐप Android, iPhone व Desktop पर इंस्टॉल करें`
                      }
                    >
                      <i className="fa-solid fa-download text-xs"></i>
                      <span>{currentLang === 'en' ? 'Install School App' : 'स्कूल ऐप इंस्टॉल'}</span>
                    </button>
                  )}
                  <span className="hidden sm:inline-flex items-center gap-1.5 text-[#fde68a] text-xs font-bold">
                    <i className="fa-solid fa-shield-halved text-[#34d399]"></i>
                    <span>{currentLang === 'en' ? 'Secure Digital Portal' : 'सुरक्षित डिजिटल पोर्टल'}</span>
                  </span>
                </div>
              )}
            </nav>
          </div>
        </div>
      </header>

      {/* BRIEF APP INSTALLED CONFIRMATION BANNER */}
      {justInstalledToast && (
        <div className="bg-emerald-600 text-white border-b border-emerald-400 shadow-sm no-print">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm font-bold">
              <div className="flex items-center gap-2">
                <i className="fa-solid fa-circle-check text-amber-300 text-base shrink-0"></i>
                <span>
                  {currentLang === 'en'
                    ? 'App installed! You can now open it directly from your home screen.'
                    : 'ऐप इंस्टॉल हो गया है! अब आप इसे सीधे होम स्क्रीन से खोल सकते हैं।'}
                </span>
              </div>
              <button
                type="button"
                onClick={dismissInstalledToast}
                className="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center text-xs cursor-pointer shrink-0"
                aria-label="Dismiss installation confirmation"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
          </div>
        )}

      {/* PWA NEW UPDATE BANNER (Visible automatically whenever GitHub/Server build changes) */}
      <PWAUpdateBanner lang={currentLang} />

      {/* TRIAL EXPIRY NOTICE BAR (Shown subtly during final 15 days of active Trial) */}
      {!license.isLocked && license.plan === 'Trial' && license.daysRemaining !== null && license.daysRemaining <= 15 && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-950 no-print">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
            <span className="flex items-center gap-2 tabular-nums">
              <i className="fa-solid fa-clock text-amber-700" aria-hidden="true"></i>
              <span>
                {currentLang === 'en'
                  ? license.daysRemaining === 0
                    ? `Free trial ends today (${license.expiryDate}).`
                    : `${license.daysRemaining} days remaining in free trial (${license.expiryDate}).`
                  : license.daysRemaining === 0
                  ? `ट्रायल अवधि आज (${license.expiryDate}) समाप्त हो रही है।`
                  : `निःशुल्क ट्रायल अवधि समाप्त होने में ${license.daysRemaining} दिन शेष हैं (${license.expiryDate})।`}
              </span>
            </span>
            <span className="text-[11px] font-bold text-amber-800 tabular-nums">
              School ID: {license.schoolId}
            </span>
          </div>
        </div>
      )}

      {/* EMERGENCY SIREN ALERT TOP BANNER & POPUP MODAL */}
      <EmergencyAlertBanner
        notices={schoolNotices}
        schoolName={schoolCfg.schoolName}
        isParentView={activeTab === 'parent'}
        lang={currentLang}
      />

      {/* Subtle Background Sync Bar at Top */}
      {isBackgroundSyncing && (
        <div className="w-full bg-gradient-to-r from-amber-500 via-amber-300 to-amber-500 h-0.5 animate-pulse"></div>
      )}

      {/* Sync Status Toast Banner */}
      {syncToastMessage && (
        <div className="fixed top-16 right-4 z-50 bg-slate-900/95 text-white px-4 py-2.5 rounded-xl shadow-2xl border border-amber-400/40 text-xs font-bold flex items-center gap-2 backdrop-blur-xs animate-bounce">
          <i className="fa-solid fa-circle-check text-emerald-400 text-sm"></i>
          <span>{syncToastMessage}</span>
          <button
            onClick={() => setSyncToastMessage(null)}
            className="ml-2 text-white/70 hover:text-white text-xs cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Global Success Notification for Added Student */}
      {studentNotificationSuccess && (
        <div className="bg-emerald-600 text-white px-4 py-2 text-xs font-semibold flex items-center justify-between shadow-sm">
          <div className="flex items-center gap-2">
            <i className="fa-solid fa-circle-check"></i>
            <span>{studentNotificationSuccess}</span>
          </div>
          <button onClick={() => setStudentNotificationSuccess(null)} className="text-white/80 hover:text-white text-xs">✕</button>
        </div>
      )}

      {/* Global Alert if API Error */}
      {apiError && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-xs text-amber-900 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <i className="fa-solid fa-triangle-exclamation text-amber-600 text-sm"></i>
            <span>
              <strong>Note:</strong> {apiError} Displaying available local/cached records.
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                fetchStudents();
                fetchHomework();
              }}
              className="text-blue-900 font-semibold underline hover:text-blue-700 cursor-pointer"
            >
              Retry Connection
            </button>
            <button
              onClick={() => setApiError(null)}
              className="text-amber-800 hover:text-amber-950 text-sm font-bold px-1.5 py-0.5 rounded cursor-pointer"
              title="Dismiss notice"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* MAIN CONTENT AREA */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8">
        {/* ========================================================================= */}
        {/* 1. APP LAUNCH / INITIAL SCREEN: ROLE SELECTION                            */}
        {/* ========================================================================= */}
        {activeTab === 'home' && (
          <div className="space-y-6 animate-fadeIn max-w-6xl mx-auto">

            {/* ========================================================================= */}
            {/* INSTALL SCHOOL APP BANNER (Hidden automatically once installed / standalone) */}
            {/* ========================================================================= */}
            {!isStandaloneApp && !isAppInstalled && (
              <div className="bg-gradient-to-r from-[#0c2340] via-[#10316b] to-[#1e3a8a] rounded-3xl p-4 sm:p-5 text-white shadow-lg border-2 border-[#fbbf24] flex flex-col md:flex-row items-center justify-between gap-4 animate-fadeIn">
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#fbbf24] to-[#f97316] text-[#0f172a] flex items-center justify-center text-2xl shadow-md shrink-0">
                    <i className="fa-solid fa-mobile-screen-button"></i>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap text-xs">
                      <span className="font-bold text-[#0f172a] bg-[#fde047] px-2 py-0.5 rounded-full">
                        {currentLang === 'en' ? 'Android & iPhone App' : 'मोबाइल ऐप (Android व iPhone)'}
                      </span>
                      <span className="font-semibold text-[#e0e7ff]">
                        {currentLang === 'en'
                          ? canPromptInstall
                            ? 'One-Tap Install Ready'
                            : 'Install directly without App Store'
                          : canPromptInstall
                          ? '1-टैप इंस्टॉल तैयार है'
                          : 'बिना प्ले स्टोर के सीधे इंस्टॉल करें'}
                      </span>
                    </div>
                    <h3 className="text-base sm:text-lg font-extrabold text-white mt-1">
                      {currentLang === 'en'
                        ? `Install ${schoolCfg.schoolShortName} School App`
                        : `${schoolCfg.schoolShortName} स्कूल ऐप अपने फ़ोन में इंस्टॉल करें`}
                    </h3>
                    <p className="text-xs text-[#e0e7ff] font-medium">
                      {currentLang === 'en'
                        ? 'Check daily attendance, homework, fee receipts & live van tracking directly from your home screen.'
                        : 'रोज़ाना की हाजिरी, होमवर्क, फीस रसीद और लाइव वैन लोकेशन सीधे होम स्क्रीन से देखें।'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 w-full md:w-auto">
                  <button
                    type="button"
                    onClick={handleInstallAppClick}
                    className="w-full md:w-auto px-5 py-3 rounded-2xl bg-gradient-to-r from-[#fbbf24] to-[#f97316] hover:from-[#f59e0b] hover:to-[#ea580c] text-[#0f172a] font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md cursor-pointer transition-all shrink-0 active:scale-95"
                  >
                    <i className="fa-solid fa-download"></i>
                    <span>{t.installApp}</span>
                    <i className="fa-solid fa-arrow-right text-xs"></i>
                  </button>
                </div>
              </div>
            )}

            {/* Device Lock-Screen Push Notification Opt-in Banner */}
            <NotificationPermissionBanner lang={currentLang} />

            {/* ========================================================================= */}
            {/* SCHOOL PORTAL ROLE LOGIN BANNER (With Role Dropdown & Parent as Default) */}
            {/* ========================================================================= */}
            <div id="home-login-banner" className="bg-white rounded-3xl shadow-[0_12px_36px_-14px_rgba(15,23,42,0.1)] border border-slate-200/90 p-5 sm:p-8 animate-fadeIn relative overflow-hidden">
              {/* Top Accent Strip */}
              <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-indigo-600 via-blue-500 to-cyan-500"></div>

              <div className="max-w-3xl mx-auto">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-100">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100 flex items-center justify-center text-xl font-bold shrink-0">
                      <i className="fa-solid fa-right-to-bracket"></i>
                    </div>
                    <div>
                      <span className="text-[11px] font-semibold text-indigo-600 block">
                        {t.quickPortalLogin}
                      </span>
                      <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
                        {currentLang === 'en' ? 'School Portal Login' : 'स्कूल पोर्टल लॉगिन (School Portal Login)'}
                      </h2>
                    </div>
                  </div>

                  <div className="text-xs text-slate-500 font-medium sm:text-right">
                    <span>{t.defaultSelected}: </span>
                    <span className="text-indigo-700 font-semibold inline-flex items-center gap-1">
                      <i className="fa-solid fa-user-group"></i>
                      {currentLang === 'en' ? 'Parent / Guardian' : 'अभिभावक (Parent)'}
                    </span>
                  </div>
                </div>

                {/* ROLE DROPDOWN SELECTOR */}
                <div className="mt-5 space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-2 flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <i className="fa-solid fa-user-gear text-indigo-600 text-sm"></i>
                        <span>{t.chooseRoleLabel}</span>
                      </span>
                    </label>

                    <div className="relative">
                      <select
                        id="role-dropdown-selector"
                        value={homeSelectedRole}
                        onChange={(e) => setHomeSelectedRole(e.target.value as any)}
                        className="w-full pl-4 pr-12 py-3.5 bg-slate-50 hover:bg-slate-100/80 focus:bg-white text-slate-900 font-bold text-base sm:text-lg rounded-2xl border border-slate-200 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/15 outline-none transition-all cursor-pointer appearance-none"
                      >
                        <option value="parent">{t.parentRole}</option>
                        <option value="teacher">{t.teacherRole}</option>
                        <option value="manager">{t.managerRole}</option>
                        <option value="driver">{t.driverRole}</option>
                        {gatePassConfig.guardPortalEnabled && (
                          <option value="guard">{t.guardRole}</option>
                        )}
                      </select>
                      <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-4 text-slate-500">
                        <i className="fa-solid fa-chevron-down text-base"></i>
                      </div>
                    </div>

                    <p className="text-[11px] sm:text-xs text-slate-500 mt-2 font-medium flex items-center gap-1.5">
                      <i className="fa-solid fa-circle-info text-indigo-500"></i>
                      <span>
                        {homeSelectedRole === 'parent' && (currentLang === 'en' ? 'Parents can log in directly using their 10-digit registered mobile number to view their ward\'s portal.' : 'अभिभावक केवल अपना रजिस्टर्ड 10-अंकीय फोन नंबर डालकर सीधे अपने बच्चे के पोर्टल में लॉगिन कर सकते हैं।')}
                        {homeSelectedRole === 'teacher' && (currentLang === 'en' ? 'Teachers enter their ID/mobile number and password to access the teacher portal.' : 'शिक्षक अपनी आईडी/मोबाइल और पासवर्ड दर्ज करके शिक्षक पोर्टल में प्रवेश करें।')}
                        {homeSelectedRole === 'manager' && (currentLang === 'en' ? 'School managers enter username and password to access the administration portal.' : 'प्रबंधक अपना यूजरनेम और पासवर्ड दर्ज करके स्कूल एडमिनिस्ट्रेशन पोर्टल में लॉगिन करें।')}
                        {homeSelectedRole === 'driver' && (currentLang === 'en' ? 'School van driver portal for live route sharing and GPS tracking.' : 'स्कूल वैन ड्राइवर लाइव रूट शेयरिंग व जीपीएस ट्रैकिंग पोर्टल खोलें।')}
                        {homeSelectedRole === 'guard' && (currentLang === 'en' ? 'School Gatekeeper / Guard login for Gate Pass OTP & QR exit verification.' : 'स्कूल गार्ड / गेटकीपर Gate Pass OTP और QR सत्यापन के लिए लॉगिन करें।')}
                      </span>
                    </p>
                  </div>

                  {/* DYNAMIC FORM ACCORDING TO ROLE */}
                  <div className="bg-slate-50/70 rounded-2xl p-4 sm:p-6 border border-slate-200/80">
                    {/* ROLE 1: PARENT LOGIN (DEFAULT) */}
                    {homeSelectedRole === 'parent' && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleParentLogin(e);
                        }}
                        className="space-y-4"
                      >
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center justify-between">
                            <span className="flex items-center gap-1.5">
                              <i className="fa-solid fa-phone text-indigo-600"></i>
                              <span>{t.parentMobileLabel}</span>
                            </span>
                            <span className="text-[11px] text-emerald-700 font-semibold">
                              {currentLang === 'en' ? 'Direct Mobile Login' : 'केवल फोन नंबर डालें'}
                            </span>
                          </label>

                          <div className="relative">
                            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500 font-semibold text-sm">
                              <span>+91</span>
                              <span className="mx-2 text-slate-300">|</span>
                            </div>
                            <input
                              type="tel"
                              maxLength={15}
                              value={parentMobileInput}
                              onChange={(e) => {
                                setParentMobileInput(e.target.value);
                                if (parentSearchAttempted) setParentSearchAttempted(false);
                              }}
                              placeholder={t.parentMobilePlaceholder}
                              className="w-full pl-16 pr-10 py-3.5 bg-white text-slate-900 font-bold text-base sm:text-lg rounded-xl border border-slate-300 focus:border-indigo-600 focus:ring-4 focus:ring-indigo-500/15 outline-none transition-all placeholder:text-slate-400 placeholder:font-normal"
                              autoFocus
                            />
                            {parentMobileInput && (
                              <button
                                type="button"
                                onClick={() => setParentMobileInput('')}
                                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                                title={t.close}
                              >
                                ✕
                              </button>
                            )}
                          </div>

                          {parentSearchAttempted && !parentLoggedIn && parentChildren.length === 0 && (
                            <div className="mt-2.5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2 animate-fadeIn">
                              <i className="fa-solid fa-circle-exclamation text-rose-600 text-base shrink-0"></i>
                              <span>
                                {currentLang === 'en'
                                  ? <>No student found with mobile number <strong>"{parentMobileInput}"</strong>. Please verify the 10-digit registered number or enter Student ID (e.g. S-9031319).</>
                                  : <>मोबाइल नंबर <strong>"{parentMobileInput}"</strong> से कोई छात्र नहीं मिला। कृपया स्कूल रिकॉर्ड में दर्ज 10-अंकीय नंबर डालें या छात्र आईडी दर्ज करें।</>}
                              </span>
                            </div>
                          )}
                        </div>

                        <button
                          type="submit"
                          disabled={parentLoginSubmitting || !parentMobileInput.trim()}
                          className="w-full py-3.5 px-6 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm sm:text-base rounded-xl shadow-md shadow-indigo-600/20 hover:shadow-lg transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-98"
                        >
                          {parentLoginSubmitting ? (
                            <>
                              <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                              <span>{t.parentFetchingData}</span>
                            </>
                          ) : (
                            <>
                              <i className="fa-solid fa-arrow-right-to-bracket text-white text-base"></i>
                              <span>{t.parentFetchDataBtn} →</span>
                            </>
                          )}
                        </button>
                      </form>
                    )}

                    {/* ROLE 2: TEACHER LOGIN */}
                    {homeSelectedRole === 'teacher' && (
                      <form onSubmit={handleTeacherLogin} className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">
                              {t.teacherUserIdLabel}
                            </label>
                            <input
                              type="text"
                              value={teacherLoginInput}
                              onChange={(e) => {
                                setTeacherLoginInput(e.target.value);
                                if (teacherLoginError) setTeacherLoginError(null);
                              }}
                              placeholder={currentLang === 'en' ? 'User ID, Username or Mobile' : 'यूजर आईडी, यूजरनेम या मोबाइल'}
                              className="w-full px-3.5 py-2.5 bg-white text-slate-900 font-bold text-sm rounded-xl border-2 border-slate-300 focus:border-blue-700 outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">
                              {t.teacherPasswordLabel}
                            </label>
                            <input
                              type="password"
                              value={teacherPasswordInput}
                              onChange={(e) => {
                                setTeacherPasswordInput(e.target.value);
                                if (teacherLoginError) setTeacherLoginError(null);
                              }}
                              placeholder={currentLang === 'en' ? 'Enter password' : 'पासवर्ड दर्ज करें'}
                              className="w-full px-3.5 py-2.5 bg-white text-slate-900 font-bold text-sm rounded-xl border-2 border-slate-300 focus:border-blue-700 outline-none"
                            />
                          </div>
                        </div>

                        {teacherLoginError && (
                          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-bold flex items-center gap-2">
                            <i className="fa-solid fa-circle-exclamation text-rose-600"></i>
                            <span>{teacherLoginError}</span>
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={teacherLoginSubmitting || !teacherLoginInput.trim() || !teacherPasswordInput.trim()}
                          className="w-full py-3 px-6 bg-gradient-to-r from-blue-700 to-indigo-800 hover:from-blue-800 hover:to-indigo-900 text-white font-black text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                          {teacherLoginSubmitting ? t.teacherLoggingIn : `${t.teacherLoginBtn} →`}
                        </button>
                      </form>
                    )}

                    {/* ROLE 3: MANAGER / PRINCIPAL LOGIN */}
                    {homeSelectedRole === 'manager' && (
                      <form onSubmit={handleManagerLogin} className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">
                              {currentLang === 'en' ? 'Manager / Principal Username or Mobile:' : 'प्रबंधक / प्रधानाचार्य यूजरनेम या मोबाइल:'}
                            </label>
                            <input
                              type="text"
                              value={managerLoginInput}
                              onChange={(e) => {
                                setManagerLoginInput(e.target.value);
                                if (managerLoginError) setManagerLoginError(null);
                              }}
                              placeholder={currentLang === 'en' ? 'Manager / Principal Username or Mobile' : 'यूजरनेम या 10-अंकीय मोबाइल'}
                              className="w-full px-3.5 py-2.5 bg-white text-slate-900 font-bold text-sm rounded-xl border-2 border-slate-300 focus:border-emerald-600 outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">
                              {t.teacherPasswordLabel}
                            </label>
                            <input
                              type="password"
                              value={managerPasswordInput}
                              onChange={(e) => {
                                setManagerPasswordInput(e.target.value);
                                if (managerLoginError) setManagerLoginError(null);
                              }}
                              placeholder={currentLang === 'en' ? 'Enter password' : 'पासवर्ड दर्ज करें'}
                              className="w-full px-3.5 py-2.5 bg-white text-slate-900 font-bold text-sm rounded-xl border-2 border-slate-300 focus:border-emerald-600 outline-none"
                            />
                          </div>
                        </div>

                        {managerLoginError && (
                          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-bold flex items-center gap-2">
                            <i className="fa-solid fa-circle-exclamation text-rose-600"></i>
                            <span>{managerLoginError}</span>
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={managerLoginSubmitting || !managerLoginInput.trim() || !managerPasswordInput.trim()}
                          className="w-full py-3 px-6 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white font-black text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                          {managerLoginSubmitting
                            ? t.teacherLoggingIn
                            : currentLang === 'en'
                            ? 'Login to Manager / Principal Portal →'
                            : 'प्रबंधक / प्रधानाचार्य पोर्टल में लॉगिन करें →'}
                        </button>
                      </form>
                    )}

                    {/* ROLE 4: DRIVER LOGIN */}
                    {homeSelectedRole === 'driver' && (
                      <div className="space-y-4 text-center sm:text-left sm:flex sm:items-center sm:justify-between">
                        <div>
                          <h4 className="font-black text-slate-900 text-base flex items-center justify-center sm:justify-start gap-2">
                            <span>{currentLang === 'en' ? 'School Van Driver Portal' : 'स्कूल वैन ड्राइवर पोर्टल'}</span>
                            {!isModuleEnabled(license, 'vanTracking') && (
                              <span className="text-[11px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-md inline-flex items-center gap-1">
                                <i className="fa-solid fa-lock text-[10px]" aria-hidden="true"></i>
                                <span>Pro</span>
                              </span>
                            )}
                          </h4>
                          <p className="text-xs text-slate-600 mt-0.5">
                            {currentLang === 'en'
                              ? 'Open the driver portal for live van route sharing and GPS tracking.'
                              : 'लाइव बस/वैन रूट लोकेशन शेयरिंग व ट्रैकिंग हेतु ड्राइवर पोर्टल खोलें।'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={openDriverPortalWithLicenseGuard}
                          className={`px-6 py-3 font-bold text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer shrink-0 ${
                            isModuleEnabled(license, 'vanTracking')
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/20'
                              : 'bg-amber-400 hover:bg-amber-300 text-[#0c2340] shadow-amber-500/20'
                          }`}
                        >
                          <i className={isModuleEnabled(license, 'vanTracking') ? 'fa-solid fa-van-shuttle' : 'fa-solid fa-lock'}></i>
                          <span>
                            {isModuleEnabled(license, 'vanTracking')
                              ? currentLang === 'en'
                                ? 'Open Driver Portal →'
                                : 'ड्राइवर पोर्टल खोलें →'
                              : currentLang === 'en'
                              ? 'Unlock in Pro'
                              : 'Pro में अनलॉक करें'}
                          </span>
                        </button>
                      </div>
                    )}

                    {/* ROLE 5: GUARD / GATEKEEPER LOGIN (WHEN ENABLED) */}
                    {homeSelectedRole === 'guard' && gatePassConfig.guardPortalEnabled && (
                      <form onSubmit={handleGuardLogin} className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">
                              {currentLang === 'en' ? 'Guard Username, ID or Mobile:' : 'गार्ड यूजरनेम, ID या मोबाइल:'}
                            </label>
                            <input
                              type="text"
                              value={guardLoginInput}
                              onChange={(e) => {
                                setGuardLoginInput(e.target.value);
                                if (guardLoginError) setGuardLoginError(null);
                              }}
                              placeholder={currentLang === 'en' ? 'User ID, Username or Mobile' : 'यूजर आईडी या मोबाइल'}
                              className="w-full px-3.5 py-2.5 bg-white text-slate-900 font-bold text-sm rounded-xl border-2 border-slate-300 focus:border-[#0c2340] outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">
                              {t.teacherPasswordLabel}
                            </label>
                            <input
                              type="password"
                              value={guardPasswordInput}
                              onChange={(e) => {
                                setGuardPasswordInput(e.target.value);
                                if (guardLoginError) setGuardLoginError(null);
                              }}
                              placeholder={currentLang === 'en' ? 'Enter password' : 'पासवर्ड दर्ज करें'}
                              className="w-full px-3.5 py-2.5 bg-white text-slate-900 font-bold text-sm rounded-xl border-2 border-slate-300 focus:border-[#0c2340] outline-none"
                            />
                          </div>
                        </div>
                        {guardLoginError && (
                          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-bold flex items-center gap-2">
                            <i className="fa-solid fa-circle-exclamation text-rose-600"></i>
                            <span>{guardLoginError}</span>
                          </div>
                        )}
                        <button
                          type="submit"
                          disabled={guardLoginSubmitting || !guardLoginInput.trim() || !guardPasswordInput.trim()}
                          className="w-full py-3 px-6 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-black text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                          {guardLoginSubmitting
                            ? t.teacherLoggingIn
                            : currentLang === 'en'
                            ? 'Login to Gatekeeper Desk →'
                            : 'गार्ड / गेटकीपर डेस्क में लॉगिन करें →'}
                        </button>
                      </form>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* 4 or 5 Selection Options / Buttons: Parent, Manager, Teacher, Driver (+ optional Guard) */}
            <div>
              <div className="flex items-center justify-between mb-4 px-1">
                <span className="text-xs font-bold text-[#4338ca] uppercase tracking-wider flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-gradient-to-r from-[#f59e0b] to-[#4f46e5]"></span>
                  {gatePassConfig.guardPortalEnabled
                    ? currentLang === 'en'
                      ? '5 Portal Role Options'
                      : '5 भूमिका विकल्प'
                    : currentLang === 'en'
                    ? '4 Portal Role Options'
                    : '4 भूमिका विकल्प'}
                </span>
                <span className="text-xs text-[#475569] font-medium">
                  {currentLang === 'en' ? 'Click your role to log in' : 'अपनी भूमिका पर क्लिक करें'}
                </span>
              </div>

              <div className={`grid grid-cols-1 sm:grid-cols-2 ${gatePassConfig.guardPortalEnabled ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-5`}>
                {/* 1. Parent */}
                <div
                  id="role-btn-parent"
                  onClick={() => {
                    setHomeSelectedRole('parent');
                    document.getElementById('home-login-banner')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="group bg-gradient-to-br from-[#ffffff] to-[#fff7ed] rounded-2xl p-6 shadow-sm hover:shadow-xl hover:-translate-y-0.5 transition-all duration-200 border border-[#fed7aa] border-t-4 border-t-[#f59e0b] flex flex-col justify-between cursor-pointer relative overflow-hidden"
                >
                  <div className="relative z-10">
                    <div className="flex items-center justify-between mb-4">
                      <span className="text-[11px] font-extrabold text-[#b45309] bg-[#fef3c7] px-2.5 py-0.5 rounded-full tracking-wider uppercase">
                        {currentLang === 'en' ? '1. Parent' : '1. अभिभावक'}
                      </span>
                      <span className="text-[11px] font-semibold text-[#c2410c]">
                        {currentLang === 'en' ? 'Mobile Login' : 'मोबाइल लॉगिन'}
                      </span>
                    </div>

                    <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#f59e0b] to-[#ea580c] text-white shadow-md shadow-amber-500/25 flex items-center justify-center text-xl mb-4 group-hover:scale-105 transition-transform duration-200">
                      <i className="fa-solid fa-user-group"></i>
                    </div>

                    <h2 className="text-lg font-extrabold text-[#0f172a] group-hover:text-[#c2410c] transition-colors">
                      {currentLang === 'en' ? 'Parent' : 'अभिभावक'}
                    </h2>
                    <p className="text-xs font-bold text-[#d97706] mb-2">
                      {currentLang === 'en' ? 'Parent & Student Portal' : 'अभिभावक पोर्टल'}
                    </p>
                    <p className="text-xs text-slate-600 leading-relaxed mb-5">
                      {currentLang === 'en'
                        ? "Enter your registered mobile number to check daily homework, attendance, fees & remarks."
                        : 'पंजीकृत मोबाइल नंबर दर्ज कर अपने बच्चे का दैनिक गृहकार्य, उपस्थिति, फीस व रिमार्क देखें।'}
                    </p>
                  </div>

                  <div className="relative z-10 pt-3.5 border-t border-[#fed7aa] flex items-center justify-between">
                    <span className="text-xs font-bold text-[#d97706] group-hover:text-[#b45309] flex items-center gap-1.5">
                      <span>{currentLang === 'en' ? 'Enter Mobile Number' : 'मोबाइल नंबर दर्ज करें'}</span>
                      <i className="fa-solid fa-arrow-right text-xs group-hover:translate-x-1 transition-transform"></i>
                    </span>
                  </div>
                </div>

                {/* 2. Manager / Principal */}
                <div
                  id="role-btn-manager"
                  onClick={() => {
                    setHomeSelectedRole('manager');
                    document.getElementById('home-login-banner')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="group bg-gradient-to-br from-[#ffffff] to-[#eef2ff] rounded-2xl p-6 shadow-sm hover:shadow-xl hover:-translate-y-0.5 transition-all duration-200 border border-[#c7d2fe] border-t-4 border-t-[#4f46e5] flex flex-col justify-between cursor-pointer relative overflow-hidden"
                >
                  <div className="relative z-10">
                    <div className="flex items-center justify-between mb-4">
                      <span className="text-[11px] font-extrabold text-[#3730a3] bg-[#e0e7ff] px-2.5 py-0.5 rounded-full tracking-wider uppercase">
                        {currentLang === 'en' ? '2. Admin' : '2. प्रशासन'}
                      </span>
                      <span className="text-[11px] font-semibold text-[#4338ca]">
                        {currentLang === 'en' ? 'ID & Password' : 'आईडी व पासवर्ड'}
                      </span>
                    </div>

                    <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#4f46e5] to-[#7c3aed] text-white shadow-md shadow-indigo-500/25 flex items-center justify-center text-xl mb-4 group-hover:scale-105 transition-transform duration-200">
                      <i className="fa-solid fa-user-tie"></i>
                    </div>

                    <h2 className="text-lg font-extrabold text-[#0f172a] group-hover:text-[#4338ca] transition-colors">
                      {currentLang === 'en' ? 'Manager / Principal' : 'प्रबंधक / प्रधानाचार्य'}
                    </h2>
                    <p className="text-xs font-bold text-[#4f46e5] mb-2">
                      {currentLang === 'en' ? 'School Administration' : 'स्कूल प्रबंधन पोर्टल'}
                    </p>
                    <p className="text-xs text-slate-600 leading-relaxed mb-5">
                      {currentLang === 'en'
                        ? 'Full school administration, student records, staff duties, fee accounts & live van GPS tracking.'
                        : 'संपूर्ण स्कूल प्रशासन, सभी छात्र रिकॉर्ड्स, अध्यापकों का कार्य, फीस कलेक्शन एवं वैन लाइव जीपीएस ट्रैकिंग।'}
                    </p>
                  </div>

                  <div className="relative z-10 pt-3.5 border-t border-[#c7d2fe] flex items-center justify-between">
                    <span className="text-xs font-bold text-[#4f46e5] group-hover:text-[#3730a3] flex items-center gap-1.5">
                      <span>{currentLang === 'en' ? 'Login Now' : 'लॉगिन करें'}</span>
                      <i className="fa-solid fa-arrow-right text-xs group-hover:translate-x-1 transition-transform"></i>
                    </span>
                  </div>
                </div>

                {/* 3. Teacher */}
                <div
                  id="role-btn-teacher"
                  onClick={() => {
                    setHomeSelectedRole('teacher');
                    document.getElementById('home-login-banner')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="group bg-gradient-to-br from-[#ffffff] to-[#f0f9ff] rounded-2xl p-6 shadow-sm hover:shadow-xl hover:-translate-y-0.5 transition-all duration-200 border border-[#bae6fd] border-t-4 border-t-[#0284c7] flex flex-col justify-between cursor-pointer relative overflow-hidden"
                >
                  <div className="relative z-10">
                    <div className="flex items-center justify-between mb-4">
                      <span className="text-[11px] font-extrabold text-[#0369a1] bg-[#e0f2fe] px-2.5 py-0.5 rounded-full tracking-wider uppercase">
                        {currentLang === 'en' ? '3. Teacher' : '3. शिक्षक'}
                      </span>
                      <span className="text-[11px] font-semibold text-[#0284c7]">
                        {currentLang === 'en' ? 'ID & Password' : 'आईडी व पासवर्ड'}
                      </span>
                    </div>

                    <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#0284c7] to-[#2563eb] text-white shadow-md shadow-sky-500/25 flex items-center justify-center text-xl mb-4 group-hover:scale-105 transition-transform duration-200">
                      <i className="fa-solid fa-chalkboard-user"></i>
                    </div>

                    <h2 className="text-lg font-extrabold text-[#0f172a] group-hover:text-[#0369a1] transition-colors">
                      {currentLang === 'en' ? 'Teacher' : 'शिक्षक'}
                    </h2>
                    <p className="text-xs font-bold text-[#0284c7] mb-2">
                      {currentLang === 'en' ? 'Faculty & Class Portal' : 'स्कूल शिक्षक पोर्टल'}
                    </p>
                    <p className="text-xs text-slate-600 leading-relaxed mb-5">
                      {currentLang === 'en'
                        ? 'Upload daily homework, check student assignments, mark attendance & enter exam marks.'
                        : 'दैनिक होमवर्क अपलोड करें, छात्रों के कार्य की जांच करें एवं कक्षा उपस्थिति मार्क करें।'}
                    </p>
                  </div>

                  <div className="relative z-10 pt-3.5 border-t border-[#bae6fd] flex items-center justify-between">
                    <span className="text-xs font-bold text-[#0284c7] group-hover:text-[#0369a1] flex items-center gap-1.5">
                      <span>{currentLang === 'en' ? 'Login Now' : 'लॉगिन करें'}</span>
                      <i className="fa-solid fa-arrow-right text-xs group-hover:translate-x-1 transition-transform"></i>
                    </span>
                  </div>
                </div>

                {/* 4. Driver */}
                <div
                  id="role-btn-driver"
                  onClick={() => {
                    setHomeSelectedRole('driver');
                    document.getElementById('home-login-banner')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="group bg-gradient-to-br from-[#ffffff] to-[#ecfdf5] rounded-2xl p-6 shadow-sm hover:shadow-xl hover:-translate-y-0.5 transition-all duration-200 border border-[#a7f3d0] border-t-4 border-t-[#059669] flex flex-col justify-between cursor-pointer relative overflow-hidden"
                >
                  <div className="relative z-10">
                    <div className="flex items-center justify-between mb-4">
                      <span className="text-[11px] font-extrabold text-[#047857] bg-[#d1fae5] px-2.5 py-0.5 rounded-full tracking-wider uppercase">
                        {currentLang === 'en' ? '4. Driver' : '4. ड्राइवर'}
                      </span>
                      <span className="text-[11px] font-bold text-[#059669] flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#10b981] animate-ping"></span>
                        {currentLang === 'en' ? 'Live GPS' : 'लाइव GPS'}
                      </span>
                    </div>

                    <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#059669] to-[#10b981] text-white shadow-md shadow-emerald-500/25 flex items-center justify-center text-xl mb-4 group-hover:scale-105 transition-transform duration-200">
                      <i className="fa-solid fa-van-shuttle"></i>
                    </div>

                    <h2 className="text-lg font-extrabold text-[#0f172a] group-hover:text-[#047857] transition-colors">
                      {currentLang === 'en' ? 'Driver' : 'वैन ड्राइवर'}
                    </h2>
                    <p className="text-xs font-bold text-[#059669] mb-2">
                      {currentLang === 'en' ? 'School Van GPS' : 'वैन ट्रैकिंग पोर्टल'}
                    </p>
                    <p className="text-xs text-slate-600 leading-relaxed mb-5">
                      {currentLang === 'en'
                        ? 'Broadcast live van GPS location, manage route stops & communicate with school admin.'
                        : 'वैन लाइव जीपीएस लोकेशन प्रसारण, रूट स्टॉप एवं प्रबंधक के साथ रीयल-टाइम संचार।'}
                    </p>
                  </div>

                  <div className="relative z-10 pt-3.5 border-t border-[#a7f3d0] flex items-center justify-between">
                    <span className="text-xs font-bold text-[#059669] group-hover:text-[#047857] flex items-center gap-1.5">
                      <span>{currentLang === 'en' ? 'Open Portal' : 'लॉगिन करें'}</span>
                      <i className="fa-solid fa-arrow-right text-xs group-hover:translate-x-1 transition-transform"></i>
                    </span>
                  </div>
                </div>

                {/* 5. Guard / Gatekeeper (Optional when enabled in Manager Gate Pass settings) */}
                {gatePassConfig.guardPortalEnabled && (
                  <div
                    id="role-btn-guard"
                    onClick={() => {
                      setHomeSelectedRole('guard');
                      document.getElementById('home-login-banner')?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="group bg-gradient-to-br from-[#ffffff] to-[#f8fafc] rounded-2xl p-6 shadow-sm hover:shadow-xl hover:-translate-y-0.5 transition-all duration-200 border border-slate-200 border-t-4 border-t-[#0c2340] flex flex-col justify-between cursor-pointer relative overflow-hidden"
                  >
                    <div className="relative z-10">
                      <div className="flex items-center justify-between mb-4">
                        <span className="text-[11px] font-extrabold text-[#0c2340] bg-slate-100 px-2.5 py-0.5 rounded-md tracking-wider uppercase">
                          {currentLang === 'en' ? '5. Guard' : '5. गार्ड'}
                        </span>
                        <span className="text-[11px] font-semibold text-slate-600">
                          {currentLang === 'en' ? 'OTP / QR' : 'OTP / QR'}
                        </span>
                      </div>

                      <div className="w-12 h-12 rounded-xl bg-[#0c2340] text-amber-300 shadow-md flex items-center justify-center text-xl mb-4 group-hover:scale-105 transition-transform duration-200">
                        <i className="fa-solid fa-shield-halved"></i>
                      </div>

                      <h2 className="text-lg font-extrabold text-[#0f172a] group-hover:text-[#0c2340] transition-colors">
                        {currentLang === 'en' ? 'Gatekeeper / Guard' : 'गार्ड / गेटकीपर'}
                      </h2>
                      <p className="text-xs font-bold text-[#0c2340] mb-2">
                        {currentLang === 'en' ? 'Gate Pass Security' : 'गेट पास सुरक्षा डेस्क'}
                      </p>
                      <p className="text-xs text-slate-600 leading-relaxed mb-5">
                        {currentLang === 'en'
                          ? 'Verify 6-digit OTP or scan Gate Pass QR code & log walk-in pickups safely.'
                          : '6-अंकीय OTP या QR कोड जांचकर सुरक्षित छुट्टी सत्यापित करें।'}
                      </p>
                    </div>

                    <div className="relative z-10 pt-3.5 border-t border-slate-200 flex items-center justify-between">
                      <span className="text-xs font-bold text-[#0c2340] flex items-center gap-1.5">
                        <span>{currentLang === 'en' ? 'Login Now' : 'लॉगिन करें'}</span>
                        <i className="fa-solid fa-arrow-right text-xs group-hover:translate-x-1 transition-transform"></i>
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Feature 5: School Digital Notice Board & Holidays on Home Tab */}
            <div className="pt-2">
              <SchoolNoticeBoard
                schoolName={schoolCfg.schoolName}
                isManager={false}
                notices={schoolNotices}
                onNoticesUpdate={handleUpdateSchoolNotices}
              />
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* 2. PARENT PORTAL                                                          */}
        {/* ========================================================================= */}
        {activeTab === 'parent' && (
          <div className="space-y-6 animate-fadeIn">
            {/* Quick banner for Manager exploring Parent Portal */}
            {managerUser && (
              <div className="bg-[#0c2340] text-amber-300 p-3 sm:p-4 rounded-2xl shadow-sm border border-amber-400/30 flex items-center justify-between gap-3 text-xs sm:text-sm font-bold animate-fadeIn">
                <div className="flex items-center gap-2.5">
                  <i className="fa-solid fa-user-shield text-amber-400 text-base shrink-0"></i>
                  <span>
                    {currentLang === 'en'
                      ? `You (${managerUser.Name}) are currently viewing the Parent Portal.`
                      : `आप (${managerUser.Name}) अभी अभिभावक पोर्टल (Parent View) देख रहे हैं।`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('manager')}
                  className="px-3.5 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-xl font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-xs shrink-0"
                >
                  <i className="fa-solid fa-arrow-left"></i>
                  <span>{currentLang === 'en' ? 'Return to Manager Portal' : 'प्रबंधक पोर्टल पर लौटें'}</span>
                </button>
              </div>
            )}

            {/* Header / Sub-banner for logged-out view */}
            {!parentLoggedIn && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <span className="text-xs font-bold text-amber-600 bg-amber-50 px-2.5 py-0.5 rounded-full border border-amber-200">
                    {currentLang === 'en' ? 'Parent Portal' : 'अभिभावक पोर्टल'}
                  </span>
                  <h2 className="text-xl sm:text-2xl font-bold text-[#0c2340] mt-1">
                    {currentLang === 'en' ? 'Parent Login' : 'अभिभावक लॉगिन'}
                  </h2>
                </div>
              </div>
            )}

            {/* Login Form if not logged in */}
            {!parentLoggedIn ? (
              <div className="max-w-md mx-auto my-8 animate-fadeIn">
                {/* Back button to return to Role Selection / Manager */}
                <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setActiveTab('home')}
                    className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-700 hover:text-blue-900 bg-white hover:bg-slate-100 border border-slate-200 px-3.5 py-2 rounded-xl transition-all cursor-pointer shadow-xs"
                  >
                    <i className="fa-solid fa-arrow-left"></i>
                    <span>{t.backToRoles}</span>
                  </button>

                  {managerUser && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('manager')}
                      className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-slate-900 bg-amber-400 hover:bg-amber-500 border border-amber-500 px-3.5 py-2 rounded-xl transition-all cursor-pointer shadow-xs"
                    >
                      <i className="fa-solid fa-user-tie"></i>
                      <span>{currentLang === 'en' ? 'Manager Portal →' : 'प्रबंधक पोर्टल →'}</span>
                    </button>
                  )}
                  {teacherUser && !managerUser && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('teacher')}
                      className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-slate-900 bg-amber-400 hover:bg-amber-500 border border-amber-500 px-3.5 py-2 rounded-xl transition-all cursor-pointer shadow-xs"
                    >
                      <i className="fa-solid fa-chalkboard-user"></i>
                      <span>{currentLang === 'en' ? 'Teacher Portal →' : 'शिक्षक पोर्टल →'}</span>
                    </button>
                  )}
                </div>

                <div className="bg-white rounded-3xl shadow-xl border border-slate-200/80 p-6 sm:p-8">
                  <div className="w-14 h-14 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center text-2xl mb-4 mx-auto shadow-xs">
                    <i className="fa-solid fa-mobile-screen-button"></i>
                  </div>
                  <h2 className="text-xl sm:text-2xl font-black text-center text-slate-900">
                    {currentLang === 'en' ? 'Enter Your Mobile Number' : 'अपना मोबाइल नंबर दर्ज करें'}
                  </h2>
                  <p className="text-xs text-center text-amber-700 font-bold mt-0.5">
                    {currentLang === 'en' ? 'Parent Verification · Direct Mobile Login' : 'अभिभावक सत्यापन · मोबाइल लॉगिन'}
                  </p>
                  <p className="text-xs text-center text-slate-500 mt-2 mb-6">
                    {t.parentLoginDesc}
                  </p>

                  <form onSubmit={handleParentLogin} className="space-y-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">
                        {t.parentMobileLabel}
                      </label>
                      <div className="relative">
                        <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 text-sm">
                          <i className="fa-solid fa-phone"></i>
                        </span>
                        <input
                          type="tel"
                          value={parentMobileInput}
                          onChange={(e) => setParentMobileInput(e.target.value)}
                          placeholder={t.parentMobilePlaceholder}
                          maxLength={20}
                          autoFocus
                          required
                          className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-300 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 text-sm font-medium outline-none transition-all"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={loadingStudents || parentLoginSubmitting}
                      className="w-full py-3 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 hover:text-amber-200 font-bold text-sm rounded-xl shadow-md transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {loadingStudents || parentLoginSubmitting ? (
                        <>
                          <i className="fa-solid fa-spinner fa-spin"></i>
                          <span>{t.parentFetchingData}</span>
                        </>
                      ) : (
                        <>
                          <i className="fa-solid fa-cloud-arrow-down"></i>
                          <span>{t.parentFetchDataBtn}</span>
                        </>
                      )}
                    </button>
                  </form>

                  {/* Security Notice */}
                  <div className="mt-5 pt-4 border-t border-slate-100 text-center">
                    <p className="text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
                      <i className="fa-solid fa-lock text-amber-500"></i>
                      <span>{t.parentSecurityNote}</span>
                    </p>
                  </div>

                  {/* Search Attempt Failed Notice */}
                  {parentSearchAttempted && !selectedStudent && (
                    <div className="mt-4 p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-start gap-2.5">
                      <i className="fa-solid fa-circle-exclamation text-rose-600 mt-0.5 shrink-0 text-sm"></i>
                      <div>
                        <div className="font-bold">
                          {currentLang === 'en' ? 'No Student Record Found' : 'कोई छात्र रिकॉर्ड नहीं मिला'}
                        </div>
                        <p className="mt-0.5 text-rose-700">
                          {currentLang === 'en'
                            ? 'The entered mobile number was not found in school records. Please enter the mobile number registered with the school.'
                            : 'दर्ज किया गया मोबाइल नंबर स्कूल रिकॉर्ड में नहीं मिला। कृपया वही मोबाइल नंबर दर्ज करें जो स्कूल में पंजीकृत है।'}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Device Push Notification Opt-in for Parents */}
                  <div className="mt-4 pt-4 border-t border-slate-100">
                    <NotificationPermissionBanner lang={currentLang} />
                  </div>
                </div>
              </div>
            ) : (
              /* LOGGED IN: STUDENT PROFILE & HOMEWORK VIEW */
              <div className="space-y-5">
                {/* Hidden File Input for Student Photo Upload */}
                <input
                  ref={photoFileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoFileChange}
                  className="hidden"
                />

                {/* Device Push Notification Opt-in for Parents */}
                <NotificationPermissionBanner lang={currentLang} />

                {/* Flush Left-Wall Slide-Out Drawer & Single Sticky Menu Trigger Bar */}
                {(() => {
                  const activeParentMeta =
                    parentActiveSection === 'overview'
                      ? null
                      : PARENT_MENU_ITEMS.find((m) => m.id === parentActiveSection);
                  const parentFeeLabel = studentFeeSummary.hasDues
                    ? `₹${studentFeeSummary.balance.toLocaleString('en-IN')}`
                    : studentFeeSummary.isAdvance
                    ? `-₹${studentFeeSummary.advanceAmount.toLocaleString('en-IN')}`
                    : currentLang === 'en'
                    ? 'Paid ✓'
                    : 'पूर्ण ✓';
                  const activeParentBadge =
                    parentActiveSection === 'homework'
                      ? `${parentHomework.length}`
                      : parentActiveSection === 'tracker'
                      ? trackerStats.incompleted > 0
                        ? currentLang === 'en'
                          ? `${trackerStats.incompleted} Pending`
                          : `${trackerStats.incompleted} बाकी`
                        : currentLang === 'en'
                        ? 'All ✓'
                        : 'पूरा ✓'
                      : parentActiveSection === 'fees'
                      ? parentFeeLabel
                      : parentActiveSection === 'notices'
                      ? `${schoolNotices.length}`
                      : '';

                  return (
                    <>
                      <ParentLeftSidebar
                        isOpen={isParentMenuOpen}
                        onClose={() => setIsParentMenuOpen(false)}
                        activeSection={parentActiveSection}
                        onSelectSection={handleSelectParentSection}
                        studentName={selectedStudent?.Student_Name || ''}
                        currentLang={currentLang}
                        onRefreshData={() => {
                          fetchHomework();
                          fetchHomeworkTracker();
                          fetchStudentBehavior();
                          fetchFeeCollection();
                          fetchReportCardAllData(true);
                        }}
                        isRefreshing={loadingHomework || loadingHwTracker || loadingBehavior || loadingFees}
                        onOpenAppQrModal={() => setParentAppQrModalOpen(true)}
                        license={license}
                        counts={{
                          homeworkCount: parentHomework.length,
                          incompleteTrackerCount: trackerStats.incompleted,
                          feeLabel: parentFeeLabel,
                          noticesCount: schoolNotices.length,
                          gatePassBadge: (() => {
                            const sid = String(selectedStudent?.Student_ID || '').trim().toLowerCase();
                            const act = gatePassesList.filter(
                              (g) => String(g.studentId || '').trim().toLowerCase() === sid && (g.status === 'Approved' || g.status === 'Pending')
                            ).length;
                            return act > 0 ? `${act} Active` : 'OTP';
                          })(),
                        }}
                      />

                      {/* Single Left-Wall Menu Trigger + Active Context Bar */}
                      <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] rounded-2xl shadow-md border-2 border-[#bfdbfe] pr-3 py-1.5 pl-0">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <button
                            type="button"
                            id="parent-left-wall-trigger"
                            onClick={() => setIsParentMenuOpen(true)}
                            className="-ml-4 sm:-ml-6 lg:-ml-8 pl-4 sm:pl-5 pr-3.5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-black text-xs sm:text-sm rounded-r-xl rounded-l-none flex items-center gap-2 shadow-md border border-l-0 border-amber-400/50 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                            title={currentLang === 'en' ? 'Open Parent Menu' : 'अभिभावक मेन्यू खोलें'}
                          >
                            <i className="fa-solid fa-ellipsis-vertical text-sm" aria-hidden="true"></i>
                            <span>{currentLang === 'en' ? 'Menu' : 'मेनू'}</span>
                          </button>

                          {parentActiveSection !== 'overview' && (
                            <button
                              type="button"
                              onClick={() => handleSelectParentSection('overview')}
                              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                              title={currentLang === 'en' ? 'Back to Home Page (4 Cards)' : 'होम पेज (4 कार्ड्स) पर वापस जाएं'}
                            >
                              <i className="fa-solid fa-arrow-left text-[11px]" aria-hidden="true"></i>
                              <span>{currentLang === 'en' ? 'Home' : 'होम पेज'}</span>
                            </button>
                          )}

                          <div className="flex items-center gap-2 min-w-0 pl-1.5 border-l border-slate-200">
                            {parentActiveSection === 'overview' ? (
                              <h2 className="text-xs sm:text-sm font-bold text-slate-900 truncate flex items-center gap-1.5">
                                <i className="fa-solid fa-house text-[#0c2340]" aria-hidden="true"></i>
                                <span>
                                  {currentLang === 'en'
                                    ? 'Parent Home (4 Cards)'
                                    : 'अभिभावक होम पेज (Parent Home)'}
                                </span>
                              </h2>
                            ) : (
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-xs sm:text-sm text-slate-900 font-bold truncate flex items-center gap-1.5">
                                  {activeParentMeta && (
                                    <i
                                      className={`${activeParentMeta.iconClass} ${activeParentMeta.accentText}`}
                                      aria-hidden="true"
                                    ></i>
                                  )}
                                  <span className="truncate">
                                    {activeParentMeta
                                      ? currentLang === 'en'
                                        ? activeParentMeta.titleEn
                                        : activeParentMeta.titleHi
                                      : parentActiveSection}
                                  </span>
                                </span>
                                {activeParentBadge && (
                                  <span className="text-xs font-bold text-[#0c2340] tabular-nums whitespace-nowrap shrink-0">
                                    · {activeParentBadge}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {selectedStudent && (
                            <button
                              type="button"
                              onClick={() => setPreviewQRStudent(selectedStudent)}
                              className="px-2.5 sm:px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-xl text-xs font-black flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              title={currentLang === 'en' ? 'View student QR code pass' : 'छात्र QR कोड पास देखें'}
                            >
                              <i className="fa-solid fa-qrcode text-xs" aria-hidden="true"></i>
                              <span className="hidden sm:inline">{currentLang === 'en' ? 'QR Pass' : 'QR पास'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              fetchHomework();
                              fetchHomeworkTracker();
                              fetchStudentBehavior();
                              fetchFeeCollection();
                              fetchReportCardAllData(true);
                            }}
                            disabled={loadingHomework || loadingHwTracker || loadingBehavior || loadingFees}
                            className="px-2.5 sm:px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                            title={currentLang === 'en' ? 'Refresh data from Google Sheets' : 'Google Sheets से डेटा रिफ्रेश करें'}
                          >
                            <i
                              className={`fa-solid fa-rotate-right text-xs ${
                                loadingHomework || loadingHwTracker || loadingBehavior || loadingFees ? 'fa-spin' : ''
                              }`}
                              aria-hidden="true"
                            ></i>
                            <span className="hidden sm:inline">{t.refreshData}</span>
                          </button>
                        </div>
                      </div>
                    </>
                  );
                })()}

                {/* SIBLINGS / MULTI-CHILD SELECTION TOOLBAR (Compact switcher accessible in all views) */}
                {parentChildren.length > 1 && (
                  <div className="bg-slate-50 border border-slate-200/90 rounded-2xl p-3 sm:p-3.5 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mr-1">
                        <i className="fa-solid fa-users text-[#0c2340]"></i>
                        <span>{currentLang === 'en' ? 'Select Child:' : 'बच्चा चुनें:'}</span>
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {parentChildren.map((child) => {
                          const isCurrent = selectedStudent && selectedStudent.Student_ID === child.Student_ID;
                          const childPhoto = getStudentPhoto(child);
                          const childBal = getStudentBalance(child);
                          return (
                            <button
                              key={child.Student_ID}
                              type="button"
                              onClick={() => setSelectedStudent(child)}
                              className={`group inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                                isCurrent
                                  ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs ring-2 ring-amber-400/40'
                                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100 hover:border-slate-300'
                              }`}
                            >
                              <StudentAvatar student={child} photoUrl={childPhoto} size="xs" />
                              <span className="font-extrabold">{child.Student_Name}</span>
                              {childBal > 0 ? (
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-0.2 rounded ${
                                    isCurrent ? 'bg-rose-500/30 text-rose-200' : 'bg-rose-50 text-rose-700 border border-rose-200'
                                  }`}
                                >
                                  ₹{childBal} {currentLang === 'en' ? 'Due' : 'बाकी'}
                                </span>
                              ) : childBal < 0 ? (
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-0.2 rounded ${
                                    isCurrent ? 'bg-purple-500/30 text-purple-200' : 'bg-purple-50 text-purple-700 border border-purple-200'
                                  }`}
                                >
                                  -₹{Math.abs(childBal)} {currentLang === 'en' ? 'Adv' : 'अग्रिम'}
                                </span>
                              ) : null}
                              {isCurrent && (
                                <i className="fa-solid fa-circle-check text-[11px] text-amber-300"></i>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setManualLinkOpen(!manualLinkOpen);
                        setManualLinkError(null);
                        setManualLinkSuccess(null);
                      }}
                      className="text-[11px] font-semibold px-2.5 py-1 text-slate-600 hover:text-blue-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <i className={`fa-solid ${manualLinkOpen ? 'fa-xmark text-rose-500' : 'fa-user-plus text-blue-900'}`}></i>
                      <span>
                        {manualLinkOpen
                          ? currentLang === 'en'
                            ? 'Close'
                            : 'बंद करें'
                          : currentLang === 'en'
                          ? '+ Add Child'
                          : '+ दूसरा बच्चा जोड़ें'}
                      </span>
                    </button>
                  </div>
                )}

                {/* Sibling Manual Link Drawer if opened */}
                {manualLinkOpen && (
                  <div className="bg-blue-50/70 border border-blue-200/80 rounded-2xl p-4 text-slate-800 shadow-2xs animate-fadeIn">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <i className="fa-solid fa-user-plus text-blue-900 text-sm"></i>
                        <h5 className="text-xs font-bold text-blue-950">
                          {currentLang === 'en' ? 'Link Another Child in Family' : 'परिवार में दूसरा बच्चा लिंक करें'}
                        </h5>
                      </div>
                      <button
                        type="button"
                        onClick={() => setManualLinkOpen(false)}
                        className="text-slate-400 hover:text-slate-700 text-xs"
                      >
                        ✕
                      </button>
                    </div>
                    <form onSubmit={handleLinkSibling} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        value={manualLinkInput}
                        onChange={(e) => setManualLinkInput(e.target.value)}
                        placeholder={
                          currentLang === 'en'
                            ? 'Enter sibling Student ID (e.g. dfe3be96), Admission No, or Mobile...'
                            : 'दूसरे बच्चे का Student ID (उदा. dfe3be96), प्रवेश संख्या, या मोबाइल नंबर...'
                        }
                        className="flex-1 px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-800 placeholder-slate-400 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-700 outline-none"
                      />
                      <button
                        type="submit"
                        className="px-4 py-2 bg-[#0c2340] hover:bg-[#153a66] text-amber-300 text-xs font-bold rounded-xl transition-colors cursor-pointer shrink-0"
                      >
                        {currentLang === 'en' ? 'Link Child' : 'बच्चा जोड़ें'}
                      </button>
                    </form>
                    {manualLinkError && (
                      <p className="text-xs text-rose-600 mt-2 flex items-center gap-1">
                        <i className="fa-solid fa-circle-exclamation"></i>
                        {manualLinkError}
                      </p>
                    )}
                    {manualLinkSuccess && (
                      <p className="text-xs text-emerald-700 mt-2 flex items-center gap-1">
                        <i className="fa-solid fa-circle-check"></i>
                        {manualLinkSuccess}
                      </p>
                    )}
                  </div>
                )}

                {/* PARENT FEE PROMISE DUE REMINDER BANNER (Shown automatically on/after promised date) */}
                {parentDueFeePromises.length > 0 && (
                  <div className="space-y-2 animate-fadeIn">
                    {parentDueFeePromises.map((item) => {
                      const isOverdue = item.state === 'overdue';
                      return (
                        <div
                          key={item.promise.id}
                          className={`rounded-2xl border-2 p-3.5 sm:p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                            isOverdue
                              ? 'bg-gradient-to-r from-rose-50 via-white to-amber-50 border-rose-300'
                              : 'bg-gradient-to-r from-amber-50 via-white to-emerald-50 border-amber-300'
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <div
                              className={`w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0 shadow-xs ${
                                isOverdue ? 'bg-rose-600' : 'bg-amber-600'
                              }`}
                            >
                              <i className="fa-solid fa-bell"></i>
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`text-[10px] font-black px-2 py-0.5 rounded-full uppercase ${
                                    isOverdue ? 'bg-rose-600 text-white' : 'bg-amber-600 text-white'
                                  }`}
                                >
                                  {isOverdue
                                    ? currentLang === 'en'
                                      ? 'Promise Date Passed'
                                      : 'फीस वादा तिथि बीत गई'
                                    : currentLang === 'en'
                                    ? 'Fee Promise Due Today'
                                    : 'आज फीस वादे की तिथि है'}
                                </span>
                                <span className="text-xs sm:text-sm font-black text-slate-900">
                                  {item.student.Student_Name} ({currentLang === 'en' ? 'Class' : 'कक्षा'} {getClassName(item.student.Class)})
                                </span>
                              </div>
                              <p className="text-xs text-slate-700 mt-1 leading-relaxed">
                                {currentLang === 'en' ? (
                                  <>
                                    You promised to pay{' '}
                                    <strong className="text-indigo-900">
                                      ₹{Number(item.promise.promisedAmount || 0).toLocaleString('en-IN')}
                                    </strong>{' '}
                                    on <strong>{formatPromiseDateDisplay(item.promise.promisedDate)}</strong> (Total Due:{' '}
                                    <strong className="text-rose-700">
                                      ₹{Number(item.currentDue || 0).toLocaleString('en-IN')}
                                    </strong>
                                    ). Pay full or partial amount now at your convenience.
                                  </>
                                ) : (
                                  <>
                                    आपने <strong>{formatPromiseDateDisplay(item.promise.promisedDate)}</strong> को{' '}
                                    <strong className="text-indigo-900">
                                      ₹{Number(item.promise.promisedAmount || 0).toLocaleString('en-IN')}
                                    </strong>{' '}
                                    जमा करने का वादा किया था (कुल बकाया:{' '}
                                    <strong className="text-rose-700">
                                      ₹{Number(item.currentDue || 0).toLocaleString('en-IN')}
                                    </strong>
                                    )। अपनी सुविधा अनुसार पूरा या आंशिक भुगतान अभी करें।
                                  </>
                                )}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setSelectedStudent(item.student);
                              handleSelectParentSection('fees');
                              setUpiPrefillState((prev) => ({
                                amount: item.promise.promisedAmount,
                                epoch: prev.epoch + 1,
                              }));
                              setTimeout(() => {
                                document
                                  .getElementById('parent-upi-fee-anchor')
                                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                              }, 120);
                            }}
                            className={`px-4 py-2.5 rounded-xl text-xs font-black text-white shadow-xs transition-colors cursor-pointer shrink-0 inline-flex items-center justify-center gap-2 ${
                              isOverdue
                                ? 'bg-rose-600 hover:bg-rose-700'
                                : 'bg-emerald-600 hover:bg-emerald-700'
                            }`}
                          >
                            <i className="fa-solid fa-qrcode"></i>
                            <span>
                              {currentLang === 'en'
                                ? `Pay ₹${Number(item.promise.promisedAmount || 0).toLocaleString('en-IN')} via UPI Now`
                                : `अभी ₹${Number(item.promise.promisedAmount || 0).toLocaleString('en-IN')} UPI से भरें`}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* PARENT HOME PAGE: HIDES COMPLETELY WHENEVER ANY MODULE IS SELECTED */}
                {parentActiveSection === 'overview' && (
                  <div className="space-y-4 animate-fadeIn">
                    {/* COMBINED MULTI-CHILD FAMILY FEE SUMMARY CARD */}
                    {parentChildren.length > 1 && parentFamilyFeeSummary && (
                      <div
                        className={`relative overflow-hidden rounded-2xl border p-3 sm:p-3.5 shadow-2xs transition-all duration-500 ${
                          parentFamilyFeeSummary.totalDue > 0
                            ? 'bg-gradient-to-r from-amber-50/90 via-white to-rose-50/70 border-amber-200/90'
                            : 'bg-gradient-to-r from-emerald-50/90 via-white to-teal-50/60 border-emerald-200/90'
                        } ${familyFeeSettlement.justSettled && parentFamilyFeeSummary.totalDue === 0 ? 'animate-fee-card-settle ring-2 ring-emerald-400/70' : ''}`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs shrink-0 ${
                                  parentFamilyFeeSummary.totalDue > 0
                                    ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                    : 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                                }`}
                              >
                                <i className="fa-solid fa-coins"></i>
                              </span>
                              <span className="text-xs sm:text-sm font-extrabold text-slate-900">
                                {currentLang === 'en'
                                  ? `Family Combined Fee (${parentFamilyFeeSummary.members.length} Children)`
                                  : `परिवार की कुल संयुक्त फ़ीस (${parentFamilyFeeSummary.members.length} बच्चे)`}
                              </span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                  parentFamilyFeeSummary.totalDue > 0
                                    ? 'bg-rose-100 text-rose-800 border-rose-200'
                                    : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                }`}
                              >
                                {parentFamilyFeeSummary.totalDue > 0
                                  ? currentLang === 'en'
                                    ? 'Due Active'
                                    : 'कुल बकाया सक्रिय'
                                  : currentLang === 'en'
                                  ? 'All Fees Paid ✓'
                                  : 'सभी बच्चों की फ़ीस जमा ✓'}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {parentFamilyFeeSummary.members.map((m) => {
                                const isSelectedChild = selectedStudent?.Student_ID === m.student.Student_ID;
                                const isExemptChild = isStudentFeeExempt(m.student);
                                return (
                                  <button
                                    key={m.student.Student_ID}
                                    type="button"
                                    onClick={() => setSelectedStudent(m.student)}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                                      isSelectedChild
                                        ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                                        : 'bg-white/90 text-slate-700 border-slate-200 hover:bg-slate-100'
                                    }`}
                                  >
                                    <span className="truncate max-w-[120px]">{m.student.Student_Name}:</span>
                                    <span
                                      className={`font-black tabular-nums ${
                                        m.dueAmount > 0
                                          ? isSelectedChild
                                            ? 'text-amber-300'
                                            : 'text-rose-700'
                                          : isSelectedChild
                                          ? 'text-emerald-300'
                                          : 'text-emerald-700'
                                      }`}
                                    >
                                      {m.dueAmount > 0
                                        ? `₹${m.dueAmount.toLocaleString('en-IN')}`
                                        : m.advanceAmount > 0
                                        ? `-₹${m.advanceAmount.toLocaleString('en-IN')} ${currentLang === 'en' ? 'Adv' : 'अग्रिम'}`
                                        : isExemptChild
                                        ? currentLang === 'en'
                                          ? '₹0 (Waived ✓)'
                                          : '₹0 (माफ ✓)'
                                        : '₹0 ✓'}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-amber-200/60 shrink-0">
                            <div className="sm:text-right">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                {parentFamilyFeeSummary.totalDue > 0
                                  ? currentLang === 'en'
                                    ? `Total Due (${parentFamilyFeeSummary.members.length} Kids)`
                                    : `कुल बाकी (${parentFamilyFeeSummary.members.length} बच्चे)`
                                  : currentLang === 'en'
                                  ? 'Combined Status'
                                  : 'संयुक्त स्थिति'}
                              </div>
                              <div
                                className={`text-lg sm:text-xl font-black tabular-nums leading-tight ${
                                  parentFamilyFeeSummary.totalDue > 0 ? 'text-rose-700' : 'text-emerald-700'
                                } ${familyFeeSettlement.justSettled ? 'animate-fee-text-settle' : ''}`}
                              >
                                {familyFeeSettlement.justSettled && familyFeeSettlement.isCountingDown
                                  ? `₹${familyFeeSettlement.displayAmount.toLocaleString('en-IN')}`
                                  : parentFamilyFeeSummary.totalDue > 0
                                  ? `₹${parentFamilyFeeSummary.totalDue.toLocaleString('en-IN')}`
                                  : currentLang === 'en'
                                  ? '₹0 Paid ✓'
                                  : '₹0 जमा ✓'}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleSelectParentSection('fees')}
                              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all shadow-xs active:scale-95 cursor-pointer flex items-center gap-1.5 ${
                                parentFamilyFeeSummary.totalDue > 0
                                  ? 'bg-[#0c2340] hover:bg-blue-950 text-amber-300'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              }`}
                            >
                              <span>
                                {parentFamilyFeeSummary.totalDue > 0
                                  ? currentLang === 'en'
                                    ? 'Pay / View Fees'
                                    : 'फ़ीस देखें / भरें'
                                  : currentLang === 'en'
                                  ? 'View Receipts'
                                  : 'रसीदें देखें'}
                              </span>
                              <i className="fa-solid fa-arrow-right text-[10px]"></i>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* DAILY ACTIVITY GREETING CARD (Clean & Focused — no duplicate QR/status badges) */}
                    {selectedStudent && (
                      <div className="bg-[#0c2340] bg-[linear-gradient(135deg,#0c2340_0%,#10316b_50%,#0c2340_100%)] rounded-2xl p-4 sm:p-5 text-white shadow-lg border border-blue-900/60 relative overflow-hidden">
                        <div className="absolute top-0 right-0 w-48 h-48 bg-amber-400/10 rounded-full blur-2xl pointer-events-none -mr-10 -mt-10"></div>

                        <div className="relative z-10 space-y-3">
                          <div className="flex items-center gap-3 pb-3 border-b border-white/10">
                            <div className="relative shrink-0">
                              <StudentAvatar
                                student={selectedStudent}
                                photoUrl={getStudentPhoto(selectedStudent)}
                                size="md"
                                showUploadBtn={true}
                                onUpload={() => handleTriggerPhotoUpload(selectedStudent.Student_ID)}
                              />
                            </div>
                            <div>
                              <h3 className="text-base sm:text-lg font-black text-amber-300">
                                {currentLang === 'en'
                                  ? `Assalamualaikum, Respected Parent of ${selectedStudent.Student_Name}! 🌸`
                                  : `Assalamualaikum, ${selectedStudent.Student_Name} के सम्माननीय अभिभावक! 🌸`}
                              </h3>
                              <p className="text-[11px] text-slate-300 mt-0.5">
                                {schoolCfg.schoolDisplayName} • {currentLang === 'en' ? 'Roll No' : 'रोल नंबर'}:{' '}
                                {selectedStudent.Roll_Number || '1'} •{' '}
                                {currentLang === 'en' ? 'Daily Progress Summary' : 'दैनिक प्रगति सार'}
                              </p>
                            </div>
                          </div>

                          <div className="bg-black/25 rounded-xl p-3.5 border border-white/10 backdrop-blur-xs">
                            <p className="text-xs sm:text-sm text-slate-100 leading-relaxed font-medium">
                              {aiGreeting ||
                                (currentLang === 'en'
                                  ? "Loading student's daily activity..."
                                  : 'बच्चे की दैनिक गतिविधि लोड हो रही है...')}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* School Emergency Broadcast Banner (Hidden once seen/heard) */}
                    {seenAnnouncementTick >= 0 &&
                      (() => {
                        const emerg = schoolNotices.find(
                          (n) => (n.isEmergency || n.category === 'emergency') && !isAnnouncementSeen(n)
                        );
                        if (!emerg) return null;
                        return (
                          <div className="p-4 sm:p-5 bg-gradient-to-r from-blue-800 via-indigo-700 to-blue-900 text-white rounded-2xl shadow-xl border-2 border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-fadeIn">
                            <div className="flex items-start gap-3.5">
                              <div className="w-12 h-12 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center text-2xl font-black shrink-0 shadow-md">
                                <i className="fa-solid fa-bullhorn text-blue-950"></i>
                              </div>
                              <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 shadow-2xs">
                                    📢 {currentLang === 'en' ? 'School Announcement' : 'स्कूल उद्घोषणा प्रसारण'}
                                  </span>
                                  <span className="text-xs text-amber-200 font-bold">
                                    {currentLang === 'en' ? 'Date:' : 'दिनांक:'} {emerg.date}
                                  </span>
                                </div>
                                <h4 className="text-sm sm:text-base font-black text-white mt-1 leading-snug">
                                  {emerg.title}
                                </h4>
                                <p className="text-xs text-blue-100 line-clamp-2 mt-1 font-medium">
                                  {emerg.description}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-col sm:items-end gap-1.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-blue-500/50 justify-end">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    playAnnouncementPreview(emerg.title, true, 'hi', () => {
                                      markAnnouncementSeen(emerg);
                                    });
                                  }}
                                  className="px-3 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black rounded-xl text-xs flex items-center gap-1.5 shadow-md cursor-pointer transition-transform active:scale-95"
                                  title={currentLang === 'en' ? 'Listen announcement in Hindi' : 'हिंदी में घोषणा सुनें'}
                                >
                                  <i className="fa-solid fa-volume-high text-blue-900 text-sm"></i>
                                  <span>📢 {currentLang === 'en' ? 'Listen (Hindi)' : 'सुनें (Hindi)'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    playAnnouncementPreview(emerg.title, true, 'en', () => {
                                      markAnnouncementSeen(emerg);
                                    });
                                  }}
                                  className="px-2.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-xs flex items-center gap-1 shadow-md cursor-pointer transition-transform active:scale-95"
                                  title="Listen announcement in English"
                                >
                                  <i className="fa-solid fa-language text-xs"></i>
                                  <span>English</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    markAnnouncementSeen(emerg);
                                    handleSelectParentSection('notices');
                                  }}
                                  className="px-3.5 py-2 bg-white hover:bg-amber-100 text-blue-950 font-black rounded-xl text-xs flex items-center gap-1 shadow-md cursor-pointer transition-transform active:scale-95"
                                >
                                  <span>{currentLang === 'en' ? 'Full Notice →' : 'पूरी सूचना →'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => markAnnouncementSeen(emerg)}
                                  className="px-2.5 py-2 bg-emerald-500 hover:bg-emerald-600 text-white font-black rounded-xl text-xs flex items-center gap-1 shadow-md cursor-pointer transition-transform active:scale-95"
                                  title={currentLang === 'en' ? 'Mark as seen' : 'देख व सुन लिया — दोबारा न दिखाएं'}
                                >
                                  <span>✓ {currentLang === 'en' ? 'Got It' : 'देख लिया'}</span>
                                </button>
                              </div>
                              {isIOSDevice && (
                                <span className="text-[10px] text-amber-200 font-medium">
                                  💡 iPhone:{' '}
                                  {currentLang === 'en'
                                    ? 'Keep Silent Switch off & raise Volume for audio'
                                    : 'आवाज़ हेतु Silent Switch बंद रखें व Volume बढ़ाएं'}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })()}

                    {/* STRICTLY 4 MAIN INTERACTIVE CARDS ON PARENT HOME */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                      {/* CARD 1: HOMEWORK */}
                      <button
                        id="parent-tab-daily-hw"
                        type="button"
                        onClick={() => handleSelectParentSection('homework')}
                        className="p-4 rounded-2xl border text-left transition-all cursor-pointer relative overflow-hidden flex flex-col justify-between group bg-white hover:bg-slate-50 text-slate-800 border-slate-200 shadow-xs hover:border-slate-300 active:scale-[0.98]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0 transition-transform group-hover:scale-105 bg-blue-100 text-blue-900">
                            <i className="fa-solid fa-book-open"></i>
                          </div>
                          <span className="text-[10px] sm:text-xs font-black px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-900 border border-blue-200 tabular-nums">
                            {currentLang === 'en' ? `${parentHomework.length} Subjects` : `${parentHomework.length} विषय`}
                          </span>
                        </div>

                        <div className="mt-3">
                          <div className="text-xs sm:text-sm font-black flex items-center justify-between">
                            <span>{currentLang === 'en' ? "1. Today's Homework" : '1. आज का होमवर्क'}</span>
                            <i className="fa-solid fa-chevron-right text-xs text-slate-300 group-hover:text-slate-500"></i>
                          </div>
                          <div className="text-[11px] mt-0.5 text-slate-500">
                            {currentLang === 'en' ? 'View homework & photos' : 'गृहकार्य व फ़ोटो देखें'}
                          </div>
                        </div>
                      </button>

                      {/* CARD 2: TRACKER */}
                      <button
                        id="parent-tab-hw-tracker"
                        type="button"
                        onClick={() => handleSelectParentSection('tracker')}
                        className="p-4 rounded-2xl border text-left transition-all cursor-pointer relative overflow-hidden flex flex-col justify-between group bg-white hover:bg-slate-50 text-slate-800 border-slate-200 shadow-xs hover:border-slate-300 active:scale-[0.98]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0 transition-transform group-hover:scale-105 bg-emerald-100 text-emerald-900">
                            <i className="fa-solid fa-list-check"></i>
                          </div>
                          <span
                            className={`text-[10px] sm:text-xs font-black px-2.5 py-0.5 rounded-full tabular-nums ${
                              trackerStats.incompleted > 0
                                ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            }`}
                          >
                            {trackerStats.incompleted > 0
                              ? currentLang === 'en'
                                ? `${trackerStats.incompleted} Incomplete`
                                : `${trackerStats.incompleted} अधूरा`
                              : currentLang === 'en'
                              ? 'All Completed ✓'
                              : 'सब पूरा ✓'}
                          </span>
                        </div>

                        <div className="mt-3">
                          <div className="text-xs sm:text-sm font-black flex items-center justify-between">
                            <span>{currentLang === 'en' ? '2. Homework Tracker' : '2. काम पूरा या अधूरा'}</span>
                            <i className="fa-solid fa-chevron-right text-xs text-slate-300 group-hover:text-slate-500"></i>
                          </div>
                          <div className="text-[11px] mt-0.5 text-slate-500">
                            {currentLang === 'en' ? 'Check completion status' : 'होमवर्क स्थिति जांचें'}
                          </div>
                        </div>
                      </button>

                      {/* CARD 3: FEES */}
                      {(() => {
                        const parentFeesLocked = !isModuleEnabled(license, 'fees');
                        return (
                      <button
                        id="parent-tab-fees"
                        type="button"
                        onClick={() => handleSelectParentSection('fees')}
                        className={`p-4 rounded-2xl border text-left transition-all duration-500 cursor-pointer relative overflow-hidden flex flex-col justify-between group shadow-xs active:scale-[0.98] ${
                          parentFeesLocked
                            ? 'bg-slate-50 hover:bg-amber-50/40 text-slate-700 border-slate-200 hover:border-amber-300'
                            : studentFeeSettlement.justSettled && !studentFeeSummary.hasDues
                            ? 'bg-emerald-50/70 border-emerald-400 text-slate-900 animate-fee-card-settle'
                            : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0 transition-transform group-hover:scale-105 ${
                              parentFeesLocked ? 'bg-slate-200 text-slate-600' : 'bg-amber-100 text-amber-900'
                            }`}
                          >
                            <i className={parentFeesLocked ? 'fa-solid fa-lock' : 'fa-solid fa-indian-rupee-sign'}></i>
                          </div>
                          {parentFeesLocked ? (
                            <span className="text-[10px] sm:text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                              🔒 Pro
                            </span>
                          ) : (
                          <span
                            key={studentFeeSettlement.justSettled ? `ov-settled-${studentFeeSettlement.settlementEpoch}` : 'ov-status'}
                            className={`text-[10px] sm:text-xs font-black px-2.5 py-0.5 rounded-full transition-colors duration-500 tabular-nums ${
                              studentFeeSummary.hasDues
                                ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                : studentFeeSummary.isAdvance
                                ? 'bg-purple-100 text-purple-800 border border-purple-200'
                                : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            } ${studentFeeSettlement.justSettled ? 'animate-fee-badge-pop' : ''}`}
                          >
                            {studentFeeSettlement.justSettled && studentFeeSettlement.isCountingDown
                              ? `₹${studentFeeSettlement.displayAmount.toLocaleString('en-IN')}`
                              : studentFeeSummary.hasDues
                              ? currentLang === 'en'
                                ? `Due ₹${studentFeeSummary.balance.toLocaleString('en-IN')}`
                                : `बकाया ₹${studentFeeSummary.balance.toLocaleString('en-IN')}`
                              : studentFeeSummary.isAdvance
                              ? currentLang === 'en'
                                ? `Advance -₹${studentFeeSummary.advanceAmount.toLocaleString('en-IN')}`
                                : `अग्रिम -₹${studentFeeSummary.advanceAmount.toLocaleString('en-IN')}`
                              : currentLang === 'en'
                              ? 'Paid In Full ✓'
                              : 'पूरी जमा ✓'}
                          </span>
                          )}
                        </div>

                        <div className="mt-3">
                          <div className="text-xs sm:text-sm font-black flex items-center justify-between">
                            <span>{currentLang === 'en' ? '3. Fees & Receipts' : '3. स्कूल फीस व रसीदें'}</span>
                            <i className={`fa-solid ${parentFeesLocked ? 'fa-lock text-amber-600' : 'fa-chevron-right text-slate-300 group-hover:text-slate-500'} text-xs`}></i>
                          </div>
                          <div
                            className={`text-[11px] mt-0.5 ${
                              !parentFeesLocked && studentFeeSettlement.justSettled && !studentFeeSummary.hasDues
                                ? 'text-emerald-700 font-bold animate-fee-text-settle'
                                : 'text-slate-500'
                            }`}
                          >
                            {parentFeesLocked
                              ? currentLang === 'en'
                                ? 'Available in School Pro Plan'
                                : 'Pro पैकेज सक्रिय होने पर उपलब्ध'
                              : parentFamilyFeeSummary
                              ? parentFamilyFeeSummary.totalDue <= 0
                                ? currentLang === 'en'
                                  ? `Family (${parentFamilyFeeSummary.members.length} kids): All Paid ✓`
                                  : `परिवार कुल (${parentFamilyFeeSummary.members.length} बच्चे): पूरी जमा ✓`
                                : currentLang === 'en'
                                ? `Family (${parentFamilyFeeSummary.members.length} kids): Due ₹${parentFamilyFeeSummary.totalDue.toLocaleString('en-IN')}`
                                : `परिवार कुल (${parentFamilyFeeSummary.members.length} बच्चे): ₹${parentFamilyFeeSummary.totalDue.toLocaleString('en-IN')} बकाया`
                              : studentFeeSummary.hasDues
                              ? currentLang === 'en'
                                ? 'View fee breakdown'
                                : 'जमा विवरण देखें'
                              : studentFeeSummary.isAdvance
                              ? currentLang === 'en'
                                ? 'View advance receipts'
                                : 'अग्रिम जमा रसीदें देखें'
                              : currentLang === 'en'
                              ? 'All dues settled ✓'
                              : 'सभी बकाया चुकता ✓'}
                          </div>
                        </div>
                      </button>
                        );
                      })()}

                      {/* CARD 4: ATTENDANCE & CONDUCT */}
                      <button
                        id="parent-tab-daily-behavior"
                        type="button"
                        onClick={() => handleSelectParentSection('calendar')}
                        className="p-4 rounded-2xl border text-left transition-all cursor-pointer relative overflow-hidden flex flex-col justify-between group bg-white hover:bg-slate-50 text-slate-800 border-slate-200 shadow-xs hover:border-slate-300 active:scale-[0.98]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0 transition-transform group-hover:scale-105 bg-emerald-100 text-emerald-900">
                            <i className="fa-solid fa-calendar-check"></i>
                          </div>
                          <span
                            className={`text-[10px] sm:text-xs font-black px-2.5 py-0.5 rounded-full ${
                              latestBehaviorRecord
                                ? latestBehaviorRecord.Is_Present
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                  : 'bg-rose-100 text-rose-800 border border-rose-200'
                                : 'bg-purple-100 text-purple-900 border border-purple-200'
                            }`}
                          >
                            {latestBehaviorRecord
                              ? latestBehaviorRecord.Is_Present
                                ? currentLang === 'en'
                                  ? 'Present Today ✓'
                                  : 'आज उपस्थित ✓'
                                : currentLang === 'en'
                                ? 'Absent ❌'
                                : 'अनुपस्थित ❌'
                              : currentLang === 'en'
                              ? 'Attendance Report'
                              : 'हाजिरी रिपोर्ट'}
                          </span>
                        </div>

                        <div className="mt-3">
                          <div className="text-xs sm:text-sm font-black flex items-center justify-between">
                            <span>{currentLang === 'en' ? '4. Attendance & Conduct' : '4. हाजिरी कैलेंडर व आचरण'}</span>
                            <i className="fa-solid fa-chevron-right text-xs text-slate-300 group-hover:text-slate-500"></i>
                          </div>
                          <div className="text-[11px] mt-0.5 text-slate-500">
                            {currentLang === 'en' ? 'Monthly calendar & grooming' : 'मासिक हाजिरी कैलेंडर, उपस्थिति व आचरण'}
                          </div>
                        </div>
                      </button>
                    </div>

                    {/* Quick Early Gate Pass + Live OTP Banner */}
                    {selectedStudent && (() => {
                      const sid = String(selectedStudent.Student_ID || '').trim().toLowerCase();
                      const livePass = gatePassesList.find(
                        (gp) => String(gp.studentId || '').trim().toLowerCase() === sid && gp.status === 'Approved'
                      );
                      const pendingPass = !livePass
                        ? gatePassesList.find(
                            (gp) => String(gp.studentId || '').trim().toLowerCase() === sid && gp.status === 'Pending'
                          )
                        : null;
                      return (
                        <button
                          type="button"
                          onClick={() => handleSelectParentSection('gatePass')}
                          className={`w-full p-3.5 sm:p-4 rounded-2xl border text-left transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                            livePass
                              ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                              : pendingPass
                              ? 'bg-amber-50 border-amber-300 text-amber-950'
                              : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-900'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-10 h-10 rounded-xl bg-[#0c2340] text-amber-300 flex items-center justify-center text-base shrink-0">
                              <i className="fa-solid fa-shield-halved" aria-hidden="true"></i>
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-extrabold truncate">
                                {livePass
                                  ? currentLang === 'en'
                                    ? `Active Gate Pass OTP: ${livePass.otpCode || 'Ready'}`
                                    : `सक्रिय गेट पास OTP: ${livePass.otpCode || 'तैयार'}`
                                  : pendingPass
                                  ? currentLang === 'en'
                                    ? `Gate Pass Request Pending (${pendingPass.id})`
                                    : `गेट पास अनुरोध प्रतीक्षारत (${pendingPass.id})`
                                  : currentLang === 'en'
                                  ? 'Early Gate Pass & Live Gate OTP'
                                  : 'अर्ली गेट पास व लाइव OTP अनुरोध'}
                              </div>
                              <div className="text-[11px] text-slate-600 truncate">
                                {livePass
                                  ? `${livePass.pickupPersonName} (${livePass.pickupRelation}) · ${currentLang === 'en' ? 'Tap to show QR & OTP at gate' : 'गेट पर QR व OTP दिखाने के लिए टैप करें'}`
                                  : currentLang === 'en'
                                  ? 'Request early child pickup securely with 6-digit OTP & QR verification'
                                  : '6-अंकीय OTP और QR कोड द्वारा बच्चे की सुरक्षित जल्दी छुट्टी के लिए अनुरोध भेजें'}
                              </div>
                            </div>
                          </div>
                          <span className="text-xs font-extrabold text-[#0c2340] shrink-0 flex items-center gap-1.5">
                            <span>{livePass ? (currentLang === 'en' ? 'Show QR & OTP' : 'QR व OTP देखें') : (currentLang === 'en' ? 'Request Pass' : 'गेट पास मांगें')}</span>
                            <i className="fa-solid fa-arrow-right text-[11px]"></i>
                          </span>
                        </button>
                      );
                    })()}
                  </div>
                )}

                {/* VIEW 1: DAILY HOMEWORK (Strictly Child's Class & Last 3 Days) */}
                {parentActiveSection === 'homework' && (
                  <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-6 space-y-4">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-lg font-bold text-[#0c2340] flex items-center gap-2">
                            <i className="fa-solid fa-book-open text-amber-500"></i>
                            {currentLang === 'en' ? 'Classwork & Homework Assignments' : 'दैनिक कक्षा-कार्य एवं गृहकार्य (Homework)'}
                          </h4>
                          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-900 border border-blue-200">
                            {currentLang === 'en' ? 'Roll No:' : 'रोल नंबर:'} {selectedStudent?.Roll_Number || '1'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                          {hwDaysFilter === 'latest'
                            ? currentHomeworkPeriodInfo.isToday
                              ? currentLang === 'en'
                                ? `Showing today's homework (Date: ${currentHomeworkPeriodInfo.dateLabel})`
                                : `आज का गृहकार्य दिखाया जा रहा है (दिनांक: ${currentHomeworkPeriodInfo.dateLabel})`
                              : currentHomeworkPeriodInfo.dateLabel
                              ? currentLang === 'en'
                                ? `Showing previous day's homework (Date: ${currentHomeworkPeriodInfo.dateLabel})`
                                : `पिछला 1 दिन का गृहकार्य दिखाया जा रहा है (दिनांक: ${currentHomeworkPeriodInfo.dateLabel})`
                              : currentLang === 'en'
                              ? 'Latest homework for student'
                              : 'छात्र के लिए नवीनतम गृहकार्य'
                            : currentLang === 'en'
                            ? 'Complete historical homework record for student.'
                            : 'छात्र का संपूर्ण ऐतिहासिक गृहकार्य।'}
                        </p>
                      </div>

                      {/* Filter controls */}
                      <div className="flex flex-wrap items-center gap-2">
                        {/* Days Filter */}
                        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs font-semibold">
                          <button
                            type="button"
                            onClick={() => setHwDaysFilter('latest')}
                            className={`px-3 py-1 rounded-md transition-colors cursor-pointer flex items-center gap-1.5 ${
                              hwDaysFilter === 'latest'
                                ? 'bg-white text-blue-900 shadow-xs font-bold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            <i className="fa-regular fa-clock"></i>
                            <span>{currentLang === 'en' ? 'Today / Prev Day' : 'आज / पिछला दिन'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setHwDaysFilter('all')}
                            className={`px-3 py-1 rounded-md transition-colors cursor-pointer flex items-center gap-1.5 ${
                              hwDaysFilter === 'all'
                                ? 'bg-white text-blue-900 shadow-xs font-bold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            <i className="fa-solid fa-calendar-days"></i>
                            <span>{currentLang === 'en' ? 'All History' : 'संपूर्ण इतिहास'}</span>
                          </button>
                        </div>

                        {/* Target Scope Filter */}
                        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs font-semibold">
                          <button
                            type="button"
                            onClick={() => setHwFilterType('all')}
                            className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                              hwFilterType === 'all'
                                ? 'bg-white text-blue-900 shadow-xs font-bold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {currentLang === 'en' ? 'All' : 'सभी'} ({parentHomework.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setHwFilterType('class')}
                            className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                              hwFilterType === 'class'
                                ? 'bg-white text-blue-900 shadow-xs font-bold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {currentLang === 'en' ? 'Class' : 'कक्षा'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setHwFilterType('student')}
                            className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                              hwFilterType === 'student'
                                ? 'bg-white text-blue-900 shadow-xs font-bold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {currentLang === 'en' ? 'Personal' : 'व्यक्तिगत'}
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Notice bar for Today / Previous 1 day */}
                    {hwDaysFilter === 'latest' && !currentHomeworkPeriodInfo.empty && (
                      <div
                        className={`p-3 rounded-xl text-xs flex items-center justify-between gap-2 border ${
                          currentHomeworkPeriodInfo.isToday
                            ? 'bg-emerald-50 text-emerald-950 border-emerald-200'
                            : 'bg-amber-50 text-amber-950 border-amber-200'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <i
                            className={`fa-solid ${
                              currentHomeworkPeriodInfo.isToday
                                ? 'fa-circle-check text-emerald-600 text-sm'
                                : 'fa-circle-info text-amber-600 text-sm'
                            }`}
                          ></i>
                          <span>
                            <strong>
                              {currentHomeworkPeriodInfo.isToday
                                ? currentLang === 'en'
                                  ? "Today's Homework:"
                                  : 'आज का गृहकार्य:'
                                : currentLang === 'en'
                                ? "Previous Day's Homework:"
                                : 'पिछला 1 दिन का गृहकार्य:'}
                            </strong>{' '}
                            {currentLang === 'en' ? 'Date' : 'दिनांक'}{' '}
                            <strong>{currentHomeworkPeriodInfo.dateLabel}</strong> •{' '}
                            {currentLang === 'en' ? 'Roll No' : 'रोल नंबर'}{' '}
                            <strong>{selectedStudent?.Roll_Number || '1'}</strong>
                            {!currentHomeworkPeriodInfo.isToday && (
                              <span className="text-amber-800 ml-1 font-normal">
                                {currentLang === 'en'
                                  ? "(Today's new homework has not been uploaded yet)"
                                  : '(आज का नया गृहकार्य अभी अपलोड नहीं हुआ है)'}
                              </span>
                            )}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setHwDaysFilter('all')}
                          className="text-blue-900 hover:text-blue-950 font-bold underline cursor-pointer text-[11px] shrink-0"
                        >
                          {currentLang === 'en' ? 'View Full History' : 'संपूर्ण इतिहास देखें'}
                        </button>
                      </div>
                    )}

                    {/* Homework List */}
                    {loadingHomework ? (
                      <div className="py-12 text-center text-slate-500">
                        <i className="fa-solid fa-spinner fa-spin text-2xl text-blue-900 mb-2"></i>
                        <p className="text-xs">
                          {currentLang === 'en'
                            ? 'Fetching homework records from school server...'
                            : 'स्कूल सर्वर से गृहकार्य रिकॉर्ड लोड हो रहे हैं...'}
                        </p>
                      </div>
                    ) : parentHomework.length === 0 ? (
                      <div className="py-12 text-center">
                        <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-500 flex items-center justify-center text-2xl mx-auto mb-3">
                          <i className="fa-solid fa-circle-check"></i>
                        </div>
                        <h5 className="text-sm font-bold text-slate-800">
                          {hwDaysFilter === 'latest'
                            ? currentLang === 'en'
                              ? 'No Homework for Today or Previous Day'
                              : 'आज या पिछले दिन का कोई गृहकार्य नहीं है'
                            : currentLang === 'en'
                            ? 'No Homework Found'
                            : 'कोई गृहकार्य नहीं मिला'}
                        </h5>
                        <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1">
                          {hwDaysFilter === 'latest'
                            ? currentLang === 'en'
                              ? 'No homework was assigned for today or the previous day.'
                              : 'छात्र के लिए आज या पिछले 1 दिन का गृहकार्य दर्ज नहीं है।'
                            : currentLang === 'en'
                            ? 'No homework matched the selected filter.'
                            : 'चुने गए फ़िल्टर के अनुसार कोई गृहकार्य नहीं मिला।'}
                        </p>
                        {hwDaysFilter === 'latest' && (
                          <button
                            type="button"
                            onClick={() => setHwDaysFilter('all')}
                            className="mt-3 text-xs text-blue-900 font-bold underline cursor-pointer inline-flex items-center gap-1.5"
                          >
                            <i className="fa-solid fa-history"></i>
                            <span>
                              {currentLang === 'en' ? 'Check All Previous Homework' : 'पुराना संपूर्ण गृहकार्य देखें'}
                            </span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {parentHomework.map((hw, idx) => {
                          const trackerStatus = getHomeworkTrackerStatus(hw);
                          const isCompleted =
                            trackerStatus &&
                            trackerStatus.toLowerCase().includes('complete') &&
                            !trackerStatus.toLowerCase().includes('incom');
                          const isIncomplete =
                            trackerStatus &&
                            (trackerStatus.toLowerCase().includes('incom') ||
                              trackerStatus.toLowerCase().includes('pend'));

                          return (
                            <div
                              key={hw.Homework_ID || idx}
                              className="bg-slate-50 hover:bg-white rounded-xl p-4 border border-slate-200/80 hover:border-amber-400 hover:shadow-md transition-all flex flex-col justify-between"
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2 mb-2">
                                  <span
                                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${getSubjectColor(
                                      hw.Subject
                                    )}`}
                                  >
                                    {hw.Subject || 'General'}
                                  </span>
                                  <span className="text-[11px] text-slate-500 flex items-center gap-1 font-medium">
                                    <i className="fa-regular fa-calendar text-slate-400"></i>
                                    {formatDate(hw.Date)}
                                  </span>
                                </div>

                                <h5 className="text-sm font-bold text-slate-900 mb-1.5 flex items-center justify-between">
                                  <span>
                                    {hw.Subject}
                                  </span>
                                </h5>

                                <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line bg-white/80 p-2.5 rounded-lg border border-slate-200/60">
                                  {hw.Homework_Detail ||
                                    (currentLang === 'en'
                                      ? 'No detailed instructions provided.'
                                      : 'कोई विस्तृत निर्देश उपलब्ध नहीं है।')}
                                </p>

                                {/* Attached Photos & PDF Documents from Google Sheets / AppSheet */}
                                <div className="mt-3">
                                  <HomeworkMediaAttachmentList
                                    homework={hw}
                                    onOpenMedia={(media) => {
                                      setMediaZoom(1);
                                      setMediaRotation(0);
                                      setActiveMediaModal(media);
                                    }}
                                  />
                                </div>

                                {/* Tracker Status pill if matched in Homework_Tracker */}
                                {trackerStatus && (
                                  <div
                                    className={`mt-2.5 px-3 py-1.5 rounded-lg flex items-center justify-between text-xs border ${
                                      isCompleted
                                        ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                        : isIncomplete
                                        ? 'bg-rose-50 border-rose-300 text-rose-900'
                                        : 'bg-amber-50 border-amber-300 text-amber-900'
                                    }`}
                                  >
                                    <span className="flex items-center gap-1.5 font-semibold text-[11px]">
                                      <i
                                        className={`fa-solid ${
                                          isCompleted
                                            ? 'fa-circle-check text-emerald-600'
                                            : isIncomplete
                                            ? 'fa-circle-xmark text-rose-600'
                                            : 'fa-clock text-amber-600'
                                        }`}
                                      ></i>
                                      <span>
                                        {currentLang === 'en' ? 'Homework Tracker Status:' : 'होमवर्क ट्रैकर स्थिति:'}
                                      </span>
                                    </span>
                                    <span
                                      className={`text-[10px] px-2 py-0.5 rounded-md font-extrabold uppercase tracking-wide ${
                                        isCompleted
                                          ? 'bg-emerald-600 text-white'
                                          : isIncomplete
                                          ? 'bg-rose-600 text-white'
                                          : 'bg-amber-600 text-white'
                                      }`}
                                    >
                                      {trackerStatus}
                                    </span>
                                  </div>
                                )}
                              </div>

                              <div className="mt-3 pt-2.5 border-t border-slate-200/60 flex items-center justify-between text-[11px] text-slate-500">
                                <span className="flex items-center gap-1 text-slate-600">
                                  <i className="fa-solid fa-chalkboard-user text-blue-900"></i>
                                  {hw.Teacher
                                    ? `${currentLang === 'en' ? 'Teacher:' : 'शिक्षक:'} ${hw.Teacher}`
                                    : currentLang === 'en'
                                    ? 'Class Faculty'
                                    : 'कक्षा शिक्षक'}
                                </span>
                                {hw.Target_Type && (
                                  <span className="bg-slate-200/70 text-slate-700 px-2 py-0.5 rounded text-[10px] font-medium">
                                    {hw.Target_Type}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Return to Cards Button */}
                    <div className="pt-4 border-t border-slate-200 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setParentActiveSection('overview');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="px-5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                      >
                        <i className="fa-solid fa-arrow-left"></i>
                        <span>{currentLang === 'en' ? 'Back to Home Cards' : 'वापस मुख्य 4 कार्ड्स पर जाएं'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* VIEW 2: HOMEWORK TRACKER (Modeled from Google Sheet Homework_Tracker) */}
                {parentActiveSection === 'tracker' && (
                  <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-6 space-y-5">
                    {/* Tracker Header */}
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-lg font-bold text-[#0c2340] flex items-center gap-2">
                            <i className="fa-solid fa-list-check text-emerald-600"></i>
                            {currentLang === 'en' ? 'Homework Tracker' : 'होमवर्क ट्रैकर'}
                          </h4>
                          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-200">
                            {currentLang === 'en' ? 'Live Sheet Sync' : 'लाइव शीट सिंक'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                          {currentLang === 'en' ? 'Student:' : 'छात्र:'}{' '}
                          <strong className="text-slate-800">{selectedStudent.Student_Name}</strong> •{' '}
                          {currentLang === 'en' ? 'Roll No:' : 'रोल नंबर:'}{' '}
                          <strong className="text-slate-800">{selectedStudent.Roll_Number || '1'}</strong>
                        </p>
                      </div>

                      {/* Tracker Filter Controls */}
                      <div className="flex flex-wrap items-center gap-2">
                        {/* Multiple Children Quick Switcher (if family has >1 child) */}
                        {parentChildren.length > 1 && (
                          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs font-semibold">
                            <span className="text-slate-500 px-1 text-[11px] font-bold">
                              {currentLang === 'en' ? 'Child:' : 'बच्चा:'}
                            </span>
                            {parentChildren.map((child) => {
                              const isCurrent = selectedStudent && selectedStudent.Student_ID === child.Student_ID;
                              return (
                                <button
                                  key={child.Student_ID}
                                  type="button"
                                  onClick={() => setSelectedStudent(child)}
                                  className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                                    isCurrent
                                      ? 'bg-[#0c2340] text-amber-300 shadow-xs font-bold'
                                      : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  {child.Student_Name}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Status Filter */}
                        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs font-semibold">
                          <button
                            type="button"
                            onClick={() => setTrackerStatusFilter('all')}
                            className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                              trackerStatusFilter === 'all'
                                ? 'bg-white text-blue-900 shadow-xs font-bold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {currentLang === 'en' ? 'All' : 'सभी'} ({studentTrackerRecords.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setTrackerStatusFilter('completed')}
                            className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer text-emerald-700 ${
                              trackerStatusFilter === 'completed'
                                ? 'bg-white text-emerald-900 shadow-xs font-bold'
                                : 'hover:text-emerald-900'
                            }`}
                          >
                            {currentLang === 'en' ? 'Completed' : 'पूरा हुआ'} ({trackerStats.completed})
                          </button>
                          <button
                            type="button"
                            onClick={() => setTrackerStatusFilter('incompleted')}
                            className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer text-rose-700 ${
                              trackerStatusFilter === 'incompleted'
                                ? 'bg-white text-rose-900 shadow-xs font-bold'
                                : 'hover:text-rose-900'
                            }`}
                          >
                            {currentLang === 'en' ? 'Incompleted' : 'अधूरा'} ({trackerStats.incompleted})
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* KPI Stat Cards */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                        <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                          {currentLang === 'en' ? 'Total Tracked' : 'कुल जांचे गए'}
                        </div>
                        <div className="text-xl font-extrabold text-slate-800 mt-1">
                          {trackerStats.total}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {currentLang === 'en'
                            ? `Assignments logged for ${selectedStudent.Student_Name}`
                            : `${selectedStudent.Student_Name} के दर्ज असाइनमेंट`}
                        </div>
                      </div>

                      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5">
                        <div className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider flex items-center justify-between">
                          <span>{currentLang === 'en' ? 'Completed' : 'पूरा हुआ'}</span>
                          <i className="fa-solid fa-circle-check text-emerald-600"></i>
                        </div>
                        <div className="text-xl font-extrabold text-emerald-900 mt-1">
                          {trackerStats.completed}
                        </div>
                        <div className="text-[10px] text-emerald-700 mt-0.5">
                          {currentLang === 'en' ? 'Fully finished homework' : 'पूर्णतः किया गया गृहकार्य'}
                        </div>
                      </div>

                      <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5">
                        <div className="text-[11px] font-bold text-rose-700 uppercase tracking-wider flex items-center justify-between">
                          <span>{currentLang === 'en' ? 'Incompleted' : 'अधूरा'}</span>
                          <i className="fa-solid fa-circle-xmark text-rose-600"></i>
                        </div>
                        <div className="text-xl font-extrabold text-rose-900 mt-1">
                          {trackerStats.incompleted}
                        </div>
                        <div className="text-[10px] text-rose-700 mt-0.5">
                          {currentLang === 'en' ? 'Pending or incomplete' : 'बाकी या अधूरा कार्य'}
                        </div>
                      </div>

                      <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5">
                        <div className="text-[11px] font-bold text-blue-800 uppercase tracking-wider flex items-center justify-between">
                          <span>{currentLang === 'en' ? 'Completion Rate' : 'पूर्णता दर'}</span>
                          <span>{trackerStats.rate}%</span>
                        </div>
                        <div className="w-full bg-blue-200 rounded-full h-2.5 mt-2.5 overflow-hidden">
                          <div
                            className="bg-blue-900 h-2.5 rounded-full transition-all duration-500"
                            style={{ width: `${trackerStats.rate}%` }}
                          ></div>
                        </div>
                        <div className="text-[10px] text-blue-700 mt-1 font-semibold">
                          {trackerStats.rate >= 80
                            ? currentLang === 'en'
                              ? 'Excellent performance'
                              : 'उत्कृष्ट प्रदर्शन'
                            : currentLang === 'en'
                            ? 'Keep practicing'
                            : 'नियमित अभ्यास रखें'}
                        </div>
                      </div>
                    </div>

                    {/* Tracker Data Table / Cards */}
                    {loadingHwTracker ? (
                      <div className="py-12 text-center text-slate-500">
                        <i className="fa-solid fa-spinner fa-spin text-2xl text-blue-900 mb-2"></i>
                        <p className="text-xs">
                          {currentLang === 'en'
                            ? 'Fetching homework tracker records from sheet...'
                            : 'शीट से होमवर्क ट्रैकर रिकॉर्ड लोड हो रहे हैं...'}
                        </p>
                      </div>
                    ) : filteredTrackerRecords.length === 0 ? (
                      <div className="py-12 text-center bg-slate-50 rounded-xl border border-dashed border-slate-300">
                        <i className="fa-solid fa-clipboard-check text-3xl text-slate-400 mb-2"></i>
                        <h5 className="text-sm font-bold text-slate-700">
                          {currentLang === 'en' ? 'No Tracker Records Found' : 'कोई ट्रैकर रिकॉर्ड नहीं मिला'}
                        </h5>
                        <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                          {currentLang === 'en'
                            ? `No assignment completion records found for ${selectedStudent.Student_Name}. Records will automatically appear here once teachers submit progress evaluations.`
                            : `${selectedStudent.Student_Name} के लिए अभी कोई गृहकार्य जांच रिकॉर्ड उपलब्ध नहीं है। शिक्षकों द्वारा मूल्यांकन दर्ज करते ही यह स्वतः यहाँ दिखेगा।`}
                        </p>
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-slate-200 shadow-xs">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-[#0c2340] text-white uppercase text-[10px] tracking-wider font-bold">
                            <tr>
                              <th className="px-3.5 py-3">ID</th>
                              <th className="px-3.5 py-3">{currentLang === 'en' ? 'Date' : 'दिनांक'}</th>
                              <th className="px-3.5 py-3">{currentLang === 'en' ? 'Class' : 'कक्षा'}</th>
                              <th className="px-3.5 py-3">{currentLang === 'en' ? 'Student ID' : 'छात्र आईडी'}</th>
                              <th className="px-3.5 py-3">{currentLang === 'en' ? 'Subject' : 'विषय'}</th>
                              <th className="px-3.5 py-3">{currentLang === 'en' ? 'Last Homework Status' : 'पिछले होमवर्क की स्थिति'}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 bg-white">
                            {filteredTrackerRecords.map((rec, index) => {
                              const isCompleted =
                                (rec.Last_homework_Status || '').toLowerCase().includes('complete') &&
                                !(rec.Last_homework_Status || '').toLowerCase().includes('incom');
                              const isIncompleted =
                                (rec.Last_homework_Status || '').toLowerCase().includes('incom') ||
                                (rec.Last_homework_Status || '').toLowerCase().includes('pend');

                              return (
                                <tr
                                  key={rec.ID ? `${rec.ID}-${index}` : index}
                                  className="hover:bg-slate-50 transition-colors"
                                >
                                  <td className="px-3.5 py-3 font-mono font-bold text-slate-700">
                                    <span className="bg-slate-100 px-2 py-0.5 rounded text-[11px] border border-slate-200">
                                      #{rec.ID || '—'}
                                    </span>
                                  </td>
                                  <td className="px-3.5 py-3 text-slate-700 font-semibold whitespace-nowrap">
                                    <i className="fa-regular fa-calendar text-slate-400 mr-1.5"></i>
                                    {rec.Date || '—'}
                                  </td>
                                  <td className="px-3.5 py-3">
                                    <span className="font-bold text-blue-900 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 text-[11px]">
                                      {getClassName(rec.Class)}
                                    </span>
                                  </td>
                                  <td className="px-3.5 py-3 font-mono text-slate-600">
                                    {rec.Student_ID ? (
                                      <span
                                        className={`px-1.5 py-0.5 rounded ${
                                          rec.Student_ID.toLowerCase() ===
                                          (selectedStudent.Student_ID || '').toLowerCase()
                                            ? 'bg-amber-100 text-amber-900 font-bold border border-amber-300'
                                            : 'text-slate-600'
                                        }`}
                                      >
                                        {rec.Student_ID}
                                      </span>
                                    ) : (
                                      <span className="text-slate-400 italic">
                                        {currentLang === 'en' ? 'Class-wide' : 'पूरी कक्षा'}
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3.5 py-3">
                                    <span
                                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${getSubjectColor(
                                        rec.Subject
                                      )}`}
                                    >
                                      {rec.Subject || '—'}
                                    </span>
                                  </td>
                                  <td className="px-3.5 py-3 whitespace-nowrap">
                                    <span
                                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-wide border ${
                                        isCompleted
                                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                          : isIncompleted
                                          ? 'bg-rose-100 text-rose-800 border-rose-300'
                                          : 'bg-amber-100 text-amber-800 border-amber-300'
                                      }`}
                                    >
                                      <i
                                        className={`fa-solid ${
                                          isCompleted
                                            ? 'fa-circle-check text-emerald-600'
                                            : isIncompleted
                                            ? 'fa-circle-xmark text-rose-600'
                                            : 'fa-circle-dot text-amber-600'
                                        }`}
                                      ></i>
                                      <span>{rec.Last_homework_Status || 'Pending'}</span>
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Return to Cards Button */}
                    <div className="pt-4 border-t border-slate-200 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setParentActiveSection('overview');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="px-5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                      >
                        <i className="fa-solid fa-arrow-left"></i>
                        <span>{currentLang === 'en' ? 'Back to Home Cards' : 'वापस मुख्य 4 कार्ड्स पर जाएं'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* VIEW 3: DAILY BEHAVIOR & HYGIENE REPORT (Modeled from Google Sheet: Student_Behavior) */}
                {parentActiveSection === 'behavior' && (
                  <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-6 space-y-5">
                    {/* Behavior Header */}
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-lg font-bold text-[#0c2340] flex items-center gap-2">
                            <i className="fa-solid fa-clipboard-check text-purple-600"></i>
                            <span>
                              {currentLang === 'en' ? 'Daily Attendance & Behavior' : 'दैनिक हाजिरी व आचरण रिपोर्ट'}
                            </span>
                          </h4>
                          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-purple-100 text-purple-900 border border-purple-200">
                            {currentLang === 'en' ? 'School Record' : 'स्कूल रिकॉर्ड'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                          {currentLang === 'en' ? 'Student:' : 'छात्र:'}{' '}
                          <strong className="text-slate-800">{selectedStudent.Student_Name}</strong> •{' '}
                          {currentLang === 'en' ? 'Roll No:' : 'रोल नंबर:'}{' '}
                          <strong className="text-slate-800">{selectedStudent.Roll_Number || '1'}</strong>
                        </p>
                      </div>

                      {/* Filter Controls */}
                      <div className="flex flex-wrap items-center gap-2">
                        {/* Multiple Children Quick Switcher (if family has >1 child) */}
                        {parentChildren.length > 1 && (
                          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs font-semibold">
                            <span className="text-slate-500 px-1 text-[11px] font-bold">
                              {currentLang === 'en' ? 'Select Child:' : 'बच्चा चुनें:'}
                            </span>
                            {parentChildren.map((child) => {
                              const isCurrent = selectedStudent && selectedStudent.Student_ID === child.Student_ID;
                              return (
                                <button
                                  key={child.Student_ID}
                                  type="button"
                                  onClick={() => setSelectedStudent(child)}
                                  className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                                    isCurrent
                                      ? 'bg-[#0c2340] text-amber-300 shadow-xs font-bold'
                                      : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  {child.Student_Name}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Date Filter Dropdown */}
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-slate-500 font-bold hidden sm:inline">
                            {currentLang === 'en' ? 'Date:' : 'तारीख:'}
                          </span>
                          <select
                            value={behaviorFilterDate}
                            onChange={(e) => setBehaviorFilterDate(e.target.value)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white text-slate-700 outline-none font-semibold"
                          >
                            <option value="all">
                              {currentLang === 'en'
                                ? `All Dates (${behaviorAvailableDates.length} days)`
                                : `सभी तारीखें (${behaviorAvailableDates.length} दिन)`}
                            </option>
                            {behaviorAvailableDates.map((d) => (
                              <option key={d} value={d}>
                                📅 {d}
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* View Mode Toggle: Cards vs Table vs Calendar */}
                        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs font-semibold">
                          <button
                            type="button"
                            onClick={() => {
                              setParentActiveSection('calendar');
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            className="px-2.5 py-1 rounded-md transition-colors cursor-pointer flex items-center gap-1 bg-emerald-600 text-white shadow-xs font-bold hover:bg-emerald-700"
                            title={currentLang === 'en' ? 'View monthly attendance calendar' : 'मासिक उपस्थिति कैलेंडर देखें'}
                          >
                            <i className="fa-solid fa-calendar-check"></i>
                            <span>📅 {currentLang === 'en' ? 'Attendance Calendar' : 'हाजिरी कैलेंडर'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setBehaviorViewMode('cards')}
                            className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer flex items-center gap-1 ${
                              behaviorViewMode === 'cards'
                                ? 'bg-white text-purple-900 shadow-xs font-bold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                            title={currentLang === 'en' ? 'Daily Cards View' : 'दैनिक कार्ड व्यू'}
                          >
                            <i className="fa-solid fa-id-card"></i>
                            <span>{currentLang === 'en' ? 'Card View' : 'कार्ड व्यू'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setBehaviorViewMode('table')}
                            className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer flex items-center gap-1 ${
                              behaviorViewMode === 'table'
                                ? 'bg-white text-purple-900 shadow-xs font-bold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                            title={currentLang === 'en' ? 'Spreadsheet Table View' : 'टेबल व्यू'}
                          >
                            <i className="fa-solid fa-table"></i>
                            <span className="hidden sm:inline">{currentLang === 'en' ? 'Table' : 'टेबल'}</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Copied to Clipboard Notification */}
                    {copiedBehaviorReport && (
                      <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-900 text-xs font-bold flex items-center justify-between shadow-xs animate-fadeIn">
                        <div className="flex items-center gap-2">
                          <i className="fa-solid fa-circle-check text-emerald-600 text-base"></i>
                          <span>
                            {currentLang === 'en'
                              ? 'Daily report copied and WhatsApp opened!'
                              : 'दैनिक रिपोर्ट कॉपी कर ली गई है और व्हाट्सएप खुल गया है!'}
                          </span>
                        </div>
                        <span className="text-[10px] text-emerald-700 font-mono">
                          {currentLang === 'en' ? 'Ready to send' : 'भेजने को तैयार'}
                        </span>
                      </div>
                    )}

                    {/* SIMPLIFIED ATTENDANCE & HABITS SUMMARY */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {/* ATTENDANCE CARD */}
                      <div className="bg-gradient-to-br from-blue-50/90 to-indigo-50/50 border border-blue-200 rounded-2xl p-4 sm:p-5 shadow-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="text-[11px] font-bold uppercase tracking-wider text-blue-800 flex items-center gap-1.5">
                              <i className="fa-solid fa-calendar-check text-blue-600"></i>
                              <span>
                                {currentLang === 'en' ? 'Total School Attendance' : 'स्कूल में कुल उपस्थिति'}
                              </span>
                            </span>
                            <div className="text-2xl sm:text-3xl font-black text-[#0c2340] mt-1">
                              {behaviorStats.presentCount}{' '}
                              <span className="text-base sm:text-lg font-bold text-slate-500">
                                / {behaviorStats.total}{' '}
                                {currentLang === 'en' ? 'Days Present' : 'दिन उपस्थित'}
                              </span>
                            </div>
                          </div>
                          <span
                            className={`text-xs font-black px-3 py-1 rounded-full border shrink-0 ${
                              behaviorStats.total > 0 &&
                              Math.round((behaviorStats.presentCount / behaviorStats.total) * 100) >= 75
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                : 'bg-amber-100 text-amber-900 border-amber-300'
                            }`}
                          >
                            {behaviorStats.total > 0
                              ? `${Math.round((behaviorStats.presentCount / behaviorStats.total) * 100)}% ${
                                  currentLang === 'en' ? 'Attendance' : 'हाजिरी'
                                }`
                              : currentLang === 'en'
                              ? 'No Record'
                              : 'रिकॉर्ड नहीं'}
                          </span>
                        </div>

                        {/* Progress Bar */}
                        <div className="w-full bg-blue-200/70 rounded-full h-2.5 mt-3 overflow-hidden">
                          <div
                            className="bg-[#0c2340] h-2.5 rounded-full transition-all duration-500"
                            style={{
                              width: `${
                                behaviorStats.total > 0
                                  ? Math.round((behaviorStats.presentCount / behaviorStats.total) * 100)
                                  : 0
                              }%`,
                            }}
                          ></div>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-slate-600">
                            {behaviorStats.total > 0 &&
                            Math.round((behaviorStats.presentCount / behaviorStats.total) * 100) >= 75 ? (
                              <strong className="text-emerald-700">
                                🌟{' '}
                                {currentLang === 'en'
                                  ? 'Great! Attendance is above 75%.'
                                  : 'बहुत अच्छा! हाजिरी 75% से ऊपर है।'}
                              </strong>
                            ) : (
                              <strong className="text-amber-700">
                                ⚠️{' '}
                                {currentLang === 'en'
                                  ? 'Note: Minimum 75% attendance is required.'
                                  : 'ध्यान दें: न्यूनतम 75% हाजिरी आवश्यक है।'}
                              </strong>
                            )}
                          </span>
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                setParentActiveSection('calendar');
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="text-emerald-800 hover:text-emerald-950 font-black underline cursor-pointer text-xs flex items-center gap-1"
                            >
                              <i className="fa-solid fa-calendar-days"></i>
                              <span>
                                {currentLang === 'en' ? 'Open Monthly Calendar →' : 'मासिक हाजिरी कैलेंडर खोलें →'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowAttendanceChart((prev) => !prev)}
                              className="text-blue-900 hover:text-blue-700 font-bold underline cursor-pointer text-[11px]"
                            >
                              {showAttendanceChart
                                ? currentLang === 'en'
                                  ? 'Hide Chart'
                                  : 'ग्राफ छिपाएं'
                                : currentLang === 'en'
                                ? 'View 30-Day Chart'
                                : '30-दिन ग्राफ देखें'}
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* HABITS & DISCIPLINE CARD */}
                      <div className="bg-gradient-to-br from-emerald-50/90 to-teal-50/50 border border-emerald-200 rounded-2xl p-4 sm:p-5 shadow-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1.5">
                              <i className="fa-solid fa-sparkles text-emerald-600"></i>
                              <span>
                                {currentLang === 'en' ? 'Good Habits & Discipline' : 'स्वच्छता व अनुशासन'}
                              </span>
                            </span>
                            <div className="text-2xl sm:text-3xl font-black text-emerald-950 mt-1">
                              {behaviorStats.avgScore}%{' '}
                              <span className="text-base sm:text-lg font-bold text-slate-500">
                                {currentLang === 'en' ? 'Avg Score' : 'औसत स्कोर'}
                              </span>
                            </div>
                          </div>
                          <span className="text-xs font-black px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 shrink-0">
                            {behaviorStats.behaviorEvaluatedCount === 0
                              ? currentLang === 'en'
                                ? 'Pending'
                                : 'अंक शेष'
                              : behaviorStats.avgScore >= 80
                              ? currentLang === 'en'
                                ? 'Excellent'
                                : 'उत्कृष्ट'
                              : currentLang === 'en'
                              ? 'Satisfactory'
                              : 'संतोषजनक'}
                          </span>
                        </div>

                        {/* Habits Quick Chips */}
                        <div className="grid grid-cols-3 gap-2 mt-3 text-center">
                          <div className="bg-white/80 border border-emerald-200 rounded-xl p-2">
                            <div className="text-[10px] text-slate-500 font-semibold">
                              🚿 {currentLang === 'en' ? 'Daily Bath' : 'दैनिक स्नान'}
                            </div>
                            <div className="text-xs font-black text-emerald-950 mt-0.5">
                              {behaviorStats.bathedCount}/{behaviorStats.behaviorEvaluatedCount}{' '}
                              {currentLang === 'en' ? 'days' : 'दिन'}
                            </div>
                          </div>
                          <div className="bg-white/80 border border-emerald-200 rounded-xl p-2">
                            <div className="text-[10px] text-slate-500 font-semibold">
                              👔 {currentLang === 'en' ? 'Clean Uniform' : 'साफ़ वर्दी'}
                            </div>
                            <div className="text-xs font-black text-emerald-950 mt-0.5">
                              {behaviorStats.uniformCount}/{behaviorStats.behaviorEvaluatedCount}{' '}
                              {currentLang === 'en' ? 'days' : 'दिन'}
                            </div>
                          </div>
                          <div className="bg-white/80 border border-emerald-200 rounded-xl p-2">
                            <div className="text-[10px] text-slate-500 font-semibold">
                              🤝 {currentLang === 'en' ? 'Discipline' : 'अनुशासन'}
                            </div>
                            <div className="text-xs font-black text-emerald-950 mt-0.5">
                              {behaviorStats.disciplineCount}/{behaviorStats.behaviorEvaluatedCount}{' '}
                              {currentLang === 'en' ? 'days' : 'दिन'}
                            </div>
                          </div>
                        </div>

                        <div className="mt-2 text-[11px] text-emerald-800 text-center font-medium">
                          {currentLang === 'en' ? 'Clean & trimmed nails:' : 'नाखून साफ़ व कटे हुए:'}{' '}
                          <strong>
                            {behaviorStats.nailsCount}/{behaviorStats.behaviorEvaluatedCount}{' '}
                            {currentLang === 'en' ? 'days' : 'दिन'}
                          </strong>
                        </div>
                      </div>
                    </div>

                    {/* OPTIONAL COLLAPSIBLE 30-DAY ATTENDANCE TREND CHART */}
                    {showAttendanceChart && (
                      <div id="parent-attendance-trend-chart-card" className="bg-slate-50/90 border border-slate-200 rounded-2xl p-4 sm:p-5 animate-fadeIn">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-blue-600 animate-pulse"></span>
                              <h4 className="text-sm sm:text-base font-extrabold text-[#0c2340]">
                                {currentLang === 'en'
                                  ? '30-Day School Attendance Trend'
                                  : '30-दिन स्कूल हाजिरी का रुझान'}
                              </h4>
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {currentLang === 'en'
                                ? 'Daily presence & 30-day cumulative attendance rate graph'
                                : 'दैनिक उपस्थिति और 30-दिन संचयी औसत ग्राफ'}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 self-start sm:self-auto">
                            <div className="px-3 py-1 bg-blue-100 text-blue-900 border border-blue-200 rounded-lg text-xs font-bold flex items-center gap-1.5">
                              <i className="fa-solid fa-chart-line text-blue-600"></i>
                              <span>
                                {attendanceChartData.length > 0
                                  ? `${attendanceChartData[attendanceChartData.length - 1]?.attendanceRate || 0}% ${
                                      currentLang === 'en' ? 'Total Attendance' : 'कुल हाजिरी'
                                    }`
                                  : `0% ${currentLang === 'en' ? 'Attendance' : 'हाजिरी'}`}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowAttendanceChart(false)}
                              className="text-xs text-slate-500 hover:text-slate-700 underline font-bold"
                            >
                              {currentLang === 'en' ? 'Close' : 'बंद करें'}
                            </button>
                          </div>
                        </div>

                        {/* Lazy Loaded Recharts Attendance Trend Chart */}
                        <Suspense
                          fallback={
                            <div className="h-64 sm:h-72 w-full flex items-center justify-center text-slate-400 text-xs font-semibold">
                              {currentLang === 'en' ? 'Loading chart...' : 'ग्राफ़ लोड हो रहा है...'}
                            </div>
                          }
                        >
                          <StudentAttendanceChart data={attendanceChartData} />
                        </Suspense>
                      </div>
                    )}

                    {/* VIEW MODE 1: DAILY REPORT CARDS */}
                    {behaviorViewMode === 'cards' && (
                      <div className="space-y-4">
                        {filteredBehaviorRecords.length === 0 ? (
                          <div className="text-center py-12 bg-slate-50 rounded-xl border border-dashed border-slate-300">
                            <i className="fa-solid fa-clipboard-question text-3xl text-slate-300 mb-2"></i>
                            <p className="text-sm text-slate-600 font-semibold">
                              {currentLang === 'en'
                                ? `No daily reports found for ${selectedStudent.Student_Name}.`
                                : `${selectedStudent.Student_Name} के लिए कोई दैनिक रिपोर्ट नहीं मिली।`}
                            </p>
                            <p className="text-xs text-slate-400 mt-1">
                              {currentLang === 'en'
                                ? 'Daily attendance and conduct reports logged by teachers will appear here.'
                                : 'शिक्षकों द्वारा दर्ज की गई दैनिक हाजिरी व आचरण रिपोर्ट यहाँ दिखाई देगी।'}
                            </p>
                          </div>
                        ) : (
                          filteredBehaviorRecords.map((rec, index) => {
                            let points = 0;
                            if (rec.Is_Present) points++;
                            if (rec.Is_Bathed) points++;
                            if (rec.Nails_Clean) points++;
                            if (rec.Uniform_clean) points++;
                            if (rec.Discipline) points++;
                            const isFault =
                              (rec.Remark || '').toLowerCase().includes('fault') ||
                              (rec.Remark || '').toLowerCase().includes('bad');

                            return (
                              <div
                                key={rec.Behavior_ID ? `${rec.Behavior_ID}-${index}` : index}
                                className="bg-white rounded-2xl border border-slate-200 shadow-xs hover:shadow-md transition-all overflow-hidden"
                              >
                                {/* Card Header */}
                                <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="bg-[#0c2340] text-amber-300 font-bold px-3 py-1 rounded-xl text-xs flex items-center gap-1.5 shadow-2xs">
                                      <i className="fa-regular fa-calendar"></i>
                                      <span>
                                        {currentLang === 'en' ? 'Date:' : 'तारीख:'} {rec.Date}
                                      </span>
                                    </span>
                                    <span className="bg-blue-100 text-blue-900 font-bold px-2.5 py-0.5 rounded-lg text-xs border border-blue-200">
                                      {currentLang === 'en' ? 'Class' : 'कक्षा'} {getClassName(rec.Class)}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-2">
                                    {/* Attendance Status Badge */}
                                    <span
                                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black border ${
                                        rec.Is_Present
                                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                          : 'bg-rose-100 text-rose-800 border-rose-300'
                                      }`}
                                    >
                                      <i
                                        className={`fa-solid ${
                                          rec.Is_Present ? 'fa-circle-check text-emerald-600' : 'fa-circle-xmark text-rose-600'
                                        }`}
                                      ></i>
                                      <span>
                                        {rec.Is_Present
                                          ? currentLang === 'en'
                                            ? '🟢 Present at School'
                                            : '🟢 स्कूल आए थे (उपस्थित)'
                                          : currentLang === 'en'
                                          ? '🔴 Absent Today'
                                          : '🔴 स्कूल नहीं आए (अनुपस्थित)'}
                                      </span>
                                    </span>

                                    {/* Score / Status Badge */}
                                    {rec.Is_Present ? (
                                      <span className="bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs px-2.5 py-1 rounded-full flex items-center gap-1">
                                        <i className="fa-solid fa-star text-amber-500"></i>
                                        <span>
                                          {points}/5 {currentLang === 'en' ? 'Marks' : 'अंक'}
                                        </span>
                                      </span>
                                    ) : (
                                      <span className="bg-rose-100 text-rose-900 border border-rose-300 font-extrabold text-xs px-2.5 py-1 rounded-full flex items-center gap-1">
                                        <i className="fa-solid fa-user-xmark text-rose-600"></i>
                                        <span>
                                          {currentLang === 'en' ? 'Absent (Conduct N/A)' : 'अनुपस्थित (आचरण लागू नहीं)'}
                                        </span>
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {/* Card Body */}
                                <div className="p-4 sm:p-5 space-y-4">
                                  {rec.Is_Present ? (
                                    <>
                                      {/* 4 HABITS GRID - ONLY WHEN PRESENT */}
                                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                                        {/* Bathing */}
                                        <div
                                          className={`p-3 rounded-xl border flex items-center gap-2.5 ${
                                            rec.Is_Bathed
                                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                                              : 'bg-rose-50/70 border-rose-200 text-rose-950'
                                          }`}
                                        >
                                          <div
                                            className={`w-9 h-9 rounded-lg flex items-center justify-center text-base shrink-0 ${
                                              rec.Is_Bathed ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                                            }`}
                                          >
                                            <i className="fa-solid fa-shower"></i>
                                          </div>
                                          <div>
                                            <div className="text-[10px] font-semibold text-slate-500">
                                              {currentLang === 'en' ? 'Daily Bath' : 'दैनिक स्नान'}
                                            </div>
                                            <div className="text-xs font-bold mt-0.5">
                                              {rec.Is_Bathed
                                                ? currentLang === 'en'
                                                  ? '✅ Bathed & Fresh'
                                                  : '✅ नहा कर आए'
                                                : currentLang === 'en'
                                                ? '❌ Did Not Bathe'
                                                : '❌ स्नान नहीं किया'}
                                            </div>
                                          </div>
                                        </div>

                                        {/* Nails */}
                                        <div
                                          className={`p-3 rounded-xl border flex items-center gap-2.5 ${
                                            rec.Nails_Clean
                                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                                              : 'bg-rose-50/70 border-rose-200 text-rose-950'
                                          }`}
                                        >
                                          <div
                                            className={`w-9 h-9 rounded-lg flex items-center justify-center text-base shrink-0 ${
                                              rec.Nails_Clean ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                                            }`}
                                          >
                                            <i className="fa-solid fa-hand-sparkles"></i>
                                          </div>
                                          <div>
                                            <div className="text-[10px] font-semibold text-slate-500">
                                              {currentLang === 'en' ? 'Nail Hygiene' : 'नाखून की सफ़ाई'}
                                            </div>
                                            <div className="text-xs font-bold mt-0.5">
                                              {rec.Nails_Clean
                                                ? currentLang === 'en'
                                                  ? '✅ Clean & Trimmed'
                                                  : '✅ साफ़ व कटे हुए'
                                                : currentLang === 'en'
                                                ? '❌ Untrimmed / Unclean'
                                                : '❌ गंदे या बड़े नाखून'}
                                            </div>
                                          </div>
                                        </div>

                                        {/* Uniform */}
                                        <div
                                          className={`p-3 rounded-xl border flex items-center gap-2.5 ${
                                            rec.Uniform_clean
                                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                                              : 'bg-rose-50/70 border-rose-200 text-rose-950'
                                          }`}
                                        >
                                          <div
                                            className={`w-9 h-9 rounded-lg flex items-center justify-center text-base shrink-0 ${
                                              rec.Uniform_clean ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                                            }`}
                                          >
                                            <i className="fa-solid fa-shirt"></i>
                                          </div>
                                          <div>
                                            <div className="text-[10px] font-semibold text-slate-500">
                                              {currentLang === 'en' ? 'School Uniform' : 'स्कूल की वर्दी'}
                                            </div>
                                            <div className="text-xs font-bold mt-0.5">
                                              {rec.Uniform_clean
                                                ? currentLang === 'en'
                                                  ? '✅ Neat & Clean'
                                                  : '✅ साफ़-सुथरी वर्दी'
                                                : currentLang === 'en'
                                                ? '❌ Uniform Not Clean'
                                                : '❌ वर्दी साफ़ नहीं थी'}
                                            </div>
                                          </div>
                                        </div>

                                        {/* Discipline */}
                                        <div
                                          className={`p-3 rounded-xl border flex items-center gap-2.5 ${
                                            rec.Discipline
                                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                                              : 'bg-rose-50/70 border-rose-200 text-rose-950'
                                          }`}
                                        >
                                          <div
                                            className={`w-9 h-9 rounded-lg flex items-center justify-center text-base shrink-0 ${
                                              rec.Discipline ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                                            }`}
                                          >
                                            <i className="fa-solid fa-shield-heart"></i>
                                          </div>
                                          <div>
                                            <div className="text-[10px] font-semibold text-slate-500">
                                              {currentLang === 'en' ? 'Class Conduct' : 'कक्षा में आचरण'}
                                            </div>
                                            <div className="text-xs font-bold mt-0.5">
                                              {rec.Discipline
                                                ? currentLang === 'en'
                                                  ? '✅ Calm & Disciplined'
                                                  : '✅ शांत व अनुशासित'
                                                : currentLang === 'en'
                                                ? '⚠️ Needs Improvement'
                                                : '⚠️ सुधार की ज़रूरत'}
                                            </div>
                                          </div>
                                        </div>
                                      </div>

                                      {/* Teacher Remark */}
                                      <div className="p-3.5 bg-amber-50/60 rounded-xl border border-amber-200 text-xs space-y-1.5">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <span className="font-bold text-amber-950 flex items-center gap-1.5">
                                            <i className="fa-solid fa-chalkboard-user text-amber-700"></i>
                                            <span>{currentLang === 'en' ? 'Teacher Remark:' : 'शिक्षक की टिप्पणी:'}</span>
                                            <span
                                              className={`px-2 py-0.5 rounded-full font-black text-[10px] border ${
                                                isFault
                                                  ? 'bg-rose-100 text-rose-800 border-rose-300'
                                                  : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                              }`}
                                            >
                                              {isFault
                                                ? (rec.Remark && rec.Remark.toLowerCase() !== 'fault'
                                                    ? rec.Remark
                                                    : currentLang === 'en'
                                                    ? 'Needs Improvement'
                                                    : 'सुधार अपेक्षित')
                                                : (rec.Remark || (currentLang === 'en' ? 'Excellent' : 'उत्कृष्ट'))}
                                            </span>
                                          </span>
                                          <span className="text-[10px] text-amber-800 font-medium">
                                            {currentLang === 'en' ? 'Good Manners:' : 'व्यवहार शिष्टाचार:'}{' '}
                                            <strong>
                                              {rec.Good_Manners === 'Good'
                                                ? currentLang === 'en'
                                                  ? 'Good'
                                                  : 'अच्छा'
                                                : rec.Good_Manners || (currentLang === 'en' ? 'Good' : 'अच्छा')}
                                            </strong>
                                          </span>
                                        </div>

                                        <p className="text-xs text-slate-700 leading-relaxed italic pl-1 font-medium">
                                          &ldquo;{getBehaviorFeedback(rec)}&rdquo;
                                        </p>
                                      </div>
                                    </>
                                  ) : (
                                    /* WHEN ABSENT: Show informative absence box without conduct evaluation */
                                    <div className="p-4 bg-rose-50/80 rounded-xl border border-rose-200 flex items-start gap-3.5">
                                      <div className="w-11 h-11 rounded-xl bg-rose-600 text-white flex items-center justify-center text-xl shrink-0 shadow-xs">
                                        <i className="fa-solid fa-user-xmark"></i>
                                      </div>
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-center justify-between gap-2 flex-wrap">
                                          <h5 className="font-bold text-rose-950 text-sm">
                                            {currentLang === 'en'
                                              ? 'Student was Absent at School Today'
                                              : 'छात्र आज विद्यालय में अनुपस्थित था'}
                                          </h5>
                                          <span className="text-[10px] font-bold text-rose-700 bg-rose-100 px-2 py-0.5 rounded-full border border-rose-200">
                                            {currentLang === 'en' ? 'Conduct Not Evaluated' : 'आचरण मूल्यांकन लागू नहीं'}
                                          </span>
                                        </div>
                                        <p className="text-xs text-rose-800 mt-1 leading-relaxed">
                                          {currentLang === 'en'
                                            ? 'Conduct, daily hygiene, uniform, and discipline were not evaluated because the student was absent.'
                                            : 'छात्र के अनुपस्थित होने के कारण विद्यालय आचरण, दैनिक स्वच्छता, यूनिफॉर्म व कक्षा अनुशासन का मूल्यांकन नहीं किया गया है।'}
                                        </p>
                                        {rec.Remark && (
                                          <div className="mt-2.5 text-xs text-slate-800 bg-white p-2.5 rounded-lg border border-rose-200">
                                            <span className="font-bold text-slate-900">
                                              {currentLang === 'en' ? 'Teacher Remark / Reason:' : 'शिक्षक टिप्पणी / कारण:'}
                                            </span>{' '}
                                            {rec.Remark}
                                          </div>
                                        )}
                                        <div className="mt-2 text-xs text-slate-600 italic">
                                          💡 {getBehaviorFeedback(rec)}
                                        </div>
                                      </div>
                                    </div>
                                  )}

                                  {/* Evaluation Footer Note */}
                                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                                    <span className="text-[11px] text-slate-400">
                                      {schoolCfg.schoolDisplayName} • {currentLang === 'en' ? 'Daily Evaluation' : 'दैनिक मूल्यांकन'}
                                    </span>
                                    <span className="text-[11px] text-slate-400 font-medium">
                                      {currentLang === 'en' ? 'Date:' : 'दिनांक:'} {rec.Date}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}

                    {/* VIEW MODE 2: EXACT SPREADSHEET TABLE VIEW */}
                    {behaviorViewMode === 'table' && (
                      <div className="overflow-x-auto border border-slate-200 rounded-xl shadow-xs">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-[#0c2340] text-amber-300 font-bold uppercase tracking-wider text-[10px]">
                            <tr>
                              <th className="px-3 py-3">Behavior ID</th>
                              <th className="px-3 py-3">Student ID</th>
                              <th className="px-3 py-3">Date</th>
                              <th className="px-3 py-3">Class</th>
                              <th className="px-3 py-3 text-center">Is_Bathed</th>
                              <th className="px-3 py-3 text-center">Nails_Clean</th>
                              <th className="px-3 py-3 text-center">Uniform_clean</th>
                              <th className="px-3 py-3">Good_Manners</th>
                              <th className="px-3 py-3 text-center">Discipline</th>
                              <th className="px-3 py-3 text-center">Is_Present</th>
                              <th className="px-3 py-3">Remark</th>
                              <th className="px-3 py-3 text-center">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 bg-white">
                            {filteredBehaviorRecords.map((rec, index) => {
                              return (
                                <tr
                                  key={rec.Behavior_ID ? `${rec.Behavior_ID}-${index}` : index}
                                  className="hover:bg-slate-50 transition-colors"
                                >
                                  <td className="px-3 py-3 font-mono font-bold text-slate-700">
                                    <span className="bg-slate-100 px-2 py-0.5 rounded text-[11px] border border-slate-200">
                                      #{rec.Behavior_ID || '—'}
                                    </span>
                                  </td>
                                  <td className="px-3 py-3 font-mono">
                                    <span
                                      className={`px-1.5 py-0.5 rounded ${
                                        rec.Student_ID.toLowerCase() ===
                                        (selectedStudent.Student_ID || '').toLowerCase()
                                          ? 'bg-amber-100 text-amber-900 font-bold border border-amber-300'
                                          : 'text-slate-600'
                                      }`}
                                    >
                                      {rec.Student_ID}
                                    </span>
                                  </td>
                                  <td className="px-3 py-3 text-slate-800 font-semibold whitespace-nowrap">
                                    {rec.Date || '—'}
                                  </td>
                                  <td className="px-3 py-3">
                                    <span className="font-bold text-blue-900 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 text-[11px]">
                                      {getClassName(rec.Class)}
                                    </span>
                                  </td>
                                  <td className="px-3 py-3 text-center">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                                        rec.Is_Bathed
                                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                          : 'bg-rose-100 text-rose-800 border-rose-300'
                                      }`}
                                    >
                                      {rec.Is_Bathed ? 'TRUE' : 'FALSE'}
                                    </span>
                                  </td>
                                  <td className="px-3 py-3 text-center">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                                        rec.Nails_Clean
                                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                          : 'bg-rose-100 text-rose-800 border-rose-300'
                                      }`}
                                    >
                                      {rec.Nails_Clean ? 'TRUE' : 'FALSE'}
                                    </span>
                                  </td>
                                  <td className="px-3 py-3 text-center">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                                        rec.Uniform_clean
                                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                          : 'bg-rose-100 text-rose-800 border-rose-300'
                                      }`}
                                    >
                                      {rec.Uniform_clean ? 'TRUE' : 'FALSE'}
                                    </span>
                                  </td>
                                  <td className="px-3 py-3 text-slate-800 font-medium">
                                    {rec.Good_Manners || 'Good'}
                                  </td>
                                  <td className="px-3 py-3 text-center">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                                        rec.Discipline
                                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                          : 'bg-rose-100 text-rose-800 border-rose-300'
                                      }`}
                                    >
                                      {rec.Discipline ? 'TRUE' : 'FALSE'}
                                    </span>
                                  </td>
                                  <td className="px-3 py-3 text-center">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                                        rec.Is_Present
                                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                          : 'bg-rose-100 text-rose-800 border-rose-300'
                                      }`}
                                    >
                                      {rec.Is_Present ? 'TRUE' : 'FALSE'}
                                    </span>
                                  </td>
                                  <td className="px-3 py-3 font-semibold">
                                    <span
                                      className={`px-2 py-0.5 rounded text-[11px] ${
                                        (rec.Remark || '').toLowerCase().includes('fault')
                                          ? 'bg-rose-100 text-rose-800 font-bold'
                                          : 'text-slate-800'
                                      }`}
                                    >
                                      {rec.Remark || 'OK'}
                                    </span>
                                  </td>
                                  <td className="px-3 py-3 text-center whitespace-nowrap">
                                    <button
                                      type="button"
                                      onClick={() => shareBehaviorReport(rec)}
                                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[11px] font-semibold transition-colors cursor-pointer flex items-center gap-1 mx-auto"
                                    >
                                      <i className="fa-brands fa-whatsapp"></i>
                                      <span>Share</span>
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Return to Cards Button */}
                    <div className="pt-4 border-t border-slate-200 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setParentActiveSection('overview');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="px-5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                      >
                        <i className="fa-solid fa-arrow-left"></i>
                        <span>{currentLang === 'en' ? 'Back to Home Cards' : 'वापस मुख्य 4 कार्ड्स पर जाएं'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* VIEW 4: FEES & RECEIPTS (Strictly Logged-in Child's Fee Data) */}
                {parentActiveSection === 'fees' && selectedStudent && (
                  <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-6 space-y-6 animate-fadeIn">
                    {/* Header */}
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-lg font-bold text-[#0c2340] flex items-center gap-2">
                            <i className="fa-solid fa-receipt text-amber-500"></i>
                            {currentLang === 'en' ? 'School Fees & Receipts' : 'स्कूल फीस व रसीदें'}
                          </h4>
                          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-900 border border-blue-200">
                            {selectedStudent.Student_Name} ({selectedStudent.Student_ID})
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                          {currentLang === 'en'
                            ? "Student's monthly fees, total paid, and official payment receipts (Strictly Scoped Fee Records)"
                            : 'छात्र की मासिक फीस, जमा की गई राशि और आधिकारिक भुगतान रसीदें'}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => fetchFeeCollection()}
                          disabled={loadingFees}
                          className="px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <i className={`fa-solid fa-rotate-right ${loadingFees ? 'fa-spin text-blue-900' : ''}`}></i>
                          <span>{currentLang === 'en' ? 'Refresh' : 'रिफ्रेश'}</span>
                        </button>
                      </div>
                    </div>

                    {/* Multi-Child Combined Family Fee Dashboard */}
                    {parentFamilyFeeSummary && parentFamilyFeeSummary.members.length > 1 && (
                      <div className="rounded-2xl border-2 border-[#0c2340]/20 bg-gradient-to-br from-[#0c2340] via-[#122e54] to-[#173968] text-white p-4 sm:p-5 space-y-4 shadow-sm">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/15 pb-3">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center text-lg shrink-0 font-black">
                              <i className="fa-solid fa-children"></i>
                            </div>
                            <div>
                              <div className="text-sm sm:text-base font-black text-amber-300 flex items-center gap-2 flex-wrap">
                                <span>
                                  {currentLang === 'en'
                                    ? `Combined Family Fee Summary (${parentFamilyFeeSummary.members.length} Children)`
                                    : `पूरे परिवार की कुल फीस सारांश (${parentFamilyFeeSummary.members.length} बच्चे)`}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-200 flex items-center gap-2 flex-wrap">
                                <span>
                                  {currentLang === 'en' ? 'Parent:' : 'अभिभावक:'} {parentFamilyFeeSummary.fatherName}
                                </span>
                                <span>·</span>
                                <span className="font-mono">📱 {parentFamilyFeeSummary.displayMobile}</span>
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-2 sm:gap-3 text-right tabular-nums">
                            <div className="bg-white/10 rounded-xl px-2.5 py-1.5">
                              <div className="text-[10px] text-slate-300">
                                {currentLang === 'en'
                                  ? `Session Fee (till ${parentFamilyFeeSummary.currentMonth || 'Current'})`
                                  : `सत्र फीस (${parentFamilyFeeSummary.currentMonth || 'चालू माह'} तक)`}
                              </div>
                              <div className="text-xs sm:text-sm font-black text-white">
                                ₹{parentFamilyFeeSummary.totalBilled.toLocaleString('en-IN')}
                              </div>
                              <div className="text-[9px] text-slate-300 mt-0.5 truncate">
                                {currentLang === 'en' ? 'Adm' : 'प्रवेश'} ₹{parentFamilyFeeSummary.totalAdmissionFee.toLocaleString('en-IN')} +{' '}
                                {currentLang === 'en' ? 'Tuition' : 'ट्यूशन'} ₹{parentFamilyFeeSummary.totalTuitionBilled.toLocaleString('en-IN')}
                                {parentFamilyFeeSummary.totalOtherBilled > 0 ? ` + ₹${parentFamilyFeeSummary.totalOtherBilled.toLocaleString('en-IN')}` : ''}
                              </div>
                            </div>
                            <div className="bg-emerald-500/20 border border-emerald-400/30 rounded-xl px-2.5 py-1.5">
                              <div className="text-[10px] text-emerald-200">
                                {currentLang === 'en' ? 'Total Paid' : 'कुल जमा'}
                              </div>
                              <div className="text-xs sm:text-sm font-black text-emerald-300">
                                ₹{parentFamilyFeeSummary.totalPaid.toLocaleString('en-IN')}
                              </div>
                              {parentFamilyFeeSummary.totalDiscount > 0 && (
                                <div className="text-[9px] text-amber-200 mt-0.5">
                                  {currentLang === 'en' ? 'Discount:' : 'छूट:'} -₹{parentFamilyFeeSummary.totalDiscount.toLocaleString('en-IN')}
                                </div>
                              )}
                            </div>
                            <div
                              className={`rounded-xl px-2.5 py-1.5 border transition-colors duration-500 ${
                                parentFamilyFeeSummary.totalDue <= 0
                                  ? 'bg-emerald-500/25 border-emerald-300/60'
                                  : 'bg-amber-400/20 border-amber-300/40'
                              } ${familyFeeSettlement.justSettled ? 'animate-fee-card-settle' : ''}`}
                            >
                              <div
                                className={`text-[10px] ${
                                  parentFamilyFeeSummary.totalDue <= 0 ? 'text-emerald-200' : 'text-amber-200'
                                }`}
                              >
                                {parentFamilyFeeSummary.totalDue <= 0
                                  ? currentLang === 'en'
                                    ? 'Dues Cleared'
                                    : 'बकाया चुकता'
                                  : currentLang === 'en'
                                  ? `Due (till ${parentFamilyFeeSummary.currentMonth || 'Current'})`
                                  : `बकाया (${parentFamilyFeeSummary.currentMonth || 'चालू माह'} तक)`}
                              </div>
                              <div
                                className={`text-xs sm:text-sm font-black ${
                                  parentFamilyFeeSummary.totalDue <= 0 ? 'text-emerald-200' : 'text-amber-300'
                                } ${familyFeeSettlement.justSettled ? 'animate-fee-text-settle' : ''}`}
                              >
                                {familyFeeSettlement.justSettled && familyFeeSettlement.isCountingDown
                                  ? `₹${familyFeeSettlement.displayAmount.toLocaleString('en-IN')}`
                                  : parentFamilyFeeSummary.totalDue <= 0
                                  ? currentLang === 'en'
                                    ? '₹0 · All Paid ✓'
                                    : '₹0 · पूरी जमा ✓'
                                  : `₹${parentFamilyFeeSummary.totalDue.toLocaleString('en-IN')}`}
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                          {parentFamilyFeeSummary.members.map((member) => {
                            const isCurrent = member.student.Student_ID === selectedStudent.Student_ID;
                            return (
                              <button
                                key={member.student.Student_ID}
                                type="button"
                                onClick={() => setSelectedStudent(member.student)}
                                className={`text-left p-3 rounded-xl border transition-all cursor-pointer tabular-nums ${
                                  isCurrent
                                    ? 'bg-white text-slate-900 border-amber-400 ring-2 ring-amber-300 shadow-md'
                                    : 'bg-white/10 hover:bg-white/15 text-white border-white/15'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="font-extrabold text-xs sm:text-sm truncate">
                                      {member.student.Student_Name}
                                    </div>
                                    <div className={`text-[11px] ${isCurrent ? 'text-slate-500' : 'text-slate-300'}`}>
                                      {getClassName(member.student.Class)} · {member.student.Student_ID}
                                    </div>
                                  </div>
                                  <span
                                    className={`text-[10px] px-2 py-0.5 rounded-full font-extrabold shrink-0 ${
                                      member.dueAmount > 0
                                        ? isCurrent
                                          ? 'bg-rose-100 text-rose-800'
                                          : 'bg-rose-500/25 text-rose-200'
                                        : isCurrent
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-emerald-500/25 text-emerald-200'
                                    }`}
                                  >
                                    {member.dueAmount > 0
                                      ? `${currentLang === 'en' ? 'Due' : 'बकाया'} ₹${member.dueAmount.toLocaleString('en-IN')}`
                                      : member.advanceAmount > 0
                                      ? `${currentLang === 'en' ? 'Adv' : 'अग्रिम'} -₹${member.advanceAmount.toLocaleString('en-IN')}`
                                      : currentLang === 'en'
                                      ? 'Paid ✓'
                                      : 'जमा ✓'}
                                  </span>
                                </div>
                                <div
                                  className={`mt-1.5 text-[10px] leading-snug ${
                                    isCurrent ? 'text-slate-500' : 'text-slate-300/90'
                                  }`}
                                >
                                  {currentLang === 'en'
                                    ? `Session (till ${member.currentMonth}): ₹${member.metrics.totalSessionFee.toLocaleString('en-IN')} (${member.elapsedMonths} mo × ₹${(member.metrics.monthlyTuition || 0).toLocaleString('en-IN')}`
                                    : `सत्र (${member.currentMonth} तक): ₹${member.metrics.totalSessionFee.toLocaleString('en-IN')} (${member.elapsedMonths} माह × ₹${(member.metrics.monthlyTuition || 0).toLocaleString('en-IN')}`}
                                  {(member.metrics.admissionFee || 0) > 0
                                    ? ` + ${currentLang === 'en' ? 'Adm' : 'प्रवेश'} ₹${member.metrics.admissionFee!.toLocaleString('en-IN')}`
                                    : ''}
                                  {(member.metrics.otherBilledFees || 0) > 0
                                    ? ` + ${currentLang === 'en' ? 'Other' : 'अन्य'} ₹${member.metrics.otherBilledFees!.toLocaleString('en-IN')}`
                                    : ''}
                                  )
                                </div>
                                <div
                                  className={`mt-1.5 pt-1.5 border-t flex items-center justify-between text-[11px] ${
                                    isCurrent ? 'border-slate-100 text-slate-600' : 'border-white/10 text-slate-300'
                                  }`}
                                >
                                  <span>
                                    {currentLang === 'en' ? 'Paid:' : 'जमा:'} ₹{member.metrics.totalPaid.toLocaleString('en-IN')}
                                  </span>
                                  <span className={`font-bold ${isCurrent ? 'text-[#0c2340]' : 'text-amber-300'}`}>
                                    {isCurrent
                                      ? currentLang === 'en'
                                        ? 'Selected ✓'
                                        : 'चयनित ✓'
                                      : currentLang === 'en'
                                      ? 'View / Receipts →'
                                      : 'देखें / रसीदें →'}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Fee Summary Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      {/* Total Fee */}
                      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                        <div className="flex items-center justify-between text-xs text-slate-500 font-semibold mb-1">
                          <span>
                            {currentLang === 'en'
                              ? `Session Fee (till ${studentFeeSummary.currentMonth || 'Current'})`
                              : `सत्र फीस (${studentFeeSummary.currentMonth || 'चालू माह'} तक)`}
                          </span>
                          <i className="fa-solid fa-scale-balanced text-slate-400"></i>
                        </div>
                        <div className="text-2xl font-black text-slate-900">
                          ₹{studentFeeSummary.totalFee.toLocaleString('en-IN')}
                        </div>
                        <div className="text-[11px] text-slate-600 mt-1.5 pt-1.5 border-t border-slate-200/80 leading-relaxed space-y-1">
                          <div>
                            <span className="font-semibold text-slate-700">
                              {currentLang === 'en' ? 'Breakdown:' : 'सत्र गणना:'}
                            </span>{' '}
                            {currentLang === 'en' ? 'Adm' : 'प्रवेश'} ₹{(studentFeeSummary.admissionFee ?? 0).toLocaleString('en-IN')} + {studentFeeSummary.elapsedMonths}{' '}
                            {currentLang === 'en' ? 'months' : 'माह'} ({selectedStudent.Session_Start_Month || 'April'}{' '}
                            {currentLang === 'en' ? 'to' : 'से'} {studentFeeSummary.currentMonth || 'October'}) × ₹{(studentFeeSummary.monthlyTuition ?? 0).toLocaleString('en-IN')}
                            {Number((studentFeeSummary as any).otherBilledFees || 0) > 0
                              ? ` + ${currentLang === 'en' ? 'Added Fees' : 'जोड़ी गई मदें'} ₹${Number((studentFeeSummary as any).otherBilledFees).toLocaleString('en-IN')}`
                              : ''}{' '}
                            = ₹{studentFeeSummary.totalFee.toLocaleString('en-IN')}
                          </div>
                          {isStudentFeeExempt(selectedStudent) && (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                              <i className="fa-solid fa-graduation-cap text-emerald-600"></i>
                              <span>
                                {currentLang === 'en'
                                  ? 'Fee Waiver Active: Auto Tuition & Default Fees ₹0 — Only custom added items payable'
                                  : 'फ़ीस माफी (Fee Waiver): ऑटो ट्यूशन व डिफ़ॉल्ट शुल्क ₹0 — केवल जोड़ी गई मदें ही देय'}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Total Paid */}
                      <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4">
                        <div className="flex items-center justify-between text-xs text-emerald-800 font-semibold mb-1">
                          <span>{currentLang === 'en' ? 'Total Paid' : 'अब तक जमा फीस'}</span>
                          <i className="fa-solid fa-circle-check text-emerald-600"></i>
                        </div>
                        <div className="text-2xl font-black text-emerald-950">
                          ₹{studentFeeSummary.totalPaid.toLocaleString('en-IN')}
                        </div>
                        <div className="text-[11px] text-emerald-700 mt-1 flex items-center gap-1">
                          <span>
                            {currentLang === 'en'
                              ? `Total ${studentFeeSummary.receiptsCount} receipts issued`
                              : `कुल ${studentFeeSummary.receiptsCount} रसीदें जारी`}
                          </span>
                        </div>
                      </div>

                      {/* Balance Due / Advance Card */}
                      <div
                        className={`relative overflow-hidden rounded-2xl p-4 border transition-all duration-500 ${
                          studentFeeSummary.hasDues
                            ? 'bg-rose-50 border-rose-300'
                            : studentFeeSummary.isAdvance
                            ? 'bg-purple-50 border-purple-300'
                            : 'bg-emerald-50 border-emerald-300'
                        } ${studentFeeSettlement.justSettled && !studentFeeSummary.hasDues ? 'animate-fee-card-settle ring-2 ring-emerald-400/70' : ''}`}
                      >
                        {studentFeeSettlement.justSettled && !studentFeeSummary.hasDues && (
                          <div
                            key={`shimmer-${studentFeeSettlement.settlementEpoch}`}
                            className="pointer-events-none absolute inset-0 w-1/2 bg-gradient-to-r from-transparent via-white/75 to-transparent animate-fee-shimmer-sweep"
                            aria-hidden="true"
                          />
                        )}
                        <div className="relative flex items-center justify-between text-xs font-semibold mb-1">
                          <span className={
                            studentFeeSummary.hasDues
                              ? 'text-rose-800'
                              : studentFeeSummary.isAdvance
                              ? 'text-purple-800'
                              : 'text-emerald-800'
                          }>
                            {studentFeeSummary.isAdvance
                              ? currentLang === 'en'
                                ? 'Advance Payment'
                                : 'अग्रिम जमा'
                              : studentFeeSummary.hasDues
                              ? currentLang === 'en'
                                ? 'Pending Balance Due'
                                : 'बकाया फीस'
                              : currentLang === 'en'
                              ? 'Balance Cleared ✓'
                              : 'बकाया स्थिति (चुकता ✓)'}
                          </span>
                          <span
                            key={studentFeeSettlement.justSettled ? `badge-${studentFeeSettlement.settlementEpoch}` : studentFeeSummary.hasDues ? 'b-due' : studentFeeSummary.isAdvance ? 'b-adv' : 'b-paid'}
                            className={`text-[10px] px-2 py-0.5 rounded font-extrabold uppercase transition-colors duration-500 ${
                              studentFeeSummary.hasDues
                                ? 'bg-rose-200 text-rose-900 border border-rose-300'
                                : studentFeeSummary.isAdvance
                                ? 'bg-purple-200 text-purple-900 border border-purple-300'
                                : 'bg-emerald-200 text-emerald-900 border border-emerald-300'
                            } ${studentFeeSettlement.justSettled && !studentFeeSummary.hasDues ? 'animate-fee-badge-pop' : ''}`}
                          >
                            {studentFeeSummary.hasDues
                              ? currentLang === 'en'
                                ? 'Due'
                                : 'बकाया है'
                              : studentFeeSummary.isAdvance
                              ? currentLang === 'en'
                                ? 'Advance'
                                : 'अग्रिम जमा'
                              : currentLang === 'en'
                              ? 'Paid ✓'
                              : 'पूरी जमा ✓'}
                          </span>
                        </div>
                        <div
                          className={`relative text-2xl font-black transition-colors duration-500 ${
                            studentFeeSummary.hasDues
                              ? 'text-rose-950'
                              : studentFeeSummary.isAdvance
                              ? 'text-purple-950'
                              : 'text-emerald-950'
                          }`}
                        >
                          <AnimatedSettledCurrency
                            hasDues={studentFeeSummary.hasDues}
                            isAdvance={studentFeeSummary.isAdvance}
                            balance={studentFeeSummary.balance}
                            advanceAmount={studentFeeSummary.advanceAmount}
                            settlement={studentFeeSettlement}
                          />
                        </div>
                        <div
                          key={studentFeeSettlement.justSettled ? `sub-${studentFeeSettlement.settlementEpoch}` : 'sub-normal'}
                          className={`relative text-[11px] mt-1 transition-colors duration-500 ${
                            studentFeeSummary.hasDues
                              ? 'text-rose-700'
                              : studentFeeSummary.isAdvance
                              ? 'text-purple-700'
                              : 'text-emerald-700 font-semibold'
                          } ${studentFeeSettlement.justSettled && !studentFeeSummary.hasDues ? 'animate-fee-text-settle' : ''}`}
                        >
                          {studentFeeSummary.hasDues
                            ? currentLang === 'en'
                              ? 'Please pay via UPI above or at the school office before the due date.'
                              : 'कृपया अंतिम तिथि से पूर्व स्कूल कार्यालय या ऑनलाइन UPI से जमा कराएं'
                            : studentFeeSummary.isAdvance
                            ? currentLang === 'en'
                              ? `₹${studentFeeSummary.advanceAmount.toLocaleString('en-IN')} is in advance (auto-adjusted in future fees)`
                              : `₹${studentFeeSummary.advanceAmount.toLocaleString('en-IN')} अग्रिम जमा है (भविष्य के शुल्क में समायोजित होगा)`
                            : studentFeeSettlement.justSettled
                            ? currentLang === 'en'
                              ? '✨ Congratulations! Your pending fee balance is now completely settled.'
                              : '✨ बधाई! आपका बकाया शुल्क सफलतापूर्वक चुकता हो गया है।'
                            : currentLang === 'en'
                            ? 'Thank you! All current fees are settled.'
                            : 'धन्यवाद! सभी वर्तमान देय राशि जमा है'}
                        </div>
                      </div>
                    </div>

                    {/* Fee Payment Promise & Auto-Reminder Card */}
                    <Suspense fallback={null}>
                      <ParentFeePromiseCard
                        student={selectedStudent}
                        pendingDue={studentFeeSummary.hasDues ? studentFeeSummary.balance : 0}
                        getClassName={getClassName}
                        promises={feePromises}
                        onPromisesUpdated={setFeePromises}
                        onPayPromisedAmount={(amt) => {
                          setUpiPrefillState((prev) => ({ amount: amt, epoch: prev.epoch + 1 }));
                          setTimeout(() => {
                            document
                              .getElementById('parent-upi-fee-anchor')
                              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }, 80);
                        }}
                      />
                    </Suspense>

                    {/* Feature 6: Online UPI QR Fee Payment & Proof Submission */}
                    <div id="parent-upi-fee-anchor">
                      <Suspense
                        fallback={
                          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500 flex items-center gap-2">
                            <i className="fa-solid fa-spinner fa-spin text-blue-900"></i>
                            <span>
                              {currentLang === 'en'
                                ? 'Loading online UPI payment section...'
                                : 'ऑनलाइन UPI फीस भुगतान सेक्शन लोड हो रहा है...'}
                            </span>
                          </div>
                        }
                      >
                        <ParentUpiFeeSection
                          student={selectedStudent}
                          pendingDue={studentFeeSummary.hasDues ? studentFeeSummary.balance : 0}
                          monthlyTuition={studentFeeSummary.monthlyTuition ?? 0}
                          getClassName={getClassName}
                          onFeeSynced={() => fetchFeeCollection()}
                          promisedAmount={selectedStudentActivePromise?.promisedAmount}
                          externalPrefillAmount={upiPrefillState.amount}
                          externalPrefillEpoch={upiPrefillState.epoch}
                          siblings={
                            parentFamilyFeeSummary
                              ? parentFamilyFeeSummary.members.map((m) => ({
                                  student: m.student,
                                  pendingDue: m.dueAmount,
                                  monthlyTuition: m.metrics.monthlyTuition ?? 0,
                                }))
                              : undefined
                          }
                          familyTotalDue={parentFamilyFeeSummary?.totalDue}
                          onSelectChild={(st) => setSelectedStudent(st)}
                        />
                      </Suspense>
                    </div>

                    {/* Receipts List Table */}
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <h5 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
                          <i className="fa-solid fa-file-invoice-dollar text-blue-900"></i>
                          <span>
                            {currentLang === 'en' ? 'Issued Fee Receipts History' : 'जारी की गई फीस रसीदें'}
                          </span>
                        </h5>
                        <span className="text-xs text-slate-500 font-medium">
                          {currentLang === 'en'
                            ? `Only ${selectedStudent.Student_Name}'s record`
                            : `केवल ${selectedStudent.Student_Name} का रिकॉर्ड`}
                        </span>
                      </div>

                      {loadingFees ? (
                        <div className="text-center py-10 text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
                          <i className="fa-solid fa-spinner fa-spin text-xl text-blue-900 mb-2"></i>
                          <p className="text-xs font-semibold">
                            {currentLang === 'en' ? 'Loading fee receipts...' : 'फीस रसीदें लोड हो रही हैं...'}
                          </p>
                        </div>
                      ) : selectedStudentFeeRecords.length === 0 ? (
                        <div className="text-center py-10 bg-slate-50 rounded-2xl border border-dashed border-slate-300 p-6">
                          <div className="w-12 h-12 rounded-full bg-slate-200 text-slate-500 flex items-center justify-center text-xl mx-auto mb-2">
                            <i className="fa-solid fa-receipt"></i>
                          </div>
                          <h5 className="font-bold text-slate-700 text-sm">
                            {currentLang === 'en' ? 'No Receipts Recorded' : 'कोई रसीद दर्ज नहीं है'}
                          </h5>
                          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                            {currentLang === 'en'
                              ? `No online fee receipts have been recorded yet for ${selectedStudent.Student_Name} (Roll No: ${selectedStudent.Roll_Number || '1'}). If you recently paid fees, please contact the school office.`
                              : `इस छात्र (${selectedStudent.Student_Name} - रोल नंबर: ${selectedStudent.Roll_Number || '1'}) के लिए अभी तक कोई ऑनलाइन फीस रसीद दर्ज नहीं हुई है। यदि आपने हाल ही में फीस जमा की है, तो कृपया स्कूल काउंटर पर संपर्क करें।`}
                          </p>
                        </div>
                      ) : (
                        <div className="overflow-x-auto rounded-xl border border-slate-200">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-[#0c2340] text-white">
                                <th className="px-3.5 py-3 font-semibold">{currentLang === 'en' ? 'Receipt #' : 'रसीद सं.'}</th>
                                <th className="px-3.5 py-3 font-semibold">{currentLang === 'en' ? 'Date' : 'दिनांक'}</th>
                                <th className="px-3.5 py-3 font-semibold">{currentLang === 'en' ? 'Fee Head & Period' : 'शुल्क विवरण व अवधि'}</th>
                                <th className="px-3.5 py-3 font-semibold">{currentLang === 'en' ? 'Mode' : 'माध्यम'}</th>
                                <th className="px-3.5 py-3 font-semibold text-right">{currentLang === 'en' ? 'Amount' : 'जमा राशि'}</th>
                                <th className="px-3.5 py-3 font-semibold">{currentLang === 'en' ? 'Collector' : 'प्राप्तकर्ता'}</th>
                                <th className="px-3.5 py-3 font-semibold text-center">{currentLang === 'en' ? 'Status' : 'स्थिति'}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 bg-white">
                              {selectedStudentFeeRecords.map((fee, idx) => {
                                const receiptId = fee.Receipt_Number || `REC-${idx + 1}`;
                                const dateStr = formatDate(fee.Date);
                                const amt = Number(fee.Amount_Paid || 0);
                                const mode = fee.Payment_Mode || 'Cash';
                                const collector = fee.Received_By || 'School Office';
                                const headTitle = fee.Fee_Type || 'Monthly Tuition Fee';
                                const periodStr = fee.Month || '';

                                return (
                                  <tr key={receiptId + idx} className="hover:bg-slate-50 transition-colors">
                                    <td className="px-3.5 py-3 font-mono font-bold text-blue-900 whitespace-nowrap">
                                      #{receiptId}
                                    </td>
                                    <td className="px-3.5 py-3 text-slate-700 whitespace-nowrap">
                                      {dateStr}
                                    </td>
                                    <td className="px-3.5 py-3 font-medium text-slate-900">
                                      <div className="font-bold text-slate-900 flex items-center gap-1.5">
                                        <span className={`w-2 h-2 rounded-full shrink-0 ${
                                          /(admission|प्रवेश)/i.test(headTitle) ? 'bg-amber-500' :
                                          /(book|पुस्तक)/i.test(headTitle) ? 'bg-indigo-500' :
                                          /(exam|परीक्षा)/i.test(headTitle) ? 'bg-purple-500' :
                                          /(uniform|यूनिफॉर्म)/i.test(headTitle) ? 'bg-teal-500' :
                                          /(advance|अग्रिम)/i.test(headTitle) ? 'bg-purple-600' :
                                          'bg-blue-600'
                                        }`}></span>
                                        <span>{headTitle}</span>
                                      </div>
                                      {periodStr && (
                                        <div className="text-[11px] text-slate-500 font-medium pl-3.5">
                                          {currentLang === 'en' ? 'Period:' : 'अवधि:'} {periodStr}
                                        </div>
                                      )}
                                      {(fee as any).Allocations_Summary && (
                                        <div className="text-[10px] text-indigo-700 font-bold pl-3.5">
                                          {(fee as any).Allocations_Summary}
                                        </div>
                                      )}
                                    </td>
                                    <td className="px-3.5 py-3 whitespace-nowrap">
                                      <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold">
                                        {mode}
                                      </span>
                                    </td>
                                    <td className="px-3.5 py-3 font-black text-emerald-800 text-right whitespace-nowrap text-sm">
                                      ₹{amt.toLocaleString('en-IN')}
                                    </td>
                                    <td className="px-3.5 py-3 text-slate-600 whitespace-nowrap">
                                      {collector}
                                    </td>
                                    <td className="px-3.5 py-3 text-center whitespace-nowrap">
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold shadow-2xs">
                                        <i className="fa-solid fa-circle-check text-emerald-600 text-xs"></i>
                                        <span>{currentLang === 'en' ? 'Verified / Paid' : 'सत्यापित / जमा'}</span>
                                      </span>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* Return to Cards Button */}
                      <div className="pt-4 border-t border-slate-200 flex justify-center">
                        <button
                          type="button"
                          onClick={() => {
                            setParentActiveSection('overview');
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="px-5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                        >
                          <i className="fa-solid fa-arrow-left"></i>
                          <span>{currentLang === 'en' ? 'Back to Home Cards' : 'वापस मुख्य 4 कार्ड्स पर जाएं'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* VIEW 4: ATTENDANCE CALENDAR (मासिक उपस्थिति कैलेंडर) */}
                {parentActiveSection === 'calendar' && selectedStudent && (
                  <div className="space-y-5 animate-fadeIn">
                    <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center text-sm font-bold shadow-2xs">
                            <i className="fa-solid fa-calendar-check"></i>
                          </span>
                          <h4 className="text-base sm:text-lg font-black text-[#0c2340]">
                            {currentLang === 'en' ? 'Attendance Calendar' : 'मासिक उपस्थिति कैलेंडर'}
                          </h4>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {currentLang === 'en' ? 'Student:' : 'छात्र:'}{' '}
                          <strong className="text-slate-800">{selectedStudent.Student_Name}</strong> •{' '}
                          {currentLang === 'en' ? 'Roll No:' : 'रोल नं:'}{' '}
                          <strong className="text-slate-800">{selectedStudent.Roll_Number || '1'}</strong> •{' '}
                          {currentLang === 'en' ? 'Class:' : 'कक्षा:'}{' '}
                          <strong className="text-slate-800">{selectedStudent.Class}</strong>
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setAttendanceCalendarMode('calendar');
                            setIsAttendanceCalendarOpen(true);
                          }}
                          className="px-3.5 py-1.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-2xs cursor-pointer transition-colors"
                          title={currentLang === 'en' ? 'Open calendar in full screen' : 'पूरी स्क्रीन में कैलेंडर खोलें'}
                        >
                          <i className="fa-solid fa-expand"></i>
                          <span>{currentLang === 'en' ? 'Full Screen' : 'फुल स्क्रीन'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setParentActiveSection('behavior');
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="px-3.5 py-1.5 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-2xs cursor-pointer transition-colors"
                        >
                          <i className="fa-solid fa-clipboard-check text-purple-600"></i>
                          <span>{currentLang === 'en' ? 'Behavior Report →' : 'आचरण रिपोर्ट →'}</span>
                        </button>
                      </div>
                    </div>

                    {/* Directly Embedded Monthly Attendance Calendar */}
                    <Suspense
                      fallback={
                        <div className="bg-white rounded-3xl p-8 text-center text-slate-500 font-bold border border-slate-200">
                          <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-xl"></i>
                          <span>
                            {currentLang === 'en'
                              ? 'Loading monthly attendance calendar...'
                              : 'मासिक हाजिरी कैलेंडर लोड हो रहा है...'}
                          </span>
                        </div>
                      }
                    >
                      <AttendanceCalendarModal
                        embedded={true}
                        isOpen={true}
                        selectedStudent={selectedStudent}
                        allStudents={parentChildren.length > 0 ? parentChildren : [selectedStudent]}
                        behaviorRecords={behaviorList}
                        initialMode="calendar"
                        schoolName={schoolCfg.schoolName}
                        onSelectStudent={(st) => setSelectedStudent(st)}
                        isParentView={true}
                      />
                    </Suspense>

                    <div className="pt-2 border-t border-slate-200 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setParentActiveSection('overview');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="px-5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                      >
                        <i className="fa-solid fa-arrow-left"></i>
                        <span>{currentLang === 'en' ? 'Back to Home Cards' : 'वापस मुख्य 4 कार्ड्स पर जाएं'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* VIEW 6: SCHOOL NOTICE BOARD & HOLIDAYS */}
                {parentActiveSection === 'notices' && (
                  <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-6 space-y-6 animate-fadeIn">
                    <SchoolNoticeBoard
                      schoolName={schoolCfg.schoolName}
                      isManager={false}
                      notices={schoolNotices}
                      onNoticesUpdate={handleUpdateSchoolNotices}
                    />

                    <div className="pt-4 border-t border-slate-200 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setParentActiveSection('overview');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="px-5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                      >
                        <i className="fa-solid fa-arrow-left"></i>
                        <span>{currentLang === 'en' ? 'Back to Home Cards' : 'वापस मुख्य 4 कार्ड्स पर जाएं'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* VIEW 5: STUDENT PROFILE & ID CARD */}
                {parentActiveSection === 'profile' && selectedStudent && (
                  <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-6 space-y-6 animate-fadeIn">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                      <div>
                        <h4 className="text-lg font-bold text-[#0c2340] flex items-center gap-2">
                          <i className="fa-solid fa-id-card text-blue-900"></i>
                          {currentLang === 'en'
                            ? 'Student Profile & Digital ID Pass'
                            : 'छात्र प्रोफ़ाइल एवं डिजिटल आई-कार्ड'}
                        </h4>
                        <p className="text-xs text-slate-500 mt-1">
                          {currentLang === 'en'
                            ? 'Roll number, parent details, address, and official digital QR pass'
                            : 'रोल नंबर, अभिभावक का नाम, पता और आधिकारिक डिजिटल क्यूआर पास'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                      <div className="lg:col-span-2 space-y-4">
                        <div className="bg-slate-50 rounded-2xl p-5 border border-slate-200">
                          <h5 className="font-extrabold text-sm text-slate-900 mb-3 border-b border-slate-200/80 pb-2">
                            {currentLang === 'en' ? 'Personal & Family Details' : 'व्यक्तिगत एवं पारिवारिक विवरण'}
                          </h5>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
                            <div>
                              <span className="text-slate-400 block text-[11px]">
                                {currentLang === 'en' ? 'Student Name' : 'छात्र का नाम'}
                              </span>
                              <span className="font-bold text-slate-900 text-sm">{selectedStudent.Student_Name}</span>
                            </div>
                            <div>
                              <span className="text-slate-400 block text-[11px]">
                                {currentLang === 'en' ? 'Roll Number' : 'रोल नंबर'}
                              </span>
                              <span className="font-bold text-emerald-800 text-sm">{selectedStudent.Roll_Number || '1'}</span>
                            </div>
                            <div>
                              <span className="text-slate-400 block text-[11px]">
                                {currentLang === 'en' ? "Father's Name" : 'पिता का नाम'}
                              </span>
                              <span className="font-semibold text-slate-800">{selectedStudent.Father_Name || '—'}</span>
                            </div>
                            <div>
                              <span className="text-slate-400 block text-[11px]">
                                {currentLang === 'en' ? "Mother's Name" : 'माता का नाम'}
                              </span>
                              <span className="font-semibold text-slate-800">{selectedStudent.Mother_Name || '—'}</span>
                            </div>
                            <div>
                              <span className="text-slate-400 block text-[11px]">
                                {currentLang === 'en' ? 'Village / Route' : 'गाँव / रूट'}
                              </span>
                              <span className="font-semibold text-slate-800">{selectedStudent['Village/rRoute'] || selectedStudent.Village || '—'}</span>
                            </div>
                            <div>
                              <span className="text-slate-400 block text-[11px]">
                                {currentLang === 'en' ? 'Mobile Number' : 'मोबाइल नंबर'}
                              </span>
                              <span className="font-semibold text-slate-800">{selectedStudent.Mobile || selectedStudent.Parent_Mobile || '—'}</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="lg:col-span-1">
                        <StudentQRCodeCard
                          student={selectedStudent}
                          variant="profile"
                          hideClassAndAdmission={true}
                          photoUrl={getStudentPhoto(selectedStudent)}
                          onEnlarge={() => setPreviewQRStudent(selectedStudent)}
                        />
                      </div>
                    </div>

                    {/* Return to Cards Button */}
                    <div className="pt-4 border-t border-slate-200 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setParentActiveSection('overview');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="px-5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                      >
                        <i className="fa-solid fa-arrow-left"></i>
                        <span>{currentLang === 'en' ? 'Back to Home Cards' : 'वापस मुख्य 4 कार्ड्स पर जाएं'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* VIEW 6: STRICT VIEW-ONLY PROTECTED DIGITAL REPORT CARD */}
                {parentActiveSection === 'reportCard' && selectedStudent && (
                  <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-6 space-y-4 animate-fadeIn">
                    <Suspense
                      fallback={
                        <div className="p-10 text-center text-slate-500 font-bold">
                          <i className="fa-solid fa-circle-notch fa-spin text-blue-900 mr-2"></i>
                          {currentLang === 'en' ? 'Loading digital report card...' : 'डिजिटल रिपोर्ट कार्ड लोड हो रहा है...'}
                        </div>
                      }
                    >
                      <PrintableReportCard
                        mode="parent_view_only"
                        allowParentGlobalView={reportCardWorkflow.accessConfig.allowParentView}
                        classRankInfo={
                          computeClassRanksMap({
                            students,
                            weeklyTests: weeklyTestsList,
                            examMarks: examMarksList,
                            behaviorList,
                            metaMap: reportCardMetaMap,
                            session: CURRENT_ACADEMIC_SESSION,
                          })[selectedStudent.Student_ID]
                        }
                        data={computeStudentReportCardData({
                          student: selectedStudent,
                          weeklyTests: weeklyTestsList,
                          examMarks: examMarksList,
                          behaviorList,
                          metaMap: reportCardMetaMap,
                          session: CURRENT_ACADEMIC_SESSION,
                        })}
                      />
                    </Suspense>

                    <div className="pt-4 border-t border-slate-200 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setParentActiveSection('overview');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="px-5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                      >
                        <i className="fa-solid fa-arrow-left"></i>
                        <span>{currentLang === 'en' ? 'Back to Home Cards' : 'वापस मुख्य कार्ड्स पर जाएं'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* VIEW 7: DIGITAL EXAM HALL PASS / ADMIT CARD */}
                {parentActiveSection === 'hallPass' && selectedStudent && (
                  <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-6 space-y-4 animate-fadeIn">
                    <Suspense
                      fallback={
                        <div className="p-10 text-center text-slate-500 font-bold">
                          <i className="fa-solid fa-circle-notch fa-spin text-blue-900 mr-2"></i>
                          {currentLang === 'en' ? 'Loading exam hall pass...' : 'परीक्षा हॉल पास लोड हो रहा है...'}
                        </div>
                      }
                    >
                      <ParentHallPassView
                        student={selectedStudent}
                        feeRecords={feeRecords}
                        config={hallPassConfig}
                        getClassName={getClassName}
                        photoUrl={getStudentPhoto(selectedStudent)}
                        onGoToFees={() => {
                          setParentActiveSection('fees');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                      />
                    </Suspense>

                    <div className="pt-4 border-t border-slate-200 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setParentActiveSection('overview');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="px-5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                      >
                        <i className="fa-solid fa-arrow-left"></i>
                        <span>{currentLang === 'en' ? 'Back to Home Cards' : 'वापस मुख्य कार्ड्स पर जाएं'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* VIEW 8: PARENT REVIEWS & FEEDBACK */}
                {parentActiveSection === 'reviews' && selectedStudent && (
                  <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-6 space-y-4 animate-fadeIn">
                    <Suspense
                      fallback={
                        <div className="p-10 text-center text-slate-500 font-bold">
                          <i className="fa-solid fa-circle-notch fa-spin text-blue-900 mr-2"></i>
                          {currentLang === 'en' ? 'Loading parent review form...' : 'अभिभावक रिव्यू फ़ॉर्म लोड हो रहा है...'}
                        </div>
                      }
                    >
                      <ParentReviewSection
                        student={selectedStudent}
                        reviews={parentReviewsList}
                        onReviewsChange={setParentReviewsList}
                        getClassName={getClassName}
                        studentPhoto={getStudentPhoto(selectedStudent)}
                        currentLang={currentLang}
                      />
                    </Suspense>

                    <div className="pt-4 border-t border-slate-200 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setParentActiveSection('overview');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="px-5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                      >
                        <i className="fa-solid fa-arrow-left"></i>
                        <span>{currentLang === 'en' ? 'Back to Home Cards' : 'वापस मुख्य कार्ड्स पर जाएं'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* VIEW 9: CLASS TIMETABLE & SUBJECT TEACHERS */}
                {parentActiveSection === 'timetable' && selectedStudent && (
                  <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-6 space-y-4 animate-fadeIn">
                    <Suspense
                      fallback={
                        <div className="p-10 text-center text-slate-500 font-bold">
                          <i className="fa-solid fa-circle-notch fa-spin text-blue-900 mr-2"></i>
                          {currentLang === 'en' ? 'Loading class timetable...' : 'कक्षा टाइमटेबल लोड हो रहा है...'}
                        </div>
                      }
                    >
                      <ParentTimetableView
                        config={academicsConfig}
                        student={selectedStudent}
                        users={usersList}
                        getClassName={getClassName}
                        currentLang={currentLang}
                      />
                    </Suspense>

                    <div className="pt-4 border-t border-slate-200 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setParentActiveSection('overview');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="px-5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                      >
                        <i className="fa-solid fa-arrow-left"></i>
                        <span>{currentLang === 'en' ? 'Back to Home Cards' : 'वापस मुख्य कार्ड्स पर जाएं'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* VIEW 10: EARLY GATE PASS & LIVE OTP */}
                {parentActiveSection === 'gatePass' && selectedStudent && (
                  <div className="space-y-4 animate-fadeIn">
                    <Suspense
                      fallback={
                        <div className="bg-white rounded-2xl p-10 text-center text-slate-500 font-bold border border-slate-200">
                          <i className="fa-solid fa-circle-notch fa-spin text-blue-900 mr-2"></i>
                          {currentLang === 'en' ? 'Loading Gate Pass & OTP...' : 'गेट पास व OTP लोड हो रहा है...'}
                        </div>
                      }
                    >
                      <ParentGatePassView
                        studentId={selectedStudent.Student_ID}
                        studentName={selectedStudent.Student_Name}
                        className={getClassName(selectedStudent.Class) || selectedStudent.Class}
                        fatherName={selectedStudent.Father_Name}
                        parentMobile={String(selectedStudent.Parent_Mobile || '')}
                        currentLang={currentLang}
                        passes={gatePassesList}
                        config={gatePassConfig}
                        isRefreshing={gatePassRefreshing}
                        onRefresh={() => refreshGatePasses(true)}
                        onPassChanged={async () => {
                          await refreshGatePasses(true);
                        }}
                      />
                    </Suspense>

                    <div className="pt-2 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setParentActiveSection('overview');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="px-5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                      >
                        <i className="fa-solid fa-arrow-left"></i>
                        <span>{currentLang === 'en' ? 'Back to Home Cards' : 'वापस मुख्य कार्ड्स पर जाएं'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* 3. TEACHER DASHBOARD                                                      */}
        {/* ========================================================================= */}
        {/* ========================================================================= */}
        {/* 3. TEACHER DASHBOARD & LOGIN                                              */}
        {/* ========================================================================= */}
        {activeTab === 'teacher' && !teacherUser && (
          <div className="max-w-md mx-auto my-8 animate-fadeIn">
            {/* Back button to return to Role Selection */}
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-700 hover:text-blue-900 bg-white hover:bg-slate-100 border border-slate-200 px-3.5 py-2 rounded-xl transition-all cursor-pointer shadow-xs mb-4"
            >
              <i className="fa-solid fa-arrow-left"></i>
              <span>{currentLang === 'en' ? 'Back to Role Selection' : 'वापस जाएं'}</span>
            </button>

            <div className="bg-white rounded-3xl shadow-xl border-2 border-[#bae6fd] overflow-hidden">
              {/* Top Banner */}
              <div className="bg-gradient-to-r from-[#0369a1] via-[#1d4ed8] to-[#4338ca] p-6 text-white text-center relative border-b-4 border-[#fbbf24]">
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#fbbf24] to-[#f97316] text-[#0f172a] flex items-center justify-center mx-auto mb-3 shadow-lg border-2 border-[#fde68a] text-2xl font-black">
                  <i className="fa-solid fa-chalkboard-user"></i>
                </div>
                <span className="inline-block px-3 py-0.5 rounded-full bg-[#fde047] text-[#0f172a] text-[11px] font-black tracking-wide uppercase mb-1">
                  {currentLang === 'en' ? 'Teacher Portal' : 'स्कूल अध्यापक पोर्टल'}
                </span>
                <h3 className="text-xl font-extrabold tracking-tight">
                  {currentLang === 'en' ? 'Teacher Login' : 'स्कूल अध्यापक लॉगिन'}
                </h3>
                <p className="text-xs text-[#e0f2fe] mt-1">
                  {currentLang === 'en'
                    ? 'Login to upload homework, manage assignments & student tracker'
                    : 'होमवर्क अपलोड, असाइनमेंट प्रबंधन व छात्र ट्रैकर हेतु लॉगिन करें'}
                </p>
              </div>

              {/* Login Form */}
              <form onSubmit={handleTeacherLogin} className="p-6 space-y-4">
                {teacherLoginError && (
                  <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-start gap-2.5">
                    <i className="fa-solid fa-triangle-exclamation text-rose-600 text-sm mt-0.5 shrink-0"></i>
                    <div className="flex-1">
                      <div className="font-bold">
                        {currentLang === 'en' ? 'Login Failed' : 'लॉगिन त्रुटि'}
                      </div>
                      <div className="mt-0.5">{teacherLoginError}</div>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {currentLang === 'en' ? 'Username, Mobile Number or User ID' : 'यूजरनेम, मोबाइल नंबर या यूजर आईडी'}
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-sm pointer-events-none">
                      <i className="fa-solid fa-chalkboard-user"></i>
                    </span>
                    <input
                      type="text"
                      value={teacherLoginInput}
                      onChange={(e) => {
                        setTeacherLoginInput(e.target.value);
                        if (teacherLoginError) setTeacherLoginError(null);
                      }}
                      placeholder={
                        currentLang === 'en'
                          ? 'e.g. salik or teacher mobile / username'
                          : 'उदा. salik या अध्यापक का मोबाइल / यूजरनेम'
                      }
                      required
                      className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20 text-xs sm:text-sm outline-none transition-all"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {currentLang === 'en' ? 'Password' : 'पासवर्ड'}
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-sm pointer-events-none">
                      <i className="fa-solid fa-lock"></i>
                    </span>
                    <input
                      type={showTeacherPassword ? 'text' : 'password'}
                      value={teacherPasswordInput}
                      onChange={(e) => {
                        setTeacherPasswordInput(e.target.value);
                        if (teacherLoginError) setTeacherLoginError(null);
                      }}
                      placeholder={
                        currentLang === 'en' ? 'Enter your secret password' : 'अपना गुप्त पासवर्ड दर्ज करें'
                      }
                      required
                      className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20 text-xs sm:text-sm outline-none transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowTeacherPassword(!showTeacherPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
                    >
                      <i className={`fa-solid ${showTeacherPassword ? 'fa-eye-slash' : 'fa-eye'}`}></i>
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={teacherLoginSubmitting || loadingUsers}
                  className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm rounded-xl shadow-md shadow-indigo-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {teacherLoginSubmitting || loadingUsers ? (
                    <>
                      <i className="fa-solid fa-spinner fa-spin"></i>
                      <span>{currentLang === 'en' ? 'Verifying...' : 'सत्यापन हो रहा है...'}</span>
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-right-to-bracket"></i>
                      <span>{currentLang === 'en' ? 'Login to Teacher Portal' : 'टीचर पोर्टल में लॉगिन करें'}</span>
                    </>
                  )}
                </button>

                <div className="pt-2 text-center">
                  <p className="text-[11px] text-slate-500">
                    <i className="fa-solid fa-shield-halved text-amber-500 mr-1"></i>
                    {currentLang === 'en'
                      ? 'This portal is strictly protected for authorized school teachers. No data is visible without login.'
                      : 'यह पोर्टल केवल स्कूल के अधिकृत अध्यापकों के लिए सुरक्षित है। बिना लॉगिन कोई डेटा नहीं दिखेगा।'}
                  </p>
                </div>
              </form>
            </div>
          </div>
        )}

        {activeTab === 'teacher' && teacherUser && (
          <div className="space-y-6 animate-fadeIn">
            {/* Teacher Logged-In Top Bar */}
            <div className="bg-[#0c2340] bg-[linear-gradient(90deg,#0c2340_0%,#10316b_50%,#0c2340_100%)] text-white rounded-2xl p-4 sm:p-5 shadow-md flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl bg-[#fbbf24] bg-[linear-gradient(135deg,#fbbf24_0%,#f59e0b_100%)] text-slate-950 font-black text-xl flex items-center justify-center shadow-md shrink-0">
                  {teacherUser.Name ? teacherUser.Name.charAt(0).toUpperCase() : 'T'}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-extrabold text-base sm:text-lg text-white">
                      {teacherUser.Name}
                    </h3>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold border border-emerald-400/30">
                      {teacherUser.Designation || (currentLang === 'en' ? 'Faculty / Teacher' : 'अध्यापक / Teacher')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 mt-0.5">
                    {currentLang === 'en' ? 'User ID: ' : 'यूजर आईडी: '}<span className="font-mono text-amber-300">{teacherUser.User_ID || teacherUser.Username}</span>
                    {teacherUser.Assigned_Class && (
                      <span className="ml-2 bg-blue-900/60 px-2 py-0.5 rounded text-[11px] border border-blue-400/30">
                        {parseAssignedClasses(teacherUser.Assigned_Class).length > 1
                          ? `${currentLang === 'en' ? 'Classes: ' : 'कक्षाएं: '}${parseAssignedClasses(teacherUser.Assigned_Class).map((c) => `Class ${getClassName(c)}`).join(', ')}`
                          : `${currentLang === 'en' ? 'Class: ' : 'कक्षा: '}Class ${getClassName(teacherUser.Assigned_Class)}`}
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 self-end sm:self-auto flex-wrap">
                {/* Staff Attendance Status & Quick Check-In / Check-Out */}
                {myTodayAttendanceRecord ? (
                  myTodayAttendanceRecord.check_out_time ? (
                    <button
                      type="button"
                      onClick={() => handleSelectTeacherTab('staff_attendance')}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/40 text-emerald-300 text-xs font-bold flex items-center gap-1.5 border border-emerald-400/40 cursor-pointer shadow-xs"
                      title={currentLang === 'en' ? "Today's attendance completed: check-in and check-out recorded" : "आज की उपस्थिति पूर्ण: चेक-इन व चेक-आउट दर्ज हैं"}
                    >
                      <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                      <span>{currentLang === 'en' ? 'Completed' : 'पूर्ण'} (In: {myTodayAttendanceRecord.check_in_time} • Out: {myTodayAttendanceRecord.check_out_time})</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setIsStaffAttendanceScannerOpen(true)}
                        className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-slate-950 text-xs font-black flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer"
                        title={currentLang === 'en' ? "Scan QR again to check-out" : "दोबारा स्कूल QR स्कैन करके चेक-आउट दर्ज करें"}
                      >
                        <i className="fa-solid fa-arrow-right-from-bracket"></i>
                        <span>{currentLang === 'en' ? '🚪 School Check-Out' : '🚪 स्कूल चेक-आउट'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectTeacherTab('staff_attendance')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/40 text-emerald-300 text-xs font-bold flex items-center gap-1.5 border border-emerald-400/40 cursor-pointer shadow-xs"
                        title={currentLang === 'en' ? "Your attendance is recorded - view details" : "आपकी उपस्थिति दर्ज है - विवरण देखें"}
                      >
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                        <span>{currentLang === 'en' ? 'In: ' : 'इन: '}{myTodayAttendanceRecord.check_in_time}</span>
                      </button>
                    </>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsStaffAttendanceScannerOpen(true)}
                    className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-slate-950 text-xs font-black flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer animate-pulse"
                    title={currentLang === 'en' ? "Scan School QR to mark attendance" : "स्कूल गेट QR कोड स्कैन करके आज की हाजिरी लगाएं"}
                  >
                    <i className="fa-solid fa-camera"></i>
                    <span>{currentLang === 'en' ? '📷 Scan School QR' : '📷 स्कूल QR हाजिरी'}</span>
                  </button>
                )}

                {teacherQrAttendanceAllowed && (
                  <button
                    type="button"
                    onClick={() => setQuickQrAttendanceOpen(true)}
                    className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white text-xs font-black flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer border border-emerald-300/50"
                    title={currentLang === 'en' ? "Scan any student's QR to mark attendance immediately (All Classes)" : "किसी भी छात्र का QR स्कैन करके तुरंत हाजिरी लगाएं (सभी कक्षाएँ)"}
                  >
                    <i className="fa-solid fa-qrcode text-amber-300"></i>
                    <span>{currentLang === 'en' ? '📷 Student QR Attendance' : '📷 छात्र QR हाजिरी'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIsSchoolQrModalOpen(true)}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-amber-300 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer border border-white/20"
                  title={currentLang === 'en' ? "View and print School QR Poster" : "स्कूल उपस्थिति QR कोड पोस्टर देखें व प्रिंट करें"}
                >
                  <i className="fa-solid fa-qrcode"></i>
                  <span className="hidden md:inline">{currentLang === 'en' ? 'School QR Poster' : 'स्कूल QR पोस्टर'}</span>
                </button>

                <button
                  onClick={handleRefreshTeacherPortal}
                  disabled={isRefreshingTeacherPortal}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-sm active:scale-95 disabled:opacity-50"
                  title={currentLang === 'en' ? "Refresh all teacher portal data" : "टीचर पोर्टल का पूरा डेटा (होमवर्क, ट्रैकर, आचरण, छात्र व उपस्थिति) ताज़ा करें"}
                >
                  <i className={`fa-solid fa-rotate-right ${isRefreshingTeacherPortal ? 'fa-spin text-amber-300' : ''}`}></i>
                  <span>{isRefreshingTeacherPortal ? (currentLang === 'en' ? 'Refreshing...' : 'रिफ्रेश हो रहा है...') : (currentLang === 'en' ? 'Refresh Live Data' : 'डेटा रिफ्रेश करें')}</span>
                </button>
                <button
                  onClick={handleTeacherLogout}
                  className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                  title={t.logout}
                >
                  <i className="fa-solid fa-right-from-bracket"></i>
                  <span>{t.logout}</span>
                </button>
              </div>
            </div>

            {/* Flush Left-Wall Slide-Out Drawer & Single Sticky Menu Trigger Bar */}
            {(() => {
              const myTeacherTokens = new Set(
                [teacherUser.User_ID, teacherUser.Username, teacherUser.Mobile_number, teacherUser.Name]
                  .map((v) => String(v || '').trim().toLowerCase())
                  .filter(Boolean)
              );
              const myOpenManagerTasks = (academicsConfig.teacherAssignments || []).filter(
                (a) =>
                  a.sessionId === academicsConfig.activeSessionId &&
                  !a.isClosed &&
                  isAssignmentTargetedToTeacher(a, teacherUser) &&
                  ['assigned', 'revision'].includes(
                    getTeacherAssignmentSubmission(a, teacherUser).status
                  )
              );
              const myTeacherProposals = (academicsConfig.teacherProposals || []).filter((p) => {
                if (p.sessionId !== academicsConfig.activeSessionId) return false;
                const pId = String(p.teacherId || '').trim().toLowerCase();
                const pName = String(p.teacherName || '').trim().toLowerCase();
                return Boolean((pId && myTeacherTokens.has(pId)) || (pName && myTeacherTokens.has(pName)));
              });
              const hasRejectedProposal = myTeacherProposals.some((p) => p.status === 'rejected');
              const hasManagerTimetableTask = myOpenManagerTasks.some(
                (a) => a.category === 'timetable_periods'
              );
              const needsAutoPeriodTask =
                hasRejectedProposal || (myTeacherProposals.length === 0 && !hasManagerTimetableTask);
              const pendingRoomStudentsCount = teacherAssignedRooms.reduce(
                (sum, r) => sum + Math.max(0, r.totalStudents - r.sentCount),
                0
              );
              const teacherPendingAssignmentsCount =
                myOpenManagerTasks.length +
                (needsAutoPeriodTask ? 1 : 0) +
                (pendingRoomStudentsCount > 0 ? 1 : 0);

              const activeTeacherMeta =
                teacherPortalTab === 'home'
                  ? null
                  : TEACHER_MENU_ITEMS.find((m) => m.id === teacherPortalTab);
              const assignedRoomsLabel =
                teacherAssignedRooms.length > 0
                  ? teacherAssignedRooms.map((r) => r.roomNumber).join(', ')
                  : '';
              const todayIsoForTeacher = getLocalDateYMD();
              const todayMarkedAttendanceCount = new Set(
                behaviorList
                  .filter((b) => normalizeDateISO(b.Date) === todayIsoForTeacher)
                  .map((b) => String(b.Student_ID || '').trim().toLowerCase())
                  .filter(Boolean)
              ).size;
              const manualBehaviorLogsCount = behaviorList.filter((b) => !isAttendanceOnlyRecord(b)).length;

              const activeTeacherBadge =
                teacherPortalTab === 'assignments'
                  ? teacherPendingAssignmentsCount > 0
                    ? `${teacherPendingAssignmentsCount} Pending`
                    : currentLang === 'en'
                    ? 'Clear ✓'
                    : 'पूर्ण ✓'
                  : teacherPortalTab === 'staff_attendance'
                  ? myTodayAttendanceRecord
                    ? currentLang === 'en'
                      ? 'Present'
                      : 'उपस्थित'
                    : currentLang === 'en'
                    ? 'Pending'
                    : 'बाकी'
                  : teacherPortalTab === 'submissions'
                  ? `${homeworkList.length}`
                  : teacherPortalTab === 'student_attendance'
                  ? todayMarkedAttendanceCount > 0
                    ? `${todayMarkedAttendanceCount} Today`
                    : 'P / A'
                  : teacherPortalTab === 'behavior'
                  ? `${manualBehaviorLogsCount}`
                  : teacherPortalTab === 'seating_plan' && assignedRoomsLabel
                  ? assignedRoomsLabel
                  : teacherPortalTab === 'notices'
                  ? `${schoolNotices.length}`
                  : teacherPortalTab === 'student_progress'
                  ? 'FLN 90d'
                  : '';

              return (
                <>
                  <TeacherLeftSidebar
                    isOpen={isTeacherMenuOpen}
                    onClose={() => setIsTeacherMenuOpen(false)}
                    activeTab={teacherPortalTab}
                    onSelectTab={handleSelectTeacherTab}
                    teacherName={teacherUser.Name}
                    currentLang={currentLang}
                    onOpenFindStudent={() => {
                      setQrScannerTarget(null);
                      setQrScannerSubtitle(
                        currentLang === 'en'
                          ? 'Faculty: Find Student by QR scan, name, ID or mobile'
                          : 'शिक्षक: छात्र खोजें (QR स्कैन, नाम, ID या मोबाइल द्वारा)'
                      );
                      setQrScannerOpen(true);
                    }}
                    onRefreshData={handleRefreshTeacherPortal}
                    isRefreshing={isRefreshingTeacherPortal}
                    canAccessFeeRecovery={teacherRecoveryRole !== 'none'}
                    effectiveRecoveryRole={teacherRecoveryRole}
                    license={license}
                    counts={{
                      pendingAssignmentsCount: teacherPendingAssignmentsCount,
                      staffPresent: Boolean(myTodayAttendanceRecord),
                      homeworkCount: homeworkList.length,
                      studentAttendanceCount: todayMarkedAttendanceCount,
                      behaviorCount: manualBehaviorLogsCount,
                      assignedRoomsLabel,
                      noticesCount: schoolNotices.length,
                      recoveryDueCount: teacherRecoveryDueCount,
                      gatePassPending: gatePassesList.filter((gp) => gp.status === 'Pending').length,
                    }}
                  />

                  {/* Single Left-Wall Menu Trigger + Active Context Bar */}
                  <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] rounded-2xl shadow-md border-2 border-[#c7d2fe] pr-3 py-1.5 pl-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        id="teacher-left-wall-trigger"
                        onClick={() => setIsTeacherMenuOpen(true)}
                        className="-ml-4 sm:-ml-6 lg:-ml-8 pl-4 sm:pl-5 pr-3.5 py-2.5 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-black text-xs sm:text-sm rounded-r-xl rounded-l-none flex items-center gap-2 shadow-md border border-l-0 border-amber-400/50 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                        title={currentLang === 'en' ? 'Open Teacher Menu' : 'टीचर मेन्यू खोलें'}
                      >
                        <i className="fa-solid fa-ellipsis-vertical text-sm" aria-hidden="true"></i>
                        <span>{currentLang === 'en' ? 'Menu' : 'मेनू'}</span>
                      </button>

                      {teacherPortalTab !== 'home' && (
                        <button
                          type="button"
                          onClick={() => handleSelectTeacherTab('home')}
                          className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                          title={currentLang === 'en' ? 'Back to Teacher Home (4 Cards)' : 'टीचर होम पेज (4 कार्ड्स) पर वापस जाएं'}
                        >
                          <i className="fa-solid fa-arrow-left text-[11px]" aria-hidden="true"></i>
                          <span>{currentLang === 'en' ? 'Home' : 'होम पेज'}</span>
                        </button>
                      )}

                      <div className="flex items-center gap-2 min-w-0 pl-1.5 border-l border-slate-200">
                        {teacherPortalTab === 'home' ? (
                          <h2 className="text-xs sm:text-sm font-bold text-slate-900 truncate flex items-center gap-1.5">
                            <i className="fa-solid fa-house text-[#0c2340]" aria-hidden="true"></i>
                            <span>
                              {currentLang === 'en'
                                ? 'Teacher Home (4 Cards)'
                                : 'टीचर होम पेज (Teacher Home)'}
                            </span>
                          </h2>
                        ) : (
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-xs sm:text-sm text-slate-900 font-bold truncate flex items-center gap-1.5">
                              {activeTeacherMeta && (
                                <i
                                  className={`${activeTeacherMeta.iconClass} ${activeTeacherMeta.accentText}`}
                                  aria-hidden="true"
                                ></i>
                              )}
                              <span className="truncate">
                                {activeTeacherMeta
                                  ? currentLang === 'en'
                                    ? activeTeacherMeta.titleEn
                                    : activeTeacherMeta.titleHi
                                  : teacherPortalTab}
                              </span>
                            </span>
                            {activeTeacherBadge && (
                              <span className="text-xs font-bold text-indigo-700 tabular-nums whitespace-nowrap shrink-0">
                                · {activeTeacherBadge}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {teacherPendingAssignmentsCount > 0 && teacherPortalTab !== 'assignments' && (
                        <button
                          type="button"
                          onClick={() => handleSelectTeacherTab('assignments')}
                          className="px-2.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow-xs cursor-pointer whitespace-nowrap animate-pulse"
                          title="मैनेजर द्वारा सौंपे गए कार्य खोलें"
                        >
                          <i className="fa-solid fa-thumbtack text-xs" aria-hidden="true"></i>
                          <span>{teacherPendingAssignmentsCount} कार्य बाकी</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setQrScannerTarget(null);
                          setQrScannerSubtitle(
                            currentLang === 'en'
                              ? 'Faculty: Find Student by QR scan, name, ID or mobile'
                              : 'शिक्षक: छात्र खोजें (QR स्कैन, नाम, ID या मोबाइल द्वारा)'
                          );
                          setQrScannerOpen(true);
                        }}
                        className="px-2.5 sm:px-3 py-1.5 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-slate-950 rounded-xl text-xs font-black flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <i className="fa-solid fa-qrcode text-xs" aria-hidden="true"></i>
                        <span>{t.tabFindStudent}</span>
                      </button>
                    </div>
                  </div>

                </>
              );
            })()}

            {/* TEACHER HOME PAGE: MANAGER ASSIGNMENTS + 4 MAIN SUMMARY CARDS */}
            {teacherPortalTab === 'home' && (
              <div className="space-y-4 animate-fadeIn">
                <Suspense fallback={null}>
                  <TeacherAssignmentsPanel
                    config={academicsConfig}
                    teacherUser={teacherUser}
                    teacherAssignedRooms={teacherAssignedRooms}
                    mode="home_banner"
                    onOpenTargetModule={handleOpenTeacherTargetFromAssignment}
                    onConfigUpdated={(nextCfg) => setAcademicsConfig(nextCfg)}
                    currentLang={currentLang}
                  />
                </Suspense>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {/* CARD 1: MY STAFF ATTENDANCE */}
                {(() => {
                  const staffLocked = !isModuleEnabled(license, 'staffPayroll');
                  return (
                <button
                  id="teacher-home-card-attendance"
                  type="button"
                  onClick={() => handleSelectTeacherTab('staff_attendance')}
                  className={`p-4 sm:p-5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-4 shadow-xs group active:scale-[0.98] ${
                    staffLocked
                      ? 'border-slate-200 bg-slate-50 hover:border-amber-300'
                      : 'border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div
                      className={`w-11 h-11 rounded-xl flex items-center justify-center text-lg shrink-0 transition-transform group-hover:scale-105 ${
                        staffLocked ? 'bg-slate-200 text-slate-600' : 'bg-emerald-100 text-emerald-900'
                      }`}
                    >
                      <i className={staffLocked ? 'fa-solid fa-lock' : 'fa-solid fa-id-card-clip'} aria-hidden="true"></i>
                    </div>
                    {staffLocked ? (
                      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full border bg-amber-100 text-amber-800 border-amber-200">
                        🔒 Pro
                      </span>
                    ) : (
                    <span
                      className={`text-[11px] font-black px-2.5 py-0.5 rounded-full border tabular-nums ${
                        myTodayAttendanceRecord
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                          : 'bg-amber-100 text-amber-900 border-amber-200'
                      }`}
                    >
                      {myTodayAttendanceRecord
                        ? myTodayAttendanceRecord.check_out_time
                          ? currentLang === 'en'
                            ? 'Completed ✓'
                            : 'पूर्ण ✓'
                          : `${currentLang === 'en' ? 'In:' : 'इन:'} ${myTodayAttendanceRecord.check_in_time}`
                        : currentLang === 'en'
                        ? 'Check-In Pending'
                        : 'चेक-इन बाकी'}
                    </span>
                    )}
                  </div>
                  <div>
                    <div className="text-sm font-black text-slate-900 flex items-center justify-between gap-2">
                      <span>{currentLang === 'en' ? '1. My Today Attendance' : '1. मेरी आज की हाजिरी'}</span>
                      <i className={`fa-solid ${staffLocked ? 'fa-lock text-amber-600' : 'fa-chevron-right text-slate-300 group-hover:text-slate-600'} text-xs`} aria-hidden="true"></i>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      {staffLocked
                        ? 'Pro Staff Attendance पैकेज में उपलब्ध'
                        : currentLang === 'en'
                        ? 'School QR check-in, check-out & log'
                        : 'स्कूल QR चेक-इन, चेक-आउट व रिकॉर्ड'}
                    </p>
                  </div>
                </button>
                  );
                })()}

                {/* CARD 2: HOMEWORK & DIARY */}
                <button
                  id="teacher-home-card-homework"
                  type="button"
                  onClick={() => handleSelectTeacherTab('upload')}
                  className="p-4 sm:p-5 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-left transition-all cursor-pointer flex flex-col justify-between gap-4 shadow-xs group active:scale-[0.98]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="w-11 h-11 rounded-xl bg-blue-100 text-blue-900 flex items-center justify-center text-lg shrink-0 transition-transform group-hover:scale-105">
                      <i className="fa-solid fa-cloud-arrow-up" aria-hidden="true"></i>
                    </div>
                    <span className="text-[11px] font-black px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-900 border border-blue-200 tabular-nums">
                      {currentLang === 'en' ? `${homeworkList.length} Saved` : `${homeworkList.length} दर्ज`}
                    </span>
                  </div>
                  <div>
                    <div className="text-sm font-black text-slate-900 flex items-center justify-between gap-2">
                      <span>{currentLang === 'en' ? '2. Upload Homework' : '2. नया होमवर्क डालें'}</span>
                      <i className="fa-solid fa-chevron-right text-xs text-slate-300 group-hover:text-slate-600" aria-hidden="true"></i>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      {currentLang === 'en'
                        ? 'Send daily homework & photos'
                        : 'कक्षा व विषय के अनुसार गृहकार्य भेजें'}
                    </p>
                  </div>
                </button>

                {/* CARD 3: DAILY STUDENT ATTENDANCE */}
                <button
                  id="teacher-home-card-behavior"
                  type="button"
                  onClick={() => handleSelectTeacherTab('student_attendance')}
                  className="p-4 sm:p-5 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-left transition-all cursor-pointer flex flex-col justify-between gap-4 shadow-xs group active:scale-[0.98]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-900 flex items-center justify-center text-lg shrink-0 transition-transform group-hover:scale-105">
                      <i className="fa-solid fa-calendar-check" aria-hidden="true"></i>
                    </div>
                    <span className="text-[11px] font-black px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-200 tabular-nums">
                      {behaviorList.filter((b) => normalizeDateISO(b.Date) === getLocalDateYMD()).length}{' '}
                      {currentLang === 'en' ? 'Today' : 'आज'}
                      {teacherQrAttendanceAllowed ? ' · QR ✓' : ''}
                    </span>
                  </div>
                  <div>
                    <div className="text-sm font-black text-slate-900 flex items-center justify-between gap-2">
                      <span>{currentLang === 'en' ? '3. Student Attendance' : '3. छात्र दैनिक हाजिरी'}</span>
                      <i className="fa-solid fa-chevron-right text-xs text-slate-300 group-hover:text-slate-600" aria-hidden="true"></i>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      {currentLang === 'en'
                        ? 'Fast class register (P/A) & QR scan'
                        : 'तेज़ क्लास हाजिरी रजिस्टर (P/A) व QR स्कैन'}
                    </p>
                  </div>
                </button>

                {/* CARD 4: EXAM ROOM DUTY & SEATING PLAN */}
                {(() => {
                  const seatingLocked = !isModuleEnabled(license, 'examsReports');
                  return (
                <button
                  id="teacher-home-card-seating"
                  type="button"
                  onClick={() => handleSelectTeacherTab('seating_plan')}
                  className={`p-4 sm:p-5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-3.5 shadow-xs group active:scale-[0.98] ${
                    seatingLocked
                      ? 'bg-slate-50 hover:border-amber-300 border-slate-200'
                      : teacherAssignedRooms.length > 0
                      ? 'bg-emerald-50/60 hover:bg-emerald-50 border-emerald-300'
                      : 'bg-white hover:bg-slate-50 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div
                      className={`w-11 h-11 rounded-xl flex items-center justify-center text-lg shrink-0 transition-transform group-hover:scale-105 ${
                        seatingLocked ? 'bg-slate-200 text-slate-600' : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      <i className={seatingLocked ? 'fa-solid fa-lock' : 'fa-solid fa-chair'} aria-hidden="true"></i>
                    </div>
                    {seatingLocked ? (
                      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                        🔒 Pro
                      </span>
                    ) : teacherAssignedRooms.length > 0 ? (
                      <span className="text-[11px] font-black px-2.5 py-0.5 rounded-full bg-emerald-600 text-white tabular-nums">
                        {teacherAssignedRooms.map((r) => `${r.roomNumber} (${r.totalStudents})`).join(', ')}
                      </span>
                    ) : (
                      <span className="text-[11px] font-black px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
                        {currentLang === 'en' ? 'Room Duty' : 'सीटिंग प्लान'}
                      </span>
                    )}
                  </div>
                  <div>
                    <div className="text-sm font-black text-slate-900 flex items-center justify-between gap-2">
                      <span>{currentLang === 'en' ? '4. Exam Room & Seating' : '4. परीक्षा रूम व सीटिंग'}</span>
                      <i className={`fa-solid ${seatingLocked ? 'fa-lock text-amber-600' : 'fa-chevron-right text-slate-300 group-hover:text-slate-600'} text-xs`} aria-hidden="true"></i>
                    </div>
                    {seatingLocked ? (
                      <p className="text-[11px] text-slate-500 mt-1">
                        Pro परीक्षा व सीटिंग पैकेज में उपलब्ध
                      </p>
                    ) : teacherAssignedRooms.length > 0 ? (
                      <div className="mt-1.5 space-y-1">
                        <p className="text-[11px] text-emerald-900 font-bold tabular-nums">
                          {formatExamDateDisplay(teacherAssignedRooms[0].examDate)} ·{' '}
                          {teacherAssignedRooms.reduce((s, r) => s + r.sentCount, 0)}/{teacherAssignedRooms.reduce((s, r) => s + r.totalStudents, 0)} रूम में
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {teacherAssignedRooms
                            .flatMap((rm) => rm.classBreakdown)
                            .slice(0, 4)
                            .map((cb, idx) => (
                              <span
                                key={`${cb.classCode}-${idx}`}
                                className="px-1.5 py-0.5 rounded bg-white border border-emerald-200 text-[10px] font-bold text-slate-800 tabular-nums"
                              >
                                {cb.classLabel}: {cb.count}
                              </span>
                            ))}
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 mt-1">
                        {currentLang === 'en'
                          ? 'View assigned exam room & seating chart'
                          : 'रूम ड्यूटी, सीटिंग चार्ट व बच्चों को भेजें'}
                      </p>
                    )}
                  </div>
                </button>
                  );
                })()}
                </div>

                {/* Quick Link Strip to Behavior & Hygiene Logs */}
                <div className="bg-white rounded-2xl border border-slate-200/90 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs">
                  <div className="flex items-center gap-2.5 text-xs">
                    <span className="w-8 h-8 rounded-lg bg-purple-100 text-purple-800 flex items-center justify-center shrink-0">
                      <i className="fa-solid fa-star"></i>
                    </span>
                    <div>
                      <div className="font-bold text-slate-900">
                        {currentLang === 'en'
                          ? 'Student Behavior, Hygiene & Discipline Logs'
                          : 'छात्र आचरण, ड्रेस, नाखून व अनुशासन (Behavior Logs)'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {currentLang === 'en'
                          ? 'Separated from daily attendance so remarks stay crystal clear'
                          : 'दैनिक हाजिरी से अलग — केवल आचरण व स्वच्छता रिमार्क के लिए'}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSelectTeacherTab('behavior')}
                      className="px-3.5 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
                    >
                      <i className="fa-solid fa-star text-amber-300"></i>
                      <span>
                        {currentLang === 'en'
                          ? `Open Behavior Logs (${behaviorList.filter((b) => !isAttendanceOnlyRecord(b)).length})`
                          : `आचरण लॉग्स खोलें (${behaviorList.filter((b) => !isAttendanceOnlyRecord(b)).length})`}
                      </span>
                    </button>
                    {teacherRecoveryRole !== 'none' && (
                      <button
                        type="button"
                        onClick={() => handleSelectTeacherTab('fee_recovery')}
                        className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs ${
                          isModuleEnabled(license, 'fees')
                            ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                            : 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                        }`}
                      >
                        <i className={`fa-solid ${isModuleEnabled(license, 'fees') ? 'fa-hand-holding-dollar text-amber-300' : 'fa-lock text-amber-700'}`}></i>
                        <span>
                          {!isModuleEnabled(license, 'fees')
                            ? currentLang === 'en'
                              ? 'Fee Recovery (Pro)'
                              : 'फीस वसूली (Pro 🔒)'
                            : currentLang === 'en'
                            ? `Fee Recovery (${teacherRecoveryDueCount})`
                            : `फीस वसूली खोलें (${teacherRecoveryDueCount})`}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 1: UPLOAD HOMEWORK */}
            {teacherPortalTab === 'upload' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-fadeIn">
                {/* Main Form */}
                <div className="lg:col-span-2">
                  <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
                    {/* Alert messages */}
                    {hwSuccessMessage && (
                      <div className="mb-6 p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 text-xs flex items-start gap-3">
                        <div className="w-6 h-6 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0 mt-0.5">
                          <i className="fa-solid fa-check"></i>
                        </div>
                        <div className="flex-1">
                          <h5 className="font-bold text-sm text-emerald-950">Success!</h5>
                          <p className="mt-0.5 text-emerald-800">{hwSuccessMessage}</p>
                        </div>
                        <button
                          onClick={() => setHwSuccessMessage(null)}
                          className="text-emerald-700 hover:text-emerald-900 cursor-pointer font-bold"
                        >
                          ✕
                        </button>
                      </div>
                    )}

                    {hwErrorMessage && (
                      <div className="mb-6 p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-900 text-xs flex items-start gap-3">
                        <i className="fa-solid fa-triangle-exclamation text-rose-600 text-lg mt-0.5"></i>
                        <div className="flex-1">
                          <h5 className="font-bold text-sm text-rose-950">Upload Note</h5>
                          <p className="mt-0.5 text-rose-800">{hwErrorMessage}</p>
                        </div>
                        <button
                          onClick={() => setHwErrorMessage(null)}
                          className="text-rose-700 hover:text-rose-900 cursor-pointer font-bold"
                        >
                          ✕
                        </button>
                      </div>
                    )}

                    <form onSubmit={handleTeacherSubmit} className="space-y-5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {/* Date */}
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1.5">
                            Assignment Date <span className="text-rose-500">*</span>
                          </label>
                          <div className="relative">
                            <input
                              type="date"
                              value={hwDate}
                              onChange={(e) => setHwDate(e.target.value)}
                              required
                              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 text-xs sm:text-sm outline-none transition-all"
                            />
                          </div>
                        </div>

                        {/* Class Selection */}
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1.5">
                            Select Class <span className="text-rose-500">*</span>
                          </label>
                          <select
                            value={hwClass}
                            onChange={(e) => setHwClass(e.target.value)}
                            className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 text-xs sm:text-sm outline-none transition-all bg-white"
                          >
                            {classOptions.map((c) => (
                              <option key={c} value={c}>
                                Class {getClassName(c)} {c !== getClassName(c) ? `(${c})` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {/* Quick Class Selector Chips */}
                      <div>
                        <span className="text-[11px] font-semibold text-slate-500 mb-1.5 block">
                          Quick Class Chips (Class Name):
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {classOptions.slice(0, 14).map(
                            (chip) => (
                              <button
                                key={chip}
                                type="button"
                                onClick={() => setHwClass(chip)}
                                className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                                  hwClass === chip
                                    ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                                    : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                                }`}
                                title={`Class ${getClassName(chip)} (ID: ${chip})`}
                              >
                                {getClassName(chip)}
                              </button>
                            )
                          )}
                        </div>
                      </div>

                      {/* Subject */}
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1.5">
                          Subject <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={hwSubject}
                          onChange={(e) => setHwSubject(e.target.value)}
                          placeholder="e.g. Mathematics, Science, English, Hindi"
                          required
                          className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 text-xs sm:text-sm outline-none transition-all"
                        />
                        {/* Popular subject pills */}
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {[
                            'Mathematics',
                            'Science',
                            'English',
                            'Hindi',
                            'Social Studies',
                            'Computer',
                            'Environmental Studies (EVS)',
                            'Art & Craft',
                          ].map((sub) => (
                            <button
                              key={sub}
                              type="button"
                              onClick={() => setHwSubject(sub)}
                              className="text-[11px] px-2 py-0.5 rounded bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-amber-900 border border-slate-200 transition-colors cursor-pointer"
                            >
                              {sub}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Teacher / Staff Selection (from Users sheet) */}
                      <div>
                        <div className="flex justify-between items-center mb-1.5">
                          <label className="block text-xs font-bold text-slate-700">
                            अध्यापक का नाम (Assigning Teacher / Faculty) <span className="text-rose-500">*</span>
                          </label>
                          <span className="text-[11px] text-slate-400">Users शीट से चयनित</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <select
                            value={activeTeacherName}
                            onChange={(e) => setActiveTeacherName(e.target.value)}
                            className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 text-xs sm:text-sm bg-white"
                          >
                            <option value={teacherUser.Name}>{teacherUser.Name} (Current)</option>
                            {usersList
                              .filter((u) => u.Name && u.Name !== teacherUser.Name)
                              .map((u) => (
                                <option key={u.User_ID || u.Name} value={u.Name}>
                                  {u.Name} ({u.Designation || 'Staff'})
                                </option>
                              ))}
                          </select>
                          <input
                            type="text"
                            value={activeTeacherName}
                            onChange={(e) => setActiveTeacherName(e.target.value)}
                            placeholder="या अन्य अध्यापक का नाम लिखें..."
                            className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 text-xs sm:text-sm outline-none"
                          />
                        </div>
                      </div>

                      {/* Homework Details */}
                      <div>
                        <div className="flex justify-between items-center mb-1.5">
                          <label className="block text-xs font-bold text-slate-700">
                            Homework Details / Questions <span className="text-rose-500">*</span>
                          </label>
                          <span className="text-[11px] text-slate-400">
                            {hwDetail.length} characters
                          </span>
                        </div>
                        <textarea
                          rows={5}
                          value={hwDetail}
                          onChange={(e) => setHwDetail(e.target.value)}
                          placeholder="Write clear instructions, page numbers, exercise problems, or reading requirements..."
                          required
                          className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 text-xs sm:text-sm outline-none transition-all"
                        />
                      </div>

                      {/* Submit Button */}
                      <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3">
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          <i className="fa-solid fa-cloud-arrow-up text-blue-900"></i>
                          Will submit to Google Apps Script Web App API
                        </div>
                        <button
                          type="submit"
                          disabled={hwSubmitting}
                          className="w-full sm:w-auto px-6 py-2.5 bg-gradient-to-r from-[#0c2340] to-[#10316b] hover:from-[#10316b] hover:to-[#0c2340] text-amber-300 hover:text-amber-200 font-bold text-xs sm:text-sm rounded-lg shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                          {hwSubmitting ? (
                            <>
                              <i className="fa-solid fa-spinner fa-spin"></i>
                              <span>Publishing Homework...</span>
                            </>
                          ) : (
                            <>
                              <i className="fa-solid fa-paper-plane"></i>
                              <span>Publish Homework</span>
                            </>
                          )}
                        </button>
                      </div>
                    </form>
                  </div>
                </div>

                {/* Sidebar: Recent Submissions & Instructions */}
                <div className="space-y-5">
                  <div className="bg-amber-50/70 border border-amber-200/80 rounded-2xl p-5">
                    <div className="flex items-center gap-2 text-amber-900 font-bold text-xs mb-2">
                      <i className="fa-solid fa-circle-info text-amber-600"></i>
                      Teacher Submission Guidelines
                    </div>
                    <ul className="text-xs text-amber-950/80 space-y-2 list-disc list-inside">
                      <li>Assignments posted are immediately visible in the Parent Portal.</li>
                      <li>Specify exact exercise numbers or page references.</li>
                      <li>Targeted classes will receive homework tagged for their curriculum.</li>
                    </ul>
                  </div>

                  <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                        Recent Submissions ({homeworkList.slice(0, 5).length})
                      </h4>
                      <button
                        type="button"
                        onClick={() => fetchHomework(false, true)}
                        disabled={loadingHomework}
                        className="text-[11px] text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer font-semibold disabled:opacity-50"
                        title="हालिया होमवर्क रिफ्रेश करें"
                      >
                        <i className={`fa-solid fa-rotate-right ${loadingHomework ? 'fa-spin text-blue-600' : ''}`}></i>
                        <span>{loadingHomework ? 'रिफ्रेश...' : 'रिफ्रेश'}</span>
                      </button>
                    </div>

                    <div className="space-y-3">
                      {homeworkList.slice(0, 5).map((hw, idx) => (
                        <div
                          key={hw.Homework_ID || idx}
                          className="p-3 bg-slate-50 rounded-lg border border-slate-200/60 text-xs hover:border-slate-300 transition-all"
                        >
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-bold text-blue-950">
                              {hw.Subject} • Class {getClassName(hw.Class)}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] text-slate-400">{formatDate(hw.Date)}</span>
                              <button
                                type="button"
                                onClick={() => setHomeworkToDelete(hw)}
                                className="text-slate-400 hover:text-rose-600 p-0.5 rounded transition-colors cursor-pointer"
                                title="यह होमवर्क हटाएं (Delete Homework)"
                              >
                                <i className="fa-solid fa-trash-can text-[11px]"></i>
                              </button>
                            </div>
                          </div>
                          <p className="text-slate-600 line-clamp-2 text-[11px]">
                            {hw.Homework_Detail}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: HOMEWORK TRACKER (छात्र होमवर्क ट्रैकर) */}
            {teacherPortalTab === 'tracker' && (
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-5 animate-fadeIn">
                {/* Header & Metrics */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-4">
                  <div>
                    <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                      <i className="fa-solid fa-list-check text-emerald-600"></i>
                      <span>छात्र होमवर्क ट्रैकर (Student Homework Progress Tracker)</span>
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Homework_Tracker शीट से लाइव प्राप्त रिकॉर्ड्स — छात्र का क्यूआर कोड स्कैन करके या नाम से खोजें
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => fetchHomeworkTracker(true, true)}
                      disabled={loadingHwTracker}
                      className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-all active:scale-95 shadow-2xs"
                      title="होमवर्क ट्रैकर डेटा रिफ्रेश करें"
                    >
                      <i className={`fa-solid fa-rotate-right ${loadingHwTracker ? 'fa-spin text-emerald-600' : ''}`}></i>
                      <span>{loadingHwTracker ? 'रिफ्रेश हो रहा है...' : 'Refresh'}</span>
                    </button>
                  </div>
                </div>

                {/* View Mode Switcher: 1-Click by Assigned Homework vs All Raw Records */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setTeacherTrackerViewMode('by_homework')}
                      className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
                        teacherTrackerViewMode === 'by_homework'
                          ? 'bg-[#0c2340] text-amber-300 shadow-sm ring-2 ring-amber-400/50'
                          : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
                      }`}
                    >
                      <i className="fa-solid fa-list-check text-emerald-400"></i>
                      <span>दिए गए होमवर्क से 1-क्लिक चेकर (Check by HW)</span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black">
                        सरल तरीका
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTeacherTrackerViewMode('all_records')}
                      className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
                        teacherTrackerViewMode === 'all_records'
                          ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                          : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
                      }`}
                    >
                      <i className="fa-solid fa-table-list text-blue-400"></i>
                      <span>समस्त छात्र तालिका व QR स्कैनर</span>
                    </button>
                  </div>
                </div>

                {teacherTrackerViewMode === 'by_homework' ? (
                  <Suspense
                    fallback={
                      <div className="bg-white rounded-2xl p-10 text-center text-slate-500 font-bold border border-slate-200">
                        <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-xl"></i>
                        <span>होमवर्क चेकर लोड हो रहा है...</span>
                      </div>
                    }
                  >
                    <TeacherHomeworkChecker
                      currentUser={teacherUser}
                      homeworkList={homeworkList}
                      students={students}
                      hwTrackerList={hwTrackerList}
                      onSetStudentStatus={handleSetStudentHomeworkStatus}
                      onBulkSetStatus={handleBulkSetHomeworkStatus}
                      getClassName={getClassName}
                      getStudentPhoto={getStudentPhoto}
                      onOpenUploadTab={() => setTeacherPortalTab('upload')}
                    />
                  </Suspense>
                ) : (
                  <>
                {/* Tracker Stats Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[11px] text-slate-500 font-medium">कुल रिकॉर्ड्स (Total Records)</div>
                    <div className="text-lg font-bold text-slate-800 mt-0.5">{teacherFilteredTracker.length}</div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                    <div className="text-[11px] text-emerald-700 font-medium">होमवर्क पूर्ण (Completed)</div>
                    <div className="text-lg font-bold text-emerald-900 mt-0.5">
                      {
                        teacherFilteredTracker.filter(
                          (t) => (t.Last_homework_Status || '').toLowerCase().includes('complete') && !(t.Last_homework_Status || '').toLowerCase().includes('incom')
                        ).length
                      }
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200">
                    <div className="text-[11px] text-rose-700 font-medium">अपूर्ण होमवर्क (Incompleted)</div>
                    <div className="text-lg font-bold text-rose-900 mt-0.5">
                      {
                        teacherFilteredTracker.filter(
                          (t) => (t.Last_homework_Status || '').toLowerCase().includes('incom') || (t.Last_homework_Status || '').toLowerCase().includes('pend')
                        ).length
                      }
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200">
                    <div className="text-[11px] text-blue-700 font-medium">सफलता दर (Completion Rate)</div>
                    <div className="text-lg font-bold text-blue-900 mt-0.5">
                      {teacherFilteredTracker.length > 0
                        ? Math.round(
                            (teacherFilteredTracker.filter(
                              (t) => (t.Last_homework_Status || '').toLowerCase().includes('complete') && !(t.Last_homework_Status || '').toLowerCase().includes('incom')
                            ).length /
                              teacherFilteredTracker.length) *
                              100
                          )
                        : 0}
                      %
                    </div>
                  </div>
                </div>

                {/* Filter and Search Bar */}
                <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
                  <div className="flex-1 flex items-center gap-2 max-w-md">
                    <div className="relative flex-1">
                      <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-xs pointer-events-none">
                        <i className="fa-solid fa-magnifying-glass"></i>
                      </span>
                      <input
                        type="text"
                        value={teacherTrackerSearch}
                        onChange={(e) => setTeacherTrackerSearch(e.target.value)}
                        placeholder="Search student ID, name, or subject..."
                        className="w-full pl-8 pr-8 py-2 rounded-xl border border-slate-300 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 text-xs sm:text-sm outline-none"
                      />
                      {teacherTrackerSearch && (
                        <button
                          onClick={() => setTeacherTrackerSearch('')}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {/* Class Filter */}
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-slate-500">कक्षा:</span>
                      <select
                        value={teacherTrackerClassFilter}
                        onChange={(e) => setTeacherTrackerClassFilter(e.target.value)}
                        className="px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white outline-none font-medium"
                      >
                        <option value="all">समस्त कक्षाएं (All Classes)</option>
                        {classOptions.map((c) => (
                          <option key={c} value={c}>
                            Class {getClassName(c)}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Status Filter */}
                    <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                      <button
                        onClick={() => setTeacherTrackerStatusFilter('all')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                          teacherTrackerStatusFilter === 'all'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        All
                      </button>
                      <button
                        onClick={() => setTeacherTrackerStatusFilter('Completed')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                          teacherTrackerStatusFilter === 'Completed'
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'text-emerald-700 hover:bg-emerald-50'
                        }`}
                      >
                        Completed
                      </button>
                      <button
                        onClick={() => setTeacherTrackerStatusFilter('Incompleted')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                          teacherTrackerStatusFilter === 'Incompleted'
                            ? 'bg-rose-600 text-white shadow-xs'
                            : 'text-rose-700 hover:bg-rose-50'
                        }`}
                      >
                        Incompleted
                      </button>
                    </div>
                  </div>
                </div>

                {/* Table of Tracker Records */}
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-xs text-slate-700">
                    <thead className="bg-[#0c2340] text-amber-300 uppercase tracking-wider text-[10px]">
                      <tr>
                        <th className="px-3 py-3">Student Name & ID</th>
                        <th className="px-3 py-3">Class & Roll</th>
                        <th className="px-3 py-3">Subject</th>
                        <th className="px-3 py-3">Date</th>
                        <th className="px-3 py-3 text-center">Homework Status</th>
                        <th className="px-3 py-3 text-center">Toggle Action</th>
                        <th className="px-3 py-3 text-center">Notify Parent</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {teacherFilteredTracker.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                            <i className="fa-solid fa-clipboard-question text-3xl mb-2 block text-slate-300"></i>
                            <div className="font-bold text-slate-700 text-sm mb-1">
                              इस फ़िल्टर में अभी कोई होमवर्क ट्रैकर रिकॉर्ड नहीं है
                            </div>
                            <p className="text-xs text-slate-500 mb-3 max-w-md mx-auto">
                              छात्र का क्यूआर कोड स्कैन करके अथवा दिए गए होमवर्क से 1-क्लिक चेकर द्वारा स्टेटस मार्क करें।
                            </p>
                          </td>
                        </tr>
                      ) : (
                        teacherFilteredTracker.map((rec, idx) => {
                          const matchedStudent = students.find(
                            (s) =>
                              String(s.Student_ID || '').toLowerCase() === String(rec.Student_ID || '').toLowerCase() ||
                              String(s.Student_ID || '').toLowerCase() === String(rec.ID || '').toLowerCase()
                          );
                          const isDone =
                            (rec.Last_homework_Status || '').toLowerCase().includes('complete') &&
                            !(rec.Last_homework_Status || '').toLowerCase().includes('incom');

                          return (
                            <tr key={rec.ID || idx} className="hover:bg-slate-50 transition-colors">
                              <td className="px-3 py-3">
                                <div className="flex items-center gap-2.5">
                                  <StudentAvatar
                                    student={matchedStudent}
                                    photoUrl={matchedStudent ? getStudentPhoto(matchedStudent) : ''}
                                    size="sm"
                                  />
                                  <div>
                                    <div className="font-bold text-slate-900">
                                      {matchedStudent?.Student_Name || rec.Student_ID || 'Student'}
                                    </div>
                                    <div className="text-[10px] text-slate-400 font-mono">
                                      ID: {rec.Student_ID || rec.ID}
                                    </div>
                                  </div>
                                </div>
                              </td>

                              <td className="px-3 py-3 whitespace-nowrap">
                                <span className="font-semibold text-blue-900">
                                  Class {getClassName(rec.Class || matchedStudent?.Class)}
                                </span>
                                {matchedStudent?.Roll_Number && (
                                  <span className="text-[11px] text-slate-400 block">
                                    Roll No: {matchedStudent.Roll_Number}
                                  </span>
                                )}
                              </td>

                              <td className="px-3 py-3 font-medium text-slate-800">
                                {rec.Subject || 'General'}
                              </td>

                              <td className="px-3 py-3 text-slate-500 whitespace-nowrap">
                                {formatDate(rec.Date)}
                              </td>

                              <td className="px-3 py-3 text-center">
                                <span
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                                    isDone
                                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                      : 'bg-rose-100 text-rose-800 border border-rose-300'
                                  }`}
                                >
                                  <i className={`fa-solid ${isDone ? 'fa-circle-check' : 'fa-circle-xmark'}`}></i>
                                  <span>{isDone ? 'Completed' : 'Incompleted'}</span>
                                </span>
                              </td>

                              <td className="px-3 py-3 text-center whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleToggleHomeworkStatus(rec.ID, rec.Last_homework_Status, rec.Student_ID)}
                                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-2xs ${
                                    isDone
                                      ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                                      : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                  }`}
                                  title="क्लिक करके स्टेटस बदलें"
                                >
                                  {isDone ? 'Mark Incomplete' : 'Mark Completed ✓'}
                                </button>
                              </td>

                              <td className="px-3 py-3 text-center whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const parentPhone = matchedStudent ? String(matchedStudent.Parent_Mobile || '').replace(/\D/g, '') : '';
                                    const studentName = matchedStudent?.Student_Name || rec.Student_ID;
                                    const statusText = isDone ? 'Completed ✅' : 'Incomplete ⚠️';
                                    const msg =
                                      `*${schoolCfg.schoolName} — Daily Homework Update*\n` +
                                      `━━━━━━━━━━━━━━━━━━━━━━\n` +
                                      `*Assalamualaikum, Respected Parent,*\n\n` +
                                      `This is to inform you that your ward *${studentName}* (ID: ${rec.Student_ID}) has the following homework status for *${rec.Date}*:\n\n` +
                                      `📘 *Subject:* ${rec.Subject}\n` +
                                      `📌 *Status:* *${statusText}*\n\n` +
                                      (isDone
                                        ? `Keep encouraging your child for consistent effort.\n_(बच्चे की नियमित मेहनत को इसी तरह प्रोत्साहित करते रहें।)_`
                                        : `Kindly guide your child to complete the pending homework at home today.\n_(कृपया आज घर पर बच्चे का अधूरा होमवर्क अवश्य पूरा करवाएं।)_`) +
                                      `\n━━━━━━━━━━━━━━━━━━━━━━\n` +
                                      `_Warm Regards,_\n` +
                                      `*Academic Office — ${schoolCfg.schoolDisplayName}*`;
                                    const cleanPhone = parentPhone.length === 10 ? `91${parentPhone}` : parentPhone;
                                    const url = cleanPhone
                                      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`
                                      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
                                    window.open(url, '_blank');
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold text-xs border border-emerald-200 flex items-center justify-center gap-1 mx-auto cursor-pointer"
                                  title="अभिभावक को व्हाट्सएप पर सूचना भेजें"
                                >
                                  <i className="fa-brands fa-whatsapp text-emerald-600 text-sm"></i>
                                  <span>WhatsApp</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                </>
              )}
              </div>
            )}

            {/* TAB 3: RECENT SUBMISSIONS FEED */}
            {teacherPortalTab === 'submissions' && (
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4 animate-fadeIn">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                      <i className="fa-solid fa-clock-rotate-left text-blue-600"></i>
                      <span>अपलोड किया गया हाल का होमवर्क (Recent Homework Feed)</span>
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      अध्यापकों द्वारा पोस्ट किए गए हालिया होमवर्क असाइनमेंट्स की सूची
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => fetchHomework(false, true)}
                    disabled={loadingHomework}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-all active:scale-95 shadow-2xs"
                    title="हालिया होमवर्क सूची रिफ्रेश करें"
                  >
                    <i className={`fa-solid fa-rotate-right ${loadingHomework ? 'fa-spin text-blue-600' : ''}`}></i>
                    <span>{loadingHomework ? 'रिफ्रेश हो रहा है...' : 'Refresh Feed'}</span>
                  </button>
                </div>

                {/* Filter Switcher: My Homework vs All Homework */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTeacherSubmissionsFilter('my')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        teacherSubmissionsFilter === 'my'
                          ? 'bg-[#0c2340] text-amber-300 shadow-2xs'
                          : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
                      }`}
                    >
                      <i className="fa-solid fa-user-check mr-1.5 text-emerald-500"></i>
                      <span>
                        केवल मेरे द्वारा दिए गए होमवर्क ({
                          homeworkList.filter((h) =>
                            (h.Teacher || '').toLowerCase().includes((teacherUser.Name || '').toLowerCase())
                          ).length
                        })
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTeacherSubmissionsFilter('all')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        teacherSubmissionsFilter === 'all'
                          ? 'bg-[#0c2340] text-amber-300 shadow-2xs'
                          : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
                      }`}
                    >
                      <i className="fa-solid fa-users mr-1.5 text-blue-500"></i>
                      <span>समस्त स्कूल होमवर्क ({homeworkList.length})</span>
                    </button>
                  </div>
                </div>

                {(() => {
                  const currentTeacher = (teacherUser.Name || '').toLowerCase();
                  const teacherAssignedClasses = parseAssignedClasses(teacherUser.Assigned_Class);
                  const displayedList =
                    teacherSubmissionsFilter === 'my'
                      ? homeworkList.filter(
                          (h) =>
                            (h.Teacher || '').toLowerCase().includes(currentTeacher) ||
                            (teacherAssignedClasses.length > 0 &&
                              teacherAssignedClasses.some(
                                (ac) =>
                                  getClassName(h.Class).toLowerCase() === getClassName(ac).toLowerCase() ||
                                  String(h.Class || '').toLowerCase() === ac.toLowerCase()
                              ))
                        )
                      : homeworkList;

                  if (displayedList.length === 0) {
                    return (
                      <div className="p-8 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200 text-slate-500 text-xs">
                        <i className="fa-solid fa-book-open text-2xl text-slate-300 mb-2 block"></i>
                        {teacherSubmissionsFilter === 'my'
                          ? `आप (${teacherUser.Name}) द्वारा अभी कोई होमवर्क दर्ज नहीं है। आप टैब 1 (Upload Homework) से नया होमवर्क अपलोड कर सकते हैं।`
                          : 'अभी कोई होमवर्क रिकॉर्ड दर्ज नहीं है।'}
                      </div>
                    );
                  }

                  return (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {displayedList.map((hw, idx) => (
                        <div
                          key={hw.Homework_ID || idx}
                          className="p-4 bg-slate-50 rounded-xl border border-slate-200/80 hover:border-blue-300 transition-all space-y-2 relative"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-blue-950 text-sm">
                              {hw.Subject} • Class {getClassName(hw.Class)}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-slate-500 font-medium">{formatDate(hw.Date)}</span>
                              <button
                                type="button"
                                onClick={() => setHomeworkToDelete(hw)}
                                className="text-slate-400 hover:text-rose-600 p-1 rounded-md hover:bg-rose-50 transition-colors cursor-pointer"
                                title="यह होमवर्क हटाएं (Delete Homework)"
                              >
                                <i className="fa-solid fa-trash-can text-xs"></i>
                              </button>
                            </div>
                          </div>
                          <p className="text-xs text-slate-700 whitespace-pre-wrap">{hw.Homework_Detail}</p>
                          <div className="flex items-center justify-between pt-2 border-t border-slate-200 text-[11px] text-slate-500">
                            <span>
                              अध्यापक: <strong className="text-slate-700">{hw.Teacher || 'Faculty'}</strong>
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setTeacherTrackerViewMode('by_homework');
                                  setTeacherPortalTab('tracker');
                                }}
                                className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] flex items-center gap-1 cursor-pointer shadow-2xs transition-all active:scale-95"
                                title="इस होमवर्क के छात्रों का कार्य चेक करें"
                              >
                                <i className="fa-solid fa-list-check"></i>
                                <span>चेक करें</span>
                              </button>
                              <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-semibold text-[10px]">
                                {hw.Target_Type || 'Poori Class'}
                              </span>
                              <button
                                type="button"
                                onClick={() => setSelectedHomeworkDetail(hw)}
                                className="px-2 py-0.5 rounded bg-slate-100 hover:bg-[#0c2340] hover:text-amber-300 text-slate-700 font-semibold transition-all cursor-pointer text-[10px]"
                                title="विवरण देखें"
                              >
                                विवरण
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* TAB 4: SCHOOL NOTICE BOARD FOR TEACHER */}
            {teacherPortalTab === 'notices' && (
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4 animate-fadeIn">
                <SchoolNoticeBoard
                  schoolName={schoolCfg.schoolName}
                  isTeacher={true}
                  notices={schoolNotices}
                  onNoticesUpdate={handleUpdateSchoolNotices}
                />
              </div>
            )}

            {/* TAB 4B: GATE PASS & OTP VERIFICATION FOR TEACHER */}
            {teacherPortalTab === 'gate_pass' && teacherUser && (
              <div className="animate-fadeIn">
                <Suspense
                  fallback={
                    <div className="bg-white rounded-2xl p-10 text-center text-slate-500 font-bold border border-slate-200">
                      <i className="fa-solid fa-circle-notch fa-spin text-blue-900 mr-2"></i>
                      {currentLang === 'en' ? 'Loading Gate Pass Manager...' : 'गेट पास प्रबंधन लोड हो रहा है...'}
                    </div>
                  }
                >
                  <StaffGatePassManager
                    mode="teacher"
                    currentUserName={teacherUser.Name || 'Teacher'}
                    currentLang={currentLang}
                    students={students}
                    passes={gatePassesList}
                    config={gatePassConfig}
                    isRefreshing={gatePassRefreshing}
                    onRefresh={() => refreshGatePasses(true)}
                    onConfigUpdated={setGatePassConfig}
                    onPassChanged={async () => {
                      await refreshGatePasses(true);
                    }}
                    getClassName={getClassName}
                    getStudentPhoto={getStudentPhoto}
                  />
                </Suspense>
              </div>
            )}

            {/* TAB 5A: STUDENT DAILY ATTENDANCE (केवल दैनिक छात्र हाजिरी) */}
            {teacherPortalTab === 'student_attendance' && (
              <div className="space-y-4 animate-fadeIn">
                <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2.5">
                  <div>
                    <h3 className="text-sm sm:text-base font-black text-slate-900 flex items-center gap-2">
                      <i className="fa-solid fa-calendar-check text-emerald-600"></i>
                      <span>{currentLang === 'en' ? 'Daily Student Attendance Register' : 'दैनिक छात्र हाजिरी (केवल उपस्थिति / अनुपस्थिति)'}</span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {currentLang === 'en'
                        ? 'Mark P/A fast here. Use "+ Conduct" only for students who need a hygiene or behavior note.'
                        : 'यहाँ केवल तेज़ P/A हाजिरी लगाएं। किसी विशेष बच्चे का ड्रेस/नाखून या आचरण लिखना हो तो उसी के "+ आचरण" बटन पर टैप करें।'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {teacherQrAttendanceAllowed ? (
                      <button
                        type="button"
                        onClick={() => setQuickQrAttendanceOpen(true)}
                        className="px-3.5 py-2 rounded-xl font-black text-xs bg-gradient-to-r from-blue-700 to-indigo-700 hover:from-blue-800 hover:to-indigo-800 text-white flex items-center gap-2 shadow-sm cursor-pointer transition-all active:scale-95"
                        title={currentLang === 'en' ? 'Scan any student QR across all classes to mark Present immediately' : 'किसी भी कक्षा के छात्र का QR कोड स्कैन करके तुरंत हाजिरी लगाएं'}
                      >
                        <i className="fa-solid fa-qrcode text-amber-300"></i>
                        <span>{currentLang === 'en' ? 'Instant QR Attendance' : '📷 तुरंत QR हाजिरी स्कैनर'}</span>
                      </button>
                    ) : (
                      <span
                        className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-bold flex items-center gap-1.5"
                        title="मैनेजर डैशबोर्ड से अनुमति चालू होने पर ही टीचर QR हाजिरी स्कैनर उपयोग कर सकते हैं"
                      >
                        <i className="fa-solid fa-lock text-slate-400"></i>
                        <span>{currentLang === 'en' ? 'QR Locked' : 'QR हाजिरी लॉक'}</span>
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => handleSelectTeacherTab('behavior')}
                      className="px-3 py-2 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <i className="fa-solid fa-star text-purple-600"></i>
                      <span>{currentLang === 'en' ? 'Behavior Logs →' : 'आचरण लॉग्स देखें →'}</span>
                    </button>
                  </div>
                </div>

                {(() => {
                  const assignedRaw = activeTeacherAssignedClass || teacherUser?.Assigned_Class;
                  const teacherClasses = parseAssignedClasses(assignedRaw);
                  const initialCls = teacherClasses.length > 0 ? teacherClasses[0] : (classOptions[0] || '1');

                  return (
                    <>
                      {teacherClasses.length === 0 && (
                        <div className="p-4 bg-amber-50 border border-amber-300 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900 shadow-2xs">
                          <div className="flex items-center gap-2.5">
                            <div className="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center text-base font-bold shrink-0 shadow-2xs">
                              <i className="fa-solid fa-circle-info"></i>
                            </div>
                            <div>
                              <span className="font-extrabold text-sm block text-amber-950">
                                {currentLang === 'en' ? 'Notice: No Specific Class Assigned Yet' : 'सूचना: अभी कोई विशिष्ट कक्षा असाइन नहीं है'}
                              </span>
                              <span className="text-[11px] text-amber-800">
                                {currentLang === 'en'
                                  ? 'You can select a class from the dropdown below to mark attendance. Contact manager for permanent class assignment.'
                                  : 'आप नीचे क्लास ड्रॉपडाउन से कक्षा चुनकर हाजिरी दर्ज कर सकते हैं। स्थाई कक्षा असाइन करवाने के लिए मैनेजर से संपर्क करें।'}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              fetchUsers();
                              setSyncToastMessage(currentLang === 'en' ? '🔄 Refreshing class assignment...' : '🔄 कक्षा असाइनमेंट रिफ्रेश हो रहा है...');
                            }}
                            className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 font-bold transition-all text-xs shrink-0 cursor-pointer shadow-2xs flex items-center gap-1.5 self-start sm:self-auto"
                          >
                            <i className="fa-solid fa-rotate-right"></i>
                            <span>{currentLang === 'en' ? 'Check Assignment' : 'असाइनमेंट चेक करें'}</span>
                          </button>
                        </div>
                      )}

                      <Suspense
                        fallback={
                          <div className="bg-white rounded-2xl p-10 text-center text-slate-500 font-bold border border-slate-200">
                            <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-xl"></i>
                            <span>क्लास हाजिरी रजिस्टर लोड हो रहा है...</span>
                          </div>
                        }
                      >
                        <ClassroomBulkAttendanceRegister
                          students={students}
                          behaviorRecords={behaviorList}
                          classOptions={classOptions}
                          initialClass={initialCls}
                          allowedClasses={teacherClasses.length > 0 ? teacherClasses : undefined}
                          teacherName={teacherUser?.Name || 'Teacher'}
                          getClassName={getClassName}
                          getStudentPhoto={getStudentPhoto}
                          onSaveBatch={handleSaveBatchBehavior}
                          isEmbedded={true}
                          initialRegisterMode="attendance"
                          lang={currentLang}
                        />
                      </Suspense>
                    </>
                  );
                })()}
              </div>
            )}

            {/* TAB 5B: STUDENT BEHAVIOR & CONDUCT LOGS (केवल आचरण व स्वच्छता रिकॉर्ड) */}
            {teacherPortalTab === 'behavior' && (
              <div className="space-y-4 animate-fadeIn">
                <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm sm:text-base font-black text-slate-900 flex items-center gap-2">
                      <i className="fa-solid fa-star text-purple-600"></i>
                      <span>{currentLang === 'en' ? 'Student Behavior, Hygiene & Discipline' : 'छात्र आचरण, स्वच्छता व अनुशासन (Behavior Logs)'}</span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {currentLang === 'en'
                        ? 'Only genuine hygiene, uniform, discipline & teacher remark logs appear here (separated from daily P/A attendance).'
                        : 'यहाँ केवल वास्तविक ड्रेस, नाखून, अनुशासन व विशेष रिमार्क दिखते हैं — रोज़ की सामान्य हाजिरी अलग टैब में रहती है।'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setQrScannerTarget(null);
                        setQrScannerSubtitle(
                          currentLang === 'en'
                            ? 'Find or scan student to record Behavior & Hygiene'
                            : 'आचरण व अनुशासन दर्ज करने हेतु छात्र खोजें या QR स्कैन करें'
                        );
                        setQrScannerOpen(true);
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-blue-950 text-amber-300 font-black text-xs flex items-center gap-1.5 shadow-xs cursor-pointer transition-all"
                    >
                      <i className="fa-solid fa-plus-circle text-amber-400"></i>
                      <span>{currentLang === 'en' ? '+ Add Behavior Note' : '+ छात्र का आचरण दर्ज करें'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const assignedRaw = activeTeacherAssignedClass || teacherUser?.Assigned_Class;
                        const teacherClasses = parseAssignedClasses(assignedRaw);
                        setBulkAttendanceInitialClass(teacherClasses[0] || classOptions[0] || '1');
                        setBulkAttendanceInitialMode('conduct');
                        setBulkAttendanceModalOpen(true);
                      }}
                      className="px-3.5 py-2 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <i className="fa-solid fa-sparkles text-purple-600"></i>
                      <span>{currentLang === 'en' ? 'Class Conduct Check' : 'पूरी क्लास स्वच्छता जांचें'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectTeacherTab('student_attendance')}
                      className="px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <i className="fa-solid fa-calendar-check text-emerald-600"></i>
                      <span>{currentLang === 'en' ? 'Attendance →' : 'हाजिरी रजिस्टर →'}</span>
                    </button>
                  </div>
                </div>

                {/* Behavior Stats Cards (Manual Conduct & Hygiene only) */}
                {(() => {
                  const manualBeh = behaviorList.filter((b) => !isAttendanceOnlyRecord(b));
                  const needsCareCount = manualBeh.filter(
                    (b) => !b.Is_Bathed || !b.Nails_Clean || !b.Uniform_clean || !b.Discipline
                  ).length;
                  return (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                        <div className="text-[11px] text-slate-500 font-medium">कुल आचरण लॉग्स</div>
                        <div className="text-lg font-bold text-slate-800 mt-0.5">{manualBeh.length}</div>
                      </div>

                      <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                        <div className="text-[11px] text-emerald-700 font-medium">उत्कृष्ट / अनुशासित</div>
                        <div className="text-lg font-bold text-emerald-900 mt-0.5">
                          {manualBeh.filter((b) => b.Discipline && b.Uniform_clean && b.Nails_Clean && b.Is_Bathed).length}
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
                        <div className="text-[11px] text-amber-800 font-medium">सुधार अपेक्षित (Flagged)</div>
                        <div className="text-lg font-bold text-amber-950 mt-0.5">{needsCareCount}</div>
                      </div>

                      <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200">
                        <div className="text-[11px] text-blue-700 font-medium">साफ ड्रेस व स्नान</div>
                        <div className="text-lg font-bold text-blue-900 mt-0.5">
                          {manualBeh.filter((b) => b.Is_Bathed && b.Uniform_clean).length}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Filter and Search Bar */}
                <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
                  <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
                    <div className="flex-1 max-w-md relative">
                      <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-xs pointer-events-none">
                        <i className="fa-solid fa-magnifying-glass"></i>
                      </span>
                      <input
                        type="text"
                        value={behaviorSearch}
                        onChange={(e) => setBehaviorSearch(e.target.value)}
                        placeholder="छात्र का नाम, ID या रिमार्क खोजें..."
                        className="w-full pl-8 pr-8 py-2 rounded-xl border border-slate-300 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 text-xs sm:text-sm outline-none"
                      />
                      {behaviorSearch && (
                        <button
                          onClick={() => setBehaviorSearch('')}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
                        >
                          ✕
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* Class Filter */}
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-slate-500">कक्षा:</span>
                        {(() => {
                          const assignedList = parseAssignedClasses(teacherUser?.Assigned_Class);
                          if (assignedList.length === 1) {
                            return (
                              <div className="px-3 py-1.5 rounded-xl bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold flex items-center gap-1.5 shadow-2xs">
                                <i className="fa-solid fa-lock text-amber-700"></i>
                                <span>Class {getClassName(assignedList[0])}</span>
                              </div>
                            );
                          }
                          const opts = assignedList.length > 1 ? assignedList : classOptions;
                          return (
                            <select
                              value={behaviorClassFilter}
                              onChange={(e) => setBehaviorClassFilter(e.target.value)}
                              className="px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white outline-none font-medium"
                            >
                              <option value="all">
                                {assignedList.length > 1 ? `मेरी समस्त कक्षाएं (${assignedList.length})` : 'समस्त कक्षाएं (All)'}
                              </option>
                              {opts.map((c) => (
                                <option key={c} value={c}>
                                  Class {getClassName(c)}
                                </option>
                              ))}
                            </select>
                          );
                        })()}
                      </div>

                      {/* Date Filter */}
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-slate-500">दिनांक:</span>
                        <input
                          type="date"
                          value={behaviorDateFilter}
                          onChange={(e) => setBehaviorDateFilter(e.target.value)}
                          className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs bg-white outline-none"
                        />
                        {behaviorDateFilter && (
                          <button
                            onClick={() => setBehaviorDateFilter('')}
                            className="text-xs text-slate-400 hover:text-slate-700 font-bold px-1"
                            title="क्लियर करें"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Behavior Records Table */}
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full text-left text-xs text-slate-700">
                      <thead className="bg-[#0c2340] text-amber-300 uppercase tracking-wider text-[10px]">
                        <tr>
                          <th className="px-3 py-3">Student Name & ID</th>
                          <th className="px-3 py-3">Class</th>
                          <th className="px-3 py-3">Date</th>
                          <th className="px-3 py-3 text-center">Cleanliness (स्नान/ड्रेस/नाखून)</th>
                          <th className="px-3 py-3 text-center">Discipline & Manners</th>
                          <th className="px-3 py-3">Remark</th>
                          <th className="px-3 py-3 text-center">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 bg-white">
                        {(() => {
                          const filtered = behaviorList.filter((b) => {
                            if (isAttendanceOnlyRecord(b)) return false;
                            const matchedStudent = students.find(
                              (s) => String(s.Student_ID || '').toLowerCase() === String(b.Student_ID || '').toLowerCase()
                            );
                            const searchMatch =
                              !behaviorSearch ||
                              String(b.Student_ID || '').toLowerCase().includes(behaviorSearch.toLowerCase()) ||
                              String(b.Remark || '').toLowerCase().includes(behaviorSearch.toLowerCase()) ||
                              (matchedStudent && String(matchedStudent.Student_Name || '').toLowerCase().includes(behaviorSearch.toLowerCase()));

                            const teacherAssignedList = parseAssignedClasses(teacherUser?.Assigned_Class);
                            let classMatch = false;

                            if (teacherAssignedList.length > 0) {
                              if (behaviorClassFilter !== 'all') {
                                const target = behaviorClassFilter.toLowerCase();
                                classMatch =
                                  String(b.Class || '').toLowerCase() === target ||
                                  getClassName(b.Class).toLowerCase() === target ||
                                  getClassName(b.Class).toLowerCase() === getClassName(target).toLowerCase() ||
                                  (Boolean(matchedStudent) && (
                                    String(matchedStudent?.Class || '').toLowerCase() === target ||
                                    getClassName(matchedStudent?.Class).toLowerCase() === target ||
                                    getClassName(matchedStudent?.Class).toLowerCase() === getClassName(target).toLowerCase()
                                  ));
                              } else {
                                classMatch = teacherAssignedList.some((ac) => {
                                  const target = ac.toLowerCase();
                                  return (
                                    String(b.Class || '').toLowerCase() === target ||
                                    getClassName(b.Class).toLowerCase() === target ||
                                    getClassName(b.Class).toLowerCase() === getClassName(target).toLowerCase() ||
                                    (Boolean(matchedStudent) && (
                                      String(matchedStudent?.Class || '').toLowerCase() === target ||
                                      getClassName(matchedStudent?.Class).toLowerCase() === target ||
                                      getClassName(matchedStudent?.Class).toLowerCase() === getClassName(target).toLowerCase()
                                    ))
                                  );
                                });
                              }
                            } else {
                              const effectiveClassTarget = behaviorClassFilter !== 'all' ? behaviorClassFilter.toLowerCase() : null;
                              classMatch = !effectiveClassTarget ||
                                String(b.Class || '').toLowerCase() === effectiveClassTarget ||
                                getClassName(b.Class).toLowerCase() === effectiveClassTarget ||
                                getClassName(b.Class).toLowerCase() === getClassName(effectiveClassTarget).toLowerCase() ||
                                (Boolean(matchedStudent) && (
                                  String(matchedStudent?.Class || '').toLowerCase() === effectiveClassTarget ||
                                  getClassName(matchedStudent?.Class).toLowerCase() === effectiveClassTarget ||
                                  getClassName(matchedStudent?.Class).toLowerCase() === getClassName(effectiveClassTarget).toLowerCase()
                                ));
                            }

                            const dateMatch =
                              !behaviorDateFilter ||
                              String(b.Date || '').includes(behaviorDateFilter) ||
                              String(b.Date || '') === behaviorDateFilter;

                            return searchMatch && classMatch && dateMatch;
                          });

                          if (filtered.length === 0) {
                            return (
                              <tr>
                                <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                                  <i className="fa-solid fa-star text-2xl mb-2 block text-purple-300"></i>
                                  कोई आचरण या स्वच्छता लॉग नहीं मिला। ऊपर &ldquo;+ छात्र का आचरण दर्ज करें&rdquo; पर क्लिक करें।
                                </td>
                              </tr>
                            );
                          }

                          return filtered.map((rec, idx) => {
                            const matchedStudent = students.find(
                              (s) => String(s.Student_ID || '').toLowerCase() === String(rec.Student_ID || '').toLowerCase()
                            );

                            return (
                              <tr key={rec.Behavior_ID || idx} className="hover:bg-slate-50 transition-colors">
                                <td className="px-3 py-3">
                                  <div className="flex items-center gap-2.5">
                                    <StudentAvatar
                                      student={matchedStudent}
                                      photoUrl={matchedStudent ? getStudentPhoto(matchedStudent) : ''}
                                      size="sm"
                                    />
                                    <div>
                                      <div className="font-bold text-slate-900">
                                        {matchedStudent?.Student_Name || rec.Student_ID || 'Student'}
                                      </div>
                                      <div className="text-[10px] text-slate-400 font-mono">
                                        ID: {rec.Student_ID}
                                      </div>
                                    </div>
                                  </div>
                                </td>

                                <td className="px-3 py-3 whitespace-nowrap font-semibold text-blue-900">
                                  Class {getClassName(rec.Class || matchedStudent?.Class)}
                                </td>

                                <td className="px-3 py-3 text-slate-500 whitespace-nowrap">
                                  {formatDate(rec.Date)}
                                </td>

                                <td className="px-3 py-3 text-center">
                                  <div className="flex items-center justify-center gap-1.5 text-[11px]">
                                    <span
                                      title={rec.Is_Bathed ? 'स्नान किया (Bathed)' : 'स्नान नहीं किया'}
                                      className={`px-1.5 py-0.5 rounded ${
                                        rec.Is_Bathed ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-400 line-through'
                                      }`}
                                    >
                                      🚿 स्नान
                                    </span>
                                    <span
                                      title={rec.Uniform_clean ? 'साफ ड्रेस (Clean Uniform)' : 'ड्रेस गंदी'}
                                      className={`px-1.5 py-0.5 rounded ${
                                        rec.Uniform_clean ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-400 line-through'
                                      }`}
                                    >
                                      👕 ड्रेस
                                    </span>
                                    <span
                                      title={rec.Nails_Clean ? 'नाखून कटे (Nails Clean)' : 'नाखून बड़े'}
                                      className={`px-1.5 py-0.5 rounded ${
                                        rec.Nails_Clean ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-400 line-through'
                                      }`}
                                    >
                                      ✂️ नाखून
                                    </span>
                                  </div>
                                </td>

                                <td className="px-3 py-3 text-center">
                                  <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold text-[11px]">
                                    {rec.Good_Manners || (rec.Discipline ? 'उत्कृष्ट' : 'सुधार आवश्यक')}
                                  </span>
                                </td>

                                <td className="px-3 py-3 text-slate-700 max-w-xs truncate" title={rec.Remark}>
                                  {rec.Remark || '—'}
                                </td>

                                <td className="px-3 py-3 text-center whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (matchedStudent) {
                                        setSelectedBehaviorStudent(matchedStudent);
                                        setBehaviorModalOpen(true);
                                      }
                                    }}
                                    className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold rounded-lg text-xs border border-indigo-200 cursor-pointer"
                                  >
                                    अपडेट करें
                                  </button>
                                </td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 6: STAFF ATTENDANCE & QR CHECK-IN (स्टाफ हाजिरी) */}
            {teacherPortalTab === 'staff_attendance' && teacherUser && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-10 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-xl"></i>
                    <span>स्टाफ उपस्थिति पोर्टल लोड हो रहा है...</span>
                  </div>
                }
              >
                <StaffAttendanceView
                  currentUser={teacherUser}
                  allStaffUsers={usersList}
                  attendanceRecords={staffAttendanceList}
                  onOpenScanner={() => setIsStaffAttendanceScannerOpen(true)}
                  onOpenSchoolQr={() => setIsSchoolQrModalOpen(true)}
                  onManualCheckIn={handleStaffCheckInSuccess}
                  onRefresh={() => fetchStaffAttendance(false)}
                  isLoading={loadingStaffAttendance}
                  isManager={false}
                />
              </Suspense>
            )}

            {/* TAB 7: TEACHER PERFORMANCE LEADERBOARD & TEACHER OF THE YEAR */}
            {teacherPortalTab === 'performance' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>शिक्षक प्रदर्शन लीडरबोर्ड लोड हो रहा है...</span>
                  </div>
                }
              >
                <TeacherPerformanceDashboard
                  users={usersList}
                  isTeacherView={true}
                  loggedTeacherId={teacherUser?.User_ID || teacherUser?.Username}
                  loggedUser={teacherUser}
                  homeworkList={homeworkList}
                  homeworkTrackerList={hwTrackerList}
                  staffAttendanceList={staffAttendanceList}
                  behaviorList={behaviorList}
                  students={students}
                  examMarks={examMarksList}
                  reportCardMeta={reportCardMetaMap}
                  pendingMarks={reportCardWorkflow.pendingMarks}
                  classMap={classMap}
                  academicsConfig={academicsConfig}
                />
              </Suspense>
            )}

            {/* TAB 8: TEACHER WEEKLY SYLLABUS PLANNER & TRACKER */}
            {teacherPortalTab === 'syllabus' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>साप्ताहिक पाठ्यक्रम ट्रैकर लोड हो रहा है...</span>
                  </div>
                }
              >
                <TeacherSyllabusPlanner
                  currentUser={teacherUser}
                  allTeachers={usersList}
                  isManager={false}
                />
              </Suspense>
            )}

            {/* TAB 9: WEEKLY SUBJECT TEST & STUDENT TEST MARKS (25 PTS) */}
            {teacherPortalTab === 'weekly_tests' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>साप्ताहिक विषय टेस्ट ट्रैकर लोड हो रहा है...</span>
                  </div>
                }
              >
                <WeeklySubjectTestManager
                  currentUser={teacherUser}
                  allTeachers={usersList}
                  students={students}
                  classMap={classMap}
                  academicsConfig={academicsConfig}
                  marksEntryMode={reportCardWorkflow.accessConfig?.marksEntryMode}
                  isManager={false}
                  onTestsUpdated={(tests) => setWeeklyTestsList(tests)}
                />
              </Suspense>
            )}

            {/* TAB 10: DIGITAL REPORT CARD & EXAM MARKS (WEEKLY + QUARTERLY + HALF-YEARLY + ANNUAL) */}
            {teacherPortalTab === 'report_card' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>डिजिटल मार्कशीट व रिपोर्ट कार्ड लोड हो रहा है...</span>
                  </div>
                }
              >
                <ReportCardManagerView
                  students={students}
                  users={usersList}
                  behaviorList={behaviorList}
                  weeklyTests={weeklyTestsList}
                  examMarks={examMarksList}
                  homeworkTracker={hwTrackerList}
                  reportCardMeta={reportCardMetaMap}
                  onExamMarksUpdated={(marks) => setExamMarksList(marks)}
                  onReportCardMetaUpdated={(meta) => setReportCardMetaMap(meta)}
                  accessConfig={reportCardWorkflow.accessConfig}
                  pendingMarks={reportCardWorkflow.pendingMarks}
                  pendingMeta={reportCardWorkflow.pendingMeta}
                  onWorkflowUpdated={(snap) => setReportCardWorkflow(snap)}
                  currentUser={{
                    id: teacherUser.User_ID,
                    name: teacherUser.Name,
                    role: teacherUser.Designation || 'Teacher',
                    assignedClass: activeTeacherAssignedClass || teacherUser.Assigned_Class || '',
                  }}
                  isManager={false}
                  classMap={classMap}
                  academicsConfig={academicsConfig}
                />
              </Suspense>
            )}
            {/* TAB 11: EXAM SEATING PLAN (TEACHER ALLOCATION -> MANAGER CONFIRMATION) */}
            {teacherPortalTab === 'seating_plan' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>एग्जाम सीटिंग प्लान लोड हो रहा है...</span>
                  </div>
                }
              >
                <ExamSeatingPlanView
                  students={students}
                  config={hallPassConfig}
                  getClassName={getClassName}
                  userRole="teacher"
                  currentUserName={teacherUser.Name}
                  currentUserId={teacherUser.User_ID}
                  users={usersList}
                  initialSubTab={teacherAssignedRooms.length > 0 ? 'my_room' : undefined}
                />
              </Suspense>
            )}

            {/* TAB 12: MY TIMETABLE, WORKLOAD & FREE TEACHER FINDER */}
            {teacherPortalTab === 'timetable' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>मेरा टाइमटेबल लोड हो रहा है...</span>
                  </div>
                }
              >
                <TeacherTimetableView
                  config={academicsConfig}
                  teacherUser={teacherUser}
                  allUsers={usersList}
                  classMap={classMap}
                  getClassName={getClassName}
                  currentLang={currentLang}
                  onConfigUpdated={(nextCfg) => setAcademicsConfig(nextCfg)}
                  initialViewMode={timetableInitialMode}
                />
              </Suspense>
            )}

            {/* TAB 13: MANAGER ASSIGNMENTS FULL INBOX */}
            {teacherPortalTab === 'assignments' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>असाइनमेंट सूची लोड हो रही है...</span>
                  </div>
                }
              >
                <TeacherAssignmentsPanel
                  config={academicsConfig}
                  teacherUser={teacherUser}
                  teacherAssignedRooms={teacherAssignedRooms}
                  mode="full_page"
                  onOpenTargetModule={handleOpenTeacherTargetFromAssignment}
                  onConfigUpdated={(nextCfg) => setAcademicsConfig(nextCfg)}
                  currentLang={currentLang}
                />
              </Suspense>
            )}

            {/* TAB 14: FEE RECOVERY MODULE (ROLE-CONTROLLED BY ADMIN/MANAGER) */}
            {teacherPortalTab === 'fee_recovery' && teacherRecoveryRole !== 'none' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-emerald-600 mr-2 text-2xl"></i>
                    <span>फीस वसूली पैनल लोड हो रहा है...</span>
                  </div>
                }
              >
                <FeeRecoveryWorkspace
                  students={students}
                  feeRecords={feeRecords}
                  feePromises={feePromises}
                  usersList={usersList}
                  currentUser={teacherUser}
                  effectiveRole={teacherRecoveryRole}
                  snapshot={feeRecoverySnapshot}
                  onSnapshotUpdated={setFeeRecoverySnapshot}
                  onPromisesUpdated={setFeePromises}
                  getClassName={getClassName}
                  onOpenAddFeeModal={
                    teacherRecoveryRole === 'fee_incharge' || teacherRecoveryRole === 'admin'
                      ? (studentId) => {
                          setAddFeeInitialStudentId(studentId);
                          setAddFeeModalOpen(true);
                        }
                      : undefined
                  }
                  onRefreshFees={fetchFeeCollection}
                />
              </Suspense>
            )}

            {/* TAB 15: STUDENT PROGRESS & 90-DAY FLN ASSESSMENT */}
            {teacherPortalTab === 'student_progress' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-emerald-600 mr-2 text-2xl"></i>
                    <span>विद्यार्थी प्रगति व 90-दिन FLN ट्रैकर लोड हो रहा है...</span>
                  </div>
                }
              >
                <StudentProgressFLNView
                  students={students}
                  behaviorList={behaviorList}
                  homeworkTracker={hwTrackerList}
                  classMap={classMap}
                  academicsConfig={academicsConfig}
                  isManager={false}
                  currentUser={{
                    id: teacherUser.User_ID,
                    name: teacherUser.Name,
                    role: teacherUser.Designation || 'Teacher',
                    assignedClass: activeTeacherAssignedClass || teacherUser.Assigned_Class || '',
                    assignedSubjects: teacherUser.Assigned_Subjects || '',
                  }}
                />
              </Suspense>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* 4. MANAGER DASHBOARD                                                      */}
        {/* ========================================================================= */}
        {activeTab === 'manager' && !managerUser && (
          <div className="max-w-md mx-auto my-8 animate-fadeIn">
            {/* Back button to return to Role Selection */}
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-700 hover:text-blue-900 bg-white hover:bg-slate-100 border border-slate-200 px-3.5 py-2 rounded-xl transition-all cursor-pointer shadow-xs mb-4"
            >
              <i className="fa-solid fa-arrow-left"></i>
              <span>{currentLang === 'en' ? 'Back to Role Selection' : 'वापस जाएं'}</span>
            </button>

            <div className="bg-white rounded-3xl shadow-xl border-2 border-[#c7d2fe] overflow-hidden">
              {/* Top Banner */}
              <div className="bg-gradient-to-r from-[#1e3a8a] via-[#312e81] to-[#4338ca] p-6 text-white text-center relative border-b-4 border-[#fbbf24]">
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#fbbf24] to-[#f97316] text-[#0f172a] flex items-center justify-center mx-auto mb-3 shadow-lg border-2 border-[#fde68a] text-2xl font-black">
                  <i className="fa-solid fa-user-tie"></i>
                </div>
                <span className="inline-block px-3 py-0.5 rounded-full bg-[#fde047] text-[#0f172a] text-[11px] font-black tracking-wide uppercase mb-1">
                  {currentLang === 'en' ? 'Manager / Principal Portal' : 'प्रबंधक / प्रधानाचार्य पोर्टल'}
                </span>
                <h3 className="text-xl font-extrabold tracking-tight">
                  {currentLang === 'en' ? 'Manager / Principal Login' : 'स्कूल मैनेजर / प्रिंसिपल लॉगिन'}
                </h3>
                <p className="text-xs text-[#e0e7ff] mt-1">
                  {currentLang === 'en'
                    ? 'Login to access administrative records, fees & staff overview'
                    : 'प्रशासनिक रिकॉर्ड्स, फीस व स्टाफ विवरण देखने हेतु लॉगिन करें'}
                </p>
              </div>

              {/* Login Form */}
              <form onSubmit={handleManagerLogin} className="p-6 space-y-4">
                {managerLoginError && (
                  <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-start gap-2.5">
                    <i className="fa-solid fa-triangle-exclamation text-rose-600 text-sm mt-0.5 shrink-0"></i>
                    <div className="flex-1">
                      <div className="font-bold">
                        {currentLang === 'en' ? 'Login Failed' : 'लॉगिन त्रुटि'}
                      </div>
                      <div className="mt-0.5">{managerLoginError}</div>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {currentLang === 'en' ? 'Username, Mobile Number or User ID' : 'यूजरनेम, मोबाइल नंबर या यूजर आईडी'}
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-sm pointer-events-none">
                      <i className="fa-solid fa-user"></i>
                    </span>
                    <input
                      type="text"
                      value={managerLoginInput}
                      onChange={(e) => {
                        setManagerLoginInput(e.target.value);
                        if (managerLoginError) setManagerLoginError(null);
                      }}
                      placeholder={
                        currentLang === 'en' ? 'e.g. admin or 10-digit mobile' : 'उदा. admin या 10-अंकीय मोबाइल'
                      }
                      required
                      className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20 text-xs sm:text-sm outline-none transition-all"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {currentLang === 'en' ? 'Password' : 'पासवर्ड'}
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-sm pointer-events-none">
                      <i className="fa-solid fa-lock"></i>
                    </span>
                    <input
                      type={showManagerPassword ? 'text' : 'password'}
                      value={managerPasswordInput}
                      onChange={(e) => {
                        setManagerPasswordInput(e.target.value);
                        if (managerLoginError) setManagerLoginError(null);
                      }}
                      placeholder={
                        currentLang === 'en' ? 'Enter your secret password' : 'अपना गुप्त पासवर्ड दर्ज करें'
                      }
                      required
                      className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20 text-xs sm:text-sm outline-none transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowManagerPassword(!showManagerPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
                    >
                      <i className={`fa-solid ${showManagerPassword ? 'fa-eye-slash' : 'fa-eye'}`}></i>
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={managerLoginSubmitting || loadingUsers}
                  className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm rounded-xl shadow-md shadow-indigo-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {managerLoginSubmitting || loadingUsers ? (
                    <>
                      <i className="fa-solid fa-spinner fa-spin"></i>
                      <span>{currentLang === 'en' ? 'Verifying...' : 'सत्यापित किया जा रहा है...'}</span>
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-arrow-right-to-bracket"></i>
                      <span>
                        {currentLang === 'en'
                          ? 'Login to Manager / Principal Portal'
                          : 'मैनेजर / प्रिंसिपल पोर्टल में लॉगिन करें'}
                      </span>
                    </>
                  )}
                </button>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-700 flex items-start gap-2 mt-2">
                  <i className="fa-solid fa-shield-halved text-indigo-600 text-xs mt-0.5 shrink-0"></i>
                  <div>
                    <span className="font-bold">
                      {currentLang === 'en' ? 'Security Notice:' : 'सुरक्षा सूचना:'}
                    </span>{' '}
                    {currentLang === 'en'
                      ? "Credentials are verified via Google Sheet ('Users'). Only users with Manager or Principal role can sign in here."
                      : "क्रेडेंशियल्स Google Sheet ('Users') के अनुसार मान्य हैं। केवल Manager या Principal पदनाम वाले उपयोगकर्ता ही इस पोर्टल में लॉगिन कर सकते हैं।"}
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}

        {activeTab === 'manager' && managerUser && (() => {
          const handleSelectManagerTab = (tab: ManagerTabId, preserveAcademicsSubTab = false) => {
            const reqMod = getRequiredModuleForManagerTab(tab);
            if (!isModuleEnabled(license, reqMod)) {
              setUpgradeModalModule(reqMod);
              return;
            }
            if (tab === 'academics' && !preserveAcademicsSubTab) {
              setAcademicsInitialSubTab('timetable');
            }
            if (tab === 'academics' || tab === 'teacherAssignments') {
              fetchAcademicsConfigFromServer(true)
                .then((cfg) => {
                  if (cfg) setAcademicsConfig(cfg);
                })
                .catch(() => {});
            }
            if (tab === 'reportCards') {
              fetchReportCardAllData(false);
            } else if (tab === 'hallPass') {
              ensureHallPassConfigLoaded(false);
            } else if (tab === 'attendance') {
              syncTeacherQrAttendanceAccess(false, false);
            } else if (tab === 'parentReviews') {
              refreshParentReviews(false);
            } else if (tab === 'gatePass') {
              refreshGatePasses(true).catch(() => {});
            }
            setManagerTab(tab);
          };

          const activeMenuMeta =
            managerTab === 'home'
              ? null
              : MANAGER_MENU_ITEMS.find((m) => m.id === managerTab) || null;

          const managerAssignmentsSubmittedCount = (academicsConfig.teacherAssignments || [])
            .filter((a) => a.sessionId === academicsConfig.activeSessionId && !a.isClosed)
            .reduce(
              (sum, a) =>
                sum +
                Object.values(a.submissions || {}).filter(
                  (s) => (s as { status?: string })?.status === 'submitted'
                ).length,
              0
            );

          const activeModuleBadge =
            managerTab === 'students'
              ? `${filteredStudents.length}`
              : managerTab === 'homework'
              ? `${filteredHomework.length}`
              : managerTab === 'behavior'
              ? `${filteredManagerBehavior.length}`
              : managerTab === 'fees'
              ? `${filteredManagerFees.length}`
              : managerTab === 'users'
              ? `${filteredUsers.length}`
              : managerTab === 'staffAttendance'
              ? 'लाइव'
              : managerTab === 'vanTracking'
              ? 'GPS'
              : managerTab === 'attendance'
              ? 'कैलेंडर'
              : managerTab === 'notices'
              ? `${schoolNotices.length}`
              : managerTab === 'autoTransport'
              ? 'रूट्स'
              : managerTab === 'teacherPerformance'
              ? '100 Pts'
              : managerTab === 'reportCards'
              ? 'PDF'
              : managerTab === 'hallPass'
              ? '9/A4'
              : managerTab === 'academics'
              ? (() => {
                  const pCnt = (academicsConfig.teacherProposals || []).filter(
                    (p) => p.sessionId === academicsConfig.activeSessionId && p.status === 'pending'
                  ).length;
                  return pCnt > 0 ? `${pCnt} Pending · ${academicsConfig.activeSessionId}` : `ERP · ${academicsConfig.activeSessionId}`;
                })()
              : managerTab === 'teacherAssignments'
              ? managerAssignmentsSubmittedCount > 0
                ? `${managerAssignmentsSubmittedCount} Review · Tasks`
                : 'Assign & Track'
              : managerTab === 'parentReviews'
              ? `${parentReviewsList.length}`
              : managerTab === 'student_progress'
              ? 'FLN 90d'
              : '';

          const pendingTeacherProposalsCount = (academicsConfig.teacherProposals || []).filter(
            (p) => p.sessionId === academicsConfig.activeSessionId && p.status === 'pending'
          ).length;

          return (
          <div className="space-y-5 animate-fadeIn">
            {/* Flush Left-Wall Slide-Out Navigation Drawer */}
            <ManagerLeftSidebar
              isOpen={isManagerMenuOpen}
              onClose={() => setIsManagerMenuOpen(false)}
              activeTab={managerTab}
              onSelectTab={handleSelectManagerTab}
              managerName={managerUser.Name}
              onOpenQrAttendance={() => {
                handleSelectManagerTab('attendance');
                setQuickQrAttendanceOpen(true);
              }}
              onOpenQrSearch={() => {
                setQrScannerTarget('managerStudents');
                setQrScannerSubtitle('प्रबंधक: छात्र खोजें (QR स्कैन, नाम, ID या मोबाइल द्वारा)');
                setQrScannerOpen(true);
              }}
              onOpenSheetSync={() => setSheetSyncModalOpen(true)}
              onOpenParentAppQr={() => setParentAppQrModalOpen(true)}
              onOpenSchoolProfile={() => setSchoolProfileModalOpen(true)}
              license={license}
              counts={{
                students: filteredStudents.length,
                homework: filteredHomework.length,
                behavior: filteredManagerBehavior.length,
                fees: filteredManagerFees.length,
                users: filteredUsers.length,
                notices: schoolNotices.length,
                parentReviews: parentReviewsList.length,
                reportCardsPending:
                  reportCardWorkflow.pendingMarks.length +
                  Object.keys(reportCardWorkflow.pendingMeta || {}).length,
                academicsPendingProposals: pendingTeacherProposalsCount,
                teacherAssignmentsSubmitted: managerAssignmentsSubmittedCount,
                gatePassPending: gatePassesList.filter((gp) => gp.status === 'Pending').length,
              }}
            />

            {/* Single Left-Wall Menu Trigger + Active Context Bar */}
            <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] rounded-2xl shadow-md border-2 border-[#c7d2fe] pr-3 py-1.5 pl-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  id="manager-left-wall-trigger"
                  onClick={() => setIsManagerMenuOpen(true)}
                  className="-ml-4 sm:-ml-6 lg:-ml-8 pl-4 sm:pl-5 pr-3.5 py-2.5 bg-[#4f46e5] bg-[linear-gradient(90deg,#4f46e5_0%,#7c3aed_100%)] hover:bg-[#4338ca] text-[#ffffff] font-extrabold text-xs sm:text-sm rounded-r-xl rounded-l-none flex items-center gap-2 shadow-md cursor-pointer transition-all whitespace-nowrap shrink-0"
                  title="प्रबंधन मेन्यू खोलें"
                >
                  <i className="fa-solid fa-ellipsis-vertical text-sm text-[#fde047]" aria-hidden="true"></i>
                  <span>मेनू</span>
                </button>

                {managerTab !== 'home' && (
                  <button
                    type="button"
                    onClick={() => handleSelectManagerTab('home')}
                    className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                    title="प्रबंधक होम पेज (5 कार्ड्स) पर वापस जाएं"
                  >
                    <i className="fa-solid fa-arrow-left text-[11px]" aria-hidden="true"></i>
                    <span>होम पेज</span>
                  </button>
                )}

                <div className="flex items-center gap-2 min-w-0 pl-1.5 border-l border-slate-200">
                  {managerTab === 'home' ? (
                    <div className="min-w-0">
                      <h2 className="text-xs sm:text-sm font-bold text-slate-900 truncate flex items-center gap-1.5">
                        <i className="fa-solid fa-house text-indigo-600" aria-hidden="true"></i>
                        <span>प्रबंधक होम पेज (Manager Overview)</span>
                      </h2>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs sm:text-sm text-slate-900 font-bold truncate flex items-center gap-1.5">
                        {activeMenuMeta && (
                          <i className={`${activeMenuMeta.iconClass} ${activeMenuMeta.accentText}`} aria-hidden="true"></i>
                        )}
                        <span className="truncate">{activeMenuMeta?.title || managerTab}</span>
                      </span>
                      {activeModuleBadge && (
                        <span className="text-xs font-bold text-indigo-600 tabular-nums whitespace-nowrap shrink-0">
                          · {activeModuleBadge}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setSchoolProfileModalOpen(true)}
                  className="px-2.5 sm:px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-[#0c2340] rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  title={
                    isOwnerToolsEnabled(schoolCfg)
                      ? 'स्कूल का नाम, पता, GPS व नए स्कूल के लिए Clone सेटअप'
                      : 'स्कूल का नाम, पता, फ़ोन व कैंपस GPS प्रोफ़ाइल सेटिंग्स'
                  }
                >
                  <i className="fa-solid fa-school-flag text-xs" aria-hidden="true"></i>
                  <span className="hidden md:inline">
                    {isOwnerToolsEnabled(schoolCfg) ? 'स्कूल सेटिंग्स / Clone' : 'स्कूल प्रोफ़ाइल'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleSelectManagerTab('attendance');
                    setQuickQrAttendanceOpen(true);
                  }}
                  className="px-2.5 sm:px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  title="QR कोड स्कैन करते ही तुरंत छात्र की हाजिरी दर्ज करें (केवल मैनेजर)"
                >
                  <i className="fa-solid fa-camera text-xs" aria-hidden="true"></i>
                  <span className="hidden sm:inline">QR हाजिरी</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setQrScannerTarget('managerStudents');
                    setQrScannerSubtitle('प्रबंधक: छात्र खोजें (QR स्कैन, नाम, ID या मोबाइल द्वारा)');
                    setQrScannerOpen(true);
                  }}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  title="छात्र खोजें / QR स्कैनर"
                >
                  <i className="fa-solid fa-qrcode text-xs" aria-hidden="true"></i>
                  <span className="hidden sm:inline">QR खोजें</span>
                </button>
              </div>
            </div>

            {/* DEDICATED MANAGER HOME PAGE: 5 Overview Cards shown ONLY when managerTab === 'home' */}
            {managerTab === 'home' && (
              <div className="space-y-6 animate-fadeIn">
                <Suspense
                  fallback={
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
                      <div className="h-36 rounded-2xl bg-white border border-slate-200 animate-pulse" />
                      <div className="h-36 rounded-2xl bg-white border border-slate-200 animate-pulse" />
                      <div className="h-36 rounded-2xl bg-white border border-slate-200 animate-pulse" />
                      <div className="h-36 rounded-2xl bg-white border border-slate-200 animate-pulse" />
                      <div className="h-36 rounded-2xl bg-white border border-slate-200 animate-pulse" />
                    </div>
                  }
                >
                  <ManagerOverviewModals
                    students={students}
                    feeRecords={feeRecords}
                    feeBalances={feeBalances}
                    behaviorList={behaviorList}
                    classMap={classMap}
                    getClassName={getClassName}
                    getStudentPhoto={getStudentPhoto}
                    loadingStudents={loadingStudents}
                    loadingFees={loadingFees}
                    loadingBehavior={loadingBehavior}
                    onSelectStudent={(st) => setSelectedStudentDetail(st)}
                    onOpenAddStudent={() => setAddStudentModalOpen(true)}
                    onSyncStudent={syncStudentToSheet}
                    onSyncAllPending={syncAllPendingStudentsToSheet}
                    onOpenSyncSettings={isOwnerToolsEnabled(schoolCfg) ? () => setSheetSyncModalOpen(true) : undefined}
                    onDeleteStudent={handleDeleteStudent}
                    onRequestDeleteStudent={(st) => setStudentToDelete(st)}
                    onOpenAttendanceCalendar={(st) => {
                      if (st) setSelectedStudent(st);
                      setAttendanceCalendarMode('calendar');
                      setIsAttendanceCalendarOpen(true);
                    }}
                    onSaveBatchAttendance={handleSaveBatchBehavior}
                    feePromises={feePromises}
                    onFeePromisesUpdated={setFeePromises}
                    managerName={managerUser?.Name || 'School Manager'}
                    feesLocked={!isModuleEnabled(license, 'fees')}
                    onLockedFeesClick={() => setUpgradeModalModule('fees')}
                  />
                </Suspense>

                {/* Essential Daily Shortcuts on Home Page */}
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div>
                      <h3 className="text-sm sm:text-base font-bold text-slate-900">
                        आज के मुख्य कार्य (Quick Access)
                      </h3>
                      <p className="text-xs text-slate-500">
                        तुरंत खोलने के लिए किसी भी कार्ड पर क्लिक करें
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                      <button
                        type="button"
                        onClick={() => setParentAppQrModalOpen(true)}
                        className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black cursor-pointer shadow-xs whitespace-nowrap shrink-0 flex items-center gap-1.5"
                        title="नोटिस बोर्ड, फीस स्लिप और PTM के लिए Parent App QR Poster खोलें"
                      >
                        <i className="fa-solid fa-qrcode text-amber-400"></i>
                        <span>📱 Parent App QR Card</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAcademicsInitialSubTab('my_teaching');
                          handleSelectManagerTab('academics', true);
                        }}
                        className={`px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer shadow-xs whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                          isModuleEnabled(license, 'proAcademics')
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            : 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                        }`}
                      >
                        {!isModuleEnabled(license, 'proAcademics') && (
                          <i className="fa-solid fa-lock text-amber-700 text-xs" aria-hidden="true"></i>
                        )}
                        <span>👨‍🏫 मेरी क्लासेस / विषय सेट करें (Manager Teaching) →</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {(
                      [
                        'teacherAssignments',
                        'academics',
                        'hallPass',
                        'attendance',
                        'fees',
                        'students',
                      ] as Array<Exclude<ManagerTabId, 'home'>>
                    ).map((shortcutId) => {
                      const item = MANAGER_MENU_ITEMS.find((m) => m.id === shortcutId);
                      if (!item) return null;
                      const reqMod = getRequiredModuleForManagerTab(item.id);
                      const isLockedShortcut = !isModuleEnabled(license, reqMod);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectManagerTab(item.id)}
                          className={`p-3.5 rounded-xl border text-left transition-all flex items-center justify-between gap-3 cursor-pointer ${
                            isLockedShortcut
                              ? 'border-slate-200 bg-slate-50/70 hover:border-amber-300 text-slate-600'
                              : 'border-slate-200/80 bg-white hover:bg-slate-50/80 hover:border-indigo-300 hover:shadow-sm'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className={`w-10 h-10 rounded-xl flex items-center justify-center text-base shrink-0 ${
                                isLockedShortcut
                                  ? 'bg-slate-200 text-slate-600'
                                  : `${item.accentBg} ${item.accentText}`
                              }`}
                            >
                              <i className={isLockedShortcut ? 'fa-solid fa-lock' : item.iconClass} aria-hidden="true"></i>
                            </span>
                            <div className="min-w-0">
                              <div className="font-semibold text-xs sm:text-sm text-slate-900 truncate">
                                {item.title}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {item.subtitle}
                              </div>
                            </div>
                          </div>
                          {isLockedShortcut ? (
                            <span className="text-[11px] font-bold text-amber-800 whitespace-nowrap shrink-0 flex items-center gap-1">
                              <i className="fa-solid fa-lock text-[10px]" aria-hidden="true"></i>
                              <span>Pro</span>
                            </span>
                          ) : (
                            <i
                              className="fa-solid fa-chevron-right text-xs text-slate-400 shrink-0"
                              aria-hidden="true"
                            ></i>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* VIEW 1: STUDENTS RECORDS */}
            {managerTab === 'students' && (
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4">
                {/* Search & Filter Bar */}
                <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
                  <div className="flex items-center gap-2 w-full sm:w-auto flex-1 max-w-md">
                    <div className="relative flex-1">
                      <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400 text-xs">
                        <i className="fa-solid fa-magnifying-glass"></i>
                      </span>
                      <input
                        type="text"
                        value={studentSearchTerm}
                        onChange={(e) => setStudentSearchTerm(e.target.value)}
                        placeholder="Search name, mobile, roll..."
                        className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 focus:border-blue-800 text-xs outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
                    <span className="text-xs text-slate-500 whitespace-nowrap">Filter Class:</span>
                    <select
                      value={studentClassFilter}
                      onChange={(e) => setStudentClassFilter(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white outline-none w-full sm:w-auto font-semibold text-slate-800"
                    >
                      <option value="all">All Classes ({students.length})</option>
                      {classOptions.map((c) => (
                        <option key={c} value={c}>
                          Class {getClassName(c)} ({classStudentCounts[c] ?? 0})
                        </option>
                      ))}
                    </select>

                    {/* Selected Class Total Student Count Badge */}
                    <div
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0c2340] text-amber-300 border border-[#0c2340] text-xs font-extrabold whitespace-nowrap shrink-0 shadow-xs"
                      title={
                        studentClassFilter === 'all'
                          ? `सभी कक्षाओं में कुल ${selectedClassStudentCount} छात्र`
                          : `Class ${getClassName(studentClassFilter)} में कुल ${selectedClassStudentCount} छात्र`
                      }
                    >
                      <i className="fa-solid fa-users text-[11px] text-amber-400"></i>
                      <span>
                        कुल छात्र: <span className="text-white tabular-nums">{selectedClassStudentCount}</span>
                      </span>
                      {studentSearchTerm.trim() !== '' && filteredStudents.length !== selectedClassStudentCount && (
                        <span className="text-[10px] font-bold text-blue-200 border-l border-white/20 pl-1.5 tabular-nums">
                          दिख रहे: {filteredStudents.length}
                        </span>
                      )}
                    </div>

                    {/* Add Student Button for Manager */}
                    <button
                      id="btn-add-student-manager"
                      type="button"
                      onClick={() => setAddStudentModalOpen(true)}
                      className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs flex items-center gap-1.5 shadow-sm cursor-pointer shrink-0 transition-colors"
                      title="नया छात्र जोड़ें (Add New Student)"
                    >
                      <i className="fa-solid fa-user-plus"></i>
                      <span>नया छात्र जोड़ें</span>
                    </button>
                  </div>
                </div>

                {/* Fee Status 3-Color Aging Alert Bar & Quick Monitor Filter */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
                  <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5 mr-1">
                        <i className="fa-solid fa-traffic-light text-slate-500"></i>
                        <span>Fee Status:</span>
                      </span>

                      <button
                        type="button"
                        onClick={() => setStudentFeeFilter('all')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                          studentFeeFilter === 'all'
                            ? 'bg-[#0c2340] text-amber-300 border-[#0c2340] shadow-xs'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <span>All</span>
                        <span className="px-1.5 py-0.2 rounded bg-white/15 text-[10px] tabular-nums">
                          {studentListFeeMonitoring.items.length}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setStudentFeeFilter('unpaid')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                          studentFeeFilter === 'unpaid'
                            ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                            : 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                        }`}
                      >
                        <span>All Unpaid</span>
                        <span
                          className={`px-1.5 py-0.2 rounded text-[10px] font-black tabular-nums ${
                            studentFeeFilter === 'unpaid'
                              ? 'bg-white/20 text-white'
                              : 'bg-rose-200/70 text-rose-900'
                          }`}
                        >
                          {studentListFeeMonitoring.unpaidCount}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setStudentFeeFilter('overdue_1')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                          studentFeeFilter === 'overdue_1'
                            ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                            : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                        }`}
                        title="1 माह या आंशिक बकाया (1 Month / Partial Due)"
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${
                            studentFeeFilter === 'overdue_1' ? 'bg-white' : 'bg-amber-500'
                          }`}
                        ></span>
                        <span>1 माह / आंशिक</span>
                        <span
                          className={`px-1.5 py-0.2 rounded text-[10px] font-black tabular-nums ${
                            studentFeeFilter === 'overdue_1'
                              ? 'bg-white/20 text-white'
                              : 'bg-amber-200/80 text-amber-950'
                          }`}
                        >
                          {studentListFeeMonitoring.overdue1Count}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setStudentFeeFilter('overdue_2plus')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                          studentFeeFilter === 'overdue_2plus'
                            ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                            : 'bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100'
                        }`}
                        title="2 या अधिक महीनों से बकाया (2+ Months Overdue)"
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${
                            studentFeeFilter === 'overdue_2plus' ? 'bg-white' : 'bg-rose-600'
                          }`}
                        ></span>
                        <span>2+ माह बकाया</span>
                        <span
                          className={`px-1.5 py-0.2 rounded text-[10px] font-black tabular-nums ${
                            studentFeeFilter === 'overdue_2plus'
                              ? 'bg-white/20 text-white'
                              : 'bg-rose-200/80 text-rose-950'
                          }`}
                        >
                          {studentListFeeMonitoring.overdue2PlusCount}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setStudentFeeFilter('paid')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                          studentFeeFilter === 'paid'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                        }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${
                            studentFeeFilter === 'paid' ? 'bg-white' : 'bg-emerald-600'
                          }`}
                        ></span>
                        <span>Paid (जमा)</span>
                        <span
                          className={`px-1.5 py-0.2 rounded text-[10px] font-black tabular-nums ${
                            studentFeeFilter === 'paid'
                              ? 'bg-white/20 text-white'
                              : 'bg-emerald-200/70 text-emerald-900'
                          }`}
                        >
                          {studentListFeeMonitoring.paidCount}
                        </span>
                      </button>
                    </div>

                    {studentListFeeMonitoring.totalDueAmount > 0 && (
                      <div className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-900 border border-rose-200 font-extrabold text-[11px] tabular-nums self-start xl:self-auto">
                        कुल बकाया: ₹{studentListFeeMonitoring.totalDueAmount.toLocaleString('en-IN')}
                      </div>
                    )}
                  </div>

                  {/* Smart Sorting & Recovery Filters Row */}
                  <div className="pt-2 border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-2 items-center">
                    <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5">
                      <i className="fa-solid fa-arrow-down-wide-short text-blue-900 text-xs shrink-0"></i>
                      <select
                        value={studentSortBy}
                        onChange={(e) => setStudentSortBy(e.target.value as any)}
                        className="w-full text-xs font-bold text-slate-800 bg-transparent outline-none cursor-pointer"
                        aria-label="Sort students by fee or details"
                      >
                        <option value="default">Sort: डिफ़ॉल्ट क्रम</option>
                        <option value="due_desc">💰 सबसे ज़्यादा बकाया पहले (Highest Due)</option>
                        <option value="overdue_desc">⏳ सबसे ज़्यादा माह बकाया (Most Overdue)</option>
                        <option value="latest_paid">🕒 हाल ही में जमा रसीद (Latest Paid)</option>
                        <option value="name_asc">🔤 नाम अनुसार (Name A–Z)</option>
                        <option value="roll_asc">🔢 रोल नंबर (Roll No.)</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5">
                      <i className="fa-solid fa-location-dot text-emerald-700 text-xs shrink-0"></i>
                      <select
                        value={studentVillageFilter}
                        onChange={(e) => setStudentVillageFilter(e.target.value)}
                        className="w-full text-xs font-semibold text-slate-800 bg-transparent outline-none cursor-pointer"
                        aria-label="Filter by village or van route"
                      >
                        <option value="all">गाँव / रूट: सभी ({filteredStudents.length})</option>
                        {studentListFeeMonitoring.villageOptions.map((v) => (
                          <option key={v.key} value={v.key}>
                            {v.label} ({v.count})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5">
                      <i className="fa-solid fa-layer-group text-indigo-700 text-xs shrink-0"></i>
                      <select
                        value={studentFeeHeadFilter}
                        onChange={(e) => setStudentFeeHeadFilter(e.target.value as any)}
                        className="w-full text-xs font-semibold text-slate-800 bg-transparent outline-none cursor-pointer"
                        aria-label="Filter by unpaid fee head"
                      >
                        <option value="all">फीस टाइप: सभी हेड</option>
                        <option value="tuition">📘 Monthly Tuition बकाया</option>
                        <option value="exam">📝 Exam Fee बकाया / अपूर्ण</option>
                        <option value="transport">🚐 Van / Transport बकाया</option>
                        <option value="admission">🎓 Admission Fee बकाया</option>
                        <option value="books">📚 Books / Stationery बकाया</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5">
                      <i className="fa-solid fa-indian-rupee-sign text-rose-700 text-xs shrink-0"></i>
                      <select
                        value={studentAmountBracketFilter}
                        onChange={(e) => setStudentAmountBracketFilter(e.target.value as any)}
                        className="w-full text-xs font-semibold text-slate-800 bg-transparent outline-none cursor-pointer"
                        aria-label="Filter by due amount range"
                      >
                        <option value="all">बकाया रेंज: सभी राशियाँ</option>
                        <option value="1_1000">₹1 – ₹1,000 (कम बकाया)</option>
                        <option value="1001_3000">₹1,001 – ₹3,000 (मध्यम)</option>
                        <option value="3000_plus">₹3,000+ (अधिक / Priority)</option>
                      </select>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2">
                      <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                        दिख रहे: <span className="text-slate-900">{studentListFeeMonitoring.displayed.length}</span>
                      </span>
                      {studentListFeeMonitoring.hasActiveSmartFilters && (
                        <button
                          type="button"
                          onClick={() => {
                            setStudentFeeFilter('all');
                            setStudentSortBy('default');
                            setStudentVillageFilter('all');
                            setStudentFeeHeadFilter('all');
                            setStudentAmountBracketFilter('all');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-[11px] flex items-center gap-1 cursor-pointer transition-colors"
                          title="सभी सॉर्ट व फ़िल्टर रीसेट करें"
                        >
                          <i className="fa-solid fa-rotate-left text-[10px]"></i>
                          <span>रीसेट</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Table */}
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-xs text-slate-700">
                    <thead className="bg-[#0c2340] text-amber-300 uppercase tracking-wider text-[10px]">
                      <tr>
                        <th className="px-4 py-3">Adm / Roll</th>
                        <th className="px-4 py-3">Student Name</th>
                        <th className="px-4 py-3">Class</th>
                        <th className="px-4 py-3">Father&apos;s Name</th>
                        <th className="px-4 py-3">Parent Mobile</th>
                        <th className="px-4 py-3">Village/Route</th>
                        <th className="px-4 py-3 text-right">FEE DUE STATUS</th>
                        <th className="px-4 py-3 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {loadingStudents ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                            <i className="fa-solid fa-spinner fa-spin text-lg mr-2"></i>
                            Loading student records...
                          </td>
                        </tr>
                      ) : studentListFeeMonitoring.displayed.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                            No student records found matching your filters.
                          </td>
                        </tr>
                      ) : (
                        studentListFeeMonitoring.displayed.map(
                          ({ student: s, balance, isUnpaid: isDue, agingTier, overdueMonthsCount, latestPayDate }, idx) => {
                            const isHeavyRed = agingTier === 'overdue_2plus';
                            const isAmberPartial = agingTier === 'overdue_1';
                            return (
                              <tr
                                key={s.Student_ID || idx}
                                className={`border-l-4 transition-colors ${
                                  isHeavyRed
                                    ? 'bg-rose-50/85 hover:bg-rose-100/90 border-l-rose-600'
                                    : isAmberPartial
                                    ? 'bg-amber-50/75 hover:bg-amber-100/80 border-l-amber-500'
                                    : 'bg-emerald-50/60 hover:bg-emerald-100/75 border-l-emerald-500'
                                }`}
                              >
                                <td className="px-4 py-3 font-mono font-bold text-slate-900">
                                  #{s.Admission_Number || idx + 1}
                                  <span className="text-[10px] text-slate-400 block font-normal">
                                    Roll: {s.Roll_Number || '—'}
                                  </span>
                                </td>
                                <td className="px-4 py-3">
                                  <div className="font-bold text-blue-950 flex items-center gap-1.5 flex-wrap">
                                    <span
                                      className={`w-2 h-2 rounded-full shrink-0 ${
                                        isHeavyRed
                                          ? 'bg-rose-600'
                                          : isAmberPartial
                                          ? 'bg-amber-500'
                                          : 'bg-emerald-600'
                                      }`}
                                      title={
                                        isHeavyRed
                                          ? '2+ Months Overdue'
                                          : isAmberPartial
                                          ? '1 Month / Partial Due'
                                          : 'Paid / Cleared'
                                      }
                                    ></span>
                                    <span>{s.Student_Name || 'Unknown'}</span>
                                    {(s as any)._isCustom && (
                                      <span
                                        className={`text-[9px] px-1.5 py-0.2 rounded-full font-bold uppercase tracking-wider ${
                                          (s as any)._sheetSynced
                                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                            : 'bg-amber-100 text-amber-800 border border-amber-300'
                                        }`}
                                        title={(s as any)._sheetSynced ? 'Google Sheet में सिंक हो चुका है' : 'पोर्टल में सुरक्षित है - Google Sheet सिंक लंबित'}
                                      >
                                        {(s as any)._sheetSynced ? '✓ Sheet Synced' : '⚡ Local Saved'}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] text-slate-400 font-mono pl-3.5">{s.Student_ID}</div>
                                </td>
                                <td className="px-4 py-3">
                                  <span className="px-2.5 py-1 bg-white/90 text-blue-950 rounded font-bold border border-blue-200 text-xs inline-flex items-center gap-1 shadow-2xs">
                                    <i className="fa-solid fa-graduation-cap text-blue-700 text-[10px]"></i>
                                    {getClassName(s.Class)}
                                  </span>
                                </td>
                                <td className="px-4 py-3">{s.Father_Name || '—'}</td>
                                <td className="px-4 py-3 font-mono">
                                  <span className="flex items-center gap-1 text-slate-700">
                                    <i className="fa-solid fa-phone text-[10px] text-slate-400"></i>
                                    {s.Parent_Mobile || '—'}
                                  </span>
                                </td>
                                <td className="px-4 py-3">{s['Village/rRoute'] || s.Village || '—'}</td>
                                <td className="px-4 py-3 text-right">
                                  <div className="inline-flex flex-col items-end gap-0.5">
                                    <span
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-extrabold text-xs border shadow-2xs ${
                                        isHeavyRed
                                          ? 'text-rose-900 bg-rose-100 border-rose-300'
                                          : isAmberPartial
                                          ? 'text-amber-900 bg-amber-100 border-amber-300'
                                          : 'text-emerald-800 bg-emerald-100 border-emerald-300'
                                      }`}
                                      title={`Student ID: ${s.Student_ID} | Fee Collection Balance: ₹${balance}`}
                                    >
                                      <i
                                        className={`fa-solid text-[11px] ${
                                          isHeavyRed
                                            ? 'fa-circle-exclamation text-rose-600'
                                            : isAmberPartial
                                            ? 'fa-clock text-amber-600'
                                            : 'fa-circle-check text-emerald-600'
                                        }`}
                                      ></i>
                                      <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.2 rounded bg-white/80">
                                        {isHeavyRed
                                          ? `${overdueMonthsCount}M Overdue`
                                          : isAmberPartial
                                          ? '1M / Partial'
                                          : 'Paid'}
                                      </span>
                                      <span className="tabular-nums">
                                        {balance < 0
                                          ? `Adv ₹${Math.abs(balance).toLocaleString('en-IN')}`
                                          : `₹${balance.toLocaleString('en-IN')}`}
                                      </span>
                                    </span>
                                    {latestPayDate && (
                                      <span className="text-[10px] text-slate-500 font-medium">
                                        Last Paid: {formatDate(latestPayDate)}
                                      </span>
                                    )}
                                  </div>
                                </td>
                              <td className="px-4 py-3 text-center">
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    onClick={() => {
                                      setSelectedStudentDetail(s);
                                      setHideModalPass(false);
                                      setHideModalFeeStatus(false);
                                    }}
                                    className="px-2 py-1 bg-slate-100 hover:bg-[#0c2340] hover:text-amber-300 text-slate-700 rounded text-[11px] font-semibold transition-colors cursor-pointer"
                                    title="View student profile & card"
                                  >
                                    View
                                  </button>
                                  <button
                                    onClick={() => {
                                      setStudentToEdit(s);
                                      setAddStudentModalOpen(true);
                                    }}
                                    className="px-2 py-1 bg-amber-50 hover:bg-amber-400 hover:text-slate-950 text-amber-900 border border-amber-300 rounded text-[11px] font-bold transition-colors cursor-pointer flex items-center gap-1"
                                    title="छात्र विवरण व सत्र प्रारंभ माह संपादित करें"
                                  >
                                    <i className="fa-solid fa-pen-to-square text-[10px]"></i>
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    onClick={() => {
                                      setAddFeeInitialStudentId(s.Student_ID);
                                      setAddFeeModalOpen(true);
                                    }}
                                    className="px-2 py-1 bg-emerald-50 hover:bg-emerald-600 hover:text-white text-emerald-800 border border-emerald-300 rounded text-[11px] font-bold transition-colors cursor-pointer flex items-center gap-1"
                                    title="Add fee payment for this student"
                                  >
                                    <i className="fa-solid fa-plus text-[10px]"></i>
                                    <span>Fee</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedStudent(s);
                                      setAttendanceCalendarMode('calendar');
                                      setIsAttendanceCalendarOpen(true);
                                    }}
                                    className="px-2 py-1 bg-purple-50 hover:bg-[#0c2340] hover:text-amber-300 text-purple-900 border border-purple-200 rounded text-[11px] font-bold transition-colors cursor-pointer flex items-center gap-1"
                                    title="इस छात्र का मासिक हाजिरी कैलेंडर देखें"
                                  >
                                    <i className="fa-solid fa-calendar-check text-[10px] text-purple-600"></i>
                                    <span>हाजिरी</span>
                                  </button>
                                  <button
                                    onClick={() => setPreviewQRStudent(s)}
                                    className="p-1 px-2 bg-blue-50 hover:bg-[#0c2340] hover:text-amber-300 text-blue-900 border border-blue-200 rounded text-[11px] font-semibold transition-colors cursor-pointer flex items-center gap-1"
                                    title="View QR Code"
                                  >
                                    <i className="fa-solid fa-qrcode text-amber-500"></i>
                                    <span className="hidden sm:inline text-[10px]">QR</span>
                                  </button>
                                  <button
                                    onClick={() => setStudentToDelete(s)}
                                    className="p-1 px-2 bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 border border-rose-200 rounded text-[11px] font-semibold transition-colors cursor-pointer flex items-center gap-1"
                                    title="छात्र हटाएं (Delete Student)"
                                  >
                                    <i className="fa-solid fa-trash-can text-[10px]"></i>
                                    <span className="hidden sm:inline text-[10px]">Delete</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* VIEW 2: HOMEWORK SUBMISSIONS */}
            {managerTab === 'homework' && (
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4">
                {/* Search & Filter Bar */}
                <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
                  <div className="flex items-center gap-2 w-full sm:w-auto flex-1 max-w-md">
                    <div className="relative flex-1">
                      <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400 text-xs">
                        <i className="fa-solid fa-magnifying-glass"></i>
                      </span>
                      <input
                        type="text"
                        value={hwSearchTerm}
                        onChange={(e) => setHwSearchTerm(e.target.value)}
                        placeholder="Search subject, details, teacher, student..."
                        className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 focus:border-blue-800 text-xs outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-500 whitespace-nowrap">Filter Class:</span>
                      <select
                        value={hwClassFilter}
                        onChange={(e) => setHwClassFilter(e.target.value)}
                        className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white outline-none"
                      >
                        <option value="all">All Classes</option>
                        {classOptions.map((c) => (
                          <option key={c} value={c}>
                            Class {getClassName(c)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* Table */}
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-xs text-slate-700">
                    <thead className="bg-[#0c2340] text-amber-300 uppercase tracking-wider text-[10px]">
                      <tr>
                        {/* Date Column Header with Sort Toggle */}
                        <th
                          id="th-hw-date-sort"
                          onClick={() => setHwDateSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                          className="px-4 py-3 cursor-pointer select-none hover:bg-[#10316b] transition-colors group"
                          title={`Sort by Date: currently ${hwDateSortOrder === 'asc' ? 'Ascending (oldest first)' : 'Descending (newest first)'}. Click to toggle.`}
                        >
                          <div className="flex items-center gap-1.5">
                            <span>Date</span>
                            <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-blue-950/80 text-amber-300 text-[10px] group-hover:bg-blue-900 transition-colors">
                              <i
                                className={`fa-solid ${
                                  hwDateSortOrder === 'asc'
                                    ? 'fa-arrow-up-short-wide'
                                    : 'fa-arrow-down-wide-short'
                                }`}
                              ></i>
                            </span>
                            <span className="text-[9px] font-bold tracking-wider uppercase px-1 py-0.5 rounded bg-amber-400/20 text-amber-200 border border-amber-400/30">
                              {hwDateSortOrder.toUpperCase()}
                            </span>
                          </div>
                        </th>
                        <th className="px-4 py-3">Class</th>
                        <th className="px-4 py-3">Subject</th>
                        <th className="px-4 py-3">Homework Detail</th>
                        <th className="px-4 py-3">Target</th>
                        <th className="px-4 py-3">Teacher</th>
                        <th className="px-4 py-3 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {loadingHomework ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                            <i className="fa-solid fa-spinner fa-spin text-lg mr-2"></i>
                            Loading homework submissions...
                          </td>
                        </tr>
                      ) : filteredHomework.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                            No homework entries found matching filter criteria.
                          </td>
                        </tr>
                      ) : (
                        filteredHomework.map((hw, idx) => (
                          <tr key={hw.Homework_ID || idx} className="hover:bg-slate-50 transition-colors">
                            <td className="px-4 py-3 whitespace-nowrap text-slate-900 font-medium">
                              {formatDate(hw.Date)}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap font-bold text-blue-900">
                              Class {getClassName(hw.Class)}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded font-bold border text-[10px] ${getSubjectColor(
                                  hw.Subject
                                )}`}
                              >
                                {hw.Subject || 'General'}
                              </span>
                            </td>
                            <td className="px-4 py-3 max-w-xs truncate text-slate-800 font-medium">
                              {hw.Homework_Detail}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-[11px] text-slate-500">
                              {hw.Target_Type || 'Poori Class'}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-[11px] text-slate-600">
                              {hw.Teacher || 'Faculty'}
                            </td>
                            <td className="px-4 py-3 text-center whitespace-nowrap">
                              <div className="flex items-center justify-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedHomeworkDetail(hw)}
                                  className="px-2.5 py-1 bg-slate-100 hover:bg-[#0c2340] hover:text-amber-300 text-slate-700 rounded text-[11px] font-semibold transition-colors cursor-pointer"
                                  title="होमवर्क विवरण देखें"
                                >
                                  View Details
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setHomeworkToDelete(hw)}
                                  className="px-2 py-1 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white rounded text-[11px] font-semibold transition-colors cursor-pointer"
                                  title="होमवर्क हटाएं (Delete Homework)"
                                >
                                  <i className="fa-solid fa-trash-can"></i>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* VIEW 3: DAILY BEHAVIOR & HYGIENE LOGS */}
            {managerTab === 'behavior' && (
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4">
                {/* Search & Filter Bar */}
                <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
                  <div className="flex items-center gap-2 flex-1 max-w-md">
                    <div className="relative flex-1">
                      <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400 text-xs">
                        <i className="fa-solid fa-magnifying-glass"></i>
                      </span>
                      <input
                        type="text"
                        value={managerBehaviorSearch}
                        onChange={(e) => setManagerBehaviorSearch(e.target.value)}
                        placeholder="Search Student ID, Remark, AI Guidance..."
                        className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 focus:border-blue-800 text-xs outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {/* Class Filter */}
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-slate-500 whitespace-nowrap">Class:</span>
                      <select
                        value={managerBehaviorClassFilter}
                        onChange={(e) => setManagerBehaviorClassFilter(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white outline-none"
                      >
                        <option value="all">All Classes</option>
                        {classOptions.map((c) => (
                          <option key={c} value={c}>
                            Class {getClassName(c)}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Date Filter */}
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-slate-500 whitespace-nowrap">Date:</span>
                      <select
                        value={managerBehaviorDateFilter}
                        onChange={(e) => setManagerBehaviorDateFilter(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white outline-none"
                      >
                        <option value="all">All Dates</option>
                        {behaviorAvailableDates.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Date Sort Toggle */}
                    <button
                      id="manager-behavior-date-sort-btn"
                      type="button"
                      onClick={() => setManagerBehaviorSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors shadow-xs cursor-pointer"
                      title={`Date order: currently ${managerBehaviorSortOrder === 'asc' ? 'Ascending (oldest first)' : 'Descending (newest first)'}. Click to toggle.`}
                    >
                      <i
                        className={`fa-solid ${
                          managerBehaviorSortOrder === 'asc'
                            ? 'fa-arrow-up-wide-short text-blue-900'
                            : 'fa-arrow-down-wide-short text-amber-600'
                        }`}
                      ></i>
                      <span>Date ({managerBehaviorSortOrder.toUpperCase()})</span>
                    </button>

                    {/* Record New Behavior Button */}
                    <button
                      type="button"
                      onClick={() => {
                        setQrScannerTarget(null);
                        setQrScannerSubtitle('आचरण व अनुशासन दर्ज करने हेतु छात्र खोजें या स्कैन करें');
                        setQrScannerOpen(true);
                      }}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0c2340] hover:bg-blue-950 text-amber-300 text-xs font-bold transition-all shadow-xs cursor-pointer"
                    >
                      <i className="fa-solid fa-plus-circle text-amber-400"></i>
                      <span>नया आचरण दर्ज करें</span>
                    </button>
                  </div>
                </div>

                {/* Manager Behavior Quick KPI Metric strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5 pt-1">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-center">
                    <span className="text-[10px] text-slate-500 font-bold uppercase block">Behavior Logs</span>
                    <span className="text-base font-extrabold text-slate-900">{filteredManagerBehavior.length}</span>
                  </div>
                  <div className="bg-rose-50 border border-rose-200 rounded-lg p-2.5 text-center">
                    <span className="text-[10px] text-rose-700 font-bold uppercase block">Needs Care</span>
                    <span className="text-base font-extrabold text-rose-900">
                      {
                        filteredManagerBehavior.filter(
                          (b) => !b.Is_Bathed || !b.Nails_Clean || !b.Uniform_clean || !b.Discipline
                        ).length
                      }
                    </span>
                  </div>
                  <div className="bg-blue-50 border border-blue-200 rounded-lg p-2.5 text-center">
                    <span className="text-[10px] text-blue-700 font-bold uppercase block">Bathed</span>
                    <span className="text-base font-extrabold text-blue-900">
                      {filteredManagerBehavior.filter((b) => b.Is_Bathed).length}
                    </span>
                  </div>
                  <div className="bg-purple-50 border border-purple-200 rounded-lg p-2.5 text-center">
                    <span className="text-[10px] text-purple-700 font-bold uppercase block">Nails Clean</span>
                    <span className="text-base font-extrabold text-purple-900">
                      {filteredManagerBehavior.filter((b) => b.Nails_Clean).length}
                    </span>
                  </div>
                  <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-2.5 text-center">
                    <span className="text-[10px] text-indigo-700 font-bold uppercase block">Clean Uniform</span>
                    <span className="text-base font-extrabold text-indigo-900">
                      {filteredManagerBehavior.filter((b) => b.Uniform_clean).length}
                    </span>
                  </div>
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-center">
                    <span className="text-[10px] text-amber-700 font-bold uppercase block">Disciplined</span>
                    <span className="text-base font-extrabold text-amber-900">
                      {filteredManagerBehavior.filter((b) => b.Discipline).length}
                    </span>
                  </div>
                </div>

                {/* Table */}
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-xs text-slate-700">
                    <thead className="bg-[#0c2340] text-amber-300 uppercase tracking-wider text-[10px]">
                      <tr>
                        <th
                          onClick={() => setManagerBehaviorSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                          className="px-3.5 py-3 cursor-pointer select-none hover:bg-[#10316b] transition-colors"
                        >
                          <div className="flex items-center gap-1">
                            <span>Date</span>
                            <i
                              className={`fa-solid ${
                                managerBehaviorSortOrder === 'asc'
                                  ? 'fa-arrow-up-short-wide'
                                  : 'fa-arrow-down-wide-short'
                              }`}
                            ></i>
                          </div>
                        </th>
                        <th className="px-3.5 py-3">Student & ID</th>
                        <th className="px-3.5 py-3">Class</th>
                        <th className="px-3.5 py-3 text-center">Attendance</th>
                        <th className="px-3.5 py-3 text-center">Hygiene Check</th>
                        <th className="px-3.5 py-3 text-center">Discipline</th>
                        <th className="px-3.5 py-3">Remark / Note</th>
                        <th className="px-3.5 py-3">AI Guidance</th>
                        <th className="px-3.5 py-3 text-center">WhatsApp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {loadingBehavior ? (
                        <tr>
                          <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                            <i className="fa-solid fa-spinner fa-spin text-lg mr-2"></i>
                            Loading student daily behavior records...
                          </td>
                        </tr>
                      ) : filteredManagerBehavior.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                            No student behavior records found matching the criteria.
                          </td>
                        </tr>
                      ) : (
                        filteredManagerBehavior.map((rec, idx) => {
                          const matchedStudent = students.find(
                            (s) =>
                              String(s.Student_ID || '').toLowerCase() === String(rec.Student_ID || '').toLowerCase()
                          );
                          const studentName = matchedStudent?.Student_Name || `ID ${rec.Student_ID}`;
                          const isFault =
                            (rec.Remark || '').toLowerCase().includes('fault') ||
                            (rec.Remark || '').toLowerCase().includes('bad');

                          return (
                            <tr key={rec.Behavior_ID ? `${rec.Behavior_ID}-${idx}` : idx} className="hover:bg-slate-50 transition-colors">
                              {/* Date */}
                              <td className="px-3.5 py-3 whitespace-nowrap font-semibold text-slate-900">
                                {rec.Date}
                              </td>

                              {/* Student ID & Name */}
                              <td className="px-3.5 py-3">
                                <div className="font-bold text-slate-900">{studentName}</div>
                                <div className="text-[10px] text-slate-500 font-mono">ID: {rec.Student_ID}</div>
                              </td>

                              {/* Class */}
                              <td className="px-3.5 py-3 whitespace-nowrap">
                                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-900 border border-blue-200 font-bold text-[11px]">
                                  {getClassName(rec.Class)}
                                </span>
                              </td>

                              {/* Attendance */}
                              <td className="px-3.5 py-3 text-center">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                    rec.Is_Present
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-rose-100 text-rose-800'
                                  }`}
                                >
                                  <i className={`fa-solid ${rec.Is_Present ? 'fa-check' : 'fa-xmark'}`}></i>
                                  <span>{rec.Is_Present ? 'Present' : 'Absent'}</span>
                                </span>
                              </td>

                              {/* Hygiene Checklist Badges */}
                              <td className="px-3.5 py-3">
                                {rec.Is_Present ? (
                                  <div className="flex flex-wrap items-center justify-center gap-1">
                                    <span
                                      title={`Bathed: ${rec.Is_Bathed ? 'Yes' : 'No'}`}
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 ${
                                        rec.Is_Bathed ? 'bg-blue-100 text-blue-800' : 'bg-slate-100 text-slate-400 line-through'
                                      }`}
                                    >
                                      <i className="fa-solid fa-shower text-[9px]"></i>
                                      <span>Bath</span>
                                    </span>

                                    <span
                                      title={`Nails Clean: ${rec.Nails_Clean ? 'Yes' : 'No'}`}
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 ${
                                        rec.Nails_Clean ? 'bg-purple-100 text-purple-800' : 'bg-slate-100 text-slate-400 line-through'
                                      }`}
                                    >
                                      <i className="fa-solid fa-hand text-[9px]"></i>
                                      <span>Nails</span>
                                    </span>

                                    <span
                                      title={`Uniform Clean: ${rec.Uniform_clean ? 'Yes' : 'No'}`}
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 ${
                                        rec.Uniform_clean ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-100 text-slate-400 line-through'
                                      }`}
                                    >
                                      <i className="fa-solid fa-shirt text-[9px]"></i>
                                      <span>Uniform</span>
                                    </span>
                                  </div>
                                ) : (
                                  <div className="text-center">
                                    <span className="text-[10px] text-slate-400 italic font-medium px-2 py-0.5 rounded bg-slate-50 border border-slate-200">
                                      — लागू नहीं (अनुपस्थित) —
                                    </span>
                                  </div>
                                )}
                              </td>

                              {/* Discipline & Manners */}
                              <td className="px-3.5 py-3 text-center">
                                {rec.Is_Present ? (
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ${
                                      rec.Discipline
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-amber-100 text-amber-800'
                                    }`}
                                  >
                                    <i className={`fa-solid ${rec.Discipline ? 'fa-check' : 'fa-triangle-exclamation'}`}></i>
                                    <span>{rec.Discipline ? 'Good' : 'Needs Care'}</span>
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-slate-400 font-medium italic">—</span>
                                )}
                              </td>

                              {/* Remark */}
                              <td className="px-3.5 py-3 max-w-[180px]">
                                {rec.Remark ? (
                                  <span
                                    className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${
                                      !rec.Is_Present
                                        ? 'bg-rose-50 text-rose-800 border border-rose-200'
                                        : isFault
                                        ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                        : 'bg-slate-100 text-slate-700'
                                    }`}
                                  >
                                    {rec.Remark}
                                  </span>
                                ) : (
                                  <span className="text-slate-400 text-[11px]">Normal / None</span>
                                )}
                              </td>

                              {/* AI Guidance */}
                              <td className="px-3.5 py-3 max-w-[220px]">
                                <p className="text-[11px] text-slate-600 line-clamp-2" title={getBehaviorFeedback(rec)}>
                                  {getBehaviorFeedback(rec)}
                                </p>
                              </td>

                              {/* WhatsApp Share Button */}
                              <td className="px-3.5 py-3 text-center whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const parentMobile = matchedStudent?.Mobile_Number || matchedStudent?.Parent_Mobile || '';
                                    const cleanMobile = String(parentMobile).replace(/\D/g, '');

                                    let msg = '';
                                    if (!rec.Is_Present) {
                                      msg =
                                        `*${schoolCfg.schoolName} — Daily Attendance Notice*\n` +
                                        `━━━━━━━━━━━━━━━━━━━━━━\n` +
                                        `*Assalamualaikum, Respected Parent,*\n\n` +
                                        `Please be informed that your ward *${studentName}* (ID: ${rec.Student_ID}) has been marked *Absent* on *${rec.Date}*.\n\n` +
                                        `• *Status:* ❌ Absent (Conduct assessment is not applicable today.)\n` +
                                        (rec.Remark ? `• *Note:* ${rec.Remark}\n` : '') +
                                        `\n_(किसी आवश्यक कारणवश अनुपस्थिति होने पर कृपया विद्यालय कार्यालय को सूचित करें।)_\n` +
                                        `━━━━━━━━━━━━━━━━━━━━━━\n` +
                                        `_Warm Regards,_\n` +
                                        `*Administration Office — ${schoolCfg.schoolDisplayName}*`;
                                    } else {
                                      let pts = 0;
                                      if (rec.Is_Present) pts++;
                                      if (rec.Is_Bathed) pts++;
                                      if (rec.Nails_Clean) pts++;
                                      if (rec.Uniform_clean) pts++;
                                      if (rec.Discipline) pts++;

                                      msg =
                                        `*${schoolCfg.schoolName} — Daily Behavior & Hygiene Report*\n` +
                                        `━━━━━━━━━━━━━━━━━━━━━━\n` +
                                        `*Assalamualaikum, Respected Parent,*\n\n` +
                                        `Please find today's conduct and hygiene report for your ward:\n\n` +
                                        `👤 *Student:* *${studentName}* (ID: ${rec.Student_ID})\n` +
                                        `📅 *Date:* ${rec.Date}\n` +
                                        `━━━━━━━━━━━━━━━━━━━━━━\n` +
                                        `• *Attendance:* ✅ Present\n` +
                                        `• *Morning Hygiene:* ${rec.Is_Bathed ? '✅ Proper' : '⚠️ Needs Care'}\n` +
                                        `• *Clean Nails:* ${rec.Nails_Clean ? '✅ Clean & Trimmed' : '⚠️ Needs Trimming'}\n` +
                                        `• *School Uniform:* ${rec.Uniform_clean ? '✅ Clean & Neat' : '⚠️ Needs Attention'}\n` +
                                        `• *Good Manners:* ${rec.Good_Manners || (rec.Discipline ? 'Respectful' : 'Needs guidance')}\n` +
                                        `• *Classroom Discipline:* ${rec.Discipline ? '✅ Well Behaved' : '⚠️ Attention Needed'}\n` +
                                        (rec.Remark ? `• *Teacher Remark:* ${rec.Remark}\n` : '') +
                                        `🌟 *Overall Score:* ${pts}/5\n` +
                                        `💡 *Guidance:* ${getBehaviorFeedback(rec)}\n\n` +
                                        `_(बच्चे के उत्तम आचरण व स्वच्छता में आपके सहयोग के लिए धन्यवाद।)_\n` +
                                        `━━━━━━━━━━━━━━━━━━━━━━\n` +
                                        `_Warm Regards,_\n` +
                                        `*Principal & Administration — ${schoolCfg.schoolDisplayName}*`;
                                    }

                                    const encoded = encodeURIComponent(msg);
                                    const waUrl = cleanMobile.length >= 10
                                      ? `https://wa.me/91${cleanMobile.slice(-10)}?text=${encoded}`
                                      : `https://wa.me/?text=${encoded}`;
                                    window.open(waUrl, '_blank');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] transition-colors shadow-xs cursor-pointer"
                                  title="Send behavior report to parent via WhatsApp"
                                >
                                  <i className="fa-brands fa-whatsapp text-xs"></i>
                                  <span>Send</span>
                                </button>
                                {matchedStudent && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedBehaviorStudent(matchedStudent);
                                      setBehaviorModalOpen(true);
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0c2340] hover:bg-blue-950 text-amber-300 font-bold text-[11px] transition-colors shadow-xs cursor-pointer ml-1.5"
                                    title="Update behavior or remarks"
                                  >
                                    <i className="fa-solid fa-pen-to-square text-xs"></i>
                                    <span>Edit</span>
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* VIEW 4: FEE COLLECTION & ACCOUNTS */}
            {managerTab === 'fees' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>शुल्क संग्रह व लेखा डैशबोर्ड लोड हो रहा है...</span>
                  </div>
                }
              >
                <ManagerFeeDashboard
                  students={students}
                  feeRecords={feeRecords}
                  feeBalances={feeBalances}
                  classMap={classMap}
                  getClassName={getClassName}
                  getStudentPhoto={getStudentPhoto}
                  onOpenAddFeeModal={(studentId) => {
                    setAddFeeInitialStudentId(studentId);
                    setAddFeeModalOpen(true);
                  }}
                  onTriggerQRScan={() => {
                    setQrScannerTarget('managerFees');
                    setQrScannerSubtitle('प्रबंधक: फीस रिकॉर्ड खोजने हेतु छात्र का क्यूआर कोड स्कैन करें');
                    setQrScannerOpen(true);
                  }}
                  onRefreshFees={fetchFeeCollection}
                  loadingFees={loadingFees}
                  managerName={managerUser?.Name || 'School Manager'}
                  initialSelectedStudent={managerSelectedFeeStudent}
                  onClearBalance={(st) => {
                    const sId = String(st.Student_ID || '').toLowerCase();
                    if (sId) {
                      setFeeBalances((prev) => ({ ...prev, [sId]: 0 }));
                    }
                  }}
                  onEditFee={handleEditFee}
                  onDeleteFee={handleDeleteFee}
                  onAddFeeRecord={handleFeeAdded}
                  onApproveUpiPayment={handleFeeAdded}
                  externalFamilyTarget={managerFamilyFeeTarget}
                  onClearExternalFamilyTarget={() => setManagerFamilyFeeTarget(null)}
                  feePromises={feePromises}
                  onFeePromisesUpdated={setFeePromises}
                  usersList={usersList}
                  currentManagerUser={managerUser}
                  feeRecoverySnapshot={feeRecoverySnapshot}
                  onFeeRecoverySnapshotUpdated={setFeeRecoverySnapshot}
                  onReverseFee={handleReverseFeeReceipt}
                />
              </Suspense>
            )}

            {/* VIEW 5: USERS & STAFF DIRECTORY (Users Sheet) */}
            {managerTab === 'users' && (
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-5">
                {/* Header & Controls */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-4">
                  <div>
                    <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                      <i className="fa-solid fa-id-card-clip text-amber-600"></i>
                      <span>स्कूल स्टाफ एवं यूजर रिकॉर्ड्स (Users Sheet Directory)</span>
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Google Sheet ('Users') से सत्यापित प्रबंधक, शिक्षक व कर्मचारियों की सूची
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      onClick={fetchUsers}
                      disabled={loadingUsers}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <i className={`fa-solid fa-rotate-right ${loadingUsers ? 'fa-spin' : ''}`}></i>
                      <span>Refresh Users</span>
                    </button>
                  </div>
                </div>

                {/* Staff Summary Stats */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-[11px] text-slate-500 font-medium block">कुल स्टाफ (Total Users)</span>
                    <span className="text-lg font-bold text-slate-900">{usersList.length}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                    <span className="text-[11px] text-amber-800 font-medium block">प्रबंधक / एडमिन (Managers)</span>
                    <span className="text-lg font-bold text-amber-900">
                      {usersList.filter((u) => /manager|admin|principal|director|head/i.test(String(u.Designation || ''))).length}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
                    <span className="text-[11px] text-blue-800 font-medium block">अध्यापक (Teachers)</span>
                    <span className="text-lg font-bold text-blue-900">
                      {usersList.filter((u) => /teacher|faculty|instructor/i.test(String(u.Designation || ''))).length}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                    <span className="text-[11px] text-emerald-800 font-medium block">अन्य स्टाफ (Support)</span>
                    <span className="text-lg font-bold text-emerald-900">
                      {usersList.filter((u) => !/manager|admin|principal|director|head|teacher|faculty/i.test(String(u.Designation || ''))).length}
                    </span>
                  </div>
                </div>

                {/* Search & Role Filters */}
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="relative flex-1">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-xs pointer-events-none">
                      <i className="fa-solid fa-magnifying-glass"></i>
                    </span>
                    <input
                      type="text"
                      value={staffSearchTerm}
                      onChange={(e) => setStaffSearchTerm(e.target.value)}
                      placeholder="Search staff by Name, Username, Mobile, or User ID..."
                      className="w-full pl-8 pr-3.5 py-2 rounded-lg border border-slate-300 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 text-xs sm:text-sm outline-none"
                    />
                    {staffSearchTerm && (
                      <button
                        onClick={() => setStaffSearchTerm('')}
                        className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  <div className="w-full sm:w-56">
                    <select
                      value={staffRoleFilter}
                      onChange={(e) => setStaffRoleFilter(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:border-blue-800 focus:ring-2 focus:ring-blue-800/20 text-xs sm:text-sm bg-white"
                    >
                      <option value="all">All Designations ({usersList.length})</option>
                      {staffRoleOptions.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Staff Cards Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredUsers.length === 0 ? (
                    <div className="col-span-full text-center py-12 text-slate-400">
                      <i className="fa-solid fa-user-xmark text-4xl mb-2 text-slate-300 block"></i>
                      कोई स्टाफ यूजर नहीं मिला (No staff user records found)
                    </div>
                  ) : (
                    filteredUsers.map((user) => {
                      const isManagerRole = /manager|admin|principal|director|head/i.test(String(user.Designation || ''));
                      const isTeacherRole = /teacher|faculty/i.test(String(user.Designation || ''));
                      const cleanPhone = String(user.Mobile_number || '').replace(/\D/g, '');

                      return (
                        <div
                          key={user.User_ID || user.Username || user.Name}
                          className={`p-4 rounded-2xl border transition-all ${
                            isManagerRole
                              ? 'bg-gradient-to-br from-amber-50/70 via-white to-amber-50/40 border-amber-300 shadow-xs'
                              : 'bg-white border-slate-200 hover:shadow-xs'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2 mb-3">
                            <div className="flex items-center gap-3">
                              {user.Teacher_Photo ? (
                                <img
                                  src={user.Teacher_Photo}
                                  alt={user.Name}
                                  referrerPolicy="no-referrer"
                                  className="w-11 h-11 rounded-xl object-cover border border-slate-200 bg-slate-100 shrink-0"
                                />
                              ) : (
                                <div
                                  className={`w-11 h-11 rounded-xl flex items-center justify-center font-black text-sm shrink-0 shadow-xs ${
                                    isManagerRole
                                      ? 'bg-amber-400 text-slate-950 border border-amber-200'
                                      : isTeacherRole
                                      ? 'bg-blue-100 text-blue-900 border border-blue-200'
                                      : 'bg-slate-100 text-slate-800 border border-slate-200'
                                  }`}
                                >
                                  {isManagerRole ? (
                                    <i className="fa-solid fa-user-tie"></i>
                                  ) : isTeacherRole ? (
                                    <i className="fa-solid fa-chalkboard-user"></i>
                                  ) : (
                                    <i className="fa-solid fa-user"></i>
                                  )}
                                </div>
                              )}
                              <div>
                                <h4 className="font-bold text-slate-900 text-sm leading-tight">
                                  {user.Name || 'Unnamed Staff'}
                                </h4>
                                <span className="text-[10px] text-slate-400 font-mono">
                                  ID: {user.User_ID || 'N/A'}
                                </span>
                              </div>
                            </div>

                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                isManagerRole
                                  ? 'bg-amber-400 text-slate-950 border border-amber-500/30'
                                  : isTeacherRole
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {user.Designation || 'Staff'}
                            </span>
                          </div>

                          <div className="space-y-1.5 text-xs text-slate-600 pt-2 border-t border-slate-100">
                            {user.Username && (
                              <div className="flex items-center justify-between">
                                <span className="text-slate-400 text-[11px]">Username:</span>
                                <span className="font-mono font-medium text-slate-800">{user.Username}</span>
                              </div>
                            )}

                            {user.Mobile_number && (
                              <div className="flex items-center justify-between">
                                <span className="text-slate-400 text-[11px]">Mobile:</span>
                                <div className="flex items-center gap-1.5">
                                  <a
                                    href={`tel:${user.Mobile_number}`}
                                    className="font-medium text-blue-700 hover:underline"
                                  >
                                    {user.Mobile_number}
                                  </a>
                                  {cleanPhone.length >= 10 && (
                                    <a
                                      href={`https://wa.me/91${cleanPhone.slice(-10)}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="text-emerald-600 hover:text-emerald-700"
                                      title="Chat on WhatsApp"
                                    >
                                      <i className="fa-brands fa-whatsapp text-xs"></i>
                                    </a>
                                  )}
                                </div>
                              </div>
                            )}

                            {/* Manager Class Assignment Control (Supports 1, 2, 3 or more classes) */}
                            {(() => {
                              const userClasses = parseAssignedClasses(user.Assigned_Class);
                              const handleToggleClass = (cls: string) => {
                                const exists = userClasses.some((c) => c.toLowerCase() === cls.toLowerCase());
                                const next = exists
                                  ? userClasses.filter((c) => c.toLowerCase() !== cls.toLowerCase())
                                  : [...userClasses, cls];
                                handleAssignClassToUser(user.User_ID || user.Username, next, user.Name);
                              };
                              const handleClearAll = () => {
                                handleAssignClassToUser(user.User_ID || user.Username, [], user.Name);
                              };

                              return (
                                <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
                                  <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                                    <span className="flex items-center gap-1.5">
                                      <i className="fa-solid fa-graduation-cap text-amber-500"></i>
                                      <span>असाइन कक्षाएं ({userClasses.length}):</span>
                                    </span>
                                    {userClasses.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={handleClearAll}
                                        className="text-[10px] text-rose-600 hover:text-rose-800 font-semibold cursor-pointer underline"
                                        title="सभी असाइन कक्षाएं हटाएं"
                                      >
                                        सब हटाएं
                                      </button>
                                    )}
                                  </div>

                                  {/* Badges of assigned classes with remove buttons */}
                                  {userClasses.length > 0 ? (
                                    <div className="flex flex-wrap gap-1.5">
                                      {userClasses.map((cls) => (
                                        <span
                                          key={cls}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-bold shadow-2xs"
                                        >
                                          <span>Class {getClassName(cls)}</span>
                                          <button
                                            type="button"
                                            onClick={() => handleToggleClass(cls)}
                                            className="w-3.5 h-3.5 rounded-full hover:bg-rose-500 hover:text-white flex items-center justify-center text-[9px] text-emerald-700 transition-colors cursor-pointer"
                                            title={`Class ${getClassName(cls)} हटाएं`}
                                          >
                                            ✕
                                          </button>
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <p className="text-[11px] text-slate-400 italic">कोई कक्षा असाइन नहीं है (1 या अधिक जोड़ें)</p>
                                  )}

                                  {/* Quick Click-to-Assign / Toggle Chips */}
                                  <div className="space-y-1">
                                    <span className="text-[10px] text-slate-500 font-semibold block">
                                      क्लिक करके कक्षा जोड़ें या हटाएं (1, 2, 3 या अधिक):
                                    </span>
                                    <div className="flex flex-wrap gap-1">
                                      {classOptions.map((c) => {
                                        const isAssigned = userClasses.some((uc) => uc.toLowerCase() === c.toLowerCase());
                                        return (
                                          <button
                                            key={c}
                                            type="button"
                                            onClick={() => handleToggleClass(c)}
                                            className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all cursor-pointer ${
                                              isAssigned
                                                ? 'bg-emerald-600 text-white shadow-xs'
                                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200'
                                            }`}
                                            title={isAssigned ? `Class ${getClassName(c)} (क्लिक करके हटाएं)` : `Class ${getClassName(c)} (क्लिक करके जोड़ें)`}
                                          >
                                            {isAssigned ? '✓ ' : '+ '}Class {getClassName(c)}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>

                                  {/* Dropdown to add from all class options */}
                                  <select
                                    value=""
                                    onChange={(e) => {
                                      if (e.target.value) {
                                        handleToggleClass(e.target.value);
                                        e.target.value = '';
                                      }
                                    }}
                                    className="w-full px-2 py-1 rounded-lg border border-slate-300 text-[11px] font-medium bg-white text-slate-700 outline-none cursor-pointer"
                                  >
                                    <option value="">➕ अन्य कक्षा सूची से जोड़ें...</option>
                                    {classOptions
                                      .filter((c) => !userClasses.some((uc) => uc.toLowerCase() === c.toLowerCase()))
                                      .map((c) => (
                                        <option key={c} value={c}>
                                          + Class {getClassName(c)}
                                        </option>
                                      ))}
                                  </select>
                                </div>
                              );
                            })()}

                            {/* Dynamic Fee Recovery Role Control (Manager can toggle OFF / Class Teacher / Fee Incharge per staff) */}
                            {!isManagerRole && !isAdminDesignation(user.Designation) && (() => {
                              const roleKey = getPrimaryStaffRoleKey(user);
                              const currentStaffRole = getStaffConfiguredRole(user, feeRecoverySnapshot.config);
                              const isSavingThis = savingStaffRecoveryKey === roleKey;
                              const applyRole = async (nextRole: 'off' | 'class_teacher' | 'fee_incharge') => {
                                if (!roleKey || isSavingThis) return;
                                setSavingStaffRecoveryKey(roleKey);
                                const res = await saveFeeRecoveryConfigOnServer({
                                  targetUserKey: roleKey,
                                  targetUserName: user.Name,
                                  role: nextRole,
                                  updatedBy: managerUser?.Name || 'Manager',
                                });
                                setFeeRecoverySnapshot(res.snapshot);
                                setSavingStaffRecoveryKey(null);
                                if (!res.ok && res.error) {
                                  setSyncToastMessage(res.error);
                                  setTimeout(() => setSyncToastMessage(null), 4000);
                                }
                              };

                              return (
                                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                                  <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                                    <span className="flex items-center gap-1.5">
                                      <i className="fa-solid fa-hand-holding-dollar text-emerald-600"></i>
                                      <span>फीस वसूली रोल (ON / OFF):</span>
                                    </span>
                                    {isSavingThis && (
                                      <i className="fa-solid fa-circle-notch fa-spin text-blue-700 text-[11px]"></i>
                                    )}
                                  </div>
                                  <div className="grid grid-cols-3 gap-1">
                                    <button
                                      type="button"
                                      disabled={isSavingThis}
                                      onClick={() => applyRole('off')}
                                      className={`px-1.5 py-1 rounded-lg text-[10px] font-bold border cursor-pointer transition-all ${
                                        currentStaffRole === 'off'
                                          ? 'bg-rose-600 text-white border-rose-700'
                                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                      }`}
                                    >
                                      🚫 बंद
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isSavingThis}
                                      onClick={() => applyRole('class_teacher')}
                                      className={`px-1.5 py-1 rounded-lg text-[10px] font-bold border cursor-pointer transition-all ${
                                        currentStaffRole === 'class_teacher'
                                          ? 'bg-blue-900 text-amber-300 border-blue-950'
                                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                      }`}
                                    >
                                      🏫 क्लास
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isSavingThis}
                                      onClick={() => applyRole('fee_incharge')}
                                      className={`px-1.5 py-1 rounded-lg text-[10px] font-bold border cursor-pointer transition-all ${
                                        currentStaffRole === 'fee_incharge'
                                          ? 'bg-emerald-700 text-white border-emerald-800'
                                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                      }`}
                                    >
                                      💼 Incharge
                                    </button>
                                  </div>
                                </div>
                              );
                            })()}

                            {/* Manager Assigned Subjects, Department & Teacher Photo Controls */}
                            {(() => {
                              const userSubjects = parseAssignedSubjects(user.Assigned_Subjects);
                              const handleToggleSubject = (subj: string) => {
                                const exists = userSubjects.some((s) => s.toLowerCase() === subj.toLowerCase());
                                const next = exists
                                  ? userSubjects.filter((s) => s.toLowerCase() !== subj.toLowerCase())
                                  : [...userSubjects, subj];
                                handleSaveTeacherProfile(user, { assigned_subjects: next.join(', ') });
                              };
                              return (
                                <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
                                  <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                                    <span className="flex items-center gap-1.5">
                                      <i className="fa-solid fa-book-open text-violet-600"></i>
                                      <span>असाइन विषय ({userSubjects.length}):</span>
                                    </span>
                                    {userSubjects.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => handleSaveTeacherProfile(user, { assigned_subjects: '' })}
                                        className="text-[10px] text-rose-600 hover:text-rose-800 font-semibold cursor-pointer underline"
                                      >
                                        सब हटाएं
                                      </button>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap gap-1">
                                    {TEACHER_SUBJECT_OPTIONS.map((subj) => {
                                      const active = userSubjects.some((s) => s.toLowerCase() === subj.toLowerCase());
                                      return (
                                        <button
                                          key={subj}
                                          type="button"
                                          onClick={() => handleToggleSubject(subj)}
                                          className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                            active
                                              ? 'bg-violet-700 text-white'
                                              : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200'
                                          }`}
                                        >
                                          {active ? '✓ ' : '+ '}
                                          {subj}
                                        </button>
                                      );
                                    })}
                                  </div>

                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                                    <select
                                      value={user.Department || ''}
                                      onChange={(e) => handleSaveTeacherProfile(user, { department: e.target.value })}
                                      className="px-2 py-1 rounded-lg border border-slate-300 text-[11px] font-medium bg-white text-slate-700 outline-none cursor-pointer"
                                    >
                                      <option value="">🏢 विभाग (Department) चुनें...</option>
                                      {TEACHER_DEPARTMENT_OPTIONS.map((dept) => (
                                        <option key={dept} value={dept}>
                                          {dept}
                                        </option>
                                      ))}
                                    </select>

                                    <div className="flex items-center gap-1.5">
                                      <label className="flex-1 px-2 py-1 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-900 text-[11px] font-bold text-center cursor-pointer transition-colors">
                                        <i className="fa-solid fa-camera mr-1"></i>
                                        {user.Teacher_Photo ? 'फोटो बदलें' : 'फोटो अपलोड'}
                                        <input
                                          type="file"
                                          accept="image/*"
                                          className="hidden"
                                          onChange={async (e) => {
                                            const f = e.target.files?.[0];
                                            e.target.value = '';
                                            if (!f) return;
                                            try {
                                              const compressed = await resizeTeacherPhotoToDataUrl(f);
                                              await handleSaveTeacherProfile(user, { teacher_photo: compressed });
                                            } catch {
                                              setSyncToastMessage('⚠️ फोटो प्रोसेस करने में त्रुटि हुई');
                                              setTimeout(() => setSyncToastMessage(null), 3000);
                                            }
                                          }}
                                        />
                                      </label>
                                      {user.Teacher_Photo && (
                                        <button
                                          type="button"
                                          onClick={() => handleSaveTeacherProfile(user, { teacher_photo: '' })}
                                          className="px-2 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold cursor-pointer"
                                          title="फोटो हटाएं"
                                        >
                                          ✕
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}

                            {user.Last_AI_Run && (
                              <div className="flex items-center justify-between">
                                <span className="text-slate-400 text-[11px]">Last AI Run:</span>
                                <span className="text-[10px] text-slate-500">
                                  {user.Last_AI_Run}
                                </span>
                              </div>
                            )}

                            <div className="flex items-center justify-between pt-1">
                              <span className="text-slate-400 text-[11px]">Password:</span>
                              <span className="text-[11px] font-mono text-emerald-700 flex items-center gap-1">
                                <i className="fa-solid fa-lock text-[10px]"></i>
                                Configured in Sheet
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* VIEW 5B: STAFF ATTENDANCE (School QR & Staff Roster) */}
            {managerTab === 'staffAttendance' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>स्टाफ उपस्थिति रजिस्टर लोड हो रहा है...</span>
                  </div>
                }
              >
                <StaffAttendanceView
                  currentUser={managerUser || { Name: 'School Manager', Designation: 'Manager', User_ID: 'M1', Username: 'manager', Mobile_number: '' }}
                  allStaffUsers={usersList}
                  attendanceRecords={staffAttendanceList}
                  onOpenScanner={() => setIsStaffAttendanceScannerOpen(true)}
                  onOpenSchoolQr={() => setIsSchoolQrModalOpen(true)}
                  onManualCheckIn={handleStaffCheckInSuccess}
                  onRefresh={() => fetchStaffAttendance(false)}
                  isLoading={loadingStaffAttendance}
                  isManager={true}
                />
              </Suspense>
            )}

            {/* VIEW 6: VAN LIVE TRACKING */}
            {managerTab === 'vanTracking' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>वैन लाइव GPS ट्रैकर लोड हो रहा है...</span>
                  </div>
                }
              >
                <ManagerVanTracker
                  students={students}
                  users={usersList}
                  onOpenDriverPortal={openDriverPortalWithLicenseGuard}
                  getClassName={getClassName}
                />
              </Suspense>
            )}

            {/* VIEW 7: MANAGER ATTENDANCE & ABSENT ALERTS */}
            {managerTab === 'attendance' && (
              <div className="space-y-4 animate-fadeIn">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 sm:p-5 rounded-3xl border border-slate-200 shadow-2xs">
                  <div>
                    <h3 className="font-black text-lg text-slate-900 flex items-center gap-2">
                      <i className="fa-solid fa-calendar-check text-emerald-600"></i>
                      <span>उपस्थिति व अनुपस्थित छात्र अलर्ट हब (Attendance & Absent Alerts)</span>
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      कक्षावार छात्रों की मासिक हाजिरी कैलेंडर देखें अथवा आज के अनुपस्थित छात्रों को 1-क्लिक में WhatsApp सूचना भेजें।
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        setBulkAttendanceInitialClass('all');
                        setBulkAttendanceInitialMode('attendance');
                        setBulkAttendanceModalOpen(true);
                      }}
                      className="px-3.5 py-2 rounded-xl text-xs font-black bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white flex items-center gap-1.5 shadow-xs cursor-pointer transition-all active:scale-95"
                      title="किसी भी कक्षा की पूरी हाजिरी व आचरण रजिस्टर खोलें"
                    >
                      <i className="fa-solid fa-users-viewfinder text-amber-300"></i>
                      <span>📋 क्लास हाजिरी रजिस्टर</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setAttendanceCalendarMode('calendar');
                      }}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                        attendanceCalendarMode === 'calendar'
                          ? 'bg-blue-900 text-amber-300 shadow-xs'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      <i className="fa-solid fa-calendar-days"></i>
                      <span>मासिक कैलेंडर व्यू</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setAttendanceCalendarMode('absent_list');
                      }}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                        attendanceCalendarMode === 'absent_list'
                          ? 'bg-rose-600 text-white shadow-xs'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      <i className="fa-solid fa-user-xmark"></i>
                      <span>अनुपस्थित छात्र (WhatsApp)</span>
                    </button>
                  </div>
                </div>

                {/* Manager Permission Control: Enable/Disable Teacher QR Attendance (All Classes) */}
                <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start sm:items-center gap-3">
                    <span
                      className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0 ${
                        teacherQrAttendanceAllowed
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      <i className={`fa-solid ${teacherQrAttendanceAllowed ? 'fa-unlock-keyhole' : 'fa-lock'}`}></i>
                    </span>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="font-black text-xs sm:text-sm text-slate-900">
                          टीचर डैशबोर्ड QR हाजिरी अनुमति (सभी कक्षाओं के लिए खुला)
                        </h4>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                            teacherQrAttendanceAllowed
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}
                        >
                          {teacherQrAttendanceAllowed ? '🟢 चालू (ON)' : '🔒 बंद (OFF)'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {teacherQrAttendanceAllowed
                          ? 'अभी सभी टीचर्स अपने पोर्टल से किसी भी कक्षा के छात्र का QR कोड स्कैन करके तुरंत हाजिरी लगा सकते हैं।'
                          : 'अभी टीचर्स के लिए QR हाजिरी स्कैनर बंद है। चालू करते ही टीचर्स के पोर्टल पर लाइव दिखने लगेगा।'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={teacherQrAttendanceToggleBusy}
                    onClick={() => handleToggleTeacherQrAttendance()}
                    className={`px-4 py-2 rounded-xl text-xs font-black flex items-center justify-center gap-2 shrink-0 cursor-pointer transition-all shadow-xs active:scale-95 ${
                      teacherQrAttendanceAllowed
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    } ${teacherQrAttendanceToggleBusy ? 'opacity-60 cursor-wait' : ''}`}
                  >
                    <i className={`fa-solid ${teacherQrAttendanceAllowed ? 'fa-toggle-on' : 'fa-toggle-off'} text-sm`}></i>
                    <span>
                      {teacherQrAttendanceAllowed ? 'टीचर QR हाजिरी बंद करें (Turn OFF)' : 'टीचर QR हाजिरी चालू करें (Turn ON)'}
                    </span>
                  </button>
                </div>

                {/* Directly Embedded Attendance & Absent Management Hub */}
                <Suspense
                  fallback={
                    <div className="bg-white rounded-3xl p-10 text-center text-slate-500 font-bold border border-slate-200">
                      <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-xl"></i>
                      <span>उपस्थिति व अनुपस्थित हब लोड हो रहा है...</span>
                    </div>
                  }
                >
                  <AttendanceCalendarModal
                    embedded={true}
                    isOpen={true}
                    selectedStudent={selectedStudent || previewQRStudent || students[0]}
                    allStudents={students}
                    behaviorRecords={behaviorList}
                    initialMode={attendanceCalendarMode}
                    schoolName={schoolCfg.schoolName}
                    onSelectStudent={(st) => setSelectedStudent(st)}
                  />
                </Suspense>
              </div>
            )}

            {/* VIEW 8: MANAGER SCHOOL NOTICE BOARD */}
            {managerTab === 'notices' && (
              <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-sm animate-fadeIn">
                <SchoolNoticeBoard
                  schoolName={schoolCfg.schoolName}
                  isManager={true}
                  notices={schoolNotices}
                  onNoticesUpdate={handleUpdateSchoolNotices}
                />
              </div>
            )}

            {/* VIEW 8B: MANAGER GATE PASS & HYBRID OTP SETTINGS */}
            {managerTab === 'gatePass' && managerUser && (
              <div className="animate-fadeIn">
                <Suspense
                  fallback={
                    <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                      <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                      <span>{currentLang === 'en' ? 'Loading Gate Pass Control...' : 'गेट पास प्रबंधन लोड हो रहा है...'}</span>
                    </div>
                  }
                >
                  <StaffGatePassManager
                    mode="manager"
                    currentUserName={managerUser.Name || 'Manager'}
                    currentLang={currentLang}
                    students={students}
                    passes={gatePassesList}
                    config={gatePassConfig}
                    isRefreshing={gatePassRefreshing}
                    onRefresh={() => refreshGatePasses(true)}
                    onConfigUpdated={setGatePassConfig}
                    onPassChanged={async () => {
                      await refreshGatePasses(true);
                    }}
                    getClassName={getClassName}
                    getStudentPhoto={getStudentPhoto}
                  />
                </Suspense>
              </div>
            )}

            {/* VIEW 9: VILLAGE ROUTE AUTO & TRANSPORT MANAGER */}
            {managerTab === 'autoTransport' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>ऑटो व रूट फीस प्रबंधन लोड हो रहा है...</span>
                  </div>
                }
              >
                <VillageRouteAutoManager
                  students={students}
                  getClassName={getClassName}
                />
              </Suspense>
            )}

            {/* VIEW 10: TEACHER PERFORMANCE TRACKING, MONTHLY LEADERBOARD & TEACHER OF THE YEAR */}
            {managerTab === 'teacherPerformance' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>शिक्षक प्रदर्शन ट्रैकिंग व लीडरबोर्ड लोड हो रहा है...</span>
                  </div>
                }
              >
                <TeacherPerformanceDashboard
                  users={usersList}
                  managerName={managerUser?.Name || 'प्रबंधक / प्रधानाचार्य'}
                  homeworkList={homeworkList}
                  homeworkTrackerList={hwTrackerList}
                  staffAttendanceList={staffAttendanceList}
                  behaviorList={behaviorList}
                  students={students}
                  examMarks={examMarksList}
                  reportCardMeta={reportCardMetaMap}
                  pendingMarks={reportCardWorkflow.pendingMarks}
                  classMap={classMap}
                  academicsConfig={academicsConfig}
                />
              </Suspense>
            )}

            {/* VIEW 11: DIGITAL REPORT CARDS & EXAM MARKS (WEEKLY + QUARTERLY + HALF-YEARLY + ANNUAL) */}
            {managerTab === 'reportCards' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>डिजिटल मार्कशीट व रिपोर्ट कार्ड सिस्टम लोड हो रहा है...</span>
                  </div>
                }
              >
                <ReportCardManagerView
                  students={students}
                  users={usersList}
                  behaviorList={behaviorList}
                  weeklyTests={weeklyTestsList}
                  examMarks={examMarksList}
                  homeworkTracker={hwTrackerList}
                  reportCardMeta={reportCardMetaMap}
                  onExamMarksUpdated={(marks) => setExamMarksList(marks)}
                  onReportCardMetaUpdated={(meta) => setReportCardMetaMap(meta)}
                  accessConfig={reportCardWorkflow.accessConfig}
                  pendingMarks={reportCardWorkflow.pendingMarks}
                  pendingMeta={reportCardWorkflow.pendingMeta}
                  onWorkflowUpdated={(snap) => setReportCardWorkflow(snap)}
                  currentUser={{
                    id: managerUser?.User_ID || 'MANAGER',
                    name: managerUser?.Name || 'प्रबंधक / प्रधानाचार्य',
                    role: 'Manager',
                  }}
                  isManager={true}
                  classMap={classMap}
                  academicsConfig={academicsConfig}
                />
              </Suspense>
            )}

            {/* VIEW 11B: STUDENT PROGRESS & 90-DAY FLN IMPROVEMENT SYSTEM */}
            {managerTab === 'student_progress' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-emerald-600 mr-2 text-2xl"></i>
                    <span>विद्यार्थी प्रगति व 90-दिन FLN ट्रैकर लोड हो रहा है...</span>
                  </div>
                }
              >
                <StudentProgressFLNView
                  students={students}
                  behaviorList={behaviorList}
                  homeworkTracker={hwTrackerList}
                  classMap={classMap}
                  academicsConfig={academicsConfig}
                  isManager={true}
                  currentUser={{
                    id: managerUser?.User_ID || 'MANAGER',
                    name: managerUser?.Name || 'प्रबंधक / प्रधानाचार्य',
                    role: 'Manager',
                  }}
                />
              </Suspense>
            )}

            {/* VIEW 12: EXAM HALL PASS / ADMIT CARD (9 HALL PASSES PER A4 SHEET) */}
            {managerTab === 'hallPass' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>परीक्षा हॉल पास जनरेटर लोड हो रहा है...</span>
                  </div>
                }
              >
                <HallPassManagerView
                  students={students}
                  feeRecords={feeRecords}
                  config={hallPassConfig}
                  onConfigChange={setHallPassConfig}
                  getClassName={getClassName}
                  getStudentPhoto={getStudentPhoto}
                  managerName={managerUser?.Name || 'प्रबंधक / प्रधानाचार्य'}
                  users={usersList}
                />
              </Suspense>
            )}

            {/* VIEW 13: PARENT REVIEWS & MARKETING POSTER STUDIO */}
            {managerTab === 'parentReviews' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>पैरेंट रिव्यू व मार्केटिंग स्टूडियो लोड हो रहा है...</span>
                  </div>
                }
              >
                <ManagerParentReviewsView
                  reviews={parentReviewsList}
                  onReviewsChange={setParentReviewsList}
                  onRefreshReviews={() => refreshParentReviews(true)}
                  students={students}
                  getClassName={getClassName}
                  getStudentPhoto={getStudentPhoto}
                />
              </Suspense>
            )}

            {/* VIEW 14: ACADEMICS, SESSIONS, SECTIONS, TIMETABLE & PROMOTION ERP */}
            {managerTab === 'academics' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>Academics व टाइमटेबल मॉड्यूल लोड हो रहा है...</span>
                  </div>
                }
              >
                <AcademicsManagerView
                  config={academicsConfig}
                  onSaveConfig={handleSaveAcademicsConfig}
                  onLocalConfigUpdated={setAcademicsConfig}
                  onRefreshFromSheet={handleRefreshAcademicsFromSheet}
                  onOpenSheetSetup={isOwnerToolsEnabled(schoolCfg) ? () => setSheetSyncModalOpen(true) : undefined}
                  students={students}
                  users={usersList}
                  staffAttendanceList={staffAttendanceList}
                  classMap={classMap}
                  getClassName={getClassName}
                  managerName={managerUser?.Name || 'प्रबंधक'}
                  managerUser={managerUser}
                  initialSubTab={academicsInitialSubTab}
                  onPromoteStudentsApplied={handleApplyAcademicOverridesToStudents}
                />
              </Suspense>
            )}

            {/* VIEW 15: MANAGER -> TEACHER ASSIGNMENTS HUB */}
            {managerTab === 'teacherAssignments' && (
              <Suspense
                fallback={
                  <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                    <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                    <span>टीचर असाइनमेंट मॉड्यूल लोड हो रहा है...</span>
                  </div>
                }
              >
                <ManagerTeacherAssignmentsView
                  config={academicsConfig}
                  users={usersList}
                  managerName={managerUser?.Name || 'प्रबंधक'}
                  onSaveConfig={handleSaveAcademicsConfig}
                  onRefreshFromServer={handleRefreshAcademicsFromSheet}
                  onOpenTimetableInbox={() => {
                    setAcademicsInitialSubTab('proposals');
                    handleSelectManagerTab('academics', true);
                  }}
                  onOpenManagerTeaching={() => {
                    setAcademicsInitialSubTab('my_teaching');
                    handleSelectManagerTab('academics', true);
                  }}
                />
              </Suspense>
            )}
          </div>
          );
        })()}

        {/* ========================================================================= */}
        {/* 5. DRIVER PORTAL                                                          */}
        {/* ========================================================================= */}
        {activeTab === 'driver' && isModuleEnabled(license, 'vanTracking') && (
          <Suspense
            fallback={
              <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                <span>ड्राइवर पोर्टल लोड हो रहा है...</span>
              </div>
            }
          >
            <DriverPortal
              users={usersList}
              initialBusId={driverMagicBusId}
              autoStartFromLink={driverAutoTrackFromLink}
              loggedDriverUser={driverUser}
              onDriverLogin={handleDriverLogin}
              onDriverLogout={handleDriverLogout}
              onBackToHome={() => setActiveTab('home')}
              onOpenManagerTracker={() => {
                if (!isModuleEnabled(license, 'vanTracking')) {
                  setUpgradeModalModule('vanTracking');
                  return;
                }
                setActiveTab('manager');
                setManagerTab('vanTracking');
              }}
            />
          </Suspense>
        )}

        {/* ========================================================================= */}
        {/* 6. GUARD / GATEKEEPER PORTAL                                              */}
        {/* ========================================================================= */}
        {activeTab === 'guard' && !guardUser && (
          <div className="max-w-md mx-auto my-8 animate-fadeIn">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className="mb-4 px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs sm:text-sm rounded-xl border border-slate-200 shadow-xs flex items-center gap-2 cursor-pointer transition-colors"
            >
              <i className="fa-solid fa-arrow-left text-xs"></i>
              <span>{t.backToRoles}</span>
            </button>

            <div className="bg-white rounded-3xl shadow-xl border border-slate-200 overflow-hidden">
              <div className="bg-[#0c2340] px-6 py-5 text-white border-b-4 border-amber-400">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center text-lg shrink-0">
                    <i className="fa-solid fa-shield-halved"></i>
                  </div>
                  <div>
                    <h2 className="text-lg font-extrabold text-white">
                      {currentLang === 'en' ? 'Gatekeeper / Guard Login' : 'गार्ड / गेटकीपर लॉगिन'}
                    </h2>
                    <p className="text-xs text-blue-100/90">
                      {currentLang === 'en'
                        ? 'Enter your staff Guard credentials to verify student gate passes.'
                        : 'गेट पास OTP व QR सत्यापन के लिए अपना गार्ड यूजर आईडी व पासवर्ड डालें।'}
                    </p>
                  </div>
                </div>
              </div>

              <form onSubmit={handleGuardLogin} className="p-6 space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {currentLang === 'en' ? 'Guard Username, ID or Mobile:' : 'गार्ड यूजरनेम, यूजर आईडी या मोबाइल:'}
                  </label>
                  <input
                    type="text"
                    value={guardLoginInput}
                    onChange={(e) => {
                      setGuardLoginInput(e.target.value);
                      if (guardLoginError) setGuardLoginError(null);
                    }}
                    placeholder={currentLang === 'en' ? 'e.g. guard1 or 9876543210' : 'जैसे: guard1 या मोबाइल नंबर'}
                    className="w-full min-h-[46px] px-4 py-2.5 bg-slate-50 focus:bg-white text-slate-900 font-bold text-sm rounded-xl border-2 border-slate-300 focus:border-[#0c2340] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {t.teacherPasswordLabel}
                  </label>
                  <input
                    type="password"
                    value={guardPasswordInput}
                    onChange={(e) => {
                      setGuardPasswordInput(e.target.value);
                      if (guardLoginError) setGuardLoginError(null);
                    }}
                    placeholder={currentLang === 'en' ? 'Enter password' : 'पासवर्ड दर्ज करें'}
                    className="w-full min-h-[46px] px-4 py-2.5 bg-slate-50 focus:bg-white text-slate-900 font-bold text-sm rounded-xl border-2 border-slate-300 focus:border-[#0c2340] outline-none"
                  />
                </div>
                {guardLoginError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-bold">
                    {guardLoginError}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={guardLoginSubmitting || !guardLoginInput.trim() || !guardPasswordInput.trim()}
                  className="w-full min-h-[48px] py-3 px-6 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-black text-sm rounded-xl shadow-md transition-all cursor-pointer disabled:opacity-50"
                >
                  {guardLoginSubmitting
                    ? t.teacherLoggingIn
                    : currentLang === 'en'
                    ? 'Open Gatekeeper Console →'
                    : 'गेटकीपर डेस्क खोलें →'}
                </button>
              </form>
            </div>
          </div>
        )}

        {activeTab === 'guard' && guardUser && (
          <div className="space-y-4 animate-fadeIn">
            <div className="bg-white rounded-2xl border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-[#0c2340] text-amber-300 flex items-center justify-center">
                  <i className="fa-solid fa-shield-halved"></i>
                </span>
                <div>
                  <div className="text-xs font-extrabold text-slate-900">{guardUser.Name || 'Gatekeeper'}</div>
                  <div className="text-[11px] text-slate-500">{guardUser.Designation || 'Security Guard'}</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('home')}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
                >
                  {t.roleSelection}
                </button>
                <button
                  type="button"
                  onClick={handleGuardLogout}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 text-xs font-bold cursor-pointer"
                >
                  {t.logout}
                </button>
              </div>
            </div>

            <Suspense
              fallback={
                <div className="bg-white rounded-3xl p-12 text-center text-slate-500 font-bold border border-slate-200">
                  <i className="fa-solid fa-circle-notch fa-spin text-amber-500 mr-2 text-2xl"></i>
                  <span>{currentLang === 'en' ? 'Loading Gatekeeper Console...' : 'गार्ड डेस्क लोड हो रहा है...'}</span>
                </div>
              }
            >
              <StaffGatePassManager
                mode="guard"
                currentUserName={guardUser.Name || 'Guard'}
                currentLang={currentLang}
                students={students}
                passes={gatePassesList}
                config={gatePassConfig}
                isRefreshing={gatePassRefreshing}
                onRefresh={() => refreshGatePasses(true)}
                onConfigUpdated={setGatePassConfig}
                onPassChanged={async () => {
                  await refreshGatePasses(true);
                }}
                getClassName={getClassName}
                getStudentPhoto={getStudentPhoto}
              />
            </Suspense>
          </div>
        )}
      </main>

      {/* ========================================================================= */}
      {/* STUDENT DETAIL MODAL                                                      */}
      {/* ========================================================================= */}
      {selectedStudentDetail && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center p-3 sm:p-4 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 relative my-auto max-h-[92vh] overflow-y-auto animate-fadeIn">
            <button
              onClick={() => setSelectedStudentDetail(null)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 text-lg cursor-pointer"
            >
              ✕
            </button>

            <div className="flex items-center gap-3.5 mb-5 pb-4 border-b border-slate-100">
              <StudentAvatar
                student={selectedStudentDetail}
                photoUrl={getStudentPhoto(selectedStudentDetail)}
                size="lg"
              />
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {selectedStudentDetail.Student_Name}
                </h3>
                <p className="text-xs text-slate-500">
                  Class: <span className="font-semibold text-blue-900">{getClassName(selectedStudentDetail.Class)}</span> {selectedStudentDetail.Class !== getClassName(selectedStudentDetail.Class) ? <span className="text-slate-400 font-mono text-[10px]">({selectedStudentDetail.Class})</span> : ''} | Student ID: {selectedStudentDetail.Student_ID}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                <span className="text-slate-400 block text-[10px]">Admission Number</span>
                <span className="font-bold text-slate-800">{selectedStudentDetail.Admission_Number}</span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                <span className="text-slate-400 block text-[10px]">Roll Number</span>
                <span className="font-bold text-slate-800">{selectedStudentDetail.Roll_Number}</span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                <span className="text-slate-400 block text-[10px]">Father&apos;s Name</span>
                <span className="font-bold text-slate-800">{selectedStudentDetail.Father_Name || '—'}</span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                <span className="text-slate-400 block text-[10px]">Mother&apos;s Name</span>
                <span className="font-bold text-slate-800">{selectedStudentDetail.Mother_Name || '—'}</span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                <span className="text-slate-400 block text-[10px]">Parent Mobile</span>
                <span className="font-bold text-slate-800">{selectedStudentDetail.Parent_Mobile || '—'}</span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                <span className="text-slate-400 block text-[10px]">Village / Route</span>
                <span className="font-bold text-slate-800">
                  {selectedStudentDetail['Village/rRoute'] || selectedStudentDetail.Village || '—'}
                </span>
              </div>
              <div className="bg-blue-50/70 p-3 rounded-lg border border-blue-200">
                <span className="text-blue-700 block text-[10px] font-bold">Session Start Month (शुल्क प्रारंभ)</span>
                <span className="font-extrabold text-blue-950">{selectedStudentDetail.Session_Start_Month || 'April'}</span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                <span className="text-slate-400 block text-[10px]">Gender (लिंग)</span>
                <span className="font-bold text-slate-800">
                  {selectedStudentDetail.Gender === 'Boy'
                    ? '👦 लड़का (Boy)'
                    : selectedStudentDetail.Gender === 'Girl'
                    ? '👧 लड़की (Girl)'
                    : selectedStudentDetail.Gender || '—'}
                </span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 flex items-center justify-between">
                <div>
                  <span className="text-slate-400 block text-[10px]">Opening Due</span>
                  <span className="font-bold text-slate-800">₹{selectedStudentDetail.Balance_Amount || 0}</span>
                </div>
                {Boolean(managerUser || activeTab === 'manager') && (
                  <button
                    type="button"
                    onClick={() => {
                      setStudentToEdit(selectedStudentDetail);
                      setAddStudentModalOpen(true);
                      setSelectedStudentDetail(null);
                    }}
                    className="px-2.5 py-1 bg-amber-400 hover:bg-amber-500 text-slate-950 font-bold rounded-lg text-[11px] shadow-2xs cursor-pointer flex items-center gap-1 transition-all"
                    title="छात्र विवरण व सत्र प्रारंभ माह संपादित करें"
                  >
                    <i className="fa-solid fa-pen-to-square text-[10px]"></i>
                    <span>एडिट करें</span>
                  </button>
                )}
              </div>
              {hideModalFeeStatus ? (
                <div className="col-span-2 p-2.5 rounded-lg bg-slate-50 border border-dashed border-slate-200 flex justify-between items-center text-xs text-slate-500">
                  <span className="flex items-center gap-1.5">
                    <i className="fa-solid fa-eye-slash text-slate-400"></i>
                    <span>शुल्क स्थिति छिपाई गई है (Fee status hidden)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setHideModalFeeStatus(false)}
                    className="text-[11px] font-bold text-blue-900 hover:underline cursor-pointer"
                  >
                    शुल्क स्थिति दिखाएं (Show Fee Status)
                  </button>
                </div>
              ) : (() => {
                const bal = getStudentBalance(selectedStudentDetail);
                const isDue = bal > 0;
                return (
                  <div
                    className={`col-span-2 p-3.5 rounded-xl border flex flex-col gap-2.5 transition-colors ${
                      isDue
                        ? 'bg-rose-50 border-rose-300 text-rose-950 shadow-2xs'
                        : bal < 0
                        ? 'bg-purple-50 border-purple-300 text-purple-950 shadow-2xs'
                        : 'bg-emerald-50 border-emerald-300 text-emerald-950 shadow-2xs'
                    }`}
                  >
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center text-sm font-bold shrink-0 ${
                            isDue
                              ? 'bg-rose-600 text-white'
                              : bal < 0
                              ? 'bg-purple-600 text-white'
                              : 'bg-emerald-600 text-white'
                          }`}
                        >
                          <i className={`fa-solid ${
                            isDue
                              ? 'fa-triangle-exclamation'
                              : bal < 0
                              ? 'fa-hand-holding-dollar'
                              : 'fa-circle-check'
                          }`}></i>
                        </div>
                        <div>
                          <div
                            className={`text-[10px] uppercase font-bold tracking-wider flex items-center gap-1.5 ${
                              isDue
                                ? 'text-rose-800'
                                : bal < 0
                                ? 'text-purple-800'
                                : 'text-emerald-800'
                            }`}
                          >
                            <span>{bal < 0 ? 'FEE ADVANCE STATUS' : 'FEE DUE STATUS'}</span>
                            <span
                              className={`text-[9px] px-1.5 py-0.2 rounded font-extrabold uppercase ${
                                isDue
                                  ? 'bg-rose-200 text-rose-900 border border-rose-300'
                                  : bal < 0
                                  ? 'bg-purple-200 text-purple-900 border border-purple-300'
                                  : 'bg-emerald-200 text-emerald-900 border border-emerald-300'
                              }`}
                            >
                              {isDue ? 'PAYMENT DUE' : bal < 0 ? 'ADVANCE PAID' : 'CLEARED'}
                            </span>
                          </div>
                          <div className={`text-xs font-semibold ${
                            isDue ? 'text-rose-700' : bal < 0 ? 'text-purple-700' : 'text-emerald-700'
                          }`}>
                            {isDue
                              ? 'Pending Balance from Fee Collection'
                              : bal < 0
                              ? `₹${Math.abs(bal)} Advance Paid (अग्रिम शुल्क जमा)`
                              : 'Zero Balance (All fees paid)'}
                          </div>
                        </div>
                      </div>
                      <div className="text-right">
                        <div className={`text-base font-extrabold ${
                          isDue ? 'text-rose-900' : bal < 0 ? 'text-purple-900' : 'text-emerald-900'
                        }`}>
                          {bal < 0 ? `-₹${Math.abs(bal).toLocaleString('en-IN')}` : `₹${bal.toLocaleString('en-IN')}`}
                        </div>
                        <div className={`text-[10px] font-bold uppercase tracking-wider ${
                          isDue ? 'text-rose-700' : bal < 0 ? 'text-purple-700' : 'text-emerald-700'
                        }`}>
                          {isDue ? 'DUE' : bal < 0 ? 'ADVANCE' : 'NIL'}
                        </div>
                      </div>
                    </div>

                    {/* Detailed Fee Breakdown Line */}
                    {(() => {
                      const metrics = computeStudentFeeMetrics(selectedStudentDetail, feeRecords);
                      return (
                        <div className="p-2.5 rounded-lg bg-white/85 border border-slate-200 text-[11px] text-slate-700 space-y-1">
                          <div className="font-bold flex items-center justify-between text-slate-800">
                            <span>सत्र शुल्क गणना:</span>
                            <span className="text-blue-950 font-black">कुल सत्र शुल्क: ₹{metrics.totalSessionFee.toLocaleString('en-IN')}</span>
                          </div>
                          <div className="text-slate-600 leading-normal">
                            प्रवेश शुल्क: <strong>₹{(metrics.admissionFee ?? 0).toLocaleString('en-IN')}</strong> + {Math.max(0, metrics.totalSessionFee - (metrics.admissionFee ?? 0) - (metrics.otherBilledFees || 0))} ({selectedStudentDetail.Session_Start_Month || 'April'} से {new Date().toLocaleString('en-US', { month: 'long' })}) • दर: ₹{(metrics.monthlyTuition ?? 0).toLocaleString('en-IN')}/माह{isStudentFeeExempt(selectedStudentDetail) ? <span className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">ट्यूशन माफ (₹0 Auto)</span> : null}{Number(metrics.otherBilledFees || 0) > 0 ? <span> • जोड़ी गई मदें: <strong>+₹{Number(metrics.otherBilledFees).toLocaleString('en-IN')}</strong></span> : null} • कुल जमा: <strong>₹{metrics.totalPaid.toLocaleString('en-IN')}</strong>{Number(metrics.totalDiscount || 0) > 0 ? <span> • छूट/रियायत: <strong className="text-amber-700 font-bold">-₹{Number(metrics.totalDiscount).toLocaleString('en-IN')}</strong></span> : null} • {isDue ? `शुद्ध बकाया: ₹${bal}` : bal < 0 ? `अग्रिम: ₹${Math.abs(bal)}` : 'पूर्ण चुकता'}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Action buttons for Fee Due: Clear Due or Hide */}
                    <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        {isDue && (
                          <button
                            type="button"
                            onClick={() => {
                              const confirmClear = window.confirm(
                                `क्या आप ${selectedStudentDetail.Student_Name} का बकाया (₹${bal}) हटाकर शून्य (₹0) करना चाहते हैं?`
                              );
                              if (confirmClear) {
                                const sId = String(selectedStudentDetail.Student_ID || '').trim().toLowerCase();
                                if (sId) {
                                  setFeeBalances((prev) => ({
                                    ...prev,
                                    [sId]: 0,
                                  }));
                                }
                                selectedStudentDetail.Balance_Amount = 0;
                                setStudents((prev) =>
                                  prev.map((st) => {
                                    if (String(st.Student_ID || '').trim().toLowerCase() === sId) {
                                      return { ...st, Balance_Amount: 0 };
                                    }
                                    return st;
                                  })
                                );
                                try {
                                  const existing = localStorage.getItem('evs_custom_fee_records');
                                  const list: FeeCollectionRecord[] = existing ? JSON.parse(existing) : [];
                                  const clearRec: FeeCollectionRecord = {
                                    Receipt_Number: `CLR-${Date.now().toString().slice(-6)}`,
                                    Student_ID: selectedStudentDetail.Student_ID,
                                    Date: getLocalDateYMD(),
                                    Fee_Type: 'Due Cleared / Zeroed',
                                    Month: 'Current',
                                    Total_Amount: bal,
                                    Amount_Paid: bal,
                                    Balance_Amount: 0,
                                    Payment_Mode: 'Waived / Cleared',
                                    Received_By: managerUser?.Full_Name || 'Manager',
                                  };
                                  list.unshift(clearRec);
                                  localStorage.setItem('evs_custom_fee_records', JSON.stringify(list));
                                  setFeeRecords((prev) => [clearRec, ...prev]);
                                } catch (err) {
                                  console.warn('Could not save cleared fee:', err);
                                }
                              }
                            }}
                            className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg text-[11px] shadow-2xs cursor-pointer flex items-center gap-1 transition-colors"
                            title="बकाया हटाकर ₹0 करें"
                          >
                            <i className="fa-solid fa-eraser"></i>
                            <span>बकाया हटाएं / शून्य करें (Clear Due)</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setHideModalFeeStatus(true)}
                          className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-700 font-semibold rounded-lg text-[11px] border border-slate-300 shadow-2xs cursor-pointer flex items-center gap-1 transition-colors"
                          title="यह शुल्क स्थिति बॉक्स छिपाएं"
                        >
                          <i className="fa-solid fa-eye-slash text-slate-400"></i>
                          <span>स्थिति छिपाएं (Hide)</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedStudent(selectedStudentDetail);
                            setAttendanceCalendarMode('calendar');
                            setIsAttendanceCalendarOpen(true);
                          }}
                          className="px-2.5 py-1 bg-purple-50 hover:bg-[#0c2340] hover:text-amber-300 text-purple-900 border border-purple-200 font-bold rounded-lg text-[11px] shadow-2xs cursor-pointer flex items-center gap-1 transition-colors"
                          title="इस छात्र का मासिक हाजिरी कैलेंडर खोलें"
                        >
                          <i className="fa-solid fa-calendar-check text-purple-600"></i>
                          <span>हाजिरी कैलेंडर</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('manager');
                            setManagerTab('fees');
                            setAddFeeInitialStudentId(selectedStudentDetail.Student_ID);
                            setAddFeeModalOpen(true);
                            setSelectedStudentDetail(null);
                          }}
                          className="px-2.5 py-1 bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold rounded-lg text-[11px] shadow-2xs cursor-pointer flex items-center gap-1 transition-colors"
                        >
                          <i className="fa-solid fa-plus text-amber-400"></i>
                          <span>फ़ीस जमा करें</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Official Student QR Code Pass in Modal (With option to remove/hide) */}
            {!hideModalPass ? (
              <div className="mt-4 pt-3 border-t border-slate-100">
                <StudentQRCodeCard
                  student={selectedStudentDetail}
                  classNameTitle={getClassName(selectedStudentDetail.Class)}
                  variant="modal"
                  onEnlarge={() => setPreviewQRStudent(selectedStudentDetail)}
                  onRemove={() => setHideModalPass(true)}
                />
              </div>
            ) : (
              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-xs text-slate-600 animate-fadeIn">
                <div className="flex items-center gap-2">
                  <i className="fa-solid fa-id-card-clip text-slate-400"></i>
                  <span>डिजिटल क्यूआर पास हटा दिया गया है (Digital Pass is hidden/removed)</span>
                </div>
                <button
                  type="button"
                  onClick={() => setHideModalPass(false)}
                  className="px-3 py-1.5 bg-[#0c2340] text-amber-300 hover:text-amber-200 text-xs font-bold rounded-lg cursor-pointer flex items-center gap-1.5 transition-all shadow-2xs"
                >
                  <i className="fa-solid fa-qrcode text-amber-400"></i>
                  <span>पास वापस दिखाएं (Restore Pass)</span>
                </button>
              </div>
            )}

            <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {!hideModalPass && (
                  <button
                    type="button"
                    onClick={() => setHideModalPass(true)}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg border border-slate-200 cursor-pointer flex items-center gap-1.5 transition-colors"
                    title="यह पास हटाएं"
                  >
                    <i className="fa-solid fa-eye-slash text-[11px]"></i>
                    <span>पास छुपाएं (Hide Pass)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStudentToDelete(selectedStudentDetail)}
                  className="px-3 py-1.5 bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 text-xs font-bold rounded-lg border border-rose-200 cursor-pointer flex items-center gap-1.5 transition-colors shadow-2xs"
                  title="इस छात्र को स्कूल पोर्टल व डेटाबेस से हटाएं"
                >
                  <i className="fa-solid fa-trash-can text-[11px]"></i>
                  <span>छात्र हटाएं (Delete)</span>
                </button>
              </div>
              <button
                onClick={() => setSelectedStudentDetail(null)}
                className="px-4 py-2 bg-[#0c2340] text-amber-300 hover:text-amber-200 text-xs font-bold rounded-lg cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* ADD STUDENT MODAL (प्रबंधक: नया छात्र जोड़ें)                                */}
      {/* ========================================================================= */}
      <Suspense fallback={null}>
        <AddStudentModal
          isOpen={addStudentModalOpen}
          onClose={() => {
            setAddStudentModalOpen(false);
            setStudentToEdit(null);
          }}
          onStudentAdded={handleStudentAdded}
          existingStudents={students}
          studentToEdit={studentToEdit}
          classMap={classMap}
          getClassName={getClassName}
          onOpenSyncSettings={isOwnerToolsEnabled(schoolCfg) ? () => setSheetSyncModalOpen(true) : undefined}
        />

        {/* Google Sheets & Apps Script Sync Diagnostics Modal (Owner Mode only) */}
        {isOwnerToolsEnabled(schoolCfg) && (
          <GoogleSheetSyncModal
            isOpen={sheetSyncModalOpen}
            onClose={() => {
              setSheetSyncModalOpen(false);
              // Sync all data to pick up any new updates
              fetchStudents();
            }}
          />
        )}

        {/* Classroom Bulk Attendance Register Modal */}
        {bulkAttendanceModalOpen && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start justify-center p-2 sm:p-4 overflow-y-auto">
            <div className="bg-white rounded-3xl max-w-5xl w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200 p-4 sm:p-6 my-auto animate-scaleUp">
              <ClassroomBulkAttendanceRegister
                students={students}
                behaviorRecords={behaviorList}
                classOptions={classOptions}
                initialClass={bulkAttendanceInitialClass || classOptions[0] || '1'}
                initialRegisterMode={bulkAttendanceInitialMode}
                teacherName={managerUser?.Name || teacherUser?.Name || 'School Manager'}
                getClassName={getClassName}
                getStudentPhoto={getStudentPhoto}
                onSaveBatch={handleSaveBatchBehavior}
                onClose={() => setBulkAttendanceModalOpen(false)}
              />
            </div>
          </div>
        )}

        {/* Instant 1-Scan QR Attendance Modal (Manager Always + Teacher when Manager turns ON) */}
        {quickQrAttendanceOpen &&
          ((activeTab === 'manager' && managerUser) ||
            (activeTab === 'teacher' && teacherUser && teacherQrAttendanceAllowed)) && (
            <QuickQrAttendanceModal
              isOpen={quickQrAttendanceOpen}
              onClose={() => setQuickQrAttendanceOpen(false)}
              students={students}
              behaviorRecords={behaviorList}
              getClassName={getClassName}
              getStudentPhoto={getStudentPhoto}
              onMarkPresent={handleInstantQrAttendance}
            />
          )}

        {/* ========================================================================= */}
        {/* ADD FEE COLLECTION MODAL (फ़ीस रसीद काटें व जमा करें)                         */}
        {/* ========================================================================= */}
        <AddFeeModal
          isOpen={addFeeModalOpen}
          onClose={() => {
            setAddFeeModalOpen(false);
            setAddFeeInitialStudentId(undefined);
          }}
          onFeeAdded={handleFeeAdded}
          students={students}
          feeRecords={feeRecords}
          managerName={managerUser?.Name || teacherUser?.Name || 'Manager'}
          classMap={classMap}
          getClassName={getClassName}
          feeBalances={feeBalances}
          initialSelectedStudentId={addFeeInitialStudentId}
          onTriggerQRScan={() => {
            setQrScannerTarget('managerStudents');
            setQrScannerSubtitle('फ़ीस जमा करने हेतु छात्र का QR कोड स्कैन करें');
            setQrScannerOpen(true);
          }}
          onOpenFamilyFeeModal={
            managerUser
              ? (fam) => {
                  setAddFeeModalOpen(false);
                  setAddFeeInitialStudentId(undefined);
                  setManagerFamilyFeeTarget(fam);
                  setActiveTab('manager');
                  setManagerTab('fees');
                }
              : undefined
          }
        />

        {/* ========================================================================= */}
        {/* UNIVERSAL STUDENT FINDER & ACTION HUB (QR Code, Name, ID, Mobile Scanner) */}
        {/* ========================================================================= */}
        <StudentQRScannerModal
          isOpen={qrScannerOpen}
          onClose={() => setQrScannerOpen(false)}
          onScan={handleQRScanned}
          students={students}
          title="छात्र खोजें एवं त्वरित कार्य (Find Student & Actions)"
          subtitle={qrScannerSubtitle || 'QR स्कैन, नाम, स्टूडेंट ID, मोबाइल नंबर या रोल नंबर द्वारा खोजें'}
          classMap={classMap}
          getClassName={getClassName}
          getStudentPhoto={getStudentPhoto}
          onTrackHomework={(student) => {
            setSelectedHwTrackerStudent(student as Student);
            setHwTrackerModalOpen(true);
          }}
          onAssignHomework={(student) => {
            if (student.Class) setHwClass(student.Class);
            setActiveTab('teacher');
            setTeacherPortalTab('upload');
          }}
          onAddFee={(student) => {
            setAddFeeInitialStudentId(student.Student_ID);
            setAddFeeModalOpen(true);
          }}
          onRecordBehavior={(student) => {
            setSelectedBehaviorStudent(student as Student);
            setBehaviorModalOpen(true);
          }}
        />

        {/* ========================================================================= */}
        {/* STUDENT BEHAVIOR & CONDUCT MODAL (आचरण व अनुशासन दर्ज करें)              */}
        {/* ========================================================================= */}
        <StudentBehaviorModal
          isOpen={behaviorModalOpen}
          onClose={() => {
            setBehaviorModalOpen(false);
            setSelectedBehaviorStudent(null);
          }}
          student={selectedBehaviorStudent}
          behaviorRecords={behaviorList}
          onSaveBehavior={handleSaveStudentBehavior}
          teacherName={teacherUser?.Name || managerUser?.Name || 'School Teacher'}
          getClassName={getClassName}
          getStudentPhoto={getStudentPhoto}
        />

        {/* ========================================================================= */}
        {/* STUDENT HOMEWORK QR TRACKER MODAL (Complete / Incomplete Tracker)        */}
        {/* ========================================================================= */}
        <StudentHomeworkQRTrackerModal
          isOpen={hwTrackerModalOpen}
          onClose={() => setHwTrackerModalOpen(false)}
          student={selectedHwTrackerStudent}
          homeworkList={homeworkList}
          hwTrackerList={hwTrackerList}
          classMap={classMap}
          getClassName={getClassName}
          getStudentPhoto={getStudentPhoto}
          onUpdateStatus={handleUpdateHomeworkStatusModal}
          onScanNextStudent={() => {
            setQrScannerTarget('teacherTracker');
            setQrScannerSubtitle('कल का होमवर्क चेक करने हेतु छात्र का QR कोड स्कैन करें');
            setQrScannerOpen(true);
          }}
          teacherName={teacherUser?.Name || 'Teacher'}
          allStudents={students}
          onSelectStudent={(st) => setSelectedHwTrackerStudent(st)}
        />
      </Suspense>

      {/* ========================================================================= */}
      {/* STUDENT QR CODE PREVIEW MODAL                                             */}
      {/* ========================================================================= */}
      {previewQRStudent && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-start justify-center p-3 sm:p-4 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 relative my-auto max-h-[92vh] overflow-y-auto animate-fadeIn">
            <button
              onClick={() => setPreviewQRStudent(null)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 text-lg cursor-pointer"
              title="Close modal"
            >
              ✕
            </button>

            <div className="flex items-center gap-3 mb-4 pb-3 border-b border-slate-100">
              <div className="w-12 h-12 rounded-xl bg-[#0c2340] text-amber-400 flex items-center justify-center text-lg font-bold border-2 border-amber-300 shadow shrink-0">
                <i className="fa-solid fa-qrcode"></i>
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {previewQRStudent.Student_Name}
                </h3>
                <p className="text-xs text-slate-500">
                  {parentLoggedIn ? (
                    <>
                      रोल नंबर:{' '}
                      <span className="font-bold text-slate-800">
                        {previewQRStudent.Roll_Number || '1'}
                      </span>
                    </>
                  ) : (
                    <>
                      Class:{' '}
                      <span className="font-semibold text-blue-900">
                        {getClassName(previewQRStudent.Class)}
                      </span>{' '}
                      | ID:{' '}
                      <span className="font-mono font-bold text-slate-800">
                        {previewQRStudent.Student_ID}
                      </span>
                    </>
                  )}
                </p>
              </div>
            </div>

            <StudentQRCodeCard
              student={previewQRStudent}
              classNameTitle={parentLoggedIn ? undefined : getClassName(previewQRStudent.Class)}
              variant="modal"
              hideClassAndAdmission={parentLoggedIn}
            />

            <div className="mt-4 pt-3 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setPreviewQRStudent(null)}
                className="px-4 py-2 bg-[#0c2340] text-amber-300 hover:text-amber-200 text-xs font-bold rounded-lg cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* HOMEWORK DETAIL MODAL                                                     */}
      {/* ========================================================================= */}
      {selectedHomeworkDetail && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center p-3 sm:p-4 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 relative my-auto max-h-[92vh] overflow-y-auto animate-fadeIn">
            <button
              onClick={() => setSelectedHomeworkDetail(null)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 text-lg cursor-pointer"
            >
              ✕
            </button>

            <div className="flex items-center gap-2 mb-2">
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded border ${getSubjectColor(
                  selectedHomeworkDetail.Subject
                )}`}
              >
                {selectedHomeworkDetail.Subject}
              </span>
              <span className="text-xs text-slate-400">
                Class {getClassName(selectedHomeworkDetail.Class)} • {formatDate(selectedHomeworkDetail.Date)}
              </span>
            </div>

            <h3 className="text-lg font-bold text-slate-900 mb-3">
              Homework Assignment #{selectedHomeworkDetail.Homework_ID}
            </h3>

            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200/80 mb-4 text-xs text-slate-800 whitespace-pre-line leading-relaxed max-h-60 overflow-y-auto">
              {selectedHomeworkDetail.Homework_Detail}
            </div>

            {/* Attached Photos & PDF Documents from Google Sheets / AppSheet */}
            <div className="mb-4">
              <HomeworkMediaAttachmentList
                homework={selectedHomeworkDetail}
                onOpenMedia={(media) => {
                  setMediaZoom(1);
                  setMediaRotation(0);
                  setActiveMediaModal(media);
                }}
              />
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-500 pt-2 border-t border-slate-100 mb-4">
              <div>
                <span className="text-slate-400 block">Faculty / Teacher:</span>
                <span className="font-semibold text-slate-700">
                  {selectedHomeworkDetail.Teacher || 'School Faculty'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Target Group:</span>
                <span className="font-semibold text-slate-700">
                  {selectedHomeworkDetail.Target_Type || 'Poori Class'}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  const toDel = selectedHomeworkDetail;
                  setSelectedHomeworkDetail(null);
                  setHomeworkToDelete(toDel);
                }}
                className="px-3.5 py-2 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white text-xs font-bold rounded-xl cursor-pointer flex items-center gap-1.5 transition-colors border border-rose-200"
                title="इस होमवर्क को हटाएं"
              >
                <i className="fa-solid fa-trash-can"></i>
                <span>होमवर्क हटाएं (Delete)</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedHomeworkDetail(null)}
                className="px-4 py-2 bg-[#0c2340] text-amber-300 hover:text-amber-200 text-xs font-bold rounded-xl cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* DELETE HOMEWORK CONFIRMATION MODAL                                        */}
      {/* ========================================================================= */}
      {homeworkToDelete && (
        <div className="fixed inset-0 z-60 bg-black/60 flex items-start justify-center p-3 sm:p-4 backdrop-blur-xs overflow-y-auto animate-fadeIn">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 relative my-auto max-h-[92vh] overflow-y-auto">
            <button
              onClick={() => {
                if (!isDeletingHomework) setHomeworkToDelete(null);
              }}
              disabled={isDeletingHomework}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 text-lg cursor-pointer disabled:opacity-50"
            >
              ✕
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center text-xl shrink-0">
                <i className="fa-solid fa-trash-can"></i>
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  गृहकार्य हटाएं (Delete Homework)?
                </h3>
                <p className="text-xs text-slate-500">
                  क्या आप वाकई इस होमवर्क रिकॉर्ड को स्थायी रूप से हटाना चाहते हैं?
                </p>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2 mb-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">कक्षा (Class):</span>
                <span className="font-bold text-blue-950">
                  Class {getClassName(homeworkToDelete.Class)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">विषय (Subject):</span>
                <span className="font-semibold text-slate-800">
                  {homeworkToDelete.Subject || 'General'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">तारीख (Date):</span>
                <span className="font-semibold text-slate-800">
                  {formatDate(homeworkToDelete.Date)}
                </span>
              </div>
              {homeworkToDelete.Teacher && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">अध्यापक (Teacher):</span>
                  <span className="font-semibold text-slate-800">
                    {homeworkToDelete.Teacher}
                  </span>
                </div>
              )}
              <div className="pt-2 border-t border-slate-200/80">
                <span className="text-slate-500 block mb-1">विवरण (Homework Detail):</span>
                <p className="text-slate-700 font-medium line-clamp-3 bg-white p-2 rounded-lg border border-slate-200/60 whitespace-pre-wrap">
                  {homeworkToDelete.Homework_Detail}
                </p>
              </div>
            </div>

            <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5 mb-5 flex items-start gap-2">
              <i className="fa-solid fa-circle-exclamation mt-0.5 shrink-0 text-amber-600"></i>
              <span>
                <strong>नोट:</strong> यह होमवर्क अध्यापक पोर्टल, छात्र पोर्टल और प्रबंधक डैशबोर्ड से हमेशा के लिए हटा दिया जाएगा।
              </span>
            </p>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setHomeworkToDelete(null)}
                disabled={isDeletingHomework}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50 transition-colors"
              >
                रद्द करें (Cancel)
              </button>
              <button
                type="button"
                onClick={() => handleDeleteHomework(homeworkToDelete)}
                disabled={isDeletingHomework}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl cursor-pointer shadow-sm hover:shadow transition-all flex items-center gap-1.5 disabled:opacity-50 active:scale-95"
              >
                {isDeletingHomework ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin"></i>
                    <span>हटाया जा रहा है...</span>
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-trash-can"></i>
                    <span>हाँ, हटाएं (Yes, Delete)</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* DELETE STUDENT CONFIRMATION MODAL                                         */}
      {/* ========================================================================= */}
      {studentToDelete && (
        <div className="fixed inset-0 z-60 bg-black/60 flex items-start justify-center p-3 sm:p-4 backdrop-blur-xs overflow-y-auto animate-fadeIn">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 relative my-auto max-h-[92vh] overflow-y-auto">
            <button
              onClick={() => {
                if (!isDeletingStudent) setStudentToDelete(null);
              }}
              disabled={isDeletingStudent}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 text-lg cursor-pointer disabled:opacity-50"
            >
              ✕
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center text-xl shrink-0">
                <i className="fa-solid fa-user-xmark"></i>
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  छात्र हटाएं (Delete Student)?
                </h3>
                <p className="text-xs text-slate-500">
                  क्या आप वाकई इस छात्र को स्कूल पोर्टल व डेटाबेस से हटाना चाहते हैं?
                </p>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2 mb-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">छात्र का नाम (Name):</span>
                <span className="font-bold text-blue-950 text-sm">
                  {studentToDelete.Student_Name}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Student ID / Roll:</span>
                <span className="font-mono font-semibold text-slate-800">
                  {studentToDelete.Student_ID} {studentToDelete.Roll_Number ? `(Roll: ${studentToDelete.Roll_Number})` : ''}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">कक्षा (Class):</span>
                <span className="font-semibold text-slate-800">
                  Class {getClassName(studentToDelete.Class)}
                </span>
              </div>
              {studentToDelete.Father_Name && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">पिता का नाम (Father):</span>
                  <span className="font-semibold text-slate-800">
                    {studentToDelete.Father_Name}
                  </span>
                </div>
              )}
              {studentToDelete.Parent_Mobile && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">मोबाइल (Mobile):</span>
                  <span className="font-mono font-semibold text-slate-800">
                    {studentToDelete.Parent_Mobile}
                  </span>
                </div>
              )}
            </div>

            <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5 mb-5 flex items-start gap-2">
              <i className="fa-solid fa-triangle-exclamation mt-0.5 shrink-0 text-rose-600"></i>
              <span>
                <strong>चेतावनी:</strong> यह छात्र पोर्टल, हाजिरी, गृहकार्य एवं छात्र सूची से तुरंत हटा दिया जाएगा।
              </span>
            </p>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setStudentToDelete(null)}
                disabled={isDeletingStudent}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50 transition-colors"
              >
                रद्द करें (Cancel)
              </button>
              <button
                type="button"
                onClick={() => handleDeleteStudent(studentToDelete.Student_ID, studentToDelete.Student_Name)}
                disabled={isDeletingStudent}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl cursor-pointer shadow-sm hover:shadow transition-all flex items-center gap-1.5 disabled:opacity-50 active:scale-95"
              >
                {isDeletingStudent ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin"></i>
                    <span>हटाया जा रहा है...</span>
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-trash-can"></i>
                    <span>हाँ, छात्र हटाएं (Yes, Delete)</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* HOMEWORK MEDIA (IMAGE / PDF) LIGHTBOX MODAL                               */}
      {/* ========================================================================= */}
      {activeMediaModal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-start justify-center p-2 sm:p-4 backdrop-blur-sm overflow-y-auto animate-fadeIn">
          <div className="bg-slate-900 rounded-2xl max-w-4xl w-full flex flex-col my-auto max-h-[92vh] shadow-2xl border border-slate-700 overflow-hidden text-white">
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 bg-slate-950/80 border-b border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-amber-400 text-slate-950 flex items-center justify-center text-sm font-black shrink-0">
                  <i className={activeMediaModal.type === 'image' ? 'fa-solid fa-image' : 'fa-solid fa-file-pdf'}></i>
                </div>
                <div className="truncate">
                  <div className="text-xs sm:text-sm font-bold text-white truncate flex items-center gap-2">
                    <span>{activeMediaModal.labelHindi} ({activeMediaModal.title})</span>
                    {activeMediaModal.isDrive && (
                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-blue-500/30 text-blue-300 border border-blue-400/40">
                        Google Drive
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {activeMediaModal.fileName}
                  </div>
                </div>
              </div>

              {/* Controls */}
              <div className="flex items-center gap-1.5 shrink-0">
                {activeMediaModal.type === 'image' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setMediaZoom((z) => Math.max(0.5, z - 0.25))}
                      className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 flex items-center justify-center text-xs cursor-pointer"
                      title="Zoom Out"
                    >
                      <i className="fa-solid fa-minus"></i>
                    </button>
                    <span className="text-[10px] font-mono text-slate-400 w-9 text-center">
                      {Math.round(mediaZoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setMediaZoom((z) => Math.min(3, z + 0.25))}
                      className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 flex items-center justify-center text-xs cursor-pointer"
                      title="Zoom In"
                    >
                      <i className="fa-solid fa-plus"></i>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMediaRotation((r) => (r + 90) % 360)}
                      className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 flex items-center justify-center text-xs cursor-pointer"
                      title="Rotate 90 deg"
                    >
                      <i className="fa-solid fa-rotate-right"></i>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMediaZoom(1);
                        setMediaRotation(0);
                      }}
                      className="px-2 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-semibold text-slate-300 cursor-pointer"
                      title="Reset Zoom"
                    >
                      Reset
                    </button>
                  </>
                )}

                <a
                  href={activeMediaModal.openUrl || activeMediaModal.url}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 h-7 rounded-lg bg-amber-400 text-slate-950 hover:bg-amber-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  title="Open Original in New Tab"
                >
                  <i className="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                  <span className="text-[11px] sm:text-xs">नई विंडो में खोलें</span>
                </a>

                <button
                  type="button"
                  onClick={() => setActiveMediaModal(null)}
                  className="w-7 h-7 rounded-lg bg-rose-500/20 hover:bg-rose-500 text-rose-300 hover:text-white flex items-center justify-center text-xs font-bold cursor-pointer transition-colors ml-1"
                  title="Close"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Content Area */}
            <div className="flex-1 overflow-auto p-4 flex items-center justify-center bg-slate-950/90 min-h-[50vh] max-h-[75vh]">
              {activeMediaModal.type === 'image' ? (
                <div className="flex flex-col items-center justify-center w-full h-full">
                  <div className="overflow-auto max-w-full max-h-full flex items-center justify-center p-2">
                    {Boolean(activeMediaModal.url && activeMediaModal.url.trim()) ? (
                      <img
                        src={activeMediaModal.url || undefined}
                        alt={activeMediaModal.title}
                        style={{
                          transform: `scale(${mediaZoom}) rotate(${mediaRotation}deg)`,
                          transformOrigin: 'center center',
                          transition: 'transform 0.15s ease-out',
                        }}
                        className="max-h-[65vh] max-w-full object-contain rounded-lg shadow-xl"
                        onError={(e) => {
                          const target = e.currentTarget;
                          if (activeMediaModal.fallbackUrl && target.src !== activeMediaModal.fallbackUrl) {
                            target.src = activeMediaModal.fallbackUrl;
                          } else {
                            target.style.display = 'none';
                            const errBox = document.getElementById('media-err-box');
                            if (errBox) errBox.style.display = 'block';
                          }
                        }}
                      />
                    ) : null}
                  </div>
                  <div id="media-err-box" style={{ display: 'none' }} className="text-center p-6 bg-slate-900 rounded-xl border border-slate-700 max-w-md">
                    <i className="fa-solid fa-triangle-exclamation text-amber-400 text-3xl mb-2"></i>
                    <h5 className="font-bold text-sm text-white">Google Drive / AppSheet Access Required</h5>
                    <p className="text-xs text-slate-300 mt-1 mb-3">
                      इस फ़ोटो को देखने के लिए कृपया नीचे दिए गए बटन से सीधे Google Drive में खोलें:
                    </p>
                    <a
                      href={activeMediaModal.openUrl || activeMediaModal.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2 bg-amber-400 text-slate-950 font-bold rounded-lg text-xs"
                    >
                      <i className="fa-solid fa-arrow-up-right-from-square"></i>
                      Google Drive में फ़ोटो खोलें
                    </a>
                  </div>
                </div>
              ) : (
                <div className="w-full h-[68vh] flex flex-col gap-3">
                  <div className="p-3 bg-slate-900 border border-slate-700 rounded-xl flex flex-wrap items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center text-sm shrink-0">
                        <i className="fa-solid fa-file-pdf"></i>
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">{activeMediaModal.fileName}</p>
                        <p className="text-[11px] text-slate-300">यदि यहाँ PDF सीधे नहीं दिख रही है, तो नीचे दिए बटन से खोलें:</p>
                      </div>
                    </div>
                    <a
                      href={activeMediaModal.openUrl || activeMediaModal.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black rounded-lg text-xs flex items-center gap-1.5 shadow-sm shrink-0"
                    >
                      <i className="fa-solid fa-arrow-up-right-from-square"></i>
                      <span>Google Drive / नए टैब में खोलें</span>
                    </a>
                  </div>
                  {Boolean(activeMediaModal.url && activeMediaModal.url.trim()) ? (
                    <iframe
                      src={activeMediaModal.url || undefined}
                      className="w-full flex-1 rounded-xl bg-white border border-slate-700 min-h-[45vh]"
                      title={activeMediaModal.title}
                    ></iframe>
                  ) : null}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-4 py-2.5 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
              <span>ई.वी.एस. पब्लिक स्कूल • गृहकार्य संलग्नक दर्शक (Homework Attachment Viewer)</span>
              <button
                type="button"
                onClick={() => setActiveMediaModal(null)}
                className="px-3 py-1 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-lg text-xs cursor-pointer"
              >
                बंद करें (Close)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Official Printable Fee Receipt Modal */}
      <Suspense fallback={null}>
        <OfficialFeeReceiptModal
          isOpen={Boolean(activeReceiptModalData)}
          onClose={() => setActiveReceiptModalData(null)}
          student={activeReceiptModalData?.student}
          feeRecord={activeReceiptModalData?.fee}
          schoolName={schoolCfg.schoolName}
          managerName={managerUser?.Name || 'School Office'}
        />

        {/* Monthly Attendance Calendar & Absent Alert Modal */}
        <AttendanceCalendarModal
          isOpen={isAttendanceCalendarOpen}
          onClose={() => setIsAttendanceCalendarOpen(false)}
          selectedStudent={selectedStudent || previewQRStudent || students[0]}
          allStudents={activeTab === 'parent' || parentLoggedIn ? (parentChildren.length > 0 ? parentChildren : (selectedStudent ? [selectedStudent] : [])) : students}
          behaviorRecords={behaviorList}
          initialMode={activeTab === 'parent' || parentLoggedIn ? 'calendar' : attendanceCalendarMode}
          schoolName={schoolCfg.schoolName}
          onSelectStudent={(st) => setSelectedStudent(st)}
          isParentView={activeTab === 'parent' || parentLoggedIn}
        />

        {/* Install App Modal for iOS Safari & Android */}
        <InstallAppModal
          isOpen={showInstallModal}
          onClose={() => setShowInstallModal(false)}
          canPromptInstall={canPromptInstall}
          onTriggerNativeInstall={triggerInstall}
          isStandalone={isStandaloneApp}
          isIOS={isIOSDevice}
          isInAppBrowser={isInAppBrowser}
        />

        {/* Dedicated Printable Parent App QR Code Card & Notice Poster Modal */}
        <ParentAppQRModal
          isOpen={parentAppQrModalOpen}
          onClose={() => setParentAppQrModalOpen(false)}
          schoolName={schoolCfg.schoolName}
          schoolAddress={schoolCfg.schoolAddress}
        />

        {/* School Official Staff Attendance QR Code Poster Modal */}
        <SchoolQRCodeModal
          isOpen={isSchoolQrModalOpen}
          onClose={() => setIsSchoolQrModalOpen(false)}
          schoolName={schoolCfg.schoolName}
        />

        {/* School Profile & White-Label Clone Settings Modal (Manager Only) */}
        {managerUser && (
          <SchoolProfileSettingsModal
            isOpen={schoolProfileModalOpen}
            onClose={() => setSchoolProfileModalOpen(false)}
            managerName={managerUser.Name}
          />
        )}

        {/* Staff QR Attendance Scanner Modal */}
        {(teacherUser || managerUser) && (
          <StaffAttendanceScannerModal
            isOpen={isStaffAttendanceScannerOpen}
            onClose={() => setIsStaffAttendanceScannerOpen(false)}
            currentUser={teacherUser || managerUser || { Name: 'Staff Member', Designation: 'Staff', User_ID: 'STAFF1', Username: 'staff', Mobile_number: '' }}
            todayRecord={myTodayAttendanceRecord}
            allRecords={staffAttendanceList}
            onCheckInSuccess={handleStaffCheckInSuccess}
            isManager={Boolean(managerUser || activeTab === 'manager')}
          />
        )}
      </Suspense>

      {/* Pro Module Upgrade Modal */}
      <ModuleUpgradeModal
        moduleKey={upgradeModalModule}
        license={license}
        schoolDisplayName={schoolCfg.schoolDisplayName}
        onClose={() => setUpgradeModalModule(null)}
        onRefresh={refreshLicense}
      />

      {/* Continuous Floating Social Media Bar - Only on Home screen to avoid blocking work screens */}
      {activeTab === 'home' && (
        <FloatingSocialBar
          isManager={false}
          spreadsheetId={isCleanTemplateMode(schoolCfg) ? undefined : SPREADSHEET_ID}
        />
      )}

      {/* FOOTER */}
      <footer className="bg-[#0c2340] text-slate-300 border-t-2 border-amber-400 mt-auto">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 text-xs flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-center sm:text-left">
            <div className="w-8 h-8 rounded-lg bg-amber-400 text-[#0c2340] flex items-center justify-center font-bold text-sm shrink-0">
              <i className="fa-solid fa-school"></i>
            </div>
            <div>
              <div className="font-bold text-white">
                {schoolCfg.schoolDisplayName} {currentLang === 'en' ? 'Web Portal' : 'वेब पोर्टल'}
              </div>
              <div className="text-slate-400 text-[11px]">
                {currentLang === 'en'
                  ? 'Dedicated to academic discipline and moral development'
                  : 'शैक्षणिक अनुशासन एवं नैतिक विकास के प्रति समर्पित'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4 text-slate-400 text-[11px] flex-wrap justify-center sm:justify-end">
            {!isStandaloneApp && !isAppInstalled && (
              <button
                type="button"
                onClick={handleInstallAppClick}
                className="text-amber-300 hover:text-amber-200 font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                title={
                  currentLang === 'en'
                    ? `Install ${schoolCfg.schoolShortName} School App on Android or iPhone`
                    : `${schoolCfg.schoolShortName} स्कूल ऐप Android या iPhone पर इंस्टॉल करें`
                }
              >
                <i className="fa-solid fa-download text-xs"></i>
                <span>{currentLang === 'en' ? 'Install School App' : 'स्कूल ऐप इंस्टॉल'}</span>
              </button>
            )}

            <button
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className="text-amber-300 hover:text-amber-200 font-semibold flex items-center gap-1 cursor-pointer transition-colors"
            >
              <span>{currentLang === 'en' ? 'Back to Top' : 'ऊपर जाएं'}</span>
              <span className="text-sm">↑</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
