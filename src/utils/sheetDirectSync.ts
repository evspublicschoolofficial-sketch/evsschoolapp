import { getAppsScriptUrl } from './busTrackingService';
import { enqueueOfflineWrite, OfflineSyncCategory } from './offlineSyncQueue';

export interface DirectSheetResult {
  ok: boolean;
  error?: string;
  data?: any;
}

function parseGasText(text: string): { ok: boolean; error?: string; json?: any } {
  const trimmed = String(text || '').trim();
  if (!trimmed) return { ok: false, error: 'Google Apps Script से खाली जवाब मिला' };
  if (trimmed.startsWith('<')) {
    return {
      ok: false,
      error: 'Apps Script Deployment अनुमति (Who has access: Anyone) जाँचें',
    };
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && (parsed.status === 'error' || parsed.error || parsed.updated === false || parsed.ok === false)) {
      return {
        ok: false,
        error: String(
          parsed.message ||
            parsed.error ||
            (parsed.updated === false
              ? 'Google Sheet में रिकॉर्ड अपडेट नहीं हुआ (updated: false)'
              : 'Apps Script error')
        ),
        json: parsed,
      };
    }
    if (
      parsed &&
      (parsed.status === 'success' ||
        parsed.success === true ||
        parsed.updated ||
        parsed.created ||
        parsed.deleted)
    ) {
      return { ok: true, json: parsed };
    }
    return { ok: true, json: parsed };
  } catch {
    if (trimmed.toLowerCase().includes('success') || trimmed.toLowerCase().includes('updated')) {
      return { ok: true };
    }
    return { ok: false, error: trimmed.slice(0, 160) };
  }
}

export async function directPostToSheet(
  payload: Record<string, any>,
  overrideUrl?: string
): Promise<DirectSheetResult> {
  const targetUrl = (overrideUrl || getAppsScriptUrl() || '').trim();
  if (!targetUrl.startsWith('https://script.google.com/macros/s/')) {
    return { ok: false, error: 'अमान्य Google Apps Script URL' };
  }

  let lastError = '';

  // 1. Direct CORS-simple POST (text/plain;charset=utf-8 avoids preflight)
  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: AbortSignal.timeout(25000),
    });
    const text = await res.text();
    const check = parseGasText(text);
    if (res.ok && check.ok) {
      return { ok: true, data: check.json };
    }
    lastError = check.error || `HTTP ${res.status}`;
  } catch (err: any) {
    lastError = err?.message || 'Direct POST network error';
  }

  // 2. Fallback via doGet for actions that also support GET query params
  try {
    const action = String(payload?.action || '').trim();
    let getUrl = '';
    if (action === 'saveTeacherPerformance') {
      const recStr = typeof payload.record === 'string' ? payload.record : JSON.stringify(payload);
      getUrl = `${targetUrl}?action=saveTeacherPerformance&record=${encodeURIComponent(recStr)}`;
    } else if (action === 'saveSyllabusTopic') {
      const topStr = typeof payload.topic === 'string' ? payload.topic : JSON.stringify(payload);
      getUrl = `${targetUrl}?action=saveSyllabusTopic&topic=${encodeURIComponent(topStr)}`;
    } else if (action === 'saveSchoolHoliday') {
      const holStr = typeof payload.holiday === 'string' ? payload.holiday : JSON.stringify(payload);
      getUrl = `${targetUrl}?action=saveSchoolHoliday&holiday=${encodeURIComponent(holStr)}`;
    } else if (action === 'deleteSyllabusTopic' || action === 'deleteSchoolHoliday' || action === 'deleteExamMark' || action === 'deleteStudentSkillTag') {
      getUrl = `${targetUrl}?action=${encodeURIComponent(action)}&id=${encodeURIComponent(String(payload.id || ''))}`;
    } else if (action === 'saveStudentSkillTag') {
      const tagStr = typeof payload.tag === 'string' ? payload.tag : JSON.stringify(payload.tag || payload);
      const candidate = `${targetUrl}?action=saveStudentSkillTag&tag=${encodeURIComponent(tagStr)}`;
      if (candidate.length < 7500) getUrl = candidate;
    } else if (action === 'saveReportCardMeta') {
      const metaStr = typeof payload.meta === 'string' ? payload.meta : JSON.stringify(payload.meta || payload);
      const candidate = `${targetUrl}?action=saveReportCardMeta&meta=${encodeURIComponent(metaStr)}`;
      if (candidate.length < 7500) getUrl = candidate;
    } else if (action === 'saveExamMarksBatch') {
      const recStr = typeof payload.records === 'string' ? payload.records : JSON.stringify(payload.records || []);
      const candidate = `${targetUrl}?action=saveExamMarksBatch&records=${encodeURIComponent(recStr)}`;
      if (candidate.length < 7500) getUrl = candidate;
    } else if (action === 'saveExamSeatingDraft') {
      const draftStr =
        typeof payload.draftConfig === 'string'
          ? payload.draftConfig
          : JSON.stringify(payload.draftConfig || {});
      const candidate = `${targetUrl}?action=saveExamSeatingDraft&draftConfig=${encodeURIComponent(draftStr)}`;
      if (candidate.length < 7500) getUrl = candidate;
    } else if (action === 'saveReportCardAccess') {
      const accStr =
        typeof payload.accessConfig === 'string'
          ? payload.accessConfig
          : JSON.stringify(payload.accessConfig || {});
      const candidate = `${targetUrl}?action=saveReportCardAccess&accessConfig=${encodeURIComponent(accStr)}`;
      if (candidate.length < 7500) getUrl = candidate;
    } else if (action === 'saveReportCardDraft') {
      const drStr =
        typeof payload.draft === 'string' ? payload.draft : JSON.stringify(payload.draft || {});
      const candidate = `${targetUrl}?action=saveReportCardDraft&draft=${encodeURIComponent(drStr)}`;
      if (candidate.length < 7500) getUrl = candidate;
    } else if (action === 'assignTeacherClass' || action === 'updateUserClass') {
      const params = new URLSearchParams({
        action: 'assignTeacherClass',
        user_id: String(payload.user_id || payload.userId || ''),
        assigned_class: String(payload.assigned_class || payload.assignedClass || ''),
      });
      if (payload.name || payload.userName) params.set('name', String(payload.name || payload.userName));
      if (payload.username) params.set('username', String(payload.username));
      const candidate = `${targetUrl}?${params.toString()}`;
      if (candidate.length < 7500) getUrl = candidate;
    } else if (action === 'saveTeacherProfile') {
      const params = new URLSearchParams({
        action: 'saveTeacherProfile',
        user_id: String(payload.user_id || payload.userId || ''),
        assigned_subjects: String(payload.assigned_subjects || ''),
        department: String(payload.department || ''),
      });
      const photoVal = String(payload.teacher_photo || '');
      if (!photoVal || (!photoVal.startsWith('data:') && photoVal.length < 1500)) {
        params.set('teacher_photo', photoVal);
      }
      if (payload.user_name || payload.userName || payload.name) {
        params.set('user_name', String(payload.user_name || payload.userName || payload.name));
      }
      if (payload.username) params.set('username', String(payload.username));
      const candidate = `${targetUrl}?${params.toString()}`;
      if (candidate.length < 7500 && !photoVal.startsWith('data:')) {
        getUrl = candidate;
      }
    } else if (action === 'submitTeacherAssignment') {
      const params = new URLSearchParams({
        action: 'submitTeacherAssignment',
        assignmentId: String(payload.assignmentId || ''),
        teacherId: String(payload.teacherId || ''),
        teacherName: String(payload.teacherName || ''),
        note: String(payload.note || ''),
        submittedAt: String(payload.submittedAt || ''),
      });
      if (payload.assignmentMeta) {
        params.set(
          'assignmentMeta',
          typeof payload.assignmentMeta === 'string'
            ? payload.assignmentMeta
            : JSON.stringify(payload.assignmentMeta)
        );
      }
      const candidate = `${targetUrl}?${params.toString()}`;
      if (candidate.length < 7500) getUrl = candidate;
    } else if (action === 'saveTeacherPeriodProposals') {
      const propStr =
        typeof payload.proposals === 'string'
          ? payload.proposals
          : JSON.stringify(payload.proposals || []);
      const params = new URLSearchParams({
        action: 'saveTeacherPeriodProposals',
        sessionId: String(payload.sessionId || '2026-27'),
        teacherId: String(payload.teacherId || ''),
        teacherName: String(payload.teacherName || ''),
        proposals: propStr,
      });
      const candidate = `${targetUrl}?${params.toString()}`;
      if (candidate.length < 7500) getUrl = candidate;
    } else if (action === 'deleteUser') {
      const params = new URLSearchParams({
        action: 'deleteUser',
        user_id: String(payload.user_id || payload.userId || ''),
        username: String(payload.username || ''),
      });
      const candidate = `${targetUrl}?${params.toString()}`;
      if (candidate.length < 7500) getUrl = candidate;
    }

    if (getUrl) {
      const gRes = await fetch(getUrl, {
        redirect: 'follow',
        signal: AbortSignal.timeout(12000),
      });
      const gText = await gRes.text();
      const gCheck = parseGasText(gText);
      if (gRes.ok && gCheck.ok) {
        return { ok: true, data: gCheck.json };
      }
      lastError = gCheck.error || lastError || `HTTP ${gRes.status}`;
    }
  } catch (err: any) {
    lastError = lastError || err?.message || 'Direct GET fallback error';
  }

  if (/argument too large|maximum size|exceeded/i.test(lastError)) {
    lastError = 'डेटा आकार Apps Script की 9KB सीमा से अधिक है — कृपया Apps Script अपडेट करें या कम प्रविष्टियाँ एक साथ भेजें।';
  }

  return { ok: false, error: lastError || 'Google Sheet से कनेक्ट नहीं हो सका' };
}

export async function directGetFromSheet(
  action: string,
  overrideUrl?: string
): Promise<{ ok: boolean; json?: any; error?: string }> {
  const targetUrl = (overrideUrl || getAppsScriptUrl() || '').trim();
  if (!targetUrl.startsWith('https://script.google.com/macros/s/')) {
    return { ok: false, error: 'अमान्य Google Apps Script URL' };
  }
  try {
    const serverRes = await fetch(`/api/apps-script-get?action=${encodeURIComponent(action)}&_t=${Date.now()}`, {
      headers: { 'x-apps-script-url': targetUrl },
      signal: AbortSignal.timeout(18000),
    });
    if (serverRes.ok) {
      const ct = serverRes.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const proxyPayload = await serverRes.json().catch(() => null);
        if (proxyPayload?.success && proxyPayload?.data && proxyPayload.data.status !== 'error') {
          return { ok: true, json: proxyPayload.data };
        }
      }
    }
  } catch {}
  try {
    const res = await fetch(`${targetUrl}?action=${encodeURIComponent(action)}&_t=${Date.now()}`, {
      redirect: 'follow',
      signal: AbortSignal.timeout(18000),
    });
    const text = await res.text();
    const check = parseGasText(text);
    if (!res.ok || !check.ok) {
      return { ok: false, error: check.error || `HTTP ${res.status}` };
    }
    return { ok: true, json: check.json };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Google Sheet से डेटा नहीं मिल सका' };
  }
}

export async function dualSyncWriteToSheet(params: {
  apiPath: string;
  method?: 'POST' | 'DELETE';
  apiBody?: Record<string, any>;
  directPayload: Record<string, any>;
  overrideUrl?: string;
  extraHeaders?: Record<string, string>;
  skipOfflineQueue?: boolean;
  offlineQueue?:
    | false
    | {
        category?: OfflineSyncCategory;
        dedupeKey?: string;
        labelHi?: string;
        labelEn?: string;
      };
}): Promise<{
  serverOk: boolean;
  sheetSynced: boolean;
  sheetError?: string;
  data?: any;
  queuedOffline?: boolean;
}> {
  const activeUrl = (params.overrideUrl || getAppsScriptUrl() || '').trim();
  const actionName = String(params.directPayload?.action || '');
  const canAutoQueue =
    !params.skipOfflineQueue &&
    params.offlineQueue !== false &&
    !/deleteUser/i.test(actionName);

  const enqueueNow = async () => {
    const queueMeta = typeof params.offlineQueue === 'object' ? params.offlineQueue : undefined;
    await enqueueOfflineWrite({
      category: queueMeta?.category || 'sheet_write',
      dedupeKey: queueMeta?.dedupeKey,
      endpoint: params.apiPath,
      method: params.method || 'POST',
      body: params.apiBody,
      directPayload: params.directPayload,
      appsScriptUrl: activeUrl,
      extraHeaders: params.extraHeaders,
      labelHi: queueMeta?.labelHi,
      labelEn: queueMeta?.labelEn,
      mode: 'dual_sheet',
    });
  };

  if (canAutoQueue && typeof navigator !== 'undefined' && navigator.onLine === false) {
    await enqueueNow();
    return {
      serverOk: false,
      sheetSynced: false,
      queuedOffline: true,
      sheetError: 'Offline — saved locally and queued for auto-sync',
    };
  }

  let serverOk = false;
  let serverData: any = null;
  let serverError = '';
  let transientServerFailure = false;

  try {
    const res = await fetch(params.apiPath, {
      method: params.method || 'POST',
      credentials: 'include',
      headers: {
        ...(params.method !== 'DELETE' ? { 'Content-Type': 'application/json' } : {}),
        'X-Requested-With': 'XMLHttpRequest',
        'x-apps-script-url': activeUrl,
        ...(params.extraHeaders || {}),
      },
      body: params.method === 'DELETE' ? undefined : JSON.stringify({ ...(params.apiBody || {}), appsScriptUrl: activeUrl }),
      signal: AbortSignal.timeout(28000),
    });

    if (res.ok) {
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        serverData = await res.json().catch(() => null);
        if (serverData) {
          serverOk = true;
          if (serverData.sheetSynced === true || serverData.sheetQueued === true) {
            return {
              serverOk: true,
              sheetSynced: true,
              data: serverData,
            };
          }
          serverError = serverData.sheetError || '';
        }
      } else {
        serverError = 'सर्वर ने JSON के बजाय HTML उत्तर दिया';
        transientServerFailure = true;
      }
    } else {
      if (res.status >= 500 || res.status === 408 || res.status === 429) {
        transientServerFailure = true;
      }
      const errJson = await res.json().catch(() => null);
      serverError = errJson?.error || errJson?.sheetError || `सर्वर त्रुटि (${res.status})`;
    }
  } catch (err: any) {
    serverError = err?.message || 'सर्वर से कनेक्शन टाइमआउट';
    transientServerFailure = true;
  }

  // Fallback: direct browser -> Google Apps Script sync (works even on standalone / Shared tabs or server timeout)
  const directRes = await directPostToSheet(params.directPayload, activeUrl);
  if (directRes.ok) {
    return {
      serverOk,
      sheetSynced: true,
      data: serverData || directRes.data,
    };
  }

  // If offline or server had network/5xx failure and direct Sheet write also failed, queue for auto-sync
  if (
    canAutoQueue &&
    !serverOk &&
    (transientServerFailure || (typeof navigator !== 'undefined' && navigator.onLine === false))
  ) {
    await enqueueNow();
    return {
      serverOk: false,
      sheetSynced: false,
      queuedOffline: true,
      sheetError: directRes.error || serverError || 'Queued for offline sync',
      data: serverData,
    };
  }

  return {
    serverOk,
    sheetSynced: false,
    sheetError: directRes.error || serverError || 'Google Sheet सिंक विफल',
    data: serverData,
  };
}
