import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  Building2,
  Edit3,
  ExternalLink,
  IndianRupee,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Stethoscope,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { getErrorMessage, supabase } from '../lib/supabase';
import type { Doctor, FacilityType, PlanTier } from '../types/database';

const DEV_TOKEN_KEY = 'medqueue_dev_token';

interface DevHospitalRow {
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
  monthly_price: number;
  currency: string;
  is_active: boolean;
  self_checkin_enabled: boolean;
  created_at: string;
  login_id: string | null;
  display_name: string | null;
  tokens_today: number;
  tokens_month: number;
  tokens_total: number;
  avg_patients_per_day: number;
  doctors: Doctor[];
}

interface DevSummary {
  total_hospitals: number;
  active_hospitals: number;
  total_monthly_revenue: number;
  patients_today_total: number;
  patients_month_total: number;
}

export function DeveloperPanelPage() {
  const [devToken, setDevToken] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(DEV_TOKEN_KEY);
    } catch {
      return null;
    }
  });
  const [devPassword, setDevPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState<DevSummary | null>(null);
  const [hospitals, setHospitals] = useState<DevHospitalRow[]>([]);
  const [search, setSearch] = useState('');

  // Selected hospital edit modal
  const [editing, setEditing] = useState<DevHospitalRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<FacilityType>('clinic');
  const [editPhone, setEditPhone] = useState('');
  const [editCity, setEditCity] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editPlan, setEditPlan] = useState<PlanTier>('free');
  const [editLimit, setEditLimit] = useState('100');
  const [editPrice, setEditPrice] = useState('0');
  const [editCurrency, setEditCurrency] = useState('INR');
  const [editActive, setEditActive] = useState(true);
  const [editSelfCheckin, setEditSelfCheckin] = useState(true);
  const [editLoginId, setEditLoginId] = useState('');
  const [editNewPassword, setEditNewPassword] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaved, setEditSaved] = useState<string | null>(null);

  // Add doctor inside Dev Panel modal
  const [docName, setDocName] = useState('');
  const [docSpecialty, setDocSpecialty] = useState('');
  const [docRoom, setDocRoom] = useState('');
  const [docMins, setDocMins] = useState('10');
  const [addingDoc, setAddingDoc] = useState(false);

  const loadDashboard = useCallback(async (token: string) => {
    setLoading(true);
    const { data, error } = await supabase.rpc('get_developer_dashboard', {
      p_dev_token: token,
    });
    setLoading(false);

    if (error) {
      if (error.message?.includes('DEV_SESSION_EXPIRED')) {
        sessionStorage.removeItem(DEV_TOKEN_KEY);
        setDevToken(null);
      }
      return;
    }

    if (data) {
      const parsed = data as { summary: DevSummary; hospitals: DevHospitalRow[] };
      setSummary(parsed.summary);
      setHospitals(parsed.hospitals || []);
      setEditing((prev) => {
        if (!prev) return null;
        return parsed.hospitals.find((h) => h.id === prev.id) || null;
      });
    }
  }, []);

  useEffect(() => {
    if (devToken) {
      loadDashboard(devToken);
    }
  }, [devToken, loadDashboard]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setLoggingIn(true);
    try {
      const { data, error } = await supabase.rpc('login_developer_panel', {
        p_developer_password: devPassword,
      });
      if (error) throw error;
      const tok = (data as { dev_token: string }).dev_token;
      sessionStorage.setItem(DEV_TOKEN_KEY, tok);
      setDevToken(tok);
      setDevPassword('');
    } catch (err) {
      setAuthError(getErrorMessage(err, 'Invalid Developer Password.'));
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    const tok = devToken;
    sessionStorage.removeItem(DEV_TOKEN_KEY);
    setDevToken(null);
    setSummary(null);
    setHospitals([]);
    if (tok) {
      await supabase.rpc('logout_developer_panel', { p_dev_token: tok });
    }
  };

  const openEditor = (h: DevHospitalRow) => {
    setEditing(h);
    setEditName(h.name);
    setEditType(h.facility_type);
    setEditPhone(h.phone || '');
    setEditCity(h.city || '');
    setEditAddress(h.address || '');
    setEditPlan(h.plan_tier);
    setEditLimit(String(h.monthly_token_limit));
    setEditPrice(String(h.monthly_price || 0));
    setEditCurrency(h.currency || 'INR');
    setEditActive(h.is_active);
    setEditSelfCheckin(h.self_checkin_enabled);
    setEditLoginId(h.login_id || '');
    setEditNewPassword('');
    setEditError(null);
    setEditSaved(null);
  };

  const handleSaveHospital = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devToken || !editing) return;
    setSavingEdit(true);
    setEditError(null);
    setEditSaved(null);

    try {
      const { error } = await supabase.rpc('dev_update_hospital', {
        p_dev_token: devToken,
        p_hospital_id: editing.id,
        p_name: editName,
        p_facility_type: editType,
        p_phone: editPhone || null,
        p_city: editCity || null,
        p_address: editAddress || null,
        p_plan_tier: editPlan,
        p_monthly_token_limit: parseInt(editLimit, 10) || 100,
        p_monthly_price: parseFloat(editPrice) || 0,
        p_currency: editCurrency || 'INR',
        p_is_active: editActive,
        p_self_checkin_enabled: editSelfCheckin,
        p_new_login_id: editLoginId.trim() || null,
        p_new_password: editNewPassword || null,
      });

      if (error) throw error;
      setEditNewPassword('');
      setEditSaved('Hospital settings & credentials updated.');
      await loadDashboard(devToken);
    } catch (err) {
      setEditError(getErrorMessage(err, 'Failed to update hospital.'));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAddDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devToken || !editing || !docName.trim()) return;
    setAddingDoc(true);
    try {
      const { error } = await supabase.rpc('dev_add_hospital_doctor', {
        p_dev_token: devToken,
        p_hospital_id: editing.id,
        p_name: docName.trim(),
        p_specialty: docSpecialty.trim() || 'General Physician',
        p_room_number: docRoom.trim() || 'Room 1',
        p_avg_consult_mins: Math.max(2, parseInt(docMins, 10) || 10),
      });
      if (error) throw error;
      setDocName('');
      setDocSpecialty('');
      setDocRoom('');
      setDocMins('10');
      await loadDashboard(devToken);
    } catch (err) {
      setEditError(getErrorMessage(err, 'Could not add doctor.'));
    } finally {
      setAddingDoc(false);
    }
  };

  const handleRemoveDoctor = async (doc: Doctor) => {
    if (!devToken) return;
    await supabase.rpc('dev_update_doctor', {
      p_dev_token: devToken,
      p_doctor_id: doc.id,
      p_name: doc.name,
      p_specialty: doc.specialty,
      p_room_number: doc.room_number,
      p_avg_consult_mins: doc.avg_consult_mins,
      p_is_active: false,
    });
    await loadDashboard(devToken);
  };

  const filteredHospitals = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return hospitals;
    return hospitals.filter(
      (h) =>
        h.name.toLowerCase().includes(q) ||
        (h.city || '').toLowerCase().includes(q) ||
        (h.login_id || '').toLowerCase().includes(q) ||
        h.slug.toLowerCase().includes(q)
    );
  }, [hospitals, search]);

  if (!devToken) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl space-y-6 text-white">
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-teal-500/15 border border-teal-400/30 text-teal-300 text-xs font-bold">
              <ShieldCheck className="w-4 h-4" />
              Developer Control Center
            </div>
            <Link to="/" className="text-xs text-slate-400 hover:text-white flex items-center gap-1">
              <ArrowLeft className="w-3.5 h-3.5" /> Reception
            </Link>
          </div>

          <div>
            <h1 className="text-2xl font-extrabold">MedQueue Super Admin</h1>
            <p className="text-xs text-slate-400 mt-1">
              Manage all registered hospitals, daily patient volume, SaaS revenue, credentials, and
              doctors.
            </p>
          </div>

          {authError && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs font-medium">
              {authError}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Developer Password
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="password"
                  required
                  value={devPassword}
                  onChange={(e) => setDevPassword(e.target.value)}
                  placeholder="Enter developer password"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:border-teal-500 outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loggingIn}
              className="w-full py-3 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-bold transition disabled:opacity-60"
            >
              {loggingIn ? 'Verifying...' : 'Unlock Developer Panel'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top Bar */}
      <header className="bg-slate-900 text-white px-4 sm:px-8 py-4 border-b border-slate-800">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-500/20 border border-teal-400/30 flex items-center justify-center text-teal-400">
              <Activity className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight">MedQueue Developer Panel</h1>
              <p className="text-xs text-slate-400">
                Multi-Tenant SaaS Overview • Hospitals, Daily Load & Revenue
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              to="/"
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition"
            >
              Reception App
            </Link>
            <button
              onClick={() => devToken && loadDashboard(devToken)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/30 text-xs font-semibold text-rose-200 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              Lock
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-4 sm:p-8 space-y-6">
        {/* Global KPI Cards */}
        {summary && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Registered Hospitals</span>
                <Building2 className="w-4 h-4 text-teal-600" />
              </div>
              <p className="text-3xl font-extrabold text-slate-900 mt-2">
                {summary.total_hospitals}
              </p>
              <p className="text-xs text-emerald-600 font-semibold mt-1">
                {summary.active_hospitals} Active
              </p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Monthly SaaS Revenue</span>
                <IndianRupee className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-3xl font-extrabold text-emerald-700 mt-2">
                ₹{Number(summary.total_monthly_revenue || 0).toLocaleString()}
              </p>
              <p className="text-xs text-slate-400 mt-1">Recurring / month</p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Patients Served Today</span>
                <Users className="w-4 h-4 text-sky-600" />
              </div>
              <p className="text-3xl font-extrabold text-sky-700 mt-2">
                {summary.patients_today_total}
              </p>
              <p className="text-xs text-slate-400 mt-1">Across all clinics today</p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Patients This Month</span>
                <Activity className="w-4 h-4 text-indigo-600" />
              </div>
              <p className="text-3xl font-extrabold text-slate-900 mt-2">
                {summary.patients_month_total}
              </p>
              <p className="text-xs text-slate-400 mt-1">Total monthly tokens</p>
            </div>
          </div>
        )}

        {/* Search & Hospitals Table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                All Hospitals, Clinics & OPDs ({filteredHospitals.length})
              </h2>
              <p className="text-xs text-slate-500">
                Click Edit on any hospital to update credentials, billing/revenue, limits, or doctors
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search hospital, city, login ID..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-teal-500"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Hospital / Clinic</th>
                  <th className="py-3 px-4">Login ID</th>
                  <th className="py-3 px-4">Doctors</th>
                  <th className="py-3 px-4">Approx. / Day</th>
                  <th className="py-3 px-4">Today / Month</th>
                  <th className="py-3 px-4">Plan & Revenue</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredHospitals.map((h) => (
                  <tr key={h.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-3.5 px-4">
                      <p className="font-bold text-slate-900">{h.name}</p>
                      <p className="text-xs text-slate-500 capitalize">
                        {h.facility_type} {h.city ? `• ${h.city}` : ''} • {h.slug}
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      <code className="text-xs bg-slate-100 px-2 py-1 rounded-lg text-slate-700">
                        {h.login_id || '—'}
                      </code>
                    </td>
                    <td className="py-3.5 px-4 text-xs font-semibold text-slate-700">
                      {h.doctors?.length || 0} Doctor(s)
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="font-bold text-slate-900">~{h.avg_patients_per_day}</span>
                      <span className="text-xs text-slate-400"> /day</span>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700">
                      <strong>{h.tokens_today}</strong> today •{' '}
                      <strong>
                        {h.tokens_month}/{h.plan_tier === 'free' ? h.monthly_token_limit : '∞'}
                      </strong>{' '}
                      mo
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold uppercase bg-teal-50 text-teal-800 mr-1.5">
                        {h.plan_tier}
                      </span>
                      <span className="text-xs font-bold text-emerald-700">
                        {h.currency === 'USD' ? '$' : '₹'}
                        {Number(h.monthly_price || 0).toLocaleString()}/mo
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                          h.is_active
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {h.is_active ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right space-x-2 whitespace-nowrap">
                      <Link
                        to={`/tv/${h.slug}`}
                        target="_blank"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                      >
                        TV <ExternalLink className="w-3 h-3" />
                      </Link>
                      <button
                        onClick={() => openEditor(h)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredHospitals.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-xs text-slate-400">
                      No hospitals found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>

      {/* Edit Hospital & Credentials Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="sticky top-0 bg-white px-6 py-4 border-b border-slate-100 flex items-center justify-between z-10">
              <div>
                <h3 className="text-base font-bold text-slate-900">Manage: {editing.name}</h3>
                <p className="text-xs text-slate-500">
                  Slug: {editing.slug} • Total Tokens All-Time: {editing.tokens_total}
                </p>
              </div>
              <button
                onClick={() => setEditing(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {editError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                  {editError}
                </div>
              )}
              {editSaved && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">
                  {editSaved}
                </div>
              )}

              <form onSubmit={handleSaveHospital} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Hospital Name
                    </label>
                    <input
                      type="text"
                      required
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-teal-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Type</label>
                    <select
                      value={editType}
                      onChange={(e) => setEditType(e.target.value as FacilityType)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white outline-none"
                    >
                      <option value="clinic">Clinic</option>
                      <option value="opd">OPD Center</option>
                      <option value="hospital">Hospital</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                    <input
                      type="text"
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                    <input
                      type="text"
                      value={editCity}
                      onChange={(e) => setEditCity(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Address
                    </label>
                    <input
                      type="text"
                      value={editAddress}
                      onChange={(e) => setEditAddress(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none"
                    />
                  </div>
                </div>

                {/* Plan & Revenue */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Subscription Plan, Limits & Revenue
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Plan Tier
                      </label>
                      <select
                        value={editPlan}
                        onChange={(e) => setEditPlan(e.target.value as PlanTier)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white outline-none"
                      >
                        <option value="free">Free</option>
                        <option value="pro">Pro</option>
                        <option value="enterprise">Enterprise</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Monthly Limit
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={editLimit}
                        onChange={(e) => setEditLimit(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Monthly Revenue
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={editPrice}
                        onChange={(e) => setEditPrice(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Currency
                      </label>
                      <select
                        value={editCurrency}
                        onChange={(e) => setEditCurrency(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white outline-none"
                      >
                        <option value="INR">INR (₹)</option>
                        <option value="USD">USD ($)</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Credentials Editor */}
                <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                    Edit Hospital Login Credentials
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Hospital Login ID / Email
                      </label>
                      <input
                        type="text"
                        value={editLoginId}
                        onChange={(e) => setEditLoginId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-amber-200 bg-white text-sm outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Reset Password (leave blank to keep current)
                      </label>
                      <input
                        type="password"
                        value={editNewPassword}
                        onChange={(e) => setEditNewPassword(e.target.value)}
                        placeholder="New password (min 4 chars)"
                        className="w-full px-3 py-2 rounded-xl border border-amber-200 bg-white text-sm outline-none"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-6 text-xs font-semibold text-slate-700">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editActive}
                      onChange={(e) => setEditActive(e.target.checked)}
                      className="w-4 h-4 accent-teal-600"
                    />
                    Hospital Active (uncheck to suspend access)
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editSelfCheckin}
                      onChange={(e) => setEditSelfCheckin(e.target.checked)}
                      className="w-4 h-4 accent-teal-600"
                    />
                    Self Check-In QR Enabled
                  </label>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold disabled:opacity-60"
                  >
                    {savingEdit ? 'Saving...' : 'Save Hospital & Credentials'}
                  </button>
                </div>
              </form>

              {/* Doctors Management for this Hospital */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex items-center gap-2">
                  <Stethoscope className="w-4 h-4 text-teal-600" />
                  <h4 className="text-sm font-bold text-slate-900">
                    OPD Doctors ({editing.doctors?.length || 0})
                  </h4>
                </div>

                <form onSubmit={handleAddDoctor} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <input
                    type="text"
                    required
                    value={docName}
                    onChange={(e) => setDocName(e.target.value)}
                    placeholder="Dr. Name"
                    className="px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none"
                  />
                  <input
                    type="text"
                    value={docSpecialty}
                    onChange={(e) => setDocSpecialty(e.target.value)}
                    placeholder="Specialty"
                    className="px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none"
                  />
                  <input
                    type="text"
                    value={docRoom}
                    onChange={(e) => setDocRoom(e.target.value)}
                    placeholder="Room #"
                    className="px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none"
                  />
                  <button
                    type="submit"
                    disabled={addingDoc}
                    className="inline-flex items-center justify-center gap-1 py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Doctor
                  </button>
                </form>

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {(editing.doctors || []).map((doc) => (
                    <div
                      key={doc.id}
                      className="px-3.5 py-2.5 flex items-center justify-between text-xs"
                    >
                      <div>
                        <span className="font-bold text-slate-800">{doc.name}</span>
                        <span className="text-slate-500">
                          {' '}
                          • {doc.specialty} • {doc.room_number} ({doc.avg_consult_mins}m)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveDoctor(doc)}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50"
                        title="Remove Doctor"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
