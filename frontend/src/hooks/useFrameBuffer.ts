import { useEffect, useState } from 'react';
import { parseFrameBundle, VideoFrameBuffer } from '@/lib/frameBuffer';

const BACKEND_URL =
  import.meta.env.VITE_POSE_BACKEND_URL ?? 'http://localhost:8000';

interface UseFrameBufferResult {
  frameBuffer: VideoFrameBuffer | null;
  loading: boolean;
}

/**
 * Fetches an OpenCV-decoded binary JPEG frame bundle from POST /video/frames
 * whenever a video is loaded and the local backend is reachable.
 *
 * Returns `frameBuffer = null` silently if the clip exceeds the backend frame
 * limit (HTTP 204) or if the backend is offline, allowing VideoLayer to fall
 * back seamlessly to HTML5 <video>.
 */
export function useFrameBuffer(
  videoSrc: string | undefined,
  filename: string | undefined,
  backendReachable: boolean,
): UseFrameBufferResult {
  const [frameBuffer, setFrameBuffer] = useState<VideoFrameBuffer | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!videoSrc || !backendReachable) {
      return;
    }

    const controller = new AbortController();
    let created: VideoFrameBuffer | null = null;
    let active = true;

    const run = async () => {
      setLoading(true);
      try {
        const blob = await fetch(videoSrc, { signal: controller.signal }).then(
          (r) => r.blob(),
        );
        if (controller.signal.aborted || !active) return;

        const form = new FormData();
        const safeName =
          filename && /\.[a-zA-Z0-9]+$/.test(filename)
            ? filename
            : `${filename || 'video'}.mp4`;
        form.append('file', blob, safeName);

        const res = await fetch(`${BACKEND_URL}/video/frames`, {
          method: 'POST',
          body: form,
          signal: controller.signal,
        });

        if (controller.signal.aborted || !active) return;
        if (res.status === 204 || !res.ok) {
          setFrameBuffer(null);
          return;
        }

        const buf = await res.arrayBuffer();
        if (controller.signal.aborted || !active) return;

        const parsed = parseFrameBundle(buf);
        const fb = new VideoFrameBuffer(parsed);
        created = fb;
        // Pre-warm initial frames in the background so playback & stepping are instant
        fb.prefetchAround(0, 0, 90);
        setFrameBuffer(fb);
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
        setFrameBuffer(null);
      } finally {
        if (active) setLoading(false);
      }
    };

    run();

    return () => {
      active = false;
      controller.abort();
      if (created) {
        created.dispose();
        created = null;
      }
      setFrameBuffer(null);
      setLoading(false);
    };
  }, [videoSrc, filename, backendReachable]);

  return { frameBuffer, loading };
}
