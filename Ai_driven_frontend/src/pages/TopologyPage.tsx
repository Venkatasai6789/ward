import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Flame,
  GitBranch,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import {
  AgenticFlowGraph,
  buildAgenticFlowModel,
} from '../components/flow/AgenticFlowGraph';
import {
  Button,
  IconTile,
  PageHeader,
  StatusPill,
  statusToTone,
} from '../components/ward/ui';
import { useWard } from '../context/WardContext';

export const TopologyPage: React.FC = () => {
  const navigate = useNavigate();
  const { topology, activeIncident, incidents, refreshAll, pushToast } = useWard();
  const [refreshing, setRefreshing] = useState(false);

  const flowModel = useMemo(
    () => buildAgenticFlowModel({ topology, activeIncident }),
    [topology, activeIncident]
  );

  const [selectedNodeId, setSelectedNodeId] = useState<string>(flowModel.defaultFocusId);

  useEffect(() => {
    if (!flowModel.nodes.some((n) => n.id === selectedNodeId)) {
      setSelectedNodeId(flowModel.defaultFocusId);
    }
  }, [flowModel.defaultFocusId, flowModel.nodes, selectedNodeId]);

  const selectedNode =
    flowModel.nodes.find((n) => n.id === selectedNodeId) || flowModel.nodes[0];

  const connectedEdges = useMemo(
    () =>
      flowModel.edges.filter(
        (e) => e.from === selectedNode?.id || e.to === selectedNode?.id
      ),
    [flowModel.edges, selectedNode?.id]
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAll();
      pushToast({
        title: 'Topology synchronized',
        description: `${flowModel.nodes.length} agentic flow nodes updated.`,
        tone: 'ok',
      });
    } finally {
      setRefreshing(false);
    }
  };

  const liveIncidentId =
    selectedNode?.active_incident_id ||
    (activeIncident &&
    !['CLOSED', 'RESOLVED', 'NOMINAL'].includes((activeIncident.status || '').toUpperCase())
      ? activeIncident.incidentId
      : incidents[0]?.id || null);

  const columnStageLabel =
    selectedNode?.col === 0
      ? 'Entry'
      : selectedNode?.col === 1
      ? 'Agent'
      : selectedNode?.col === 2
      ? 'Tool'
      : 'Service';

  const subtitleText = flowModel.isOffline
    ? `${flowModel.nodes.length} architecture stages · live DB feed unavailable`
    : `${flowModel.nodes.length} nodes · ${
        flowModel.activePathCount > 0
          ? `${flowModel.activePathCount} active incident path`
          : '0 active incident paths'
      }`;

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        title="Flow & Topology"
        subtitle={subtitleText}
        actions={
          <>
            <Button variant="secondary" onClick={handleRefresh} disabled={refreshing}>
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </Button>
            <Button variant="primary" onClick={() => navigate('/chaos')}>
              <Flame className="w-3.5 h-3.5" />
              <span>Simulate fault</span>
            </Button>
          </>
        }
      />

      {/* Full-width AgenticFlowGraph inside clean padded canvas */}
      <section className="px-5 py-5">
        <AgenticFlowGraph
          topology={topology}
          activeIncident={activeIncident}
          onNodeSelect={setSelectedNodeId}
        />
      </section>

      {/* Flush 1px hairline 2-column node inspector (Veriq style, no cards-inside-cards) */}
      {selectedNode && (
        <section
          aria-label="Selected node telemetry inspector"
          className="border-t border-[var(--border-subtle)] grid grid-cols-1 lg:grid-cols-12 flex-1"
        >
          {/* Left Column: Selected Node Telemetry */}
          <div className="lg:col-span-7 px-5 py-5 lg:border-r border-[var(--border-subtle)]">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-row)]">
              <div className="flex items-center gap-3 min-w-0">
                <IconTile>
                  <GitBranch className="w-4 h-4" />
                </IconTile>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[15px] font-semibold text-[var(--ink-primary)] truncate">
                      {selectedNode.name}
                    </h2>
                    <span className="px-1.5 py-0.5 rounded-[5px] bg-[var(--bg-subtle)] text-[12px] font-mono text-[var(--ink-muted)]">
                      {columnStageLabel}
                    </span>
                  </div>
                  <p className="text-[12.5px] font-mono text-[var(--ink-muted)] mt-0.5 truncate">
                    {selectedNode.id}
                  </p>
                </div>
              </div>

              <StatusPill tone={statusToTone(selectedNode.status)}>
                {selectedNode.status || 'NOMINAL'}
              </StatusPill>
            </div>

            <dl className="divide-y divide-[var(--border-row)]">
              <div className="py-3 flex items-center justify-between gap-4">
                <dt className="text-[13px] text-[var(--ink-muted)]">Status</dt>
                <dd className="text-[13.5px] font-medium text-[var(--ink-primary)]">
                  {selectedNode.status || 'NOMINAL'}
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-4">
                <dt className="text-[13px] text-[var(--ink-muted)]">Latency</dt>
                <dd className="text-[13.5px] font-mono tabular-nums text-[var(--ink-primary)]">
                  {typeof selectedNode.latency_ms === 'number'
                    ? `${selectedNode.latency_ms} ms`
                    : '—'}
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-4">
                <dt className="text-[13px] text-[var(--ink-muted)]">Throughput</dt>
                <dd className="text-[13.5px] font-mono tabular-nums text-[var(--ink-primary)]">
                  {selectedNode.throughput || '—'}
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-4">
                <dt className="text-[13px] text-[var(--ink-muted)]">Error rate</dt>
                <dd className="text-[13.5px] font-mono tabular-nums text-[var(--ink-primary)]">
                  {selectedNode.errorRate || '—'}
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-4">
                <dt className="text-[13px] text-[var(--ink-muted)]">Protocol</dt>
                <dd className="text-[13.5px] font-mono text-[var(--ink-secondary)]">
                  {selectedNode.protocol || 'HTTP / JSON'}
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-4">
                <dt className="text-[13px] text-[var(--ink-muted)]">Role</dt>
                <dd className="text-[13.5px] text-[var(--ink-secondary)] text-right">
                  {selectedNode.role || 'Pipeline Stage'}
                </dd>
              </div>
            </dl>
          </div>

          {/* Right Column: Connected Hops & Linked Actions */}
          <div className="lg:col-span-5 px-5 py-5 border-t lg:border-t-0 border-[var(--border-subtle)] flex flex-col justify-between gap-5">
            <div>
              <div className="flex items-center justify-between pb-3 border-b border-[var(--border-row)]">
                <span className="text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--ink-muted)]">
                  Connected hops
                </span>
                <span className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)]">
                  {connectedEdges.length} links
                </span>
              </div>

              <div className="divide-y divide-[var(--border-row)]">
                {connectedEdges.map((edge) => {
                  const isOutbound = edge.from === selectedNode.id;
                  const peerId = isOutbound ? edge.to : edge.from;
                  const peer = flowModel.nodes.find((n) => n.id === peerId);
                  const dotColor =
                    edge.tone === 'critical'
                      ? 'var(--status-crit)'
                      : edge.tone === 'warning'
                      ? 'var(--status-warn)'
                      : 'var(--border-strong)';

                  return (
                    <button
                      key={edge.id}
                      type="button"
                      onClick={() => setSelectedNodeId(peerId)}
                      className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-subtle)]/50 px-1.5 -mx-1.5 rounded-[7px] cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: dotColor }}
                          aria-hidden="true"
                        />
                        <span className="text-[12px] font-mono text-[var(--ink-muted)] shrink-0">
                          {isOutbound ? 'out →' : '← in'}
                        </span>
                        <span className="text-[13.5px] font-medium text-[var(--ink-primary)] truncate">
                          {peer?.label || peerId}
                        </span>
                      </span>
                      <span className="text-[12.5px] font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
                        {edge.p99_ms > 0 ? `${edge.p99_ms}ms` : '—'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-4 border-t border-[var(--border-row)]">
              <div className="text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--ink-muted)] mb-3">
                Linked actions
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  onClick={() =>
                    navigate(liveIncidentId ? `/incidents/${liveIncidentId}` : '/incidents')
                  }
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Open incident</span>
                </Button>

                <Button variant="secondary" onClick={() => navigate('/runbooks')}>
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Search runbooks</span>
                </Button>

                <Button
                  variant="primary"
                  onClick={() =>
                    navigate(
                      `/?q=${encodeURIComponent(
                        `Inspect ${selectedNode.label} (${selectedNode.id}) latency and active incident paths`
                      )}`
                    )
                  }
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Ask Agent</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Button>
              </div>

              {selectedNode.active_incident_id && (
                <div className="mt-3 inline-flex items-center gap-1.5 text-[12.5px] text-[var(--ink-muted)]">
                  <Activity className="w-3.5 h-3.5 text-[var(--status-crit)]" />
                  <span>Active correlation:</span>
                  <span className="font-mono text-[var(--ink-primary)]">
                    {selectedNode.active_incident_id.slice(0, 18)}
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
};

export default TopologyPage;
