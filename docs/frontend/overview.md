# Frontend Overview

The frontend is a React 19 single-page application written in TypeScript, built with Vite. It is entirely self-contained: pose estimation is offloaded to the backend, but all other processing (metric computation, video trimming, export) happens in the browser.

## Tech Stack

| Concern | Library |
|---|---|
| Framework | React 19 + TypeScript 5.9 |
| Build | Vite 7 |
| Styling | TailwindCSS 4 + Figtree variable font |
| UI primitives | Radix UI + Shadcn/ui |
| Video processing | FFmpeg.js (WebAssembly) |
| State | React Context (`UIContext`, `VideoContext`, `PoseContext`, `CommandContext`) |
| Command palette | cmdk |
| Testing | Vitest 3 + jsdom + @testing-library/react |

## Directory Structure

```
frontend/src/
├── hooks/                             # Custom hooks extracted from Viewport
│   ├── useVideoPlayback.ts            # Video loading, playback, frame tracking
│   ├── useFrameBuffer.ts              # OpenCV SLFB v1 binary frame-buffer loader
│   ├── useZoomPan.ts                  # Viewport zoom/pan transforms
│   ├── useCalibration.ts              # 2-point & multi-point lens calibration
│   ├── useMeasurements.ts             # Distance & angle measurements
│   ├── useSprintMarkers.ts            # Sprint markers, manual/merged contacts
│   ├── useCoM.ts                      # Centre of Mass display & events
│   ├── useTrimCrop.ts                 # Trim & crop panel state
│   └── useKeyboardShortcuts.ts        # Global hotkeys & rAF hold-to-scrub
├── components/
│   ├── dashboard/
│   │   ├── viewport/
│   │   │   ├── PoseEngine/            # Pose detection + skeleton overlay
│   │   │   ├── CalibrationAndMeasurements/
│   │   │   ├── TrimAndCrop/
│   │   │   ├── StatusBar/             # Split StatusStateContext / StatusActionsContext
│   │   │   ├── videoUtilities/        # Export + FPS probing helpers
│   │   │   ├── controls/              # Split control panel sub-components
│   │   │   │   ├── PlaybackControls.tsx
│   │   │   │   ├── CalibrationControls.tsx
│   │   │   │   ├── PoseControls.tsx
│   │   │   │   ├── SprintControls.tsx
│   │   │   │   ├── Timeline.tsx
│   │   │   │   └── shared.tsx
│   │   │   ├── StageBar.tsx           # Workflow stage tabs with completion dots
│   │   │   ├── VideoLayer.tsx         # FrameBuffer + rVFC <video> renderer
│   │   │   ├── Viewport.tsx           # Orchestrator — composes hooks + overlays
│   │   │   └── ControlPanel.tsx       # Thin layout composing control groups
│   │   ├── telemetry/
│   │   │   ├── Telemetry.tsx          # Tab shell — composes sub-components
│   │   │   ├── Sparkline.tsx          # Reusable SVG sparkline
│   │   │   ├── SectionHead.tsx        # Sticky section header
│   │   │   ├── JointRow.tsx           # Joint angle row with memoized sparkline
│   │   │   ├── ContactsTab.tsx        # Sanity QA, ASI symmetry & per-step table
│   │   │   └── CoMTab.tsx             # Static (F-V) + flying (QA) CoM analysis
│   │   ├── useSprintMetrics.ts        # React hook — metrics & contact engine
│   │   ├── sprintMath.ts              # Pure math & sanity validation (no React)
│   │   ├── UIContext.tsx              # Stage workflow + UI state
│   │   ├── VideoContext.tsx           # Split VideoContext + VideoFrameContext
│   │   ├── PoseContext.tsx
│   │   ├── CommandContext.tsx         # Action registry for palette + shortcuts
│   │   └── CommandPalette.tsx         # Ctrl+K searchable command palette (cmdk)
│   ├── layout/                        # Header, Dashboard, ErrorBoundary, HelpModal
│   └── ui/                            # Shared Shadcn components
├── lib/                               # viewportCoords.ts, frameBuffer.ts, utils.ts
└── test/                              # Vitest setup
```

## Component Hierarchy

```
App
├── Header                        ← logo, Ctrl+K badge, help, theme toggle
└── Dashboard                     ← wraps UIProvider → VideoProvider → PoseProvider → CommandProvider
    ├── Viewport                  ← right panel: orchestrator composing 7 hooks
    │   ├── VideoLayer
    │   ├── PoseOverlay
    │   ├── CalibrationOverlay
    │   ├── MeasurementOverlay
    │   ├── CropOverlay
    │   ├── StageBar              ← workflow stage tabs (Import → Report)
    │   └── ControlPanel          ← stage-aware layout composing control groups
    │       ├── PlaybackControls
    │       ├── CalibrationControls
    │       ├── PoseControls
    │       ├── SprintControls
    │       └── Timeline          ← multi-lane zoomable timeline
    ├── Telemetry                 ← left panel: tab shell composing sub-components
    │   ├── ContactsTab
    │   ├── JointRow + Sparkline
    │   └── CoMTab
    └── CommandPalette            ← Ctrl+K searchable action palette
```

Both `Viewport` and `Telemetry` read from and write to `VideoContext`. They do not pass props to each other directly.

## Hook Architecture

Viewport composes seven custom hooks that each own a slice of state. This keeps the orchestrator focused on layout and cross-hook coordination:

| Hook | Owns |
|---|---|
| `useVideoPlayback` | Video file loading, playback state, frame tracking |
| `useFrameBuffer` | Fetches & caches OpenCV `SLFB` v1 GPU `ImageBitmap` frame buffer |
| `useZoomPan` | Viewport scale/translate transforms & pan-mode toggle |
| `useCalibration` | 2-point & multi-point polynomial lens calibration |
| `useMeasurements` | Distance & angle measurement overlays |
| `useSprintMarkers` | Sprint markers, manual contacts, merged contacts, recomputed ASI & sanity QA |
| `useCoM` | Centre of Mass visibility & recorded events |
| `useTrimCrop` | Trim/crop panel and crop rect state |

When a new video is loaded, `useVideoPlayback` calls a `resetAll` callback that resets all other hooks. This callback is assigned via a ref to solve the circular initialization order (hooks declared before the callback can reference hooks declared after).

## Key Data Types

### `Keypoint`

```typescript
interface Keypoint {
  x: number;      // inference-frame pixel x
  y: number;      // inference-frame pixel y
  score: number;  // confidence [0, 1]
}
```

### `SprintMetrics`

The output of `useSprintMetrics`. Contains all computed data for a clip:

```typescript
interface SprintMetrics {
  groundContacts: GroundContactEvent[];
  avgContactTime: number;
  avgFlightTime: number;
  avgStepLength: number | null;
  avgStepFreq: number | null;
  avgComDistance: number | null;
  groundTiltDeg?: number;
  sanityWarnings: SanityWarning[];
  frontSideRatio: { left: number | null; right: number | null };
  armRom: { leftShoulder: number; rightShoulder: number; leftElbow: number; rightElbow: number };
  asymmetry: { gct: number | null; flight: number | null; stepLength: number | null; contactLength: number | null; shoulderRom: number | null };

  // Per-frame joint time series (one per joint, both sides)
  leftHip: JointTimeSeries;
  rightHip: JointTimeSeries;
  // ... knee, ankle, shoulder, elbow, wrist ...
  torso: JointTimeSeries;
  leftThigh: JointTimeSeries;
  rightThigh: JointTimeSeries;
  leftShin: JointTimeSeries;
  rightShin: JointTimeSeries;

  com: { frame: number; x: number | null; y: number | null }[];
  comSeries: CoMSeries;
}
```

### `JointTimeSeries`

```typescript
interface JointTimeSeries {
  frames: number[];    // [0, 1, 2, ..., N-1]
  angle: number[];     // degrees, smoothed
  velocity: number[];  // deg/s, smoothed
  accel: number[];     // deg/s², smoothed
}
```

### `GroundContactEvent`

```typescript
interface GroundContactEvent {
  id?: string;
  isManual?: boolean;
  foot: 'left' | 'right';
  contactFrame: number;
  liftFrame: number;
  contactFrameExact?: number;
  liftFrameExact?: number;
  contactTime: number;          // seconds
  flightTimeBefore: number;     // seconds
  contactSite: { x: number; y: number };
  comAtContact: { x: number; y: number };
  comDistance: number | null;   // metres (signed along run direction)
  stepLength: number | null;    // metres
  strideLength?: number | null; // metres (same foot)
  contactLength?: number | null;
  flightDistance?: number | null;
  dutyFactor?: number | null;
  rsiSprint?: number | null;
  stepFrequency: number | null; // Hz
  scissorAngleAtTD?: number | null;
  stanceThighVelAtTD?: number | null;
  truncated?: boolean;
  missedContralateral?: boolean;
}
```
