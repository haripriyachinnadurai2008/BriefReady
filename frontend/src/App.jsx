import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import { SignupPage } from './pages/SignupPage';
import { DashboardPage } from './pages/DashboardPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { NewProjectPage } from './pages/NewProjectPage';
import { ProjectPage } from './pages/ProjectPage';
import { FirewallPage } from './pages/FirewallPage';
import { DebtPage } from './pages/DebtPage';
import { QuestionsPage } from './pages/QuestionsPage';
import { VersionsPage } from './pages/VersionsPage';
import { ReadinessPage } from './pages/ReadinessPage';
import { ExportPage } from './pages/ExportPage';
import { BriefsPage } from './pages/BriefsPage';
import { SharePage } from './pages/SharePage';
import { SettingsPage } from './pages/SettingsPage';
import { HelpPage } from './pages/HelpPage';
import { EvidencePage } from './pages/EvidencePage';
import { ClientRespondPage } from './pages/ClientRespondPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SettingsProvider } from './context/SettingsContext';
import { ProjectProvider } from './context/ProjectContext';
import { OnboardingProvider } from './context/OnboardingContext';

function ProtectedRoute({ children }) {
  const location = useLocation();
  const { isAuthenticated, loading, hasProvider } = useAuth();

  if (!hasProvider) {
    return children;
  }
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#070B14] text-sm text-slate-300">
        Verifying session...
      </div>
    );
  }
  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  return children;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/evidence" element={<EvidencePage />} />
      <Route path="/respond/:token" element={<ClientRespondPage />} />
      <Route path="/share/:token" element={<SharePage />} />

      <Route path="/dashboard" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
      <Route path="/projects" element={<ProtectedRoute><ProjectsPage /></ProtectedRoute>} />
      <Route path="/new" element={<ProtectedRoute><NewProjectPage /></ProtectedRoute>} />
      <Route path="/briefs" element={<ProtectedRoute><BriefsPage /></ProtectedRoute>} />
      <Route path="/project/:id/workspace" element={<ProtectedRoute><ProjectPage /></ProtectedRoute>} />
      <Route path="/project/:id/firewall" element={<ProtectedRoute><FirewallPage /></ProtectedRoute>} />
      <Route path="/project/:id/debt" element={<ProtectedRoute><DebtPage /></ProtectedRoute>} />
      <Route path="/project/:id/questions" element={<ProtectedRoute><QuestionsPage /></ProtectedRoute>} />
      <Route path="/project/:id/reply" element={<ProtectedRoute><VersionsPage /></ProtectedRoute>} />
      <Route path="/project/:id/versions" element={<ProtectedRoute><VersionsPage /></ProtectedRoute>} />
      <Route path="/project/:id/readiness" element={<ProtectedRoute><ReadinessPage /></ProtectedRoute>} />
      <Route path="/project/:id/export" element={<ProtectedRoute><ExportPage /></ProtectedRoute>} />
      <Route path="/settings" element={<ProtectedRoute><SettingsPage /></ProtectedRoute>} />
      <Route path="/help" element={<ProtectedRoute><HelpPage /></ProtectedRoute>} />
      <Route path="/app" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
      <Route path="/app/new" element={<ProtectedRoute><NewProjectPage /></ProtectedRoute>} />
      <Route path="/app/projects/:id" element={<ProtectedRoute><ProjectPage /></ProtectedRoute>} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <SettingsProvider>
        <ProjectProvider>
          <OnboardingProvider>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </OnboardingProvider>
        </ProjectProvider>
      </SettingsProvider>
    </AuthProvider>
  );
}
