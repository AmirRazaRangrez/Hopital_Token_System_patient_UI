import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  SkipForward,
  Stethoscope,
  UserCheck,
  Volume2,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';
import type { Doctor, DoctorStatus, TokenRecord } from '../types/database';
import { DoctorStatusBadge, TokenStatusBadge } from '../components/StatusBadge';

function getTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

export function DoctorConsolePage() {
  const { hospital, sessionToken, loading, signOut } = useAuth();
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const [tokens, setTokens] = useState<TokenRecord[]>([]);
  const [patientHistory, setPatientHistory] = useState<TokenRecord[]>([]);
  const [visitNotes, setVisitNotes] = useState('');
  const [nextVisitDate, setNextVisitDate] = useState('');
  const [busy, setBusy] = useState(false);

  const hospitalId = hospital?.id;

  const loadData = useCallback(async () => {
    if (!sessionToken) return;
    const { data, error } = await supabase.rpc('get_reception_workspace', {
      p_session_token: sessionToken,
      p_queue_date: getTodayIso(),
    });

    if (error) {
      if (error.message?.includes('SESSION_EXPIRED')) {
        await signOut();
      }
      return;
    }

    if (data) {
      const payload = data as { doctors: Doctor[]; tokens: TokenRecord[] };
      setDoctors(payload.doctors || []);
      setSelectedDoctorId((prev) => prev || payload.doctors?.[0]?.id || '');
      setTokens(payload.tokens || []);
    }
  }, [sessionToken, signOut]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!hospitalId) return;
    const channel = supabase
      .channel(`doctor-console-${hospitalId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'public_doctor_queues',
          filter: `hospital_id=eq.${hospitalId}`,
        },
        () => loadData()
      )
      .subscribe();

    const fallback = setInterval(loadData, 20000);
    return () => {
      clearInterval(fallback);
      supabase.removeChannel(channel);
    };
  }, [hospitalId, loadData]);

  const selectedDoctor = doctors.find((d) => d.id === selectedDoctorId);
  const docTokens = tokens.filter((t) => t.doctor_id === selectedDoctorId);
  const currentPatient =
    docTokens.find((t) => t.status === 'in_consultation') ||
    docTokens.find((t) => t.status === 'called') ||
    null;
  const waitingList = docTokens.filter((t) => t.status === 'waiting');

  // Load past CRM visits for current patient
  useEffect(() => {
    if (!currentPatient || !sessionToken) {
      setPatientHistory([]);
      return;
    }
    supabase
      .rpc('get_patient_visit_history', {
        p_session_token: sessionToken,
        p_patient_id: currentPatient.patient_id,
      })
      .then(({ data }) => {
        const list = ((data as TokenRecord[]) || []).filter((h) => h.id !== currentPatient.id);
        setPatientHistory(list.slice(0, 5));
      });
  }, [currentPatient, sessionToken]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading Doctor Console...
      </div>
    );
  }

  if (!sessionToken || !hospital) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-3xl border border-slate-200 p-7 text-center space-y-4">
          <Stethoscope className="w-10 h-10 text-teal-600 mx-auto" />
          <h1 className="text-lg font-bold text-slate-900">Sign In Required</h1>
          <p className="text-xs text-slate-500">
            Please sign in with your Hospital Login ID and Password on the main Reception screen
            first.
          </p>
          <Link
            to="/"
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-teal-600 text-white text-sm font-semibold"
          >
            Go to Sign In
          </Link>
        </div>
      </div>
    );
  }

  const handleCompleteAndCallNext = async () => {
    if (!selectedDoctorId || !sessionToken) return;
    setBusy(true);
    await supabase.rpc('advance_doctor_queue_v2', {
      p_session_token: sessionToken,
      p_doctor_id: selectedDoctorId,
      p_complete_current: Boolean(currentPatient),
      p_visit_notes: visitNotes || null,
      p_next_visit_date: nextVisitDate || null,
    });
    setVisitNotes('');
    setNextVisitDate('');
    setBusy(false);
    await loadData();
  };

  const handleSkipCurrent = async () => {
    if (!currentPatient || !sessionToken) return;
    setBusy(true);
    await supabase.rpc('update_token_status_v2', {
      p_session_token: sessionToken,
      p_token_id: currentPatient.id,
      p_status: 'skipped',
      p_visit_notes: null,
      p_next_visit_date: null,
    });
    await supabase.rpc('advance_doctor_queue_v2', {
      p_session_token: sessionToken,
      p_doctor_id: selectedDoctorId,
      p_complete_current: false,
      p_visit_notes: null,
      p_next_visit_date: null,
    });
    setBusy(false);
    await loadData();
  };

  const handleStatusToggle = async (status: DoctorStatus) => {
    if (!selectedDoctor || !sessionToken) return;
    await supabase.rpc('update_doctor_status_v2', {
      p_session_token: sessionToken,
      p_doctor_id: selectedDoctor.id,
      p_status: status,
    });
    await loadData();
  };

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700"
              title="Back to Reception"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                Doctor OPD Console — {hospital.name}
              </h1>
              <p className="text-xs text-slate-500">1-Click queue control & patient history</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedDoctorId}
              onChange={(e) => setSelectedDoctorId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold bg-white outline-none"
            >
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.room_number})
                </option>
              ))}
            </select>

            {selectedDoctor && (
              <div className="flex items-center gap-1">
                {(['available', 'on_break', 'closed'] as const).map((st) => (
                  <button
                    key={st}
                    onClick={() => handleStatusToggle(st)}
                    className={`px-2.5 py-2 rounded-xl text-xs font-semibold border transition ${
                      selectedDoctor.status === st
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {st === 'available' ? 'Available' : st === 'on_break' ? 'Break' : 'Closed'}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Active Patient Consultation Panel */}
          <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 shadow-sm p-6 space-y-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Current Patient
              </span>
              {selectedDoctor && <DoctorStatusBadge status={selectedDoctor.status} />}
            </div>

            {currentPatient ? (
              <div className="space-y-4">
                <div className="flex items-center gap-4 p-4 rounded-2xl bg-sky-50 border border-sky-100">
                  <div className="w-16 h-16 rounded-2xl bg-sky-600 text-white flex items-center justify-center text-2xl font-extrabold shrink-0">
                    #{currentPatient.token_number}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl font-extrabold text-slate-900">
                        {currentPatient.patient_name}
                      </h2>
                      <TokenStatusBadge status={currentPatient.status} />
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Mobile: {currentPatient.patient_mobile}
                      {currentPatient.reason ? ` • Reason: ${currentPatient.reason}` : ''}
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  <textarea
                    rows={3}
                    value={visitNotes}
                    onChange={(e) => setVisitNotes(e.target.value)}
                    placeholder="Optional visit summary / advice (shown on patient's Thank You screen & CRM)..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                  />
                  <div className="flex items-center gap-3">
                    <label className="text-xs font-semibold text-slate-600 shrink-0">
                      Next Follow-Up:
                    </label>
                    <input
                      type="date"
                      value={nextVisitDate}
                      onChange={(e) => setNextVisitDate(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-2.5 pt-1">
                  <button
                    onClick={handleCompleteAndCallNext}
                    disabled={busy}
                    className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {waitingList.length > 0
                      ? 'Complete & Call Next Patient'
                      : 'Complete Consultation'}
                  </button>
                  <button
                    onClick={handleSkipCurrent}
                    disabled={busy}
                    className="inline-flex items-center justify-center gap-1.5 py-3 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold transition"
                  >
                    <SkipForward className="w-4 h-4" />
                    Skip / Hold
                  </button>
                </div>

                {patientHistory.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                      Past Visits (CRM)
                    </p>
                    {patientHistory.map((h) => (
                      <div
                        key={h.id}
                        className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 text-xs space-y-1"
                      >
                        <p className="font-semibold text-slate-700">
                          {new Date(h.issued_at).toLocaleDateString()} — Token #{h.token_number}
                        </p>
                        {h.visit_notes && <p className="text-slate-600">{h.visit_notes}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="py-10 text-center space-y-4">
                <UserCheck className="w-12 h-12 text-slate-300 mx-auto" />
                <div>
                  <p className="text-base font-bold text-slate-800">No Patient in Cabin</p>
                  <p className="text-xs text-slate-500 mt-1">
                    {waitingList.length} patient(s) waiting in queue.
                  </p>
                </div>
                {waitingList.length > 0 && (
                  <button
                    onClick={handleCompleteAndCallNext}
                    disabled={busy}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold shadow-md transition"
                  >
                    <Volume2 className="w-4 h-4" />
                    Call Next Patient (#{waitingList[0].token_number})
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Waiting Queue List */}
          <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Waiting Queue</h3>
              <span className="px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 text-xs font-bold">
                {waitingList.length} Waiting
              </span>
            </div>

            {waitingList.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-400">
                <Clock className="w-8 h-8 mx-auto mb-2 opacity-60" />
                Queue is empty
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[480px] overflow-y-auto">
                {waitingList.map((t) => (
                  <div key={t.id} className="p-4 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <span className="w-10 h-10 rounded-xl bg-slate-100 font-bold text-slate-800 flex items-center justify-center">
                        #{t.token_number}
                      </span>
                      <div>
                        <p className="text-sm font-bold text-slate-900">{t.patient_name}</p>
                        <p className="text-xs text-slate-500">
                          {t.visit_type === 'emergency' ? 'Emergency Priority' : t.patient_mobile}
                        </p>
                      </div>
                    </div>
                    <TokenStatusBadge status={t.status} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
