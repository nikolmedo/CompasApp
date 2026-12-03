# VST3 plugins

Objective: host third-party VST3 instruments next to the app's own sounds. Branch `feat/vst3-plugins`, from `main` e0aa0f0.
Delivery: ask-on-risk. Tests: Vitest (`npm test`) for `src/core`; the native helper is checked by building it and running it against installed plugins.

## Specs

- **S1** Scan installed plugins: "que pueda levantar los VST, AAX y VST3 que esten instalados en los directorios por default de esos componentes o seleccionando un directorio donde buscarlos". Scope agreed later: VST3 only (AAX is Pro Tools only, VST2 no longer licensed for new hosts). Default folders: Windows `C:\Program Files\Common Files\VST3`, macOS `/Library/Audio/Plug-Ins/VST3` and `~/Library/Audio/Plug-Ins/VST3`, plus one user-chosen folder (persisted).
- **S2** "Cuando haya algunos propios y otros externos o de terceros, debe haber dos tabs para filtrarlos" in the sound picker: own (the app's instruments) and external (third-party plugins).
- **S3** "desde configuracion se debe poder seleccionar para mostrar solo libreria externa, solo libreria local de la app o ambas". Setting in Setup.
- **S4** A loaded plugin plays like any instrument: notes from keys, pads, loop and arpeggiator; its audio goes through the app's mix (approved option "Mezcla de la app": helper renders, PCM to an AudioWorklet, same clock as the loop). Its own editor opens in a native window.
- **S5** Native build in CI (Windows x64/arm64, macOS), docs in AGENTS.md and README, unverified parts stated.

Architecture (approved 2026-12-02): native helper `compas-vst-host` (C++, Steinberg VST3 SDK v3.8.1, MIT) spawned by `electron/main.cjs`. Renderer never sends a path, only plugin ids. One helper serves the session; scanning runs each module in its own short-lived helper so a crashing plugin only marks itself broken.

## Tasks

| ID | Specs | Route | Status | Commit |
| --- | --- | --- | --- | --- |
| T1 | S2, S3 | inline | pending | |
| T2 | S1 | inline | pending | |
| T3 | S4 | inline | pending | |
| T4 | S4 | inline | pending | |
| T5 | S5 | inline | pending | |

- T1: pure library filter in `src/core/plugins.ts` + tests; tabs in the sound pickers; `library` setting in store and Setup; strings es/en.
- T2: native helper `--scan`; main-process scan of default + chosen folder with cache; preload `plugins` bridge (list, chooseFolder, rescan).
- T3: helper `--serve`: load, notes, render on request, editor window, unload.
- T4: AudioWorklet stream, engine routing for `vst3:` sounds, MessagePort wiring through main.
- T5: CI and release build of the helper, `extraResources`, docs.

## Log

- L1 (2026-12-02, user, verbatim): "Haz tambien que pueda levantar los VST, AAX y VST3 que esten instalados en los directorios por default de esos componentes o seleccionando un directorio donde buscarlos. Cuando haya algunos propios y otros externos o de terceros, debe haber dos tabs para filtrarlos y desde configuracion se debe poder seleccionar para mostrar solo libreria externa, solo libreria local de la app o ambas"
- L2 (2026-12-02): user agreed to VST3 only after being told AAX cannot be hosted and VST2 is not licensed for new hosts.
- L3 (2026-12-02): license checked at the source: vst3sdk `LICENSE.txt` is MIT (Copyright (c) 2026 Steinberg); vst3_base, vst3_pluginterfaces, vst3_public_sdk report MIT; VSTGUI is not used by the host. Installed for testing: `DrumSynth.vst3`, `Studio Instrument Collection.vst3`, both single-file x64 DLLs without `moduleinfo.json`. Toolchain: VS 2022 Build Tools, MSVC 14.44 (x64 and arm64), bundled CMake.
- L4 (2026-12-02, user choice): audio path "Mezcla de la app (Recomendado)".
- L5 (2026-12-02): `--scan` lists both installed plugins as `Instrument|Synth`. They load and process without errors but output silence on every note tried (activation or content, not diagnosed). Steinberg's mda sample instruments, built from the pinned SDK (`native/test`, option `COMPAS_TEST_PLUGIN`), make sound: a note sent for frame 1000 starts on frame 1000.
- L6 (2026-12-02): the mda plugins print debug text to stdout when notes pile up, which broke the framed protocol (28 of 188 blocks read). The helper now writes the protocol to a private copy of stdout and points fd 1 (and the Win32 stdout handle) at stderr before loading plugins; `native/test/smoke.cjs` reproduces the case with 24 overlapping notes and gets every block back.
