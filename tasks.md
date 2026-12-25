# SprintLab — Development Log & Roadmap

## Up Next (Priority)

- [ ] **Publish Updated Docs** — Push `main` so GitHub Actions deploys the updated VitePress documentation (Calibration & Video Capture Guide, Biomechanics Guide, Math Reference) to `https://mvch1ne.github.io/sprintlab/`.
- [ ] **Fresh Desktop Installer Release** — Build and package a new Windows NSIS release installer (via `sprintlab-release`) bundling the Three.js 3D studio, KaTeX metric tooltips, and Smart 2-Point / Athlete Height calibration.
- [ ] **Run-to-Run Comparison & Progress Tracking** — Save sessions locally and compare two sprints side-by-side or overlaid with synced playback, velocity/F–V curves, GCT/Swing/RSI deltas, and telemetry diff across training weeks.
- [ ] **Session Report Export (CSV / PDF)** — One-click export of the Steps table, CoM trajectory/velocity summary, Force–Velocity profile, bilateral asymmetry (ASI %), and diagnostic takeaways.

---

## Upcoming Features

- [ ] **Kinogram Generation** — Composite stride-cycle skeleton overlay image export (automatic interval + event-locked modes).
- [ ] **Annotation Layer** — Frame-pinned drawing tools (pen, arrow, circle, text) with PNG export.
- [ ] **Detachable Panels** — Electron pop-out windows for Telemetry / Timeline on secondary monitors.
- [ ] **Interactive Multi-Athlete Selection & Optional 3D Depth** — Click-to-select target athlete in crowded multi-sprinter races and optional 3D depth metrics (pelvic rotation, step width, arm swing depth).
- [ ] **Multi-Camera Stitching** — Synchronised multi-camera coverage for full 100 m race profiles.

---

## Distribution & Packaging

- [ ] **Code Signing** — Code-sign Windows/macOS installers so SmartScreen / antivirus software does not flag `SprintLab Setup`.

---

## Validation & Research

- [ ] **Lab Validation Study** — Benchmark against optical motion capture and force plates to establish error bounds on contact time, CoM velocity, joint angles, and F–V estimates.
- [ ] **Automated S-MAS Calibration** — Calibrate automated 12-item Sprint Mechanics Assessment Score thresholds once lab ground truth is available.

---

## Recently Completed

- [x] **Smart 2-Point & Athlete Height Calibration + Recording Tips** — Pose foot-path snapping rail, sloped-axis projection, automatic pose-based 1D projective camera-yaw homography, 1-click track presets, Start/Finish marker sync, athlete-height cross-check, zero-cone Athlete Height mode (Standing Frame, 2-spot yaw, Auto from Pose), and in-app Recording Tips.
- [x] **Three.js 3D Studio & Broadcast Overlays** — Lazy-loaded Three.js sculpted athlete studio (with automatic Canvas 3D fallback, fluid zoom & camera presets) and 5 curated modes (`Video`, `3D`, `Mannequin`, `Analytics`, `Holo`) with CoM ground plumb line and auto-hiding calibration reference.
- [x] **Dual Step/Stride Decomposition & KaTeX Tooltips** — Separated Step Cycle (`GCT + Flight = Step T`) from Single-Leg Stride Cycle (`GCT + Swing = Stride T`, formal stride Duty Factor), added offline KaTeX metric tooltips linked to the Sprint Biomechanics & Optimization Guide, and added Force–Velocity slope ($S_{fv}$).
- [x] **GPU Pose Pipeline, Frame-Exact Playback & Sanity QA** — Hardware-accelerated 2-pass RTMPose engine, OpenCV `SLFB` GPU `ImageBitmap` frame buffer with smooth hold-to-scrub, sloped-ground contact detection with leg-crossover repair, and automated biomechanics sanity checks.
