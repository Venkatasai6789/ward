import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Copy,
  Play,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { ApiService } from '../services/api';
import { useWard } from '../context/WardContext';
import {
  IncidentPipelineData,
  IncidentTriageData,
  PipelineStepStatus,
  PostMortemData,
} from '../types';
import {
  Button,
  ConfirmModal,
  EmptyState,
  PageHeader,
  SegmentedTabs,
  SkeletonBlock,
  StatusPill,
  TabOption,
  severityToTone,
  statusToTone,
} from '../components/ward/ui';

type DetailTab = 'summary' | 'timeline' | 'remediation' | 'actions';

const VALID_TABS: DetailTab[] = ['summary', 'timeline', 'remediation', 'actions'];

const CANONICAL_STEPS = [
  'Ingest',
  'Vector',
  'Triage',
  'Guardrail',
  'Execute',
  'Verify',
] as const;

interface NormalizedStep {
  index: number;
  label: string;
  time?: string;
  status: PipelineStepStatus;
}

interface NormalizedDetail {
  id: string;
  title: string;
  service: string;
  severity: string;
  status: string;
  mttrLabel: string;
  rootCause: string;
  confidencePct: number;
  runbookCode: string;
  runbookTitle: string;
  similarityPct: number;
  blastRadius: string;
  executiveSummary: string;
  rootCauseAnalysis: string;
  usersAffected: string;
  availabilityImpact: string;
  evidenceSources: string[];
  steps: NormalizedStep[];
  command: string;
  commandCategory: 'SAFE' | 'DESTRUCTIVE';
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  approvalStatus: string;
  terminalOutput: string;
  stderrOutput: string;
  timeline: Array<{ time: string; source: string; event: string }>;
  preventativeMeasures: string[];
  actionItems: string[];
  rawMarkdown?: string | null;
}

function formatUtcClock(raw?: string): string {
  if (!raw) return '—';
  if (/^\d{2}:\d{2}:\d{2}/.test(raw)) return `${raw.slice(0, 8)} UTC`;
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return raw;
  return `${new Date(parsed).toISOString().slice(11, 19)} UTC`;
}

export const IncidentDetailPage: React.FC = () => {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    incidents,
    approvals,
    pushToast,
    refreshAll,
    refreshApprovals,
  } = useWard();

  const rawTab = (searchParams.get('tab') || 'summary').toLowerCase() as DetailTab;
  const activeTab: DetailTab = VALID_TABS.includes(rawTab) ? rawTab : 'summary';

  const setTab = (next: DetailTab) => {
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  const [loading, setLoading] = useState(true);
  const [triage, setTriage] = useState<IncidentTriageData | null>(null);
  const [pipeline, setPipeline] = useState<IncidentPipelineData | null>(null);
  const [postMortem, setPostMortem] = useState<PostMortemData | null>(null);
  const [rawDetails, setRawDetails] = useState<
    Awaited<ReturnType<typeof ApiService.getIncidentDetails>> | null
  >(null);
  const [allRejected, setAllRejected] = useState(false);

  const [copiedMd, setCopiedMd] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [confirmExecuteOpen, setConfirmExecuteOpen] = useState(false);
  const [checkedActions, setCheckedActions] = useState<Record<number, boolean>>({});

  const loadIncident = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    const [triageRes, pipeRes, pmRes, detRes] = await Promise.allSettled([
      ApiService.getIncidentTriage(id),
      ApiService.getIncidentPipeline(id),
      ApiService.getPostMortem(id),
      ApiService.getIncidentDetails(id),
    ]);

    const tVal = triageRes.status === 'fulfilled' ? triageRes.value : null;
    const pVal = pipeRes.status === 'fulfilled' ? pipeRes.value : null;
    const mVal = pmRes.status === 'fulfilled' ? pmRes.value : null;
    const dVal = detRes.status === 'fulfilled' ? detRes.value : null;

    setTriage(tVal);
    setPipeline(pVal);
    setPostMortem(mVal);
    setRawDetails(dVal);
    setAllRejected(!tVal && !pVal && !mVal && !dVal);
    setLoading(false);
  }, [id]);

  useEffect(() => {
    loadIncident();
  }, [loadIncident]);

  const matchingListItem = useMemo(
    () => incidents.find((item) => item.id === id),
    [incidents, id]
  );

  const pendingApproval = useMemo(
    () =>
      approvals.items.find(
        (item) => item.incident_id === id && item.approval_status === 'pending'
      ),
    [approvals.items, id]
  );

  const latestApproval = useMemo(
    () => approvals.items.find((item) => item.incident_id === id),
    [approvals.items, id]
  );

  const detail = useMemo<NormalizedDetail | null>(() => {
    if (allRejected) {
      return null;
    }

    // Merge live API responses
    const rawConf = triage?.confidence_score ?? 0;
    const confidencePct =
      rawConf <= 1 ? Math.round(rawConf * 1000) / 10 : Math.min(100, rawConf);
    const rawSim = triage?.sop_runbook?.cosine_similarity ?? rawConf;
    const similarityPct =
      rawSim <= 1 ? Math.round(rawSim * 1000) / 10 : Math.min(100, rawSim);

    const statusUpper = (
      rawDetails?.incident?.status ||
      triage?.status ||
      matchingListItem?.status ||
      'OPEN'
    ).toUpperCase();

    const isResolved = ['RESOLVED', 'CLOSED', 'VERIFIED'].includes(statusUpper);

    const steps: NormalizedStep[] = CANONICAL_STEPS.map((label, idx) => {
      const apiStep = pipeline?.steps?.[idx];
      if (apiStep) {
        return {
          index: idx + 1,
          label,
          time: apiStep.timestamp || apiStep.time || apiStep.sublabel,
          status: apiStep.status,
        };
      }
      if (isResolved) {
        return { index: idx + 1, label, status: 'completed' };
      }
      const cur = pipeline?.current_step_index ?? 0;
      return {
        index: idx + 1,
        label,
        status: idx < cur ? 'completed' : idx === cur ? 'active' : 'pending',
      };
    });

    const timelineFromPm = postMortem?.timeline?.map((t) => ({
      time: formatUtcClock(t.time),
      source: t.source || 'Pipeline',
      event: t.event,
    }));

    const timelineFromDetails = rawDetails?.timeline?.map((t) => ({
      time: formatUtcClock(t.created_at),
      source: t.actor || t.event_type || 'Ward',
      event: t.description,
    }));

    const command =
      pendingApproval?.command ||
      latestApproval?.command ||
      pipeline?.proposed_command ||
      triage?.remediation_command ||
      '—';

    const categoryRaw = (
      pendingApproval?.command_type ||
      latestApproval?.command_type ||
      pipeline?.category ||
      triage?.guardrail?.action_classification ||
      'SAFE'
    ).toUpperCase();

    const commandCategory: 'SAFE' | 'DESTRUCTIVE' =
      categoryRaw.includes('DESTRUCT') || categoryRaw === 'HIGH' ? 'DESTRUCTIVE' : 'SAFE';

    const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' =
      triage?.risk_level ||
      triage?.guardrail?.risk_level ||
      pipeline?.risk_level ||
      (commandCategory === 'DESTRUCTIVE' ? 'HIGH' : 'LOW');

    const mttrLabel =
      postMortem?.impact?.duration ||
      (typeof triage?.execution_time_seconds === 'number'
        ? `${triage.execution_time_seconds.toFixed(1)}s`
        : '—');

    const stdout =
      latestApproval?.stdout ||
      triage?.remediation_output ||
      postMortem?.terminal_output ||
      (isResolved ? 'No stdout captured.' : 'Awaiting remediation execution.');

    const stderr = latestApproval?.stderr || '';

    return {
      id,
      title:
        rawDetails?.incident?.title ||
        postMortem?.title ||
        triage?.title ||
        matchingListItem?.title ||
        `Incident ${id.slice(0, 10)}`,
      service:
        triage?.service ||
        postMortem?.impact?.service ||
        rawDetails?.incident?.source ||
        matchingListItem?.source ||
        'unknown',
      severity: (
        rawDetails?.incident?.severity ||
        triage?.severity ||
        postMortem?.impact?.severity ||
        matchingListItem?.severity ||
        'UNKNOWN'
      ).toUpperCase(),
      status: statusUpper,
      mttrLabel,
      rootCause:
        triage?.root_cause ||
        postMortem?.root_cause_analysis ||
        rawDetails?.incident?.description ||
        '—',
      confidencePct,
      runbookCode: triage?.sop_runbook?.id || triage?.sop_matched || '—',
      runbookTitle:
        triage?.sop_runbook?.title || triage?.sop_matched || '—',
      similarityPct,
      blastRadius:
        triage?.blast_radius ||
        triage?.guardrail?.blast_radius ||
        '—',
      executiveSummary:
        postMortem?.executive_summary ||
        rawDetails?.incident?.description ||
        triage?.root_cause ||
        '—',
      rootCauseAnalysis:
        postMortem?.root_cause_analysis ||
        triage?.root_cause ||
        '—',
      usersAffected: postMortem?.impact?.users_affected || 'Not measured',
      availabilityImpact: postMortem?.impact?.availability_impact || 'Not measured',
      evidenceSources:
        triage?.evidence_sources && triage.evidence_sources.length > 0
          ? triage.evidence_sources
          : [],
      steps,
      command,
      commandCategory,
      riskLevel,
      approvalStatus:
        pendingApproval?.approval_status ||
        pipeline?.approval_status ||
        triage?.approval_status ||
        (isResolved ? 'approved' : 'pending'),
      terminalOutput: stdout,
      stderrOutput: stderr,
      timeline:
        timelineFromPm && timelineFromPm.length > 0
          ? timelineFromPm
          : timelineFromDetails && timelineFromDetails.length > 0
          ? timelineFromDetails
          : [],
      preventativeMeasures:
        postMortem?.preventative_measures && postMortem.preventative_measures.length > 0
          ? postMortem.preventative_measures
          : [],
      actionItems:
        postMortem?.action_items && postMortem.action_items.length > 0
          ? postMortem.action_items
          : postMortem?.actionItems && postMortem.actionItems.length > 0
          ? postMortem.actionItems
          : [],
      rawMarkdown: postMortem?.postmortem_markdown || rawDetails?.incident?.postmortem,
    };
  }, [
    allRejected,
    id,
    matchingListItem,
    triage,
    pipeline,
    postMortem,
    rawDetails,
    pendingApproval,
    latestApproval,
  ]);

  const canExecute = useMemo(() => {
    if (!detail) return false;
    if (pendingApproval) return true;
    const resolved = ['RESOLVED', 'CLOSED', 'NOMINAL', 'VERIFIED'].includes(detail.status);
    return !resolved;
  }, [detail, pendingApproval]);

  const buildMarkdownReport = useCallback((): string => {
    if (!detail) return '';
    if (detail.rawMarkdown && detail.rawMarkdown.trim()) {
      return detail.rawMarkdown;
    }
    return [
      `# Post-Mortem: ${detail.title}`,
      `- **Incident ID:** ${detail.id}`,
      `- **Service:** ${detail.service}`,
      `- **Severity:** ${detail.severity}`,
      `- **Status:** ${detail.status}`,
      `- **MTTR:** ${detail.mttrLabel}`,
      `- **Runbook:** ${detail.runbookTitle} (${detail.similarityPct.toFixed(1)}%)`,
      '',
      '## Executive Summary',
      detail.executiveSummary,
      '',
      '## Root Cause',
      detail.rootCause,
      '',
      '## Remediation Command',
      '```bash',
      detail.command,
      '```',
      '',
      '## Timeline',
      ...detail.timeline.map((t) => `- \`${t.time}\` **[${t.source}]** ${t.event}`),
      '',
      '## Preventative Controls',
      ...detail.preventativeMeasures.map((m) => `- ${m}`),
      '',
      '## Action Items',
      ...detail.actionItems.map((a) => `- [ ] ${a}`),
    ].join('\n');
  }, [detail]);

  const handleCopyMarkdown = async () => {
    if (!detail) return;
    try {
      await navigator.clipboard.writeText(buildMarkdownReport());
      setCopiedMd(true);
      pushToast({ title: 'Copied post-mortem Markdown', tone: 'ok' });
      setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      pushToast({ title: 'Clipboard unavailable', tone: 'warn' });
    }
  };

  const handleCopyCommand = async () => {
    if (!detail) return;
    try {
      await navigator.clipboard.writeText(detail.command);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // ignore
    }
  };

  const runExecuteOrApprove = async () => {
    if (!detail) return;
    setIsExecuting(true);
    setConfirmExecuteOpen(false);
    try {
      if (pendingApproval) {
        await ApiService.decideApproval(pendingApproval.id, 'approve');
      } else {
        await ApiService.executeRemediation(detail.id);
      }
      pushToast({
        title: pendingApproval ? 'Remediation approved' : 'Remediation executed',
        description: detail.title,
        tone: 'ok',
      });
      await Promise.all([loadIncident(), refreshApprovals(), refreshAll()]);
    } catch (err) {
      pushToast({
        title: 'Execution failed',
        description: err instanceof Error ? err.message : 'Backend unreachable.',
        tone: 'crit',
      });
    } finally {
      setIsExecuting(false);
    }
  };

  const handleTriggerAction = () => {
    if (!detail) return;
    if (detail.commandCategory === 'DESTRUCTIVE' || detail.riskLevel === 'HIGH') {
      setConfirmExecuteOpen(true);
      return;
    }
    runExecuteOrApprove();
  };

  const guardrailChecks = useMemo(() => {
    if (!detail) return [];
    const hasPipeOrChain = /[;|`]|\$\(/.test(detail.command);
    const isDestructive = detail.commandCategory === 'DESTRUCTIVE';
    const requiresHitl = isDestructive || detail.riskLevel === 'HIGH';
    return [
      {
        name: 'AST Shell Syntax & Subshell Check',
        detail: hasPipeOrChain
          ? 'Compound shell operators flagged for review'
          : 'Single deterministic binary invocation verified',
        passed: !hasPipeOrChain,
      },
      {
        name: 'Destructive Token Policy',
        detail: isDestructive
          ? 'State-mutating token requires operator sign-off'
          : 'Zero destructive tokens (rm, drop, delete) detected',
        passed: !isDestructive,
      },
      {
        name: 'Blast Radius Scope',
        detail: detail.blastRadius,
        passed: detail.riskLevel !== 'HIGH',
      },
      {
        name: 'Authorization Gate',
        detail: requiresHitl
          ? `Human-in-the-loop status: ${detail.approvalStatus}`
          : 'Eligible for autonomous dry-run / safe execution',
        passed:
          !requiresHitl ||
          ['approved', 'auto_approved'].includes(detail.approvalStatus.toLowerCase()),
      },
    ];
  }, [detail]);

  if (loading) {
    return (
      <div className="p-5 space-y-4">
        <SkeletonBlock className="h-8 w-80" />
        <SkeletonBlock className="h-4 w-56" />
        <SkeletonBlock className="h-20 w-full rounded-[10px]" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <SkeletonBlock className="h-56 w-full rounded-[10px]" />
          <SkeletonBlock className="h-56 w-full rounded-[10px]" />
        </div>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="flex flex-col min-h-full">
        <PageHeader
          title="Incident unavailable"
          subtitle={id || 'No incident ID provided'}
          actions={
            <Button variant="secondary" onClick={() => navigate('/incidents')}>
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Back to Incidents</span>
            </Button>
          }
        />
        <EmptyState
          title="Incident record not found"
          description="The FastAPI backend or PostgreSQL database did not return this incident. Verify connectivity and retry."
          action={
            <div className="flex items-center gap-2 justify-center">
              <Button variant="secondary" onClick={loadIncident}>
                Retry
              </Button>
              <Button variant="primary" onClick={() => navigate('/incidents')}>
                All incidents
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  const tabOptions: TabOption<DetailTab>[] = [
    { value: 'summary', label: 'Summary' },
    { value: 'timeline', label: 'Timeline', count: detail.timeline.length },
    { value: 'remediation', label: 'Remediation' },
    {
      value: 'actions',
      label: 'Actions',
      count: detail.preventativeMeasures.length + detail.actionItems.length,
    },
  ];

  const shortId = detail.id.startsWith('INC-') ? detail.id : detail.id.slice(0, 10);

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        title={detail.title}
        subtitle={`${shortId} · ${detail.severity} · ${detail.service} · MTTR ${detail.mttrLabel}`}
        actions={
          <>
            <Button variant="secondary" onClick={() => navigate('/incidents')}>
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Back to Incidents</span>
            </Button>
            <Button variant="secondary" onClick={handleCopyMarkdown}>
              {copiedMd ? (
                <Check className="w-3.5 h-3.5 text-[var(--status-ok)]" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{copiedMd ? 'Copied' : 'Copy Markdown'}</span>
            </Button>
            {canExecute && (
              <Button
                variant="primary"
                disabled={isExecuting}
                onClick={handleTriggerAction}
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {isExecuting
                    ? 'Running…'
                    : pendingApproval
                    ? 'Approve & Execute'
                    : 'Execute'}
                </span>
              </Button>
            )}
          </>
        }
      />

      {/* Horizontal 6-Step Pipeline Stepper (Minimal Circles + 1px Connector) */}
      <section
        aria-label="Remediation pipeline stages"
        className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-x-auto"
      >
        <ol className="flex items-center justify-between min-w-[620px]">
          {detail.steps.map((step, idx) => {
            const isDone = step.status === 'completed';
            const isActive = step.status === 'active';
            const nextDone = detail.steps[idx + 1]?.status === 'completed';
            return (
              <React.Fragment key={step.label}>
                <li className="flex items-center gap-2.5 shrink-0">
                  <span
                    className={`w-6 h-6 rounded-full inline-flex items-center justify-center text-[12px] font-mono tabular-nums shrink-0 ${
                      isDone
                        ? 'bg-[var(--bg-inverse)] text-[var(--ink-inverse)]'
                        : isActive
                        ? 'bg-[var(--bg-surface)] border-2 border-[var(--ink-primary)] text-[var(--ink-primary)] font-semibold'
                        : 'bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink-muted)]'
                    }`}
                  >
                    {isDone ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : step.index}
                  </span>
                  <div className="min-w-0">
                    <div
                      className={`text-[13px] font-medium leading-tight ${
                        isDone || isActive
                          ? 'text-[var(--ink-primary)]'
                          : 'text-[var(--ink-muted)]'
                      }`}
                    >
                      {step.label}
                    </div>
                    {step.time && (
                      <div className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)] leading-tight mt-0.5">
                        {step.time}
                      </div>
                    )}
                  </div>
                </li>
                {idx < detail.steps.length - 1 && (
                  <li
                    aria-hidden="true"
                    className="flex-1 mx-3 h-[1px]"
                    style={{
                      backgroundColor:
                        isDone && (nextDone || detail.steps[idx + 1]?.status === 'active')
                          ? 'var(--ink-primary)'
                          : 'var(--border-subtle)',
                    }}
                  />
                )}
              </React.Fragment>
            );
          })}
        </ol>
      </section>

      {/* URL-Synced Tab Strip */}
      <div className="px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          tabs={tabOptions}
          value={activeTab}
          onChange={setTab}
          ariaLabel="Incident diagnostic sections"
        />
        <div className="flex items-center gap-2">
          <StatusPill tone={severityToTone(detail.severity)}>{detail.severity}</StatusPill>
          <StatusPill tone={statusToTone(detail.status)}>{detail.status}</StatusPill>
        </div>
      </div>

      {/* Tab Panels */}
      <div className="flex-1 bg-[var(--bg-surface)]">
        {activeTab === 'summary' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 border-b border-[var(--border-subtle)]">
            {/* Left Column: Root Cause & Executive Summary */}
            <div className="p-5 space-y-5">
              <div>
                <div className="text-[12px] font-medium text-[var(--ink-muted)] mb-1.5">
                  Root cause
                </div>
                <p className="text-[14px] font-medium text-[var(--ink-primary)] leading-relaxed">
                  {detail.rootCause}
                </p>
              </div>

              <div className="pt-4 border-t border-[var(--border-row)]">
                <div className="text-[12px] font-medium text-[var(--ink-muted)] mb-1.5">
                  Executive summary
                </div>
                <p className="text-[13.5px] text-[var(--ink-secondary)] leading-relaxed">
                  {detail.executiveSummary}
                </p>
              </div>

              <div className="pt-4 border-t border-[var(--border-row)]">
                <div className="text-[12px] font-medium text-[var(--ink-muted)] mb-2">
                  Evidence sources
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {detail.evidenceSources.map((src) => (
                    <span
                      key={src}
                      className="inline-flex items-center h-[26px] px-2.5 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)]"
                    >
                      {src}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Right Column: Confidence, Runbook Match, Blast Radius */}
            <div className="border-t lg:border-t-0 lg:border-l border-[var(--border-subtle)] divide-y divide-[var(--border-row)]">
              <div className="p-5 flex items-center justify-between gap-4">
                <div>
                  <div className="text-[12px] font-medium text-[var(--ink-muted)]">
                    Diagnostic confidence
                  </div>
                  <div className="text-[20px] font-semibold tabular-nums text-[var(--ink-primary)] mt-0.5">
                    {detail.confidencePct.toFixed(1)}%
                  </div>
                </div>
                <div className="w-36 h-2 rounded-full bg-[var(--chart-track)] overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.min(100, Math.max(0, detail.confidencePct))}%`,
                      backgroundColor: 'var(--chart-primary)',
                    }}
                  />
                </div>
              </div>

              <div className="p-5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[var(--ink-muted)]">
                    Runbook match
                  </div>
                  <div className="text-[14px] font-medium text-[var(--ink-primary)] mt-0.5 truncate">
                    {detail.runbookTitle}
                  </div>
                </div>
                <StatusPill tone={detail.similarityPct >= 70 ? 'ok' : 'warn'}>
                  {detail.similarityPct.toFixed(1)}% match
                </StatusPill>
              </div>

              <div className="p-5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[var(--ink-muted)]">
                    Blast radius
                  </div>
                  <div className="text-[14px] font-medium text-[var(--ink-primary)] mt-0.5 truncate">
                    {detail.blastRadius}
                  </div>
                </div>
                <StatusPill
                  tone={
                    detail.riskLevel === 'HIGH'
                      ? 'crit'
                      : detail.riskLevel === 'MEDIUM'
                      ? 'warn'
                      : 'ok'
                  }
                >
                  {detail.riskLevel} risk
                </StatusPill>
              </div>

              <div className="p-5 grid grid-cols-2 gap-4">
                <div>
                  <div className="text-[12px] font-medium text-[var(--ink-muted)]">
                    Availability impact
                  </div>
                  <div className="text-[13.5px] font-medium tabular-nums text-[var(--ink-primary)] mt-0.5">
                    {detail.availabilityImpact}
                  </div>
                </div>
                <div>
                  <div className="text-[12px] font-medium text-[var(--ink-muted)]">
                    Workload scope
                  </div>
                  <div className="text-[13.5px] font-medium text-[var(--ink-primary)] mt-0.5 truncate">
                    {detail.usersAffected}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'timeline' && (
          <div className="divide-y divide-[var(--border-row)] border-b border-[var(--border-subtle)]">
            {detail.timeline.map((entry, idx) => (
              <div
                key={`${entry.time}-${idx}`}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 hover:bg-[var(--bg-canvas)] transition-colors"
              >
                <span className="text-[12.5px] font-mono tabular-nums text-[var(--ink-muted)] w-[108px] shrink-0">
                  {entry.time}
                </span>
                <span className="inline-flex items-center justify-center h-[24px] px-2.5 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--ink-secondary)] sm:w-[132px] shrink-0 truncate">
                  {entry.source}
                </span>
                <span className="text-[13.5px] text-[var(--ink-primary)] flex-1">
                  {entry.event}
                </span>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'remediation' && (
          <div className="divide-y divide-[var(--border-subtle)] border-b border-[var(--border-subtle)]">
            {/* CLI Command Block */}
            <div className="p-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                    Remediation command
                  </span>
                  <StatusPill tone={detail.commandCategory === 'DESTRUCTIVE' ? 'crit' : 'ok'}>
                    {detail.commandCategory === 'DESTRUCTIVE' ? 'Destructive' : 'Safe'}
                  </StatusPill>
                </div>
                <Button variant="secondary" size="sm" onClick={handleCopyCommand}>
                  {copiedCmd ? (
                    <Check className="w-3.5 h-3.5 text-[var(--status-ok)]" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedCmd ? 'Copied' : 'Copy CLI'}</span>
                </Button>
              </div>
              <pre className="rounded-[10px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-3.5 text-[13px] font-mono text-[var(--ink-primary)] overflow-x-auto">
                <code>$ {detail.command}</code>
              </pre>
            </div>

            {/* Execution Receipt */}
            <div className="p-5 space-y-2.5">
              <div className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                Execution receipt (stdout / stderr)
              </div>
              <pre className="rounded-[10px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-3.5 text-[12.5px] font-mono text-[var(--ink-secondary)] whitespace-pre-wrap overflow-x-auto">
                {detail.terminalOutput}
                {detail.stderrOutput ? `\n[stderr]\n${detail.stderrOutput}` : ''}
              </pre>
            </div>

            {/* AST Safety Guardrail Checklist */}
            <div className="p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />
                <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  AST safety guardrail checks
                </span>
              </div>
              <div className="rounded-[10px] border border-[var(--border-subtle)] divide-y divide-[var(--border-row)] overflow-hidden">
                {guardrailChecks.map((chk) => (
                  <div
                    key={chk.name}
                    className="px-4 py-3 flex items-center justify-between gap-3 bg-[var(--bg-canvas)]/50"
                  >
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-medium text-[var(--ink-primary)]">
                        {chk.name}
                      </div>
                      <div className="text-[12.5px] text-[var(--ink-muted)] truncate">
                        {chk.detail}
                      </div>
                    </div>
                    <StatusPill tone={chk.passed ? 'ok' : 'warn'}>
                      {chk.passed ? 'Passed' : 'Review'}
                    </StatusPill>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'actions' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 border-b border-[var(--border-subtle)]">
            <div className="p-5">
              <h3 className="text-[13.5px] font-semibold text-[var(--ink-primary)] mb-3">
                Preventative controls
              </h3>
              <ul className="divide-y divide-[var(--border-row)] border border-[var(--border-subtle)] rounded-[10px] overflow-hidden">
                {detail.preventativeMeasures.map((measure, idx) => (
                  <li
                    key={idx}
                    className="px-3.5 py-3 flex items-start gap-3 bg-[var(--bg-canvas)]/40 text-[13.5px] text-[var(--ink-primary)]"
                  >
                    <span className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)] mt-0.5">
                      0{idx + 1}
                    </span>
                    <span>{measure}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="p-5 border-t lg:border-t-0 lg:border-l border-[var(--border-subtle)]">
              <h3 className="text-[13.5px] font-semibold text-[var(--ink-primary)] mb-3">
                Follow-up items
              </h3>
              <ul className="divide-y divide-[var(--border-row)] border border-[var(--border-subtle)] rounded-[10px] overflow-hidden">
                {detail.actionItems.map((item, idx) => {
                  const done = Boolean(checkedActions[idx]);
                  return (
                    <li key={idx} className="bg-[var(--bg-canvas)]/40">
                      <button
                        type="button"
                        onClick={() =>
                          setCheckedActions((prev) => ({ ...prev, [idx]: !prev[idx] }))
                        }
                        className="w-full px-3.5 py-3 flex items-start gap-3 text-left hover:bg-[var(--bg-canvas)] cursor-pointer"
                      >
                        <span
                          className={`mt-0.5 w-4 h-4 rounded-[4px] border inline-flex items-center justify-center shrink-0 ${
                            done
                              ? 'bg-[var(--bg-inverse)] border-[var(--bg-inverse)] text-[var(--ink-inverse)]'
                              : 'bg-[var(--bg-surface)] border-[var(--border-strong)]'
                          }`}
                        >
                          {done && <Check className="w-3 h-3" aria-hidden="true" />}
                        </span>
                        <span
                          className={`text-[13.5px] ${
                            done
                              ? 'line-through text-[var(--ink-muted)]'
                              : 'text-[var(--ink-primary)]'
                          }`}
                        >
                          {item}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
      </div>

      <ConfirmModal
        open={confirmExecuteOpen}
        title="Approve high-impact command?"
        description={`Execute "${detail.command}" on ${detail.service}?`}
        confirmLabel="Approve & Execute"
        confirmVariant="danger"
        onConfirm={runExecuteOrApprove}
        onCancel={() => setConfirmExecuteOpen(false)}
      />
    </div>
  );
};

export default IncidentDetailPage;
