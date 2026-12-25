// ─── Broadcast 2D / 2.5D / 3D Pose & Sprint Overlay Renderers ────────────────
// Pure Canvas2D drawing routines used imperatively by PoseOverlay inside rAF.
// Unified color language with Telemetry:
//   Left  = Emerald (#4ade80)
//   Right = Warm Orange (#fb923c)
//   Core  = Sky / Ceramic (#38bdf8 / #e2e8f0)
//   CoM   = Violet (#a78bfa)

import type { Keypoint } from './usePoseLandmarker';
import type { GroundContactEvent } from '../../useSprintMetrics';
import { LANDMARKS, CONNECTIONS } from './poseConfig';
import {
  liftPoseTo3D,
  project3D,
  depthSort,
  type Camera3D,
  type Vec3,
  type ProjectedPoint,
} from '@/lib/pose3d';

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

const LEFT_IDX = new Set([5, 7, 9, 11, 13, 15, 17, 18, 19]);
const RIGHT_IDX = new Set([6, 8, 10, 12, 14, 16, 20, 21, 22]);

export const PALETTE = {
  left: { base: '#4ade80', hi: '#dcfce7', shade: '#15803d', glow: '#22c55e' },
  right: { base: '#fb923c', hi: '#ffedd5', shade: '#c2410c', glow: '#f97316' },
  core: { base: '#38bdf8', hi: '#e0f2fe', shade: '#0369a1', glow: '#0ea5e9' },
  ceramic: { base: '#cbd5e1', hi: '#f8fafc', shade: '#334155', glow: '#94a3b8' },
  com: { base: '#a78bfa', hi: '#ede9fe', shade: '#5b21b6', glow: '#8b5cf6' },
  holoLeft: { base: '#34d399', hi: '#ecfdf5', shade: '#065f46', glow: '#10b981' },
  holoRight: { base: '#f472b6', hi: '#fdf2f8', shade: '#9d174d', glow: '#ec4899' },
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
function computeBodyUnit(
  get: (idx: number) => Pt2 | null,
): number {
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
    return Math.max(3.5, Math.min(22, Math.hypot(lAnk.x - lHip.x, lAnk.y - lHip.y) / 9));
  }
  if (rHip && rAnk) {
    return Math.max(3.5, Math.min(22, Math.hypot(rAnk.x - rHip.x, rAnk.y - rHip.y) / 9));
  }
  return 8;
}

// ── 3D-shaded anatomically tapered capsule (frustum with spherical endcaps) ───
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

  // Perpendicular 3D cylindrical Phong lighting gradient
  const grad = ctx.createLinearGradient(0, -maxR, 0, maxR);
  grad.addColorStop(0.0, shade);
  grad.addColorStop(0.24, base);
  grad.addColorStop(0.42, hi);
  grad.addColorStop(0.55, base);
  grad.addColorStop(0.85, shade);
  grad.addColorStop(1.0, 'rgba(15,23,42,0.85)');

  // Smooth tapered capsule contour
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
  if (t < 0.35) return '#38bdf8'; // sky (accel start)
  if (t < 0.65) return '#34d399'; // emerald (drive)
  if (t < 0.85) return '#facc15'; // yellow-gold (high speed)
  return '#fb923c'; // orange (peak velocity)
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
    ctx.globalAlpha = 0.15 + 0.75 * age;
    ctx.lineWidth = 1.5 + 2.5 * age;
    if (glow) {
      ctx.shadowColor = col;
      ctx.shadowBlur = 10 * age;
    }
    ctx.stroke();
  }
  ctx.restore();
}

// ── Live joint angle protractor HUD (used in Analytics mode) ─────────────────
function drawAngleArcHUD(
  ctx: CanvasRenderingContext2D,
  a: Pt2 | null,
  b: Pt2 | null,
  c: Pt2 | null,
  color: string,
  radius: number,
  labelPrefix = '',
) {
  if (!a || !b || !c) return;
  const angA = Math.atan2(a.y - b.y, a.x - b.x);
  const angC = Math.atan2(c.y - b.y, c.x - b.x);
  let delta = angC - angA;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;
  const deg = (Math.abs(delta) * 180) / Math.PI;

  ctx.save();
  // Translucent filled wedge
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.arc(b.x, b.y, radius, angA, angC, delta < 0);
  ctx.closePath();
  ctx.fillStyle = color + '28';
  ctx.fill();

  // Crisp arc border
  ctx.beginPath();
  ctx.arc(b.x, b.y, radius, angA, angC, delta < 0);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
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
    color + 'aa',
    color,
    'rgba(9,9,11,0.82)',
    '600 9px "DM Mono", monospace',
  );
}

// ── Check if foot is currently in ground contact at currentFrame ─────────────
function isFootActiveAtFrame(
  contacts: GroundContactEvent[],
  foot: 'left' | 'right',
  frame: number,
): boolean {
  return contacts.some(
    (c) => c.foot === foot && frame >= c.contactFrame && frame <= c.liftFrame,
  );
}

// =============================================================================
// MODE 1: VIDEO — Crisp High-Contrast Pro Broadcast Skeleton over Video
// =============================================================================
export function renderVideoMode(rc: RenderContext2D) {
  const { ctx, kp, toCanvas, isVisible, groundContacts, currentFrame } = rc;
  const get = (idx: number) => (isVisible(idx) ? toCanvas(kp[idx]) : null);
  const u = computeBodyUnit(get);
  const strokeW = Math.max(2, Math.min(4.2, u * 0.28));

  const segColor = (a: number, b: number) => {
    if (LEFT_IDX.has(a) && LEFT_IDX.has(b)) return PALETTE.left.base;
    if (RIGHT_IDX.has(a) && RIGHT_IDX.has(b)) return PALETTE.right.base;
    return PALETTE.core.base;
  };

  // Pass 1: dark contrast halo so skeleton reads cleanly on bright OR dark tracks
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [a, b] of CONNECTIONS) {
    if (!isVisible(a) || !isVisible(b)) continue;
    const pa = toCanvas(kp[a]);
    const pb = toCanvas(kp[b]);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.strokeStyle = 'rgba(0,0,0,0.62)';
    ctx.lineWidth = strokeW + 2.4;
    ctx.stroke();
  }

  // Pass 2: crisp bilateral color strokes
  for (const [a, b] of CONNECTIONS) {
    if (!isVisible(a) || !isVisible(b)) continue;
    const pa = toCanvas(kp[a]);
    const pb = toCanvas(kp[b]);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.strokeStyle = segColor(a, b);
    ctx.lineWidth = strokeW;
    ctx.stroke();
  }
  ctx.restore();

  // Pass 3: precision ring-and-core joint nodes
  const nodeR = Math.max(3, Math.min(5.5, u * 0.42));
  for (const lmDef of LANDMARKS) {
    if (!isVisible(lmDef.index)) continue;
    const { x, y } = toCanvas(kp[lmDef.index]);
    const col = LEFT_IDX.has(lmDef.index)
      ? PALETTE.left.base
      : RIGHT_IDX.has(lmDef.index)
        ? PALETTE.right.base
        : lmDef.region === 'face'
          ? PALETTE.com.base
          : PALETTE.core.base;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, nodeR + 1.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(9,9,11,0.82)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, nodeR, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, nodeR * 0.4, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  }

  // Pass 4: live stance pulse ring under active foot during ground contact
  for (const foot of ['left', 'right'] as const) {
    if (!isFootActiveAtFrame(groundContacts, foot, currentFrame)) continue;
    const footPt = get(foot === 'left' ? 17 : 20) ?? get(foot === 'left' ? 15 : 16);
    if (!footPt) continue;
    const col = foot === 'left' ? PALETTE.left.base : PALETTE.right.base;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.6;
    ctx.shadowColor = col;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.ellipse(footPt.x, footPt.y + 2, u * 1.4, u * 0.45, 0, 0, Math.PI * 2);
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

  // Subtle studio scrim so the sculpted 2.5D figure pops cleanly over the video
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

  const shoMid = lSho && rSho
    ? { x: 0.5 * (lSho.x + rSho.x), y: 0.5 * (lSho.y + rSho.y) }
    : (lSho ?? rSho);
  const hipMid = lHip && rHip
    ? { x: 0.5 * (lHip.x + rHip.x), y: 0.5 * (lHip.y + rHip.y) }
    : (lHip ?? rHip);

  // Soft cast ground shadow directly beneath athlete
  const feet = [lToe, rToe, lHeel, rHeel, lAnk, rAnk].filter((p): p is Pt2 => p !== null);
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

  // Near vs far side ordering: for LTR (+1), Right faces camera; for RTL (-1), Left faces camera
  const nearIsRight = forwardSign === 1;
  const drawSide = (side: 'left' | 'right', isNear: boolean) => {
    const pal = side === 'left' ? PALETTE.left : PALETTE.right;
    const armPal = isNear ? PALETTE.ceramic : { base: '#94a3b8', hi: '#cbd5e1', shade: '#1e293b' };
    const alpha = isNear ? 0.98 : 0.72;
    const hip = side === 'left' ? lHip : rHip;
    const kne = side === 'left' ? lKne : rKne;
    const ank = side === 'left' ? lAnk : rAnk;
    const heel = side === 'left' ? lHeel : rHeel;
    const toe = side === 'left' ? lToe : rToe;
    const sho = side === 'left' ? lSho : rSho;
    const elb = side === 'left' ? lElb : rElb;
    const wri = side === 'left' ? lWri : rWri;

    // Leg: tapered thigh + calf + foot wedge + 3D spherical joints
    drawTaperedCapsule3D(ctx, hip, kne, u * 0.95, u * 0.58, pal.base, pal.hi, pal.shade, alpha);
    drawTaperedCapsule3D(ctx, kne, ank, u * 0.56, u * 0.34, pal.base, pal.hi, pal.shade, alpha);
    drawFootWedge(ctx, ank, heel, toe, u, pal.base, pal.hi, pal.shade, alpha);
    drawJointSphere3D(ctx, kne, u * 0.55, pal.base, pal.hi, pal.shade, alpha);
    drawJointSphere3D(ctx, ank, u * 0.34, pal.base, pal.hi, pal.shade, alpha);

    // Arm: tapered upper arm + forearm + wrist sphere
    drawTaperedCapsule3D(ctx, sho, elb, u * 0.54, u * 0.40, armPal.base, armPal.hi, armPal.shade, alpha);
    drawTaperedCapsule3D(ctx, elb, wri, u * 0.38, u * 0.26, armPal.base, armPal.hi, armPal.shade, alpha);
    drawJointSphere3D(ctx, elb, u * 0.40, armPal.base, armPal.hi, armPal.shade, alpha);
    drawJointSphere3D(ctx, wri, u * 0.28, armPal.base, armPal.hi, armPal.shade, alpha);
  };

  // 1. Far side first
  drawSide(nearIsRight ? 'left' : 'right', false);

  // 2. Sculpted 3D Torso (tapered ribcage + pelvis + neck + shaded head)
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
    // Neck + 3D spherical head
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

  // 3. Near side on top
  drawSide(nearIsRight ? 'right' : 'left', true);
}

// =============================================================================
// MODE 3: ANALYTICS — Broadcast Kinematic HUD over Full Video
// =============================================================================
export function renderAnalyticsMode(rc: RenderContext2D) {
  const { ctx, kp, toCanvas, isVisible, forwardSign, comTrail, currentFrame } = rc;
  const get = (idx: number) => (isVisible(idx) ? toCanvas(kp[idx]) : null);
  const u = computeBodyUnit(get);

  // 1. Velocity-colored CoM motion ribbon trailing behind athlete
  drawComMotionRibbon(ctx, comTrail, currentFrame, toCanvas, false);

  // 2. Crisp bilateral vector skeleton
  renderVideoMode(rc);

  // 3. On-body live joint angle protractors (near-side knee, hip, torso inclination)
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
  drawAngleArcHUD(ctx, nHip, nKne, nAnk, nearCol, arcR);
  drawAngleArcHUD(ctx, fHip, fKne, fAnk, farCol, arcR * 0.85);

  // Torso inclination from horizontal (shoMid -> hipMid)
  const shoMid = get(5) && get(6)
    ? { x: 0.5 * (get(5)!.x + get(6)!.x), y: 0.5 * (get(5)!.y + get(6)!.y) }
    : nSho;
  const hipMid = get(11) && get(12)
    ? { x: 0.5 * (get(11)!.x + get(12)!.x), y: 0.5 * (get(11)!.y + get(12)!.y) }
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
    drawAngleArcHUD(ctx, shoMid, hipMid, horizRef, PALETTE.core.base, arcR * 1.05, 'T ');

    // Vertical CoM plumb line down to ground plane
    const feet = [get(17), get(20), get(15), get(16)].filter((p): p is Pt2 => p !== null);
    if (feet.length > 0) {
      const floorY = Math.max(...feet.map((p) => p.y));
      ctx.save();
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.55)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(hipMid.x, hipMid.y);
      ctx.lineTo(hipMid.x, floorY + 6);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(hipMid.x, floorY + 2, 3, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.com.base;
      ctx.fill();
      ctx.restore();
    }
  }
}

// =============================================================================
// MODE 4: HOLO — Futuristic Studio Blueprint with Luminous Volumetric Glow
// =============================================================================
export function renderHoloMode(rc: RenderContext2D) {
  const { ctx, cw, ch, kp, toCanvas, isVisible, comTrail, currentFrame, groundContacts } = rc;
  const get = (idx: number) => (isVisible(idx) ? toCanvas(kp[idx]) : null);

  // Deep radial studio blueprint backdrop
  ctx.save();
  const bg = ctx.createRadialGradient(cw * 0.5, ch * 0.45, 20, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.75);
  bg.addColorStop(0, '#0f172a');
  bg.addColorStop(0.55, '#090d16');
  bg.addColorStop(1, '#04060a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cw, ch);

  // Subtle perspective floor grid at bottom 28% of viewport
  const horizonY = ch * 0.68;
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.11)';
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

  // Glowing CoM trail
  drawComMotionRibbon(ctx, comTrail, currentFrame, toCanvas, true);

  const u = computeBodyUnit(get);

  const drawGlowLimb = (pa: Pt2 | null, pb: Pt2 | null, rA: number, rB: number, col: string) => {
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

    // Inner energy core filament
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
  const shoMid = lSho && rSho ? { x: 0.5 * (lSho.x + rSho.x), y: 0.5 * (lSho.y + rSho.y) } : (lSho ?? rSho);
  const hipMid = lHip && rHip ? { x: 0.5 * (lHip.x + rHip.x), y: 0.5 * (lHip.y + rHip.y) } : (lHip ?? rHip);

  const cL = PALETTE.holoLeft.base;
  const cR = PALETTE.holoRight.base;
  const cC = PALETTE.holoCore.base;

  drawGlowLimb(shoMid, hipMid, u * 0.95, u * 0.72, cC);
  drawGlowLimb(lSho, rSho, u * 0.38, u * 0.38, cC);
  drawGlowLimb(lHip, rHip, u * 0.38, u * 0.38, cC);
  drawGlowLimb(lSho, lElb, u * 0.45, u * 0.34, cC);
  drawGlowLimb(lElb, lWri, u * 0.32, u * 0.22, cC);
  drawGlowLimb(rSho, rElb, u * 0.45, u * 0.34, cC);
  drawGlowLimb(rElb, rWri, u * 0.32, u * 0.22, cC);
  drawGlowLimb(lHip, lKne, u * 0.78, u * 0.48, cL);
  drawGlowLimb(lKne, lAnk, u * 0.46, u * 0.28, cL);
  drawGlowLimb(lHeel, lToe, u * 0.26, u * 0.22, cL);
  drawGlowLimb(rHip, rKne, u * 0.78, u * 0.48, cR);
  drawGlowLimb(rKne, rAnk, u * 0.46, u * 0.28, cR);
  drawGlowLimb(rHeel, rToe, u * 0.26, u * 0.22, cR);

  if (nose) {
    ctx.save();
    ctx.shadowColor = cC;
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.arc(nose.x, nose.y, u * 0.92, 0, Math.PI * 2);
    ctx.fillStyle = cC + '88';
    ctx.fill();
    ctx.strokeStyle = '#ffffffcc';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  // Neon ground-strike ripples
  for (const foot of ['left', 'right'] as const) {
    if (!isFootActiveAtFrame(groundContacts, foot, currentFrame)) continue;
    const fp = get(foot === 'left' ? 17 : 20) ?? get(foot === 'left' ? 15 : 16);
    if (!fp) continue;
    const col = foot === 'left' ? cL : cR;
    ctx.save();
    ctx.shadowColor = col;
    ctx.shadowBlur = 14;
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(fp.x, fp.y + 3, u * 1.9, u * 0.55, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.ellipse(fp.x, fp.y + 3, u * 3.0, u * 0.85, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

// =============================================================================
// MODE 5: 3D — Interactive Orbitable 3D Anatomical Mannequin & Virtual Track
// =============================================================================
export function render3DMode(
  rc: RenderContext2D,
  camera: Camera3D,
) {
  const { ctx, cw, ch, kp, forwardSign, currentFrame, groundContacts, comTrail } = rc;

  // 1. Studio 3D sky-to-floor radial backdrop
  ctx.save();
  const bg = ctx.createRadialGradient(cw * 0.5, ch * 0.38, 10, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.78);
  bg.addColorStop(0, '#131c2e');
  bg.addColorStop(0.55, '#0a0f1a');
  bg.addColorStop(1, '#05070c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cw, ch);
  ctx.restore();

  const lifted = liftPoseTo3D(kp, forwardSign, 0.35);
  if (!lifted) return;

  const cx = cw * 0.5;
  const cy = ch * 0.53;
  const vpScale = Math.min(cw, ch) / 520;
  const proj = (pt: Vec3): ProjectedPoint | null =>
    project3D(pt, camera, cx, cy, vpScale, 1.35);

  // 2. 3D Virtual Track Floor Grid (glides smoothly beneath runner based on originX)
  const trackShift = (((lifted.originX * forwardSign) / lifted.scalePx) % 1 + 1) % 1;
  ctx.save();
  // Running lane tinted strip (z in [-0.9, +0.9])
  const laneCorners = [
    proj({ x: -5.5, y: 0, z: -0.95 }),
    proj({ x: 5.5, y: 0, z: -0.95 }),
    proj({ x: 5.5, y: 0, z: 0.95 }),
    proj({ x: -5.5, y: 0, z: 0.95 }),
  ];
  if (laneCorners.every((c) => c !== null)) {
    ctx.beginPath();
    ctx.moveTo(laneCorners[0]!.x, laneCorners[0]!.y);
    for (let k = 1; k < 4; k++) ctx.lineTo(laneCorners[k]!.x, laneCorners[k]!.y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.045)';
    ctx.fill();
  }

  // Longitudinal lane lines (along X)
  for (let zi = -4; zi <= 4; zi++) {
    const z = zi * 0.55;
    const pA = proj({ x: -5.5, y: 0, z });
    const pB = proj({ x: 5.5, y: 0, z });
    if (!pA || !pB) continue;
    ctx.beginPath();
    ctx.moveTo(pA.x, pA.y);
    ctx.lineTo(pB.x, pB.y);
    ctx.strokeStyle =
      Math.abs(zi) === 2
        ? 'rgba(56, 189, 248, 0.28)'
        : zi === 0
          ? 'rgba(148, 163, 184, 0.22)'
          : 'rgba(148, 163, 184, 0.09)';
    ctx.lineWidth = Math.abs(zi) === 2 ? 1.4 : 0.9;
    ctx.stroke();
  }

  // Transverse distance tick lines (scrolling smoothly as runner progresses!)
  for (let xi = -5; xi <= 6; xi++) {
    const x = xi - trackShift;
    const pA = proj({ x, y: 0, z: -2.2 });
    const pB = proj({ x, y: 0, z: 2.2 });
    if (!pA || !pB) continue;
    const fade = Math.max(0.05, 1 - Math.abs(x) / 6.2);
    ctx.beginPath();
    ctx.moveTo(pA.x, pA.y);
    ctx.lineTo(pB.x, pB.y);
    ctx.strokeStyle = `rgba(148, 163, 184, ${(0.18 * fade).toFixed(3)})`;
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }
  ctx.restore();

  // 3. Soft 3D contact shadow on track floor beneath CoM
  if (lifted.com) {
    const shadowCenter = proj({ x: lifted.com.x, y: 0, z: 0 });
    if (shadowCenter) {
      const rx = 0.55 * shadowCenter.perspScale;
      const ry = Math.max(4, rx * Math.max(0.18, Math.sin(Math.abs(camera.pitch))));
      ctx.save();
      const sg = ctx.createRadialGradient(
        shadowCenter.x,
        shadowCenter.y,
        rx * 0.1,
        shadowCenter.x,
        shadowCenter.y,
        rx,
      );
      sg.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
      sg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(shadowCenter.x, shadowCenter.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 4. 3D Ground Contact Ripple Rings on virtual track floor
  for (const foot of ['left', 'right'] as const) {
    if (!isFootActiveAtFrame(groundContacts, foot, currentFrame)) continue;
    const foot3 = lifted.joints.get(foot === 'left' ? 17 : 20) ?? lifted.joints.get(foot === 'left' ? 15 : 16);
    if (!foot3) continue;
    const ringC = proj({ x: foot3.x, y: 0.01, z: foot3.z });
    if (!ringC) continue;
    const col = foot === 'left' ? PALETTE.left.base : PALETTE.right.base;
    const rx = 0.28 * ringC.perspScale;
    const ry = Math.max(3, rx * Math.max(0.22, Math.sin(Math.abs(camera.pitch))));
    ctx.save();
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 12;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(ringC.x, ringC.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.ellipse(ringC.x, ringC.y, rx * 1.6, ry * 1.6, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 5. 3D Luminous CoM Motion Ribbon trailing behind athlete
  if (comTrail && comTrail.length > 2) {
    const startF = Math.max(0, currentFrame - 35);
    const endF = Math.min(comTrail.length - 1, currentFrame);
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = startF + 1; i <= endF; i++) {
      const a2 = comTrail[i - 1];
      const b2 = comTrail[i];
      if (a2.x == null || a2.y == null || b2.x == null || b2.y == null) continue;
      const pA = proj({
        x: ((a2.x - lifted.originX) * forwardSign) / lifted.scalePx,
        y: (lifted.originY - a2.y) / lifted.scalePx,
        z: 0,
      });
      const pB = proj({
        x: ((b2.x - lifted.originX) * forwardSign) / lifted.scalePx,
        y: (lifted.originY - b2.y) / lifted.scalePx,
        z: 0,
      });
      if (!pA || !pB) continue;
      const age = (i - startF) / Math.max(1, endF - startF);
      const col = speedColor(b2.speed ?? 6);
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.12 + 0.75 * age;
      ctx.lineWidth = 1.2 + 2.4 * age;
      ctx.stroke();
    }
    ctx.restore();
  }

  // 6. Build Z-sorted 3D anatomical primitives (painter's algorithm!)
  type DrawItem = { depth: number; draw: () => void };
  const items: DrawItem[] = [];

  const addCapsule3D = (
    a: Vec3 | undefined | null,
    b: Vec3 | undefined | null,
    rA: number,
    rB: number,
    pal: { base: string; hi: string; shade: string },
  ) => {
    if (!a || !b) return;
    const pa = proj(a);
    const pb = proj(b);
    if (!pa || !pb) return;
    const depth = 0.5 * (pa.depth + pb.depth);
    items.push({
      depth,
      draw: () =>
        drawTaperedCapsule3D(
          ctx,
          pa,
          pb,
          rA * pa.perspScale,
          rB * pb.perspScale,
          pal.base,
          pal.hi,
          pal.shade,
          0.98,
        ),
    });
  };

  const addSphere3D = (
    p: Vec3 | undefined | null,
    r: number,
    pal: { base: string; hi: string; shade: string },
  ) => {
    if (!p) return;
    const pp = proj(p);
    if (!pp) return;
    items.push({
      depth: pp.depth - 0.01,
      draw: () => drawJointSphere3D(ctx, pp, r * pp.perspScale, pal.base, pal.hi, pal.shade, 0.98),
    });
  };

  const addFoot3D = (
    ank: Vec3 | undefined,
    heel: Vec3 | undefined,
    toe: Vec3 | undefined,
    pal: { base: string; hi: string; shade: string },
  ) => {
    if (!ank || (!heel && !toe)) return;
    const pA = proj(ank);
    const pH = heel ? proj(heel) : pA;
    const pT = toe ? proj(toe) : pA;
    if (!pA || !pH || !pT) return;
    const depth = (pA.depth + pH.depth + pT.depth) / 3;
    items.push({
      depth,
      draw: () =>
        drawFootWedge(ctx, pA, pH, pT, 0.14 * pA.perspScale, pal.base, pal.hi, pal.shade, 0.98),
    });
  };

  const j = lifted.joints;

  // Sculpted 3D Torso Quad (ribcage + pelvis)
  const lSho3 = j.get(5), rSho3 = j.get(6), lHip3 = j.get(11), rHip3 = j.get(12);
  if (lSho3 && rSho3 && lHip3 && rHip3) {
    const pLS = proj(lSho3), pRS = proj(rSho3), pLH = proj(lHip3), pRH = proj(rHip3);
    if (pLS && pRS && pLH && pRH) {
      const depth = 0.25 * (pLS.depth + pRS.depth + pLH.depth + pRH.depth);
      items.push({
        depth,
        draw: () => {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(pLS.x, pLS.y);
          ctx.lineTo(pRS.x, pRS.y);
          ctx.lineTo(pRH.x, pRH.y);
          ctx.lineTo(pLH.x, pLH.y);
          ctx.closePath();
          const minY = Math.min(pLS.y, pRS.y, pLH.y, pRH.y);
          const maxY = Math.max(pLS.y, pRS.y, pLH.y, pRH.y);
          const g = ctx.createLinearGradient(0, minY, 0, maxY + 1);
          g.addColorStop(0, PALETTE.core.hi);
          g.addColorStop(0.45, PALETTE.core.base);
          g.addColorStop(1, PALETTE.core.shade);
          ctx.fillStyle = g;
          ctx.globalAlpha = 0.92;
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.45)';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.restore();
        },
      });
    }
  } else {
    addCapsule3D(lifted.shoMid, lifted.hipMid, 0.22, 0.17, PALETTE.core);
  }

  // Spine core, collar, pelvis bars, neck & head
  addCapsule3D(lifted.shoMid, lifted.hipMid, 0.16, 0.14, PALETTE.core);
  addCapsule3D(lSho3, rSho3, 0.11, 0.11, PALETTE.core);
  addCapsule3D(lHip3, rHip3, 0.12, 0.12, PALETTE.core);
  addCapsule3D(lifted.shoMid, lifted.neck, 0.08, 0.07, PALETTE.ceramic);
  addSphere3D(lifted.headCenter, 0.19, PALETTE.ceramic);

  // Left leg (Emerald)
  addCapsule3D(j.get(11), j.get(13), 0.145, 0.095, PALETTE.left);
  addCapsule3D(j.get(13), j.get(15), 0.092, 0.058, PALETTE.left);
  addFoot3D(j.get(15), j.get(19), j.get(17), PALETTE.left);
  addSphere3D(j.get(11), 0.11, PALETTE.left);
  addSphere3D(j.get(13), 0.09, PALETTE.left);
  addSphere3D(j.get(15), 0.06, PALETTE.left);

  // Right leg (Warm Orange)
  addCapsule3D(j.get(12), j.get(14), 0.145, 0.095, PALETTE.right);
  addCapsule3D(j.get(14), j.get(16), 0.092, 0.058, PALETTE.right);
  addFoot3D(j.get(16), j.get(22), j.get(20), PALETTE.right);
  addSphere3D(j.get(12), 0.11, PALETTE.right);
  addSphere3D(j.get(14), 0.09, PALETTE.right);
  addSphere3D(j.get(16), 0.06, PALETTE.right);

  // Left & Right arms (Ceramic slate with bilateral shoulder caps)
  addCapsule3D(j.get(5), j.get(7), 0.09, 0.068, PALETTE.ceramic);
  addCapsule3D(j.get(7), j.get(9), 0.064, 0.045, PALETTE.ceramic);
  addSphere3D(j.get(5), 0.095, PALETTE.core);
  addSphere3D(j.get(7), 0.068, PALETTE.ceramic);
  addSphere3D(j.get(9), 0.05, PALETTE.ceramic);

  addCapsule3D(j.get(6), j.get(8), 0.09, 0.068, PALETTE.ceramic);
  addCapsule3D(j.get(8), j.get(10), 0.064, 0.045, PALETTE.ceramic);
  addSphere3D(j.get(6), 0.095, PALETTE.core);
  addSphere3D(j.get(8), 0.068, PALETTE.ceramic);
  addSphere3D(j.get(10), 0.05, PALETTE.ceramic);

  // Draw all 3D primitives strictly back-to-front
  for (const item of depthSort(items, (it) => it.depth)) {
    item.draw();
  }
}
