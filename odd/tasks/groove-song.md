# Groove song: parts, arrangement, files and export

Objective: turn the Groove pattern into a song of parts on a timeline, with save, open and WAV export from the Groove view, a knob panel in place of the keyboard, and better navigation. Branch: `feat/groove-song`. Delivery: ask-on-risk. Test runner: `npm test` (Vitest).

## Specs

- S1: "no tiene para guardar el proyecto, guardar el wav, etc." Groove gets Save, Open and Export WAV in its own bar.
- S2: "Tampoco deja mas de 32 pasos como maximo, quizas sería bueno que permita ir armando una linea del tiempo con varios patterns, para ir sumando el coro, el verso, etc."
  - Parts: up to 8, each with its own steps and length (16, 32 or 64 steps), renamable.
  - Kit, sounds, knobs and mute stay per track for the whole song (plugin instances and states are keyed by channel).
  - Arrangement: an ordered list of slots, each a part and a repeat count.
- S3: "en este modo no es necesario mostrar abajo el piano [...] lo puedes sacar, quizas si debes mostrar que es lo que hacen y en que posición están los knobs, sobre todo para guardar el estado de cada capa y poder saber cual es el estado actual y que mover [...] adapta el diseño de los knobs para hacerlo visible."
- S4: "busca seguir mejorando la navegación, sobre todo para cuando haya mas de 16 pasos y alguna manera de navegar entre las diferentes partes de la cancion."
  - Step pages with an indicator; pages and parts follow the playhead while playing (Follow).
  - MPK in Groove: encoder push = next page, SHIFT + encoder push = next part, LOOP = Part / Song.
- S5: "Se debe tambien poder reproducir la cancion completa o solo el fragmento en el que se esté trabajando actualmente." Play mode Part (loops the part being edited) or Song (walks the arrangement, then starts over).
- S6 (export, user answer verbatim): "Puedes grabarlo en background reproduciendolo pero sin que el usuario lo escuche? Quizás simulando algún device de salida o algo así? (Esto solo aplica a cuando se quiere exportar el wav, para guardar el proyecto intenta hacerlo en un json o algo así, pero con extensión propia, que luego el programa sepa cómo abrir y leerlo y que distinga entre groove y teclado normal"
  - WAV: rendered silently and offline. Plugin tracks are rendered by their own instances in the helper (opened from the saved states, pulled block by block), then mixed with the built-in sounds in an `OfflineAudioContext`.
  - Project: a `.compas` file (JSON) with `kind: 'groove' | 'loop'`; opening it switches to that view. Old `.compas.json` files still open.
- S7: existing saved patterns and song files keep every hit: an old-shape groove becomes a one-part song.

## Tasks

| ID | Specs | Route | Status |
| --- | --- | --- | --- |
| T1 | S2, S5, S7 | inline | Done. Core model in `groove.ts`: parts, arrangement, `positionAt`, events per mode, migration of the old shape. RED observed (12 failing), then GREEN. Risk: item 1 (persisted format) |
| T2 | S1, S4, S5, S6 | inline | Done. Store `grooveMode`, `grooveFollow` (persisted, validated); scheduler, live record and pads through `positionAt`; `grooveNow` follow; encoder push / SHIFT + push / LOOP; `.compas` with `kind` |
| T3 | S6 | inline | Done. `renderPluginOffline` (with warm-up) + `exportGrooveWav`; built-in path checked in the browser; the plugin path's exact sequence run against the real helper and AIR Studio Instrument Collection from node (L5); not run inside Electron |
| T4 | S1-S4 | inline | Done. File bar, song lane, parts bar, page tabs, knob strip in place of the keyboard; es + en strings; README, AGENTS |
| T5 | all | inline | Done in the browser preview; Electron, plugins and MPK not checked (L4) |

Route evidence: each task depends on the one before; no parallel units, no writer reason, so all run inline.

## Log

- L1 (2026-12-03, user, verbatim): "Me gusta el modo groove, pero no tiene para guardar el proyecto, guardar el wav, etc. Tampoco deja mas de 32 pasos como maximo, quizas sería bueno que permita ir armando una linea del tiempo con varios patterns, para ir sumando el coro, el verso, etc. Ademas, en este modo no es necesario mostrar abajo el piano, va a quedar siempre muy cortado por que usa mucho de la pantalla todo el resto, asi que lo puedes sacar, quizas si debes mostrar que es lo que hacen y en que posición están los knobs, sobre todo para guardar el estado de cada capa y poder saber cual es el estado actual y que mover, pero el resto del teclado no hace falta, adapta el diseño de los knobs para hacerlo visible. La navegación entre bank a/b y que los pads se iluminen en el teclado es increible, muy bien logrado, busca seguir mejorando la navegación, sobre todo para cuando haya mas de 16 pasos y alguna manera de navegar entre las diferentes partes de la cancion. Se debe tambien poder reproducir la cancion completa o solo el fragmento en el que se esté trabajando actualmente"
- L2 (2026-12-03): design proposed in chat (parts, arrangement, Part / Song, navigation, knob panel); the user answered only the export question (S6), so the rest stands as proposed.
- L3 (2026-12-03): baseline on the dirty tree: `npm test` 266 pass, `npm run build` passes. The tree already holds uncommitted work from the plugin-params request (Macro 7/8 for Reverb/Delay) in `performer.ts`, `plugins.ts` and docs.
- L4 (2026-12-03): checks.
  - `npm test`: 275 pass. `npm run build` passes.
  - Dev preview at 1400x900, storage seeded with an old-shape pattern (32 steps, kick, snare, chords on Synth 1):
    - It loaded as part A, 32 steps, every hit and chord in place.
    - Duplicate made part 2, renamed "Coro"; the song lane showed A then Coro.
    - Song mode: the grid followed A, then Coro, page 17 included; slot and part tabs lit.
    - The knob strip showed Synth 1/2/3 and every knob's function and value; no keyboard.
    - Save wrote `groove.compas` (`version: 2`, `kind: 'groove'`, both parts). Opening it from Tocar switched to Groove with both parts.
    - Song WAV: 12.55 s (10 s song + tail), non-silent, rendered in 0.5 s with nothing heard.
  - Not checked: Electron; the MPK's encoder push, SHIFT + push and LOOP in Groove; listening by ear. The plugin render: see L5.
- L5 (2026-12-03): the offline plugin render, driven from node against `native/build/Release/compas-vst-host.exe` and AIR Studio Instrument Collection with the export's exact sequence (load 44100 / block 2048, commands through `commandFor`, 8 renders in flight).
  - Without a warm-up: 130/130 blocks, contiguous, 6 s rendered in 0.5 s, but peak 0: silent.
  - With a 10 s wait before the notes: peak 0.36. AIR loads its samples in the background after `load`.
  - A single probe note at frame 0 never sounded, even after 30 s; notes sent later did. A note that starts while it loads stays silent.
  - Fix: the probe note restarts every 8 blocks until a block sounds (or 30 s), then `alloff` and a 3 s fade, then the song from a later frame.
  - Result, twice: sound after about 2.5 s, peak 0.36, 130/130 blocks in about 0.1 s. The output is at -97 dB before the first note, so nothing leaks from the probe.
  - This may also explain the "AIR plugins render silence" entry in AGENTS.md (notes played right after a load). That is not diagnosed live.
- L6 (2026-12-03): from the advisor review.
  - The raw old-shape pattern is kept once under `compas.v1.groove-before-parts`, because `main` would read the new shape as an empty pattern.
  - `groovePage` is no longer persisted: with Follow it changes every bar.
  - The Groove WAV plays the player's own pad audio files as live.
  - More preview checks:
    - A 64-step part shows 4 pages, and the grid crossed from 1-32 to 33-64 while playing.
    - The arrangement's add, repeat, move and remove work, and undo works, including after deleting a part.
    - Record in Song mode put E4 into Coro, the part playing, and left A untouched.
    - Tocar keeps its keyboard and knobs.
    - Save from Tocar writes `loop.compas` with `kind: 'loop'`.
    - A version-1 `.compas.json` with an old-shape groove opened in Groove as part A.
- L7 (2026-12-03): independent verifier on S7 (persisted format): PASS on all five questions (old shape loses nothing, round-trip, invariants, cursor after undo / open, other loss paths). Two low risks fixed with a regression test:
  - Broken parts dropped on load shifted the song's and the cursor's part indexes; they are now remapped. RED observed, then GREEN.
  - Undo left a picked step selected; `restore` now clears it.
  - Left as is: the backup key is written once, so going upgrade -> `main` -> upgrade again backs up only the first old pattern.
  - `npm test`: 276 pass. `npm run build` passes. Commits: none yet. The tree also holds the earlier plugin-params work, and how to commit it is the user's call.
