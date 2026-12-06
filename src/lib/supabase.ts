import { createClient } from '@supabase/supabase-js';

const rawUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseUrl = rawUrl ? rawUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '') : '';
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

if (!isSupabaseConfigured) {
  console.warn(
    'Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in environment variables.'
  );
}

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
  }
);

const PUBLIC_URL_STORAGE_KEY = 'medqueue_public_base_url';

export function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg;
  }
  return fallback;
}

export function getPublicBaseUrl(): string {
  try {
    const saved = localStorage.getItem(PUBLIC_URL_STORAGE_KEY);
    if (saved && /^https?:\/\//i.test(saved)) {
      return saved.replace(/\/$/, '');
    }
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    const host = window.location.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') {
      return window.location.origin;
    }
  }
  const envUrl = (import.meta.env.VITE_PUBLIC_APP_URL as string | undefined) || '';
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/$/, '');
  }
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    return window.location.origin;
  }
  return 'http://localhost:5173';
}

export function setPublicBaseUrl(url: string): void {
  const cleaned = url.trim().replace(/\/$/, '');
  if (!cleaned) {
    localStorage.removeItem(PUBLIC_URL_STORAGE_KEY);
    return;
  }
  localStorage.setItem(PUBLIC_URL_STORAGE_KEY, cleaned);
}

export function buildTrackUrl(trackingCode: string): string {
  return `${getPublicBaseUrl()}/track/${trackingCode}`;
}

export function buildTvUrl(hospitalSlug: string): string {
  return `${getPublicBaseUrl()}/tv/${hospitalSlug}`;
}

export function buildCheckinUrl(hospitalSlug: string, doctorId?: string): string {
  const base = `${getPublicBaseUrl()}/checkin/${hospitalSlug}`;
  return doctorId ? `${base}?doctor=${encodeURIComponent(doctorId)}` : base;
}

export function buildWhatsAppShareUrl(params: {
  mobile: string;
  patientName: string;
  hospitalName: string;
  doctorName: string;
  tokenNumber: number;
  trackingUrl: string;
}): string {
  let digits = params.mobile.replace(/[^0-9]/g, '');
  if (digits.length === 10) {
    digits = `91${digits}`;
  }
  const message =
    `Hello ${params.patientName},\n` +
    `Your OPD Token at *${params.hospitalName}* is *#${params.tokenNumber}* (${params.doctorName}).\n\n` +
    `Track your live turn & wait time here:\n${params.trackingUrl}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
