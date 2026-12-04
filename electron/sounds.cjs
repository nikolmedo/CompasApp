// The player's sound folder for the renderer: the folder is chosen with a dialog here and kept in
// userData/sounds.json; the page sees sound ids and names, and reads files only through the checks in soundFolder.cjs.
const { app, dialog, ipcMain, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { definitionFile, resolveSoundFile, scanSoundFolder } = require('./soundFolder.cjs')

const MAX_ID_CHARS = 1024

const settingsFile = () => path.join(app.getPath('userData'), 'sounds.json')

function readFolder() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))
    return typeof saved.folder === 'string' && saved.folder ? saved.folder : null
  } catch {
    return null
  }
}

function writeFolder(folder) {
  try {
    fs.writeFileSync(settingsFile(), JSON.stringify({ folder }))
  } catch {}
}

let folder = null
let sounds = new Map()
let truncated = false
let scanned = false

function snapshot() {
  return { folder, truncated, sounds: [...sounds.values()] }
}

function rescan() {
  const result = folder ? scanSoundFolder(folder) : { sounds: [], truncated: false }
  sounds = new Map(result.sounds.map((sound) => [sound.id, sound]))
  truncated = result.truncated
  scanned = true
  return snapshot()
}

const soundFor = (id) => (typeof id === 'string' && id.length <= MAX_ID_CHARS && folder ? sounds.get(id) : undefined)

function registerSounds(fromApp) {
  folder = readFolder()
  ipcMain.handle('sounds:list', (event) => (fromApp(event) ? (scanned ? snapshot() : rescan()) : null))
  ipcMain.handle('sounds:rescan', (event) => (fromApp(event) ? rescan() : null))
  ipcMain.handle('sounds:chooseFolder', async (event) => {
    if (!fromApp(event)) return null
    const win = BrowserWindow.fromWebContents(event.sender)
    const choice = await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath: folder ?? undefined })
    if (choice.canceled || !choice.filePaths[0]) return snapshot()
    folder = choice.filePaths[0]
    writeFolder(folder)
    return rescan()
  })
  ipcMain.handle('sounds:clearFolder', (event) => {
    if (!fromApp(event)) return null
    folder = null
    writeFolder(null)
    return rescan()
  })
  ipcMain.handle('sounds:definition', async (event, id) => {
    if (!fromApp(event)) return null
    const file = definitionFile(folder, soundFor(id))
    return file ? fs.promises.readFile(file, 'utf8').catch(() => null) : null
  })
  ipcMain.handle('sounds:file', async (event, id, relative) => {
    if (!fromApp(event)) return null
    const sound = soundFor(id)
    const file = sound && resolveSoundFile(folder, sound, relative)
    if (!file) return null
    const bytes = await fs.promises.readFile(file).catch(() => null)
    return bytes && new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  })
}

module.exports = { registerSounds }
