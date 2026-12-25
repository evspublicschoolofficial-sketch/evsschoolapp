import React from 'react';
import type { ParentSectionId } from './ParentLeftSidebar';

interface ParentMobileBottomNavProps {
  activeSection: ParentSectionId;
  onSelectSection: (sec: ParentSectionId) => void;
  onOpenMenu: () => void;
  currentLang: 'en' | 'hi';
  homeworkCount?: number;
  feeDueActive?: boolean;
}

export const ParentMobileBottomNav: React.FC<ParentMobileBottomNavProps> = ({
  activeSection,
  onSelectSection,
  onOpenMenu,
  currentLang,
  homeworkCount = 0,
  feeDueActive = false,
}) => {
  const isEn = currentLang === 'en';

  const items: Array<{
    key: string;
    label: string;
    icon: string;
    active: boolean;
    onClick: () => void;
    dot?: boolean;
    badge?: number;
  }> = [
    {
      key: 'overview',
      label: isEn ? 'Home' : 'होम',
      icon: 'fa-solid fa-house',
      active: activeSection === 'overview',
      onClick: () => onSelectSection('overview'),
    },
    {
      key: 'homework',
      label: isEn ? 'Homework' : 'होमवर्क',
      icon: 'fa-solid fa-book-open',
      active: activeSection === 'homework' || activeSection === 'tracker',
      onClick: () => onSelectSection('homework'),
      badge: homeworkCount > 0 ? homeworkCount : undefined,
    },
    {
      key: 'fees',
      label: isEn ? 'Fees' : 'फीस',
      icon: 'fa-solid fa-indian-rupee-sign',
      active: activeSection === 'fees',
      onClick: () => onSelectSection('fees'),
      dot: feeDueActive,
    },
    {
      key: 'calendar',
      label: isEn ? 'Attendance' : 'हाजिरी',
      icon: 'fa-solid fa-calendar-check',
      active: activeSection === 'calendar' || activeSection === 'behavior',
      onClick: () => onSelectSection('calendar'),
    },
    {
      key: 'menu',
      label: isEn ? 'Menu' : 'मेन्यू',
      icon: 'fa-solid fa-bars',
      active: false,
      onClick: onOpenMenu,
    },
  ];

  return (
    <nav
      aria-label={isEn ? 'Parent mobile navigation' : 'अभिभावक मोबाइल नेविगेशन'}
      className="no-print md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-sm border-t border-slate-200 shadow-[0_-4px_16px_rgba(12,35,64,0.08)] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-cols-5 items-stretch h-[58px]">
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
              <span className="absolute top-1.5 right-[18%] min-w-[16px] h-[16px] px-1 rounded-full bg-blue-700 text-white text-[10px] font-black flex items-center justify-center tabular-nums leading-none">
                {item.badge}
              </span>
            )}
            {item.dot && (
              <span className="absolute top-1.5 right-[24%] w-2.5 h-2.5 rounded-full bg-rose-600 border border-white" />
            )}
          </button>
        ))}
      </div>
    </nav>
  );
};

export default ParentMobileBottomNav;
