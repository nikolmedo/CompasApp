const { contextBridge, ipcRenderer } = require('electron')

// The renderer's only door to the main process: the app version, its own updates, and VST3 instruments named by
// class id. Paths, folders and the plugin host's commands stay in the main process.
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
  plugins: {
    list: () => ipcRenderer.invoke('plugins:list'),
    rescan: () => ipcRenderer.invoke('plugins:rescan'),
    chooseFolder: () => ipcRenderer.invoke('plugins:chooseFolder'),
    clearFolder: () => ipcRenderer.invoke('plugins:clearFolder'),
    open: (id, sampleRate, maxBlock, state) => ipcRenderer.invoke('plugins:open', id, sampleRate, maxBlock, state),
    state: (inst) => ipcRenderer.invoke('plugins:state', inst),
    close: (inst) => ipcRenderer.invoke('plugins:close', inst),
    editor: (inst) => ipcRenderer.invoke('plugins:editor', inst),
    onEvent: (listener) => {
      const handler = (_event, payload) => listener(payload)
      ipcRenderer.on('plugins:event', handler)
      return () => ipcRenderer.removeListener('plugins:event', handler)
    },
  },
})

// A plugin's audio stream arrives as a MessagePort, which cannot cross the context bridge as an argument: it is
// handed to the page with postMessage, tagged with the instance it belongs to.
ipcRenderer.on('plugins:port', (event, data) => {
  window.postMessage({ compasPluginPort: data.inst }, '*', event.ports)
})
