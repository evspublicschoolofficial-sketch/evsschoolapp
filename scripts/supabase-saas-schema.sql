-- =============================================================================
-- SaaS MULTI-TENANT TRIAL, REFERRAL LEDGER & SUPER-ADMIN SCHEMA (SUPABASE)
-- Run this script once in Supabase Dashboard -> SQL Editor.
-- Safe & idempotent: uses CREATE TABLE IF NOT EXISTS and ON CONFLICT DO NOTHING.
-- =============================================================================

-- 1. TENANTS (Every registered school + trial expiry + plan + enabled modules)
CREATE TABLE IF NOT EXISTS public.tenants (
  school_id TEXT PRIMARY KEY,
  school_name TEXT NOT NULL,
  owner_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT 'trial' CHECK (plan IN ('trial', 'free', 'pro')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'read_only', 'suspended')),
  trial_starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  trial_ends_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  enabled_modules JSONB NOT NULL DEFAULT '{"fees":true,"vanTracking":true,"examsReports":true,"staffPayroll":true,"proAcademics":true}'::jsonb,
  referral_code TEXT UNIQUE NOT NULL,
  referred_by_code TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenants_referral_code ON public.tenants (referral_code);
CREATE INDEX IF NOT EXISTS idx_tenants_status_expiry ON public.tenants (status, trial_ends_at);
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;

-- 2. REFERRAL LEDGER (Credit-only ledger — no cash payouts)
CREATE TABLE IF NOT EXISTS public.referral_ledger (
  id TEXT PRIMARY KEY,
  referrer_school_id TEXT NOT NULL REFERENCES public.tenants(school_id) ON DELETE CASCADE,
  referred_school_id TEXT NOT NULL REFERENCES public.tenants(school_id) ON DELETE CASCADE,
  referred_school_name TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL DEFAULT 'earned' CHECK (event_type IN ('earned', 'applied', 'reversed')),
  amount_inr NUMERIC(10,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'available', 'used')),
  invoice_ref TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ref_ledger_referrer ON public.referral_ledger (referrer_school_id, status);
CREATE INDEX IF NOT EXISTS idx_ref_ledger_referred ON public.referral_ledger (referred_school_id);
ALTER TABLE public.referral_ledger ENABLE ROW LEVEL SECURITY;

-- 3. SUPER-ADMIN SETTINGS (Passcode hash + default trial days + future credit amount)
CREATE TABLE IF NOT EXISTS public.saas_super_admin_config (
  id TEXT PRIMARY KEY,
  passcode_hash TEXT NOT NULL DEFAULT '',
  default_trial_days INTEGER NOT NULL DEFAULT 30 CHECK (default_trial_days >= 1 AND default_trial_days <= 3650),
  default_referral_credit_inr NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (default_referral_credit_inr >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.saas_super_admin_config ENABLE ROW LEVEL SECURITY;

INSERT INTO public.saas_super_admin_config (id, default_trial_days, default_referral_credit_inr)
VALUES ('default', 30, 0)
ON CONFLICT (id) DO NOTHING;

-- 4. STRICT DENY POLICIES FOR ANON / BROWSER CLIENTS
-- Only the server backend using SUPABASE_SERVICE_ROLE_KEY can read/write SaaS tables.
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['tenants', 'referral_ledger', 'saas_super_admin_config'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', 'deny_anon_all_' || t, t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);',
      'deny_anon_all_' || t,
      t
    );
  END LOOP;
END $$;

-- 5. SEED PRIMARY SCHOOL (EVS Public School — permanent active Pro, never locked)
INSERT INTO public.tenants (
  school_id, school_name, owner_name, plan, status,
  trial_starts_at, trial_ends_at, enabled_modules, referral_code, notes
) VALUES (
  'SCH001',
  'E.V.S. Public School',
  'EVS Owner',
  'pro',
  'active',
  NOW(),
  '2099-12-31T23:59:59+05:30',
  '{"fees":true,"vanTracking":true,"examsReports":true,"staffPayroll":true,"proAcademics":true}'::jsonb,
  'EVS-MAIN01',
  'Primary owner school - permanently active'
)
ON CONFLICT (school_id) DO NOTHING;

-- 6. VERIFY RLS ON ALL EXISTING MULTI-TENANT SCHOOL TABLES
-- (Optional check query — run to confirm every table has rowsecurity = true)
-- SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;
