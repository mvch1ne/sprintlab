# Math Reference

All biomechanics computation in SprintLab is implemented in [`sprintMath.ts`](https://github.com/mvch1ne/sprintlab/blob/main/frontend/src/components/dashboard/sprintMath.ts) — a pure TypeScript module with no React dependencies.

---

## Coordinate System

SprintLab uses **screen (pixel) coordinates** throughout: the origin is at the **top-left corner** of the inference frame, $x$ increases rightward, and $y$ increases downward.

```
(0,0) ──────────────────────── +x →
  │
  │           inference frame
  │
  │
  +y
  ↓
```

| Axis | Direction | Convention |
|---|---|---|
| $+x$ | rightward | increases left→right across the frame |
| $+y$ | downward | increases top→bottom (screen convention) |
| Origin | top-left | pixel $(0, 0)$ |

This is the native coordinate system of the pose inference engine. All keypoint positions, marker sites, and CoM pixel coordinates share this space.

---

## Sprint Direction

SprintLab supports both **left-to-right (LTR)** and **right-to-left (RTL)** sprints natively.

### Default

The direction always initialises to **LTR**. No inference is attempted before markers are placed — silent auto-detection from raw CoM trajectory was removed because it produced false RTL classifications on LTR videos.

### Marker-based inference

When a sprint marker is placed or moved, direction is inferred from marker geometry and compared to the current setting:

**Flying Sprint Mode** — both Start and Finish markers placed:
$$\text{suggested} = \begin{cases} \text{RTL} & \text{if } x_{\text{start}} > x_{\text{finish}} \\ \text{LTR} & \text{otherwise} \end{cases}$$

**Static Start Mode** — Start marker placed, first valid CoM frame available:
$$\text{suggested} = \begin{cases} \text{RTL} & \text{if } x_{\text{CoM},0} > x_{\text{start}} \\ \text{LTR} & \text{otherwise} \end{cases}$$

If the suggested direction differs from the current direction, a confirmation dialog is shown before any change is applied.

### Confirmation dialog

When inferred direction differs from the current setting, an `AlertDialog` appears:

- **Confirm** — applies the new direction and resets sprint markers
- **Cancel** — keeps the current direction unchanged

The athlete always has the final say; inference is advisory only.

### Manual override

The **→ LTR / ← RTL** toggle in the viewport header shows the current direction and can be clicked at any time. Switching direction via the toggle immediately resets sprint markers (same reset as confirming the dialog).

An amber banner in the CoM tab appears whenever RTL is active and can be dismissed once the user has acknowledged the setting.

### What resets on direction change

Whether the change comes from the confirmation dialog or the manual toggle, the following state is cleared so calculations start clean in the new direction:

| State | Reset to |
|---|---|
| Start marker | cleared |
| Finish marker | cleared |
| CoM events | cleared |
| Annotation mode | off |

Pose data, calibration, video, and confirmed sprint-start frame are **not** affected.

### Effect on calculations

Direction is encoded as a sign factor $d$:

$$d = \begin{cases} +1 & \text{LTR} \\ -1 & \text{RTL} \end{cases}$$

Relative displacement past the start line is always non-negative in the sprint direction:

$$\Delta X_i = \bigl(X_i - x_{\text{crossing}}\bigr) \cdot d \geq 0$$

where $X_i$ is the CoM horizontal position in metres at frame $i$, and $x_{\text{crossing}}$ is the CoM position when it crosses the start line.

Speed and acceleration are the magnitudes of their respective derivatives ($|\dot{X}|$, $|\ddot{X}|$), so these scalar metrics are direction-independent.

### Coordinate indicator

The axis diagram in the bottom-left corner of the viewport shows the **sprint axis** $+x$ direction:
- **LTR** → $+x$ blue arrow points right (standard screen convention)
- **RTL** → $+x$ blue arrow points left (sprint "forward" is left)

The underlying screen pixel coordinate system does not change; the indicator highlights which screen direction is "forward" for the current sprint.

---

## Notation

| Symbol | Meaning |
|---|---|
| $p = (p_x, p_y)$ | A 2D point in inference-frame pixel coordinates |
| $\text{ar}$ | Aspect ratio correction factor from calibration (`calibration.aspectRatio`) |
| $f_w, f_h$ | Inference frame width and height in pixels |
| $\text{ppm}$ | Pixels per metre from calibration (`calibration.pixelsPerMeter`) |
| $f_s$ | Frame rate (frames per second) |
| $N$ | Total number of frames |

## Aspect-Ratio Correction

Inference-frame pixel coordinates are not physically square — the model may run at a different resolution or aspect ratio than the original video. Before computing any angle or distance in physical space, both axes are normalised:

$$\tilde{x} = \frac{p_x \cdot \text{ar}}{f_w}, \qquad \tilde{y} = \frac{p_y}{f_h}$$

This maps every point into a normalised space where distances are proportional to real-world distances. All angle and length calculations below operate on $(\tilde{x}, \tilde{y})$.

---

## Interior Joint Angle — `angleDeg`

**Used for:** hip, knee, ankle, shoulder, elbow, wrist.

Given three points $A$, $B$, $C$, computes the interior angle at vertex $B$:

$$\theta_{ABC} = \arccos\!\left(\frac{\vec{BA} \cdot \vec{BC}}{|\vec{BA}|\,|\vec{BC}|}\right)$$

where the vectors are computed in normalised space:

$$\vec{BA} = \left(\frac{(A_x - B_x)\,\text{ar}}{f_w},\ \frac{A_y - B_y}{f_h}\right), \qquad \vec{BC} = \left(\frac{(C_x - B_x)\,\text{ar}}{f_w},\ \frac{C_y - B_y}{f_h}\right)$$

The result is clamped to $[-1, 1]$ before passing to $\arccos$ to guard against floating-point overflow:

$$\theta_{ABC} = \arccos\!\left(\max\!\left(-1,\,\min\!\left(1,\,\frac{\vec{BA} \cdot \vec{BC}}{|\vec{BA}|\,|\vec{BC}|}\right)\right)\right) \cdot \frac{180}{\pi}$$

**Range:** $[0°, 180°]$. Returns $0°$ when the two arms are coincident (i.e. $|\vec{BA}||\vec{BC}| < 10^{-6}$).

**Joint definitions:**

| Joint | $A$ | $B$ (vertex) | $C$ |
|---|---|---|---|
| Hip | Knee | Hip | Shoulder |
| Knee | Hip | Knee | Ankle |
| Ankle | Knee | Ankle | Toe |
| Shoulder | Elbow | Shoulder | Hip |
| Elbow | Shoulder | Elbow | Wrist |
| Wrist | Elbow | Wrist | Middle Finger MCP (idx 100 / 121) |

---

## Segment Angle from Vertical — `segAngleDeg`

**Used for:** thigh (hip → knee).

Computes the signed angle of the segment $p_1 \to p_2$ relative to the **downward vertical** (+$y$ points down in screen space):

$$\alpha = \text{atan2}\!\left(\frac{(x_2 - x_1)\,\text{ar}}{f_w},\ \frac{y_2 - y_1}{f_h}\right) \cdot \frac{180}{\pi}$$

**Convention:**
- $\alpha = 0°$ — segment points straight down (vertical)
- $\alpha > 0°$ — segment leans right of vertical in screen space
- $\alpha < 0°$ — segment leans left of vertical in screen space

In `useSprintMetrics`, thigh angles are multiplied by the sprint forward sign $d = (\text{LTR} ? +1 : -1) \cdot (\text{flipH} ? -1 : +1)$ so that **positive always means front-side (ahead of vertical)** and **negative always means back-side (behind vertical)** regardless of running direction or horizontal flip.

**Why this convention for the thigh?** The thigh angle from downward vertical is a standard biomechanics reference. During sprinting, the thigh cycles from behind the body (negative) to in front of it (positive), making the signed value directly interpretable as drive phase vs. recovery phase.

---

## Segment Inclination from Horizontal — `segInclineDeg`

**Used for:** anatomical trunk (`hipMid → shoulderMid`, with `com → nose` fallback only if shoulders are missing) and shin (`knee → ankle`).

Computes the **unsigned** inclination of the segment $p_1 \to p_2$ from the **horizontal**:

$$\phi = \text{atan2}\!\left(\left|\frac{y_2 - y_1}{f_h}\right|,\ \left|\frac{(x_2 - x_1)\,\text{ar}}{f_w}\right|\right) \cdot \frac{180}{\pi}$$

The absolute values of both components mean the result is always in $[0°, 90°]$, regardless of which direction along the segment you measure.

**Convention:**
- $\phi = 0°$ — segment is horizontal
- $\phi = 90°$ — segment is perfectly vertical
- $\phi < 90°$ — segment is tilted from vertical

**Why inclination from horizontal for torso and shin?**

For these segments, "vertical" is the reference state — an upright torso and a vertical shin at ground contact. Measuring from horizontal means 90° is the reference and deviations from 90° are directly readable as degrees of lean or tilt, which is more intuitive than measuring from vertical (where the reference would be 0°).

---

## Signal Processing — Kalman + RTS & Savitzky-Golay (`buildSeries`)

Keypoints with score $< 0.35$ are returned as `null`. Instead of forward-filling (which creates freeze-snap artefacts during occlusion), `buildSeries` runs:

1. **Constant-velocity Kalman filter + Rauch-Tung-Striebel (RTS) backward smoother (`kalmanSmooth1D`)** — coasts smoothly through occluded frames and scales measurement variance inversely with $\text{score}^2$, with zero phase lag.
2. **FPS-adaptive cubic Savitzky-Golay filter (`savitzkyGolay` / `sgWindowForFps`)** — fits a local degree-3 polynomial across an odd window scaled to frame rate ($\approx 0.14\,\text{s}$, clamped to $[5, 21]$ frames) to preserve sharp peak angular velocities and accelerations without box-filter attenuation.

---

## Ground Contact Detection, Crossover Repair & Sub-Frame Refinement

1. **Leg-Crossover & Glitch Repair (`repairLegCrossovers`)** — Before computing joint angles or contacts, paired left/right lower-limb trajectories (knees, ankles, big toes, small toes, heels) are checked for 1-frame left/right swaps during side-view occlusion and isolated 1-frame outlier spikes, eliminating false contact splits and angle spikes.
2. **Sloped Ground-Line Fit (`fitSlopedGroundLine`)** — Even a $0.5^\circ$ camera tilt shifts the track floor by 9–15 px across a wide frame and causes a flat $y_{\max}$ threshold to miss early contacts. SprintLab fits a shared track floor line $y_{\text{ground}}(x) = a + b\,x$ across low-velocity foot candidates from both feet using 8-iteration asymmetric-Huber IRLS (strongly downweighting airborne swing points), falling back to a flat floor when fewer than 3 distinct horizontal clusters exist.
3. **Dual-Cue Stance Classification** — For each foot's composite lowest landmark (big toe, small toe, heel; ankle fallback), height above the sloped floor $h_i = y_{\text{ground}}(x_i) - y_i$ is combined with 2D foot pinning speed $v_{\text{foot},i}$ relative to local CoM speed $v_{\text{CoM},i}$ and resolution-independent leg scale (`bodyScalePx`). Brief dropouts $\le 35\,\text{ms}$ (`Math.round(0.035 * fps)`) are gap-filled.
4. **Sub-Frame Crossing & Median Contact Site** — At every touchdown and liftoff transition, `findSubframeCrossing` fits a 4-point Catmull-Rom cubic spline to bisect the fractional crossing frame. Each contact's `contactSite` is the **median** $(x, y)$ across its stance frames (3–5× cleaner than a single touchdown frame). Contacts touching frame 0 or the last valid frame are marked `truncated: true` and excluded from GCT averages.
5. **Dual Temporal & Spatial Step/Stride Decomposition (`recomputeStepMetrics`)** — Each row $i$ is causally aligned to push-off $i$ ($TD_i \to TO_i$):
   - **Step Cycle ($TD_i \to TD_{i+1}$, contralateral):** Aerial flight $t_f(i) = \max(0, (TD_{i+1} - TO_i)/f_s)$, Step Time $T_{\text{step}}(i) = t_c(i) + t_f(i)$, Step Frequency $\text{SF} = 1 / T_{\text{step}}$, Step Length, Contact Length, Flight Distance, Step Velocity $L_{\text{step}} / T_{\text{step}}$, Step Stance Share $t_c / T_{\text{step}}$, and $\text{RSI}_{\text{sprint}} = t_f(i) / t_c(i)$ (suppressed when $t_f < 20\,\text{ms}$). Initial block-start double support (`dt < 0.12 s` or overlapping start stance) and consecutive same-foot contacts (`missedContralateral: true`) suppress bogus step metrics.
   - **Single-Leg Stride Cycle ($TD_i \to \text{next same-foot } TD_j$, ipsilateral):** Swing Time $t_{\text{swing}}(i) = \max(0, (TD_j - TO_i)/f_s)$ (exact time *that leg* is off the ground), Stride Time $T_{\text{stride}}(i) = t_c(i) + t_{\text{swing}}(i)$, Stride Length, and formal gait **Duty Factor** $\text{DF} = t_c(i) / T_{\text{stride}}(i)$.
   - Also computes scissor angle at touchdown, signed stance thigh retraction velocity ($+$ = active backward paw-back), front-side mechanics ratio, and bilateral asymmetry indices (ASI %). See [Biomechanics & Optimization](/biomechanics) for full coaching interpretation.

---

## Automated Biomechanical Sanity Checks (`validateSprintMetrics`)

Every computed clip is validated against published sprint biomechanics norms (`METRIC_NORMS`) and a physics cross-check:

| Metric | Plausible Sprint Range | Flagged Cause |
| --- | --- | --- |
| Ground Contact Time (GCT) | $75\text{–}350\,\text{ms}$ | Clipped detection, merged frames, or wrong FPS |
| Aerial Flight Time (`Flight`) | $\le 220\,\text{ms}$ | Missed opposite-foot contact |
| Single-Leg Swing Time (`Swing`) | $250\text{–}550\,\text{ms}$ | Split/false contact (low) or missed same-foot contact (high) |
| Stride Duty Factor (`Duty`) | $14\text{–}45\%$ | Clipped contact or non-sprint gait |
| Step Length | $0.50\text{–}2.85\,\text{m}$ | Calibration scale error or missed step |
| Stride Length | $1.20\text{–}5.50\,\text{m}$ | Calibration scale error |
| Step Frequency | $2.5\text{–}5.8\,\text{Hz}$ | Missed/split contact or wrong FPS |
| Contact Length | $0.35\text{–}1.50\,\text{m}$ | Calibration scale or contact window error |
| Touchdown Distance (`CoM → Foot`) | $-0.35\text{ to }+0.65\,\text{m}$ | Calibration scale or foot swap |
| Peak CoM Speed | $\le 13.0\,\text{m/s}$ | Calibration scale or FPS error (exceeds WR $12.42\,\text{m/s}$) |
| Physics Cross-Check | $|\overline{\text{SL}} \cdot \overline{\text{SF}} - \bar{v}_{\text{CoM}}| / \bar{v}_{\text{CoM}} \le 20\%$ | Missed steps or calibration mismatch |

Videos below $50\,\text{fps}$ also emit an advisory noting the $\pm\frac{500}{\text{fps}}\,\text{ms}$ frame-quantization floor on GCT and flight time.

---

## Distance Scaling, Perspective Homography & Calibration

### Smart 2-Point Sloped-Axis & Exact 1D Projective Yaw Homography

In **Smart 2-Point** mode (`evalTwoPointMeters`), endpoints $A$ and $B$ (converted to aspect-corrected normalized space and always oriented left-to-right so $B_x \ge A_x$) define the unit running-track axis:

$$\hat{\mathbf{e}} = \frac{B - A}{\|B - A\|}, \qquad L = \|B - A\|, \qquad u(P) = (P - A)\cdot\hat{\mathbf{e}}$$

Projecting all CoM and foot-contact positions along $\hat{\mathbf{e}}$ eliminates tripod roll/tilt error.

When the camera is not perfectly parallel to the lane (yaw angle $\psi \neq 0$), inverse depth $1/Z$ is a linear function of image position $u$ along the running line. Because an athlete's rigid lower-limb bone length (`thigh + shank`, weighted by $1 + 1.5\cos^2\theta_{\text{shank}}$ toward vertical mid-stance frames) scales proportionally to $1/Z(u)$, a 5-iteration Huber-IRLS regression (`analyzePoseBodyScale`) recovers the linear apparent-size ratio $r(u) = 1 + \gamma (u - u_{\text{ref}})$ with zero extra cones. Combining $r(u)$ with the two known points separated by distance $D$ yields an **exact 1D projective homography**:

$$s(u) - s(u_A) = D \cdot \frac{u}{L} \cdot \frac{r(u_B)}{r(u)}$$

When the camera is parallel ($r(u) \equiv 1$, or when the fitted gradient is $< 2.5\%$ / $R^2 < 0.35$), this reduces identically to uniform sloped-axis linear scaling $s(u) = D \cdot (u / L)$.

### Athlete Height Mode & Anthropometric Cross-Check

In **Athlete Height** mode (`evalHeightModeMeters`), horizontal distances project along the detected sloped ground axis $\hat{\mathbf{e}} = (\cos\theta_{\text{ground}}, \sin\theta_{\text{ground}})$ using rigid pose bone proportions (`height-pose` / `estimatePpmFromAthleteHeight`) with optional pose-derived yaw perspective correction:

$$\text{thigh} + \text{shank} = 0.491\,H, \qquad \text{thigh} + \text{shank} + \text{trunk} = 0.771\,H$$

The same `ANTHRO_RATIOS` (Drillis & Contini 1966 / de Leva 1996) power both `crossCheckCalibrationWithHeight` and precision-weighted **Cones + Athlete Height Fusion** (`fuseConesAndHeightCalibration`):

$$\text{ppm}_{\text{fused}} = \text{ppm}_{\text{cones}}^{w_C} \cdot \text{ppm}_{\text{height}}^{w_H}, \qquad w_C = \frac{1/\sigma_C^2}{1/\sigma_C^2 + 1/\sigma_H^2}, \qquad w_H = 1 - w_C$$

with span-adaptive cone uncertainty ($\sigma_C = 1.5\%$ for $\ge 10\,\text{m}$, $2.0\%$ for $5\text{–}10\,\text{m}$, $3.0\%$ for $< 5\,\text{m}$) and anthropometric uncertainty ($\sigma_H = 3.8\%$ for leg+trunk, $4.8\%$ for leg-only). Fusion is guarded by a $12\%$ outlier gate so gross distance typos are flagged rather than blended.

### Static Start Distance Splits & Reaction Time

In Static Start mode (`computeStaticSprintSplits`), sub-frame linear crossings at standard $5\,\text{m}$ increments (plus an optional `Finish` marker) produce:

$$t_{\text{cum}}(d_i) = \frac{f(d_i) - f_{\text{start}}}{f_s} + \text{RT}, \qquad \Delta t_i = \begin{cases} t_{\text{cum}}(d_0) & i = 0 \\ t_{\text{cum}}(d_i) - t_{\text{cum}}(d_{i-1}) & i > 0 \end{cases}, \qquad v_{\text{mean}}(d_i) = \frac{d_i}{t_{\text{cum}}(d_i)}$$

Toggling `RT` shifts every cumulative time, the initial segment ($0 \to d_0$), and cumulative mean race speed, while subsequent flying segments ($\Delta t_i$ for $i > 0$), instantaneous spline velocity, and Force–Velocity regression remain invariant.

### Multi-Point (Lens) Polynomial Calibration

In **Multi-Point (Lens)** calibration (`fitPolynomialCalibration` / `evalPolyMeters`), 3+ track markers with known real-world distances define:
1. A principal running-line axis (correcting camera tilt).
2. A 2nd-order polynomial $m(u) = c_0 + c_1 u + c_2 u^2$ along that axis (correcting radial lens distortion in the plane of motion).

---

## Center of Mass Trajectory & Velocity Pipeline

The CoM is computed per frame using a **12-segment anthropometric model** (de Leva / Dempster mass fractions across head, trunk, upper arms, forearms, thighs, shanks, and feet), automatically re-normalised over visible segments with hip-midpoint fallback.

Horizontal CoM velocity follows a 4-stage pipeline:
1. **Kalman + RTS smoothing** (`kalmanSmooth1D`) across occluded frames.
2. **Direction normalisation & monotonicity pre-filter** (`monotonicPrefilter`) — interpolates physically impossible backward pose-jitter steps.
3. **Reinsch natural cubic smoothing spline** (`smoothingSpline1D`) with discrepancy-principle smoothing ($\sum (g_i - y_i)^2 \approx N\sigma^2$) and exact analytic 1st and 2nd derivatives ($v(t)$ and signed $a(t)$).
4. **Displacement integral check & constraint** (`validateVelocityCurve` / `applyDisplacementConstraint`) — in timed fly zones, verifies $\int v(t)\,\mathrm{d}t$ against calibrated zone distance $D$, applies the minimum-distortion uniform offset $v_{\text{corr}} = (D - \int v\,\mathrm{d}t) / T$ when error $\le 8\%$, and runs biomechanical plausibility guards ($0 \le v \le 13\,\text{m/s}$, $-9 \le a \le 7\,\text{m/s}^2$).

In Static acceleration mode, an optional **Samozino/Morin Force-Velocity Profile** (`computeForceVelocityProfile`) estimates $F_0$, $V_0$, $P_{\max}$, and the F-V slope $S_{fv} = -F_0/V_0$ from per-step CoM acceleration and aerodynamic drag. See [Biomechanics & Optimization — Force-Velocity Profiling](/biomechanics#force-velocity-profiling).

---

## Velocity Calculation Modes

SprintLab uses two distinct velocity strategies depending on the selected sprint mode, each chosen to give the most physically meaningful result for that context.

### Static Start Mode — Instantaneous Velocity

In static start mode, the athlete accelerates from rest. The velocity displayed at each frame is the **instantaneous** horizontal speed of the CoM — the same per-frame derivative computed in the CoM trajectory pipeline:

$$v_i = \left|\dot{X}_i\right| = \left|\frac{X_{i+1} - X_{i-1}}{2} \cdot f_s\right|$$

This directly exploits the frame-by-frame pose data to capture the true instantaneous acceleration profile from first movement through maximum speed. Dividing total displacement by total elapsed time (an average) would obscure this profile. Frames where the CoM has not yet reached the start line are masked to zero.

> **Why not use average velocity here?** During acceleration, the athlete's speed changes continuously. An average (total distance ÷ total time) is dominated by the slow early frames and does not reflect the speed the athlete has actually reached at any given moment. Instantaneous velocity shows the true speed at each frame.

### Flying Sprint Mode — Zone Velocity + Instantaneous Sparkline

In flying sprint mode, the athlete is at near-maximum speed throughout the measurement zone. The **primary metric** is the average zone velocity — the standard approach used in fly-zone testing:

$$v_{\text{zone}} = \frac{d_{\text{zone}}}{\Delta t_{\text{zone}}} = \frac{\left|X_{\text{exit}} - X_{\text{entry}}\right|}{(f_{\text{exit}} - f_{\text{entry}}) / f_s}$$

Because the athlete has stopped accelerating appreciably, the average across the zone is a reliable proxy for peak speed and matches the measurement convention used in electronic timing gates.

**Additionally**, an **instantaneous velocity sparkline** is rendered for the frames within the fly zone, using the same per-frame derivative $v_i$. This reveals within-zone velocity variation (e.g., slight deceleration near zone exit) and provides qualitative confirmation that the athlete was truly at constant speed — validating the average-zone-velocity reading.

> **Summary:** Flying mode uses zone average as its scalar velocity metric (standard, comparable across athletes and setups) but adds instantaneous sparkline to expose any within-zone speed variation.
