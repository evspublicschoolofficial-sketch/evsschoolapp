// Server-side Supabase Phase 1 Integration Helper (HTTPS PostgREST — Serverless-safe)
// Keeps SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY strictly on the server.

export type Phase1TableKey =
  | 'students'
  | 'app_users'
  | 'fee_collection'
  | 'behavior_records'
  | 'whatsapp_alert_logs';

export interface Phase1TableMeta {
  key: Phase1TableKey;
  label: string;
  sheetTabHint: string;
}

export const PHASE1_TABLES: Phase1TableMeta[] = [
  { key: 'students', label: 'Students (छात्र)', sheetTabHint: 'Students' },
  { key: 'app_users', label: 'Users (स्टाफ लॉगिन)', sheetTabHint: 'Users' },
  { key: 'fee_collection', label: 'Fee Collection (फ़ीस)', sheetTabHint: 'Fee_Collection' },
  { key: 'behavior_records', label: 'Behavior & Attendance (हाजिरी)', sheetTabHint: 'Student_Behavior' },
  { key: 'whatsapp_alert_logs', label: 'WhatsApp Logs (अलर्ट लॉग्स)', sheetTabHint: 'WhatsApp_Alert_Logs' },
];

export const PHASE1_TABLE_SET = new Set<string>(PHASE1_TABLES.map((t) => t.key));

export const PHASE1_SCHEMA_SQL = `-- ============================================================================
-- EVS School Portal — Supabase Phase 1 Schema (5 Core Tables + Multi-School Ready)
-- Safe to re-run multiple times (uses IF NOT EXISTS).
-- RLS is ENABLED with default-deny so public internet cannot read/write data;
-- only the Express backend using SUPABASE_SERVICE_ROLE_KEY accesses these tables.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.students (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  student_id TEXT,
  admission_number TEXT,
  roll_number TEXT,
  student_name TEXT,
  class_name TEXT,
  father_name TEXT,
  mother_name TEXT,
  parent_mobile TEXT,
  balance_amount NUMERIC DEFAULT 0,
  session_start_month TEXT,
  village_route TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
CREATE INDEX IF NOT EXISTS idx_students_school_class ON public.students (school_id, class_name);
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.app_users (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  user_id TEXT,
  username TEXT,
  full_name TEXT,
  designation TEXT,
  assigned_class TEXT,
  mobile TEXT,
  status TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
CREATE INDEX IF NOT EXISTS idx_app_users_school_username ON public.app_users (school_id, username);
ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.fee_collection (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  receipt_no TEXT,
  student_id TEXT,
  student_name TEXT,
  class_name TEXT,
  month_label TEXT,
  amount_paid NUMERIC DEFAULT 0,
  payment_date TEXT,
  payment_mode TEXT,
  received_by TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
CREATE INDEX IF NOT EXISTS idx_fee_collection_school_student ON public.fee_collection (school_id, student_id);
ALTER TABLE public.fee_collection ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.behavior_records (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  behavior_id TEXT,
  student_id TEXT,
  class_name TEXT,
  record_date TEXT,
  is_present TEXT,
  discipline TEXT,
  remark TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
CREATE INDEX IF NOT EXISTS idx_behavior_school_date ON public.behavior_records (school_id, record_date);
CREATE INDEX IF NOT EXISTS idx_behavior_school_student ON public.behavior_records (school_id, student_id);
ALTER TABLE public.behavior_records ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.whatsapp_alert_logs (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  log_date TEXT,
  log_time TEXT,
  alert_type TEXT,
  recipient_type TEXT,
  recipient_id TEXT,
  recipient_name TEXT,
  class_or_role TEXT,
  mobile TEXT,
  amount NUMERIC DEFAULT 0,
  summary TEXT,
  sent_by TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
CREATE INDEX IF NOT EXISTS idx_wa_logs_school_date ON public.whatsapp_alert_logs (school_id, log_date);
CREATE INDEX IF NOT EXISTS idx_wa_logs_school_lookup ON public.whatsapp_alert_logs (school_id, alert_type, recipient_id);
ALTER TABLE public.whatsapp_alert_logs ENABLE ROW LEVEL SECURITY;
`;

export interface SupabaseConfig {
  configured: boolean;
  url: string;
  host: string;
  serviceRoleKey: string;
  schoolId: string;
  error?: string;
}

export function getSupabaseConfig(): SupabaseConfig {
  const rawUrl = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const rawKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const schoolId = String(process.env.SCHOOL_ID || 'SCH001').trim() || 'SCH001';

  if (!rawUrl || !rawKey) {
    return {
      configured: false,
      url: '',
      host: '',
      serviceRoleKey: '',
      schoolId,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      configured: false,
      url: '',
      host: '',
      serviceRoleKey: '',
      schoolId,
      error: 'SUPABASE_URL मान्य HTTPS URL नहीं है।',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    parsed.protocol !== 'https:' ||
    (!host.endsWith('.supabase.co') && !host.endsWith('.supabase.in'))
  ) {
    return {
      configured: false,
      url: '',
      host: '',
      serviceRoleKey: '',
      schoolId,
      error: 'SUPABASE_URL केवल https://*.supabase.co या https://*.supabase.in होना चाहिए।',
    };
  }

  return {
    configured: true,
    url: `${parsed.protocol}//${parsed.host}`,
    host: parsed.host,
    serviceRoleKey: rawKey,
    schoolId,
  };
}

function buildHeaders(serviceRoleKey: string, extra?: Record<string, string>): Record<string, string> {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

function pickString(row: Record<string, any>, keys: string[]): string {
  for (const k of keys) {
    const val = row[k];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  // Case-insensitive fallback
  const lowerMap = new Map<string, any>();
  for (const rk of Object.keys(row || {})) {
    lowerMap.set(rk.trim().toLowerCase(), row[rk]);
  }
  for (const k of keys) {
    const val = lowerMap.get(k.trim().toLowerCase());
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

function pickNumber(row: Record<string, any>, keys: string[]): number {
  const s = pickString(row, keys).replace(/[,₹\s]/g, '');
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function sanitizeJsonObject(row: any): Record<string, any> {
  const clean: Record<string, any> = {};
  if (!row || typeof row !== 'object') return clean;
  for (const k of Object.keys(row)) {
    const val = row[k];
    if (val === undefined) continue;
    if (typeof val === 'string' && val.length > 49000) {
      clean[k] = val.slice(0, 49000);
    } else if (typeof val === 'number' && !Number.isFinite(val)) {
      clean[k] = 0;
    } else {
      clean[k] = val;
    }
  }
  return clean;
}

function mapRowForTable(
  table: Phase1TableKey,
  schoolId: string,
  rawRow: Record<string, any>,
  index: number
): Record<string, any> | null {
  if (!rawRow || typeof rawRow !== 'object') return null;
  const raw_data = sanitizeJsonObject(rawRow);
  const synced_at = new Date().toISOString();

  if (table === 'students') {
    const student_id = pickString(rawRow, ['Student_ID', 'student_id', 'ID', 'id']);
    const admission_number = pickString(rawRow, ['Admission_Number', 'admission_number', 'Admission_No']);
    const student_name = pickString(rawRow, ['Student_Name', 'student_name', 'Name']);
    if (!student_id && !student_name) return null;
    const record_key = (student_id || admission_number || `${student_name}_${index}`).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      student_id,
      admission_number,
      roll_number: pickString(rawRow, ['Roll_Number', 'roll_number', 'Roll_No']),
      student_name,
      class_name: pickString(rawRow, ['Class', 'class', 'Class_Name']),
      father_name: pickString(rawRow, ['Father_Name', 'father_name']),
      mother_name: pickString(rawRow, ['Mother_Name', 'mother_name']),
      parent_mobile: pickString(rawRow, ['Parent_Mobile', 'parent_mobile', 'Mobile', 'Phone']),
      balance_amount: pickNumber(rawRow, ['Balance_Amount', 'balance_amount', 'Balance']),
      session_start_month: pickString(rawRow, ['Session_Start_Month', 'session_start_month']),
      village_route: pickString(rawRow, ['Village/rRoute', 'Village', 'village_route', 'Route']),
      raw_data,
      synced_at,
    };
  }

  if (table === 'app_users') {
    const user_id = pickString(rawRow, ['User_ID', 'user_id', 'ID', 'id']);
    const username = pickString(rawRow, ['Username', 'username', 'Email', 'email', 'Mobile']);
    const full_name = pickString(rawRow, ['Name', 'Full_Name', 'full_name', 'Teacher_Name']);
    if (!user_id && !username && !full_name) return null;
    const record_key = (user_id || username || `${full_name}_${index}`).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      user_id,
      username,
      full_name,
      designation: pickString(rawRow, ['Designation', 'Role', 'designation', 'role']),
      assigned_class: pickString(rawRow, ['Assigned_Class', 'Class', 'assigned_class']),
      mobile: pickString(rawRow, ['Mobile', 'Phone', 'mobile', 'phone']),
      status: pickString(rawRow, ['Status', 'status']) || 'Active',
      raw_data,
      synced_at,
    };
  }

  if (table === 'fee_collection') {
    const receipt_no = pickString(rawRow, ['Receipt_No', 'Receipt_Number', 'receipt_no', 'ID']);
    const student_id = pickString(rawRow, ['Student_ID', 'student_id']);
    const month_label = pickString(rawRow, ['Month', 'month']);
    const payment_date = pickString(rawRow, ['Date', 'Payment_Date', 'date']);
    const amount_paid = pickNumber(rawRow, ['Amount_Paid', 'Paid_Amount', 'amount_paid', 'Amount']);
    if (!receipt_no && !student_id && amount_paid === 0) return null;
    const fallbackKey = `fee_${student_id}_${month_label}_${payment_date}_${amount_paid}_${index}`;
    const record_key = (receipt_no || fallbackKey).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      receipt_no,
      student_id,
      student_name: pickString(rawRow, ['Student_Name', 'student_name', 'Name']),
      class_name: pickString(rawRow, ['Class', 'class']),
      month_label,
      amount_paid,
      payment_date,
      payment_mode: pickString(rawRow, ['Payment_Mode', 'Mode', 'payment_mode']),
      received_by: pickString(rawRow, ['Received_By', 'Collected_By', 'received_by']),
      raw_data,
      synced_at,
    };
  }

  if (table === 'behavior_records') {
    const behavior_id = pickString(rawRow, ['Behavior_ID', 'behavior_id', 'ID', 'id']);
    const student_id = pickString(rawRow, ['Student_ID', 'student_id']);
    const record_date = pickString(rawRow, ['Date', 'date']);
    if (!behavior_id && !student_id) return null;
    const fallbackKey = `beh_${student_id}_${record_date}_${index}`;
    const record_key = (behavior_id || fallbackKey).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      behavior_id,
      student_id,
      class_name: pickString(rawRow, ['Class', 'class']),
      record_date,
      is_present: pickString(rawRow, ['Is_Present', 'Attendance', 'is_present', 'Status']),
      discipline: pickString(rawRow, ['Discipline', 'discipline']),
      remark: pickString(rawRow, ['Remark', 'Remarks', 'remark']),
      raw_data,
      synced_at,
    };
  }

  // whatsapp_alert_logs
  const id = pickString(rawRow, ['id', 'ID', 'Log_ID']);
  const log_date = pickString(rawRow, ['date', 'Date']);
  const recipient_id = pickString(rawRow, ['recipientId', 'Recipient_ID', 'Student_ID']);
  const mobile = pickString(rawRow, ['mobile', 'Mobile', 'Phone']);
  if (!id && !recipient_id && !mobile) return null;
  const fallbackKey = `wa_${recipient_id}_${log_date}_${pickString(rawRow, ['time', 'Time'])}_${index}`;
  const record_key = (id || fallbackKey).toLowerCase().trim();
  return {
    school_id: schoolId,
    record_key,
    log_date,
    log_time: pickString(rawRow, ['time', 'Time']),
    alert_type: pickString(rawRow, ['alertType', 'Alert_Type', 'type']),
    recipient_type: pickString(rawRow, ['recipientType', 'Recipient_Type']),
    recipient_id,
    recipient_name: pickString(rawRow, ['recipientName', 'Recipient_Name']),
    class_or_role: pickString(rawRow, ['classOrRole', 'Class_Or_Role', 'Class']),
    mobile,
    amount: pickNumber(rawRow, ['amount', 'Amount']),
    summary: pickString(rawRow, ['summary', 'Summary']).slice(0, 1000),
    sent_by: pickString(rawRow, ['sentBy', 'Sent_By']) || 'Manager',
    raw_data,
    synced_at,
  };
}

export interface TableHealthStatus {
  key: Phase1TableKey;
  label: string;
  sheetTabHint: string;
  exists: boolean;
  rowCount: number;
  error?: string;
}

export async function testSupabaseConnection(): Promise<{
  configured: boolean;
  ok: boolean;
  host: string;
  schoolId: string;
  tables: TableHealthStatus[];
  error?: string;
}> {
  const cfg = getSupabaseConfig();
  if (!cfg.configured) {
    return {
      configured: false,
      ok: false,
      host: '',
      schoolId: cfg.schoolId,
      tables: PHASE1_TABLES.map((t) => ({
        ...t,
        exists: false,
        rowCount: 0,
      })),
      error: cfg.error,
    };
  }

  const tables: TableHealthStatus[] = [];
  let anyNetworkError = '';

  for (const meta of PHASE1_TABLES) {
    if (!PHASE1_TABLE_SET.has(meta.key)) continue;
    try {
      const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(meta.key)}?select=record_key&school_id=eq.${encodeURIComponent(cfg.schoolId)}`;
      const res = await fetch(endpoint, {
        method: 'HEAD',
        headers: buildHeaders(cfg.serviceRoleKey, {
          Prefer: 'count=exact',
        }),
        signal: AbortSignal.timeout(8000),
      });

      if (res.ok || res.status === 206) {
        const contentRange = String(res.headers.get('content-range') || '');
        const match = contentRange.match(/\/(\d+)$/);
        tables.push({
          ...meta,
          exists: true,
          rowCount: match ? Number(match[1]) : 0,
        });
      } else if (res.status === 404) {
        tables.push({
          ...meta,
          exists: false,
          rowCount: 0,
          error: 'टेबल अभी नहीं बनी (SQL Schema चलाएँ)',
        });
      } else if (res.status === 401 || res.status === 403) {
        const msg = 'SUPABASE_SERVICE_ROLE_KEY गलत है या अनुमति नहीं है';
        anyNetworkError = msg;
        tables.push({
          ...meta,
          exists: false,
          rowCount: 0,
          error: msg,
        });
      } else {
        tables.push({
          ...meta,
          exists: false,
          rowCount: 0,
          error: `HTTP ${res.status}`,
        });
      }
    } catch (err: any) {
      const msg = err?.message || 'नेटवर्क त्रुटि';
      anyNetworkError = msg;
      tables.push({
        ...meta,
        exists: false,
        rowCount: 0,
        error: msg,
      });
    }
  }

  const allExist = tables.length === PHASE1_TABLES.length && tables.every((t) => t.exists);
  return {
    configured: true,
    ok: allExist && !anyNetworkError,
    host: cfg.host,
    schoolId: cfg.schoolId,
    tables,
    error: anyNetworkError || (!allExist ? 'कुछ टेबल्स अभी Supabase में बननी बाकी हैं — नीचे दिया SQL स्क्रिप्ट चलाएँ।' : undefined),
  };
}

export interface TableImportResult {
  key: Phase1TableKey;
  label: string;
  sourceCount: number;
  importedCount: number;
  skippedCount: number;
  ok: boolean;
  error?: string;
}

export async function upsertPhase1TableRows(
  table: Phase1TableKey,
  rawRows: Record<string, any>[]
): Promise<TableImportResult> {
  const meta = PHASE1_TABLES.find((t) => t.key === table)!;
  const cfg = getSupabaseConfig();
  if (!cfg.configured) {
    return {
      key: table,
      label: meta.label,
      sourceCount: rawRows.length,
      importedCount: 0,
      skippedCount: rawRows.length,
      ok: false,
      error: cfg.error || 'Supabase सेटअप पूरा नहीं है।',
    };
  }

  // Deduplicate by record_key (last row wins) so PostgREST upsert never fails inside a batch
  const deduped = new Map<string, Record<string, any>>();
  let skippedCount = 0;
  for (let i = 0; i < rawRows.length; i++) {
    const mapped = mapRowForTable(table, cfg.schoolId, rawRows[i], i);
    if (!mapped) {
      skippedCount++;
      continue;
    }
    deduped.set(String(mapped.record_key), mapped);
  }

  const rowsToUpsert = Array.from(deduped.values());
  if (rowsToUpsert.length === 0) {
    return {
      key: table,
      label: meta.label,
      sourceCount: rawRows.length,
      importedCount: 0,
      skippedCount,
      ok: true,
    };
  }

  const BATCH_SIZE = 100;
  let importedCount = 0;
  const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(table)}?on_conflict=school_id,record_key`;

  for (let i = 0; i < rowsToUpsert.length; i += BATCH_SIZE) {
    const batch = rowsToUpsert.slice(i, i + BATCH_SIZE);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: buildHeaders(cfg.serviceRoleKey, {
          Prefer: 'resolution=merge-duplicates,return=minimal',
        }),
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        let friendlyErr = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(errText);
          friendlyErr = parsed?.message || parsed?.details || friendlyErr;
        } catch {
          if (errText) friendlyErr = errText.slice(0, 180);
        }
        return {
          key: table,
          label: meta.label,
          sourceCount: rawRows.length,
          importedCount,
          skippedCount,
          ok: false,
          error: friendlyErr,
        };
      }
      importedCount += batch.length;
    } catch (err: any) {
      return {
        key: table,
        label: meta.label,
        sourceCount: rawRows.length,
        importedCount,
        skippedCount,
        ok: false,
        error: err?.message || 'Supabase अपलोड एरर',
      };
    }
  }

  return {
    key: table,
    label: meta.label,
    sourceCount: rawRows.length,
    importedCount,
    skippedCount,
    ok: true,
  };
}
