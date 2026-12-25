import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { Camera, CheckCircle2, AlertTriangle, X } from 'lucide-react';
import {
  screenToVideoNorm,
  videoNormToScreen,
  type ViewportTransform,
} from '@/lib/viewportCoords';
import {
  fitPolynomialCalibration,
  crossCheckCalibrationWithHeight,
  estimatePpmFromAthleteHeight,
  fuseConesAndHeightCalibration,
  projectPointOntoSegmentLine,
  type PolyCalibrationData,
  type PolyCalibrationMarker,
  type PerspectiveCalibration,
  type PoseGroundGuide,
  type PoseBodyScaleSummary,
} from '../../sprintMath';
import { drawRoundedPill } from '../PoseEngine/poseRenderers';

export type CalibrationMethod = 'two-point' | 'height-pose' | 'multi-point';

export interface CalibrationData {
  pixelsPerMeter: number;
  lineStart: { x: number; y: number }; // normalized 0-1 within video frame
  lineEnd: { x: number; y: number };
  realMeters: number;
  aspectRatio: number; // videoWidth / videoHeight, stored so measurements can use same ratio
  /** Angle of the calibration line from horizontal, 0° = horizontal, 90° = vertical. */
  lineAngleDeg: number;
  /** Calibration workflow used (defaults to 'two-point' or 'multi-point'). */
  method?: CalibrationMethod;
  /** Optional 2nd-order polynomial lens & tilt calibration along the running line. */
  polyCalibration?: PolyCalibrationData;
  /** Whether auto-perspective yaw correction from pose limbs is enabled (default true). */
  autoPerspective?: boolean;
  /** Explicit or pose-fitted linear perspective ramp along the running line. */
  perspective?: PerspectiveCalibration | null;
  /** Optional athlete standing height (m) for cross-checking, fusion, or zero-cone calibration. */
  athleteHeightM?: number;
  /** Whether to precision-fuse 2-point cones with athlete height (default true when height entered). */
  fuseWithHeight?: boolean;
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
  /** Optional pose-derived foot-strike ground line for Smart 2-Point snapping. */
  poseGroundGuide?: PoseGroundGuide | null;
  /** Optional pose-derived rigid body scale & camera-yaw perspective summary. */
  poseBodyScale?: PoseBodyScaleSummary | null;
  /** Current sprint direction for ordering synced Start/Finish markers. */
  sprintDirection?: 'ltr' | 'rtl';
  /** Optional callback to sync Start & Finish markers from 2-point endpoints. */
  onSyncSprintMarkers?: (
    startNorm: { x: number; y: number },
    endNorm: { x: number; y: number },
  ) => void;
}

type CalMode = 'two-point' | 'athlete-height' | 'multi-point';
type Step = 'pick_start' | 'pick_end' | 'enter_distance';

const HEIGHT_STORAGE_KEY = 'sprintlab_athlete_height_m';

const TRACK_PRESETS = [
  { label: '10m', meters: '10' },
  { label: '20m', meters: '20' },
  { label: '30m', meters: '30' },
  { label: '8.5m W100H', meters: '8.5' },
  { label: '9.14m M110H', meters: '9.14' },
] as const;

function readStoredHeight(): string {
  try {
    return localStorage.getItem(HEIGHT_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function writeStoredHeight(val: string): void {
  try {
    if (val.trim()) localStorage.setItem(HEIGHT_STORAGE_KEY, val.trim());
    else localStorage.removeItem(HEIGHT_STORAGE_KEY);
  } catch {
    // ignore storage failures
  }
}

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
  poseGroundGuide = null,
  poseBodyScale = null,
  sprintDirection = 'ltr',
  onSyncSprintMarkers,
}: Props) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const [mode, setMode] = useState<CalMode>(() => {
    if (existingCalibration?.polyCalibration) return 'multi-point';
    if (existingCalibration?.method === 'height-pose') return 'athlete-height';
    return 'two-point';
  });

  // 2-Point state
  const [step, setStep] = useState<Step>('pick_start');
  const [pointA, setPointA] = useState<{ x: number; y: number } | null>(null);
  const [pointB, setPointB] = useState<{ x: number; y: number } | null>(null);
  const [distanceInput, setDistanceInput] = useState('');
  const [autoPerspective, setAutoPerspective] = useState(
    existingCalibration?.autoPerspective ?? true,
  );
  const [syncMarkers, setSyncMarkers] = useState(true);
  const [heightCheckInput, setHeightCheckInput] = useState<string>(() =>
    existingCalibration?.athleteHeightM
      ? String(existingCalibration.athleteHeightM)
      : readStoredHeight(),
  );
  const [fuseWithHeight, setFuseWithHeight] = useState(
    existingCalibration?.fuseWithHeight ?? true,
  );

  // Athlete Height (pose-based zero-cone) state
  const [heightMetersInput, setHeightMetersInput] = useState<string>(() => {
    const stored = existingCalibration?.athleteHeightM
      ? String(existingCalibration.athleteHeightM)
      : readStoredHeight();
    return stored || '1.78';
  });

  // Multi-Point state
  const [polyMarkers, setPolyMarkers] = useState<PolyCalibrationMarker[]>([]);
  const [spacingInput, setSpacingInput] = useState('2');

  // Shared UI state
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [snappedToRail, setSnappedToRail] = useState(false);
  const [showFilmingTips, setShowFilmingTips] = useState(false);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });
  const inputRef = useRef<HTMLInputElement>(null);

  const aspect = videoWidth && videoHeight ? videoWidth / videoHeight : 1;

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

  /** Snap a normalized point onto the pose foot-strike rail when within 16 px on screen. */
  const snapToGroundGuide = useCallback(
    (pt: { x: number; y: number }): { pt: { x: number; y: number }; snapped: boolean } => {
      if (!poseGroundGuide || !canvasRef.current) return { pt, snapped: false };
      const w = canvasRef.current.offsetWidth;
      const h = canvasRef.current.offsetHeight;
      if (!w || !h) return { pt, snapped: false };
      const proj = projectPointOntoSegmentLine(
        pt,
        poseGroundGuide.frameStartNorm,
        poseGroundGuide.frameEndNorm,
        aspect,
      );
      const sPt = normToCanvas(pt, w, h);
      const sProj = normToCanvas(proj, w, h);
      if (Math.hypot(sProj.x - sPt.x, sProj.y - sPt.y) <= 16) {
        return { pt: proj, snapped: true };
      }
      return { pt, snapped: false };
    },
    [poseGroundGuide, aspect, normToCanvas],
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
      dash: number[] = [6, 4],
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
      ctx.setLineDash(dash);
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
          const isHeight = existingCalibration.method === 'height-pose';
          const col = isHeight ? '#34d399' : '#38bdf8';
          drawLine(existingCalibration.lineStart, existingCalibration.lineEnd, col);
          drawPoint(existingCalibration.lineStart, col);
          drawPoint(
            existingCalibration.lineEnd,
            col,
            `${existingCalibration.realMeters}m`,
          );
        }
        ctx.globalAlpha = 1;
      }
      return;
    }

    // Draw pose foot-strike running-path guide rail in Smart 2-Point mode
    if (mode === 'two-point' && poseGroundGuide) {
      const p0 = normToCanvas(poseGroundGuide.frameStartNorm, w, h);
      const p1 = normToCanvas(poseGroundGuide.frameEndNorm, w, h);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.72)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([8, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      const midX = 0.5 * (p0.x + p1.x);
      const midY = 0.5 * (p0.y + p1.y);
      drawRoundedPill(
        ctx,
        midX,
        midY + 14,
        `Running path (pose · ${poseGroundGuide.tiltDeg >= 0 ? '+' : ''}${poseGroundGuide.tiltDeg.toFixed(1)}°)`,
        'rgba(52,211,153,0.65)',
        '#6ee7b7',
        'rgba(9,9,11,0.82)',
        '600 8.5px "DM Mono", monospace',
      );
    }

    if (mode === 'multi-point') {
      for (let i = 1; i < polyMarkers.length; i++) {
        drawLine(polyMarkers[i - 1], polyMarkers[i], '#f59e0b');
      }
      if (polyMarkers.length > 0 && mousePos) {
        drawLine(polyMarkers[polyMarkers.length - 1], mousePos, '#f59e0b');
      }
      polyMarkers.forEach((m) => drawPoint(m, '#f59e0b', `${m.meters}m`));
    } else if (mode === 'two-point') {
      // Smart 2-Point mode
      if (existingCalibration && !pointA) {
        ctx.globalAlpha = 0.25;
        drawLine(existingCalibration.lineStart, existingCalibration.lineEnd);
        drawPoint(existingCalibration.lineStart, '#38bdf8');
        drawPoint(existingCalibration.lineEnd, '#38bdf8');
        ctx.globalAlpha = 1;
      }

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
      if (pointA) drawPoint(pointA, '#38bdf8', 'A');
      if (pointB) drawPoint(pointB, '#f97316', 'B');
    }

    // Crosshair at mouse
    const showCrosshair =
      mousePos &&
      (mode === 'multi-point' ||
        (mode === 'two-point' && step !== 'enter_distance'));

    if (showCrosshair && mousePos) {
      const { x, y } = normToCanvas(mousePos, w, h);
      ctx.strokeStyle = snappedToRail ? '#34d399' : 'rgba(255,255,255,0.65)';
      ctx.lineWidth = snappedToRail ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(x - 10, y);
      ctx.lineTo(x + 10, y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y - 10);
      ctx.lineTo(x, y + 10);
      ctx.stroke();
      if (snappedToRail && mode === 'two-point') {
        drawRoundedPill(
          ctx,
          x,
          y - 18,
          '● On running path',
          'rgba(52,211,153,0.85)',
          '#6ee7b7',
          'rgba(9,9,11,0.88)',
          '600 8.5px "DM Mono", monospace',
        );
      }
    }
  }, [
    active,
    showCalibration,
    mode,
    pointA,
    pointB,
    polyMarkers,
    mousePos,
    snappedToRail,
    step,
    transform,
    normToCanvas,
    existingCalibration,
    poseGroundGuide,
    canvasSize,
  ]);

  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      if (!active || mode === 'athlete-height') return;
      const rawPt = screenToNorm(e);

      if (mode === 'multi-point') {
        const spacing = Math.max(0.1, parseFloat(spacingInput) || 2);
        setPolyMarkers((prev) => {
          const nextMeters =
            prev.length === 0
              ? 0
              : Math.round((prev[prev.length - 1].meters + spacing) * 100) /
                100;
          return [...prev, { x: rawPt.x, y: rawPt.y, meters: nextMeters }];
        });
        return;
      }

      // Smart 2-Point
      const { pt } = snapToGroundGuide(rawPt);
      if (step === 'pick_start') {
        setPointA(pt);
        setStep('pick_end');
      } else if (step === 'pick_end') {
        setPointB(pt);
        setStep('enter_distance');
        setTimeout(() => inputRef.current?.focus(), 50);
      }
    },
    [active, mode, step, spacingInput, screenToNorm, snapToGroundGuide],
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!active || mode === 'athlete-height') return;
      if (mode === 'two-point' && step === 'enter_distance') return;
      const rawPt = screenToNorm(e);
      if (mode === 'two-point') {
        const { pt, snapped } = snapToGroundGuide(rawPt);
        setMousePos(pt);
        setSnappedToRail(snapped);
      } else {
        setMousePos(rawPt);
        setSnappedToRail(false);
      }
    },
    [active, mode, step, screenToNorm, snapToGroundGuide],
  );

  // Derived 2-point angle & live height cross-check preview
  const twoPointGeom = useMemo(() => {
    if (!pointA || !pointB) return null;
    const dx = (pointB.x - pointA.x) * aspect;
    const dy = pointB.y - pointA.y;
    const normDist = Math.hypot(dx, dy);
    const angleDeg = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
    return { normDist, angleDeg };
  }, [pointA, pointB, aspect]);

  const twoPointCrossCheck = useMemo(() => {
    if (!twoPointGeom || !poseBodyScale) return null;
    const meters = parseFloat(distanceInput);
    const hM = parseFloat(heightCheckInput);
    if (isNaN(meters) || meters <= 0 || isNaN(hM) || hM <= 0.5) return null;
    const ppm = twoPointGeom.normDist / meters;
    return crossCheckCalibrationWithHeight(ppm, poseBodyScale, hM);
  }, [twoPointGeom, poseBodyScale, distanceInput, heightCheckInput]);

  const twoPointFusion = useMemo(() => {
    if (!twoPointGeom || !poseBodyScale || !fuseWithHeight) return null;
    const meters = parseFloat(distanceInput);
    const hM = parseFloat(heightCheckInput);
    if (isNaN(meters) || meters <= 0 || isNaN(hM) || hM <= 0.5) return null;
    const ppm = twoPointGeom.normDist / meters;
    return fuseConesAndHeightCalibration(ppm, meters, poseBodyScale, hM);
  }, [twoPointGeom, poseBodyScale, fuseWithHeight, distanceInput, heightCheckInput]);

  const handleConfirmTwoPoint = useCallback(() => {
    if (!pointA || !pointB || !twoPointGeom) return;
    const meters = parseFloat(distanceInput);
    if (isNaN(meters) || meters <= 0) return;
    const pixelsPerMeter = twoPointGeom.normDist / meters;
    const hM = parseFloat(heightCheckInput);
    const validHeight = !isNaN(hM) && hM > 0.5 && hM <= 2.6 ? hM : undefined;
    if (validHeight) writeStoredHeight(String(validHeight));

    const perspective: PerspectiveCalibration | null =
      autoPerspective && poseBodyScale?.perspective?.significant
        ? poseBodyScale.perspective
        : null;

    if (syncMarkers && onSyncSprintMarkers && twoPointGeom.angleDeg < 30) {
      const forwardSign =
        (sprintDirection === 'ltr' ? 1 : -1) * (flipH ? -1 : 1);
      const leftPt = pointA.x <= pointB.x ? pointA : pointB;
      const rightPt = pointA.x <= pointB.x ? pointB : pointA;
      if (forwardSign > 0) onSyncSprintMarkers(leftPt, rightPt);
      else onSyncSprintMarkers(rightPt, leftPt);
    }

    onCalibrationComplete({
      pixelsPerMeter,
      lineStart: pointA,
      lineEnd: pointB,
      realMeters: meters,
      aspectRatio: aspect,
      lineAngleDeg: twoPointGeom.angleDeg,
      method: 'two-point',
      autoPerspective,
      perspective,
      athleteHeightM: validHeight,
      fuseWithHeight: validHeight ? fuseWithHeight : false,
    });
  }, [
    pointA,
    pointB,
    twoPointGeom,
    distanceInput,
    heightCheckInput,
    fuseWithHeight,
    autoPerspective,
    poseBodyScale,
    syncMarkers,
    onSyncSprintMarkers,
    sprintDirection,
    flipH,
    aspect,
    onCalibrationComplete,
  ]);

  const handleConfirmPoseHeight = useCallback(() => {
    if (!poseBodyScale) return;
    const hM = parseFloat(heightMetersInput);
    if (isNaN(hM) || hM <= 0.5 || hM > 2.6) return;
    writeStoredHeight(String(hM));

    const ppm = estimatePpmFromAthleteHeight(poseBodyScale, hM);
    if (!ppm) return;

    const halfH = Math.min(0.35, (ppm * hM) / 2);
    const refX = 0.5;
    const footY = poseGroundGuide
      ? Math.max(
          0.2,
          Math.min(
            0.95,
            0.5 * (poseGroundGuide.startNorm.y + poseGroundGuide.endNorm.y),
          ),
        )
      : 0.8;
    const topY = Math.max(0.05, footY - halfH * 2);

    const perspective: PerspectiveCalibration | null =
      autoPerspective && poseBodyScale.perspective?.significant
        ? poseBodyScale.perspective
        : null;

    onCalibrationComplete({
      pixelsPerMeter: ppm,
      lineStart: { x: refX, y: topY },
      lineEnd: { x: refX, y: footY },
      realMeters: hM,
      aspectRatio: aspect,
      lineAngleDeg: 90,
      method: 'height-pose',
      autoPerspective,
      perspective,
      athleteHeightM: hM,
    });
  }, [
    poseBodyScale,
    heightMetersInput,
    poseGroundGuide,
    autoPerspective,
    aspect,
    onCalibrationComplete,
  ]);

  const handleConfirmPoly = useCallback(() => {
    if (polyMarkers.length < 3) return;
    const poly = fitPolynomialCalibration(polyMarkers, aspect);
    if (!poly) return;
    const first = polyMarkers[0];
    const last = polyMarkers[polyMarkers.length - 1];
    const dx = (last.x - first.x) * aspect;
    const dy = last.y - first.y;
    const normDist = Math.hypot(dx, dy);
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
      method: 'multi-point',
      polyCalibration: poly,
    });
  }, [polyMarkers, aspect, onCalibrationComplete]);

  const handleReset = () => {
    setPointA(null);
    setPointB(null);
    setPolyMarkers([]);
    setStep('pick_start');
    setDistanceInput('');
    setSnappedToRail(false);
  };

  const stepLabel = (() => {
    if (mode === 'multi-point') {
      return `Click track markers (${polyMarkers.length} placed · min 3)`;
    }
    if (mode === 'athlete-height') {
      return poseBodyScale
        ? 'Enter height & confirm (zero cones)'
        : 'Run Pose analysis first to calibrate from height';
    }
    if (step === 'pick_start') return 'Click point A (e.g. start line)';
    if (step === 'pick_end') return 'Click point B (e.g. finish cone / mark)';
    return 'Enter real-world distance';
  })();

  const lineDirectionLabel = (() => {
    if (!twoPointGeom) return null;
    if (twoPointGeom.angleDeg < 20)
      return `Track axis (${twoPointGeom.angleDeg.toFixed(1)}° tilt)`;
    if (twoPointGeom.angleDeg > 70) return 'Vertical reference';
    return `Sloped line (${twoPointGeom.angleDeg.toFixed(1)}° from horizontal)`;
  })();

  const polyPreview =
    mode === 'multi-point' && polyMarkers.length >= 3
      ? fitPolynomialCalibration(polyMarkers, aspect)
      : null;

  const isClickableCanvas =
    mode === 'multi-point' ||
    (mode === 'two-point' && step !== 'enter_distance');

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
          cursor: isClickableCanvas ? 'crosshair' : 'default',
        }}
        onClick={handleClick}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => {
          setMousePos(null);
          setSnappedToRail(false);
        }}
      />

      {/* HUD */}
      {active && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 max-w-lg w-[92%] sm:w-auto">
          {/* Collapsible Filming Tips Card */}
          {showFilmingTips && (
            <div className="w-full max-w-md px-3 py-2.5 bg-zinc-950/95 border border-sky-500/40 rounded-sm backdrop-blur-md shadow-xl text-left">
              <div className="flex items-center justify-between mb-1.5">
                <span className="flex items-center gap-1.5 text-[9px] font-mono uppercase tracking-widest text-sky-400">
                  <Camera size={11} />
                  Best way to record (for next time)
                </span>
                <button
                  type="button"
                  onClick={() => setShowFilmingTips(false)}
                  className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
                >
                  <X size={11} />
                </button>
              </div>
              <ul className="space-y-1 text-[10px] text-zinc-300 leading-snug">
                <li>
                  <span className="text-sky-300 font-medium">1× lens on tripod:</span>{' '}
                  Film at 60–240 fps with your standard 1× (or 2×) lens — avoid 0.5× ultra-wide.
                </li>
                <li>
                  <span className="text-sky-300 font-medium">Don&apos;t stress angle:</span>{' '}
                  Place tripod 10–15 m beside the lane; slight tilt or yaw is auto-corrected in Smart 2-Point.
                </li>
                <li>
                  <span className="text-sky-300 font-medium">Easy track marks:</span>{' '}
                  Use the painted start line + 1 flat cone/disc in your lane, or hurdle ticks (8.50 m / 9.14 m).
                </li>
                <li>
                  <span className="text-sky-300 font-medium">Zero-cone option:</span>{' '}
                  No cones or standing pause needed — run Pose and calibrate directly from the athlete&apos;s height (±4%).
                </li>
              </ul>
            </div>
          )}

          {/* Mode selector + Filming tips toggle */}
          <div className="flex items-center gap-1.5">
            <div className="flex items-center border border-zinc-600 rounded-sm overflow-hidden bg-zinc-950/85 backdrop-blur-sm">
              {(
                [
                  ['two-point', 'Smart 2-Point'],
                  ['athlete-height', 'Athlete Height'],
                  ['multi-point', 'Multi-Point (Lens)'],
                ] as const
              ).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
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

            <button
              type="button"
              onClick={() => setShowFilmingTips((v) => !v)}
              className={`flex items-center gap-1 px-2 py-1 text-[9px] uppercase tracking-widest rounded-sm border backdrop-blur-sm transition-colors cursor-pointer ${
                showFilmingTips
                  ? 'bg-sky-600/25 border-sky-500/60 text-sky-300'
                  : 'bg-zinc-950/85 border-zinc-600 text-zinc-400 hover:text-zinc-200'
              }`}
              title="Best practices for recording sprint videos"
            >
              <Camera size={10} />
              <span>Filming tips</span>
            </button>
          </div>

          {/* Context hint */}
          {mode === 'two-point' && step === 'pick_start' && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-950/85 border border-zinc-700 rounded-sm backdrop-blur-sm max-w-md text-center">
              <span className="text-[9.5px] tracking-wide text-zinc-300 leading-relaxed">
                {poseGroundGuide ? (
                  <>
                    Click where the{' '}
                    <span className="text-emerald-400">green running path</span>{' '}
                    crosses the <span className="text-sky-400">Start line</span>{' '}
                    and your <span className="text-sky-400">Finish cone / mark</span>.
                  </>
                ) : (
                  <>
                    Click two ground points along the center of your lane (e.g.
                    Start line → Finish cone).{' '}
                    <span className="text-zinc-400">
                      Run Pose first for the foot-path snap guide.
                    </span>
                  </>
                )}
              </span>
            </div>
          )}

          {mode === 'multi-point' && polyMarkers.length === 0 && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-950/85 border border-zinc-700 rounded-sm backdrop-blur-sm max-w-sm text-center">
              <span className="text-[9.5px] tracking-wide text-zinc-300 leading-relaxed">
                For <span className="text-amber-300">0.5× ultra-wide</span>{' '}
                lenses: click 3+ markers at known distances along the lane to
                fit a 2nd-order lens &amp; tilt correction.
              </span>
            </div>
          )}

          {/* Active step indicator */}
          <div className="flex items-center gap-2 px-3 py-1 bg-zinc-950/85 border border-zinc-600 rounded-sm backdrop-blur-sm">
            <div className="w-1.5 h-1.5 rounded-full bg-orange-400 animate-pulse" />
            <span className="text-[9px] uppercase tracking-widest text-zinc-200">
              {stepLabel}
            </span>
          </div>

          {/* ── Smart 2-Point: Distance, Presets, Yaw & Height Check ── */}
          {mode === 'two-point' && step === 'enter_distance' && (
            <div className="flex flex-col gap-2 px-3 py-2.5 bg-zinc-950/92 border border-zinc-600 rounded-sm backdrop-blur-md w-full max-w-md">
              {/* Row 1: Distance input + Direction label */}
              <div className="flex items-center gap-2">
                <input
                  ref={inputRef}
                  type="number"
                  min="0.01"
                  step="0.01"
                  placeholder="10.00"
                  value={distanceInput}
                  onChange={(e) => setDistanceInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleConfirmTwoPoint();
                    if (e.key === 'Escape') handleReset();
                  }}
                  className="w-20 bg-zinc-900 border border-zinc-600 rounded-sm px-1.5 py-0.5 text-xs text-sky-300 tabular-nums text-center outline-none focus:border-sky-400"
                />
                <span className="text-[9px] uppercase tracking-widest text-zinc-400">
                  metres
                </span>
                {lineDirectionLabel && (
                  <span className="text-[9px] font-mono text-amber-400/90 ml-auto">
                    {lineDirectionLabel}
                  </span>
                )}
              </div>

              {/* Row 2: 1-click track presets */}
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[8.5px] uppercase tracking-widest text-zinc-500 mr-1">
                  Track:
                </span>
                {TRACK_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setDistanceInput(p.meters)}
                    className={`px-1.5 py-0.5 text-[9px] font-mono rounded-sm border transition-colors cursor-pointer ${
                      distanceInput === p.meters
                        ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                        : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200 hover:border-zinc-500'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Row 3: Auto-perspective (yaw) & Sync Start/Finish toggles */}
              <div className="flex flex-col gap-1 pt-1 border-t border-zinc-800 text-[9.5px] font-mono">
                <label className="flex items-center gap-2 cursor-pointer select-none text-zinc-300">
                  <input
                    type="checkbox"
                    checked={autoPerspective}
                    onChange={(e) => setAutoPerspective(e.target.checked)}
                    className="w-3 h-3 accent-sky-500 cursor-pointer"
                  />
                  <span>Auto-perspective (camera yaw)</span>
                  <span className="ml-auto text-[8.5px]">
                    {poseBodyScale?.perspective ? (
                      poseBodyScale.perspective.significant ? (
                        <span className="text-emerald-400">
                          ~{poseBodyScale.perspective.depthChangePct.toFixed(0)}%
                          grad · R² {poseBodyScale.perspective.rSquared.toFixed(2)}
                        </span>
                      ) : (
                        <span className="text-zinc-500">
                          Parallel (&lt;2.5% yaw)
                        </span>
                      )
                    ) : (
                      <span className="text-zinc-500">Applies after Pose</span>
                    )}
                  </span>
                </label>

                {onSyncSprintMarkers &&
                  twoPointGeom &&
                  twoPointGeom.angleDeg < 30 && (
                    <label className="flex items-center gap-2 cursor-pointer select-none text-zinc-300">
                      <input
                        type="checkbox"
                        checked={syncMarkers}
                        onChange={(e) => setSyncMarkers(e.target.checked)}
                        className="w-3 h-3 accent-sky-500 cursor-pointer"
                      />
                      <span>Also set Start &amp; Finish lines from A / B</span>
                    </label>
                  )}

                {/* Optional Athlete Height fusion & cross-check */}
                <div className="flex flex-col gap-1 pt-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-zinc-400">Athlete height (opt):</span>
                    <input
                      type="number"
                      min="1.0"
                      max="2.4"
                      step="0.01"
                      placeholder="1.80"
                      value={heightCheckInput}
                      onChange={(e) => setHeightCheckInput(e.target.value)}
                      className="w-14 bg-zinc-900 border border-zinc-700 rounded-sm px-1 py-0.5 text-[9.5px] text-zinc-200 tabular-nums text-center outline-none focus:border-sky-400"
                    />
                    <span className="text-zinc-500">m</span>
                    {parseFloat(heightCheckInput) > 0.5 && (
                      <label className="ml-auto flex items-center gap-1.5 cursor-pointer select-none text-zinc-300">
                        <input
                          type="checkbox"
                          checked={fuseWithHeight}
                          onChange={(e) => setFuseWithHeight(e.target.checked)}
                          className="w-3 h-3 accent-emerald-500 cursor-pointer"
                        />
                        <span>Fuse with cones</span>
                      </label>
                    )}
                  </div>
                  {fuseWithHeight && twoPointFusion ? (
                    <div
                      className={`flex items-center gap-1 text-[9px] ${
                        twoPointFusion.status === 'fused'
                          ? 'text-emerald-400'
                          : 'text-red-400'
                      }`}
                    >
                      {twoPointFusion.status === 'fused' ? (
                        <>
                          <CheckCircle2 size={10} />
                          <span>
                            Fused {Math.round(twoPointFusion.coneWeight * 100)}%
                            cones / {Math.round(twoPointFusion.heightWeight * 100)}%
                            height
                            {twoPointCrossCheck
                              ? ` · H ${twoPointCrossCheck.inferredHeightM.toFixed(2)}m (${twoPointCrossCheck.diffPct >= 0 ? '+' : ''}${twoPointCrossCheck.diffPct.toFixed(0)}%)`
                              : ''}
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle size={10} />
                          <span>
                            Mismatch ({twoPointFusion.diffPct >= 0 ? '+' : ''}
                            {twoPointFusion.diffPct.toFixed(0)}%) — fusion
                            paused, verify distance
                          </span>
                        </>
                      )}
                    </div>
                  ) : twoPointCrossCheck ? (
                    <div
                      className={`flex items-center gap-1 text-[9px] ${
                        twoPointCrossCheck.status === 'good'
                          ? 'text-emerald-400'
                          : twoPointCrossCheck.status === 'check'
                            ? 'text-amber-400'
                            : 'text-red-400'
                      }`}
                    >
                      {twoPointCrossCheck.status === 'good' ? (
                        <CheckCircle2 size={10} />
                      ) : (
                        <AlertTriangle size={10} />
                      )}
                      <span>
                        Est. {twoPointCrossCheck.inferredHeightM.toFixed(2)}m (
                        {twoPointCrossCheck.diffPct >= 0 ? '+' : ''}
                        {twoPointCrossCheck.diffPct.toFixed(0)}%)
                      </span>
                    </div>
                  ) : parseFloat(heightCheckInput) > 0.5 &&
                    fuseWithHeight &&
                    !poseBodyScale ? (
                    <div className="text-[8.5px] text-zinc-500">
                      Precision-fuses with cones automatically once Pose runs
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Row 4: Action buttons */}
              <div className="flex items-center gap-2 pt-1 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={handleConfirmTwoPoint}
                  disabled={!distanceInput || parseFloat(distanceInput) <= 0}
                  className="px-2.5 py-1 text-[9px] uppercase tracking-widest border border-sky-500 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 disabled:opacity-30 disabled:cursor-not-allowed rounded-sm transition-colors cursor-pointer"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="px-2 py-1 text-[9px] uppercase tracking-widest border border-zinc-600 text-zinc-400 hover:bg-zinc-700/30 rounded-sm transition-colors cursor-pointer"
                >
                  Redo
                </button>
              </div>
            </div>
          )}

          {/* ── Athlete Height (Zero-Cone, Pose-Based) Panel ── */}
          {mode === 'athlete-height' && (
            <div className="flex flex-col gap-2 px-3 py-2.5 bg-zinc-950/92 border border-zinc-600 rounded-sm backdrop-blur-md w-full max-w-md">
              <div className="flex items-center gap-2 text-[9.5px] font-mono">
                <span className="text-zinc-300">Athlete height</span>
                <input
                  type="number"
                  min="1.0"
                  max="2.4"
                  step="0.01"
                  value={heightMetersInput}
                  onChange={(e) => setHeightMetersInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && poseBodyScale)
                      handleConfirmPoseHeight();
                  }}
                  className="w-16 bg-zinc-900 border border-zinc-600 rounded-sm px-1.5 py-0.5 text-emerald-300 tabular-nums text-center outline-none focus:border-emerald-400"
                />
                <span className="text-zinc-400">m</span>
                <span className="ml-auto text-[8.5px] text-zinc-500">
                  Zero cones · no standing frame
                </span>
              </div>

              {poseBodyScale ? (
                <div className="flex flex-col gap-1.5">
                  <p className="text-[9.5px] text-zinc-300 leading-snug">
                    Calibrates from rigid limb lengths (thigh + shank + trunk)
                    across{' '}
                    <span className="text-emerald-300 font-mono">
                      {poseBodyScale.sampleCount}
                    </span>{' '}
                    pose frames — works directly on trimmed sprint clips (±3–5%
                    anthropometric accuracy).
                  </p>
                  <label className="flex items-center gap-2 text-[9px] font-mono text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoPerspective}
                      onChange={(e) => setAutoPerspective(e.target.checked)}
                      className="w-3 h-3 accent-emerald-500 cursor-pointer"
                    />
                    <span>Auto-perspective (camera yaw)</span>
                    {poseBodyScale.perspective?.significant ? (
                      <span className="ml-auto text-emerald-400">
                        ~{poseBodyScale.perspective.depthChangePct.toFixed(0)}%
                        grad
                      </span>
                    ) : (
                      <span className="ml-auto text-zinc-500">
                        Parallel (&lt;2.5% yaw)
                      </span>
                    )}
                  </label>
                  <div className="flex items-center gap-2 pt-1 border-t border-zinc-800">
                    <button
                      type="button"
                      onClick={handleConfirmPoseHeight}
                      disabled={
                        isNaN(parseFloat(heightMetersInput)) ||
                        parseFloat(heightMetersInput) <= 0.5
                      }
                      className="px-2.5 py-1 text-[9px] uppercase tracking-widest border border-emerald-500 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-30 rounded-sm transition-colors cursor-pointer"
                    >
                      Confirm (Est. ±4%)
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-[9.5px] text-amber-300/90 leading-snug">
                  Run <span className="text-sky-300">Pose analysis</span> first
                  — Athlete Height calibrates automatically from your rigid limb
                  lengths across the clip (no standing frame or cones needed).
                </p>
              )}
            </div>
          )}

          {/* ── Multi-Point (Lens) Panel ── */}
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
                  type="button"
                  onClick={handleConfirmPoly}
                  disabled={!polyPreview}
                  className="px-2 py-0.5 text-[9px] uppercase tracking-widest border border-amber-500 text-amber-300 hover:bg-amber-500/20 disabled:opacity-30 disabled:cursor-not-allowed rounded-sm transition-colors cursor-pointer"
                >
                  Confirm fit
                </button>
                <button
                  type="button"
                  onClick={() => setPolyMarkers((prev) => prev.slice(0, -1))}
                  disabled={polyMarkers.length === 0}
                  className="px-2 py-0.5 text-[9px] uppercase tracking-widest border border-zinc-600 text-zinc-400 hover:bg-zinc-700/30 disabled:opacity-30 rounded-sm transition-colors cursor-pointer"
                >
                  Undo
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="px-2 py-0.5 text-[9px] uppercase tracking-widest border border-zinc-600 text-zinc-400 hover:bg-zinc-700/30 rounded-sm transition-colors cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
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
