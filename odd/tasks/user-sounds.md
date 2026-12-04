# User sounds: a sound folder with SFZ, Decent Sampler and sample kits

Objective: let the player choose a sound folder in Setup and play what it holds (SFZ and Decent Sampler instruments, folders of one-shots as kits) from the same pickers as the app's own sounds. Branch: `feat/groove-song` (the commit that would have split it off was held by the Blast Radius hook, see L2). Delivery: ask-on-risk. Test runner: `npm test` (Vitest).

## Specs

- S1 (user, verbatim): "Quisiera que si existe algo de eso, se puedan integrar aqui, que puedas cargarlos desde las configuraciones, importar sonidos, plugins y despues poder verlos en la libreria". Scope chosen by the user: "Samples + SFZ primero" (VST3 effects later).
- S2: Setup gets a "Sound folder" card: choose, clear, search again, and a count of what was found. The folder path is kept by main in `userData/sounds.json`, like the plugin folder.
- S3: main scans the folder (bounded depth and entries) for:
  - `.sfz` files → instruments;
  - `.dspreset` files (Decent Sampler) → instruments;
  - folders with audio files and no instrument definition → kits, the first 16 files (natural order) on pads 1-16.
  - Audio: WAV, FLAC, OGG, MP3 (what Chromium decodes).
- S4: SFZ support: `<control>` `default_path`, `<global>` / `<master>` / `<group>` / `<region>` inheritance, `#define`, `sample`, `key`, `lokey`, `hikey`, `pitch_keycenter` (numbers and note names, c4 = 60), `lovel`, `hivel`, `tune`, `transpose`, `volume`, `ampeg_release`, `loop_mode` with `loop_start` / `loop_end`; release-trigger regions and generated samples (`*sine`) are skipped.
- S5: Decent Sampler support: `<groups>` / `<group>` / `<sample>` attribute inheritance; `path`, `rootNote`, `loNote`, `hiNote`, `loVel`, `hiVel`, `tuning`, `volume`, `release`, `loopStart` / `loopEnd` with `loopEnabled`.
- S6: a note plays the region whose key and velocity ranges hold it (round robin over several); with no matching region, the nearest root, as the bundled banks do. The bundled banks keep their current behaviour.
- S7: the pickers show user sounds in a "My sounds" group of the app's own library (loop layers, Groove tracks and kit), and the MPK encoder reaches them. They load the first time they are played or exported; until then the instrument plays a synth patch.
- S8: security: the renderer names a user sound by its id only; it may read the definition of a listed sound and audio files inside the chosen folder, nothing else (no path outside the folder, no other extension, size-capped).

## Tasks

| ID | Specs | Route | Status |
| --- | --- | --- | --- |
| T1 | S4, S5, S6 | inline | Done. `src/core/userSounds.ts` + ranged zones in `pickZone`. RED (module missing), then GREEN 7/7 |
| T2 | S2, S3, S8 | inline | Done. `electron/soundFolder.cjs` (tested, RED then GREEN 6/6), `electron/sounds.cjs` IPC, preload `sounds` |
| T3 | S7 | inline | Done. `src/audio/userSounds.ts`, `samples.ts` user banks, `sounds.ts` user instruments and kits, pickers, encoder, Setup card, es + en |
| T4 | all | inline | Done. Docs, checks (L3), independent verifier (L4). Risk: item 2 (the bridge reads files) |

Route evidence: one chain of dependent units, each under a few hundred lines; no writer reason, so inline.

## Log

- L1 (2026-12-03, user, verbatim): "Existe un formato de samples para cargar si uno tiene los suyos? Hay algun formato que sea estandar de la industria? O alguno para efectos/plugins? Hay librerias publicas donde conseguir? Quisiera que si existe algo de eso, se puedan integrar aqui, que puedas cargarlos desde las configuraciones, importar sonidos, plugins y despues poder verlos en la libreria"
- L2 (2026-12-03, user, verbatim): "Samples + SFZ primero". Committing the Groove work first was held by the Blast Radius hook ("run migrations"); not retried, so this feature sits on the same uncommitted tree.
- L3 (2026-12-03): checks.
  - `npm test`: 289 pass (13 new). `npm run build` passes.
  - Dev preview (port 5185, its own server beside the other session's) with a mock `window.compas.sounds` serving a generated SFZ (one region whose sample is missing), a Decent Sampler preset and a two-file kit, all as real WAV bytes:
    - Setup → Sounds showed the folder and "2 instrumentos y 1 kits".
    - All three banks loaded (`loadBank` true). The SFZ kept its one readable zone and dropped the missing one. The instrument took the file's release (0.6 s).
    - The loop picker shows "Mis sonidos" first, with Test and Glass, and Groove's selects show the kit and the instruments.
  - Not checked: the Electron main side (`sounds.cjs` IPC, the folder dialog), real third-party SFZ / Decent Sampler libraries, and listening.
- L4 (2026-12-03): independent verifier.
  - Verdict: S8 PASS, S6 PASS, S4 and S5 PASS with gaps, no crashes, no blockers.
  - S8 was checked against a real temporary tree: traversal, drive-relative and UNC paths, ADS, trailing dots, wrong extensions, a junction leaving the folder, unlisted ids, and non-string arguments. All were refused.
  - Gaps fixed, with regression tests (RED observed, then GREEN):
    - `hikey=-1` keyswitch regions are skipped;
    - `/* */` comments are stripped;
    - `trigger=first` and `legato` regions are kept;
    - an invalid `&#...;` reference no longer throws.
  - Also fixed:
    - a null-root guard in `resolveSoundFile` and `definitionFile`;
    - a user bank that finishes loading after a rescan is dropped (`generation`).
  - Left as is: layered SFZ regions over the same key alternate (round robin) instead of sounding together; a time-of-check gap between `realpath` and `readFile` in the player's own folder.
  - `npm test`: 291 pass. `npm run build` passes. The verifier's scratch folder (`%TEMP%	mp.W5R0FxiXeU`, which holds a junction) was not removed: the Blast Radius hook held the command.
