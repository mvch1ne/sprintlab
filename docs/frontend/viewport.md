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
| `useCalibration` | 2-point & multi-point polynomial lens calibration state |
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

The toolbar exposes seven view modes that control how the pose is rendered:

| Mode | Label | Background | Style |
| --- | --- | --- | --- |
| `video` | VIDEO | Video | Skeleton line + dot overlay over the video |
| `skeleton` | SKELETON | Dark | Region-coloured bone lines and joint dots |
| `body` | BODY | Dark | Filled ellipses per segment — blue body, green left, cyan right |
| `neon` | NEON | Dark | Two-pass `ctx.shadowBlur` glow — cyan body, lime left, magenta right |
| `grad` | GRAD | Dark | Perpendicular `createLinearGradient` per segment for a cylindrical 3D sheen |
| `analytics` | ANALYTICS | **Video** | Thick coloured lines over the video — blue left, red right, white torso |
| `bio` | BIO | Dark | Bold filled ellipses (1.15× scale, 2.5 px stroke) — amber left, sky right, near-white body |

## Zoom, Pan & Unified Coordinates

`VideoLayer` sits inside a CSS `translate(x, y) scale(scale) [scaleX(-1)]` wrapper, while `PoseOverlay`, `CalibrationOverlay`, `MeasurementOverlay`, and `CropOverlay` render **outside** the transform wrapper and share `frontend/src/lib/viewportCoords.ts` (`containRect`, `videoNormToScreen`, `screenToVideoNorm`). This keeps text labels right-side-up under `flipH`, prevents letterboxing skew, and keeps strokes sharp up to 8× zoom. The viewport header includes dedicated Zoom In / Out / Reset and Pan-mode toggle buttons.

## Frame-Exact Playback & Smooth Hold-to-Scrub

`VideoLayer` operates in two seamlessly switching modes:

1. **Primary Mode (`VideoFrameBuffer` — clips ≤ 1,200 frames):**
   - `useFrameBuffer` fetches an OpenCV-decoded binary JPEG pack (`POST /video/frames`) and decodes frames into a 200-frame GPU `ImageBitmap` LRU cache with aggressive background prefetching (`90` initial frames, `60` ahead during playback).
   - **Normal playback (`1/16×`–`4×`):** Driven by a vsync-anchored `requestAnimationFrame` clock with a quarter-frame (~4 ms) phase lead to eliminate 3:1 pulsing judder on 30/60 fps videos. Each frame draws `ctx.drawImage(bitmap)` and invokes `PoseOverlay`'s imperative `drawKp(kp)` synchronously in the exact same tick (~0.05 ms).
   - **Holding `←` / `→` or Step buttons:** `useKeyboardShortcuts` and `PlaybackControls` replace choppy OS key-repeat with a smooth `requestAnimationFrame` hold-to-scrub loop (~18 fps forward or reverse) with zero `<video>` GOP seek stalls.
2. **Fallback Mode (`<video>` — clips > 1,200 frames or backend offline):**
   - Keeps `<video>` mounted with `opacity-0 w-px h-px` (never `display: none`) so Chromium does not throttle off-screen decoding.
   - Uses `video.requestVideoFrameCallback` (`metadata.mediaTime`) during playback so overlay keypoints match the exact composited frame, and coalesced non-cancelling seeks during paused stepping.
