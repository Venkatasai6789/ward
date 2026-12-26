import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Flame,
  RotateCcw,
  Search,
} from 'lucide-react';
import { useWard } from '../context/WardContext';
import { IncidentListItem } from '../types';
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

type DirectoryTab = 'all' | 'open' | 'mitigating' | 'escalated' | 'resolved';
type SortMode = 'newest' | 'severity';

const PAGE_SIZE = 12;

const VALID_TABS: DirectoryTab[] = ['all', 'open', 'mitigating', 'escalated', 'resolved'];

const SEVERITY_RANK: Record<string, number> = {
  CRITICAL: 4,
  P1: 4,
  HIGH: 3,
  P2: 3,
  MEDIUM: 2,
  P3: 2,
  LOW: 1,
  P4: 1,
};

function classifyIncidentTab(status?: string): Exclude<DirectoryTab, 'all'> {
  const s = (status || '').toUpperCase();
  if (['RESOLVED', 'CLOSED', 'NOMINAL', 'VERIFIED'].includes(s)) return 'resolved';
  if (['ESCALATED', 'REJECTED', 'FAILED'].includes(s)) return 'escalated';
  if (['MITIGATING', 'INVESTIGATING', 'TRIAGING', 'RESOLVING', 'IN_FLIGHT'].includes(s)) {
    return 'mitigating';
  }
  return 'open';
}

function formatShortId(id: string): string {
  if (!id) return '—';
  if (id.startsWith('INC-')) return id.slice(0, 18);
  return id.length > 12 ? id.slice(0, 10) : id;
}

function formatTimestamp(iso?: string): string {
  if (!iso) return 'Live';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatStatusLabel(raw?: string): string {
  const clean = (raw || 'OPEN').replace(/_/g, ' ').toLowerCase();
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export const IncidentsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { incidents, activeIncident, isLoading, resetNominal } = useWard();

  const rawStatusParam = (searchParams.get('status') || 'all').toLowerCase() as DirectoryTab;
  const statusTab: DirectoryTab = VALID_TABS.includes(rawStatusParam) ? rawStatusParam : 'all';

  const [query, setQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [page, setPage] = useState(1);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const handleStatusChange = (next: DirectoryTab) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'all') params.delete('status');
    else params.set('status', next);
    setSearchParams(params, { replace: true });
    setPage(1);
  };

  useEffect(() => {
    setPage(1);
  }, [query, severityFilter, sortMode, statusTab]);

  const allRows = useMemo<IncidentListItem[]>(() => {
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
        created_at: new Date().toISOString(),
      });
    }
    return list;
  }, [incidents, activeIncident]);

  const counts = useMemo(() => {
    const c = { all: allRows.length, open: 0, mitigating: 0, escalated: 0, resolved: 0 };
    for (const row of allRows) {
      c[classifyIncidentTab(row.status)] += 1;
    }
    return c;
  }, [allRows]);

  const tabs: TabOption<DirectoryTab>[] = [
    { value: 'all', label: 'All', count: counts.all },
    { value: 'open', label: 'Open', count: counts.open },
    { value: 'mitigating', label: 'Mitigating', count: counts.mitigating },
    { value: 'escalated', label: 'Escalated', count: counts.escalated },
    { value: 'resolved', label: 'Resolved', count: counts.resolved },
  ];

  const filteredAndSorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = allRows.filter((item) => {
      if (statusTab !== 'all' && classifyIncidentTab(item.status) !== statusTab) {
        return false;
      }
      if (severityFilter !== 'ALL' && (item.severity || '').toUpperCase() !== severityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (item.title || '').toLowerCase().includes(q) ||
        (item.id || '').toLowerCase().includes(q) ||
        (item.source || '').toLowerCase().includes(q) ||
        (item.status || '').toLowerCase().includes(q)
      );
    });

    return filtered.sort((a, b) => {
      if (sortMode === 'severity') {
        const diff =
          (SEVERITY_RANK[(b.severity || '').toUpperCase()] || 0) -
          (SEVERITY_RANK[(a.severity || '').toUpperCase()] || 0);
        if (diff !== 0) return diff;
      }
      const ta = Date.parse(a.created_at || '') || 0;
      const tb = Date.parse(b.created_at || '') || 0;
      return tb - ta;
    });
  }, [allRows, statusTab, severityFilter, query, sortMode]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const visibleRows = filteredAndSorted.slice(pageStart, pageStart + PAGE_SIZE);

  const unresolvedCount = counts.open + counts.mitigating + counts.escalated;

  const handleConfirmReset = async () => {
    setIsResetting(true);
    await resetNominal();
    setIsResetting(false);
    setConfirmResetOpen(false);
  };

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        title="Incidents"
        subtitle={`${counts.all} total · ${unresolvedCount} unresolved · ${counts.resolved} resolved`}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={isResetting}
              onClick={() => setConfirmResetOpen(true)}
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset baseline</span>
            </Button>
            <Button variant="primary" onClick={() => navigate('/chaos')}>
              <Flame className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Simulate fault</span>
            </Button>
          </>
        }
      />

      {/* URL-Synced Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
        <SegmentedTabs
          tabs={tabs}
          value={statusTab}
          onChange={handleStatusChange}
          ariaLabel="Filter incidents by status"
        />

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative w-full sm:w-[216px]">
            <Search
              className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search ID, title, source…"
              aria-label="Search incidents"
              className="w-full h-[32px] pl-8 pr-2.5 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
            />
          </div>

          <label htmlFor="ward-incident-severity" className="sr-only">
            Filter by severity
          </label>
          <select
            id="ward-incident-severity"
            aria-label="Filter by severity"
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

          <Button
            variant="secondary"
            size="sm"
            onClick={() => setSortMode((prev) => (prev === 'newest' ? 'severity' : 'newest'))}
            aria-label={`Sort order: ${sortMode === 'newest' ? 'Newest first' : 'Severity first'}`}
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
            <span>{sortMode === 'newest' ? 'Newest' : 'Severity'}</span>
          </Button>
        </div>
      </div>

      {/* Flush Hairline Table */}
      <div className="flex-1 flex flex-col justify-between bg-[var(--bg-surface)]">
        {isLoading && allRows.length === 0 ? (
          <div className="divide-y divide-[var(--border-row)]">
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <div key={idx} className="h-[52px] px-5 flex items-center gap-4">
                <SkeletonBlock className="w-8 h-8 rounded-[8px] shrink-0" />
                <SkeletonBlock className="h-4 w-64" />
                <SkeletonBlock className="h-4 w-24 ml-auto" />
              </div>
            ))}
          </div>
        ) : filteredAndSorted.length === 0 ? (
          <EmptyState
            icon={<AlertTriangle className="w-5 h-5" />}
            title={allRows.length === 0 ? 'No incidents recorded' : 'No matching incidents'}
            description={
              allRows.length === 0
                ? 'Run a chaos scenario to observe autonomous vector triage and guardrail checks.'
                : 'Clear active filters to inspect all recorded incidents.'
            }
            action={
              <div className="flex items-center gap-2 justify-center">
                {allRows.length > 0 && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      handleStatusChange('all');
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
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="h-[38px] border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] font-medium text-[var(--ink-muted)]">
                    <th className="pl-5 pr-3 font-medium">Incident</th>
                    <th className="px-3 font-medium">Source</th>
                    <th className="px-3 font-medium">Severity</th>
                    <th className="px-3 font-medium">Status</th>
                    <th className="px-3 font-medium text-right">Created</th>
                    <th className="pl-2 pr-5 w-9" aria-label="Open incident" />
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row) => (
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
                      <td className="pl-5 pr-3 max-w-[400px]">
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

            {/* Bottom Hairline Pagination Bar */}
            <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              <span className="text-[12.5px] tabular-nums text-[var(--ink-muted)]">
                Showing {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, filteredAndSorted.length)} of{' '}
                {filteredAndSorted.length}
              </span>

              <div className="flex items-center gap-2">
                <span className="text-[12.5px] font-mono tabular-nums text-[var(--ink-secondary)] mr-1">
                  {safePage} / {totalPages}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Previous</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          </>
        )}
      </div>

      <ConfirmModal
        open={confirmResetOpen}
        title="Reset cluster baseline?"
        description="Active chaos states and unresolved incidents in PostgreSQL will be marked resolved."
        confirmLabel="Reset baseline"
        confirmVariant="primary"
        onConfirm={handleConfirmReset}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </div>
  );
};

export default IncidentsPage;
