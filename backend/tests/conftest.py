"""Stub out heavy ML / video dependencies so tests run without GPU or ONNX model files."""

import sys
import types
import numpy as np


def _make_stub_module(name: str) -> types.ModuleType:
    mod = types.ModuleType(name)
    sys.modules[name] = mod
    return mod


# ── cv2 stub ──────────────────────────────────────────────────────────────────
cv2_mod = _make_stub_module("cv2")
cv2_mod.CAP_PROP_FPS = 5
cv2_mod.CAP_PROP_FRAME_WIDTH = 3
cv2_mod.CAP_PROP_FRAME_HEIGHT = 4
cv2_mod.CAP_PROP_FRAME_COUNT = 7
cv2_mod.INTER_LINEAR = 1
cv2_mod.INTER_AREA = 3
cv2_mod.IMWRITE_JPEG_QUALITY = 1


def _fake_resize(img, dsize, interpolation=1):
    w, h = int(dsize[0]), int(dsize[1])
    return np.zeros((h, w, 3), dtype=img.dtype)


def _fake_warp_affine(img, M, dsize, flags=1):
    w, h = int(dsize[0]), int(dsize[1])
    return np.zeros((h, w, 3), dtype=img.dtype)


def _fake_imencode(ext, img, params=None):
    # Minimal deterministic bytes mimicking a JPEG frame
    payload = np.frombuffer(b"\xff\xd8\xff\xd9", dtype=np.uint8)
    return True, payload


cv2_mod.resize = _fake_resize
cv2_mod.warpAffine = _fake_warp_affine
cv2_mod.imencode = _fake_imencode


class _FakeCap:
    """Minimal VideoCapture stub: yields 6 frames of 640x360 pixels."""

    def __init__(self, path: str):
        self._frames = 6
        self._idx = 0

    def isOpened(self):
        return True

    def get(self, prop):
        return {
            cv2_mod.CAP_PROP_FPS: 30.0,
            cv2_mod.CAP_PROP_FRAME_WIDTH: 640.0,
            cv2_mod.CAP_PROP_FRAME_HEIGHT: 360.0,
            cv2_mod.CAP_PROP_FRAME_COUNT: float(self._frames),
        }.get(prop, 0.0)

    def read(self):
        if self._idx < self._frames:
            self._idx += 1
            return True, np.zeros((360, 640, 3), dtype=np.uint8)
        return False, None

    def release(self):
        pass


cv2_mod.VideoCapture = _FakeCap

# ── onnxruntime stub ──────────────────────────────────────────────────────────
ort_mod = _make_stub_module("onnxruntime")


class _FakeGraphOpt:
    ORT_ENABLE_ALL = 99


class _FakeExecMode:
    ORT_SEQUENTIAL = 0


class _FakeSessionOptions:
    def __init__(self):
        self.graph_optimization_level = None
        self.execution_mode = None
        self.intra_op_num_threads = 1
        self.inter_op_num_threads = 1
        self.enable_mem_pattern = True


class _FakeIO:
    def __init__(self, name: str, shape):
        self.name = name
        self.shape = shape


class _FakeInferenceSession:
    def __init__(self, path_or_bytes: str, sess_options=None, providers=None):
        self._path = str(path_or_bytes)
        self._providers = ["CPUExecutionProvider"]
        if "yolox" in self._path:
            self._kind = "det"
            self._in = [_FakeIO("input", [1, 3, 416, 416])]
            self._out = [_FakeIO("dets", [1, 1, 5])]
        elif "rtmw" in self._path:
            self._kind = "pose133"
            self._in = [_FakeIO("input", ["batch", 3, 384, 288])]
            self._out = [_FakeIO("simcc_x", ["batch", 133, 576]), _FakeIO("simcc_y", ["batch", 133, 768])]
        else:
            self._kind = "pose26"
            self._in = [_FakeIO("input", ["batch", 3, 384, 288])]
            self._out = [_FakeIO("simcc_x", ["batch", 26, 576]), _FakeIO("simcc_y", ["batch", 26, 768])]

    def get_inputs(self):
        return self._in

    def get_outputs(self):
        return self._out

    def get_providers(self):
        return self._providers

    def run(self, output_names, inputs):
        arr = next(iter(inputs.values()))
        b = arr.shape[0]
        if self._kind == "det":
            dets = np.array([[[100.0, 50.0, 220.0, 300.0, 0.95]]], dtype=np.float32)
            return [dets]
        k = 133 if self._kind == "pose133" else 26
        wx = arr.shape[3] * 2
        wy = arr.shape[2] * 2
        sx = np.zeros((b, k, wx), dtype=np.float32)
        sy = np.zeros((b, k, wy), dtype=np.float32)
        sx[:, :, wx // 2] = 0.85
        sy[:, :, wy // 2] = 0.85
        return [sx, sy]


ort_mod.GraphOptimizationLevel = _FakeGraphOpt
ort_mod.ExecutionMode = _FakeExecMode
ort_mod.SessionOptions = _FakeSessionOptions
ort_mod.InferenceSession = _FakeInferenceSession
ort_mod.get_available_providers = lambda: ["CPUExecutionProvider"]

# ── rtmlib.tools.file stub ────────────────────────────────────────────────────
rtmlib_mod = _make_stub_module("rtmlib")
rtmlib_tools = _make_stub_module("rtmlib.tools")
rtmlib_file = _make_stub_module("rtmlib.tools.file")
rtmlib_file.download_checkpoint = lambda url: url
rtmlib_tools.file = rtmlib_file
rtmlib_mod.tools = rtmlib_tools
