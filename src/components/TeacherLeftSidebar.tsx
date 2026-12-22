import React, { useEffect, useMemo, useState } from 'react';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import {
  getRequiredModuleForTeacherTab,
  isModuleEnabled,
  type SchoolLicenseState,
} from '../config/licenseConfig';

export type TeacherTabId =
  | 'home'
  | 'assignments'
  | 'staff_attendance'
  | 'upload'
  | 'tracker'
  | 'submissions'
  | 'student_attendance'
  | 'behavior'
  | 'notices'
  | 'performance'
  | 'syllabus'
  | 'weekly_tests'
  | 'student_progress'
  | 'report_card'
  | 'seating_plan'
  | 'timetable'
  | 'gate_pass'
  | 'fee_recovery';

export interface TeacherMenuItemMeta {
  id: Exclude<TeacherTabId, 'home'>;
  category: 'daily' | 'exams' | 'school';
  titleEn: string;
  titleHi: string;
  subtitleEn: string;
  subtitleHi: string;
  iconClass: string;
  accentBg: string;
  accentText: string;
  keywords: string;
}

export const TEACHER_MENU_CATEGORIES: Array<{
  key: TeacherMenuItemMeta['category'];
  labelHi: string;
  labelEn: string;
}> = [
  { key: 'daily', labelHi: '1. दैनिक कक्षा व हाजिरी', labelEn: '1. Daily Class & Attendance' },
  { key: 'exams', labelHi: '2. परीक्षा, सिलेबस व प्रदर्शन', labelEn: '2. Exams, Syllabus & Score' },
  { key: 'school', labelHi: '3. विद्यालय सूचनाएं', labelEn: '3. School Notices' },
];

export const TEACHER_MENU_ITEMS: TeacherMenuItemMeta[] = [
  {
    id: 'assignments',
    category: 'daily',
    titleEn: 'Manager Assignments',
    titleHi: 'मेरे असाइनमेंट',
    subtitleEn: 'View tasks assigned by admin & submit status',
    subtitleHi: 'प्रबंधक द्वारा सौंपे गए कार्य देखें व पूरा कर भेजें',
    iconClass: 'fa-solid fa-thumbtack',
    accentBg: 'bg-rose-50',
    accentText: 'text-rose-700',
    keywords: 'assignment task manager deadline duty असाइनमेंट कार्य',
  },
  {
    id: 'staff_attendance',
    category: 'daily',
    titleEn: 'My Staff Attendance',
    titleHi: 'मेरी स्टाफ हाजिरी',
    subtitleEn: 'Campus QR check-in, check-out & logs',
    subtitleHi: 'स्कूल QR चेक-इन, चेक-आउट व रिकॉर्ड',
    iconClass: 'fa-solid fa-id-card-clip',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'staff attendance check in out qr स्टाफ हाजिरी',
  },
  {
    id: 'upload',
    category: 'daily',
    titleEn: 'Upload Homework',
    titleHi: 'नया होमवर्क डालें',
    subtitleEn: 'Publish class & subject-wise homework',
    subtitleHi: 'कक्षा व विषय के अनुसार गृहकार्य भेजें',
    iconClass: 'fa-solid fa-cloud-arrow-up',
    accentBg: 'bg-blue-50',
    accentText: 'text-blue-900',
    keywords: 'upload homework diary assignment होमवर्क डालें',
  },
  {
    id: 'tracker',
    category: 'daily',
    titleEn: 'Homework Checker',
    titleHi: 'होमवर्क चेकर',
    subtitleEn: 'Mark daily student homework complete/incomplete',
    subtitleHi: 'बच्चों का गृहकार्य पूरा/अधूरा मार्क करें',
    iconClass: 'fa-solid fa-list-check',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'homework checker tracker complete incomplete होमवर्क चेकर',
  },
  {
    id: 'submissions',
    category: 'daily',
    titleEn: 'Recent Homework',
    titleHi: 'हाल के होमवर्क',
    subtitleEn: 'View list of uploaded homework',
    subtitleHi: 'भेजे गए गृहकार्य की सूची देखें',
    iconClass: 'fa-solid fa-clock-rotate-left',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-800',
    keywords: 'recent submissions homework history हाल के होमवर्क',
  },
  {
    id: 'student_attendance',
    category: 'daily',
    titleEn: 'Student Attendance',
    titleHi: 'छात्र दैनिक हाजिरी',
    subtitleEn: 'Class attendance register (P/A) & quick QR scan',
    subtitleHi: 'कक्षा हाजिरी रजिस्टर व तुरंत QR स्कैन',
    iconClass: 'fa-solid fa-calendar-check',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'student attendance register qr present absent हाजिरी उपस्थिति',
  },
  {
    id: 'behavior',
    category: 'daily',
    titleEn: 'Behavior & Conduct Logs',
    titleHi: 'छात्र आचरण व अनुशासन',
    subtitleEn: 'Uniform, hygiene, discipline & daily remarks',
    subtitleHi: 'ड्रेस, नाखून, स्वच्छता व विशेष टिप्पणी',
    iconClass: 'fa-solid fa-star',
    accentBg: 'bg-purple-50',
    accentText: 'text-purple-800',
    keywords: 'student behavior conduct discipline uniform hygiene आचरण अनुशासन स्वच्छता',
  },
  {
    id: 'timetable',
    category: 'daily',
    titleEn: 'My Timetable & Workload',
    titleHi: 'मेरा टाइमटेबल व पीरियड भेजें',
    subtitleEn: 'View class periods & submit subject load',
    subtitleHi: 'अपना पीरियड-विषय मैनेजर को भेजें व टाइमटेबल देखें',
    iconClass: 'fa-solid fa-calendar-week',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-800',
    keywords: 'timetable period schedule workload free teacher submit टाइमटेबल पीरियड भेजें',
  },
  {
    id: 'seating_plan',
    category: 'exams',
    titleEn: 'Exam Room & Seating Plan',
    titleHi: 'मेरा एग्जाम रूम व सीटिंग प्लान',
    subtitleEn: 'Room duty, seating chart & student allocation',
    subtitleHi: 'रूम ड्यूटी, सीटिंग चार्ट व रूम में भेजें',
    iconClass: 'fa-solid fa-chair',
    accentBg: 'bg-blue-50',
    accentText: 'text-blue-900',
    keywords: 'exam room seating plan duty invigilator सीटिंग प्लान रूम',
  },
  {
    id: 'report_card',
    category: 'exams',
    titleEn: 'Exam Marks & Report Card',
    titleHi: 'परीक्षा अंक व रिपोर्ट कार्ड',
    subtitleEn: 'Enter quarterly, half-yearly & annual marks',
    subtitleHi: 'तिमाही, छमाही व सालाना अंक दर्ज करें',
    iconClass: 'fa-solid fa-graduation-cap',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-900',
    keywords: 'exam marks report card marksheet परीक्षा अंक रिपोर्ट कार्ड',
  },
  {
    id: 'weekly_tests',
    category: 'exams',
    titleEn: 'Weekly Subject Test',
    titleHi: 'साप्ताहिक विषय टेस्ट',
    subtitleEn: 'Weekly test schedule & scores (25 Pts)',
    subtitleHi: 'साप्ताहिक टेस्ट शेड्यूल व अंक (25 अंक)',
    iconClass: 'fa-solid fa-file-pen',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'weekly subject test marks वीकली टेस्ट',
  },
  {
    id: 'student_progress',
    category: 'exams',
    titleEn: 'Student Progress (FLN 90-Day)',
    titleHi: 'विद्यार्थी प्रगति (FLN 90-दिन)',
    subtitleEn: '4-skill levels, 15-day review & action plan',
    subtitleHi: '4-कौशल स्तर, 15-दिन समीक्षा व कार्य योजना',
    iconClass: 'fa-solid fa-chart-line',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'student progress fln 90 day baseline reading writing maths समूह प्रगति कौशल',
  },
  {
    id: 'syllabus',
    category: 'exams',
    titleEn: 'Weekly Syllabus Tracker',
    titleHi: 'साप्ताहिक सिलेबस ट्रैकर',
    subtitleEn: 'Chapter progress & teaching plan (30 Pts)',
    subtitleHi: 'अध्याय प्रगति व शिक्षण योजना (30 अंक)',
    iconClass: 'fa-solid fa-book-open-reader',
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-800',
    keywords: 'syllabus tracker chapters सिलेबस',
  },
  {
    id: 'performance',
    category: 'exams',
    titleEn: 'Teacher Leaderboard',
    titleHi: 'शिक्षक लीडरबोर्ड',
    subtitleEn: 'My score, rank & 100-pt performance',
    subtitleHi: 'मेरा स्कोर, रैंक व 100 अंक प्रदर्शन',
    iconClass: 'fa-solid fa-trophy',
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-700',
    keywords: 'teacher leaderboard score rank performance लीडरबोर्ड',
  },
  {
    id: 'notices',
    category: 'school',
    titleEn: 'School Notices',
    titleHi: 'स्कूल सूचना पट्ट व अवकाश',
    subtitleEn: 'School circulars & holiday updates',
    subtitleHi: 'विद्यालय परिपत्र व महत्वपूर्ण घोषणाएं',
    iconClass: 'fa-solid fa-bullhorn',
    accentBg: 'bg-orange-50',
    accentText: 'text-orange-800',
    keywords: 'notices holiday announcement सूचना अवकाश',
  },
  {
    id: 'gate_pass',
    category: 'school',
    titleEn: 'Gate Pass & Exit OTP',
    titleHi: 'गेट पास व OTP सत्यापन',
    subtitleEn: 'Approve early pickup, send OTP & verify gate exit',
    subtitleHi: 'जल्दी छुट्टी स्वीकृति, OTP व गेट सत्यापन',
    iconClass: 'fa-solid fa-shield-halved',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'gate pass otp verify early exit qr सुरक्षा गेट पास',
  },
  {
    id: 'fee_recovery',
    category: 'school',
    titleEn: 'Fee Recovery CRM',
    titleHi: 'फीस वसूली प्रबंधन',
    subtitleEn: 'Dues calls, WhatsApp & parent follow-ups',
    subtitleHi: 'बकाया कॉल, WhatsApp व फॉलो-अप',
    iconClass: 'fa-solid fa-hand-holding-dollar',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'fee recovery dues call whatsapp follow up fees बकाया वसूली फीस',
  },
];

interface TeacherLeftSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: TeacherTabId;
  onSelectTab: (tab: TeacherTabId) => void;
  teacherName: string;
  currentLang: 'en' | 'hi';
  onOpenFindStudent: () => void;
  onRefreshData: () => void;
  isRefreshing: boolean;
  canAccessFeeRecovery?: boolean;
  effectiveRecoveryRole?: 'admin' | 'fee_incharge' | 'class_teacher' | 'none';
  license?: SchoolLicenseState;
  counts: {
    pendingAssignmentsCount?: number;
    staffPresent: boolean;
    homeworkCount: number;
    studentAttendanceCount?: number;
    behaviorCount: number;
    assignedRoomsLabel: string;
    noticesCount: number;
    recoveryDueCount?: number;
    gatePassPending?: number;
  };
}

export const TeacherLeftSidebar: React.FC<TeacherLeftSidebarProps> = ({
  isOpen,
  onClose,
  activeTab,
  onSelectTab,
  teacherName,
  currentLang,
  onOpenFindStudent,
  onRefreshData,
  isRefreshing,
  canAccessFeeRecovery = false,
  effectiveRecoveryRole = 'none',
  license,
  counts,
}) => {
  const schoolCfg = useSchoolConfig();
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setSearchTerm('');
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const getBadgeLabel = (id: TeacherMenuItemMeta['id']): string => {
    const isEn = currentLang === 'en';
    switch (id) {
      case 'assignments':
        return (counts.pendingAssignmentsCount || 0) > 0
          ? isEn
            ? `${counts.pendingAssignmentsCount} Pending`
            : `${counts.pendingAssignmentsCount} बाकी`
          : isEn
          ? 'Clear ✓'
          : 'पूर्ण ✓';
      case 'staff_attendance':
        return counts.staffPresent ? (isEn ? 'Present' : 'उपस्थित') : (isEn ? 'Pending' : 'बाकी');
      case 'submissions':
        return `${counts.homeworkCount}`;
      case 'student_attendance':
        return counts.studentAttendanceCount && counts.studentAttendanceCount > 0
          ? isEn
            ? `${counts.studentAttendanceCount} Today`
            : `आज ${counts.studentAttendanceCount}`
          : isEn
          ? 'P / A'
          : 'उ / अ';
      case 'behavior':
        return `${counts.behaviorCount}`;
      case 'tracker':
        return isEn ? 'Quick' : 'त्वरित';
      case 'seating_plan':
        return counts.assignedRoomsLabel || (isEn ? 'Plan' : 'योजना');
      case 'syllabus':
        return isEn ? '30 Pts' : '30 अंक';
      case 'weekly_tests':
        return isEn ? '25 Pts' : '25 अंक';
      case 'student_progress':
        return isEn ? 'FLN 90d' : 'FLN 90-दिन';
      case 'performance':
        return isEn ? '100 Pts' : '100 अंक';
      case 'notices':
        return `${counts.noticesCount}`;
      case 'timetable':
        return isEn ? 'Mon–Sat' : 'सोम–शनि';
      case 'fee_recovery':
        if (effectiveRecoveryRole === 'fee_incharge') return isEn ? 'Incharge' : 'प्रभारी';
        return counts.recoveryDueCount !== undefined
          ? isEn
            ? `${counts.recoveryDueCount} Due`
            : `${counts.recoveryDueCount} बाकी`
          : isEn
          ? 'Class'
          : 'कक्षा';
      case 'gate_pass':
        return (counts.gatePassPending || 0) > 0
          ? isEn
            ? `${counts.gatePassPending} Pending`
            : `${counts.gatePassPending} बाकी`
          : 'OTP/QR';
      default:
        return '';
    }
  };

  const filteredItems = useMemo(() => {
    const allowedItems = TEACHER_MENU_ITEMS.filter(
      (item) => item.id !== 'fee_recovery' || canAccessFeeRecovery
    );
    const q = searchTerm.trim().toLowerCase();
    if (!q) return allowedItems;
    return allowedItems.filter(
      (item) =>
        item.titleHi.toLowerCase().includes(q) ||
        item.titleEn.toLowerCase().includes(q) ||
        item.subtitleEn.toLowerCase().includes(q) ||
        item.subtitleHi.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
    );
  }, [searchTerm, canAccessFeeRecovery]);

  const handleChoose = (tab: TeacherTabId) => {
    onSelectTab(tab);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={currentLang === 'en' ? 'Teacher menu list' : 'शिक्षक मेन्यू सूची'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-[2px] flex justify-start animate-fadeIn"
    >
      <aside className="w-[300px] sm:w-[328px] max-w-[88vw] h-full bg-white border-r border-slate-200 shadow-2xl flex flex-col animate-slide-in-left">
        {/* Header */}
        <div className="bg-[#0c2340] px-4 py-3.5 text-white flex items-center justify-between gap-3 border-b border-amber-400/40 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-black text-base shrink-0">
              <i className="fa-solid fa-chalkboard-user" aria-hidden="true"></i>
            </span>
            <div className="min-w-0">
              <h2 className="font-black text-sm text-amber-300 truncate">
                {currentLang === 'en' ? 'Teacher Menu' : 'शिक्षक मेन्यू'}
              </h2>
              <p className="text-[11px] text-blue-100/90 truncate">
                {teacherName || (currentLang === 'en' ? 'Teacher' : 'शिक्षक')} · {schoolCfg.schoolDisplayName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={currentLang === 'en' ? 'Close menu' : 'मेन्यू बंद करें'}
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center font-black cursor-pointer transition-colors shrink-0"
          >
            <i className="fa-solid fa-xmark text-base" aria-hidden="true"></i>
          </button>
        </div>

        {/* Search Filter */}
        <div className="px-3 py-2.5 border-b border-slate-100 bg-slate-50/70 shrink-0">
          <div className="relative">
            <i
              className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs pointer-events-none"
              aria-hidden="true"
            ></i>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={currentLang === 'en' ? 'Search feature...' : 'सुविधा खोजें (जैसे: होमवर्क, रूम)...'}
              className="w-full pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:border-[#0c2340] focus:outline-none"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label={currentLang === 'en' ? 'Clear search' : 'खोज साफ़ करें'}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md text-slate-400 hover:text-slate-700 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs" aria-hidden="true"></i>
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Vertical Menu List */}
        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
          <div>
            <button
              type="button"
              id="teacher-menu-item-home"
              onClick={() => handleChoose('home')}
              className={`w-full min-h-[48px] px-3 py-2.5 rounded-xl border text-left transition-colors flex items-center justify-between gap-2.5 cursor-pointer ${
                activeTab === 'home'
                  ? 'bg-[#0c2340] border-[#0c2340] text-white shadow-sm'
                  : 'bg-amber-50/70 hover:bg-amber-100/70 border-amber-200 text-slate-900'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-9 h-9 rounded-lg flex items-center justify-center text-sm shrink-0 ${
                    activeTab === 'home'
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-amber-200/80 text-amber-950'
                  }`}
                >
                  <i className="fa-solid fa-house" aria-hidden="true"></i>
                </span>
                <div className="min-w-0">
                  <div className="font-black text-xs sm:text-[13px] truncate">
                    {currentLang === 'en' ? 'Home Page (4 Cards)' : 'होम पेज'}
                  </div>
                  <div
                    className={`text-[11px] truncate ${
                      activeTab === 'home' ? 'text-blue-100' : 'text-slate-600'
                    }`}
                  >
                    {currentLang === 'en' ? '4 quick summary cards' : '4 मुख्य सारांश कार्ड'}
                  </div>
                </div>
              </div>
              <span
                className={`text-[11px] font-black whitespace-nowrap shrink-0 tabular-nums ${
                  activeTab === 'home' ? 'text-amber-300' : 'text-amber-900'
                }`}
              >
                {currentLang === 'en' ? '4 Cards' : '4 कार्ड'}
              </span>
            </button>
          </div>

          {filteredItems.length === 0 ? (
            <div className="py-8 px-4 text-center text-xs text-slate-500">
              <p className="font-bold text-slate-700">
                {currentLang === 'en' ? 'No feature found' : 'कोई फंक्शन नहीं मिला'}
              </p>
              <p className="mt-1">
                {currentLang === 'en' ? 'Please try another keyword.' : 'कृपया दूसरा शब्द लिखें।'}
              </p>
            </div>
          ) : (
            TEACHER_MENU_CATEGORIES.map((category) => {
              const items = filteredItems.filter((i) => i.category === category.key);
              if (items.length === 0) return null;
              return (
                <div key={category.key} className="space-y-1.5 pt-2 border-t border-slate-100">
                  <div className="px-2 text-[11px] font-bold text-slate-500">
                    {currentLang === 'en' ? category.labelEn : category.labelHi}
                  </div>
                  <div className="space-y-1">
                    {items.map((item) => {
                      const isActive = activeTab === item.id;
                      const badge = getBadgeLabel(item.id);
                      const reqMod = getRequiredModuleForTeacherTab(item.id);
                      const isLockedMod = !isModuleEnabled(license, reqMod);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          id={`teacher-menu-item-${item.id}`}
                          onClick={() => handleChoose(item.id)}
                          className={`w-full min-h-[46px] px-3 py-2 rounded-xl border text-left transition-colors flex items-center justify-between gap-2.5 cursor-pointer ${
                            isActive
                              ? 'bg-[#0c2340] border-[#0c2340] text-white shadow-xs'
                              : isLockedMod
                              ? 'bg-slate-50/70 hover:bg-amber-50/50 border-transparent hover:border-amber-200 text-slate-600'
                              : 'bg-white hover:bg-slate-50 border-transparent hover:border-slate-200 text-slate-900'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-8 h-8 rounded-lg flex items-center justify-center text-sm shrink-0 ${
                                isActive
                                  ? 'bg-white/15 text-amber-300'
                                  : isLockedMod
                                  ? 'bg-slate-100 text-slate-500'
                                  : `${item.accentBg} ${item.accentText}`
                              }`}
                            >
                              <i className={isLockedMod ? 'fa-solid fa-lock' : item.iconClass} aria-hidden="true"></i>
                            </span>
                            <div className="min-w-0">
                              <div className="font-bold text-xs sm:text-[13px] truncate">
                                {currentLang === 'en' ? item.titleEn : item.titleHi}
                              </div>
                              <div
                                className={`text-[11px] truncate ${
                                  isActive ? 'text-blue-100' : 'text-slate-500'
                                }`}
                              >
                                {currentLang === 'en' ? item.subtitleEn : item.subtitleHi}
                              </div>
                            </div>
                          </div>
                          {isLockedMod ? (
                            <span className="text-[11px] font-bold text-amber-700 whitespace-nowrap shrink-0 flex items-center gap-1">
                              <i className="fa-solid fa-lock text-[10px]" aria-hidden="true"></i>
                              <span>Pro</span>
                            </span>
                          ) : (
                            badge && (
                              <span
                                className={`text-[11px] font-bold whitespace-nowrap shrink-0 tabular-nums ${
                                  isActive ? 'text-amber-300' : 'text-slate-600'
                                }`}
                              >
                                {badge}
                              </span>
                            )
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </nav>

        {/* Drawer Footer */}
        <div className="p-3 bg-slate-50 border-t border-slate-200 space-y-2 shrink-0">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFindStudent();
              }}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <i className="fa-solid fa-qrcode text-xs" aria-hidden="true"></i>
              <span>{currentLang === 'en' ? 'Find Student' : 'छात्र खोजें / QR'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onRefreshData();
              }}
              disabled={isRefreshing}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <i className={`fa-solid fa-rotate-right text-xs ${isRefreshing ? 'fa-spin' : ''}`} aria-hidden="true"></i>
              <span>{currentLang === 'en' ? 'Refresh' : 'रिफ्रेश करें'}</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
};

export default TeacherLeftSidebar;
