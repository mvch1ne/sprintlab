import { describe, it, expect } from 'vitest';
import { detectContacts, recomputeStepMetrics } from '../useSprintMetrics';
import type { P2 } from '../sprintMath';

const FPS = 30;

/** Build a sequence of P2 points with y varying per frame */
function makeYSeries(ys: number[]): (P2 | null)[] {
  return ys.map(y => ({ x: 0, y }));
}

describe('detectContacts', () => {
  it('detects a single clear contact window', () => {
    // 30 frames: frames 10–19 the foot is near the ground (high y)
    const ys = Array.from({ length: 30 }, (_, i) => (i >= 10 && i < 20 ? 0.9 : 0.1));
    const heel = makeYSeries(ys);
    const toe  = makeYSeries(ys);
    const com  = makeYSeries(Array(30).fill(0.5));

    const events = detectContacts(heel, toe, FPS, 'left', com, [], null);
    expect(events.length).toBe(1);
    expect(events[0].foot).toBe('left');
    expect(events[0].contactFrame).toBe(10);
    expect(events[0].liftFrame).toBe(20);
    // With sub-frame crossing on a 10-frame step window (10..19), refined duration is ~9.2/FPS
    expect(events[0].contactTime).toBeGreaterThan(8.5 / FPS);
    expect(events[0].contactTime).toBeLessThanOrEqual(10.5 / FPS);
  });

  it('ignores contacts shorter than 50 ms', () => {
    // Contact window of only 1 frame = 33 ms < 50 ms
    const ys = Array.from({ length: 30 }, (_, i) => (i === 15 ? 0.9 : 0.1));
    const pts = makeYSeries(ys);
    const com = makeYSeries(Array(30).fill(0.5));
    const events = detectContacts(pts, pts, FPS, 'right', com, [], null);
    expect(events.length).toBe(0);
  });

  it('ignores contacts longer than 600 ms', () => {
    // Contact window of 25 frames at 30fps = 833 ms > 600 ms
    const ys = Array.from({ length: 30 }, (_, i) => (i >= 2 && i < 27 ? 0.9 : 0.1));
    const pts = makeYSeries(ys);
    const com = makeYSeries(Array(30).fill(0.5));
    const events = detectContacts(pts, pts, FPS, 'left', com, [], null);
    expect(events.length).toBe(0);
  });

  it('returns empty when given empty input', () => {
    const events = detectContacts([], [], FPS, 'left', [], [], null);
    expect(events.length).toBe(0);
  });

  it('returns empty when all points are null', () => {
    const nulls: (P2 | null)[] = Array(30).fill(null);
    const events = detectContacts(nulls, nulls, FPS, 'right', nulls, [], null);
    expect(events.length).toBe(0);
  });

  it('assigns stable id = foot-contactFrame', () => {
    const ys = Array.from({ length: 30 }, (_, i) => (i >= 10 && i < 20 ? 0.9 : 0.1));
    const pts = makeYSeries(ys);
    const com = makeYSeries(Array(30).fill(0.5));
    const events = detectContacts(pts, pts, FPS, 'right', com, [], null);
    expect(events[0].id).toBe('right-10');
  });

  it('uses scaleOps to compute comDistance when calibrated', () => {
    const ys = Array.from({ length: 30 }, (_, i) => (i >= 10 && i < 20 ? 0.9 : 0.1));
    const heel = makeYSeries(ys);
    // Offset foot x by 50 pixels from com at frame 10
    const toe   = Array.from({ length: 30 }, (_, i) => ({ x: i >= 10 && i < 20 ? 50 : 0, y: ys[i] }));
    const com   = makeYSeries(Array(30).fill(0.5));

    const scaleOps = {
      h: (dx: number) => Math.abs(dx) / 100,
      hSigned: (dx: number) => dx / 100,
      xy: (dx: number, dy: number) => Math.sqrt(dx * dx + dy * dy) / 100,
    };
    const events = detectContacts(heel, toe, FPS, 'left', com, [], scaleOps);
    expect(events.length).toBeGreaterThan(0);
    // At contact frame 10: toe.x=50, com.x=0 → comDist = 50/100 = 0.5
    expect(events[0].comDistance).toBeCloseTo(0.5, 5);
  });

  it('returns null comDistance when uncalibrated and 0 when foot is directly under CoM', () => {
    const ys = Array.from({ length: 30 }, (_, i) => (i >= 10 && i < 20 ? 0.9 : 0.1));
    const pts = makeYSeries(ys);
    const com = makeYSeries(Array(30).fill(0.5));
    const uncal = detectContacts(pts, pts, FPS, 'left', com, [], null);
    expect(uncal[0].comDistance).toBeNull();

    const scaleOps = {
      h: (dx: number) => Math.abs(dx) / 100,
      hSigned: (dx: number) => dx / 100,
      xy: (dx: number, dy: number) => Math.sqrt(dx * dx + dy * dy) / 100,
    };
    const aligned = detectContacts(pts, pts, FPS, 'left', com, [], scaleOps);
    expect(aligned[0].comDistance).toBe(0);
  });

  it('recomputeStepMetrics computes additive Step Cycle (GCT + Flight = Step T) and Single-Leg Stride Cycle (GCT + Swing = Stride T)', () => {
    const scaleOps = {
      h: (dx: number) => Math.abs(dx) / 100,
      hSigned: (dx: number) => dx / 100,
      xy: (dx: number, dy: number) => Math.sqrt(dx * dx + dy * dy) / 100,
    };
    // Left contacts at frames 10..15 (x=150) and 30..35 (x=550)
    // Right contact at frames 20..25 (x=350)
    const lYs = Array.from({ length: 50 }, (_, i) =>
      (i >= 10 && i < 15) || (i >= 30 && i < 35) ? 0.9 : 0.1,
    );
    const rYs = Array.from({ length: 50 }, (_, i) =>
      i >= 20 && i < 25 ? 0.9 : 0.1,
    );
    const lPts = lYs.map((y, i) => ({ x: i < 25 ? 150 : 550, y }));
    const rPts = rYs.map((y) => ({ x: 350, y }));
    const com = makeYSeries(Array(50).fill(0.5));

    const leftC = detectContacts(lPts, lPts, FPS, 'left', com, [], scaleOps);
    const rightC = detectContacts(rPts, rPts, FPS, 'right', com, [], scaleOps);
    const comX = Array.from({ length: 50 }, (_, i) => i * 0.25);
    const merged = recomputeStepMetrics([...leftC, ...rightC], FPS, scaleOps, 50, comX);

    expect(merged.map((c) => `${c.foot}-${c.contactFrame}`)).toEqual([
      'left-10',
      'right-20',
      'left-30',
    ]);

    // Step 0 (L@10 -> R@20): startLineDistance uses startLineX=50 -> (150 - 50)/100 = 1.0 m
    expect(merged[0].startLineDistance).toBeCloseTo(1.0, 5);
    expect(merged[0].stepLength).toBeCloseTo(2.0, 5);
    expect(merged[0].flightTime).toBeGreaterThan(4.5 / FPS);
    expect(merged[0].stepTime).not.toBeNull();
    // Exact additive identity: GCT + Flight === Step T
    expect(merged[0].contactTime + merged[0].flightTime!).toBeCloseTo(
      merged[0].stepTime!,
      6,
    );
    expect(merged[0].stepFrequency).toBeCloseTo(1 / merged[0].stepTime!, 5);
    expect(merged[0].stepVelocity).toBeCloseTo(
      merged[0].stepLength! / merged[0].stepTime!,
      5,
    );
    expect(merged[0].stanceRatio).toBeCloseTo(
      merged[0].contactTime / merged[0].stepTime!,
      5,
    );
    expect(merged[0].rsiSprint).toBeCloseTo(
      merged[0].flightTime! / merged[0].contactTime,
      5,
    );
    expect(merged[0].contactLength).toBeGreaterThan(0.9);
    expect(merged[0].flightDistance).toBeGreaterThan(1.0);

    // Single-leg Stride Cycle for L@10 -> L@30: exact additive identity GCT + Swing === Stride T
    expect(merged[0].swingTime).not.toBeNull();
    expect(merged[0].strideTime).not.toBeNull();
    expect(merged[0].contactTime + merged[0].swingTime!).toBeCloseTo(
      merged[0].strideTime!,
      6,
    );
    expect(merged[0].strideLength).toBeCloseTo(4.0, 5);
    expect(merged[0].dutyFactor).toBeCloseTo(
      merged[0].contactTime / merged[0].strideTime!,
      5,
    );
    expect(merged[0].dutyFactor!).toBeGreaterThan(0.15);
    expect(merged[0].dutyFactor!).toBeLessThan(0.35);

    // Step 1 (R@20 -> L@30): valid step, no next right-foot stride
    expect(merged[1].stepLength).toBeCloseTo(2.0, 5);
    expect(merged[1].flightTime).toBeGreaterThan(4.5 / FPS);
    expect(merged[1].contactTime + merged[1].flightTime!).toBeCloseTo(
      merged[1].stepTime!,
      6,
    );
    expect(merged[1].swingTime).toBeNull();
    expect(merged[1].strideTime).toBeNull();
    expect(merged[1].strideLength).toBeNull();

    // Step 2 (L@30): last contact in clip has no forward step or stride
    expect(merged[2].flightTime).toBeNull();
    expect(merged[2].stepTime).toBeNull();
    expect(merged[2].stepLength).toBeNull();
    expect(merged[2].swingTime).toBeNull();
    expect(merged[2].strideTime).toBeNull();
  });
});


describe('detectContacts — sloped camera & velocity pinning', () => {
  it('detects all contacts across a tilted ground plane where flat maxY misses early steps', () => {
    // 80 frames at 60 fps: ground slopes from y=180 at x=0 to y=195 at x=1200
    const fps = 60;
    const N = 80;
    const com: (P2 | null)[] = Array.from({ length: N }, (_, i) => ({
      x: 50 + i * 14,
      y: 110,
    }));
    // 3 left-foot stance windows: [8..16] at x=160, [34..42] at x=530, [60..68] at x=900
    const stances = [
      { s: 8, e: 16, x: 160 },
      { s: 34, e: 42, x: 530 },
      { s: 60, e: 68, x: 900 },
    ];
    const foot: (P2 | null)[] = Array.from({ length: N }, (_, i) => {
      for (const st of stances) {
        if (i >= st.s && i < st.e) {
          return { x: st.x, y: 180 + 0.0125 * st.x };
        }
      }
      // Swing phase: moving fast horizontally and 25px above local floor
      const x = 50 + i * 14;
      return { x, y: 180 + 0.0125 * x - 25 };
    });

    const events = detectContacts(foot, foot, fps, 'left', com, [], null, false, {
      bodyScalePx: 65,
    });
    expect(events.length).toBe(3);
    expect(events[0].contactFrame).toBeGreaterThanOrEqual(7);
    expect(events[0].contactFrame).toBeLessThanOrEqual(9);
    expect(events[1].contactFrame).toBeGreaterThanOrEqual(33);
    expect(events[2].contactFrame).toBeGreaterThanOrEqual(59);
  });
});

describe('recomputeStepMetrics — missed steps & block double-support', () => {
  const scaleOps = {
    h: (dx: number) => Math.abs(dx) / 100,
    hSigned: (dx: number) => dx / 100,
    xy: (dx: number, dy: number) => Math.hypot(dx, dy) / 100,
  };

  it('suppresses bogus stepLength/SF on consecutive same-foot contacts while keeping single-leg stride metrics', () => {
    const raw = [
      { id: 'l-10', foot: 'left' as const, contactFrame: 10, liftFrame: 15, contactTime: 0.16, flightTime: null, flightTimeBefore: 0, stepTime: null, swingTime: null, strideTime: null, contactSite: { x: 100, y: 180 }, comAtContact: { x: 80, y: 110 }, comDistance: 0.2, stepLength: null, stepFrequency: null, stepVelocity: null, stanceRatio: null },
      { id: 'l-24', foot: 'left' as const, contactFrame: 24, liftFrame: 29, contactTime: 0.16, flightTime: null, flightTimeBefore: 0.3, stepTime: null, swingTime: null, strideTime: null, contactSite: { x: 500, y: 180 }, comAtContact: { x: 480, y: 110 }, comDistance: 0.2, stepLength: 4.0, stepFrequency: 2.1, stepVelocity: null, stanceRatio: null },
    ];
    const out = recomputeStepMetrics(raw, 30, scaleOps);
    expect(out[1].missedContralateral).toBe(true);
    // Forward step metrics suppressed on row 0 because next contact is same foot
    expect(out[0].stepLength).toBeNull();
    expect(out[0].stepFrequency).toBeNull();
    expect(out[0].flightTime).toBeNull();
    // Single-leg stride metrics on row 0 remain valid (L@10 -> L@24)
    expect(out[0].strideLength).toBeCloseTo(4.0, 2);
    expect(out[0].swingTime).toBeCloseTo((24 - 15) / 30, 5);
    expect(out[0].strideTime).toBeCloseTo((24 - 10) / 30, 5);
    expect(out[0].dutyFactor).toBeCloseTo(5 / 14, 4);
  });

  it('suppresses bogus stepFrequency during initial block-start double support', () => {
    const raw = [
      { id: 'l-0', foot: 'left' as const, contactFrame: 0, liftFrame: 4, contactTime: 0.13, flightTime: null, flightTimeBefore: 0, stepTime: null, swingTime: null, strideTime: null, contactSite: { x: 25, y: 180 }, comAtContact: { x: 75, y: 110 }, comDistance: -0.5, stepLength: null, stepFrequency: null, stepVelocity: null, stanceRatio: null },
      { id: 'r-1', foot: 'right' as const, contactFrame: 1, liftFrame: 9, contactTime: 0.27, flightTime: null, flightTimeBefore: 0, stepTime: null, swingTime: null, strideTime: null, contactSite: { x: 67, y: 180 }, comAtContact: { x: 80, y: 110 }, comDistance: -0.13, stepLength: null, stepFrequency: null, stepVelocity: null, stanceRatio: null },
      { id: 'l-10', foot: 'left' as const, contactFrame: 10, liftFrame: 17, contactTime: 0.23, flightTime: null, flightTimeBefore: 0.03, stepTime: null, swingTime: null, strideTime: null, contactSite: { x: 180, y: 180 }, comAtContact: { x: 175, y: 110 }, comDistance: 0.05, stepLength: null, stepFrequency: null, stepVelocity: null, stanceRatio: null },
    ];
    const out = recomputeStepMetrics(raw, 30, scaleOps);
    // Block-start L@0 -> R@1 (overlapping stance) must NOT produce 30 Hz
    expect(out[0].stepFrequency).toBeNull();
    expect(out[0].stepLength).toBeNull();
    // Next true running step R@1 -> L@10 has normal step frequency (~3.33 Hz)
    expect(out[1].stepFrequency).toBeCloseTo(30 / 9, 2);
    expect(out[1].contactTime + out[1].flightTime!).toBeCloseTo(out[1].stepTime!, 6);
  });
});
