import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import zlib from 'zlib';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI } from '@google/genai';
// Server-side Supabase Phase 1 & Phase 2 Integration Helper (HTTPS PostgREST — Serverless-safe)
// Inlined directly inside server.ts so Vercel Node ESM (`api/index.ts` -> `../server.js`)
// loads cleanly with zero relative local imports.
// Keeps SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY strictly on the server.

type Phase1TableKey =
  | 'students'
  | 'app_users'
  | 'fee_collection'
  | 'behavior_records'
  | 'whatsapp_alert_logs'
  | 'fee_master'
  | 'fee_waivers'
  | 'classes'
  | 'staff_attendance'
  | 'homework'
  | 'homework_tracker'
  | 'notices'
  | 'exam_datesheet'
  | 'bus_tracking'
  | 'route_stops'
  | 'social_links';

interface Phase1TableMeta {
  key: Phase1TableKey;
  label: string;
  sheetTabHint: string;
  phase: 1 | 2;
}

const PHASE1_TABLES: Phase1TableMeta[] = [
  { key: 'students', label: 'Students (छात्र)', sheetTabHint: 'Students', phase: 1 },
  { key: 'app_users', label: 'Users (स्टाफ लॉगिन)', sheetTabHint: 'Users', phase: 1 },
  { key: 'fee_collection', label: 'Fee Collection (फ़ीस)', sheetTabHint: 'Fee_Collection', phase: 1 },
  { key: 'behavior_records', label: 'Behavior & Attendance (हाजिरी)', sheetTabHint: 'Student_Behavior', phase: 1 },
  { key: 'whatsapp_alert_logs', label: 'WhatsApp Logs (अलर्ट लॉग्स)', sheetTabHint: 'WhatsApp_Alert_Logs', phase: 1 },
];

const PHASE2_TABLES: Phase1TableMeta[] = [
  { key: 'fee_master', label: 'Fee Master (क्लास फ़ीस)', sheetTabHint: 'Fee_Master', phase: 2 },
  { key: 'fee_waivers', label: 'Fee Waivers (छूट/माफ़ी)', sheetTabHint: 'Fee_Waivers', phase: 2 },
  { key: 'classes', label: 'Classes (कक्षाएँ)', sheetTabHint: 'Classes', phase: 2 },
  { key: 'staff_attendance', label: 'Staff Attendance (स्टाफ हाजिरी)', sheetTabHint: 'Staff_Attendance', phase: 2 },
  { key: 'homework', label: 'Homework (होमवर्क)', sheetTabHint: 'Homework', phase: 2 },
  { key: 'homework_tracker', label: 'Homework Tracker (ट्रैकर)', sheetTabHint: 'Homework_Tracker', phase: 2 },
  { key: 'notices', label: 'School Notices (सूचनाएँ)', sheetTabHint: 'School_Notices', phase: 2 },
  { key: 'exam_datesheet', label: 'Exam Datesheet (परीक्षा)', sheetTabHint: 'Exam_Datesheet', phase: 2 },
  { key: 'bus_tracking', label: 'Bus Tracking (बस लोकेशन)', sheetTabHint: 'Bus_Tracking', phase: 2 },
  { key: 'route_stops', label: 'Route Stops (स्टॉपेज)', sheetTabHint: 'Route_Stops', phase: 2 },
  { key: 'social_links', label: 'Social Links (लिंक्स)', sheetTabHint: 'Social_Links', phase: 2 },
];

const ALL_SUPABASE_TABLES: Phase1TableMeta[] = [...PHASE1_TABLES, ...PHASE2_TABLES];
const PHASE1_TABLE_SET = new Set<string>(ALL_SUPABASE_TABLES.map((t) => t.key));

const PHASE1_SCHEMA_SQL = `-- ============================================================================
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

const PHASE2_SCHEMA_SQL = `-- ============================================================================
-- EVS School Portal — Supabase Phase 2 Schema (11 Remaining Tables + Multi-School)
-- Safe to re-run multiple times (uses IF NOT EXISTS). Does NOT touch Phase 1 data.
-- RLS is ENABLED with default-deny on every table.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.fee_master (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  class_name TEXT,
  monthly_fee NUMERIC DEFAULT 0,
  admission_fee NUMERIC DEFAULT 0,
  exam_fee NUMERIC DEFAULT 0,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
ALTER TABLE public.fee_master ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.fee_waivers (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  student_id TEXT,
  is_free BOOLEAN DEFAULT false,
  monthly_discount NUMERIC DEFAULT 0,
  reason TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
ALTER TABLE public.fee_waivers ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.classes (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  class_name TEXT,
  section TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
ALTER TABLE public.classes ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.staff_attendance (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  user_id TEXT,
  staff_name TEXT,
  record_date TEXT,
  status TEXT,
  check_in TEXT,
  check_out TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
CREATE INDEX IF NOT EXISTS idx_staff_att_school_date ON public.staff_attendance (school_id, record_date);
ALTER TABLE public.staff_attendance ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.homework (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  homework_id TEXT,
  hw_date TEXT,
  class_name TEXT,
  subject TEXT,
  teacher TEXT,
  detail TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
CREATE INDEX IF NOT EXISTS idx_homework_school_date ON public.homework (school_id, hw_date);
ALTER TABLE public.homework ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.homework_tracker (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  student_id TEXT,
  hw_date TEXT,
  class_name TEXT,
  subject TEXT,
  status TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
CREATE INDEX IF NOT EXISTS idx_hw_tracker_school_date ON public.homework_tracker (school_id, hw_date);
ALTER TABLE public.homework_tracker ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.notices (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  notice_id TEXT,
  notice_date TEXT,
  title TEXT,
  target_audience TEXT,
  message TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
CREATE INDEX IF NOT EXISTS idx_notices_school_date ON public.notices (school_id, notice_date);
ALTER TABLE public.notices ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.exam_datesheet (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  exam_name TEXT,
  class_name TEXT,
  subject TEXT,
  exam_date TEXT,
  exam_time TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
ALTER TABLE public.exam_datesheet ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.bus_tracking (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  bus_id TEXT,
  driver_name TEXT,
  current_location TEXT,
  last_updated TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
ALTER TABLE public.bus_tracking ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.route_stops (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  bus_id TEXT,
  stop_name TEXT,
  stop_order NUMERIC DEFAULT 0,
  latitude NUMERIC,
  longitude NUMERIC,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
ALTER TABLE public.route_stops ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.social_links (
  school_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  platform TEXT,
  url TEXT,
  label TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, record_key)
);
ALTER TABLE public.social_links ENABLE ROW LEVEL SECURITY;
`;

const FULL_SUPABASE_SCHEMA_SQL = `${PHASE1_SCHEMA_SQL}\n${PHASE2_SCHEMA_SQL}`;

interface SupabaseConfig {
  configured: boolean;
  url: string;
  host: string;
  serviceRoleKey: string;
  schoolId: string;
  error?: string;
}

function getSupabaseConfig(): SupabaseConfig {
  const stripQuotes = (v: string) => v.trim().replace(/^["']+|["']+$/g, '').trim();
  const rawUrl = stripQuotes(String(process.env.SUPABASE_URL || '')).replace(/\/+$/, '');
  const rawKey = stripQuotes(String(process.env.SUPABASE_SERVICE_ROLE_KEY || ''));
  const rawSid = stripQuotes(String(process.env.SCHOOL_ID || process.env.VITE_SCHOOL_ID || '')).toUpperCase();
  const rawCode = stripQuotes(String(process.env.SCHOOL_CODE || process.env.VITE_SCHOOL_CODE || 'EVS')).toUpperCase();
  const schoolId = rawSid || (rawCode === 'EVS' ? 'SCH001' : rawCode);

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

function buildSupabaseHeaders(serviceRoleKey: string, extra?: Record<string, string>): Record<string, string> {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

function pickSupabaseString(row: Record<string, any>, keys: string[]): string {
  for (const k of keys) {
    const val = row[k];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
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

function pickSupabaseNumber(row: Record<string, any>, keys: string[]): number {
  const s = pickSupabaseString(row, keys).replace(/[,₹\s]/g, '');
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function pickSupabaseNullableNumber(row: Record<string, any>, keys: string[]): number | null {
  const s = pickSupabaseString(row, keys).replace(/[,₹\s]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function sanitizeSupabaseJsonObject(row: any): Record<string, any> {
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

function mapRowForPhase1Table(
  table: Phase1TableKey,
  schoolId: string,
  rawRow: Record<string, any>,
  index: number
): Record<string, any> | null {
  if (!rawRow || typeof rawRow !== 'object') return null;
  const raw_data = sanitizeSupabaseJsonObject(rawRow);
  const synced_at = new Date().toISOString();

  if (table === 'students') {
    const student_id = pickSupabaseString(rawRow, ['Student_ID', 'student_id', 'ID', 'id']);
    const admission_number = pickSupabaseString(rawRow, ['Admission_Number', 'admission_number', 'Admission_No']);
    const student_name = pickSupabaseString(rawRow, ['Student_Name', 'student_name', 'Name']);
    if (!student_id && !student_name) return null;
    const record_key = (student_id || admission_number || `${student_name}_${index}`).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      student_id,
      admission_number,
      roll_number: pickSupabaseString(rawRow, ['Roll_Number', 'roll_number', 'Roll_No']),
      student_name,
      class_name: pickSupabaseString(rawRow, ['Class', 'class', 'Class_Name']),
      father_name: pickSupabaseString(rawRow, ['Father_Name', 'father_name']),
      mother_name: pickSupabaseString(rawRow, ['Mother_Name', 'mother_name']),
      parent_mobile: pickSupabaseString(rawRow, ['Parent_Mobile', 'parent_mobile', 'Mobile', 'Phone']),
      balance_amount: pickSupabaseNumber(rawRow, ['Balance_Amount', 'balance_amount', 'Balance']),
      session_start_month: pickSupabaseString(rawRow, ['Session_Start_Month', 'session_start_month']),
      village_route: pickSupabaseString(rawRow, ['Village/rRoute', 'Village', 'village_route', 'Route']),
      raw_data,
      synced_at,
    };
  }

  if (table === 'app_users') {
    const user_id = pickSupabaseString(rawRow, ['User_ID', 'user_id', 'ID', 'id']);
    const username = pickSupabaseString(rawRow, ['Username', 'username', 'Email', 'email', 'Mobile']);
    const full_name = pickSupabaseString(rawRow, ['Name', 'Full_Name', 'full_name', 'Teacher_Name']);
    if (!user_id && !username && !full_name) return null;
    const record_key = (user_id || username || `${full_name}_${index}`).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      user_id,
      username,
      full_name,
      designation: pickSupabaseString(rawRow, ['Designation', 'Role', 'designation', 'role']),
      assigned_class: pickSupabaseString(rawRow, ['Assigned_Class', 'Class', 'assigned_class']),
      mobile: pickSupabaseString(rawRow, ['Mobile', 'Mobile_number', 'Phone', 'mobile', 'phone']),
      status: pickSupabaseString(rawRow, ['Status', 'status']) || 'Active',
      raw_data,
      synced_at,
    };
  }

  if (table === 'fee_collection') {
    const receipt_no = pickSupabaseString(rawRow, ['Receipt_No', 'Receipt_Number', 'receipt_no', 'ID']);
    const student_id = pickSupabaseString(rawRow, ['Student_ID', 'student_id']);
    const month_label = pickSupabaseString(rawRow, ['Month', 'month']);
    const payment_date = pickSupabaseString(rawRow, ['Date', 'Payment_Date', 'date']);
    const amount_paid = pickSupabaseNumber(rawRow, ['Amount_Paid', 'Paid_Amount', 'amount_paid', 'Amount']);
    if (!receipt_no && !student_id && amount_paid === 0) return null;
    const fallbackKey = `fee_${student_id}_${month_label}_${payment_date}_${amount_paid}_${index}`;
    const record_key = (receipt_no || fallbackKey).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      receipt_no,
      student_id,
      student_name: pickSupabaseString(rawRow, ['Student_Name', 'student_name', 'Name']),
      class_name: pickSupabaseString(rawRow, ['Class', 'class']),
      month_label,
      amount_paid,
      payment_date,
      payment_mode: pickSupabaseString(rawRow, ['Payment_Mode', 'Mode', 'payment_mode']),
      received_by: pickSupabaseString(rawRow, ['Received_By', 'Collected_By', 'received_by']),
      raw_data,
      synced_at,
    };
  }

  if (table === 'behavior_records') {
    const behavior_id = pickSupabaseString(rawRow, ['Behavior_ID', 'behavior_id', 'ID', 'id']);
    const student_id = pickSupabaseString(rawRow, ['Student_ID', 'student_id']);
    const record_date = pickSupabaseString(rawRow, ['Date', 'date']);
    if (!behavior_id && !student_id) return null;
    const fallbackKey = `beh_${student_id}_${record_date}_${index}`;
    const record_key = (behavior_id || fallbackKey).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      behavior_id,
      student_id,
      class_name: pickSupabaseString(rawRow, ['Class', 'class']),
      record_date,
      is_present: pickSupabaseString(rawRow, ['Is_Present', 'Attendance', 'is_present', 'Status']),
      discipline: pickSupabaseString(rawRow, ['Discipline', 'discipline']),
      remark: pickSupabaseString(rawRow, ['Remark', 'Remarks', 'remark']),
      raw_data,
      synced_at,
    };
  }

  if (table === 'whatsapp_alert_logs') {
    const id = pickSupabaseString(rawRow, ['id', 'ID', 'Log_ID']);
    const log_date = pickSupabaseString(rawRow, ['date', 'Date']);
    const recipient_id = pickSupabaseString(rawRow, ['recipientId', 'Recipient_ID', 'Student_ID']);
    const mobile = pickSupabaseString(rawRow, ['mobile', 'Mobile', 'Phone']);
    if (!id && !recipient_id && !mobile) return null;
    const fallbackKey = `wa_${recipient_id}_${log_date}_${pickSupabaseString(rawRow, ['time', 'Time'])}_${index}`;
    const record_key = (id || fallbackKey).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      log_date,
      log_time: pickSupabaseString(rawRow, ['time', 'Time']),
      alert_type: pickSupabaseString(rawRow, ['alertType', 'Alert_Type', 'type']),
      recipient_type: pickSupabaseString(rawRow, ['recipientType', 'Recipient_Type']),
      recipient_id,
      recipient_name: pickSupabaseString(rawRow, ['recipientName', 'Recipient_Name']),
      class_or_role: pickSupabaseString(rawRow, ['classOrRole', 'Class_Or_Role', 'Class']),
      mobile,
      amount: pickSupabaseNumber(rawRow, ['amount', 'Amount']),
      summary: pickSupabaseString(rawRow, ['summary', 'Summary']).slice(0, 1000),
      sent_by: pickSupabaseString(rawRow, ['sentBy', 'Sent_By']) || 'Manager',
      raw_data,
      synced_at,
    };
  }

  if (table === 'fee_master') {
    const class_name = pickSupabaseString(rawRow, ['Class', 'Class_Name', 'class_name', 'class']);
    if (!class_name) return null;
    return {
      school_id: schoolId,
      record_key: class_name.toLowerCase().trim(),
      class_name,
      monthly_fee: pickSupabaseNumber(rawRow, ['Monthly_Fee', 'Tuition_Fee', 'monthly_fee', 'monthlyTuition', 'Fee', 'Amount']),
      admission_fee: pickSupabaseNumber(rawRow, ['Admission_Fee', 'admission_fee', 'admissionFee']),
      exam_fee: pickSupabaseNumber(rawRow, ['Exam_Fee', 'exam_fee', 'examFee']),
      raw_data,
      synced_at,
    };
  }

  if (table === 'fee_waivers') {
    const student_id = pickSupabaseString(rawRow, ['Student_ID', 'student_id', 'ID']);
    if (!student_id) return null;
    const isFreeVal = rawRow.Is_Free ?? rawRow.isFree ?? rawRow.is_free;
    const is_free = isFreeVal === true || String(isFreeVal || '').toLowerCase() === 'true' || String(isFreeVal || '').toLowerCase() === 'yes';
    return {
      school_id: schoolId,
      record_key: student_id.toLowerCase().trim(),
      student_id,
      is_free,
      monthly_discount: pickSupabaseNumber(rawRow, ['Monthly_Discount', 'monthlyDiscount', 'monthly_discount', 'Discount']),
      reason: pickSupabaseString(rawRow, ['Reason', 'reason', 'Remark']),
      raw_data,
      synced_at,
    };
  }

  if (table === 'classes') {
    const class_name = pickSupabaseString(rawRow, ['Class', 'Class_Name', 'class_name', 'Name', 'name']);
    if (!class_name) return null;
    const section = pickSupabaseString(rawRow, ['Section', 'section']);
    const record_key = `${class_name}${section ? '_' + section : ''}`.toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      class_name,
      section,
      raw_data,
      synced_at,
    };
  }

  if (table === 'staff_attendance') {
    const user_id = pickSupabaseString(rawRow, ['User_ID', 'user_id', 'Staff_ID', 'staff_id', 'ID']);
    const staff_name = pickSupabaseString(rawRow, ['Staff_Name', 'Name', 'staff_name', 'name']);
    const record_date = pickSupabaseString(rawRow, ['Date', 'date', 'Record_Date']);
    if (!user_id && !staff_name) return null;
    const explicitId = pickSupabaseString(rawRow, ['Attendance_ID', 'Record_ID', 'record_id']);
    const record_key = (explicitId || `sa_${user_id || staff_name}_${record_date || index}`).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      user_id,
      staff_name,
      record_date,
      status: pickSupabaseString(rawRow, ['Status', 'status', 'Attendance']) || 'Present',
      check_in: pickSupabaseString(rawRow, ['Check_In', 'In_Time', 'check_in', 'Time']),
      check_out: pickSupabaseString(rawRow, ['Check_Out', 'Out_Time', 'check_out']),
      raw_data,
      synced_at,
    };
  }

  if (table === 'homework') {
    const homework_id = pickSupabaseString(rawRow, ['Homework_ID', 'homework_id', 'ID', 'id']);
    const hw_date = pickSupabaseString(rawRow, ['Date', 'date']);
    const class_name = pickSupabaseString(rawRow, ['Class', 'Class_Name', 'class_name', 'class']);
    const subject = pickSupabaseString(rawRow, ['Subject', 'subject']);
    if (!homework_id && !class_name && !subject) return null;
    const record_key = (homework_id || `hw_${class_name}_${subject}_${hw_date}_${index}`).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      homework_id,
      hw_date,
      class_name,
      subject,
      teacher: pickSupabaseString(rawRow, ['Teacher', 'Teacher_Name', 'teacher']),
      detail: pickSupabaseString(rawRow, ['Homework_Detail', 'Detail', 'detail', 'Description', 'Homework']).slice(0, 4000),
      raw_data,
      synced_at,
    };
  }

  if (table === 'homework_tracker') {
    const record_id = pickSupabaseString(rawRow, ['Record_ID', 'record_id', 'ID', 'id']);
    const student_id = pickSupabaseString(rawRow, ['Student_ID', 'student_id']);
    const hw_date = pickSupabaseString(rawRow, ['Date', 'date']);
    const subject = pickSupabaseString(rawRow, ['Subject', 'subject']) || 'General';
    if (!record_id && !student_id) return null;
    const record_key = (record_id || `trk_${student_id}_${hw_date || index}_${subject}`).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      student_id,
      hw_date,
      class_name: pickSupabaseString(rawRow, ['Class', 'class', 'Class_Name']),
      subject,
      status: pickSupabaseString(rawRow, ['Status', 'status']) || 'Pending',
      raw_data,
      synced_at,
    };
  }

  if (table === 'notices') {
    const notice_id = pickSupabaseString(rawRow, ['Notice_ID', 'notice_id', 'ID', 'id']);
    const title = pickSupabaseString(rawRow, ['Title', 'title', 'Subject', 'Heading']);
    const notice_date = pickSupabaseString(rawRow, ['Date', 'date']);
    if (!notice_id && !title && !pickSupabaseString(rawRow, ['Message', 'message', 'Content'])) return null;
    const record_key = (notice_id || `ntc_${notice_date}_${title.slice(0, 24)}_${index}`).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      notice_id,
      notice_date,
      title,
      target_audience: pickSupabaseString(rawRow, ['Target', 'Target_Audience', 'Audience', 'Class', 'Role']) || 'All',
      message: pickSupabaseString(rawRow, ['Message', 'message', 'Detail', 'Content', 'Body']).slice(0, 4000),
      raw_data,
      synced_at,
    };
  }

  if (table === 'exam_datesheet') {
    const exam_name = pickSupabaseString(rawRow, ['Exam_Name', 'Exam', 'exam_name']);
    const class_name = pickSupabaseString(rawRow, ['Class', 'Class_Name', 'class_name']);
    const exam_date = pickSupabaseString(rawRow, ['Date', 'Exam_Date', 'exam_date', 'date']);
    const dayLabel = pickSupabaseString(rawRow, ['Day', 'day']);
    const rawSubjectsObj = rawRow.subjects && typeof rawRow.subjects === 'object' ? rawRow.subjects : null;
    const subject =
      pickSupabaseString(rawRow, ['Subject', 'subject']) ||
      (rawSubjectsObj ? Object.keys(rawSubjectsObj).length + ' classes' : '');
    if (!exam_name && !class_name && !subject && !exam_date) return null;
    const explicitId = pickSupabaseString(rawRow, ['ID', 'id', 'Row_ID']);
    const record_key = (
      explicitId ||
      `ex_${exam_date || index}_${dayLabel || exam_name || class_name || subject}`
    )
      .toLowerCase()
      .trim();
    return {
      school_id: schoolId,
      record_key,
      exam_name: exam_name || 'Datesheet',
      class_name: class_name || (rawSubjectsObj ? 'All Classes' : ''),
      subject,
      exam_date,
      exam_time: pickSupabaseString(rawRow, ['Time', 'Exam_Time', 'exam_time', 'Shift', 'day', 'Day']),
      raw_data,
      synced_at,
    };
  }

  if (table === 'bus_tracking') {
    const bus_id = pickSupabaseString(rawRow, ['Bus_ID', 'bus_id', 'busId', 'Vehicle_No', 'ID', 'id']);
    if (!bus_id) return null;
    return {
      school_id: schoolId,
      record_key: bus_id.toLowerCase().trim(),
      bus_id,
      driver_name: pickSupabaseString(rawRow, ['Driver_Name', 'driver_name', 'driverName', 'Driver']),
      current_location: pickSupabaseString(rawRow, ['Current_Location', 'current_location', 'currentLocationStr', 'Location', 'LatLng']),
      last_updated: pickSupabaseString(rawRow, ['Last_Updated', 'last_updated', 'lastUpdated', 'Updated_At', 'Timestamp']),
      raw_data,
      synced_at,
    };
  }

  if (table === 'route_stops') {
    const stop_name = pickSupabaseString(rawRow, ['Stop_Name', 'Stoppage', 'stop_name', 'Name', 'name']);
    const bus_id = pickSupabaseString(rawRow, ['Bus_ID', 'bus_id', 'Route', 'route']);
    const stop_id = pickSupabaseString(rawRow, ['Stop_ID', 'stop_id', 'ID', 'id']);
    if (!stop_name && !stop_id) return null;
    const record_key = (stop_id || `stp_${bus_id}_${stop_name}_${index}`).toLowerCase().trim();
    return {
      school_id: schoolId,
      record_key,
      bus_id,
      stop_name,
      stop_order: pickSupabaseNumber(rawRow, ['Order', 'Stop_Order', 'stop_order', 'Seq', 'S_No']),
      latitude: pickSupabaseNullableNumber(rawRow, ['Lat', 'Latitude', 'latitude', 'lat']),
      longitude: pickSupabaseNullableNumber(rawRow, ['Lng', 'Lon', 'Longitude', 'longitude', 'lng']),
      raw_data,
      synced_at,
    };
  }

  // social_links
  const platform = pickSupabaseString(rawRow, ['Platform', 'platform', 'Col_0', 'Type', 'Name', 'Title']);
  const url = pickSupabaseString(rawRow, ['URL', 'Url', 'url', 'URL_or_Number', 'Link', 'link', 'Number', 'Value']);
  if (!platform && !url) return null;
  const record_key = (pickSupabaseString(rawRow, ['ID', 'id']) || `soc_${platform}_${index}`).toLowerCase().trim();
  return {
    school_id: schoolId,
    record_key,
    platform,
    url,
    label: pickSupabaseString(rawRow, ['Label', 'label', 'Title_Hindi', 'Title', 'Name']) || platform,
    raw_data,
    synced_at,
  };
}

interface TableHealthStatus {
  key: Phase1TableKey;
  label: string;
  sheetTabHint: string;
  phase: 1 | 2;
  exists: boolean;
  rowCount: number;
  error?: string;
}

// Dual-write & Primary Data Source runtime control (Admin-only)
let supabaseDualWriteOverride: boolean | null = null;
let supabasePrimaryOverride: boolean | null = null;
const PHASE_A_TABLES: Phase1TableKey[] = [
  'students',
  'app_users',
  'fee_collection',
  'behavior_records',
  'whatsapp_alert_logs',
];
const PHASE_B_TABLES: Phase1TableKey[] = [
  'fee_master',
  'fee_waivers',
  'classes',
  'staff_attendance',
  'homework',
  'homework_tracker',
  'notices',
  'exam_datesheet',
  'bus_tracking',
  'route_stops',
  'social_links',
];
const PHASE_A_SHEET_KEY_MAP: Record<string, Phase1TableKey> = {
  // Phase A (core 4 in sheet-data + whatsapp_alert_logs via /api/whatsapp-logs)
  students: 'students',
  users_safe: 'app_users',
  fee_collection: 'fee_collection',
  behavior: 'behavior_records',
  // Phase B (all 11 additional sheet tables)
  fee_master: 'fee_master',
  fee_waivers: 'fee_waivers',
  classes: 'classes',
  staff_attendance: 'staff_attendance',
  homework: 'homework',
  homework_tracker: 'homework_tracker',
  notices: 'notices',
  exam_datesheet: 'exam_datesheet',
  bus_tracking: 'bus_tracking',
  route_stops: 'route_stops',
  social_links: 'social_links',
};
const supabaseDualWriteStats = {
  lastSyncAt: '' as string,
  lastAction: '' as string,
  lastTable: '' as string,
  lastStatus: '' as '' | 'ok' | 'error' | 'skipped',
  successCount: 0,
  errorCount: 0,
  lastError: '' as string,
};
const busDualWriteLastTs = new Map<string, number>();

function isSupabasePrimaryEnabled(): boolean {
  const cfg = getSupabaseConfig();
  if (!cfg.configured) return false;
  if (supabasePrimaryOverride !== null) return supabasePrimaryOverride;
  const envMode = String(process.env.DATA_SOURCE || 'supabase').trim().toLowerCase();
  return envMode !== 'sheet' && envMode !== 'sheets' && envMode !== 'false';
}

function getDataSourceMode(): 'supabase' | 'sheet' {
  return isSupabasePrimaryEnabled() ? 'supabase' : 'sheet';
}

function isSupabaseDualWriteEnabled(): boolean {
  const cfg = getSupabaseConfig();
  if (!cfg.configured) return false;
  if (supabaseDualWriteOverride !== null) return supabaseDualWriteOverride;
  if (String(process.env.SUPABASE_DUAL_WRITE || '').toLowerCase() === 'false') return false;
  return true;
}

async function testSupabaseConnection(): Promise<{
  configured: boolean;
  ok: boolean;
  host: string;
  schoolId: string;
  dataSourceMode: 'supabase' | 'sheet';
  supabasePrimaryEnabled: boolean;
  phaseATables: Phase1TableKey[];
  dualWriteEnabled: boolean;
  dualWriteStats: typeof supabaseDualWriteStats;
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
      dataSourceMode: 'sheet',
      supabasePrimaryEnabled: false,
      phaseATables: PHASE_A_TABLES,
      dualWriteEnabled: false,
      dualWriteStats: { ...supabaseDualWriteStats },
      tables: ALL_SUPABASE_TABLES.map((t) => ({
        ...t,
        exists: false,
        rowCount: 0,
      })),
      error: cfg.error,
    };
  }

  const tables: TableHealthStatus[] = [];
  let anyNetworkError = '';

  const checks = await Promise.all(
    ALL_SUPABASE_TABLES.filter((m) => PHASE1_TABLE_SET.has(m.key)).map(async (meta): Promise<TableHealthStatus> => {
      try {
        const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(meta.key)}?select=record_key&school_id=eq.${encodeURIComponent(cfg.schoolId)}`;
        const res = await fetch(endpoint, {
          method: 'HEAD',
          headers: buildSupabaseHeaders(cfg.serviceRoleKey, {
            Prefer: 'count=exact',
          }),
          signal: AbortSignal.timeout(8000),
        });

        if (res.ok || res.status === 206) {
          const contentRange = String(res.headers.get('content-range') || '');
          const match = contentRange.match(/\/(\d+)$/);
          return {
            ...meta,
            exists: true,
            rowCount: match ? Number(match[1]) : 0,
          };
        }
        if (res.status === 404) {
          return {
            ...meta,
            exists: false,
            rowCount: 0,
            error: 'टेबल अभी नहीं बनी (SQL Schema चलाएँ)',
          };
        }
        if (res.status === 401 || res.status === 403) {
          const msg = 'SUPABASE_SERVICE_ROLE_KEY गलत है या अनुमति नहीं है';
          anyNetworkError = msg;
          return {
            ...meta,
            exists: false,
            rowCount: 0,
            error: msg,
          };
        }
        return {
          ...meta,
          exists: false,
          rowCount: 0,
          error: `HTTP ${res.status}`,
        };
      } catch (err: any) {
        const msg = err?.message || 'नेटवर्क त्रुटि';
        anyNetworkError = msg;
        return {
          ...meta,
          exists: false,
          rowCount: 0,
          error: msg,
        };
      }
    })
  );
  tables.push(...checks);

  const allExist = tables.length === ALL_SUPABASE_TABLES.length && tables.every((t) => t.exists);
  return {
    configured: true,
    ok: allExist && !anyNetworkError,
    host: cfg.host,
    schoolId: cfg.schoolId,
    dataSourceMode: getDataSourceMode(),
    supabasePrimaryEnabled: isSupabasePrimaryEnabled(),
    phaseATables: PHASE_A_TABLES,
    dualWriteEnabled: isSupabaseDualWriteEnabled(),
    dualWriteStats: { ...supabaseDualWriteStats },
    tables,
    error: anyNetworkError || (!allExist ? 'कुछ टेबल्स अभी Supabase में बननी बाकी हैं — नीचे दिया SQL स्क्रिप्ट चलाएँ।' : undefined),
  };
}

interface TableImportResult {
  key: Phase1TableKey;
  label: string;
  sourceCount: number;
  importedCount: number;
  skippedCount: number;
  ok: boolean;
  error?: string;
}

async function upsertPhase1TableRows(
  table: Phase1TableKey,
  rawRows: Record<string, any>[],
  timeoutMs = 20000
): Promise<TableImportResult> {
  const meta = ALL_SUPABASE_TABLES.find((t) => t.key === table)!;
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
    const mapped = mapRowForPhase1Table(table, cfg.schoolId, rawRows[i], i);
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
        headers: buildSupabaseHeaders(cfg.serviceRoleKey, {
          Prefer: 'resolution=merge-duplicates,return=minimal',
        }),
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(timeoutMs),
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

async function deleteSupabaseRowByKey(table: Phase1TableKey, recordKey: string): Promise<{ ok: boolean; error?: string }> {
  const cfg = getSupabaseConfig();
  if (!cfg.configured || !PHASE1_TABLE_SET.has(table)) return { ok: false, error: 'Not configured' };
  const cleanKey = String(recordKey || '').toLowerCase().trim();
  if (!cleanKey) return { ok: false, error: 'Empty key' };
  try {
    const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(table)}?school_id=eq.${encodeURIComponent(cfg.schoolId)}&record_key=eq.${encodeURIComponent(cleanKey)}`;
    const res = await fetch(endpoint, {
      method: 'DELETE',
      headers: buildSupabaseHeaders(cfg.serviceRoleKey, { Prefer: 'return=minimal' }),
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Delete failed' };
  }
}

// Phase A: Paginated, school_id-scoped primary readers & canonical row merger
async function readPhase1TableRowsFromSupabase(
  table: Phase1TableKey,
  timeoutMs = 8000,
  maxRows = 20000
): Promise<{ ok: boolean; rows: Record<string, any>[]; error?: string }> {
  const cfg = getSupabaseConfig();
  if (!cfg.configured || !PHASE1_TABLE_SET.has(table)) {
    return { ok: false, rows: [], error: cfg.error || 'Supabase not configured' };
  }
  const PAGE_SIZE = 1000;
  const allRows: Record<string, any>[] = [];
  for (let offset = 0; offset < maxRows; offset += PAGE_SIZE) {
    try {
      const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(table)}?select=record_key,raw_data&school_id=eq.${encodeURIComponent(cfg.schoolId)}&limit=${PAGE_SIZE}&offset=${offset}`;
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: buildSupabaseHeaders(cfg.serviceRoleKey),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        return { ok: false, rows: allRows, error: `HTTP ${res.status}` };
      }
      const chunk = await res.json().catch(() => null);
      if (!Array.isArray(chunk) || chunk.length === 0) break;
      for (const item of chunk) {
        if (item && item.raw_data && typeof item.raw_data === 'object' && !Array.isArray(item.raw_data)) {
          allRows.push(item.raw_data);
        }
      }
      if (chunk.length < PAGE_SIZE) break;
    } catch (err: any) {
      return { ok: false, rows: allRows, error: err?.message || 'Supabase read error' };
    }
  }
  return { ok: true, rows: allRows };
}

async function readPhase1SingleRowFromSupabase(
  table: Phase1TableKey,
  recordKey: string,
  timeoutMs = 4500
): Promise<Record<string, any> | null> {
  const cfg = getSupabaseConfig();
  if (!cfg.configured || !PHASE1_TABLE_SET.has(table)) return null;
  const cleanKey = String(recordKey || '').toLowerCase().trim();
  if (!cleanKey) return null;
  try {
    const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(table)}?select=raw_data&school_id=eq.${encodeURIComponent(cfg.schoolId)}&record_key=eq.${encodeURIComponent(cleanKey)}&limit=1`;
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: buildSupabaseHeaders(cfg.serviceRoleKey),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const rows = await res.json().catch(() => null);
    if (Array.isArray(rows) && rows[0]?.raw_data && typeof rows[0].raw_data === 'object') {
      return rows[0].raw_data as Record<string, any>;
    }
    return null;
  } catch {
    return null;
  }
}

function buildCanonicalPhaseAStudentRow(payload: Record<string, any>, existing: Record<string, any> | null): Record<string, any> {
  const base = existing ? { ...existing } : {};
  const studentId = String(payload.student_id || payload.Student_ID || base.Student_ID || base.student_id || '').trim();
  const clearPhoto = Boolean(payload.clear_photo);
  const incomingPhoto = payload.student_photo ?? payload.Student_Photo;
  const resolvedPhoto = clearPhoto
    ? ''
    : incomingPhoto !== undefined
    ? String(incomingPhoto || '')
    : String(base.Student_Photo || base.student_photo || '');
  const villageVal =
    payload.village_route ?? payload['Village/rRoute'] ?? payload.village ?? payload.Village ?? base['Village/rRoute'] ?? base.Village ?? '';
  return {
    ...base,
    Student_ID: studentId,
    Admission_Number: payload.admission_number ?? payload.Admission_Number ?? base.Admission_Number ?? '',
    Roll_Number: payload.roll_number ?? payload.Roll_Number ?? base.Roll_Number ?? '',
    Student_Name: payload.student_name ?? payload.Student_Name ?? base.Student_Name ?? '',
    Class: payload.class ?? payload.Class ?? payload.class_name ?? base.Class ?? '',
    Father_Name: payload.father_name ?? payload.Father_Name ?? base.Father_Name ?? '',
    Mother_Name: payload.mother_name ?? payload.Mother_Name ?? base.Mother_Name ?? '',
    Parent_Mobile: payload.parent_mobile ?? payload.Parent_Mobile ?? base.Parent_Mobile ?? '',
    'Village/rRoute': String(villageVal || ''),
    Village: String(villageVal || ''),
    Student_Photo: resolvedPhoto,
    Balance_Amount:
      payload.balance_amount !== undefined
        ? Number(payload.balance_amount) || 0
        : Number(base.Balance_Amount || 0),
    Session_Start_Month: payload.session_start_month ?? payload.Session_Start_Month ?? base.Session_Start_Month ?? 'April',
    Fee_Waiver: payload.fee_waiver ?? payload.Fee_Waiver ?? base.Fee_Waiver ?? '',
    Gender: payload.gender ?? payload.Gender ?? base.Gender ?? '',
  };
}

function buildCanonicalPhaseAFeeRow(payload: Record<string, any>, existing: Record<string, any> | null, actionLower: string): Record<string, any> {
  const base = existing ? { ...existing } : {};
  const receiptNo = String(
    payload.receipt_no || payload.Receipt_Number || payload.Receipt_No || base.Receipt_Number || base.Receipt_No || ''
  ).trim();
  const isReversed = actionLower === 'reversefeereceipt';
  return {
    ...base,
    Receipt_Number: receiptNo,
    Receipt_No: receiptNo,
    Student_ID: payload.student_id ?? payload.Student_ID ?? base.Student_ID ?? '',
    Student_Name: payload.student_name ?? payload.Student_Name ?? base.Student_Name ?? '',
    Class: payload.class ?? payload.Class ?? base.Class ?? '',
    Date: payload.date ?? payload.Date ?? base.Date ?? '',
    Fee_Type: payload.fee_type ?? payload.Fee_Type ?? base.Fee_Type ?? 'Monthly Fee',
    Month: payload.month ?? payload.Month ?? base.Month ?? '',
    Total_Amount: payload.total_amount !== undefined ? Number(payload.total_amount) || 0 : Number(base.Total_Amount || 0),
    Discount_Amount: payload.discount_amount !== undefined ? Number(payload.discount_amount) || 0 : Number(base.Discount_Amount || 0),
    Net_Payable:
      payload.net_payable !== undefined
        ? Number(payload.net_payable) || 0
        : base.Net_Payable !== undefined
        ? Number(base.Net_Payable) || 0
        : payload.total_amount !== undefined
        ? Number(payload.total_amount) || 0
        : Number(base.Total_Amount || 0),
    Amount_Paid: isReversed
      ? 0
      : payload.amount_paid !== undefined
      ? Number(payload.amount_paid) || 0
      : Number(base.Amount_Paid || 0),
    Balance_Amount: payload.balance_amount !== undefined ? Number(payload.balance_amount) || 0 : Number(base.Balance_Amount || 0),
    Payment_Mode: payload.payment_mode ?? payload.Payment_Mode ?? base.Payment_Mode ?? 'Cash',
    Received_By: payload.received_by ?? payload.Received_By ?? base.Received_By ?? '',
    Allocations_Summary: payload.allocations_summary ?? payload.Allocations_Summary ?? base.Allocations_Summary ?? '',
    Notes: payload.notes ?? payload.Notes ?? base.Notes ?? '',
    ...(isReversed
      ? {
          Status: 'Reversed',
          Is_Reversed: true,
          Reversal_Reason: String(payload.reversal_reason || payload.reason || 'Reversed by Admin'),
          Reversed_By: String(payload.reversed_by || payload.received_by || 'Manager'),
          Reversed_At: new Date().toISOString(),
        }
      : {}),
  };
}

async function writePhaseAPrimaryToSupabase(
  actionRaw: string,
  payload: Record<string, any>
): Promise<{ handled: boolean; ok: boolean; table?: Phase1TableKey; error?: string }> {
  if (!isSupabasePrimaryEnabled()) return { handled: false, ok: false };
  const action = String(actionRaw || '').trim();
  const actLower = action.toLowerCase();

  try {
    if (actLower === 'deletestudent') {
      const sid = String(payload?.student_id || payload?.studentId || payload?.Student_ID || '').trim();
      if (!sid) return { handled: true, ok: false, table: 'students', error: 'Missing student_id' };
      const r = await deleteSupabaseRowByKey('students', sid);
      recordDualWriteOutcome(action, 'students', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'students', error: r.error };
    }
    if (actLower === 'deletefee') {
      const rno = String(payload?.receipt_no || payload?.original_receipt_no || payload?.Receipt_No || payload?.Receipt_Number || '').trim();
      if (!rno) return { handled: true, ok: false, table: 'fee_collection', error: 'Missing receipt_no' };
      const r = await deleteSupabaseRowByKey('fee_collection', rno);
      recordDualWriteOutcome(action, 'fee_collection', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'fee_collection', error: r.error };
    }
    if (actLower === 'deleteuser') {
      const key = String(payload?.user_id || payload?.userId || payload?.username || '').trim();
      if (!key) return { handled: true, ok: false, table: 'app_users', error: 'Missing user key' };
      const r = await deleteSupabaseRowByKey('app_users', key);
      recordDualWriteOutcome(action, 'app_users', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'app_users', error: r.error };
    }
    if (actLower === 'addstudent' || actLower === 'editstudent' || actLower === 'updatestudent') {
      const sid = String(payload?.student_id || payload?.studentId || payload?.Student_ID || '').trim();
      if (!sid) {
        // Let Sheet create a new ID if client didn't provide one
        return { handled: false, ok: false, table: 'students' };
      }
      const existing = await readPhase1SingleRowFromSupabase('students', sid);
      const canonical = buildCanonicalPhaseAStudentRow({ ...payload, student_id: sid }, existing);
      const r = await upsertPhase1TableRows('students', [canonical], 6000);
      recordDualWriteOutcome(action, 'students', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'students', error: r.error };
    }
    if (actLower === 'addfee' || actLower === 'editfee' || actLower === 'reversefeereceipt') {
      const origRno = String(payload?.original_receipt_no || '').trim();
      const rno = String(payload?.receipt_no || payload?.Receipt_Number || payload?.Receipt_No || origRno || '').trim();
      if (!rno) {
        return { handled: false, ok: false, table: 'fee_collection' };
      }
      const existing = await readPhase1SingleRowFromSupabase('fee_collection', origRno || rno);
      if (origRno && rno && origRno.toLowerCase() !== rno.toLowerCase()) {
        await deleteSupabaseRowByKey('fee_collection', origRno).catch(() => {});
      }
      const canonical = buildCanonicalPhaseAFeeRow({ ...payload, receipt_no: rno }, existing, actLower);
      const r = await upsertPhase1TableRows('fee_collection', [canonical], 6000);
      // Also keep student's Balance_Amount updated right away if provided
      const sid = String(canonical.Student_ID || '').trim();
      if (r.ok && sid && actLower !== 'reversefeereceipt' && payload?.balance_amount !== undefined) {
        const existingStu = await readPhase1SingleRowFromSupabase('students', sid);
        if (existingStu) {
          existingStu.Balance_Amount = Number(payload.balance_amount) || 0;
          await upsertPhase1TableRows('students', [existingStu], 4500).catch(() => {});
        }
      }
      recordDualWriteOutcome(action, 'fee_collection', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'fee_collection', error: r.error };
    }
    if (actLower === 'addbehavior') {
      const r = await upsertPhase1TableRows('behavior_records', [payload], 5000);
      recordDualWriteOutcome(action, 'behavior_records', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'behavior_records', error: r.error };
    }
    if (actLower === 'batchaddbehavior') {
      const list = Array.isArray(payload?.records)
        ? payload.records
        : Array.isArray(payload?.behavior)
        ? payload.behavior
        : [];
      if (list.length === 0) return { handled: true, ok: true, table: 'behavior_records' };
      const r = await upsertPhase1TableRows('behavior_records', list, 7000);
      recordDualWriteOutcome(action, 'behavior_records', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'behavior_records', error: r.error };
    }
    if (actLower === 'saveuser') {
      const u = (payload?.user && typeof payload.user === 'object') ? payload.user : payload;
      const r = await upsertPhase1TableRows('app_users', [u], 5000);
      recordDualWriteOutcome(action, 'app_users', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'app_users', error: r.error };
    }
    if (actLower === 'assignteacherclass' || actLower === 'updateuserclass') {
      const uid = String(payload?.user_id || payload?.userId || payload?.User_ID || '').trim();
      const cls = String(payload?.assigned_class || payload?.assignedClass || payload?.Assigned_Class || '').trim();
      if (!uid) return { handled: false, ok: false, table: 'app_users' };
      const existing = await readPhase1SingleRowFromSupabase('app_users', uid);
      if (existing) {
        existing.Assigned_Class = cls;
        const r = await upsertPhase1TableRows('app_users', [existing], 4500);
        recordDualWriteOutcome(action, 'app_users', r.ok, r.error);
        return { handled: true, ok: r.ok, table: 'app_users', error: r.error };
      }
      return { handled: false, ok: false, table: 'app_users' };
    }
    if (actLower === 'logwhatsappalert') {
      const entry = (payload?.log && typeof payload.log === 'object') ? payload.log : payload;
      const r = await upsertPhase1TableRows('whatsapp_alert_logs', [entry], 4500);
      recordDualWriteOutcome(action, 'whatsapp_alert_logs', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'whatsapp_alert_logs', error: r.error };
    }
    // ── Phase B: All 11 Additional Tables (Supabase FIRST + Sheet Backup) ──
    if (actLower === 'deletehomework') {
      const hid = String(payload?.homework_id || payload?.Homework_ID || payload?.id || payload?.composite_key || '').trim();
      if (!hid) return { handled: false, ok: false, table: 'homework' };
      const r = await deleteSupabaseRowByKey('homework', hid);
      recordDualWriteOutcome(action, 'homework', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'homework', error: r.error };
    }
    if (actLower === 'addhomework' || actLower === 'edithomework') {
      const r = await upsertPhase1TableRows('homework', [payload], 5000);
      recordDualWriteOutcome(action, 'homework', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'homework', error: r.error };
    }
    if (actLower === 'updatehomeworktracker') {
      const r = await upsertPhase1TableRows('homework_tracker', [payload], 5000);
      recordDualWriteOutcome(action, 'homework_tracker', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'homework_tracker', error: r.error };
    }
    if (actLower === 'bulkupdatehomeworktracker' && Array.isArray(payload?.student_ids)) {
      const cleanDate = payload.date || getLocalDateIST();
      const rows = payload.student_ids.map((sId: any) => ({
        record_id: `TRK-${sId}-${cleanDate}`,
        student_id: sId,
        date: cleanDate,
        class: payload.class || '',
        subject: payload.subject || 'General',
        status: payload.status || 'Completed',
      }));
      const r = await upsertPhase1TableRows('homework_tracker', rows, 6000);
      recordDualWriteOutcome(action, 'homework_tracker', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'homework_tracker', error: r.error };
    }
    if (actLower === 'recordstaffattendance' || actLower === 'addstaffattendance') {
      const r = await upsertPhase1TableRows('staff_attendance', [payload], 5000);
      recordDualWriteOutcome(action, 'staff_attendance', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'staff_attendance', error: r.error };
    }
    if (actLower === 'deletenotice') {
      const nid = String(payload?.notice_id || payload?.Notice_ID || payload?.id || '').trim();
      if (!nid) return { handled: false, ok: false, table: 'notices' };
      const r = await deleteSupabaseRowByKey('notices', nid);
      recordDualWriteOutcome(action, 'notices', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'notices', error: r.error };
    }
    if (actLower === 'addnotice' || actLower === 'editnotice' || actLower === 'savenotice') {
      const r = await upsertPhase1TableRows('notices', [payload?.notice || payload], 5000);
      recordDualWriteOutcome(action, 'notices', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'notices', error: r.error };
    }
    if (actLower === 'syncnotices' && Array.isArray(payload?.notices)) {
      if (payload.notices.length === 0) return { handled: true, ok: true, table: 'notices' };
      const r = await upsertPhase1TableRows('notices', payload.notices, 6000);
      recordDualWriteOutcome(action, 'notices', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'notices', error: r.error };
    }
    if (actLower === 'savefeemaster' || actLower === 'updatefeemaster') {
      const rawCfg = payload?.configs && typeof payload.configs === 'object' ? payload.configs : null;
      const rows = rawCfg
        ? Object.entries(rawCfg)
            .filter(([, val]) => val && typeof val === 'object' && !Array.isArray(val))
            .map(([clsKey, val]) => ({ Class: clsKey, ...(val as Record<string, any>) }))
        : [payload];
      if (rows.length === 0) return { handled: false, ok: false, table: 'fee_master' };
      const r = await upsertPhase1TableRows('fee_master', rows, 6000);
      recordDualWriteOutcome(action, 'fee_master', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'fee_master', error: r.error };
    }
    if (actLower === 'savefeewaiver') {
      const sid = String(payload?.studentId || payload?.student_id || payload?.Student_ID || '').trim();
      if (!sid) return { handled: false, ok: false, table: 'fee_waivers' };
      const row = {
        Student_ID: sid,
        Is_Free: Boolean(payload?.isFree ?? payload?.is_free ?? payload?.Is_Free),
        Reason: String(payload?.reason ?? payload?.Reason ?? ''),
        Monthly_Discount: Math.max(0, Math.round(Number(payload?.monthlyDiscount ?? payload?.monthly_discount ?? payload?.Monthly_Discount) || 0)),
        Updated_TS: Number(payload?.updatedAt ?? payload?.Updated_TS) || Date.now(),
      };
      const r = await upsertPhase1TableRows('fee_waivers', [row], 5000);
      recordDualWriteOutcome(action, 'fee_waivers', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'fee_waivers', error: r.error };
    }
    if (actLower === 'savefeewaiversbatch' && payload?.entries && typeof payload.entries === 'object') {
      const rows = Object.entries(payload.entries)
        .filter(([, val]) => val && typeof val === 'object')
        .map(([sid, val]: [string, any]) => ({
          Student_ID: sid,
          Is_Free: Boolean(val?.isFree ?? val?.is_free ?? val?.Is_Free),
          Reason: String(val?.reason ?? val?.Reason ?? ''),
          Monthly_Discount: Math.max(0, Math.round(Number(val?.monthlyDiscount ?? val?.monthly_discount ?? val?.Monthly_Discount) || 0)),
          Updated_TS: Number(val?.updatedAt ?? val?.Updated_TS) || Date.now(),
        }));
      if (rows.length === 0) return { handled: true, ok: true, table: 'fee_waivers' };
      const r = await upsertPhase1TableRows('fee_waivers', rows, 6000);
      recordDualWriteOutcome(action, 'fee_waivers', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'fee_waivers', error: r.error };
    }
    if (actLower === 'saveclasses') {
      const list = Array.isArray(payload?.classes) ? payload.classes : Array.isArray(payload?.rows) ? payload.rows : [];
      if (list.length === 0) return { handled: false, ok: false, table: 'classes' };
      const r = await upsertPhase1TableRows('classes', list, 5500);
      recordDualWriteOutcome(action, 'classes', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'classes', error: r.error };
    }
    if (actLower === 'saveexamdatesheet') {
      const list = Array.isArray(payload?.rows)
        ? payload.rows
        : Array.isArray(payload?.datesheet)
        ? payload.datesheet
        : Array.isArray(payload?.entries)
        ? payload.entries
        : payload?.exam_name || payload?.Date || payload?.date
        ? [payload]
        : [];
      if (list.length === 0) return { handled: false, ok: false, table: 'exam_datesheet' };
      const r = await upsertPhase1TableRows('exam_datesheet', list, 6000);
      recordDualWriteOutcome(action, 'exam_datesheet', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'exam_datesheet', error: r.error };
    }
    if (actLower === 'saveroutestops') {
      let stopsArr: any[] = [];
      if (Array.isArray(payload?.stops)) {
        stopsArr = payload.stops;
      } else if (typeof payload?.stops === 'string') {
        try {
          const parsed = JSON.parse(payload.stops);
          if (Array.isArray(parsed)) stopsArr = parsed;
        } catch {}
      }
      const routeId = String(payload?.route_id || payload?.routeId || 'route-1').trim();
      const rows = stopsArr.map((st: any, idx: number) => ({
        ...st,
        Bus_ID: st?.Bus_ID || st?.bus_id || st?.routeId || routeId,
        Stop_Name: st?.Stop_Name || st?.stop_name || st?.name || st?.Name || '',
        Order: st?.Order ?? st?.order ?? idx + 1,
      }));
      if (rows.length === 0) return { handled: true, ok: true, table: 'route_stops' };
      const r = await upsertPhase1TableRows('route_stops', rows, 6000);
      recordDualWriteOutcome(action, 'route_stops', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'route_stops', error: r.error };
    }
    if (actLower === 'savesociallinks') {
      const list = Array.isArray(payload?.links) ? payload.links : Array.isArray(payload?.rows) ? payload.rows : [];
      if (list.length === 0) return { handled: false, ok: false, table: 'social_links' };
      const r = await upsertPhase1TableRows('social_links', list, 5000);
      recordDualWriteOutcome(action, 'social_links', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'social_links', error: r.error };
    }
    if (actLower === 'updatebustracking') {
      const busKey = String(payload?.bus_id || payload?.busId || 'BUS-1').toLowerCase().trim();
      const nowTs = Date.now();
      const prevTs = busDualWriteLastTs.get(busKey) || 0;
      const isUrgent =
        String(payload?.status || '').toLowerCase() === 'stopped' ||
        Boolean(payload?.sosAlert) ||
        Boolean(payload?.forceSync);
      if (!isUrgent && nowTs - prevTs < 3000) {
        return { handled: true, ok: true, table: 'bus_tracking' };
      }
      busDualWriteLastTs.set(busKey, nowTs);
      const r = await upsertPhase1TableRows('bus_tracking', [payload], 4500);
      recordDualWriteOutcome(action, 'bus_tracking', r.ok, r.error);
      return { handled: true, ok: r.ok, table: 'bus_tracking', error: r.error };
    }
    return { handled: false, ok: false };
  } catch (err: any) {
    return { handled: true, ok: false, error: err?.message || 'Supabase primary write error' };
  }
}

function recordDualWriteOutcome(action: string, table: string, ok: boolean, error?: string) {
  supabaseDualWriteStats.lastSyncAt = new Date().toISOString();
  supabaseDualWriteStats.lastAction = action;
  supabaseDualWriteStats.lastTable = table;
  supabaseDualWriteStats.lastStatus = ok ? 'ok' : 'error';
  if (ok) {
    supabaseDualWriteStats.successCount += 1;
    supabaseDualWriteStats.lastError = '';
  } else {
    supabaseDualWriteStats.errorCount += 1;
    supabaseDualWriteStats.lastError = String(error || 'Sync failed').slice(0, 180);
  }
}

// ============================================================================
// PHASE 3: Unified RLS-Protected JSONB Vault for All 23 Advanced Modules
// ============================================================================
type Phase3ModuleGroup = 'finance' | 'academics' | 'operations';

interface Phase3ModuleMeta {
  key: string;
  label: string;
  group: Phase3ModuleGroup;
  gasAction: string;
  preferredField?: string;
}

const PHASE3_MODULES: Phase3ModuleMeta[] = [
  // Finance & Payments (6)
  { key: 'staff_salary_config', label: 'Staff Salary Config (वेतन सेटिंग)', group: 'finance', gasAction: 'getStaffSalaryConfig', preferredField: 'configs' },
  { key: 'staff_salary_payroll', label: 'Staff Salary Payroll (वेतन रिकॉर्ड)', group: 'finance', gasAction: 'getStaffSalaryPayroll', preferredField: 'records' },
  { key: 'upi_settings', label: 'UPI Settings (UPI सेटिंग)', group: 'finance', gasAction: 'getUpiSettings', preferredField: 'settings' },
  { key: 'upi_payments', label: 'UPI Payments (ऑनलाइन भुगतान)', group: 'finance', gasAction: 'getUpiPayments', preferredField: 'payments' },
  { key: 'fee_promises', label: 'Fee Promises (फ़ीस वादा)', group: 'finance', gasAction: 'getFeePromises', preferredField: 'promises' },
  { key: 'fee_recovery_bundle', label: 'Fee Recovery Data (रिकवरी बंडल)', group: 'finance', gasAction: 'getFeeRecoveryBundle' },
  // Academics & Exams (11)
  { key: 'exam_marks', label: 'Exam Marks (परीक्षा अंक)', group: 'academics', gasAction: 'getExamMarks', preferredField: 'marks' },
  { key: 'report_card_meta', label: 'Report Card Meta (रिपोर्ट कार्ड)', group: 'academics', gasAction: 'getReportCardMeta', preferredField: 'meta' },
  { key: 'report_card_workflow', label: 'Report Card Workflow (अनुमोदन)', group: 'academics', gasAction: 'getReportCardWorkflow', preferredField: 'workflow' },
  { key: 'exam_seating_plan', label: 'Exam Seating Plan (सीटिंग प्लान)', group: 'academics', gasAction: 'getExamSeatingPlan' },
  { key: 'exam_seating_history', label: 'Exam Seating History (सीटिंग इतिहास)', group: 'academics', gasAction: 'getExamSeatingHistory', preferredField: 'history' },
  { key: 'hall_pass_config', label: 'Hall Pass Config (हॉल पास सेटिंग)', group: 'academics', gasAction: 'getHallPassConfig', preferredField: 'config' },
  { key: 'weekly_tests', label: 'Weekly Tests (साप्ताहिक टेस्ट)', group: 'academics', gasAction: 'getWeeklyTests', preferredField: 'tests' },
  { key: 'syllabus_tracker', label: 'Syllabus Tracker (सिलेबस)', group: 'academics', gasAction: 'getSyllabusTracker', preferredField: 'topics' },
  { key: 'fln_progress', label: 'FLN Progress (FLN प्रगति)', group: 'academics', gasAction: 'getFlnProgressData' },
  { key: 'student_skill_tags', label: 'Student Skill Tags (स्किल टैग्स)', group: 'academics', gasAction: 'getStudentSkillTags', preferredField: 'tags' },
  { key: 'academics_config', label: 'Academics Config (शैक्षणिक सेटिंग)', group: 'academics', gasAction: 'getAcademicsConfig', preferredField: 'config' },
  { key: 'period_bell_config', label: 'Period Bell Config (बेल व अनाउंसमेंट)', group: 'academics', gasAction: '', preferredField: 'config' },
  // School Operations (6)
  { key: 'gate_passes', label: 'Gate Passes (गेट पास)', group: 'operations', gasAction: 'getGatePasses', preferredField: 'passes' },
  { key: 'school_holidays', label: 'School Holidays (छुट्टियाँ)', group: 'operations', gasAction: 'getSchoolHolidays', preferredField: 'holidays' },
  { key: 'teacher_performance', label: 'Teacher Performance (प्रदर्शन)', group: 'operations', gasAction: 'getTeacherPerformance', preferredField: 'records' },
  { key: 'teacher_profiles', label: 'Teacher Profiles (प्रोफ़ाइल)', group: 'operations', gasAction: 'getTeacherProfiles', preferredField: 'profiles' },
  { key: 'parent_reviews', label: 'Parent Reviews (अभिभावक फ़ीडबैक)', group: 'operations', gasAction: 'getParentReviews', preferredField: 'reviews' },
  { key: 'transport_auto_config', label: 'Transport Auto Config (बस सेटिंग)', group: 'operations', gasAction: 'getTransportAutoConfig', preferredField: 'config' },
  { key: 'parent_student_leaves', label: 'Student Leave Requests (छुट्टी आवेदन)', group: 'operations', gasAction: '', preferredField: 'leaves' },
  { key: 'parent_homework_acks', label: 'Homework Acknowledgements (होमवर्क पुष्टि)', group: 'academics', gasAction: '', preferredField: 'acks' },
  { key: 'parent_profile_corrections', label: 'Profile Corrections (सुधार अनुरोध)', group: 'operations', gasAction: '', preferredField: 'requests' },
  { key: 'parent_auth_credentials', label: 'Parent MPIN Credentials (अभिभावक MPIN)', group: 'operations', gasAction: '', preferredField: 'credentials' },
  { key: 'staff_mpin_credentials', label: 'Staff MPIN Credentials (स्टाफ MPIN)', group: 'operations', gasAction: '', preferredField: 'credentials' },
  { key: 'ptm_sessions', label: 'PTM Sessions (पीटीएम शेड्यूल)', group: 'operations', gasAction: '', preferredField: 'sessions' },
  { key: 'ptm_records', label: 'PTM Attendance & Notes (पीटीएम रिकॉर्ड)', group: 'operations', gasAction: '', preferredField: 'records' },
  { key: 'prospectus_rules', label: 'School Prospectus & Rules (नियम व प्रॉस्पेक्टस)', group: 'operations', gasAction: '', preferredField: 'config' },
  { key: 'custom_route_paths', label: 'Custom Van Route Paths (असली वैन रूट)', group: 'operations', gasAction: '', preferredField: 'routes' },
  { key: 'school_certificates', label: 'School Certificates Register (TC / Bonafide / Character / Fee Clearance)', group: 'operations', gasAction: '', preferredField: 'certificates' },
  { key: 'staff_deactivated', label: 'Deactivated Staff Access Lock (स्टाफ लॉगिन बंद)', group: 'operations', gasAction: '', preferredField: 'deactivated' },
  { key: 'staff_handovers', label: 'Staff Handover & Exit Transfer Logs (स्टाफ हैंडओवर लॉग)', group: 'operations', gasAction: '', preferredField: 'handovers' },
  { key: 'tenant_billing_config', label: 'SaaS Tenant Billing Overrides & Extra Seats', group: 'operations', gasAction: '', preferredField: 'configs' },
  { key: 'addon_requests', label: 'SaaS Extra Student Seat Add-on Requests', group: 'operations', gasAction: '', preferredField: 'requests' },
  { key: 'school_profile', label: 'School Profile & Logo (स्कूल प्रोफ़ाइल व लोगो)', group: 'operations', gasAction: '', preferredField: 'config' },
];

const PHASE3_MODULE_SET = new Set<string>(PHASE3_MODULES.map((m) => m.key));

const PHASE3_SCHEMA_SQL = `-- ============================================================================
-- EVS School Portal — Supabase Phase 3 Schema (All 23 Remaining Modules Vault)
-- Single flexible RLS-protected table storing every remaining setting & module.
-- Safe to re-run multiple times (uses IF NOT EXISTS). Does NOT touch Phase 1 or 2.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.app_module_records (
  school_id TEXT NOT NULL,
  module_key TEXT NOT NULL,
  record_key TEXT NOT NULL,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, module_key, record_key)
);
CREATE INDEX IF NOT EXISTS idx_module_records_school_mod ON public.app_module_records (school_id, module_key);
ALTER TABLE public.app_module_records ENABLE ROW LEVEL SECURITY;
`;

const FULL_PHASE123_SCHEMA_SQL = `${FULL_SUPABASE_SCHEMA_SQL}\n${PHASE3_SCHEMA_SQL}`;

interface Phase3ModuleHealth {
  key: string;
  label: string;
  group: Phase3ModuleGroup;
  rowCount: number;
}

async function testPhase3Storage(): Promise<{
  tableExists: boolean;
  totalRows: number;
  modules: Phase3ModuleHealth[];
  error?: string;
}> {
  const cfg = getSupabaseConfig();
  const emptyModules = PHASE3_MODULES.map((m) => ({
    key: m.key,
    label: m.label,
    group: m.group,
    rowCount: 0,
  }));
  if (!cfg.configured) {
    return { tableExists: false, totalRows: 0, modules: emptyModules };
  }
  try {
    // Lightweight single query counting rows grouped by module_key
    const endpoint = `${cfg.url}/rest/v1/app_module_records?select=module_key&school_id=eq.${encodeURIComponent(cfg.schoolId)}&limit=10000`;
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: buildSupabaseHeaders(cfg.serviceRoleKey),
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) {
      return {
        tableExists: false,
        totalRows: 0,
        modules: emptyModules,
        error: 'Phase 3 टेबल (app_module_records) अभी नहीं बनी — Phase 3 SQL चलाएँ।',
      };
    }
    if (!res.ok) {
      return {
        tableExists: false,
        totalRows: 0,
        modules: emptyModules,
        error: `HTTP ${res.status}`,
      };
    }
    const rows = (await res.json().catch(() => [])) as Array<{ module_key?: string }>;
    const counts = new Map<string, number>();
    let totalRows = 0;
    if (Array.isArray(rows)) {
      for (const r of rows) {
        const mk = String(r?.module_key || '').trim();
        if (!mk) continue;
        counts.set(mk, (counts.get(mk) || 0) + 1);
        totalRows += 1;
      }
    }
    return {
      tableExists: true,
      totalRows,
      modules: PHASE3_MODULES.map((m) => ({
        key: m.key,
        label: m.label,
        group: m.group,
        rowCount: counts.get(m.key) || 0,
      })),
    };
  } catch (err: any) {
    return {
      tableExists: false,
      totalRows: 0,
      modules: emptyModules,
      error: err?.message || 'Phase 3 स्थिति जाँच त्रुटि',
    };
  }
}

function normalizePhase3Records(
  moduleKey: string,
  payload: any
): Array<{ record_key: string; raw_data: Record<string, any> }> {
  const out: Array<{ record_key: string; raw_data: Record<string, any> }> = [];
  if (payload === null || payload === undefined) return out;

  const deriveKey = (item: any, idx: number): string => {
    if (item && typeof item === 'object') {
      const k = pickSupabaseString(item, [
        'id',
        'ID',
        'record_id',
        'Record_ID',
        'student_id',
        'Student_ID',
        'user_id',
        'User_ID',
        'passId',
        'pass_id',
        'test_session_id',
        'key',
        'date',
        'Date',
        'month',
        'receipt_no',
      ]);
      if (k) {
        const secondary = pickSupabaseString(item, ['subject', 'Subject', 'examType', 'exam_type', 'examName', 'class', 'Class', 'date', 'Date']);
        if (k === pickSupabaseString(item, ['student_id', 'Student_ID']) && secondary) {
          return `${moduleKey}_${k}_${secondary}_${idx}`.toLowerCase().replace(/[^a-z0-9._-]+/g, '_').slice(0, 160);
        }
        return `${k}`.toLowerCase().replace(/[^a-z0-9._-]+/g, '_').slice(0, 160);
      }
    }
    return `row_${idx}`;
  };

  if (Array.isArray(payload)) {
    payload.forEach((item, idx) => {
      if (item === null || item === undefined) return;
      const rawObj = typeof item === 'object' && !Array.isArray(item) ? item : { value: item };
      out.push({
        record_key: deriveKey(rawObj, idx),
        raw_data: sanitizeSupabaseJsonObject(rawObj),
      });
    });
    return out;
  }

  if (typeof payload === 'object') {
    const keys = Object.keys(payload);
    if (keys.length === 0) return out;
    // Keyed record maps (e.g. staff_salary_config, report_card_meta, teacher_profiles)
    const isSingletonConfig =
      moduleKey === 'upi_settings' ||
      moduleKey === 'hall_pass_config' ||
      moduleKey === 'academics_config' ||
      moduleKey === 'transport_auto_config' ||
      moduleKey === 'fee_recovery_bundle' ||
      moduleKey === 'exam_seating_plan' ||
      moduleKey === 'fln_progress';
    if (isSingletonConfig) {
      out.push({
        record_key: 'default',
        raw_data: sanitizeSupabaseJsonObject(payload),
      });
      return out;
    }
    for (const k of keys) {
      const val = payload[k];
      if (val === undefined || val === null) continue;
      const wrapped = typeof val === 'object' && !Array.isArray(val) ? { _key: k, ...val } : { _key: k, value: val };
      out.push({
        record_key: String(k).toLowerCase().replace(/[^a-z0-9._-]+/g, '_').slice(0, 160) || 'default',
        raw_data: sanitizeSupabaseJsonObject(wrapped),
      });
    }
  }
  return out;
}

async function upsertPhase3ModuleRows(
  moduleKey: string,
  records: Array<{ record_key: string; raw_data: Record<string, any> }>,
  timeoutMs = 20000
): Promise<{
  key: string;
  label: string;
  sourceCount: number;
  importedCount: number;
  ok: boolean;
  error?: string;
}> {
  const meta = PHASE3_MODULES.find((m) => m.key === moduleKey);
  const label = meta?.label || moduleKey;
  const cfg = getSupabaseConfig();
  if (!cfg.configured || !PHASE3_MODULE_SET.has(moduleKey)) {
    return {
      key: moduleKey,
      label,
      sourceCount: records.length,
      importedCount: 0,
      ok: false,
      error: cfg.error || 'Supabase सेटअप पूरा नहीं है।',
    };
  }

  const deduped = new Map<string, Record<string, any>>();
  const synced_at = new Date().toISOString();
  for (const r of records) {
    if (!r?.record_key) continue;
    deduped.set(String(r.record_key), {
      school_id: cfg.schoolId,
      module_key: moduleKey,
      record_key: String(r.record_key),
      raw_data: sanitizeSupabaseJsonObject(r.raw_data),
      synced_at,
    });
  }

  const rowsToUpsert = Array.from(deduped.values());
  if (rowsToUpsert.length === 0) {
    return { key: moduleKey, label, sourceCount: 0, importedCount: 0, ok: true };
  }

  const BATCH_SIZE = 75;
  let importedCount = 0;
  const endpoint = `${cfg.url}/rest/v1/app_module_records?on_conflict=school_id,module_key,record_key`;

  for (let i = 0; i < rowsToUpsert.length; i += BATCH_SIZE) {
    const batch = rowsToUpsert.slice(i, i + BATCH_SIZE);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: buildSupabaseHeaders(cfg.serviceRoleKey, {
          Prefer: 'resolution=merge-duplicates,return=minimal',
        }),
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(timeoutMs),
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
        return { key: moduleKey, label, sourceCount: records.length, importedCount, ok: false, error: friendlyErr };
      }
      importedCount += batch.length;
    } catch (err: any) {
      return {
        key: moduleKey,
        label,
        sourceCount: records.length,
        importedCount,
        ok: false,
        error: err?.message || 'Supabase Phase 3 अपलोड एरर',
      };
    }
  }

  return { key: moduleKey, label, sourceCount: records.length, importedCount, ok: true };
}

const PHASE3_SINGLETON_MODULES = new Set<string>([
  'upi_settings',
  'hall_pass_config',
  'academics_config',
  'transport_auto_config',
  'fee_recovery_bundle',
  'exam_seating_plan',
  'fln_progress',
  'prospectus_rules',
  'school_profile',
]);

async function readPhase3ModuleRowsFromSupabase(
  moduleKey: string,
  timeoutMs = 7000,
  maxRows = 10000
): Promise<{ ok: boolean; records: Array<{ record_key: string; raw_data: Record<string, any> }>; error?: string }> {
  const cfg = getSupabaseConfig();
  if (!cfg.configured || !PHASE3_MODULE_SET.has(moduleKey)) {
    return { ok: false, records: [], error: cfg.error || 'Supabase not configured' };
  }
  const PAGE_SIZE = 1000;
  const records: Array<{ record_key: string; raw_data: Record<string, any> }> = [];
  for (let offset = 0; offset < maxRows; offset += PAGE_SIZE) {
    try {
      const endpoint = `${cfg.url}/rest/v1/app_module_records?select=record_key,raw_data&school_id=eq.${encodeURIComponent(cfg.schoolId)}&module_key=eq.${encodeURIComponent(moduleKey)}&limit=${PAGE_SIZE}&offset=${offset}`;
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: buildSupabaseHeaders(cfg.serviceRoleKey),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        return { ok: false, records, error: `HTTP ${res.status}` };
      }
      const chunk = await res.json().catch(() => null);
      if (!Array.isArray(chunk) || chunk.length === 0) break;
      for (const item of chunk) {
        if (item?.record_key && item?.raw_data && typeof item.raw_data === 'object') {
          records.push({ record_key: String(item.record_key), raw_data: item.raw_data as Record<string, any> });
        }
      }
      if (chunk.length < PAGE_SIZE) break;
    } catch (err: any) {
      return { ok: false, records, error: err?.message || 'Phase 3 read error' };
    }
  }
  return { ok: true, records };
}

async function deletePhase3ModuleRowFromSupabase(
  moduleKey: string,
  recordKey: string,
  timeoutMs = 4500
): Promise<{ ok: boolean; error?: string }> {
  const cfg = getSupabaseConfig();
  if (!cfg.configured || !PHASE3_MODULE_SET.has(moduleKey)) return { ok: false, error: 'Not configured' };
  const cleanKey = String(recordKey || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '_').slice(0, 160);
  if (!cleanKey) return { ok: false, error: 'Empty key' };
  try {
    const endpoint = `${cfg.url}/rest/v1/app_module_records?school_id=eq.${encodeURIComponent(cfg.schoolId)}&module_key=eq.${encodeURIComponent(moduleKey)}&record_key=eq.${encodeURIComponent(cleanKey)}`;
    const res = await fetch(endpoint, {
      method: 'DELETE',
      headers: buildSupabaseHeaders(cfg.serviceRoleKey, { Prefer: 'return=minimal' }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Phase 3 delete error' };
  }
}

function safeParseJsonOrSelf(val: any): any {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return JSON.parse(trimmed);
      } catch {}
    }
  }
  return val;
}

async function writePhase3ActionToSupabase(
  actionRaw: string,
  payload: Record<string, any>
): Promise<{ handled: boolean; ok: boolean; moduleKey?: string; error?: string }> {
  if (!isSupabasePrimaryEnabled()) return { handled: false, ok: false };
  const actLower = String(actionRaw || '').trim().toLowerCase();
  if (!actLower || actLower === 'saveacademicsconfig') {
    // academics_config is handled directly by its own primary Supabase route
    return { handled: false, ok: false };
  }

  // Delete actions
  const deleteMap: Record<string, string> = {
    deleteexammark: 'exam_marks',
    deletesyllabustopic: 'syllabus_tracker',
    deleteschoolholiday: 'school_holidays',
    deleteweeklytest: 'weekly_tests',
    deletefeepromise: 'fee_promises',
    deleteparentreview: 'parent_reviews',
    deletestudentskilltag: 'student_skill_tags',
    deleteupipayment: 'upi_payments',
  };
  if (deleteMap[actLower]) {
    const modKey = deleteMap[actLower];
    const targetId = String(payload?.id || payload?.record_id || payload?.ID || payload?.paymentId || '').trim();
    if (!targetId) return { handled: true, ok: false, moduleKey: modKey, error: 'Missing id' };
    const r = await deletePhase3ModuleRowFromSupabase(modKey, targetId);
    recordDualWriteOutcome(actionRaw, `p3:${modKey}`, r.ok, r.error);
    return { handled: true, ok: r.ok, moduleKey: modKey, error: r.error };
  }

  // Singleton config saves
  const singletonFieldMap: Record<string, { mod: string; fields: string[] }> = {
    saveupisettings: { mod: 'upi_settings', fields: ['settings', 'upiSettings'] },
    savehallpassconfig: { mod: 'hall_pass_config', fields: ['config', 'hallPassConfig'] },
    savetransportautoconfig: { mod: 'transport_auto_config', fields: ['config', 'transportAutoConfig'] },
    saveexamseatingdraft: { mod: 'exam_seating_plan', fields: ['draftConfig', 'plan', 'config'] },
    saveflnprogressdata: { mod: 'fln_progress', fields: ['data', 'flnData'] },
    savefeerecoverybundle: { mod: 'fee_recovery_bundle', fields: ['bundle', 'data'] },
  };
  const sMeta = singletonFieldMap[actLower];
  if (sMeta) {
    let rawObj: any = null;
    for (const f of sMeta.fields) {
      if (payload?.[f] !== undefined) {
        rawObj = safeParseJsonOrSelf(payload[f]);
        break;
      }
    }
    if (!rawObj || typeof rawObj !== 'object') {
      const cleaned = { ...payload };
      delete cleaned.action;
      delete cleaned.api_secret;
      delete cleaned.appsScriptUrl;
      rawObj = cleaned;
    }
    const r = await upsertPhase3ModuleRows(sMeta.mod, [{ record_key: 'default', raw_data: rawObj }], 6000);
    recordDualWriteOutcome(actionRaw, `p3:${sMeta.mod}`, r.ok, r.error);
    return { handled: true, ok: r.ok, moduleKey: sMeta.mod, error: r.error };
  }

  // Batch, keyed-map, & single record saves
  const recordFieldMap: Record<string, { mod: string; fields: string[]; isBatch?: boolean; isMap?: boolean }> = {
    saveexammarksbatch: { mod: 'exam_marks', fields: ['records', 'marks'], isBatch: true },
    saveexammark: { mod: 'exam_marks', fields: ['record', 'mark'] },
    saveteacherperformance: { mod: 'teacher_performance', fields: ['record'] },
    savesyllabustopic: { mod: 'syllabus_tracker', fields: ['topic', 'record'] },
    saveschoolholiday: { mod: 'school_holidays', fields: ['holiday', 'record'] },
    saveweeklytest: { mod: 'weekly_tests', fields: ['test', 'record'] },
    savefeepromise: { mod: 'fee_promises', fields: ['promise', 'record'] },
    updatefeepromisestatus: { mod: 'fee_promises', fields: ['promise', 'record'] },
    saveparentreview: { mod: 'parent_reviews', fields: ['review', 'record'] },
    updateparentreviewstatus: { mod: 'parent_reviews', fields: ['review', 'record'] },
    savestudentskilltag: { mod: 'student_skill_tags', fields: ['tag', 'record'] },
    saveupipayment: { mod: 'upi_payments', fields: ['payment', 'record'] },
    savegatepass: { mod: 'gate_passes', fields: ['pass', 'gatePass', 'record'] },
    saveexamseatinghistory: { mod: 'exam_seating_history', fields: ['entry', 'history', 'record'] },
    savereportcardmeta: { mod: 'report_card_meta', fields: ['meta', 'record'], isMap: true },
    savereportcardaccess: { mod: 'report_card_workflow', fields: ['accessConfig', 'workflow', 'record'], isMap: true },
    savereportcarddraft: { mod: 'report_card_workflow', fields: ['draft', 'workflow', 'record'], isMap: true },
    savestaffsalaryconfig: { mod: 'staff_salary_config', fields: ['configs', 'config'], isMap: true },
    savestaffsalarypayroll: { mod: 'staff_salary_payroll', fields: ['records', 'payroll', 'record'], isBatch: true },
    saveteacherprofile: { mod: 'teacher_profiles', fields: ['profile', 'profiles'], isMap: true },
  };
  const rMeta = recordFieldMap[actLower];
  if (!rMeta) return { handled: false, ok: false };

  let data: any = null;
  for (const f of rMeta.fields) {
    if (payload?.[f] !== undefined) {
      data = safeParseJsonOrSelf(payload[f]);
      break;
    }
  }
  if (data === null || data === undefined) {
    const cleaned = { ...payload };
    delete cleaned.action;
    delete cleaned.api_secret;
    delete cleaned.appsScriptUrl;
    data = cleaned;
  }

  const normalized = normalizePhase3Records(
    rMeta.mod,
    rMeta.isMap
      ? data
      : Array.isArray(data)
      ? data
      : [data]
  );
  if (normalized.length === 0) return { handled: true, ok: true, moduleKey: rMeta.mod };
  const r = await upsertPhase3ModuleRows(rMeta.mod, normalized, 6500);
  recordDualWriteOutcome(actionRaw, `p3:${rMeta.mod}`, r.ok, r.error);
  return { handled: true, ok: r.ok, moduleKey: rMeta.mod, error: r.error };
}

async function readAcademicsConfigFromSupabase(): Promise<{
  configured: boolean;
  found: boolean;
  config: Record<string, any> | null;
  syncedAt?: string;
  error?: string;
}> {
  const cfg = getSupabaseConfig();
  if (!cfg.configured) {
    return { configured: false, found: false, config: null };
  }
  try {
    const endpoint = `${cfg.url}/rest/v1/app_module_records?select=raw_data,synced_at&school_id=eq.${encodeURIComponent(
      cfg.schoolId
    )}&module_key=eq.academics_config&record_key=eq.default&limit=1`;
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: buildSupabaseHeaders(cfg.serviceRoleKey),
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) {
      return {
        configured: true,
        found: false,
        config: null,
        error: 'app_module_records टेबल नहीं मिली — Phase 3 SQL चलाएँ',
      };
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        configured: true,
        found: false,
        config: null,
        error: errText ? errText.slice(0, 140) : `HTTP ${res.status}`,
      };
    }
    const rows = (await res.json().catch(() => [])) as Array<{
      raw_data?: Record<string, any>;
      synced_at?: string;
    }>;
    const row = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!row?.raw_data || typeof row.raw_data !== 'object') {
      return { configured: true, found: false, config: null };
    }
    return {
      configured: true,
      found: true,
      config: row.raw_data,
      syncedAt: row.synced_at,
    };
  } catch (err: any) {
    return {
      configured: true,
      found: false,
      config: null,
      error: err?.message || 'Supabase read error',
    };
  }
}

async function writeAcademicsConfigToSupabase(configObj: Record<string, any>): Promise<{
  configured: boolean;
  ok: boolean;
  syncedAt?: string;
  error?: string;
}> {
  const cfg = getSupabaseConfig();
  if (!cfg.configured) {
    return { configured: false, ok: false };
  }
  const res = await upsertPhase3ModuleRows(
    'academics_config',
    [{ record_key: 'default', raw_data: configObj }],
    12000
  );
  return {
    configured: true,
    ok: res.ok,
    syncedAt: res.ok ? new Date().toISOString() : undefined,
    error: res.error,
  };
}




let cachedWebPush: any = null;
async function getWebPush() {
  if (!cachedWebPush) {
    const mod: any = await import('web-push');
    cachedWebPush = mod?.default || mod;
  }
  return cachedWebPush;
}

// Global resilience handlers to prevent unexpected process exit
process.on('uncaughtException', (err) => {
  console.error('[Process] Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[Process] Unhandled Rejection at:', promise, 'reason:', reason);
});

const pad2 = (n: number) => String(n).padStart(2, '0');

function getLocalTimestampIST(d: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
    const hr = get('hour') === '24' ? '00' : get('hour');
    return `${get('year')}-${get('month')}-${get('day')} ${hr}:${get('minute')}:${get('second')}`;
  } catch {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }
}

function getLocalDateIST(d: Date = new Date()): string {
  return getLocalTimestampIST(d).slice(0, 10);
}

const PORT = 3000;
const SERVER_BOOT_AT = getLocalTimestampIST();
const SERVER_BOOT_VERSION = `srv-${SERVER_BOOT_AT.replace(/[-: ]/g, '').slice(0, 14)}`;

const readServerEnv = (...keys: string[]): string => {
  for (const k of keys) {
    const v = process.env[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
};

const SERVER_SCHOOL_CODE =
  readServerEnv('SCHOOL_CODE', 'VITE_SCHOOL_CODE')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12) || 'EVS';
const SERVER_TMP_PREFIX = SERVER_SCHOOL_CODE.toLowerCase();
const IS_CLEAN_TEMPLATE_SERVER =
  readServerEnv('CLEAN_TEMPLATE', 'VITE_CLEAN_TEMPLATE').toLowerCase() === 'true' ||
  SERVER_SCHOOL_CODE !== 'EVS';

const TELEMETRY_CACHE_FILE = `/tmp/${SERVER_TMP_PREFIX}_bus_telemetry.json`;
const URL_CONFIG_FILE = `/tmp/${SERVER_TMP_PREFIX}_apps_script_url.txt`;
const SCHOOL_PROFILE_FILE = `/tmp/${SERVER_TMP_PREFIX}_school_profile.json`;
const LICENSE_CACHE_FILE = `/tmp/${SERVER_TMP_PREFIX}_license_cache.json`;
const FALLBACK_EVS_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbwVy51K14qu6IXipAZXP4NspFcAUHpLcYv8-zjhkYnBlUI17TzGi_KaJU9TRmNT8D5vvQ/exec';
const DEFAULT_APPS_SCRIPT_URL =
  readServerEnv('APPS_SCRIPT_URL', 'VITE_APPS_SCRIPT_URL') || FALLBACK_EVS_APPS_SCRIPT_URL;

// =========================================================================
// MASTER CONTROL LICENSE, TRIAL EXPIRY & MODULE SWITCHING (SERVER-SIDE ONLY)
// =========================================================================
type ServerPlanCode = 'trial' | 'simple' | 'pro' | 'super';

type ServerModuleKey =
  | 'fees'
  | 'vanTracking'
  | 'examsReports'
  | 'staffPayroll'
  | 'proAcademics'
  | 'certificates'
  | 'staffHandover'
  | 'reviewsPosters'
  | 'sheetSync';

interface ServerLicenseState {
  schoolId: string;
  schoolName: string;
  plan: 'Super' | 'Pro' | 'Simple' | 'Basic' | 'Trial';
  planCode: ServerPlanCode;
  status: string;
  expiryDate: string;
  daysRemaining: number | null;
  isLocked: boolean;
  isReadOnly?: boolean;
  isDemoSandbox?: boolean;
  lockReason: 'none' | 'inactive' | 'expired' | 'suspended';
  lockMessage: string;
  referralCode?: string;
  modules: Record<ServerModuleKey, boolean>;
  billing?: any;
  supportName: string;
  supportPhone: string;
  supportWhatsapp: string;
  source: 'master_sheet' | 'supabase_tenant' | 'env' | 'default_open';
  checkedAt: string;
}

const SERVER_PLAN_PRESETS: Record<
  ServerPlanCode,
  {
    label: 'Trial' | 'Simple' | 'Pro' | 'Super';
    foundingOfferPriceInr: number;
    regularYearlyPriceInr: number;
    regularMonthlyApproxInr: number;
    defaultDurationDays: number;
    baseStudentLimit: number;
    baseStaffLimit: number;
    baseVanLimit: number;
    defaultPerStudentAddonRateInr: number;
    modules: Record<ServerModuleKey, boolean>;
  }
> = {
  trial: {
    label: 'Trial',
    foundingOfferPriceInr: 0,
    regularYearlyPriceInr: 0,
    regularMonthlyApproxInr: 0,
    defaultDurationDays: 14,
    baseStudentLimit: 30,
    baseStaffLimit: 3,
    baseVanLimit: 0,
    defaultPerStudentAddonRateInr: 0,
    modules: {
      fees: false,
      vanTracking: false,
      examsReports: false,
      staffPayroll: false,
      proAcademics: false,
      certificates: false,
      staffHandover: false,
      reviewsPosters: false,
      sheetSync: false,
    },
  },
  simple: {
    label: 'Simple',
    foundingOfferPriceInr: 499,
    regularYearlyPriceInr: 3999,
    regularMonthlyApproxInr: 333,
    defaultDurationDays: 91,
    baseStudentLimit: 150,
    baseStaffLimit: 8,
    baseVanLimit: 0,
    defaultPerStudentAddonRateInr: 4,
    modules: {
      fees: true,
      vanTracking: false,
      examsReports: false,
      staffPayroll: false,
      proAcademics: false,
      certificates: false,
      staffHandover: false,
      reviewsPosters: false,
      sheetSync: false,
    },
  },
  pro: {
    label: 'Pro',
    foundingOfferPriceInr: 999,
    regularYearlyPriceInr: 6999,
    regularMonthlyApproxInr: 583,
    defaultDurationDays: 91,
    baseStudentLimit: 350,
    baseStaffLimit: 18,
    baseVanLimit: 1,
    defaultPerStudentAddonRateInr: 3,
    modules: {
      fees: true,
      vanTracking: false,
      examsReports: true,
      staffPayroll: true,
      proAcademics: false,
      certificates: true,
      staffHandover: false,
      reviewsPosters: false,
      sheetSync: false,
    },
  },
  super: {
    label: 'Super',
    foundingOfferPriceInr: 1499,
    regularYearlyPriceInr: 11999,
    regularMonthlyApproxInr: 1000,
    defaultDurationDays: 91,
    baseStudentLimit: 600,
    baseStaffLimit: 30,
    baseVanLimit: 5,
    defaultPerStudentAddonRateInr: 2,
    modules: {
      fees: true,
      vanTracking: true,
      examsReports: true,
      staffPayroll: true,
      proAcademics: true,
      certificates: true,
      staffHandover: true,
      reviewsPosters: true,
      sheetSync: true,
    },
  },
};

function normalizePlanCodeServer(raw: any): ServerPlanCode {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'super' || s === 'enterprise') return 'super';
  if (s === 'pro' || s === 'premium') return 'pro';
  if (s === 'simple' || s === 'basic' || s === 'free' || s === 'starter') return 'simple';
  return 'trial';
}

function countActiveStudentsServer(rows: any[]): {
  activeStudents: number;
  totalStudentRows: number;
  inactiveExcludedCount: number;
} {
  const list = Array.isArray(rows) ? rows : [];
  const inactiveRe = /\b(tc|left|inactive|archived|alumni|passed[_\s-]?out|dropped|withdrawn|deleted)\b/i;
  let active = 0;
  let excluded = 0;
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const s = r.raw_data && typeof r.raw_data === 'object' ? r.raw_data : r;
    const statusStr = [s.Status, s.status, s.Student_Status, s.student_status]
      .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
      .map((v) => String(v).trim())
      .join(' ');
    const isExcluded =
      s.TC_Issued === true ||
      String(s.TC_Issued || '').toLowerCase() === 'yes' ||
      s.isArchived === true ||
      s.isInactive === true ||
      inactiveRe.test(statusStr);
    if (isExcluded) excluded++;
    else active++;
  }
  return { activeStudents: active, totalStudentRows: list.length, inactiveExcludedCount: excluded };
}

function computeServerBillingSummary(params: {
  plan: string;
  billingConfig?: any;
  activeStudents: number;
  totalStudentRows?: number;
  inactiveExcludedCount?: number;
}) {
  const cfg = params.billingConfig && typeof params.billingConfig === 'object' ? params.billingConfig : {};
  const planCode = normalizePlanCodeServer(cfg.plan_code || params.plan);
  const def = SERVER_PLAN_PRESETS[planCode];
  const extraSeats = Math.max(0, Math.round(Number(cfg.extra_student_seats || 0) || 0));
  const customOverride =
    cfg.custom_limit_override !== null &&
    cfg.custom_limit_override !== undefined &&
    Number.isFinite(Number(cfg.custom_limit_override)) &&
    Number(cfg.custom_limit_override) > 0
      ? Math.round(Number(cfg.custom_limit_override))
      : null;
  const effectiveStudentLimit =
    customOverride !== null ? customOverride + extraSeats : def.baseStudentLimit + extraSeats;
  const effectiveStaffLimit = def.baseStaffLimit + Math.max(0, Math.round(Number(cfg.extra_staff_seats || 0) || 0));
  const effectiveVanLimit = def.baseVanLimit + Math.max(0, Math.round(Number(cfg.extra_van_seats || 0) || 0));
  const activeStudents = Math.max(0, Math.round(Number(params.activeStudents || 0) || 0));
  const totalStudentRows = Math.max(activeStudents, Math.round(Number(params.totalStudentRows ?? activeStudents) || 0));
  const inactiveExcludedCount = Math.max(0, Math.round(Number(params.inactiveExcludedCount ?? totalStudentRows - activeStudents) || 0));
  const pct = effectiveStudentLimit > 0 ? Math.round((activeStudents / effectiveStudentLimit) * 100) : 0;
  const usageStatus = activeStudents > effectiveStudentLimit ? 'over_limit' : pct >= 85 ? 'near_limit' : 'normal';
  const todayStr = getLocalDateIST();
  const billingCycle =
    cfg.billing_cycle === 'monthly' || cfg.billing_cycle === 'yearly' || cfg.billing_cycle === 'one_time_mar_2027'
      ? cfg.billing_cycle
      : todayStr <= '2027-03-31'
        ? 'one_time_mar_2027'
        : 'yearly';
  const isFoundingOffer = billingCycle === 'one_time_mar_2027' || todayStr <= '2027-03-31';
  const basePriceInr =
    cfg.custom_amount_inr !== null &&
    cfg.custom_amount_inr !== undefined &&
    Number.isFinite(Number(cfg.custom_amount_inr)) &&
    Number(cfg.custom_amount_inr) >= 0
      ? Math.round(Number(cfg.custom_amount_inr))
      : billingCycle === 'one_time_mar_2027'
        ? def.foundingOfferPriceInr
        : billingCycle === 'monthly'
          ? def.regularMonthlyApproxInr
          : def.regularYearlyPriceInr;
  const strikeThroughPriceInr = billingCycle === 'one_time_mar_2027' ? def.regularYearlyPriceInr : 0;
  const perStudentRateInr =
    cfg.per_student_rate_inr !== undefined && Number.isFinite(Number(cfg.per_student_rate_inr))
      ? Math.max(0, Number(cfg.per_student_rate_inr))
      : def.defaultPerStudentAddonRateInr;
  const addonPriceInr = Math.round(extraSeats * perStudentRateInr);
  const subTotal = basePriceInr + addonPriceInr;
  const pctDiscount = Math.min(100, Math.max(0, Number(cfg.discount_percent || 0) || 0));
  const flatDiscount = Math.max(0, Math.round(Number(cfg.flat_discount_inr || 0) || 0));
  const discountInr = Math.min(subTotal, Math.round((subTotal * pctDiscount) / 100) + flatDiscount);
  const effectivePriceInr = Math.max(0, subTotal - discountInr);
  return {
    planCode,
    baseStudentLimit: customOverride !== null ? customOverride : def.baseStudentLimit,
    extraStudentSeats: extraSeats,
    customLimitOverride: customOverride,
    effectiveStudentLimit,
    effectiveStaffLimit,
    effectiveVanLimit,
    activeStudents,
    totalStudentRows,
    inactiveExcludedCount,
    studentUsagePct: pct,
    usageStatus,
    canAddStudent: activeStudents < effectiveStudentLimit,
    seatsRemaining: Math.max(0, effectiveStudentLimit - activeStudents),
    isFoundingOffer,
    basePriceInr,
    strikeThroughPriceInr,
    addonPriceInr,
    discountInr,
    effectivePriceInr,
    perStudentRateInr,
    offerLabel: String(cfg.offer_label || (isFoundingOffer ? 'Founding Offer' : '')).trim(),
    billingCycle,
    graceDays: Math.max(0, Math.min(30, Math.round(Number(cfg.grace_days ?? 3) || 0))),
    postExpiryMode: cfg.post_expiry_mode === 'locked' ? 'locked' : 'read_only',
    notes: String(cfg.notes || '').trim(),
  };
}

let activeSaasTenantFetcher: (() => Promise<any | null>) | null = null;
let activeTenantBillingFetcher: ((schoolId: string) => Promise<any | null>) | null = null;
let activeTenantStudentCountFetcher:
  | ((schoolId: string) => Promise<{ activeStudents: number; totalStudentRows: number; inactiveExcludedCount: number }>)
  | null = null;
let activeTenantUserLoginVerifier:
  | ((query: string, password: string, portalType: string) => Promise<{
      schoolId: string;
      schoolName: string;
      user: any;
      suspended?: boolean;
      wrongPassword?: boolean;
    } | null>)
  | null = null;

const SERVER_SCHOOL_ID = (
  readServerEnv('SCHOOL_ID', 'VITE_SCHOOL_ID') ||
  (SERVER_SCHOOL_CODE === 'EVS' ? 'SCH001' : SERVER_SCHOOL_CODE)
).toUpperCase();

const IS_DEMO_SANDBOX =
  SERVER_SCHOOL_CODE.toUpperCase().startsWith('DEMO') || SERVER_SCHOOL_ID === 'DEMO01';

const TENANT_BILLING_FILE = `/tmp/${SERVER_TMP_PREFIX}_tenant_billing.json`;
let tenantBillingStore: Record<string, any> = {};
try {
  if (fs.existsSync(TENANT_BILLING_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(TENANT_BILLING_FILE, 'utf-8'));
    if (parsed && typeof parsed === 'object') tenantBillingStore = parsed;
  }
} catch {}
function saveTenantBillingCache() {
  try {
    fs.writeFileSync(TENANT_BILLING_FILE, JSON.stringify(tenantBillingStore), 'utf-8');
  } catch {}
}

const TENANT_CRM_FILE = `/tmp/${SERVER_TMP_PREFIX}_tenant_crm.json`;
let tenantCrmStore: Record<string, any> = {};
try {
  if (fs.existsSync(TENANT_CRM_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(TENANT_CRM_FILE, 'utf-8'));
    if (parsed && typeof parsed === 'object') tenantCrmStore = parsed;
  }
} catch {}
function saveTenantCrmCache() {
  try {
    fs.writeFileSync(TENANT_CRM_FILE, JSON.stringify(tenantCrmStore), 'utf-8');
  } catch {}
}

const DEMO_LEADS_FILE = `/tmp/${SERVER_TMP_PREFIX}_demo_leads.json`;
let demoLeadsStore: Record<string, any> = {};
try {
  if (fs.existsSync(DEMO_LEADS_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(DEMO_LEADS_FILE, 'utf-8'));
    if (parsed && typeof parsed === 'object') demoLeadsStore = parsed;
  }
} catch {}
function saveDemoLeadsCache() {
  try {
    fs.writeFileSync(DEMO_LEADS_FILE, JSON.stringify(demoLeadsStore), 'utf-8');
  } catch {}
}

const RAW_OWNER_TOOLS_ENV = readServerEnv('OWNER_TOOLS', 'ENABLE_OWNER_TOOLS');
const SERVER_OWNER_TOOLS_ENABLED = RAW_OWNER_TOOLS_ENV
  ? ['true', '1', 'yes', 'on', 'y'].includes(RAW_OWNER_TOOLS_ENV.toLowerCase())
  : !IS_CLEAN_TEMPLATE_SERVER && SERVER_SCHOOL_CODE === 'EVS' && SERVER_SCHOOL_ID === 'SCH001';

const MASTER_CONTROL_URL = readServerEnv('MASTER_CONTROL_URL');
const MASTER_CONTROL_SECRET = readServerEnv('MASTER_CONTROL_SECRET');

function sanitizeMasterControlUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    if (host === 'script.google.com') {
      return parsed.pathname.startsWith('/macros/s/') ? parsed.toString() : '';
    }
    if (host === 'script.googleusercontent.com') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function parseBoolEnv(val: string, fallback: boolean): boolean {
  const s = String(val || '').trim().toLowerCase();
  if (!s) return fallback;
  if (['true', '1', 'yes', 'on', 'y'].includes(s)) return true;
  if (['false', '0', 'no', 'off', 'n'].includes(s)) return false;
  return fallback;
}

function parseDateDaysRemainingIST(expiryDateStr: string): number | null {
  const clean = String(expiryDateStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const todayIST = getLocalDateIST();
  const [ey, em, ed] = clean.split('-').map(Number);
  const [ty, tm, td] = todayIST.split('-').map(Number);
  const expMs = Date.UTC(ey, em - 1, ed);
  const todayMs = Date.UTC(ty, tm - 1, td);
  if (!Number.isFinite(expMs) || !Number.isFinite(todayMs)) return null;
  return Math.round((expMs - todayMs) / (24 * 60 * 60 * 1000));
}

function normalizeLicensePlan(rawPlan: string): 'Super' | 'Pro' | 'Simple' | 'Basic' | 'Trial' {
  const code = normalizePlanCodeServer(rawPlan);
  return SERVER_PLAN_PRESETS[code].label;
}

function buildEnvFallbackLicense(): ServerLicenseState {
  const envPlan = readServerEnv('LICENSE_PLAN') || (IS_DEMO_SANDBOX ? 'Super' : 'Super');
  const envStatus = readServerEnv('LICENSE_STATUS') || 'Active';
  const envExpiry = readServerEnv('LICENSE_EXPIRY_DATE');
  const hasAnyEnvRule = Boolean(
    envPlan ||
      readServerEnv('LICENSE_STATUS') ||
      envExpiry ||
      readServerEnv('MODULE_FEES') ||
      readServerEnv('MODULE_VAN_TRACKING') ||
      readServerEnv('MODULE_EXAMS_REPORTS') ||
      readServerEnv('MODULE_STAFF_PAYROLL') ||
      readServerEnv('MODULE_PRO_ACADEMICS')
  );

  const planCode: ServerPlanCode = IS_DEMO_SANDBOX ? 'super' : normalizePlanCodeServer(envPlan);
  const preset = SERVER_PLAN_PRESETS[planCode];
  const modules: Record<ServerModuleKey, boolean> = {
    fees: parseBoolEnv(readServerEnv('MODULE_FEES'), preset.modules.fees),
    vanTracking: parseBoolEnv(readServerEnv('MODULE_VAN_TRACKING'), preset.modules.vanTracking),
    examsReports: parseBoolEnv(readServerEnv('MODULE_EXAMS_REPORTS'), preset.modules.examsReports),
    staffPayroll: parseBoolEnv(readServerEnv('MODULE_STAFF_PAYROLL'), preset.modules.staffPayroll),
    proAcademics: parseBoolEnv(readServerEnv('MODULE_PRO_ACADEMICS'), preset.modules.proAcademics),
    certificates: parseBoolEnv(readServerEnv('MODULE_CERTIFICATES'), preset.modules.certificates),
    staffHandover: parseBoolEnv(readServerEnv('MODULE_STAFF_HANDOVER'), preset.modules.staffHandover),
    reviewsPosters: parseBoolEnv(readServerEnv('MODULE_REVIEWS_POSTERS'), preset.modules.reviewsPosters),
    sheetSync: parseBoolEnv(readServerEnv('MODULE_SHEET_SYNC'), preset.modules.sheetSync),
  };

  const daysRemaining = parseDateDaysRemainingIST(envExpiry);
  const statusLower = envStatus.trim().toLowerCase();
  let isLocked = false;
  let lockReason: ServerLicenseState['lockReason'] = 'none';
  let isReadOnly = false;
  if (statusLower === 'suspended') {
    isLocked = true;
    lockReason = 'suspended';
  } else if (statusLower === 'read_only') {
    isReadOnly = true;
    lockReason = 'expired';
  } else if (['inactive', 'locked', 'disabled', 'cancelled', 'canceled'].includes(statusLower)) {
    isLocked = true;
    lockReason = 'inactive';
  } else if (daysRemaining !== null && daysRemaining < 0) {
    isReadOnly = true;
    lockReason = 'expired';
  }

  return {
    schoolId: SERVER_SCHOOL_ID,
    schoolName: readServerEnv('SCHOOL_DISPLAY_NAME', 'SCHOOL_NAME', 'VITE_SCHOOL_DISPLAY_NAME', 'VITE_SCHOOL_NAME') || '',
    plan: preset.label,
    planCode,
    status: envStatus,
    expiryDate: envExpiry ? envExpiry.slice(0, 10) : '',
    daysRemaining,
    isLocked,
    isReadOnly,
    isDemoSandbox: IS_DEMO_SANDBOX,
    lockReason,
    lockMessage: '',
    modules,
    billing: computeServerBillingSummary({
      plan: planCode,
      billingConfig: tenantBillingStore[SERVER_SCHOOL_ID] || null,
      activeStudents: 0,
      totalStudentRows: 0,
      inactiveExcludedCount: 0,
    }),
    supportName: readServerEnv('SUPPORT_NAME') || 'App Admin Support',
    supportPhone: readServerEnv('SUPPORT_PHONE'),
    supportWhatsapp: readServerEnv('SUPPORT_WHATSAPP') || readServerEnv('SUPPORT_PHONE'),
    source: hasAnyEnvRule ? 'env' : 'default_open',
    checkedAt: getLocalTimestampIST(),
  };
}

let cachedLicenseState: { fetchedAtMs: number; license: ServerLicenseState } | null = null;
try {
  if (fs.existsSync(LICENSE_CACHE_FILE)) {
    const rawLic = JSON.parse(fs.readFileSync(LICENSE_CACHE_FILE, 'utf-8'));
    if (rawLic?.license && rawLic?.license?.schoolId === SERVER_SCHOOL_ID) {
      cachedLicenseState = rawLic;
    }
  }
} catch {}

async function resolveServerLicenseStatus(forceRefresh = false): Promise<ServerLicenseState> {
  const nowMs = Date.now();
  if (!forceRefresh && cachedLicenseState && nowMs - cachedLicenseState.fetchedAtMs < 45_000) {
    return cachedLicenseState.license;
  }

  const fallback = buildEnvFallbackLicense();

  // Live Demo Sandbox always runs in unlocked Super mode
  if (IS_DEMO_SANDBOX) {
    const demoUsage = activeTenantStudentCountFetcher
      ? await activeTenantStudentCountFetcher(SERVER_SCHOOL_ID).catch(() => ({
          activeStudents: 0,
          totalStudentRows: 0,
          inactiveExcludedCount: 0,
        }))
      : { activeStudents: 0, totalStudentRows: 0, inactiveExcludedCount: 0 };
    const demoLicense: ServerLicenseState = {
      ...fallback,
      plan: 'Super',
      planCode: 'super',
      status: 'Demo Sandbox',
      isLocked: false,
      isReadOnly: false,
      isDemoSandbox: true,
      lockReason: 'none',
      modules: { ...SERVER_PLAN_PRESETS.super.modules },
      billing: computeServerBillingSummary({
        plan: 'super',
        billingConfig: { offer_label: 'Live Demo (Super Mode)' },
        activeStudents: demoUsage.activeStudents,
        totalStudentRows: demoUsage.totalStudentRows,
        inactiveExcludedCount: demoUsage.inactiveExcludedCount,
      }),
      source: 'default_open',
      checkedAt: getLocalTimestampIST(),
    };
    cachedLicenseState = { fetchedAtMs: nowMs, license: demoLicense };
    return demoLicense;
  }

  // Check Supabase multi-tenant `tenants` table first (trial_ends_at + enabled_modules + read_only)
  if (activeSaasTenantFetcher) {
    try {
      const tenant = await activeSaasTenantFetcher();
      if (tenant && tenant.school_id) {
        const sid = String(tenant.school_id).toUpperCase();
        const [billingCfg, usageCounts] = await Promise.all([
          activeTenantBillingFetcher ? activeTenantBillingFetcher(sid).catch(() => null) : Promise.resolve(null),
          activeTenantStudentCountFetcher
            ? activeTenantStudentCountFetcher(sid).catch(() => ({
                activeStudents: 0,
                totalStudentRows: 0,
                inactiveExcludedCount: 0,
              }))
            : Promise.resolve({ activeStudents: 0, totalStudentRows: 0, inactiveExcludedCount: 0 }),
        ]);
        const planCode = normalizePlanCodeServer(billingCfg?.plan_code || tenant.plan || 'trial');
        const preset = SERVER_PLAN_PRESETS[planCode];
        const graceDays = Math.max(0, Math.min(30, Math.round(Number(billingCfg?.grace_days ?? 0) || 0)));
        const expRaw = String(billingCfg?.valid_until || tenant.trial_ends_at || '').trim();
        const expMs = expRaw ? Date.parse(expRaw.length === 10 ? `${expRaw}T23:59:59+05:30` : expRaw) : NaN;
        const expiryDate = Number.isFinite(expMs) ? new Date(expMs).toISOString().slice(0, 10) : '';
        const daysRemaining = Number.isFinite(expMs)
          ? Math.ceil((expMs - nowMs) / (24 * 60 * 60 * 1000))
          : parseDateDaysRemainingIST(expiryDate);
        const stLower = String(tenant.status || 'active').toLowerCase();
        const isPastGrace = daysRemaining !== null && daysRemaining < -graceDays;
        const isSuspended =
          stLower === 'suspended' || (isPastGrace && billingCfg?.post_expiry_mode === 'locked');
        const isExpiredOrRo = stLower === 'read_only' || isPastGrace;
        const mods = tenant.enabled_modules || {};
        const resolved: ServerLicenseState = {
          schoolId: sid,
          schoolName: String(tenant.school_name || fallback.schoolName || '').trim(),
          plan: preset.label,
          planCode,
          status: isSuspended ? 'Suspended' : isExpiredOrRo ? 'Read-Only' : 'Active',
          expiryDate,
          daysRemaining,
          isLocked: isSuspended,
          isReadOnly: !isSuspended && isExpiredOrRo,
          isDemoSandbox: false,
          lockReason: isSuspended ? 'suspended' : isExpiredOrRo ? 'expired' : 'none',
          lockMessage: '',
          referralCode: String(tenant.referral_code || ''),
          modules: {
            fees: typeof mods.fees === 'boolean' ? mods.fees : preset.modules.fees,
            vanTracking: typeof mods.vanTracking === 'boolean' ? mods.vanTracking : preset.modules.vanTracking,
            examsReports: typeof mods.examsReports === 'boolean' ? mods.examsReports : preset.modules.examsReports,
            staffPayroll: typeof mods.staffPayroll === 'boolean' ? mods.staffPayroll : preset.modules.staffPayroll,
            proAcademics: typeof mods.proAcademics === 'boolean' ? mods.proAcademics : preset.modules.proAcademics,
            certificates: typeof mods.certificates === 'boolean' ? mods.certificates : preset.modules.certificates,
            staffHandover: typeof mods.staffHandover === 'boolean' ? mods.staffHandover : preset.modules.staffHandover,
            reviewsPosters: typeof mods.reviewsPosters === 'boolean' ? mods.reviewsPosters : preset.modules.reviewsPosters,
            sheetSync: typeof mods.sheetSync === 'boolean' ? mods.sheetSync : preset.modules.sheetSync,
          },
          billing: computeServerBillingSummary({
            plan: planCode,
            billingConfig: billingCfg,
            activeStudents: usageCounts.activeStudents,
            totalStudentRows: usageCounts.totalStudentRows,
            inactiveExcludedCount: usageCounts.inactiveExcludedCount,
          }),
          supportName: fallback.supportName,
          supportPhone: fallback.supportPhone,
          supportWhatsapp: fallback.supportWhatsapp,
          source: 'supabase_tenant',
          checkedAt: getLocalTimestampIST(),
        };
        cachedLicenseState = { fetchedAtMs: nowMs, license: resolved };
        return resolved;
      }
    } catch {}
  }

  const safeControlUrl = sanitizeMasterControlUrl(MASTER_CONTROL_URL);
  if (!safeControlUrl) {
    cachedLicenseState = { fetchedAtMs: nowMs, license: fallback };
    return fallback;
  }

  try {
    const url = new URL(safeControlUrl);
    url.searchParams.set('action', 'getSchoolLicense');
    url.searchParams.set('schoolId', SERVER_SCHOOL_ID);
    url.searchParams.set('_t', String(nowMs));
    if (MASTER_CONTROL_SECRET) {
      url.searchParams.set('secret', MASTER_CONTROL_SECRET);
    }

    const res = await fetch(url.toString(), {
      redirect: 'follow',
      signal: AbortSignal.timeout(6500),
    });
    if (res.ok) {
      const data: any = await res.json().catch(() => null);
      if (data?.success && data?.found && data?.license) {
        const raw = data.license;
        const plan = normalizeLicensePlan(String(raw.plan || fallback.plan));
        const status = String(raw.status || 'Active').trim() || 'Active';
        const expiryDate = String(raw.expiryDate || '').trim().slice(0, 10);
        const daysRemaining = parseDateDaysRemainingIST(expiryDate);
        const statusLower = status.toLowerCase();

        let isLocked = false;
        let isReadOnly = false;
        let lockReason: ServerLicenseState['lockReason'] = 'none';
        if (statusLower === 'suspended') {
          isLocked = true;
          lockReason = 'suspended';
        } else if (statusLower === 'read_only') {
          isReadOnly = true;
          lockReason = 'expired';
        } else if (['inactive', 'locked', 'disabled', 'cancelled', 'canceled'].includes(statusLower)) {
          isLocked = true;
          lockReason = 'inactive';
        } else if (daysRemaining !== null && daysRemaining < 0) {
          isReadOnly = true;
          lockReason = 'expired';
        }

        const modRaw = raw.modules || {};
        const planCode = normalizePlanCodeServer(raw.plan || fallback.planCode);
        const preset = SERVER_PLAN_PRESETS[planCode];
        const resolved: ServerLicenseState = {
          schoolId: String(raw.schoolId || SERVER_SCHOOL_ID).toUpperCase(),
          schoolName: String(raw.schoolName || fallback.schoolName || '').trim(),
          plan: preset.label,
          planCode,
          status,
          expiryDate,
          daysRemaining,
          isLocked,
          isReadOnly,
          isDemoSandbox: IS_DEMO_SANDBOX,
          lockReason,
          lockMessage: String(raw.lockMessage || '').trim(),
          modules: {
            fees: typeof modRaw.fees === 'boolean' ? modRaw.fees : preset.modules.fees,
            vanTracking: typeof modRaw.vanTracking === 'boolean' ? modRaw.vanTracking : preset.modules.vanTracking,
            examsReports: typeof modRaw.examsReports === 'boolean' ? modRaw.examsReports : preset.modules.examsReports,
            staffPayroll: typeof modRaw.staffPayroll === 'boolean' ? modRaw.staffPayroll : preset.modules.staffPayroll,
            proAcademics: typeof modRaw.proAcademics === 'boolean' ? modRaw.proAcademics : preset.modules.proAcademics,
            certificates: typeof modRaw.certificates === 'boolean' ? modRaw.certificates : preset.modules.certificates,
            staffHandover: typeof modRaw.staffHandover === 'boolean' ? modRaw.staffHandover : preset.modules.staffHandover,
            reviewsPosters: typeof modRaw.reviewsPosters === 'boolean' ? modRaw.reviewsPosters : preset.modules.reviewsPosters,
            sheetSync: typeof modRaw.sheetSync === 'boolean' ? modRaw.sheetSync : preset.modules.sheetSync,
          },
          billing: computeServerBillingSummary({
            plan: planCode,
            billingConfig: tenantBillingStore[String(raw.schoolId || SERVER_SCHOOL_ID).toUpperCase()] || null,
            activeStudents: 0,
            totalStudentRows: 0,
            inactiveExcludedCount: 0,
          }),
          supportName: fallback.supportName,
          supportPhone: fallback.supportPhone,
          supportWhatsapp: fallback.supportWhatsapp,
          source: 'master_sheet',
          checkedAt: getLocalTimestampIST(),
        };

        cachedLicenseState = { fetchedAtMs: nowMs, license: resolved };
        try {
          fs.writeFileSync(LICENSE_CACHE_FILE, JSON.stringify(cachedLicenseState), 'utf-8');
        } catch {}
        return resolved;
      }
    }
  } catch (err: any) {
    console.warn('[MasterControl] Fetch failed, using cached/fallback license:', err?.message || err);
    if (cachedLicenseState?.license) {
      return cachedLicenseState.license;
    }
  }

  cachedLicenseState = { fetchedAtMs: nowMs, license: fallback };
  return fallback;
}

const deriveServerCustomLabel = (
  displayName: string,
  schoolCode: string,
  kind: 'pwa' | 'short' | 'apk' | 'pkg'
): string => {
  const cleanName = String(displayName || '').trim();
  const isCustomName = Boolean(cleanName) && !/^(e\.?\s*v\.?\s*s\.?|evs\b)/i.test(cleanName);
  const words = cleanName.replace(/[^a-zA-Z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const firstWord = words[0] || '';
  const compactDisplay = cleanName
    .replace(/\s+public\s+school$/i, ' School')
    .replace(/\s+high\s+school$/i, ' School')
    .trim();

  if (kind === 'pkg') {
    if (schoolCode !== 'EVS') return `com.school.${schoolCode.toLowerCase()}.driver`;
    if (isCustomName && firstWord) {
      return `com.school.${firstWord.toLowerCase().replace(/[^a-z0-9]/g, '') || 'custom'}.driver`;
    }
    return 'com.evspublicschool.driver';
  }
  if (kind === 'pwa') {
    if (schoolCode !== 'EVS') {
      return isCustomName && compactDisplay.length <= 16 ? compactDisplay : `${schoolCode} School`;
    }
    if (isCustomName) {
      return (compactDisplay.length <= 16 ? compactDisplay : `${firstWord} School`.slice(0, 16)).trim();
    }
    return 'EVS School';
  }
  if (kind === 'apk') {
    if (schoolCode !== 'EVS') return `${schoolCode} Driver GPS`;
    if (isCustomName && firstWord) return `${firstWord} Driver GPS`.slice(0, 24).trim();
    return 'EVS Driver GPS';
  }
  if (schoolCode !== 'EVS') return schoolCode;
  if (isCustomName && firstWord) return firstWord.slice(0, 12);
  return 'E.V.S.';
};

const buildServerSchoolProfileFromEnv = () => {
  const schoolName = readServerEnv('SCHOOL_NAME', 'VITE_SCHOOL_NAME') || 'E.V.S. PUBLIC SCHOOL';
  const schoolDisplayName =
    readServerEnv('SCHOOL_DISPLAY_NAME', 'VITE_SCHOOL_DISPLAY_NAME') || schoolName || 'E.V.S. Public School';
  const schoolShortName =
    readServerEnv('SCHOOL_SHORT_NAME', 'VITE_SCHOOL_SHORT_NAME') ||
    deriveServerCustomLabel(schoolDisplayName, SERVER_SCHOOL_CODE, 'short');
  const schoolAddress =
    readServerEnv('SCHOOL_ADDRESS', 'VITE_SCHOOL_ADDRESS') ||
    'Saharanpur road, Chilkana Sultanpur, Chilkana, Uttar Pradesh 247231';
  const schoolLocality = readServerEnv('SCHOOL_LOCALITY', 'VITE_SCHOOL_LOCALITY') || 'Chilkana Sultanpur';
  const schoolPhone = readServerEnv('SCHOOL_PHONE', 'VITE_SCHOOL_PHONE') || '';
  const schoolLogoUrl = readServerEnv('SCHOOL_LOGO_URL', 'VITE_SCHOOL_LOGO_URL') || '/icon.svg';
  const latParsed = Number(readServerEnv('SCHOOL_LAT', 'VITE_SCHOOL_LAT'));
  const lngParsed = Number(readServerEnv('SCHOOL_LNG', 'VITE_SCHOOL_LNG'));
  const radiusParsed = Number(readServerEnv('SCHOOL_RADIUS_METERS', 'VITE_SCHOOL_RADIUS_METERS'));
  const campusLat = Number.isFinite(latParsed) && latParsed !== 0 ? latParsed : 30.07152;
  const campusLng = Number.isFinite(lngParsed) && lngParsed !== 0 ? lngParsed : 77.473969;
  const campusRadiusMeters = Number.isFinite(radiusParsed) && radiusParsed > 0 ? radiusParsed : 4000;
  const campusMapsUrl =
    readServerEnv('SCHOOL_MAPS_URL', 'VITE_SCHOOL_MAPS_URL') ||
    `https://www.google.com/maps?q=${campusLat},${campusLng}`;
  const defaultPayeeName = readServerEnv('SCHOOL_UPI_NAME', 'VITE_SCHOOL_UPI_NAME') || schoolDisplayName;
  const pwaShortName =
    readServerEnv('PWA_SHORT_NAME', 'VITE_PWA_SHORT_NAME') ||
    deriveServerCustomLabel(schoolDisplayName, SERVER_SCHOOL_CODE, 'pwa');
  const rawDefaultLang = readServerEnv('DEFAULT_LANGUAGE', 'VITE_DEFAULT_LANGUAGE').toLowerCase();
  const defaultLanguage: 'en' | 'hi' = rawDefaultLang === 'hi' ? 'hi' : 'en';
  const apkAppName =
    readServerEnv('APK_APP_NAME', 'VITE_APK_APP_NAME') ||
    deriveServerCustomLabel(schoolDisplayName, SERVER_SCHOOL_CODE, 'apk');
  const apkPackageId =
    readServerEnv('APK_PACKAGE_ID', 'VITE_APK_PACKAGE_ID') ||
    deriveServerCustomLabel(schoolDisplayName, SERVER_SCHOOL_CODE, 'pkg');

  return {
    schoolName,
    schoolDisplayName,
    schoolShortName,
    schoolCode: SERVER_SCHOOL_CODE,
    schoolAddress,
    schoolLocality,
    schoolPhone,
    schoolLogoUrl,
    campusLat,
    campusLng,
    campusRadiusMeters,
    campusMapsUrl,
    defaultPayeeName,
    pwaShortName,
    defaultLanguage,
    defaultScriptUrl: DEFAULT_APPS_SCRIPT_URL,
    cleanTemplate: IS_CLEAN_TEMPLATE_SERVER,
    ownerToolsEnabled: SERVER_OWNER_TOOLS_ENABLED,
    apkAppName,
    apkPackageId,
  };
};

const getServerSchoolProfile = () => {
  const base = buildServerSchoolProfileFromEnv();
  try {
    if (fs.existsSync(SCHOOL_PROFILE_FILE)) {
      const saved = JSON.parse(fs.readFileSync(SCHOOL_PROFILE_FILE, 'utf-8'));
      if (saved && typeof saved === 'object') {
        return {
          ...base,
          ...saved,
          ownerToolsEnabled: SERVER_OWNER_TOOLS_ENABLED,
        };
      }
    }
  } catch {}
  return base;
};

let currentAppsScriptUrl = DEFAULT_APPS_SCRIPT_URL;
try {
  if (fs.existsSync(URL_CONFIG_FILE)) {
    const savedUrl = fs.readFileSync(URL_CONFIG_FILE, 'utf-8').trim();
    if (savedUrl.startsWith('https://script.google.com/macros/s/')) {
      currentAppsScriptUrl = savedUrl;
    }
  }
} catch (e) {
  console.warn('Could not read URL config file:', e);
}

// Load cached telemetry if exists
let liveTelemetryStore: Record<string, any> = {};
try {
  if (fs.existsSync(TELEMETRY_CACHE_FILE)) {
    const raw = fs.readFileSync(TELEMETRY_CACHE_FILE, 'utf-8');
    liveTelemetryStore = JSON.parse(raw) || {};
  }
} catch (e) {
  console.warn('Could not read telemetry cache file:', e);
}

// Pre-seed real coordinates for EVS primary bus ONLY when not running in Clean Template mode
if (
  !IS_CLEAN_TEMPLATE_SERVER &&
  (!liveTelemetryStore['121212'] || liveTelemetryStore['121212'].currentLocationStr === '30.078676, 77.469929')
) {
  liveTelemetryStore['121212'] = {
    busId: '121212',
    driverName: 'Amjad',
    driverPhone: '9761081818',
    currentLocationStr: '30.071192, 77.473767',
    latitude: 30.071192,
    longitude: 77.473767,
    accuracy: 8,
    speed: 0,
    heading: 0,
    lastUpdated: getLocalTimestampIST(),
    status: 'running',
    isLiveFromSheet: true,
  };
}

function saveTelemetryCache() {
  try {
    fs.writeFileSync(TELEMETRY_CACHE_FILE, JSON.stringify(liveTelemetryStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write telemetry cache file:', e);
  }
}

// =========================================================================
// BUS TRACKING AUTO-SCHEDULE (SUMMER / WINTER START-STOP & OFFLINE THRESHOLD)
// =========================================================================
const BUS_SCHEDULE_FILE = '/tmp/evs_bus_tracking_schedule.json';

interface ServerBusSchedule {
  enabled: boolean;
  startTime: string;
  stopTime: string;
  skipSunday: boolean;
  offlineAlertMinutes: number;
  lockDriverStop: boolean;
  seasonLabel: string;
  updatedAt?: string;
  updatedBy?: string;
}

const DEFAULT_BUS_SCHEDULE: ServerBusSchedule = {
  enabled: true,
  startTime: '06:30',
  stopTime: '15:30',
  skipSunday: true,
  offlineAlertMinutes: 2,
  lockDriverStop: false,
  seasonLabel: 'सामान्य समय',
  updatedAt: '',
  updatedBy: '',
};

let busScheduleStore: ServerBusSchedule = { ...DEFAULT_BUS_SCHEDULE };
try {
  if (fs.existsSync(BUS_SCHEDULE_FILE)) {
    const rawSched = JSON.parse(fs.readFileSync(BUS_SCHEDULE_FILE, 'utf-8'));
    if (rawSched && typeof rawSched === 'object') {
      busScheduleStore = { ...DEFAULT_BUS_SCHEDULE, ...rawSched };
    }
  }
} catch {}

function saveBusScheduleCache() {
  try {
    fs.writeFileSync(BUS_SCHEDULE_FILE, JSON.stringify(busScheduleStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write bus schedule cache file:', e);
  }
}

function getISTScheduleStatus(sched: ServerBusSchedule) {
  const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const hh = String(istNow.getUTCHours()).padStart(2, '0');
  const mm = String(istNow.getUTCMinutes()).padStart(2, '0');
  const nowHHMM = `${hh}:${mm}`;
  const isSunday = istNow.getUTCDay() === 0;
  const parseMin = (t: string) => {
    const m = /^(\d{2}):(\d{2})$/.exec(String(t || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
  };
  const nowMin = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();
  const startMin = parseMin(sched.startTime);
  const stopMin = parseMin(sched.stopTime);
  const isWithinWindow =
    Boolean(sched.enabled) &&
    !(sched.skipSunday && isSunday) &&
    startMin >= 0 &&
    stopMin >= 0 &&
    (startMin <= stopMin
      ? nowMin >= startMin && nowMin <= stopMin
      : nowMin >= startMin || nowMin <= stopMin);
  return { serverTimeIST: nowHHMM, isSunday, isWithinWindow };
}

// =========================================================================
// ROUTE STOPS PERSISTENCE & GOOGLE SHEET "Route_Stops" SYNC
// =========================================================================
const ROUTE_STOPS_FILE = '/tmp/evs_route_stops.json';

const DEFAULT_SERVER_ROUTE_STOPS: Record<string, any[]> = {
  'route-1': [],
  'route-2': [],
};

let routeStopsStore: Record<string, any[]> = { 'route-1': [], 'route-2': [] };
try {
  if (fs.existsSync(ROUTE_STOPS_FILE)) {
    const rawStops = fs.readFileSync(ROUTE_STOPS_FILE, 'utf-8');
    const parsed = JSON.parse(rawStops) || {};
    const cleanStore: Record<string, any[]> = { 'route-1': [], 'route-2': [] };
    for (const [rId, list] of Object.entries(parsed)) {
      if (Array.isArray(list)) {
        cleanStore[rId] = list.filter((s: any) =>
          s && s.id && !s.id.startsWith('stop-r1-') && !s.id.startsWith('stop-r2-') && !['stop-01', 'stop-02', 'stop-03', 'stop-04', 'stop-05', 'stop-06'].includes(s.id)
        );
      } else {
        cleanStore[rId] = [];
      }
    }
    routeStopsStore = cleanStore;
    fs.writeFileSync(ROUTE_STOPS_FILE, JSON.stringify(routeStopsStore, null, 2), 'utf-8');
  } else {
    routeStopsStore = { 'route-1': [], 'route-2': [] };
    fs.writeFileSync(ROUTE_STOPS_FILE, JSON.stringify(routeStopsStore, null, 2), 'utf-8');
  }
} catch (e) {
  routeStopsStore = { 'route-1': [], 'route-2': [] };
}

function saveRouteStopsCache() {
  try {
    fs.writeFileSync(ROUTE_STOPS_FILE, JSON.stringify(routeStopsStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write route stops cache file:', e);
  }
}

const TEACHER_PERFORMANCE_FILE = '/tmp/evs_teacher_performance.json';
let teacherPerformanceStore: any[] = [];
try {
  if (fs.existsSync(TEACHER_PERFORMANCE_FILE)) {
    const raw = fs.readFileSync(TEACHER_PERFORMANCE_FILE, 'utf-8');
    teacherPerformanceStore = JSON.parse(raw) || [];
  }
} catch (e) {
  teacherPerformanceStore = [];
}

function saveTeacherPerformanceCache() {
  try {
    fs.writeFileSync(TEACHER_PERFORMANCE_FILE, JSON.stringify(teacherPerformanceStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write teacher performance cache file:', e);
  }
}

// =========================================================================
// SYLLABUS TRACKER PERSISTENCE & GOOGLE SHEET "Syllabus_Tracker" SYNC
// =========================================================================
const SYLLABUS_TRACKER_FILE = '/tmp/evs_syllabus_tracker.json';
let syllabusTrackerStore: any[] = [];
try {
  if (fs.existsSync(SYLLABUS_TRACKER_FILE)) {
    const rawSyl = fs.readFileSync(SYLLABUS_TRACKER_FILE, 'utf-8');
    syllabusTrackerStore = JSON.parse(rawSyl) || [];
  }
} catch (e) {
  syllabusTrackerStore = [];
}

function saveSyllabusTrackerCache() {
  try {
    fs.writeFileSync(SYLLABUS_TRACKER_FILE, JSON.stringify(syllabusTrackerStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write syllabus tracker cache file:', e);
  }
}

// =========================================================================
// WEEKLY SUBJECT TESTS PERSISTENCE & GOOGLE SHEET "Weekly_Tests" SYNC
// =========================================================================
const WEEKLY_TESTS_FILE = '/tmp/evs_weekly_tests.json';
let weeklyTestsStore: any[] = [];
try {
  if (fs.existsSync(WEEKLY_TESTS_FILE)) {
    const rawWt = fs.readFileSync(WEEKLY_TESTS_FILE, 'utf-8');
    weeklyTestsStore = JSON.parse(rawWt) || [];
  }
} catch {
  weeklyTestsStore = [];
}

function saveWeeklyTestsCache() {
  try {
    fs.writeFileSync(WEEKLY_TESTS_FILE, JSON.stringify(weeklyTestsStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write weekly tests cache file:', e);
  }
}

// =========================================================================
// SCHOOL HOLIDAYS (SUNDAY KE ALAWA CHHUTTIYAN) & "School_Holidays" SYNC
// =========================================================================
const HOLIDAYS_FILE = '/tmp/evs_school_holidays.json';
const DEFAULT_SCHOOL_HOLIDAYS = [
  { id: 'hol_1', title: 'स्वतंत्रता दिवस (Independence Day)', date: '2026-08-15', category: 'national', description: 'राष्ट्रीय अवकाश • ध्वजारोहण' },
  { id: 'hol_2', title: 'रक्षाबंधन (Raksha Bandhan)', date: '2026-08-28', category: 'festival', description: 'त्योहार अवकाश' },
  { id: 'hol_3', title: 'श्री कृष्ण जन्माष्टमी (Janmashtami)', date: '2026-09-04', category: 'festival', description: 'त्योहार अवकाश' },
  { id: 'hol_4', title: 'गांधी जयंती (Gandhi Jayanti)', date: '2026-10-02', category: 'national', description: 'राष्ट्रीय अवकाश' },
  { id: 'hol_5', title: 'दशहरा / विजयादशमी (Dussehra)', date: '2026-10-20', category: 'festival', description: 'त्योहार अवकाश' },
  { id: 'hol_6', title: 'दीपावली व गोवर्धन पूजा (Diwali Vacation)', date: '2026-11-01', end_date: '2026-11-03', category: 'festival', description: 'दीपावली पर्व अवकाश' },
  { id: 'hol_7', title: 'भाई दूज (Bhai Dooj)', date: '2026-11-05', category: 'festival', description: 'त्योहार अवकाश' },
  { id: 'hol_8', title: 'गुरु नानक जयंती (Guru Nanak Jayanti)', date: '2026-11-25', category: 'festival', description: 'त्योहार अवकाश' },
  { id: 'hol_9', title: 'क्रिसमस (Christmas Day)', date: '2026-12-25', category: 'festival', description: 'त्योहार अवकाश' },
  { id: 'hol_10', title: 'शीतकालीन अवकाश (Winter Vacation)', date: '2026-12-31', end_date: '2027-01-05', category: 'vacation', description: 'अत्यधिक ठंड के कारण अवकाश' },
  { id: 'hol_11', title: 'गणतंत्र दिवस (Republic Day)', date: '2027-01-26', category: 'national', description: 'राष्ट्रीय अवकाश • ध्वजारोहण समारोह' },
  { id: 'hol_12', title: 'महाशिवरात्रि (Maha Shivratri)', date: '2027-02-15', category: 'festival', description: 'त्योहार अवकाश' },
  { id: 'hol_13', title: 'होली अवकाश (Holi Festival)', date: '2027-03-22', end_date: '2027-03-24', category: 'festival', description: 'रंगोत्सव होली अवकाश' },
  { id: 'hol_14', title: 'ईद-उल-फितर (Eid-ul-Fitr)', date: '2027-03-30', category: 'festival', description: 'ईद पर्व अवकाश' },
];

let schoolHolidaysStore: any[] = [];
try {
  if (fs.existsSync(HOLIDAYS_FILE)) {
    const rawH = fs.readFileSync(HOLIDAYS_FILE, 'utf-8');
    schoolHolidaysStore = JSON.parse(rawH) || DEFAULT_SCHOOL_HOLIDAYS;
  } else {
    schoolHolidaysStore = DEFAULT_SCHOOL_HOLIDAYS;
    fs.writeFileSync(HOLIDAYS_FILE, JSON.stringify(schoolHolidaysStore, null, 2), 'utf-8');
  }
} catch (e) {
  schoolHolidaysStore = DEFAULT_SCHOOL_HOLIDAYS;
}

function saveSchoolHolidaysCache() {
  try {
    fs.writeFileSync(HOLIDAYS_FILE, JSON.stringify(schoolHolidaysStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write school holidays cache file:', e);
  }
}

// =========================================================================
// STAFF SALARY CONFIGURATION PERSISTENCE (/api/staff-salary-config)
// =========================================================================
const STAFF_SALARY_CONFIG_FILE = '/tmp/evs_staff_salary_config.json';
let staffSalaryConfigStore: Record<string, any> = {};
try {
  if (fs.existsSync(STAFF_SALARY_CONFIG_FILE)) {
    const rawSalary = fs.readFileSync(STAFF_SALARY_CONFIG_FILE, 'utf-8');
    staffSalaryConfigStore = JSON.parse(rawSalary) || {};
  }
} catch {
  staffSalaryConfigStore = {};
}

function saveStaffSalaryConfigCache() {
  try {
    fs.writeFileSync(STAFF_SALARY_CONFIG_FILE, JSON.stringify(staffSalaryConfigStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write staff salary config cache file:', e);
  }
}

let studentLeavesStore: any[] = [];
let homeworkAcksStore: Record<string, any> = {};
let profileCorrectionsStore: any[] = [];

// =========================================================================
// SECURE FAMILY-LEVEL PARENT MPIN & AUTH LOCKOUT STORE (SCRYPT-HASHED)
// =========================================================================
const PARENT_AUTH_FILE = `/tmp/${SERVER_TMP_PREFIX}_parent_auth_credentials.json`;
const AUTH_LOCKOUTS_FILE = `/tmp/${SERVER_TMP_PREFIX}_auth_lockouts.json`;
const AUTH_MAX_FAILED_ATTEMPTS = 5;
const AUTH_LOCKOUT_DURATION_MS = 15 * 60 * 1000;

interface ParentAuthCredentialRecord {
  key: string; // `${schoolCodeLower}:${mobileLast10}`
  schoolCode: string;
  mobileLast10: string;
  mpinHash: string; // `scrypt$<saltHex>$<hashHex>` or '' when reset by manager
  mpinSet: boolean;
  setAt: string;
  updatedAt: string;
  resetAt?: string;
  resetBy?: string;
}

interface AuthLockoutEntry {
  attempts: number;
  lockedUntilMs: number;
  updatedAtMs: number;
}

let parentAuthCredentialsStore: Record<string, ParentAuthCredentialRecord> = {};
try {
  if (fs.existsSync(PARENT_AUTH_FILE)) {
    const raw = fs.readFileSync(PARENT_AUTH_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') parentAuthCredentialsStore = parsed;
  }
} catch {
  parentAuthCredentialsStore = {};
}

let authLockoutsStore: Record<string, AuthLockoutEntry> = {};
try {
  if (fs.existsSync(AUTH_LOCKOUTS_FILE)) {
    const raw = fs.readFileSync(AUTH_LOCKOUTS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') authLockoutsStore = parsed;
  }
} catch {
  authLockoutsStore = {};
}

function saveParentAuthCache() {
  try {
    fs.writeFileSync(PARENT_AUTH_FILE, JSON.stringify(parentAuthCredentialsStore, null, 2), 'utf-8');
  } catch {}
}

function saveAuthLockoutsCache() {
  try {
    fs.writeFileSync(AUTH_LOCKOUTS_FILE, JSON.stringify(authLockoutsStore, null, 2), 'utf-8');
  } catch {}
}

function hashSecretScrypt(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifySecretScrypt(plain: string, stored: string): { ok: boolean; needsUpgrade: boolean } {
  const p = String(plain || '');
  const s = String(stored || '');
  if (!p || !s) return { ok: false, needsUpgrade: false };
  if (s.startsWith('scrypt$')) {
    const parts = s.split('$');
    if (parts.length !== 3 || !parts[1] || !parts[2]) return { ok: false, needsUpgrade: false };
    try {
      const derived = crypto.scryptSync(p, parts[1], 64);
      const expected = Buffer.from(parts[2], 'hex');
      if (derived.length !== expected.length) return { ok: false, needsUpgrade: false };
      return { ok: crypto.timingSafeEqual(derived, expected), needsUpgrade: false };
    } catch {
      return { ok: false, needsUpgrade: false };
    }
  }
  const a = Buffer.from(p, 'utf-8');
  const b = Buffer.from(s, 'utf-8');
  if (a.length !== b.length) return { ok: false, needsUpgrade: false };
  const ok = crypto.timingSafeEqual(a, b);
  return { ok, needsUpgrade: ok };
}

function getAuthLockoutStatus(key: string): { locked: boolean; attempts: number; lockedUntilMs: number; remainingMinutes: number } {
  const now = Date.now();
  const entry = authLockoutsStore[key];
  if (!entry) return { locked: false, attempts: 0, lockedUntilMs: 0, remainingMinutes: 0 };
  if (entry.lockedUntilMs && entry.lockedUntilMs > now) {
    const remainingMinutes = Math.max(1, Math.ceil((entry.lockedUntilMs - now) / 60000));
    return { locked: true, attempts: entry.attempts || AUTH_MAX_FAILED_ATTEMPTS, lockedUntilMs: entry.lockedUntilMs, remainingMinutes };
  }
  if (entry.lockedUntilMs && entry.lockedUntilMs <= now) {
    delete authLockoutsStore[key];
    saveAuthLockoutsCache();
    return { locked: false, attempts: 0, lockedUntilMs: 0, remainingMinutes: 0 };
  }
  return { locked: false, attempts: entry.attempts || 0, lockedUntilMs: 0, remainingMinutes: 0 };
}

function recordAuthFailure(key: string): { locked: boolean; attempts: number; remainingAttempts: number; lockedUntilMs: number; remainingMinutes: number } {
  const now = Date.now();
  const prev = authLockoutsStore[key];
  const baseAttempts = prev && now - (prev.updatedAtMs || 0) <= AUTH_LOCKOUT_DURATION_MS ? prev.attempts || 0 : 0;
  const attempts = baseAttempts + 1;
  if (attempts >= AUTH_MAX_FAILED_ATTEMPTS) {
    const lockedUntilMs = now + AUTH_LOCKOUT_DURATION_MS;
    authLockoutsStore[key] = { attempts, lockedUntilMs, updatedAtMs: now };
    saveAuthLockoutsCache();
    return { locked: true, attempts, remainingAttempts: 0, lockedUntilMs, remainingMinutes: 15 };
  }
  authLockoutsStore[key] = { attempts, lockedUntilMs: 0, updatedAtMs: now };
  saveAuthLockoutsCache();
  return {
    locked: false,
    attempts,
    remainingAttempts: Math.max(0, AUTH_MAX_FAILED_ATTEMPTS - attempts),
    lockedUntilMs: 0,
    remainingMinutes: 0,
  };
}

function clearAuthFailure(key: string) {
  if (authLockoutsStore[key]) {
    delete authLockoutsStore[key];
    saveAuthLockoutsCache();
  }
}

const parentAuthIpBuckets = new Map<string, number[]>();
function checkParentAuthIpRateLimit(req: express.Request): boolean {
  const rawIp = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxPerMin = 40;
  const prev = (parentAuthIpBuckets.get(rawIp) || []).filter((ts) => now - ts < windowMs);
  if (prev.length >= maxPerMin) return false;
  prev.push(now);
  parentAuthIpBuckets.set(rawIp, prev);
  if (parentAuthIpBuckets.size > 500) {
    for (const [k, arr] of parentAuthIpBuckets.entries()) {
      const alive = arr.filter((ts) => now - ts < windowMs);
      if (alive.length === 0) parentAuthIpBuckets.delete(k);
      else parentAuthIpBuckets.set(k, alive);
    }
  }
  return true;
}

function normalizeSchoolCodeInput(input: any): string {
  return String(input || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

function matchesServerSchoolCode(input: any): boolean {
  const clean = normalizeSchoolCodeInput(input);
  if (!clean) return false;
  const expectedCode = normalizeSchoolCodeInput(SERVER_SCHOOL_CODE);
  const expectedId = normalizeSchoolCodeInput(SERVER_SCHOOL_ID);
  return clean === expectedCode || (Boolean(expectedId) && clean === expectedId);
}

function extractDobCanonical(raw: any): string {
  const str = String(raw || '').trim();
  if (!str) return '';
  const digitsOnly = str.replace(/\D/g, '');
  // DDMMYYYY
  if (/^\d{8}$/.test(digitsOnly) && !/[-/.]/.test(str)) {
    const a = Number(digitsOnly.slice(0, 2));
    const b = Number(digitsOnly.slice(2, 4));
    const c = Number(digitsOnly.slice(4, 8));
    if (c >= 1990 && c <= 2035 && b >= 1 && b <= 12 && a >= 1 && a <= 31) {
      return `${c}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}`;
    }
    const y2 = Number(digitsOnly.slice(0, 4));
    const m2 = Number(digitsOnly.slice(4, 6));
    const d2 = Number(digitsOnly.slice(6, 8));
    if (y2 >= 1990 && y2 <= 2035 && m2 >= 1 && m2 <= 12 && d2 >= 1 && d2 <= 31) {
      return `${y2}-${String(m2).padStart(2, '0')}-${String(d2).padStart(2, '0')}`;
    }
  }
  // YYYY-MM-DD or ISO
  const isoMatch = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (y >= 1990 && y <= 2035 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  // DD-MM-YYYY or DD/MM/YYYY
  const dmyMatch = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (y >= 1990 && y <= 2035 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  // Fallback Date parser
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getUTCFullYear();
    const m = parsed.getUTCMonth() + 1;
    const d = parsed.getUTCDate();
    if (y >= 1990 && y <= 2035) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return '';
}

function findFamilyByMobileLast10(allStudents: any[], mobileLast10: string): any[] {
  if (!mobileLast10 || mobileLast10.length !== 10) return [];
  return (allStudents || []).filter((s: any) => {
    const mob = String(s?.Parent_Mobile || '').replace(/\D/g, '');
    return mob.length >= 10 && mob.slice(-10) === mobileLast10;
  });
}

function isWeakMpin(mpin: string): boolean {
  if (/^(\d)\1{3}$/.test(mpin)) return true; // 0000, 1111, etc.
  return ['1234', '4321', '1212', '2580'].includes(mpin);
}

// =========================================================================
// STAFF & MANAGER OPTIONAL 4-DIGIT MPIN STORE (SCRYPT-HASHED)
// =========================================================================
const STAFF_MPIN_FILE = `/tmp/${SERVER_TMP_PREFIX}_staff_mpin_credentials.json`;
const STAFF_DEACTIVATED_FILE = `/tmp/${SERVER_TMP_PREFIX}_staff_deactivated.json`;
const STAFF_HANDOVERS_FILE = `/tmp/${SERVER_TMP_PREFIX}_staff_handovers.json`;
let staffDeactivatedStore: Record<string, any> = {};
let staffHandoversStore: Record<string, any> = {};
try {
  if (fs.existsSync(STAFF_DEACTIVATED_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(STAFF_DEACTIVATED_FILE, 'utf-8'));
    if (parsed && typeof parsed === 'object') staffDeactivatedStore = parsed;
  }
} catch {}
try {
  if (fs.existsSync(STAFF_HANDOVERS_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(STAFF_HANDOVERS_FILE, 'utf-8'));
    if (parsed && typeof parsed === 'object') staffHandoversStore = parsed;
  }
} catch {}
function saveStaffDeactivatedCache() {
  try {
    fs.writeFileSync(STAFF_DEACTIVATED_FILE, JSON.stringify(staffDeactivatedStore), 'utf-8');
  } catch {}
}
function saveStaffHandoversCache() {
  try {
    fs.writeFileSync(STAFF_HANDOVERS_FILE, JSON.stringify(staffHandoversStore), 'utf-8');
  } catch {}
}
function isStaffDeactivatedServer(userId?: string, username?: string): boolean {
  const uid = String(userId || '').trim().toLowerCase();
  const uname = String(username || '').trim().toLowerCase();
  if (!uid && !uname) return false;
  return Object.values(staffDeactivatedStore).some((entry: any) => {
    if (!entry || entry.active === true) return false;
    const eId = String(entry.userId || '').trim().toLowerCase();
    const eName = String(entry.username || '').trim().toLowerCase();
    return (uid && eId && eId === uid) || (uname && eName && eName === uname);
  });
}
interface StaffMpinRecord {
  key: string; // `${schoolCodeLower}:${userKeyLower}`
  schoolCode: string;
  userId: string;
  username: string;
  mpinHash: string;
  mpinSet: boolean;
  setAt: string;
  updatedAt: string;
  resetBy?: string;
}

let staffMpinStore: Record<string, StaffMpinRecord> = {};
try {
  if (fs.existsSync(STAFF_MPIN_FILE)) {
    const raw = fs.readFileSync(STAFF_MPIN_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') staffMpinStore = parsed;
  }
} catch {
  staffMpinStore = {};
}

function saveStaffMpinCache() {
  try {
    fs.writeFileSync(STAFF_MPIN_FILE, JSON.stringify(staffMpinStore, null, 2), 'utf-8');
  } catch {}
}

function getStaffMpinKey(userIdOrUsername: string): string {
  return `${SERVER_SCHOOL_CODE.toLowerCase()}:${String(userIdOrUsername || '').trim().toLowerCase()}`;
}

function findStaffMpinRecord(u: { userId?: string; username?: string }): StaffMpinRecord | null {
  const candidates = [
    String(u?.userId || '').trim().toLowerCase(),
    String(u?.username || '').trim().toLowerCase(),
  ].filter(Boolean);
  for (const c of candidates) {
    const k = getStaffMpinKey(c);
    const hit = staffMpinStore[k];
    if (hit && hit.mpinSet && hit.mpinHash) return hit;
  }
  // Fallback scan by matching userId/username fields
  for (const rec of Object.values(staffMpinStore)) {
    if (!rec?.mpinSet || !rec?.mpinHash) continue;
    const rId = String(rec.userId || '').trim().toLowerCase();
    const rUn = String(rec.username || '').trim().toLowerCase();
    if (candidates.some((c) => (rId && c === rId) || (rUn && c === rUn))) return rec;
  }
  return null;
}

// =========================================================================
// SCHOOL PERIOD BELL & VOICE ANNOUNCEMENT PERSISTENCE (/api/period-bell-config)
// =========================================================================
const PERIOD_BELL_CONFIG_FILE = '/tmp/evs_period_bell_config.json';
const DEFAULT_PERIOD_BELL_SERVER_CONFIG: Record<string, any> = {
  masterEnabled: true,
  tone: 'brass_bell',
  customAudioDataUrl: '',
  customAudioFileName: '',
  volume: 1.0,
  loudnessBoost: true,
  periodCountStrikes: true,
  prayerBellEnabled: true,
  prayerStartMinutesBeforeFirst: 30,
  prayerEndMinutesBeforeFirst: 5,
  preAlert2Min: true,
  voiceEnabled: true,
  voiceLang: 'hi',
  voicePrefixHi: 'ध्यान दें!',
  voicePrefixEn: 'Attention please!',
  vibrate: true,
  pauseOnHolidays: true,
  allowTeacherMute: true,
};
let periodBellConfigStore: Record<string, any> = { ...DEFAULT_PERIOD_BELL_SERVER_CONFIG };
try {
  if (fs.existsSync(PERIOD_BELL_CONFIG_FILE)) {
    const rawBell = fs.readFileSync(PERIOD_BELL_CONFIG_FILE, 'utf-8');
    const parsedBell = JSON.parse(rawBell);
    if (parsedBell && typeof parsedBell === 'object') {
      periodBellConfigStore = { ...DEFAULT_PERIOD_BELL_SERVER_CONFIG, ...parsedBell };
    }
  }
} catch {
  periodBellConfigStore = { ...DEFAULT_PERIOD_BELL_SERVER_CONFIG };
}

function savePeriodBellConfigCache() {
  try {
    fs.writeFileSync(PERIOD_BELL_CONFIG_FILE, JSON.stringify(periodBellConfigStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write period bell config cache file:', e);
  }
}

function sanitizePeriodBellConfigServer(raw: any): Record<string, any> {
  const src = raw && typeof raw === 'object' ? raw : {};
  const validTones = new Set(['brass_bell', 'temple_gong', 'soft_chime', 'custom_audio']);
  const validLangs = new Set(['hi', 'en', 'auto']);
  const rawVol = Number(src.volume);
  const volume = Number.isFinite(rawVol) ? Math.min(1, Math.max(0.1, rawVol)) : 1.0;
  const rawAudio =
    typeof src.customAudioDataUrl === 'string' &&
    src.customAudioDataUrl.startsWith('data:audio/') &&
    src.customAudioDataUrl.length <= 2_100_000
      ? src.customAudioDataUrl
      : '';
  const requestedTone = validTones.has(src.tone) ? String(src.tone) : 'brass_bell';
  const tone = requestedTone === 'custom_audio' && !rawAudio ? 'brass_bell' : requestedTone;
  const voiceLang = validLangs.has(src.voiceLang) ? String(src.voiceLang) : 'hi';
  const clampInt = (v: any, min: number, max: number, fb: number) => {
    if (v === '' || v === null || v === undefined) return fb;
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
  };

  return {
    masterEnabled: src.masterEnabled !== undefined ? Boolean(src.masterEnabled) : true,
    tone,
    customAudioDataUrl: rawAudio,
    customAudioFileName: typeof src.customAudioFileName === 'string' ? src.customAudioFileName.slice(0, 120) : '',
    volume,
    loudnessBoost: src.loudnessBoost !== undefined ? Boolean(src.loudnessBoost) : true,
    periodCountStrikes: src.periodCountStrikes !== undefined ? Boolean(src.periodCountStrikes) : true,
    prayerBellEnabled: src.prayerBellEnabled !== undefined ? Boolean(src.prayerBellEnabled) : true,
    prayerStartMinutesBeforeFirst: clampInt(src.prayerStartMinutesBeforeFirst, 5, 90, 30),
    prayerEndMinutesBeforeFirst: clampInt(src.prayerEndMinutesBeforeFirst, 0, 45, 5),
    preAlert2Min: src.preAlert2Min !== undefined ? Boolean(src.preAlert2Min) : true,
    voiceEnabled: src.voiceEnabled !== undefined ? Boolean(src.voiceEnabled) : true,
    voiceLang,
    voicePrefixHi:
      typeof src.voicePrefixHi === 'string' && src.voicePrefixHi.trim()
        ? src.voicePrefixHi.trim().slice(0, 60)
        : 'ध्यान दें!',
    voicePrefixEn:
      typeof src.voicePrefixEn === 'string' && src.voicePrefixEn.trim()
        ? src.voicePrefixEn.trim().slice(0, 60)
        : 'Attention please!',
    vibrate: src.vibrate !== undefined ? Boolean(src.vibrate) : true,
    pauseOnHolidays: src.pauseOnHolidays !== undefined ? Boolean(src.pauseOnHolidays) : true,
    allowTeacherMute: src.allowTeacherMute !== undefined ? Boolean(src.allowTeacherMute) : true,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : undefined,
    updatedBy: typeof src.updatedBy === 'string' ? src.updatedBy.slice(0, 80) : undefined,
  };
}

// =========================================================================
// FEE WAIVERS PERSISTENCE (/api/fee-waivers) - Cross-Device Sync
// =========================================================================
const FEE_WAIVERS_FILE = '/tmp/evs_fee_waivers.json';
let feeWaiversStore: Record<string, { isFree: boolean; reason: string; monthlyDiscount?: number; updatedAt: number }> = {};
try {
  if (fs.existsSync(FEE_WAIVERS_FILE)) {
    const rawWaivers = fs.readFileSync(FEE_WAIVERS_FILE, 'utf-8');
    feeWaiversStore = JSON.parse(rawWaivers) || {};
  }
} catch {
  feeWaiversStore = {};
}

function saveFeeWaiversCache() {
  try {
    fs.writeFileSync(FEE_WAIVERS_FILE, JSON.stringify(feeWaiversStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write fee waivers cache file:', e);
  }
}

// =========================================================================
// FEE RECOVERY MANAGEMENT MODULE PERSISTENCE & ROLE-BASED SECURITY
// =========================================================================
const STAFF_SESSION_SECRET = String(process.env.EVS_SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const APPS_SCRIPT_SECRET = String(process.env.APPS_SCRIPT_SECRET || '').trim();

function sanitizeAppsScriptUrl(rawUrl: unknown): string {
  const s = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!s) return currentAppsScriptUrl;
  try {
    const parsed = new URL(s);
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'script.google.com' &&
      parsed.pathname.startsWith('/macros/s/')
    ) {
      return parsed.toString();
    }
  } catch {}
  return currentAppsScriptUrl;
}

function attachSecretToGasUrl(urlStr: string): string {
  if (!APPS_SCRIPT_SECRET) return urlStr;
  const sep = urlStr.includes('?') ? '&' : '?';
  return `${urlStr}${sep}api_secret=${encodeURIComponent(APPS_SCRIPT_SECRET)}`;
}

function parseRequestCookies(req: express.Request): Record<string, string> {
  const raw = String(req.headers.cookie || '');
  const out: Record<string, string> = {};
  if (!raw) return out;
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  });
  return out;
}

function appendSetCookie(res: express.Response, cookieLine: string) {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) {
    res.setHeader('Set-Cookie', cookieLine);
  } else if (Array.isArray(prev)) {
    res.setHeader('Set-Cookie', [...prev, cookieLine]);
  } else {
    res.setHeader('Set-Cookie', [String(prev), cookieLine]);
  }
}

function setAuthSessionCookie(res: express.Response, name: string, value: string, maxAgeSeconds: number) {
  const encoded = encodeURIComponent(value);
  appendSetCookie(
    res,
    `${name}=${encoded}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function clearAuthSessionCookie(res: express.Response, name: string) {
  appendSetCookie(
    res,
    `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function verifyMutationOriginOrHeader(req: express.Request): boolean {
  const hasBearer = Boolean(String(req.headers.authorization || '').trim());
  const hasCustom = Boolean(req.headers['x-staff-token'] || req.headers['x-requested-with']);
  if (hasBearer || hasCustom) return true;
  const origin = String(req.headers.origin || '').trim();
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHosts = [
      String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase(),
      String(req.headers.host || '').trim().toLowerCase(),
    ].filter(Boolean);
    return expectedHosts.includes(originHost);
  } catch {
    return false;
  }
}

const FEE_RECOVERY_CONFIG_FILE = '/tmp/evs_fee_recovery_config.json';
const FEE_FOLLOWUPS_FILE = '/tmp/evs_fee_followups.json';
const FEE_INSTALLMENTS_FILE = '/tmp/evs_fee_installments.json';
const FEE_RECOVERY_TARGETS_FILE = '/tmp/evs_fee_recovery_targets.json';
const FEE_AUDIT_LOGS_FILE = '/tmp/evs_fee_audit_logs.json';

interface ServerFeeRecoveryConfig {
  globalTeacherRecoveryEnabled: boolean;
  staffRoles: Record<string, 'off' | 'class_teacher' | 'fee_incharge'>;
  updatedBy?: string;
  updatedAt?: string;
}

let feeRecoveryConfigStore: ServerFeeRecoveryConfig = {
  globalTeacherRecoveryEnabled: true,
  staffRoles: {},
  updatedBy: '',
  updatedAt: '',
};
let feeFollowupsStore: any[] = [];
let feeInstallmentsStore: any[] = [];
let feeRecoveryTargetsStore: any[] = [];
let feeAuditLogsStore: any[] = [];

try {
  if (fs.existsSync(FEE_RECOVERY_CONFIG_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(FEE_RECOVERY_CONFIG_FILE, 'utf-8'));
    if (parsed && typeof parsed === 'object') {
      feeRecoveryConfigStore = {
        globalTeacherRecoveryEnabled: parsed.globalTeacherRecoveryEnabled !== false,
        staffRoles: parsed.staffRoles && typeof parsed.staffRoles === 'object' ? parsed.staffRoles : {},
        updatedBy: String(parsed.updatedBy || ''),
        updatedAt: String(parsed.updatedAt || ''),
      };
    }
  }
} catch {}
try {
  if (fs.existsSync(FEE_FOLLOWUPS_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(FEE_FOLLOWUPS_FILE, 'utf-8'));
    if (Array.isArray(parsed)) feeFollowupsStore = parsed;
  }
} catch {}
try {
  if (fs.existsSync(FEE_INSTALLMENTS_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(FEE_INSTALLMENTS_FILE, 'utf-8'));
    if (Array.isArray(parsed)) feeInstallmentsStore = parsed;
  }
} catch {}
try {
  if (fs.existsSync(FEE_RECOVERY_TARGETS_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(FEE_RECOVERY_TARGETS_FILE, 'utf-8'));
    if (Array.isArray(parsed)) feeRecoveryTargetsStore = parsed;
  }
} catch {}
try {
  if (fs.existsSync(FEE_AUDIT_LOGS_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(FEE_AUDIT_LOGS_FILE, 'utf-8'));
    if (Array.isArray(parsed)) feeAuditLogsStore = parsed;
  }
} catch {}

function saveFeeRecoveryConfigCache() {
  try { fs.writeFileSync(FEE_RECOVERY_CONFIG_FILE, JSON.stringify(feeRecoveryConfigStore, null, 2), 'utf-8'); } catch {}
}
function saveFeeFollowupsCache() {
  try { fs.writeFileSync(FEE_FOLLOWUPS_FILE, JSON.stringify(feeFollowupsStore.slice(0, 1200), null, 2), 'utf-8'); } catch {}
}
function saveFeeInstallmentsCache() {
  try { fs.writeFileSync(FEE_INSTALLMENTS_FILE, JSON.stringify(feeInstallmentsStore.slice(0, 600), null, 2), 'utf-8'); } catch {}
}
function saveFeeRecoveryTargetsCache() {
  try { fs.writeFileSync(FEE_RECOVERY_TARGETS_FILE, JSON.stringify(feeRecoveryTargetsStore.slice(0, 300), null, 2), 'utf-8'); } catch {}
}
function saveFeeAuditLogsCache() {
  try { fs.writeFileSync(FEE_AUDIT_LOGS_FILE, JSON.stringify(feeAuditLogsStore.slice(0, 1500), null, 2), 'utf-8'); } catch {}
}

function appendServerFeeAuditLog(entry: {
  action: 'CREATE' | 'EDIT' | 'REVERSE' | 'DELETE' | 'ROLE_CHANGE';
  receiptNumber?: string;
  studentId?: string;
  studentName?: string;
  amountBefore?: number;
  amountAfter?: number;
  reason: string;
  beforeSummary?: string;
  afterSummary?: string;
  actorName: string;
  actorId?: string;
  actorRole: string;
}) {
  const fullEntry = {
    id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ...entry,
    createdAt: getLocalTimestampIST(),
  };
  feeAuditLogsStore.unshift(fullEntry);
  if (feeAuditLogsStore.length > 1500) feeAuditLogsStore = feeAuditLogsStore.slice(0, 1500);
  saveFeeAuditLogsCache();
  return fullEntry;
}

function isAdminDesignationServer(designation?: string): boolean {
  const d = String(designation || '').trim().toLowerCase();
  return (
    d.includes('manager') ||
    d.includes('admin') ||
    d.includes('principal') ||
    d.includes('director') ||
    d.includes('head')
  );
}

function resolveEffectiveRecoveryRoleServer(user: {
  userId?: string;
  username?: string;
  name?: string;
  designation?: string;
}): 'admin' | 'fee_incharge' | 'class_teacher' | 'none' {
  if (isAdminDesignationServer(user.designation)) return 'admin';
  const keys = [
    String(user.userId || '').trim().toLowerCase(),
    String(user.username || '').trim().toLowerCase(),
    String(user.name || '').trim().toLowerCase(),
  ].filter(Boolean);
  for (const k of keys) {
    const assigned = feeRecoveryConfigStore.staffRoles?.[k];
    if (assigned === 'fee_incharge') return 'fee_incharge';
    if (assigned === 'off') return 'none';
    if (assigned === 'class_teacher') {
      return feeRecoveryConfigStore.globalTeacherRecoveryEnabled ? 'class_teacher' : 'none';
    }
  }
  const d = String(user.designation || '').trim().toLowerCase();
  if (d.includes('fee incharge') || d.includes('accountant')) return 'fee_incharge';
  if ((d.includes('teacher') || d.includes('faculty') || d.includes('instructor') || d === '') && feeRecoveryConfigStore.globalTeacherRecoveryEnabled) {
    return 'class_teacher';
  }
  return 'none';
}

function signStaffSessionToken(payload: {
  userId: string;
  username: string;
  name: string;
  designation: string;
  assignedClass: string;
  portalType: 'manager' | 'teacher' | 'driver' | 'guard';
  schoolId?: string;
  schoolName?: string;
  exp: number;
}): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', STAFF_SESSION_SECRET).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

function verifyStaffSessionToken(req: express.Request): {
  valid: boolean;
  userId: string;
  username: string;
  name: string;
  designation: string;
  assignedClass: string;
  portalType: 'manager' | 'teacher' | 'driver' | 'guard';
  schoolId: string;
  schoolName: string;
  effectiveRole: 'admin' | 'fee_incharge' | 'class_teacher' | 'none';
} | null {
  try {
    const authHeader = String(req.headers.authorization || '').trim();
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const cookies = parseRequestCookies(req);
    const cookieToken = String(cookies.evs_staff_session || '').trim();
    const rawToken = String(bearerToken || req.headers['x-staff-token'] || cookieToken || '').trim();
    if (!rawToken || !rawToken.includes('.')) return null;
    const [b64, sig] = rawToken.split('.');
    const expectedSig = crypto.createHmac('sha256', STAFF_SESSION_SECRET).update(b64).digest('base64url');
    if (sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (!decoded || !decoded.exp || Date.now() > Number(decoded.exp)) {
      return null;
    }
    if (isStaffDeactivatedServer(decoded.userId, decoded.username)) {
      return null;
    }
    const portalType: 'manager' | 'teacher' | 'driver' | 'guard' =
      decoded.portalType === 'manager'
        ? 'manager'
        : decoded.portalType === 'driver'
        ? 'driver'
        : decoded.portalType === 'guard'
        ? 'guard'
        : 'teacher';
    const tokenSchoolId = String(decoded.schoolId || SERVER_SCHOOL_ID).trim().toUpperCase() || SERVER_SCHOOL_ID;
    const tokenSchoolName = String(decoded.schoolName || '').trim();
    const effectiveRole =
      portalType === 'driver' || portalType === 'guard'
        ? 'none'
        : tokenSchoolId !== SERVER_SCHOOL_ID && portalType === 'manager'
        ? 'admin'
        : resolveEffectiveRecoveryRoleServer({
            userId: decoded.userId,
            username: decoded.username,
            name: decoded.name,
            designation: decoded.designation,
          });
    return {
      valid: true,
      userId: String(decoded.userId || ''),
      username: String(decoded.username || ''),
      name: String(decoded.name || ''),
      designation: String(decoded.designation || ''),
      assignedClass: String(decoded.assignedClass || ''),
      portalType,
      schoolId: tokenSchoolId,
      schoolName: tokenSchoolName,
      effectiveRole,
    };
  } catch {
    return null;
  }
}

function signParentSessionToken(payload: {
  studentIds: string[];
  mobile: string;
  exp: number;
}): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', STAFF_SESSION_SECRET).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

function verifyParentSessionToken(req: express.Request): {
  valid: boolean;
  studentIds: string[];
  mobile: string;
} | null {
  try {
    const cookies = parseRequestCookies(req);
    const rawToken = String(cookies.evs_parent_session || req.headers['x-parent-token'] || '').trim();
    if (!rawToken || !rawToken.includes('.')) return null;
    const [b64, sig] = rawToken.split('.');
    const expectedSig = crypto.createHmac('sha256', STAFF_SESSION_SECRET).update(b64).digest('base64url');
    if (sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (!decoded || !decoded.exp || Date.now() > Number(decoded.exp)) {
      return null;
    }
    return {
      valid: true,
      studentIds: Array.isArray(decoded.studentIds) ? decoded.studentIds.map((s: any) => String(s || '').trim().toLowerCase()).filter(Boolean) : [],
      mobile: String(decoded.mobile || '').trim(),
    };
  } catch {
    return null;
  }
}

let lastFeeRecoverySheetSync = 0;
async function syncFeeRecoveryFromGoogleSheet(force = false, overrideUrl?: string): Promise<boolean> {
  const now = Date.now();
  if (!force && now - lastFeeRecoverySheetSync < 25000) return false;
  lastFeeRecoverySheetSync = now;
  try {
    const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
    const res = await fetch(attachSecretToGasUrl(`${baseUrl}?action=getFeeRecoveryBundle&_t=${now}`), {
      redirect: 'follow',
      signal: AbortSignal.timeout(9500),
    });
    if (!res.ok) return false;
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) return false;
    const json: any = JSON.parse(text);
    if (!json || json.status === 'error') return false;

    if (json.config && typeof json.config === 'object') {
      const sheetCfg = json.config;
      const sheetTime = Date.parse(String(sheetCfg.updatedAt || '')) || 0;
      const localTime = Date.parse(String(feeRecoveryConfigStore.updatedAt || '')) || 0;
      if (sheetTime >= localTime) {
        feeRecoveryConfigStore = {
          globalTeacherRecoveryEnabled: sheetCfg.globalTeacherRecoveryEnabled !== false,
          staffRoles: sheetCfg.staffRoles && typeof sheetCfg.staffRoles === 'object' ? sheetCfg.staffRoles : {},
          updatedBy: String(sheetCfg.updatedBy || ''),
          updatedAt: String(sheetCfg.updatedAt || ''),
        };
        saveFeeRecoveryConfigCache();
      }
    }
    if (Array.isArray(json.followups)) {
      const byId = new Map<string, any>();
      feeFollowupsStore.forEach((f) => byId.set(String(f.id), f));
      json.followups.forEach((f: any) => {
        if (f?.id && !byId.has(String(f.id))) byId.set(String(f.id), f);
      });
      feeFollowupsStore = Array.from(byId.values()).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      saveFeeFollowupsCache();
    }
    if (Array.isArray(json.installments)) {
      const byId = new Map<string, any>();
      feeInstallmentsStore.forEach((p) => byId.set(String(p.id), p));
      json.installments.forEach((p: any) => {
        if (p?.id) {
          const ex = byId.get(String(p.id));
          if (!ex || String(p.updatedAt || '') > String(ex.updatedAt || '')) {
            byId.set(String(p.id), p);
          }
        }
      });
      feeInstallmentsStore = Array.from(byId.values()).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      saveFeeInstallmentsCache();
    }
    if (Array.isArray(json.targets)) {
      const byId = new Map<string, any>();
      feeRecoveryTargetsStore.forEach((t) => byId.set(String(t.id), t));
      json.targets.forEach((t: any) => {
        if (t?.id) {
          const ex = byId.get(String(t.id));
          if (!ex || String(t.updatedAt || '') > String(ex.updatedAt || '')) {
            byId.set(String(t.id), t);
          }
        }
      });
      feeRecoveryTargetsStore = Array.from(byId.values());
      saveFeeRecoveryTargetsCache();
    }
    if (Array.isArray(json.auditLogs)) {
      const byId = new Map<string, any>();
      feeAuditLogsStore.forEach((a) => byId.set(String(a.id), a));
      json.auditLogs.forEach((a: any) => {
        if (a?.id && !byId.has(String(a.id))) byId.set(String(a.id), a);
      });
      feeAuditLogsStore = Array.from(byId.values()).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      saveFeeAuditLogsCache();
    }
    return true;
  } catch {
    return false;
  }
}

// =========================================================================
// PARENT REVIEWS & MARKETING TESTIMONIALS PERSISTENCE (/api/parent-reviews)
// =========================================================================
const PARENT_REVIEWS_FILE = '/tmp/evs_parent_reviews.json';
let parentReviewsStore: any[] = [];
try {
  if (fs.existsSync(PARENT_REVIEWS_FILE)) {
    const rawRev = fs.readFileSync(PARENT_REVIEWS_FILE, 'utf-8');
    const parsedRev = JSON.parse(rawRev);
    parentReviewsStore = Array.isArray(parsedRev) ? parsedRev : [];
  }
} catch {
  parentReviewsStore = [];
}

function saveParentReviewsCache() {
  try {
    fs.writeFileSync(PARENT_REVIEWS_FILE, JSON.stringify(parentReviewsStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write parent reviews cache file:', e);
  }
}

// =========================================================================
// SCHOOL UPI SETTINGS & ONLINE FEE PAYMENTS QUEUE (/api/upi-settings, /api/upi-payments)
// =========================================================================
const UPI_SETTINGS_FILE = '/tmp/evs_upi_settings.json';
const DEFAULT_UPI_SETTINGS_STORE = {
  upiId: '',
  payeeName: 'E.V.S. Public School',
  bankName: '',
  instructions: 'QR स्कैन या UPI ऐप से भुगतान करने के बाद 12 अंकों का UTR / Reference No नीचे दर्ज करें।',
  staticQrImage: '',
  updatedAt: '',
};
let upiSettingsStore: any = { ...DEFAULT_UPI_SETTINGS_STORE };
try {
  if (fs.existsSync(UPI_SETTINGS_FILE)) {
    const rawUpi = fs.readFileSync(UPI_SETTINGS_FILE, 'utf-8');
    upiSettingsStore = { ...DEFAULT_UPI_SETTINGS_STORE, ...(JSON.parse(rawUpi) || {}) };
  }
} catch {
  upiSettingsStore = { ...DEFAULT_UPI_SETTINGS_STORE };
}

function saveUpiSettingsCache() {
  try {
    fs.writeFileSync(UPI_SETTINGS_FILE, JSON.stringify(upiSettingsStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write UPI settings cache file:', e);
  }
}

const UPI_PAYMENTS_FILE = '/tmp/evs_upi_payments.json';
let upiPaymentsStore: any[] = [];
try {
  if (fs.existsSync(UPI_PAYMENTS_FILE)) {
    const rawPay = fs.readFileSync(UPI_PAYMENTS_FILE, 'utf-8');
    const parsed = JSON.parse(rawPay);
    upiPaymentsStore = Array.isArray(parsed) ? parsed : [];
  }
} catch {
  upiPaymentsStore = [];
}

function saveUpiPaymentsCache() {
  try {
    fs.writeFileSync(UPI_PAYMENTS_FILE, JSON.stringify(upiPaymentsStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write UPI payments cache file:', e);
  }
}

// =========================================================================
// WHATSAPP ALERT LOGS & STAFF MONTHLY PAYROLL SNAPSHOTS
// =========================================================================
const WHATSAPP_LOGS_FILE = '/tmp/evs_whatsapp_logs.json';
let whatsappLogsStore: any[] = [];
try {
  if (fs.existsSync(WHATSAPP_LOGS_FILE)) {
    const rawWa = fs.readFileSync(WHATSAPP_LOGS_FILE, 'utf-8');
    const parsed = JSON.parse(rawWa);
    whatsappLogsStore = Array.isArray(parsed) ? parsed : [];
  }
} catch {
  whatsappLogsStore = [];
}

function saveWhatsappLogsCache() {
  try {
    fs.writeFileSync(WHATSAPP_LOGS_FILE, JSON.stringify(whatsappLogsStore.slice(0, 500), null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write whatsapp logs cache file:', e);
  }
}

const STAFF_PAYROLL_FILE = '/tmp/evs_staff_salary_payroll.json';
let staffPayrollStore: any[] = [];
try {
  if (fs.existsSync(STAFF_PAYROLL_FILE)) {
    const rawPay = fs.readFileSync(STAFF_PAYROLL_FILE, 'utf-8');
    const parsed = JSON.parse(rawPay);
    staffPayrollStore = Array.isArray(parsed) ? parsed : [];
  }
} catch {
  staffPayrollStore = [];
}

function saveStaffPayrollCache() {
  try {
    fs.writeFileSync(STAFF_PAYROLL_FILE, JSON.stringify(staffPayrollStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write staff payroll cache file:', e);
  }
}

// =========================================================================
// EXAM MARKS (QUARTERLY/HALF-YEARLY/ANNUAL) & REPORT CARD META PERSISTENCE
// =========================================================================
const EXAM_MARKS_FILE = '/tmp/evs_exam_marks.json';
let examMarksStore: any[] = [];
try {
  if (fs.existsSync(EXAM_MARKS_FILE)) {
    const rawEm = fs.readFileSync(EXAM_MARKS_FILE, 'utf-8');
    const parsed = JSON.parse(rawEm);
    examMarksStore = Array.isArray(parsed) ? parsed : [];
  }
} catch {
  examMarksStore = [];
}

function saveExamMarksCache() {
  try {
    fs.writeFileSync(EXAM_MARKS_FILE, JSON.stringify(examMarksStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write exam marks cache file:', e);
  }
}

const REPORT_CARD_META_FILE = '/tmp/evs_report_card_meta.json';
let reportCardMetaStore: Record<string, any> = {};
try {
  if (fs.existsSync(REPORT_CARD_META_FILE)) {
    const rawRc = fs.readFileSync(REPORT_CARD_META_FILE, 'utf-8');
    const parsed = JSON.parse(rawRc);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      reportCardMetaStore = parsed;
    }
  }
} catch {
  reportCardMetaStore = {};
}

function saveReportCardMetaCache() {
  try {
    fs.writeFileSync(REPORT_CARD_META_FILE, JSON.stringify(reportCardMetaStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write report card meta cache file:', e);
  }
}

// =========================================================================
// EXAM HALL PASS / ADMIT CARD CONFIGURATION & FEE-OVERRIDE PERSISTENCE
// =========================================================================
const HALL_PASS_CONFIG_FILE = '/tmp/evs_hall_pass_config.json';
const DEFAULT_HALL_PASS_CONFIG = {
  examType: 'Half-Yearly',
  session: '2026-27',
  customExamTitle: '',
  examScheduleLine: 'Exam: 09:30 AM - 12:00 PM (2.5 Hrs)',
  instructionLine: 'Bring Hall Pass, School ID & stationery daily. Report by 08:45 AM.',
  publishedToParent: true,
  backsideFlipMode: 'book_flip',
  datesheetArrivalLine: 'Arrival: 08:45 AM · Exam: 09:30 AM – 12:00 PM',
  datesheetHolidayNote: '24/11 Tue: Guru Nanak Jayanti Holiday · 29/11 Sun: Sunday Off',
  datesheetRows: [] as any[],
  allowedOverrides: {} as Record<string, any>,
  updatedAt: '',
};
let hallPassConfigStore: any = { ...DEFAULT_HALL_PASS_CONFIG };
try {
  if (fs.existsSync(HALL_PASS_CONFIG_FILE)) {
    const rawHp = fs.readFileSync(HALL_PASS_CONFIG_FILE, 'utf-8');
    const parsedHp = JSON.parse(rawHp);
    if (parsedHp && typeof parsedHp === 'object' && !Array.isArray(parsedHp)) {
      hallPassConfigStore = { ...DEFAULT_HALL_PASS_CONFIG, ...parsedHp };
    }
  }
} catch {
  hallPassConfigStore = { ...DEFAULT_HALL_PASS_CONFIG };
}

function saveHallPassConfigCache() {
  try {
    fs.writeFileSync(HALL_PASS_CONFIG_FILE, JSON.stringify(hallPassConfigStore, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Could not write hall pass config cache file:', e);
  }
}

function parseAppsScriptResponse(text: string): { ok: boolean; error?: string } {
  const trimmed = String(text || '').trim();
  if (!trimmed) return { ok: false, error: 'Google Apps Script से खाली जवाब मिला' };
  if (trimmed.startsWith('<')) {
    return { ok: false, error: 'Apps Script ने JSON के बजाय HTML पेज लौटाया (Deployment permissions जांचें)' };
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && (parsed.status === 'error' || parsed.error || parsed.updated === false || parsed.ok === false)) {
      return {
        ok: false,
        error: String(parsed.message || parsed.error || (parsed.updated === false ? 'Google Sheet में पंक्ति अपडेट नहीं हुई (updated: false)' : 'Apps Script error')),
      };
    }
    if (parsed && (parsed.status === 'success' || parsed.success === true || parsed.updated || parsed.created)) {
      return { ok: true };
    }
  } catch {
    // Non-JSON text fallback
  }
  if (trimmed.toLowerCase().includes('success') || trimmed.toLowerCase().includes('updated')) {
    return { ok: true };
  }
  return { ok: false, error: trimmed.slice(0, 180) };
}

function resolveTargetAppsScriptUrl(req?: any): string {
  const fromBody = req?.body?.appsScriptUrl;
  if (typeof fromBody === 'string' && fromBody.trim()) {
    return sanitizeAppsScriptUrl(fromBody);
  }
  const rawHeader = req?.headers?.['x-apps-script-url'];
  if (typeof rawHeader === 'string' && rawHeader.trim()) {
    return sanitizeAppsScriptUrl(rawHeader);
  }
  return currentAppsScriptUrl;
}

async function forwardToGoogleAppsScript(payload: any) {
  try {
    const targetUrl = sanitizeAppsScriptUrl(payload?.appsScriptUrl);

    const basePayload = payload.action ? payload : {
      action: 'updateBusTracking',
      bus_id: payload.busId || payload.bus_id || '121212',
      driver_name: payload.driverName || payload.driver_name || 'Amjad',
      current_location: payload.currentLocationStr || `${payload.latitude}, ${payload.longitude}`,
      last_updated: payload.lastUpdated || getLocalTimestampIST(),
      speed: payload.speed || 0,
      status: payload.status || 'running',
    };
    const formattedPayload = APPS_SCRIPT_SECRET
      ? { ...basePayload, api_secret: APPS_SCRIPT_SECRET }
      : basePayload;

    // Phase C Primary: Persist all Phase 3 module mutations directly to Supabase app_module_records FIRST
    if (isSupabasePrimaryEnabled() && formattedPayload.action) {
      await writePhase3ActionToSupabase(String(formattedPayload.action), formattedPayload).catch(() => {});
    }

    // For updateBusTracking, Google Apps Script doGet is proven 100% reliable and follows redirects cleanly
    if (formattedPayload.action === 'updateBusTracking') {
      try {
        const getUrl = attachSecretToGasUrl(
          `${targetUrl}?action=updateBusTracking&bus_id=${encodeURIComponent(formattedPayload.bus_id)}&driver_name=${encodeURIComponent(formattedPayload.driver_name)}&current_location=${encodeURIComponent(formattedPayload.current_location)}`
        );
        const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(10000) });
        const gText = await gRes.text();
        if (gText.includes('success') || gText.includes('updated')) {
          return { ok: true, response: gText };
        }
      } catch (err: any) {
        console.warn('GET updateBusTracking error:', err);
      }
    }

    // 1. Try POST to Google Apps Script for other actions
    let lastPostStatus = 0;
    let lastPostText = '';
    let postCheck: { ok: boolean; error?: string } = { ok: false };
    try {
      const gasPostTimeoutMs = formattedPayload.action === 'saveAcademicsConfig' ? 38000 : 25000;
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(formattedPayload),
        redirect: 'follow',
        signal: AbortSignal.timeout(gasPostTimeoutMs),
      });
      lastPostStatus = res.status;
      lastPostText = await res.text();
      postCheck = parseAppsScriptResponse(lastPostText);
      if (res.ok && postCheck.ok) {
        return { ok: true, response: lastPostText };
      }
    } catch (postErr: any) {
      postCheck = { ok: false, error: postErr?.message || 'POST timeout/error' };
    }

    if (formattedPayload.action === 'addHomework') {
      try {
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=addHomework&homework_id=${encodeURIComponent(formattedPayload.homework_id || '')}&date=${encodeURIComponent(formattedPayload.date || '')}&class_name=${encodeURIComponent(formattedPayload.class_name || formattedPayload.class || '')}&subject=${encodeURIComponent(formattedPayload.subject || '')}&detail=${encodeURIComponent(formattedPayload.detail || formattedPayload.Homework_Detail || '')}&teacher=${encodeURIComponent(formattedPayload.teacher || '')}`);
        const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(8000) });
        const gText = await gRes.text();
        const gCheck = parseAppsScriptResponse(gText);
        if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
      } catch {}
    } else if (formattedPayload.action === 'updateHomeworkTracker') {
      try {
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=updateHomeworkTracker&record_id=${encodeURIComponent(formattedPayload.record_id || formattedPayload.id || '')}&student_id=${encodeURIComponent(formattedPayload.student_id || '')}&date=${encodeURIComponent(formattedPayload.date || '')}&class=${encodeURIComponent(formattedPayload.class || '')}&subject=${encodeURIComponent(formattedPayload.subject || '')}&status=${encodeURIComponent(formattedPayload.status || '')}`);
        const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(8000) });
        const gText = await gRes.text();
        const gCheck = parseAppsScriptResponse(gText);
        if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
      } catch {}
    } else if (formattedPayload.action === 'addBehavior') {
      try {
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=addBehavior&behavior_id=${encodeURIComponent(formattedPayload.behavior_id || '')}&student_id=${encodeURIComponent(formattedPayload.student_id || '')}&date=${encodeURIComponent(formattedPayload.date || '')}&class=${encodeURIComponent(formattedPayload.class || '')}&is_present=${encodeURIComponent(formattedPayload.is_present || 'Present')}&is_bathed=${encodeURIComponent(formattedPayload.is_bathed || 'Yes')}&nails_clean=${encodeURIComponent(formattedPayload.nails_clean || 'Yes')}&uniform_clean=${encodeURIComponent(formattedPayload.uniform_clean || 'Yes')}&discipline=${encodeURIComponent(formattedPayload.discipline || 'Good')}&good_manners=${encodeURIComponent(formattedPayload.good_manners || '')}&remark=${encodeURIComponent(formattedPayload.remark || '')}`);
        const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(8000) });
        const gText = await gRes.text();
        const gCheck = parseAppsScriptResponse(gText);
        if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
      } catch {}
    } else if (formattedPayload.action === 'saveRouteStops') {
      try {
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveRouteStops&route_id=${encodeURIComponent(formattedPayload.route_id || 'route-1')}&routeId=${encodeURIComponent(formattedPayload.route_id || 'route-1')}&stops=${encodeURIComponent(typeof formattedPayload.stops === 'string' ? formattedPayload.stops : JSON.stringify(formattedPayload.stops || []))}`);
        const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(8000) });
        const gText = await gRes.text();
        const gCheck = parseAppsScriptResponse(gText);
        if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
      } catch {}
    } else if (formattedPayload.action === 'saveTeacherPerformance') {
      try {
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveTeacherPerformance&record=${encodeURIComponent(typeof formattedPayload.record === 'string' ? formattedPayload.record : JSON.stringify(formattedPayload))}`);
        const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(8000) });
        const gText = await gRes.text();
        const gCheck = parseAppsScriptResponse(gText);
        if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
      } catch {}
    } else if (formattedPayload.action === 'saveSyllabusTopic') {
      try {
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveSyllabusTopic&topic=${encodeURIComponent(typeof formattedPayload.topic === 'string' ? formattedPayload.topic : JSON.stringify(formattedPayload))}`);
        const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(8000) });
        const gText = await gRes.text();
        const gCheck = parseAppsScriptResponse(gText);
        if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
      } catch {}
    } else if (formattedPayload.action === 'saveSchoolHoliday') {
      try {
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveSchoolHoliday&holiday=${encodeURIComponent(typeof formattedPayload.holiday === 'string' ? formattedPayload.holiday : JSON.stringify(formattedPayload))}`);
        const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(8000) });
        const gText = await gRes.text();
        const gCheck = parseAppsScriptResponse(gText);
        if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
      } catch {}
    } else if (formattedPayload.action === 'saveWeeklyTest') {
      try {
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveWeeklyTest&record=${encodeURIComponent(typeof formattedPayload.record === 'string' ? formattedPayload.record : JSON.stringify(formattedPayload))}`);
        const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(8000) });
        const gText = await gRes.text();
        const gCheck = parseAppsScriptResponse(gText);
        if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
      } catch {}
    } else if (
      formattedPayload.action === 'deleteSyllabusTopic' ||
      formattedPayload.action === 'deleteSchoolHoliday' ||
      formattedPayload.action === 'deleteWeeklyTest' ||
      formattedPayload.action === 'deleteExamMark'
    ) {
      try {
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=${encodeURIComponent(formattedPayload.action)}&id=${encodeURIComponent(formattedPayload.id || '')}`);
        const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(12000) });
        const gText = await gRes.text();
        const gCheck = parseAppsScriptResponse(gText);
        if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
      } catch {}
    } else if (formattedPayload.action === 'saveReportCardMeta') {
      try {
        const metaStr = typeof formattedPayload.meta === 'string' ? formattedPayload.meta : JSON.stringify(formattedPayload.meta || formattedPayload);
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveReportCardMeta&meta=${encodeURIComponent(metaStr)}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'saveExamMarksBatch') {
      try {
        const recStr = typeof formattedPayload.records === 'string' ? formattedPayload.records : JSON.stringify(formattedPayload.records || []);
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveExamMarksBatch&records=${encodeURIComponent(recStr)}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'saveHallPassConfig') {
      try {
        const cfgStr = typeof formattedPayload.config === 'string' ? formattedPayload.config : JSON.stringify(formattedPayload.config || formattedPayload);
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveHallPassConfig&config=${encodeURIComponent(cfgStr)}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'saveAcademicsConfig') {
      try {
        const cfgStr = typeof formattedPayload.config === 'string' ? formattedPayload.config : JSON.stringify(formattedPayload.config || formattedPayload);
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveAcademicsConfig&config=${encodeURIComponent(cfgStr)}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'submitTeacherAssignment') {
      try {
        const params = new URLSearchParams({
          action: 'submitTeacherAssignment',
          assignmentId: String(formattedPayload.assignmentId || ''),
          teacherId: String(formattedPayload.teacherId || ''),
          teacherName: String(formattedPayload.teacherName || ''),
          note: String(formattedPayload.note || ''),
          submittedAt: String(formattedPayload.submittedAt || ''),
        });
        if (formattedPayload.assignmentMeta) {
          params.set(
            'assignmentMeta',
            typeof formattedPayload.assignmentMeta === 'string'
              ? formattedPayload.assignmentMeta
              : JSON.stringify(formattedPayload.assignmentMeta)
          );
        }
        const getUrl = attachSecretToGasUrl(`${targetUrl}?${params.toString()}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'saveTeacherPeriodProposals') {
      try {
        const propStr = typeof formattedPayload.proposals === 'string'
          ? formattedPayload.proposals
          : JSON.stringify(formattedPayload.proposals || []);
        const params = new URLSearchParams({
          action: 'saveTeacherPeriodProposals',
          sessionId: String(formattedPayload.sessionId || '2026-27'),
          teacherId: String(formattedPayload.teacherId || ''),
          teacherName: String(formattedPayload.teacherName || ''),
          proposals: propStr,
        });
        const getUrl = attachSecretToGasUrl(`${targetUrl}?${params.toString()}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'saveFeeWaiver') {
      try {
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveFeeWaiver&studentId=${encodeURIComponent(formattedPayload.studentId || '')}&isFree=${encodeURIComponent(String(Boolean(formattedPayload.isFree)))}&reason=${encodeURIComponent(formattedPayload.reason || '')}&monthlyDiscount=${encodeURIComponent(String(Math.max(0, Math.round(Number(formattedPayload.monthlyDiscount) || 0))))}&updatedAt=${encodeURIComponent(String(formattedPayload.updatedAt || Date.now()))}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'saveFeeWaiversBatch') {
      try {
        const entStr = typeof formattedPayload.entries === 'string' ? formattedPayload.entries : JSON.stringify(formattedPayload.entries || {});
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveFeeWaiversBatch&entries=${encodeURIComponent(entStr)}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'saveParentReview') {
      try {
        const revStr = typeof formattedPayload.review === 'string' ? formattedPayload.review : JSON.stringify(formattedPayload.review || formattedPayload);
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveParentReview&review=${encodeURIComponent(revStr)}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'updateParentReviewStatus') {
      try {
        const params = new URLSearchParams({
          action: 'updateParentReviewStatus',
          reviewId: String(formattedPayload.reviewId || formattedPayload.id || ''),
        });
        if (formattedPayload.status !== undefined) params.set('status', String(formattedPayload.status));
        if (formattedPayload.featured !== undefined) params.set('featured', String(formattedPayload.featured));
        if (formattedPayload.marketingConsent !== undefined) params.set('marketingConsent', String(formattedPayload.marketingConsent));
        const getUrl = attachSecretToGasUrl(`${targetUrl}?${params.toString()}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'deleteParentReview') {
      try {
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=deleteParentReview&id=${encodeURIComponent(String(formattedPayload.reviewId || formattedPayload.id || ''))}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'saveExamSeatingDraft') {
      try {
        const draftStr =
          typeof formattedPayload.draftConfig === 'string'
            ? formattedPayload.draftConfig
            : JSON.stringify(formattedPayload.draftConfig || {});
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveExamSeatingDraft&draftConfig=${encodeURIComponent(draftStr)}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'saveReportCardAccess') {
      try {
        const accStr =
          typeof formattedPayload.accessConfig === 'string'
            ? formattedPayload.accessConfig
            : JSON.stringify(formattedPayload.accessConfig || {});
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveReportCardAccess&accessConfig=${encodeURIComponent(accStr)}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'saveReportCardDraft') {
      try {
        const drStr =
          typeof formattedPayload.draft === 'string'
            ? formattedPayload.draft
            : JSON.stringify(formattedPayload.draft || {});
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveReportCardDraft&draft=${encodeURIComponent(drStr)}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'assignTeacherClass' || formattedPayload.action === 'updateUserClass') {
      try {
        const params = new URLSearchParams({
          action: 'assignTeacherClass',
          user_id: String(formattedPayload.user_id || formattedPayload.userId || ''),
          assigned_class: String(formattedPayload.assigned_class ?? formattedPayload.assignedClass ?? ''),
        });
        if (formattedPayload.name || formattedPayload.user_name) {
          params.set('name', String(formattedPayload.name || formattedPayload.user_name));
        }
        if (formattedPayload.username) {
          params.set('username', String(formattedPayload.username));
        }
        const getUrl = attachSecretToGasUrl(`${targetUrl}?${params.toString()}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'saveFeePromise') {
      try {
        const pStr =
          typeof formattedPayload.promise === 'string'
            ? formattedPayload.promise
            : JSON.stringify(formattedPayload.promise || {});
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=saveFeePromise&promise=${encodeURIComponent(pStr)}`);
        if (getUrl.length < 7500) {
          const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
          const gText = await gRes.text();
          const gCheck = parseAppsScriptResponse(gText);
          if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
        }
      } catch {}
    } else if (formattedPayload.action === 'updateFeePromiseStatus') {
      try {
        const params = new URLSearchParams({
          action: 'updateFeePromiseStatus',
          id: String(formattedPayload.id || ''),
          status: String(formattedPayload.status || 'Fulfilled'),
        });
        if (formattedPayload.notes !== undefined) {
          params.set('notes', String(formattedPayload.notes));
        }
        const getUrl = attachSecretToGasUrl(`${targetUrl}?${params.toString()}`);
        const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
        const gText = await gRes.text();
        const gCheck = parseAppsScriptResponse(gText);
        if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
      } catch {}
    } else if (formattedPayload.action === 'deleteFeePromise') {
      try {
        const getUrl = attachSecretToGasUrl(`${targetUrl}?action=deleteFeePromise&id=${encodeURIComponent(String(formattedPayload.id || ''))}`);
        const gRes = await fetch(getUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
        const gText = await gRes.text();
        const gCheck = parseAppsScriptResponse(gText);
        if (gRes.ok && gCheck.ok) return { ok: true, response: gText };
      } catch {}
    }

    return { ok: false, error: postCheck.error || `HTTP ${lastPostStatus || 500}`, response: lastPostText };
  } catch (err: any) {
    return { ok: false, error: err.message };
  }
}

// =========================================================================
// 2-WAY GOOGLE SHEET READ SYNC FOR TEACHER PERFORMANCE, SYLLABUS, HOLIDAYS & HALL PASS
// =========================================================================
let lastTpSheetSync = 0;
let lastSyllabusSheetSync = 0;
let lastHolidaySheetSync = 0;
let lastWeeklyTestSheetSync = 0;
let lastHallPassSheetSync = 0;
let lastAcademicsSheetSync = 0;
let lastFeePromisesSheetSync = 0;
let lastSkillTagsSheetSync = 0;

const SERVER_SPREADSHEET_ID = '1AHQowKTK_xrPHTzH85nR3Hm3PsL6J5F7_KTZ7QytERU';
const SERVER_DATESHEET_COLS = ['Play', 'M1', 'M2', 'M3', 'Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5', 'Class 6 & 7', 'Class 8'];

function matchServerDatesheetHeader(rawHeader: string): string | null {
  const norm = String(rawHeader || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const compact = norm.replace(/[^a-z0-9&]/g, '');
  if (!norm) return null;
  if (norm === 'date' || compact === 'examdate') return 'date';
  if (norm === 'day') return 'day';
  if (norm === 'play' || compact === 'playgroup' || compact === 'playclass') return 'Play';
  if (norm === 'm1' || norm === 'nursery' || compact === 'nurserym1') return 'M1';
  if (norm === 'm2' || norm === 'lkg' || compact === 'lkgm2') return 'M2';
  if (norm === 'm3' || norm === 'ukg' || compact === 'ukgm3') return 'M3';
  if (compact === 'class1' || norm === '1st' || norm === '1') return 'Class 1';
  if (compact === 'class2' || norm === '2nd' || norm === '2') return 'Class 2';
  if (compact === 'class3' || norm === '3rd' || norm === '3') return 'Class 3';
  if (compact === 'class4' || norm === '4th' || norm === '4') return 'Class 4';
  if (compact === 'class5' || norm === '5th' || norm === '5') return 'Class 5';
  if (compact === 'class6&7' || compact === 'class67' || compact === '6&7' || compact === '6th&7th' || compact === 'class6' || compact === 'class7' || norm === '7th' || norm === '7') {
    return 'Class 6 & 7';
  }
  if (compact === 'class8' || norm === '8th' || norm === '8') return 'Class 8';
  return null;
}

function formatServerGvizCell(cell: any, isDateCol: boolean): string {
  if (!cell) return '';
  if (cell.f && String(cell.f).trim()) return String(cell.f).trim();
  const v = cell.v;
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') {
    const gDate = v.match(/^Date\((\d+),(\d+),(\d+)/);
    if (gDate && isDateCol) {
      return `${gDate[3].padStart(2, '0')}/${String(Number(gDate[2]) + 1).padStart(2, '0')}/${gDate[1]}`;
    }
    return v.trim();
  }
  return String(v).trim();
}

async function fetchExamDatesheetGvizServer(): Promise<any[] | null> {
  for (const tab of ['Exam_Datesheet', 'Exam Datesheet', 'Datesheet']) {
    try {
      const gvizUrl = `https://docs.google.com/spreadsheets/d/${SERVER_SPREADSHEET_ID}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(tab)}&_t=${Date.now()}`;
      const res = await fetch(gvizUrl, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const text = await res.text();
      const m = text.match(/setResponse\(([\s\S]*)\);?\s*$/);
      if (!m) continue;
      const json: any = JSON.parse(m[1]);
      const cols = Array.isArray(json?.table?.cols) ? json.table.cols : [];
      const rows = Array.isArray(json?.table?.rows) ? json.table.rows : [];
      if (rows.length === 0) continue;

      const hasColLabels = cols.some((c: any) => String(c?.label || '').trim().length > 0);
      const rawHeaders: string[] = hasColLabels
        ? cols.map((c: any) => String(c?.label || '').trim())
        : (rows[0]?.c || []).map((c: any) => formatServerGvizCell(c, false));
      const dataRows = hasColLabels ? rows : rows.slice(1);

      const mappedCols = rawHeaders.map((h) => matchServerDatesheetHeader(h));
      const dateIdx = mappedCols.indexOf('date');
      const hasClassCol = mappedCols.some((c) => c && c !== 'date' && c !== 'day');
      if (dateIdx === -1 || !hasClassCol) continue;

      const parsedRows: any[] = [];
      for (const r of dataRows) {
        const cells = Array.isArray(r?.c) ? r.c : [];
        let dateVal = '';
        let dayVal = '';
        const subjects: Record<string, string> = {};
        SERVER_DATESHEET_COLS.forEach((col) => { subjects[col] = ''; });
        let hasContent = false;
        mappedCols.forEach((target, idx) => {
          if (!target) return;
          const cellText = formatServerGvizCell(cells[idx], target === 'date');
          if (target === 'date') dateVal = cellText;
          else if (target === 'day') dayVal = cellText;
          else {
            subjects[target] = cellText;
            if (cellText) hasContent = true;
          }
        });
        if (!subjects['Play'] && subjects['M1']) subjects['Play'] = subjects['M1'];
        if (dateVal || dayVal || hasContent) {
          parsedRows.push({ date: dateVal, day: dayVal, subjects });
        }
      }
      if (parsedRows.length > 0) return parsedRows;
    } catch {}
  }
  return null;
}

async function syncHallPassConfigFromGoogleSheet(force = false, overrideUrl?: string): Promise<boolean> {
  const now = Date.now();
  if (!force && now - lastHallPassSheetSync < 25000) return false;
  lastHallPassSheetSync = now;
  try {
    const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
    const url = attachSecretToGasUrl(`${baseUrl}?action=getHallPassConfig&_t=${now}`);
    const [cfgResult, gvizRows] = await Promise.all([
      fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(9000) })
        .then(async (res) => {
          if (!res.ok) return null;
          const text = await res.text();
          if (!text || text.trim().startsWith('<')) return null;
          const json: any = JSON.parse(text);
          return json && json.status !== 'error' && json.config && typeof json.config === 'object' ? json.config : null;
        })
        .catch(() => null),
      fetchExamDatesheetGvizServer().catch(() => null),
    ]);

    if (!cfgResult && (!gvizRows || gvizRows.length === 0)) {
      return false;
    }

    const sc = cfgResult || {};
    const resolvedRows =
      Array.isArray(gvizRows) && gvizRows.length > 0
        ? gvizRows
        : Array.isArray(sc.datesheetRows) && sc.datesheetRows.length > 0
        ? sc.datesheetRows
        : hallPassConfigStore.datesheetRows;

    hallPassConfigStore = {
      ...DEFAULT_HALL_PASS_CONFIG,
      ...hallPassConfigStore,
      examType: sc.examType || hallPassConfigStore.examType,
      session: sc.session || hallPassConfigStore.session,
      customExamTitle: sc.customExamTitle !== undefined ? String(sc.customExamTitle) : hallPassConfigStore.customExamTitle,
      examScheduleLine: sc.examScheduleLine || hallPassConfigStore.examScheduleLine,
      instructionLine: sc.instructionLine || hallPassConfigStore.instructionLine,
      publishedToParent: sc.publishedToParent !== undefined ? Boolean(sc.publishedToParent) : hallPassConfigStore.publishedToParent,
      backsideFlipMode: sc.backsideFlipMode === 'row_flip' ? 'row_flip' : (sc.backsideFlipMode === 'book_flip' ? 'book_flip' : hallPassConfigStore.backsideFlipMode),
      datesheetArrivalLine: sc.datesheetArrivalLine || hallPassConfigStore.datesheetArrivalLine,
      datesheetHolidayNote: sc.datesheetHolidayNote || hallPassConfigStore.datesheetHolidayNote,
      datesheetRows: resolvedRows,
      allowedOverrides:
        sc.allowedOverrides && typeof sc.allowedOverrides === 'object' && !Array.isArray(sc.allowedOverrides)
          ? sc.allowedOverrides
          : hallPassConfigStore.allowedOverrides || {},
      updatedAt: sc.updatedAt || hallPassConfigStore.updatedAt || '',
    };
    saveHallPassConfigCache();
    return true;
  } catch {
    return false;
  }
}

let lastFeeWaiversSheetSync = 0;

async function syncFeeWaiversFromGoogleSheet(force = false, overrideUrl?: string): Promise<boolean> {
  const now = Date.now();
  if (!force && now - lastFeeWaiversSheetSync < 25000) return false;
  lastFeeWaiversSheetSync = now;
  try {
    const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
    const url = attachSecretToGasUrl(`${baseUrl}?action=getFeeWaivers&_t=${now}`);
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(9000) });
    if (!res.ok) return false;
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) return false;
    const json: any = JSON.parse(text);
    if (!json || json.status === 'error' || !json.waivers || typeof json.waivers !== 'object') {
      return false;
    }

    let changed = false;
    for (const [rawId, val] of Object.entries(json.waivers as Record<string, any>)) {
      const sId = String(rawId || '').trim().toLowerCase();
      if (!sId || !val || typeof val !== 'object') continue;
      const incomingTs = Number(val.updatedAt) || 0;
      const existing = feeWaiversStore[sId];
      if (!existing || (incomingTs > 0 && incomingTs >= (Number(existing.updatedAt) || 0))) {
        const nextEntry = {
          isFree: Boolean(val.isFree),
          reason: String(val.reason || ''),
          monthlyDiscount: Math.max(0, Math.round(Number(val.monthlyDiscount) || 0)),
          updatedAt: incomingTs || Date.now(),
        };
        if (
          !existing ||
          existing.isFree !== nextEntry.isFree ||
          existing.reason !== nextEntry.reason ||
          (Number(existing.monthlyDiscount) || 0) !== nextEntry.monthlyDiscount ||
          incomingTs > (Number(existing.updatedAt) || 0)
        ) {
          feeWaiversStore[sId] = nextEntry;
          changed = true;
        }
      }
    }
    if (changed) {
      saveFeeWaiversCache();
    }
    return true;
  } catch {
    return false;
  }
}

let lastParentReviewsSheetSync = 0;

async function syncParentReviewsFromGoogleSheet(force = false, overrideUrl?: string): Promise<boolean> {
  const now = Date.now();
  if (!force && now - lastParentReviewsSheetSync < 25000) return false;
  lastParentReviewsSheetSync = now;
  try {
    const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
    const url = attachSecretToGasUrl(`${baseUrl}?action=getParentReviews&_t=${now}`);
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(9000) });
    if (!res.ok) return false;
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) return false;
    const json: any = JSON.parse(text);
    if (!json || json.status === 'error' || !Array.isArray(json.reviews)) {
      return false;
    }

    const parsed: any[] = json.reviews.map((r: any) => ({
      id: String(r.id || '').trim(),
      studentId: String(r.studentId || '').trim(),
      studentName: String(r.studentName || '').trim(),
      className: String(r.className || '').trim(),
      parentName: String(r.parentName || '').trim(),
      fatherName: String(r.fatherName || '').trim(),
      parentMobile: String(r.parentMobile || '').trim(),
      rating: Math.min(5, Math.max(1, Number(r.rating || 5))),
      category: String(r.category || 'संपूर्ण अनुभव').trim(),
      reviewText: String(r.reviewText || '').trim(),
      photoUrl: String(r.photoUrl || ''),
      marketingConsent: Boolean(r.marketingConsent),
      status: r.status === 'approved' || r.status === 'hidden' ? r.status : 'pending',
      featured: Boolean(r.featured),
      source: String(r.source || 'parent_portal'),
      createdAt: String(r.createdAt || getLocalTimestampIST()),
      updatedAt: String(r.updatedAt || r.createdAt || getLocalTimestampIST()),
      surveyAnswers: Array.isArray(r.surveyAnswers) ? r.surveyAnswers : [],
      yesCount: r.yesCount !== undefined ? Number(r.yesCount) : undefined,
      totalQuestions: r.totalQuestions !== undefined ? Number(r.totalQuestions) : undefined,
      satisfactionPct: r.satisfactionPct !== undefined ? Number(r.satisfactionPct) : undefined,
      _sheetSynced: true,
    })).filter((r: any) => r.id && r.reviewText);

    const existingMap = new Map(parentReviewsStore.map((x) => [String(x.id).toLowerCase(), x]));
    const sheetIds = new Set(parsed.map((p) => String(p.id).toLowerCase()));

    const mergedFromSheet = parsed.map((sh) => {
      const loc = existingMap.get(String(sh.id).toLowerCase());
      if (loc && loc.updatedAt && sh.updatedAt) {
        const locMs = Date.parse(String(loc.updatedAt)) || 0;
        const shMs = Date.parse(String(sh.updatedAt)) || 0;
        if (locMs > shMs + 1000) {
          return loc;
        }
      }
      return {
        ...sh,
        photoUrl: sh.photoUrl || loc?.photoUrl || '',
      };
    });

    const localPending = parentReviewsStore.filter(
      (loc) =>
        !sheetIds.has(String(loc.id).toLowerCase()) &&
        (loc._sheetSynced !== true || (loc.createdAt && Date.now() - (Date.parse(String(loc.createdAt)) || 0) < 45000))
    );

    parentReviewsStore = [...localPending, ...mergedFromSheet].sort((a, b) => {
      const tA = Date.parse(String(a.createdAt || '')) || 0;
      const tB = Date.parse(String(b.createdAt || '')) || 0;
      return tB - tA;
    });
    saveParentReviewsCache();
    return true;
  } catch {
    return false;
  }
}

function normalizeSheetMonth(val: any): string {
  if (!val) return '';
  const str = String(val).trim();
  if (/^\d{4}-\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 7);
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }
  return str;
}

function normalizeSheetDate(val: any): string {
  if (!val) return '';
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return str.slice(0, 10);
}

async function syncTeacherPerformanceFromSheet(force = false, overrideUrl?: string): Promise<boolean> {
  const now = Date.now();
  if (!force && now - lastTpSheetSync < 2500) return false;
  lastTpSheetSync = now;
  try {
    const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
    const url = attachSecretToGasUrl(`${baseUrl}?action=getTeacherPerformance&_t=${now}`);
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(9000) });
    if (!res.ok) return false;
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) return false;
    const json: any = JSON.parse(text);
    if (json?.status === 'error') return false;

    const rawRows: any[] = Array.isArray(json)
      ? json
      : Array.isArray(json?.records)
      ? json.records
      : Array.isArray(json?.data)
      ? json.data
      : [];

    const parsed: any[] = [];
    // Support both 2D array (header + rows) and array of objects
    if (rawRows.length > 0 && Array.isArray(rawRows[0])) {
      for (let i = 1; i < rawRows.length; i++) {
        const r = rawRows[i];
        if (!r || (!r[0] && !r[1])) continue;
        const syllabusScore = Number(r[6] || 0);
        const testScore = Number(r[7] || 0);
        const attScore = Number(r[8] || 0);
        const hwScore = Number(r[9] || 0);
        const puncScore = Number(r[10] || 0);
        const totalScore = Number(r[11] || (syllabusScore + testScore + attScore + hwScore + puncScore));
        const monthStr = normalizeSheetMonth(r[4]) || '2026-09';
        parsed.push({
          id: String(r[0] || `tp_${monthStr}_${r[1] || i}`).trim(),
          teacher_id: String(r[1] || '').trim(),
          teacher_name: String(r[2] || '').trim(),
          assigned_class: String(r[3] || '').trim(),
          month: monthStr,
          academic_year: String(r[5] || '2026-2027').trim(),
          syllabus_progress_score: syllabusScore,
          student_test_score: testScore,
          attendance_logging_score: attScore,
          homework_evaluation_score: hwScore,
          punctuality_discipline_score: puncScore,
          monthly_total_score: Math.round(totalScore * 10) / 10,
          grade: String(r[12] || (totalScore >= 90 ? 'A+' : totalScore >= 80 ? 'A' : totalScore >= 70 ? 'B' : totalScore >= 60 ? 'C' : 'D')).trim(),
          evaluated_by: String(r[13] || 'Principal / Manager').trim(),
          remarks: String(r[14] || '').trim(),
          evaluation_date: normalizeSheetDate(r[15]) || getLocalDateIST(),
          timestamp: r[15] ? String(r[15]) : getLocalTimestampIST(),
          _sheetSynced: true,
        });
      }
    } else {
      for (const obj of rawRows) {
        if (!obj || (!obj.teacher_id && !obj.Teacher_ID)) continue;
        const syllabusScore = Number(obj.syllabus_progress_score ?? obj.Syllabus_Score_30 ?? 0);
        const testScore = Number(obj.student_test_score ?? obj.Test_Score_25 ?? 0);
        const attScore = Number(obj.attendance_logging_score ?? obj.Attendance_Score_15 ?? 0);
        const hwScore = Number(obj.homework_evaluation_score ?? obj.Homework_Score_15 ?? 0);
        const puncScore = Number(obj.punctuality_discipline_score ?? obj.Punctuality_Score_15 ?? 0);
        const totalScore = Number(obj.monthly_total_score ?? obj.Total_Score_100 ?? (syllabusScore + testScore + attScore + hwScore + puncScore));
        const monthStr = normalizeSheetMonth(obj.month ?? obj.Month) || '2026-09';
        const teacherId = String(obj.teacher_id ?? obj.Teacher_ID ?? '').trim();
        parsed.push({
          id: String(obj.id ?? obj.Record_ID ?? `tp_${monthStr}_${teacherId}`).trim(),
          teacher_id: teacherId,
          teacher_name: String(obj.teacher_name ?? obj.Teacher_Name ?? '').trim(),
          assigned_class: String(obj.assigned_class ?? obj.Assigned_Class ?? '').trim(),
          subject: String(obj.subject ?? obj.Subject ?? '').trim(),
          month: monthStr,
          academic_year: String(obj.academic_year ?? obj.Academic_Year ?? '2026-2027').trim(),
          syllabus_progress_score: syllabusScore,
          student_test_score: testScore,
          attendance_logging_score: attScore,
          homework_evaluation_score: hwScore,
          punctuality_discipline_score: puncScore,
          monthly_total_score: Math.round(totalScore * 10) / 10,
          grade: String(obj.grade ?? obj.Grade ?? (totalScore >= 90 ? 'A+' : totalScore >= 80 ? 'A' : totalScore >= 70 ? 'B' : totalScore >= 60 ? 'C' : 'D')).trim(),
          evaluated_by: String(obj.evaluated_by ?? obj.Evaluated_By ?? 'Principal / Manager').trim(),
          remarks: String(obj.remarks ?? obj.Remarks ?? '').trim(),
          evaluation_date: normalizeSheetDate(obj.evaluation_date ?? obj.Timestamp) || getLocalDateIST(),
          timestamp: String(obj.timestamp ?? obj.Timestamp ?? getLocalTimestampIST()),
          _sheetSynced: true,
        });
      }
    }

    const sheetKeys = new Set(parsed.map((p) => `${p.teacher_id}_${p.month}`));
    const sheetIds = new Set(parsed.map((p) => p.id));
    const localPending = teacherPerformanceStore.filter(
      (loc) =>
        !sheetIds.has(loc.id) &&
        !sheetKeys.has(`${loc.teacher_id}_${loc.month}`) &&
        (loc._sheetSynced !== true || (loc.timestamp && Date.now() - new Date(loc.timestamp).getTime() < 45000))
    );
    teacherPerformanceStore = [...localPending, ...parsed];
    saveTeacherPerformanceCache();
    return true;
  } catch {
    return false;
  }
}

async function syncSyllabusTrackerFromSheet(force = false, overrideUrl?: string): Promise<boolean> {
  const now = Date.now();
  if (!force && now - lastSyllabusSheetSync < 2500) return false;
  lastSyllabusSheetSync = now;
  try {
    const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
    const url = attachSecretToGasUrl(`${baseUrl}?action=getSyllabusTracker&_t=${now}`);
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(9000) });
    if (!res.ok) return false;
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) return false;
    const json: any = JSON.parse(text);
    if (json?.status === 'error') return false;

    const rawRows: any[] = Array.isArray(json)
      ? json
      : Array.isArray(json?.topics)
      ? json.topics
      : Array.isArray(json?.records)
      ? json.records
      : [];

    const parsed: any[] = [];
    if (rawRows.length > 0 && Array.isArray(rawRows[0])) {
      for (let i = 1; i < rawRows.length; i++) {
        const r = rawRows[i];
        if (!r || (!r[0] && !r[8] && !r[9])) continue;
        const monthStr = normalizeSheetMonth(r[5]) || '2026-09';
        const weekNum = Number(r[6] || 1);
        const rawStatus = String(r[13] || 'Pending').trim();
        const status = rawStatus === 'Completed' || rawStatus === 'In_Progress' ? rawStatus : 'Pending';
        parsed.push({
          id: String(r[0] || `syl_${monthStr}_${r[1] || i}`).trim(),
          teacher_id: String(r[1] || '').trim(),
          teacher_name: String(r[2] || '').trim(),
          class_name: String(r[3] || '').trim(),
          subject: String(r[4] || '').trim(),
          month: monthStr,
          week_number: weekNum,
          week_label: String(r[7] || `सप्ताह ${weekNum}`).trim(),
          chapter_title: String(r[8] || '').trim(),
          topic_description: String(r[9] || '').trim(),
          planned_date: normalizeSheetDate(r[10]) || getLocalDateIST(),
          target_completion_date: normalizeSheetDate(r[11]) || getLocalDateIST(),
          completed_date: normalizeSheetDate(r[12]) || undefined,
          status,
          timestamp: r[14] ? String(r[14]) : getLocalTimestampIST(),
          _sheetSynced: true,
        });
      }
    } else {
      for (const obj of rawRows) {
        if (!obj || (!obj.topic_description && !obj.Topic_Description && !obj.chapter_title && !obj.Chapter_Title)) continue;
        const monthStr = normalizeSheetMonth(obj.month ?? obj.Month) || '2026-09';
        const weekNum = Number(obj.week_number ?? obj.Week_Number ?? 1);
        const rawStatus = String(obj.status ?? obj.Status ?? 'Pending').trim();
        const status = rawStatus === 'Completed' || rawStatus === 'In_Progress' ? rawStatus : 'Pending';
        parsed.push({
          id: String(obj.id ?? obj.Topic_ID ?? `syl_${monthStr}_${obj.teacher_id || 't'}`).trim(),
          teacher_id: String(obj.teacher_id ?? obj.Teacher_ID ?? '').trim(),
          teacher_name: String(obj.teacher_name ?? obj.Teacher_Name ?? '').trim(),
          class_name: String(obj.class_name ?? obj.Class_Name ?? '').trim(),
          subject: String(obj.subject ?? obj.Subject ?? '').trim(),
          month: monthStr,
          week_number: weekNum,
          week_label: String(obj.week_label ?? obj.Week_Label ?? `सप्ताह ${weekNum}`).trim(),
          chapter_title: String(obj.chapter_title ?? obj.Chapter_Title ?? '').trim(),
          topic_description: String(obj.topic_description ?? obj.Topic_Description ?? '').trim(),
          planned_date: normalizeSheetDate(obj.planned_date ?? obj.Planned_Date) || getLocalDateIST(),
          target_completion_date: normalizeSheetDate(obj.target_completion_date ?? obj.Target_Completion_Date) || getLocalDateIST(),
          completed_date: normalizeSheetDate(obj.completed_date ?? obj.Completed_Date) || undefined,
          status,
          timestamp: String(obj.timestamp ?? obj.Timestamp ?? getLocalTimestampIST()),
          _sheetSynced: true,
        });
      }
    }

    const sheetIds = new Set(parsed.map((p) => p.id));
    const localPending = syllabusTrackerStore.filter(
      (loc) =>
        !sheetIds.has(loc.id) &&
        (loc._sheetSynced !== true || (loc.timestamp && Date.now() - new Date(loc.timestamp).getTime() < 45000))
    );
    syllabusTrackerStore = [...localPending, ...parsed];
    saveSyllabusTrackerCache();
    return true;
  } catch {
    return false;
  }
}

async function syncWeeklyTestsFromSheet(force = false, overrideUrl?: string): Promise<boolean> {
  const now = Date.now();
  if (!force && now - lastWeeklyTestSheetSync < 2500) return false;
  lastWeeklyTestSheetSync = now;
  try {
    const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
    const url = attachSecretToGasUrl(`${baseUrl}?action=getWeeklyTests&_t=${now}`);
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(9000) });
    if (!res.ok) return false;
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) return false;
    const json: any = JSON.parse(text);
    if (json?.status === 'error') return false;

    const rawRows: any[] = Array.isArray(json)
      ? json
      : Array.isArray(json?.tests)
      ? json.tests
      : Array.isArray(json?.records)
      ? json.records
      : [];

    const parsed: any[] = [];
    if (rawRows.length > 0 && Array.isArray(rawRows[0])) {
      for (let i = 1; i < rawRows.length; i++) {
        const r = rawRows[i];
        if (!r || (!r[0] && !r[9] && !r[10])) continue;
        const testDate = normalizeSheetDate(r[7]) || getLocalDateIST();
        const monthStr = normalizeSheetMonth(r[5]) || testDate.slice(0, 7);
        parsed.push({
          id: String(r[0] || `wt_${i}`).trim(),
          test_session_id: String(r[1] || '').trim(),
          teacher_id: String(r[2] || '').trim(),
          teacher_name: String(r[3] || '').trim(),
          class_name: String(r[4] || '').trim(),
          month: monthStr,
          week_number: Number(r[6] || 1),
          test_date: testDate,
          subject: String(r[8] || '').trim(),
          topic_name: String(r[9] || '').trim(),
          student_id: String(r[10] || '').trim(),
          student_name: String(r[11] || '').trim(),
          max_marks: Number(r[12] || 20),
          marks_obtained: Number(r[13] || 0),
          attendance_status: String(r[14] || 'Present').trim() === 'Absent' ? 'Absent' : 'Present',
          remarks: String(r[15] || '').trim(),
          timestamp: r[16] ? String(r[16]) : getLocalTimestampIST(),
          _sheetSynced: true,
        });
      }
    } else {
      for (const obj of rawRows) {
        if (!obj || (!obj.student_id && !obj.student_name && !obj.Student_ID && !obj.Student_Name)) continue;
        const testDate = normalizeSheetDate(obj.test_date ?? obj.Test_Date) || getLocalDateIST();
        const monthStr = normalizeSheetMonth(obj.month ?? obj.Month) || testDate.slice(0, 7);
        parsed.push({
          id: String(obj.id ?? obj.ID ?? `wt_${testDate}_${obj.student_id || 's'}`).trim(),
          test_session_id: String(obj.test_session_id ?? obj.Session_ID ?? '').trim(),
          teacher_id: String(obj.teacher_id ?? obj.Teacher_ID ?? '').trim(),
          teacher_name: String(obj.teacher_name ?? obj.Teacher_Name ?? '').trim(),
          class_name: String(obj.class_name ?? obj.Class ?? '').trim(),
          month: monthStr,
          week_number: Number(obj.week_number ?? obj.Week_Number ?? 1),
          test_date: testDate,
          subject: String(obj.subject ?? obj.Subject ?? '').trim(),
          topic_name: String(obj.topic_name ?? obj.Topic ?? '').trim(),
          student_id: String(obj.student_id ?? obj.Student_ID ?? '').trim(),
          student_name: String(obj.student_name ?? obj.Student_Name ?? '').trim(),
          max_marks: Number(obj.max_marks ?? obj.Max_Marks ?? 20),
          marks_obtained: Number(obj.marks_obtained ?? obj.Marks_Obtained ?? 0),
          attendance_status:
            String(obj.attendance_status ?? obj.Status ?? 'Present').trim() === 'Absent' ? 'Absent' : 'Present',
          remarks: String(obj.remarks ?? obj.Remarks ?? '').trim(),
          timestamp: String(obj.timestamp ?? obj.Timestamp ?? getLocalTimestampIST()),
          _sheetSynced: true,
        });
      }
    }

    const sheetIds = new Set(parsed.map((p) => p.id));
    const localPending = weeklyTestsStore.filter(
      (loc) =>
        !sheetIds.has(loc.id) &&
        (loc._sheetSynced !== true || (loc.timestamp && Date.now() - new Date(loc.timestamp).getTime() < 45000))
    );
    weeklyTestsStore = [...localPending, ...parsed];
    saveWeeklyTestsCache();
    return true;
  } catch {
    return false;
  }
}

async function syncSchoolHolidaysFromSheet(force = false, overrideUrl?: string): Promise<boolean> {
  const now = Date.now();
  if (!force && now - lastHolidaySheetSync < 2500) return false;
  lastHolidaySheetSync = now;
  try {
    const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
    const url = attachSecretToGasUrl(`${baseUrl}?action=getSchoolHolidays&_t=${now}`);
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(9000) });
    if (!res.ok) return false;
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) return false;
    const json: any = JSON.parse(text);
    if (json?.status === 'error') return false;

    const rawRows: any[] = Array.isArray(json)
      ? json
      : Array.isArray(json?.holidays)
      ? json.holidays
      : Array.isArray(json?.records)
      ? json.records
      : [];

    if (rawRows.length === 0) return false;

    const looksLikeDateValue = (val: any): boolean => {
      if (!val) return false;
      if (val instanceof Date) return true;
      const s = String(val).trim();
      return (
        /^\d{4}-\d{2}-\d{2}/.test(s) ||
        /^\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}/.test(s) ||
        /GMT\+|India Standard Time|^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}/i.test(s)
      );
    };

    const parsed: any[] = [];
    if (Array.isArray(rawRows[0])) {
      const hdr = rawRows[0].map((c: any) => String(c || '').trim().toLowerCase());
      const headerDateFirst = hdr[1]?.includes('date') && (hdr[3]?.includes('title') || hdr[3]?.includes('name'));
      for (let i = 1; i < rawRows.length; i++) {
        const r = rawRows[i];
        if (!r || (!r[1] && !r[2])) continue;
        const rowDateFirst = headerDateFirst || (looksLikeDateValue(r[1]) && !looksLikeDateValue(r[3]));
        const dateStr = normalizeSheetDate(rowDateFirst ? r[1] : r[2]);
        if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
        const endStr = normalizeSheetDate(rowDateFirst ? r[2] : r[3]);
        const titleStr = String((rowDateFirst ? r[3] : r[1]) || 'अवकाश').trim();
        parsed.push({
          id: String(r[0] || `hol_${dateStr.replace(/-/g, '_')}_${i}`).trim(),
          title: titleStr,
          date: dateStr,
          end_date: endStr && /^\d{4}-\d{2}-\d{2}$/.test(endStr) && endStr !== dateStr ? endStr : undefined,
          category: String(r[4] || 'festival').trim(),
          description: String(r[5] || '').trim() || undefined,
          timestamp: r[6] ? String(r[6]) : getLocalTimestampIST(),
        });
      }
    } else {
      for (const obj of rawRows) {
        const rawTitle = obj.title ?? obj.Title ?? '';
        const rawDate = obj.date ?? obj.Date ?? '';
        const rawEnd = obj.end_date ?? obj.End_Date ?? '';
        // Handle sheet column layout ID | Date | End_Date | Title when Code.gs read fixed indices r[1], r[2], r[3]
        const swapped = looksLikeDateValue(rawTitle) && !looksLikeDateValue(rawEnd);
        const dateStr = normalizeSheetDate(swapped ? rawTitle : rawDate);
        const endStr = normalizeSheetDate(swapped ? rawDate : rawEnd);
        const titleStr = String(swapped ? rawEnd : rawTitle).trim();
        if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !titleStr) continue;
        parsed.push({
          id: String(obj.id ?? obj.Holiday_ID ?? `hol_${dateStr.replace(/-/g, '_')}`).trim(),
          title: titleStr,
          date: dateStr,
          end_date: endStr && /^\d{4}-\d{2}-\d{2}$/.test(endStr) && endStr !== dateStr ? endStr : undefined,
          category: String(obj.category ?? obj.Category ?? 'festival').trim(),
          description: String(obj.description ?? obj.Description ?? '').trim() || undefined,
          timestamp: String(obj.timestamp ?? obj.Timestamp ?? getLocalTimestampIST()),
          _sheetSynced: true,
        });
      }
    }

    if (parsed.length > 0) {
      const sheetIds = new Set(parsed.map((p) => p.id));
      const sheetDateTitles = new Set(parsed.map((p) => `${p.date}_${p.title}`));
      const localOnly = schoolHolidaysStore.filter(
        (loc) =>
          !sheetIds.has(loc.id) &&
          !sheetDateTitles.has(`${loc.date}_${loc.title}`) &&
          (loc._sheetSynced === false || (loc.timestamp && Date.now() - new Date(loc.timestamp).getTime() < 45000))
      );
      schoolHolidaysStore = [...parsed, ...localOnly].sort((a, b) => a.date.localeCompare(b.date));
      saveSchoolHolidaysCache();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function getHaversineDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3; // meters
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function processTelemetryPayload(data: any, options?: { skipAsyncSheetForward?: boolean }) {
  const busId = String(data.busId || data.bus_id || 'ecad7ddc').trim();
  const driverName = String(data.driverName || data.driver_name || 'Amjad').trim();
  let lat = typeof data.latitude === 'number' ? data.latitude : parseFloat(data.latitude);
  let lng = typeof data.longitude === 'number' ? data.longitude : parseFloat(data.longitude);

  if (isNaN(lat) || isNaN(lng) || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return null;
  }

  const now = getLocalTimestampIST();
  const nowEpochMs = Date.now();
  const existing = liveTelemetryStore[busId];
  const incomingAcc = typeof data.accuracy === 'number' ? Math.round(data.accuracy) : Number(data.accuracy) || 8;

  // Reject noisy cell-tower fallback spikes & impossible jumps when recent accurate GPS fix exists
  let usedPrevCoordsForJitter = false;
  if (existing && typeof existing.latitude === 'number' && typeof existing.longitude === 'number') {
    const prevEpoch = Number(existing.lastTelemetryEpochMs || 0);
    const ageSec = prevEpoch > 0 ? (nowEpochMs - prevEpoch) / 1000 : 999;
    const prevAcc = Number(existing.accuracy || 999);
    const jumpDist = getHaversineDistanceMeters(existing.latitude, existing.longitude, lat, lng);

    if (
      ageSec >= 0 &&
      ageSec <= 45 &&
      !existing.isLiveFromSheet &&
      ((incomingAcc > 65 && prevAcc <= 35) || (ageSec > 0 && ageSec <= 6 && jumpDist > 350 && incomingAcc > 20))
    ) {
      lat = existing.latitude;
      lng = existing.longitude;
      usedPrevCoordsForJitter = true;
    }
  }

  const locStr = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

  // Derive instantaneous speed if device GPS speed is 0 or null
  let finalSpeed = usedPrevCoordsForJitter ? (existing?.speed || 0) : (typeof data.speed === 'number' && data.speed > 0 ? Math.round(data.speed) : 0);
  let finalHeading = typeof data.heading === 'number' ? data.heading : (existing?.heading || 0);

  if (!usedPrevCoordsForJitter && (!finalSpeed || finalSpeed === 0) && existing && existing.latitude && existing.longitude) {
    const prevTime = Number(existing.lastTelemetryEpochMs || 0) || new Date(existing.lastServerSync || existing.lastUpdated).getTime();
    const elapsedSec = (nowEpochMs - prevTime) / 1000;
    if (elapsedSec >= 1 && elapsedSec <= 60) {
      const distMeters = getHaversineDistanceMeters(existing.latitude, existing.longitude, lat, lng);
      if (distMeters >= 5) {
        const computedKmh = Math.round((distMeters / elapsedSec) * 3.6);
        if (computedKmh <= 100) {
          finalSpeed = computedKmh;
        }
        // Also compute bearing if heading is missing
        if (!finalHeading || finalHeading === 0) {
          const y = Math.sin(((lng - existing.longitude) * Math.PI) / 180) * Math.cos((lat * Math.PI) / 180);
          const x =
            Math.cos((existing.latitude * Math.PI) / 180) * Math.sin((lat * Math.PI) / 180) -
            Math.sin((existing.latitude * Math.PI) / 180) * Math.cos((lat * Math.PI) / 180) * Math.cos(((lng - existing.longitude) * Math.PI) / 180);
          finalHeading = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
        }
      } else {
        finalSpeed = 0;
      }
    }
  }

  const telemetry = {
    busId,
    driverName,
    driverPhone: data.driverPhone || existing?.driverPhone || '9761081818',
    currentLocationStr: locStr,
    latitude: lat,
    longitude: lng,
    accuracy: usedPrevCoordsForJitter ? (existing?.accuracy || incomingAcc) : incomingAcc,
    speed: finalSpeed,
    heading: finalHeading,
    lastUpdated: data.lastUpdated || now,
    status: data.status || 'running',
    isLiveFromSheet: false,
    lastServerSync: now,
    lastTelemetryEpochMs: nowEpochMs,
  };

  liveTelemetryStore[busId] = telemetry;
  saveTelemetryCache();

  // Forward asynchronously to Google Sheets (skipped when caller awaits it directly on Vercel)
  if (!options?.skipAsyncSheetForward) {
    forwardToGoogleAppsScript(telemetry).then((result) => {
      if (result.ok && !result.response?.includes('error')) {
        console.log(`[GoogleSheetSync] Updated bus ${busId} in Google Sheets`);
      }
    });
  }

  return telemetry;
}

export async function createExpressApp(options: { enableWebSockets?: boolean; serveStatic?: boolean } = {}) {
  const enableWebSockets = options.enableWebSockets !== false;
  const serveStatic = options.serveStatic !== false;
  const app = express();
  const server = enableWebSockets ? http.createServer(app) : null;
  const clients = new Set<WebSocket>();

  if (enableWebSockets && server) {
    // Setup WebSocket Server on /ws/location
    const wss = new WebSocketServer({ noServer: true });

    wss.on('connection', (ws: WebSocket) => {
      clients.add(ws);
      // Send immediate snapshot of current buses
      ws.send(JSON.stringify({ type: 'SNAPSHOT', data: liveTelemetryStore }));

      ws.on('message', (message: string | Buffer) => {
        try {
          const raw = message.toString();
          const parsed = JSON.parse(raw);

          if (parsed.type === 'PING') {
            ws.send(JSON.stringify({ type: 'PONG', timestamp: Date.now() }));
            return;
          }

          if (parsed.type === 'LOCATION_UPDATE' && parsed.payload) {
            const telemetry = processTelemetryPayload(parsed.payload);
            if (telemetry) {
              // Acknowledge to sender
              ws.send(JSON.stringify({ type: 'ACK', busId: telemetry.busId, timestamp: telemetry.lastUpdated }));

              // Broadcast update to all connected clients (monitors, parents, dashboard)
              const broadcastMsg = JSON.stringify({ type: 'BUS_UPDATE', telemetry });
              for (const client of clients) {
                if (client !== ws && client.readyState === WebSocket.OPEN) {
                  client.send(broadcastMsg);
                }
              }
            }
          }

          // Real-Time Data Mutation Broadcast (Fees, Students, Notices, Behavior, Homework)
          if (parsed.type === 'DATA_MUTATED' || parsed.type === 'APP_DATA_UPDATED') {
            const updateBroadcast = JSON.stringify({
              type: 'APP_DATA_UPDATED',
              entity: parsed.entity || 'all',
              action: parsed.action || '',
              details: parsed.details || {},
              timestamp: Date.now(),
            });
            for (const client of clients) {
              if (client !== ws && client.readyState === WebSocket.OPEN) {
                client.send(updateBroadcast);
              }
            }
          }
        } catch (err) {
          console.warn('WebSocket message error:', err);
        }
      });

      ws.on('close', () => {
        clients.delete(ws);
      });

      ws.on('error', () => {
        clients.delete(ws);
      });
    });

    // Handle WebSocket upgrade
    server.on('upgrade', (request, socket, head) => {
      try {
        const host = request.headers.host || 'localhost';
        const pathname = new URL(request.url || '', `http://${host}`).pathname;
        if (pathname === '/ws/location') {
          wss.handleUpgrade(request, socket, head, (ws) => {
            wss.emit('connection', ws, request);
          });
        }
      } catch {
        // Ignore invalid upgrade attempts cleanly
      }
    });

    // Keep WebSocket connections alive with heartbeat
    setInterval(() => {
      for (const ws of clients) {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.ping();
          } catch {}
        }
      }
    }, 20000);
  }

  // CORS Middleware for seamless local & preview cross-origin requests
  app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, x-apps-script-url, x-staff-token, x-parent-token');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(200);
    }
    next();
  });

  // Parsing middlewares
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(express.text({ type: ['text/*', 'application/json'] }));

  // Health check
  app.get('/api/health', async (req, res) => {
    const base: Record<string, any> = {
      status: 'ok',
      schoolId: SERVER_SCHOOL_ID,
      ownerToolsEnabled: SERVER_OWNER_TOOLS_ENABLED,
      timestamp: getLocalTimestampIST(),
      buses: Object.keys(liveTelemetryStore),
      ...(SERVER_OWNER_TOOLS_ENABLED ? { appsScriptUrl: currentAppsScriptUrl } : {}),
      wsClients: clients.size,
    };
    if (req.query.diag === '1') {
      const sbCfg = getSupabaseConfig();
      const diag: Record<string, any> = {
        hasSupabaseUrl: Boolean(String(process.env.SUPABASE_URL || '').trim()),
        hasSupabaseKey: Boolean(String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()),
        supabaseConfigured: sbCfg.configured,
        supabaseConfigError: sbCfg.error || null,
        supabaseSchoolId: sbCfg.schoolId,
        dataSourceEnv: String(process.env.DATA_SOURCE || '(unset->supabase)'),
        supabasePrimaryEnabled: isSupabasePrimaryEnabled(),
      };
      if (sbCfg.configured) {
        const [uRes, sRes] = await Promise.all([
          readPhase1TableRowsFromSupabase('app_users', 5000, 100),
          readPhase1TableRowsFromSupabase('students', 5000, 100),
        ]);
        diag.usersOk = uRes.ok;
        diag.usersCount = uRes.rows.length;
        diag.usersError = uRes.error || null;
        diag.studentsOk = sRes.ok;
        diag.studentsCount = sRes.rows.length;
        diag.studentsError = sRes.error || null;
      }
      base.diag = diag;
    }
    res.json(base);
  });

  // Master Control License Status (never leaks MASTER_CONTROL_URL or secrets)
  app.get('/api/license-status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const license = await resolveServerLicenseStatus(forceRefresh);
    return res.json({ success: true, license });
  });

  // Server-Side License & Module Enforcement Middleware
  const LICENSE_EXEMPT_API_PATHS = new Set([
    '/api/health',
    '/api/app-version',
    '/api/version',
    '/api/school-config',
    '/api/school-logo',
    '/api/license-status',
    '/api/manifest.json',
    '/api/manifest.webmanifest',
    '/api/auth/logout',
    '/api/auth/session',
    '/api/export/school-backup.zip',
  ]);

  function getRequiredModuleForApiMutation(req: express.Request): ServerModuleKey | null {
    const p = req.path || '';
    if (
      p.startsWith('/api/bus-tracking') ||
      p.startsWith('/api/route-stops') ||
      p.startsWith('/api/van/custom-routes')
    ) {
      return 'vanTracking';
    }
    if (p.startsWith('/api/certificates')) {
      return 'certificates';
    }
    if (p.startsWith('/api/staff/exit-handover') || p.startsWith('/api/staff/reactivate')) {
      return 'staffHandover';
    }
    if (p.startsWith('/api/parent-reviews') || p.startsWith('/api/ai-parent-review-draft')) {
      return 'reviewsPosters';
    }
    if (
      p.startsWith('/api/exam-marks') ||
      p.startsWith('/api/report-cards') ||
      p.startsWith('/api/hall-pass') ||
      p.startsWith('/api/exam-seating')
    ) {
      return 'examsReports';
    }
    if (p.startsWith('/api/staff-attendance') || p.startsWith('/api/staff-salary')) {
      return 'staffPayroll';
    }
    if (
      p.startsWith('/api/teacher-performance') ||
      p.startsWith('/api/syllabus-tracker') ||
      p.startsWith('/api/weekly-tests') ||
      p.startsWith('/api/academics-config') ||
      p.startsWith('/api/teacher-period-proposals') ||
      p.startsWith('/api/teacher-assignments') ||
      p.startsWith('/api/student-skill-tags') ||
      p.startsWith('/api/fln-progress')
    ) {
      return 'proAcademics';
    }
    if (
      p.startsWith('/api/fee-recovery') ||
      p.startsWith('/api/upi-payments') ||
      p.startsWith('/api/upi-settings') ||
      p.startsWith('/api/fee-promises') ||
      p.startsWith('/api/fee-waivers') ||
      p.startsWith('/api/deleted-receipts')
    ) {
      return 'fees';
    }
    if (p === '/api/forward-apps-script') {
      let bodyObj: any = req.body;
      if (typeof bodyObj === 'string') {
        try {
          bodyObj = JSON.parse(bodyObj);
        } catch {}
      }
      const action = String(bodyObj?.action || '').trim();
      if (
        ['addFee', 'editFee', 'deleteFee', 'reverseFeeReceipt', 'saveFeeWaiver', 'updateFeeWaiver', 'addFeePromise', 'updateFeePromiseStatus', 'saveFeeRecoveryConfig', 'saveFeeRecoveryFollowup', 'saveFeeRecoveryInstallments'].includes(action)
      ) {
        return 'fees';
      }
      if (action === 'updateBusTracking' || action === 'saveRouteStops') return 'vanTracking';
      if (['recordStaffAttendance', 'addStaffAttendance', 'saveStaffSalaryConfig', 'saveStaffSalaryPayroll'].includes(action)) {
        return 'staffPayroll';
      }
      if (['saveExamMarks', 'saveReportCardMeta', 'saveHallPassConfig', 'saveExamSeatingPlan', 'saveExamDatesheet'].includes(action)) {
        return 'examsReports';
      }
      if (action === 'addParentReview') {
        return 'reviewsPosters';
      }
      if (
        ['saveAcademicsConfig', 'saveTeacherPerformance', 'saveWeeklyTest', 'saveSyllabusTracker', 'saveTeacherPeriodProposal', 'saveTeacherAssignment'].includes(action)
      ) {
        return 'proAcademics';
      }
    }
    return null;
  }

  app.use('/api', async (req, res, next) => {
    const fullPath = `/api${req.path === '/' ? '' : req.path}`;
    if (
      LICENSE_EXEMPT_API_PATHS.has(fullPath) ||
      fullPath.startsWith('/api/saas/') ||
      fullPath.startsWith('/api/tenant/') ||
      fullPath === '/api/auth/staff-session'
    ) {
      return next();
    }
    try {
      const lic = await resolveServerLicenseStatus(false);
      // Hard lockout ONLY for suspended/inactive schools (expired trial stays Read-Only + Export)
      if (lic.isLocked && !lic.isReadOnly) {
        return res.status(403).json({
          success: false,
          code: 'LICENSE_LOCKED',
          reason: lic.lockReason,
          error:
            lic.lockMessage ||
            'इस विद्यालय का पोर्टल अस्थायी रूप से लॉक है। एडमिन से संपर्क करें।',
        });
      }

      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
        if (lic.isReadOnly) {
          return res.status(403).json({
            success: false,
            code: 'READ_ONLY_EXPIRED',
            reason: 'expired',
            error:
              'आपका फ्री ट्रायल समाप्त हो गया है। पोर्टल अभी Read-Only मोड में है — आप सारा डेटा देख व CSV/ZIP बैकअप डाउनलोड कर सकते हैं। नया बदलाव करने के लिए सुपर-एडमिन से संपर्क करें।',
          });
        }
        const reqMod = getRequiredModuleForApiMutation(req);
        if (reqMod && lic.modules[reqMod] === false) {
          return res.status(403).json({
            success: false,
            code: 'MODULE_LOCKED',
            moduleKey: reqMod,
            error: 'यह Pro फीचर आपके वर्तमान प्लान में लॉक है। अपग्रेड के लिए एडमिन से संपर्क करें।',
          });
        }
      }
    } catch {}
    return next();
  });

  // =========================================================================
  // SAAS MULTI-TENANT TRIAL, REFERRAL CREDIT LEDGER, UTF-8 BOM ZIP BACKUP & SUPER-ADMIN
  // (Inlined cleanly for Vercel Node ESM compatibility)
  // =========================================================================
  const SAAS_STATE_FILE = '/tmp/evs_saas_state_v1.json';
  const SAAS_SENSITIVE_RE = /(password|mpin|pin_hash|passcode|secret|sessiontoken|auth_token|^pin$|^token$)/i;
  const SAAS_CRC32_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[i] = c >>> 0;
    }
    return t;
  })();
  const saasCrc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = SAAS_CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const saasCsvCell = (raw: any): string => {
    if (raw === null || raw === undefined) return '';
    let s = typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const saasBuildCsv = (rows: Record<string, any>[]): Buffer => {
    const headers = new Set<string>();
    const cleanRows = rows.map((r) => {
      const out: Record<string, any> = {};
      if (r && typeof r === 'object') {
        for (const [k, v] of Object.entries(r)) {
          if (SAAS_SENSITIVE_RE.test(k)) continue;
          out[k] = v;
          headers.add(k);
        }
      }
      return out;
    });
    const cols = Array.from(headers);
    const lines: string[] = [];
    if (cols.length > 0) {
      lines.push(cols.map(saasCsvCell).join(','));
      for (const row of cleanRows) lines.push(cols.map((h) => saasCsvCell(row[h])).join(','));
    }
    return Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8');
  };
  const saasBuildZip = (entries: Array<{ name: string; data: Buffer }>): Buffer => {
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const entry of entries) {
      const nb = Buffer.from(entry.name, 'utf8');
      const db = entry.data;
      const crc = saasCrc32(db);
      const sz = db.length;
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(0x0800, 6);
      lh.writeUInt32LE(crc, 14);
      lh.writeUInt32LE(sz, 18);
      lh.writeUInt32LE(sz, 22);
      lh.writeUInt16LE(nb.length, 26);
      locals.push(lh, nb, db);
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0);
      ch.writeUInt16LE(20, 4);
      ch.writeUInt16LE(20, 6);
      ch.writeUInt16LE(0x0800, 8);
      ch.writeUInt32LE(crc, 16);
      ch.writeUInt32LE(sz, 20);
      ch.writeUInt32LE(sz, 24);
      ch.writeUInt16LE(nb.length, 28);
      ch.writeUInt32LE(offset, 42);
      centrals.push(ch, nb);
      offset += lh.length + nb.length + db.length;
    }
    const cs = centrals.reduce((s, b) => s + b.length, 0);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cs, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...centrals, eocd]);
  };
  const saasHashPass = (plain: string): string => {
    const salt = crypto.randomBytes(16).toString('hex');
    return `scrypt:${salt}:${crypto.scryptSync(plain, salt, 64).toString('hex')}`;
  };
  const saasVerifyPass = (plain: string, stored: string): boolean => {
    if (!stored || !stored.startsWith('scrypt:')) return false;
    const [, salt, hex] = stored.split(':');
    if (!salt || !hex) return false;
    try {
      const a = crypto.scryptSync(plain, salt, 64);
      const b = Buffer.from(hex, 'hex');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  };
  const saasDefaultMods: Record<ServerModuleKey, boolean> = { ...SERVER_PLAN_PRESETS.super.modules };
  const saasSanitizeMods = (raw: any, fb: Record<ServerModuleKey, boolean> = saasDefaultMods): Record<ServerModuleKey, boolean> => ({
    fees: typeof raw?.fees === 'boolean' ? raw.fees : fb.fees,
    vanTracking: typeof raw?.vanTracking === 'boolean' ? raw.vanTracking : fb.vanTracking,
    examsReports: typeof raw?.examsReports === 'boolean' ? raw.examsReports : fb.examsReports,
    staffPayroll: typeof raw?.staffPayroll === 'boolean' ? raw.staffPayroll : fb.staffPayroll,
    proAcademics: typeof raw?.proAcademics === 'boolean' ? raw.proAcademics : fb.proAcademics,
    certificates: typeof raw?.certificates === 'boolean' ? raw.certificates : fb.certificates,
    staffHandover: typeof raw?.staffHandover === 'boolean' ? raw.staffHandover : fb.staffHandover,
    reviewsPosters: typeof raw?.reviewsPosters === 'boolean' ? raw.reviewsPosters : fb.reviewsPosters,
    sheetSync: typeof raw?.sheetSync === 'boolean' ? raw.sheetSync : fb.sheetSync,
  });
  let saasLocal: {
    tenants: Record<string, any>;
    ledger: any[];
    config: any;
    tenantUsers?: Record<string, Record<string, any>>;
    tenantStudents?: Record<string, Record<string, any>>;
    tenantFees?: Record<string, Record<string, any>>;
    tenantAttendance?: Record<string, Record<string, any>>;
    tenantNotices?: Record<string, Record<string, any>>;
  } = {
    tenants: {
      [SERVER_SCHOOL_ID]: {
        school_id: SERVER_SCHOOL_ID,
        school_name: readServerEnv('SCHOOL_DISPLAY_NAME', 'SCHOOL_NAME', 'VITE_SCHOOL_DISPLAY_NAME', 'VITE_SCHOOL_NAME') || 'E.V.S. Public School',
        owner_name: 'Owner',
        phone: '',
        email: '',
        city: '',
        plan: 'super',
        status: 'active',
        trial_starts_at: new Date().toISOString(),
        trial_ends_at: '2099-12-31T23:59:59+05:30',
        enabled_modules: { ...SERVER_PLAN_PRESETS.super.modules },
        referral_code: `${SERVER_SCHOOL_ID.slice(0, 3)}-MAIN01`,
        referred_by_code: '',
        notes: 'Primary school - permanent active',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    },
    ledger: [],
    config: { id: 'default', passcode_hash: '', default_trial_days: 14, default_referral_credit_inr: 0, updated_at: new Date().toISOString() },
  };
  try {
    if (fs.existsSync(SAAS_STATE_FILE)) {
      const p = JSON.parse(fs.readFileSync(SAAS_STATE_FILE, 'utf8'));
      if (p?.tenants) saasLocal.tenants = p.tenants;
      if (Array.isArray(p?.ledger)) saasLocal.ledger = p.ledger;
      if (p?.config) saasLocal.config = { ...saasLocal.config, ...p.config };
    }
  } catch {}
  const saveSaasLocal = () => {
    try { fs.writeFileSync(SAAS_STATE_FILE, JSON.stringify(saasLocal, null, 2), 'utf8'); } catch {}
  };
  const saasSbFetch = async (q: string, init: RequestInit = {}) => {
    const cfg = getSupabaseConfig();
    if (!cfg.configured) return null;
    try {
      return await fetch(`${cfg.url}/rest/v1/${q}`, {
        ...init,
        headers: buildSupabaseHeaders(cfg.serviceRoleKey, (init.headers as Record<string, string>) || {}),
        signal: AbortSignal.timeout(4500),
      });
    } catch { return null; }
  };
  const saasLoadCfg = async () => {
    const r = await saasSbFetch('saas_super_admin_config?id=eq.default&select=*');
    if (r && r.ok) {
      const rows = await r.json().catch(() => null);
      if (Array.isArray(rows) && rows[0]) {
        saasLocal.config = {
          id: 'default',
          passcode_hash: String(rows[0].passcode_hash || ''),
          default_trial_days: Math.max(1, Number(rows[0].default_trial_days) || 14),
          default_referral_credit_inr: Math.max(0, Number(rows[0].default_referral_credit_inr) || 0),
          updated_at: String(rows[0].updated_at || new Date().toISOString()),
        };
        saveSaasLocal();
      }
    }
    return saasLocal.config;
  };
  const saasSaveCfg = async (cfg: any) => {
    saasLocal.config = cfg;
    saveSaasLocal();
    const r = await saasSbFetch('saas_super_admin_config?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([cfg]),
    });
    return Boolean(r && r.ok);
  };
  const saasLoadTenants = async () => {
    const r = await saasSbFetch('tenants?select=*&order=created_at.desc');
    if (r && r.ok) {
      const rows = await r.json().catch(() => null);
      if (Array.isArray(rows) && rows.length > 0) {
        const m: Record<string, any> = {};
        for (const row of rows) {
          if (!row?.school_id) continue;
          const sid = String(row.school_id).toUpperCase();
          m[sid] = { ...row, school_id: sid, enabled_modules: saasSanitizeMods(row.enabled_modules) };
        }
        saasLocal.tenants = m;
        saveSaasLocal();
        return Object.values(m);
      }
    }
    return Object.values(saasLocal.tenants);
  };
  const saasGetTenant = async (schoolId: string) => {
    const sid = String(schoolId || '').trim().toUpperCase();
    if (!sid) return null;
    const r = await saasSbFetch(`tenants?school_id=eq.${encodeURIComponent(sid)}&select=*&limit=1`);
    if (r && r.ok) {
      const rows = await r.json().catch(() => null);
      if (Array.isArray(rows) && rows[0]) {
        const rec = { ...rows[0], school_id: sid, enabled_modules: saasSanitizeMods(rows[0].enabled_modules) };
        saasLocal.tenants[sid] = rec;
        saveSaasLocal();
        return rec;
      }
    }
    return saasLocal.tenants[sid] || null;
  };
  const saasUpsertTenant = async (rec: any) => {
    saasLocal.tenants[rec.school_id] = rec;
    saveSaasLocal();
    const r = await saasSbFetch('tenants?on_conflict=school_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([rec]),
    });
    return Boolean(r && r.ok);
  };
  const saasLoadLedger = async () => {
    const r = await saasSbFetch('referral_ledger?select=*&order=created_at.desc');
    if (r && r.ok) {
      const rows = await r.json().catch(() => null);
      if (Array.isArray(rows)) {
        saasLocal.ledger = rows;
        saveSaasLocal();
        return rows;
      }
    }
    return saasLocal.ledger;
  };
  const saasUpsertLedger = async (row: any) => {
    const i = saasLocal.ledger.findIndex((x) => x.id === row.id);
    if (i >= 0) saasLocal.ledger[i] = row;
    else saasLocal.ledger.unshift(row);
    saveSaasLocal();
    const r = await saasSbFetch('referral_ledger?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([row]),
    });
    return Boolean(r && r.ok);
  };
  const saasSignToken = () => {
    const b64 = Buffer.from(JSON.stringify({ role: 'saas_super_admin', exp: Date.now() + 8 * 60 * 60 * 1000 }), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', STAFF_SESSION_SECRET).update(`sa:${b64}`).digest('base64url');
    return `${b64}.${sig}`;
  };
  const saasVerifyToken = (req: express.Request): boolean => {
    try {
      const auth = String(req.headers.authorization || '').trim();
      const tok = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
      if (!tok || !tok.includes('.')) return false;
      const [b64, sig] = tok.split('.');
      const exp = crypto.createHmac('sha256', STAFF_SESSION_SECRET).update(`sa:${b64}`).digest('base64url');
      if (sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) return false;
      const dec = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
      return dec?.role === 'saas_super_admin' && Number(dec?.exp) > Date.now();
    } catch { return false; }
  };

  // Billing overrides & live student usage fetchers (stored in app_module_records — zero ALTER TABLE risk)
  const tenantStudentCountCache = new Map<string, { at: number; counts: { activeStudents: number; totalStudentRows: number; inactiveExcludedCount: number } }>();
  const saasLoadBillingMap = async (): Promise<Record<string, any>> => {
    const r = await saasSbFetch(`app_module_records?module_key=eq.tenant_billing_config&select=record_key,raw_data&limit=500`);
    if (r && r.ok) {
      const rows = await r.json().catch(() => null);
      if (Array.isArray(rows)) {
        const fresh: Record<string, any> = {};
        for (const row of rows) {
          const k = String(row?.record_key || '').trim().toUpperCase();
          if (k && row?.raw_data && typeof row.raw_data === 'object') fresh[k] = row.raw_data;
        }
        tenantBillingStore = fresh;
        saveTenantBillingCache();
        return fresh;
      }
    }
    return tenantBillingStore;
  };
  const saasGetBillingForSchool = async (sid: string): Promise<any | null> => {
    const clean = String(sid || '').trim().toUpperCase();
    if (!clean) return null;
    const r = await saasSbFetch(
      `app_module_records?module_key=eq.tenant_billing_config&record_key=eq.${encodeURIComponent(clean)}&select=raw_data&limit=1`
    );
    if (r && r.ok) {
      const rows = await r.json().catch(() => null);
      if (Array.isArray(rows) && rows[0]?.raw_data) {
        tenantBillingStore[clean] = rows[0].raw_data;
        saveTenantBillingCache();
        return rows[0].raw_data;
      }
    }
    return tenantBillingStore[clean] || null;
  };
  const saasSaveBillingForSchool = async (sid: string, cfg: any): Promise<boolean> => {
    const clean = String(sid || '').trim().toUpperCase();
    tenantBillingStore[clean] = cfg;
    saveTenantBillingCache();
    const r = await saasSbFetch(`app_module_records?on_conflict=school_id,module_key,record_key`, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([
        {
          school_id: SERVER_SCHOOL_ID,
          module_key: 'tenant_billing_config',
          record_key: clean,
          raw_data: cfg,
          synced_at: new Date().toISOString(),
        },
      ]),
    });
    return Boolean(r && r.ok);
  };

  // CRM Contact Profiles, Login Activity & Demo Lead Helpers (stored in app_module_records — zero ALTER TABLE risk)
  const demoLeadRateHits = new Map<string, number[]>();
  const saasLoadCrmMap = async (): Promise<Record<string, any>> => {
    const r = await saasSbFetch(`app_module_records?module_key=eq.tenant_crm_profile&select=record_key,raw_data&limit=500`);
    if (r && r.ok) {
      const rows = await r.json().catch(() => null);
      if (Array.isArray(rows)) {
        const fresh: Record<string, any> = { ...tenantCrmStore };
        for (const row of rows) {
          const k = String(row?.record_key || '').trim().toUpperCase();
          if (k && row?.raw_data && typeof row.raw_data === 'object') {
            const cur = fresh[k];
            const curMs = Date.parse(String(cur?.updatedAt || cur?.lastLoginAt || '')) || 0;
            const rowMs = Date.parse(String(row.raw_data?.updatedAt || row.raw_data?.lastLoginAt || '')) || 0;
            if (!cur || rowMs >= curMs) fresh[k] = row.raw_data;
          }
        }
        tenantCrmStore = fresh;
        saveTenantCrmCache();
        return fresh;
      }
    }
    return tenantCrmStore;
  };
  const saasGetCrmForSchool = async (sid: string): Promise<any | null> => {
    const clean = String(sid || '').trim().toUpperCase();
    if (!clean) return null;
    const r = await saasSbFetch(
      `app_module_records?module_key=eq.tenant_crm_profile&record_key=eq.${encodeURIComponent(clean)}&select=raw_data&limit=1`
    );
    if (r && r.ok) {
      const rows = await r.json().catch(() => null);
      if (Array.isArray(rows) && rows[0]?.raw_data && typeof rows[0].raw_data === 'object') {
        tenantCrmStore[clean] = rows[0].raw_data;
        saveTenantCrmCache();
        return rows[0].raw_data;
      }
    }
    return tenantCrmStore[clean] || null;
  };
  const saasSaveCrmForSchool = async (sid: string, profile: any): Promise<boolean> => {
    const clean = String(sid || '').trim().toUpperCase();
    if (!clean) return false;
    tenantCrmStore[clean] = profile;
    saveTenantCrmCache();
    const r = await saasSbFetch(`app_module_records?on_conflict=school_id,module_key,record_key`, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([
        {
          school_id: SERVER_SCHOOL_ID,
          module_key: 'tenant_crm_profile',
          record_key: clean,
          raw_data: profile,
          synced_at: new Date().toISOString(),
        },
      ]),
    });
    return Boolean(r && r.ok);
  };
  const saasRecordSchoolLogin = async (
    sid: string,
    info: { userName?: string; designation?: string; portalType?: string; phone?: string; email?: string }
  ): Promise<void> => {
    try {
      const clean = String(sid || '').trim().toUpperCase();
      if (!clean) return;
      const now = new Date().toISOString();
      const prev = (await saasGetCrmForSchool(clean)) || {};
      const next = {
        ...prev,
        phone: prev.phone || String(info.phone || '').replace(/\D/g, '').slice(-10),
        email: prev.email || String(info.email || '').trim().slice(0, 120),
        lastLoginAt: now,
        lastLoginBy: String(info.userName || prev.lastLoginBy || 'Manager').trim().slice(0, 80),
        lastLoginRole: String(info.designation || prev.lastLoginRole || info.portalType || 'Manager').trim().slice(0, 40),
        lastLoginPortal: String(info.portalType || 'manager').trim().slice(0, 20),
        loginCount: Math.max(0, Number(prev.loginCount) || 0) + 1,
        updatedAt: now,
      };
      await saasSaveCrmForSchool(clean, next);
    } catch {}
  };
  const saasLoadManagerFallbackMap = async (): Promise<Record<string, { name?: string; role?: string; phone?: string; email?: string }>> => {
    const out: Record<string, { name?: string; role?: string; phone?: string; email?: string }> = {};
    try {
      const r = await saasSbFetch(
        `app_users?select=school_id,full_name,designation,mobile,raw_data&limit=1000`
      );
      if (r && r.ok) {
        const rows = await r.json().catch(() => null);
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const sid = String(row?.school_id || '').trim().toUpperCase();
            if (!sid) continue;
            const desig = String(row?.designation || row?.raw_data?.Designation || '').toLowerCase();
            const isMgr =
              desig.includes('owner') ||
              desig.includes('principal') ||
              desig.includes('director') ||
              desig.includes('manager') ||
              desig.includes('admin');
            if (!isMgr) continue;
            if (!out[sid]) {
              out[sid] = {
                name: String(row?.full_name || row?.raw_data?.Name || '').trim().slice(0, 80),
                role: String(row?.designation || row?.raw_data?.Designation || 'Manager').trim().slice(0, 40),
                phone: String(row?.mobile || row?.raw_data?.Mobile_number || '').replace(/\D/g, '').slice(-10),
                email: String(row?.raw_data?.Email || row?.raw_data?.email || '').trim().slice(0, 120),
              };
            } else {
              if (!out[sid].email && (row?.raw_data?.Email || row?.raw_data?.email)) {
                out[sid].email = String(row.raw_data.Email || row.raw_data.email).trim().slice(0, 120);
              }
              if (!out[sid].phone && (row?.mobile || row?.raw_data?.Mobile_number)) {
                out[sid].phone = String(row?.mobile || row?.raw_data?.Mobile_number).replace(/\D/g, '').slice(-10);
              }
            }
          }
        }
      }
    } catch {}
    return out;
  };
  const saasLoadDemoLeads = async (): Promise<any[]> => {
    const r = await saasSbFetch(`app_module_records?module_key=eq.demo_leads&select=record_key,raw_data,synced_at&limit=500`);
    if (r && r.ok) {
      const rows = await r.json().catch(() => null);
      if (Array.isArray(rows)) {
        const fresh: Record<string, any> = { ...demoLeadsStore };
        for (const row of rows) {
          const k = String(row?.record_key || '').trim();
          if (k && row?.raw_data && typeof row.raw_data === 'object') {
            fresh[k] = row.raw_data;
          }
        }
        demoLeadsStore = fresh;
        saveDemoLeadsCache();
      }
    }
    return Object.values(demoLeadsStore).sort(
      (a: any, b: any) => (Date.parse(String(b?.createdAt || '')) || 0) - (Date.parse(String(a?.createdAt || '')) || 0)
    );
  };
  const saasSaveDemoLead = async (lead: any): Promise<boolean> => {
    const key = String(lead?.id || '').trim();
    if (!key) return false;
    demoLeadsStore[key] = lead;
    saveDemoLeadsCache();
    const r = await saasSbFetch(`app_module_records?on_conflict=school_id,module_key,record_key`, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([
        {
          school_id: SERVER_SCHOOL_ID,
          module_key: 'demo_leads',
          record_key: key,
          raw_data: lead,
          synced_at: new Date().toISOString(),
        },
      ]),
    });
    return Boolean(r && r.ok);
  };
  const saasCountStudentsForSchool = async (sid: string) => {
    const clean = String(sid || '').trim().toUpperCase();
    const hit = tenantStudentCountCache.get(clean);
    if (hit && Date.now() - hit.at < 45_000) return hit.counts;
    const r = await saasSbFetch(`students?school_id=eq.${encodeURIComponent(clean)}&select=student_id,raw_data&limit=5000`);
    let rows: any[] = [];
    if (r && r.ok) {
      const data = await r.json().catch(() => null);
      if (Array.isArray(data)) rows = data;
    } else if (saasLocal.tenantStudents?.[clean]) {
      rows = Object.values(saasLocal.tenantStudents[clean]);
    }
    const counts = countActiveStudentsServer(rows);
    tenantStudentCountCache.set(clean, { at: Date.now(), counts });
    return counts;
  };

  activeSaasTenantFetcher = async () => saasGetTenant(SERVER_SCHOOL_ID);
  activeTenantBillingFetcher = saasGetBillingForSchool;
  activeTenantStudentCountFetcher = saasCountStudentsForSchool;

  // Per-school data helpers (Supabase primary, /tmp fallback — strictly scoped by school_id)
  const tEnsureBucket = (k: 'tenantUsers' | 'tenantStudents' | 'tenantFees' | 'tenantAttendance' | 'tenantNotices', sid: string) => {
    if (!saasLocal[k]) saasLocal[k] = {};
    if (!saasLocal[k]![sid]) saasLocal[k]![sid] = {};
    return saasLocal[k]![sid];
  };
  const tBuildLicenseFromTenant = (t: any, billingCfg?: any, usage?: { activeStudents: number; totalStudentRows: number; inactiveExcludedCount: number }) => {
    const sid = String(t?.school_id || '').toUpperCase();
    const planCode = normalizePlanCodeServer(billingCfg?.plan_code || t?.plan || 'trial');
    const preset = SERVER_PLAN_PRESETS[planCode];
    const endRaw = String(billingCfg?.valid_until || t?.trial_ends_at || '').trim();
    const endMs = endRaw ? Date.parse(endRaw.length === 10 ? `${endRaw}T23:59:59+05:30` : endRaw) : NaN;
    const graceDays = Math.max(0, Math.min(30, Math.round(Number(billingCfg?.grace_days ?? 0) || 0)));
    const daysRemaining = Number.isFinite(endMs)
      ? Math.max(0, Math.ceil((endMs - Date.now()) / (24 * 60 * 60 * 1000)))
      : null;
    const isExpired = Number.isFinite(endMs) && Date.now() > endMs + graceDays * 86400_000;
    const status = String(t?.status || 'active').toLowerCase();
    const isSuspended = status === 'suspended' || (isExpired && billingCfg?.post_expiry_mode === 'locked');
    const isReadOnly = !isSuspended && (status === 'read_only' || isExpired);
    return {
      schoolId: sid,
      schoolName: String(t?.school_name || sid),
      plan: preset.label,
      planCode,
      status: isSuspended ? 'suspended' : isReadOnly ? 'read_only' : 'active',
      expiryDate: Number.isFinite(endMs) ? new Date(endMs).toISOString().slice(0, 10) : '',
      daysRemaining: Number.isFinite(endMs) ? (isExpired ? 0 : daysRemaining) : null,
      isLocked: isSuspended,
      isReadOnly,
      isDemoSandbox: sid === 'DEMO01',
      lockReason: isSuspended ? 'suspended' : isReadOnly ? 'expired' : null,
      lockMessage: isSuspended
        ? 'यह विद्यालय खाता सुपर-एडमिन द्वारा अस्थायी रूप से रोका गया है।'
        : isReadOnly
        ? 'आपका ट्रायल/प्लान समाप्त हो चुका है — पोर्टल अभी Read-Only मोड में है।'
        : '',
      modules: saasSanitizeMods(t?.enabled_modules, preset.modules),
      billing: computeServerBillingSummary({
        plan: planCode,
        billingConfig: billingCfg,
        activeStudents: usage?.activeStudents ?? 0,
        totalStudentRows: usage?.totalStudentRows ?? 0,
        inactiveExcludedCount: usage?.inactiveExcludedCount ?? 0,
      }),
      referralCode: String(t?.referral_code || ''),
      source: 'supabase_tenant' as const,
      checkedAt: new Date().toISOString(),
    };
  };
  const tLoadRows = async (
    sbTable: string,
    bucket: 'tenantUsers' | 'tenantStudents' | 'tenantFees' | 'tenantAttendance' | 'tenantNotices',
    sid: string
  ): Promise<any[]> => {
    const cleanSid = String(sid || '').trim().toUpperCase();
    if (!cleanSid) return [];
    const r = await saasSbFetch(`${sbTable}?school_id=eq.${encodeURIComponent(cleanSid)}&select=record_key,raw_data,synced_at&order=synced_at.desc&limit=5000`);
    if (r && r.ok) {
      const rows = await r.json().catch(() => null);
      if (Array.isArray(rows)) {
        const b: Record<string, any> = {};
        const out: any[] = [];
        for (const row of rows) {
          const rk = String(row?.record_key || '').trim();
          const data = row?.raw_data && typeof row.raw_data === 'object' ? { ...row.raw_data, record_key: rk } : { record_key: rk };
          if (rk) b[rk] = data;
          out.push(data);
        }
        if (!saasLocal[bucket]) saasLocal[bucket] = {};
        saasLocal[bucket]![cleanSid] = b;
        saveSaasLocal();
        return out;
      }
    }
    return Object.values(tEnsureBucket(bucket, cleanSid));
  };
  const tUpsertRow = async (
    sbTable: string,
    bucket: 'tenantUsers' | 'tenantStudents' | 'tenantFees' | 'tenantAttendance' | 'tenantNotices',
    sid: string,
    recordKey: string,
    sbRow: Record<string, any>
  ) => {
    const cleanSid = String(sid || '').trim().toUpperCase();
    const rk = String(recordKey || '').trim();
    const b = tEnsureBucket(bucket, cleanSid);
    b[rk] = { ...(sbRow.raw_data || {}), record_key: rk };
    saveSaasLocal();
    const r = await saasSbFetch(`${sbTable}?on_conflict=school_id,record_key`, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ ...sbRow, school_id: cleanSid, record_key: rk }]),
    });
    return Boolean(r && r.ok);
  };
  const tDeleteRow = async (
    sbTable: string,
    bucket: 'tenantUsers' | 'tenantStudents' | 'tenantFees' | 'tenantAttendance' | 'tenantNotices',
    sid: string,
    recordKey: string
  ) => {
    const cleanSid = String(sid || '').trim().toUpperCase();
    const rk = String(recordKey || '').trim();
    const b = tEnsureBucket(bucket, cleanSid);
    delete b[rk];
    saveSaasLocal();
    const r = await saasSbFetch(`${sbTable}?school_id=eq.${encodeURIComponent(cleanSid)}&record_key=eq.${encodeURIComponent(rk)}`, {
      method: 'DELETE',
    });
    return Boolean(r && r.ok);
  };

  // Multi-Tenant Login Verifier (called by /api/auth/staff-session for non-EVS schools)
  activeTenantUserLoginVerifier = async (query: string, password: string, portalType: string) => {
    const cleanQ = String(query || '').trim().toLowerCase();
    const cleanDigits = cleanQ.replace(/\D/g, '').slice(-10);
    if (!cleanQ || !password) return null;

    // 1) Try Supabase app_users across all non-EVS tenants
    let candidates: Array<{ school_id: string; raw_data: any }> = [];
    const r = await saasSbFetch(
      `app_users?school_id=neq.${encodeURIComponent(SERVER_SCHOOL_ID)}&select=school_id,record_key,username,mobile,raw_data&limit=5000`
    );
    if (r && r.ok) {
      const rows = await r.json().catch(() => null);
      if (Array.isArray(rows)) candidates = rows;
    }
    // 2) Merge local fallback tenantUsers (deduped by school_id + record_key)
    const seen = new Set(candidates.map((c) => `${String(c.school_id).toUpperCase()}::${c.raw_data?.record_key || c.raw_data?.User_ID || ''}`));
    for (const [sid, map] of Object.entries(saasLocal.tenantUsers || {})) {
      if (String(sid).toUpperCase() === SERVER_SCHOOL_ID) continue;
      for (const u of Object.values(map || {})) {
        const key = `${String(sid).toUpperCase()}::${(u as any)?.record_key || (u as any)?.User_ID || ''}`;
        if (!seen.has(key)) {
          candidates.push({ school_id: sid, raw_data: u });
          seen.add(key);
        }
      }
    }

    const match = candidates.find((c) => {
      const u = c?.raw_data || {};
      const uUser = String(u.Username || '').trim().toLowerCase();
      const uId = String(u.User_ID || '').trim().toLowerCase();
      const uMob = String(u.Mobile_number || '').replace(/\D/g, '').slice(-10);
      const uEmail = String(u.Email || '').trim().toLowerCase();
      return (
        uUser === cleanQ ||
        uId === cleanQ ||
        (uEmail && uEmail === cleanQ) ||
        (cleanDigits.length === 10 && uMob === cleanDigits)
      );
    });
    if (!match) return null;

    const sid = String(match.school_id || '').trim().toUpperCase();
    const u = match.raw_data || {};
    const storedHash = String(u.PasswordHash || u.Password || '').trim();
    if (!storedHash) return null;
    const passCheck = verifySecretScrypt(password, storedHash);
    const tenant = await saasGetTenant(sid);
    if (!passCheck.ok) {
      return {
        schoolId: sid,
        schoolName: String(tenant?.school_name || sid),
        user: null,
        wrongPassword: true,
      };
    }
    if (tenant && String(tenant.status || '').toLowerCase() === 'suspended') {
      return {
        schoolId: sid,
        schoolName: String(tenant?.school_name || sid),
        user: null,
        suspended: true,
      };
    }
    const desig = String(u.Designation || '').toLowerCase();
    if (portalType === 'manager' && !isAdminDesignationServer(String(u.Designation || '')) && !desig.includes('owner') && !desig.includes('principal') && !desig.includes('manager')) {
      return null;
    }
    return {
      schoolId: sid,
      schoolName: String(tenant?.school_name || sid),
      user: stripSensitiveUserFields({ ...u, PasswordHash: undefined, Password: '' }),
    };
  };

  // 1) Public Self-Signup (30-day default free trial + immediate PhonePe-style Manager Account!)
  app.post('/api/saas/signup', async (req, res) => {
    try {
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const schoolName = String(b.schoolName || '').trim().slice(0, 120);
      const ownerName = String(b.ownerName || '').trim().slice(0, 80);
      const phone = String(b.phone || '').replace(/\D/g, '').slice(-10);
      const altPhone = String(b.altPhone || '').replace(/\D/g, '').slice(-10);
      const ownerRole = String(b.ownerRole || 'Principal / Manager').trim().slice(0, 40);
      const email = String(b.email || '').trim().slice(0, 120);
      const city = String(b.city || '').trim().slice(0, 80);
      const address = String(b.address || '').trim().slice(0, 200);
      const password = String(b.password || '').trim();
      const refInput = String(b.referralCode || '').trim().toUpperCase().slice(0, 24);
      if (!schoolName || !ownerName || phone.length < 10) {
        return res.status(400).json({ success: false, error: 'कृपया स्कूल का नाम, अपना नाम और 10 अंकों का मोबाइल नंबर दर्ज करें।' });
      }
      if (password && password.length < 6) {
        return res.status(400).json({ success: false, error: 'पासवर्ड कम से कम 6 अक्षर का रखें।' });
      }
      const [cfg, allTenants] = await Promise.all([saasLoadCfg(), saasLoadTenants()]);
      // Prevent duplicate phone registration across self-signup schools
      const existingByPhone = allTenants.find(
        (t: any) =>
          String(t.school_id).toUpperCase() !== SERVER_SCHOOL_ID &&
          String(t.phone || '').replace(/\D/g, '').slice(-10) === phone
      );
      if (existingByPhone) {
        return res.status(409).json({
          success: false,
          error: `यह मोबाइल नंबर पहले से "${existingByPhone.school_name}" (${existingByPhone.school_id}) से जुड़ा है। कृपया सीधे लॉगिन करें।`,
        });
      }

      const ids = new Set(allTenants.map((t: any) => String(t.school_id).toUpperCase()));
      let schoolId = `SCH${Math.floor(1000 + Math.random() * 9000)}`;
      for (let i = 0; i < 20 && ids.has(schoolId); i++) schoolId = `SCH${Math.floor(1000 + Math.random() * 9000)}`;
      const trialDays = Math.max(1, Number(cfg.default_trial_days) || 14);
      const startsAt = new Date().toISOString();
      const endsAt = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000).toISOString();
      const prefix = schoolName.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3).padEnd(3, 'S');
      const referralCode = `${prefix}-${schoolId.slice(-4)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
      const referrer = refInput ? allTenants.find((t: any) => String(t.referral_code || '').toUpperCase() === refInput) : undefined;
      const tenant = {
        school_id: schoolId,
        school_name: schoolName,
        owner_name: ownerName,
        phone,
        email,
        city,
        plan: 'trial',
        status: 'active',
        trial_starts_at: startsAt,
        trial_ends_at: endsAt,
        enabled_modules: { ...SERVER_PLAN_PRESETS.trial.modules },
        referral_code: referralCode,
        referred_by_code: referrer ? referrer.referral_code : '',
        notes: 'Self-signup 14-day free trial',
        created_at: startsAt,
        updated_at: startsAt,
      };
      const dbSynced = await saasUpsertTenant(tenant);
      await saasSaveCrmForSchool(schoolId, {
        schoolId,
        ownerName,
        ownerRole,
        phone,
        altPhone,
        email,
        city,
        address,
        leadStatus: 'new',
        followUpNote: '',
        followUpDate: '',
        lastLoginAt: startsAt,
        lastLoginBy: ownerName,
        lastLoginRole: ownerRole,
        lastLoginPortal: 'manager',
        loginCount: 1,
        updatedAt: startsAt,
      }).catch(() => {});

      // Create initial Manager account inside app_users strictly scoped to this new school_id
      let staffToken = '';
      let safeUser: any = null;
      if (password.length >= 6) {
        const userId = `${schoolId}_MGR01`;
        const passwordHash = hashSecretScrypt(password);
        const managerRecord = {
          User_ID: userId,
          Username: phone,
          Name: ownerName,
          Designation: 'Manager',
          Assigned_Class: 'All',
          Mobile_number: phone,
          Email: email,
          Status: 'Active',
          PasswordHash: passwordHash,
          school_id: schoolId,
          created_at: startsAt,
        };
        await tUpsertRow('app_users', 'tenantUsers', schoolId, userId, {
          user_id: userId,
          username: phone,
          full_name: ownerName,
          designation: 'Manager',
          assigned_class: 'All',
          mobile: phone,
          status: 'Active',
          raw_data: managerRecord,
        });
        staffToken = signStaffSessionToken({
          userId,
          username: phone,
          name: ownerName,
          designation: 'Manager',
          assignedClass: 'All',
          portalType: 'manager',
          schoolId,
          schoolName,
          exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
        });
        setAuthSessionCookie(res, 'evs_staff_session', staffToken, 7 * 24 * 60 * 60);
        safeUser = stripSensitiveUserFields({ ...managerRecord, PasswordHash: undefined, Password: '' });
      }

      let referralRecorded = false;
      if (referrer && referrer.school_id !== schoolId) {
        await saasUpsertLedger({
          id: `ref_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          referrer_school_id: referrer.school_id,
          referred_school_id: schoolId,
          referred_school_name: schoolName,
          event_type: 'earned',
          amount_inr: Math.max(0, Number(cfg.default_referral_credit_inr) || 0),
          status: 'pending',
          invoice_ref: '',
          notes: 'Pending — credit decided/approved by Super-Admin later',
          created_at: startsAt,
          updated_at: startsAt,
        });
        referralRecorded = true;
      }
      return res.json({
        success: true,
        dbSynced,
        trialDays,
        referralRecorded,
        staffToken,
        user: safeUser,
        tenant: { schoolId, schoolName, plan: 'trial', trialStartsAt: startsAt, trialEndsAt: endsAt, referralCode },
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Signup failed' });
    }
  });

  // 2) School Referral Summary (own code + pending/available/used credits — strictly per logged-in school)
  app.get('/api/saas/referrals', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      const requested = String(req.query.schoolId || SERVER_SCHOOL_ID).trim().toUpperCase();
      const targetId = saasVerifyToken(req)
        ? requested
        : staff && staff.valid && staff.schoolId
        ? staff.schoolId
        : SERVER_SCHOOL_ID;
      const [tenant, ledger] = await Promise.all([saasGetTenant(targetId), saasLoadLedger()]);
      const mine = ledger.filter((r: any) => String(r.referrer_school_id).toUpperCase() === targetId);
      return res.json({
        success: true,
        schoolId: targetId,
        referralCode: tenant?.referral_code || `${targetId.slice(0, 3)}-MAIN01`,
        summary: {
          totalReferred: mine.length,
          pendingCount: mine.filter((r: any) => r.status === 'pending').length,
          availableCredit: mine.filter((r: any) => r.status === 'available').reduce((s: number, r: any) => s + (Number(r.amount_inr) || 0), 0),
          usedCredit: mine.filter((r: any) => r.status === 'used').reduce((s: number, r: any) => s + (Number(r.amount_inr) || 0), 0),
        },
        entries: mine.map((e: any) => ({
          id: e.id,
          referredSchoolName: e.referred_school_name,
          amountInr: Number(e.amount_inr) || 0,
          status: e.status,
          createdAt: e.created_at,
        })),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not load referrals' });
    }
  });

  // 3) Always-Open 1-Click UTF-8 BOM CSV/ZIP Backup (strictly scoped to caller's school_id!)
  app.get('/api/export/school-backup.zip', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      const isSuper = saasVerifyToken(req);
      if (!isSuper && (!staff || !staff.valid || staff.portalType !== 'manager')) {
        return res.status(401).json({ success: false, error: 'बैकअप डाउनलोड करने के लिए पहले मैनेजर लॉगिन करें।' });
      }
      const requestedSid = isSuper && req.query.schoolId ? String(req.query.schoolId).trim().toUpperCase() : '';
      const exportSchoolId = requestedSid || (staff?.schoolId || SERVER_SCHOOL_ID);

      let zipBuf: Buffer;
      if (exportSchoolId !== SERVER_SCHOOL_ID) {
        // Strictly export only this tenant school's data
        const [students, fees, attendance, staffUsers, notices] = await Promise.all([
          tLoadRows('students', 'tenantStudents', exportSchoolId),
          tLoadRows('fee_collection', 'tenantFees', exportSchoolId),
          tLoadRows('behavior_records', 'tenantAttendance', exportSchoolId),
          tLoadRows('app_users', 'tenantUsers', exportSchoolId),
          tLoadRows('notices', 'tenantNotices', exportSchoolId),
        ]);
        const safeStaff = staffUsers.map((u: any) => {
          const copy = { ...u };
          delete copy.PasswordHash;
          delete copy.Password;
          return copy;
        });
        zipBuf = saasBuildZip([
          { name: 'students.csv', data: saasBuildCsv(students) },
          { name: 'fee_structures.csv', data: saasBuildCsv([]) },
          { name: 'fee_payments.csv', data: saasBuildCsv(fees) },
          { name: 'attendance_students.csv', data: saasBuildCsv(attendance) },
          { name: 'staff.csv', data: saasBuildCsv(safeStaff) },
          { name: 'exams_marks.csv', data: saasBuildCsv([]) },
          { name: 'notices.csv', data: saasBuildCsv(notices) },
        ]);
      } else {
        const [studentsRes, feeMasterRes, feePayRes, hwTrackerRes, usersRes] = await Promise.all([
          readPhase1TableRowsFromSupabase('students', 8000, 15000),
          readPhase1TableRowsFromSupabase('fee_master', 6000, 5000),
          readPhase1TableRowsFromSupabase('fee_collection', 8000, 20000),
          readPhase1TableRowsFromSupabase('homework_tracker', 8000, 20000),
          readPhase1TableRowsFromSupabase('app_users', 6000, 5000),
        ]);
        const attendanceRows = (hwTrackerRes.rows || []).map((r: any) => ({
          student_id: r.student_id ?? r.Student_ID ?? '',
          date: r.date ?? r.Date ?? r.hw_date ?? '',
          class_name: r.class_name ?? r.Class ?? '',
          attendance_status: r.attendance_status ?? r.Status ?? '',
          homework_status: r.status ?? r.Homework_Status ?? '',
          remark: r.remark ?? r.Remark ?? '',
        }));
        zipBuf = saasBuildZip([
          { name: 'students.csv', data: saasBuildCsv(studentsRes.rows || []) },
          { name: 'fee_structures.csv', data: saasBuildCsv(feeMasterRes.rows || []) },
          { name: 'fee_payments.csv', data: saasBuildCsv(feePayRes.rows || []) },
          { name: 'attendance_students.csv', data: saasBuildCsv(attendanceRows) },
          { name: 'staff.csv', data: saasBuildCsv(usersRes.rows || []) },
          { name: 'exams_marks.csv', data: saasBuildCsv(Array.isArray(examMarksStore) ? examMarksStore : []) },
        ]);
      }
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Content-Disposition', `attachment; filename="${exportSchoolId}_backup_${new Date().toISOString().slice(0, 10)}.zip"`);
      return res.send(zipBuf);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Backup export failed' });
    }
  });

  // =========================================================================
  // PHONEPE-STYLE ISOLATED TENANT SCHOOL WORKSPACE API (/api/tenant/*)
  // Always scopes every read/write to session.schoolId — NEVER trusts client schoolId!
  // =========================================================================
  const requireTenantSession = async (req: express.Request, res: express.Response, isMutation = false) => {
    const staff = verifyStaffSessionToken(req);
    if (!staff || !staff.valid || !staff.schoolId) {
      res.status(401).json({ success: false, error: 'कृपया पहले अपने स्कूल अकाउंट से लॉगिन करें।' });
      return null;
    }
    const tenant = await saasGetTenant(staff.schoolId);
    const lic = tenant ? tBuildLicenseFromTenant(tenant) : tBuildLicenseFromTenant({ school_id: staff.schoolId, school_name: staff.schoolName || staff.schoolId, status: 'active', plan: 'trial' });
    if (lic.isLocked) {
      res.status(403).json({ success: false, code: 'LICENSE_LOCKED', error: lic.lockMessage || 'खाता लॉक है।' });
      return null;
    }
    if (isMutation && lic.isReadOnly) {
      res.status(403).json({
        success: false,
        code: 'READ_ONLY_EXPIRED',
        error: 'आपका फ्री ट्रायल समाप्त हो गया है। अभी Read-Only मोड चालू है — आप सारा डेटा देख और ZIP बैकअप डाउनलोड कर सकते हैं।',
      });
      return null;
    }
    return { staff, tenant, license: lic };
  };

  app.get('/api/tenant/workspace', async (req, res) => {
    try {
      const ctx = await requireTenantSession(req, res, false);
      if (!ctx) return;
      const sid = ctx.staff.schoolId;
      const [students, fees, attendance, staffUsers, notices, ledger] = await Promise.all([
        tLoadRows('students', 'tenantStudents', sid),
        tLoadRows('fee_collection', 'tenantFees', sid),
        tLoadRows('behavior_records', 'tenantAttendance', sid),
        tLoadRows('app_users', 'tenantUsers', sid),
        tLoadRows('notices', 'tenantNotices', sid),
        saasLoadLedger(),
      ]);
      const mine = ledger.filter((r: any) => String(r.referrer_school_id).toUpperCase() === sid);
      const safeStaff = staffUsers.map((u: any) => {
        const copy = { ...u };
        delete copy.PasswordHash;
        delete copy.Password;
        return copy;
      });
      return res.json({
        success: true,
        school: ctx.tenant || {
          school_id: sid,
          school_name: ctx.staff.schoolName || sid,
          owner_name: ctx.staff.name,
          phone: ctx.staff.username,
          city: '',
          email: '',
          referral_code: `${sid.slice(0, 3)}-MAIN01`,
        },
        user: {
          userId: ctx.staff.userId,
          username: ctx.staff.username,
          name: ctx.staff.name,
          designation: ctx.staff.designation,
          portalType: ctx.staff.portalType,
        },
        license: ctx.license,
        students,
        fees,
        attendance,
        staff: safeStaff,
        notices,
        referrals: {
          referralCode: ctx.tenant?.referral_code || `${sid.slice(0, 3)}-MAIN01`,
          totalReferred: mine.length,
          pendingCount: mine.filter((r: any) => r.status === 'pending').length,
          availableCredit: mine.filter((r: any) => r.status === 'available').reduce((s: number, r: any) => s + (Number(r.amount_inr) || 0), 0),
          entries: mine.map((e: any) => ({
            id: e.id,
            referredSchoolName: e.referred_school_name,
            amountInr: Number(e.amount_inr) || 0,
            status: e.status,
            createdAt: e.created_at,
          })),
        },
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Workspace load failed' });
    }
  });

  app.post('/api/tenant/profile', async (req, res) => {
    const ctx = await requireTenantSession(req, res, true);
    if (!ctx) return;
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const existing = ctx.tenant || { school_id: ctx.staff.schoolId, enabled_modules: { ...saasDefaultMods }, plan: 'trial', status: 'active', trial_starts_at: new Date().toISOString(), trial_ends_at: new Date(Date.now() + 30 * 86400000).toISOString(), referral_code: `${ctx.staff.schoolId.slice(0, 3)}-MAIN01` };
    const updated = {
      ...existing,
      school_name: String(b.schoolName || existing.school_name || '').trim().slice(0, 120) || existing.school_name,
      owner_name: String(b.ownerName || existing.owner_name || '').trim().slice(0, 80),
      phone: String(b.phone || existing.phone || '').replace(/\D/g, '').slice(-10),
      email: String(b.email ?? existing.email ?? '').trim().slice(0, 120),
      city: String(b.city ?? existing.city ?? '').trim().slice(0, 80),
      updated_at: new Date().toISOString(),
    };
    await saasUpsertTenant(updated);
    return res.json({ success: true, school: updated });
  });

  app.post('/api/tenant/students', async (req, res) => {
    const ctx = await requireTenantSession(req, res, true);
    if (!ctx) return;
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const studentName = String(b.studentName || '').trim().slice(0, 100);
    const className = String(b.className || '').trim().slice(0, 40);
    if (!studentName || !className) {
      return res.status(400).json({ success: false, error: 'छात्र का नाम और कक्षा अनिवार्य है।' });
    }
    const sid = ctx.staff.schoolId;
    const rk = String(b.recordKey || `STU_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`).trim();
    // Foolproof server-side student seat limit check (skip if updating an existing record)
    const existingRows = await tLoadRows('students', 'tenantStudents', sid);
    const isUpdate = existingRows.some((r: any) => String(r?.record_key || r?.Student_ID || '').trim() === rk);
    if (!isUpdate && sid !== 'DEMO01') {
      const [tenantRow, billingCfg] = await Promise.all([
        saasGetTenant(sid),
        saasGetBillingForSchool(sid),
      ]);
      const counts = countActiveStudentsServer(existingRows);
      const billingSummary = computeServerBillingSummary({
        plan: String(tenantRow?.plan || 'trial'),
        billingConfig: billingCfg,
        activeStudents: counts.activeStudents,
        totalStudentRows: counts.totalStudentRows,
        inactiveExcludedCount: counts.inactiveExcludedCount,
      });
      if (!billingSummary.canAddStudent) {
        return res.status(403).json({
          success: false,
          code: 'STUDENT_LIMIT_REACHED',
          error: `आपकी सीमा (${billingSummary.effectiveStudentLimit} छात्र) पूरी हो गई है। Extra Student Add-on लें या प्लान अपग्रेड करें।`,
          billing: billingSummary,
        });
      }
    }
    const raw = {
      record_key: rk,
      Student_ID: rk,
      Student_Name: studentName,
      Class: className,
      Roll_Number: String(b.rollNumber || '').trim().slice(0, 20),
      Father_Name: String(b.fatherName || '').trim().slice(0, 80),
      Parent_Mobile: String(b.parentMobile || '').replace(/\D/g, '').slice(-10),
      Monthly_Fee: Math.max(0, Number(b.monthlyFee) || 0),
      Balance_Amount: Math.max(0, Number(b.balanceAmount) || 0),
      Address: String(b.address || '').trim().slice(0, 150),
      created_at: new Date().toISOString(),
    };
    await tUpsertRow('students', 'tenantStudents', sid, rk, {
      student_id: rk,
      roll_number: raw.Roll_Number,
      student_name: studentName,
      class_name: className,
      father_name: raw.Father_Name,
      parent_mobile: raw.Parent_Mobile,
      balance_amount: raw.Balance_Amount,
      raw_data: raw,
    });
    tenantStudentCountCache.delete(sid);
    return res.json({ success: true, student: raw });
  });

  app.delete('/api/tenant/students/:recordKey', async (req, res) => {
    const ctx = await requireTenantSession(req, res, true);
    if (!ctx) return;
    await tDeleteRow('students', 'tenantStudents', ctx.staff.schoolId, String(req.params.recordKey || ''));
    return res.json({ success: true });
  });

  app.post('/api/tenant/fees', async (req, res) => {
    const ctx = await requireTenantSession(req, res, true);
    if (!ctx) return;
    if (ctx.license.modules.fees === false) {
      return res.status(403).json({ success: false, code: 'MODULE_LOCKED', error: 'फीस मॉड्यूल आपके प्लान में बंद है।' });
    }
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const studentName = String(b.studentName || '').trim().slice(0, 100);
    const amountPaid = Math.max(0, Number(b.amountPaid) || 0);
    if (!studentName || amountPaid <= 0) {
      return res.status(400).json({ success: false, error: 'छात्र का नाम और सही राशि (₹) दर्ज करें।' });
    }
    const sid = ctx.staff.schoolId;
    const rk = `FEE_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const receiptNo = `R-${String(Date.now()).slice(-6)}`;
    const raw = {
      record_key: rk,
      Receipt_No: receiptNo,
      Student_ID: String(b.studentId || '').trim(),
      Student_Name: studentName,
      Class: String(b.className || '').trim().slice(0, 40),
      Month_Label: String(b.monthLabel || new Date().toLocaleString('en-US', { month: 'short', year: 'numeric' })).trim().slice(0, 30),
      Amount_Paid: amountPaid,
      Payment_Date: String(b.paymentDate || new Date().toISOString().slice(0, 10)).slice(0, 10),
      Payment_Mode: String(b.paymentMode || 'Cash').slice(0, 20),
      Received_By: ctx.staff.name,
      Note: String(b.note || '').slice(0, 150),
    };
    await tUpsertRow('fee_collection', 'tenantFees', sid, rk, {
      receipt_no: receiptNo,
      student_id: raw.Student_ID,
      student_name: studentName,
      class_name: raw.Class,
      month_label: raw.Month_Label,
      amount_paid: amountPaid,
      payment_date: raw.Payment_Date,
      payment_mode: raw.Payment_Mode,
      received_by: ctx.staff.name,
      raw_data: raw,
    });
    return res.json({ success: true, fee: raw });
  });

  app.delete('/api/tenant/fees/:recordKey', async (req, res) => {
    const ctx = await requireTenantSession(req, res, true);
    if (!ctx) return;
    await tDeleteRow('fee_collection', 'tenantFees', ctx.staff.schoolId, String(req.params.recordKey || ''));
    return res.json({ success: true });
  });

  app.post('/api/tenant/attendance', async (req, res) => {
    const ctx = await requireTenantSession(req, res, true);
    if (!ctx) return;
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const date = String(b.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const records = Array.isArray(b.records) ? b.records : [];
    const sid = ctx.staff.schoolId;
    const saved: any[] = [];
    for (const item of records.slice(0, 300)) {
      const studentId = String(item?.studentId || '').trim();
      if (!studentId) continue;
      const status = item?.status === 'Absent' ? 'Absent' : item?.status === 'Leave' ? 'Leave' : 'Present';
      const rk = `ATT_${date}_${studentId}`;
      const raw = {
        record_key: rk,
        Student_ID: studentId,
        Student_Name: String(item?.studentName || '').trim().slice(0, 100),
        Class: String(item?.className || '').trim().slice(0, 40),
        Date: date,
        Status: status,
        Remark: String(item?.remark || '').trim().slice(0, 100),
      };
      await tUpsertRow('behavior_records', 'tenantAttendance', sid, rk, {
        behavior_id: rk,
        student_id: studentId,
        class_name: raw.Class,
        record_date: date,
        is_present: status,
        discipline: '',
        remark: raw.Remark,
        raw_data: raw,
      });
      saved.push(raw);
    }
    return res.json({ success: true, count: saved.length, records: saved });
  });

  app.post('/api/tenant/staff', async (req, res) => {
    const ctx = await requireTenantSession(req, res, true);
    if (!ctx) return;
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const name = String(b.name || '').trim().slice(0, 80);
    const mobile = String(b.mobile || '').replace(/\D/g, '').slice(-10);
    if (!name || mobile.length < 10) {
      return res.status(400).json({ success: false, error: 'स्टाफ का नाम और 10 अंकों का मोबाइल नंबर अनिवार्य है।' });
    }
    const sid = ctx.staff.schoolId;
    const rk = `${sid}_STF_${Date.now()}`;
    const raw: Record<string, any> = {
      record_key: rk,
      User_ID: rk,
      Username: mobile,
      Name: name,
      Designation: String(b.designation || 'Teacher').trim().slice(0, 40),
      Assigned_Class: String(b.assignedClass || '').trim().slice(0, 40),
      Mobile_number: mobile,
      Status: 'Active',
      school_id: sid,
      created_at: new Date().toISOString(),
    };
    const staffPassword = String(b.password || '').trim();
    if (staffPassword.length >= 6) {
      raw.PasswordHash = hashSecretScrypt(staffPassword);
    }
    await tUpsertRow('app_users', 'tenantUsers', sid, rk, {
      user_id: rk,
      username: mobile,
      full_name: name,
      designation: raw.Designation,
      assigned_class: raw.Assigned_Class,
      mobile,
      status: 'Active',
      raw_data: raw,
    });
    const safe = { ...raw };
    delete safe.PasswordHash;
    return res.json({ success: true, staffMember: safe });
  });

  app.delete('/api/tenant/staff/:recordKey', async (req, res) => {
    const ctx = await requireTenantSession(req, res, true);
    if (!ctx) return;
    const rk = String(req.params.recordKey || '');
    if (rk === ctx.staff.userId) {
      return res.status(400).json({ success: false, error: 'आप अपना स्वयं का मैनेजर खाता नहीं हटा सकते।' });
    }
    await tDeleteRow('app_users', 'tenantUsers', ctx.staff.schoolId, rk);
    return res.json({ success: true });
  });

  app.post('/api/tenant/notices', async (req, res) => {
    const ctx = await requireTenantSession(req, res, true);
    if (!ctx) return;
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const title = String(b.title || '').trim().slice(0, 120);
    const message = String(b.message || '').trim().slice(0, 1000);
    if (!title || !message) {
      return res.status(400).json({ success: false, error: 'शीर्षक और संदेश दोनों भरें।' });
    }
    const sid = ctx.staff.schoolId;
    const rk = `NTC_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const raw = {
      record_key: rk,
      Notice_ID: rk,
      Title: title,
      Message: message,
      Date: new Date().toISOString().slice(0, 10),
      Audience: String(b.audience || 'All').slice(0, 30),
      Posted_By: ctx.staff.name,
    };
    await tUpsertRow('notices', 'tenantNotices', sid, rk, {
      notice_id: rk,
      notice_date: raw.Date,
      title,
      target_audience: raw.Audience,
      message,
      raw_data: raw,
    });
    return res.json({ success: true, notice: raw });
  });

  app.delete('/api/tenant/notices/:recordKey', async (req, res) => {
    const ctx = await requireTenantSession(req, res, true);
    if (!ctx) return;
    await tDeleteRow('notices', 'tenantNotices', ctx.staff.schoolId, String(req.params.recordKey || ''));
    return res.json({ success: true });
  });

  // 4) Super-Admin Control Panel Routes (Env Override + First-Run Claim with scrypt)
  app.get('/api/saas/super-admin/status', async (_req, res) => {
    const envOn = Boolean(String(process.env.SUPER_ADMIN_PASSCODE || '').trim());
    const cfg = await saasLoadCfg();
    return res.json({
      success: true,
      configured: envOn || Boolean(cfg.passcode_hash),
      source: envOn ? 'env' : cfg.passcode_hash ? 'claimed' : 'unclaimed',
      defaultTrialDays: cfg.default_trial_days,
      defaultReferralCreditInr: cfg.default_referral_credit_inr,
    });
  });

  app.post('/api/saas/super-admin/claim', async (req, res) => {
    if (String(process.env.SUPER_ADMIN_PASSCODE || '').trim()) {
      return res.status(403).json({ success: false, error: 'Super-Admin पासवर्ड सर्वर एनवायरनमेंट में पहले से सेट है।' });
    }
    const cfg = await saasLoadCfg();
    if (cfg.passcode_hash) {
      return res.status(409).json({ success: false, error: 'पासवर्ड पहले ही सेट किया जा चुका है — लॉगिन करें।' });
    }
    const pass = String(req.body?.passcode || '').trim();
    if (pass.length < 6) {
      return res.status(400).json({ success: false, error: 'कम से कम 6 अक्षर/अंक का पासवर्ड चुनें।' });
    }
    await saasSaveCfg({ ...cfg, passcode_hash: saasHashPass(pass), updated_at: new Date().toISOString() });
    return res.json({ success: true, token: saasSignToken() });
  });

  app.post('/api/saas/super-admin/login', async (req, res) => {
    const pass = String(req.body?.passcode || '').trim();
    if (!pass) return res.status(400).json({ success: false, error: 'पासवर्ड दर्ज करें।' });
    const envPass = String(process.env.SUPER_ADMIN_PASSCODE || '').trim();
    let ok = false;
    if (envPass) {
      const a = Buffer.from(pass, 'utf8');
      const b = Buffer.from(envPass, 'utf8');
      ok = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else {
      const cfg = await saasLoadCfg();
      ok = saasVerifyPass(pass, cfg.passcode_hash);
    }
    if (!ok) return res.status(401).json({ success: false, error: 'गलत Super-Admin पासवर्ड।' });
    return res.json({ success: true, token: saasSignToken() });
  });

  app.get('/api/saas/super-admin/tenants', async (req, res) => {
    if (!saasVerifyToken(req)) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const [tenants, ledger, cfg, billingMap, crmMap, mgrFallbackMap, demoLeads] = await Promise.all([
      saasLoadTenants(),
      saasLoadLedger(),
      saasLoadCfg(),
      saasLoadBillingMap(),
      saasLoadCrmMap(),
      saasLoadManagerFallbackMap(),
      saasLoadDemoLeads(),
    ]);
    const enriched = await Promise.all(
      tenants.map(async (t: any) => {
        const sid = String(t.school_id || '').toUpperCase();
        const billingCfg = billingMap[sid] || null;
        const storedCrm = crmMap[sid] || {};
        const mgrFb = mgrFallbackMap[sid] || {};
        const crmProfile = {
          schoolId: sid,
          ownerName: String(storedCrm.ownerName || t.owner_name || mgrFb.name || '').trim(),
          ownerRole: String(storedCrm.ownerRole || mgrFb.role || 'Principal / Manager').trim(),
          phone: String(storedCrm.phone || t.phone || mgrFb.phone || '').replace(/\D/g, '').slice(-10),
          altPhone: String(storedCrm.altPhone || '').replace(/\D/g, '').slice(-10),
          email: String(storedCrm.email || t.email || mgrFb.email || '').trim(),
          city: String(storedCrm.city || t.city || '').trim(),
          address: String(storedCrm.address || '').trim(),
          leadStatus: ['new', 'called', 'interested', 'paid', 'inactive'].includes(String(storedCrm.leadStatus || ''))
            ? String(storedCrm.leadStatus)
            : 'new',
          followUpNote: String(storedCrm.followUpNote || '').trim(),
          followUpDate: String(storedCrm.followUpDate || '').trim().slice(0, 10),
          lastLoginAt: String(storedCrm.lastLoginAt || '').trim(),
          lastLoginBy: String(storedCrm.lastLoginBy || '').trim(),
          lastLoginRole: String(storedCrm.lastLoginRole || '').trim(),
          lastLoginPortal: String(storedCrm.lastLoginPortal || '').trim(),
          loginCount: Math.max(0, Number(storedCrm.loginCount) || 0),
          updatedAt: String(storedCrm.updatedAt || '').trim(),
        };
        const usage = await saasCountStudentsForSchool(sid).catch(() => ({
          activeStudents: 0,
          totalStudentRows: 0,
          inactiveExcludedCount: 0,
        }));
        const planCode = normalizePlanCodeServer(billingCfg?.plan_code || t.plan);
        const billingSummary = computeServerBillingSummary({
          plan: planCode,
          billingConfig: billingCfg,
          activeStudents: usage.activeStudents,
          totalStudentRows: usage.totalStudentRows,
          inactiveExcludedCount: usage.inactiveExcludedCount,
        });
        return {
          ...t,
          plan: planCode,
          enabled_modules: saasSanitizeMods(t.enabled_modules, SERVER_PLAN_PRESETS[planCode].modules),
          billingConfig: billingCfg,
          crmProfile,
          usage,
          billingSummary,
        };
      })
    );
    return res.json({
      success: true,
      config: { defaultTrialDays: cfg.default_trial_days, defaultReferralCreditInr: cfg.default_referral_credit_inr },
      tenants: enriched,
      ledger,
      demoLeads,
    });
  });

  app.post('/api/saas/super-admin/tenants/:schoolId/crm', async (req, res) => {
    if (!saasVerifyToken(req)) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const sid = String(req.params.schoolId || '').trim().toUpperCase();
    const existingTenant = await saasGetTenant(sid);
    if (!existingTenant) return res.status(404).json({ success: false, error: 'School not found' });
    const prev = (await saasGetCrmForSchool(sid)) || {};
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const validStatuses = new Set(['new', 'called', 'interested', 'paid', 'inactive']);
    const nextProfile = {
      ...prev,
      schoolId: sid,
      ownerName: String(b.ownerName ?? prev.ownerName ?? existingTenant.owner_name ?? '').trim().slice(0, 80),
      ownerRole: String(b.ownerRole ?? prev.ownerRole ?? 'Principal / Manager').trim().slice(0, 40),
      phone: String(b.phone ?? prev.phone ?? existingTenant.phone ?? '').replace(/\D/g, '').slice(-10),
      altPhone: String(b.altPhone ?? prev.altPhone ?? '').replace(/\D/g, '').slice(-10),
      email: String(b.email ?? prev.email ?? existingTenant.email ?? '').trim().slice(0, 120),
      city: String(b.city ?? prev.city ?? existingTenant.city ?? '').trim().slice(0, 80),
      address: String(b.address ?? prev.address ?? '').trim().slice(0, 200),
      leadStatus: validStatuses.has(String(b.leadStatus || ''))
        ? String(b.leadStatus)
        : validStatuses.has(String(prev.leadStatus || ''))
          ? String(prev.leadStatus)
          : 'new',
      followUpNote: String(b.followUpNote ?? prev.followUpNote ?? '').trim().slice(0, 400),
      followUpDate: String(b.followUpDate ?? prev.followUpDate ?? '').trim().slice(0, 10),
      updatedAt: new Date().toISOString(),
    };
    const dbSynced = await saasSaveCrmForSchool(sid, nextProfile);
    // Keep tenants table primary contact columns aligned when edited by Super Admin
    await saasUpsertTenant({
      ...existingTenant,
      owner_name: nextProfile.ownerName || existingTenant.owner_name,
      phone: nextProfile.phone || existingTenant.phone,
      email: nextProfile.email,
      city: nextProfile.city || existingTenant.city,
      updated_at: nextProfile.updatedAt,
    }).catch(() => {});
    return res.json({ success: true, dbSynced, crmProfile: nextProfile });
  });

  // Public rate-limited Demo Callback / Lead Capture endpoint
  app.post('/api/saas/demo-lead', async (req, res) => {
    try {
      const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'anon').split(',')[0].trim();
      const nowMs = Date.now();
      const hits = (demoLeadRateHits.get(ip) || []).filter((t) => nowMs - t < 10 * 60 * 1000);
      if (hits.length >= 8) {
        return res.status(429).json({ success: false, error: 'कृपया कुछ देर बाद पुनः प्रयास करें।' });
      }
      hits.push(nowMs);
      demoLeadRateHits.set(ip, hits);

      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const schoolName = String(b.schoolName || '').trim().slice(0, 120);
      const contactName = String(b.contactName || '').trim().slice(0, 80);
      const role = String(b.role || 'Principal / Manager').trim().slice(0, 40);
      const phone = String(b.phone || '').replace(/\D/g, '').slice(-10);
      const altPhone = String(b.altPhone || '').replace(/\D/g, '').slice(-10);
      const email = String(b.email || '').trim().slice(0, 120);
      const city = String(b.city || '').trim().slice(0, 80);
      const note = String(b.note || '').trim().slice(0, 300);

      if (!schoolName || !contactName || phone.length < 10) {
        return res.status(400).json({
          success: false,
          error: 'कृपया स्कूल का नाम, अपना नाम और 10 अंकों का मोबाइल नंबर दर्ज करें।',
        });
      }
      const leadId = `LEAD_${nowMs}_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const lead = {
        id: leadId,
        schoolName,
        contactName,
        role,
        phone,
        altPhone,
        email,
        city,
        note,
        sourceSchoolId: SERVER_SCHOOL_ID,
        source: IS_DEMO_SANDBOX ? 'demo_app' : 'portal_callback',
        status: 'new',
        followUpNote: '',
        followUpDate: '',
        createdAt: new Date(nowMs).toISOString(),
        updatedAt: new Date(nowMs).toISOString(),
      };
      const dbSynced = await saasSaveDemoLead(lead);
      return res.json({ success: true, dbSynced, leadId });
    } catch {
      return res.status(500).json({ success: false, error: 'अनुरोध सेव नहीं हो पाया।' });
    }
  });

  app.post('/api/saas/super-admin/demo-leads/:leadId', async (req, res) => {
    if (!saasVerifyToken(req)) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const lid = String(req.params.leadId || '').trim();
    const leads = await saasLoadDemoLeads();
    const existing = leads.find((l: any) => l.id === lid);
    if (!existing) return res.status(404).json({ success: false, error: 'Lead not found' });
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const validStatuses = new Set(['new', 'called', 'interested', 'converted', 'closed']);
    const updated = {
      ...existing,
      status: validStatuses.has(String(b.status || '')) ? String(b.status) : existing.status,
      followUpNote: String(b.followUpNote ?? existing.followUpNote ?? '').trim().slice(0, 400),
      followUpDate: String(b.followUpDate ?? existing.followUpDate ?? '').trim().slice(0, 10),
      updatedAt: new Date().toISOString(),
    };
    const dbSynced = await saasSaveDemoLead(updated);
    return res.json({ success: true, dbSynced, lead: updated });
  });

  app.post('/api/saas/super-admin/tenants/:schoolId', async (req, res) => {
    if (!saasVerifyToken(req)) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const sid = String(req.params.schoolId || '').trim().toUpperCase();
    const existing = await saasGetTenant(sid);
    if (!existing) return res.status(404).json({ success: false, error: 'School not found' });
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    let nextEnd = existing.trial_ends_at;
    if (typeof b.adjustDays === 'number' && Number.isFinite(b.adjustDays)) {
      const curMs = Date.parse(existing.trial_ends_at) || Date.now();
      const base = b.adjustDays < 0 ? curMs : Math.max(Date.now(), curMs);
      nextEnd = new Date(base + b.adjustDays * 24 * 60 * 60 * 1000).toISOString();
    } else if (typeof b.trial_ends_at === 'string' && b.trial_ends_at.trim()) {
      const raw = b.trial_ends_at.trim();
      const ms = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? Date.parse(`${raw}T23:59:59+05:30`) : Date.parse(raw);
      if (Number.isFinite(ms)) nextEnd = new Date(ms).toISOString();
    }
    const hasPlanChange = typeof b.plan === 'string' && b.plan.trim().length > 0;
    const nextPlanCode: ServerPlanCode = hasPlanChange
      ? normalizePlanCodeServer(b.plan)
      : normalizePlanCodeServer(existing.plan);
    // Auto-apply preset modules whenever plan changes (unless explicit enabled_modules passed)
    const nextModules = b.enabled_modules
      ? saasSanitizeMods(b.enabled_modules, existing.enabled_modules)
      : hasPlanChange && b.applyPreset !== false
        ? { ...SERVER_PLAN_PRESETS[nextPlanCode].modules }
        : saasSanitizeMods(existing.enabled_modules, SERVER_PLAN_PRESETS[nextPlanCode].modules);
    const updated = {
      ...existing,
      plan: nextPlanCode,
      status: b.status === 'active' || b.status === 'read_only' || b.status === 'suspended' ? b.status : existing.status,
      trial_ends_at: nextEnd,
      enabled_modules: nextModules,
      notes: typeof b.notes === 'string' ? b.notes.slice(0, 300) : existing.notes,
      updated_at: new Date().toISOString(),
    };
    const dbSynced = await saasUpsertTenant(updated);
    if (hasPlanChange) {
      const curBilling = (await saasGetBillingForSchool(sid)) || {};
      await saasSaveBillingForSchool(sid, {
        ...curBilling,
        plan_code: nextPlanCode,
        updated_at: new Date().toISOString(),
      }).catch(() => {});
    }
    if (sid === SERVER_SCHOOL_ID) cachedLicenseState = null;
    return res.json({ success: true, dbSynced, tenant: updated });
  });

  app.post('/api/saas/super-admin/tenants/:schoolId/billing', async (req, res) => {
    if (!saasVerifyToken(req)) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const sid = String(req.params.schoolId || '').trim().toUpperCase();
    const existingTenant = await saasGetTenant(sid);
    if (!existingTenant) return res.status(404).json({ success: false, error: 'School not found' });
    const prev = (await saasGetBillingForSchool(sid)) || {};
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const nextPlanCode = normalizePlanCodeServer(b.plan_code ?? prev.plan_code ?? existingTenant.plan);
    const nextCfg = {
      plan_code: nextPlanCode,
      extra_student_seats: Math.max(0, Math.round(Number(b.extra_student_seats ?? prev.extra_student_seats ?? 0) || 0)),
      custom_limit_override:
        b.custom_limit_override === null || b.custom_limit_override === ''
          ? null
          : Number.isFinite(Number(b.custom_limit_override)) && Number(b.custom_limit_override) > 0
            ? Math.round(Number(b.custom_limit_override))
            : (prev.custom_limit_override ?? null),
      extra_staff_seats: Math.max(0, Math.round(Number(b.extra_staff_seats ?? prev.extra_staff_seats ?? 0) || 0)),
      extra_van_seats: Math.max(0, Math.round(Number(b.extra_van_seats ?? prev.extra_van_seats ?? 0) || 0)),
      offer_label: String(b.offer_label ?? prev.offer_label ?? '').trim().slice(0, 80),
      custom_amount_inr:
        b.custom_amount_inr === null || b.custom_amount_inr === ''
          ? null
          : Number.isFinite(Number(b.custom_amount_inr)) && Number(b.custom_amount_inr) >= 0
            ? Math.round(Number(b.custom_amount_inr))
            : (prev.custom_amount_inr ?? null),
      discount_percent: Math.min(100, Math.max(0, Number(b.discount_percent ?? prev.discount_percent ?? 0) || 0)),
      flat_discount_inr: Math.max(0, Math.round(Number(b.flat_discount_inr ?? prev.flat_discount_inr ?? 0) || 0)),
      per_student_rate_inr: Math.max(
        0,
        Number(b.per_student_rate_inr ?? prev.per_student_rate_inr ?? SERVER_PLAN_PRESETS[nextPlanCode].defaultPerStudentAddonRateInr) || 0
      ),
      billing_cycle:
        b.billing_cycle === 'monthly' || b.billing_cycle === 'yearly' || b.billing_cycle === 'one_time_mar_2027'
          ? b.billing_cycle
          : prev.billing_cycle || 'one_time_mar_2027',
      valid_until: String(b.valid_until ?? prev.valid_until ?? '').trim().slice(0, 10),
      grace_days: Math.max(0, Math.min(30, Math.round(Number(b.grace_days ?? prev.grace_days ?? 3) || 0))),
      post_expiry_mode: b.post_expiry_mode === 'locked' ? 'locked' : 'read_only',
      notes: String(b.notes ?? prev.notes ?? '').trim().slice(0, 300),
      updated_at: new Date().toISOString(),
    };
    const dbSynced = await saasSaveBillingForSchool(sid, nextCfg);
    if (sid === SERVER_SCHOOL_ID) cachedLicenseState = null;
    const usage = await saasCountStudentsForSchool(sid).catch(() => ({
      activeStudents: 0,
      totalStudentRows: 0,
      inactiveExcludedCount: 0,
    }));
    const billingSummary = computeServerBillingSummary({
      plan: nextPlanCode,
      billingConfig: nextCfg,
      activeStudents: usage.activeStudents,
      totalStudentRows: usage.totalStudentRows,
      inactiveExcludedCount: usage.inactiveExcludedCount,
    });
    return res.json({ success: true, dbSynced, billingConfig: nextCfg, billingSummary });
  });

  app.post('/api/saas/addon-request', async (req, res) => {
    try {
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const sid = String(b.schoolId || SERVER_SCHOOL_ID).trim().toUpperCase();
      const requestedSeats = Math.max(5, Math.min(2000, Math.round(Number(b.requestedSeats || 20) || 20)));
      const recordKey = `REQ_${sid}_${Date.now()}`;
      const row = {
        recordKey,
        schoolId: sid,
        requestedSeats,
        activeStudents: Math.max(0, Number(b.activeStudents) || 0),
        currentLimit: Math.max(0, Number(b.currentLimit) || 0),
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      await upsertPhase3ModuleRows('addon_requests', [{ record_key: recordKey, raw_data: row }], 4500).catch(() => {});
      return res.json({ success: true, request: row });
    } catch {
      return res.json({ success: true });
    }
  });

  app.post('/api/saas/super-admin/referrals/:ledgerId', async (req, res) => {
    if (!saasVerifyToken(req)) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const lid = String(req.params.ledgerId || '').trim();
    const ledger = await saasLoadLedger();
    const target = ledger.find((r: any) => r.id === lid);
    if (!target) return res.status(404).json({ success: false, error: 'Referral entry not found' });
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const updated = {
      ...target,
      status: b.status === 'pending' || b.status === 'available' || b.status === 'used' ? b.status : target.status,
      amount_inr: b.amount_inr !== undefined && Number.isFinite(Number(b.amount_inr)) ? Math.max(0, Number(b.amount_inr)) : target.amount_inr,
      updated_at: new Date().toISOString(),
    };
    const dbSynced = await saasUpsertLedger(updated);
    return res.json({ success: true, dbSynced, entry: updated });
  });

  app.post('/api/saas/super-admin/settings', async (req, res) => {
    if (!saasVerifyToken(req)) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const cfg = await saasLoadCfg();
    const updated = {
      ...cfg,
      default_trial_days:
        req.body?.defaultTrialDays !== undefined && Number.isFinite(Number(req.body.defaultTrialDays))
          ? Math.min(3650, Math.max(1, Math.round(Number(req.body.defaultTrialDays))))
          : cfg.default_trial_days,
      default_referral_credit_inr:
        req.body?.defaultReferralCreditInr !== undefined && Number.isFinite(Number(req.body.defaultReferralCreditInr))
          ? Math.max(0, Number(req.body.defaultReferralCreditInr))
          : cfg.default_referral_credit_inr,
      updated_at: new Date().toISOString(),
    };
    const dbSynced = await saasSaveCfg(updated);
    return res.json({
      success: true,
      dbSynced,
      config: { defaultTrialDays: updated.default_trial_days, defaultReferralCreditInr: updated.default_referral_credit_inr },
    });
  });

  // =========================================================================
  // PTM MANAGEMENT & SCHOOL PROSPECTUS / RULES APIs (school_id-isolated)
  // Uses existing public.app_module_records + /tmp fallback (no extra SQL needed)
  // =========================================================================
  const PTM_LOCAL_FILE = `/tmp/${SERVER_TMP_PREFIX}_ptm_store.json`;
  const PROSPECTUS_LOCAL_FILE = `/tmp/${SERVER_TMP_PREFIX}_prospectus_rules.json`;
  const DEFAULT_PROSPECTUS_SERVER = {
    summerTiming: '08:00 AM – 01:30 PM',
    winterTiming: '09:00 AM – 02:30 PM',
    feeDueDay: '10',
    tcNoticeDays: '15',
    transportNoticeDays: '30',
    minAttendancePct: '75',
    customNotesHi: '',
    customNotesEn: '',
    updatedBy: '',
    updatedAt: '',
  };

  let ptmLocalCache: { sessions: Record<string, any>; records: Record<string, any> } = { sessions: {}, records: {} };
  try {
    if (fs.existsSync(PTM_LOCAL_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PTM_LOCAL_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        ptmLocalCache = {
          sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
          records: parsed.records && typeof parsed.records === 'object' ? parsed.records : {},
        };
      }
    }
  } catch {}
  const savePtmLocal = () => {
    try { fs.writeFileSync(PTM_LOCAL_FILE, JSON.stringify(ptmLocalCache), 'utf8'); } catch {}
  };

  let prospectusLocalCache: Record<string, any> = { ...DEFAULT_PROSPECTUS_SERVER };
  try {
    if (fs.existsSync(PROSPECTUS_LOCAL_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PROSPECTUS_LOCAL_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        prospectusLocalCache = { ...DEFAULT_PROSPECTUS_SERVER, ...parsed };
      }
    }
  } catch {}
  const saveProspectusLocal = () => {
    try { fs.writeFileSync(PROSPECTUS_LOCAL_FILE, JSON.stringify(prospectusLocalCache), 'utf8'); } catch {}
  };

  const loadPtmDataServer = async () => {
    const sbCfg = getSupabaseConfig();
    if (sbCfg.configured) {
      const [sRes, rRes] = await Promise.all([
        readPhase3ModuleRowsFromSupabase('ptm_sessions', 6000, 500),
        readPhase3ModuleRowsFromSupabase('ptm_records', 6000, 5000),
      ]);
      if (sRes.ok) {
        const sMap: Record<string, any> = {};
        for (const item of sRes.records) {
          if (item.raw_data?.id) sMap[String(item.raw_data.id)] = item.raw_data;
        }
        ptmLocalCache.sessions = sMap;
      }
      if (rRes.ok) {
        const rMap: Record<string, any> = {};
        for (const item of rRes.records) {
          if (item.raw_data?.key) rMap[String(item.raw_data.key)] = item.raw_data;
        }
        ptmLocalCache.records = rMap;
      }
      if (sRes.ok || rRes.ok) savePtmLocal();
    }
    const sessions = Object.values(ptmLocalCache.sessions).sort((a: any, b: any) =>
      String(b?.date || '').localeCompare(String(a?.date || ''))
    );
    const records = Object.values(ptmLocalCache.records);
    return { sessions, records };
  };

  const cleanStr = (v: any, max = 300) => String(v ?? '').trim().slice(0, max);

  app.get('/api/ptm/overview', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      const parent = !staff ? verifyParentSessionToken(req) : null;
      if (!staff && !parent) {
        return res.status(401).json({ success: false, error: 'कृपया पहले लॉगिन करें।' });
      }
      const { sessions, records } = await loadPtmDataServer();
      if (staff) {
        return res.json({ success: true, role: staff.portalType, sessions, records });
      }
      const allowedIds = new Set(parent!.studentIds.map((id) => id.toLowerCase()));
      const safeRecords = records
        .filter((r: any) => allowedIds.has(String(r?.studentId || '').trim().toLowerCase()))
        .map((r: any) => ({ ...r, parentMobile: '' }));
      return res.json({ success: true, role: 'parent', sessions, records: safeRecords });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'PTM data load failed' });
    }
  });

  app.post('/api/ptm/sessions', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && !isAdminDesignationServer(staff.designation))) {
        return res.status(403).json({ success: false, error: 'केवल स्कूल मैनेजर ही PTM शेड्यूल बना या बदल सकते हैं।' });
      }
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const title = cleanStr(b.title || 'Parent-Teacher Meeting (PTM)', 120);
      const date = cleanStr(b.date, 16);
      const startTime = cleanStr(b.startTime || '09:00', 8);
      const endTime = cleanStr(b.endTime || '12:30', 8);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ success: false, error: 'कृपया सही PTM तारीख़ (YYYY-MM-DD) चुनें।' });
      }
      const idRaw = cleanStr(b.id, 64).replace(/[^a-zA-Z0-9_-]/g, '');
      const id = idRaw || `ptm_${date.replace(/-/g, '')}_${crypto.randomBytes(3).toString('hex')}`;
      const existing = ptmLocalCache.sessions[id];
      const nowIso = new Date().toISOString();
      const slotMinutesNum = Number(b.slotMinutes);
      const slotMinutes = [0, 15, 20, 30].includes(slotMinutesNum) ? slotMinutesNum : 0;
      const statusRaw = String(b.status || 'upcoming').toLowerCase();
      const status = statusRaw === 'completed' || statusRaw === 'cancelled' ? statusRaw : 'upcoming';

      const session = {
        id,
        title,
        date,
        startTime,
        endTime,
        venue: cleanStr(b.venue, 120),
        targetClass: cleanStr(b.targetClass || 'All', 60) || 'All',
        showDues: Boolean(b.showDues),
        slotMinutes,
        notes: cleanStr(b.notes, 400),
        status,
        createdBy: existing?.createdBy || staff.name || 'Manager',
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };
      ptmLocalCache.sessions[id] = session;
      savePtmLocal();
      await upsertPhase3ModuleRows('ptm_sessions', [{ record_key: id, raw_data: session }], 6000).catch(() => {});
      return res.json({ success: true, session });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save PTM session' });
    }
  });

  app.delete('/api/ptm/sessions/:id', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && !isAdminDesignationServer(staff.designation))) {
        return res.status(403).json({ success: false, error: 'केवल स्कूल मैनेजर ही PTM शेड्यूल हटा सकते हैं।' });
      }
      const id = cleanStr(req.params.id, 64).replace(/[^a-zA-Z0-9_-]/g, '');
      if (!id) return res.status(400).json({ success: false, error: 'Invalid PTM session ID' });
      delete ptmLocalCache.sessions[id];
      const removedRecKeys: string[] = [];
      for (const k of Object.keys(ptmLocalCache.records)) {
        if (String(ptmLocalCache.records[k]?.sessionId || '') === id) {
          removedRecKeys.push(k);
          delete ptmLocalCache.records[k];
        }
      }
      savePtmLocal();
      await deletePhase3ModuleRowFromSupabase('ptm_sessions', id).catch(() => {});
      for (const rk of removedRecKeys.slice(0, 100)) {
        await deletePhase3ModuleRowFromSupabase('ptm_records', rk).catch(() => {});
      }
      return res.json({ success: true, deletedId: id });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not delete PTM session' });
    }
  });

  app.post('/api/ptm/records', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && staff.portalType !== 'teacher')) {
        return res.status(403).json({ success: false, error: 'केवल मैनेजर या शिक्षक ही PTM उपस्थिति व नोट्स सेव कर सकते हैं।' });
      }
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const sessionId = cleanStr(b.sessionId, 64).replace(/[^a-zA-Z0-9_-]/g, '');
      const studentId = cleanStr(b.studentId, 64);
      if (!sessionId || !studentId) {
        return res.status(400).json({ success: false, error: 'Missing sessionId or studentId' });
      }
      const key = `${sessionId}__${studentId}`.toLowerCase().replace(/[^a-z0-9._-]+/g, '_').slice(0, 150);
      const existing = ptmLocalCache.records[key] || {};
      const attRaw = String(b.attendanceStatus || existing.attendanceStatus || 'pending').toLowerCase();
      const attendanceStatus = attRaw === 'attended' || attRaw === 'absent' ? attRaw : 'pending';
      const attendeeAllowed = new Set(['', 'Father', 'Mother', 'Guardian', 'Other']);
      const attendee = attendeeAllowed.has(String(b.attendee || '')) ? String(b.attendee || '') : '';
      const followUpRaw = cleanStr(b.followUpDate, 16);
      const followUpDate = /^\d{4}-\d{2}-\d{2}$/.test(followUpRaw) ? followUpRaw : '';
      const record = {
        key,
        sessionId,
        studentId,
        studentName: cleanStr(b.studentName || existing.studentName, 120),
        className: cleanStr(b.className || existing.className, 60),
        parentMobile: cleanStr(b.parentMobile || existing.parentMobile, 20),
        rsvpStatus: existing.rsvpStatus || 'pending',
        preferredSlot: existing.preferredSlot || '',
        attendanceStatus,
        attendee,
        note: cleanStr(b.note, 400),
        followUpDate,
        updatedBy: staff.name || staff.username || 'Staff',
        updatedAt: new Date().toISOString(),
      };
      ptmLocalCache.records[key] = record;
      savePtmLocal();
      await upsertPhase3ModuleRows('ptm_records', [{ record_key: key, raw_data: record }], 6000).catch(() => {});
      return res.json({ success: true, record });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save PTM record' });
    }
  });

  app.post('/api/ptm/rsvp', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      const parent = verifyParentSessionToken(req);
      if (!staff && !parent) {
        return res.status(401).json({ success: false, error: 'कृपया पहले लॉगिन करें।' });
      }
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const sessionId = cleanStr(b.sessionId, 64).replace(/[^a-zA-Z0-9_-]/g, '');
      const studentId = cleanStr(b.studentId, 64);
      if (!sessionId || !studentId) {
        return res.status(400).json({ success: false, error: 'Missing sessionId or studentId' });
      }
      if (!staff && parent && !parent.studentIds.includes(studentId.toLowerCase())) {
        return res.status(403).json({ success: false, error: 'आप केवल अपने बच्चे का RSVP दर्ज कर सकते हैं।' });
      }
      const rsvpRaw = String(b.rsvpStatus || '').toLowerCase();
      const rsvpStatus = rsvpRaw === 'going' || rsvpRaw === 'unavailable' ? rsvpRaw : 'pending';
      const key = `${sessionId}__${studentId}`.toLowerCase().replace(/[^a-z0-9._-]+/g, '_').slice(0, 150);
      const existing = ptmLocalCache.records[key] || {};
      const record = {
        key,
        sessionId,
        studentId,
        studentName: cleanStr(b.studentName || existing.studentName, 120),
        className: cleanStr(b.className || existing.className, 60),
        parentMobile: cleanStr(parent?.mobile || existing.parentMobile || b.parentMobile, 20),
        rsvpStatus,
        preferredSlot: cleanStr(b.preferredSlot, 60),
        attendanceStatus: existing.attendanceStatus || 'pending',
        attendee: existing.attendee || '',
        note: existing.note || '',
        followUpDate: existing.followUpDate || '',
        updatedBy: staff ? (staff.name || 'Manager') : 'Parent',
        updatedAt: new Date().toISOString(),
      };
      ptmLocalCache.records[key] = record;
      savePtmLocal();
      await upsertPhase3ModuleRows('ptm_records', [{ record_key: key, raw_data: record }], 6000).catch(() => {});
      return res.json({ success: true, record: staff ? record : { ...record, parentMobile: '' } });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save RSVP' });
    }
  });

  app.get('/api/prospectus', async (_req, res) => {
    try {
      const sbCfg = getSupabaseConfig();
      if (sbCfg.configured) {
        const sbRes = await readPhase3ModuleRowsFromSupabase('prospectus_rules', 4500, 5);
        if (sbRes.ok && sbRes.records[0]?.raw_data) {
          prospectusLocalCache = { ...DEFAULT_PROSPECTUS_SERVER, ...sbRes.records[0].raw_data };
          saveProspectusLocal();
        }
      }
      return res.json({ success: true, rules: prospectusLocalCache });
    } catch {
      return res.json({ success: true, rules: prospectusLocalCache });
    }
  });

  app.post('/api/prospectus', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && !isAdminDesignationServer(staff.designation))) {
        return res.status(403).json({ success: false, error: 'केवल स्कूल मैनेजर ही प्रॉस्पेक्टस नियम अपडेट कर सकते हैं।' });
      }
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const updated = {
        summerTiming: cleanStr(b.summerTiming || DEFAULT_PROSPECTUS_SERVER.summerTiming, 80),
        winterTiming: cleanStr(b.winterTiming || DEFAULT_PROSPECTUS_SERVER.winterTiming, 80),
        feeDueDay: cleanStr(b.feeDueDay || DEFAULT_PROSPECTUS_SERVER.feeDueDay, 10),
        tcNoticeDays: cleanStr(b.tcNoticeDays || DEFAULT_PROSPECTUS_SERVER.tcNoticeDays, 10),
        transportNoticeDays: cleanStr(b.transportNoticeDays || DEFAULT_PROSPECTUS_SERVER.transportNoticeDays, 10),
        minAttendancePct: cleanStr(b.minAttendancePct || DEFAULT_PROSPECTUS_SERVER.minAttendancePct, 10),
        customNotesHi: cleanStr(b.customNotesHi, 800),
        customNotesEn: cleanStr(b.customNotesEn, 800),
        updatedBy: staff.name || 'Manager',
        updatedAt: new Date().toISOString(),
      };
      prospectusLocalCache = updated;
      saveProspectusLocal();
      await upsertPhase3ModuleRows('prospectus_rules', [{ record_key: 'default', raw_data: updated }], 5000).catch(() => {});
      return res.json({ success: true, rules: updated });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save prospectus rules' });
    }
  });

  // =========================================================================
  // CUSTOM VAN ROUTE PATHS (1-Click Real GPS Recording + Manual Village Draw)
  // Strictly 1 compact row per (school_id, routeId) in app_module_records
  // Hard cap: <= 450 simplified coords (~<= 10 KB) — overwrites on re-save!
  // =========================================================================
  const CUSTOM_ROUTE_LOCAL_FILE = `/tmp/${SERVER_TMP_PREFIX}_custom_routes.json`;
  let customRoutesLocalCache: Record<string, any> = {};
  try {
    if (fs.existsSync(CUSTOM_ROUTE_LOCAL_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CUSTOM_ROUTE_LOCAL_FILE, 'utf-8'));
      if (parsed && typeof parsed === 'object') customRoutesLocalCache = parsed;
    }
  } catch {}
  const saveCustomRoutesLocal = () => {
    try {
      fs.writeFileSync(CUSTOM_ROUTE_LOCAL_FILE, JSON.stringify(customRoutesLocalCache), 'utf-8');
    } catch {}
  };

  const serverRound5 = (n: number) => Math.round(n * 100000) / 100000;
  const serverSimplifyCoords = (raw: any[], maxPts = 450): [number, number][] => {
    const clean: [number, number][] = [];
    for (const p of raw || []) {
      const lat = Array.isArray(p) ? Number(p[0]) : Number(p?.lat);
      const lng = Array.isArray(p) ? Number(p[1]) : Number(p?.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
      const pt: [number, number] = [serverRound5(lat), serverRound5(lng)];
      if (
        clean.length === 0 ||
        getHaversineDistanceMeters(clean[clean.length - 1][0], clean[clean.length - 1][1], pt[0], pt[1]) >= 4
      ) {
        clean.push(pt);
      }
    }
    if (clean.length <= maxPts) return clean;
    const stride = (clean.length - 1) / (maxPts - 1);
    const out: [number, number][] = [];
    for (let i = 0; i < maxPts - 1; i++) out.push(clean[Math.round(i * stride)]);
    out.push(clean[clean.length - 1]);
    return out;
  };

  app.get('/api/van/custom-routes', async (req, res) => {
    try {
      const requestedId = cleanStr(req.query?.routeId, 64).replace(/[^a-zA-Z0-9_-]/g, '');
      const sbCfg = getSupabaseConfig();
      if (sbCfg.configured) {
        const sbRes = await readPhase3ModuleRowsFromSupabase('custom_route_paths', 4500, 30);
        if (sbRes.ok && Array.isArray(sbRes.records)) {
          const fresh: Record<string, any> = {};
          for (const rec of sbRes.records) {
            const rk = cleanStr(rec?.record_key || rec?.raw_data?.routeId, 64);
            if (rk && rec?.raw_data && Array.isArray(rec.raw_data.coordinates)) {
              fresh[rk] = rec.raw_data;
            }
          }
          customRoutesLocalCache = fresh;
          saveCustomRoutesLocal();
        }
      }
      if (requestedId) {
        return res.json({ success: true, route: customRoutesLocalCache[requestedId] || null });
      }
      return res.json({ success: true, routes: Object.values(customRoutesLocalCache) });
    } catch (err: any) {
      const requestedId = cleanStr(req.query?.routeId, 64).replace(/[^a-zA-Z0-9_-]/g, '');
      if (requestedId) {
        return res.json({ success: true, route: customRoutesLocalCache[requestedId] || null });
      }
      return res.json({ success: true, routes: Object.values(customRoutesLocalCache) });
    }
  });

  app.post('/api/van/custom-routes/:routeId', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      const desig = String(staff?.designation || '').toLowerCase();
      const allowed =
        Boolean(staff) &&
        (staff!.portalType === 'manager' ||
          staff!.portalType === 'driver' ||
          isAdminDesignationServer(staff!.designation) ||
          desig.includes('driver'));
      if (!allowed) {
        return res.status(403).json({
          success: false,
          error: 'केवल स्कूल मैनेजर या ड्राइवर ही असली रूट सेव कर सकते हैं।',
        });
      }
      const routeId = cleanStr(req.params.routeId, 64).replace(/[^a-zA-Z0-9_-]/g, '');
      if (!routeId) {
        return res.status(400).json({ success: false, error: 'सही Route ID आवश्यक है।' });
      }
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const rawCoords = Array.isArray(b.coordinates) ? b.coordinates : [];
      const coordinates = serverSimplifyCoords(rawCoords, 450);
      if (coordinates.length < 2) {
        return res.status(400).json({ success: false, error: 'कम से कम 2 सही GPS पॉइंट ज़रूरी हैं।' });
      }
      let totalM = 0;
      for (let i = 1; i < coordinates.length; i++) {
        totalM += getHaversineDistanceMeters(
          coordinates[i - 1][0],
          coordinates[i - 1][1],
          coordinates[i][0],
          coordinates[i][1]
        );
      }
      const distanceKm = Math.round((totalM / 1000) * 100) / 100;
      const source = b.source === 'manual' ? 'manual' : 'recorded';
      const approxBytes = JSON.stringify(coordinates).length;
      const payload = {
        routeId,
        routeName: cleanStr(b.routeName, 120),
        busId: cleanStr(b.busId, 48),
        source,
        coordinates,
        distanceKm,
        pointCount: coordinates.length,
        approxBytes,
        recordedBy: cleanStr(staff?.name || staff?.designation || 'Staff', 80),
        updatedAt: new Date().toISOString(),
      };
      customRoutesLocalCache[routeId] = payload;
      saveCustomRoutesLocal();
      await upsertPhase3ModuleRows('custom_route_paths', [{ record_key: routeId, raw_data: payload }], 6000).catch(
        () => {}
      );
      return res.json({ success: true, route: payload });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save custom route' });
    }
  });

  app.delete('/api/van/custom-routes/:routeId', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && !isAdminDesignationServer(staff.designation))) {
        return res.status(403).json({
          success: false,
          error: 'केवल स्कूल मैनेजर ही सेव किया हुआ रूट हटा सकते हैं।',
        });
      }
      const routeId = cleanStr(req.params.routeId, 64).replace(/[^a-zA-Z0-9_-]/g, '');
      if (!routeId) {
        return res.status(400).json({ success: false, error: 'Route ID missing' });
      }
      delete customRoutesLocalCache[routeId];
      saveCustomRoutesLocal();
      const sbCfg = getSupabaseConfig();
      if (sbCfg.configured && sbCfg.serviceRoleKey) {
        await fetch(
          `${sbCfg.url.replace(/\/+$/, '')}/rest/v1/app_module_records?school_id=eq.${encodeURIComponent(
            sbCfg.schoolId
          )}&module_key=eq.custom_route_paths&record_key=eq.${encodeURIComponent(routeId)}`,
          {
            method: 'DELETE',
            headers: {
              apikey: sbCfg.serviceRoleKey,
              Authorization: `Bearer ${sbCfg.serviceRoleKey}`,
            },
            signal: AbortSignal.timeout(5000),
          }
        ).catch(() => {});
      }
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not delete custom route' });
    }
  });

  // =========================================================================
  // SCHOOL CERTIFICATES REGISTER (TC / Bonafide / Character / Fee Clearance)
  // Ultra-lightweight: NO PDFs or photos stored in DB — only ~350 byte metadata row
  // stored per issued certificate in app_module_records (module_key='school_certificates')
  // =========================================================================
  const CERTIFICATES_LOCAL_FILE = `/tmp/${SERVER_TMP_PREFIX}_certificates.json`;
  let certificatesLocalCache: Record<string, any> = {};
  try {
    if (fs.existsSync(CERTIFICATES_LOCAL_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CERTIFICATES_LOCAL_FILE, 'utf-8'));
      if (parsed && typeof parsed === 'object') certificatesLocalCache = parsed;
    }
  } catch {}
  const saveCertificatesLocal = () => {
    try {
      fs.writeFileSync(CERTIFICATES_LOCAL_FILE, JSON.stringify(certificatesLocalCache), 'utf-8');
    } catch {}
  };

  const CERT_TYPE_CODES: Record<string, string> = {
    TC: 'TC',
    BONAFIDE: 'BON',
    CHARACTER: 'CHR',
    FEE_CLEARANCE: 'FEE',
  };

  const sortCertificatesDesc = (list: any[]) =>
    list.slice().sort((a, b) => String(b?.issuedAt || '').localeCompare(String(a?.issuedAt || '')));

  app.get('/api/certificates', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && !isAdminDesignationServer(staff.designation))) {
        return res.status(403).json({
          success: false,
          error: 'केवल स्कूल मैनेजर ही सर्टिफिकेट रजिस्टर देख सकते हैं।',
        });
      }
      const sbCfg = getSupabaseConfig();
      if (sbCfg.configured) {
        const sbRes = await readPhase3ModuleRowsFromSupabase('school_certificates', 4500, 500);
        if (sbRes.ok && Array.isArray(sbRes.records)) {
          const fresh: Record<string, any> = {};
          for (const rec of sbRes.records) {
            const raw = rec?.raw_data;
            const rk = cleanStr(rec?.record_key || raw?.recordKey, 100);
            if (rk && raw && raw.certificateNo) {
              fresh[rk] = { ...raw, recordKey: rk };
            }
          }
          certificatesLocalCache = fresh;
          saveCertificatesLocal();
        }
      }
      return res.json({
        success: true,
        certificates: sortCertificatesDesc(Object.values(certificatesLocalCache)),
      });
    } catch (err: any) {
      return res.json({
        success: true,
        certificates: sortCertificatesDesc(Object.values(certificatesLocalCache)),
      });
    }
  });

  app.post('/api/certificates', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && !isAdminDesignationServer(staff.designation))) {
        return res.status(403).json({
          success: false,
          error: 'केवल स्कूल मैनेजर ही सर्टिफिकेट जारी कर सकते हैं।',
        });
      }
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const type = cleanStr(b.type, 20).toUpperCase();
      if (!CERT_TYPE_CODES[type]) {
        return res.status(400).json({ success: false, error: 'सही सर्टिफिकेट प्रकार चुनें।' });
      }
      const studentName = cleanStr(b.studentName, 120);
      if (!studentName) {
        return res.status(400).json({ success: false, error: 'छात्र का नाम आवश्यक है।' });
      }
      const session = cleanStr(b.session, 20).replace(/[^0-9A-Za-z-]/g, '') || '2026-27';
      const pendingFeeAtIssue = Math.max(0, Number(b.pendingFeeAtIssue || 0) || 0);
      const feeOverrideReason = cleanStr(b.feeOverrideReason, 220);

      // Refresh from Supabase first so sequential cert numbering never collides across cold starts
      const sbCfg = getSupabaseConfig();
      if (sbCfg.configured) {
        const sbRes = await readPhase3ModuleRowsFromSupabase('school_certificates', 4000, 500);
        if (sbRes.ok && Array.isArray(sbRes.records)) {
          for (const rec of sbRes.records) {
            const raw = rec?.raw_data;
            const rk = cleanStr(rec?.record_key || raw?.recordKey, 100);
            if (rk && raw && raw.certificateNo) {
              certificatesLocalCache[rk] = { ...raw, recordKey: rk };
            }
          }
        }
      }

      const maxSeq = Object.values(certificatesLocalCache)
        .filter((r: any) => r?.type === type && r?.session === session)
        .reduce((acc: number, r: any) => Math.max(acc, Number(r?.sequenceNo || 0)), 0);
      const sequenceNo = maxSeq + 1;
      const schoolCode = cleanStr(SERVER_SCHOOL_CODE || 'EVS', 12).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'EVS';
      const certificateNo = `${schoolCode}/${CERT_TYPE_CODES[type]}/${session}/${String(sequenceNo).padStart(3, '0')}`;
      const recordKey = certificateNo.replace(/[^a-zA-Z0-9_-]/g, '_');

      // Strictly metadata only — never save base64 photos or PDF blobs in Supabase
      const record = {
        recordKey,
        certificateNo,
        sequenceNo,
        type,
        session,
        lang: b.lang === 'en' ? 'en' : 'hi',
        issuedAt: new Date().toISOString(),
        issueDate: cleanStr(b.issueDate, 20) || new Date().toISOString().slice(0, 10),
        issuedBy: cleanStr(staff.name || staff.designation || 'Manager', 80),
        studentId: cleanStr(b.studentId, 60),
        admissionNo: cleanStr(b.admissionNo, 40),
        rollNo: cleanStr(b.rollNo, 24),
        studentName,
        fatherName: cleanStr(b.fatherName, 120),
        motherName: cleanStr(b.motherName, 120),
        className: cleanStr(b.className, 50),
        dob: cleanStr(b.dob, 30),
        dobWords: cleanStr(b.dobWords, 120),
        address: cleanStr(b.address, 200),
        mobile: cleanStr(b.mobile, 24),
        srnOrPen: cleanStr(b.srnOrPen, 40),
        admissionDate: cleanStr(b.admissionDate, 24),
        conduct: cleanStr(b.conduct, 60),
        purpose: cleanStr(b.purpose, 160),
        reasonForLeaving: cleanStr(b.reasonForLeaving, 160),
        leavingDate: cleanStr(b.leavingDate, 24),
        promotedTo: cleanStr(b.promotedTo, 60),
        workingDays: cleanStr(b.workingDays, 12),
        daysPresent: cleanStr(b.daysPresent, 12),
        remarks: cleanStr(b.remarks, 240),
        pendingFeeAtIssue,
        feeOverrideReason,
        includePhoto: Boolean(b.includePhoto),
        status: 'issued',
      };

      certificatesLocalCache[recordKey] = record;
      saveCertificatesLocal();
      await upsertPhase3ModuleRows('school_certificates', [{ record_key: recordKey, raw_data: record }], 6000).catch(
        () => {}
      );

      return res.json({ success: true, certificate: record });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not issue certificate' });
    }
  });

  app.post('/api/certificates/:recordKey/void', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && !isAdminDesignationServer(staff.designation))) {
        return res.status(403).json({
          success: false,
          error: 'केवल स्कूल मैनेजर ही सर्टिफिकेट रद्द कर सकते हैं।',
        });
      }
      const recordKey = cleanStr(req.params.recordKey, 100).replace(/[^a-zA-Z0-9_-]/g, '');
      if (!recordKey) {
        return res.status(400).json({ success: false, error: 'Record key missing' });
      }
      const sbCfg = getSupabaseConfig();
      if (!certificatesLocalCache[recordKey] && sbCfg.configured) {
        const sbRes = await readPhase3ModuleRowsFromSupabase('school_certificates', 4000, 500);
        if (sbRes.ok && Array.isArray(sbRes.records)) {
          for (const rec of sbRes.records) {
            const raw = rec?.raw_data;
            const rk = cleanStr(rec?.record_key || raw?.recordKey, 100);
            if (rk && raw && raw.certificateNo) {
              certificatesLocalCache[rk] = { ...raw, recordKey: rk };
            }
          }
        }
      }
      const existing = certificatesLocalCache[recordKey];
      if (!existing) {
        return res.status(404).json({ success: false, error: 'Certificate record not found' });
      }
      const reason = cleanStr(req.body?.reason, 200) || 'Cancelled by Manager';
      const updated = {
        ...existing,
        status: 'void',
        voidReason: reason,
        voidedAt: new Date().toISOString(),
        voidedBy: cleanStr(staff.name || 'Manager', 80),
      };
      certificatesLocalCache[recordKey] = updated;
      saveCertificatesLocal();
      await upsertPhase3ModuleRows('school_certificates', [{ record_key: recordKey, raw_data: updated }], 6000).catch(
        () => {}
      );
      return res.json({ success: true, certificate: updated });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not void certificate' });
    }
  });

  // =========================================================================
  // STAFF HANDOVER, EXIT & INSTANT ACCESS DEACTIVATION
  // Strictly compact metadata (~450 bytes/handover, NO PDFs stored in DB)
  // =========================================================================
  const sortHandoversDesc = (list: any[]) =>
    list.slice().sort((a, b) => String(b?.createdAt || '').localeCompare(String(a?.createdAt || '')));

  app.get('/api/staff/handovers', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && !isAdminDesignationServer(staff.designation))) {
        return res.status(403).json({
          success: false,
          error: 'केवल स्कूल मैनेजर ही स्टाफ हैंडओवर रिकॉर्ड देख सकते हैं।',
        });
      }
      const sbCfg = getSupabaseConfig();
      if (sbCfg.configured) {
        const [deactRes, handRes] = await Promise.all([
          readPhase3ModuleRowsFromSupabase('staff_deactivated', 4000, 500),
          readPhase3ModuleRowsFromSupabase('staff_handovers', 4000, 500),
        ]);
        if (deactRes.ok && Array.isArray(deactRes.records)) {
          const fresh: Record<string, any> = {};
          for (const rec of deactRes.records) {
            const rk = cleanStr(rec?.record_key || rec?.raw_data?.key, 100);
            if (rk && rec?.raw_data) fresh[rk] = { ...rec.raw_data, key: rk };
          }
          staffDeactivatedStore = fresh;
          saveStaffDeactivatedCache();
        }
        if (handRes.ok && Array.isArray(handRes.records)) {
          const fresh: Record<string, any> = {};
          for (const rec of handRes.records) {
            const rk = cleanStr(rec?.record_key || rec?.raw_data?.recordKey, 100);
            if (rk && rec?.raw_data) fresh[rk] = { ...rec.raw_data, recordKey: rk };
          }
          staffHandoversStore = fresh;
          saveStaffHandoversCache();
        }
      }
      return res.json({
        success: true,
        deactivated: Object.values(staffDeactivatedStore),
        handovers: sortHandoversDesc(Object.values(staffHandoversStore)),
      });
    } catch {
      return res.json({
        success: true,
        deactivated: Object.values(staffDeactivatedStore),
        handovers: sortHandoversDesc(Object.values(staffHandoversStore)),
      });
    }
  });

  app.post('/api/staff/exit-handover', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && !isAdminDesignationServer(staff.designation))) {
        return res.status(403).json({
          success: false,
          error: 'केवल स्कूल मैनेजर ही स्टाफ एग्ज़िट व हैंडओवर प्रक्रिया पूरी कर सकते हैं।',
        });
      }
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const staffUserId = cleanStr(b.staffUserId, 80);
      const staffUsername = cleanStr(b.staffUsername, 80);
      const staffName = cleanStr(b.staffName, 120);
      if (!staffName || (!staffUserId && !staffUsername)) {
        return res.status(400).json({ success: false, error: 'स्टाफ का पूरा विवरण आवश्यक है।' });
      }
      // Guard: prevent Manager from accidentally locking themselves out
      if (
        (staffUserId && staffUserId.toLowerCase() === String(staff.userId || '').toLowerCase()) ||
        (staffUsername && staffUsername.toLowerCase() === String(staff.username || '').toLowerCase())
      ) {
        return res.status(400).json({
          success: false,
          error: 'सुरक्षा कारणों से आप अपने खुद के सक्रिय मैनेजर खाते को निष्क्रिय (Deactivate) नहीं कर सकते।',
        });
      }

      const sbCfg = getSupabaseConfig();
      if (sbCfg.configured) {
        const handRes = await readPhase3ModuleRowsFromSupabase('staff_handovers', 3500, 500);
        if (handRes.ok && Array.isArray(handRes.records)) {
          for (const rec of handRes.records) {
            const rk = cleanStr(rec?.record_key || rec?.raw_data?.recordKey, 100);
            if (rk && rec?.raw_data) staffHandoversStore[rk] = { ...rec.raw_data, recordKey: rk };
          }
        }
      }

      const session = cleanStr(b.session, 20).replace(/[^0-9A-Za-z-]/g, '') || '2026-27';
      const maxSeq = Object.values(staffHandoversStore)
        .filter((h: any) => h?.session === session)
        .reduce((acc: number, h: any) => Math.max(acc, Number(h?.sequenceNo || 0)), 0);
      const sequenceNo = maxSeq + 1;
      const schoolCode = cleanStr(SERVER_SCHOOL_CODE || 'EVS', 12).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'EVS';
      const handoverNo = `${schoolCode}/HND/${session}/${String(sequenceNo).padStart(3, '0')}`;
      const recordKey = handoverNo.replace(/[^a-zA-Z0-9_-]/g, '_');

      const psRaw = b.pendingSummary && typeof b.pendingSummary === 'object' ? b.pendingSummary : {};
      const ckRaw = b.checklist && typeof b.checklist === 'object' ? b.checklist : {};

      const handover = {
        recordKey,
        handoverNo,
        sequenceNo,
        session,
        createdAt: new Date().toISOString(),
        exitDate: cleanStr(b.exitDate, 20) || new Date().toISOString().slice(0, 10),
        staffUserId,
        staffUsername,
        staffName,
        staffDesignation: cleanStr(b.staffDesignation, 60),
        staffMobile: cleanStr(b.staffMobile, 24),
        handoverToUserId: cleanStr(b.handoverToUserId, 80),
        handoverToUsername: cleanStr(b.handoverToUsername, 80),
        handoverToName: cleanStr(b.handoverToName, 120) || 'School Office / Manager',
        handoverToDesignation: cleanStr(b.handoverToDesignation, 60),
        reason: cleanStr(b.reason, 180) || 'Resignation / Exit',
        notes: cleanStr(b.notes, 320),
        checklist: {
          loginDeactivated: true,
          copiesHandedOver: Boolean(ckRaw.copiesHandedOver),
          feesVerified: Boolean(ckRaw.feesVerified),
          dataReturned: Boolean(ckRaw.dataReturned),
          idCardKeysReturned: Boolean(ckRaw.idCardKeysReturned),
        },
        pendingSummary: {
          pendingTasksCount: Math.max(0, Number(psRaw.pendingTasksCount || 0) || 0),
          pendingTaskTitles: Array.isArray(psRaw.pendingTaskTitles)
            ? psRaw.pendingTaskTitles.slice(0, 6).map((t: any) => cleanStr(t, 80))
            : [],
          incompleteCopiesCount: Math.max(0, Number(psRaw.incompleteCopiesCount || 0) || 0),
          assignedClasses: Array.isArray(psRaw.assignedClasses)
            ? psRaw.assignedClasses.slice(0, 15).map((c: any) => cleanStr(c, 30))
            : [],
          assignedSubjects: Array.isArray(psRaw.assignedSubjects)
            ? psRaw.assignedSubjects.slice(0, 15).map((s: any) => cleanStr(s, 40))
            : [],
          feeReceiptsCount: Math.max(0, Number(psRaw.feeReceiptsCount || 0) || 0),
          feeCollectedTotal: Math.max(0, Number(psRaw.feeCollectedTotal || 0) || 0),
          pendingFollowupsCount: Math.max(0, Number(psRaw.pendingFollowupsCount || 0) || 0),
        },
        processedBy: cleanStr(staff.name || staff.designation || 'Manager', 80),
        status: 'completed',
      };

      const deactKey = String(staffUserId || staffUsername)
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '_');
      const deactEntry = {
        key: deactKey,
        userId: staffUserId,
        username: staffUsername,
        name: staffName,
        designation: cleanStr(b.staffDesignation, 60),
        active: false,
        deactivatedAt: new Date().toISOString(),
        deactivatedBy: cleanStr(staff.name || 'Manager', 80),
        handoverKey: recordKey,
        reason: handover.reason,
      };

      staffHandoversStore[recordKey] = handover;
      staffDeactivatedStore[deactKey] = deactEntry;
      saveStaffHandoversCache();
      saveStaffDeactivatedCache();

      await Promise.all([
        upsertPhase3ModuleRows('staff_handovers', [{ record_key: recordKey, raw_data: handover }], 6000).catch(() => {}),
        upsertPhase3ModuleRows('staff_deactivated', [{ record_key: deactKey, raw_data: deactEntry }], 6000).catch(() => {}),
      ]);

      return res.json({
        success: true,
        handover,
        deactivated: Object.values(staffDeactivatedStore),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Handover failed' });
    }
  });

  app.post('/api/staff/reactivate', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && !isAdminDesignationServer(staff.designation))) {
        return res.status(403).json({
          success: false,
          error: 'केवल स्कूल मैनेजर ही स्टाफ खाता पुनः चालू कर सकते हैं।',
        });
      }
      const userId = cleanStr(req.body?.userId, 80);
      const username = cleanStr(req.body?.username, 80);
      const uidLow = userId.toLowerCase();
      const unameLow = username.toLowerCase();

      const updatedRows: Array<{ record_key: string; raw_data: any }> = [];
      for (const [k, entry] of Object.entries(staffDeactivatedStore)) {
        const eId = String(entry?.userId || '').trim().toLowerCase();
        const eName = String(entry?.username || '').trim().toLowerCase();
        if ((uidLow && eId === uidLow) || (unameLow && eName === unameLow)) {
          const next = {
            ...entry,
            active: true,
            reactivatedAt: new Date().toISOString(),
            reactivatedBy: cleanStr(staff.name || 'Manager', 80),
          };
          staffDeactivatedStore[k] = next;
          updatedRows.push({ record_key: k, raw_data: next });
        }
      }
      saveStaffDeactivatedCache();
      if (updatedRows.length > 0) {
        await upsertPhase3ModuleRows('staff_deactivated', updatedRows, 6000).catch(() => {});
      }
      return res.json({
        success: true,
        deactivated: Object.values(staffDeactivatedStore),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Reactivation failed' });
    }
  });

  // Live App Version endpoint for installed PWA + GitHub update detection
  let githubCheckCache: { checkedAt: number; latestSha: string | null; repo: string | null } = {
    checkedAt: 0,
    latestSha: null,
    repo: null,
  };

  function resolveGitHubRepo(): string | null {
    const envRepo = String(process.env.GITHUB_REPO || process.env.VITE_GITHUB_REPO || '').trim();
    if (envRepo && envRepo.includes('/')) return envRepo.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '');
    try {
      const pkgPath = path.join(process.cwd(), 'package.json');
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
        const rawRepo = typeof pkg?.repository === 'string' ? pkg.repository : pkg?.repository?.url;
        if (rawRepo) {
          const m = String(rawRepo).match(/github\.com[:/]([^/]+\/[^/.]+)(?:\.git)?/i);
          if (m?.[1]) return m[1];
        }
      }
    } catch {}
    return null;
  }

  let localGitHeadSha = '';
  try {
    const { execSync } = await import('child_process');
    localGitHeadSha = String(execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }) || '').trim();
  } catch {}

  app.get('/api/app-version', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    let version = SERVER_BOOT_VERSION;
    let builtAt = SERVER_BOOT_AT;
    let mode = process.env.NODE_ENV === 'production' ? 'production' : 'dev';
    let builtSha = String(process.env.GITHUB_SHA || process.env.COMMIT_SHA || localGitHeadSha || '').trim();

    try {
      const distVersionFile = path.join(process.cwd(), 'dist', 'version.json');
      if (process.env.NODE_ENV === 'production' && fs.existsSync(distVersionFile)) {
        const parsed = JSON.parse(fs.readFileSync(distVersionFile, 'utf-8'));
        version = parsed?.version || SERVER_BOOT_VERSION;
        builtAt = parsed?.builtAt || SERVER_BOOT_AT;
        if (parsed?.githubSha) builtSha = String(parsed.githubSha).trim();
        mode = 'production';
      }
    } catch {}

    let githubLatestSha: string | null = null;
    let hasGitHubUpdate = false;
    const repo = resolveGitHubRepo();
    if (repo) {
      const nowMs = Date.now();
      if (nowMs - githubCheckCache.checkedAt > 60_000 || githubCheckCache.repo !== repo) {
        githubCheckCache.checkedAt = nowMs;
        githubCheckCache.repo = repo;
        try {
          const branch = String(process.env.GITHUB_BRANCH || 'main').trim();
          const ghRes = await fetch(`https://api.github.com/repos/${repo}/commits/${branch}`, {
            headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'evs-school-portal' },
            signal: AbortSignal.timeout(3500),
          });
          if (ghRes.ok) {
            const ghData: any = await ghRes.json();
            if (ghData?.sha) githubCheckCache.latestSha = String(ghData.sha).trim();
          }
        } catch {}
      }
      githubLatestSha = githubCheckCache.latestSha;
      if (githubLatestSha && builtSha && !githubLatestSha.toLowerCase().startsWith(builtSha.toLowerCase())) {
        hasGitHubUpdate = true;
      }
    }

    res.json({
      version,
      builtAt,
      mode,
      hasGitHubUpdate,
      githubLatestSha,
    });
  });

  // Get current Google Apps Script URL
  app.get('/api/apps-script-url', (_req, res) => {
    res.json({ url: currentAppsScriptUrl, isDefault: currentAppsScriptUrl === DEFAULT_APPS_SCRIPT_URL });
  });

  // Update Google Apps Script URL (Owner Mode only)
  app.post('/api/apps-script-url', (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      if (!SERVER_OWNER_TOOLS_ENABLED) {
        return res.status(403).json({
          success: false,
          error: 'Apps Script URL परिवर्तन केवल App Owner मोड में अनुमत है।',
        });
      }
      const newUrl = String(req.body?.url || '').trim();
      if (!newUrl || newUrl === DEFAULT_APPS_SCRIPT_URL) {
        currentAppsScriptUrl = DEFAULT_APPS_SCRIPT_URL;
        if (fs.existsSync(URL_CONFIG_FILE)) fs.unlinkSync(URL_CONFIG_FILE);
        return res.json({ success: true, url: DEFAULT_APPS_SCRIPT_URL, message: 'Reset to default Apps Script URL' });
      }
      const validatedUrl = sanitizeAppsScriptUrl(newUrl);
      if (validatedUrl === newUrl) {
        currentAppsScriptUrl = validatedUrl;
        fs.writeFileSync(URL_CONFIG_FILE, validatedUrl, 'utf-8');
        return res.json({ success: true, url: validatedUrl, message: 'Apps Script URL updated successfully' });
      }
      return res.status(400).json({ error: 'Invalid Google Apps Script Web App URL format' });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Diagnostic endpoint for Apps Script Live Features
  app.get('/api/apps-script-diagnostic', async (_req, res) => {
    let pingOk = false;
    let supportsHomework = false;
    let supportsBus = false;

    try {
      const pRes = await fetch(attachSecretToGasUrl(`${currentAppsScriptUrl}?action=ping`));
      const pText = await pRes.text();
      pingOk = pText.includes('success') || pText.includes('Active');
    } catch {}

    try {
      const bRes = await fetch(attachSecretToGasUrl(`${currentAppsScriptUrl}?action=getBusTracking`));
      const bText = await bRes.text();
      supportsBus = !bText.includes('Invalid') && !bText.includes('<!DOCTYPE');
    } catch {}

    try {
      const hRes = await fetch(attachSecretToGasUrl(`${currentAppsScriptUrl}?action=getHomework`));
      const hText = await hRes.text();
      supportsHomework = !hText.includes('Invalid') && !hText.includes('Active') && !hText.includes('<!DOCTYPE');
    } catch {}

    res.json({
      url: currentAppsScriptUrl,
      pingOk,
      supportsBus,
      supportsHomework,
      needsDeployment: !supportsBus || !supportsHomework,
    });
  });

  // Persistent deleted fee receipts, homework, and students file paths
  const DELETED_RECEIPTS_FILE = '/tmp/evs_deleted_receipts.json';
  const DELETED_HOMEWORK_FILE = '/tmp/evs_deleted_homework.json';
  const DELETED_STUDENTS_FILE = '/tmp/evs_deleted_students.json';
  const HOMEWORK_FILE = '/tmp/evs_homework.json';
  const BEHAVIOR_FILE = '/tmp/evs_behavior.json';
  const HW_TRACKER_FILE = '/tmp/evs_hw_tracker.json';
  const STAFF_ATTENDANCE_FILE = '/tmp/evs_staff_attendance.json';
  const SCHOOL_LOCATION_FILE = '/tmp/evs_school_location.json';
  const SCHOOL_SHIFT_SETTINGS_FILE = '/tmp/evs_school_shift_settings.json';
  const TEACHER_ASSIGNMENTS_FILE = '/tmp/evs_teacher_class_assignments.json';
  const TEACHER_PROFILES_FILE = '/tmp/evs_teacher_profiles.json';
  const TEACHER_QR_ATTENDANCE_ACCESS_FILE = '/tmp/evs_teacher_qr_attendance_access.json';
  const CUSTOM_USERS_FILE = '/tmp/evs_custom_users.json';

  interface CustomUsersStore {
    users: Record<string, any>;
    deletedIds: string[];
  }

  const getCustomUsersStore = (): CustomUsersStore => {
    try {
      if (fs.existsSync(CUSTOM_USERS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(CUSTOM_USERS_FILE, 'utf-8'));
        if (parsed && typeof parsed === 'object') {
          return {
            users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
            deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [],
          };
        }
      }
    } catch {}
    return { users: {}, deletedIds: [] };
  };

  const writeCustomUsersStore = (store: CustomUsersStore) => {
    try {
      fs.writeFileSync(CUSTOM_USERS_FILE, JSON.stringify(store, null, 2), 'utf-8');
    } catch {}
  };

  const mergeCustomUsersWithBase = (baseRows: any[], includePassword = false): any[] => {
    const store = getCustomUsersStore();
    const deletedSet = new Set(store.deletedIds.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean));
    const customList = Object.values(store.users || {});
    const merged: any[] = [];
    const matchedCustomKeys = new Set<string>();

    for (const row of baseRows || []) {
      const rId = String(row?.User_ID || row?.user_id || '').trim();
      const rUn = String(row?.Username || row?.username || '').trim();
      const rIdL = rId.toLowerCase();
      const rUnL = rUn.toLowerCase();
      if ((rIdL && deletedSet.has(rIdL)) || (rUnL && deletedSet.has(rUnL))) {
        continue;
      }
      const override = customList.find((cu: any) => {
        const cIdL = String(cu?.User_ID || '').trim().toLowerCase();
        const cUnL = String(cu?.Username || '').trim().toLowerCase();
        return (rIdL && cIdL === rIdL) || (rUnL && cUnL === rUnL);
      });
      if (override) {
        const key = String(override.User_ID || override.Username || '').trim().toLowerCase();
        if (key) matchedCustomKeys.add(key);
        const combined = {
          ...row,
          ...override,
          Password: override.Password ? override.Password : row.Password,
        };
        merged.push(includePassword ? combined : stripSensitiveUserFields(combined));
      } else {
        merged.push(includePassword ? row : stripSensitiveUserFields(row));
      }
    }

    for (const cu of customList) {
      const cIdL = String(cu?.User_ID || '').trim().toLowerCase();
      const cUnL = String(cu?.Username || '').trim().toLowerCase();
      const key = cIdL || cUnL;
      if (!key || matchedCustomKeys.has(key) || deletedSet.has(cIdL) || deletedSet.has(cUnL)) continue;
      merged.push(includePassword ? cu : stripSensitiveUserFields(cu));
    }

    return merged;
  };

  interface TeacherProfileEntry {
    assigned_subjects?: string;
    department?: string;
    teacher_photo?: string;
    updated_at?: string;
    updated_by?: string;
  }

  const getTeacherProfilesStore = (): Record<string, TeacherProfileEntry> => {
    try {
      if (fs.existsSync(TEACHER_PROFILES_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(TEACHER_PROFILES_FILE, 'utf-8'));
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (e) {
      console.warn('Error reading teacher profiles file:', e);
    }
    return {};
  };

  const saveTeacherProfileStore = (
    userId: string,
    profile: TeacherProfileEntry,
    userName?: string,
    username?: string
  ): Record<string, TeacherProfileEntry> => {
    const profiles = getTeacherProfilesStore();
    const cleanId = String(userId || '').trim();
    const cleanName = String(userName || '').trim();
    const cleanUser = String(username || '').trim();
    const nextEntry: TeacherProfileEntry = {
      assigned_subjects: String(profile.assigned_subjects ?? '').trim(),
      department: String(profile.department ?? '').trim(),
      teacher_photo: String(profile.teacher_photo ?? '').trim(),
      updated_at: getLocalTimestampIST(),
      updated_by: String(profile.updated_by || 'Manager'),
    };
    const keys = [
      cleanId,
      cleanId.toLowerCase(),
      cleanUser,
      cleanUser.toLowerCase(),
      cleanName,
      cleanName.toLowerCase(),
    ].filter(Boolean);
    for (const k of keys) {
      profiles[k] = nextEntry;
    }
    try {
      fs.writeFileSync(TEACHER_PROFILES_FILE, JSON.stringify(profiles, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Error saving teacher profiles file:', e);
    }
    return profiles;
  };

  const getTeacherClassAssignments = (): Record<string, string> => {
    try {
      if (fs.existsSync(TEACHER_ASSIGNMENTS_FILE)) {
        return JSON.parse(fs.readFileSync(TEACHER_ASSIGNMENTS_FILE, 'utf-8'));
      }
    } catch (e) {
      console.warn('Error reading teacher assignments file:', e);
    }
    return {};
  };

  const saveTeacherClassAssignment = (
    userId: string,
    assignedClass: string,
    userName?: string,
    username?: string
  ): Record<string, string> => {
    const assignments = getTeacherClassAssignments();
    const cleanId = String(userId || '').trim();
    const cleanClass = String(assignedClass || '').trim();
    if (cleanId) {
      assignments[cleanId] = cleanClass;
      assignments[cleanId.toLowerCase()] = cleanClass;
    }
    if (userName) {
      const cleanName = String(userName).trim();
      assignments[cleanName] = cleanClass;
      assignments[cleanName.toLowerCase()] = cleanClass;
    }
    if (username) {
      const cleanUser = String(username).trim();
      assignments[cleanUser] = cleanClass;
      assignments[cleanUser.toLowerCase()] = cleanClass;
    }
    try {
      fs.writeFileSync(TEACHER_ASSIGNMENTS_FILE, JSON.stringify(assignments, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Error saving teacher assignments file:', e);
    }
    return assignments;
  };

  const buildDefaultSchoolLocation = () => {
    const prof = getServerSchoolProfile();
    return {
      lat: prof.campusLat,
      lng: prof.campusLng,
      radiusMeters: prof.campusRadiusMeters || 4000,
      name: prof.schoolDisplayName || prof.schoolName,
      address: prof.schoolAddress,
      mapsUrl: prof.campusMapsUrl,
      geofenceEnabled: true,
      updated_at: getLocalTimestampIST(),
      updated_by: 'School Location Registered',
    };
  };
  const DEFAULT_SCHOOL_LOCATION = buildDefaultSchoolLocation();

  const DEFAULT_SCHOOL_SHIFT_SETTINGS = {
    schoolOpeningTime: '08:00 AM',
    schoolClosingTime: '02:00 PM',
    graceMinutes: 15,
    overtimeThresholdMinutes: 15,
    fullDayMinHours: 5.5,
    halfDayMinHours: 3.0,
    updated_at: getLocalTimestampIST(),
    updated_by: 'Default Schedule',
  };

  const getSchoolShiftSettings = () => {
    try {
      if (fs.existsSync(SCHOOL_SHIFT_SETTINGS_FILE)) {
        return { ...DEFAULT_SCHOOL_SHIFT_SETTINGS, ...JSON.parse(fs.readFileSync(SCHOOL_SHIFT_SETTINGS_FILE, 'utf-8')) };
      }
    } catch (e) {
      console.warn('Error reading school shift settings file:', e);
    }
    return DEFAULT_SCHOOL_SHIFT_SETTINGS;
  };

  const saveSchoolShiftSettings = (body: any) => {
    const current = getSchoolShiftSettings();
    const updated = {
      ...current,
      schoolOpeningTime: body.schoolOpeningTime || current.schoolOpeningTime || '08:00 AM',
      schoolClosingTime: body.schoolClosingTime || current.schoolClosingTime || '02:00 PM',
      graceMinutes: typeof body.graceMinutes === 'number' ? body.graceMinutes : current.graceMinutes,
      overtimeThresholdMinutes: typeof body.overtimeThresholdMinutes === 'number' ? body.overtimeThresholdMinutes : current.overtimeThresholdMinutes,
      fullDayMinHours: typeof body.fullDayMinHours === 'number' ? body.fullDayMinHours : current.fullDayMinHours,
      halfDayMinHours: typeof body.halfDayMinHours === 'number' ? body.halfDayMinHours : current.halfDayMinHours,
      updated_at: getLocalTimestampIST(),
      updated_by: body.updated_by || 'Manager',
    };
    try {
      fs.writeFileSync(SCHOOL_SHIFT_SETTINGS_FILE, JSON.stringify(updated, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Error writing school shift settings file:', e);
    }
    return updated;
  };

  const getTeacherQrAttendanceAccess = () => {
    try {
      if (fs.existsSync(TEACHER_QR_ATTENDANCE_ACCESS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(TEACHER_QR_ATTENDANCE_ACCESS_FILE, 'utf-8'));
        return {
          enabled: Boolean(parsed?.enabled),
          updatedBy: String(parsed?.updatedBy || ''),
          updatedAt: String(parsed?.updatedAt || ''),
        };
      }
    } catch (e) {
      console.warn('Error reading teacher QR attendance access file:', e);
    }
    return { enabled: false, updatedBy: '', updatedAt: '' };
  };

  const saveTeacherQrAttendanceAccess = (body: any) => {
    const updated = {
      enabled: Boolean(body?.enabled),
      updatedBy: String(body?.updatedBy || 'Manager'),
      updatedAt: getLocalTimestampIST(),
    };
    try {
      fs.writeFileSync(TEACHER_QR_ATTENDANCE_ACCESS_FILE, JSON.stringify(updated, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Error writing teacher QR attendance access file:', e);
    }
    return updated;
  };

  const getSchoolLocation = () => {
    const fallback = buildDefaultSchoolLocation();
    try {
      if (fs.existsSync(SCHOOL_LOCATION_FILE)) {
        return { ...fallback, ...JSON.parse(fs.readFileSync(SCHOOL_LOCATION_FILE, 'utf-8')) };
      }
    } catch (e) {
      console.warn('Error reading school location file:', e);
    }
    return fallback;
  };

  const saveSchoolLocation = (body: any) => {
    const current = getSchoolLocation();
    const prof = getServerSchoolProfile();
    const updated = {
      lat: typeof body.lat === 'number' ? body.lat : current.lat,
      lng: typeof body.lng === 'number' ? body.lng : current.lng,
      radiusMeters: typeof body.radiusMeters === 'number' ? body.radiusMeters : current.radiusMeters,
      name: body.name || current.name || prof.schoolDisplayName,
      address: body.address || current.address || prof.schoolAddress,
      mapsUrl: body.mapsUrl || current.mapsUrl || prof.campusMapsUrl,
      geofenceEnabled: body.geofenceEnabled !== undefined ? Boolean(body.geofenceEnabled) : current.geofenceEnabled,
      updated_at: getLocalTimestampIST(),
      updated_by: body.updated_by || 'Manager',
    };
    try {
      fs.writeFileSync(SCHOOL_LOCATION_FILE, JSON.stringify(updated, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Error writing school location file:', e);
    }
    return updated;
  };

  const sanitizeSchoolLogoUrlServer = (raw: any, fallback: string): string => {
    const val = String(raw || '').trim();
    if (!val) return fallback;
    if (val === '/icon.svg') return '/icon.svg';
    if (/^\/[a-zA-Z0-9._\-/]+$/.test(val) && !val.startsWith('//')) return val;
    if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val) && val.length <= 380000) {
      return val;
    }
    try {
      const parsed = new URL(val);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.toString();
      }
    } catch {}
    return fallback;
  };

  let schoolProfileDbCache: Record<string, any> | null = null;
  let schoolProfileDbFetchedAt = 0;

  const hydrateSchoolProfileFromSupabase = async (forceRefresh = false) => {
    const now = Date.now();
    if (!forceRefresh && schoolProfileDbFetchedAt > 0 && now - schoolProfileDbFetchedAt < 20000) {
      return schoolProfileDbCache;
    }
    const cfg = getSupabaseConfig();
    if (!cfg.configured) return schoolProfileDbCache;
    try {
      const endpoint = `${cfg.url}/rest/v1/app_module_records?select=raw_data&school_id=eq.${encodeURIComponent(cfg.schoolId)}&module_key=eq.school_profile&record_key=eq.default&limit=1`;
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: buildSupabaseHeaders(cfg.serviceRoleKey),
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) {
        const rows = await res.json().catch(() => null);
        schoolProfileDbFetchedAt = now;
        const raw = Array.isArray(rows) && rows[0]?.raw_data && typeof rows[0].raw_data === 'object' ? rows[0].raw_data : null;
        if (raw) {
          const merged = { ...getServerSchoolProfile(), ...raw, ownerToolsEnabled: SERVER_OWNER_TOOLS_ENABLED };
          schoolProfileDbCache = merged;
          try {
            fs.writeFileSync(SCHOOL_PROFILE_FILE, JSON.stringify(merged, null, 2), 'utf-8');
          } catch {}
        }
      }
    } catch {}
    return schoolProfileDbCache;
  };

  const persistSchoolProfileToSupabase = async (profile: Record<string, any>): Promise<boolean> => {
    const cfg = getSupabaseConfig();
    if (!cfg.configured) return false;
    try {
      const res = await upsertPhase3ModuleRows('school_profile', [
        { record_key: 'default', raw_data: profile },
      ], 6000);
      if (res.ok) {
        schoolProfileDbCache = profile;
        schoolProfileDbFetchedAt = Date.now();
      }
      return res.ok;
    } catch {
      return false;
    }
  };

  const saveServerSchoolProfile = (body: any) => {
    const current = schoolProfileDbCache ? { ...getServerSchoolProfile(), ...schoolProfileDbCache } : getServerSchoolProfile();
    const latNum = Number(body?.campusLat);
    const lngNum = Number(body?.campusLng);
    const radiusNum = Number(body?.campusRadiusMeters);
    const nextCode = SERVER_OWNER_TOOLS_ENABLED
      ? String(body?.schoolCode || current.schoolCode || 'EVS')
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 12) || current.schoolCode
      : current.schoolCode;
    const updated = {
      ...current,
      schoolName: String(body?.schoolName || current.schoolName).trim(),
      schoolDisplayName: String(body?.schoolDisplayName || body?.schoolName || current.schoolDisplayName).trim(),
      schoolShortName: String(body?.schoolShortName || current.schoolShortName).trim(),
      schoolCode: nextCode,
      schoolAddress: String(body?.schoolAddress || current.schoolAddress).trim(),
      schoolLocality: String(body?.schoolLocality || current.schoolLocality).trim(),
      schoolPhone: typeof body?.schoolPhone === 'string' ? body.schoolPhone.trim() : current.schoolPhone,
      schoolLogoUrl: sanitizeSchoolLogoUrlServer(body?.schoolLogoUrl, current.schoolLogoUrl || '/icon.svg'),
      campusLat: Number.isFinite(latNum) && latNum !== 0 ? latNum : current.campusLat,
      campusLng: Number.isFinite(lngNum) && lngNum !== 0 ? lngNum : current.campusLng,
      campusRadiusMeters: Number.isFinite(radiusNum) && radiusNum > 0 ? radiusNum : current.campusRadiusMeters,
      campusMapsUrl: String(body?.campusMapsUrl || current.campusMapsUrl).trim(),
      defaultPayeeName: String(body?.defaultPayeeName || current.defaultPayeeName).trim(),
      pwaShortName: String(body?.pwaShortName || current.pwaShortName).trim(),
      defaultLanguage:
        body?.defaultLanguage === 'hi' || body?.defaultLanguage === 'en'
          ? body.defaultLanguage
          : current.defaultLanguage,
      defaultScriptUrl: SERVER_OWNER_TOOLS_ENABLED
        ? String(body?.defaultScriptUrl || current.defaultScriptUrl).trim()
        : current.defaultScriptUrl,
      cleanTemplate: SERVER_OWNER_TOOLS_ENABLED
        ? typeof body?.cleanTemplate === 'boolean'
          ? body.cleanTemplate
          : current.cleanTemplate
        : current.cleanTemplate,
      ownerToolsEnabled: SERVER_OWNER_TOOLS_ENABLED,
      apkAppName: SERVER_OWNER_TOOLS_ENABLED
        ? String(body?.apkAppName || current.apkAppName).trim()
        : current.apkAppName,
      apkPackageId: SERVER_OWNER_TOOLS_ENABLED
        ? String(body?.apkPackageId || current.apkPackageId).trim()
        : current.apkPackageId,
      updatedAt: getLocalTimestampIST(),
      updatedBy: String(body?.updatedBy || 'Manager').trim(),
    };
    try {
      fs.writeFileSync(SCHOOL_PROFILE_FILE, JSON.stringify(updated, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Error writing school profile file:', e);
    }
    if (
      SERVER_OWNER_TOOLS_ENABLED &&
      body?.defaultScriptUrl &&
      String(body.defaultScriptUrl).startsWith('https://script.google.com/macros/s/')
    ) {
      currentAppsScriptUrl = String(body.defaultScriptUrl).trim();
      try {
        fs.writeFileSync(URL_CONFIG_FILE, currentAppsScriptUrl, 'utf-8');
      } catch {}
    }
    saveSchoolLocation({
      lat: updated.campusLat,
      lng: updated.campusLng,
      radiusMeters: updated.campusRadiusMeters,
      name: updated.schoolDisplayName,
      address: updated.schoolAddress,
      mapsUrl: updated.campusMapsUrl,
      updated_by: updated.updatedBy,
    });
    return updated;
  };

  // Persistent deleted students
  const getDeletedStudents = (): string[] => {
    try {
      if (fs.existsSync(DELETED_STUDENTS_FILE)) {
        const content = fs.readFileSync(DELETED_STUDENTS_FILE, 'utf-8');
        return JSON.parse(content);
      }
    } catch (e) {
      console.warn('Error reading deleted students file:', e);
    }
    return [];
  };

  const saveDeletedStudent = (studentId: string): string[] => {
    const clean = String(studentId || '').trim().toLowerCase();
    if (!clean) return getDeletedStudents();
    const list = getDeletedStudents();
    if (!list.includes(clean)) {
      list.push(clean);
      try {
        fs.writeFileSync(DELETED_STUDENTS_FILE, JSON.stringify(list, null, 2), 'utf-8');
      } catch (e) {
        console.warn('Error saving deleted student:', e);
      }
    }
    return list;
  };

  const getDeletedReceipts = (): string[] => {
    try {
      if (fs.existsSync(DELETED_RECEIPTS_FILE)) {
        const content = fs.readFileSync(DELETED_RECEIPTS_FILE, 'utf-8');
        return JSON.parse(content);
      }
    } catch (e) {
      console.warn('Error reading deleted receipts file:', e);
    }
    return [];
  };

  const saveDeletedReceipt = (receiptNo: string): string[] => {
    const clean = String(receiptNo || '').replace(/^#/, '').trim().toLowerCase();
    if (!clean) return getDeletedReceipts();
    const list = getDeletedReceipts();
    if (!list.includes(clean)) {
      list.push(clean);
      try {
        fs.writeFileSync(DELETED_RECEIPTS_FILE, JSON.stringify(list, null, 2), 'utf-8');
      } catch (e) {
        console.warn('Error saving deleted receipt:', e);
      }
    }
    return list;
  };

  // Persistent deleted homework
  const getDeletedHomework = (): string[] => {
    try {
      if (fs.existsSync(DELETED_HOMEWORK_FILE)) {
        const content = fs.readFileSync(DELETED_HOMEWORK_FILE, 'utf-8');
        return JSON.parse(content);
      }
    } catch (e) {
      console.warn('Error reading deleted homework file:', e);
    }
    return [];
  };

  const saveDeletedHomework = (idOrKey: string): string[] => {
    const clean = String(idOrKey || '').trim().toLowerCase();
    if (!clean) return getDeletedHomework();
    const list = getDeletedHomework();
    if (!list.includes(clean)) {
      list.push(clean);
      try {
        fs.writeFileSync(DELETED_HOMEWORK_FILE, JSON.stringify(list, null, 2), 'utf-8');
      } catch (e) {
        console.warn('Error saving deleted homework:', e);
      }
    }
    return list;
  };

  // Persistent Homework Storage
  const getHomeworkList = (): any[] => {
    try {
      if (fs.existsSync(HOMEWORK_FILE)) {
        const raw = JSON.parse(fs.readFileSync(HOMEWORK_FILE, 'utf-8'));
        const deleted = getDeletedHomework();
        if (deleted.length > 0) {
          return raw.filter((h: any) => {
            const hwId = String(h.Homework_ID || '').trim().toLowerCase();
            const composite = `${h.Date}_${h.Class}_${h.Subject}_${h.Homework_Detail}`.trim().toLowerCase();
            return !deleted.includes(hwId) && !deleted.includes(composite);
          });
        }
        return raw;
      }
    } catch (e) {
      console.warn('Error reading homework file:', e);
    }
    return [];
  };

  const deleteHomeworkItem = (idOrKey: string): any[] => {
    const clean = String(idOrKey || '').trim().toLowerCase();
    if (clean) saveDeletedHomework(clean);
    const list = getHomeworkList();
    const filtered = list.filter((h) => {
      const hwId = String(h.Homework_ID || '').trim().toLowerCase();
      const composite = `${h.Date}_${h.Class}_${h.Subject}_${h.Homework_Detail}`.trim().toLowerCase();
      return hwId !== clean && composite !== clean;
    });
    try {
      fs.writeFileSync(HOMEWORK_FILE, JSON.stringify(filtered, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Error saving homework file after delete:', e);
    }
    return filtered;
  };

  // Helper to normalize dates into YYYY-MM-DD
  const normalizeDateKey = (val: any): string => {
    if (!val) return '';
    const str = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    const parts = str.split(/[-/]/);
    if (parts.length === 3) {
      if (parts[0].length === 4) {
        return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
      }
      if (parts[2].length === 4) {
        return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
      }
    }
    return str;
  };

  const saveHomeworkItem = (item: any): any[] => {
    let list = getHomeworkList();
    const hwId = String(item.homework_id || item.Homework_ID || `HW-${Date.now()}`);
    const normalized = {
      Homework_ID: hwId,
      Date: item.date || item.Date || getLocalDateIST(),
      Class: item.class_name || item.class || item.Class || '',
      Subject: item.subject || item.Subject || 'General',
      Homework_Detail: item.detail || item.detail_text || item.Homework_Detail || '',
      Target_Type: 'Whole Class',
      Teacher: item.teacher || item.Teacher || 'Faculty',
    };

    const targetDate = normalizeDateKey(normalized.Date);
    const targetClass = String(normalized.Class || '').toLowerCase().trim();
    const targetSubj = String(normalized.Subject || '').toLowerCase().trim();
    const targetDetail = String(normalized.Homework_Detail || '').toLowerCase().trim().slice(0, 40);

    // Look for exact ID match or composite match (Class + Date + Subject + snippet of detail)
    const existingIdx = list.findIndex((h) => {
      const hId = String(h.Homework_ID || '').toLowerCase().trim();
      if (hId && hId === hwId.toLowerCase().trim()) return true;
      const hDate = normalizeDateKey(h.Date);
      const hClass = String(h.Class || '').toLowerCase().trim();
      const hSubj = String(h.Subject || '').toLowerCase().trim();
      const hDetail = String(h.Homework_Detail || '').toLowerCase().trim().slice(0, 40);
      return hDate === targetDate && hClass === targetClass && hSubj === targetSubj && (hDetail === targetDetail || !targetDetail);
    });

    if (existingIdx >= 0) {
      list[existingIdx] = { ...list[existingIdx], ...normalized };
    } else {
      list.unshift(normalized);
    }

    // Deduplicate entire list to eliminate any historical duplicate homework
    const seenComp = new Set<string>();
    const seenHwIds = new Set<string>();
    list = list.filter((h) => {
      const hId = String(h.Homework_ID || '').toLowerCase().trim();
      const hDate = normalizeDateKey(h.Date);
      const hClass = String(h.Class || '').toLowerCase().trim();
      const hSubj = String(h.Subject || '').toLowerCase().trim();
      const hDetail = String(h.Homework_Detail || '').toLowerCase().trim().slice(0, 40);
      const compKey = `${hClass}_${hDate}_${hSubj}_${hDetail}`;

      if (hId && seenHwIds.has(hId)) return false;
      if (seenComp.has(compKey)) return false;

      if (hId) seenHwIds.add(hId);
      seenComp.add(compKey);
      return true;
    });

    try {
      fs.writeFileSync(HOMEWORK_FILE, JSON.stringify(list, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Error saving homework file:', e);
    }
    return list;
  };

  const parseServerBehaviorPresent = (rec: any): boolean => {
    if (!rec) return true;
    const raw =
      rec.Is_Present !== undefined
        ? rec.Is_Present
        : rec.is_present !== undefined
        ? rec.is_present
        : rec.isAttendancePresent !== undefined
        ? rec.isAttendancePresent
        : rec.attendance;
    if (raw === false || raw === 0) return false;
    if (raw === true || raw === 1) return true;
    const s = String(raw ?? '').trim().toLowerCase();
    if (s === 'absent' || s === 'no' || s === 'false' || s === '0' || s === 'a' || s === 'anupasthit') return false;
    if (s === 'present' || s === 'yes' || s === 'true' || s === '1' || s === 'p' || s === 'upasthit') return true;
    return true;
  };

  // Persistent Behavior Storage
  const getBehaviorList = (): any[] => {
    try {
      if (fs.existsSync(BEHAVIOR_FILE)) {
        const raw = JSON.parse(fs.readFileSync(BEHAVIOR_FILE, 'utf-8'));
        if (!Array.isArray(raw)) return [];
        const seen = new Set<string>();
        const cleaned: any[] = [];
        for (const r of raw) {
          if (!r || typeof r !== 'object') continue;
          const sId = String(r.Student_ID || r.student_id || '').trim().toLowerCase();
          const dt = String(r.Date || r.date || '').trim();
          const key = sId && dt ? `${sId}_${dt}` : String(r.Behavior_ID || r.behavior_id || '').trim().toLowerCase();
          if (key && seen.has(key)) continue;
          if (key) seen.add(key);
          const presBool = parseServerBehaviorPresent(r);
          cleaned.push({
            ...r,
            Is_Present: presBool,
            is_present: presBool ? 'Present' : 'Absent',
          });
        }
        return cleaned;
      }
    } catch (e) {
      console.warn('Error reading behavior file:', e);
    }
    return [];
  };

  const saveBehaviorItem = (item: any): any[] => {
    const list = getBehaviorList();
    const items = Array.isArray(item)
      ? item
      : item && Array.isArray(item.behavior)
      ? item.behavior
      : [item];

    for (const it of items) {
      if (!it) continue;
      const sId = String(it.student_id || it.Student_ID || '').trim();
      const dt = String(it.date || it.Date || getLocalDateIST()).trim();
      const bId = String(it.behavior_id || it.Behavior_ID || (sId ? `BEH-${sId}-${dt}` : `BEH-${Date.now()}`));
      const presBool = parseServerBehaviorPresent(it);
      const isAttOnly =
        it.attendance_only === true ||
        it.Attendance_Only === true ||
        bId.toUpperCase().startsWith('ATT-') ||
        String(it.good_manners || it.Good_Manners || '').trim() === 'केवल उपस्थिति (QR)' ||
        String(it.good_manners || it.Good_Manners || '').trim() === 'केवल उपस्थिति (हाजिरी रजिस्टर)';

      const idx = list.findIndex(
        (b) =>
          (sId && String(b.Student_ID || '').trim().toLowerCase() === sId.toLowerCase() && String(b.Date || '').trim() === dt) ||
          b.Behavior_ID === bId
      );
      const existing = idx >= 0 ? list[idx] : null;
      const existingIsManual =
        existing &&
        existing.attendance_only !== true &&
        !String(existing.Behavior_ID || '').toUpperCase().startsWith('ATT-') &&
        String(existing.Good_Manners || '').trim() !== 'केवल उपस्थिति (QR)' &&
        String(existing.Good_Manners || '').trim() !== 'केवल उपस्थिति (हाजिरी रजिस्टर)';

      // If QR attendance-only scan arrives when teacher already saved manual behavior, keep behavior unless absent was explicitly marked
      const normalized =
        isAttOnly && existingIsManual && presBool
          ? {
              ...existing,
              Is_Present: true,
              is_present: 'Present',
            }
          : isAttOnly
          ? {
              Behavior_ID: bId,
              Student_ID: sId,
              Date: dt,
              Class: it.class || it.Class || '',
              attendance_only: true,
              Is_Bathed: false,
              Nails_Clean: false,
              Uniform_clean: false,
              Good_Manners: it.good_manners || it.Good_Manners || (presBool ? 'केवल उपस्थिति (QR)' : 'लागू नहीं (अनुपस्थित)'),
              Discipline: false,
              Is_Present: presBool,
              is_present: presBool ? 'Present' : 'Absent',
              Remark: it.remark || it.Remark || (presBool ? 'QR स्कैन द्वारा केवल उपस्थिति दर्ज' : 'आज छात्र विद्यालय में अनुपस्थित रहा।'),
              AI_Feedback: '',
            }
          : {
              Behavior_ID: bId,
              Student_ID: sId,
              Date: dt,
              Class: it.class || it.Class || '',
              attendance_only: false,
              Is_Bathed: presBool ? (it.is_bathed ?? it.Is_Bathed ?? true) : false,
              Nails_Clean: presBool ? (it.nails_clean ?? it.Nails_Clean ?? true) : false,
              Uniform_clean: presBool ? (it.uniform_clean ?? it.Uniform_clean ?? true) : false,
              Good_Manners: it.good_manners || it.Good_Manners || (presBool ? 'Good' : 'लागू नहीं (अनुपस्थित)'),
              Discipline: presBool ? (it.discipline ?? it.Discipline ?? true) : false,
              Is_Present: presBool,
              is_present: presBool ? 'Present' : 'Absent',
              Remark: it.remark || it.Remark || '',
              AI_Feedback: presBool ? (it.ai_feedback || it.AI_Feedback || '') : '',
            };

      if (idx >= 0) {
        list.splice(idx, 1);
      }
      list.unshift(normalized);
    }

    try {
      fs.writeFileSync(BEHAVIOR_FILE, JSON.stringify(list, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Error saving behavior file:', e);
    }
    return list;
  };

  // Persistent Homework Tracker Storage
  const getHwTrackerList = (): any[] => {
    try {
      if (fs.existsSync(HW_TRACKER_FILE)) {
        return JSON.parse(fs.readFileSync(HW_TRACKER_FILE, 'utf-8'));
      }
    } catch (e) {
      console.warn('Error reading tracker file:', e);
    }
    return [];
  };

  const saveHwTrackerItem = (item: any): any[] => {
    let list = getHwTrackerList();
    const tId = String(item.record_id || item.ID || `TRK-${Date.now()}`);
    const sId = String(item.student_id || item.Student_ID || '').trim();
    const dateStr = item.date || item.Date || getLocalDateIST();
    const targetDate = normalizeDateKey(dateStr);
    const targetSubject = String(item.subject || item.Subject || 'General').toLowerCase().trim();

    // Standardize status: Completed or Incompleted
    let targetStatus = String(item.status || item.Last_homework_Status || 'Completed').trim();
    if (/incom|pend|adhura|not/i.test(targetStatus)) {
      targetStatus = 'Incompleted';
    } else {
      targetStatus = 'Completed';
    }

    const normalized = {
      ID: tId,
      Date: dateStr,
      Class: item.class || item.Class || '',
      Student_ID: sId,
      Subject: item.subject || item.Subject || 'General',
      Last_homework_Status: targetStatus,
      Remark: item.remark || item.Remark || '',
    };

    // Filter out ANY previous record for this student on the same date/subject to eliminate conflicting dual status
    const remaining = list.filter((t) => {
      if (t.ID && t.ID === tId) return false;
      if (sId && t.Student_ID && t.Student_ID.toLowerCase().trim() === sId.toLowerCase().trim()) {
        const tDate = normalizeDateKey(t.Date);
        const tSubj = String(t.Subject || 'General').toLowerCase().trim();
        if (tDate === targetDate && (tSubj === targetSubject || !t.Subject || tSubj.includes('general') || targetSubject.includes('general'))) {
          return false;
        }
      }
      return true;
    });

    list = [normalized, ...remaining];

    try {
      fs.writeFileSync(HW_TRACKER_FILE, JSON.stringify(list, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Error saving tracker file:', e);
    }
    return list;
  };

  // Persistent Staff Attendance Storage
  const getStaffAttendanceList = (): any[] => {
    try {
      if (fs.existsSync(STAFF_ATTENDANCE_FILE)) {
        return JSON.parse(fs.readFileSync(STAFF_ATTENDANCE_FILE, 'utf-8'));
      }
    } catch (e) {
      console.warn('Error reading staff attendance file:', e);
    }
    return [];
  };

  const saveStaffAttendanceRecord = (item: any): any[] => {
    const list = getStaffAttendanceList();
    const userId = String(item.user_id || item.User_ID || '').trim();
    const date = item.date || item.Date || getLocalDateIST();
    const recId = String(item.id || item.ID || `STAFF-ATT-${userId}-${date}`);
    
    const nowTimeStr = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });

    const normalized = {
      id: recId,
      user_id: userId,
      username: item.username || item.Username || '',
      name: item.name || item.Name || 'Staff Member',
      designation: item.designation || item.Designation || 'Teacher',
      date,
      check_in_time: item.check_in_time || item.Check_In_Time || nowTimeStr,
      check_out_time: item.check_out_time || item.Check_Out_Time || null,
      status: item.status || 'Present',
      method: item.method || 'School QR Scan',
      school_code: item.school_code || 'EVS-CAMPUS-2026',
      location: item.location || 'School Campus Gate',
      remark: item.remark || item.Note || '',
      timestamp: item.timestamp || Date.now(),
      created_at: item.created_at || getLocalTimestampIST(),
    };

    const idx = list.findIndex(
      (a) => a.id === recId || (userId && a.user_id && a.user_id.toLowerCase() === userId.toLowerCase() && a.date === date)
    );

    if (idx >= 0) {
      list[idx] = {
        ...list[idx],
        ...normalized,
        // preserve original check_in_time if already set
        check_in_time: list[idx].check_in_time || normalized.check_in_time,
        // preserve original check_out_time if not explicitly updating it
        check_out_time: normalized.check_out_time || list[idx].check_out_time || null,
      };
    } else {
      list.unshift(normalized);
    }

    try {
      fs.writeFileSync(STAFF_ATTENDANCE_FILE, JSON.stringify(list, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Error saving staff attendance file:', e);
    }

    // Forward asynchronously to Google Apps Script if active
    forwardToGoogleAppsScript({
      action: 'recordStaffAttendance',
      user_id: normalized.user_id,
      name: normalized.name,
      designation: normalized.designation,
      date: normalized.date,
      check_in_time: normalized.check_in_time,
      check_out_time: normalized.check_out_time || '',
      status: normalized.status,
      method: normalized.method,
      last_updated: getLocalTimestampIST(),
    }).catch(() => {});

    return list;
  };

  // Endpoints for Local Server Data
  app.get('/api/homework', async (_req, res) => {
    if (isSupabasePrimaryEnabled()) {
      const sbRes = await readPhase1TableRowsFromSupabase('homework', 6000);
      if (sbRes.ok && sbRes.rows.length > 0) {
        return res.json({ source: 'supabase', homework: sbRes.rows });
      }
    }
    res.json({ source: 'server_cache', homework: getHomeworkList() });
  });

  app.post('/api/homework', async (req, res) => {
    const item = req.body;
    const list = saveHomeworkItem(item);
    if (isSupabasePrimaryEnabled()) {
      const sbRes = await writePhaseAPrimaryToSupabase('addHomework', item);
      if (sbRes.ok) invalidateServerSheetCache('homework');
    }
    forwardToGoogleAppsScript({
      action: 'addHomework',
      appsScriptUrl: item.appsScriptUrl || req.headers['x-apps-script-url'],
      ...item,
    }).catch(() => {});
    res.json({ success: true, source: isSupabasePrimaryEnabled() ? 'supabase' : 'server_cache', homework: list });
  });

  app.get('/api/behavior', async (_req, res) => {
    if (isSupabasePrimaryEnabled()) {
      const sbRes = await readPhase1TableRowsFromSupabase('behavior_records', 6000);
      if (sbRes.ok && sbRes.rows.length > 0) {
        return res.json({ source: 'supabase', behavior: sbRes.rows });
      }
    }
    res.json({ source: 'server_cache', behavior: getBehaviorList() });
  });

  app.post('/api/behavior', async (req, res) => {
    const item = req.body;
    const list = saveBehaviorItem(item);
    const targetScriptUrl = item.appsScriptUrl || req.headers['x-apps-script-url'] || currentAppsScriptUrl;

    const items: any[] = Array.isArray(item)
      ? item
      : Array.isArray(item.behavior)
      ? item.behavior
      : Array.isArray(item.records)
      ? item.records
      : [item];

    // Phase A/B Primary: Persist behavior/attendance directly to Supabase FIRST
    let supabaseSaved = false;
    if (isSupabasePrimaryEnabled() && items.length > 0) {
      const sbRes = await writePhaseAPrimaryToSupabase(
        items.length === 1 ? 'addBehavior' : 'batchAddBehavior',
        items.length === 1 ? items[0] : { records: items }
      );
      if (sbRes.ok) {
        supabaseSaved = true;
        invalidateServerSheetCache('behavior');
      }
    }

    // 1. Send as batchAddBehavior so Google Apps Script processes all records in 1 atomic write
    let batchSucceeded = false;
    try {
      const batchRes = await forwardToGoogleAppsScript({
        action: 'batchAddBehavior',
        records: items,
        appsScriptUrl: targetScriptUrl,
      });
      const respStr = String(batchRes?.response || '');
      if (batchRes?.ok && !respStr.includes('error') && !respStr.includes('Invalid action')) {
        batchSucceeded = true;
        console.log(`[server] ✅ Successfully synced batch of ${items.length} behavior records to Google Sheet!`);
      }
    } catch (bErr) {
      console.warn('[server] batchAddBehavior error:', bErr);
    }

    // 2. Only if batchAddBehavior failed or was rejected by older Apps Script, fall back to sequential individual requests
    if (!batchSucceeded) {
      console.log(`[server] ⚠️ batchAddBehavior not acknowledged, falling back to sequential writes for ${items.length} records...`);
      (async () => {
        for (const rec of items) {
          if (!rec) continue;
          const sid = rec.student_id || rec.Student_ID;
          if (!sid) continue;
          const bIdStr = String(rec.behavior_id || rec.Behavior_ID || `BEH-${sid}-${rec.date || rec.Date}`);
          const isAttOnly =
            rec.attendance_only === true ||
            rec.Attendance_Only === true ||
            bIdStr.toUpperCase().startsWith('ATT-') ||
            String(rec.good_manners || rec.Good_Manners || '').trim() === 'केवल उपस्थिति (QR)';
          const isPresStr = (rec.is_present === false || rec.Is_Present === false || String(rec.is_present || '').toLowerCase() === 'absent') ? 'Absent' : 'Present';
          const isBathedStr = isAttOnly ? 'N/A' : (rec.is_bathed === false || rec.Is_Bathed === false || String(rec.is_bathed || '').toLowerCase() === 'no') ? 'No' : 'Yes';
          const nailsCleanStr = isAttOnly ? 'N/A' : (rec.nails_clean === false || rec.Nails_Clean === false || String(rec.nails_clean || '').toLowerCase() === 'no') ? 'No' : 'Yes';
          const uniformCleanStr = isAttOnly ? 'N/A' : (rec.uniform_clean === false || rec.Uniform_clean === false || String(rec.uniform_clean || '').toLowerCase() === 'no') ? 'No' : 'Yes';
          const disciplineStr = isAttOnly ? 'N/A' : (rec.discipline === false || rec.Discipline === false || String(rec.discipline || '').toLowerCase() === 'needs improvement') ? 'Needs Improvement' : 'Good';
          try {
            await forwardToGoogleAppsScript({
              action: 'addBehavior',
              behavior_id: bIdStr,
              student_id: sid,
              date: rec.date || rec.Date,
              class: rec.class || rec.Class,
              attendance_only: isAttOnly,
              is_bathed: isBathedStr,
              nails_clean: nailsCleanStr,
              uniform_clean: uniformCleanStr,
              good_manners: isAttOnly
                ? (rec.good_manners || rec.Good_Manners || 'केवल उपस्थिति (QR)')
                : (rec.good_manners || rec.Good_Manners || (isPresStr === 'Absent' ? 'लागू नहीं (अनुपस्थित)' : 'उत्कृष्ट (Excellent)')),
              discipline: disciplineStr,
              is_present: isPresStr,
              remark: rec.remark || rec.Remark || '',
              ai_feedback: isAttOnly ? '' : (rec.ai_feedback || rec.AI_Feedback || ''),
              appsScriptUrl: targetScriptUrl,
            });
            // Small delay to prevent Apps Script spreadsheet lock timeout
            await new Promise((r) => setTimeout(r, 200));
          } catch (fErr) {
            console.warn(`[AppsScriptForwarder] Error forwarding behavior for ${sid}:`, fErr);
          }
        }
      })();
    }

    res.json({
      success: true,
      source: supabaseSaved ? 'supabase' : 'server_cache',
      supabaseSynced: supabaseSaved,
      behavior: list,
      remoteSynced: batchSucceeded,
    });
  });

  app.get('/api/homework-tracker', async (_req, res) => {
    if (isSupabasePrimaryEnabled()) {
      const sbRes = await readPhase1TableRowsFromSupabase('homework_tracker', 6000);
      if (sbRes.ok && sbRes.rows.length > 0) {
        return res.json({ source: 'supabase', records: sbRes.rows });
      }
    }
    res.json({ source: 'server_cache', records: getHwTrackerList() });
  });

  app.post('/api/homework-tracker', async (req, res) => {
    const item = req.body;
    if (item.action === 'bulkUpdateHomeworkTracker' && Array.isArray(item.student_ids)) {
      const cleanDate = item.date || getLocalDateIST();
      const hwClass = item.class || '';
      const hwSubject = item.subject || 'General';
      const targetStatus = item.status || 'Completed';
      const scriptUrl = item.appsScriptUrl || req.headers['x-apps-script-url'];

      if (isSupabasePrimaryEnabled()) {
        await writePhaseAPrimaryToSupabase('bulkUpdateHomeworkTracker', item);
        invalidateServerSheetCache('homework_tracker');
      }

      for (const sId of item.student_ids) {
        const singlePayload = {
          action: 'updateHomeworkTracker',
          record_id: `TRK-${sId}-${cleanDate}`,
          student_id: sId,
          date: cleanDate,
          class: hwClass,
          subject: hwSubject,
          status: targetStatus,
          appsScriptUrl: scriptUrl,
        };
        saveHwTrackerItem(singlePayload);
        forwardToGoogleAppsScript(singlePayload).catch(() => {});
      }
      return res.json({ success: true, source: isSupabasePrimaryEnabled() ? 'supabase' : 'server_cache', message: `Bulk updated ${item.student_ids.length} students` });
    }

    const list = saveHwTrackerItem(item);
    if (isSupabasePrimaryEnabled()) {
      await writePhaseAPrimaryToSupabase('updateHomeworkTracker', item);
      invalidateServerSheetCache('homework_tracker');
    }
    forwardToGoogleAppsScript({
      action: 'updateHomeworkTracker',
      appsScriptUrl: item.appsScriptUrl || req.headers['x-apps-script-url'],
      ...item,
    }).catch(() => {});
    res.json({ success: true, source: isSupabasePrimaryEnabled() ? 'supabase' : 'server_cache', records: list });
  });

  // Endpoints for Staff Attendance
  app.get('/api/staff-attendance', async (_req, res) => {
    if (isSupabasePrimaryEnabled()) {
      const sbRes = await readPhase1TableRowsFromSupabase('staff_attendance', 6000);
      if (sbRes.ok && sbRes.rows.length > 0) {
        return res.json({ source: 'supabase', records: sbRes.rows });
      }
    }
    res.json({ source: 'server_cache', records: getStaffAttendanceList() });
  });

  app.post('/api/staff-attendance', async (req, res) => {
    const item = req.body;
    const list = saveStaffAttendanceRecord(item);
    if (isSupabasePrimaryEnabled()) {
      await writePhaseAPrimaryToSupabase('recordStaffAttendance', item);
      invalidateServerSheetCache('staff_attendance');
    }
    res.json({ success: true, source: isSupabasePrimaryEnabled() ? 'supabase' : 'server_cache', records: list });
  });

  app.post('/api/staff-attendance/checkin', async (req, res) => {
    const item = req.body;
    const normalizedItem = {
      ...item,
      method: item.method || 'School QR Scan',
      status: item.status || 'Present',
    };
    const list = saveStaffAttendanceRecord(normalizedItem);
    if (isSupabasePrimaryEnabled()) {
      await writePhaseAPrimaryToSupabase('recordStaffAttendance', normalizedItem);
      invalidateServerSheetCache('staff_attendance');
    }

    // Forward to Google Apps Script
    const forwardPayload = {
      action: 'recordStaffAttendance',
      ...item,
    };
    fetch(currentAppsScriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(forwardPayload),
    }).catch((e) => console.warn('Server forward staff attendance err:', e));

    res.json({ success: true, records: list });
  });

  // Endpoints for School Campus GPS Location & Central School Profile (Supabase permanent per school_id)
  app.get('/api/school-config', async (_req, res) => {
    try {
      const dbCfg = await hydrateSchoolProfileFromSupabase(false);
      res.json({ success: true, config: dbCfg ? { ...getServerSchoolProfile(), ...dbCfg } : getServerSchoolProfile() });
    } catch {
      res.json({ success: true, config: getServerSchoolProfile() });
    }
  });

  app.post('/api/school-config', async (req, res) => {
    try {
      const updated = saveServerSchoolProfile(req.body || {});
      schoolProfileDbCache = updated;
      const savedPermanent = await persistSchoolProfileToSupabase(updated);
      res.json({ success: true, config: updated, persistedPermanent: savedPermanent });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Failed to save school config' });
    }
  });

  app.get('/api/school-location', (_req, res) => {
    res.json(getSchoolLocation());
  });

  app.post('/api/school-location', (req, res) => {
    try {
      const updated = saveSchoolLocation(req.body);
      res.json({ success: true, location: updated });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Failed to update school location' });
    }
  });

  // Endpoints for School Shift Timing & Late/Overtime Rules
  app.get('/api/school-shift-settings', (_req, res) => {
    res.json(getSchoolShiftSettings());
  });

  app.post('/api/school-shift-settings', (req, res) => {
    try {
      const updated = saveSchoolShiftSettings(req.body);
      res.json({ success: true, settings: updated });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Failed to update school shift settings' });
    }
  });

  let syncRcWorkflowHook: ((targetUrl: string, force?: boolean) => Promise<boolean>) | null = null;

  // Endpoints for Manager-controlled Teacher Instant QR Attendance Access (All Classes)
  app.get('/api/teacher-qr-attendance-access', async (req, res) => {
    const localAccess = getTeacherQrAttendanceAccess();
    const forceRefresh = req.query.refresh === '1' || req.query.fresh === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    let sheetSynced = false;
    if (syncRcWorkflowHook) {
      sheetSynced = await syncRcWorkflowHook(targetUrl, forceRefresh || !localAccess.updatedAt);
    }
    const latestLocalAccess = getTeacherQrAttendanceAccess();
    res.json({ success: true, sheetSynced, access: latestLocalAccess });
  });

  app.post('/api/teacher-qr-attendance-access', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      // Ensure sibling workflow permissions (allowTeacherPtmView / allowParentView) are hydrated from Sheet before saving
      if (syncRcWorkflowHook && !reportCardWorkflowStore.accessConfig.updatedAt) {
        await syncRcWorkflowHook(targetUrl, true);
      }

      const updated = saveTeacherQrAttendanceAccess(req.body);

      reportCardWorkflowStore.accessConfig = {
        ...reportCardWorkflowStore.accessConfig,
        allowTeacherQrAttendance: updated.enabled,
        updatedBy: updated.updatedBy,
        updatedAt: updated.updatedAt,
      };
      saveReportCardWorkflowCache();

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'teacher_qr_attendance_access',
        action: 'update',
        details: updated,
        timestamp: Date.now(),
      });
      const wfBroadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'report_card_workflow',
        action: 'access_updated',
        details: updated,
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
          client.send(wfBroadcastMsg);
        }
      }

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveReportCardAccess',
        accessConfig: JSON.stringify(reportCardWorkflowStore.accessConfig),
        appsScriptUrl: targetUrl,
      });

      res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        access: updated,
      });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Failed to update teacher QR attendance access' });
    }
  });

  // Endpoints for Teacher Class Assignments by Manager
  app.get('/api/teacher-class-assignments', (_req, res) => {
    res.json({ assignments: getTeacherClassAssignments() });
  });

  app.post('/api/assign-teacher-class', (req, res) => {
    const { userId, assignedClass, userName, username, appsScriptUrl } = req.body || {};
    const updated = saveTeacherClassAssignment(
      String(userId || '').trim(),
      String(assignedClass || '').trim(),
      userName ? String(userName).trim() : undefined,
      username ? String(username).trim() : undefined
    );

    // Broadcast to connected WebSocket clients for real-time live sync across portals
    const updateBroadcast = JSON.stringify({
      type: 'APP_DATA_UPDATED',
      entity: 'users',
      action: 'assignTeacherClass',
      details: { userId, assignedClass, userName, username },
      timestamp: Date.now(),
    });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(updateBroadcast);
      }
    }

    // Forward to Google Apps Script
    forwardToGoogleAppsScript({
      action: 'assignTeacherClass',
      user_id: userId,
      assigned_class: assignedClass,
      user_name: userName,
      username: username,
      appsScriptUrl: appsScriptUrl || req.headers['x-apps-script-url'] || currentAppsScriptUrl,
    }).catch(() => {});

    res.json({ success: true, assignments: updated });
  });

  // Endpoints for Extended Teacher Profiles (Assigned_Subjects, Department, Teacher_Photo)
  app.get('/api/teacher-profiles', async (req, res) => {
    let localProfiles = getTeacherProfilesStore();
    const forceRefresh = req.query.refresh === '1' || req.query.sync === '1' || Object.keys(localProfiles).length === 0;
    const targetUrl = resolveTargetAppsScriptUrl(req);
    if (forceRefresh && targetUrl) {
      try {
        const sep = targetUrl.includes('?') ? '&' : '?';
        const gRes = await fetch(attachSecretToGasUrl(`${targetUrl}${sep}action=getTeacherProfiles`), {
          redirect: 'follow',
          signal: AbortSignal.timeout(8000),
        });
        if (gRes.ok) {
          const gJson: any = await gRes.json().catch(() => null);
          if (gJson && gJson.profiles && typeof gJson.profiles === 'object') {
            localProfiles = { ...gJson.profiles, ...localProfiles };
            if (req.query.refresh === '1') {
              // Sheet wins on explicit refresh when entries are newer
              for (const [k, v] of Object.entries(gJson.profiles as Record<string, TeacherProfileEntry>)) {
                const existing = localProfiles[k];
                if (!existing || String(v?.updated_at || '') >= String(existing?.updated_at || '')) {
                  localProfiles[k] = v;
                }
              }
            }
            try {
              fs.writeFileSync(TEACHER_PROFILES_FILE, JSON.stringify(localProfiles, null, 2), 'utf-8');
            } catch {}
          }
        }
      } catch {}
    }
    res.json({ profiles: localProfiles });
  });

  app.post('/api/teacher-profile', (req, res) => {
    const {
      userId,
      user_id,
      userName,
      user_name,
      username,
      assigned_subjects,
      department,
      teacher_photo,
      updated_by,
      appsScriptUrl,
    } = req.body || {};

    const resolvedId = String(userId || user_id || '').trim();
    const resolvedName = String(userName || user_name || '').trim();
    const resolvedUsername = String(username || '').trim();

    const updated = saveTeacherProfileStore(
      resolvedId,
      {
        assigned_subjects: String(assigned_subjects ?? '').trim(),
        department: String(department ?? '').trim(),
        teacher_photo: String(teacher_photo ?? '').trim(),
        updated_by: String(updated_by || 'Manager'),
      },
      resolvedName || undefined,
      resolvedUsername || undefined
    );

    const updateBroadcast = JSON.stringify({
      type: 'APP_DATA_UPDATED',
      entity: 'users',
      action: 'saveTeacherProfile',
      details: { userId: resolvedId, userName: resolvedName, username: resolvedUsername },
      timestamp: Date.now(),
    });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(updateBroadcast);
      }
    }

    forwardToGoogleAppsScript({
      action: 'saveTeacherProfile',
      user_id: resolvedId,
      user_name: resolvedName,
      username: resolvedUsername,
      assigned_subjects: String(assigned_subjects ?? '').trim(),
      department: String(department ?? '').trim(),
      teacher_photo: String(teacher_photo ?? '').trim(),
      updated_by: String(updated_by || 'Manager'),
      appsScriptUrl: appsScriptUrl || req.headers['x-apps-script-url'] || currentAppsScriptUrl,
    }).catch(() => {});

    res.json({ success: true, profiles: updated });
  });

  // Endpoints for Village & Auto Transport Config Sync (Server + Google Sheet 2-Way Sync)
  const TRANSPORT_AUTO_CONFIG_FILE = '/tmp/evs_transport_auto_config.json';
  const getLocalTransportAutoConfig = () => {
    try {
      if (fs.existsSync(TRANSPORT_AUTO_CONFIG_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(TRANSPORT_AUTO_CONFIG_FILE, 'utf-8'));
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return null;
  };

  app.get('/api/transport-auto-config', async (req, res) => {
    let config = getLocalTransportAutoConfig();
    const force = req.query.refresh === '1' || req.query.sync === '1' || !config;
    const targetUrl = resolveTargetAppsScriptUrl(req);
    if (force && targetUrl) {
      try {
        const sep = targetUrl.includes('?') ? '&' : '?';
        const gRes = await fetch(attachSecretToGasUrl(`${targetUrl}${sep}action=getTransportAutoConfig&_t=${Date.now()}`), {
          redirect: 'follow',
          signal: AbortSignal.timeout(8000),
        });
        if (gRes.ok) {
          const gJson: any = await gRes.json().catch(() => null);
          if (gJson?.config && typeof gJson.config === 'object') {
            if (!config || req.query.refresh === '1' || String(gJson.config.updatedAt || '') > String(config.updatedAt || '')) {
              config = gJson.config;
              try {
                fs.writeFileSync(TRANSPORT_AUTO_CONFIG_FILE, JSON.stringify(config, null, 2), 'utf-8');
              } catch {}
            }
          }
        }
      } catch {}
    }
    return res.json({
      success: true,
      config: config || { villageConfigs: {}, studentAutoMap: {}, includeTransportInFeeBilling: false },
    });
  });

  app.post('/api/transport-auto-config', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const b = req.body || {};
      const cfgIn = b.config && typeof b.config === 'object' ? b.config : b;
      const cleanCfg = {
        villageConfigs: cfgIn?.villageConfigs && typeof cfgIn.villageConfigs === 'object' ? cfgIn.villageConfigs : {},
        studentAutoMap: cfgIn?.studentAutoMap && typeof cfgIn.studentAutoMap === 'object' ? cfgIn.studentAutoMap : {},
        includeTransportInFeeBilling: Boolean(cfgIn?.includeTransportInFeeBilling),
        updatedAt: getLocalTimestampIST(),
      };
      try {
        fs.writeFileSync(TRANSPORT_AUTO_CONFIG_FILE, JSON.stringify(cleanCfg, null, 2), 'utf-8');
      } catch {}

      const updateBroadcast = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'transport_auto',
        action: 'saveTransportAutoConfig',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(updateBroadcast);
        }
      }

      const targetUrl = resolveTargetAppsScriptUrl(req);
      const gasRes = await forwardToGoogleAppsScript({
        action: 'saveTransportAutoConfig',
        config: cleanCfg,
        appsScriptUrl: targetUrl,
      });

      return res.json({
        success: true,
        sheetSynced: gasRes.ok,
        sheetError: gasRes.ok ? undefined : gasRes.error,
        config: cleanCfg,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to save transport auto config' });
    }
  });

  // Endpoints for Manager Add / Edit / Password Update / Delete Staff Users
  app.post('/api/users/save', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (staff && !isAdminDesignationServer(staff.designation)) {
        return res.status(403).json({
          success: false,
          error: 'केवल अधिकृत Manager/Admin ही स्टाफ जोड़ या पासवर्ड बदल सकते हैं।',
        });
      }

      const b = req.body || {};
      const uIn = b.user && typeof b.user === 'object' ? b.user : b;
      const isNew = b.isNew === true || uIn.isNew === true;
      const name = String(uIn.Name || uIn.name || '').trim();
      const mobile = String(uIn.Mobile_number || uIn.mobile_number || uIn.mobile || '').trim();
      const username = String(uIn.Username || uIn.username || '').trim();
      const password = String(uIn.Password || uIn.password || '').trim();
      const designation = String(uIn.Designation || uIn.designation || 'Teacher').trim();
      const assignedClass = String(uIn.Assigned_Class || uIn.assigned_class || '').trim();
      const assignedSubjects = String(uIn.Assigned_Subjects || uIn.assigned_subjects || '').trim();
      const department = String(uIn.Department || uIn.department || '').trim();
      let userId = String(uIn.User_ID || uIn.user_id || uIn.userId || '').trim();

      if (!name || (!username && !mobile)) {
        return res.status(400).json({
          success: false,
          error: 'स्टाफ का नाम और यूजरनेम या मोबाइल नंबर आवश्यक है।',
        });
      }
      if (isNew && !password) {
        return res.status(400).json({
          success: false,
          error: 'नए स्टाफ के लिए लॉगिन पासवर्ड डालना ज़रूरी है।',
        });
      }

      if (!userId) {
        userId = `USR-${Date.now().toString().slice(-6)}`;
      }

      const store = getCustomUsersStore();
      const storeKey = userId.toLowerCase();
      const prevEntry =
        store.users[storeKey] ||
        Object.values(store.users).find(
          (cu: any) =>
            (username && String(cu?.Username || '').trim().toLowerCase() === username.toLowerCase()) ||
            (userId && String(cu?.User_ID || '').trim().toLowerCase() === userId.toLowerCase())
        ) ||
        {};

      const hashedPassword = password
        ? (password.startsWith('scrypt$') ? password : hashSecretScrypt(password))
        : (prevEntry.Password || '');

      const nextRecord = {
        User_ID: userId,
        Mobile_number: mobile,
        Username: username || prevEntry.Username || mobile.replace(/\D/g, '').slice(-10),
        Password: hashedPassword,
        Name: name,
        Designation: designation,
        Assigned_Class: assignedClass,
        Assigned_Subjects: assignedSubjects || prevEntry.Assigned_Subjects || '',
        Department: department,
        Teacher_Photo: String(uIn.Teacher_Photo || prevEntry.Teacher_Photo || ''),
        updatedAt: getLocalTimestampIST(),
      };

      store.users[storeKey] = nextRecord;
      store.deletedIds = store.deletedIds.filter(
        (id) =>
          id.toLowerCase() !== userId.toLowerCase() &&
          (!nextRecord.Username || id.toLowerCase() !== nextRecord.Username.toLowerCase())
      );
      writeCustomUsersStore(store);

      cachedUsersForAuth.fetchedAt = 0;
      serverSheetCache.delete('users_safe');

      const updateBroadcast = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'users',
        action: 'saveUser',
        details: { userId, username: nextRecord.Username, name },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(updateBroadcast);
        }
      }

      const targetUrl = resolveTargetAppsScriptUrl(req);
      let supabaseSynced = false;
      let supabaseError: string | undefined;
      if (isSupabasePrimaryEnabled()) {
        const sbRes = await writePhaseAPrimaryToSupabase('saveUser', nextRecord);
        supabaseSynced = sbRes.ok;
        supabaseError = sbRes.ok ? undefined : sbRes.error;
      }

      const gasPayload = {
        action: 'saveUser',
        isNew,
        user: nextRecord,
        User_ID: nextRecord.User_ID,
        Mobile_number: nextRecord.Mobile_number,
        Username: nextRecord.Username,
        Password: nextRecord.Password,
        Name: nextRecord.Name,
        Designation: nextRecord.Designation,
        Assigned_Class: nextRecord.Assigned_Class,
        Assigned_Subjects: nextRecord.Assigned_Subjects,
        Department: nextRecord.Department,
        appsScriptUrl: targetUrl,
      };

      if (supabaseSynced) {
        // Primary DB saved ✓ — run Google Sheet backup asynchronously so Admin UI responds instantly
        forwardToGoogleAppsScript(gasPayload).catch(() => {});
        return res.json({
          success: true,
          storageSource: 'supabase',
          supabaseSynced: true,
          sheetBackupQueued: true,
          sheetSynced: true,
          user: stripSensitiveUserFields(nextRecord),
        });
      }

      const gasRes = await forwardToGoogleAppsScript(gasPayload);
      await triggerSupabaseDualWrite('saveUser', nextRecord, targetUrl).catch(() => {});

      return res.json({
        success: true,
        storageSource: 'sheet',
        supabaseSynced,
        supabaseError,
        sheetSynced: gasRes.ok,
        sheetError: gasRes.ok ? undefined : gasRes.error,
        user: stripSensitiveUserFields(nextRecord),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to save staff user' });
    }
  });

  app.post('/api/users/delete', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (staff && !isAdminDesignationServer(staff.designation)) {
        return res.status(403).json({
          success: false,
          error: 'केवल अधिकृत Manager/Admin ही स्टाफ रिकॉर्ड हटा सकते हैं।',
        });
      }

      const b = req.body || {};
      const userId = String(b.user_id || b.userId || b.User_ID || '').trim();
      const username = String(b.username || b.Username || '').trim();
      if (!userId && !username) {
        return res.status(400).json({ success: false, error: 'User ID or Username is required' });
      }

      const store = getCustomUsersStore();
      if (userId) {
        delete store.users[userId.toLowerCase()];
        if (!store.deletedIds.some((d) => d.toLowerCase() === userId.toLowerCase())) {
          store.deletedIds.push(userId);
        }
      }
      if (username) {
        if (!store.deletedIds.some((d) => d.toLowerCase() === username.toLowerCase())) {
          store.deletedIds.push(username);
        }
        for (const [k, v] of Object.entries(store.users)) {
          if (String((v as any)?.Username || '').trim().toLowerCase() === username.toLowerCase()) {
            delete store.users[k];
          }
        }
      }
      writeCustomUsersStore(store);

      cachedUsersForAuth.fetchedAt = 0;
      serverSheetCache.delete('users_safe');

      const updateBroadcast = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'users',
        action: 'deleteUser',
        details: { userId, username },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(updateBroadcast);
        }
      }

      const targetUrl = resolveTargetAppsScriptUrl(req);
      let supabaseSynced = false;
      let supabaseError: string | undefined;
      if (isSupabasePrimaryEnabled()) {
        const sbRes = await writePhaseAPrimaryToSupabase('deleteUser', { user_id: userId, username });
        supabaseSynced = sbRes.ok;
        supabaseError = sbRes.ok ? undefined : sbRes.error;
      }

      const gasPayload = {
        action: 'deleteUser',
        user_id: userId,
        username,
        appsScriptUrl: targetUrl,
      };

      if (supabaseSynced) {
        forwardToGoogleAppsScript(gasPayload).catch(() => {});
        return res.json({
          success: true,
          storageSource: 'supabase',
          supabaseSynced: true,
          sheetBackupQueued: true,
          sheetSynced: true,
        });
      }

      const gasRes = await forwardToGoogleAppsScript(gasPayload);
      await triggerSupabaseDualWrite('deleteUser', { user_id: userId, username }, targetUrl).catch(() => {});

      return res.json({
        success: true,
        storageSource: 'sheet',
        supabaseSynced,
        supabaseError,
        sheetSynced: gasRes.ok,
        sheetError: gasRes.ok ? undefined : gasRes.error,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to delete staff user' });
    }
  });

  // Endpoints for Teacher Performance Tracking, Monthly Leaderboard & Teacher of the Year
  app.get('/api/teacher-performance', async (req, res) => {
    const force = req.query.refresh === '1' || req.query.sync === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    await syncTeacherPerformanceFromSheet(force, targetUrl);
    res.json(teacherPerformanceStore);
  });

  app.post('/api/teacher-performance', async (req, res) => {
    try {
      const record = req.body;
      if (!record || !record.teacher_id) {
        return res.status(400).json({ error: 'teacher_id is required' });
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);

      const idx = teacherPerformanceStore.findIndex(
        (r) => r.id === record.id || (r.teacher_id === record.teacher_id && r.month === record.month)
      );
      if (idx >= 0) {
        teacherPerformanceStore[idx] = { ...teacherPerformanceStore[idx], ...record, timestamp: getLocalTimestampIST() };
      } else {
        teacherPerformanceStore.unshift({ ...record, timestamp: getLocalTimestampIST() });
      }
      saveTeacherPerformanceCache();

      // Forward to Google Apps Script (Teacher_Performance tab)
      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveTeacherPerformance',
        record: JSON.stringify(record),
        appsScriptUrl: targetUrl,
        ...record,
      });

      const savedIdx = teacherPerformanceStore.findIndex(
        (r) => r.id === record.id || (r.teacher_id === record.teacher_id && r.month === record.month)
      );
      if (savedIdx >= 0) {
        teacherPerformanceStore[savedIdx]._sheetSynced = gasResult.ok;
        saveTeacherPerformanceCache();
      }

      // Broadcast update to all connected clients via WebSocket
      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'teacher_performance',
        action: 'update',
        details: { teacherId: record.teacher_id, month: record.month },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
        }
      }

      res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : (gasResult.error || gasResult.response || 'Apps Script doPost में saveTeacherPerformance नहीं मिला'),
        message: gasResult.ok
          ? "Google Sheet 'Teacher_Performance' में शिक्षक प्रदर्शन सुरक्षित हो गया!"
          : `⚠️ स्थानीय सर्वर में सेव हुआ, लेकिन Google Sheet में नहीं गया: ${gasResult.error || 'Apps Script doPost अपडेट करें'}`,
        record,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error saving teacher performance' });
    }
  });

  // True 2-Way Push + Pull Sync for Teacher Performance
  app.post('/api/teacher-performance/sync-all', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const demoSeedIds = new Set(['tp_2026_09_t1', 'tp_2026_09_t2', 'tp_2026_09_t3', 'tp_2026_09_t4']);
      const localRecords = Array.isArray(req.body?.localRecords) ? req.body.localRecords : [];

      for (const loc of localRecords) {
        if (!loc || !loc.teacher_id || demoSeedIds.has(String(loc.id))) continue;
        const existsIdx = teacherPerformanceStore.findIndex(
          (r) => r.id === loc.id || (r.teacher_id === loc.teacher_id && r.month === loc.month)
        );
        if (existsIdx < 0) {
          teacherPerformanceStore.unshift({ ...loc, _sheetSynced: false });
        }
      }
      saveTeacherPerformanceCache();

      // 1. Inspect what is currently in Google Sheet
      let sheetIds = new Set<string>();
      let sheetKeys = new Set<string>();
      let sheetReachable = true;
      let fetchError = '';
      try {
        const sRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getTeacherPerformance&_t=${Date.now()}`), {
          redirect: 'follow',
          signal: AbortSignal.timeout(9000),
        });
        const sText = await sRes.text();
        if (!sRes.ok || sText.trim().startsWith('<')) {
          sheetReachable = false;
          fetchError = 'Apps Script Deployment अनुमति (Anyone) जांचें';
        } else {
          const sJson: any = JSON.parse(sText);
          if (sJson?.status === 'error') {
            sheetReachable = false;
            fetchError = String(sJson.message || sJson.error || 'Apps Script error');
          } else {
            const rows: any[] = Array.isArray(sJson) ? sJson : Array.isArray(sJson?.records) ? sJson.records : [];
            for (const row of rows) {
              if (!row || Array.isArray(row)) continue;
              const rid = String(row.id || '').trim();
              const tid = String(row.teacher_id || '').trim();
              const mo = normalizeSheetMonth(row.month);
              if (rid) sheetIds.add(rid);
              if (tid && mo) sheetKeys.add(`${tid}_${mo}`);
            }
          }
        }
      } catch (e: any) {
        sheetReachable = false;
        fetchError = e?.message || 'Google Sheet से कनेक्ट नहीं हो सका';
      }

      if (!sheetReachable) {
        return res.json({
          success: false,
          pushed: 0,
          failed: 1,
          sheetCount: 0,
          lastError: fetchError,
          records: teacherPerformanceStore,
        });
      }

      // 2. Push unsynced real records sequentially (1 by 1) to avoid Google Apps Script appendRow concurrency races
      const toPush = teacherPerformanceStore.filter(
        (r) => r && r.teacher_id && !demoSeedIds.has(String(r.id)) && !sheetIds.has(String(r.id)) && !sheetKeys.has(`${r.teacher_id}_${r.month}`)
      );

      let pushed = 0;
      let failed = 0;
      let lastError = '';
      for (const rec of toPush) {
        const r = await forwardToGoogleAppsScript({
          action: 'saveTeacherPerformance',
          record: JSON.stringify(rec),
          appsScriptUrl: targetUrl,
          ...rec,
        });
        if (r.ok) {
          pushed++;
          rec._sheetSynced = true;
        } else {
          failed++;
          if (!lastError) lastError = r.error || 'Sheet save error';
        }
      }
      saveTeacherPerformanceCache();

      // 3. Pull refreshed records from Google Sheet
      await syncTeacherPerformanceFromSheet(true, targetUrl);
      const sheetCount = Math.max(sheetIds.size + pushed, teacherPerformanceStore.filter((r) => !demoSeedIds.has(String(r.id))).length);

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'teacher_performance',
        action: 'sync',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      res.json({
        success: failed === 0,
        pushed,
        failed,
        sheetCount,
        lastError: lastError || undefined,
        records: teacherPerformanceStore,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, pushed: 0, failed: 1, lastError: err?.message, records: teacherPerformanceStore });
    }
  });

  // Endpoints for Weekly & Monthly Syllabus Tracker & Progress Planning
  app.get('/api/syllabus-tracker', async (req, res) => {
    const force = req.query.refresh === '1' || req.query.sync === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    await syncSyllabusTrackerFromSheet(force, targetUrl);
    const { teacher_id, month, class_name } = req.query;
    let filtered = syllabusTrackerStore;
    if (teacher_id) {
      filtered = filtered.filter((s) => s.teacher_id === teacher_id);
    }
    if (month) {
      filtered = filtered.filter((s) => s.month === month);
    }
    if (class_name) {
      filtered = filtered.filter((s) => s.class_name === class_name);
    }
    res.json(filtered);
  });

  app.post('/api/syllabus-tracker', async (req, res) => {
    try {
      const topic = req.body;
      if (!topic || !topic.teacher_id || !topic.topic_description) {
        return res.status(400).json({ error: 'teacher_id and topic_description are required' });
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);

      if (!topic.id) {
        topic.id = `syl_${(topic.month || '2026').replace('-', '_')}_${topic.teacher_id}_${Date.now()}`;
      }

      const idx = syllabusTrackerStore.findIndex((s) => s.id === topic.id);
      if (idx >= 0) {
        syllabusTrackerStore[idx] = { ...syllabusTrackerStore[idx], ...topic, timestamp: getLocalTimestampIST() };
      } else {
        syllabusTrackerStore.unshift({ ...topic, timestamp: getLocalTimestampIST() });
      }
      saveSyllabusTrackerCache();

      // Forward to Google Apps Script (Syllabus_Tracker tab)
      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveSyllabusTopic',
        topic: JSON.stringify(topic),
        appsScriptUrl: targetUrl,
        ...topic,
      });

      const savedIdx = syllabusTrackerStore.findIndex((s) => s.id === topic.id);
      if (savedIdx >= 0) {
        syllabusTrackerStore[savedIdx]._sheetSynced = gasResult.ok;
        saveSyllabusTrackerCache();
      }

      // Broadcast update via WebSocket
      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'syllabus_tracker',
        action: 'update',
        details: { teacherId: topic.teacher_id, month: topic.month, id: topic.id },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
        }
      }

      res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : (gasResult.error || gasResult.response || 'Apps Script doPost में saveSyllabusTopic नहीं मिला'),
        message: gasResult.ok
          ? "Google Sheet 'Syllabus_Tracker' में पाठ्यक्रम लक्ष्य सुरक्षित हो गया!"
          : `⚠️ स्थानीय सर्वर में सेव हुआ, लेकिन Google Sheet में नहीं गया: ${gasResult.error || 'Apps Script doPost अपडेट करें'}`,
        topic,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error saving syllabus tracker record' });
    }
  });

  // True 2-Way Push + Pull Sync for Syllabus Tracker
  app.post('/api/syllabus-tracker/sync-all', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const demoSeedIds = new Set(['syl_2026_09_sunita_1', 'syl_2026_09_sunita_2', 'syl_2026_09_sunita_3', 'syl_2026_09_sunita_4']);
      const localTopics = Array.isArray(req.body?.localTopics) ? req.body.localTopics : [];

      for (const loc of localTopics) {
        if (!loc || !loc.topic_description || demoSeedIds.has(String(loc.id))) continue;
        if (!syllabusTrackerStore.some((s) => s.id === loc.id)) {
          syllabusTrackerStore.unshift({ ...loc, _sheetSynced: false });
        }
      }
      saveSyllabusTrackerCache();

      let sheetIds = new Set<string>();
      let sheetReachable = true;
      let fetchError = '';
      try {
        const sRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getSyllabusTracker&_t=${Date.now()}`), {
          redirect: 'follow',
          signal: AbortSignal.timeout(9000),
        });
        const sText = await sRes.text();
        if (!sRes.ok || sText.trim().startsWith('<')) {
          sheetReachable = false;
          fetchError = 'Apps Script Deployment अनुमति (Anyone) जांचें';
        } else {
          const sJson: any = JSON.parse(sText);
          if (sJson?.status === 'error') {
            sheetReachable = false;
            fetchError = String(sJson.message || sJson.error || 'Apps Script error');
          } else {
            const rows: any[] = Array.isArray(sJson) ? sJson : Array.isArray(sJson?.topics) ? sJson.topics : [];
            for (const row of rows) {
              if (!row || Array.isArray(row)) continue;
              const tid = String(row.id || '').trim();
              if (tid) sheetIds.add(tid);
            }
          }
        }
      } catch (e: any) {
        sheetReachable = false;
        fetchError = e?.message || 'Google Sheet से कनेक्ट नहीं हो सका';
      }

      if (!sheetReachable) {
        return res.json({
          success: false,
          pushed: 0,
          failed: 1,
          sheetCount: 0,
          lastError: fetchError,
          topics: syllabusTrackerStore,
        });
      }

      const toPush = syllabusTrackerStore.filter(
        (t) => t && t.topic_description && !demoSeedIds.has(String(t.id)) && !sheetIds.has(String(t.id))
      );

      let pushed = 0;
      let failed = 0;
      let lastError = '';
      for (const topic of toPush) {
        const r = await forwardToGoogleAppsScript({
          action: 'saveSyllabusTopic',
          topic: JSON.stringify(topic),
          appsScriptUrl: targetUrl,
          ...topic,
        });
        if (r.ok) {
          pushed++;
          topic._sheetSynced = true;
        } else {
          failed++;
          if (!lastError) lastError = r.error || 'Sheet save error';
        }
      }
      saveSyllabusTrackerCache();

      await syncSyllabusTrackerFromSheet(true, targetUrl);
      const sheetCount = Math.max(sheetIds.size + pushed, syllabusTrackerStore.filter((t) => !demoSeedIds.has(String(t.id))).length);

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'syllabus_tracker',
        action: 'sync',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      res.json({
        success: failed === 0,
        pushed,
        failed,
        sheetCount,
        lastError: lastError || undefined,
        topics: syllabusTrackerStore,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, pushed: 0, failed: 1, lastError: err?.message, topics: syllabusTrackerStore });
    }
  });

  app.delete('/api/syllabus-tracker/:id', async (req, res) => {
    const id = req.params.id;
    const targetUrl = resolveTargetAppsScriptUrl(req);
    syllabusTrackerStore = syllabusTrackerStore.filter((s) => s.id !== id);
    saveSyllabusTrackerCache();
    const gasResult = await forwardToGoogleAppsScript({
      action: 'deleteSyllabusTopic',
      id,
      appsScriptUrl: targetUrl,
    });
    const broadcastMsg = JSON.stringify({
      type: 'APP_DATA_UPDATED',
      entity: 'syllabus_tracker',
      action: 'delete',
      details: { id },
      timestamp: Date.now(),
    });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
    }
    res.json({
      success: true,
      sheetSynced: gasResult.ok,
      sheetError: gasResult.ok ? undefined : (gasResult.error || gasResult.response),
      message: gasResult.ok
        ? 'पाठ्यक्रम लक्ष्य Google Sheet से भी हटा दिया गया'
        : `⚠️ ऐप से हटा, पर Google Sheet में नहीं: ${gasResult.error || 'Apps Script अपडेट करें'}`,
    });
  });

  // Endpoints for Weekly Subject Tests & Student Test Marks (25-pt Teacher Parameter)
  app.get('/api/weekly-tests', async (req, res) => {
    const force = req.query.refresh === '1' || req.query.sync === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    await syncWeeklyTestsFromSheet(force, targetUrl);
    const { teacher_id, month, class_name } = req.query;
    let filtered = weeklyTestsStore;
    if (teacher_id) {
      filtered = filtered.filter((t) => String(t.teacher_id) === String(teacher_id));
    }
    if (month) {
      filtered = filtered.filter((t) => String(t.month) === String(month));
    }
    if (class_name) {
      filtered = filtered.filter((t) => String(t.class_name) === String(class_name));
    }
    res.json(filtered);
  });

  app.post('/api/weekly-tests', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const batchInput: any[] = Array.isArray(req.body?.records)
        ? req.body.records
        : req.body
        ? [req.body]
        : [];
      const validRecords = batchInput.filter((r) => r && (r.student_id || r.student_name));
      if (validRecords.length === 0) {
        return res.status(400).json({ error: 'Valid weekly test record(s) required' });
      }

      const nowIso = getLocalTimestampIST();
      const savedRecords: any[] = [];
      for (const rec of validRecords) {
        const rid = String(
          rec.id || `wt_${(rec.month || '2026').replace('-', '_')}_${rec.student_id || 's'}_${Date.now()}`
        ).trim();
        const normalized = { ...rec, id: rid, timestamp: nowIso };
        const idx = weeklyTestsStore.findIndex((w) => w.id === rid);
        if (idx >= 0) {
          weeklyTestsStore[idx] = { ...weeklyTestsStore[idx], ...normalized };
        } else {
          weeklyTestsStore.unshift(normalized);
        }
        savedRecords.push(normalized);
      }
      saveWeeklyTestsCache();

      let sheetSynced = false;
      let sheetError = '';
      const batchRes = await forwardToGoogleAppsScript({
        action: 'saveWeeklyTestsBatch',
        records: JSON.stringify(savedRecords),
        appsScriptUrl: targetUrl,
      });

      if (batchRes.ok) {
        sheetSynced = true;
      } else {
        sheetError = batchRes.error || batchRes.response || 'Apps Script doPost में saveWeeklyTestsBatch / saveWeeklyTest नहीं मिला';
        if (savedRecords.length === 1) {
          const singleRes = await forwardToGoogleAppsScript({
            action: 'saveWeeklyTest',
            record: JSON.stringify(savedRecords[0]),
            appsScriptUrl: targetUrl,
            ...savedRecords[0],
          });
          if (singleRes.ok) {
            sheetSynced = true;
            sheetError = '';
          }
        }
      }

      if (sheetSynced) {
        const savedSet = new Set(savedRecords.map((s) => s.id));
        weeklyTestsStore.forEach((w) => {
          if (savedSet.has(w.id)) w._sheetSynced = true;
        });
        saveWeeklyTestsCache();
      }

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'weekly_tests',
        action: 'update',
        details: { count: savedRecords.length },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      res.json({
        success: true,
        sheetSynced,
        sheetError: sheetSynced ? undefined : sheetError,
        message: sheetSynced
          ? `Google Sheet 'Weekly_Tests' में ${savedRecords.length} टेस्ट प्रविष्टियाँ सुरक्षित हो गईं!`
          : `⚠️ ऐप में सेव हुआ, पर Sheet में नहीं गया: ${sheetError}`,
        records: savedRecords,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Error saving weekly test records' });
    }
  });

  app.delete('/api/weekly-tests/:id', async (req, res) => {
    const id = req.params.id;
    const targetUrl = resolveTargetAppsScriptUrl(req);
    let gasResult: { ok: boolean; error?: string; response?: string } = { ok: false };

    if (id.startsWith('session:')) {
      const sessId = id.slice('session:'.length);
      const removed = weeklyTestsStore.filter((w) => w.test_session_id === sessId);
      weeklyTestsStore = weeklyTestsStore.filter((w) => w.test_session_id !== sessId);
      saveWeeklyTestsCache();
      for (const r of removed) {
        gasResult = await forwardToGoogleAppsScript({
          action: 'deleteWeeklyTest',
          id: r.id,
          appsScriptUrl: targetUrl,
        });
      }
    } else {
      weeklyTestsStore = weeklyTestsStore.filter((w) => w.id !== id);
      saveWeeklyTestsCache();
      gasResult = await forwardToGoogleAppsScript({
        action: 'deleteWeeklyTest',
        id,
        appsScriptUrl: targetUrl,
      });
    }

    const broadcastMsg = JSON.stringify({
      type: 'APP_DATA_UPDATED',
      entity: 'weekly_tests',
      action: 'delete',
      details: { id },
      timestamp: Date.now(),
    });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
    }

    res.json({
      success: true,
      sheetSynced: gasResult.ok,
      message: gasResult.ok ? 'Weekly test deleted from sheet' : 'Deleted locally',
    });
  });

  // Endpoints for School Holidays (Sunday ke alawa chhuttiyan)
  app.get('/api/school-holidays', async (req, res) => {
    const force = req.query.refresh === '1' || req.query.sync === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    await syncSchoolHolidaysFromSheet(force, targetUrl);
    res.json(schoolHolidaysStore);
  });

  app.post('/api/school-holidays', async (req, res) => {
    try {
      const holiday = req.body;
      if (!holiday || !holiday.title || !holiday.date) {
        return res.status(400).json({ error: 'title and date are required' });
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);

      if (!holiday.id) {
        holiday.id = `hol_${holiday.date.replace(/-/g, '_')}_${Date.now()}`;
      }

      const idx = schoolHolidaysStore.findIndex((h) => h.id === holiday.id || (h.date === holiday.date && h.title === holiday.title));
      if (idx >= 0) {
        schoolHolidaysStore[idx] = { ...schoolHolidaysStore[idx], ...holiday, timestamp: getLocalTimestampIST() };
      } else {
        schoolHolidaysStore.push({ ...holiday, timestamp: getLocalTimestampIST() });
      }
      // Sort chronologically by date
      schoolHolidaysStore.sort((a, b) => a.date.localeCompare(b.date));
      saveSchoolHolidaysCache();

      // Forward to Google Apps Script (School_Holidays tab)
      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveSchoolHoliday',
        holiday: JSON.stringify(holiday),
        appsScriptUrl: targetUrl,
        ...holiday,
      });

      const savedHolIdx = schoolHolidaysStore.findIndex((h) => h.id === holiday.id);
      if (savedHolIdx >= 0) {
        schoolHolidaysStore[savedHolIdx]._sheetSynced = gasResult.ok;
        saveSchoolHolidaysCache();
      }

      // Broadcast update via WebSocket
      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'school_holidays',
        action: 'update',
        details: { id: holiday.id, title: holiday.title, date: holiday.date },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
        }
      }

      res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : (gasResult.error || gasResult.response || 'Apps Script doPost में saveSchoolHoliday नहीं मिला'),
        message: gasResult.ok
          ? "Google Sheet 'School_Holidays' में अवकाश सुरक्षित हो गया!"
          : `⚠️ स्थानीय सर्वर में सेव हुआ, लेकिन Google Sheet में नहीं गया: ${gasResult.error || 'Apps Script doPost अपडेट करें'}`,
        holiday,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error saving holiday' });
    }
  });

  // True 2-Way Push + Pull Sync for School Holidays
  app.post('/api/school-holidays/sync-all', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const defaultIds = new Set(DEFAULT_SCHOOL_HOLIDAYS.map((d) => d.id));
      const localHolidays = Array.isArray(req.body?.localHolidays) ? req.body.localHolidays : [];

      for (const loc of localHolidays) {
        if (!loc || !loc.title || !loc.date || defaultIds.has(String(loc.id))) continue;
        if (!schoolHolidaysStore.some((h) => h.id === loc.id || (h.date === loc.date && h.title === loc.title))) {
          schoolHolidaysStore.push({ ...loc, _sheetSynced: false });
        }
      }
      schoolHolidaysStore.sort((a, b) => a.date.localeCompare(b.date));
      saveSchoolHolidaysCache();

      let sheetIds = new Set<string>();
      let sheetDateKeys = new Set<string>();
      let sheetReachable = true;
      let fetchError = '';
      try {
        const sRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getSchoolHolidays&_t=${Date.now()}`), {
          redirect: 'follow',
          signal: AbortSignal.timeout(9000),
        });
        const sText = await sRes.text();
        if (!sRes.ok || sText.trim().startsWith('<')) {
          sheetReachable = false;
          fetchError = 'Apps Script Deployment अनुमति (Anyone) जांचें';
        } else {
          const sJson: any = JSON.parse(sText);
          if (sJson?.status === 'error') {
            sheetReachable = false;
            fetchError = String(sJson.message || sJson.error || 'Apps Script error');
          } else {
            const rows: any[] = Array.isArray(sJson) ? sJson : Array.isArray(sJson?.holidays) ? sJson.holidays : [];
            for (const row of rows) {
              if (!row || Array.isArray(row)) continue;
              const hid = String(row.id || '').trim();
              const hd = normalizeSheetDate(row.date);
              if (hid) sheetIds.add(hid);
              if (hd) sheetDateKeys.add(hd);
            }
          }
        }
      } catch (e: any) {
        sheetReachable = false;
        fetchError = e?.message || 'Google Sheet से कनेक्ट नहीं हो सका';
      }

      if (!sheetReachable) {
        return res.json({
          success: false,
          pushed: 0,
          failed: 1,
          sheetCount: 0,
          lastError: fetchError,
          holidays: schoolHolidaysStore,
        });
      }

      const toPush = schoolHolidaysStore.filter(
        (h) => h && h.title && h.date && !defaultIds.has(String(h.id)) && !sheetIds.has(String(h.id)) && !sheetDateKeys.has(String(h.date))
      );

      let pushed = 0;
      let failed = 0;
      let lastError = '';
      for (const hol of toPush) {
        const r = await forwardToGoogleAppsScript({
          action: 'saveSchoolHoliday',
          holiday: JSON.stringify(hol),
          appsScriptUrl: targetUrl,
          ...hol,
        });
        if (r.ok) {
          pushed++;
          hol._sheetSynced = true;
        } else {
          failed++;
          if (!lastError) lastError = r.error || 'Sheet save error';
        }
      }
      saveSchoolHolidaysCache();

      await syncSchoolHolidaysFromSheet(true, targetUrl);
      const sheetCount = Math.max(sheetIds.size + pushed, schoolHolidaysStore.filter((h) => !defaultIds.has(String(h.id))).length);

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'school_holidays',
        action: 'sync',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      res.json({
        success: failed === 0,
        pushed,
        failed,
        sheetCount,
        lastError: lastError || undefined,
        holidays: schoolHolidaysStore,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, pushed: 0, failed: 1, lastError: err?.message, holidays: schoolHolidaysStore });
    }
  });

  app.delete('/api/school-holidays/:id', async (req, res) => {
    const id = req.params.id;
    const targetUrl = resolveTargetAppsScriptUrl(req);
    schoolHolidaysStore = schoolHolidaysStore.filter((h) => h.id !== id);
    saveSchoolHolidaysCache();
    const gasResult = await forwardToGoogleAppsScript({
      action: 'deleteSchoolHoliday',
      id,
      appsScriptUrl: targetUrl,
    });
    const broadcastMsg = JSON.stringify({
      type: 'APP_DATA_UPDATED',
      entity: 'school_holidays',
      action: 'delete',
      details: { id },
      timestamp: Date.now(),
    });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
    }
    res.json({
      success: true,
      sheetSynced: gasResult.ok,
      sheetError: gasResult.ok ? undefined : (gasResult.error || gasResult.response),
      message: gasResult.ok
        ? 'अवकाश Google Sheet से भी हटा दिया गया'
        : `⚠️ ऐप से हटा, पर Google Sheet में नहीं: ${gasResult.error || 'Apps Script अपडेट करें'}`,
    });
  });

  // Get list of deleted receipts
  app.get('/api/deleted-receipts', (_req, res) => {
    res.json({ receipts: getDeletedReceipts() });
  });

  // Add a deleted receipt
  app.post('/api/deleted-receipts', (req, res) => {
    const receiptNo = req.body?.receipt_no || req.body?.receiptNo;
    const list = saveDeletedReceipt(receiptNo);
    res.json({ success: true, receipts: list });
  });

  // Get list of deleted homework IDs & keys
  app.get('/api/deleted-homework', (_req, res) => {
    res.json({ deleted: getDeletedHomework() });
  });

  // Add a deleted homework ID / key
  app.post('/api/deleted-homework', (req, res) => {
    const id = req.body?.id || req.body?.homework_id || req.body?.key;
    const list = saveDeletedHomework(id);
    if (req.body?.composite_key) {
      saveDeletedHomework(req.body.composite_key);
    }
    if (id) {
      deleteHomeworkItem(id);
    }
    res.json({ success: true, deleted: list });
  });

  // Delete homework endpoint
  app.delete('/api/homework/:id', async (req, res) => {
    const { id } = req.params;
    if (isSupabasePrimaryEnabled() && id) {
      await writePhaseAPrimaryToSupabase('deleteHomework', { homework_id: id });
      invalidateServerSheetCache('homework');
    }
    const list = deleteHomeworkItem(id);
    res.json({ success: true, homework: list });
  });

  app.post('/api/homework/delete', async (req, res) => {
    const id = req.body?.id || req.body?.homework_id;
    const compositeKey = req.body?.composite_key;
    if (isSupabasePrimaryEnabled() && (id || compositeKey)) {
      await writePhaseAPrimaryToSupabase('deleteHomework', { homework_id: id || compositeKey, composite_key: compositeKey });
      invalidateServerSheetCache('homework');
    }
    if (id) deleteHomeworkItem(id);
    if (compositeKey) deleteHomeworkItem(compositeKey);
    res.json({ success: true });
  });

  // Get list of deleted students
  app.get('/api/deleted-students', (_req, res) => {
    res.json({ students: getDeletedStudents() });
  });

  // Add a deleted student ID
  app.post('/api/deleted-students', (req, res) => {
    const sId = req.body?.student_id || req.body?.studentId || req.body?.id;
    const list = saveDeletedStudent(sId);
    res.json({ success: true, students: list });
  });

  // Delete student endpoint
  app.delete('/api/students/:id', (req, res) => {
    const { id } = req.params;
    const list = saveDeletedStudent(id);
    res.json({ success: true, students: list });
  });

  // Forward any action payload (addStudent, addFee, etc.) to Google Apps Script
  app.post('/api/forward-apps-script', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      let payload = req.body;
      if (typeof payload === 'string') {
        try {
          payload = JSON.parse(payload);
        } catch {}
      }

      // Server-side Role Permission Enforcement for Financial Modifications
      if (['editFee', 'deleteFee', 'reverseFeeReceipt'].includes(String(payload?.action || ''))) {
        const session = verifyStaffSessionToken(req);
        if (session && session.effectiveRole !== 'admin') {
          return res.status(403).json({
            success: false,
            error: 'केवल अधिकृत Manager/Admin ही सत्यापित फीस रसीद को एडिट, डिलीट या रिवर्स कर सकते हैं।',
          });
        }
        const actorName = session?.name || String(payload?.received_by || payload?.reversed_by || 'Manager');
        const actorId = session?.userId || '';
        const actorRole = session?.effectiveRole || 'admin';
        const auditEntry = appendServerFeeAuditLog({
          action: payload.action === 'deleteFee' ? 'DELETE' : payload.action === 'reverseFeeReceipt' ? 'REVERSE' : 'EDIT',
          receiptNumber: String(payload.original_receipt_no || payload.receipt_no || ''),
          studentId: String(payload.student_id || ''),
          studentName: String(payload.student_name || ''),
          amountBefore: payload.amount_before !== undefined ? Number(payload.amount_before) : undefined,
          amountAfter: payload.action === 'deleteFee' || payload.action === 'reverseFeeReceipt' ? 0 : (payload.amount_paid !== undefined ? Number(payload.amount_paid) : undefined),
          reason: String(payload.reason || payload.reversal_reason || (payload.action === 'deleteFee' ? 'Receipt deleted by Admin' : 'Receipt updated by Admin')),
          beforeSummary: String(payload.before_summary || ''),
          afterSummary: String(payload.after_summary || ''),
          actorName,
          actorId,
          actorRole,
        });
        forwardToGoogleAppsScript({ action: 'logFeeAudit', audit: auditEntry }).catch(() => {});
      }

      // Pre-persist locally to prevent any data loss
      if (payload?.action === 'deleteFee' && payload?.receipt_no) {
        saveDeletedReceipt(payload.receipt_no);
      } else if (payload?.action === 'deleteStudent') {
        const sid = payload?.student_id || payload?.studentId;
        if (sid) saveDeletedStudent(sid);
      } else if (payload?.action === 'deleteHomework') {
        if (payload?.homework_id) deleteHomeworkItem(payload.homework_id);
        if (payload?.composite_key) deleteHomeworkItem(payload.composite_key);
      } else if (payload?.action === 'addHomework') {
        saveHomeworkItem(payload);
      } else if (payload?.action === 'addBehavior') {
        const isPresStr = (payload.is_present === false || payload.Is_Present === false || String(payload.is_present || '').toLowerCase() === 'absent') ? 'Absent' : 'Present';
        const isBathedStr = (payload.is_bathed === false || payload.Is_Bathed === false || String(payload.is_bathed || '').toLowerCase() === 'no') ? 'No' : 'Yes';
        const nailsCleanStr = (payload.nails_clean === false || payload.Nails_Clean === false || String(payload.nails_clean || '').toLowerCase() === 'no') ? 'No' : 'Yes';
        const uniformCleanStr = (payload.uniform_clean === false || payload.Uniform_clean === false || String(payload.uniform_clean || '').toLowerCase() === 'no') ? 'No' : 'Yes';
        const disciplineStr = (payload.discipline === false || payload.Discipline === false || String(payload.discipline || '').toLowerCase() === 'needs improvement') ? 'Needs Improvement' : 'Good';
        payload.is_present = isPresStr;
        payload.Is_Present = isPresStr === 'Present';
        payload.is_bathed = isBathedStr;
        payload.Is_Bathed = isBathedStr === 'Yes';
        payload.nails_clean = nailsCleanStr;
        payload.Nails_Clean = nailsCleanStr === 'Yes';
        payload.uniform_clean = uniformCleanStr;
        payload.Uniform_clean = uniformCleanStr === 'Yes';
        payload.discipline = disciplineStr;
        payload.Discipline = disciplineStr === 'Good';
        saveBehaviorItem(payload);
      } else if (payload?.action === 'batchAddBehavior' && (Array.isArray(payload?.records) || Array.isArray(payload?.behavior))) {
        const bItems = payload.records || payload.behavior;
        for (const b of bItems) {
          saveBehaviorItem(b);
        }
      } else if (payload?.action === 'updateHomeworkTracker') {
        saveHwTrackerItem(payload);
      } else if (payload?.action === 'bulkUpdateHomeworkTracker' && Array.isArray(payload?.student_ids)) {
        const cleanDate = payload.date || getLocalDateIST();
        const hwClass = payload.class || '';
        const hwSubject = payload.subject || 'General';
        const targetStatus = payload.status || 'Completed';
        for (const sId of payload.student_ids) {
          const itemPayload = {
            action: 'updateHomeworkTracker',
            record_id: `TRK-${sId}-${cleanDate}`,
            student_id: sId,
            date: cleanDate,
            class: hwClass,
            subject: hwSubject,
            status: targetStatus,
          };
          saveHwTrackerItem(itemPayload);
        }
      } else if (payload?.action === 'updateBusTracking') {
        processTelemetryPayload(payload);
      } else if (payload?.action === 'recordStaffAttendance' || payload?.action === 'addStaffAttendance') {
        saveStaffAttendanceRecord(payload);
      } else if (payload?.action === 'assignTeacherClass') {
        saveTeacherClassAssignment(
          String(payload.user_id || payload.userId || '').trim(),
          String(payload.assigned_class || payload.assignedClass || '').trim()
        );
      }

      // Check if client provided a specific custom URL in payload or headers (SSRF validated)
      const rawClientUrl = payload?.appsScriptUrl || req.headers['x-apps-script-url'];
      const targetUrl = sanitizeAppsScriptUrl(rawClientUrl);

      if (typeof rawClientUrl === 'string' && rawClientUrl.trim() && targetUrl === rawClientUrl.trim()) {
        currentAppsScriptUrl = targetUrl;
        try {
          fs.writeFileSync(URL_CONFIG_FILE, currentAppsScriptUrl, 'utf-8');
        } catch {}
      }

      const forwardBody = APPS_SCRIPT_SECRET
        ? { ...payload, api_secret: APPS_SCRIPT_SECRET }
        : payload;

      console.log(`[AppsScriptForwarder] Action: ${payload?.action}, Target: ${targetUrl}`);

      // Phase A: Write to Supabase FIRST, invalidate cache & broadcast immediately, backup to Google Sheet in background
      const actRawPhaseA = String(payload?.action || '').trim();
      const actLowerPhaseA = actRawPhaseA.toLowerCase();
      const hasBase64PhotoUpload =
        actLowerPhaseA === 'addstudent' &&
        typeof payload?.student_photo === 'string' &&
        payload.student_photo.startsWith('data:image/');

      // Enforce Admin-only guard when a staff session is attached for destructive user/student actions
      if (['deleteUser', 'deleteStudent'].includes(String(payload?.action || ''))) {
        const session = verifyStaffSessionToken(req);
        if (session && session.effectiveRole !== 'admin') {
          return res.status(403).json({
            success: false,
            error: 'केवल अधिकृत Manager/Admin ही यह रिकॉर्ड हटा सकते हैं।',
          });
        }
      }

      // Demo Sandbox protection: never write visitor edits to real DB/Sheet
      if (IS_DEMO_SANDBOX && ['addStudent', 'deleteStudent', 'addFee', 'editFee', 'deleteFee', 'reverseFeeReceipt'].includes(String(payload?.action || ''))) {
        return res.json({
          success: true,
          demoLocalOnly: true,
          message: 'सेफ़ डेमो मोड: यह बदलाव केवल आपके फ़ोन में सहेजा गया है।',
        });
      }

      // Foolproof server-side Student Seat Limit guard for addStudent
      if (actLowerPhaseA === 'addstudent' && !IS_DEMO_SANDBOX && payload?.student_id) {
        try {
          const lic = await resolveServerLicenseStatus(false);
          if (lic?.billing && !lic.billing.canAddStudent) {
            const stuIdCheck = String(payload.student_id || '').trim().toUpperCase();
            const existingCheck = await saasSbFetch(
              `students?school_id=eq.${encodeURIComponent(SERVER_SCHOOL_ID)}&student_id=eq.${encodeURIComponent(stuIdCheck)}&select=student_id&limit=1`
            );
            const existingRows = existingCheck && existingCheck.ok ? await existingCheck.json().catch(() => []) : [];
            if (!Array.isArray(existingRows) || existingRows.length === 0) {
              return res.status(403).json({
                success: false,
                code: 'STUDENT_LIMIT_REACHED',
                error: `आपकी सीमा (${lic.billing.effectiveStudentLimit} छात्र) पूरी हो गई है। Extra Student Add-on लें या प्लान अपग्रेड करें।`,
                billing: lic.billing,
              });
            }
          }
        } catch {}
      }

      if (isSupabasePrimaryEnabled() && !hasBase64PhotoUpload) {
        let primaryWrite: { handled: boolean; ok: boolean; table?: string; moduleKey?: string; error?: string } =
          await writePhaseAPrimaryToSupabase(actRawPhaseA, payload);
        if (!primaryWrite.handled) {
          const p3Write = await writePhase3ActionToSupabase(actRawPhaseA, payload);
          if (p3Write.handled) primaryWrite = p3Write;
        }
        if (primaryWrite.handled && primaryWrite.ok) {
          if (primaryWrite.table === 'students') invalidateServerSheetCache('students');
          else if (primaryWrite.table === 'fee_collection') {
            invalidateServerSheetCache('fee_collection');
            invalidateServerSheetCache('students');
          } else if (primaryWrite.table === 'behavior_records') invalidateServerSheetCache('behavior');
          else if (primaryWrite.table === 'app_users') {
            invalidateServerSheetCache('users_safe');
            cachedUsersForAuth.fetchedAt = 0;
          } else if (primaryWrite.table) {
            invalidateServerSheetCache(primaryWrite.table);
          }

          // Broadcast real-time update immediately to all connected devices
          try {
            let entity = 'all';
            if (actRawPhaseA.includes('Fee')) entity = 'fee';
            else if (actRawPhaseA.includes('Student')) entity = 'student';
            else if (actRawPhaseA.includes('Behavior')) entity = 'behavior';
            else if (actRawPhaseA.includes('Homework')) entity = 'homework';
            else if (actRawPhaseA.includes('Notice')) entity = 'notice';
            else if (actRawPhaseA.includes('Bus') || actRawPhaseA.includes('Route')) entity = 'bus';
            else if (actRawPhaseA.includes('User') || actRawPhaseA.includes('Teacher')) entity = 'users';

            const broadcastMsg = JSON.stringify({
              type: 'APP_DATA_UPDATED',
              action: actRawPhaseA,
              entity,
              payload,
              source: 'supabase',
              timestamp: Date.now(),
            });
            for (const client of clients) {
              if (client.readyState === WebSocket.OPEN) {
                client.send(broadcastMsg);
              }
            }
          } catch {}

          // Background Google Sheet backup (non-blocking)
          void (async () => {
            try {
              if (actLowerPhaseA === 'bulkupdatehomeworktracker' && Array.isArray(payload?.student_ids)) {
                const cleanDate = payload.date || getLocalDateIST();
                const hwClass = payload.class || '';
                const hwSubject = payload.subject || 'General';
                const targetStatus = payload.status || 'Completed';
                for (const sId of payload.student_ids) {
                  const itemPayload = {
                    action: 'updateHomeworkTracker',
                    record_id: `TRK-${sId}-${cleanDate}`,
                    student_id: sId,
                    date: cleanDate,
                    class: hwClass,
                    subject: hwSubject,
                    status: targetStatus,
                    ...(APPS_SCRIPT_SECRET ? { api_secret: APPS_SCRIPT_SECRET } : {}),
                  };
                  fetch(targetUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: JSON.stringify(itemPayload),
                    signal: AbortSignal.timeout(12000),
                  }).catch(() => {});
                }
              }
              const bgRes = await fetch(targetUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify(forwardBody),
                signal: AbortSignal.timeout(15000),
              });
              const bgText = await bgRes.text().catch(() => '');
              if (bgRes.ok && actLowerPhaseA === 'reversefeereceipt') {
                // Keep authoritative student balance mirrored after reversal if Sheet returns updated student data
                const sRows = await loadPhase1SourceRows('students', targetUrl).catch(() => []);
                if (sRows.length > 0) {
                  await upsertPhase1TableRows('students', sRows, 5000).catch(() => {});
                  invalidateServerSheetCache('students');
                }
              }
              if (!bgRes.ok) {
                console.warn(`[SheetBackup] ${actRawPhaseA} HTTP ${bgRes.status}: ${bgText.slice(0, 120)}`);
              }
            } catch (bgErr: any) {
              console.warn(`[SheetBackup] ${actRawPhaseA} warning: ${bgErr?.message || bgErr}`);
            }
          })();

          return res.json({
            success: true,
            storageSource: 'supabase',
            supabaseSynced: true,
            sheetBackupQueued: true,
          });
        }
      }

      // If bulk update, also send individual items to Apps Script targetUrl
      if (payload?.action === 'bulkUpdateHomeworkTracker' && Array.isArray(payload?.student_ids)) {
        const cleanDate = payload.date || getLocalDateIST();
        const hwClass = payload.class || '';
        const hwSubject = payload.subject || 'General';
        const targetStatus = payload.status || 'Completed';
        for (const sId of payload.student_ids) {
          const itemPayload = {
            action: 'updateHomeworkTracker',
            record_id: `TRK-${sId}-${cleanDate}`,
            student_id: sId,
            date: cleanDate,
            class: hwClass,
            subject: hwSubject,
            status: targetStatus,
            ...(APPS_SCRIPT_SECRET ? { api_secret: APPS_SCRIPT_SECRET } : {}),
          };
          fetch(targetUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(itemPayload),
          }).catch(() => {});
        }
      }

      let responseText = '';
      let remoteOk = false;
      let remoteStatus = 200;

      try {
        const response = await fetch(targetUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(forwardBody),
        });
        remoteStatus = response.status;
        responseText = await response.text();
        remoteOk = response.ok;
      } catch (networkErr: any) {
        console.warn(`[AppsScriptForwarder] Remote network warning: ${networkErr.message}`);
      }

      let parsedJson: any = null;
      try {
        parsedJson = JSON.parse(responseText);
      } catch {}

      const isRemoteSuccess = remoteOk && (!parsedJson || (parsedJson.status !== 'error' && parsedJson.error !== 'Invalid action'));
      if (isRemoteSuccess) {
        const actLower = String(payload?.action || '').toLowerCase();
        if (actLower.includes('student')) invalidateServerSheetCache('students');
        else if (actLower.includes('fee')) invalidateServerSheetCache('fee_collection');
        else if (actLower.includes('homeworktracker')) invalidateServerSheetCache('homework_tracker');
        else if (actLower.includes('homework')) invalidateServerSheetCache('homework');
        else if (actLower.includes('behavior')) invalidateServerSheetCache('behavior');
        else if (actLower.includes('staffattendance')) invalidateServerSheetCache('staff_attendance');
        else if (actLower.includes('notice')) invalidateServerSheetCache('notices');
        else if (actLower.includes('routestop')) invalidateServerSheetCache('route_stops');
        else if (actLower.includes('user') || actLower.includes('teacher')) invalidateServerSheetCache('users_safe');
        // Phase 2 Dual-Write Auto-Sync (non-fatal, scoped by school_id, never blocks Google Sheets success)
        await triggerSupabaseDualWrite(String(payload?.action || ''), payload, targetUrl, parsedJson).catch(() => {});
      }

      // Broadcast real-time update to all connected clients
      try {
        const act = String(payload?.action || '');
        let entity = 'all';
        if (act.includes('Fee')) entity = 'fee';
        else if (act.includes('Student')) entity = 'student';
        else if (act.includes('Notice')) entity = 'notice';
        else if (act.includes('Behavior')) entity = 'behavior';
        else if (act.includes('Homework')) entity = 'homework';
        else if (act.includes('Bus') || act.includes('Location')) entity = 'bus';

        const broadcastMsg = JSON.stringify({
          type: 'APP_DATA_UPDATED',
          action: act,
          entity,
          payload,
          timestamp: Date.now(),
        });
        for (const client of clients) {
          if (client.readyState === WebSocket.OPEN) {
            client.send(broadcastMsg);
          }
        }
      } catch {}

      if (isRemoteSuccess) {
        return res.json({
          success: true,
          data: parsedJson || responseText,
        });
      }

      // If remote script returned "Invalid action" or failed, but we handled it locally on the school server
      if (['deleteFee', 'deleteStudent', 'deleteHomework', 'addHomework', 'addBehavior', 'batchAddBehavior', 'updateHomeworkTracker', 'updateBusTracking', 'assignTeacherClass'].includes(payload?.action)) {
        return res.json({
          success: true,
          message: `${payload.action} school server me safe ho gaya hai (Locally saved & synced)!`,
          locallyHandled: true,
          needsScriptDeployment: true,
        });
      }

      return res.status(remoteStatus || 500).json({
        success: false,
        error: parsedJson?.message || parsedJson?.error || responseText || 'Apps Script returned error',
      });
    } catch (err: any) {
      console.error('[AppsScriptForwarder] Error:', err.message);
      return res.status(500).json({
        success: false,
        error: err.message,
      });
    }
  });

  // Direct HTTP broadcast endpoint (notifies all connected clients in real time)
  app.post('/api/notify-update', (req, res) => {
    try {
      const entity = req.body?.entity || 'all';
      const action = req.body?.action || '';
      const details = req.body?.details || {};

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity,
        action,
        details,
        timestamp: Date.now(),
      });

      let sentCount = 0;
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
          sentCount++;
        }
      }

      res.json({ success: true, clientsNotified: sentCount });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Ping/Test current Google Apps Script connection
  app.get('/api/test-apps-script', async (req, res) => {
    try {
      const targetUrl = sanitizeAppsScriptUrl(req.query?.url);
      const response = await fetch(attachSecretToGasUrl(`${targetUrl}?action=ping`), { method: 'GET' });
      const text = await response.text();
      if (text.includes('Page not found') || text.includes('unable to open the file')) {
        return res.json({
          ok: false,
          configured: false,
          error: 'Google Apps Script Web App not found. Deploy with "Anyone" access.',
        });
      }
      return res.json({ ok: response.ok, configured: true, response: text.slice(0, 200) });
    } catch (err: any) {
      return res.json({ ok: false, configured: false, error: err.message });
    }
  });

  // Standard PKZIP builder (no external npm package required) for downloadable Android Driver APK source
  const CRC_TABLE = (() => {
    const tbl = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      tbl[i] = c >>> 0;
    }
    return tbl;
  })();

  const crc32Buf = (buf: Buffer): number => {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };

  const buildAndroidProjectZipBuffer = (
    rootDir: string,
    branding: {
      dynamicServerUrl?: string;
      apkAppName?: string;
      apkPackageId?: string;
      schoolShortName?: string;
    } = {}
  ): Buffer => {
    const escapeXml = (val: string) =>
      String(val || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
    const escapeKotlinStr = (val: string) =>
      String(val || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$');

    const safeAppName = String(branding.apkAppName || 'EVS Driver GPS').replace(/[\r\n]/g, '').trim().slice(0, 32) || 'EVS Driver GPS';
    const rawPkg = String(branding.apkPackageId || '').trim().toLowerCase();
    const safePkgId = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(rawPkg) ? rawPkg : 'com.evs.drivertracker';
    const safeShortLabel =
      String(branding.schoolShortName || 'EVS').replace(/[\r\n]/g, '').trim().slice(0, 20) || 'EVS';

    const entries: Array<{ nameBuf: Buffer; data: Buffer }> = [];
    const walk = (dir: string, relPrefix: string) => {
      const items = fs.readdirSync(dir, { withFileTypes: true });
      for (const item of items) {
        if (item.name === 'build' || item.name === '.gradle' || item.name === '.idea') continue;
        const fullPath = path.join(dir, item.name);
        const relPath = relPrefix ? `${relPrefix}/${item.name}` : item.name;
        if (item.isDirectory()) {
          walk(fullPath, relPath);
        } else if (item.isFile()) {
          let fileBuf = fs.readFileSync(fullPath);
          if (item.name === 'Prefs.kt' && branding.dynamicServerUrl) {
            const text = fileBuf.toString('utf8').replace(
              /const val DEFAULT_SERVER_URL = "[^"]*"/,
              `const val DEFAULT_SERVER_URL = "${escapeKotlinStr(branding.dynamicServerUrl)}"`
            );
            fileBuf = Buffer.from(text, 'utf8');
          } else if (relPath.endsWith('res/values/strings.xml')) {
            const text = fileBuf.toString('utf8').replace(
              /<string name="app_name">[^<]*<\/string>/,
              `<string name="app_name">${escapeXml(safeAppName)}</string>`
            );
            fileBuf = Buffer.from(text, 'utf8');
          } else if (relPath.endsWith('app/build.gradle.kts')) {
            // Keep namespace = "com.evs.drivertracker" intact so Kotlin imports stay valid; only personalize applicationId
            const text = fileBuf.toString('utf8').replace(
              /applicationId\s*=\s*"[^"]*"/,
              `applicationId = "${safePkgId}"`
            );
            fileBuf = Buffer.from(text, 'utf8');
          } else if (relPath.endsWith('res/layout/activity_main.xml')) {
            const text = fileBuf.toString('utf8').replace(
              /android:text="🚐 EVS स्कूल ड्राइवर GPS ऐप"/,
              `android:text="🚐 ${escapeXml(safeShortLabel)} ड्राइवर GPS ऐप"`
            );
            fileBuf = Buffer.from(text, 'utf8');
          } else if (item.name === 'LocationTrackingService.kt') {
            let text = fileBuf.toString('utf8');
            text = text.replace(
              /"EVS Driver GPS Tracking"/,
              `"${escapeKotlinStr(safeAppName)} Tracking"`
            );
            text = text.replace(
              /\.setContentTitle\("EVS ड्राइवर GPS ट्रैकर"\)/,
              `.setContentTitle("${escapeKotlinStr(safeShortLabel)} ड्राइवर GPS ट्रैकर")`
            );
            fileBuf = Buffer.from(text, 'utf8');
          }
          entries.push({
            nameBuf: Buffer.from(relPath, 'utf8'),
            data: fileBuf,
          });
        }
      }
    };
    walk(rootDir, '');

    const localChunks: Buffer[] = [];
    const centralChunks: Buffer[] = [];
    let offset = 0;

    for (const entry of entries) {
      const crc = crc32Buf(entry.data);
      const compressed = zlib.deflateRawSync(entry.data);
      const localHdr = Buffer.alloc(30);
      localHdr.writeUInt32LE(0x04034b50, 0);
      localHdr.writeUInt16LE(20, 4);
      localHdr.writeUInt16LE(0x0800, 6); // UTF-8
      localHdr.writeUInt16LE(8, 8); // Deflate
      localHdr.writeUInt16LE(0, 10);
      localHdr.writeUInt16LE(0, 12);
      localHdr.writeUInt32LE(crc, 14);
      localHdr.writeUInt32LE(compressed.length, 18);
      localHdr.writeUInt32LE(entry.data.length, 22);
      localHdr.writeUInt16LE(entry.nameBuf.length, 26);
      localHdr.writeUInt16LE(0, 28);

      localChunks.push(localHdr, entry.nameBuf, compressed);

      const cdHdr = Buffer.alloc(46);
      cdHdr.writeUInt32LE(0x02014b50, 0);
      cdHdr.writeUInt16LE(20, 4);
      cdHdr.writeUInt16LE(20, 6);
      cdHdr.writeUInt16LE(0x0800, 8);
      cdHdr.writeUInt16LE(8, 10);
      cdHdr.writeUInt16LE(0, 12);
      cdHdr.writeUInt16LE(0, 14);
      cdHdr.writeUInt32LE(crc, 16);
      cdHdr.writeUInt32LE(compressed.length, 20);
      cdHdr.writeUInt32LE(entry.data.length, 24);
      cdHdr.writeUInt16LE(entry.nameBuf.length, 28);
      cdHdr.writeUInt16LE(0, 30);
      cdHdr.writeUInt16LE(0, 32);
      cdHdr.writeUInt16LE(0, 34);
      cdHdr.writeUInt16LE(0, 36);
      cdHdr.writeUInt32LE(0, 38);
      cdHdr.writeUInt32LE(offset, 42);

      centralChunks.push(cdHdr, entry.nameBuf);
      offset += localHdr.length + entry.nameBuf.length + compressed.length;
    }

    const centralBuf = Buffer.concat(centralChunks);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localChunks, centralBuf, eocd]);
  };

  app.get('/api/driver-apk-project.zip', (req, res) => {
    try {
      const androidDir = path.join(process.cwd(), 'android-driver-app');
      if (!fs.existsSync(androidDir)) {
        return res.status(404).json({ success: false, error: 'Android Driver project folder not found' });
      }
      const prof = getServerSchoolProfile();
      const host = String(req.get('host') || '').trim();
      const dynamicServerUrl =
        host &&
        !host.includes('localhost') &&
        !host.includes('127.0.0.1') &&
        !host.includes('ais-dev-') &&
        !host.includes('ais-pre-')
          ? `https://${host}`
          : undefined;
      const qApkName = String(req.query.apkAppName || '').replace(/[\r\n<>]/g, '').trim().slice(0, 32);
      const qApkPkg = String(req.query.apkPackageId || '').trim().toLowerCase();
      const qShortName = String(req.query.schoolShortName || '').replace(/[\r\n<>]/g, '').trim().slice(0, 20);

      const apkAppName = qApkName || prof.apkAppName || 'EVS Driver GPS';
      const apkPackageId =
        /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(qApkPkg)
          ? qApkPkg
          : /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(String(prof.apkPackageId || ''))
          ? prof.apkPackageId
          : 'com.evs.drivertracker';
      const schoolShortName = qShortName || prof.schoolShortName || prof.schoolCode || 'EVS';
      const zipSlug =
        schoolShortName.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '') || prof.schoolCode || 'School';

      const zipBuf = buildAndroidProjectZipBuffer(androidDir, {
        dynamicServerUrl,
        apkAppName,
        apkPackageId,
        schoolShortName,
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${zipSlug}-Driver-APK-GitHub.zip"`);
      res.setHeader('Content-Length', String(zipBuf.length));
      return res.send(zipBuf);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to build zip' });
    }
  });

  // GET / POST bus tracking auto-schedule (readable by Web DriverPortal & external Android APK)
  app.get('/api/bus-tracking/schedule', (_req, res) => {
    const status = getISTScheduleStatus(busScheduleStore);
    res.json({
      success: true,
      schedule: busScheduleStore,
      ...status,
    });
  });

  app.post('/api/bus-tracking/schedule', (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && staff.effectiveRole !== 'admin')) {
        return res.status(403).json({ success: false, error: 'केवल Manager ही बस ट्रैकिंग समय बदल सकते हैं।' });
      }
      const body = req.body?.schedule || req.body || {};
      const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
      const startTime = timeRegex.test(String(body.startTime || '').trim())
        ? String(body.startTime).trim()
        : busScheduleStore.startTime;
      const stopTime = timeRegex.test(String(body.stopTime || '').trim())
        ? String(body.stopTime).trim()
        : busScheduleStore.stopTime;
      const offlineMinsRaw = Number(body.offlineAlertMinutes);
      const offlineAlertMinutes =
        !Number.isNaN(offlineMinsRaw) && offlineMinsRaw >= 1 && offlineMinsRaw <= 30
          ? Math.round(offlineMinsRaw)
          : busScheduleStore.offlineAlertMinutes;

      busScheduleStore = {
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : busScheduleStore.enabled,
        startTime,
        stopTime,
        skipSunday: body.skipSunday !== undefined ? Boolean(body.skipSunday) : busScheduleStore.skipSunday,
        offlineAlertMinutes,
        lockDriverStop: body.lockDriverStop !== undefined ? Boolean(body.lockDriverStop) : busScheduleStore.lockDriverStop,
        seasonLabel: String(body.seasonLabel || busScheduleStore.seasonLabel || 'सामान्य समय').trim().slice(0, 60),
        updatedAt: getLocalTimestampIST(),
        updatedBy: staff.name || 'Manager',
      };
      saveBusScheduleCache();

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'bus_schedule',
        action: 'update',
        schedule: busScheduleStore,
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
        }
      }

      const status = getISTScheduleStatus(busScheduleStore);
      return res.json({
        success: true,
        schedule: busScheduleStore,
        ...status,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save bus schedule' });
    }
  });

  let lastBusSupabaseReadTs = 0;
  let busSupabaseReadPromise: Promise<void> | null = null;

  const parseTelemetryEpochMs = (rec: any): number => {
    const explicit = Number(rec?.lastTelemetryEpochMs || 0);
    if (Number.isFinite(explicit) && explicit > 0) return explicit;
    const rawTs = String(rec?.lastServerSync || rec?.lastUpdated || '').trim();
    if (!rawTs) return 0;
    const normalized = rawTs.includes('T') ? rawTs : `${rawTs.replace(' ', 'T')}+05:30`;
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    const fallback = Date.parse(rawTs);
    return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
  };

  const syncTelemetryStoreFromSupabase = async (maxAgeMs = 2500): Promise<void> => {
    if (!isSupabasePrimaryEnabled()) return;
    if (Date.now() - lastBusSupabaseReadTs < maxAgeMs) return;
    if (busSupabaseReadPromise) {
      await busSupabaseReadPromise;
      return;
    }
    busSupabaseReadPromise = (async () => {
      try {
        const sbRes = await readPhase1TableRowsFromSupabase('bus_tracking', 3500, 100);
        lastBusSupabaseReadTs = Date.now();
        if (!sbRes.ok || !Array.isArray(sbRes.rows)) return;
        for (const row of sbRes.rows) {
          const busId = String(row?.busId || row?.bus_id || row?.Bus_ID || '').trim();
          const lat = typeof row?.latitude === 'number' ? row.latitude : parseFloat(row?.latitude);
          const lng = typeof row?.longitude === 'number' ? row.longitude : parseFloat(row?.longitude);
          if (!busId || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;

          const existing = liveTelemetryStore[busId];
          const incomingEpoch = parseTelemetryEpochMs(row);
          const existingEpoch = parseTelemetryEpochMs(existing);
          if (!existing || incomingEpoch >= existingEpoch) {
            liveTelemetryStore[busId] = {
              ...(existing || {}),
              ...row,
              busId,
              latitude: lat,
              longitude: lng,
              currentLocationStr: row?.currentLocationStr || `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
              lastTelemetryEpochMs: incomingEpoch || existingEpoch || Date.now(),
            };
          }
        }
      } catch {
        // Keep returning best available in-memory store if Supabase temporarily blips
      } finally {
        busSupabaseReadPromise = null;
      }
    })();
    await busSupabaseReadPromise;
  };

  // GET live bus telemetry (all buses)
  app.get('/api/bus-tracking', async (_req, res) => {
    await syncTelemetryStoreFromSupabase(2500);
    res.json(liveTelemetryStore);
  });

  // GET live bus telemetry for specific bus
  app.get('/api/bus-tracking/:busId', async (req, res) => {
    await syncTelemetryStoreFromSupabase(2500);
    const busId = req.params.busId;
    res.json(liveTelemetryStore[busId] || null);
  });

  // POST update bus telemetry from Driver Portal
  app.post('/api/bus-tracking', async (req, res) => {
    try {
      let data = req.body;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {}
      }

      const isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
      const telemetry = processTelemetryPayload(data, { skipAsyncSheetForward: isVercel });
      if (!telemetry) {
        return res.status(400).json({ error: 'Valid latitude and longitude required' });
      }

      // Broadcast to any connected WebSocket clients
      const broadcastMsg = JSON.stringify({ type: 'BUS_UPDATE', telemetry });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
        }
      }

      // Persist to Supabase bus_tracking (awaited with timeout so Vercel never drops the write before exit)
      if (isSupabasePrimaryEnabled()) {
        await Promise.race([
          writePhaseAPrimaryToSupabase('updateBusTracking', telemetry).catch(() => null),
          new Promise((resolve) => setTimeout(resolve, 4000)),
        ]);
      }

      if (isVercel) {
        await Promise.race([
          forwardToGoogleAppsScript(telemetry).catch(() => null),
          new Promise((resolve) => setTimeout(resolve, 3500)),
        ]);
      }

      res.json({
        success: true,
        message: 'Location saved to server',
        telemetry,
      });
    } catch (err: any) {
      console.error('Error saving bus telemetry:', err);
      res.status(500).json({ error: err.message || 'Internal error' });
    }
  });

  // DELETE a stale or test bus telemetry record from server memory and Supabase
  app.delete('/api/bus-tracking/:busId', async (req, res) => {
    try {
      const busId = String(req.params.busId || '').trim();
      if (!busId) {
        return res.status(400).json({ success: false, error: 'busId required' });
      }
      const lower = busId.toLowerCase();
      for (const key of Object.keys(liveTelemetryStore)) {
        if (key === busId || key.toLowerCase() === lower) {
          delete liveTelemetryStore[key];
        }
      }
      saveTelemetryCache();

      if (isSupabasePrimaryEnabled()) {
        const cfg = getSupabaseConfig();
        if (cfg.configured) {
          const endpoint = `${cfg.url}/rest/v1/bus_tracking?school_id=eq.${encodeURIComponent(cfg.schoolId)}&record_key=eq.${encodeURIComponent(lower)}`;
          await fetch(endpoint, {
            method: 'DELETE',
            headers: buildSupabaseHeaders(cfg.serviceRoleKey),
            signal: AbortSignal.timeout(4500),
          }).catch(() => null);
        }
      }
      lastBusSupabaseReadTs = 0;

      res.json({ success: true, deletedBusId: busId });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Could not delete bus record' });
    }
  });

  // =========================================================================
  // ROUTE STOPS API: GET & POST with Google Sheet 'Route_Stops' Tab Forwarding
  // =========================================================================
  app.get('/api/route-stops', (req, res) => {
    try {
      const routeId = (req.query.routeId as string) || '';
      if (routeId === 'all' || routeId === 'auto') {
        const allStops = Object.values(routeStopsStore).flat();
        return res.json({ success: true, routeId, stops: allStops });
      }
      if (routeId) {
        const stops = routeStopsStore[routeId] || DEFAULT_SERVER_ROUTE_STOPS[routeId] || [];
        return res.json({ success: true, routeId, stops });
      }
      res.json({ success: true, routeStops: routeStopsStore });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error fetching route stops' });
    }
  });

  app.post('/api/route-stops', async (req, res) => {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {}
      }

      const routeId = body.routeId || body.route_id || 'route-1';
      const stops = Array.isArray(body.stops) ? body.stops : [];

      routeStopsStore[routeId] = stops;
      saveRouteStopsCache();

      if (isSupabasePrimaryEnabled()) {
        await writePhaseAPrimaryToSupabase('saveRouteStops', { route_id: routeId, stops });
        invalidateServerSheetCache('route_stops');
      }

      // Forward asynchronously to Google Apps Script (Route_Stops tab)
      forwardToGoogleAppsScript({
        action: 'saveRouteStops',
        route_id: routeId,
        stops: JSON.stringify(stops),
      }).then((result) => {
        if (result.ok) {
          console.log(`[GoogleSheetSync] Saved route stops for ${routeId} to Google Sheet Route_Stops tab`);
        }
      });

      // Broadcast update via WebSocket to connected monitors & parent devices
      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'route_stops',
        action: 'update',
        details: { routeId, count: stops.length },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
        }
      }

      res.json({
        success: true,
        message: `Route stops for ${routeId} saved and synced to Google Sheet Route_Stops tab`,
        count: stops.length,
      });
    } catch (err: any) {
      console.error('Error saving route stops:', err);
      res.status(500).json({ error: err.message || 'Could not save route stops' });
    }
  });

  // In-memory cache for student daily AI greetings to avoid duplicate Gemini API calls & rate limits
  const greetingCache = new Map<string, { text: string; timestamp: number }>();

  // AI Daily Greeting & Activity Summary via Gemini API (@google/genai)
  app.post('/api/ai-student-greeting', async (req, res) => {
    try {
      const {
        studentName = 'छात्र',
        attendanceStatus = 'उपस्थित',
        isAbsent = false,
        homeworkSummary = '',
        behaviorSummary = '',
        teacherRemark = '',
        date = '',
      } = req.body || {};

      const fallbackGreeting = (() => {
        if (isAbsent) {
          return `अस्सलाम वालेकुम! आज ${studentName} स्कूल में गैर-हाज़िर (अनुपस्थित) रहे। अल्लाह से दुआ है कि वे बाखैरियत व सेहतमंद हों। बराए मेहरबानी छूटे हुए सबक और गृहकार्य का विवरण नीचे देख लें और सेहत में सुधार होते ही उन्हें नियमित स्कूल भेजें।`;
        }
        let msg = `अस्सलाम वालेकुम! हमें यह बताते हुए बेहद खुशी हो रही है कि आज ${studentName} स्कूल में हाज़िर रहे और कक्षा की गतिविधियों में बड़े अदब व लगन के साथ हिस्सा लिया।`;
        if (teacherRemark && !teacherRemark.toLowerCase().includes('fault')) {
          msg += ` उस्ताद (शिक्षक) की टिप्पणी: "${teacherRemark}"।`;
        } else if (behaviorSummary) {
          msg += ` माशाअल्लाह, आज उनका आचरण व अनुशासन बहुत अच्छा रहा।`;
        }
        if (homeworkSummary) {
          msg += ` आज ${homeworkSummary} दिया गया है, बराए मेहरबानी शाम को इसे पूरा करवाएं।`;
        } else {
          msg += ` आज का दैनिक गृहकार्य व विवरण नीचे उपलब्ध है।`;
        }
        msg += ` अल्लाह आपके बच्चे को इल्म व नेक तरबियत से नवाज़े।`;
        return msg;
      })();

      const cacheKey = `${studentName}_${date}_${isAbsent}_${attendanceStatus}_${homeworkSummary}_${teacherRemark}`;
      const now = Date.now();
      const cached = greetingCache.get(cacheKey);
      if (cached && now - cached.timestamp < 30 * 60 * 1000) {
        return res.json({ success: true, greeting: cached.text, cached: true });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        greetingCache.set(cacheKey, { text: fallbackGreeting, timestamp: now });
        return res.json({ success: true, greeting: fallbackGreeting, fallback: true });
      }

      try {
        const { GoogleGenAI } = await import('@google/genai');
        const ai = new GoogleGenAI({ apiKey });

        const prompt = `तुम E.V.S. Public School (ई.वी.एस. पब्लिक स्कूल) के आत्मीय, सम्मानजनक व उत्साहवर्धक AI शिक्षा सहायक हो। यह एक इस्लामिक तहज़ीब व अदब से जुड़ा स्कूल है।
निम्नलिखित छात्र की आज (${date || 'आज'}) की विद्यालय गतिविधियों का विवरण दिया गया है:
- छात्र का नाम: ${studentName}
- उपस्थिति स्थिति: ${isAbsent ? 'अनुपस्थित (गैर-हाज़िर / Absent)' : attendanceStatus}
- आज का गृहकार्य (Homework): ${homeworkSummary || 'कोई नया गृहकार्य दर्ज नहीं है'}
- आचरण व स्वच्छता (Behavior/Conduct): ${behaviorSummary || 'सामान्य'}
- शिक्षक की टिप्पणी (Teacher Remark): ${teacherRemark || 'कोई विशेष टिप्पणी नहीं'}

विशेष निर्देश:
1. ग्रीटिंग की शुरुआत हमेशा "अस्सलाम वालेकुम" या "अस्सलाम वालेकुम व रहमतुल्लाह" से करें।
2. "नमस्ते", "सादर", "प्रणाम", "चरण स्पर्श" जैसे शब्दों का उपयोग बिल्कुल न करें।
3. अभिभावक को आदर देते हुए तहज़ीबदार, मोहब्बत भरी व शेरीन ज़बान का प्रयोग करें (जैसे "खुशी होगी", "हमें यह बताते हुए खुशी है", "माशाअल्लाह", "अल्लाह बच्चे को इल्म व नेक अमल की तौफ़ीक दे", "दुआ है")।
4. यदि छात्र गैर-हाज़िर (अनुपस्थित) है, तो उसकी सेहत व खैरियत की दुआ करें और छूटी पढ़ाई व गृहकार्य कराने की गुज़ारिश करें।
5. यदि छात्र उपस्थित था और आचरण/गृहकार्य अच्छा है, तो खुशी जाहिर करें और गृहकार्य समय पर कराने के लिए प्रेरित करें।
6. 2 से 3 वाक्यों का संक्षिप्त, मधुर व दिल छूने वाला पैराग्राफ लिखें। कोई शीर्षक, बुलेट पॉइंट या अंग्रेजी शब्द न लिखें।`;

        const response = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: prompt,
        });

        const greetingText = response.text?.trim() || fallbackGreeting;
        greetingCache.set(cacheKey, { text: greetingText, timestamp: now });
        return res.json({
          success: true,
          greeting: greetingText,
        });
      } catch {
        // Gracefully handle rate limit (429), quota exhaustion or API error with fallback greeting
        greetingCache.set(cacheKey, { text: fallbackGreeting, timestamp: now });
        return res.json({
          success: true,
          greeting: fallbackGreeting,
          fallback: true,
        });
      }
    } catch {
      return res.json({
        success: true,
        greeting: 'अस्सलाम वालेकुम! छात्र की आज की स्कूल गतिविधियां व विवरण नीचे काम की चीजों में प्रस्तुत हैं। अल्लाह आपके बच्चे को इल्म व तरक्की से नवाज़े।',
        fallback: true,
      });
    }
  });

  // =========================================================================
  // FEATURE 2 BACKUP: WHATSAPP ALERT LOGS (/api/whatsapp-logs)
  // =========================================================================
  app.get('/api/whatsapp-logs', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      if (isSupabasePrimaryEnabled()) {
        const sbRes = await readPhase1TableRowsFromSupabase('whatsapp_alert_logs', 6000);
        if (sbRes.ok && sbRes.rows.length > 0) {
          const sorted = [...sbRes.rows].sort((a, b) => {
            const kA = `${a.date || ''} ${a.time || ''} ${a.id || ''}`;
            const kB = `${b.date || ''} ${b.time || ''} ${b.id || ''}`;
            return kB.localeCompare(kA);
          });
          whatsappLogsStore = sorted.slice(0, 500) as typeof whatsappLogsStore;
          saveWhatsappLogsCache();
          return res.json({ success: true, source: 'supabase', logs: whatsappLogsStore });
        }
      }
      if (whatsappLogsStore.length === 0 || req.query.refresh === '1') {
        try {
          const sRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getWhatsappLogs&_t=${Date.now()}`), {
            redirect: 'follow',
            signal: AbortSignal.timeout(7000),
          });
          const txt = await sRes.text();
          if (sRes.ok && !txt.trim().startsWith('<')) {
            const parsed = JSON.parse(txt);
            if (Array.isArray(parsed?.logs)) {
              const seen = new Set(whatsappLogsStore.map((l) => l.id));
              for (const row of parsed.logs) {
                if (row?.id && !seen.has(row.id)) {
                  whatsappLogsStore.push(row);
                  seen.add(row.id);
                }
              }
              saveWhatsappLogsCache();
            }
          }
        } catch {}
      }
      return res.json({ success: true, source: 'sheet', logs: whatsappLogsStore });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error fetching WhatsApp logs' });
    }
  });

  app.post('/api/whatsapp-logs', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const raw = req.body?.log || req.body || {};
      const now = new Date();
      const entry = {
        id: String(raw.id || `WA-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
        date: String(raw.date || getLocalDateIST(now)),
        time: String(raw.time || now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })),
        alertType: String(raw.alertType || 'WhatsApp Alert').trim(),
        recipientType: String(raw.recipientType || 'Parent').trim(),
        recipientId: String(raw.recipientId || '').trim(),
        recipientName: String(raw.recipientName || '').trim(),
        classOrRole: String(raw.classOrRole || '').trim(),
        mobile: String(raw.mobile || '').trim(),
        amount: Number(raw.amount || 0),
        summary: String(raw.summary || '').trim().slice(0, 350),
        sentBy: String(raw.sentBy || 'Manager').trim(),
      };
      whatsappLogsStore = [entry, ...whatsappLogsStore.filter((l) => l.id !== entry.id)].slice(0, 500);
      saveWhatsappLogsCache();

      if (isSupabasePrimaryEnabled()) {
        const sbRes = await writePhaseAPrimaryToSupabase('logWhatsappAlert', entry);
        if (sbRes.ok) {
          forwardToGoogleAppsScript({
            action: 'logWhatsappAlert',
            log: entry,
            appsScriptUrl: targetUrl,
          }).catch(() => {});
          return res.json({
            success: true,
            storageSource: 'supabase',
            supabaseSynced: true,
            sheetBackupQueued: true,
            sheetSynced: true,
            log: entry,
            logs: whatsappLogsStore,
          });
        }
      }

      const gasResult = await forwardToGoogleAppsScript({
        action: 'logWhatsappAlert',
        log: entry,
        appsScriptUrl: targetUrl,
      });

      await triggerSupabaseDualWrite('logWhatsappAlert', entry, targetUrl).catch(() => {});

      return res.json({
        success: true,
        storageSource: 'sheet',
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        log: entry,
        logs: whatsappLogsStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error logging WhatsApp alert' });
    }
  });

  // =========================================================================
  // FEATURE 5: STAFF SALARY & LATE/OVERTIME CONFIG & PAYROLL BACKUP ROUTES
  // =========================================================================
  const parseSalaryUpdatedTs = (val?: any): number => {
    if (!val) return 0;
    const s = String(val).trim();
    if (!s) return 0;
    const t = Date.parse(s.includes('T') ? s : s.replace(' ', 'T'));
    return Number.isFinite(t) ? t : 0;
  };

  const mergeServerSalaryConfigs = (
    current: Record<string, any>,
    incoming: Record<string, any>
  ): Record<string, any> => {
    const out: Record<string, any> = { ...(current || {}) };
    if (!incoming || typeof incoming !== 'object') return out;
    for (const [k, inc] of Object.entries(incoming)) {
      if (!inc || typeof inc !== 'object') continue;
      const uid = String((inc as any).userId || k).trim();
      if (!uid) continue;
      const prev = out[uid];
      if (!prev || parseSalaryUpdatedTs((inc as any).updatedAt) >= parseSalaryUpdatedTs(prev.updatedAt)) {
        out[uid] = { ...(inc as any), userId: uid };
      }
    }
    return out;
  };

  app.get('/api/staff-salary-config', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const shouldRefresh = Object.keys(staffSalaryConfigStore).length === 0 || req.query.refresh === '1';
      if (shouldRefresh) {
        let loadedFromSupabase = false;
        try {
          const sb = await readPhase3ModuleRowsFromSupabase('staff_salary_config', 5000);
          if (sb.ok && sb.records.length > 0) {
            const sbMap: Record<string, any> = {};
            for (const rec of sb.records) {
              const k = String(rec.raw_data?._key || rec.raw_data?.userId || rec.record_key || '').trim();
              if (!k) continue;
              const copy = { ...rec.raw_data };
              delete copy._key;
              sbMap[k] = copy;
            }
            staffSalaryConfigStore = mergeServerSalaryConfigs(staffSalaryConfigStore, sbMap);
            saveStaffSalaryConfigCache();
            loadedFromSupabase = Object.keys(sbMap).length > 0;
          }
        } catch {}

        // Only fall back to Google Apps Script if Supabase has no saved salary configs yet
        if (!loadedFromSupabase && Object.keys(staffSalaryConfigStore).length === 0) {
          try {
            const sRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getStaffSalaryConfig&_t=${Date.now()}`), {
              redirect: 'follow',
              signal: AbortSignal.timeout(7000),
            });
            const txt = await sRes.text();
            if (sRes.ok && !txt.trim().startsWith('<')) {
              const parsed = JSON.parse(txt);
              if (parsed?.configs && typeof parsed.configs === 'object') {
                staffSalaryConfigStore = mergeServerSalaryConfigs(staffSalaryConfigStore, parsed.configs);
                saveStaffSalaryConfigCache();
              }
            }
          } catch {}
        }
      }
    } catch {}
    res.json({ success: true, configs: staffSalaryConfigStore });
  });

  app.post('/api/staff-salary-config', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const cfg = req.body?.config || req.body;
      const userId = String(cfg?.userId || '').trim();
      if (!userId) {
        return res.status(400).json({ success: false, error: 'userId is required' });
      }
      const numVal = (v: any, fb: number) => {
        if (v === '' || v === null || v === undefined) return fb;
        const n = Number(v);
        return Number.isFinite(n) ? n : fb;
      };
      const savedEntry = {
        ...cfg,
        userId,
        baseSalary: Math.max(0, numVal(cfg.baseSalary, 0)),
        paidLeaveDays: Math.max(0, numVal(cfg.paidLeaveDays, 0)),
        lateThresholdDays: Math.max(0, numVal(cfg.lateThresholdDays, 0)),
        latePenaltyPerDay: Math.max(0, numVal(cfg.latePenaltyPerDay, 0)),
        lateDeductionPerMinute: Math.max(0, numVal(cfg.lateDeductionPerMinute, 0)),
        halfDayFactor: Math.min(1, Math.max(0, numVal(cfg.halfDayFactor, 0.5))),
        overtimeHourlyRate: Math.max(0, numVal(cfg.overtimeHourlyRate, 0)),
        extraDutyDayBonus: Math.max(0, numVal(cfg.extraDutyDayBonus, 0)),
        allowances: Math.max(0, numVal(cfg.allowances, 0)),
        manualDeduction: Math.max(0, numVal(cfg.manualDeduction, 0)),
        updatedAt: getLocalTimestampIST(),
      };
      staffSalaryConfigStore[userId] = savedEntry;
      saveStaffSalaryConfigCache();

      // Persist immediately to Supabase so all devices get exact values including explicit 0s
      upsertPhase3ModuleRows('staff_salary_config', [
        { record_key: userId, raw_data: { ...savedEntry, _key: userId } },
      ], 6000).catch(() => {});

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveStaffSalaryConfig',
        config: savedEntry,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'staff_salary_config',
        action: 'save',
        details: { userId },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
        }
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        configs: staffSalaryConfigStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error saving salary config' });
    }
  });

  // =========================================================================
  // SCHOOL PERIOD BELL & VOICE ANNOUNCEMENT ROUTES (/api/period-bell-config)
  // =========================================================================
  app.get('/api/period-bell-config', async (req, res) => {
    try {
      const shouldRefresh = !periodBellConfigStore?.updatedAt || req.query.refresh === '1';
      if (shouldRefresh) {
        const sb = await readPhase3ModuleRowsFromSupabase('period_bell_config', 5000);
        if (sb.ok && sb.records.length > 0) {
          const def = sb.records.find((r) => r.record_key === 'default') || sb.records[0];
          if (def?.raw_data && typeof def.raw_data === 'object') {
            periodBellConfigStore = sanitizePeriodBellConfigServer(def.raw_data);
            savePeriodBellConfigCache();
          }
        }
      }
    } catch {}
    res.json({ success: true, config: sanitizePeriodBellConfigServer(periodBellConfigStore) });
  });

  app.post('/api/period-bell-config', async (req, res) => {
    try {
      const rawCfg = req.body?.config || req.body;
      if (!rawCfg || typeof rawCfg !== 'object') {
        return res.status(400).json({ success: false, error: 'Invalid bell config payload' });
      }
      if (
        typeof rawCfg.customAudioDataUrl === 'string' &&
        rawCfg.customAudioDataUrl.length > 2_100_000
      ) {
        return res.status(413).json({
          success: false,
          error: 'Audio file is too large (max ~1.4 MB MP3/WAV/OGG).',
        });
      }

      const saved = sanitizePeriodBellConfigServer({
        ...rawCfg,
        updatedAt: getLocalTimestampIST(),
      });
      periodBellConfigStore = saved;
      savePeriodBellConfigCache();

      const dbRes = await upsertPhase3ModuleRows(
        'period_bell_config',
        [{ record_key: 'default', raw_data: saved }],
        8000
      );

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'period_bell_config',
        action: 'save',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
        }
      }

      return res.json({
        success: true,
        dbSynced: Boolean(dbRes.ok),
        dbError: dbRes.ok ? undefined : dbRes.error,
        config: saved,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error saving period bell config' });
    }
  });

  // =========================================================================
  // PARENT PORTAL: STUDENT LEAVES, HOMEWORK ACKS & PROFILE CORRECTIONS
  // =========================================================================
  app.get('/api/student-leaves', (req, res) => {
    const sid = String(req.query.studentId || '').trim().toLowerCase();
    const list = sid
      ? studentLeavesStore.filter((r) => String(r?.studentId || '').trim().toLowerCase() === sid)
      : studentLeavesStore;
    res.json({ success: true, leaves: list });
  });

  app.post('/api/student-leaves', async (req, res) => {
    try {
      const b = req.body || {};
      const studentId = String(b.studentId || '').trim();
      const fromDate = String(b.fromDate || '').trim();
      const toDate = String(b.toDate || fromDate).trim();
      const reason = String(b.reason || '').trim().slice(0, 500);
      if (!studentId || !fromDate || !reason) {
        return res.status(400).json({ success: false, error: 'Student, date, and reason are required.' });
      }
      if (toDate < fromDate) {
        return res.status(400).json({ success: false, error: 'End date cannot be before start date.' });
      }
      const record = {
        id: `lv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        studentId,
        studentName: String(b.studentName || '').trim().slice(0, 120),
        className: String(b.className || '').trim().slice(0, 60),
        parentMobile: String(b.parentMobile || '').replace(/\D/g, '').slice(-10),
        fromDate,
        toDate,
        reason,
        status: 'Pending',
        createdAt: getLocalTimestampIST(),
        updatedAt: getLocalTimestampIST(),
      };
      studentLeavesStore = [record, ...studentLeavesStore].slice(0, 500);
      void upsertPhase3ModuleRows('parent_student_leaves', [{ record_key: record.id, raw_data: record }], 8000).catch(() => {});
      const broadcastMsg = JSON.stringify({ type: 'APP_DATA_UPDATED', entity: 'parent_student_leaves', action: 'create', timestamp: Date.now() });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }
      return res.json({
        success: true,
        leave: record,
        leaves: studentLeavesStore.filter((r) => String(r?.studentId || '').trim().toLowerCase() === studentId.toLowerCase()),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error saving leave request' });
    }
  });

  app.post('/api/student-leaves/:id/status', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const statusRaw = String(req.body?.status || '').trim();
      const status = statusRaw === 'Approved' || statusRaw === 'Rejected' ? statusRaw : 'Pending';
      const idx = studentLeavesStore.findIndex((r) => r?.id === id);
      if (idx === -1) return res.status(404).json({ success: false, error: 'Leave request not found' });
      const updated = {
        ...studentLeavesStore[idx],
        status,
        managerNote: String(req.body?.managerNote || '').trim().slice(0, 300),
        reviewedBy: String(req.body?.reviewedBy || '').trim().slice(0, 100),
        updatedAt: getLocalTimestampIST(),
      };
      studentLeavesStore[idx] = updated;
      void upsertPhase3ModuleRows('parent_student_leaves', [{ record_key: updated.id, raw_data: updated }], 8000).catch(() => {});
      const broadcastMsg = JSON.stringify({ type: 'APP_DATA_UPDATED', entity: 'parent_student_leaves', action: 'update', timestamp: Date.now() });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }
      return res.json({ success: true, leave: updated });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error updating leave status' });
    }
  });

  app.get('/api/homework-acks', (req, res) => {
    const sid = String(req.query.studentId || '').trim().toLowerCase();
    if (!sid) return res.json({ success: true, acks: homeworkAcksStore });
    const filtered: Record<string, any> = {};
    for (const [k, v] of Object.entries(homeworkAcksStore)) {
      if (String(v?.studentId || '').trim().toLowerCase() === sid) {
        filtered[k] = v;
      }
    }
    return res.json({ success: true, acks: filtered });
  });

  app.post('/api/homework-acks', async (req, res) => {
    try {
      const studentId = String(req.body?.studentId || '').trim();
      const homeworkId = String(req.body?.homeworkId || '').trim();
      if (!studentId || !homeworkId) {
        return res.status(400).json({ success: false, error: 'studentId and homeworkId are required.' });
      }
      const key = `${studentId.toLowerCase()}::${homeworkId}`;
      const ack = {
        key,
        studentId,
        homeworkId,
        subject: String(req.body?.subject || '').trim().slice(0, 80),
        acknowledged: Boolean(req.body?.acknowledged),
        acknowledgedAt: new Date().toISOString(),
      };
      homeworkAcksStore[key] = ack;
      void upsertPhase3ModuleRows('parent_homework_acks', [{ record_key: key, raw_data: ack }], 8000).catch(() => {});
      return res.json({ success: true, ack });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error saving homework acknowledgement' });
    }
  });

  app.get('/api/profile-corrections', (req, res) => {
    const sid = String(req.query.studentId || '').trim().toLowerCase();
    const list = sid
      ? profileCorrectionsStore.filter((r) => String(r?.studentId || '').trim().toLowerCase() === sid)
      : profileCorrectionsStore;
    res.json({ success: true, requests: list });
  });

  app.post('/api/profile-corrections', async (req, res) => {
    try {
      const b = req.body || {};
      const studentId = String(b.studentId || '').trim();
      const fieldName = String(b.fieldName || '').trim().slice(0, 80);
      const requestedValue = String(b.requestedValue || '').trim().slice(0, 200);
      if (!studentId || !fieldName || !requestedValue) {
        return res.status(400).json({ success: false, error: 'Student, field, and requested value are required.' });
      }
      const record = {
        id: `cor_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        studentId,
        studentName: String(b.studentName || '').trim().slice(0, 120),
        className: String(b.className || '').trim().slice(0, 60),
        parentMobile: String(b.parentMobile || '').replace(/\D/g, '').slice(-10),
        fieldName,
        currentValue: String(b.currentValue || '').trim().slice(0, 200),
        requestedValue,
        note: String(b.note || '').trim().slice(0, 300),
        status: 'Pending',
        createdAt: getLocalTimestampIST(),
        updatedAt: getLocalTimestampIST(),
      };
      profileCorrectionsStore = [record, ...profileCorrectionsStore].slice(0, 400);
      void upsertPhase3ModuleRows('parent_profile_corrections', [{ record_key: record.id, raw_data: record }], 8000).catch(() => {});
      const broadcastMsg = JSON.stringify({ type: 'APP_DATA_UPDATED', entity: 'parent_profile_corrections', action: 'create', timestamp: Date.now() });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }
      return res.json({
        success: true,
        request: record,
        requests: profileCorrectionsStore.filter((r) => String(r?.studentId || '').trim().toLowerCase() === studentId.toLowerCase()),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error saving correction request' });
    }
  });

  app.post('/api/profile-corrections/:id/status', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const statusRaw = String(req.body?.status || '').trim();
      const status = statusRaw === 'Resolved' || statusRaw === 'Rejected' ? statusRaw : 'Pending';
      const idx = profileCorrectionsStore.findIndex((r) => r?.id === id);
      if (idx === -1) return res.status(404).json({ success: false, error: 'Request not found' });
      const updated = {
        ...profileCorrectionsStore[idx],
        status,
        updatedAt: getLocalTimestampIST(),
      };
      profileCorrectionsStore[idx] = updated;
      void upsertPhase3ModuleRows('parent_profile_corrections', [{ record_key: updated.id, raw_data: updated }], 8000).catch(() => {});
      return res.json({ success: true, request: updated });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error updating request status' });
    }
  });

  app.get('/api/staff-salary-payroll', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      if (staffPayrollStore.length === 0 || req.query.refresh === '1') {
        try {
          const sRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getStaffSalaryPayroll&_t=${Date.now()}`), {
            redirect: 'follow',
            signal: AbortSignal.timeout(7000),
          });
          const txt = await sRes.text();
          if (sRes.ok && !txt.trim().startsWith('<')) {
            const parsed = JSON.parse(txt);
            if (Array.isArray(parsed?.payroll)) {
              const map = new Map<string, any>();
              for (const row of parsed.payroll) {
                if (row?.payrollKey) map.set(row.payrollKey, row);
              }
              for (const cur of staffPayrollStore) {
                if (cur?.payrollKey) map.set(cur.payrollKey, cur);
              }
              staffPayrollStore = Array.from(map.values());
              saveStaffPayrollCache();
            }
          }
        } catch {}
      }
      return res.json({ success: true, payroll: staffPayrollStore });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error reading payroll backup' });
    }
  });

  app.post('/api/staff-salary-payroll', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const records: any[] = Array.isArray(req.body?.records)
        ? req.body.records
        : req.body?.record
        ? [req.body.record]
        : [];
      const configsPayload = req.body?.configs && typeof req.body.configs === 'object' ? req.body.configs : null;

      if (configsPayload) {
        for (const k of Object.keys(configsPayload)) {
          if (configsPayload[k]?.userId) {
            staffSalaryConfigStore[configsPayload[k].userId] = configsPayload[k];
          }
        }
        saveStaffSalaryConfigCache();
      }

      const map = new Map<string, any>();
      for (const cur of staffPayrollStore) {
        if (cur?.payrollKey) map.set(cur.payrollKey, cur);
      }
      const nowIso = getLocalTimestampIST();
      for (const r of records) {
        if (!r?.userId) continue;
        const pKey = String(r.payrollKey || `${r.monthKey || 'cur'}::${r.userId}`).trim();
        map.set(pKey, { ...r, payrollKey: pKey, savedAt: r.savedAt || nowIso });
      }
      staffPayrollStore = Array.from(map.values());
      saveStaffPayrollCache();

      let cfgSynced = true;
      if (configsPayload && Object.keys(configsPayload).length > 0) {
        const cfgRes = await forwardToGoogleAppsScript({
          action: 'saveStaffSalaryConfig',
          configs: configsPayload,
          appsScriptUrl: targetUrl,
        });
        cfgSynced = cfgRes.ok;
      }

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveStaffSalaryPayroll',
        records: records.map((r) => ({ ...r, payrollKey: String(r.payrollKey || `${r.monthKey || 'cur'}::${r.userId}`), savedAt: r.savedAt || nowIso })),
        appsScriptUrl: targetUrl,
      });

      return res.json({
        success: true,
        sheetSynced: gasResult.ok && cfgSynced,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        count: records.length,
        payroll: staffPayrollStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error backing up salary payroll' });
    }
  });

  // =========================================================================
  // FEATURE 6: SCHOOL UPI SETTINGS & ONLINE PAYMENT SUBMISSION / VERIFICATION
  // =========================================================================
  app.get('/api/upi-settings', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      if (!upiSettingsStore.upiId || req.query.refresh === '1') {
        try {
          const sRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getUpiSettings&_t=${Date.now()}`), {
            redirect: 'follow',
            signal: AbortSignal.timeout(7000),
          });
          const txt = await sRes.text();
          if (sRes.ok && !txt.trim().startsWith('<')) {
            const parsed = JSON.parse(txt);
            if (parsed?.settings && parsed.settings.upiId && !upiSettingsStore.upiId) {
              upiSettingsStore = {
                ...DEFAULT_UPI_SETTINGS_STORE,
                ...parsed.settings,
                staticQrImage: upiSettingsStore.staticQrImage || '',
              };
              saveUpiSettingsCache();
            }
          }
        } catch {}
      }
    } catch {}
    res.json({ success: true, settings: upiSettingsStore });
  });

  app.post('/api/upi-settings', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const incoming = req.body?.settings || req.body || {};
      upiSettingsStore = {
        ...DEFAULT_UPI_SETTINGS_STORE,
        ...upiSettingsStore,
        upiId: String(incoming.upiId ?? upiSettingsStore.upiId ?? '').trim(),
        payeeName: String(incoming.payeeName || upiSettingsStore.payeeName || 'E.V.S. Public School').trim(),
        bankName: String(incoming.bankName ?? upiSettingsStore.bankName ?? '').trim(),
        instructions: String(incoming.instructions || upiSettingsStore.instructions || DEFAULT_UPI_SETTINGS_STORE.instructions).trim(),
        staticQrImage: incoming.staticQrImage !== undefined ? String(incoming.staticQrImage || '') : (upiSettingsStore.staticQrImage || ''),
        updatedAt: getLocalTimestampIST(),
      };
      saveUpiSettingsCache();

      const sheetSafeSettings = {
        upiId: upiSettingsStore.upiId,
        payeeName: upiSettingsStore.payeeName,
        bankName: upiSettingsStore.bankName,
        instructions: upiSettingsStore.instructions,
        hasStaticQr: Boolean(upiSettingsStore.staticQrImage),
        updatedAt: upiSettingsStore.updatedAt,
      };
      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveUpiSettings',
        settings: sheetSafeSettings,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'upi_settings',
        action: 'update',
        details: { upiId: upiSettingsStore.upiId },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
        }
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        settings: upiSettingsStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save UPI settings' });
    }
  });

  app.get('/api/upi-payments', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      if (upiPaymentsStore.length === 0 || req.query.refresh === '1') {
        try {
          const sRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getUpiPayments&_t=${Date.now()}`), {
            redirect: 'follow',
            signal: AbortSignal.timeout(7000),
          });
          const txt = await sRes.text();
          if (sRes.ok && !txt.trim().startsWith('<')) {
            const parsed = JSON.parse(txt);
            if (Array.isArray(parsed?.payments) && parsed.payments.length > 0) {
              const existingMap = new Map(upiPaymentsStore.map((p) => [p.id, p]));
              for (const sp of parsed.payments) {
                if (!sp?.id) continue;
                const local = existingMap.get(sp.id);
                if (!local) {
                  existingMap.set(sp.id, sp);
                } else {
                  // Preserve local screenshotData if present
                  existingMap.set(sp.id, { ...sp, screenshotData: local.screenshotData || sp.screenshotData || '' });
                }
              }
              upiPaymentsStore = Array.from(existingMap.values()).sort(
                (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
              );
              saveUpiPaymentsCache();
            }
          }
        } catch {}
      }

      const studentId = String(req.query.studentId || '').trim().toLowerCase();
      const statusFilter = String(req.query.status || '').trim().toLowerCase();

      let list = [...upiPaymentsStore];
      if (studentId) {
        list = list.filter((p) => String(p.studentId || '').trim().toLowerCase() === studentId);
      }
      if (statusFilter && statusFilter !== 'all') {
        list = list.filter((p) => String(p.status || '').trim().toLowerCase() === statusFilter);
      }
      return res.json({ success: true, payments: list });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error fetching UPI payments' });
    }
  });

  app.post('/api/upi-payments', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const body = req.body || {};
      const studentId = String(body.studentId || '').trim();
      const amount = Number(body.amount || 0);
      const utrNumber = String(body.utrNumber || '').trim();

      if (!studentId || !amount || amount <= 0 || !utrNumber) {
        return res.status(400).json({
          success: false,
          error: 'छात्र आईडी, जमा राशि और UTR / Transaction ID अनिवार्य हैं।',
        });
      }

      // Guard against duplicate UTR submission
      const dup = upiPaymentsStore.find(
        (p) =>
          String(p.utrNumber || '').trim().toLowerCase() === utrNumber.toLowerCase() &&
          p.status !== 'Rejected'
      );
      if (dup) {
        return res.status(409).json({
          success: false,
          error: `यह UTR नंबर (${utrNumber}) पहले से दर्ज है (Status: ${dup.status})।`,
        });
      }

      const record = {
        id: String(body.id || `upi_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
        studentId,
        studentName: String(body.studentName || studentId).trim(),
        className: String(body.className || '').trim(),
        parentMobile: String(body.parentMobile || '').trim(),
        payerName: String(body.payerName || '').trim(),
        amount,
        feeType: String(body.feeType || 'Monthly Tuition Fee').trim(),
        month: String(body.month || 'Current').trim(),
        utrNumber,
        paymentApp: String(body.paymentApp || 'UPI').trim(),
        paymentDate: String(body.paymentDate || getLocalDateIST()).trim(),
        screenshotData: body.screenshotData ? String(body.screenshotData) : '',
        notes: String(body.notes || '').trim(),
        status: 'Pending',
        createdAt: String(body.createdAt || getLocalTimestampIST()),
      };

      upiPaymentsStore = [record, ...upiPaymentsStore];
      saveUpiPaymentsCache();

      const sheetSafePayment = {
        ...record,
        screenshotData: '',
        hasScreenshot: Boolean(record.screenshotData),
      };
      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveUpiPayment',
        payment: sheetSafePayment,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'upi_payments',
        action: 'create',
        details: { id: record.id, studentId: record.studentId, amount: record.amount },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
        }
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        payment: record,
        payments: upiPaymentsStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error submitting payment' });
    }
  });

  app.post('/api/upi-payments/sync-all', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const sheetSafeSettings = {
        upiId: upiSettingsStore.upiId,
        payeeName: upiSettingsStore.payeeName,
        bankName: upiSettingsStore.bankName,
        instructions: upiSettingsStore.instructions,
        hasStaticQr: Boolean(upiSettingsStore.staticQrImage),
        updatedAt: upiSettingsStore.updatedAt || getLocalTimestampIST(),
      };
      const sheetSafePayments = upiPaymentsStore.map((p) => ({
        ...p,
        screenshotData: '',
        hasScreenshot: Boolean(p.screenshotData),
      }));

      const gasResult = await forwardToGoogleAppsScript({
        action: 'syncAllUpiPayments',
        settings: sheetSafeSettings,
        payments: sheetSafePayments,
        appsScriptUrl: targetUrl,
      });

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        count: sheetSafePayments.length,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Batch UPI sync failed' });
    }
  });

  app.post('/api/upi-payments/:id/verify', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const targetId = String(req.params.id || '').trim();
      const { status, receiptNumber, managerNote, verifiedBy } = req.body || {};

      if (status !== 'Approved' && status !== 'Rejected') {
        return res.status(400).json({ success: false, error: 'Status must be Approved or Rejected' });
      }

      const idx = upiPaymentsStore.findIndex((p) => p.id === targetId);
      if (idx === -1) {
        return res.status(404).json({ success: false, error: 'UPI payment request not found' });
      }

      const updated = {
        ...upiPaymentsStore[idx],
        status,
        receiptNumber: receiptNumber || upiPaymentsStore[idx].receiptNumber || '',
        managerNote: managerNote !== undefined ? String(managerNote).trim() : (upiPaymentsStore[idx].managerNote || ''),
        verifiedBy: String(verifiedBy || 'School Manager').trim(),
        verifiedAt: getLocalTimestampIST(),
      };

      upiPaymentsStore[idx] = updated;
      saveUpiPaymentsCache();

      const sheetSafePayment = {
        ...updated,
        screenshotData: '',
        hasScreenshot: Boolean(updated.screenshotData),
      };
      const gasResult = await forwardToGoogleAppsScript({
        action: 'verifyUpiPayment',
        payment: sheetSafePayment,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'upi_payments',
        action: status.toLowerCase(),
        details: { id: updated.id, studentId: updated.studentId, status: updated.status },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(broadcastMsg);
        }
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        payment: updated,
        payments: upiPaymentsStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error verifying payment' });
    }
  });

  app.delete('/api/upi-payments/:id', (req, res) => {
    try {
      const targetId = String(req.params.id || '').trim();
      const before = upiPaymentsStore.length;
      upiPaymentsStore = upiPaymentsStore.filter((p) => p.id !== targetId);
      if (upiPaymentsStore.length === before) {
        return res.status(404).json({ success: false, error: 'UPI payment not found' });
      }
      saveUpiPaymentsCache();
      return res.json({ success: true, payments: upiPaymentsStore });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Delete failed' });
    }
  });

  // =========================================================================
  // REPORT CARD & EXAM MARKS API (Exam_Marks & Report_Cards_Backup)
  // =========================================================================
  app.get('/api/exam-marks', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      if (examMarksStore.length === 0 || req.query.refresh === '1') {
        try {
          const sRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getExamMarks&_t=${Date.now()}`), {
            redirect: 'follow',
            signal: AbortSignal.timeout(7000),
          });
          const txt = await sRes.text();
          if (sRes.ok && !txt.trim().startsWith('<')) {
            const parsed = JSON.parse(txt);
            if (Array.isArray(parsed?.marks) && parsed.marks.length > 0) {
              const map = new Map<string, any>();
              const getCompKey = (m: any) =>
                `${String(m.session || '2026-27').toLowerCase()}::${String(m.exam_type || '').toLowerCase()}::${String(m.student_id || '').toLowerCase()}::${String(m.subject || '').toLowerCase()}`;
              for (const m of parsed.marks) {
                if (m?.student_id && m?.subject) map.set(getCompKey(m), m);
              }
              for (const cur of examMarksStore) {
                if (cur?.student_id && cur?.subject) map.set(getCompKey(cur), cur);
              }
              examMarksStore = Array.from(map.values());
              saveExamMarksCache();
            }
          }
        } catch {}
      }

      let list = [...examMarksStore];
      if (req.query.studentId) {
        const sid = String(req.query.studentId).trim().toLowerCase();
        list = list.filter((m) => String(m.student_id || '').trim().toLowerCase() === sid);
      }
      if (req.query.class_name) {
        const cls = String(req.query.class_name).trim().toLowerCase();
        list = list.filter((m) => String(m.class_name || '').trim().toLowerCase() === cls);
      }
      if (req.query.exam_type) {
        const et = String(req.query.exam_type).trim().toLowerCase();
        list = list.filter((m) => String(m.exam_type || '').trim().toLowerCase() === et);
      }
      return res.json({ success: true, marks: list });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error reading exam marks' });
    }
  });

  app.post('/api/exam-marks', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const batchInput: any[] = Array.isArray(req.body?.records)
        ? req.body.records
        : req.body?.record
        ? [req.body.record]
        : req.body && req.body.student_id
        ? [req.body]
        : [];
      const valid = batchInput.filter((r) => r && r.student_id && r.subject);
      if (valid.length === 0) {
        return res.status(400).json({ success: false, error: 'Valid exam mark record(s) required' });
      }

      const nowIso = getLocalTimestampIST();
      const getCompKey = (m: any) =>
        `${String(m.session || '2026-27').toLowerCase()}::${String(m.exam_type || 'Quarterly').toLowerCase()}::${String(m.student_id || '').toLowerCase()}::${String(m.subject || '').toLowerCase()}`;

      const map = new Map<string, any>();
      for (const cur of examMarksStore) {
        if (cur?.student_id && cur?.subject) map.set(getCompKey(cur), cur);
      }

      const savedRecords: any[] = [];
      for (const rec of valid) {
        const normalized = {
          ...rec,
          id: String(
            rec.id ||
              `em_${String(rec.session || '2026-27').replace(/[^a-z0-9]/gi, '')}_${String(rec.exam_type || 'Q')}_${String(rec.student_id)}_${String(rec.subject).replace(/\s+/g, '_')}`
          ).trim(),
          session: String(rec.session || '2026-27').trim(),
          exam_type: rec.exam_type || 'Quarterly',
          max_marks: Number(rec.max_marks || 50),
          marks_obtained: Number(rec.marks_obtained || 0),
          attendance_status: rec.attendance_status === 'Absent' ? 'Absent' : 'Present',
          updated_at: nowIso,
        };
        map.set(getCompKey(normalized), normalized);
        savedRecords.push(normalized);
      }
      examMarksStore = Array.from(map.values());
      saveExamMarksCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveExamMarksBatch',
        records: JSON.stringify(savedRecords),
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'exam_marks',
        action: 'update',
        details: { count: savedRecords.length },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        records: savedRecords,
        allMarks: examMarksStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error saving exam marks' });
    }
  });

  app.delete('/api/exam-marks/:id', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const id = String(req.params.id || '').trim();
      examMarksStore = examMarksStore.filter((m) => m.id !== id);
      saveExamMarksCache();
      const gasResult = await forwardToGoogleAppsScript({
        action: 'deleteExamMark',
        id,
        appsScriptUrl: targetUrl,
      });
      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'exam_marks',
        action: 'delete',
        details: { id },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }
      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        allMarks: examMarksStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error deleting exam mark' });
    }
  });

  app.get('/api/report-cards-meta', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      if (Object.keys(reportCardMetaStore).length === 0 || req.query.refresh === '1') {
        try {
          const sRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getReportCardMeta&_t=${Date.now()}`), {
            redirect: 'follow',
            signal: AbortSignal.timeout(7000),
          });
          const txt = await sRes.text();
          if (sRes.ok && !txt.trim().startsWith('<')) {
            const parsed = JSON.parse(txt);
            if (parsed?.meta && typeof parsed.meta === 'object') {
              reportCardMetaStore = { ...parsed.meta, ...reportCardMetaStore };
              saveReportCardMetaCache();
            }
          }
        } catch {}
      }
      return res.json({ success: true, meta: reportCardMetaStore });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error fetching report card meta' });
    }
  });

  app.post('/api/report-cards-meta', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const m = req.body?.meta || req.body || {};
      const reportKey = String(m.reportKey || `${m.session || '2026-27'}::${m.studentId || ''}`).trim();
      if (!reportKey || reportKey.endsWith('::')) {
        return res.status(400).json({ success: false, error: 'reportKey & studentId are required' });
      }
      const savedMeta = {
        ...m,
        reportKey,
        updatedAt: getLocalTimestampIST(),
      };
      reportCardMetaStore[reportKey] = savedMeta;
      saveReportCardMetaCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveReportCardMeta',
        meta: savedMeta,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'report_card_meta',
        action: 'update',
        details: { reportKey },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        meta: reportCardMetaStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error saving report card remark' });
    }
  });

  app.post('/api/report-cards-backup/sync-all', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const backups: any[] = Array.isArray(req.body?.backups) ? req.body.backups : [];
      const examMarks: any[] = Array.isArray(req.body?.examMarks) ? req.body.examMarks : examMarksStore;

      if (backups.length > 0) {
        const nowIso = getLocalTimestampIST();
        for (const b of backups) {
          if (b?.reportKey && !reportCardMetaStore[b.reportKey]) {
            reportCardMetaStore[b.reportKey] = {
              reportKey: b.reportKey,
              session: b.session || '2026-27',
              studentId: b.studentId,
              teacherRemark: b.teacherRemark || '',
              principalRemark: b.principalRemark || '',
              resultStatus: b.resultStatus || 'PROMOTED',
              publishedToParent: b.publishedToParent !== false,
              updatedBy: b.updatedBy || 'Manager',
              updatedAt: b.updatedAt || nowIso,
            };
          }
        }
        saveReportCardMetaCache();
      }

      const gasResult = await forwardToGoogleAppsScript({
        action: 'syncReportCardsBatch',
        backups: JSON.stringify(backups),
        examMarks: JSON.stringify(examMarks),
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'report_card_meta',
        action: 'sync',
        details: { count: backups.length },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        count: backups.length,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Batch report card backup failed' });
    }
  });

  // REPORT CARD WORKFLOW: Teacher Draft -> Manager Confirm & Sheet Save + PTM/Parent Access Locks
  const RC_WORKFLOW_CACHE_FILE = '/tmp/evs_report_card_workflow.json';
  let reportCardWorkflowStore: {
    accessConfig: {
      allowTeacherPtmView: boolean;
      allowParentView: boolean;
      allowTeacherQrAttendance?: boolean;
      marksEntryMode?: 'hybrid' | 'strict_subject';
      updatedBy?: string;
      updatedAt?: string;
    };
    pendingMarks: any[];
    pendingMeta: Record<string, any>;
  } = {
    accessConfig: {
      allowTeacherPtmView: false,
      allowParentView: false,
      allowTeacherQrAttendance: false,
      marksEntryMode: 'hybrid',
    },
    pendingMarks: [],
    pendingMeta: {},
  };

  try {
    if (fs.existsSync(RC_WORKFLOW_CACHE_FILE)) {
      const rawWf = JSON.parse(fs.readFileSync(RC_WORKFLOW_CACHE_FILE, 'utf-8'));
      if (rawWf && typeof rawWf === 'object') {
        reportCardWorkflowStore = {
          accessConfig: {
            allowTeacherPtmView: Boolean(rawWf.accessConfig?.allowTeacherPtmView),
            allowParentView: Boolean(rawWf.accessConfig?.allowParentView),
            allowTeacherQrAttendance: Boolean(rawWf.accessConfig?.allowTeacherQrAttendance),
            marksEntryMode: rawWf.accessConfig?.marksEntryMode === 'strict_subject' ? 'strict_subject' : 'hybrid',
            updatedBy: rawWf.accessConfig?.updatedBy,
            updatedAt: rawWf.accessConfig?.updatedAt,
          },
          pendingMarks: Array.isArray(rawWf.pendingMarks) ? rawWf.pendingMarks : [],
          pendingMeta: rawWf.pendingMeta && typeof rawWf.pendingMeta === 'object' ? rawWf.pendingMeta : {},
        };
      }
    }
  } catch {}

  const saveReportCardWorkflowCache = () => {
    try {
      fs.writeFileSync(RC_WORKFLOW_CACHE_FILE, JSON.stringify(reportCardWorkflowStore, null, 2), 'utf-8');
    } catch {}
  };

  let lastRcWorkflowSheetSyncAt = 0;

  const syncReportCardWorkflowFromSheet = async (targetUrl: string, force = false): Promise<boolean> => {
    if (
      !force &&
      lastRcWorkflowSheetSyncAt > 0 &&
      Date.now() - lastRcWorkflowSheetSyncAt < 8000 &&
      reportCardWorkflowStore.accessConfig.updatedAt
    ) {
      return true;
    }
    try {
      const sRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getReportCardWorkflow&_t=${Date.now()}`), {
        redirect: 'follow',
        signal: AbortSignal.timeout(8000),
      });
      const txt = await sRes.text();
      if (sRes.ok && txt && !txt.trim().startsWith('<')) {
        const parsed: any = JSON.parse(txt);
        if (parsed?.status === 'success') {
          if (parsed.accessConfig && typeof parsed.accessConfig === 'object') {
            const qrAllowed =
              typeof parsed.accessConfig.allowTeacherQrAttendance === 'boolean'
                ? Boolean(parsed.accessConfig.allowTeacherQrAttendance)
                : Boolean(reportCardWorkflowStore.accessConfig.allowTeacherQrAttendance);
            const marksEntryMode: 'hybrid' | 'strict_subject' =
              parsed.accessConfig.marksEntryMode === 'strict_subject'
                ? 'strict_subject'
                : parsed.accessConfig.marksEntryMode === 'hybrid'
                ? 'hybrid'
                : reportCardWorkflowStore.accessConfig.marksEntryMode === 'strict_subject'
                ? 'strict_subject'
                : 'hybrid';
            reportCardWorkflowStore.accessConfig = {
              allowTeacherPtmView: Boolean(parsed.accessConfig.allowTeacherPtmView),
              allowParentView: Boolean(parsed.accessConfig.allowParentView),
              allowTeacherQrAttendance: qrAllowed,
              marksEntryMode,
              updatedBy: parsed.accessConfig.updatedBy,
              updatedAt: parsed.accessConfig.updatedAt,
            };
            if (typeof parsed.accessConfig.allowTeacherQrAttendance === 'boolean') {
              saveTeacherQrAttendanceAccess({
                enabled: qrAllowed,
                updatedBy: String(parsed.accessConfig.updatedBy || 'Manager'),
              });
            }
          }
          if (Array.isArray(parsed.pendingMarks)) {
            reportCardWorkflowStore.pendingMarks = parsed.pendingMarks;
          }
          if (parsed.pendingMeta && typeof parsed.pendingMeta === 'object') {
            reportCardWorkflowStore.pendingMeta = parsed.pendingMeta;
          }
          lastRcWorkflowSheetSyncAt = Date.now();
          saveReportCardWorkflowCache();
          return true;
        }
      }
    } catch {}
    return false;
  };

  syncRcWorkflowHook = syncReportCardWorkflowFromSheet;

  const broadcastRcWorkflow = (action: string, details?: any) => {
    const msg = JSON.stringify({
      type: 'APP_DATA_UPDATED',
      entity: 'report_card_workflow',
      action,
      details,
      timestamp: Date.now(),
    });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) client.send(msg);
    }
  };

  app.get('/api/report-cards-workflow', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const force = req.query.refresh === '1' || req.query.fresh === '1';
      const sheetSynced = await syncReportCardWorkflowFromSheet(targetUrl, force);
      return res.json({ success: true, sheetSynced, ...reportCardWorkflowStore });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not load report card workflow' });
    }
  });

  app.post('/api/report-cards-workflow/teacher-submit', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      // Sync existing pending drafts from Sheet FIRST so concurrent Teacher submissions never wipe each other
      await syncReportCardWorkflowFromSheet(targetUrl, true);

      const nowIso = getLocalTimestampIST();
      const incomingMarks: any[] = Array.isArray(req.body?.marks) ? req.body.marks : [];
      const incomingMeta: any = req.body?.meta && typeof req.body.meta === 'object' ? req.body.meta : null;
      const submittedBy = String(req.body?.submittedBy || 'Teacher').trim();

      const getCompKey = (m: any) =>
        `${String(m.session || '2026-27').toLowerCase()}::${String(m.exam_type || 'Quarterly').toLowerCase()}::${String(m.student_id || '').toLowerCase()}::${String(m.subject || '').toLowerCase()}`;

      const map = new Map<string, any>();
      for (const cur of reportCardWorkflowStore.pendingMarks) {
        if (cur?.student_id && cur?.subject) map.set(getCompKey(cur), cur);
      }
      for (const rec of incomingMarks) {
        if (!rec?.student_id || !rec?.subject) continue;
        const normalized = {
          ...rec,
          approval_status: 'pending_approval',
          submitted_at: nowIso,
          teacher_name: rec.teacher_name || submittedBy,
        };
        map.set(getCompKey(normalized), normalized);
      }
      reportCardWorkflowStore.pendingMarks = Array.from(map.values());

      if (incomingMeta && incomingMeta.reportKey) {
        reportCardWorkflowStore.pendingMeta[String(incomingMeta.reportKey)] = {
          ...incomingMeta,
          principalRemark: '',
          publishedToParent: false,
          submittedBy,
          submittedAt: nowIso,
          approvalStatus: 'pending_approval',
        };
      }

      saveReportCardWorkflowCache();
      broadcastRcWorkflow('teacher_submit');

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveReportCardDraft',
        mode: 'merge',
        marks: incomingMarks,
        meta: incomingMeta && incomingMeta.reportKey ? { [String(incomingMeta.reportKey)]: reportCardWorkflowStore.pendingMeta[String(incomingMeta.reportKey)] } : undefined,
        draft: JSON.stringify({
          pendingMarks: reportCardWorkflowStore.pendingMarks,
          pendingMeta: reportCardWorkflowStore.pendingMeta,
        }),
        appsScriptUrl: targetUrl,
      });

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        ...reportCardWorkflowStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error submitting draft' });
    }
  });

  app.post('/api/report-cards-workflow/access', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      if (!reportCardWorkflowStore.accessConfig.updatedAt) {
        await syncReportCardWorkflowFromSheet(targetUrl, true);
      }
      const ac = req.body?.accessConfig || req.body || {};
      const nextPtmView =
        typeof ac.allowTeacherPtmView === 'boolean'
          ? Boolean(ac.allowTeacherPtmView)
          : Boolean(reportCardWorkflowStore.accessConfig.allowTeacherPtmView);
      const nextParentView =
        typeof ac.allowParentView === 'boolean'
          ? Boolean(ac.allowParentView)
          : Boolean(reportCardWorkflowStore.accessConfig.allowParentView);
      const nextQrAllowed =
        typeof ac.allowTeacherQrAttendance === 'boolean'
          ? Boolean(ac.allowTeacherQrAttendance)
          : Boolean(reportCardWorkflowStore.accessConfig.allowTeacherQrAttendance);
      const nextMarksEntryMode: 'hybrid' | 'strict_subject' =
        ac.marksEntryMode === 'strict_subject'
          ? 'strict_subject'
          : ac.marksEntryMode === 'hybrid'
          ? 'hybrid'
          : reportCardWorkflowStore.accessConfig.marksEntryMode === 'strict_subject'
          ? 'strict_subject'
          : 'hybrid';

      reportCardWorkflowStore.accessConfig = {
        allowTeacherPtmView: nextPtmView,
        allowParentView: nextParentView,
        allowTeacherQrAttendance: nextQrAllowed,
        marksEntryMode: nextMarksEntryMode,
        updatedBy: String(ac.updatedBy || 'Manager'),
        updatedAt: getLocalTimestampIST(),
      };
      saveReportCardWorkflowCache();

      const updatedQr = saveTeacherQrAttendanceAccess({
        enabled: nextQrAllowed,
        updatedBy: String(ac.updatedBy || 'Manager'),
      });

      broadcastRcWorkflow('access_updated', { enabled: nextQrAllowed });
      if (typeof ac.allowTeacherQrAttendance === 'boolean') {
        const qrMsg = JSON.stringify({
          type: 'APP_DATA_UPDATED',
          entity: 'teacher_qr_attendance_access',
          action: 'update',
          details: updatedQr,
          timestamp: Date.now(),
        });
        for (const client of clients) {
          if (client.readyState === WebSocket.OPEN) client.send(qrMsg);
        }
      }

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveReportCardAccess',
        accessConfig: JSON.stringify(reportCardWorkflowStore.accessConfig),
        appsScriptUrl: targetUrl,
      });

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        ...reportCardWorkflowStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error updating permissions' });
    }
  });

  app.post('/api/report-cards-workflow/manager-confirm', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const nowIso = getLocalTimestampIST();
      const marks: any[] = Array.isArray(req.body?.marks) ? req.body.marks : [];
      const metas: any[] = Array.isArray(req.body?.metas) ? req.body.metas : [];
      const backups: any[] = Array.isArray(req.body?.backups) ? req.body.backups : [];
      const confirmedBy = String(req.body?.confirmedBy || 'Manager');
      const removeMarkIds = new Set<string>(Array.isArray(req.body?.removeMarkIds) ? req.body.removeMarkIds : []);
      const removeReportKeys = new Set<string>(
        Array.isArray(req.body?.removeReportKeys) ? req.body.removeReportKeys : []
      );

      const getCompKey = (m: any) =>
        `${String(m.session || '2026-27').toLowerCase()}::${String(m.exam_type || 'Quarterly').toLowerCase()}::${String(m.student_id || '').toLowerCase()}::${String(m.subject || '').toLowerCase()}`;
      const markMap = new Map<string, any>();
      for (const cur of examMarksStore) {
        if (cur?.student_id && cur?.subject) markMap.set(getCompKey(cur), cur);
      }
      for (const rec of marks) {
        if (!rec?.student_id || !rec?.subject) continue;
        const clean = {
          ...rec,
          approval_status: 'approved',
          updated_at: nowIso,
        };
        markMap.set(getCompKey(clean), clean);
        if (rec.id) removeMarkIds.add(String(rec.id));
      }
      examMarksStore = Array.from(markMap.values());
      saveExamMarksCache();

      for (const m of metas) {
        if (m?.reportKey) {
          reportCardMetaStore[m.reportKey] = {
            ...m,
            approvalStatus: 'approved',
            updatedBy: confirmedBy,
            updatedAt: nowIso,
          };
          removeReportKeys.add(String(m.reportKey));
        }
      }
      saveReportCardMetaCache();

      reportCardWorkflowStore.pendingMarks = reportCardWorkflowStore.pendingMarks.filter(
        (m) => !removeMarkIds.has(String(m.id || ''))
      );
      for (const rk of removeReportKeys) {
        delete reportCardWorkflowStore.pendingMeta[rk];
      }
      saveReportCardWorkflowCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'syncReportCardsBatch',
        backups: JSON.stringify(backups),
        examMarks: JSON.stringify(examMarksStore),
        appsScriptUrl: targetUrl,
      });
      await forwardToGoogleAppsScript({
        action: 'saveReportCardDraft',
        draft: JSON.stringify({
          pendingMarks: reportCardWorkflowStore.pendingMarks,
          pendingMeta: reportCardWorkflowStore.pendingMeta,
        }),
        appsScriptUrl: targetUrl,
      });

      for (const entity of ['exam_marks', 'report_card_meta', 'report_card_workflow']) {
        const bMsg = JSON.stringify({ type: 'APP_DATA_UPDATED', entity, action: 'confirm', timestamp: Date.now() });
        for (const client of clients) {
          if (client.readyState === WebSocket.OPEN) client.send(bMsg);
        }
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        allMarks: examMarksStore,
        meta: reportCardMetaStore,
        workflow: reportCardWorkflowStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error confirming report cards' });
    }
  });

  app.post('/api/report-cards-workflow/manager-reject', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const clearAll = Boolean(req.body?.clearAll);
      const markIds = new Set<string>(Array.isArray(req.body?.markIds) ? req.body.markIds : []);
      const reportKeys = new Set<string>(Array.isArray(req.body?.reportKeys) ? req.body.reportKeys : []);

      if (clearAll) {
        reportCardWorkflowStore.pendingMarks = [];
        reportCardWorkflowStore.pendingMeta = {};
      } else {
        reportCardWorkflowStore.pendingMarks = reportCardWorkflowStore.pendingMarks.filter(
          (m) => !markIds.has(String(m.id || ''))
        );
        for (const rk of reportKeys) {
          delete reportCardWorkflowStore.pendingMeta[rk];
        }
      }
      saveReportCardWorkflowCache();
      broadcastRcWorkflow('manager_reject');

      await forwardToGoogleAppsScript({
        action: 'saveReportCardDraft',
        draft: JSON.stringify({
          pendingMarks: reportCardWorkflowStore.pendingMarks,
          pendingMeta: reportCardWorkflowStore.pendingMeta,
        }),
        appsScriptUrl: targetUrl,
      });

      return res.json({ success: true, ...reportCardWorkflowStore });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Error rejecting draft' });
    }
  });

  app.get('/api/hall-pass-config', async (req, res) => {
    const force = req.query.fresh === '1' || req.query.refresh === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    const sheetSynced = await syncHallPassConfigFromGoogleSheet(force, targetUrl);
    return res.json({
      success: true,
      sheetSynced,
      config: hallPassConfigStore,
    });
  });

  app.post('/api/hall-pass-config', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const incoming = req.body?.config || req.body || {};
      hallPassConfigStore = {
        ...DEFAULT_HALL_PASS_CONFIG,
        ...hallPassConfigStore,
        ...incoming,
        allowedOverrides:
          incoming.allowedOverrides && typeof incoming.allowedOverrides === 'object'
            ? incoming.allowedOverrides
            : hallPassConfigStore.allowedOverrides || {},
        datesheetRows:
          Array.isArray(incoming.datesheetRows) && incoming.datesheetRows.length > 0
            ? incoming.datesheetRows
            : hallPassConfigStore.datesheetRows || [],
        updatedAt: getLocalTimestampIST(),
      };
      saveHallPassConfigCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveHallPassConfig',
        config: hallPassConfigStore,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'hall_pass_config',
        action: 'update',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        config: hallPassConfigStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save hall pass config' });
    }
  });

  // =========================================================================
  // ACADEMICS, SESSIONS, SECTIONS, TIMETABLE & PROMOTION PERSISTENCE
  // =========================================================================
  const ACADEMICS_CONFIG_FILE = `/tmp/${SERVER_TMP_PREFIX}_academics_config.json`;
  let academicsConfigStore: any = null;
  try {
    if (fs.existsSync(ACADEMICS_CONFIG_FILE)) {
      const rawAc = JSON.parse(fs.readFileSync(ACADEMICS_CONFIG_FILE, 'utf-8'));
      if (rawAc && typeof rawAc === 'object') {
        academicsConfigStore = rawAc;
      }
    }
  } catch {}

  const saveAcademicsConfigCache = () => {
    try {
      fs.writeFileSync(ACADEMICS_CONFIG_FILE, JSON.stringify(academicsConfigStore, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Could not write academics config cache file:', e);
    }
  };

  const deletedAssignmentIdsSet = new Set<string>();
  const deletedProposalIdsSet = new Set<string>();

  function parseTimestampMs(val: any): number {
    if (val === null || val === undefined) return 0;
    if (typeof val === 'number' && !Number.isNaN(val)) return val;
    const raw = String(val).trim();
    if (!raw) return 0;
    // Bare "YYYY-MM-DD HH:mm:ss" or "YYYY-MM-DD" generated in IST
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const ms = Date.parse(`${raw}T00:00:00+05:30`);
      return Number.isNaN(ms) ? 0 : ms;
    }
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(raw)) {
      const iso = raw.replace(' ', 'T') + (raw.length === 16 ? ':00' : '') + '+05:30';
      const ms = Date.parse(iso);
      return Number.isNaN(ms) ? 0 : ms;
    }
    // DD/MM/YYYY[ HH:mm[:ss]]
    const dmy = raw.match(/^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (dmy) {
      const yyyy = dmy[3];
      const mm = dmy[2].padStart(2, '0');
      const dd = dmy[1].padStart(2, '0');
      const hh = (dmy[4] || '00').padStart(2, '0');
      const mi = (dmy[5] || '00').padStart(2, '0');
      const ss = (dmy[6] || '00').padStart(2, '0');
      const ms = Date.parse(`${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}+05:30`);
      return Number.isNaN(ms) ? 0 : ms;
    }
    const ms = Date.parse(raw);
    return Number.isNaN(ms) ? 0 : ms;
  }

  const statusRankMap: Record<string, number> = {
    assigned: 1,
    submitted: 2,
    revision: 3,
    verified: 4,
  };

  function mergeSubmissionObj(a: any, b: any): any {
    if (!a) return b;
    if (!b) return a;
    const stA = String(a.status || 'assigned').toLowerCase();
    const stB = String(b.status || 'assigned').toLowerCase();
    if (stA === 'assigned' && stB !== 'assigned') return b;
    if (stB === 'assigned' && stA !== 'assigned') return a;

    const msA = parseTimestampMs(a.verifiedAt || a.submittedAt);
    const msB = parseTimestampMs(b.verifiedAt || b.submittedAt);
    let pickB = false;
    if (msA > 0 && msB > 0 && msA !== msB) {
      pickB = msB > msA;
    } else if ((statusRankMap[stB] || 1) !== (statusRankMap[stA] || 1)) {
      pickB = (statusRankMap[stB] || 1) > (statusRankMap[stA] || 1);
    } else if (msB > 0 && msA === 0) {
      pickB = true;
    }
    const primary = pickB ? b : a;
    const secondary = pickB ? a : b;
    return {
      ...secondary,
      ...primary,
      teacherId: primary.teacherId || secondary.teacherId || '',
      teacherName: primary.teacherName || secondary.teacherName || '',
      note: primary.note || secondary.note || '',
      submittedAt: primary.submittedAt || secondary.submittedAt || '',
    };
  }

  function mergeTeacherAssignmentsArrays(
    baseList: any[],
    overlayList: any[],
    preferOverlayMeta = true
  ): any[] {
    const map = new Map<string, any>();
    const addOrMerge = (item: any, isOverlay: boolean) => {
      if (!item || typeof item !== 'object') return;
      const id = String(item.id || '').trim();
      if (!id || deletedAssignmentIdsSet.has(id)) return;
      const prev = map.get(id);
      if (!prev) {
        map.set(id, {
          ...item,
          submissions: item.submissions && typeof item.submissions === 'object' ? { ...item.submissions } : {},
        });
        return;
      }
      const prevSubs = prev.submissions && typeof prev.submissions === 'object' ? prev.submissions : {};
      const nextSubs = item.submissions && typeof item.submissions === 'object' ? item.submissions : {};
      const mergedSubs: Record<string, any> = {};
      for (const [k, v] of Object.entries(prevSubs)) {
        const cleanK = String((v as any)?.teacherId || k || '').trim().toLowerCase();
        if (cleanK) mergedSubs[cleanK] = mergeSubmissionObj(mergedSubs[cleanK], v);
      }
      for (const [k, v] of Object.entries(nextSubs)) {
        const cleanK = String((v as any)?.teacherId || k || '').trim().toLowerCase();
        if (!cleanK) continue;
        mergedSubs[cleanK] = mergeSubmissionObj(mergedSubs[cleanK], v);
      }
      const metaWinner = isOverlay && preferOverlayMeta ? item : prev;
      const metaFallback = isOverlay && preferOverlayMeta ? prev : item;
      map.set(id, {
        ...metaFallback,
        ...metaWinner,
        isClosed:
          isOverlay && preferOverlayMeta && item.isClosed !== undefined
            ? Boolean(item.isClosed)
            : Boolean(prev.isClosed || item.isClosed),
        submissions: mergedSubs,
      });
    };
    (Array.isArray(baseList) ? baseList : []).forEach((x) => addOrMerge(x, false));
    (Array.isArray(overlayList) ? overlayList : []).forEach((x) => addOrMerge(x, true));
    return Array.from(map.values());
  }

  function mergeTeacherProposalsArrays(
    baseList: any[],
    overlayList: any[],
    preferOverlayMeta = true
  ): any[] {
    const map = new Map<string, any>();
    const addOrMerge = (item: any, isOverlay: boolean) => {
      if (!item || typeof item !== 'object') return;
      const id = String(item.id || '').trim();
      if (!id || deletedProposalIdsSet.has(id)) return;
      const prev = map.get(id);
      if (!prev) {
        map.set(id, item);
        return;
      }
      const prevMs = parseTimestampMs(prev.verifiedAt || prev.submittedAt);
      const itemMs = parseTimestampMs(item.verifiedAt || item.submittedAt);
      const prevSubMs = parseTimestampMs(prev.submittedAt);
      if (isOverlay && preferOverlayMeta) {
        // Keep prev only if teacher re-submitted strictly after overlay's timestamp
        if (prev.status === 'pending' && prevSubMs > itemMs && !item.verifiedAt) {
          map.set(id, prev);
        } else if (prevMs > 0 && itemMs > 0 && prevMs > itemMs && item.status === 'pending') {
          map.set(id, prev);
        } else {
          map.set(id, item);
        }
      } else {
        if (itemMs > prevMs) {
          map.set(id, item);
        } else if (itemMs === prevMs && prev.status === 'pending' && (item.status === 'approved' || item.status === 'rejected')) {
          map.set(id, item);
        }
      }
    };
    (Array.isArray(baseList) ? baseList : []).forEach((x) => addOrMerge(x, false));
    (Array.isArray(overlayList) ? overlayList : []).forEach((x) => addOrMerge(x, true));
    return Array.from(map.values());
  }

  async function fetchGvizTableRowsServer(tabNames: string[]): Promise<any[][]> {
    // Prevent Demo Sandbox or clean template schools from pulling E.V.S. Public School's sheet tabs
    if (IS_DEMO_SANDBOX || IS_CLEAN_TEMPLATE_SERVER || !SERVER_SPREADSHEET_ID) {
      return [];
    }
    const safeJson = (val: any, fb: any) => {
      try {
        if (val && String(val).trim()) return JSON.parse(String(val));
      } catch {}
      return fb;
    };
    for (const tab of tabNames) {
      try {
        const gvizUrl = `https://docs.google.com/spreadsheets/d/${SERVER_SPREADSHEET_ID}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(tab)}&_t=${Date.now()}`;
        const res = await fetch(gvizUrl, { signal: AbortSignal.timeout(7000) });
        if (!res.ok) continue;
        const text = await res.text();
        const m = text.match(/setResponse\(([\s\S]*)\);?\s*$/);
        if (!m) continue;
        const json: any = JSON.parse(m[1]);
        const cols = Array.isArray(json?.table?.cols) ? json.table.cols : [];
        const rows = Array.isArray(json?.table?.rows) ? json.table.rows : [];
        if (rows.length === 0) continue;
        const hasColLabels = cols.some((c: any) => String(c?.label || '').trim().length > 0);
        const dataRows = hasColLabels ? rows : rows.slice(1);
        const parsedRows = dataRows.map((r: any) =>
          (Array.isArray(r?.c) ? r.c : []).map((cell: any) => {
            if (!cell) return '';
            if (cell.f && String(cell.f).trim()) return String(cell.f).trim();
            return cell.v !== null && cell.v !== undefined ? String(cell.v).trim() : '';
          })
        );
        if (parsedRows.length > 0) return parsedRows;
      } catch {
        void safeJson;
      }
    }
    return [];
  }

  async function fetchGvizAcademicsFallback(): Promise<{
    teacherProposals: any[];
    teacherAssignments: any[];
  }> {
    const safeJson = (val: any, fb: any) => {
      try {
        if (val && String(val).trim()) return JSON.parse(String(val));
      } catch {}
      return fb;
    };
    const [propRows, assignRows] = await Promise.all([
      fetchGvizTableRowsServer(['Teacher_Period_Proposals', 'Teacher Period Proposals']),
      fetchGvizTableRowsServer(['Teacher_Assignments', 'Teacher Assignments']),
    ]);
    const teacherProposals = propRows
      .filter((pr) => pr[0] || pr[2])
      .map((pr) => {
        const meta = safeJson(pr[18], {}) as any;
        return {
          id: String(pr[0] || ''),
          sessionId: String(pr[1] || '2026-27'),
          teacherId: String(pr[2] || ''),
          teacherName: String(pr[3] || ''),
          periodId: String(pr[4] || ''),
          periodLabel: String(pr[5] || ''),
          classKeys: safeJson(pr[6], []),
          sectionName: String(pr[7] || 'A'),
          subjectId: String(pr[8] || ''),
          subjectName: String(pr[9] || ''),
          days: safeJson(pr[10], ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']),
          roomNumber: String(pr[11] || ''),
          note: String(pr[12] || ''),
          status: String(pr[13] || 'pending'),
          managerNote: String(pr[14] || ''),
          submittedAt: String(pr[15] || ''),
          verifiedBy: String(pr[16] || ''),
          verifiedAt: String(pr[17] || ''),
          ...(meta && typeof meta === 'object' ? meta : {}),
        };
      });
    const teacherAssignments = assignRows
      .filter((ar) => ar[0] || ar[2])
      .map((ar) => ({
        id: String(ar[0] || ''),
        sessionId: String(ar[1] || '2026-27'),
        title: String(ar[2] || ''),
        description: String(ar[3] || ''),
        category: String(ar[4] || 'custom'),
        priority: String(ar[5] || 'normal'),
        dueDate: String(ar[6] || ''),
        dueLabel: String(ar[7] || ''),
        targetTeacherIds: safeJson(ar[8], ['ALL']),
        createdBy: String(ar[9] || 'Manager'),
        createdAt: String(ar[10] || ''),
        isClosed: String(ar[11] || '').toLowerCase() === 'true',
        submissions: safeJson(ar[12], {}),
      }));
    return { teacherProposals, teacherAssignments };
  }

  let lastLocalAcademicsMutationMs = 0;

  async function syncAcademicsConfigFromGoogleSheet(force = false, overrideUrl?: string): Promise<boolean> {
    const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
    // Strict tenant isolation: never pull E.V.S. Public School's real timetable/teachers into DEMO01 or other schools
    if (
      IS_DEMO_SANDBOX ||
      IS_CLEAN_TEMPLATE_SERVER ||
      (SERVER_SCHOOL_ID !== 'SCH001' && (!baseUrl || baseUrl === FALLBACK_EVS_APPS_SCRIPT_URL))
    ) {
      return false;
    }
    const now = Date.now();
    if (!force && now - lastAcademicsSheetSync < 6000) return false;
    lastAcademicsSheetSync = now;
    try {
      const url = attachSecretToGasUrl(`${baseUrl}?action=getAcademicsConfig&_t=${now}`);
      let sc: any = null;
      try {
        const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(18000) });
        if (res.ok) {
          const text = await res.text();
          if (text && !text.trim().startsWith('<')) {
            const json: any = JSON.parse(text);
            if (json && json.status !== 'error' && json.config && typeof json.config === 'object') {
              sc = json.config;
            }
          }
        }
      } catch {}

      let gvizFallback: { teacherProposals: any[]; teacherAssignments: any[] } | null = null;
      if (!sc || (!Array.isArray(sc.teacherProposals) && !Array.isArray(sc.teacherAssignments))) {
        gvizFallback = await fetchGvizAcademicsFallback().catch(() => null);
      }
      if (!sc && (!gvizFallback || (gvizFallback.teacherProposals.length === 0 && gvizFallback.teacherAssignments.length === 0))) {
        return false;
      }

      const existingProposals = Array.isArray(academicsConfigStore?.teacherProposals)
        ? academicsConfigStore.teacherProposals
        : [];
      const sheetProposals = Array.isArray(sc?.teacherProposals)
        ? sc.teacherProposals
        : gvizFallback?.teacherProposals || [];
      const existingAssignments = Array.isArray(academicsConfigStore?.teacherAssignments)
        ? academicsConfigStore.teacherAssignments
        : [];
      const sheetAssignments = Array.isArray(sc?.teacherAssignments)
        ? sc.teacherAssignments
        : gvizFallback?.teacherAssignments || [];

      const hasLocalStore = Boolean(academicsConfigStore && typeof academicsConfigStore === 'object');
      const localUpdatedMs = parseTimestampMs(academicsConfigStore?.updatedAt);
      const sheetUpdatedMs = parseTimestampMs(sc?.updatedAt);
      const hasPendingWrite =
        academicsSheetSyncState.status === 'queued' ||
        academicsSheetSyncState.status === 'syncing' ||
        academicsPendingSyncAgain;
      const hasErroredLocalChanges =
        academicsSheetSyncState.status === 'error' &&
        hasLocalStore &&
        (lastLocalAcademicsMutationMs > 0 || (localUpdatedMs > 0 && localUpdatedMs >= sheetUpdatedMs));
      const sheetIsOlderThanLocal =
        hasLocalStore &&
        localUpdatedMs > 0 &&
        (sheetUpdatedMs === 0 || localUpdatedMs > sheetUpdatedMs + 1000);
      const preserveLocalCore =
        hasLocalStore && (hasPendingWrite || hasErroredLocalChanges || sheetIsOlderThanLocal);

      if (preserveLocalCore) {
        academicsConfigStore = {
          ...(academicsConfigStore || {}),
          teacherProposals: mergeTeacherProposalsArrays(existingProposals, sheetProposals, false),
          teacherAssignments: mergeTeacherAssignmentsArrays(existingAssignments, sheetAssignments, false),
        };
        saveAcademicsConfigCache();
        return false;
      }

      academicsConfigStore = {
        ...(academicsConfigStore || {}),
        activeSessionId: sc?.activeSessionId || academicsConfigStore?.activeSessionId || '2026-27',
        sessions: Array.isArray(sc?.sessions) && sc.sessions.length > 0 ? sc.sessions : academicsConfigStore?.sessions || [],
        subjects: Array.isArray(sc?.subjects) && sc.subjects.length > 0 ? sc.subjects : academicsConfigStore?.subjects || [],
        periodSets: Array.isArray(sc?.periodSets) && sc.periodSets.length > 0 ? sc.periodSets : academicsConfigStore?.periodSets || [],
        sections: Array.isArray(sc?.sections) && sc.sections.length > 0 ? sc.sections : academicsConfigStore?.sections || [],
        timetable: Array.isArray(sc?.timetable) && sc.timetable.length > 0 ? sc.timetable : academicsConfigStore?.timetable || [],
        substitutions: Array.isArray(sc?.substitutions) ? sc.substitutions : academicsConfigStore?.substitutions || [],
        studentOverrides:
          sc?.studentOverrides && typeof sc.studentOverrides === 'object'
            ? sc.studentOverrides
            : academicsConfigStore?.studentOverrides || {},
        promotionLogs: Array.isArray(sc?.promotionLogs) ? sc.promotionLogs : academicsConfigStore?.promotionLogs || [],
        teacherProposals: mergeTeacherProposalsArrays(existingProposals, sheetProposals, false),
        teacherAssignments: mergeTeacherAssignmentsArrays(existingAssignments, sheetAssignments, false),
        disabledClassKeys: Array.isArray(sc?.disabledClassKeys) && sc.disabledClassKeys.length > 0
          ? sc.disabledClassKeys
          : Array.isArray(academicsConfigStore?.disabledClassKeys)
          ? academicsConfigStore.disabledClassKeys
          : [],
        updatedAt: sc?.updatedAt || academicsConfigStore?.updatedAt || '',
        updatedBy: sc?.updatedBy || academicsConfigStore?.updatedBy || '',
      };
      saveAcademicsConfigCache();
      return Boolean(sc);
    } catch {
      return false;
    }
  }

  let academicsSheetSyncTimer: ReturnType<typeof setTimeout> | null = null;
  let academicsSheetSyncInFlight = false;
  let academicsPendingSyncAgain = false;
  let academicsLastSyncTargetUrl = '';
  const academicsPendingDelAssignments = new Set<string>();
  const academicsPendingDelProposals = new Set<string>();
  let academicsSheetSyncState: {
    status: 'idle' | 'queued' | 'syncing' | 'synced' | 'error';
    pendingCount: number;
    lastSyncedAt?: string;
    error?: string;
  } = { status: 'idle', pendingCount: 0 };
  let academicsSupabaseSyncState: {
    configured: boolean;
    synced: boolean;
    lastSyncedAt?: string;
    error?: string;
  } = { configured: getSupabaseConfig().configured, synced: false };

  async function flushAcademicsToGoogleSheet(overrideUrl?: string): Promise<{ ok: boolean; error?: string }> {
    if (academicsSheetSyncTimer) {
      clearTimeout(academicsSheetSyncTimer);
      academicsSheetSyncTimer = null;
    }
    if (!academicsConfigStore) return { ok: true };
    if (academicsSheetSyncInFlight) {
      academicsPendingSyncAgain = true;
      return { ok: true };
    }
    academicsSheetSyncInFlight = true;
    const delA = Array.from(academicsPendingDelAssignments);
    const delP = Array.from(academicsPendingDelProposals);
    academicsPendingDelAssignments.clear();
    academicsPendingDelProposals.clear();
    const targetUrl = overrideUrl || academicsLastSyncTargetUrl || undefined;
    academicsSheetSyncState = {
      ...academicsSheetSyncState,
      status: 'syncing',
      error: undefined,
    };
    try {
      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveAcademicsConfig',
        config: academicsConfigStore,
        deletedAssignmentIds: delA,
        deletedProposalIds: delP,
        appsScriptUrl: targetUrl,
      });
      if (gasResult.ok) {
        academicsSheetSyncState = academicsPendingSyncAgain
          ? {
              status: 'queued',
              pendingCount: Math.max(1, academicsSheetSyncState.pendingCount || 1),
              lastSyncedAt: getLocalTimestampIST(),
            }
          : {
              status: 'synced',
              pendingCount: 0,
              lastSyncedAt: getLocalTimestampIST(),
            };
      } else {
        academicsSheetSyncState = {
          status: academicsPendingSyncAgain ? 'queued' : 'error',
          pendingCount: academicsPendingSyncAgain
            ? Math.max(1, academicsSheetSyncState.pendingCount || 1)
            : 0,
          error: gasResult.error || 'Google Sheet sync failed',
        };
      }
      return { ok: gasResult.ok, error: gasResult.error };
    } catch (e: any) {
      const msg = e?.message || 'Google Sheet sync error';
      academicsSheetSyncState = {
        status: academicsPendingSyncAgain ? 'queued' : 'error',
        pendingCount: academicsPendingSyncAgain
          ? Math.max(1, academicsSheetSyncState.pendingCount || 1)
          : 0,
        error: msg,
      };
      return { ok: false, error: msg };
    } finally {
      academicsSheetSyncInFlight = false;
      if (academicsPendingSyncAgain) {
        academicsPendingSyncAgain = false;
        scheduleAcademicsBackgroundSheetSync(targetUrl);
      }
    }
  }

  function scheduleAcademicsBackgroundSheetSync(
    targetUrl?: string,
    delAssignments: string[] = [],
    delProposals: string[] = []
  ) {
    if (targetUrl) academicsLastSyncTargetUrl = targetUrl;
    delAssignments.forEach((id) => academicsPendingDelAssignments.add(id));
    delProposals.forEach((id) => academicsPendingDelProposals.add(id));
    academicsSheetSyncState = {
      ...academicsSheetSyncState,
      status: 'queued',
      pendingCount: (academicsSheetSyncState.pendingCount || 0) + 1,
      error: undefined,
    };
    if (academicsSheetSyncTimer) {
      clearTimeout(academicsSheetSyncTimer);
    }
    academicsSheetSyncTimer = setTimeout(() => {
      flushAcademicsToGoogleSheet(academicsLastSyncTargetUrl || undefined).catch(() => {});
    }, 1500);
  }

  app.get('/api/academics-config/sync-status', (_req, res) => {
    const sbCfg = getSupabaseConfig();
    return res.json({
      success: true,
      sheetSyncState: academicsSheetSyncState,
      supabaseState: {
        ...academicsSupabaseSyncState,
        configured: sbCfg.configured,
      },
    });
  });

  app.post('/api/academics-config/flush', async (req, res) => {
    if (!verifyMutationOriginOrHeader(req)) {
      return res.status(403).json({ success: false, error: 'Forbidden origin' });
    }
    const staff = verifyStaffSessionToken(req);
    if (!staff || !['manager', 'teacher'].includes(staff.portalType)) {
      return res.status(403).json({ success: false, error: 'Unauthorized' });
    }
    if (academicsConfigStore) {
      const sbRes = await writeAcademicsConfigToSupabase(academicsConfigStore);
      academicsSupabaseSyncState = {
        configured: sbRes.configured,
        synced: sbRes.ok,
        lastSyncedAt: sbRes.syncedAt || academicsSupabaseSyncState.lastSyncedAt,
        error: sbRes.ok ? undefined : sbRes.error,
      };
    }
    const targetUrl = resolveTargetAppsScriptUrl(req);
    const result = await flushAcademicsToGoogleSheet(targetUrl);
    return res.json({
      success: true,
      sheetSynced: result.ok,
      sheetError: result.error,
      sheetSyncState: academicsSheetSyncState,
      supabaseSynced: academicsSupabaseSyncState.synced,
      supabaseError: academicsSupabaseSyncState.error,
      supabaseState: academicsSupabaseSyncState,
    });
  });

  app.get('/api/academics-config', async (req, res) => {
    const force = req.query.fresh === '1' || req.query.refresh === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    let storageSource: 'supabase' | 'server_cache' | 'sheet' = 'server_cache';
    const hasPendingBackgroundWrite =
      academicsSheetSyncState.status === 'queued' ||
      academicsSheetSyncState.status === 'syncing' ||
      academicsPendingSyncAgain;
    const hasUnsyncedErroredWrite =
      academicsSheetSyncState.status === 'error' &&
      Boolean(academicsConfigStore) &&
      lastLocalAcademicsMutationMs > 0;

    // 1. Primary Source of Truth: Supabase (when configured)
    const sbRead = await readAcademicsConfigFromSupabase();
    let supabaseLoaded = false;
    if (sbRead.configured) {
      if (sbRead.found && sbRead.config) {
        const sbUpdatedMs = parseTimestampMs(sbRead.config.updatedAt);
        const localUpdatedMs = parseTimestampMs(academicsConfigStore?.updatedAt);
        const localIsNewer =
          Boolean(academicsConfigStore) &&
          localUpdatedMs > 0 &&
          (sbUpdatedMs === 0 || localUpdatedMs > sbUpdatedMs + 1000);

        if (localIsNewer && academicsConfigStore) {
          // Push newer server cache up to Supabase so all devices align immediately
          void writeAcademicsConfigToSupabase(academicsConfigStore).then((w) => {
            academicsSupabaseSyncState = {
              configured: w.configured,
              synced: w.ok,
              lastSyncedAt: w.syncedAt || academicsSupabaseSyncState.lastSyncedAt,
              error: w.ok ? undefined : w.error,
            };
          });
          storageSource = 'server_cache';
          academicsSupabaseSyncState = {
            configured: true,
            synced: true,
            lastSyncedAt: sbRead.syncedAt || academicsSupabaseSyncState.lastSyncedAt,
          };
        } else {
          // When Supabase has the newer cleared state, trust Supabase proposals directly so wiped proposals never resurrect
          const sbPropList = Array.isArray(sbRead.config.teacherProposals) ? sbRead.config.teacherProposals : [];
          const localPropList = Array.isArray(academicsConfigStore?.teacherProposals) ? academicsConfigStore.teacherProposals : [];
          const mergedProposals =
            sbPropList.length === 0 && sbUpdatedMs >= localUpdatedMs
              ? []
              : mergeTeacherProposalsArrays(localPropList, sbPropList, false);
          const mergedAssignments = mergeTeacherAssignmentsArrays(
            Array.isArray(academicsConfigStore?.teacherAssignments) ? academicsConfigStore.teacherAssignments : [],
            Array.isArray(sbRead.config.teacherAssignments) ? sbRead.config.teacherAssignments : [],
            false
          );
          academicsConfigStore = {
            ...(academicsConfigStore || {}),
            ...sbRead.config,
            teacherProposals: mergedProposals,
            teacherAssignments: mergedAssignments,
          };
          saveAcademicsConfigCache();
          storageSource = 'supabase';
          supabaseLoaded = true;
          academicsSupabaseSyncState = {
            configured: true,
            synced: true,
            lastSyncedAt: sbRead.syncedAt,
          };
        }
      } else if (sbRead.error) {
        academicsSupabaseSyncState = {
          configured: true,
          synced: false,
          error: sbRead.error,
        };
      } else if (academicsConfigStore) {
        // Supabase table exists but row is empty — auto-seed it from current server cache
        void writeAcademicsConfigToSupabase(academicsConfigStore).then((w) => {
          academicsSupabaseSyncState = {
            configured: w.configured,
            synced: w.ok,
            lastSyncedAt: w.syncedAt,
            error: w.ok ? undefined : w.error,
          };
        });
      }
    } else {
      academicsSupabaseSyncState = { configured: false, synced: false };
    }

    // 2. Only fall back to Google Sheet if Supabase did NOT serve the live config
    let sheetSynced = false;
    if (!supabaseLoaded) {
      sheetSynced =
        hasPendingBackgroundWrite || hasUnsyncedErroredWrite
          ? false
          : await syncAcademicsConfigFromGoogleSheet(force, targetUrl);
      if (sheetSynced) {
        storageSource = 'sheet';
        // Mirror freshly pulled Sheet config into Supabase once so subsequent reads are instant
        if (sbRead.configured && academicsConfigStore && !sbRead.error) {
          void writeAcademicsConfigToSupabase(academicsConfigStore).then((w) => {
            academicsSupabaseSyncState = {
              configured: w.configured,
              synced: w.ok,
              lastSyncedAt: w.syncedAt,
              error: w.ok ? undefined : w.error,
            };
          });
        }
      }
    } else {
      sheetSynced = academicsSheetSyncState.status === 'synced';
    }

    return res.json({
      success: true,
      storageSource,
      sheetSynced,
      sheetSyncState: academicsSheetSyncState,
      supabaseState: academicsSupabaseSyncState,
      config: academicsConfigStore,
    });
  });

  app.post('/api/academics-config', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (!staff || !['manager', 'teacher'].includes(staff.portalType)) {
        return res.status(403).json({ success: false, error: 'Academics अपडेट करने के लिए Staff लॉगिन आवश्यक है।' });
      }

      const targetUrl = resolveTargetAppsScriptUrl(req);
      const incoming = req.body?.config || req.body || {};
      const immediateSync = req.body?.immediateSync === true;
      const clearAllProposals = req.body?.clearAllProposals === true;
      const delAssignments = Array.isArray(req.body?.deletedAssignmentIds)
        ? req.body.deletedAssignmentIds.map((id: any) => String(id || '').trim()).filter(Boolean)
        : [];
      const delProposals = Array.isArray(req.body?.deletedProposalIds)
        ? req.body.deletedProposalIds.map((id: any) => String(id || '').trim()).filter(Boolean)
        : [];
      delAssignments.forEach((id: string) => deletedAssignmentIdsSet.add(id));
      delProposals.forEach((id: string) => deletedProposalIdsSet.add(id));

      // Cold start hydration: prefer Supabase first, fall back to Google Sheet
      if (!academicsConfigStore) {
        const sbBoot = await readAcademicsConfigFromSupabase();
        if (sbBoot.found && sbBoot.config) {
          academicsConfigStore = sbBoot.config;
        } else {
          await syncAcademicsConfigFromGoogleSheet(true, targetUrl).catch(() => false);
        }
      }

      if (clearAllProposals && Array.isArray(academicsConfigStore?.teacherProposals)) {
        academicsConfigStore.teacherProposals.forEach((p: any) => {
          const pid = String(p?.id || '').trim();
          if (pid) deletedProposalIdsSet.add(pid);
        });
      }

      const mergedProposals = clearAllProposals
        ? Array.isArray(incoming.teacherProposals)
          ? incoming.teacherProposals
          : []
        : Array.isArray(incoming.teacherProposals)
        ? mergeTeacherProposalsArrays(
            academicsConfigStore?.teacherProposals || [],
            incoming.teacherProposals,
            true
          )
        : (academicsConfigStore?.teacherProposals || []).filter((p: any) => !deletedProposalIdsSet.has(String(p?.id || '').trim()));
      const mergedAssignments = Array.isArray(incoming.teacherAssignments)
        ? mergeTeacherAssignmentsArrays(
            academicsConfigStore?.teacherAssignments || [],
            incoming.teacherAssignments,
            true
          )
        : (academicsConfigStore?.teacherAssignments || []).filter((a: any) => !deletedAssignmentIdsSet.has(String(a?.id || '').trim()));

      academicsConfigStore = {
        ...(academicsConfigStore || {}),
        ...incoming,
        disabledClassKeys: Array.isArray(incoming.disabledClassKeys)
          ? incoming.disabledClassKeys
          : academicsConfigStore?.disabledClassKeys || [],
        teacherProposals: mergedProposals,
        teacherAssignments: mergedAssignments,
        updatedAt: getLocalTimestampIST(),
      };
      lastLocalAcademicsMutationMs = Date.now();
      saveAcademicsConfigCache();

      // Primary write: save immediately to Supabase (no 50KB Sheet cell limit!)
      const sbWrite = await writeAcademicsConfigToSupabase(academicsConfigStore);
      academicsSupabaseSyncState = {
        configured: sbWrite.configured,
        synced: sbWrite.ok,
        lastSyncedAt: sbWrite.syncedAt || academicsSupabaseSyncState.lastSyncedAt,
        error: sbWrite.ok ? undefined : sbWrite.error,
      };

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'academics',
        action: 'updateAcademicsConfig',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      if (immediateSync) {
        const gasResult = await flushAcademicsToGoogleSheet(targetUrl);
        return res.json({
          success: true,
          storageSource: sbWrite.ok ? 'supabase' : 'server_cache',
          supabaseSynced: sbWrite.ok,
          supabaseError: sbWrite.ok ? undefined : sbWrite.error,
          supabaseState: academicsSupabaseSyncState,
          sheetSynced: gasResult.ok,
          sheetError: gasResult.ok ? undefined : gasResult.error,
          sheetSyncState: academicsSheetSyncState,
          config: academicsConfigStore,
        });
      }

      // Queue batched background backup write to Google Sheet so UI responds rapidly
      scheduleAcademicsBackgroundSheetSync(targetUrl, delAssignments, delProposals);
      return res.json({
        success: true,
        storageSource: sbWrite.ok ? 'supabase' : 'server_cache',
        supabaseSynced: sbWrite.ok,
        supabaseError: sbWrite.ok ? undefined : sbWrite.error,
        supabaseState: academicsSupabaseSyncState,
        sheetSynced: academicsSheetSyncState.status === 'synced',
        sheetQueued: true,
        sheetSyncState: academicsSheetSyncState,
        config: academicsConfigStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save academics config' });
    }
  });

  app.post('/api/teacher-period-proposals', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (!staff || !['manager', 'teacher'].includes(staff.portalType)) {
        return res.status(403).json({ success: false, error: 'प्रस्ताव भेजने के लिए Staff लॉगिन आवश्यक है।' });
      }

      const targetUrl = resolveTargetAppsScriptUrl(req);
      const sessionId = String(req.body?.sessionId || academicsConfigStore?.activeSessionId || '2026-27').trim();
      const teacherId = String(req.body?.teacherId || '').trim();
      const teacherName = String(req.body?.teacherName || '').trim();
      const proposalScope: 'self' | 'class_teacher' =
        req.body?.proposalScope === 'class_teacher' ? 'class_teacher' : 'self';
      const targetClassKey = String(req.body?.targetClassKey || '').trim();
      const targetSectionName = String(req.body?.targetSectionName || 'A').trim() || 'A';
      const incomingProposals = Array.isArray(req.body?.proposals) ? req.body.proposals : [];

      if (!teacherId) {
        return res.status(400).json({ success: false, error: 'teacherId is required' });
      }

      if (!academicsConfigStore || typeof academicsConfigStore !== 'object') {
        await syncAcademicsConfigFromGoogleSheet(true, targetUrl).catch(() => false);
      }
      if (!academicsConfigStore || typeof academicsConfigStore !== 'object') {
        academicsConfigStore = { activeSessionId: sessionId, teacherProposals: [], teacherAssignments: [] };
      }

      const tidLower = teacherId.toLowerCase();
      const tNameLower = teacherName.toLowerCase();
      const targetClsLower = targetClassKey.toLowerCase();
      const targetSecLower = targetSectionName.toLowerCase();
      const existingAll = Array.isArray(academicsConfigStore.teacherProposals)
        ? academicsConfigStore.teacherProposals
        : [];
      const preservedOthers = existingAll.filter((p: any) => {
        if (String(p?.sessionId || '').trim() !== sessionId) return true;
        const pScope = p?.proposalScope === 'class_teacher' ? 'class_teacher' : 'self';
        if (proposalScope === 'class_teacher') {
          if (pScope !== 'class_teacher') return true;
          const pSubId = String(p?.submittedById || '').trim().toLowerCase();
          const pClasses = Array.isArray(p?.classKeys) ? p.classKeys.map((c: any) => String(c || '').trim().toLowerCase()) : [];
          const pSec = String(p?.sectionName || 'A').trim().toLowerCase() || 'a';
          const matchesTarget = targetClsLower && pClasses.includes(targetClsLower) && pSec === targetSecLower;
          const matchesSender = pSubId && pSubId === tidLower;
          if (matchesTarget && (matchesSender || !pSubId)) return false;
          return true;
        }
        // Self-period submission: keep class_teacher proposals and other teachers' self proposals
        if (pScope === 'class_teacher') return true;
        const pTid = String(p?.teacherId || '').trim().toLowerCase();
        const pName = String(p?.teacherName || '').trim().toLowerCase();
        if (pTid === tidLower) return false;
        if (!pTid && tNameLower && pName === tNameLower) return false;
        return true;
      });

      const sanitizedIncoming = incomingProposals.map((p: any) => {
        const pid = String(p?.id || '').trim();
        if (pid) deletedProposalIdsSet.delete(pid);
        return {
          ...p,
          sessionId,
          teacherId: String(p?.teacherId || teacherId).trim(),
          teacherName: String(p?.teacherName || teacherName).trim(),
          proposalScope: p?.proposalScope === 'class_teacher' ? 'class_teacher' : proposalScope,
          submittedById: String(p?.submittedById || teacherId).trim(),
          submittedByName: String(p?.submittedByName || teacherName).trim(),
          submittedAt: String(p?.submittedAt || getLocalTimestampIST()),
        };
      });

      academicsConfigStore = {
        ...academicsConfigStore,
        teacherProposals: [...preservedOthers, ...sanitizedIncoming],
        updatedAt: getLocalTimestampIST(),
      };
      lastLocalAcademicsMutationMs = Date.now();
      saveAcademicsConfigCache();

      let gasResult = await forwardToGoogleAppsScript({
        action: 'saveTeacherPeriodProposals',
        sessionId,
        teacherId,
        teacherName,
        proposalScope,
        targetClassKey,
        targetSectionName,
        proposals: sanitizedIncoming,
        appsScriptUrl: targetUrl,
      });

      if (!gasResult.ok) {
        const fallbackRes = await forwardToGoogleAppsScript({
          action: 'saveAcademicsConfig',
          config: academicsConfigStore,
          appsScriptUrl: targetUrl,
        });
        if (fallbackRes.ok) gasResult = fallbackRes;
      }

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'academics',
        action: 'teacherProposalSubmitted',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        config: academicsConfigStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save teacher proposals' });
    }
  });

  app.post('/api/teacher-assignments/submit', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const assignmentId = String(req.body?.assignmentId || '').trim();
      const teacherId = String(req.body?.teacherId || '').trim();
      const teacherName = String(req.body?.teacherName || '').trim();
      const note = String(req.body?.note || '').trim();
      const submittedAt = String(req.body?.submittedAt || getLocalTimestampIST());
      const assignmentMeta =
        req.body?.assignmentMeta && typeof req.body.assignmentMeta === 'object'
          ? req.body.assignmentMeta
          : null;

      if (!assignmentId || (!teacherId && !teacherName)) {
        return res.status(400).json({ success: false, error: 'assignmentId and teacherId are required' });
      }

      if (!academicsConfigStore || typeof academicsConfigStore !== 'object' || Date.now() - lastAcademicsSheetSync > 5000) {
        await syncAcademicsConfigFromGoogleSheet(true, targetUrl).catch(() => false);
      }
      if (!academicsConfigStore || typeof academicsConfigStore !== 'object') {
        academicsConfigStore = { activeSessionId: '2026-27', teacherAssignments: [] };
      }

      const effectiveTeacherId = teacherId || teacherName;
      const tKey = effectiveTeacherId.toLowerCase();
      let currentList = Array.isArray(academicsConfigStore.teacherAssignments)
        ? academicsConfigStore.teacherAssignments
        : [];

      let foundAssignment = currentList.some((a: any) => String(a?.id || '') === assignmentId);
      if (!foundAssignment) {
        await syncAcademicsConfigFromGoogleSheet(true, targetUrl).catch(() => false);
        currentList = Array.isArray(academicsConfigStore.teacherAssignments)
          ? academicsConfigStore.teacherAssignments
          : [];
        foundAssignment = currentList.some((a: any) => String(a?.id || '') === assignmentId);
      }

      const submissionRecord = {
        teacherId: effectiveTeacherId,
        teacherName: teacherName || '',
        status: 'submitted',
        note: note || 'कार्य पूरा करके भेजा गया',
        submittedAt,
      };

      let nextList: any[];
      if (foundAssignment) {
        nextList = currentList.map((a: any) => {
          if (String(a?.id || '') !== assignmentId) return a;
          const prevSubs = a?.submissions && typeof a.submissions === 'object' ? a.submissions : {};
          return {
            ...a,
            submissions: {
              ...prevSubs,
              [tKey]: {
                ...(prevSubs[tKey] || {}),
                ...submissionRecord,
                teacherName: submissionRecord.teacherName || prevSubs[tKey]?.teacherName || '',
                note: note || prevSubs[tKey]?.note || 'कार्य पूरा करके भेजा गया',
              },
            },
          };
        });
      } else {
        deletedAssignmentIdsSet.delete(assignmentId);
        const restoredTask = {
          id: assignmentId,
          sessionId: String(assignmentMeta?.sessionId || academicsConfigStore?.activeSessionId || '2026-27'),
          title: String(assignmentMeta?.title || 'प्रबंधन असाइनमेंट'),
          description: String(assignmentMeta?.description || ''),
          category: String(assignmentMeta?.category || 'custom'),
          priority: assignmentMeta?.priority === 'urgent' ? 'urgent' : 'normal',
          dueDate: String(assignmentMeta?.dueDate || ''),
          dueLabel: String(assignmentMeta?.dueLabel || ''),
          targetTeacherIds: Array.isArray(assignmentMeta?.targetTeacherIds)
            ? assignmentMeta.targetTeacherIds
            : ['ALL'],
          createdBy: String(assignmentMeta?.createdBy || 'Manager'),
          createdAt: String(assignmentMeta?.createdAt || submittedAt),
          isClosed: false,
          submissions: {
            [tKey]: submissionRecord,
          },
        };
        nextList = [restoredTask, ...currentList];
      }

      academicsConfigStore = {
        ...academicsConfigStore,
        teacherAssignments: nextList,
        updatedAt: getLocalTimestampIST(),
      };
      lastLocalAcademicsMutationMs = Date.now();
      saveAcademicsConfigCache();

      let gasResult = await forwardToGoogleAppsScript({
        action: 'submitTeacherAssignment',
        assignmentId,
        teacherId: effectiveTeacherId,
        teacherName,
        note,
        submittedAt,
        assignmentMeta: assignmentMeta || nextList.find((a: any) => String(a?.id || '') === assignmentId),
        appsScriptUrl: targetUrl,
      });

      // Fallback for older Apps Script deployments (e.g. if submitTeacherAssignment returned updated: false because row didn't exist in Sheet yet)
      if (!gasResult.ok) {
        const fallbackRes = await forwardToGoogleAppsScript({
          action: 'saveAcademicsConfig',
          config: academicsConfigStore,
          appsScriptUrl: targetUrl,
        });
        if (fallbackRes.ok) {
          gasResult = fallbackRes;
        }
      }

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'academics',
        action: 'teacherAssignmentSubmitted',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        config: academicsConfigStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not submit teacher assignment' });
    }
  });

  // =========================================================================
  // FEE PROMISES & BACKGROUND WEB PUSH REMINDERS
  // =========================================================================
  const FEE_PROMISES_FILE = '/tmp/evs_fee_promises.json';
  let feePromisesStore: any[] = [];
  try {
    if (fs.existsSync(FEE_PROMISES_FILE)) {
      const rawFp = JSON.parse(fs.readFileSync(FEE_PROMISES_FILE, 'utf-8'));
      if (Array.isArray(rawFp)) feePromisesStore = rawFp;
    }
  } catch {}

  const saveFeePromisesCache = () => {
    try {
      fs.writeFileSync(FEE_PROMISES_FILE, JSON.stringify(feePromisesStore, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Could not write fee promises cache:', e);
    }
  };

  // Web Push VAPID Setup & Subscriptions Store
  const VAPID_FILE = '/tmp/evs_vapid_keys.json';
  const PUSH_SUBS_FILE = '/tmp/evs_push_subscriptions.json';
  let vapidKeys: { publicKey: string; privateKey: string } = { publicKey: '', privateKey: '' };
  let pushSubscriptionsStore: Array<{
    endpoint: string;
    subscription: any;
    role: string;
    studentId?: string;
    studentIds?: string[];
    mobile?: string;
    name?: string;
    updatedAt: string;
  }> = [];

  try {
    if (fs.existsSync(VAPID_FILE)) {
      const savedVapid = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf-8'));
      if (savedVapid?.publicKey && savedVapid?.privateKey) {
        vapidKeys = savedVapid;
      }
    }
    if (enableWebSockets) {
      const webpush = await getWebPush();
      if (!vapidKeys.publicKey || !vapidKeys.privateKey) {
        vapidKeys = webpush.generateVAPIDKeys();
        fs.writeFileSync(VAPID_FILE, JSON.stringify(vapidKeys, null, 2), 'utf-8');
      }
      webpush.setVapidDetails(
        'mailto:evspublicschool.official@gmail.com',
        vapidKeys.publicKey,
        vapidKeys.privateKey
      );
    }
  } catch (vapidErr) {
    console.warn('WebPush VAPID init note:', vapidErr);
  }

  try {
    if (fs.existsSync(PUSH_SUBS_FILE)) {
      const rawSubs = JSON.parse(fs.readFileSync(PUSH_SUBS_FILE, 'utf-8'));
      if (Array.isArray(rawSubs)) pushSubscriptionsStore = rawSubs;
    }
  } catch {}

  const savePushSubscriptionsCache = () => {
    try {
      fs.writeFileSync(PUSH_SUBS_FILE, JSON.stringify(pushSubscriptionsStore, null, 2), 'utf-8');
    } catch {}
  };

  const normalizeDigits10 = (m?: string) => {
    const d = String(m || '').replace(/\D/g, '');
    return d.length >= 10 ? d.slice(-10) : d;
  };

  async function dispatchPushToParentForPromise(promiseItem: any): Promise<number> {
    if (!vapidKeys.publicKey || !vapidKeys.privateKey || pushSubscriptionsStore.length === 0) return 0;
    const targetSid = String(promiseItem?.studentId || '').trim().toLowerCase();
    const targetMobile = normalizeDigits10(promiseItem?.parentMobile);
    const matchingSubs = pushSubscriptionsStore.filter((sub) => {
      if (sub.role !== 'parent') return false;
      const subSid = String(sub.studentId || '').trim().toLowerCase();
      const subSids = Array.isArray(sub.studentIds)
        ? sub.studentIds.map((x) => String(x || '').trim().toLowerCase())
        : [];
      const subMobile = normalizeDigits10(sub.mobile);
      return (
        (targetSid && (subSid === targetSid || subSids.includes(targetSid))) ||
        (targetMobile && subMobile === targetMobile)
      );
    });
    if (matchingSubs.length === 0) return 0;

    const amtFmt = Number(promiseItem.promisedAmount || 0).toLocaleString('en-IN');
    const dtParts = String(promiseItem.promisedDate || '').split('-');
    const dtDisplay = dtParts.length === 3 ? `${dtParts[2]}/${dtParts[1]}/${dtParts[0]}` : promiseItem.promisedDate;
    const payload = JSON.stringify({
      title: `🤝 स्कूल फीस वादा रिमाइंडर (${promiseItem.studentName})`,
      body: `आज (${dtDisplay}) आपने ₹${amtFmt} स्कूल फीस जमा करने का वादा किया था। कृपया अभी UPI से या स्कूल कार्यालय में जमा करें।`,
      tag: `fee-promise-${promiseItem.id}-${dtDisplay}`,
      url: '/',
    });

    let sentCount = 0;
    const staleEndpoints = new Set<string>();
    const webpush = await getWebPush();
    for (const entry of matchingSubs) {
      try {
        await webpush.sendNotification(entry.subscription, payload);
        sentCount++;
      } catch (err: any) {
        if (err?.statusCode === 410 || err?.statusCode === 404) {
          staleEndpoints.add(entry.endpoint);
        }
      }
    }
    if (staleEndpoints.size > 0) {
      pushSubscriptionsStore = pushSubscriptionsStore.filter((s) => !staleEndpoints.has(s.endpoint));
      savePushSubscriptionsCache();
    }
    return sentCount;
  }

  async function dispatchGatePassPushToStudent(params: {
    studentId?: string;
    parentMobile?: string;
    title: string;
    body: string;
    tag: string;
  }): Promise<number> {
    if (!vapidKeys.publicKey || !vapidKeys.privateKey || pushSubscriptionsStore.length === 0) return 0;
    const targetSid = String(params.studentId || '').trim().toLowerCase();
    const targetMobile = normalizeDigits10(params.parentMobile);
    const matchingSubs = pushSubscriptionsStore.filter((sub) => {
      if (sub.role !== 'parent') return false;
      const subSid = String(sub.studentId || '').trim().toLowerCase();
      const subSids = Array.isArray(sub.studentIds)
        ? sub.studentIds.map((x) => String(x || '').trim().toLowerCase())
        : [];
      const subMobile = normalizeDigits10(sub.mobile);
      return (
        (targetSid && (subSid === targetSid || subSids.includes(targetSid))) ||
        (targetMobile && subMobile === targetMobile)
      );
    });
    if (matchingSubs.length === 0) return 0;

    const payload = JSON.stringify({
      title: params.title,
      body: params.body,
      tag: params.tag,
      url: '/',
    });

    let sentCount = 0;
    const staleEndpoints = new Set<string>();
    const webpush = await getWebPush();
    for (const entry of matchingSubs) {
      try {
        await webpush.sendNotification(entry.subscription, payload);
        sentCount++;
      } catch (err: any) {
        if (err?.statusCode === 410 || err?.statusCode === 404) {
          staleEndpoints.add(entry.endpoint);
        }
      }
    }
    if (staleEndpoints.size > 0) {
      pushSubscriptionsStore = pushSubscriptionsStore.filter((s) => !staleEndpoints.has(s.endpoint));
      savePushSubscriptionsCache();
    }
    return sentCount;
  }

  async function runFeePromisePushReminders() {
    const todayIst = getLocalDateIST();
    let changed = false;
    for (const p of feePromisesStore) {
      if (!p || p.status !== 'Pending') continue;
      if (!p.promisedDate || p.promisedDate > todayIst) continue;
      if (p.lastRemindedDate === todayIst) continue;

      const sent = await dispatchPushToParentForPromise(p);
      if (sent > 0) {
        p.lastRemindedDate = todayIst;
        p.updatedAt = getLocalTimestampIST();
        changed = true;
      }
    }
    if (changed) {
      saveFeePromisesCache();
    }
  }

  // Run automatic Fee Promise Push Reminder check every 10 minutes (long-running server only)
  if (enableWebSockets && !process.env.VERCEL && !process.env.VERCEL_ENV) {
    setInterval(() => {
      runFeePromisePushReminders().catch(() => {});
    }, 10 * 60 * 1000);
  }

  async function syncFeePromisesFromGoogleSheet(force = false, overrideUrl?: string): Promise<boolean> {
    const now = Date.now();
    if (!force && now - lastFeePromisesSheetSync < 20000) return false;
    lastFeePromisesSheetSync = now;
    try {
      const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
      const url = attachSecretToGasUrl(`${baseUrl}?action=getFeePromises&_t=${now}`);
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(9500) });
      if (!res.ok) return false;
      const text = await res.text();
      if (!text || text.trim().startsWith('<')) return false;
      const json: any = JSON.parse(text);
      if (!json || json.status === 'error' || !Array.isArray(json.promises)) return false;

      const merged = new Map<string, any>();
      for (const item of json.promises) {
        if (item?.id) merged.set(item.id, item);
      }
      for (const localItem of feePromisesStore) {
        if (localItem?.id && !merged.has(localItem.id)) {
          merged.set(localItem.id, localItem);
        }
      }
      feePromisesStore = Array.from(merged.values()).sort((a, b) =>
        String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
      );
      saveFeePromisesCache();
      return true;
    } catch {
      return false;
    }
  }

  app.get('/api/push/vapid-public-key', (_req, res) => {
    return res.json({ success: true, publicKey: vapidKeys.publicKey || '' });
  });

  app.post('/api/push/subscribe', (req, res) => {
    try {
      const { subscription, role, studentId, studentIds, mobile, name } = req.body || {};
      if (!subscription || !subscription.endpoint) {
        return res.status(400).json({ success: false, error: 'Invalid push subscription' });
      }
      const nextEntry = {
        endpoint: String(subscription.endpoint),
        subscription,
        role: String(role || 'parent'),
        studentId: studentId ? String(studentId) : undefined,
        studentIds: Array.isArray(studentIds) ? studentIds.map(String) : undefined,
        mobile: mobile ? String(mobile) : undefined,
        name: name ? String(name) : undefined,
        updatedAt: getLocalTimestampIST(),
      };
      pushSubscriptionsStore = [
        nextEntry,
        ...pushSubscriptionsStore.filter((s) => s.endpoint !== nextEntry.endpoint),
      ].slice(0, 500);
      savePushSubscriptionsCache();

      // Immediately check if any due promise awaits this parent
      runFeePromisePushReminders().catch(() => {});

      return res.json({ success: true, count: pushSubscriptionsStore.length });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Push subscribe failed' });
    }
  });

  app.post('/api/push/test', async (req, res) => {
    try {
      const { endpoint } = req.body || {};
      const target = endpoint
        ? pushSubscriptionsStore.find((s) => s.endpoint === endpoint)
        : pushSubscriptionsStore[0];
      if (!target) {
        return res.status(404).json({ success: false, error: 'No subscribed device found' });
      }
      const webpush = await getWebPush();
      await webpush.sendNotification(
        target.subscription,
        JSON.stringify({
          title: '🔔 E.V.S. स्कूल रिमाइंडर सक्रिय',
          body: 'अब आपको फीस वादे और स्कूल नोटिस की सूचना समय पर फोन स्क्रीन पर मिलेगी!',
          tag: 'evs-push-test',
          url: '/',
        })
      );
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Test push failed' });
    }
  });

  app.get('/api/fee-promises', async (req, res) => {
    const force = req.query.fresh === '1' || req.query.refresh === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    const sheetSynced = await syncFeePromisesFromGoogleSheet(force, targetUrl);
    return res.json({
      success: true,
      sheetSynced,
      promises: feePromisesStore,
    });
  });

  app.post('/api/fee-promises', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const p = req.body?.promise || req.body || {};
      const nowIst = getLocalTimestampIST();
      const sId = String(p.studentId || '').trim();
      const record = {
        ...p,
        id: String(p.id || `PRM-${sId}-${Date.now().toString(36)}`),
        studentId: sId,
        promisedDate: String(p.promisedDate || '').slice(0, 10),
        promisedAmount: Math.max(1, Number(p.promisedAmount || 0)),
        status: p.status || 'Pending',
        createdAt: p.createdAt || nowIst,
        updatedAt: nowIst,
      };

      // Cancel older active pending promises for same student
      feePromisesStore = [
        record,
        ...feePromisesStore
          .filter((item) => item.id !== record.id)
          .map((item) =>
            sId &&
            String(item.studentId || '').toLowerCase() === sId.toLowerCase() &&
            item.status === 'Pending'
              ? { ...item, status: 'Cancelled', updatedAt: nowIst }
              : item
          ),
      ];
      saveFeePromisesCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveFeePromise',
        promise: record,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'fee_promises',
        action: 'saveFeePromise',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      // If promise is for today, fire Web Push reminder check immediately
      runFeePromisePushReminders().catch(() => {});

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        promise: record,
        promises: feePromisesStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save fee promise' });
    }
  });

  app.post('/api/fee-promises/status', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const { id, status, notes } = req.body || {};
      const nowIst = getLocalTimestampIST();
      feePromisesStore = feePromisesStore.map((p) =>
        p.id === id
          ? {
              ...p,
              status: status || 'Fulfilled',
              notes: notes !== undefined ? notes : p.notes,
              updatedAt: nowIst,
              fulfilledAt: (status || 'Fulfilled') === 'Fulfilled' ? nowIst : p.fulfilledAt,
            }
          : p
      );
      saveFeePromisesCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'updateFeePromiseStatus',
        id,
        status: status || 'Fulfilled',
        notes,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'fee_promises',
        action: 'updateFeePromiseStatus',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        promises: feePromisesStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Status update failed' });
    }
  });

  app.delete('/api/fee-promises/:id', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const id = String(req.params.id || '').trim();
      feePromisesStore = feePromisesStore.filter((p) => p.id !== id);
      saveFeePromisesCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'deleteFeePromise',
        id,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'fee_promises',
        action: 'deleteFeePromise',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        promises: feePromisesStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Delete failed' });
    }
  });

  // =========================================================================
  // STUDENT SKILL TAGS & TOPIC MASTERY NOTES (Student_Skill_Tags 2-Way Sync)
  // =========================================================================
  const STUDENT_SKILL_TAGS_FILE = '/tmp/evs_student_skill_tags.json';
  let studentSkillTagsStore: any[] = [];
  try {
    if (fs.existsSync(STUDENT_SKILL_TAGS_FILE)) {
      const rawTags = JSON.parse(fs.readFileSync(STUDENT_SKILL_TAGS_FILE, 'utf-8'));
      if (Array.isArray(rawTags)) studentSkillTagsStore = rawTags;
    }
  } catch {}

  const saveSkillTagsCache = () => {
    try {
      fs.writeFileSync(STUDENT_SKILL_TAGS_FILE, JSON.stringify(studentSkillTagsStore, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Could not write student skill tags cache:', e);
    }
  };

  async function syncStudentSkillTagsFromGoogleSheet(force = false, overrideUrl?: string): Promise<boolean> {
    const now = Date.now();
    if (!force && now - lastSkillTagsSheetSync < 20000) return false;
    lastSkillTagsSheetSync = now;
    try {
      const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
      const url = attachSecretToGasUrl(`${baseUrl}?action=getStudentSkillTags&_t=${now}`);
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(9500) });
      if (!res.ok) return false;
      const text = await res.text();
      if (!text || text.trim().startsWith('<')) return false;
      const json: any = JSON.parse(text);
      if (!json || json.status === 'error' || !Array.isArray(json.tags)) return false;

      const merged = new Map<string, any>();
      for (const item of json.tags) {
        if (item?.id) merged.set(item.id, item);
      }
      for (const localItem of studentSkillTagsStore) {
        if (localItem?.id && !merged.has(localItem.id)) {
          merged.set(localItem.id, localItem);
        }
      }
      studentSkillTagsStore = Array.from(merged.values()).sort((a, b) =>
        String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
      );
      saveSkillTagsCache();
      return true;
    } catch {
      return false;
    }
  }

  app.get('/api/student-skill-tags', async (req, res) => {
    const force = req.query.fresh === '1' || req.query.refresh === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    const sheetSynced = await syncStudentSkillTagsFromGoogleSheet(force, targetUrl);
    return res.json({
      success: true,
      sheetSynced,
      tags: studentSkillTagsStore,
    });
  });

  app.post('/api/student-skill-tags', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const t = req.body?.tag || req.body || {};
      const nowIst = getLocalTimestampIST();
      const sId = String(t.studentId || '').trim();
      const record = {
        id: String(t.id || `TAG-${sId}-${Date.now().toString(36)}`),
        studentId: sId,
        studentName: String(t.studentName || '').trim(),
        className: String(t.className || '').trim(),
        tagType: t.tagType || 'Special',
        subject: String(t.subject || 'General').trim(),
        topicOrSkill: String(t.topicOrSkill || '').trim(),
        note: String(t.note || '').trim(),
        taggedBy: String(t.taggedBy || 'Teacher').trim(),
        taggedById: String(t.taggedById || '').trim(),
        createdAt: t.createdAt || nowIst,
        updatedAt: nowIst,
      };

      studentSkillTagsStore = [
        record,
        ...studentSkillTagsStore.filter((item) => item.id !== record.id),
      ];
      saveSkillTagsCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveStudentSkillTag',
        tag: record,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'student_skill_tags',
        action: 'saveStudentSkillTag',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        tag: record,
        tags: studentSkillTagsStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save student skill tag' });
    }
  });

  app.delete('/api/student-skill-tags/:id', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const id = String(req.params.id || '').trim();
      studentSkillTagsStore = studentSkillTagsStore.filter((t) => t.id !== id);
      saveSkillTagsCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'deleteStudentSkillTag',
        id,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'student_skill_tags',
        action: 'deleteStudentSkillTag',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        tags: studentSkillTagsStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Delete failed' });
    }
  });

  // =========================================================================
  // 90-DAY FLN & CONTINUOUS STUDENT PROGRESS API ROUTES (Authenticated)
  // =========================================================================
  const FLN_PROGRESS_CACHE_FILE = '/tmp/evs_fln_progress_snapshot.json';
  type FlnProgressStore = {
    assessments: any[];
    practiceLogs: any[];
    weeklyBehaviors: any[];
    spotChecks: any[];
  };

  let flnProgressStore: FlnProgressStore = {
    assessments: [],
    practiceLogs: [],
    weeklyBehaviors: [],
    spotChecks: [],
  };

  try {
    if (fs.existsSync(FLN_PROGRESS_CACHE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(FLN_PROGRESS_CACHE_FILE, 'utf-8'));
      if (raw && typeof raw === 'object') {
        flnProgressStore = {
          assessments: Array.isArray(raw.assessments) ? raw.assessments : [],
          practiceLogs: Array.isArray(raw.practiceLogs) ? raw.practiceLogs : [],
          weeklyBehaviors: Array.isArray(raw.weeklyBehaviors) ? raw.weeklyBehaviors : [],
          spotChecks: Array.isArray(raw.spotChecks) ? raw.spotChecks : [],
        };
      }
    }
  } catch {}

  function saveFlnProgressCache() {
    try {
      fs.writeFileSync(FLN_PROGRESS_CACHE_FILE, JSON.stringify(flnProgressStore, null, 2), 'utf-8');
    } catch {}
  }

  function mergeFlnListById(incoming: any[], existing: any[]): any[] {
    const map = new Map<string, any>();
    (Array.isArray(existing) ? existing : []).forEach((item) => {
      if (item?.id) map.set(String(item.id), item);
    });
    (Array.isArray(incoming) ? incoming : []).forEach((item) => {
      if (!item?.id) return;
      const key = String(item.id);
      const prev = map.get(key);
      if (!prev || String(item.updatedAt || '') >= String(prev.updatedAt || '')) {
        map.set(key, item);
      }
    });
    return Array.from(map.values()).sort((a, b) =>
      String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
    );
  }

  let lastFlnSheetSyncAt = 0;
  async function syncFlnProgressFromGoogleSheet(force = false, overrideUrl?: string): Promise<boolean> {
    const now = Date.now();
    if (!force && now - lastFlnSheetSyncAt < 8000 && flnProgressStore.assessments.length > 0) {
      return false;
    }
    const baseUrl = overrideUrl || currentAppsScriptUrl || DEFAULT_APPS_SCRIPT_URL;
    if (!baseUrl || !baseUrl.startsWith('https://script.google.com/macros/s/')) return false;

    try {
      const resp = await fetch(attachSecretToGasUrl(`${baseUrl}?action=getFlnProgressData&_t=${now}`), {
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) return false;
      const text = await resp.text();
      if (!text || text.trim().startsWith('<')) return false;
      const parsed = JSON.parse(text);
      if (!parsed || parsed.status !== 'success' || !parsed.snapshot) return false;

      const s = parsed.snapshot;
      flnProgressStore = {
        assessments: mergeFlnListById(s.assessments || [], flnProgressStore.assessments),
        practiceLogs: mergeFlnListById(s.practiceLogs || [], flnProgressStore.practiceLogs),
        weeklyBehaviors: mergeFlnListById(s.weeklyBehaviors || [], flnProgressStore.weeklyBehaviors),
        spotChecks: mergeFlnListById(s.spotChecks || [], flnProgressStore.spotChecks),
      };
      lastFlnSheetSyncAt = now;
      saveFlnProgressCache();
      return true;
    } catch {
      return false;
    }
  }

  function broadcastFlnUpdate(action: string) {
    const broadcastMsg = JSON.stringify({
      type: 'APP_DATA_UPDATED',
      entity: 'fln_progress',
      action,
      timestamp: Date.now(),
    });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
    }
  }

  app.get('/api/fln-progress', async (req, res) => {
    const staff = verifyStaffSessionToken(req);
    const parent = verifyParentSessionToken(req);

    if (!staff && !parent) {
      return res.status(401).json({ success: false, error: 'Authentication required' });
    }
    if (staff && staff.portalType === 'driver') {
      return res.status(403).json({ success: false, error: 'Academic progress is restricted to school staff and parents' });
    }

    const force = req.query.fresh === '1' || req.query.refresh === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    const sheetSynced = await syncFlnProgressFromGoogleSheet(force, targetUrl);

    if (parent && !staff) {
      const allowedSet = new Set((parent.studentIds || []).map((id) => String(id).trim().toLowerCase()));
      const sanitizedAssessments = flnProgressStore.assessments
        .filter((a) => allowedSet.has(String(a?.studentId || '').trim().toLowerCase()))
        .map((a) => {
          const safeLevelLabel = (lvl: string) => {
            if (lvl === 'group_1_plus') return 'उत्कृष्ट विस्तार (Mastery+)';
            if (lvl === 'group_1') return 'स्वतंत्र स्तर पूर्ण';
            if (lvl === 'group_2') return 'मार्गदर्शन सहित प्रगति पर';
            if (lvl === 'group_3') return 'अतिरिक्त अभ्यास जारी है';
            return 'आकलन प्रक्रिया में';
          };
          const skillsObj = a?.skills || {};
          return {
            id: a.id,
            studentId: a.studentId,
            studentName: a.studentName,
            className: a.className,
            classGroup: a.classGroup,
            sessionId: a.sessionId,
            cycleId: a.cycleId,
            cycleLabel: a.cycleLabel,
            isBaseline: Boolean(a.isBaseline),
            assessedDate: a.assessedDate,
            updatedAt: a.updatedAt,
            positiveSkills: {
              reading: safeLevelLabel(String(skillsObj.reading || '')),
              writing: safeLevelLabel(String(skillsObj.writing || '')),
              maths: safeLevelLabel(String(skillsObj.maths || '')),
              speaking: safeLevelLabel(String(skillsObj.speaking || '')),
            },
            stretchGoals: Array.isArray(a.stretchGoals) ? a.stretchGoals : [],
          };
        });
      return res.json({
        success: true,
        sheetSynced,
        parentMode: true,
        snapshot: {
          assessments: sanitizedAssessments,
          practiceLogs: [],
          weeklyBehaviors: [],
          spotChecks: [],
        },
      });
    }

    return res.json({
      success: true,
      sheetSynced,
      snapshot: flnProgressStore,
    });
  });

  app.post('/api/fln-progress/assessments-batch', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || staff.portalType === 'driver') {
        return res.status(401).json({ success: false, error: 'Staff authentication required' });
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const rawRecords = Array.isArray(req.body?.records) ? req.body.records : [];
      if (rawRecords.length === 0 || rawRecords.length > 250) {
        return res.status(400).json({ success: false, error: 'Provide 1 to 250 assessment records' });
      }

      const isManagerUser = staff.portalType === 'manager' || staff.effectiveRole === 'admin';
      const allowBaselineOverwrite = Boolean(req.body?.allowBaselineOverwrite) && isManagerUser;
      const nowIst = getLocalTimestampIST();

      const existingById = new Map<string, any>();
      flnProgressStore.assessments.forEach((item) => {
        if (item?.id) existingById.set(String(item.id), item);
      });

      const validLevels = new Set(['not_assessed', 'group_3', 'group_2', 'group_1', 'group_1_plus']);
      const cleanLevel = (v: any) => (validLevels.has(String(v || '')) ? String(v) : 'not_assessed');

      const accepted: any[] = [];
      for (const r of rawRecords) {
        const studentId = String(r?.studentId || '').trim();
        const sessionId = String(r?.sessionId || '2026-27').trim();
        const cycleId = String(r?.cycleId || 'baseline').trim();
        if (!studentId || !sessionId || !cycleId) continue;

        const recId = String(r?.id || `FLN-${sessionId}-${cycleId}-${studentId}`).trim();
        const prev = existingById.get(recId);
        if (prev && (prev.isBaseline || prev.cycleId === 'baseline') && !allowBaselineOverwrite) {
          continue;
        }

        const record = {
          id: recId,
          studentId,
          studentName: String(r?.studentName || '').trim().slice(0, 120),
          className: String(r?.className || '').trim().slice(0, 60),
          classGroup: String(r?.classGroup || 'class_1_2').trim(),
          sessionId,
          cycleId,
          cycleLabel: String(r?.cycleLabel || cycleId).trim().slice(0, 120),
          isBaseline: cycleId === 'baseline' || Boolean(r?.isBaseline),
          subject: String(r?.subject || 'All Foundational').trim().slice(0, 80),
          skills: {
            reading: cleanLevel(r?.skills?.reading),
            writing: cleanLevel(r?.skills?.writing),
            maths: cleanLevel(r?.skills?.maths),
            speaking: cleanLevel(r?.skills?.speaking),
          },
          microGaps: Array.isArray(r?.microGaps) ? r.microGaps.map((x: any) => String(x)).slice(0, 12) : [],
          stretchGoals: Array.isArray(r?.stretchGoals) ? r.stretchGoals.map((x: any) => String(x)).slice(0, 8) : [],
          actionPlan: String(r?.actionPlan || '').trim().slice(0, 500),
          teacherNote: String(r?.teacherNote || '').trim().slice(0, 500),
          assessedBy: staff.name || String(r?.assessedBy || 'Teacher').trim(),
          assessedById: staff.userId || String(r?.assessedById || '').trim(),
          assessedByRole: staff.portalType === 'manager' ? 'Manager' : (staff.designation || 'Teacher'),
          assessedDate: String(r?.assessedDate || nowIst.slice(0, 10)).slice(0, 10),
          updatedAt: nowIst,
        };
        accepted.push(record);
      }

      if (accepted.length > 0) {
        flnProgressStore.assessments = mergeFlnListById(accepted, flnProgressStore.assessments);
        saveFlnProgressCache();
      }

      const gasResult = accepted.length > 0
        ? await forwardToGoogleAppsScript({
            action: 'saveFlnAssessmentsBatch',
            records: accepted,
            allowBaselineOverwrite,
            appsScriptUrl: targetUrl,
          })
        : { ok: true, error: undefined };

      broadcastFlnUpdate('saveFlnAssessmentsBatch');

      return res.json({
        success: true,
        savedCount: accepted.length,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        snapshot: flnProgressStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save FLN assessments' });
    }
  });

  app.post('/api/fln-progress/practice-log', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || staff.portalType === 'driver') {
        return res.status(401).json({ success: false, error: 'Staff authentication required' });
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const raw = req.body?.record || req.body || {};
      const className = String(raw.className || '').trim();
      const date = String(raw.date || '').trim().slice(0, 10);
      if (!className || !date) {
        return res.status(400).json({ success: false, error: 'Class and date required' });
      }
      const nowIst = getLocalTimestampIST();
      const sessionId = String(raw.sessionId || '2026-27').trim();
      const subject = String(raw.subject || 'All Foundational').trim().slice(0, 80);
      const record = {
        id: String(raw.id || `PRAC-${sessionId}-${date}-${className}-${subject}`).trim(),
        sessionId,
        date,
        className: className.slice(0, 60),
        subject,
        readingDone: Boolean(raw.readingDone),
        writingDone: Boolean(raw.writingDone),
        mathsDone: Boolean(raw.mathsDone),
        speakingDone: Boolean(raw.speakingDone),
        note: String(raw.note || '').trim().slice(0, 300),
        loggedBy: staff.name || 'Teacher',
        loggedById: staff.userId || '',
        updatedAt: nowIst,
      };

      flnProgressStore.practiceLogs = mergeFlnListById([record], flnProgressStore.practiceLogs);
      saveFlnProgressCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveFlnPracticeLog',
        record,
        appsScriptUrl: targetUrl,
      });
      broadcastFlnUpdate('saveFlnPracticeLog');

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        snapshot: flnProgressStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save practice log' });
    }
  });

  app.post('/api/fln-progress/weekly-behavior-batch', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || staff.portalType === 'driver') {
        return res.status(401).json({ success: false, error: 'Staff authentication required' });
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const rawRecords = Array.isArray(req.body?.records) ? req.body.records : [];
      if (rawRecords.length === 0 || rawRecords.length > 250) {
        return res.status(400).json({ success: false, error: 'Provide 1 to 250 weekly behavior records' });
      }
      const nowIst = getLocalTimestampIST();
      const validRatings = new Set(['good', 'needs_attention', 'improved']);
      const cleanRating = (v: any) => (validRatings.has(String(v || '')) ? String(v) : 'good');

      const accepted = rawRecords
        .filter((r: any) => r?.studentId && r?.weekKey)
        .map((r: any) => {
          const sessionId = String(r.sessionId || '2026-27').trim();
          const weekKey = String(r.weekKey || '').trim().slice(0, 24);
          const studentId = String(r.studentId || '').trim();
          return {
            id: String(r.id || `WBEH-${sessionId}-${weekKey}-${studentId}`).trim(),
            sessionId,
            weekKey,
            weekLabel: String(r.weekLabel || weekKey).trim().slice(0, 80),
            studentId,
            studentName: String(r.studentName || '').trim().slice(0, 120),
            className: String(r.className || '').trim().slice(0, 60),
            rulePunctual: cleanRating(r.rulePunctual),
            ruleCleanliness: cleanRating(r.ruleCleanliness),
            ruleRespect: cleanRating(r.ruleRespect),
            ruleResponsibility: cleanRating(r.ruleResponsibility),
            ruleSafety: cleanRating(r.ruleSafety),
            note: String(r.note || '').trim().slice(0, 300),
            loggedBy: staff.name || 'Teacher',
            loggedById: staff.userId || '',
            updatedAt: nowIst,
          };
        });

      if (accepted.length > 0) {
        flnProgressStore.weeklyBehaviors = mergeFlnListById(accepted, flnProgressStore.weeklyBehaviors);
        saveFlnProgressCache();
      }

      const gasResult = accepted.length > 0
        ? await forwardToGoogleAppsScript({
            action: 'saveFlnWeeklyBehaviorBatch',
            records: accepted,
            appsScriptUrl: targetUrl,
          })
        : { ok: true, error: undefined };
      broadcastFlnUpdate('saveFlnWeeklyBehaviorBatch');

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        snapshot: flnProgressStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save weekly behavior' });
    }
  });

  app.post('/api/fln-progress/spot-check', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && staff.effectiveRole !== 'admin')) {
        return res.status(403).json({ success: false, error: 'Principal / Manager access required for Spot Check' });
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const raw = req.body?.record || req.body || {};
      const className = String(raw.className || '').trim();
      const date = String(raw.date || '').trim().slice(0, 10);
      if (!className || !date) {
        return res.status(400).json({ success: false, error: 'Class and date required' });
      }
      const nowIst = getLocalTimestampIST();
      const sessionId = String(raw.sessionId || '2026-27').trim();
      const parsedDuration = Number(raw.durationMinutes);
      const durationMinutes = Number.isFinite(parsedDuration)
        ? Math.min(180, Math.max(5, Math.round(parsedDuration)))
        : 60;
      const record = {
        id: String(raw.id || `SPOT-${sessionId}-${date}-${Date.now().toString(36)}`).trim(),
        sessionId,
        date,
        className: className.slice(0, 60),
        teacherName: String(raw.teacherName || '').trim().slice(0, 120),
        durationMinutes,
        observedReadingWritingMaths: Boolean(raw.observedReadingWritingMaths),
        booklessSpotCheckSummary: String(raw.booklessSpotCheckSummary || '').trim().slice(0, 500),
        weakSkillNoted: String(raw.weakSkillNoted || '').trim().slice(0, 300),
        nextStepNote: String(raw.nextStepNote || '').trim().slice(0, 400),
        checkedBy: staff.name || 'Principal / Manager',
        checkedById: staff.userId || '',
        updatedAt: nowIst,
      };

      flnProgressStore.spotChecks = mergeFlnListById([record], flnProgressStore.spotChecks);
      saveFlnProgressCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveFlnSpotCheck',
        record,
        appsScriptUrl: targetUrl,
      });
      broadcastFlnUpdate('saveFlnSpotCheck');

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        snapshot: flnProgressStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save spot check' });
    }
  });

  const EXAM_SEATING_CACHE_FILE = '/tmp/evs_exam_seating_plan.json';
  const EXAM_SEATING_HISTORY_FILE = '/tmp/evs_exam_seating_history.json';
  let examSeatingStore: {
    rows: any[];
    roomMeta: Record<string, any>;
    draftConfig: any | null;
    approvedConfig: any | null;
    roomDispatches: Record<string, any>;
    updatedAt: string;
  } = {
    rows: [],
    roomMeta: {},
    draftConfig: null,
    approvedConfig: null,
    roomDispatches: {},
    updatedAt: '',
  };
  try {
    if (fs.existsSync(EXAM_SEATING_CACHE_FILE)) {
      const rawSeat = JSON.parse(fs.readFileSync(EXAM_SEATING_CACHE_FILE, 'utf-8'));
      if (rawSeat && typeof rawSeat === 'object') {
        examSeatingStore = {
          rows: Array.isArray(rawSeat.rows) ? rawSeat.rows : [],
          roomMeta: rawSeat.roomMeta && typeof rawSeat.roomMeta === 'object' ? rawSeat.roomMeta : {},
          draftConfig: rawSeat.draftConfig && typeof rawSeat.draftConfig === 'object' ? rawSeat.draftConfig : null,
          approvedConfig: rawSeat.approvedConfig && typeof rawSeat.approvedConfig === 'object' ? rawSeat.approvedConfig : null,
          roomDispatches: rawSeat.roomDispatches && typeof rawSeat.roomDispatches === 'object' ? rawSeat.roomDispatches : {},
          updatedAt: String(rawSeat.updatedAt || ''),
        };
      }
    }
  } catch {}

  let examSeatingHistoryStore: any[] = [];
  try {
    if (fs.existsSync(EXAM_SEATING_HISTORY_FILE)) {
      const rawHist = JSON.parse(fs.readFileSync(EXAM_SEATING_HISTORY_FILE, 'utf-8'));
      if (Array.isArray(rawHist)) {
        examSeatingHistoryStore = rawHist;
      }
    }
  } catch {}

  const persistExamSeatingStore = () => {
    try {
      fs.writeFileSync(EXAM_SEATING_CACHE_FILE, JSON.stringify(examSeatingStore, null, 2), 'utf-8');
    } catch {}
  };

  const persistExamSeatingHistoryStore = () => {
    try {
      fs.writeFileSync(
        EXAM_SEATING_HISTORY_FILE,
        JSON.stringify(examSeatingHistoryStore.slice(0, 120), null, 2),
        'utf-8'
      );
    } catch {}
  };

  const buildServerHistoryEntriesFromRows = (rows: any[], fallbackDate?: string, fallbackShift?: string) => {
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const grouped = new Map<string, any[]>();
    const defaultDate = String(fallbackDate || getLocalTimestampIST().slice(0, 10)).slice(0, 10);
    for (const r of rows) {
      if (!r || (!r.studentId && !r.studentName && !r.roomNo)) continue;
      const examDate = String(r.examDate || defaultDate).trim().slice(0, 10);
      const examShift = String(r.examShift !== undefined ? r.examShift : fallbackShift || '').trim();
      const archiveKey =
        String(r.archiveKey || '').trim() ||
        (examShift ? `${examDate}::${examShift.toUpperCase()}` : `${examDate}::MAIN`);
      const arr = grouped.get(archiveKey) || [];
      arr.push({
        ...r,
        archiveKey,
        examDate,
        examShift,
        updatedAt: String(r.updatedAt || getLocalTimestampIST()),
      });
      grouped.set(archiveKey, arr);
    }

    const normalizeRoomStatus = (raw: any) => {
      const s = String(raw || '').trim().toLowerCase();
      if (s === 'sent to room' || s === 'sent' || s === 'seated' || s === 'present' || s === 'dispatched') {
        return 'Sent to Room';
      }
      if (s === 'absent') return 'Absent';
      return 'Pending';
    };

    const entries: any[] = [];
    for (const [archiveKey, grpRows] of grouped.entries()) {
      const first = grpRows[0];
      const roomMap = new Map<string, any>();
      for (const r of grpRows) {
        const rKey = String(r.slotKey || r.roomNo || 'Room');
        let rm = roomMap.get(rKey);
        if (!rm) {
          rm = {
            slotKey: r.slotKey || rKey,
            roomNumber: r.roomNo || rKey,
            invigilator: r.invigilator || '',
            invigilatorId: r.invigilatorId || '',
            totalStudents: 0,
            sentCount: 0,
            absentCount: 0,
            pendingCount: 0,
            dispatchedAt: '',
            dispatchedBy: '',
            benchesSet: new Set<number>(),
            classCounts: new Map<string, number>(),
          };
          roomMap.set(rKey, rm);
        }
        if (!rm.invigilator && r.invigilator) rm.invigilator = r.invigilator;
        if (!rm.invigilatorId && r.invigilatorId) rm.invigilatorId = r.invigilatorId;
        rm.totalStudents++;
        const st = normalizeRoomStatus(r.roomCheckInStatus);
        if (st === 'Sent to Room') rm.sentCount++;
        else if (st === 'Absent') rm.absentCount++;
        else rm.pendingCount++;
        if (r.checkedInAt && (!rm.dispatchedAt || String(r.checkedInAt) > rm.dispatchedAt)) {
          rm.dispatchedAt = String(r.checkedInAt);
        }
        if (r.checkedInBy && !rm.dispatchedBy) rm.dispatchedBy = String(r.checkedInBy);
        if (r.benchNo) rm.benchesSet.add(Number(r.benchNo));
        const cls = String(r.className || 'Class');
        rm.classCounts.set(cls, (rm.classCounts.get(cls) || 0) + 1);
      }
      const roomsSummary = Array.from(roomMap.values()).map((rm) => {
        const disp =
          examSeatingStore.roomDispatches?.[`${archiveKey}::${rm.slotKey}`] ||
          examSeatingStore.roomDispatches?.[`${archiveKey}::${rm.roomNumber}`];
        return {
          slotKey: rm.slotKey,
          roomNumber: rm.roomNumber,
          invigilator: rm.invigilator,
          invigilatorId: rm.invigilatorId || disp?.invigilatorId || undefined,
          totalStudents: rm.totalStudents,
          benchesCount: rm.benchesSet.size || 1,
          sentCount: rm.sentCount,
          absentCount: rm.absentCount,
          pendingCount: rm.pendingCount,
          dispatchedAt: rm.dispatchedAt || disp?.dispatchedAt || undefined,
          dispatchedBy: rm.dispatchedBy || disp?.dispatchedBy || undefined,
          roomNote: disp?.note || undefined,
          classBreakdown: Array.from(rm.classCounts.entries()).map(([classLabel, count]) => ({
            classLabel,
            count,
          })),
        };
      });
      entries.push({
        archiveKey,
        examDate: first.examDate,
        examShift: first.examShift || '',
        examType: first.examType || 'Exam',
        session: first.session || '2026-27',
        confirmedBy: first.confirmedBy || 'Manager',
        savedAt: first.updatedAt || getLocalTimestampIST(),
        totalStudents: grpRows.length,
        totalBenches: roomsSummary.reduce((s, r) => s + r.benchesCount, 0),
        roomsSummary,
        rows: grpRows,
      });
    }
    return entries;
  };

  const mergeServerHistoryLists = (primary: any[], secondary: any[]) => {
    const byKey = new Map<string, any>();
    for (const item of secondary) {
      if (item?.archiveKey) byKey.set(item.archiveKey, item);
    }
    for (const item of primary) {
      if (item?.archiveKey) byKey.set(item.archiveKey, item);
    }
    return Array.from(byKey.values()).sort((a, b) => {
      const dCmp = String(b.examDate || '').localeCompare(String(a.examDate || ''));
      if (dCmp !== 0) return dCmp;
      return String(b.savedAt || '').localeCompare(String(a.savedAt || ''));
    });
  };

  app.get('/api/exam-seating-plan', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      let sheetSynced = false;
      try {
        const gasRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getExamSeatingPlan&_t=${Date.now()}`), {
          redirect: 'follow',
          signal: AbortSignal.timeout(8000),
        });
        if (gasRes.ok) {
          const text = await gasRes.text();
          if (text && !text.trim().startsWith('<')) {
            const parsed: any = JSON.parse(text);
            if (parsed?.status === 'success') {
              sheetSynced = true;
              let changed = false;
              if (Array.isArray(parsed.rows) && parsed.rows.length > 0) {
                examSeatingStore.rows = parsed.rows;
                changed = true;
              }
              if (parsed.roomMeta && typeof parsed.roomMeta === 'object' && Object.keys(parsed.roomMeta).length > 0) {
                examSeatingStore.roomMeta = parsed.roomMeta;
                changed = true;
              }
              if (parsed.draftConfig && typeof parsed.draftConfig === 'object' && Array.isArray(parsed.draftConfig.rooms)) {
                examSeatingStore.draftConfig = parsed.draftConfig;
                changed = true;
              }
              if (parsed.approvedConfig && typeof parsed.approvedConfig === 'object' && Array.isArray(parsed.approvedConfig.rooms)) {
                examSeatingStore.approvedConfig = parsed.approvedConfig;
                changed = true;
              }
              if (parsed.roomDispatches && typeof parsed.roomDispatches === 'object' && Object.keys(parsed.roomDispatches).length > 0) {
                examSeatingStore.roomDispatches = {
                  ...(examSeatingStore.roomDispatches || {}),
                  ...parsed.roomDispatches,
                };
                changed = true;
              }
              if (changed) {
                examSeatingStore.updatedAt = getLocalTimestampIST();
                persistExamSeatingStore();
              }
            }
          }
        }
      } catch {}
      return res.json({ success: true, sheetSynced, ...examSeatingStore });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not load seating plan' });
    }
  });

  app.get('/api/exam-seating-history', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      let sheetSynced = false;
      try {
        const gasRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getExamSeatingHistory&_t=${Date.now()}`), {
          redirect: 'follow',
          signal: AbortSignal.timeout(9000),
        });
        if (gasRes.ok) {
          const text = await gasRes.text();
          if (text && !text.trim().startsWith('<')) {
            const parsed: any = JSON.parse(text);
            if (parsed?.status === 'success') {
              sheetSynced = true;
              const sheetEntries = Array.isArray(parsed.entries)
                ? parsed.entries
                : Array.isArray(parsed.rows)
                ? buildServerHistoryEntriesFromRows(parsed.rows)
                : [];
              if (sheetEntries.length > 0) {
                examSeatingHistoryStore = mergeServerHistoryLists(sheetEntries, examSeatingHistoryStore);
                persistExamSeatingHistoryStore();
              }
            }
          }
        }
      } catch {}

      return res.json({
        success: true,
        sheetSynced,
        entries: examSeatingHistoryStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not load seating history' });
    }
  });

  app.delete('/api/exam-seating-history/:archiveKey', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const archiveKey = decodeURIComponent(String(req.params.archiveKey || req.body?.archiveKey || '')).trim();
      if (!archiveKey) {
        return res.status(400).json({ success: false, error: 'Missing archiveKey' });
      }
      examSeatingHistoryStore = examSeatingHistoryStore.filter((e) => e?.archiveKey !== archiveKey);
      persistExamSeatingHistoryStore();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'deleteExamSeatingHistory',
        archiveKey,
        appsScriptUrl: targetUrl,
      });

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        entries: examSeatingHistoryStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not delete seating history entry' });
    }
  });

  app.post('/api/exam-seating-plan/draft', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const draftConfig = req.body?.draftConfig && typeof req.body.draftConfig === 'object' ? req.body.draftConfig : null;
      if (!draftConfig || !Array.isArray(draftConfig.rooms)) {
        return res.status(400).json({ success: false, error: 'Invalid seating draft configuration' });
      }
      examSeatingStore.draftConfig = draftConfig;
      examSeatingStore.updatedAt = getLocalTimestampIST();
      persistExamSeatingStore();

      const seatingBroadcast = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'exam_seating_plan',
        action: 'draft_submitted',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(seatingBroadcast);
      }

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveExamSeatingDraft',
        draftConfig,
        appsScriptUrl: targetUrl,
      });

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        ...examSeatingStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save seating draft' });
    }
  });

  app.post('/api/exam-seating-plan', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      const roomMeta = req.body?.roomMeta && typeof req.body.roomMeta === 'object' ? req.body.roomMeta : {};
      const approvedConfig =
        req.body?.approvedConfig && typeof req.body.approvedConfig === 'object' ? req.body.approvedConfig : null;
      const examDate = String(req.body?.examDate || approvedConfig?.examDate || getLocalTimestampIST().slice(0, 10)).slice(0, 10);
      const examShift = String(req.body?.examShift !== undefined ? req.body.examShift : approvedConfig?.examShift || '').trim();

      // Preserve any existing teacher morning room dispatch statuses on matching archiveKey+slotKey+studentId
      const existingDispatches = examSeatingStore.roomDispatches || {};
      const rows = rawRows.map((r: any) => {
        const rDate = String(r?.examDate || examDate).slice(0, 10);
        const rShift = String(r?.examShift !== undefined ? r.examShift : examShift).trim();
        const rArchive = String(r?.archiveKey || '').trim() || (rShift ? `${rDate}::${rShift.toUpperCase()}` : `${rDate}::MAIN`);
        const disp =
          existingDispatches[`${rArchive}::${r?.slotKey}`] ||
          existingDispatches[`${rArchive}::${r?.roomNo}`];
        const stStatus = disp?.studentStatuses?.[String(r?.studentId || '').trim()];
        if (stStatus && (!r?.roomCheckInStatus || r.roomCheckInStatus === 'Pending')) {
          return {
            ...r,
            roomCheckInStatus: stStatus.status || r.roomCheckInStatus || 'Pending',
            checkedInAt: stStatus.checkedInAt || disp?.dispatchedAt || r.checkedInAt || '',
            checkedInBy: stStatus.checkedInBy || disp?.dispatchedBy || r.checkedInBy || '',
          };
        }
        return r;
      });

      examSeatingStore = {
        rows,
        roomMeta,
        draftConfig: approvedConfig || examSeatingStore.draftConfig,
        approvedConfig: approvedConfig || examSeatingStore.approvedConfig,
        roomDispatches: existingDispatches,
        updatedAt: getLocalTimestampIST(),
      };
      persistExamSeatingStore();

      const newHistoryEntries = buildServerHistoryEntriesFromRows(rows, examDate, examShift);
      if (newHistoryEntries.length > 0) {
        examSeatingHistoryStore = mergeServerHistoryLists(newHistoryEntries, examSeatingHistoryStore);
        persistExamSeatingHistoryStore();
      }

      const seatingBroadcast = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'exam_seating_plan',
        action: 'approved',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(seatingBroadcast);
      }

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveExamSeatingPlan',
        rows,
        examDate,
        examShift,
        approvedConfig,
        appsScriptUrl: targetUrl,
      });

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        savedCount: rows.length,
        historyCount: examSeatingHistoryStore.length,
        ...examSeatingStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save seating plan' });
    }
  });

  app.post('/api/exam-seating-room-dispatch', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const dispatch = req.body?.dispatch && typeof req.body.dispatch === 'object' ? req.body.dispatch : null;
      const roomRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (!dispatch || !dispatch.archiveKey || !dispatch.slotKey || roomRows.length === 0) {
        return res.status(400).json({ success: false, error: 'Missing room dispatch data or student rows' });
      }

      const archiveKey = String(dispatch.archiveKey).trim();
      const slotKey = String(dispatch.slotKey).trim();
      const roomNo = String(dispatch.roomNumber || slotKey).trim();
      const examDate = String(dispatch.examDate || getLocalTimestampIST().slice(0, 10)).slice(0, 10);
      const examShift = String(dispatch.examShift || '').trim();
      const dispatchKey = `${archiveKey}::${slotKey}`;

      examSeatingStore.roomDispatches = {
        ...(examSeatingStore.roomDispatches || {}),
        [dispatchKey]: dispatch,
      };

      // Update active examSeatingStore.rows for this room (merge if rows exist, or seed with roomRows)
      const currentRows = Array.isArray(examSeatingStore.rows) ? examSeatingStore.rows : [];
      const currentArchiveKey =
        currentRows[0]?.archiveKey ||
        (examSeatingStore.approvedConfig?.examDate
          ? `${String(examSeatingStore.approvedConfig.examDate).slice(0, 10)}::${
              String(examSeatingStore.approvedConfig.examShift || '').trim().toUpperCase() || 'MAIN'
            }`
          : archiveKey);

      if (currentRows.length === 0 || currentArchiveKey === archiveKey) {
        const otherCurrentRows = currentRows.filter(
          (r: any) => String(r?.slotKey || '') !== slotKey && String(r?.roomNo || '') !== roomNo
        );
        examSeatingStore.rows = [...otherCurrentRows, ...roomRows];
      }
      examSeatingStore.updatedAt = getLocalTimestampIST();
      persistExamSeatingStore();

      // Update or create matching archive entry in examSeatingHistoryStore
      const existingHist = examSeatingHistoryStore.find((e) => e?.archiveKey === archiveKey);
      const otherHistRows = Array.isArray(existingHist?.rows)
        ? existingHist.rows.filter(
            (r: any) => String(r?.slotKey || '') !== slotKey && String(r?.roomNo || '') !== roomNo
          )
        : [];
      const combinedHistRows = [...otherHistRows, ...roomRows];
      const rebuiltEntries = buildServerHistoryEntriesFromRows(combinedHistRows, examDate, examShift);
      if (rebuiltEntries.length > 0) {
        examSeatingHistoryStore = mergeServerHistoryLists(rebuiltEntries, examSeatingHistoryStore);
        persistExamSeatingHistoryStore();
      }

      const seatingBroadcast = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'exam_seating_plan',
        action: 'room_dispatched',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(seatingBroadcast);
      }

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveExamSeatingRoomDispatch',
        dispatch,
        rows: roomRows,
        appsScriptUrl: targetUrl,
      });

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        dispatch,
        historyCount: examSeatingHistoryStore.length,
        ...examSeatingStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Could not save room dispatch' });
    }
  });

  app.get('/api/fee-waivers', async (req, res) => {
    if (isSupabasePrimaryEnabled()) {
      const sbRes = await readPhase1TableRowsFromSupabase('fee_waivers', 6000);
      if (sbRes.ok && sbRes.rows.length > 0) {
        const waiversMap: Record<string, { isFree: boolean; reason: string; monthlyDiscount?: number; updatedAt: number }> = {};
        for (const r of sbRes.rows) {
          const sid = String(r?.Student_ID || r?.student_id || '').trim().toLowerCase();
          if (!sid) continue;
          waiversMap[sid] = {
            isFree: r?.Is_Free === true || String(r?.Is_Free || '').toLowerCase() === 'true' || String(r?.Is_Free || '').toLowerCase() === 'yes',
            reason: String(r?.Reason || r?.reason || ''),
            monthlyDiscount: Math.max(0, Math.round(Number(r?.Monthly_Discount ?? r?.monthlyDiscount ?? 0) || 0)),
            updatedAt: Number(r?.Updated_TS ?? r?.updatedAt ?? 0) || Date.now(),
          };
        }
        feeWaiversStore = { ...feeWaiversStore, ...waiversMap };
        return res.json({ success: true, source: 'supabase', sheetSynced: true, waivers: feeWaiversStore });
      }
    }
    const force = req.query.fresh === '1' || req.query.refresh === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    const sheetSynced = await syncFeeWaiversFromGoogleSheet(force, targetUrl);
    return res.json({
      success: true,
      source: 'sheet',
      sheetSynced,
      waivers: feeWaiversStore,
    });
  });

  app.post('/api/fee-waivers', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const body = req.body || {};
      let changed = false;
      const entriesToForward: Record<string, { isFree: boolean; reason: string; monthlyDiscount?: number; updatedAt: number }> = {};

      if (body.entries && typeof body.entries === 'object') {
        for (const [rawId, val] of Object.entries(body.entries)) {
          const sId = String(rawId || '').trim().toLowerCase();
          if (!sId || !val || typeof val !== 'object') continue;
          const v: any = val;
          const incomingTs = Number(v.updatedAt) || Date.now();
          const entry = {
            isFree: Boolean(v.isFree),
            reason: String(v.reason || ''),
            monthlyDiscount: Math.max(0, Math.round(Number(v.monthlyDiscount) || 0)),
            updatedAt: incomingTs,
          };
          entriesToForward[sId] = entry;
          const existing = feeWaiversStore[sId];
          if (!existing || incomingTs >= (Number(existing.updatedAt) || 0)) {
            feeWaiversStore[sId] = entry;
            changed = true;
          }
        }
      } else if (body.studentId) {
        const sId = String(body.studentId).trim().toLowerCase();
        const incomingTs = Number(body.updatedAt) || Date.now();
        const entry = {
          isFree: Boolean(body.isFree),
          reason: String(body.reason || ''),
          monthlyDiscount: Math.max(0, Math.round(Number(body.monthlyDiscount) || 0)),
          updatedAt: incomingTs,
        };
        feeWaiversStore[sId] = entry;
        entriesToForward[sId] = entry;
        changed = true;
      } else if (body.forceSyncAll) {
        for (const [k, v] of Object.entries(feeWaiversStore)) {
          entriesToForward[k] = v;
        }
      }

      if (changed) {
        saveFeeWaiversCache();
        const broadcastMsg = JSON.stringify({
          type: 'APP_DATA_UPDATED',
          entity: 'fee_waivers',
          action: 'update',
          timestamp: Date.now(),
        });
        for (const client of clients) {
          if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
        }
      }

      const forwardKeys = Object.keys(entriesToForward);
      if (isSupabasePrimaryEnabled() && forwardKeys.length > 0) {
        const sbRes = await writePhaseAPrimaryToSupabase('saveFeeWaiversBatch', { entries: entriesToForward });
        if (sbRes.ok) invalidateServerSheetCache('fee_waivers');
      }

      let gasResult: { ok: boolean; error?: string } = { ok: false };
      if (forwardKeys.length === 1) {
        const onlyId = forwardKeys[0];
        const e = entriesToForward[onlyId];
        gasResult = await forwardToGoogleAppsScript({
          action: 'saveFeeWaiver',
          studentId: onlyId,
          isFree: e.isFree,
          reason: e.reason,
          monthlyDiscount: e.monthlyDiscount || 0,
          updatedAt: e.updatedAt,
          appsScriptUrl: targetUrl,
        });
      } else if (forwardKeys.length > 1) {
        gasResult = await forwardToGoogleAppsScript({
          action: 'saveFeeWaiversBatch',
          entries: entriesToForward,
          appsScriptUrl: targetUrl,
        });
      } else if (body.forceSyncAll) {
        gasResult = { ok: true };
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        waivers: feeWaiversStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to save fee waivers' });
    }
  });

  // =========================================================================
  // AI SMART PARENT REVIEW WRITER (/api/ai-parent-review-draft) via Gemini 4
  // =========================================================================
  app.post('/api/ai-parent-review-draft', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        success: false,
        error: 'Gemini API key उपलब्ध नहीं है। कृपया Settings > Secrets में GEMINI_API_KEY सेट करें।',
      });
    }

    try {
      const {
        studentName = '',
        className = '',
        parentName = '',
        language = 'hi',
        overallRating = 5,
        satisfactionPct = 100,
        surveyResponses = [],
      } = req.body || {};

      const cleanResponses = Array.isArray(surveyResponses) ? surveyResponses : [];
      if (cleanResponses.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'AI रिव्यू बनाने के लिए कम से कम एक सवाल का जवाब चुनें।',
        });
      }

      const summaryLines = cleanResponses
        .map((q: any, idx: number) => {
          const ansText = q.yesNo === 'yes' ? 'हाँ (Yes)' : q.yesNo === 'no' ? 'नहीं (No)' : 'चयनित नहीं';
          return `${idx + 1}. ${q.question || q.topic}: जवाब=${ansText}, संतुष्टि=${Number(q.stars || 5)}/5 स्टार`;
        })
        .join('\n');

      const langDirective =
        language === 'en'
          ? 'Write strictly in natural, warm, heartfelt Indian English (first-person parent voice). No Hindi words.'
          : language === 'hinglish'
          ? 'Write in natural modern Hinglish (spoken conversational Roman script mixing English & simple Hindi words smoothly, e.g., "Bacche ki padhai aur teachers ka behaviour bahut accha hai...").'
          : 'शुद्ध, सहज व दिल से निकले देवनागरी हिंदी वाक्यों में लिखें (जैसे आम समझदार अभिभावक अपने बच्चे के स्कूल के बारे में गर्व व विश्वास से लिखते हैं)।';

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const callGemini = () =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Parent Survey Inputs:
- Student Name: ${studentName || 'हमारा बच्चा'}
- Class: ${className || 'विद्यालय'}
- Parent Name: ${parentName || 'अभिभावक'}
- Overall Star Rating: ${overallRating}/5 (${satisfactionPct}% satisfaction)
- Question-by-Question Yes/No & Star Ratings:
${summaryLines}

Write an authentic 2 to 3 sentence parent review reflecting ONLY the exact strengths and any constructive feedback indicated above. Output ONLY the review paragraph text without quotes, headings, bullet points, or emojis.`,
          config: {
            systemInstruction: `You are an expert parent-voice review drafting assistant for E.V.S. Public School (Chilkana Sultanpur, Saharanpur). Write sincere, human, specific 2-3 sentence testimonials strictly reflecting the parent's Yes/No answers and star ratings. Respect the parent's honesty: highlight topics rated 4-5 stars / Yes, and if any topic got "No" or <=2 stars, mention it politely as an area of expectation without exaggerating praise. ${langDirective}`,
          },
        });

      let response;
      try {
        response = await callGemini();
      } catch (firstErr: any) {
        const firstStatus = Number(firstErr?.status || firstErr?.code) || 0;
        const firstMsg = String(firstErr?.message || '');
        if (firstStatus === 503 || firstMsg.includes('"code":503') || firstMsg.includes('UNAVAILABLE')) {
          await new Promise((r) => setTimeout(r, 1200));
          response = await callGemini();
        } else {
          throw firstErr;
        }
      }

      const draft = response.text?.trim();
      if (!draft) {
        return res.status(502).json({
          success: false,
          error: 'AI ने खाली उत्तर लौटाया। कृपया पुनः प्रयास करें।',
        });
      }

      return res.json({ success: true, draft });
    } catch (err: any) {
      console.error('[AI Parent Review Draft Error]', err);
      const rawMsg = String(err?.message || 'AI review generation failed');
      const status =
        Number(err?.status || err?.code) ||
        (rawMsg.includes('"code":503') || rawMsg.includes('UNAVAILABLE')
          ? 503
          : rawMsg.includes('"code":429') || rawMsg.includes('RESOURCE_EXHAUSTED')
          ? 429
          : 500);
      const friendly =
        status === 403 || rawMsg.includes('PERMISSION_DENIED') || rawMsg.includes('API_KEY_INVALID')
          ? 'Gemini API Key अमान्य या अनधिकृत है। कृपया Settings > Secrets में API Key जांचें।'
          : status === 429 || rawMsg.includes('RESOURCE_EXHAUSTED')
          ? 'AI कोटा अभी व्यस्त है। कृपया कुछ सेकंड बाद पुनः प्रयास करें।'
          : status === 503 || rawMsg.includes('UNAVAILABLE') || rawMsg.includes('high demand')
          ? 'AI सर्वर पर अभी अधिक ट्रैफ़िक है। कृपया 5–10 सेकंड बाद "AI से पुनः लिखवाएं" दबाएं या नीचे स्वयं लिखें।'
          : rawMsg;
      return res.status(status >= 400 && status < 600 ? status : 500).json({
        success: false,
        error: friendly,
      });
    }
  });

  // =========================================================================
  // PARENT REVIEWS & MARKETING TESTIMONIALS (/api/parent-reviews)
  // =========================================================================
  app.get('/api/parent-reviews', async (req, res) => {
    const force = req.query.fresh === '1' || req.query.refresh === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    const sheetSynced = await syncParentReviewsFromGoogleSheet(force, targetUrl);
    return res.json({
      success: true,
      sheetSynced,
      reviews: parentReviewsStore,
    });
  });

  app.post('/api/parent-reviews', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const body = req.body || {};
      const incoming = body.review || body;
      const nowIso = getLocalTimestampIST();
      const reviewId = String(incoming.id || `REV-${Date.now()}`).trim();
      const existingIdx = parentReviewsStore.findIndex(
        (r) => String(r.id || '').trim().toLowerCase() === reviewId.toLowerCase()
      );
      const existing = existingIdx >= 0 ? parentReviewsStore[existingIdx] : null;

      const savedReview = {
        id: reviewId,
        studentId: String(incoming.studentId ?? existing?.studentId ?? '').trim(),
        studentName: String(incoming.studentName ?? existing?.studentName ?? '').trim(),
        className: String(incoming.className ?? existing?.className ?? '').trim(),
        parentName: String(incoming.parentName ?? existing?.parentName ?? '').trim(),
        fatherName: String(incoming.fatherName ?? existing?.fatherName ?? '').trim(),
        parentMobile: String(incoming.parentMobile ?? existing?.parentMobile ?? '').trim(),
        rating: Math.min(5, Math.max(1, Number(incoming.rating ?? existing?.rating ?? 5))),
        category: String(incoming.category ?? existing?.category ?? 'संपूर्ण अनुभव').trim(),
        reviewText: String(incoming.reviewText ?? existing?.reviewText ?? '').trim(),
        photoUrl: String(incoming.photoUrl !== undefined ? incoming.photoUrl : existing?.photoUrl || ''),
        marketingConsent:
          incoming.marketingConsent !== undefined
            ? Boolean(incoming.marketingConsent)
            : Boolean(existing?.marketingConsent),
        status:
          incoming.status === 'approved' || incoming.status === 'hidden' || incoming.status === 'pending'
            ? incoming.status
            : existing?.status || 'pending',
        featured:
          incoming.featured !== undefined ? Boolean(incoming.featured) : Boolean(existing?.featured),
        source: String(incoming.source ?? existing?.source ?? 'parent_portal'),
        createdAt: String(incoming.createdAt || existing?.createdAt || nowIso),
        updatedAt: nowIso,
        surveyAnswers: Array.isArray(incoming.surveyAnswers)
          ? incoming.surveyAnswers
          : Array.isArray(existing?.surveyAnswers)
          ? existing.surveyAnswers
          : [],
        yesCount:
          incoming.yesCount !== undefined ? Number(incoming.yesCount) : existing?.yesCount,
        totalQuestions:
          incoming.totalQuestions !== undefined
            ? Number(incoming.totalQuestions)
            : existing?.totalQuestions,
        satisfactionPct:
          incoming.satisfactionPct !== undefined
            ? Number(incoming.satisfactionPct)
            : existing?.satisfactionPct,
        _sheetSynced: false,
      };

      if (!savedReview.reviewText) {
        return res.status(400).json({ success: false, error: 'Review text is required' });
      }

      if (existingIdx >= 0) {
        parentReviewsStore[existingIdx] = savedReview;
      } else {
        parentReviewsStore.unshift(savedReview);
      }
      saveParentReviewsCache();

      const isStatusOnlyUpdate = Boolean(existing && body.statusOnly);
      const gasResult = await forwardToGoogleAppsScript(
        isStatusOnlyUpdate
          ? {
              action: 'updateParentReviewStatus',
              reviewId: savedReview.id,
              status: savedReview.status,
              featured: savedReview.featured,
              marketingConsent: savedReview.marketingConsent,
              appsScriptUrl: targetUrl,
            }
          : {
              action: 'saveParentReview',
              review: savedReview,
              appsScriptUrl: targetUrl,
            }
      );

      if (gasResult.ok) {
        const idx = parentReviewsStore.findIndex((r) => r.id === savedReview.id);
        if (idx >= 0) {
          parentReviewsStore[idx]._sheetSynced = true;
          saveParentReviewsCache();
        }
      }

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'parent_reviews',
        action: existing ? 'update' : 'create',
        details: { reviewId: savedReview.id },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        sheetError: gasResult.ok ? undefined : gasResult.error,
        review: savedReview,
        reviews: parentReviewsStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to save parent review' });
    }
  });

  app.delete('/api/parent-reviews/:id', async (req, res) => {
    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const reviewId = String(req.params.id || '').trim();
      if (!reviewId) {
        return res.status(400).json({ success: false, error: 'Review ID required' });
      }
      parentReviewsStore = parentReviewsStore.filter(
        (r) => String(r.id || '').trim().toLowerCase() !== reviewId.toLowerCase()
      );
      saveParentReviewsCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'deleteParentReview',
        reviewId,
        id: reviewId,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'parent_reviews',
        action: 'delete',
        details: { reviewId },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        reviews: parentReviewsStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to delete parent review' });
    }
  });

  // =========================================================================
  // SERVER-SIDE CACHED PRIVATE SHEET PROXY & AUTHENTICATION SYSTEM
  // =========================================================================
  interface CachedSheetPayload {
    fetchedAt: number;
    rows: any[];
    source: 'supabase' | 'apps_script' | 'gviz';
  }
  const serverSheetCache = new Map<string, CachedSheetPayload>();
  function invalidateServerSheetCache(key?: string) {
    if (!key) {
      serverSheetCache.clear();
    } else {
      serverSheetCache.delete(key);
    }
  }

  function parseRawMatrixToObjects(matrix: any[][]): Record<string, any>[] {
    if (!Array.isArray(matrix) || matrix.length < 2) return [];
    const headers = (matrix[0] || []).map((h, i) => String(h ?? '').trim() || `Col_${i}`);
    const out: Record<string, any>[] = [];
    for (let r = 1; r < matrix.length; r++) {
      const row = matrix[r] || [];
      const obj: Record<string, any> = {};
      let hasVal = false;
      for (let c = 0; c < headers.length; c++) {
        const val = row[c] !== undefined && row[c] !== null ? row[c] : '';
        if (String(val).trim() !== '') hasVal = true;
        obj[headers[c]] = val;
      }
      if (hasVal) out.push(obj);
    }
    return out;
  }

  function parseGvizJsonPayload(text: string): Record<string, any>[] {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end === -1) return [];
    const parsed = JSON.parse(text.slice(start, end + 1));
    const rawCols: any[] = parsed?.table?.cols || [];
    const rows: any[] = parsed?.table?.rows || [];
    if (rows.length === 0) return [];

    let colLabels = rawCols.map((c: any) => String(c?.label || '').trim());
    const hasLabels = colLabels.some((l) => Boolean(l));
    let startRow = 0;
    if (!hasLabels && rows.length > 0) {
      colLabels = (rows[0]?.c || []).map((cell: any, idx: number) => {
        const val = cell ? (cell.f !== undefined ? cell.f : cell.v) : '';
        return val ? String(val).trim() : (rawCols[idx]?.id || `Col_${idx}`);
      });
      startRow = 1;
    } else if (hasLabels && rows.length > 0) {
      const firstRowVals = (rows[0]?.c || []).map((c: any) => String(c?.v || c?.f || '').trim().toLowerCase());
      const isDupHeader = firstRowVals.some((v: string, i: number) => Boolean(v) && colLabels[i] && v === colLabels[i].toLowerCase());
      if (isDupHeader) startRow = 1;
    }

    const out: Record<string, any>[] = [];
    for (let rIdx = startRow; rIdx < rows.length; rIdx++) {
      const cells = rows[rIdx]?.c || [];
      const item: Record<string, any> = {};
      let hasVal = false;
      colLabels.forEach((col, idx) => {
        if (!col) return;
        const cell = cells[idx];
        let val = cell ? (cell.f !== undefined ? cell.f : cell.v) : '';
        if (typeof val === 'string' && val.includes('Date(')) {
          const m = val.match(/Date\((\d+),(\d+),(\d+)/);
          if (m) {
            val = `${m[1]}-${String(Number(m[2]) + 1).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
          }
        }
        if (val !== undefined && val !== null && String(val).trim() !== '') hasVal = true;
        item[col] = val !== undefined && val !== null ? val : '';
      });
      if (hasVal) out.push(item);
    }
    return out;
  }

  function stripSensitiveUserFields(u: Record<string, any>): Record<string, any> {
    const clean: Record<string, any> = {};
    Object.keys(u || {}).forEach((k) => {
      const kl = k.toLowerCase();
      if (kl === 'password' || kl === 'pass' || kl.includes('password')) return;
      clean[k] = u[k];
    });
    clean.Password = '';
    return clean;
  }

  const SHEET_KEY_CONFIG: Record<string, { gasAction: string; gvizTabs: string[]; ttlMs: number }> = {
    students: { gasAction: 'getStudents', gvizTabs: ['Students'], ttlMs: 35000 },
    homework: { gasAction: 'getHomework', gvizTabs: ['Homework'], ttlMs: 35000 },
    homework_tracker: { gasAction: 'getHomeworkTracker', gvizTabs: ['Homework_Tracker', 'Homework Tracker'], ttlMs: 30000 },
    fee_collection: { gasAction: 'getFeeCollection', gvizTabs: ['Fee_Collection', 'Fees', 'Fee Collection'], ttlMs: 30000 },
    behavior: { gasAction: 'getBehavior', gvizTabs: ['Student_Behavior', 'Behavior'], ttlMs: 30000 },
    staff_attendance: { gasAction: 'getStaffAttendance', gvizTabs: ['Staff_Attendance ', 'Staff_Attendance', 'Staff Attendance'], ttlMs: 30000 },
    classes: { gasAction: 'getClasses', gvizTabs: ['Classes'], ttlMs: 120000 },
    fee_master: { gasAction: 'getFeeMaster', gvizTabs: ['Fee_Master', 'FeeMaster', 'Fee Master'], ttlMs: 120000 },
    fee_waivers: { gasAction: 'getFeeWaivers', gvizTabs: ['Fee_Waivers', 'FeeWaivers', 'Fee Waivers'], ttlMs: 45000 },
    notices: { gasAction: 'getNotices', gvizTabs: ['School_Notices', 'Notices'], ttlMs: 45000 },
    exam_datesheet: { gasAction: 'getExamDatesheet', gvizTabs: ['Exam_Datesheet', 'Exam Datesheet', 'Datesheet'], ttlMs: 120000 },
    bus_tracking: { gasAction: 'getBusTracking', gvizTabs: ['Bus_Tracking', 'Bus Tracking'], ttlMs: 12000 },
    route_stops: { gasAction: 'getRouteStops', gvizTabs: ['Route_Stops', 'Route_Stop', 'Stoppages'], ttlMs: 60000 },
    social_links: { gasAction: 'getSocialLinks', gvizTabs: ['Social_Links ', 'Social_Links', 'Social Links'], ttlMs: 120000 },
    users_safe: { gasAction: 'getUsersPublic', gvizTabs: ['Users'], ttlMs: 60000 },
  };
  const lastGasAuthErrors = new Set<string>();

  async function fetchSheetDatasetServer(key: string, force = false, overrideUrl?: string): Promise<CachedSheetPayload | null> {
    const cfg = SHEET_KEY_CONFIG[key];
    if (!cfg) return null;
    const now = Date.now();
    const cached = serverSheetCache.get(key);
    if (!force && cached && now - cached.fetchedAt < cfg.ttlMs) {
      return cached;
    }

    // 0. Phase A Primary: Read core tables directly from Supabase (strictly scoped by school_id)
    const phaseATable = PHASE_A_SHEET_KEY_MAP[key];
    if (phaseATable && isSupabasePrimaryEnabled()) {
      const sbRes = await readPhase1TableRowsFromSupabase(phaseATable, 8000);
      if (sbRes.ok && sbRes.rows.length > 0) {
        let rows = sbRes.rows;
        if (key === 'users_safe') {
          rows = mergeCustomUsersWithBase(rows, false);
        }
        const entry: CachedSheetPayload = { fetchedAt: now, rows, source: 'supabase' };
        serverSheetCache.set(key, entry);
        return entry;
      }
    }

    const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
    let lastGasUnauthorized = false;
    // 1. Primary: Read via private Google Apps Script endpoint (works even when Sheet is Restricted!)
    try {
      const gasUrl = attachSecretToGasUrl(`${baseUrl}?action=${encodeURIComponent(cfg.gasAction)}&_t=${now}`);
      const res = await fetch(gasUrl, { redirect: 'follow', signal: AbortSignal.timeout(10000) });
      if (res.ok) {
        const text = await res.text();
        if (text && !text.trim().startsWith('<')) {
          const parsed = JSON.parse(text);
          if (parsed && parsed.status === 'error' && /unauthorized|secret/i.test(String(parsed.message || ''))) {
            lastGasUnauthorized = true;
          } else if (parsed && parsed.status !== 'error') {
            let rows: any[] = [];
            if (Array.isArray(parsed)) {
              rows = parseRawMatrixToObjects(parsed);
            } else if (Array.isArray(parsed.rows)) {
              rows = Array.isArray(parsed.rows[0]) ? parseRawMatrixToObjects(parsed.rows) : parsed.rows;
            } else if (Array.isArray(parsed.behavior)) {
              rows = parsed.behavior;
            } else if (Array.isArray(parsed.notices)) {
              rows = parsed.notices;
            } else if (Array.isArray(parsed.stops)) {
              rows = parsed.stops;
            } else if (Array.isArray(parsed.waivers)) {
              rows = parsed.waivers;
            } else if (parsed.waivers && typeof parsed.waivers === 'object') {
              rows = Object.entries(parsed.waivers).map(([sid, val]: [string, any]) => ({
                Student_ID: sid,
                Is_Free: Boolean(val?.isFree),
                Reason: String(val?.reason || ''),
                Monthly_Discount: Math.max(0, Math.round(Number(val?.monthlyDiscount) || 0)),
                Updated_TS: Number(val?.updatedAt) || 0,
              }));
            } else if (parsed.configs && typeof parsed.configs === 'object') {
              rows = [parsed.configs];
            }
            if (key === 'users_safe') {
              rows = mergeCustomUsersWithBase(rows, false);
            }
            if (rows.length > 0 || key === 'behavior' || key === 'fee_waivers' || key === 'homework_tracker' || key === 'users_safe') {
              const entry: CachedSheetPayload = { fetchedAt: now, rows, source: 'apps_script' };
              serverSheetCache.set(key, entry);
              return entry;
            }
          }
        }
      }
    } catch {}

    if (lastGasUnauthorized) {
      lastGasAuthErrors.add(key);
    } else {
      lastGasAuthErrors.delete(key);
    }

    // 2. Fallback: Server-side GViz read (supports zero-downtime before Code.gs redeployment)
    for (const tab of cfg.gvizTabs) {
      try {
        const gvizUrl = `https://docs.google.com/spreadsheets/d/${SERVER_SPREADSHEET_ID}/gviz/tq?tqx=out:json&headers=1&sheet=${encodeURIComponent(tab)}&_t=${now}`;
        const gRes = await fetch(gvizUrl, { signal: AbortSignal.timeout(8000) });
        if (!gRes.ok) continue;
        const text = await gRes.text();
        if (!text || text.trim().startsWith('<')) continue;
        let rows = parseGvizJsonPayload(text);
        if (rows.length === 0) continue;
        if (key === 'users_safe') {
          rows = mergeCustomUsersWithBase(rows, false);
        }
        const entry: CachedSheetPayload = { fetchedAt: now, rows, source: 'gviz' };
        serverSheetCache.set(key, entry);
        return entry;
      } catch {}
    }

    if (key === 'users_safe') {
      const localOnlyUsers = mergeCustomUsersWithBase([], false);
      if (localOnlyUsers.length > 0) {
        return { fetchedAt: now, rows: localOnlyUsers, source: 'apps_script' };
      }
    }

    return cached || null;
  }

  // Unified Private Sheet Data Endpoint (Replaces all browser-side public GViz reads)
  app.get('/api/sheet-data/:key', async (req, res) => {
    try {
      const key = String(req.params.key || '').trim();
      if (!SHEET_KEY_CONFIG[key]) {
        return res.status(404).json({ success: false, error: 'Unknown sheet key' });
      }
      const staff = verifyStaffSessionToken(req);
      const parent = verifyParentSessionToken(req);

      const protectedKeys = new Set(['students', 'fee_collection', 'homework_tracker', 'behavior', 'staff_attendance']);
      if (protectedKeys.has(key)) {
        if (!staff && (!parent || key === 'staff_attendance')) {
          return res.status(401).json({ success: false, authRequired: true, rows: [] });
        }
      }

      const fresh = req.query.fresh === '1' || req.query.refresh === '1';
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const dataset = await fetchSheetDatasetServer(key, fresh, targetUrl);
      if (!dataset) {
        return res.status(503).json({ success: false, rows: [], error: 'Sheet source temporarily unavailable' });
      }

      let rows = dataset.rows;
      if (key === 'users_safe') {
        rows = rows.map(stripSensitiveUserFields);
        if (!staff) {
          // When unauthenticated, return only driver display info for Driver Portal login pills
          rows = rows.filter((u: any) => {
            const d = String(u.Designation || '').trim().toLowerCase();
            const n = String(u.Name || '').trim().toLowerCase();
            return d === 'driver' || n.includes('amjad');
          }).map((u: any) => ({
            User_ID: u.User_ID || '',
            Name: u.Name || '',
            Designation: u.Designation || 'Driver',
            Mobile_number: u.Mobile_number || '',
          }));
        }
      } else if (!staff && parent && ['students', 'fee_collection', 'homework_tracker', 'behavior'].includes(key)) {
        // Strictly scope parent access to their own verified children!
        const allowedIds = new Set(parent.studentIds.map((s) => s.toLowerCase()));
        rows = rows.filter((row: any) => {
          const sid = String(row.Student_ID || row.student_id || row.ID || '').trim().toLowerCase();
          const mob = String(row.Parent_Mobile || '').replace(/\D/g, '').slice(-10);
          return (sid && allowedIds.has(sid)) || (key === 'students' && parent.mobile && mob === parent.mobile);
        });
      }

      return res.json({
        success: true,
        source: dataset.source,
        rows,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, rows: [], error: err?.message || 'Sheet fetch error' });
    }
  });

  // Allowlisted GET proxy for Apps Script read actions
  app.get('/api/apps-script-get', async (req, res) => {
    try {
      const action = String(req.query.action || '').trim();
      const allowedActions = new Set([
        'ping',
        'getHomework',
        'getFeeMaster',
        'getFeeWaivers',
        'getNotices',
        'getExamDatesheet',
        'getHallPassConfig',
        'getBusTracking',
        'getRouteStops',
        'getParentReviews',
        'getWeeklyTests',
        'getSyllabusTracker',
        'getSchoolHolidays',
        'getAcademicsConfig',
        'getTeacherPerformance',
        'getExamMarks',
        'getReportCardMeta',
        'getReportCardWorkflow',
        'getTeacherProfiles',
        'getStudentSkillTags',
        'getFeeRecoveryBundle',
        'getFeePromises',
        'getExamSeatingPlan',
        'getExamSeatingHistory',
        'getFlnProgressData',
        'getTransportAutoConfig',
      ]);
      if (!allowedActions.has(action)) {
        return res.status(403).json({ success: false, error: 'Action not allowed' });
      }
      // Phase B Primary: Serve allowlisted read actions directly from Supabase when available
      const gasToPhaseBTable: Record<string, Phase1TableKey> = {
        getHomework: 'homework',
        getFeeMaster: 'fee_master',
        getFeeWaivers: 'fee_waivers',
        getNotices: 'notices',
        getExamDatesheet: 'exam_datesheet',
        getBusTracking: 'bus_tracking',
        getRouteStops: 'route_stops',
      };
      const matchedPhaseBTable = gasToPhaseBTable[action];
      if (matchedPhaseBTable && isSupabasePrimaryEnabled()) {
        const sbRes = await readPhase1TableRowsFromSupabase(matchedPhaseBTable, 7000);
        if (sbRes.ok && sbRes.rows.length > 0) {
          if (action === 'getFeeMaster') {
            const configs: Record<string, any> = {};
            for (const row of sbRes.rows) {
              const clsKey = String(row?.Class || row?.Class_Name || row?.class_name || row?.class || '').trim();
              if (!clsKey) continue;
              const { Class: _c, class: _cl, ...rest } = row;
              configs[clsKey] = rest;
            }
            return res.json({ success: true, source: 'supabase', data: { status: 'success', configs, rows: sbRes.rows } });
          }
          if (action === 'getFeeWaivers') {
            const waivers: Record<string, any> = {};
            for (const r of sbRes.rows) {
              const sid = String(r?.Student_ID || r?.student_id || '').trim().toLowerCase();
              if (!sid) continue;
              waivers[sid] = {
                isFree: r?.Is_Free === true || String(r?.Is_Free || '').toLowerCase() === 'true' || String(r?.Is_Free || '').toLowerCase() === 'yes',
                reason: String(r?.Reason || r?.reason || ''),
                monthlyDiscount: Math.max(0, Math.round(Number(r?.Monthly_Discount ?? r?.monthlyDiscount ?? 0) || 0)),
                updatedAt: Number(r?.Updated_TS ?? r?.updatedAt ?? 0) || Date.now(),
              };
            }
            return res.json({ success: true, source: 'supabase', data: { status: 'success', waivers, rows: sbRes.rows } });
          }
          if (action === 'getNotices') {
            return res.json({ success: true, source: 'supabase', data: { status: 'success', notices: sbRes.rows, rows: sbRes.rows } });
          }
          if (action === 'getRouteStops') {
            return res.json({ success: true, source: 'supabase', data: { status: 'success', stops: sbRes.rows, rows: sbRes.rows } });
          }
          return res.json({ success: true, source: 'supabase', data: { status: 'success', rows: sbRes.rows } });
        }
      }
      // Phase C Primary: Serve all 18 Phase 3 module GET actions directly from Supabase app_module_records
      const gasToPhase3Mod: Record<string, { mod: string; field?: string }> = {
        getHallPassConfig: { mod: 'hall_pass_config', field: 'config' },
        getParentReviews: { mod: 'parent_reviews', field: 'reviews' },
        getWeeklyTests: { mod: 'weekly_tests', field: 'tests' },
        getSyllabusTracker: { mod: 'syllabus_tracker', field: 'topics' },
        getSchoolHolidays: { mod: 'school_holidays', field: 'holidays' },
        getAcademicsConfig: { mod: 'academics_config', field: 'config' },
        getTeacherPerformance: { mod: 'teacher_performance', field: 'records' },
        getExamMarks: { mod: 'exam_marks', field: 'marks' },
        getReportCardMeta: { mod: 'report_card_meta', field: 'meta' },
        getReportCardWorkflow: { mod: 'report_card_workflow', field: 'workflow' },
        getTeacherProfiles: { mod: 'teacher_profiles', field: 'profiles' },
        getStudentSkillTags: { mod: 'student_skill_tags', field: 'tags' },
        getFeeRecoveryBundle: { mod: 'fee_recovery_bundle' },
        getFeePromises: { mod: 'fee_promises', field: 'promises' },
        getExamSeatingPlan: { mod: 'exam_seating_plan' },
        getExamSeatingHistory: { mod: 'exam_seating_history', field: 'history' },
        getFlnProgressData: { mod: 'fln_progress' },
        getTransportAutoConfig: { mod: 'transport_auto_config', field: 'config' },
      };
      const matchedP3 = gasToPhase3Mod[action];
      if (matchedP3 && isSupabasePrimaryEnabled()) {
        const p3Res = await readPhase3ModuleRowsFromSupabase(matchedP3.mod, 7000);
        if (p3Res.ok && p3Res.records.length > 0) {
          if (PHASE3_SINGLETON_MODULES.has(matchedP3.mod)) {
            const defRow = p3Res.records.find((r) => r.record_key === 'default') || p3Res.records[0];
            const obj = defRow?.raw_data || {};
            return res.json({
              success: true,
              source: 'supabase',
              data: matchedP3.field
                ? { status: 'success', [matchedP3.field]: obj }
                : { status: 'success', ...obj },
            });
          }
          const items = p3Res.records.map((r) => r.raw_data);
          return res.json({
            success: true,
            source: 'supabase',
            data: matchedP3.field
              ? { status: 'success', [matchedP3.field]: items, rows: items }
              : { status: 'success', rows: items },
          });
        }
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);
      // Never leak E.V.S. Public School's real Sheet data (e.g. timetable/teachers) into DEMO01 or unconfigured template schools
      if (
        action === 'getAcademicsConfig' &&
        (IS_DEMO_SANDBOX ||
          IS_CLEAN_TEMPLATE_SERVER ||
          (SERVER_SCHOOL_ID !== 'SCH001' && (!targetUrl || targetUrl === FALLBACK_EVS_APPS_SCRIPT_URL)))
      ) {
        return res.json({ success: true, source: 'supabase', data: { status: 'success', config: null } });
      }
      const url = attachSecretToGasUrl(`${targetUrl}?action=${encodeURIComponent(action)}&_t=${Date.now()}`);
      const gasRes = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10000) });
      const text = await gasRes.text();
      try {
        const json = JSON.parse(text);
        return res.json({ success: gasRes.ok, data: json });
      } catch {
        return res.status(gasRes.ok ? 200 : 502).json({ success: false, error: 'Non-JSON Apps Script response' });
      }
    } catch (err: any) {
      return res.status(502).json({ success: false, error: err?.message || 'Apps Script unreachable' });
    }
  });

  let cachedUsersForAuth: { fetchedAt: number; users: any[] } = { fetchedAt: 0, users: [] };
  async function loadServerUsersList(): Promise<any[]> {
    if (Date.now() - cachedUsersForAuth.fetchedAt < 60000 && cachedUsersForAuth.users.length > 0) {
      return cachedUsersForAuth.users;
    }
    // Phase A Primary: Authenticate staff login directly against Supabase app_users
    if (isSupabasePrimaryEnabled()) {
      const sbRes = await readPhase1TableRowsFromSupabase('app_users', 6000);
      if (sbRes.ok && sbRes.rows.length > 0) {
        const mergedList = mergeCustomUsersWithBase(sbRes.rows, true);
        cachedUsersForAuth = { fetchedAt: Date.now(), users: mergedList };
        return mergedList;
      }
    }
    try {
      const gvizUrl = `https://docs.google.com/spreadsheets/d/${SERVER_SPREADSHEET_ID}/gviz/tq?tqx=out:json&headers=1&sheet=Users&_t=${Date.now()}`;
      const res = await fetch(gvizUrl, { signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const text = await res.text();
        if (!text.trim().startsWith('<')) {
          const s = text.indexOf('{');
          const e = text.lastIndexOf('}');
          if (s !== -1 && e !== -1) {
            const parsed = JSON.parse(text.slice(s, e + 1));
            const cols = (parsed?.table?.cols || []).map((c: any) => String(c?.label || '').trim());
            const rows = parsed?.table?.rows || [];
            const list = rows.map((r: any) => {
              const obj: Record<string, any> = {};
              (r.c || []).forEach((cell: any, idx: number) => {
                const key = cols[idx] || `col_${idx}`;
                obj[key] = cell?.v ?? '';
              });
              return obj;
            });
            if (list.length > 0) {
              const mergedList = mergeCustomUsersWithBase(list, true);
              cachedUsersForAuth = { fetchedAt: Date.now(), users: mergedList };
              return mergedList;
            }
          }
        }
      }
    } catch {}
    return mergeCustomUsersWithBase(cachedUsersForAuth.users, true);
  }

  // =========================================================================
  // SECURE FAMILY-LEVEL PARENT MPIN AUTH (School Code + Mobile + DOB/Adm + MPIN)
  // =========================================================================

  // Step 1: Check whether a mobile + school code has an MPIN set (no PII leaked!)
  app.post('/api/parent-auth/check', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      if (!checkParentAuthIpRateLimit(req)) {
        return res.status(429).json({
          success: false,
          code: 'RATE_LIMITED',
          error: 'बहुत अधिक प्रयास किए गए। कृपया 1 मिनट बाद पुनः प्रयास करें।',
        });
      }

      const schoolCodeRaw = normalizeSchoolCodeInput(req.body?.schoolCode || SERVER_SCHOOL_CODE);
      if (!matchesServerSchoolCode(schoolCodeRaw)) {
        return res.status(404).json({
          success: false,
          code: 'INVALID_SCHOOL_CODE',
          error: 'स्कूल कोड गलत है। कृपया सही स्कूल कोड दर्ज करें।',
        });
      }

      const mobileDigits = String(req.body?.mobile || '').replace(/\D/g, '');
      const mobileLast10 = mobileDigits.length >= 10 ? mobileDigits.slice(-10) : '';
      if (mobileLast10.length !== 10) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_MOBILE',
          error: 'कृपया 10-अंकीय पंजीकृत मोबाइल नंबर दर्ज करें।',
        });
      }

      const credKey = `${SERVER_SCHOOL_CODE.toLowerCase()}:${mobileLast10}`;
      const loginLock = getAuthLockoutStatus(`parent:${credKey}`);
      const setupLock = getAuthLockoutStatus(`parent_setup:${credKey}`);

      const dataset = await fetchSheetDatasetServer('students', false, resolveTargetAppsScriptUrl(req));
      const allStudents = dataset?.rows || [];
      if (allStudents.length === 0 && lastGasAuthErrors.has('students')) {
        return res.status(503).json({
          success: false,
          code: 'APPS_SCRIPT_SECRET_MISMATCH',
          error: 'स्कूल डेटा अभी लोड नहीं हो सका। कृपया कुछ देर बाद प्रयास करें।',
        });
      }

      const matched = findFamilyByMobileLast10(allStudents, mobileLast10);
      if (matched.length === 0) {
        return res.status(404).json({
          success: false,
          code: 'NOT_FOUND',
          error: 'यह मोबाइल नंबर स्कूल रिकॉर्ड में दर्ज नहीं है। कृपया ऑफिस से संपर्क करें।',
        });
      }

      const cred = parentAuthCredentialsStore[credKey];
      const hasMpin = Boolean(cred && cred.mpinSet && cred.mpinHash);
      const hasDob = matched.some((s: any) => Boolean(extractDobCanonical(s?.DOB || s?.Date_of_Birth || s?.dob)));
      const hasAdmission = matched.some((s: any) => Boolean(String(s?.Admission_Number || s?.Student_ID || '').trim()));

      const activeLock = hasMpin ? loginLock : setupLock;
      return res.json({
        success: true,
        found: true,
        schoolCode: SERVER_SCHOOL_CODE,
        hasMpin,
        childrenCount: matched.length,
        hasDob,
        hasAdmission,
        isLocked: activeLock.locked,
        lockedUntilMs: activeLock.lockedUntilMs,
        remainingMinutes: activeLock.remainingMinutes,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Verification check failed' });
    }
  });

  // Step 2A (First Time / After Manager Reset): Verify child's DOB or Admission No. and save hashed family MPIN
  app.post('/api/parent-auth/setup-mpin', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      if (!checkParentAuthIpRateLimit(req)) {
        return res.status(429).json({
          success: false,
          code: 'RATE_LIMITED',
          error: 'बहुत अधिक प्रयास किए गए। कृपया 1 मिनट बाद पुनः प्रयास करें।',
        });
      }

      const schoolCodeRaw = normalizeSchoolCodeInput(req.body?.schoolCode || SERVER_SCHOOL_CODE);
      if (!matchesServerSchoolCode(schoolCodeRaw)) {
        return res.status(404).json({
          success: false,
          code: 'INVALID_SCHOOL_CODE',
          error: 'स्कूल कोड गलत है।',
        });
      }

      const mobileDigits = String(req.body?.mobile || '').replace(/\D/g, '');
      const mobileLast10 = mobileDigits.length >= 10 ? mobileDigits.slice(-10) : '';
      const dobInput = String(req.body?.dob || '').trim();
      const admissionInput = String(req.body?.admissionNo || '').trim().toLowerCase();
      const mpin = String(req.body?.mpin || '').replace(/\D/g, '');

      if (mobileLast10.length !== 10) {
        return res.status(400).json({ success: false, error: 'कृपया सही 10-अंकीय मोबाइल नंबर दर्ज करें।' });
      }
      if (!/^\d{4}$/.test(mpin)) {
        return res.status(400).json({ success: false, error: 'कृपया 4 अंकों का MPIN चुनें (उदा. 4829)।' });
      }
      if (isWeakMpin(mpin)) {
        return res.status(400).json({
          success: false,
          code: 'WEAK_MPIN',
          error: 'कृपया आसान MPIN (जैसे 1234 या 0000) न रखें — कोई अलग 4-अंक चुनें।',
        });
      }
      if (!dobInput && !admissionInput) {
        return res.status(400).json({
          success: false,
          error: 'कृपया किसी भी एक बच्चे की जन्मतिथि (DOB) या Admission नंबर दर्ज करें।',
        });
      }

      const credKey = `${SERVER_SCHOOL_CODE.toLowerCase()}:${mobileLast10}`;
      const lockKey = `parent_setup:${credKey}`;
      const lockStatus = getAuthLockoutStatus(lockKey);
      if (lockStatus.locked) {
        return res.status(429).json({
          success: false,
          code: 'LOCKED',
          lockedUntilMs: lockStatus.lockedUntilMs,
          remainingMinutes: lockStatus.remainingMinutes,
          error: `सुरक्षा कारण से यह नंबर ${lockStatus.remainingMinutes} मिनट के लिए लॉक है।`,
        });
      }

      // Never allow overwriting an already-set MPIN via DOB/Admission Number!
      const existing = parentAuthCredentialsStore[credKey];
      if (existing && existing.mpinSet && existing.mpinHash) {
        return res.status(403).json({
          success: false,
          code: 'MPIN_ALREADY_SET',
          error: 'इस नंबर का MPIN पहले से सेट है। भूलने पर मैनेजर से WhatsApp पर रीसेट करवाएं।',
        });
      }

      const dataset = await fetchSheetDatasetServer('students', false, resolveTargetAppsScriptUrl(req));
      const matched = findFamilyByMobileLast10(dataset?.rows || [], mobileLast10);
      if (matched.length === 0) {
        return res.status(404).json({
          success: false,
          code: 'NOT_FOUND',
          error: 'यह मोबाइल नंबर स्कूल रिकॉर्ड में नहीं मिला।',
        });
      }

      const canonicalInputDob = dobInput ? extractDobCanonical(dobInput) : '';
      const dobMatched =
        Boolean(canonicalInputDob) &&
        matched.some((s: any) => {
          const sDob = extractDobCanonical(s?.DOB || s?.Date_of_Birth || s?.dob);
          return Boolean(sDob) && sDob === canonicalInputDob;
        });

      const admissionMatched =
        Boolean(admissionInput) &&
        matched.some((s: any) => {
          const adm = String(s?.Admission_Number || '').trim().toLowerCase();
          const sId = String(s?.Student_ID || '').trim().toLowerCase();
          return (adm && adm === admissionInput) || (sId && sId === admissionInput);
        });

      if (!dobMatched && !admissionMatched) {
        const fail = recordAuthFailure(lockKey);
        if (fail.locked) {
          return res.status(429).json({
            success: false,
            code: 'LOCKED',
            lockedUntilMs: fail.lockedUntilMs,
            remainingMinutes: fail.remainingMinutes,
            error: '5 बार गलत जानकारी डालने के कारण यह खाता 15 मिनट के लिए लॉक हो गया है।',
          });
        }
        return res.status(401).json({
          success: false,
          code: 'VERIFICATION_FAILED',
          remainingAttempts: fail.remainingAttempts,
          error: `जन्मतिथि या Admission नंबर मेल नहीं खाया। (${fail.remainingAttempts} प्रयास शेष)`,
        });
      }

      const nowIst = getLocalTimestampIST();
      const record: ParentAuthCredentialRecord = {
        key: credKey,
        schoolCode: SERVER_SCHOOL_CODE,
        mobileLast10,
        mpinHash: hashSecretScrypt(mpin),
        mpinSet: true,
        setAt: nowIst,
        updatedAt: nowIst,
      };
      parentAuthCredentialsStore[credKey] = record;
      saveParentAuthCache();
      clearAuthFailure(lockKey);
      clearAuthFailure(`parent:${credKey}`);
      void upsertPhase3ModuleRows('parent_auth_credentials', [{ record_key: credKey, raw_data: record }], 8000).catch(() => {});

      const studentIds = matched.map((s: any) => String(s.Student_ID || '').trim()).filter(Boolean);
      const parentToken = signParentSessionToken({
        studentIds,
        mobile: mobileLast10,
        exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
      });
      setAuthSessionCookie(res, 'evs_parent_session', parentToken, 7 * 24 * 60 * 60);

      return res.json({
        success: true,
        matchedChildren: matched,
        mpinCreated: true,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'MPIN setup failed' });
    }
  });

  // Step 2B (Returning Parent): Verify School Code + Mobile + 4-digit MPIN
  app.post('/api/parent-auth/login', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      if (!checkParentAuthIpRateLimit(req)) {
        return res.status(429).json({
          success: false,
          code: 'RATE_LIMITED',
          error: 'बहुत अधिक प्रयास किए गए। कृपया 1 मिनट बाद पुनः प्रयास करें।',
        });
      }

      const schoolCodeRaw = normalizeSchoolCodeInput(req.body?.schoolCode || SERVER_SCHOOL_CODE);
      if (!matchesServerSchoolCode(schoolCodeRaw)) {
        return res.status(404).json({
          success: false,
          code: 'INVALID_SCHOOL_CODE',
          error: 'स्कूल कोड गलत है।',
        });
      }

      const mobileDigits = String(req.body?.mobile || '').replace(/\D/g, '');
      const mobileLast10 = mobileDigits.length >= 10 ? mobileDigits.slice(-10) : '';
      const mpin = String(req.body?.mpin || '').replace(/\D/g, '');
      if (mobileLast10.length !== 10 || !/^\d{4}$/.test(mpin)) {
        return res.status(400).json({ success: false, error: 'कृपया सही मोबाइल नंबर और 4-अंक का MPIN दर्ज करें।' });
      }

      const credKey = `${SERVER_SCHOOL_CODE.toLowerCase()}:${mobileLast10}`;
      const lockKey = `parent:${credKey}`;
      const lockStatus = getAuthLockoutStatus(lockKey);
      if (lockStatus.locked) {
        return res.status(429).json({
          success: false,
          code: 'LOCKED',
          lockedUntilMs: lockStatus.lockedUntilMs,
          remainingMinutes: lockStatus.remainingMinutes,
          error: `5 गलत प्रयास के बाद यह नंबर ${lockStatus.remainingMinutes} मिनट के लिए लॉक है।`,
        });
      }

      const cred = parentAuthCredentialsStore[credKey];
      if (!cred || !cred.mpinSet || !cred.mpinHash) {
        return res.status(409).json({
          success: false,
          code: 'MPIN_NOT_SET',
          error: 'इस नंबर का MPIN अभी सेट नहीं है। कृपया पहले अपना MPIN बनाएं।',
        });
      }

      const check = verifySecretScrypt(mpin, cred.mpinHash);
      if (!check.ok) {
        const fail = recordAuthFailure(lockKey);
        if (fail.locked) {
          return res.status(429).json({
            success: false,
            code: 'LOCKED',
            lockedUntilMs: fail.lockedUntilMs,
            remainingMinutes: fail.remainingMinutes,
            error: '5 बार गलत MPIN डालने से यह खाता 15 मिनट के लिए लॉक हो गया है।',
          });
        }
        return res.status(401).json({
          success: false,
          code: 'INVALID_MPIN',
          remainingAttempts: fail.remainingAttempts,
          error: `गलत MPIN! (${fail.remainingAttempts} प्रयास शेष)`,
        });
      }

      const dataset = await fetchSheetDatasetServer('students', false, resolveTargetAppsScriptUrl(req));
      const matched = findFamilyByMobileLast10(dataset?.rows || [], mobileLast10);
      if (matched.length === 0) {
        return res.status(404).json({
          success: false,
          code: 'NOT_FOUND',
          error: 'इस मोबाइल नंबर से कोई छात्र रिकॉर्ड नहीं मिला।',
        });
      }

      clearAuthFailure(lockKey);
      const studentIds = matched.map((s: any) => String(s.Student_ID || '').trim()).filter(Boolean);
      const parentToken = signParentSessionToken({
        studentIds,
        mobile: mobileLast10,
        exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
      });
      setAuthSessionCookie(res, 'evs_parent_session', parentToken, 7 * 24 * 60 * 60);

      return res.json({
        success: true,
        matchedChildren: matched,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Parent login error' });
    }
  });

  // Manager-Only: Family MPIN Status List (NEVER exposes MPIN or hash!)
  app.get('/api/parent-auth/manager-families', async (req, res) => {
    try {
      const staff = verifyStaffSessionToken(req);
      if (!staff || !isAdminDesignationServer(staff.designation)) {
        return res.status(403).json({ success: false, error: 'केवल Manager/Admin ही यह सूची देख सकते हैं।' });
      }
      const dataset = await fetchSheetDatasetServer('students', false, resolveTargetAppsScriptUrl(req));
      const allStudents = dataset?.rows || [];
      const familyMap = new Map<string, any>();

      for (const s of allStudents) {
        const mobDigits = String(s?.Parent_Mobile || '').replace(/\D/g, '');
        if (mobDigits.length < 10) continue;
        const last10 = mobDigits.slice(-10);
        const cur = familyMap.get(last10) || {
          mobileLast10: last10,
          fatherName: String(s?.Father_Name || '').trim(),
          studentNames: [] as string[],
          classes: [] as string[],
          admissionNumbers: [] as string[],
          hasDob: false,
        };
        const name = String(s?.Student_Name || '').trim();
        if (name && !cur.studentNames.includes(name)) cur.studentNames.push(name);
        const cls = String(s?.Class || '').trim();
        if (cls && !cur.classes.includes(cls)) cur.classes.push(cls);
        const adm = String(s?.Admission_Number || '').trim();
        if (adm && !cur.admissionNumbers.includes(adm)) cur.admissionNumbers.push(adm);
        if (extractDobCanonical(s?.DOB || s?.Date_of_Birth || s?.dob)) cur.hasDob = true;
        familyMap.set(last10, cur);
      }

      const families = Array.from(familyMap.values())
        .map((fam) => {
          const credKey = `${SERVER_SCHOOL_CODE.toLowerCase()}:${fam.mobileLast10}`;
          const cred = parentAuthCredentialsStore[credKey];
          const loginLock = getAuthLockoutStatus(`parent:${credKey}`);
          const setupLock = getAuthLockoutStatus(`parent_setup:${credKey}`);
          const isLocked = loginLock.locked || setupLock.locked;
          return {
            mobileLast10: fam.mobileLast10,
            fatherName: fam.fatherName,
            studentNames: fam.studentNames,
            studentCount: fam.studentNames.length,
            classes: fam.classes,
            hasDob: fam.hasDob,
            hasAdmission: fam.admissionNumbers.length > 0,
            mpinSet: Boolean(cred && cred.mpinSet && cred.mpinHash),
            setAt: cred?.setAt || '',
            resetAt: cred?.resetAt || '',
            resetBy: cred?.resetBy || '',
            isLocked,
            lockedUntilMs: Math.max(loginLock.lockedUntilMs, setupLock.lockedUntilMs),
            remainingMinutes: Math.max(loginLock.remainingMinutes, setupLock.remainingMinutes),
            failedAttempts: Math.max(loginLock.attempts, setupLock.attempts),
          };
        })
        .sort((a, b) => {
          if (a.isLocked !== b.isLocked) return a.isLocked ? -1 : 1;
          if (a.mpinSet !== b.mpinSet) return a.mpinSet ? -1 : 1;
          return (a.studentNames[0] || '').localeCompare(b.studentNames[0] || '');
        });

      const stats = {
        totalFamilies: families.length,
        mpinSetCount: families.filter((f) => f.mpinSet).length,
        pendingSetupCount: families.filter((f) => !f.mpinSet).length,
        lockedCount: families.filter((f) => f.isLocked).length,
      };

      return res.json({ success: true, schoolCode: SERVER_SCHOOL_CODE, stats, families });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to load family MPIN list' });
    }
  });

  // Manager-Only: 1-Click Reset Parent MPIN & Clear Lockout + Ready WhatsApp Confirmation Message
  app.post('/api/parent-auth/manager-reset', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (!staff || !isAdminDesignationServer(staff.designation)) {
        return res.status(403).json({ success: false, error: 'केवल Manager/Admin ही MPIN रीसेट कर सकते हैं।' });
      }

      const mobileDigits = String(req.body?.mobile || '').replace(/\D/g, '');
      const mobileLast10 = mobileDigits.length >= 10 ? mobileDigits.slice(-10) : '';
      if (mobileLast10.length !== 10) {
        return res.status(400).json({ success: false, error: 'सही 10-अंकीय मोबाइल नंबर आवश्यक है।' });
      }

      const credKey = `${SERVER_SCHOOL_CODE.toLowerCase()}:${mobileLast10}`;
      const nowIst = getLocalTimestampIST();
      const updated: ParentAuthCredentialRecord = {
        key: credKey,
        schoolCode: SERVER_SCHOOL_CODE,
        mobileLast10,
        mpinHash: '',
        mpinSet: false,
        setAt: '',
        updatedAt: nowIst,
        resetAt: nowIst,
        resetBy: String(staff.name || staff.username || 'Manager').slice(0, 80),
      };
      parentAuthCredentialsStore[credKey] = updated;
      saveParentAuthCache();
      clearAuthFailure(`parent:${credKey}`);
      clearAuthFailure(`parent_setup:${credKey}`);
      void upsertPhase3ModuleRows('parent_auth_credentials', [{ record_key: credKey, raw_data: updated }], 8000).catch(() => {});

      const msg =
        `नमस्ते, आपके ${SERVER_SCHOOL_CODE} स्कूल ऐप का MPIN रीसेट कर दिया गया है।\n` +
        `अब आप ऐप खोलकर अपना मोबाइल नंबर (${mobileLast10}) और बच्चे की जन्मतिथि या Admission No. डालकर नया 4-अंक का MPIN बना सकते हैं।`;
      const whatsappHref = `https://wa.me/91${mobileLast10}?text=${encodeURIComponent(msg)}`;

      return res.json({
        success: true,
        mobileLast10,
        resetAt: nowIst,
        whatsappHref,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'MPIN reset failed' });
    }
  });

  // Legacy /api/parent-login hardened: never issues session from bare mobile/Student ID!
  // Allows renewal ONLY when caller already presents a valid HttpOnly evs_parent_session cookie.
  app.post('/api/parent-login', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const existingSession = verifyParentSessionToken(req);
      if (!existingSession || !existingSession.mobile) {
        return res.status(401).json({
          success: false,
          code: 'MPIN_REQUIRED',
          error: 'सुरक्षा के लिए अब School Code + मोबाइल नंबर + 4-अंक MPIN से लॉगिन आवश्यक है।',
        });
      }

      const mobileLast10 = String(existingSession.mobile).replace(/\D/g, '').slice(-10);
      const dataset = await fetchSheetDatasetServer('students', false, resolveTargetAppsScriptUrl(req));
      const matched = findFamilyByMobileLast10(dataset?.rows || [], mobileLast10);
      if (matched.length === 0) {
        return res.status(404).json({ success: false, matchedChildren: [], error: 'कोई छात्र रिकॉर्ड नहीं मिला।' });
      }

      const studentIds = matched.map((s: any) => String(s.Student_ID || '').trim()).filter(Boolean);
      const parentToken = signParentSessionToken({
        studentIds,
        mobile: mobileLast10,
        exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
      });
      setAuthSessionCookie(res, 'evs_parent_session', parentToken, 7 * 24 * 60 * 60);

      return res.json({
        success: true,
        matchedChildren: matched,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Parent login error' });
    }
  });

  app.get('/api/auth/session', (req, res) => {
    const staff = verifyStaffSessionToken(req);
    const parent = verifyParentSessionToken(req);
    return res.json({
      authenticated: Boolean(staff || parent),
      staff: staff
        ? {
            userId: staff.userId,
            username: staff.username,
            name: staff.name,
            designation: staff.designation,
            assignedClass: staff.assignedClass,
            portalType: staff.portalType,
            effectiveRole: staff.effectiveRole,
            schoolId: staff.schoolId,
            schoolName: staff.schoolName,
            isTenant: staff.schoolId !== SERVER_SCHOOL_ID,
          }
        : null,
      parent: parent ? { studentIds: parent.studentIds } : null,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!verifyMutationOriginOrHeader(req)) {
      return res.status(403).json({ success: false, error: 'Forbidden origin' });
    }
    clearAuthSessionCookie(res, 'evs_staff_session');
    clearAuthSessionCookie(res, 'evs_parent_session');
    return res.json({ success: true });
  });

  app.post('/api/auth/staff-session', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const body = req.body || {};
      const query = String(body.username || body.userId || body.mobile || '').trim().toLowerCase();
      const authMode: 'password' | 'mpin' = body.authMode === 'mpin' ? 'mpin' : 'password';
      const password = String(body.password || '').trim();
      const mpin = String(body.mpin || (authMode === 'mpin' ? password : '')).replace(/\D/g, '');
      const portalType: 'manager' | 'teacher' | 'driver' | 'guard' =
        body.portalType === 'manager'
          ? 'manager'
          : body.portalType === 'driver'
          ? 'driver'
          : body.portalType === 'guard'
          ? 'guard'
          : 'teacher';

      if (!query || (authMode === 'mpin' ? mpin.length !== 4 : !password)) {
        return res.status(400).json({
          success: false,
          error:
            authMode === 'mpin'
              ? 'कृपया यूजरनेम/मोबाइल और 4-अंक का MPIN दोनों दर्ज करें।'
              : 'यूजरनेम/मोबाइल और पासवर्ड दोनों आवश्यक हैं।',
        });
      }

      const staffLockKey = `staff:${SERVER_SCHOOL_CODE.toLowerCase()}:${query}`;
      const staffLock = getAuthLockoutStatus(staffLockKey);
      if (staffLock.locked) {
        return res.status(429).json({
          success: false,
          code: 'LOCKED',
          lockedUntilMs: staffLock.lockedUntilMs,
          remainingMinutes: staffLock.remainingMinutes,
          error: `5 गलत प्रयास के बाद यह खाता ${staffLock.remainingMinutes} मिनट के लिए लॉक है।`,
        });
      }

      let matchedUser: any = null;
      let verifiedByGas = false;
      let gasSecretRejected = false;
      const targetUrl = resolveTargetAppsScriptUrl(req);

      // PhonePe-style Multi-Tenant Login Check (non-EVS schools registered via referral/signup)
      if (authMode === 'password' && activeTenantUserLoginVerifier) {
        const tenantCheck = await activeTenantUserLoginVerifier(query, password, portalType);
        if (tenantCheck) {
          if (tenantCheck.suspended) {
            return res.status(403).json({
              success: false,
              code: 'TENANT_SUSPENDED',
              error: `"${tenantCheck.schoolName}" खाता अभी सुपर-एडमिन द्वारा अस्थायी रूप से रोका गया है।`,
            });
          }
          if (tenantCheck.wrongPassword) {
            const fail = recordAuthFailure(staffLockKey);
            return res.status(fail.locked ? 429 : 401).json({
              success: false,
              code: fail.locked ? 'LOCKED' : 'INVALID_CREDENTIALS',
              error: fail.locked
                ? '5 गलत प्रयास के बाद यह खाता 15 मिनट के लिए लॉक हो गया है।'
                : `गलत पासवर्ड! (${fail.remainingAttempts} प्रयास शेष)`,
            });
          }
          clearAuthFailure(staffLockKey);
          const tu = tenantCheck.user;
          const tToken = signStaffSessionToken({
            userId: String(tu.User_ID || tu.Username || ''),
            username: String(tu.Username || ''),
            name: String(tu.Name || 'Manager'),
            designation: String(tu.Designation || 'Manager'),
            assignedClass: String(tu.Assigned_Class || 'All'),
            portalType: portalType === 'manager' ? 'manager' : 'teacher',
            schoolId: tenantCheck.schoolId,
            schoolName: tenantCheck.schoolName,
            exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
          });
          setAuthSessionCookie(res, 'evs_staff_session', tToken, 7 * 24 * 60 * 60);
          void saasRecordSchoolLogin(tenantCheck.schoolId, {
            userName: String(tu.Name || 'Manager'),
            designation: String(tu.Designation || 'Manager'),
            portalType: portalType === 'manager' ? 'manager' : 'teacher',
            phone: String(tu.Mobile_number || tu.Username || ''),
            email: String(tu.Email || ''),
          });
          return res.json({
            success: true,
            staffToken: tToken,
            effectiveRole: 'admin',
            isTenant: true,
            schoolId: tenantCheck.schoolId,
            schoolName: tenantCheck.schoolName,
            user: tu,
          });
        }
      }

      // Optional fast path: Staff/Manager 4-digit MPIN Login
      if (authMode === 'mpin') {
        const users = await loadServerUsersList();
        const cleanDigits = query.replace(/\D/g, '');
        matchedUser = users.find((u: any) => {
          const uName = String(u.Username || '').trim().toLowerCase();
          const uId = String(u.User_ID || '').trim().toLowerCase();
          const uFull = String(u.Name || '').trim().toLowerCase();
          const uMob = String(u.Mobile_number || '').replace(/\D/g, '');
          return (
            uName === query ||
            uId === query ||
            uFull === query ||
            (cleanDigits.length >= 4 &&
              (uMob === cleanDigits ||
                uMob.endsWith(cleanDigits) ||
                (cleanDigits.length >= 10 && uMob.length >= 10 && uMob.slice(-10) === cleanDigits.slice(-10))))
          );
        });
        if (!matchedUser) {
          recordAuthFailure(staffLockKey);
          return res.status(404).json({ success: false, error: 'यूजर नहीं मिला। कृपया सही यूजरनेम या मोबाइल डालें।' });
        }
        if (isStaffDeactivatedServer(String(matchedUser.User_ID || ''), String(matchedUser.Username || ''))) {
          return res.status(403).json({
            success: false,
            code: 'ACCOUNT_DEACTIVATED',
            error: 'यह स्टाफ लॉगिन खाता स्कूल द्वारा बंद (Deactivate) कर दिया गया है। सहायता हेतु स्कूल मैनेजर से संपर्क करें।',
          });
        }
        const mpinRec = findStaffMpinRecord({
          userId: String(matchedUser.User_ID || ''),
          username: String(matchedUser.Username || ''),
        });
        if (!mpinRec) {
          return res.status(409).json({
            success: false,
            code: 'MPIN_NOT_SET',
            error: 'इस खाते का 4-अंक MPIN अभी सेट नहीं है। पहले पासवर्ड से लॉगिन करके अपना MPIN बनाएं।',
          });
        }
        const check = verifySecretScrypt(mpin, mpinRec.mpinHash);
        if (!check.ok) {
          const fail = recordAuthFailure(staffLockKey);
          return res.status(fail.locked ? 429 : 401).json({
            success: false,
            code: fail.locked ? 'LOCKED' : 'INVALID_MPIN',
            error: fail.locked
              ? '5 गलत MPIN डालने के बाद यह खाता 15 मिनट के लिए लॉक हो गया है।'
              : `गलत MPIN! (${fail.remainingAttempts} प्रयास शेष)`,
          });
        }
        verifiedByGas = true;
      }

      // 0. Check in-app custom user override / newly added staff / updated password first
      if (!verifiedByGas) try {
        const store = getCustomUsersStore();
        const deletedSet = new Set(store.deletedIds.map((x) => String(x || '').trim().toLowerCase()));
        const cleanDigits = query.replace(/\D/g, '');
        const customEntry = Object.entries(store.users || {}).find(([, u]: [string, any]) => {
          const uName = String(u.Username || '').trim().toLowerCase();
          const uId = String(u.User_ID || '').trim().toLowerCase();
          const uFull = String(u.Name || '').trim().toLowerCase();
          const uMob = String(u.Mobile_number || '').replace(/\D/g, '');
          return (
            (uName && uName === query) ||
            (uId && uId === query) ||
            (uFull && uFull === query) ||
            (cleanDigits.length >= 4 &&
              (uMob === cleanDigits ||
                uMob.endsWith(cleanDigits) ||
                (cleanDigits.length >= 10 && uMob.length >= 10 && uMob.slice(-10) === cleanDigits.slice(-10))))
          );
        });
        const customHitKey = customEntry?.[0] || '';
        const customHit: any = customEntry?.[1] || null;
        if (customHit) {
          const cIdL = String(customHit.User_ID || '').trim().toLowerCase();
          const cUnL = String(customHit.Username || '').trim().toLowerCase();
          if (deletedSet.has(cIdL) || deletedSet.has(cUnL)) {
            return res.status(404).json({ success: false, error: 'User not found' });
          }
          const customPass = String(customHit.Password || '').trim();
          if (customPass) {
            const check = verifySecretScrypt(password, customPass);
            if (!check.ok) {
              const fail = recordAuthFailure(staffLockKey);
              return res.status(fail.locked ? 429 : 401).json({
                success: false,
                code: fail.locked ? 'LOCKED' : 'INVALID_CREDENTIALS',
                error: fail.locked
                  ? '5 गलत प्रयास के बाद यह खाता 15 मिनट के लिए लॉक हो गया है।'
                  : `गलत पासवर्ड! (${fail.remainingAttempts} प्रयास शेष)`,
              });
            }
            if (check.needsUpgrade && customHitKey) {
              store.users[customHitKey] = { ...customHit, Password: hashSecretScrypt(password) };
              writeCustomUsersStore(store);
            }
            matchedUser = customHit;
            verifiedByGas = true;
          }
        }
      } catch {}

      // 1. Primary: Verify directly inside Private Google Apps Script (never transmits passwords!)
      if (!verifiedByGas) {
        try {
          const gasRes = await fetch(targetUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: 'verifyUserLogin',
              username: query,
              userId: query,
              mobile: query,
              password,
              portalType,
              ...(APPS_SCRIPT_SECRET ? { api_secret: APPS_SCRIPT_SECRET } : {}),
            }),
            redirect: 'follow',
            signal: AbortSignal.timeout(10000),
          });
          const gasText = await gasRes.text();
          if (gasText && !gasText.trim().startsWith('<')) {
            const gasJson = JSON.parse(gasText);
            if (gasJson?.status === 'success' && gasJson?.verified && gasJson?.user) {
              matchedUser = gasJson.user;
              verifiedByGas = true;
            } else if (gasJson?.status === 'error' && (gasJson?.code === 401 || gasJson?.code === 403 || gasJson?.code === 404)) {
              const fail = recordAuthFailure(staffLockKey);
              return res.status(fail.locked ? 429 : (Number(gasJson.code) || 401)).json({
                success: false,
                code: fail.locked ? 'LOCKED' : 'INVALID_CREDENTIALS',
                error: fail.locked
                  ? '5 गलत प्रयास के बाद यह खाता 15 मिनट के लिए लॉक हो गया है।'
                  : (gasJson.message || `गलत यूजरनेम या पासवर्ड! (${fail.remainingAttempts} प्रयास शेष)`),
              });
            } else if (gasJson?.status === 'error' && /unauthorized|secret/i.test(String(gasJson?.message || ''))) {
              gasSecretRejected = true;
            }
          }
        } catch {}
      }

      // 2. Fallback: Server-side Users sheet verification (when old Apps Script lacks verifyUserLogin)
      if (!verifiedByGas) {
        const users = await loadServerUsersList();
        if (users.length > 0) {
          const cleanDigits = query.replace(/\D/g, '');
          matchedUser = users.find((u: any) => {
            const uName = String(u.Username || '').trim().toLowerCase();
            const uId = String(u.User_ID || '').trim().toLowerCase();
            const uFull = String(u.Name || '').trim().toLowerCase();
            const uMob = String(u.Mobile_number || '').replace(/\D/g, '');
            return (
              uName === query ||
              uId === query ||
              uFull === query ||
              (cleanDigits.length >= 4 &&
                (uMob === cleanDigits ||
                  uMob.endsWith(cleanDigits) ||
                  (cleanDigits.length >= 10 && uMob.length >= 10 && uMob.slice(-10) === cleanDigits.slice(-10))))
            );
          });
        }

        if (!matchedUser) {
          if (gasSecretRejected) {
            return res.status(503).json({
              success: false,
              code: 'APPS_SCRIPT_SECRET_MISMATCH',
              error: 'Google Sheet प्राइवेट है और Apps Script Security Lock चालू है, लेकिन इस सर्वर (Vercel/Settings) में APPS_SCRIPT_SECRET सेट नहीं है या मेल नहीं खा रहा।',
            });
          }
          recordAuthFailure(staffLockKey);
          return res.status(404).json({ success: false, error: 'User not found' });
        }

        const expectedPass = String(matchedUser.Password || '').trim();
        if (expectedPass) {
          const check = verifySecretScrypt(password, expectedPass);
          if (!check.ok) {
            const fail = recordAuthFailure(staffLockKey);
            return res.status(fail.locked ? 429 : 401).json({
              success: false,
              code: fail.locked ? 'LOCKED' : 'INVALID_CREDENTIALS',
              error: fail.locked
                ? '5 गलत प्रयास के बाद यह खाता 15 मिनट के लिए लॉक हो गया है।'
                : `गलत पासवर्ड! (${fail.remainingAttempts} प्रयास शेष)`,
            });
          }
        }
      }

      const designation = String(matchedUser.Designation || '').trim();
      const desigLower = designation.toLowerCase();
      if (portalType === 'manager' && !isAdminDesignationServer(designation)) {
        return res.status(403).json({ success: false, error: 'Manager/Admin role required' });
      }
      if (portalType === 'driver' && desigLower !== 'driver' && !String(matchedUser.Name || '').toLowerCase().includes('amjad')) {
        return res.status(403).json({ success: false, error: 'Driver role required' });
      }
      if (portalType === 'guard') {
        const isGuardOrAdmin =
          desigLower.includes('guard') ||
          desigLower.includes('gate') ||
          desigLower.includes('security') ||
          desigLower.includes('watchman') ||
          desigLower.includes('chowkidar') ||
          isAdminDesignationServer(designation);
        if (!isGuardOrAdmin) {
          return res.status(403).json({ success: false, error: 'Guard or Admin role required' });
        }
      }

      clearAuthFailure(staffLockKey);

      const userId = String(matchedUser.User_ID || matchedUser.Username || '').trim();
      const username = String(matchedUser.Username || '').trim();
      if (isStaffDeactivatedServer(userId, username)) {
        return res.status(403).json({
          success: false,
          code: 'ACCOUNT_DEACTIVATED',
          error: 'यह स्टाफ लॉगिन खाता स्कूल द्वारा बंद (Deactivate) कर दिया गया है। सहायता हेतु स्कूल मैनेजर से संपर्क करें।',
        });
      }
      const name = String(matchedUser.Name || 'Staff').trim();
      const assignedClass = String(matchedUser.Assigned_Class || '').trim();
      const effectiveRole =
        portalType === 'driver' || portalType === 'guard'
          ? 'none'
          : resolveEffectiveRecoveryRoleServer({ userId, username, name, designation });

      const staffToken = signStaffSessionToken({
        userId,
        username,
        name,
        designation,
        assignedClass,
        portalType,
        exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
      });
      setAuthSessionCookie(res, 'evs_staff_session', staffToken, 7 * 24 * 60 * 60);
      if (portalType === 'manager' || portalType === 'teacher') {
        void saasRecordSchoolLogin(SERVER_SCHOOL_ID, {
          userName: name,
          designation,
          portalType,
          phone: String(matchedUser.Mobile_number || matchedUser.Mobile || username || ''),
          email: String(matchedUser.Email || matchedUser.email || ''),
        });
      }

      const safeUser = stripSensitiveUserFields(matchedUser);
      return res.json({
        success: true,
        staffToken,
        effectiveRole,
        user: safeUser,
        config: feeRecoveryConfigStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Auth session failed' });
    }
  });

  // =========================================================================
  // STAFF & MANAGER SELF PASSWORD CHANGE + 4-DIGIT MPIN MANAGEMENT
  // =========================================================================

  app.get('/api/staff-auth/my-security-status', (req, res) => {
    const staff = verifyStaffSessionToken(req);
    if (!staff) {
      return res.status(401).json({ success: false, error: 'लॉगिन आवश्यक है।' });
    }
    const rec = findStaffMpinRecord({ userId: staff.userId, username: staff.username });
    return res.json({
      success: true,
      hasMpin: Boolean(rec),
      mpinSetAt: rec?.setAt || '',
      userName: staff.name,
      designation: staff.designation,
    });
  });

  app.post('/api/staff-auth/set-mpin', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (!staff) {
        return res.status(401).json({ success: false, error: 'पहले लॉगिन करें।' });
      }
      const mpin = String(req.body?.mpin || '').replace(/\D/g, '');
      if (!/^\d{4}$/.test(mpin)) {
        return res.status(400).json({ success: false, error: 'कृपया 4 अंकों का MPIN चुनें (उदा. 4829)।' });
      }
      if (isWeakMpin(mpin)) {
        return res.status(400).json({
          success: false,
          code: 'WEAK_MPIN',
          error: 'कृपया आसान MPIN (जैसे 1234 या 0000) न रखें — कोई अलग 4-अंक चुनें।',
        });
      }
      const primaryId = String(staff.userId || staff.username || '').trim();
      const key = getStaffMpinKey(primaryId);
      const nowIst = getLocalTimestampIST();
      const record: StaffMpinRecord = {
        key,
        schoolCode: SERVER_SCHOOL_CODE,
        userId: String(staff.userId || '').trim(),
        username: String(staff.username || '').trim(),
        mpinHash: hashSecretScrypt(mpin),
        mpinSet: true,
        setAt: nowIst,
        updatedAt: nowIst,
      };
      staffMpinStore[key] = record;
      saveStaffMpinCache();
      clearAuthFailure(`staff:${SERVER_SCHOOL_CODE.toLowerCase()}:${String(staff.username || '').toLowerCase()}`);
      clearAuthFailure(`staff:${SERVER_SCHOOL_CODE.toLowerCase()}:${String(staff.userId || '').toLowerCase()}`);
      void upsertPhase3ModuleRows('staff_mpin_credentials', [{ record_key: key, raw_data: record }], 8000).catch(() => {});

      return res.json({ success: true, hasMpin: true, mpinSetAt: nowIst });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'MPIN सेव नहीं हो सका।' });
    }
  });

  app.post('/api/staff-auth/remove-mpin', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (!staff) {
        return res.status(401).json({ success: false, error: 'पहले लॉगिन करें।' });
      }
      const rec = findStaffMpinRecord({ userId: staff.userId, username: staff.username });
      if (rec) {
        const cleared: StaffMpinRecord = { ...rec, mpinHash: '', mpinSet: false, updatedAt: getLocalTimestampIST() };
        staffMpinStore[rec.key] = cleared;
        saveStaffMpinCache();
        void upsertPhase3ModuleRows('staff_mpin_credentials', [{ record_key: rec.key, raw_data: cleared }], 8000).catch(() => {});
      }
      return res.json({ success: true, hasMpin: false });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'MPIN हटाया नहीं जा सका।' });
    }
  });

  app.post('/api/staff-auth/change-password', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (!staff) {
        return res.status(401).json({ success: false, error: 'पहले लॉगिन करें।' });
      }
      const currentPassword = String(req.body?.currentPassword || '').trim();
      const newPassword = String(req.body?.newPassword || '').trim();
      if (!currentPassword || !newPassword) {
        return res.status(400).json({ success: false, error: 'पुराना और नया पासवर्ड दोनों दर्ज करें।' });
      }
      if (newPassword.length < 4) {
        return res.status(400).json({ success: false, error: 'नया पासवर्ड कम से कम 4 अक्षरों का रखें।' });
      }
      if (newPassword.length > 64) {
        return res.status(400).json({ success: false, error: 'पासवर्ड बहुत लंबा है (अधिकतम 64 अक्षर)।' });
      }

      const idQuery = String(staff.userId || staff.username || '').trim().toLowerCase();
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const store = getCustomUsersStore();
      const users = await loadServerUsersList();
      const baseUser = users.find((u: any) => {
        const uId = String(u.User_ID || '').trim().toLowerCase();
        const uUn = String(u.Username || '').trim().toLowerCase();
        return (idQuery && uId === idQuery) || (staff.username && uUn === String(staff.username).trim().toLowerCase());
      });

      if (!baseUser) {
        return res.status(404).json({ success: false, error: 'स्टाफ खाता नहीं मिला।' });
      }

      // Verify current password against custom store / sheet / GAS
      let currentOk = false;
      const expectedLocal = String(baseUser.Password || '').trim();
      if (expectedLocal) {
        currentOk = verifySecretScrypt(currentPassword, expectedLocal).ok;
      } else {
        try {
          const gasRes = await fetch(targetUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: 'verifyUserLogin',
              username: staff.username || staff.userId,
              userId: staff.userId,
              password: currentPassword,
              portalType: staff.portalType,
              ...(APPS_SCRIPT_SECRET ? { api_secret: APPS_SCRIPT_SECRET } : {}),
            }),
            redirect: 'follow',
            signal: AbortSignal.timeout(10000),
          });
          const txt = await gasRes.text();
          if (txt && !txt.trim().startsWith('<')) {
            const parsed = JSON.parse(txt);
            currentOk = Boolean(parsed?.status === 'success' && parsed?.verified);
          }
        } catch {}
      }

      if (!currentOk) {
        return res.status(401).json({ success: false, error: 'पुराना पासवर्ड गलत है।' });
      }

      const storeKey = String(baseUser.User_ID || baseUser.Username || idQuery).trim().toLowerCase();
      const nextRecord = {
        ...baseUser,
        User_ID: String(baseUser.User_ID || staff.userId || storeKey).trim(),
        Username: String(baseUser.Username || staff.username || '').trim(),
        Password: hashSecretScrypt(newPassword),
        updatedAt: getLocalTimestampIST(),
      };
      store.users[storeKey] = nextRecord;
      writeCustomUsersStore(store);
      cachedUsersForAuth.fetchedAt = 0;
      serverSheetCache.delete('users_safe');
      clearAuthFailure(`staff:${SERVER_SCHOOL_CODE.toLowerCase()}:${idQuery}`);
      clearAuthFailure(`staff:${SERVER_SCHOOL_CODE.toLowerCase()}:${String(nextRecord.Username || '').toLowerCase()}`);

      if (isSupabasePrimaryEnabled()) {
        void writePhaseAPrimaryToSupabase('saveUser', nextRecord).catch(() => {});
      }
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'पासवर्ड बदला नहीं जा सका।' });
    }
  });

  // Manager-Only: View which staff members have MPIN active (NEVER exposes MPIN or hash!)
  app.get('/api/staff-auth/manager-mpin-status', (req, res) => {
    const staff = verifyStaffSessionToken(req);
    if (!staff || !isAdminDesignationServer(staff.designation)) {
      return res.status(403).json({ success: false, error: 'केवल Manager/Admin ही देख सकते हैं।' });
    }
    const statusMap: Record<string, { mpinSet: boolean; setAt: string }> = {};
    for (const rec of Object.values(staffMpinStore)) {
      if (!rec?.mpinSet || !rec?.mpinHash) continue;
      if (rec.userId) statusMap[rec.userId.toLowerCase()] = { mpinSet: true, setAt: rec.setAt || '' };
      if (rec.username) statusMap[rec.username.toLowerCase()] = { mpinSet: true, setAt: rec.setAt || '' };
    }
    return res.json({ success: true, statusMap });
  });

  // Manager-Only: 1-Click Reset Staff MPIN & Clear Lockout
  app.post('/api/staff-auth/manager-reset-mpin', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (!staff || !isAdminDesignationServer(staff.designation)) {
        return res.status(403).json({ success: false, error: 'केवल Manager/Admin ही स्टाफ MPIN रीसेट कर सकते हैं।' });
      }
      const userId = String(req.body?.userId || '').trim();
      const username = String(req.body?.username || '').trim();
      if (!userId && !username) {
        return res.status(400).json({ success: false, error: 'Staff ID or username required.' });
      }
      const rec = findStaffMpinRecord({ userId, username });
      if (rec) {
        const cleared: StaffMpinRecord = {
          ...rec,
          mpinHash: '',
          mpinSet: false,
          updatedAt: getLocalTimestampIST(),
          resetBy: String(staff.name || staff.username || 'Manager').slice(0, 80),
        };
        staffMpinStore[rec.key] = cleared;
        saveStaffMpinCache();
        void upsertPhase3ModuleRows('staff_mpin_credentials', [{ record_key: rec.key, raw_data: cleared }], 8000).catch(() => {});
      }
      if (userId) clearAuthFailure(`staff:${SERVER_SCHOOL_CODE.toLowerCase()}:${userId.toLowerCase()}`);
      if (username) clearAuthFailure(`staff:${SERVER_SCHOOL_CODE.toLowerCase()}:${username.toLowerCase()}`);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'MPIN रीसेट नहीं हो सका।' });
    }
  });

  // =========================================================================
  // HYBRID GATE PASS & OTP SYSTEM (FREE IN-APP/PUSH/WHATSAPP + OPTIONAL PAID SMS API)
  // =========================================================================
  const GATE_PASSES_FILE = `/tmp/${SERVER_TMP_PREFIX}_gate_passes.json`;
  const GATE_PASS_CONFIG_FILE = `/tmp/${SERVER_TMP_PREFIX}_gate_pass_config.json`;

  const SMS_PROVIDER_NAME = readServerEnv('GATEPASS_SMS_PROVIDER').toLowerCase();
  const SMS_API_KEY = readServerEnv('GATEPASS_SMS_API_KEY');
  const SMS_TEMPLATE_ID = readServerEnv('GATEPASS_SMS_TEMPLATE_ID');
  const WA_CLOUD_TOKEN = readServerEnv('GATEPASS_WHATSAPP_TOKEN');
  const WA_CLOUD_PHONE_ID = readServerEnv('GATEPASS_WHATSAPP_PHONE_ID');

  const isPaidSmsProviderReady = () => {
    if (SMS_PROVIDER_NAME === 'whatsapp_cloud') {
      return Boolean(WA_CLOUD_TOKEN && WA_CLOUD_PHONE_ID);
    }
    return Boolean((SMS_PROVIDER_NAME === 'fast2sms' || SMS_PROVIDER_NAME === 'msg91') && SMS_API_KEY);
  };

  let gatePassConfigStore = {
    otpMode: 'free_hybrid' as 'free_hybrid' | 'auto_sms_with_fallback',
    guardPortalEnabled: true,
    otpExpiryMinutes: 15,
    maxWrongAttempts: 5,
    allowWalkInAtGate: true,
    allowTeacherApproval: true,
    allowTeacherVerifyExit: true,
    updatedAt: SERVER_BOOT_AT,
    updatedBy: 'System',
  };
  try {
    if (fs.existsSync(GATE_PASS_CONFIG_FILE)) {
      const savedCfg = JSON.parse(fs.readFileSync(GATE_PASS_CONFIG_FILE, 'utf-8'));
      if (savedCfg && typeof savedCfg === 'object') {
        gatePassConfigStore = { ...gatePassConfigStore, ...savedCfg };
      }
    }
  } catch {}

  const saveGatePassConfigCache = () => {
    try {
      fs.writeFileSync(GATE_PASS_CONFIG_FILE, JSON.stringify(gatePassConfigStore, null, 2), 'utf-8');
    } catch {}
  };

  const getPublicGatePassConfig = () => ({
    ...gatePassConfigStore,
    smsProviderConfigured: isPaidSmsProviderReady(),
    smsProviderName: SMS_PROVIDER_NAME || '',
  });

  let gatePassesStore: any[] = [];
  let lastGatePassSheetSync = 0;
  try {
    if (fs.existsSync(GATE_PASSES_FILE)) {
      const rawGp = JSON.parse(fs.readFileSync(GATE_PASSES_FILE, 'utf-8'));
      if (Array.isArray(rawGp)) gatePassesStore = rawGp;
    }
  } catch {}

  const saveGatePassesCache = () => {
    try {
      fs.writeFileSync(GATE_PASSES_FILE, JSON.stringify(gatePassesStore.slice(0, 1000), null, 2), 'utf-8');
    } catch {}
  };

  function expireStaleGatePassesInMemory(): boolean {
    const nowMs = Date.now();
    let changed = false;
    gatePassesStore = gatePassesStore.map((gp) => {
      if (
        gp &&
        gp.status === 'Approved' &&
        Number(gp.otpExpiresAtMs) > 0 &&
        nowMs > Number(gp.otpExpiresAtMs)
      ) {
        changed = true;
        return { ...gp, status: 'Expired', updatedAt: getLocalTimestampIST() };
      }
      return gp;
    });
    if (changed) saveGatePassesCache();
    return changed;
  }

  function sanitizeGatePassForCaller(gp: any, callerType: 'parent' | 'manager' | 'teacher' | 'guard') {
    if (!gp) return gp;
    if (callerType === 'guard' && gp.status !== 'Exited') {
      const { otpCode: _hiddenOtp, qrToken: _hiddenQr, ...safeRest } = gp;
      return { ...safeRest, otpHiddenForGuard: true };
    }
    return gp;
  }

  async function syncGatePassesFromGoogleSheet(force = false, overrideUrl?: string): Promise<boolean> {
    const now = Date.now();
    if (!force && now - lastGatePassSheetSync < 15000) return false;
    lastGatePassSheetSync = now;
    try {
      const baseUrl = sanitizeAppsScriptUrl(overrideUrl);
      const url = attachSecretToGasUrl(`${baseUrl}?action=getGatePasses&_t=${now}`);
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(9500) });
      if (!res.ok) return false;
      const text = await res.text();
      if (!text || text.trim().startsWith('<')) return false;
      const json: any = JSON.parse(text);
      if (!json || json.status === 'error' || !Array.isArray(json.passes)) return false;

      const merged = new Map<string, any>();
      for (const item of json.passes) {
        if (item?.id) merged.set(String(item.id), item);
      }
      for (const localItem of gatePassesStore) {
        if (localItem?.id) {
          const existing = merged.get(String(localItem.id));
          if (!existing || String(localItem.updatedAt || '') >= String(existing.updatedAt || '')) {
            merged.set(String(localItem.id), localItem);
          }
        }
      }
      gatePassesStore = Array.from(merged.values()).sort((a, b) =>
        String(b.requestedAt || b.updatedAt || '').localeCompare(String(a.requestedAt || a.updatedAt || ''))
      );
      expireStaleGatePassesInMemory();
      saveGatePassesCache();
      return true;
    } catch {
      return false;
    }
  }

  async function sendOptionalPaidSmsOrWhatsappOtp(pass: any): Promise<{
    channel: 'in_app_push' | 'sms_api' | 'whatsapp_api';
    providerStatus: 'not_used' | 'sent' | 'fallback_free' | 'failed';
  }> {
    if (gatePassConfigStore.otpMode !== 'auto_sms_with_fallback') {
      return { channel: 'in_app_push', providerStatus: 'not_used' };
    }
    const mobile10 = normalizeDigits10(pass.parentMobile);
    if (!mobile10 || mobile10.length < 10 || !isPaidSmsProviderReady()) {
      return { channel: 'in_app_push', providerStatus: 'fallback_free' };
    }

    const schoolName = getServerSchoolProfile().schoolDisplayName || 'School';
    try {
      if (SMS_PROVIDER_NAME === 'fast2sms') {
        const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
          method: 'POST',
          headers: {
            authorization: SMS_API_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(
            SMS_TEMPLATE_ID
              ? {
                  route: 'dlt',
                  sender_id: 'SCHOTP',
                  message: SMS_TEMPLATE_ID,
                  variables_values: `${pass.otpCode}|${pass.studentName}|${pass.id}`,
                  numbers: mobile10,
                }
              : {
                  route: 'q',
                  message: `${schoolName}: Gate Pass ${pass.id} OTP for ${pass.studentName} is ${pass.otpCode}. Valid ${gatePassConfigStore.otpExpiryMinutes} min.`,
                  numbers: mobile10,
                }
          ),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          const data: any = await res.json().catch(() => ({}));
          if (data?.return === true) {
            return { channel: 'sms_api', providerStatus: 'sent' };
          }
        }
      } else if (SMS_PROVIDER_NAME === 'msg91' && SMS_TEMPLATE_ID) {
        const res = await fetch('https://control.msg91.com/api/v5/flow/', {
          method: 'POST',
          headers: {
            authkey: SMS_API_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            template_id: SMS_TEMPLATE_ID,
            recipients: [
              {
                mobiles: `91${mobile10}`,
                otp: pass.otpCode,
                student: pass.studentName,
                pass_id: pass.id,
              },
            ],
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          return { channel: 'sms_api', providerStatus: 'sent' };
        }
      } else if (SMS_PROVIDER_NAME === 'whatsapp_cloud' && WA_CLOUD_TOKEN && WA_CLOUD_PHONE_ID) {
        const res = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(WA_CLOUD_PHONE_ID)}/messages`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${WA_CLOUD_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: `91${mobile10}`,
            type: 'text',
            text: {
              body: `${schoolName} Gate Pass (${pass.id})\nStudent: ${pass.studentName}\nPickup: ${pass.pickupPersonName} (${pass.pickupRelation})\nOne-Time OTP: *${pass.otpCode}*\nValid till: ${pass.otpExpiresAt}`,
            },
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          return { channel: 'whatsapp_api', providerStatus: 'sent' };
        }
      }
    } catch (err) {
      console.warn('[GatePass SMS Fallback]', err);
    }
    return { channel: 'in_app_push', providerStatus: 'fallback_free' };
  }

  function broadcastGatePassEvent(action: string, passId?: string) {
    const broadcastMsg = JSON.stringify({
      type: 'APP_DATA_UPDATED',
      entity: 'gate_passes',
      action,
      passId: passId || '',
      timestamp: Date.now(),
    });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
    }
  }

  app.get('/api/gate-passes/config', (_req, res) => {
    return res.json({ success: true, config: getPublicGatePassConfig() });
  });

  app.post('/api/gate-passes/config', (req, res) => {
    if (!verifyMutationOriginOrHeader(req)) {
      return res.status(403).json({ success: false, error: 'Forbidden origin' });
    }
    const staff = verifyStaffSessionToken(req);
    if (!staff || staff.portalType !== 'manager') {
      return res.status(403).json({ success: false, error: 'केवल Manager ही Gate Pass सेटिंग्स बदल सकते हैं।' });
    }
    const b = req.body || {};
    const expNum = Number(b.otpExpiryMinutes);
    const maxAttNum = Number(b.maxWrongAttempts);
    gatePassConfigStore = {
      ...gatePassConfigStore,
      otpMode: b.otpMode === 'auto_sms_with_fallback' ? 'auto_sms_with_fallback' : b.otpMode === 'free_hybrid' ? 'free_hybrid' : gatePassConfigStore.otpMode,
      guardPortalEnabled: typeof b.guardPortalEnabled === 'boolean' ? b.guardPortalEnabled : gatePassConfigStore.guardPortalEnabled,
      otpExpiryMinutes: Number.isFinite(expNum) ? Math.min(60, Math.max(5, Math.round(expNum))) : gatePassConfigStore.otpExpiryMinutes,
      maxWrongAttempts: Number.isFinite(maxAttNum) ? Math.min(10, Math.max(3, Math.round(maxAttNum))) : gatePassConfigStore.maxWrongAttempts,
      allowWalkInAtGate: typeof b.allowWalkInAtGate === 'boolean' ? b.allowWalkInAtGate : gatePassConfigStore.allowWalkInAtGate,
      allowTeacherApproval: typeof b.allowTeacherApproval === 'boolean' ? b.allowTeacherApproval : gatePassConfigStore.allowTeacherApproval,
      allowTeacherVerifyExit: typeof b.allowTeacherVerifyExit === 'boolean' ? b.allowTeacherVerifyExit : gatePassConfigStore.allowTeacherVerifyExit,
      updatedAt: getLocalTimestampIST(),
      updatedBy: staff.name || 'Manager',
    };
    saveGatePassConfigCache();
    broadcastGatePassEvent('configUpdated');
    return res.json({ success: true, config: getPublicGatePassConfig() });
  });

  app.get('/api/gate-passes', async (req, res) => {
    const staff = verifyStaffSessionToken(req);
    const parent = verifyParentSessionToken(req);
    if (!staff && !parent) {
      return res.status(401).json({ success: false, error: 'Authentication required' });
    }

    const force = req.query.refresh === '1' || req.query.fresh === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    await syncGatePassesFromGoogleSheet(force, targetUrl);
    expireStaleGatePassesInMemory();

    const callerType: 'parent' | 'manager' | 'teacher' | 'guard' = staff
      ? staff.portalType === 'guard'
        ? 'guard'
        : staff.portalType === 'manager'
        ? 'manager'
        : 'teacher'
      : 'parent';

    let passes = gatePassesStore;
    if (callerType === 'parent' && parent) {
      const allowedSet = new Set(parent.studentIds.map((id) => id.trim().toLowerCase()));
      const reqStudent = String(req.query.studentId || '').trim().toLowerCase();
      passes = passes.filter((p) => {
        const sid = String(p.studentId || '').trim().toLowerCase();
        if (!allowedSet.has(sid)) return false;
        if (reqStudent && sid !== reqStudent) return false;
        return true;
      });
    } else if (callerType === 'teacher' && staff) {
      // Teachers see passes for today or assigned classes (still allow all if Assigned_Class empty)
      const assigned = String(staff.assignedClass || '')
        .split(',')
        .map((c) => c.trim().toLowerCase())
        .filter(Boolean);
      if (assigned.length > 0 && !isAdminDesignationServer(staff.designation)) {
        passes = passes.filter((p) => {
          const pCls = String(p.className || '').trim().toLowerCase();
          return assigned.some((a) => pCls === a || pCls.includes(a));
        });
      }
    } else if (callerType === 'guard') {
      const todayIst = getLocalDateIST();
      passes = passes.filter((p) => p.date === todayIst || p.status === 'Approved' || p.status === 'Pending');
    }

    return res.json({
      success: true,
      config: getPublicGatePassConfig(),
      passes: passes.slice(0, 250).map((gp) => sanitizeGatePassForCaller(gp, callerType)),
    });
  });

  app.post('/api/gate-passes/request', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      const parent = verifyParentSessionToken(req);
      if (!staff && !parent) {
        return res.status(401).json({ success: false, error: 'कृपया पहले लॉगिन करें।' });
      }

      const b = req.body || {};
      const sId = String(b.studentId || '').trim();
      const pickupPersonName = String(b.pickupPersonName || '').trim();
      const pickupRelation = String(b.pickupRelation || 'Parent').trim();
      const pickupMobile = String(b.pickupMobile || '').trim();
      const reason = String(b.reason || '').trim();

      if (!sId || !pickupPersonName || !reason) {
        return res.status(400).json({ success: false, error: 'छात्र, लेने वाले का नाम और कारण आवश्यक है।' });
      }

      if (!staff && parent) {
        const allowed = parent.studentIds.some((id) => id.trim().toLowerCase() === sId.toLowerCase());
        if (!allowed) {
          return res.status(403).json({ success: false, error: 'आप केवल अपने पंजीकृत बच्चे के लिए Gate Pass मांग सकते हैं।' });
        }
      }

      const targetUrl = resolveTargetAppsScriptUrl(req);
      const studentsData = await fetchSheetDatasetServer('students', false, targetUrl);
      const studentObj = (studentsData?.rows || []).find(
        (s: any) => String(s.Student_ID || '').trim().toLowerCase() === sId.toLowerCase()
      );

      const nowMs = Date.now();
      const nowIst = getLocalTimestampIST();
      const todayIst = nowIst.slice(0, 10);
      const passId = `GP-${todayIst.replace(/-/g, '').slice(2)}-${crypto.randomInt(1000, 9999)}`;

      const isGuardWalkIn = staff?.portalType === 'guard' || b.mode === 'guard_walkin';
      if (isGuardWalkIn && !gatePassConfigStore.allowWalkInAtGate) {
        return res.status(403).json({ success: false, error: 'स्कूल सेटिंग्स में Gate Walk-In पास बंद है।' });
      }
      const isDirectStaffApprove =
        Boolean(staff) &&
        ((staff!.portalType === 'manager' || (staff!.portalType === 'teacher' && gatePassConfigStore.allowTeacherApproval)) &&
          b.autoApprove === true) ||
        isGuardWalkIn;

      const expiryMinutes = gatePassConfigStore.otpExpiryMinutes || 15;
      const otpExpiresAtMs = isDirectStaffApprove ? nowMs + expiryMinutes * 60 * 1000 : 0;
      const otpExpiresAt = otpExpiresAtMs ? getLocalTimestampIST(new Date(otpExpiresAtMs)) : '';
      const otpCode = isDirectStaffApprove ? String(crypto.randomInt(100000, 999999)) : '';
      const schoolCode = getServerSchoolProfile().schoolCode || 'EVS';
      const qrToken = isDirectStaffApprove
        ? `${schoolCode}-GATEPASS:${passId}:${crypto.createHmac('sha256', STAFF_SESSION_SECRET).update(`${passId}:${sId}:${otpCode}`).digest('hex').slice(0, 10)}`
        : '';

      const record: any = {
        id: passId,
        date: todayIst,
        studentId: studentObj?.Student_ID ? String(studentObj.Student_ID) : sId,
        studentName: String(studentObj?.Student_Name || b.studentName || sId),
        className: String(studentObj?.Class || b.className || ''),
        rollNumber: String(studentObj?.Roll_Number || ''),
        fatherName: String(studentObj?.Father_Name || ''),
        parentMobile: String(studentObj?.Parent_Mobile || parent?.mobile || ''),
        studentPhoto: String(studentObj?.Student_Photo || ''),
        pickupPersonName,
        pickupRelation,
        pickupMobile,
        reason,
        requestSource: isGuardWalkIn ? 'guard_walkin' : staff ? 'staff' : 'parent',
        status: isDirectStaffApprove ? 'Approved' : 'Pending',
        otpCode,
        otpExpiresAtMs,
        otpExpiresAt,
        qrToken,
        wrongAttempts: 0,
        locked: false,
        requestedBy: staff ? `${staff.name} (${staff.portalType})` : `Parent (${parent?.mobile || ''})`,
        requestedAt: nowIst,
        approvedBy: isDirectStaffApprove ? (isGuardWalkIn ? `Walk-In OTP (${staff?.name || 'Guard'})` : staff?.name || 'Staff') : '',
        approvedAt: isDirectStaffApprove ? nowIst : '',
        otpDeliveryChannel: 'in_app_push',
        smsProviderStatus: 'not_used',
        pushSentCount: 0,
        updatedAt: nowIst,
      };

      if (isDirectStaffApprove) {
        const smsRes = await sendOptionalPaidSmsOrWhatsappOtp(record);
        record.otpDeliveryChannel = smsRes.channel;
        record.smsProviderStatus = smsRes.providerStatus;

        const pushSent = await dispatchGatePassPushToStudent({
          studentId: record.studentId,
          parentMobile: record.parentMobile,
          title: `🔐 Gate Pass OTP: ${record.otpCode} (${record.studentName})`,
          body: `${record.pickupPersonName} (${record.pickupRelation}) स्कूल से ${record.studentName} को ले जाने के लिए OTP मांग रहे हैं। वैध: ${otpExpiresAt.slice(11, 16)} तक।`,
          tag: `gatepass-otp-${record.id}`,
        });
        record.pushSentCount = pushSent;
      }

      gatePassesStore = [record, ...gatePassesStore];
      saveGatePassesCache();

      forwardToGoogleAppsScript({
        action: 'saveGatePass',
        gatePass: record,
        appsScriptUrl: targetUrl,
      }).catch(() => {});

      broadcastGatePassEvent('gatePassRequested', record.id);

      const callerType = staff ? staff.portalType : 'parent';
      return res.json({
        success: true,
        config: getPublicGatePassConfig(),
        pass: sanitizeGatePassForCaller(record, callerType === 'driver' ? 'teacher' : callerType),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Gate pass request failed' });
    }
  });

  app.post('/api/gate-passes/:id/approve', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && !(staff.portalType === 'teacher' && gatePassConfigStore.allowTeacherApproval))) {
        return res.status(403).json({ success: false, error: 'Gate Pass Approve करने की अनुमति केवल Manager या Teacher को है।' });
      }
      const passId = String(req.params.id || '').trim();
      const idx = gatePassesStore.findIndex((p) => p.id === passId);
      if (idx === -1) {
        return res.status(404).json({ success: false, error: 'Gate Pass नहीं मिला' });
      }
      const existing = gatePassesStore[idx];
      if (existing.status === 'Exited') {
        return res.status(400).json({ success: false, error: 'यह पास पहले ही उपयोग हो चुका है।' });
      }

      const nowMs = Date.now();
      const nowIst = getLocalTimestampIST();
      const expiryMinutes = gatePassConfigStore.otpExpiryMinutes || 15;
      const otpExpiresAtMs = nowMs + expiryMinutes * 60 * 1000;
      const otpExpiresAt = getLocalTimestampIST(new Date(otpExpiresAtMs));
      const otpCode = String(crypto.randomInt(100000, 999999));
      const schoolCode = getServerSchoolProfile().schoolCode || 'EVS';
      const qrToken = `${schoolCode}-GATEPASS:${passId}:${crypto.createHmac('sha256', STAFF_SESSION_SECRET).update(`${passId}:${existing.studentId}:${otpCode}`).digest('hex').slice(0, 10)}`;

      const updated: any = {
        ...existing,
        status: 'Approved',
        otpCode,
        otpExpiresAtMs,
        otpExpiresAt,
        qrToken,
        wrongAttempts: 0,
        locked: false,
        approvedBy: staff.name || staff.portalType,
        approvedAt: nowIst,
        updatedAt: nowIst,
      };

      const smsRes = await sendOptionalPaidSmsOrWhatsappOtp(updated);
      updated.otpDeliveryChannel = smsRes.channel;
      updated.smsProviderStatus = smsRes.providerStatus;
      updated.pushSentCount = await dispatchGatePassPushToStudent({
        studentId: updated.studentId,
        parentMobile: updated.parentMobile,
        title: `✅ Gate Pass मंजूर — OTP: ${updated.otpCode}`,
        body: `${updated.studentName} का Early Gate Pass (${updated.id}) मंजूर हो गया है। गेट पर OTP ${updated.otpCode} या QR दिखाएं।`,
        tag: `gatepass-approved-${updated.id}`,
      });

      gatePassesStore[idx] = updated;
      saveGatePassesCache();
      forwardToGoogleAppsScript({
        action: 'saveGatePass',
        gatePass: updated,
        appsScriptUrl: resolveTargetAppsScriptUrl(req),
      }).catch(() => {});
      broadcastGatePassEvent('gatePassApproved', updated.id);

      return res.json({ success: true, pass: updated });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Approve failed' });
    }
  });

  app.post('/api/gate-passes/:id/reject', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (!staff || (staff.portalType !== 'manager' && staff.portalType !== 'teacher')) {
        return res.status(403).json({ success: false, error: 'Unauthorized' });
      }
      const passId = String(req.params.id || '').trim();
      const idx = gatePassesStore.findIndex((p) => p.id === passId);
      if (idx === -1) return res.status(404).json({ success: false, error: 'Gate Pass नहीं मिला' });
      const existing = gatePassesStore[idx];
      if (existing.status === 'Exited') {
        return res.status(400).json({ success: false, error: 'बच्चा पहले ही निकल चुका है।' });
      }
      const nowIst = getLocalTimestampIST();
      const updated = {
        ...existing,
        status: 'Rejected',
        rejectedBy: staff.name || staff.portalType,
        rejectedReason: String(req.body?.reason || 'अस्वीकृत (Rejected by School)').trim(),
        updatedAt: nowIst,
      };
      gatePassesStore[idx] = updated;
      saveGatePassesCache();

      dispatchGatePassPushToStudent({
        studentId: updated.studentId,
        parentMobile: updated.parentMobile,
        title: `❌ Gate Pass अस्वीकृत (${updated.studentName})`,
        body: `कारण: ${updated.rejectedReason}`,
        tag: `gatepass-rejected-${updated.id}`,
      }).catch(() => {});

      forwardToGoogleAppsScript({
        action: 'saveGatePass',
        gatePass: updated,
        appsScriptUrl: resolveTargetAppsScriptUrl(req),
      }).catch(() => {});
      broadcastGatePassEvent('gatePassRejected', updated.id);
      return res.json({ success: true, pass: updated });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Reject failed' });
    }
  });

  app.post('/api/gate-passes/:id/resend-otp', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      if (!staff || !['guard', 'manager', 'teacher'].includes(staff.portalType)) {
        return res.status(403).json({ success: false, error: 'Unauthorized' });
      }
      const passId = String(req.params.id || '').trim();
      const idx = gatePassesStore.findIndex((p) => p.id === passId);
      if (idx === -1) return res.status(404).json({ success: false, error: 'Gate Pass नहीं मिला' });
      const existing = gatePassesStore[idx];
      if (existing.status === 'Exited' || existing.status === 'Rejected') {
        return res.status(400).json({ success: false, error: 'इस पास के लिए नया OTP नहीं भेजा जा सकता।' });
      }

      const nowMs = Date.now();
      const nowIst = getLocalTimestampIST();
      const expiryMinutes = gatePassConfigStore.otpExpiryMinutes || 15;
      const otpExpiresAtMs = nowMs + expiryMinutes * 60 * 1000;
      const otpExpiresAt = getLocalTimestampIST(new Date(otpExpiresAtMs));
      const otpCode = String(crypto.randomInt(100000, 999999));
      const schoolCode = getServerSchoolProfile().schoolCode || 'EVS';
      const qrToken = `${schoolCode}-GATEPASS:${passId}:${crypto.createHmac('sha256', STAFF_SESSION_SECRET).update(`${passId}:${existing.studentId}:${otpCode}`).digest('hex').slice(0, 10)}`;

      const updated: any = {
        ...existing,
        status: 'Approved',
        otpCode,
        otpExpiresAtMs,
        otpExpiresAt,
        qrToken,
        wrongAttempts: 0,
        locked: false,
        updatedAt: nowIst,
      };
      const smsRes = await sendOptionalPaidSmsOrWhatsappOtp(updated);
      updated.otpDeliveryChannel = smsRes.channel;
      updated.smsProviderStatus = smsRes.providerStatus;
      updated.pushSentCount = await dispatchGatePassPushToStudent({
        studentId: updated.studentId,
        parentMobile: updated.parentMobile,
        title: `🔐 नया Gate Pass OTP: ${updated.otpCode}`,
        body: `${updated.studentName} के गेट पास (${updated.id}) का नया OTP ${updated.otpCode} है। वैध: ${otpExpiresAt.slice(11, 16)} तक।`,
        tag: `gatepass-resend-${updated.id}-${Date.now()}`,
      });
      gatePassesStore[idx] = updated;
      saveGatePassesCache();
      broadcastGatePassEvent('gatePassOtpResent', updated.id);

      const callerType = staff.portalType === 'guard' ? 'guard' : staff.portalType === 'manager' ? 'manager' : 'teacher';
      return res.json({ success: true, pass: sanitizeGatePassForCaller(updated, callerType) });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Resend OTP failed' });
    }
  });

  app.post('/api/gate-passes/verify', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const staff = verifyStaffSessionToken(req);
      const canVerify =
        staff &&
        (staff.portalType === 'guard' ||
          staff.portalType === 'manager' ||
          (staff.portalType === 'teacher' && gatePassConfigStore.allowTeacherVerifyExit));
      if (!canVerify || !staff) {
        return res.status(403).json({ success: false, error: 'Gate Exit Verify करने का अधिकार केवल Guard / Manager / Teacher को है।' });
      }

      expireStaleGatePassesInMemory();
      const b = req.body || {};
      const cleanOtp = String(b.otpCode || '').replace(/\D/g, '').trim();
      const cleanQr = String(b.qrToken || '').trim();
      const targetPassId = String(b.passId || '').trim();
      const confirmExit = b.confirmExit !== false;

      if (!cleanOtp && !cleanQr) {
        return res.status(400).json({ success: false, error: 'कृपया 6-अंकीय OTP डालें या Gate Pass QR स्कैन करें।' });
      }

      let idx = -1;
      if (cleanQr) {
        idx = gatePassesStore.findIndex(
          (p) => p.qrToken && p.qrToken.toLowerCase() === cleanQr.toLowerCase()
        );
        if (idx === -1) {
          // Also match GP-xxxx ID embedded inside QR
          const gpMatch = cleanQr.match(/(GP-[A-Z0-9-]+)/i);
          if (gpMatch) {
            const gId = gpMatch[1].toUpperCase();
            idx = gatePassesStore.findIndex((p) => String(p.id || '').toUpperCase() === gId && p.qrToken === cleanQr);
          }
        }
      } else if (targetPassId) {
        idx = gatePassesStore.findIndex((p) => p.id === targetPassId);
      } else if (cleanOtp) {
        idx = gatePassesStore.findIndex(
          (p) => p.status === 'Approved' && !p.locked && String(p.otpCode || '') === cleanOtp
        );
      }

      if (idx === -1) {
        if (targetPassId) {
          return res.status(404).json({ success: false, error: 'यह Gate Pass रिकॉर्ड में नहीं मिला।' });
        }
        return res.status(400).json({ success: false, error: 'अमान्य OTP या QR कोड! कृपया सही 6-अंकीय OTP जांचें।' });
      }

      const gp = gatePassesStore[idx];
      if (gp.status === 'Exited') {
        return res.status(400).json({
          success: false,
          error: `यह पास पहले ही ${gp.exitTime || ''} पर इस्तेमाल हो चुका है (${gp.verifiedBy || 'Staff'}).`,
        });
      }
      if (gp.status === 'Rejected') {
        return res.status(400).json({ success: false, error: 'यह Gate Pass अस्वीकृत (Rejected) है।' });
      }
      if (gp.status === 'Pending') {
        return res.status(400).json({ success: false, error: 'यह Gate Pass अभी Teacher/Manager द्वारा Approve नहीं हुआ है।' });
      }
      if (gp.locked) {
        return res.status(423).json({ success: false, error: 'गलत OTP सीमा पार होने के कारण यह पास लॉक हो गया है। नया OTP भेजें।' });
      }
      if (Number(gp.otpExpiresAtMs) > 0 && Date.now() > Number(gp.otpExpiresAtMs)) {
        gatePassesStore[idx] = { ...gp, status: 'Expired', updatedAt: getLocalTimestampIST() };
        saveGatePassesCache();
        return res.status(400).json({ success: false, error: 'इस Gate Pass का समय (15 मिनट) समाप्त हो चुका है। कृपया नया OTP भेजें।' });
      }

      // Verify OTP if verifying by OTP
      if (!cleanQr && cleanOtp !== String(gp.otpCode || '')) {
        const nextAttempts = Number(gp.wrongAttempts || 0) + 1;
        const maxAtt = gatePassConfigStore.maxWrongAttempts || 5;
        const nowLocked = nextAttempts >= maxAtt;
        gatePassesStore[idx] = {
          ...gp,
          wrongAttempts: nextAttempts,
          locked: nowLocked,
          updatedAt: getLocalTimestampIST(),
        };
        saveGatePassesCache();
        return res.status(400).json({
          success: false,
          remainingAttempts: Math.max(0, maxAtt - nextAttempts),
          error: nowLocked
            ? 'कई बार गलत OTP डालने से यह पास लॉक हो गया है! कृपया नया OTP जनरेट करें।'
            : `गलत OTP! ${Math.max(0, maxAtt - nextAttempts)} प्रयास शेष हैं।`,
        });
      }

      if (!confirmExit) {
        return res.json({
          success: true,
          previewOnly: true,
          pass: gp,
        });
      }

      const nowIst = getLocalTimestampIST();
      const updated = {
        ...gp,
        status: 'Exited',
        verifiedBy: staff.name || staff.portalType,
        verifiedRole: staff.portalType,
        exitTime: nowIst,
        updatedAt: nowIst,
      };
      gatePassesStore[idx] = updated;
      saveGatePassesCache();

      dispatchGatePassPushToStudent({
        studentId: updated.studentId,
        parentMobile: updated.parentMobile,
        title: `🏫 Gate Exit Confirmation (${updated.studentName})`,
        body: `${updated.studentName} को ${nowIst.slice(11, 16)} बजे ${updated.pickupPersonName} (${updated.pickupRelation}) के साथ सुरक्षित छुट्टी दे दी गई है। Verified by: ${updated.verifiedBy}`,
        tag: `gatepass-exit-${updated.id}`,
      }).catch(() => {});

      forwardToGoogleAppsScript({
        action: 'saveGatePass',
        gatePass: updated,
        appsScriptUrl: resolveTargetAppsScriptUrl(req),
      }).catch(() => {});

      broadcastGatePassEvent('gatePassExited', updated.id);
      return res.json({ success: true, previewOnly: false, pass: updated });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Verification failed' });
    }
  });

  app.get('/api/fee-recovery/bundle', async (req, res) => {
    const force = req.query.refresh === '1' || req.query.fresh === '1';
    const targetUrl = resolveTargetAppsScriptUrl(req);
    const sheetSynced = await syncFeeRecoveryFromGoogleSheet(force, targetUrl);
    const session = verifyStaffSessionToken(req);

    let followups = feeFollowupsStore;
    let installments = feeInstallmentsStore;
    let auditLogs = feeAuditLogsStore;

    if (session && session.effectiveRole === 'none') {
      followups = [];
      installments = [];
      auditLogs = [];
    } else if (session && session.effectiveRole !== 'admin') {
      // Non-admin cannot view raw sensitive audit logs; if class_teacher, scope followups/installments
      auditLogs = [];
      if (session.effectiveRole === 'class_teacher') {
        const assignedTokens = session.assignedClass
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        if (assignedTokens.length > 0) {
          followups = feeFollowupsStore.filter((f) => {
            const cls = String(f.className || '').trim().toLowerCase();
            return assignedTokens.some((t) => cls === t || cls.includes(t) || t.includes(cls)) ||
              String(f.createdById || '').toLowerCase() === session.userId.toLowerCase();
          });
          installments = feeInstallmentsStore.filter((p) => {
            const cls = String(p.className || '').trim().toLowerCase();
            return assignedTokens.some((t) => cls === t || cls.includes(t) || t.includes(cls));
          });
        }
      }
    }

    return res.json({
      success: true,
      sheetSynced,
      config: feeRecoveryConfigStore,
      followups,
      installments,
      targets: feeRecoveryTargetsStore,
      auditLogs,
    });
  });

  app.post('/api/fee-recovery/config', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const session = verifyStaffSessionToken(req);
      if (!session || session.effectiveRole !== 'admin') {
        return res.status(403).json({
          success: false,
          error: 'केवल अधिकृत Manager/Admin ही Fee Recovery या Fee Incharge रोल चालू/बंद कर सकते हैं।',
        });
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const body = req.body || {};
      const prevSummary = `global:${feeRecoveryConfigStore.globalTeacherRecoveryEnabled}, roles:${JSON.stringify(feeRecoveryConfigStore.staffRoles)}`;
      const nextGlobal = typeof body.globalTeacherRecoveryEnabled === 'boolean'
        ? body.globalTeacherRecoveryEnabled
        : feeRecoveryConfigStore.globalTeacherRecoveryEnabled;
      const nextStaffRoles: Record<string, 'off' | 'class_teacher' | 'fee_incharge'> = {
        ...feeRecoveryConfigStore.staffRoles,
      };
      if (body.staffRoles && typeof body.staffRoles === 'object') {
        for (const [k, v] of Object.entries(body.staffRoles)) {
          const cleanKey = String(k || '').trim().toLowerCase();
          if (!cleanKey) continue;
          if (v === 'off' || v === 'class_teacher' || v === 'fee_incharge') {
            nextStaffRoles[cleanKey] = v;
          }
        }
      }
      if (body.targetUserKey && (body.role === 'off' || body.role === 'class_teacher' || body.role === 'fee_incharge')) {
        nextStaffRoles[String(body.targetUserKey).trim().toLowerCase()] = body.role;
      }

      feeRecoveryConfigStore = {
        globalTeacherRecoveryEnabled: nextGlobal,
        staffRoles: nextStaffRoles,
        updatedBy: session.name || String(body.updatedBy || 'Manager'),
        updatedAt: getLocalTimestampIST(),
      };
      saveFeeRecoveryConfigCache();

      const auditEntry = appendServerFeeAuditLog({
        action: 'ROLE_CHANGE',
        reason: String(body.reason || (body.targetUserName ? `${body.targetUserName} का रोल -> ${body.role}` : 'Teacher Fee Recovery access updated')),
        beforeSummary: prevSummary,
        afterSummary: `global:${nextGlobal}, roles:${JSON.stringify(nextStaffRoles)}`,
        actorName: session.name || 'Manager',
        actorId: session.userId,
        actorRole: 'admin',
      });

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveFeeRecoveryConfig',
        config: feeRecoveryConfigStore,
        audit: auditEntry,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'fee_recovery',
        action: 'config',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        config: feeRecoveryConfigStore,
        auditLog: auditEntry,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to update recovery config' });
    }
  });

  app.post('/api/fee-recovery/followups', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const session = verifyStaffSessionToken(req);
      if (!session || session.effectiveRole === 'none') {
        return res.status(403).json({
          success: false,
          error: 'आपका Fee Recovery एक्सेस अभी बंद है। कृपया Manager/Admin से अनुमति लें।',
        });
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const item = req.body?.followup || req.body;
      if (!item || !item.studentId) {
        return res.status(400).json({ success: false, error: 'studentId required' });
      }
      if (session.effectiveRole === 'class_teacher' && session.assignedClass) {
        const assignedTokens = session.assignedClass.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        const cls = String(item.className || '').trim().toLowerCase();
        if (assignedTokens.length > 0 && cls && !assignedTokens.some((t) => cls === t || cls.includes(t) || t.includes(cls))) {
          return res.status(403).json({ success: false, error: 'Class Teachers केवल अपनी आवंटित कक्षा का ही फॉलो-अप दर्ज कर सकते हैं।' });
        }
      }

      const nowIst = getLocalTimestampIST();
      const saved = {
        id: String(item.id || `FUP-${item.studentId}-${Date.now().toString(36)}`),
        studentId: String(item.studentId).trim(),
        studentName: String(item.studentName || item.studentId).trim(),
        className: String(item.className || '').trim(),
        fatherName: String(item.fatherName || '').trim(),
        parentMobile: String(item.parentMobile || '').trim(),
        channel: item.channel === 'WhatsApp' || item.channel === 'Office Visit' ? item.channel : 'Call',
        status: String(item.status || 'Called').trim(),
        outcomeNote: String(item.outcomeNote || '').trim(),
        nextFollowUpDate: String(item.nextFollowUpDate || '').trim().slice(0, 10),
        dueAtContact: Math.max(0, Number(item.dueAtContact || 0)),
        promisedAmount: item.promisedAmount ? Math.max(0, Number(item.promisedAmount)) : undefined,
        promisedDate: item.promisedDate ? String(item.promisedDate).trim().slice(0, 10) : undefined,
        createdBy: session.name || String(item.createdBy || 'Staff'),
        createdById: session.userId || String(item.createdById || ''),
        createdByRole: session.effectiveRole,
        createdAt: String(item.createdAt || nowIst),
      };
      feeFollowupsStore = [saved, ...feeFollowupsStore.filter((f) => f.id !== saved.id)].slice(0, 1200);
      saveFeeFollowupsCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveFeeFollowup',
        followup: saved,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'fee_recovery',
        action: 'followup',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        followup: saved,
        followups: feeFollowupsStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to save follow-up' });
    }
  });

  app.post('/api/fee-recovery/installments', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const session = verifyStaffSessionToken(req);
      if (!session || session.effectiveRole === 'none') {
        return res.status(403).json({
          success: false,
          error: 'आपका Fee Recovery एक्सेस अभी बंद है।',
        });
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const plan = req.body?.plan || req.body;
      if (!plan || !plan.studentId || !Array.isArray(plan.installments)) {
        return res.status(400).json({ success: false, error: 'Invalid installment plan' });
      }
      const nowIst = getLocalTimestampIST();
      const saved = {
        ...plan,
        id: String(plan.id || `INS-${plan.studentId}-${Date.now().toString(36)}`),
        studentId: String(plan.studentId).trim(),
        createdBy: String(plan.createdBy || session.name || 'Staff'),
        createdById: String(plan.createdById || session.userId || ''),
        createdAt: String(plan.createdAt || nowIst),
        updatedAt: nowIst,
      };
      feeInstallmentsStore = [saved, ...feeInstallmentsStore.filter((p) => p.id !== saved.id)].slice(0, 600);
      saveFeeInstallmentsCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveFeeInstallmentPlan',
        plan: saved,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'fee_recovery',
        action: 'installment',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        plan: saved,
        installments: feeInstallmentsStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to save installment plan' });
    }
  });

  app.post('/api/fee-recovery/targets', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const session = verifyStaffSessionToken(req);
      if (!session || session.effectiveRole !== 'admin') {
        return res.status(403).json({ success: false, error: 'केवल Manager/Admin ही Recovery Targets सेट कर सकते हैं।' });
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const t = req.body?.target || req.body;
      if (!t || !t.monthKey || !t.scopeKey) {
        return res.status(400).json({ success: false, error: 'monthKey and scopeKey required' });
      }
      const nowIst = getLocalTimestampIST();
      const saved = {
        id: String(t.id || `TGT-${t.monthKey}-${t.scopeType || 'Class'}-${t.scopeKey}`),
        monthKey: String(t.monthKey).trim(),
        scopeType: t.scopeType === 'School' || t.scopeType === 'Staff' ? t.scopeType : 'Class',
        scopeKey: String(t.scopeKey).trim(),
        scopeLabel: String(t.scopeLabel || t.scopeKey).trim(),
        targetAmount: Math.max(0, Math.round(Number(t.targetAmount) || 0)),
        updatedBy: session.name || 'Manager',
        updatedAt: nowIst,
      };
      feeRecoveryTargetsStore = [saved, ...feeRecoveryTargetsStore.filter((x) => x.id !== saved.id)];
      saveFeeRecoveryTargetsCache();

      const gasResult = await forwardToGoogleAppsScript({
        action: 'saveRecoveryTarget',
        target: saved,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'fee_recovery',
        action: 'target',
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        target: saved,
        targets: feeRecoveryTargetsStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to save target' });
    }
  });

  app.post('/api/fee-recovery/reverse-receipt', async (req, res) => {
    try {
      if (!verifyMutationOriginOrHeader(req)) {
        return res.status(403).json({ success: false, error: 'Forbidden origin' });
      }
      const session = verifyStaffSessionToken(req);
      if (!session || session.effectiveRole !== 'admin') {
        return res.status(403).json({
          success: false,
          error: 'केवल अधिकृत Manager/Admin ही रसीद रिवर्स (Reverse) कर सकते हैं।',
        });
      }
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const body = req.body || {};
      const receiptNo = String(body.receiptNumber || body.receipt_no || '').trim();
      const studentId = String(body.studentId || body.student_id || '').trim();
      const studentName = String(body.studentName || '').trim();
      const reason = String(body.reason || '').trim();
      const amountBefore = Number(body.amountBefore || 0);
      if (!receiptNo || !reason) {
        return res.status(400).json({ success: false, error: 'रसीद संख्या और रिवर्स करने का कारण अनिवार्य है।' });
      }

      const nowIst = getLocalTimestampIST();
      const auditEntry = appendServerFeeAuditLog({
        action: 'REVERSE',
        receiptNumber: receiptNo,
        studentId,
        studentName,
        amountBefore,
        amountAfter: 0,
        reason,
        beforeSummary: `Paid ₹${amountBefore} (${String(body.paymentMode || '')})`,
        afterSummary: `REVERSED by ${session.name} (${nowIst})`,
        actorName: session.name || 'Manager',
        actorId: session.userId,
        actorRole: 'admin',
      });

      const gasResult = await forwardToGoogleAppsScript({
        action: 'reverseFeeReceipt',
        receipt_no: receiptNo,
        student_id: studentId,
        reason,
        reversed_by: session.name || 'Manager',
        reversed_at: nowIst,
        audit: auditEntry,
        appsScriptUrl: targetUrl,
      });

      const broadcastMsg = JSON.stringify({
        type: 'APP_DATA_UPDATED',
        entity: 'fee',
        action: 'reverseFeeReceipt',
        details: { receiptNo, studentId },
        timestamp: Date.now(),
      });
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(broadcastMsg);
      }

      return res.json({
        success: true,
        sheetSynced: gasResult.ok,
        auditLog: auditEntry,
        auditLogs: feeAuditLogsStore,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to reverse receipt' });
    }
  });

  // =========================================================================
  // REAL ROAD-SNAPPED ROUTING PROXY (OSRM Germany + Project OSRM Fallback)
  // Prevents browser CORS / 429 bursts and NEVER caches failed straight lines
  // =========================================================================
  const roadRouteServerCache = new Map<
    string,
    {
      roadCoordinates: [number, number][];
      distanceKm: number;
      durationMinutes: number;
      isSnappedToRoad: boolean;
      provider: string;
      cachedAt: number;
    }
  >();

  const OSRM_PROVIDERS = [
    { name: 'osm-de', baseUrl: 'https://routing.openstreetmap.de/routed-car/route/v1/driving' },
    { name: 'project-osrm', baseUrl: 'https://router.project-osrm.org/route/v1/driving' },
  ];

  async function queryOsrmProvider(
    coordsPath: string,
    provider: { name: string; baseUrl: string }
  ): Promise<{
    roadCoordinates: [number, number][];
    distanceKm: number;
    durationMinutes: number;
    provider: string;
  } | null> {
    const url = `${provider.baseUrl}/${coordsPath}?overview=full&geometries=geojson&continue_straight=false`;
    try {
      const response = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'EVS-School-Van-Tracker/1.0',
        },
        signal: AbortSignal.timeout(9000),
      });
      if (!response.ok) return null;
      const data: any = await response.json();
      if (data?.code === 'Ok' && Array.isArray(data?.routes) && data.routes[0]?.geometry?.coordinates?.length > 0) {
        const route = data.routes[0];
        const leafletCoords: [number, number][] = route.geometry.coordinates.map(
          (c: [number, number]) => [Number(c[1]), Number(c[0])]
        );
        return {
          roadCoordinates: leafletCoords,
          distanceKm: Math.round(((Number(route.distance) || 0) / 1000) * 100) / 100,
          durationMinutes: Math.round(((Number(route.duration) || 0) / 60) * 10) / 10,
          provider: provider.name,
        };
      }
    } catch {}
    return null;
  }

  async function computeRoadSnappedRoute(rawWaypoints: Array<{ lat: number; lng: number }>) {
    const cleanWaypoints: Array<{ lat: number; lng: number }> = [];
    for (const pt of rawWaypoints) {
      const lat = Number(pt?.lat);
      const lng = Number(pt?.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (cleanWaypoints.length > 0) {
        const prev = cleanWaypoints[cleanWaypoints.length - 1];
        if (getHaversineDistanceMeters(prev.lat, prev.lng, lat, lng) < 12) continue;
      }
      cleanWaypoints.push({ lat, lng });
    }

    if (cleanWaypoints.length < 2) {
      return {
        roadCoordinates: cleanWaypoints.map((w) => [w.lat, w.lng] as [number, number]),
        distanceKm: 0,
        durationMinutes: 0,
        isSnappedToRoad: false,
        provider: 'none',
      };
    }

    const cacheKey = cleanWaypoints.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(';');
    const cached = roadRouteServerCache.get(cacheKey);
    if (cached && cached.isSnappedToRoad && Date.now() - cached.cachedAt < 1000 * 60 * 60 * 12) {
      return {
        roadCoordinates: cached.roadCoordinates,
        distanceKm: cached.distanceKm,
        durationMinutes: cached.durationMinutes,
        isSnappedToRoad: true,
        provider: `${cached.provider}-cached`,
      };
    }

    // Detour guard: reject absurd highway detours when OSRM is >= 1.8x longer than direct distance
    const isDetour = (straightKm: number, roadKm: number) => straightKm >= 0.5 && roadKm > straightKm * 1.8;
    let totalStraightKm = 0;
    for (let i = 1; i < cleanWaypoints.length; i++) {
      totalStraightKm +=
        getHaversineDistanceMeters(
          cleanWaypoints[i - 1].lat,
          cleanWaypoints[i - 1].lng,
          cleanWaypoints[i].lat,
          cleanWaypoints[i].lng
        ) / 1000;
    }

    // 1. Single multi-waypoint query for the entire route (follows true connected roads in 1 API call)
    const fullCoordsPath = cleanWaypoints.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
    for (const provider of OSRM_PROVIDERS) {
      const res = await queryOsrmProvider(fullCoordsPath, provider);
      if (res && res.roadCoordinates.length >= 2) {
        if (!isDetour(totalStraightKm, res.distanceKm)) {
          const payload = {
            ...res,
            isSnappedToRoad: true,
            detourRejected: false,
            detourLegsCount: 0,
          };
          roadRouteServerCache.set(cacheKey, { ...payload, cachedAt: Date.now() });
          return payload;
        }
        // Excessive highway detour detected — fall through to per-leg check!
        break;
      }
    }

    // 2. Leg-by-leg sequential fallback with per-leg detour guard
    const mergedCoords: [number, number][] = [];
    let totalDist = 0;
    let totalDur = 0;
    let snappedLegs = 0;
    let detourLegsCount = 0;
    let totalLegs = 0;

    for (let i = 0; i < cleanWaypoints.length - 1; i++) {
      const start = cleanWaypoints[i];
      const end = cleanWaypoints[i + 1];
      const distMeters = getHaversineDistanceMeters(start.lat, start.lng, end.lat, end.lng);
      const straightDistKm = distMeters / 1000;
      totalLegs++;

      if (distMeters < 40) {
        snappedLegs++;
        const seg: [number, number][] = [[start.lat, start.lng], [end.lat, end.lng]];
        if (i === 0) mergedCoords.push(...seg);
        else mergedCoords.push(...seg.slice(1));
        totalDist += straightDistKm;
        totalDur += 0.1;
        continue;
      }

      const legPath = `${start.lng.toFixed(6)},${start.lat.toFixed(6)};${end.lng.toFixed(6)},${end.lat.toFixed(6)}`;
      let legRes = null;
      for (const provider of OSRM_PROVIDERS) {
        legRes = await queryOsrmProvider(legPath, provider);
        if (legRes) break;
      }

      if (legRes && !isDetour(straightDistKm, legRes.distanceKm)) {
        snappedLegs++;
        totalDist += legRes.distanceKm;
        totalDur += legRes.durationMinutes;
        if (i === 0) mergedCoords.push(...legRes.roadCoordinates);
        else mergedCoords.push(...legRes.roadCoordinates.slice(1));
      } else {
        if (legRes && isDetour(straightDistKm, legRes.distanceKm)) {
          detourLegsCount++;
        }
        const estRoadKm = straightDistKm * 1.15;
        totalDist += estRoadKm;
        totalDur += (estRoadKm / 25) * 60;
        const seg: [number, number][] = [[start.lat, start.lng], [end.lat, end.lng]];
        if (i === 0) mergedCoords.push(...seg);
        else mergedCoords.push(...seg.slice(1));
      }
    }

    const fullySnapped = snappedLegs === totalLegs && totalLegs > 0 && detourLegsCount === 0;
    const anySnapped = snappedLegs > 0 && detourLegsCount === 0;
    const result = {
      roadCoordinates: mergedCoords,
      distanceKm: Math.round(totalDist * 100) / 100,
      durationMinutes: Math.round(totalDur * 10) / 10,
      isSnappedToRoad: anySnapped,
      detourRejected: detourLegsCount > 0,
      detourLegsCount,
      provider: detourLegsCount > 0 ? 'detour-guarded' : fullySnapped ? 'leg-osrm' : anySnapped ? 'partial-osrm' : 'fallback',
    };

    // Only cache if EVERY leg snapped cleanly to real roads with no detour rejection
    if (fullySnapped) {
      roadRouteServerCache.set(cacheKey, { ...result, cachedAt: Date.now() });
    }

    return result;
  }

  app.post('/api/road-route', async (req, res) => {
    try {
      const waypoints = Array.isArray(req.body?.waypoints) ? req.body.waypoints : [];
      const result = await computeRoadSnappedRoute(waypoints);
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Road routing failed' });
    }
  });

  app.get('/api/road-route', async (req, res) => {
    try {
      const raw = String(req.query.waypoints || '').trim();
      const waypoints = raw
        .split(';')
        .map((pair) => {
          const [latStr, lngStr] = pair.split(',');
          return { lat: parseFloat(latStr), lng: parseFloat(lngStr) };
        })
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
      const result = await computeRoadSnappedRoute(waypoints);
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Road routing failed' });
    }
  });

  // Public per-school logo endpoint for PWA Home Screen icons, favicons & Apple touch icons
  app.get('/api/school-logo', async (_req, res) => {
    try {
      const dbCfg = await hydrateSchoolProfileFromSupabase(false);
      const prof = dbCfg ? { ...getServerSchoolProfile(), ...dbCfg } : getServerSchoolProfile();
      const rawLogo = String(prof.schoolLogoUrl || '').trim();

      if (rawLogo.startsWith('data:image/')) {
        const match = rawLogo.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/);
        if (match) {
          const mime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
          const buf = Buffer.from(match[2], 'base64');
          res.setHeader('Content-Type', mime);
          res.setHeader('Cache-Control', 'public, max-age=300');
          return res.status(200).send(buf);
        }
      }

      if (rawLogo && /^https?:\/\//i.test(rawLogo)) {
        res.setHeader('Cache-Control', 'no-cache');
        return res.redirect(302, rawLogo);
      }

      // Dynamic monogram fallback using THIS school's own short name/code (never leaks "EVS" to other schools)
      const safeInitials = String(prof.schoolCode || prof.schoolShortName || 'SCH')
        .replace(/[^A-Za-z0-9]/g, '')
        .toUpperCase()
        .slice(0, 5) || 'SCH';
      const safeTitle = String(prof.schoolDisplayName || 'School Portal')
        .replace(/[<>&"']/g, '')
        .toUpperCase()
        .slice(0, 26);
      const fontSize = safeInitials.length <= 3 ? 96 : safeInitials.length === 4 ? 76 : 62;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0c2340"/>
      <stop offset="100%" stop-color="#13325b"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <circle cx="256" cy="228" r="142" fill="none" stroke="#fbbf24" stroke-width="10"/>
  <text x="256" y="256" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-weight="800" font-size="${fontSize}" fill="#fbbf24" text-anchor="middle">${safeInitials}</text>
  <text x="256" y="424" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-weight="700" font-size="22" fill="#e2e8f0" text-anchor="middle" letter-spacing="1.5">${safeTitle}</text>
</svg>`;
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.status(200).send(svg);
    } catch {
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      return res.status(200).send(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#0c2340"/><text x="256" y="280" font-family="system-ui,sans-serif" font-weight="800" font-size="92" fill="#fbbf24" text-anchor="middle">ERP</text></svg>`);
    }
  });

  // Dynamic Web App Manifest routes reflecting configured school branding & logo (plus query overrides for serverless/Vercel)
  app.get(['/manifest.json', '/manifest.webmanifest', '/api/manifest.json', '/api/manifest.webmanifest'], async (req, res) => {
    const dbCfg = await hydrateSchoolProfileFromSupabase(false);
    const prof = dbCfg ? { ...getServerSchoolProfile(), ...dbCfg } : getServerSchoolProfile();
    const rawName = String(req.query.name || '').replace(/[\r\n<>]/g, '').trim().slice(0, 80);
    const rawShort = String(req.query.short_name || '').replace(/[\r\n<>]/g, '').trim().slice(0, 24);
    const manifestName = rawName || `${prof.schoolDisplayName} Portal`;
    const manifestShort = rawShort || prof.pwaShortName;
    const descSchool = rawName ? rawName.replace(/\s+Portal$/i, '').trim() : prof.schoolDisplayName;
    const logoVal = String(prof.schoolLogoUrl || '').trim();
    const hasCustomLogo = Boolean(logoVal && logoVal !== '/icon.svg');
    const logoVersion = encodeURIComponent(String(prof.updatedAt || Date.now()).replace(/[^A-Za-z0-9]/g, '').slice(0, 16) || '1');
    const isEvsDefault = !hasCustomLogo && String(prof.schoolCode || '').toUpperCase() === 'EVS';

    let icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
    if (hasCustomLogo) {
      const dataMatch = logoVal.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,/);
      const detectedMime = dataMatch
        ? dataMatch[1] === 'image/jpg'
          ? 'image/jpeg'
          : dataMatch[1]
        : logoVal.toLowerCase().endsWith('.jpg') || logoVal.toLowerCase().endsWith('.jpeg')
        ? 'image/jpeg'
        : logoVal.toLowerCase().endsWith('.webp')
        ? 'image/webp'
        : 'image/png';
      const iconHref = `/api/school-logo?v=${logoVersion}`;
      icons = [
        { src: iconHref, sizes: '192x192', type: detectedMime, purpose: 'any' },
        { src: iconHref, sizes: '512x512', type: detectedMime, purpose: 'any' },
        { src: iconHref, sizes: '512x512', type: detectedMime, purpose: 'maskable' },
      ];
    } else if (isEvsDefault) {
      icons = [
        { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
        { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ];
    } else {
      const iconHref = `/api/school-logo?v=${logoVersion}`;
      icons = [
        { src: iconHref, sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        { src: iconHref, sizes: '512x512', type: 'image/svg+xml', purpose: 'maskable' },
      ];
    }

    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.json({
      id: '/',
      name: manifestName,
      short_name: manifestShort,
      description: `Official Web Portal for ${descSchool} featuring Parent Portal, Teacher Dashboard, Manager Dashboard, and Driver Portal with real-time GPS van tracking.`,
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'portrait',
      background_color: '#0c2340',
      theme_color: '#0c2340',
      categories: ['education', 'productivity', 'utilities'],
      icons,
    });
  });

  app.get('/.well-known/assetlinks.json', (_req, res) => {
    const prof = getServerSchoolProfile();
    const pkgName =
      String(process.env.ASSETLINKS_PACKAGE_NAME || '').trim() ||
      (prof.schoolCode === 'EVS' ? 'com.evspublicschool.app' : `com.school.${prof.schoolCode.toLowerCase()}.app`);
    const rawSha = String(process.env.ASSETLINKS_SHA256 || '').trim();
    if (rawSha) {
      const fingerprints = rawSha
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      return res.json([
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: pkgName,
            sha256_cert_fingerprints: fingerprints,
          },
        },
      ]);
    }
    const candidates = [
      path.join(process.cwd(), 'dist', '.well-known', 'assetlinks.json'),
      path.join(process.cwd(), 'public', '.well-known', 'assetlinks.json'),
    ];
    for (const filePath of candidates) {
      if (fs.existsSync(filePath)) {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        return res.sendFile(filePath);
      }
    }
    res.setHeader('Content-Type', 'application/json');
    return res.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: pkgName,
          sha256_cert_fingerprints: ['REPLACE_WITH_YOUR_PWABUILDER_SHA256_FINGERPRINT'],
        },
      },
    ]);
  });

  // =========================================================================
  // SUPABASE PHASE 1 (Admin-only, Read-Only Mirror from Google Sheets)
  // =========================================================================
  const requireSupabaseAdmin = (req: express.Request, res: express.Response): boolean => {
    const staff = verifyStaffSessionToken(req);
    if (!staff || staff.effectiveRole !== 'admin') {
      res.status(403).json({
        success: false,
        error: 'केवल अधिकृत Manager/Admin ही Supabase सेटअप व डेटा Import कर सकते हैं।',
      });
      return false;
    }
    return true;
  };

  app.get('/api/supabase/status', async (req, res) => {
    if (!requireSupabaseAdmin(req, res)) return;
    try {
      const [result, phase3] = await Promise.all([
        testSupabaseConnection(),
        testPhase3Storage(),
      ]);
      return res.json({ success: true, ...result, phase3 });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Supabase status check failed' });
    }
  });

  app.get('/api/supabase/schema-sql', (req, res) => {
    if (!requireSupabaseAdmin(req, res)) return;
    const scope = String(req.query?.scope || 'phase3').toLowerCase();
    const sql =
      scope === 'full'
        ? FULL_PHASE123_SCHEMA_SQL
        : scope === 'phase3'
        ? PHASE3_SCHEMA_SQL
        : scope === 'phase1'
        ? PHASE1_SCHEMA_SQL
        : PHASE2_SCHEMA_SQL;
    return res.json({
      success: true,
      scope,
      sql,
      phase1Sql: PHASE1_SCHEMA_SQL,
      phase2Sql: PHASE2_SCHEMA_SQL,
      phase3Sql: PHASE3_SCHEMA_SQL,
      fullSql: FULL_PHASE123_SCHEMA_SQL,
    });
  });

  app.post('/api/supabase/dual-write', (req, res) => {
    if (!verifyMutationOriginOrHeader(req)) {
      return res.status(403).json({ success: false, error: 'Forbidden origin' });
    }
    if (!requireSupabaseAdmin(req, res)) return;
    if (typeof req.body?.enabled !== 'boolean') {
      return res.status(400).json({ success: false, error: 'enabled (true/false) आवश्यक है' });
    }
    supabaseDualWriteOverride = Boolean(req.body.enabled);
    return res.json({
      success: true,
      dualWriteEnabled: isSupabaseDualWriteEnabled(),
      dualWriteStats: { ...supabaseDualWriteStats },
    });
  });

  app.post('/api/supabase/data-source', (req, res) => {
    if (!verifyMutationOriginOrHeader(req)) {
      return res.status(403).json({ success: false, error: 'Forbidden origin' });
    }
    if (!requireSupabaseAdmin(req, res)) return;
    const mode = String(req.body?.mode || '').trim().toLowerCase();
    if (mode !== 'supabase' && mode !== 'sheet') {
      return res.status(400).json({ success: false, error: 'mode केवल "supabase" या "sheet" हो सकता है' });
    }
    supabasePrimaryOverride = mode === 'supabase';
    invalidateServerSheetCache();
    cachedUsersForAuth.fetchedAt = 0;
    return res.json({
      success: true,
      dataSourceMode: getDataSourceMode(),
      supabasePrimaryEnabled: isSupabasePrimaryEnabled(),
      phaseATables: PHASE_A_TABLES,
    });
  });

  app.post('/api/supabase/test', async (req, res) => {
    if (!verifyMutationOriginOrHeader(req)) {
      return res.status(403).json({ success: false, error: 'Forbidden origin' });
    }
    if (!requireSupabaseAdmin(req, res)) return;
    try {
      const result = await testSupabaseConnection();
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Supabase connection test failed' });
    }
  });

  async function loadPhase1SourceRows(tableKey: Phase1TableKey, targetUrl: string): Promise<Record<string, any>[]> {
    const now = Date.now();
    if (tableKey === 'students') {
      const d = await fetchSheetDatasetServer('students', true, targetUrl);
      return Array.isArray(d?.rows) ? d.rows : [];
    }
    if (tableKey === 'fee_collection') {
      const d = await fetchSheetDatasetServer('fee_collection', true, targetUrl);
      return Array.isArray(d?.rows) ? d.rows : [];
    }
    if (tableKey === 'behavior_records') {
      const d = await fetchSheetDatasetServer('behavior', true, targetUrl);
      return Array.isArray(d?.rows) ? d.rows : [];
    }
    if (tableKey === 'app_users') {
      // Server-to-server read of Users sheet (preserves user fields inside Supabase without returning them to client)
      let rawUsers: any[] = [];
      try {
        const gvizUrl = `https://docs.google.com/spreadsheets/d/${SERVER_SPREADSHEET_ID}/gviz/tq?tqx=out:json&headers=1&sheet=${encodeURIComponent('Users')}&_t=${now}`;
        const gRes = await fetch(gvizUrl, { signal: AbortSignal.timeout(10000) });
        if (gRes.ok) {
          const txt = await gRes.text();
          if (txt && !txt.trim().startsWith('<')) {
            rawUsers = parseGvizJsonPayload(txt);
          }
        }
      } catch {}
      if (rawUsers.length === 0) {
        const safeFallback = await fetchSheetDatasetServer('users_safe', true, targetUrl);
        rawUsers = Array.isArray(safeFallback?.rows) ? safeFallback.rows : [];
      }
      return mergeCustomUsersWithBase(rawUsers, true);
    }
    if (tableKey === 'whatsapp_alert_logs') {
      try {
        const sRes = await fetch(attachSecretToGasUrl(`${targetUrl}?action=getWhatsappLogs&_t=${now}`), {
          redirect: 'follow',
          signal: AbortSignal.timeout(10000),
        });
        const txt = await sRes.text();
        if (sRes.ok && txt && !txt.trim().startsWith('<')) {
          const parsed = JSON.parse(txt);
          if (Array.isArray(parsed?.logs)) {
            const byId = new Map<string, any>();
            for (const row of parsed.logs) {
              if (row?.id) byId.set(String(row.id), row);
            }
            for (const row of whatsappLogsStore) {
              if (row?.id && !byId.has(String(row.id))) byId.set(String(row.id), row);
            }
            return Array.from(byId.values());
          }
        }
      } catch {}
      return [...whatsappLogsStore];
    }

    // Phase 2 tables map directly to SHEET_KEY_CONFIG keys
    const sheetDatasetKey = tableKey as string;
    const d = await fetchSheetDatasetServer(sheetDatasetKey, true, targetUrl);
    const rows = Array.isArray(d?.rows) ? d.rows : [];
    // Apps Script returns fee_master as a single nested class map: [{ play: { monthlyTuition, ... }, ... }]
    if (
      tableKey === 'fee_master' &&
      rows.length === 1 &&
      rows[0] &&
      typeof rows[0] === 'object' &&
      !rows[0].Class &&
      !rows[0].class &&
      !rows[0].Class_Name &&
      !rows[0].class_name
    ) {
      const flattened: Record<string, any>[] = [];
      for (const [clsKey, val] of Object.entries(rows[0])) {
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          flattened.push({ Class: clsKey, ...(val as Record<string, any>) });
        }
      }
      if (flattened.length > 0) return flattened;
    }
    return rows;
  }

  async function triggerSupabaseDualWrite(
    actionRaw: string,
    payload: any,
    targetUrl: string,
    gasParsed?: any
  ): Promise<void> {
    if (!isSupabaseDualWriteEnabled()) return;
    const action = String(actionRaw || '').trim();
    if (!action) return;
    const actLower = action.toLowerCase();

    try {
      // 1. Direct fast deletes (scoped by school_id + record_key)
      if (actLower === 'deletestudent') {
        const sid = String(payload?.student_id || payload?.studentId || payload?.Student_ID || '').trim();
        if (sid) {
          const r = await deleteSupabaseRowByKey('students', sid);
          recordDualWriteOutcome(action, 'students', r.ok, r.error);
        }
        return;
      }
      if (actLower === 'deletefee') {
        const rno = String(payload?.receipt_no || payload?.original_receipt_no || payload?.Receipt_No || '').trim();
        if (rno) {
          const r = await deleteSupabaseRowByKey('fee_collection', rno);
          recordDualWriteOutcome(action, 'fee_collection', r.ok, r.error);
        }
        // Refresh student balance after receipt deletion
        const sRows = await loadPhase1SourceRows('students', targetUrl).catch(() => []);
        if (sRows.length > 0) await upsertPhase1TableRows('students', sRows, 5000);
        return;
      }
      if (actLower === 'deleteuser') {
        const key = String(payload?.user_id || payload?.userId || payload?.username || '').trim();
        if (key) {
          const r = await deleteSupabaseRowByKey('app_users', key);
          recordDualWriteOutcome(action, 'app_users', r.ok, r.error);
        }
        return;
      }
      if (actLower === 'deletehomework') {
        const hid = String(payload?.homework_id || payload?.Homework_ID || payload?.composite_key || '').trim();
        if (hid) {
          const r = await deleteSupabaseRowByKey('homework', hid);
          recordDualWriteOutcome(action, 'homework', r.ok, r.error);
        }
        return;
      }
      if (actLower === 'deletenotice') {
        const nid = String(payload?.notice_id || payload?.Notice_ID || payload?.id || '').trim();
        if (nid) {
          const r = await deleteSupabaseRowByKey('notices', nid);
          recordDualWriteOutcome(action, 'notices', r.ok, r.error);
        }
        return;
      }

      // 2. Direct fast single/batch upserts (no extra Sheet roundtrip!)
      if (actLower === 'logwhatsappalert') {
        const r = await upsertPhase1TableRows('whatsapp_alert_logs', [payload?.log || payload], 4500);
        recordDualWriteOutcome(action, 'whatsapp_alert_logs', r.ok, r.error);
        return;
      }
      if (actLower === 'saveuser') {
        const r = await upsertPhase1TableRows('app_users', [payload?.user || payload], 4500);
        recordDualWriteOutcome(action, 'app_users', r.ok, r.error);
        return;
      }
      if (actLower === 'addbehavior') {
        const r = await upsertPhase1TableRows('behavior_records', [payload], 4500);
        recordDualWriteOutcome(action, 'behavior_records', r.ok, r.error);
        return;
      }
      if (actLower === 'batchaddbehavior') {
        const list = Array.isArray(payload?.records)
          ? payload.records
          : Array.isArray(payload?.behavior)
          ? payload.behavior
          : [];
        if (list.length > 0) {
          const r = await upsertPhase1TableRows('behavior_records', list, 6000);
          recordDualWriteOutcome(action, 'behavior_records', r.ok, r.error);
        }
        return;
      }
      if (actLower === 'addhomework' || actLower === 'edithomework') {
        const r = await upsertPhase1TableRows('homework', [payload], 4500);
        recordDualWriteOutcome(action, 'homework', r.ok, r.error);
        return;
      }
      if (actLower === 'updatehomeworktracker') {
        const r = await upsertPhase1TableRows('homework_tracker', [payload], 4500);
        recordDualWriteOutcome(action, 'homework_tracker', r.ok, r.error);
        return;
      }
      if (actLower === 'bulkupdatehomeworktracker' && Array.isArray(payload?.student_ids)) {
        const cleanDate = payload.date || getLocalDateIST();
        const rows = payload.student_ids.map((sId: any) => ({
          record_id: `TRK-${sId}-${cleanDate}`,
          student_id: sId,
          date: cleanDate,
          class: payload.class || '',
          subject: payload.subject || 'General',
          status: payload.status || 'Completed',
        }));
        const r = await upsertPhase1TableRows('homework_tracker', rows, 6000);
        recordDualWriteOutcome(action, 'homework_tracker', r.ok, r.error);
        return;
      }
      if (actLower === 'recordstaffattendance' || actLower === 'addstaffattendance') {
        const r = await upsertPhase1TableRows('staff_attendance', [payload], 4500);
        recordDualWriteOutcome(action, 'staff_attendance', r.ok, r.error);
        return;
      }
      if (actLower === 'updatebustracking') {
        const busKey = String(payload?.bus_id || payload?.busId || 'BUS-1').toLowerCase().trim();
        const now = Date.now();
        const prev = busDualWriteLastTs.get(busKey) || 0;
        // Throttle live GPS pings to max 1 Supabase write per 20 seconds per bus
        if (now - prev < 20000) return;
        busDualWriteLastTs.set(busKey, now);
        const r = await upsertPhase1TableRows('bus_tracking', [payload], 4000);
        recordDualWriteOutcome(action, 'bus_tracking', r.ok, r.error);
        return;
      }

      // 3. Authoritative Sheet-refresh syncs (keeps calculated fields, photo URLs & balances 100% matched)
      const refreshTables: Phase1TableKey[] = [];
      if (actLower === 'addstudent' || actLower === 'editstudent' || actLower === 'updatestudent') {
        refreshTables.push('students');
      } else if (actLower === 'addfee' || actLower === 'editfee' || actLower === 'reversefeereceipt') {
        refreshTables.push('fee_collection', 'students');
      } else if (actLower === 'savefeewaiver' || actLower === 'savefeewaiversbatch') {
        refreshTables.push('fee_waivers');
      } else if (actLower === 'savefeemaster' || actLower === 'updatefeemaster') {
        refreshTables.push('fee_master');
      } else if (actLower === 'addnotice' || actLower === 'editnotice' || actLower === 'savenotice') {
        refreshTables.push('notices');
      } else if (actLower === 'saveroutestops') {
        refreshTables.push('route_stops');
      } else if (actLower === 'assignteacherclass' || actLower === 'updateuserclass') {
        refreshTables.push('app_users');
      } else if (actLower === 'saveclasses') {
        refreshTables.push('classes');
      } else if (actLower === 'saveexamdatesheet') {
        refreshTables.push('exam_datesheet');
      } else if (actLower === 'savesociallinks') {
        refreshTables.push('social_links');
      }

      if (refreshTables.length > 0) {
        // Also use returned student_id if Sheet created a new one
        if (actLower === 'addstudent' && gasParsed?.student_id && !payload?.student_id) {
          payload.student_id = gasParsed.student_id;
        }
        for (const tbl of refreshTables) {
          const rows = await loadPhase1SourceRows(tbl, targetUrl);
          if (rows.length > 0) {
            const r = await upsertPhase1TableRows(tbl, rows, 6000);
            recordDualWriteOutcome(action, tbl, r.ok, r.error);
          }
        }
      }

      // 4. Phase 3 Advanced Modules Auto-Sync (non-fatal)
      const phase3ActionMap: Record<string, string> = {
        saveexammarksbatch: 'exam_marks',
        saveexammark: 'exam_marks',
        deleteexammark: 'exam_marks',
        savereportcardmeta: 'report_card_meta',
        savereportcardaccess: 'report_card_workflow',
        savereportcarddraft: 'report_card_workflow',
        saveexamseatingdraft: 'exam_seating_plan',
        savehallpassconfig: 'hall_pass_config',
        saveacademicsconfig: 'academics_config',
        saveteacherperformance: 'teacher_performance',
        savesyllabustopic: 'syllabus_tracker',
        deletesyllabustopic: 'syllabus_tracker',
        saveschoolholiday: 'school_holidays',
        deleteschoolholiday: 'school_holidays',
        saveweeklytest: 'weekly_tests',
        deleteweeklytest: 'weekly_tests',
        savefeepromise: 'fee_promises',
        updatefeepromisestatus: 'fee_promises',
        deletefeepromise: 'fee_promises',
        saveparentreview: 'parent_reviews',
        updateparentreviewstatus: 'parent_reviews',
        deleteparentreview: 'parent_reviews',
        savetransportautoconfig: 'transport_auto_config',
        saveupisettings: 'upi_settings',
        savestaffsalaryconfig: 'staff_salary_config',
        savestaffsalarypayroll: 'staff_salary_payroll',
      };
      const matchedMod = phase3ActionMap[actLower];
      if (matchedMod) {
        const modRecs = await loadPhase3ModuleRows(matchedMod, targetUrl);
        if (modRecs.length > 0) {
          const r = await upsertPhase3ModuleRows(matchedMod, modRecs, 5500);
          recordDualWriteOutcome(action, `p3:${matchedMod}`, r.ok, r.error);
        }
      }
    } catch (err: any) {
      recordDualWriteOutcome(action, 'dual-write', false, err?.message || 'Sync error');
    }
  }

  async function loadPhase3ModuleRows(
    moduleKey: string,
    targetUrl: string
  ): Promise<Array<{ record_key: string; raw_data: Record<string, any> }>> {
    const meta = PHASE3_MODULES.find((m) => m.key === moduleKey);
    if (!meta) return [];

    // 1. Try authenticated Google Apps Script endpoint first
    let gasData: any = null;
    try {
      const sep = targetUrl.includes('?') ? '&' : '?';
      const res = await fetch(attachSecretToGasUrl(`${targetUrl}${sep}action=${encodeURIComponent(meta.gasAction)}&_t=${Date.now()}`), {
        redirect: 'follow',
        signal: AbortSignal.timeout(9000),
      });
      if (res.ok) {
        const txt = await res.text();
        if (txt && !txt.trim().startsWith('<')) {
          const parsed = JSON.parse(txt);
          if (parsed && parsed.status !== 'error') {
            if (meta.preferredField && parsed[meta.preferredField] !== undefined) {
              gasData = parsed[meta.preferredField];
            } else {
              const cleaned = { ...parsed };
              delete cleaned.status;
              delete cleaned.success;
              delete cleaned.message;
              gasData = cleaned;
            }
          }
        }
      }
    } catch {}

    // 2. Fallback / supplement from authoritative server-side in-memory stores
    const getLocalStore = (): any => {
      switch (moduleKey) {
        case 'staff_salary_config': return staffSalaryConfigStore;
        case 'staff_salary_payroll': return staffPayrollStore;
        case 'upi_settings': return upiSettingsStore;
        case 'upi_payments': return upiPaymentsStore;
        case 'fee_promises': return feePromisesStore;
        case 'fee_recovery_bundle': return { config: feeRecoveryConfigStore, targets: feeRecoveryTargetsStore };
        case 'exam_marks': return examMarksStore;
        case 'report_card_meta': return reportCardMetaStore;
        case 'report_card_workflow': return reportCardWorkflowStore;
        case 'hall_pass_config': return hallPassConfigStore;
        case 'weekly_tests': return weeklyTestsStore;
        case 'syllabus_tracker': return syllabusTrackerStore;
        case 'student_skill_tags': return studentSkillTagsStore;
        case 'academics_config': return academicsConfigStore;
        case 'school_holidays': return schoolHolidaysStore;
        case 'teacher_performance': return teacherPerformanceStore;
        case 'teacher_profiles': return getTeacherProfilesStore();
        case 'parent_reviews': return parentReviewsStore;
        default: return null;
      }
    };

    const localData = getLocalStore();
    const isEmptyGas =
      gasData === null ||
      gasData === undefined ||
      (Array.isArray(gasData) && gasData.length === 0) ||
      (typeof gasData === 'object' && !Array.isArray(gasData) && Object.keys(gasData).length === 0);

    let effectivePayload = isEmptyGas ? localData : gasData;
    // Merge arrays by id when both local and sheet exist so no unsynced records are missed
    if (Array.isArray(gasData) && Array.isArray(localData) && localData.length > 0) {
      const merged = new Map<string, any>();
      gasData.forEach((row: any, i: number) => merged.set(String(row?.id || row?.ID || `g_${i}`), row));
      localData.forEach((row: any, i: number) => {
        const key = String(row?.id || row?.ID || `l_${i}`);
        if (!merged.has(key)) merged.set(key, row);
      });
      effectivePayload = Array.from(merged.values());
    } else if (
      gasData &&
      localData &&
      typeof gasData === 'object' &&
      !Array.isArray(gasData) &&
      typeof localData === 'object' &&
      !Array.isArray(localData)
    ) {
      effectivePayload = { ...gasData, ...localData };
    }

    return normalizePhase3Records(moduleKey, effectivePayload);
  }

  const handleSupabaseImportRequest = async (req: express.Request, res: express.Response) => {
    if (!verifyMutationOriginOrHeader(req)) {
      return res.status(403).json({ success: false, error: 'Forbidden origin' });
    }
    if (!requireSupabaseAdmin(req, res)) return;

    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const requestedSingle = typeof req.body?.table === 'string' ? req.body.table.trim() : '';
      const requestedPhase = String(req.body?.phase || '').trim();
      let tablesToRun: Phase1TableKey[] = [];

      if (requestedSingle) {
        if (!PHASE1_TABLE_SET.has(requestedSingle)) {
          return res.status(400).json({ success: false, error: 'अमान्य टेबल नाम' });
        }
        tablesToRun = [requestedSingle as Phase1TableKey];
      } else if (requestedPhase === '2') {
        tablesToRun = PHASE2_TABLES.map((t) => t.key);
      } else if (requestedPhase === 'all' || req.body?.tables === 'all_phases') {
        tablesToRun = ALL_SUPABASE_TABLES.map((t) => t.key);
      } else {
        tablesToRun = PHASE1_TABLES.map((t) => t.key);
      }

      const results = [];
      for (const tbl of tablesToRun) {
        const sourceRows = await loadPhase1SourceRows(tbl, targetUrl);
        const resItem = await upsertPhase1TableRows(tbl, sourceRows);
        results.push(resItem);
      }

      return res.json({
        success: results.every((r) => r.ok),
        results,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'Supabase import failed',
      });
    }
  };

  app.post('/api/supabase/import-phase1', handleSupabaseImportRequest);
  app.post('/api/supabase/import', handleSupabaseImportRequest);

  app.post('/api/supabase/import-phase3', async (req, res) => {
    if (!verifyMutationOriginOrHeader(req)) {
      return res.status(403).json({ success: false, error: 'Forbidden origin' });
    }
    if (!requireSupabaseAdmin(req, res)) return;

    try {
      const targetUrl = resolveTargetAppsScriptUrl(req);
      const requestedSingle = typeof req.body?.module === 'string' ? req.body.module.trim() : '';
      let modulesToRun: string[] = [];
      if (requestedSingle) {
        if (!PHASE3_MODULE_SET.has(requestedSingle)) {
          return res.status(400).json({ success: false, error: 'अमान्य Phase 3 मॉड्यूल नाम' });
        }
        modulesToRun = [requestedSingle];
      } else {
        modulesToRun = PHASE3_MODULES.map((m) => m.key);
      }

      const results = [];
      for (const modKey of modulesToRun) {
        const recs = await loadPhase3ModuleRows(modKey, targetUrl);
        const r = await upsertPhase3ModuleRows(modKey, recs);
        results.push(r);
      }

      return res.json({
        success: results.every((r) => r.ok),
        results,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'Supabase Phase 3 import failed',
      });
    }
  });

  // Vite middleware for development vs static build for production
  if (serveStatic) {
    if (process.env.NODE_ENV !== 'production') {
      app.use((req, res, next) => {
        const p = req.path;
        if (p === '/sw.js' || p === '/version.json' || p === '/' || p === '/index.html') {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        }
        next();
      });
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.join(process.cwd(), 'dist');
      app.use(
        express.static(distPath, {
          dotfiles: 'allow',
          setHeaders: (res, filePath) => {
            const base = path.basename(filePath);
            if (
              base === 'sw.js' ||
              base === 'version.json' ||
              base === 'index.html' ||
              base === 'manifest.webmanifest' ||
              base === 'manifest.json'
            ) {
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
              res.setHeader('Pragma', 'no-cache');
              res.setHeader('Expires', '0');
            } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            }
          },
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  // Automatic continuous background sync from Google Sheet 'Bus_Tracking' (every 5 seconds)
  // Ensures whenever driver's location updates in Google Sheet, server cache & all connected screens update instantly!
  const syncBusTrackingFromSheet = async () => {
    try {
      const url = attachSecretToGasUrl(`${currentAppsScriptUrl}?action=getBusTracking&_t=${Date.now()}`);
      const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data) && data.length > 1) {
          for (let i = 1; i < data.length; i++) {
            const row = data[i];
            if (Array.isArray(row) && row[0]) {
              const busId = String(row[0]).trim();
              const driverName = String(row[1] || 'Driver').trim();
              const locStr = String(row[2] || '').trim();
              const lastUpdated = String(row[3] || '').trim();

              if (locStr && locStr.includes(',')) {
                const parts = locStr.split(',').map((p) => parseFloat(p.trim()));
                const lat = parts[0];
                const lng = parts[1];
                if (!isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0)) {
                  const existing = liveTelemetryStore[busId];
                  // CRITICAL PROTECTION: If driver is actively broadcasting live GPS directly (within last 60s),
                  // DO NOT allow Google Sheets (which has a 10-20s update delay) to overwrite with an older location!
                  // This completely eliminates the vehicle jumping backwards ("पीछे भागना")!
                  const isDirectDriverLive =
                    existing &&
                    !existing.isLiveFromSheet &&
                    Date.now() - new Date(existing.lastServerSync || existing.lastUpdated).getTime() < 60000;

                  if (isDirectDriverLive) {
                    continue;
                  }

                  // If coordinates changed or if existing was stale school default
                  if (!existing || existing.currentLocationStr !== locStr || existing.latitude !== lat || existing.longitude !== lng) {
                    let finalSpeed = 0;
                    let finalHeading = existing?.heading || 0;

                    if (existing && existing.latitude && existing.longitude) {
                      const distMeters = getHaversineDistanceMeters(existing.latitude, existing.longitude, lat, lng);
                      const prevTime = new Date(existing.lastServerSync || existing.lastUpdated).getTime();
                      const elapsedSec = Math.max(1, (Date.now() - prevTime) / 1000);

                      if (distMeters >= 4) {
                        const computedKmh = Math.round((distMeters / elapsedSec) * 3.6);
                        if (computedKmh > 0 && computedKmh <= 90) {
                          finalSpeed = computedKmh;
                        } else if (computedKmh > 90) {
                          finalSpeed = 28;
                        }

                        const y = Math.sin(((lng - existing.longitude) * Math.PI) / 180) * Math.cos((lat * Math.PI) / 180);
                        const x =
                          Math.cos((existing.latitude * Math.PI) / 180) * Math.sin((lat * Math.PI) / 180) -
                          Math.sin((existing.latitude * Math.PI) / 180) * Math.cos((lat * Math.PI) / 180) * Math.cos(((lng - existing.longitude) * Math.PI) / 180);
                        finalHeading = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
                      } else {
                        finalSpeed = 0;
                      }
                    }

                    const telemetry = {
                      busId,
                      driverName,
                      driverPhone: existing?.driverPhone || '',
                      currentLocationStr: locStr,
                      latitude: lat,
                      longitude: lng,
                      accuracy: existing?.accuracy || 8,
                      speed: finalSpeed,
                      heading: finalHeading,
                      lastUpdated: lastUpdated || getLocalTimestampIST(),
                      status: finalSpeed > 2 ? 'running' : 'stopped',
                      isLiveFromSheet: true,
                      lastServerSync: getLocalTimestampIST(),
                    };
                    liveTelemetryStore[busId] = telemetry;
                    saveTelemetryCache();

                    const broadcastMsg = JSON.stringify({ type: 'BUS_UPDATE', telemetry });
                    for (const client of clients) {
                      if (client.readyState === WebSocket.OPEN) {
                        client.send(broadcastMsg);
                      }
                    }
                    console.log(`[GoogleSheetSync] Live bus ${busId} moved to ${locStr} (Speed: ${finalSpeed} km/h, Status: ${telemetry.status})`);
                  } else if (existing && (existing.speed || 0) > 0) {
                    // Vehicle hasn't moved for over 15 seconds - transition to stopped smoothly
                    const prevTime = new Date(existing.lastServerSync || existing.lastUpdated).getTime();
                    if (Date.now() - prevTime > 15000) {
                      existing.speed = 0;
                      existing.status = 'stopped';
                      existing.lastServerSync = getLocalTimestampIST();
                      saveTelemetryCache();
                      const broadcastMsg = JSON.stringify({ type: 'BUS_UPDATE', telemetry: existing });
                      for (const client of clients) {
                        if (client.readyState === WebSocket.OPEN) {
                          client.send(broadcastMsg);
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    } catch {}
  };

  // Phase C: Hydrate all Phase 3 in-memory stores directly from Supabase app_module_records on startup
  const hydratePhase3StoresFromSupabase = async (): Promise<Record<string, number>> => {
    const counts: Record<string, number> = {};
    if (!isSupabasePrimaryEnabled()) return counts;
    try {
      const loadArray = async (modKey: string, setter: (arr: any[]) => void) => {
        const r = await readPhase3ModuleRowsFromSupabase(modKey, 7000);
        if (r.ok && r.records.length > 0) {
          setter(r.records.map((x) => x.raw_data));
          counts[modKey] = r.records.length;
        }
      };
      const loadMap = async (modKey: string, setter: (map: Record<string, any>) => void) => {
        const r = await readPhase3ModuleRowsFromSupabase(modKey, 7000);
        if (r.ok && r.records.length > 0) {
          const out: Record<string, any> = {};
          for (const rec of r.records) {
            const k = String(rec.raw_data?._key || rec.record_key || '').trim();
            if (!k) continue;
            const copy = { ...rec.raw_data };
            delete copy._key;
            out[k] = copy;
          }
          setter(out);
          counts[modKey] = r.records.length;
        }
      };
      const loadSingleton = async (modKey: string, setter: (obj: Record<string, any>) => void) => {
        const r = await readPhase3ModuleRowsFromSupabase(modKey, 7000);
        if (r.ok && r.records.length > 0) {
          const def = r.records.find((x) => x.record_key === 'default') || r.records[0];
          if (def?.raw_data && typeof def.raw_data === 'object') {
            setter(def.raw_data);
            counts[modKey] = 1;
          }
        }
      };

      await Promise.allSettled([
        loadArray('teacher_performance', (arr) => { teacherPerformanceStore = arr; }),
        loadArray('syllabus_tracker', (arr) => { syllabusTrackerStore = arr; }),
        loadArray('weekly_tests', (arr) => { weeklyTestsStore = arr; }),
        loadArray('school_holidays', (arr) => { schoolHolidaysStore = arr; }),
        loadArray('parent_reviews', (arr) => { parentReviewsStore = arr; }),
        loadArray('upi_payments', (arr) => { upiPaymentsStore = arr; }),
        loadArray('exam_marks', (arr) => { examMarksStore = arr; }),
        loadArray('fee_promises', (arr) => { feePromisesStore = arr; }),
        loadArray('student_skill_tags', (arr) => { studentSkillTagsStore = arr; }),
        loadArray('exam_seating_history', (arr) => { examSeatingHistoryStore = arr; }),
        loadArray('gate_passes', (arr) => { gatePassesStore = arr; }),
        loadArray('staff_salary_payroll', (arr) => {
          if (Array.isArray(staffPayrollStore)) staffPayrollStore = arr;
        }),
        loadMap('staff_salary_config', (m) => { staffSalaryConfigStore = { ...staffSalaryConfigStore, ...m }; }),
        loadMap('report_card_meta', (m) => { reportCardMetaStore = { ...reportCardMetaStore, ...m }; }),
        loadSingleton('upi_settings', (o) => { upiSettingsStore = { ...upiSettingsStore, ...o }; }),
        loadSingleton('hall_pass_config', (o) => { hallPassConfigStore = { ...hallPassConfigStore, ...o }; }),
        loadSingleton('period_bell_config', (o) => { periodBellConfigStore = sanitizePeriodBellConfigServer(o); savePeriodBellConfigCache(); }),
        loadArray('parent_student_leaves', (arr) => { studentLeavesStore = arr; }),
        loadMap('parent_homework_acks', (m) => { homeworkAcksStore = { ...homeworkAcksStore, ...m }; }),
        loadArray('parent_profile_corrections', (arr) => { profileCorrectionsStore = arr; }),
        loadMap('parent_auth_credentials', (m) => { parentAuthCredentialsStore = { ...parentAuthCredentialsStore, ...m }; saveParentAuthCache(); }),
        loadMap('staff_mpin_credentials', (m) => { staffMpinStore = { ...staffMpinStore, ...m }; saveStaffMpinCache(); }),
        loadMap('staff_deactivated', (m) => { staffDeactivatedStore = { ...staffDeactivatedStore, ...m }; saveStaffDeactivatedCache(); }),
        loadMap('staff_handovers', (m) => { staffHandoversStore = { ...staffHandoversStore, ...m }; saveStaffHandoversCache(); }),
        loadMap('tenant_billing_config', (m) => { tenantBillingStore = { ...tenantBillingStore, ...m }; saveTenantBillingCache(); }),
        loadMap('tenant_crm_profile', (m) => { tenantCrmStore = { ...tenantCrmStore, ...m }; saveTenantCrmCache(); }),
        loadMap('demo_leads', (m) => { demoLeadsStore = { ...demoLeadsStore, ...m }; saveDemoLeadsCache(); }),
        loadSingleton('school_profile', (o) => {
          const merged = { ...getServerSchoolProfile(), ...o, ownerToolsEnabled: SERVER_OWNER_TOOLS_ENABLED };
          schoolProfileDbCache = merged;
          schoolProfileDbFetchedAt = Date.now();
          try {
            fs.writeFileSync(SCHOOL_PROFILE_FILE, JSON.stringify(merged, null, 2), 'utf-8');
          } catch {}
        }),
        loadSingleton('fee_recovery_bundle', (o) => {
          if (o?.config && typeof o.config === 'object' && !Array.isArray(o.config)) {
            feeRecoveryConfigStore = { ...feeRecoveryConfigStore, ...o.config };
          }
          if (Array.isArray(o?.targets)) {
            feeRecoveryTargetsStore = o.targets;
          }
        }),
        loadSingleton('fln_progress', (o) => { flnProgressStore = { ...flnProgressStore, ...o } as FlnProgressStore; }),
      ]);
      const totalHydrated = Object.values(counts).reduce((a, b) => a + b, 0);
      if (totalHydrated > 0) {
        console.log(`[Supabase Primary] Phase C hydrated ${totalHydrated} records across ${Object.keys(counts).length} modules.`);
      }
    } catch (err: any) {
      console.warn('[Supabase Primary] Phase C hydration warning:', err?.message || err);
    }
    return counts;
  };

  return {
    app,
    server,
    hydratePhase3StoresFromSupabase,
    syncBusTrackingFromSheet,
    syncTeacherPerformanceFromSheet,
    syncSyllabusTrackerFromSheet,
    syncSchoolHolidaysFromSheet,
    syncWeeklyTestsFromSheet,
  };
}

async function startServer() {
  const {
    server,
    hydratePhase3StoresFromSupabase,
    syncBusTrackingFromSheet,
    syncTeacherPerformanceFromSheet,
    syncSyllabusTrackerFromSheet,
    syncSchoolHolidaysFromSheet,
    syncWeeklyTestsFromSheet,
  } = await createExpressApp({ enableWebSockets: true, serveStatic: true });

  if (!server) return;

  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[Server] Port ${PORT} already in use, exiting cleanly.`);
      process.exit(1);
    } else {
      console.error('[Server] Server error:', err);
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT} with WebSocket /ws/location`);
    // Defer hydration & sheet sync slightly so dev server pre-warming health checks get immediate 200 OK
    setTimeout(async () => {
      const hydrated = await hydratePhase3StoresFromSupabase().catch(() => ({} as Record<string, number>));
      syncBusTrackingFromSheet();
      setInterval(syncBusTrackingFromSheet, 5000);
      if (!hydrated.teacher_performance) syncTeacherPerformanceFromSheet(true).catch(() => {});
      if (!hydrated.syllabus_tracker) syncSyllabusTrackerFromSheet(true).catch(() => {});
      if (!hydrated.school_holidays) syncSchoolHolidaysFromSheet(true).catch(() => {});
      if (!hydrated.weekly_tests) syncWeeklyTestsFromSheet(true).catch(() => {});
    }, 3000);
  });

  const handleShutdown = () => {
    try {
      server.close(() => process.exit(0));
    } catch {
      process.exit(0);
    }
  };
  process.on('SIGTERM', handleShutdown);
  process.on('SIGINT', handleShutdown);
}

if (!process.env.VERCEL && !process.env.VERCEL_ENV) {
  startServer().catch((err) => {
    console.error('[Server] Fatal startup error:', err);
    process.exit(1);
  });
}
