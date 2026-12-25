import { describe, it, expect } from 'vitest';
import {
  angleDeg,
  segAngleDeg,
  segInclineDeg,
  smooth,
  derivative,
  buildSeries,
  kalmanSmooth1D,
  sgWindowForFps,
  savitzkyGolay,
  findSubframeCrossing,
  computeSegmentalCoM,
  fitPolynomialCalibration,
  evalPolyMeters,
  monotonicPrefilter,
  smoothingSpline1D,
  validateVelocityCurve,
  applyDisplacementConstraint,
  checkSprintPlausibility,
  analyzeSprintSegment,
  asymmetryIndex,
  computeForceVelocityProfile,
  repairLegCrossovers,
  fitSlopedGroundLine,
  validateSprintMetrics,
  ANTHRO_RATIOS,
  computePoseGroundGuide,
  analyzePoseBodyScale,
  evalTwoPointMeters,
  evalHeightModeMeters,
  crossCheckCalibrationWithHeight,
  estimatePpmFromAthleteHeight,
  fuseConesAndHeightCalibration,
  computeStaticSprintSplits,
  projectPointOntoSegmentLine,
  type KeypointLike,
} from '../sprintMath';

// Helpers
const AR = 1, FW = 1, FH = 1; // unit calibration

describe('angleDeg', () => {
  it('returns 90° for a right angle', () => {
    // A=(0,1), B=(0,0), C=(1,0) — right angle at B
    const a = { x: 0, y: 1 }, b = { x: 0, y: 0 }, c = { x: 1, y: 0 };
    expect(angleDeg(a, b, c, AR, FW, FH)).toBeCloseTo(90, 1);
  });

  it('returns 180° for a straight line', () => {
    const a = { x: -1, y: 0 }, b = { x: 0, y: 0 }, c = { x: 1, y: 0 };
    expect(angleDeg(a, b, c, AR, FW, FH)).toBeCloseTo(180, 1);
  });

  it('returns 0° when two arms are coincident', () => {
    const b = { x: 0, y: 0 };
    expect(angleDeg(b, b, b, AR, FW, FH)).toBe(0);
  });

  it('is symmetric: A-B-C equals C-B-A', () => {
    const a = { x: 1, y: 2 }, b = { x: 3, y: 4 }, c = { x: 5, y: 2 };
    expect(angleDeg(a, b, c, AR, FW, FH)).toBeCloseTo(angleDeg(c, b, a, AR, FW, FH), 5);
  });
});

describe('segAngleDeg', () => {
  it('returns 0° for a perfectly vertical segment (top→bottom)', () => {
    // p1 directly above p2 → no horizontal offset → atan2(0, dy) = 0
    expect(segAngleDeg({ x: 0, y: 0 }, { x: 0, y: 1 }, AR, FW, FH)).toBeCloseTo(0, 5);
  });

  it('returns +90° for a segment pointing right', () => {
    expect(segAngleDeg({ x: 0, y: 0 }, { x: 1, y: 0 }, AR, FW, FH)).toBeCloseTo(90, 5);
  });

  it('returns -90° for a segment pointing left', () => {
    expect(segAngleDeg({ x: 1, y: 0 }, { x: 0, y: 0 }, AR, FW, FH)).toBeCloseTo(-90, 5);
  });
});

describe('segInclineDeg', () => {
  it('returns 90° for a perfectly vertical segment', () => {
    expect(segInclineDeg({ x: 0, y: 0 }, { x: 0, y: 1 }, AR, FW, FH)).toBeCloseTo(90, 5);
  });

  it('returns 0° for a horizontal segment', () => {
    expect(segInclineDeg({ x: 0, y: 0 }, { x: 1, y: 0 }, AR, FW, FH)).toBeCloseTo(0, 5);
  });

  it('returns 45° for a 45-degree segment', () => {
    expect(segInclineDeg({ x: 0, y: 0 }, { x: 1, y: 1 }, AR, FW, FH)).toBeCloseTo(45, 5);
  });

  it('is always non-negative (unsigned)', () => {
    const val = segInclineDeg({ x: 1, y: 0 }, { x: 0, y: 1 }, AR, FW, FH);
    expect(val).toBeGreaterThanOrEqual(0);
  });
});

describe('smooth', () => {
  it('returns same length array', () => {
    const arr = [1, 2, 3, 4, 5];
    expect(smooth(arr, 3).length).toBe(5);
  });

  it('window of 1 returns identity', () => {
    const arr = [1, 2, 3, 4, 5];
    expect(smooth(arr, 1)).toEqual(arr);
  });

  it('reduces high-frequency noise', () => {
    // Alternating signal: 0, 10, 0, 10, 0
    const noisy = [0, 10, 0, 10, 0];
    const s = smooth(noisy, 3);
    // Middle values should be closer to 5 than to 0 or 10
    expect(Math.abs(s[2] - 5)).toBeLessThan(5);
  });
});

describe('derivative', () => {
  it('returns same length array', () => {
    expect(derivative([1, 2, 3, 4, 5], 30).length).toBe(5);
  });

  it('handles empty, 1-element, and 2-element arrays without NaN', () => {
    expect(derivative([], 30)).toEqual([]);
    expect(derivative([42], 30)).toEqual([0]);
    expect(derivative([10, 12], 30)).toEqual([60, 60]);
  });

  it('approximates the rate of change of a linear signal', () => {
    // f(i) = i → derivative should be ~fps * 1/2 * 2 = fps... actually central diff:
    // d[i] = (arr[i+1] - arr[i-1]) * fps / 2 = 2 * fps / 2 = fps
    const fps = 30;
    const arr = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]; // slope = 1 per frame
    const d = derivative(arr, fps);
    // Interior points should be close to fps (30 deg/s if each step = 1°)
    expect(d[5]).toBeCloseTo(fps, 0);
  });
});

describe('buildSeries', () => {
  it('fills nulls and returns correct frame count', () => {
    const raw: (number | null)[] = [null, 10, null, 30, null];
    const series = buildSeries(raw, 30);
    expect(series.frames.length).toBe(5);
    expect(series.angle.length).toBe(5);
    expect(series.velocity.length).toBe(5);
    expect(series.accel.length).toBe(5);
  });

  it('frames are 0-indexed identity', () => {
    const series = buildSeries([1, 2, 3], 30);
    expect(series.frames).toEqual([0, 1, 2]);
  });

  it('handles all-null input without throwing', () => {
    const series = buildSeries([null, null, null, null], 30);
    expect(series.angle.every(v => v === 0)).toBe(true);
  });
});

describe('kalmanSmooth1D', () => {
  it('smoothly interpolates across occluded frames without freeze-snap', () => {
    // Linear ramp 0, 10, 20, ..., 100 with frames 4..6 occluded (null)
    const raw: (number | null)[] = Array.from({ length: 11 }, (_, i) =>
      i >= 4 && i <= 6 ? null : i * 10,
    );
    const smoothed = kalmanSmooth1D(raw, 30);
    // At frame 5, true value is 50 (forward-fill would have frozen at 30!)
    expect(smoothed[5]).toBeGreaterThan(45);
    expect(smoothed[5]).toBeLessThan(55);
  });

  it('returns all zeros for all-null input', () => {
    expect(kalmanSmooth1D([null, null, null], 30)).toEqual([0, 0, 0]);
  });
});

describe('savitzkyGolay & sgWindowForFps', () => {
  it('scales window width with fps and stays odd within [5, 21]', () => {
    expect(sgWindowForFps(30)).toBe(5);
    expect(sgWindowForFps(60)).toBe(9);
    expect(sgWindowForFps(120)).toBe(17);
    expect(sgWindowForFps(240)).toBe(21);
    expect(sgWindowForFps(60) % 2).toBe(1);
  });

  it('exactly recovers a quadratic polynomial and its 1st and 2nd derivatives', () => {
    const fps = 50;
    const dt = 1 / fps;
    // y(t) = 2 + 3*t + 4*t^2 -> y'(t) = 3 + 8*t, y''(t) = 8
    const ys = Array.from({ length: 25 }, (_, i) => {
      const t = i * dt;
      return 2 + 3 * t + 4 * t * t;
    });
    const sm = savitzkyGolay(ys, 7, 3, 0, dt);
    const d1 = savitzkyGolay(ys, 7, 3, 1, dt);
    const d2 = savitzkyGolay(ys, 7, 3, 2, dt);

    expect(sm[12]).toBeCloseTo(ys[12], 5);
    expect(d1[12]).toBeCloseTo(3 + 8 * (12 * dt), 4);
    expect(d2[12]).toBeCloseTo(8, 3);
  });
});

describe('findSubframeCrossing', () => {
  it('recovers sub-frame threshold crossing on a smooth sine wave', () => {
    // y(t) = sin(t * 0.2), crossing y = 0.5 at exact t = arcsin(0.5)/0.2 = 2.61799
    const ys = Array.from({ length: 15 }, (_, i) => Math.sin(i * 0.2));
    const exact = Math.asin(0.5) / 0.2;
    const crossing = findSubframeCrossing(ys, 3, 0.5);
    expect(Math.abs(crossing - exact)).toBeLessThan(0.02);
  });
});

describe('computeSegmentalCoM', () => {
  it('computes weighted centroid when full body keypoints are present', () => {
    const kps = Array.from({ length: 23 }, () => ({ x: 100, y: 200, score: 0.9 }));
    const com = computeSegmentalCoM(kps, 0.35);
    expect(com).not.toBeNull();
    expect(com!.x).toBeCloseTo(100, 5);
    expect(com!.y).toBeCloseTo(200, 5);
  });

  it('falls back to hip midpoint when only hips are visible', () => {
    const kps = Array.from({ length: 23 }, () => ({ x: 0, y: 0, score: 0.1 }));
    kps[11] = { x: 40, y: 80, score: 0.9 };
    kps[12] = { x: 60, y: 100, score: 0.9 };
    const com = computeSegmentalCoM(kps, 0.35);
    expect(com).toEqual({ x: 50, y: 90 });
  });
});

describe('fitPolynomialCalibration & evalPolyMeters', () => {
  it('fits a tilted running line with quadratic lens distortion to R² ≈ 1', () => {
    const ar = 16 / 9;
    // Generate 5 markers along a tilted line with slight barrel distortion: m(u) = 5 + 20*u + 2*u^2
    const tilt = (5 * Math.PI) / 180;
    const ax = Math.cos(tilt), ay = Math.sin(tilt);
    const us = [-0.4, -0.2, 0, 0.2, 0.4];
    const markers = us.map((u) => {
      const px = 0.5 * ar + u * ax;
      const py = 0.5 + u * ay;
      return { x: px / ar, y: py, meters: 5 + 20 * u + 2 * u * u };
    });
    const poly = fitPolynomialCalibration(markers, ar);
    expect(poly).not.toBeNull();
    expect(poly!.rSquared).toBeCloseTo(1, 5);
    expect(poly!.tiltDeg).toBeCloseTo(5, 2);

    // Check interpolation at u = 0.1
    const uTest = 0.1;
    const ptTest = { x: (0.5 * ar + uTest * ax) / ar, y: 0.5 + uTest * ay };
    expect(evalPolyMeters(ptTest, ar, poly!)).toBeCloseTo(5 + 20 * uTest + 2 * uTest * uTest, 4);
  });
});

describe('CoM velocity pipeline (monotonicPrefilter, smoothingSpline1D, constraint, plausibility)', () => {
  it('monotonicPrefilter removes backward jitter frames', () => {
    const { cleaned, nCorrected } = monotonicPrefilter([0, 1, 2, 1.5, 4, 5]);
    expect(nCorrected).toBe(1);
    expect(cleaned[3]).toBeCloseTo(3, 5);
    for (let i = 1; i < cleaned.length; i++) {
      expect(cleaned[i]).toBeGreaterThanOrEqual(cleaned[i - 1]);
    }
  });

  it('smoothingSpline1D recovers constant velocity accurately', () => {
    const fps = 60;
    const t = Array.from({ length: 60 }, (_, i) => i / fps);
    const y = t.map((ti) => 8.5 * ti); // 8.5 m/s
    const res = smoothingSpline1D(t, y, 0.015);
    expect(res.velocity[30]).toBeCloseTo(8.5, 4);
    expect(res.accel[30]).toBeCloseTo(0, 4);
  });

  it('applyDisplacementConstraint forces ∫v dt === D to < 1e-6', () => {
    const t = Array.from({ length: 21 }, (_, i) => i * 0.05); // 0..1.0 s
    const vRaw = t.map(() => 9.8); // integrates to 9.8 m
    const D = 10.0;
    const res = applyDisplacementConstraint(t, vRaw, D, 0, 1.0);
    expect(Math.abs(res.dCheck - D)).toBeLessThan(1e-6);
    expect(res.vCorrection).toBeCloseTo(0.2, 5);
  });

  it('validateVelocityCurve & checkSprintPlausibility classify and flag accurately', () => {
    const t = [0, 0.5, 1.0];
    expect(validateVelocityCurve(t, [10, 10, 10], 10).status).toBe('excellent');
    expect(validateVelocityCurve(t, [9, 9, 9], 10).status).toBe('reject');
    expect(checkSprintPlausibility(t, [8, 9, 9.5])).toEqual([]);
    expect(checkSprintPlausibility(t, [8, 15, 9]).length).toBeGreaterThan(0);
  });

  it('analyzeSprintSegment runs end-to-end and satisfies ∫v_corrected dt = D', () => {
    const fps = 60;
    const t = Array.from({ length: 120 }, (_, i) => i / fps);
    // Constant 9.0 m/s over 2s -> 18m total; fly zone 4m..14m (D = 10m)
    const x = t.map((ti) => 9.0 * ti);
    const res = analyzeSprintSegment(t, x, 4.0, 14.0, 0.01);
    expect(res).not.toBeNull();
    expect(res!.distance).toBeCloseTo(10.0, 5);
    expect(res!.vAvg).toBeCloseTo(9.0, 3);
    expect(res!.validation.status).toBe('excellent');
    expect(res!.plausibilityFlags).toEqual([]);
  });
});

describe('asymmetryIndex & computeForceVelocityProfile', () => {
  it('computes bilateral asymmetry percentage accurately', () => {
    expect(asymmetryIndex(100, 100)).toBeCloseTo(0, 5);
    expect(asymmetryIndex(110, 90)).toBeCloseTo(20, 5);
    expect(asymmetryIndex(null, 90)).toBeNull();
  });

  it('recovers F0, V0, and Pmax from a synthetic exponential acceleration sprint', () => {
    // v(t) = Vmax * (1 - exp(-t / tau)), a(t) = (Vmax / tau) * exp(-t / tau)
    const mass = 80;
    const height = 1.80;
    const vMax = 10.0;
    const tau = 1.2;
    const steps = Array.from({ length: 8 }, (_, k) => {
      const t0 = 0.2 + k * 0.25;
      const t1 = t0 + 0.25;
      const v0 = vMax * (1 - Math.exp(-t0 / tau));
      const v1 = vMax * (1 - Math.exp(-t1 / tau));
      return { vAvg: 0.5 * (v0 + v1), vStart: v0, vEnd: v1, dt: 0.25 };
    });
    const fv = computeForceVelocityProfile(steps, mass, height);
    expect(fv).not.toBeNull();
    expect(fv!.rSquared).toBeGreaterThan(0.95);
    expect(fv!.v0).toBeGreaterThan(9.5);
    expect(fv!.v0).toBeLessThan(12.0);
    expect(fv!.f0).toBeGreaterThan(550);
    expect(fv!.pMax).toBeCloseTo((fv!.f0 * fv!.v0) / 4, 2);
  });
});


describe('repairLegCrossovers', () => {
  it('repairs a 1-frame left/right leg swap and isolated glitch spike', () => {
    // Left foot planted near x=424, right foot moving near x=360..460
    const left = [
      { x: 424, y: 180 },
      { x: 424, y: 181 },
      { x: 370, y: 160 }, // swapped with right at frame 2!
      { x: 424, y: 182 },
      { x: 424, y: 181 },
    ];
    const right = [
      { x: 350, y: 162 },
      { x: 360, y: 161 },
      { x: 424, y: 181 }, // swapped with left at frame 2!
      { x: 380, y: 159 },
      { x: 390, y: 158 },
    ];
    const res = repairLegCrossovers(left, right);
    expect(res.swapsFixed).toBe(1);
    expect(res.left[2]!.x).toBeCloseTo(424, 1);
    expect(res.right[2]!.x).toBeCloseTo(370, 1);

    // Isolated 1-frame spike on left only
    const spiked = [
      { x: 100, y: 180 },
      { x: 102, y: 180 },
      { x: 200, y: 120 }, // 1-frame glitch
      { x: 106, y: 180 },
      { x: 108, y: 180 },
    ];
    const cleanRight = [
      { x: 200, y: 150 },
      { x: 202, y: 150 },
      { x: 204, y: 150 },
      { x: 206, y: 150 },
      { x: 208, y: 150 },
    ];
    const res2 = repairLegCrossovers(spiked, cleanRight);
    expect(res2.spikesFixed).toBe(1);
    expect(res2.left[2]!.x).toBeCloseTo(104, 1);
    expect(res2.left[2]!.y).toBeCloseTo(180, 1);
  });
});

describe('fitSlopedGroundLine', () => {
  it('fits a tilted ground floor accurately despite airborne swing outliers', () => {
    // True floor: y = 178 + 0.01 * x (~0.57 deg tilt)
    const pts = [];
    for (let x = 50; x <= 1200; x += 50) {
      pts.push({ x, y: 178 + 0.01 * x });
    }
    // Add airborne points 25-40px above the floor (smaller Y)
    for (let x = 100; x <= 1100; x += 200) {
      pts.push({ x, y: 178 + 0.01 * x - 35 });
    }
    const line = fitSlopedGroundLine(pts)!;
    expect(line).not.toBeNull();
    expect(line.a).toBeCloseTo(178, 0);
    expect(line.b).toBeCloseTo(0.01, 3);
    expect(line.tiltDeg).toBeCloseTo(0.57, 1);
  });
});

describe('validateSprintMetrics', () => {
  it('produces zero warnings for biomechanically valid sprint contacts at 120 fps', () => {
    const contacts = [
      { foot: 'left' as const, contactFrame: 10, liftFrame: 24, contactTime: 0.115, flightTimeBefore: 0, stepLength: null, strideLength: null, stepFrequency: null, contactLength: 0.95, comDistance: 0.28 },
      { foot: 'right' as const, contactFrame: 38, liftFrame: 51, contactTime: 0.108, flightTimeBefore: 0.117, stepLength: 2.05, strideLength: null, stepFrequency: 4.29, contactLength: 0.92, comDistance: 0.30 },
      { foot: 'left' as const, contactFrame: 66, liftFrame: 79, contactTime: 0.105, flightTimeBefore: 0.125, stepLength: 2.10, strideLength: 4.15, stepFrequency: 4.29, contactLength: 0.91, comDistance: 0.29 },
    ];
    const comSpeed = Array(90).fill(8.9); // SL * SF ≈ 2.075 * 4.29 = 8.90 m/s
    const warnings = validateSprintMetrics({ contacts, comSpeed, fps: 120, calibrated: true });
    expect(warnings).toHaveLength(0);
  });

  it('flags bad calibration (impossible speed & step length), missed steps, and low fps', () => {
    const contacts = [
      { foot: 'left' as const, contactFrame: 5, liftFrame: 10, contactTime: 0.16, flightTimeBefore: 0, stepLength: null, strideLength: null, stepFrequency: null, contactLength: 0.9, comDistance: 0.2 },
      { foot: 'left' as const, contactFrame: 22, liftFrame: 27, contactTime: 0.16, flightTimeBefore: 0.25, stepLength: 4.2, strideLength: 4.2, stepFrequency: 2.0, contactLength: 1.0, comDistance: 0.2 },
    ];
    const comSpeed = Array(40).fill(15.2); // exceeds 13 m/s WR
    const warnings = validateSprintMetrics({ contacts, comSpeed, fps: 30, calibrated: true });
    const metrics = warnings.map((w) => w.metric);
    expect(metrics).toContain('sequence');
    expect(metrics).toContain('flight');
    expect(metrics).toContain('stepLength');
    expect(metrics).toContain('stepFrequency');
    expect(metrics).toContain('speed');
    expect(metrics).toContain('fps');
  });

  it('flags out-of-range swingTime and stride dutyFactor while honoring step-owned flightTime', () => {
    const contacts = [
      {
        foot: 'left' as const,
        contactFrame: 10,
        liftFrame: 22,
        contactTime: 0.1,
        flightTime: 0.26, // exceeds 220 ms
        swingTime: 0.62, // exceeds 550 ms
        dutyFactor: 0.11, // below 14%
        stepLength: 2.1,
        stepFrequency: 4.5,
        contactLength: 0.9,
        comDistance: 0.25,
      },
      {
        foot: 'right' as const,
        contactFrame: 50,
        liftFrame: 62,
        contactTime: 0.1,
        flightTime: 0.12,
        swingTime: 0.20, // below 250 ms
        dutyFactor: 0.52, // above 45%
        stepLength: 2.1,
        stepFrequency: 4.5,
        contactLength: 0.9,
        comDistance: 0.25,
      },
    ];
    const warnings = validateSprintMetrics({
      contacts,
      comSpeed: Array(70).fill(9.45),
      fps: 120,
      calibrated: true,
    });
    const metrics = warnings.map((w) => w.metric);
    expect(metrics).toContain('flight');
    expect(metrics).toContain('swing');
    expect(metrics).toContain('dutyFactor');
  });
});

// ── Smart 2-Point, Perspective Homography & Athlete Height Calibration ────────

/** Helper to construct a 23-keypoint frame with specified joint positions. */
function makeFrame23(overrides: Record<number, { x: number; y: number; score?: number }>): KeypointLike[] {
  const kps: KeypointLike[] = Array.from({ length: 23 }, () => ({ x: 0, y: 0, score: 0 }));
  for (const [idxStr, val] of Object.entries(overrides)) {
    kps[Number(idxStr)] = { x: val.x, y: val.y, score: val.score ?? 0.95 };
  }
  return kps;
}

describe('evalTwoPointMeters', () => {
  it('maps parallel level track linearly and preserves left-to-right sign even if clicked RTL', () => {
    const ar = 16 / 9;
    const a = { x: 0.1, y: 0.8 };
    const b = { x: 0.9, y: 0.8 };
    const mid = { x: 0.5, y: 0.8 };

    expect(evalTwoPointMeters(a, ar, a, b, 10)).toBeCloseTo(0, 6);
    expect(evalTwoPointMeters(mid, ar, a, b, 10)).toBeCloseTo(5, 6);
    expect(evalTwoPointMeters(b, ar, a, b, 10)).toBeCloseTo(10, 6);

    // Clicking right-to-left (b → a) must still increase left-to-right
    expect(evalTwoPointMeters(a, ar, b, a, 10)).toBeCloseTo(0, 6);
    expect(evalTwoPointMeters(mid, ar, b, a, 10)).toBeCloseTo(5, 6);
    expect(evalTwoPointMeters(b, ar, b, a, 10)).toBeCloseTo(10, 6);
  });

  it('projects cleanly along a sloped 10° track axis', () => {
    const ar = 1.0;
    const tiltRad = (10 * Math.PI) / 180;
    const len = 0.6;
    const a = { x: 0.2, y: 0.7 };
    const b = { x: a.x + len * Math.cos(tiltRad), y: a.y + len * Math.sin(tiltRad) };
    const mid = { x: a.x + 0.5 * len * Math.cos(tiltRad), y: a.y + 0.5 * len * Math.sin(tiltRad) };

    expect(evalTwoPointMeters(mid, ar, a, b, 20)).toBeCloseTo(10, 6);
    expect(evalTwoPointMeters(b, ar, a, b, 20)).toBeCloseTo(20, 6);
  });

  it('recovers exact 5.000 m midpoint on a 20° yawed pinhole camera (0% error vs +12.5% naive linear)', () => {
    // Synthetic pinhole camera: f = 1000 px, 1920x1080 (ar = 16/9), yaw = 20°
    const fw = 1920;
    const fh = 1080;
    const ar = fw / fh;
    const fPx = 1000;
    const cx = fw / 2;
    const cy = fh / 2;
    const yaw = (20 * Math.PI) / 180;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const X0 = -5;
    const Z0 = 12;
    const H = 1.8;

    const project = (s: number, Y: number) => {
      const X = X0 + s * cosY;
      const Z = Z0 + s * sinY;
      return {
        x: (cx + (fPx * X) / Z) / fw,
        y: (cy - (fPx * Y) / Z) / fh,
      };
    };

    const p0 = project(0, 0);
    const p5 = project(5, 0);
    const p10 = project(10, 0);

    // Naive uniform 2-point is off by >12% at the 5 m midpoint
    const naiveMid = evalTwoPointMeters(p5, ar, p0, p10, 10, null);
    expect(Math.abs(naiveMid - 5)).toBeGreaterThan(0.5);

    // Build synthetic pose frames along 0..10 m with vertical rigid legs (height = 0.491 * H)
    const frames: KeypointLike[][] = [];
    for (let i = 0; i <= 20; i++) {
      const s = (i / 20) * 10;
      const ank = project(s, 0);
      const kne = project(s, 0.246 * H);
      const hip = project(s, 0.491 * H);
      const sho = project(s, 0.771 * H);
      frames.push(
        makeFrame23({
          5: { x: sho.x * fw, y: sho.y * fh },
          6: { x: sho.x * fw, y: sho.y * fh },
          11: { x: hip.x * fw, y: hip.y * fh },
          12: { x: hip.x * fw, y: hip.y * fh },
          13: { x: kne.x * fw, y: kne.y * fh },
          14: { x: kne.x * fw, y: kne.y * fh },
          15: { x: ank.x * fw, y: ank.y * fh },
          16: { x: ank.x * fw, y: ank.y * fh },
          17: { x: ank.x * fw, y: ank.y * fh },
          20: { x: ank.x * fw, y: ank.y * fh },
        }),
      );
    }

    const summary = analyzePoseBodyScale(frames, fw, fh, ar);
    expect(summary).not.toBeNull();
    expect(summary!.perspective).not.toBeNull();
    expect(summary!.perspective!.significant).toBe(true);
    expect(summary!.perspective!.rSquared).toBeGreaterThan(0.99);

    // Exact 1D projective homography recovers 5.000 m to sub-millimetre precision!
    const perspMid = evalTwoPointMeters(p5, ar, p0, p10, 10, summary!.perspective);
    expect(perspMid).toBeCloseTo(5.0, 2);
  });
});

describe('computePoseGroundGuide & analyzePoseBodyScale', () => {
  it('fits sloped foot-strike guide in normalized 0–1 space', () => {
    const fw = 1000;
    const fh = 500;
    const frames: KeypointLike[][] = [];
    for (let i = 0; i < 30; i++) {
      const x = 100 + i * 25;
      // Ground slopes downward at +0.05 px/px (~2.86°)
      const y = 380 + 0.05 * x;
      frames.push(
        makeFrame23({
          17: { x, y },
          20: { x, y },
        }),
      );
    }
    const guide = computePoseGroundGuide(frames, fw, fh);
    expect(guide).not.toBeNull();
    expect(guide!.tiltDeg).toBeCloseTo((Math.atan(0.05) * 180) / Math.PI, 1);
    expect(guide!.frameStartNorm.x).toBe(0);
    expect(guide!.frameEndNorm.x).toBe(1);
    expect(guide!.frameStartNorm.y).toBeCloseTo(380 / fh, 2);
    expect(guide!.frameEndNorm.y).toBeCloseTo((380 + 0.05 * fw) / fh, 2);
  });

  it('marks perspective NOT significant on a parallel camera with noise', () => {
    const fw = 1280;
    const fh = 720;
    const ar = fw / fh;
    const frames: KeypointLike[][] = [];
    for (let i = 0; i < 30; i++) {
      const x = 150 + i * 32;
      // Small deterministic jitter ±1.5 px on constant ~180 px leg
      const jitter = ((i % 3) - 1) * 1.5;
      frames.push(
        makeFrame23({
          11: { x, y: 400 },
          12: { x, y: 400 },
          13: { x, y: 490 + jitter },
          14: { x, y: 490 - jitter },
          15: { x, y: 580 + jitter },
          16: { x, y: 580 - jitter },
          17: { x, y: 590 },
          20: { x, y: 590 },
        }),
      );
    }
    const summary = analyzePoseBodyScale(frames, fw, fh, ar);
    expect(summary).not.toBeNull();
    expect(summary!.perspective?.significant ?? false).toBe(false);
  });
});

describe('evalHeightModeMeters', () => {
  it('projects along sloped ground axis and applies pose-limbs perspective scaling', () => {
    const ar = 16 / 9;
    const ppm = 0.4 / 1.8;
    const refFoot = { x: 0.2, y: 0.8 };
    const target = { x: 0.8, y: 0.8 };
    const uRef = refFoot.x * ar;
    const uTarget = target.x * ar;
    // Pose limbs appear 20% smaller at target (farther from camera)
    const persp = {
      origin: { x: 0, y: 0 },
      axis: { x: 1, y: 0 },
      uRef,
      slope: (0.8 - 1) / (uTarget - uRef),
      depthChangePct: 20,
      rSquared: 0.98,
      sampleCount: 30,
      significant: true,
      source: 'pose-limbs' as const,
    };

    const dLinear = evalHeightModeMeters(target, ar, refFoot, ppm, 0, null);
    const dPersp = evalHeightModeMeters(target, ar, refFoot, ppm, 0, persp);
    // Because target is 20% smaller (farther away), real distance is 1 / 0.8 = 1.25x larger
    expect(dPersp / dLinear).toBeCloseTo(1.25, 2);
  });
});

describe('crossCheckCalibrationWithHeight, estimatePpmFromAthleteHeight & projectPointOntoSegmentLine', () => {
  it('flags good match vs mismatch and recovers ppm from synthetic skeleton', () => {
    const trueHeightM = 1.8;
    const truePpm = 0.25; // norm units per metre
    const bodyScale = {
      medianLegNorm: trueHeightM * truePpm * ANTHRO_RATIOS.LEG_TO_HEIGHT,
      medianBodyNorm: trueHeightM * truePpm * ANTHRO_RATIOS.LEG_TRUNK_TO_HEIGHT,
      perspective: null,
      sampleCount: 25,
    };

    const estPpm = estimatePpmFromAthleteHeight(bodyScale, trueHeightM);
    expect(estPpm).toBeCloseTo(truePpm, 5);

    const good = crossCheckCalibrationWithHeight(truePpm * 1.02, bodyScale, trueHeightM);
    expect(good?.status).toBe('good');
    expect(good?.inferredHeightM).toBeCloseTo(trueHeightM / 1.02, 2);

    const bad = crossCheckCalibrationWithHeight(truePpm * 1.25, bodyScale, trueHeightM);
    expect(bad?.status).toBe('mismatch');
  });

  it('projects off-line point perpendicularly in aspect-corrected coordinates', () => {
    const ar = 16 / 9;
    const proj = projectPointOntoSegmentLine(
      { x: 0.5, y: 0.6 },
      { x: 0, y: 0.8 },
      { x: 1, y: 0.8 },
      ar,
    );
    expect(proj.x).toBeCloseTo(0.5, 6);
    expect(proj.y).toBeCloseTo(0.8, 6);
  });
});

describe('fuseConesAndHeightCalibration', () => {
  it('weights cones higher on long spans than short spans and gently corrects small parallax', () => {
    const trueHeightM = 1.8;
    const truePpm = 0.25;
    const bodyScale = {
      medianLegNorm: trueHeightM * truePpm * ANTHRO_RATIOS.LEG_TO_HEIGHT,
      medianBodyNorm: trueHeightM * truePpm * ANTHRO_RATIOS.LEG_TRUNK_TO_HEIGHT,
      perspective: null,
      sampleCount: 30,
    };

    // Suppose cones sat slightly closer on the near lane line (+6% higher ppm than true)
    const conePpm = truePpm * 1.06;
    const longSpan = fuseConesAndHeightCalibration(conePpm, 20, bodyScale, trueHeightM);
    const shortSpan = fuseConesAndHeightCalibration(conePpm, 3, bodyScale, trueHeightM);

    expect(longSpan).not.toBeNull();
    expect(shortSpan).not.toBeNull();
    expect(longSpan!.status).toBe('fused');
    expect(shortSpan!.status).toBe('fused');
    // Long span trusts cones much more (~86%) than short span (~62%)
    expect(longSpan!.coneWeight).toBeGreaterThan(0.82);
    expect(shortSpan!.coneWeight).toBeLessThan(0.68);
    // Both pull fusedPpm slightly back toward truePpm (below conePpm, above truePpm)
    expect(longSpan!.fusedPpm).toBeLessThan(conePpm);
    expect(longSpan!.fusedPpm).toBeGreaterThan(truePpm);
    expect(longSpan!.distanceScaleFactor).toBeGreaterThan(1);
  });

  it('holds back fusion when cones and height diverge by > 12% (gross error guard)', () => {
    const trueHeightM = 1.8;
    const truePpm = 0.25;
    const bodyScale = {
      medianLegNorm: trueHeightM * truePpm * ANTHRO_RATIOS.LEG_TO_HEIGHT,
      medianBodyNorm: trueHeightM * truePpm * ANTHRO_RATIOS.LEG_TRUNK_TO_HEIGHT,
      perspective: null,
      sampleCount: 30,
    };

    // User typed 10 m instead of 20 m -> 2x ppm error
    const bad = fuseConesAndHeightCalibration(truePpm * 2, 10, bodyScale, trueHeightM);
    expect(bad).not.toBeNull();
    expect(bad!.status).toBe('mismatch-held');
    expect(bad!.fusedPpm).toBeCloseTo(truePpm * 2, 6);
    expect(bad!.distanceScaleFactor).toBe(1);
  });
});

describe('computeStaticSprintSplits', () => {
  it('shifts cumulative times, 1st segment, and mean speed by RT while keeping flying segments invariant', () => {
    const fps = 100;
    // Constant 5 m/s for 3 s (0..15 m) starting at frame 10 -> 5 m at fr 110 (1.0 s), 10 m at fr 210 (2.0 s)
    const relDisp: number[] = [];
    for (let f = 0; f <= 310; f++) {
      relDisp.push(f < 10 ? 0 : ((f - 10) / fps) * 5);
    }

    const noRt = computeStaticSprintSplits(relDisp, 10, fps, 0);
    const withRt = computeStaticSprintSplits(relDisp, 10, fps, 0.15);

    expect(noRt.length).toBe(3); // 5 m, 10 m, 15 m
    expect(withRt.length).toBe(3);

    // 5 m split: 1.000 s (no RT) vs 1.150 s (with RT)
    expect(noRt[0].cumulativeTimeS).toBeCloseTo(1.0, 4);
    expect(withRt[0].cumulativeTimeS).toBeCloseTo(1.15, 4);
    expect(withRt[0].segmentTimeS).toBeCloseTo(1.15, 4);
    expect(withRt[0].meanRaceSpeedMs).toBeCloseTo(5 / 1.15, 3);

    // 10 m split: cumulative shifts +0.15 s, but 5->10 m flying segment stays exact 1.000 s & 5.00 m/s!
    expect(noRt[1].cumulativeTimeS).toBeCloseTo(2.0, 4);
    expect(withRt[1].cumulativeTimeS).toBeCloseTo(2.15, 4);
    expect(withRt[1].segmentTimeS).toBeCloseTo(1.0, 4);
    expect(withRt[1].segmentSpeedMs).toBeCloseTo(5.0, 4);
    expect(withRt[1].meanRaceSpeedMs).toBeCloseTo(10 / 2.15, 3);
  });

  it('replaces a nearby standard target with Finish marker split', () => {
    const fps = 100;
    const relDisp = Array.from({ length: 250 }, (_, f) => (f / fps) * 5);
    const splits = computeStaticSprintSplits(relDisp, 0, fps, 0.15, {
      frameExact: 202,
      distanceM: 10.1,
    });
    const finishRow = splits.find((s) => s.isFinish);
    expect(finishRow).toBeDefined();
    expect(finishRow!.label).toBe('Finish (10.1m)');
    expect(finishRow!.cumulativeTimeS).toBeCloseTo(2.17, 3);
    // Standard 10 m row should be replaced (within 0.35 m)
    expect(splits.some((s) => s.label === '10 m')).toBe(false);
  });
});
