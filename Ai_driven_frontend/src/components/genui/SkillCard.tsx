import React, { useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { SkillItem, SkillTrustLevel } from '../../types';
import { Button, DrawerSheet, PillTone, StatusPill } from '../ward/ui';
import { useWard } from '../../context/WardContext';

const numberFormatter = new Intl.NumberFormat('en-US');

export function formatInstallCount(installs: number): string {
  return numberFormatter.format(Math.max(0, Math.round(installs || 0)));
}

export function resolveSkillTrust(skill: SkillItem): {
  level: SkillTrustLevel;
  tone: PillTone;
  label: string;
} {
  if (skill.trust_level === 'caution' || (skill.installs ?? 0) < 100) {
    return {
      level: 'caution',
      tone: 'warn',
      label: 'Caution · low installs',
    };
  }
  if (skill.trust_level === 'verified') {
    return {
      level: 'verified',
      tone: 'ok',
      label: 'Verified',
    };
  }
  return {
    level: 'community',
    tone: 'info',
    label: 'Community',
  };
}

export function getSkillCliCommand(skill: SkillItem): string {
  if (skill.install_command && skill.install_command.trim().length > 0) {
    return skill.install_command.trim();
  }
  return `npx skills add ${skill.owner}/${skill.repo} --skill ${skill.slug}`;
}

export function getSafeSkillUrl(skill: SkillItem): string {
  if (
    skill.url &&
    (skill.url.startsWith('https://') || skill.url.startsWith('http://'))
  ) {
    return skill.url;
  }
  return `https://skills.sh/${encodeURIComponent(skill.owner)}/${encodeURIComponent(
    skill.repo
  )}/${encodeURIComponent(skill.slug)}`;
}

/* ========================= SkillCard ========================= */

export interface SkillCardProps {
  skill: SkillItem;
  onPreview?: (skill: SkillItem) => void;
}

export const SkillCard: React.FC<SkillCardProps> = ({ skill, onPreview }) => {
  const { attachedSkills, toggleAttachSkill, pushToast } = useWard();
  const [copied, setCopied] = useState(false);

  const isAttached = attachedSkills.some((s) => s.id === skill.id);
  const trust = resolveSkillTrust(skill);
  const cliCommand = getSkillCliCommand(skill);

  const handleCopyCli = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(cliCommand);
      setCopied(true);
      pushToast({
        title: 'CLI command copied',
        description: cliCommand,
        tone: 'neutral',
      });
      setTimeout(() => setCopied(false), 1800);
    } catch {
      pushToast({
        title: 'Clipboard unavailable',
        description: cliCommand,
        tone: 'warn',
      });
    }
  };

  return (
    <article className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] p-3.5 flex flex-col justify-between gap-3 transition-colors">
      <div className="flex flex-col gap-2">
        {/* Top Metadata Row: Trust Badge + Category (keeps titles unclipped) */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StatusPill tone={trust.tone} className="shrink-0">
            {trust.level === 'verified' && <ShieldCheck className="w-3.5 h-3.5" />}
            {trust.level === 'community' && <Users className="w-3.5 h-3.5" />}
            {trust.level === 'caution' && <ShieldAlert className="w-3.5 h-3.5" />}
            <span>{trust.level === 'caution' ? 'Caution' : trust.label}</span>
          </StatusPill>
          <span className="px-2 py-0.5 rounded-[5px] bg-[var(--bg-subtle)] text-[12px] font-medium text-[var(--ink-secondary)] truncate max-w-[140px]">
            {skill.category || 'General'}
          </span>
        </div>

        {/* Full-width Name + Repo */}
        <div className="min-w-0">
          <h3
            title={skill.name}
            className="text-[14.5px] font-semibold text-[var(--ink-primary)] leading-snug break-words"
          >
            {skill.name}
          </h3>
          <p className="text-[12px] font-mono text-[var(--ink-muted)] mt-0.5 truncate">
            {skill.owner}/{skill.repo}
          </p>
        </div>

        {/* 1-2 line concise description */}
        <p className="text-[13px] text-[var(--ink-secondary)] leading-[1.45] line-clamp-2">
          {skill.description}
        </p>
      </div>

      <div className="flex flex-col gap-2.5 pt-1">
        {/* Installs */}
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span className="font-mono tabular-nums text-[var(--ink-muted)]">
            {formatInstallCount(skill.installs)} installs
          </span>
          {trust.level === 'caution' && (
            <span className="text-[12px] text-[var(--status-warn)] font-medium">
              Low installs
            </span>
          )}
        </div>

        {/* Compact Action Row */}
        <div className="pt-2.5 border-t border-[var(--border-row)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {onPreview && (
              <button
                type="button"
                onClick={() => onPreview(skill)}
                className="ward-press h-[30px] px-2.5 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[12.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                <span>Preview</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleCopyCli}
              title={cliCommand}
              className="ward-press h-[30px] px-2.5 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[12.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[var(--status-ok)]" />
                  <span className="text-[var(--status-ok)]">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                  <span>Copy CLI</span>
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => toggleAttachSkill(skill)}
            aria-pressed={isAttached}
            className={`ward-press h-[30px] px-2.5 rounded-[8px] text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              isAttached
                ? 'border border-[var(--status-ok-border)] bg-[var(--status-ok-bg)] text-[var(--status-ok)]'
                : 'bg-[var(--bg-inverse)] text-[var(--ink-inverse)] hover:opacity-90'
            }`}
          >
            {isAttached ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Attached</span>
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" />
                <span>Attach</span>
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
};

/* ========================= SkillDetailDrawer ========================= */

export interface SkillDetailDrawerProps {
  skill: SkillItem | null;
  onClose: () => void;
}

export const SkillDetailDrawer: React.FC<SkillDetailDrawerProps> = ({ skill, onClose }) => {
  const { attachedSkills, toggleAttachSkill, pushToast } = useWard();
  const [copied, setCopied] = useState(false);

  if (!skill) {
    return (
      <DrawerSheet open={false} title="" onClose={onClose}>
        {null}
      </DrawerSheet>
    );
  }

  const isAttached = attachedSkills.some((s) => s.id === skill.id);
  const trust = resolveSkillTrust(skill);
  const cliCommand = getSkillCliCommand(skill);
  const externalUrl = getSafeSkillUrl(skill);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(cliCommand);
      setCopied(true);
      pushToast({ title: 'CLI command copied', description: cliCommand, tone: 'neutral' });
      setTimeout(() => setCopied(false), 1800);
    } catch {
      pushToast({ title: 'Clipboard unavailable', description: cliCommand, tone: 'warn' });
    }
  };

  const trustSummary =
    trust.level === 'caution'
      ? 'Low adoption (<100 installs). Inspect SKILL.md and bundled scripts for shell hooks, network egress, or credential reads before running npx skills add.'
      : trust.level === 'verified'
      ? 'Published by a verified organization with established adoption. Attaching injects SKILL.md guidance into Ward agent sessions without executing host scripts.'
      : 'Community-maintained skill repository. Review SKILL.md instructions before installing locally via CLI.';

  return (
    <DrawerSheet
      open={Boolean(skill)}
      title={skill.name}
      subtitle={`${skill.owner}/${skill.repo} · ${formatInstallCount(skill.installs)} installs`}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <a
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="ward-press h-[34px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[13px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5"
          >
            <span>View on skills.sh</span>
            <ExternalLink className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
          </a>

          <Button
            variant={isAttached ? 'secondary' : 'primary'}
            onClick={() => toggleAttachSkill(skill)}
          >
            {isAttached ? (
              <>
                <Check className="w-3.5 h-3.5 text-[var(--status-ok)]" />
                <span>Attached to Ward Agent</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>Attach to Ward Agent</span>
              </>
            )}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Summary & Metadata */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone={trust.tone}>{trust.label}</StatusPill>
            <span className="px-2 py-0.5 rounded-[6px] bg-[var(--bg-subtle)] text-[12px] font-medium text-[var(--ink-secondary)]">
              {skill.category || 'General'}
            </span>
            <span className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)]">
              {formatInstallCount(skill.installs)} installs
            </span>
          </div>
          <p className="text-[13.5px] text-[var(--ink-secondary)] leading-relaxed">
            {skill.description}
          </p>
        </div>

        {/* Supply-chain Trust Assessment */}
        <div
          className="rounded-[10px] p-3.5 border"
          style={
            trust.level === 'caution'
              ? {
                  backgroundColor: 'var(--status-warn-bg)',
                  borderColor: 'var(--status-warn-border)',
                }
              : {
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                }
          }
        >
          <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ink-primary)]">
            {trust.level === 'caution' ? (
              <ShieldAlert className="w-4 h-4 text-[var(--status-warn)] shrink-0" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-[var(--status-ok)] shrink-0" />
            )}
            <span>Supply-chain trust assessment</span>
          </div>
          <p className="text-[12.5px] text-[var(--ink-secondary)] mt-1 leading-relaxed">
            {trustSummary}
          </p>
        </div>

        {/* Copyable CLI Install Block */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-[var(--ink-muted)]">
            Install via skills CLI
          </span>
          <div className="rounded-[10px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-3 py-2.5 flex items-center justify-between gap-2">
            <code className="text-[12.5px] font-mono text-[var(--ink-primary)] break-all">
              {cliCommand}
            </code>
            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copy install command"
              className="ward-press h-[28px] px-2.5 rounded-[7px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[var(--status-ok)]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* SKILL.md Monospace Preview (Safe text child — zero raw HTML) */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[var(--ink-muted)]">
              SKILL.md preview
            </span>
            <span className="text-[12px] font-mono text-[var(--ink-muted)]">read-only</span>
          </div>
          <pre className="rounded-[10px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-3.5 text-[12.5px] font-mono text-[var(--ink-primary)] leading-[1.55] whitespace-pre-wrap break-words overflow-x-auto max-h-[380px]">
            {skill.skill_md_preview || `# ${skill.name}\n\n${skill.description}`}
          </pre>
        </div>
      </div>
    </DrawerSheet>
  );
};
