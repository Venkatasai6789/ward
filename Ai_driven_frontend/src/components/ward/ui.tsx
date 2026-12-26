import React, { useEffect } from 'react';
import { X } from 'lucide-react';

/* ========================= Buttons ========================= */

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  className = '',
  children,
  type = 'button',
  ...props
}) => {
  const heightCls = size === 'sm' ? 'h-8 px-2.5 text-[13px]' : 'h-[34px] px-3 text-[13.5px]';

  if (variant === 'primary') {
    return (
      <button
        type={type}
        className={`ward-press inline-flex items-center justify-center gap-1.5 rounded-[10px] font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 bg-[var(--bg-inverse)] text-[var(--ink-inverse)] hover:opacity-90 ${heightCls} ${className}`}
        style={{ boxShadow: 'var(--shadow-btn-primary)' }}
        {...props}
      >
        {children}
      </button>
    );
  }

  if (variant === 'danger') {
    return (
      <button
        type={type}
        className={`ward-press inline-flex items-center justify-center gap-1.5 rounded-[10px] font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 border border-[var(--status-crit-border)] bg-[var(--status-crit-bg)] text-[var(--status-crit)] hover:opacity-90 ${heightCls} ${className}`}
        {...props}
      >
        {children}
      </button>
    );
  }

  if (variant === 'ghost') {
    return (
      <button
        type={type}
        className={`ward-press inline-flex items-center justify-center gap-1.5 rounded-[10px] font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] ${heightCls} ${className}`}
        {...props}
      >
        {children}
      </button>
    );
  }

  return (
    <button
      type={type}
      className={`ward-press inline-flex items-center justify-center gap-1.5 rounded-[10px] font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 bg-[var(--bg-surface)] text-[var(--ink-secondary)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)] ${heightCls} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
};

/* ========================= Page Title Strip (Veriq exact band) ========================= */

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({ title, subtitle, actions }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[var(--border-subtle)] min-h-[82px]">
    <div className="min-w-0">
      <h1 className="text-[24px] font-semibold tracking-[-0.03em] leading-[1.2] text-[var(--ink-primary)]">
        {title}
      </h1>
      {subtitle && (
        <p className="text-[13.5px] font-normal text-[var(--ink-muted)] mt-1 leading-snug truncate max-w-[68ch]">
          {subtitle}
        </p>
      )}
    </div>
    {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
  </div>
);

/* ========================= Segmented Pill Tabs (Veriq exact track) ========================= */

export interface TabOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

interface SegmentedTabsProps<T extends string> {
  tabs: TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
}

export function SegmentedTabs<T extends string>({
  tabs,
  value,
  onChange,
  ariaLabel = 'Filter tabs',
}: SegmentedTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="inline-flex items-center p-[2px] rounded-[9px] bg-[var(--bg-rail)] border border-[var(--border-subtle)] overflow-x-auto max-w-full"
    >
      {tabs.map((tab) => {
        const active = tab.value === value;
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.value)}
            className={`ward-press h-[28px] px-3 rounded-[7px] inline-flex items-center gap-1.5 text-[13.5px] font-medium whitespace-nowrap cursor-pointer ${
              active
                ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
            style={active ? { boxShadow: 'var(--shadow-pill)' } : undefined}
          >
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && (
              <span
                className={`text-[12px] font-mono tabular-nums ${
                  active ? 'text-[var(--ink-secondary)]' : 'text-[var(--ink-muted)]'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ========================= Status Pill & Severity ========================= */

export type PillTone = 'ok' | 'warn' | 'crit' | 'info' | 'neutral';

const TONE_MAP: Record<PillTone, { color: string; bg: string }> = {
  ok: { color: 'var(--status-ok)', bg: 'var(--status-ok-bg)' },
  warn: { color: 'var(--status-warn)', bg: 'var(--status-warn-bg)' },
  crit: { color: 'var(--status-crit)', bg: 'var(--status-crit-bg)' },
  info: { color: 'var(--status-info)', bg: 'var(--status-info-bg)' },
  neutral: { color: 'var(--status-neutral)', bg: 'var(--status-neutral-bg)' },
};

export const StatusPill: React.FC<{
  tone: PillTone;
  children: React.ReactNode;
  className?: string;
}> = ({ tone, children, className = '' }) => {
  const { color, bg } = TONE_MAP[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 h-[26px] px-2 rounded-[6px] text-[12.5px] font-medium tracking-[-0.01em] whitespace-nowrap ${className}`}
      style={{ color, backgroundColor: bg }}
    >
      {children}
    </span>
  );
};

export function severityToTone(sev?: string): PillTone {
  const s = (sev || '').toUpperCase();
  if (s === 'CRITICAL' || s === 'P1') return 'crit';
  if (s === 'HIGH' || s === 'P2') return 'warn';
  if (s === 'MEDIUM' || s === 'P3') return 'info';
  return 'neutral';
}

export function statusToTone(status?: string): PillTone {
  const s = (status || '').toUpperCase();
  if (['RESOLVED', 'CLOSED', 'NOMINAL', 'HEALTHY', 'APPROVED', 'AUTO_APPROVED', 'VERIFIED', 'OPERATIONAL'].includes(s)) {
    return 'ok';
  }
  if (['PENDING', 'ESCALATED', 'DEGRADED', 'WARNING', 'CAUTION', 'MITIGATING', 'ROTATING'].includes(s)) {
    return 'warn';
  }
  if (['CRITICAL', 'REJECTED', 'FIRING', 'OPEN', 'FAILED'].includes(s)) {
    return 'crit';
  }
  if (['INVESTIGATING', 'TRIAGING', 'ACTIVE', 'RUNNING', 'IN_FLIGHT'].includes(s)) {
    return 'info';
  }
  return 'neutral';
}

/* ========================= Icon Tile & Initials Avatar (Veriq exact shapes) ========================= */

export const IconTile: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = '',
}) => (
  <span
    className={`w-[32px] h-[32px] rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] inline-flex items-center justify-center shrink-0 ${className}`}
  >
    {children}
  </span>
);

const AVATAR_TONES = [
  { bg: 'rgba(138, 140, 224, 0.16)', fg: '#4B4E9A' },
  { bg: 'rgba(27, 110, 74, 0.12)', fg: '#1B6E4A' },
  { bg: 'rgba(242, 168, 141, 0.24)', fg: '#8F4824' },
  { bg: 'rgba(229, 181, 199, 0.28)', fg: '#7A3D58' },
];

export const AvatarChip: React.FC<{ name: string; index?: number }> = ({ name, index = 0 }) => {
  const parts = (name || 'WA').replace(/^@/, '').trim().split(/\s+/);
  const initials = parts.length >= 2
    ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
    : parts[0].slice(0, 2).toUpperCase();
  const palette = AVATAR_TONES[Math.abs(index) % AVATAR_TONES.length];

  return (
    <span className="inline-flex items-center gap-2 min-w-0">
      <span
        className="w-[26px] h-[26px] rounded-full inline-flex items-center justify-center text-[12px] font-medium shrink-0 border border-[var(--bg-surface)] dark:bg-[var(--bg-subtle)] dark:text-[var(--ink-primary)]"
        style={{ backgroundColor: palette.bg, color: palette.fg }}
        aria-hidden="true"
      >
        {initials}
      </span>
      <span className="text-[13.5px] text-[var(--ink-secondary)] truncate">{name}</span>
    </span>
  );
};

/* ========================= Skeleton & Empty State ========================= */

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div className={`ward-skeleton rounded-[6px] ${className}`} aria-hidden="true" />
);

export const EmptyState: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="flex flex-col items-center justify-center text-center py-14 px-6">
    <div className="w-11 h-11 rounded-[12px] bg-[var(--bg-subtle)] text-[var(--ink-muted)] inline-flex items-center justify-center mb-3">
      {icon}
    </div>
    <h3 className="text-[15px] font-semibold text-[var(--ink-primary)]">{title}</h3>
    <p className="text-[13.5px] text-[var(--ink-muted)] mt-1 max-w-[360px] leading-relaxed">
      {description}
    </p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);

/* ========================= Confirm Modal & Slide-Over Drawer ========================= */

export const ConfirmModal: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  confirmVariant?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ open, title, description, confirmLabel, confirmVariant = 'danger', onConfirm, onCancel }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-[2px]"
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="ward-confirm-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] rounded-[14px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        <h2 id="ward-confirm-title" className="text-[16px] font-semibold text-[var(--ink-primary)]">
          {title}
        </h2>
        <p className="text-[14px] text-[var(--ink-secondary)] mt-2 leading-relaxed">{description}</p>
        <div className="flex items-center justify-end gap-2 mt-5">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant={confirmVariant} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
};

export const DrawerSheet: React.FC<{
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}> = ({ open, title, subtitle, onClose, footer, children }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[540px] h-full bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] flex flex-col overscroll-contain"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--border-subtle)] shrink-0">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold text-[var(--ink-primary)] truncate">{title}</h2>
            {subtitle && (
              <p className="text-[12.5px] font-mono text-[var(--ink-muted)] mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="ward-press w-8 h-8 rounded-[8px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="px-5 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] shrink-0">
            {footer}
          </div>
        )}
      </aside>
    </div>
  );
};
