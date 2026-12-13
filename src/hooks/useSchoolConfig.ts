import { useEffect, useState } from 'react';
import {
  getSchoolConfig,
  SCHOOL_CONFIG_UPDATED_EVENT,
  SchoolProfileConfig,
} from '../config/schoolConfig';

export function useSchoolConfig(): SchoolProfileConfig {
  const [config, setConfig] = useState<SchoolProfileConfig>(() => getSchoolConfig());

  useEffect(() => {
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<SchoolProfileConfig>)?.detail;
      setConfig(detail || getSchoolConfig());
    };
    window.addEventListener(SCHOOL_CONFIG_UPDATED_EVENT, onUpdate);
    return () => window.removeEventListener(SCHOOL_CONFIG_UPDATED_EVENT, onUpdate);
  }, []);

  return config;
}
