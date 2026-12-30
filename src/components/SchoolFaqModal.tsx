import React, { useEffect, useMemo, useState } from 'react';
import {
  FAQ_CATEGORIES,
  SCHOOL_FAQ_ITEMS,
  type FaqCategoryKey,
} from '../data/schoolFaqData';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { buildManagerContactLinks } from '../utils/parentExtrasHelper';

interface SchoolFaqModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang: 'en' | 'hi';
  initialCategory?: FaqCategoryKey;
}

export const SchoolFaqModal: React.FC<SchoolFaqModalProps> = ({
  isOpen,
  onClose,
  currentLang,
  initialCategory = 'manager',
}) => {
  const isEn = currentLang === 'en';
  const schoolCfg = useSchoolConfig();

  const [activeCategory, setActiveCategory] = useState<FaqCategoryKey | 'all'>(initialCategory);
  const [searchQuery, setSearchQuery] = useState('');
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (isOpen) {
      setActiveCategory(initialCategory);
      setSearchQuery('');
      const firstInCat = SCHOOL_FAQ_ITEMS.find((i) => i.category === initialCategory);
      setOpenIds(firstInCat ? { [firstInCat.id]: true } : {});
    }
  }, [isOpen, initialCategory]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return SCHOOL_FAQ_ITEMS.filter((item) => {
      if (!q && activeCategory !== 'all' && item.category !== activeCategory) {
        return false;
      }
      if (q && activeCategory !== 'all' && item.category !== activeCategory) {
        // When user searches, search across ALL categories so nothing active is ever missed!
        // Keep match check below.
      }
      if (!q) return true;
      const haystack = [
        item.questionHi,
        item.questionEn,
        item.tagHi,
        item.tagEn,
        item.keywords,
        ...item.stepsHi,
        ...item.stepsEn,
        item.tipHi || '',
        item.tipEn || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [activeCategory, searchQuery]);

  const toggleItem = (id: string) => {
    setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    filteredItems.forEach((i) => {
      next[i.id] = true;
    });
    setOpenIds(next);
  };

  const collapseAll = () => setOpenIds({});

  const officeLinks = useMemo(
    () =>
      buildManagerContactLinks(
        schoolCfg.schoolPhone,
        isEn
          ? `Hello ${schoolCfg.schoolDisplayName}, I need help using the school portal.`
          : `नमस्ते ${schoolCfg.schoolDisplayName}, मुझे स्कूल ऐप उपयोग करने में सहायता चाहिए।`
      ),
    [schoolCfg.schoolPhone, schoolCfg.schoolDisplayName, isEn]
  );

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Help & FAQs' : 'मदद व अक्सर पूछे जाने वाले सवाल (FAQ)'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-[140] bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4 animate-fadeIn"
    >
      <div className="bg-white w-full max-w-4xl max-h-[92vh] rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0c2340] via-[#10316b] to-[#1e3a8a] text-white px-4 sm:px-6 py-4 border-b-4 border-amber-400 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-2xl bg-amber-400 text-[#0c2340] flex items-center justify-center text-lg font-black shrink-0">
              <i className="fa-solid fa-circle-question" aria-hidden="true"></i>
            </span>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-black text-amber-300 truncate">
                {isEn ? 'Help Guide & FAQs' : 'मदद गाइड व सवाल-जवाब (FAQ)'}
              </h2>
              <p className="text-[11px] sm:text-xs text-blue-100 truncate">
                {isEn
                  ? `${SCHOOL_FAQ_ITEMS.length} step-by-step guides covering every active feature`
                  : `ऐप के सभी सक्रिय फीचर्स के ${SCHOOL_FAQ_ITEMS.length} आसान स्टेप-बाय-स्टेप जवाब`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={isEn ? 'Close FAQ' : 'FAQ बंद करें'}
            className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <i className="fa-solid fa-xmark text-base" aria-hidden="true"></i>
          </button>
        </div>

        {/* Search + Role Tabs */}
        <div className="bg-slate-50 border-b border-slate-200 px-4 sm:px-6 py-3 space-y-2.5 shrink-0">
          <div className="relative">
            <i
              className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs pointer-events-none"
              aria-hidden="true"
            ></i>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isEn
                  ? 'Search any feature (e.g. Fees, Van GPS, MPIN, PTM, CSV, Report Card)...'
                  : 'कोई भी सुविधा खोजें (जैसे: फीस, वैन, MPIN, PTM, CSV, मार्कशीट)...'
              }
              className="w-full pl-9 pr-9 py-2.5 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-[#0c2340] focus:ring-2 focus:ring-blue-900/15 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={isEn ? 'Clear search' : 'खोज साफ़ करें'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md text-slate-400 hover:text-slate-800 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs" aria-hidden="true"></i>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveCategory('all')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  activeCategory === 'all' && !searchQuery.trim()
                    ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {isEn ? `All (${SCHOOL_FAQ_ITEMS.length})` : `सभी (${SCHOOL_FAQ_ITEMS.length})`}
              </button>
              {FAQ_CATEGORIES.map((cat) => {
                const count = SCHOOL_FAQ_ITEMS.filter((i) => i.category === cat.key).length;
                const active = activeCategory === cat.key && !searchQuery.trim();
                return (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setActiveCategory(cat.key);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    <i className={cat.iconClass} aria-hidden="true"></i>
                    <span>
                      {isEn ? cat.labelEn : cat.labelHi} ({count})
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={expandAll}
                className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {isEn ? 'Expand All' : 'सब खोलें'}
              </button>
              <button
                type="button"
                onClick={collapseAll}
                className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {isEn ? 'Collapse' : 'सब बंद'}
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Accordion List */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-2.5 bg-white">
          {filteredItems.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              <i className="fa-solid fa-magnifying-glass text-2xl text-slate-300 mb-2"></i>
              <p className="font-bold text-slate-700">
                {isEn ? 'No matching FAQ found' : 'इस शब्द से जुड़ा कोई सवाल नहीं मिला'}
              </p>
              <p className="text-xs mt-1">
                {isEn ? 'Try keywords like Fees, Van, MPIN, PTM, CSV, or Hall Pass.' : 'जैसे: फीस, वैन, MPIN, PTM, CSV या हॉल पास लिखकर खोजें।'}
              </p>
            </div>
          ) : (
            filteredItems.map((item, idx) => {
              const isExpanded = Boolean(openIds[item.id]);
              const catMeta = FAQ_CATEGORIES.find((c) => c.key === item.category);
              const steps = isEn ? item.stepsEn : item.stepsHi;
              const tip = isEn ? item.tipEn : item.tipHi;
              return (
                <div
                  key={item.id}
                  className={`rounded-2xl border transition-all overflow-hidden ${
                    isExpanded
                      ? 'border-blue-300 bg-blue-50/35 shadow-xs'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleItem(item.id)}
                    aria-expanded={isExpanded}
                    className="w-full px-4 py-3 text-left flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="w-6 h-6 rounded-lg bg-[#0c2340] text-amber-300 text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                            {isEn ? catMeta?.labelEn : catMeta?.labelHi}
                          </span>
                          <span className="text-[10px] font-bold text-blue-800">
                            {isEn ? item.tagEn : item.tagHi}
                          </span>
                        </div>
                        <div className="font-extrabold text-xs sm:text-sm text-slate-900 leading-snug">
                          {isEn ? item.questionEn : item.questionHi}
                        </div>
                      </div>
                    </div>
                    <i
                      className={`fa-solid fa-chevron-down text-xs text-slate-500 mt-1.5 shrink-0 transition-transform ${
                        isExpanded ? 'rotate-180 text-blue-800' : ''
                      }`}
                      aria-hidden="true"
                    ></i>
                  </button>

                  {isExpanded && (
                    <div className="px-4 pb-4 pt-1 pl-12 space-y-2.5 border-t border-slate-200/70">
                      <ol className="list-decimal list-inside space-y-1.5 text-xs sm:text-[13px] text-slate-700 font-medium leading-relaxed">
                        {steps.map((st, sIdx) => (
                          <li key={sIdx}>{st}</li>
                        ))}
                      </ol>
                      {tip && (
                        <div className="text-[11px] sm:text-xs font-semibold text-amber-950 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-start gap-2">
                          <i className="fa-solid fa-lightbulb text-amber-600 mt-0.5 shrink-0"></i>
                          <span>{tip}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer — strictly School Office contact only (never teacher/driver personal numbers) */}
        <div className="bg-slate-50 border-t border-slate-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <p className="text-[11px] text-slate-600 font-semibold">
            {isEn
              ? 'Still need help? Contact the school office directly.'
              : 'फिर भी कोई सवाल हो तो सीधे स्कूल ऑफिस से संपर्क करें।'}
          </p>
          <div className="flex items-center gap-2">
            {officeLinks && (
              <>
                <a
                  href={officeLinks.telHref}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <i className="fa-solid fa-phone text-[11px]"></i>
                  <span>{isEn ? 'Call Office' : 'ऑफिस कॉल'}</span>
                </a>
                <a
                  href={officeLinks.whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold flex items-center gap-1.5"
                >
                  <i className="fa-brands fa-whatsapp text-emerald-600"></i>
                  <span>WhatsApp</span>
                </a>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold cursor-pointer"
            >
              {isEn ? 'Close' : 'बंद करें'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SchoolFaqModal;
