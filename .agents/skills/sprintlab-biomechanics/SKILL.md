---
name: sprintlab-biomechanics
description: >-
  Domain reference and checklist for modifying SprintLab's pose keypoint layout,
  ground contact detection, calibration, CoM velocity pipeline, joint angles, or
  biomechanical sanity checks. Use whenever editing sprintMath.ts,
  useSprintMetrics.ts, useSprintMarkers.ts, poseConfig.ts, or ContactsTab/CoMTab.
---

# SprintLab Biomechanics & Metrics Guide

## Canonical Keypoint Layout

The backend outputs 2D-only keypoints `[x, y, score, ...]` (`n_kpts × 3` floats):
- `fast` / `accurate` presets (Halpe-26 remapped to **23 canonical keypoints**):
  - `0–4`: Nose, L/R Eye, L/R Ear
  - `5–10`: L/R Shoulder, L/R Elbow, L/R Wrist
  - `11–16`: L/R Hip, L/R Knee, L/R Ankle
  - `17–19`: L Big Toe, L Small Toe, L Heel (remapped from Halpe-26 `20, 22, 24`)
  - `20–22`: R Big Toe, R Small Toe, R Heel (remapped from Halpe-26 `21, 23, 25`)
- `wholebody` preset (**133 canonical COCO-WholeBody keypoints**): adds face (`23–90`) and hands (`91–111` left, `112–132` right; `100` / `121` = Middle MCP for wrist angles).

## Core Pipeline Rules

1. **Crossover Repair First**: Run `repairLegCrossovers` on paired left/right lower-limb landmarks (knees, ankles, toes, small toes, heels) before computing joint angles or ground contacts.
2. **Ground Contact Detection**:
   - Never rely on a global flat `maxY` threshold (even a 0.5° camera tilt misses most contacts).
   - Fit a shared sloped ground line `y_ground(x) = a + b·x` via `fitSlopedGroundLine` across low-velocity foot candidates from both feet.
   - Combine height above the sloped ground line with foot-velocity pinning relative to CoM speed, FPS-adaptive gap fill (`~35 ms`), Catmull-Rom sub-frame crossing (`findSubframeCrossing`), and median stance `contactSite`.
   - Flag boundary-clipped contacts (`truncated: true`) and exclude them from GCT averages when non-truncated contacts exist.
3. **Direction & Flip Consistency**:
   - Inference coordinates are unflipped; display direction is `sprintDirection` (`ltr` | `rtl`) plus optional `flipH`.
   - Forward sign in inference X is `(sprintDirection === 'ltr' ? 1 : -1) * (flipH ? -1 : 1)`. Apply consistently to both `comSeries` normalization and `comDistance` (touchdown distance).
4. **Trunk Inclination**: Measure anatomical trunk from `hipMid → shoulderMid` (fallback `com → nose` only when shoulders are unavailable).
5. **Step Sequence Guards**:
   - In `recomputeStepMetrics`, suppress `stepLength` / `stepFrequency` during initial block-start double support (`dt < 0.12 s` or overlapping start stance) and on consecutive same-foot contacts (`missedContralateral: true`, while still computing `strideLength`).
6. **Sanity Checks (`validateSprintMetrics`)**:
   - Keep `METRIC_NORMS` in `sprintMath.ts` aligned with published sprint limits (`GCT 75–350 ms`, `Flight ≤ 220 ms`, `SL 0.50–2.85 m`, `Stride 1.20–5.50 m`, `SF 2.5–5.8 Hz`, `Peak Speed ≤ 13.0 m/s`, plus `SL × SF ≈ v_CoM` within 20%).
   - Always recompute `asymmetry` and `sanityWarnings` in `useSprintMarkers.ts` whenever contacts are manually added, edited, or deleted.
