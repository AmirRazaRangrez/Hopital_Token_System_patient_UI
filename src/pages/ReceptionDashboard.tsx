import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  Activity,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  History,
  LogOut,
  MonitorPlay,
  Phone,
  Plus,
  QrCode,
  Search,
  Settings,
  SkipForward,
  Sparkles,
  Stethoscope,
  Ticket,
  Trash2,
  Tv,
  Users,
  Volume2,
} from 'lucide-react';
import {
  buildCheckinUrl,
  buildTvUrl,
  getErrorMessage,
  getPublicBaseUrl,
  setPublicBaseUrl,
  supabase,
} from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';
import type {
  Doctor,
  DoctorStatus,
  Patient,
  TokenRecord,
  TokenStatus,
  VisitType,
} from '../types/database';
import { DoctorStatusBadge, TokenStatusBadge } from '../components/StatusBadge';
import { TokenSlipModal } from '../components/TokenSlipModal';
import { CompleteVisitModal } from '../components/CompleteVisitModal';

type TabId = 'desk' | 'crm' | 'doctors' | 'settings';

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function ReceptionDashboard() {
  const { hospital, account, sessionToken, signOut, refreshHospitalContext } = useAuth();
  const [activeTab, setActiveTab] = useState<TabId>('desk');

  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [todayTokens, setTodayTokens] = useState<TokenRecord[]>([]);
  const [monthTokenCount, setMonthTokenCount] = useState<number>(0);
  const [loadingData, setLoadingData] = useState(true);

  // Issue Token Form State
  const [mobile, setMobile] = useState('');
  const [patientName, setPatientName] = useState('');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState<'Male' | 'Female' | 'Other' | ''>('');
  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const [visitType, setVisitType] = useState<VisitType>('walk_in');
  const [reason, setReason] = useState('');
  const [matchedPatient, setMatchedPatient] = useState<Patient | null>(null);
  const [matchedVisitCount, setMatchedVisitCount] = useState<number>(0);
  const [issuing, setIssuing] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);

  // Modals & Filters
  const [slipToken, setSlipToken] = useState<TokenRecord | null>(null);
  const [completingToken, setCompletingToken] = useState<TokenRecord | null>(null);
  const [queueDoctorFilter, setQueueDoctorFilter] = useState<string>('all');
  const [queueStatusFilter, setQueueStatusFilter] = useState<'active' | 'completed' | 'all'>('active');

  // CRM State
  const [crmSearch, setCrmSearch] = useState('');
  const [crmPatients, setCrmPatients] = useState<Patient[]>([]);
  const [selectedCrmPatient, setSelectedCrmPatient] = useState<Patient | null>(null);
  const [crmHistory, setCrmHistory] = useState<TokenRecord[]>([]);
  const [loadingCrm, setLoadingCrm] = useState(false);

  // Add Doctor Form State
  const [newDocName, setNewDocName] = useState('');
  const [newDocSpecialty, setNewDocSpecialty] = useState('');
  const [newDocRoom, setNewDocRoom] = useState('');
  const [newDocMins, setNewDocMins] = useState('10');
  const [savingDoctor, setSavingDoctor] = useState(false);
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editDocName, setEditDocName] = useState('');
  const [editDocSpecialty, setEditDocSpecialty] = useState('');
  const [editDocRoom, setEditDocRoom] = useState('');
  const [editDocMins, setEditDocMins] = useState('10');
  const [copiedDocLink, setCopiedDocLink] = useState<string | null>(null);

  // Settings State
  const [publicUrlInput, setPublicUrlInput] = useState(() => getPublicBaseUrl());
  const [hospitalPhoneInput, setHospitalPhoneInput] = useState(hospital?.phone || '');
  const [hospitalAddressInput, setHospitalAddressInput] = useState(hospital?.address || '');
  const [hospitalCityInput, setHospitalCityInput] = useState(hospital?.city || '');
  const [selfCheckinEnabled, setSelfCheckinEnabled] = useState(
    hospital?.self_checkin_enabled ?? true
  );
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null);

  const hospitalId = hospital?.id;

  const fetchCoreData = useCallback(async () => {
    if (!sessionToken) return;
    const { data, error } = await supabase.rpc('get_reception_workspace', {
      p_session_token: sessionToken,
      p_queue_date: getTodayIso(),
    });

    if (error) {
      if (error.message?.includes('SESSION_EXPIRED')) {
        await signOut();
      }
      setLoadingData(false);
      return;
    }

    if (data) {
      const payload = data as {
        doctors: Doctor[];
        tokens: TokenRecord[];
        month_token_count: number;
      };
      setDoctors(payload.doctors || []);
      setSelectedDoctorId((prev) => prev || payload.doctors?.[0]?.id || '');
      setTodayTokens(payload.tokens || []);
      setMonthTokenCount(payload.month_token_count || 0);
    }
    setLoadingData(false);
  }, [sessionToken, signOut]);

  useEffect(() => {
    fetchCoreData();
  }, [fetchCoreData]);

  // Real-time subscription via public_doctor_queues (zero-PII trigger table)
  useEffect(() => {
    if (!hospitalId) return;
    const channel = supabase
      .channel(`reception-sync-${hospitalId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'public_doctor_queues',
          filter: `hospital_id=eq.${hospitalId}`,
        },
        () => {
          fetchCoreData();
        }
      )
      .subscribe();

    const fallback = setInterval(fetchCoreData, 20000);
    return () => {
      clearInterval(fallback);
      supabase.removeChannel(channel);
    };
  }, [hospitalId, fetchCoreData]);

  // Auto-lookup returning patient when mobile number is typed
  useEffect(() => {
    if (!sessionToken) return;
    const cleaned = mobile.replace(/[^0-9+]/g, '');
    if (cleaned.length < 6) {
      setMatchedPatient(null);
      setMatchedVisitCount(0);
      return;
    }

    const timer = setTimeout(async () => {
      const { data } = await supabase.rpc('lookup_patient_by_mobile', {
        p_session_token: sessionToken,
        p_mobile: cleaned,
      });

      if (data) {
        const res = data as { patient: Patient; visit_count: number };
        setMatchedPatient(res.patient);
        setPatientName(res.patient.name);
        if (res.patient.age) setAge(String(res.patient.age));
        if (res.patient.gender) setGender(res.patient.gender);
        setMatchedVisitCount(res.visit_count || 0);
      } else {
        setMatchedPatient(null);
        setMatchedVisitCount(0);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [mobile, sessionToken]);

  // Fetch CRM patient list
  const fetchCrmPatients = useCallback(async () => {
    if (!sessionToken) return;
    setLoadingCrm(true);
    const { data } = await supabase.rpc('search_crm_patients', {
      p_session_token: sessionToken,
      p_search: crmSearch.trim(),
    });
    setCrmPatients((data as Patient[]) || []);
    setLoadingCrm(false);
  }, [sessionToken, crmSearch]);

  useEffect(() => {
    if (activeTab === 'crm') {
      fetchCrmPatients();
    }
  }, [activeTab, fetchCrmPatients]);

  const openPatientHistory = async (patient: Patient) => {
    if (!sessionToken) return;
    setSelectedCrmPatient(patient);
    const { data } = await supabase.rpc('get_patient_visit_history', {
      p_session_token: sessionToken,
      p_patient_id: patient.id,
    });
    setCrmHistory((data as TokenRecord[]) || []);
  };

  const handleOpenMatchedInCrm = () => {
    if (!matchedPatient) return;
    setCrmSearch(matchedPatient.mobile);
    setActiveTab('crm');
    openPatientHistory(matchedPatient);
  };

  const handleIssueToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken || !selectedDoctorId) return;
    setIssuing(true);
    setIssueError(null);

    try {
      const { data, error } = await supabase.rpc('issue_token_v2', {
        p_session_token: sessionToken,
        p_doctor_id: selectedDoctorId,
        p_patient_name: patientName,
        p_patient_mobile: mobile,
        p_age: age ? parseInt(age, 10) : null,
        p_gender: gender || null,
        p_visit_type: visitType,
        p_reason: reason || null,
      });

      if (error) throw error;

      const created = data as TokenRecord;
      setSlipToken(created);
      setMobile('');
      setPatientName('');
      setAge('');
      setGender('');
      setReason('');
      setVisitType('walk_in');
      setMatchedPatient(null);
      await fetchCoreData();
    } catch (err) {
      setIssueError(getErrorMessage(err, 'Could not issue token.'));
    } finally {
      setIssuing(false);
    }
  };

  const handleUpdateTokenStatus = async (
    token: TokenRecord,
    nextStatus: TokenStatus,
    notes?: string,
    nextVisit?: string
  ) => {
    if (!sessionToken) return;
    await supabase.rpc('update_token_status_v2', {
      p_session_token: sessionToken,
      p_token_id: token.id,
      p_status: nextStatus,
      p_visit_notes: notes ?? null,
      p_next_visit_date: nextVisit || null,
    });
    await fetchCoreData();
  };

  const handleCallNextForDoctor = async (doctorId: string) => {
    if (!sessionToken) return;
    await supabase.rpc('advance_doctor_queue_v2', {
      p_session_token: sessionToken,
      p_doctor_id: doctorId,
      p_complete_current: true,
      p_visit_notes: null,
      p_next_visit_date: null,
    });
    await fetchCoreData();
  };

  const handleAddDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken || !newDocName.trim()) return;
    setSavingDoctor(true);
    await supabase.rpc('add_doctor_v2', {
      p_session_token: sessionToken,
      p_name: newDocName.trim(),
      p_specialty: newDocSpecialty.trim() || 'General Physician',
      p_room_number: newDocRoom.trim() || 'Room 1',
      p_avg_consult_mins: Math.max(2, parseInt(newDocMins, 10) || 10),
    });
    setNewDocName('');
    setNewDocSpecialty('');
    setNewDocRoom('');
    setNewDocMins('10');
    setSavingDoctor(false);
    await fetchCoreData();
  };

  const handleToggleDoctorStatus = async (doc: Doctor, status: DoctorStatus) => {
    if (!sessionToken) return;
    await supabase.rpc('update_doctor_status_v2', {
      p_session_token: sessionToken,
      p_doctor_id: doc.id,
      p_status: status,
    });
    await fetchCoreData();
  };

  const startEditingDoctor = (doc: Doctor) => {
    setEditingDocId(doc.id);
    setEditDocName(doc.name);
    setEditDocSpecialty(doc.specialty);
    setEditDocRoom(doc.room_number);
    setEditDocMins(String(doc.avg_consult_mins));
  };

  const handleSaveDoctorEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken || !editingDocId) return;
    await supabase.rpc('update_doctor_v2', {
      p_session_token: sessionToken,
      p_doctor_id: editingDocId,
      p_name: editDocName,
      p_specialty: editDocSpecialty,
      p_room_number: editDocRoom,
      p_avg_consult_mins: Math.max(2, parseInt(editDocMins, 10) || 10),
      p_is_active: true,
    });
    setEditingDocId(null);
    await fetchCoreData();
  };

  const handleArchiveDoctor = async (doc: Doctor) => {
    if (!sessionToken || doctors.length <= 1) return;
    await supabase.rpc('update_doctor_v2', {
      p_session_token: sessionToken,
      p_doctor_id: doc.id,
      p_name: doc.name,
      p_specialty: doc.specialty,
      p_room_number: doc.room_number,
      p_avg_consult_mins: doc.avg_consult_mins,
      p_is_active: false,
    });
    if (selectedDoctorId === doc.id) {
      const remaining = doctors.find((d) => d.id !== doc.id);
      setSelectedDoctorId(remaining?.id || '');
    }
    await fetchCoreData();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken) return;
    setPublicBaseUrl(publicUrlInput);
    await supabase.rpc('update_hospital_settings_v2', {
      p_session_token: sessionToken,
      p_phone: hospitalPhoneInput || null,
      p_address: hospitalAddressInput || null,
      p_city: hospitalCityInput || null,
      p_self_checkin_enabled: selfCheckinEnabled,
    });
    await refreshHospitalContext();
    setSettingsSavedMsg('Settings saved successfully.');
    setTimeout(() => setSettingsSavedMsg(null), 2500);
  };

  const handleExportCsv = () => {
    const header = ['Token #', 'Patient Name', 'Mobile', 'Status', 'Visit Type', 'Issued At'];
    const rows = todayTokens.map((t) => [
      t.token_number,
      `"${t.patient_name.replace(/"/g, '""')}"`,
      t.patient_mobile,
      t.status,
      t.visit_type,
      t.issued_at,
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${hospital?.slug || 'clinic'}-tokens-${getTodayIso()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const doctorMap = useMemo(() => {
    const map = new Map<string, Doctor>();
    doctors.forEach((d) => map.set(d.id, d));
    return map;
  }, [doctors]);

  const filteredQueue = useMemo(() => {
    return todayTokens.filter((t) => {
      if (queueDoctorFilter !== 'all' && t.doctor_id !== queueDoctorFilter) return false;
      if (queueStatusFilter === 'active') {
        return ['waiting', 'called', 'in_consultation', 'skipped'].includes(t.status);
      }
      if (queueStatusFilter === 'completed') {
        return t.status === 'completed';
      }
      return true;
    });
  }, [todayTokens, queueDoctorFilter, queueStatusFilter]);

  const stats = useMemo(() => {
    const waiting = todayTokens.filter((t) => t.status === 'waiting').length;
    const active = todayTokens.filter((t) =>
      ['called', 'in_consultation'].includes(t.status)
    ).length;
    const completed = todayTokens.filter((t) => t.status === 'completed').length;
    return { waiting, active, completed };
  }, [todayTokens]);

  if (!hospital) return null;

  const usagePercent = Math.min(
    100,
    Math.round((monthTokenCount / Math.max(1, hospital.monthly_token_limit)) * 100)
  );
  const tvUrl = buildTvUrl(hospital.slug);
  const checkinUrl = buildCheckinUrl(hospital.slug);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Navigation Sidebar */}
      <aside className="lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col justify-between shrink-0">
        <div>
          <div className="p-5 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-teal-600 text-white flex items-center justify-center shadow-sm">
                <Activity className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-bold text-slate-900 truncate">{hospital.name}</h1>
                <p className="text-[11px] text-slate-500 capitalize">
                  {hospital.facility_type} • {account?.display_name || 'Reception'}
                </p>
              </div>
            </div>

            {/* SaaS Freemium Quota Meter */}
            <div className="mt-4 p-3 rounded-xl bg-slate-50 border border-slate-200/70">
              <div className="flex items-center justify-between text-[11px] font-semibold">
                <span className="uppercase tracking-wider text-slate-500">
                  {hospital.plan_tier} Plan
                </span>
                <span className="text-slate-700">
                  {monthTokenCount} /{' '}
                  {hospital.plan_tier === 'free' ? hospital.monthly_token_limit : '∞'}
                </span>
              </div>
              {hospital.plan_tier === 'free' && (
                <div className="mt-1.5 h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      usagePercent >= 90 ? 'bg-rose-500' : 'bg-teal-600'
                    }`}
                    style={{ width: `${usagePercent}%` }}
                  />
                </div>
              )}
            </div>
          </div>

          <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
            {[
              { id: 'desk' as const, label: 'Token Desk', icon: Ticket },
              { id: 'crm' as const, label: 'Patient CRM', icon: Users },
              { id: 'doctors' as const, label: 'Doctors & TV', icon: Stethoscope },
              { id: 'settings' as const, label: 'Plan & Settings', icon: Settings },
            ].map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-semibold whitespace-nowrap transition ${
                    active
                      ? 'bg-teal-50 text-teal-700'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden lg:block p-4 border-t border-slate-100 space-y-2">
          <Link
            to="/doctor"
            className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition"
          >
            <span className="flex items-center gap-2">
              <Stethoscope className="w-3.5 h-3.5 text-teal-600" />
              Doctor Console
            </span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
          </Link>
          <a
            href={tvUrl}
            target="_blank"
            rel="noreferrer"
            className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition"
          >
            <span className="flex items-center gap-2">
              <Tv className="w-3.5 h-3.5 text-indigo-600" />
              Waiting Room TV
            </span>
            <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
          </a>
          <button
            onClick={signOut}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
        {activeTab === 'desk' && (
          <div className="space-y-6">
            {/* Top Header & KPI Cards */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Reception Token Desk</h2>
                <p className="text-xs text-slate-500">
                  Issue walk-in tokens, share live tracking links, and manage today&apos;s OPD queue
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Today CSV
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs">
                <p className="text-xs font-medium text-slate-500">Waiting Now</p>
                <p className="text-2xl font-extrabold text-amber-600 mt-1">{stats.waiting}</p>
              </div>
              <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs">
                <p className="text-xs font-medium text-slate-500">Called / In Cabin</p>
                <p className="text-2xl font-extrabold text-sky-600 mt-1">{stats.active}</p>
              </div>
              <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs">
                <p className="text-xs font-medium text-slate-500">Completed Today</p>
                <p className="text-2xl font-extrabold text-emerald-600 mt-1">{stats.completed}</p>
              </div>
              <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-500">OPD Doctors</p>
                  <p className="text-2xl font-extrabold text-slate-900 mt-1">{doctors.length}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('doctors')}
                  className="px-2.5 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-700 text-xs font-bold transition"
                >
                  + Manage
                </button>
              </div>
            </div>

            {/* Per-Doctor Live OPD Queue Strip */}
            {doctors.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {doctors.map((doc) => {
                  const docQueue = todayTokens.filter((t) => t.doctor_id === doc.id);
                  const serving =
                    docQueue.find((t) => t.status === 'in_consultation') ||
                    docQueue.find((t) => t.status === 'called');
                  const waitingCount = docQueue.filter((t) => t.status === 'waiting').length;
                  const isFiltered = queueDoctorFilter === doc.id;

                  return (
                    <div
                      key={doc.id}
                      onClick={() => setQueueDoctorFilter(isFiltered ? 'all' : doc.id)}
                      className={`cursor-pointer p-4 rounded-2xl border transition flex items-center justify-between gap-3 ${
                        isFiltered
                          ? 'bg-teal-50/70 border-teal-500 ring-2 ring-teal-500/15'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-bold text-slate-900 truncate">{doc.name}</p>
                          <DoctorStatusBadge status={doc.status} />
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {doc.room_number} • Serving:{' '}
                          <strong className="text-slate-900">
                            {serving ? `#${serving.token_number}` : '—'}
                          </strong>{' '}
                          • Waiting: <strong className="text-amber-700">{waitingCount}</strong>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCallNextForDoctor(doc.id);
                        }}
                        disabled={waitingCount === 0 && !serving}
                        className="shrink-0 px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold disabled:opacity-40 transition"
                      >
                        Next
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Issue Token Card */}
              <div className="xl:col-span-4 bg-white rounded-2xl border border-slate-200 shadow-xs p-5">
                <h3 className="text-base font-bold text-slate-900 mb-1">Issue New Token</h3>
                <p className="text-xs text-slate-500 mb-4">
                  Enter mobile number to auto-fill returning patient details
                </p>

                {issueError && (
                  <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
                    {issueError}
                  </div>
                )}

                <form onSubmit={handleIssueToken} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Patient Mobile Number *
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        type="tel"
                        required
                        value={mobile}
                        onChange={(e) => setMobile(e.target.value)}
                        placeholder="9876543210"
                        className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 outline-none"
                      />
                    </div>
                    {matchedPatient && (
                      <div className="mt-1.5 flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800">
                        <span>
                          Returning patient • <strong>{matchedVisitCount}</strong> past visit(s)
                        </span>
                        <button
                          type="button"
                          onClick={handleOpenMatchedInCrm}
                          className="font-bold underline hover:text-emerald-950"
                        >
                          View History
                        </button>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Patient Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={patientName}
                      onChange={(e) => setPatientName(e.target.value)}
                      placeholder="Rahul Sharma"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Age</label>
                      <input
                        type="number"
                        min={0}
                        max={125}
                        value={age}
                        onChange={(e) => setAge(e.target.value)}
                        placeholder="32"
                        className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Gender
                      </label>
                      <select
                        value={gender}
                        onChange={(e) =>
                          setGender(e.target.value as 'Male' | 'Female' | 'Other' | '')
                        }
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white focus:border-teal-500 outline-none"
                      >
                        <option value="">Select</option>
                        <option value="Male">Male</option>
                        <option value="Female">Female</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Select Doctor / OPD *
                    </label>
                    <select
                      required
                      value={selectedDoctorId}
                      onChange={(e) => setSelectedDoctorId(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm bg-white focus:border-teal-500 outline-none"
                    >
                      {doctors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.room_number}) — {d.specialty}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'walk_in', label: 'Walk-in' },
                        { id: 'appointment', label: 'Booked' },
                        { id: 'emergency', label: 'Emergency' },
                      ] as const
                    ).map((vt) => (
                      <button
                        key={vt.id}
                        type="button"
                        onClick={() => setVisitType(vt.id)}
                        className={`py-2 px-2 rounded-xl text-xs font-semibold border transition ${
                          visitType === vt.id
                            ? vt.id === 'emergency'
                              ? 'bg-rose-600 border-rose-600 text-white'
                              : 'bg-teal-600 border-teal-600 text-white'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {vt.label}
                      </button>
                    ))}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Reason / Symptoms (Optional)
                    </label>
                    <input
                      type="text"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Fever, regular checkup..."
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={issuing || doctors.length === 0}
                    className="w-full py-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-bold shadow-md shadow-teal-600/20 transition disabled:opacity-60 flex items-center justify-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    {issuing ? 'Generating Token...' : 'Issue Token & Share Link'}
                  </button>
                </form>
              </div>

              {/* Live Queue Board */}
              <div className="xl:col-span-8 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={queueDoctorFilter}
                      onChange={(e) => setQueueDoctorFilter(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white text-slate-700 outline-none"
                    >
                      <option value="all">All Doctors ({todayTokens.length})</option>
                      {doctors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.room_number})
                        </option>
                      ))}
                    </select>

                    <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
                      {(
                        [
                          { id: 'active', label: 'Active Queue' },
                          { id: 'completed', label: 'Completed' },
                          { id: 'all', label: 'All Today' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          onClick={() => setQueueStatusFilter(f.id)}
                          className={`px-2.5 py-1 rounded-lg transition ${
                            queueStatusFilter === f.id
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {doctors.length > 0 && (
                    <button
                      onClick={() =>
                        handleCallNextForDoctor(
                          queueDoctorFilter === 'all' ? doctors[0].id : queueDoctorFilter
                        )
                      }
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-sm transition"
                    >
                      <Volume2 className="w-4 h-4" />
                      Call Next Patient
                    </button>
                  )}
                </div>

                {loadingData ? (
                  <div className="p-10 text-center text-sm text-slate-500">Loading queue...</div>
                ) : filteredQueue.length === 0 ? (
                  <div className="p-12 text-center">
                    <Clock className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                    <p className="text-sm font-semibold text-slate-700">No tokens in this view</p>
                    <p className="text-xs text-slate-400 mt-1">
                      Issue a new token on the left to start today&apos;s OPD queue.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {filteredQueue.map((token) => {
                      const doc = doctorMap.get(token.doctor_id);
                      return (
                        <div
                          key={token.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70 transition"
                        >
                          <div className="flex items-center gap-3.5">
                            <div
                              className={`w-12 h-12 rounded-2xl flex items-center justify-center font-extrabold text-lg shrink-0 ${
                                token.status === 'called' || token.status === 'in_consultation'
                                  ? 'bg-sky-600 text-white shadow-sm'
                                  : token.status === 'completed'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-800'
                              }`}
                            >
                              #{token.token_number}
                            </div>

                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-sm font-bold text-slate-900">
                                  {token.patient_name}
                                </p>
                                <TokenStatusBadge status={token.status} />
                                {token.visit_type === 'emergency' && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-rose-100 text-rose-700">
                                    Emergency
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-500 mt-0.5">
                                {token.patient_mobile} • {doc?.name || 'Doctor'} (
                                {doc?.room_number || 'OPD'})
                                {token.reason ? ` • ${token.reason}` : ''}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {token.status === 'waiting' && (
                              <button
                                onClick={() => handleUpdateTokenStatus(token, 'called')}
                                className="px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 text-xs font-semibold transition"
                              >
                                Call
                              </button>
                            )}
                            {['waiting', 'called', 'in_consultation'].includes(token.status) && (
                              <button
                                onClick={() => setCompletingToken(token)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Complete
                              </button>
                            )}
                            {token.status === 'waiting' && (
                              <button
                                onClick={() => handleUpdateTokenStatus(token, 'skipped')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition"
                              >
                                <SkipForward className="w-3.5 h-3.5" />
                                Hold
                              </button>
                            )}
                            {token.status === 'skipped' && (
                              <button
                                onClick={() => handleUpdateTokenStatus(token, 'waiting')}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold transition"
                              >
                                Re-queue
                              </button>
                            )}
                            <button
                              onClick={() => setSlipToken(token)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition"
                              title="Share tracking link, WhatsApp, QR or Print"
                            >
                              <QrCode className="w-3.5 h-3.5" />
                              Link / Slip
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'crm' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Patient CRM & Visit History</h2>
              <p className="text-xs text-slate-500">
                Search any patient by mobile number or name to inspect their entire visit timeline
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Patient Search List */}
              <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                <div className="p-4 border-b border-slate-100">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      type="text"
                      value={crmSearch}
                      onChange={(e) => setCrmSearch(e.target.value)}
                      placeholder="Search by mobile number or name..."
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                    />
                  </div>
                </div>

                <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
                  {loadingCrm ? (
                    <div className="p-8 text-center text-xs text-slate-500">Searching CRM...</div>
                  ) : crmPatients.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No matching patients found.
                    </div>
                  ) : (
                    crmPatients.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => openPatientHistory(p)}
                        className={`w-full text-left p-4 hover:bg-slate-50 transition flex items-center justify-between ${
                          selectedCrmPatient?.id === p.id ? 'bg-teal-50/70' : ''
                        }`}
                      >
                        <div>
                          <p className="text-sm font-bold text-slate-900">{p.name}</p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {p.mobile}
                            {p.age ? ` • ${p.age} yrs` : ''}
                            {p.gender ? ` • ${p.gender}` : ''}
                          </p>
                        </div>
                        <History className="w-4 h-4 text-slate-400" />
                      </button>
                    ))
                  )}
                </div>
              </div>

              {/* Patient Visit Timeline */}
              <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-xs p-6">
                {!selectedCrmPatient ? (
                  <div className="py-16 text-center text-slate-400">
                    <Users className="w-10 h-10 mx-auto mb-2 opacity-60" />
                    <p className="text-sm font-medium text-slate-600">
                      Select a patient to view their full history
                    </p>
                  </div>
                ) : (
                  <div className="space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                      <div>
                        <h3 className="text-lg font-bold text-slate-900">
                          {selectedCrmPatient.name}
                        </h3>
                        <p className="text-xs text-slate-500">
                          Mobile: <strong>{selectedCrmPatient.mobile}</strong>
                          {selectedCrmPatient.age ? ` • Age: ${selectedCrmPatient.age}` : ''}
                          {selectedCrmPatient.gender ? ` • ${selectedCrmPatient.gender}` : ''}
                        </p>
                      </div>
                      <span className="px-3 py-1 rounded-full bg-teal-50 text-teal-700 text-xs font-bold">
                        {crmHistory.length} Total Visit(s)
                      </span>
                    </div>

                    <div className="space-y-3">
                      {crmHistory.map((visit) => {
                        const doc = doctorMap.get(visit.doctor_id);
                        return (
                          <div
                            key={visit.id}
                            className="p-4 rounded-xl border border-slate-200/80 bg-slate-50/50 space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white text-xs font-bold">
                                  Token #{visit.token_number}
                                </span>
                                <span className="text-xs font-semibold text-slate-700">
                                  {new Date(visit.issued_at).toLocaleDateString()} •{' '}
                                  {doc?.name || 'Doctor'}
                                </span>
                              </div>
                              <TokenStatusBadge status={visit.status} />
                            </div>
                            {visit.reason && (
                              <p className="text-xs text-slate-600">
                                <strong>Reason:</strong> {visit.reason}
                              </p>
                            )}
                            {visit.visit_notes && (
                              <p className="text-xs text-slate-700 bg-white p-2.5 rounded-lg border border-slate-200/80">
                                <strong>Visit Notes:</strong> {visit.visit_notes}
                              </p>
                            )}
                            {visit.next_visit_date && (
                              <p className="text-xs text-teal-700 font-medium">
                                Next Follow-Up: {visit.next_visit_date}
                              </p>
                            )}
                            {visit.feedback_rating && (
                              <p className="text-xs text-amber-600 font-semibold">
                                Patient Feedback: {'★'.repeat(visit.feedback_rating)} (
                                {visit.feedback_rating}/5)
                                {visit.feedback_comment ? ` — "${visit.feedback_comment}"` : ''}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'doctors' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                Doctors, Waiting Room TV & Self Check-In QR
              </h2>
              <p className="text-xs text-slate-500">
                Manage OPD doctors and share your public waiting-room TV or clinic wall QR code
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Doctors List + Add Form */}
              <div className="lg:col-span-7 space-y-4">
                <div className="bg-white rounded-2xl border border-slate-200 p-5">
                  <h3 className="text-sm font-bold text-slate-900 mb-3">Add New Doctor / OPD</h3>
                  <form onSubmit={handleAddDoctor} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                    <input
                      type="text"
                      required
                      value={newDocName}
                      onChange={(e) => setNewDocName(e.target.value)}
                      placeholder="Dr. Name *"
                      className="px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-teal-500"
                    />
                    <input
                      type="text"
                      value={newDocSpecialty}
                      onChange={(e) => setNewDocSpecialty(e.target.value)}
                      placeholder="Specialty"
                      className="px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-teal-500"
                    />
                    <input
                      type="text"
                      value={newDocRoom}
                      onChange={(e) => setNewDocRoom(e.target.value)}
                      placeholder="Room 2"
                      className="px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-teal-500"
                    />
                    <input
                      type="number"
                      min={2}
                      max={120}
                      value={newDocMins}
                      onChange={(e) => setNewDocMins(e.target.value)}
                      placeholder="Mins/pt"
                      title="Average consultation minutes per patient"
                      className="px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-teal-500"
                    />
                    <button
                      type="submit"
                      disabled={savingDoctor}
                      className="py-2 px-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold"
                    >
                      {savingDoctor ? 'Adding...' : '+ Add Doctor'}
                    </button>
                  </form>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
                  {doctors.map((doc) => {
                    const docCheckinUrl = buildCheckinUrl(hospital.slug, doc.id);
                    const isEditingThis = editingDocId === doc.id;
                    return (
                      <div key={doc.id} className="p-4 space-y-3">
                        {isEditingThis ? (
                          <form
                            onSubmit={handleSaveDoctorEdit}
                            className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-center"
                          >
                            <input
                              type="text"
                              required
                              value={editDocName}
                              onChange={(e) => setEditDocName(e.target.value)}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                            />
                            <input
                              type="text"
                              value={editDocSpecialty}
                              onChange={(e) => setEditDocSpecialty(e.target.value)}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                            />
                            <input
                              type="text"
                              value={editDocRoom}
                              onChange={(e) => setEditDocRoom(e.target.value)}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                            />
                            <input
                              type="number"
                              min={2}
                              max={120}
                              value={editDocMins}
                              onChange={(e) => setEditDocMins(e.target.value)}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                            />
                            <div className="flex gap-1.5">
                              <button
                                type="submit"
                                className="px-3 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-bold"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingDocId(null)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold"
                              >
                                Cancel
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                            <div>
                              <div className="flex items-center gap-2">
                                <p className="text-sm font-bold text-slate-900">{doc.name}</p>
                                <DoctorStatusBadge status={doc.status} />
                              </div>
                              <p className="text-xs text-slate-500 mt-0.5">
                                {doc.specialty} • {doc.room_number} • ~{doc.avg_consult_mins}{' '}
                                mins/patient
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {(['available', 'on_break', 'closed'] as const).map((st) => (
                                <button
                                  key={st}
                                  onClick={() => handleToggleDoctorStatus(doc, st)}
                                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                                    doc.status === st
                                      ? 'bg-slate-900 text-white border-slate-900'
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                  }`}
                                >
                                  {st === 'available'
                                    ? 'Available'
                                    : st === 'on_break'
                                    ? 'Break'
                                    : 'Closed'}
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard.writeText(docCheckinUrl);
                                  setCopiedDocLink(doc.id);
                                  setTimeout(() => setCopiedDocLink(null), 2000);
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-[11px] font-semibold"
                                title="Copy direct self check-in link for this doctor"
                              >
                                {copiedDocLink === doc.id ? 'Link Copied!' : 'Check-In Link'}
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditingDoctor(doc)}
                                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                                title="Edit Doctor"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              {doctors.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleArchiveDoctor(doc)}
                                  className="p-1.5 rounded-lg border border-slate-200 text-rose-500 hover:bg-rose-50"
                                  title="Remove Doctor"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Public TV & Self Check-In QR Card */}
              <div className="lg:col-span-5 space-y-4">
                <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <MonitorPlay className="w-5 h-5 text-indigo-600" />
                    <h3 className="text-sm font-bold text-slate-900">Waiting Room TV Display</h3>
                  </div>
                  <p className="text-xs text-slate-500">
                    Open this URL on any Smart TV or monitor in your waiting area for live token
                    announcements.
                  </p>
                  <div className="flex items-center gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200">
                    <input
                      type="text"
                      readOnly
                      value={tvUrl}
                      className="w-full bg-transparent text-xs text-slate-600 outline-none"
                    />
                    <button
                      onClick={() => navigator.clipboard.writeText(tvUrl)}
                      className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100"
                      title="Copy TV Link"
                    >
                      <Copy className="w-3.5 h-3.5 text-slate-700" />
                    </button>
                  </div>
                  <a
                    href={tvUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Launch Waiting Room TV
                  </a>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-5 text-center space-y-3">
                  <div className="flex items-center justify-center gap-2">
                    <QrCode className="w-5 h-5 text-teal-600" />
                    <h3 className="text-sm font-bold text-slate-900">
                      Clinic Wall Self Check-In QR
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500">
                    Print & paste this QR at your entrance so walk-in patients can grab a token on
                    their phone.
                  </p>
                  <div className="inline-flex p-4 rounded-2xl bg-slate-50 border border-slate-200">
                    <QRCodeSVG value={checkinUrl} size={156} level="M" />
                  </div>
                  <p className="text-[11px] text-slate-500 break-all">{checkinUrl}</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'settings' && (
          <div className="max-w-2xl space-y-6">
            <div>
              <h2 className="text-xl font-bold text-slate-900">SaaS Plan & Hospital Settings</h2>
              <p className="text-xs text-slate-500">
                Configure your live web link domain, hospital contact info, and subscription tier
              </p>
            </div>

            <div className="bg-gradient-to-r from-teal-700 to-emerald-700 rounded-2xl p-5 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/20 text-xs font-semibold uppercase">
                  <Sparkles className="w-3.5 h-3.5" />
                  {hospital.plan_tier} Plan
                </div>
                <h3 className="text-lg font-bold mt-2">
                  {monthTokenCount} /{' '}
                  {hospital.plan_tier === 'free' ? hospital.monthly_token_limit : 'Unlimited'}{' '}
                  tokens used this month
                </h3>
                <p className="text-xs text-teal-100 mt-1">
                  Free tier includes 100 tokens/month. Upgrade to Pro for unlimited patients,
                  multi-counter support, and automated WhatsApp alerts.
                </p>
              </div>
            </div>

            <form
              onSubmit={handleSaveSettings}
              className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4"
            >
              {settingsSavedMsg && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">
                  {settingsSavedMsg}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Public Web Tracking Base URL (for Patient Links & QR Codes)
                </label>
                <input
                  type="url"
                  value={publicUrlInput}
                  onChange={(e) => setPublicUrlInput(e.target.value)}
                  placeholder="https://your-app.pages.dev"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Set this to your deployed Cloudflare Pages / Vercel URL so patients opening links
                  from the Reception .exe reach the live web tracker.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Hospital Phone
                  </label>
                  <input
                    type="tel"
                    value={hospitalPhoneInput}
                    onChange={(e) => setHospitalPhoneInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    value={hospitalCityInput}
                    onChange={(e) => setHospitalCityInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Address</label>
                <input
                  type="text"
                  value={hospitalAddressInput}
                  onChange={(e) => setHospitalAddressInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-teal-500 outline-none"
                />
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={selfCheckinEnabled}
                  onChange={(e) => setSelfCheckinEnabled(e.target.checked)}
                  className="w-4 h-4 accent-teal-600 rounded"
                />
                Enable Walk-In QR Self Check-In Portal (`/checkin/{hospital.slug}`)
              </label>

              <div className="pt-2 flex items-center justify-between">
                <span className="text-xs text-slate-400 flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5" />
                  Slug: {hospital.slug}
                </span>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold"
                >
                  Save Settings
                </button>
              </div>
            </form>
          </div>
        )}
      </main>

      {slipToken && (
        <TokenSlipModal
          token={slipToken}
          hospital={hospital}
          doctor={doctorMap.get(slipToken.doctor_id)}
          onClose={() => setSlipToken(null)}
        />
      )}

      {completingToken && (
        <CompleteVisitModal
          token={completingToken}
          onConfirm={(notes, nextDate) =>
            handleUpdateTokenStatus(completingToken, 'completed', notes, nextDate)
          }
          onClose={() => setCompletingToken(null)}
        />
      )}
    </div>
  );
}
