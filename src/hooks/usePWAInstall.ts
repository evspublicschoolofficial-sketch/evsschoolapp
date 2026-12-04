import { useCallback, useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

export interface UsePWAInstallResult {
  canPromptInstall: boolean;
  isStandalone: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  isInAppBrowser: boolean;
  justInstalledToast: boolean;
  dismissInstalledToast: () => void;
  triggerInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
}

const detectStandaloneMode = (): boolean => {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
};

export function usePWAInstall(): UsePWAInstallResult {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(detectStandaloneMode);
  const [isInstalled, setIsInstalled] = useState<boolean>(detectStandaloneMode);
  const [isIOS, setIsIOS] = useState<boolean>(false);
  const [isInAppBrowser, setIsInAppBrowser] = useState<boolean>(false);
  const [justInstalledToast, setJustInstalledToast] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const ua = window.navigator.userAgent.toLowerCase();
    const iosDevice =
      /iphone|ipad|ipod/.test(ua) ||
      (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
    setIsIOS(iosDevice);

    const inApp =
      /wv|fbav|fban|instagram|whatsapp|telegram|line|snapchat/.test(ua) ||
      (iosDevice && !/safari/.test(ua) && /crios|fxios|edgios|opios/.test(ua) === false);
    setIsInAppBrowser(inApp);

    const standaloneNow = detectStandaloneMode();
    setIsStandalone(standaloneNow);
    setIsInstalled(standaloneNow);

    const mql = window.matchMedia('(display-mode: standalone)');
    const handleDisplayChange = (evt: MediaQueryListEvent) => {
      if (evt.matches) {
        setIsStandalone(true);
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    };

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setJustInstalledToast(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleDisplayChange);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      if (typeof mql.removeEventListener === 'function') {
        mql.removeEventListener('change', handleDisplayChange);
      }
    };
  }, []);

  useEffect(() => {
    if (!justInstalledToast) return;
    const timer = setTimeout(() => setJustInstalledToast(false), 7500);
    return () => clearTimeout(timer);
  }, [justInstalledToast]);

  const dismissInstalledToast = useCallback(() => {
    setJustInstalledToast(false);
  }, []);

  const triggerInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPrompt) return 'unavailable';
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
        setJustInstalledToast(true);
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      setDeferredPrompt(null);
      return 'unavailable';
    }
  }, [deferredPrompt]);

  return {
    canPromptInstall: Boolean(deferredPrompt),
    isStandalone,
    isInstalled,
    isIOS,
    isInAppBrowser,
    justInstalledToast,
    dismissInstalledToast,
    triggerInstall,
  };
}
