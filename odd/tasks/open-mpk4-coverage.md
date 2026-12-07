# Feature: OPEN MPK4 coverage

Objective: implement in Compas the OPEN MPK4 features listed in `odd/plans/open-mpk4-coverage.md` (the plan is the detailed spec).
Branch: `feat/open-mpk4-coverage`. Delivery: ask-on-risk (local work-unit commits only; push and PR are the user's call). Runner: `npm test` (Vitest), `npm run build`.

## Specs

- S1 (plan A1): Groove step probability, ratchet and accent, deterministic per pass (seeded), old songs load unchanged.
- S2 (plan A2): per-track length (polymeter) in Groove, through `positionAt`.
- S3 (plan A3): per-track swing in Groove.
- S4 (plan A4): Generate and Mutate for the selected Groove track, seeded, one undo step.
- S5 (plan A5): automation lanes for knobs (wheels optional), design note before code.
- S6 (plan B1): more scales and chord qualities; chord pads I-VII + I up an octave.
- S7 (plan B2): key maps Snap / White keys / Chromatic.
- S8 (plan B3): arp modes Down/Up, Bounce, Converge, Pinky, Thumb, ScaleWalk; gate and accent if missing.
- S9 (plan B4): mod wheel performance effects per layer / Groove synth track.
- S10 (plan B5): MIDI out per layer / Groove track to an external port and channel.
- S11 (plan B6): clock follow (24 ppqn, Start/Continue/Stop/SPP), clock out to DIN, MIDI metronome.
- S12 (plan B7): colour themes for the MPK screen and pad lights.
- S13 (plan C1, C2, C4): stock SysEx program read/write, tempo, screen dump. Blocked: needs device captures.
- S14 (plan C3): universal identity request and reply parse; firmware version in Setup.
- S15 (plan D1): detect OPEN MPK4 and adapt, only as far as its source proves (labelled unverified on device).

## Tasks

| ID | Specs | Route | Status | Commit |
| --- | --- | --- | --- | --- |
| T1 | S6, S7 | delegated, wave 1, sonnet (parallel units) | done (31 scales, 7 chord qualities, key map; chord pads already I-VII + I) | 8ffd623, 1965316, merge 15c91a6 |
| T2 | S8 | delegated, wave 1, sonnet (parallel units) | done (gate, swing, octaves, pattern accent already existed; no downbeat accent added) | d88fbed |
| T3 | S12 | delegated, wave 1, sonnet (parallel units) | done (pad lights not themed: colours shared with on-screen pads) | c5caf0a, merge e575594 |
| T4 | S1, S3, S2 | delegated, wave 1, opus (parallel units; format change, risk item 3) | done; verifier PASS S1-S3 (Groove had no swing: absent = straight) | 26e9d7b, 125a0e0, 5bc8e0f, 6898d57 |
| T5 | S11, S10 | delegated, wave 2, opus (risk items 3, 4) | done; verifier PASS S11, S10 after one correction (engine always started for external notes, 10 ms off gap) | 5eee1f8, 40f0369, b54ce0c |
| T6 | S4 | delegated, wave 2, sonnet (needs T4 fields) | done (no accent flip in Mutate; parts are at most 4 bars so no bar repeat) | 86ff795 |
| T7 | S9 | delegated, wave 2, sonnet | done (glide skipped; effects on live notes only) | 4e034a9 |
| T8 | S14, S15 | delegated, wave 2, sonnet (bridge allow-list: risk item 2, own commit + verifier) | done; verifier PASS S14+S15, probes pinned | 8b7f725 (risk 2), 1654a92, 5103c66 |
| T9 | S5 | delegated, wave 3, opus (design first; risk items 3, 4) | done; verifier PASS S5, three should-fixes corrected (resync, requeue, window edges) | 7ddfa80, f2dd33a, cce0fcb, f81231c |
| T10 | S13 | not started: blocked on device captures | blocked | |

Route evidence: the user asked for work across several agents and models; units are independent with mostly disjoint
surfaces, each several files. Each wave runs in isolated worktrees (shared hot files: `strings.ts`, `store.ts`,
`performer.ts`, `groove.ts`), merged by the parent, suite run once per wave.

## Log

- L1 (2026-12-06, user): "Empezá a trabajar en esto usando diferentes agentes, puedes usar Haiku, Sonnet y Opus segun sea requerido para optimizar el consumo de tokens, eres el orquestador, trabaja en todos los items y mejoras"
- L2: the "Compas today" column of the plan came from filename greps; every worker reconciles it with the real code first.
- L3: C1, C2, C4 stay unimplemented: their byte formats come only from OPEN MPK4's docs, never captured on this repo's device (AGENTS.md: never claim unobserved hardware behaviour).
- L4 (T5 findings): incoming clock already set the tempo (`followClock`, only with clock out off); Start/Continue/Stop were parsed but ignored; SPP not parsed. Choices made: Follow sends no clock out; the MIDI metronome plays besides the audio click; a new MIDI out port defaults to `both`; Follow runs the transport 80 ms behind the pulses (the local Play lead); clock is taken from the first input that sends it; sustain, bend, mod and pressure are not sent out; `external` layers still sound in the WAV export; when a port goes away its sounding notes are dropped (a helper restart while the synth keeps the notes can leave one hanging).
- L5 (T4 findings): Groove had no swing, so per-track swing has no song value to override (absent plays straight); the probability roll is a hash of seed, part, absolute sixteenth and track id; old songs get seed 1.
- L6 (2026-12-06, parent): running the renderer showed a blank page: `automation.ts` read `GROOVE_STEPS` at module top level while `groove.ts` imports it (a cycle Vitest does not hit). Fixed in 0674c0c with `src/core/moduleOrder.test.ts`. Track-row MIDI out and wheel selects were unstyled; compacted in e111b75 (synth rows 67 px, drum rows 50 px at 1347x845).
- L7: final state on `feat/open-mpk4-coverage`: 595 tests, build passes, app loads in the dev renderer with no console errors and Groove plays and stops. Not verified: sound, the MPK, a second MIDI device or external clock, macOS, Electron (`npm run app`). T10 (C1, C2, C4) still blocked on device captures.
