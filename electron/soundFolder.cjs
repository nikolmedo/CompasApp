// The player's sound folder, without Electron: what it holds, and which file a request from the page may read.
// The page names a sound by its id (its path inside the folder) and a sample by its path relative to the sound;
// every request is resolved here and refused unless it is an audio file inside the folder.
const fs = require('node:fs')
const path = require('node:path')

const AUDIO_EXTENSIONS = new Set(['.wav', '.flac', '.ogg', '.mp3'])
const DEFINITIONS = { '.sfz': 'sfz', '.dspreset': 'dspreset' }
const MAX_KIT_PADS = 16
const MAX_DEPTH = 8
const MAX_FOLDERS = 2000
const MAX_SOUNDS = 2000
const MAX_DEFINITION_BYTES = 2 * 1024 * 1024
const MAX_SAMPLE_BYTES = 200 * 1024 * 1024
const MAX_RELATIVE_CHARS = 1024

const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const posix = (relative) => relative.split(path.sep).join('/')

/**
 * Instruments are `.sfz` and `.dspreset` files; a folder of audio files is a kit, its first 16 files on the pads.
 * A folder inside an instrument's folder holds that instrument's samples, so it is not offered as a kit.
 */
function scanSoundFolder(root) {
  const sounds = []
  let folders = 0
  let truncated = false
  const walk = (dir, depth, insideInstrument) => {
    if (folders++ >= MAX_FOLDERS || sounds.length >= MAX_SOUNDS) {
      truncated = true
      return
    }
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    const visible = entries.filter((entry) => !entry.name.startsWith('.'))
    const files = visible.filter((entry) => entry.isFile()).map((entry) => entry.name).sort(natural.compare)
    const definitions = files.filter((name) => DEFINITIONS[path.extname(name).toLowerCase()])
    const relative = posix(path.relative(root, dir))
    for (const name of definitions) {
      const id = relative ? `${relative}/${name}` : name
      sounds.push({ id, kind: DEFINITIONS[path.extname(name).toLowerCase()], name: path.basename(name, path.extname(name)) })
    }
    const audio = files.filter((name) => AUDIO_EXTENSIONS.has(path.extname(name).toLowerCase()))
    if (!definitions.length && !insideInstrument && audio.length) {
      sounds.push({ id: `${relative || '.'}/`, kind: 'kit', name: path.basename(dir), pads: audio.slice(0, MAX_KIT_PADS) })
    }
    if (depth >= MAX_DEPTH) return
    const below = insideInstrument || (definitions.length > 0 && dir !== root)
    for (const entry of visible.filter((item) => item.isDirectory()).sort((a, b) => natural.compare(a.name, b.name))) {
      walk(path.join(dir, entry.name), depth + 1, below)
    }
  }
  walk(root, 0, false)
  sounds.sort((a, b) => natural.compare(a.id, b.id))
  return { sounds, truncated }
}

const inside = (parent, child) => {
  const relative = path.relative(parent, child)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/** The folder a sound's samples are named from: the definition's own folder, or the kit's. */
function soundBase(root, sound) {
  return sound.kind === 'kit' ? path.join(root, sound.id) : path.dirname(path.join(root, sound.id))
}

/** The absolute path of a sample a sound asks for, or null unless it is an existing audio file inside the folder. */
function resolveSoundFile(root, sound, relative) {
  if (!root || !sound || typeof relative !== 'string' || !relative || relative.length > MAX_RELATIVE_CHARS || relative.includes('\0')) return null
  if (path.isAbsolute(relative) || /^[a-z]:/i.test(relative)) return null
  if (!AUDIO_EXTENSIONS.has(path.extname(relative).toLowerCase())) return null
  const candidate = path.resolve(soundBase(root, sound), relative)
  if (!inside(root, candidate)) return null
  try {
    // Links are followed, then checked again: a link inside the folder must not reach a file outside it.
    if (!inside(fs.realpathSync(root), fs.realpathSync(candidate))) return null
    const stat = fs.statSync(candidate)
    if (!stat.isFile() || stat.size > MAX_SAMPLE_BYTES) return null
  } catch {
    return null
  }
  return candidate
}

/** The definition file of an instrument, or null when the sound is a kit or the file is too large or gone. */
function definitionFile(root, sound) {
  if (!root || !sound || sound.kind === 'kit') return null
  const file = path.join(root, sound.id)
  try {
    if (!inside(fs.realpathSync(root), fs.realpathSync(file))) return null
    if (fs.statSync(file).size > MAX_DEFINITION_BYTES) return null
  } catch {
    return null
  }
  return file
}

module.exports = { scanSoundFolder, resolveSoundFile, definitionFile, AUDIO_EXTENSIONS, MAX_KIT_PADS, MAX_SAMPLE_BYTES, MAX_DEFINITION_BYTES }
