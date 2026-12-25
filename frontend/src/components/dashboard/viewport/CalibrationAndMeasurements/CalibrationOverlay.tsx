import { useEffect, useRef, useState, useCallback } from 'react';
import {
  screenToVideoNorm,
  videoNormToScreen,
  type ViewportTransform,
} from '@/lib/viewportCoords';

export interface CalibrationData {
  pixelsPerMeter: number;
  lineStart: { x: number; y: number }; // normalized 0-1 within video frame
  lineEnd: { x: number; y: number };
  realMeters: number;
  aspectRatio: number; // videoWidth / videoHeight, stored so measurements can use same ratio
  /** Angle of the calibration line from horizontal, 0° = horizontal, 90° = vertical. */
  lineAngleDeg: number;
}

interface Props {
  active: boolean;
  transform: ViewportTransform;
  videoWidth: number;
  videoHeight: number;
  existingCalibration: CalibrationData | null;
  onCalibrationComplete: (data: CalibrationData) => void;
  onCancel: () => void;
  flipH?: boolean;
}

type Step = 'pick_start' | 'pick_end' | 'enter_distance';

export const CalibrationOverlay = ({
  active,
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
  const [step, setStep] = useState<Step>('pick_start');
  const [pointA, setPointA] = useState<{ x: number; y: number } | null>(null);
  const [pointB, setPointB] = useState<{ x: number; y: number } | null>(null);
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

  // Convert screen click → normalized video-space coords (0-1),
  // accounting for letterboxing, flipH, and zoom/pan transform.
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
    const w = (canvas.width = canvas.offsetWidth);
    const h = (canvas.height = canvas.offsetHeight);
    ctx.clearRect(0, 0, w, h);

    const drawPoint = (pt: { x: number; y: number }, color: string) => {
      const { x, y } = normToCanvas(pt, w, h);
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    };

    const drawLine = (
      a: { x: number; y: number },
      b: { x: number; y: number },
    ) => {
      const pa = normToCanvas(a, w, h);
      const pb = normToCanvas(b, w, h);
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    };

    if (!active) {
      if (existingCalibration) {
        ctx.globalAlpha = 0.5;
        drawLine(existingCalibration.lineStart, existingCalibration.lineEnd);
        drawPoint(existingCalibration.lineStart, '#38bdf8');
        drawPoint(existingCalibration.lineEnd, '#38bdf8');
        ctx.globalAlpha = 1;
      }
      return;
    }

    // Draw existing calibration faintly if present
    if (existingCalibration && !pointA) {
      ctx.globalAlpha = 0.3;
      drawLine(existingCalibration.lineStart, existingCalibration.lineEnd);
      drawPoint(existingCalibration.lineStart, '#38bdf8');
      drawPoint(existingCalibration.lineEnd, '#38bdf8');
      ctx.globalAlpha = 1;
    }

    // ── Alignment guides (H/V) from pointA when picking second point ─────
    if (pointA && step === 'pick_end' && mousePos) {
      const pa = normToCanvas(pointA, w, h);
      const pm = normToCanvas(mousePos, w, h);
      const dx = pm.x - pa.x;
      const dy = pm.y - pa.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 8) {
        const angleDeg = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
        const isNearH = angleDeg < 8;
        const isNearV = angleDeg > 82;
        ctx.save();
        ctx.setLineDash([6, 4]);
        // Horizontal guide
        ctx.strokeStyle = isNearH ? '#38bdf8' : 'rgba(255,255,255,0.2)';
        ctx.lineWidth = isNearH ? 1 : 0.6;
        ctx.globalAlpha = isNearH ? 0.9 : 0.4;
        ctx.beginPath();
        ctx.moveTo(0, pa.y);
        ctx.lineTo(w, pa.y);
        ctx.stroke();
        // Vertical guide
        ctx.strokeStyle = isNearV ? '#38bdf8' : 'rgba(255,255,255,0.2)';
        ctx.lineWidth = isNearV ? 1 : 0.6;
        ctx.globalAlpha = isNearV ? 0.9 : 0.4;
        ctx.beginPath();
        ctx.moveTo(pa.x, 0);
        ctx.lineTo(pa.x, h);
        ctx.stroke();
        ctx.setLineDash([]);
        // Snap label
        if (isNearH || isNearV) {
          ctx.globalAlpha = 1;
          ctx.font = 'bold 9px "DM Mono", monospace';
          ctx.fillStyle = '#38bdf8';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(isNearH ? '— H aligned' : '| V aligned', pm.x + 14, pm.y - 6);
        }
        ctx.restore();
      }
    }

    // Draw live line from pointA to mouse
    if (pointA && !pointB && mousePos) drawLine(pointA, mousePos);
    if (pointA && pointB) drawLine(pointA, pointB);
    if (pointA) drawPoint(pointA, '#38bdf8');
    if (pointB) drawPoint(pointB, '#f97316');

    // Crosshair at mouse
    if (mousePos && step !== 'enter_distance') {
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
    pointA,
    pointB,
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
      if (step === 'pick_start') {
        setPointA(pt);
        setStep('pick_end');
      } else if (step === 'pick_end') {
        setPointB(pt);
        setStep('enter_distance');
        setTimeout(() => inputRef.current?.focus(), 50);
      }
    },
    [active, step, screenToNorm],
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!active || step === 'enter_distance') return;
      setMousePos(screenToNorm(e));
    },
    [active, step, screenToNorm],
  );

  const handleConfirm = useCallback(() => {
    if (!pointA || !pointB) return;
    const meters = parseFloat(distanceInput);
    if (isNaN(meters) || meters <= 0) return;
    // Scale dx by aspect ratio so horizontal and vertical units are equal
    const aspect = videoWidth && videoHeight ? videoWidth / videoHeight : 1;
    const dx = (pointB.x - pointA.x) * aspect;
    const dy = pointB.y - pointA.y;
    const normDist = Math.sqrt(dx * dx + dy * dy);
    const pixelsPerMeter = normDist / meters;
    const aspectRatio = aspect;
    // 0° = horizontal line, 90° = vertical line
    const lineAngleDeg =
      (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
    onCalibrationComplete({
      pixelsPerMeter,
      lineStart: pointA,
      lineEnd: pointB,
      realMeters: meters,
      aspectRatio,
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

  const handleReset = () => {
    setPointA(null);
    setPointB(null);
    setStep('pick_start');
    setDistanceInput('');
  };

  const stepLabel =
    step === 'pick_start'
      ? 'Click to set point A'
      : step === 'pick_end'
        ? 'Click to set point B'
        : 'Enter real-world distance';

  // Show the dominant direction of the drawn line so user knows what they calibrated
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

  return (
    <div
      ref={containerRef}
      className="absolute inset-0"
      style={{ pointerEvents: active ? 'auto' : 'none' }}
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full"
        style={{ cursor: step === 'enter_distance' ? 'default' : 'crosshair' }}
        onClick={handleClick}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setMousePos(null)}
      />

      {/* HUD */}
      {active && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2">
          {step === 'pick_start' && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-950/80 border border-zinc-700 rounded-sm backdrop-blur-sm max-w-xs text-center">
              <span className="text-[9px] tracking-wide text-zinc-400 leading-relaxed">
                Draw a <span className="text-sky-400">horizontal</span> line at the athlete's{' '}
                <span className="text-sky-400">hip / CoM height</span> across a known distance for best accuracy.
              </span>
            </div>
          )}
          <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-950/80 border border-zinc-600 rounded-sm backdrop-blur-sm">
            <div className="w-1.5 h-1.5 rounded-full bg-orange-400 animate-pulse" />
            <span className="text-[9px] uppercase tracking-widest text-zinc-300">
              {stepLabel}
            </span>
          </div>

          {step === 'enter_distance' && lineDirectionLabel && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-950/80 border border-zinc-700 rounded-sm backdrop-blur-sm">
              <span className="text-[9px] uppercase tracking-widest text-amber-400">
                {lineDirectionLabel}
              </span>
            </div>
          )}

          {step === 'enter_distance' && (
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
                  if (e.key === 'Enter') handleConfirm();
                  if (e.key === 'Escape') handleReset();
                }}
                className="w-20 bg-transparent border-b border-zinc-500 text-xs text-sky-300 tabular-nums text-center outline-none focus:border-sky-400 pb-0.5"
              />
              <span className="text-[9px] uppercase tracking-widest text-zinc-400">
                meters
              </span>
              <button
                onClick={handleConfirm}
                disabled={!distanceInput || parseFloat(distanceInput) <= 0}
                className="px-2 py-0.5 text-[9px] uppercase tracking-widest border border-sky-600 text-sky-400 hover:bg-sky-600/20 disabled:opacity-30 disabled:cursor-not-allowed rounded-sm transition-colors"
              >
                Confirm
              </button>
              <button
                onClick={handleReset}
                className="px-2 py-0.5 text-[9px] uppercase tracking-widest border border-zinc-600 text-zinc-400 hover:bg-zinc-700/30 rounded-sm transition-colors"
              >
                Redo
              </button>
            </div>
          )}

          <button
            onClick={onCancel}
            className="text-[9px] uppercase tracking-widest text-zinc-500 hover:text-zinc-300 transition-colors"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
};
