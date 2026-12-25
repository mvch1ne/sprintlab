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

### Rendering Architecture & Modes (`poseRenderers.ts` + `pose3d.ts`)

All five visualization modes scale limb and joint proportions dynamically from the athlete's on-screen torso length (`computeBodyUnit`), so overlays stay crisp and proportional across resolutions and 1×–8× zoom. Colors match the Telemetry panel throughout (**Left = Emerald `#4ade80`**, **Right = Warm Orange `#fb923c`**, **Core = Sky `#38bdf8`**, **CoM = Violet `#a78bfa`**):

#### `video` (Pro Broadcast Skeleton)
Draws a dark contrast halo beneath bilateral color strokes (`CONNECTIONS`), precision ring-and-core joint nodes, and a glowing ground-strike ring whenever a foot is in an active stance window.

#### `3d` (Interactive 3D Anatomical Mannequin & Virtual Track)
Uses `frontend/src/lib/pose3d.ts` (`liftPoseTo3D`, `project3D`, `depthSort`) to lift 2D side-view keypoints into a torso-normalized 3D coordinate frame with anatomical lateral Z separation and dynamic pelvic/shoulder counter-rotation twist. Renders a Z-sorted 3D Phong-shaded mannequin (tapered capsules, 3D ribcage/pelvis quad, metallic ball joints, foot wedges, spherical head) over a scrolling 3D virtual track grid with cast shadows, 3D foot-strike ripple rings, and a luminous CoM ribbon. Drag anywhere on the canvas to orbit (`yaw`/`pitch`), scroll to zoom, or click the floating **3D Cam** presets (`Side`, `3/4 Chase`, `Front 45°`, `Overhead`).

#### `mannequin` (2.5D Volumetric Overlay)
Draws a sculpted 2.5D volumetric figure over a subtly dimmed (`44%`) video scrim, automatically depth-sorting far-side limbs behind the torso and near-side limbs in front based on `sprintDirection` and `flipH`, with perpendicular 3D cylindrical Phong gradients and cast ground shadows.

#### `analytics` (Broadcast Kinematic HUD)
Overlays the bilateral vector skeleton on full-brightness video alongside live on-body joint angle protractors (near/far knee interior angles and torso inclination from horizontal), a vertical CoM plumb line to the track floor, and a velocity-colored CoM motion ribbon (`sky → emerald → gold → orange`).

#### `holo` (Cyber Blueprint Studio)
Renders a deep radial studio backdrop with a perspective floor grid, dual-pass glowing volumetric capsules with bright inner energy filaments, glowing CoM motion trail, and neon foot-strike ripples.

### Shared Sprint & Annotation Overlays
- **Step Brackets & Contact Nodes:** Forward-attributed step brackets (`a.stepLength` between consecutive alternating contacts `a → b`), rounded frosted-glass pill labels, active-stance pulsing rings, and detailed hover tooltips (`GCT`, `Flight · Step T`, `Swing · Stride T`, `Step L · Freq`).
- **START / FINISH Laser Gates:** Soft vertical gradient glow beams with rounded header pills and frame tags.
- **CoM Reticle:** Glowing violet crosshair with diamond core and rounded pill badge.
