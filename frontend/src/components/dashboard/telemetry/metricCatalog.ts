// ─── Metric Catalog — Definitions, LaTeX Formulas, Norms & Doc Links ──────────
// Central source of truth for every Telemetry tooltip / hover-card in SprintLab.
// `formula` strings are pure LaTeX rendered by KaTeX; prose fields support
// inline `$...$` LaTeX via <MathText />.

export const DOCS_BASE_URL = 'https://mvch1ne.github.io/sprintlab';
export const BIOMECHANICS_DOC_URL = `${DOCS_BASE_URL}/biomechanics`;

export interface MetricInfoEntry {
  title: string;
  category:
    | 'Step Cycle'
    | 'Single-Leg Cycle'
    | 'Spatial & Force'
    | 'Sprint Mechanics'
    | 'Lower Body'
    | 'Upper Body'
    | 'Center of Mass'
    | 'Force-Velocity'
    | 'Quality & Symmetry';
  summary: string;
  /** Pure LaTeX formula rendered in KaTeX display mode. */
  formula?: string;
  typical?: string;
  optimization?: string;
  docPath: string;
}

export const METRIC_CATALOG = {
  // ── Step Cycle (Contralateral: TD_i -> TD_{i+1}) ───────────────────────────
  gct: {
    title: 'Ground Contact Time (GCT)',
    category: 'Step Cycle',
    summary: String.raw`Duration the stance foot stays on the ground from touchdown ($\text{TD}$) to liftoff ($\text{TO}$). Forms the ground component of both Step Time ($\text{GCT} + \text{Flight}$) and Stride Time ($\text{GCT} + \text{Swing}$).`,
    formula: String.raw`\text{GCT} = \frac{\text{TO}_i - \text{TD}_i}{f_s}`,
    typical: 'Accel: 130–200 ms · Max V: 80–115 ms',
    optimization:
      'Shorter GCT at equal or higher velocity reflects greater vertical force rate and leg stiffness.',
    docPath: '/biomechanics#ground-contact-time',
  },
  flight: {
    title: 'Aerial Flight Time (No-Contact)',
    category: 'Step Cycle',
    summary: String.raw`Time when neither foot is touching the ground, immediately following this step’s push-off ($\text{TO}_i \to \text{TD}_{i+1}$). Distinct from Swing Time, which tracks how long one leg is off the ground.`,
    formula: String.raw`\text{Flight} = \frac{\text{TD}_{i+1} - \text{TO}_i}{f_s}`,
    typical: 'Accel: 40–100 ms · Max V: 110–145 ms',
    optimization: String.raw`Paired with GCT to govern vertical impulse ($\bar{F}_z / \text{BW} \approx 1 + \text{Flight}/\text{GCT}$). Excessive flight without speed gain wastes time airborne.`,
    docPath: '/biomechanics#aerial-flight-time',
  },
  stepTime: {
    title: 'Step Time (Full Step Cycle)',
    category: 'Step Cycle',
    summary:
      'Total elapsed time from this foot’s touchdown to the opposite foot’s touchdown. Decomposes additively into ground contact plus aerial flight.',
    formula: String.raw`T_{\text{step}} = \text{GCT} + \text{Flight} = \frac{\text{TD}_{i+1} - \text{TD}_i}{f_s}`,
    typical: 'Accel: 220–280 ms · Max V: 195–235 ms',
    optimization: String.raw`Inverse of Step Frequency. Lowering $T_{\text{step}}$ while preserving Step Length directly increases sprint velocity.`,
    docPath: '/biomechanics#step-time-and-frequency',
  },
  stepFrequency: {
    title: 'Step Frequency (Cadence)',
    category: 'Step Cycle',
    summary:
      'Number of alternating foot strikes per second, equal to the reciprocal of Step Time.',
    formula: String.raw`\text{SF} = \frac{1}{T_{\text{step}}} = \frac{1}{\text{GCT} + \text{Flight}}`,
    typical: 'Accel: 3.6–4.5 Hz · Max V: 4.3–5.1 Hz',
    optimization: String.raw`One half of the sprint speed equation ($v = \text{SL} \times \text{SF}$). Raised primarily by shortening GCT and tightening swing recovery.`,
    docPath: '/biomechanics#step-time-and-frequency',
  },

  // ── Single-Leg Stride Cycle (Ipsilateral: TD_i -> next same-foot TD) ──────
  swing: {
    title: 'Swing Time (Leg Off-Ground)',
    category: 'Single-Leg Cycle',
    summary: String.raw`Total time this specific leg spends off the ground from liftoff until the same foot touches down again ($\text{Flight}_i + \text{GCT}_{\text{opp}} + \text{Flight}_{\text{opp}}$).`,
    formula: String.raw`t_{\text{swing}} = \frac{\text{TD}_{\text{next}} - \text{TO}_i}{f_s}`,
    typical: 'Elite Max V: 300–350 ms · Sub-elite: 350–430 ms',
    optimization: String.raw`Captures leg-recovery speed. Values $> 380\text{ ms}$ point to backside cast or slow hip-flexion recovery (Weyand swing-time floor $\approx 300\text{ ms}$).`,
    docPath: '/biomechanics#swing-time',
  },
  strideTime: {
    title: 'Stride Time (Single-Leg Cycle)',
    category: 'Single-Leg Cycle',
    summary:
      'Full ipsilateral gait cycle from touchdown to the next touchdown of the same foot. Decomposes additively into this leg’s stance time plus swing time.',
    formula: String.raw`T_{\text{stride}} = \text{GCT} + t_{\text{swing}} = \frac{\text{TD}_{\text{next}} - \text{TD}_i}{f_s}`,
    typical: String.raw`Max V: 390–470 ms ($\approx 2 \times T_{\text{step}}$)`,
    optimization:
      'Isolates whether a slow cycle comes from prolonged ground contact (force deficit) or slow leg recovery (swing mechanics).',
    docPath: '/biomechanics#stride-time-and-duty-factor',
  },
  dutyFactor: {
    title: 'Stride Duty Factor',
    category: 'Single-Leg Cycle',
    summary: String.raw`Formal gait-biomechanics fraction of a single leg’s full stride cycle spent on the ground. (Step-level stance share $\text{GCT} / T_{\text{step}}$ is roughly $2\times$ larger.)`,
    formula: String.raw`\text{DF} = \frac{\text{GCT}}{T_{\text{stride}}} = \frac{\text{GCT}}{\text{GCT} + t_{\text{swing}}}`,
    typical: 'Accel: 28–40% · Max V: 19–25%',
    optimization:
      'Drops sharply as speed rises. High duty factor at top speed signals prolonged contact or weak elastic rebound.',
    docPath: '/biomechanics#stride-time-and-duty-factor',
  },

  // ── Spatial & Force Metrics ────────────────────────────────────────────────
  stepLength: {
    title: 'Step Length',
    category: 'Spatial & Force',
    summary:
      'Horizontal ground distance from this foot’s stance site to the next opposite foot’s stance site.',
    formula: String.raw`L_{\text{step}} = \left|x(\text{TD}_{i+1}) - x(\text{TD}_i)\right| \approx L_c + L_f`,
    typical: 'Step 1: 0.9–1.2 m · Max V: 2.0–2.6 m',
    optimization: String.raw`Second half of $v = \text{SL} \times \text{SF}$. Must be earned through high ground impulse rather than reaching ahead of CoM (overstriding).`,
    docPath: '/biomechanics#step-and-stride-length',
  },
  strideLength: {
    title: 'Stride Length',
    category: 'Spatial & Force',
    summary:
      'Horizontal distance between consecutive touchdowns of the same foot (one complete L + R cycle).',
    formula: String.raw`L_{\text{stride}} = \left|x(\text{TD}_{\text{next}}) - x(\text{TD}_i)\right|`,
    typical: String.raw`Max V: 4.0–5.2 m ($\approx 2 \times L_{\text{step}}$)`,
    optimization:
      'Smooths out left/right step-length alternating bias to show total bilateral distance per cycle.',
    docPath: '/biomechanics#step-and-stride-length',
  },
  contactLength: {
    title: 'Contact Length (C.Len)',
    category: 'Spatial & Force',
    summary:
      'Horizontal distance the Center of Mass travels while this foot is in contact with the ground.',
    formula: String.raw`L_c = \left|x_{\text{CoM}}(\text{TO}_i) - x_{\text{CoM}}(\text{TD}_i)\right|`,
    typical: 'Accel: 0.70–1.05 m · Max V: 0.85–1.15 m',
    optimization: String.raw`Largely constrained by leg length and speed ($L_c \approx v \cdot \text{GCT}$). Shorter GCT requires efficient posture to keep $L_c$ effective without braking.`,
    docPath: '/biomechanics#contact-length-and-flight-distance',
  },
  flightDistance: {
    title: 'Flight Distance (F.Dist)',
    category: 'Spatial & Force',
    summary:
      'Horizontal distance the Center of Mass travels during the aerial flight phase following this push-off.',
    formula: String.raw`L_f = \left|x_{\text{CoM}}(\text{TD}_{i+1}) - x_{\text{CoM}}(\text{TO}_i)\right|`,
    typical: 'Accel: 0.30–0.85 m · Max V: 1.05–1.50 m',
    optimization:
      'Grows with horizontal takeoff velocity and flight time. Drives step length expansion from acceleration into max velocity.',
    docPath: '/biomechanics#contact-length-and-flight-distance',
  },
  stepVelocity: {
    title: 'Step Velocity',
    category: 'Spatial & Force',
    summary:
      'Average horizontal speed achieved across this individual step cycle.',
    formula: String.raw`v_{\text{step}} = \frac{L_{\text{step}}}{T_{\text{step}}} = L_{\text{step}} \times \text{SF}`,
    typical: 'Accel: 4–9 m/s · Max V: 9.0–12.0+ m/s',
    optimization:
      'Directly links step-by-step spatial and temporal changes to instantaneous speed progression across the run.',
    docPath: '/biomechanics#step-and-stride-length',
  },
  rsiSprint: {
    title: 'Sprint Reactive Strength Index (RSI)',
    category: 'Spatial & Force',
    summary: String.raw`Ratio of the aerial flight time produced by this push-off to its ground contact time. Suppressed when flight $< 20\text{ ms}$.`,
    formula: String.raw`\text{RSI} = \frac{\text{Flight}}{\text{GCT}}, \quad \frac{\bar{F}_z}{\text{BW}} \approx 1 + \text{RSI}`,
    typical: 'Accel: 0.3–0.8 · Max V: 1.0–1.6+',
    optimization:
      'Direct proxy for mass-specific vertical force and spring-mass stiffness during upright sprinting.',
    docPath: '/biomechanics#rsi-and-vertical-force',
  },
  comDistance: {
    title: 'Touchdown Distance (CoM → Foot)',
    category: 'Spatial & Force',
    summary:
      'Signed horizontal offset from Center of Mass to stance foot at touchdown along the sprint direction ($+$ = foot ahead of CoM, $-$ = foot behind CoM).',
    formula: String.raw`\text{TD Dist} = (x_{\text{foot}} - x_{\text{CoM}}) \cdot d`,
    typical: 'Early Accel: −0.10 to +0.10 m · Max V: +0.20 to +0.35 m',
    optimization: String.raw`Landing too far ahead of CoM ($> +0.40\text{ m}$) increases horizontal braking impulse and prolongs GCT.`,
    docPath: '/biomechanics#touchdown-distance',
  },

  // ── Quality & Sprint Mechanics Summary ─────────────────────────────────────
  asi: {
    title: 'Bilateral Asymmetry Index (ASI)',
    category: 'Quality & Symmetry',
    summary: String.raw`Percentage difference between Left and Right side averages. Values above $10\%$ are highlighted in amber.`,
    formula: String.raw`\text{ASI} = \frac{|L - R|}{0.5\,(L + R)} \times 100\%`,
    typical: 'Target: < 5–8% · Flagged: > 10%',
    optimization: String.raw`Persistent $> 10\%$ asymmetry in GCT, Swing, or Step Length can indicate unilateral strength deficits, technical drift, or injury risk.`,
    docPath: '/biomechanics#asymmetry-and-qa',
  },
  scissorAngle: {
    title: 'Thigh Scissor Angle at Touchdown',
    category: 'Sprint Mechanics',
    summary:
      'Absolute angular separation between the stance thigh and swing thigh at the instant of touchdown.',
    formula: String.raw`\Delta\theta_{\text{scissor}} = \left|\theta_{\text{L}}(\text{TD}) - \theta_{\text{R}}(\text{TD})\right|`,
    typical: 'Max V target: 25°–45° (thighs nearly aligned)',
    optimization:
      'Tighter scissor angle at TD shows the swing leg is already recovering forward (“knees together at strike”), minimizing backside lag.',
    docPath: '/biomechanics#front-side-mechanics',
  },
  stanceThighVel: {
    title: 'Stance Thigh Retraction Velocity (ω @ TD)',
    category: 'Sprint Mechanics',
    summary:
      'Signed angular velocity of the stance thigh sweeping backward toward the track at touchdown ($+$ = active backward paw-back, $-$ = still extending forward).',
    formula: String.raw`\omega_{\text{retract}} = -\left.\frac{\mathrm{d}\theta_{\text{thigh}}}{\mathrm{d}t}\right|_{\text{TD}}`,
    typical: 'Max V target: +350 to +650 °/s',
    optimization:
      'High backward thigh velocity reduces foot-to-ground horizontal impact speed, cutting braking impulse and GCT.',
    docPath: '/biomechanics#front-side-mechanics',
  },
  frontSideRatio: {
    title: 'Front-Side Mechanics Ratio',
    category: 'Sprint Mechanics',
    summary:
      'Percentage of total thigh angular range of motion occurring in front of the downward vertical axis.',
    formula: String.raw`\text{Front}\% = \frac{\theta_{\text{front,max}}}{\theta_{\text{front,max}} + \theta_{\text{back,max}}} \times 100\%`,
    typical: 'Max V target: 65%–78% front-side',
    optimization:
      'Higher front-side share keeps leg recovery compact, shortens swing time, and positions the foot to strike down and back.',
    docPath: '/biomechanics#front-side-mechanics',
  },
  armRom: {
    title: 'Shoulder Range of Motion (ROM)',
    category: 'Sprint Mechanics',
    summary:
      'Peak-to-peak shoulder swing amplitude across the clip for Left and Right arms.',
    formula: String.raw`\text{ROM} = \max(\theta_{\text{sho}}) - \min(\theta_{\text{sho}})`,
    typical: 'Sprint target: 70°–115° (symmetric L/R)',
    optimization:
      'Vigorous, symmetric arm drive counteracts pelvic rotational torque and stabilizes trunk posture at high cadence.',
    docPath: '/biomechanics#upper-body-and-trunk',
  },

  // ── Lower Body Angles ──────────────────────────────────────────────────────
  hipAngle: {
    title: 'Hip Interior Angle',
    category: 'Lower Body',
    summary: String.raw`Interior angle between knee, hip, and shoulder ($180^\circ$ = full hip extension; smaller values = deeper hip flexion / knee lift).`,
    formula: String.raw`\angle(\text{Knee},\,\text{Hip},\,\text{Shoulder}) \in [0^\circ,\, 180^\circ]`,
    typical: 'Peak lift: 85°–110° · Toe-off: 165°–180°',
    optimization:
      'Tracks front-side knee drive height and full hip extension without lumbar hyperextension.',
    docPath: '/biomechanics#lower-body-angles',
  },
  kneeAngle: {
    title: 'Knee Interior Angle',
    category: 'Lower Body',
    summary: String.raw`Interior angle between hip, knee, and ankle ($180^\circ$ = straight leg; smaller values = tighter heel recovery fold).`,
    formula: String.raw`\angle(\text{Hip},\,\text{Knee},\,\text{Ankle}) \in [0^\circ,\, 180^\circ]`,
    typical: 'Swing fold: 30°–50° · Mid-stance: 145°–160°',
    optimization:
      'Tight knee fold during swing reduces limb moment of inertia and accelerates leg recovery (shorter Swing Time).',
    docPath: '/biomechanics#lower-body-angles',
  },
  ankleAngle: {
    title: 'Ankle Interior Angle',
    category: 'Lower Body',
    summary:
      'Interior angle between knee, ankle, and big toe (smaller values = dorsiflexion; larger values = plantarflexion at push-off).',
    formula: String.raw`\angle(\text{Knee},\,\text{Ankle},\,\text{BigToe}) \in [0^\circ,\, 180^\circ]`,
    typical: 'Touchdown: 85°–100° (dorsiflexed) · Toe-off: 125°–145°',
    optimization:
      'Pre-tensioned dorsiflexion before touchdown stiffens the Achilles–triceps surae spring for rapid elastic recoil.',
    docPath: '/biomechanics#lower-body-angles',
  },
  thighAngle: {
    title: 'Thigh Angle (from Vertical)',
    category: 'Lower Body',
    summary:
      'Direction-normalized angle of hip → knee from downward vertical. Positive ($+$) is always front-side (ahead of vertical); negative ($-$) is back-side (behind).',
    formula: String.raw`\theta_{\text{thigh}} = \text{atan2}(\Delta\tilde{x},\,\Delta\tilde{y}) \cdot d`,
    typical: 'Max V peak lift: +65° to +85° · Toe-off: −20° to −35°',
    optimization:
      'Core driver of front-side mechanics, scissor angle, and touchdown retraction velocity.',
    docPath: '/biomechanics#lower-body-angles',
  },
  shinAngle: {
    title: 'Shin Inclination (from Horizontal)',
    category: 'Lower Body',
    summary: String.raw`Unsigned inclination of knee → ankle from horizontal ($90^\circ$ = vertical shin; lower angles = forward-leaning shin during acceleration).`,
    formula: String.raw`\phi_{\text{shin}} = \text{atan2}(|\Delta\tilde{y}|,\,|\Delta\tilde{x}|) \in [0^\circ,\, 90^\circ]`,
    typical: 'Early Accel TD: 45°–65° · Max V TD: 80°–90°',
    optimization:
      'Low forward-angled shin in acceleration directs force horizontally; near-vertical shin at max velocity prevents braking.',
    docPath: '/biomechanics#lower-body-angles',
  },

  // ── Upper Body & Trunk ─────────────────────────────────────────────────────
  shoulderAngle: {
    title: 'Shoulder Interior Angle',
    category: 'Upper Body',
    summary:
      'Interior angle between elbow, shoulder, and hip showing arm-swing amplitude through front and back drive.',
    formula: String.raw`\angle(\text{Elbow},\,\text{Shoulder},\,\text{Hip}) \in [0^\circ,\, 180^\circ]`,
    typical: 'Dynamic sprint swing: ~15°–110°',
    optimization:
      'Large, forceful shoulder swing balances lower-limb angular momentum and aids vertical impulse.',
    docPath: '/biomechanics#upper-body-and-trunk',
  },
  elbowAngle: {
    title: 'Elbow Interior Angle',
    category: 'Upper Body',
    summary:
      'Interior angle between shoulder, elbow, and wrist (tighter in front swing, slightly more open on backswing).',
    formula: String.raw`\angle(\text{Shoulder},\,\text{Elbow},\,\text{Wrist}) \in [0^\circ,\, 180^\circ]`,
    typical: 'Front swing: 65°–85° · Back swing: 95°–125°',
    optimization:
      'Keeping the elbow compact on the front swing increases swing speed; avoiding locked straight arms saves energy.',
    docPath: '/biomechanics#upper-body-and-trunk',
  },
  wristAngle: {
    title: 'Wrist Interior Angle',
    category: 'Upper Body',
    summary:
      'Interior angle between elbow, wrist, and hand knuckle (available in Wholebody 133-kpt mode).',
    formula: String.raw`\angle(\text{Elbow},\,\text{Wrist},\,\text{MCP}) \in [0^\circ,\, 180^\circ]`,
    typical: 'Relaxed neutral: 160°–180°',
    optimization:
      'Relaxed neutral wrists prevent unnecessary upper-body tension during maximal effort.',
    docPath: '/biomechanics#upper-body-and-trunk',
  },
  torsoIncline: {
    title: 'Torso Inclination (from Horizontal)',
    category: 'Upper Body',
    summary: String.raw`Anatomical trunk angle from mid-hip to mid-shoulder measured from horizontal ($90^\circ$ = completely upright; $45^\circ$ = strong forward acceleration lean).`,
    formula: String.raw`\phi_{\text{torso}} = \text{atan2}(|\Delta\tilde{y}|,\,|\Delta\tilde{x}|)`,
    typical: 'Early Accel: 45°–65° · Max V: 80°–88°',
    optimization:
      'Gradual rise from aggressive lean in early acceleration to tall upright posture at top speed aligns force vectors with each phase.',
    docPath: '/biomechanics#upper-body-and-trunk',
  },

  // ── Center of Mass & Force-Velocity ────────────────────────────────────────
  comDisplacement: {
    title: 'CoM Horizontal Displacement',
    category: 'Center of Mass',
    summary:
      'Direction-normalized horizontal position of the 12-segment de Leva/Dempster Center of Mass relative to the start line.',
    formula: String.raw`\Delta X(t) = \bigl(X_{\text{CoM}}(t) - X_{\text{start}}\bigr) \cdot d`,
    typical: 'Monotonically increasing across the run',
    optimization:
      'Foundation for split times, instantaneous velocity, and displacement-constrained QA.',
    docPath: '/biomechanics#com-velocity-and-acceleration',
  },
  comSpeed: {
    title: 'CoM Horizontal Speed',
    category: 'Center of Mass',
    summary:
      'Instantaneous horizontal velocity derived analytically from a Reinsch natural cubic smoothing spline over the monotonically pre-filtered CoM trajectory.',
    formula: String.raw`v(t) = \frac{\mathrm{d}X_{\text{spline}}}{\mathrm{d}t}`,
    typical: 'Peak sprint: 8.5–12.4 m/s',
    optimization:
      'Tracks acceleration curve shape, peak velocity, and late-clip velocity maintenance.',
    docPath: '/biomechanics#com-velocity-and-acceleration',
  },
  comAccel: {
    title: 'CoM Horizontal Acceleration',
    category: 'Center of Mass',
    summary:
      'Signed horizontal acceleration (analytic 2nd derivative of the CoM smoothing spline). Positive = accelerating; negative = decelerating.',
    formula: String.raw`a(t) = \frac{\mathrm{d}^2 X_{\text{spline}}}{\mathrm{d}t^2}`,
    typical: 'Early Accel: +3 to +6 m/s² · Max V: ~0 m/s²',
    optimization:
      'Reveals where horizontal force production peaks and when the athlete transitions from drive to upright velocity maintenance.',
    docPath: '/biomechanics#com-velocity-and-acceleration',
  },
  flyTime: {
    title: 'Fly Zone Time',
    category: 'Center of Mass',
    summary:
      'Sub-frame interpolated elapsed time for the Center of Mass to cross from the Start (entry) marker to the Finish (exit) marker.',
    formula: String.raw`t_{\text{fly}} = \frac{f_{\text{exit}} - f_{\text{entry}}}{f_s}`,
    typical: '10 m fly: 0.85–1.25 s',
    optimization:
      'Gold-standard field timing metric for tracking pure maximum-velocity progress across training blocks.',
    docPath: '/biomechanics#com-velocity-and-acceleration',
  },
  flyVelocity: {
    title: 'Average Fly-Zone Velocity',
    category: 'Center of Mass',
    summary:
      'Calibrated zone distance divided by fly time — directly comparable to electronic timing-gate fly splits.',
    formula: String.raw`v_{\text{zone}} = \frac{\left|X_{\text{exit}} - X_{\text{entry}}\right|}{t_{\text{fly}}}`,
    typical: 'Sub-elite: 8.5–10.0 m/s · Elite: 10.5–12.0+ m/s',
    optimization:
      'Use alongside the instantaneous zone sparkline to confirm steady speed rather than deceleration at exit.',
    docPath: '/biomechanics#com-velocity-and-acceleration',
  },
  velocityQA: {
    title: 'Velocity Integral QA',
    category: 'Center of Mass',
    summary: String.raw`Integrates the spline velocity curve across the fly zone and compares it to the calibrated distance $D$. Applies a minimum-distortion uniform offset when error $\le 8\%$.`,
    formula: String.raw`\text{err}\% = \frac{\left|\int v(t)\,\mathrm{d}t - D\right|}{D} \times 100\%`,
    typical: 'Excellent: < 1% · Acceptable: ≤ 3% · Review: ≤ 8%',
    optimization:
      'Guarantees physically self-consistent speed curves before using telemetry for optimization decisions.',
    docPath: '/biomechanics#com-velocity-and-acceleration',
  },
  reactionTime: {
    title: 'Reaction Time Offset (RT)',
    category: 'Center of Mass',
    summary: String.raw`For self-started sprints without a starting gun, toggling RT ON adds standard race reaction latency (default $150\text{ ms}$) to Static Sprint Race Time, Mean Race Speed ($d/t$), automatic Distance Splits (cumulative times & first segment), and Recorded Event timestamps. Instantaneous spline speed, acceleration, subsequent flying splits, and Force-Velocity mechanics stay anchored at first movement and are unaffected by RT.`,
    formula: String.raw`t_{\text{race}} = \frac{f - f_{\text{start}}}{f_s} + \text{RT}, \quad v_{\text{mean}} = \frac{d}{t_{\text{race}}}`,
    typical: 'Standard race offset: 140–170 ms (IAAF false-start floor 100 ms)',
    optimization:
      'Turn ON to compare static-start splits (5 m, 10 m, 20 m, Finish) against competition FAT times; turn OFF for pure movement time.',
    docPath: '/biomechanics#reaction-time-and-static-timing',
  },
  fvProfile: {
    title: 'Horizontal Force-Velocity Profile',
    category: 'Force-Velocity',
    summary:
      'Video-derived Samozino/Morin linear Force-Velocity regression across accelerating steps, accounting for athlete mass and aerodynamic drag.',
    formula: String.raw`F_H(v) = m a + k_{\text{aero}} v^2 = F_0 + S_{fv}\,v`,
    typical: 'Requires ≥ 4 accelerating steps (best on 20–30 m clip)',
    optimization:
      'Diagnoses whether an athlete is force-deficient (low $F_0$, needs heavy sleds/strength) or velocity-deficient (low $V_0$, needs max-V/wickets).',
    docPath: '/biomechanics#force-velocity-profiling',
  },
  fvF0: {
    title: 'Theoretical Max Force (F₀)',
    category: 'Force-Velocity',
    summary:
      'Horizontal force intercept at zero velocity — reflects maximal horizontal force output during initial acceleration.',
    formula: String.raw`F_{0,\text{rel}} = \frac{F_0}{m}\;\;(\text{N/kg})`,
    typical: 'Trained sprinters: 7.0–9.5+ N/kg',
    optimization:
      'Low $F_0$ relative to $V_0$ signals an acceleration/force deficit; prioritize heavy resisted sprints and horizontal power.',
    docPath: '/biomechanics#force-velocity-profiling',
  },
  fvV0: {
    title: 'Theoretical Max Velocity (V₀)',
    category: 'Force-Velocity',
    summary:
      'Velocity intercept at zero net horizontal force — reflects top-end speed capability.',
    formula: String.raw`V_0 = -\frac{F_0}{S_{fv}}\;\;(\text{m/s})`,
    typical: 'Trained sprinters: 9.0–11.5+ m/s',
    optimization:
      'Low $V_0$ relative to $F_0$ signals a top-speed/velocity deficit; prioritize flying sprints, upright mechanics, and elastic stiffness.',
    docPath: '/biomechanics#force-velocity-profiling',
  },
  fvPmax: {
    title: 'Peak Horizontal Power (Pmax)',
    category: 'Force-Velocity',
    summary:
      'Maximum horizontal mechanical power output achieved at half of $V_0$ and half of $F_0$.',
    formula: String.raw`P_{\max} = \frac{F_0 \cdot V_0}{4}\;\;(\text{W})`,
    typical: 'Trained sprinters: 16–25+ W/kg',
    optimization:
      'Best single aggregate indicator of acceleration performance across 0–30 m.',
    docPath: '/biomechanics#force-velocity-profiling',
  },
  fvSlope: {
    title: 'Force-Velocity Slope',
    category: 'Force-Velocity',
    summary: String.raw`Steepness of the relative Force-Velocity line ($-F_{0,\text{rel}} / V_0$). Steeper (more negative) = force-oriented; flatter = velocity-oriented.`,
    formula: String.raw`S_{fv,\text{rel}} = -\frac{F_{0,\text{rel}}}{V_0}\;\;(\text{N}\cdot\text{s}/(\text{m}\cdot\text{kg}))`,
    typical: 'Balanced sprinter: −0.75 to −0.95 N·s/(m·kg)',
    optimization:
      'Guides training prescription: steeper than $-0.95$ → emphasize $V_0$/top speed; flatter than $-0.70$ → emphasize $F_0$/heavy acceleration.',
    docPath: '/biomechanics#force-velocity-profiling',
  },
} as const satisfies Record<string, MetricInfoEntry>;

export type MetricKey = keyof typeof METRIC_CATALOG;
