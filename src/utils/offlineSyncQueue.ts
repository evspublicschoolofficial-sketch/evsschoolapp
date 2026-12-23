import { getSchoolConfig } from '../config/schoolConfig';

export type OfflineSyncCategory =
  | 'student_attendance'
  | 'student_behavior'
  | 'staff_attendance'
  | 'homework'
  | 'homework_tracker'
  | 'exam_marks'
  | 'report_card'
  | 'sheet_write';

export interface OfflineQueueItem {
  id: string;
  schoolId: string;
  category: OfflineSyncCategory;
  dedupeKey?: string;
  endpoint: string;
  method: 'POST' | 'DELETE';
  body?: Record<string, any>;
  forwardPayload?: Record<string, any>;
  directPayload?: Record<string, any>;
  appsScriptUrl?: string;
  extraHeaders?: Record<string, string>;
  labelHi?: string;
  labelEn?: string;
  mode: 'standard' | 'dual_sheet';
  createdAt: number;
  updatedAt: number;
  retries: number;
  status: 'pending' | 'failed';
  lastError?: string;
}

export interface OfflineSyncState {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  failedCount: number;
  lastSyncedCount: number;
  lastSyncedAt: number | null;
  justSynced: boolean;
  lastError: string | null;
  schoolId: string;
}

const DB_NAME = 'school_erp_offline_queue_v1';
const DB_VERSION = 1;
const STORE_NAME = 'queue';
const LS_FALLBACK_KEY = 'school_erp_offline_queue_fallback_v1';
const MAX_AUTO_RETRIES = 5;
const SYNC_INTERVAL_MS = 30000;

type Listener = (state: OfflineSyncState) => void;

const listeners = new Set<Listener>();
let dbPromise: Promise<IDBDatabase | null> | null = null;
let initialized = false;
let flushInFlight = false;
let syncTimer: number | null = null;
let justSyncedTimer: number | null = null;

function getActiveSchoolId(): string {
  try {
    const code = String(getSchoolConfig()?.schoolCode || 'EVS')
      .trim()
      .toUpperCase();
    return code || 'EVS';
  } catch {
    return 'EVS';
  }
}

let state: OfflineSyncState = {
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
  isSyncing: false,
  pendingCount: 0,
  failedCount: 0,
  lastSyncedCount: 0,
  lastSyncedAt: null,
  justSynced: false,
  lastError: null,
  schoolId: getActiveSchoolId(),
};

function notify() {
  const snapshot: OfflineSyncState = { ...state };
  listeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {}
  });
}

function setState(patch: Partial<OfflineSyncState>) {
  state = { ...state, ...patch };
  notify();
}

function openQueueDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('schoolId', 'schoolId', { unique: false });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function readLocalFallback(): OfflineQueueItem[] {
  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalFallback(items: OfflineQueueItem[]): void {
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(items));
  } catch {}
}

async function getAllItemsForSchool(schoolId: string): Promise<OfflineQueueItem[]> {
  const db = await openQueueDB();
  if (!db) {
    return readLocalFallback()
      .filter((item) => item.schoolId === schoolId)
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('schoolId');
      const req = index.getAll(IDBKeyRange.only(schoolId));
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as OfflineQueueItem[]) : [];
        list.sort((a, b) => a.createdAt - b.createdAt);
        resolve(list);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function putQueueItem(item: OfflineQueueItem): Promise<void> {
  const db = await openQueueDB();
  if (!db) {
    const list = readLocalFallback().filter((i) => i.id !== item.id);
    list.push(item);
    writeLocalFallback(list);
    return;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function deleteQueueItem(id: string): Promise<void> {
  const db = await openQueueDB();
  if (!db) {
    writeLocalFallback(readLocalFallback().filter((i) => i.id !== id));
    return;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function refreshOfflineQueueCounts(): Promise<void> {
  const schoolId = getActiveSchoolId();
  const items = await getAllItemsForSchool(schoolId);
  const pendingCount = items.filter((i) => i.status === 'pending').length;
  const failedCount = items.filter((i) => i.status === 'failed').length;
  const lastErr = items.find((i) => i.status === 'failed' && i.lastError)?.lastError || null;
  setState({
    schoolId,
    pendingCount,
    failedCount,
    lastError: failedCount > 0 ? lastErr : null,
  });
}

function makeItemId(category: OfflineSyncCategory, schoolId: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${schoolId}_${category}_${Date.now()}_${rand}`;
}

export interface EnqueueOfflineWriteInput {
  category: OfflineSyncCategory;
  dedupeKey?: string;
  endpoint: string;
  method?: 'POST' | 'DELETE';
  body?: Record<string, any>;
  forwardPayload?: Record<string, any>;
  directPayload?: Record<string, any>;
  appsScriptUrl?: string;
  extraHeaders?: Record<string, string>;
  labelHi?: string;
  labelEn?: string;
  mode?: 'standard' | 'dual_sheet';
}

export async function enqueueOfflineWrite(input: EnqueueOfflineWriteInput): Promise<OfflineQueueItem> {
  const schoolId = getActiveSchoolId();
  const now = Date.now();
  let id = makeItemId(input.category, schoolId);
  let createdAt = now;

  // Coalesce rapid offline edits for the same entity (e.g., same student/date attendance toggle)
  if (input.dedupeKey) {
    const existing = await getAllItemsForSchool(schoolId);
    const match = existing.find((item) => item.dedupeKey === input.dedupeKey);
    if (match) {
      id = match.id;
      createdAt = match.createdAt;
    }
  }

  const record: OfflineQueueItem = {
    id,
    schoolId,
    category: input.category,
    dedupeKey: input.dedupeKey,
    endpoint: input.endpoint,
    method: input.method || 'POST',
    body: input.body,
    forwardPayload: input.forwardPayload,
    directPayload: input.directPayload,
    appsScriptUrl: input.appsScriptUrl,
    extraHeaders: input.extraHeaders,
    labelHi: input.labelHi,
    labelEn: input.labelEn,
    mode: input.mode || 'standard',
    createdAt,
    updatedAt: now,
    retries: 0,
    status: 'pending',
  };

  await putQueueItem(record);
  await refreshOfflineQueueCounts();
  return record;
}

function isValidGasUrl(url?: string): boolean {
  return Boolean(url && url.trim().startsWith('https://script.google.com/macros/s/'));
}

async function tryDirectGasPost(payload: Record<string, any>, url?: string): Promise<boolean> {
  if (!isValidGasUrl(url)) return false;
  try {
    const res = await fetch(url!.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return false;
    const text = await res.text();
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('<')) return false;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && (parsed.status === 'error' || parsed.ok === false || parsed.updated === false)) {
        return false;
      }
      return true;
    } catch {
      return /success|updated/i.test(trimmed);
    }
  } catch {
    return false;
  }
}

async function processQueueItem(
  item: OfflineQueueItem
): Promise<{ ok: boolean; permanent?: boolean; error?: string }> {
  const activeUrl = (item.appsScriptUrl || '').trim();
  const isDelete = item.method === 'DELETE';

  try {
    const headers: Record<string, string> = {
      ...(!isDelete ? { 'Content-Type': 'application/json' } : {}),
      'X-Requested-With': 'XMLHttpRequest',
      ...(activeUrl ? { 'x-apps-script-url': activeUrl } : {}),
      ...(item.extraHeaders || {}),
    };

    const res = await fetch(item.endpoint, {
      method: item.method,
      credentials: 'include',
      headers,
      body: isDelete
        ? undefined
        : JSON.stringify(
            item.mode === 'dual_sheet' && activeUrl
              ? { ...(item.body || {}), appsScriptUrl: activeUrl }
              : item.body || {}
          ),
      signal: AbortSignal.timeout(25000),
    });

    if (res.ok) {
      if (item.mode === 'dual_sheet') {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const data = await res.json().catch(() => null);
          if (data && (data.sheetSynced === true || data.sheetQueued === true)) {
            return { ok: true };
          }
          // Server saved locally, also try direct Apps Script if payload provided
          if (item.directPayload && (await tryDirectGasPost(item.directPayload, activeUrl))) {
            return { ok: true };
          }
          if (data) return { ok: true };
        }
      } else {
        // Optional secondary forwarder best-effort (never fail if main server endpoint accepted)
        if (item.forwardPayload) {
          fetch('/api/forward-apps-script', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item.forwardPayload),
          }).catch(() => {});
        }
        return { ok: true };
      }
    }

    // Permanent client/auth error (do not infinitely spin retries)
    if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
      // For standard sheet-backed actions, try direct Apps Script fallback if configured
      if (item.directPayload && (await tryDirectGasPost(item.directPayload, activeUrl))) {
        return { ok: true };
      }
      return {
        ok: false,
        permanent: true,
        error: `HTTP ${res.status}`,
      };
    }

    // Transient server error (5xx / 429 / 408) -> try direct Apps Script fallback
    if (item.directPayload && (await tryDirectGasPost(item.directPayload, activeUrl))) {
      return { ok: true };
    }
    return { ok: false, error: `HTTP ${res.status}` };
  } catch (err: any) {
    // Network error/timeout -> try direct Apps Script fallback if online
    if (typeof navigator !== 'undefined' && navigator.onLine && item.directPayload) {
      if (await tryDirectGasPost(item.directPayload, activeUrl)) {
        return { ok: true };
      }
    }
    return { ok: false, error: err?.message || 'Network error' };
  }
}

export async function flushOfflineQueue(options?: {
  includeFailed?: boolean;
  manual?: boolean;
}): Promise<{ synced: number; remaining: number; failed: number }> {
  if (flushInFlight) {
    return { synced: 0, remaining: state.pendingCount, failed: state.failedCount };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setState({ isOnline: false });
    await refreshOfflineQueueCounts();
    return { synced: 0, remaining: state.pendingCount, failed: state.failedCount };
  }

  flushInFlight = true;
  const schoolId = getActiveSchoolId();
  setState({ isSyncing: true, isOnline: true, schoolId });

  let synced = 0;
  try {
    const items = await getAllItemsForSchool(schoolId);
    const targets = items.filter((item) =>
      options?.includeFailed ? item.status === 'pending' || item.status === 'failed' : item.status === 'pending'
    );

    for (const item of targets) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setState({ isOnline: false });
        break;
      }

      const result = await processQueueItem(item);
      if (result.ok) {
        await deleteQueueItem(item.id);
        synced += 1;
      } else {
        const nextRetries = item.retries + 1;
        const shouldFail = Boolean(result.permanent) || nextRetries >= MAX_AUTO_RETRIES;
        await putQueueItem({
          ...item,
          retries: nextRetries,
          status: shouldFail ? 'failed' : 'pending',
          lastError: result.error || 'Sync failed',
          updatedAt: Date.now(),
        });
      }
    }
  } finally {
    flushInFlight = false;
    await refreshOfflineQueueCounts();
    if (synced > 0) {
      if (justSyncedTimer) window.clearTimeout(justSyncedTimer);
      setState({
        isSyncing: false,
        lastSyncedCount: synced,
        lastSyncedAt: Date.now(),
        justSynced: true,
      });
      justSyncedTimer = window.setTimeout(() => {
        setState({ justSynced: false });
      }, 4500);
    } else {
      setState({ isSyncing: false });
    }
  }

  return {
    synced,
    remaining: state.pendingCount,
    failed: state.failedCount,
  };
}

export async function retryFailedOfflineItems(): Promise<void> {
  await flushOfflineQueue({ includeFailed: true, manual: true });
}

export async function clearSchoolOfflineQueue(): Promise<void> {
  const schoolId = getActiveSchoolId();
  const items = await getAllItemsForSchool(schoolId);
  for (const item of items) {
    await deleteQueueItem(item.id);
  }
  await refreshOfflineQueueCounts();
}

/**
 * Helper for App.tsx handlers:
 * - If offline, skips network fetch immediately and saves into IndexedDB sync queue.
 * - If online, posts to the server (+ optional forwarder & direct Apps Script).
 * - If network error or 5xx occurs and direct Apps Script fallback doesn't succeed,
 *   automatically queues the operation for retry when connectivity stabilizes.
 */
export async function sendOrQueueAction(params: {
  category: OfflineSyncCategory;
  dedupeKey?: string;
  endpoint: string;
  method?: 'POST' | 'DELETE';
  body?: Record<string, any>;
  forwardPayload?: Record<string, any>;
  directPayload?: Record<string, any>;
  appsScriptUrl?: string;
  extraHeaders?: Record<string, string>;
  getFallbackUrl?: string;
  labelHi?: string;
  labelEn?: string;
}): Promise<{ synced: boolean; queued: boolean; response?: Response }> {
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  if (isOffline) {
    await enqueueOfflineWrite({
      category: params.category,
      dedupeKey: params.dedupeKey,
      endpoint: params.endpoint,
      method: params.method,
      body: params.body,
      forwardPayload: params.forwardPayload,
      directPayload: params.directPayload,
      appsScriptUrl: params.appsScriptUrl,
      extraHeaders: params.extraHeaders,
      labelHi: params.labelHi,
      labelEn: params.labelEn,
      mode: 'standard',
    });
    return { synced: false, queued: true };
  }

  let serverOk = false;
  let response: Response | undefined;
  let shouldQueue = false;

  try {
    response = await fetch(params.endpoint, {
      method: params.method || 'POST',
      headers: {
        ...(params.method !== 'DELETE' ? { 'Content-Type': 'application/json' } : {}),
        ...(params.extraHeaders || {}),
      },
      body: params.method === 'DELETE' ? undefined : JSON.stringify(params.body || {}),
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) {
      serverOk = true;
    } else if (response.status >= 500 || response.status === 408 || response.status === 429) {
      shouldQueue = true;
    }
  } catch {
    shouldQueue = true;
  }

  if (serverOk) {
    if (params.forwardPayload) {
      fetch('/api/forward-apps-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params.forwardPayload),
      }).catch(() => {});
    }
    if (params.directPayload && isValidGasUrl(params.appsScriptUrl)) {
      fetch(params.appsScriptUrl!.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(params.directPayload),
      }).catch(() => {});
    }
    if (params.getFallbackUrl) {
      fetch(params.getFallbackUrl).catch(() => {});
    }
    return { synced: true, queued: false, response };
  }

  if (shouldQueue) {
    // Try direct Apps Script before queueing
    if (params.directPayload && (await tryDirectGasPost(params.directPayload, params.appsScriptUrl))) {
      return { synced: true, queued: false, response };
    }
    await enqueueOfflineWrite({
      category: params.category,
      dedupeKey: params.dedupeKey,
      endpoint: params.endpoint,
      method: params.method,
      body: params.body,
      forwardPayload: params.forwardPayload,
      directPayload: params.directPayload,
      appsScriptUrl: params.appsScriptUrl,
      extraHeaders: params.extraHeaders,
      labelHi: params.labelHi,
      labelEn: params.labelEn,
      mode: 'standard',
    });
    return { synced: false, queued: true, response };
  }

  return { synced: false, queued: false, response };
}

export function getOfflineSyncState(): OfflineSyncState {
  return { ...state };
}

export function subscribeOfflineSync(listener: Listener): () => void {
  listeners.add(listener);
  listener({ ...state });
  return () => {
    listeners.delete(listener);
  };
}

export function initOfflineSync(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const handleOnline = () => {
    setState({ isOnline: true });
    void flushOfflineQueue();
  };

  const handleOffline = () => {
    setState({ isOnline: false, isSyncing: false });
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible' && navigator.onLine !== false) {
      void refreshOfflineQueueCounts().then(() => {
        if (state.pendingCount > 0) {
          void flushOfflineQueue();
        }
      });
    }
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  document.addEventListener('visibilitychange', handleVisibility);

  // Initial count read and auto-flush if already online
  void refreshOfflineQueueCounts().then(() => {
    if (navigator.onLine !== false && state.pendingCount > 0) {
      void flushOfflineQueue();
    }
  });

  // Periodic background retry when online and items are queued
  if (syncTimer) window.clearInterval(syncTimer);
  syncTimer = window.setInterval(() => {
    const activeSchool = getActiveSchoolId();
    if (activeSchool !== state.schoolId) {
      void refreshOfflineQueueCounts();
    }
    if (navigator.onLine !== false && state.pendingCount > 0 && !flushInFlight) {
      void flushOfflineQueue();
    }
  }, SYNC_INTERVAL_MS);
}
