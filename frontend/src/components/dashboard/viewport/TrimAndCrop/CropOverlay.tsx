import { useEffect, useRef, useCallback } from 'react';
import type { CropRect } from './TrimCropPanel';
import {
  screenToVideoNorm,
  videoNormToScreen,
  type ViewportTransform,
} from '@/lib/viewportCoords';

interface Props {
  active: boolean;
  cropRect: CropRect | null;
  videoWidth: number;
  videoHeight: number;
  transform: ViewportTransform;
  flipH?: boolean;
  onCropChange: (rect: CropRect) => void;
  onCropComplete: (rect: CropRect) => void;
}

type HandleId =
  | 'tl'
  | 'tr'
  | 'bl'
  | 'br'
  | 'tm'
  | 'bm'
  | 'ml'
  | 'mr'
  | 'body'
  | 'none';

const HR = 7; // handle hit radius px
const HS = 8; // handle drawn size px

export const CropOverlay = ({
  active,
  cropRect,
  videoWidth,
  videoHeight,
  transform,
  flipH = false,
  onCropChange,
  onCropComplete,
}: Props) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragging = useRef<HandleId>('none');
  const dragStart = useRef<{ nx: number; ny: number; rect: CropRect } | null>(
    null,
  );
  const isNewDraw = useRef(false);
  const newDrawStart = useRef<{ x: number; y: number } | null>(null);

  // screen px (clientX, clientY) → normalised video coord 0-1
  const screenToNorm = useCallback(
    (clientX: number, clientY: number) => {
      const el = canvasRef.current;
      if (!el) return { x: 0, y: 0 };
      const rect = el.getBoundingClientRect();
      return screenToVideoNorm(
        clientX - rect.left,
        clientY - rect.top,
        rect.width,
        rect.height,
        videoWidth,
        videoHeight,
        transform,
        flipH,
      );
    },
    [transform, videoWidth, videoHeight, flipH],
  );

  // normalised video coord → canvas screen px
  const normToCanvas = useCallback(
    (nx: number, ny: number): { x: number; y: number } => {
      const el = canvasRef.current;
      if (!el) return { x: 0, y: 0 };
      return videoNormToScreen(
        { x: nx, y: ny },
        el.offsetWidth,
        el.offsetHeight,
        videoWidth,
        videoHeight,
        transform,
        flipH,
      );
    },
    [videoWidth, videoHeight, transform, flipH],
  );

  // ── Hit testing ─────────────────────────────────────────────────────────
  const hitHandle = useCallback(
    (sx: number, sy: number, rect: CropRect): HandleId => {
      // sx/sy relative to canvas top-left (already subtracted getBCR.left/top)
      const tl = normToCanvas(rect.x, rect.y);
      const br = normToCanvas(rect.x + rect.w, rect.y + rect.h);
      const minX = Math.min(tl.x, br.x);
      const maxX = Math.max(tl.x, br.x);
      const minY = Math.min(tl.y, br.y);
      const maxY = Math.max(tl.y, br.y);
      const mx = (tl.x + br.x) / 2,
        my = (tl.y + br.y) / 2;
      const near = (ax: number, ay: number) =>
        Math.hypot(sx - ax, sy - ay) < HR;
      if (near(tl.x, tl.y)) return 'tl';
      if (near(br.x, tl.y)) return 'tr';
      if (near(tl.x, br.y)) return 'bl';
      if (near(br.x, br.y)) return 'br';
      if (near(mx, tl.y)) return 'tm';
      if (near(mx, br.y)) return 'bm';
      if (near(tl.x, my)) return 'ml';
      if (near(br.x, my)) return 'mr';
      if (sx > minX && sx < maxX && sy > minY && sy < maxY) return 'body';
      return 'none';
    },
    [normToCanvas],
  );

  const cursorFor = (h: HandleId) => {
    if (h === 'tl' || h === 'br') return 'nwse-resize';
    if (h === 'tr' || h === 'bl') return 'nesw-resize';
    if (h === 'tm' || h === 'bm') return 'ns-resize';
    if (h === 'ml' || h === 'mr') return 'ew-resize';
    if (h === 'body') return 'move';
    return 'crosshair';
  };

  // ── Draw ────────────────────────────────────────────────────────────────
  const draw = useCallback(
    (rect: CropRect | null) => {
      const el = canvasRef.current;
      if (!el) return;
      const ctx = el.getContext('2d')!;
      // Always sync canvas buffer size to CSS size
      el.width = el.offsetWidth;
      el.height = el.offsetHeight;
      const w = el.width,
        h = el.height;
      ctx.clearRect(0, 0, w, h);
      if (!rect) return;

      const tl = normToCanvas(rect.x, rect.y);
      const br = normToCanvas(rect.x + rect.w, rect.y + rect.h);
      const x1 = Math.min(tl.x, br.x);
      const x2 = Math.max(tl.x, br.x);
      const y1 = Math.min(tl.y, br.y);
      const y2 = Math.max(tl.y, br.y);
      const rw = x2 - x1,
        rh = y2 - y1;
      const mx = (x1 + x2) / 2,
        my = (y1 + y2) / 2;

      // Darken outside
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(0, 0, w, y1); // top
      ctx.fillRect(0, y2, w, h - y2); // bottom
      ctx.fillRect(0, y1, x1, rh); // left
      ctx.fillRect(x2, y1, w - x2, rh); // right

      // Border
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x1, y1, rw, rh);

      // Rule of thirds
      ctx.strokeStyle = 'rgba(16,185,129,0.3)';
      ctx.lineWidth = 0.5;
      for (let i = 1; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(x1 + (rw * i) / 3, y1);
        ctx.lineTo(x1 + (rw * i) / 3, y2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x1, y1 + (rh * i) / 3);
        ctx.lineTo(x2, y1 + (rh * i) / 3);
        ctx.stroke();
      }

      // Handles
      ctx.fillStyle = '#10b981';
      const handles: [number, number][] = [
        [x1, y1],
        [x2, y1],
        [x1, y2],
        [x2, y2],
        [mx, y1],
        [mx, y2],
        [x1, my],
        [x2, my],
      ];
      for (const [hx, hy] of handles) {
        ctx.fillRect(hx - HS / 2, hy - HS / 2, HS, HS);
      }
    },
    [normToCanvas],
  );

  useEffect(() => {
    draw(active ? cropRect : null);
  }, [active, cropRect, draw]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => draw(active ? cropRect : null));
    ro.observe(el);
    return () => ro.disconnect();
  }, [active, cropRect, draw]);

  // ── Handle drag math (always clamped inside [0, 1] × [0, 1]) ────────────
  const applyHandle = (
    h: HandleId,
    orig: CropRect,
    dx: number,
    dy: number,
  ): CropRect => {
    const MIN_SZ = 0.01;
    const cl = (v: number, lo: number, hi: number) =>
      Math.max(lo, Math.min(hi, v));
    let left = orig.x;
    let top = orig.y;
    let right = orig.x + orig.w;
    let bottom = orig.y + orig.h;

    if (h === 'body') {
      left = cl(orig.x + dx, 0, 1 - orig.w);
      top = cl(orig.y + dy, 0, 1 - orig.h);
      return { x: left, y: top, w: orig.w, h: orig.h };
    }
    if (h === 'tl' || h === 'bl' || h === 'ml') {
      left = cl(orig.x + dx, 0, right - MIN_SZ);
    }
    if (h === 'tr' || h === 'br' || h === 'mr') {
      right = cl(orig.x + orig.w + dx, left + MIN_SZ, 1);
    }
    if (h === 'tl' || h === 'tr' || h === 'tm') {
      top = cl(orig.y + dy, 0, bottom - MIN_SZ);
    }
    if (h === 'bl' || h === 'br' || h === 'bm') {
      bottom = cl(orig.y + orig.h + dy, top + MIN_SZ, 1);
    }
    return { x: left, y: top, w: right - left, h: bottom - top };
  };

  // ── Pointer events ──────────────────────────────────────────────────────
  const localXY = useCallback((e: React.PointerEvent) => {
    const el = canvasRef.current!;
    const rect = el.getBoundingClientRect();
    return {
      lx: e.clientX - rect.left,
      ly: e.clientY - rect.top,
    };
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!active) return;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      const pt = screenToNorm(e.clientX, e.clientY);
      const { lx, ly } = localXY(e);

      if (cropRect) {
        const h = hitHandle(lx, ly, cropRect);
        if (h !== 'none') {
          dragging.current = h;
          dragStart.current = { nx: pt.x, ny: pt.y, rect: { ...cropRect } };
          isNewDraw.current = false;
          return;
        }
      }
      // Start fresh draw
      isNewDraw.current = true;
      newDrawStart.current = pt;
      dragging.current = 'br';
      dragStart.current = {
        nx: pt.x,
        ny: pt.y,
        rect: { x: pt.x, y: pt.y, w: 0, h: 0 },
      };
      onCropChange({ x: pt.x, y: pt.y, w: 0, h: 0 });
    },
    [active, cropRect, hitHandle, screenToNorm, localXY, onCropChange],
  );

  const buildRect = useCallback(
    (pt: { x: number; y: number }): CropRect => {
      if (isNewDraw.current && newDrawStart.current) {
        const s = newDrawStart.current;
        const x = Math.max(0, Math.min(s.x, pt.x));
        const y = Math.max(0, Math.min(s.y, pt.y));
        const x2 = Math.min(1, Math.max(s.x, pt.x));
        const y2 = Math.min(1, Math.max(s.y, pt.y));
        return { x, y, w: x2 - x, h: y2 - y };
      }
      if (!dragStart.current) return cropRect ?? { x: 0, y: 0, w: 1, h: 1 };
      const dx = pt.x - dragStart.current.nx;
      const dy = pt.y - dragStart.current.ny;
      return applyHandle(dragging.current, dragStart.current.rect, dx, dy);
    },
    [cropRect],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!active) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const { lx, ly } = localXY(e);

      if (dragging.current === 'none') {
        if (cropRect)
          canvas.style.cursor = cursorFor(hitHandle(lx, ly, cropRect));
        return;
      }

      const pt = screenToNorm(e.clientX, e.clientY);
      const r = buildRect(pt);
      onCropChange(r);
      draw(r);
    },
    [active, cropRect, hitHandle, screenToNorm, localXY, buildRect, onCropChange, draw],
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      if (!active || dragging.current === 'none') return;
      const pt = screenToNorm(e.clientX, e.clientY);
      const r = buildRect(pt);
      if (r.w > 0.005 && r.h > 0.005) onCropComplete(r);
      dragging.current = 'none';
      dragStart.current = null;
      isNewDraw.current = false;
    },
    [active, screenToNorm, buildRect, onCropComplete],
  );

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 w-full h-full"
      style={{ pointerEvents: active ? 'auto' : 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    />
  );
};
