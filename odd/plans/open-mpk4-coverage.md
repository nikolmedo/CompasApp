# Plan: features of OPEN MPK4 that Compas does not cover yet

Status: plan only, nothing implemented. Written 2026-12-06 for later execution by agents.
Source compared: OPEN MPK4 (https://giusmarci.github.io/open-mpk4/, repo `giusmarci/open-mpk4`, MANUAL.md for firmware 40.04,
`docs/hardware/hardware-map.md`, `docs/hardware/update-protocol.md`), against Compas `main` at `687105e`.

## How to use this plan

- Read `AGENTS.md` first. Every rule there wins over this plan (pure `src/core`, audio clock, one undo step per edit,
  Groove is separate data, SysEx id allow-list, no network).
- Each work package (WP) below is independent unless it says "depends on". Pick one, open a feature document in
  `odd/tasks/<feature>.md` (ODD format: header, `## Specs`, `## Tasks`, `## Log`), branch, write the failing test first.
- Facts marked **(unverified)** come from OPEN MPK4's docs, not from a device capture in this repo. AGENTS.md: "Never
  claim hardware behaviour you did not observe." Capture with the MIDI monitor in Setup before relying on them.
- Append to `odd/tasks/compas-app.md` (decision log) whenever a WP changes a requirement or brings new device evidence.

## Context: what OPEN MPK4 is, and what that means for Compas

OPEN MPK4 is **replacement firmware** for the MPK mini IV (MIT). It makes no sound; it turns the controller into a
standalone MIDI sequencer/looper for external gear. Compas is the opposite: a desktop app that **makes the sound** and
talks to the **stock** firmware. So "covering" OPEN MPK4 means two different things:

1. **Software features** OPEN MPK4 implements in firmware that Compas can implement in the app, for any firmware
   (sections A and B). This is most of the value.
2. **Device protocol** OPEN MPK4 documents for the stock firmware that Compas does not use yet (section C), and
   **coexistence** with a device running OPEN MPK4 (section D).

Explicitly **out of scope** (section E): flashing, bootloader, backups of firmware images.

## Gap matrix

| OPEN MPK4 feature | Compas today | Gap | WP |
| --- | --- | --- | --- |
| Per-step probability | none (`GrooveStep` has notes, velocity, gate, split) | full | A1 |
| Per-step ratchet (1-4) | arp has a boolean `ratchet` per arp step; Groove steps none | Groove | A1 |
| Per-step accent | arp only | Groove | A1 |
| Per-track length 1-256 steps (polymeter) | one length per part | full | A2 |
| Per-track swing | global swing | per track | A3 |
| Generate / Mutate pattern | none | full | A4 |
| Knob / wheel / pedal automation recording | none | full | A5 |
| 8 pattern slots chained into a song | Groove parts + arrangement | covered | — |
| Undo of last 16 takes and edits | full undo stack | covered | — |
| 27 scales | 19 (`SCALES` in `core/theory.ts`) | 8 more | B1 |
| 53 chord styles; sus2, sus4, add9, 6, 11, power, quartal | 6 `CHORD_TYPES` | more qualities | B1 |
| Diatonic chord pads (I-VII + I up an octave) | chord pads exist in `padLook.ts` | check, extend | B1 |
| Key maps: Spread, White keys, Chromatic | none | full | B2 |
| Arp modes ScaleWalk, Converge, Bounce, Pinky, Thumb, Down/Up | `ARP_MODES`: Up, Dwn, Exc, Inc, Ord, Rnd, Chor | 6 modes | B3 |
| Arp gate 5-100 %, accent, swing 50-75 %, octaves 1-4 | partial (check `ArpSettings`) | gate/accent likely | B3 |
| Mod wheel performance effects (Glide, Bloom, Rise, Shimmer, Swell, Spread, Strum, Density, Stutter) | mod wheel = modulation only | full | B4 |
| Per-track MIDI channel and output (USB / DIN / both) to external gear | MIDI out only for clock and device screen | full | B5 |
| Clock FOLLOW (USB clock in, Start/Continue/Stop/SPP) | clock out (`runClock`, performance port); clock in only partly (`clockPulses`, verify) | follow + transport | B6 |
| Clock out to DIN | performance port only | option | B6 |
| Metronome as MIDI notes (ch 10, notes 76/77) | audio click | option | B6 |
| Screen themes (7) | app draws the MPK screen in fixed colours | themes | B7 |
| Stock SysEx program read/write (0x66/0x67/0x64), select 0x62, name 0x6D | not used | program editor | C1 |
| Stock SysEx tempo 0x6C | not used (clock only) | tempo push | C2 |
| Universal identity request `F0 7E <id> 06 01 F7` | not sent | firmware detect | C3 |
| Screen dump 0x71 (RGB565 160x80) | not used | support/screenshots | C4 |
| Device running OPEN MPK4 | untested | coexistence | D1 |
| Flashing over HID, bootloader 0x74 | — | **never** | E |

## A. Sequencer features (Groove view, pure `src/core/groove.ts` first)

### A1. Step probability, ratchet and accent

- **Spec.** Each Groove step may carry `probability` (0-100 %, default 100), `ratchet` (1-4, default 1) and `accent`
  (boolean). A step that fails its probability roll plays nothing on that pass. A ratchet splits the step into N equal
  hits within its length (drums and synth; a ratcheted synth step never ties, see held notes). Accent raises velocity
  (suggest +25, clamped 127) and is drawn on the grid.
- **Determinism.** The roll must be reproducible per pass so the WAV export and the live play agree: seed from
  (song seed, part, pass index, track, step). Add a `seed` to the song; `validateGroove` fills it for old files.
- **Files.** `core/groove.ts` (`GrooveStep`, `grooveEvents`, `heldNotes`, `validateGroove`), `ui/Groove.tsx` (step
  inspector: a probability knob/field, ratchet stepper, accent toggle), `i18n/strings.ts` (es + en), `state/performer.ts`
  only if a step edit needs a new action (always `pushUndo()` first).
- **Tests.** `src/core/groove.test.ts`: probability 0 never plays, 100 always plays, same seed same events across two
  calls, ratchet 3 gives 3 events with 1/3 length, accent velocity, a ratcheted step breaks a tie, old songs without the
  fields load unchanged (`validateGroove`).
- **Risk.** Item 3 (song file format grows; optional fields, `version` stays 2 unless migration needs it).

### A2. Per-track length (polymeter)

- **Spec.** A Groove track may set its own length in steps (1 to the part's length, max 64 today; OPEN MPK4 allows
  256). The track loops on its own length inside the part; the part still ends at its own length.
- **Rule to keep.** AGENTS.md: "Every mapping from an absolute sixteenth to a part and step goes through `positionAt`".
  Extend `positionAt` (or add a sibling used by it) to return the track step; do not add another `% length` anywhere.
- **Files.** `core/groove.ts`, `ui/Groove.tsx` (length handle per row, dim steps past it), pad lights in `padLook.ts`.
- **Tests.** a 3-step track against a 16-step part gives hits at 0,3,6,9,12,15; Song mode pass boundaries; held notes
  never tie across the track's wrap.
- **Depends on** nothing; do it after A1 if both are planned, they touch the same functions.

### A3. Per-track swing

- **Spec.** Optional `swing` per Groove track (50-75 %), overriding the song swing. Applied when scheduling, not stored
  in steps.
- **Tests.** event times for a swung and an unswung track in the same part.

### A4. Generate and Mutate

- **Spec.** Generate fills the selected track of the edited part: drums from a density setting, synth from the song
  scale (notes in scale, rhythm from density). Mutate changes N % of the selected track's steps (move a hit, change a
  note by one scale degree, flip accent). Both are one undo step and use a seeded RNG passed in (pure, testable).
- **Files.** new `core/generate.ts` + `core/generate.test.ts`, buttons in `ui/Groove.tsx`, strings.
- **Rule.** Original output only; no transcriptions (same rule as presets).

### A5. Automation lanes (knobs, pitch wheel, mod wheel, sustain)

- **Spec.** While recording in Groove with an "Automation" toggle on, knob turns on the selected track are stored per
  part as breakpoints on sixteenth fractions; playback sets the knob value on the audio clock. Clear automation per
  track. Pitch wheel and mod wheel optional in a second step.
- **Why it is large.** Knobs are per part (`parts[p].knobs`), plugin knobs live in plugin state (`knobParams`), and
  Song mode moves the mix at part changes. Automation must say which wins: suggest automation overrides the part's
  knob value only while the part plays, and Stop puts back the edited part's knobs (same as Song mode today).
- **Plan it as its own ODD feature** with a design note before code. Risk items 3 and 4 (format, scheduler ordering).

## B. Performance features (loop and Groove, keys and pads)

### B1. More scales and chord qualities

- **Spec.** Bring `SCALES` from 19 to the musically useful ones missing (compare names with OPEN MPK4's 27; candidates:
  Hungarian minor, double harmonic, Hirajoshi, In-sen, Iwato, Prometheus, whole tone, bebop dominant, chromatic if
  absent). Add chord qualities sus2, sus4, add9, 6, m6, 11, power (1-5), quartal. Check that chord pads give I-VII of
  the scale plus I an octave up (OPEN MPK4 layout); add that layout if `padLook.ts` does something else.
- **Constraint.** The MPK owns Scale/Chord when its own modes are on (`ui/hardware.ts`); new values apply only when the
  app owns them. Lessons in `lessons.ts` may reference scale names: keep existing ids stable.
- **Tests.** interval sets for each new scale, chord spelling per quality, `snapToScale` on a new scale.

### B2. Key maps

- **Spec.** With a scale on, a "Key map" setting: Snap (today's behaviour), White keys (each white key is the next
  scale degree, black keys silent), Chromatic (no scale). Pure function in `core/theory.ts`; persisted setting in
  `store.ts` (`State`, `initial`, `PERSISTED`).
- **Tests.** C major over white keys is identity; D Dorian over white keys maps C4 to D4, D4 to E4 and so on.

### B3. Arpeggiator: modes, gate, accent

- **Spec.** Add modes Down/Up (no repeated ends), Bounce, Converge (outside in), Pinky (top note between each),
  Thumb (bottom note between each), ScaleWalk (walks the scale from the held root). Add gate % and an accent pattern
  if `ArpSettings` lacks them. Keep `ARP_MODES` order stable for saved settings; append.
- **Note.** The MPK's own ARP is not reported to the app (AGENTS.md: do not mirror it); this is the app's arp.
- **Tests.** `arpCycle` output for each new mode with 1 and 2 octaves.

### B4. Mod wheel performance effects

- **Spec.** A per-layer / per-Groove-synth-track "Wheel" choice: Modulation (default, today), Strum (chord notes
  delayed 0-60 ms by wheel), Swell (volume attack by wheel), Shimmer (octave-up echoes, level by wheel), Density (arp
  division doubling / ratchets up to 4), Stutter (repeat the last loop slice 1/4 to 1/32 while the wheel is up),
  Glide (pitch sink, needs engine support; do last).
- **Files.** pure note transforms in a new `core/wheelFx.ts` (input: notes and time, wheel value; output: notes and
  times), applied in `performer.ts` `keyDown` / scheduler; engine only for Swell and Glide.
- **Tests.** transforms are pure; strum offsets, density division, stutter slice indexes.

### B5. MIDI out to external gear per layer / track

- **Spec.** A layer or Groove track may send its notes to an external MIDI output (any connected port, including the
  MPK's DIN port 5) on a chosen channel, instead of or as well as the app's sound. Scheduled with MIDI timestamps from
  the audio clock (`midiTimestamp`), note-offs guaranteed on Stop and on port loss.
- **Security.** On Windows the bridge only sends whole short messages to outputs the helper reported open
  (`sendCommand` in `electron/midiHost.cjs`). Notes and CC fit; do not widen the bridge.
- **Files.** `core/loop.ts` / `core/groove.ts` (an optional `midiOut: { port, channel }` on tracks), `performer.ts`
  (send path, `allNotesOff`), Setup or the layer menu in UI. Song files keep the port by name, not id.
- **Tests.** event-to-bytes in core; channel range; a missing port is skipped without error.
- **Verify by hand** with a second MIDI device or a loopback port; state what was not observed.

### B6. Clock follow, clock out to DIN, MIDI metronome

- **First** read what `clockPulses` in `performer.ts` does today (input tempo detection?) and record it in the feature doc.
- **Spec.** Setting "Clock: Internal / Follow". In Follow, 24 ppqn from a chosen input sets tempo (smoothed), Start /
  Continue / Stop / Song Position Pointer drive the transport. "Clock out to": Performance port (today) / DIN / both.
  Optional "Metronome to MIDI" (channel 10, note 76 on the bar, 77 on beats, OPEN MPK4's defaults).
- **Risk.** Item 4 (scheduler ordering): transport start from an external Start must land on the audio clock.
- **Tests.** tempo from a list of pulse timestamps (pure), SPP to sixteenth position.

### B7. Screen themes for the MPK display

- **Spec.** A setting with a few colour themes for what `deviceDisplay.ts` draws (row colours via SysEx `14`, pad
  colours via `70`, both already allowed). Data only in `core/display.ts`.
- **Tests.** each theme yields valid 5-6-5 bytes below `0x80`.

## C. Stock firmware SysEx not used yet (needs a user decision first)

AGENTS.md lists the only SysEx ids the app may send (`10`, `14`, `19`, `1C`, `70`) and `midiHost.cjs` enforces it.
Each WP here **adds an id to that allow-list**: get the user's explicit OK, capture the real reply on a device, quote
the bytes in a test, and update AGENTS.md (protocol table and "Do not") in the same commit. Risk item 2/3.

Frame (from OPEN MPK4, **unverified**): `F0 47 <dev> 5D <cmd> <lenH> <lenL> <data...> F7`, 14-bit lengths.

### C1. Program editor (read first, write later)

- `0x66` get program p, reply `0x67` (275 bytes, **unverified**); `0x64` write program p; `0x62` select; `0x6D` name.
- Phase 1, read-only: read all programs, show them, back them up to a file. Phase 2, after phase 1 is verified on a
  device: edit and write. OPEN MPK4 warns to avoid program writes from tools; write only on an explicit user action,
  one program at a time, with a backup taken first.
- Parsing in `core/mapping.ts` (or a new `core/programs.ts`) with captured bytes in tests.

### C2. Tempo to the device

- `0x6C` sets tempo (14-bit, **unverified**). Lets the MPK's own arp follow the app without clock. Compare with the
  clock already sent; keep clock as the default.

### C3. Identity request and firmware detection

- Universal `F0 7E 7F 06 01 F7` is not Akai-specific and changes nothing. Show the firmware version in Setup, and use
  the reply to detect OPEN MPK4 (D1). Needs a bridge allow-list entry on Windows (`midiHost.cjs`).

### C4. Screen dump

- `0x71` returns the screen as RGB565 160x80 (**unverified**). Useful for support reports and README screenshots.
  Low priority.

## D. Coexistence with a device running OPEN MPK4

### D1. Detect and adapt

- **Unknowns to settle first (read their `docs/ARCHITECTURE.md` and capture on a device):** does OPEN MPK4 answer the
  screen-ownership exchange (`19` / `1C`), text `10`, colours `14` and pad lights `70`? Does it send the `2A`, `3A`,
  `3B`, `6A` reports? Does it keep the five port names? It keeps the DAW-port CCs (knobs 24-31, buttons as in
  AGENTS.md, encoder 13/14), per its hardware map.
- **Spec.** When C3 identifies OPEN MPK4: do not take the screen if it does not support it, treat Scale/Chord as owned
  by the device, offer "Follow device clock" (B6, it sends clock out by default), and tell the user in Setup.
- **Never** mirror its internal sequencer state; it plays its own channels 1-8, which the app hears on the performance
  port. Document in AGENTS.md "MPK mini IV protocol".

## E. Out of scope (do not implement)

- Flashing firmware (HID 0xFFA0 reports, commands `C1`-`C4`), entering the bootloader (`F0 47 00 5D 74 00 00 F7`),
  and the inMusic factory protocol (`F0 00 20 6E ...`). A mistake can brick the device and AGENTS.md forbids SysEx that
  enters firmware update mode. If users want OPEN MPK4, link to its own installer instructions in the README at most.

## Suggested order

1. B1, B2, B3 (small, pure, testable, no format risk).
2. A1, then A3, then A2 (Groove scheduler, one feature doc for all three).
3. B6 then B5 (external gear; B6 first because B5 wants a shared transport).
4. A4, B4, B7.
5. C3 (needs the user's OK; unlocks D1), then C1 phase 1, C2.
6. A5 as its own design-first feature.

## Done means, for every WP

- Failing test first, then `npm test` and `npm run build` pass.
- `npm run app` and the feature exercised by hand; report what was heard/seen and what was not (sound, hardware).
- UI strings in `es` and `en`; README and AGENTS.md updated when behaviour or protocol changes.
- Conventional Commit, tests and docs in the same commit; a `Risk:` line in the report.
