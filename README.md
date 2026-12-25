![Logo](https://github.com/mvch1ne/sprintlab/blob/main/frontend/public/logo.png)
![Demo](https://github.com/mvch1ne/sprintlab/blob/main/frontend/public/demo.gif)

SprintLab is a desktop application I made to help sprinters perform kinematic analysis on their training videos so they can gain insights and improve their performance. It's built with Electron and a React/TypeScript frontend, and coupled with a Python backend built with FastAPI and RTMLib for highly accurate, research-level pose estimation and tracking of body landmarks. The desktop app bundles everything into a single installer — no Python, no server setup, just download and run.

The app lets users upload videos, calibrate real-world distances and compute performance metrics like ground contact times, stride length, joint angles, linear and angular velocities, acceleration, and more — all from just a video.

This project is very personal to me. As an athlete and engineer from Ghana, West Africa, where biomechanics labs are pretty much non-existent, I looked around for a tool to help level the playing field and realized I had to build it myself. SprintLab is open to everyone worldwide, but my major motivation is to help bridge the resource gap in underdeveloped parts of the world, like Africa. I'm excited to see how it helps athletes everywhere.

### [FULL DOCUMENTATION WEBSITE→](https://mvch1ne.github.io/sprintlab/)

### [DEMO VIDEO →](https://youtu.be/4RrcAlu0W9Q)

---

## Table of Contents

- [Download](#download)
- [Features](#features)
- [Architecture](#architecture)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Building from Source](#building-from-source)
- [How It Works](#how-it-works)
- [Metrics Reference](#metrics-reference)
- [Testing](#testing)

---

## Download

A pre-built Windows installer is available on the [**Releases page**](https://github.com/mvch1ne/sprintlab/releases).

| Platform | File                                         | Notes                         |
| -------- | -------------------------------------------- | ----------------------------- |
| Windows  | `SprintLab Setup x.x.x.exe` (NSIS installer) | Available on Releases page    |
| macOS    | `SprintLab-x.x.x.dmg`                        | Build from source (see below) |
| Linux    | `SprintLab-x.x.x.AppImage`                   | Build from source (see below) |

> **Windows users:** Right-click the installer and choose **Run as administrator**. Windows SmartScreen may also show a warning because the binary is not code-signed — click **More info → Run anyway** to proceed.

> **Note:** On first launch, SprintLab downloads the ONNX pose-estimation model weights (~70 MB) and caches them locally. An internet connection is required for this one-time download.

---

## Features

- **AI Pose Estimation** — Hardware-accelerated 2D pose estimation via ONNX Runtime (DirectML GPU on Windows, CUDA, CoreML on macOS, or tuned multi-threaded CPU) with global primary-athlete tracking and batched RTMPose SimCC inference. Choose between **Fast** (RTMPose-M Halpe-26, 23 body+feet kpts), **Accurate** (RTMPose-X Halpe-26, 23 high-res body+feet kpts, default), and **Wholebody** (RTMW-L 2D, 133 kpts incl. hands), streamed over Server-Sent Events
- **Interactive 3D & Broadcast Overlays** — Five curated visualization modes (**Video** broadcast optical skeleton with tapered bones & connected torso/head halo, **3D** lazy-loaded Three.js WebGL studio with a Ralph Mann-inspired sculpted articulated athlete, real PBR shadows, scrolling virtual track, full OrbitControls wheel/button zoom & camera presets, **Mannequin** sculpted 2.5D volumetric figure, **Analytics** live on-body joint angle protractors & velocity-colored CoM trail, and **Holo** full Analytics HUD on a futuristic studio blueprint) with unified Left Emerald / Right Orange coding
- **Frame-Exact Playback & Smooth Scrubbing** — OpenCV binary frame buffer (`POST /video/frames`) with a GPU `ImageBitmap` LRU cache keeps video and skeleton strictly frame-locked at every speed (`1/16×`–`4×`) and during smooth `requestAnimationFrame` hold-to-scrub (`←`/`→` or step buttons), with `requestVideoFrameCallback` `<video>` fallback for long clips
- **Ground Contact Detection & Sanity Checks** — Dual-cue sloped-ground (`y = a + b·x`) + zero-velocity foot-pinning detector with 1-frame leg-crossover repair, Catmull-Rom sub-frame crossing, bilateral asymmetry (ASI %), and automated biomechanics sanity checks (`GCT`, `Flight`, `Step/Stride`, `Freq`, `Peak Speed`, and `SL × SF ≈ v_CoM` cross-check)
- **Joint Angle Tracking** — Per-frame interior angles for hip, knee, ankle, shoulder, elbow, and wrist (in Wholebody mode), plus anatomical trunk (`hipMid → shoulderMid`), thigh, and shin inclinations — Kalman+RTS smoothed and Savitzky-Golay differentiated for velocity and acceleration
- **Center of Mass Trajectory & Force-Velocity** — 12-segment de Leva/Dempster CoM with monotonic pre-filtering, Reinsch cubic smoothing spline velocity/acceleration, fly-zone integral QA, and optional Samozino/Morin horizontal Force-Velocity profiling
- **Smart 2-Point, Athlete Height & Multi-Point Calibration** — Snap two points onto your detected foot-strike running path with automatic sloped-axis projection, pose-based camera-yaw perspective correction, 1-click track presets (`10m` / `20m` / `30m` / `8.50m` W100H / `9.14m` M110H), Start/Finish marker sync, and inverse-variance **Cones + Athlete Height precision fusion** (with a `12%` mismatch guard); calibrate with **zero cones** via Athlete Height (pose-based, no standing frame needed); or use 3+ markers for 2nd-order polynomial lens calibration on ultra-wide lenses. Includes built-in **Recording Tips** in the app for best trackside capture (`1×` lens, `60–240 fps`, static tripod)
- **Distance and Angle Measurement** — Freehand measurement overlay for any distance or angle visible in the frame
- **Video Trim and Crop** — Cut the video to the exact sprint window and crop to remove irrelevant parts, all in the browser via FFmpeg.js (no upload required)
- **Sprint Timing & Distance Splits** — Static (block/standing start with live Race/Move Time, Mean Speed, click-to-seek `5 m`/`10 m`/Finish Distance Splits, and configurable reaction time) and flying-start zone timing modes, with frame-accurate sprint start confirmation
- **Telemetry Panel** — Interactive sparklines for every metric with a playhead that tracks the current video frame, plus a tabbed layout across Steps, Lower body, Upper body, and CoM

---

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│  Browser (React SPA)                                         │
│                                                              │
│  ┌──────────────────────────────────────┐  ┌─────────────┐  │
│  │  Viewport (orchestrator)             │  │  VideoCtx   │  │
│  │  ┌─────────────────────────────────┐ │  │  (shared    │  │
│  │  │ useVideoPlayback · useZoomPan   │ │  │   state)    │  │
│  │  │ useCalibration · useMeasurements│ │  └──────┬──────┘  │
│  │  │ useSprintMarkers · useCoM       │ │         │         │
│  │  │ useTrimCrop                     │ │         │         │
│  │  └─────────────────────────────────┘ │         │         │
│  └──────────────┬───────────────────────┘         │         │
│                 │                                  │         │
│  ┌──────────────┴───────┐                         │         │
│  │  Telemetry (shell)   │─────────────────────────┘         │
│  │  ContactsTab · CoMTab│                                   │
│  │  JointRow · Sparkline│                                   │
│  └──────────────────────┘                                   │
│                 │                                            │
│      useSprintMetrics (hook)                                 │
│           sprintMath.ts (pure)                               │
│                 │                                            │
│      POST /infer/video  ←→  SSE stream                      │
└─────────────────┼────────────────────────────────────────────┘
                  │
┌─────────────────▼────────────────────────────────────────────┐
│  Backend (FastAPI)                                            │
│                                                              │
│  GET  /health         — readiness, GPU device & presets     │
│  POST /video/frames   — SLFB v1 JPEG frame buffer pack      │
│  POST /infer/video    — SSE: tracking/pose progress + 2D    │
│                                                              │
│  OpenCV → sparse keyframe detection + global athlete track  │
│  Batched RTMPose 2D (Halpe-26 / RTMW) → 23 or 133 kpts      │
│  ONNX Runtime → GPU (DirectML/CUDA/CoreML) or tuned CPU     │
└──────────────────────────────────────────────────────────────┘
```

The frontend never blocks waiting for inference to finish. The backend streams a `progress` SSE event after every frame (frame index, %, FPS, ETA) and a single `result` event at the end containing all frame data. The frontend stores keypoints in a `Map<frameIdx, Keypoint[]>` and computes all metrics in a single `useMemo` pass once the result arrives.

Video trimming, cropping, and export are handled entirely in the browser using FFmpeg.js (WASM) — no video data leaves the device for those operations.

---

## Tech Stack

### Desktop

| Concern   | Library / Tool                           |
| --------- | ---------------------------------------- |
| Shell     | Electron 36                              |
| Packaging | electron-builder (NSIS / DMG / AppImage) |

### Frontend

| Concern          | Library / Tool                            |
| ---------------- | ----------------------------------------- |
| Framework        | React 19 + TypeScript 5.9                 |
| Build            | Vite 7                                    |
| Styling          | TailwindCSS 4 + Figtree variable font     |
| UI Components    | Radix UI + Shadcn/ui                      |
| Icons            | Lucide React · Huge Icons                 |
| Video processing | FFmpeg.js (WASM)                          |
| Testing          | Vitest 3 · jsdom · @testing-library/react |

### Backend

| Concern           | Library / Tool                         |
| ----------------- | -------------------------------------- |
| Framework         | FastAPI (async)                        |
| Pose estimation   | Batched 2D RTMPose (Halpe-26 / RTMW via ONNX) |
| Video I/O         | OpenCV                                        |
| Inference runtime | ONNX Runtime (DirectML / CUDA / CoreML / CPU) |
| Testing           | pytest · pytest-asyncio · httpx        |

---

## Project Structure

```
sprintlab/
├── .agents/
│   └── skills/                              # Antigravity workspace skills (verify, biomechanics, release)
├── AGENTS.md                                # Antigravity workspace rules & invariants
├── electron/
│   ├── main.js                              # Electron main process (window, backend spawn, static server, menu)
│   └── preload.js                           # Sandboxed context bridge (fullscreen IPC)
│
├── frontend/
│   ├── src/
│   │   ├── hooks/                             # Custom hooks extracted from Viewport
│   │   │   ├── useVideoPlayback.ts            # Video loading, playback state, frame tracking
│   │   │   ├── useFrameBuffer.ts              # OpenCV SLFB v1 binary frame-buffer loader
│   │   │   ├── useZoomPan.ts                  # Viewport zoom/pan transforms
│   │   │   ├── useCalibration.ts              # 2-point & multi-point polynomial calibration
│   │   │   ├── useMeasurements.ts             # Distance & angle measurement tools
│   │   │   ├── useSprintMarkers.ts            # Sprint markers, manual/merged contacts
│   │   │   ├── useCoM.ts                      # Centre of Mass display & events
│   │   │   ├── useTrimCrop.ts                 # Trim & crop panel state
│   │   │   └── useKeyboardShortcuts.ts        # Global hotkeys & rAF hold-to-scrub
│   │   ├── components/
│   │   │   ├── dashboard/
│   │   │   │   ├── viewport/
│   │   │   │   │   ├── PoseEngine/            # Pose detection + skeleton overlay
│   │   │   │   │   ├── CalibrationAndMeasurements/  # Calibration + measurement tools
│   │   │   │   │   ├── TrimAndCrop/           # FFmpeg.js trim/crop UI
│   │   │   │   │   ├── StatusBar/             # Split status state/actions bar
│   │   │   │   │   ├── videoUtilities/        # Export + frame helpers
│   │   │   │   │   ├── controls/              # Split control panel sub-components
│   │   │   │   │   │   ├── PlaybackControls.tsx
│   │   │   │   │   │   ├── CalibrationControls.tsx
│   │   │   │   │   │   ├── PoseControls.tsx
│   │   │   │   │   │   ├── SprintControls.tsx
│   │   │   │   │   │   ├── Timeline.tsx
│   │   │   │   │   │   └── shared.tsx         # IconBtn, Readout, Separator
│   │   │   │   │   ├── StageBar.tsx           # Workflow stage tabs
│   │   │   │   │   ├── VideoLayer.tsx         # FrameBuffer + rVFC <video> renderer
│   │   │   │   │   ├── Viewport.tsx           # Orchestrator — composes hooks + overlays
│   │   │   │   │   └── ControlPanel.tsx       # Thin layout composing control groups
│   │   │   │   ├── telemetry/
│   │   │   │   │   ├── Telemetry.tsx          # Tab shell — composes sub-components
│   │   │   │   │   ├── Sparkline.tsx          # Reusable SVG sparkline
│   │   │   │   │   ├── SectionHead.tsx        # Sticky section header
│   │   │   │   │   ├── JointRow.tsx           # Joint angle row with sparkline
│   │   │   │   │   ├── ContactsTab.tsx        # Sanity QA, ASI symmetry & per-step table
│   │   │   │   │   └── CoMTab.tsx             # Static (F-V) + flying (QA) CoM analysis
│   │   │   │   ├── useSprintMetrics.ts        # React hook — metrics & contact engine
│   │   │   │   ├── sprintMath.ts              # Pure math & sanity validation (no React)
│   │   │   │   ├── VideoContext.tsx           # Split video state + currentFrame context
│   │   │   │   └── PoseContext.tsx            # Pose processing status
│   │   │   ├── layout/                        # App shell (Header, Dashboard, ErrorBoundary)
│   │   │   └── ui/                            # Shared UI primitives
│   │   ├── lib/                               # viewportCoords.ts, frameBuffer.ts, utils.ts
│   │   ├── test/                              # Vitest setup
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── vitest.config.ts
│   └── package.json
│
├── backend/
│   ├── server.py                            # FastAPI app — /health, /video/frames, /infer/video
│   ├── pose_engine.py                       # GPU 2-pass athlete tracker + batched 2D RTMPose
│   ├── requirements.txt                     # Runtime deps (incl. onnxruntime-directml on Win)
│   ├── requirements-dev.txt                 # Test deps (pytest, pytest-asyncio, httpx)
│   ├── SprintLabBackend.spec                # PyInstaller build spec
│   ├── build_backend.sh / .bat             # Backend build scripts
│   ├── pytest.ini
│   └── tests/
│       ├── conftest.py                      # cv2 + onnxruntime + rtmlib stubs (no GPU needed)
│       └── test_server.py                   # Endpoint + tracking + remapping tests
│
├── start.bat / start.sh                     # One-click system launchers
│
├── scripts/
│   └── generate-icons.js                    # Renders SVG logo → 1024×1024 PNG
│
├── build/                                   # Generated icon assets (git-ignored)
├── electron-builder.yml                     # Cross-platform packaging config
├── package.json                             # Root — Electron entry point
├── tasks.md
└── README.md
```

---

## Getting Started

### One-Click Launch (Recommended)

Start the Python pose backend, Vite frontend, and Electron desktop app together with a single click or command — closing the app window automatically stops all background services:

- **Windows:** Double-click **`start.bat`** in the project root
- **macOS / Linux:** Run **`./start.sh`**
- **Any platform (CLI):**
  ```bash
  npm start          # Backend + Frontend + Electron desktop app
  npm run start:web  # Backend + Frontend in your default browser
  ```

### Desktop App — Manual Development Mode

Run the app with Electron pointing at the Vite dev server (hot reload enabled):

```bash
# Terminal 1 — start the Python backend
cd backend
pip install -r requirements.txt
uvicorn server:app --port 8000 --reload

Shortcut:
cd backend && pip install -r requirements.txt && uvicorn server:app --port 8000 --reload

# Terminal 2 — start Electron + Vite together
npm install        # root (first time only)
npm run electron:dev
```

### Web / Browser Mode

Run without Electron — useful for frontend-only work:

```bash
# Terminal 1
cd backend && uvicorn server:app --reload

# Terminal 2
cd frontend && npm install && npm run dev
```

Open `http://localhost:5173` in a desktop browser.

> On first start the backend downloads the ONNX model weights for the default `accurate` preset (`YOLOX-tiny` + `RTMPose-X` Halpe-26) into `~/.cache/rtmlib`. Subsequent starts are instant. The server runs at `http://127.0.0.1:8000`.

---

## Building from Source

Produces a self-contained installer with the Python backend bundled — no Python install needed on end-user machines.

### Prerequisites

| Requirement | Version |
| ----------- | ------- |
| Node.js     | ≥ 20    |
| Python      | ≥ 3.10  |
| pip         | latest  |

### Step 1 — Build the Python backend

PyInstaller compiles the FastAPI server and all ML dependencies into a standalone binary.

> **Windows:** Run this step in a **non-administrator** terminal. PyInstaller warns when run as admin and will block it in a future version. Only the packaging step (Step 3) needs Administrator.

```bash
# Windows
cd backend
build_backend.bat

# macOS / Linux
cd backend
chmod +x build_backend.sh && ./build_backend.sh
```

Output:

- **Windows:** `backend/dist/SprintLabBackend.exe`
- **macOS / Linux:** `backend/dist/SprintLabBackend`

> **onnxruntime on Windows:** if PyInstaller misses any DLLs, add them to the `binaries` list in `backend/SprintLabBackend.spec` and rebuild.

> **`uvicorn.run()` is required:** `server.py` must have `if __name__ == "__main__": uvicorn.run(...)` at the bottom — this is what starts the HTTP server inside the packaged binary. Without it the binary loads the models and exits silently. The `uvicorn server:app` CLI used in dev mode bypasses this block so dev is unaffected.

### Step 2 — Generate app icons (first time only)

```bash
npm install       # root, if not already done
npm run electron:icons
```

This renders the SprintLab SVG logo to `build/icon.png` (1024×1024) and generates `.ico` / `.icns` for Windows and macOS.

### Step 3 — Copy FFmpeg WASM files and package

FFmpeg runs locally inside the app (no internet required). Copy the WASM files from the installed package, then build — run as a single chained command:

> **Windows:** Run your terminal **as Administrator**. electron-builder needs symlink privileges for its code-signing tools — without it the NSIS step will fail.

**Windows CMD:**

```
copy frontend\node_modules\@ffmpeg\core\dist\esm\ffmpeg-core.js frontend\public\ffmpeg\ && copy frontend\node_modules\@ffmpeg\core\dist\esm\ffmpeg-core.wasm frontend\public\ffmpeg\ && npm run electron:build
```

**macOS / Linux:**

```bash
cp frontend/node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js frontend/public/ffmpeg/ && cp frontend/node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm frontend/public/ffmpeg/ && npm run electron:build
```

Output in `dist-electron/`:

| Platform | Output file                                   |
| -------- | --------------------------------------------- |
| Windows  | `SprintLab Setup x.x.x.exe`                   |
| macOS    | `SprintLab-x.x.x.dmg` _(must build on macOS)_ |
| Linux    | `SprintLab-x.x.x.AppImage`                    |

> **Cross-compilation:** macOS `.dmg` can only be produced on a macOS machine. Windows and Linux builds can be produced on any platform with the right toolchain.

### Step 4 — Publish to GitHub Releases

Requires the [GitHub CLI](https://cli.github.com/) (`gh`). Install it if you haven't already:

```bash
# Windows (if winget shows an msstore error, ignore it — use --source winget explicitly)
winget install GitHub.cli --source winget

# macOS
brew install gh

# Linux
sudo apt install gh   # Debian/Ubuntu
```

> **Windows:** After installing, **close and reopen your terminal** so the PATH update takes effect, then run `gh auth login`.

Then authenticate once:

```bash
gh auth login
```

Run this from the project root after the build completes.

**macOS / Linux (bash — backslash line continuation works):**

```bash
gh release create v1.0.0 \
  "dist-electron/SprintLab Setup 1.0.0.exe" \
  --title "SprintLab v1.0.0" \
  --notes "Windows installer. macOS and Linux users: build from source (see README)."
```

**Windows CMD (must be a single line — no backslash continuation):**

```
gh release create v1.0.0 "dist-electron/SprintLab Setup 1.0.0.exe" --title "SprintLab v1.0.0" --notes "Windows installer. macOS and Linux users: build from source (see README)."
```

The installer is attached as a downloadable asset on the [Releases page](https://github.com/mvch1ne/sprintlab/releases). Update the version tag and filename to match your build output.

### Quick test (no installer)

```bash
npm run electron:pack   # fast unpackaged build in dist-electron/
```

---

## How It Works

### 1. Upload and Inference

Upload an MP4 video. The frontend POSTs it to `POST /infer/video?preset=accurate` (presets: `fast`, `accurate`, `wholebody`). The backend runs a two-pass pipeline:

1. **Tracking pass** — sparse keyframe YOLOX person detection links tracks globally across the clip and selects the primary moving foreground athlete (ignoring spectators/bystanders), then smoothly interpolates per-frame athlete bounding boxes.
2. **Batched pose pass** — runs batched 2D RTMPose SimCC inference on the single tracked athlete using GPU acceleration (DirectML on Windows, CUDA, CoreML on macOS) or tuned CPU threads (`SPRINTLAB_DEVICE=auto|cuda|dml|coreml|cpu`), with automatic low-confidence bbox refinement.

The backend streams two types of SSE events:

- **`progress`** — throttled updates: `{ phase, frame, total, pct, fps, elapsed, eta }`
- **`result`** — sent once at the end: `{ fps, frame_width, frame_height, total_frames, n_kpts, preset, device, frames }`

Each frame in `frames` is a flat array of `n_kpts × 3` floats: `[x0, y0, s0, x1, y1, s1, ...]` (2D coords + confidence score). Halpe-26 (`fast` / `accurate`) is remapped to canonical 23 body+feet keypoints (`0–22`).

### 2. Calibration

Draw a line on the video over a known distance (e.g., the sprint lane markings), type in the real length, and the app computes `pixelsPerMeter`. Every distance-based metric — step length, CoM displacement, foot-to-CoM offset — is then reported in metres.

### 3. Metrics Computation

Once inference finishes, `useSprintMetrics` runs over all frames using the keypoints stored in `VideoContext`. All pure math lives in `sprintMath.ts`. The hook:

1. Extracts per-landmark point series (`score ≥ 0.35`) and runs `repairLegCrossovers` to fix 1-frame left/right swaps and glitches
2. Fits a shared sloped ground line (`fitSlopedGroundLine`) and detects contacts via dual-cue height + foot-velocity pinning, Catmull-Rom sub-frame crossings, and median stance sites
3. Decomposes every push-off into both the **Step Cycle** (`GCT + Flight = Step T`) and the **Single-Leg Stride Cycle** (`GCT + Swing = Stride T`, formal stride `Duty Factor`)
4. Computes interior joint angles (`angleDeg`), anatomical trunk & shin inclinations (`segInclineDeg`), and forward-normalized thigh angles (`segAngleDeg`, `+` = front-side), smoothed with Kalman+RTS and FPS-adaptive cubic Savitzky-Golay
5. Builds the 12-segment de Leva CoM trajectory with monotonic pre-filtering, Reinsch cubic smoothing spline velocity/acceleration, fly-zone integral QA, and optional Samozino/Morin Force-Velocity profiling
6. Validates all metrics against published sprint norms via `validateSprintMetrics`

### 4. Telemetry

The Telemetry panel reads from `VideoContext` and renders interactive sparklines, grouped Step/Stride tables, and rich hover/click tooltips for every metric — each linking directly to the [Sprint Biomechanics & Optimization Guide](https://mvch1ne.github.io/sprintlab/biomechanics).

---

## Metrics Reference

See the full [Sprint Biomechanics & Optimization Guide](https://mvch1ne.github.io/sprintlab/biomechanics) for coaching norms, formulas, and a diagnostic decision matrix.

### Ground Contacts (Step Cycle & Single-Leg Stride Cycle)

| Metric | Description |
| --- | --- |
| Ground Contact Time (`GCT`) | Stance duration from touchdown to liftoff: `(TO_i − TD_i) / fps` |
| Aerial Flight Time (`Flight`) | Zero-contact airborne time immediately after push-off `i`: `(TD_{i+1} − TO_i) / fps` |
| Step Time (`Step T`) | Full alternating step duration: `GCT + Flight = (TD_{i+1} − TD_i) / fps` |
| Step Frequency (`Freq`) | Cadence: `1 / Step T` (Hz) |
| Swing Time (`Swing`) | Exact time this specific leg is off the ground: `(TD_nextSame − TO_i) / fps` |
| Stride Time (`Stride T`) | Full single-leg cycle duration: `GCT + Swing = (TD_nextSame − TD_i) / fps` |
| Stride Duty Factor (`Duty`) | Formal gait duty factor: `GCT / Stride T` (~19–25% at max V) |
| Step / Stride Length | Horizontal ground distance to next alternating (`Step L`) or same-foot (`Stride L`) touchdown |
| Contact Length / Flight Dist | CoM horizontal travel during stance (`C.Len`) and during subsequent flight (`F.Dist`) |
| Step Velocity (`Step V`) | Per-step horizontal speed: `Step L / Step T` (m/s) |
| Sprint RSI (`RSI`) | Reactive strength proxy: `Flight / GCT` (`F_z / BW ≈ 1 + RSI`) |
| Touchdown Distance (`TD Dist`) | Signed horizontal offset `(x_foot − x_CoM) × dir` at touchdown (`+` ahead, `−` behind) |

### Joint Angles (per frame)

All joint angles are interior angles (0°–180°) at the named vertex.

| Joint | Vertex | Arms |
| --- | --- | --- |
| Hip | Hip | Knee → Hip → Shoulder |
| Knee | Knee | Hip → Knee → Ankle |
| Ankle | Ankle | Knee → Ankle → Toe |
| Shoulder | Shoulder | Elbow → Shoulder → Hip |
| Elbow | Elbow | Shoulder → Elbow → Wrist |
| Wrist | Wrist | Elbow → Wrist → Middle MCP (Wholebody mode) |

### Segment Inclinations (per frame)

| Segment | Convention |
| --- | --- |
| Torso | Anatomical trunk (`hipMid → shoulderMid`) from horizontal (90° = upright, <90° = lean) |
| Thigh | Direction-normalized from downward vertical (`+` = front-side, `−` = back-side) |
| Shin | Inclination from horizontal (90° = vertical shin, 0° = horizontal) |

### Center of Mass & Force-Velocity

| Metric | Description |
| --- | --- |
| Displacement | Direction-normalized 12-segment CoM position relative to start line (m) |
| Speed & Acceleration | Reinsch cubic smoothing spline `v(t)` (m/s) and signed `a(t)` (m/s²) |
| Fly Zone Velocity & QA | Sub-frame fly velocity `D / t_fly` plus displacement-integral QA (`∫v dt err %`) |
| Force-Velocity Profile | Samozino/Morin horizontal `F0` (N/kg), `V0` (m/s), `Pmax` (W/kg), and slope `S_fv` |

---

## Testing

SprintLab follows a test-driven development approach. Both suites run without a camera, GPU, or ML model files.

### Frontend — Vitest

**Stack:** Vitest 3 · jsdom · @testing-library/react

Pure biomechanics math lives in `sprintMath.ts` — extracted from the React hook specifically so it can be tested without any framework overhead.

| Test file | What it covers |
| --- | --- |
| `__tests__/sprintMath.test.ts` | Angles, Kalman+RTS, Savitzky-Golay, Catmull-Rom sub-frame crossing, segmental CoM, polynomial calibration, smoothing spline velocity pipeline, ASI, F-V profile, crossover repair, sloped ground-line IRLS, and biomechanical sanity validation |
| `__tests__/sprintMetrics.contacts.test.ts` | Contact detection (flat & sloped camera + velocity pinning), duration bounds, stable IDs, calibrated CoM distance, alternating step metrics, missed-step & block double-support guards |
| `lib/__tests__/viewportCoords.test.ts` | `containRect`, `videoNormToScreen`, `screenToVideoNorm` under zoom, pan, and `flipH` |
| `lib/__tests__/frameBuffer.test.ts` | `SLFB` v1 binary parsing, LRU `ImageBitmap` eviction & `.close()`, `dispose()` |
| `viewport/__tests__/VideoLayer.sync.test.tsx` | Coalesced `<video>` seeks, no-op deadlock guard, and frame-locked `VideoFrameBuffer` stepping |

```bash
cd frontend

npm test            # one-shot (CI)
npm run test:watch  # watch mode
npm run test:ui     # interactive browser UI
```

**Result:** 65 tests across 5 files, all passing.

---

### Backend — pytest

**Stack:** pytest · pytest-asyncio · httpx (ASGI transport)

`backend/tests/conftest.py` registers stubs for `cv2`, `onnxruntime`, and `rtmlib` before `server.py` is imported, so tests run in ~2 seconds with no model downloads or GPU.

| Test file | What it covers |
| --- | --- |
| `tests/test_server.py` | `GET /health` device/preset metadata · `POST /infer/video` (`fast`, `accurate`, `wholebody`, invalid preset, 2D-only wire length, 0-frame, corrupt/disallowed/empty uploads) · `POST /video/frames` (`SLFB` v1 binary format, `204` frame cap, validation) · `pose_engine` unit tests (`remap_halpe26_to_canonical23`, `select_primary_track`, `interpolate_track_bboxes`) |

```bash
cd backend

# Install test deps (first time)
pip install -r requirements-dev.txt

python -m pytest -v
```

**Result:** 15 tests, all passing.

---

### Running both suites

```bash
cd frontend && npm test
cd backend && python -m pytest
```
