import { forgetUserBanks } from '../audio/samples'
import { setUserSounds, type SoundBridge, type SoundSnapshot } from '../audio/userSounds'
import { set } from './store'

const bridge = (): SoundBridge | undefined => (typeof window !== 'undefined' ? window.compas?.sounds : undefined)

function apply(snapshot: SoundSnapshot | null) {
  // A new scan may give an id other files, so recordings read before are read again when next played.
  forgetUserBanks()
  setUserSounds(snapshot?.sounds ?? [], bridge())
  if (!snapshot) {
    set({ soundScan: 'unavailable', userSounds: [] })
    return
  }
  set({ soundScan: snapshot.truncated ? 'truncated' : 'ready', userSounds: snapshot.sounds, soundFolder: snapshot.folder })
}

async function run(request: (sounds: SoundBridge) => Promise<SoundSnapshot | null>) {
  const sounds = bridge()
  if (!sounds) {
    set({ soundScan: 'unavailable' })
    return
  }
  set({ soundScan: 'scanning' })
  apply(await request(sounds).catch(() => null))
}

/** Reads the sound folder at startup; main scans it and keeps the folder. */
export const initUserSounds = () => run((sounds) => sounds.list())
export const rescanUserSounds = () => run((sounds) => sounds.rescan())
export const chooseSoundFolder = () => run((sounds) => sounds.chooseFolder())
export const clearSoundFolder = () => run((sounds) => sounds.clearFolder())
