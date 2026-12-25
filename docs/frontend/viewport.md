# Viewport

**File:** `frontend/src/components/dashboard/viewport/Viewport.tsx`

The Viewport is the central orchestrator of the application. It composes eight custom hooks (each owning a slice of state), hosts all canvas overlays, triggers pose inference, and publishes computed metrics to `VideoContext` for the Telemetry panel to consume.

## Hook Composition

Viewport composes these hooks from `frontend/src/hooks/`:

| Hook | Responsibilities |
| --- | --- |
| `useVideoPlayback` | File loading, drag-and-drop upload, FPS probing, playback state, frame tracking |
| `useFrameBuffer` | Fetches & manages the OpenCV `SLFB` v1 GPU `ImageBitmap` frame buffer |
| `useZoomPan` | Scale/translate transforms, wheel zoom, pointer panning, toolbar zoom/pan controls |
| `useCalibration` | Smart 2-Point (yaw/slope), Athlete Height (zero-cone), & Multi-Point lens calibration state |
| `useMeasurements` | Distance & angle measurement tools and calibrated results |
| `useSprintMarkers` | Sprint markers, manual contacts, merged contact list, recomputed ASI & sanity QA |
| `useCoM` | Centre of Mass visibility toggle and recorded events |
| `useTrimCrop` | Trim/crop panel visibility, crop rect, drawing state |

When a new video is loaded, `useVideoPlayback` fires a `resetAll` callback that resets all other hooks. This uses a ref-based pattern to solve circular initialization order — the ref is assigned after all hooks are declared.

## Control Panel

**File:** `frontend/src/components/dashboard/viewport/ControlPanel.tsx`

The control panel is a thin layout component that composes sub-components from `controls/`:

| Component | Controls |
| --- | --- |
| `PlaybackControls` | Play/pause, step (click or hold-to-scrub), jump, speed selector (`1/16×`–`4×`) |
| `CalibrationControls` | Calibrate, measure distance/angle, panel toggle |
| `PoseControls` | Pose toggle, backend reachability + GPU tooltip, settings panel |
| `SprintControls` | Start frame flag, confirm/clear, CoM controls |
| `Timeline` | Multi-lane zoomable timeline (frame ruler, ground contacts, events, speed sparkline) |
| `shared` | `IconBtn`, `Readout`, `Separator` reusable primitives |

## View Modes

The toolbar exposes five curated broadcast and 3D visualization modes (all sharing Telemetry's unified **Left = Emerald `#4ade80`**, **Right = Warm Orange `#fb923c`**, **Core = Sky `#38bdf8`** color language):

| Mode | Label | Background | Style |
| --- | --- | --- | --- |
| `video` | VIDEO | Video | Next-gen broadcast optical skeleton: tapered vector bones, connected spine + translucent ribcage/pelvis wireframe, minimalist head halo with gaze tick, far/near depth layering, optical double-ring joints, triangular foot wireframes, and live stance foot-strike halos |
| `3d` | 3D | Three.js WebGL | Lazy-loaded Three.js 3D studio (`ThreePoseViewport.tsx`) featuring a Ralph Mann-inspired sculpted articulated athlete (`LatheGeometry` ribcage, pelvis, quad/hamstring thighs, calves, arms, sprint spikes, contoured head with visor), real PBR soft shadows on a scrolling 3D track lane, 3D contact ripples, CoM plumb line + speed ribbon, and full `OrbitControls` (drag orbit, wheel & button zoom, right-drag pan, `Side` / `3/4 Chase` / `Front 45°` / `Overhead` presets) |
| `mannequin` | MANNEQUIN | Dimmed Video | Sculpted 2.5D volumetric figure with automatic near/far depth sorting, Phong-shaded tapered limb capsules, 3D joint spheres, foot wedges, and ground shadow |
| `analytics` | ANALYTICS | Video | Broadcast kinematic HUD over full video: live on-body joint angle protractors (knees & torso inclination), hip vertical reference tick, CoM vertical plumb line, and velocity-colored CoM motion trail |
| `holo` | HOLO | Studio Dark | Full Analytics kinematic HUD (live joint angle protractors, CoM plumb line, glowing velocity ribbon, neon stance ripples) over a futuristic dark blueprint studio with perspective floor grid and dual-pass glowing volumetric skeleton |

## Zoom, Pan & Unified Coordinates

`VideoLayer` sits inside a CSS `translate(x, y) scale(scale) [scaleX(-1)]` wrapper, while `PoseOverlay`, `CalibrationOverlay`, `MeasurementOverlay`, and `CropOverlay` render **outside** the transform wrapper and share `frontend/src/lib/viewportCoords.ts` (`containRect`, `videoNormToScreen`, `screenToVideoNorm`). This keeps text labels right-side-up under `flipH`, prevents letterboxing skew, and keeps strokes sharp up to 8× zoom. The viewport header includes dedicated Zoom In / Out / Reset and Pan-mode toggle buttons. When no video is loaded, the empty-state landing canvas displays a concise **Recording tips for accurate analysis** card (also available via the **Filming tips** toggle inside `CalibrationOverlay` and in `HelpModal`), and `MeasurementPanel` surfaces live yaw-correction and athlete-height cross-check badges alongside calibration visibility controls.

## Frame-Exact Playback & Smooth Hold-to-Scrub

`VideoLayer` operates in two seamlessly switching modes:

1. **Primary Mode (`VideoFrameBuffer` — clips ≤ 1,200 frames):**
   - `useFrameBuffer` fetches an OpenCV-decoded binary JPEG pack (`POST /video/frames`) and decodes frames into a 200-frame GPU `ImageBitmap` LRU cache with aggressive background prefetching (`90` initial frames, `60` ahead during playback).
   - **Normal playback (`1/16×`–`4×`):** Driven by a vsync-anchored `requestAnimationFrame` clock with a quarter-frame (~4 ms) phase lead to eliminate 3:1 pulsing judder on 30/60 fps videos. Each frame draws `ctx.drawImage(bitmap)` and invokes `PoseOverlay`'s imperative `drawKp(kp)` synchronously in the exact same tick (~0.05 ms).
   - **Holding `←` / `→` or Step buttons:** `useKeyboardShortcuts` and `PlaybackControls` replace choppy OS key-repeat with a smooth `requestAnimationFrame` hold-to-scrub loop (~18 fps forward or reverse) with zero `<video>` GOP seek stalls.
2. **Fallback Mode (`<video>` — clips > 1,200 frames or backend offline):**
   - Keeps `<video>` mounted with `opacity-0 w-px h-px` (never `display: none`) so Chromium does not throttle off-screen decoding.
   - Uses `video.requestVideoFrameCallback` (`metadata.mediaTime`) during playback so overlay keypoints match the exact composited frame, and coalesced non-cancelling seeks during paused stepping.
