const { contextBridge, ipcRenderer } = require('electron')

// The renderer's only door to the main process: the app version, its own updates, MIDI ports on Windows (named by
// id, every send checked by main), VST3 instruments named by class id, and the player's sound folder, whose sounds
// are named by id and whose files main checks before reading.
// The plugin host's commands, and every path the renderer could ask for, stay in the main process.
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
  midi: {
    available: () => ipcRenderer.invoke('midi:available'),
    connect: () => ipcRenderer.invoke('midi:connect'),
    release: () => ipcRenderer.invoke('midi:release'),
    send: (port, data, delayMs) => ipcRenderer.send('midi:send', port, data, delayMs),
    onEvent: (listener) => {
      const handler = (_event, payload) => listener(payload)
      ipcRenderer.on('midi:event', handler)
      return () => ipcRenderer.removeListener('midi:event', handler)
    },
  },
  sounds: {
    list: () => ipcRenderer.invoke('sounds:list'),
    rescan: () => ipcRenderer.invoke('sounds:rescan'),
    chooseFolder: () => ipcRenderer.invoke('sounds:chooseFolder'),
    clearFolder: () => ipcRenderer.invoke('sounds:clearFolder'),
    definition: (id) => ipcRenderer.invoke('sounds:definition', id),
    file: (id, relative) => ipcRenderer.invoke('sounds:file', id, relative),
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
