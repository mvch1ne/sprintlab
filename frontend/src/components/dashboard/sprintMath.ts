// ─── Sprint Math — pure, framework-free functions ────────────────────────────
// Extracted from useSprintMetrics so they can be unit-tested without React.

export type P2 = { x: number; y: number };

export interface KeypointLike {
  x: number;
  y: number;
  score: number;
}

export interface JointTimeSeries {
  frames: number[];
  angle: number[];
  velocity: number[];
  accel: number[];
}

export interface PolyCalibrationMarker {
  /** Normalised video-frame coords (0–1). */
  x: number;
  y: number;
  /** Real-world position along the running line (metres). */
  meters: number;
}

export interface PolyCalibrationData {
  /** Centroid of markers in aspect-corrected normalised space. */
  origin: P2;
  /** Unit vector along the fitted running line (oriented first → last marker). */
  axis: P2;
  /** Quadratic coefficients m(u) = c0 + c1*u + c2*u². */
  coeffs: [number, number, number];
  /** Original markers used for the fit. */
  markers: PolyCalibrationMarker[];
  /** Goodness of fit (0–1). */
  rSquared: number;
  /** Angle of the running line from horizontal (degrees). */
  tiltDeg: number;
}

export interface VelocityValidationResult {
  valid: boolean;
  status: 'excellent' | 'acceptable' | 'review' | 'reject';
  integratedDistance: number;
  knownDistance: number;
  errorPct: number;
}

export interface DisplacementConstraintResult {
  vCorrected: number[];
  vCorrection: number;
  dIntegrated: number;
  dCheck: number;
}

export interface SprintSegmentAnalysis {
  tStart: number;
  tFinish: number;
  duration: number;
  distance: number;
  vAvg: number;
  tSprint: number[];
  vRaw: number[];
  vCorrected: number[];
  aCorrected: number[];
  vCorrection: number;
  nFramesCorrected: number;
  validation: VelocityValidationResult;
  plausibilityFlags: string[];
}

export interface ForceVelocityStepInput {
  vAvg: number;
  vStart: number;
  vEnd: number;
  dt: number;
}

export interface ForceVelocityProfile {
  /** Theoretical max horizontal force at zero velocity (N). */
  f0: number;
  /** Relative F0 (N/kg). */
  f0Rel: number;
  /** Theoretical max velocity at zero force (m/s). */
  v0: number;
  /** Peak horizontal mechanical power (W). */
  pMax: number;
  /** Relative peak power (W/kg). */
  pMaxRel: number;
  /** Force-velocity slope S_fv = -F0 / V0 (N·s/m). */
  slope: number;
  /** Relative Force-velocity slope S_fv / mass (N·s/(m·kg)). */
  slopeRel: number;
  /** Linear regression goodness of fit (0–1). */
  rSquared: number;
  /** Number of accelerating step cycles used in fit. */
  nSteps: number;
}

// ── Linear algebra helper ──────────────────────────────────────────────────────

/** Solve A * x = b via Gaussian elimination with partial pivoting. */
export function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  if (n === 0 || A.length !== n) return null;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-12) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= pivot;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }

  return M.map((row) => row[n]);
}

// ── Sparkline downsampling ────────────────────────────────────────────────────

export function downsampleSeries(
  arr: number[],
  maxPoints = 100,
): { data: number[]; step: number } {
  const step = Math.max(1, Math.floor(arr.length / maxPoints));
  return {
    data: arr.filter((_, i) => i % step === 0),
    step,
  };
}

// ── Angles ─────────────────────────────────────────────────────────────────────

/** Interior angle at vertex B in the triangle A-B-C, degrees [0, 180].
 *  ar/fw/fh correct for aspect ratio so the angle is in physical space. */
export function angleDeg(a: P2, b: P2, c: P2, ar: number, fw: number, fh: number): number {
  const ax = ((a.x - b.x) * ar) / fw,
    ay = (a.y - b.y) / fh;
  const cx = ((c.x - b.x) * ar) / fw,
    cy = (c.y - b.y) / fh;
  const dot = ax * cx + ay * cy;
  const mag = Math.hypot(ax, ay) * Math.hypot(cx, cy);
  if (mag < 1e-6) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, dot / mag))) * 180) / Math.PI;
}

/** Angle of segment p1→p2 from the downward vertical, degrees.
 *  Positive = right of vertical. */
export function segAngleDeg(p1: P2, p2: P2, ar: number, fw: number, fh: number): number {
  const dx = ((p2.x - p1.x) * ar) / fw;
  const dy = (p2.y - p1.y) / fh;
  return (Math.atan2(dx, dy) * 180) / Math.PI;
}

/** Unsigned inclination of segment p1→p2 from horizontal, degrees.
 *  0° = horizontal; 90° = perfectly vertical. */
export function segInclineDeg(p1: P2, p2: P2, ar: number, fw: number, fh: number): number {
  const dx = ((p2.x - p1.x) * ar) / fw;
  const dy = (p2.y - p1.y) / fh;
  return (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
}

// ── Classic box filter & central-difference derivative (kept for utilities/tests) ─

export function smooth(arr: number[], w: number): number[] {
  const half = Math.floor(w / 2);
  return arr.map((_, i) => {
    let s = 0,
      n = 0;
    for (let k = i - half; k <= i + half; k++) {
      if (k >= 0 && k < arr.length) {
        s += arr[k];
        n++;
      }
    }
    return s / n;
  });
}

/** Central-difference derivative, then smooth. */
export function derivative(arr: number[], fps: number): number[] {
  const n = arr.length;
  if (n === 0) return [];
  if (n === 1) return [0];
  if (n === 2) {
    const slope = (arr[1] - arr[0]) * fps;
    return [slope, slope];
  }
  const d = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) d[i] = ((arr[i + 1] - arr[i - 1]) * fps) / 2;
  d[0] = d[1];
  d[n - 1] = d[n - 2];
  return smooth(d, 5);
}

// ── 1D Constant-Velocity Kalman Filter + RTS Smoother ─────────────────────────

/**
 * Replaces forward-fill null handling with a constant-velocity Kalman filter
 * and Rauch-Tung-Striebel (RTS) backward smoother.
 *
 * - Skips measurement update on `null` frames (coasts smoothly instead of freezing).
 * - Scales measurement variance inversely with `score²` when confidences are supplied.
 * - Backward RTS pass removes phase lag and interpolates leading/interior gaps cleanly.
 */
export function kalmanSmooth1D(
  raw: (number | null)[],
  fps: number,
  confidences?: (number | null)[],
  processNoise = 2500,
  baseMeasNoise = 1.0,
): number[] {
  const n = raw.length;
  if (n === 0) return [];

  const firstIdx = raw.findIndex((v) => v !== null && isFinite(v));
  if (firstIdx === -1) return new Array(n).fill(0);
  if (n === 1) return [raw[0] ?? 0];

  const dt = 1 / Math.max(1, fps);
  const dt2 = dt * dt;
  const dt3 = dt2 * dt;
  const dt4 = dt2 * dt2;

  // Continuous white-noise acceleration process covariance Q
  const q00 = processNoise * (dt4 / 4);
  const q01 = processNoise * (dt3 / 2);
  const q11 = processNoise * dt2;

  // Initial state estimate
  let x0 = raw[firstIdx]!;
  let x1 = 0;
  // Estimate initial velocity from first two valid points if available
  for (let i = firstIdx + 1; i < n; i++) {
    if (raw[i] !== null && isFinite(raw[i]!)) {
      x1 = (raw[i]! - x0) / ((i - firstIdx) * dt);
      break;
    }
  }
  // Project initial state back to frame 0
  x0 -= x1 * firstIdx * dt;

  let p00 = 1e4;
  let p01 = 0;
  let p11 = 1e4;

  const xPred0 = new Array<number>(n);
  const xPred1 = new Array<number>(n);
  const pPred00 = new Array<number>(n);
  const pPred01 = new Array<number>(n);
  const pPred11 = new Array<number>(n);

  const xUpd0 = new Array<number>(n);
  const xUpd1 = new Array<number>(n);
  const pUpd00 = new Array<number>(n);
  const pUpd01 = new Array<number>(n);
  const pUpd11 = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    // Predict
    const xp0 = i === 0 ? x0 : x0 + dt * x1;
    const xp1 = x1;
    const pp00 = i === 0 ? p00 : p00 + 2 * dt * p01 + dt2 * p11 + q00;
    const pp01 = i === 0 ? p01 : p01 + dt * p11 + q01;
    const pp11 = i === 0 ? p11 : p11 + q11;

    xPred0[i] = xp0;
    xPred1[i] = xp1;
    pPred00[i] = pp00;
    pPred01[i] = pp01;
    pPred11[i] = pp11;

    const z = raw[i];
    if (z !== null && isFinite(z)) {
      const score = confidences?.[i];
      const effScore =
        score !== null && score !== undefined && isFinite(score)
          ? Math.max(0.22, Math.min(1, score))
          : 1;
      const R = baseMeasNoise / (effScore * effScore);
      const S = pp00 + R;
      const k0 = pp00 / S;
      const k1 = pp01 / S;
      const innov = z - xp0;

      x0 = xp0 + k0 * innov;
      x1 = xp1 + k1 * innov;
      p00 = (1 - k0) * pp00;
      p01 = (1 - k0) * pp01;
      p11 = pp11 - k1 * pp01;
    } else {
      x0 = xp0;
      x1 = xp1;
      p00 = pp00;
      p01 = pp01;
      p11 = pp11;
    }

    xUpd0[i] = x0;
    xUpd1[i] = x1;
    pUpd00[i] = p00;
    pUpd01[i] = p01;
    pUpd11[i] = p11;
  }

  // Backward RTS smoother
  const xs0 = new Array<number>(n);
  const xs1 = new Array<number>(n);
  xs0[n - 1] = xUpd0[n - 1];
  xs1[n - 1] = xUpd1[n - 1];

  for (let i = n - 2; i >= 0; i--) {
    // G = P_upd[i] * F^T * inv(P_pred[i+1])
    const a00 = pUpd00[i] + dt * pUpd01[i];
    const a01 = pUpd01[i];
    const a10 = pUpd01[i] + dt * pUpd11[i];
    const a11 = pUpd11[i];

    const b00 = pPred00[i + 1];
    const b01 = pPred01[i + 1];
    const b11 = pPred11[i + 1];
    const det = b00 * b11 - b01 * b01;

    if (Math.abs(det) < 1e-12) {
      xs0[i] = xUpd0[i];
      xs1[i] = xUpd1[i];
      continue;
    }
    const invDet = 1 / det;
    const inv00 = b11 * invDet;
    const inv01 = -b01 * invDet;
    const inv11 = b00 * invDet;

    const g00 = a00 * inv00 + a01 * inv01;
    const g01 = a00 * inv01 + a01 * inv11;
    const g10 = a10 * inv00 + a11 * inv01;
    const g11 = a10 * inv01 + a11 * inv11;

    const d0 = xs0[i + 1] - xPred0[i + 1];
    const d1 = xs1[i + 1] - xPred1[i + 1];

    xs0[i] = xUpd0[i] + g00 * d0 + g01 * d1;
    xs1[i] = xUpd1[i] + g10 * d0 + g11 * d1;
  }

  return xs0;
}

// ── FPS-Adaptive Savitzky-Golay Filter ────────────────────────────────────────

/** Choose an odd Savitzky-Golay window width scaled to video frame rate. */
export function sgWindowForFps(fps: number, spanSec = 0.14): number {
  const clamped = Math.max(5, Math.min(21, Math.round(Math.max(1, fps) * spanSec)));
  return clamped % 2 === 1 ? clamped : clamped + 1;
}

/**
 * Local polynomial Savitzky-Golay filter supporting smoothing (derivOrder = 0),
 * 1st derivative (derivOrder = 1), and 2nd derivative (derivOrder = 2),
 * using shifted boundary windows to avoid edge distortion.
 */
export function savitzkyGolay(
  arr: number[],
  windowSize: number,
  polyOrder = 3,
  derivOrder = 0,
  dt = 1,
): number[] {
  const n = arr.length;
  if (n === 0) return [];
  if (n === 1) return derivOrder === 0 ? [arr[0]] : [0];
  if (n < 3) {
    if (derivOrder === 0) return arr.slice();
    if (derivOrder === 1) {
      const slope = (arr[1] - arr[0]) / dt;
      return [slope, slope];
    }
    return new Array(n).fill(0);
  }

  let w = Math.min(windowSize % 2 === 1 ? windowSize : windowSize + 1, n);
  if (w % 2 === 0) w -= 1;
  if (w < 3) w = 3;
  const order = Math.min(polyOrder, w - 1);
  if (derivOrder > order) return new Array(n).fill(0);

  const half = Math.floor(w / 2);
  const m = order + 1;

  // Cache filter weights per evaluation offset u in [-half .. +half]
  // Relative to window center: xs = [-half, ..., +half]
  const xs = Array.from({ length: w }, (_, k) => k - half);
  // Build normal matrix (X^T X) once — identical for all offsets!
  const XtX: number[][] = Array.from({ length: m }, () => new Array(m).fill(0));
  for (let r = 0; r < m; r++) {
    for (let c = 0; c < m; c++) {
      let s = 0;
      for (let k = 0; k < w; k++) s += Math.pow(xs[k], r + c);
      XtX[r][c] = s;
    }
  }

  // Solve (X^T X)^-1 * e_j for each basis column j = 0..order to get (X^T X)^-1 X^T
  // Actually we just need row vector w(u) = phi_d(u)^T (X^T X)^-1 X^T, where
  // phi_d(u)_p = d^deriv/du^deriv (u^p).
  const weightsForOffset = (u: number): number[] => {
    const phi = new Array<number>(m).fill(0);
    for (let p = derivOrder; p < m; p++) {
      let coeff = 1;
      for (let d = 0; d < derivOrder; d++) coeff *= p - d;
      phi[p] = coeff * Math.pow(u, p - derivOrder);
    }
    const alpha = solveLinearSystem(XtX, phi);
    if (!alpha) return new Array(w).fill(0);
    const scale = 1 / Math.pow(dt, derivOrder);
    return xs.map((x) => {
      let val = 0;
      for (let p = 0; p < m; p++) val += alpha[p] * Math.pow(x, p);
      return val * scale;
    });
  };

  const centerWeights = weightsForOffset(0);
  const out = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    let winStart = i - half;
    let u = 0;
    if (winStart < 0) {
      u = i - half; // negative offset from window center
      winStart = 0;
    } else if (winStart + w > n) {
      winStart = n - w;
      u = i - (winStart + half); // positive offset from window center
    }
    const weights = u === 0 ? centerWeights : weightsForOffset(u);
    let sum = 0;
    for (let k = 0; k < w; k++) sum += weights[k] * arr[winStart + k];
    out[i] = sum;
  }

  return out;
}

/**
 * Build a complete joint angle time series (angle, angular velocity, angular acceleration)
 * using Kalman+RTS occlusion smoothing and FPS-adaptive Savitzky-Golay filtering.
 */
export function buildSeries(
  raw: (number | null)[],
  fps: number,
  confidences?: (number | null)[],
): JointTimeSeries {
  const frames = raw.map((_, i) => i);
  const hasValid = raw.some((v) => v !== null && isFinite(v));
  if (!hasValid) {
    const zeros = new Array<number>(raw.length).fill(0);
    return { frames, angle: zeros, velocity: zeros.slice(), accel: zeros.slice() };
  }

  const filled = kalmanSmooth1D(raw, fps, confidences);
  const dt = 1 / Math.max(1, fps);
  const w = sgWindowForFps(fps);
  const angle = savitzkyGolay(filled, w, 3, 0, dt);
  const velocity = savitzkyGolay(angle, w, 3, 1, dt);
  const accel = savitzkyGolay(angle, w, 3, 2, dt);
  return { frames, angle, velocity, accel };
}

// ── Sub-Frame Crossing (Catmull-Rom Cubic) ────────────────────────────────────

/**
 * Given a threshold crossing between `idx - 1` and `idx`, solve for the
 * sub-frame crossing index in `[idx - 1, idx]` using 4-point Catmull-Rom
 * cubic interpolation (with linear fallback near boundaries or nulls).
 */
export function findSubframeCrossing(
  ys: (number | null)[],
  idx: number,
  threshold: number,
): number {
  const y1 = ys[idx - 1];
  const y2 = ys[idx];
  if (y1 === null || y1 === undefined || y2 === null || y2 === undefined) {
    return idx;
  }
  const denom = y2 - y1;
  if (Math.abs(denom) < 1e-9) return idx - 0.5;

  const y0 = idx - 2 >= 0 ? ys[idx - 2] : null;
  const y3 = idx + 1 < ys.length ? ys[idx + 1] : null;

  if (y0 === null || y0 === undefined || y3 === null || y3 === undefined) {
    const u = Math.max(0, Math.min(1, (threshold - y1) / denom));
    return idx - 1 + u;
  }

  // Catmull-Rom cubic through (0, y1) and (1, y2) with neighbors y0, y3
  const evalCubic = (u: number) => {
    const u2 = u * u;
    const u3 = u2 * u;
    return (
      0.5 *
      (2 * y1 +
        (-y0 + y2) * u +
        (2 * y0 - 5 * y1 + 4 * y2 - y3) * u2 +
        (-y0 + 3 * y1 - 3 * y2 + y3) * u3)
    );
  };

  let lo = 0;
  let hi = 1;
  const fLo = evalCubic(lo) - threshold;
  const fHi = evalCubic(hi) - threshold;
  if (fLo * fHi > 0) {
    const u = Math.max(0, Math.min(1, (threshold - y1) / denom));
    return idx - 1 + u;
  }

  for (let iter = 0; iter < 20; iter++) {
    const mid = 0.5 * (lo + hi);
    const fMid = evalCubic(mid) - threshold;
    if (fLo * fMid <= 0) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return idx - 1 + 0.5 * (lo + hi);
}

// ── Segmental Center of Mass (de Leva / Dempster) ─────────────────────────────

/**
 * Compute whole-body Center of Mass in inference-frame pixels using de Leva (1996)
 * anthropometric segment mass fractions and proximal-to-distal CoM locations.
 * Automatically re-normalises across detected segments and falls back to hip midpoint.
 */
export function computeSegmentalCoM(
  kps: KeypointLike[],
  scoreMin = 0.35,
): P2 | null {
  const get = (idx: number): P2 | null => {
    const p = kps[idx];
    if (!p || p.score < scoreMin) return null;
    return { x: p.x, y: p.y };
  };
  const mid = (a: P2 | null, b: P2 | null): P2 | null =>
    a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
  const lerp = (a: P2, b: P2, t: number): P2 => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });

  const nose = get(0);
  const lEar = get(3),
    rEar = get(4);
  const lSho = get(5),
    rSho = get(6);
  const lElb = get(7),
    rElb = get(8);
  const lWri = get(9),
    rWri = get(10);
  const lHip = get(11),
    rHip = get(12);
  const lKne = get(13),
    rKne = get(14);
  const lAnk = get(15),
    rAnk = get(16);
  const lToe = get(17),
    lHeel = get(19);
  const rToe = get(20),
    rHeel = get(22);

  const shoMid = mid(lSho, rSho);
  const hipMid = mid(lHip, rHip);

  let wx = 0;
  let wy = 0;
  let wSum = 0;
  let segCount = 0;

  const addSeg = (pt: P2 | null, weight: number) => {
    if (!pt) return;
    wx += pt.x * weight;
    wy += pt.y * weight;
    wSum += weight;
    segCount++;
  };

  // Head & neck (de Leva ~6.94%)
  addSeg(mid(lEar, rEar) ?? nose, 0.0694);
  // Trunk: shoulder-mid → hip-mid, CoM at 44.86% from shoulders (~43.46%)
  if (shoMid && hipMid) addSeg(lerp(shoMid, hipMid, 0.4486), 0.4346);
  // Upper arms (~2.71% each, 57.72% from shoulder)
  if (lSho && lElb) addSeg(lerp(lSho, lElb, 0.5772), 0.0271);
  if (rSho && rElb) addSeg(lerp(rSho, rElb, 0.5772), 0.0271);
  // Forearms + hands (~2.23% each, 62% from elbow)
  if (lElb && lWri) addSeg(lerp(lElb, lWri, 0.62), 0.0223);
  if (rElb && rWri) addSeg(lerp(rElb, rWri, 0.62), 0.0223);
  // Thighs (~14.16% each, 40.95% from hip)
  if (lHip && lKne) addSeg(lerp(lHip, lKne, 0.4095), 0.1416);
  if (rHip && rKne) addSeg(lerp(rHip, rKne, 0.4095), 0.1416);
  // Shanks (~4.33% each, 44.59% from knee)
  if (lKne && lAnk) addSeg(lerp(lKne, lAnk, 0.4459), 0.0433);
  if (rKne && rAnk) addSeg(lerp(rKne, rAnk, 0.4459), 0.0433);
  // Feet (~1.37% each, 44.15% heel → toe)
  if (lHeel && lToe) addSeg(lerp(lHeel, lToe, 0.4415), 0.0137);
  if (rHeel && rToe) addSeg(lerp(rHeel, rToe, 0.4415), 0.0137);

  if (segCount >= 2 && wSum > 0) {
    return { x: wx / wSum, y: wy / wSum };
  }
  return hipMid;
}

// ── Multi-Point 2nd-Order Polynomial Lens & Tilt Calibration ──────────────────

/**
 * Fit a 1D running-plane axis (correcting camera tilt) and a 2nd-order polynomial
 * `m(u) = c0 + c1*u + c2*u²` (correcting radial lens distortion along the running line)
 * from 3+ digitized track markers with known real-world metre positions.
 */
export function fitPolynomialCalibration(
  markers: PolyCalibrationMarker[],
  aspectRatio: number,
): PolyCalibrationData | null {
  if (markers.length < 3) return null;

  const pts = markers.map((m) => ({
    x: m.x * aspectRatio,
    y: m.y,
    meters: m.meters,
  }));
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n;
  const my = pts.reduce((s, p) => s + p.y, 0) / n;

  // Principal axis via 2×2 covariance eigenvector
  let sxx = 0,
    sxy = 0,
    syy = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let ax = Math.cos(theta);
  let ay = Math.sin(theta);

  // Orient axis so u increases from first marker toward last marker
  const spanX = pts[n - 1].x - pts[0].x;
  const spanY = pts[n - 1].y - pts[0].y;
  if (spanX * ax + spanY * ay < 0) {
    ax = -ax;
    ay = -ay;
  }

  const us = pts.map((p) => (p.x - mx) * ax + (p.y - my) * ay);
  const ms = pts.map((p) => p.meters);

  // Build 3×3 normal equations for m(u) = c0 + c1*u + c2*u²
  let su0 = 0,
    su1 = 0,
    su2 = 0,
    su3 = 0,
    su4 = 0;
  let sm0 = 0,
    sm1 = 0,
    sm2 = 0;
  for (let i = 0; i < n; i++) {
    const u = us[i];
    const u2 = u * u;
    su0 += 1;
    su1 += u;
    su2 += u2;
    su3 += u2 * u;
    su4 += u2 * u2;
    sm0 += ms[i];
    sm1 += ms[i] * u;
    sm2 += ms[i] * u2;
  }

  const coeffs = solveLinearSystem(
    [
      [su0, su1, su2],
      [su1, su2, su3],
      [su2, su3, su4],
    ],
    [sm0, sm1, sm2],
  );
  if (!coeffs) return null;

  const meanM = sm0 / n;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const pred = coeffs[0] + coeffs[1] * us[i] + coeffs[2] * us[i] * us[i];
    ssRes += (ms[i] - pred) ** 2;
    ssTot += (ms[i] - meanM) ** 2;
  }
  const rSquared = ssTot > 1e-12 ? Math.max(0, 1 - ssRes / ssTot) : 1;
  const tiltDeg = (Math.atan2(ay, ax) * 180) / Math.PI;

  return {
    origin: { x: mx, y: my },
    axis: { x: ax, y: ay },
    coeffs: [coeffs[0], coeffs[1], coeffs[2]],
    markers: markers.map((m) => ({ ...m })),
    rSquared,
    tiltDeg,
  };
}

/** Map a normalised video-frame point (0–1) to real-world metres along the calibrated running line. */
export function evalPolyMeters(
  ptNorm: P2,
  aspectRatio: number,
  poly: PolyCalibrationData,
): number {
  const u =
    (ptNorm.x * aspectRatio - poly.origin.x) * poly.axis.x +
    (ptNorm.y - poly.origin.y) * poly.axis.y;
  const [c0, c1, c2] = poly.coeffs;
  return c0 + c1 * u + c2 * u * u;
}

// ── CoM Horizontal Velocity Pipeline (sprint_timing_engr_spec.md) ─────────────

/**
 * Replace physically impossible backward CoM steps (`x[i] < x[i-1]`) with
 * linear interpolation across the bad segment. Operates on direction-normalized data.
 */
export function monotonicPrefilter(x: number[]): {
  cleaned: number[];
  nCorrected: number;
} {
  const cleaned = x.slice();
  let nCorrected = 0;

  for (let i = 1; i < cleaned.length; i++) {
    if (cleaned[i] < cleaned[i - 1]) {
      let j = i + 1;
      while (j < cleaned.length && cleaned[j] < cleaned[i - 1]) {
        j++;
      }
      if (j < cleaned.length) {
        const nBad = j - i + 1;
        for (let k = i; k < j; k++) {
          const alpha = (k - (i - 1)) / nBad;
          cleaned[k] = cleaned[i - 1] + alpha * (cleaned[j] - cleaned[i - 1]);
          nCorrected++;
        }
      } else {
        for (let k = i; k < cleaned.length; k++) {
          cleaned[k] = cleaned[i - 1];
          nCorrected++;
        }
      }
    }
  }
  return { cleaned, nCorrected };
}

/** Sub-frame linear interpolation for crossing time on monotonically increasing `x`. */
export function crossingTime(
  t: number[],
  x: number[],
  xLine: number,
): number | null {
  for (let i = 0; i < x.length - 1; i++) {
    if (x[i] < xLine && xLine <= x[i + 1]) {
      const frac = (xLine - x[i]) / (x[i + 1] - x[i]);
      return t[i] + frac * (t[i + 1] - t[i]);
    }
    if (x[i] === xLine) return t[i];
  }
  return null;
}

/** Sample-accurate trapezoidal integral ∫ y(t) dt. */
export function trapezoidalIntegral(y: number[], t: number[]): number {
  let sum = 0;
  for (let i = 1; i < Math.min(y.length, t.length); i++) {
    sum += 0.5 * (y[i] + y[i - 1]) * (t[i] - t[i - 1]);
  }
  return sum;
}

/**
 * Solve symmetric positive-definite pentadiagonal system A * x = rhs in O(m)
 * using LDL^T factorization where `d0` is main diagonal, `d1` first superdiagonal,
 * `d2` second superdiagonal.
 */
function solveSpdPentadiagonal(
  d0: number[],
  d1: number[],
  d2: number[],
  rhs: number[],
): number[] {
  const m = rhs.length;
  const diag = new Array<number>(m);
  const l1 = new Array<number>(m).fill(0);
  const l2 = new Array<number>(m).fill(0);

  for (let i = 0; i < m; i++) {
    let v = d0[i];
    if (i >= 1) v -= l1[i - 1] * l1[i - 1] * diag[i - 1];
    if (i >= 2) v -= l2[i - 2] * l2[i - 2] * diag[i - 2];
    diag[i] = Math.max(1e-15, v);

    if (i + 1 < m) {
      let s = d1[i];
      if (i >= 1) s -= l1[i - 1] * l2[i - 1] * diag[i - 1];
      l1[i] = s / diag[i];
    }
    if (i + 2 < m) {
      l2[i] = d2[i] / diag[i];
    }
  }

  // Forward substitution L * z = rhs
  const z = new Array<number>(m);
  for (let i = 0; i < m; i++) {
    let s = rhs[i];
    if (i >= 1) s -= l1[i - 1] * z[i - 1];
    if (i >= 2) s -= l2[i - 2] * z[i - 2];
    z[i] = s;
  }

  // Diagonal scaling + backward substitution L^T * x = D^-1 * z
  const x = new Array<number>(m);
  for (let i = m - 1; i >= 0; i--) {
    let s = z[i] / diag[i];
    if (i + 1 < m) s -= l1[i] * x[i + 1];
    if (i + 2 < m) s -= l2[i] * x[i + 2];
    x[i] = s;
  }
  return x;
}

/**
 * Reinsch natural cubic smoothing spline on (t, y) with discrepancy-principle
 * smoothing targeting `∑(g_i - y_i)² ≈ n * noiseStd²`, returning smoothed
 * position plus exact analytic 1st derivative (velocity) and 2nd derivative (accel).
 */
export function smoothingSpline1D(
  t: number[],
  y: number[],
  noiseStd = 0.015,
): { position: number[]; velocity: number[]; accel: number[] } {
  const n = Math.min(t.length, y.length);
  if (n === 0) return { position: [], velocity: [], accel: [] };
  if (n === 1) return { position: [y[0]], velocity: [0], accel: [0] };
  if (n < 4) {
    // Linear OLS fallback for tiny segments
    const meanT = t.slice(0, n).reduce((a, b) => a + b, 0) / n;
    const meanY = y.slice(0, n).reduce((a, b) => a + b, 0) / n;
    let num = 0,
      den = 0;
    for (let i = 0; i < n; i++) {
      num += (t[i] - meanT) * (y[i] - meanY);
      den += (t[i] - meanT) ** 2;
    }
    const slope = den > 1e-12 ? num / den : 0;
    const intercept = meanY - slope * meanT;
    return {
      position: t.slice(0, n).map((ti) => intercept + slope * ti),
      velocity: new Array(n).fill(slope),
      accel: new Array(n).fill(0),
    };
  }

  const h = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i++) h[i] = Math.max(1e-9, t[i + 1] - t[i]);

  const m = n - 2; // interior knots 1..n-2

  // Q^T entries per row j = 0..m-1: [qL, qC, qR] at columns [j, j+1, j+2]
  const qL = new Array<number>(m);
  const qC = new Array<number>(m);
  const qR = new Array<number>(m);
  const qty = new Array<number>(m);

  for (let j = 0; j < m; j++) {
    qL[j] = 1 / h[j];
    qR[j] = 1 / h[j + 1];
    qC[j] = -(qL[j] + qR[j]);
    qty[j] = qL[j] * y[j] + qC[j] * y[j + 1] + qR[j] * y[j + 2];
  }

  // Symmetric tridiagonal R
  const r0 = new Array<number>(m);
  const r1 = new Array<number>(m - 1);
  for (let j = 0; j < m; j++) {
    r0[j] = (h[j] + h[j + 1]) / 3;
    if (j + 1 < m) r1[j] = h[j + 1] / 6;
  }

  // Symmetric pentadiagonal Q^T Q
  const qtq0 = new Array<number>(m);
  const qtq1 = new Array<number>(Math.max(0, m - 1));
  const qtq2 = new Array<number>(Math.max(0, m - 2));
  for (let j = 0; j < m; j++) {
    qtq0[j] = qL[j] * qL[j] + qC[j] * qC[j] + qR[j] * qR[j];
    if (j + 1 < m) {
      qtq1[j] = qC[j] * qL[j + 1] + qR[j] * qC[j + 1];
    }
    if (j + 2 < m) {
      qtq2[j] = qR[j] * qL[j + 2];
    }
  }

  const evalForLambda = (lambda: number) => {
    const d0 = new Array<number>(m);
    const d1 = new Array<number>(Math.max(0, m - 1));
    const d2 = new Array<number>(Math.max(0, m - 2));
    for (let j = 0; j < m; j++) {
      d0[j] = r0[j] + lambda * qtq0[j];
      if (j + 1 < m) d1[j] = r1[j] + lambda * qtq1[j];
      if (j + 2 < m) d2[j] = lambda * qtq2[j];
    }
    const Mint = solveSpdPentadiagonal(d0, d1, d2, qty);
    // g = y - lambda * Q * Mint
    const g = y.slice(0, n);
    let rss = 0;
    for (let k = 0; k < n; k++) {
      let qm = 0;
      if (k < m) qm += qL[k] * Mint[k];
      if (k - 1 >= 0 && k - 1 < m) qm += qC[k - 1] * Mint[k - 1];
      if (k - 2 >= 0 && k - 2 < m) qm += qR[k - 2] * Mint[k - 2];
      const delta = lambda * qm;
      g[k] -= delta;
      rss += delta * delta;
    }
    return { Mint, g, rss };
  };

  // Discrepancy principle: match RSS ≈ n * noiseStd²
  const targetS = n * noiseStd * noiseStd;
  let chosen: { Mint: number[]; g: number[]; rss: number };

  if (targetS <= 1e-14) {
    chosen = evalForLambda(0);
  } else {
    // Check linear-fit residual (upper bound of RSS as λ → ∞)
    const meanT = t.slice(0, n).reduce((a, b) => a + b, 0) / n;
    const meanY = y.slice(0, n).reduce((a, b) => a + b, 0) / n;
    let num = 0,
      den = 0;
    for (let i = 0; i < n; i++) {
      num += (t[i] - meanT) * (y[i] - meanY);
      den += (t[i] - meanT) ** 2;
    }
    const slope = den > 1e-12 ? num / den : 0;
    const intercept = meanY - slope * meanT;
    let linRss = 0;
    for (let i = 0; i < n; i++) {
      linRss += (y[i] - (intercept + slope * t[i])) ** 2;
    }

    if (linRss <= targetS) {
      return {
        position: t.slice(0, n).map((ti) => intercept + slope * ti),
        velocity: new Array(n).fill(slope),
        accel: new Array(n).fill(0),
      };
    }

    // Binary search log10(lambda) in [-10, 6]
    let lo = -10;
    let hi = 6;
    chosen = evalForLambda(Math.pow(10, -4));
    for (let iter = 0; iter < 28; iter++) {
      const mid = 0.5 * (lo + hi);
      const res = evalForLambda(Math.pow(10, mid));
      chosen = res;
      if (res.rss < targetS) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
  }

  // Full second derivative vector M (natural boundary: M[0] = M[n-1] = 0)
  const M = [0, ...chosen.Mint, 0];
  const g = chosen.g;
  const velocity = new Array<number>(n);

  for (let i = 0; i < n - 1; i++) {
    velocity[i] =
      (g[i + 1] - g[i]) / h[i] - (h[i] / 6) * (2 * M[i] + M[i + 1]);
  }
  velocity[n - 1] =
    (g[n - 1] - g[n - 2]) / h[n - 2] +
    (h[n - 2] / 6) * (M[n - 2] + 2 * M[n - 1]);

  return { position: g, velocity, accel: M };
}

/** Validate velocity curve via displacement integral check (Section 6). */
export function validateVelocityCurve(
  tSprint: number[],
  vSprint: number[],
  D: number,
  tolerance = 0.02,
): VelocityValidationResult {
  const integratedDistance = trapezoidalIntegral(vSprint, tSprint);
  const errorPct = D > 1e-9 ? (Math.abs(integratedDistance - D) / D) * 100 : 0;
  const status: VelocityValidationResult['status'] =
    errorPct < 1
      ? 'excellent'
      : errorPct <= 3
        ? 'acceptable'
        : errorPct <= 8
          ? 'review'
          : 'reject';
  return {
    valid: errorPct < tolerance * 100,
    status,
    integratedDistance,
    knownDistance: D,
    errorPct,
  };
}

/**
 * Apply uniform velocity offset so ∫v(t)dt === D exactly (Section 7).
 * Call after `validateVelocityCurve`; do not apply when `errorPct > 8%`.
 */
export function applyDisplacementConstraint(
  tSprint: number[],
  vRaw: number[],
  D: number,
  tStart: number,
  tFinish: number,
): DisplacementConstraintResult {
  const T = tFinish - tStart;
  const dIntegrated = trapezoidalIntegral(vRaw, tSprint);
  const residual = D - dIntegrated;
  const vCorrection = T > 1e-9 ? residual / T : 0;
  const vCorrected = vRaw.map((v) => v + vCorrection);
  const dCheck = trapezoidalIntegral(vCorrected, tSprint);
  return { vCorrected, vCorrection, dIntegrated, dCheck };
}

// Sprinting biomechanical plausibility limits (Section 8)
export const MAX_SPRINT_VELOCITY = 13.0; // m/s
export const MIN_SPRINT_VELOCITY = 0.0; // m/s
export const MAX_SPRINT_ACCEL = 7.0; // m/s²
export const MAX_SPRINT_DECEL = -9.0; // m/s²

export function checkSprintPlausibility(t: number[], v: number[]): string[] {
  const n = Math.min(t.length, v.length);
  if (n < 2) return [];
  const flags: string[] = [];

  if (v.some((val) => val > MAX_SPRINT_VELOCITY)) {
    flags.push(`Velocity exceeds ${MAX_SPRINT_VELOCITY} m/s`);
  }
  if (v.some((val) => val < MIN_SPRINT_VELOCITY)) {
    flags.push('Negative velocity detected');
  }

  let maxA = -Infinity;
  let minA = Infinity;
  for (let i = 0; i < n; i++) {
    let a: number;
    if (i === 0) a = (v[1] - v[0]) / Math.max(1e-9, t[1] - t[0]);
    else if (i === n - 1)
      a = (v[n - 1] - v[n - 2]) / Math.max(1e-9, t[n - 1] - t[n - 2]);
    else a = (v[i + 1] - v[i - 1]) / Math.max(1e-9, t[i + 1] - t[i - 1]);
    if (a > maxA) maxA = a;
    if (a < minA) minA = a;
  }
  if (maxA > MAX_SPRINT_ACCEL) {
    flags.push(`Acceleration exceeds ${MAX_SPRINT_ACCEL} m/s²`);
  }
  if (minA < MAX_SPRINT_DECEL) {
    flags.push(`Deceleration exceeds ${Math.abs(MAX_SPRINT_DECEL)} m/s²`);
  }
  return flags;
}

/**
 * Full sprint timing & velocity pipeline (sprint_timing_engr_spec.md Section 9)
 * on direction-normalized horizontal CoM positions (metres).
 */
export function analyzeSprintSegment(
  t: number[],
  xNormalizedMeters: number[],
  xStartM: number,
  xFinishM: number,
  noiseStd = 0.015,
): SprintSegmentAnalysis | null {
  if (t.length < 4 || xNormalizedMeters.length !== t.length) return null;

  const { cleaned, nCorrected } = monotonicPrefilter(xNormalizedMeters);
  const startLine = Math.min(xStartM, xFinishM);
  const finishLine = Math.max(xStartM, xFinishM);
  const D = finishLine - startLine;
  if (D <= 1e-6) return null;

  const tStart = crossingTime(t, cleaned, startLine);
  const tFinish = crossingTime(t, cleaned, finishLine);
  if (tStart === null || tFinish === null || tFinish <= tStart) return null;

  const duration = tFinish - tStart;
  const vAvg = D / duration;

  // Build sprint segment [tStart .. interior frames .. tFinish]
  const tSprint: number[] = [tStart];
  const xSprint: number[] = [startLine];
  for (let i = 0; i < t.length; i++) {
    if (t[i] > tStart + 1e-6 && t[i] < tFinish - 1e-6) {
      tSprint.push(t[i]);
      xSprint.push(cleaned[i]);
    }
  }
  tSprint.push(tFinish);
  xSprint.push(finishLine);

  const spl = smoothingSpline1D(tSprint, xSprint, noiseStd);
  const vRaw = spl.velocity;
  const validation = validateVelocityCurve(tSprint, vRaw, D);

  let vCorrected = vRaw;
  let vCorrection = 0;
  if (validation.status !== 'reject') {
    const constrained = applyDisplacementConstraint(
      tSprint,
      vRaw,
      D,
      tStart,
      tFinish,
    );
    vCorrected = constrained.vCorrected;
    vCorrection = constrained.vCorrection;
  }

  const plausibilityFlags = checkSprintPlausibility(tSprint, vCorrected);

  return {
    tStart,
    tFinish,
    duration,
    distance: D,
    vAvg,
    tSprint,
    vRaw,
    vCorrected,
    aCorrected: spl.accel,
    vCorrection,
    nFramesCorrected: nCorrected,
    validation,
    plausibilityFlags,
  };
}

// ── Bilateral Asymmetry & Force-Velocity Profile ──────────────────────────────

/** Bilateral Asymmetry Index: |L - R| / (0.5 * (L + R)) * 100 (%). */
export function asymmetryIndex(
  left: number | null,
  right: number | null,
): number | null {
  if (left === null || right === null) return null;
  const mean = 0.5 * (Math.abs(left) + Math.abs(right));
  if (mean < 1e-6) return null;
  return (Math.abs(left - right) / mean) * 100;
}

/**
 * Video-derived horizontal Force-Velocity profile (Samozino & Morin framework).
 * Requires >= 4 accelerating step cycles (`vEnd > vStart`, `dt > 0`).
 */
export function computeForceVelocityProfile(
  steps: ForceVelocityStepInput[],
  massKg: number,
  heightM: number,
): ForceVelocityProfile | null {
  if (massKg <= 0 || heightM <= 0) return null;

  // Samozino et al. (2016) aerodynamic drag coefficient k = 0.5 * rho * Cd * Af
  const rho = 1.225;
  const cd = 0.9;
  const af = 0.2025 * Math.pow(heightM, 0.725) * Math.pow(massKg, 0.425) * 0.266;
  const kAero = 0.5 * rho * cd * af;

  const pts: { v: number; f: number }[] = [];
  for (const s of steps) {
    if (s.dt <= 0 || s.vAvg <= 0) continue;
    const aAvg = (s.vEnd - s.vStart) / s.dt;
    if (aAvg <= 0.05) continue; // acceleration steps only
    const fAero = kAero * s.vAvg * s.vAvg;
    const fH = massKg * aAvg + fAero;
    if (fH > 0) pts.push({ v: s.vAvg, f: fH });
  }

  if (pts.length < 4) return null;

  const n = pts.length;
  const meanV = pts.reduce((s, p) => s + p.v, 0) / n;
  const meanF = pts.reduce((s, p) => s + p.f, 0) / n;

  let cov = 0;
  let varV = 0;
  for (const p of pts) {
    cov += (p.v - meanV) * (p.f - meanF);
    varV += (p.v - meanV) ** 2;
  }
  if (varV < 1e-9) return null;

  const slope = cov / varV; // should be negative (F decreases as v increases)
  if (slope >= -1e-6) return null;

  const f0 = meanF - slope * meanV;
  const v0 = -f0 / slope;
  if (f0 <= 0 || v0 <= 0) return null;

  let ssTot = 0;
  let ssRes = 0;
  for (const p of pts) {
    const pred = f0 + slope * p.v;
    ssRes += (p.f - pred) ** 2;
    ssTot += (p.f - meanF) ** 2;
  }
  const rSquared = ssTot > 1e-9 ? Math.max(0, 1 - ssRes / ssTot) : 0;
  const pMax = (f0 * v0) / 4;

  return {
    f0,
    f0Rel: f0 / massKg,
    v0,
    pMax,
    pMaxRel: pMax / massKg,
    slope,
    slopeRel: slope / massKg,
    rSquared,
    nSteps: n,
  };
}


// ── Leg Crossover Repair, Sloped Ground-Line Fit & Sanity Validation ──────────

/**
 * Repair 1-frame left/right leg crossover swaps and isolated single-frame
 * outlier spikes on paired left/right landmark trajectories.
 */
export function repairLegCrossovers(
  leftPts: (P2 | null)[],
  rightPts: (P2 | null)[],
  maxJumpPx = 15,
): {
  left: (P2 | null)[];
  right: (P2 | null)[];
  swapsFixed: number;
  spikesFixed: number;
} {
  const n = Math.min(leftPts.length, rightPts.length);
  const left = leftPts.map((p) => (p ? { ...p } : null));
  const right = rightPts.map((p) => (p ? { ...p } : null));
  let swapsFixed = 0;
  let spikesFixed = 0;

  const dist = (a: P2, b: P2) => Math.hypot(a.x - b.x, a.y - b.y);

  // Pass 1: 1-frame left/right swap detection
  for (let i = 1; i < n - 1; i++) {
    const lPrev = left[i - 1],
      lCur = left[i],
      lNext = left[i + 1];
    const rPrev = right[i - 1],
      rCur = right[i],
      rNext = right[i + 1];
    if (!lPrev || !lCur || !lNext || !rPrev || !rCur || !rNext) continue;

    const predL = { x: 0.5 * (lPrev.x + lNext.x), y: 0.5 * (lPrev.y + lNext.y) };
    const predR = { x: 0.5 * (rPrev.x + rNext.x), y: 0.5 * (rPrev.y + rNext.y) };
    if (dist(predL, predR) <= maxJumpPx) continue;

    const costKeep = dist(lCur, predL) + dist(rCur, predR);
    const costSwap = dist(lCur, predR) + dist(rCur, predL);
    if (costSwap < 0.55 * costKeep) {
      left[i] = rCur;
      right[i] = lCur;
      swapsFixed++;
    }
  }

  // Pass 2: 1-frame isolated glitch despiker on each side
  const despike = (seq: (P2 | null)[]) => {
    for (let i = 1; i < n - 1; i++) {
      const prev = seq[i - 1],
        cur = seq[i],
        next = seq[i + 1];
      if (!prev || !cur || !next) continue;
      const mid = { x: 0.5 * (prev.x + next.x), y: 0.5 * (prev.y + next.y) };
      const span = dist(prev, next);
      const err = dist(cur, mid);
      if (err > Math.max(maxJumpPx, 2.2 * span)) {
        seq[i] = mid;
        spikesFixed++;
      }
    }
  };
  despike(left);
  despike(right);

  return { left, right, swapsFixed, spikesFixed };
}

/**
 * Fit a sloped ground-plane line `y_ground(x) = a + b * x` using 8-iteration
 * asymmetric-Huber IRLS biased toward the lower (larger-Y) stance floor envelope.
 * Falls back to a flat horizontal line (`b = 0`) when X spread < 20 px.
 */
export function fitSlopedGroundLine(
  points: P2[],
): { a: number; b: number; tiltDeg: number } | null {
  const n = points.length;
  if (n === 0) return null;

  let minX = Infinity,
    maxX = -Infinity;
  const ys: number[] = [];
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    ys.push(p.y);
  }

  // A slope is only identifiable when ground points span >= 3 distinct x-clusters;
  // with 2 clusters any line fits both exactly (degenerate) and can tilt through
  // airborne points, so fall back to a flat floor.
  const xBins = new Set<number>();
  for (const p of points) xBins.add(Math.floor(p.x / 20));

  if (maxX - minX < 20 || n < 3 || xBins.size < 3) {
    ys.sort((a, b) => a - b);
    const idx = Math.min(ys.length - 1, Math.floor(0.95 * (ys.length - 1)));
    return { a: ys[idx], b: 0, tiltDeg: 0 };
  }

  const w = new Array<number>(n).fill(1);
  let a = 0;
  let b = 0;

  for (let iter = 0; iter < 8; iter++) {
    let sw = 0,
      swx = 0,
      swy = 0,
      swxx = 0,
      swxy = 0;
    for (let i = 0; i < n; i++) {
      const wi = w[i];
      const xi = points[i].x;
      const yi = points[i].y;
      sw += wi;
      swx += wi * xi;
      swy += wi * yi;
      swxx += wi * xi * xi;
      swxy += wi * xi * yi;
    }
    const det = sw * swxx - swx * swx;
    if (Math.abs(det) < 1e-9) break;
    a = (swxx * swy - swx * swxy) / det;
    b = (sw * swxy - swx * swy) / det;

    // Asymmetric Huber weights: strongly downweight airborne points (y << y_ground)
    for (let i = 0; i < n; i++) {
      const resid = points[i].y - (a + b * points[i].x);
      if (resid < -3.0) {
        w[i] = 0.15 / (1.0 + Math.abs(resid));
      } else {
        w[i] = 1.0 / (1.0 + Math.abs(resid) / 3.0);
      }
    }
  }

  return { a, b, tiltDeg: (Math.atan(b) * 180) / Math.PI };
}

export type SanitySeverity = 'info' | 'warning' | 'error';

export type SanityMetricKey =
  | 'gct'
  | 'flight'
  | 'swing'
  | 'dutyFactor'
  | 'stepLength'
  | 'strideLength'
  | 'stepFrequency'
  | 'contactLength'
  | 'comDistance'
  | 'speed'
  | 'crosscheck'
  | 'sequence'
  | 'fps';

export interface SanityWarning {
  id: string;
  severity: SanitySeverity;
  metric: SanityMetricKey;
  message: string;
  stepIndex?: number;
}

/** Published sprint biomechanics plausibility bounds (youth/amateur → elite WR). */
export const METRIC_NORMS = {
  GCT_MIN: 0.075, // s (WR ~80 ms)
  GCT_MAX: 0.35, // s (early block/acceleration)
  FLIGHT_MAX: 0.22, // s (aerial no-contact phase)
  SWING_MIN: 0.25, // s (single-leg off-ground recovery floor)
  SWING_MAX: 0.55, // s (upper bound for sprint swing recovery)
  DUTY_MIN: 0.14, // stride duty factor GCT / (GCT + Swing)
  DUTY_MAX: 0.45, // early acceleration upper bound
  STEP_LEN_MIN: 0.5, // m
  STEP_LEN_MAX: 2.85, // m (Bolt WR max ~2.70 m)
  STRIDE_LEN_MIN: 1.2, // m
  STRIDE_LEN_MAX: 5.5, // m
  STEP_FREQ_MIN: 2.5, // Hz
  STEP_FREQ_MAX: 5.8, // Hz
  CONTACT_LEN_MIN: 0.35, // m
  CONTACT_LEN_MAX: 1.5, // m
  COM_DIST_MIN: -0.35, // m
  COM_DIST_MAX: 0.65, // m
  SPEED_MAX: 13.0, // m/s (Bolt WR 12.42 m/s)
} as const;

export interface SanityContactLike {
  foot: 'left' | 'right';
  contactFrame: number;
  liftFrame: number;
  contactTime: number;
  /** Aerial no-contact flight time produced by this step (TO_i -> TD_{i+1}). */
  flightTime?: number | null;
  /** Legacy preceding aerial flight time (TO_{i-1} -> TD_i). */
  flightTimeBefore?: number;
  /** Full step cycle duration (TD_i -> TD_{i+1} = GCT + Flight). */
  stepTime?: number | null;
  /** Single-leg off-ground swing time (TO_i -> next same-foot TD). */
  swingTime?: number | null;
  /** Full single-leg stride duration (TD_i -> next same-foot TD = GCT + Swing). */
  strideTime?: number | null;
  /** Formal gait stride duty factor: GCT / (GCT + Swing). */
  dutyFactor?: number | null;
  /** Step stance share: GCT / (GCT + Flight). */
  stanceRatio?: number | null;
  stepVelocity?: number | null;
  stepLength: number | null;
  strideLength?: number | null;
  stepFrequency: number | null;
  contactLength?: number | null;
  comDistance: number | null;
  truncated?: boolean;
  missedContralateral?: boolean;
}

/**
 * Validate per-step and aggregate sprint biomechanics metrics against published
 * physiological norms and cross-check `Step Length × Step Frequency ≈ v_CoM`.
 */
export function validateSprintMetrics(input: {
  contacts: SanityContactLike[];
  comSpeed: number[];
  fps: number;
  calibrated: boolean;
}): SanityWarning[] {
  const { contacts, comSpeed, fps, calibrated } = input;
  const warnings: SanityWarning[] = [];

  for (let i = 0; i < contacts.length; i++) {
    const c = contacts[i];
    const stepNum = i + 1;

    // Alternating foot sequence check
    if (i > 0 && contacts[i - 1].foot === c.foot) {
      warnings.push({
        id: `seq-${i}`,
        severity: 'warning',
        metric: 'sequence',
        stepIndex: i,
        message: `Step #${stepNum}: consecutive ${c.foot} foot contact — possible missed opposite-foot step between frames ${contacts[i - 1].liftFrame} and ${c.contactFrame}`,
      });
    }

    // GCT check (skip clip-edge truncated steps)
    if (!c.truncated) {
      if (c.contactTime < METRIC_NORMS.GCT_MIN) {
        warnings.push({
          id: `gct-low-${i}`,
          severity: 'warning',
          metric: 'gct',
          stepIndex: i,
          message: `Step #${stepNum}: GCT ${(c.contactTime * 1000).toFixed(0)} ms is below sprint norm (${METRIC_NORMS.GCT_MIN * 1000}–${METRIC_NORMS.GCT_MAX * 1000} ms) — check clipped detection or FPS`,
        });
      } else if (c.contactTime > METRIC_NORMS.GCT_MAX) {
        warnings.push({
          id: `gct-high-${i}`,
          severity: 'warning',
          metric: 'gct',
          stepIndex: i,
          message: `Step #${stepNum}: GCT ${(c.contactTime * 1000).toFixed(0)} ms exceeds sprint norm (${METRIC_NORMS.GCT_MIN * 1000}–${METRIC_NORMS.GCT_MAX * 1000} ms)`,
        });
      }
    }

    // Aerial flight time check (prefer step-owned flightTime, fallback to legacy flightTimeBefore)
    const ft = c.flightTime ?? c.flightTimeBefore ?? 0;
    if (ft > METRIC_NORMS.FLIGHT_MAX) {
      warnings.push({
        id: `flight-high-${i}`,
        severity: 'warning',
        metric: 'flight',
        stepIndex: i,
        message: `Step #${stepNum}: aerial flight time ${(ft * 1000).toFixed(0)} ms exceeds ${METRIC_NORMS.FLIGHT_MAX * 1000} ms — possible missed opposite-foot contact`,
      });
    }

    // Single-leg swing time check (skip clip-edge truncated contacts)
    if (!c.truncated && c.swingTime != null) {
      if (c.swingTime < METRIC_NORMS.SWING_MIN) {
        warnings.push({
          id: `swing-low-${i}`,
          severity: 'warning',
          metric: 'swing',
          stepIndex: i,
          message: `Step #${stepNum}: swing time ${(c.swingTime * 1000).toFixed(0)} ms is below sprint norm (${METRIC_NORMS.SWING_MIN * 1000}–${METRIC_NORMS.SWING_MAX * 1000} ms) — check split or false contact`,
        });
      } else if (c.swingTime > METRIC_NORMS.SWING_MAX) {
        warnings.push({
          id: `swing-high-${i}`,
          severity: 'warning',
          metric: 'swing',
          stepIndex: i,
          message: `Step #${stepNum}: swing time ${(c.swingTime * 1000).toFixed(0)} ms exceeds sprint norm (${METRIC_NORMS.SWING_MIN * 1000}–${METRIC_NORMS.SWING_MAX * 1000} ms) — check missed same-foot contact`,
        });
      }
    }

    // Stride duty factor check: GCT / (GCT + Swing)
    if (!c.truncated && c.dutyFactor != null) {
      if (
        c.dutyFactor < METRIC_NORMS.DUTY_MIN ||
        c.dutyFactor > METRIC_NORMS.DUTY_MAX
      ) {
        warnings.push({
          id: `duty-${i}`,
          severity: 'warning',
          metric: 'dutyFactor',
          stepIndex: i,
          message: `Step #${stepNum}: stride duty factor ${(c.dutyFactor * 100).toFixed(0)}% outside sprint norm (${Math.round(METRIC_NORMS.DUTY_MIN * 100)}–${Math.round(METRIC_NORMS.DUTY_MAX * 100)}%)`,
        });
      }
    }

    // Step frequency check
    if (c.stepFrequency !== null) {
      if (
        c.stepFrequency < METRIC_NORMS.STEP_FREQ_MIN ||
        c.stepFrequency > METRIC_NORMS.STEP_FREQ_MAX
      ) {
        warnings.push({
          id: `sf-${i}`,
          severity: 'warning',
          metric: 'stepFrequency',
          stepIndex: i,
          message: `Step #${stepNum}: step frequency ${c.stepFrequency.toFixed(2)} Hz outside sprint norm (${METRIC_NORMS.STEP_FREQ_MIN}–${METRIC_NORMS.STEP_FREQ_MAX} Hz) — check missed/split contact or FPS`,
        });
      }
    }

    if (calibrated) {
      if (c.stepLength !== null) {
        if (
          c.stepLength < METRIC_NORMS.STEP_LEN_MIN ||
          c.stepLength > METRIC_NORMS.STEP_LEN_MAX
        ) {
          const severe = c.stepLength > 3.5 || c.stepLength < 0.3;
          warnings.push({
            id: `sl-${i}`,
            severity: severe ? 'error' : 'warning',
            metric: 'stepLength',
            stepIndex: i,
            message: `Step #${stepNum}: step length ${c.stepLength.toFixed(2)} m outside sprint norm (${METRIC_NORMS.STEP_LEN_MIN}–${METRIC_NORMS.STEP_LEN_MAX} m) — verify calibration scale`,
          });
        }
      }
      if (c.strideLength != null) {
        if (
          c.strideLength < METRIC_NORMS.STRIDE_LEN_MIN ||
          c.strideLength > METRIC_NORMS.STRIDE_LEN_MAX
        ) {
          warnings.push({
            id: `stride-${i}`,
            severity: 'warning',
            metric: 'strideLength',
            stepIndex: i,
            message: `Step #${stepNum}: stride length ${c.strideLength.toFixed(2)} m outside sprint norm (${METRIC_NORMS.STRIDE_LEN_MIN}–${METRIC_NORMS.STRIDE_LEN_MAX} m)`,
          });
        }
      }
      if (c.contactLength != null && !c.truncated) {
        if (
          c.contactLength < METRIC_NORMS.CONTACT_LEN_MIN ||
          c.contactLength > METRIC_NORMS.CONTACT_LEN_MAX
        ) {
          warnings.push({
            id: `cl-${i}`,
            severity: 'warning',
            metric: 'contactLength',
            stepIndex: i,
            message: `Step #${stepNum}: contact length ${c.contactLength.toFixed(2)} m outside sprint norm (${METRIC_NORMS.CONTACT_LEN_MIN}–${METRIC_NORMS.CONTACT_LEN_MAX} m)`,
          });
        }
      }
      if (c.comDistance !== null) {
        if (
          c.comDistance < METRIC_NORMS.COM_DIST_MIN ||
          c.comDistance > METRIC_NORMS.COM_DIST_MAX
        ) {
          warnings.push({
            id: `comd-${i}`,
            severity: 'warning',
            metric: 'comDistance',
            stepIndex: i,
            message: `Step #${stepNum}: touchdown distance ${c.comDistance > 0 ? '+' : ''}${c.comDistance.toFixed(2)} m outside norm (${METRIC_NORMS.COM_DIST_MIN} to +${METRIC_NORMS.COM_DIST_MAX} m)`,
          });
        }
      }
    }
  }

  // Aggregate speed & SL × SF ≈ v_CoM physics cross-check
  if (calibrated && comSpeed.length > 0) {
    let peakSpeed = 0;
    for (const v of comSpeed) {
      if (v > peakSpeed) peakSpeed = v;
    }
    if (peakSpeed > METRIC_NORMS.SPEED_MAX) {
      warnings.push({
        id: 'speed-max',
        severity: 'error',
        metric: 'speed',
        message: `Peak CoM speed ${peakSpeed.toFixed(2)} m/s exceeds human world-record limit (${METRIC_NORMS.SPEED_MAX} m/s) — verify calibration scale and video FPS`,
      });
    }

    const validSteps = contacts.filter(
      (c) =>
        !c.missedContralateral &&
        c.stepLength !== null &&
        c.stepFrequency !== null &&
        c.stepLength > 0 &&
        c.stepFrequency > 0,
    );
    if (validSteps.length >= 2) {
      const meanSL =
        validSteps.reduce((s, c) => s + c.stepLength!, 0) / validSteps.length;
      const meanSF =
        validSteps.reduce((s, c) => s + c.stepFrequency!, 0) /
        validSteps.length;
      const vSteps = meanSL * meanSF;

      const f0 = Math.max(
        0,
        Math.min(comSpeed.length - 1, validSteps[0].contactFrame),
      );
      const f1 = Math.max(
        f0,
        Math.min(
          comSpeed.length - 1,
          validSteps[validSteps.length - 1].liftFrame,
        ),
      );
      let sumV = 0;
      let cntV = 0;
      for (let f = f0; f <= f1; f++) {
        sumV += comSpeed[f];
        cntV++;
      }
      const meanComV = cntV > 0 ? sumV / cntV : 0;
      if (meanComV > 1.0) {
        const relErr = Math.abs(vSteps - meanComV) / meanComV;
        if (relErr > 0.2) {
          warnings.push({
            id: 'sl-sf-crosscheck',
            severity: 'warning',
            metric: 'crosscheck',
            message: `Step velocity (SL × SF = ${vSteps.toFixed(2)} m/s) diverges from CoM speed (${meanComV.toFixed(2)} m/s) by ${(relErr * 100).toFixed(0)}% — check missed steps or calibration`,
          });
        }
      }
    }
  }

  // Low-FPS quantization advisory
  if (fps > 0 && fps < 50) {
    warnings.push({
      id: 'low-fps',
      severity: 'info',
      metric: 'fps',
      message: `${fps.toFixed(0)} fps video: ±${Math.round(500 / fps)} ms frame quantization on GCT/flight (≥120 fps recommended for precision timing)`,
    });
  }

  return warnings;
}

// ── Smart 2-Point Calibration, Perspective Homography & Athlete Height ───────

/**
 * Rigid anthropometric segment ratios to standing height
 * (Drillis & Contini 1966 / de Leva 1996 / COCO glenohumeral shoulder joint).
 */
export const ANTHRO_RATIOS = {
  /** Hip→Knee (0.245) + Knee→Ankle (0.246) = 0.491 × standing height. */
  LEG_TO_HEIGHT: 0.491,
  /** Thigh (0.245) + Shank (0.246) + Hip→Shoulder (0.280) = 0.771 × standing height. */
  LEG_TRUNK_TO_HEIGHT: 0.771,
} as const;

export interface PerspectiveCalibration {
  /** Track axis origin in aspect-corrected normalized coords (x * ar, y). */
  origin: P2;
  /** Unit vector along the running track, ALWAYS oriented left-to-right (axis.x >= 0). */
  axis: P2;
  /** Reference axis coordinate uRef where apparent scale ratio r(uRef) = 1. */
  uRef: number;
  /** Linear slope gamma in r(u) = 1 + gamma * (u - uRef) (units: 1 / norm-unit). */
  slope: number;
  /** Estimated relative depth/size change across the observed clip span (%). */
  depthChangePct: number;
  /** Goodness-of-fit R² of the linear 1/Z(u) regression (0–1). */
  rSquared: number;
  /** Number of pose samples used. */
  sampleCount: number;
  /** True when gradient is statistically meaningful and safe to apply. */
  significant: boolean;
  /** How the perspective ramp was derived. */
  source: 'pose-limbs';
}

export interface PoseGroundGuide {
  /** Line endpoints in normalized video coordinates (0–1) spanning the athlete's path. */
  startNorm: P2;
  endNorm: P2;
  /** Full-frame extended endpoints (x = 0 and x = 1) in normalized coords. */
  frameStartNorm: P2;
  frameEndNorm: P2;
  /** Track floor tilt angle in degrees (positive = slopes downward left→right). */
  tiltDeg: number;
  /** Number of foot contact candidates used. */
  sampleCount: number;
}

export interface PoseBodyScaleSummary {
  /** Median rigid lower-limb length (hip→knee + knee→ankle) in aspect-corrected norm units. */
  medianLegNorm: number;
  /** Median rigid leg+trunk length (thigh + shank + trunk) in aspect-corrected norm units, if trunk visible. */
  medianBodyNorm: number | null;
  /** Fitted linear perspective ramp along the track axis (if enough frames span horizontal motion). */
  perspective: PerspectiveCalibration | null;
  /** Number of high-confidence frames analysed. */
  sampleCount: number;
}

export interface HeightCrossCheck {
  /** Athlete height implied by the current calibration + pose limb scale (m). */
  inferredHeightM: number;
  /** User's entered true standing height (m). */
  enteredHeightM: number;
  /** Signed percentage difference: (inferred - entered) / entered * 100. */
  diffPct: number;
  /** 'good' (|diff| <= 6%), 'check' (6–12%), 'mismatch' (> 12%). */
  status: 'good' | 'check' | 'mismatch';
}

function medianSorted(values: number[]): number {
  if (values.length === 0) return 0;
  const s = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
}

function kpValid(kps: KeypointLike[] | undefined, idx: number, minScore: number): P2 | null {
  if (!kps) return null;
  const p = kps[idx];
  if (!p || !isFinite(p.x) || !isFinite(p.y) || p.score < minScore) return null;
  return { x: p.x, y: p.y };
}

/**
 * Fit the athlete's actual running ground line from pose foot keypoints
 * and return normalized (0–1) guide endpoints for calibration snapping.
 */
export function computePoseGroundGuide(
  frames: KeypointLike[][],
  frameWidth: number,
  frameHeight: number,
): PoseGroundGuide | null {
  if (frames.length < 2 || frameWidth <= 0 || frameHeight <= 0) return null;

  const lowestFoot = (kps: KeypointLike[], toe: number, sToe: number, heel: number, ank: number): P2 | null => {
    const pts = [
      kpValid(kps, toe, 0.35),
      kpValid(kps, sToe, 0.35),
      kpValid(kps, heel, 0.35),
    ].filter((p): p is P2 => p !== null);
    if (pts.length > 0) return pts.reduce((a, b) => (b.y > a.y ? b : a));
    return kpValid(kps, ank, 0.35);
  };

  const lSeq = frames.map((f) => lowestFoot(f, 17, 18, 19, 15));
  const rSeq = frames.map((f) => lowestFoot(f, 20, 21, 22, 16));

  const collectLowSpeed = (seq: (P2 | null)[]): { low: P2[]; all: P2[] } => {
    const low: P2[] = [];
    const all: P2[] = [];
    const speeds: number[] = [];
    const speedPerFrame: (number | null)[] = new Array(seq.length).fill(null);

    for (let i = 0; i < seq.length; i++) {
      const cur = seq[i];
      if (!cur) continue;
      all.push(cur);
      const prev = i > 0 ? seq[i - 1] : null;
      const next = i < seq.length - 1 ? seq[i + 1] : null;
      let sp: number | null = null;
      if (prev && next) sp = Math.hypot(next.x - prev.x, next.y - prev.y) / 2;
      else if (prev) sp = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      else if (next) sp = Math.hypot(next.x - cur.x, next.y - cur.y);
      if (sp !== null) {
        speedPerFrame[i] = sp;
        speeds.push(sp);
      }
    }

    const vMed = speeds.length > 0 ? medianSorted(speeds) : 0;
    const vThresh = Math.max(vMed * 0.65, 2.5);
    for (let i = 0; i < seq.length; i++) {
      const cur = seq[i];
      if (!cur) continue;
      const sp = speedPerFrame[i];
      if (sp === null || sp <= vThresh) low.push(cur);
    }
    return { low, all };
  };

  const l = collectLowSpeed(lSeq);
  const r = collectLowSpeed(rSeq);
  const lowCandidates = [...l.low, ...r.low];
  const allCandidates = [...l.all, ...r.all];
  const candidates = lowCandidates.length >= 6 ? lowCandidates : allCandidates;
  if (candidates.length < 3) return null;

  const line = fitSlopedGroundLine(candidates);
  if (!line) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of allCandidates) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
  }
  const x0 = Math.max(0, Math.min(1, minX / frameWidth));
  const x1 = Math.max(0, Math.min(1, maxX / frameWidth));

  const yAtNormX = (nx: number) => (line.a + line.b * (nx * frameWidth)) / frameHeight;

  return {
    startNorm: { x: x0, y: yAtNormX(x0) },
    endNorm: { x: x1, y: yAtNormX(x1) },
    frameStartNorm: { x: 0, y: yAtNormX(0) },
    frameEndNorm: { x: 1, y: yAtNormX(1) },
    tiltDeg: line.tiltDeg,
    sampleCount: candidates.length,
  };
}

/**
 * Measure rigid lower-limb (and trunk) bone lengths across pose frames in
 * aspect-corrected normalized units, and fit a Huber-IRLS linear perspective
 * ramp r(u) = 1 + slope * (u - uRef) along the running axis (always axis.x >= 0).
 */
export function analyzePoseBodyScale(
  frames: KeypointLike[][],
  frameWidth: number,
  frameHeight: number,
  aspectRatio: number,
  axisOverride?: { origin: P2; axis: P2 },
): PoseBodyScaleSummary | null {
  if (frames.length === 0 || frameWidth <= 0 || frameHeight <= 0 || aspectRatio <= 0) {
    return null;
  }

  // Determine track axis oriented left-to-right (axis.x >= 0)
  let origin: P2 = { x: 0, y: 0 };
  let axis: P2 = { x: 1, y: 0 };

  if (axisOverride) {
    const len = Math.hypot(axisOverride.axis.x, axisOverride.axis.y);
    if (len > 1e-9) {
      let ax = axisOverride.axis.x / len;
      let ay = axisOverride.axis.y / len;
      if (ax < 0) {
        ax = -ax;
        ay = -ay;
      }
      origin = { ...axisOverride.origin };
      axis = { x: ax, y: ay };
    }
  } else {
    const guide = computePoseGroundGuide(frames, frameWidth, frameHeight);
    if (guide) {
      const dx = (guide.frameEndNorm.x - guide.frameStartNorm.x) * aspectRatio;
      const dy = guide.frameEndNorm.y - guide.frameStartNorm.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-9) {
        let ax = dx / len;
        let ay = dy / len;
        if (ax < 0) {
          ax = -ax;
          ay = -ay;
        }
        origin = { x: guide.frameStartNorm.x * aspectRatio, y: guide.frameStartNorm.y };
        axis = { x: ax, y: ay };
      }
    }
  }

  const toAspect = (p: P2): P2 => ({
    x: (p.x / frameWidth) * aspectRatio,
    y: p.y / frameHeight,
  });

  const dist = (a: P2, b: P2) => Math.hypot(b.x - a.x, b.y - a.y);

  interface ScaleSample {
    u: number;
    leg: number;
    weight: number;
  }

  const samples: ScaleSample[] = [];
  const legValues: number[] = [];
  const bodyValues: number[] = [];

  for (const kps of frames) {
    const lHip = kpValid(kps, 11, 0.45);
    const lKne = kpValid(kps, 13, 0.45);
    const lAnk = kpValid(kps, 15, 0.45);
    const rHip = kpValid(kps, 12, 0.45);
    const rKne = kpValid(kps, 14, 0.45);
    const rAnk = kpValid(kps, 16, 0.45);

    const legs: { len: number; w: number }[] = [];

    const addLeg = (h: P2 | null, k: P2 | null, a: P2 | null, minSingle: boolean) => {
      if (!h || !k || !a) return;
      if (minSingle) {
        // Already checked >= 0.45; require higher confidence when only 1 leg visible
        const hIdx = h === lHip ? 11 : 12;
        const kIdx = k === lKne ? 13 : 14;
        const aIdx = a === lAnk ? 15 : 16;
        if (
          (kps[hIdx]?.score ?? 0) < 0.5 ||
          (kps[kIdx]?.score ?? 0) < 0.5 ||
          (kps[aIdx]?.score ?? 0) < 0.5
        ) {
          return;
        }
      }
      const ha = toAspect(h);
      const ka = toAspect(k);
      const aa = toAspect(a);
      const thigh = dist(ha, ka);
      const shank = dist(ka, aa);
      const total = thigh + shank;
      if (total < 0.03) return;
      const dxShank = Math.abs(aa.x - ka.x);
      const dyShank = Math.abs(aa.y - ka.y);
      const shankAngle = Math.atan2(dxShank, dyShank);
      const cosA = Math.cos(shankAngle);
      const w = 1 + 1.5 * cosA * cosA;
      legs.push({ len: total, w });
    };

    const hasLeft = !!(lHip && lKne && lAnk);
    const hasRight = !!(rHip && rKne && rAnk);
    addLeg(lHip, lKne, lAnk, hasLeft && !hasRight);
    addLeg(rHip, rKne, rAnk, hasRight && !hasLeft);

    if (legs.length === 0) continue;

    const legNorm = legs.reduce((s, x) => s + x.len, 0) / legs.length;
    const baseWeight = legs.reduce((s, x) => s + x.w, 0) / legs.length;

    const hipRefPx =
      lHip && rHip
        ? { x: 0.5 * (lHip.x + rHip.x), y: 0.5 * (lHip.y + rHip.y) }
        : (lHip ?? rHip)!;
    const hipA = toAspect(hipRefPx);
    const u = (hipA.x - origin.x) * axis.x + (hipA.y - origin.y) * axis.y;

    samples.push({ u, leg: legNorm, weight: baseWeight });
    legValues.push(legNorm);

    // Optional trunk length for tighter height estimation
    const lSho = kpValid(kps, 5, 0.45);
    const rSho = kpValid(kps, 6, 0.45);
    if ((lSho || rSho) && (lHip || rHip)) {
      const shoPx =
        lSho && rSho
          ? { x: 0.5 * (lSho.x + rSho.x), y: 0.5 * (lSho.y + rSho.y) }
          : (lSho ?? rSho)!;
      const trunkNorm = dist(hipA, toAspect(shoPx));
      if (trunkNorm > 0.02) {
        bodyValues.push(legNorm + trunkNorm);
      }
    }
  }

  if (samples.length < 3) return null;

  const medianLegNorm = medianSorted(legValues);
  const medianBodyNorm = bodyValues.length >= 3 ? medianSorted(bodyValues) : null;

  // Fit Huber-IRLS linear perspective ramp if enough samples span horizontal travel
  const us = samples.map((s) => s.u);
  const uMin = Math.min(...us);
  const uMax = Math.max(...us);
  const uSpan = uMax - uMin;

  let perspective: PerspectiveCalibration | null = null;

  if (samples.length >= 10 && uSpan >= 0.12 * aspectRatio) {
    const uRef = medianSorted(us);
    const n = samples.length;
    const robW = new Array<number>(n).fill(1);
    let a = medianLegNorm;
    let b = 0;

    for (let iter = 0; iter < 5; iter++) {
      let sw = 0,
        swx = 0,
        swy = 0,
        swxx = 0,
        swxy = 0;
      for (let i = 0; i < n; i++) {
        const wi = samples[i].weight * robW[i];
        const xi = samples[i].u - uRef;
        const yi = samples[i].leg;
        sw += wi;
        swx += wi * xi;
        swy += wi * yi;
        swxx += wi * xi * xi;
        swxy += wi * xi * yi;
      }
      const det = sw * swxx - swx * swx;
      if (Math.abs(det) < 1e-12) break;
      a = (swxx * swy - swx * swxy) / det;
      b = (sw * swxy - swx * swy) / det;

      const resids = samples.map((s) => Math.abs(s.leg - (a + b * (s.u - uRef))));
      const mad = Math.max(medianSorted(resids) * 1.4826, 0.005 * Math.max(a, 0.05));
      const delta = 1.345 * mad;
      for (let i = 0; i < n; i++) {
        const r = resids[i];
        robW[i] = r <= delta ? 1 : delta / r;
      }
    }

    if (a > 1e-4) {
      const slope = b / a;
      // Weighted R²
      let sw = 0,
        swy = 0;
      for (let i = 0; i < n; i++) {
        const wi = samples[i].weight * robW[i];
        sw += wi;
        swy += wi * samples[i].leg;
      }
      const yMean = sw > 0 ? swy / sw : a;
      let ssTot = 0,
        ssRes = 0;
      for (let i = 0; i < n; i++) {
        const wi = samples[i].weight * robW[i];
        const pred = a + b * (samples[i].u - uRef);
        ssRes += wi * (samples[i].leg - pred) ** 2;
        ssTot += wi * (samples[i].leg - yMean) ** 2;
      }
      const rSquared = ssTot > 1e-12 ? Math.max(0, 1 - ssRes / ssTot) : 0;

      const rAt = (uVal: number) => 1 + slope * (uVal - uRef);
      const rMinSpan = rAt(uMin);
      const rMaxSpan = rAt(uMax);
      const depthChangePct =
        rMinSpan > 0.1 ? Math.abs(rMaxSpan / rMinSpan - 1) * 100 : 0;

      // Safety guard across full visible frame [0, aspectRatio]
      const uFrame0 = (0 - origin.x) * axis.x + (0.5 - origin.y) * axis.y;
      const uFrame1 = (aspectRatio - origin.x) * axis.x + (0.5 - origin.y) * axis.y;
      const r0 = rAt(uFrame0);
      const r1 = rAt(uFrame1);
      const rSafe =
        r0 >= 0.45 && r0 <= 2.2 && r1 >= 0.45 && r1 <= 2.2 && rMinSpan > 0.35 && rMaxSpan > 0.35;

      perspective = {
        origin,
        axis,
        uRef,
        slope,
        depthChangePct,
        rSquared,
        sampleCount: samples.length,
        significant:
          samples.length >= 10 &&
          depthChangePct >= 2.5 &&
          rSquared >= 0.35 &&
          rSafe,
        source: 'pose-limbs',
      };
    }
  }

  return {
    medianLegNorm,
    medianBodyNorm,
    perspective,
    sampleCount: samples.length,
  };
}

/**
 * Map a normalized video-frame point (0–1) to real-world metres along a 2-point
 * calibrated track axis, with optional exact 1D projective yaw homography:
 *   s(u) = D * (u / L) * (r(u_B) / r(u))
 * Always oriented left-to-right (increasing with screen X) regardless of click order.
 */
export function evalTwoPointMeters(
  ptNorm: P2,
  aspectRatio: number,
  lineStart: P2,
  lineEnd: P2,
  realMeters: number,
  perspective?: PerspectiveCalibration | null,
): number {
  const aRaw: P2 = { x: lineStart.x * aspectRatio, y: lineStart.y };
  const bRaw: P2 = { x: lineEnd.x * aspectRatio, y: lineEnd.y };
  const A = bRaw.x >= aRaw.x ? aRaw : bRaw;
  const B = bRaw.x >= aRaw.x ? bRaw : aRaw;
  const P: P2 = { x: ptNorm.x * aspectRatio, y: ptNorm.y };

  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const L = Math.hypot(dx, dy);
  if (L <= 1e-9 || realMeters <= 0) return 0;

  const ex = dx / L;
  const ey = dy / L;
  const u = (P.x - A.x) * ex + (P.y - A.y) * ey;

  if (perspective?.significant) {
    const uP =
      (P.x - perspective.origin.x) * perspective.axis.x +
      (P.y - perspective.origin.y) * perspective.axis.y;
    const uB =
      (B.x - perspective.origin.x) * perspective.axis.x +
      (B.y - perspective.origin.y) * perspective.axis.y;
    const rP = 1 + perspective.slope * (uP - perspective.uRef);
    const rB = 1 + perspective.slope * (uB - perspective.uRef);
    if (rP > 0.35 && rB > 0.35) {
      return realMeters * (u / L) * (rB / rP);
    }
  }

  return realMeters * (u / L);
}

/**
 * Map a normalized video-frame point (0–1) to real-world metres along the track
 * when calibrated from a vertical reference (Athlete Height standing or pose mode).
 */
export function evalHeightModeMeters(
  ptNorm: P2,
  aspectRatio: number,
  refFootNorm: P2,
  pixelsPerMeter: number,
  trackTiltDeg = 0,
  perspective?: PerspectiveCalibration | null,
): number {
  if (pixelsPerMeter <= 1e-9) return 0;
  const rad = (trackTiltDeg * Math.PI) / 180;
  let ex = Math.cos(rad);
  let ey = Math.sin(rad);
  if (ex < 0) {
    ex = -ex;
    ey = -ey;
  }

  const P: P2 = { x: ptNorm.x * aspectRatio, y: ptNorm.y };
  const R: P2 = { x: refFootNorm.x * aspectRatio, y: refFootNorm.y };
  const u = (P.x - R.x) * ex + (P.y - R.y) * ey;

  if (perspective?.significant) {
    const uP =
      (P.x - perspective.origin.x) * perspective.axis.x +
      (P.y - perspective.origin.y) * perspective.axis.y;
    const uR =
      (R.x - perspective.origin.x) * perspective.axis.x +
      (R.y - perspective.origin.y) * perspective.axis.y;
    const rP = 1 + perspective.slope * (uP - perspective.uRef);
    const rR = 1 + perspective.slope * (uR - perspective.uRef);
    if (rP > 0.35 && rR > 0.35) {
      return (u / pixelsPerMeter) * (rR / rP);
    }
  }

  return u / pixelsPerMeter;
}

/**
 * Sanity-check a calibration's pixelsPerMeter against the athlete's known standing
 * height using rigid pose bone lengths.
 */
export function crossCheckCalibrationWithHeight(
  pixelsPerMeter: number,
  bodyScale: PoseBodyScaleSummary | null,
  athleteHeightM: number,
): HeightCrossCheck | null {
  if (!bodyScale || pixelsPerMeter <= 1e-9 || athleteHeightM <= 0.5 || athleteHeightM > 2.6) {
    return null;
  }
  const inferredHeightM =
    bodyScale.medianBodyNorm !== null
      ? bodyScale.medianBodyNorm / (pixelsPerMeter * ANTHRO_RATIOS.LEG_TRUNK_TO_HEIGHT)
      : bodyScale.medianLegNorm / (pixelsPerMeter * ANTHRO_RATIOS.LEG_TO_HEIGHT);

  const diffPct = ((inferredHeightM - athleteHeightM) / athleteHeightM) * 100;
  const absDiff = Math.abs(diffPct);
  const status: HeightCrossCheck['status'] =
    absDiff <= 6 ? 'good' : absDiff <= 12 ? 'check' : 'mismatch';

  return {
    inferredHeightM,
    enteredHeightM: athleteHeightM,
    diffPct,
    status,
  };
}

/**
 * Estimate pixelsPerMeter directly from the athlete's known standing height and
 * pose rigid limb scale (zero-cone fallback mode, ±3–5%).
 */
export function estimatePpmFromAthleteHeight(
  bodyScale: PoseBodyScaleSummary,
  athleteHeightM: number,
): number | null {
  if (athleteHeightM <= 0.5 || athleteHeightM > 2.6) return null;
  const ppm =
    bodyScale.medianBodyNorm !== null
      ? bodyScale.medianBodyNorm / (athleteHeightM * ANTHRO_RATIOS.LEG_TRUNK_TO_HEIGHT)
      : bodyScale.medianLegNorm / (athleteHeightM * ANTHRO_RATIOS.LEG_TO_HEIGHT);
  return ppm > 1e-6 ? ppm : null;
}

/**
 * Project a normalized (0–1) point perpendicularly onto the infinite line
 * passing through (lineA, lineB) in aspect-corrected coordinates.
 */
export function projectPointOntoSegmentLine(
  pt: P2,
  lineA: P2,
  lineB: P2,
  aspectRatio: number,
): P2 {
  const ar = aspectRatio > 0 ? aspectRatio : 1;
  const ax = lineA.x * ar;
  const ay = lineA.y;
  const bx = lineB.x * ar;
  const by = lineB.y;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) return { ...pt };

  const px = pt.x * ar;
  const py = pt.y;
  const t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  return {
    x: (ax + t * dx) / ar,
    y: ay + t * dy,
  };
}

// ── Cone + Athlete Height Precision-Weighted Fusion ──────────────────────────

export interface ScaleFusionResult {
  /** Final fused pixels-per-metre (or raw cone ppm if mismatch guard triggered). */
  fusedPpm: number;
  /** Multiplier applied to 2-point realMeters: conePpm / fusedPpm (1.0 when unadjusted). */
  distanceScaleFactor: number;
  /** Inverse-variance precision weight given to the 2-point cone measurement (0–1). */
  coneWeight: number;
  /** Inverse-variance precision weight given to athlete height (0–1). */
  heightWeight: number;
  /** Height-implied pixelsPerMeter from rigid pose bone lengths. */
  heightPpm: number;
  /** Signed difference: (heightPpm - conePpm) / conePpm * 100 (%). */
  diffPct: number;
  /** 'fused' when within 12% agreement; 'mismatch-held' if gross discrepancy prevents blending. */
  status: 'fused' | 'mismatch-held';
}

/**
 * Precision-weighted (inverse-variance) log-space fusion of a 2-point cone/track
 * calibration with the athlete's known standing height (measured in the athlete's
 * exact sagittal plane via rigid pose bone lengths).
 *
 * Refuses to blend if |diffPct| > 12% so gross distance typos or wrong-lane clicks
 * are flagged rather than silently averaged.
 */
export function fuseConesAndHeightCalibration(
  conePpm: number,
  realMeters: number,
  bodyScale: PoseBodyScaleSummary | null,
  athleteHeightM: number,
): ScaleFusionResult | null {
  if (!bodyScale || conePpm <= 1e-9 || realMeters <= 0) return null;
  const heightPpm = estimatePpmFromAthleteHeight(bodyScale, athleteHeightM);
  if (!heightPpm || heightPpm <= 1e-9) return null;

  const sigmaCone =
    realMeters >= 10 ? 0.015 : realMeters >= 5 ? 0.02 : 0.03;
  const sigmaHeight = bodyScale.medianBodyNorm !== null ? 0.038 : 0.048;

  const invVarC = 1 / (sigmaCone * sigmaCone);
  const invVarH = 1 / (sigmaHeight * sigmaHeight);
  const coneWeight = invVarC / (invVarC + invVarH);
  const heightWeight = 1 - coneWeight;

  const diffPct = ((heightPpm - conePpm) / conePpm) * 100;

  if (Math.abs(diffPct) > 12) {
    return {
      fusedPpm: conePpm,
      distanceScaleFactor: 1,
      coneWeight,
      heightWeight,
      heightPpm,
      diffPct,
      status: 'mismatch-held',
    };
  }

  const fusedPpm =
    Math.pow(conePpm, coneWeight) * Math.pow(heightPpm, heightWeight);
  const distanceScaleFactor = conePpm / fusedPpm;

  return {
    fusedPpm,
    distanceScaleFactor,
    coneWeight,
    heightWeight,
    heightPpm,
    diffPct,
    status: 'fused',
  };
}

// ── Static Start Distance Splits & Reaction-Time Timing ──────────────────────

export interface StaticSprintSplit {
  /** Split label, e.g. '5 m', '10 m', or 'Finish (10.0m)'. */
  label: string;
  /** Target distance past the start line (m). */
  distanceM: number;
  /** Sub-frame linear crossing index. */
  frameExact: number;
  /** Cumulative time from gun/start: (frameExact - startFrame) / fps + reactionTimeS (s). */
  cumulativeTimeS: number;
  /** Segment split time from previous split (s). First split includes reactionTimeS. */
  segmentTimeS: number;
  /** Average speed over this segment (m/s). */
  segmentSpeedMs: number;
  /** Cumulative mean race speed: distanceM / cumulativeTimeS (m/s). */
  meanRaceSpeedMs: number;
  /** True when this row corresponds to the user's Finish line marker. */
  isFinish?: boolean;
}

const STANDARD_SPLIT_TARGETS = [5, 10, 15, 20, 25, 30, 40, 50, 60] as const;

/**
 * Compute sub-frame static-start sprint splits (5 m, 10 m, ..., plus optional
 * Finish marker) anchored at `startFrame` with optional race reaction time offset.
 *
 * Reaction time shifts every cumulative split time, the initial segment split,
 * and cumulative mean race speed (`d / t`), while subsequent flying segment splits
 * (`Δt` between consecutive marks) remain invariant to RT.
 */
export function computeStaticSprintSplits(
  relDisp: number[],
  startFrame: number,
  fps: number,
  reactionTimeS: number,
  finishSplit?: { frameExact: number; distanceM: number } | null,
): StaticSprintSplit[] {
  const n = relDisp.length;
  if (n < 2 || fps <= 0 || startFrame < 0 || startFrame >= n - 1) return [];

  const rt = Math.max(0, reactionTimeS);
  const rawTargets: {
    label: string;
    distanceM: number;
    frameExact: number;
    isFinish?: boolean;
  }[] = [];

  for (const target of STANDARD_SPLIT_TARGETS) {
    for (let fi = startFrame + 1; fi < n; fi++) {
      const prev = relDisp[fi - 1];
      const curr = relDisp[fi];
      if (prev < target && curr >= target) {
        const denom = curr - prev;
        const frac = denom > 1e-9 ? (target - prev) / denom : 0;
        rawTargets.push({
          label: `${target} m`,
          distanceM: target,
          frameExact: fi - 1 + frac,
        });
        break;
      }
    }
  }

  if (
    finishSplit &&
    isFinite(finishSplit.distanceM) &&
    finishSplit.distanceM > 0.5 &&
    isFinite(finishSplit.frameExact) &&
    finishSplit.frameExact > startFrame
  ) {
    const filtered = rawTargets.filter(
      (t) => Math.abs(t.distanceM - finishSplit.distanceM) > 0.35,
    );
    filtered.push({
      label: `Finish (${finishSplit.distanceM.toFixed(1)}m)`,
      distanceM: finishSplit.distanceM,
      frameExact: finishSplit.frameExact,
      isFinish: true,
    });
    rawTargets.length = 0;
    rawTargets.push(...filtered);
  }

  rawTargets.sort((a, b) => a.distanceM - b.distanceM);

  const splits: StaticSprintSplit[] = [];
  for (let i = 0; i < rawTargets.length; i++) {
    const t = rawTargets[i];
    const cumulativeTimeS = (t.frameExact - startFrame) / fps + rt;
    const prev = i > 0 ? splits[i - 1] : null;
    const segmentTimeS = prev
      ? cumulativeTimeS - prev.cumulativeTimeS
      : cumulativeTimeS;
    const segmentDist = prev ? t.distanceM - prev.distanceM : t.distanceM;
    const segmentSpeedMs = segmentTimeS > 1e-6 ? segmentDist / segmentTimeS : 0;
    const meanRaceSpeedMs =
      cumulativeTimeS > 1e-6 ? t.distanceM / cumulativeTimeS : 0;

    splits.push({
      label: t.label,
      distanceM: t.distanceM,
      frameExact: t.frameExact,
      cumulativeTimeS,
      segmentTimeS,
      segmentSpeedMs,
      meanRaceSpeedMs,
      isFinish: t.isFinish,
    });
  }

  return splits;
}
