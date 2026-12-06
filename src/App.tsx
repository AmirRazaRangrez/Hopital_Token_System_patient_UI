import { BrowserRouter, HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { OnboardingPage } from './pages/OnboardingPage';
import { ReceptionDashboard } from './pages/ReceptionDashboard';
import { PatientTrackPage } from './pages/PatientTrackPage';
import { TvDisplayPage } from './pages/TvDisplayPage';
import { DoctorConsolePage } from './pages/DoctorConsolePage';
import { SelfCheckinPage } from './pages/SelfCheckinPage';

function ReceptionGate() {
  const { loading, user, hospital } = useAuth();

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

  if (!user || !hospital) {
    return <OnboardingPage />;
  }

  return <ReceptionDashboard />;
}

export function App() {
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
