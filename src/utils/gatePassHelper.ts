import type { GatePassConfig, GatePassRecord } from '../types/gatePass';
import { getAppsScriptUrl } from './busTrackingService';
import { getStaffAuthHeaders } from './feeRecoveryHelper';
import { getSchoolConfig } from '../config/schoolConfig';
import { openWhatsappAlert } from './whatsappReminders';

export const DEFAULT_GATE_PASS_CONFIG: GatePassConfig = {
  otpMode: 'free_hybrid',
  guardPortalEnabled: true,
  otpExpiryMinutes: 15,
  maxWrongAttempts: 5,
  allowWalkInAtGate: true,
  allowTeacherApproval: true,
  allowTeacherVerifyExit: true,
  smsProviderConfigured: false,
  smsProviderName: '',
};

const GATE_PASS_CFG_CACHE_KEY = 'evs_gate_pass_config_v1';

export function loadLocalGatePassConfig(): GatePassConfig {
  try {
    const raw = localStorage.getItem(GATE_PASS_CFG_CACHE_KEY);
    if (raw) {
      return { ...DEFAULT_GATE_PASS_CONFIG, ...JSON.parse(raw) };
    }
  } catch {}
  return DEFAULT_GATE_PASS_CONFIG;
}

export function saveLocalGatePassConfig(cfg: GatePassConfig) {
  try {
    localStorage.setItem(GATE_PASS_CFG_CACHE_KEY, JSON.stringify(cfg));
  } catch {}
}

export async function fetchGatePassConfig(): Promise<GatePassConfig> {
  try {
    const activeUrl = (getAppsScriptUrl() || '').trim();
    const res = await fetch(`/api/gate-passes/config?_t=${Date.now()}`, {
      credentials: 'include',
      headers: {
        'Cache-Control': 'no-cache',
        ...(activeUrl ? { 'x-apps-script-url': activeUrl } : {}),
      },
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.config) {
        const merged = { ...DEFAULT_GATE_PASS_CONFIG, ...data.config };
        saveLocalGatePassConfig(merged);
        return merged;
      }
    }
  } catch {}
  return loadLocalGatePassConfig();
}

export async function saveGatePassConfig(
  patch: Partial<GatePassConfig>
): Promise<{ ok: boolean; config?: GatePassConfig; error?: string }> {
  try {
    const res = await fetch('/api/gate-passes/config', {
      method: 'POST',
      credentials: 'include',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data?.config) {
      const merged = { ...DEFAULT_GATE_PASS_CONFIG, ...data.config };
      saveLocalGatePassConfig(merged);
      return { ok: true, config: merged };
    }
    return { ok: false, error: data?.error || 'सेटिंग्स सेव नहीं हो सकीं' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'नेटवर्क त्रुटि' };
  }
}

export async function fetchGatePasses(params?: {
  forceRefresh?: boolean;
  studentId?: string;
}): Promise<{
  ok: boolean;
  passes: GatePassRecord[];
  config: GatePassConfig;
  error?: string;
}> {
  try {
    const activeUrl = (getAppsScriptUrl() || '').trim();
    const qs = new URLSearchParams();
    if (params?.forceRefresh) qs.set('refresh', '1');
    if (params?.studentId) qs.set('studentId', params.studentId);
    qs.set('_t', String(Date.now()));
    const res = await fetch(`/api/gate-passes?${qs.toString()}`, {
      credentials: 'include',
      headers: {
        ...getStaffAuthHeaders(false),
        ...(activeUrl ? { 'x-apps-script-url': activeUrl } : {}),
      },
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      const cfg = { ...DEFAULT_GATE_PASS_CONFIG, ...(data.config || {}) };
      saveLocalGatePassConfig(cfg);
      return {
        ok: true,
        passes: Array.isArray(data.passes) ? data.passes : [],
        config: cfg,
      };
    }
    return {
      ok: false,
      passes: [],
      config: loadLocalGatePassConfig(),
      error: data?.error || `HTTP ${res.status}`,
    };
  } catch (err: any) {
    return {
      ok: false,
      passes: [],
      config: loadLocalGatePassConfig(),
      error: err?.message || 'कनेक्शन त्रुटि',
    };
  }
}

export async function requestGatePass(payload: {
  studentId: string;
  studentName?: string;
  className?: string;
  pickupPersonName: string;
  pickupRelation: string;
  pickupMobile?: string;
  reason: string;
  mode?: 'parent_request' | 'staff_issue' | 'guard_walkin';
  autoApprove?: boolean;
}): Promise<{
  ok: boolean;
  pass?: GatePassRecord;
  config?: GatePassConfig;
  error?: string;
}> {
  try {
    const activeUrl = (getAppsScriptUrl() || '').trim();
    const res = await fetch('/api/gate-passes/request', {
      method: 'POST',
      credentials: 'include',
      headers: {
        ...getStaffAuthHeaders(true),
        ...(activeUrl ? { 'x-apps-script-url': activeUrl } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data?.pass) {
      return { ok: true, pass: data.pass, config: data.config };
    }
    return { ok: false, error: data?.error || 'Gate Pass अनुरोध विफल रहा' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'नेटवर्क त्रुटि' };
  }
}

export async function approveGatePass(passId: string): Promise<{
  ok: boolean;
  pass?: GatePassRecord;
  error?: string;
}> {
  try {
    const res = await fetch(`/api/gate-passes/${encodeURIComponent(passId)}/approve`, {
      method: 'POST',
      credentials: 'include',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(12000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data?.pass) {
      return { ok: true, pass: data.pass };
    }
    return { ok: false, error: data?.error || 'Approve नहीं हो सका' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'नेटवर्क त्रुटि' };
  }
}

export async function rejectGatePass(
  passId: string,
  reason: string
): Promise<{
  ok: boolean;
  pass?: GatePassRecord;
  error?: string;
}> {
  try {
    const res = await fetch(`/api/gate-passes/${encodeURIComponent(passId)}/reject`, {
      method: 'POST',
      credentials: 'include',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify({ reason }),
      signal: AbortSignal.timeout(12000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data?.pass) {
      return { ok: true, pass: data.pass };
    }
    return { ok: false, error: data?.error || 'Reject नहीं हो सका' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'नेटवर्क त्रुटि' };
  }
}

export async function verifyGatePassExit(payload: {
  otpCode?: string;
  qrToken?: string;
  passId?: string;
  confirmExit?: boolean;
}): Promise<{
  ok: boolean;
  previewOnly?: boolean;
  pass?: GatePassRecord;
  error?: string;
  remainingAttempts?: number;
}> {
  try {
    const res = await fetch('/api/gate-passes/verify', {
      method: 'POST',
      credentials: 'include',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data?.pass) {
      return {
        ok: true,
        previewOnly: Boolean(data.previewOnly),
        pass: data.pass,
      };
    }
    return {
      ok: false,
      error: data?.error || 'OTP या QR सत्यापन विफल रहा',
      remainingAttempts: data?.remainingAttempts,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'नेटवर्क त्रुटि' };
  }
}

export async function resendGatePassWalkInOtp(passId: string): Promise<{
  ok: boolean;
  pass?: GatePassRecord;
  error?: string;
}> {
  try {
    const res = await fetch(`/api/gate-passes/${encodeURIComponent(passId)}/resend-otp`, {
      method: 'POST',
      credentials: 'include',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(12000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data?.pass) {
      return { ok: true, pass: data.pass };
    }
    return { ok: false, error: data?.error || 'OTP दोबारा नहीं भेजा जा सका' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'नेटवर्क त्रुटि' };
  }
}

export function buildGatePassOtpWhatsappMessage(pass: GatePassRecord): string {
  const schoolName = getSchoolConfig().schoolDisplayName || 'School';
  return (
    `*${schoolName} — Early Gate Pass OTP*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `👤 *Student:* *${pass.studentName}* (${pass.className})\n` +
    `🪪 *Pass ID:* ${pass.id}\n` +
    `🤝 *Pickup Person:* ${pass.pickupPersonName} (${pass.pickupRelation})\n` +
    `📝 *Reason:* ${pass.reason}\n\n` +
    `🔐 *One-Time Gate OTP:* *${pass.otpCode || 'CHECK-APP'}*\n` +
    `⏳ *Valid Till:* ${pass.otpExpiresAt}\n\n` +
    `⚠️ कृपया यह OTP केवल स्कूल गेट/अध्यापक को बच्चे की छुट्टी सत्यापित करने के लिए ही बताएं।\n` +
    `_(Please share this OTP only with the school gatekeeper/teacher for verified pickup.)_`
  );
}

export function buildGatePassExitWhatsappMessage(pass: GatePassRecord): string {
  const schoolName = getSchoolConfig().schoolDisplayName || 'School';
  return (
    `*${schoolName} — Gate Exit Confirmation ✅*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `सूचित किया जाता है कि आपके बच्चे *${pass.studentName}* (${pass.className}) को *${pass.exitTime || 'अभी'}* पर सुरक्षित गेट पास (*${pass.id}*) के साथ विद्यालय से छुट्टी दे दी गई है।\n\n` +
    `🤝 *Pickup By:* ${pass.pickupPersonName} (${pass.pickupRelation})\n` +
    `🛡️ *Verified By:* ${pass.verifiedBy || 'School Staff'}\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_${schoolName}_`
  );
}

export function sendGatePassOtpViaWhatsapp(pass: GatePassRecord, senderName = 'School Staff') {
  const msg = buildGatePassOtpWhatsappMessage(pass);
  openWhatsappAlert(pass.parentMobile, msg, {
    alertType: 'WhatsApp Alert',
    recipientType: 'Parent',
    recipientId: pass.studentId,
    recipientName: pass.studentName,
    classOrRole: pass.className,
    sentBy: senderName,
    summary: `Gate Pass OTP (${pass.id}) sent for ${pass.studentName}`,
  });
}

export function sendGatePassExitViaWhatsapp(pass: GatePassRecord, senderName = 'School Gate') {
  const msg = buildGatePassExitWhatsappMessage(pass);
  openWhatsappAlert(pass.parentMobile, msg, {
    alertType: 'WhatsApp Alert',
    recipientType: 'Parent',
    recipientId: pass.studentId,
    recipientName: pass.studentName,
    classOrRole: pass.className,
    sentBy: senderName,
    summary: `Gate Pass Exit confirmed (${pass.id}) for ${pass.studentName}`,
  });
}
