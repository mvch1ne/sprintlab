// ─── MetricHelp — Interactive Accessible Metric Hover-Card / Toggletip ────────
// Opens on hover, focus, or click (WCAG 1.4.13: hoverable, dismissible via Esc,
// persistent while interacting with the documentation link inside).
import { useState, type ReactNode } from 'react';
import { ExternalLink, Info } from 'lucide-react';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@/components/ui/hover-card';
import {
  DOCS_BASE_URL,
  METRIC_CATALOG,
  type MetricInfoEntry,
  type MetricKey,
} from './metricCatalog';
import { MathFormula, MathText } from './MathText';

interface MetricHelpProps {
  metric: MetricKey;
  /** Inline label wrapped as the interactive trigger. Omit with `iconOnly` for a standalone info button. */
  children?: ReactNode;
  /** Render only a compact info icon button. */
  iconOnly?: boolean;
  /** Also show a subtle info icon next to `children`. */
  showIcon?: boolean;
  /** Optional alignment for the popover card. */
  align?: 'start' | 'center' | 'end';
  /** Optional side preference for the popover card. */
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
}

export function MetricHelp({
  metric,
  children,
  iconOnly = false,
  showIcon = false,
  align = 'start',
  side = 'top',
  className = '',
}: MetricHelpProps) {
  const [open, setOpen] = useState(false);
  const entry: MetricInfoEntry = METRIC_CATALOG[metric];
  const fullDocUrl = `${DOCS_BASE_URL}${entry.docPath}`;

  return (
    <HoverCard
      open={open}
      onOpenChange={setOpen}
      openDelay={180}
      closeDelay={140}
    >
      <HoverCardTrigger asChild>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          aria-label={iconOnly ? `Explain ${entry.title}` : undefined}
          className={`inline-flex items-center gap-1 text-left cursor-help focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-500 rounded-[2px] ${
            iconOnly
              ? 'text-zinc-400 hover:text-sky-500 dark:text-zinc-500 dark:hover:text-sky-400 transition-colors'
              : 'border-b border-dotted border-zinc-400/60 dark:border-zinc-600 hover:border-sky-500 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors'
          } ${className}`}
        >
          {!iconOnly && children}
          {(iconOnly || showIcon) && (
            <Info size={11} className="shrink-0 opacity-70" />
          )}
        </button>
      </HoverCardTrigger>
      <HoverCardContent
        side={side}
        align={align}
        sideOffset={6}
        className="w-72 sm:w-80 p-3 bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 shadow-xl font-sans normal-case tracking-normal text-left leading-relaxed"
      >
        <div className="flex items-start justify-between gap-2 mb-1.5">
          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
            {entry.title}
          </span>
          <span className="shrink-0 text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
            {entry.category}
          </span>
        </div>

        <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
          <MathText text={entry.summary} />
        </p>

        {entry.formula && (
          <div className="mt-2 px-2.5 py-1.5 rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sky-700 dark:text-sky-300 overflow-x-auto scrollbar-thin text-center text-[12px]">
            <MathFormula tex={entry.formula} displayMode />
          </div>
        )}

        {(entry.typical || entry.optimization) && (
          <div className="mt-2 space-y-1 text-[10px] leading-snug">
            {entry.typical && (
              <div>
                <span className="font-mono uppercase text-zinc-400 dark:text-zinc-500 mr-1">
                  Norm:
                </span>
                <span className="font-mono text-zinc-700 dark:text-zinc-300">
                  <MathText text={entry.typical} />
                </span>
              </div>
            )}
            {entry.optimization && (
              <div className="text-zinc-600 dark:text-zinc-400">
                <span className="font-mono uppercase text-emerald-600 dark:text-emerald-400 mr-1">
                  Focus:
                </span>
                <MathText text={entry.optimization} />
              </div>
            )}
          </div>
        )}

        <div className="mt-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <a
            href={fullDocUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-mono text-sky-600 dark:text-sky-400 hover:underline"
          >
            <span>Full guide in Biomechanics Docs</span>
            <ExternalLink size={10} />
          </a>
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}
