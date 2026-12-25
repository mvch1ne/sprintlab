// Singleton FFmpeg instance shared across the app.
//
// In Electron (packaged):
//   The frontend is served from a local HTTP server (not file://) so the page
//   gets a real origin. FFmpeg WASM files are in frontend/dist/ffmpeg/ and
//   loaded from the same origin via toBlobURL — no cross-origin issues.
//
// In the browser (web / dev mode):
//   Files are fetched from the unpkg CDN via toBlobURL (standard approach).
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';

let instance: FFmpeg | null = null;
let loadPromise: Promise<FFmpeg> | null = null;

const CDN = 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm';

function isElectron(): boolean {
  return typeof window !== 'undefined' && !!window.electronAPI;
}

async function resolveBaseUrl(): Promise<string> {
  if (isElectron()) {
    const localBase = `${window.location.origin}/ffmpeg`;
    try {
      const probe = await fetch(`${localBase}/ffmpeg-core.js`, { method: 'HEAD' });
      if (probe.ok) return localBase;
    } catch {
      // Fall back to CDN (e.g. Electron dev mode without local WASM copy)
    }
  }
  return CDN;
}

export async function getFFmpeg(): Promise<FFmpeg> {
  if (instance) return instance;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const ffmpeg = new FFmpeg();
    const base = await resolveBaseUrl();

    await ffmpeg.load({
      coreURL: await toBlobURL(`${base}/ffmpeg-core.js`, 'text/javascript'),
      wasmURL: await toBlobURL(`${base}/ffmpeg-core.wasm`, 'application/wasm'),
    });

    instance = ffmpeg;
    return ffmpeg;
  })().catch((err) => {
    loadPromise = null;
    throw err;
  });

  return loadPromise;
}
