import { bankFiles, type SampleBank } from '../core/samples'
import { isUserSound } from '../core/userSounds'
import { SAMPLE_BANKS } from './sampleBanks'
import { instrumentById, kitById } from './sounds'
import { isUserFile, pendingUserBank, readUserBank, readUserFile } from './userSounds'

/**
 * Recordings bundled under `samples/`, and the player's own from the sound folder, loaded per bank the first time it
 * is needed. Decoded buffers are shared by every engine: the live one and the offline one that exports a loop.
 */
const buffers = new Map<string, AudioBuffer>()
const loading = new Map<string, Promise<boolean>>()
const ready = new Set<string>()
const userBanks = new Map<string, SampleBank>()
let decoder: BaseAudioContext | undefined
/** Counts sound folder scans, so a user bank that finishes loading after a new scan is not kept. */
let generation = 0

const isUserBank = (id: string) => isUserSound(id) || id.startsWith('drum:user:')

export const sampleBank = (id: string): SampleBank | undefined =>
  isUserBank(id) ? (userBanks.get(id) ?? pendingUserBank(id)) : SAMPLE_BANKS[id]
export const bankReady = (id: string) => ready.has(id)
export const sampleBuffer = (file: string) => buffers.get(file)

async function bytesOf(file: string): Promise<ArrayBuffer> {
  if (isUserFile(file)) {
    const bytes = await readUserFile(file)
    if (!bytes) throw new Error(`${file.split('\n').pop()}: not readable`)
    return bytes
  }
  const response = await fetch(new URL(`samples/${file}`, document.baseURI))
  if (!response.ok) throw new Error(`${file}: ${response.status}`)
  return response.arrayBuffer()
}

async function decode(file: string) {
  if (buffers.has(file)) return
  decoder ??= new OfflineAudioContext(1, 1, 44100)
  buffers.set(file, await decoder.decodeAudioData(await bytesOf(file)))
}

/**
 * A user bank keeps the recordings that load: a player's folder may hold a sample that is missing or that the
 * browser cannot decode, and the rest of the instrument still plays.
 */
async function loadUserBank(id: string): Promise<boolean> {
  const scan = generation
  const bank = await readUserBank(id)
  if (!bank) return false
  const results = await Promise.allSettled(bankFiles(bank).map(decode))
  // The folder was scanned again meanwhile: this bank may describe files that are gone, so it is read again when next played.
  if (scan !== generation) return false
  const failed = results.filter((result) => result.status === 'rejected')
  if (failed.length) console.warn(`${failed.length} recordings of ${id} could not load`, (failed[0] as PromiseRejectedResult).reason)
  const zones = bank.zones.filter((zone) => buffers.has(zone.file))
  if (!zones.length) return false
  userBanks.set(id, { ...bank, zones })
  return true
}

/** Loads a bank once; resolves false when it cannot, and the sound keeps its synthesized patch (a user bank is tried again after a new scan). */
export function loadBank(id: string): Promise<boolean> {
  if (!isUserBank(id) && !SAMPLE_BANKS[id]) return Promise.resolve(false)
  let promise = loading.get(id)
  if (!promise) {
    const load = isUserBank(id) ? loadUserBank(id) : Promise.all(bankFiles(SAMPLE_BANKS[id]).map(decode)).then(() => true)
    promise = load.then(
      (loaded) => {
        if (loaded) ready.add(id)
        return loaded
      },
      (error) => {
        console.warn(`Sample bank ${id} could not load; using the synthesized sound`, error)
        return false
      },
    )
    loading.set(id, promise)
  }
  return promise
}

/** Forgets the player's own banks, after the sound folder changed: the same id may now name other files. */
export function forgetUserBanks() {
  generation++
  for (const id of [...loading.keys()]) if (isUserBank(id)) loading.delete(id)
  for (const id of [...ready]) if (isUserBank(id)) ready.delete(id)
  userBanks.clear()
  for (const file of [...buffers.keys()]) if (isUserFile(file)) buffers.delete(file)
}

/** The banks a loop layer needs: an instrument's own, or the recorded hits of a kit. */
export function banksFor(kind: 'drums' | 'synth' | string, sound: string): string[] {
  if (kind === 'drums') return [...new Set(kitById(sound).pads.flatMap((pad) => (pad.sample ? [`drum:${pad.sample}`] : [])))]
  const instrument = instrumentById(sound)
  return instrument.sampled && sampleBank(instrument.id) ? [instrument.id] : []
}

export const loadBanks = (ids: string[]) => Promise.all(ids.map(loadBank))
