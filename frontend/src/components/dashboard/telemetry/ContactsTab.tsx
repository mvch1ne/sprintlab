// ── Ground contact table ───────────────────────────────────────────────────────
import { Fragment, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Info } from 'lucide-react';
import { SectionHead } from './SectionHead';
import type { GroundContactEvent, SanityWarning } from '../useSprintMetrics';
import type { SanityMetricKey } from '../sprintMath';

export function ContactsTab({
  contacts,
  calibrated,
  frontSideRatio,
  armRom,
  asymmetry,
  sanityWarnings = [],
  onDelete,
  onEdit,
}: {
  contacts: GroundContactEvent[];
  calibrated: boolean;
  frontSideRatio?: { left: number | null; right: number | null };
  armRom?: {
    leftShoulder: number;
    rightShoulder: number;
    leftElbow: number;
    rightElbow: number;
  };
  asymmetry?: {
    gct: number | null;
    flight: number | null;
    stepLength: number | null;
    contactLength: number | null;
    shoulderRom: number | null;
  };
  sanityWarnings?: SanityWarning[];
  onDelete?: ((id: string) => void) | null;
  onEdit?:
    | ((id: string, contactFrame: number, liftFrame: number) => void)
    | null;
}) {
  const [editing, setEditing] = useState<{
    id: string;
    field: 'start' | 'end';
    value: string;
  } | null>(null);
  const [showQA, setShowQA] = useState(false);

  const cellWarnings = useMemo(() => {
    const map = new Map<number, Map<SanityMetricKey, SanityWarning>>();
    for (const w of sanityWarnings) {
      if (w.stepIndex === undefined) continue;
      let inner = map.get(w.stepIndex);
      if (!inner) {
        inner = new Map();
        map.set(w.stepIndex, inner);
      }
      inner.set(w.metric, w);
    }
    return map;
  }, [sanityWarnings]);

  if (!contacts.length)
    return (
      <p className="px-3 py-4 text-xs font-mono text-zinc-500 italic">
        No contacts detected.
      </p>
    );

  const unit = calibrated ? 'm' : 'px';
  const L = '#4ade80',
    R = '#fb923c';

  const issueWarnings = sanityWarnings.filter((w) => w.severity !== 'info');
  const errorCount = issueWarnings.filter((w) => w.severity === 'error').length;
  const infoWarnings = sanityWarnings.filter((w) => w.severity === 'info');

  const cellClass = (stepIdx: number, metric: SanityMetricKey, fallback: string) => {
    const w = cellWarnings.get(stepIdx)?.get(metric);
    if (!w) return fallback;
    return w.severity === 'error'
      ? 'text-red-400 font-semibold'
      : 'text-amber-400 font-semibold';
  };
  const cellTitle = (stepIdx: number, metric: SanityMetricKey) =>
    cellWarnings.get(stepIdx)?.get(metric)?.message;

  // Symmetry summary (exclude clip-edge truncated steps from GCT averages when possible)
  const lContacts = contacts.filter((c) => c.foot === 'left');
  const rContacts = contacts.filter((c) => c.foot === 'right');
  const avg = (arr: number[]) =>
    arr.length ? arr.reduce((a, b) => a + b) / arr.length : 0;
  const lGctSrc =
    lContacts.filter((c) => !c.truncated).length > 0
      ? lContacts.filter((c) => !c.truncated)
      : lContacts;
  const rGctSrc =
    rContacts.filter((c) => !c.truncated).length > 0
      ? rContacts.filter((c) => !c.truncated)
      : rContacts;
  const lGCT = avg(lGctSrc.map((c) => c.contactTime)) * 1000;
  const rGCT = avg(rGctSrc.map((c) => c.contactTime)) * 1000;
  const lFT =
    avg(lContacts.map((c) => c.flightTimeBefore).filter((t) => t > 0)) * 1000;
  const rFT =
    avg(rContacts.map((c) => c.flightTimeBefore).filter((t) => t > 0)) * 1000;
  const lSL = avg(
    lContacts.flatMap((c) => (c.stepLength != null ? [c.stepLength] : [])),
  );
  const rSL = avg(
    rContacts.flatMap((c) => (c.stepLength != null ? [c.stepLength] : [])),
  );
  const lCL = avg(
    lContacts.flatMap((c) => (c.contactLength != null ? [c.contactLength] : [])),
  );
  const rCL = avg(
    rContacts.flatMap((c) => (c.contactLength != null ? [c.contactLength] : [])),
  );

  const fmtAsi = (v: number | null | undefined) =>
    v != null ? `${v.toFixed(1)}%` : '—';
  const asiClass = (v: number | null | undefined) =>
    v != null && v > 10 ? 'text-amber-400 font-semibold' : 'text-zinc-500';

  const avgScissor = (() => {
    const arr = contacts.flatMap((c) =>
      c.scissorAngleAtTD != null ? [c.scissorAngleAtTD] : [],
    );
    return arr.length ? avg(arr) : null;
  })();
  const avgThighVel = (() => {
    const arr = contacts.flatMap((c) =>
      c.stanceThighVelAtTD != null ? [Math.abs(c.stanceThighVelAtTD)] : [],
    );
    return arr.length ? avg(arr) : null;
  })();

  return (
    <div>
      {/* Automated Biomechanics Sanity Check Banner */}
      <div className="border-b border-zinc-200 dark:border-zinc-800 px-2.5 py-1.5 text-[11px] font-mono">
        {issueWarnings.length === 0 ? (
          <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 size={12} className="shrink-0" />
            <span>All step metrics within sprint norms</span>
          </div>
        ) : (
          <div>
            <button
              onClick={() => setShowQA((v) => !v)}
              className={`w-full flex items-center gap-1.5 text-left cursor-pointer ${
                errorCount > 0 ? 'text-red-400' : 'text-amber-400'
              }`}
            >
              {showQA ? (
                <ChevronDown size={12} className="shrink-0" />
              ) : (
                <ChevronRight size={12} className="shrink-0" />
              )}
              <AlertTriangle size={12} className="shrink-0" />
              <span>
                {issueWarnings.length} sanity{' '}
                {issueWarnings.length === 1 ? 'check' : 'checks'} flagged — click to{' '}
                {showQA ? 'hide' : 'review'}
              </span>
            </button>
            {showQA && (
              <ul className="mt-1.5 pl-4 space-y-1 text-[10px] leading-snug">
                {issueWarnings.map((w) => (
                  <li
                    key={w.id}
                    className={
                      w.severity === 'error' ? 'text-red-400' : 'text-amber-300'
                    }
                  >
                    • {w.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {infoWarnings.map((w) => (
          <div
            key={w.id}
            className="mt-1 flex items-center gap-1.5 text-[10px] text-zinc-500"
          >
            <Info size={10} className="shrink-0" />
            <span>{w.message}</span>
          </div>
        ))}
      </div>

      {/* Symmetry summary */}
      <SectionHead label="Symmetry & Asymmetry (ASI)" color="#38bdf8" />
      <div className="grid grid-cols-4 text-xs font-mono">
        <div className="px-2 py-1.5 border-b border-r border-zinc-100 dark:border-zinc-800/60 text-zinc-500 uppercase tracking-wide" />
        <div
          className="px-2 py-1.5 border-b border-r border-zinc-100 dark:border-zinc-800/60 font-bold"
          style={{ color: L }}
        >
          Left
        </div>
        <div
          className="px-2 py-1.5 border-b border-r border-zinc-100 dark:border-zinc-800/60 font-bold"
          style={{ color: R }}
        >
          Right
        </div>
        <div className="px-2 py-1.5 border-b border-zinc-100 dark:border-zinc-800/60 text-zinc-400 uppercase tracking-wide">
          ASI
        </div>
        {(
          [
            [
              'GCT avg',
              lGctSrc.length ? `${lGCT.toFixed(0)}ms` : '—',
              rGctSrc.length ? `${rGCT.toFixed(0)}ms` : '—',
              asymmetry?.gct,
            ],
            [
              'Flight avg',
              lFT > 0 ? `${lFT.toFixed(0)}ms` : '—',
              rFT > 0 ? `${rFT.toFixed(0)}ms` : '—',
              asymmetry?.flight,
            ],
            [
              'Step avg',
              lSL > 0 ? `${lSL.toFixed(2)}${unit}` : '—',
              rSL > 0 ? `${rSL.toFixed(2)}${unit}` : '—',
              asymmetry?.stepLength,
            ],
            [
              'C.Len avg',
              lCL > 0 ? `${lCL.toFixed(2)}${unit}` : '—',
              rCL > 0 ? `${rCL.toFixed(2)}${unit}` : '—',
              asymmetry?.contactLength,
            ],
            ['Steps', String(lContacts.length), String(rContacts.length), null],
          ] as const
        ).map(([k, l, r, asi]) => (
          <Fragment key={k}>
            <div className="px-2 py-1 border-b border-r border-zinc-100 dark:border-zinc-800/60 text-zinc-500">
              {k}
            </div>
            <div className="px-2 py-1 border-b border-r border-zinc-100 dark:border-zinc-800/60 tabular-nums">
              {l}
            </div>
            <div className="px-2 py-1 border-b border-r border-zinc-100 dark:border-zinc-800/60 tabular-nums">
              {r}
            </div>
            <div
              className={`px-2 py-1 border-b border-zinc-100 dark:border-zinc-800/60 tabular-nums ${asiClass(asi)}`}
            >
              {fmtAsi(asi)}
            </div>
          </Fragment>
        ))}
      </div>

      {/* Sprint mechanics summary */}
      {(avgScissor !== null ||
        avgThighVel !== null ||
        frontSideRatio ||
        armRom) && (
        <>
          <SectionHead label="Sprint Mechanics" color="#a78bfa" />
          <div className="grid grid-cols-2 text-xs font-mono border-b border-zinc-100 dark:border-zinc-800/60">
            <div className="px-2.5 py-1.5 border-b border-r border-zinc-100 dark:border-zinc-800/60 flex justify-between gap-2">
              <span className="text-zinc-500">Scissor @ TD</span>
              <span className="tabular-nums text-zinc-300">
                {avgScissor !== null ? `${avgScissor.toFixed(1)}°` : '—'}
              </span>
            </div>
            <div className="px-2.5 py-1.5 border-b border-zinc-100 dark:border-zinc-800/60 flex justify-between gap-2">
              <span className="text-zinc-500">Thigh ω @ TD</span>
              <span className="tabular-nums text-zinc-300">
                {avgThighVel !== null ? `${avgThighVel.toFixed(0)}°/s` : '—'}
              </span>
            </div>
            <div className="px-2.5 py-1.5 border-b border-r border-zinc-100 dark:border-zinc-800/60 flex justify-between gap-2">
              <span className="text-zinc-500">Front-side L/R</span>
              <span className="tabular-nums text-zinc-300">
                {frontSideRatio?.left != null
                  ? `${frontSideRatio.left.toFixed(0)}%`
                  : '—'}
                {' / '}
                {frontSideRatio?.right != null
                  ? `${frontSideRatio.right.toFixed(0)}%`
                  : '—'}
              </span>
            </div>
            <div className="px-2.5 py-1.5 border-b border-zinc-100 dark:border-zinc-800/60 flex justify-between gap-2">
              <span className="text-zinc-500">Sho ROM L/R</span>
              <span className="tabular-nums text-zinc-300">
                {armRom
                  ? `${armRom.leftShoulder.toFixed(0)}° / ${armRom.rightShoulder.toFixed(0)}°`
                  : '—'}
              </span>
            </div>
          </div>
        </>
      )}

      {/* Step-by-step table */}
      <SectionHead label="Per-step detail" color="#38bdf8" />
      <div className="overflow-x-auto scrollbar-thin">
        <table className="w-full text-xs font-mono border-collapse">
          <thead>
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              {[
                '#',
                'Ft',
                'In',
                'Out',
                'GCT',
                'Flight',
                'Step',
                'Stride',
                'C.Len',
                'F.Dist',
                'Duty',
                'RSI',
                'Freq',
                'COM -> Foot',
              ].map((h) => (
                <th
                  key={h}
                  className="px-1.5 py-1 text-left text-zinc-400 uppercase tracking-wide font-normal whitespace-nowrap"
                >
                  {h}
                </th>
              ))}
              {onDelete && <th className="px-1 py-1" />}
            </tr>
          </thead>
          <tbody>
            {contacts.map((c, i) => {
              const color = c.foot === 'left' ? L : R;
              const seqWarn = cellTitle(i, 'sequence');
              return (
                <tr
                  key={c.id ?? i}
                  className="border-b border-zinc-100 dark:border-zinc-800/40 hover:bg-zinc-50 dark:hover:bg-zinc-900/50"
                >
                  <td className="px-1.5 py-0.5 text-zinc-400 tabular-nums">
                    {i + 1}
                  </td>
                  <td
                    className="px-1.5 py-0.5 font-bold tabular-nums"
                    style={{ color }}
                    title={seqWarn}
                  >
                    {c.foot === 'left' ? 'L' : 'R'}
                    {seqWarn && <span className="text-amber-400 ml-0.5">!</span>}
                  </td>
                  {/* Inline-editable contact frame (In) */}
                  <td className="px-1 py-0.5 tabular-nums text-zinc-500">
                    {onEdit &&
                    c.id &&
                    editing?.id === c.id &&
                    editing.field === 'start' ? (
                      <input
                        autoFocus
                        type="number"
                        className="w-12 bg-zinc-800 text-zinc-200 text-xs font-mono px-1 rounded outline-none border border-violet-500/60"
                        value={editing.value}
                        onChange={(e) =>
                          setEditing({ ...editing, value: e.target.value })
                        }
                        onBlur={() => {
                          const n = parseInt(editing.value, 10);
                          if (!isNaN(n) && n >= 0 && n < c.liftFrame)
                            onEdit(c.id!, n, c.liftFrame);
                          setEditing(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter')
                            (e.target as HTMLInputElement).blur();
                          if (e.key === 'Escape') setEditing(null);
                        }}
                      />
                    ) : (
                      <span
                        className={
                          onEdit && c.id
                            ? 'cursor-pointer hover:text-violet-400 transition-colors'
                            : ''
                        }
                        onClick={() =>
                          onEdit &&
                          c.id &&
                          setEditing({
                            id: c.id,
                            field: 'start',
                            value: String(c.contactFrame),
                          })
                        }
                        title={
                          onEdit ? 'Click to edit contact frame' : undefined
                        }
                      >
                        {c.contactFrame}
                      </span>
                    )}
                  </td>
                  {/* Inline-editable lift frame (Out) */}
                  <td className="px-1 py-0.5 tabular-nums text-zinc-500">
                    {onEdit &&
                    c.id &&
                    editing?.id === c.id &&
                    editing.field === 'end' ? (
                      <input
                        autoFocus
                        type="number"
                        className="w-12 bg-zinc-800 text-zinc-200 text-xs font-mono px-1 rounded outline-none border border-violet-500/60"
                        value={editing.value}
                        onChange={(e) =>
                          setEditing({ ...editing, value: e.target.value })
                        }
                        onBlur={() => {
                          const n = parseInt(editing.value, 10);
                          if (!isNaN(n) && n > c.contactFrame)
                            onEdit(c.id!, c.contactFrame, n);
                          setEditing(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter')
                            (e.target as HTMLInputElement).blur();
                          if (e.key === 'Escape') setEditing(null);
                        }}
                      />
                    ) : (
                      <span
                        className={
                          onEdit && c.id
                            ? 'cursor-pointer hover:text-violet-400 transition-colors'
                            : ''
                        }
                        onClick={() =>
                          onEdit &&
                          c.id &&
                          setEditing({
                            id: c.id,
                            field: 'end',
                            value: String(c.liftFrame),
                          })
                        }
                        title={onEdit ? 'Click to edit lift frame' : undefined}
                      >
                        {c.liftFrame}
                      </span>
                    )}
                  </td>
                  <td
                    className={`px-1.5 py-0.5 tabular-nums ${cellClass(i, 'gct', 'text-sky-500')}`}
                    title={
                      c.truncated
                        ? 'Clipped at video boundary — excluded from GCT avg'
                        : cellTitle(i, 'gct')
                    }
                  >
                    {(c.contactTime * 1000).toFixed(0)}ms
                    {c.truncated && <span className="text-zinc-500">*</span>}
                  </td>
                  <td
                    className={`px-1.5 py-0.5 tabular-nums ${cellClass(i, 'flight', 'text-zinc-500')}`}
                    title={cellTitle(i, 'flight')}
                  >
                    {c.flightTimeBefore > 0.01
                      ? `${(c.flightTimeBefore * 1000).toFixed(0)}ms`
                      : '—'}
                  </td>
                  <td
                    className={`px-1.5 py-0.5 tabular-nums ${cellClass(i, 'stepLength', 'text-zinc-500')}`}
                    title={cellTitle(i, 'stepLength')}
                  >
                    {c.stepLength !== null
                      ? `${c.stepLength.toFixed(calibrated ? 2 : 0)}${unit}`
                      : '—'}
                  </td>
                  <td
                    className={`px-1.5 py-0.5 tabular-nums ${cellClass(i, 'strideLength', 'text-zinc-500')}`}
                    title={cellTitle(i, 'strideLength')}
                  >
                    {c.strideLength != null
                      ? `${c.strideLength.toFixed(calibrated ? 2 : 0)}${unit}`
                      : '—'}
                  </td>
                  <td
                    className={`px-1.5 py-0.5 tabular-nums ${cellClass(i, 'contactLength', 'text-zinc-500')}`}
                    title={cellTitle(i, 'contactLength')}
                  >
                    {c.contactLength != null
                      ? `${c.contactLength.toFixed(2)}${unit}`
                      : '—'}
                  </td>
                  <td className="px-1.5 py-0.5 tabular-nums text-zinc-500">
                    {c.flightDistance != null
                      ? `${c.flightDistance.toFixed(2)}${unit}`
                      : '—'}
                  </td>
                  <td className="px-1.5 py-0.5 tabular-nums text-zinc-500">
                    {c.dutyFactor != null
                      ? `${(c.dutyFactor * 100).toFixed(0)}%`
                      : '—'}
                  </td>
                  <td className="px-1.5 py-0.5 tabular-nums text-zinc-500">
                    {c.rsiSprint != null ? c.rsiSprint.toFixed(2) : '—'}
                  </td>
                  <td
                    className={`px-1.5 py-0.5 tabular-nums ${cellClass(i, 'stepFrequency', 'text-zinc-500')}`}
                    title={cellTitle(i, 'stepFrequency')}
                  >
                    {c.stepFrequency !== null
                      ? `${c.stepFrequency.toFixed(2)}Hz`
                      : '—'}
                  </td>
                  <td
                    className={`px-1.5 py-0.5 tabular-nums ${cellClass(i, 'comDistance', 'text-zinc-500')}`}
                    title={cellTitle(i, 'comDistance')}
                  >
                    {c.comDistance !== null
                      ? `${c.comDistance > 0 ? '+' : ''}${c.comDistance.toFixed(calibrated ? 2 : 0)}${unit}`
                      : '—'}
                  </td>
                  {onDelete && (
                    <td className="px-1 py-0.5">
                      {c.id && (
                        <button
                          onClick={() => onDelete(c.id!)}
                          className="text-xs text-red-500/60 hover:text-red-400 transition-colors cursor-pointer leading-none"
                          title="Delete contact"
                        >
                          ×
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
