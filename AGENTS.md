# SprintLab — Workspace Agent Rules

SprintLab is an Electron 36 + React 19 / TypeScript 5.9 / Vite 7 + FastAPI / OpenCV / ONNX Runtime desktop application for sprint biomechanics video analysis.

## Repository Map

- `frontend/` — React SPA, TailwindCSS 4, Radix/Shadcn UI, FFmpeg.js WASM trim/crop, Vitest unit tests.
- `backend/` — FastAPI server (`server.py`) + hardware-accelerated 2-pass 2D pose engine (`pose_engine.py`) + pytest suite (`tests/`).
- `electron/` — Electron main process (`main.js`) and sandboxed preload (`preload.js`).
- `docs/` — VitePress documentation site (`npm run docs:build` inside `docs/`).
- `start.bat` / `start.sh` / root `package.json` (`npm start`) — one-click launchers for backend + frontend + Electron.
- `.agents/skills/` — project-specific Antigravity runbooks (`sprintlab-verify`, `sprintlab-biomechanics`, `sprintlab-release`).

## Architectural Invariants

Follow these rules whenever modifying the codebase:

1. **Pure Biomechanics Math Layer**
   - All pure biomechanics math (angles, Kalman+RTS, Savitzky-Golay, segmental CoM, polynomial calibration, smoothing splines, crossover repair, sloped ground-line IRLS, F-V profiling, sanity validation) MUST live in `frontend/src/components/dashboard/sprintMath.ts` with zero React or DOM imports.
   - Every new or changed function in `sprintMath.ts` must have unit tests in `frontend/src/components/dashboard/__tests__/sprintMath.test.ts`.
   - Shared pixel-to-metre scaling (`buildScaleOps` in `useSprintMetrics.ts`) must be reused by `useSprintMarkers.ts` so manual/edited contacts honour `polyCalibration` and `poseFrameH`.

2. **Unified Viewport Coordinates & Overlay Rendering**
   - All overlay coordinate transforms (`CalibrationOverlay`, `MeasurementOverlay`, `CropOverlay`, `PoseOverlay`) MUST go through `frontend/src/lib/viewportCoords.ts` (`containRect`, `videoNormToScreen`, `screenToVideoNorm`).
   - `PoseOverlay` stays **outside** the CSS zoom/pan/flip transform wrapper so labels render right-side-up under `flipH` and strokes stay crisp at up to 8× zoom.
   - Never assign `canvas.width` / `canvas.height` unconditionally on every draw in `PoseOverlay.tsx`; only resize when dimensions actually change to avoid GPU backing-store reallocation stalls.

3. **Frame-Exact Playback & Seeking**
   - `VideoLayer` uses `VideoFrameBuffer` (`frontend/src/lib/frameBuffer.ts`, fed by `POST /video/frames` `SLFB` v1 binary packs) with vsync-anchored `requestAnimationFrame` playback (quarter-frame phase lead) as its primary renderer so video and `PoseOverlay` stay strictly frame-locked at all speeds (`1/16×`–`4×`) and during hold-to-scrub (`←`/`→` or step buttons).
   - Keep `<video>` mounted with `className="absolute w-px h-px opacity-0 pointer-events-none"` (never `display: none` / `hidden`, which causes Chromium to throttle off-screen decoding) and use `requestVideoFrameCallback` (`metadata.mediaTime`) in `<video>` fallback mode.
   - Keep `StatusStateContext` / `StatusActionsContext` (`useStatusActions` in `Viewport`) and `VideoFrameContext` / `VideoFrameSetterContext` split so high-frequency frame/status updates do not re-render `Viewport`.

4. **Backend Pose Engine & API**
   - Keep `backend/server.py` thin (validation, upload streaming, HTTP/SSE transport); put inference and tracking logic in `backend/pose_engine.py`.
   - Preserve hardware auto-detection priority (`CUDAExecutionProvider` → `DmlExecutionProvider` with discrete DXGI GPU selection → `CoreMLExecutionProvider` → tuned `CPUExecutionProvider`), 2-pass global primary-athlete tracking, batched 2D RTMPose inference, and 2D-only wire format (`n_kpts × 3`).
   - Preserve upload security guards: extension allowlist, chunked streaming with `SPRINTLAB_MAX_UPLOAD_MB` cap, `cap.isOpened()` check, temp-file cleanup in `finally`, and localhost CORS regex.
   - Never require a GPU, camera, or downloaded ONNX weights to run `backend/tests/`.

5. **Electron Security & Lifecycle**
   - Keep `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` in `electron/main.js`.
   - Keep path-traversal guards, COOP/COEP headers (`SharedArrayBuffer` for FFmpeg WASM), `shell.openExternal` allowlisting for `https?://` links, and Windows `taskkill /T /F` backend cleanup on `before-quit`.

6. **Documentation Parity (Mandatory)**
   - Keeping documentation strictly up to date is a **first-class, high-priority requirement** — never treat a feature, metric, API, architecture, or workflow change as complete until every affected doc is updated in the same task:
     - **Root & component docs:** `README.md`, `backend/README.md`, `CONTRIBUTING.md`.
     - **VitePress site (`docs/`):** `docs/index.md`, `docs/biomechanics.md`, `docs/math.md`, `docs/architecture.md`, `docs/desktop_app.md`, `docs/testing.md`, `docs/frontend/*`, `docs/backend/*`, and `docs/.vitepress/config.ts` whenever pages are added or restructured.
     - **UI metric tooltips & anchors:** `frontend/src/components/dashboard/telemetry/metricCatalog.ts` — keep every `docPath` anchor synchronized with headings in `docs/biomechanics.md`.
     - **Workspace skills:** `.agents/skills/*/SKILL.md` whenever domain invariants, pipelines, or verification steps change.

## Verification Commands

Always run the relevant checks after changes (on Windows PowerShell 5.1, use `;` and check `$LASTEXITCODE`, never `&&`):

- **Frontend:** `cd frontend` → `npx tsc -b --noEmit`, `npm run lint`, `npm test`, `npm run build`
- **Backend:** `cd backend` → `python -m pytest -v`
- **Electron:** `node --check electron/main.js` and `node --check electron/preload.js`
- **Docs:** `cd docs` → `npm run docs:build`
