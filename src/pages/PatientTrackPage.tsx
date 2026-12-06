import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Activity,
  BellRing,
  Calendar,
  CheckCircle2,
  Clock,
  HeartHandshake,
  MapPin,
  Phone,
  RefreshCw,
  Star,
  Stethoscope,
  XCircle,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { PublicTokenStatus } from '../types/database';

export function PatientTrackPage() {
  const { trackingCode } = useParams<{ trackingCode: string }>();
  const [data, setData] = useState<PublicTokenStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  // Thank You feedback state
  const [rating, setRating] = useState<number>(0);
  const [comment, setComment] = useState('');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [feedbackSaved, setFeedbackSaved] = useState(false);

  const loadStatus = useCallback(async () => {
    if (!trackingCode) return;
    const { data: res, error } = await supabase.rpc('get_public_token_status', {
      p_tracking_code: trackingCode,
    });

    if (error || !res) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    const payload = res as PublicTokenStatus;
    setData(payload);
    if (payload.feedback_rating) {
      setRating(payload.feedback_rating);
      setFeedbackSaved(true);
    }
    setNotFound(false);
    setLoading(false);
  }, [trackingCode]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  // Subscribe to zero-PII public_doctor_queues for instant live updates
  useEffect(() => {
    const doctorId = data?.doctor?.id;
    if (!doctorId) return;

    const channel = supabase
      .channel(`patient-track-${doctorId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'public_doctor_queues',
          filter: `doctor_id=eq.${doctorId}`,
        },
        () => {
          loadStatus();
        }
      )
      .subscribe();

    const fallbackTimer = setInterval(loadStatus, 15000);
    return () => {
      clearInterval(fallbackTimer);
      supabase.removeChannel(channel);
    };
  }, [data?.doctor?.id, loadStatus]);

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackingCode || rating < 1) return;
    setSubmittingFeedback(true);
    const { error } = await supabase.rpc('submit_patient_feedback', {
      p_tracking_code: trackingCode,
      p_rating: rating,
      p_comment: comment || null,
    });
    setSubmittingFeedback(false);
    if (!error) {
      setFeedbackSaved(true);
      loadStatus();
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <Activity className="w-8 h-8 text-teal-600 animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-600">Loading live token status...</p>
        </div>
      </div>
    );
  }

  if (notFound || !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-3xl border border-slate-200 p-8 text-center shadow-sm">
          <XCircle className="w-12 h-12 text-rose-500 mx-auto mb-3" />
          <h1 className="text-lg font-bold text-slate-900">Token Link Not Found</h1>
          <p className="text-sm text-slate-500 mt-1">
            Please verify the link sent by the hospital reception or request a fresh tracking link.
          </p>
        </div>
      </div>
    );
  }

  // THANK YOU SCREEN — Automatically displayed once consultation is completed
  if (data.status === 'completed') {
    return (
      <div className="min-h-screen bg-gradient-to-b from-emerald-50 via-white to-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-3xl shadow-xl shadow-emerald-900/5 border border-emerald-100 overflow-hidden">
          <div className="bg-gradient-to-r from-emerald-600 to-teal-600 p-7 text-center text-white">
            <div className="w-16 h-16 rounded-full bg-white/20 flex items-center justify-center mx-auto mb-3">
              <HeartHandshake className="w-9 h-9 text-white" />
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight">Thank You for Visiting!</h1>
            <p className="text-sm text-emerald-50 mt-1">
              We wish you a quick and healthy recovery, {data.patient_first_name}.
            </p>
          </div>

          <div className="p-6 space-y-5">
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">Hospital / Clinic</span>
                <span className="font-bold text-slate-900">{data.hospital.name}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">Doctor</span>
                <span className="font-semibold text-slate-800">{data.doctor.name}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">Completed Token</span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5" /> #{data.token_number}
                </span>
              </div>
            </div>

            {data.visit_notes && (
              <div className="p-4 rounded-2xl bg-teal-50/70 border border-teal-100 text-sm">
                <p className="text-xs font-bold uppercase tracking-wider text-teal-800 mb-1">
                  Visit Summary & Advice
                </p>
                <p className="text-slate-700 leading-relaxed">{data.visit_notes}</p>
              </div>
            )}

            {data.next_visit_date && (
              <div className="flex items-center gap-3 p-3.5 rounded-2xl bg-sky-50 border border-sky-100 text-sm text-sky-900">
                <Calendar className="w-5 h-5 text-sky-600 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-sky-700">Suggested Next Follow-Up</p>
                  <p className="font-bold">{data.next_visit_date}</p>
                </div>
              </div>
            )}

            {/* Patient Experience Feedback */}
            <div className="pt-2 border-t border-slate-100">
              {feedbackSaved ? (
                <div className="text-center py-2">
                  <p className="text-sm font-bold text-emerald-700">
                    Thank you for your {rating}/5 feedback!
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Your review helps {data.hospital.name} serve patients better.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSubmitFeedback} className="space-y-3 text-center">
                  <p className="text-xs font-semibold text-slate-700">
                    How was your waiting & consultation experience?
                  </p>
                  <div className="flex items-center justify-center gap-2">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setRating(star)}
                        className="p-1 transition transform hover:scale-110"
                      >
                        <Star
                          className={`w-7 h-7 ${
                            star <= rating
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-slate-300'
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                  {rating > 0 && (
                    <>
                      <input
                        type="text"
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                        placeholder="Optional comment..."
                        className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-teal-500"
                      />
                      <button
                        type="submit"
                        disabled={submittingFeedback}
                        className="w-full py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold transition"
                      >
                        {submittingFeedback ? 'Submitting...' : 'Submit Feedback'}
                      </button>
                    </>
                  )}
                </form>
              )}
            </div>

            {data.hospital.phone && (
              <p className="text-center text-xs text-slate-400 pt-1">
                Need help? Call Reception: {data.hospital.phone}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  // LIVE WAITING / CALLED / HOLD SCREEN
  const isCalled = data.status === 'called' || data.status === 'in_consultation';

  return (
    <div className="min-h-screen bg-gradient-to-b from-teal-50/70 via-slate-50 to-white py-6 px-4 flex flex-col items-center justify-center">
      <div className="max-w-md w-full space-y-4">
        {/* Hospital Header */}
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-5 text-center">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-teal-50 text-teal-700 text-[11px] font-bold uppercase tracking-wider">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
            Live Queue Tracking
          </div>
          <h1 className="text-xl font-extrabold text-slate-900 mt-2">{data.hospital.name}</h1>
          {(data.hospital.address || data.hospital.city) && (
            <p className="text-xs text-slate-500 mt-1 flex items-center justify-center gap-1">
              <MapPin className="w-3.5 h-3.5" />
              {[data.hospital.address, data.hospital.city].filter(Boolean).join(', ')}
            </p>
          )}
        </div>

        {/* Turn Alert Banner */}
        {isCalled && (
          <div className="bg-sky-600 text-white rounded-3xl p-5 shadow-lg shadow-sky-600/25 flex items-center gap-4 animate-pulse">
            <div className="w-12 h-12 rounded-2xl bg-white/20 flex items-center justify-center shrink-0">
              <BellRing className="w-7 h-7" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-sky-100">
                It&apos;s Your Turn Now!
              </p>
              <p className="text-base font-extrabold">
                Please proceed to {data.doctor.room_number} ({data.doctor.name})
              </p>
            </div>
          </div>
        )}

        {data.status === 'skipped' && (
          <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl p-4 text-xs font-medium text-center">
            Your token is currently <strong>On Hold</strong> because you were unavailable when
            called. Please inform the reception desk when you arrive.
          </div>
        )}

        {data.status === 'cancelled' && (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl p-4 text-xs font-medium text-center">
            This token was cancelled. Contact reception if you still need a consultation.
          </div>
        )}

        {/* Main Token & Live Queue Card */}
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-lg shadow-slate-200/40 p-6 space-y-5">
          <div className="grid grid-cols-2 gap-3 text-center">
            <div className="p-4 rounded-2xl bg-teal-600 text-white">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-100">
                Your Token
              </p>
              <p className="text-4xl font-extrabold mt-1">#{data.token_number}</p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-900 text-white">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                Now Serving
              </p>
              <p className="text-4xl font-extrabold mt-1">
                {data.current_serving_token ? `#${data.current_serving_token}` : '—'}
              </p>
            </div>
          </div>

          {data.status === 'waiting' && (
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-100 text-center">
                <p className="text-[11px] font-semibold text-amber-700">Patients Ahead</p>
                <p className="text-2xl font-extrabold text-amber-900 mt-0.5">
                  {data.patients_ahead}
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-100 text-center">
                <p className="text-[11px] font-semibold text-sky-700 flex items-center justify-center gap-1">
                  <Clock className="w-3 h-3" /> Est. Wait
                </p>
                <p className="text-2xl font-extrabold text-sky-900 mt-0.5">
                  {data.estimated_wait_mins === 0
                    ? 'Next!'
                    : `~${data.estimated_wait_mins} min`}
                </p>
              </div>
            </div>
          )}

          {/* Doctor Info */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-100 text-teal-700 flex items-center justify-center">
                <Stethoscope className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900">{data.doctor.name}</p>
                <p className="text-xs text-slate-500">
                  {data.doctor.specialty} • {data.doctor.room_number}
                </p>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                data.doctor.status === 'available'
                  ? 'bg-emerald-100 text-emerald-700'
                  : data.doctor.status === 'on_break'
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-slate-200 text-slate-600'
              }`}
            >
              {data.doctor.status === 'available'
                ? 'Doctor In'
                : data.doctor.status === 'on_break'
                ? 'On Break'
                : 'Closed'}
            </span>
          </div>

          <div className="flex items-center justify-between pt-1 text-xs text-slate-400">
            <span>Patient: {data.patient_first_name}</span>
            <button
              onClick={loadStatus}
              className="inline-flex items-center gap-1 text-teal-600 font-semibold hover:underline"
            >
              <RefreshCw className="w-3 h-3" />
              Refresh
            </button>
          </div>
        </div>

        {data.hospital.phone && (
          <div className="text-center">
            <a
              href={`tel:${data.hospital.phone}`}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              <Phone className="w-3.5 h-3.5" />
              Reception: {data.hospital.phone}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
