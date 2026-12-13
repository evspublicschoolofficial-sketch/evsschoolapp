import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_UNLOCKED_LICENSE,
  fetchLicenseStatus,
  type SchoolLicenseState,
} from '../config/licenseConfig';

export const LICENSE_UPDATED_EVENT = 'school-license-updated';

let sharedLicense: SchoolLicenseState = DEFAULT_UNLOCKED_LICENSE;
let hasLoadedOnce = false;
let lastFetchedMs = 0;
let inflightPromise: Promise<SchoolLicenseState> | null = null;

export async function refreshGlobalLicense(forceRefresh = false): Promise<SchoolLicenseState> {
  const now = Date.now();
  if (!forceRefresh && inflightPromise) {
    return inflightPromise;
  }
  if (!forceRefresh && hasLoadedOnce && now - lastFetchedMs < 20_000) {
    return sharedLicense;
  }

  inflightPromise = fetchLicenseStatus(forceRefresh)
    .then((next) => {
      sharedLicense = next;
      hasLoadedOnce = true;
      lastFetchedMs = Date.now();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(LICENSE_UPDATED_EVENT, { detail: next }));
      }
      return next;
    })
    .finally(() => {
      inflightPromise = null;
    });

  return inflightPromise;
}

export function useSchoolLicense() {
  const [license, setLicense] = useState<SchoolLicenseState>(sharedLicense);
  const [loadingLicense, setLoadingLicense] = useState<boolean>(!hasLoadedOnce);

  const refreshLicense = useCallback(async (forceRefresh = true) => {
    setLoadingLicense(true);
    try {
      const next = await refreshGlobalLicense(forceRefresh);
      setLicense(next);
      return next;
    } finally {
      setLoadingLicense(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    const handleUpdate = (ev: Event) => {
      const custom = ev as CustomEvent<SchoolLicenseState>;
      if (active && custom?.detail) {
        setLicense(custom.detail);
        setLoadingLicense(false);
      }
    };

    window.addEventListener(LICENSE_UPDATED_EVENT, handleUpdate);

    if (!hasLoadedOnce) {
      refreshGlobalLicense(false)
        .then((next) => {
          if (active) {
            setLicense(next);
            setLoadingLicense(false);
          }
        })
        .catch(() => {
          if (active) setLoadingLicense(false);
        });
    } else {
      setLicense(sharedLicense);
      setLoadingLicense(false);
    }

    const onWindowFocus = () => {
      if (Date.now() - lastFetchedMs > 120_000) {
        refreshGlobalLicense(false).catch(() => {});
      }
    };
    window.addEventListener('focus', onWindowFocus);

    return () => {
      active = false;
      window.removeEventListener(LICENSE_UPDATED_EVENT, handleUpdate);
      window.removeEventListener('focus', onWindowFocus);
    };
  }, []);

  return { license, loadingLicense, refreshLicense };
}
