import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ChevronRight,
  Flame,
  Radio,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { ApiService } from '../services/api';
import { useWard } from '../context/WardContext';
import { TelemetryAlertItem } from '../types';
import {
  Button,
  ConfirmModal,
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

type AlertTab = 'all' | 'firing' | 'resolved' | 'escalated';

function classifyAlertBucket(status?: string): Exclude<AlertTab, 'all'> {
  const s = (status || '').toUpperCase();
  if (['RESOLVED', 'CLOSED'].includes(s)) return 'resolved';
  if (['ESCALATED', 'REJECTED'].includes(s)) return 'escalated';
  return 'firing';
}

function formatAge(alert: TelemetryAlertItem): string {
  if (alert.timeAgo && alert.timeAgo.trim()) return alert.timeAgo;
  const iso = alert.created_at || alert.createdAt;
  if (!iso) return 'Live';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

function formatStatusLabel(raw?: string): string {
  const s = (raw || 'FIRING').replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const AlertsPage: React.FC = () => {
  const navigate = useNavigate();
  const { alerts, isLoading, refreshAlerts, refreshAll, pushToast } = useWard();

  const [tab, setTab] = useState<AlertTab>('all');
  const [query, setQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [isClearing, setIsClearing] = useState(false);

  const counts = useMemo(() => {
    const c = { all: alerts.length, firing: 0, resolved: 0, escalated: 0 };
    for (const a of alerts) {
      c[classifyAlertBucket(a.status)] += 1;
    }
    return c;
  }, [alerts]);

  const tabs: TabOption<AlertTab>[] = [
    { value: 'all', label: 'All', count: counts.all },
    { value: 'firing', label: 'Firing', count: counts.firing },
    { value: 'resolved', label: 'Resolved', count: counts.resolved },
    { value: 'escalated', label: 'Escalated', count: counts.escalated },
  ];

  const filteredAlerts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return alerts.filter((a) => {
      if (tab !== 'all' && classifyAlertBucket(a.status) !== tab) return false;
      if (severityFilter !== 'ALL' && (a.severity || '').toUpperCase() !== severityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (a.title || '').toLowerCase().includes(q) ||
        (a.service || '').toLowerCase().includes(q) ||
        (a.metric || '').toLowerCase().includes(q) ||
        (a.source || '').toLowerCase().includes(q)
      );
    });
  }, [alerts, tab, severityFilter, query]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await refreshAlerts();
    setIsRefreshing(false);
  };

  const handleClearAll = async () => {
    setIsClearing(true);
    setConfirmClearOpen(false);
    try {
      const res = await ApiService.clearAlerts();
      pushToast({
        title: 'Alert stream cleared',
        description: `${res.deleted_count ?? alerts.length} telemetry events removed.`,
        tone: 'ok',
      });
      await Promise.all([refreshAlerts(), refreshAll()]);
    } catch (err) {
      pushToast({
        title: 'Clear failed',
        description: err instanceof Error ? err.message : 'Backend unreachable.',
        tone: 'warn',
      });
    } finally {
      setIsClearing(false);
    }
  };

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        title="Telemetry Alerts"
        subtitle={`${counts.all} events · ${counts.firing} firing · ${counts.resolved} resolved`}
        actions={
          <>
            <Button variant="secondary" disabled={isRefreshing} onClick={handleRefresh}>
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </Button>
            <Button
              variant="danger"
              disabled={alerts.length === 0 || isClearing}
              onClick={() => setConfirmClearOpen(true)}
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear all</span>
            </Button>
          </>
        }
      />

      {/* Toolbar Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
        <SegmentedTabs
          tabs={tabs}
          value={tab}
          onChange={setTab}
          ariaLabel="Filter telemetry alerts"
        />

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative w-full sm:w-[220px]">
            <Search
              className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter alerts, service, metric…"
              aria-label="Search telemetry alerts"
              className="w-full h-[32px] pl-8 pr-2.5 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
            />
          </div>

          <label htmlFor="ward-alert-severity" className="sr-only">
            Filter alerts by severity
          </label>
          <select
            id="ward-alert-severity"
            aria-label="Filter alerts by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="h-[32px] px-2.5 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[13px] text-[var(--ink-primary)] cursor-pointer"
          >
            <option value="ALL">All severities</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </select>
        </div>
      </div>

      {/* Flush Hairline Table */}
      <div className="flex-1 bg-[var(--bg-surface)]">
        {isLoading && alerts.length === 0 ? (
          <div className="divide-y divide-[var(--border-row)]">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="h-[52px] px-5 flex items-center gap-4">
                <SkeletonBlock className="w-8 h-8 rounded-[8px] shrink-0" />
                <SkeletonBlock className="h-4 w-56" />
                <SkeletonBlock className="h-4 w-28 ml-auto" />
              </div>
            ))}
          </div>
        ) : filteredAlerts.length === 0 ? (
          <EmptyState
            icon={<Radio className="w-5 h-5" />}
            title={alerts.length === 0 ? 'Alert stream is quiet' : 'No matching alerts'}
            description={
              alerts.length === 0
                ? 'Prometheus, Envoy, and webhook streams are nominal. Trigger a fault in Chaos Lab to test ingestion.'
                : 'Reset your active filters to view the full alert stream.'
            }
            action={
              <div className="flex items-center gap-2 justify-center">
                {alerts.length > 0 && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setTab('all');
                      setSeverityFilter('ALL');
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
                  <th className="pl-5 pr-3 font-medium">Alert</th>
                  <th className="px-3 font-medium">Service</th>
                  <th className="px-3 font-medium">Severity</th>
                  <th className="px-3 font-medium">Metric</th>
                  <th className="px-3 font-medium">Status</th>
                  <th className="px-3 font-medium text-right">Age</th>
                  <th className="pl-2 pr-5 w-9" aria-label="Linked incident" />
                </tr>
              </thead>
              <tbody>
                {filteredAlerts.map((alert) => {
                  const linkedId = alert.incident_id || alert.incidentId;
                  return (
                    <tr
                      key={alert.id}
                      tabIndex={linkedId ? 0 : undefined}
                      role={linkedId ? 'link' : undefined}
                      onClick={() => {
                        if (linkedId) navigate(`/incidents/${encodeURIComponent(linkedId)}`);
                      }}
                      onKeyDown={(e) => {
                        if (linkedId && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          navigate(`/incidents/${encodeURIComponent(linkedId)}`);
                        }
                      }}
                      className={`group h-[52px] border-b border-[var(--border-row)] transition-colors ${
                        linkedId ? 'hover:bg-[var(--bg-canvas)] cursor-pointer' : ''
                      }`}
                    >
                      <td className="pl-5 pr-3 max-w-[340px]">
                        <div className="flex items-center gap-3 min-w-0">
                          <IconTile>
                            <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                          </IconTile>
                          <div className="min-w-0">
                            <div className="text-[13.5px] font-medium text-[var(--ink-primary)] truncate">
                              {alert.title}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 whitespace-nowrap">
                        <span className="text-[12.5px] font-mono text-[var(--ink-secondary)]">
                          {alert.service || 'cluster'}
                        </span>
                      </td>
                      <td className="px-3 whitespace-nowrap">
                        <StatusPill tone={severityToTone(alert.severity)}>
                          {(alert.severity || 'LOW').toUpperCase()}
                        </StatusPill>
                      </td>
                      <td className="px-3 max-w-[220px]">
                        <span className="text-[12.5px] font-mono tabular-nums text-[var(--ink-secondary)] truncate block">
                          {alert.metric || 'threshold breach'}
                        </span>
                      </td>
                      <td className="px-3 whitespace-nowrap">
                        <StatusPill tone={statusToTone(alert.status)}>
                          {formatStatusLabel(alert.status)}
                        </StatusPill>
                      </td>
                      <td className="px-3 whitespace-nowrap text-right">
                        <span className="text-[13px] tabular-nums text-[var(--ink-muted)]">
                          {formatAge(alert)}
                        </span>
                      </td>
                      <td className="pl-2 pr-5 text-right">
                        {linkedId && (
                          <ChevronRight
                            className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink-primary)] inline-block transition-transform group-hover:translate-x-0.5"
                            aria-hidden="true"
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal
        open={confirmClearOpen}
        title="Clear all telemetry alerts?"
        description="This removes all current alert events from the live stream."
        confirmLabel="Clear alerts"
        confirmVariant="danger"
        onConfirm={handleClearAll}
        onCancel={() => setConfirmClearOpen(false)}
      />
    </div>
  );
};

export default AlertsPage;
