"""High-performance, hardware-accelerated 2D pose estimation engine for SprintLab.

Replaces CPU-only multi-person 3D Wholebody (`Wholebody3d`) with:
1. Automatic GPU execution provider selection (CUDA -> DirectML -> CoreML -> tuned CPU).
2. Two-pass global single-athlete tracking (sparse keyframe detection -> global
   primary-sprinter track selection -> smooth bbox interpolation).
3. True batched 2D RTMPose SimCC inference (Halpe-26 remapped to canonical 23
   body+feet keypoints, or 2D Wholebody 133 keypoints) with constant-batch padding
   for DirectML and low-confidence pose-bbox refinement.
"""

from __future__ import annotations

import ctypes
import logging
import os
import sys
import threading
import time
from typing import Any, Dict, Generator, List, Optional, Tuple

import cv2
import numpy as np

logger = logging.getLogger("sprintlab.pose")

# Canonical 23-keypoint COCO-Body+Feet order (matches frontend poseConfig.ts):
#   0..16 : COCO-17 body (Nose..R.Ankle)
#   17    : L.BigToe    (Halpe-26 index 20)
#   18    : L.SmallToe  (Halpe-26 index 22)
#   19    : L.Heel      (Halpe-26 index 24)
#   20    : R.BigToe    (Halpe-26 index 21)
#   21    : R.SmallToe  (Halpe-26 index 23)
#   22    : R.Heel      (Halpe-26 index 25)
HALPE26_TO_CANONICAL23 = np.array(
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 20, 22, 24, 21, 23, 25],
    dtype=np.int64,
)

# Core body joint indices (shoulders, elbows, wrists, hips, knees, ankles)
CORE_BODY_INDICES = np.array([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], dtype=np.int64)

DEFAULT_PRESET = "accurate"

PRESETS: Dict[str, Dict[str, Any]] = {
    "fast": {
        "det_url": (
            "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/"
            "yolox_tiny_8xb8-300e_humanart-6f3252f9.zip"
        ),
        "det_input_size": (416, 416),  # (h, w)
        "pose_url": (
            "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/"
            "rtmpose-m_simcc-body7_pt-body7-halpe26_700e-256x192-4d3e73dd_20230605.zip"
        ),
        "pose_input_size": (192, 256),  # (w, h)
        "layout": "halpe26",
        "n_kpts": 23,
    },
    "accurate": {
        "det_url": (
            "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/"
            "yolox_tiny_8xb8-300e_humanart-6f3252f9.zip"
        ),
        "det_input_size": (416, 416),  # (h, w)
        "pose_url": (
            "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/"
            "rtmpose-x_simcc-body7_pt-body7-halpe26_700e-384x288-7fb6e239_20230606.zip"
        ),
        "pose_input_size": (288, 384),  # (w, h)
        "layout": "halpe26",
        "n_kpts": 23,
    },
    "wholebody": {
        "det_url": (
            "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/"
            "yolox_m_8xb8-300e_humanart-c2c7a14a.zip"
        ),
        "det_input_size": (640, 640),  # (h, w)
        "pose_url": (
            "https://download.openmmlab.com/mmpose/v1/projects/rtmw/onnx_sdk/"
            "rtmw-dw-x-l_simcc-cocktail14_270e-384x288_20231122.zip"
        ),
        "pose_input_size": (288, 384),  # (w, h)
        "layout": "coco133",
        "n_kpts": 133,
    },
}

_MEAN = np.array([123.675, 116.28, 103.53], dtype=np.float32)
_STD = np.array([58.395, 57.12, 57.375], dtype=np.float32)

MAX_RAM_CACHE_BYTES = 200 * 1024 * 1024  # 200 MB
SSE_THROTTLE_SECONDS = 0.08


# ── Pure Keypoint & Tracking Utilities ────────────────────────────────────────


def remap_halpe26_to_canonical23(
    keypoints: np.ndarray,
    scores: np.ndarray,
) -> Tuple[np.ndarray, np.ndarray]:
    """Remap Halpe-26 keypoints (..., 26, 2) and scores (..., 26) to canonical 23."""
    return keypoints[..., HALPE26_TO_CANONICAL23, :], scores[..., HALPE26_TO_CANONICAL23]


def bbox_xyxy2cs(bbox: np.ndarray, padding: float = 1.25) -> Tuple[np.ndarray, np.ndarray]:
    """Convert xyxy bounding box(es) to (center, scale) with padding."""
    x1, y1, x2, y2 = float(bbox[0]), float(bbox[1]), float(bbox[2]), float(bbox[3])
    center = np.array([(x1 + x2) * 0.5, (y1 + y2) * 0.5], dtype=np.float32)
    scale = np.array([max(1.0, x2 - x1) * padding, max(1.0, y2 - y1) * padding], dtype=np.float32)
    return center, scale


def top_down_affine(
    input_size: Tuple[int, int],
    bbox_scale: np.ndarray,
    bbox_center: np.ndarray,
    img: np.ndarray,
) -> Tuple[np.ndarray, np.ndarray]:
    """Warp bbox region from img into (w, h) preserving aspect ratio (rot=0 exact match)."""
    dst_w, dst_h = int(input_size[0]), int(input_size[1])
    aspect_ratio = dst_w / dst_h
    bw, bh = float(bbox_scale[0]), float(bbox_scale[1])
    if bw > bh * aspect_ratio:
        sw, sh = bw, bw / aspect_ratio
    else:
        sw, sh = bh * aspect_ratio, bh
    scale = np.array([max(1.0, sw), max(1.0, sh)], dtype=np.float32)

    sx = dst_w / scale[0]
    sy = dst_h / scale[1]
    warp_mat = np.array(
        [
            [sx, 0.0, dst_w * 0.5 - float(bbox_center[0]) * sx],
            [0.0, sy, dst_h * 0.5 - float(bbox_center[1]) * sy],
        ],
        dtype=np.float32,
    )
    warped = cv2.warpAffine(img, warp_mat, (dst_w, dst_h), flags=cv2.INTER_LINEAR)
    return warped, scale


def decode_simcc_batch(
    simcc_x: np.ndarray,
    simcc_y: np.ndarray,
    centers: np.ndarray,
    scales: np.ndarray,
    input_size: Tuple[int, int],
    simcc_split_ratio: float = 2.0,
) -> Tuple[np.ndarray, np.ndarray]:
    """Vectorized SimCC argmax decoding for a batch of shape (N, K, Wx/Wy)."""
    n, k, _ = simcc_x.shape
    sx = simcc_x.reshape(n * k, -1)
    sy = simcc_y.reshape(n * k, -1)

    x_locs = np.argmax(sx, axis=1).astype(np.float32)
    y_locs = np.argmax(sy, axis=1).astype(np.float32)
    max_x = np.amax(sx, axis=1)
    max_y = np.amax(sy, axis=1)

    vals = 0.5 * (max_x + max_y)
    locs = np.stack((x_locs, y_locs), axis=-1)
    locs[vals <= 0.0] = -1.0

    locs = locs.reshape(n, k, 2) / simcc_split_ratio
    scores = vals.reshape(n, k)

    in_wh = np.array([float(input_size[0]), float(input_size[1])], dtype=np.float32)
    # Broadcast (N, 1, 2)
    scales_b = scales[:, None, :]
    centers_b = centers[:, None, :]
    keypoints = locs / in_wh * scales_b + centers_b - scales_b * 0.5
    return keypoints, scores


def pose_to_bbox(
    kpts: np.ndarray,
    scores: np.ndarray,
    score_thr: float = 0.35,
    min_valid: int = 5,
    expand: float = 1.15,
) -> Optional[np.ndarray]:
    """Derive an xyxy bounding box from valid keypoints."""
    valid = scores >= score_thr
    if int(np.sum(valid)) < min_valid:
        return None
    pts = kpts[valid]
    x1, y1 = float(np.min(pts[:, 0])), float(np.min(pts[:, 1]))
    x2, y2 = float(np.max(pts[:, 0])), float(np.max(pts[:, 1]))
    w = max(8.0, x2 - x1)
    h = max(8.0, y2 - y1)
    cx = 0.5 * (x1 + x2)
    cy = 0.5 * (y1 + y2)
    hw = 0.5 * w * expand
    hh = 0.5 * h * expand
    return np.array([cx - hw, cy - hh, cx + hw, cy + hh], dtype=np.float32)


def _box_iou(a: np.ndarray, b: np.ndarray) -> float:
    ix1 = max(float(a[0]), float(b[0]))
    iy1 = max(float(a[1]), float(b[1]))
    ix2 = min(float(a[2]), float(b[2]))
    iy2 = min(float(a[3]), float(b[3]))
    iw = max(0.0, ix2 - ix1)
    ih = max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0.0:
        return 0.0
    area_a = max(1e-6, (float(a[2]) - float(a[0])) * (float(a[3]) - float(a[1])))
    area_b = max(1e-6, (float(b[2]) - float(b[0])) * (float(b[3]) - float(b[1])))
    return inter / (area_a + area_b - inter)


def select_primary_track(
    keyframe_detections: List[Tuple[int, np.ndarray]],
    frame_width: int,
    frame_height: int,
) -> List[Tuple[int, np.ndarray]]:
    """Link keyframe person detections into tracks and select the primary sprinter.

    Scores each track globally by:
        median_area * (1 + 3 * (net_horizontal_displacement / W)) * (0.5 + 0.5 * coverage)
    so a large moving foreground athlete reliably beats stationary background spectators.
    """
    if not keyframe_detections or frame_width <= 0 or frame_height <= 0:
        return []

    min_area = max(400.0, 0.0004 * frame_width * frame_height)
    min_h = 20.0

    # Each track: list of (frame_idx, xyxy_box)
    tracks: List[List[Tuple[int, np.ndarray]]] = []
    n_keyframes = len(keyframe_detections)

    for kf_idx, raw_boxes in keyframe_detections:
        boxes_arr = np.asarray(raw_boxes, dtype=np.float32)
        if boxes_arr.ndim != 2 or boxes_arr.shape[0] == 0:
            continue

        # Filter tiny noise boxes
        valid_boxes: List[np.ndarray] = []
        for b in boxes_arr:
            bw = float(b[2] - b[0])
            bh = float(b[3] - b[1])
            if bh >= min_h and (bw * bh) >= min_area:
                valid_boxes.append(b[:4].copy())

        if not valid_boxes:
            continue

        # Build candidate (cost, track_idx, box_idx) pairs for greedy matching
        candidates: List[Tuple[float, int, int]] = []
        for t_idx, tr in enumerate(tracks):
            last_kf, last_box = tr[-1]
            gap = max(1, kf_idx - last_kf)
            # Don't link across huge gaps (> 30 frames)
            if gap > 30:
                continue

            lw = max(1.0, float(last_box[2] - last_box[0]))
            lh = max(1.0, float(last_box[3] - last_box[1]))
            l_area = lw * lh
            lcx = 0.5 * float(last_box[0] + last_box[2])
            lcy = 0.5 * float(last_box[1] + last_box[3])

            # Velocity prediction if track has >= 2 observations
            if len(tr) >= 2:
                prev_kf, prev_box = tr[-2]
                dt_prev = max(1, last_kf - prev_kf)
                pcx = 0.5 * float(prev_box[0] + prev_box[2])
                pcy = 0.5 * float(prev_box[1] + prev_box[3])
                vx = (lcx - pcx) / dt_prev
                vy = (lcy - pcy) / dt_prev
                pred_cx = lcx + vx * gap
                pred_cy = lcy + vy * gap
            else:
                pred_cx, pred_cy = lcx, lcy

            # Allow generous horizontal travel for fast sprinting
            max_dist = min(
                float(frame_width) * 0.5,
                max(float(frame_width) * 0.12, 2.5 * lh) * (1.0 + 0.25 * (gap - 1)),
            )

            for b_idx, box in enumerate(valid_boxes):
                bw = max(1.0, float(box[2] - box[0]))
                bh = max(1.0, float(box[3] - box[1]))
                b_area = bw * bh
                area_ratio = b_area / l_area
                if area_ratio < 0.35 or area_ratio > 2.8:
                    continue

                bcx = 0.5 * float(box[0] + box[2])
                bcy = 0.5 * float(box[1] + box[3])
                dist = float(np.hypot(bcx - pred_cx, (bcy - pred_cy) * 1.5))
                iou = _box_iou(last_box, box)

                if iou > 0.15 or dist <= max_dist:
                    # Lower cost is better
                    norm_dist = dist / max(1.0, max_dist)
                    cost = norm_dist - 0.5 * iou
                    candidates.append((cost, t_idx, b_idx))

        candidates.sort(key=lambda item: item[0])
        matched_tracks = set()
        matched_boxes = set()

        for _cost, t_idx, b_idx in candidates:
            if t_idx in matched_tracks or b_idx in matched_boxes:
                continue
            tracks[t_idx].append((kf_idx, valid_boxes[b_idx]))
            matched_tracks.add(t_idx)
            matched_boxes.add(b_idx)

        for b_idx, box in enumerate(valid_boxes):
            if b_idx not in matched_boxes:
                tracks.append([(kf_idx, box)])

    if not tracks:
        return []

    # Score tracks globally
    best_track: List[Tuple[int, np.ndarray]] = []
    best_score = -1.0
    for tr in tracks:
        areas = [
            max(1.0, float(b[2] - b[0])) * max(1.0, float(b[3] - b[1]))
            for _, b in tr
        ]
        cxs = [0.5 * float(b[0] + b[2]) for _, b in tr]
        median_area = float(np.median(areas))
        net_dx = max(cxs) - min(cxs) if len(cxs) >= 2 else 0.0
        coverage = len(tr) / max(1, n_keyframes)
        score = (
            median_area
            * (1.0 + 3.0 * (net_dx / max(1.0, float(frame_width))))
            * (0.5 + 0.5 * coverage)
        )
        if score > best_score:
            best_score = score
            best_track = tr

    best_track.sort(key=lambda item: item[0])
    return best_track


def _clamp_box(box: np.ndarray, w: int, h: int) -> np.ndarray:
    return np.array(
        [
            max(0.0, min(float(w - 1), float(box[0]))),
            max(0.0, min(float(h - 1), float(box[1]))),
            max(1.0, min(float(w), float(box[2]))),
            max(1.0, min(float(h), float(box[3]))),
        ],
        dtype=np.float32,
    )


def interpolate_track_bboxes(
    track: List[Tuple[int, np.ndarray]],
    total_frames: int,
    frame_width: int,
    frame_height: int,
    stride: int,
) -> List[Optional[np.ndarray]]:
    """Interpolate a sparse keyframe track into per-frame xyxy bounding boxes."""
    result: List[Optional[np.ndarray]] = [None] * total_frames
    if not track or total_frames <= 0:
        return result

    def to_cwh(b: np.ndarray) -> Tuple[float, float, float, float]:
        x1, y1, x2, y2 = float(b[0]), float(b[1]), float(b[2]), float(b[3])
        return 0.5 * (x1 + x2), 0.5 * (y1 + y2), max(4.0, x2 - x1), max(4.0, y2 - y1)

    def from_cwh(cx: float, cy: float, bw: float, bh: float) -> np.ndarray:
        return _clamp_box(
            np.array([cx - 0.5 * bw, cy - 0.5 * bh, cx + 0.5 * bw, cy + 0.5 * bh], dtype=np.float32),
            frame_width,
            frame_height,
        )

    # Fill exact keyframes
    for f_idx, box in track:
        if 0 <= f_idx < total_frames:
            result[f_idx] = _clamp_box(box, frame_width, frame_height)

    # Interpolate between consecutive track detections
    for i in range(len(track) - 1):
        f0, b0 = track[i]
        f1, b1 = track[i + 1]
        if f1 <= f0 + 1:
            continue
        cx0, cy0, w0, h0 = to_cwh(b0)
        cx1, cy1, w1, h1 = to_cwh(b1)
        span = float(f1 - f0)
        for f in range(f0 + 1, min(f1, total_frames)):
            t = (f - f0) / span
            cx = cx0 + (cx1 - cx0) * t
            cy = cy0 + (cy1 - cy0) * t
            # Slight 1.08x safety expansion on interpolated frames to avoid limb clipping
            bw = (w0 + (w1 - w0) * t) * 1.08
            bh = (h0 + (h1 - h0) * t) * 1.08
            result[f] = from_cwh(cx, cy, bw, bh)

    # Damped extrapolation at start/end up to 1 keyframe stride
    first_f, first_b = track[0]
    if 0 < first_f <= stride:
        cx0, cy0, w0, h0 = to_cwh(first_b)
        if len(track) >= 2:
            f1, b1 = track[1]
            cx1, cy1, _, _ = to_cwh(b1)
            dt = max(1.0, float(f1 - first_f))
            vx = (cx1 - cx0) / dt * 0.7
            vy = (cy1 - cy0) / dt * 0.7
        else:
            vx, vy = 0.0, 0.0
        for f in range(0, first_f):
            dt = float(f - first_f)  # negative
            cx = cx0 + vx * dt
            cy = cy0 + vy * dt
            if 0.0 <= cx <= frame_width and 0.0 <= cy <= frame_height:
                result[f] = from_cwh(cx, cy, w0 * 1.1, h0 * 1.1)

    last_f, last_b = track[-1]
    if last_f < total_frames - 1 and (total_frames - 1 - last_f) <= stride:
        cx1, cy1, w1, h1 = to_cwh(last_b)
        if len(track) >= 2:
            f0, b0 = track[-2]
            cx0, cy0, _, _ = to_cwh(b0)
            dt = max(1.0, float(last_f - f0))
            vx = (cx1 - cx0) / dt * 0.7
            vy = (cy1 - cy0) / dt * 0.7
        else:
            vx, vy = 0.0, 0.0
        for f in range(last_f + 1, total_frames):
            dt = float(f - last_f)
            cx = cx1 + vx * dt
            cy = cy1 + vy * dt
            if 0.0 <= cx <= frame_width and 0.0 <= cy <= frame_height:
                result[f] = from_cwh(cx, cy, w1 * 1.1, h1 * 1.1)

    return result


# ── Hardware Provider Selection & ONNX Session Factory ────────────────────────


def detect_execution_provider() -> Dict[str, str]:
    """Return preferred execution provider metadata respecting SPRINTLAB_DEVICE."""
    import onnxruntime as ort

    available = set(ort.get_available_providers())
    requested = os.environ.get("SPRINTLAB_DEVICE", "auto").strip().lower()

    if requested == "cuda":
        if "CUDAExecutionProvider" in available:
            return {"device": "cuda", "provider": "CUDAExecutionProvider"}
        logger.warning("SPRINTLAB_DEVICE=cuda requested but CUDAExecutionProvider unavailable; falling back to CPU")
        return {"device": "cpu", "provider": "CPUExecutionProvider"}

    if requested == "dml":
        if "DmlExecutionProvider" in available:
            return {"device": "dml", "provider": "DmlExecutionProvider"}
        logger.warning("SPRINTLAB_DEVICE=dml requested but DmlExecutionProvider unavailable; falling back to CPU")
        return {"device": "cpu", "provider": "CPUExecutionProvider"}

    if requested == "coreml":
        if "CoreMLExecutionProvider" in available:
            return {"device": "coreml", "provider": "CoreMLExecutionProvider"}
        return {"device": "cpu", "provider": "CPUExecutionProvider"}

    if requested == "cpu":
        return {"device": "cpu", "provider": "CPUExecutionProvider"}

    # Auto priority: CUDA -> DirectML -> CoreML -> CPU
    if "CUDAExecutionProvider" in available:
        return {"device": "cuda", "provider": "CUDAExecutionProvider"}
    if "DmlExecutionProvider" in available:
        return {"device": "dml", "provider": "DmlExecutionProvider"}
    if "CoreMLExecutionProvider" in available:
        return {"device": "coreml", "provider": "CoreMLExecutionProvider"}
    return {"device": "cpu", "provider": "CPUExecutionProvider"}


def _make_cpu_session(onnx_path: str):
    import onnxruntime as ort

    opts = ort.SessionOptions()
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    opts.intra_op_num_threads = max(1, (os.cpu_count() or 4) // 2)
    opts.inter_op_num_threads = 1
    return ort.InferenceSession(onnx_path, sess_options=opts, providers=["CPUExecutionProvider"])


_BEST_DML_DEVICE_ID: Optional[int] = None


def _select_best_dml_device_id() -> int:
    """Pick the DXGI adapter with the largest dedicated VRAM (prefers discrete GPU on hybrid laptops)."""
    env_val = os.environ.get("SPRINTLAB_DML_DEVICE_ID")
    if env_val is not None and env_val.strip() != "":
        return int(env_val)

    global _BEST_DML_DEVICE_ID
    if _BEST_DML_DEVICE_ID is not None:
        return _BEST_DML_DEVICE_ID

    best_id = 0
    if sys.platform == "win32":
        try:
            class GUID(ctypes.Structure):
                _fields_ = [
                    ("Data1", ctypes.c_uint32),
                    ("Data2", ctypes.c_uint16),
                    ("Data3", ctypes.c_uint16),
                    ("Data4", ctypes.c_ubyte * 8),
                ]

            class LUID(ctypes.Structure):
                _fields_ = [("LowPart", ctypes.c_uint32), ("HighPart", ctypes.c_int32)]

            class DXGI_ADAPTER_DESC1(ctypes.Structure):
                _fields_ = [
                    ("Description", ctypes.c_wchar * 128),
                    ("VendorId", ctypes.c_uint32),
                    ("DeviceId", ctypes.c_uint32),
                    ("SubSysId", ctypes.c_uint32),
                    ("Revision", ctypes.c_uint32),
                    ("DedicatedVideoMemory", ctypes.c_size_t),
                    ("DedicatedSystemMemory", ctypes.c_size_t),
                    ("SharedSystemMemory", ctypes.c_size_t),
                    ("AdapterLuid", LUID),
                    ("Flags", ctypes.c_uint32),
                ]

            # IID_IDXGIFactory1 = {770aae78-f26f-4dba-a829-253c83d1b387}
            iid_factory1 = GUID(
                0x770AAE78,
                0xF26F,
                0x4DBA,
                (ctypes.c_ubyte * 8)(0xA8, 0x29, 0x25, 0x3C, 0x83, 0xD1, 0xB3, 0x87),
            )
            dxgi = ctypes.windll.dxgi
            factory = ctypes.c_void_p()
            hr = dxgi.CreateDXGIFactory1(ctypes.byref(iid_factory1), ctypes.byref(factory))
            if hr == 0 and factory.value:
                vtable = ctypes.cast(
                    ctypes.cast(factory, ctypes.POINTER(ctypes.c_void_p))[0],
                    ctypes.POINTER(ctypes.c_void_p),
                )
                # IDXGIFactory1::EnumAdapters1 is vtable slot 12; IUnknown::Release is slot 2
                enum_adapters1 = ctypes.WINFUNCTYPE(
                    ctypes.c_long, ctypes.c_void_p, ctypes.c_uint, ctypes.POINTER(ctypes.c_void_p)
                )(vtable[12])
                release_fn = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(vtable[2])

                best_vram = -1
                best_name = ""
                idx = 0
                while True:
                    adapter = ctypes.c_void_p()
                    if enum_adapters1(factory, idx, ctypes.byref(adapter)) != 0 or not adapter.value:
                        break
                    a_vtable = ctypes.cast(
                        ctypes.cast(adapter, ctypes.POINTER(ctypes.c_void_p))[0],
                        ctypes.POINTER(ctypes.c_void_p),
                    )
                    # IDXGIAdapter1::GetDesc1 is vtable slot 10; Release is slot 2
                    get_desc1 = ctypes.WINFUNCTYPE(
                        ctypes.c_long, ctypes.c_void_p, ctypes.POINTER(DXGI_ADAPTER_DESC1)
                    )(a_vtable[10])
                    a_release = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(a_vtable[2])
                    desc = DXGI_ADAPTER_DESC1()
                    if get_desc1(adapter, ctypes.byref(desc)) == 0:
                        is_software = bool(desc.Flags & 2)  # DXGI_ADAPTER_FLAG_SOFTWARE
                        if not is_software and desc.DedicatedVideoMemory > best_vram:
                            best_vram = desc.DedicatedVideoMemory
                            best_id = idx
                            best_name = desc.Description.strip()
                    a_release(adapter)
                    idx += 1
                release_fn(factory)
                if best_name:
                    logger.info(
                        "Selected DirectML GPU adapter %d: %s (%.1f GB VRAM)",
                        best_id,
                        best_name,
                        best_vram / (1024**3),
                    )
        except Exception as exc:
            logger.debug("DXGI adapter enumeration skipped (%s); using device_id=0", exc)

    _BEST_DML_DEVICE_ID = best_id
    return best_id


def create_onnx_session(
    onnx_path: str,
    warmup_shape: Optional[Tuple[int, ...]] = None,
) -> Tuple[Any, Dict[str, str]]:
    """Create an ONNX Runtime InferenceSession with auto GPU selection + safe CPU fallback."""
    import onnxruntime as ort

    pref = detect_execution_provider()
    device = pref["device"]

    def _try_warmup(sess) -> None:
        if warmup_shape is None:
            return
        in_name = sess.get_inputs()[0].name
        out_names = [o.name for o in sess.get_outputs()]
        dummy = np.zeros(warmup_shape, dtype=np.float32)
        sess.run(out_names, {in_name: dummy})

    # 1. CUDA
    if device == "cuda":
        try:
            if hasattr(ort, "preload_dlls"):
                try:
                    ort.preload_dlls()
                except Exception:
                    pass
            opts = ort.SessionOptions()
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            sess = ort.InferenceSession(
                onnx_path,
                sess_options=opts,
                providers=["CUDAExecutionProvider", "CPUExecutionProvider"],
            )
            if "CUDAExecutionProvider" in sess.get_providers():
                _try_warmup(sess)
                return sess, {"device": "cuda", "provider": "CUDAExecutionProvider"}
        except Exception as exc:
            logger.warning("CUDAExecutionProvider failed for %s (%s); trying fallback", os.path.basename(onnx_path), exc)
            if "DmlExecutionProvider" in ort.get_available_providers():
                device = "dml"
            else:
                device = "cpu"

    # 2. DirectML (Windows NVIDIA / AMD / Intel GPU)
    if device == "dml":
        try:
            dml_id = _select_best_dml_device_id()
            opts = ort.SessionOptions()
            opts.enable_mem_pattern = False
            opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            sess = ort.InferenceSession(
                onnx_path,
                sess_options=opts,
                providers=[
                    ("DmlExecutionProvider", {"device_id": dml_id}),
                    "CPUExecutionProvider",
                ],
            )
            if "DmlExecutionProvider" in sess.get_providers():
                _try_warmup(sess)
                return sess, {"device": "dml", "provider": "DmlExecutionProvider"}
        except Exception as exc:
            logger.warning("DmlExecutionProvider failed for %s (%s); falling back to CPU", os.path.basename(onnx_path), exc)

    # 3. CoreML (macOS Apple Silicon)
    if device == "coreml":
        try:
            opts = ort.SessionOptions()
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            sess = ort.InferenceSession(
                onnx_path,
                sess_options=opts,
                providers=["CoreMLExecutionProvider", "CPUExecutionProvider"],
            )
            if "CoreMLExecutionProvider" in sess.get_providers():
                _try_warmup(sess)
                return sess, {"device": "coreml", "provider": "CoreMLExecutionProvider"}
        except Exception as exc:
            logger.warning("CoreMLExecutionProvider failed for %s (%s); falling back to CPU", os.path.basename(onnx_path), exc)

    # 4. Tuned CPU fallback
    sess = _make_cpu_session(onnx_path)
    _try_warmup(sess)
    return sess, {"device": "cpu", "provider": "CPUExecutionProvider"}


def _resolve_checkpoint(url_or_path: str) -> str:
    if os.path.exists(url_or_path):
        return url_or_path
    from rtmlib.tools.file import download_checkpoint

    return download_checkpoint(url_or_path)


# ── Detector & Batched Pose Runners ───────────────────────────────────────────


class YoloxDetector:
    """Fast YOLOX person detector backed by ONNX Runtime."""

    def __init__(self, model_url: str, input_size: Tuple[int, int] = (416, 416), score_thr: float = 0.3):
        self.input_size = input_size  # (h, w)
        self.score_thr = score_thr
        onnx_path = _resolve_checkpoint(model_url)
        self.session, self.device_info = create_onnx_session(
            onnx_path,
            warmup_shape=(1, 3, input_size[0], input_size[1]),
        )
        self.input_name = self.session.get_inputs()[0].name
        self.output_names = [o.name for o in self.session.get_outputs()]
        logger.info(
            "Loaded detector %s on %s (%s)",
            os.path.basename(onnx_path),
            self.device_info["device"],
            self.device_info["provider"],
        )

    def _preprocess(self, img: np.ndarray) -> Tuple[np.ndarray, float]:
        in_h, in_w = self.input_size
        h, w = img.shape[:2]
        if h == in_h and w == in_w:
            padded = img
            ratio = 1.0
        else:
            padded = np.full((in_h, in_w, 3), 114, dtype=np.uint8)
            ratio = min(in_h / h, in_w / w)
            rw, rh = int(w * ratio), int(h * ratio)
            resized = cv2.resize(img, (rw, rh), interpolation=cv2.INTER_LINEAR)
            padded[:rh, :rw] = resized

        blob = padded.transpose(2, 0, 1).astype(np.float32)
        return np.ascontiguousarray(blob[None, :, :, :]), ratio

    def __call__(self, img: np.ndarray) -> np.ndarray:
        blob, ratio = self._preprocess(img)
        outputs = self.session.run(self.output_names, {self.input_name: blob})[0]
        if outputs.ndim == 3 and outputs.shape[-1] == 5:
            boxes = outputs[0, :, :4].astype(np.float32) / ratio
            scores = outputs[0, :, 4]
            return boxes[scores > self.score_thr]
        return np.empty((0, 4), dtype=np.float32)


class BatchedRTMPose:
    """Batched 2D RTMPose SimCC runner backed by ONNX Runtime."""

    def __init__(self, model_url: str, input_size: Tuple[int, int] = (288, 384), layout: str = "halpe26"):
        self.input_size = input_size  # (w, h)
        self.layout = layout
        onnx_path = _resolve_checkpoint(model_url)

        # Probe batch dynamism before warmup
        # First create with batch=1 warmup or dynamic batch=8 if supported
        # Inspect input shape with a lightweight session creation
        self.session, self.device_info = create_onnx_session(onnx_path, warmup_shape=None)
        in_info = self.session.get_inputs()[0]
        self.input_name = in_info.name
        self.output_names = [o.name for o in self.session.get_outputs()]

        batch_dim = in_info.shape[0] if len(in_info.shape) > 0 else 1
        self.dynamic_batch = isinstance(batch_dim, str) or batch_dim is None
        is_gpu = self.device_info["device"] != "cpu"
        if self.dynamic_batch:
            self.batch_size = 8 if is_gpu else 4
        else:
            self.batch_size = 1

        # Warm up with the exact steady-state batch tensor shape so GPU shaders compile once
        w, h = self.input_size
        try:
            dummy = np.zeros((self.batch_size, 3, h, w), dtype=np.float32)
            self.session.run(self.output_names, {self.input_name: dummy})
        except Exception as exc:
            logger.warning(
                "Pose model warmup failed on %s (%s); falling back to CPU",
                self.device_info["provider"],
                exc,
            )
            self.session = _make_cpu_session(onnx_path)
            self.device_info = {"device": "cpu", "provider": "CPUExecutionProvider"}
            self.batch_size = 4 if self.dynamic_batch else 1
            dummy = np.zeros((self.batch_size, 3, h, w), dtype=np.float32)
            self.session.run(self.output_names, {self.input_name: dummy})

        logger.info(
            "Loaded pose model %s on %s (%s), batch_size=%d, layout=%s",
            os.path.basename(onnx_path),
            self.device_info["device"],
            self.device_info["provider"],
            self.batch_size,
            self.layout,
        )

    def _preprocess_one(self, img: np.ndarray, bbox: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
        center, scale = bbox_xyxy2cs(bbox, padding=1.25)
        warped, scale = top_down_affine(self.input_size, scale, center, img)
        norm = (warped.astype(np.float32) - _MEAN) / _STD
        chw = norm.transpose(2, 0, 1)
        return chw, center, scale

    def infer_batch(
        self,
        items: List[Tuple[np.ndarray, np.ndarray]],
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Run batched pose inference on a list of (frame_bgr, xyxy_bbox) pairs."""
        m = len(items)
        if m == 0:
            n_kpts = 23 if self.layout == "halpe26" else 133
            return np.empty((0, n_kpts, 2), dtype=np.float32), np.empty((0, n_kpts), dtype=np.float32)

        w, h = self.input_size
        crops = np.zeros((max(m, self.batch_size) if self.batch_size > 1 else m, 3, h, w), dtype=np.float32)
        centers = np.zeros((m, 2), dtype=np.float32)
        scales = np.zeros((m, 2), dtype=np.float32)

        for i, (img, bbox) in enumerate(items):
            chw, c, s = self._preprocess_one(img, bbox)
            crops[i] = chw
            centers[i] = c
            scales[i] = s

        if self.batch_size == 1 and m > 1:
            sx_list, sy_list = [], []
            for i in range(m):
                out = self.session.run(self.output_names, {self.input_name: crops[i : i + 1]})
                sx_list.append(out[0])
                sy_list.append(out[1])
            simcc_x = np.concatenate(sx_list, axis=0)
            simcc_y = np.concatenate(sy_list, axis=0)
        else:
            # Always feed constant batch_size on GPU (pads tail batch) to avoid DirectML shader recompile
            run_batch = crops[: self.batch_size] if m < self.batch_size else crops[:m]
            outputs = self.session.run(self.output_names, {self.input_name: run_batch})
            simcc_x = outputs[0][:m]
            simcc_y = outputs[1][:m]

        kpts, scores = decode_simcc_batch(simcc_x, simcc_y, centers, scales, self.input_size)
        if self.layout == "halpe26":
            kpts, scores = remap_halpe26_to_canonical23(kpts, scores)
        return kpts, scores


# ── Shared Detector Cache & Two-Pass PoseEngine ───────────────────────────────

_detector_cache: Dict[str, YoloxDetector] = {}
_detector_lock = threading.Lock()


def _get_shared_detector(det_url: str, input_size: Tuple[int, int]) -> YoloxDetector:
    with _detector_lock:
        if det_url not in _detector_cache:
            _detector_cache[det_url] = YoloxDetector(det_url, input_size=input_size)
        return _detector_cache[det_url]


class PoseEngine:
    """Two-pass global-tracking + batched-pose engine for a given model preset."""

    def __init__(self, preset: str = DEFAULT_PRESET):
        if preset not in PRESETS:
            raise ValueError(f"Unknown preset '{preset}'. Valid: {sorted(PRESETS)}")
        cfg = PRESETS[preset]
        self.preset = preset
        self.n_kpts: int = cfg["n_kpts"]
        self.layout: str = cfg["layout"]
        self.detector = _get_shared_detector(cfg["det_url"], cfg["det_input_size"])
        self.pose_model = BatchedRTMPose(
            cfg["pose_url"],
            input_size=cfg["pose_input_size"],
            layout=cfg["layout"],
        )
        self.device_info = self.pose_model.device_info

    def infer_video_stream(self, video_path: str) -> Generator[Dict[str, Any], None, None]:
        """Run two-pass tracking + batched pose inference, yielding progress & final result."""
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            cap.release()
            raise ValueError("Could not open video file")

        try:
            fps = float(cap.get(cv2.CAP_PROP_FPS))
            width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
            reported_total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
            if fps <= 0:
                fps = 30.0

            est_bytes = max(0, reported_total) * max(1, width) * max(1, height) * 3
            cache_in_ram = reported_total > 0 and est_bytes <= MAX_RAM_CACHE_BYTES
            stride = max(1, min(6, reported_total // 10)) if reported_total > 0 else 1

            start_time = time.perf_counter()
            last_emit = 0.0

            # ── Pass 1: Sparse Keyframe Detection & Global Track Selection (0% -> 15%) ──
            cached_frames: List[np.ndarray] = []
            keyframe_dets: List[Tuple[int, np.ndarray]] = []
            frame_idx = 0
            last_frame_img: Optional[np.ndarray] = None
            last_kf_detected = -1

            while cap.isOpened():
                ok, frame = cap.read()
                if not ok:
                    break
                if cache_in_ram:
                    cached_frames.append(frame)
                last_frame_img = frame

                if frame_idx % stride == 0:
                    boxes = self.detector(frame)
                    keyframe_dets.append((frame_idx, boxes))
                    last_kf_detected = frame_idx

                    now = time.perf_counter()
                    if now - last_emit >= SSE_THROTTLE_SECONDS:
                        last_emit = now
                        pct = (
                            min(15.0, round((frame_idx + 1) / max(1, reported_total) * 15.0, 1))
                            if reported_total > 0
                            else 5.0
                        )
                        elapsed = now - start_time
                        yield {
                            "type": "progress",
                            "phase": "tracking",
                            "frame": frame_idx,
                            "total": max(0, reported_total - 1),
                            "pct": pct,
                            "fps": round((frame_idx + 1) / max(1e-3, elapsed), 1),
                            "elapsed": round(elapsed, 1),
                            "eta": 0.0,
                        }

                frame_idx += 1

            total_frames = frame_idx
            # Also detect on the final frame if it wasn't a keyframe
            if total_frames > 0 and last_kf_detected != total_frames - 1 and last_frame_img is not None:
                boxes = self.detector(last_frame_img)
                keyframe_dets.append((total_frames - 1, boxes))

            cap.release()
            cap = None

            if total_frames == 0:
                yield {
                    "type": "result",
                    "fps": fps,
                    "frame_width": width,
                    "frame_height": height,
                    "total_frames": 0,
                    "n_kpts": self.n_kpts,
                    "preset": self.preset,
                    "device": self.device_info["device"],
                    "frames": [],
                }
                return

            primary_track = select_primary_track(keyframe_dets, width, height)
            if primary_track:
                bboxes = interpolate_track_bboxes(primary_track, total_frames, width, height, stride)
            else:
                # Fallback: full-frame bbox if detector found nobody
                full_box = np.array([0.0, 0.0, float(width), float(height)], dtype=np.float32)
                bboxes = [full_box] * total_frames

            # ── Pass 2: Batched Single-Athlete Pose Inference (15% -> 100%) ──
            frames_data: List[List[float]] = [[0.0] * (self.n_kpts * 3) for _ in range(total_frames)]
            batch_size = self.pose_model.batch_size
            pose_start = time.perf_counter()

            # Track last good pose for low-confidence fallback refinement
            last_good_idx = -10
            last_good_kpts: Optional[np.ndarray] = None
            last_good_scores: Optional[np.ndarray] = None
            prev_good_center: Optional[np.ndarray] = None
            last_good_vel = np.zeros(2, dtype=np.float32)

            def _pack_2d(kpts_1: np.ndarray, scores_1: np.ndarray) -> List[float]:
                flat: List[float] = []
                for (x, y), s in zip(kpts_1, scores_1):
                    flat.append(round(float(x), 2))
                    flat.append(round(float(y), 2))
                    flat.append(round(float(s), 4))
                return flat

            def _core_conf(scores_1: np.ndarray) -> float:
                if len(scores_1) >= 17:
                    return float(np.mean(scores_1[CORE_BODY_INDICES]))
                return float(np.mean(scores_1)) if len(scores_1) > 0 else 0.0

            def _process_batch(
                batch_indices: List[int],
                batch_items: List[Tuple[np.ndarray, np.ndarray]],
            ) -> None:
                nonlocal last_good_idx, last_good_kpts, last_good_scores, prev_good_center, last_good_vel
                if not batch_items:
                    return
                kpts_b, scores_b = self.pose_model.infer_batch(batch_items)
                for local_i, f_i in enumerate(batch_indices):
                    kp = kpts_b[local_i]
                    sc = scores_b[local_i]
                    conf = _core_conf(sc)

                    # Adaptive low-confidence fallback refinement
                    if conf < 0.35 and last_good_kpts is not None and last_good_scores is not None and (f_i - last_good_idx) <= 3:
                        ref_box = pose_to_bbox(last_good_kpts, last_good_scores)
                        if ref_box is not None:
                            dt = float(f_i - last_good_idx)
                            shifted = ref_box.copy()
                            shifted[0] += last_good_vel[0] * dt
                            shifted[2] += last_good_vel[0] * dt
                            shifted[1] += last_good_vel[1] * dt
                            shifted[3] += last_good_vel[1] * dt
                            shifted = _clamp_box(shifted, width, height)
                            r_kp, r_sc = self.pose_model.infer_batch([(batch_items[local_i][0], shifted)])
                            if _core_conf(r_sc[0]) > conf:
                                kp, sc = r_kp[0], r_sc[0]
                                conf = _core_conf(sc)

                    if conf >= 0.35:
                        valid = sc >= 0.35
                        if np.any(valid):
                            cur_center = np.mean(kp[valid], axis=0).astype(np.float32)
                            if prev_good_center is not None and f_i > last_good_idx:
                                last_good_vel = (cur_center - prev_good_center) / float(f_i - last_good_idx)
                            prev_good_center = cur_center
                        last_good_idx = f_i
                        last_good_kpts = kp
                        last_good_scores = sc

                    frames_data[f_i] = _pack_2d(kp, sc)

            batch_indices: List[int] = []
            batch_items: List[Tuple[np.ndarray, np.ndarray]] = []

            if cache_in_ram:
                frame_iter = enumerate(cached_frames)
            else:
                cap = cv2.VideoCapture(video_path)

                def _stream_frames():
                    idx = 0
                    while cap.isOpened() and idx < total_frames:
                        ok, frm = cap.read()
                        if not ok:
                            break
                        yield idx, frm
                        idx += 1

                frame_iter = _stream_frames()

            for f_idx, frame in frame_iter:
                bbox = bboxes[f_idx]
                if bbox is not None:
                    batch_indices.append(f_idx)
                    batch_items.append((frame, bbox))

                if len(batch_items) >= batch_size:
                    _process_batch(batch_indices, batch_items)
                    batch_indices.clear()
                    batch_items.clear()

                    now = time.perf_counter()
                    if now - last_emit >= SSE_THROTTLE_SECONDS:
                        last_emit = now
                        pose_elapsed = max(1e-3, now - pose_start)
                        done_frames = f_idx + 1
                        real_fps = done_frames / pose_elapsed
                        remaining = max(0, total_frames - done_frames)
                        eta = remaining / real_fps if real_fps > 0 else 0.0
                        pct = min(99.5, round(15.0 + (done_frames / total_frames) * 85.0, 1))
                        yield {
                            "type": "progress",
                            "phase": "pose",
                            "frame": f_idx,
                            "total": max(0, total_frames - 1),
                            "pct": pct,
                            "fps": round(real_fps, 1),
                            "elapsed": round(now - start_time, 1),
                            "eta": round(eta, 1),
                        }

            # Flush final partial batch
            if batch_items:
                _process_batch(batch_indices, batch_items)
                batch_indices.clear()
                batch_items.clear()

            now = time.perf_counter()
            total_elapsed = max(1e-3, now - start_time)
            yield {
                "type": "progress",
                "phase": "pose",
                "frame": total_frames - 1,
                "total": max(0, total_frames - 1),
                "pct": 100.0,
                "fps": round(total_frames / total_elapsed, 1),
                "elapsed": round(total_elapsed, 1),
                "eta": 0.0,
            }

            yield {
                "type": "result",
                "fps": fps,
                "frame_width": width,
                "frame_height": height,
                "total_frames": total_frames,
                "n_kpts": self.n_kpts,
                "preset": self.preset,
                "device": self.device_info["device"],
                "frames": frames_data,
            }
        finally:
            if cap is not None:
                cap.release()
