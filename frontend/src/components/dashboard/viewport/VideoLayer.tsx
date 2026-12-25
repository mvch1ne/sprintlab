import { useEffect, useRef, useCallback } from 'react';
import type { Keypoint } from './PoseEngine/usePoseLandmarker';

interface VideoLayerProps {
  src: string;
  fps: number;
  totalFrames: number;
  currentFrame: number;
  playbackRate: number;
  isPlaying: boolean;
  skeletonOnly: boolean;
  onFrameChange: (frame: number) => void;
  onRenderedFrame?: (frame: number) => void;
  onEnded: () => void;
  onReady: (videoEl: HTMLVideoElement) => void;
  // Optional: if provided, called each rAF / seeked tick with the exact
  // rendered frame's keypoints so PoseOverlay stays locked to the video frame.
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

  const fpsRef = useRef(fps);
  const totalFramesRef = useRef(totalFrames);
  const isPlayingRef = useRef(isPlaying);
  const playbackRateRef = useRef(playbackRate);
  const currentFrameRef = useRef(currentFrame);
  const skeletonOnlyRef = useRef(skeletonOnly);
  const getKeypointsRef = useRef(getKeypoints);
  const onKeypointsRef = useRef(onKeypoints);
  const onRenderedFrameRef = useRef(onRenderedFrame);

  // Seek-coalescing state: prevents rapid key-repeat / scrubbing from aborting
  // in-flight browser decodes and keeps video + overlay strictly frame-locked.
  const isSeekingRef = useRef(false);
  const activeSeekFrameRef = useRef(0);
  const pendingSeekFrameRef = useRef<number | null>(null);
  const renderedFrameRef = useRef(0);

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
    getKeypointsRef.current = getKeypoints;
  }, [getKeypoints]);
  useEffect(() => {
    onKeypointsRef.current = onKeypoints;
  }, [onKeypoints]);
  useEffect(() => {
    onRenderedFrameRef.current = onRenderedFrame;
  }, [onRenderedFrame]);

  // ── Draw video frame to canvas (skipped in skeleton-only mode) ───────────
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

  // ── Synchronously paint video + overlay for the exact decoded frame ──────
  const commitFrame = useCallback(
    (frame: number) => {
      draw();
      emitKeypoints(frame);
      renderedFrameRef.current = frame;
      onRenderedFrameRef.current?.(frame);
    },
    [draw, emitKeypoints],
  );

  // ── Coalesced paused seek (never cancels an in-flight decode) ────────────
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

      // Deadlock guard: if the browser clamped / resolved synchronously and
      // did not enter a seeking state, commit immediately instead of waiting
      // for a `seeked` event that will never fire.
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
      if (canvas) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctxRef.current = canvas.getContext('2d');
      }
      onReady(video);
      const initial = pendingSeekFrameRef.current ?? 0;
      pendingSeekFrameRef.current = null;
      startSeek(initial);
    };

    const onSeeked = () => {
      isSeekingRef.current = false;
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

  // ── Redraw when skeletonOnly toggles (no seek needed) ────────────────────
  useEffect(() => {
    draw();
  }, [skeletonOnly, draw]);

  // ── Sync playbackRate ─────────────────────────────────────────────────────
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
    startSeek(currentFrame);
  }, [currentFrame, isPlaying, fps, startSeek]);

  // ── Playback loop ─────────────────────────────────────────────────────────
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    isSeekingRef.current = false;
    pendingSeekFrameRef.current = null;

    if (!isPlaying) {
      video.pause();
      return;
    }

    const tick = () => {
      if (!isPlayingRef.current) return;

      const maxFrame = Math.max(0, totalFramesRef.current - 1);
      const raw = Math.floor(video.currentTime * fpsRef.current + 1e-4);
      const frame = Math.max(0, Math.min(raw, maxFrame));

      if (frame !== currentFrameRef.current) {
        currentFrameRef.current = frame;
        commitFrame(frame);
        onFrameChange(frame);
      }

      if (video.ended || frame >= maxFrame) {
        currentFrameRef.current = maxFrame;
        commitFrame(maxFrame);
        onFrameChange(maxFrame);
        onEnded();
        return;
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    const startPlayback = () => {
      if (!isPlayingRef.current) return;
      video.playbackRate = playbackRateRef.current;
      video.play().catch((err) => {
        console.warn('[VideoLayer] play failed:', err);
      });
      rafRef.current = requestAnimationFrame(tick);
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
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      video.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying]);

  return (
    <>
      <video
        ref={videoRef}
        className="hidden"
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
