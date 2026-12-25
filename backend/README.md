# SprintLab Pose Backend

FastAPI server + hardware-accelerated 2-pass 2D ONNX Runtime pose engine (`backend/pose_engine.py` and `backend/server.py`) for sprint biomechanics video analysis.

---

## Architecture & Performance

`PoseEngine` runs a **two-pass pipeline** backed directly by ONNX Runtime:

1. **Pass 1 — Global Primary-Athlete Tracking (`0–15%` progress):**
   - Runs `YOLOX` person detection only on sparse keyframes (adaptive stride `1–6` frames).
   - Links detections globally across the clip and selects the **primary moving foreground sprinter** (`median_area × horizontal_travel × coverage`), ignoring spectators and coaches.
   - Smoothly interpolates per-frame bounding boxes (with safety padding and damped edge extrapolation).
2. **Pass 2 — Batched 2D RTMPose Inference (`15–100%` progress):**
   - Runs batched 2D `RTMPose` SimCC inference (`batch_size=8` on GPU, `4` on CPU, constant-batch padded on DirectML to avoid shader recompilation) on the single tracked athlete.
   - Includes an automatic low-confidence pose-bbox refinement fallback when core-body confidence drops below `0.35`.
   - Streams throttled SSE progress updates and returns a lean **2D-only** wire format (`n_kpts × 3` floats per frame).

### Hardware Acceleration

Provider priority (`SPRINTLAB_DEVICE=auto`, default):

1. **`CUDAExecutionProvider`** (NVIDIA CUDA when `onnxruntime-gpu` + CUDA/cuDNN are installed)
2. **`DmlExecutionProvider`** (Windows DirectML via `onnxruntime-directml` — works on NVIDIA, AMD, and Intel GPUs with zero CUDA Toolkit install; automatically enumerates DXGI adapters to pick the discrete GPU with the most VRAM on hybrid laptops)
3. **`CoreMLExecutionProvider`** (macOS Apple Silicon)
4. **`CPUExecutionProvider`** (tuned `SessionOptions`: `ORT_ENABLE_ALL`, `ORT_SEQUENTIAL`, physical-core `intra_op_num_threads`)

### Model Presets

| Preset | Detector | Pose Model | Input Size | Output Keypoints |
| --- | --- | --- | --- | --- |
| `fast` | `YOLOX-tiny` | `RTMPose-M` Halpe-26 | `256×192` | 23 canonical body+feet (`0–22`) |
| `accurate` *(default)* | `YOLOX-tiny` | `RTMPose-X` Halpe-26 | `384×288` | 23 canonical body+feet (`0–22`) |
| `wholebody` | `YOLOX-m` | `RTMW-L` 2D Wholebody | `384×288` | 133 COCO-WholeBody (`0–132`, incl. hands) |

Halpe-26 feet indices (`20, 22, 24, 21, 23, 25`) are remapped to canonical COCO-WholeBody indices `17–22` (`L/R Big Toe, Small Toe, Heel`), keeping 1:1 compatibility with the frontend.

---

## Installation & Running

```bash
cd backend
python -m venv venv

# Activate
venv\Scripts\activate      # Windows
source venv/bin/activate   # macOS / Linux

pip install -r requirements.txt
pip install -r requirements-dev.txt  # optional, for pytest

uvicorn server:app --host 127.0.0.1 --port 8000 --reload
```

Or launch the full stack (backend + frontend + Electron) from the repo root with `start.bat`, `./start.sh`, or `npm start`.

> **First run note:** ONNX model weights for the default `accurate` preset are downloaded once into `~/.cache/rtmlib/hub/checkpoints/`.

### Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `SPRINTLAB_HOST` | `127.0.0.1` | Bind host when run via `python server.py` |
| `SPRINTLAB_PORT` | `8000` | Bind port when run via `python server.py` |
| `SPRINTLAB_DEVICE` | `auto` | Force `auto`, `cuda`, `dml`, `coreml`, or `cpu` |
| `SPRINTLAB_DML_DEVICE_ID` | *(auto discrete GPU)* | Override DirectML adapter index on multi-GPU Windows systems |
| `SPRINTLAB_MAX_UPLOAD_MB` | `500` | Maximum video upload size (returns HTTP 413 if exceeded) |
| `SPRINTLAB_MAX_BUFFER_FRAMES` | `1200` | Max frames for `/video/frames` binary buffer (returns HTTP 204 if exceeded) |
| `SPRINTLAB_MAX_BUFFER_DIM` | `1920` | Max frame dimension in `/video/frames` (capped to `1280` when `> 400` frames) |
| `SPRINTLAB_CORS_ORIGINS` | *(localhost regex)* | Optional comma-separated extra allowed CORS origins |

---

## API Endpoints

### `GET /health`

```json
{
  "status": "ok",
  "device": "dml",
  "provider": "DmlExecutionProvider",
  "default_preset": "accurate",
  "presets": ["fast", "accurate", "wholebody"]
}
```

### `POST /video/frames`

Decodes exact sequential OpenCV frames (`0..N-1`) and returns a compact binary `SLFB` v1 JPEG bundle (`application/octet-stream`) for frame-exact frontend playback and scrubbing, or HTTP `204` if the clip exceeds `SPRINTLAB_MAX_BUFFER_FRAMES`.

### `POST /infer/video?preset=accurate`

Streams SSE `progress` events (`phase: "tracking" | "pose"`, `frame`, `total`, `pct`, `fps`, `elapsed`, `eta`) followed by a single `result` event containing `fps`, `frame_width`, `frame_height`, `total_frames`, `n_kpts` (`23` or `133`), `preset`, `device`, and 2D-only `frames` (`n_kpts × 3` floats per frame).

---

## Testing

```bash
cd backend
python -m pytest -v
```

`tests/conftest.py` stubs `cv2`, `onnxruntime`, and `rtmlib` so all 15 tests run in ~2 seconds with no GPU or model downloads.
