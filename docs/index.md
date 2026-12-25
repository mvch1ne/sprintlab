---
layout: home

hero:
  name: SprintLab
  text: Sprint Kinematic Analysis from Video
  tagline: Research-level biomechanics. No lab required. Free and open-source.
  actions:
    - theme: brand
      text: Get Started
      link: /architecture
    - theme: alt
      text: Biomechanics Guide
      link: /biomechanics
    - theme: alt
      text: Math Reference
      link: /math
    - theme: alt
      text: GitHub
      link: https://github.com/mvch1ne/sprintlab

features:
  - title: GPU-Accelerated 2D Pose Engine
    details: Two-pass global primary-athlete tracking and batched 2D RTMPose SimCC via ONNX Runtime (DirectML, CUDA, CoreML, or tuned CPU) with Fast, Accurate (23 body+feet kpts), and Wholebody (133 kpts) presets.
  - title: Frame-Exact Playback & Scrubbing
    details: Local OpenCV binary frame buffer (SLFB v1) with a GPU ImageBitmap LRU cache keeps video and skeleton strictly locked at every playback speed (1/16×–4×) and during smooth hold-to-scrub seeking.
  - title: Biomechanics & Automated Sanity Checks
    details: Sloped-ground + velocity-pinning ground contact detection, crossover repair, 12-segment de Leva CoM, Force-Velocity profiling, bilateral ASI %, and automated physiological plausibility checks.
  - title: 2-Point & Multi-Point Calibration
    details: Calibrate with a single reference line or 3+ track markers for 2nd-order polynomial lens-distortion and camera-tilt correction.
---

## What is SprintLab?

SprintLab is a desktop and web application for kinematic analysis of sprint videos. Upload a video, run GPU-accelerated pose estimation, calibrate a reference distance, and get a full breakdown of your sprint mechanics — ground contacts, step/stride lengths, joint angles, center-of-mass velocity, Force-Velocity profile, and automated sanity checks.

It was built by an athlete and engineer from Ghana, West Africa, where biomechanics labs and sports science infrastructure are essentially nonexistent. The goal is to give any athlete, anywhere, access to the kind of analysis that was previously only available in well-funded research settings.

## How to read these docs

- **[Biomechanics & Optimization](/biomechanics)** — complete sprint performance optimization framework explaining every metric, Step vs. Single-Leg Stride temporal decomposition (`GCT + Flight = Step T` and `GCT + Swing = Stride T`), Force-Velocity profiling, and a diagnostic decision matrix.
- **[Architecture](/architecture)** — how the Electron shell, React frontend, FrameBuffer, and FastAPI/ONNX backend fit together.
- **[Desktop App](/desktop_app)** — one-click launch, Electron architecture, packaging, and troubleshooting.
- **[Math Reference](/math)** — full derivations for angles, Kalman+RTS, Savitzky-Golay, sloped-ground contact detection, smoothing splines, F-V profiling, and sanity checks.
- **Frontend** — deep dives into Viewport, Pose Engine, Calibration, Metrics Engine, and Telemetry.
- **Backend** — the FastAPI server, two-pass `PoseEngine`, binary `SLFB` frame packs, and SSE API.
- **[Testing](/testing)** — test strategy, 65 frontend + 15 backend unit/integration tests, and how to run the suites.
