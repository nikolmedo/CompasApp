# Groove: step sequencer view

Objective: a separate Groove view that works like a groovebox sequencer, driven from the screen and the MPK, with its own pattern data. Branch: none yet. The working tree on `main` already holds uncommitted work from earlier requests, so work-unit commits wait until the user decides how to commit. Delivery: ask-on-risk. Test runner: `npm test` (Vitest, `src/core/core.test.ts`).

## Specs

- S1 (delivery 1 of 4, accepted): "Secuenciador base: 7 pistas × 16/32 pasos, edición desde la pantalla y los pads, y notas cargadas con el teclado."
- S2: patterns are separate data, not the Tocar loop. User: "Datos propios". Tocar and Aprender keep working as before.
- S3: from the earlier proposal the user accepted:
  - "Pads: los 16 pasos de la pista elegida, con sus colores y una luz que avanza con el playhead."
  - "Teclado: mantenés un paso y tocás una tecla o un acorde para cargarlo. También podés grabar en vivo y que se cuantice a la grilla de pasos."
  - "Perillas: las de la pista elegida."
  - "Encoder: cambia de pista."
  - "PLAY / REC / UNDO: lo mismo que hoy."
- S4: it reuses the engine, sounds, knobs, scale and MIDI connection.
- Later deliveries are out of scope for now. 2: per-step velocity, length, probability, micro-timing and mutate. 3: 8 patterns per track, chaining, scenes and knob recording. 4: sidechain and "Pasar al loop".

## Tasks

| ID | Specs | Route | Status |
| --- | --- | --- | --- |
| T1 | S1, S2 | inline | Done. Pure model in `src/core/groove.ts`: tracks, steps, toggling, notes per step, events per step window, validation. RED observed (module missing), then 6 tests GREEN |
| T2 | S2-S4 | inline | Done. Store state (persisted, validated), undo, mix channels, scheduler, keys / pads / encoder / knobs routing in Groove view, live record |
| T3 | S1, S3 | inline | Done. `Groove` view: grid, track list, length, kit, page, playhead; Controller below; strings es + en; README, AGENTS |
| T4 | all | inline | Done in the preview; MPK hardware not checked (see L4) |

Route evidence: T1 to T3 each depend on the one before, with no parallel units and no writer reason, so all run inline.

## Log

- L1 (2026-12-01, user, verbatim): "Crees que hay funciones del Novation Circuit Tracks Groovebox Sequencer  que puedas integrar por software? Yo quería comprar ese y era caro, quizas puedas crear una vista que pueda tener como un sequencer y que usando el teclado lo pueda accionar, crees que es posible tener algo así en una vista aparte, sin modificar lo que ya tenemos hasta ahora integrando funcionalidades actuales, pero a la vez convirtiendolo en un groovebox sequencer?"
- L2 (2026-12-01, user, verbatim): "Datos propios". Start with delivery 1.
- L3 (2026-12-01): design for delivery 1.
  - Tracks: 4 drum tracks (one pad of the Groove kit each, starting on Kick, Snare, Closed Hat and Clap) and 3 synth tracks (instruments with their own knobs).
  - Steps: 32 are stored per track; the length chosen (16 or 32) is what plays.
  - Pads: in the Groove view the 16 pads are the steps of the selected track on the shown page.
    - A drum pad toggles its hit.
    - A synth pad is held while keys load notes into it. Released without notes, it clears a filled step or fills an empty one with the last notes.
  - Engine channels: `groove:drums` and `groove:<id>`.
  - Play in the Groove view plays the pattern instead of the loop.
- L4 (2026-12-01): delivery 1 is done. Checks:
  - `npm test`: 116 pass. `npm run build` passes.
  - In the dev preview at 1280x800:
    - 7 tracks.
    - Drum steps toggle on click.
    - A picked Synth 1 step took C4 E4 G4 from three computer keys played together.
    - The pads show the picked track's steps. The knobs say "Synth N". The pad mode toggle and the loop controls are hidden.
    - Play walks the playhead over the steps.
    - Record placed a key on the nearest step of Synth 2.
    - Undo and redo restore the pattern.
    - A tap on a filled synth pad cleared the step.
    - The Tocar loop was untouched, and its knobs went back to "Capa 1".
  - Found while checking: the Learn view's groove lesson already uses the `.groove-row` and `.groove-head` classes, so the view's classes are `seq-*`.
  - Not checked: the MPK's own pads, keys, encoder and knobs in this view, and listening by ear.
  - Commits: none. The tree on `main` holds earlier uncommitted work.
  - Next: delivery 2 (per-step velocity, length, probability, micro-timing, mutate), when the user asks.
