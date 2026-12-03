# VST3 on the pads, and a plugin sound per layer

Objective: the drums layer (and the Groove kit) can play a VST3 instrument from the pads, and every layer keeps its own plugin state, so two layers on the same plugin sound different and stay that way. Branch `feat/vst3-pads-and-state`, from `main` 7baed9d.
Delivery: ask-on-risk. Tests: Vitest (`npm test`); the helper by `native/test/smoke.cjs` against Steinberg's mda instruments.

## Specs

- **S1** "Los pads tambien deben admitir el uso de plugins vst3." The drums layer's sound picker lists the external library like the keyboard layers do; with a plugin chosen, pad `i` plays note `36 + i` on it (the notes the MPK pads send), live, recorded and in loop playback, with a short gate. Stop silences it. Pad names and colours follow the General MIDI drum map for notes 36 to 51. Also the Groove kit (`groove:drums`).
- **S2** "Ademas cada capa puede tener un sonido diferente que venga desde el mismo plugin, revisa si necesitas multiples instancias o como se hace eso". Answer: one instance per layer (already how `PluginRack` works); what was missing is per-instance state. Each layer's plugin state (component + controller, VST3 `getState`/`setState`) is captured when the plugin reports a change and before a song is saved, restored whenever the instance opens (app start, helper restart, song open), persisted under `compas.v1` and inside saved songs.
- **S3** Two instances of the same module are independent: the helper loads a module once and shares it, so unloading one instance never runs the module's exit code under the other. Smoke test: two loads, unload the first, the second still renders and keeps its own state.
- **S4** Docs (AGENTS.md, README), unverified parts stated.

## Tasks

| ID | Specs | Route | Status | Commit |
| --- | --- | --- | --- | --- |
| T1 | S1 | inline | done | da63747 |
| T2 | S2, S3 | inline | done | da63747 |
| T3 | S2 | inline | done | da63747 |
| T4 | S4 | inline | done | da63747 |

- T1: plugin kit (GM names and kinds) in `sounds.ts`, engine drum branch, rack channels for drums and Groove kit, pickers, encoder.
- T2: helper `getstate`/`setstate`, shared modules, change notification; smoke test.
- T3: main: open with state, state events, `plugins:state`; renderer: per-channel state in the store, persisted, in songs, validated in `load()`.
- T4: docs.

## Log

- L1 (2026-12-02, user, verbatim): "Los pads tambien deben admitir el uso de plugins vst3. Ademas cada capa puede tener un sonido diferente que venga desde el mismo plugin, revisa si necesitas multiples instancias o como se hace eso"
- L2 (2026-12-02): handed over from another session, which keeps redesigning `src/ui/Setup.tsx` in the main checkout; this work avoids Setup.
- L3 (2026-12-02): the helper loaded a module per instance, so two instances of one plugin each ran its init and, on unload, its exit code under the other. Now `moduleFor` shares one module per path (main thread only).
- L4 (2026-12-02): state format measured: mda JX10 8084 bytes (a VST2 bank of 52 programs), mda Piano 1352, AIR Studio Instrument Collection 996 (base64 lengths). The mda plugins apply a restored state at their next process block, so `state.cjs` renders one before reading back. `node native/test/state.cjs`: "ok: states 8084 bytes; instances differ by 0.811; second plays after first unloads". `smoke.cjs` still passes.
- L5 (2026-12-02): Electron run, scratch userData, production bundle, driven over DevTools with an analyser tap on each plugin stream: the drums picker shows Propios/Externos; mda Piano on the drums layer; pad 1 peaks 0.064 on that channel (0 before); pads read Kick, Side Stick, Snare, Clap... Two layers on mda JX10 given different saved states, then the page reloaded: their live instances report exactly those two states. App quit leaves no helper. Found in passing (not from this change): a page reload keeps the previous page's instances open in main until the window closes.
- L7 (2026-12-02): independent verifier (security surface): one blocker. The helper allowed 8 MB of state, but the app's frame limit only fits 4 MiB of base64. A plugin with a 3-8 MB state would make the app kill the helper on every save or edit. Fix: the helper's cap is now `kMaxStateChars` (4 MiB, the same as `MAX_STATE_CHARS`), and `kMaxStateBytes` is derived from it. `electron/vst.test.ts` pins the two constants together, and `state.cjs` checks that an oversized `setstate` is refused. After the rebuild: 234 tests pass, the build passes, and `state.cjs` and `smoke.cjs` pass. The getstate refusal for a real plugin with a state over 3 MB is not exercised, because no such plugin is installed. Advisories were left as they were: no cap on the stored states count, and re-arming `changed` inside getState.
- L6 (2026-12-02): not verified: the state push after an edit in a plugin's own window (mda has no window; AIR's needs a human), saving and opening a song in the app (unit-tested), macOS, why AIR DrumSynth and Studio Instrument Collection render silence.
- L8 (2026-12-02): the user approved committing; one commit `da63747` holds T1-T4. The pads and the state work share the same files, so they were not split.
- L9 (2026-12-02, user, verbatim): "Tanto en la capa de pads, como en la capa 2 y 3, funciona bien el abrir el plugin externo o su ventana, pero en la capa 1 no me abre nada. Podrías revisar este bug y ademas acomodar el nombre de mejor manera para que no se pise con los textos de capa y que se vea menos apretado? Mejora la UI/UX de eso"
- L10 (2026-12-02, user, verbatim): "Cuando inicia, está asi y no muestra ningun indicio de que este cargando la integracion o haciendo algo. Deberia indicarlo de alguna manera, aunque sea con el icono de abrir el plugin pero en gris como deshabilitado o con un loading indicator, algo"
- L11 (2026-12-02): the bug was not specific to layer 1. The first editor opened in a helper session stayed behind the app: Windows refuses SetForegroundWindow to a background process, and a second click only called focus(), which failed the same way. This was reproduced with the helper alone and Studio Instrument Collection (four instances); in two runs the first window opened stayed hidden and the second showed. focus() now raises the window through HWND_TOPMOST and then HWND_NOTOPMOST, and flashes the taskbar if it cannot take the foreground. After the rebuild, the first window shows on top. The rack now reports open channels (`pluginsOpen`); `PluginEditorButton` shows a disabled spinner while a plugin is opening, and the audio (and with it the rack) starts once the host lists its plugins and a layer uses one, so plugins open at startup instead of at the first note. Layer names are on one line with an ellipsis in a 208px column, the full name is in the tooltip, and the window button is aligned at the right. Checked in Electron: four layers open at start without any input, and the loading button is disabled, at 0.55 opacity, animated, with the title "Abriendo el plugin…". Not checked: the Groove bar layout with a plugin kit.
