import json
import logging
import os
import tempfile
import threading
import time
from collections import deque
from contextlib import asynccontextmanager

import cv2
import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from rtmlib import PoseTracker, Wholebody3d

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("sprintlab")

ALLOWED_EXTENSIONS = {".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v"}
CHUNK_SIZE = 1024 * 1024  # 1 MB
MAX_UPLOAD_BYTES = int(os.environ.get("SPRINTLAB_MAX_UPLOAD_MB", "500")) * 1024 * 1024
DEFAULT_KPTS = 133  # Wholebody3d keypoint count

_tracker = None
_tracker_init_lock = threading.Lock()
_inference_lock = threading.Lock()


def get_tracker():
    """Lazily initialise and warm up the PoseTracker (thread-safe)."""
    global _tracker
    if _tracker is None:
        with _tracker_init_lock:
            if _tracker is None:
                logger.info("Initialising Wholebody3d PoseTracker...")
                t = PoseTracker(
                    Wholebody3d,
                    det_frequency=7,
                    tracking=False,
                    backend="onnxruntime",
                    device="cpu",
                )
                blank = np.zeros((64, 64, 3), dtype=np.uint8)
                t(blank)
                _tracker = t
                logger.info("Wholebody3d ready")
    return _tracker


@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_tracker()
    yield


app = FastAPI(lifespan=lifespan)

_extra_origins = [
    o.strip()
    for o in os.environ.get("SPRINTLAB_CORS_ORIGINS", "").split(",")
    if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_extra_origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/infer/video")
async def infer_video(file: UploadFile = File(...)):
    raw_name = file.filename or "video.mp4"
    ext = os.path.splitext(raw_name)[1].lower()
    if not ext:
        ext = ".mp4"
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported video format '{ext}'. Allowed: {sorted(ALLOWED_EXTENSIONS)}",
        )

    tmp_path = None
    total_bytes = 0
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=ext) as tmp:
            tmp_path = tmp.name
            while True:
                chunk = await file.read(CHUNK_SIZE)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > MAX_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail=f"File exceeds maximum size of {MAX_UPLOAD_BYTES // (1024 * 1024)} MB",
                    )
                tmp.write(chunk)
    except HTTPException:
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise
    except Exception as exc:
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)
        logger.exception("Failed to read uploaded video")
        raise HTTPException(status_code=500, detail="Failed to process upload") from exc

    if total_bytes == 0:
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise HTTPException(status_code=400, detail="Uploaded video file is empty")

    cap = cv2.VideoCapture(tmp_path)
    if not cap.isOpened():
        cap.release()
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise HTTPException(status_code=400, detail="Could not open video file")

    def stream():
        try:
            fps = cap.get(cv2.CAP_PROP_FPS)
            width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
            total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

            if fps <= 0:
                fps = 30.0

            frames_data = []
            frame_idx = 0
            n_kpts = DEFAULT_KPTS
            start_time = time.time()
            fps_window = deque(maxlen=30)

            tracker = get_tracker()

            with _inference_lock:
                if hasattr(tracker, "reset"):
                    tracker.reset()

                while cap.isOpened():
                    success, frame = cap.read()
                    if not success:
                        break

                    frame_start = time.time()

                    # Wholebody3d returns: keypoints_3d, scores, keypoints_simcc, keypoints_2d
                    keypoints_2d = []
                    keypoints_3d = []
                    scores = []
                    try:
                        res = tracker(frame)
                        if isinstance(res, tuple) and len(res) == 4:
                            keypoints_3d, scores, _simcc, keypoints_2d = res
                    except Exception:
                        logger.warning("Pose inference failed on frame %d", frame_idx, exc_info=True)

                    # Wire format per frame:
                    # 2D section: [x0,y0,s0,  x1,y1,s1,  ...] for all N keypoints
                    # 3D section: [x0,y0,z0,  x1,y1,z1,  ...] for all N keypoints
                    # Packed as a single flat list: 2D first, then 3D.
                    if len(keypoints_2d) > 0 and len(keypoints_3d) > 0 and len(scores) > 0:
                        kp2 = keypoints_2d[0]  # (N, 2)
                        kp3 = keypoints_3d[0]  # (N, 3)
                        sc = scores[0]         # (N,)

                        flat2d = []
                        for (x, y), s in zip(kp2, sc):
                            flat2d.extend([float(x), float(y), float(s)])

                        flat3d = []
                        for (x, y, z) in kp3:
                            flat3d.extend([float(x), float(y), float(z)])

                        flat = flat2d + flat3d
                        n_kpts = len(sc)
                    else:
                        # No detection — zeros. Will be filled client-side.
                        n_kpts = DEFAULT_KPTS
                        flat = [0.0] * (n_kpts * 3 + n_kpts * 3)

                    frames_data.append(flat)

                    frame_time = time.time() - frame_start
                    fps_window.append(frame_time)
                    elapsed = time.time() - start_time

                    avg_frame_time = sum(fps_window) / len(fps_window)
                    real_fps = 1.0 / avg_frame_time if avg_frame_time > 0 else 0.0
                    remaining = max(0, total_frames - frame_idx - 1)
                    eta = remaining / real_fps if real_fps > 0 else 0.0
                    pct = (
                        min(100.0, round((frame_idx + 1) / total_frames * 100, 1))
                        if total_frames > 0
                        else 0.0
                    )

                    yield (
                        f"data: {json.dumps({'type': 'progress', 'frame': frame_idx, 'total': max(0, total_frames - 1), 'pct': pct, 'fps': round(real_fps, 2), 'elapsed': round(elapsed, 1), 'eta': round(eta, 1)})}\n\n"
                    )

                    frame_idx += 1

            yield (
                f"data: {json.dumps({'type': 'result', 'fps': fps, 'frame_width': width, 'frame_height': height, 'total_frames': len(frames_data), 'n_kpts': n_kpts, 'frames': frames_data})}\n\n"
            )
        finally:
            cap.release()
            if tmp_path and os.path.exists(tmp_path):
                os.unlink(tmp_path)

    return StreamingResponse(stream(), media_type="text/event-stream")


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("SPRINTLAB_HOST", "127.0.0.1")
    port = int(os.environ.get("SPRINTLAB_PORT", "8000"))
    uvicorn.run(app, host=host, port=port)
