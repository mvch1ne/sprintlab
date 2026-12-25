// ─── Sprint Metrics Engine ────────────────────────────────────────────────────
// All computation from raw 2-D keypoint arrays + fps + optional px/m calibration.
// Called from Viewport after pose data is ready; result stored in VideoContext.
//
// Canonical 2D keypoint indices (Body+Feet 23 or Wholebody 133):
//   0  Nose       1  L.Eye     2  R.Eye     3  L.Ear     4  R.Ear
//   5  L.Shoulder 6  R.Shoulder 7  L.Elbow  8  R.Elbow
//   9  L.Wrist   10  R.Wrist  11  L.Hip    12  R.Hip
//  13  L.Knee    14  R.Knee   15  L.Ankle  16  R.Ankle
//  17  L.BigToe  18  L.SmallToe 19  L.Heel
//  20  R.BigToe  21  R.SmallToe 22  R.Heel
// 100  L.MiddleMCP            121  R.MiddleMCP

import { useMemo } from 'react';
import type { Keypoint } from './viewport/PoseEngine/usePoseLandmarker';
import type { CalibrationData } from './viewport/CalibrationAndMeasurements/CalibrationOverlay';
import {
  angleDeg,
  segAngleDeg,
  segInclineDeg,
  smooth,
  derivative,
  buildSeries,
  kalmanSmooth1D,
  findSubframeCrossing,
  computeSegmentalCoM,
  evalPolyMeters,
  monotonicPrefilter,
  smoothingSpline1D,
  asymmetryIndex,
  repairLegCrossovers,
  fitSlopedGroundLine,
  validateSprintMetrics,
} from './sprintMath';
import type { P2, JointTimeSeries, SanityWarning } from './sprintMath';

export type { P2, JointTimeSeries, SanityWarning };

// ── Public types ───────────────────────────────────────────────────────────────

export interface GroundContactEvent {
  id?: string;
  isManual?: boolean;
  foot: 'left' | 'right';
  contactFrame: number; // integer frame index for seeking
  liftFrame: number;
  /** Sub-frame interpolated touchdown index (cubic crossing). */
  contactFrameExact?: number;
  /** Sub-frame interpolated liftoff index (cubic crossing). */
  liftFrameExact?: number;
  contactTime: number; // seconds
  flightTimeBefore: number; // seconds airborne before this contact
  contactSite: { x: number; y: number }; // median stance foot pixel coords
  comAtContact: { x: number; y: number }; // CoM pixel coords at touchdown
  comDistance: number | null; // signed horizontal offset: foot − CoM along run direction (+ = ahead, − = behind)
  stepLength: number | null; // step length: to previous alternating contact (m)
  stepFrequency: number | null; // Hz — 1 / step cycle time
  // ── Extended spatiotemporal & kinematic metrics ────────────────────────────
  contactLength?: number | null; // horizontal CoM displacement during contact (m)
  flightDistance?: number | null; // horizontal CoM displacement during preceding flight (m)
  strideLength?: number | null; // distance to previous contact of the SAME foot (m)
  dutyFactor?: number | null; // GCT / (GCT + flightTimeBefore)
  rsiSprint?: number | null; // flightTimeBefore / GCT (suppressed if flight < 20ms)
  scissorAngleAtTD?: number | null; // |leftThigh - rightThigh| at touchdown (deg)
  stanceThighVelAtTD?: number | null; // stance thigh angular velocity at touchdown (deg/s)
  /** True when contact touches clip boundary (frame 0 or last valid frame). */
  truncated?: boolean;
  /** True when the preceding detected contact was the same foot (missed opposite step). */
  missedContralateral?: boolean;
}

export interface CoMSeries {
  /** Horizontal displacement from frame-0 position (metres, signed in screen X or poly axis) */
  x: number[];
  /** Direction-normalized monotonically-prefiltered horizontal CoM position (metres) */
  xNormalized: number[];
  /** Horizontal speed in m/s (analytic derivative of smoothing spline) */
  speed: number[];
  /** Signed horizontal acceleration in m/s² (negative = braking/deceleration) */
  accel: number[];
  /** Cumulative horizontal distance travelled (metres) */
  distance: number[];
  /** Number of backward-jitter frames fixed by the monotonicity pre-filter */
  monotonicCorrections: number;
}

export interface SprintMetrics {
  // ── Temporal ────────────────────────────────────────────────────────────────
  groundContacts: GroundContactEvent[];
  avgContactTime: number; // s
  avgFlightTime: number; // s
  avgStepLength: number | null; // m
  avgStepFreq: number | null; // Hz
  avgComDistance: number | null; // m
  /** Estimated track/camera ground slope in degrees. */
  groundTiltDeg?: number;
  /** Automated biomechanical plausibility warnings & advisories. */
  sanityWarnings: SanityWarning[];
  // ── Extended mechanics summaries ────────────────────────────────────────────
  frontSideRatio: { left: number | null; right: number | null }; // % of thigh ROM in front of vertical
  armRom: {
    leftShoulder: number;
    rightShoulder: number;
    leftElbow: number;
    rightElbow: number;
  };
  asymmetry: {
    gct: number | null;
    flight: number | null;
    stepLength: number | null;
    contactLength: number | null;
    shoulderRom: number | null;
  };
  // ── Angular — per joint, every frame ────────────────────────────────────────
  leftHip: JointTimeSeries;
  rightHip: JointTimeSeries;
  leftKnee: JointTimeSeries;
  rightKnee: JointTimeSeries;
  leftAnkle: JointTimeSeries;
  rightAnkle: JointTimeSeries;
  leftShoulder: JointTimeSeries;
  rightShoulder: JointTimeSeries;
  leftElbow: JointTimeSeries;
  rightElbow: JointTimeSeries;
  leftWrist: JointTimeSeries;
  rightWrist: JointTimeSeries;
  torso: JointTimeSeries; // trunk inclination from horizontal (0°=horizontal/leaning fwd, 90°=upright)
  leftThigh: JointTimeSeries; // thigh angle from downward vertical (signed: + = right, − = left)
  rightThigh: JointTimeSeries;
  leftShin: JointTimeSeries; // shin inclination from horizontal (0°=horizontal, 90°=vertical shin)
  rightShin: JointTimeSeries;
  // ── CoM trajectory ─────────────────────────────────────────────────────────
  com: { frame: number; x: number | null; y: number | null }[];
  comSeries: CoMSeries;
}

// ── Internal helpers ───────────────────────────────────────────────────────────

const SCORE_MIN = 0.35;

function pt(keypoints: Keypoint[], idx: number): P2 | null {
  const p = keypoints[idx];
  if (!p || p.score < SCORE_MIN) return null;
  return { x: p.x, y: p.y };
}

function ptScore(keypoints: Keypoint[], idx: number): number | null {
  const p = keypoints[idx];
  if (!p || p.score < SCORE_MIN) return null;
  return p.score;
}

function medianNum(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function computePointSpeeds(pts: (P2 | null)[], fps: number): (number | null)[] {
  const n = pts.length;
  const out = new Array<number | null>(n).fill(null);
  for (let i = 0; i < n; i++) {
    const cur = pts[i];
    if (!cur) continue;
    const prev = i > 0 ? pts[i - 1] : null;
    const next = i < n - 1 ? pts[i + 1] : null;
    if (prev && next) {
      out[i] = (Math.hypot(next.x - prev.x, next.y - prev.y) * fps) / 2;
    } else if (prev) {
      out[i] = Math.hypot(cur.x - prev.x, cur.y - prev.y) * fps;
    } else if (next) {
      out[i] = Math.hypot(next.x - cur.x, next.y - cur.y) * fps;
    }
  }
  return out;
}

// Re-export for consumers that import from here
export { angleDeg, segAngleDeg, segInclineDeg, smooth, derivative, buildSeries };

export type ScaleOps = {
  /** Convert a horizontal inference-frame pixel distance → metres (absolute). */
  h: (dx: number) => number;
  /** Convert a signed horizontal pixel offset → metres (preserves sign). */
  hSigned: (dx: number) => number;
  /** Convert a 2-D inference-frame pixel displacement → metres. */
  xy: (dx: number, dy: number) => number;
  /** Optional 2nd-order polynomial position mapper: inference pixel (x, y) → metres along track. */
  posMeters?: (p: P2) => number;
} | null;

/** Shared scale-conversion builder used by both useSprintMetrics and useSprintMarkers. */
export function buildScaleOps(
  calibration: CalibrationData | null,
  frameWidth: number,
  frameHeight: number,
): ScaleOps {
  if (!calibration || frameWidth <= 0 || frameHeight <= 0) return null;
  const ar = calibration.aspectRatio;
  const poly = calibration.polyCalibration;
  return {
    h: (dx: number) =>
      ((Math.abs(dx) / frameWidth) * ar) / calibration.pixelsPerMeter,
    hSigned: (dx: number) =>
      ((dx / frameWidth) * ar) / calibration.pixelsPerMeter,
    xy: (dx: number, dy: number) => {
      const nx = (dx / frameWidth) * ar;
      const ny = dy / frameHeight;
      return Math.sqrt(nx * nx + ny * ny) / calibration.pixelsPerMeter;
    },
    posMeters: poly
      ? (p: P2) =>
          evalPolyMeters({ x: p.x / frameWidth, y: p.y / frameHeight }, ar, poly)
      : undefined,
  };
}

/**
 * Sort ground contacts chronologically and recompute stepLength, strideLength,
 * stepFrequency, contactTime, flightTimeBefore, contactLength, flightDistance,
 * dutyFactor, and rsiSprint against the immediately preceding contact.
 */
export function recomputeStepMetrics(
  events: GroundContactEvent[],
  fps: number,
  scaleOps: ScaleOps,
  startLineX: number | null = null,
  comXSeries?: number[],
): GroundContactEvent[] {
  const sorted = [...events].sort((a, b) => a.contactFrame - b.contactFrame);
  const lastByFoot: Record<'left' | 'right', GroundContactEvent | null> = {
    left: null,
    right: null,
  };

  const horizDist = (a: P2, b: P2): number | null => {
    if (!scaleOps) return null;
    if (scaleOps.posMeters) {
      return Math.abs(scaleOps.posMeters(a) - scaleOps.posMeters(b));
    }
    return scaleOps.h(Math.abs(a.x - b.x));
  };

  const interpArr = (arr: number[] | undefined, fracIdx: number): number | null => {
    if (!arr || arr.length === 0) return null;
    const clamped = Math.max(0, Math.min(arr.length - 1, fracIdx));
    const lo = Math.floor(clamped);
    const hi = Math.min(lo + 1, arr.length - 1);
    const t = clamped - lo;
    return arr[lo] * (1 - t) + arr[hi] * t;
  };

  return sorted.map((c, i) => {
    const cExact = c.contactFrameExact ?? c.contactFrame;
    const lExact = c.liftFrameExact ?? c.liftFrame;
    const contactTime = Math.max(0, (lExact - cExact) / fps);

    const samePrev = lastByFoot[c.foot];
    const strideLength = samePrev ? horizDist(c.contactSite, samePrev.contactSite) : null;
    lastByFoot[c.foot] = c;

    const comAtTD = interpArr(comXSeries, cExact);
    const comAtTO = interpArr(comXSeries, lExact);
    const contactLength =
      comAtTD !== null && comAtTO !== null ? Math.abs(comAtTO - comAtTD) : null;

    if (i === 0) {
      const firstStepLength =
        startLineX !== null && scaleOps
          ? scaleOps.posMeters
            ? Math.abs(
                scaleOps.posMeters(c.contactSite) -
                  scaleOps.posMeters({ x: startLineX, y: c.contactSite.y }),
              )
            : scaleOps.h(Math.abs(c.contactSite.x - startLineX))
          : null;
      return {
        ...c,
        contactTime,
        stepLength: firstStepLength,
        strideLength,
        stepFrequency: null,
        flightTimeBefore: 0,
        contactLength,
        flightDistance: null,
        dutyFactor: null,
        rsiSprint: null,
        missedContralateral: false,
      };
    }

    const prev = sorted[i - 1];
    const prevCExact = prev.contactFrameExact ?? prev.contactFrame;
    const prevLExact = prev.liftFrameExact ?? prev.liftFrame;
    const dt = (cExact - prevCExact) / fps;

    // Initial block/standing-start double support: both feet start on ground together
    const isInitialDoubleSupport =
      (prev.contactFrame <= 2 && c.contactFrame < prev.liftFrame) || dt < 0.12;
    if (isInitialDoubleSupport) {
      return {
        ...c,
        contactTime,
        stepLength: null,
        strideLength,
        stepFrequency: null,
        flightTimeBefore: 0,
        contactLength,
        flightDistance: null,
        dutyFactor: null,
        rsiSprint: null,
        missedContralateral: false,
      };
    }

    // Missed opposite-foot step: consecutive contacts on the same foot
    if (prev.foot === c.foot) {
      return {
        ...c,
        contactTime,
        stepLength: null,
        strideLength,
        stepFrequency: null,
        flightTimeBefore: 0,
        contactLength,
        flightDistance: null,
        dutyFactor: null,
        rsiSprint: null,
        missedContralateral: true,
      };
    }

    const flightTimeBefore = Math.max(0, (cExact - prevLExact) / fps);
    const stepLength = horizDist(c.contactSite, prev.contactSite);
    const prevComAtTO = interpArr(comXSeries, prevLExact);
    const flightDistance =
      comAtTD !== null && prevComAtTO !== null && flightTimeBefore > 0
        ? Math.abs(comAtTD - prevComAtTO)
        : null;
    const cycle = contactTime + flightTimeBefore;
    const dutyFactor = cycle > 0 && flightTimeBefore > 0 ? contactTime / cycle : null;
    const rsiSprint =
      contactTime > 0 && flightTimeBefore >= 0.02
        ? flightTimeBefore / contactTime
        : null;

    return {
      ...c,
      contactTime,
      stepLength,
      strideLength,
      stepFrequency: dt > 0 ? 1 / dt : null,
      flightTimeBefore,
      contactLength,
      flightDistance,
      dutyFactor,
      rsiSprint,
      missedContralateral: false,
    };
  });
}

export interface DetectContactsOptions {
  smallToePts?: (P2 | null)[];
  anklePts?: (P2 | null)[];
  comSpeedPx?: (number | null)[];
  bodyScalePx?: number;
  groundLine?: { a: number; b: number } | null;
  sprintDirection?: 'ltr' | 'rtl';
}

/**
 * Detect ground contact windows for one foot using a dual-cue sloped-ground +
 * foot-velocity pinning algorithm with sub-frame cubic crossing precision.
 */
export function detectContacts(
  heelPts: (P2 | null)[],
  toePts: (P2 | null)[],
  fps: number,
  foot: 'left' | 'right',
  comPts: (P2 | null)[],
  prev: GroundContactEvent[],
  scaleOps: ScaleOps,
  flipH = false,
  options?: DetectContactsOptions,
): GroundContactEvent[] {
  const n = Math.max(heelPts.length, toePts.length);
  if (n === 0 || fps <= 0) return [];

  const smallToePts = options?.smallToePts;
  const anklePts = options?.anklePts;
  const sprintDirection = options?.sprintDirection ?? 'ltr';
  const forwardSign = (sprintDirection === 'ltr' ? 1 : -1) * (flipH ? -1 : 1);

  // Composite foot point per frame: lowest (max Y) of bigToe, smallToe, heel; fallback ankle
  const footPts: (P2 | null)[] = new Array(n);
  let lastValidFrame = -1;
  for (let i = 0; i < n; i++) {
    const cands: P2[] = [];
    const t = toePts[i];
    const st = smallToePts?.[i];
    const h = heelPts[i];
    if (t) cands.push(t);
    if (st) cands.push(st);
    if (h) cands.push(h);
    if (cands.length > 0) {
      let lowest = cands[0];
      for (let k = 1; k < cands.length; k++) {
        if (cands[k].y > lowest.y) lowest = cands[k];
      }
      footPts[i] = lowest;
      lastValidFrame = i;
    } else if (anklePts?.[i]) {
      footPts[i] = anklePts[i]!;
      lastValidFrame = i;
    } else {
      footPts[i] = null;
    }
  }

  const validPts = footPts.filter((p): p is P2 => p !== null);
  if (validPts.length === 0) return [];

  const footSpeeds = computePointSpeeds(footPts, fps);
  const comSpeedPx = options?.comSpeedPx ?? computePointSpeeds(comPts, fps);

  // Check whether there is meaningful horizontal motion (vs stationary/vertical synthetic test)
  let maxStepDx = 0;
  for (let i = 1; i < n; i++) {
    const a = footPts[i - 1];
    const b = footPts[i];
    if (a && b) {
      const dx = Math.abs(b.x - a.x);
      if (dx > maxStepDx) maxStepDx = dx;
    }
  }
  const hasHorizMotion = maxStepDx >= 1.0;

  // Sloped ground line y_ground(x) = a + b * x (shared or fitted from this foot)
  const groundLine =
    options?.groundLine ??
    fitSlopedGroundLine(
      validPts.filter((_, idx) => {
        if (!hasHorizMotion) return true;
        const origIdx = footPts.indexOf(validPts[idx]);
        const sp = origIdx >= 0 ? footSpeeds[origIdx] : null;
        const vCom = origIdx >= 0 ? comSpeedPx[origIdx] : null;
        return sp === null || sp < Math.max(0.45 * (vCom ?? 0), 30);
      }),
    ) ??
    fitSlopedGroundLine(validPts);

  if (!groundLine) return [];

  // Signed height above ground: <= 0 means on/below fitted floor, > 0 means airborne
  const heightAbove: (number | null)[] = footPts.map((p) =>
    p ? groundLine.a + groundLine.b * p.x - p.y : null,
  );
  const validH = heightAbove.filter((h): h is number => h !== null);
  if (validH.length === 0) return [];

  const minH = Math.min(...validH);
  const maxH = Math.max(...validH);
  const hRange = Math.max(1e-3, maxH - minH);
  const bodyScale = options?.bodyScalePx ?? 0;

  // Resolution-independent ground height tolerance
  const gTol =
    hasHorizMotion && bodyScale > 0
      ? Math.max(0.06 * bodyScale, Math.min(0.18 * hRange, 0.14 * bodyScale))
      : minH + 0.1 * hRange;

  const raw: boolean[] = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const h = heightAbove[i];
    if (h === null) continue;
    if (!hasHorizMotion) {
      raw[i] = h <= gTol;
    } else {
      const v = footSpeeds[i];
      const vCom = comSpeedPx[i] ?? 0;
      const scaleRef = bodyScale > 0 ? bodyScale : Math.max(30, hRange * 1.5);
      const vTol = Math.max(0.45 * vCom, 0.45 * scaleRef);
      raw[i] =
        (h <= gTol && (v === null || v <= vTol)) ||
        (h <= 0.55 * gTol && (v === null || v <= 1.5 * vTol)) ||
        (h <= 1.6 * gTol && v !== null && v <= 0.25 * Math.max(vCom, scaleRef));
    }
  }

  // FPS-adaptive gap-fill: merge brief <= 35 ms dropouts inside stance
  const maxGapFrames = Math.max(1, Math.round(0.035 * fps));
  const onGnd = raw.slice();
  let lastTrue = -1;
  for (let i = 0; i < onGnd.length; i++) {
    if (onGnd[i]) {
      if (lastTrue >= 0 && i - lastTrue - 1 <= maxGapFrames) {
        for (let k = lastTrue + 1; k < i; k++) onGnd[k] = true;
      }
      lastTrue = i;
    }
  }

  // Negated height for sub-frame cubic crossing (crosses upward past -gTol at touchdown)
  const negHeight: (number | null)[] = heightAbove.map((h) =>
    h !== null ? -h : null,
  );
  const negFloor = -gTol;

  const events: GroundContactEvent[] = [];
  let start: number | null = null;

  for (let i = 0; i <= onGnd.length; i++) {
    const cur = i < onGnd.length ? onGnd[i] : false;
    if (cur && start === null) {
      start = i;
    } else if (!cur && start !== null) {
      const contactFrameExact =
        start > 0 ? findSubframeCrossing(negHeight, start, negFloor) : start;
      const liftFrameExact =
        i < negHeight.length ? findSubframeCrossing(negHeight, i, negFloor) : i;
      const duration = Math.max(0, (liftFrameExact - contactFrameExact) / fps);

      // Reasonable sprint contact: 50–650 ms
      if (duration >= 0.05 && duration <= 0.65) {
        // Median stance foot position (far less noisy than single touchdown frame)
        const stanceXs: number[] = [];
        const stanceYs: number[] = [];
        for (let k = start; k < i; k++) {
          const fp = footPts[k];
          if (fp) {
            stanceXs.push(fp.x);
            stanceYs.push(fp.y);
          }
        }
        const site: P2 | null =
          stanceXs.length > 0
            ? { x: medianNum(stanceXs), y: medianNum(stanceYs) }
            : footPts[start];
        const com = comPts[start];
        const comDist: number | null =
          site && com && scaleOps
            ? scaleOps.hSigned((site.x - com.x) * forwardSign)
            : null;

        let prevEvt: GroundContactEvent | null = null;
        for (const candidate of [...prev, ...events]) {
          if (
            candidate.contactFrame < start &&
            (!prevEvt || candidate.contactFrame > prevEvt.contactFrame)
          ) {
            prevEvt = candidate;
          }
        }
        let stepLength: number | null = null;
        let stepFrequency: number | null = null;
        if (prevEvt && site) {
          const dx = Math.abs(site.x - prevEvt.contactSite.x);
          stepLength = scaleOps ? scaleOps.h(dx) : null;
          const prevC = prevEvt.contactFrameExact ?? prevEvt.contactFrame;
          const dt = (contactFrameExact - prevC) / fps;
          stepFrequency = dt > 0 ? 1 / dt : null;
        }
        const prevL = prevEvt ? (prevEvt.liftFrameExact ?? prevEvt.liftFrame) : 0;
        const flightTimeBefore = prevEvt
          ? Math.max(0, (contactFrameExact - prevL) / fps)
          : 0;

        const truncated = start === 0 || i >= lastValidFrame;

        events.push({
          id: `${foot}-${start}`,
          foot,
          contactFrame: start,
          liftFrame: i,
          contactFrameExact,
          liftFrameExact,
          contactTime: duration,
          flightTimeBefore,
          contactSite: site ?? { x: 0, y: 0 },
          comAtContact: com ?? { x: 0, y: 0 },
          comDistance: comDist,
          stepLength,
          stepFrequency,
          truncated,
        });
      }
      start = null;
    }
  }
  return events;
}

const avg = (arr: number[]) =>
  arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;

function seriesRom(arr: number[]): number {
  if (arr.length < 2) return 0;
  let min = Infinity;
  let max = -Infinity;
  for (const v of arr) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return Math.max(0, max - min);
}

/** % of thigh angle range occurring in front of vertical (direction-aware). */
function computeFrontSidePct(
  angles: number[],
  sprintDirection: 'ltr' | 'rtl',
): number | null {
  if (angles.length < 2) return null;
  const dir = sprintDirection === 'ltr' ? 1 : -1;
  let maxFront = 0;
  let maxBack = 0;
  for (const a of angles) {
    const signed = a * dir;
    if (signed > maxFront) maxFront = signed;
    if (signed < -maxBack) maxBack = -signed;
  }
  const total = maxFront + maxBack;
  return total > 1 ? (maxFront / total) * 100 : null;
}

// ── Main hook ──────────────────────────────────────────────────────────────────

export function useSprintMetrics(
  getKeypoints: (frame: number) => Keypoint[],
  totalFrames: number,
  fps: number,
  calibration: CalibrationData | null,
  /** Inference-frame pixel dimensions — required for correct metre conversion. */
  frameWidth: number,
  frameHeight: number,
  flipH = false,
  sprintDirection: 'ltr' | 'rtl' = 'ltr',
): SprintMetrics | null {
  return useMemo(() => {
    if (totalFrames < 2 || fps <= 0) return null;
    if (!calibration) return null;

    const all = Array.from({ length: totalFrames }, (_, i) => getKeypoints(i));
    const col = (idx: number) => all.map((f) => pt(f, idx));
    const colScore = (idx: number) => all.map((f) => ptScore(f, idx));

    const nose = col(0);
    const lSho = col(5);
    const rSho = col(6);
    const lElb = col(7);
    const rElb = col(8);
    const lWri = col(9);
    const rWri = col(10);
    const lHip = col(11);
    const rHip = col(12);
    const rawLKne = col(13);
    const rawRKne = col(14);
    const rawLAnk = col(15);
    const rawRAnk = col(16);
    const rawLToe = col(17);
    const rawLSmallToe = col(18);
    const rawLHeel = col(19);
    const rawRToe = col(20);
    const rawRSmallToe = col(21);
    const rawRHeel = col(22);
    const lHandMcp = col(100);
    const rHandMcp = col(121);

    // Repair 1-frame left/right leg crossover swaps and isolated glitch spikes
    const { left: lKne, right: rKne } = repairLegCrossovers(rawLKne, rawRKne);
    const { left: lAnk, right: rAnk } = repairLegCrossovers(rawLAnk, rawRAnk);
    const { left: lToe, right: rToe } = repairLegCrossovers(rawLToe, rawRToe);
    const { left: lSmallToe, right: rSmallToe } = repairLegCrossovers(
      rawLSmallToe,
      rawRSmallToe,
    );
    const { left: lHeel, right: rHeel } = repairLegCrossovers(rawLHeel, rawRHeel);

    const sNose = colScore(0);
    const sLSho = colScore(5);
    const sRSho = colScore(6);
    const sLElb = colScore(7);
    const sRElb = colScore(8);
    const sLWri = colScore(9);
    const sRWri = colScore(10);
    const sLHip = colScore(11);
    const sRHip = colScore(12);
    const sLKne = colScore(13);
    const sRKne = colScore(14);
    const sLAnk = colScore(15);
    const sRAnk = colScore(16);
    const sLToe = colScore(17);
    const sRToe = colScore(20);
    const sLMcp = colScore(100);
    const sRMcp = colScore(121);

    // Segmental CoM (de Leva / Dempster) with automatic fallback to hip midpoint
    const com: (P2 | null)[] = all.map((frameKps) =>
      computeSegmentalCoM(frameKps, SCORE_MIN),
    );
    const comConf: (number | null)[] = all.map((_, i) => {
      const a = sLHip[i];
      const b = sRHip[i];
      if (a !== null && b !== null) return Math.min(a, b);
      return a ?? b ?? null;
    });

    // Mid-hip and mid-shoulder for true anatomical trunk inclination
    const hipMid: (P2 | null)[] = all.map((_, i) => {
      const a = lHip[i],
        b = rHip[i];
      if (a && b) return { x: 0.5 * (a.x + b.x), y: 0.5 * (a.y + b.y) };
      return a ?? b ?? com[i];
    });
    const shoMid: (P2 | null)[] = all.map((_, i) => {
      const a = lSho[i],
        b = rSho[i];
      if (a && b) return { x: 0.5 * (a.x + b.x), y: 0.5 * (a.y + b.y) };
      return a ?? b ?? nose[i];
    });
    const shoConf: (number | null)[] = all.map((_, i) => {
      const a = sLSho[i],
        b = sRSho[i];
      if (a !== null && b !== null) return Math.min(a, b);
      return a ?? b ?? sNose[i];
    });

    const fw = Math.max(1, frameWidth);
    const fh = Math.max(1, frameHeight);
    const ar = calibration.aspectRatio;
    const poly = calibration.polyCalibration;
    const scaleOps = buildScaleOps(calibration, frameWidth, frameHeight);

    // ── CoM trajectory (Kalman + direction norm + monotonicity pre-filter + smoothing spline) ──
    const comSeries: CoMSeries = (() => {
      const rawMeters: (number | null)[] = com.map((p) => {
        if (!p) return null;
        if (poly && frameWidth > 0 && frameHeight > 0) {
          return evalPolyMeters({ x: p.x / frameWidth, y: p.y / frameHeight }, ar, poly);
        }
        const mScale =
          frameWidth > 0
            ? calibration.aspectRatio / (frameWidth * calibration.pixelsPerMeter)
            : 1;
        return p.x * mScale;
      });

      const kalmanM = kalmanSmooth1D(rawMeters, fps, comConf, 50, 0.0004);
      const x0 = kalmanM[0] ?? 0;
      const xRel = kalmanM.map((v) => v - x0);

      // Direction-normalize (respecting both sprintDirection and flipH)
      const dir = (sprintDirection === 'ltr' ? 1 : -1) * (flipH ? -1 : 1);
      const xDir = xRel.map((v) => v * dir);
      const { cleaned: xNormalized, nCorrected: monotonicCorrections } =
        monotonicPrefilter(xDir);
      const tArr = Array.from({ length: totalFrames }, (_, i) => i / fps);
      const spl = smoothingSpline1D(tArr, xNormalized, 0.015);
      const speed = spl.velocity.map((v) => Math.max(0, v));
      const accel = spl.accel;
      const distance: number[] = [0];
      for (let i = 1; i < speed.length; i++) {
        distance.push(distance[i - 1] + (0.5 * (speed[i] + speed[i - 1])) / fps);
      }
      return {
        x: xRel,
        xNormalized,
        speed,
        accel,
        distance,
        monotonicCorrections,
      };
    })();

    // ── Angular helpers (with confidence propagation for Kalman) ────────────
    const minConf = (...cs: (number | null)[][]) =>
      all.map((_, i) => {
        let m = 1;
        for (const c of cs) {
          const v = c[i];
          if (v === null) return null;
          if (v < m) m = v;
        }
        return m;
      });

    const jA = (
      a: (P2 | null)[],
      b: (P2 | null)[],
      c: (P2 | null)[],
      ca: (number | null)[],
      cb: (number | null)[],
      cc: (number | null)[],
    ) =>
      buildSeries(
        a.map((pa, i) => {
          const pb = b[i],
            pc = c[i];
          return pa && pb && pc ? angleDeg(pa, pb, pc, ar, fw, fh) : null;
        }),
        fps,
        minConf(ca, cb, cc),
      );

    const sA = (
      from: (P2 | null)[],
      to: (P2 | null)[],
      c1: (number | null)[],
      c2: (number | null)[],
    ) =>
      buildSeries(
        from.map((p1, i) => {
          const p2 = to[i];
          return p1 && p2 ? segAngleDeg(p1, p2, ar, fw, fh) : null;
        }),
        fps,
        minConf(c1, c2),
      );

    const iA = (
      from: (P2 | null)[],
      to: (P2 | null)[],
      c1: (number | null)[],
      c2: (number | null)[],
    ) =>
      buildSeries(
        from.map((p1, i) => {
          const p2 = to[i];
          return p1 && p2 ? segInclineDeg(p1, p2, ar, fw, fh) : null;
        }),
        fps,
        minConf(c1, c2),
      );

    const leftHip = jA(lKne, lHip, lSho, sLKne, sLHip, sLSho);
    const rightHip = jA(rKne, rHip, rSho, sRKne, sRHip, sRSho);
    const leftKnee = jA(lHip, lKne, lAnk, sLHip, sLKne, sLAnk);
    const rightKnee = jA(rHip, rKne, rAnk, sRHip, sRKne, sRAnk);
    const leftAnkle = jA(lKne, lAnk, lToe, sLKne, sLAnk, sLToe);
    const rightAnkle = jA(rKne, rAnk, rToe, sRKne, sRAnk, sRToe);

    const leftShoulder = jA(lElb, lSho, lHip, sLElb, sLSho, sLHip);
    const rightShoulder = jA(rElb, rSho, rHip, sRElb, sRSho, sRHip);
    const leftElbow = jA(lSho, lElb, lWri, sLSho, sLElb, sLWri);
    const rightElbow = jA(rSho, rElb, rWri, sRSho, sRElb, sRWri);
    const leftWrist = jA(lElb, lWri, lHandMcp, sLElb, sLWri, sLMcp);
    const rightWrist = jA(rElb, rWri, rHandMcp, sRElb, sRWri, sRMcp);

    const torso = iA(hipMid, shoMid, comConf, shoConf);
    const leftThigh = sA(lHip, lKne, sLHip, sLKne);
    const rightThigh = sA(rHip, rKne, sRHip, sRKne);
    const leftShin = iA(lKne, lAnk, sLKne, sLAnk);
    const rightShin = iA(rKne, rAnk, sRKne, sRAnk);

    // ── Shared sloped ground-line & resolution-independent leg scale ────────
    const legScales: number[] = [];
    for (let i = 0; i < totalFrames; i++) {
      if (lHip[i] && lAnk[i]) legScales.push(Math.abs(lAnk[i]!.y - lHip[i]!.y));
      if (rHip[i] && rAnk[i]) legScales.push(Math.abs(rAnk[i]!.y - rHip[i]!.y));
    }
    const bodyScalePx = legScales.length > 0 ? medianNum(legScales) : 60;
    const comSpeedPx = computePointSpeeds(com, fps);

    // Collect low-velocity foot candidates from BOTH feet for a shared track floor fit
    const buildLowFoot = (
      toe: (P2 | null)[],
      stoe: (P2 | null)[],
      heel: (P2 | null)[],
      ank: (P2 | null)[],
    ) =>
      all.map((_, i) => {
        const cs = [toe[i], stoe[i], heel[i]].filter((p): p is P2 => p !== null);
        if (cs.length > 0) return cs.reduce((a, b) => (b.y > a.y ? b : a));
        return ank[i];
      });
    const lFootComp = buildLowFoot(lToe, lSmallToe, lHeel, lAnk);
    const rFootComp = buildLowFoot(rToe, rSmallToe, rHeel, rAnk);
    const lFootSpd = computePointSpeeds(lFootComp, fps);
    const rFootSpd = computePointSpeeds(rFootComp, fps);

    const groundCandidates: P2[] = [];
    for (const [seq, sp] of [
      [lFootComp, lFootSpd],
      [rFootComp, rFootSpd],
    ] as const) {
      for (let i = 0; i < totalFrames; i++) {
        const p = seq[i];
        const v = sp[i];
        if (!p) continue;
        const vRef = comSpeedPx[i] ?? bodyScalePx * 2;
        if (v === null || v < Math.max(0.45 * vRef, 0.5 * bodyScalePx)) {
          groundCandidates.push(p);
        }
      }
    }
    const sharedGroundLine =
      fitSlopedGroundLine(groundCandidates) ??
      fitSlopedGroundLine(
        [...lFootComp, ...rFootComp].filter((p): p is P2 => p !== null),
      );

    // ── Ground contacts (sloped ground + velocity pinning + sub-frame) ──────
    const leftC = detectContacts(lHeel, lToe, fps, 'left', com, [], scaleOps, flipH, {
      smallToePts: lSmallToe,
      anklePts: lAnk,
      comSpeedPx,
      bodyScalePx,
      groundLine: sharedGroundLine,
      sprintDirection,
    });
    const rightC = detectContacts(rHeel, rToe, fps, 'right', com, [], scaleOps, flipH, {
      smallToePts: rSmallToe,
      anklePts: rAnk,
      comSpeedPx,
      bodyScalePx,
      groundLine: sharedGroundLine,
      sprintDirection,
    });
    const contacts = recomputeStepMetrics(
      [...leftC, ...rightC],
      fps,
      scaleOps,
      null,
      comSeries.xNormalized,
    ).map((c) => {
      const td = Math.max(0, Math.min(totalFrames - 1, c.contactFrame));
      const lTh = leftThigh.angle[td];
      const rTh = rightThigh.angle[td];
      const scissorAngleAtTD =
        lTh !== undefined && rTh !== undefined ? Math.abs(lTh - rTh) : null;
      const stanceThighVelAtTD =
        c.foot === 'left'
          ? (leftThigh.velocity[td] ?? null)
          : (rightThigh.velocity[td] ?? null);
      return { ...c, scissorAngleAtTD, stanceThighVelAtTD };
    });

    const nonTruncContacts = contacts.filter((c) => !c.truncated);
    const gctSource = nonTruncContacts.length > 0 ? nonTruncContacts : contacts;
    const contactTimes = gctSource.map((e) => e.contactTime);
    const flightTimes = contacts
      .map((e) => e.flightTimeBefore)
      .filter((t) => t > 0);
    const stepLengths = contacts.flatMap((e) =>
      e.stepLength !== null ? [e.stepLength] : [],
    );
    const stepFreqs = contacts.flatMap((e) =>
      e.stepFrequency !== null ? [e.stepFrequency] : [],
    );

    const lContacts = contacts.filter((c) => c.foot === 'left');
    const rContacts = contacts.filter((c) => c.foot === 'right');
    const lGctList = (lContacts.filter((c) => !c.truncated).length > 0
      ? lContacts.filter((c) => !c.truncated)
      : lContacts
    ).map((c) => c.contactTime);
    const rGctList = (rContacts.filter((c) => !c.truncated).length > 0
      ? rContacts.filter((c) => !c.truncated)
      : rContacts
    ).map((c) => c.contactTime);
    const sideAvg = (list: number[]) => (list.length ? avg(list) : null);

    const armRom = {
      leftShoulder: seriesRom(leftShoulder.angle),
      rightShoulder: seriesRom(rightShoulder.angle),
      leftElbow: seriesRom(leftElbow.angle),
      rightElbow: seriesRom(rightElbow.angle),
    };

    const asymmetry = {
      gct: asymmetryIndex(sideAvg(lGctList), sideAvg(rGctList)),
      flight: asymmetryIndex(
        sideAvg(lContacts.map((c) => c.flightTimeBefore).filter((t) => t > 0)),
        sideAvg(rContacts.map((c) => c.flightTimeBefore).filter((t) => t > 0)),
      ),
      stepLength: asymmetryIndex(
        sideAvg(lContacts.flatMap((c) => (c.stepLength !== null ? [c.stepLength] : []))),
        sideAvg(rContacts.flatMap((c) => (c.stepLength !== null ? [c.stepLength] : []))),
      ),
      contactLength: asymmetryIndex(
        sideAvg(lContacts.flatMap((c) => (c.contactLength != null ? [c.contactLength] : []))),
        sideAvg(rContacts.flatMap((c) => (c.contactLength != null ? [c.contactLength] : []))),
      ),
      shoulderRom: asymmetryIndex(armRom.leftShoulder, armRom.rightShoulder),
    };

    const sanityWarnings = validateSprintMetrics({
      contacts,
      comSpeed: comSeries.speed,
      fps,
      calibrated: !!calibration,
    });

    return {
      groundContacts: contacts,
      avgContactTime: avg(contactTimes),
      avgFlightTime: avg(flightTimes),
      avgStepLength: stepLengths.length ? avg(stepLengths) : null,
      avgStepFreq: stepFreqs.length ? avg(stepFreqs) : null,
      avgComDistance: (() => {
        const ds = contacts.flatMap((e) =>
          e.comDistance !== null ? [e.comDistance] : [],
        );
        return ds.length ? avg(ds) : null;
      })(),
      groundTiltDeg: sharedGroundLine?.tiltDeg,
      sanityWarnings,
      frontSideRatio: {
        left: computeFrontSidePct(leftThigh.angle, sprintDirection),
        right: computeFrontSidePct(rightThigh.angle, sprintDirection),
      },
      armRom,
      asymmetry,
      leftHip,
      rightHip,
      leftKnee,
      rightKnee,
      leftAnkle,
      rightAnkle,
      leftShoulder,
      rightShoulder,
      leftElbow,
      rightElbow,
      leftWrist,
      rightWrist,
      torso,
      leftThigh,
      rightThigh,
      leftShin,
      rightShin,
      com: com.map((p, i) => ({ frame: i, x: p?.x ?? null, y: p?.y ?? null })),
      comSeries,
    };
  }, [
    getKeypoints,
    totalFrames,
    fps,
    calibration,
    frameWidth,
    frameHeight,
    flipH,
    sprintDirection,
  ]);
}
