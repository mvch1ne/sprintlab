import concurrent.futures
import json
import logging
import os
import struct
import tempfile
import threading
from contextlib import asynccontextmanager
from typing import Dict

import cv2
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse

from pose_engine import DEFAULT_PRESET, PRESETS, PoseEngine, detect_execution_provider

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("sprintlab")

ALLOWED_EXTENSIONS = {".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v"}
CHUNK_SIZE = 1024 * 1024  # 1 MB
MAX_UPLOAD_BYTES = int(os.environ.get("SPRINTLAB_MAX_UPLOAD_MB", "500")) * 1024 * 1024
MAX_BUFFER_FRAMES = int(os.environ.get("SPRINTLAB_MAX_BUFFER_FRAMES", "1200"))
MAX_BUFFER_DIM = int(os.environ.get("SPRINTLAB_MAX_BUFFER_DIM", "1920"))
FRAME_JPEG_QUALITY = int(os.environ.get("SPRINTLAB_FRAME_JPEG_QUALITY", "85"))

_engines: Dict[str, PoseEngine] = {}
_engine_init_lock = threading.Lock()
_inference_lock = threading.Lock()


def get_engine(preset: str = DEFAULT_PRESET) -> PoseEngine:
    """Lazily initialise and cache a PoseEngine for the requested preset (thread-safe)."""
    if preset not in PRESETS:
        raise ValueError(f"Unknown preset '{preset}'. Allowed: {sorted(PRESETS)}")
    engine = _engines.get(preset)
    if engine is None:
        with _engine_init_lock:
            engine = _engines.get(preset)
            if engine is None:
                logger.info("Initialising PoseEngine (preset=%s)...", preset)
                engine = PoseEngine(preset=preset)
                _engines[preset] = engine
                logger.info(
                    "PoseEngine ready (preset=%s, device=%s, provider=%s)",
                    preset,
                    engine.device_info["device"],
                    engine.device_info["provider"],
                )
    return engine


@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_engine(DEFAULT_PRESET)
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


async def _save_upload_to_temp(file: UploadFile) -> str:
    """Validate and stream an uploaded video file to a temporary path."""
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

    return tmp_path


@app.get("/health")
def health():
    engine = _engines.get(DEFAULT_PRESET)
    if engine is not None:
        dev_info = engine.device_info
    else:
        try:
            dev_info = detect_execution_provider()
        except Exception:
            dev_info = {"device": "cpu", "provider": "CPUExecutionProvider"}
    return {
        "status": "ok",
        "device": dev_info["device"],
        "provider": dev_info["provider"],
        "default_preset": DEFAULT_PRESET,
        "presets": list(PRESETS.keys()),
    }


@app.post("/video/frames")
async def extract_video_frames(file: UploadFile = File(...)):
    """Decode exact sequential frames via OpenCV and pack as SLFB v1 JPEG binary bundle.

    Returns 204 No Content if the video exceeds MAX_BUFFER_FRAMES so the client
    falls back cleanly to HTML5 <video> streaming.
    """
    tmp_path = await _save_upload_to_temp(file)
    cap = None
    try:
        cap = cv2.VideoCapture(tmp_path)
        if not cap.isOpened():
            raise HTTPException(status_code=400, detail="Could not open video file")

        fps = float(cap.get(cv2.CAP_PROP_FPS))
        if fps <= 0:
            fps = 30.0
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        reported_total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

        max_frames = int(os.environ.get("SPRINTLAB_MAX_BUFFER_FRAMES", str(MAX_BUFFER_FRAMES)))
        if reported_total > max_frames:
            return Response(status_code=204)

        raw_frames = []
        while cap.isOpened():
            ok, frame = cap.read()
            if not ok:
                break
            raw_frames.append(frame)
            if len(raw_frames) > max_frames:
                return Response(status_code=204)

        if not raw_frames:
            raise HTTPException(status_code=400, detail="Video contains no readable frames")

        if width <= 0 or height <= 0:
            height, width = raw_frames[0].shape[:2]

        # Downscale if longest edge exceeds max_dim (1280px for long >400-frame clips)
        max_dim = min(MAX_BUFFER_DIM, 1280) if len(raw_frames) > 400 else MAX_BUFFER_DIM
        out_w, out_h = width, height
        if max(width, height) > max_dim:
            scale = max_dim / float(max(width, height))
            out_w = max(2, int(round(width * scale)))
            out_h = max(2, int(round(height * scale)))

        need_resize = out_w != width or out_h != height
        encode_params = [int(cv2.IMWRITE_JPEG_QUALITY), FRAME_JPEG_QUALITY]

        def _encode(img) -> bytes:
            if need_resize:
                img = cv2.resize(img, (out_w, out_h), interpolation=cv2.INTER_AREA)
            ok_enc, buf = cv2.imencode(".jpg", img, encode_params)
            if not ok_enc:
                raise RuntimeError("JPEG encoding failed")
            return buf.tobytes()

        workers = min(max(1, os.cpu_count() or 4), 8)
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            jpegs = list(pool.map(_encode, raw_frames))

        n_frames = len(jpegs)
        lengths = [len(b) for b in jpegs]
        header = struct.pack("<4sIIIId", b"SLFB", 1, n_frames, out_w, out_h, fps)
        table = struct.pack(f"<{n_frames}I", *lengths)
        payload = b"".join([header, table, *jpegs])
        return Response(content=payload, media_type="application/octet-stream")
    finally:
        if cap is not None:
            cap.release()
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)


@app.post("/infer/video")
async def infer_video(
    file: UploadFile = File(...),
    preset: str = Query(DEFAULT_PRESET),
):
    if preset not in PRESETS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported preset '{preset}'. Allowed: {list(PRESETS.keys())}",
        )

    tmp_path = await _save_upload_to_temp(file)

    # Validate the video can be opened before starting the SSE stream
    probe = cv2.VideoCapture(tmp_path)
    opened = probe.isOpened()
    probe.release()
    if not opened:
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise HTTPException(status_code=400, detail="Could not open video file")

    def stream():
        try:
            engine = get_engine(preset)
            with _inference_lock:
                for event in engine.infer_video_stream(tmp_path):
                    yield f"data: {json.dumps(event)}\n\n"
        finally:
            if tmp_path and os.path.exists(tmp_path):
                os.unlink(tmp_path)

    return StreamingResponse(stream(), media_type="text/event-stream")


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("SPRINTLAB_HOST", "127.0.0.1")
    port = int(os.environ.get("SPRINTLAB_PORT", "8000"))
    uvicorn.run(app, host=host, port=port)
