import { useEffect, useRef, useState, useCallback } from 'react';
import {
  screenToVideoNorm,
  videoNormToScreen,
  type ViewportTransform,
} from '@/lib/viewportCoords';
import {
  fitPolynomialCalibration,
  type PolyCalibrationData,
  type PolyCalibrationMarker,
} from '../../sprintMath';
import { drawRoundedPill } from '../PoseEngine/poseRenderers';

export interface CalibrationData {
  pixelsPerMeter: number;
  lineStart: { x: number; y: number }; // normalized 0-1 within video frame
  lineEnd: { x: number; y: number };
  realMeters: number;
  aspectRatio: number; // videoWidth / videoHeight, stored so measurements can use same ratio
  /** Angle of the calibration line from horizontal, 0° = horizontal, 90° = vertical. */
  lineAngleDeg: number;
  /** Optional 2nd-order polynomial lens & tilt calibration along the running line. */
  polyCalibration?: PolyCalibrationData;
}

interface Props {
  active: boolean;
  /** Whether to display the saved calibration reference when not actively calibrating. */
  showCalibration?: boolean;
  transform: ViewportTransform;
  videoWidth: number;
  videoHeight: number;
  existingCalibration: CalibrationData | null;
  onCalibrationComplete: (data: CalibrationData) => void;
  onCancel: () => void;
  flipH?: boolean;
}

type CalMode = 'two-point' | 'multi-point';
type Step = 'pick_start' | 'pick_end' | 'enter_distance';

export const CalibrationOverlay = ({
  active,
  showCalibration = false,
  transform,
  videoWidth,
  videoHeight,
  existingCalibration,
  onCalibrationComplete,
  onCancel,
  flipH = false,
}: Props) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<CalMode>(
    existingCalibration?.polyCalibration ? 'multi-point' : 'two-point',
  );
  const [step, setStep] = useState<Step>('pick_start');
  const [pointA, setPointA] = useState<{ x: number; y: number } | null>(null);
  const [pointB, setPointB] = useState<{ x: number; y: number } | null>(null);
  const [polyMarkers, setPolyMarkers] = useState<PolyCalibrationMarker[]>([]);
  const [spacingInput, setSpacingInput] = useState('2');
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [distanceInput, setDistanceInput] = useState('');
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => {
      setCanvasSize({ w: canvas.offsetWidth, h: canvas.offsetHeight });
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  const screenToNorm = useCallback(
    (e: React.MouseEvent): { x: number; y: number } => {
      const rect = canvasRef.current!.getBoundingClientRect();
      return screenToVideoNorm(
        e.clientX - rect.left,
        e.clientY - rect.top,
        rect.width,
        rect.height,
        videoWidth,
        videoHeight,
        transform,
        flipH,
      );
    },
    [transform, videoWidth, videoHeight, flipH],
  );

  const normToCanvas = useCallback(
    (pt: { x: number; y: number }, w: number, h: number) =>
      videoNormToScreen(pt, w, h, videoWidth, videoHeight, transform, flipH),
    [transform, videoWidth, videoHeight, flipH],
  );

  // Draw loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;
    const w = canvas.offsetWidth;
    const h = canvas.offsetHeight;
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.clearRect(0, 0, w, h);

    const drawPoint = (
      pt: { x: number; y: number },
      color: string,
      label?: string,
    ) => {
      const { x, y } = normToCanvas(pt, w, h);
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.strokeStyle = color + '66';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
      if (label) {
        drawRoundedPill(
          ctx,
          x,
          y - 16,
          label,
          color + 'aa',
          color,
          'rgba(9,9,11,0.86)',
          '600 9px "DM Mono", monospace',
        );
      }
    };

    const drawLine = (
      a: { x: number; y: number },
      b: { x: number; y: number },
      color = '#38bdf8',
    ) => {
      const pa = normToCanvas(a, w, h);
      const pb = normToCanvas(b, w, h);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.75;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    };

    if (!active) {
      if (showCalibration && existingCalibration) {
        ctx.globalAlpha = 0.65;
        if (existingCalibration.polyCalibration) {
          const ms = existingCalibration.polyCalibration.markers;
          for (let i = 1; i < ms.length; i++) {
            drawLine(ms[i - 1], ms[i], '#f59e0b');
          }
          ms.forEach((m) => drawPoint(m, '#f59e0b', `${m.meters}m`));
        } else {
          drawLine(existingCalibration.lineStart, existingCalibration.lineEnd);
          drawPoint(existingCalibration.lineStart, '#38bdf8');
          drawPoint(existingCalibration.lineEnd, '#38bdf8');
        }
        ctx.globalAlpha = 1;
      }
      return;
    }

    if (mode === 'multi-point') {
      // Draw placed multi-point markers along the track
      for (let i = 1; i < polyMarkers.length; i++) {
        drawLine(polyMarkers[i - 1], polyMarkers[i], '#f59e0b');
      }
      if (polyMarkers.length > 0 && mousePos) {
        drawLine(polyMarkers[polyMarkers.length - 1], mousePos, '#f59e0b');
      }
      polyMarkers.forEach((m) => drawPoint(m, '#f59e0b', `${m.meters}m`));
    } else {
      // Draw existing calibration faintly if present
      if (existingCalibration && !pointA) {
        ctx.globalAlpha = 0.3;
        drawLine(existingCalibration.lineStart, existingCalibration.lineEnd);
        drawPoint(existingCalibration.lineStart, '#38bdf8');
        drawPoint(existingCalibration.lineEnd, '#38bdf8');
        ctx.globalAlpha = 1;
      }

      // Alignment guides (H/V) from pointA when picking second point
      if (pointA && step === 'pick_end' && mousePos) {
        const pa = normToCanvas(pointA, w, h);
        const pm = normToCanvas(mousePos, w, h);
        const dx = pm.x - pa.x;
        const dy = pm.y - pa.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 8) {
          const angleDeg =
            (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
          const isNearH = angleDeg < 8;
          const isNearV = angleDeg > 82;
          ctx.save();
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = isNearH ? '#38bdf8' : 'rgba(255,255,255,0.2)';
          ctx.lineWidth = isNearH ? 1 : 0.6;
          ctx.globalAlpha = isNearH ? 0.9 : 0.4;
          ctx.beginPath();
          ctx.moveTo(0, pa.y);
          ctx.lineTo(w, pa.y);
          ctx.stroke();
          ctx.strokeStyle = isNearV ? '#38bdf8' : 'rgba(255,255,255,0.2)';
          ctx.lineWidth = isNearV ? 1 : 0.6;
          ctx.globalAlpha = isNearV ? 0.9 : 0.4;
          ctx.beginPath();
          ctx.moveTo(pa.x, 0);
          ctx.lineTo(pa.x, h);
          ctx.stroke();
          ctx.setLineDash([]);
          if (isNearH || isNearV) {
            ctx.globalAlpha = 1;
            ctx.font = 'bold 9px "DM Mono", monospace';
            ctx.fillStyle = '#38bdf8';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillText(
              isNearH ? '— H aligned' : '| V aligned',
              pm.x + 14,
              pm.y - 6,
            );
          }
          ctx.restore();
        }
      }

      if (pointA && !pointB && mousePos) drawLine(pointA, mousePos);
      if (pointA && pointB) drawLine(pointA, pointB);
      if (pointA) drawPoint(pointA, '#38bdf8');
      if (pointB) drawPoint(pointB, '#f97316');
    }

    // Crosshair at mouse
    if (mousePos && (mode === 'multi-point' || step !== 'enter_distance')) {
      const { x, y } = normToCanvas(mousePos, w, h);
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - 10, y);
      ctx.lineTo(x + 10, y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y - 10);
      ctx.lineTo(x, y + 10);
      ctx.stroke();
    }
  }, [
    active,
    showCalibration,
    mode,
    pointA,
    pointB,
    polyMarkers,
    mousePos,
    step,
    transform,
    normToCanvas,
    existingCalibration,
    canvasSize,
  ]);

  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      if (!active) return;
      const pt = screenToNorm(e);
      if (mode === 'multi-point') {
        const spacing = Math.max(0.1, parseFloat(spacingInput) || 2);
        setPolyMarkers((prev) => {
          const nextMeters =
            prev.length === 0
              ? 0
              : Math.round((prev[prev.length - 1].meters + spacing) * 100) / 100;
          return [...prev, { x: pt.x, y: pt.y, meters: nextMeters }];
        });
        return;
      }
      if (step === 'pick_start') {
        setPointA(pt);
        setStep('pick_end');
      } else if (step === 'pick_end') {
        setPointB(pt);
        setStep('enter_distance');
        setTimeout(() => inputRef.current?.focus(), 50);
      }
    },
    [active, mode, step, spacingInput, screenToNorm],
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!active) return;
      if (mode === 'two-point' && step === 'enter_distance') return;
      setMousePos(screenToNorm(e));
    },
    [active, mode, step, screenToNorm],
  );

  const handleConfirmTwoPoint = useCallback(() => {
    if (!pointA || !pointB) return;
    const meters = parseFloat(distanceInput);
    if (isNaN(meters) || meters <= 0) return;
    const aspect = videoWidth && videoHeight ? videoWidth / videoHeight : 1;
    const dx = (pointB.x - pointA.x) * aspect;
    const dy = pointB.y - pointA.y;
    const normDist = Math.sqrt(dx * dx + dy * dy);
    const pixelsPerMeter = normDist / meters;
    const lineAngleDeg =
      (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
    onCalibrationComplete({
      pixelsPerMeter,
      lineStart: pointA,
      lineEnd: pointB,
      realMeters: meters,
      aspectRatio: aspect,
      lineAngleDeg,
    });
  }, [
    pointA,
    pointB,
    distanceInput,
    videoWidth,
    videoHeight,
    onCalibrationComplete,
  ]);

  const handleConfirmPoly = useCallback(() => {
    if (polyMarkers.length < 3) return;
    const aspect = videoWidth && videoHeight ? videoWidth / videoHeight : 1;
    const poly = fitPolynomialCalibration(polyMarkers, aspect);
    if (!poly) return;
    const first = polyMarkers[0];
    const last = polyMarkers[polyMarkers.length - 1];
    const dx = (last.x - first.x) * aspect;
    const dy = last.y - first.y;
    const normDist = Math.sqrt(dx * dx + dy * dy);
    const spanMeters = Math.abs(last.meters - first.meters);
    if (spanMeters <= 0 || normDist <= 0) return;
    const pixelsPerMeter = normDist / spanMeters;
    const lineAngleDeg =
      (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
    onCalibrationComplete({
      pixelsPerMeter,
      lineStart: { x: first.x, y: first.y },
      lineEnd: { x: last.x, y: last.y },
      realMeters: spanMeters,
      aspectRatio: aspect,
      lineAngleDeg,
      polyCalibration: poly,
    });
  }, [polyMarkers, videoWidth, videoHeight, onCalibrationComplete]);

  const handleReset = () => {
    setPointA(null);
    setPointB(null);
    setPolyMarkers([]);
    setStep('pick_start');
    setDistanceInput('');
  };

  const stepLabel =
    mode === 'multi-point'
      ? `Click track markers (${polyMarkers.length} placed · min 3)`
      : step === 'pick_start'
        ? 'Click to set point A'
        : step === 'pick_end'
          ? 'Click to set point B'
          : 'Enter real-world distance';

  const lineDirectionLabel = (() => {
    if (!pointA || !pointB) return null;
    const aspect = videoWidth && videoHeight ? videoWidth / videoHeight : 1;
    const adx = Math.abs((pointB.x - pointA.x) * aspect);
    const ady = Math.abs(pointB.y - pointA.y);
    const angleDeg = (Math.atan2(ady, adx) * 180) / Math.PI;
    if (angleDeg < 20) return 'Horizontal line';
    if (angleDeg > 70) return 'Vertical line';
    return `Diagonal line (${angleDeg.toFixed(0)}° from horizontal)`;
  })();

  const polyPreview =
    mode === 'multi-point' && polyMarkers.length >= 3
      ? fitPolynomialCalibration(
          polyMarkers,
          videoWidth && videoHeight ? videoWidth / videoHeight : 1,
        )
      : null;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0"
      style={{ pointerEvents: active ? 'auto' : 'none' }}
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full"
        style={{
          cursor:
            mode === 'two-point' && step === 'enter_distance'
              ? 'default'
              : 'crosshair',
        }}
        onClick={handleClick}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setMousePos(null)}
      />

      {/* HUD */}
      {active && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 max-w-md">
          {/* Mode selector */}
          <div className="flex items-center border border-zinc-600 rounded-sm overflow-hidden bg-zinc-950/85 backdrop-blur-sm">
            {(
              [
                ['two-point', '2-Point'],
                ['multi-point', 'Multi-Point (Lens)'],
              ] as const
            ).map(([m, lbl]) => (
              <button
                key={m}
                onClick={() => {
                  setMode(m);
                  handleReset();
                }}
                className={`px-2.5 py-1 text-[9px] uppercase tracking-widest transition-colors cursor-pointer border-r border-zinc-700 last:border-r-0 ${
                  mode === m
                    ? 'bg-sky-600/25 text-sky-300'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {mode === 'two-point' && step === 'pick_start' && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-950/80 border border-zinc-700 rounded-sm backdrop-blur-sm max-w-xs text-center">
              <span className="text-[9px] tracking-wide text-zinc-400 leading-relaxed">
                Draw a <span className="text-sky-400">horizontal</span> line at
                the athlete&apos;s{' '}
                <span className="text-sky-400">hip / CoM height</span> across a
                known distance for best accuracy.
              </span>
            </div>
          )}

          {mode === 'multi-point' && polyMarkers.length === 0 && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-950/80 border border-zinc-700 rounded-sm backdrop-blur-sm max-w-sm text-center">
              <span className="text-[9px] tracking-wide text-zinc-400 leading-relaxed">
                Click 3+ markers placed at known distances along the running
                line (e.g. every 2 m) to fit a 2nd-order polynomial lens &amp;
                tilt correction.
              </span>
            </div>
          )}

          <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-950/80 border border-zinc-600 rounded-sm backdrop-blur-sm">
            <div className="w-1.5 h-1.5 rounded-full bg-orange-400 animate-pulse" />
            <span className="text-[9px] uppercase tracking-widest text-zinc-300">
              {stepLabel}
            </span>
          </div>

          {mode === 'multi-point' && (
            <div className="flex flex-col gap-1.5 px-3 py-2 bg-zinc-950/90 border border-zinc-600 rounded-sm backdrop-blur-sm">
              <div className="flex items-center gap-2 text-[9px] font-mono text-zinc-400">
                <span className="uppercase tracking-widest">Step spacing</span>
                <input
                  type="number"
                  min="0.1"
                  step="0.5"
                  value={spacingInput}
                  onChange={(e) => setSpacingInput(e.target.value)}
                  className="w-12 bg-zinc-900 border border-zinc-700 rounded-sm px-1 py-0.5 text-amber-300 tabular-nums text-center outline-none"
                />
                <span>m</span>
                {polyPreview && (
                  <span className="ml-auto text-emerald-400 tabular-nums">
                    R² {polyPreview.rSquared.toFixed(4)} · tilt{' '}
                    {polyPreview.tiltDeg.toFixed(1)}°
                  </span>
                )}
              </div>

              {polyMarkers.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 max-w-sm">
                  {polyMarkers.map((mk, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-0.5 bg-zinc-900 border border-zinc-700 rounded-sm px-1 py-0.5 text-[9px] font-mono"
                    >
                      <span className="text-zinc-500">#{idx + 1}</span>
                      <input
                        type="number"
                        step="0.5"
                        value={mk.meters}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!isNaN(v)) {
                            setPolyMarkers((prev) =>
                              prev.map((item, j) =>
                                j === idx ? { ...item, meters: v } : item,
                              ),
                            );
                          }
                        }}
                        className="w-10 bg-transparent text-amber-300 tabular-nums text-center outline-none"
                      />
                      <span className="text-zinc-500">m</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={handleConfirmPoly}
                  disabled={!polyPreview}
                  className="px-2 py-0.5 text-[9px] uppercase tracking-widest border border-amber-500 text-amber-300 hover:bg-amber-500/20 disabled:opacity-30 disabled:cursor-not-allowed rounded-sm transition-colors cursor-pointer"
                >
                  Confirm fit
                </button>
                <button
                  onClick={() => setPolyMarkers((prev) => prev.slice(0, -1))}
                  disabled={polyMarkers.length === 0}
                  className="px-2 py-0.5 text-[9px] uppercase tracking-widest border border-zinc-600 text-zinc-400 hover:bg-zinc-700/30 disabled:opacity-30 rounded-sm transition-colors cursor-pointer"
                >
                  Undo
                </button>
                <button
                  onClick={handleReset}
                  className="px-2 py-0.5 text-[9px] uppercase tracking-widest border border-zinc-600 text-zinc-400 hover:bg-zinc-700/30 rounded-sm transition-colors cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {mode === 'two-point' &&
            step === 'enter_distance' &&
            lineDirectionLabel && (
              <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-950/80 border border-zinc-700 rounded-sm backdrop-blur-sm">
                <span className="text-[9px] uppercase tracking-widest text-amber-400">
                  {lineDirectionLabel}
                </span>
              </div>
            )}

          {mode === 'two-point' && step === 'enter_distance' && (
            <div className="flex items-center gap-2 px-3 py-2 bg-zinc-950/90 border border-zinc-600 rounded-sm backdrop-blur-sm">
              <input
                ref={inputRef}
                type="number"
                min="0.01"
                step="0.01"
                placeholder="0.00"
                value={distanceInput}
                onChange={(e) => setDistanceInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleConfirmTwoPoint();
                  if (e.key === 'Escape') handleReset();
                }}
                className="w-20 bg-transparent border-b border-zinc-500 text-xs text-sky-300 tabular-nums text-center outline-none focus:border-sky-400 pb-0.5"
              />
              <span className="text-[9px] uppercase tracking-widest text-zinc-400">
                meters
              </span>
              <button
                onClick={handleConfirmTwoPoint}
                disabled={!distanceInput || parseFloat(distanceInput) <= 0}
                className="px-2 py-0.5 text-[9px] uppercase tracking-widest border border-sky-600 text-sky-400 hover:bg-sky-600/20 disabled:opacity-30 disabled:cursor-not-allowed rounded-sm transition-colors cursor-pointer"
              >
                Confirm
              </button>
              <button
                onClick={handleReset}
                className="px-2 py-0.5 text-[9px] uppercase tracking-widest border border-zinc-600 text-zinc-400 hover:bg-zinc-700/30 rounded-sm transition-colors cursor-pointer"
              >
                Redo
              </button>
            </div>
          )}

          <button
            onClick={onCancel}
            className="text-[9px] uppercase tracking-widest text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
};
