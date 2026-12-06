-- ============================================================================
-- MedQueue / Hospital Token SaaS - Complete Supabase Database Migrations
-- ============================================================================
-- HOW TO MIGRATE TO A NEW SUPABASE PROJECT:
-- 1. Create a new project in Supabase.
-- 2. Open SQL Editor -> New Query -> Paste this ENTIRE file -> Click "Run".
--    (Safe to re-run on an existing project; uses IF NOT EXISTS & DO blocks.)
-- 3. Copy your Project URL and Publishable Key into .env.local:
--      VITE_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
--      VITE_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_OR_ANON_KEY
--
-- HOW TO CHANGE YOUR DEVELOPER REGISTRATION PASSWORD LATER:
--   UPDATE public.app_secrets
--   SET value = encode(sha256(('medqueue_dev_salt:' || 'YOUR_NEW_PASSWORD')::bytea), 'hex')
--   WHERE key = 'dev_registration_hash';
-- ============================================================================

-- 1. PRIVATE SECRETS & CORE TABLES

-- Private configuration table (RLS enabled with ZERO policies -> inaccessible to clients)
CREATE TABLE IF NOT EXISTS public.app_secrets (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Developer Registration Password Hash (SHA-256 of 'medqueue_dev_salt:<password>')
INSERT INTO public.app_secrets (key, value)
VALUES ('dev_registration_hash', '5ddfc3d69c32bde76bcc0421c5d00252019862f40222713ddbcf76bd82651e1d')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

-- Hospitals / Clinics / OPDs (Multi-tenant root table)
CREATE TABLE IF NOT EXISTS public.hospitals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text UNIQUE NOT NULL,
  facility_type text NOT NULL DEFAULT 'clinic' CHECK (facility_type IN ('clinic', 'opd', 'hospital')),
  phone text,
  email text,
  address text,
  city text,
  plan_tier text NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro', 'enterprise')),
  monthly_token_limit integer NOT NULL DEFAULT 100,
  monthly_price numeric(10,2) NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'INR',
  is_active boolean NOT NULL DEFAULT true,
  self_checkin_enabled boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Safe column upgrades when re-running on existing database
ALTER TABLE public.hospitals ADD COLUMN IF NOT EXISTS monthly_price numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.hospitals ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'INR';
ALTER TABLE public.hospitals ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

-- Developer Panel Sessions (24-hour authenticated super-admin sessions)
CREATE TABLE IF NOT EXISTS public.dev_sessions (
  token text PRIMARY KEY,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Doctors / OPD Cabins per Hospital
CREATE TABLE IF NOT EXISTS public.doctors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id uuid NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  name text NOT NULL,
  specialty text NOT NULL DEFAULT 'General Physician',
  room_number text NOT NULL DEFAULT 'Room 1',
  avg_consult_mins integer NOT NULL DEFAULT 10 CHECK (avg_consult_mins BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'on_break', 'closed')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Hospital Staff Accounts (Zero email verification / zero SMTP rate limits)
CREATE TABLE IF NOT EXISTS public.hospital_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id uuid NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  login_id text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'reception', 'doctor')),
  display_name text NOT NULL DEFAULT 'Reception Admin',
  doctor_id uuid REFERENCES public.doctors(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Hospital Auth Sessions (30-day tokens verified inside SECURITY DEFINER RPCs)
CREATE TABLE IF NOT EXISTS public.hospital_sessions (
  token text PRIMARY KEY,
  hospital_id uuid NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.hospital_accounts(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Legacy compatibility table (kept if present from earlier migration)
CREATE TABLE IF NOT EXISTS public.hospital_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id uuid NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'reception', 'doctor')),
  display_name text,
  doctor_id uuid REFERENCES public.doctors(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hospital_id, user_id)
);

-- Patient CRM Directory (scoped per hospital, unique by mobile)
CREATE TABLE IF NOT EXISTS public.patients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id uuid NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  mobile text NOT NULL,
  name text NOT NULL,
  age integer CHECK (age IS NULL OR (age >= 0 AND age <= 130)),
  gender text CHECK (gender IS NULL OR gender IN ('Male', 'Female', 'Other')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hospital_id, mobile)
);

-- Daily OPD Tokens & Visit History
CREATE TABLE IF NOT EXISTS public.tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id uuid NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES public.doctors(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  queue_date date NOT NULL DEFAULT CURRENT_DATE,
  token_number integer NOT NULL,
  tracking_code text UNIQUE NOT NULL,
  patient_name text NOT NULL,
  patient_mobile text NOT NULL,
  visit_type text NOT NULL DEFAULT 'walk_in' CHECK (visit_type IN ('walk_in', 'appointment', 'emergency')),
  priority integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'called', 'in_consultation', 'completed', 'skipped', 'cancelled')),
  reason text,
  visit_notes text,
  next_visit_date date,
  feedback_rating integer CHECK (feedback_rating IS NULL OR feedback_rating BETWEEN 1 AND 5),
  feedback_comment text,
  issued_at timestamptz NOT NULL DEFAULT now(),
  called_at timestamptz,
  completed_at timestamptz,
  UNIQUE (hospital_id, doctor_id, queue_date, token_number)
);

-- Zero-PII Public Live Queue Snapshot (Safe for Anonymous Realtime Subscribers)
-- Holds ONLY token numbers & wait counts—never patient names, phones, or notes!
CREATE TABLE IF NOT EXISTS public.public_doctor_queues (
  doctor_id uuid PRIMARY KEY REFERENCES public.doctors(id) ON DELETE CASCADE,
  hospital_id uuid NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  queue_date date NOT NULL DEFAULT CURRENT_DATE,
  current_token_number integer,
  current_status text,
  waiting_tokens jsonb NOT NULL DEFAULT '[]'::jsonb,
  waiting_count integer NOT NULL DEFAULT 0,
  doctor_name text NOT NULL,
  specialty text NOT NULL,
  room_number text NOT NULL,
  doctor_status text NOT NULL DEFAULT 'available',
  avg_consult_mins integer NOT NULL DEFAULT 10,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. INDEXES FOR PERFORMANCE (500+ Hospitals & Fast CRM Search)
CREATE INDEX IF NOT EXISTS idx_hospitals_slug ON public.hospitals (slug);
CREATE INDEX IF NOT EXISTS idx_hospital_accounts_login ON public.hospital_accounts (login_id);
CREATE INDEX IF NOT EXISTS idx_hospital_sessions_exp ON public.hospital_sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_doctors_hospital ON public.doctors (hospital_id, is_active);
CREATE INDEX IF NOT EXISTS idx_patients_hospital_mobile ON public.patients (hospital_id, mobile);
CREATE INDEX IF NOT EXISTS idx_tokens_hospital_date ON public.tokens (hospital_id, queue_date, status);
CREATE INDEX IF NOT EXISTS idx_tokens_tracking_code ON public.tokens (tracking_code);
CREATE INDEX IF NOT EXISTS idx_tokens_patient_history ON public.tokens (patient_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_public_queues_hospital ON public.public_doctor_queues (hospital_id);

-- 3. PASSWORD, TOKEN & SNAPSHOT HELPER FUNCTIONS

CREATE OR REPLACE FUNCTION public.hash_staff_password(p_password text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_salt text;
  v_hash text;
BEGIN
  v_salt := replace(gen_random_uuid()::text, '-', '');
  v_hash := encode(sha256((v_salt || ':' || p_password)::bytea), 'hex');
  RETURN v_salt || '$' || v_hash;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_staff_password(p_password text, p_stored text)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
  v_salt text;
  v_expected text;
  v_actual text;
BEGIN
  v_salt := split_part(p_stored, '$', 1);
  v_expected := split_part(p_stored, '$', 2);
  IF v_salt = '' OR v_expected = '' THEN
    RETURN false;
  END IF;
  v_actual := encode(sha256((v_salt || ':' || COALESCE(p_password, ''))::bytea), 'hex');
  RETURN v_actual = v_expected;
END;
$$;

-- Generate Safe Random Tracking Code (uses pg_catalog built-ins only)
CREATE OR REPLACE FUNCTION public.generate_tracking_code()
RETURNS text
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN 'tk-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
END;
$$;

-- Validate active hospital session token
CREATE OR REPLACE FUNCTION public.require_hospital_session(p_session_token text)
RETURNS public.hospital_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
BEGIN
  IF NULLIF(trim(COALESCE(p_session_token, '')), '') IS NULL THEN
    RAISE EXCEPTION 'SESSION_EXPIRED: Please sign in again.';
  END IF;

  SELECT * INTO v_session
  FROM public.hospital_sessions
  WHERE token = trim(p_session_token)
    AND expires_at > now();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_EXPIRED: Session invalid or expired. Please sign in again.';
  END IF;

  RETURN v_session;
END;
$$;

-- Refresh zero-PII public queue snapshot for a doctor
CREATE OR REPLACE FUNCTION public.refresh_public_doctor_queue(p_doctor_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc public.doctors%ROWTYPE;
  v_current_num integer;
  v_current_status text;
  v_waiting jsonb;
  v_waiting_count integer;
BEGIN
  SELECT * INTO v_doc FROM public.doctors WHERE id = p_doctor_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT t.token_number, t.status
  INTO v_current_num, v_current_status
  FROM public.tokens t
  WHERE t.doctor_id = p_doctor_id
    AND t.queue_date = CURRENT_DATE
    AND t.status IN ('in_consultation', 'called')
  ORDER BY
    CASE WHEN t.status = 'in_consultation' THEN 0 ELSE 1 END,
    t.called_at DESC NULLS LAST,
    t.token_number ASC
  LIMIT 1;

  SELECT COALESCE(jsonb_agg(sub.token_number), '[]'::jsonb)
  INTO v_waiting
  FROM (
    SELECT t.token_number
    FROM public.tokens t
    WHERE t.doctor_id = p_doctor_id
      AND t.queue_date = CURRENT_DATE
      AND t.status = 'waiting'
    ORDER BY t.priority DESC, t.token_number ASC
    LIMIT 10
  ) sub;

  SELECT COUNT(*)::integer
  INTO v_waiting_count
  FROM public.tokens t
  WHERE t.doctor_id = p_doctor_id
    AND t.queue_date = CURRENT_DATE
    AND t.status = 'waiting';

  INSERT INTO public.public_doctor_queues (
    doctor_id, hospital_id, queue_date, current_token_number, current_status,
    waiting_tokens, waiting_count, doctor_name, specialty, room_number,
    doctor_status, avg_consult_mins, updated_at
  )
  VALUES (
    v_doc.id, v_doc.hospital_id, CURRENT_DATE, v_current_num, v_current_status,
    v_waiting, v_waiting_count, v_doc.name, v_doc.specialty, v_doc.room_number,
    v_doc.status, v_doc.avg_consult_mins, now()
  )
  ON CONFLICT (doctor_id) DO UPDATE SET
    queue_date = CURRENT_DATE,
    current_token_number = EXCLUDED.current_token_number,
    current_status = EXCLUDED.current_status,
    waiting_tokens = EXCLUDED.waiting_tokens,
    waiting_count = EXCLUDED.waiting_count,
    doctor_name = EXCLUDED.doctor_name,
    specialty = EXCLUDED.specialty,
    room_number = EXCLUDED.room_number,
    doctor_status = EXCLUDED.doctor_status,
    avg_consult_mins = EXCLUDED.avg_consult_mins,
    updated_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_sync_queue_from_token()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.refresh_public_doctor_queue(OLD.doctor_id);
    RETURN OLD;
  ELSE
    PERFORM public.refresh_public_doctor_queue(NEW.doctor_id);
    IF TG_OP = 'UPDATE' AND OLD.doctor_id IS DISTINCT FROM NEW.doctor_id THEN
      PERFORM public.refresh_public_doctor_queue(OLD.doctor_id);
    END IF;
    RETURN NEW;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_sync_queue_from_doctor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  PERFORM public.refresh_public_doctor_queue(NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tokens_sync_queue ON public.tokens;
CREATE TRIGGER trg_tokens_sync_queue
AFTER INSERT OR UPDATE OR DELETE ON public.tokens
FOR EACH ROW EXECUTE FUNCTION public.trg_sync_queue_from_token();

DROP TRIGGER IF EXISTS trg_doctors_sync_queue ON public.doctors;
CREATE TRIGGER trg_doctors_sync_queue
AFTER INSERT OR UPDATE ON public.doctors
FOR EACH ROW EXECUTE FUNCTION public.trg_sync_queue_from_doctor();

-- 4. STRICT ROW-LEVEL SECURITY (RLS)

ALTER TABLE public.app_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dev_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospitals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospital_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospital_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospital_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_doctor_queues ENABLE ROW LEVEL SECURITY;

-- Remove legacy auth-user policies if upgrading from v1
DROP POLICY IF EXISTS "members_select_hospital" ON public.hospitals;
DROP POLICY IF EXISTS "members_update_hospital" ON public.hospitals;
DROP POLICY IF EXISTS "members_select_self_or_hospital" ON public.hospital_members;
DROP POLICY IF EXISTS "members_all_doctors" ON public.doctors;
DROP POLICY IF EXISTS "members_all_patients" ON public.patients;
DROP POLICY IF EXISTS "members_all_tokens" ON public.tokens;

-- Note: app_secrets, hospital_accounts, hospital_sessions, patients, tokens, hospitals, doctors
-- have NO public anon SELECT policies, so raw REST queries cannot access sensitive hospital or patient data.
-- All staff access goes through session-validated SECURITY DEFINER RPCs below.

-- Public Zero-PII Queue Snapshots: Safe for Realtime listeners on Patient Phone & TV
DROP POLICY IF EXISTS "public_read_queue_snapshots" ON public.public_doctor_queues;
CREATE POLICY "public_read_queue_snapshots" ON public.public_doctor_queues
  FOR SELECT TO anon, authenticated
  USING (true);

-- 5. AUTHENTICATION & ONBOARDING RPCs (NO EMAIL VERIFICATION NEEDED)

-- A. Register Hospital Protected by Developer Password
CREATE OR REPLACE FUNCTION public.register_hospital_with_dev_key(
  p_developer_password text,
  p_hospital_name text,
  p_facility_type text DEFAULT 'clinic',
  p_phone text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_admin_name text DEFAULT 'Reception Admin',
  p_login_id text DEFAULT NULL,
  p_hospital_password text DEFAULT NULL,
  p_first_doctor_name text DEFAULT 'Dr. General OPD',
  p_first_doctor_specialty text DEFAULT 'General Physician',
  p_first_doctor_room text DEFAULT 'Room 1'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expected_dev_hash text;
  v_provided_dev_hash text;
  v_clean_login text;
  v_base_slug text;
  v_slug text;
  v_hospital public.hospitals%ROWTYPE;
  v_account public.hospital_accounts%ROWTYPE;
  v_doctor_id uuid;
  v_session_token text;
BEGIN
  -- 1. Verify Developer Authorization Password
  SELECT value INTO v_expected_dev_hash
  FROM public.app_secrets
  WHERE key = 'dev_registration_hash';

  v_provided_dev_hash := encode(sha256(('medqueue_dev_salt:' || COALESCE(p_developer_password, ''))::bytea), 'hex');

  IF v_expected_dev_hash IS NULL OR v_provided_dev_hash <> v_expected_dev_hash THEN
    RAISE EXCEPTION 'Invalid Developer Password. Only authorized installations can register a hospital.';
  END IF;

  -- 2. Validate Hospital Name & Credentials
  IF NULLIF(trim(COALESCE(p_hospital_name, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Hospital / Clinic Name is required.';
  END IF;

  v_clean_login := lower(trim(COALESCE(p_login_id, '')));
  IF length(v_clean_login) < 3 THEN
    RAISE EXCEPTION 'Hospital Login ID / Email must be at least 3 characters.';
  END IF;

  IF length(COALESCE(p_hospital_password, '')) < 4 THEN
    RAISE EXCEPTION 'Hospital Admin Password must be at least 4 characters.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.hospital_accounts WHERE login_id = v_clean_login) THEN
    RAISE EXCEPTION 'This Hospital Login ID / Email is already registered. Please use Existing Hospital Login.';
  END IF;

  -- 3. Create Unique Slug & Hospital
  v_base_slug := trim(both '-' FROM regexp_replace(lower(p_hospital_name), '[^a-z0-9]+', '-', 'g'));
  IF v_base_slug = '' THEN
    v_base_slug := 'clinic';
  END IF;
  v_slug := v_base_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);

  INSERT INTO public.hospitals (
    name, slug, facility_type, phone, email, address, city
  )
  VALUES (
    trim(p_hospital_name),
    v_slug,
    CASE WHEN p_facility_type IN ('clinic', 'opd', 'hospital') THEN p_facility_type ELSE 'clinic' END,
    NULLIF(trim(COALESCE(p_phone, '')), ''),
    v_clean_login,
    NULLIF(trim(COALESCE(p_address, '')), ''),
    NULLIF(trim(COALESCE(p_city, '')), '')
  )
  RETURNING * INTO v_hospital;

  -- 4. Create Hospital Admin Account
  INSERT INTO public.hospital_accounts (
    hospital_id, login_id, password_hash, role, display_name
  )
  VALUES (
    v_hospital.id,
    v_clean_login,
    public.hash_staff_password(p_hospital_password),
    'admin',
    COALESCE(NULLIF(trim(COALESCE(p_admin_name, '')), ''), 'Reception Admin')
  )
  RETURNING * INTO v_account;

  -- 5. Create Initial Doctor / OPD Cabin
  INSERT INTO public.doctors (hospital_id, name, specialty, room_number)
  VALUES (
    v_hospital.id,
    COALESCE(NULLIF(trim(COALESCE(p_first_doctor_name, '')), ''), 'Dr. General OPD'),
    COALESCE(NULLIF(trim(COALESCE(p_first_doctor_specialty, '')), ''), 'General Physician'),
    COALESCE(NULLIF(trim(COALESCE(p_first_doctor_room, '')), ''), 'Room 1')
  )
  RETURNING id INTO v_doctor_id;

  PERFORM public.refresh_public_doctor_queue(v_doctor_id);

  -- 6. Issue 30-Day Session Token
  v_session_token := 'mqs_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.hospital_sessions (token, hospital_id, account_id)
  VALUES (v_session_token, v_hospital.id, v_account.id);

  RETURN jsonb_build_object(
    'session_token', v_session_token,
    'hospital', to_jsonb(v_hospital),
    'account', jsonb_build_object(
      'id', v_account.id,
      'hospital_id', v_account.hospital_id,
      'login_id', v_account.login_id,
      'role', v_account.role,
      'display_name', v_account.display_name,
      'doctor_id', v_account.doctor_id
    )
  );
END;
$$;

-- B. Existing Hospital Login (Email / Login ID + Password)
CREATE OR REPLACE FUNCTION public.login_hospital_account(
  p_login_id text,
  p_password text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account public.hospital_accounts%ROWTYPE;
  v_hospital public.hospitals%ROWTYPE;
  v_session_token text;
BEGIN
  SELECT * INTO v_account
  FROM public.hospital_accounts
  WHERE login_id = lower(trim(COALESCE(p_login_id, '')));

  IF NOT FOUND OR NOT public.verify_staff_password(p_password, v_account.password_hash) THEN
    RAISE EXCEPTION 'Invalid Hospital Login ID or Password.';
  END IF;

  SELECT * INTO v_hospital FROM public.hospitals WHERE id = v_account.hospital_id;
  IF NOT FOUND OR NOT v_hospital.is_active THEN
    RAISE EXCEPTION 'This hospital account is currently suspended. Contact developer support.';
  END IF;

  v_session_token := 'mqs_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.hospital_sessions (token, hospital_id, account_id)
  VALUES (v_session_token, v_hospital.id, v_account.id);

  RETURN jsonb_build_object(
    'session_token', v_session_token,
    'hospital', to_jsonb(v_hospital),
    'account', jsonb_build_object(
      'id', v_account.id,
      'hospital_id', v_account.hospital_id,
      'login_id', v_account.login_id,
      'role', v_account.role,
      'display_name', v_account.display_name,
      'doctor_id', v_account.doctor_id
    )
  );
END;
$$;

-- C. Restore Session Context on Page / .exe Reload
CREATE OR REPLACE FUNCTION public.get_session_context(p_session_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
  v_hospital public.hospitals%ROWTYPE;
  v_account public.hospital_accounts%ROWTYPE;
BEGIN
  IF NULLIF(trim(COALESCE(p_session_token, '')), '') IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_session
  FROM public.hospital_sessions
  WHERE token = trim(p_session_token)
    AND expires_at > now();

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_hospital FROM public.hospitals WHERE id = v_session.hospital_id;
  SELECT * INTO v_account FROM public.hospital_accounts WHERE id = v_session.account_id;

  IF v_hospital.id IS NULL OR v_account.id IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'hospital', to_jsonb(v_hospital),
    'account', jsonb_build_object(
      'id', v_account.id,
      'hospital_id', v_account.hospital_id,
      'login_id', v_account.login_id,
      'role', v_account.role,
      'display_name', v_account.display_name,
      'doctor_id', v_account.doctor_id
    )
  );
END;
$$;

-- D. Logout Session
CREATE OR REPLACE FUNCTION public.logout_hospital_session(p_session_token text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.hospital_sessions WHERE token = trim(COALESCE(p_session_token, ''));
END;
$$;

-- 6. RECEPTION, DOCTOR & CRM RPCs (SESSION-AUTHENTICATED)

-- E. Load Reception / Doctor Workspace Data
CREATE OR REPLACE FUNCTION public.get_reception_workspace(
  p_session_token text,
  p_queue_date date DEFAULT CURRENT_DATE
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
  v_doctors jsonb;
  v_tokens jsonb;
  v_month_count integer;
BEGIN
  v_session := public.require_hospital_session(p_session_token);

  SELECT COALESCE(jsonb_agg(d ORDER BY d.created_at ASC), '[]'::jsonb)
  INTO v_doctors
  FROM public.doctors d
  WHERE d.hospital_id = v_session.hospital_id
    AND d.is_active = true;

  SELECT COALESCE(jsonb_agg(t ORDER BY t.token_number ASC), '[]'::jsonb)
  INTO v_tokens
  FROM public.tokens t
  WHERE t.hospital_id = v_session.hospital_id
    AND t.queue_date = p_queue_date;

  SELECT COUNT(*)::integer INTO v_month_count
  FROM public.tokens
  WHERE hospital_id = v_session.hospital_id
    AND date_trunc('month', issued_at) = date_trunc('month', now());

  RETURN jsonb_build_object(
    'doctors', v_doctors,
    'tokens', v_tokens,
    'month_token_count', v_month_count
  );
END;
$$;

-- F. Lookup Returning Patient by Mobile (Instant Auto-Fill)
CREATE OR REPLACE FUNCTION public.lookup_patient_by_mobile(
  p_session_token text,
  p_mobile text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
  v_clean_mobile text;
  v_patient public.patients%ROWTYPE;
  v_visit_count integer;
BEGIN
  v_session := public.require_hospital_session(p_session_token);
  v_clean_mobile := regexp_replace(COALESCE(p_mobile, ''), '[^0-9+]', '', 'g');

  SELECT * INTO v_patient
  FROM public.patients
  WHERE hospital_id = v_session.hospital_id
    AND mobile = v_clean_mobile;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COUNT(*)::integer INTO v_visit_count
  FROM public.tokens
  WHERE patient_id = v_patient.id;

  RETURN jsonb_build_object(
    'patient', to_jsonb(v_patient),
    'visit_count', v_visit_count
  );
END;
$$;

-- G. Atomic Issue Token (Enforces Free Plan Quota + Updates CRM + Prevents Duplicates)
CREATE OR REPLACE FUNCTION public.issue_token_v2(
  p_session_token text,
  p_doctor_id uuid,
  p_patient_name text,
  p_patient_mobile text,
  p_age integer DEFAULT NULL,
  p_gender text DEFAULT NULL,
  p_visit_type text DEFAULT 'walk_in',
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
  v_hospital public.hospitals%ROWTYPE;
  v_month_count integer;
  v_clean_mobile text;
  v_patient_id uuid;
  v_next_num integer;
  v_tracking_code text;
  v_token public.tokens%ROWTYPE;
BEGIN
  v_session := public.require_hospital_session(p_session_token);

  SELECT * INTO v_hospital FROM public.hospitals WHERE id = v_session.hospital_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hospital not found.';
  END IF;
  IF NOT v_hospital.is_active THEN
    RAISE EXCEPTION 'Hospital account is suspended. Contact developer support.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.doctors
    WHERE id = p_doctor_id AND hospital_id = v_hospital.id AND is_active = true
  ) THEN
    RAISE EXCEPTION 'Selected doctor does not belong to this hospital.';
  END IF;

  SELECT COUNT(*)::integer INTO v_month_count
  FROM public.tokens
  WHERE hospital_id = v_hospital.id
    AND date_trunc('month', issued_at) = date_trunc('month', now());

  IF v_hospital.plan_tier = 'free' AND v_month_count >= v_hospital.monthly_token_limit THEN
    RAISE EXCEPTION 'FREE_LIMIT_REACHED: Monthly free plan limit (% tokens) reached. Upgrade plan to issue more tokens.', v_hospital.monthly_token_limit;
  END IF;

  v_clean_mobile := regexp_replace(COALESCE(p_patient_mobile, ''), '[^0-9+]', '', 'g');
  IF length(v_clean_mobile) < 6 THEN
    RAISE EXCEPTION 'Please enter a valid patient mobile number.';
  END IF;

  INSERT INTO public.patients (hospital_id, mobile, name, age, gender)
  VALUES (
    v_hospital.id,
    v_clean_mobile,
    trim(p_patient_name),
    p_age,
    p_gender
  )
  ON CONFLICT (hospital_id, mobile) DO UPDATE SET
    name = EXCLUDED.name,
    age = COALESCE(EXCLUDED.age, public.patients.age),
    gender = COALESCE(EXCLUDED.gender, public.patients.gender),
    updated_at = now()
  RETURNING id INTO v_patient_id;

  PERFORM pg_advisory_xact_lock(hashtext(v_hospital.id::text || ':' || p_doctor_id::text || ':' || CURRENT_DATE::text));

  SELECT COALESCE(MAX(token_number), 0) + 1
  INTO v_next_num
  FROM public.tokens
  WHERE hospital_id = v_hospital.id
    AND doctor_id = p_doctor_id
    AND queue_date = CURRENT_DATE;

  v_tracking_code := public.generate_tracking_code();

  INSERT INTO public.tokens (
    hospital_id, doctor_id, patient_id, queue_date, token_number,
    tracking_code, patient_name, patient_mobile, visit_type,
    priority, status, reason
  )
  VALUES (
    v_hospital.id,
    p_doctor_id,
    v_patient_id,
    CURRENT_DATE,
    v_next_num,
    v_tracking_code,
    trim(p_patient_name),
    v_clean_mobile,
    CASE WHEN p_visit_type IN ('walk_in', 'appointment', 'emergency') THEN p_visit_type ELSE 'walk_in' END,
    CASE WHEN p_visit_type = 'emergency' THEN 1 ELSE 0 END,
    'waiting',
    NULLIF(trim(COALESCE(p_reason, '')), '')
  )
  RETURNING * INTO v_token;

  RETURN to_jsonb(v_token);
END;
$$;

-- H. Update Individual Token Status
CREATE OR REPLACE FUNCTION public.update_token_status_v2(
  p_session_token text,
  p_token_id uuid,
  p_status text,
  p_visit_notes text DEFAULT NULL,
  p_next_visit_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
  v_token public.tokens%ROWTYPE;
BEGIN
  v_session := public.require_hospital_session(p_session_token);

  UPDATE public.tokens
  SET
    status = p_status,
    called_at = CASE WHEN p_status IN ('called', 'in_consultation') THEN now() ELSE called_at END,
    completed_at = CASE WHEN p_status = 'completed' THEN now() ELSE completed_at END,
    visit_notes = CASE WHEN p_status = 'completed' AND p_visit_notes IS NOT NULL THEN NULLIF(trim(p_visit_notes), '') ELSE visit_notes END,
    next_visit_date = CASE WHEN p_status = 'completed' AND p_next_visit_date IS NOT NULL THEN p_next_visit_date ELSE next_visit_date END
  WHERE id = p_token_id
    AND hospital_id = v_session.hospital_id
  RETURNING * INTO v_token;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Token not found.';
  END IF;

  RETURN to_jsonb(v_token);
END;
$$;

-- I. Advance Doctor Queue (Complete current & Call Next)
CREATE OR REPLACE FUNCTION public.advance_doctor_queue_v2(
  p_session_token text,
  p_doctor_id uuid,
  p_complete_current boolean DEFAULT true,
  p_visit_notes text DEFAULT NULL,
  p_next_visit_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
  v_completed_id uuid;
  v_next_token public.tokens%ROWTYPE;
BEGIN
  v_session := public.require_hospital_session(p_session_token);

  IF p_complete_current THEN
    UPDATE public.tokens
    SET
      status = 'completed',
      completed_at = now(),
      visit_notes = COALESCE(NULLIF(trim(COALESCE(p_visit_notes, '')), ''), visit_notes),
      next_visit_date = COALESCE(p_next_visit_date, next_visit_date)
    WHERE id = (
      SELECT id FROM public.tokens
      WHERE hospital_id = v_session.hospital_id
        AND doctor_id = p_doctor_id
        AND queue_date = CURRENT_DATE
        AND status IN ('in_consultation', 'called')
      ORDER BY
        CASE WHEN status = 'in_consultation' THEN 0 ELSE 1 END,
        called_at DESC NULLS LAST
      LIMIT 1
    )
    RETURNING id INTO v_completed_id;
  END IF;

  SELECT * INTO v_next_token
  FROM public.tokens
  WHERE hospital_id = v_session.hospital_id
    AND doctor_id = p_doctor_id
    AND queue_date = CURRENT_DATE
    AND status = 'waiting'
  ORDER BY priority DESC, token_number ASC
  LIMIT 1;

  IF FOUND THEN
    UPDATE public.tokens
    SET status = 'called', called_at = now()
    WHERE id = v_next_token.id
    RETURNING * INTO v_next_token;
  END IF;

  RETURN jsonb_build_object(
    'completed_token_id', v_completed_id,
    'called_token', CASE WHEN v_next_token.id IS NOT NULL THEN to_jsonb(v_next_token) ELSE NULL END
  );
END;
$$;

-- J. Search CRM Patients by Mobile / Name
CREATE OR REPLACE FUNCTION public.search_crm_patients(
  p_session_token text,
  p_search text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
  v_term text := trim(COALESCE(p_search, ''));
  v_patients jsonb;
BEGIN
  v_session := public.require_hospital_session(p_session_token);

  SELECT COALESCE(jsonb_agg(sub), '[]'::jsonb)
  INTO v_patients
  FROM (
    SELECT p.*
    FROM public.patients p
    WHERE p.hospital_id = v_session.hospital_id
      AND (
        v_term = ''
        OR p.mobile ILIKE '%' || v_term || '%'
        OR p.name ILIKE '%' || v_term || '%'
      )
    ORDER BY p.updated_at DESC
    LIMIT 50
  ) sub;

  RETURN v_patients;
END;
$$;

-- K. Get Patient Full Visit History
CREATE OR REPLACE FUNCTION public.get_patient_visit_history(
  p_session_token text,
  p_patient_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
  v_history jsonb;
BEGIN
  v_session := public.require_hospital_session(p_session_token);

  SELECT COALESCE(jsonb_agg(t ORDER BY t.issued_at DESC), '[]'::jsonb)
  INTO v_history
  FROM public.tokens t
  WHERE t.hospital_id = v_session.hospital_id
    AND t.patient_id = p_patient_id;

  RETURN v_history;
END;
$$;

-- L. Add Doctor & Update Doctor Status
CREATE OR REPLACE FUNCTION public.add_doctor_v2(
  p_session_token text,
  p_name text,
  p_specialty text DEFAULT 'General Physician',
  p_room_number text DEFAULT 'Room 1',
  p_avg_consult_mins integer DEFAULT 10
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
  v_doctor public.doctors%ROWTYPE;
BEGIN
  v_session := public.require_hospital_session(p_session_token);

  INSERT INTO public.doctors (hospital_id, name, specialty, room_number, avg_consult_mins)
  VALUES (
    v_session.hospital_id,
    trim(p_name),
    COALESCE(NULLIF(trim(COALESCE(p_specialty, '')), ''), 'General Physician'),
    COALESCE(NULLIF(trim(COALESCE(p_room_number, '')), ''), 'Room 1'),
    LEAST(120, GREATEST(2, COALESCE(p_avg_consult_mins, 10)))
  )
  RETURNING * INTO v_doctor;

  RETURN to_jsonb(v_doctor);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_doctor_status_v2(
  p_session_token text,
  p_doctor_id uuid,
  p_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
  v_doctor public.doctors%ROWTYPE;
BEGIN
  v_session := public.require_hospital_session(p_session_token);

  UPDATE public.doctors
  SET status = p_status
  WHERE id = p_doctor_id
    AND hospital_id = v_session.hospital_id
  RETURNING * INTO v_doctor;

  RETURN to_jsonb(v_doctor);
END;
$$;

-- L2. Edit or Archive a Doctor inside Reception
CREATE OR REPLACE FUNCTION public.update_doctor_v2(
  p_session_token text,
  p_doctor_id uuid,
  p_name text,
  p_specialty text,
  p_room_number text,
  p_avg_consult_mins integer DEFAULT 10,
  p_is_active boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
  v_doctor public.doctors%ROWTYPE;
BEGIN
  v_session := public.require_hospital_session(p_session_token);

  UPDATE public.doctors
  SET
    name = COALESCE(NULLIF(trim(COALESCE(p_name, '')), ''), name),
    specialty = COALESCE(NULLIF(trim(COALESCE(p_specialty, '')), ''), specialty),
    room_number = COALESCE(NULLIF(trim(COALESCE(p_room_number, '')), ''), room_number),
    avg_consult_mins = LEAST(120, GREATEST(2, COALESCE(p_avg_consult_mins, avg_consult_mins))),
    is_active = COALESCE(p_is_active, is_active)
  WHERE id = p_doctor_id
    AND hospital_id = v_session.hospital_id
  RETURNING * INTO v_doctor;

  RETURN to_jsonb(v_doctor);
END;
$$;

-- M. Update Hospital Settings
CREATE OR REPLACE FUNCTION public.update_hospital_settings_v2(
  p_session_token text,
  p_phone text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_self_checkin_enabled boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.hospital_sessions%ROWTYPE;
  v_hospital public.hospitals%ROWTYPE;
BEGIN
  v_session := public.require_hospital_session(p_session_token);

  UPDATE public.hospitals
  SET
    phone = NULLIF(trim(COALESCE(p_phone, '')), ''),
    address = NULLIF(trim(COALESCE(p_address, '')), ''),
    city = NULLIF(trim(COALESCE(p_city, '')), ''),
    self_checkin_enabled = COALESCE(p_self_checkin_enabled, true)
  WHERE id = v_session.hospital_id
  RETURNING * INTO v_hospital;

  RETURN to_jsonb(v_hospital);
END;
$$;

-- 7. PUBLIC PATIENT TRACKING, THANK YOU & TV RPCs (ZERO LOGIN REQUIRED)

-- N. Public Patient Live Tracking Status (/track/:tracking_code)
CREATE OR REPLACE FUNCTION public.get_public_token_status(p_tracking_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token public.tokens%ROWTYPE;
  v_hospital public.hospitals%ROWTYPE;
  v_doctor public.doctors%ROWTYPE;
  v_current_serving integer;
  v_patients_ahead integer;
  v_est_wait_mins integer;
BEGIN
  SELECT * INTO v_token
  FROM public.tokens
  WHERE tracking_code = trim(p_tracking_code);

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_hospital FROM public.hospitals WHERE id = v_token.hospital_id;
  SELECT * INTO v_doctor FROM public.doctors WHERE id = v_token.doctor_id;

  SELECT token_number INTO v_current_serving
  FROM public.tokens
  WHERE doctor_id = v_token.doctor_id
    AND queue_date = v_token.queue_date
    AND status IN ('in_consultation', 'called')
  ORDER BY
    CASE WHEN status = 'in_consultation' THEN 0 ELSE 1 END,
    called_at DESC NULLS LAST
  LIMIT 1;

  IF v_token.status = 'waiting' THEN
    SELECT COUNT(*)::integer INTO v_patients_ahead
    FROM public.tokens
    WHERE doctor_id = v_token.doctor_id
      AND queue_date = v_token.queue_date
      AND status IN ('waiting', 'called', 'in_consultation')
      AND id <> v_token.id
      AND (
        status IN ('called', 'in_consultation')
        OR priority > v_token.priority
        OR (priority = v_token.priority AND token_number < v_token.token_number)
      );
  ELSE
    v_patients_ahead := 0;
  END IF;

  v_est_wait_mins := GREATEST(0, v_patients_ahead * COALESCE(v_doctor.avg_consult_mins, 10));

  RETURN jsonb_build_object(
    'tracking_code', v_token.tracking_code,
    'token_number', v_token.token_number,
    'patient_first_name', split_part(v_token.patient_name, ' ', 1),
    'status', v_token.status,
    'visit_type', v_token.visit_type,
    'queue_date', v_token.queue_date,
    'issued_at', v_token.issued_at,
    'called_at', v_token.called_at,
    'completed_at', v_token.completed_at,
    'visit_notes', CASE WHEN v_token.status = 'completed' THEN v_token.visit_notes ELSE NULL END,
    'next_visit_date', CASE WHEN v_token.status = 'completed' THEN v_token.next_visit_date ELSE NULL END,
    'feedback_rating', v_token.feedback_rating,
    'feedback_comment', v_token.feedback_comment,
    'hospital', jsonb_build_object(
      'id', v_hospital.id,
      'name', v_hospital.name,
      'slug', v_hospital.slug,
      'phone', v_hospital.phone,
      'address', v_hospital.address,
      'city', v_hospital.city
    ),
    'doctor', jsonb_build_object(
      'id', v_doctor.id,
      'name', v_doctor.name,
      'specialty', v_doctor.specialty,
      'room_number', v_doctor.room_number,
      'status', v_doctor.status,
      'avg_consult_mins', v_doctor.avg_consult_mins
    ),
    'current_serving_token', v_current_serving,
    'patients_ahead', v_patients_ahead,
    'estimated_wait_mins', v_est_wait_mins
  );
END;
$$;

-- O. Patient Feedback on Thank You Screen
CREATE OR REPLACE FUNCTION public.submit_patient_feedback(
  p_tracking_code text,
  p_rating integer,
  p_comment text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'Rating must be between 1 and 5.';
  END IF;

  UPDATE public.tokens
  SET
    feedback_rating = p_rating,
    feedback_comment = NULLIF(trim(p_comment), '')
  WHERE tracking_code = trim(p_tracking_code)
    AND status = 'completed';

  RETURN FOUND;
END;
$$;

-- P. Public Waiting Room TV & Self-Checkin Metadata (Zero Patient PII)
CREATE OR REPLACE FUNCTION public.get_public_hospital_board(p_hospital_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hospital public.hospitals%ROWTYPE;
  v_queues jsonb;
BEGIN
  SELECT * INTO v_hospital FROM public.hospitals WHERE slug = trim(p_hospital_slug);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'doctor_id', q.doctor_id,
      'hospital_id', q.hospital_id,
      'queue_date', CURRENT_DATE,
      'current_token_number', CASE WHEN q.queue_date = CURRENT_DATE THEN q.current_token_number ELSE NULL END,
      'current_status', CASE WHEN q.queue_date = CURRENT_DATE THEN q.current_status ELSE NULL END,
      'waiting_tokens', CASE WHEN q.queue_date = CURRENT_DATE THEN q.waiting_tokens ELSE '[]'::jsonb END,
      'waiting_count', CASE WHEN q.queue_date = CURRENT_DATE THEN q.waiting_count ELSE 0 END,
      'doctor_name', q.doctor_name,
      'specialty', q.specialty,
      'room_number', q.room_number,
      'doctor_status', q.doctor_status,
      'avg_consult_mins', q.avg_consult_mins,
      'updated_at', q.updated_at
    ) ORDER BY q.doctor_name
  ), '[]'::jsonb)
  INTO v_queues
  FROM public.public_doctor_queues q
  JOIN public.doctors d ON d.id = q.doctor_id
  WHERE q.hospital_id = v_hospital.id
    AND d.is_active = true;

  RETURN jsonb_build_object(
    'hospital', jsonb_build_object(
      'id', v_hospital.id,
      'name', v_hospital.name,
      'slug', v_hospital.slug,
      'facility_type', v_hospital.facility_type,
      'city', v_hospital.city,
      'self_checkin_enabled', v_hospital.self_checkin_enabled
    ),
    'queues', v_queues
  );
END;
$$;

-- Q. Patient Walk-in QR Self Check-in (Respects Plan Limit & Atomic Token #)
CREATE OR REPLACE FUNCTION public.self_checkin_token(
  p_hospital_slug text,
  p_doctor_id uuid,
  p_patient_name text,
  p_patient_mobile text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hospital public.hospitals%ROWTYPE;
  v_doctor public.doctors%ROWTYPE;
  v_month_count integer;
  v_clean_mobile text;
  v_patient_id uuid;
  v_next_num integer;
  v_tracking_code text;
BEGIN
  SELECT * INTO v_hospital FROM public.hospitals WHERE slug = trim(p_hospital_slug);
  IF NOT FOUND OR NOT v_hospital.is_active OR NOT v_hospital.self_checkin_enabled THEN
    RAISE EXCEPTION 'Self check-in is not available for this clinic.';
  END IF;

  SELECT * INTO v_doctor
  FROM public.doctors
  WHERE id = p_doctor_id AND hospital_id = v_hospital.id AND is_active = true;
  IF NOT FOUND OR v_doctor.status = 'closed' THEN
    RAISE EXCEPTION 'Selected doctor OPD is currently closed.';
  END IF;

  SELECT COUNT(*)::integer INTO v_month_count
  FROM public.tokens
  WHERE hospital_id = v_hospital.id
    AND date_trunc('month', issued_at) = date_trunc('month', now());

  IF v_hospital.plan_tier = 'free' AND v_month_count >= v_hospital.monthly_token_limit THEN
    RAISE EXCEPTION 'This clinic has reached its monthly token limit. Please contact reception.';
  END IF;

  v_clean_mobile := regexp_replace(COALESCE(p_patient_mobile, ''), '[^0-9+]', '', 'g');
  IF length(v_clean_mobile) < 6 THEN
    RAISE EXCEPTION 'Please enter a valid mobile number.';
  END IF;

  INSERT INTO public.patients (hospital_id, mobile, name)
  VALUES (v_hospital.id, v_clean_mobile, trim(p_patient_name))
  ON CONFLICT (hospital_id, mobile) DO UPDATE SET
    name = EXCLUDED.name,
    updated_at = now()
  RETURNING id INTO v_patient_id;

  PERFORM pg_advisory_xact_lock(hashtext(v_hospital.id::text || ':' || p_doctor_id::text || ':' || CURRENT_DATE::text));

  SELECT COALESCE(MAX(token_number), 0) + 1
  INTO v_next_num
  FROM public.tokens
  WHERE hospital_id = v_hospital.id
    AND doctor_id = p_doctor_id
    AND queue_date = CURRENT_DATE;

  v_tracking_code := public.generate_tracking_code();

  INSERT INTO public.tokens (
    hospital_id, doctor_id, patient_id, queue_date, token_number,
    tracking_code, patient_name, patient_mobile, visit_type, status
  )
  VALUES (
    v_hospital.id, p_doctor_id, v_patient_id, CURRENT_DATE, v_next_num,
    v_tracking_code, trim(p_patient_name), v_clean_mobile, 'walk_in', 'waiting'
  );

  RETURN jsonb_build_object(
    'tracking_code', v_tracking_code,
    'token_number', v_next_num
  );
END;
$$;

-- 8. DEVELOPER SUPER ADMIN PANEL RPCs

CREATE OR REPLACE FUNCTION public.require_dev_session(p_dev_token text)
RETURNS public.dev_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sess public.dev_sessions%ROWTYPE;
BEGIN
  IF NULLIF(trim(COALESCE(p_dev_token, '')), '') IS NULL THEN
    RAISE EXCEPTION 'DEV_SESSION_EXPIRED: Developer sign-in required.';
  END IF;

  SELECT * INTO v_sess
  FROM public.dev_sessions
  WHERE token = trim(p_dev_token)
    AND expires_at > now();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DEV_SESSION_EXPIRED: Developer session expired. Please sign in again.';
  END IF;

  RETURN v_sess;
END;
$$;

CREATE OR REPLACE FUNCTION public.login_developer_panel(p_developer_password text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expected text;
  v_provided text;
  v_token text;
BEGIN
  SELECT value INTO v_expected FROM public.app_secrets WHERE key = 'dev_registration_hash';
  v_provided := encode(sha256(('medqueue_dev_salt:' || COALESCE(p_developer_password, ''))::bytea), 'hex');

  IF v_expected IS NULL OR v_provided <> v_expected THEN
    RAISE EXCEPTION 'Invalid Developer Password.';
  END IF;

  v_token := 'mqd_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.dev_sessions (token) VALUES (v_token);

  RETURN jsonb_build_object('dev_token', v_token);
END;
$$;

CREATE OR REPLACE FUNCTION public.logout_developer_panel(p_dev_token text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.dev_sessions WHERE token = trim(COALESCE(p_dev_token, ''));
END;
$$;

CREATE OR REPLACE FUNCTION public.get_developer_dashboard(p_dev_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hospitals jsonb;
  v_summary jsonb;
BEGIN
  PERFORM public.require_dev_session(p_dev_token);

  SELECT COALESCE(jsonb_agg(row_data ORDER BY row_data->>'created_at' DESC), '[]'::jsonb)
  INTO v_hospitals
  FROM (
    SELECT jsonb_build_object(
      'id', h.id,
      'name', h.name,
      'slug', h.slug,
      'facility_type', h.facility_type,
      'phone', h.phone,
      'email', h.email,
      'address', h.address,
      'city', h.city,
      'plan_tier', h.plan_tier,
      'monthly_token_limit', h.monthly_token_limit,
      'monthly_price', h.monthly_price,
      'currency', h.currency,
      'is_active', h.is_active,
      'self_checkin_enabled', h.self_checkin_enabled,
      'created_at', h.created_at,
      'login_id', (
        SELECT ha.login_id FROM public.hospital_accounts ha
        WHERE ha.hospital_id = h.id
        ORDER BY ha.created_at ASC LIMIT 1
      ),
      'display_name', (
        SELECT ha.display_name FROM public.hospital_accounts ha
        WHERE ha.hospital_id = h.id
        ORDER BY ha.created_at ASC LIMIT 1
      ),
      'tokens_today', (
        SELECT COUNT(*)::integer FROM public.tokens t
        WHERE t.hospital_id = h.id AND t.queue_date = CURRENT_DATE
      ),
      'tokens_month', (
        SELECT COUNT(*)::integer FROM public.tokens t
        WHERE t.hospital_id = h.id
          AND date_trunc('month', t.issued_at) = date_trunc('month', now())
      ),
      'tokens_total', (
        SELECT COUNT(*)::integer FROM public.tokens t
        WHERE t.hospital_id = h.id
      ),
      'avg_patients_per_day', (
        SELECT ROUND(
          COUNT(*)::numeric / GREATEST(1, (CURRENT_DATE - h.created_at::date) + 1),
          1
        )
        FROM public.tokens t
        WHERE t.hospital_id = h.id
      ),
      'doctors', (
        SELECT COALESCE(jsonb_agg(d ORDER BY d.created_at ASC), '[]'::jsonb)
        FROM public.doctors d
        WHERE d.hospital_id = h.id AND d.is_active = true
      )
    ) AS row_data
    FROM public.hospitals h
  ) sub;

  SELECT jsonb_build_object(
    'total_hospitals', COUNT(*)::integer,
    'active_hospitals', COUNT(*) FILTER (WHERE h.is_active)::integer,
    'total_monthly_revenue', COALESCE(SUM(h.monthly_price) FILTER (WHERE h.is_active), 0),
    'patients_today_total', (
      SELECT COUNT(*)::integer FROM public.tokens t WHERE t.queue_date = CURRENT_DATE
    ),
    'patients_month_total', (
      SELECT COUNT(*)::integer FROM public.tokens t
      WHERE date_trunc('month', t.issued_at) = date_trunc('month', now())
    )
  )
  INTO v_summary
  FROM public.hospitals h;

  RETURN jsonb_build_object(
    'summary', v_summary,
    'hospitals', v_hospitals
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.dev_update_hospital(
  p_dev_token text,
  p_hospital_id uuid,
  p_name text,
  p_facility_type text,
  p_phone text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_plan_tier text DEFAULT 'free',
  p_monthly_token_limit integer DEFAULT 100,
  p_monthly_price numeric DEFAULT 0,
  p_currency text DEFAULT 'INR',
  p_is_active boolean DEFAULT true,
  p_self_checkin_enabled boolean DEFAULT true,
  p_new_login_id text DEFAULT NULL,
  p_new_password text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hospital public.hospitals%ROWTYPE;
  v_clean_login text;
  v_account_id uuid;
BEGIN
  PERFORM public.require_dev_session(p_dev_token);

  UPDATE public.hospitals
  SET
    name = COALESCE(NULLIF(trim(COALESCE(p_name, '')), ''), name),
    facility_type = CASE WHEN p_facility_type IN ('clinic', 'opd', 'hospital') THEN p_facility_type ELSE facility_type END,
    phone = NULLIF(trim(COALESCE(p_phone, '')), ''),
    city = NULLIF(trim(COALESCE(p_city, '')), ''),
    address = NULLIF(trim(COALESCE(p_address, '')), ''),
    plan_tier = CASE WHEN p_plan_tier IN ('free', 'pro', 'enterprise') THEN p_plan_tier ELSE plan_tier END,
    monthly_token_limit = GREATEST(1, COALESCE(p_monthly_token_limit, monthly_token_limit)),
    monthly_price = GREATEST(0, COALESCE(p_monthly_price, monthly_price)),
    currency = COALESCE(NULLIF(trim(COALESCE(p_currency, '')), ''), currency),
    is_active = COALESCE(p_is_active, is_active),
    self_checkin_enabled = COALESCE(p_self_checkin_enabled, self_checkin_enabled)
  WHERE id = p_hospital_id
  RETURNING * INTO v_hospital;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hospital not found.';
  END IF;

  SELECT id INTO v_account_id
  FROM public.hospital_accounts
  WHERE hospital_id = p_hospital_id
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_account_id IS NOT NULL THEN
    v_clean_login := NULLIF(lower(trim(COALESCE(p_new_login_id, ''))), '');
    IF v_clean_login IS NOT NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.hospital_accounts
        WHERE login_id = v_clean_login AND id <> v_account_id
      ) THEN
        RAISE EXCEPTION 'Login ID "%" is already in use by another hospital.', v_clean_login;
      END IF;
      UPDATE public.hospital_accounts SET login_id = v_clean_login WHERE id = v_account_id;
      UPDATE public.hospitals SET email = v_clean_login WHERE id = p_hospital_id;
    END IF;

    IF NULLIF(COALESCE(p_new_password, ''), '') IS NOT NULL THEN
      IF length(p_new_password) < 4 THEN
        RAISE EXCEPTION 'New password must be at least 4 characters.';
      END IF;
      UPDATE public.hospital_accounts
      SET password_hash = public.hash_staff_password(p_new_password)
      WHERE id = v_account_id;
    END IF;
  END IF;

  RETURN to_jsonb(v_hospital);
END;
$$;

CREATE OR REPLACE FUNCTION public.dev_add_hospital_doctor(
  p_dev_token text,
  p_hospital_id uuid,
  p_name text,
  p_specialty text DEFAULT 'General Physician',
  p_room_number text DEFAULT 'Room 1',
  p_avg_consult_mins integer DEFAULT 10
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc public.doctors%ROWTYPE;
BEGIN
  PERFORM public.require_dev_session(p_dev_token);

  INSERT INTO public.doctors (hospital_id, name, specialty, room_number, avg_consult_mins)
  VALUES (
    p_hospital_id,
    trim(p_name),
    COALESCE(NULLIF(trim(COALESCE(p_specialty, '')), ''), 'General Physician'),
    COALESCE(NULLIF(trim(COALESCE(p_room_number, '')), ''), 'Room 1'),
    LEAST(120, GREATEST(2, COALESCE(p_avg_consult_mins, 10)))
  )
  RETURNING * INTO v_doc;

  RETURN to_jsonb(v_doc);
END;
$$;

CREATE OR REPLACE FUNCTION public.dev_update_doctor(
  p_dev_token text,
  p_doctor_id uuid,
  p_name text,
  p_specialty text,
  p_room_number text,
  p_avg_consult_mins integer DEFAULT 10,
  p_is_active boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc public.doctors%ROWTYPE;
BEGIN
  PERFORM public.require_dev_session(p_dev_token);

  UPDATE public.doctors
  SET
    name = COALESCE(NULLIF(trim(COALESCE(p_name, '')), ''), name),
    specialty = COALESCE(NULLIF(trim(COALESCE(p_specialty, '')), ''), specialty),
    room_number = COALESCE(NULLIF(trim(COALESCE(p_room_number, '')), ''), room_number),
    avg_consult_mins = LEAST(120, GREATEST(2, COALESCE(p_avg_consult_mins, avg_consult_mins))),
    is_active = COALESCE(p_is_active, is_active)
  WHERE id = p_doctor_id
  RETURNING * INTO v_doc;

  RETURN to_jsonb(v_doc);
END;
$$;

-- 9. GRANTS & REALTIME PUBLICATION
GRANT EXECUTE ON FUNCTION public.register_hospital_with_dev_key(text, text, text, text, text, text, text, text, text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.login_hospital_account(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_session_context(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.logout_hospital_session(text) TO anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_reception_workspace(text, date) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_patient_by_mobile(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_token_v2(text, uuid, text, text, integer, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_token_status_v2(text, uuid, text, text, date) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.advance_doctor_queue_v2(text, uuid, boolean, text, date) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_crm_patients(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_patient_visit_history(text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_doctor_v2(text, text, text, text, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_doctor_status_v2(text, uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_doctor_v2(text, uuid, text, text, text, integer, boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_hospital_settings_v2(text, text, text, text, boolean) TO anon, authenticated;

GRANT EXECUTE ON FUNCTION public.login_developer_panel(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.logout_developer_panel(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_developer_dashboard(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dev_update_hospital(text, uuid, text, text, text, text, text, text, integer, numeric, text, boolean, boolean, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dev_add_hospital_doctor(text, uuid, text, text, text, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dev_update_doctor(text, uuid, text, text, text, integer, boolean) TO anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_public_token_status(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_patient_feedback(text, integer, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_hospital_board(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.self_checkin_token(text, uuid, text, text) TO anon, authenticated;

-- Idempotent Realtime publication registration
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.public_doctor_queues;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Refresh PostgREST API schema cache immediately
NOTIFY pgrst, 'reload schema';
