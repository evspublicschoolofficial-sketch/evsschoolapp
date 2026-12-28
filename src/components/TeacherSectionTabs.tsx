import React from 'react';
import {
  getRequiredModuleForTeacherTab,
  isModuleEnabled,
  type SchoolLicenseState,
} from '../config/licenseConfig';
import type { TeacherTabId } from './TeacherLeftSidebar';

export type TeacherGroupKey =
  | 'attendance_group'
  | 'homework_group'
  | 'exams_group'
  | 'school_group';

export interface TeacherSubTabDef {
  id: Exclude<TeacherTabId, 'home'>;
  labelHi: string;
  labelEn: string;
  iconClass: string;
}

export const TEACHER_GROUP_SUBTABS: Record<TeacherGroupKey, TeacherSubTabDef[]> = {
  attendance_group: [
    {
      id: 'student_attendance',
      labelHi: 'दैनिक हाजिरी',
      labelEn: 'Daily Attendance',
      iconClass: 'fa-solid fa-calendar-check',
    },
    {
      id: 'behavior',
      labelHi: 'आचरण व स्वच्छता',
      labelEn: 'Conduct & Hygiene',
      iconClass: 'fa-solid fa-star',
    },
  ],
  homework_group: [
    {
      id: 'upload',
      labelHi: 'नया डालें',
      labelEn: 'New',
      iconClass: 'fa-solid fa-cloud-arrow-up',
    },
    {
      id: 'tracker',
      labelHi: 'कॉपी चेक करें',
      labelEn: 'Check Copies',
      iconClass: 'fa-solid fa-list-check',
    },
    {
      id: 'submissions',
      labelHi: 'भेजे गए',
      labelEn: 'Sent',
      iconClass: 'fa-solid fa-clock-rotate-left',
    },
  ],
  exams_group: [
    {
      id: 'report_card',
      labelHi: 'अंक व रिपोर्ट कार्ड',
      labelEn: 'Report Card',
      iconClass: 'fa-solid fa-graduation-cap',
    },
    {
      id: 'weekly_tests',
      labelHi: 'साप्ताहिक टेस्ट',
      labelEn: 'Weekly Tests',
      iconClass: 'fa-solid fa-file-pen',
    },
    {
      id: 'seating_plan',
      labelHi: 'सीटिंग प्लान',
      labelEn: 'Seating Plan',
      iconClass: 'fa-solid fa-chair',
    },
    {
      id: 'student_progress',
      labelHi: 'छात्र प्रगति',
      labelEn: 'Student Progress',
      iconClass: 'fa-solid fa-chart-line',
    },
    {
      id: 'syllabus',
      labelHi: 'सिलेबस',
      labelEn: 'Syllabus',
      iconClass: 'fa-solid fa-book-open-reader',
    },
    {
      id: 'performance',
      labelHi: 'मेरा स्कोर',
      labelEn: 'My Score',
      iconClass: 'fa-solid fa-trophy',
    },
  ],
  school_group: [
    {
      id: 'notices',
      labelHi: 'सूचना व छुट्टियाँ',
      labelEn: 'Notices',
      iconClass: 'fa-solid fa-bullhorn',
    },
    {
      id: 'gate_pass',
      labelHi: 'गेट पास',
      labelEn: 'Gate Pass',
      iconClass: 'fa-solid fa-shield-halved',
    },
    {
      id: 'ptm',
      labelHi: 'PTM बैठक',
      labelEn: 'PTM Desk',
      iconClass: 'fa-solid fa-handshake',
    },
    {
      id: 'fee_recovery',
      labelHi: 'फ़ीस फॉलो-अप',
      labelEn: 'Fee Follow-up',
      iconClass: 'fa-solid fa-hand-holding-dollar',
    },
  ],
};

export function getTeacherGroupForTab(tab: TeacherTabId): TeacherGroupKey | null {
  for (const key of Object.keys(TEACHER_GROUP_SUBTABS) as TeacherGroupKey[]) {
    if (TEACHER_GROUP_SUBTABS[key].some((item) => item.id === tab)) {
      return key;
    }
  }
  return null;
}

export function getEnabledSubTabsForGroup(
  groupKey: TeacherGroupKey,
  license?: SchoolLicenseState,
  canAccessFeeRecovery = false
): TeacherSubTabDef[] {
  return TEACHER_GROUP_SUBTABS[groupKey].filter((item) => {
    if (item.id === 'fee_recovery' && !canAccessFeeRecovery) return false;
    const reqMod = getRequiredModuleForTeacherTab(item.id);
    return isModuleEnabled(license, reqMod);
  });
}

interface TeacherSectionTabsProps {
  activeTab: TeacherTabId;
  onSelectTab: (tab: TeacherTabId) => void;
  currentLang: 'en' | 'hi';
  license?: SchoolLicenseState;
  canAccessFeeRecovery?: boolean;
  badges?: Partial<Record<Exclude<TeacherTabId, 'home'>, string>>;
}

export const TeacherSectionTabs: React.FC<TeacherSectionTabsProps> = ({
  activeTab,
  onSelectTab,
  currentLang,
  license,
  canAccessFeeRecovery = false,
  badges = {},
}) => {
  const groupKey = getTeacherGroupForTab(activeTab);
  if (!groupKey) return null;

  const visibleTabs = getEnabledSubTabsForGroup(groupKey, license, canAccessFeeRecovery);
  if (visibleTabs.length <= 1) return null;

  const isEn = currentLang === 'en';

  return (
    <div
      role="tablist"
      aria-label={isEn ? 'Section tabs' : 'सेक्शन टैब'}
      className="no-print flex items-center gap-1.5 p-1.5 bg-slate-100/90 border border-slate-200 rounded-xl overflow-x-auto no-scrollbar"
    >
      {visibleTabs.map((sub) => {
        const isActive = activeTab === sub.id;
        const badgeText = badges[sub.id];
        return (
          <button
            key={sub.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onSelectTab(sub.id)}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              isActive
                ? 'bg-[#0c2340] text-white shadow-xs'
                : 'text-slate-700 hover:text-slate-950 hover:bg-white/80'
            }`}
          >
            <i
              className={`${sub.iconClass} text-[11px] ${isActive ? 'text-amber-300' : 'text-slate-500'}`}
              aria-hidden="true"
            ></i>
            <span>{isEn ? sub.labelEn : sub.labelHi}</span>
            {badgeText && (
              <span
                className={`text-[11px] font-bold tabular-nums ${
                  isActive ? 'text-amber-200' : 'text-slate-500'
                }`}
              >
                ({badgeText})
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

export default TeacherSectionTabs;
