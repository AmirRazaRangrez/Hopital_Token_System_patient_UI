import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Activity, Volume2, VolumeX } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { PublicDoctorQueue } from '../types/database';

interface TvBoardPayload {
  hospital: {
    id: string;
    name: string;
    slug: string;
    facility_type: string;
    city: string | null;
  };
  queues: PublicDoctorQueue[];
}

function playAnnouncementChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.15, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + duration);
    };
    playTone(587.33, 0, 0.25);
    playTone(880, 0.22, 0.45);
  } catch {
    // ignore audio block
  }
}

export function TvDisplayPage() {
  const { hospitalSlug } = useParams<{ hospitalSlug: string }>();
  const [board, setBoard] = useState<TvBoardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  const prevServingRef = useRef<Record<string, number | null>>({});

  const loadBoard = useCallback(async () => {
    if (!hospitalSlug) return;
    const { data } = await supabase.rpc('get_public_hospital_board', {
      p_hospital_slug: hospitalSlug,
    });
    if (data) {
      const parsed = data as TvBoardPayload;
      // Play chime when any doctor's current token changes
      if (soundEnabled) {
        const changed = parsed.queues.some((q) => {
          const prev = prevServingRef.current[q.doctor_id];
          return (
            q.current_token_number !== null &&
            prev !== undefined &&
            prev !== q.current_token_number
          );
        });
        if (changed) playAnnouncementChime();
      }
      parsed.queues.forEach((q) => {
        prevServingRef.current[q.doctor_id] = q.current_token_number;
      });
      setBoard(parsed);
    }
    setLoading(false);
  }, [hospitalSlug, soundEnabled]);

  useEffect(() => {
    loadBoard();
  }, [loadBoard]);

  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const hid = board?.hospital?.id;
    if (!hid) return;
    const channel = supabase
      .channel(`tv-board-${hid}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'public_doctor_queues',
          filter: `hospital_id=eq.${hid}`,
        },
        () => {
          loadBoard();
        }
      )
      .subscribe();

    const fallback = setInterval(loadBoard, 15000);
    return () => {
      clearInterval(fallback);
      supabase.removeChannel(channel);
    };
  }, [board?.hospital?.id, loadBoard]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">
        <p className="text-lg font-semibold">Loading Waiting Room Display...</p>
      </div>
    );
  }

  if (!board) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6 text-center">
        <div>
          <h1 className="text-2xl font-bold">Hospital Display Not Found</h1>
          <p className="text-slate-400 text-sm mt-2">Check the Waiting Room TV URL slug.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col justify-between p-6 sm:p-8">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-slate-800">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-teal-500/20 border border-teal-400/30 flex items-center justify-center text-teal-400">
            <Activity className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              {board.hospital.name}
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              Live OPD Token Display {board.hospital.city ? `• ${board.hospital.city}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <button
            onClick={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (next) playAnnouncementChime();
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition ${
              soundEnabled
                ? 'bg-teal-500/20 border-teal-400/40 text-teal-300'
                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
            }`}
          >
            {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            {soundEnabled ? 'Chime On' : 'Enable Chime'}
          </button>

          <div className="text-right">
            <p className="text-xl sm:text-2xl font-bold tabular-nums">
              {clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </p>
            <p className="text-xs text-slate-400">{clock.toLocaleDateString()}</p>
          </div>
        </div>
      </header>

      {/* Doctor Queue Grid */}
      <main className="flex-1 py-8 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 items-stretch">
        {board.queues.map((q) => (
          <div
            key={q.doctor_id}
            className="bg-slate-900 border border-slate-800 rounded-3xl p-6 flex flex-col justify-between shadow-xl"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-xl font-bold text-white">{q.doctor_name}</h2>
                  <p className="text-sm text-teal-400 font-semibold">
                    {q.specialty} • {q.room_number}
                  </p>
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold ${
                    q.doctor_status === 'available'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : q.doctor_status === 'on_break'
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {q.doctor_status === 'available'
                    ? 'OPD Active'
                    : q.doctor_status === 'on_break'
                    ? 'On Break'
                    : 'Closed'}
                </span>
              </div>

              <div className="my-6 p-6 rounded-2xl bg-gradient-to-br from-teal-600 to-emerald-700 text-center">
                <p className="text-xs font-bold uppercase tracking-widest text-teal-100">
                  Now Serving
                </p>
                <p className="text-6xl sm:text-7xl font-extrabold mt-2 tracking-tight">
                  {q.current_token_number ? `#${q.current_token_number}` : '—'}
                </p>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs font-semibold text-slate-400 mb-2">
                <span>Next in Queue</span>
                <span>{q.waiting_count} Waiting</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {q.waiting_tokens && q.waiting_tokens.length > 0 ? (
                  q.waiting_tokens.slice(0, 5).map((num) => (
                    <span
                      key={num}
                      className="px-3.5 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-lg font-bold text-slate-100"
                    >
                      #{num}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-slate-500">No patients waiting</span>
                )}
              </div>
            </div>
          </div>
        ))}
      </main>

      <footer className="pt-4 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-500">
        <span>Please keep your live tracking page open or watch your token number above.</span>
        <span>Powered by MedQueue</span>
      </footer>
    </div>
  );
}
