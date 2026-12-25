# API Reference

The backend exposes three HTTP endpoints on `http://127.0.0.1:8000` by default.

---

## `GET /health`

Readiness probe returning server status, active hardware accelerator, and available pose presets.

**Response (`200 OK`)**

```json
{
  "status": "ok",
  "device": "dml",
  "provider": "DmlExecutionProvider",
  "default_preset": "accurate",
  "presets": ["fast", "accurate", "wholebody"]
}
```

The frontend polls `/health` every 5 seconds on mount until it receives `200 OK`, then displays the active accelerator badge (`GPU · DirectML`, `GPU · CUDA`, `GPU · CoreML`, or `CPU`).

---

## `POST /video/frames`

Decodes exact sequential frames `0..N-1` with OpenCV (matching the exact frame sequence used by `/infer/video`), JPEG-encodes them in parallel, and returns a compact binary `SLFB` v1 bundle for frame-exact frontend playback and scrubbing.

**Request**

```
Content-Type: multipart/form-data
Body: file=<video file>
```

**Responses**

- **`200 OK` (`application/octet-stream`)** — Binary `SLFB` v1 pack:
  - Header (28 bytes, little-endian `<4sIIIId`): `magic="SLFB"`, `version=1`, `total_frames`, `width`, `height`, `fps`
  - Length table (`4 × total_frames` bytes, `<I` per frame): byte length of each JPEG frame
  - Payload: concatenated JPEG bytes for frames `0..N-1`
- **`204 No Content`** — Clip exceeds `SPRINTLAB_MAX_BUFFER_FRAMES` (default `1200`); frontend falls back seamlessly to `<video>` + `requestVideoFrameCallback`.
- **`400` / `413`** — Disallowed extension, empty file, unreadable video, or file larger than `SPRINTLAB_MAX_UPLOAD_MB`.

---

## `POST /infer/video`

Runs two-pass single-athlete tracking and batched 2D pose estimation, streaming progress and final keypoints as Server-Sent Events.

**Query Parameters**

| Parameter | Default | Values |
| --- | --- | --- |
| `preset` | `accurate` | `fast`, `accurate`, `wholebody` |

**Request**

```
Content-Type: multipart/form-data
Body: file=<video file>
```

Allowed extensions: `.mp4`, `.mov`, `.avi`, `.mkv`, `.webm`, `.m4v`. Invalid preset, extension, empty file, or unreadable video returns HTTP `400`; uploads exceeding `SPRINTLAB_MAX_UPLOAD_MB` return HTTP `413`.

**Response (`text/event-stream`)**

Each SSE event is formatted as `data: <JSON>\n\n`.

### Progress event

Throttled to ~12 updates/sec (plus final 100%).

```json
{
  "type": "progress",
  "phase": "pose",
  "frame": 47,
  "total": 69,
  "pct": 72.1,
  "fps": 69.4,
  "elapsed": 0.7,
  "eta": 0.3
}
```

| Field | Type | Description |
| --- | --- | --- |
| `phase` | `string` | `"tracking"` (Pass 1, `0–15%`) or `"pose"` (Pass 2, `15–100%`) |
| `frame` | `int` | Zero-based index of the latest processed frame |
| `total` | `int` | Last frame index (`total_frames - 1`) |
| `pct` | `float` | Overall completion percentage (`0–100`) |
| `fps` | `float` | Current throughput (frames per second) |
| `elapsed` | `float` | Elapsed seconds |
| `eta` | `float` | Estimated seconds remaining |

### Result event

Emitted once after all frames complete.

```json
{
  "type": "result",
  "fps": 30.0,
  "frame_width": 1274,
  "frame_height": 304,
  "total_frames": 70,
  "n_kpts": 23,
  "preset": "accurate",
  "device": "dml",
  "frames": [[...], [...]]
}
```

### Frame data format (2D-only)

Each element of `frames` is a flat `float[]` of length **`n_kpts × 3`**:

```
[ x0, y0, s0,  x1, y1, s1,  ...  xN, yN, sN ]
```

- `x`, `y` — inference-frame pixel coordinates (rounded to 2 decimals)
- `s` — confidence score in `[0, 1]` (rounded to 4 decimals)
- `n_kpts` — `23` for `fast`/`accurate` (Halpe-26 body+feet remapped to canonical COCO indices `0–22`), `133` for `wholebody`

Frames where the athlete is off-screen return `[0.0] * (n_kpts * 3)`.
