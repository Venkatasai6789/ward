import {
  SystemOverviewData,
  SLOMetricsData,
  IncidentTriageData,
  IncidentPipelineData,
  PostMortemData,
  TopologyMeshData,
  TelemetryAlertItem,
  IncidentListItem,
  RunbooksResponse,
  RunbookSearchResult,
  ApprovalsResponse,
  SkillsSearchResponse,
  GenUIPart,
  AgentToolTrace,
} from '../types';

export const getApiBaseUrl = (): string => {
  const envUrl = import.meta.env.VITE_API_BASE_URL;
  if (envUrl && typeof envUrl === 'string' && envUrl.trim() !== '') {
    return envUrl.replace(/\/+$/, '');
  }
  return 'http://localhost:8000';
};

export const getWsBaseUrl = (): string => {
  const envWs = import.meta.env.VITE_WS_BASE_URL;
  if (envWs && typeof envWs === 'string' && envWs.trim() !== '') {
    return envWs.replace(/\/+$/, '');
  }
  const httpUrl = getApiBaseUrl();
  if (httpUrl.startsWith('https://')) return httpUrl.replace('https://', 'wss://');
  if (httpUrl.startsWith('http://')) return httpUrl.replace('http://', 'ws://');
  return 'ws://localhost:8000';
};

export const API_BASE_URL = getApiBaseUrl();
export const WS_BASE_URL = getWsBaseUrl();

async function apiRequest<T>(
  endpoint: string,
  options: RequestInit = {},
  timeoutMs = 12000
): Promise<T> {
  const url = `${getApiBaseUrl()}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException(`Request timed out after ${Math.round(timeoutMs / 1000)}s`, 'TimeoutError'));
  }, timeoutMs);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };

  try {
    const response = await fetch(url, {
      ...options,
      headers,
      signal: options.signal || controller.signal,
    });
    if (!response.ok) {
      const errorText = await response.text().catch(() => response.statusText);
      throw new Error(`API ${response.status}: ${errorText || response.statusText}`);
    }
    return response.json();
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s. The backend may still be completing the action.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export const ApiService = {
  checkHealth: () =>
    apiRequest<{ status: string; service?: string; version?: string; model?: string }>('/health'),

  getSystemOverview: () => apiRequest<SystemOverviewData>('/api/v1/system/overview'),

  getTopologyMesh: () => apiRequest<TopologyMeshData>('/api/v1/topology/mesh'),

  injectChaos: (experimentId: string, targetService?: string, dryRun = true) =>
    apiRequest<{
      success: boolean;
      incident_id: string;
      scenario: string;
      status: string;
      spawned_at: string;
      email_dispatched?: boolean;
      remediation_proposed?: unknown;
    }>(
      '/api/v1/chaos/inject',
      {
        method: 'POST',
        body: JSON.stringify({
          experiment_id: experimentId,
          target_service: targetService,
          dry_run: dryRun,
        }),
      },
      35000
    ),

  getAlerts: (statusFilter?: string, limit = 50) => {
    const query = new URLSearchParams();
    if (statusFilter) query.append('status_filter', statusFilter);
    query.append('limit', String(limit));
    return apiRequest<TelemetryAlertItem[]>(`/api/v1/alerts?${query.toString()}`);
  },

  clearAlerts: () =>
    apiRequest<{ success: boolean; deleted_count: number; message: string }>('/api/v1/alerts', {
      method: 'DELETE',
    }),

  resetSystemNominal: () =>
    apiRequest<{ success: boolean; message: string }>('/api/v1/system/reset', {
      method: 'POST',
    }),

  getIncidents: (limit = 50, statusFilter?: string) => {
    const query = new URLSearchParams();
    query.append('limit', String(limit));
    if (statusFilter) query.append('status_filter', statusFilter);
    return apiRequest<IncidentListItem[]>(`/api/incidents?${query.toString()}`);
  },

  getIncidentDetails: (incidentId: string) =>
    apiRequest<{
      incident: {
        id: string;
        title: string;
        description: string;
        severity: string;
        status: string;
        source: string;
        created_at: string;
        postmortem?: string | null;
      };
      alerts: Array<Record<string, unknown>>;
      actions: Array<Record<string, unknown>>;
      timeline: Array<{ id: string; event_type: string; description: string; actor: string; created_at: string }>;
    }>(`/api/incidents/${encodeURIComponent(incidentId)}`),

  getActiveIncident: () =>
    apiRequest<{
      incident_id: string | null;
      title: string;
      service: string;
      severity: string;
      time_ago: string;
      description: string;
      confidence: number;
      sop_matched: string;
      duration: string;
      blast_radius: string;
      status: string;
    }>('/api/v1/incidents/active'),

  getIncidentTriage: (incidentId: string) =>
    apiRequest<IncidentTriageData>(`/api/v1/incidents/${encodeURIComponent(incidentId)}/triage`),

  getIncidentPipeline: (incidentId: string) =>
    apiRequest<IncidentPipelineData>(`/api/v1/incidents/${encodeURIComponent(incidentId)}/pipeline`),

  executeRemediation: (incidentId: string, operatorId = 'ward-operator') =>
    apiRequest<{
      success: boolean;
      incident_id: string;
      executed_command: string;
      operator_id: string;
      result: unknown;
      receipt: unknown;
    }>(`/api/v1/incidents/${encodeURIComponent(incidentId)}/execute`, {
      method: 'POST',
      body: JSON.stringify({
        override_approval: true,
        operator_id: operatorId,
      }),
    }),

  getSLOMetrics: (range = '24h') =>
    apiRequest<SLOMetricsData>(`/api/v1/metrics/slo?range=${encodeURIComponent(range)}`),

  getPostMortem: (incidentId: string) =>
    apiRequest<PostMortemData>(`/api/v1/incidents/${encodeURIComponent(incidentId)}/postmortem`),

  sendWebhookAlert: (alertPayload: Record<string, unknown>) =>
    apiRequest<unknown>('/webhook/alerts', {
      method: 'POST',
      body: JSON.stringify(alertPayload),
    }),

  sendTestEmail: (payload: { to_email?: string; title?: string; severity?: string; service?: string }) =>
    apiRequest<{ sent?: boolean; message?: string; status?: string }>('/api/v1/notifications/test-email', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  /* -------------------- Ward New Endpoints -------------------- */

  getRunbooks: () => apiRequest<RunbooksResponse>('/api/v1/runbooks'),

  searchRunbooks: (query: string, limit = 5, threshold = 0.5) =>
    apiRequest<{ results: RunbookSearchResult[]; match_mode?: string }>('/api/v1/runbooks/search', {
      method: 'POST',
      body: JSON.stringify({ query, limit, threshold }),
    }),

  getApprovals: (statusFilter?: string) => {
    const query = statusFilter ? `?status_filter=${encodeURIComponent(statusFilter)}` : '';
    return apiRequest<ApprovalsResponse>(`/api/v1/approvals${query}`);
  },

  decideApproval: (actionId: string, decision: 'approve' | 'reject', operatorId = 'ward-operator') =>
    apiRequest<{ ok?: boolean; success?: boolean; status?: string; message?: string; action_id?: string }>(
      `/api/v1/approvals/${encodeURIComponent(actionId)}/decision`,
      {
        method: 'POST',
        body: JSON.stringify({ decision, operator_id: operatorId }),
      },
      35000
    ),

  searchSkills: (q = '', limit = 12) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    params.set('limit', String(limit));
    return apiRequest<SkillsSearchResponse>(`/api/v1/skills/search?${params.toString()}`, {}, 10000);
  },

  sendAgentChat: (payload: {
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    session_id?: string;
    context_incident_id?: string;
    attached_skills?: string[];
  }) =>
    apiRequest<{
      session_id: string;
      reply_id: string;
      created_at: string;
      mode: 'gemini' | 'tool-router';
      tools_used?: AgentToolTrace[];
      parts: GenUIPart[];
    }>(
      '/api/v1/agent/chat',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      45000
    ),

  connectWebSocket: (
    onMessage: (data: Record<string, unknown>) => void,
    onStatusChange?: (connected: boolean) => void
  ): { disconnect: () => void } => {
    let ws: WebSocket | null = null;
    let reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
    let isExplicitlyClosed = false;

    const connect = () => {
      try {
        ws = new WebSocket(`${getWsBaseUrl()}/api/v1/ws/events`);
        ws.onopen = () => onStatusChange?.(true);
        ws.onmessage = (event) => {
          try {
            onMessage(JSON.parse(event.data));
          } catch {
            // ignore malformed event payload
          }
        };
        ws.onclose = () => {
          onStatusChange?.(false);
          if (!isExplicitlyClosed) {
            reconnectTimeout = setTimeout(connect, 4000);
          }
        };
        ws.onerror = () => {
          onStatusChange?.(false);
        };
      } catch {
        onStatusChange?.(false);
        if (!isExplicitlyClosed) {
          reconnectTimeout = setTimeout(connect, 5000);
        }
      }
    };

    connect();
    return {
      disconnect: () => {
        isExplicitlyClosed = true;
        if (reconnectTimeout) clearTimeout(reconnectTimeout);
        ws?.close();
      },
    };
  },
};
