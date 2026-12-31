import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import {
  getRequiredModuleForTeacherTab,
  isModuleEnabled,
  type SchoolLicenseState,
} from '../config/licenseConfig';
import {
  getEnabledSubTabsForGroup,
  getTeacherGroupForTab,
  type TeacherGroupKey,
} from './TeacherSectionTabs';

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
  | 'fee_recovery'
  | 'ptm';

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
    titleEn: 'My Tasks',
    titleHi: 'मैनेजर के कार्य',
    subtitleEn: 'Tasks assigned by manager & submit status',
    subtitleHi: 'मैनेजर द्वारा दिए गए कार्य देखें व पूरा करें',
    iconClass: 'fa-solid fa-thumbtack',
    accentBg: 'bg-rose-50',
    accentText: 'text-rose-700',
    keywords: 'assignment task manager deadline duty असाइनमेंट कार्य मैनेजर',
  },
  {
    id: 'staff_attendance',
    category: 'daily',
    titleEn: 'My Attendance',
    titleHi: 'मेरी हाजिरी',
    subtitleEn: 'School QR check-in, check-out & QR poster',
    subtitleHi: 'स्कूल QR चेक-इन, आउट व QR पोस्टर',
    iconClass: 'fa-solid fa-id-card-clip',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'staff attendance check in out qr poster स्टाफ मेरी हाजिरी पोस्टर',
  },
  {
    id: 'upload',
    category: 'daily',
    titleEn: 'New Homework',
    titleHi: 'नया होमवर्क डालें',
    subtitleEn: 'Send class & subject homework',
    subtitleHi: 'कक्षा व विषय का होमवर्क भेजें',
    iconClass: 'fa-solid fa-cloud-arrow-up',
    accentBg: 'bg-blue-50',
    accentText: 'text-blue-900',
    keywords: 'upload homework diary assignment नया होमवर्क डालें',
  },
  {
    id: 'tracker',
    category: 'daily',
    titleEn: 'Check Copies',
    titleHi: 'कॉपी चेक करें',
    subtitleEn: 'Mark homework complete or pending',
    subtitleHi: 'बच्चों की कॉपी पूरा/बाकी मार्क करें',
    iconClass: 'fa-solid fa-list-check',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'homework checker tracker complete incomplete कॉपी चेक होमवर्क चेकर',
  },
  {
    id: 'submissions',
    category: 'daily',
    titleEn: 'Sent Homework',
    titleHi: 'भेजे गए होमवर्क',
    subtitleEn: 'View list of sent homework',
    subtitleHi: 'पहले भेजे गए होमवर्क की सूची',
    iconClass: 'fa-solid fa-clock-rotate-left',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-800',
    keywords: 'recent submissions homework history भेजे गए हाल के होमवर्क',
  },
  {
    id: 'student_attendance',
    category: 'daily',
    titleEn: 'Daily Attendance',
    titleHi: 'दैनिक हाजिरी',
    subtitleEn: 'Class attendance register & QR scan',
    subtitleHi: 'क्लास हाजिरी रजिस्टर व QR स्कैन',
    iconClass: 'fa-solid fa-calendar-check',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'student attendance register qr present absent हाजिरी उपस्थिति',
  },
  {
    id: 'behavior',
    category: 'daily',
    titleEn: 'Conduct & Hygiene',
    titleHi: 'आचरण व स्वच्छता',
    subtitleEn: 'Uniform, hygiene, discipline & remarks',
    subtitleHi: 'ड्रेस, नाखून, स्वच्छता व टिप्पणी',
    iconClass: 'fa-solid fa-star',
    accentBg: 'bg-purple-50',
    accentText: 'text-purple-800',
    keywords: 'student behavior conduct discipline uniform hygiene आचरण अनुशासन स्वच्छता',
  },
  {
    id: 'timetable',
    category: 'daily',
    titleEn: 'My Timetable',
    titleHi: 'मेरा टाइमटेबल',
    subtitleEn: 'View daily periods & class schedule',
    subtitleHi: 'आज के व पूरे सप्ताह के पीरियड देखें',
    iconClass: 'fa-solid fa-calendar-week',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-800',
    keywords: 'timetable period schedule workload free teacher टाइमटेबल पीरियड',
  },
  {
    id: 'seating_plan',
    category: 'exams',
    titleEn: 'Seating Plan',
    titleHi: 'सीटिंग प्लान',
    subtitleEn: 'Exam room duty & seating chart',
    subtitleHi: 'एग्जाम रूम ड्यूटी व सीटिंग चार्ट',
    iconClass: 'fa-solid fa-chair',
    accentBg: 'bg-blue-50',
    accentText: 'text-blue-900',
    keywords: 'exam room seating plan duty invigilator सीटिंग प्लान रूम ड्यूटी',
  },
  {
    id: 'report_card',
    category: 'exams',
    titleEn: 'Marks & Report Card',
    titleHi: 'अंक व रिपोर्ट कार्ड',
    subtitleEn: 'Enter exam marks & report cards',
    subtitleHi: 'तिमाही, छमाही व सालाना अंक दर्ज करें',
    iconClass: 'fa-solid fa-graduation-cap',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-900',
    keywords: 'exam marks report card marksheet परीक्षा अंक रिपोर्ट कार्ड',
  },
  {
    id: 'weekly_tests',
    category: 'exams',
    titleEn: 'Weekly Tests',
    titleHi: 'साप्ताहिक टेस्ट',
    subtitleEn: 'Weekly test schedule & marks',
    subtitleHi: 'साप्ताहिक टेस्ट शेड्यूल व अंक',
    iconClass: 'fa-solid fa-file-pen',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'weekly subject test marks वीकली टेस्ट साप्ताहिक',
  },
  {
    id: 'student_progress',
    category: 'exams',
    titleEn: 'Student Progress',
    titleHi: 'छात्र प्रगति',
    subtitleEn: 'Skill levels, review & action plan',
    subtitleHi: 'छात्र कौशल स्तर व प्रगति योजना',
    iconClass: 'fa-solid fa-chart-line',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'student progress fln 90 day baseline reading writing maths समूह प्रगति कौशल',
  },
  {
    id: 'syllabus',
    category: 'exams',
    titleEn: 'Syllabus Tracker',
    titleHi: 'सिलेबस ट्रैकर',
    subtitleEn: 'Chapter progress & teaching plan',
    subtitleHi: 'अध्याय प्रगति व शिक्षण योजना',
    iconClass: 'fa-solid fa-book-open-reader',
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-800',
    keywords: 'syllabus tracker chapters सिलेबस अध्याय',
  },
  {
    id: 'performance',
    category: 'exams',
    titleEn: 'My Score',
    titleHi: 'मेरा स्कोर',
    subtitleEn: 'Teacher score & leaderboard rank',
    subtitleHi: 'मेरा स्कोर व लीडरबोर्ड रैंक',
    iconClass: 'fa-solid fa-trophy',
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-700',
    keywords: 'teacher leaderboard score rank performance लीडरबोर्ड स्कोर',
  },
  {
    id: 'notices',
    category: 'school',
    titleEn: 'Notices & Holidays',
    titleHi: 'स्कूल सूचना व छुट्टियाँ',
    subtitleEn: 'School circulars & holiday updates',
    subtitleHi: 'विद्यालय सूचना व अवकाश अपडेट',
    iconClass: 'fa-solid fa-bullhorn',
    accentBg: 'bg-orange-50',
    accentText: 'text-orange-800',
    keywords: 'notices holiday announcement सूचना अवकाश छुट्टी',
  },
  {
    id: 'gate_pass',
    category: 'school',
    titleEn: 'Gate Pass & OTP',
    titleHi: 'गेट पास व OTP',
    subtitleEn: 'Early pickup approval & OTP check',
    subtitleHi: 'जल्दी छुट्टी स्वीकृति व OTP जांच',
    iconClass: 'fa-solid fa-shield-halved',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'gate pass otp verify early exit qr सुरक्षा गेट पास',
  },
  {
    id: 'ptm',
    category: 'school',
    titleEn: 'PTM Desk',
    titleHi: 'PTM बैठक डेस्क',
    subtitleEn: 'Parent attendance, notes & follow-up',
    subtitleHi: 'अभिभावक उपस्थिति, 1-लाइन नोट्स व फॉलो-अप',
    iconClass: 'fa-solid fa-handshake',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-800',
    keywords: 'ptm parent teacher meeting rsvp पीटीएम बैठक',
  },
  {
    id: 'fee_recovery',
    category: 'school',
    titleEn: 'Fee Follow-up',
    titleHi: 'फ़ीस फॉलो-अप',
    subtitleEn: 'Due fees calls & parent follow-ups',
    subtitleHi: 'बकाया कॉल, WhatsApp व फॉलो-अप',
    iconClass: 'fa-solid fa-hand-holding-dollar',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'fee recovery dues call whatsapp follow up fees बकाया वसूली फीस फॉलोअप',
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
  const navRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const lastNonHomeTabRef = useRef<TeacherTabId | null>(null);
  const [lastNonHomeTab, setLastNonHomeTab] = useState<TeacherTabId | null>(() => {
    try {
      const saved = window.sessionStorage.getItem('erp_last_menu_teacher');
      return saved && saved !== 'home' ? (saved as TeacherTabId) : null;
    } catch {
      return null;
    }
  });
  lastNonHomeTabRef.current = lastNonHomeTab;

  useEffect(() => {
    if (activeTab && activeTab !== 'home') {
      lastNonHomeTabRef.current = activeTab;
      setLastNonHomeTab(activeTab);
      try {
        window.sessionStorage.setItem('erp_last_menu_teacher', activeTab);
      } catch {}
    }
  }, [activeTab]);

  useEffect(() => {
    if (!isOpen) {
      setSearchTerm('');
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    const scrollToTarget = () => {
      const navEl = navRef.current;
      if (!navEl) return;
      const targetEl =
        activeTab !== 'home'
          ? (navEl.querySelector('[data-active-menu="true"]') as HTMLElement | null)
          : (navEl.querySelector('[data-last-menu="true"]') as HTMLElement | null) ||
            (navEl.querySelector('[data-active-menu="true"]') as HTMLElement | null);
      if (!targetEl) return;
      const navRect = navEl.getBoundingClientRect();
      const elRect = targetEl.getBoundingClientRect();
      if (navRect.height <= 0) return;
      const nextTop =
        navEl.scrollTop + (elRect.top - navRect.top) - navEl.clientHeight / 2 + elRect.height / 2;
      navEl.scrollTop = Math.max(0, nextTop);
    };
    scrollToTarget();
    const raf = window.requestAnimationFrame(scrollToTarget);
    const t1 = window.setTimeout(scrollToTarget, 220);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t1);
    };
  }, [isOpen, activeTab, lastNonHomeTab]);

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
        return isEn ? 'Progress' : 'प्रगति';
      case 'performance':
        return isEn ? 'Rank' : 'रैंक';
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

  const enabledItems = useMemo(() => {
    return TEACHER_MENU_ITEMS.filter((item) => {
      if (item.id === 'fee_recovery' && !canAccessFeeRecovery) return false;
      const reqMod = getRequiredModuleForTeacherTab(item.id);
      return isModuleEnabled(license, reqMod);
    });
  }, [canAccessFeeRecovery, license]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return enabledItems;
    return enabledItems.filter(
      (item) =>
        item.titleHi.toLowerCase().includes(q) ||
        item.titleEn.toLowerCase().includes(q) ||
        item.subtitleEn.toLowerCase().includes(q) ||
        item.subtitleHi.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
    );
  }, [searchTerm, enabledItems]);

  const groupedNavEntries = useMemo(() => {
    const isEn = currentLang === 'en';
    const hasTab = (id: TeacherMenuItemMeta['id']) => enabledItems.some((item) => item.id === id);

    const entries: Array<{
      key: string;
      targetTab: Exclude<TeacherTabId, 'home'>;
      groupKey?: TeacherGroupKey;
      title: string;
      subtitle: string;
      iconClass: string;
      accentBg: string;
      accentText: string;
      badge: string;
      isHighlightBadge?: boolean;
    }> = [];

    if (hasTab('assignments')) {
      const pending = counts.pendingAssignmentsCount || 0;
      entries.push({
        key: 'assignments',
        targetTab: 'assignments',
        title: isEn ? 'My Tasks' : 'मैनेजर के कार्य',
        subtitle: isEn ? 'Tasks given by manager' : 'मैनेजर द्वारा सौंपे गए कार्य',
        iconClass: 'fa-solid fa-thumbtack',
        accentBg: 'bg-rose-50',
        accentText: 'text-rose-700',
        badge: pending > 0 ? (isEn ? `${pending} Due` : `${pending} बाकी`) : '',
        isHighlightBadge: pending > 0,
      });
    }

    if (hasTab('staff_attendance')) {
      entries.push({
        key: 'staff_attendance',
        targetTab: 'staff_attendance',
        title: isEn ? 'My Attendance' : 'मेरी हाजिरी',
        subtitle: isEn ? 'QR check-in, out & QR poster' : 'QR चेक-इन, आउट व QR पोस्टर',
        iconClass: 'fa-solid fa-id-card-clip',
        accentBg: 'bg-emerald-50',
        accentText: 'text-emerald-800',
        badge: counts.staffPresent ? (isEn ? 'Done' : 'लगी') : (isEn ? 'Due' : 'बाकी'),
      });
    }

    const attSubs = getEnabledSubTabsForGroup('attendance_group', license, canAccessFeeRecovery);
    if (attSubs.length > 0) {
      entries.push({
        key: 'attendance_group',
        groupKey: 'attendance_group',
        targetTab: attSubs[0].id,
        title: isEn ? 'Class Attendance & Conduct' : 'क्लास हाजिरी व आचरण',
        subtitle: attSubs.map((s) => (isEn ? s.labelEn : s.labelHi)).join(' · '),
        iconClass: 'fa-solid fa-calendar-check',
        accentBg: 'bg-emerald-50',
        accentText: 'text-emerald-800',
        badge:
          counts.studentAttendanceCount && counts.studentAttendanceCount > 0
            ? isEn
              ? `${counts.studentAttendanceCount} Today`
              : `आज ${counts.studentAttendanceCount}`
            : '',
      });
    }

    const hwSubs = getEnabledSubTabsForGroup('homework_group', license, canAccessFeeRecovery);
    if (hwSubs.length > 0) {
      entries.push({
        key: 'homework_group',
        groupKey: 'homework_group',
        targetTab: hwSubs[0].id,
        title: isEn ? 'Homework' : 'होमवर्क',
        subtitle: hwSubs.map((s) => (isEn ? s.labelEn : s.labelHi)).join(' · '),
        iconClass: 'fa-solid fa-book',
        accentBg: 'bg-blue-50',
        accentText: 'text-blue-900',
        badge: counts.homeworkCount > 0 ? `${counts.homeworkCount}` : '',
      });
    }

    if (hasTab('timetable')) {
      entries.push({
        key: 'timetable',
        targetTab: 'timetable',
        title: isEn ? 'My Timetable' : 'मेरा टाइमटेबल',
        subtitle: isEn ? 'Daily periods & weekly view' : 'रोज़ के व साप्ताहिक पीरियड',
        iconClass: 'fa-solid fa-calendar-week',
        accentBg: 'bg-indigo-50',
        accentText: 'text-indigo-800',
        badge: isEn ? 'Mon–Sat' : 'सोम–शनि',
      });
    }

    const examSubs = getEnabledSubTabsForGroup('exams_group', license, canAccessFeeRecovery);
    if (examSubs.length > 0) {
      entries.push({
        key: 'exams_group',
        groupKey: 'exams_group',
        targetTab: examSubs[0].id,
        title: isEn ? 'Exams & Academics' : 'परीक्षा व पढ़ाई',
        subtitle: isEn
          ? 'Marks, tests, seating, progress & syllabus'
          : 'अंक, टेस्ट, सीटिंग, प्रगति व सिलेबस',
        iconClass: 'fa-solid fa-graduation-cap',
        accentBg: 'bg-indigo-50',
        accentText: 'text-indigo-900',
        badge: counts.assignedRoomsLabel || '',
      });
    }

    const schoolSubs = getEnabledSubTabsForGroup('school_group', license, canAccessFeeRecovery);
    if (schoolSubs.length > 0) {
      const gp = counts.gatePassPending || 0;
      entries.push({
        key: 'school_group',
        groupKey: 'school_group',
        targetTab: schoolSubs[0].id,
        title: isEn ? 'School Info & Actions' : 'स्कूल सूचना व कार्य',
        subtitle: schoolSubs.map((s) => (isEn ? s.labelEn : s.labelHi)).join(' · '),
        iconClass: 'fa-solid fa-bullhorn',
        accentBg: 'bg-orange-50',
        accentText: 'text-orange-800',
        badge:
          gp > 0
            ? isEn
              ? `${gp} Gate`
              : `${gp} गेट`
            : counts.noticesCount > 0
            ? `${counts.noticesCount}`
            : '',
      });
    }

    return entries;
  }, [currentLang, enabledItems, counts, license, canAccessFeeRecovery]);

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
        <nav ref={navRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-4">
          <div>
            <button
              type="button"
              id="teacher-menu-item-home"
              data-active-menu={activeTab === 'home' ? 'true' : undefined}
              aria-current={activeTab === 'home' ? 'page' : undefined}
              onClick={() => handleChoose('home')}
              className={`w-full min-h-[48px] px-3 py-2.5 rounded-xl border text-left transition-colors flex items-center justify-between gap-2.5 cursor-pointer ${
                activeTab === 'home'
                  ? 'bg-[#0c2340] border-[#0c2340] text-white shadow-sm ring-2 ring-amber-300/80'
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
                    {currentLang === 'en' ? 'Home' : 'होम'}
                  </div>
                  <div
                    className={`text-[11px] truncate ${
                      activeTab === 'home' ? 'text-blue-100' : 'text-slate-600'
                    }`}
                  >
                    {currentLang === 'en' ? "Today's summary & quick actions" : 'आज क्या करना है?'}
                  </div>
                </div>
              </div>
              <span
                className={`text-[11px] font-bold whitespace-nowrap shrink-0 tabular-nums ${
                  activeTab === 'home' ? 'text-amber-300' : 'text-amber-900'
                }`}
              >
                {currentLang === 'en' ? 'Today' : 'आज'}
              </span>
            </button>
          </div>

          {searchTerm.trim() ? (
            filteredItems.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-slate-500">
                <p className="font-bold text-slate-700">
                  {currentLang === 'en' ? 'No feature found' : 'कोई सुविधा नहीं मिली'}
                </p>
                <p className="mt-1">
                  {currentLang === 'en' ? 'Please try another keyword.' : 'कृपया दूसरा शब्द लिखें।'}
                </p>
              </div>
            ) : (
              <div className="space-y-1 pt-2 border-t border-slate-100">
                <div className="px-2 text-[11px] font-bold text-slate-500">
                  {currentLang === 'en' ? 'Search Results' : 'खोज परिणाम'}
                </div>
                {filteredItems.map((item) => {
                  const isActive = activeTab === item.id;
                  const badge = getBadgeLabel(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      id={`teacher-menu-item-${item.id}`}
                      data-active-menu={isActive ? 'true' : undefined}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => handleChoose(item.id)}
                      className={`w-full min-h-[46px] px-3 py-2 rounded-xl border text-left transition-colors flex items-center justify-between gap-2.5 cursor-pointer ${
                        isActive
                          ? 'bg-[#0c2340] border-[#0c2340] text-white shadow-xs ring-2 ring-amber-300/80'
                          : 'bg-white hover:bg-slate-50 border-transparent hover:border-slate-200 text-slate-900'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-8 h-8 rounded-lg flex items-center justify-center text-sm shrink-0 ${
                            isActive ? 'bg-white/15 text-amber-300' : `${item.accentBg} ${item.accentText}`
                          }`}
                        >
                          <i className={item.iconClass} aria-hidden="true"></i>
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
                      {badge && (
                        <span
                          className={`text-[11px] font-bold whitespace-nowrap shrink-0 tabular-nums ${
                            isActive ? 'text-amber-300' : 'text-slate-600'
                          }`}
                        >
                          {badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )
          ) : (
            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              {groupedNavEntries.map((entry) => {
                const activeGroup = getTeacherGroupForTab(activeTab);
                const lastGroup = lastNonHomeTab ? getTeacherGroupForTab(lastNonHomeTab) : null;
                const isActive = entry.groupKey
                  ? activeGroup === entry.groupKey
                  : activeTab === entry.targetTab;
                const isLastVisited =
                  activeTab === 'home' &&
                  Boolean(lastNonHomeTab) &&
                  (entry.groupKey
                    ? lastGroup === entry.groupKey
                    : lastNonHomeTab === entry.targetTab);
                return (
                  <button
                    key={entry.key}
                    type="button"
                    id={`teacher-menu-group-${entry.key}`}
                    data-active-menu={isActive ? 'true' : undefined}
                    data-last-menu={isLastVisited ? 'true' : undefined}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => handleChoose(entry.targetTab)}
                    className={`w-full min-h-[50px] px-3 py-2.5 rounded-xl border text-left transition-colors flex items-center justify-between gap-2.5 cursor-pointer ${
                      isActive
                        ? 'bg-[#0c2340] border-[#0c2340] text-white shadow-xs ring-2 ring-amber-300/80'
                        : isLastVisited
                        ? 'bg-amber-50/90 border-amber-300 text-slate-900 ring-2 ring-amber-300/70'
                        : 'bg-white hover:bg-slate-50 border-slate-100 hover:border-slate-200 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-9 h-9 rounded-lg flex items-center justify-center text-sm shrink-0 ${
                          isActive ? 'bg-white/15 text-amber-300' : `${entry.accentBg} ${entry.accentText}`
                        }`}
                      >
                        <i className={entry.iconClass} aria-hidden="true"></i>
                      </span>
                      <div className="min-w-0">
                        <div className="font-bold text-xs sm:text-[13px] truncate">
                          {entry.title}
                        </div>
                        <div
                          className={`text-[11px] truncate ${
                            isActive ? 'text-blue-100' : 'text-slate-500'
                          }`}
                        >
                          {entry.subtitle}
                        </div>
                      </div>
                    </div>
                    {entry.badge && (
                      <span
                        className={`text-[11px] font-bold whitespace-nowrap shrink-0 tabular-nums ${
                          isActive
                            ? 'text-amber-300'
                            : entry.isHighlightBadge
                            ? 'text-rose-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {entry.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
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
              className="min-h-[42px] px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <i className="fa-solid fa-qrcode text-xs" aria-hidden="true"></i>
              <span>{currentLang === 'en' ? 'Find Student' : 'छात्र खोजें'}</span>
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
