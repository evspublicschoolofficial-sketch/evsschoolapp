import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { isOwnerToolsEnabled } from '../config/schoolConfig';
import { useLanguage } from '../contexts/LanguageContext';
import {
  getRequiredModuleForManagerTab,
  isModuleEnabled,
  type SchoolLicenseState,
} from '../config/licenseConfig';

export type ManagerTabId =
  | 'home'
  | 'students'
  | 'homework'
  | 'behavior'
  | 'teacherPerformance'
  | 'student_progress'
  | 'reportCards'
  | 'hallPass'
  | 'academics'
  | 'teacherAssignments'
  | 'fees'
  | 'autoTransport'
  | 'users'
  | 'staffAttendance'
  | 'attendance'
  | 'vanTracking'
  | 'notices'
  | 'gatePass'
  | 'parentReviews'
  | 'ptm';

export interface ManagerMenuItemMeta {
  id: Exclude<ManagerTabId, 'home'>;
  category: 'academics' | 'finance' | 'staff' | 'operations';
  title: string;
  titleEn: string;
  subtitle: string;
  subtitleEn: string;
  iconClass: string;
  accentBg: string;
  accentText: string;
  keywords: string;
}

export const MANAGER_MENU_CATEGORIES: Array<{
  key: ManagerMenuItemMeta['category'];
  label: string;
  labelEn: string;
}> = [
  { key: 'academics', label: '1. छात्र एवं शिक्षण', labelEn: '1. Students & Academics' },
  { key: 'finance', label: '2. शुल्क व वित्तीय प्रबंधन', labelEn: '2. Fees & Finance' },
  { key: 'staff', label: '3. स्टाफ व उपस्थिति', labelEn: '3. Staff & Attendance' },
  { key: 'operations', label: '4. परिवहन, सूचना व प्रचार', labelEn: '4. Transport, Notices & Growth' },
];

export const MANAGER_MENU_ITEMS: ManagerMenuItemMeta[] = [
  {
    id: 'students',
    category: 'academics',
    title: 'सभी छात्र रिकॉर्ड्स',
    titleEn: 'All Students Records',
    subtitle: 'छात्र प्रोफाइल, क्लास व डायरेक्टरी',
    subtitleEn: 'Student profiles, classes & directory',
    iconClass: 'fa-solid fa-users',
    accentBg: 'bg-blue-50',
    accentText: 'text-blue-900',
    keywords: 'students records directory class admission छात्र रिकॉर्ड',
  },
  {
    id: 'homework',
    category: 'academics',
    title: 'होमवर्क सबमिशन',
    titleEn: 'Homework Submissions',
    subtitle: 'गृहकार्य, डायरी व चेकिंग फोटो',
    subtitleEn: 'Daily homework, diary & photo logs',
    iconClass: 'fa-solid fa-book-open',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-800',
    keywords: 'homework diary submissions गृहकार्य',
  },
  {
    id: 'behavior',
    category: 'academics',
    title: 'छात्र आचरण व अनुशासन',
    titleEn: 'Student Behavior & Conduct',
    subtitle: 'वर्दी, नाखून, स्वच्छता व विशेष रिमार्क',
    subtitleEn: 'Uniform, hygiene, discipline & remarks',
    iconClass: 'fa-solid fa-star',
    accentBg: 'bg-purple-50',
    accentText: 'text-purple-800',
    keywords: 'behavior uniform hygiene discipline व्यवहार अनुशासन स्वच्छता',
  },
  {
    id: 'attendance',
    category: 'academics',
    title: 'छात्र हाजिरी व अनुपस्थित अलर्ट',
    titleEn: 'Student Attendance & Alerts',
    subtitle: 'क्लास रजिस्टर (P/A), QR स्कैन, कैलेंडर व WhatsApp',
    subtitleEn: 'Class register, QR scan & absent WhatsApp',
    iconClass: 'fa-solid fa-calendar-check',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'attendance absent alert qr calendar whatsapp उपस्थिति अनुपस्थित अलर्ट हाजिरी',
  },
  {
    id: 'teacherPerformance',
    category: 'academics',
    title: 'शिक्षक लीडरबोर्ड',
    titleEn: 'Teacher Leaderboard',
    subtitle: 'सिलेबस प्लानर व सर्वश्रेष्ठ शिक्षक रैंकिंग',
    subtitleEn: 'Syllabus planner & 100-pt teacher score',
    iconClass: 'fa-solid fa-trophy',
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-700',
    keywords: 'teacher leaderboard performance syllabus points शिक्षक लीडरबोर्ड',
  },
  {
    id: 'student_progress',
    category: 'academics',
    title: 'विद्यार्थी प्रगति (FLN 90-दिन)',
    titleEn: 'Student Progress (FLN 90-Day)',
    subtitle: 'पढ़ना-लिखना-गणित स्तर, 15-दिन समीक्षा व जांच',
    subtitleEn: 'Reading-writing-maths levels & 15-day checks',
    iconClass: 'fa-solid fa-chart-line',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'student progress fln 90 day baseline reading writing maths spot check प्रगति कौशल',
  },
  {
    id: 'reportCards',
    category: 'academics',
    title: 'मार्कशीट व रिपोर्ट कार्ड',
    titleEn: 'Report Cards & Marksheets',
    subtitle: 'तिमाही, छमाही व वार्षिक अंक और PDF',
    subtitleEn: 'Term-wise marksheets, ranks & PDF export',
    iconClass: 'fa-solid fa-graduation-cap',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-900',
    keywords: 'report cards marksheet exam marks pdf मार्कशीट रिपोर्ट कार्ड',
  },
  {
    id: 'hallPass',
    category: 'academics',
    title: 'परीक्षा हॉल पास व सीटिंग प्लान',
    titleEn: 'Exam Hall Pass & Seating Plan',
    subtitle: '9 पास प्रति पेज · परीक्षा समय-सारणी · 6-रूम सीटिंग',
    subtitleEn: '9 passes/page · Datesheet · 6-room seating',
    iconClass: 'fa-solid fa-ticket',
    accentBg: 'bg-blue-50',
    accentText: 'text-blue-900',
    keywords: 'hall pass admit card datesheet seating plan room हॉल पास सीटिंग प्लान परीक्षा',
  },
  {
    id: 'academics',
    category: 'academics',
    title: 'शैक्षणिक प्रबंधन व टाइमटेबल',
    titleEn: 'Academics & Master Timetable',
    subtitle: 'सत्र, सेक्शन, पीरियड, टाइमटेबल व प्रमोशन',
    subtitleEn: 'Sessions, sections, timetable & promotions',
    iconClass: 'fa-solid fa-calendar-week',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-800',
    keywords: 'academics timetable session section subject period promote टाइमटेबल सेक्शन प्रमोशन',
  },
  {
    id: 'teacherAssignments',
    category: 'academics',
    title: 'टीचर असाइनमेंट',
    titleEn: 'Teacher Assignments & Tasks',
    subtitle: 'शिक्षकों को कार्य भेजें व लाइव प्रगति देखें',
    subtitleEn: 'Assign tasks to teachers & track progress',
    iconClass: 'fa-solid fa-thumbtack',
    accentBg: 'bg-rose-50',
    accentText: 'text-rose-700',
    keywords: 'teacher assignments tasks assign deadline timetable marks कार्य असाइनमेंट',
  },
  {
    id: 'fees',
    category: 'finance',
    title: 'फीस संग्रह व अकाउंट्स',
    titleEn: 'Fee Collection & Accounts',
    subtitle: 'शुल्क संग्रह, बकाया व रसीदें',
    subtitleEn: 'Fee collection, pending dues & receipts',
    iconClass: 'fa-solid fa-file-invoice-dollar',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'fee collection accounts receipt pending dues फीस शुल्क रसीद',
  },
  {
    id: 'autoTransport',
    category: 'finance',
    title: 'ऑटो व रूट फीस',
    titleEn: 'Transport & Route Fees',
    subtitle: 'वाहन किराया, रूट व स्टॉपेज प्रबंधन',
    subtitleEn: 'Van fares, routes & stop management',
    iconClass: 'fa-solid fa-route',
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-800',
    keywords: 'auto transport route fee van village ऑटो रूट फीस',
  },
  {
    id: 'users',
    category: 'staff',
    title: 'स्टाफ व यूजर खाते',
    titleEn: 'Staff & Users Directory',
    subtitle: 'शिक्षक व कर्मचारी यूजर आईडी',
    subtitleEn: 'Teachers, principals & staff login IDs',
    iconClass: 'fa-solid fa-id-card-clip',
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-900',
    keywords: 'staff users teachers login password id स्टाफ यूजर',
  },
  {
    id: 'staffAttendance',
    category: 'staff',
    title: 'स्टाफ उपस्थिति व पेरोल',
    titleEn: 'Staff Attendance & Payroll',
    subtitle: 'शिक्षक व स्टाफ दैनिक हाजिरी रजिस्टर',
    subtitleEn: 'Geofence QR check-in & monthly payroll',
    iconClass: 'fa-solid fa-clipboard-user',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'staff attendance register teachers हाजिरी स्टाफ उपस्थिति',
  },
  {
    id: 'vanTracking',
    category: 'operations',
    title: 'वैन लाइव ट्रैकिंग',
    titleEn: 'Live Van GPS Tracking',
    subtitle: 'GPS लाइव लोकेशन व स्टॉपेज दूरी',
    subtitleEn: 'Real-time van GPS location & stop ETA',
    iconClass: 'fa-solid fa-van-shuttle',
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-800',
    keywords: 'van gps live tracking driver location वैन ट्रैकिंग',
  },
  {
    id: 'notices',
    category: 'operations',
    title: 'सूचना पट्ट व अवकाश',
    titleEn: 'Notice Board & Holidays',
    subtitle: 'विद्यालय परिपत्र व आधिकारिक घोषणाएं',
    subtitleEn: 'School circulars, holidays & announcements',
    iconClass: 'fa-solid fa-bullhorn',
    accentBg: 'bg-orange-50',
    accentText: 'text-orange-800',
    keywords: 'notices holiday announcement siren सूचना अवकाश',
  },
  {
    id: 'gatePass',
    category: 'operations',
    title: 'गेट पास व हाइब्रिड OTP',
    titleEn: 'Gate Pass & Hybrid OTP',
    subtitle: 'जल्दी छुट्टी, गार्ड पोर्टल, फ्री व SMS OTP सेटअप',
    subtitleEn: 'Early pickup, guard portal, free & SMS OTP settings',
    iconClass: 'fa-solid fa-shield-halved',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    keywords: 'gate pass otp guard security exit early pickup qr सुरक्षा गेट पास गार्ड',
  },
  {
    id: 'parentReviews',
    category: 'operations',
    title: 'पैरेंट रिव्यू व मार्केटिंग पोस्टर',
    titleEn: 'Parent Reviews & Posters',
    subtitle: 'अभिभावक समीक्षा संग्रह व 1-क्लिक एडमिशन पोस्टर',
    subtitleEn: 'Parent feedback & 1-click admission posters',
    iconClass: 'fa-solid fa-star',
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-800',
    keywords: 'parent reviews marketing poster admission रिव्यू पोस्टर',
  },
  {
    id: 'ptm',
    category: 'operations',
    title: 'PTM बैठक प्रबंधन',
    titleEn: 'PTM Management',
    subtitle: 'PTM शेड्यूल, RSVP, उपस्थिति व फ़ीडबैक रजिस्टर',
    subtitleEn: 'Schedule PTMs, track RSVP, attendance & notes',
    iconClass: 'fa-solid fa-handshake',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-800',
    keywords: 'ptm parent teacher meeting rsvp पीटीएम बैठक अभिभावक',
  },
];

interface ManagerLeftSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: ManagerTabId;
  onSelectTab: (tab: ManagerTabId) => void;
  managerName: string;
  onOpenQrAttendance?: () => void;
  onOpenQrSearch?: () => void;
  onOpenSheetSync: () => void;
  onOpenParentAppQr?: () => void;
  onOpenSchoolProfile?: () => void;
  license?: SchoolLicenseState;
  counts: {
    students: number;
    homework: number;
    behavior: number;
    fees: number;
    users: number;
    notices: number;
    parentReviews: number;
    reportCardsPending: number;
    academicsPendingProposals?: number;
    teacherAssignmentsSubmitted?: number;
    gatePassPending?: number;
  };
}

export const ManagerLeftSidebar: React.FC<ManagerLeftSidebarProps> = ({
  isOpen,
  onClose,
  activeTab,
  onSelectTab,
  managerName,
  onOpenSheetSync,
  onOpenParentAppQr,
  onOpenSchoolProfile,
  license,
  counts,
}) => {
  const schoolCfg = useSchoolConfig();
  const ownerTools = isOwnerToolsEnabled(schoolCfg);
  const { isEn, bi } = useLanguage();
  const [searchTerm, setSearchTerm] = useState('');
  const navRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const lastNonHomeTabRef = useRef<ManagerTabId | null>(null);
  const [lastNonHomeTab, setLastNonHomeTab] = useState<ManagerTabId | null>(() => {
    try {
      const saved = window.sessionStorage.getItem('erp_last_menu_manager');
      return saved && saved !== 'home' ? (saved as ManagerTabId) : null;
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
        window.sessionStorage.setItem('erp_last_menu_manager', activeTab);
      } catch {}
    }
  }, [activeTab]);

  // Escape key handler (stable listener, never cancels scroll)
  useEffect(() => {
    if (!isOpen) {
      setSearchTerm('');
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  // Deterministic direct nav.scrollTop positioning — never cancelled by parent re-renders
  useLayoutEffect(() => {
    if (!isOpen) return;
    const scrollToTarget = () => {
      const navEl = navRef.current;
      if (!navEl) return;
      const targetKey = activeTab !== 'home' ? activeTab : lastNonHomeTabRef.current || 'home';
      const activeEl =
        (navEl.querySelector(`[id="manager-menu-item-${targetKey}"]`) as HTMLElement | null) ||
        (navEl.querySelector('[data-active-menu="true"]') as HTMLElement | null) ||
        (navEl.querySelector('[data-last-menu="true"]') as HTMLElement | null);
      if (!activeEl) return;
      const navRect = navEl.getBoundingClientRect();
      const elRect = activeEl.getBoundingClientRect();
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
  }, [isOpen, activeTab]);

  const getBadgeLabel = (id: ManagerMenuItemMeta['id']): string => {
    switch (id) {
      case 'students':
        return `${counts.students}`;
      case 'homework':
        return `${counts.homework}`;
      case 'behavior':
        return `${counts.behavior}`;
      case 'fees':
        return `${counts.fees}`;
      case 'users':
        return `${counts.users}`;
      case 'staffAttendance':
        return isEn ? 'Live' : 'लाइव';
      case 'vanTracking':
        return 'GPS';
      case 'attendance':
        return isEn ? 'QR + Alert' : 'QR + अलर्ट';
      case 'notices':
        return `${counts.notices}`;
      case 'autoTransport':
        return isEn ? 'Routes' : 'रूट्स';
      case 'teacherPerformance':
        return isEn ? '100 Pts' : '100 अंक';
      case 'student_progress':
        return isEn ? 'FLN 90d' : 'FLN 90 दिन';
      case 'reportCards':
        return counts.reportCardsPending > 0
          ? isEn
            ? `${counts.reportCardsPending} Pending`
            : `${counts.reportCardsPending} बाकी`
          : 'PDF';
      case 'hallPass':
        return '9/A4';
      case 'academics':
        return (counts.academicsPendingProposals || 0) > 0
          ? isEn
            ? `${counts.academicsPendingProposals} Pending`
            : `${counts.academicsPendingProposals} बाकी`
          : 'ERP';
      case 'teacherAssignments':
        return (counts.teacherAssignmentsSubmitted || 0) > 0
          ? isEn
            ? `${counts.teacherAssignmentsSubmitted} Review`
            : `${counts.teacherAssignmentsSubmitted} समीक्षा`
          : isEn
          ? 'Assign'
          : 'सौंपें';
      case 'parentReviews':
        return `${counts.parentReviews}`;
      case 'gatePass':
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
    const q = searchTerm.trim().toLowerCase();
    if (!q) return MANAGER_MENU_ITEMS;
    return MANAGER_MENU_ITEMS.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.titleEn.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.subtitleEn.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
    );
  }, [searchTerm]);

  const handleChooseTab = (tab: ManagerTabId) => {
    onSelectTab(tab);
    onClose();
  };

  return (
    <>
      {/* Flush Left-Wall Slide-Out Navigation Drawer */}
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={bi('Admin Menu', 'प्रबंधन मेन्यू सूची')}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="no-print fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-[2px] flex justify-start animate-fadeIn"
        >
          <aside className="w-[300px] sm:w-[328px] max-w-[88vw] h-full bg-white border-r border-slate-200/90 shadow-[20px_0_50px_-15px_rgba(15,23,42,0.2)] flex flex-col animate-slide-in-left">
            {/* Drawer Header */}
            <div className="bg-gradient-to-r from-[#1e3a8a] via-[#312e81] to-[#4338ca] px-4 py-3.5 text-white flex items-center justify-between gap-3 border-b-4 border-[#fbbf24] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#fbbf24] to-[#f97316] text-[#0f172a] flex items-center justify-center font-black text-sm shadow-sm shrink-0">
                  <i className="fa-solid fa-layer-group" aria-hidden="true"></i>
                </span>
                <div className="min-w-0">
                  <h2 className="font-extrabold text-sm text-white truncate">
                    {bi('Admin Menu', 'प्रबंधन मेन्यू')}
                  </h2>
                  <p className="text-[11px] text-[#fde68a] font-medium truncate">
                    {managerName || bi('Admin', 'प्रबंधक')} · {schoolCfg.schoolDisplayName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={bi('Close menu', 'मेन्यू बंद करें')}
                className="w-10 h-10 rounded-xl bg-[#4f46e5] hover:bg-[#6366f1] text-white border border-[#818cf8] flex items-center justify-center font-bold cursor-pointer transition-colors shrink-0"
              >
                <i className="fa-solid fa-xmark text-base" aria-hidden="true"></i>
              </button>
            </div>

            {/* Quick Filter Search */}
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
                  placeholder={bi('Search module (e.g. Fees, Attendance)...', 'सुविधा खोजें (जैसे: फीस, हॉल पास)...')}
                  className="w-full pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none transition-all"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    aria-label={bi('Clear search', 'खोज साफ़ करें')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md text-slate-400 hover:text-slate-700 flex items-center justify-center cursor-pointer"
                  >
                    <i className="fa-solid fa-xmark text-xs" aria-hidden="true"></i>
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Vertical Menu List */}
            <nav ref={navRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-4">
              {/* Primary Home Entry */}
              <div>
                <button
                  type="button"
                  id="manager-menu-item-home"
                  data-active-menu={activeTab === 'home' ? 'true' : undefined}
                  aria-current={activeTab === 'home' ? 'page' : undefined}
                  onClick={() => handleChooseTab('home')}
                  className={`w-full min-h-[48px] px-3 py-2.5 rounded-xl border text-left transition-all flex items-center justify-between gap-2.5 cursor-pointer ${
                    activeTab === 'home'
                      ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm shadow-indigo-600/20 ring-2 ring-amber-300/80'
                      : 'bg-indigo-50/60 hover:bg-indigo-50 border-indigo-200/80 text-slate-900'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-9 h-9 rounded-lg flex items-center justify-center text-sm shrink-0 ${
                        activeTab === 'home'
                          ? 'bg-white/20 text-white'
                          : 'bg-indigo-100 text-indigo-700'
                      }`}
                    >
                      <i className="fa-solid fa-house" aria-hidden="true"></i>
                    </span>
                    <div className="min-w-0">
                      <div className="font-bold text-xs sm:text-[13px] truncate">
                        {bi('Home Page (Dashboard)', 'होम पेज')}
                      </div>
                      <div
                        className={`text-[11px] truncate ${
                          activeTab === 'home' ? 'text-indigo-100' : 'text-slate-600'
                        }`}
                      >
                        {bi('5 quick overview cards & stats', '5 मुख्य सारांश कार्ड व डैशबोर्ड')}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-bold whitespace-nowrap shrink-0 tabular-nums ${
                      activeTab === 'home' ? 'text-indigo-100' : 'text-indigo-700'
                    }`}
                  >
                    {bi('5 Cards', '5 कार्ड')}
                  </span>
                </button>
              </div>

              {/* Categorized Vertical Function List */}
              {filteredItems.length === 0 ? (
                <div className="py-8 px-4 text-center text-xs text-slate-500">
                  <p className="font-bold text-slate-700">{bi('No features found', 'कोई फंक्शन नहीं मिला')}</p>
                  <p className="mt-1">{bi('Please try another search term.', 'कृपया दूसरा शब्द लिखें या खोज साफ़ करें।')}</p>
                </div>
              ) : (
                MANAGER_MENU_CATEGORIES.map((category) => {
                  const items = filteredItems.filter((i) => i.category === category.key);
                  if (items.length === 0) return null;
                  return (
                    <div key={category.key} className="space-y-1.5 pt-2 border-t border-slate-100">
                      <div className="px-2 text-[11px] font-bold text-slate-500">
                        {isEn ? category.labelEn : category.label}
                      </div>
                      <div className="space-y-1">
                        {items.map((item) => {
                          const isActive = activeTab === item.id;
                          const isLastVisited = activeTab === 'home' && lastNonHomeTab === item.id;
                          const badgeLabel = getBadgeLabel(item.id);
                          const reqMod = getRequiredModuleForManagerTab(item.id);
                          const isLockedMod = !isModuleEnabled(license, reqMod);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              id={`manager-menu-item-${item.id}`}
                              data-active-menu={isActive ? 'true' : undefined}
                              data-last-menu={isLastVisited ? 'true' : undefined}
                              aria-current={isActive ? 'page' : undefined}
                              onClick={() => handleChooseTab(item.id)}
                              className={`w-full min-h-[46px] px-3 py-2 rounded-xl border text-left transition-all flex items-center justify-between gap-2.5 cursor-pointer ${
                                isActive
                                  ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm shadow-indigo-600/20 ring-2 ring-amber-300/80'
                                  : isLastVisited
                                  ? 'bg-amber-50/90 border-amber-300 text-slate-900 ring-2 ring-amber-300/70'
                                  : isLockedMod
                                  ? 'bg-slate-50/70 hover:bg-amber-50/50 border-transparent hover:border-amber-200 text-slate-600'
                                  : 'bg-white hover:bg-slate-50 border-transparent hover:border-slate-200/90 text-slate-900'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span
                                  className={`w-8 h-8 rounded-lg flex items-center justify-center text-sm shrink-0 ${
                                    isActive
                                      ? 'bg-white/20 text-white'
                                      : isLockedMod
                                      ? 'bg-slate-100 text-slate-500'
                                      : `${item.accentBg} ${item.accentText}`
                                  }`}
                                >
                                  <i className={isLockedMod ? 'fa-solid fa-lock' : item.iconClass} aria-hidden="true"></i>
                                </span>
                                <div className="min-w-0">
                                  <div className="font-semibold text-xs sm:text-[13px] truncate">
                                    {isEn ? item.titleEn : item.title}
                                  </div>
                                  <div
                                    className={`text-[11px] truncate ${
                                      isActive ? 'text-indigo-100' : 'text-slate-500'
                                    }`}
                                  >
                                    {isEn ? item.subtitleEn : item.subtitle}
                                  </div>
                                </div>
                              </div>
                              {isLockedMod ? (
                                <span className="text-[11px] font-bold text-amber-700 whitespace-nowrap shrink-0 flex items-center gap-1">
                                  <i className="fa-solid fa-lock text-[10px]" aria-hidden="true"></i>
                                  <span>Pro</span>
                                </span>
                              ) : (
                                badgeLabel && (
                                  <span
                                    className={`text-[11px] font-bold whitespace-nowrap shrink-0 tabular-nums ${
                                      isActive ? 'text-indigo-100' : 'text-slate-500'
                                    }`}
                                  >
                                    {badgeLabel}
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

            {/* Drawer Footer: Centralized School Profile, Sheet & Script Setup + Parent App QR */}
            <div className="p-3 bg-slate-50 border-t border-slate-200 space-y-2 shrink-0">
              {license && (
                <div className="px-1 flex items-center justify-between text-[11px] font-semibold text-slate-500 tabular-nums">
                  <span>
                    {bi('Plan:', 'प्लान:')} <strong className="text-slate-800">{license.plan}</strong> · ID: {license.schoolId}
                  </span>
                  {license.expiryDate && <span>{bi('Expires:', 'समाप्ति:')} {license.expiryDate}</span>}
                </div>
              )}
              {onOpenSchoolProfile && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSchoolProfile();
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#0c2340] text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-xs"
                  title={
                    ownerTools
                      ? bi('Edit school name, address, GPS & clone setup', 'स्कूल का नाम, पता, GPS व नए स्कूल के लिए Clone सेटअप खोलें')
                      : bi('Edit school name, address, phone & GPS', 'स्कूल का नाम, पता, फ़ोन व कैंपस GPS सेटअप खोलें')
                  }
                >
                  <i className="fa-solid fa-sliders" aria-hidden="true"></i>
                  <span>
                    {ownerTools
                      ? bi('Master School Settings & Clone', 'मास्टर स्कूल सेटिंग्स व क्लोन')
                      : bi('Master School Settings', 'मास्टर स्कूल सेटिंग्स')}
                  </span>
                </button>
              )}
              {onOpenParentAppQr && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenParentAppQr();
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-xs"
                  title={bi('Open Parent App QR & Notice Poster', 'नोटिस बोर्ड व PTM के लिए पैरेंट ऐप QR पोस्टर खोलें')}
                >
                  <i className="fa-solid fa-qrcode text-amber-400" aria-hidden="true"></i>
                  <span>{bi('Parent App QR & Poster', 'पैरेंट ऐप QR व नोटिस पोस्टर')}</span>
                </button>
              )}
              <div className="flex items-center justify-between gap-2">
                {ownerTools && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSheetSync();
                    }}
                    className="flex-1 min-h-[40px] px-3 py-2 rounded-xl bg-white hover:bg-indigo-50 text-slate-800 border border-slate-300 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    title={bi('Open Google Sheet Sync & Script setup', 'शीट सिंक व स्क्रिप्ट सेटअप खोलें')}
                  >
                    <i className="fa-solid fa-gear text-indigo-600" aria-hidden="true"></i>
                    <span>{bi('Sheet & Script Setup', 'शीट व स्क्रिप्ट सेटअप')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className={`${ownerTools ? '' : 'w-full'} min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold cursor-pointer transition-colors`}
                >
                  {bi('Close', 'बंद करें')}
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}
    </>
  );
};

export default ManagerLeftSidebar;
