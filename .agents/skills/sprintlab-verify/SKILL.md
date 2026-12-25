---
name: sprintlab-verify
description: >-
  Run SprintLab's full verification suite across frontend (TypeScript, ESLint,
  Vitest, Vite build), backend (pytest and optional real sampleVideo.mp4 GPU /
  frame-buffer smoke test), Electron syntax checks, and VitePress docs build.
  Use when verifying changes before completing a task or preparing a release.
---

# SprintLab Verification Runbook

Run the checks relevant to the areas you modified. On Windows PowerShell 5.1,
chain commands with `;` and check `$LASTEXITCODE` (do not use `&&`).

## 1. Frontend Checks

From `frontend/`:

```powershell
Set-Location frontend
npx tsc -b --noEmit
if ($LASTEXITCODE -eq 0) { npm run lint }
if ($LASTEXITCODE -eq 0) { npm test }
if ($LASTEXITCODE -eq 0) { npm run build }
```

Expected:
- `tsc -b --noEmit`: 0 errors.
- `eslint .`: 0 errors, 0 warnings.
- `vitest run`: all test files passing (`sprintMath`, `sprintMetrics.contacts`, `viewportCoords`, `frameBuffer`, `VideoLayer.sync`).
- `vite build`: clean production bundle in `frontend/dist/`.

## 2. Backend Checks

From `backend/`:

```powershell
Set-Location backend
python -m pytest -v
```

Expected: all tests in `backend/tests/test_server.py` passing in ~2 s with no GPU or model downloads required.

### Optional Real-Video GPU & Frame-Buffer Smoke Test

When modifying `backend/pose_engine.py` or `backend/server.py`, verify real inference and `/video/frames` against `frontend/public/sampleVideo.mp4`:

```powershell
@'
import asyncio, os, struct, sys, time
sys.path.insert(0, os.path.abspath('backend'))
from pose_engine import PoseEngine
from httpx import ASGITransport, AsyncClient
from server import app

video = os.path.abspath('frontend/public/sampleVideo.mp4')
eng = PoseEngine(preset='accurate')
t0 = time.perf_counter()
res = None
for ev in eng.infer_video_stream(video):
    if ev['type'] == 'result':
        res = ev
dt = time.perf_counter() - t0
print(f"PoseEngine accurate: {res['total_frames']} frames in {dt:.2f}s ({res['total_frames']/dt:.1f} fps) on {res['device']}")

async def check_frames():
    with open(video, 'rb') as f:
        data = f.read()
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as c:
        r = await c.post('/video/frames', files={'file': ('sampleVideo.mp4', data, 'video/mp4')})
    assert r.status_code == 200
    magic, ver, n, w, h, fps = struct.unpack('<4sIIIId', r.content[:28])
    print(f"/video/frames: magic={magic} v{ver} n={n} {w}x{h}@{fps:.1f}fps ({len(r.content)/1e6:.2f} MB)")

asyncio.run(check_frames())
'@ | python -u -
```

## 3. Electron Syntax Check

From repository root:

```powershell
node --check electron/main.js
node --check electron/preload.js
```

## 4. Documentation Build (VitePress)

If `docs/node_modules` is installed:

```powershell
Set-Location docs
npm run docs:build
```
