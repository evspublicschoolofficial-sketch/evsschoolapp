import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  getRequiredModuleForManagerTab,
  isModuleEnabled,
  type SchoolLicenseState,
} from '../config/licenseConfig';
import { MANAGER_MENU_ITEMS, type ManagerTabId } from './ManagerLeftSidebar';
import type { Student, SchoolUser } from '../types';

interface SearchResultItem {
  id: string;
  group: 'module' | 'student' | 'staff';
  title: string;
  subtitle: string;
  icon: string;
  iconBg: string;
  iconText: string;
  meta?: string;
  locked?: boolean;
  onSelect: () => void;
}

interface ManagerQuickSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang: 'en' | 'hi';
  students: Student[];
  users: SchoolUser[];
  getClassName: (cls: string | number) => string;
  license?: SchoolLicenseState;
  onSelectTab: (tab: ManagerTabId) => void;
  onSelectStudent: (student: Student) => void;
  onOpenStaffDirectory: () => void;
}

export const ManagerQuickSearchModal: React.FC<ManagerQuickSearchModalProps> = ({
  isOpen,
  onClose,
  currentLang,
  students,
  users,
  getClassName,
  license,
  onSelectTab,
  onSelectStudent,
  onOpenStaffDirectory,
}) => {
  const isEn = currentLang === 'en';
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setActiveIndex(0);
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen]);

  const results = useMemo<SearchResultItem[]>(() => {
    const q = query.trim().toLowerCase();
    const items: SearchResultItem[] = [];

    // 1. Modules (show popular quick-jumps when empty, or filtered matches)
    const moduleSource = MANAGER_MENU_ITEMS.filter((m) => {
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.titleEn.toLowerCase().includes(q) ||
        m.subtitle.toLowerCase().includes(q) ||
        m.subtitleEn.toLowerCase().includes(q) ||
        m.keywords.toLowerCase().includes(q)
      );
    }).slice(0, q ? 8 : 6);

    for (const m of moduleSource) {
      const reqMod = getRequiredModuleForManagerTab(m.id);
      const locked = !isModuleEnabled(license, reqMod);
      items.push({
        id: `mod-${m.id}`,
        group: 'module',
        title: isEn ? m.titleEn : m.title,
        subtitle: isEn ? m.subtitleEn : m.subtitle,
        icon: locked ? 'fa-solid fa-lock' : m.iconClass,
        iconBg: locked ? 'bg-slate-100' : m.accentBg,
        iconText: locked ? 'text-slate-500' : m.accentText,
        meta: locked ? 'Pro' : isEn ? 'Open' : 'खोलें',
        locked,
        onSelect: () => {
          onSelectTab(m.id);
          onClose();
        },
      });
    }

    if (q.length >= 2) {
      // 2. Students (name, father's name, ID, mobile, class)
      const matchedStudents: Student[] = [];
      for (let i = 0; i < students.length && matchedStudents.length < 8; i++) {
        const s = students[i];
        const clsName = getClassName(s.Class || '').toLowerCase();
        const hay = `${s.Student_Name || ''} ${s.Father_Name || ''} ${s.Student_ID || ''} ${s.Parent_Mobile || ''} ${s.Village || ''} ${clsName}`.toLowerCase();
        if (hay.includes(q)) {
          matchedStudents.push(s);
        }
      }
      for (const s of matchedStudents) {
        const clsLabel = getClassName(s.Class || '');
        const mobile = String(s.Parent_Mobile || '').trim();
        items.push({
          id: `st-${s.Student_ID}`,
          group: 'student',
          title: s.Student_Name || 'Student',
          subtitle: [
            s.Father_Name ? (isEn ? `S/D of ${s.Father_Name}` : `पिता: ${s.Father_Name}`) : '',
            clsLabel ? (isEn ? `Class ${clsLabel}` : `कक्षा ${clsLabel}`) : '',
            mobile,
          ]
            .filter(Boolean)
            .join(' · '),
          icon: 'fa-solid fa-user-graduate',
          iconBg: 'bg-sky-50',
          iconText: 'text-[#0c2340]',
          meta: s.Student_ID || '',
          onSelect: () => {
            onSelectStudent(s);
            onClose();
          },
        });
      }

      // 3. Staff / Users
      const matchedUsers: SchoolUser[] = [];
      for (let i = 0; i < users.length && matchedUsers.length < 5; i++) {
        const u = users[i];
        const hay = `${u.Name || ''} ${u.Designation || ''} ${u.Mobile_number || ''} ${u.Assigned_Class || ''}`.toLowerCase();
        if (hay.includes(q)) {
          matchedUsers.push(u);
        }
      }
      for (const u of matchedUsers) {
        items.push({
          id: `usr-${u.User_ID || u.Name}`,
          group: 'staff',
          title: u.Name || 'Staff',
          subtitle: [u.Designation || '', String(u.Mobile_number || '').trim()].filter(Boolean).join(' · '),
          icon: 'fa-solid fa-chalkboard-user',
          iconBg: 'bg-amber-50',
          iconText: 'text-amber-800',
          meta: isEn ? 'Staff' : 'स्टाफ',
          onSelect: () => {
            onOpenStaffDirectory();
            onClose();
          },
        });
      }
    }

    return items;
  }, [query, students, users, getClassName, license, isEn, onSelectTab, onSelectStudent, onOpenStaffDirectory, onClose]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (results.length > 0 ? (prev + 1) % results.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (results.length > 0 ? (prev - 1 + results.length) % results.length : 0));
      } else if (e.key === 'Enter' && results[activeIndex]) {
        e.preventDefault();
        results[activeIndex].onSelect();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, results, activeIndex, onClose]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector(`[data-qs-idx="${activeIndex}"]`) as HTMLElement | null;
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  if (!isOpen) return null;

  const grouped = {
    module: results.filter((r) => r.group === 'module'),
    student: results.filter((r) => r.group === 'student'),
    staff: results.filter((r) => r.group === 'staff'),
  };

  let runningIndex = -1;

  const renderGroup = (
    key: 'module' | 'student' | 'staff',
    heading: string,
    list: SearchResultItem[]
  ) => {
    if (list.length === 0) return null;
    return (
      <div key={key} className="space-y-1">
        <div className="px-3 pt-2 pb-1 text-[11px] font-bold text-slate-400">
          {heading}
        </div>
        {list.map((item) => {
          runningIndex += 1;
          const idx = runningIndex;
          const isActive = idx === activeIndex;
          return (
            <button
              key={item.id}
              type="button"
              data-qs-idx={idx}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={item.onSelect}
              className={`w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                isActive ? 'bg-[#0c2340] text-white' : 'text-slate-900 hover:bg-slate-100'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={`w-9 h-9 rounded-lg flex items-center justify-center text-sm shrink-0 ${
                    isActive ? 'bg-white/15 text-amber-300' : `${item.iconBg} ${item.iconText}`
                  }`}
                >
                  <i className={item.icon} aria-hidden="true"></i>
                </span>
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-semibold truncate">{item.title}</div>
                  {item.subtitle && (
                    <div
                      className={`text-[11px] truncate ${
                        isActive ? 'text-slate-200' : 'text-slate-500'
                      }`}
                    >
                      {item.subtitle}
                    </div>
                  )}
                </div>
              </div>
              {item.meta && (
                <span
                  className={`text-[11px] font-semibold whitespace-nowrap shrink-0 tabular-nums ${
                    isActive ? 'text-amber-300' : item.locked ? 'text-amber-700' : 'text-slate-400'
                  }`}
                >
                  {item.meta}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Quick Search' : 'त्वरित खोज'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-[130] bg-slate-950/55 backdrop-blur-[2px] flex items-start justify-center pt-[10vh] sm:pt-[12vh] px-3 animate-fadeIn"
    >
      <div className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[76vh]">
        {/* Search Input Header */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-100">
          <i className="fa-solid fa-magnifying-glass text-slate-400 text-sm shrink-0" aria-hidden="true"></i>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isEn
                ? 'Search student, mobile, staff or module (e.g. Fees, Van)...'
                : 'छात्र, मोबाइल, स्टाफ या सुविधा खोजें (जैसे: फीस, वैन)...'
            }
            className="flex-1 min-w-0 bg-transparent text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={isEn ? 'Clear search' : 'खोज साफ़ करें'}
              className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer shrink-0"
            >
              <i className="fa-solid fa-xmark text-xs" aria-hidden="true"></i>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-600 cursor-pointer shrink-0"
          >
            Esc
          </button>
        </div>

        {/* Results */}
        <div ref={listRef} className="overflow-y-auto px-2 py-2 space-y-2 flex-1 min-h-0">
          {results.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-1.5">
              <div className="text-sm font-bold text-slate-700">
                {isEn ? 'No matches found' : 'कोई परिणाम नहीं मिला'}
              </div>
              <p className="text-xs text-slate-500">
                {isEn
                  ? 'Try searching by student name, ID, phone, or module name.'
                  : 'छात्र का नाम, आईडी, मोबाइल या किसी सुविधा का नाम लिखें।'}
              </p>
            </div>
          ) : (
            <>
              {renderGroup(
                'module',
                isEn
                  ? query.trim()
                    ? 'Modules'
                    : 'Quick Jump'
                  : query.trim()
                  ? 'मॉड्यूल / सुविधाएं'
                  : 'तुरंत खोलें',
                grouped.module
              )}
              {renderGroup('student', isEn ? 'Students' : 'छात्र', grouped.student)}
              {renderGroup('staff', isEn ? 'Staff' : 'स्टाफ / शिक्षक', grouped.staff)}
            </>
          )}
        </div>

        {/* Footer Hint */}
        <div className="px-4 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
          <span>
            {isEn
              ? 'Type 2+ characters to search students & staff'
              : 'छात्र व स्टाफ खोजने के लिए 2 या अधिक अक्षर लिखें'}
          </span>
          <span className="hidden sm:inline font-semibold text-slate-400">↑ ↓ · Enter</span>
        </div>
      </div>
    </div>
  );
};

export default ManagerQuickSearchModal;
