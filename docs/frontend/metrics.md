# Metrics Engine

**Files:**
- `frontend/src/components/dashboard/useSprintMetrics.ts` — React hook
- `frontend/src/components/dashboard/sprintMath.ts` — pure math functions

## Design

The metrics engine is split into two layers:

**`sprintMath.ts`** — pure TypeScript functions. No React, no DOM, no imports beyond TypeScript types. This layer can be imported into unit tests, scripts, or any other context without any framework setup.

**`useSprintMetrics`** — a React hook that calls into `sprintMath.ts` and wraps everything in a `useMemo`. It handles the React lifecycle (memoisation, dependency tracking) while delegating all actual computation to the pure layer.

This separation means the math is independently testable. See [Testing](/testing).

## `sprintMath.ts`

### Exported functions

| Function | Signature | Purpose |
|---|---|---|
| `angleDeg` | `(a, b, c, ar, fw, fh) → number` | Interior angle at vertex B |
| `segAngleDeg` | `(p1, p2, ar, fw, fh) → number` | Signed angle from downward vertical |
| `segInclineDeg` | `(p1, p2, ar, fw, fh) → number` | Unsigned inclination from horizontal |
| `kalmanSmooth1D` | `(raw, fps, confidences?) → number[]` | Constant-velocity Kalman + RTS smoother |
| `savitzkyGolay` | `(arr, w, order, deriv, dt) → number[]` | FPS-adaptive Savitzky-Golay smooth & derivatives |
| `buildSeries` | `(raw, fps, confidences?) → JointTimeSeries` | Kalman+RTS → Savitzky-Golay angle/vel/accel |
| `computeSegmentalCoM` | `(kps, scoreMin?) → P2 \| null` | 12-segment de Leva/Dempster Center of Mass |
| `findSubframeCrossing` | `(ys, idx, threshold) → number` | Sub-frame Catmull-Rom cubic threshold crossing |
| `fitPolynomialCalibration` | `(markers, ar) → PolyCalibrationData \| null` | 2nd-order lens distortion & camera-tilt fit |
| `computePoseGroundGuide` | `(frames, fw, fh) → PoseGroundGuide \| null` | Fitted normalized (0–1) foot-strike ground guide rail |
| `analyzePoseBodyScale` | `(frames, fw, fh, ar, axis?) → PoseBodyScaleSummary \| null` | Rigid limb scale & Huber-IRLS camera-yaw perspective ramp |
| `evalTwoPointMeters` | `(ptNorm, ar, a, b, meters, persp?) → number` | Sloped-axis & exact 1D projective yaw homography position mapper |
| `evalHeightModeMeters` | `(ptNorm, ar, refFoot, ppm, tilt?, persp?) → number` | Track-axis position mapper for vertical Athlete Height calibration |
| `crossCheckCalibrationWithHeight` | `(ppm, bodyScale, heightM) → HeightCrossCheck \| null` | Sanity-check calibration scale against known athlete height |
| `estimatePpmFromAthleteHeight` | `(bodyScale, heightM) → number \| null` | Zero-cone pose-only scale estimate from `ANTHRO_RATIOS` |
| `fuseConesAndHeightCalibration` | `(conePpm, realMeters, bodyScale, heightM) → ScaleFusionResult \| null` | Inverse-variance precision fusion of 2-point cones + athlete height (12% mismatch guard) |
| `computeStaticSprintSplits` | `(relDisp, startFrame, fps, rtS, finish?) → StaticSprintSplit[]` | Sub-frame 5 m / Finish static-start splits with reaction time offset |
| `projectPointOntoSegmentLine` | `(pt, lineA, lineB, ar) → P2` | Aspect-corrected perpendicular snap onto running-path guide |
| `analyzeSprintSegment` | `(t, xNorm, xStart, xFinish, noiseStd?) → SprintSegmentAnalysis \| null` | Monotonic pre-filter → smoothing spline → integral check & constraint |
| `computeForceVelocityProfile` | `(steps, massKg, heightM) → ForceVelocityProfile \| null` | Video-derived Samozino/Morin F-V profile |
| `asymmetryIndex` | `(left, right) → number \| null` | Bilateral Asymmetry Index (ASI %) |
| `repairLegCrossovers` | `(leftPts, rightPts, maxJumpPx?) → { left, right, ... }` | 1-frame left/right leg-crossover swap & spike repair |
| `fitSlopedGroundLine` | `(points) → { a, b, tiltDeg } \| null` | 8-iteration asymmetric-Huber IRLS track floor fit |
| `validateSprintMetrics` | `({ contacts, comSpeed, fps, calibrated }) → SanityWarning[]` | Biomechanical norm & `SL × SF ≈ v_CoM` sanity checks |

See the [Math Reference](/math) for the equations behind each function.

### `P2` type

```typescript
type P2 = { x: number; y: number };
```

Used throughout the math layer. All points are in inference-frame pixel coordinates before aspect-ratio correction is applied inside each function.

### `JointTimeSeries`

```typescript
interface JointTimeSeries {
  frames: number[];    // identity: [0, 1, 2, ..., N-1]
  angle: number[];     // degrees, smoothed
  velocity: number[];  // deg/s
  accel: number[];     // deg/s²
}
```

## `useSprintMetrics` Hook

### Signature

```typescript
function useSprintMetrics(
  getKeypoints: (frame: number) => Keypoint[],
  totalFrames: number,
  fps: number,
  calibration: CalibrationData | null,
  frameWidth: number,
  frameHeight: number,
  flipH?: boolean,
): SprintMetrics | null
```

Returns `null` if:
- `totalFrames < 2` or `fps <= 0`
- `calibration` is `null` (distances would be meaningless)

### Computation sequence

1. **Extract & repair landmarks** — `col(idx)` applies the `score ≥ 0.35` threshold across all frames; `repairLegCrossovers` fixes 1-frame left/right swaps and isolated glitches on knees, ankles, toes, small toes, and heels.
2. **Segmental CoM & anatomical trunk** — `computeSegmentalCoM` computes 12-segment de Leva/Dempster CoM (hip-midpoint fallback); `torso` uses `hipMid → shoulderMid` (`com → nose` fallback).
3. **Scale operations (`buildScaleOps`)** — shared with `useSprintMarkers.ts`; supports Smart 2-Point sloped-axis projection with automatic pose-derived 1D projective yaw homography (`evalTwoPointMeters`), Athlete Height calibration (`evalHeightModeMeters`), and Multi-Point `evalPolyMeters` lens calibration, plus optional athlete-height cross-checking (`crossCheckCalibrationWithHeight`).
4. **CoM trajectory** — Kalman+RTS smoothing → direction normalization (honouring both `sprintDirection` and `flipH`) → `monotonicPrefilter` → Reinsch `smoothingSpline1D` for speed & signed acceleration.
5. **Ground contacts & dual-cycle metrics** — fits one shared sloped ground line (`fitSlopedGroundLine`) across low-velocity foot candidates from both feet, runs dual-cue `detectContacts` (height above sloped floor + foot-velocity pinning + FPS-adaptive gap fill + Catmull-Rom sub-frame crossing + median stance `contactSite`), then merges chronologically via `recomputeStepMetrics`. Each row is causally aligned to push-off $i$ and computes both the **Step Cycle** (`GCT + Flight = Step T`, `Freq`, `Step L`, `C.Len`, `F.Dist`, `Step V`, `RSI`, `stanceRatio`) and the **Single-Leg Stride Cycle** (`GCT + Swing = Stride T`, `Stride L`, formal stride `dutyFactor = GCT / Stride T`). Block-start double support and missed contralateral steps are guarded automatically, and clip-edge `truncated` steps are excluded from GCT averages. See [Biomechanics & Optimization](/biomechanics).
6. **Angular time series** — `buildSeries` runs Kalman+RTS + FPS-adaptive cubic Savitzky-Golay for every joint and segment. Thigh angles are forward-normalized by `(sprintDirection === 'ltr' ? 1 : -1) * (flipH ? -1 : 1)` so positive is always front-side, and `stanceThighVelAtTD` is signed retraction velocity (`+` = active backward paw-back).
7. **Sanity validation** — `validateSprintMetrics` checks every per-step and aggregate metric (including `GCT`, `Flight`, `Swing`, `Duty`, `Step/Stride Length`, `Freq`, `Peak Speed`) against `METRIC_NORMS` and cross-checks `SL × SF ≈ v_CoM`.

### `detectContacts`

```typescript
export function detectContacts(
  heelPts: (P2 | null)[],
  toePts: (P2 | null)[],
  fps: number,
  foot: 'left' | 'right',
  comPts: (P2 | null)[],
  prev: GroundContactEvent[],
  scaleOps: ScaleOps,
  flipH?: boolean,
): GroundContactEvent[]
```

The `prev` parameter is the already-detected contacts of the *other* foot. It is used to compute step length and step frequency, which are defined relative to the previous contact of **either** foot.

The `flipH` flag inverts the sign of the CoM distance for videos where the athlete runs right-to-left.

See [Math Reference — Ground Contact Detection](/math#ground-contact-detection) for the full algorithm.

## Confidence Threshold

```typescript
const SCORE_MIN = 0.35;
```

Keypoints with `score < SCORE_MIN` are returned as `null`. This threshold was chosen empirically: lower values include noisy detections that corrupt angle calculations; higher values cause too many frames to be treated as missing data.
