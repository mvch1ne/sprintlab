// ─── Broadcast 2D / 2.5D Pose & Sprint Overlay Renderers ─────────────────────
// Pure Canvas2D drawing routines used imperatively by PoseOverlay inside rAF.
// Unified color language with Telemetry:
//   Left  = Emerald (#4ade80)
//   Right = Warm Orange (#fb923c)
//   Core  = Sky / Ceramic (#38bdf8 / #e2e8f0)
//   CoM   = Violet (#a78bfa)

import type { Keypoint } from './usePoseLandmarker';
import type { GroundContactEvent } from '../../useSprintMetrics';
import { computeSegmentalCoM } from '../../sprintMath';

export type ViewMode = 'video' | '3d' | 'mannequin' | 'analytics' | 'holo';

export interface ComTrailPoint {
  x: number | null;
  y: number | null;
  speed?: number;
}

export interface RenderContext2D {
  ctx: CanvasRenderingContext2D;
  cw: number;
  ch: number;
  kp: Keypoint[];
  toCanvas: (p: { x: number; y: number }) => { x: number; y: number };
  isVisible: (idx: number) => boolean;
  forwardSign: 1 | -1;
  currentFrame: number;
  groundContacts: GroundContactEvent[];
  comTrail?: ComTrailPoint[];
}

type Pt2 = { x: number; y: number };

export const PALETTE = {
  left: { base: '#4ade80', hi: '#dcfce7', shade: '#15803d', glow: '#22c55e' },
  right: { base: '#fb923c', hi: '#ffedd5', shade: '#c2410c', glow: '#f97316' },
  core: { base: '#38bdf8', hi: '#e0f2fe', shade: '#0369a1', glow: '#0ea5e9' },
  ceramic: { base: '#cbd5e1', hi: '#f8fafc', shade: '#334155', glow: '#94a3b8' },
  com: { base: '#a78bfa', hi: '#ede9fe', shade: '#5b21b6', glow: '#8b5cf6' },
  holoLeft: { base: '#34d399', hi: '#ecfdf5', shade: '#065f46', glow: '#10b981' },
  holoRight: { base: '#fb923c', hi: '#ffedd5', shade: '#9a3412', glow: '#f97316' },
  holoCore: { base: '#22d3ee', hi: '#ecfeff', shade: '#155e75', glow: '#06b6d4' },
} as const;

// ── Cross-environment rounded rectangle path (safe in jsdom too) ──────────────
export function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  text: string,
  borderColor: string,
  textColor: string,
  bg = 'rgba(9, 9, 11, 0.86)',
  font = '600 9.5px "DM Mono", monospace',
) {
  ctx.save();
  ctx.font = font;
  const tw = ctx.measureText(text).width;
  const padX = 6;
  const h = 16;
  const w = tw + padX * 2;
  const x = cx - w / 2;
  const y = cy - h / 2;
  roundedRectPath(ctx, x, y, w, h, 4);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + 0.5);
  ctx.restore();
}

// ── Proportional anatomical unit scale from on-screen skeleton ────────────────
function computeBodyUnit(get: (idx: number) => Pt2 | null): number {
  const lSho = get(5);
  const rSho = get(6);
  const lHip = get(11);
  const rHip = get(12);
  const sho =
    lSho && rSho
      ? { x: 0.5 * (lSho.x + rSho.x), y: 0.5 * (lSho.y + rSho.y) }
      : (lSho ?? rSho);
  const hip =
    lHip && rHip
      ? { x: 0.5 * (lHip.x + rHip.x), y: 0.5 * (lHip.y + rHip.y) }
      : (lHip ?? rHip);
  if (sho && hip) {
    const torso = Math.hypot(sho.x - hip.x, sho.y - hip.y);
    return Math.max(3.5, Math.min(22, torso / 5.4));
  }
  const lAnk = get(15);
  const rAnk = get(16);
  if (lHip && lAnk) {
    return Math.max(
      3.5,
      Math.min(22, Math.hypot(lAnk.x - lHip.x, lAnk.y - lHip.y) / 9),
    );
  }
  if (rHip && rAnk) {
    return Math.max(
      3.5,
      Math.min(22, Math.hypot(rAnk.x - rHip.x, rAnk.y - rHip.y) / 9),
    );
  }
  return 8;
}

// ── Sleek tapered broadcast optical bone (for Video & Analytics skeleton) ────
function drawTaperedVectorBone(
  ctx: CanvasRenderingContext2D,
  pa: Pt2 | null,
  pb: Pt2 | null,
  rA: number,
  rB: number,
  color: string,
  alpha = 1,
) {
  if (!pa || !pb) return;
  const dx = pb.x - pa.x;
  const dy = pb.y - pa.y;
  const len = Math.hypot(dx, dy);
  if (len < 1.5) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(pa.x, pa.y);
  ctx.rotate(Math.atan2(dy, dx));

  // Tapered silhouette with rounded endcaps
  ctx.beginPath();
  ctx.arc(0, 0, rA, Math.PI / 2, (3 * Math.PI) / 2);
  ctx.lineTo(len, -rB);
  ctx.arc(len, 0, rB, -Math.PI / 2, Math.PI / 2);
  ctx.closePath();

  // Dark contrast halo stroke
  ctx.strokeStyle = 'rgba(9, 9, 11, 0.72)';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Translucent filled bone body
  ctx.fillStyle = color + 'd8';
  ctx.fill();

  // Subtle crisp inner highlight filament
  ctx.beginPath();
  ctx.moveTo(rA * 0.4, 0);
  ctx.lineTo(len - rB * 0.4, 0);
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = Math.max(0.8, Math.min(rA, rB) * 0.35);
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

function drawOpticalJointNode(
  ctx: CanvasRenderingContext2D,
  p: Pt2 | null,
  r: number,
  color: string,
  alpha = 1,
) {
  if (!p) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  // Dark outer optical contrast ring
  ctx.beginPath();
  ctx.arc(p.x, p.y, r + 1.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(9, 9, 11, 0.85)';
  ctx.fill();
  // Colored ring
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  // Precision white center pinpoint
  ctx.beginPath();
  ctx.arc(p.x, p.y, Math.max(1.2, r * 0.42), 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

function drawFootWireframe(
  ctx: CanvasRenderingContext2D,
  ank: Pt2 | null,
  heel: Pt2 | null,
  toe: Pt2 | null,
  color: string,
  alpha = 1,
) {
  if (!ank || (!heel && !toe)) return;
  const h = heel ?? ank;
  const t = toe ?? ank;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(ank.x, ank.y);
  ctx.lineTo(h.x, h.y);
  ctx.lineTo(t.x, t.y);
  ctx.closePath();
  ctx.fillStyle = color + '30';
  ctx.fill();
  ctx.strokeStyle = 'rgba(9,9,11,0.7)';
  ctx.lineWidth = 2.8;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();
}

// ── 3D-shaded anatomically tapered capsule (for Mannequin mode) ──────────────
function drawTaperedCapsule3D(
  ctx: CanvasRenderingContext2D,
  pa: Pt2 | null,
  pb: Pt2 | null,
  rA: number,
  rB: number,
  base: string,
  hi: string,
  shade: string,
  alpha = 1,
  rimStroke = 'rgba(0,0,0,0.45)',
) {
  if (!pa || !pb) return;
  const dx = pb.x - pa.x;
  const dy = pb.y - pa.y;
  const len = Math.hypot(dx, dy);
  if (len < 1.5) return;

  const angle = Math.atan2(dy, dx);
  const maxR = Math.max(rA, rB, 1);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(pa.x, pa.y);
  ctx.rotate(angle);

  const grad = ctx.createLinearGradient(0, -maxR, 0, maxR);
  grad.addColorStop(0.0, shade);
  grad.addColorStop(0.24, base);
  grad.addColorStop(0.42, hi);
  grad.addColorStop(0.55, base);
  grad.addColorStop(0.85, shade);
  grad.addColorStop(1.0, 'rgba(15,23,42,0.85)');

  ctx.beginPath();
  ctx.arc(0, 0, rA, Math.PI / 2, (3 * Math.PI) / 2);
  ctx.lineTo(len, -rB);
  ctx.arc(len, 0, rB, -Math.PI / 2, Math.PI / 2);
  ctx.closePath();

  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = rimStroke;
  ctx.lineWidth = Math.max(0.75, maxR * 0.1);
  ctx.stroke();
  ctx.restore();
}

function drawJointSphere3D(
  ctx: CanvasRenderingContext2D,
  p: Pt2 | null,
  r: number,
  base: string,
  hi: string,
  shade: string,
  alpha = 1,
) {
  if (!p || r < 1) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  const grad = ctx.createRadialGradient(
    p.x - r * 0.32,
    p.y - r * 0.35,
    r * 0.1,
    p.x,
    p.y,
    r,
  );
  grad.addColorStop(0, hi);
  grad.addColorStop(0.45, base);
  grad.addColorStop(1, shade);
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = Math.max(0.7, r * 0.12);
  ctx.stroke();
  ctx.restore();
}

function drawFootWedge(
  ctx: CanvasRenderingContext2D,
  ank: Pt2 | null,
  heel: Pt2 | null,
  toe: Pt2 | null,
  u: number,
  base: string,
  hi: string,
  shade: string,
  alpha = 1,
) {
  if (!ank || (!heel && !toe)) return;
  const h = heel ?? ank;
  const t = toe ?? ank;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(ank.x, ank.y);
  ctx.lineTo(h.x, h.y);
  ctx.lineTo(t.x, t.y);
  ctx.closePath();
  const minY = Math.min(ank.y, h.y, t.y);
  const maxY = Math.max(ank.y, h.y, t.y);
  const grad = ctx.createLinearGradient(0, minY, 0, maxY + 1);
  grad.addColorStop(0, hi);
  grad.addColorStop(0.5, base);
  grad.addColorStop(1, shade);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = Math.max(1, u * 0.14);
  ctx.stroke();
  ctx.restore();
}

// ── Velocity color helper for CoM motion ribbon ──────────────────────────────
function speedColor(v: number): string {
  const t = Math.max(0, Math.min(1, v / 11));
  if (t < 0.35) return '#38bdf8';
  if (t < 0.65) return '#34d399';
  if (t < 0.85) return '#facc15';
  return '#fb923c';
}

function drawComMotionRibbon(
  ctx: CanvasRenderingContext2D,
  comTrail: ComTrailPoint[] | undefined,
  currentFrame: number,
  toCanvas: (p: Pt2) => Pt2,
  glow = false,
) {
  if (!comTrail || comTrail.length < 2) return;
  const startF = Math.max(0, currentFrame - 45);
  const endF = Math.min(comTrail.length - 1, currentFrame);
  if (endF - startF < 2) return;

  ctx.save();
  ctx.lineCap = 'round';
  for (let i = startF + 1; i <= endF; i++) {
    const p0 = comTrail[i - 1];
    const p1 = comTrail[i];
    if (p0.x == null || p0.y == null || p1.x == null || p1.y == null) continue;
    const a = toCanvas({ x: p0.x, y: p0.y });
    const b = toCanvas({ x: p1.x, y: p1.y });
    const age = (i - startF) / Math.max(1, endF - startF);
    const col = speedColor(p1.speed ?? 5);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = col;
    ctx.globalAlpha = 0.15 + 0.78 * age;
    ctx.lineWidth = 1.5 + 2.6 * age;
    if (glow) {
      ctx.shadowColor = col;
      ctx.shadowBlur = 10 * age;
    }
    ctx.stroke();
  }
  ctx.restore();
}

// ── Live joint angle protractor HUD (shared by Analytics & Holo) ─────────────
function drawAngleArcHUD(
  ctx: CanvasRenderingContext2D,
  a: Pt2 | null,
  b: Pt2 | null,
  c: Pt2 | null,
  color: string,
  radius: number,
  labelPrefix = '',
  glow = false,
) {
  if (!a || !b || !c) return;
  const angA = Math.atan2(a.y - b.y, a.x - b.x);
  const angC = Math.atan2(c.y - b.y, c.x - b.x);
  let delta = angC - angA;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;
  const deg = (Math.abs(delta) * 180) / Math.PI;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.arc(b.x, b.y, radius, angA, angC, delta < 0);
  ctx.closePath();
  ctx.fillStyle = color + '28';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(b.x, b.y, radius, angA, angC, delta < 0);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  if (glow) {
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
  }
  ctx.stroke();
  ctx.restore();

  const mid = angA + delta / 2;
  const lx = b.x + Math.cos(mid) * (radius + 17);
  const ly = b.y + Math.sin(mid) * (radius + 17);
  drawRoundedPill(
    ctx,
    lx,
    ly,
    `${labelPrefix}${deg.toFixed(0)}°`,
    color + 'bb',
    color,
    'rgba(9,9,11,0.86)',
    '600 9px "DM Mono", monospace',
  );
}

function isFootActiveAtFrame(
  contacts: GroundContactEvent[],
  foot: 'left' | 'right',
  frame: number,
): boolean {
  return contacts.some(
    (c) => c.foot === foot && frame >= c.contactFrame && frame <= c.liftFrame,
  );
}

// ── Vertical CoM → Ground Plumb Line (rendered in ALL 2D/2.5D views) ─────────
function drawComPlumbLine(rc: RenderContext2D, glow = false) {
  const { ctx, kp, toCanvas, isVisible } = rc;
  const get = (idx: number) => (isVisible(idx) ? toCanvas(kp[idx]) : null);

  const rawCom = computeSegmentalCoM(kp, 0.35);
  const lHip = get(11);
  const rHip = get(12);
  const comPt = rawCom
    ? toCanvas(rawCom)
    : lHip && rHip
      ? { x: 0.5 * (lHip.x + rHip.x), y: 0.5 * (lHip.y + rHip.y) }
      : (lHip ?? rHip);
  if (!comPt) return;

  const feet = [get(17), get(19), get(20), get(22), get(15), get(16)].filter(
    (p): p is Pt2 => p !== null,
  );
  if (feet.length === 0) return;
  const floorY = Math.max(...feet.map((p) => p.y));
  if (floorY <= comPt.y + 4) return;

  ctx.save();
  if (glow) {
    ctx.shadowColor = PALETTE.com.base;
    ctx.shadowBlur = 8;
  }
  // Subtle dark contrast backing so the plumb line reads on bright tracks
  ctx.strokeStyle = 'rgba(9, 9, 11, 0.45)';
  ctx.lineWidth = 2.6;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(comPt.x, comPt.y);
  ctx.lineTo(comPt.x, floorY + 4);
  ctx.stroke();

  // Crisp violet dashed vertical drop line
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.78)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(comPt.x, comPt.y);
  ctx.lineTo(comPt.x, floorY + 4);
  ctx.stroke();
  ctx.setLineDash([]);

  // Ground-plane projection tick + dot
  ctx.strokeStyle = PALETTE.com.base;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(comPt.x - 6, floorY + 3);
  ctx.lineTo(comPt.x + 6, floorY + 3);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(comPt.x, floorY + 3, 2.8, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.com.hi;
  ctx.fill();

  // Subtle CoM origin dot
  ctx.beginPath();
  ctx.arc(comPt.x, comPt.y, 3, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.com.base;
  ctx.fill();
  ctx.restore();
}

// ── Shared Kinematic Telemetry HUD (used by both Analytics AND Holo!) ────────
function drawKinematicHUD(
  rc: RenderContext2D,
  u: number,
  glow = false,
) {
  const { ctx, kp, toCanvas, isVisible, forwardSign } = rc;
  const get = (idx: number) => (isVisible(idx) ? toCanvas(kp[idx]) : null);

  const nearIsRight = forwardSign === 1;
  const nHip = get(nearIsRight ? 12 : 11);
  const nKne = get(nearIsRight ? 14 : 13);
  const nAnk = get(nearIsRight ? 16 : 15);
  const nSho = get(nearIsRight ? 6 : 5);
  const fKne = get(nearIsRight ? 13 : 14);
  const fHip = get(nearIsRight ? 11 : 12);
  const fAnk = get(nearIsRight ? 15 : 16);
  const nearCol = nearIsRight ? PALETTE.right.base : PALETTE.left.base;
  const farCol = nearIsRight ? PALETTE.left.base : PALETTE.right.base;

  const arcR = Math.max(14, Math.min(26, u * 2.1));
  drawAngleArcHUD(ctx, nHip, nKne, nAnk, nearCol, arcR, '', glow);
  drawAngleArcHUD(ctx, fHip, fKne, fAnk, farCol, arcR * 0.85, '', glow);

  // Subtle vertical drop tick from near hip to make front-side thigh angle clear
  if (nHip && nKne) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(nHip.x, nHip.y);
    ctx.lineTo(nHip.x, nHip.y + arcR * 1.9);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Torso inclination from horizontal + CoM vertical plumb line
  const shoMid =
    get(5) && get(6)
      ? { x: 0.5 * (get(5)!.x + get(6)!.x), y: 0.5 * (get(5)!.y + get(6)!.y) }
      : nSho;
  const hipMid =
    get(11) && get(12)
      ? {
          x: 0.5 * (get(11)!.x + get(12)!.x),
          y: 0.5 * (get(11)!.y + get(12)!.y),
        }
      : nHip;

  if (shoMid && hipMid) {
    const horizRef = { x: hipMid.x + forwardSign * arcR * 2, y: hipMid.y };
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(hipMid.x, hipMid.y);
    ctx.lineTo(horizRef.x, horizRef.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    drawAngleArcHUD(
      ctx,
      shoMid,
      hipMid,
      horizRef,
      PALETTE.core.base,
      arcR * 1.05,
      'T ',
      glow,
    );
  }
}

// =============================================================================
// MODE 1: VIDEO — Next-Gen Broadcast Optical Skeleton over Full Video
// =============================================================================
export function renderVideoMode(rc: RenderContext2D) {
  const { ctx, kp, toCanvas, isVisible, forwardSign, groundContacts, currentFrame } = rc;
  const get = (idx: number) => (isVisible(idx) ? toCanvas(kp[idx]) : null);
  const u = computeBodyUnit(get);

  const lSho = get(5), rSho = get(6);
  const lElb = get(7), rElb = get(8);
  const lWri = get(9), rWri = get(10);
  const lHip = get(11), rHip = get(12);
  const lKne = get(13), rKne = get(14);
  const lAnk = get(15), rAnk = get(16);
  const lToe = get(17), rToe = get(20);
  const lHeel = get(19), rHeel = get(22);
  const nose = get(0);

  const shoMid =
    lSho && rSho
      ? { x: 0.5 * (lSho.x + rSho.x), y: 0.5 * (lSho.y + rSho.y) }
      : (lSho ?? rSho);
  const hipMid =
    lHip && rHip
      ? { x: 0.5 * (lHip.x + rHip.x), y: 0.5 * (lHip.y + rHip.y) }
      : (lHip ?? rHip);

  const bScale = Math.max(0.24, Math.min(0.45, 0.34));
  const nodeR = Math.max(3, Math.min(5.2, u * 0.4));
  const nearIsRight = forwardSign === 1;

  const drawLimbSide = (side: 'left' | 'right', isNear: boolean) => {
    const col = side === 'left' ? PALETTE.left.base : PALETTE.right.base;
    const armCol = isNear ? PALETTE.ceramic.base : '#94a3b8';
    const alpha = isNear ? 0.98 : 0.7;
    const wMul = isNear ? 1.0 : 0.85;

    const hip = side === 'left' ? lHip : rHip;
    const kne = side === 'left' ? lKne : rKne;
    const ank = side === 'left' ? lAnk : rAnk;
    const heel = side === 'left' ? lHeel : rHeel;
    const toe = side === 'left' ? lToe : rToe;
    const sho = side === 'left' ? lSho : rSho;
    const elb = side === 'left' ? lElb : rElb;
    const wri = side === 'left' ? lWri : rWri;

    // Anatomically tapered vector bones (leg + arm) + triangular foot wireframe
    drawTaperedVectorBone(ctx, hip, kne, u * 0.48 * wMul, u * 0.30 * wMul, col, alpha);
    drawTaperedVectorBone(ctx, kne, ank, u * 0.30 * wMul, u * 0.19 * wMul, col, alpha);
    drawFootWireframe(ctx, ank, heel, toe, col, alpha);

    drawTaperedVectorBone(ctx, sho, elb, u * 0.30 * wMul, u * 0.22 * wMul, armCol, alpha);
    drawTaperedVectorBone(ctx, elb, wri, u * 0.22 * wMul, u * 0.15 * wMul, armCol, alpha);

    // Optical-tracker double-ring joint reticles
    drawOpticalJointNode(ctx, hip, nodeR * 1.05, col, alpha);
    drawOpticalJointNode(ctx, kne, nodeR, col, alpha);
    drawOpticalJointNode(ctx, ank, nodeR * 0.85, col, alpha);
    drawOpticalJointNode(ctx, sho, nodeR * 0.95, PALETTE.core.base, alpha);
    drawOpticalJointNode(ctx, elb, nodeR * 0.82, armCol, alpha);
    drawOpticalJointNode(ctx, wri, nodeR * 0.72, armCol, alpha);
  };

  // 1. Far-side limbs first
  drawLimbSide(nearIsRight ? 'left' : 'right', false);

  // 2. Translucent ribcage/pelvis wireframe + central spine axis + minimalist head halo
  if (lSho && rSho && lHip && rHip) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(lSho.x, lSho.y);
    ctx.lineTo(rSho.x, rSho.y);
    ctx.lineTo(rHip.x, rHip.y);
    ctx.lineTo(lHip.x, lHip.y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.11)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();
  }
  if (shoMid && hipMid) {
    drawTaperedVectorBone(ctx, shoMid, hipMid, u * bScale, u * 0.24, PALETTE.core.base, 0.92);

    // Connected neck + sleek minimalist head halo ring with forward gaze tick
    const tx = shoMid.x - hipMid.x;
    const ty = shoMid.y - hipMid.y;
    const tLen = Math.max(10, Math.hypot(tx, ty));
    const headPos = nose
      ? { x: 0.28 * shoMid.x + 0.72 * nose.x, y: 0.28 * shoMid.y + 0.72 * nose.y }
      : { x: shoMid.x + (tx / tLen) * u * 1.75, y: shoMid.y + (ty / tLen) * u * 1.75 };
    const headR = Math.max(5.5, u * 0.88);

    drawTaperedVectorBone(ctx, shoMid, headPos, u * 0.20, u * 0.16, PALETTE.core.base, 0.85);
    ctx.save();
    ctx.beginPath();
    ctx.arc(headPos.x, headPos.y, headR, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(9, 9, 11, 0.72)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = PALETTE.core.base;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // Forward gaze tick
    ctx.beginPath();
    ctx.moveTo(headPos.x + forwardSign * headR * 0.65, headPos.y);
    ctx.lineTo(headPos.x + forwardSign * headR * 1.32, headPos.y);
    ctx.strokeStyle = PALETTE.core.hi;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  // 3. Near-side limbs on top
  drawLimbSide(nearIsRight ? 'right' : 'left', true);

  // 4. Vertical CoM → ground plumb line
  drawComPlumbLine(rc, false);

  // 5. Live stance halo under active foot during ground contact
  for (const foot of ['left', 'right'] as const) {
    if (!isFootActiveAtFrame(groundContacts, foot, currentFrame)) continue;
    const footPt = get(foot === 'left' ? 17 : 20) ?? get(foot === 'left' ? 15 : 16);
    if (!footPt) continue;
    const col = foot === 'left' ? PALETTE.left.base : PALETTE.right.base;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.7;
    ctx.shadowColor = col;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.ellipse(footPt.x, footPt.y + 2, u * 1.45, u * 0.45, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

// =============================================================================
// MODE 2: MANNEQUIN — Sculpted 2.5D Volumetric Anatomical Figure over Dimmed Video
// =============================================================================
export function renderMannequinMode(rc: RenderContext2D) {
  const { ctx, cw, ch, kp, toCanvas, isVisible, forwardSign } = rc;
  const get = (idx: number) => (isVisible(idx) ? toCanvas(kp[idx]) : null);

  ctx.save();
  ctx.fillStyle = 'rgba(9, 9, 11, 0.44)';
  ctx.fillRect(0, 0, cw, ch);
  ctx.restore();

  const u = computeBodyUnit(get);

  const lSho = get(5), rSho = get(6);
  const lElb = get(7), rElb = get(8);
  const lWri = get(9), rWri = get(10);
  const lHip = get(11), rHip = get(12);
  const lKne = get(13), rKne = get(14);
  const lAnk = get(15), rAnk = get(16);
  const lToe = get(17), rToe = get(20);
  const lHeel = get(19), rHeel = get(22);
  const nose = get(0);

  const shoMid =
    lSho && rSho
      ? { x: 0.5 * (lSho.x + rSho.x), y: 0.5 * (lSho.y + rSho.y) }
      : (lSho ?? rSho);
  const hipMid =
    lHip && rHip
      ? { x: 0.5 * (lHip.x + rHip.x), y: 0.5 * (lHip.y + rHip.y) }
      : (lHip ?? rHip);

  const feet = [lToe, rToe, lHeel, rHeel, lAnk, rAnk].filter(
    (p): p is Pt2 => p !== null,
  );
  if (hipMid && feet.length > 0) {
    const floorY = Math.max(...feet.map((f) => f.y)) + u * 0.25;
    ctx.save();
    const grad = ctx.createRadialGradient(
      hipMid.x,
      floorY,
      u * 0.3,
      hipMid.x,
      floorY,
      u * 3.8,
    );
    grad.addColorStop(0, 'rgba(0,0,0,0.58)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(hipMid.x, floorY, u * 3.8, u * 0.85, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const nearIsRight = forwardSign === 1;
  const drawSide = (side: 'left' | 'right', isNear: boolean) => {
    const pal = side === 'left' ? PALETTE.left : PALETTE.right;
    const armPal = isNear
      ? PALETTE.ceramic
      : { base: '#94a3b8', hi: '#cbd5e1', shade: '#1e293b' };
    const alpha = isNear ? 0.98 : 0.72;
    const hip = side === 'left' ? lHip : rHip;
    const kne = side === 'left' ? lKne : rKne;
    const ank = side === 'left' ? lAnk : rAnk;
    const heel = side === 'left' ? lHeel : rHeel;
    const toe = side === 'left' ? lToe : rToe;
    const sho = side === 'left' ? lSho : rSho;
    const elb = side === 'left' ? lElb : rElb;
    const wri = side === 'left' ? lWri : rWri;

    drawTaperedCapsule3D(ctx, hip, kne, u * 0.95, u * 0.58, pal.base, pal.hi, pal.shade, alpha);
    drawTaperedCapsule3D(ctx, kne, ank, u * 0.56, u * 0.34, pal.base, pal.hi, pal.shade, alpha);
    drawFootWedge(ctx, ank, heel, toe, u, pal.base, pal.hi, pal.shade, alpha);
    drawJointSphere3D(ctx, kne, u * 0.55, pal.base, pal.hi, pal.shade, alpha);
    drawJointSphere3D(ctx, ank, u * 0.34, pal.base, pal.hi, pal.shade, alpha);

    drawTaperedCapsule3D(ctx, sho, elb, u * 0.54, u * 0.40, armPal.base, armPal.hi, armPal.shade, alpha);
    drawTaperedCapsule3D(ctx, elb, wri, u * 0.38, u * 0.26, armPal.base, armPal.hi, armPal.shade, alpha);
    drawJointSphere3D(ctx, elb, u * 0.40, armPal.base, armPal.hi, armPal.shade, alpha);
    drawJointSphere3D(ctx, wri, u * 0.28, armPal.base, armPal.hi, armPal.shade, alpha);
  };

  drawSide(nearIsRight ? 'left' : 'right', false);

  if (shoMid && hipMid) {
    drawTaperedCapsule3D(
      ctx,
      shoMid,
      hipMid,
      u * 1.18,
      u * 0.88,
      PALETTE.core.base,
      PALETTE.core.hi,
      PALETTE.core.shade,
      0.95,
    );
    const tx = shoMid.x - hipMid.x;
    const ty = shoMid.y - hipMid.y;
    const tLen = Math.max(10, Math.hypot(tx, ty));
    const headPos = nose
      ? { x: 0.3 * shoMid.x + 0.7 * nose.x, y: 0.3 * shoMid.y + 0.7 * nose.y }
      : { x: shoMid.x + (tx / tLen) * u * 1.8, y: shoMid.y + (ty / tLen) * u * 1.8 };
    drawTaperedCapsule3D(
      ctx,
      shoMid,
      headPos,
      u * 0.42,
      u * 0.36,
      PALETTE.ceramic.base,
      PALETTE.ceramic.hi,
      PALETTE.ceramic.shade,
      0.95,
    );
    drawJointSphere3D(
      ctx,
      headPos,
      u * 1.05,
      PALETTE.ceramic.base,
      PALETTE.ceramic.hi,
      PALETTE.ceramic.shade,
      0.98,
    );
  }
  drawJointSphere3D(ctx, lSho, u * 0.56, PALETTE.core.base, PALETTE.core.hi, PALETTE.core.shade, 0.95);
  drawJointSphere3D(ctx, rSho, u * 0.56, PALETTE.core.base, PALETTE.core.hi, PALETTE.core.shade, 0.95);
  drawJointSphere3D(ctx, lHip, u * 0.62, PALETTE.left.base, PALETTE.left.hi, PALETTE.left.shade, 0.92);
  drawJointSphere3D(ctx, rHip, u * 0.62, PALETTE.right.base, PALETTE.right.hi, PALETTE.right.shade, 0.92);

  drawSide(nearIsRight ? 'right' : 'left', true);

  // Vertical CoM → ground plumb line
  drawComPlumbLine(rc, false);
}

// =============================================================================
// MODE 3: ANALYTICS — Broadcast Kinematic HUD over Full Video
// =============================================================================
export function renderAnalyticsMode(rc: RenderContext2D) {
  const { ctx, kp, toCanvas, isVisible, comTrail, currentFrame } = rc;
  const get = (idx: number) => (isVisible(idx) ? toCanvas(kp[idx]) : null);
  const u = computeBodyUnit(get);

  drawComMotionRibbon(ctx, comTrail, currentFrame, toCanvas, false);
  renderVideoMode(rc);
  drawKinematicHUD(rc, u, false);
}

// =============================================================================
// MODE 4: HOLO — Full Analytics Kinematic HUD on Futuristic Holo Studio Stage
// =============================================================================
export function renderHoloMode(rc: RenderContext2D) {
  const { ctx, cw, ch, kp, toCanvas, isVisible, comTrail, currentFrame, groundContacts } = rc;
  const get = (idx: number) => (isVisible(idx) ? toCanvas(kp[idx]) : null);

  // 1. Deep radial studio blueprint backdrop + perspective floor grid
  ctx.save();
  const bg = ctx.createRadialGradient(
    cw * 0.5,
    ch * 0.45,
    20,
    cw * 0.5,
    ch * 0.5,
    Math.max(cw, ch) * 0.75,
  );
  bg.addColorStop(0, '#0f172a');
  bg.addColorStop(0.55, '#090d16');
  bg.addColorStop(1, '#04060a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cw, ch);

  const horizonY = ch * 0.68;
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.12)';
  ctx.lineWidth = 1;
  for (let row = 0; row <= 6; row++) {
    const t = Math.pow(row / 6, 1.55);
    const y = horizonY + t * (ch - horizonY);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(cw, y);
    ctx.stroke();
  }
  const vpX = cw * 0.5;
  for (let col = -8; col <= 8; col++) {
    ctx.beginPath();
    ctx.moveTo(vpX + col * (cw * 0.03), horizonY);
    ctx.lineTo(vpX + col * (cw * 0.14), ch);
    ctx.stroke();
  }
  ctx.restore();

  // 2. Velocity-colored glowing CoM motion trail
  drawComMotionRibbon(ctx, comTrail, currentFrame, toCanvas, true);

  // 3. Dual-pass glowing volumetric skeleton
  const u = computeBodyUnit(get);

  const drawGlowLimb = (
    pa: Pt2 | null,
    pb: Pt2 | null,
    rA: number,
    rB: number,
    col: string,
  ) => {
    if (!pa || !pb) return;
    const dx = pb.x - pa.x;
    const dy = pb.y - pa.y;
    const len = Math.hypot(dx, dy);
    if (len < 1.5) return;
    ctx.save();
    ctx.translate(pa.x, pa.y);
    ctx.rotate(Math.atan2(dy, dx));
    ctx.shadowColor = col;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(0, 0, rA, Math.PI / 2, (3 * Math.PI) / 2);
    ctx.lineTo(len, -rB);
    ctx.arc(len, 0, rB, -Math.PI / 2, Math.PI / 2);
    ctx.closePath();
    ctx.fillStyle = col + 'aa';
    ctx.fill();

    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(len, 0);
    ctx.strokeStyle = '#ffffffcc';
    ctx.lineWidth = Math.max(1.2, Math.min(rA, rB) * 0.35);
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  };

  const lSho = get(5), rSho = get(6);
  const lElb = get(7), rElb = get(8);
  const lWri = get(9), rWri = get(10);
  const lHip = get(11), rHip = get(12);
  const lKne = get(13), rKne = get(14);
  const lAnk = get(15), rAnk = get(16);
  const lToe = get(17), rToe = get(20);
  const lHeel = get(19), rHeel = get(22);
  const nose = get(0);
  const shoMid =
    lSho && rSho
      ? { x: 0.5 * (lSho.x + rSho.x), y: 0.5 * (lSho.y + rSho.y) }
      : (lSho ?? rSho);
  const hipMid =
    lHip && rHip
      ? { x: 0.5 * (lHip.x + rHip.x), y: 0.5 * (lHip.y + rHip.y) }
      : (lHip ?? rHip);

  const cL = PALETTE.holoLeft.base;
  const cR = PALETTE.holoRight.base;
  const cC = PALETTE.holoCore.base;

  drawGlowLimb(shoMid, hipMid, u * 0.85, u * 0.65, cC);
  drawGlowLimb(lSho, rSho, u * 0.34, u * 0.34, cC);
  drawGlowLimb(lHip, rHip, u * 0.34, u * 0.34, cC);
  drawGlowLimb(lSho, lElb, u * 0.42, u * 0.32, cC);
  drawGlowLimb(lElb, lWri, u * 0.30, u * 0.20, cC);
  drawGlowLimb(rSho, rElb, u * 0.42, u * 0.32, cC);
  drawGlowLimb(rElb, rWri, u * 0.30, u * 0.20, cC);
  drawGlowLimb(lHip, lKne, u * 0.72, u * 0.44, cL);
  drawGlowLimb(lKne, lAnk, u * 0.42, u * 0.26, cL);
  drawGlowLimb(lHeel, lToe, u * 0.24, u * 0.20, cL);
  drawGlowLimb(rHip, rKne, u * 0.72, u * 0.44, cR);
  drawGlowLimb(rKne, rAnk, u * 0.42, u * 0.26, cR);
  drawGlowLimb(rHeel, rToe, u * 0.24, u * 0.20, cR);

  if (shoMid && hipMid) {
    const tx = shoMid.x - hipMid.x;
    const ty = shoMid.y - hipMid.y;
    const tLen = Math.max(10, Math.hypot(tx, ty));
    const headPos = nose
      ? { x: 0.28 * shoMid.x + 0.72 * nose.x, y: 0.28 * shoMid.y + 0.72 * nose.y }
      : { x: shoMid.x + (tx / tLen) * u * 1.75, y: shoMid.y + (ty / tLen) * u * 1.75 };
    drawGlowLimb(shoMid, headPos, u * 0.24, u * 0.20, cC);
    ctx.save();
    ctx.shadowColor = cC;
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.arc(headPos.x, headPos.y, u * 0.88, 0, Math.PI * 2);
    ctx.fillStyle = cC + '55';
    ctx.fill();
    ctx.strokeStyle = '#ffffffcc';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  // 4. Full Analytics Kinematic HUD + CoM plumb line on top of Holo stage!
  drawComPlumbLine(rc, true);
  drawKinematicHUD(rc, u, true);

  // 5. Neon ground-strike ripples
  for (const foot of ['left', 'right'] as const) {
    if (!isFootActiveAtFrame(groundContacts, foot, currentFrame)) continue;
    const fp = get(foot === 'left' ? 17 : 20) ?? get(foot === 'left' ? 15 : 16);
    if (!fp) continue;
    const col = foot === 'left' ? cL : cR;
    ctx.save();
    ctx.shadowColor = col;
    ctx.shadowBlur = 14;
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(fp.x, fp.y + 3, u * 1.8, u * 0.52, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.ellipse(fp.x, fp.y + 3, u * 2.9, u * 0.82, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}
