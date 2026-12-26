export type IncidentSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type PipelineStepStatus = 'completed' | 'active' | 'pending';

export interface PipelineStep {
  id: number;
  label: string;
  sublabel?: string;
  time?: string;
  timestamp?: string;
  status: PipelineStepStatus;
}

export interface TopologyNode {
  id: string;
  name: string;
  role?: string;
  status?: 'NOMINAL' | 'CRITICAL' | 'DEGRADED' | 'WARNING' | 'HEALTHY' | 'ACTIVE' | 'UNKNOWN';
  latency_ms?: number | null;
  throughput?: string;
  errorRate?: string;
  resourceUsage?: string;
  protocol?: string;
  active_incident_id?: string | null;
}

export interface TopologyEdge {
  from: string;
  to: string;
  status?: 'HEALTHY' | 'DEGRADED' | 'UNKNOWN' | 'nominal' | 'active' | 'warning' | 'critical';
  latency_ms?: number | null;
  p99_ms?: number | null;
}

export interface TopologyMeshData {
  data_source?: 'postgres' | 'offline';
  error?: string;
  active_incidents_count?: number;
  nodes: TopologyNode[];
  edges: TopologyEdge[];
}

export interface ChaosExperiment {
  id: string;
  title: string;
  sop: string;
  sopMatchRate: string;
  type: 'oom' | 'db' | 'disk' | 'security' | 'rag';
  service: string;
  severity: IncidentSeverity;
  description: string;
  rootCause: string;
  confidence: number;
  blastRadius: string;
  recommendedAction: string;
  evidenceSources: string;
  command: string;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  category: 'SAFE' | 'DESTRUCTIVE' | 'MANUAL';
  nextStep: string;
  timeline: Array<{ time: string; event: string; source: string }>;
  terminalOutput: string;
  postMortem: {
    executiveSummary: string;
    impact: {
      service: string;
      severity: string;
      duration: string;
      usersAffected: string;
      availabilityImpact: string;
    };
    rootCauseAnalysis: string;
    preventativeMeasures: string[];
    actionItems: string[];
  };
}

export interface TelemetryAlertItem {
  id: string;
  incident_id?: string;
  incidentId?: string;
  experimentId: string;
  severity: IncidentSeverity;
  title: string;
  service: string;
  metric: string;
  timeAgo: string;
  status: 'ACTIVE' | 'FIRING' | 'RESOLVING' | 'INVESTIGATING' | 'RESOLVED' | 'CLOSED' | 'ESCALATED' | 'REJECTED' | 'OPEN';
  source?: string;
  created_at?: string;
  createdAt?: string;
}

export interface IncidentListItem {
  id: string;
  title: string;
  severity: string;
  status: string;
  source: string;
  created_at: string;
  updated_at?: string;
  resolved_at?: string | null;
}

export interface SystemOverviewData {
  cluster_health: 'OPERATIONAL' | 'DEGRADED' | 'CRITICAL' | 'UNKNOWN';
  slo_uptime_pct: number | null;
  data_source?: 'postgres' | 'offline';
  error?: string;
  active_incidents: {
    critical: number;
    high: number;
    degraded: number;
    total_unresolved: number;
  };
  inference_engine: {
    model: string;
    status: string;
    p99_latency_ms: number | null;
  };
  vector_index: {
    engine: string;
    index_type: string;
    total_runbooks: number;
    average_match_rate: number | null;
  };
}

export interface SLOMetricsData {
  time_range: string;
  data_source?: 'postgres' | 'offline';
  error?: string;
  mttr_avg_seconds: number | null;
  mttr_delta_pct: number | null;
  auto_resolve_pct: number | null;
  auto_resolve_delta_pct: number | null;
  incidents_resolved_count: number;
  triage_precision_pct: number | null;
  timeseries: Array<{
    time: string;
    mttr: number;
    accuracy: number;
    volume: number;
  }>;
}

export interface IncidentTriageData {
  incident_id: string;
  title?: string;
  service?: string;
  severity?: IncidentSeverity;
  status?: string;
  root_cause: string;
  confidence_score: number;
  sop_matched?: string;
  blast_radius?: string;
  remediation_command?: string;
  remediation_output?: string;
  risk_level?: 'LOW' | 'MEDIUM' | 'HIGH';
  guardrail_status?: string;
  approval_status?: 'pending' | 'approved' | 'rejected' | 'auto_approved' | 'expired';
  approved_by?: string | null;
  execution_time_seconds?: number;
  sop_runbook: {
    id: string;
    title: string;
    cosine_similarity: number;
  };
  guardrail: {
    action_classification: string;
    requires_telegram_approval: boolean;
    approval_status?: string;
    risk_level: 'LOW' | 'MEDIUM' | 'HIGH';
    blast_radius: string;
  };
  evidence_sources: string[];
}

export interface IncidentPipelineData {
  incident_id: string;
  current_step_index: number;
  steps: Array<{
    id: number;
    label: string;
    timestamp?: string;
    time?: string;
    sublabel?: string;
    status: 'completed' | 'active' | 'pending';
  }>;
  current_step_name: string;
  current_step_description: string;
  proposed_command: string;
  risk_level: 'LOW' | 'HIGH';
  category: 'SAFE' | 'DESTRUCTIVE';
  approval_status?: 'pending' | 'approved' | 'rejected' | 'auto_approved' | 'expired';
  approved_by?: string | null;
  next_step_label: string;
  next_step_status: string;
}

export interface PostMortemData {
  incident_id: string;
  title: string;
  executive_summary: string;
  impact: {
    service: string;
    severity: string;
    duration: string;
    users_affected: string;
    availability_impact: string;
  };
  root_cause_analysis: string;
  terminal_output: string;
  postmortem_markdown?: string | null;
  timeline: Array<{ time: string; event: string; source: string }>;
  preventative_measures: string[];
  actionItems?: string[];
  action_items?: string[];
}

export interface ActiveIncidentState {
  incidentId: string;
  title: string;
  service: string;
  severity: IncidentSeverity;
  status?: 'OPEN' | 'INVESTIGATING' | 'MITIGATING' | 'RESOLVED' | 'CLOSED' | 'NOMINAL' | 'ESCALATED' | 'REJECTED';
  approvalStatus?: 'pending' | 'approved' | 'rejected' | 'auto_approved' | 'expired';
  approvedBy?: string | null;
  emailDispatched?: boolean;
  timeAgo: string;
  description: string;
  confidence: number;
  sopMatched: string;
  duration: string;
  blastRadius: string;
  currentStepIndex: number;
  steps: PipelineStep[];
  currentStepName: string;
  currentStepDescription: string;
  proposedCommand: string;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  category: 'SAFE' | 'DESTRUCTIVE';
  nextStepLabel: string;
  nextStepStatus: string;
  rootCause: string;
  recommendedAction: string;
  evidenceSources: string;
  terminalOutput: string;
  timeline: Array<{ time: string; event: string; source: string }>;
  postMortem: {
    executiveSummary: string;
    impact: {
      service: string;
      severity: string;
      duration: string;
      usersAffected: string;
      availabilityImpact: string;
    };
    rootCauseAnalysis: string;
    preventativeMeasures: string[];
    actionItems: string[];
  };
}

/* ========================= Ward New Domain Types ========================= */

export interface RunbookItem {
  id: string;
  sop_code: string;
  title: string;
  source_file: string;
  chunk_count: number;
  summary: string;
  content: string;
  commands: string[];
  updated_at?: string;
}

export interface RunbooksResponse {
  items: RunbookItem[];
  source: 'postgres' | 'disk' | 'offline';
}

export interface RunbookSearchResult {
  id: string;
  title: string;
  source_file: string;
  similarity_score: number;
  snippet: string;
  match_mode: 'vector' | 'lexical';
}

export interface ApprovalItem {
  id: string;
  incident_id: string;
  incident_title: string;
  service: string;
  severity: string;
  command: string;
  command_type: 'safe' | 'destructive';
  approval_status: 'pending' | 'approved' | 'rejected' | 'auto_approved' | 'expired';
  approved_by?: string | null;
  dry_run: boolean;
  exit_code?: number | null;
  stdout?: string | null;
  stderr?: string | null;
  created_at: string;
  executed_at?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ApprovalsResponse {
  items: ApprovalItem[];
  counts: {
    pending: number;
    approved: number;
    rejected: number;
    auto_approved: number;
  };
  source: 'postgres' | 'offline';
  error?: string;
}

export type SkillTrustLevel = 'verified' | 'community' | 'caution';

export interface SkillItem {
  id: string;
  name: string;
  slug: string;
  owner: string;
  repo: string;
  description: string;
  category: string;
  installs: number;
  trust_level: SkillTrustLevel;
  install_command: string;
  url: string;
  skill_md_preview: string;
}

export interface SkillsSearchResponse {
  query: string;
  catalog_source: 'live' | 'unavailable';
  count?: number;
  error?: string;
  skills: SkillItem[];
}

export type GenUIPart =
  | { type: 'text'; text: string }
  | {
      type: 'incident_summary_card';
      data: {
        incident_id: string;
        title: string;
        service: string;
        severity: string;
        status: string;
        confidence: number;
        sop_matched: string;
        root_cause: string;
        duration: string;
        blast_radius: string;
      };
    }
  | {
      type: 'pipeline_status_card';
      data: {
        incident_id: string;
        current_step_index: number;
        steps: PipelineStep[];
        proposed_command: string;
        category: string;
        risk_level: string;
        approval_status?: string;
      };
    }
  | {
      type: 'approval_action_card';
      data: {
        action_id: string;
        incident_id: string;
        title: string;
        service: string;
        command: string;
        command_type: string;
        risk_level: string;
        approval_status: string;
        blast_radius: string;
      };
    }
  | {
      type: 'metrics_spark_card';
      data: {
        time_range: string;
        data_source?: 'postgres' | 'offline';
        mttr_avg_seconds: number | null;
        auto_resolve_pct: number | null;
        incidents_resolved_count: number;
        triage_precision_pct: number | null;
        timeseries: Array<{ time: string; mttr: number; accuracy: number; volume: number }>;
      };
    }
  | {
      type: 'chaos_trigger_card';
      data: {
        scenarios: Array<{ id: string; title: string; sop: string; service: string; severity: string }>;
      };
    }
  | {
      type: 'skills_catalog_grid';
      data: {
        query: string;
        catalog_source: 'live' | 'unavailable';
        error?: string;
        skills: SkillItem[];
      };
    }
  | {
      type: 'flow_graph_card';
      data: {
        summary: string;
        active_paths: number;
        nodes: TopologyNode[];
        edges: TopologyEdge[];
      };
    }
  | {
      type: 'kpi_grid_card';
      data: {
        title: string;
        items: Array<{
          label: string;
          value: string;
          detail?: string | null;
          tone?: 'ok' | 'warn' | 'crit' | 'info' | 'neutral';
        }>;
      };
    }
  | {
      type: 'data_table_card';
      data: {
        title: string;
        caption?: string | null;
        columns: string[];
        rows: string[][];
      };
    }
  | {
      type: 'command_block_card';
      data: {
        title: string;
        command: string;
        explanation?: string;
        evaluation: {
          command: string;
          command_type: string;
          is_safe: boolean;
          requires_approval: boolean;
          risk_level: string;
          matched_rule: string;
          reason: string;
          sub_commands_evaluated: string[];
        };
      };
    }
  | {
      type: 'steps_checklist_card';
      data: {
        title: string;
        subtitle?: string | null;
        steps: Array<{
          step: string;
          detail?: string | null;
          command?: string | null;
          risk?: 'safe' | 'destructive' | 'info' | null;
        }>;
      };
    }
  | {
      type: 'callout_card';
      data: {
        title?: string | null;
        body: string;
        tone: 'ok' | 'warn' | 'crit' | 'info' | 'neutral';
      };
    }
  | {
      type: 'action_chips';
      data: {
        chips: Array<{ label: string; prompt: string }>;
      };
    };

export interface AgentToolTrace {
  name: string;
  summary: string;
  ok: boolean;
}

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'assistant';
  createdAt: string;
  parts: GenUIPart[];
  mode?: 'gemini' | 'tool-router' | 'error';
  toolsUsed?: AgentToolTrace[];
  retryPrompt?: string;
}

export interface AgentSession {
  id: string;
  title: string;
  preview: string;
  updatedAt: string;
  tag: string;
  messages: AgentChatMessage[];
}

export interface WardToast {
  id: string;
  title: string;
  description?: string;
  tone: 'ok' | 'warn' | 'crit' | 'info' | 'neutral';
  actionLabel?: string;
  actionTo?: string;
}
