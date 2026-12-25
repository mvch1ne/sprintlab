// ── CoM tab ────────────────────────────────────────────────────────────────────
import { useState, useCallback, useMemo } from 'react';
import { Sparkline } from './Sparkline';
import { SectionHead } from './SectionHead';
import { MetricHelp } from './MetricHelp';
import type { CoMSeries, GroundContactEvent } from '../useSprintMetrics';
import {
  downsampleSeries,
  analyzeSprintSegment,
  computeForceVelocityProfile,
  computeStaticSprintSplits,
} from '../sprintMath';

export function CoMTab({
  comSeries,
  com,
  contacts = [],
  frame,
  fps,
  comEvents,
  sprintStart,
  sprintFinish,
  sprintMode,
  sprintDirection,
  confirmedSprintStart,
  reactionTime,
  reactionTimeEnabled,
  setReactionTime,
  setReactionTimeEnabled,
  onSeekToFrame,
}: {
  comSeries: CoMSeries;
  com: { frame: number; x: number | null; y: number | null }[];
  contacts?: GroundContactEvent[];
  frame: number;
  fps: number;
  comEvents: { frame: number; comSite: { x: number; y: number } }[];
  sprintStart: { frame: number; site: { x: number; y: number } } | null;
  sprintFinish: { frame: number; site: { x: number; y: number } } | null;
  sprintMode: 'static' | 'flying';
  sprintDirection: 'ltr' | 'rtl';
  confirmedSprintStart: number | null;
  reactionTime: number;
  reactionTimeEnabled: boolean;
  setReactionTime: (t: number) => void;
  setReactionTimeEnabled: (v: boolean) => void;
  onSeekToFrame?: (frame: number) => void;
}) {
  const n = comSeries.x.length;
  const f = Math.min(frame, n - 1);
  const { step } = useMemo(
    () => downsampleSeries(comSeries.x, 100),
    [comSeries.x],
  );
  const spark = useCallback(
    (arr: number[]) => downsampleSeries(arr, 100).data,
    [],
  );
  const pct = n > 1 ? (f / (n - 1)) * 100 : 0;
  const color = '#a78bfa';

  // Force-Velocity optional athlete parameters (static mode)
  const [showFV, setShowFV] = useState(false);
  const [massKg, setMassKg] = useState(75);
  const [heightM, setHeightM] = useState(1.78);

  const fvProfile = useMemo(() => {
    if (sprintMode !== 'static' || !showFV || contacts.length < 5) return null;
    const steps = [];
    for (let i = 0; i < contacts.length - 1; i++) {
      const curr = contacts[i];
      const next = contacts[i + 1];
      if (
        (confirmedSprintStart !== null && curr.liftFrame <= confirmedSprintStart) ||
        next.missedContralateral ||
        curr.stepTime == null ||
        curr.stepTime <= 0 ||
        curr.stepLength == null
      ) {
        continue;
      }
      const f0 = Math.max(0, Math.min(n - 1, curr.contactFrame));
      const f1 = Math.max(0, Math.min(n - 1, next.contactFrame));
      steps.push({
        vAvg: curr.stepLength / curr.stepTime,
        vStart: comSeries.speed[f0] ?? 0,
        vEnd: comSeries.speed[f1] ?? 0,
        dt: curr.stepTime,
      });
    }
    return computeForceVelocityProfile(steps, massKg, heightM);
  }, [
    sprintMode,
    showFV,
    contacts,
    confirmedSprintStart,
    comSeries.speed,
    n,
    massKg,
    heightM,
  ]);

  // Map downsampled sparkline index back to original frame index
  const handleSparkSeek = useCallback(
    (sparkIndex: number) => { onSeekToFrame?.(sparkIndex * step); },
    [onSeekToFrame, step],
  );
  const seekProp = onSeekToFrame ? handleSparkSeek : undefined;

  // Manual overrides for crossing frames, keyed by current marker geometry so
  // moving/clearing markers or loading a new video resets overrides automatically.
  const markerKey = `${n}|${sprintStart?.frame ?? ''}:${sprintStart?.site.x ?? ''}|${sprintFinish?.frame ?? ''}:${sprintFinish?.site.x ?? ''}`;
  const [staticOverrideState, setStaticOverrideState] = useState<{ key: string; value: number } | null>(null);
  const [flyEntryOverrideState, setFlyEntryOverrideState] = useState<{ key: string; value: number } | null>(null);
  const [flyExitOverrideState, setFlyExitOverrideState] = useState<{ key: string; value: number } | null>(null);

  const staticCrossingOverride =
    staticOverrideState?.key === markerKey ? staticOverrideState.value : null;
  const flyEntryOverride =
    flyEntryOverrideState?.key === markerKey ? flyEntryOverrideState.value : null;
  const flyExitOverride =
    flyExitOverrideState?.key === markerKey ? flyExitOverrideState.value : null;

  const setStaticCrossingOverride = (value: number | null) =>
    setStaticOverrideState(value === null ? null : { key: markerKey, value });
  const setFlyEntryOverride = (value: number | null) =>
    setFlyEntryOverrideState(value === null ? null : { key: markerKey, value });
  const setFlyExitOverride = (value: number | null) =>
    setFlyExitOverrideState(value === null ? null : { key: markerKey, value });

  // Sprint direction drives all sign conventions here.
  // Inferred from marker geometry when markers are placed (with user confirmation); overridable via header toggle.
  const movingPositive = sprintDirection === 'ltr';

  // Dismiss-able RTL confirmation banner state (auto-resets if direction changes away from RTL).
  const [dismissedDir, setDismissedDir] = useState<'ltr' | 'rtl' | null>(null);
  const rtlBannerDismissed = dismissedDir === sprintDirection;

  /**
   * Find the fractional frame at which com.x (raw pose pixels — the same
   * coordinates used to draw the marker on screen) crosses markerX.
   * Skips dropped pose frames (null) so missing detections never cause false crossings.
   */
  const findCrossing = (markerX: number, startFrom = 0): number | null => {
    let lastFi: number | null = null;
    let lastX: number | null = null;
    for (let fi = Math.max(0, startFrom); fi < com.length; fi++) {
      const curr = com[fi]?.x ?? null;
      if (curr === null) continue;
      if (lastX !== null && lastFi !== null) {
        const crosses = movingPositive
          ? lastX < markerX && curr >= markerX
          : lastX > markerX && curr <= markerX;
        if (crosses) {
          const denom = curr - lastX;
          const frac = denom !== 0 ? (markerX - lastX) / denom : 0;
          return lastFi + frac * (fi - lastFi);
        }
      }
      if (curr === markerX && lastFi !== null) return fi;
      lastFi = fi;
      lastX = curr;
    }
    return null;
  };

  /** Interpolate comSeries.x at a fractional frame index. */
  const interpComX = (frac: number): number => {
    const lo = Math.floor(frac);
    const hi = Math.min(lo + 1, n - 1);
    const t = frac - lo;
    return (comSeries.x[lo] ?? 0) * (1 - t) + (comSeries.x[hi] ?? 0) * t;
  };

  // Shared sparklines + events table.
  const renderSpeedAccel = (
    gateSpeed: number[],
    gateAccel: number[],
    relDisp: (fi: number) => number,
    speedSubLabel: string,
    getTime?: (fi: number) => number,
  ) => (
    <>
      <SectionHead
        label="Displacement (m)"
        color={color}
        metricKey="comDisplacement"
      />
      <div className="px-3 py-2 border-b border-zinc-100 dark:border-zinc-800/60">
        <div className="flex justify-between mb-1">
          <span className="text-xs font-mono text-zinc-500">
            <MetricHelp metric="comDisplacement">From start line</MetricHelp>
          </span>
          <span className="text-xs font-mono tabular-nums" style={{ color }}>
            {relDisp(f).toFixed(2)} m
          </span>
        </div>
        <Sparkline
          data={spark(comSeries.x.map((_, i) => relDisp(i)))}
          color={color}
          height={18}
          playheadPct={pct}
          unit=" m"
          precision={2}
          onSeek={seekProp}
        />
      </div>

      <SectionHead label="Speed (m/s)" color={color} metricKey="comSpeed" />
      <div className="px-3 py-2 border-b border-zinc-100 dark:border-zinc-800/60">
        <div className="flex justify-between mb-1">
          <span className="text-xs font-mono text-zinc-500">
            <MetricHelp metric="comSpeed">{speedSubLabel}</MetricHelp>
          </span>
          <span className="text-xs font-mono tabular-nums" style={{ color }}>
            {relDisp(f) < 0 ? '—' : `${(gateSpeed[f] ?? 0).toFixed(2)} m/s`}
          </span>
        </div>
        <Sparkline
          data={spark(gateSpeed)}
          color={color}
          height={22}
          playheadPct={pct}
          unit=" m/s"
          precision={2}
          onSeek={seekProp}
        />
      </div>

      <SectionHead
        label="Acceleration (m/s²)"
        color={color}
        metricKey="comAccel"
      />
      <div className="px-3 py-2 border-b border-zinc-100 dark:border-zinc-800/60">
        <div className="flex justify-between mb-1">
          <span className="text-xs font-mono text-zinc-500">
            <MetricHelp metric="comAccel">Δv/Δt</MetricHelp>
          </span>
          <span className="text-xs font-mono tabular-nums" style={{ color }}>
            {relDisp(f) < 0 ? '—' : `${(gateAccel[f] ?? 0).toFixed(2)} m/s²`}
          </span>
        </div>
        <Sparkline
          data={spark(gateAccel)}
          color={color}
          height={18}
          playheadPct={pct}
          unit=" m/s²"
          precision={2}
          onSeek={seekProp}
        />
      </div>

      {comEvents.length > 0 && (
        <>
          <SectionHead label="Recorded Events" color={color} />
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full text-xs font-mono border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800">
                  {[
                    '#',
                    'Frame',
                    ...(getTime ? ['Time (s)'] : []),
                    'Speed (m/s)',
                    'Accel (m/s²)',
                    'Disp (m)',
                  ].map((h) => (
                    <th
                      key={h}
                      className="px-1.5 py-1 text-left text-zinc-400 uppercase tracking-wide font-normal"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {comEvents.map((evt, i) => {
                  const ef = Math.min(evt.frame, n - 1);
                  return (
                    <tr
                      key={i}
                      className="border-b border-zinc-100 dark:border-zinc-800/40"
                    >
                      <td className="px-1.5 py-0.5 text-zinc-400">E{i + 1}</td>
                      <td className="px-1.5 py-0.5 tabular-nums text-zinc-500">
                        {evt.frame}
                      </td>
                      {getTime && (
                        <td className="px-1.5 py-0.5 tabular-nums text-violet-300">
                          {relDisp(ef) < 0 ? '—' : getTime(ef).toFixed(3)}
                        </td>
                      )}
                      <td
                        className="px-1.5 py-0.5 tabular-nums"
                        style={{ color }}
                      >
                        {relDisp(ef) < 0 ? '—' : (gateSpeed[ef] ?? 0).toFixed(2)}
                      </td>
                      <td className="px-1.5 py-0.5 tabular-nums text-zinc-500">
                        {relDisp(ef) < 0 ? '—' : (gateAccel[ef] ?? 0).toFixed(2)}
                      </td>
                      <td className="px-1.5 py-0.5 tabular-nums text-zinc-500">
                        {relDisp(ef).toFixed(2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );

  // ── STATIC MODE ───────────────────────────────────────────────────────────────
  if (sprintMode === 'static') {
    if (confirmedSprintStart === null) {
      return (
        <div className="px-4 py-8 flex flex-col gap-2 items-center text-center">
          <div className="w-2 h-2 rounded-full bg-amber-400" />
          <span className="text-xs uppercase tracking-widest text-amber-500">
            First movement required
          </span>
          <span className="text-xs text-zinc-500 font-mono">
            Seek to the first movement frame and click the Flag button (or
            confirm the proposed frame)
          </span>
        </div>
      );
    }
    if (!sprintStart) {
      return (
        <div className="px-4 py-8 flex flex-col gap-2 items-center text-center">
          <div className="w-2 h-2 rounded-full bg-cyan-400" />
          <span className="text-xs uppercase tracking-widest text-cyan-500">
            Start line required
          </span>
          <span className="text-xs text-zinc-500 font-mono">
            Use Annotate → Start to place the start line post
          </span>
        </div>
      );
    }

    const startIdx = Math.min(confirmedSprintStart, n - 1);
    const RT = reactionTimeEnabled ? reactionTime : 0;

    // Auto-detect the fractional frame where CoM (raw pixels) crosses the start marker.
    const autoCrossingFrac = findCrossing(sprintStart.site.x);
    const autoCrossingFrame =
      autoCrossingFrac !== null ? Math.round(autoCrossingFrac) : null;

    // Apply manual override if set; clamp to valid range.
    const effectiveCrossingFrac =
      staticCrossingOverride !== null
        ? Math.max(0, Math.min(n - 1, staticCrossingOverride))
        : autoCrossingFrac;
    const effectiveCrossingFrame =
      staticCrossingOverride !== null
        ? Math.max(0, Math.min(n - 1, staticCrossingOverride))
        : autoCrossingFrame;

    // xAtCrossing in comSeries.x metre space — interpolated at the effective crossing frame.
    // Fallback: anchor at first-movement frame if CoM never reaches the start line.
    const xAtCrossing =
      effectiveCrossingFrac !== null
        ? interpComX(effectiveCrossingFrac)
        : (comSeries.x[startIdx] ?? 0);

    // sign: +1 for rightward, -1 for leftward — so relDisp is always ≥ 0 past start.
    const dir = movingPositive ? 1 : -1;

    // Static mode: use instantaneous velocity — frame-by-frame |dCoM/dt| — not d/elapsed.
    // This leverages the per-frame pose data to give true instantaneous speed at every frame,
    // rather than an average that depends on total elapsed time (and hence reaction time).
    const gateSpeed = new Array(n).fill(0) as number[];
    const gateAccel = new Array(n).fill(0) as number[];
    for (let fi = startIdx + 1; fi < n; fi++) {
      const d = ((comSeries.x[fi] ?? 0) - xAtCrossing) * dir;
      if (d < 0) continue; // mask frames before start line
      gateSpeed[fi] = comSeries.speed[fi] ?? 0;
      gateAccel[fi] = comSeries.accel[fi] ?? 0;
    }

    const relDisp = (fi: number) =>
      ((comSeries.x[Math.min(fi, n - 1)] ?? 0) - xAtCrossing) * dir;

    const relDispArr = comSeries.x.map((v) => (v - xAtCrossing) * dir);

    // Optional Finish line crossing in Static Start mode
    const staticFinishFrac = sprintFinish
      ? findCrossing(sprintFinish.site.x, startIdx)
      : null;
    const staticFinishDist =
      staticFinishFrac !== null && staticFinishFrac > startIdx
        ? (interpComX(staticFinishFrac) - xAtCrossing) * dir
        : null;
    const hasStaticFinish =
      staticFinishFrac !== null &&
      staticFinishFrac > startIdx &&
      staticFinishDist !== null &&
      staticFinishDist > 0.5;

    const staticSplits = computeStaticSprintSplits(
      relDispArr,
      startIdx,
      fps,
      RT,
      hasStaticFinish
        ? { frameExact: staticFinishFrac, distanceM: staticFinishDist }
        : null,
    );

    const summaryTimeS = hasStaticFinish
      ? (staticFinishFrac - startIdx) / fps + RT
      : f >= startIdx
        ? (f - startIdx) / fps + RT
        : null;
    const summaryDistM = hasStaticFinish
      ? staticFinishDist
      : Math.max(0, relDisp(f));
    const summaryMeanSpeed =
      summaryTimeS !== null && summaryTimeS > 1e-6 && summaryDistM > 0.05
        ? summaryDistM / summaryTimeS
        : null;

    return (
      <div>
        {/* RTL confirmation banner */}
        {sprintDirection === 'rtl' && !rtlBannerDismissed && (
          <div className="px-3 py-1.5 border-b border-amber-500/30 bg-amber-500/10 flex items-center gap-2">
            <span className="text-xs font-mono text-amber-400 flex-1">← Right-to-left sprint detected</span>
            <button
              onClick={() => setDismissedDir(sprintDirection)}
              className="text-xs text-zinc-500 hover:text-amber-300 transition-colors cursor-pointer"
            >
              ✓ Ok
            </button>
          </div>
        )}
        {/* RT controls */}
        <div className="px-3 py-1.5 border-b border-zinc-100 dark:border-zinc-800/60 flex items-center gap-2 flex-wrap">
          <span className="text-xs uppercase tracking-widest text-zinc-500 shrink-0">
            <MetricHelp metric="reactionTime" side="bottom">
              Reaction time
            </MetricHelp>
          </span>
          <button
            onClick={() => setReactionTimeEnabled(!reactionTimeEnabled)}
            className={`text-xs font-mono px-1.5 py-0.5 rounded-sm border transition-colors cursor-pointer
              ${reactionTimeEnabled ? 'border-violet-500/50 text-violet-400 bg-violet-500/10' : 'border-zinc-600 text-zinc-500'}`}
          >
            {reactionTimeEnabled ? 'ON' : 'OFF'}
          </button>
          {reactionTimeEnabled && (
            <>
              <input
                type="number"
                value={Math.round(reactionTime * 1000)}
                onChange={(e) =>
                  setReactionTime(
                    Math.max(0, Math.min(1000, Number(e.target.value))) / 1000,
                  )
                }
                className="w-12 text-xs font-mono bg-zinc-900 border border-zinc-700 rounded-sm px-1 py-0.5 text-violet-300 tabular-nums text-center"
                min={0}
                max={1000}
                step={10}
              />
              <span className="text-xs text-zinc-500 font-mono">ms</span>
            </>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            <span className="text-xs font-mono text-zinc-500">Crossed fr</span>
            <input
              type="number"
              min={0}
              max={n - 1}
              value={effectiveCrossingFrame ?? ''}
              placeholder={
                autoCrossingFrame !== null ? String(autoCrossingFrame) : '—'
              }
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                setStaticCrossingOverride(!isNaN(v) && v >= 0 ? v : null);
              }}
              className={`w-14 text-xs font-mono rounded-sm px-1 py-0.5 tabular-nums text-center outline-none
                ${
                  staticCrossingOverride !== null
                    ? 'bg-violet-950/60 border border-violet-500/60 text-violet-300'
                    : 'bg-zinc-900 border border-zinc-700 text-cyan-400'
                }`}
            />
            {staticCrossingOverride !== null && (
              <button
                onClick={() => setStaticCrossingOverride(null)}
                title="Reset to auto-detected"
                className="text-xs text-zinc-500 hover:text-cyan-400 transition-colors cursor-pointer leading-none"
              >
                ↺
              </button>
            )}
          </div>
        </div>

        {/* Static Sprint Summary — directly reflects Reaction Time ON/OFF */}
        <div className="grid grid-cols-3 divide-x divide-zinc-100 dark:divide-zinc-800/60 border-b border-zinc-100 dark:border-zinc-800/60">
          <div className="px-2 py-2 flex flex-col gap-0.5">
            <span className="text-[10px] uppercase tracking-widest text-zinc-500">
              {reactionTimeEnabled ? 'Race time' : 'Move time'}
            </span>
            <div className="flex items-baseline gap-0.5">
              <span
                className="text-base font-mono tabular-nums"
                style={{ color }}
              >
                {summaryTimeS !== null ? summaryTimeS.toFixed(3) : '—'}
              </span>
              {summaryTimeS !== null && (
                <span className="text-xs font-mono text-zinc-500">s</span>
              )}
            </div>
            <span className="text-[9px] font-mono text-zinc-500">
              {reactionTimeEnabled
                ? `incl. +${Math.round(RT * 1000)}ms RT`
                : '0ms RT (move)'}
            </span>
          </div>

          <div className="px-2 py-2 flex flex-col gap-0.5">
            <span className="text-[10px] uppercase tracking-widest text-zinc-500">
              {hasStaticFinish ? 'Finish dist' : 'Distance'}
            </span>
            <div className="flex items-baseline gap-0.5">
              <span
                className="text-base font-mono tabular-nums"
                style={{ color }}
              >
                {summaryDistM > 0 ? summaryDistM.toFixed(2) : '0.00'}
              </span>
              <span className="text-xs font-mono text-zinc-500">m</span>
            </div>
            <span className="text-[9px] font-mono text-zinc-500">
              {hasStaticFinish ? 'Start → Finish' : `at fr ${f}`}
            </span>
          </div>

          <div className="px-2 py-2 flex flex-col gap-0.5">
            <span className="text-[10px] uppercase tracking-widest text-zinc-500">
              Mean speed
            </span>
            <div className="flex items-baseline gap-0.5">
              <span
                className="text-base font-mono tabular-nums"
                style={{ color }}
              >
                {summaryMeanSpeed !== null ? summaryMeanSpeed.toFixed(2) : '—'}
              </span>
              {summaryMeanSpeed !== null && (
                <span className="text-xs font-mono text-zinc-500">m/s</span>
              )}
            </div>
            <span className="text-[9px] font-mono text-zinc-500">
              d / t {reactionTimeEnabled ? '(incl. RT)' : '(move)'}
            </span>
          </div>
        </div>

        {/* Automatic Distance Splits (5 m, 10 m, ..., + Finish) */}
        {staticSplits.length > 0 && (
          <>
            <SectionHead
              label={`Distance Splits (${reactionTimeEnabled ? `+${Math.round(RT * 1000)}ms RT` : 'Movement only'})`}
              color={color}
              metricKey="reactionTime"
            />
            <div className="overflow-x-auto scrollbar-thin border-b border-zinc-100 dark:border-zinc-800/60">
              <table className="w-full text-[11px] font-mono border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800 text-[9.5px] text-zinc-400 uppercase tracking-wide">
                    <th className="px-2 py-1 text-left font-normal">Split</th>
                    <th className="px-1.5 py-1 text-right font-normal">Time</th>
                    <th className="px-1.5 py-1 text-right font-normal">Seg</th>
                    <th className="px-1.5 py-1 text-right font-normal">Seg V</th>
                    <th className="px-2 py-1 text-right font-normal">Mean V</th>
                  </tr>
                </thead>
                <tbody>
                  {staticSplits.map((sp) => (
                    <tr
                      key={sp.label}
                      onClick={() => onSeekToFrame?.(Math.round(sp.frameExact))}
                      title={`Seek to frame ${Math.round(sp.frameExact)}`}
                      className={`border-b border-zinc-100 dark:border-zinc-800/40 transition-colors ${
                        onSeekToFrame
                          ? 'cursor-pointer hover:bg-zinc-100/70 dark:hover:bg-zinc-900/80'
                          : ''
                      } ${sp.isFinish ? 'bg-orange-500/5' : ''}`}
                    >
                      <td
                        className={`px-2 py-1 ${
                          sp.isFinish
                            ? 'text-orange-400 font-medium'
                            : 'text-zinc-300'
                        }`}
                      >
                        {sp.label}
                      </td>
                      <td className="px-1.5 py-1 text-right tabular-nums text-violet-300">
                        {sp.cumulativeTimeS.toFixed(3)}s
                      </td>
                      <td className="px-1.5 py-1 text-right tabular-nums text-zinc-400">
                        {sp.segmentTimeS.toFixed(3)}s
                      </td>
                      <td className="px-1.5 py-1 text-right tabular-nums text-zinc-300">
                        {sp.segmentSpeedMs.toFixed(2)}
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums text-zinc-400">
                        {sp.meanRaceSpeedMs.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="px-2 py-1 text-[9px] font-mono text-zinc-500">
                RT shifts Race Time, Splits &amp; Mean Speed (d/t); Spline Speed, Accel &amp; F-V stay anchored at first movement.
              </div>
            </div>
          </>
        )}

        {renderSpeedAccel(
          gateSpeed,
          gateAccel,
          relDisp,
          'Spline |dCoM/dt|',
          (fi) => (fi - startIdx) / fps + RT,
        )}

        {/* Optional Force-Velocity Profile (Video Estimate — Samozino/Morin) */}
        <SectionHead
          label="Force-Velocity (Video Estimate)"
          color="#38bdf8"
          metricKey="fvProfile"
        />
        <div className="px-3 py-2 border-b border-zinc-100 dark:border-zinc-800/60 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono text-zinc-500">
              Samozino/Morin horizontal F-V
            </span>
            <button
              onClick={() => setShowFV((v) => !v)}
              className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded-sm border transition-colors cursor-pointer ${
                showFV
                  ? 'border-sky-500/50 text-sky-400 bg-sky-500/10'
                  : 'border-zinc-600 text-zinc-500 hover:text-zinc-300'
              }`}
            >
              {showFV ? 'Hide' : 'Enable'}
            </button>
          </div>
          {showFV && (
            <>
              <div className="flex items-center gap-2 text-xs font-mono">
                <label className="flex items-center gap-1 text-zinc-500">
                  Mass
                  <input
                    type="number"
                    min={30}
                    max={160}
                    step={1}
                    value={massKg}
                    onChange={(e) => setMassKg(Math.max(30, Number(e.target.value) || 75))}
                    className="w-12 bg-zinc-900 border border-zinc-700 rounded-sm px-1 py-0.5 text-sky-300 tabular-nums text-center"
                  />
                  kg
                </label>
                <label className="flex items-center gap-1 text-zinc-500">
                  Height
                  <input
                    type="number"
                    min={1.2}
                    max={2.3}
                    step={0.01}
                    value={heightM}
                    onChange={(e) => setHeightM(Math.max(1.2, Number(e.target.value) || 1.78))}
                    className="w-14 bg-zinc-900 border border-zinc-700 rounded-sm px-1 py-0.5 text-sky-300 tabular-nums text-center"
                  />
                  m
                </label>
              </div>
              {fvProfile ? (
                <div className="grid grid-cols-2 gap-1.5 text-xs font-mono pt-1">
                  <div className="p-1.5 rounded-sm bg-zinc-900/60 border border-zinc-800">
                    <div className="text-[10px] text-zinc-500 uppercase">
                      <MetricHelp metric="fvF0">
                        F<sub>0</sub>
                      </MetricHelp>
                    </div>
                    <div className="text-sky-400 tabular-nums">
                      {fvProfile.f0.toFixed(0)} N{' '}
                      <span className="text-zinc-500">({fvProfile.f0Rel.toFixed(1)} N/kg)</span>
                    </div>
                  </div>
                  <div className="p-1.5 rounded-sm bg-zinc-900/60 border border-zinc-800">
                    <div className="text-[10px] text-zinc-500 uppercase">
                      <MetricHelp metric="fvV0">
                        V<sub>0</sub>
                      </MetricHelp>
                    </div>
                    <div className="text-sky-400 tabular-nums">
                      {fvProfile.v0.toFixed(2)} m/s
                    </div>
                  </div>
                  <div className="p-1.5 rounded-sm bg-zinc-900/60 border border-zinc-800">
                    <div className="text-[10px] text-zinc-500 uppercase">
                      <MetricHelp metric="fvPmax">
                        P<sub>max</sub>
                      </MetricHelp>
                    </div>
                    <div className="text-sky-400 tabular-nums">
                      {fvProfile.pMax.toFixed(0)} W{' '}
                      <span className="text-zinc-500">({fvProfile.pMaxRel.toFixed(1)} W/kg)</span>
                    </div>
                  </div>
                  <div className="p-1.5 rounded-sm bg-zinc-900/60 border border-zinc-800">
                    <div className="text-[10px] text-zinc-500 uppercase">
                      <MetricHelp metric="fvSlope">
                        Slope (S<sub>fv</sub>)
                      </MetricHelp>
                    </div>
                    <div className="text-zinc-300 tabular-nums">
                      {fvProfile.slopeRel.toFixed(2)}{' '}
                      <span className="text-zinc-500 text-[10px]">
                        · R² {fvProfile.rSquared.toFixed(2)} ({fvProfile.nSteps})
                      </span>
                    </div>
                  </div>
                  <div className="col-span-2 text-[9px] font-mono text-zinc-500 pt-0.5">
                    Anchored from first movement · excludes RT
                  </div>
                </div>
              ) : (
                <p className="text-[10px] font-mono text-zinc-500 italic">
                  Requires ≥ 4 accelerating steps (best over 20–30 m clip).
                </p>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  // ── FLYING MODE ───────────────────────────────────────────────────────────────
  if (sprintMode === 'flying') {
    if (!sprintStart) {
      return (
        <div className="px-4 py-8 flex flex-col gap-2 items-center text-center">
          <div className="w-2 h-2 rounded-full bg-cyan-400" />
          <span className="text-xs uppercase tracking-widest text-cyan-500">
            Fly zone entry required
          </span>
          <span className="text-xs text-zinc-500 font-mono">
            Use Annotate → Start to mark the entry line
          </span>
        </div>
      );
    }
    if (!sprintFinish) {
      return (
        <div className="px-4 py-8 flex flex-col gap-2 items-center text-center">
          <div className="w-2 h-2 rounded-full bg-orange-400" />
          <span className="text-xs uppercase tracking-widest text-orange-500">
            Fly zone exit required
          </span>
          <span className="text-xs text-zinc-500 font-mono">
            Use Annotate → Finish to mark the exit line
          </span>
        </div>
      );
    }

    // Auto-detect fractional frames where CoM (raw pixels) crosses entry/exit markers.
    const autoEntryFrac = findCrossing(sprintStart.site.x);
    const autoExitFrac =
      autoEntryFrac !== null
        ? findCrossing(sprintFinish.site.x, Math.floor(autoEntryFrac))
        : null;

    // Apply manual overrides if set; clamp to valid range.
    const entryFrac: number | null =
      flyEntryOverride !== null
        ? Math.max(0, Math.min(n - 1, flyEntryOverride))
        : autoEntryFrac;
    const exitFrac: number | null =
      flyExitOverride !== null
        ? Math.max(0, Math.min(n - 1, flyExitOverride))
        : autoExitFrac;

    if (entryFrac === null || exitFrac === null || exitFrac <= entryFrac) {
      return (
        <div className="px-4 py-8 flex flex-col gap-2 items-center text-center">
          <div className="w-2 h-2 rounded-full bg-zinc-500" />
          <span className="text-xs uppercase tracking-widest text-zinc-500">
            {entryFrac === null
              ? 'CoM never reaches entry marker'
              : 'CoM never reaches exit marker (or exit before entry)'}
          </span>
          <span className="text-xs text-zinc-600 font-mono">
            Check that Start comes before Finish and markers are within the
            athlete's path — or enter frames manually below
          </span>
          {/* Manual override inputs even when auto fails */}
          <div className="mt-2 flex flex-col gap-2 w-full max-w-50">
            {(['entry', 'exit'] as const).map((side) => {
              const isEntry = side === 'entry';
              const override = isEntry ? flyEntryOverride : flyExitOverride;
              const setOverride = isEntry
                ? setFlyEntryOverride
                : setFlyExitOverride;
              const autoVal = isEntry ? autoEntryFrac : autoExitFrac;
              return (
                <div key={side} className="flex items-center gap-1.5">
                  <span className="text-xs font-mono text-zinc-500 w-12 text-right capitalize">
                    {side} fr
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={n - 1}
                    value={override ?? ''}
                    placeholder={autoVal !== null ? autoVal.toFixed(1) : '—'}
                    onChange={(e) => {
                      const v = parseInt(e.target.value, 10);
                      setOverride(!isNaN(v) && v >= 0 ? v : null);
                    }}
                    className={`w-16 text-xs font-mono rounded-sm px-1 py-0.5 tabular-nums text-center outline-none
                      ${
                        override !== null
                          ? 'bg-violet-950/60 border border-violet-500/60 text-violet-300'
                          : 'bg-zinc-900 border border-zinc-700 text-orange-400'
                      }`}
                  />
                  {override !== null && (
                    <button
                      onClick={() => setOverride(null)}
                      title="Reset to auto"
                      className="text-xs text-zinc-500 hover:text-orange-400 transition-colors cursor-pointer"
                    >
                      ↺
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    const flyTime = (exitFrac - entryFrac) / fps;

    // Fly distance = CoM horizontal travel between entry and exit (metres, already calibrated).
    const interpX = (frac: number) => {
      const lo = Math.floor(frac);
      const hi = Math.min(lo + 1, n - 1);
      const t = frac - lo;
      return (comSeries.xNormalized[lo] ?? 0) * (1 - t) + (comSeries.xNormalized[hi] ?? 0) * t;
    };
    const xStartM = interpX(entryFrac);
    const xFinishM = interpX(exitFrac);
    const flyDistance = Math.abs(xFinishM - xStartM);
    const flyVelocity = flyTime > 0 ? flyDistance / flyTime : 0;

    // Run full sprint timing & velocity QA pipeline (monotonic -> spline -> integral check -> constraint)
    const tAll = Array.from({ length: n }, (_, i) => i / fps);
    const segAnalysis = analyzeSprintSegment(
      tAll,
      comSeries.xNormalized,
      xStartM,
      xFinishM,
    );
    const qaStatus = segAnalysis?.validation.status;
    const qaColor =
      qaStatus === 'excellent' || qaStatus === 'acceptable'
        ? 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10'
        : qaStatus === 'review'
          ? 'text-amber-400 border-amber-500/40 bg-amber-500/10'
          : 'text-red-400 border-red-500/40 bg-red-500/10';

    return (
      <div>
        {/* RTL confirmation banner */}
        {sprintDirection === 'rtl' && !rtlBannerDismissed && (
          <div className="px-3 py-1.5 border-b border-amber-500/30 bg-amber-500/10 flex items-center gap-2">
            <span className="text-xs font-mono text-amber-400 flex-1">← Right-to-left sprint detected</span>
            <button
              onClick={() => setDismissedDir(sprintDirection)}
              className="text-xs text-zinc-500 hover:text-amber-300 transition-colors cursor-pointer"
            >
              ✓ Ok
            </button>
          </div>
        )}
        <SectionHead
          label="Fly zone result"
          color="#f97316"
          metricKey="flyVelocity"
        />
        <div className="grid grid-cols-3 divide-x divide-zinc-100 dark:divide-zinc-800/60 border-b border-zinc-100 dark:border-zinc-800/60">
          {(
            [
              {
                label: 'Fly time',
                value: flyTime.toFixed(3),
                unit: 's',
                metric: 'flyTime',
              },
              {
                label: 'Distance',
                value: flyDistance.toFixed(2),
                unit: 'm',
                metric: 'comDisplacement',
              },
              {
                label: 'Avg Zone Velocity',
                value: flyVelocity.toFixed(2),
                unit: 'm/s',
                metric: 'flyVelocity',
              },
            ] as const
          ).map(({ label, value, unit, metric }) => (
            <div key={label} className="px-2 py-2 flex flex-col gap-0.5">
              <span className="text-xs uppercase tracking-widest text-zinc-500">
                <MetricHelp metric={metric} side="bottom">
                  {label}
                </MetricHelp>
              </span>
              <div className="flex items-baseline gap-0.5">
                <span
                  className="text-base font-mono tabular-nums"
                  style={{ color: '#f97316' }}
                >
                  {value}
                </span>
                <span className="text-xs font-mono text-zinc-500">{unit}</span>
              </div>
            </div>
          ))}
        </div>

        {/* Velocity Pipeline QA (displacement integral check + constraint + plausibility) */}
        {segAnalysis && (
          <div className="px-3 py-1.5 border-b border-zinc-100 dark:border-zinc-800/60 flex flex-col gap-1 text-[10px] font-mono">
            <div className="flex items-center gap-1.5 flex-wrap">
              <MetricHelp metric="velocityQA" side="bottom">
                <span className={`px-1.5 py-0.5 rounded-sm border uppercase ${qaColor}`}>
                  ∫v dt err {segAnalysis.validation.errorPct.toFixed(1)}% ({segAnalysis.validation.status})
                </span>
              </MetricHelp>
              <span className="text-zinc-500 tabular-nums">
                Δv {segAnalysis.vCorrection >= 0 ? '+' : ''}{segAnalysis.vCorrection.toFixed(3)} m/s
              </span>
              {comSeries.monotonicCorrections > 0 && (
                <span className="text-zinc-500 tabular-nums">
                  · {comSeries.monotonicCorrections} fixed
                </span>
              )}
            </div>
            {segAnalysis.plausibilityFlags.length > 0 && (
              <div className="text-amber-400">
                ⚠ {segAnalysis.plausibilityFlags.join(' · ')}
              </div>
            )}
          </div>
        )}

        {/* Instantaneous velocity sparkline within the fly zone (displacement-constrained) */}
        {(() => {
          const zf0 = Math.max(0, Math.floor(entryFrac));
          const zf1 = Math.min(n - 1, Math.ceil(exitFrac));
          const rawZoneSpeed = comSeries.speed.slice(zf0, zf1 + 1);
          const zoneSpeed =
            segAnalysis && segAnalysis.validation.status !== 'reject'
              ? rawZoneSpeed.map((v) => Math.max(0, v + segAnalysis.vCorrection))
              : rawZoneSpeed;
          if (zoneSpeed.length < 2) return null;
          const inZone = f >= zf0 && f <= zf1;
          const instSpeed = inZone ? (zoneSpeed[f - zf0] ?? 0) : null;
          const headPct =
            inZone && zoneSpeed.length > 1
              ? ((f - zf0) / (zoneSpeed.length - 1)) * 100
              : undefined;
          return (
            <>
              <SectionHead label="Instantaneous velocity in zone (m/s)" color="#f97316" />
              <div className="px-3 py-2 border-b border-zinc-100 dark:border-zinc-800/60">
                <div className="flex justify-between mb-1">
                  <span className="text-xs font-mono text-zinc-500">
                    {segAnalysis && segAnalysis.validation.status !== 'reject'
                      ? 'Constrained spline v(t)'
                      : 'Spline v(t)'}
                  </span>
                  <span
                    className="text-xs font-mono tabular-nums"
                    style={{ color: '#f97316' }}
                  >
                    {instSpeed !== null ? `${instSpeed.toFixed(2)} m/s` : '—'}
                  </span>
                </div>
                <Sparkline
                  data={zoneSpeed}
                  color="#f97316"
                  height={30}
                  playheadPct={headPct}
                  onSeek={onSeekToFrame ? (i) => onSeekToFrame(i + zf0) : undefined}
                  unit=" m/s"
                  precision={2}
                />
              </div>
            </>
          );
        })()}

        <div className="px-3 py-2 border-b border-zinc-100 dark:border-zinc-800/60 flex flex-col gap-1.5">
          {/* Entry frame — editable */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-mono text-zinc-500 shrink-0">
              Entry (Annotate → Start)
            </span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={n - 1}
                value={flyEntryOverride ?? Math.round(entryFrac)}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  setFlyEntryOverride(!isNaN(v) && v >= 0 ? v : null);
                }}
                className={`w-14 text-xs font-mono rounded-sm px-1 py-0.5 tabular-nums text-center outline-none
                  ${
                    flyEntryOverride !== null
                      ? 'bg-violet-950/60 border border-violet-500/60 text-violet-300'
                      : 'bg-zinc-900 border border-zinc-700 text-cyan-400'
                  }`}
              />
              <span className="text-xs font-mono text-zinc-500">
                · {(entryFrac / fps).toFixed(3)}s
              </span>
              {flyEntryOverride !== null && (
                <button
                  onClick={() => setFlyEntryOverride(null)}
                  title="Reset to auto"
                  className="text-xs text-zinc-500 hover:text-cyan-400 transition-colors cursor-pointer"
                >
                  ↺
                </button>
              )}
            </div>
          </div>
          {/* Exit frame — editable */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-mono text-zinc-500 shrink-0">
              Exit (Annotate → Finish)
            </span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={n - 1}
                value={flyExitOverride ?? Math.round(exitFrac)}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  setFlyExitOverride(!isNaN(v) && v >= 0 ? v : null);
                }}
                className={`w-14 text-xs font-mono rounded-sm px-1 py-0.5 tabular-nums text-center outline-none
                  ${
                    flyExitOverride !== null
                      ? 'bg-violet-950/60 border border-violet-500/60 text-violet-300'
                      : 'bg-zinc-900 border border-zinc-700 text-orange-400'
                  }`}
              />
              <span className="text-xs font-mono text-zinc-500">
                · {(exitFrac / fps).toFixed(3)}s
              </span>
              {flyExitOverride !== null && (
                <button
                  onClick={() => setFlyExitOverride(null)}
                  title="Reset to auto"
                  className="text-xs text-zinc-500 hover:text-orange-400 transition-colors cursor-pointer"
                >
                  ↺
                </button>
              )}
            </div>
          </div>
          <div className="flex justify-between">
            <span className="text-xs font-mono text-zinc-500">
              Distance from calibrated CoM
            </span>
            <span className="text-xs font-mono text-zinc-300">
              {flyDistance.toFixed(2)} m
            </span>
          </div>
        </div>
      </div>
    );
  }

  return null;
}
