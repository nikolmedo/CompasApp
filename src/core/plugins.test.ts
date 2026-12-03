import { describe, expect, it } from 'vitest'
import { kitById, padColorsOf, padNames, recommendedKnobs, soundName } from '../audio/sounds'
import { PAD_KIND_COLORS } from './display'
import { drumNote, failureMessage, keepPluginStates, MAX_STATE_CHARS, pluginStateFor, validPluginStates, withPluginState, isLibrary, isPluginSound, openingTab, pickerTabs, pluginIdOf, pluginOf, pluginSound, soundChoices } from './plugins'

const PIANO = 'A77EA27C1F184322BBD2AD9373A2B7A0'

describe('plugin sound ids', () => {
  it('round-trips a class id through the sound a track stores', () => {
    expect(pluginSound(PIANO)).toBe(`vst3:${PIANO}`)
    expect(isPluginSound(pluginSound(PIANO))).toBe(true)
    expect(pluginIdOf(pluginSound(PIANO))).toBe(PIANO)
  })

  it('leaves the app own sounds and malformed ids alone', () => {
    expect(isPluginSound('epiano')).toBe(false)
    expect(pluginIdOf('epiano')).toBeNull()
    expect(pluginIdOf('vst3:not-an-id')).toBeNull()
  })

  it('finds the installed plugin of a sound, and nothing when it is missing', () => {
    const plugins = [{ id: PIANO, name: 'mda Piano', vendor: 'mda' }]
    expect(pluginOf(pluginSound(PIANO), plugins)?.name).toBe('mda Piano')
    expect(pluginOf(pluginSound('B77EA27C1F184322BBD2AD9373A2B7A0'), plugins)).toBeUndefined()
    expect(pluginOf('epiano', plugins)).toBeUndefined()
  })
})

describe('library setting', () => {
  it('accepts only the three choices', () => {
    expect(['own', 'external', 'both'].every(isLibrary)).toBe(true)
    expect(isLibrary('all')).toBe(false)
    expect(isLibrary(undefined)).toBe(false)
  })
})

describe('pickerTabs', () => {
  it('shows two tabs when both libraries are on and plugins are installed', () => {
    expect(pickerTabs('both', 3)).toEqual(['own', 'external'])
  })

  it('shows only the app library when no plugin is installed', () => {
    expect(pickerTabs('both', 0)).toEqual(['own'])
  })

  it('shows only the chosen library, even when it is empty', () => {
    expect(pickerTabs('own', 3)).toEqual(['own'])
    expect(pickerTabs('external', 3)).toEqual(['external'])
    expect(pickerTabs('external', 0)).toEqual(['external'])
  })
})

describe('soundChoices', () => {
  const plugins = [{ id: PIANO, name: 'mda Piano', vendor: 'mda' }]

  it('steps through the sounds of the libraries the setting shows, own first', () => {
    expect(soundChoices('both', ['epiano', 'pluck'], plugins)).toEqual(['epiano', 'pluck', pluginSound(PIANO)])
    expect(soundChoices('own', ['epiano', 'pluck'], plugins)).toEqual(['epiano', 'pluck'])
    expect(soundChoices('external', ['epiano', 'pluck'], plugins)).toEqual([pluginSound(PIANO)])
  })

  it('offers nothing when only an empty external library is shown', () => {
    expect(soundChoices('external', ['epiano'], [])).toEqual([])
  })
})

describe('openingTab', () => {
  it('opens on the tab that holds the current sound', () => {
    expect(openingTab(['own', 'external'], pluginSound(PIANO))).toBe('external')
    expect(openingTab(['own', 'external'], 'epiano')).toBe('own')
  })

  it('falls back to the first tab when the current sound is in a hidden library', () => {
    expect(openingTab(['external'], 'epiano')).toBe('external')
    expect(openingTab(['own'], pluginSound(PIANO))).toBe('own')
  })
})

describe('plugin sounds next to the app own', () => {
  const plugins = [{ id: PIANO, name: 'mda Piano', vendor: 'mda' }]

  it('shows the plugin name, a fallback for a plugin that is not installed, and the app names unchanged', () => {
    expect(soundName(pluginSound(PIANO), plugins)).toBe('mda Piano')
    expect(soundName(pluginSound('B77EA27C1F184322BBD2AD9373A2B7A0'), plugins, 'Missing')).toBe('Missing')
    expect(soundName('epiano', plugins)).toBe('Electric Piano')
  })

  it('gives a plugin neutral shaping knobs, and keeps each app sound its own recommended ones', () => {
    expect(recommendedKnobs(pluginSound(PIANO))).toEqual([0.5, 0, 0, 0.5, 0.2, 0])
    expect(recommendedKnobs('epiano')).not.toEqual(recommendedKnobs(pluginSound(PIANO)))
  })
})

describe('failureMessage', () => {
  it('names the two failures the user can act on, and gives every other reason the general message', () => {
    expect(failureMessage('crashed')).toBe('pluginCrashed')
    expect(failureMessage('timed out')).toBe('pluginTimedOut')
    expect(failureMessage('load failed: no factory')).toBe('pluginFailed')
    expect(failureMessage('bridge')).toBe('pluginFailed')
  })
})

describe('a plugin on the pads', () => {
  const kit = pluginSound(PIANO)

  it('sends pad i as note 36 + i, the notes the MPK pads send', () => {
    expect(drumNote(0)).toBe(36)
    expect(drumNote(15)).toBe(51)
  })

  it('names and colours the pads after the General MIDI drum map, with no reverb or synth pads of its own', () => {
    const names = padNames(kitById(kit))
    expect([names[0], names[2], names[3], names[6], names[10], names[13], names[15]]).toEqual(['Kick', 'Snare', 'Clap', 'Closed Hat', 'Open Hat', 'Crash', 'Ride'])
    expect(padColorsOf(kit, {})[0]).toBe(PAD_KIND_COLORS.kick)
    expect(padColorsOf(kit, {})[6]).toBe(PAD_KIND_COLORS.hat)
    expect(kitById(kit).reverb).toBe(0)
    expect(kitById(kit).pads).toEqual([])
  })

  it('keeps the app kits and the fallback for an unknown kit unchanged', () => {
    expect(kitById('808').id).toBe('808')
    expect(kitById('no such kit').id).toBe(kitById('808').id)
  })
})

describe('plugin states per layer', () => {
  const piano = pluginSound(PIANO)
  const other = pluginSound('0123456789ABCDEF0123456789ABCDEF')

  it('keeps one state per channel, for the plugin the channel plays', () => {
    const states = withPluginState(withPluginState({}, 'keys1', piano, 'AAAA'), 'keys2', piano, 'BBBB')
    expect(pluginStateFor(states, 'keys1', piano)).toBe('AAAA')
    expect(pluginStateFor(states, 'keys2', piano)).toBe('BBBB')
    // A state belongs to its plugin: the same channel on another plugin starts from that plugin's default.
    expect(pluginStateFor(states, 'keys1', other)).toBeUndefined()
    expect(withPluginState(states, 'keys1', piano, 'CCCC').keys1).toEqual({ sound: piano, state: 'CCCC' })
  })

  it('drops the states of channels that no longer play their plugin', () => {
    const states = withPluginState(withPluginState({}, 'keys1', piano, 'AAAA'), 'drums', other, 'BBBB')
    expect(keepPluginStates(states, new Map([['keys1', piano]]))).toEqual({ keys1: { sound: piano, state: 'AAAA' } })
    expect(keepPluginStates(states, new Map([['keys1', other], ['drums', other]]))).toEqual({ drums: { sound: other, state: 'BBBB' } })
    // Nothing changed: the same object, so the store does not save again.
    const all = new Map([['keys1', piano], ['drums', other]])
    expect(keepPluginStates(states, all)).toBe(states)
  })

  it('reads back only well-formed states from a save or a song file', () => {
    const raw = {
      keys1: { sound: piano, state: 'AAAA' },
      keys2: { sound: 'epiano', state: 'AAAA' },
      keys3: { sound: piano, state: 'not base64!' },
      drums: { sound: piano, state: 'A'.repeat(MAX_STATE_CHARS + 4) },
      'groove:bass': { sound: other },
      ['x'.repeat(100)]: { sound: piano, state: 'AAAA' },
    }
    expect(validPluginStates(raw)).toEqual({ keys1: { sound: piano, state: 'AAAA' } })
    for (const bad of [null, 'text', [], 42]) expect(validPluginStates(bad)).toEqual({})
  })
})
