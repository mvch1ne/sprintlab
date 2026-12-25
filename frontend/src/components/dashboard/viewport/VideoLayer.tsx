import { useEffect, useRef, useCallback } from 'react';
import type { Keypoint } from './PoseEngine/usePoseLandmarker';
import type { VideoFrameBuffer } from '@/lib/frameBuffer';

interface VideoLayerProps {
  src: string;
  fps: number;
  totalFrames: number;
  currentFrame: number;
  playbackRate: number;
  isPlaying: boolean;
  skeletonOnly: boolean;
  frameBuffer?: VideoFrameBuffer | null;
  onFrameChange: (frame: number) => void;
  onRenderedFrame?: (frame: number) => void;
  onEnded: () => void;
  onReady: (videoEl: HTMLVideoElement) => void;
  // Optional: if provided, called synchronously alongside canvas paint so
  // PoseOverlay stays strictly locked to the rendered video frame.
  getKeypoints?: (frame: number) => Keypoint[];
  onKeypoints?: (kp: Keypoint[]) => void;
}

export const VideoLayer = ({
  src,
  fps,
  totalFrames,
  currentFrame,
  playbackRate,
  isPlaying,
  skeletonOnly,
  frameBuffer = null,
  onFrameChange,
  onRenderedFrame,
  onEnded,
  onReady,
  getKeypoints,
  onKeypoints,
}: VideoLayerProps) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const rafRef = useRef<number | null>(null);
  const rvfcRef = useRef<number | null>(null);

  const fpsRef = useRef(fps);
  const totalFramesRef = useRef(totalFrames);
  const isPlayingRef = useRef(isPlaying);
  const playbackRateRef = useRef(playbackRate);
  const currentFrameRef = useRef(currentFrame);
  const skeletonOnlyRef = useRef(skeletonOnly);
  const frameBufferRef = useRef<VideoFrameBuffer | null>(frameBuffer);
  const getKeypointsRef = useRef(getKeypoints);
  const onKeypointsRef = useRef(onKeypoints);
  const onRenderedFrameRef = useRef(onRenderedFrame);

  // Seek-coalescing state (used in <video> fallback mode)
  const isSeekingRef = useRef(false);
  const activeSeekFrameRef = useRef(0);
  const pendingSeekFrameRef = useRef<number | null>(null);
  const renderedFrameRef = useRef(0);
  // Monotonic token to drop stale async ImageBitmap decodes
  const drawTokenRef = useRef(0);

  useEffect(() => {
    fpsRef.current = fps;
  }, [fps]);
  useEffect(() => {
    totalFramesRef.current = totalFrames;
  }, [totalFrames]);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);
  useEffect(() => {
    playbackRateRef.current = playbackRate;
  }, [playbackRate]);
  useEffect(() => {
    skeletonOnlyRef.current = skeletonOnly;
  }, [skeletonOnly]);
  useEffect(() => {
    frameBufferRef.current = frameBuffer;
  }, [frameBuffer]);
  useEffect(() => {
    getKeypointsRef.current = getKeypoints;
  }, [getKeypoints]);
  useEffect(() => {
    onKeypointsRef.current = onKeypoints;
  }, [onKeypoints]);
  useEffect(() => {
    onRenderedFrameRef.current = onRenderedFrame;
  }, [onRenderedFrame]);

  // ── Draw video element frame to canvas (fallback mode) ───────────────────
  const draw = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    if (!video || !canvas || !ctx) return;
    if (skeletonOnlyRef.current) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    } else {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }
  }, []);

  // ── Emit keypoints for a specific decoded frame ──────────────────────────
  const emitKeypoints = useCallback((frame: number) => {
    const gk = getKeypointsRef.current;
    const ok = onKeypointsRef.current;
    if (gk && ok) ok(gk(frame));
  }, []);

  // ── Synchronously paint <video> + overlay for the exact decoded frame ────
  const commitFrame = useCallback(
    (frame: number) => {
      draw();
      emitKeypoints(frame);
      renderedFrameRef.current = frame;
      onRenderedFrameRef.current?.(frame);
    },
    [draw, emitKeypoints],
  );

  // ── Frame-exact ImageBitmap render (primary mode when frameBuffer ready) ─
  const renderBufferedFrame = useCallback(
    (frame: number) => {
      const fb = frameBufferRef.current;
      const canvas = canvasRef.current;
      if (!fb || !canvas || fb.totalFrames === 0) return;

      if (canvas.width !== fb.width || canvas.height !== fb.height) {
        canvas.width = fb.width;
        canvas.height = fb.height;
        ctxRef.current = canvas.getContext('2d');
      } else if (!ctxRef.current) {
        ctxRef.current = canvas.getContext('2d');
      }
      const ctx = ctxRef.current;
      if (!ctx) return;

      const clamped = Math.max(0, Math.min(frame, fb.totalFrames - 1));
      const token = ++drawTokenRef.current;

      const paintBitmap = (bm: ImageBitmap) => {
        const c = canvasRef.current;
        const context = ctxRef.current;
        if (!c || !context) return;
        if (skeletonOnlyRef.current) {
          context.clearRect(0, 0, c.width, c.height);
        } else {
          context.drawImage(bm, 0, 0, c.width, c.height);
        }
        emitKeypoints(clamped);
        renderedFrameRef.current = clamped;
        onRenderedFrameRef.current?.(clamped);
      };

      const syncBm = fb.getBitmapSync(clamped);
      if (syncBm) {
        paintBitmap(syncBm);
        return;
      }

      fb.getBitmap(clamped).then((bm) => {
        if (!bm) return;
        if (token !== drawTokenRef.current || frameBufferRef.current !== fb) {
          return;
        }
        paintBitmap(bm);
      });
    },
    [emitKeypoints],
  );

  // ── Coalesced paused seek (<video> fallback mode only) ───────────────────
  const startSeek = useCallback(
    (frame: number) => {
      const video = videoRef.current;
      const f = fpsRef.current;
      if (!video || !f) return;

      const maxFrame = Math.max(0, totalFramesRef.current - 1);
      const clamped = Math.max(0, Math.min(frame, maxFrame));

      if (video.readyState < 1 || isSeekingRef.current) {
        pendingSeekFrameRef.current = clamped;
        return;
      }

      const rawTarget = (clamped + 0.5) / f;
      const target =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.min(rawTarget, Math.max(0, video.duration - 1e-3))
          : rawTarget;

      if (Math.abs(video.currentTime - target) <= 1e-4) {
        activeSeekFrameRef.current = clamped;
        commitFrame(clamped);
        return;
      }

      isSeekingRef.current = true;
      activeSeekFrameRef.current = clamped;
      pendingSeekFrameRef.current = null;
      video.currentTime = target;

      if (!video.seeking) {
        isSeekingRef.current = false;
        commitFrame(clamped);
      }
    },
    [commitFrame],
  );

  // ── Load new src ──────────────────────────────────────────────────────────
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    isSeekingRef.current = false;
    pendingSeekFrameRef.current = null;
    activeSeekFrameRef.current = 0;
    renderedFrameRef.current = 0;

    video.pause();
    video.src = src;
    video.muted = true;
    video.preload = 'auto';
    video.load();

    const onMeta = () => {
      const canvas = canvasRef.current;
      if (canvas && !frameBufferRef.current) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctxRef.current = canvas.getContext('2d');
      }
      onReady(video);
      if (!frameBufferRef.current) {
        const initial = pendingSeekFrameRef.current ?? 0;
        pendingSeekFrameRef.current = null;
        startSeek(initial);
      }
    };

    const onSeeked = () => {
      isSeekingRef.current = false;
      if (frameBufferRef.current) return;

      const maxFrame = Math.max(0, totalFramesRef.current - 1);
      const decodedFrame = isPlayingRef.current
        ? Math.max(
            0,
            Math.min(
              Math.floor(video.currentTime * fpsRef.current + 1e-4),
              maxFrame,
            ),
          )
        : activeSeekFrameRef.current;

      commitFrame(decodedFrame);

      const next = pendingSeekFrameRef.current;
      if (!isPlayingRef.current && next !== null) {
        pendingSeekFrameRef.current = null;
        if (next !== decodedFrame) {
          startSeek(next);
        }
      }
    };

    video.addEventListener('loadedmetadata', onMeta, { once: true });
    video.addEventListener('seeked', onSeeked);
    return () => {
      video.removeEventListener('loadedmetadata', onMeta);
      video.removeEventListener('seeked', onSeeked);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  // ── When frameBuffer becomes available, paint current frame immediately ──
  useEffect(() => {
    if (!frameBuffer) return;
    const video = videoRef.current;
    if (video) video.pause();
    if (!isPlayingRef.current) {
      renderBufferedFrame(currentFrameRef.current);
    }
  }, [frameBuffer, renderBufferedFrame]);

  // ── Redraw when skeletonOnly toggles (no seek needed) ────────────────────
  useEffect(() => {
    if (frameBufferRef.current) {
      renderBufferedFrame(renderedFrameRef.current);
    } else {
      draw();
    }
  }, [skeletonOnly, draw, renderBufferedFrame]);

  // ── Sync playbackRate (fallback mode) ────────────────────────────────────
  useEffect(() => {
    const video = videoRef.current;
    if (video) video.playbackRate = playbackRate;
  }, [playbackRate]);

  // ── Always keep currentFrameRef in sync ──────────────────────────────────
  useEffect(() => {
    currentFrameRef.current = currentFrame;
  }, [currentFrame]);

  // ── Seek on scrub/step (paused only) ─────────────────────────────────────
  useEffect(() => {
    if (isPlaying) return;
    if (frameBuffer) {
      renderBufferedFrame(currentFrame);
    } else {
      startSeek(currentFrame);
    }
  }, [currentFrame, isPlaying, fps, frameBuffer, startSeek, renderBufferedFrame]);

  // ── Playback loop ─────────────────────────────────────────────────────────
  useEffect(() => {
    const video = videoRef.current;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (rvfcRef.current !== null && typeof video?.cancelVideoFrameCallback === 'function') {
      video.cancelVideoFrameCallback(rvfcRef.current);
      rvfcRef.current = null;
    }

    isSeekingRef.current = false;
    pendingSeekFrameRef.current = null;

    if (!isPlaying) {
      video?.pause();
      return;
    }

    // ── Mode 1: Frame-exact ImageBitmap playback (vsync-locked, zero clock drift) ──
    if (frameBuffer) {
      video?.pause();
      let anchorNow: number | null = null;
      let anchorFrame = currentFrameRef.current;
      let lastRate = playbackRateRef.current;
      let currentPos = anchorFrame;

      frameBuffer.prefetchAround(anchorFrame, 8, 60);
      renderBufferedFrame(anchorFrame);

      const tickBuffered = (now: number) => {
        if (!isPlayingRef.current) return;
        const rate = playbackRateRef.current;
        if (anchorNow === null) {
          anchorNow = now;
        } else if (rate !== lastRate) {
          // Re-anchor smoothly when user switches speed mid-playback
          anchorFrame = currentPos;
          anchorNow = now;
          lastRate = rate;
        }

        const elapsed = Math.max(0, (now - anchorNow) / 1000);
        const maxFrame = Math.max(0, totalFramesRef.current - 1);
        const effectiveFps = fpsRef.current * lastRate;
        currentPos = anchorFrame + elapsed * effectiveFps;
        // Quarter-frame / ~4ms vsync phase lead eliminates 3:1 pulsing stutter
        // when video FPS divides monitor refresh rate (e.g. 30fps on 60/120Hz).
        const lead = Math.min(0.25, 0.004 * effectiveFps);
        const frame = Math.max(0, Math.min(Math.floor(currentPos + lead), maxFrame));

        if (frame !== currentFrameRef.current) {
          currentFrameRef.current = frame;
          frameBuffer.prefetchAround(frame, 8, 60);
          renderBufferedFrame(frame);
          onFrameChange(frame);
        }

        if (frame >= maxFrame) {
          currentFrameRef.current = maxFrame;
          renderBufferedFrame(maxFrame);
          onFrameChange(maxFrame);
          onEnded();
          return;
        }

        rafRef.current = requestAnimationFrame(tickBuffered);
      };

      rafRef.current = requestAnimationFrame(tickBuffered);
      return () => {
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
      };
    }

    // ── Mode 2: <video> fallback playback (uses rVFC metadata.mediaTime) ────
    if (!video) return;

    const handleFrameTime = (mediaTime: number, alwaysPaint = false): boolean => {
      if (!isPlayingRef.current) return false;
      const maxFrame = Math.max(0, totalFramesRef.current - 1);
      const raw = Math.floor(mediaTime * fpsRef.current + 1e-4);
      const frame = Math.max(0, Math.min(raw, maxFrame));

      if (frame !== currentFrameRef.current) {
        currentFrameRef.current = frame;
        commitFrame(frame);
        onFrameChange(frame);
      } else if (alwaysPaint) {
        draw();
      }

      if (video.ended || frame >= maxFrame) {
        currentFrameRef.current = maxFrame;
        commitFrame(maxFrame);
        onFrameChange(maxFrame);
        onEnded();
        return false;
      }
      return true;
    };

    const scheduleVideoTick = () => {
      if (typeof video.requestVideoFrameCallback === 'function') {
        const onVFC = (_now: number, metadata: { mediaTime: number }) => {
          rvfcRef.current = null;
          if (handleFrameTime(metadata.mediaTime, true)) {
            rvfcRef.current = video.requestVideoFrameCallback!(onVFC);
          }
        };
        rvfcRef.current = video.requestVideoFrameCallback(onVFC);
      } else {
        const tick = () => {
          rafRef.current = null;
          if (handleFrameTime(video.currentTime, false)) {
            rafRef.current = requestAnimationFrame(tick);
          }
        };
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    const startPlayback = () => {
      if (!isPlayingRef.current) return;
      video.playbackRate = playbackRateRef.current;
      video.play().catch((err) => {
        console.warn('[VideoLayer] play failed:', err);
      });
      scheduleVideoTick();
    };

    const targetTime = currentFrameRef.current / fpsRef.current;
    let onPlaySeeked: (() => void) | null = null;
    if (Math.abs(video.currentTime - targetTime) < 1e-3) {
      startPlayback();
    } else {
      onPlaySeeked = () => {
        onPlaySeeked = null;
        startPlayback();
      };
      video.addEventListener('seeked', onPlaySeeked, { once: true });
      video.currentTime = targetTime;
    }

    return () => {
      if (onPlaySeeked) video.removeEventListener('seeked', onPlaySeeked);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (rvfcRef.current !== null && typeof video.cancelVideoFrameCallback === 'function') {
        video.cancelVideoFrameCallback(rvfcRef.current);
        rvfcRef.current = null;
      }
      video.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, frameBuffer]);

  return (
    <>
      <video
        ref={videoRef}
        className="absolute w-px h-px opacity-0 pointer-events-none"
        playsInline
        muted
        preload="auto"
      />
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full object-contain"
      />
    </>
  );
};
