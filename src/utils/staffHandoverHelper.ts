import type {
  StaffDeactivationEntry,
  StaffHandoverRecord,
  SubmitStaffHandoverPayload,
} from '../types/staffHandover';
import type { SchoolProfileConfig } from '../config/schoolConfig';
import { getStaffAuthHeaders } from './feeRecoveryHelper';
import { formatIndianDate } from './certificateHelper';

const CACHE_KEY_PREFIX = 'school_staff_handover_cache_v1_';

interface CachedState {
  deactivated: StaffDeactivationEntry[];
  handovers: StaffHandoverRecord[];
}

function readCache(schoolCode: string): CachedState {
  try {
    const raw = localStorage.getItem(`${CACHE_KEY_PREFIX}${schoolCode}`);
    if (!raw) return { deactivated: [], handovers: [] };
    const parsed = JSON.parse(raw);
    return {
      deactivated: Array.isArray(parsed?.deactivated) ? parsed.deactivated : [],
      handovers: Array.isArray(parsed?.handovers) ? parsed.handovers : [],
    };
  } catch {
    return { deactivated: [], handovers: [] };
  }
}

function writeCache(schoolCode: string, state: CachedState): void {
  try {
    localStorage.setItem(`${CACHE_KEY_PREFIX}${schoolCode}`, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export const STAFF_HANDOVER_UPDATED_EVENT = 'school-staff-handover-updated';

export function isStaffUserDeactivated(
  user: { User_ID?: string; Username?: string } | null | undefined,
  list: StaffDeactivationEntry[]
): StaffDeactivationEntry | null {
  if (!user || !Array.isArray(list) || list.length === 0) return null;
  const uid = String(user.User_ID || '').trim().toLowerCase();
  const uname = String(user.Username || '').trim().toLowerCase();
  return (
    list.find((e) => {
      if (e.active) return false;
      const eId = String(e.userId || '').trim().toLowerCase();
      const eName = String(e.username || '').trim().toLowerCase();
      return (uid && eId && eId === uid) || (uname && eName && eName === uname);
    }) || null
  );
}

export async function fetchStaffHandoversApi(schoolCode: string): Promise<CachedState> {
  try {
    const res = await fetch('/api/staff/handovers', {
      headers: getStaffAuthHeaders(false),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data?.success) {
      const next: CachedState = {
        deactivated: Array.isArray(data.deactivated) ? data.deactivated : [],
        handovers: Array.isArray(data.handovers) ? data.handovers : [],
      };
      writeCache(schoolCode, next);
      return next;
    }
  } catch {
    // fallback to local cache
  }
  return readCache(schoolCode);
}

export async function submitStaffExitHandoverApi(
  schoolCode: string,
  payload: SubmitStaffHandoverPayload
): Promise<{
  ok: boolean;
  handover?: StaffHandoverRecord;
  deactivated?: StaffDeactivationEntry[];
  error?: string;
}> {
  try {
    const res = await fetch('/api/staff/exit-handover', {
      method: 'POST',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data.handover) {
      const cur = readCache(schoolCode);
      const deactivated = Array.isArray(data.deactivated) ? data.deactivated : cur.deactivated;
      const handovers = [
        data.handover as StaffHandoverRecord,
        ...cur.handovers.filter((h) => h.recordKey !== data.handover.recordKey),
      ];
      writeCache(schoolCode, { deactivated, handovers });
      window.dispatchEvent(new CustomEvent(STAFF_HANDOVER_UPDATED_EVENT, { detail: { deactivated, handovers } }));
      return { ok: true, handover: data.handover, deactivated };
    }
    return { ok: false, error: data?.error || 'Could not process staff exit handover' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error' };
  }
}

export async function reactivateStaffApi(
  schoolCode: string,
  params: { userId: string; username: string; name: string }
): Promise<{ ok: boolean; deactivated?: StaffDeactivationEntry[]; error?: string }> {
  try {
    const res = await fetch('/api/staff/reactivate', {
      method: 'POST',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      const cur = readCache(schoolCode);
      const deactivated = Array.isArray(data.deactivated) ? data.deactivated : cur.deactivated;
      writeCache(schoolCode, { deactivated, handovers: cur.handovers });
      window.dispatchEvent(
        new CustomEvent(STAFF_HANDOVER_UPDATED_EVENT, { detail: { deactivated, handovers: cur.handovers } })
      );
      return { ok: true, deactivated };
    }
    return { ok: false, error: data?.error || 'Could not reactivate staff account' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error' };
  }
}

export async function generateHandoverQrDataUrl(
  rec: Pick<StaffHandoverRecord, 'handoverNo' | 'staffName' | 'handoverToName' | 'exitDate'>,
  schoolCfg: SchoolProfileConfig
): Promise<string> {
  try {
    const mod = await import('qrcode');
    const QRCodeLib = (mod as any).default || mod;
    const text = [
      `${schoolCfg.schoolCode}|HANDOVER`,
      `NO:${rec.handoverNo}`,
      `OUT:${rec.staffName}`,
      `IN:${rec.handoverToName || 'Office'}`,
      `DATE:${rec.exitDate}`,
    ].join(' | ');
    return await QRCodeLib.toDataURL(text, {
      width: 170,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0c2340', light: '#ffffff' },
    });
  } catch {
    return '';
  }
}

function escapeHtml(raw: string | number | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildStandaloneHandoverPrintHtml(params: {
  record: StaffHandoverRecord;
  schoolCfg: SchoolProfileConfig;
  qrDataUrl: string;
  lang: 'en' | 'hi';
}): string {
  const { record, schoolCfg, qrDataUrl, lang } = params;
  const isHi = lang === 'hi';
  const ps = record.pendingSummary;
  const ck = record.checklist;

  const checkRow = (done: boolean, label: string) =>
    `<div style="display:flex;align-items:center;gap:10px;padding:7px 10px;border-bottom:1px solid #e2e8f0;font-size:12.5px;">
      <span style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:4px;font-weight:900;font-size:11px;border:1.5px solid ${done ? '#059669' : '#94a3b8'};background:${done ? '#ecfdf5' : '#fff'};color:${done ? '#065f46' : '#94a3b8'};">${done ? '✓' : ''}</span>
      <span style="font-weight:600;color:#0f172a;">${escapeHtml(label)}</span>
    </div>`;

  const logoHtml = schoolCfg.schoolLogoUrl
    ? `<img src="${escapeHtml(schoolCfg.schoolLogoUrl)}" alt="Logo" style="width:64px;height:64px;object-fit:contain;border-radius:10px;border:1px solid #cbd5e1;padding:3px;background:#fff;" />`
    : `<div style="width:60px;height:60px;border-radius:10px;background:#0c2340;color:#fbbf24;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:900;border:2px solid #f59e0b;">${escapeHtml(
        schoolCfg.schoolShortName?.slice(0, 4) || schoolCfg.schoolCode.slice(0, 4)
      )}</div>`;

  return `<!DOCTYPE html>
<html lang="${isHi ? 'hi' : 'en'}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(record.handoverNo)} - ${escapeHtml(record.staffName)}</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 0; font-family: 'Segoe UI', 'Noto Sans Devanagari', Arial, sans-serif; color: #0f172a; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { border: 3.5px double #0c2340; padding: 9mm; min-height: 274mm; display: flex; flex-direction: column; justify-content: space-between; }
  .inner { border: 1.5px solid #d97706; padding: 16px 20px; flex: 1; display: flex; flex-direction: column; justify-content: space-between; }
  table { width: 100%; border-collapse: collapse; }
  td, th { border: 1px solid #cbd5e1; padding: 7px 10px; font-size: 12.5px; text-align: left; }
  th { background: #f8fafc; color: #0f172a; font-weight: 700; width: 36%; }
</style>
</head>
<body>
  <div class="sheet">
    <div class="inner">
      <div>
        <!-- School Header -->
        <div style="display:flex;align-items:center;gap:14px;border-bottom:2px solid #0c2340;padding-bottom:12px;margin-bottom:12px;">
          ${logoHtml}
          <div style="flex:1;text-align:center;">
            <div style="font-size:21px;font-weight:900;color:#0c2340;">${escapeHtml(schoolCfg.schoolName || schoolCfg.schoolDisplayName)}</div>
            <div style="font-size:12px;color:#334155;font-weight:600;">${escapeHtml(schoolCfg.schoolAddress || schoolCfg.schoolLocality || '')}</div>
            <div style="font-size:11px;color:#475569;">${schoolCfg.schoolPhone ? `${escapeHtml(schoolCfg.schoolPhone)} • ` : ''}${isHi ? 'सत्र' : 'Session'}: ${escapeHtml(record.session)}</div>
          </div>
          <div style="width:60px;"></div>
        </div>

        <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;margin-bottom:10px;">
          <div style="background:#f8fafc;border:1px solid #cbd5e1;padding:4px 10px;border-radius:6px;">
            ${isHi ? 'ट्रांसफर लॉग क्र.' : 'Log No.'}: <span style="color:#0c2340;">${escapeHtml(record.handoverNo)}</span>
          </div>
          <div style="background:#f8fafc;border:1px solid #cbd5e1;padding:4px 10px;border-radius:6px;">
            ${isHi ? 'अंतिम कार्यदिवस' : 'Exit Date'}: <span style="color:#0c2340;">${escapeHtml(formatIndianDate(record.exitDate))}</span>
          </div>
        </div>

        <div style="text-align:center;margin:8px 0 14px 0;">
          <div style="display:inline-block;background:#0c2340;color:#fbbf24;padding:8px 22px;border-radius:8px;font-size:15.5px;font-weight:900;border:2px solid #f59e0b;">
            ${isHi ? 'स्टाफ एग्ज़िट व हैंडओवर ट्रांसफर लॉग' : 'STAFF EXIT & HANDOVER TRANSFER LOG'}
          </div>
        </div>

        <!-- Staff Info -->
        <table style="margin-bottom:14px;">
          <tr>
            <th>${isHi ? 'छोड़ने वाले स्टाफ का नाम' : 'Outgoing Staff Name'}</th>
            <td><b>${escapeHtml(record.staffName)}</b> (${escapeHtml(record.staffDesignation)})</td>
          </tr>
          <tr>
            <th>${isHi ? 'यूज़र ID / यूज़रनेम / मोबाइल' : 'User ID / Username / Mobile'}</th>
            <td>${escapeHtml(record.staffUserId || '—')} / ${escapeHtml(record.staffUsername || '—')} / ${escapeHtml(record.staffMobile || '—')}</td>
          </tr>
          <tr>
            <th>${isHi ? 'ज़िम्मेदारी लेने वाले स्टाफ (Handover To)' : 'Handed Over To (Receiving Staff)'}</th>
            <td><b>${escapeHtml(record.handoverToName || (isHi ? 'स्कूल ऑफिस / प्रबंधक' : 'School Office / Manager'))}</b> ${record.handoverToDesignation ? `(${escapeHtml(record.handoverToDesignation)})` : ''}</td>
          </tr>
          <tr>
            <th>${isHi ? 'छोड़ने का कारण' : 'Reason for Exit'}</th>
            <td>${escapeHtml(record.reason || '—')}</td>
          </tr>
          <tr>
            <th>${isHi ? 'पोर्टल लॉगिन स्थिति' : 'Portal Access Status'}</th>
            <td style="color:#b91c1c;font-weight:800;">${isHi ? '⛔ बंद (DEACTIVATED) — पासवर्ड, MPIN व सक्रिय सेशन रद्द' : '⛔ DEACTIVATED — Password, MPIN & Active Sessions Revoked'}</td>
          </tr>
        </table>

        <!-- Auto Pending Check Snapshot -->
        <div style="font-size:12px;font-weight:800;color:#0c2340;margin:10px 0 6px 0;text-transform:uppercase;">
          ${isHi ? '1. एग्ज़िट के समय ऑटो पेंडिंग व रिकॉर्ड सारांश' : '1. Auto Pending & Record Summary at Exit'}
        </div>
        <table style="margin-bottom:14px;">
          <tr>
            <th>${isHi ? 'सौंपी गई कक्षाएँ / विषय' : 'Assigned Classes / Subjects'}</th>
            <td>${escapeHtml(ps.assignedClasses.join(', ') || '—')}${ps.assignedSubjects.length ? ` | ${escapeHtml(ps.assignedSubjects.join(', '))}` : ''}</td>
          </tr>
          <tr>
            <th>${isHi ? 'अधूरे असाइनमेंट (My Tasks)' : 'Pending Assigned Tasks'}</th>
            <td><b>${ps.pendingTasksCount}</b>${ps.pendingTaskTitles.length ? ` — ${escapeHtml(ps.pendingTaskTitles.slice(0, 4).join(', '))}` : ''}</td>
          </tr>
          <tr>
            <th>${isHi ? 'अनचेक / अधूरी होमवर्क कॉपियाँ' : 'Incomplete Homework Copies'}</th>
            <td><b>${ps.incompleteCopiesCount}</b></td>
          </tr>
          <tr>
            <th>${isHi ? 'दर्ज फ़ीस रसीदें (कुल राशि)' : 'Fee Receipts Logged (Total)'}</th>
            <td><b>${ps.feeReceiptsCount}</b> ${isHi ? 'रसीदें' : 'receipts'} (₹${Number(ps.feeCollectedTotal || 0).toLocaleString('en-IN')})</td>
          </tr>
          <tr>
            <th>${isHi ? 'लंबित फ़ीस फ़ॉलो-अप' : 'Pending Fee Follow-ups'}</th>
            <td><b>${ps.pendingFollowupsCount}</b></td>
          </tr>
        </table>

        <!-- Mandatory Handover Checklist -->
        <div style="font-size:12px;font-weight:800;color:#0c2340;margin:10px 0 6px 0;text-transform:uppercase;">
          ${isHi ? '2. अनिवार्य एग्ज़िट व हैंडओवर चेकलिस्ट' : '2. Mandatory Exit & Handover Checklist'}
        </div>
        <div style="border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;margin-bottom:12px;">
          ${checkRow(ck.loginDeactivated, isHi ? 'स्कूल लॉगिन, पासवर्ड, MPIN और पोर्टल एक्सेस तुरंत बंद (Deactivate) किया गया।' : 'School login, password, MPIN, and portal access immediately deactivated.')}
          ${checkRow(ck.copiesHandedOver, isHi ? 'पेंडिंग कॉपियाँ, रजिस्टर, परीक्षा/होमवर्क रिकॉर्ड सौंप दिए गए।' : 'Pending copies, registers, exam & homework records handed over.')}
          ${checkRow(ck.feesVerified, isHi ? 'फ़ीस रसीदें, बकाया सूची व ऑफिस नकद/अकाउंट रिकॉर्ड मिलान पूर्ण।' : 'Fee receipts, pending dues list & office accounts verified.')}
          ${checkRow(ck.dataReturned, isHi ? 'विद्यालय का सारा डेटा व अभिभावक जानकारी की गोपनीयता पुष्टि।' : 'All school data returned & parent data confidentiality acknowledged.')}
          ${checkRow(ck.idCardKeysReturned, isHi ? 'स्टाफ ID कार्ड / चाबी / स्कूल डिवाइस (यदि कोई हो) जमा किया गया।' : 'Staff ID card / keys / school device (if issued) returned.')}
        </div>

        ${record.notes ? `<div style="padding:8px 12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;font-size:12px;"><b>${isHi ? 'विशेष टिप्पणी:' : 'Remarks:'}</b> ${escapeHtml(record.notes)}</div>` : ''}
      </div>

      <!-- Signatures Footer -->
      <div style="margin-top:24px;padding-top:14px;border-top:1.5px dashed #94a3b8;display:flex;align-items:flex-end;justify-content:space-between;gap:14px;">
        <div style="display:flex;align-items:center;gap:8px;">
          ${qrDataUrl ? `<img src="${qrDataUrl}" alt="QR" style="width:68px;height:68px;border:1px solid #cbd5e1;padding:2px;border-radius:6px;background:#fff;" />` : ''}
          <div style="font-size:9.5px;color:#475569;line-height:1.4;">
            <div style="font-weight:800;color:#0c2340;">${isHi ? 'सत्यापन' : 'VERIFIED'}</div>
            <div>${escapeHtml(record.handoverNo)}</div>
            <div>${isHi ? 'प्रसंस्करणकर्ता:' : 'By:'} ${escapeHtml(record.processedBy)}</div>
          </div>
        </div>
        <div style="text-align:center;min-width:120px;">
          <div style="height:36px;"></div>
          <div style="border-top:1.5px solid #334155;padding-top:4px;font-size:11px;font-weight:700;">${isHi ? 'छोड़ने वाला स्टाफ' : 'Outgoing Staff'}</div>
        </div>
        <div style="text-align:center;min-width:120px;">
          <div style="height:36px;"></div>
          <div style="border-top:1.5px solid #334155;padding-top:4px;font-size:11px;font-weight:700;">${isHi ? 'लेने वाला स्टाफ' : 'Receiving Staff'}</div>
        </div>
        <div style="text-align:center;min-width:125px;">
          <div style="height:36px;"></div>
          <div style="border-top:1.5px solid #0c2340;padding-top:4px;font-size:11.5px;font-weight:800;color:#0c2340;">${isHi ? 'प्रधानाचार्य / प्रबंधक' : 'Principal / Manager'}</div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}
