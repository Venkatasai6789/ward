import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  ArrowUp,
  Blocks,
  Clock,
  GitBranch,
  History,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  AgentChatMessage,
  AgentSession,
  GenUIPart,
  SkillItem,
} from '../types';
import { AgentAuraEmblem } from '../components/ward/WardLogo';
import { Button, IconTile, StatusPill } from '../components/ward/ui';
import { GenUIRenderer } from '../components/genui/GenUIRenderer';
import { SkillDetailDrawer } from '../components/genui/SkillCard';
import { useWard } from '../context/WardContext';
import { ApiService } from '../services/api';

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning, Venkat';
  if (hour < 17) return 'Good afternoon, Venkat';
  return 'Good evening, Venkat';
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function stripMarkdownForPreview(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*`_|>-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function flattenPartsToText(parts: GenUIPart[]): string {
  return parts
    .map((p) => {
      if (p.type === 'text') return p.text;
      if (p.type === 'incident_summary_card') return `${p.data.incident_id}: ${p.data.title}`;
      if (p.type === 'skills_catalog_grid') return `skills.sh results for ${p.data.query || 'featured'}`;
      if (p.type === 'flow_graph_card') return p.data.summary;
      if (p.type === 'data_table_card') return `${p.data.title} (${p.data.rows.length} rows)`;
      if (p.type === 'command_block_card') return `${p.data.title}: ${p.data.command}`;
      if (p.type === 'steps_checklist_card') return `${p.data.title} (${p.data.steps.length} steps)`;
      if (p.type === 'action_chips') return '';
      return p.type;
    })
    .join(' ')
    .slice(0, 240);
}

const HERO_CARDS = [
  {
    id: 'investigate',
    title: 'Investigate status',
    subtitle: 'Check live incidents, alerts, and triage',
    prompt: 'Investigate current cluster status, active incidents, and triage pipeline',
    icon: Activity,
  },
  {
    id: 'flow',
    title: 'Inspect flow & SLOs',
    subtitle: 'Query live service flow and MTTR metrics',
    prompt: 'Render the directed service flow graph and 24h SLO MTTR metrics',
    icon: GitBranch,
  },
  {
    id: 'skills',
    title: 'Discover skills',
    subtitle: 'Search live skills.sh for React, K8s, or security',
    prompt: 'Search skills.sh for Kubernetes, Postgres, and React agent skills',
    icon: Blocks,
  },
];

const COMPOSER_CHIPS = [
  { label: 'Skills', prompt: 'Search skills.sh for Kubernetes, security, and React skills' },
  { label: 'Flow graph', prompt: 'Render the live service flow graph and active paths' },
  { label: 'Status', prompt: 'Investigate current cluster incident status and triage pipeline' },
  { label: 'Approvals', prompt: 'Show pending human-in-the-loop approvals' },
  { label: 'Chaos Lab', prompt: 'List available Chaos Lab fault injection scenarios' },
];

export const AgentHomePage: React.FC = () => {
  const {
    overview,
    backendStatus,
    apiError,
    activeIncident,
    alerts,
    approvals,
    attachedSkills,
    sessions,
    activeSessionId,
    setActiveSessionId,
    upsertSession,
    createSession,
    deleteSession,
  } = useWard();

  const [searchParams, setSearchParams] = useSearchParams();
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sessionFilter, setSessionFilter] = useState('');
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [previewSkill, setPreviewSkill] = useState<SkillItem | null>(null);

  const scrollEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const handledQueryRef = useRef<string | null>(null);

  const activeSession = useMemo<AgentSession>(() => {
    return (
      sessions.find((s) => s.id === activeSessionId) ||
      sessions[0] || {
        id: 'sess-default',
        title: 'New session',
        preview: 'Query live incidents, runbooks, or skills.sh',
        updatedAt: new Date().toISOString(),
        tag: 'Agent',
        messages: [],
      }
    );
  }, [sessions, activeSessionId]);

  const filteredSessions = useMemo(() => {
    const q = sessionFilter.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.preview.toLowerCase().includes(q) ||
        s.tag.toLowerCase().includes(q)
    );
  }, [sessions, sessionFilter]);

  const unresolvedCount = useMemo(() => {
    if (typeof overview?.active_incidents?.total_unresolved === 'number') {
      return overview.active_incidents.total_unresolved;
    }
    const openInc =
      activeIncident &&
      !['CLOSED', 'RESOLVED', 'NOMINAL'].includes((activeIncident.status || '').toUpperCase())
        ? 1
        : 0;
    const firingAlerts = alerts.filter((a) =>
      ['ACTIVE', 'FIRING', 'OPEN'].includes((a.status || '').toUpperCase())
    ).length;
    return Math.max(openInc, firingAlerts);
  }, [overview, activeIncident, alerts]);

  const clusterStatusMeta = useMemo<{ label: string; color: string }>(() => {
    if (backendStatus === 'offline') {
      return { label: 'API offline', color: 'var(--status-crit)' };
    }
    if (backendStatus === 'degraded') {
      return { label: 'DB unreachable', color: 'var(--status-warn)' };
    }
    const health = (overview?.cluster_health || '').toUpperCase();
    if (health === 'CRITICAL') return { label: 'Critical', color: 'var(--status-crit)' };
    if (health === 'DEGRADED' || unresolvedCount > 0) {
      return { label: 'Degraded', color: 'var(--status-warn)' };
    }
    return { label: 'Operational', color: 'var(--status-ok)' };
  }, [backendStatus, overview, unresolvedCount]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeSession.messages.length, isSending]);

  const handleSendPrompt = useCallback(
    async (rawText: string) => {
      const prompt = rawText.trim();
      if (!prompt || isSending) return;

      setInput('');
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }

      const nowIso = new Date().toISOString();
      const userMsg: AgentChatMessage = {
        id: `msg-u-${Date.now()}`,
        role: 'user',
        createdAt: nowIso,
        parts: [{ type: 'text', text: prompt }],
      };

      const nextTitle =
        activeSession.messages.length === 0
          ? prompt.length > 42
            ? `${prompt.slice(0, 42)}…`
            : prompt
          : activeSession.title;

      const optimisticMessages = [...activeSession.messages, userMsg];
      const optimisticSession: AgentSession = {
        ...activeSession,
        title: nextTitle,
        preview: prompt,
        updatedAt: nowIso,
        messages: optimisticMessages,
      };
      upsertSession(optimisticSession);
      setIsSending(true);

      try {
        const historyPayload = optimisticMessages.slice(-12).map((m) => ({
          role: m.role,
          content: flattenPartsToText(m.parts),
        }));

        const res = await ApiService.sendAgentChat({
          messages: historyPayload,
          session_id: activeSession.id,
          context_incident_id: activeIncident?.incidentId || undefined,
          attached_skills: attachedSkills.map((s) => `${s.name} (${s.owner}/${s.repo})`),
        });

        const assistantMsg: AgentChatMessage = {
          id: res.reply_id || `msg-a-${Date.now()}`,
          role: 'assistant',
          createdAt: res.created_at || new Date().toISOString(),
          mode: res.mode || 'tool-router',
          toolsUsed: Array.isArray(res.tools_used) ? res.tools_used : [],
          parts:
            Array.isArray(res.parts) && res.parts.length > 0
              ? res.parts
              : [{ type: 'text', text: 'Completed live query with zero results.' }],
        };

        upsertSession({
          ...optimisticSession,
          preview: stripMarkdownForPreview(flattenPartsToText(assistantMsg.parts)).slice(0, 90) || prompt,
          updatedAt: new Date().toISOString(),
          messages: [...optimisticMessages, assistantMsg],
        });
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'Unable to reach POST /api/v1/agent/chat';
        const errorMsg: AgentChatMessage = {
          id: `msg-err-${Date.now()}`,
          role: 'assistant',
          createdAt: new Date().toISOString(),
          mode: 'error',
          retryPrompt: prompt,
          parts: [
            {
              type: 'text',
              text: `Ward backend could not process this request (${detail}). Verify FastAPI is running on port 8000 and retry.`,
            },
          ],
        };

        upsertSession({
          ...optimisticSession,
          preview: 'Backend request failed',
          updatedAt: new Date().toISOString(),
          messages: [...optimisticMessages, errorMsg],
        });
      } finally {
        setIsSending(false);
      }
    },
    [
      isSending,
      activeSession,
      upsertSession,
      attachedSkills,
      activeIncident,
    ]
  );

  // Auto-run ?q= parameter when navigated from SkillsPage or deep links
  useEffect(() => {
    const qParam = searchParams.get('q')?.trim();
    if (qParam && handledQueryRef.current !== qParam) {
      handledQueryRef.current = qParam;
      const next = new URLSearchParams(searchParams);
      next.delete('q');
      setSearchParams(next, { replace: true });
      handleSendPrompt(qParam);
    }
  }, [searchParams, setSearchParams, handleSendPrompt]);

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(e.target.scrollHeight, 136)}px`;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendPrompt(input);
    }
  };

  const renderHistoryRailContent = (closeOnSelect = false) => (
    <div className="flex flex-col h-full">
      <div className="px-4 pt-4 pb-3 border-b border-[var(--border-subtle)] flex flex-col gap-3 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2">
            <span className="w-7 h-7 rounded-[7px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] inline-flex items-center justify-center text-[var(--ink-secondary)]">
              <History className="w-3.5 h-3.5" />
            </span>
            <h2 className="text-[14.5px] font-semibold text-[var(--ink-primary)]">History</h2>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="px-2 py-0.5 rounded-[5px] bg-[var(--bg-subtle)] text-[12px] font-mono tabular-nums text-[var(--ink-secondary)]">
              {sessions.length}
            </span>
            {closeOnSelect && (
              <button
                type="button"
                onClick={() => setMobileHistoryOpen(false)}
                aria-label="Close session history"
                className="w-7 h-7 rounded-[7px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="h-[32px] px-2.5 rounded-[9px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus-within:border-[var(--border-strong)] flex items-center gap-2">
          <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          <input
            type="text"
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value)}
            placeholder="Filter sessions…"
            aria-label="Filter sessions"
            className="w-full bg-transparent text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none"
          />
          {sessionFilter && (
            <button
              type="button"
              onClick={() => setSessionFilter('')}
              aria-label="Clear filter"
              className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 flex flex-col gap-1">
        {filteredSessions.length === 0 ? (
          <div className="py-10 px-4 text-center text-[13px] text-[var(--ink-muted)]">
            No matching sessions.
          </div>
        ) : (
          filteredSessions.map((sess) => {
            const active = sess.id === activeSession.id;
            return (
              <div
                key={sess.id}
                className={`group relative rounded-[10px] px-3 py-2.5 transition-colors ${
                  active
                    ? 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
                    : 'hover:bg-[var(--bg-canvas)] text-[var(--ink-secondary)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveSessionId(sess.id);
                    if (closeOnSelect) setMobileHistoryOpen(false);
                  }}
                  className="w-full text-left flex flex-col gap-0.5 pr-6 cursor-pointer"
                >
                  <span className="text-[13.5px] font-medium text-[var(--ink-primary)] truncate">
                    {sess.title}
                  </span>
                  <span className="text-[12.5px] text-[var(--ink-muted)] truncate">
                    {sess.preview}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-mono tabular-nums text-[var(--ink-muted)] mt-1">
                    <Clock className="w-3 h-3" />
                    <span>{formatRelativeTime(sess.updatedAt)}</span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteSession(sess.id);
                  }}
                  aria-label={`Delete session ${sess.title}`}
                  title="Delete session"
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 absolute top-2.5 right-2 w-6 h-6 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--status-crit)] hover:bg-[var(--bg-surface)] transition-opacity cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="p-3.5 border-t border-[var(--border-subtle)] shrink-0">
        <button
          type="button"
          onClick={() => {
            createSession();
            if (closeOnSelect) setMobileHistoryOpen(false);
          }}
          className="ward-press w-full h-[38px] rounded-full bg-[var(--bg-inverse)] text-[var(--ink-inverse)] text-[13.5px] font-medium inline-flex items-center justify-center gap-2 hover:opacity-90 cursor-pointer"
          style={{ boxShadow: 'var(--shadow-btn-primary)' }}
        >
          <Plus className="w-4 h-4" />
          <span>Create new session</span>
        </button>
      </div>
    </div>
  );

  const isEmpty = activeSession.messages.length === 0;

  return (
    <div className="h-full flex min-h-0 bg-[var(--bg-canvas)] relative overflow-hidden">
      {/* ==================== Center Agent Stage ==================== */}
      <section
        aria-label="Ward Agent Workspace"
        className="flex-1 flex flex-col min-w-0 h-full relative"
      >
        {/* Mobile/Tablet History Toggle Pill (< xl) */}
        <div className="xl:hidden px-4 pt-3 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={() => setMobileHistoryOpen(true)}
            className="ward-press h-[32px] px-3 rounded-[9px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[13px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            <span>History</span>
            <span className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)]">
              {sessions.length}
            </span>
          </button>
        </div>

        {/* Scrollable Stage Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6">
          {isEmpty ? (
            <div className="min-h-full flex flex-col items-center justify-center py-8 max-w-[780px] mx-auto">
              <AgentAuraEmblem size={72} />

              <h1 className="text-[28px] sm:text-[30px] font-semibold tracking-[-0.03em] leading-[1.18] text-[var(--ink-primary)] mt-5 text-center">
                {getTimeGreeting()}
              </h1>

              <div className="mt-2 inline-flex flex-wrap items-center justify-center gap-2 text-[13.5px] text-[var(--ink-muted)] tabular-nums">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: clusterStatusMeta.color }}
                  />
                  <span className="font-medium text-[var(--ink-secondary)]">
                    {clusterStatusMeta.label}
                  </span>
                </span>
                {backendStatus === 'online' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {unresolvedCount} active incident{unresolvedCount === 1 ? '' : 's'}
                    </span>
                  </>
                )}
                {approvals.counts.pending > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <Link
                      to="/approvals"
                      className="inline-flex items-center gap-1 text-[var(--status-warn)] font-medium hover:underline"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{approvals.counts.pending} pending approval</span>
                    </Link>
                  </>
                )}
              </div>

              {backendStatus !== 'online' && apiError && (
                <div
                  className="mt-4 max-w-[540px] rounded-[10px] px-3.5 py-2 border text-[12.5px] text-[var(--ink-secondary)] inline-flex items-center gap-2"
                  style={{
                    backgroundColor: backendStatus === 'offline' ? 'var(--status-crit-bg)' : 'var(--status-warn-bg)',
                    borderColor: backendStatus === 'offline' ? 'var(--status-crit-border)' : 'var(--status-warn-border)',
                  }}
                >
                  <AlertCircle
                    className="w-4 h-4 shrink-0"
                    style={{
                      color: backendStatus === 'offline' ? 'var(--status-crit)' : 'var(--status-warn)',
                    }}
                  />
                  <span className="truncate">{apiError}</span>
                </div>
              )}

              <div className="mt-8 w-full grid grid-cols-1 sm:grid-cols-3 gap-3">
                {HERO_CARDS.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => handleSendPrompt(card.prompt)}
                      className="ward-press rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] p-4 text-left flex flex-col justify-between gap-3 cursor-pointer"
                    >
                      <IconTile>
                        <Icon className="w-4 h-4" />
                      </IconTile>
                      <div>
                        <div className="text-[14px] font-semibold text-[var(--ink-primary)]">
                          {card.title}
                        </div>
                        <p className="text-[12.5px] text-[var(--ink-muted)] mt-1 leading-snug">
                          {card.subtitle}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="max-w-[820px] mx-auto py-6 flex flex-col gap-6">
              {activeSession.messages.map((msg) => {
                if (msg.role === 'user') {
                  const userText = msg.parts
                    .filter((p): p is Extract<GenUIPart, { type: 'text' }> => p.type === 'text')
                    .map((p) => p.text)
                    .join('\n');
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-[14px] bg-[var(--bg-subtle)] px-4 py-2.5 text-[14.5px] leading-[1.5] text-[var(--ink-primary)] whitespace-pre-wrap">
                        {userText}
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={msg.id} className="flex items-start gap-3 min-w-0">
                    <AgentAuraEmblem size={24} className="shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0 flex flex-col gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                          Ward
                        </span>
                        {msg.mode === 'error' && (
                          <StatusPill tone="crit">Connection error</StatusPill>
                        )}
                        {msg.mode === 'gemini' && (
                          <StatusPill tone="info">Gemini SRE</StatusPill>
                        )}
                        {msg.mode === 'tool-router' && (
                          <StatusPill tone="neutral">Live tool router</StatusPill>
                        )}
                      </div>
                      {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[12px] text-[var(--ink-muted)]">Sources:</span>
                          {msg.toolsUsed.map((t, tIdx) => (
                            <span
                              key={`${t.name}-${tIdx}`}
                              title={t.summary}
                              className="inline-flex items-center gap-1.5 h-[22px] px-2 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-mono text-[var(--ink-secondary)]"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{
                                  backgroundColor: t.ok ? 'var(--status-ok)' : 'var(--status-warn)',
                                }}
                              />
                              <span>{t.name}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      <GenUIRenderer
                        parts={msg.parts}
                        onPromptClick={handleSendPrompt}
                        onPreviewSkill={setPreviewSkill}
                      />
                      {msg.mode === 'error' && msg.retryPrompt && (
                        <div className="pt-1">
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={isSending}
                            onClick={() => handleSendPrompt(msg.retryPrompt!)}
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Retry</span>
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {isSending && (
                <div className="flex items-center gap-3">
                  <AgentAuraEmblem size={24} className="shrink-0 animate-pulse" />
                  <span className="text-[13.5px] text-[var(--ink-muted)]">Querying platform…</span>
                </div>
              )}

              <div ref={scrollEndRef} />
            </div>
          )}
        </div>

        {/* ==================== Anchored Bottom Pill Composer ==================== */}
        <div className="shrink-0 px-4 sm:px-6 pb-4 pt-2 bg-[var(--bg-canvas)]">
          <div className="max-w-[820px] mx-auto flex flex-col gap-2">
            <div
              className="rounded-[16px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus-within:border-[var(--border-strong)] px-3.5 pt-3 pb-2.5 flex flex-col gap-2.5 transition-colors"
              style={{ boxShadow: 'var(--shadow-pill)' }}
            >
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={handleTextareaChange}
                onKeyDown={handleKeyDown}
                placeholder="Ask Ward to check live incidents, runbooks, or search skills.sh…"
                aria-label="Message Ward Agent"
                className="w-full bg-transparent text-[14.5px] leading-[1.5] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] resize-none outline-none max-h-[136px]"
              />

              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {COMPOSER_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      disabled={isSending}
                      onClick={() => handleSendPrompt(chip.prompt)}
                      className="ward-press h-[26px] px-2.5 rounded-[7px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer disabled:opacity-50"
                    >
                      {chip.label}
                    </button>
                  ))}

                  {attachedSkills.length > 0 && (
                    <Link
                      to="/skills?tab=attached"
                      className="h-[26px] px-2.5 rounded-[7px] border border-[var(--status-ok-border)] bg-[var(--status-ok-bg)] text-[12px] font-medium text-[var(--status-ok)] inline-flex items-center gap-1 tabular-nums"
                    >
                      <Blocks className="w-3 h-3" />
                      <span>
                        {attachedSkills.length} skill{attachedSkills.length === 1 ? '' : 's'}
                      </span>
                    </Link>
                  )}
                </div>

                <button
                  type="button"
                  disabled={!input.trim() || isSending}
                  onClick={() => handleSendPrompt(input)}
                  aria-label="Send message"
                  className="ward-press w-[32px] h-[32px] rounded-full bg-[var(--bg-inverse)] text-[var(--ink-inverse)] inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== Right-Hand Session History Rail (Desktop xl:) ==================== */}
      <aside
        aria-label="Session history"
        className="hidden xl:flex flex-col w-[276px] shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] h-full"
      >
        {renderHistoryRailContent(false)}
      </aside>

      {/* Mobile / Tablet Slide-Over History Rail */}
      {mobileHistoryOpen && (
        <div
          className="fixed inset-0 z-40 xl:hidden flex justify-end backdrop-blur-[2px]"
          style={{ backgroundColor: 'rgba(17, 18, 20, 0.36)' }}
          onClick={() => setMobileHistoryOpen(false)}
        >
          <aside
            aria-label="Session history drawer"
            onClick={(e) => e.stopPropagation()}
            className="w-[288px] max-w-[86vw] h-full bg-[var(--bg-surface)] border-l border-[var(--border-subtle)]"
            style={{ boxShadow: 'var(--shadow-popover)' }}
          >
            {renderHistoryRailContent(true)}
          </aside>
        </div>
      )}

      {/* Inline SKILL.md Preview Drawer */}
      <SkillDetailDrawer skill={previewSkill} onClose={() => setPreviewSkill(null)} />
    </div>
  );
};

export default AgentHomePage;
