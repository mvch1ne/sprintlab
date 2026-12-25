"""Tests for backend/server.py and backend/pose_engine.py (runs without GPU/models)."""

import io
import json
import numpy as np
import pytest
from httpx import ASGITransport, AsyncClient


@pytest.fixture(scope="module")
def app():
    from server import app as _app

    return _app


@pytest.fixture
async def client(app):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


# ── /health ───────────────────────────────────────────────────────────────────


async def test_health(client):
    r = await client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert "device" in body
    assert "provider" in body
    assert body["default_preset"] == "accurate"
    assert set(body["presets"]) == {"fast", "accurate", "wholebody"}


# ── /infer/video ──────────────────────────────────────────────────────────────


async def test_infer_video_default_preset_streams_progress_then_result(client):
    """Default 'accurate' preset yields progress events then a 23-kpt 2D-only result."""
    dummy_video = io.BytesIO(b"\x00" * 64)

    r = await client.post(
        "/infer/video",
        files={"file": ("test.mp4", dummy_video, "video/mp4")},
    )
    assert r.status_code == 200
    assert "text/event-stream" in r.headers["content-type"]

    events = [json.loads(l[6:]) for l in r.text.splitlines() if l.startswith("data: ")]
    progress_events = [e for e in events if e.get("type") == "progress"]
    result_events = [e for e in events if e.get("type") == "result"]

    assert len(progress_events) > 0
    assert len(result_events) == 1

    result = result_events[0]
    assert result["n_kpts"] == 23
    assert result["preset"] == "accurate"
    assert result["total_frames"] == 6
    assert len(result["frames"]) == 6
    for frame_data in result["frames"]:
        assert len(frame_data) == 23 * 3  # 2D-only wire format [x, y, s, ...]


async def test_infer_video_fast_and_wholebody_presets(client):
    """'fast' yields 23 kpts; 'wholebody' yields 133 kpts (both 2D-only)."""
    for preset, expected_kpts in [("fast", 23), ("wholebody", 133)]:
        r = await client.post(
            f"/infer/video?preset={preset}",
            files={"file": ("clip.mp4", io.BytesIO(b"\x00" * 64), "video/mp4")},
        )
        assert r.status_code == 200
        events = [json.loads(l[6:]) for l in r.text.splitlines() if l.startswith("data: ")]
        result = next(e for e in events if e.get("type") == "result")
        assert result["n_kpts"] == expected_kpts
        assert result["preset"] == preset
        for frame_data in result["frames"]:
            assert len(frame_data) == expected_kpts * 3


async def test_infer_video_rejects_invalid_preset(client):
    r = await client.post(
        "/infer/video?preset=nonexistent",
        files={"file": ("clip.mp4", io.BytesIO(b"\x00" * 64), "video/mp4")},
    )
    assert r.status_code == 400


async def test_infer_video_progress_fields(client):
    r = await client.post(
        "/infer/video",
        files={"file": ("test.mp4", io.BytesIO(b"\x00" * 64), "video/mp4")},
    )
    for line in r.text.splitlines():
        if line.startswith("data: "):
            event = json.loads(line[6:])
            if event.get("type") == "progress":
                for field in ("frame", "total", "pct", "fps", "elapsed", "eta", "phase"):
                    assert field in event, f"Missing field '{field}' in progress event"
                break


async def test_infer_video_zero_frames_returns_valid_result(client, monkeypatch):
    import cv2

    class _ZeroFrameCap:
        def __init__(self, _path):
            pass

        def isOpened(self):
            return True

        def get(self, _prop):
            return 0.0

        def read(self):
            return False, None

        def release(self):
            pass

    monkeypatch.setattr(cv2, "VideoCapture", _ZeroFrameCap)
    r = await client.post(
        "/infer/video",
        files={"file": ("empty_frames.mp4", io.BytesIO(b"\x00" * 32), "video/mp4")},
    )
    assert r.status_code == 200
    events = [json.loads(l[6:]) for l in r.text.splitlines() if l.startswith("data: ")]
    results = [e for e in events if e.get("type") == "result"]
    assert len(results) == 1
    assert results[0]["n_kpts"] == 23
    assert results[0]["frames"] == []


async def test_infer_video_unopened_video_returns_400(client, monkeypatch):
    import cv2

    class _BadCap:
        def __init__(self, _path):
            pass

        def isOpened(self):
            return False

        def release(self):
            pass

    monkeypatch.setattr(cv2, "VideoCapture", _BadCap)
    r = await client.post(
        "/infer/video",
        files={"file": ("corrupt.mp4", io.BytesIO(b"not a video"), "video/mp4")},
    )
    assert r.status_code == 400


async def test_infer_video_rejects_disallowed_extension(client):
    r = await client.post(
        "/infer/video",
        files={"file": ("malware.exe", io.BytesIO(b"MZ" * 16), "application/octet-stream")},
    )
    assert r.status_code == 400


async def test_infer_video_rejects_empty_upload(client):
    r = await client.post(
        "/infer/video",
        files={"file": ("empty.mp4", io.BytesIO(b""), "video/mp4")},
    )
    assert r.status_code == 400


# ── /video/frames ─────────────────────────────────────────────────────────────


async def test_video_frames_returns_valid_slfb_bundle(client):
    import struct

    r = await client.post(
        "/video/frames",
        files={"file": ("sprint.mp4", io.BytesIO(b"\x00" * 64), "video/mp4")},
    )
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/octet-stream"

    data = r.content
    magic, version, n_frames, width, height, fps = struct.unpack("<4sIIIId", data[:28])
    assert magic == b"SLFB"
    assert version == 1
    assert n_frames == 6
    assert width == 640
    assert height == 360
    assert fps == pytest.approx(30.0)

    lengths = struct.unpack(f"<{n_frames}I", data[28 : 28 + 4 * n_frames])
    assert len(lengths) == 6
    assert all(l == 4 for l in lengths)
    assert len(data) == 28 + 4 * n_frames + sum(lengths)


async def test_video_frames_returns_204_when_exceeding_limit(client, monkeypatch):
    monkeypatch.setenv("SPRINTLAB_MAX_BUFFER_FRAMES", "3")
    r = await client.post(
        "/video/frames",
        files={"file": ("long.mp4", io.BytesIO(b"\x00" * 64), "video/mp4")},
    )
    assert r.status_code == 204


async def test_video_frames_validation_errors(client, monkeypatch):
    # Disallowed extension
    r1 = await client.post(
        "/video/frames",
        files={"file": ("bad.exe", io.BytesIO(b"MZ" * 16), "application/octet-stream")},
    )
    assert r1.status_code == 400

    # Empty upload
    r2 = await client.post(
        "/video/frames",
        files={"file": ("empty.mp4", io.BytesIO(b""), "video/mp4")},
    )
    assert r2.status_code == 400

    # Unopened video
    import cv2

    class _BadCap:
        def __init__(self, _path):
            pass

        def isOpened(self):
            return False

        def release(self):
            pass

    monkeypatch.setattr(cv2, "VideoCapture", _BadCap)
    r3 = await client.post(
        "/video/frames",
        files={"file": ("corrupt.mp4", io.BytesIO(b"junk"), "video/mp4")},
    )
    assert r3.status_code == 400


# ── Pure pose_engine unit tests ───────────────────────────────────────────────


def test_remap_halpe26_to_canonical23():
    from pose_engine import remap_halpe26_to_canonical23

    kpts = np.arange(26 * 2, dtype=np.float32).reshape(1, 26, 2)
    scores = np.arange(26, dtype=np.float32).reshape(1, 26)
    c_kpts, c_scores = remap_halpe26_to_canonical23(kpts, scores)

    assert c_kpts.shape == (1, 23, 2)
    assert c_scores.shape == (1, 23)
    # Body 0..16 identical
    np.testing.assert_array_equal(c_scores[0, :17], np.arange(17, dtype=np.float32))
    # Feet remapped from Halpe-26 (20=L.BigToe, 22=L.SmallToe, 24=L.Heel, 21=R.BigToe, 23=R.SmallToe, 25=R.Heel)
    assert list(c_scores[0, 17:23]) == [20.0, 22.0, 24.0, 21.0, 23.0, 25.0]


def test_select_primary_track_picks_moving_sprinter_over_spectators():
    from pose_engine import select_primary_track

    # 10 stationary background spectators listed FIRST, 1 foreground sprinter moving LTR listed LAST
    spectators = [
        [200 + i * 60, 90, 220 + i * 60, 135]  # small ~900 px^2
        for i in range(10)
    ]
    keyframe_dets = []
    for kf in range(0, 65, 5):
        x = 40 + kf * 18  # sprinter moves across 1280px width
        sprinter = [x, 40, x + 100, 195]  # large ~15,500 px^2
        boxes = np.array(spectators + [sprinter], dtype=np.float32)
        keyframe_dets.append((kf, boxes))

    track = select_primary_track(keyframe_dets, frame_width=1280, frame_height=304)
    assert len(track) == len(keyframe_dets)
    # First and last centers should match the sprinter, not any spectator
    first_cx = 0.5 * (track[0][1][0] + track[0][1][2])
    last_cx = 0.5 * (track[-1][1][0] + track[-1][1][2])
    assert first_cx == pytest.approx(90.0, abs=1.0)
    assert last_cx == pytest.approx(40 + 60 * 18 + 50, abs=1.0)


def test_interpolate_track_bboxes_smooth_and_offscreen_none():
    from pose_engine import interpolate_track_bboxes

    track = [
        (10, np.array([100.0, 50.0, 200.0, 200.0], dtype=np.float32)),
        (15, np.array([200.0, 50.0, 300.0, 200.0], dtype=np.float32)),
    ]
    boxes = interpolate_track_bboxes(track, total_frames=30, frame_width=640, frame_height=360, stride=5)
    assert len(boxes) == 30
    # Far before track starts (> stride) -> None (off-screen)
    assert boxes[0] is None
    # Far after track ends (> stride) -> None (off-screen)
    assert boxes[29] is None
    # Midpoint frame 12 should interpolate smoothly around cx=190
    mid = boxes[12]
    assert mid is not None
    mid_cx = 0.5 * (mid[0] + mid[2])
    assert mid_cx == pytest.approx(190.0, abs=1.0)
