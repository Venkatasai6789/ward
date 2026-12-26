import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Blocks,
  Check,
  CheckCircle2,
  Copy,
  Flame,
  GitBranch,
  Info,
  ListChecks,
  Play,
  ShieldAlert,
  ShieldCheck,
  Table2,
  Terminal,
  XCircle,
} from 'lucide-react';
import { GenUIPart, SkillItem } from '../../types';
import { Button, StatusPill, severityToTone, statusToTone } from '../ward/ui';
import { SkillCard } from './SkillCard';
import { AgenticFlowGraph } from '../flow/AgenticFlowGraph';
import { ApiService } from '../../services/api';
import { useWard } from '../../context/WardContext';

export interface GenUIRendererProps {
  parts: GenUIPart[];
  onPromptClick?: (text: string) => void;
  onPreviewSkill?: (skill: SkillItem) => void;
}

/* ========================= 100% Safe React JSX Markdown ========================= */

function renderInlineMarkdown(text: string): React.ReactNode[] {
  // Split inline code (`...`), bold (**...**), and safe <br> linebreaks without dangerouslySetInnerHTML
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|<br\s*\/?>)/gi);
  return tokens.map((tok, i) => {
    if (/^<br\s*\/?>$/i.test(tok)) {
      return <br key={i} />;
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code
          key={i}
          className="px-1.5 py-0.5 rounded-[5px] bg-[var(--bg-subtle)] text-[var(--ink-primary)] font-mono text-[13px] break-words"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={i} className="font-semibold text-[var(--ink-primary)]">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

const SafeMarkdown: React.FC<{ text: string }> = ({ text }) => {
  const blocks: React.ReactNode[] = [];
  const fenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  const isTableSep = (line: string) =>
    /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);

  const splitTableRow = (line: string): string[] =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim());

  const pushProse = (raw: string) => {
    const lines = raw.split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) {
        i++;
        continue;
      }

      // Horizontal rule
      if (/^(---|\*\*\*|___)$/.test(trimmed)) {
        blocks.push(<hr key={`hr-${keyCounter++}`} className="border-[var(--border-row)] my-1" />);
        i++;
        continue;
      }

      // Headings (# to ######)
      const hMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
      if (hMatch) {
        blocks.push(
          <h4
            key={`h-${keyCounter++}`}
            className="text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--ink-primary)] mt-1"
          >
            {renderInlineMarkdown(hMatch[2])}
          </h4>
        );
        i++;
        continue;
      }

      // GFM pipe table
      if (trimmed.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const headers = splitTableRow(lines[i]);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].trim().includes('|')) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        blocks.push(
          <div
            key={`tbl-${keyCounter++}`}
            className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-x-auto"
          >
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-row)] bg-[var(--bg-canvas)]/70 text-[12px] font-medium text-[var(--ink-muted)]">
                  {headers.map((h, hIdx) => (
                    <th key={hIdx} className="px-3 py-2 whitespace-nowrap font-medium">
                      {renderInlineMarkdown(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-row)]">
                {rows.map((row, rIdx) => (
                  <tr key={rIdx} className="text-[13px] text-[var(--ink-secondary)]">
                    {headers.map((_, cIdx) => (
                      <td key={cIdx} className="px-3 py-2 align-top">
                        {renderInlineMarkdown(row[cIdx] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }

      // Bullet list
      if (/^\s*[-*•]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*•]\s+/, ''));
          i++;
        }
        blocks.push(
          <ul
            key={`ul-${keyCounter++}`}
            className="list-disc pl-5 space-y-1 text-[14px] leading-[1.55] text-[var(--ink-primary)]"
          >
            {items.map((item, idx) => (
              <li key={idx}>{renderInlineMarkdown(item)}</li>
            ))}
          </ul>
        );
        continue;
      }

      // Numbered list
      if (/^\s*\d+[.)]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
          i++;
        }
        blocks.push(
          <ol
            key={`ol-${keyCounter++}`}
            className="list-decimal pl-5 space-y-1 text-[14px] leading-[1.55] text-[var(--ink-primary)]"
          >
            {items.map((item, idx) => (
              <li key={idx}>{renderInlineMarkdown(item)}</li>
            ))}
          </ol>
        );
        continue;
      }

      // Regular paragraph (stop at blank line, heading, hr, list, or table)
      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,6})\s+/.test(lines[i].trim()) &&
        !/^(---|\*\*\*|___)$/.test(lines[i].trim()) &&
        !/^\s*[-*•]\s+/.test(lines[i]) &&
        !/^\s*\d+[.)]\s+/.test(lines[i]) &&
        !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))
      ) {
        paraLines.push(lines[i]);
        i++;
      }
      if (paraLines.length > 0) {
        blocks.push(
          <p
            key={`p-${keyCounter++}`}
            className="whitespace-pre-line text-[14.5px] leading-[1.55] text-[var(--ink-primary)]"
          >
            {renderInlineMarkdown(paraLines.join('\n'))}
          </p>
        );
      }
    }
  };

  while ((match = fenceRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      pushProse(text.slice(lastIndex, match.index));
    }
    const lang = match[1]?.trim();
    const code = match[2].replace(/\n$/, '');
    blocks.push(
      <div
        key={`code-${keyCounter++}`}
        className="rounded-[10px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] overflow-hidden"
      >
        {lang && (
          <div className="px-3 py-1 border-b border-[var(--border-row)] text-[12px] font-mono text-[var(--ink-muted)]">
            {lang}
          </div>
        )}
        <pre className="p-3 text-[12.5px] font-mono text-[var(--ink-primary)] overflow-x-auto leading-relaxed">
          <code>{code}</code>
        </pre>
      </div>
    );
    lastIndex = fenceRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    pushProse(text.slice(lastIndex));
  }

  return <div className="flex flex-col gap-2.5 max-w-[72ch]">{blocks}</div>;
};

/* ========================= Interactive Sub-Widgets ========================= */

const CopyMiniButton: React.FC<{ text: string; label?: string }> = ({ text, label = 'Copy' }) => {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={`Copy ${label}`}
      className="ward-press h-[26px] px-2 rounded-[7px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1 shrink-0 cursor-pointer"
    >
      {copied ? (
        <>
          <Check className="w-3 h-3 text-[var(--status-ok)]" />
          <span className="text-[var(--status-ok)]">Copied</span>
        </>
      ) : (
        <>
          <Copy className="w-3 h-3 text-[var(--ink-muted)]" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
};

const ApprovalActionWidget: React.FC<{
  data: Extract<GenUIPart, { type: 'approval_action_card' }>['data'];
}> = ({ data }) => {
  const { approvals, pushToast, refreshApprovals, refreshAll } = useWard();
  const [localStatus, setLocalStatus] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<'approve' | 'reject' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Always reconcile against live context approvals so external Telegram / Email / reload updates reflect instantly
  const liveItem = approvals.items.find((a) => a.id === data.action_id);
  const status = localStatus || liveItem?.approval_status || data.approval_status || 'pending';
  const normalized = status.toLowerCase();
  const isPending = normalized === 'pending';

  const handleDecision = async (decision: 'approve' | 'reject') => {
    setSubmitting(decision);
    setActionError(null);
    const nextStatus = decision === 'approve' ? 'approved' : 'rejected';
    try {
      await ApiService.decideApproval(data.action_id, decision);
      setLocalStatus(nextStatus);
      pushToast({
        title: decision === 'approve' ? 'Remediation approved' : 'Remediation rejected',
        description: `${data.service} · ${data.incident_id}`,
        tone: decision === 'approve' ? 'ok' : 'crit',
        actionLabel: 'View approvals',
        actionTo: '/approvals',
      });
      await Promise.allSettled([refreshApprovals(), refreshAll()]);
    } catch (err) {
      // Re-check live queue state before surfacing an error (prevents false alarms if backend finished after timeout)
      try {
        const refreshed = await ApiService.getApprovals();
        const found = refreshed.items?.find((a) => a.id === data.action_id);
        if (found && found.approval_status !== 'pending') {
          setLocalStatus(found.approval_status);
          pushToast({
            title: `Action ${found.approval_status}`,
            description: `${data.service} synced from live queue.`,
            tone: found.approval_status === 'approved' ? 'ok' : 'warn',
          });
          await Promise.allSettled([refreshApprovals(), refreshAll()]);
          return;
        }
      } catch {
        // ignore secondary check failure
      }
      const msg = err instanceof Error ? err.message : 'Unable to submit approval decision.';
      setActionError(msg);
      pushToast({
        title: 'Decision failed',
        description: msg,
        tone: 'crit',
      });
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-muted)]">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Human-in-the-loop Gate</span>
            </span>
            <span className="text-[12px] font-mono text-[var(--ink-muted)]">
              {data.incident_id}
            </span>
          </div>
          <h4 className="text-[14.5px] font-semibold text-[var(--ink-primary)] mt-1">
            {data.title}
          </h4>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <StatusPill tone={data.command_type.toLowerCase() === 'destructive' ? 'crit' : 'ok'}>
            {data.command_type.toUpperCase()}
          </StatusPill>
          <StatusPill tone={severityToTone(data.risk_level)}>
            Risk · {data.risk_level.toUpperCase()}
          </StatusPill>
          <StatusPill tone={statusToTone(status)}>{status.toUpperCase()}</StatusPill>
        </div>
      </div>

      <div className="rounded-[9px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-3 py-2.5 flex items-center gap-2.5">
        <span className="inline-flex items-center gap-2.5 flex-1 min-w-0 overflow-x-auto">
          <Terminal className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          <code className="text-[12.5px] font-mono text-[var(--ink-primary)] whitespace-pre">
            {data.command}
          </code>
        </span>
        <CopyMiniButton text={data.command} label="Copy" />
      </div>

      {actionError && (
        <div
          className="rounded-[8px] px-3 py-2 border text-[12.5px] text-[var(--status-crit)]"
          style={{
            backgroundColor: 'var(--status-crit-bg)',
            borderColor: 'var(--status-crit-border)',
          }}
        >
          {actionError}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
        <div className="text-[12.5px] text-[var(--ink-muted)]">
          Service: <span className="font-mono text-[var(--ink-secondary)]">{data.service}</span> ·
          Blast radius: <span className="text-[var(--ink-secondary)]">{data.blast_radius}</span>
        </div>

        {isPending ? (
          <div className="flex items-center gap-2">
            <Button
              variant="danger"
              size="sm"
              disabled={submitting !== null}
              onClick={() => handleDecision('reject')}
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>{submitting === 'reject' ? 'Rejecting…' : 'Reject'}</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={submitting !== null}
              onClick={() => handleDecision('approve')}
            >
              <Check className="w-3.5 h-3.5" />
              <span>{submitting === 'approve' ? 'Approving…' : 'Approve'}</span>
            </Button>
          </div>
        ) : (
          <Link
            to="/approvals"
            className="text-[12.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1"
          >
            <span>Open approvals log</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        )}
      </div>
    </div>
  );
};

const ChaosTriggerWidget: React.FC<{
  data: Extract<GenUIPart, { type: 'chaos_trigger_card' }>['data'];
}> = ({ data }) => {
  const { dryRunDefault, pushToast, refreshAll } = useWard();
  const [runningId, setRunningId] = useState<string | null>(null);
  const [spawned, setSpawned] = useState<Record<string, { incidentId: string }>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  const handleInject = async (scenario: {
    id: string;
    title: string;
    service: string;
  }) => {
    setRunningId(scenario.id);
    setErrors((prev) => {
      const next = { ...prev };
      delete next[scenario.id];
      return next;
    });
    try {
      const res = await ApiService.injectChaos(scenario.id, scenario.service, dryRunDefault);
      if (!res.incident_id) {
        throw new Error('Backend did not return an incident ID.');
      }
      setSpawned((prev) => ({ ...prev, [scenario.id]: { incidentId: res.incident_id } }));
      pushToast({
        title: `Spawned ${scenario.title}`,
        description: `Incident ${res.incident_id} entered triage pipeline.`,
        tone: 'warn',
        actionLabel: 'Inspect',
        actionTo: `/incidents/${res.incident_id}`,
      });
      await refreshAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backend unreachable.';
      setErrors((prev) => ({ ...prev, [scenario.id]: msg }));
      pushToast({
        title: 'Chaos injection failed',
        description: msg,
        tone: 'crit',
      });
    } finally {
      setRunningId(null);
    }
  };

  return (
    <div className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2">
          <Flame className="w-4 h-4 text-[var(--status-warn)]" />
          <span className="text-[14px] font-semibold text-[var(--ink-primary)]">
            Chaos Fault Injection
          </span>
        </div>
        <span className="text-[12px] font-mono text-[var(--ink-muted)]">
          {dryRunDefault ? 'Dry-run guard active' : 'Live execution mode'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {data.scenarios.map((sc) => {
          const result = spawned[sc.id];
          const busy = runningId === sc.id;
          return (
            <div
              key={sc.id}
              className="rounded-[10px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-3 flex flex-col justify-between gap-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-[var(--ink-primary)] truncate">
                    {sc.title}
                  </div>
                  <div className="text-[12px] font-mono text-[var(--ink-muted)] mt-0.5 truncate">
                    {sc.service} · {sc.sop}
                  </div>
                </div>
                <StatusPill tone={severityToTone(sc.severity)}>{sc.severity}</StatusPill>
              </div>

              {result ? (
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-row)] text-[12px]">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[var(--status-ok)] truncate">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{result.incidentId}</span>
                  </span>
                  <Link
                    to={`/incidents/${encodeURIComponent(result.incidentId)}`}
                    className="font-medium text-[var(--ink-primary)] hover:underline inline-flex items-center gap-0.5 shrink-0"
                  >
                    <span>Inspect</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              ) : (
                <div className="flex flex-col gap-1.5 pt-1">
                  {errors[sc.id] && (
                    <span className="text-[12px] text-[var(--status-crit)] truncate" title={errors[sc.id]}>
                      {errors[sc.id]}
                    </span>
                  )}
                  <div className="flex items-center justify-end">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => handleInject(sc)}
                    >
                      <Play className="w-3 h-3" />
                      <span>{busy ? 'Injecting…' : 'Trigger scenario'}</span>
                    </Button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

const StepsChecklistWidget: React.FC<{
  data: Extract<GenUIPart, { type: 'steps_checklist_card' }>['data'];
}> = ({ data }) => {
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  return (
    <div className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 text-[14px] font-semibold text-[var(--ink-primary)]">
            <ListChecks className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
            <span className="truncate">{data.title}</span>
          </div>
          {data.subtitle && (
            <div className="text-[12px] font-mono text-[var(--ink-muted)] mt-0.5 truncate">
              {data.subtitle}
            </div>
          )}
        </div>
        <span className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)]">
          {Object.values(checked).filter(Boolean).length}/{data.steps.length} done
        </span>
      </div>

      <ol className="divide-y divide-[var(--border-row)] border border-[var(--border-subtle)] rounded-[10px] overflow-hidden">
        {data.steps.map((st, idx) => {
          const isDone = Boolean(checked[idx]);
          return (
            <li key={idx} className="p-3 bg-[var(--bg-canvas)]/55 flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2.5">
                <button
                  type="button"
                  onClick={() => setChecked((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                  className="flex items-start gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
                >
                  <span
                    className={`mt-0.5 w-4 h-4 rounded-[4px] border inline-flex items-center justify-center shrink-0 ${
                      isDone
                        ? 'bg-[var(--bg-inverse)] border-[var(--bg-inverse)] text-[var(--ink-inverse)]'
                        : 'bg-[var(--bg-surface)] border-[var(--border-strong)]'
                    }`}
                  >
                    {isDone && <Check className="w-3 h-3" />}
                  </span>
                  <div className="min-w-0">
                    <div
                      className={`text-[13.5px] font-medium ${
                        isDone ? 'line-through text-[var(--ink-muted)]' : 'text-[var(--ink-primary)]'
                      }`}
                    >
                      {st.step}
                    </div>
                    {st.detail && (
                      <p className="text-[12.5px] text-[var(--ink-secondary)] mt-0.5 leading-snug">
                        {st.detail}
                      </p>
                    )}
                  </div>
                </button>
                {st.risk && (
                  <StatusPill
                    tone={st.risk === 'safe' ? 'ok' : st.risk === 'destructive' ? 'crit' : 'info'}
                    className="shrink-0"
                  >
                    {st.risk.toUpperCase()}
                  </StatusPill>
                )}
              </div>

              {st.command && (
                <div className="ml-6 rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2.5 py-2 flex items-start gap-2">
                  <div className="flex-1 min-w-0 overflow-x-auto py-0.5">
                    <code className="text-[12px] font-mono text-[var(--ink-primary)] whitespace-pre-wrap break-words block leading-relaxed">
                      {st.command}
                    </code>
                  </div>
                  <CopyMiniButton text={st.command} label="Copy" />
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
};

/* ========================= Main Safe Allowlisted Renderer ========================= */

export const GenUIRenderer: React.FC<GenUIRendererProps> = ({
  parts,
  onPromptClick,
  onPreviewSkill,
}) => {
  const { topology, activeIncident } = useWard();

  if (!Array.isArray(parts) || parts.length === 0) return null;

  return (
    <div className="flex flex-col gap-3.5 w-full">
      {parts.map((part, idx) => {
        switch (part.type) {
          case 'text': {
            if (!part.text) return null;
            return <SafeMarkdown key={`text-${idx}`} text={part.text} />;
          }

          case 'kpi_grid_card': {
            const d = part.data;
            return (
              <div
                key={`kpi-${idx}`}
                className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex flex-col gap-3"
              >
                <div className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  {d.title}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {d.items.map((item, kIdx) => (
                    <div
                      key={kIdx}
                      className="rounded-[9px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-3 py-2.5 flex flex-col gap-0.5"
                    >
                      <span className="text-[12px] text-[var(--ink-muted)] truncate">
                        {item.label}
                      </span>
                      <span className="text-[17px] font-semibold font-mono tabular-nums text-[var(--ink-primary)]">
                        {item.value}
                      </span>
                      {item.detail && (
                        <span className="text-[12px] text-[var(--ink-secondary)] truncate">
                          {item.detail}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          }

          case 'data_table_card': {
            const d = part.data;
            return (
              <div
                key={`tbl-${idx}`}
                className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-[var(--border-row)] flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                    <Table2 className="w-4 h-4 text-[var(--ink-muted)]" />
                    <span>{d.title}</span>
                  </span>
                  {d.caption && (
                    <span className="text-[12px] text-[var(--ink-muted)]">{d.caption}</span>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border-row)] bg-[var(--bg-canvas)]/70 text-[12px] font-medium text-[var(--ink-muted)]">
                        {d.columns.map((col, cIdx) => (
                          <th key={cIdx} className="px-3.5 py-2 font-medium whitespace-nowrap">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-row)]">
                      {d.rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={d.columns.length}
                            className="px-4 py-5 text-center text-[13px] text-[var(--ink-muted)]"
                          >
                            No rows returned.
                          </td>
                        </tr>
                      ) : (
                        d.rows.map((row, rIdx) => (
                          <tr key={rIdx} className="hover:bg-[var(--bg-canvas)]/55 transition-colors">
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className={`px-3.5 py-2.5 text-[13px] ${
                                  cIdx === 0
                                    ? 'font-mono text-[12.5px] text-[var(--ink-primary)] whitespace-nowrap'
                                    : 'text-[var(--ink-secondary)]'
                                }`}
                              >
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          }

          case 'command_block_card': {
            const d = part.data;
            const ev = d.evaluation;
            return (
              <div
                key={`cmd-${idx}`}
                className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-[var(--ink-primary)]">
                    {ev.is_safe ? (
                      <ShieldCheck className="w-4 h-4 text-[var(--status-ok)]" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-[var(--status-crit)]" />
                    )}
                    <span>{d.title}</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusPill tone={ev.is_safe ? 'ok' : 'crit'}>
                      {ev.command_type.toUpperCase()}
                    </StatusPill>
                    <StatusPill tone={severityToTone(ev.risk_level)}>
                      Risk · {ev.risk_level.toUpperCase()}
                    </StatusPill>
                  </div>
                </div>

                <div className="rounded-[9px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-3 py-2.5 flex items-center gap-2.5">
                  <div className="flex-1 min-w-0 overflow-x-auto">
                    <code className="text-[12.5px] font-mono text-[var(--ink-primary)] whitespace-pre">
                      {d.command}
                    </code>
                  </div>
                  <CopyMiniButton text={d.command} label="Copy" />
                </div>

                <div className="text-[13px] text-[var(--ink-secondary)] leading-relaxed">
                  {d.explanation || ev.reason}
                </div>

                {ev.matched_rule && (
                  <div className="pt-2 border-t border-[var(--border-row)] text-[12px] text-[var(--ink-muted)] flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Policy rule:{' '}
                      <span className="font-mono text-[var(--ink-primary)]">{ev.matched_rule}</span>
                    </span>
                    {ev.requires_approval && (
                      <span className="text-[var(--status-warn)] font-medium">
                        Requires human approval
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          }

          case 'steps_checklist_card': {
            return <StepsChecklistWidget key={`steps-${idx}`} data={part.data} />;
          }

          case 'callout_card': {
            const d = part.data;
            const bgVar =
              d.tone === 'crit'
                ? 'var(--status-crit-bg)'
                : d.tone === 'warn'
                ? 'var(--status-warn-bg)'
                : d.tone === 'ok'
                ? 'var(--status-ok-bg)'
                : d.tone === 'info'
                ? 'var(--status-info-bg)'
                : 'var(--bg-subtle)';
            const borderVar =
              d.tone === 'crit'
                ? 'var(--status-crit-border)'
                : d.tone === 'warn'
                ? 'var(--status-warn-border)'
                : d.tone === 'ok'
                ? 'var(--status-ok-border)'
                : d.tone === 'info'
                ? 'var(--status-info-border)'
                : 'var(--border-subtle)';
            const Icon =
              d.tone === 'crit' || d.tone === 'warn'
                ? AlertTriangle
                : d.tone === 'ok'
                ? CheckCircle2
                : Info;
            return (
              <div
                key={`call-${idx}`}
                className="rounded-[10px] border px-3.5 py-3 flex items-start gap-2.5"
                style={{ backgroundColor: bgVar, borderColor: borderVar }}
              >
                <Icon className="w-4 h-4 shrink-0 mt-0.5 text-[var(--ink-primary)]" />
                <div className="min-w-0 text-[13px] leading-relaxed text-[var(--ink-primary)]">
                  {d.title && <div className="font-semibold mb-0.5">{d.title}</div>}
                  <div>{d.body}</div>
                </div>
              </div>
            );
          }

          case 'action_chips': {
            const d = part.data;
            return (
              <div key={`chips-${idx}`} className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {d.chips.map((chip, cIdx) => (
                  <button
                    key={cIdx}
                    type="button"
                    onClick={() => onPromptClick?.(chip.prompt)}
                    className="ward-press h-[30px] px-3 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[12.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            );
          }

          case 'incident_summary_card': {
            const d = part.data;
            const confidencePct =
              d.confidence <= 1
                ? (d.confidence * 100).toFixed(1)
                : Number(d.confidence || 0).toFixed(1);
            const isNominal =
              d.incident_id === 'INC-NOMINAL-000' ||
              ['NOMINAL', 'CLOSED'].includes((d.status || '').toUpperCase());

            return (
              <div
                key={`inc-${idx}`}
                className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex flex-col gap-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill tone={severityToTone(d.severity)}>{d.severity}</StatusPill>
                    <StatusPill tone={statusToTone(d.status)}>{d.status}</StatusPill>
                    <span className="text-[12px] font-mono text-[var(--ink-muted)]">
                      {d.incident_id}
                    </span>
                    <span className="px-2 py-0.5 rounded-[5px] bg-[var(--bg-subtle)] text-[12px] font-mono text-[var(--ink-secondary)]">
                      {d.service}
                    </span>
                  </div>

                  <Link
                    to={
                      isNominal
                        ? '/incidents'
                        : `/incidents/${encodeURIComponent(d.incident_id)}`
                    }
                    className="ward-press h-[30px] px-2.5 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[12.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1"
                  >
                    <span>{isNominal ? 'All incidents' : 'Open incident'}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                </div>

                <div>
                  <h4 className="text-[15px] font-semibold text-[var(--ink-primary)] leading-snug">
                    {d.title}
                  </h4>
                  <p className="text-[13.5px] text-[var(--ink-secondary)] mt-1 leading-relaxed">
                    {d.root_cause}
                  </p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-3 border-t border-[var(--border-row)]">
                  <div>
                    <div className="text-[12px] text-[var(--ink-muted)]">Confidence</div>
                    <div className="text-[14px] font-semibold font-mono tabular-nums text-[var(--ink-primary)] mt-0.5">
                      {confidencePct}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] text-[var(--ink-muted)]">Matched SOP</div>
                    <div className="text-[12.5px] font-mono text-[var(--ink-primary)] mt-0.5 truncate">
                      {d.sop_matched}
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] text-[var(--ink-muted)]">MTTR</div>
                    <div className="text-[14px] font-semibold font-mono tabular-nums text-[var(--ink-primary)] mt-0.5">
                      {d.duration}
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] text-[var(--ink-muted)]">Blast radius</div>
                    <div className="text-[12.5px] text-[var(--ink-secondary)] mt-0.5 truncate">
                      {d.blast_radius}
                    </div>
                  </div>
                </div>
              </div>
            );
          }

          case 'pipeline_status_card': {
            const d = part.data;
            return (
              <div
                key={`pipe-${idx}`}
                className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex flex-col gap-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                      Autonomous Pipeline
                    </span>
                    <span className="text-[12px] font-mono text-[var(--ink-muted)]">
                      {d.incident_id}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusPill
                      tone={d.category.toUpperCase() === 'DESTRUCTIVE' ? 'crit' : 'ok'}
                    >
                      {d.category.toUpperCase()}
                    </StatusPill>
                    <StatusPill tone={severityToTone(d.risk_level)}>
                      Risk · {d.risk_level.toUpperCase()}
                    </StatusPill>
                    {d.approval_status && (
                      <StatusPill tone={statusToTone(d.approval_status)}>
                        {d.approval_status.toUpperCase()}
                      </StatusPill>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                  {(d.steps || []).slice(0, 6).map((step, sIdx) => {
                    const st = step.status;
                    const dotColor =
                      st === 'completed'
                        ? 'var(--status-ok)'
                        : st === 'active'
                        ? 'var(--status-info)'
                        : 'var(--border-strong)';
                    return (
                      <div
                        key={step.id ?? sIdx}
                        className="rounded-[8px] px-2.5 py-2 border flex flex-col gap-1"
                        style={{
                          backgroundColor:
                            st === 'active' ? 'var(--status-info-bg)' : 'var(--bg-canvas)',
                          borderColor:
                            st === 'active'
                              ? 'var(--status-info-border)'
                              : 'var(--border-subtle)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)]">
                            0{sIdx + 1}
                          </span>
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: dotColor }}
                          />
                        </div>
                        <div className="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">
                          {step.label}
                        </div>
                        <div className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)] truncate">
                          {step.time || step.timestamp || step.sublabel || st}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {d.proposed_command && (
                  <div className="rounded-[9px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-3 py-2 flex items-center gap-2.5">
                    <span className="inline-flex items-center gap-2.5 flex-1 min-w-0 overflow-x-auto">
                      <Terminal className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                      <code className="text-[12.5px] font-mono text-[var(--ink-primary)] whitespace-pre">
                        {d.proposed_command}
                      </code>
                    </span>
                    <CopyMiniButton text={d.proposed_command} label="Copy" />
                  </div>
                )}
              </div>
            );
          }

          case 'approval_action_card': {
            return <ApprovalActionWidget key={`appr-${idx}`} data={part.data} />;
          }

          case 'metrics_spark_card': {
            const d = part.data;
            const series = Array.isArray(d.timeseries) ? d.timeseries : [];

            return (
              <div
                key={`metrics-${idx}`}
                className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex flex-col gap-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                    <Activity className="w-4 h-4 text-[var(--chart-primary)]" />
                    <span>SLO & MTTR Telemetry</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-[5px] bg-[var(--bg-subtle)] text-[12px] font-mono text-[var(--ink-secondary)]">
                    {d.time_range || '24h'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-[9px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-3 py-2">
                    <div className="text-[12px] text-[var(--ink-muted)]">Avg MTTR</div>
                    <div className="text-[16px] font-semibold font-mono tabular-nums text-[var(--ink-primary)] mt-0.5">
                      {typeof d.mttr_avg_seconds === 'number'
                        ? `${d.mttr_avg_seconds.toFixed(1)}s`
                        : '—'}
                    </div>
                  </div>
                  <div className="rounded-[9px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-3 py-2">
                    <div className="text-[12px] text-[var(--ink-muted)]">Auto-resolve</div>
                    <div className="text-[16px] font-semibold font-mono tabular-nums text-[var(--ink-primary)] mt-0.5">
                      {typeof d.auto_resolve_pct === 'number'
                        ? `${d.auto_resolve_pct.toFixed(1)}%`
                        : '—'}
                    </div>
                  </div>
                  <div className="rounded-[9px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-3 py-2">
                    <div className="text-[12px] text-[var(--ink-muted)]">Resolved</div>
                    <div className="text-[16px] font-semibold font-mono tabular-nums text-[var(--ink-primary)] mt-0.5">
                      {d.incidents_resolved_count ?? 0}
                    </div>
                  </div>
                  <div className="rounded-[9px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-3 py-2">
                    <div className="text-[12px] text-[var(--ink-muted)]">Triage SLA</div>
                    <div className="text-[16px] font-semibold font-mono tabular-nums text-[var(--ink-primary)] mt-0.5">
                      {typeof d.triage_precision_pct === 'number'
                        ? `${d.triage_precision_pct.toFixed(1)}%`
                        : '—'}
                    </div>
                  </div>
                </div>

                {series.length > 0 ? (
                  <div className="w-full h-[110px]">
                    <ResponsiveContainer width="100%" height={110}>
                      <AreaChart data={series} margin={{ top: 6, right: 8, left: 4, bottom: 0 }}>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="var(--chart-grid)"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="time"
                          tick={{ fontSize: 12, fill: 'var(--ink-muted)' }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          width={42}
                          tick={{ fontSize: 12, fill: 'var(--ink-muted)' }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-subtle)',
                            borderRadius: '8px',
                            fontSize: '12px',
                            color: 'var(--ink-primary)',
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="mttr"
                          name="MTTR (s)"
                          stroke="var(--chart-primary)"
                          strokeWidth={2}
                          fill="var(--chart-primary-fill)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="rounded-[8px] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-4 text-center text-[12.5px] text-[var(--ink-muted)]">
                    No incident timeseries points recorded in this window.
                  </div>
                )}
              </div>
            );
          }

          case 'chaos_trigger_card': {
            return <ChaosTriggerWidget key={`chaos-${idx}`} data={part.data} />;
          }

          case 'skills_catalog_grid': {
            const d = part.data;
            const catalogUrl = d.query
              ? `/skills?q=${encodeURIComponent(d.query)}`
              : '/skills';
            return (
              <div
                key={`skills-${idx}`}
                className="rounded-[12px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-3.5 flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                      <Blocks className="w-4 h-4 text-[var(--ink-muted)]" />
                      <span>
                        skills.sh{d.query ? ` · “${d.query}”` : ' · Recommended'}
                      </span>
                    </span>
                    <StatusPill tone={d.catalog_source === 'live' ? 'ok' : 'crit'}>
                      {d.catalog_source === 'live' ? 'skills.sh live' : 'skills.sh unavailable'}
                    </StatusPill>
                  </div>

                  <Link
                    to={catalogUrl}
                    className="text-[12.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1"
                  >
                    <span>Open full catalog</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                </div>

                {d.catalog_source === 'unavailable' || !d.skills || d.skills.length === 0 ? (
                  <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-5 text-center text-[13px] text-[var(--ink-muted)]">
                    {d.error || 'No live skills returned from skills.sh for this query.'}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5">
                    {d.skills.slice(0, 6).map((skill) => (
                      <SkillCard
                        key={skill.id}
                        skill={skill}
                        onPreview={onPreviewSkill}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          }

          case 'flow_graph_card': {
            const d = part.data;
            return (
              <div key={`flow-${idx}`} className="flex flex-col gap-2">
                <AgenticFlowGraph
                  compact
                  topology={topology}
                  activeIncident={activeIncident}
                  nodesOverride={d.nodes}
                  edgesOverride={d.edges}
                  summaryOverride={d.summary}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-mono tabular-nums text-[var(--ink-muted)]">
                    <GitBranch className="w-3.5 h-3.5" />
                    <span>{d.active_paths ?? d.edges?.length ?? 0} monitored paths</span>
                  </span>
                  <Link
                    to="/topology"
                    className="text-[12.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1"
                  >
                    <span>Open full graph</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            );
          }

          default:
            return null;
        }
      })}
    </div>
  );
};

export default GenUIRenderer;
