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

CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm test` and `npm run build` on every pull request and on pushes to `main`. Node is pinned to one major version in `.nvmrc`, which both that workflow and the release workflow read through `node-version-file`; the lock file must be written by the npm that ships with that version, or `npm ci` fails. Releases are built by `.github/workflows/release.yml` when a GitHub release is published: it sets the version from the tag, runs the tests, packages Windows and macOS and attaches the installers. Keep the installer file patterns in that workflow in step with `artifactName` in `package.json`. Windows releases also need `latest.yml` (uploaded after the installer) and the `.blockmap`, or the background updater finds nothing.

There is no linter or formatter configured. Match the surrounding style: no semicolons, single quotes, 2-space indent, lines up to about 150 columns.

## Architecture

```
electron/main.cjs        Window, navigation lock, MIDI + SysEx permission, updates (electron-updater on Windows, release lookup on macOS)
electron/preload.cjs     The renderer's only bridge to main: app version and the app's own updates
src/core/                Pure TypeScript. No DOM, no Web Audio, no Web MIDI.
  theory.ts              19 scales, chord building, snapping to scale
  arp.ts                 Arpeggiator: modes, divisions, swing, pattern steps
  loop.ts                Loop notes, quantize, windowed scheduling, edit ops, MIDI file export
  mapping.ts             MIDI parsing, control mapping, MIDI learn, device SysEx reports
  display.ts             Messages that draw on the MPK's own screen
  coach.ts               Lesson scoring and the next-step suggestion rules
  lesson.ts              Pure lesson step logic: echo rounds, count and attempt progress, merged timing results
  update.ts              Update state: latest-release check per platform, background updater events
  presets.ts             Starter loops by genre, described as drum grids, chord symbols and figures
  groove.ts              The Groove view's step patterns: tracks, steps, events per window, validation
  *.test.ts              Tests for the above: `core.test.ts` and one file per module that needs its own
src/audio/
  engine.ts              Synth voices, drums, FX. Works on any BaseAudioContext
  sounds.ts              Instrument and drum kit definitions (data)
src/state/
  store.ts               Zustand store: all app state, persistence
  performer.ts           Transport, scheduler, recording, undo, MIDI input, export
  updates.ts             Talks to the main process about the app's own updates and feeds the update state
  deviceDisplay.ts       Keeps the MPK screen and pad lights in step with the store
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

1. Input arrives from Web MIDI (`handleMidi` in `performer.ts`), the on-screen controller, or the computer keyboard.
2. MIDI is decoded by `parseMidi`, then `resolve` in `core/mapping.ts` turns it into a meaning: key, pad, knob, action, shift, encoder.
3. `keyDown` / `padDown` apply octave, scale, chord and arp when the input is on-screen (or when `processMidi` is on), sound the note through `Engine`, and record it if recording.
4. `performer.ts` emits a `PerformEvent`. The lesson runner listens to these to validate steps.
5. The scheduler (`tick`, every 25 ms, 120 ms lookahead) plays the loop, metronome, arpeggiator and note repeat at exact audio-clock times.

### Rules that keep it working

- **Timing uses the audio clock.** Schedule with `AudioContext.currentTime`, never `setTimeout`, for anything audible.
- **`src/core` stays pure.** If a function needs `document`, `AudioContext` or `navigator`, it belongs in `src/state`, `src/audio` or `src/ui`.
- **State lives in the store.** Non-serializable things (audio nodes, MIDI ports, timers, undo stacks) live in module scope inside `performer.ts`.
- **Hot paths skip React.** Scheduled notes light pads and keys by toggling a class on `[data-pad]` / `[data-key]` elements (`flash` in `performer.ts`). The playhead is moved in a `requestAnimationFrame` loop.
- **Every edit to recorded notes is one undo step.** Call `pushUndo()` before changing `tracks[].notes`.
- **Groove is separate data.** The Groove view has its own pattern (`state.groove`) and engine channels (`groove:drums`, `groove:<track>`). In that view Play, Record, the pads, keys, knobs and encoder work on the pattern; never let it write to `tracks`. Save song (`saveSong`) also stores the pattern under `groove`, and `openSong` restores it only when the file has a valid one (`validateGroove`).
- **One engine, two modes.** Guided and Pro share all logic. Pro only shows more controls. Do not fork behaviour by mode.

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

The same control message can arrive on more than one control port. `isEcho` in `performer.ts` drops the copy. The DIN port repeats some messages too (at least sustain), so `resolve` ignores knobs there. Pad pressure and program changes are only taken from the pad channel.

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

**Button lights** are not SysEx: Note On on channel 7 (`96 <button> 7F`) lights a button and Note Off (`86 <button> 00`) turns it off, with Akai MPK Play's button ids (UNDO 6, PLAY 9, RECORD 11, TAP TEMPO 13). Read from that tool and checked on a device on the DAW port (`MIDIOUT2`).

**Not sent by the device:** ARP, LATCH, NOTE REPEAT and Full Level. Do not try to mirror them. Pads that always report velocity 127 can mean Full Level is on or simply that the pads saturate on a normal hit; the two look identical from the computer, so the app does not guess which. If you need a new report, capture it with the MIDI monitor in Setup and add the real bytes to a test.

## Common tasks

| Task | Where | Remember |
| --- | --- | --- |
| Add an instrument or kit | `src/audio/sounds.ts` | Data only. An instrument needs its row in `SOUND_SETTINGS` (recommended knobs; a test checks it). A kit needs a `reverb`, may take kit-wide `drive`, `crush` and `lowpass`, and needs 16 pads, in the `PAD_NAMES` layout or with its own `kinds` and `names` (they set the pad colours and labels). `drive` + `cabinet` make a guitar amp, `pitchDrop` a plucked or 808 attack, `metal` a cymbal. `tremolo`, `phaser`, `wah` and `crush` add that effect to the patch. Patches are original: never copy presets or samples from other products |
| Add a starter loop | `PRESETS` in `src/core/presets.ts` | Drum strings are 16 or 32 steps. The second sound must be a bass. Original genre idioms only, no transcriptions of songs |
| Add a lesson | `src/lessons/lessons.ts` | Text in `es` and `en`. Use an existing `StepCheck` kind when possible |
| Add a UI string | `src/i18n/strings.ts` | Add to both `es` and `en`. The type forces it |
| Add a persisted setting | `src/state/store.ts` | Add to `State`, `initial` and `PERSISTED`. Everything lives under the `compas.v1` local storage key, which Electron keeps in the user data folder across updates: never rename it, and validate in `load()` anything that may no longer fit. A malformed loop track falls back to its default on its own, the others are kept; whenever loading replaces any part of the saved loop (or cannot read the save), the raw save is copied once to `compas.v1.rejected`, which the app never reads. Do not persist what the MPK reports as a toggle (Scale, Chord) or the octave |
| Refresh the README screenshots | Electron, 1347x845 at 2x | Clean profile, English, against `npm run dev`. Set each scene through the store modules and capture with `webContents.capturePage()` |
| Change mapping defaults | `src/core/mapping.ts` | Bump `MAPPING_VERSION` so saved mappings are replaced |
| Add a coach tip | `src/core/coach.ts` + `TIPS` in `strings.ts` | `suggest` is ordered by priority. Add a test |
| Handle a new device message | `resolve` or `readDeviceReport` in `mapping.ts`, then `handleMidi` / `handleSysex` | Test with the captured bytes |

## Testing

- Logic changes need a test in `src/core` (`core.test.ts`, or a focused `*.test.ts` beside the code; state and lesson tests live in `src/state` and `src/lessons`). Write the failing test first when the behaviour is clear.
- Tests assert observable results through public functions. Device behaviour is tested with bytes captured from the real controller, quoted in the test.
- What tests cannot see: sound, MIDI hardware, layout. For those, run the app. State in your report what you ran and what you could not verify.
- Never claim hardware behaviour you did not observe. The device-facing code has been wrong before when it was guessed.

## Gotchas

- **Vite dev and module identity.** After hot reload, importing a module by URL from the console can give a second copy with its own state. Restart the dev server before driving the app from DevTools.
- **Windows MIDI is exclusive.** An open DAW locks the ports and `input.open()` rejects. The app shows this as `portBusy`. Setup's Disconnect (`disconnectMidi`) closes every port so another program can take them.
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

- Do not add network calls, telemetry or remote assets. The app is offline by design and the CSP enforces it. The one exception is updates, handled in the main process so the renderer CSP stays closed: on Windows `electron-updater` reads the repository in `build.publish` and downloads the installer; on macOS `electron/main.cjs` fetches `RELEASES_API`. Keep that URL in step with `src/core/update.ts`, and do not widen the preload bridge beyond updates.
- Never call `quitAndInstall` on your own. The user may be mid-take; only the Restart button installs, otherwise the update installs on quit.
- Do not send SysEx ids other than the ones listed above. Several ids in Akai's scripts change device settings or enter firmware update mode.
- Do not add a dependency for something the platform already does (Web Audio, Web MIDI, Popover, CSS anchor positioning).
- Do not commit `release/`, `dist/` or `node_modules/`.
