import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  getSchoolConfig,
  SCHOOL_CONFIG_UPDATED_EVENT,
  type SchoolProfileConfig,
} from '../config/schoolConfig';
import {
  type AppLanguage,
  getStoredLanguage,
  hasStoredLanguageChoice,
  setStoredLanguage,
  TRANSLATIONS,
} from '../utils/translations';

export interface LanguageContextValue {
  lang: AppLanguage;
  isEn: boolean;
  isHi: boolean;
  t: (typeof TRANSLATIONS)['en'];
  setLang: (next: AppLanguage) => void;
  toggleLang: (explicit?: AppLanguage) => void;
  bi: (enText: string, hiText: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<AppLanguage>(() => getStoredLanguage());

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
    setStoredLanguage(next);
  }, []);

  const toggleLang = useCallback(
    (explicit?: AppLanguage) => {
      setLangState((prev) => {
        const next: AppLanguage = explicit || (prev === 'en' ? 'hi' : 'en');
        setStoredLanguage(next);
        return next;
      });
    },
    []
  );

  // Sync <html lang="..."> for screen readers, fonts, and browser translation hints
  useEffect(() => {
    try {
      if (typeof document !== 'undefined') {
        document.documentElement.lang = lang;
      }
    } catch {}
  }, [lang]);

  // If user hasn't manually picked a language yet, follow server schoolConfig.defaultLanguage once synced
  useEffect(() => {
    const handleCfgUpdate = (e: Event) => {
      if (hasStoredLanguageChoice()) return;
      const detail = (e as CustomEvent<SchoolProfileConfig>)?.detail || getSchoolConfig();
      if (detail?.defaultLanguage === 'hi' || detail?.defaultLanguage === 'en') {
        setLangState(detail.defaultLanguage);
      }
    };
    window.addEventListener(SCHOOL_CONFIG_UPDATED_EVENT, handleCfgUpdate);
    return () => window.removeEventListener(SCHOOL_CONFIG_UPDATED_EVENT, handleCfgUpdate);
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      isEn: lang === 'en',
      isHi: lang === 'hi',
      t: TRANSLATIONS[lang],
      setLang,
      toggleLang,
      bi: (enText: string, hiText: string) => (lang === 'en' ? enText : hiText),
    }),
    [lang, setLang, toggleLang]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (ctx) return ctx;
  // Safe fallback if a component renders outside LanguageProvider (e.g. isolated test)
  const fallbackLang = getStoredLanguage();
  return {
    lang: fallbackLang,
    isEn: fallbackLang === 'en',
    isHi: fallbackLang === 'hi',
    t: TRANSLATIONS[fallbackLang],
    setLang: setStoredLanguage,
    toggleLang: (explicit?: AppLanguage) =>
      setStoredLanguage(explicit || (fallbackLang === 'en' ? 'hi' : 'en')),
    bi: (enText: string, hiText: string) => (fallbackLang === 'en' ? enText : hiText),
  };
}
