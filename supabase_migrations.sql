-- ============================================================================
-- MedQueue / Hospital Token SaaS - Complete Supabase Database Migrations
-- ============================================================================
-- HOW TO MIGRATE TO A NEW SUPABASE PROJECT:
-- 1. Create a new project in Supabase.
-- 2. Open SQL Editor -> New Query -> Paste this ENTIRE file -> Click "Run".
-- 3. Go to Authentication -> Providers -> Email:
--    (Recommended) Turn OFF "Confirm email" for instant hospital registration,
--    or keep it ON if you want email verification before first setup.
-- 4. Copy your new Project URL and Publishable Key into .env.local:
--      VITE_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
--      VITE_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_OR_ANON_KEY
-- ============================================================================

-- 1. EXTENSIONS
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 2. TABLES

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
  self_checkin_enabled boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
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

-- Staff / Admins linked to Auth Users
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

-- 3. INDEXES FOR PERFORMANCE (500+ Hospitals & Fast CRM Search)
CREATE INDEX IF NOT EXISTS idx_hospitals_slug ON public.hospitals (slug);
CREATE INDEX IF NOT EXISTS idx_hospital_members_user ON public.hospital_members (user_id);
CREATE INDEX IF NOT EXISTS idx_doctors_hospital ON public.doctors (hospital_id, is_active);
CREATE INDEX IF NOT EXISTS idx_patients_hospital_mobile ON public.patients (hospital_id, mobile);
CREATE INDEX IF NOT EXISTS idx_tokens_hospital_date ON public.tokens (hospital_id, queue_date, status);
CREATE INDEX IF NOT EXISTS idx_tokens_tracking_code ON public.tokens (tracking_code);
CREATE INDEX IF NOT EXISTS idx_tokens_patient_history ON public.tokens (patient_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_public_queues_hospital ON public.public_doctor_queues (hospital_id);

-- 4. HELPER FUNCTIONS (SECURITY DEFINER)

CREATE OR REPLACE FUNCTION public.is_hospital_member(p_hospital_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.hospital_members
    WHERE hospital_id = p_hospital_id
      AND user_id = auth.uid()
  );
$$;

-- Helper to refresh the zero-PII public queue snapshot for a doctor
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

  -- Active token being served right now (in_consultation or called)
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

  -- Next waiting token numbers (numbers only, no patient PII)
  SELECT
    COALESCE(jsonb_agg(sub.token_number), '[]'::jsonb),
    COUNT(*)::integer
  INTO v_waiting, v_waiting_count
  FROM (
    SELECT t.token_number
    FROM public.tokens t
    WHERE t.doctor_id = p_doctor_id
      AND t.queue_date = CURRENT_DATE
      AND t.status = 'waiting'
    ORDER BY t.priority DESC, t.token_number ASC
    LIMIT 10
  ) sub;

  -- Recompute true waiting count (in case > 10)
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

-- Trigger functions to keep public_doctor_queues always synced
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

-- 5. ROW-LEVEL SECURITY (RLS)

ALTER TABLE public.hospitals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospital_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_doctor_queues ENABLE ROW LEVEL SECURITY;

-- Hospitals: Only members can view/update their own hospital
DROP POLICY IF EXISTS "members_select_hospital" ON public.hospitals;
CREATE POLICY "members_select_hospital" ON public.hospitals
  FOR SELECT TO authenticated
  USING (public.is_hospital_member(id));

DROP POLICY IF EXISTS "members_update_hospital" ON public.hospitals;
CREATE POLICY "members_update_hospital" ON public.hospitals
  FOR UPDATE TO authenticated
  USING (public.is_hospital_member(id))
  WITH CHECK (public.is_hospital_member(id));

-- Hospital members: Users can read their own memberships & hospital teammates
DROP POLICY IF EXISTS "members_select_self_or_hospital" ON public.hospital_members;
CREATE POLICY "members_select_self_or_hospital" ON public.hospital_members
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_hospital_member(hospital_id));

-- Doctors: Members can manage their hospital's doctors
DROP POLICY IF EXISTS "members_all_doctors" ON public.doctors;
CREATE POLICY "members_all_doctors" ON public.doctors
  FOR ALL TO authenticated
  USING (public.is_hospital_member(hospital_id))
  WITH CHECK (public.is_hospital_member(hospital_id));

-- Patients CRM: Strictly private to authenticated hospital staff
DROP POLICY IF EXISTS "members_all_patients" ON public.patients;
CREATE POLICY "members_all_patients" ON public.patients
  FOR ALL TO authenticated
  USING (public.is_hospital_member(hospital_id))
  WITH CHECK (public.is_hospital_member(hospital_id));

-- Tokens: Strictly private to authenticated hospital staff
DROP POLICY IF EXISTS "members_all_tokens" ON public.tokens;
CREATE POLICY "members_all_tokens" ON public.tokens
  FOR ALL TO authenticated
  USING (public.is_hospital_member(hospital_id))
  WITH CHECK (public.is_hospital_member(hospital_id));

-- Public Zero-PII Queue Snapshots: Anyone can read & subscribe via Realtime
DROP POLICY IF EXISTS "public_read_queue_snapshots" ON public.public_doctor_queues;
CREATE POLICY "public_read_queue_snapshots" ON public.public_doctor_queues
  FOR SELECT TO anon, authenticated
  USING (true);

-- 6. APPLICATION RPC FUNCTIONS

-- A. Register New Hospital + Admin Membership + First Doctor (Atomic Onboarding)
CREATE OR REPLACE FUNCTION public.register_hospital_admin(
  p_hospital_name text,
  p_facility_type text DEFAULT 'clinic',
  p_phone text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_admin_name text DEFAULT 'Admin',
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
  v_user_id uuid := auth.uid();
  v_user_email text;
  v_base_slug text;
  v_slug text;
  v_hospital_id uuid;
  v_doctor_id uuid;
  v_suffix text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to register a hospital.';
  END IF;

  SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id;

  -- Build unique URL slug
  v_base_slug := trim(both '-' FROM regexp_replace(lower(COALESCE(p_hospital_name, 'clinic')), '[^a-z0-9]+', '-', 'g'));
  IF v_base_slug = '' THEN
    v_base_slug := 'clinic';
  END IF;
  v_suffix := substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
  v_slug := v_base_slug || '-' || v_suffix;

  INSERT INTO public.hospitals (
    name, slug, facility_type, phone, email, address, city, created_by
  ) VALUES (
    trim(p_hospital_name),
    v_slug,
    CASE WHEN p_facility_type IN ('clinic', 'opd', 'hospital') THEN p_facility_type ELSE 'clinic' END,
    p_phone,
    v_user_email,
    p_address,
    p_city,
    v_user_id
  )
  RETURNING id INTO v_hospital_id;

  INSERT INTO public.hospital_members (hospital_id, user_id, role, display_name)
  VALUES (v_hospital_id, v_user_id, 'admin', COALESCE(NULLIF(trim(p_admin_name), ''), 'Reception Admin'));

  INSERT INTO public.doctors (hospital_id, name, specialty, room_number)
  VALUES (
    v_hospital_id,
    COALESCE(NULLIF(trim(p_first_doctor_name), ''), 'Dr. General OPD'),
    COALESCE(NULLIF(trim(p_first_doctor_specialty), ''), 'General Physician'),
    COALESCE(NULLIF(trim(p_first_doctor_room), ''), 'Room 1')
  )
  RETURNING id INTO v_doctor_id;

  PERFORM public.refresh_public_doctor_queue(v_doctor_id);

  RETURN jsonb_build_object(
    'hospital_id', v_hospital_id,
    'slug', v_slug,
    'doctor_id', v_doctor_id
  );
END;
$$;

-- B. Generate Safe Random Tracking Code (uses pg_catalog built-ins only)
CREATE OR REPLACE FUNCTION public.generate_tracking_code()
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_code text;
BEGIN
  v_code := 'tk-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
  RETURN v_code;
END;
$$;

-- C. Atomic Issue Token (Enforces Plan Limit + Updates CRM + Prevents Duplicates)
CREATE OR REPLACE FUNCTION public.issue_token(
  p_hospital_id uuid,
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
  v_hospital public.hospitals%ROWTYPE;
  v_month_count integer;
  v_clean_mobile text;
  v_patient_id uuid;
  v_next_num integer;
  v_tracking_code text;
  v_token public.tokens%ROWTYPE;
BEGIN
  IF NOT public.is_hospital_member(p_hospital_id) THEN
    RAISE EXCEPTION 'Access denied for this hospital.';
  END IF;

  SELECT * INTO v_hospital FROM public.hospitals WHERE id = p_hospital_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hospital not found.';
  END IF;

  -- Check Monthly SaaS Plan Quota
  SELECT COUNT(*)::integer INTO v_month_count
  FROM public.tokens
  WHERE hospital_id = p_hospital_id
    AND date_trunc('month', issued_at) = date_trunc('month', now());

  IF v_hospital.plan_tier = 'free' AND v_month_count >= v_hospital.monthly_token_limit THEN
    RAISE EXCEPTION 'FREE_LIMIT_REACHED: Monthly free plan limit (% tokens) reached. Upgrade plan to issue more tokens.', v_hospital.monthly_token_limit;
  END IF;

  v_clean_mobile := regexp_replace(COALESCE(p_patient_mobile, ''), '[^0-9+]', '', 'g');
  IF length(v_clean_mobile) < 6 THEN
    RAISE EXCEPTION 'Please enter a valid patient mobile number.';
  END IF;

  -- Upsert Patient CRM Record
  INSERT INTO public.patients (hospital_id, mobile, name, age, gender)
  VALUES (
    p_hospital_id,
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

  -- Advisory lock guarantees sequential token numbers even across multiple PCs
  PERFORM pg_advisory_xact_lock(hashtext(p_hospital_id::text || ':' || p_doctor_id::text || ':' || CURRENT_DATE::text));

  SELECT COALESCE(MAX(token_number), 0) + 1
  INTO v_next_num
  FROM public.tokens
  WHERE hospital_id = p_hospital_id
    AND doctor_id = p_doctor_id
    AND queue_date = CURRENT_DATE;

  v_tracking_code := public.generate_tracking_code();

  INSERT INTO public.tokens (
    hospital_id, doctor_id, patient_id, queue_date, token_number,
    tracking_code, patient_name, patient_mobile, visit_type,
    priority, status, reason
  )
  VALUES (
    p_hospital_id,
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
    p_reason
  )
  RETURNING * INTO v_token;

  RETURN to_jsonb(v_token);
END;
$$;

-- D. Advance Queue (Complete current patient & Call Next waiting patient)
CREATE OR REPLACE FUNCTION public.advance_doctor_queue(
  p_hospital_id uuid,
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
  v_completed_id uuid;
  v_next_token public.tokens%ROWTYPE;
BEGIN
  IF NOT public.is_hospital_member(p_hospital_id) THEN
    RAISE EXCEPTION 'Access denied.';
  END IF;

  IF p_complete_current THEN
    UPDATE public.tokens
    SET
      status = 'completed',
      completed_at = now(),
      visit_notes = COALESCE(NULLIF(trim(p_visit_notes), ''), visit_notes),
      next_visit_date = COALESCE(p_next_visit_date, next_visit_date)
    WHERE id = (
      SELECT id FROM public.tokens
      WHERE hospital_id = p_hospital_id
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

  -- Pick next waiting patient (emergency priority first, then earliest token)
  SELECT * INTO v_next_token
  FROM public.tokens
  WHERE hospital_id = p_hospital_id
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

-- E. Public Patient Live Tracking Status (Called by /track/:tracking_code)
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

-- F. Patient Feedback on Thank You Screen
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

-- G. Public Waiting Room TV & Self-Checkin Metadata (Zero Patient PII)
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

-- H. Patient Walk-in QR Self Check-in (Respects Plan Limit & Atomic Token #)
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
  IF NOT FOUND OR NOT v_hospital.self_checkin_enabled THEN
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

-- 7. GRANTS & REALTIME PUBLICATION
GRANT EXECUTE ON FUNCTION public.register_hospital_admin(text, text, text, text, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.issue_token(uuid, uuid, text, text, integer, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.advance_doctor_queue(uuid, uuid, boolean, text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_token_status(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_patient_feedback(text, integer, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_hospital_board(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.self_checkin_token(text, uuid, text, text) TO anon, authenticated;

-- Enable Supabase Realtime for both staff tables and public zero-PII queue snapshots
ALTER PUBLICATION supabase_realtime ADD TABLE public.tokens;
ALTER PUBLICATION supabase_realtime ADD TABLE public.doctors;
ALTER PUBLICATION supabase_realtime ADD TABLE public.public_doctor_queues;
