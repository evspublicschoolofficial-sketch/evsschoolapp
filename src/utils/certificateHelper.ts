import type {
  CertificateRecord,
  CertificateType,
  IssueCertificatePayload,
} from '../types/certificate';
import type { SchoolProfileConfig } from '../config/schoolConfig';
import { getStaffAuthHeaders } from './feeRecoveryHelper';

export const CERT_TYPES_META: Record<
  CertificateType,
  {
    code: string;
    labelHi: string;
    labelEn: string;
    titleHi: string;
    titleEn: string;
    shortHi: string;
    shortEn: string;
    icon: string;
    accentClass: string;
    activeClass: string;
  }
> = {
  TC: {
    code: 'TC',
    labelHi: 'स्थानांतरण (TC)',
    labelEn: 'Transfer (TC)',
    titleHi: 'स्थानांतरण प्रमाण-पत्र (Transfer Certificate)',
    titleEn: 'TRANSFER CERTIFICATE',
    shortHi: 'स्कूल छोड़ने का आधिकारिक प्रमाण-पत्र',
    shortEn: 'Official school leaving certificate',
    icon: 'fa-solid fa-file-export',
    accentClass: 'text-rose-700 bg-rose-50 border-rose-200',
    activeClass: 'bg-rose-600 text-white border-rose-700 shadow-sm',
  },
  BONAFIDE: {
    code: 'BON',
    labelHi: 'अध्ययन (Bonafide)',
    labelEn: 'Bonafide',
    titleHi: 'अध्ययन प्रमाण-पत्र (Bonafide Certificate)',
    titleEn: 'BONAFIDE CERTIFICATE',
    shortHi: 'नियमित छात्र पुष्टि (आधार / बैंक / छात्रवृत्ति)',
    shortEn: 'Proof of enrollment (Bank / Scholarship / ID)',
    icon: 'fa-solid fa-certificate',
    accentClass: 'text-sky-700 bg-sky-50 border-sky-200',
    activeClass: 'bg-sky-600 text-white border-sky-700 shadow-sm',
  },
  CHARACTER: {
    code: 'CHR',
    labelHi: 'चरित्र प्रमाण-पत्र',
    labelEn: 'Character',
    titleHi: 'चरित्र प्रमाण-पत्र (Character Certificate)',
    titleEn: 'CHARACTER CERTIFICATE',
    shortHi: 'अच्छे आचरण व अनुशासन का प्रमाण',
    shortEn: 'Good moral character & conduct record',
    icon: 'fa-solid fa-award',
    accentClass: 'text-amber-800 bg-amber-50 border-amber-200',
    activeClass: 'bg-amber-600 text-white border-amber-700 shadow-sm',
  },
  FEE_CLEARANCE: {
    code: 'FEE',
    labelHi: 'फ़ीस बेबाक़ी (NOC)',
    labelEn: 'Fee Clearance',
    titleHi: 'शुल्क बेबाक़ी प्रमाण-पत्र (Fee Clearance / No Dues)',
    titleEn: 'FEE CLEARANCE CERTIFICATE (NO DUES)',
    shortHi: 'समस्त शुल्क चुकता होने की पुष्टि',
    shortEn: 'Confirmation of all school dues cleared',
    icon: 'fa-solid fa-file-circle-check',
    accentClass: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    activeClass: 'bg-emerald-600 text-white border-emerald-700 shadow-sm',
  },
};

export const CERT_TYPE_ORDER: CertificateType[] = ['BONAFIDE', 'TC', 'CHARACTER', 'FEE_CLEARANCE'];

export function getCurrentAcademicSession(d: Date = new Date()): string {
  const year = d.getFullYear();
  const month = d.getMonth() + 1; // 1..12
  if (month >= 4) {
    return `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
  }
  return `${year - 1}-${String(year % 100).padStart(2, '0')}`;
}

export function getTodayYmd(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function parseFlexibleDate(raw: string | undefined | null): Date | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  // YYYY-MM-DD
  const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (y >= 1950 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return new Date(y, m - 1, d);
    }
  }
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    if (y >= 1950 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return new Date(y, m - 1, d);
    }
  }
  const fallback = new Date(s);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

export function normalizeDobToYmd(raw: string | undefined | null): string {
  const d = parseFlexibleDate(raw);
  if (!d) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatIndianDate(raw: string | undefined | null): string {
  const d = parseFlexibleDate(raw);
  if (!d) return String(raw || '').trim();
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

const ONES_EN = [
  '',
  'First',
  'Second',
  'Third',
  'Fourth',
  'Fifth',
  'Sixth',
  'Seventh',
  'Eighth',
  'Ninth',
  'Tenth',
  'Eleventh',
  'Twelfth',
  'Thirteenth',
  'Fourteenth',
  'Fifteenth',
  'Sixteenth',
  'Seventeenth',
  'Eighteenth',
  'Nineteenth',
  'Twentieth',
  'Twenty-First',
  'Twenty-Second',
  'Twenty-Third',
  'Twenty-Fourth',
  'Twenty-Fifth',
  'Twenty-Sixth',
  'Twenty-Seventh',
  'Twenty-Eighth',
  'Twenty-Ninth',
  'Thirtieth',
  'Thirty-First',
];

const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MONTHS_HI = [
  'जनवरी',
  'फ़रवरी',
  'मार्च',
  'अप्रैल',
  'मई',
  'जून',
  'जुलाई',
  'अगस्त',
  'सितंबर',
  'अक्टूबर',
  'नवंबर',
  'दिसंबर',
];

function numberToWordsEn(num: number): string {
  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  if (num === 0) return 'Zero';
  if (num < 20) return ones[num];
  if (num < 100) return `${tens[Math.floor(num / 10)]}${num % 10 ? ' ' + ones[num % 10] : ''}`;
  if (num < 1000) {
    return `${ones[Math.floor(num / 100)]} Hundred${num % 100 ? ' ' + numberToWordsEn(num % 100) : ''}`;
  }
  if (num < 100000) {
    return `${numberToWordsEn(Math.floor(num / 1000))} Thousand${
      num % 1000 ? ' ' + numberToWordsEn(num % 1000) : ''
    }`;
  }
  return String(num);
}

export function formatDobToWords(raw: string | undefined | null, lang: 'en' | 'hi'): string {
  const d = parseFlexibleDate(raw);
  if (!d) return '';
  const day = d.getDate();
  const monthIdx = d.getMonth();
  const year = d.getFullYear();
  if (lang === 'hi') {
    return `${day} ${MONTHS_HI[monthIdx]} ${year}`;
  }
  return `${ONES_EN[day] || day} ${MONTHS_EN[monthIdx]} ${numberToWordsEn(year)}`;
}

const LOCAL_CACHE_KEY_PREFIX = 'school_certificates_cache_v1_';

function readLocalCache(schoolCode: string): CertificateRecord[] {
  try {
    const raw = localStorage.getItem(`${LOCAL_CACHE_KEY_PREFIX}${schoolCode}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalCache(schoolCode: string, list: CertificateRecord[]): void {
  try {
    localStorage.setItem(`${LOCAL_CACHE_KEY_PREFIX}${schoolCode}`, JSON.stringify(list.slice(0, 500)));
  } catch {
    // Ignore quota errors gracefully
  }
}

export function computeNextCertNumberPreview(
  records: CertificateRecord[],
  schoolCode: string,
  type: CertificateType,
  session: string
): string {
  const cleanCode = String(schoolCode || 'EVS').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'EVS';
  const typeCode = CERT_TYPES_META[type].code;
  const maxSeq = records
    .filter((r) => r.type === type && r.session === session)
    .reduce((acc, r) => Math.max(acc, Number(r.sequenceNo || 0)), 0);
  return `${cleanCode}/${typeCode}/${session}/${String(maxSeq + 1).padStart(3, '0')}`;
}

export async function fetchCertificatesApi(schoolCode: string): Promise<CertificateRecord[]> {
  try {
    const res = await fetch('/api/certificates', {
      headers: getStaffAuthHeaders(false),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data?.success && Array.isArray(data.certificates)) {
      writeLocalCache(schoolCode, data.certificates);
      return data.certificates as CertificateRecord[];
    }
  } catch {
    // Fall back to local cache gracefully
  }
  return readLocalCache(schoolCode);
}

export async function issueCertificateApi(
  schoolCode: string,
  payload: IssueCertificatePayload
): Promise<{ ok: boolean; certificate?: CertificateRecord; error?: string; offlineFallback?: boolean }> {
  try {
    const res = await fetch('/api/certificates', {
      method: 'POST',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data.certificate) {
      const cert = data.certificate as CertificateRecord;
      const existing = readLocalCache(schoolCode).filter((r) => r.recordKey !== cert.recordKey);
      writeLocalCache(schoolCode, [cert, ...existing]);
      return { ok: true, certificate: cert };
    }
    return { ok: false, error: data?.error || 'Could not issue certificate' };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Network error while saving certificate',
    };
  }
}

export async function voidCertificateApi(
  schoolCode: string,
  recordKey: string,
  reason: string
): Promise<{ ok: boolean; certificate?: CertificateRecord; error?: string }> {
  try {
    const res = await fetch(`/api/certificates/${encodeURIComponent(recordKey)}/void`, {
      method: 'POST',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify({ reason }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data.certificate) {
      const cert = data.certificate as CertificateRecord;
      const next = readLocalCache(schoolCode).map((r) => (r.recordKey === cert.recordKey ? cert : r));
      writeLocalCache(schoolCode, next);
      return { ok: true, certificate: cert };
    }
    return { ok: false, error: data?.error || 'Could not void certificate' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error' };
  }
}

export async function generateCertificateQrDataUrl(
  cert: Pick<CertificateRecord, 'certificateNo' | 'type' | 'studentName' | 'admissionNo' | 'issueDate' | 'status'>,
  schoolCfg: SchoolProfileConfig
): Promise<string> {
  try {
    const mod = await import('qrcode');
    const QRCodeLib = (mod as any).default || mod;
    const text = [
      `${schoolCfg.schoolCode}|${cert.type}`,
      `NO:${cert.certificateNo}`,
      `NAME:${cert.studentName}`,
      cert.admissionNo ? `ADM:${cert.admissionNo}` : '',
      `DATE:${cert.issueDate}`,
      `STATUS:${cert.status.toUpperCase()}`,
    ]
      .filter(Boolean)
      .join(' | ');
    return await QRCodeLib.toDataURL(text, {
      width: 180,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0c2340', light: '#ffffff' },
    });
  } catch {
    return '';
  }
}

export function estimateRegisterBytes(records: CertificateRecord[]): number {
  try {
    return new Blob([JSON.stringify(records)]).size;
  } catch {
    return JSON.stringify(records).length;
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

export function buildStandaloneCertificatePrintHtml(params: {
  cert: CertificateRecord;
  schoolCfg: SchoolProfileConfig;
  qrDataUrl: string;
  photoUrl?: string;
  isDraft?: boolean;
}): string {
  const { cert, schoolCfg, qrDataUrl, photoUrl, isDraft } = params;
  const isHi = cert.lang === 'hi';
  const meta = CERT_TYPES_META[cert.type];
  const issueDateDisplay = formatIndianDate(cert.issueDate);
  const dobDisplay = formatIndianDate(cert.dob);
  const leavingDisplay = formatIndianDate(cert.leavingDate);
  const admDisplay = formatIndianDate(cert.admissionDate);

  const watermarkText = isDraft
    ? isHi
      ? 'ड्राफ्ट / PREVIEW'
      : 'DRAFT PREVIEW'
    : cert.status === 'void'
      ? isHi
        ? 'रद्द / VOID'
        : 'VOID / CANCELLED'
      : schoolCfg.schoolShortName || schoolCfg.schoolCode || 'SCHOOL';

  const logoHtml = schoolCfg.schoolLogoUrl
    ? `<img src="${escapeHtml(schoolCfg.schoolLogoUrl)}" alt="Logo" style="width:74px;height:74px;object-fit:contain;border-radius:10px;border:1px solid #cbd5e1;padding:4px;background:#fff;" />`
    : `<div style="width:70px;height:70px;border-radius:12px;background:#0c2340;color:#fbbf24;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:900;border:2px solid #f59e0b;">${escapeHtml(
        schoolCfg.schoolShortName?.slice(0, 4) || schoolCfg.schoolCode.slice(0, 4)
      )}</div>`;

  const photoHtml =
    cert.includePhoto && photoUrl
      ? `<div style="position:absolute;top:16px;right:20px;width:90px;height:108px;border:2px solid #0c2340;padding:3px;background:#fff;border-radius:4px;">
          <img src="${escapeHtml(photoUrl)}" alt="Student" style="width:100%;height:100%;object-fit:cover;display:block;" />
         </div>`
      : '';

  const row = (label: string, val: string) =>
    `<tr>
      <td style="padding:8px 12px;border:1px solid #cbd5e1;background:#f8fafc;font-weight:700;color:#0f172a;width:39%;font-size:13px;">${escapeHtml(label)}</td>
      <td style="padding:8px 12px;border:1px solid #cbd5e1;color:#1e293b;font-size:13.5px;font-weight:600;">${escapeHtml(val || '—')}</td>
    </tr>`;

  let bodyHtml = '';
  if (cert.type === 'TC') {
    bodyHtml = `
      <p style="font-size:14px;line-height:1.75;color:#1e293b;margin:0 0 14px 0;text-align:justify;">
        ${
          isHi
            ? `यह प्रमाणित किया जाता है कि <b>${escapeHtml(cert.studentName)}</b>, सुपुत्र/सुपुत्री <b>${escapeHtml(cert.fatherName || '—')}</b> एवं माता <b>${escapeHtml(cert.motherName || '—')}</b>, इस विद्यालय के नियमित विद्यार्थी रहे/रही हैं। विद्यालय रिकॉर्ड के अनुसार उनका विवरण निम्नवत् है:`
            : `This is to certify that <b>${escapeHtml(cert.studentName)}</b>, son/daughter of Mr. <b>${escapeHtml(cert.fatherName || '—')}</b> and Mrs. <b>${escapeHtml(cert.motherName || '—')}</b>, was a bonafide student of this institution. As per official school records, the details are as follows:`
        }
      </p>
      <table style="width:100%;border-collapse:collapse;margin-bottom:14px;">
        ${row(isHi ? 'प्रवेश संख्या (Admission No.)' : 'Admission Number', cert.admissionNo)}
        ${cert.srnOrPen ? row(isHi ? 'SRN / PEN / APAAR संख्या' : 'SRN / PEN / APAAR No.', cert.srnOrPen) : ''}
        ${row(isHi ? 'अंतिम कक्षा (Last Class Studied)' : 'Last Class Studied', cert.className)}
        ${row(isHi ? 'जन्मतिथि (अंकों में)' : 'Date of Birth (Figures)', dobDisplay)}
        ${row(isHi ? 'जन्मतिथि (शब्दों में)' : 'Date of Birth (Words)', cert.dobWords)}
        ${cert.admissionDate ? row(isHi ? 'प्रवेश तिथि (Admission Date)' : 'Date of Admission', admDisplay) : ''}
        ${row(isHi ? 'विद्यालय छोड़ने की तिथि' : 'Date of Leaving School', leavingDisplay || issueDateDisplay)}
        ${cert.promotedTo ? row(isHi ? 'अगली कक्षा हेतु प्रोन्नत' : 'Qualified for Promotion to', cert.promotedTo) : ''}
        ${cert.workingDays || cert.daysPresent ? row(isHi ? 'कुल कार्यदिवस / उपस्थिति' : 'Total Working Days / Present', `${cert.workingDays || '—'} / ${cert.daysPresent || '—'}`) : ''}
        ${row(isHi ? 'स्कूल छोड़ने का कारण' : 'Reason for Leaving', cert.reasonForLeaving || (isHi ? 'अभिभावक के अनुरोध पर' : 'On Parent Request'))}
        ${row(isHi ? 'आचरण व चरित्र (Conduct)' : 'General Conduct', cert.conduct || (isHi ? 'उत्तम (Good)' : 'Good'))}
        ${row(isHi ? 'फ़ीस स्थिति (Fee Dues Status)' : 'Fee Dues Status', cert.pendingFeeAtIssue > 0 ? `${isHi ? 'बकाया' : 'Pending'} ₹${cert.pendingFeeAtIssue.toLocaleString('en-IN')}${cert.feeOverrideReason ? ` (${cert.feeOverrideReason})` : ''}` : isHi ? 'पूर्णतः चुकता (Cleared)' : 'All Dues Cleared')}
        ${cert.remarks ? row(isHi ? 'विशेष टिप्पणी (Remarks)' : 'Remarks', cert.remarks) : ''}
      </table>`;
  } else if (cert.type === 'BONAFIDE') {
    bodyHtml = `
      <div style="font-size:15.5px;line-height:2.05;color:#1e293b;text-align:justify;padding:18px 8px;">
        <p style="margin:0 0 18px 0;">
          ${
            isHi
              ? `यह प्रमाणित किया जाता है कि <b>${escapeHtml(cert.studentName)}</b>, सुपुत्र/सुपुत्री <b>${escapeHtml(cert.fatherName || '—')}</b> एवं माता <b>${escapeHtml(cert.motherName || '—')}</b>, निवासी <b>${escapeHtml(cert.address || '—')}</b>, वर्तमान शैक्षणिक सत्र <b>${escapeHtml(cert.session)}</b> में इस विद्यालय में कक्षा <b>${escapeHtml(cert.className)}</b> (प्रवेश संख्या: <b>${escapeHtml(cert.admissionNo || '—')}</b>${cert.rollNo ? `, अनुक्रमांक: <b>${escapeHtml(cert.rollNo)}</b>` : ''}) के नियमित एवं वास्तविक छात्र/छात्रा हैं।`
              : `This is to certify that <b>${escapeHtml(cert.studentName)}</b>, son/daughter of Mr. <b>${escapeHtml(cert.fatherName || '—')}</b> and Mrs. <b>${escapeHtml(cert.motherName || '—')}</b>, residing at <b>${escapeHtml(cert.address || '—')}</b>, is a bonafide student of this school studying in Class <b>${escapeHtml(cert.className)}</b> (Admission No.: <b>${escapeHtml(cert.admissionNo || '—')}</b>${cert.rollNo ? `, Roll No.: <b>${escapeHtml(cert.rollNo)}</b>` : ''}) during the academic session <b>${escapeHtml(cert.session)}</b>.`
          }
        </p>
        <p style="margin:0 0 18px 0;">
          ${
            isHi
              ? `विद्यालय अभिलेख के अनुसार छात्र/छात्रा की जन्मतिथि <b>${escapeHtml(dobDisplay || '—')}</b>${cert.dobWords ? ` (शब्दों में: <b>${escapeHtml(cert.dobWords)}</b>)` : ''} है।${cert.srnOrPen ? ` SRN / PEN / APAAR संख्या: <b>${escapeHtml(cert.srnOrPen)}</b>।` : ''}`
              : `As per the school admission register, his/her date of birth is <b>${escapeHtml(dobDisplay || '—')}</b>${cert.dobWords ? ` (in words: <b>${escapeHtml(cert.dobWords)}</b>)` : ''}.${cert.srnOrPen ? ` SRN / PEN / APAAR No.: <b>${escapeHtml(cert.srnOrPen)}</b>.` : ''}`
          }
        </p>
        <p style="margin:0 0 14px 0;">
          ${
            isHi
              ? `यह प्रमाण-पत्र <b>${escapeHtml(cert.purpose || 'आवश्यक कार्यालयी उपयोग')}</b> हेतु अभिभावक के अनुरोध पर जारी किया गया है।`
              : `This certificate is issued upon request for the purpose of <b>${escapeHtml(cert.purpose || 'official verification')}</b>.`
          }
        </p>
        ${cert.remarks ? `<p style="margin:10px 0 0 0;font-size:13.5px;color:#334155;"><b>${isHi ? 'टिप्पणी:' : 'Remarks:'}</b> ${escapeHtml(cert.remarks)}</p>` : ''}
      </div>
      <div style="margin-top:16px;padding:12px 16px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;color:#334155;">
        <b>${isHi ? 'आचरण:' : 'Conduct:'}</b> ${escapeHtml(cert.conduct || (isHi ? 'उत्तम' : 'Good'))} &nbsp; | &nbsp;
        <b>${isHi ? 'सत्र:' : 'Session:'}</b> ${escapeHtml(cert.session)}
      </div>`;
  } else if (cert.type === 'CHARACTER') {
    bodyHtml = `
      <div style="font-size:15.5px;line-height:2.1;color:#1e293b;text-align:justify;padding:18px 8px;">
        <p style="margin:0 0 18px 0;">
          ${
            isHi
              ? `यह प्रमाणित किया जाता है कि <b>${escapeHtml(cert.studentName)}</b>, सुपुत्र/सुपुत्री <b>${escapeHtml(cert.fatherName || '—')}</b> एवं माता <b>${escapeHtml(cert.motherName || '—')}</b>, निवासी <b>${escapeHtml(cert.address || '—')}</b>, कक्षा <b>${escapeHtml(cert.className)}</b> (प्रवेश संख्या: <b>${escapeHtml(cert.admissionNo || '—')}</b>), इस विद्यालय के छात्र/छात्रा रहे/रही हैं।`
              : `This is to certify that <b>${escapeHtml(cert.studentName)}</b>, son/daughter of Mr. <b>${escapeHtml(cert.fatherName || '—')}</b> and Mrs. <b>${escapeHtml(cert.motherName || '—')}</b>, residing at <b>${escapeHtml(cert.address || '—')}</b>, Class <b>${escapeHtml(cert.className)}</b> (Admission No.: <b>${escapeHtml(cert.admissionNo || '—')}</b>), has been a student of this school.`
          }
        </p>
        <p style="margin:0 0 18px 0;">
          ${
            isHi
              ? `मेरी जानकारी एवं विद्यालय के रिकॉर्ड के अनुसार विद्यालय अध्ययन के दौरान उनका नैतिक चरित्र एवं सामान्य आचरण <b>${escapeHtml(cert.conduct || 'उत्तम (Good)')}</b> रहा है। वे अनुशासित, आज्ञाकारी एवं सहपाठियों के प्रति सहयोगी स्वभाव के रहे हैं।`
              : `To the best of my knowledge and as per school records, his/her moral character and general conduct during the period of study have remained <b>${escapeHtml(cert.conduct || 'Good')}</b>. He/She bears a good reputation for discipline and sincerity.`
          }
        </p>
        <p style="margin:0 0 14px 0;">
          ${
            isHi
              ? `विद्यालय परिवार उनके उज्ज्वल भविष्य की कामना करता है।`
              : `We wish him/her every success in future academic and personal endeavors.`
          }
        </p>
        ${cert.remarks ? `<p style="margin:10px 0 0 0;font-size:13.5px;color:#334155;"><b>${isHi ? 'टिप्पणी:' : 'Remarks:'}</b> ${escapeHtml(cert.remarks)}</p>` : ''}
      </div>
      <table style="width:100%;border-collapse:collapse;margin-top:8px;">
        ${row(isHi ? 'जन्मतिथि (अंकों व शब्दों में)' : 'Date of Birth', `${dobDisplay || '—'}${cert.dobWords ? ` (${cert.dobWords})` : ''}`)}
        ${cert.srnOrPen ? row(isHi ? 'SRN / PEN / APAAR संख्या' : 'SRN / PEN / APAAR No.', cert.srnOrPen) : ''}
        ${row(isHi ? 'शैक्षणिक सत्र' : 'Academic Session', cert.session)}
      </table>`;
  } else {
    // FEE_CLEARANCE
    const cleared = cert.pendingFeeAtIssue <= 0;
    bodyHtml = `
      <div style="font-size:15.5px;line-height:2.0;color:#1e293b;text-align:justify;padding:14px 8px;">
        <p style="margin:0 0 16px 0;">
          ${
            isHi
              ? `यह प्रमाणित किया जाता है कि <b>${escapeHtml(cert.studentName)}</b>, सुपुत्र/सुपुत्री <b>${escapeHtml(cert.fatherName || '—')}</b>, कक्षा <b>${escapeHtml(cert.className)}</b> (प्रवेश संख्या: <b>${escapeHtml(cert.admissionNo || '—')}</b>), के शैक्षणिक सत्र <b>${escapeHtml(cert.session)}</b> से संबंधित शुल्क खाते की जाँच विद्यालय रिकॉर्ड से की गई है।`
              : `This is to certify that the school fee account of <b>${escapeHtml(cert.studentName)}</b>, son/daughter of Mr. <b>${escapeHtml(cert.fatherName || '—')}</b>, Class <b>${escapeHtml(cert.className)}</b> (Admission No.: <b>${escapeHtml(cert.admissionNo || '—')}</b>), for academic session <b>${escapeHtml(cert.session)}</b> has been verified against official records.`
          }
        </p>
        <div style="padding:16px;border-radius:10px;border:2px solid ${cleared ? '#059669' : '#d97706'};background:${cleared ? '#ecfdf5' : '#fffbeb'};color:${cleared ? '#065f46' : '#92400e'};font-weight:800;font-size:15px;text-align:center;margin:16px 0;">
          ${
            cleared
              ? isHi
                ? '✓ इस छात्र/छात्रा का आज तिथि तक कोई भी विद्यालय शुल्क बकाया नहीं है (ALL DUES CLEARED).'
                : '✓ NO SCHOOL FEE DUES ARE PENDING AS OF TODAY (ALL DUES CLEARED).'
              : isHi
                ? `⚠ जारी करते समय बकाया राशि: ₹${cert.pendingFeeAtIssue.toLocaleString('en-IN')}${cert.feeOverrideReason ? ` — कारण: ${escapeHtml(cert.feeOverrideReason)}` : ''}`
                : `⚠ Pending balance noted at issue: ₹${cert.pendingFeeAtIssue.toLocaleString('en-IN')}${cert.feeOverrideReason ? ` — Note: ${escapeHtml(cert.feeOverrideReason)}` : ''}`
          }
        </div>
        ${cert.purpose ? `<p style="margin:12px 0 0 0;font-size:14px;"><b>${isHi ? 'उद्देश्य:' : 'Purpose:'}</b> ${escapeHtml(cert.purpose)}</p>` : ''}
        ${cert.remarks ? `<p style="margin:8px 0 0 0;font-size:13.5px;color:#334155;"><b>${isHi ? 'टिप्पणी:' : 'Remarks:'}</b> ${escapeHtml(cert.remarks)}</p>` : ''}
      </div>
      <table style="width:100%;border-collapse:collapse;margin-top:8px;">
        ${row(isHi ? 'अभिभावक मोबाइल' : 'Parent Mobile', cert.mobile)}
        ${row(isHi ? 'पता / गाँव' : 'Address / Village', cert.address)}
        ${row(isHi ? 'शुल्क सत्यापन तिथि' : 'Verification Date', issueDateDisplay)}
      </table>`;
  }

  return `<!DOCTYPE html>
<html lang="${isHi ? 'hi' : 'en'}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(cert.certificateNo)} - ${escapeHtml(cert.studentName)}</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    font-family: 'Segoe UI', 'Noto Sans Devanagari', Arial, sans-serif;
    background: #fff;
    color: #0f172a;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    position: relative;
    width: 100%;
    min-height: 274mm;
    border: 4px double #0c2340;
    padding: 10mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    overflow: hidden;
  }
  .inner-frame {
    position: relative;
    flex: 1;
    border: 1.5px solid #d97706;
    padding: 18px 22px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .watermark {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    z-index: 0;
  }
  .watermark span {
    transform: rotate(-32deg);
    font-size: ${isDraft || cert.status === 'void' ? '58px' : '74px'};
    font-weight: 900;
    letter-spacing: 8px;
    color: ${cert.status === 'void' ? 'rgba(220,38,38,0.12)' : isDraft ? 'rgba(217,119,6,0.14)' : 'rgba(12,35,64,0.045)'};
    text-transform: uppercase;
    white-space: nowrap;
  }
  .content { position: relative; z-index: 1; }
</style>
</head>
<body>
  <div class="sheet">
    <div class="inner-frame">
      <div class="watermark"><span>${escapeHtml(watermarkText)}</span></div>
      <div class="content">
        <!-- Header -->
        <div style="display:flex;align-items:center;gap:16px;border-bottom:2.5px solid #0c2340;padding-bottom:14px;margin-bottom:14px;">
          ${logoHtml}
          <div style="flex:1;text-align:center;">
            <div style="font-size:24px;font-weight:900;color:#0c2340;letter-spacing:0.6px;line-height:1.15;">
              ${escapeHtml(schoolCfg.schoolName || schoolCfg.schoolDisplayName)}
            </div>
            <div style="font-size:12.5px;color:#334155;font-weight:600;margin-top:4px;">
              ${escapeHtml(schoolCfg.schoolAddress || schoolCfg.schoolLocality || '')}
            </div>
            <div style="font-size:11.5px;color:#475569;margin-top:2px;">
              ${schoolCfg.schoolPhone ? `${isHi ? 'दूरभाष' : 'Phone'}: ${escapeHtml(schoolCfg.schoolPhone)}` : ''}
              ${schoolCfg.schoolPhone ? ' &nbsp;|&nbsp; ' : ''}
              ${isHi ? 'शैक्षणिक सत्र' : 'Academic Session'}: <b>${escapeHtml(cert.session)}</b>
            </div>
          </div>
          <div style="width:70px;"></div>
        </div>

        <!-- Meta Row -->
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:700;color:#0f172a;margin-bottom:12px;">
          <div style="background:#f8fafc;border:1px solid #cbd5e1;padding:5px 10px;border-radius:6px;">
            ${isHi ? 'प्रमाण-पत्र क्र.' : 'Cert. No.'}: <span style="color:#0c2340;">${escapeHtml(cert.certificateNo)}</span>
          </div>
          <div style="background:#f8fafc;border:1px solid #cbd5e1;padding:5px 10px;border-radius:6px;">
            ${isHi ? 'जारी दिनांक' : 'Date of Issue'}: <span style="color:#0c2340;">${escapeHtml(issueDateDisplay)}</span>
          </div>
        </div>

        <!-- Title Banner -->
        <div style="position:relative;text-align:center;margin:10px 0 18px 0;">
          <div style="display:inline-block;background:#0c2340;color:#fbbf24;padding:9px 26px;border-radius:8px;font-size:18px;font-weight:900;letter-spacing:0.8px;border:2px solid #f59e0b;">
            ${escapeHtml(isHi ? meta.titleHi : meta.titleEn)}
          </div>
        </div>

        <div style="position:relative;">
          ${photoHtml}
          ${bodyHtml}
        </div>
      </div>

      <!-- Footer Signatures & QR -->
      <div class="content" style="margin-top:26px;padding-top:16px;border-top:1.5px dashed #94a3b8;display:flex;align-items:flex-end;justify-content:space-between;gap:16px;">
        <div style="display:flex;align-items:center;gap:10px;">
          ${
            qrDataUrl
              ? `<img src="${qrDataUrl}" alt="QR" style="width:74px;height:74px;border:1px solid #cbd5e1;padding:3px;border-radius:6px;background:#fff;" />`
              : ''
          }
          <div style="font-size:10px;color:#475569;line-height:1.45;max-width:155px;">
            <div style="font-weight:800;color:#0c2340;">${isHi ? 'सत्यापन कोड' : 'VERIFICATION'}</div>
            <div>${escapeHtml(cert.certificateNo)}</div>
            <div>${isDraft ? (isHi ? 'केवल प्रीव्यू — रजिस्टर में सेव नहीं' : 'Preview Only — Not Saved') : isHi ? 'डिजिटल रिकॉर्ड सत्यापित' : 'Issued from Official Portal'}</div>
          </div>
        </div>

        <div style="text-align:center;min-width:130px;">
          <div style="height:40px;"></div>
          <div style="border-top:1.5px solid #334155;padding-top:4px;font-size:12px;font-weight:700;color:#1e293b;">
            ${isHi ? 'लिपिक / कार्यालय हस्ताक्षर' : 'Clerk / Checked By'}
          </div>
        </div>

        <div style="text-align:center;min-width:130px;">
          <div style="width:74px;height:74px;margin:0 auto 4px auto;border:1.5px dashed #94a3b8;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:9.5px;color:#94a3b8;font-weight:700;">
            ${isHi ? 'विद्यालय मुहर' : 'SCHOOL SEAL'}
          </div>
        </div>

        <div style="text-align:center;min-width:145px;">
          <div style="height:40px;"></div>
          <div style="border-top:1.5px solid #0c2340;padding-top:4px;font-size:12px;font-weight:800;color:#0c2340;">
            ${isHi ? 'प्रधानाचार्य / प्रबंधक' : 'Principal / Manager'}
          </div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Prints strictly the standalone A4 certificate HTML via an offscreen iframe
 * (never calls window.open — works cleanly inside AI Studio iframes, PWAs & mobile browsers).
 */
export function printCertificateViaHiddenIframe(html: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const iframe = document.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.style.visibility = 'hidden';
      document.body.appendChild(iframe);

      const doc = iframe.contentWindow?.document;
      if (!doc) {
        iframe.remove();
        resolve(false);
        return;
      }
      doc.open();
      doc.write(html);
      doc.close();

      let printed = false;
      const runPrint = () => {
        if (printed) return;
        printed = true;
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch {
          // ignore
        }
        setTimeout(() => {
          iframe.remove();
        }, 1200);
        resolve(true);
      };

      iframe.onload = () => setTimeout(runPrint, 250);
      setTimeout(runPrint, 900);
    } catch {
      resolve(false);
    }
  });
}
