# Calibration & Video Capture Guide

**File:** `frontend/src/components/dashboard/viewport/CalibrationAndMeasurements/CalibrationOverlay.tsx`

Calibration converts pixel coordinates in the video into real-world metres along the athlete's running plane. Without it, SprintLab can still show joint angles (which are dimensionless) but cannot report step lengths, CoM velocity, or touchdown distances in meaningful units.

---

## Calibration Modes

`CalibrationOverlay` provides three workflows tailored to what you have at the track:

### 1. Smart 2-Point *(Default — Recommended)*

Best for everyday track sessions with **1 cone** (start line + finish cone) or **0 cones** (two painted track marks such as hurdle ticks or relay zone lines).

1. **Foot-Path Running Guide (when Pose is ready):** SprintLab overlays a dashed emerald rail along the athlete's fitted foot-strike ground line (`computePoseGroundGuide`). As you move the cursor near the rail, it snaps directly onto the athlete's running plane (`● On running path`), eliminating mid-air hip-height guesswork, near-lane parallax, and slope confusion.
2. **Pick Point A & Point B:** Click where your running path crosses the Start line and your Finish cone/mark (ground level).
3. **Enter Distance (or pick a 1-click Track Preset):** Choose from `10m`, `20m`, `30m`, `8.5m W100H` (Women's 100m hurdles), or `9.14m M110H` (Men's 110m hurdles), or enter any custom distance in metres.
4. **Automatic Sloped-Axis & Camera-Yaw Correction:**
   - All CoM and step displacements are projected onto the calibrated sloped track axis (eliminating tripod roll/tilt error) and oriented left-to-right regardless of click order.
   - When **Auto-perspective (camera yaw)** is enabled (default on), SprintLab measures how the athlete's rigid lower-limb bone lengths (`thigh + shank`, weighted toward vertical mid-stance frames) scale linearly across the frame (`analyzePoseBodyScale`). If a real depth gradient ($\ge 2.5\%$ with $R^2 \ge 0.35$) is detected, it applies an exact 1D projective homography so non-parallel camera angles (`10–25°` off-axis) remain accurate across the full clip.
5. **Sync Start & Finish Lines:** Optional checkbox (default on for horizontal lines) automatically sets the Start and Finish sprint markers from points A and B — no need to click twice.
6. **Cones + Athlete Height Precision Fusion & Cross-Check:** Optionally enter your standing height once (persisted in `localStorage`) and keep **Fuse with cones** enabled. SprintLab combines the 2-point cone scale and the athlete-height scale (measured in the athlete's exact sagittal plane via rigid pose bone lengths) using inverse-variance precision weights (`fuseConesAndHeightCalibration` — typically **~86% cones / 14% height** on $\ge 10\,\text{m}$ spans, or **~62% / 38%** on short $< 5\,\text{m}$ spans) to dampen minor click/lane-line parallax error. If the two scales diverge by $> 12\%$ (e.g. a distance typo or wrong lane), fusion automatically pauses (`mismatch-held`) and flags a red warning instead of silently averaging a bad input.

### 2. Athlete Height *(Zero-Cone Mode)*

When you have **no cones, no tape measure, and no visible track markings** (e.g. grass, turf, indoor hallway, or trimmed action clips with no upright standing frame):

- Run **Pose** analysis, open **Calibrate → Athlete Height**, enter the athlete's height in metres (saved automatically for future sessions), and click **Confirm (Est. ±4%)**.
- Rather than requiring a standing frame, SprintLab measures the athlete's **rigid bone segment lengths** across every high-confidence frame (`ANTHRO_RATIOS`: `thigh + shank + trunk = 0.771 × H`, fallback `thigh + shank = 0.491 × H`) and automatically applies **Auto-perspective (camera yaw)** correction along the clip. Clearly badged as `Height (Est.)` in the Measurements panel.

### 3. Multi-Point (Lens)

For **`0.5×` ultra-wide** lenses or very wide fields of view with noticeable barrel/pincushion curvature. Place **3 or more** track markers with known real-world positions (e.g. every `2 m` or `5 m`). `fitPolynomialCalibration` fits:
- The principal running-line axis (correcting camera tilt), and
- A 2nd-order polynomial $m(u) = c_0 + c_1 u + c_2 u^2$ along that axis (correcting radial lens distortion), reporting $R^2$ and tilt angle.

---

## Best Practices for Recording Sprint Videos

These four habits keep calibration fast and accuracy within **~1–2%** on every session (also summarized in the Viewport landing card, the **Filming tips** toggle inside Calibration, and the Getting Started modal):

1. **Use your `1×` (or `2×`) lens on a static tripod at `60–240 fps`:** Avoid `0.5×` ultra-wide lenses whenever possible — modern smartphones already correct lens distortion at `1×` to `< 0.5%`, so you rarely need Multi-Point calibration. Higher frame rates (`120–240 fps`) cut GCT and flight-time quantization error dramatically.
2. **Film side-on from `10–15 m` beside the lane:** Try to face the running lane roughly perpendicular, but **don't stress over perfect tripod level or parallelism** — Smart 2-Point automatically corrects both camera tilt (roll) and non-parallel angle (yaw).
3. **Keep track references in your running lane:**
   - **1-cone setup:** No start cone needed (use the painted start line); place 1 flat disc, tape, or cone in the **center of your lane** at the finish (or stand on the finish mark for 1 second before/after the rep while the tripod is rolling so you can click your feet on that frame).
   - **0-cone track setup:** Use painted track lines that cross your lane — hurdle ticks are laser-surveyed (`8.50 m` women's 100H, `9.14 m` men's 110H) and relay exchange zones are `20 m` / `30 m`.
4. **Zero-cone backup anywhere:** Even on trimmed clips with no cones and no standing pause, run Pose first and calibrate directly from the athlete's height in **Athlete Height** mode (±3–5%).

---

## Overlay Visibility & Diagnostics

Once calibration is confirmed, the calibration reference line automatically hides so it does not clutter the viewport (and never appears over the `3D` view). Open the **Measurements** panel (`MeasurementPanel`) at any time to:
- View the active mode (`2-Point`, `Height (Est.)`, or `Lens`),
- Inspect live **Yaw correction** (`~X%`) and **Height cross-check** status badges,
- Toggle the calibration line back on/off, or click **Redo** to recalibrate.

---

## Coordinate Transformation & `CalibrationData`

Pointer events map between canvas screen space and normalized video space using `screenToVideoNorm` / `videoNormToScreen` from `frontend/src/lib/viewportCoords.ts` (accounting for `object-fit: contain` letterboxing, zoom, pan, and `flipH`).

```typescript
export type CalibrationMethod =
  | 'two-point'
  | 'height-pose'
  | 'multi-point';

export interface CalibrationData {
  pixelsPerMeter: number;
  lineStart: { x: number; y: number };
  lineEnd: { x: number; y: number };
  realMeters: number;
  aspectRatio: number;
  lineAngleDeg: number;
  method?: CalibrationMethod;
  polyCalibration?: PolyCalibrationData;
  autoPerspective?: boolean;
  perspective?: PerspectiveCalibration | null;
  athleteHeightM?: number;
  fuseWithHeight?: boolean;
}
```

See [Math Reference — Distance Scaling, Perspective Homography & Calibration](/math#distance-scaling-perspective-homography-calibration) for the exact equations.

---

## Measurement Overlay

A companion overlay (`MeasurementOverlay`) lets users measure arbitrary distances and angles in the frame after calibration. Measurements are displayed in metres or degrees, persisted in `VideoContext`, and managed in `MeasurementPanel`.
