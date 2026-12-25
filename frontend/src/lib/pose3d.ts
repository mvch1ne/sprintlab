// ─── Pure 2D → 3D Anatomical Lifting & Perspective Camera Engine ──────────────
// Framework-free (zero React/DOM imports) so it can be unit-tested cleanly and
// run imperatively inside PoseOverlay's 60–144 fps rAF loop.

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Keypoint2D {
  x: number;
  y: number;
  score: number;
}

export interface Camera3D {
  /** Horizontal orbit angle in radians (0 = pure side view, negative = rear 3/4 chase). */
  yaw: number;
  /** Vertical elevation angle in radians (0 = level, positive = looking down from above). */
  pitch: number;
  /** Camera distance from target in torso-length units. */
  distance: number;
  /** Focal length multiplier (px at 1.0 viewport scale). */
  fov: number;
}

export type CameraPresetKey = 'side' | 'chase' | 'front' | 'top';

export const CAMERA_PRESETS: Record<CameraPresetKey, Camera3D> = {
  side: { yaw: 0, pitch: 0.1, distance: 5.1, fov: 560 },
  chase: { yaw: -0.58, pitch: 0.22, distance: 5.0, fov: 560 },
  front: { yaw: 0.62, pitch: 0.18, distance: 5.0, fov: 560 },
  top: { yaw: -0.15, pitch: 1.05, distance: 5.6, fov: 560 },
};

export interface ProjectedPoint {
  x: number;
  y: number;
  /** Camera-space depth (larger = further away). */
  depth: number;
  /** Perspective scale factor (focal / depth). */
  perspScale: number;
}

export interface LiftedPose3D {
  /** Map from canonical keypoint index -> 3D point in torso-normalized world units (y = up, y = 0 at ground). */
  joints: Map<number, Vec3>;
  shoMid: Vec3 | null;
  hipMid: Vec3 | null;
  neck: Vec3 | null;
  headCenter: Vec3 | null;
  com: Vec3 | null;
  /** Normalization origin in inference-frame pixels (hipMid.x, lowestFoot.y). */
  originX: number;
  originY: number;
  /** Pixels per 1 torso-length unit in inference space. */
  scalePx: number;
}

// Anatomical half-widths in torso-length units (left = -nearSign, right = +nearSign)
const Z_OFFSET: Record<number, number> = {
  // Shoulders
  5: -0.34,
  6: 0.34,
  // Elbows
  7: -0.43,
  8: 0.43,
  // Wrists
  9: -0.39,
  10: 0.39,
  // Hips
  11: -0.21,
  12: 0.21,
  // Knees
  13: -0.22,
  14: 0.22,
  // Ankles
  15: -0.20,
  16: 0.20,
  // Left foot
  17: -0.20,
  18: -0.24,
  19: -0.20,
  // Right foot
  20: 0.20,
  21: 0.24,
  22: 0.20,
};

/**
 * Lift 2D side-view sprint keypoints into a consistent, anatomically
 * proportioned 3D coordinate frame (1 unit = 1 torso length, +x = forward
 * sprint direction, +y = upward from ground y=0, +z = toward camera).
 */
export function liftPoseTo3D(
  keypoints: Keypoint2D[],
  forwardSign: 1 | -1 = 1,
  scoreThreshold = 0.35,
  groundYPx?: number,
): LiftedPose3D | null {
  const valid = (idx: number): Keypoint2D | null => {
    const p = keypoints[idx];
    return p && p.score >= scoreThreshold ? p : null;
  };

  const lSho = valid(5);
  const rSho = valid(6);
  const lHip = valid(11);
  const rHip = valid(12);
  const lKne = valid(13);
  const rKne = valid(14);
  const lAnk = valid(15);
  const rAnk = valid(16);

  const sho2D =
    lSho && rSho
      ? { x: 0.5 * (lSho.x + rSho.x), y: 0.5 * (lSho.y + rSho.y) }
      : (lSho ?? rSho);
  const hip2D =
    lHip && rHip
      ? { x: 0.5 * (lHip.x + rHip.x), y: 0.5 * (lHip.y + rHip.y) }
      : (lHip ?? rHip);

  if (!hip2D && !sho2D) return null;

  // Estimate torso scale in pixels
  let scalePx = 0;
  if (sho2D && hip2D) {
    scalePx = Math.hypot(sho2D.x - hip2D.x, sho2D.y - hip2D.y);
  }
  if (scalePx < 12) {
    const legs: number[] = [];
    if (lHip && lAnk) legs.push(Math.hypot(lAnk.x - lHip.x, lAnk.y - lHip.y));
    if (rHip && rAnk) legs.push(Math.hypot(rAnk.x - rHip.x, rAnk.y - rHip.y));
    if (legs.length) scalePx = (legs.reduce((a, b) => a + b, 0) / legs.length) * 0.58;
  }
  if (scalePx < 12) scalePx = 80;

  // Ground plane Y in inference pixels (largest Y among lower-body landmarks)
  let maxFootY = groundYPx ?? -Infinity;
  if (groundYPx === undefined) {
    for (const idx of [15, 16, 17, 18, 19, 20, 21, 22]) {
      const p = valid(idx);
      if (p && p.y > maxFootY) maxFootY = p.y;
    }
    if (!isFinite(maxFootY)) {
      maxFootY = (hip2D?.y ?? sho2D!.y) + scalePx * 1.65;
    }
  }

  const originX = hip2D?.x ?? sho2D!.x;
  const originY = maxFootY;

  // Dynamic counter-rotation twist: when right knee is ahead of left knee,
  // pelvis twists slightly right-forward and shoulders counter-twist left-forward.
  let legSpread = 0;
  if (lKne && rKne) {
    legSpread = Math.max(-1, Math.min(1, ((rKne.x - lKne.x) * forwardSign) / scalePx));
  }
  const pelvisTwist = legSpread * 0.045;
  const shoulderTwist = -legSpread * 0.055;

  // For LTR (+1), Right side is near camera (+Z) and Left side is far (-Z).
  // For RTL (-1), Left side is near camera (+Z) and Right side is far (-Z).
  const nearSign = forwardSign;

  const toWorld = (idx: number, p: Keypoint2D): Vec3 => {
    const x = ((p.x - originX) * forwardSign) / scalePx;
    const y = (originY - p.y) / scalePx;
    const baseZ = (Z_OFFSET[idx] ?? 0) * nearSign;
    let twistZ = 0;
    if (idx === 5 || idx === 7 || idx === 9) twistZ = -shoulderTwist * nearSign;
    else if (idx === 6 || idx === 8 || idx === 10) twistZ = shoulderTwist * nearSign;
    else if (idx === 11 || idx === 13) twistZ = -pelvisTwist * nearSign;
    else if (idx === 12 || idx === 14) twistZ = pelvisTwist * nearSign;
    return { x, y, z: baseZ + twistZ };
  };

  const joints = new Map<number, Vec3>();
  for (let idx = 0; idx <= 22; idx++) {
    const p = valid(idx);
    if (p) joints.set(idx, toWorld(idx, p));
  }

  const avg3 = (a?: Vec3, b?: Vec3): Vec3 | null => {
    if (a && b) {
      return {
        x: 0.5 * (a.x + b.x),
        y: 0.5 * (a.y + b.y),
        z: 0.5 * (a.z + b.z),
      };
    }
    return a ?? b ?? null;
  };

  const shoMid = avg3(joints.get(5), joints.get(6));
  const hipMid = avg3(joints.get(11), joints.get(12));

  // Reconstruct anatomical neck and head center from shoMid + nose
  let neck: Vec3 | null = null;
  let headCenter: Vec3 | null = null;
  const nose3 = joints.get(0);
  if (shoMid && hipMid) {
    const tx = shoMid.x - hipMid.x;
    const ty = shoMid.y - hipMid.y;
    const tLen = Math.max(0.2, Math.hypot(tx, ty));
    neck = {
      x: shoMid.x + (tx / tLen) * 0.14,
      y: shoMid.y + (ty / tLen) * 0.14,
      z: 0,
    };
    if (nose3) {
      headCenter = {
        x: 0.35 * neck.x + 0.65 * nose3.x,
        y: Math.max(neck.y + 0.16, 0.25 * neck.y + 0.75 * nose3.y),
        z: 0,
      };
    } else {
      headCenter = {
        x: neck.x + (tx / tLen) * 0.24,
        y: neck.y + (ty / tLen) * 0.24,
        z: 0,
      };
    }
  } else if (nose3) {
    headCenter = { x: nose3.x, y: nose3.y, z: 0 };
  }

  // Approximate 3D CoM near upper pelvis / lower trunk
  const com =
    shoMid && hipMid
      ? {
          x: hipMid.x + (shoMid.x - hipMid.x) * 0.22,
          y: hipMid.y + (shoMid.y - hipMid.y) * 0.22,
          z: 0,
        }
      : hipMid;

  return {
    joints,
    shoMid,
    hipMid,
    neck,
    headCenter,
    com,
    originX,
    originY,
    scalePx,
  };
}

/**
 * Project a 3D world point (centered around targetY ≈ 1.45 torso-units above ground)
 * through an orbit camera (`yaw`, `pitch`, `distance`, `fov`) onto 2D canvas pixels.
 */
export function project3D(
  pt: Vec3,
  camera: Camera3D,
  cx: number,
  cy: number,
  viewportScale: number,
  targetY = 1.45,
): ProjectedPoint | null {
  const px = pt.x;
  const py = pt.y - targetY;
  const pz = pt.z;

  // Yaw around Y-axis
  const cosY = Math.cos(camera.yaw);
  const sinY = Math.sin(camera.yaw);
  const rx = px * cosY + pz * sinY;
  const rz1 = -px * sinY + pz * cosY;

  // Pitch around X-axis (positive pitch tilts camera upward, looking down at runner)
  const cosP = Math.cos(camera.pitch);
  const sinP = Math.sin(camera.pitch);
  const ry = py * cosP - rz1 * sinP;
  const rz = py * sinP + rz1 * cosP;

  // Camera sits at +distance along Z looking toward origin
  const depth = camera.distance - rz;
  if (depth <= 0.25) return null;

  const perspScale = (camera.fov * viewportScale) / depth;
  return {
    x: cx + rx * perspScale,
    y: cy - ry * perspScale,
    depth,
    perspScale,
  };
}

/** Back-to-front painter's sort (largest camera depth drawn first). */
export function depthSort<T>(items: T[], getDepth: (item: T) => number): T[] {
  return [...items].sort((a, b) => getDepth(b) - getDepth(a));
}
