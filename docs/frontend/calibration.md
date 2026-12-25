# Calibration

**File:** `frontend/src/components/dashboard/viewport/CalibrationAndMeasurements/CalibrationOverlay.tsx`

Calibration converts pixel distances in the video into real-world metres. Without it, SprintLab can still show joint angles (which are dimensionless) but cannot report step lengths, CoM displacement, or foot-to-CoM offsets in meaningful units.

## Workflow

`CalibrationOverlay` supports two calibration modes selectable in its toolbar:

### 2-Point Calibration (Uniform Scale)
1. **Pick start point** — click the first endpoint of a known track marking.
2. **Pick end point** — click the second endpoint (with optional H/V alignment snapping).
3. **Enter distance** — enter the real-world length in metres to compute `pixelsPerMeter`.

### Multi-Point (Lens) Calibration
Place **3 or more** track markers with known real-world positions (e.g. `0 m`, `5 m`, `10 m`, `15 m`, `20 m`). `fitPolynomialCalibration` fits:
- The principal running-line axis (correcting camera tilt), and
- A 2nd-order polynomial $m(u) = c_0 + c_1 u + c_2 u^2$ along that axis (correcting wide-angle radial lens distortion), reporting goodness-of-fit $R^2$ and tilt angle.

### Overlay Visibility
Once calibration is confirmed, the calibration reference line automatically hides so it does not clutter the viewport (and never appears over the `3D` view). Open the **Measurements** panel (`MeasurementPanel`) at any time to toggle the calibration line back on/off or click **Redo** to recalibrate.

## Coordinate Transformation

Pointer events are mapped between canvas screen space and normalised video space using `screenToVideoNorm` / `videoNormToScreen` from `frontend/src/lib/viewportCoords.ts`, accounting for `object-fit: contain` letterboxing, zoom, pan, and `flipH`. Points are stored in normalised video-space so they remain valid across panel resizes.

## Scale Factor Computation

The pixel length of the reference line in normalized coordinates is:

$$L_{\text{norm}} = \sqrt{(\Delta \tilde{x})^2 + (\Delta \tilde{y})^2}$$

where $\Delta \tilde{x} = x_2 - x_1$ and $\Delta \tilde{y} = y_2 - y_1$ are the differences in normalised coordinates.

To convert to pixels in the original video frame:

$$L_{px} = \sqrt{(\Delta x \cdot f_w)^2 + (\Delta y \cdot f_h)^2}$$

The pixels-per-metre factor:

$$\text{ppm} = \frac{L_{px}}{d_{\text{real}}}$$

where $d_{\text{real}}$ is the real-world distance entered by the user.

## `CalibrationData`

```typescript
interface CalibrationData {
  pixelsPerMeter: number;
  aspectRatio: number; // video pixel aspect ratio (used in angle corrections)
  lineAngle: number; // angle of the calibration line (degrees, informational)
  polyCalibration?: PolyCalibrationData; // present in Multi-Point (Lens) mode
}
```

`aspectRatio` is computed from the video's natural width and height and is used throughout the metrics engine to correct for non-square pixel grids. See [Math Reference — Aspect-Ratio Correction](/math#aspect-ratio-correction).

## Alignment Snapping

When drawing the second point, if the pointer is within a threshold of horizontal or vertical alignment with the first point, a guide line is shown and the second point snaps to perfect H or V alignment. This makes it easy to calibrate from straight lane markings or horizontal reference objects.

## Measurement Overlay

A companion overlay (`MeasurementOverlay`) lets users measure arbitrary distances and angles in the frame after calibration. Measurements are:

- Displayed in metres (once calibrated)
- Stored in `VideoContext` as a list of `Measurement` objects
- Shown in a `MeasurementPanel` sidebar
- Persisted across frames (not tied to any specific frame)
