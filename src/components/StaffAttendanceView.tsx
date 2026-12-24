import React, { useState, useMemo, useEffect } from 'react';
import { getLocalDateYMD } from '../utils/localTime';
import { SchoolUser, StaffAttendanceRecord, SchoolHolidayRecord } from '../types';
import { StaffMonthlyReportView } from './StaffMonthlyReportView';
import { SchoolLocationModal } from './SchoolLocationModal';
import { SchoolShiftSettingsModal } from './SchoolShiftSettingsModal';
import {
  getSchoolShiftSettings,
  saveSchoolShiftSettings,
  syncShiftSettingsFromServer,
  evaluateStaffTimeStatus,
  SchoolShiftSettings,
  formatMinutesToHuman,
  normalizeAttendanceDateYmd,
  doesAttendanceRecordMatchUser,
} from '../utils/staffAttendanceMetrics';
import {
  loadLocalSchoolHolidays,
  fetchSchoolHolidaysFromApiOrSheet,
  findHolidayForDate,
  subscribeSchoolHolidaysUpdates,
} from '../utils/schoolHolidaysHelper';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { useLanguage } from '../contexts/LanguageContext';

interface StaffAttendanceViewProps {
  currentUser: SchoolUser;
  allStaffUsers: SchoolUser[];
  attendanceRecords: StaffAttendanceRecord[];
  onOpenScanner: () => void;
  onOpenSchoolQr: () => void;
  onManualCheckIn?: (record: Partial<StaffAttendanceRecord>) => void;
  onRefresh?: () => Promise<void> | void;
  isLoading?: boolean;
  isManager?: boolean;
}

export const StaffAttendanceView: React.FC<StaffAttendanceViewProps> = ({
  currentUser,
  allStaffUsers = [],
  attendanceRecords = [],
  onOpenScanner,
  onOpenSchoolQr,
  onManualCheckIn,
  onRefresh,
  isLoading = false,
  isManager = false,
}) => {
  const schoolCfg = useSchoolConfig();
  const { isEn, bi } = useLanguage();
  const [activeSubTab, setActiveSubTab] = useState<'my_attendance' | 'all_today' | 'history' | 'monthly_report'>(
    isManager ? 'all_today' : 'my_attendance'
  );
  const [isLocationModalOpen, setIsLocationModalOpen] = useState<boolean>(false);

  // Centralized School Shift Timing & Late/Overtime Rules State
  const [shiftSettings, setShiftSettings] = useState<SchoolShiftSettings>(() => getSchoolShiftSettings());
  const [isShiftModalOpen, setIsShiftModalOpen] = useState<boolean>(false);

  // Sync shift settings from server and listen for changes
  useEffect(() => {
    syncShiftSettingsFromServer().then((latest) => {
      if (latest) setShiftSettings(latest);
    });

    const handleUpdate = (e: any) => {
      if (e?.detail) setShiftSettings(e.detail);
    };
    window.addEventListener('evs_shift_settings_updated', handleUpdate);
    return () => window.removeEventListener('evs_shift_settings_updated', handleUpdate);
  }, []);

  const [selectedDate, setSelectedDate] = useState<string>(() => {
    return getLocalDateYMD();
  });
  const [searchStaff, setSearchStaff] = useState<string>('');
  const [filterDesignation, setFilterDesignation] = useState<string>('all');

  // Manual Check-in modal state
  const [manualModalOpen, setManualModalOpen] = useState<boolean>(false);
  const [manualSelectedUser, setManualSelectedUser] = useState<SchoolUser | null>(null);
  const [manualStatus, setManualStatus] = useState<StaffAttendanceRecord['status']>('Present');
  const [manualTime, setManualTime] = useState<string>(() => {
    return new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  });
  const [manualRemark, setManualRemark] = useState<string>('');

  const [schoolHolidays, setSchoolHolidays] = useState<SchoolHolidayRecord[]>(() => loadLocalSchoolHolidays());
  useEffect(() => {
    fetchSchoolHolidaysFromApiOrSheet(true).then(setSchoolHolidays).catch(() => {});
    return subscribeSchoolHolidaysUpdates(setSchoolHolidays);
  }, []);

  const todayStr = getLocalDateYMD();
  const todayHoliday = useMemo(() => findHolidayForDate(todayStr, schoolHolidays), [todayStr, schoolHolidays]);
  const selectedDateHoliday = useMemo(() => findHolidayForDate(selectedDate, schoolHolidays), [selectedDate, schoolHolidays]);

  // Current logged in user's record for today
  const myTodayRecord = useMemo(() => {
    return attendanceRecords.find(
      (r) =>
        normalizeAttendanceDateYmd(r.date) === todayStr &&
        doesAttendanceRecordMatchUser(r, currentUser)
    );
  }, [attendanceRecords, currentUser, todayStr]);

  // Current user's monthly / all records
  const myAttendanceHistory = useMemo(() => {
    return attendanceRecords
      .filter((r) => doesAttendanceRecordMatchUser(r, currentUser))
      .map((r) => ({ ...r, date: normalizeAttendanceDateYmd(r.date) || r.date }))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [attendanceRecords, currentUser]);

  // Stats for the logged in staff member
  const myStats = useMemo(() => {
    const totalPresent = myAttendanceHistory.filter((r) => r.status === 'Present' || r.status === 'Late').length;
    const totalLate = myAttendanceHistory.filter((r) => r.status === 'Late').length;
    const totalOnTime = totalPresent - totalLate;
    const qrScans = myAttendanceHistory.filter((r) => r.method === 'School QR Scan').length;
    return {
      totalRecords: myAttendanceHistory.length,
      totalPresent,
      totalLate,
      totalOnTime,
      qrScans,
    };
  }, [myAttendanceHistory]);

  // Attendance for the selected date across all staff
  const recordsForSelectedDate = useMemo(() => {
    const targetYmd = normalizeAttendanceDateYmd(selectedDate) || selectedDate;
    return attendanceRecords.filter((r) => normalizeAttendanceDateYmd(r.date) === targetYmd);
  }, [attendanceRecords, selectedDate]);

  // Roster of all registered staff from Users sheet and their attendance status on selected date
  const staffRosterForDate = useMemo(() => {
    const list = allStaffUsers.length > 0 ? allStaffUsers : [currentUser];
    return list.map((user) => {
      const uId = String(user.User_ID || user.Mobile_number || '').trim().toLowerCase();
      const uName = (user.Name || '').trim().toLowerCase();
      const att = recordsForSelectedDate.find(
        (r) =>
          String(r.user_id).trim().toLowerCase() === uId || (uName && r.name.toLowerCase() === uName)
      );
      return {
        user,
        attendance: att || null,
        isCheckedIn: !!att,
      };
    });
  }, [allStaffUsers, currentUser, recordsForSelectedDate]);

  // Filtered roster for search and designation
  const filteredRoster = useMemo(() => {
    return staffRosterForDate.filter(({ user }) => {
      const q = searchStaff.toLowerCase();
      const matchesSearch =
        !q ||
        user.Name.toLowerCase().includes(q) ||
        String(user.Mobile_number).includes(q) ||
        (user.Designation && user.Designation.toLowerCase().includes(q));

      const matchesDesignation =
        filterDesignation === 'all' ||
        (filterDesignation === 'Teacher' && /teacher|faculty/i.test(user.Designation || '')) ||
        (filterDesignation === 'Manager' && /manager|principal|admin/i.test(user.Designation || '')) ||
        (filterDesignation === 'Staff' && !/teacher|faculty|manager|principal|admin/i.test(user.Designation || ''));

      return matchesSearch && matchesDesignation;
    });
  }, [staffRosterForDate, searchStaff, filterDesignation]);

  const totalRegisteredStaff = staffRosterForDate.length;
  const presentCountOnSelectedDate = staffRosterForDate.filter((s) => s.isCheckedIn).length;
  const absentCountOnSelectedDate = totalRegisteredStaff - presentCountOnSelectedDate;

  // Submit manual check-in
  const handleSaveManual = () => {
    if (!manualSelectedUser || !onManualCheckIn) return;
    onManualCheckIn({
      user_id: manualSelectedUser.User_ID || String(manualSelectedUser.Mobile_number),
      username: manualSelectedUser.Username || '',
      name: manualSelectedUser.Name,
      designation: manualSelectedUser.Designation || 'Staff',
      date: selectedDate,
      check_in_time: manualTime,
      status: manualStatus,
      method: 'Manual',
      location: 'School Campus',
      remark: manualRemark,
      timestamp: Date.now(),
    });
    setManualModalOpen(false);
    setManualRemark('');
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Top Banner / Welcome Card */}
      <div className="bg-gradient-to-r from-[#0c2340] via-[#123157] to-[#0c2340] rounded-3xl p-5 sm:p-7 text-white shadow-xl relative overflow-hidden border border-amber-500/20">
        <div className="absolute right-0 top-0 bottom-0 w-1/3 bg-radial from-amber-500/10 to-transparent pointer-events-none"></div>

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-3 py-1 rounded-full bg-amber-400 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center gap-1.5 shadow-sm">
                <i className="fa-solid fa-qrcode"></i>
                <span>{bi('Smart Attendance', 'स्मार्ट उपस्थिति')}</span>
              </span>
              <span className="text-xs text-amber-200/90 font-medium">
                {isManager
                  ? bi('School Staff Attendance Management', 'स्कूल स्टाफ उपस्थिति प्रबंधन')
                  : bi('Teacher & Staff Attendance Portal', 'अध्यापक व स्टाफ उपस्थिति पोर्टल')}
              </span>
            </div>

            <h2 className="text-xl sm:text-2xl font-black text-white flex items-center gap-2">
              <span>{currentUser.Name}</span>
              <span className="text-xs sm:text-sm font-semibold px-2.5 py-0.5 rounded-lg bg-white/10 text-amber-300 border border-white/10">
                {currentUser.Designation || bi('Teacher', 'शिक्षक')}
              </span>
            </h2>

            {/* Today's Presence Status Pill */}
            <div className="pt-1 flex flex-wrap items-center gap-2">
              {todayHoliday && (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-amber-400/20 border border-amber-300/60 text-amber-200 font-bold text-xs sm:text-sm">
                  <span>🌴</span>
                  <span>
                    {isEn
                      ? `School Holiday Today: ${todayHoliday.title}`
                      : `आज विद्यालय अवकाश है: ${todayHoliday.title}`}
                  </span>
                </div>
              )}
              {myTodayRecord ? (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-bold text-xs sm:text-sm shadow-inner">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
                  <span>
                    {isEn
                      ? `Today's Attendance: ✅ Present (Checked-In at ${myTodayRecord.check_in_time})`
                      : `आज की उपस्थिति: ✅ उपस्थित (चेक-इन: ${myTodayRecord.check_in_time})`}
                  </span>
                  {myTodayRecord.check_out_time && (
                    <span className="text-emerald-200 text-xs">
                      • {bi('Check-Out:', 'चेक-आउट:')} {myTodayRecord.check_out_time}
                    </span>
                  )}
                </div>
              ) : todayHoliday ? null : (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-amber-500/20 border border-amber-400/40 text-amber-200 font-bold text-xs sm:text-sm">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-ping"></span>
                  <span>
                    {bi(
                      "⚠️ Today's attendance not marked yet — please scan the School QR code",
                      '⚠️ आज की हाजिरी अभी दर्ज नहीं हुई है — कृपया स्कूल QR कोड स्कैन करें'
                    )}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Quick Action Buttons on Top Banner - Only Essential Buttons */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onOpenScanner}
              className="px-5 py-3.5 rounded-2xl font-black text-xs sm:text-sm bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-slate-950 shadow-lg hover:shadow-amber-400/30 transition-all flex items-center gap-2.5 cursor-pointer transform hover:-translate-y-0.5 active:translate-y-0"
            >
              {myTodayRecord?.check_in_time && !myTodayRecord?.check_out_time ? (
                <>
                  <i className="fa-solid fa-arrow-right-from-bracket text-base"></i>
                  <span>{bi('🚪 Scan School QR (Check-Out)', '🚪 स्कूल QR स्कैन करें (चेक-आउट)')}</span>
                </>
              ) : myTodayRecord?.check_in_time && myTodayRecord?.check_out_time ? (
                <>
                  <i className="fa-solid fa-check-double text-base"></i>
                  <span>{bi('✅ Attendance Complete (Scan Again)', '✅ आज की हाजिरी पूर्ण (पुनः स्कैन)')}</span>
                </>
              ) : (
                <>
                  <i className="fa-solid fa-camera text-base"></i>
                  <span>{bi('📷 Scan School QR (Check-In)', '📷 स्कूल QR स्कैन करें (चेक-इन)')}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenSchoolQr}
              className="px-4 py-3.5 rounded-2xl font-bold text-xs sm:text-sm bg-white/10 hover:bg-white/20 text-white border border-white/20 transition-all flex items-center gap-2 cursor-pointer"
              title={bi('View and print the official school attendance QR code', 'स्कूल का आधिकारिक उपस्थिति QR कोड देखें व प्रिंट करें')}
            >
              <i className="fa-solid fa-qrcode text-amber-300"></i>
              <span>{bi('View / Print School QR', 'स्कूल QR कोड देखें / प्रिंट')}</span>
            </button>

            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={isLoading}
                className="px-3.5 py-3.5 rounded-2xl font-bold text-xs bg-white/10 hover:bg-white/20 text-white border border-white/20 transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                title={bi('Refresh attendance from Google Sheet and server', 'Google Sheet व सर्वर से हाजिरी रिफ्रेश करें')}
              >
                <i className={`fa-solid fa-arrows-rotate ${isLoading ? 'fa-spin' : ''} text-amber-300`}></i>
                <span>{isLoading ? bi('Syncing...', 'सिंक...') : bi('Refresh', 'रिफ्रेश')}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* School Location, Address & Google Maps Banner */}
      <div className="bg-gradient-to-r from-blue-50 via-indigo-50 to-emerald-50 border border-blue-200/90 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs shadow-2xs">
        <div className="flex items-start sm:items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold text-lg shrink-0 shadow-xs">
            <i className="fa-solid fa-location-dot"></i>
          </div>
          <div className="space-y-0.5">
            <div className="font-black text-slate-900 flex flex-wrap items-center gap-2">
              <span>{schoolCfg.schoolDisplayName}</span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                {bi('Official School Location', 'आधिकारिक स्कूल लोकेशन')}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 flex items-center gap-1">
              <i className="fa-solid fa-map-pin text-rose-500"></i>
              <span>{schoolCfg.schoolAddress}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start md:self-auto shrink-0">
          <a
            href={
              schoolCfg.schoolCode === 'EVS'
                ? 'https://maps.app.goo.gl/TCqvnXrQN2326Lpp6'
                : `https://www.google.com/maps?q=${schoolCfg.campusLat},${schoolCfg.campusLng}`
            }
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-2xs transition-all"
            title={bi('View live school location on Google Maps', 'Google Maps में स्कूल की लाइव लोकेशन देखें')}
          >
            <i className="fa-solid fa-map-location-dot"></i>
            <span>Google Maps</span>
            <i className="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
          </a>

          {isManager && (
            <button
              type="button"
              onClick={() => setIsLocationModalOpen(true)}
              className="px-3 py-1.5 rounded-xl bg-[#0c2340] hover:bg-slate-900 text-amber-300 font-bold text-xs flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer border border-amber-400/40"
              title={bi('Set or update school campus GPS location', 'स्कूल कैंपस GPS लोकेशन सेट करें या बदलें')}
            >
              <i className="fa-solid fa-crosshairs text-amber-400"></i>
              <span>{bi('GPS Settings', 'GPS सेटिंग्स')}</span>
            </button>
          )}

          {isManager && (
            <button
              type="button"
              onClick={() => setIsShiftModalOpen(true)}
              className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
              title={bi('Set school opening and closing timings', 'स्कूल खुलने व बंद होने का समय सेट करें')}
            >
              <i className="fa-solid fa-clock"></i>
              <span>{bi('Shift:', 'शिफ्ट:')} {shiftSettings.schoolOpeningTime} - {shiftSettings.schoolClosingTime}</span>
            </button>
          )}
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap gap-2">
          {/* Staff Tab 1: My Attendance Log */}
          <button
            type="button"
            onClick={() => setActiveSubTab('my_attendance')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
              activeSubTab === 'my_attendance'
                ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <i className="fa-solid fa-user-check text-emerald-400"></i>
            <span>{bi('My Attendance', 'मेरी हाजिरी लॉग')}</span>
            <span className="px-2 py-0.2 rounded-full bg-emerald-100 text-emerald-800 text-[11px]">
              {myAttendanceHistory.length}
            </span>
          </button>

          {/* Manager Tab: All Staff Today Roster (Only Manager Can See Other Staff) */}
          {isManager && (
            <button
              type="button"
              onClick={() => setActiveSubTab('all_today')}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
                activeSubTab === 'all_today'
                  ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              <i className="fa-solid fa-users-viewfinder text-blue-400"></i>
              <span>{bi('Staff Today', 'आज का स्टाफ रोस्टर')}</span>
              <span className="px-2 py-0.2 rounded-full bg-blue-100 text-blue-800 text-[11px]">
                {presentCountOnSelectedDate}/{totalRegisteredStaff}
              </span>
            </button>
          )}

          {/* Manager Tab: Date Report (Only Manager Can View Other Staff by Date) */}
          {isManager && (
            <button
              type="button"
              onClick={() => setActiveSubTab('history')}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
                activeSubTab === 'history'
                  ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              <i className="fa-solid fa-calendar-days text-amber-400"></i>
              <span>{bi('Date Report', 'तारीख अनुसार रजिस्टर')}</span>
            </button>
          )}

          {/* Monthly Report Tab: For Staff it's 'My Monthly Data', for Manager it's 'All Staff Monthly Register' */}
          <button
            type="button"
            onClick={() => setActiveSubTab('monthly_report')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
              activeSubTab === 'monthly_report'
                ? 'bg-[#0c2340] text-amber-300 shadow-sm'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <i className="fa-solid fa-chart-pie text-purple-400"></i>
            <span>
              {isManager
                ? bi('All Staff Register', 'मासिक स्टाफ विश्लेषण')
                : bi('My Monthly Report', 'मेरी मासिक रिपोर्ट')}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 text-[10px] font-black">
              {isManager ? bi('All Staff', 'सभी स्टाफ') : bi('My Data', 'मेरा डेटा')}
            </span>
          </button>
        </div>

        {/* Date Selector for history & roster (shown when Manager is in date view) */}
        {isManager && activeSubTab !== 'monthly_report' && activeSubTab !== 'my_attendance' && (
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 bg-white px-3 py-1.5 rounded-xl border border-slate-200 shadow-2xs">
            <span>{bi('Date:', 'तारीख:')}</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="font-bold text-slate-900 border-none bg-transparent focus:outline-none cursor-pointer"
            />
            {selectedDate !== todayStr && (
              <button
                type="button"
                onClick={() => setSelectedDate(todayStr)}
                className="text-[11px] text-amber-600 hover:text-amber-800 font-bold underline ml-1"
              >
                {bi('Today', 'आज')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* VIEW 1: MY ATTENDANCE LOG */}
      {activeSubTab === 'my_attendance' && (
        <div className="space-y-6">
          {/* Quick Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-xs text-slate-500 font-medium block">{bi('Total Recorded Days', 'कुल दर्ज दिन')}</span>
              <span className="text-xl sm:text-2xl font-black text-slate-900">
                {myStats.totalRecords} {bi('days', 'दिन')}
              </span>
            </div>

            <div className="bg-emerald-50/70 p-4 rounded-2xl border border-emerald-200 shadow-2xs">
              <span className="text-xs text-emerald-700 font-medium block">{bi('Present', 'उपस्थित')}</span>
              <span className="text-xl sm:text-2xl font-black text-emerald-800">
                {myStats.totalPresent}
              </span>
            </div>

            <div className="bg-amber-50/70 p-4 rounded-2xl border border-amber-200 shadow-2xs">
              <span className="text-xs text-amber-700 font-medium block">{bi('On-Time Check-In', 'समय पर चेक-इन')}</span>
              <span className="text-xl sm:text-2xl font-black text-amber-800">
                {myStats.totalOnTime}
              </span>
            </div>

            <div className="bg-blue-50/70 p-4 rounded-2xl border border-blue-200 shadow-2xs">
              <span className="text-xs text-blue-700 font-medium block">{bi('Via QR Code Scan', 'QR कोड स्कैन द्वारा')}</span>
              <span className="text-xl sm:text-2xl font-black text-blue-800">
                {myStats.qrScans}
              </span>
            </div>
          </div>

          {/* Attendance History Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-sm sm:text-base text-slate-900 flex items-center gap-2">
                <i className="fa-solid fa-clock-rotate-left text-amber-500"></i>
                <span>{bi('My Daily Attendance Records', 'मेरी दैनिक उपस्थिति तालिका')}</span>
              </h3>
              <span className="text-xs text-slate-500">
                {bi('Total entries:', 'कुल प्रविष्टियां:')} {myAttendanceHistory.length}
              </span>
            </div>

            {myAttendanceHistory.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <div className="w-14 h-14 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto text-2xl">
                  <i className="fa-solid fa-calendar-xmark"></i>
                </div>
                <h4 className="font-bold text-slate-700">
                  {bi('No attendance records found yet', 'अभी तक कोई उपस्थिति रिकॉर्ड नहीं मिला')}
                </h4>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  {bi(
                    'Once you scan the QR code at the school gate and confirm, your daily attendance will appear here.',
                    "जब आप स्कूल के गेट पर लगे QR कोड को स्कैन करके पुष्टि करेंगे, तो आपकी दैनिक उपस्थिति यहाँ दिखना शुरू हो जाएगी।"
                  )}
                </p>
                <button
                  type="button"
                  onClick={onOpenScanner}
                  className="mt-2 px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-bold text-xs hover:bg-amber-400 cursor-pointer shadow-sm"
                >
                  {bi('Mark First Check-In (Scan QR)', 'पहला चेक-इन दर्ज करें')}
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3">{bi('Date', 'तारीख')}</th>
                      <th className="px-4 py-3">{bi('Arrival Time', 'चेक-इन समय')}</th>
                      <th className="px-4 py-3">{bi('Departure Time', 'चेक-आउट समय')}</th>
                      <th className="px-4 py-3">{bi('Status', 'स्थिति')}</th>
                      <th className="px-4 py-3">{bi('Method', 'माध्यम')}</th>
                      <th className="px-4 py-3">{bi('Location', 'स्थान')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {myAttendanceHistory.map((rec) => {
                      const timeEval = evaluateStaffTimeStatus(rec.check_in_time, rec.check_out_time, shiftSettings);
                      return (
                        <tr key={rec.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="px-4 py-3 font-bold text-slate-900">
                            {(() => {
                              const ymd = normalizeAttendanceDateYmd(rec.date);
                              const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
                              const dt = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(rec.date);
                              if (isNaN(dt.getTime())) return rec.date;
                              return dt.toLocaleDateString(isEn ? 'en-IN' : 'hi-IN', {
                                weekday: 'short',
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                              });
                            })()}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-mono font-bold text-emerald-700">
                              <i className="fa-regular fa-clock mr-1 text-emerald-500"></i>
                              {rec.check_in_time}
                            </div>
                            <div className="mt-1">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${timeEval.arrivalBadge.bgClass} ${timeEval.arrivalBadge.textClass}`}
                              >
                                <i className={`fa-solid ${timeEval.arrivalBadge.icon}`}></i>
                                <span>{timeEval.arrivalBadge.text}</span>
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600">
                            {rec.check_out_time ? (
                              <div>
                                <div className="font-bold text-slate-800">
                                  <i className="fa-solid fa-arrow-right-from-bracket mr-1 text-slate-400"></i>
                                  {rec.check_out_time}
                                </div>
                                {timeEval.departureBadge && (
                                  <div className="mt-1">
                                    <span
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${timeEval.departureBadge.bgClass} ${timeEval.departureBadge.textClass}`}
                                    >
                                      <i className={`fa-solid ${timeEval.departureBadge.icon}`}></i>
                                      <span>{timeEval.departureBadge.text}</span>
                                    </span>
                                  </div>
                                )}
                                {timeEval.totalDurationMinutes > 0 && (
                                  <div className="text-[10px] text-slate-500 font-sans mt-0.5 font-medium">
                                    {bi('Duration:', 'अवधि:')} {timeEval.formattedDuration}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400 italic">—</span>
                            )}
                          </td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                              rec.status === 'Present'
                                ? 'bg-emerald-100 text-emerald-800'
                                : rec.status === 'Late'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-100 text-slate-800'
                            }`}
                          >
                            {rec.status === 'Present'
                              ? bi('Present', 'उपस्थित')
                              : rec.status === 'Late'
                              ? bi('Late', 'विलंब')
                              : rec.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-100 text-[11px] font-medium">
                            <i className="fa-solid fa-qrcode text-indigo-500"></i>
                            {rec.method}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-500 text-xs">
                          {rec.location || bi('School Campus', 'स्कूल परिसर')}
                        </td>
                      </tr>
                    );
                  })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: ALL STAFF TODAY ROSTER (MANAGER ONLY) */}
      {isManager && (activeSubTab === 'all_today' || activeSubTab === 'history') && (
        <div className="space-y-6">
          {selectedDateHoliday && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border-2 border-amber-300 text-amber-950 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs sm:text-sm font-bold">
                <span className="text-lg">🌴</span>
                <span>
                  {isEn ? (
                    <>School Holiday on {selectedDate}: <strong>{selectedDateHoliday.title}</strong></>
                  ) : (
                    <>{selectedDate} को विद्यालय अवकाश है: <strong>{selectedDateHoliday.title}</strong></>
                  )}
                  {selectedDateHoliday.description ? ` (${selectedDateHoliday.description})` : ''}
                </span>
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-amber-200 text-amber-900 font-black text-[10px] shrink-0">
                {bi('School Holiday', 'विद्यालय अवकाश')}
              </span>
            </div>
          )}
          {/* Summary Pills on Selected Date */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <span className="text-xs text-slate-500 font-medium block">{bi('Total Registered Staff', 'कुल पंजीकृत स्टाफ')}</span>
                <span className="text-2xl font-black text-slate-900">{totalRegisteredStaff}</span>
              </div>
              <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center text-xl">
                <i className="fa-solid fa-users"></i>
              </div>
            </div>

            <div className="bg-emerald-50/80 p-4 rounded-2xl border border-emerald-200 shadow-2xs flex items-center justify-between">
              <div>
                <span className="text-xs text-emerald-700 font-medium block">{bi('Present Staff', 'उपस्थित स्टाफ')}</span>
                <span className="text-2xl font-black text-emerald-800">
                  {presentCountOnSelectedDate}
                </span>
              </div>
              <div className="w-12 h-12 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center text-xl">
                <i className="fa-solid fa-user-check"></i>
              </div>
            </div>

            <div className="bg-rose-50/80 p-4 rounded-2xl border border-rose-200 shadow-2xs flex items-center justify-between">
              <div>
                <span className="text-xs text-rose-700 font-medium block">{bi('Pending / Absent', 'शेष / अनुपस्थित')}</span>
                <span className="text-2xl font-black text-rose-800">
                  {absentCountOnSelectedDate}
                </span>
              </div>
              <div className="w-12 h-12 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center text-xl">
                <i className="fa-solid fa-user-xmark"></i>
              </div>
            </div>
          </div>

          {/* Roster Table Card */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            {/* Filter controls */}
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/50">
              <div className="flex items-center gap-2 flex-1 max-w-sm">
                <div className="relative w-full">
                  <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
                  <input
                    type="text"
                    value={searchStaff}
                    onChange={(e) => setSearchStaff(e.target.value)}
                    placeholder={bi('Search staff name or mobile...', 'स्टाफ का नाम या मोबाइल खोजें...')}
                    className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={filterDesignation}
                  onChange={(e) => setFilterDesignation(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  <option value="all">{bi('All Roles', 'सभी पद')}</option>
                  <option value="Teacher">{bi('Teachers Only', 'केवल शिक्षक')}</option>
                  <option value="Manager">{bi('Manager / Principal', 'प्रबंधन')}</option>
                  <option value="Staff">{bi('Other Staff', 'अन्य स्टाफ')}</option>
                </select>

                {isManager && (
                  <button
                    type="button"
                    onClick={() => {
                      setManualSelectedUser(null);
                      setManualModalOpen(true);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-[#0c2340] text-amber-300 font-bold text-xs hover:bg-slate-800 transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <i className="fa-solid fa-plus"></i>
                    <span>{bi('Add Manual', 'मैनुअल प्रविष्टि')}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Roster Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">{bi('Staff Name', 'स्टाफ का नाम')}</th>
                    <th className="px-4 py-3">{bi('Designation', 'पद')}</th>
                    <th className="px-4 py-3">{bi('Mobile', 'मोबाइल')}</th>
                    <th className="px-4 py-3">{bi('Status', 'हाजिरी स्थिति')}</th>
                    <th className="px-4 py-3">{bi('Arrival Time', 'चेक-इन समय')}</th>
                    <th className="px-4 py-3">{bi('Departure Time', 'चेक-आउट समय')}</th>
                    <th className="px-4 py-3">{bi('Method', 'माध्यम')}</th>
                    {isManager && <th className="px-4 py-3 text-right">{bi('Action', 'कार्य')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRoster.map(({ user, attendance, isCheckedIn }) => {
                    const timeEval = attendance
                      ? evaluateStaffTimeStatus(attendance.check_in_time, attendance.check_out_time, shiftSettings)
                      : null;
                    return (
                      <tr
                        key={user.User_ID || user.Username || String(user.Mobile_number)}
                        className={`hover:bg-slate-50/80 transition-colors ${
                          isCheckedIn ? 'bg-emerald-50/20' : ''
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900">{user.Name}</div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            {bi('ID:', 'आईडी:')} {user.User_ID || 'STAFF'}
                          </div>
                        </td>

                        <td className="px-4 py-3">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-xs font-semibold">
                            {user.Designation || bi('Teacher', 'शिक्षक')}
                          </span>
                        </td>

                        <td className="px-4 py-3 font-mono text-slate-600">
                          {user.Mobile_number}
                        </td>

                        <td className="px-4 py-3">
                          {isCheckedIn ? (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 inline-flex items-center gap-1">
                              <i className="fa-solid fa-check"></i>
                              <span>{bi('Present', 'उपस्थित')}</span>
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-500 inline-flex items-center gap-1">
                              <i className="fa-regular fa-clock"></i>
                              <span>{bi('Not Checked-In', 'चेक-इन नहीं हुआ')}</span>
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3">
                          {attendance?.check_in_time ? (
                            <div>
                              <div className="font-mono font-bold text-emerald-700">
                                <i className="fa-regular fa-clock mr-1 text-emerald-500"></i>
                                {attendance.check_in_time}
                              </div>
                              {timeEval?.arrivalBadge && (
                                <div className="mt-1">
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${timeEval.arrivalBadge.bgClass} ${timeEval.arrivalBadge.textClass}`}
                                  >
                                    <i className={`fa-solid ${timeEval.arrivalBadge.icon}`}></i>
                                    <span>{timeEval.arrivalBadge.text}</span>
                                  </span>
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 italic">—</span>
                          )}
                        </td>

                        <td className="px-4 py-3">
                          {attendance?.check_out_time ? (
                            <div>
                              <div className="font-mono font-bold text-slate-800">
                                <i className="fa-solid fa-arrow-right-from-bracket mr-1 text-slate-400"></i>
                                {attendance.check_out_time}
                              </div>
                              {timeEval?.departureBadge && (
                                <div className="mt-1">
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${timeEval.departureBadge.bgClass} ${timeEval.departureBadge.textClass}`}
                                  >
                                    <i className={`fa-solid ${timeEval.departureBadge.icon}`}></i>
                                    <span>{timeEval.departureBadge.text}</span>
                                  </span>
                                </div>
                              )}
                              {timeEval && timeEval.totalDurationMinutes > 0 && (
                                <div className="text-[10px] text-slate-500 font-sans mt-0.5 font-medium">
                                  {bi('Duration:', 'अवधि:')} {timeEval.formattedDuration}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 italic">—</span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-slate-600">
                          {attendance ? (
                            <span className="text-xs px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                              {attendance.method}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">—</span>
                          )}
                        </td>

                        {isManager && (
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setManualSelectedUser(user);
                                setManualModalOpen(true);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold text-xs border border-amber-300 transition-colors cursor-pointer"
                            >
                              {isCheckedIn ? bi('Edit', 'संशोधन') : bi('Mark', 'हाजिरी लगाएं')}
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 3: ALL STAFF MONTHLY REPORT & ANALYTICS */}
      {activeSubTab === 'monthly_report' && (
        <StaffMonthlyReportView
          currentUser={currentUser}
          allStaffUsers={allStaffUsers}
          attendanceRecords={attendanceRecords}
          isManager={isManager}
        />
      )}

      {/* MANUAL CHECK-IN MODAL (FOR MANAGER OR EMERGENCIES) */}
      {manualModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 p-3 sm:p-4 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4 my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <h3 className="font-bold text-base text-slate-900">
                {bi('Manual Staff Check-In', 'मैनुअल स्टाफ हाजिरी दर्ज करें')}
              </h3>
              <button
                type="button"
                onClick={() => setManualModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-600 font-bold mb-1">{bi('Select Staff Member:', 'स्टाफ सदस्य चुनें:')}</label>
                <select
                  value={manualSelectedUser?.User_ID || ''}
                  onChange={(e) => {
                    const found = allStaffUsers.find((u) => u.User_ID === e.target.value);
                    setManualSelectedUser(found || null);
                  }}
                  className="w-full p-2 rounded-xl border border-slate-300 font-semibold"
                >
                  <option value="">{bi('-- Select Staff --', '-- स्टाफ चुनें --')}</option>
                  {allStaffUsers.map((u) => (
                    <option key={u.User_ID} value={u.User_ID}>
                      {u.Name} ({u.Designation || bi('Teacher', 'शिक्षक')})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-600 font-bold mb-1">{bi('Date:', 'तारीख:')}</label>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="w-full p-2 rounded-xl border border-slate-300 font-semibold"
                />
              </div>

              <div>
                <label className="block text-slate-600 font-bold mb-1">{bi('Check-In Time:', 'चेक-इन समय:')}</label>
                <input
                  type="text"
                  value={manualTime}
                  onChange={(e) => setManualTime(e.target.value)}
                  placeholder="08:30 AM"
                  className="w-full p-2 rounded-xl border border-slate-300 font-mono font-bold"
                />
              </div>

              <div>
                <label className="block text-slate-600 font-bold mb-1">{bi('Status:', 'स्थिति:')}</label>
                <select
                  value={manualStatus}
                  onChange={(e) => setManualStatus(e.target.value as any)}
                  className="w-full p-2 rounded-xl border border-slate-300 font-semibold"
                >
                  <option value="Present">{bi('Present', 'उपस्थित')}</option>
                  <option value="Late">{bi('Late', 'विलंब')}</option>
                  <option value="On-Duty">{bi('On-Duty / Tour', 'ऑन-ड्यूटी')}</option>
                  <option value="Half-Day">{bi('Half-Day', 'हाफ-डे')}</option>
                  <option value="Leave">{bi('Leave', 'अवकाश')}</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-600 font-bold mb-1">{bi('Note / Remark:', 'टिप्पणी:')}</label>
                <input
                  type="text"
                  value={manualRemark}
                  onChange={(e) => setManualRemark(e.target.value)}
                  placeholder={bi('e.g., Manual entry due to camera issue', 'उदाहरण: कैमरा खराब होने के कारण मैनुअल हाजिरी')}
                  className="w-full p-2 rounded-xl border border-slate-300"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setManualModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-semibold text-xs hover:bg-slate-100"
              >
                {bi('Cancel', 'रद्द करें')}
              </button>
              <button
                type="button"
                onClick={handleSaveManual}
                disabled={!manualSelectedUser}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                {bi('Save Attendance', 'हाजिरी सहेजें')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* School Location Settings Modal */}
      <SchoolLocationModal
        isOpen={isLocationModalOpen}
        onClose={() => setIsLocationModalOpen(false)}
        isManager={isManager}
      />

      {/* School Shift Timings & Late/Overtime Rules Modal (Manager Only) */}
      <SchoolShiftSettingsModal
        isOpen={isShiftModalOpen}
        onClose={() => setIsShiftModalOpen(false)}
        onSettingsSaved={(newSettings) => setShiftSettings(newSettings)}
      />
    </div>
  );
};
