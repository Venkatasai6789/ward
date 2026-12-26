import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Check,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ApiService } from '../services/api';
import { useWard } from '../context/WardContext';
import { ApprovalItem } from '../types';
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

type ApprovalTab = 'pending' | 'approved' | 'rejected' | 'auto_approved';

interface PendingDecision {
  item: ApprovalItem;
  decision: 'approve' | 'reject';
}

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatApprovalLabel(status: ApprovalItem['approval_status']): string {
  if (status === 'auto_approved') return 'Auto';
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export const ApprovalsPage: React.FC = () => {
  const {
    approvals,
    dryRunDefault,
    isLoading,
    refreshApprovals,
    refreshAll,
    pushToast,
  } = useWard();

  const [tab, setTab] = useState<ApprovalTab>('pending');
  const [query, setQuery] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [modalDecision, setModalDecision] = useState<PendingDecision | null>(null);

  const tabs: TabOption<ApprovalTab>[] = [
    { value: 'pending', label: 'Pending', count: approvals.counts.pending },
    { value: 'approved', label: 'Approved', count: approvals.counts.approved },
    { value: 'rejected', label: 'Rejected', count: approvals.counts.rejected },
    { value: 'auto_approved', label: 'Auto', count: approvals.counts.auto_approved },
  ];

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return approvals.items.filter((item) => {
      if (item.approval_status !== tab) return false;
      if (!q) return true;
      return (
        (item.incident_title || '').toLowerCase().includes(q) ||
        (item.service || '').toLowerCase().includes(q) ||
        (item.command || '').toLowerCase().includes(q) ||
        (item.incident_id || '').toLowerCase().includes(q)
      );
    });
  }, [approvals.items, tab, query]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await refreshApprovals();
    setIsRefreshing(false);
  };

  const submitDecision = async (item: ApprovalItem, decision: 'approve' | 'reject') => {
    setBusyId(item.id);
    setModalDecision(null);
    try {
      await ApiService.decideApproval(item.id, decision);
      pushToast({
        title: decision === 'approve' ? 'Remediation approved' : 'Remediation rejected',
        description: item.incident_title || item.command,
        tone: decision === 'approve' ? 'ok' : 'warn',
        actionLabel: item.incident_id ? 'Inspect' : undefined,
        actionTo: item.incident_id ? `/incidents/${item.incident_id}` : undefined,
      });
      await Promise.all([refreshApprovals(), refreshAll()]);
    } catch (err) {
      pushToast({
        title: 'Decision failed',
        description: err instanceof Error ? err.message : 'Backend unreachable.',
        tone: 'crit',
      });
    } finally {
      setBusyId(null);
    }
  };

  const requestDecision = (item: ApprovalItem, decision: 'approve' | 'reject') => {
    // Always confirm Reject or destructive Approve
    if (decision === 'reject' || item.command_type === 'destructive') {
      setModalDecision({ item, decision });
      return;
    }
    submitDecision(item, decision);
  };

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        title="Approvals"
        subtitle={`${approvals.counts.pending} pending review · dry-run ${dryRunDefault ? 'on' : 'off'}`}
        actions={
          <Button variant="secondary" disabled={isRefreshing} onClick={handleRefresh}>
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </Button>
        }
      />

      {/* Offline DB Error Banner */}
      {approvals.source === 'offline' && approvals.error && (
        <div
          className="px-5 py-2 border-b border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-secondary)]"
          style={{ backgroundColor: 'var(--status-warn-bg)' }}
        >
          Approval queue unavailable: <span className="font-mono">{approvals.error}</span>
        </div>
      )}

      {/* Toolbar Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
        <SegmentedTabs
          tabs={tabs}
          value={tab}
          onChange={setTab}
          ariaLabel="Filter approval queue"
        />

        <div className="relative w-full sm:w-[232px]">
          <Search
            className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter commands or service…"
            aria-label="Search approval queue"
            className="w-full h-[32px] pl-8 pr-2.5 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
          />
        </div>
      </div>

      {/* Flush Hairline Queue */}
      <div className="flex-1 bg-[var(--bg-surface)]">
        {isLoading && approvals.items.length === 0 ? (
          <div className="divide-y divide-[var(--border-row)]">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="p-5 space-y-2.5">
                <SkeletonBlock className="h-4 w-64" />
                <SkeletonBlock className="h-9 w-full rounded-[8px]" />
              </div>
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck className="w-5 h-5" />}
            title={
              tab === 'pending'
                ? 'No pending approvals'
                : `No ${tab.replace('_', '-')} actions`
            }
            description={
              tab === 'pending'
                ? 'Commands requiring operator sign-off appear here before cluster execution.'
                : 'No remediation actions match this filter.'
            }
          />
        ) : (
          <div className="divide-y divide-[var(--border-row)] border-b border-[var(--border-subtle)]">
            {filteredItems.map((item) => {
              const isBusy = busyId === item.id;
              const isDestructive = item.command_type === 'destructive';
              const isPending = item.approval_status === 'pending';

              return (
                <div
                  key={item.id}
                  className="px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[var(--bg-canvas)]/60 transition-colors"
                >
                  {/* Left: Incident context + Mono CLI block */}
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <IconTile className="w-[28px] h-[28px]">
                        <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      </IconTile>

                      {item.incident_id ? (
                        <Link
                          to={`/incidents/${encodeURIComponent(item.incident_id)}`}
                          className="text-[14px] font-medium text-[var(--ink-primary)] hover:underline underline-offset-2 inline-flex items-center gap-1 min-w-0"
                        >
                          <span className="truncate">
                            {item.incident_title || `Incident ${item.incident_id.slice(0, 8)}`}
                          </span>
                          <ArrowUpRight
                            className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0"
                            aria-hidden="true"
                          />
                        </Link>
                      ) : (
                        <span className="text-[14px] font-medium text-[var(--ink-primary)] truncate">
                          {item.incident_title || 'Proposed remediation'}
                        </span>
                      )}

                      <span className="text-[12.5px] font-mono text-[var(--ink-secondary)] px-2 py-0.5 rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
                        {item.service || 'cluster'}
                      </span>

                      <StatusPill tone={severityToTone(item.severity)}>
                        {(item.severity || 'HIGH').toUpperCase()}
                      </StatusPill>

                      <StatusPill tone={isDestructive ? 'crit' : 'ok'}>
                        {isDestructive ? 'destructive' : 'safe'}
                      </StatusPill>

                      {item.dry_run && (
                        <span className="text-[12px] font-mono text-[var(--ink-muted)]">
                          dry-run
                        </span>
                      )}
                    </div>

                    <div className="rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-3 py-2 font-mono text-[12.5px] text-[var(--ink-primary)] overflow-x-auto">
                      <code>$ {item.command}</code>
                    </div>
                  </div>

                  {/* Right: Inline Approve / Reject or Audit Status */}
                  <div className="flex items-center justify-between lg:justify-end gap-2.5 shrink-0">
                    <span className="text-[12px] tabular-nums text-[var(--ink-muted)] mr-1">
                      {formatRelativeTime(item.executed_at || item.created_at)}
                    </span>

                    {isPending ? (
                      <>
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => requestDecision(item, 'reject')}
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Reject</span>
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => requestDecision(item, 'approve')}
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{isBusy ? 'Saving…' : 'Approve'}</span>
                        </Button>
                      </>
                    ) : (
                      <div className="flex items-center gap-2">
                        <StatusPill tone={statusToTone(item.approval_status)}>
                          {formatApprovalLabel(item.approval_status)}
                        </StatusPill>
                        {item.approved_by && (
                          <span className="text-[12px] font-mono text-[var(--ink-muted)]">
                            {item.approved_by}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(modalDecision)}
        title={
          modalDecision?.decision === 'reject'
            ? 'Reject proposed remediation?'
            : 'Approve destructive command?'
        }
        description={
          modalDecision
            ? modalDecision.decision === 'reject'
              ? `Reject "${modalDecision.item.command}" and escalate ${modalDecision.item.service} for manual intervention?`
              : `Authorize destructive execution of "${modalDecision.item.command}" on ${modalDecision.item.service}?`
            : ''
        }
        confirmLabel={modalDecision?.decision === 'reject' ? 'Reject command' : 'Approve & Execute'}
        confirmVariant="danger"
        onConfirm={() => {
          if (modalDecision) {
            submitDecision(modalDecision.item, modalDecision.decision);
          }
        }}
        onCancel={() => setModalDecision(null)}
      />
    </div>
  );
};

export default ApprovalsPage;
