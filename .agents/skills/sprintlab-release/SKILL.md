---
name: sprintlab-release
description: >-
  Build, package, and publish the SprintLab Electron desktop installer with the
  bundled PyInstaller pose backend and local FFmpeg WASM assets. Use when asked
  to build a release, package the desktop app, or troubleshoot PyInstaller /
  electron-builder packaging.
---

# SprintLab Desktop Build & Release Runbook

## Prerequisites

- Node.js ≥ 20, Python ≥ 3.10 + `pip`
- PyInstaller (`pip install -r backend/requirements.txt -r backend/requirements-dev.txt` + `pip install pyinstaller`)
- GitHub CLI (`gh`) for publishing releases

## Step 1 — Build the Python Backend Binary

> **Windows:** Run PyInstaller in a **non-administrator** terminal.

```powershell
# Windows
Set-Location backend
.\build_backend.bat

# macOS / Linux
cd backend && chmod +x build_backend.sh && ./build_backend.sh
```

Verify output exists:
- Windows: `backend/dist/SprintLabBackend.exe` (bundles `onnxruntime-directml` DLLs automatically via `collect_dynamic_libs('onnxruntime')` in `SprintLabBackend.spec`)
- macOS / Linux: `backend/dist/SprintLabBackend`

## Step 2 — Generate App Icons (First Time Only)

```powershell
npm install
npm run electron:icons
```

## Step 3 — Copy FFmpeg WASM & Build Installer

> **Windows:** Run `electron:build` in an **Administrator** terminal so NSIS symlink creation succeeds.

```powershell
# Windows PowerShell
New-Item -ItemType Directory -Force frontend\public\ffmpeg | Out-Null
Copy-Item frontend\node_modules\@ffmpeg\core\dist\esm\ffmpeg-core.js frontend\public\ffmpeg\
Copy-Item frontend\node_modules\@ffmpeg\core\dist\esm\ffmpeg-core.wasm frontend\public\ffmpeg\
npm run electron:build
```

For a fast unpackaged smoke build without creating an installer, run `npm run electron:pack`.

## Step 4 — Verify & Publish

1. Confirm `dist-electron/` contains the platform artifact (`SprintLab Setup x.x.x.exe`, `.dmg`, or `.AppImage`).
2. Smoke-test launching the packaged app and confirm the splash screen reaches `Pose engine ready` and `GET http://127.0.0.1:8000/health` returns `{"status":"ok", ...}`.
3. Publish via GitHub CLI:
   ```powershell
   gh release create v1.0.0 "dist-electron/SprintLab Setup 1.0.0.exe" --title "SprintLab v1.0.0" --notes "SprintLab desktop installer."
   ```
