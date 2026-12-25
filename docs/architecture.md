# Architecture

## System Overview

SprintLab is split into two independent processes — a React single-page app in the browser and a Python FastAPI server running locally. They communicate over HTTP: the frontend POSTs a video file and the backend streams results back as [Server-Sent Events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events).

```
┌──────────────────────────────────────────────────────────────────┐
│  Browser (React SPA)                                             │
│                                                                  │
│  ┌───────────────────────────────────────┐  ┌───────────────┐   │
│  │  Viewport (orchestrator)              │  │  VideoContext  │   │
│  │  ┌──────────────────────────────────┐ │  │  + FrameCtx    │   │
│  │  │ useVideoPlayback · useFrameBuffer│ │  │  (split)       │   │
│  │  │ useZoomPan · useCalibration      │ │  └──────┬────────┘   │
│  │  │ useMeasurements · useSprintMarkers│ │         │            │
│  │  │ useCoM · useTrimCrop             │ │         │            │
│  │  └──────────────────────────────────┘ │         │            │
│  └───────────────┬───────────────────────┘         │            │
│                  │                                  │            │
│  ┌───────────────┴───────┐                         │            │
│  │  Telemetry (shell)    │─────────────────────────┘            │
│  │  ContactsTab · CoMTab │                                      │
│  │  JointRow · Sparkline │                                      │
│  └───────────────────────┘                                      │
│                  │                                               │
│       useSprintMetrics (hook)                                    │
│            sprintMath.ts (pure)                                  │
│                  │                                               │
│   POST /video/frames (SLFB)  ·  POST /infer/video (SSE)         │
└──────────────────┼───────────────────────────────────────────────┘
                   │
┌──────────────────▼───────────────────────────────────────────────┐
│  Backend (FastAPI, 127.0.0.1:8000)                               │
│                                                                  │
│  GET  /health          readiness, GPU device & model presets     │
│  POST /video/frames    SLFB v1 OpenCV JPEG frame-buffer pack     │
│  POST /infer/video     SSE: tracking/pose progress + 2D result   │
│                                                                  │
│  OpenCV → sparse keyframe detection + global athlete tracking    │
│  Batched 2D RTMPose (Halpe-26 → 23 kpts | RTMW-L → 133 kpts)     │
│  ONNX Runtime → GPU (DirectML / CUDA / CoreML) or tuned CPU      │
└──────────────────────────────────────────────────────────────────┘
```

## Data Flow

### 1. Frame Buffer & Pose Inference

When a video is loaded, the frontend asynchronously requests `POST /video/frames`. For clips up to `1,200` frames, OpenCV decodes exact sequential frames `0..N-1` and returns a compact binary JPEG pack (`SLFB` v1). The frontend stores it in `VideoFrameBuffer` (`frontend/src/lib/frameBuffer.ts`) with a 200-frame GPU `ImageBitmap` LRU cache so playback at any speed (`1/16×`–`4×`) and hold-to-scrub seeking paint video + skeleton synchronously in ~0.05 ms with zero `<video>` seek stalls or clock drift. Longer clips fall back seamlessly to `<video>` with `requestVideoFrameCallback` (`metadata.mediaTime`).

When pose analysis is enabled, the frontend POSTs the video blob to `POST /infer/video?preset=accurate` (`fast`, `accurate`, or `wholebody`). The backend runs a two-pass pipeline: sparse keyframe global primary-athlete tracking followed by batched 2D RTMPose inference on GPU (DirectML / CUDA / CoreML) or tuned CPU.

Two SSE event types are emitted:

| Event type | When | Payload |
| --- | --- | --- |
| `progress` | Throttled (~12 Hz) | `{ phase, frame, total, pct, fps, elapsed, eta }` |
| `result` | Once, at the end | `{ fps, frame_width, frame_height, total_frames, n_kpts, preset, device, frames }` |

### 2. Keypoint Wire Format

Each entry in `result.frames` is a flat 2D-only `number[]` of length `n_kpts × 3`:

```
[ x0, y0, s0,  x1, y1, s1,  ...  xN, yN, sN ]   ← 2D coords + confidence score
```

`n_kpts` is `23` for `fast`/`accurate` (Halpe-26 body+feet remapped to canonical COCO indices `0–22`) or `133` for `wholebody` (RTMW-L 2D).

### 3. Metrics Computation

Once inference finishes, `useSprintMetrics` runs a single `useMemo` pass over all frames:

1. Extracts per-landmark point arrays (`score ≥ 0.35`) and repairs 1-frame left/right leg-crossover swaps and isolated glitch spikes (`repairLegCrossovers`)
2. Fits a shared sloped ground-plane line `y_ground(x) = a + b·x` across low-velocity stance candidates and detects ground contacts with dual-cue height + foot-velocity pinning and Catmull-Rom sub-frame crossing
3. Computes interior joint angles, anatomical trunk (`hipMid → shoulderMid`), thigh, and shin inclinations using Kalman+RTS occlusion smoothing and FPS-adaptive Savitzky-Golay differentiation
4. Builds the 12-segment de Leva/Dempster CoM trajectory with monotonic pre-filtering and a Reinsch cubic smoothing spline
5. Runs `validateSprintMetrics` to flag out-of-range metrics, missed contralateral steps, and `SL × SF ≈ v_CoM` discrepancies

All pure math lives in [`sprintMath.ts`](/frontend/metrics#sprintmathts) — framework-free TypeScript with no React dependencies.

### 4. Rendering

All overlays share unified `object-fit: contain` + zoom/pan/flip coordinate transforms via `frontend/src/lib/viewportCoords.ts`. `PoseOverlay` renders **outside** the CSS zoom/pan/flip wrapper so labels stay crisp and right-side-up under `flipH` and 8× zoom, and only resizes its canvas backing store when dimensions actually change.

| Overlay | Purpose |
| --- | --- |
| `PoseOverlay` | Draws the 23- or 133-keypoint skeleton, contacts, markers, and CoM |
| `CalibrationOverlay` | 2-Point or Multi-Point (polynomial lens) pixel-to-metre calibration |
| `MeasurementOverlay` | Freehand distance and angle measurements |
| `CropOverlay` | Box selection for video crop |

`Dashboard` and `Viewport` are wrapped in `ErrorBoundary` for graceful crash recovery.

### Timeline

The `Timeline` component replaces the simple scrubber bar with a multi-lane, zoomable timeline. It reads ground contacts, CoM events, speed data, and sprint markers directly from `VideoContext`. Four lanes are stacked vertically:

| Lane | Content |
| ---- | ------- |
| **Frame ruler** | Adaptive tick marks + frame numbers (interval adjusts to zoom level) |
| **Contacts (GC)** | Coloured blocks — green for left foot, orange for right foot |
| **Events (EV)** | Violet dots for CoM events, sky/red triangles for sprint start/finish |
| **Speed (SPD)** | SVG polyline of horizontal CoM speed |

A vertical playhead spans all lanes. When zoomed in, a minimap bar below the timeline shows the visible region within the full clip. The control section auto-sizes to its content rather than using a fixed height.

### Command Palette

`Ctrl+K` opens a searchable command palette (powered by [cmdk](https://cmdk.paco.me/)) that provides access to all major actions without reaching for buttons. Actions are grouped into categories:

| Group | Examples |
| ----- | -------- |
| **Navigation** | Go to any workflow stage (also `1`–`5` keys) |
| **Playback** | Play/pause, step, jump, set speed |
| **Tools** | Start calibration, measure distance/angle, toggle pose, trim & crop |
| **Sprint** | Set/clear start frame, reset sprint analysis |
| **View** | Toggle telemetry, pose panel, measurement panel |
| **File** | Upload video |

Global keyboard shortcuts are handled by `useKeyboardShortcuts`, which reads from `CommandContext`. The Header shows a clickable `Ctrl+K` badge so new users can discover the palette.

## Stage-Based Workflow

The UI is organised around five sequential stages. A `StageBar` at the top of the control section shows progress:

| Stage       | Purpose                                  | Completion condition                        |
| ----------- | ---------------------------------------- | ------------------------------------------- |
| **Import**  | Load a video file                        | Video metadata exists                       |
| **Calibrate** | Set a scale reference (pixels → metres) | Calibration data set                        |
| **Analyse** | Run pose estimation                      | Pose status = `ready`                       |
| **Measure** | Place sprint markers, take measurements  | Any measurement, contact, or marker exists  |
| **Report**  | Review telemetry, trim/crop, export      | N/A (viewing stage)                         |

Stages are **navigational, not gatekeeping** — users can click any unlocked stage tab. Controls outside the active stage are dimmed (40% opacity) but remain interactive. The stage auto-advances from Import → Calibrate when a video is loaded.

## State Management

SprintLab uses four React Contexts rather than a global state library:

### `UIContext`

Manages the workflow stage and cross-component UI state:

- `stage` — currently active stage tab (`import | calibrate | analyse | measure | report`)
- `completion` — per-stage boolean flags derived from live state
- `hasVideo` — whether a video file has been loaded (gates stage accessibility)

### `VideoContext` & `VideoFrameContext`

`VideoContext` holds video metadata, calibration, computed `SprintMetrics`, ground contacts, and sprint markers. High-frequency `currentFrame` updates are split into `VideoFrameContext` / `VideoFrameSetterContext` (`useCurrentFrame`, `useSetCurrentFrame`) so per-frame ticks do not re-render consumers that only read metadata. Similarly, `StatusContext` is split into `StatusStateContext` (`StatusBar`) and `StatusActionsContext` (`useStatusActions` in `Viewport`) so updating the status bar timecode never re-renders `Viewport`.

### `PoseContext`

A minimal context for pose processing status: `idle | loading | ready | error`. Used by the Telemetry panel to decide what empty state to display.

### `CommandContext`

A lightweight action registry. Components register named callbacks (e.g. `toggle-play`, `start-calibration`) and the `CommandPalette` and `useKeyboardShortcuts` hook read from this registry. This decouples action producers (Viewport, Dashboard) from consumers (palette, hotkeys) without adding more fields to VideoContext.

### Why four contexts?

`VideoContext` is large — it covers video state, calibration, and metrics all in one place to avoid deeply nested prop drilling. `PoseContext` is kept separate because its state is only relevant to a small number of components and changes at a different lifecycle (only during inference). `UIContext` owns presentation-layer state (stage navigation, completion indicators) that multiple components need but that doesn't belong in the data-oriented `VideoContext`. `CommandContext` is a thin action bus — it only stores function references, not state, and avoids coupling the command palette to every component it can control.

## Visual System

### Typography

Two-font system: **Figtree Variable** (`font-sans`) for UI text (labels, headers, buttons) and **TheSansMonoSCd** (`font-mono`) for data (readouts, timecodes, tables, sparkline tooltips). The base font is Figtree; data-heavy elements opt in to mono via Tailwind's `font-mono` class.

### Stage Accent Colors

Each workflow stage has a unique accent color used in the StageBar tab, active badge, and indicator bar:

| Stage     | Color   |
| --------- | ------- |
| Import    | Sky     |
| Calibrate | Amber   |
| Analyse   | Violet  |
| Measure   | Emerald |
| Report    | Orange  |

Accent tokens are exported from `UIContext` as `STAGE_ACCENT` for use across components.

### Depth & Glassmorphism

Panels use `bg-white/80 dark:bg-zinc-950/80 backdrop-blur-sm` for a frosted-glass effect. The control section casts an upward shadow (`shadow-[0_-2px_8px_...]`) to separate it from the viewport. Overlay side panels (PosePanel, MeasurementPanel, TrimCropPanel) use `backdrop-blur-sm` with 95% opacity backgrounds.

### Micro-interactions

All icon buttons and stage tabs use `active:scale-90` (or `active:scale-95` for stage tabs) for tactile press feedback. Transitions use `duration-150` for responsiveness.

## Design Decisions

### SSE instead of WebSockets

Inference is a one-way push: the backend sends data, the frontend only receives. SSE is simpler and more appropriate than WebSockets for this pattern — it uses plain HTTP, works through proxies, and reconnects automatically.

### Client-side video processing

Video trimming, cropping, and export use FFmpeg.js (compiled to WebAssembly). This means no video data is sent to any server for those operations — the entire editing pipeline runs in the browser. This is both faster (no upload round-trip) and more privacy-preserving.

### Pure math layer

All biomechanics computation is extracted into `sprintMath.ts` — a file with zero React dependencies. This makes the math fully unit-testable with Vitest without any DOM or component setup. See the [Math Reference](/math) for the full equations.

### Confidence thresholding

Keypoints with a score below `0.35` are treated as `null`. Null gaps in time series are smoothed through with a confidence-weighted constant-velocity Kalman filter + RTS backward smoother (`kalmanSmooth1D`) before FPS-adaptive Savitzky-Golay differentiation, avoiding freeze-snap artefacts during occlusion.
