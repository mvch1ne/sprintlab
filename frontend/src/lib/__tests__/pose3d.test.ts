import { describe, it, expect } from 'vitest';
import {
  liftPoseTo3D,
  project3D,
  depthSort,
  CAMERA_PRESETS,
  type Keypoint2D,
} from '../pose3d';

function makeSyntheticRunner(): Keypoint2D[] {
  const kps: Keypoint2D[] = Array.from({ length: 23 }, () => ({
    x: 0,
    y: 0,
    score: 0,
  }));
  const set = (idx: number, x: number, y: number) => {
    kps[idx] = { x, y, score: 0.95 };
  };
  // Sprinter running LTR: torso ~100 px tall, ground at y = 400
  set(0, 320, 110); // Nose
  set(5, 300, 150); // L Shoulder
  set(6, 302, 152); // R Shoulder
  set(7, 270, 195); // L Elbow
  set(8, 335, 190); // R Elbow
  set(9, 250, 165); // L Wrist
  set(10, 360, 160); // R Wrist
  set(11, 290, 250); // L Hip
  set(12, 292, 250); // R Hip
  set(13, 255, 320); // L Knee (back)
  set(14, 345, 295); // R Knee (front drive)
  set(15, 235, 390); // L Ankle
  set(16, 330, 365); // R Ankle
  set(17, 250, 400); // L BigToe (on ground)
  set(19, 228, 398); // L Heel
  set(20, 345, 372); // R BigToe (airborne)
  set(22, 322, 370); // R Heel
  return kps;
}

describe('pose3d — 2D to 3D lifting and perspective projection', () => {
  it('lifts 2D sprint keypoints into torso-normalized 3D space resting on ground y=0', () => {
    const kps = makeSyntheticRunner();
    const lifted = liftPoseTo3D(kps, 1);
    expect(lifted).not.toBeNull();
    expect(lifted!.scalePx).toBeCloseTo(100, 0);

    // Lowest foot (L BigToe at y=400) rests at world y = 0
    const lToe = lifted!.joints.get(17)!;
    expect(lToe.y).toBeCloseTo(0, 4);

    // Shoulders sit ~1 torso unit above hips
    expect(lifted!.shoMid!.y - lifted!.hipMid!.y).toBeCloseTo(1.0, 1);

    // In LTR (+1), Right side is near camera (+Z) and Left side is far (-Z)
    expect(lifted!.joints.get(6)!.z).toBeGreaterThan(0);
    expect(lifted!.joints.get(5)!.z).toBeLessThan(0);
    expect(lifted!.joints.get(14)!.z).toBeGreaterThan(0);
    expect(lifted!.joints.get(13)!.z).toBeLessThan(0);

    // Head center sits above neck
    expect(lifted!.headCenter!.y).toBeGreaterThan(lifted!.neck!.y);
  });

  it('flips near/far Z symmetry cleanly for RTL (-1) sprints', () => {
    const kps = makeSyntheticRunner();
    const liftedRTL = liftPoseTo3D(kps, -1)!;
    // In RTL (-1), Left side faces camera (+Z) and Right side is far (-Z)
    expect(liftedRTL.joints.get(5)!.z).toBeGreaterThan(0);
    expect(liftedRTL.joints.get(6)!.z).toBeLessThan(0);
  });

  it('projects 3D points through orbit camera and orders near points with smaller depth', () => {
    const near = project3D({ x: 0, y: 1.5, z: 0.4 }, CAMERA_PRESETS.side, 400, 300, 1);
    const far = project3D({ x: 0, y: 1.5, z: -0.4 }, CAMERA_PRESETS.side, 400, 300, 1);
    expect(near).not.toBeNull();
    expect(far).not.toBeNull();
    expect(near!.depth).toBeLessThan(far!.depth);
    expect(near!.perspScale).toBeGreaterThan(far!.perspScale);

    // Back-to-front painter's sort puts larger depth first
    const sorted = depthSort(
      [
        { name: 'near', d: near!.depth },
        { name: 'far', d: far!.depth },
      ],
      (item) => item.d,
    );
    expect(sorted.map((s) => s.name)).toEqual(['far', 'near']);
  });

  it('returns null when torso/hip keypoints are missing', () => {
    expect(liftPoseTo3D([], 1)).toBeNull();
  });
});
