# AGENTS.md

Guide for AI agents and new contributors working on Compas, a desktop looper and learning app for the Akai MPK mini IV. Read this before changing code. User-facing documentation is in [README.md](README.md).

## Quick path

1. `npm install`
2. `npm test` and `npm run build` must both pass before and after your change.
3. Put logic in `src/core` with a test. Keep browser APIs out of that folder.
4. Run the app (`npm run app`) and exercise what you changed. Tests do not cover audio, MIDI hardware or the UI.

## Commands

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests (Vitest): `src/core/core.test.ts` plus focused files beside the code (`src/core/*.test.ts`, `src/lessons/*.test.ts`, `src/state/*.test.ts`) |
| `npm run build` | `tsc --noEmit`, then the Vite bundle into `dist/` |
| `npm run dev` | Renderer dev server on port 5183 |
| `npm run app:dev` | Electron pointed at the dev server (start `npm run dev` first) |
| `npm run app` | Build, then open Electron on `dist/` |
| `npm run dist:win` / `npm run dist:mac` | Installer into `release/`. The mac target must run on a Mac |
| `cmake -S native -B native/build -A x64 [-DCOMPAS_TEST_PLUGIN=ON]`, then `cmake --build native/build --config Release` | The VST3 helper (needs `git submodule update --init`). The option also builds Steinberg's mda sample instruments |
| `node native/test/smoke.cjs <helper> <mda.vst3>` | Smoke test of the helper: scan, sample-accurate note, every block back, `alloff`, editor flag |
| `node native/test/state.cjs <helper> <mda.vst3>` | Plugin state: two instances of one plugin keep two states and two sounds, a bad state is refused, unloading one leaves the other playing |
| `node native/test/params.cjs <helper> <mda.vst3>` | Plugin parameters: the list with titles, defaults, values and texts, the selected program, `param` reaching the controller and the processor and echoed with its text, a reset to the default, bad ids and values ignored |
| `node native/test/midi.cjs <compas-midi-host.exe>` | MIDI helper (Windows, no device needed): ports on connect, pings answered after bad input, release, quit, and exit when its parent process is gone |
| `cmake --install native/build --config Release --prefix native/out` | Stages both helpers and the SDK license; `extraResources` ships `native/out` as `resources/vst-host` |

CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm test` and `npm run build` on every pull request and on pushes to `main`. Node is pinned to one major version in `.nvmrc`, which both that workflow and the release workflow read through `node-version-file`; the lock file must be written by the npm that ships with that version, or `npm ci` fails. Releases are built by `.github/workflows/release.yml` when a GitHub release is published: it sets the version from the tag, runs the tests, packages Windows and macOS and attaches the installers. Keep the installer file patterns in that workflow in step with `artifactName` in `package.json`. Windows releases also need `latest.yml` (uploaded after the installer) and the `.blockmap`, or the background updater finds nothing.

There is no linter or formatter configured. Match the surrounding style: no semicolons, single quotes, 2-space indent, lines up to about 150 columns.

## Architecture

```
electron/main.cjs        Window, navigation lock, MIDI + SysEx permission, updates (electron-updater on Windows, release lookup on macOS)
electron/preload.cjs     The renderer's only bridge to main: app version, the app's own updates, VST3 plugins, the sound folder
electron/sounds.cjs      The player's sound folder (userData/sounds.json), its scan, and the checked reads of its files
electron/soundFolder.cjs The sound folder without Electron: what it holds, which file a request may read (tested)
electron/midi.cjs        MIDI on Windows: starts compas-midi-host, restarts it when it exits or stops answering, passes checked messages
electron/midiHost.cjs    The MIDI helper without Electron: what the page may send, what the helper reports, the supervised process (tested)
electron/plugins.cjs     VST3: scan cache and chosen folder (userData/plugins.json), the serve helper, one MessagePort per instance
electron/vst.cjs         VST3 without Electron: folder search, scan, the helper's framed protocol, renderer message checks (tested)
native/                  compas-vst-host, the C++ helper that loads VST3 plugins (Steinberg SDK submodules in native/vst3sdk),
                         and native/midi, compas-midi-host, the WinMM helper that owns the MIDI ports on Windows
public/plugin-stream.js  AudioWorklet that plays one plugin instance on the audio clock
src/core/                Pure TypeScript. No DOM, no Web Audio, no Web MIDI.
  theory.ts              31 scales (the MPK's 19, then 12 more), chord qualities, key maps, snapping to scale
  arp.ts                 Arpeggiator: modes (new ones are appended; saved ids must stay valid, `validArp` checks them), divisions, swing, pattern steps
  loop.ts                Loop notes, quantize, windowed scheduling, edit ops, MIDI file export
  mapping.ts             MIDI parsing, control mapping, MIDI learn, device SysEx reports
  clock.ts               MIDI clock: tempo from pulses, phase lock, clock outputs by port role, MIDI metronome notes
  midiOut.ts             A layer's or Groove track's external MIDI output: validation, note bytes, which ports it may use
  display.ts             Messages that draw on the MPK's own screen, and the screen themes (`SCREEN_THEMES`; `default` is the original colours and must stay byte-identical; the `screenTheme` setting picks one for the three rows, pad lights are not themed)
  coach.ts               Lesson scoring and the next-step suggestion rules
  lesson.ts              Pure lesson step logic: echo rounds, count and attempt progress, merged timing results
  samples.ts             Sample zones: which recording, layer and playback rate play a note (key and velocity ranges first)
  userSounds.ts          SFZ and Decent Sampler files read into sample zones; `user:<path>` sound ids
  update.ts              Update state: latest-release check per platform, background updater events
  presets.ts             Starter loops by genre, described as drum grids, chord symbols and figures
  groove.ts              The Groove view's song: tracks, parts, arrangement, position (Part / Song), events per window, validation and migration
  wheelFx.ts             Mod wheel performance effects (strum, swell, shimmer, density, stutter): pure transforms of notes, times and velocities
  plugins.ts             Plugin sound ids (`vst3:<class id>`), the library setting, picker tabs, encoder choices
  *.test.ts              Tests for the above: `core.test.ts` and one file per module that needs its own
src/audio/
  engine.ts              Synth and sampled voices, drums, FX. Works on any BaseAudioContext
  sounds.ts              Instrument and drum kit definitions (data)
  samples.ts             Loads the bundled recordings, and the player's own, per bank, shared by the live and export engines
  userSounds.ts          The sound folder's list, and reading a user bank through the bridge
  sampleBanks.ts         Generated by scripts/samples/build.py: which recording plays which note
  pluginRack.ts          One worklet and helper instance per channel playing a plugin; opens and closes them with the tracks
src/state/
  store.ts               Zustand store: all app state, persistence
  performer.ts           Transport, scheduler, recording, undo, MIDI input, export
  updates.ts             Talks to the main process about the app's own updates and feeds the update state
  deviceDisplay.ts       Keeps the MPK screen and pad lights in step with the store
  plugins.ts             Plugin list, folder and rescan through the bridge; attaches the rack to the live engine
  midiHelper.ts          The MIDI helper's ports through the bridge, shaped like the part of Web MIDI the performer uses
  padLook.ts             What each pad does and how it looks, in the loop views and in Groove: drums, chord pads or step edit (`padPlay`)
src/lessons/
  lessons.ts             Lesson content (data, English + Spanish)
  runner.ts              Runs a lesson step and decides pass or fail
src/i18n/strings.ts      Every UI string, in `es` and `en`
src/ui/                  React views: Controller, Loop, Groove, SidePanel, Learn, Setup
  hardware.ts            Hooks that say whether the MPK, not the app, owns Scale, Chord and key
  pads.ts                Hook that builds the pad context (labels, colours, play mode) for the on-screen pads
  Info.tsx               The small "i" button that opens an explanatory note
```

### How a note travels

1. Input arrives from MIDI (`handleMidi` in `performer.ts`; through the MIDI helper on Windows, Web MIDI elsewhere), the on-screen controller, or the computer keyboard.
2. MIDI is decoded by `parseMidi`, then `resolve` in `core/mapping.ts` turns it into a meaning: key, pad, knob, action, shift, encoder.
3. `keyDown` / `padDown` apply octave, scale, chord and arp when the input is on-screen (or when `processMidi` is on), sound the note through `Engine`, and record it if recording.
4. `performer.ts` emits a `PerformEvent`. The lesson runner listens to these to validate steps.
5. The scheduler (`tick`, every 25 ms, 120 ms lookahead) plays the loop, metronome, arpeggiator and note repeat at exact audio-clock times.

### Rules that keep it working

- **Timing uses the audio clock.** Schedule with `AudioContext.currentTime`, never `setTimeout`, for anything audible.
- **`src/core` stays pure.** If a function needs `document`, `AudioContext` or `navigator`, it belongs in `src/state`, `src/audio` or `src/ui`.
- **State lives in the store.** Non-serializable things (audio nodes, MIDI ports, timers, undo stacks) live in module scope inside `performer.ts`.
- **Hot paths skip React.** Scheduled notes light pads and keys by toggling a class on `[data-pad]` / `[data-key]` elements (`flash` in `performer.ts`). The playhead is moved in a `requestAnimationFrame` loop.
- **Every edit to recorded notes is one undo step.** Call `pushUndo()` before changing `tracks[].notes`. The undo snapshot holds the whole layer list, so adding and removing layers undo too.
- **Layers.** The loop has any mix of pad layers (`kind: 'drums'`, a kit) and keys layers, at least one of each and at most `MAX_LOOP_TRACKS` (`addLayer`, `removeLayer` in `core/loop.ts`; a new layer goes after the last of its kind). Never index `tracks` by position: `drumTrack` is the armed pad layer (`armedPads`, which the pads play and record on) and `armedTrack` the armed keys layer, each falling back to the first of its kind. Groove tracks work the same way (`addGrooveTrack`, `removeGrooveTrack`, at most `MAX_GROOVE_TRACKS`, one drum and one synth track at least); adding or removing one changes `parts[p].steps` and `parts[p].knobs` in every part at the same index. A Groove drum track id is never `drums` (`groove:drums` is the kit's channel). The caps keep plugin instances under the helper's 32.
- **Groove is separate data.** The Groove view has its own song (`state.groove`) and engine channels (`groove:drums`, `groove:<track>`). In that view Play, Record, the pads, keys, knobs and encoder work on the song; never let it write to `tracks`. Save song (`saveSong`) also stores it under `groove`, and `openSong` restores it only when the file has a valid one (`validateGroove`).
- **Groove parts.** Steps live per part (`parts[p].steps[track]`, 64 per row), and so do the knobs (`parts[p].knobs[track]`, see Groove knobs); kit, sound and mute stay per track for the whole song, because plugin instances and `pluginStates` are keyed by channel. `groove.part` is the part being edited and the one Part mode plays; `song` is the arrangement (never empty). Every mapping from an absolute sixteenth to a part and step goes through `positionAt` (scheduler, pad lights, live recording, playhead); do not add another `% length`. Follow is applied in `grooveNow`, called from the view's animation frame, so the page and part change when a step is heard, not when it is scheduled. `validateGroove` turns a pattern saved before parts (`length` and `tracks[].steps`) into part A, and knobs saved on the tracks (`tracks[].knobs`, before they were per part) into every part's; keep both paths. In Groove, the encoder push turns the page, SHIFT + push the part, LOOP switches Part / Song.
- **Held notes in Groove.** A synth note is held instead of played again on a step when the nearest step before it in the same part still sounds that note (its gate reaches this step) and this step is not `split` (`heldNotes` in `core/groove.ts`). `grooveEvents` gives the note one event at its first step with the length of the whole run (`heldLength`); only shared notes of a chord are held. Ties never cross the start of a part, so a hold lasts at most one pass and edits (Split, Clear step, mute) are heard on the next pass. The Split / Tie button toggles `split` (`toggleSplit`) when `sharedNotes` is not empty; the grid draws a run as one bar (`linksOf` in `Groove.tsx`). Drum steps never tie.
- **Groove knobs.** Every Groove track, drums included, has its own seven knobs in each part (`grooveKnobs(groove, track, part)`: that part's, else its sound's or kit's defaults, never the loop's `knobs`), and the knobs act on the selected track (`grooveKnobIndex`) in the part being edited (`setPartKnobs`); the keys play `grooveSynthIndex`. A new part, empty or a copy, starts on a copy of the knobs of the part it copies, else of the part being edited (`addPart`); after that each part is edited on its own. Sync track / Sync all (`syncGrooveKnobs`, `syncKnobs`) copy the edited part's knobs of the selected track, or of every track, to all other parts, as one undo step. Song-wide edits (a new sound, a new kit's reverb) change every part from its own knobs (`mapTrackKnobs`). The live engine has one part's mix: the edited part, except while Song mode plays, where the scheduler moves it to each part's knobs where `partChanges` says a part starts (volume and sends on the audio clock; the shape before that part's notes are scheduled, since a note reads it then), and Stop puts back the edited part's; the Groove WAV export does the same offline. On a plugin track the knobs a plugin parameter takes (`knobParams`) are not per part: the plugin state is their source of truth and it is one per channel; its volume knob, and Reverb or Delay when the plugin has no parameter for them, are. Pads vol in Groove is the selected track's volume. Drum tracks play on their own channels (`groove:<track id>`, `grooveDrumHit`) so volume, sends and shape are per track; the engine shapes drum hits from the channel's knobs (`drumShaper`), and neutral knobs leave them untouched. A plugin kit stays one instance on `groove:drums`: there a track's volume scales its velocity and the mapped macros are shared by the drum tracks.
- **Mod wheel effects.** A keys layer or Groove synth track may set `wheel` (`WheelMode` in `core/wheelFx.ts`; absent means `mod`, plain modulation, and the validators drop `mod` and unknown values). When it is not `mod`, `applyWheel` in `performer.ts` stops sending the wheel to the engine as vibrato and `liveFx` applies the effect to notes played live on that channel: Strum delays chord notes (`noteOn` takes a time), Swell scales velocity and ramps the channel's gain on the audio clock (`Engine.swell`, ending at the level `setVolume` last set), Shimmer plays echoes with `playNote`, Density speeds up the arp division in `runArp`, Stutter restrikes the held notes every slice in `runStutter`. Effects act on live keys only, not on recorded notes or the loop's playback. Glide is not implemented (it needs engine pitch work). The setting is one undo step (`setLayerWheel`, `setGrooveWheel`).
- **MIDI clock.** `clockSource` (`core/clock.ts`) is `internal` or `follow`. Internal is what the app always did: with `clockOut` on, `play` / `stop` send Start / Stop and `runClock` sends 24 pulses a beat on the audio clock (MIDI timestamps from `midiTimestamp`); with it off, a clock coming in only moves the tempo display (`clockBpm`), and Start, Stop and Song Position are ignored. Follow sends no clock (it would go back to its source); `clockPulse` sets the tempo from the least-squares slope of the last two beats of pulses (`pulseTempo`, whole BPM with a 0.6 hysteresis, `nextTempo`) and, once a beat, moves `transport.t0` toward the pulse count (`phaseShift`: a quarter of small errors, a jump past a sixteenth, which also restarts the scheduler window from now), so a tempo that is not a whole number does not drift. Start plays from 0, Continue from `followCue` (the last Song Position, `parseMidi` type `position`, or where Stop left it) through `play(false, fromBeat)`, Stop stops; the transport runs `START_LEAD` (0.08 s) behind the pulses, as a local Play runs behind the button. Clock and transport are taken from one input only (`fromClockInput`: the first that sends, until it is silent for 0.5 s). `clockOutTo` picks the outputs by port role (`clockPorts`: `performance` is today's set, any non-MPK device included; `din` the MPK's port 5; never the control ports). `metronomeMidi` sends the click as notes 76 (bar) / 77 on channel 10 to those outputs, on the click's time. Not verified with an external clock source or on a device.
- **MIDI out per layer.** A loop layer (`Track`) or Groove track may have `midiOut: { port, channel, mode }` (`core/midiOut.ts`): the port by name, never id, channel 1-16, `external` (only MIDI) or `both`. `validMidiOut` checks it in `validateTrack` and `validateGroove`; a missing or malformed one is no field, so older saves and songs load unchanged and the song `version` stays 2. Every note a layer plays goes through `playOn`, `startOn` / `stopOn` and `drumOn` in `performer.ts` (loop and Groove scheduling, live keys and pads, arp, wheel effects, previews; never the WAV exports): the engine sounds it unless the mode is `external`, and `sendOn` sends a note on to the port, stamped from the audio-clock time (`midiTimestamp`). A pad hit is note `drumNote(pad)` (36 + pad) held `DRUM_GATE_SECONDS`, at the hit's velocity, not the app's mix level. Note offs are never stamped ahead: `sentNotes` keeps each sent note and `runMidiOut` (every tick) sends the offs that fall within the lookahead (the helper caps a delay at 2 s), ends at once the notes of a layer that was muted or soloed away (loop and pattern notes only), removed, or given another port or channel, and forgets the notes of a port that went away. Stop and `disconnectMidi` end every sent note. An off is always stamped after its own on (`releaseSent`), since an on already sent ahead cannot be recalled, a new note on the pitch still sounding (or ending right there) on that channel ends the old one first, 2 ms before (`OFF_GAP`: the helper rounds delays to whole ms), and two notes of one pitch and channel at the same moment are sent as one. The port is looked up by name at send time among the outputs that are not the MPK's control ports (`findOutPort`), so a song file cannot aim notes at the DAW port; a port that is not connected is skipped, and the layer menu shows it as not connected. Sustain, bend, modulation and pressure are not sent. Changing it is one undo step (`setLayerMidiOut`, `setGrooveMidiOut`). Not verified with a second MIDI device or a loopback port.
- **Project files.** `saveSong` writes `<kind>.compas` (JSON, `format: 'compas-song'`, `version: 2`, `kind: 'loop' | 'groove'`), and `openSong` switches to that view; older `.compas.json` files have no kind and open in the current view.
- **One engine, two modes.** Guided and Pro share all logic. Pro only shows more controls. Do not fork behaviour by mode.
- **Key map.** `keyMap` (`snap`, `white`, `chromatic`; persisted, unknown values load as `snap`) is applied in `keyDown` through `mapKey` in `core/theory.ts`, only where the app owns the scale (same rule as Scale and Chord). `white` anchors C4 on the root nearest to it and silences black keys. New scales and chord types are appended to `SCALES` and `CHORD_TYPES`; never reorder them, saved settings and loops use the ids.

## VST3 plugins

Third-party instruments run in `compas-vst-host`, a separate process, never in Electron: a plugin that crashes or prints to stdout cannot take the app down. VST3 only (AAX is Pro Tools only; VST2 cannot be licensed by new hosts).

- **Scan.** `electron/plugins.cjs` looks in the default folders (`defaultFolders` in `vst.cjs`) and one user folder, chosen with a dialog in main. Each `.vst3` module is scanned by its own short-lived `--scan` run, so a broken one only fails itself; results are cached by size and mtime in `userData/plugins.json`; a failed module stays cached until it changes or the user presses Search again, which rescans failures too. Only classes whose subcategories contain `Instrument` are listed.
- **Serve.** One `--serve` helper per session takes line commands on stdin: `load <inst> <rate> <block> <classId> <path>`, `note <inst> <frame> on|off <pitch> <vel>`, `cc <inst> <frame> <ctrl> <val>` (64 sustain, 1 mod, 129 pitch bend), `alloff <inst> <frame>` (releases held notes and drops notes scheduled from that frame on), `render <inst> <frame> <frames>` (at most 4096 frames, `MAX_RENDER_FRAMES`), `tempo <bpm>` (shared by every instance), `editor <inst>`, `getstate <inst>`, `setstate <inst> <base64>`, `params <inst>` (the parameter list and selected program), `param <inst> <frame> <id> <value>` (a normalized value), `unload <inst>`, `quit`. Events about parameters: `params`, `param` (the plugin changed one itself, coalesced to one per 30 ms, or the echo of a `param` with the plugin's text for it) and `paramsChanged` (ask again); the protocol comment in `main.cpp` has the fields. `load` and `unload` run on the helper's main thread, so other instances keep rendering meanwhile; a load that takes over 30 s restarts the helper. A plugin that takes the helper down (or hangs) twice while loading is not opened again until the next Search again (`CrashGuard`). Replies are framed: uint32 LE length, a type byte (1 JSON event, 2 audio), the payload; audio is `inst`, `frames`, `int64 frame`, then left and right floats.
- **One instance per layer, one module per plugin.** Every channel playing a plugin has its own instance, so two layers on one plugin keep two sounds; a shared multitimbral instance would break per-layer volume, mute and solo, and few plugins support it. Instances of one plugin share its loaded module (`moduleFor` in `main.cpp`): each module runs its exit code when released, which must never happen under another live instance. `native/test/state.cjs` checks both.
- **Plugin state.** A state is base64 of `uint32 LE` length + the component's `getState`, then `uint32 LE` length + the controller's. `setstate` restores in the SDK hosting order (component, controller's `setComponentState`, controller). The helper emits `changed` once when the plugin reports an edit, a restart or `setDirty`; main waits a second (`STATE_SETTLE_MS`), reads the state and sends `{ type: 'state', inst, state }` to the page, and does the same when an editor closes. The renderer keeps `pluginStates` (channel id -> plugin sound + state) in the store, persisted and inside song files (`saveSong` reads every open plugin first with `capturePluginStates`); `PluginRack` opens a channel from its state, and `openSong` reopens every plugin. A state belongs to its plugin: a channel that changes sound drops it (`keepPluginStates`). States over `MAX_STATE_CHARS` (4 MiB of base64, in `vst.cjs` and `core/plugins.ts`) are not kept, and a save that does not fit in storage is written again without the states. A plugin may load a restored sound in the background: AIR's Studio Instrument Collection answers `restored` at once, then reads back its empty `<none>` preset for about a second and raises no `changed` once the preset is in. So main keeps a `RestoreWatch` (`vst.cjs`) for each instance opened from a state: until the plugin reads that state back byte for byte, or `RESTORE_SETTLE_MS` after `restored`, `pushStateSoon` reads again instead of reporting and `plugins:state` (what `saveSong` reads) answers the given state. Without it the `<none>` read replaced the saved sound, and the next restart opened the default.
- **Knobs on a plugin.** Parameters a knob may take are `automate && !hidden && !readOnly && !program && !bypass` (`isEditableParam`). On a layer or Groove synth track playing a plugin, Tone, Resonance, Attack and Release (which act only on the app's own voices) drive its first four editable parameters in plugin order; Reverb and Delay drive the first editable parameter titled like `/reverb|verb|room/i` or `/delay|echo/i`, else the editable parameter titled `Macro 8` (Reverb) or `Macro 7` (Delay), shown under the knob's own name (AIR's instruments expose only eight macros and put Delay and Reverb on the last two; a user decision of 2026-12-03 over choosing a parameter per knob), and that channel's app send for the knob is then 0 so the effect is not doubled; without one they keep the app's sends. The volume knobs never change. `knobParams` in `core/plugins.ts` is the mapping. The values are not in the store: the plugin state is their source of truth. `PluginRack` keeps each channel's list (asked after the load or restored state and on `paramsChanged`, updated by `param` events, dropping echoes of older values while a knob turns, `staleEcho`), and the store gets only `pluginParams` (channel id -> program and the parameter on each knob), throttled to one write per 50 ms and never persisted. `setKnob` sets the parameter (quantized to its steps from an unquantized position kept in `performer.ts`, `knobPosition`), `resetKnob` puts the plugin's default back, and the screen shows the plugin's own text. A knob edit reaches the saved state through `changed` like any other plugin edit. The layer name shows the selected program when the plugin names one.
- **Pads.** A drum layer or Groove kit whose sound is a plugin plays pad `i` as note `36 + i` (`drumNote`) with a 0.2 s gate through `Engine.playNote`; `kitById` gives it the General MIDI drum names and colours. The player's own audio files on a pad still win.
- **stdout belongs to the protocol.** Plugins print to stdout (the mda samples do under load). The helper keeps a private copy of fd 1 for frames and points fd 1 and the Win32 stdout handle at stderr before loading anything. Never write to stdout in the helper.
- **Audio path.** Frames are `AudioContext` frames. `public/plugin-stream.js` asks for 256-frame blocks `lead` (2048) frames ahead and plays each on its own frames, so loop notes sent ahead land on their sample and live notes are about `lead` late. A late block is dropped (silence, never drift). Notes and parameter edits go worklet → MessagePort → main (`commandFor` checks every field) → helper; audio comes back the same way. Parameter events come back through `plugins:event` to the page that owns the instance, after `paramEvent` in `vst.cjs` keeps only known fields (strings cut to 64 characters, numbers clamped, at most 512 parameters).
- **Security decision: the preload bridge is wider.** `window.compas.plugins` lets the renderer list plugins, rescan, choose or clear the folder, open (optionally from a saved state), close and show the editor of instances, and read an instance's state. Parameter edits travel on an instance's own audio port as numbers (an integer id and a value in 0..1), and parameter names and texts come back as checked data; the bridge itself did not grow for them. The renderer names plugins by class id only; a state is opaque base64 that main checks for form and size (`isState`) and the helper only hands to the plugin's own `setState`, so a song file's bytes reach third-party plugin code: a plugin that crashes on a bad state takes down only the helper; paths, the folder dialog and helper commands stay in main, every number is range-checked, an instance belongs to the page that opened it, and at most 32 run. Keep it that way: never pass a path or a raw command through the bridge.
- **Engine.** A sound `vst3:<class id>` routes `noteOn`, `playNote`, sustain, bend and mod to `PluginRack`; `allNotesOff` sends `alloff` to every channel, `cancelGroup` only to the channels that group played on. Once the plugin scan is ready and any layer, Groove track or kit uses a plugin, `performer.ts` starts the engine without waiting for a note, so the rack opens those plugins (and their windows and knobs are ready) at startup and when a layer takes one; Electron needs no gesture for audio. The rack sends the song tempo, and a channel whose plugin fails to open waits 5 s before trying again; the reason shows beside the sound and in Setup (`pluginFailures`). The loop's WAV export builds an engine without a rack, so plugin layers are left out of it. Groove's (`exportGrooveWav`) renders each plugin track offline instead: `renderPluginOffline` opens a separate instance from the channel's state, sends every note up front and pulls 2048-frame blocks as fast as the helper renders them (no speakers, live instances untouched), then mixes the result into that channel of the `OfflineAudioContext`; a plugin that does not open is left out and named to the user. Before the notes it warms the instance up: AIR's instruments load their samples in the background after `load`, and a note that starts meanwhile stays silent, so a probe note restarts every 8 blocks until a block sounds (at most 30 s), then fades for 3 s and the song renders from a later frame (checked against AIR Studio Instrument Collection through the helper: sound after about 2.5 s). If the helper exits, main broadcasts `stopped`; the rack drops its channels and the next note opens them again.
- **Packaging.** CI builds the helper on Windows (with the smoke test) and macOS (universal, build only). The release ships the x64 helper in both Windows installers (on Windows on ARM it runs emulated and loads x64 plugins, which most vendors ship) and one universal helper on macOS. electron-builder signs it with its default entitlements, which already include `disable-library-validation` (the helper loads plugins signed by other teams); the app sets no entitlements file of its own.
- **Verified on Windows on ARM (x64 helper, emulated)** with Steinberg's mda Piano: scan, tabs, live notes, loop playback, Stop, crash recovery, editor flag, quit, and the packaged layout (`electron-builder --dir`). **Not verified:** any macOS build or signing; editing inside a plugin's window beyond opening it (AIR Studio Instrument Collection, several instances; the first window of a session used to open behind the app, which `focus` in `ui_win32.cpp` now raises through the topmost band); the AIR DrumSynth and Studio Instrument Collection plugins load but render silence, cause not diagnosed; Groove synth tracks on a plugin were not played; the Groove WAV's offline plugin render was run against the helper from node, not inside Electron. Pads on a plugin and per-layer states across a restart were checked in Electron with mda Piano and mda JX10; the state push after an edit in a plugin's own window was not (the mda instruments have no window). Knobs on plugin parameters were checked against mda Piano and JX10 through the helper and main's checks (`params.cjs`, names, texts, echoes) and in unit tests; not in Electron, not by ear, not on the MPK's screen, and not with a plugin window following a knob.

## MIDI on Windows

Chromium's Web MIDI on Windows with Windows MIDI Services (Windows 11 26H2, `wdmaud2.drv`) freezes the whole page that holds a MIDI session when a device is unplugged, with no app code running; a minimal Electron app froze the same way (decision log L73). So on Windows the page never calls `requestMIDIAccess`: `compas-midi-host` (`native/midi/main.cpp`), a small WinMM process, owns the ports. macOS, and a dev checkout without the helper built, keep Web MIDI.

- **Helper.** Line commands on stdin (`connect`, `release`, `send <port> <delayMs> <hex>`, `ping <n>`, `quit`), JSON lines on stdout (`ready`, `ports`, `midi`, `pong`); the comment at the top of `main.cpp` has the fields. It opens every input and output and re-lists the devices every 500 ms. When they change it opens what is new and closes what went away, but never closes a port that still works: a port whose device reported a close, or whose send failed, is opened again. It tries a port another program holds again every 2 s, again without touching the open ones (closing them dropped note-offs). Under Windows MIDI Services the MPK's ports are shared, so two programs can both open them and the busy path was not seen on the device. Port ids are `in:<name>#<n>` / `out:<name>#<n>`, stable across a replug although WinMM's indexes shift. Every WinMM call that opens, closes, lists or sends runs on one worker thread, so a `pong` means WinMM is answering; input reaches a callback that only posts it to the input thread (a WinMM callback may call almost nothing), which re-adds the SysEx buffers.
- **Supervision.** `electron/midi.cjs` pings every second and kills a helper that has not answered for 4 s; a helper that exits is started again after 1 s while the page wants MIDI. The page sees every port go first, which releases what the device held (`releaseDevice`), then the new list.
- **No orphans.** On quit (and quit to update) main holds `will-quit` until the helper has given the ports back and exited, and kills it after 1.5 s. The helper also ends itself when stdin closes or when the process named by `--parent` (main) is gone, with `TerminateProcess`, so a stuck driver cannot keep it alive. `native/test/midi.cjs` checks both.
- **The page's side.** `helperAccess` in `src/state/midiHelper.ts` turns the helper's reports into the part of `MIDIAccess` the performer uses (`AccessLike`), so `performer.ts` and `deviceDisplay.ts` work the same on both paths. A send with a MIDI timestamp becomes a delay from now.
- **Security decision: the bridge carries MIDI.** `window.compas.midi` lets the page list, connect, release and send. Per-layer MIDI out and the MIDI metronome use it as it is: one short message per send. Main sends only to an output the helper reported open, only one whole short message, one Akai SysEx (`F0 47 00 5D`) with an id the app uses (`10`, `14`, `19`, `1C`, `70`), or the universal identity request `F0 7E 7F 06 01 F7` (compared byte for byte; nothing else of the `7E` family), at most 4096 bytes, with a delay clamped to 0..2000 ms (`sendCommand` in `midiHost.cjs`). Keep it that way: never pass a raw command or a path through it.
- **Verified** on Windows 11 26H2 with the MPK mini IV through a WinMM probe in its own process: three unplugs and two replugs, every close under 1 ms, ports reopened in under 0.1 s, messages flowing again. The app on the helper: see the decision log.

## The player's sound folder

- **What it reads.** One folder, chosen in Setup and kept by main in `userData/sounds.json`. `scanSoundFolder` lists `.sfz` and `.dspreset` files as instruments and folders of audio files (WAV, FLAC, OGG, MP3, what Chromium decodes; not AIFF) as kits of their first 16 files; a folder inside an instrument's folder holds its samples and is not offered as a kit. The scan is bounded (depth 8, 2000 folders, 2000 sounds) and reports `truncated`.
- **Ids.** A sound is `user:<path inside the folder>`; a kit's path ends in `/`. They are saved in tracks and song files like any sound id. When the folder no longer holds one, `instrumentById` and `kitById` fall back as for any unknown id.
- **Loading.** Like the bundled banks, through `loadBank`: `readUserBank` asks main for the definition, `parseSfz` / `parseDecentSampler` turn it into zones, and each file is read through the bridge and decoded into the shared buffer cache. A user bank keeps the recordings that load and drops the rest. A new scan forgets every user bank (`forgetUserBanks`). Zones from these files carry key and velocity ranges, and `pickZone` honours them before the nearest root; the bundled banks have none and keep their layer split.
- **Security decision: the bridge reads files.** `window.compas.sounds` lists the folder, chooses, clears and rescans it, and reads two things: the definition of a listed instrument (`definitionFile`, at most 2 MB) and an audio file a listed sound names relative to its own folder (`resolveSoundFile`). Main resolves every request itself and refuses anything that is not an existing audio file inside the folder, after following links, or over 200 MB. The renderer never sends an absolute path, and never reads a file of any other type. Keep it that way.

## MPK mini IV protocol

The User Guide does not publish these. They come from Akai's control scripts for FL Studio and Ableton Live and from captures on a real device. Constants live in `src/core/mapping.ts` and `src/core/display.ts`.

**Ports.** The device exposes five. Port 1 carries performance data. Ports 2 to 4 carry control data. Port 5 is the DIN output. `portRole()` classifies them by name.

| OS | Performance | Control | DIN |
| --- | --- | --- | --- |
| Windows | `MPK mini IV` | `MIDIIN2..4 (MPK mini IV)` | `MIDIOUT5 (MPK mini IV)` |
| macOS | `... MIDI Port` | `... DAW Port`, `... Plugin Port`, `... Software Control Port` | `... Din Port` |

**DAW mode controls.** Control ports, channel 1, Control Change, value 127 on press.

| Control | CC | Notes |
| --- | --- | --- |
| Knobs 1 to 8 | 24 to 31 | Relative, two's complement: `value >= 64` means `value - 128` |
| Encoder turn / push | 14 / 13 | Turn is relative, same encoding |
| SHIFT | 17 | 127 down, 0 up |
| UNDO, LOOP, PLAY, RECORD, OVERDUB | 73, 74, 76, 77, 78 | |
| − / + | 80 / 81 | |
| TAP TEMPO | 82 | |
| Pads | notes 36 to 51, channel 10 | Performance port. Bank A is 36 to 43 |

The same control message can arrive on more than one control port. `isEcho` in `performer.ts` drops the copy. The DIN port repeats some messages too (at least sustain), so `resolve` ignores knobs there. Pad pressure and program changes are only taken from the pad channel. A held pad sends polyphonic pressure for its own note (`A9 <note> <value>`, captured: 65, 102, 119, 121 while held, 0 just before the Note Off). `padPressure` in `performer.ts` keeps it per pad: a held chord pad follows it in level (`pressureGain` in `core/pressure.ts`; plugins get it as controller 128, channel aftertouch), and a held drum pad's note repeats take it as velocity.

**SysEx.** Frame: `F0 47 00 5D <id> <lenHi> <lenLo> <payload> F7`.

| Direction | Id | Payload | Meaning |
| --- | --- | --- | --- |
| Device to app | `2A` | `00` / `01` / `02` | Pad mode: Notes / Prog Chng / CC# |
| Device to app | `3A` | `00` / `01` | Pad bank A / B |
| Device to app | `3B` | one byte | Octave, raw. Centre assumed 4, self-corrects from played notes |
| Device to app | `6A` | `00 25 xx` / `00 21 xx` | Chords / Scales mode changed. Same message for on and off, so the app toggles |
| Device to app | `19` | empty | Asks who owns the screen. Reply with `19` + `02` + screen id |
| App to device | `1C` | owner + 16-byte id | Take the screen (`02`) or give it back (`00`) |
| App to device | `10` | font, line, ASCII, `00` | Text for a row |
| App to device | `14` | font, line, justify, fg, bg | Row colours, each as 5-6-5 (`r*31`, `g*63`, `b*31`) |
| App to device | `70` | pad, two RGB colours | Pad light. Each channel 0-255 as two 7-bit bytes. From Akai's MPK Play web tool. Works on the DAW port (`MIDIOUT2`), checked on a device; ports 3 and 4 did nothing. The second colour is untested. `deviceDisplay.ts` paints `padColorsOf` and flashes `PAD_LIGHT_HIT` |
| App to device | `F0 7E 7F 06 01 F7` | none (universal identity request) | Asks who the device is, once per connection, on the DAW port. The reply `F0 7E <dev> 06 02 47 <family 2> <model 2> <version 4> ...` gives the firmware version, shown in Setup (`parseIdentityReply`). The layout is from OPEN MPK4's source (`odd/plans/open-mpk4-source-notes.md`); a reply from a real MPK mini IV was never captured, so the stock device may answer differently or not at all |

**OPEN MPK4 firmware.** The open firmware for the MPK mini 4 (source notes in `odd/plans/open-mpk4-source-notes.md`) shows one USB port, "MIDI Port" under the product "OPEN MPK4", not the stock five. Its source handles the identity request and an Akai reset, and does not handle or send the screen, pad light and report SysEx (`10`, `14`, `19`, `1C`, `70`, `2A`, `3A`, `3B`, `6A`). So `isOpenMpk4` (port name) makes `portRole` call the port performance, `isScreenPort` refuse it (no screen ownership, no pad lights, nothing sent), and Scale, Chord and the octave stay the app's own; Setup says it was detected. Its identity reply copies the stock layout, so only the port name tells it apart. **Unverified on a device:** all of this comes from its source code, nothing was captured from real hardware.

**Button lights** are not SysEx: Note On on channel 7 (`96 <button> 7F`) lights a button and Note Off (`86 <button> 00`) turns it off, with Akai MPK Play's button ids (UNDO 6, PLAY 9, RECORD 11, TAP TEMPO 13). Read from that tool and checked on a device on the DAW port (`MIDIOUT2`).

**Not sent by the device:** ARP, LATCH, NOTE REPEAT and Full Level. Do not try to mirror them. Pads that always report velocity 127 can mean Full Level is on or simply that the pads saturate on a normal hit; the two look identical from the computer, so the app does not guess which. If you need a new report, capture it with the MIDI monitor in Setup and add the real bytes to a test.

## Common tasks

| Task | Where | Remember |
| --- | --- | --- |
| Add an instrument or kit | `src/audio/sounds.ts` | Data only. An instrument needs its row in `SOUND_SETTINGS` (recommended knobs; a test checks it). A kit needs a `reverb`, may take kit-wide `drive`, `crush` and `lowpass`, and needs 16 pads, in the `PAD_NAMES` layout or with its own `kinds` and `names` (they set the pad colours and labels). `drive` + `cabinet` make a guitar amp, `pitchDrop` a plucked or 808 attack, `metal` a cymbal. `tremolo`, `phaser`, `wah` and `crush` add that effect to the patch. Patches are original: never copy presets from other products. `sampled` (instrument) and `sample` (drum pad) play recordings instead; see the next row |
| Add or change recorded sounds | `scripts/samples/build.py`, then `sounds.ts` | Only open-license recordings, see "Recorded sounds" below. Add the source to the script's `MELODIC` or `DRUMS` list, run it, give the instrument `sampled` (or the pad `sample`) and keep its synth patch as the fallback. Add the library to `CREDITS.md` |
| Add a starter loop | `PRESETS` in `src/core/presets.ts` | Drum strings are 16 or 32 steps. The second sound must be a bass. Original genre idioms only, no transcriptions of songs |
| Add a lesson | `src/lessons/lessons.ts` | Text in `es` and `en`. Use an existing `StepCheck` kind when possible |
| Add a UI string | `src/i18n/strings.ts` | Add to both `es` and `en`. The type forces it |
| Add a persisted setting | `src/state/store.ts` | Add to `State`, `initial` and `PERSISTED`. Everything lives under the `compas.v1` local storage key, which Electron keeps in the user data folder across updates: never rename it, and validate in `load()` anything that may no longer fit. A malformed loop track falls back to its default on its own, the others are kept; whenever loading replaces any part of the saved loop (or cannot read the save), the raw save is copied once to `compas.v1.rejected`, which the app never reads. Do not persist what the MPK reports as a toggle (Scale, Chord) or the octave |
| Refresh the README screenshots | Electron, 1347x845 at 2x | Clean profile, English, against `npm run dev`. Set each scene through the store modules and capture with `webContents.capturePage()` |
| Change mapping defaults | `src/core/mapping.ts` | Bump `MAPPING_VERSION` so saved mappings are replaced |
| Add a coach tip | `src/core/coach.ts` + `TIPS` in `strings.ts` | `suggest` is ordered by priority. Add a test |
| Handle a new device message | `resolve` or `readDeviceReport` in `mapping.ts`, then `handleMidi` / `handleSysex` | Test with the captured bytes |

## Recorded sounds

Instruments with a fitting recording play it; the rest are synthesized. The recordings are bundled in `public/samples/` (mono Ogg Vorbis) and listed in the generated `src/audio/sampleBanks.ts`.

- **Licenses.** Only recordings whose license allows bundling them in a free app with no strings: CC0 or public domain. CC-BY is acceptable only with its attribution added to `CREDITS.md` in the same change. Never GPL, non-commercial (NC), no-derivatives (ND), "free for personal use", or samples ripped from commercial products or soundfonts of unclear origin. Every library used is listed in `CREDITS.md` with its source and license.
- **Current sources.** [VCSL](https://github.com/sgossner/VCSL) and [VSCO 2 CE](https://github.com/sgossner/VSCO-2-CE), both CC0, by Versilian Studios.
- **Pipeline.** `python scripts/samples/build.py --cache <folder outside the repo>` (Python 3 with numpy, ffmpeg on the PATH) downloads only the listed files, trims the silence before each attack (it would make notes late in a looper), measures each note's real pitch and stores the correction as `tune`, cuts tails, builds crossfaded sustain loops for held sounds, and writes the Ogg files and `sampleBanks.ts`. Do not edit those outputs by hand.
- **Size.** Everything in `public/samples/` ships in the installer and in every update download. Keep the total near 25 MB: mono, few velocity layers, notes spaced a few semitones apart, tails capped.
- **Loading.** Banks load the first time a layer uses them (`banksInUse` in `performer.ts`). Until then the instrument plays its synth patch, never silence. `exportWav` waits for the banks it needs.
- The Tone, Resonance, Attack and Release knobs, the pitch wheel and the mod wheel act on recordings too. Drive, phaser and the other patch effects do not.

## Testing

- Logic changes need a test in `src/core` (`core.test.ts`, or a focused `*.test.ts` beside the code; state and lesson tests live in `src/state` and `src/lessons`). Write the failing test first when the behaviour is clear.
- Tests assert observable results through public functions. Device behaviour is tested with bytes captured from the real controller, quoted in the test.
- What tests cannot see: sound, MIDI hardware, layout. For those, run the app. State in your report what you ran and what you could not verify.
- Never claim hardware behaviour you did not observe. The device-facing code has been wrong before when it was guessed.

## Gotchas

- **Vite dev and module identity.** After hot reload, importing a module by URL from the console can give a second copy with its own state. Restart the dev server before driving the app from DevTools.
- **Windows MIDI is exclusive.** An open DAW locks the ports and the helper cannot open them (`input.open()` rejects on Web MIDI). The app shows this as `portBusy`. Setup's Disconnect (`disconnectMidi`) closes every port so another program can take them.
- **Unplugging mid-press.** The device never sends the release of a key, pad, SHIFT or sustain held when the cable comes out. `releaseDevice` clears them when an input disappears; a stuck SHIFT used to keep the pads silent even after reconnecting.
- **`--dev` only works unpackaged.** `isDev` in `electron/main.cjs` requires `!app.isPackaged`, so a packaged build ignores the flag and always loads `dist/`. `isAppUrl`, `fromApp` and the permission handlers all read that one `isDev`.
- **One instance.** `electron/main.cjs` takes `app.requestSingleInstanceLock()`; a second launch quits and the first window is restored and focused. Windows MIDI ports are exclusive, so two instances could not both open them.
- **The dev socket is dev only.** `index.html` allows `ws://localhost:5183` in its CSP for hot reload; the `strip-dev-socket` plugin in `vite.config.mts` removes it from the built page. Keep the CSP edit in `index.html`, not in `dist/`.
- **SysEx needs permission.** `electron/main.cjs` must allow `midi` and `midiSysex` in both the request and the check handler.
- **SysEx bytes must be below `0x80`.** `screenText` folds text to ASCII and truncates. Keep it that way.
- **`dist/` is the Vite bundle, `release/` is the installer.** Do not point electron-builder back at `dist`.
- **Electron on macOS is untested.** Port names for macOS come from the manual, not from a device.

## Conventions

- Code, comments, identifiers, UI source strings and docs are in English. Spanish exists only as a translation in `strings.ts` and `lessons.ts`.
- Commits follow Conventional Commits (`feat:`, `fix:`, `docs:`, with a scope when it helps). Keep tests and docs in the same commit as the behaviour.
- Comments explain why, not what. No commented-out code.
- Prefer extending a pure function in `src/core` over adding logic to a component.
- `odd/tasks/compas-app.md` is the project's decision log, with the device captures quoted verbatim. Append to it when a requirement changes or new hardware evidence arrives.

## Do not

- Do not add network calls, telemetry or remote assets. The app is offline by design and the CSP enforces it. The one exception is updates, handled in the main process so the renderer CSP stays closed: on Windows `electron-updater` reads the repository in `build.publish` and downloads the installer; on macOS `electron/main.cjs` fetches `RELEASES_API`. Keep that URL in step with `src/core/update.ts`, and do not widen the preload bridge beyond updates, the MIDI calls described in "MIDI on Windows", the VST3 calls described in "VST3 plugins" and the sound folder calls in "The player's sound folder".
- Never call `quitAndInstall` on your own. The user may be mid-take; only the Restart button installs, otherwise the update installs on quit.
- Do not send SysEx ids other than the ones listed above, plus the identity request `F0 7E 7F 06 01 F7`. Several ids in Akai's scripts change device settings or enter firmware update mode.
- Do not add a dependency for something the platform already does (Web Audio, Web MIDI, Popover, CSS anchor positioning).
- Do not commit `release/`, `dist/`, `node_modules/`, `native/build/` or `native/out/`.
- Do not load plugins in the Electron process or pass file paths from the renderer to the helper. See "VST3 plugins".
