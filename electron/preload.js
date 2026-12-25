'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  onFullscreenChange: (callback) => {
    const listener = (_event, isFullscreen) => callback(isFullscreen);
    ipcRenderer.on('fullscreen-change', listener);
    return () => ipcRenderer.removeListener('fullscreen-change', listener);
  },
  exitFullscreen: () => ipcRenderer.send('exit-fullscreen'),
});
