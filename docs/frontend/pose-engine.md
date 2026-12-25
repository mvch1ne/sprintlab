# Pose Engine

**Files:** `frontend/src/components/dashboard/viewport/PoseEngine/`

The Pose Engine connects the frontend to the backend inference server. It handles health polling, video upload, SSE stream parsing, keypoint storage, and skeleton rendering.

## `usePoseLandmarker`

The main hook. Returns a `getPoseKeypoints(frameIdx)` function that the Viewport and metrics engine call per-frame.

### Backend health polling & presets

On mount, `usePoseLandmarker` polls `GET /health` every 5 seconds until it receives `200 OK`, parsing `BackendInfo` (`device`, `provider`, `defaultPreset`, `presets`). `PosePanel` exposes a 3-way **Pose Model** switcher (`Fast` / `Accurate` / `Whole`) and an accelerator badge (`GPU · DirectML`, `GPU · CUDA`, `GPU · CoreML`, or `CPU`). Switching presets cancels any in-flight request via `AbortController` and re-runs `POST /infer/video?preset=...`.

### Inference flow

```
usePoseLandmarker
  │
  ├── POST /infer/video?preset=fast|accurate|wholebody (multipart/form-data)
  │
  ├── SSE stream
  │   ├── event: progress  → { phase, frame, total, pct, fps, elapsed, eta }
  │   │   └── updates status bar ("tracking athlete…" → "analysing…")
  │   │
  │   └── event: result    → { fps, frame_width, frame_height, total_frames, n_kpts, preset, device, frames }
  │       └── parse 2D-only [x, y, score] × n_kpts → store in Map<frameIdx, Keypoint[]>
  │
  └── returns getKeypoints(i) → Keypoint[] | []
```

### Keypoint Indices (Canonical 23 Body+Feet / 133 Wholebody)

`fast` and `accurate` presets run Halpe-26 and remap the 6 foot landmarks into canonical COCO-WholeBody indices `0–22` (`n_kpts = 23`). `wholebody` outputs all `133` COCO-WholeBody 2D landmarks (adding face `23–90` and hands `91–132`, including Middle MCP `100` / `121` for wrist angles).

| Index | Landmark | Used for |
| --- | --- | --- |
| 0 | Nose | Fallback torso / head CoM |
| 5, 6 | L / R Shoulder | Hip, shoulder, elbow angles; anatomical trunk (`hipMid → shoulderMid`) |
| 7, 8 | L / R Elbow | Shoulder, elbow, wrist angles |
| 9, 10 | L / R Wrist | Elbow, wrist angles |
| 11, 12 | L / R Hip | Hip, knee, thigh angles; CoM; trunk |
| 13, 14 | L / R Knee | Hip, knee, ankle, thigh, shin angles |
| 15, 16 | L / R Ankle | Knee, ankle, shin angles; foot fallback |
| 17, 18, 19 | L Big Toe, Small Toe, Heel | Ankle angle, sloped-ground contact detection |
| 20, 21, 22 | R Big Toe, Small Toe, Heel | Ankle angle, sloped-ground contact detection |
| 23–90 | Face (`wholebody` only) | Visualisation |
| 91–132 | Hands (`wholebody` only) | Wrist interior angle (`100` / `121` Middle MCP) |

## `poseConfig.ts`

Defines the connection topology for skeleton rendering and region-based colouring:

| Region | Colour | Keypoints |
|---|---|---|
| Face | Light | 23–90 |
| Upper body | Blue | Shoulders, elbows, wrists |
| Core | Purple | Hip–shoulder connections |
| Lower body | Green | Hips, knees, ankles |
| Hands | Dim | 91–132 |

Connections are defined as `[from, to]` index pairs. The `PoseOverlay` component iterates these pairs and draws lines between the normalised $(x, y)$ positions, scaled to the current canvas dimensions.

## `PoseOverlay`

Renders on a canvas element sized to the video. On each frame change it clears the canvas and draws the pose according to the active `ViewMode`.

### Coordinate mapping

`PoseOverlay` renders **outside** the CSS zoom/pan/flip transform wrapper and maps inference-frame pixels to screen canvas pixels via `videoNormToScreen` in `frontend/src/lib/viewportCoords.ts` (matching `object-fit: contain` + pan + zoom + `flipH`). Its backing store (`canvas.width` / `canvas.height`) is only resized when dimensions change to avoid GPU surface reallocation during playback.

### Rendering modes

#### `skeleton` (default line mode)
Iterates `CONNECTIONS` pairs. If both endpoints have `score ≥ SCORE_THRESHOLD (0.43)`, draws a coloured line. Dot radius is 4 px.

#### `body`
Draws filled ellipses per anatomical segment using `ctx.ellipse`. Each ellipse is centred on the segment midpoint, rotated to the segment angle, with half-length `segLen/2 + hw×0.35` and half-width `hw`. Stroke: `rgba(0,0,0,0.75)`, 1.5 px.

| Region | Colour |
|---|---|
| Body / arms | `#3b82f6` (blue) |
| Left leg | `#10b981` (green) |
| Right leg | `#06b6d4` (cyan) |

Depth order: right limbs → torso → left limbs (left is visually in front).

#### `neon`
Same segment geometry as `body`. Each segment is drawn twice:
1. **Outer pass** — `ctx.shadowBlur = 22`, fills the ellipse at 73% opacity
2. **Inner pass** — `ctx.shadowBlur = 8`, fills a smaller concentric ellipse (60% × 40% of outer) at `#ffffffaa` for a bright core

| Region | Colour |
|---|---|
| Body / arms | `#00e5ff` (electric cyan) |
| Left leg | `#b2ff00` (electric lime) |
| Right leg | `#ff00e5` (magenta) |

#### `grad` (gradient cylinders)
After translating to the segment midpoint and rotating to align the segment along the x-axis, a `createLinearGradient(0, -hw, 0, hw)` is created in local space. This makes the gradient **perpendicular to the segment**, producing a cylindrical sheen:

```
stop 0.00 → base color at 33% opacity  (dark edge)
stop 0.30 → full base color
stop 0.48 → highlight color            (bright centre)
stop 0.52 → highlight color
stop 0.70 → full base color
stop 1.00 → base color at 33% opacity  (dark edge)
```

| Region | Base | Highlight |
|---|---|---|
| Body / arms | `#3b82f6` | `#93c5fd` |
| Left leg | `#10b981` | `#6ee7b7` |
| Right leg | `#06b6d4` | `#67e8f9` |

#### `analytics`
Uses the `CONNECTIONS` array (same as `skeleton`) but drawn over the video with thicker strokes (2.5 px) and left/right colour coding. No dark background — `skeletonOnly` stays `false` on `VideoLayer`.

| Side | Line & dot colour |
|---|---|
| Left | `#3b82f6` (blue) |
| Right | `#ef4444` (red) |
| Centre / torso | `rgba(255,255,255,0.85)` (white) |

#### `bio` (biomechanics)
Same as `body` but all half-widths scaled by **1.15×**, stroke width 2.5 px at `rgba(0,0,0,0.85)` for bold black outlines.

| Region | Colour |
|---|---|
| Body / arms | `#f1f5f9` (near-white) |
| Left leg | `#f59e0b` (amber) |
| Right leg | `#38bdf8` (sky blue) |
