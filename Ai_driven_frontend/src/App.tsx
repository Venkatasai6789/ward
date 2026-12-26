import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { WardProvider } from './context/WardContext';
import { AppShell } from './components/ward/AppShell';
import { SkeletonBlock } from './components/ward/ui';

const AgentHomePage = lazy(() => import('./pages/AgentHomePage'));
const OverviewPage = lazy(() => import('./pages/OverviewPage'));
const IncidentsPage = lazy(() => import('./pages/IncidentsPage'));
const IncidentDetailPage = lazy(() => import('./pages/IncidentDetailPage'));
const AlertsPage = lazy(() => import('./pages/AlertsPage'));
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage'));
const TopologyPage = lazy(() => import('./pages/TopologyPage'));
const ChaosPage = lazy(() => import('./pages/ChaosPage'));
const RunbooksPage = lazy(() => import('./pages/RunbooksPage'));
const SkillsPage = lazy(() => import('./pages/SkillsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));

const PageFallback: React.FC = () => (
  <div className="p-6 space-y-4">
    <SkeletonBlock className="h-8 w-48" />
    <SkeletonBlock className="h-4 w-72" />
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-4 pt-4">
      <SkeletonBlock className="h-[260px] w-full rounded-[12px]" />
      <SkeletonBlock className="h-[260px] w-full rounded-[12px]" />
    </div>
  </div>
);

export default function App() {
  return (
    <BrowserRouter>
      <WardProvider>
        <AppShell>
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route path="/" element={<AgentHomePage />} />
              <Route path="/overview" element={<OverviewPage />} />
              <Route path="/incidents" element={<IncidentsPage />} />
              <Route path="/incidents/:id" element={<IncidentDetailPage />} />
              <Route path="/alerts" element={<AlertsPage />} />
              <Route path="/approvals" element={<ApprovalsPage />} />
              <Route path="/topology" element={<TopologyPage />} />
              <Route path="/chaos" element={<ChaosPage />} />
              <Route path="/runbooks" element={<RunbooksPage />} />
              <Route path="/skills" element={<SkillsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </AppShell>
      </WardProvider>
    </BrowserRouter>
  );
}
