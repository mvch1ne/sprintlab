# Sprint Biomechanics & Performance Optimization Framework

SprintLab is designed not just to report isolated video measurements, but to feed a **closed-loop sprint optimization framework**: capture video → verify data quality → diagnose the primary mechanical bottleneck → prescribe targeted technical or physical interventions → re-test.

This guide defines every metric in SprintLab's Telemetry panel, explains how the two temporal decompositions (**Step Cycle** vs. **Single-Leg Stride Cycle**) work together, and shows how to translate measurements into actionable coaching decisions.

---

## The Optimization Framework

At every instant of a sprint, horizontal running speed is the product of **Step Length** and **Step Frequency**:

$$v = \text{SL} \times \text{SF} = \frac{\text{Step Length}}{\text{Step Time}} = \frac{L_c + L_f}{t_c + t_f}$$

where $L_c$ is contact length, $L_f$ is flight distance, $t_c$ is ground contact time (GCT), and $t_f$ is aerial flight time.

Because sprinting is not a single steady-state movement, optimal values depend on the **phase of the race**:

| Sprint Phase | Distance | Primary Mechanical Goal | Key SprintLab Focus |
| --- | --- | --- | --- |
| **Block / Early Acceleration** | 0–10 m | High horizontal impulse per step, positive shin lean, low braking | `F0`, `Torso`, `Shin`, `TD Dist` ($\le +0.10\,\text{m}$), `GCT` ($130\text{–}200\,\text{ms}$) |
| **Drive / Transition** | 10–30 m | Smooth rise in posture, rapid step-length expansion, peak horizontal power | `Pmax`, `Step V`, `C.Len` → `F.Dist` shift, `Front-side %` |
| **Maximum Velocity** | 30–60+ m | High mass-specific vertical force in minimal contact time + tight front-side recovery | `Fly Velocity`, `GCT` ($80\text{–}115\,\text{ms}$), `Swing` ($300\text{–}350\,\text{ms}$), `RSI`, `Scissor @ TD`, `Thigh ω @ TD` |
| **Speed Endurance** | 60–100+ m | Preserve front-side mechanics and short GCT under fatigue without overstriding | Late-clip `GCT` drift, `Swing` lengthening, `TD Dist` creep, `ASI %` |

---

## Temporal Decomposition

One of the most common sources of confusion in sprint analysis is conflating **aerial flight time** (when *neither* foot is on the ground) with **swing time** (when *one specific leg* is off the ground). SprintLab explicitly separates and computes **both** additive decompositions on every step row:

```
Left foot:   [== GCT_L ==]------------------ Swing_L ------------------[== GCT_L ==]
Right foot:               ...Flight_L...[== GCT_R ==]...Flight_R...
Step Cycle:  |<------- Step Time_L = GCT_L + Flight_L ------->|
Stride Cycle:|<----------- Stride Time_L = GCT_L + Swing_L ------------>|
```

| Cycle | Span | Additive Identity | What It Optimizes |
| --- | --- | --- | --- |
| **Step Cycle** (contralateral) | $TD_i \to TD_{i+1}$ | $\text{Step T} = \text{GCT} + \text{Flight}$ | Running speed ($v = \text{SL}/\text{Step T}$), cadence ($\text{SF}$), vertical force & stiffness ($\text{RSI}$) |
| **Single-Leg Stride Cycle** (ipsilateral) | $TD_i \to \text{next } TD_{\text{same}}$ | $\text{Stride T} = \text{GCT} + \text{Swing}$ | Leg-recovery speed, front-side vs. backside mechanics, unilateral asymmetry, formal gait Duty Factor |

Every row $i$ in SprintLab's **Steps** table is **causally aligned** to the step initiated by foot $i$ touching down at $TD_i$ and pushing off at $TO_i$: its `Flight`, `Step T`, `Step L`, `Step V`, `F.Dist`, and `RSI` all belong to the exact push-off $i$ that generated them.

---

### Ground Contact Time

**Symbol:** $\text{GCT}$ or $t_c$  
**Formula:** $t_c(i) = (TO_i - TD_i) / f_s$ (with Catmull-Rom sub-frame crossing precision).

Ground Contact Time is the only window in which the athlete can apply force to the track. It is the shared ground component of both the Step Cycle and the Single-Leg Stride Cycle.

- **Typical norms:** Early acceleration $130\text{–}200\,\text{ms}$; top-end sprinting $80\text{–}115\,\text{ms}$ (world-class $\approx 80\text{–}95\,\text{ms}$).
- **Clip-edge flag (`*`):** Contacts touching frame 0 or the final frame of the clip are marked `truncated` and automatically excluded from GCT averages.
- **Optimization takeaway:** Faster sprinters spend *less* time on the ground while applying *greater* average vertical force. Prolonged GCT at max velocity (> $120\,\text{ms}$) indicates either overstriding (braking), poor ankle/knee stiffness, or insufficient rate of force development.

---

### Aerial Flight Time

**Symbol:** $\text{Flight}$ or $t_f$  
**Formula:** $t_f(i) = \max\!\bigl(0,\; (TD_{i+1} - TO_i) / f_s\bigr)$

Aerial Flight Time is the interval immediately following push-off $i$ when **neither foot is in contact with the ground** (from liftoff $TO_i$ to opposite-foot touchdown $TD_{i+1}$).

- **Typical norms:** Early acceleration $40\text{–}100\,\text{ms}$; maximum velocity $110\text{–}145\,\text{ms}$.
- **Optimization takeaway:** Aerial flight is a consequence of vertical takeoff impulse. Too little flight at max velocity means insufficient vertical force to create stride length; excessive flight (> $155\,\text{ms}$) without matching horizontal speed ("bounding") lowers step frequency and hurts velocity.

---

### Step Time and Frequency

**Symbols:** $\text{Step T}$ ($T_{\text{step}}$) and $\text{SF}$ (`Freq`)  
**Formulas:**

$$T_{\text{step}}(i) = \frac{TD_{i+1} - TD_i}{f_s} = t_c(i) + t_f(i), \qquad \text{SF}(i) = \frac{1}{T_{\text{step}}(i)}$$

- **Typical norms:** Acceleration $3.6\text{–}4.5\,\text{Hz}$ ($220\text{–}280\,\text{ms}$); max velocity $4.3\text{–}5.1\,\text{Hz}$ ($195\text{–}235\,\text{ms}$).
- **Optimization takeaway:** Because $v = \text{SL} \times \text{SF}$, raising $\text{SF}$ without sacrificing $\text{SL}$ directly increases speed. In practice, sustainable cadence gains come from shortening **GCT** (higher ground stiffness) and tightening **Swing Time** (cleaner front-side recovery), not from artificially chopping steps.

---

### Swing Time

**Symbol:** $\text{Swing}$ or $t_{\text{swing}}$  
**Formula:**

$$t_{\text{swing}}(i) = \frac{TD_{\text{nextSame}} - TO_i}{f_s} = t_f(i) + t_c(\text{opp}) + t_f(\text{opp})$$

Swing Time is the exact amount of time **this specific leg is not on the ground** — from the instant foot $i$ leaves the track until that same foot strikes the ground again.

- **Typical norms:** Elite max velocity $300\text{–}350\,\text{ms}$; trained/sub-elite $350\text{–}430\,\text{ms}$; sanity check bounds $250\text{–}550\,\text{ms}$.
- **Why it matters (Weyand et al., 2000):** Across humans from recreational runners to Olympic finalists, minimum leg repositioning time hits a physiological floor near $\approx 300\text{–}330\,\text{ms}$. However, athletes with excessive backside mechanics ("butt-kick lag" or low knee lift) frequently exhibit swing times of $380\text{–}440\,\text{ms}$. Tracking `Swing` separates **force-limited** sprinters (low Swing, high GCT) from **recovery-limited** sprinters (high Swing, low Front-Side %).

---

### Stride Time and Duty Factor

**Symbols:** $\text{Stride T}$ ($T_{\text{stride}}$) and $\text{Duty}$ ($\text{DF}$)  
**Formulas:**

$$T_{\text{stride}}(i) = \frac{TD_{\text{nextSame}} - TD_i}{f_s} = t_c(i) + t_{\text{swing}}(i), \qquad \text{DF}(i) = \frac{t_c(i)}{T_{\text{stride}}(i)} = \frac{t_c(i)}{t_c(i) + t_{\text{swing}}(i)}$$

- **Formal Gait Duty Factor vs. Step Stance Share:** SprintLab reports formal gait-biomechanics **Stride Duty Factor** ($\text{GCT} / \text{Stride T}$, typically $28\text{–}40\%$ in acceleration and $19\text{–}25\%$ at max velocity), matching Alexander (1989), Weyand et al. (2000), and Morin's spring-mass literature. The step-level stance share ($\text{GCT} / \text{Step T}$, roughly $40\text{–}50\%$ at max velocity) is also computed internally as `stanceRatio`.
- **Optimization takeaway:** A lower duty factor at a given speed reflects a more elastic, spring-like gait with higher peak vertical forces relative to body weight.

---

### RSI and Vertical Force

**Symbol:** $\text{RSI}$ (`rsiSprint`)  
**Formula:**

$$\text{RSI}_{\text{sprint}}(i) = \frac{t_f(i)}{t_c(i)} \qquad (\text{suppressed when } t_f < 20\,\text{ms})$$

By vertical impulse conservation over a level step cycle, average stance vertical force in multiples of body weight is directly linked to the flight-to-contact ratio (Weyand et al., 2000):

$$\frac{\bar{F}_z}{BW} \approx \frac{t_c + t_f}{t_c} = 1 + \frac{t_f}{t_c} = 1 + \text{RSI}_{\text{sprint}}$$

- **Typical norms:** Acceleration $0.3\text{–}0.8$; max velocity $1.0\text{–}1.6+$.
- **Optimization takeaway:** Because SprintLab pairs push-off $i$'s GCT with the exact flight $i$ it produced, `RSI` is a direct, camera-derived proxy for reactive leg stiffness and vertical force application.

---

## Spatial Metrics

### Step and Stride Length

- **Step Length (`Step L`):** Horizontal ground distance between alternating stance sites, $|x(TD_{i+1}) - x(TD_i)|$. Typical range: $0.9\text{–}1.2\,\text{m}$ on step 1, expanding to $2.0\text{–}2.6\,\text{m}$ at max velocity.
- **Stride Length (`Stride L`):** Horizontal distance between consecutive touchdowns of the **same** foot ($\approx 2 \times \text{Step L}$, typically $4.0\text{–}5.2\,\text{m}$ at max velocity).
- **Step Velocity (`Step V`):** $v_{\text{step}}(i) = \text{Step L}_i / \text{Step T}_i = \text{Step L}_i \times \text{SF}_i$. Tracks step-by-step speed progression directly from the contact table and cross-checks against the CoM spline velocity.

---

### Contact Length and Flight Distance

Step length decomposes spatially into two components matching the temporal step cycle:

$$\text{Step Length} \approx \underbrace{L_c}_{\text{Contact Length (CoM travel during stance)}} + \underbrace{L_f}_{\text{Flight Distance (CoM travel during flight)}}$$

- **Contact Length (`C.Len`):** Horizontal CoM travel from $TD_i$ to $TO_i$ ($0.70\text{–}1.15\,\text{m}$). Largely bounded by leg length and speed ($L_c \approx v \cdot t_c$).
- **Flight Distance (`F.Dist`):** Horizontal CoM travel from $TO_i$ to $TD_{i+1}$ ($0.30\text{–}0.85\,\text{m}$ in acceleration, expanding to $1.05\text{–}1.50\,\text{m}$ at max velocity).
- **Optimization takeaway:** In early acceleration, `C.Len` dominates `Step L`. As speed rises, `F.Dist` overtakes `C.Len`. If `Step L` grows only because `C.Len` is large and `TD Dist` is excessive, the athlete is overstriding rather than projecting farther through flight.

---

### Touchdown Distance

**Symbol:** `TD Dist` (`comDistance`)  
**Formula:** $\text{TD Dist} = (x_{\text{foot}} - x_{\text{CoM}}) \times d$ where $d \in \{+1, -1\}$ is the sprint direction.

- **Positive (`+`)** means the foot touches down **ahead** of the Center of Mass; **Negative (`−`)** means **behind** the CoM (possible in the first 1–2 block steps).
- **Typical norms:** Early acceleration $-0.10\text{ to }+0.10\,\text{m}$; max velocity $+0.20\text{ to }+0.35\,\text{m}$.
- **Optimization takeaway:** Touching down too far ahead of the CoM ($> +0.40\,\text{m}$) creates a large horizontal braking impulse, elongates GCT, and increases hamstring strain load.

---

## Sprint Mechanics and Posture

### Front-Side Mechanics

SprintLab summarizes Ralph Mann's front-side mechanics indicators in the **Steps** tab:

- **Front-Side Ratio (`Front-side L/R`):** Percentage of total thigh angular ROM occurring ahead of the downward vertical. Target at max velocity: **$65\text{–}78\%$**. Values $< 60\%$ indicate excessive backside extension ("pushing too long behind the hip"), which delays swing recovery and lengthens `Swing`.
- **Scissor Angle at Touchdown (`Scissor @ TD`):** $|\theta_{\text{leftThigh}}(TD) - \theta_{\text{rightThigh}}(TD)|$. Target at max velocity: **$25^\circ\text{–}45^\circ$** (swing knee already passing beside the stance thigh at strike). Values $> 55^\circ$ reveal trailing-leg lag.
- **Stance Thigh Retraction Velocity (`Thigh ω @ TD`):** Signed angular velocity of the stance thigh sweeping backward toward the track at touchdown ($+$ = active backward paw-back, $-$ = still extending forward). Target at max velocity: **$+350\text{ to }+650\,^\circ/\text{s}$**. High retraction speed reduces relative foot-to-ground impact velocity, cutting braking forces.

---

### Lower Body Angles

All joint angles are computed in aspect-ratio-corrected physical space, smoothed with a constant-velocity Kalman+RTS filter, and differentiated with an FPS-adaptive cubic Savitzky-Golay filter:

- **Hip (interior $\angle\text{Knee–Hip–Shoulder}$):** $180^\circ$ = full extension; peak front-side lift $\approx 85^\circ\text{–}110^\circ$.
- **Knee (interior $\angle\text{Hip–Knee–Ankle}$):** Tight swing recovery fold ($30^\circ\text{–}50^\circ$) minimizes leg moment of inertia and shortens `Swing`. Minimal stance knee collapse ($145^\circ\text{–}160^\circ$) reflects strong eccentric stiffness.
- **Ankle (interior $\angle\text{Knee–Ankle–BigToe}$):** Pre-tensioned dorsiflexion ($\approx 85^\circ\text{–}100^\circ$) into touchdown loads the Achilles tendon for elastic recoil into plantarflexion ($125^\circ\text{–}145^\circ$).
- **Thigh (from downward vertical, direction-normalized):** Always **$+$ = front-side (ahead of vertical)** and **$-$ = back-side (behind vertical)** in both LTR and RTL clips. Max-V target: $+65^\circ\text{ to }+85^\circ$ peak lift, $-20^\circ\text{ to }-35^\circ$ toe-off.
- **Shin Inclination (from horizontal, $90^\circ$ = vertical):** Low forward angle ($45^\circ\text{–}65^\circ$) during acceleration projects force horizontally; near-vertical ($80^\circ\text{–}90^\circ$) at max-V touchdown minimizes braking.

---

### Upper Body and Trunk

- **Torso Inclination (`hipMid → shoulderMid` from horizontal):** $90^\circ$ = completely upright. Optimal progression rises smoothly from $\approx 45^\circ\text{–}65^\circ$ in early acceleration to $\approx 80^\circ\text{–}88^\circ$ at maximum velocity. Popping upright too early cuts horizontal force; excessive lean at top speed limits front-side thigh lift.
- **Shoulder & Elbow Interior Angles (`Sho ROM L/R`):** Symmetric, vigorous shoulder drive ($70^\circ\text{–}115^\circ$ ROM) counteracts pelvic rotational torque. Keep elbows compact on the front swing ($65^\circ\text{–}85^\circ$) and slightly open on the backswing ($95^\circ\text{–}125^\circ$).
- **Wrist (Wholebody mode):** Neutral, relaxed ($160^\circ\text{–}180^\circ$) to avoid upper-body tension.

---

## CoM Kinetics and Force-Velocity

### CoM Velocity and Acceleration

SprintLab tracks whole-body **Center of Mass** using a 12-segment de Leva/Dempster anthropometric model, smoothed through a 4-stage pipeline (Kalman+RTS → monotonic pre-filter → Reinsch natural cubic smoothing spline → displacement integral constraint):

- **Static Start Mode:** Displays instantaneous CoM displacement, velocity $v(t)$, and signed acceleration $a(t)$ from confirmed first movement.
- **Flying Sprint Mode:** Computes sub-frame `Fly time`, calibrated `Distance`, and `Avg Zone Velocity` ($v_{\text{zone}} = D / t_{\text{fly}}$) plus an instantaneous zone sparkline and **Velocity Integral QA** (`∫v dt err %`). An error $< 3\%$ confirms the spline velocity curve is physically consistent with the calibrated zone distance.

---

### Reaction Time and Static Timing

In competition track & field, reaction time (RT) is measured from the starting gun to the athlete's first movement out of the blocks (typically $140\text{–}170\,\text{ms}$; IAAF false-start threshold $100\,\text{ms}$). In training videos, athletes usually self-start without a synced electronic gun, so SprintLab anchors $t = 0$ at the **confirmed first-movement frame** ($f_{\text{start}}$).

- **Static Start `Reaction time` Toggle (ON / OFF):** When ON, adds a configurable race reaction offset (default $150\,\text{ms}$) to Static Sprint **Race Time**, **Mean Speed** ($d / t_{\text{race}}$), every cumulative timestamp and the opening segment in the automatic **Distance Splits** table ($5\,\text{m},\;10\,\text{m},\;\dots$, plus optional `Finish` marker), and **Recorded Events**:
  $$t_{\text{race}}(f) = \frac{f - f_{\text{start}}}{f_s} + \text{RT}, \qquad v_{\text{mean}} = \frac{d}{t_{\text{race}}}$$
  This lets you compare self-started training splits directly against competition FAT race conditions. Turn it OFF for pure movement time (or use **Flying Start** mode, where RT does not apply).
- **Why Instantaneous Velocity, Acceleration, Flying Splits, and Force-Velocity Ignore RT:** During the reaction delay before first movement, the athlete is motionless ($v = 0,\; a = 0,\; F_H = 0$). In the Samozino & Morin (2016) Force-Velocity model, $t = 0$ is strictly the onset of mechanical force production — including reaction time would artificially depress early acceleration and underestimate $F_0$ and $P_{\max}$. SprintLab therefore anchors instantaneous spline velocity, acceleration, subsequent flying segment splits (e.g., $5\text{–}10\,\text{m}$), and F-V regression at `confirmedSprintStart` (excluding pre-start contacts) and keeps them strictly invariant to the RT offset.

---

### Force-Velocity Profiling

In **Static** acceleration mode (with $\ge 4$ accelerating steps, ideally over a $20\text{–}30\,\text{m}$ clip), SprintLab fits the **Samozino & Morin** linear horizontal Force-Velocity model accounting for athlete mass and aerodynamic drag:

$$F_H(v) = m \cdot a_{\text{avg}} + k_{\text{aero}} v^2 = F_0 + S_{fv} \cdot v$$

| Parameter | Meaning | Trained Sprinter Reference | Optimization Interpretation |
| --- | --- | --- | --- |
| **$F_0$ (`N/kg`)** | Theoretical max horizontal force at $v = 0$ | $7.0\text{–}9.5+\,\text{N/kg}$ | Governs 0–10 m initial acceleration |
| **$V_0$ (`m/s`)** | Theoretical max velocity at $F_H = 0$ | $9.0\text{–}11.5+\,\text{m/s}$ | Governs top-end speed capability |
| **$P_{\max}$ (`W/kg`)** | Peak horizontal power $(F_0 \cdot V_0)/4$ | $16\text{–}25+\,\text{W/kg}$ | Primary predictor of 0–30 m acceleration performance |
| **$S_{fv}$ (`N·s/(m·kg)`)** | Relative F-V slope $-F_{0,\text{rel}} / V_0$ | $-0.75\text{ to }-0.95$ | **Steeper** ($< -0.95$): velocity-deficient → train max-V, flying sprints, wickets. **Flatter** ($> -0.70$): force-deficient → train heavy resisted sprints, sleds, horizontal strength. |

---

## Asymmetry and QA

### Bilateral Asymmetry Index (ASI %)

$$\text{ASI} = \frac{|L - R|}{0.5\,(L + R)} \times 100\%$$

SprintLab computes ASI across `GCT`, `Flight`, `Step T`, `Swing`, `Step L`, `C.Len`, and `Shoulder ROM`. Values **$> 10\%$** are highlighted in amber. Persistent unilateral asymmetries warrant checking for side-specific strength deficits, mobility restrictions, or hamstring/calf overload — after verifying camera alignment and contact detection accuracy.

### Automated Sanity Checks & Capture Guidelines

Before acting on any metric, check the **Sanity Check Banner** at the top of the Steps tab:
1. **Frame Rate:** Use **$\ge 120\,\text{fps}$** (ideally $240\,\text{fps}$) for precision GCT/flight timing. At $30\,\text{fps}$, each frame is $33\,\text{ms}$ ($\pm 17\,\text{ms}$ quantization).
2. **Camera Placement & Calibration:** Film at `1×` (avoid `0.5×` ultra-wide) on a static tripod `10–15 m` beside the lane. Use **Smart 2-Point** (which snaps to your foot-strike running path and automatically corrects tripod tilt and non-parallel camera yaw), **Athlete Height** (zero-cone pose estimate — no standing frame needed), or **Multi-Point (Lens)** if filming with an ultra-wide lens. See the full [Calibration & Video Capture Guide](/frontend/calibration).
3. **Physics Cross-Check:** Verify that $\overline{\text{SL}} \times \overline{\text{SF}}$ agrees with $\bar{v}_{\text{CoM}}$ within $20\%$ and that fly-zone $\int v\,\mathrm{d}t$ error is $\le 3\%$.

---

## Diagnostic Decision Matrix

Use this matrix to turn SprintLab telemetry patterns into focused training and technical interventions:

| Observed SprintLab Pattern | Likely Mechanical Limiter | Technical Cue / Training Focus | Target Re-Test Delta |
| --- | --- | --- | --- |
| **High `GCT` ($>120\,\text{ms}$ at max V) + High `TD Dist` ($>+0.40\,\text{m}$)** | Overstriding & horizontal braking at touchdown | Cue active backward strike ("step down under hip"); wicket runs; straight-leg bounds | `TD Dist` $\downarrow$ toward $+0.25\text{–}0.35\,\text{m}$, `GCT` $\downarrow 10\text{–}20\,\text{ms}$ |
| **High `GCT` + Low `RSI` ($<1.0$ at max V) + Normal `TD Dist`** | Insufficient vertical stiffness / ankle-knee collapse | Stiff plyometrics (pogo hops, drop jumps, hurdle hops), heavy isometric calf/soleus strength | `RSI` $\uparrow$, `GCT` $\downarrow$, `Duty` $\downarrow$ |
| **High `Swing` ($>380\,\text{ms}$) + Low `Front-side %` ($<60\%$) + Wide `Scissor @ TD` ($>55^\circ$)** | Excessive backside mechanics & slow hip-flexion recovery | Front-side A-switches, mini-hurdle wickets, high-knee dribbles, hip-flexor speed-strength | `Swing` $\downarrow$ toward $320\text{–}350\,\text{ms}$, `Front-side %` $\uparrow >65\%$, `Scissor` $\downarrow <45^\circ$ |
| **Low `Thigh ω @ TD` ($<+300\,^\circ/\text{s}$) or negative** | Passive foot placement instead of active ground attack | Fast-leg switches, band-resisted hip extension snaps, flying 10–20 m sprints | `Thigh ω @ TD` $\uparrow >+400\,^\circ/\text{s}$, `GCT` $\downarrow$ |
| **Flat F-V Slope ($S_{fv} > -0.70$) + Low `F0` ($<7.0\,\text{N/kg}$)** | Force-deficient acceleration profile | Heavy sled sprints ($50\text{–}80\%$ BW), wall drives, horizontal broad jumps, heavy lower-body strength | `F0` $\uparrow$, `Pmax` $\uparrow$, 0–10 m `Step V` $\uparrow$ |
| **Steep F-V Slope ($S_{fv} < -0.95$) + Low `V0`** | Velocity-deficient top-speed profile | Flying 10–30 m sprints (full rest), assisted/overspeed or wicket sprints, reactive plyometrics | `V0` $\uparrow$, `Fly Velocity` $\uparrow$, `SF` $\uparrow$ |
| **Persistent `ASI > 10%` on `GCT`, `Swing`, or `Step L`** | Unilateral strength, stiffness, or mobility imbalance | Single-leg plyometrics, split squats/SL RDLs, unilateral wicket & switch drills | `ASI` $\downarrow <8\%$ across all temporal & spatial metrics |
