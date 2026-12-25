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

  it('recomputeStepMetrics computes alternating L/R step length, frequency, flight time, and startLineX', () => {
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
    // Step 1 uses startLineX = 50 -> (150 - 50) / 100 = 1.0 m
    expect(merged[0].stepLength).toBeCloseTo(1.0, 5);
    expect(merged[0].strideLength).toBeNull();
    expect(merged[0].flightTimeBefore).toBe(0);
    expect(merged[0].contactLength).toBeGreaterThan(0.9);
    // Step 2 (right at f20, x=350) vs Step 1 (left lift f15, x=150)
    expect(merged[1].stepLength).toBeCloseTo(2.0, 5);
    expect(merged[1].stepFrequency).toBeCloseTo(FPS / 10, 1);
    expect(merged[1].flightTimeBefore).toBeGreaterThan(4.5 / FPS);
    expect(merged[1].dutyFactor).toBeGreaterThan(0.3);
    expect(merged[1].dutyFactor).toBeLessThan(0.7);
    expect(merged[1].rsiSprint).toBeGreaterThan(0.5);
    expect(merged[1].flightDistance).toBeGreaterThan(1.0);
    // Step 3 (left at f30, x=550) vs Step 2 (right lift f25, x=350) + Stride vs Step 1 (x=150)
    expect(merged[2].stepLength).toBeCloseTo(2.0, 5);
    expect(merged[2].strideLength).toBeCloseTo(4.0, 5);
    expect(merged[2].stepFrequency).toBeCloseTo(FPS / 10, 1);
    expect(merged[2].flightTimeBefore).toBeGreaterThan(4.5 / FPS);
  });
});
