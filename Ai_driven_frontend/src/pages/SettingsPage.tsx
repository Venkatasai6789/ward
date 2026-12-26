import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  Check,
  Copy,
  Mail,
  Moon,
  Send,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { API_BASE_URL, ApiService, WS_BASE_URL } from '../services/api';
import { WardMark } from '../components/ward/WardLogo';
import {
  AvatarChip,
  Button,
  PageHeader,
  SegmentedTabs,
  StatusPill,
} from '../components/ward/ui';
import { useWard } from '../context/WardContext';

type SettingsTab = 'general' | 'notifications' | 'guardrails' | 'connections';

const VALID_TABS: SettingsTab[] = ['general', 'notifications', 'guardrails', 'connections'];

interface GuardrailRuleRow {
  policy: 'Safe Allowlist' | 'Destructive Blocklist';
  pattern: string;
  scope: string;
  gate: 'Auto-execute' | 'Telegram gate';
  tone: 'ok' | 'crit' | 'warn';
}

const GUARDRAIL_POLICY_ROWS: GuardrailRuleRow[] = [
  {
    policy: 'Safe Allowlist',
    pattern: 'df | free | ps | uptime | netstat | ss | curl',
    scope: 'Read-only host & network diagnostics',
    gate: 'Auto-execute',
    tone: 'ok',
  },
  {
    policy: 'Safe Allowlist',
    pattern: 'kubectl rollout restart deployment/<service>',
    scope: 'Zero-downtime rolling pod restart',
    gate: 'Auto-execute',
    tone: 'ok',
  },
  {
    policy: 'Safe Allowlist',
    pattern: 'systemctl restart | docker restart <container>',
    scope: 'Graceful daemon or container recycle',
    gate: 'Auto-execute',
    tone: 'ok',
  },
  {
    policy: 'Safe Allowlist',
    pattern: 'journalctl --vacuum-time=<window>',
    scope: 'Bounded log journal rotation',
    gate: 'Auto-execute',
    tone: 'ok',
  },
  {
    policy: 'Destructive Blocklist',
    pattern: 'rm -rf | rm -f | mkfs | dd if=',
    scope: 'Recursive file removal & raw volume writes',
    gate: 'Telegram gate',
    tone: 'crit',
  },
  {
    policy: 'Destructive Blocklist',
    pattern: 'reboot | shutdown | poweroff | init 0',
    scope: 'Host power state transitions',
    gate: 'Telegram gate',
    tone: 'crit',
  },
  {
    policy: 'Destructive Blocklist',
    pattern: 'DROP TABLE | TRUNCATE TABLE | DROP DATABASE',
    scope: 'Destructive SQL schema or table mutations',
    gate: 'Telegram gate',
    tone: 'crit',
  },
  {
    policy: 'Destructive Blocklist',
    pattern: 'kill -9 | iptables -F | $(...) | eval',
    scope: 'SIGKILL, firewall flush & subshell injection',
    gate: 'Telegram gate',
    tone: 'warn',
  },
];

const EMAIL_STORAGE_KEY = 'ward-oncall-email-v1';

export const SettingsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    isDark,
    setTheme,
    isConnected,
    dryRunDefault,
    setDryRunDefault,
    approvals,
    overview,
    pushToast,
  } = useWard();

  const rawTab = (searchParams.get('tab') || 'general').toLowerCase() as SettingsTab;
  const activeTab: SettingsTab = VALID_TABS.includes(rawTab) ? rawTab : 'general';

  const handleTabChange = (tab: SettingsTab) => {
    setSearchParams({ tab }, { replace: true });
  };

  // Notifications state
  const [recipientEmail, setRecipientEmail] = useState<string>(() => {
    try {
      return localStorage.getItem(EMAIL_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [sendingEmail, setSendingEmail] = useState<boolean>(false);
  const [lastEmailResult, setLastEmailResult] = useState<string | null>(null);

  // Connections /health check state
  const [checkingHealth, setCheckingHealth] = useState<boolean>(false);
  const [healthState, setHealthState] = useState<{
    status: string;
    model: string;
    version: string;
    latencyMs: number;
  } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingEmail(true);
    setLastEmailResult(null);
    try {
      try {
        localStorage.setItem(EMAIL_STORAGE_KEY, recipientEmail.trim());
      } catch {
        // ignore
      }
      const res = await ApiService.sendTestEmail({
        to_email: recipientEmail.trim() || undefined,
        title: 'Ward Verification Alert: Checkout Heap Utilization (SOP-101)',
        severity: 'HIGH',
        service: 'checkout-service',
      });
      const msg =
        res.message ||
        (res.sent ? 'Verification alert dispatched with signed Approve/Decline actions.' : 'Request accepted by backend.');
      setLastEmailResult(msg);
      pushToast({
        title: res.sent === false ? 'Email check completed' : 'Test email sent',
        description: msg,
        tone: res.sent === false ? 'warn' : 'ok',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backend unreachable on port 8000.';
      setLastEmailResult(msg);
      pushToast({
        title: 'Test email failed',
        description: 'Verify FastAPI backend and SMTP credentials in .env.',
        tone: 'warn',
      });
    } finally {
      setSendingEmail(false);
    }
  };

  const handleHealthProbe = async () => {
    setCheckingHealth(true);
    const t0 = performance.now();
    try {
      const res = await ApiService.checkHealth();
      const latencyMs = Math.max(1, Math.round(performance.now() - t0));
      setHealthState({
        status: res.status || 'healthy',
        model: res.model || overview?.inference_engine.model || '—',
        version: res.version || '—',
        latencyMs,
      });
      pushToast({
        title: 'Health probe passed',
        description: `${res.model || '—'} · v${res.version || '—'} (${latencyMs}ms)`,
        tone: 'ok',
      });
    } catch {
      setHealthState({
        status: 'offline',
        model: overview?.inference_engine.model || '—',
        version: '—',
        latencyMs: Math.round(performance.now() - t0),
      });
      pushToast({
        title: 'Health probe unreachable',
        description: `No response from ${API_BASE_URL}/health.`,
        tone: 'warn',
      });
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleCopyApiUrl = async () => {
    try {
      await navigator.clipboard.writeText(API_BASE_URL);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        title="Settings"
        subtitle="Workspace appearance, notifications, guardrails, and connections"
      />

      {/* Segmented Tabs Bar */}
      <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
        <SegmentedTabs
          ariaLabel="Settings sections"
          value={activeTab}
          onChange={handleTabChange}
          tabs={[
            { value: 'general', label: 'General' },
            { value: 'notifications', label: 'Notifications' },
            { value: 'guardrails', label: 'Guardrails' },
            { value: 'connections', label: 'Connections' },
          ]}
        />
      </div>

      {/* GENERAL TAB */}
      {activeTab === 'general' && (
        <div className="divide-y divide-[var(--border-subtle)]">
          {/* Brand Summary */}
          <section className="px-5 py-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--ink-primary)] inline-flex items-center justify-center shrink-0">
                <WardMark size={24} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-[var(--ink-primary)]">
                    Ward
                  </h2>
                  <span className="px-1.5 py-0.5 rounded-[5px] bg-[var(--bg-subtle)] text-[12px] font-mono text-[var(--ink-muted)]">
                    v1.0.0
                  </span>
                </div>
                <p className="text-[13.5px] text-[var(--ink-muted)] mt-0.5">
                  Autonomous SRE triage, pgvector SOP retrieval, and deterministic command gating.
                </p>
              </div>
            </div>

            <StatusPill tone="ok">Production workspace</StatusPill>
          </section>

          {/* Theme Picker Cards */}
          <section className="px-5 py-5">
            <div className="mb-3.5">
              <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">Appearance</h2>
              <p className="text-[13px] text-[var(--ink-muted)] mt-0.5">
                Choose warm alabaster light or obsidian dark workspace surfaces.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 max-w-[560px]">
              {/* Light Theme Card */}
              <button
                type="button"
                onClick={() => setTheme(false)}
                aria-pressed={!isDark}
                className={`ward-press rounded-[12px] p-3.5 text-left border cursor-pointer ${
                  !isDark
                    ? 'border-[var(--ink-primary)] bg-[var(--bg-surface)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="h-[68px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--w-stone-100)] p-2.5 flex flex-col justify-between mb-3">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[var(--w-ink-900)]" />
                    <span className="h-2 w-16 rounded-[4px] bg-[var(--w-stone-300)]" />
                  </div>
                  <div className="h-5 rounded-[5px] bg-[var(--w-stone-50)] border border-[var(--w-stone-300)]" />
                </div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-[14px] font-medium text-[var(--ink-primary)]">
                    <Sun className="w-4 h-4 text-[var(--ink-secondary)]" />
                    <span>Light · Alabaster</span>
                  </span>
                  {!isDark && <Check className="w-4 h-4 text-[var(--status-ok)]" />}
                </div>
              </button>

              {/* Dark Theme Card */}
              <button
                type="button"
                onClick={() => setTheme(true)}
                aria-pressed={isDark}
                className={`ward-press rounded-[12px] p-3.5 text-left border cursor-pointer ${
                  isDark
                    ? 'border-[var(--ink-primary)] bg-[var(--bg-surface)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="h-[68px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--w-ink-900)] p-2.5 flex flex-col justify-between mb-3">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[var(--w-stone-100)]" />
                    <span className="h-2 w-16 rounded-[4px] bg-[var(--w-ink-700)]" />
                  </div>
                  <div className="h-5 rounded-[5px] bg-[var(--w-ink-700)]/45 border border-[var(--w-ink-700)]" />
                </div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-[14px] font-medium text-[var(--ink-primary)]">
                    <Moon className="w-4 h-4 text-[var(--ink-secondary)]" />
                    <span>Dark · Obsidian</span>
                  </span>
                  {isDark && <Check className="w-4 h-4 text-[var(--status-ok)]" />}
                </div>
              </button>
            </div>
          </section>

          {/* Dry-Run Default Toggle */}
          <section className="px-5 py-5 flex items-center justify-between gap-4">
            <div className="max-w-[520px]">
              <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                Dry-run default mode
              </h2>
              <p className="text-[13px] text-[var(--ink-muted)] mt-0.5">
                Record command execution plans and safety receipts without mutating host state during Chaos Lab runs.
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={dryRunDefault}
              aria-label="Toggle dry-run default mode"
              onClick={() => {
                const next = !dryRunDefault;
                setDryRunDefault(next);
                pushToast({
                  title: next ? 'Dry-run enabled' : 'Live execution enabled',
                  description: next
                    ? 'Simulations will execute in non-destructive dry-run mode.'
                    : 'Safe commands will execute directly against configured runners.',
                  tone: next ? 'ok' : 'warn',
                });
              }}
              className={`ward-press w-[46px] h-[26px] rounded-full p-[3px] transition-colors cursor-pointer shrink-0 inline-flex items-center ${
                dryRunDefault
                  ? 'bg-[var(--bg-inverse)] justify-end'
                  : 'bg-[var(--bg-subtle)] border border-[var(--border-strong)] justify-start'
              }`}
            >
              <span
                className={`w-[20px] h-[20px] rounded-full ${
                  dryRunDefault ? 'bg-[var(--ink-inverse)]' : 'bg-[var(--ink-muted)]'
                }`}
              />
            </button>
          </section>
        </div>
      )}

      {/* NOTIFICATIONS TAB */}
      {activeTab === 'notifications' && (
        <div className="divide-y divide-[var(--border-subtle)]">
          <section className="px-5 py-5">
            <div className="mb-3.5">
              <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                On-call incident email
              </h2>
              <p className="text-[13px] text-[var(--ink-muted)] mt-0.5">
                Dispatch a live HTML alert email with signed one-click Approve and Decline action links.
              </p>
            </div>

            <form onSubmit={handleSendTestEmail} className="flex flex-wrap items-center gap-2.5 max-w-[580px]">
              <div className="relative flex-1 min-w-[240px]">
                <Mail
                  className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="email"
                  value={recipientEmail}
                  onChange={(e) => setRecipientEmail(e.target.value)}
                  placeholder="oncall-sre@company.com (uses ONCALL_EMAIL if blank)"
                  aria-label="Recipient email address"
                  className="w-full h-[34px] pl-8 pr-3 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
                />
              </div>

              <Button type="submit" variant="primary" disabled={sendingEmail}>
                <Send className="w-3.5 h-3.5" />
                <span>{sendingEmail ? 'Sending…' : 'Send test email'}</span>
              </Button>
            </form>

            {lastEmailResult && (
              <p className="mt-2.5 text-[12.5px] font-mono text-[var(--ink-secondary)]">
                {lastEmailResult}
              </p>
            )}
          </section>

          <section className="px-5 py-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                  Telegram approval gate
                </h2>
                <StatusPill tone={approvals.source === 'postgres' ? 'ok' : 'warn'}>
                  {approvals.source === 'postgres' ? 'Polling active' : 'Standby'}
                </StatusPill>
              </div>
              <p className="text-[13px] text-[var(--ink-muted)] mt-1">
                Destructive commands pause for interactive Telegram operator confirmation ({approvals.counts.pending} pending).
              </p>
            </div>

            <Button variant="secondary" onClick={() => navigate('/approvals')}>
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Open approval queue</span>
            </Button>
          </section>
        </div>
      )}

      {/* GUARDRAILS TAB */}
      {activeTab === 'guardrails' && (
        <div className="flex flex-col">
          <div className="px-5 py-4 border-b border-[var(--border-row)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                Deterministic Command Classification Policy
              </h2>
              <p className="text-[13px] text-[var(--ink-muted)] mt-0.5">
                Compound chains (&&, ||, ;, |) are split and evaluated individually; unknown patterns default to Telegram gate.
              </p>
            </div>
            <StatusPill tone="info">Phase 4 SafetyGuard</StatusPill>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-row)] text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--ink-muted)]">
                  <th className="py-2.5 pl-5 pr-3">Policy</th>
                  <th className="py-2.5 px-3">Pattern</th>
                  <th className="py-2.5 px-3">Operational scope</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Gate action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-row)]">
                {GUARDRAIL_POLICY_ROWS.map((row) => (
                  <tr key={row.pattern} className="hover:bg-[var(--bg-subtle)]/45">
                    <td className="py-3 pl-5 pr-3 text-[13.5px] font-medium text-[var(--ink-primary)] whitespace-nowrap">
                      {row.policy}
                    </td>
                    <td className="py-3 px-3">
                      <code className="text-[12.5px] font-mono text-[var(--ink-primary)] bg-[var(--bg-subtle)]/80 px-2 py-0.5 rounded-[5px]">
                        {row.pattern}
                      </code>
                    </td>
                    <td className="py-3 px-3 text-[13px] text-[var(--ink-secondary)]">
                      {row.scope}
                    </td>
                    <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                      <StatusPill tone={row.tone}>{row.gate}</StatusPill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CONNECTIONS TAB */}
      {activeTab === 'connections' && (
        <div className="divide-y divide-[var(--border-row)]">
          {/* API Base URL */}
          <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[14px] font-medium text-[var(--ink-primary)]">API Base URL</div>
              <div className="text-[12.5px] text-[var(--ink-muted)] mt-0.5">
                Configured via VITE_API_BASE_URL
              </div>
            </div>
            <div className="flex items-center gap-2">
              <code className="h-[32px] px-2.5 rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12.5px] font-mono text-[var(--ink-primary)] inline-flex items-center">
                {API_BASE_URL}
              </code>
              <Button variant="secondary" size="sm" onClick={handleCopyApiUrl}>
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-[var(--status-ok)]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedUrl ? 'Copied' : 'Copy'}</span>
              </Button>
            </div>
          </div>

          {/* WebSocket Live Stream */}
          <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[14px] font-medium text-[var(--ink-primary)]">
                WebSocket event stream
              </div>
              <div className="text-[12.5px] font-mono text-[var(--ink-muted)] mt-0.5">
                {WS_BASE_URL}/api/v1/ws/events
              </div>
            </div>
            <StatusPill tone={isConnected ? 'ok' : 'warn'}>
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: isConnected ? 'var(--status-ok)' : 'var(--status-warn)' }}
                aria-hidden="true"
              />
              <span>{isConnected ? 'Connected' : 'Standby'}</span>
            </StatusPill>
          </div>

          {/* /health Check Row */}
          <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[14px] font-medium text-[var(--ink-primary)]">
                Engine health &amp; model probe
              </div>
              <div className="text-[12.5px] font-mono text-[var(--ink-muted)] mt-0.5">
                {healthState
                  ? `status: ${healthState.status} · model: ${healthState.model} · v${healthState.version} (${healthState.latencyMs}ms)`
                  : `Model: ${overview?.inference_engine.model || '—'} · GET /health`}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {healthState && (
                <StatusPill tone={healthState.status === 'healthy' ? 'ok' : 'warn'}>
                  {healthState.model} · v{healthState.version}
                </StatusPill>
              )}
              <Button variant="secondary" onClick={handleHealthProbe} disabled={checkingHealth}>
                <Activity className="w-3.5 h-3.5" />
                <span>{checkingHealth ? 'Checking…' : 'Check /health'}</span>
              </Button>
            </div>
          </div>

          {/* Active Operator Shift Row */}
          <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[14px] font-medium text-[var(--ink-primary)]">
                Active operator shift
              </div>
              <div className="text-[12.5px] text-[var(--ink-muted)] mt-0.5">
                Primary On-Call SRE · Telegram &amp; SMTP escalation rotation
              </div>
            </div>

            <div className="flex items-center gap-3">
              <AvatarChip name="Venkat · SRE Lead" index={0} />
              <StatusPill tone="ok">On shift</StatusPill>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SettingsPage;
