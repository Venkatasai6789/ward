import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ChevronRight,
  Cpu,
  Database,
  Flame,
  HardDrive,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { chaosExperiments } from '../data/chaosScenarios';
import { ApiService } from '../services/api';
import { ChaosExperiment } from '../types';
import {
  Button,
  EmptyState,
  IconTile,
  PageHeader,
  SegmentedTabs,
  StatusPill,
  severityToTone,
  statusToTone,
} from '../components/ward/ui';
import { useWard } from '../context/WardContext';

function renderScenarioIcon(type: ChaosExperiment['type']) {
  switch (type) {
    case 'oom':
      return <Cpu className="w-4 h-4" />;
    case 'db':
      return <Database className="w-4 h-4" />;
    case 'disk':
      return <HardDrive className="w-4 h-4" />;
    case 'security':
      return <ShieldAlert className="w-4 h-4" />;
    case 'rag':
      return <Sparkles className="w-4 h-4" />;
  }
}

function formatTimestamp(ts?: string): string {
  if (!ts) return 'Just now';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts.slice(0, 19);
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ChaosPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    dryRunDefault,
    incidents,
    refreshAll,
    resetNominal,
    pushToast,
  } = useWard();

  const [runningId, setRunningId] = useState<string | null>(null);
  const [resetting, setResetting] = useState<boolean>(false);
  const [sourceFilter, setSourceFilter] = useState<'chaos' | 'all'>('chaos');

  const chaosIncidents = useMemo(
    () =>
      incidents.filter((inc) => {
        const src = (inc.source || '').toLowerCase();
        return src.includes('chaos') || src.includes('sim') || src.includes('test');
      }),
    [incidents]
  );

  const visibleSimulations = sourceFilter === 'chaos' ? chaosIncidents : incidents;

  const handleInject = async (exp: ChaosExperiment) => {
    setRunningId(exp.id);
    try {
      const res = await ApiService.injectChaos(exp.id, exp.service, dryRunDefault);
      await refreshAll();
      pushToast({
        title: `${exp.title} injected`,
        description: `${exp.service} · ${dryRunDefault ? 'dry-run' : 'live'} triage dispatched.`,
        tone: exp.severity === 'CRITICAL' ? 'crit' : 'warn',
        actionLabel: res.incident_id ? 'Inspect incident' : undefined,
        actionTo: res.incident_id ? `/incidents/${res.incident_id}` : undefined,
      });
    } catch {
      pushToast({
        title: 'Simulation failed',
        description: 'FastAPI backend unreachable on port 8000.',
        tone: 'warn',
      });
    } finally {
      setRunningId(null);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      await resetNominal();
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        title="Chaos Lab"
        subtitle={`5 controlled fault scenarios · dry-run mode ${dryRunDefault ? 'enabled' : 'off'}`}
        actions={
          <Button variant="secondary" onClick={handleReset} disabled={resetting}>
            <RotateCcw className={`w-3.5 h-3.5 ${resetting ? 'animate-spin' : ''}`} />
            <span>Reset baseline</span>
          </Button>
        }
      />

      {/* 5 Clean Scenario Tiles */}
      <section aria-label="Fault injection scenarios" className="px-5 py-5">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {chaosExperiments.map((exp) => {
            const isRunning = runningId === exp.id;
            return (
              <div
                key={exp.id}
                className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-col justify-between gap-4 hover:border-[var(--border-strong)] transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <IconTile>{renderScenarioIcon(exp.type)}</IconTile>
                    <div className="min-w-0">
                      <h2 className="text-[15px] font-semibold text-[var(--ink-primary)] truncate">
                        {exp.title}
                      </h2>
                      <p className="text-[12.5px] font-mono text-[var(--ink-muted)] truncate mt-0.5">
                        {exp.service}
                      </p>
                    </div>
                  </div>
                  <StatusPill tone={severityToTone(exp.severity)}>
                    {exp.severity}
                  </StatusPill>
                </div>

                <p className="text-[13px] text-[var(--ink-secondary)] leading-snug line-clamp-2">
                  {exp.description}
                </p>

                <div className="pt-3 border-t border-[var(--border-row)] flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 min-w-0">
                    <span className="h-[24px] px-2 rounded-[6px] bg-[var(--bg-subtle)] text-[12px] font-mono font-medium text-[var(--ink-primary)] inline-flex items-center">
                      {exp.sop}
                    </span>
                    <span className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)] truncate">
                      {exp.sopMatchRate}
                    </span>
                  </div>

                  <Button
                    variant="primary"
                    size="sm"
                    disabled={runningId !== null}
                    onClick={() => handleInject(exp)}
                  >
                    <Play className="w-3 h-3" />
                    <span>{isRunning ? 'Running…' : 'Run'}</span>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Flush 1px horizontal hairline: Recent simulations table */}
      <section
        aria-label="Recent simulations"
        className="border-t border-[var(--border-subtle)] flex-1 flex flex-col"
      >
        <div className="px-5 py-3.5 border-b border-[var(--border-row)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
              Recent simulations
            </h2>
            <span className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)]">
              {visibleSimulations.length}
            </span>
          </div>

          <SegmentedTabs
            ariaLabel="Simulation source filter"
            value={sourceFilter}
            onChange={setSourceFilter}
            tabs={[
              { value: 'chaos', label: 'Chaos', count: chaosIncidents.length },
              { value: 'all', label: 'All incidents', count: incidents.length },
            ]}
          />
        </div>

        {visibleSimulations.length === 0 ? (
          <EmptyState
            icon={<Flame className="w-5 h-5" />}
            title="No simulations recorded"
            description="Run one of the 5 controlled fault scenarios above to trigger Ward triage and safety guardrails."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-row)] text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--ink-muted)]">
                  <th className="py-2.5 pl-5 pr-3">ID</th>
                  <th className="py-2.5 px-3">Scenario</th>
                  <th className="py-2.5 px-3">Source</th>
                  <th className="py-2.5 px-3">Severity</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-row)]">
                {visibleSimulations.slice(0, 20).map((inc) => (
                  <tr
                    key={inc.id}
                    tabIndex={0}
                    role="link"
                    onClick={() => navigate(`/incidents/${inc.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(`/incidents/${inc.id}`);
                      }
                    }}
                    className="hover:bg-[var(--bg-subtle)]/55 transition-colors cursor-pointer group"
                  >
                    <td className="py-3 pl-5 pr-3 text-[12.5px] font-mono text-[var(--ink-muted)] whitespace-nowrap">
                      {inc.id.slice(0, 8)}
                    </td>
                    <td className="py-3 px-3 text-[13.5px] font-medium text-[var(--ink-primary)] max-w-[360px] truncate">
                      {inc.title}
                    </td>
                    <td className="py-3 px-3 text-[12.5px] font-mono text-[var(--ink-secondary)] whitespace-nowrap">
                      {inc.source || 'chaos_lab'}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <StatusPill tone={severityToTone(inc.severity)}>
                        {(inc.severity || 'HIGH').toUpperCase()}
                      </StatusPill>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <StatusPill tone={statusToTone(inc.status)}>
                        {(inc.status || 'OPEN').toUpperCase()}
                      </StatusPill>
                    </td>
                    <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 text-[12.5px] font-mono tabular-nums text-[var(--ink-muted)]">
                        <span>{formatTimestamp(inc.created_at)}</span>
                        <ChevronRight className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-[transform,opacity] duration-150" />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default ChaosPage;
