import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import folder from './soundFolder.cjs'

const { scanSoundFolder, resolveSoundFile, MAX_KIT_PADS } = folder

const scratch = mkdtempSync(join(tmpdir(), 'compas-sounds-'))
const outside = mkdtempSync(join(tmpdir(), 'compas-outside-'))
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

function tree(root: string, files: Record<string, string>) {
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true })
    writeFileSync(join(root, name), body)
  }
}

tree(scratch, {
  'Piano/Grand.sfz': '<region> sample=Samples/c4.wav',
  'Piano/Samples/c4.wav': 'RIFF',
  'Piano/Samples/notes.txt': 'x',
  'Strings/Ensemble.dspreset': '<DecentSampler/>',
  'Drums/Kick 10.wav': 'k',
  'Drums/Kick 2.wav': 'k',
  'Drums/snare.flac': 's',
  'Drums/readme.md': 'r',
  '.hidden/secret.wav': 'h',
  'Big/one.ogg': '1',
})
tree(outside, { 'private.wav': 'p' })

describe('sound folder scan', () => {
  it('lists instruments by definition file and kits by folder, in natural order', () => {
    const { sounds } = scanSoundFolder(scratch)
    expect(sounds).toEqual([
      { id: 'Big/', kind: 'kit', name: 'Big', pads: ['one.ogg'] },
      { id: 'Drums/', kind: 'kit', name: 'Drums', pads: ['Kick 2.wav', 'Kick 10.wav', 'snare.flac'] },
      { id: 'Piano/Grand.sfz', kind: 'sfz', name: 'Grand' },
      { id: 'Strings/Ensemble.dspreset', kind: 'dspreset', name: 'Ensemble' },
    ])
  })

  it('puts at most 16 files on a kit', () => {
    const root = join(scratch, '..', `${scratch.split(/[\\/]/).pop()}-many`)
    mkdirSync(root)
    tree(root, Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`hit ${i + 1}.wav`, 'x'])))
    const { sounds } = scanSoundFolder(root)
    expect(sounds[0].pads).toHaveLength(MAX_KIT_PADS)
    expect(sounds[0].pads.at(-1)).toBe('hit 16.wav')
    rmSync(root, { recursive: true, force: true })
  })

  it('gives an empty list for a folder that is gone', () => {
    expect(scanSoundFolder(join(scratch, 'missing')).sounds).toEqual([])
  })
})

describe('sound file checks', () => {
  const sounds = scanSoundFolder(scratch).sounds
  const sfz = sounds.find((sound: { id: string }) => sound.id === 'Piano/Grand.sfz')
  const kit = sounds.find((sound: { id: string }) => sound.id === 'Drums/')

  it('resolves a sample next to its definition or in its kit', () => {
    expect(resolveSoundFile(scratch, sfz, 'Samples/c4.wav')).toBe(join(scratch, 'Piano', 'Samples', 'c4.wav'))
    expect(resolveSoundFile(scratch, kit, 'snare.flac')).toBe(join(scratch, 'Drums', 'snare.flac'))
  })

  it('refuses paths that leave the folder, other file types, absolute paths and missing files', () => {
    expect(resolveSoundFile(scratch, sfz, '../../' + outside.split(/[\\/]/).pop() + '/private.wav')).toBeNull()
    expect(resolveSoundFile(scratch, sfz, join(outside, 'private.wav'))).toBeNull()
    expect(resolveSoundFile(scratch, sfz, 'Samples/notes.txt')).toBeNull()
    expect(resolveSoundFile(scratch, kit, 'missing.wav')).toBeNull()
    expect(resolveSoundFile(scratch, kit, 42)).toBeNull()
    expect(resolveSoundFile(scratch, kit, 'a\0.wav')).toBeNull()
  })

  it('refuses a link that points outside the folder', () => {
    let linked = true
    try {
      symlinkSync(join(outside, 'private.wav'), join(scratch, 'Drums', 'link.wav'))
    } catch {
      linked = false // creating links needs a privilege on Windows
    }
    if (linked) expect(resolveSoundFile(scratch, kit, 'link.wav')).toBeNull()
  })
})
