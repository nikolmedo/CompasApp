import { isUserSound, parseDecentSampler, parseSfz } from '../core/userSounds'
import type { SampleBank } from '../core/samples'

/**
 * The player's own sounds, as main found them in the sound folder (electron/sounds.cjs). Instruments are read and
 * their recordings decoded the first time they play, through the bridge; until then they play a synth patch.
 */
export interface UserSoundInfo {
  /** Path inside the sound folder: the definition file, or the kit's folder ending in `/`. */
  id: string
  kind: 'sfz' | 'dspreset' | 'kit'
  name: string
  /** A kit's audio files, one per pad. */
  pads?: string[]
}

export interface SoundSnapshot {
  folder: string | null
  truncated: boolean
  sounds: UserSoundInfo[]
}

/** window.compas.sounds, exposed by electron/preload.cjs. */
export interface SoundBridge {
  list(): Promise<SoundSnapshot | null>
  rescan(): Promise<SoundSnapshot | null>
  chooseFolder(): Promise<SoundSnapshot | null>
  clearFolder(): Promise<SoundSnapshot | null>
  definition(id: string): Promise<string | null>
  file(id: string, relative: string): Promise<Uint8Array | null>
}

let sounds = new Map<string, UserSoundInfo>()
let bridge: SoundBridge | undefined
const releases = new Map<string, number>()

/** Called when main reports the folder's contents: sound ids are `user:<id>`. */
export function setUserSounds(list: readonly UserSoundInfo[], reader: SoundBridge | undefined) {
  sounds = new Map(list.map((sound) => [`user:${sound.id}`, sound]))
  bridge = reader
}

export const userSoundInfo = (sound: string): UserSoundInfo | undefined => (isUserSound(sound) ? sounds.get(sound) : undefined)
export const userSoundList = (): UserSoundInfo[] => [...sounds.values()]
/** The release an instrument's own file asks for, known once it has loaded. */
export const userRelease = (sound: string) => releases.get(sound)

/** Pad `pad` of a user kit plays the recording of this hit; its bank is `drum:<hit>`. */
export const userPadHit = (kit: string, pad: number) => `${kit}#${pad}`

/** File keys in the shared buffer cache: the sound and the sample path inside it, which the bridge reads. */
const SEPARATOR = '\n'
const fileKey = (soundId: string, relative: string) => `user:${soundId}${SEPARATOR}${relative}`
export const isUserFile = (key: string) => key.startsWith('user:') && key.includes(SEPARATOR)

/** The bytes of a sample, from its key; null when main refuses or cannot read it. */
export async function readUserFile(key: string): Promise<ArrayBuffer | null> {
  const at = key.indexOf(SEPARATOR)
  const bytes = await bridge?.file(key.slice('user:'.length, at), key.slice(at + 1)).catch(() => null)
  if (!bytes) return null
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

/**
 * The bank of a user sound before it is read, so the engine asks to load it: empty, so a note keeps the synth
 * patch meanwhile. Undefined for ids that are not user sounds.
 */
export function pendingUserBank(bankId: string): SampleBank | undefined {
  const sound = bankId.startsWith('drum:') ? bankId.slice('drum:'.length).replace(/#\d+$/, '') : bankId
  return sounds.has(sound) ? { source: 'user', layers: 1, zones: [] } : undefined
}

/** Reads a user bank's definition into zones whose files are bridge keys. Null when it cannot. */
export async function readUserBank(bankId: string): Promise<SampleBank | null> {
  if (bankId.startsWith('drum:')) {
    const hit = /^drum:(user:.+)#(\d+)$/.exec(bankId)
    const kit = hit && sounds.get(hit[1])
    const file = kit?.pads?.[Number(hit![2])]
    if (!kit || !file) return null
    return { source: 'user', layers: 1, zones: [{ file: fileKey(kit.id, file), root: 60, layer: 0 }] }
  }
  const sound = sounds.get(bankId)
  if (!sound || sound.kind === 'kit' || !bridge) return null
  const text = await bridge.definition(sound.id).catch(() => null)
  if (!text) return null
  const parsed = sound.kind === 'sfz' ? parseSfz(text) : parseDecentSampler(text)
  releases.set(bankId, parsed.release)
  return { source: 'user', layers: 1, zones: parsed.zones.map((zone) => ({ ...zone, file: fileKey(sound.id, zone.file) })) }
}
