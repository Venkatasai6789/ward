import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Crown,
  Database,
  Flame,
  Globe,
  Layers,
  Maximize2,
  Minimize2,
  Network,
  Radio,
  RotateCcw,
  ScanSearch,
  Send,
  Server,
  Shield,
  ShieldAlert,
  Sparkles,
  ZoomIn,
} from 'lucide-react';
import {
  ActiveIncidentState,
  TopologyEdge,
  TopologyMeshData,
  TopologyNode,
} from '../../types';

export interface AgenticFlowGraphProps {
  topology?: TopologyMeshData | null;
  activeIncident?: ActiveIncidentState | null;
  compact?: boolean;
  nodesOverride?: TopologyNode[];
  edgesOverride?: TopologyEdge[];
  summaryOverride?: string;
  onNodeSelect?: (nodeId: string) => void;
}

export type FlowTone = 'critical' | 'warning' | 'nominal' | 'unknown';
export type BadgeTint = 'rose' | 'peach' | 'lavender' | 'neutral';

export interface ResolvedFlowNode extends TopologyNode {
  label: string;
  row: 0 | 1 | 2;
  col: 0 | 1 | 2 | 3;
  tone: FlowTone;
  badgeCount: number;
  badgeTint: BadgeTint;
  iconKey:
    | 'globe'
    | 'scan'
    | 'shield'
    | 'network'
    | 'radio'
    | 'sparkles'
    | 'layers'
    | 'server'
    | 'flame'
    | 'guard'
    | 'send'
    | 'database';
  terminalBadge?: 'crown' | 'shield';
  tooltipText: string;
}

export interface ResolvedFlowEdge {
  id: string;
  from: string;
  to: string;
  tone: FlowTone;
  p99_ms: number;
}

export interface ResolvedFlowModel {
  nodes: ResolvedFlowNode[];
  edges: ResolvedFlowEdge[];
  summary: string;
  summaryTone: 'crit' | 'warn' | 'ok' | 'neutral';
  defaultFocusId: string;
  activePathCount: number;
  isOffline: boolean;
}

const COLUMN_HEADERS = ['ENTRY', 'AGENT', 'TOOL', 'SERVICE'] as const;

function formatShortServiceLabel(rawService?: string): string {
  const s = (rawService || '').trim().toLowerCase();
  if (!s || s === 'checkout-service' || s === 'checkout') return 'Checkout';
  if (s.includes('postgres') || s.includes('supabase') || s === 'db') return 'Checkout';
  if (s.includes('gateway') || s.includes('ingress') || s.includes('envoy')) return 'Checkout';
  if (s.includes('user')) return 'User API';
  if (s.includes('log') || s.includes('disk')) return 'Log Store';
  if (s.includes('payment')) return 'Payments';
  if (s.includes('auth')) return 'Auth API';
  if (s.includes('rag') || s.includes('agent')) return 'Checkout';
  const cleaned = rawService!
    .replace(/-service$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  if (!cleaned) return 'Checkout';
  return cleaned
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
    .slice(0, 14);
}

function isIncidentLive(inc?: ActiveIncidentState | null): boolean {
  if (!inc) return false;
  if (inc.incidentId === 'INC-NOMINAL-000') return false;
  const st = (inc.status || '').toUpperCase();
  return !['CLOSED', 'RESOLVED', 'NOMINAL'].includes(st);
}

function normalizeNodeTone(status?: string): FlowTone {
  const s = (status || '').toUpperCase();
  if (['UNKNOWN', 'OFFLINE'].includes(s)) return 'unknown';
  if (['CRITICAL', 'FIRING', 'FAILED'].includes(s)) return 'critical';
  if (['WARNING', 'DEGRADED', 'HIGH', 'MITIGATING', 'PENDING'].includes(s)) return 'warning';
  return 'nominal';
}

function shortIncidentTag(incidentId?: string): string {
  if (!incidentId) return 'INC-001';
  if (incidentId.startsWith('INC-')) {
    const parts = incidentId.split('-');
    return `INC-${parts[parts.length - 1].slice(0, 4)}`;
  }
  return `INC-${incidentId.slice(0, 4).toUpperCase()}`;
}

export function buildAgenticFlowModel({
  topology,
  activeIncident,
  nodesOverride,
  edgesOverride,
  summaryOverride,
}: Pick<
  AgenticFlowGraphProps,
  'topology' | 'activeIncident' | 'nodesOverride' | 'edgesOverride' | 'summaryOverride'
>): ResolvedFlowModel {
  const sourceNodes = nodesOverride && nodesOverride.length > 0 ? nodesOverride : topology?.nodes || [];
  const sourceEdges = edgesOverride && edgesOverride.length > 0 ? edgesOverride : topology?.edges || [];
  const isOffline =
    topology?.data_source === 'offline' ||
    (sourceNodes.length === 0 && !nodesOverride?.length) ||
    sourceNodes.some((n) => (n.status || '').toUpperCase() === 'UNKNOWN');

  const liveIncident = isIncidentLive(activeIncident);
  const incSeverity = (activeIncident?.severity || 'LOW').toUpperCase();
  const incService = (activeIncident?.service || 'checkout-service').toLowerCase();
  const isDbTarget = incService.includes('postgres') || incService.includes('supabase');
  const isEdgeTarget = incService.includes('gateway') || incService.includes('waf') || incService.includes('ingress');
  const isDestructiveOrPending =
    activeIncident?.category === 'DESTRUCTIVE' ||
    activeIncident?.approvalStatus === 'pending' ||
    activeIncident?.riskLevel === 'HIGH';

  const findBackendNode = (...keys: string[]): TopologyNode | undefined =>
    sourceNodes.find((n) => {
      const id = (n.id || '').toLowerCase();
      const name = (n.name || '').toLowerCase();
      return keys.some((k) => id === k || id.includes(k) || name.includes(k));
    });

  const primaryTone: FlowTone = liveIncident
    ? incSeverity === 'CRITICAL'
      ? 'critical'
      : 'warning'
    : 'nominal';

  const serviceSlotId =
    !isDbTarget && !isEdgeTarget && liveIncident && activeIncident?.service
      ? activeIncident.service
      : 'checkout-service';
  const serviceSlotLabel = formatShortServiceLabel(serviceSlotId);

  const baseDefinitions: Array<{
    id: string;
    matchKeys: string[];
    label: string;
    name: string;
    row: 0 | 1 | 2;
    col: 0 | 1 | 2 | 3;
    iconKey: ResolvedFlowNode['iconKey'];
    role: string;
    protocol: string;
    baseLatency: number | null;
    throughput: string;
    errorRate: string;
    terminalBadge?: 'crown' | 'shield';
  }> = [
    // Row 0: Nominal edge ingress swimlane
    {
      id: 'api-gateway',
      matchKeys: ['api-gateway', 'gateway'],
      label: 'API Gateway',
      name: 'API Gateway (Envoy Edge)',
      row: 0,
      col: 0,
      iconKey: 'globe',
      role: 'Public Edge Ingress Proxy',
      protocol: 'HTTPS / HTTP2',
      baseLatency: null,
      throughput: '—',
      errorRate: '—',
    },
    {
      id: 'normalizer',
      matchKeys: ['normalizer', 'classifier'],
      label: 'Edge Classifier',
      name: 'Edge Classifier & Normalizer',
      row: 0,
      col: 1,
      iconKey: 'scan',
      role: 'Schema Normalizer & SHA-256 Dedup',
      protocol: 'JSON / FastAPI',
      baseLatency: null,
      throughput: '—',
      errorRate: '—',
    },
    {
      id: 'waf-policy',
      matchKeys: ['waf-policy', 'waf', 'firewall'],
      label: 'WAF Policy',
      name: 'Edge WAF Policy Filter',
      row: 0,
      col: 2,
      iconKey: 'shield',
      role: 'CIDR Isolation & SQLi Ruleset',
      protocol: 'Edge Ruleset',
      baseLatency: null,
      throughput: '—',
      errorRate: '—',
    },
    {
      id: 'ingress-mesh',
      matchKeys: ['ingress-mesh', 'mesh'],
      label: 'Ingress Mesh',
      name: 'Production Ingress Service Mesh',
      row: 0,
      col: 3,
      iconKey: 'network',
      role: 'Internal mTLS Upstream Router',
      protocol: 'mTLS / Envoy',
      baseLatency: null,
      throughput: '—',
      errorRate: '—',
      terminalBadge: 'shield',
    },

    // Row 1: Autonomous Incident & RAG Triage swimlane
    {
      id: 'alert-webhook',
      matchKeys: ['alert-webhook', 'webhook'],
      label: 'Alert Webhook',
      name: 'Alert Webhook Receiver',
      row: 1,
      col: 0,
      iconKey: 'radio',
      role: 'Prometheus / Grafana / Datadog Intake',
      protocol: 'POST /webhook/alerts',
      baseLatency: null,
      throughput: '—',
      errorRate: '—',
    },
    {
      id: 'rag-ai-agent',
      matchKeys: ['rag-ai-agent', 'ward-triage', 'triage'],
      label: 'Ward Triage',
      name: 'Ward Gemini Triage Agent',
      row: 1,
      col: 1,
      iconKey: 'sparkles',
      role: 'Autonomous RCA & Plan Synthesis',
      protocol: 'Gemini SRE',
      baseLatency: null,
      throughput: '—',
      errorRate: '—',
    },
    {
      id: 'fastapi-dispatcher',
      matchKeys: ['fastapi-dispatcher', 'pgvector', 'rag'],
      label: 'pgvector RAG',
      name: 'pgvector HNSW Runbook Search',
      row: 1,
      col: 2,
      iconKey: 'layers',
      role: 'Semantic SOP Retriever',
      protocol: 'pgvector HNSW',
      baseLatency: null,
      throughput: '—',
      errorRate: '—',
    },
    {
      id: serviceSlotId,
      matchKeys: [serviceSlotId, 'checkout', 'user-service', 'logging-service'],
      label: serviceSlotLabel,
      name: `${serviceSlotLabel} Production Service`,
      row: 1,
      col: 3,
      iconKey: 'server',
      role: 'Target Workload Deployment',
      protocol: 'K8s / HTTP',
      baseLatency: null,
      throughput: '—',
      errorRate: '—',
      terminalBadge: 'crown',
    },

    // Row 2: Deterministic Guardrail & HITL swimlane
    {
      id: 'chaos-probe',
      matchKeys: ['chaos-probe', 'chaos', 'probe'],
      label: 'Chaos / Probe',
      name: 'Chaos Injector & Recovery Probe',
      row: 2,
      col: 0,
      iconKey: 'flame',
      role: 'Synthetic Fault & Recovery Verifier',
      protocol: 'HTTP / SQL Probe',
      baseLatency: null,
      throughput: '—',
      errorRate: '—',
    },
    {
      id: 'ast-guardrail',
      matchKeys: ['ast-guardrail', 'guardrail', 'safety'],
      label: 'AST Guardrail',
      name: 'Deterministic AST SafetyGuard',
      row: 2,
      col: 1,
      iconKey: 'guard',
      role: 'Allowlist / Blocklist & Subshell Filter',
      protocol: 'Policy Engine',
      baseLatency: null,
      throughput: '—',
      errorRate: '—',
    },
    {
      id: 'telegram-notifier',
      matchKeys: ['telegram-notifier', 'telegram'],
      label: 'Telegram Gate',
      name: 'Telegram Human-in-the-Loop Gate',
      row: 2,
      col: 2,
      iconKey: 'send',
      role: 'Interactive Operator Approval Callback',
      protocol: 'Telegram Bot API',
      baseLatency: null,
      throughput: '—',
      errorRate: '—',
    },
    {
      id: 'supabase-db',
      matchKeys: ['supabase-db', 'postgresql', 'postgres'],
      label: 'PostgreSQL',
      name: 'PostgreSQL + pgvector State Store',
      row: 2,
      col: 3,
      iconKey: 'database',
      role: 'Vector Embeddings & Immutable Audit Log',
      protocol: 'TCP :5432 / SSL',
      baseLatency: null,
      throughput: '—',
      errorRate: '—',
      terminalBadge: 'shield',
    },
  ];

  const resolvedNodes: ResolvedFlowNode[] = baseDefinitions.map((def) => {
    const matched = findBackendNode(...def.matchKeys);
    const backendTone = isOffline ? 'unknown' : matched ? normalizeNodeTone(matched.status) : 'unknown';

    let tone: FlowTone = backendTone;
    if (!isOffline && liveIncident) {
      if (isEdgeTarget && def.row === 0) {
        tone = def.col <= 2 ? primaryTone : 'warning';
      } else if (def.row === 1 && def.col <= 2) {
        tone = primaryTone;
      } else if (def.id === serviceSlotId && !isDbTarget && !isEdgeTarget) {
        tone = primaryTone;
      } else if (def.id === 'supabase-db' && isDbTarget) {
        tone = primaryTone;
      } else if (def.id === 'ast-guardrail') {
        tone = isDestructiveOrPending ? 'critical' : 'warning';
      } else if (def.id === 'telegram-notifier' && isDestructiveOrPending) {
        tone = 'warning';
      }
    }

    const latency = matched?.latency_ms ?? def.baseLatency;
    const badgeTint: BadgeTint =
      tone === 'critical'
        ? 'rose'
        : tone === 'warning'
        ? 'peach'
        : tone === 'unknown'
        ? 'neutral'
        : 'lavender';

    const badgeCount = matched?.active_incident_id ? 1 : 0;

    const statusLabel: TopologyNode['status'] =
      tone === 'critical'
        ? 'CRITICAL'
        : tone === 'warning'
        ? 'WARNING'
        : tone === 'unknown'
        ? 'UNKNOWN'
        : 'NOMINAL';

    let tooltipText =
      typeof latency === 'number'
        ? `${def.label} · ${latency}ms`
        : `${def.label} · ${statusLabel.toLowerCase()}`;
    if (!isOffline && liveIncident && (def.id === 'rag-ai-agent' || def.id === 'fastapi-dispatcher') && activeIncident?.confidence) {
      tooltipText = `${shortIncidentTag(activeIncident?.incidentId)} · ${activeIncident.confidence.toFixed(1)}% match`;
    }

    return {
      id: def.id,
      name: matched?.name || def.name,
      label: def.label,
      row: def.row,
      col: def.col,
      role: matched?.role || def.role,
      protocol: matched?.protocol || def.protocol,
      status: statusLabel,
      latency_ms: latency,
      throughput: matched?.throughput || def.throughput,
      errorRate: matched?.errorRate || def.errorRate,
      active_incident_id:
        matched?.active_incident_id ||
        (!isOffline && liveIncident && tone !== 'nominal' && tone !== 'unknown'
          ? activeIncident?.incidentId || null
          : null),
      tone,
      badgeCount,
      badgeTint,
      iconKey: def.iconKey,
      terminalBadge: def.terminalBadge,
      tooltipText,
    };
  });

  const hasBackendDegraded = resolvedNodes.some((n) => n.tone !== 'nominal');

  // Build crisp left-to-right swimlane & cross-lane connectors
  const edgeSpecs: Array<{ from: string; to: string; baseP99: number }> = [
    // Row 0
    { from: 'api-gateway', to: 'normalizer', baseP99: 9 },
    { from: 'normalizer', to: 'waf-policy', baseP99: 6 },
    { from: 'waf-policy', to: 'ingress-mesh', baseP99: 11 },
    // Row 1
    { from: 'alert-webhook', to: 'rag-ai-agent', baseP99: 14 },
    { from: 'rag-ai-agent', to: 'fastapi-dispatcher', baseP99: 22 },
    { from: 'fastapi-dispatcher', to: serviceSlotId, baseP99: 18 },
    // Row 2
    { from: 'chaos-probe', to: 'ast-guardrail', baseP99: 12 },
    { from: 'ast-guardrail', to: 'telegram-notifier', baseP99: 32 },
    { from: 'telegram-notifier', to: 'supabase-db', baseP99: 15 },
    // Cross-lane agentic flow links (strictly col c -> col c+1)
    { from: 'alert-webhook', to: 'ast-guardrail', baseP99: 10 },
    { from: 'fastapi-dispatcher', to: 'supabase-db', baseP99: 9 },
  ];

  if (isEdgeTarget && liveIncident) {
    edgeSpecs.push({ from: 'api-gateway', to: 'rag-ai-agent', baseP99: 16 });
  }

  const nodeMap = new Map(resolvedNodes.map((n) => [n.id, n]));

  const resolvedEdges: ResolvedFlowEdge[] = edgeSpecs.map((spec) => {
    const src = nodeMap.get(spec.from);
    const dst = nodeMap.get(spec.to);
    const backendEdge = sourceEdges.find(
      (e) =>
        e.from.toLowerCase() === spec.from.toLowerCase() &&
        e.to.toLowerCase() === spec.to.toLowerCase()
    );

    let tone: FlowTone = 'nominal';
    if (backendEdge) {
      const es = (backendEdge.status || '').toUpperCase();
      if (es === 'CRITICAL') tone = 'critical';
      else if (es === 'DEGRADED' || es === 'WARNING' || es === 'ACTIVE') tone = primaryTone === 'critical' ? 'critical' : 'warning';
    }

    if (src && dst) {
      if (src.tone === 'critical' && dst.tone === 'critical') {
        tone = 'critical';
      } else if (
        (src.tone !== 'nominal' && dst.tone !== 'nominal') ||
        (liveIncident && spec.from === 'ast-guardrail' && spec.to === 'telegram-notifier')
      ) {
        tone = tone === 'critical' ? 'critical' : 'warning';
      }
    }

    return {
      id: `${spec.from}->${spec.to}`,
      from: spec.from,
      to: spec.to,
      tone: isOffline ? 'unknown' : tone,
      p99_ms: backendEdge?.p99_ms ?? backendEdge?.latency_ms ?? 0,
    };
  });

  const targetServiceDisplay = isDbTarget
    ? 'postgresql'
    : isEdgeTarget
    ? 'api-gateway'
    : activeIncident?.service || 'service';

  const activePathCount = !isOffline && liveIncident ? (isDestructiveOrPending ? 2 : 1) : !isOffline && hasBackendDegraded ? 1 : 0;

  const summary =
    summaryOverride ||
    (isOffline
      ? `Live topology unavailable — ${topology?.error || 'database unreachable'}`
      : liveIncident
      ? `${activePathCount} active ${activePathCount === 1 ? 'path reaches' : 'paths reach'} ${targetServiceDisplay}`
      : hasBackendDegraded
      ? '1 degraded path under automated watch'
      : 'Workflow topology synchronized (0 active incidents)');

  const summaryTone: 'crit' | 'warn' | 'ok' | 'neutral' = isOffline
    ? 'neutral'
    : resolvedNodes.some((n) => n.tone === 'critical')
    ? 'crit'
    : resolvedNodes.some((n) => n.tone === 'warning')
    ? 'warn'
    : 'ok';

  const defaultFocusId = !isOffline && liveIncident
    ? isDbTarget
      ? 'supabase-db'
      : isEdgeTarget
      ? 'api-gateway'
      : 'rag-ai-agent'
    : resolvedNodes.find((n) => n.tone === 'critical' || n.tone === 'warning')?.id || 'rag-ai-agent';

  return {
    nodes: resolvedNodes,
    edges: resolvedEdges,
    summary,
    summaryTone,
    defaultFocusId,
    activePathCount,
    isOffline,
  };
}

function renderNodeIcon(iconKey: ResolvedFlowNode['iconKey'], className: string) {
  switch (iconKey) {
    case 'globe':
      return <Globe className={className} />;
    case 'scan':
      return <ScanSearch className={className} />;
    case 'shield':
      return <Shield className={className} />;
    case 'network':
      return <Network className={className} />;
    case 'radio':
      return <Radio className={className} />;
    case 'sparkles':
      return <Sparkles className={className} />;
    case 'layers':
      return <Layers className={className} />;
    case 'server':
      return <Server className={className} />;
    case 'flame':
      return <Flame className={className} />;
    case 'guard':
      return <ShieldAlert className={className} />;
    case 'send':
      return <Send className={className} />;
    case 'database':
      return <Database className={className} />;
  }
}

const BADGE_TINT_STYLES: Record<BadgeTint, React.CSSProperties> = {
  rose: {
    backgroundColor: 'var(--status-crit-bg)',
    color: 'var(--status-crit)',
    borderColor: 'var(--status-crit-border)',
  },
  peach: {
    backgroundColor: 'var(--status-warn-bg)',
    color: 'var(--status-warn)',
    borderColor: 'var(--status-warn-border)',
  },
  lavender: {
    backgroundColor: 'var(--status-info-bg)',
    color: 'var(--status-info)',
    borderColor: 'var(--status-info-border)',
  },
  neutral: {
    backgroundColor: 'var(--bg-subtle)',
    color: 'var(--ink-muted)',
    borderColor: 'var(--border-subtle)',
  },
};

interface FlowGraphCanvasProps extends AgenticFlowGraphProps {
  isModal?: boolean;
  onToggleModal?: () => void;
  selectedId: string;
  onSelectId: (id: string) => void;
}

const FlowGraphCanvas: React.FC<FlowGraphCanvasProps> = ({
  topology,
  activeIncident,
  compact = false,
  nodesOverride,
  edgesOverride,
  summaryOverride,
  onNodeSelect,
  isModal = false,
  onToggleModal,
  selectedId,
  onSelectId,
}) => {
  const model = useMemo(
    () =>
      buildAgenticFlowModel({
        topology,
        activeIncident,
        nodesOverride,
        edgesOverride,
        summaryOverride,
      }),
    [topology, activeIncident, nodesOverride, edgesOverride, summaryOverride]
  );

  const stageRef = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState<number>(840);
  const [zoomed, setZoomed] = useState<boolean>(false);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setStageWidth(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isModal, compact]);

  const effectiveCompact = compact && !isModal;
  const stageHeight = isModal ? 364 : effectiveCompact ? 232 : 296;
  const headerTop = isModal ? 18 : effectiveCompact ? 10 : 14;
  const nodeH = isModal ? 46 : effectiveCompact ? 38 : 44;
  const rowTops: [number, number, number] = isModal
    ? [68, 168, 268]
    : effectiveCompact
    ? [44, 106, 168]
    : [56, 136, 216];

  const padX = stageWidth < 740 ? 18 : 26;
  const nodeW = Math.min(168, Math.max(128, Math.floor((stageWidth - padX * 2) * 0.205)));
  const gapX = Math.max(34, (stageWidth - padX * 2 - nodeW * 4) / 3);

  const colLeft = (col: number) => Math.round(padX + col * (nodeW + gapX));

  const coordsById = useMemo(() => {
    const map = new Map<
      string,
      { left: number; top: number; right: number; centerX: number; centerY: number }
    >();
    for (const node of model.nodes) {
      const left = colLeft(node.col);
      const top = rowTops[node.row];
      map.set(node.id, {
        left,
        top,
        right: left + nodeW,
        centerX: left + nodeW / 2,
        centerY: top + nodeH / 2,
      });
    }
    return map;
  }, [model.nodes, stageWidth, nodeW, gapX, nodeH, rowTops[0], rowTops[1], rowTops[2]]);

  const activeNode =
    model.nodes.find((n) => n.id === selectedId) ||
    model.nodes.find((n) => n.id === model.defaultFocusId) ||
    model.nodes[0];

  const activeCoords = activeNode ? coordsById.get(activeNode.id) : undefined;

  // Sort edges so unknown/nominal render underneath warning, and critical renders on top
  const sortedEdges = useMemo(() => {
    const rank: Record<FlowTone, number> = { unknown: 0, nominal: 1, warning: 2, critical: 3 };
    return [...model.edges].sort((a, b) => rank[a.tone] - rank[b.tone]);
  }, [model.edges]);

  const handleNodeClick = (id: string) => {
    onSelectId(id);
    onNodeSelect?.(id);
  };

  const handleZoomOrReset = () => {
    if (zoomed || selectedId !== model.defaultFocusId) {
      setZoomed(false);
      onSelectId(model.defaultFocusId);
      onNodeSelect?.(model.defaultFocusId);
    } else {
      setZoomed(true);
    }
  };

  const summarySwatchColor =
    model.summaryTone === 'crit'
      ? 'var(--status-crit)'
      : model.summaryTone === 'warn'
      ? 'var(--status-warn)'
      : model.summaryTone === 'neutral'
      ? 'var(--ink-muted)'
      : 'var(--status-ok)';

  return (
    <div className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 sm:p-4">
      {/* Top header bar inside frame */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div className="flex items-center gap-2">
          <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-[var(--ink-primary)]">
            Agentic flow graph
          </h2>
        </div>

        <div className="flex items-center gap-3.5 text-[12.5px] text-[var(--ink-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-[9px] h-[9px] rounded-[2.5px] shrink-0"
              style={{ backgroundColor: 'var(--status-crit)' }}
              aria-hidden="true"
            />
            <span>Critical</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-[9px] h-[9px] rounded-[2.5px] shrink-0"
              style={{ backgroundColor: 'var(--status-warn)' }}
              aria-hidden="true"
            />
            <span>Warning</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-[9px] h-[9px] rounded-[2.5px] shrink-0"
              style={{ backgroundColor: 'var(--border-strong)' }}
              aria-hidden="true"
            />
            <span>Nominal</span>
          </span>
        </div>
      </div>

      {/* Dotted canvas area */}
      <div className="ward-dot-grid rounded-[12px] border border-[var(--border-row)] bg-[var(--bg-canvas)]/55 relative overflow-hidden">
        <div className="overflow-x-auto">
          <div
            ref={stageRef}
            className="min-w-[680px] w-full relative select-none transition-transform duration-200"
            style={{
              height: stageHeight,
              transform: zoomed ? 'scale(1.045)' : 'scale(1)',
              transformOrigin: 'center center',
            }}
          >
            {/* 4 Clean Column Headers */}
            {COLUMN_HEADERS.map((colLabel, idx) => (
              <div
                key={colLabel}
                className="absolute text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--ink-muted)] pointer-events-none"
                style={{
                  left: colLeft(idx),
                  top: headerTop,
                  width: nodeW,
                }}
              >
                {colLabel}
              </div>
            ))}

            {/* Layer 1: Curved Cubic Bezier SVG Connectors */}
            <svg
              width={stageWidth}
              height={stageHeight}
              viewBox={`0 0 ${stageWidth} ${stageHeight}`}
              className="absolute inset-0 pointer-events-none z-10"
              aria-hidden="true"
            >
              {sortedEdges.map((edge) => {
                const src = coordsById.get(edge.from);
                const dst = coordsById.get(edge.to);
                if (!src || !dst) return null;

                const x1 = src.right;
                const y1 = src.centerY;
                const x2 = dst.left;
                const y2 = dst.centerY;
                const dx = Math.max(32, (x2 - x1) * 0.52);
                const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

                const stroke =
                  edge.tone === 'critical'
                    ? 'var(--status-crit)'
                    : edge.tone === 'warning'
                    ? 'var(--status-warn)'
                    : 'var(--border-strong)';
                const strokeWidth = edge.tone === 'critical' ? 2 : edge.tone === 'warning' ? 1.75 : 1.25;
                const strokeOpacity = edge.tone === 'nominal' ? 0.72 : 1;

                return (
                  <path
                    key={edge.id}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={strokeWidth}
                    strokeOpacity={strokeOpacity}
                    strokeLinecap="round"
                  />
                );
              })}
            </svg>

            {/* Layer 2: Accessible Swimlane Node Buttons */}
            {model.nodes.map((node) => {
              const pos = coordsById.get(node.id);
              if (!pos) return null;
              const isSelected = activeNode?.id === node.id;

              const borderColor =
                node.tone === 'critical'
                  ? 'var(--status-crit-border)'
                  : node.tone === 'warning'
                  ? 'var(--status-warn-border)'
                  : isSelected
                  ? 'var(--border-strong)'
                  : 'var(--border-subtle)';

              const iconColor =
                node.tone === 'critical'
                  ? 'var(--status-crit)'
                  : node.tone === 'warning'
                  ? 'var(--status-warn)'
                  : 'var(--ink-secondary)';

              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => handleNodeClick(node.id)}
                  aria-pressed={isSelected}
                  aria-label={`${node.label} (${node.status})`}
                  className="ward-press absolute z-20 rounded-[10px] bg-[var(--bg-surface)] px-2.5 flex items-center justify-between gap-1.5 text-left cursor-pointer"
                  style={{
                    left: pos.left,
                    top: pos.top,
                    width: nodeW,
                    height: nodeH,
                    border: `1px solid ${borderColor}`,
                    boxShadow: isSelected
                      ? '0 0 0 2px var(--bg-canvas), 0 0 0 3.5px var(--border-strong)'
                      : 'var(--shadow-pill)',
                  }}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <span
                      className="shrink-0 inline-flex items-center justify-center"
                      style={{ color: iconColor }}
                      aria-hidden="true"
                    >
                      {renderNodeIcon(node.iconKey, 'w-[15px] h-[15px]')}
                    </span>
                    <span className="text-[13.5px] font-medium text-[var(--ink-primary)] whitespace-nowrap leading-none">
                      {node.label}
                    </span>
                  </span>

                  {/* Terminal SERVICE node subtle crown/shield emblem */}
                  {node.terminalBadge && (
                    <span
                      className="w-[18px] h-[18px] rounded-[5px] bg-[var(--bg-subtle)] text-[var(--ink-muted)] inline-flex items-center justify-center shrink-0"
                      title={node.terminalBadge === 'crown' ? 'Primary service target' : 'Protected state store'}
                      aria-hidden="true"
                    >
                      {node.terminalBadge === 'crown' ? (
                        <Crown className="w-[11px] h-[11px]" />
                      ) : (
                        <Shield className="w-[11px] h-[11px]" />
                      )}
                    </span>
                  )}

                  {/* Top-right 22px circular count badge (only shown when live incident count > 0) */}
                  {node.badgeCount > 0 && (
                    <span
                      className="absolute -top-2.5 -right-2 w-[22px] h-[22px] rounded-full border text-[12px] font-medium font-mono tabular-nums inline-flex items-center justify-center pointer-events-none"
                      style={BADGE_TINT_STYLES[node.badgeTint]}
                      aria-hidden="true"
                    >
                      {node.badgeCount}
                    </span>
                  )}
                </button>
              );
            })}

            {/* Layer 3: Hollow-Surface Colored Ring Port Dots (o—o) on Active Critical/Warning Edges */}
            <svg
              width={stageWidth}
              height={stageHeight}
              viewBox={`0 0 ${stageWidth} ${stageHeight}`}
              className="absolute inset-0 pointer-events-none z-30"
              aria-hidden="true"
            >
              {sortedEdges
                .filter((e) => e.tone === 'critical' || e.tone === 'warning')
                .map((edge) => {
                  const src = coordsById.get(edge.from);
                  const dst = coordsById.get(edge.to);
                  if (!src || !dst) return null;
                  const ringStroke =
                    edge.tone === 'critical' ? 'var(--status-crit)' : 'var(--status-warn)';

                  return (
                    <g key={`ports-${edge.id}`}>
                      <circle
                        cx={src.right}
                        cy={src.centerY}
                        r={4}
                        fill="var(--bg-surface)"
                        stroke={ringStroke}
                        strokeWidth={2}
                      />
                      <circle
                        cx={dst.left}
                        cy={dst.centerY}
                        r={4}
                        fill="var(--bg-surface)"
                        stroke={ringStroke}
                        strokeWidth={2}
                      />
                    </g>
                  );
                })}
            </svg>

            {/* Layer 4: Floating Dark Obsidian Tooltip Pill above Selected/Critical Node */}
            {activeNode && activeCoords && (
              <div
                className="absolute z-40 pointer-events-none -translate-x-1/2 flex flex-col items-center"
                style={{
                  left: Math.min(
                    stageWidth - 84,
                    Math.max(84, activeCoords.centerX)
                  ),
                  top: Math.max(4, activeCoords.top - 33),
                }}
              >
                <div
                  className="h-[25px] px-2.5 rounded-[7px] bg-[var(--ink-primary)] text-[var(--ink-inverse)] text-[12px] font-mono font-medium tabular-nums inline-flex items-center whitespace-nowrap"
                  style={{ boxShadow: 'var(--shadow-pill)' }}
                >
                  {activeNode.tooltipText}
                </div>
                <span
                  className="w-0 h-0 border-x-[5px] border-x-transparent border-t-[5px] border-t-[var(--ink-primary)]"
                  aria-hidden="true"
                />
              </div>
            )}
          </div>
        </div>

        {/* Bottom bar inside dotted canvas */}
        <div className="px-3.5 py-2.5 border-t border-[var(--border-row)] bg-[var(--bg-surface)]/85 flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 min-w-0">
            <span
              className="w-[9px] h-[9px] rounded-[2.5px] shrink-0"
              style={{ backgroundColor: summarySwatchColor }}
              aria-hidden="true"
            />
            <span className="text-[13px] font-medium text-[var(--ink-primary)] truncate">
              {model.summary}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleZoomOrReset}
              aria-label={zoomed ? 'Reset graph zoom and focus' : 'Zoom flow graph'}
              title={zoomed || selectedId !== model.defaultFocusId ? 'Reset view' : 'Zoom graph'}
              className="ward-press w-[32px] h-[32px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center justify-center cursor-pointer"
            >
              {zoomed || selectedId !== model.defaultFocusId ? (
                <RotateCcw className="w-[14px] h-[14px]" />
              ) : (
                <ZoomIn className="w-[14px] h-[14px]" />
              )}
            </button>

            {onToggleModal && (
              <button
                type="button"
                onClick={onToggleModal}
                aria-label={isModal ? 'Exit fullscreen flow graph' : 'Expand flow graph fullscreen'}
                title={isModal ? 'Close fullscreen' : 'Expand fullscreen'}
                className="ward-press w-[32px] h-[32px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center justify-center cursor-pointer"
              >
                {isModal ? (
                  <Minimize2 className="w-[14px] h-[14px]" />
                ) : (
                  <Maximize2 className="w-[14px] h-[14px]" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const AgenticFlowGraph: React.FC<AgenticFlowGraphProps> = (props) => {
  const initialModel = useMemo(
    () =>
      buildAgenticFlowModel({
        topology: props.topology,
        activeIncident: props.activeIncident,
        nodesOverride: props.nodesOverride,
        edgesOverride: props.edgesOverride,
        summaryOverride: props.summaryOverride,
      }),
    [
      props.topology,
      props.activeIncident,
      props.nodesOverride,
      props.edgesOverride,
      props.summaryOverride,
    ]
  );

  const [selectedId, setSelectedId] = useState<string>(initialModel.defaultFocusId);
  const [fullscreenOpen, setFullscreenOpen] = useState<boolean>(false);

  useEffect(() => {
    setSelectedId(initialModel.defaultFocusId);
  }, [initialModel.defaultFocusId]);

  useEffect(() => {
    if (!fullscreenOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreenOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenOpen]);

  return (
    <>
      <FlowGraphCanvas
        {...props}
        selectedId={selectedId}
        onSelectId={setSelectedId}
        onToggleModal={() => setFullscreenOpen(true)}
      />

      {fullscreenOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Agentic flow graph fullscreen view"
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4 sm:p-8"
          onClick={() => setFullscreenOpen(false)}
        >
          <div
            className="w-full max-w-[1120px]"
            onClick={(e) => e.stopPropagation()}
            style={{ boxShadow: 'var(--shadow-popover)' }}
          >
            <FlowGraphCanvas
              {...props}
              compact={false}
              isModal
              selectedId={selectedId}
              onSelectId={setSelectedId}
              onToggleModal={() => setFullscreenOpen(false)}
            />
          </div>
        </div>
      )}
    </>
  );
};

export default AgenticFlowGraph;
