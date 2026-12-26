import React, { useId } from 'react';

export interface SlaGaugeProps {
  title?: string;
  targetPct?: number;
  valuePct: number | null;
  resolvedCount: number;
  mttrSeconds: number | null;
  precisionPct: number | null;
  isOffline?: boolean;
}

export const SlaGauge: React.FC<SlaGaugeProps> = ({
  title = 'Auto-resolve SLA',
  targetPct = 95,
  valuePct,
  resolvedCount,
  mttrSeconds,
  precisionPct,
  isOffline = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const gradId = `ward-sla-arc-${uid}`;

  const hasPct = typeof valuePct === 'number' && Number.isFinite(valuePct);
  const safePct = hasPct ? Math.max(0, Math.min(100, valuePct)) : 0;
  const hasMttr = typeof mttrSeconds === 'number' && Number.isFinite(mttrSeconds);
  const hasPrecision = typeof precisionPct === 'number' && Number.isFinite(precisionPct);
  const safeResolved = Number.isFinite(resolvedCount) ? Math.max(0, Math.round(resolvedCount)) : 0;

  const cx = 110;
  const cy = 106;
  const radius = 80;
  const innerRadius = 64;
  const arcLength = Math.PI * radius;
  const dashOffset = arcLength * (1 - safePct / 100);

  const theta = Math.PI * (1 - safePct / 100);
  const knobX = cx + radius * Math.cos(theta);
  const knobY = cy - radius * Math.sin(theta);

  const meetsTarget = hasPct && safePct >= targetPct;
  const delta = hasPct ? Math.abs(safePct - targetPct) : 0;

  return (
    <div className="flex flex-col justify-between h-full p-5 bg-[var(--bg-surface)]">
      {/* Top Row */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--ink-primary)]">
          {title}
        </h2>
        <span className="inline-flex items-center h-[24px] px-2 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[12px] font-medium tabular-nums text-[var(--ink-secondary)]">
          Target {targetPct}%
        </span>
      </div>

      {/* Centered Semi-Circular Radial Gauge */}
      <div className="relative mx-auto w-full max-w-[228px] mt-2 mb-1">
        <svg
          viewBox="0 0 220 124"
          className="w-full h-auto overflow-visible block"
          role="img"
          aria-label={
            hasPct
              ? `${title}: ${safePct.toFixed(1)}% against ${targetPct}% target`
              : `${title}: no data available`
          }
        >
          <defs>
            <linearGradient id={gradId} gradientUnits="userSpaceOnUse" x1="30" y1="106" x2="190" y2="26">
              <stop offset="0%" stopColor="var(--aura-lavender)" />
              <stop offset="100%" stopColor="var(--aura-peach)" />
            </linearGradient>
          </defs>

          <path
            d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
            fill="none"
            stroke="var(--chart-track)"
            strokeWidth="12"
            strokeLinecap="round"
          />

          <path
            d={`M ${cx - innerRadius} ${cy} A ${innerRadius} ${innerRadius} 0 0 1 ${cx + innerRadius} ${cy}`}
            fill="none"
            stroke="var(--border-subtle)"
            strokeWidth="1.25"
            strokeDasharray="3 4"
            strokeLinecap="round"
          />

          {hasPct && safePct > 0 && (
            <path
              d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
              fill="none"
              stroke={`url(#${gradId})`}
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={arcLength}
              strokeDashoffset={dashOffset}
            />
          )}

          {hasPct && (
            <circle
              cx={knobX}
              cy={knobY}
              r="6.25"
              fill="var(--bg-surface)"
              stroke="var(--ink-primary)"
              strokeWidth="2.25"
            />
          )}
        </svg>

        <div className="absolute inset-x-0 bottom-[6px] flex flex-col items-center pointer-events-none">
          <span className="text-[28px] font-semibold tracking-[-0.03em] leading-none tabular-nums text-[var(--ink-primary)]">
            {hasPct ? `${safePct.toFixed(1)}%` : '—'}
          </span>
          <span className="text-[12px] text-[var(--ink-muted)] mt-1">
            {isOffline ? 'No DB feed' : 'Auto-resolved'}
          </span>
        </div>
      </div>

      {/* 3 Compact Inline Metrics */}
      <div className="grid grid-cols-3 gap-2 pt-2 text-center">
        <div className="px-1.5 py-1.5 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-row)]">
          <div className="text-[14px] font-semibold tabular-nums text-[var(--ink-primary)]">
            {isOffline ? '—' : safeResolved}
          </div>
          <div className="text-[12px] text-[var(--ink-muted)] truncate">Resolved</div>
        </div>
        <div className="px-1.5 py-1.5 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-row)]">
          <div className="text-[14px] font-semibold tabular-nums text-[var(--ink-primary)]">
            {hasMttr ? `${mttrSeconds!.toFixed(1)}s` : '—'}
          </div>
          <div className="text-[12px] text-[var(--ink-muted)] truncate">MTTR</div>
        </div>
        <div className="px-1.5 py-1.5 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-row)]">
          <div className="text-[14px] font-semibold tabular-nums text-[var(--ink-primary)]">
            {hasPrecision ? `${precisionPct!.toFixed(1)}%` : '—'}
          </div>
          <div className="text-[12px] text-[var(--ink-muted)] truncate">Precision</div>
        </div>
      </div>

      <div className="mt-3.5 pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[12.5px]">
        <span className="inline-flex items-center gap-2 text-[var(--ink-secondary)] min-w-0 truncate">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{
              backgroundColor: isOffline
                ? 'var(--status-crit)'
                : !hasPct
                ? 'var(--status-neutral)'
                : meetsTarget
                ? 'var(--status-ok)'
                : 'var(--status-warn)',
            }}
            aria-hidden="true"
          />
          <span className="truncate tabular-nums">
            {isOffline
              ? 'Database unreachable · awaiting connection'
              : !hasPct
              ? 'No incidents recorded in window'
              : meetsTarget
              ? `Within SLA · +${delta.toFixed(1)}% headroom`
              : `${delta.toFixed(1)}% below ${targetPct}% target`}
          </span>
        </span>
      </div>
    </div>
  );
};

export default SlaGauge;
