import { describe, it, expect } from 'vitest';
import {
  containRect,
  videoNormToScreen,
  screenToVideoNorm,
  type ViewportTransform,
} from '../viewportCoords';

describe('containRect', () => {
  it('letterboxes landscape video in a taller container (top/bottom bars)', () => {
    const r = containRect(800, 800, 1600, 800);
    expect(r.width).toBeCloseTo(800, 5);
    expect(r.height).toBeCloseTo(400, 5);
    expect(r.left).toBeCloseTo(0, 5);
    expect(r.top).toBeCloseTo(200, 5);
  });

  it('pillarboxes portrait video in a wider container (left/right bars)', () => {
    const r = containRect(1000, 500, 1080, 1920);
    expect(r.height).toBeCloseTo(500, 5);
    expect(r.width).toBeCloseTo(500 * (1080 / 1920), 5);
    expect(r.top).toBeCloseTo(0, 5);
    expect(r.left).toBeCloseTo((1000 - r.width) / 2, 5);
  });

  it('fills container when aspect ratios match', () => {
    const r = containRect(640, 360, 1920, 1080);
    expect(r).toEqual({ left: 0, top: 0, width: 640, height: 360 });
  });
});

describe('videoNormToScreen <-> screenToVideoNorm round-trip', () => {
  const cases: {
    name: string;
    cw: number;
    ch: number;
    vw: number;
    vh: number;
    transform: ViewportTransform;
    flipH: boolean;
    pt: { x: number; y: number };
  }[] = [
    {
      name: 'identity, matching aspect',
      cw: 800,
      ch: 450,
      vw: 1920,
      vh: 1080,
      transform: { scale: 1, x: 0, y: 0 },
      flipH: false,
      pt: { x: 0.25, y: 0.75 },
    },
    {
      name: 'portrait video pillarboxed with zoom and pan',
      cw: 1200,
      ch: 600,
      vw: 1080,
      vh: 1920,
      transform: { scale: 2.5, x: 45, y: -30 },
      flipH: false,
      pt: { x: 0.6, y: 0.2 },
    },
    {
      name: 'flipped horizontally with zoom and pan',
      cw: 1000,
      ch: 700,
      vw: 1920,
      vh: 1080,
      transform: { scale: 3, x: -60, y: 25 },
      flipH: true,
      pt: { x: 0.15, y: 0.85 },
    },
    {
      name: 'landscape video letterboxed with flipH only',
      cw: 600,
      ch: 800,
      vw: 1920,
      vh: 1080,
      transform: { scale: 1, x: 0, y: 0 },
      flipH: true,
      pt: { x: 0.8, y: 0.4 },
    },
  ];

  for (const c of cases) {
    it(`round-trips accurately: ${c.name}`, () => {
      const screen = videoNormToScreen(
        c.pt,
        c.cw,
        c.ch,
        c.vw,
        c.vh,
        c.transform,
        c.flipH,
      );
      const back = screenToVideoNorm(
        screen.x,
        screen.y,
        c.cw,
        c.ch,
        c.vw,
        c.vh,
        c.transform,
        c.flipH,
        false,
      );
      expect(back.x).toBeCloseTo(c.pt.x, 6);
      expect(back.y).toBeCloseTo(c.pt.y, 6);
    });
  }

  it('mirrors horizontal screen position symmetrically when flipH is true', () => {
    const t: ViewportTransform = { scale: 1, x: 0, y: 0 };
    const sNormal = videoNormToScreen({ x: 0.2, y: 0.5 }, 1000, 600, 1920, 1080, t, false);
    const sFlipped = videoNormToScreen({ x: 0.2, y: 0.5 }, 1000, 600, 1920, 1080, t, true);
    expect(sNormal.x + sFlipped.x).toBeCloseTo(1000, 6);
    expect(sNormal.y).toBeCloseTo(sFlipped.y, 6);
  });
});
