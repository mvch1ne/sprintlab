/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_POSE_BACKEND_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface ElectronAPI {
  onFullscreenChange: (cb: (isFullscreen: boolean) => void) => () => void;
  exitFullscreen: () => void;
}

interface Window {
  electronAPI?: ElectronAPI;
}
