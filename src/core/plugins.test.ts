import { describe, expect, it } from 'vitest'
import { recommendedKnobs, soundName } from '../audio/sounds'
import { failureMessage, isLibrary, isPluginSound, openingTab, pickerTabs, pluginIdOf, pluginOf, pluginSound, soundChoices } from './plugins'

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
