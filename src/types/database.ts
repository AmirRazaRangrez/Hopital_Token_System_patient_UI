export type FacilityType = 'clinic' | 'opd' | 'hospital';
export type PlanTier = 'free' | 'pro' | 'enterprise';
export type DoctorStatus = 'available' | 'on_break' | 'closed';
export type MemberRole = 'admin' | 'reception' | 'doctor';
export type VisitType = 'walk_in' | 'appointment' | 'emergency';
export type TokenStatus =
  | 'waiting'
  | 'called'
  | 'in_consultation'
  | 'completed'
  | 'skipped'
  | 'cancelled';

export interface Hospital {
  id: string;
  name: string;
  slug: string;
  facility_type: FacilityType;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  plan_tier: PlanTier;
  monthly_token_limit: number;
  monthly_price?: number;
  currency?: string;
  is_active?: boolean;
  self_checkin_enabled: boolean;
  created_by: string | null;
  created_at: string;
}

export interface HospitalAccount {
  id: string;
  hospital_id: string;
  login_id: string;
  role: MemberRole;
  display_name: string;
  doctor_id: string | null;
}

export interface HospitalMember {
  id: string;
  hospital_id: string;
  user_id?: string;
  login_id?: string;
  role: MemberRole;
  display_name: string | null;
  doctor_id: string | null;
  created_at?: string;
}

export interface Doctor {
  id: string;
  hospital_id: string;
  name: string;
  specialty: string;
  room_number: string;
  avg_consult_mins: number;
  status: DoctorStatus;
  is_active: boolean;
  created_at: string;
}

export interface Patient {
  id: string;
  hospital_id: string;
  mobile: string;
  name: string;
  age: number | null;
  gender: 'Male' | 'Female' | 'Other' | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface TokenRecord {
  id: string;
  hospital_id: string;
  doctor_id: string;
  patient_id: string;
  queue_date: string;
  token_number: number;
  tracking_code: string;
  patient_name: string;
  patient_mobile: string;
  visit_type: VisitType;
  priority: number;
  status: TokenStatus;
  reason: string | null;
  visit_notes: string | null;
  next_visit_date: string | null;
  feedback_rating: number | null;
  feedback_comment: string | null;
  issued_at: string;
  called_at: string | null;
  completed_at: string | null;
}

export interface PublicTokenStatus {
  tracking_code: string;
  token_number: number;
  patient_first_name: string;
  status: TokenStatus;
  visit_type: VisitType;
  queue_date: string;
  issued_at: string;
  called_at: string | null;
  completed_at: string | null;
  visit_notes: string | null;
  next_visit_date: string | null;
  feedback_rating: number | null;
  feedback_comment: string | null;
  hospital: {
    id: string;
    name: string;
    slug: string;
    phone: string | null;
    address: string | null;
    city: string | null;
  };
  doctor: {
    id: string;
    name: string;
    specialty: string;
    room_number: string;
    status: DoctorStatus;
    avg_consult_mins: number;
  };
  current_serving_token: number | null;
  patients_ahead: number;
  estimated_wait_mins: number;
}

export interface PublicDoctorQueue {
  doctor_id: string;
  hospital_id: string;
  queue_date: string;
  current_token_number: number | null;
  current_status: TokenStatus | null;
  waiting_tokens: number[];
  waiting_count: number;
  doctor_name: string;
  specialty: string;
  room_number: string;
  doctor_status: DoctorStatus;
  avg_consult_mins: number;
  updated_at: string;
}
