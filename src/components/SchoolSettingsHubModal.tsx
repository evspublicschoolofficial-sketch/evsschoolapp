import React, { useEffect, useState } from 'react';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { isOwnerToolsEnabled } from '../config/schoolConfig';
import { getSchoolShiftSettings } from '../utils/staffAttendanceMetrics';
import { getActiveSchoolLocation } from '../utils/schoolLocationService';
import { getAppsScriptUrl } from '../utils/busTrackingService';
import { loadLocalUpiSettings } from '../utils/upiFeeHelper';
import { useLanguage } from '../contexts/LanguageContext';

export type SettingsHubSection =
  | 'profile'
  | 'timing_gps'
  | 'fees_setup'
  | 'academics_exams'
  | 'permissions'
  | 'transport_comms'
  | 'sheet_sync';

interface SchoolSettingsHubModalProps {
  isOpen: boolean;
  initialSection?: SettingsHubSection;
  onClose: () => void;
  managerName?: string;
  onOpenSchoolProfile: () => void;
  onOpenShiftSettings: () => void;
  onOpenLocationSettings: () => void;
  onOpenSheetSync: () => void;
  onOpenParentAppQr: () => void;
  onOpenSchoolQr: () => void;
  onJumpToFeeMaster: () => void;
  onJumpToUpiSettings: () => void;
  onJumpToVillageRoutes: () => void;
  onJumpToAcademicsSetup: () => void;
  onJumpToReportCardRules: () => void;
  onJumpToHallPass: () => void;
  onJumpToUsersDirectory: () => void;
  onJumpToRecoveryControls: () => void;
  onJumpToGatePassOtp: () => void;
  onJumpToVanTracker?: () => void;
  onJumpToNotices?: () => void;
  onJumpToParentReviews?: () => void;
}

const getHubTabs = (isEn: boolean): Array<{ id: SettingsHubSection; label: string; icon: string; desc: string }> => [
  {
    id: 'profile',
    label: isEn ? 'School Profile' : 'स्कूल प्रोफ़ाइल',
    icon: 'fa-solid fa-school-flag',
    desc: isEn ? 'Name, address, phone, QR posters' : 'नाम, पता, फ़ोन, QR पोस्टर',
  },
  {
    id: 'timing_gps',
    label: isEn ? 'Timing & GPS' : 'समय व GPS',
    icon: 'fa-solid fa-clock',
    desc: isEn ? 'Summer/Winter timings & campus location' : 'गर्मी/सर्दी टाइमिंग व कैंपस लोकेशन',
  },
  {
    id: 'fees_setup',
    label: isEn ? 'Fees & Routes' : 'फ़ीस व रूट',
    icon: 'fa-solid fa-indian-rupee-sign',
    desc: isEn ? 'Fee rates, UPI QR, village fare' : 'फ़ीस रेट, UPI QR, गाँव किराया',
  },
  {
    id: 'academics_exams',
    label: isEn ? 'Subjects & Exams' : 'विषय व परीक्षा',
    icon: 'fa-solid fa-graduation-cap',
    desc: isEn ? 'Session, subjects, promotion, exam rules' : 'सत्र, विषय, प्रमोशन, परीक्षा नियम',
  },
  {
    id: 'permissions',
    label: isEn ? 'Staff Permissions' : 'स्टाफ़ अधिकार',
    icon: 'fa-solid fa-user-shield',
    desc: isEn ? 'Login, fee roles, gate pass OTP' : 'लॉगिन, फ़ीस रोल, गेट पास OTP',
  },
  {
    id: 'transport_comms',
    label: isEn ? 'Van & Notices' : 'वैन व सूचना पट्ट',
    icon: 'fa-solid fa-van-shuttle',
    desc: isEn ? 'GPS vans, notices, alarm & reviews' : 'GPS वैन, नोटिस, अलार्म व रिव्यू',
  },
  {
    id: 'sheet_sync',
    label: isEn ? 'Backup & Sync' : 'बैकअप व सिंक',
    icon: 'fa-solid fa-cloud-arrow-up',
    desc: isEn ? 'Google Sheet & Apps Script' : 'Google Sheet व Apps Script',
  },
];

export const SchoolSettingsHubModal: React.FC<SchoolSettingsHubModalProps> = ({
  isOpen,
  initialSection = 'profile',
  onClose,
  managerName = 'Manager',
  onOpenSchoolProfile,
  onOpenShiftSettings,
  onOpenLocationSettings,
  onOpenSheetSync,
  onOpenParentAppQr,
  onOpenSchoolQr,
  onJumpToFeeMaster,
  onJumpToUpiSettings,
  onJumpToVillageRoutes,
  onJumpToAcademicsSetup,
  onJumpToReportCardRules,
  onJumpToHallPass,
  onJumpToUsersDirectory,
  onJumpToRecoveryControls,
  onJumpToGatePassOtp,
  onJumpToVanTracker,
  onJumpToNotices,
  onJumpToParentReviews,
}) => {
  const { isEn } = useLanguage();
  const schoolCfg = useSchoolConfig();
  const ownerTools = isOwnerToolsEnabled(schoolCfg);
  const [activeSection, setActiveSection] = useState<SettingsHubSection>(initialSection);

  useEffect(() => {
    if (isOpen) {
      setActiveSection(initialSection);
    }
  }, [isOpen, initialSection]);

  if (!isOpen) return null;

  const shiftInfo = getSchoolShiftSettings();
  const campusInfo = getActiveSchoolLocation();
  const upiInfo = loadLocalUpiSettings();
  const scriptUrl = getAppsScriptUrl();

  const hubTabs = getHubTabs(isEn);
  const visibleTabs = ownerTools
    ? hubTabs
    : hubTabs.filter((t) => t.id !== 'sheet_sync');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'School Settings Hub' : 'मुख्य स्कूल सेटिंग्स'}
      onClick={onClose}
      className="no-print fixed inset-0 z-[105] bg-slate-950/75 backdrop-blur-xs flex items-start justify-center p-3 sm:p-5 overflow-y-auto animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl max-w-4xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0c2340] via-[#13315c] to-[#1e3a8a] px-5 py-4 text-white flex items-center justify-between gap-3 shrink-0 border-b-4 border-amber-400">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-amber-400 text-[#0c2340] flex items-center justify-center font-black text-lg shrink-0 shadow-sm">
              <i className="fa-solid fa-sliders" aria-hidden="true"></i>
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-black text-white truncate">
                {isEn ? 'School Settings Hub' : 'मुख्य स्कूल सेटिंग्स'}
              </h2>
              <p className="text-xs text-amber-200 truncate">
                {isEn
                  ? `${schoolCfg.schoolDisplayName} · ${managerName} — All setup & rules in one place`
                  : `${schoolCfg.schoolDisplayName} · ${managerName} — सभी सेटअप व नियम एक ही जगह`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={isEn ? 'Close settings' : 'सेटिंग्स बंद करें'}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-rose-600 text-white flex items-center justify-center font-bold cursor-pointer transition-colors shrink-0"
          >
            <i className="fa-solid fa-xmark text-base" aria-hidden="true"></i>
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 overflow-x-auto shrink-0">
          <div className="flex items-center gap-1.5 min-w-max">
            {visibleTabs.map((tab) => {
              const active = activeSection === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveSection(tab.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#0c2340] text-amber-300 shadow-xs'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <i className={`${tab.icon} text-xs`} aria-hidden="true"></i>
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1 bg-white">
          {/* 1. PROFILE */}
          {activeSection === 'profile' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-500 block">{isEn ? 'School Name' : 'स्कूल का नाम'}</span>
                  <strong className="text-sm text-slate-900">{schoolCfg.schoolName}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">{isEn ? 'Phone Number' : 'फ़ोन नंबर'}</span>
                  <strong className="text-sm text-slate-900 tabular-nums">
                    {schoolCfg.schoolPhone || (isEn ? 'Not set' : 'सेट नहीं है')}
                  </strong>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-slate-500 block">{isEn ? 'Address' : 'पता'}</span>
                  <strong className="text-slate-900">
                    {schoolCfg.schoolAddress || (isEn ? 'Not set' : 'सेट नहीं है')}
                  </strong>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={onOpenSchoolProfile}
                  className="p-4 rounded-2xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-left transition-colors cursor-pointer flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="font-black text-sm text-[#0c2340]">
                      {isEn ? 'Edit School Name, Address & Branding' : 'स्कूल नाम, पता व ब्रांडिंग बदलें'}
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {ownerTools
                        ? (isEn
                            ? 'Name, logo, address, UPI Payee & Clone Setup for new schools'
                            : 'नाम, लोगो, पता, UPI प्राप्तकर्ता व नए स्कूल के लिए क्लोन सेटअप')
                        : (isEn
                            ? 'Update school name and address shown on receipts, marksheets & app'
                            : 'रसीद, मार्कशीट और ऐप पर दिखने वाला स्कूल नाम व पता अपडेट करें')}
                    </p>
                  </div>
                  <i className="fa-solid fa-chevron-right text-[#0c2340]" aria-hidden="true"></i>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenParentAppQr();
                  }}
                  className="p-4 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 text-left transition-colors cursor-pointer flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="font-black text-sm text-slate-900">
                      {isEn ? 'Parent App QR & Notice Poster' : 'पेरेंट ऐप QR व नोटिस पोस्टर'}
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {isEn
                        ? 'Printable QR poster for parents to download and log in to the app'
                        : 'अभिभावकों को ऐप डाउनलोड व लॉगिन कराने का प्रिंटेबल QR पोस्टर'}
                    </p>
                  </div>
                  <i className="fa-solid fa-qrcode text-indigo-700 text-lg" aria-hidden="true"></i>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSchoolQr();
                  }}
                  className="p-4 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 text-left transition-colors cursor-pointer flex items-center justify-between gap-3 sm:col-span-2"
                >
                  <div>
                    <div className="font-black text-sm text-slate-900">
                      {isEn ? 'Print Office / Staff Attendance QR Poster' : 'ऑफिस / स्टाफ़ हाजिरी QR पोस्टर प्रिंट करें'}
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {isEn
                        ? 'Official QR poster for the school office wall that staff scan to check in'
                        : 'स्कूल ऑफिस की दीवार पर चिपकाने वाला आधिकारिक QR कोड जिसे स्कैन करके स्टाफ़ चेक-इन करता है'}
                    </p>
                  </div>
                  <i className="fa-solid fa-print text-emerald-700 text-lg" aria-hidden="true"></i>
                </button>
              </div>
            </div>
          )}

          {/* 2. TIMING & GPS */}
          {activeSection === 'timing_gps' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-black text-sm text-slate-900">
                      {isEn ? 'School Opening & Closing Time' : 'स्कूल खुलने-बंद होने का समय'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-700 space-y-1 tabular-nums">
                    <div>
                      {isEn ? 'Opening Time:' : 'खुलने का समय:'} <strong>{shiftInfo.schoolOpeningTime}</strong>
                    </div>
                    <div>
                      {isEn ? 'Closing Time:' : 'छुट्टी का समय:'} <strong>{shiftInfo.schoolClosingTime}</strong>
                    </div>
                    <div>
                      {isEn ? 'Late Grace:' : 'लेट ग्रेस:'}{' '}
                      <strong>
                        {shiftInfo.graceMinutes} {isEn ? 'min' : 'मिनट'}
                      </strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenShiftSettings}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#0c2340] hover:bg-[#13315c] text-amber-300 text-xs font-extrabold cursor-pointer transition-colors"
                  >
                    {isEn ? 'Open Summer / Winter Timing Setup' : 'गर्मी / सर्दी टाइमिंग सेटअप खोलें'}
                  </button>
                </div>

                <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-black text-sm text-slate-900">
                      {isEn ? 'Campus GPS & Geofence' : 'कैंपस GPS व दायरा'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-700 space-y-1 tabular-nums">
                    <div>
                      {isEn ? 'Location:' : 'लोकेशन:'}{' '}
                      <strong className="font-mono">{campusInfo.lat.toFixed(4)}, {campusInfo.lng.toFixed(4)}</strong>
                    </div>
                    <div>
                      {isEn ? 'Attendance Radius:' : 'हाजिरी दायरा:'}{' '}
                      <strong>
                        {campusInfo.radiusMeters} {isEn ? 'meters' : 'मीटर'}
                      </strong>
                    </div>
                    <div>
                      {isEn ? 'GPS Lock:' : 'GPS लॉक:'}{' '}
                      <strong>
                        {campusInfo.geofenceEnabled !== false
                          ? (isEn ? 'Active' : 'चालू')
                          : (isEn ? 'Off' : 'बंद')}
                      </strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenLocationSettings}
                    className="w-full py-2.5 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold cursor-pointer transition-colors"
                  >
                    {isEn ? 'Configure Campus GPS & Radius' : 'कैंपस GPS व दायरा सेट करें'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 3. FEES SETUP */}
          {activeSection === 'fees_setup' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToFeeMaster();
                }}
                className="p-4 rounded-2xl border border-slate-200 hover:border-emerald-400 bg-white hover:bg-emerald-50/40 text-left transition-all cursor-pointer space-y-1"
              >
                <div className="font-black text-sm text-slate-900 flex items-center justify-between">
                  <span>{isEn ? 'Class-wise Fee Rates (Fee Master)' : 'कक्षा-वार फ़ीस रेट'}</span>
                  <i className="fa-solid fa-arrow-right text-emerald-700 text-xs" aria-hidden="true"></i>
                </div>
                <p className="text-xs text-slate-600">
                  {isEn
                    ? 'Set monthly tuition, admission, exam, and book fee rates from Play to 12th.'
                    : 'Play से 12वीं तक मासिक ट्यूशन, एडमिशन, परीक्षा व किताब फ़ीस दरें तय करें।'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToUpiSettings();
                }}
                className="p-4 rounded-2xl border border-slate-200 hover:border-indigo-400 bg-white hover:bg-indigo-50/40 text-left transition-all cursor-pointer space-y-1"
              >
                <div className="font-black text-sm text-slate-900 flex items-center justify-between">
                  <span>{isEn ? 'School UPI QR & Payment ID' : 'स्कूल UPI QR व पेमेंट ID'}</span>
                  <i className="fa-solid fa-arrow-right text-indigo-700 text-xs" aria-hidden="true"></i>
                </div>
                <p className="text-xs text-slate-600">
                  {isEn ? 'Current UPI ID:' : 'वर्तमान UPI ID:'}{' '}
                  <strong className="font-mono">{upiInfo.upiId || (isEn ? 'Not set' : 'सेट नहीं है')}</strong>{' '}
                  {isEn
                    ? '— Set up QR for online parent payments.'
                    : '— अभिभावकों के ऑनलाइन भुगतान हेतु QR सेट करें।'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToVillageRoutes();
                }}
                className="p-4 rounded-2xl border border-slate-200 hover:border-amber-400 bg-white hover:bg-amber-50/40 text-left transition-all cursor-pointer space-y-1 sm:col-span-2"
              >
                <div className="font-black text-sm text-slate-900 flex items-center justify-between">
                  <span>{isEn ? 'Village / Route & Auto-Transport Fare Rules' : 'गाँव / रूट व ऑटो-ट्रांसपोर्ट किराया नियम'}</span>
                  <i className="fa-solid fa-arrow-right text-amber-700 text-xs" aria-hidden="true"></i>
                </div>
                <p className="text-xs text-slate-600">
                  {isEn
                    ? 'Set monthly van/auto fares and route stops by village.'
                    : 'गाँव के हिसाब से वैन/ऑटो का मासिक किराया व रूट स्टॉप सेट करें।'}
                </p>
              </button>
            </div>
          )}

          {/* 4. ACADEMICS & EXAMS */}
          {activeSection === 'academics_exams' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToAcademicsSetup();
                }}
                className="p-4 rounded-2xl border border-slate-200 hover:border-indigo-400 bg-white hover:bg-indigo-50/40 text-left transition-all cursor-pointer space-y-1"
              >
                <div className="font-black text-sm text-slate-900 flex items-center justify-between">
                  <span>{isEn ? 'Session, Classes, Subjects & Promotion' : 'सत्र, कक्षाएँ, विषय व प्रमोशन'}</span>
                  <i className="fa-solid fa-arrow-right text-indigo-700 text-xs" aria-hidden="true"></i>
                </div>
                <p className="text-xs text-slate-600">
                  {isEn
                    ? 'Manage academic sessions, active classes, subject list, timetable, and student promotion.'
                    : 'नया सत्र, बंद कक्षाएँ, विषय सूची, टाइमटेबल और छात्रों को अगली कक्षा में प्रमोट करें।'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToReportCardRules();
                }}
                className="p-4 rounded-2xl border border-slate-200 hover:border-blue-400 bg-white hover:bg-blue-50/40 text-left transition-all cursor-pointer space-y-1"
              >
                <div className="font-black text-sm text-slate-900 flex items-center justify-between">
                  <span>{isEn ? 'Marksheet & Teacher Marks Permissions' : 'मार्कशीट व टीचर अंक अनुमति'}</span>
                  <i className="fa-solid fa-arrow-right text-blue-700 text-xs" aria-hidden="true"></i>
                </div>
                <p className="text-xs text-slate-600">
                  {isEn
                    ? 'Configure teacher mark entry rules, PTM view, and publishing report cards to parents.'
                    : 'टीचर अंक प्रविष्टि नियम, PTM व्यू व पेरेंट पोर्टल पर रिपोर्ट कार्ड लाइव करने का कंट्रोल खोलें।'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToHallPass();
                }}
                className="p-4 rounded-2xl border border-slate-200 hover:border-slate-400 bg-white hover:bg-slate-50 text-left transition-all cursor-pointer space-y-1 sm:col-span-2"
              >
                <div className="font-black text-sm text-slate-900 flex items-center justify-between">
                  <span>{isEn ? 'Exam Hall Pass, Datesheet & Seating Plan' : 'परीक्षा हॉल पास, डेटशीट व सीटिंग प्लान'}</span>
                  <i className="fa-solid fa-arrow-right text-slate-700 text-xs" aria-hidden="true"></i>
                </div>
                <p className="text-xs text-slate-600">
                  {isEn
                    ? 'Configure admit card datesheet, dues hold rules, and 6-room seating plan.'
                    : 'प्रवेश पत्र की तारीख़ें, बकाया रोक नियम और 6-कमरा सीटिंग प्लान सेट करें।'}
                </p>
              </button>
            </div>
          )}

          {/* 5. PERMISSIONS & SECURITY */}
          {activeSection === 'permissions' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToUsersDirectory();
                }}
                className="p-4 rounded-2xl border border-slate-200 hover:border-amber-400 bg-white hover:bg-amber-50/40 text-left transition-all cursor-pointer space-y-1"
              >
                <div className="font-black text-sm text-slate-900 flex items-center justify-between">
                  <span>{isEn ? 'Staff Login IDs, Roles & Passwords' : 'स्टाफ़ लॉगिन आईडी, रोल व पासवर्ड'}</span>
                  <i className="fa-solid fa-arrow-right text-amber-700 text-xs" aria-hidden="true"></i>
                </div>
                <p className="text-xs text-slate-600">
                  {isEn
                    ? 'Add teachers, drivers, guards, or accountants and assign classes and passwords.'
                    : 'नए शिक्षक, ड्राइवर, गार्ड या एकाउंटेंट जोड़ें और उनकी क्लास/पासवर्ड तय करें।'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToRecoveryControls();
                }}
                className="p-4 rounded-2xl border border-slate-200 hover:border-emerald-400 bg-white hover:bg-emerald-50/40 text-left transition-all cursor-pointer space-y-1"
              >
                <div className="font-black text-sm text-slate-900 flex items-center justify-between">
                  <span>{isEn ? 'Fee Recovery Staff Permissions' : 'फ़ीस वसूली स्टाफ़ अधिकार'}</span>
                  <i className="fa-solid fa-arrow-right text-emerald-700 text-xs" aria-hidden="true"></i>
                </div>
                <p className="text-xs text-slate-600">
                  {isEn
                    ? 'Control which staff members can collect fees, view dues, or grant waivers.'
                    : 'किस स्टाफ़ को फ़ीस लेने, वसूली देखने या छूट देने की अनुमति हो — यह नियंत्रित करें।'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToGatePassOtp();
                }}
                className="p-4 rounded-2xl border border-slate-200 hover:border-rose-400 bg-white hover:bg-rose-50/40 text-left transition-all cursor-pointer space-y-1 sm:col-span-2"
              >
                <div className="font-black text-sm text-slate-900 flex items-center justify-between">
                  <span>{isEn ? 'Gate Pass Security & Hybrid OTP Setup' : 'गेट पास सुरक्षा व हाइब्रिड OTP सेटअप'}</span>
                  <i className="fa-solid fa-arrow-right text-rose-700 text-xs" aria-hidden="true"></i>
                </div>
                <p className="text-xs text-slate-600">
                  {isEn
                    ? 'Configure WhatsApp/SMS OTP rules for early leave and guard verification settings.'
                    : 'जल्दी छुट्टी के लिए WhatsApp/SMS OTP नियम और गार्ड वेरिफ़िकेशन सेटिंग्स खोलें।'}
                </p>
              </button>
            </div>
          )}

          {/* 6. TRANSPORT, NOTICES & REVIEWS */}
          {activeSection === 'transport_comms' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {onJumpToVanTracker && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onJumpToVanTracker();
                  }}
                  className="p-4 rounded-2xl border border-slate-200 hover:border-blue-400 bg-white hover:bg-blue-50/40 text-left transition-all cursor-pointer space-y-1"
                >
                  <div className="font-black text-sm text-slate-900 flex items-center justify-between">
                    <span>{isEn ? 'Live Van GPS Tracking Setup' : 'लाइव वैन GPS ट्रैकिंग सेटअप'}</span>
                    <i className="fa-solid fa-arrow-right text-blue-700 text-xs" aria-hidden="true"></i>
                  </div>
                  <p className="text-xs text-slate-600">
                    {isEn
                      ? 'Configure live bus/van location, driver duty, speed alerts, and parent map rules.'
                      : 'स्कूल बस/वैन की लाइव लोकेशन, ड्राइवर ड्यूटी, स्पीड अलर्ट व अभिभावक मैप नियम खोलें।'}
                  </p>
                </button>
              )}

              {onJumpToNotices && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onJumpToNotices();
                  }}
                  className="p-4 rounded-2xl border border-slate-200 hover:border-orange-400 bg-white hover:bg-orange-50/40 text-left transition-all cursor-pointer space-y-1"
                >
                  <div className="font-black text-sm text-slate-900 flex items-center justify-between">
                    <span>{isEn ? 'Notice Board & Emergency Alarm' : 'सूचना पट्ट व इमरजेंसी अलार्म'}</span>
                    <i className="fa-solid fa-arrow-right text-orange-700 text-xs" aria-hidden="true"></i>
                  </div>
                  <p className="text-xs text-slate-600">
                    {isEn
                      ? 'Open school announcements, holiday notices, and voice/siren broadcast settings.'
                      : 'नई स्कूल घोषणा, छुट्टी नोटिस तथा वॉइस/सायरन प्रसारण सेटिंग्स खोलें।'}
                  </p>
                </button>
              )}

              {onJumpToParentReviews && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onJumpToParentReviews();
                  }}
                  className="p-4 rounded-2xl border border-slate-200 hover:border-emerald-400 bg-white hover:bg-emerald-50/40 text-left transition-all cursor-pointer space-y-1 sm:col-span-2"
                >
                  <div className="font-black text-sm text-slate-900 flex items-center justify-between">
                    <span>{isEn ? 'Parent Reviews & Google Link' : 'अभिभावक समीक्षा व Google लिंक'}</span>
                    <i className="fa-solid fa-arrow-right text-emerald-700 text-xs" aria-hidden="true"></i>
                  </div>
                  <p className="text-xs text-slate-600">
                    {isEn
                      ? 'Manage parent feedback, star ratings, and your Google Review link.'
                      : 'माता-पिता से प्राप्त फीडबैक, स्टार रेटिंग, और Google Review लिंक नियंत्रण खोलें।'}
                  </p>
                </button>
              )}
            </div>
          )}

          {/* 7. SHEET SYNC (OWNER) */}
          {activeSection === 'sheet_sync' && ownerTools && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-2 text-xs">
                <div className="font-bold text-slate-800">
                  {isEn ? 'Active Google Apps Script Web App URL:' : 'सक्रिय Google Apps Script Web App URL:'}
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-slate-200 font-mono text-[11px] text-slate-700 break-all">
                  {scriptUrl || (isEn ? 'Not set' : 'सेट नहीं है')}
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenSheetSync}
                className="w-full py-3 px-4 rounded-2xl bg-[#0c2340] hover:bg-[#13315c] text-amber-300 text-xs sm:text-sm font-black cursor-pointer flex items-center justify-center gap-2 shadow-sm"
              >
                <i className="fa-solid fa-cloud-arrow-up" aria-hidden="true"></i>
                <span>
                  {isEn
                    ? 'Open Google Sheet Sync, Test & Apps Script Setup'
                    : 'Google Sheet सिंक, टेस्ट व Apps Script कोड सेटअप खोलें'}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0 text-xs">
          <span className="text-slate-500">
            {isEn
              ? 'All settings are synced with the cloud and your school profile'
              : 'सभी सेटिंग्स सुरक्षित क्लाउड व स्कूल प्रोफ़ाइल से जुड़ी हैं'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold cursor-pointer"
          >
            {isEn ? 'Close' : 'बंद करें'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default SchoolSettingsHubModal;
