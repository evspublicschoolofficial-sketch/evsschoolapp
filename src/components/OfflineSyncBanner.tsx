import React, { useEffect, useState } from 'react';
import {
  clearSchoolOfflineQueue,
  flushOfflineQueue,
  getOfflineSyncState,
  OfflineSyncState,
  retryFailedOfflineItems,
  subscribeOfflineSync,
} from '../utils/offlineSyncQueue';
import { AppLanguage } from '../utils/translations';

interface OfflineSyncBannerProps {
  lang?: AppLanguage;
}

/**
 * Clean bilingual status bar displayed directly below the app header when:
 * - The device is offline (shows cached mode notice + queued entry count)
 * - Queued offline changes are syncing or waiting to sync (with manual Sync Now button)
 * - Any queued items failed after retries (with Retry / Clear actions)
 * - Offline changes just finished syncing (brief confirmation strip)
 */
export const OfflineSyncBanner: React.FC<OfflineSyncBannerProps> = ({ lang = 'hi' }) => {
  const [syncState, setSyncState] = useState<OfflineSyncState>(getOfflineSyncState);

  useEffect(() => {
    return subscribeOfflineSync(setSyncState);
  }, []);

  const isEn = lang === 'en';
  const totalQueued = syncState.pendingCount + syncState.failedCount;

  // Case 1: Device is offline
  if (!syncState.isOnline) {
    return (
      <div className="bg-gradient-to-r from-amber-600 via-amber-500 to-orange-600 text-slate-950 border-b border-amber-700/30 shadow-sm no-print">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0 font-bold">
            <span className="w-7 h-7 rounded-lg bg-slate-950/15 flex items-center justify-center shrink-0">
              <i className="fa-solid fa-wifi text-slate-950 text-xs" />
            </span>
            <div className="min-w-0 leading-snug">
              <p className="font-black">
                {isEn
                  ? 'You are offline — working with saved school data'
                  : 'आप ऑफ़लाइन हैं — सेव किए गए स्कूल डेटा से ऐप चल रहा है'}
              </p>
              <p className="text-[11px] font-semibold text-slate-900/80">
                {totalQueued > 0
                  ? isEn
                    ? `${totalQueued} change${totalQueued === 1 ? '' : 's'} saved safely on this device and will sync automatically when online.`
                    : `${totalQueued} प्रविष्टियाँ इस डिवाइस में सुरक्षित हैं और इंटरनेट आने पर अपने-आप सिंक हो जाएँगी।`
                  : isEn
                  ? 'New attendance, homework, and marks will be queued and synced automatically when online.'
                  : 'नई हाजिरी, होमवर्क और अंक ऑफ़लाइन सेव होकर इंटरनेट आने पर अपने-आप सिंक होंगे।'}
              </p>
            </div>
          </div>
          {totalQueued > 0 && (
            <span className="px-2.5 py-1 rounded-lg bg-slate-950 text-amber-300 font-black text-[11px] tabular-nums shrink-0">
              {isEn ? `${totalQueued} Pending` : `${totalQueued} लंबित`}
            </span>
          )}
        </div>
      </div>
    );
  }

  // Case 2: Online & currently syncing
  if (syncState.isSyncing) {
    return (
      <div className="bg-sky-600 text-white border-b border-sky-700/40 shadow-sm no-print">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex items-center justify-center gap-2 text-xs font-bold">
          <i className="fa-solid fa-rotate fa-spin text-sky-100" />
          <span>
            {isEn
              ? `Syncing ${totalQueued || ''} offline change${totalQueued === 1 ? '' : 's'}...`
              : `${totalQueued || ''} ऑफ़लाइन प्रविष्टियाँ सिंक हो रही हैं...`}
          </span>
        </div>
      </div>
    );
  }

  // Case 3: Online with pending queued changes
  if (syncState.pendingCount > 0) {
    return (
      <div className="bg-gradient-to-r from-indigo-600 to-sky-600 text-white border-b border-indigo-700/40 shadow-sm no-print">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-bold min-w-0">
            <i className="fa-solid fa-cloud-arrow-up text-sky-200 text-sm shrink-0" />
            <span className="truncate">
              {isEn
                ? `${syncState.pendingCount} offline change${syncState.pendingCount === 1 ? '' : 's'} waiting to sync`
                : `${syncState.pendingCount} ऑफ़लाइन प्रविष्टियाँ सिंक होने के लिए तैयार हैं`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void flushOfflineQueue({ manual: true })}
            className="px-3 py-1 rounded-lg bg-white text-indigo-700 hover:bg-sky-50 font-black text-xs shadow-sm flex items-center gap-1.5 cursor-pointer transition active:scale-95 shrink-0"
          >
            <i className="fa-solid fa-rotate text-[11px]" />
            <span>{isEn ? 'Sync Now' : 'अभी सिंक करें'}</span>
          </button>
        </div>
      </div>
    );
  }

  // Case 4: Online with failed queued items
  if (syncState.failedCount > 0) {
    return (
      <div className="bg-rose-600 text-white border-b border-rose-700/40 shadow-sm no-print">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-bold min-w-0">
            <i className="fa-solid fa-triangle-exclamation text-amber-200 text-sm shrink-0" />
            <span className="truncate">
              {isEn
                ? `${syncState.failedCount} offline change${syncState.failedCount === 1 ? '' : 's'} could not sync`
                : `${syncState.failedCount} ऑफ़लाइन प्रविष्टियाँ सिंक नहीं हो सकीं`}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void retryFailedOfflineItems()}
              className="px-3 py-1 rounded-lg bg-white text-rose-700 hover:bg-rose-50 font-black text-xs shadow-sm flex items-center gap-1.5 cursor-pointer transition active:scale-95"
            >
              <i className="fa-solid fa-rotate-right text-[11px]" />
              <span>{isEn ? 'Retry' : 'पुनः प्रयास करें'}</span>
            </button>
            <button
              type="button"
              onClick={() => void clearSchoolOfflineQueue()}
              className="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center text-xs cursor-pointer transition"
              title={isEn ? 'Dismiss failed items' : 'हटाएं'}
              aria-label={isEn ? 'Dismiss failed items' : 'हटाएं'}
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Case 5: Brief success confirmation after syncing completes
  if (syncState.justSynced && syncState.lastSyncedCount > 0) {
    return (
      <div className="bg-emerald-50 border-b border-emerald-200 text-emerald-900 px-4 py-1.5 text-xs font-bold flex items-center justify-center gap-2 no-print">
        <i className="fa-solid fa-circle-check text-emerald-600 text-sm" />
        <span>
          {isEn
            ? `All ${syncState.lastSyncedCount} offline change${syncState.lastSyncedCount === 1 ? '' : 's'} synced successfully!`
            : `सभी ${syncState.lastSyncedCount} ऑफ़लाइन प्रविष्टियाँ सफलतापूर्वक सिंक हो गईं!`}
        </span>
      </div>
    );
  }

  return null;
};
