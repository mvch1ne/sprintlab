// ── Joint row ──────────────────────────────────────────────────────────────────
import { useCallback, useMemo } from 'react';
import { Sparkline } from './Sparkline';
import { MetricHelp } from './MetricHelp';
import type { MetricKey } from './metricCatalog';
import { downsampleSeries, type JointTimeSeries } from '../sprintMath';

export function JointRow({
  label,
  series,
  frame,
  color,
  metricKey,
  onSeekToFrame,
}: {
  label: string;
  series: JointTimeSeries;
  frame: number;
  color: string;
  metricKey?: MetricKey;
  /** Optional — when provided, clicking the sparkline seeks the video. */
  onSeekToFrame?: (frame: number) => void;
}) {
  const n = series.angle.length;
  const f = Math.min(frame, n - 1);
  const { data: spark, step } = useMemo(
    () => downsampleSeries(series.angle, 100),
    [series.angle],
  );
  const pct = n > 1 ? (f / (n - 1)) * 100 : 0;

  // Map downsampled sparkline index back to original frame index
  const handleSeek = useCallback(
    (sparkIndex: number) => {
      if (!onSeekToFrame) return;
      onSeekToFrame(sparkIndex * step);
    },
    [onSeekToFrame, step],
  );

  return (
    <div className="px-3 py-2 border-b border-zinc-100 dark:border-zinc-800/60">
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-mono text-zinc-500">
          {metricKey ? (
            <MetricHelp metric={metricKey}>{label}</MetricHelp>
          ) : (
            label
          )}
        </span>
        <div className="flex gap-2 items-baseline">
          <span
            className="text-xs font-mono tabular-nums font-medium"
            style={{ color }}
          >
            {series.angle[f]?.toFixed(1) ?? '—'}°
          </span>
          <span className="text-xs font-mono tabular-nums text-zinc-500">
            {series.velocity[f]?.toFixed(0) ?? '—'}°/s
          </span>
          <span className="text-xs font-mono tabular-nums text-zinc-400">
            {series.accel[f]?.toFixed(0) ?? '—'}°/s²
          </span>
        </div>
      </div>
      <Sparkline
        data={spark}
        color={color}
        height={18}
        playheadPct={pct}
        unit="°"
        onSeek={onSeekToFrame ? handleSeek : undefined}
      />
    </div>
  );
}
