import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  ChevronRight,
  Flame,
  Search,
  Sparkles,
} from 'lucide-react';
import { useWard } from '../context/WardContext';
import { IncidentListItem } from '../types';
import {
  Button,
  EmptyState,
  IconTile,
  PageHeader,
  SegmentedTabs,
  SkeletonBlock,
  StatusPill,
  TabOption,
  severityToTone,
  statusToTone,
} from '../components/ward/ui';
import { SlaGauge } from '../components/charts/SlaGauge';
import { IncidentTrendChart, TrendPoint } from '../components/charts/IncidentTrendChart';

type RangeKey = '1h' | '24h' | '7d';
type StatusTab = 'all' | 'open' | 'mitigating' | 'resolved';

const RANGE_TABS: TabOption<RangeKey>[] = [
  { value: '1h', label: '1h' },
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
];

function classifyOverviewBucket(status?: string): Exclude<StatusTab, 'all'> {
  const s = (status || '').toUpperCase();
  if (['RESOLVED', 'CLOSED', 'NOMINAL', 'VERIFIED'].includes(s)) return 'resolved';
  if (['MITIGATING', 'INVESTIGATING', 'TRIAGING', 'RESOLVING', 'IN_FLIGHT'].includes(s)) {
    return 'mitigating';
  }
  return 'open';
}

function formatShortId(id: string): string {
  if (!id) return '—';
  if (id.startsWith('INC-')) return id.slice(0, 16);
  return id.length > 10 ? id.slice(0, 8) : id;
}

function formatTimestamp(iso?: string): string {
  if (!iso) return 'Live';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(parsed).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatStatusLabel(raw?: string): string {
  const s = (raw || 'OPEN').replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const OverviewPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    overview,
    sloMetrics,
    sloRange,
    setSloRange,
    incidents,
    activeIncident,
    isLoading,
    backendStatus,
    apiError,
  } = useWard();

  const [statusTab, setStatusTab] = useState<StatusTab>('all');
  const [query, setQuery] = useState('');

  // Merge activeIncident if backend incidents table hasn't returned it yet
  const mergedIncidents = useMemo<IncidentListItem[]>(() => {
    const list = [...incidents];
    if (
      activeIncident &&
      !list.some((i) => i.id === activeIncident.incidentId)
    ) {
      list.unshift({
        id: activeIncident.incidentId,
        title: activeIncident.title,
        severity: activeIncident.severity,
        status: activeIncident.status || 'OPEN',
        source: activeIncident.service,
        created_at: activeIncident.timeAgo || 'Live',
      });
    }
    return list;
  }, [incidents, activeIncident]);

  const counts = useMemo(() => {
    let open = 0;
    let mitigating = 0;
    let resolved = 0;
    for (const item of mergedIncidents) {
      const bucket = classifyOverviewBucket(item.status);
      if (bucket === 'resolved') resolved += 1;
      else if (bucket === 'mitigating') mitigating += 1;
      else open += 1;
    }
    return {
      all: mergedIncidents.length,
      open,
      mitigating,
      resolved,
    };
  }, [mergedIncidents]);

  const activeUnresolvedCount =
    overview?.active_incidents?.total_unresolved ?? counts.open + counts.mitigating;

  const isOffline =
    backendStatus === 'offline' ||
    backendStatus === 'degraded' ||
    sloMetrics?.data_source === 'offline';

  const healthLabel = useMemo(() => {
    if (backendStatus === 'offline') return 'API offline';
    if (backendStatus === 'degraded' || sloMetrics?.data_source === 'offline') {
      return 'Database unreachable';
    }
    const raw = overview?.cluster_health;
    if (raw === 'CRITICAL') return 'Critical';
    if (raw === 'DEGRADED') return 'Degraded';
    if (raw === 'OPERATIONAL') return 'Operational';
    return activeUnresolvedCount > 0 ? 'Degraded' : 'Operational';
  }, [backendStatus, sloMetrics?.data_source, overview?.cluster_health, activeUnresolvedCount]);

  const mttrSeconds = sloMetrics?.mttr_avg_seconds ?? null;
  const autoResolvePct = sloMetrics?.auto_resolve_pct ?? null;
  const resolvedTotal = sloMetrics?.incidents_resolved_count ?? counts.resolved;
  const precisionPct = sloMetrics?.triage_precision_pct ?? null;

  const currentRange: RangeKey =
    sloRange === '1h' || sloRange === '7d' ? sloRange : '24h';

  const chartData: TrendPoint[] = Array.isArray(sloMetrics?.timeseries)
    ? (sloMetrics!.timeseries as TrendPoint[])
    : [];

  const statusTabs: TabOption<StatusTab>[] = [
    { value: 'all', label: 'All', count: counts.all },
    { value: 'open', label: 'Open', count: counts.open },
    { value: 'mitigating', label: 'Mitigating', count: counts.mitigating },
    { value: 'resolved', label: 'Resolved', count: counts.resolved },
  ];

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mergedIncidents
      .filter((item) => {
        if (statusTab !== 'all' && classifyOverviewBucket(item.status) !== statusTab) {
          return false;
        }
        if (!q) return true;
        return (
          (item.title || '').toLowerCase().includes(q) ||
          (item.id || '').toLowerCase().includes(q) ||
          (item.source || '').toLowerCase().includes(q) ||
          (item.severity || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 10);
  }, [mergedIncidents, statusTab, query]);

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        title="Overview"
        subtitle={`${healthLabel} · ${isOffline ? 'live DB feed offline' : `${activeUnresolvedCount} active · median MTTR ${mttrSeconds !== null ? `${mttrSeconds.toFixed(1)}s` : '—'}`}`}
        actions={
          <>
            <SegmentedTabs
              tabs={RANGE_TABS}
              value={currentRange}
              onChange={(next) => setSloRange(next)}
              ariaLabel="SLO time window"
            />
            <Button variant="primary" onClick={() => navigate('/')}>
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Ask Agent</span>
            </Button>
          </>
        }
      />

      {isOffline && apiError && (
        <div
          className="px-5 py-2 border-b border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-secondary)]"
          style={{ backgroundColor: 'var(--status-warn-bg)' }}
        >
          Live telemetry unavailable: <span className="font-mono">{apiError}</span>
        </div>
      )}

      {/* Flush Hairline-Divided Top Grid */}
      <section
        aria-label="Service reliability metrics"
        className="grid grid-cols-1 lg:grid-cols-[1fr_320px] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]"
      >
        <div className="min-w-0">
          <IncidentTrendChart
            title="MTTR vs incident volume"
            data={chartData}
            emptyMessage={
              isOffline
                ? 'PostgreSQL unreachable — connect database to stream live MTTR telemetry.'
                : `No incidents recorded in the last ${currentRange}.`
            }
          />
        </div>
        <div className="border-t lg:border-t-0 lg:border-l border-[var(--border-subtle)]">
          <SlaGauge
            title="Auto-resolve SLA"
            targetPct={95}
            valuePct={autoResolvePct}
            resolvedCount={resolvedTotal}
            mttrSeconds={mttrSeconds}
            precisionPct={precisionPct}
            isOffline={isOffline}
          />
        </div>
      </section>

      {/* Toolbar Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
        <SegmentedTabs
          tabs={statusTabs}
          value={statusTab}
          onChange={setStatusTab}
          ariaLabel="Filter recent incidents"
        />

        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative w-full sm:w-[220px]">
            <Search
              className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter incidents…"
              aria-label="Filter incidents"
              className="w-full h-[32px] pl-8 pr-2.5 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
            />
          </div>

          <Link
            to="/incidents"
            className="ward-press inline-flex items-center gap-1 text-[13px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] whitespace-nowrap"
          >
            <span>View all</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Flush Hairline Table */}
      <div className="flex-1 bg-[var(--bg-surface)]">
        {isLoading && mergedIncidents.length === 0 ? (
          <div className="divide-y divide-[var(--border-row)]">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="h-[52px] px-5 flex items-center gap-4">
                <SkeletonBlock className="w-8 h-8 rounded-[8px] shrink-0" />
                <SkeletonBlock className="h-4 w-56" />
                <SkeletonBlock className="h-4 w-24 ml-auto" />
              </div>
            ))}
          </div>
        ) : filteredRows.length === 0 ? (
          <EmptyState
            icon={<AlertTriangle className="w-5 h-5" />}
            title={mergedIncidents.length === 0 ? 'No incidents recorded' : 'No matching incidents'}
            description={
              mergedIncidents.length === 0
                ? 'Cluster telemetry is quiet. Inject a controlled fault to verify autonomous triage.'
                : 'Adjust your search or status filter to view matching incidents.'
            }
            action={
              <div className="flex items-center gap-2 justify-center">
                {mergedIncidents.length > 0 && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setStatusTab('all');
                      setQuery('');
                    }}
                  >
                    Clear filters
                  </Button>
                )}
                <Button variant="primary" onClick={() => navigate('/chaos')}>
                  <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Simulate fault</span>
                </Button>
              </div>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="h-[38px] border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] font-medium text-[var(--ink-muted)]">
                  <th className="pl-5 pr-3 font-medium">Incident</th>
                  <th className="px-3 font-medium">Source</th>
                  <th className="px-3 font-medium">Severity</th>
                  <th className="px-3 font-medium">Status</th>
                  <th className="px-3 font-medium text-right">Time</th>
                  <th className="pl-2 pr-5 w-9" aria-label="Open detail" />
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => (
                  <tr
                    key={row.id}
                    tabIndex={0}
                    role="link"
                    onClick={() => navigate(`/incidents/${encodeURIComponent(row.id)}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(`/incidents/${encodeURIComponent(row.id)}`);
                      }
                    }}
                    className="group h-[52px] border-b border-[var(--border-row)] hover:bg-[var(--bg-canvas)] transition-colors cursor-pointer"
                  >
                    <td className="pl-5 pr-3 max-w-[360px]">
                      <div className="flex items-center gap-3 min-w-0">
                        <IconTile>
                          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                        </IconTile>
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="text-[13.5px] font-medium text-[var(--ink-primary)] truncate">
                            {row.title || 'Untitled incident'}
                          </span>
                          <span className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
                            {formatShortId(row.id)}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 whitespace-nowrap">
                      <span className="text-[13px] font-mono text-[var(--ink-secondary)]">
                        {row.source || 'cluster'}
                      </span>
                    </td>
                    <td className="px-3 whitespace-nowrap">
                      <StatusPill tone={severityToTone(row.severity)}>
                        {(row.severity || 'LOW').toUpperCase()}
                      </StatusPill>
                    </td>
                    <td className="px-3 whitespace-nowrap">
                      <StatusPill tone={statusToTone(row.status)}>
                        {formatStatusLabel(row.status)}
                      </StatusPill>
                    </td>
                    <td className="px-3 whitespace-nowrap text-right">
                      <span className="text-[13px] tabular-nums text-[var(--ink-muted)]">
                        {formatTimestamp(row.created_at)}
                      </span>
                    </td>
                    <td className="pl-2 pr-5 text-right">
                      <ChevronRight
                        className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink-primary)] inline-block transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default OverviewPage;
