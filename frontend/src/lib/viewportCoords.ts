// ─── Shared Viewport Coordinate Utilities ────────────────────────────────────
// Pure, framework-free helpers matching CSS `object-fit: contain` + viewport
// CSS transform: `translate(x, y) scale(scale) [scaleX(-1)]` around center.

export interface ViewportTransform {
  scale: number;
  x: number;
  y: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Pixel rect of the video frame inside a container of size (cw, ch),
 * matching CSS `object-fit: contain`.
 */
export function containRect(
  cw: number,
  ch: number,
  vw: number,
  vh: number,
): Rect {
  if (!vw || !vh || !cw || !ch) {
    return { left: 0, top: 0, width: cw, height: ch };
  }
  const scale = Math.min(cw / vw, ch / vh);
  const width = vw * scale;
  const height = vh * scale;
  return {
    left: (cw - width) / 2,
    top: (ch - height) / 2,
    width,
    height,
  };
}

/**
 * Convert a normalised video-space point (0–1 within the video frame) to
 * screen-canvas pixel coordinates, applying contain letterboxing, optional
 * horizontal flip around container center, scale, and translation.
 */
export function videoNormToScreen(
  pt: Point2D,
  cw: number,
  ch: number,
  vw: number,
  vh: number,
  transform: ViewportTransform,
  flipH = false,
): Point2D {
  const c = containRect(cw, ch, vw, vh);
  const lx = c.left + pt.x * c.width;
  const ly = c.top + pt.y * c.height;
  const fx = flipH ? cw - lx : lx;
  const cx = cw / 2;
  const cy = ch / 2;
  return {
    x: (fx - cx) * transform.scale + cx + transform.x,
    y: (ly - cy) * transform.scale + cy + transform.y,
  };
}

/**
 * Inverse of `videoNormToScreen`: convert screen-canvas pixel coordinates
 * (relative to canvas top-left) to normalised video-space coordinates (0–1).
 */
export function screenToVideoNorm(
  sx: number,
  sy: number,
  cw: number,
  ch: number,
  vw: number,
  vh: number,
  transform: ViewportTransform,
  flipH = false,
  clamp = true,
): Point2D {
  const cx = cw / 2;
  const cy = ch / 2;
  const ux = (sx - cx - transform.x) / transform.scale + cx;
  const uy = (sy - cy - transform.y) / transform.scale + cy;
  const lx = flipH ? cw - ux : ux;
  const ly = uy;
  const c = containRect(cw, ch, vw, vh);
  const nx = c.width > 0 ? (lx - c.left) / c.width : 0;
  const ny = c.height > 0 ? (ly - c.top) / c.height : 0;
  if (clamp) {
    return {
      x: Math.max(0, Math.min(1, nx)),
      y: Math.max(0, Math.min(1, ny)),
    };
  }
  return { x: nx, y: ny };
}
