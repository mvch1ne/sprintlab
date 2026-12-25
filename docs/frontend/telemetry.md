# Telemetry Panel

**File:** `frontend/src/components/dashboard/telemetry/Telemetry.tsx`

The Telemetry panel displays all computed sprint metrics with interactive hover/click explanations and direct links to the [Biomechanics & Optimization Guide](/biomechanics). It reads from `VideoContext` and re-renders whenever the current frame or computed metrics change.

## Component Structure

The Telemetry panel is a thin tab shell that composes sub-components:

| File | Purpose |
| --- | --- |
| `Telemetry.tsx` | Tab shell — reads context, renders active tab + persistent Biomechanics Guide footer link |
| `metricCatalog.ts` | Central definitions, LaTeX formulas, norms, coaching cues, and doc anchor paths for every metric |
| `MathText.tsx` | Offline KaTeX renderer (`MathFormula` + inline `$...$` `MathText`) for publication-grade equations inside tooltips |
| `MetricHelp.tsx` | Accessible hover-card / toggletip (hover, focus, or click; `Esc` to dismiss) rendering KaTeX math and linking directly to `/biomechanics#<anchor>` |
| `Sparkline.tsx` | Reusable SVG sparkline with playhead and click-to-seek |
| `SectionHead.tsx` | Sticky section header with colored indicator dot and optional `MetricHelp` info icon |
| `JointRow.tsx` | Joint angle, angular velocity, and angular acceleration readout with clickable sparkline and `MetricHelp` trigger |
| `ContactsTab.tsx` | Sanity Check QA banner, L/R Symmetry & ASI grid, Sprint Mechanics summary, and grouped editable per-step table |
| `CoMTab.tsx` | Static mode (RT-aware Race/Move Time summary, Distance Splits table, displacement/speed/accel + Samozino/Morin Force-Velocity card) and Flying mode (zone timing + Velocity QA) |

## Tab Layout

The panel is divided into four tabs:

| Tab | Contents |
| --- | --- |
| **Steps** | Automated Sanity Check QA banner, L/R Symmetry & Asymmetry (ASI % for GCT, Flight, Step T, Swing, Stride T, Step L, C.Len), Sprint Mechanics summary (Scissor @ TD, signed Thigh ω @ TD, Front-side %, Shoulder ROM), and grouped editable per-step table (**Contact**, **Step Cycle: GCT + Flight = Step T**, **Leg Cycle: GCT + Swing = Stride T & Duty**, **Spatial & Force: Step L, Stride L, C.Len, F.Dist, Step V, RSI, TD Dist**) |
| **Lower** | Hip, knee, ankle interior joint angles + direction-normalized thigh (`+` = front-side) and shin inclinations |
| **Upper** | Shoulder, elbow, wrist (shown in `wholebody` mode when hand keypoints are present) + anatomical torso inclination |
| **CoM** | Static start (displacement, speed, accel, optional Samozino/Morin Force-Velocity card with `F0`, `V0`, `Pmax`, and `S_fv`) + Flying start (zone timing, Velocity QA integral check, instantaneous zone sparkline) |

## Interactive Metric Explanations

Every metric header, summary label, joint row, and CoM/F-V readout is wrapped in `MetricHelp`:
- **Hover, focus, or click** any dotted-underlined metric label or info icon (`i`) to inspect its plain-English definition, symbolic formula, typical sprint range, and optimization takeaway.
- Click **"Full guide in Biomechanics Docs ↗"** inside any card to jump directly to the matching section of [Biomechanics & Optimization](/biomechanics) (in the Electron desktop app, links open safely in the system browser via `shell.openExternal`).

## Sparklines & Joint Readouts

Each `JointRow` displays three real-time readouts at the current video frame alongside a downsampled interactive SVG sparkline:
1. **Angle** (`°`) — Kalman+RTS smoothed & Savitzky-Golay filtered
2. **Angular velocity** (`°/s`) — FPS-adaptive cubic Savitzky-Golay 1st derivative
3. **Angular acceleration** (`°/s²`) — FPS-adaptive cubic Savitzky-Golay 2nd derivative

Clicking anywhere on a sparkline seeks the video directly to that frame. Left (green) and right (amber) joints are displayed in paired rows so bilateral differences are easy to compare. See [Math Reference — Signal Processing](/math#signal-processing-kalman-rts-savitzky-golay-buildseries).

## Ground Contact Events Table & Sanity Checks

The Steps tab displays:

- **Biomechanics Sanity Check Banner** — green (`All step metrics within sprint norms`) when clean, or an expandable amber/red summary listing out-of-range `GCT`, `Flight`, `Swing`, `Duty`, `Step/Stride Length`, `Freq`, `Peak Speed`, consecutive same-foot gaps, `SL × SF ≈ v_CoM` divergence, or low-FPS quantization advisories. Flagged cells in the table highlight in amber/red with hover tooltips.
- **Symmetry & Asymmetry (ASI %)** — Left vs. Right averages for `GCT` (excluding clip-edge truncated steps), `Flight`, `Step T`, `Swing`, `Stride T`, `Step L`, and `C.Len`, with ASI > 10% highlighted in amber.
- **Sprint Mechanics Summary** — Scissor angle at touchdown, signed stance thigh retraction velocity (`+` = active backward paw-back), front-side mechanics ratio, and shoulder ROM.
- **Grouped Per-Step Table** — Visually separates **Step Cycle (`GCT + Flight = Step T`)** from **Single-Leg Cycle (`GCT + Swing = Stride T`, formal stride `Duty`)** and **Spatial & Force (`Step L`, `Stride L`, `C.Len`, `F.Dist`, `Step V`, `RSI`, `TD Dist`)**. Inline-editing `In`/`Out` frames, adding manual contacts, or deleting contacts immediately recomputes averages, ASI %, and sanity warnings.

## Sprint Timing Modes

### Static start

The user marks the first-movement frame (via the Flag button) and places a Start line marker (plus an optional Finish marker). A 3-column summary card displays **Race Time / Move Time**, **Distance**, and **Mean Speed ($d/t$)** alongside an interactive click-to-seek **Distance Splits** table ($5\,\text{m},\;10\,\text{m},\;\dots$, plus `Finish`). Toggling **Reaction time** (`RT`, configurable in ms, with an inline `MetricHelp` tooltip) immediately shifts Race Time, Mean Speed ($d/t$), cumulative split times, the opening segment split, and Recorded Event timestamps: $t(f) = (f - f_{\text{start}}) / f_s + \text{RT}$. Instantaneous spline velocity, acceleration, subsequent flying segment splits, and the Samozino/Morin Force-Velocity fit remain anchored at confirmed first movement (filtering out pre-start contacts) and are intentionally unaffected by RT.

### Flying start

The user places Start (entry) and Finish (exit) markers. Sub-frame CoM crossing times yield fly time $t_{\text{fly}} = (f_{\text{exit}} - f_{\text{entry}}) / f_s$, average zone velocity $v_{\text{zone}} = D / t_{\text{fly}}$, an instantaneous velocity sparkline, and the displacement-integral QA check (`∫v dt err %`).

## Empty State

When pose analysis is not ready or calibration is missing, the panel displays a contextual status message (`Enable pose analysis to compute metrics`, `Analysing video…`, `Pose error — check backend`, or `Calibrate to unlock telemetry`).
