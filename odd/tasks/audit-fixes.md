# Audit fixes: the defects found by the 2026-12-02 audit

Objective: fix the defects the general audit found, without changing product decisions. Branch `fix/audit-findings` (from `main` at 84fcd1d).
Delivery: `ask-on-risk`; one commit per task, so each task is a reviewable slice. Test runner: `npm test` (Vitest), type check and bundle `npm run build`.
Tests for this feature go in new files beside the code (`src/core/*.test.ts`, `src/lessons/*.test.ts`, `src/state/*.test.ts`); only T3 edits `src/core/core.test.ts`.

## Specs

Lessons (`src/lessons`, `src/core/coach.ts`)

- S1 Echo step: a key pressed after a phrase is completed and before the next phrase starts must not count as a round. Today `runner.ts:239-245` empties `phrase`, keeps phase `playing`, and `advanceSequence(position, note, [])` then satisfies `position >= phrase.length`, so two stray keys pass a 3-round step after one real phrase.
- S2 A `state` step must be passed by something the player does after the step begins. Today `beginStep` (`runner.ts:59`) passes at once when the check is already true: with a saved loop, lesson "Tu primer loop" steps 1-3 (`lessons.ts:221,226,230`) pass without recording; the Latch step (`lessons.ts:206`) passes if `latch` was saved on; the Note Repeat step (`lessons.ts:133`) passes if it is already on. The lesson must stay completable: the player can still do the action (for a toggle already on, the lesson's setup turns it off first; for the loop steps, only notes recorded after the step began count).
- S3 Leaving a lesson (Back, finishing it, or `leaveLesson`) restores every store field the lesson's `setup` objects changed (`key`, `scale`, `scaleOn`, `chordOn`, `arpOn`, `noteRepeat`, `fullLevel`, `latch`, `bank`...) to the values they had when the lesson started. Lesson progress (`lessonsDone`) is kept.
- S4 Leaving the Learn view while a groove or echo exercise runs cancels its timers and scheduled lesson audio, and the step goes back to waiting: coming back must not show a failed result for an exercise the player never played.
- S5 `advanceSequence` (`coach.ts:50`): a wrong note that equals the first note of the sequence leaves the position at 1, not 0. Example: sequence C D E F G, played C, C, D, E, F, G completes.
- S6 The lesson step logic that is pure (echo round counting, count/attempt progress, merging the per-part timing results of `finishGroove`, the early/late/steady threshold used in both `coach.ts:45` and `runner.ts:162`) lives in `src/core` with tests; `runner.ts` keeps only timers, audio and store wiring.

Transport, recording and persistence (`src/state`, `src/core/loop.ts`)

- S7 Changing tab while recording must not leave the take half open. Reproduced: Record on an empty loop (open first take), play one note, click Groove, press Record, go back to Play: Record shows off, the bars selector stays disabled, `bars` keeps growing with the playhead (2 -> 5 -> 7) and Stop leaves a 7-bar loop with one note. Cause: the Groove branch of `toggleRecord` (`performer.ts:181`) sets `recording: false` without `finishTake`, and `tick` picks loop or Groove by `state.view` (`performer.ts:577`). Required: when the view changes during a recording, the take is closed the same way pressing Record again in the view where it started would close it (pending notes written, open take closed with its real length, easy-mode pass run), and recording stops. Also the other direction: a Groove recording must not start writing into `tracks` when the view changes.
- S8 `load()` in `store.ts:265` validates the persisted loop before using it, as it already does for `groove`: `tracks` (and `bars`, `bpm`, `key`, `scale`, `quantize`, `armed`, `knobs`) that do not fit fall back to the defaults, field by field, instead of crashing at startup. A valid save written by the current version loads unchanged, value for value: the shared note rules keep a start inside the loop, any positive velocity up to 1 and any positive duration up to `MAX_BARS * 4` beats exactly as saved (shortening a loop leaves notes longer than it), and only repair what is outside that. One validator: `validateSong` (`loop.ts:393`) and `validateLoop` share the rules, so song files keep those values too.
- S9 `validateSong` must not accept prototype keys: `scale: 'constructor'` and `quantize: 'toString'` are rejected (`loop.ts:440,444`, `song.scale in SCALES`, `song.quantize in GRIDS`).
- S10 A change made just before the window closes is saved: the 400 ms save debounce (`store.ts:288`) is flushed when the page is hidden or unloads.
- S11 "Save song" writes the Groove pattern too, and "Open song" restores it when the file has one (validated with `validateGroove`). Files saved before this change, without a pattern, still open and leave the current pattern as it is.
- S12 The MPK's screen and lights output is only a port of the MPK: `dawOutput` (`performer.ts:1298`, `/MIDIOUT2|daw/i`) must also require the port name to belong to an MPK mini (Windows `MIDIOUT2 (MPK mini IV)`, macOS `MPK mini IV DAW Port`; match `mpk` case-insensitively). Put the name rule in `src/core/mapping.ts` with a test using those two names and a foreign `MIDIOUT2 (Launchkey)`.

UI (`src/ui`, `src/App.tsx`, `src/styles.css`, `src/i18n/strings.ts`)

- S13 On-screen pads in Steps mode and in the Groove view keep the 4 x 2 layout of 62 px pads. Reproduced at 1360x880: each pad is 12 x 62 px, because `.steps` (`styles.css:308`, the arpeggiator pattern) overrides `.pads` (`styles.css:251`) on `className="pads steps"` (`Controller.tsx:161`). The arpeggiator pattern steps must keep their look.
- S14 Computer-keyboard pads and keys use the physical key (`event.code`), so holding `1`, tapping Shift and releasing `1` releases the pad (`App.tsx:49,60`), and the piano keys work on non-QWERTY layouts.
- S15 Space toggles a focused checkbox instead of starting playback (`App.tsx:22,53`). Space with focus on a button keeps starting or stopping playback, as now.
- S16 Setup > "Reset" of the control mapping (`Setup.tsx:68`) asks for confirmation before replacing the mapping. Text in `es` and `en`.
- S17 A knob turn does not re-render the note lanes of the Loop view: `Tracks` (`Loop.tsx:379`) selects the whole `tracks` array, which `setKnob` replaces on every knob event. Lanes re-render only when their own notes, sound, mute or selection change.
- S18 UI text hardcoded in English moves to `strings.ts` with `es` and `en`: `Controller.tsx` (aria-labels Pitch / Modulation, inversion names None/1st/2nd/3rd), `SidePanel.tsx` (`Mut %`, `Ac Amt`, `Bank`, the pattern step buttons' labels), `Setup.tsx` headings (`Pads · ch`, `Knobs`, `Transport`). Names printed on the MPK itself (SHIFT, ARP, LATCH, Trans, Igno...) and the LCD stay as they are.
- S19 Dead UI code is removed: string keys `recording`, `mixer`, `done` if nothing references them (check dynamic `t(...)` keys first), CSS `.buttons-note`.

Packaging, Electron shell, CI, docs

- S20 Only what the main process needs at run time stays in `dependencies` (`electron-updater`); `react`, `react-dom`, `zustand` and the two `@fontsource` packages move to `devDependencies` (Vite already bundles them into `dist`). `package-lock.json` is regenerated with `npm install --package-lock-only` and `npm ci --dry-run` passes.
- S21 `--dev` is ignored in a packaged build (`electron/main.cjs:4`): `isDev` requires `!app.isPackaged`.
- S22 One instance: a second launch focuses the existing window instead of opening another (`app.requestSingleInstanceLock`), because Windows MIDI ports are exclusive.
- S23 The production page's CSP has no `ws://localhost:5183` (`index.html:6`); the dev server keeps it so hot reload works.
- S24 CI: a workflow runs `npm ci`, `npm test` and `npm run build` on pull requests and on pushes to `main`. Node is pinned to one major version in a single place that both workflows read (`.nvmrc` with `node-version-file`), replacing `lts/*` in `release.yml`.
- S25 Docs match the code: AGENTS.md architecture tree lists `src/state/updates.ts`, `src/ui/hardware.ts`, `src/ui/pads.ts`, `src/ui/Info.tsx` and the new `src/core/lesson.ts`; "all in `src/core/core.test.ts`" becomes the real test layout; `padLook.ts` mentions Groove; README's computer-keyboard keys match the in-app hint (`A W S E D F T G Y H U J K O L P`); README does not promise a coach tip that does not exist ("slow down because you are rushing the beat" is lesson feedback, not a coach tip).
- S26 Tests do not hardcode the size of the sound library: `core.test.ts:876-877` (`INSTRUMENTS.length === 51`, `KITS.length === 16`) stop failing when a sound is added.

Review follow-ups (2026-12-02, from the native review's advisories)

- S27 A saved loop with a malformed track must not cost the valid ones: at `load()` each of the four tracks is validated on its own, a track that does not fit is replaced by its default and the others are kept as saved. When anything of the persisted loop had to be replaced, the raw original string is kept once under the local storage key `compas.v1.rejected` (overwritten by a later rejection, never read by the app), so the next save cannot destroy the only copy. `compas.v1` itself keeps its name and shape. Song files keep rejecting a malformed track set as now.
- S28 The number keys of the numeric keypad (`Numpad1` to `Numpad8`) trigger pads 1 to 8 as the number row does, as they did before the move to `event.code`.
- S29 A session saved while a first take is open (the loop plays `MAX_BARS` bars but `bars` still holds the short value) must load with every recorded note where it was played. First establish whether the store can persist that state (the 400 ms debounce and the flush on hide); if it can, fix it where it is written or read, with a test; if it cannot, say why with the code path.

Out of scope (decisions, not defects; assumption, the user can ask for them): Guided vs Pro redesign, merging the two step sequencers, what the LOOP button does at 8 bars, General MIDI drum notes in the MIDI export, WAV/MIDI export of the Groove pattern, splitting `performer.ts`, separate undo histories, the single x64+arm64 installer, code signing, lesson pass thresholds.

## Tasks

| ID | Specs | Route | Edit surface | Status | Commit |
| --- | --- | --- | --- | --- | --- |
| T1 | S1-S6 | delegated (scoped-coder, sonnet) | `src/lessons/**`, `src/core/coach.ts`, `src/core/lesson.ts`, `src/core/lesson.test.ts` | done | 3d12cd0 |
| T2 | S7-S12 | delegated (deep-engineer, opus) | `src/state/performer.ts`, `src/state/store.ts`, `src/core/loop.ts`, `src/core/mapping.ts`, new tests | done | bf5231e |
| T3 | S13-S19, S26 | delegated (scoped-coder, sonnet) | `src/ui/**`, `src/App.tsx`, `src/styles.css`, `src/i18n/strings.ts`, `src/core/core.test.ts` | done | 1f0e39b |
| T4 | S20-S25 | delegated (scoped-coder, sonnet) | `package.json`, `package-lock.json`, `electron/main.cjs`, `index.html`, `vite.config.mts`, `.nvmrc`, `.github/workflows/**`, `AGENTS.md`, `README.md` | done | 37ce86a |
| T5 | all | independent verifier (opus) + seam check | none | done | n/a |
| T6 | S27, S29 | delegated (deep-engineer, opus) | `src/state/store.ts`, `src/state/store.test.ts`, `src/core/loop.ts`, `src/core/loop.persist.test.ts`, `src/state/performer.ts`, `AGENTS.md` | done | ece17d4 |
| T7 | S28 | delegated (general-purpose, haiku) | `src/App.tsx`, `README.md` | done | 1459b0b |
Route evidence: writer trigger (a), four independent units with disjoint edit surfaces, each several files, launched together in the same tree; the parent owns git. Verification trigger: T2 names high-risk item 1 (S8 decides whether a saved loop is kept or dropped at startup) and T4 items 5 and 2 (dependencies, CI, the dev-flag guard).

## Log

- L1 (2026-12-02, user, verbatim): "Arregla todos estos errores. Pero tu serás el orquestador, dispara sub tasks usando Opus o Sonnet o Haiku segun sea necesario, no uses fable para arreglarlos, seras quien valide que todo sea resuelto, pero no quien ejecute. Todas las tareas que puedas correr en paralelo, hazlo para optimizar tiempos y costos de tokens gastados"
- L2 Source of the specs: the audit of the same day (117 tests passing, build clean before any change). S7, S13 and S15's cause were reproduced in the dev preview; the rest were read in the code.
- L3 (2026-12-02, decision by the orchestrator, no user input): S8 as first written could not hold together with "reuse `validateSong`", because those rules floored duration at 0.05 and velocity at 0.01 and re-wrapped in-range starts, values the app records itself (arp at low gate on 1/32, MIDI velocity 1). Lossless load wins; S8 rewritten. Side effect accepted: `validateSong` output keeps those values in song files too.
- L4 Verification (independent, opus; probes in a scratch copy against base 84fcd1d): every spec met or not verifiable there, one blocker on S8: a note longer than the loop (4-bar loop, keys note duration 8, bars set to 1) loaded as 4. Fixed in one correction batch (durations kept up to `MAX_BARS * 4`), recheck passed (19 probes, 0 failed).
- L5 Evidence: `npm test` 5 files, 153 tests; `tsc --noEmit --noUnusedLocals --noUnusedParameters` clean; `npm run build` OK with no `ws://localhost` in `dist/index.html`; `npm ci --dry-run` exit 0. Dev preview: pads 62 x 62 px in Groove, mapping Reset asks first, S7 sequence leaves the take closed (bars 3, selector enabled, stable for 6 s).
- L6 Not verified: MPK hardware (S12 on a device), a packaged Electron build (S20-S22), macOS, the GitHub workflows (never run), S10 on an Electron window close, S14 with real key presses.
- L7 Behaviour to know: any tab change ends a running recording (including opening Setup or starting a lesson). Verifier advisories left open: `advanceSequence` does not handle sequences with repeated notes beyond the first; the last "first loop" step passes on any new keys note once two layers have notes; lesson restore of `scaleOn`/`chordOn` can differ from what the MPK reports (as the setups already did); `demoGroove` audio is not cancelled on leaving Learn.
- L8 Delivery: 941 added and 175 removed lines over four work-unit commits, above the 400-line budget; chain strategy not chosen yet (user decision). Nothing pushed.
- L9 Native review (lenses risk and reliability) approved and acknowledged after one correction: the en label `accentAmount` went back to 'Ac Amt' (4abf018). Advisories recorded; the user asked to fix three of them (verbatim: "Sí, arreglalas"): S27, S28, S29. Risk: T6 names item 1 (what survives of a saved loop).
- L10 T6/T7 evidence: `npm test` 5 files, 165 tests; `tsc --noEmit --noUnusedLocals --noUnusedParameters` clean; `npm run build` OK. Independent verifier (opus, scratch probes against 1459b0b and 84fcd1d): S27 and S29 met, `validateSong` output identical on 13 inputs, no false rejection on saves from the current store, 1459b0b and 84fcd1d; no blockers. S29 was reachable: a note played in a new bar before the next 25 ms tick had `start >= bars * 4`. Beyond S27 as written: an unparseable or non-object save is also copied to `compas.v1.rejected`. Accepted: a hit stored exactly at `bars * 4` loads at 0.
- L11 Advisories left open: `bars` can flicker by one bar on screen at a bar line while an arpeggio or note repeat records in an open take (`growOpenTake` vs `addNote`, data unaffected); a broken track whose default id is taken is dropped (needs a hand-edited save); a count-in hit 0.125 to 0.4 beats before the first downbeat is stored near beat 64 and Stop then makes a 16-bar loop (baseline behaviour, read in the code, not observed). S28 has no unit test and was not exercised in the app.
