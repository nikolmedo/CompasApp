const { contextBridge, ipcRenderer } = require('electron')

// The renderer's only door to the main process: app version and the latest release, nothing else.
contextBridge.exposeInMainWorld('compas', {
  appInfo: () => ipcRenderer.invoke('updates:info'),
  latestRelease: () => ipcRenderer.invoke('updates:latest'),
})
