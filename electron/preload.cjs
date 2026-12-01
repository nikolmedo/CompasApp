const { contextBridge, ipcRenderer } = require('electron')

// The renderer's only door to the main process: the app version and its own updates, nothing else.
contextBridge.exposeInMainWorld('compas', {
  appInfo: () => ipcRenderer.invoke('updates:info'),
  latestRelease: () => ipcRenderer.invoke('updates:latest'),
  checkUpdates: () => ipcRenderer.invoke('updates:check'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  onUpdateEvent: (listener) => {
    const handler = (_event, payload) => listener(payload)
    ipcRenderer.on('updates:event', handler)
    return () => ipcRenderer.removeListener('updates:event', handler)
  },
})
