import { useRef, useState, useCallback, useEffect } from 'react';

const BACKEND_URL =
  import.meta.env.VITE_POSE_BACKEND_URL ?? 'http://localhost:8000';

// 2D keypoint — pixel coords in inference frame
export interface Keypoint {
  x: number;
  y: number;
  score: number;
}

export type LandmarkerStatus = 'idle' | 'loading' | 'ready' | 'error';

export type PosePreset = 'fast' | 'accurate' | 'wholebody';

export interface BackendInfo {
  device: string;
  provider: string;
  defaultPreset: PosePreset;
  presets: PosePreset[];
}

export interface PoseProgress {
  frame: number;
  total: number;
  pct: number;
  fps: number;
  elapsed: number;
  eta: number;
  phase?: 'tracking' | 'pose';
}

interface UsePoseLandmarkerReturn {
  status: LandmarkerStatus;
  progress: PoseProgress | null;
  frameWidth: number;
  frameHeight: number;
  totalFrames: number;
  poseFps: number;
  backendReachable: boolean;
  backendInfo: BackendInfo | null;
  preset: PosePreset;
  setPreset: (p: PosePreset) => void;
  getKeypoints: (frame: number) => Keypoint[];
  analyseVideo: (
    videoSrc: string,
    filename?: string,
    presetOverride?: PosePreset,
  ) => Promise<void>;
  reset: () => void;
}

const VALID_PRESETS: PosePreset[] = ['fast', 'accurate', 'wholebody'];

function isPreset(v: unknown): v is PosePreset {
  return typeof v === 'string' && (VALID_PRESETS as string[]).includes(v);
}

export function formatDeviceBadge(info: BackendInfo | null): string | null {
  if (!info) return null;
  switch (info.device) {
    case 'cuda':
      return 'GPU · CUDA';
    case 'dml':
      return 'GPU · DirectML';
    case 'coreml':
      return 'GPU · CoreML';
    case 'cpu':
      return 'CPU';
    default:
      return info.device.toUpperCase();
  }
}

export function usePoseLandmarker(): UsePoseLandmarkerReturn {
  const [status, setStatus] = useState<LandmarkerStatus>('idle');
  const [progress, setProgress] = useState<PoseProgress | null>(null);
  const [backendReachable, setBackendReachable] = useState(false);
  const [backendInfo, setBackendInfo] = useState<BackendInfo | null>(null);
  const [preset, setPreset] = useState<PosePreset>('accurate');
  const [frameWidth, setFrameWidth] = useState(0);
  const [frameHeight, setFrameHeight] = useState(0);
  const [totalFrames, setTotalFrames] = useState(0);
  const [poseFps, setPoseFps] = useState(0);

  // Poll /health on mount until the backend wakes up (handles cold-start / hibernation).
  // Retries every 5 s indefinitely; stops as soon as a 200 is received.
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      while (!cancelled) {
        try {
          const r = await fetch(`${BACKEND_URL}/health`, { method: 'GET' });
          if (r.ok) {
            if (!cancelled) {
              setBackendReachable(true);
              try {
                const data = await r.json();
                if (data && typeof data === 'object') {
                  const defaultPreset = isPreset(data.default_preset)
                    ? data.default_preset
                    : 'accurate';
                  const presets = Array.isArray(data.presets)
                    ? data.presets.filter(isPreset)
                    : VALID_PRESETS;
                  setBackendInfo({
                    device:
                      typeof data.device === 'string' ? data.device : 'cpu',
                    provider:
                      typeof data.provider === 'string'
                        ? data.provider
                        : 'CPUExecutionProvider',
                    defaultPreset,
                    presets: presets.length > 0 ? presets : VALID_PRESETS,
                  });
                }
              } catch {
                // minimal /health response without JSON body
              }
            }
            return;
          }
        } catch {
          // not yet reachable — keep waiting
        }
        await new Promise((res) => setTimeout(res, 5000));
      }
    };
    poll();
    return () => {
      cancelled = true;
    };
  }, []);

  const map2dRef = useRef<Map<number, Keypoint[]>>(new Map());
  const abortControllerRef = useRef<AbortController | null>(null);

  const getKeypoints = useCallback((frame: number): Keypoint[] => {
    const clamped = Math.max(0, Math.min(frame, map2dRef.current.size - 1));
    return map2dRef.current.get(clamped) ?? [];
  }, []);

  const reset = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    map2dRef.current.clear();
    setStatus('idle');
    setProgress(null);
    setFrameWidth(0);
    setFrameHeight(0);
    setTotalFrames(0);
    setPoseFps(0);
  }, []);

  const analyseVideo = useCallback(
    async (
      videoSrc: string,
      filename?: string,
      presetOverride?: PosePreset,
    ) => {
      reset();
      const activePreset = presetOverride ?? preset;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setStatus('loading');
      try {
        const blob = await fetch(videoSrc, { signal: controller.signal }).then(
          (r) => r.blob(),
        );
        if (controller.signal.aborted) return;

        const form = new FormData();
        const safeName =
          filename && /\.[a-zA-Z0-9]+$/.test(filename)
            ? filename
            : `${filename || 'video'}.mp4`;
        form.append('file', blob, safeName);

        const url = `${BACKEND_URL}/infer/video?preset=${encodeURIComponent(activePreset)}`;
        const res = await fetch(url, {
          method: 'POST',
          body: form,
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (!res.body) throw new Error('No response body');

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          if (controller.signal.aborted) {
            await reader.cancel().catch(() => {});
            return;
          }
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const msg = JSON.parse(line.slice(6));
            if (controller.signal.aborted) return;

            if (msg.type === 'progress') {
              setProgress({
                frame: msg.frame,
                total: msg.total,
                pct: msg.pct,
                fps: msg.fps,
                elapsed: msg.elapsed,
                eta: msg.eta,
                phase:
                  msg.phase === 'tracking' || msg.phase === 'pose'
                    ? msg.phase
                    : undefined,
              });
            } else if (msg.type === 'result') {
              const nKpts = msg.n_kpts as number;
              const stride2d = nKpts * 3; // x,y,s per keypoint

              const new2d = new Map<number, Keypoint[]>();

              (msg.frames as number[][]).forEach((flat, i) => {
                const kps2d: Keypoint[] = [];
                for (let j = 0; j < stride2d; j += 3)
                  kps2d.push({
                    x: flat[j],
                    y: flat[j + 1],
                    score: flat[j + 2],
                  });
                new2d.set(i, kps2d);
              });

              map2dRef.current = new2d;
              setFrameWidth(msg.frame_width);
              setFrameHeight(msg.frame_height);
              setTotalFrames(msg.total_frames);
              setPoseFps(msg.fps);
              setProgress(null);
              setStatus('ready');
            }
          }
        }
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
        console.error('[RTMPose]', err);
        setStatus('error');
        setProgress(null);
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    },
    [reset, preset],
  );

  return {
    status,
    progress,
    frameWidth,
    frameHeight,
    totalFrames,
    poseFps,
    backendReachable,
    backendInfo,
    preset,
    setPreset,
    getKeypoints,
    analyseVideo,
    reset,
  };
}
