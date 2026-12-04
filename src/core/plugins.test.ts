import { describe, expect, it } from 'vitest'
import { kitById, padColorsOf, padNames, recommendedKnobs, soundName } from '../audio/sounds'
import { PAD_KIND_COLORS } from './display'
import {
  drumNote, ECHO_WINDOW_MS, failureMessage, isEditableParam, keepPluginStates, knobParams, knobSummary, MAX_STATE_CHARS, paramLabel, pluginStateFor, quantizeParam, staleEcho, validPluginStates, withParamValue, withPluginState,
  isLibrary, isPluginSound, openingTab, pickerTabs, pluginIdOf, pluginOf, pluginSound, soundChoices, type KnobParam, type PluginParam,
} from './plugins'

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

describe('plugin parameters on the knobs', () => {
  let nextId = 0
  const param = (title: string, over: Partial<PluginParam> = {}): PluginParam => ({
    id: nextId++, title, shortTitle: '', units: '', steps: 0, default: 0.5, value: 0.5, text: '50',
    automate: true, hidden: false, readOnly: false, program: false, list: false, bypass: false, ...over,
  })
  const titles = (knobs: (PluginParam | KnobParam | null)[]) => knobs.map((knob) => knob?.title ?? null)

  it('counts only parameters a user may edit', () => {
    expect(isEditableParam(param('Cutoff'))).toBe(true)
    for (const over of [{ automate: false }, { hidden: true }, { readOnly: true }, { program: true }, { bypass: true }]) {
      expect(isEditableParam(param('Cutoff', over)), JSON.stringify(over)).toBe(false)
    }
    // A list (a waveform choice) is still a knob: it steps through its entries.
    expect(isEditableParam(param('Wave', { list: true, steps: 3 }))).toBe(true)
  })

  it('puts the first four editable parameters, in plugin order, on Tone, Resonance, Attack and Release', () => {
    const params = [
      param('Program', { program: true }), param('Bypass', { bypass: true }), param('Meter', { readOnly: true }), param('Hidden', { hidden: true }),
      param('Envelope Decay'), param('Envelope Release'), param('Hardness'), param('Velocity to Hardness'), param('Muffling Filter'),
    ]
    expect(titles(knobParams(params))).toEqual(['Envelope Decay', 'Envelope Release', 'Hardness', 'Velocity to Hardness', null, null, null, null])
  })

  it('puts a reverb and a delay parameter on the Reverb and Delay knobs, matched by title or short title', () => {
    const params = [param('Cutoff'), param('Resonance'), param('FX Mix', { shortTitle: 'Room' }), param('Attack'), param('Echo Time'), param('Delay Feedback'), param('Hall Reverb')]
    const knobs = knobParams(params)
    expect(titles(knobs)).toEqual(['Cutoff', 'Resonance', 'Attack', 'Delay Feedback', 'FX Mix', 'Echo Time', null, null])
    // A reverb parameter the user may not edit is not taken.
    expect(titles(knobParams([param('Reverb', { readOnly: true }), param('Delay', { hidden: true })]))).toEqual([null, null, null, null, null, null, null, null])
    expect(titles(knobParams([param('Verb Size'), param('ECHO')])).slice(4, 6)).toEqual(['Verb Size', 'ECHO'])
  })

  it('puts Macro 8 on Reverb and Macro 7 on Delay when the plugin names neither, as AIR instruments lay out their panel', () => {
    // Studio Instrument Collection lists only "Keys - Macro 1..8"; its TubeSynth panel shows them as Cutoff, Resonance,
    // Attack, Release, Osc 1 Shape, Osc 2 Shape, Delay and Reverb.
    const macros = Array.from({ length: 8 }, (_, index) => param(`Keys - Macro ${index + 1}`, { shortTitle: 'Keys - M' }))
    const knobs = knobParams(macros)
    expect(knobs.slice(0, 4).map((knob) => knob?.title)).toEqual(['Keys - Macro 1', 'Keys - Macro 2', 'Keys - Macro 3', 'Keys - Macro 4'])
    expect(knobs[4]).toMatchObject({ id: macros[7].id, title: 'Reverb', shortTitle: 'Reverb' })
    expect(knobs[5]).toMatchObject({ id: macros[6].id, title: 'Delay', shortTitle: 'Delay' })
    expect(knobs.slice(6)).toEqual([null, null])
    // A plugin that names its own reverb or delay keeps them on those knobs, and its macros stay where they were.
    expect(titles(knobParams([...macros, param('Delay Time')])).slice(4, 6)).toEqual(['Reverb', 'Delay Time'])
    // "Macro 17" is not Macro 7, and a macro the user may not edit is not taken.
    expect(titles(knobParams([param('Macro 17'), param('Macro 7', { readOnly: true })])).slice(4, 6)).toEqual([null, null])
  })

  it('leaves the knobs a plugin has no parameter for, and the volume knobs, to the app', () => {
    expect(titles(knobParams([param('Volume'), param('Tune')]))).toEqual(['Volume', 'Tune', null, null, null, null, null, null])
    expect(knobParams([])).toEqual([null, null, null, null, null, null, null, null])
  })

  it('sums the knobs and the program up for the screen with only what it shows', () => {
    const cutoff = param('Cutoff', { shortTitle: 'Cut', steps: 0, default: 0.25, value: 0.75, text: '1.2 kHz' })
    expect(knobSummary('Bright Piano', [cutoff])).toEqual({
      program: 'Bright Piano',
      knobs: [{ id: cutoff.id, title: 'Cutoff', shortTitle: 'Cut', steps: 0, default: 0.25, value: 0.75, text: '1.2 kHz' }, null, null, null, null, null, null, null],
    })
  })

  it('names a knob by the parameter title without its section, the short title only when there is no title', () => {
    // Studio Instrument Collection: every macro has the short title "Keys - M".
    expect(paramLabel({ title: 'Keys - Macro 1', shortTitle: 'Keys - M' })).toBe('Macro 1')
    expect(paramLabel({ title: 'Envelope Decay', shortTitle: '' })).toBe('Envelope Decay')
    expect(paramLabel({ title: 'Pre-Delay', shortTitle: 'PreDly' })).toBe('Pre-Delay')
    expect(paramLabel({ title: '', shortTitle: 'Cut' })).toBe('Cut')
  })

  it('quantizes a value to the parameter steps, so a stepped parameter lands on its entries', () => {
    expect(quantizeParam(0.3, 0)).toBe(0.3)
    expect(quantizeParam(0.3, 2)).toBe(0.5)
    expect(quantizeParam(0.2, 2)).toBe(0)
    expect(quantizeParam(0.9, 1)).toBe(1)
    expect(quantizeParam(1.4, 4)).toBe(1)
    expect(quantizeParam(-0.2, 0)).toBe(0)
  })

  it('updates one parameter of a list, leaving the list as it was when the id is unknown', () => {
    const list = [param('A'), param('B')]
    const next = withParamValue(list, list[1].id, 0.9, '90')
    expect(next[1]).toMatchObject({ title: 'B', value: 0.9, text: '90' })
    expect(next[0]).toBe(list[0])
    expect(list[1].value).toBe(0.5)
    expect(withParamValue(list, 999, 0.1, '')).toBe(list)
  })

  it('tells an echo of an older value from the one just sent', () => {
    const sent = { value: 0.5, at: 1000 }
    expect(staleEcho(sent, 0.4, 1100)).toBe(true)
    expect(staleEcho(sent, 0.5, 1100)).toBe(false)
    expect(staleEcho(sent, 0.5000004, 1100)).toBe(false)
    // Long after the last send, a different value is the plugin's own edit.
    expect(staleEcho(sent, 0.4, 1000 + ECHO_WINDOW_MS + 1)).toBe(false)
    expect(staleEcho(undefined, 0.4, 1100)).toBe(false)
  })
})
