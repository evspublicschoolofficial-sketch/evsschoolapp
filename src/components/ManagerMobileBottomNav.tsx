import React from 'react';
import {
  getRequiredModuleForManagerTab,
  isModuleEnabled,
  type SchoolLicenseState,
} from '../config/licenseConfig';
import type { ManagerTabId } from './ManagerLeftSidebar';

interface ManagerMobileBottomNavProps {
  activeTab: ManagerTabId;
  onSelectTab: (tab: ManagerTabId) => void;
  onOpenMenu: () => void;
  currentLang: 'en' | 'hi';
  license?: SchoolLicenseState;
  pendingCount?: number;
}

export const ManagerMobileBottomNav: React.FC<ManagerMobileBottomNavProps> = ({
  activeTab,
  onSelectTab,
  onOpenMenu,
  currentLang,
  license,
  pendingCount = 0,
}) => {
  const isEn = currentLang === 'en';
  const canFees = isModuleEnabled(license, getRequiredModuleForManagerTab('fees'));
  const canAttendance = isModuleEnabled(license, getRequiredModuleForManagerTab('attendance'));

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
      active: activeTab === 'home',
      onClick: () => onSelectTab('home'),
    },
    {
      key: 'students',
      label: isEn ? 'Students' : 'छात्र',
      icon: 'fa-solid fa-user-graduate',
      active: activeTab === 'students',
      onClick: () => onSelectTab('students'),
    },
  ];

  if (canFees) {
    items.push({
      key: 'fees',
      label: isEn ? 'Fees' : 'फ़ीस',
      icon: 'fa-solid fa-indian-rupee-sign',
      active: activeTab === 'fees',
      onClick: () => onSelectTab('fees'),
    });
  }

  if (canAttendance) {
    items.push({
      key: 'attendance',
      label: isEn ? 'Attendance' : 'हाज़िरी',
      icon: 'fa-solid fa-calendar-check',
      active: activeTab === 'attendance' || activeTab === 'staffAttendance',
      onClick: () => onSelectTab('attendance'),
    });
  }

  items.push({
    key: 'menu',
    label: isEn ? 'Menu' : 'मेन्यू',
    icon: 'fa-solid fa-bars',
    active: false,
    onClick: onOpenMenu,
    badge: pendingCount > 0 ? pendingCount : undefined,
  });

  return (
    <nav
      aria-label={isEn ? 'Manager mobile navigation' : 'मैनेजर मोबाइल नेविगेशन'}
      className="no-print md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-[0_-4px_20px_rgba(12,35,64,0.07)] pb-[env(safe-area-inset-bottom)]"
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
              item.active ? 'text-[#0c2340] font-bold' : 'text-slate-500 font-medium hover:text-slate-900'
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
              <span className="absolute top-1.5 right-[20%] min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums leading-none">
                {item.badge > 9 ? '9+' : item.badge}
              </span>
            )}
          </button>
        ))}
      </div>
    </nav>
  );
};

export default ManagerMobileBottomNav;
