# VST3 plugin parameters on the knobs

Objective: the MPK knobs edit a plugin layer's own parameters, and the layer shows the plugin's selected sound. Branch `feat/vst3-plugin-params` (from main after v0.12.0). Tests: `npm test`, `npm run build`, `node native/test/*.cjs`.

## Specs

- S1. "los knobs cuando se selecciona un elemento del plugin no se configuran para cambiar la config del plugin": on a layer (or Groove synth track) playing a plugin, knobs 1-4 (Tone, Resonance, Attack, Release, which never acted on plugin audio) drive the plugin's first four editable parameters. Per L3, the Reverb and Delay knobs drive the plugin's own reverb and delay parameters when it has them (matched by title), and the app's send for that knob is then off so the effect is not doubled; a plugin without one keeps the app's send. Layer volume and pads volume keep their current meaning.
- S2. "Se debe poder leer el nombre del efecto seleccionado para mostrar eso en la capa": when the plugin exposes its selected program (IUnitInfo program list / a `kIsProgramChange` parameter), the layer shows that name beside the plugin's name. When it exposes none, nothing is invented.
- S3. "poder leer que knobs tiene y que se puede editar de cada sonido, ademas de cuales son sus valores default": the helper reads each parameter's id, title, units, step count, default and current value and display text; the knob labels and the MPK screen show the parameter's name and the plugin's own display text, and a reset puts the plugin's default back.
- S4. A knob edit reaches the plugin's processor and controller (its window follows) and is saved in the layer's plugin state; edits in the plugin's own window move the on-screen knobs.

## Tasks

- T1 (S2-S4 helper, delegated savvy-careful): `params` / `param` commands, events, `native/test/params.cjs`. Done: smoke, state, params pass on mda.
- T2 (S1-S4 app, planned after T1's probe): main-process checks, bridge, rack, knob mapping, labels, layer name, docs. Status: pending.

## Log

- L1 (2026-12-02, user): "Funciona bastante bien, pero los knobs cuando se selecciona un elemento del plugin no se configuran para cambiar la config del plugin, podrías intentar o investigar como se puede leer e interactuar con los elementos del plugin? Se debe poder leer el nombre del efecto seleccionado para mostrar eso en la capa y tambien poder leer que knobs tiene y que se puede editar de cada sonido, ademas de cuales son sus valores default. Investiga si se puede hacer todo esto y si es posible, comienza la implementación, al menos de lo que sea posible"
- L2: engine.ts applies tone/resonance/attack/release per synth or sampled voice only (`channel.shape`), so on a plugin channel those four knobs do nothing today; reverb and delay are channel sends and do act on plugin audio. Hence S1's choice of knobs.
- L3 (2026-12-02, user): "Reverb y delay deben ser leídos del plugin, no se están aplicando a los plugins actuales". Code check: `PluginRack` outputs into `engine.channelInput(channelId)`, which feeds the channel's reverb and delay sends, so the app's sends are wired to plugin audio; not checked by ear. S1 rewritten so those knobs drive the plugin's own reverb and delay.
- L4 (probe, helper T1): mda Piano 15 params / 12 editable, program "mda Piano"; mda JX10 31 / 24, program "5th Sweep Pad" (52 programs); Studio Instrument Collection 2153 params, 72 editable ("Keys - Macro 1..8", then per-pad Level/Pan/Pitch/Filter, the rest "MIDI CC n|m"), no program list and no program-change parameter, so its selected sound cannot be read through VST3. No probed plugin has a parameter titled reverb/verb/room/delay/echo, so per S1 those knobs keep the app's sends on them. mda's defaults are flat per parameter, not the program's. Studio Instrument Collection re-sends ~60 values through `param` about 1 s after `loaded`. The load now hands the component state to the controller (mda read 0 for every value without it).
