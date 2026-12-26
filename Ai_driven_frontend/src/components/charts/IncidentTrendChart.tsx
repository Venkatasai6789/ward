import React, { useId, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
} from 'recharts';

export interface TrendPoint {
  time: string;
  mttr: number;
  volume: number;
  accuracy?: number;
}

export interface IncidentTrendChartProps {
  title?: string;
  data: TrendPoint[];
  emptyMessage?: string;
}

interface ObsidianTooltipProps {
  active?: boolean;
  label?: string | number;
  secondaryMode: 'volume' | 'accuracy';
  payload?: Array<{
    dataKey?: string;
    value?: number;
    payload?: TrendPoint;
  }>;
}

const ObsidianTooltip: React.FC<ObsidianTooltipProps> = ({
  active,
  label,
  payload,
  secondaryMode,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div
      className="rounded-[10px] bg-[var(--bg-inverse)] text-[var(--ink-inverse)] px-3 py-2 text-[12px] tabular-nums min-w-[152px]"
      style={{ boxShadow: 'var(--shadow-popover)' }}
    >
      <div className="font-mono text-[12px] opacity-70 pb-1 mb-1 border-b border-[var(--ink-inverse)]/15">
        {label}
      </div>
      <div className="flex items-center justify-between gap-4 py-0.5">
        <span className="inline-flex items-center gap-1.5 opacity-85">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: 'var(--chart-primary)' }}
          />
          <span>MTTR</span>
        </span>
        <span className="font-mono font-semibold">{Number(point.mttr).toFixed(2)}s</span>
      </div>
      <div className="flex items-center justify-between gap-4 py-0.5">
        <span className="inline-flex items-center gap-1.5 opacity-85">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: 'var(--chart-secondary)' }}
          />
          <span>{secondaryMode === 'volume' ? 'Volume' : 'Accuracy'}</span>
        </span>
        <span className="font-mono font-semibold">
          {secondaryMode === 'volume'
            ? `${Math.round(Number(point.volume || 0))}`
            : `${Number(point.accuracy ?? 0).toFixed(1)}%`}
        </span>
      </div>
      {secondaryMode === 'volume' && typeof point.accuracy === 'number' && (
        <div className="flex items-center justify-between gap-4 pt-0.5 opacity-75">
          <span>Accuracy</span>
          <span className="font-mono">{point.accuracy.toFixed(1)}%</span>
        </div>
      )}
    </div>
  );
};

export const IncidentTrendChart: React.FC<IncidentTrendChartProps> = ({
  title = 'MTTR vs incident volume',
  data,
  emptyMessage = 'No telemetry data recorded in this window.',
}) => {
  const uid = useId().replace(/:/g, '');
  const primaryGradId = `ward-trend-primary-${uid}`;
  const secondaryGradId = `ward-trend-secondary-${uid}`;
  const [secondaryMode, setSecondaryMode] = useState<'volume' | 'accuracy'>('volume');

  return (
    <div className="flex flex-col justify-between h-full p-5 bg-[var(--bg-surface)] min-h-[272px]">
      {/* Top Row: Title + Compact Legend Chips */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--ink-primary)] truncate">
            {title}
          </h2>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--ink-secondary)]">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--chart-primary)' }}
              aria-hidden="true"
            />
            <span>MTTR (s)</span>
          </span>

          <button
            type="button"
            onClick={() =>
              setSecondaryMode((prev) => (prev === 'volume' ? 'accuracy' : 'volume'))
            }
            title="Switch secondary series between Volume and Accuracy"
            className="ward-press inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--ink-secondary)] cursor-pointer"
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--chart-secondary)' }}
              aria-hidden="true"
            />
            <span>{secondaryMode === 'volume' ? 'Volume' : 'Accuracy (%)'}</span>
          </button>
        </div>
      </div>

      {/* Area Chart or Honest Empty State */}
      {data.length === 0 ? (
        <div className="w-full h-[204px] rounded-[10px] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 flex items-center justify-center px-6 text-center text-[13px] text-[var(--ink-muted)]">
          {emptyMessage}
        </div>
      ) : (
      <div className="w-full h-[204px]">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 6, right: 12, left: 6, bottom: 0 }}>
            <defs>
              <linearGradient id={primaryGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--chart-primary)" stopOpacity={0.22} />
                <stop offset="100%" stopColor="var(--chart-primary)" stopOpacity={0.01} />
              </linearGradient>
              <linearGradient id={secondaryGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--chart-secondary)" stopOpacity={0.18} />
                <stop offset="100%" stopColor="var(--chart-secondary)" stopOpacity={0.01} />
              </linearGradient>
            </defs>

            <CartesianGrid
              stroke="var(--chart-grid)"
              strokeDasharray="3 3"
              vertical={true}
              horizontal={true}
            />

            <XAxis
              dataKey="time"
              axisLine={false}
              tickLine={false}
              tickMargin={8}
              minTickGap={22}
              tick={{
                fontSize: 12,
                fill: 'var(--ink-muted)',
                fontVariantNumeric: 'tabular-nums',
              }}
            />

            <YAxis
              yAxisId="left"
              axisLine={false}
              tickLine={false}
              tickMargin={8}
              width={52}
              tickFormatter={(v: number) => `${Number(v).toFixed(1)}s`}
              tick={{
                fontSize: 12,
                fill: 'var(--ink-muted)',
                fontVariantNumeric: 'tabular-nums',
              }}
            />

            <YAxis
              yAxisId="right"
              orientation="right"
              hide={true}
              domain={secondaryMode === 'accuracy' ? [80, 100] : [0, 'auto']}
            />

            <Tooltip
              cursor={{ stroke: 'var(--border-strong)', strokeWidth: 1, strokeDasharray: '3 3' }}
              content={<ObsidianTooltip secondaryMode={secondaryMode} />}
            />

            <Area
              yAxisId="right"
              type="monotone"
              dataKey={secondaryMode}
              stroke="var(--chart-secondary)"
              strokeWidth={2}
              fill={`url(#${secondaryGradId})`}
              activeDot={{
                r: 4,
                fill: 'var(--bg-surface)',
                stroke: 'var(--chart-secondary)',
                strokeWidth: 2,
              }}
              isAnimationActive={false}
            />

            <Area
              yAxisId="left"
              type="monotone"
              dataKey="mttr"
              stroke="var(--chart-primary)"
              strokeWidth={2}
              fill={`url(#${primaryGradId})`}
              activeDot={{
                r: 4,
                fill: 'var(--bg-surface)',
                stroke: 'var(--chart-primary)',
                strokeWidth: 2,
              }}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      )}
    </div>
  );
};

export default IncidentTrendChart;
