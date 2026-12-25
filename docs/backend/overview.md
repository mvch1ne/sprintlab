# Backend Overview

**Files:** `backend/server.py` (FastAPI transport layer) and `backend/pose_engine.py` (GPU-accelerated 2-pass pose engine).

The backend accepts video uploads, extracts frame-exact JPEG frame buffers (`POST /video/frames`), and runs 2D pose estimation (`POST /infer/video`), streaming results back to the browser over SSE. All biomechanics metric computation stays on the frontend.

## Tech Stack

| Concern | Library |
| --- | --- |
| Framework | FastAPI (async, `lifespan` warmup) |
| Pose estimation | Batched 2D `RTMPose` (Halpe-26 / RTMW-L via ONNX) + `YOLOX` |
| Video I/O | OpenCV (`cv2`) |
| Inference runtime | ONNX Runtime (`DirectML` / `CUDA` / `CoreML` / tuned `CPU`) |
| Transport | Server-Sent Events (SSE) + binary `SLFB` v1 frame packs |

## Two-Pass `PoseEngine` Pipeline

Instead of running a heavy 3D model on every person in every frame, `PoseEngine` splits inference into two fast passes:

1. **Pass 1 — Global Primary-Athlete Tracking (`0–15%`):**
   - Runs `YOLOX` only on sparse keyframes (`stride = max(1, min(6, total_frames // 10))`).
   - Links detections globally across keyframes and selects the **primary moving foreground sprinter** (`median_area × (1 + 3 · net_dx / W) × (0.5 + 0.5 · coverage)`), ignoring background spectators and coaches.
   - Linearly interpolates per-frame bounding boxes (with safety padding and damped edge extrapolation).
2. **Pass 2 — Batched 2D RTMPose Inference (`15–100%`):**
   - Runs batched SimCC 2D pose inference (`batch_size=8` on GPU, `4` on CPU, constant-batch padded on DirectML to avoid shader recompilation) on the single tracked athlete.
   - Re-crops and re-infers any frame whose core-body confidence falls below `0.35` using a velocity-shifted `pose_to_bbox` from the previous valid frame.
   - Clips whose decoded BGR size fits within `200 MB` are cached in RAM during Pass 1 to avoid double-decoding; larger clips stream from disk.

## Model Presets

| Preset | Detector | Pose Model | Input Size | Output Keypoints |
| --- | --- | --- | --- | --- |
| `fast` | `YOLOX-tiny` (416) | `RTMPose-M` Halpe-26 | `256×192` | 23 canonical body+feet (`0–22`) |
| `accurate` *(default)* | `YOLOX-tiny` (416) | `RTMPose-X` Halpe-26 | `384×288` | 23 canonical body+feet (`0–22`) |
| `wholebody` | `YOLOX-m` (640) | `RTMW-L` 2D Wholebody | `384×288` | 133 COCO-WholeBody (`0–132`) |

Only the default `accurate` preset is warmed up at startup; other presets are lazily loaded and cached on first request, sharing detector sessions where possible.

## Hardware Acceleration

Auto-detection priority (`SPRINTLAB_DEVICE=auto`, or explicit `cuda` / `dml` / `coreml` / `cpu`):

1. `CUDAExecutionProvider` (if `onnxruntime-gpu` + CUDA/cuDNN load cleanly)
2. `DmlExecutionProvider` (Windows DirectML via `onnxruntime-directml` — works on NVIDIA, AMD, and Intel GPUs; automatically enumerates DXGI adapters to pick the discrete GPU with the most dedicated VRAM on hybrid laptops, overridable via `SPRINTLAB_DML_DEVICE_ID`)
3. `CoreMLExecutionProvider` (macOS Apple Silicon)
4. `CPUExecutionProvider` (tuned `SessionOptions`: `ORT_ENABLE_ALL`, `ORT_SEQUENTIAL`, physical-core `intra_op_num_threads`)

## Security, CORS & Temp Files

- **CORS**: Restricted to `^https?://(localhost|127\.0\.0\.1)(:\d+)?$` by default (extra origins via `SPRINTLAB_CORS_ORIGINS`).
- **Upload Validation**: Extension allowlist (`.mp4`, `.mov`, `.avi`, `.mkv`, `.webm`, `.m4v`), chunked 1 MB streaming with `SPRINTLAB_MAX_UPLOAD_MB` cap (`500 MB`, HTTP `413`), empty-file rejection (`400`), and `cv2.VideoCapture.isOpened()` probe (`400`).
- **Temp Files**: Streamed to a temporary file and always deleted in a `finally` block.
- **Concurrency**: Pose inference is serialized with `_inference_lock`; `POST /video/frames` runs independently without blocking pose inference.
