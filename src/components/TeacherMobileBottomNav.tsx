import React from 'react';
import {
  getRequiredModuleForTeacherTab,
  isModuleEnabled,
  type SchoolLicenseState,
} from '../config/licenseConfig';
import type { TeacherTabId } from './TeacherLeftSidebar';
import { getEnabledSubTabsForGroup } from './TeacherSectionTabs';

interface TeacherMobileBottomNavProps {
  activeTab: TeacherTabId;
  onSelectTab: (tab: TeacherTabId) => void;
  onOpenMenu: () => void;
  currentLang: 'en' | 'hi';
  license?: SchoolLicenseState;
  canAccessFeeRecovery?: boolean;
  pendingTasksCount?: number;
}

export const TeacherMobileBottomNav: React.FC<TeacherMobileBottomNavProps> = ({
  activeTab,
  onSelectTab,
  onOpenMenu,
  currentLang,
  license,
  canAccessFeeRecovery = false,
  pendingTasksCount = 0,
}) => {
  const isEn = currentLang === 'en';

  const attendanceTabs = getEnabledSubTabsForGroup('attendance_group', license, canAccessFeeRecovery);
  const homeworkTabs = getEnabledSubTabsForGroup('homework_group', license, canAccessFeeRecovery);
  const examTabs = getEnabledSubTabsForGroup('exams_group', license, canAccessFeeRecovery);

  const firstAttendanceTab: TeacherTabId =
    attendanceTabs[0]?.id ||
    (isModuleEnabled(license, getRequiredModuleForTeacherTab('staff_attendance'))
      ? 'staff_attendance'
      : 'student_attendance');
  const firstHomeworkTab: TeacherTabId = homeworkTabs[0]?.id || 'upload';
  const firstExamTab: TeacherTabId | null = examTabs[0]?.id || null;

  const isHomeActive = activeTab === 'home';
  const isAttendanceActive =
    activeTab === 'student_attendance' ||
    activeTab === 'behavior' ||
    activeTab === 'staff_attendance';
  const isHomeworkActive =
    activeTab === 'upload' || activeTab === 'tracker' || activeTab === 'submissions';
  const isExamsActive =
    activeTab === 'report_card' ||
    activeTab === 'weekly_tests' ||
    activeTab === 'seating_plan' ||
    activeTab === 'student_progress' ||
    activeTab === 'syllabus' ||
    activeTab === 'performance';

  const items: Array<{
    key: string;
    label: string;
    icon: string;
    active: boolean;
    onClick: () => void;
    badge?: number;
  }> = [
    {
      key: 'home',
      label: isEn ? 'Home' : 'होम',
      icon: 'fa-solid fa-house',
      active: isHomeActive,
      onClick: () => onSelectTab('home'),
    },
    {
      key: 'attendance',
      label: isEn ? 'Attendance' : 'हाजिरी',
      icon: 'fa-solid fa-calendar-check',
      active: isAttendanceActive,
      onClick: () => onSelectTab(firstAttendanceTab),
    },
    {
      key: 'homework',
      label: isEn ? 'Homework' : 'होमवर्क',
      icon: 'fa-solid fa-book',
      active: isHomeworkActive,
      onClick: () => onSelectTab(firstHomeworkTab),
    },
  ];

  if (firstExamTab) {
    items.push({
      key: 'exams',
      label: isEn ? 'Exams' : 'परीक्षा',
      icon: 'fa-solid fa-graduation-cap',
      active: isExamsActive,
      onClick: () => onSelectTab(firstExamTab),
    });
  }

  items.push({
    key: 'menu',
    label: isEn ? 'Menu' : 'मेन्यू',
    icon: 'fa-solid fa-bars',
    active: false,
    onClick: onOpenMenu,
    badge: pendingTasksCount > 0 ? pendingTasksCount : undefined,
  });

  return (
    <nav
      aria-label={isEn ? 'Mobile navigation' : 'मोबाइल नेविगेशन'}
      className="no-print md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-sm border-t border-slate-200 shadow-[0_-4px_16px_rgba(12,35,64,0.08)] pb-[env(safe-area-inset-bottom)]"
    >
      <div
        className="grid items-stretch h-[58px]"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={item.onClick}
            className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[48px] px-1 cursor-pointer transition-colors active:bg-slate-100 ${
              item.active ? 'text-[#0c2340] font-black' : 'text-slate-500 font-semibold hover:text-slate-900'
            }`}
          >
            <span
              className={`w-10 h-6 rounded-lg flex items-center justify-center text-sm transition-colors ${
                item.active ? 'bg-[#0c2340] text-amber-300' : 'text-slate-500'
              }`}
            >
              <i className={item.icon} aria-hidden="true"></i>
            </span>
            <span className="text-[11px] leading-none whitespace-nowrap truncate max-w-full">
              {item.label}
            </span>
            {item.badge !== undefined && (
              <span className="absolute top-1.5 right-[22%] min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center tabular-nums leading-none">
                {item.badge}
              </span>
            )}
          </button>
        ))}
      </div>
    </nav>
  );
};

export default TeacherMobileBottomNav;
