# VST3 plugins

Objective: host third-party VST3 instruments next to the app's own sounds. Branch `feat/vst3-plugins`, from `main` e0aa0f0.
Delivery: ask-on-risk. Tests: Vitest (`npm test`) for `src/core`; the native helper is checked by building it and running it against installed plugins.

## Specs

- **S1** Scan installed plugins: "que pueda levantar los VST, AAX y VST3 que esten instalados en los directorios por default de esos componentes o seleccionando un directorio donde buscarlos". Scope agreed later: VST3 only (AAX is Pro Tools only, VST2 no longer licensed for new hosts). Default folders: Windows `C:\Program Files\Common Files\VST3`, macOS `/Library/Audio/Plug-Ins/VST3` and `~/Library/Audio/Plug-Ins/VST3`, plus one user-chosen folder (persisted).
- **S2** "Cuando haya algunos propios y otros externos o de terceros, debe haber dos tabs para filtrarlos" in the sound picker: own (the app's instruments) and external (third-party plugins).
- **S3** "desde configuracion se debe poder seleccionar para mostrar solo libreria externa, solo libreria local de la app o ambas". Setting in Setup.
- **S4** A loaded plugin plays like any instrument: notes from keys, pads, loop and arpeggiator; its audio goes through the app's mix (approved option "Mezcla de la app": helper renders, PCM to an AudioWorklet, same clock as the loop). Its own editor opens in a native window.
- **S6** "Arreglá los avisos que dejó la revisión": the review's advisory findings (L10, full list in L11) are fixed, each with a test where one can observe it.
- **S5** Native build in CI (Windows, macOS), docs in AGENTS.md and README, unverified parts stated. Windows ships the x64 helper in both installers (see L8).

Architecture (approved 2026-12-02): native helper `compas-vst-host` (C++, Steinberg VST3 SDK v3.8.1, MIT) spawned by `electron/main.cjs`. Renderer never sends a path, only plugin ids. One helper serves the session; scanning runs each module in its own short-lived helper so a crashing plugin only marks itself broken.

## Tasks

| ID | Specs | Route | Status | Commit |
| --- | --- | --- | --- | --- |
| T1 | S2, S3 | inline | done | 296d3f4, c21381e, 5f0b1dc |
| T2 | S1 | inline | done | 7241dc0, 301cdec |
| T3 | S4 | inline | done | 7241dc0, cd35ab0, 3996b6a, 458eb9e |
| T4 | S4 | inline | done | 338f205 |
| T5 | S5 | inline | done | 127dc77, docs commit |
| T6 | S6 | inline | in progress | |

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
- L7 (2026-12-02): end to end in Electron (scratch userData, driven over DevTools), mda Piano: scan lists 6 instruments; the picker shows Propios/Externos; a key plays the plugin through the app mix; a starter loop soloed on a plugin layer plays, Stop leaves only the release tail; killing the helper mid-loop spawns a new one and the loop sounds again within about a second; quitting leaves no helper. Fixes from this run: `alloff` now also drops notes scheduled after it (smoke test pins it); the helper reported `editor: true` for any plugin with a controller, now it probes `createView` (mda Piano has none; AIR Studio Instrument Collection opens a window); the editor button sat over the next layer label; the encoder ignored the library setting (`soundChoices`, tested); `quit` now kills a helper still running after 2 s and holds the app quit until it is gone. Two earlier dev instances exited between runs with nothing in the log; not reproduced in later runs of several minutes.
- L8 (2026-12-02): this machine is Windows on ARM (Node `arm64`); every helper test ran the x64 build emulated, loading x64 plugins. Decision: ship the x64 helper in both Windows installers, since most vendors ship x64-only VST3. The helper links only system DLLs (static CRT). Packaged check: `electron-builder --win --dir` puts the helper and `VST3-SDK-LICENSE.txt` in `resources/vst-host`; the packaged app (with `--user-data-dir` on scratch) finds it, loads the worklet from the asar, plays mda Piano and quits cleanly.
- L9 (2026-12-02): not verified: macOS build, signing and entitlements (first compiled by CI); Groove synth tracks on a plugin; why AIR DrumSynth and Studio Instrument Collection render silence. WAV export leaves plugin layers out (no fallback synth), documented in README.
- L10 (2026-12-02): native review (4 lenses, consent granted) found one candidate-caused CRITICAL: `held` was updated when a note command arrived, so a loop note (on and off sent together) was never held and `alloff` dropped its note-off, leaving sustaining plugins stuck after Stop. Fixed in 6c5cbca: `held` follows rendered events and `alloff` also releases notes queued before its frame; the smoke test now checks a held mda JX10 note stopped by `alloff` against the same note released by a note-off (RED before the fix: 0.479 vs 0.155). Targeted validation approved; review acknowledged. Advisory follow-ups (non-blocking): macOS entitlements scope, scan of symlinked folders, failed opens never retried and silent in the UI, a plugin that crashes on load can respawn the helper repeatedly, a hung load blocks other instances' renders, a scan failure stays cached until the module changes, `cancelGroup` silences every plugin, a spawn error can leave a host object marked alive.
- L11 (2026-12-02, user, verbatim): "Arreglá los avisos que dejó la revisión". Findings: R1-001 entitlements scope, R1-002 unchecked frame sizes, R2-001 tempo command never sent, R2-002 block-size limits disagree, R2-003 two message discriminants, R2-004 dense list ternary, R2-005 load timer not cleared, R2-006 `self` in ui_mac.mm, R3-failed-open-never-retried / R4-load-failure-silent, R3-first-noteoff-lost, R3-cancelgroup-silences-all-plugins, R3-hung-load-blocks-helper / R4-load-blocks-all-renders, R4-crash-respawn-loop, R4-scan-failure-cached, R4-spawn-error-zombie-host. R1-001 checked at the source: electron-builder 26.18's default `entitlements.mac.plist` (used for the app and every nested binary when none is given) already holds allow-jit, allow-unsigned-executable-memory and disable-library-validation, and it has no per-file entitlements option; the custom file only duplicated it.
