// ── Section header ─────────────────────────────────────────────────────────────
import type { ReactNode } from 'react';
import { MetricHelp } from './MetricHelp';
import type { MetricKey } from './metricCatalog';

export function SectionHead({
  label,
  color,
  metricKey,
  rightSlot,
}: {
  label: string;
  color: string;
  metricKey?: MetricKey;
  rightSlot?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 px-3 py-1 bg-zinc-100 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 sticky top-0 z-10">
      <span
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{ background: color }}
      />
      <span className="text-xs uppercase tracking-[0.18em] text-zinc-500 dark:text-zinc-400">
        {label}
      </span>
      {metricKey && <MetricHelp metric={metricKey} iconOnly side="bottom" />}
      {rightSlot && <div className="ml-auto">{rightSlot}</div>}
    </div>
  );
}
