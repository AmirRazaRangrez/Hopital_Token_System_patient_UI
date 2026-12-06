import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Activity, Clock, Phone, Stethoscope, User } from 'lucide-react';
import { getErrorMessage, supabase } from '../lib/supabase';
import type { PublicDoctorQueue } from '../types/database';

interface BoardResponse {
  hospital: {
    id: string;
    name: string;
    slug: string;
    city: string | null;
    self_checkin_enabled: boolean;
  };
  queues: PublicDoctorQueue[];
}

export function SelfCheckinPage() {
  const { hospitalSlug } = useParams<{ hospitalSlug: string }>();
  const [searchParams] = useSearchParams();
  const preselectedDoctorId = searchParams.get('doctor');
  const navigate = useNavigate();

  const [board, setBoard] = useState<BoardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [doctorId, setDoctorId] = useState('');
  const [patientName, setPatientName] = useState('');
  const [patientMobile, setPatientMobile] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!hospitalSlug) return;
    supabase
      .rpc('get_public_hospital_board', { p_hospital_slug: hospitalSlug })
      .then(({ data }) => {
        if (data) {
          const parsed = data as BoardResponse;
          setBoard(parsed);
          const matchedPreselected = preselectedDoctorId
            ? parsed.queues.find(
                (q) => q.doctor_id === preselectedDoctorId && q.doctor_status !== 'closed'
              )
            : undefined;
          const firstAvail =
            matchedPreselected || parsed.queues.find((q) => q.doctor_status !== 'closed');
          if (firstAvail) setDoctorId(firstAvail.doctor_id);
        }
        setLoading(false);
      });
  }, [hospitalSlug, preselectedDoctorId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hospitalSlug || !doctorId) return;
    setSubmitting(true);
    setError(null);

    try {
      const { data, error: rpcErr } = await supabase.rpc('self_checkin_token', {
        p_hospital_slug: hospitalSlug,
        p_doctor_id: doctorId,
        p_patient_name: patientName,
        p_patient_mobile: patientMobile,
      });

      if (rpcErr) throw rpcErr;
      const result = data as { tracking_code: string };
      navigate(`/track/${result.tracking_code}`);
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to generate token.'));
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-sm text-slate-500">
        Loading clinic check-in...
      </div>
    );
  }

  if (!board || !board.hospital.self_checkin_enabled) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-center">
        <div className="max-w-md bg-white rounded-3xl border border-slate-200 p-8">
          <h1 className="text-lg font-bold text-slate-900">Self Check-In Unavailable</h1>
          <p className="text-sm text-slate-500 mt-1">
            Please ask the hospital reception desk to issue your OPD token.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-teal-50/70 to-slate-50 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-3xl shadow-xl border border-slate-200/80 p-6 sm:p-7 space-y-5">
        <div className="text-center">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-teal-50 text-teal-700 text-xs font-bold">
            <Activity className="w-3.5 h-3.5" />
            Walk-In Self Check-In
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900 mt-2">{board.hospital.name}</h1>
          {board.hospital.city && (
            <p className="text-xs text-slate-500 mt-0.5">{board.hospital.city}</p>
          )}
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-700">
              1. Choose Doctor / OPD
            </label>
            <div className="space-y-2">
              {board.queues.map((q) => {
                const disabled = q.doctor_status === 'closed';
                const estMins = q.waiting_count * q.avg_consult_mins;
                return (
                  <button
                    key={q.doctor_id}
                    type="button"
                    disabled={disabled}
                    onClick={() => setDoctorId(q.doctor_id)}
                    className={`w-full text-left p-3.5 rounded-2xl border transition flex items-center justify-between ${
                      doctorId === q.doctor_id
                        ? 'border-teal-600 bg-teal-50/70 ring-2 ring-teal-500/20'
                        : 'border-slate-200 hover:bg-slate-50'
                    } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Stethoscope className="w-4 h-4 text-teal-600" />
                      <div>
                        <p className="text-sm font-bold text-slate-900">{q.doctor_name}</p>
                        <p className="text-xs text-slate-500">
                          {q.specialty} • {q.room_number}
                        </p>
                      </div>
                    </div>
                    <div className="text-right text-xs">
                      <span className="font-bold text-slate-800 block">
                        {q.waiting_count} waiting
                      </span>
                      <span className="text-slate-400 inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" /> ~{estMins}m
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              2. Patient Full Name *
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                required
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
                placeholder="Your full name"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              3. Mobile Number *
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="tel"
                required
                value={patientMobile}
                onChange={(e) => setPatientMobile(e.target.value)}
                placeholder="9876543210"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || !doctorId}
            className="w-full py-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-bold shadow-md shadow-teal-600/20 disabled:opacity-60"
          >
            {submitting ? 'Generating Your Token...' : 'Get Live OPD Token'}
          </button>
        </form>
      </div>
    </div>
  );
}
