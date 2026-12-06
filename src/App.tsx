import { BrowserRouter, HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { isSupabaseConfigured } from './lib/supabase';
import { OnboardingPage } from './pages/OnboardingPage';
import { ReceptionDashboard } from './pages/ReceptionDashboard';
import { PatientTrackPage } from './pages/PatientTrackPage';
import { TvDisplayPage } from './pages/TvDisplayPage';
import { DoctorConsolePage } from './pages/DoctorConsolePage';
import { SelfCheckinPage } from './pages/SelfCheckinPage';
import { DeveloperPanelPage } from './pages/DeveloperPanelPage';

function ReceptionGate() {
  const { loading, sessionToken, hospital } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-3 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs font-semibold text-slate-500">Connecting to MedQueue...</p>
        </div>
      </div>
    );
  }

  if (!sessionToken || !hospital) {
    return <OnboardingPage />;
  }

  return <ReceptionDashboard />;
}

export function App() {
  if (!isSupabaseConfigured) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-3xl border border-rose-200 p-7 shadow-sm space-y-3">
          <h1 className="text-lg font-bold text-slate-900">Supabase Configuration Required</h1>
          <p className="text-sm text-slate-600">
            This deployment is missing <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">VITE_SUPABASE_URL</code> or{' '}
            <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">VITE_SUPABASE_ANON_KEY</code>.
          </p>
          <p className="text-xs text-slate-500">
            Add both environment variables in your hosting dashboard (Cloudflare Pages Settings &rarr; Variables and Secrets) and redeploy.
          </p>
        </div>
      </div>
    );
  }

  // Use HashRouter inside packaged Electron (file://), BrowserRouter on deployed web (http/https)
  const isFileProtocol =
    typeof window !== 'undefined' && window.location.protocol === 'file:';
  const Router = isFileProtocol ? HashRouter : BrowserRouter;

  return (
    <AuthProvider>
      <Router>
        <Routes>
          <Route path="/" element={<ReceptionGate />} />
          <Route path="/doctor" element={<DoctorConsolePage />} />
          <Route path="/dev" element={<DeveloperPanelPage />} />
          <Route path="/track/:trackingCode" element={<PatientTrackPage />} />
          <Route path="/tv/:hospitalSlug" element={<TvDisplayPage />} />
          <Route path="/checkin/:hospitalSlug" element={<SelfCheckinPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Router>
    </AuthProvider>
  );
}

export default App;
