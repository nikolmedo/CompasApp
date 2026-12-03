import { bankFiles, type SampleBank } from '../core/samples'
import { SAMPLE_BANKS } from './sampleBanks'
import { instrumentById, kitById } from './sounds'

/**
 * Recordings bundled under `samples/`, loaded per bank the first time it is needed. Decoded
 * buffers are shared by every engine: the live one and the offline one that exports a loop.
 */
const buffers = new Map<string, AudioBuffer>()
const loading = new Map<string, Promise<boolean>>()
const ready = new Set<string>()
let decoder: BaseAudioContext | undefined

export const sampleBank = (id: string): SampleBank | undefined => SAMPLE_BANKS[id]
export const bankReady = (id: string) => ready.has(id)
export const sampleBuffer = (file: string) => buffers.get(file)

async function decode(file: string) {
  if (buffers.has(file)) return
  const response = await fetch(new URL(`samples/${file}`, document.baseURI))
  if (!response.ok) throw new Error(`${file}: ${response.status}`)
  decoder ??= new OfflineAudioContext(1, 1, 44100)
  buffers.set(file, await decoder.decodeAudioData(await response.arrayBuffer()))
}

/** Loads a bank once; resolves false when it cannot, and the sound keeps its synthesized patch. */
export function loadBank(id: string): Promise<boolean> {
  const bank = SAMPLE_BANKS[id]
  if (!bank) return Promise.resolve(false)
  let promise = loading.get(id)
  if (!promise) {
    promise = Promise.all(bankFiles(bank).map(decode)).then(
      () => {
        ready.add(id)
        return true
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

/** The banks a loop layer needs: an instrument's own, or the recorded hits of a kit. */
export function banksFor(kind: 'drums' | 'synth' | string, sound: string): string[] {
  if (kind === 'drums') return [...new Set(kitById(sound).pads.flatMap((pad) => (pad.sample ? [`drum:${pad.sample}`] : [])))]
  const instrument = instrumentById(sound)
  return instrument.sampled && SAMPLE_BANKS[instrument.id] ? [instrument.id] : []
}

export const loadBanks = (ids: string[]) => Promise.all(ids.map(loadBank))
