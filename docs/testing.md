# Testing

SprintLab's test suites run in a few seconds with no GPU, camera, or downloaded ONNX model files.

## Philosophy

- **Pure math separation**: All biomechanics math and sanity checks live in `frontend/src/components/dashboard/sprintMath.ts` with zero React/DOM dependencies, tested directly with Vitest.
- **Stubbed ASGI backend**: `backend/tests/conftest.py` stubs `cv2`, `onnxruntime`, and `rtmlib` at import time so FastAPI endpoints and `pose_engine.py` tracking/remapping logic run in-process via `httpx.AsyncClient(ASGITransport)`.

---

## Frontend — Vitest (65 tests across 5 files)

**Stack:** Vitest 3 · jsdom · @testing-library/react

```bash
cd frontend
npx tsc -b --noEmit  # strict TypeScript check
npm run lint         # ESLint (0 errors, 0 warnings)
npm test             # one-shot run (CI)
npm run test:watch   # watch mode
npm run build        # production Vite bundle
```

### Test Files

| File | Count | Coverage |
| --- | ---: | --- |
| `src/components/dashboard/__tests__/sprintMath.test.ts` | 39 | `angleDeg`, `segAngleDeg`, `segInclineDeg`, `smooth`, `derivative`, `buildSeries`, `kalmanSmooth1D`, `savitzkyGolay`/`sgWindowForFps`, `findSubframeCrossing`, `computeSegmentalCoM`, `fitPolynomialCalibration`/`evalPolyMeters`, `monotonicPrefilter`, `smoothingSpline1D`, `validateVelocityCurve`, `applyDisplacementConstraint`, `checkSprintPlausibility`, `analyzeSprintSegment`, `asymmetryIndex`, `computeForceVelocityProfile`, `repairLegCrossovers`, `fitSlopedGroundLine`, `validateSprintMetrics` |
| `src/components/dashboard/__tests__/sprintMetrics.contacts.test.ts` | 12 | Flat & sloped-camera + velocity-pinning `detectContacts`, duration floor/ceiling, empty/null safety, stable IDs, calibrated `comDistance`, alternating `recomputeStepMetrics`, missed-contralateral suppression, and block-start double-support guards |
| `src/lib/__tests__/viewportCoords.test.ts` | 8 | `containRect`, `videoNormToScreen`, `screenToVideoNorm` across letterboxing, zoom, pan, and `flipH` |
| `src/lib/__tests__/frameBuffer.test.ts` | 3 | `parseFrameBundle` (`SLFB` v1 valid/invalid/truncated), `VideoFrameBuffer` sync cache hits, LRU eviction calling `bitmap.close()`, and `dispose()` |
| `src/components/dashboard/viewport/__tests__/VideoLayer.sync.test.tsx` | 3 | Coalesced `<video>` seeks without cancelling in-flight decode, synchronous/clamped seek deadlock guard, and frame-locked `VideoFrameBuffer` stepping |

---

## Backend — pytest (15 tests)

**Stack:** pytest · pytest-asyncio · httpx (`ASGITransport`)

```bash
cd backend
pip install -r requirements-dev.txt
python -m pytest -v
```

### Test File — `backend/tests/test_server.py`

| Group | What is verified |
| --- | --- |
| `GET /health` | Returns `200`, `status: "ok"`, `device`, `provider`, `default_preset`, and `presets` |
| `POST /infer/video` | Default `accurate` (23 kpts), `fast` (23 kpts), `wholebody` (133 kpts), 2D-only `n_kpts × 3` wire format, `progress` telemetry fields (`phase`, `frame`, `total`, `pct`, `fps`, `elapsed`, `eta`), invalid preset (`400`), 0-frame clip, unopened video (`400`), disallowed extension (`400`), empty upload (`400`) |
| `POST /video/frames` | Valid `SLFB` v1 binary header & JPEG length table, `204` when exceeding `SPRINTLAB_MAX_BUFFER_FRAMES`, and `400` validation errors |
| `pose_engine` unit tests | `remap_halpe26_to_canonical23` foot index mapping (`17–22`), `select_primary_track` (moving foreground sprinter beats 10 stationary spectators), `interpolate_track_bboxes` (smooth interpolation + off-screen `None`) |

---

## Electron & Docs Checks

```bash
node --check electron/main.js
node --check electron/preload.js
cd docs && npm run docs:build
```
