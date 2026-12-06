import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Building2,
  CheckCircle2,
  Lock,
  LogIn,
  ShieldCheck,
  Stethoscope,
  UserPlus,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';
import type { FacilityType } from '../types/database';

export function OnboardingPage() {
  const { user, refreshHospitalContext, signOut } = useAuth();
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Registration form fields
  const [hospitalName, setHospitalName] = useState('');
  const [facilityType, setFacilityType] = useState<FacilityType>('clinic');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [adminName, setAdminName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [firstDoctorName, setFirstDoctorName] = useState('Dr. General OPD');
  const [firstDoctorSpecialty, setFirstDoctorSpecialty] = useState('General Physician');
  const [firstDoctorRoom, setFirstDoctorRoom] = useState('Room 1');

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setLoading(true);

    try {
      let activeUser = user;

      // Step 1: Create or reuse Supabase Auth user with Admin Password
      if (!activeUser) {
        const { data: authData, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });

        if (signUpErr) {
          throw signUpErr;
        }

        if (!authData.session) {
          setInfoMsg(
            'Admin account created! Please verify your email (or turn off "Confirm email" in Supabase Auth settings), then sign in below to finish hospital registration.'
          );
          setMode('login');
          setLoading(false);
          return;
        }
        activeUser = authData.user;
      }

      // Step 2: Register Hospital + Admin Membership + First Doctor atomically
      const { error: rpcErr } = await supabase.rpc('register_hospital_admin', {
        p_hospital_name: hospitalName,
        p_facility_type: facilityType,
        p_phone: phone || null,
        p_address: address || null,
        p_city: city || null,
        p_admin_name: adminName || 'Reception Admin',
        p_first_doctor_name: firstDoctorName || 'Dr. General OPD',
        p_first_doctor_specialty: firstDoctorSpecialty || 'General Physician',
        p_first_doctor_room: firstDoctorRoom || 'Room 1',
      });

      if (rpcErr) {
        throw rpcErr;
      }

      await refreshHospitalContext();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register hospital.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setLoading(true);

    try {
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (signInErr) throw signInErr;
      await refreshHospitalContext();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid email or admin password.');
    } finally {
      setLoading(false);
    }
  };

  // Case: user is authenticated (e.g., confirmed email), but has not completed hospital registration yet
  const needsHospitalSetup = Boolean(user);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-teal-50/40 to-sky-50 flex flex-col justify-center py-8 px-4">
      <div className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Left Branding & Value Panel */}
        <div className="lg:col-span-5 space-y-6">
          <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-teal-100/80 border border-teal-200 text-teal-800 text-xs font-semibold">
            <Activity className="w-4 h-4" />
            MedQueue SaaS • Reception & Live OPD
          </div>

          <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight leading-tight">
            Zero-Wait OPD Queue & Live Token Tracking
          </h1>
          <p className="text-slate-600 text-sm leading-relaxed">
            Register your hospital, clinic, or OPD in under 60 seconds. Issue instant tokens,
            send live tracking links to patients, and manage full patient visit history by mobile
            number.
          </p>

          <div className="space-y-3 pt-2">
            {[
              'Multi-tenant isolated workspace with Admin Password protection',
              'Instant patient tracking link + QR + automated Thank You screen',
              'Built-in Patient CRM searchable by mobile number',
              'Free Starter Plan (100 tokens/month) — upgrade anytime as you grow',
            ].map((item) => (
              <div key={item} className="flex items-start gap-2.5 text-sm text-slate-700">
                <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                <span>{item}</span>
              </div>
            ))}
          </div>

          <div className="pt-2 flex flex-wrap gap-3 text-xs">
            <Link
              to="/doctor"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 font-semibold hover:bg-slate-50 transition shadow-2xs"
            >
              <Stethoscope className="w-3.5 h-3.5 text-teal-600" />
              Open Doctor Console
            </Link>
          </div>
        </div>

        {/* Right Setup / Login Card */}
        <div className="lg:col-span-7 bg-white rounded-3xl shadow-xl shadow-slate-200/60 border border-slate-200/90 overflow-hidden">
          {!needsHospitalSetup && (
            <div className="grid grid-cols-2 border-b border-slate-100 bg-slate-50/70">
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`py-3.5 text-sm font-semibold flex items-center justify-center gap-2 transition ${
                  mode === 'register'
                    ? 'bg-white text-teal-700 border-b-2 border-teal-600'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <UserPlus className="w-4 h-4" />
                Register New Hospital
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`py-3.5 text-sm font-semibold flex items-center justify-center gap-2 transition ${
                  mode === 'login'
                    ? 'bg-white text-teal-700 border-b-2 border-teal-600'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <LogIn className="w-4 h-4" />
                Existing Hospital Login
              </button>
            </div>
          )}

          <div className="p-6 sm:p-8">
            {needsHospitalSetup && (
              <div className="mb-5 flex items-center justify-between p-3 rounded-xl bg-teal-50 border border-teal-100 text-xs text-teal-800">
                <span>
                  Signed in as <strong>{user?.email}</strong>. Complete your hospital profile below.
                </span>
                <button
                  type="button"
                  onClick={signOut}
                  className="font-semibold underline hover:text-teal-950"
                >
                  Switch account
                </button>
              </div>
            )}

            {error && (
              <div className="mb-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                {error}
              </div>
            )}

            {infoMsg && (
              <div className="mb-4 p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-800 text-xs font-medium">
                {infoMsg}
              </div>
            )}

            {mode === 'register' || needsHospitalSetup ? (
              <form onSubmit={handleRegister} className="space-y-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                  <Building2 className="w-3.5 h-3.5" />
                  Hospital / Clinic Details
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Hospital / Clinic Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={hospitalName}
                      onChange={(e) => setHospitalName(e.target.value)}
                      placeholder="e.g., City Care Hospital"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Facility Type
                    </label>
                    <select
                      value={facilityType}
                      onChange={(e) => setFacilityType(e.target.value as FacilityType)}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm bg-white focus:border-teal-500 outline-none"
                    >
                      <option value="clinic">Clinic</option>
                      <option value="opd">OPD Center</option>
                      <option value="hospital">Hospital</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Reception Phone
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 9876543210"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="Mumbai / Pune"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Address
                    </label>
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="MG Road, Sector 4"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                    />
                  </div>
                </div>

                {!needsHospitalSetup && (
                  <>
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400 pt-2">
                      <Lock className="w-3.5 h-3.5" />
                      Admin Credentials (Required to Register)
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Admin / Receptionist Name
                        </label>
                        <input
                          type="text"
                          value={adminName}
                          onChange={(e) => setAdminName(e.target.value)}
                          placeholder="Reception Desk"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Admin Email *
                        </label>
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="admin@citycare.com"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Admin Password *
                        </label>
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Min 6 characters"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                        />
                      </div>
                    </div>
                  </>
                )}

                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400 pt-2">
                  <Stethoscope className="w-3.5 h-3.5" />
                  First Doctor / OPD Cabin
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Doctor Name
                    </label>
                    <input
                      type="text"
                      value={firstDoctorName}
                      onChange={(e) => setFirstDoctorName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Specialty
                    </label>
                    <input
                      type="text"
                      value={firstDoctorSpecialty}
                      onChange={(e) => setFirstDoctorSpecialty(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Room / Cabin
                    </label>
                    <input
                      type="text"
                      value={firstDoctorRoom}
                      onChange={(e) => setFirstDoctorRoom(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-semibold text-sm shadow-lg shadow-teal-600/20 transition disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {loading
                    ? 'Registering Hospital...'
                    : 'Register Hospital & Launch Reception Desk'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Sign In to Reception</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Enter your registered hospital admin email and password.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Admin Email
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@citycare.com"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Admin Password
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-semibold text-sm shadow-lg shadow-teal-600/20 transition disabled:opacity-60"
                >
                  {loading ? 'Signing In...' : 'Open Reception Dashboard'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
