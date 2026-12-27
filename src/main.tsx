import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LanguageProvider } from './contexts/LanguageContext.tsx';
import './index.css';

import { initPWAUpdater } from './utils/pwaUpdater';
import { initOfflineSync } from './utils/offlineSyncQueue';
import { applyDocumentBranding, getSchoolConfig, syncSchoolConfigFromServer } from './config/schoolConfig';
import { isReferralSignupUrl } from './components/SchoolSignupLanding';

// Apply custom school title & manifest link only outside neutral referral/signup onboarding
if (!isReferralSignupUrl().active) {
  applyDocumentBranding(getSchoolConfig());
  void syncSchoolConfigFromServer();
}

// Initialize PWA Service Worker & Live App Update Checker
initPWAUpdater();

// Initialize Offline Sync Queue & Auto-Sync Manager
initOfflineSync();


createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <LanguageProvider>
        <App />
      </LanguageProvider>
    </ErrorBoundary>
  </StrictMode>,
);

