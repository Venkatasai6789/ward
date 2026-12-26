import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import {
  ActiveIncidentState,
  AgentSession,
  ApprovalsResponse,
  IncidentListItem,
  SLOMetricsData,
  SkillItem,
  SystemOverviewData,
  TelemetryAlertItem,
  TopologyMeshData,
  WardToast,
} from '../types';
import { ApiService } from '../services/api';

type BackendStatus = 'online' | 'degraded' | 'offline';

interface WardContextValue {
  isDark: boolean;
  toggleTheme: () => void;
  setTheme: (dark: boolean) => void;
  isConnected: boolean;
  backendStatus: BackendStatus;
  apiError: string | null;
  lastSyncedAt: string | null;
  isLoading: boolean;
  overview: SystemOverviewData | null;
  sloMetrics: SLOMetricsData | null;
  sloRange: string;
  setSloRange: (range: string) => void;
  topology: TopologyMeshData | null;
  activeIncident: ActiveIncidentState | null;
  alerts: TelemetryAlertItem[];
  incidents: IncidentListItem[];
  approvals: ApprovalsResponse;
  refreshAll: () => Promise<void>;
  refreshAlerts: () => Promise<void>;
  refreshApprovals: () => Promise<void>;
  resetNominal: () => Promise<void>;
  toasts: WardToast[];
  pushToast: (toast: Omit<WardToast, 'id'>) => void;
  dismissToast: (id: string) => void;
  isCommandOpen: boolean;
  setCommandOpen: (open: boolean) => void;
  attachedSkills: SkillItem[];
  toggleAttachSkill: (skill: SkillItem) => void;
  sessions: AgentSession[];
  activeSessionId: string;
  setActiveSessionId: (id: string) => void;
  upsertSession: (session: AgentSession) => void;
  createSession: () => AgentSession;
  deleteSession: (id: string) => void;
  dryRunDefault: boolean;
  setDryRunDefault: (val: boolean) => void;
}

const WardContext = createContext<WardContextValue | null>(null);

const SESSIONS_KEY = 'ward-agent-sessions-v2';
const SKILLS_KEY = 'ward-attached-skills-v1';
const THEME_KEY = 'ward-theme';

const EMPTY_APPROVALS: ApprovalsResponse = {
  items: [],
  counts: { pending: 0, approved: 0, rejected: 0, auto_approved: 0 },
  source: 'offline',
};

function makeEmptySession(): AgentSession {
  const id = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    title: 'New session',
    preview: 'Query live incidents, runbooks, or skills.sh',
    updatedAt: new Date().toISOString(),
    tag: 'Agent',
    messages: [],
  };
}

function summarizeError(err: unknown): string {
  if (err instanceof Error) return err.message.slice(0, 180);
  return 'Request failed';
}

export const WardProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  const [isConnected, setIsConnected] = useState(false);
  const [backendStatus, setBackendStatus] = useState<BackendStatus>('offline');
  const [apiError, setApiError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [overview, setOverview] = useState<SystemOverviewData | null>(null);
  const [sloMetrics, setSloMetrics] = useState<SLOMetricsData | null>(null);
  const [sloRange, setSloRangeState] = useState('24h');
  const [topology, setTopology] = useState<TopologyMeshData | null>(null);
  const [activeIncident, setActiveIncident] = useState<ActiveIncidentState | null>(null);
  const [alerts, setAlerts] = useState<TelemetryAlertItem[]>([]);
  const [incidents, setIncidents] = useState<IncidentListItem[]>([]);
  const [approvals, setApprovals] = useState<ApprovalsResponse>(EMPTY_APPROVALS);
  const [toasts, setToasts] = useState<WardToast[]>([]);
  const [isCommandOpen, setCommandOpen] = useState(false);
  const [dryRunDefault, setDryRunDefault] = useState(true);

  const [attachedSkills, setAttachedSkills] = useState<SkillItem[]>(() => {
    try {
      const raw = localStorage.getItem(SKILLS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [sessions, setSessions] = useState<AgentSession[]>(() => {
    try {
      const raw = localStorage.getItem(SESSIONS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // ignore
    }
    return [makeEmptySession()];
  });

  const [activeSessionId, setActiveSessionId] = useState<string>(() => sessions[0]?.id || makeEmptySession().id);

  // Apply theme
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
      root.setAttribute('data-theme', 'dark');
    } else {
      root.classList.remove('dark');
      root.setAttribute('data-theme', 'light');
    }
    try {
      localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light');
    } catch {
      // ignore
    }
    const meta = document.getElementById('ward-theme-color');
    if (meta) meta.setAttribute('content', isDark ? '#121316' : '#F7F6F5');
  }, [isDark]);

  // Persist sessions & attached skills
  useEffect(() => {
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions.slice(0, 20)));
    } catch {
      // ignore
    }
  }, [sessions]);

  useEffect(() => {
    try {
      localStorage.setItem(SKILLS_KEY, JSON.stringify(attachedSkills));
    } catch {
      // ignore
    }
  }, [attachedSkills]);

  // Global Cmd+K shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((toast: Omit<WardToast, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5200);
  }, []);

  const refreshAlerts = useCallback(async () => {
    try {
      const data = await ApiService.getAlerts(undefined, 50);
      if (Array.isArray(data)) setAlerts(data);
    } catch {
      setAlerts([]);
    }
  }, []);

  const refreshApprovals = useCallback(async () => {
    try {
      const data = await ApiService.getApprovals();
      if (data && Array.isArray(data.items)) setApprovals(data);
    } catch (err) {
      setApprovals({ ...EMPTY_APPROVALS, error: summarizeError(err) });
    }
  }, []);

  const setSloRange = useCallback(async (range: string) => {
    setSloRangeState(range);
    try {
      const data = await ApiService.getSLOMetrics(range);
      setSloMetrics(data || null);
    } catch {
      setSloMetrics(null);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    const [healthRes, ovRes, sloRes, topoRes, incRes, activeRes, alertRes, appRes] =
      await Promise.allSettled([
        ApiService.checkHealth(),
        ApiService.getSystemOverview(),
        ApiService.getSLOMetrics(sloRange),
        ApiService.getTopologyMesh(),
        ApiService.getIncidents(50),
        ApiService.getActiveIncident(),
        ApiService.getAlerts(undefined, 50),
        ApiService.getApprovals(),
      ]);

    const healthOk = healthRes.status === 'fulfilled';

    if (ovRes.status === 'fulfilled' && ovRes.value) setOverview(ovRes.value);
    else setOverview(null);

    if (sloRes.status === 'fulfilled' && sloRes.value) setSloMetrics(sloRes.value);
    else setSloMetrics(null);

    if (topoRes.status === 'fulfilled' && topoRes.value) setTopology(topoRes.value);
    else setTopology(null);

    if (incRes.status === 'fulfilled' && Array.isArray(incRes.value)) setIncidents(incRes.value);
    else setIncidents([]);

    if (alertRes.status === 'fulfilled' && Array.isArray(alertRes.value)) setAlerts(alertRes.value);
    else setAlerts([]);

    if (appRes.status === 'fulfilled' && appRes.value?.items) setApprovals(appRes.value);
    else setApprovals({ ...EMPTY_APPROVALS, error: appRes.status === 'rejected' ? summarizeError(appRes.reason) : undefined });

    if (activeRes.status === 'fulfilled' && activeRes.value?.incident_id) {
      const a = activeRes.value;
      const statusUpper = (a.status || 'OPEN').toUpperCase();
      if (!['NOMINAL', 'CLOSED', 'RESOLVED'].includes(statusUpper)) {
        setActiveIncident({
          incidentId: a.incident_id,
          title: a.title || a.incident_id,
          service: a.service || 'unknown',
          severity: ((a.severity || 'HIGH').toUpperCase() as ActiveIncidentState['severity']),
          status: statusUpper as ActiveIncidentState['status'],
          timeAgo: a.time_ago || 'Live',
          description: a.description || '',
          confidence: a.confidence <= 1 ? Math.round(a.confidence * 1000) / 10 : Math.min(100, a.confidence || 0),
          sopMatched: a.sop_matched || '—',
          duration: a.duration || '—',
          blastRadius: a.blast_radius || '—',
          currentStepIndex: 0,
          steps: [],
          currentStepName: '',
          currentStepDescription: '',
          proposedCommand: '',
          riskLevel: 'LOW',
          category: 'SAFE',
          nextStepLabel: '',
          nextStepStatus: '',
          rootCause: a.description || '',
          recommendedAction: '',
          evidenceSources: '',
          terminalOutput: '',
          timeline: [],
          postMortem: {
            executiveSummary: '',
            impact: {
              service: a.service || '',
              severity: (a.severity || 'HIGH').toUpperCase(),
              duration: a.duration || '—',
              usersAffected: '—',
              availabilityImpact: '—',
            },
            rootCauseAnalysis: '',
            preventativeMeasures: [],
            actionItems: [],
          },
        });
      } else {
        setActiveIncident(null);
      }
    } else {
      setActiveIncident(null);
    }

    const dbOffline =
      (sloRes.status === 'fulfilled' && sloRes.value?.data_source === 'offline') ||
      (topoRes.status === 'fulfilled' && topoRes.value?.data_source === 'offline') ||
      (appRes.status === 'fulfilled' && appRes.value?.source === 'offline') ||
      ovRes.status === 'rejected';

    if (!healthOk) {
      setBackendStatus('offline');
      setApiError(
        healthRes.status === 'rejected'
          ? summarizeError(healthRes.reason)
          : 'Backend API unreachable on port 8000'
      );
    } else if (dbOffline) {
      setBackendStatus('degraded');
      const errDetail =
        (sloRes.status === 'fulfilled' && sloRes.value?.error) ||
        (topoRes.status === 'fulfilled' && topoRes.value?.error) ||
        (ovRes.status === 'rejected' ? summarizeError(ovRes.reason) : null) ||
        'PostgreSQL database unreachable';
      setApiError(errDetail);
    } else {
      setBackendStatus('online');
      setApiError(null);
    }

    setLastSyncedAt(new Date().toISOString());
    setIsLoading(false);
  }, [sloRange]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  // Live WebSocket stream
  useEffect(() => {
    const ws = ApiService.connectWebSocket(
      (msg) => {
        const type = String(msg.event_type || msg.type || msg.event || '');
        if (!type) return;
        if (['ALERT_RECEIVED', 'INCIDENT_TRIAGED', 'alert'].includes(type)) {
          const incId = String(msg.incident_id || '');
          pushToast({
            title: 'New alert triaged',
            description: incId ? `Incident ${incId.slice(0, 8)} entered pipeline.` : 'Inbound alert received.',
            tone: 'warn',
            actionLabel: incId ? 'Inspect' : undefined,
            actionTo: incId ? `/incidents/${incId}` : undefined,
          });
          refreshAll();
        } else if (type === 'INCIDENT_RESOLVED') {
          pushToast({
            title: 'Incident resolved',
            description: 'Remediation verified and service probes passed.',
            tone: 'ok',
          });
          refreshAll();
        } else if (type === 'INCIDENT_REJECTED') {
          pushToast({
            title: 'Action rejected',
            description: 'Execution aborted and escalated for manual review.',
            tone: 'crit',
          });
          refreshAll();
        } else if (type === 'REMEDIATION_EXECUTING') {
          pushToast({
            title: 'Executing remediation',
            description: 'Approved command dispatched.',
            tone: 'info',
          });
          refreshAll();
        }
      },
      (connected) => setIsConnected(connected)
    );
    return () => ws.disconnect();
  }, [pushToast, refreshAll]);

  const resetNominal = useCallback(async () => {
    try {
      await ApiService.resetSystemNominal();
      setActiveIncident(null);
      pushToast({ title: 'Baseline restored', description: 'Cluster state reset in PostgreSQL.', tone: 'ok' });
      await refreshAll();
    } catch (err) {
      pushToast({
        title: 'Reset failed',
        description: summarizeError(err),
        tone: 'crit',
      });
    }
  }, [pushToast, refreshAll]);

  const toggleAttachSkill = useCallback(
    (skill: SkillItem) => {
      setAttachedSkills((prev) => {
        const exists = prev.some((s) => s.id === skill.id);
        if (exists) {
          pushToast({ title: 'Skill detached', description: skill.name, tone: 'neutral' });
          return prev.filter((s) => s.id !== skill.id);
        }
        pushToast({ title: 'Skill attached to Ward', description: skill.name, tone: 'ok' });
        return [...prev, skill];
      });
    },
    [pushToast]
  );

  const upsertSession = useCallback((session: AgentSession) => {
    setSessions((prev) => {
      const idx = prev.findIndex((s) => s.id === session.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = session;
        return next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      }
      return [session, ...prev].slice(0, 20);
    });
  }, []);

  const createSession = useCallback(() => {
    const s = makeEmptySession();
    setSessions((prev) => [s, ...prev]);
    setActiveSessionId(s.id);
    return s;
  }, []);

  const deleteSession = useCallback(
    (id: string) => {
      setSessions((prev) => {
        const next = prev.filter((s) => s.id !== id);
        if (next.length === 0) {
          const fresh = makeEmptySession();
          setActiveSessionId(fresh.id);
          return [fresh];
        }
        if (activeSessionId === id) setActiveSessionId(next[0].id);
        return next;
      });
    },
    [activeSessionId]
  );

  const value = useMemo<WardContextValue>(
    () => ({
      isDark,
      toggleTheme: () => setIsDark((d) => !d),
      setTheme: setIsDark,
      isConnected,
      backendStatus,
      apiError,
      lastSyncedAt,
      isLoading,
      overview,
      sloMetrics,
      sloRange,
      setSloRange,
      topology,
      activeIncident,
      alerts,
      incidents,
      approvals,
      refreshAll,
      refreshAlerts,
      refreshApprovals,
      resetNominal,
      toasts,
      pushToast,
      dismissToast,
      isCommandOpen,
      setCommandOpen,
      attachedSkills,
      toggleAttachSkill,
      sessions,
      activeSessionId,
      setActiveSessionId,
      upsertSession,
      createSession,
      deleteSession,
      dryRunDefault,
      setDryRunDefault,
    }),
    [
      isDark,
      isConnected,
      backendStatus,
      apiError,
      lastSyncedAt,
      isLoading,
      overview,
      sloMetrics,
      sloRange,
      setSloRange,
      topology,
      activeIncident,
      alerts,
      incidents,
      approvals,
      refreshAll,
      refreshAlerts,
      refreshApprovals,
      resetNominal,
      toasts,
      pushToast,
      dismissToast,
      isCommandOpen,
      attachedSkills,
      toggleAttachSkill,
      sessions,
      activeSessionId,
      upsertSession,
      createSession,
      deleteSession,
      dryRunDefault,
    ]
  );

  return <WardContext.Provider value={value}>{children}</WardContext.Provider>;
};

export function useWard() {
  const ctx = useContext(WardContext);
  if (!ctx) throw new Error('useWard must be used inside WardProvider');
  return ctx;
}
