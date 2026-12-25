// ─── Interactive Sculpted Canvas2D 3D Fallback Renderer ──────────────────────
// Automatically takes over inside ThreePoseViewport if WebGL is unavailable or
// loses context — provides full 360° drag orbit, smooth mouse-wheel zoom,
// right-drag pan, camera presets, scrolling 3D track, cast shadow, sculpted
// 3D Phong-shaded athlete, contact ripples, and velocity-colored CoM ribbon.

import type { Keypoint } from './usePoseLandmarker';
import type { GroundContactEvent } from '../../useSprintMetrics';
import { PALETTE, type ComTrailPoint } from './poseRenderers';
import {
  liftPoseTo3D,
  project3D,
  depthSort,
  CAMERA_PRESETS,
  type Camera3D,
  type CameraPresetKey,
  type Vec3,
  type ProjectedPoint,
} from '@/lib/pose3d';

type Pt2 = { x: number; y: number };

export interface Canvas3DState {
  camera: Camera3D;
  panX: number;
  panY: number;
}

export function createInitialCanvas3DState(): Canvas3DState {
  return {
    camera: { ...CAMERA_PRESETS.chase },
    panX: 0,
    panY: 0,
  };
}

function speedColor(v: number): string {
  const t = Math.max(0, Math.min(1, v / 11));
  if (t < 0.35) return '#38bdf8';
  if (t < 0.65) return '#34d399';
  if (t < 0.85) return '#facc15';
  return '#fb923c';
}

function drawCapsule3D(
  ctx: CanvasRenderingContext2D,
  pa: Pt2,
  pb: Pt2,
  rA: number,
  rB: number,
  pal: { base: string; hi: string; shade: string },
) {
  const dx = pb.x - pa.x;
  const dy = pb.y - pa.y;
  const len = Math.hypot(dx, dy);
  if (len < 1.5) return;
  const maxR = Math.max(rA, rB, 1);

  ctx.save();
  ctx.translate(pa.x, pa.y);
  ctx.rotate(Math.atan2(dy, dx));
  const grad = ctx.createLinearGradient(0, -maxR, 0, maxR);
  grad.addColorStop(0.0, pal.shade);
  grad.addColorStop(0.24, pal.base);
  grad.addColorStop(0.42, pal.hi);
  grad.addColorStop(0.58, pal.base);
  grad.addColorStop(0.88, pal.shade);
  grad.addColorStop(1.0, 'rgba(15,23,42,0.85)');

  ctx.beginPath();
  ctx.arc(0, 0, rA, Math.PI / 2, (3 * Math.PI) / 2);
  ctx.lineTo(len, -rB);
  ctx.arc(len, 0, rB, -Math.PI / 2, Math.PI / 2);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.42)';
  ctx.lineWidth = Math.max(0.75, maxR * 0.1);
  ctx.stroke();
  ctx.restore();
}

function drawSphere3D(
  ctx: CanvasRenderingContext2D,
  p: Pt2,
  r: number,
  pal: { base: string; hi: string; shade: string },
) {
  if (r < 1) return;
  ctx.save();
  const grad = ctx.createRadialGradient(
    p.x - r * 0.32,
    p.y - r * 0.35,
    r * 0.1,
    p.x,
    p.y,
    r,
  );
  grad.addColorStop(0, pal.hi);
  grad.addColorStop(0.48, pal.base);
  grad.addColorStop(1, pal.shade);
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.42)';
  ctx.lineWidth = Math.max(0.7, r * 0.11);
  ctx.stroke();
  ctx.restore();
}

function drawFoot3D(
  ctx: CanvasRenderingContext2D,
  pA: Pt2,
  pH: Pt2,
  pT: Pt2,
  pal: { base: string; hi: string; shade: string },
) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pA.x, pA.y);
  ctx.lineTo(pH.x, pH.y);
  ctx.lineTo(pT.x, pT.y);
  ctx.closePath();
  const minY = Math.min(pA.y, pH.y, pT.y);
  const maxY = Math.max(pA.y, pH.y, pT.y);
  const grad = ctx.createLinearGradient(0, minY, 0, maxY + 1);
  grad.addColorStop(0, pal.hi);
  grad.addColorStop(0.5, pal.base);
  grad.addColorStop(1, pal.shade);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();
}

export function renderCanvas3DFrame(opts: {
  canvas: HTMLCanvasElement;
  kp: Keypoint[];
  forwardSign: 1 | -1;
  currentFrame: number;
  groundContacts: GroundContactEvent[];
  comTrail?: ComTrailPoint[];
  state: Canvas3DState;
}) {
  const { canvas, kp, forwardSign, currentFrame, groundContacts, comTrail, state } =
    opts;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const cw = canvas.offsetWidth || 640;
  const ch = canvas.offsetHeight || 400;
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }

  // Deep studio radial backdrop
  const bg = ctx.createRadialGradient(
    cw * 0.5,
    ch * 0.38,
    10,
    cw * 0.5,
    ch * 0.5,
    Math.max(cw, ch) * 0.78,
  );
  bg.addColorStop(0, '#131c2e');
  bg.addColorStop(0.55, '#0a0f1a');
  bg.addColorStop(1, '#05070c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cw, ch);

  const lifted = liftPoseTo3D(kp, forwardSign, 0.35);
  if (!lifted) return;

  const cx = cw * 0.5 + state.panX;
  const cy = ch * 0.54 + state.panY;
  const vpScale = Math.min(cw, ch) / 500;
  const proj = (pt: Vec3): ProjectedPoint | null =>
    project3D(pt, state.camera, cx, cy, vpScale, 1.32);

  // 1. Scrolling 3D virtual athletics track floor
  const trackShift = (((lifted.originX * forwardSign) / lifted.scalePx) % 1 + 1) % 1;
  ctx.save();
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
    ctx.fillStyle = 'rgba(56, 189, 248, 0.05)';
    ctx.fill();
  }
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
        ? 'rgba(56, 189, 248, 0.32)'
        : zi === 0
          ? 'rgba(148, 163, 184, 0.22)'
          : 'rgba(148, 163, 184, 0.10)';
    ctx.lineWidth = Math.abs(zi) === 2 ? 1.5 : 0.9;
    ctx.stroke();
  }
  for (let xi = -5; xi <= 6; xi++) {
    const x = xi - trackShift;
    const pA = proj({ x, y: 0, z: -2.2 });
    const pB = proj({ x, y: 0, z: 2.2 });
    if (!pA || !pB) continue;
    const fade = Math.max(0.05, 1 - Math.abs(x) / 6.2);
    ctx.beginPath();
    ctx.moveTo(pA.x, pA.y);
    ctx.lineTo(pB.x, pB.y);
    ctx.strokeStyle = `rgba(226, 232, 240, ${(0.2 * fade).toFixed(3)})`;
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }
  ctx.restore();

  // 2. Soft 3D cast ground shadow + CoM plumb line
  if (lifted.com) {
    const shadowC = proj({ x: lifted.com.x, y: 0, z: 0 });
    const comP = proj(lifted.com);
    if (shadowC) {
      const rx = 0.55 * shadowC.perspScale;
      const ry = Math.max(4, rx * Math.max(0.18, Math.sin(Math.abs(state.camera.pitch))));
      ctx.save();
      const sg = ctx.createRadialGradient(shadowC.x, shadowC.y, rx * 0.1, shadowC.x, shadowC.y, rx);
      sg.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
      sg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(shadowC.x, shadowC.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      if (comP) {
        ctx.strokeStyle = 'rgba(167, 139, 250, 0.6)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(comP.x, comP.y);
        ctx.lineTo(shadowC.x, shadowC.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }
  }

  // 3. 3D Ground Contact Ripple Rings on virtual track surface
  for (const foot of ['left', 'right'] as const) {
    const active = groundContacts.some(
      (c) =>
        c.foot === foot &&
        currentFrame >= c.contactFrame &&
        currentFrame <= c.liftFrame,
    );
    if (!active) continue;
    const fPt =
      lifted.joints.get(foot === 'left' ? 17 : 20) ??
      lifted.joints.get(foot === 'left' ? 15 : 16);
    if (!fPt) continue;
    const ringC = proj({ x: fPt.x, y: 0.01, z: fPt.z });
    if (!ringC) continue;
    const col = foot === 'left' ? PALETTE.left.base : PALETTE.right.base;
    const rx = 0.28 * ringC.perspScale;
    const ry = Math.max(3, rx * Math.max(0.22, Math.sin(Math.abs(state.camera.pitch))));
    ctx.save();
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 12;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(ringC.x, ringC.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.4;
    ctx.beginPath();
    ctx.ellipse(ringC.x, ringC.y, rx * 1.6, ry * 1.6, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 4. Velocity-colored 3D CoM trajectory ribbon
  if (comTrail && comTrail.length > 2) {
    const startF = Math.max(0, currentFrame - 38);
    const endF = Math.min(comTrail.length - 1, currentFrame);
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = startF + 1; i <= endF; i++) {
      const a2 = comTrail[i - 1];
      const b2 = comTrail[i];
      if (a2.x == null || a2.y == null || b2.x == null || b2.y == null) continue;
      const pA = proj({
        x: ((a2.x - lifted.originX) * forwardSign) / lifted.scalePx,
        y: Math.max(0.05, (lifted.originY - a2.y) / lifted.scalePx),
        z: 0,
      });
      const pB = proj({
        x: ((b2.x - lifted.originX) * forwardSign) / lifted.scalePx,
        y: Math.max(0.05, (lifted.originY - b2.y) / lifted.scalePx),
        z: 0,
      });
      if (!pA || !pB) continue;
      const age = (i - startF) / Math.max(1, endF - startF);
      const col = speedColor(b2.speed ?? 6);
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.14 + 0.78 * age;
      ctx.lineWidth = 1.2 + 2.4 * age;
      ctx.stroke();
    }
    ctx.restore();
  }

  // 5. Z-sorted 3D Phong-shaded sculpted athlete
  type DrawItem = { depth: number; draw: () => void };
  const items: DrawItem[] = [];

  const addLimb = (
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
    items.push({
      depth: 0.5 * (pa.depth + pb.depth),
      draw: () => drawCapsule3D(ctx, pa, pb, rA * pa.perspScale, rB * pb.perspScale, pal),
    });
  };
  const addJoint = (
    p: Vec3 | undefined | null,
    r: number,
    pal: { base: string; hi: string; shade: string },
  ) => {
    if (!p) return;
    const pp = proj(p);
    if (!pp) return;
    items.push({
      depth: pp.depth - 0.01,
      draw: () => drawSphere3D(ctx, pp, r * pp.perspScale, pal),
    });
  };
  const addFoot = (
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
    items.push({
      depth: (pA.depth + pH.depth + pT.depth) / 3,
      draw: () => drawFoot3D(ctx, pA, pH, pT, pal),
    });
  };

  const j = lifted.joints;
  const lSho3 = j.get(5), rSho3 = j.get(6), lHip3 = j.get(11), rHip3 = j.get(12);
  if (lSho3 && rSho3 && lHip3 && rHip3) {
    const pLS = proj(lSho3), pRS = proj(rSho3), pLH = proj(lHip3), pRH = proj(rHip3);
    if (pLS && pRS && pLH && pRH) {
      items.push({
        depth: 0.25 * (pLS.depth + pRS.depth + pLH.depth + pRH.depth),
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
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.45)';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.restore();
        },
      });
    }
  }
  addLimb(lifted.shoMid, lifted.hipMid, 0.19, 0.15, PALETTE.core);
  addLimb(lSho3, rSho3, 0.11, 0.11, PALETTE.core);
  addLimb(lHip3, rHip3, 0.12, 0.12, PALETTE.core);
  addLimb(lifted.shoMid, lifted.neck, 0.08, 0.07, PALETTE.ceramic);
  addJoint(lifted.headCenter, 0.19, PALETTE.ceramic);

  // Left leg (Emerald)
  addLimb(j.get(11), j.get(13), 0.145, 0.092, PALETTE.left);
  addLimb(j.get(13), j.get(15), 0.092, 0.056, PALETTE.left);
  addFoot(j.get(15), j.get(19), j.get(17), PALETTE.left);
  addJoint(j.get(11), 0.11, PALETTE.left);
  addJoint(j.get(13), 0.09, PALETTE.left);
  addJoint(j.get(15), 0.06, PALETTE.left);

  // Right leg (Warm Orange)
  addLimb(j.get(12), j.get(14), 0.145, 0.092, PALETTE.right);
  addLimb(j.get(14), j.get(16), 0.092, 0.056, PALETTE.right);
  addFoot(j.get(16), j.get(22), j.get(20), PALETTE.right);
  addJoint(j.get(12), 0.11, PALETTE.right);
  addJoint(j.get(14), 0.09, PALETTE.right);
  addJoint(j.get(16), 0.06, PALETTE.right);

  // Arms (Ceramic)
  addLimb(j.get(5), j.get(7), 0.09, 0.068, PALETTE.ceramic);
  addLimb(j.get(7), j.get(9), 0.065, 0.045, PALETTE.ceramic);
  addJoint(j.get(5), 0.095, PALETTE.core);
  addJoint(j.get(7), 0.068, PALETTE.ceramic);
  addJoint(j.get(9), 0.052, PALETTE.ceramic);

  addLimb(j.get(6), j.get(8), 0.09, 0.068, PALETTE.ceramic);
  addLimb(j.get(8), j.get(10), 0.065, 0.045, PALETTE.ceramic);
  addJoint(j.get(6), 0.095, PALETTE.core);
  addJoint(j.get(8), 0.068, PALETTE.ceramic);
  addJoint(j.get(10), 0.052, PALETTE.ceramic);

  // CoM sphere
  addJoint(lifted.com, 0.065, PALETTE.com);

  for (const item of depthSort(items, (it) => it.depth)) {
    item.draw();
  }
}

export function applyCanvas3DPreset(state: Canvas3DState, preset: CameraPresetKey) {
  state.camera = { ...CAMERA_PRESETS[preset] };
  state.panX = 0;
  state.panY = 0;
}
