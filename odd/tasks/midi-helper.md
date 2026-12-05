# MIDI helper process (Windows)

Objective: on Windows, move MIDI out of Chromium into `compas-midi-host`, a separate WinMM process that main supervises, so unplugging the MPK never freezes the app. Branch `feat/midi-helper`. Delivery: ask-on-risk. Tests: Vitest (`npm test`), `node native/test/midi.cjs` for the helper.

## Specs

- S1. "si desconecto el equipo midi (el hardware) la app queda trabada ... Toda la ventana queda sin responder": on Windows the renderer never opens a Web MIDI session (`requestMIDIAccess`); MIDI goes through the helper, and unplugging or replugging the MPK leaves the window responsive.
- S2. Same behaviour as today: every input port is opened and read (short messages and SysEx), control-port echoes are dropped, clock goes to the performance port, the screen and pad lights go to the DAW port, unplug releases held keys, pads, SHIFT and sustain, replug reconnects on its own, a port another program holds shows `portBusy`, Disconnect releases every port and Connect takes them back.
- S3. Supervision: main restarts the helper when it exits or stops answering; the renderer sees the ports again after the restart.
- S4. "Al cerrar el programa o al reiniciarlo para actualizar, no generaría problemas ni quedarían procesos huerfanos?": quitting (and quit-to-update) asks the helper to quit and kills it after a grace period, as for the VST helper; the helper also ends itself when its stdin closes or the app's process is gone, so no helper outlives the app.
- S5. Security: the bridge carries port ids and bytes only. Main checks every send: a known output, data bytes in range, a bounded length, and SysEx only with the ids AGENTS.md allows the app to send.
- S6. macOS keeps Web MIDI. Without a helper (not built in dev) Windows falls back to Web MIDI.
- S7. Packaging: the helper is built by the same CMake project, staged with `cmake --install` into the shipped `vst-host` resources folder, and smoke-tested in CI on Windows.

## Tasks

| ID | Specs | Route | Status | Commit |
| --- | --- | --- | --- | --- |
| T1 | S2, S4, S7 | inline | done, not committed | `native/test/midi.cjs` passes |
| T2 | S3, S4, S5 | inline | done, not committed | `electron/midiHost.test.ts` 8 pass |
| T3 | S1, S2, S6 | inline | done, not committed; verified on the MPK (L6) | `src/state/midiHelper.test.ts` 6 pass |
| T4 | S1-S7 docs, AGENTS.md, decision log | inline | done, not committed (decision log L74) | |

T1 native helper + CMake + `native/test/midi.cjs` + CI step. T2 `electron/midi.cjs` (pure checks, process wrapper, tested), main registration, preload bridge. T3 renderer backend switch in `performer.ts` / `deviceDisplay.ts`. T4 docs.

Route evidence: one chain of dependent steps sharing one protocol; no Writer trigger, so inline.

Risk: item 2 (preload bridge grows), item 5 (installer contents, CI).

## Log

- L1 (2026-12-04, user): "Primero haz commit, push y mergea el PR con el cambio que tienes sin subir. Hazle release tambien. Luego de eso si, comienza la separación del proceso"
- L2 (2026-12-04, user): "Al cerrar el programa o al reiniciarlo para actualizar, no generaría problemas ni quedarían procesos huerfanos? Si no va a pasar, entonces puedes empezar a trabajar en esto"
- L3 (2026-12-04, evidence): a WinMM probe in its own process held all 9 MPK ports through 3 unplugs and 2 replugs: MIM_CLOSE on every input, every close returned in <=1 ms, ports reopened in <0.1 s, 852 messages received, heartbeat never paused.
- L4 (design): WinMM calls (open, close, send, device polling, ping) run on one worker thread, so `ping` answers only while WinMM answers; input arrives through a CALLBACK_FUNCTION that only posts it (PostThreadMessage) to an input thread, which re-adds the SysEx buffers (a WinMM callback may not call midiIn functions). Port ids are `in:<name>#<n>` / `out:<name>#<n>`, stable across replug although WinMM indexes shift.
- L5 (2026-12-04): suite 334 tests and build pass; helper smoke test passes (including exit when its parent dies). The commits were refused by the session's permission check and are left to the user. The app on the device is untested: the installed Compas was running and holds the single-instance lock and the MPK.
- L6 (2026-12-04, user): "Esta funcionando perfecto" after two unplugs and replugs in the dev app on the helper. The page answered every 250 ms probe within 150 ms; on window close both helpers exited and no app process remained (the main process waited only for the debugger socket of the test launcher). Not verified: a packaged installer build, quit-to-update, macOS (unchanged path).
- L7 (2026-12-04, review R4-001, resilience): retrying a busy port closed and reopened every working port every 2 s, dropping note-offs and resetting outputs. Fixed: `reopen` keeps every handle whose port is still listed and alive, opens only new or unopened ports, closes only those gone or dead (input close notice, failed send), and reports only when the list changes (always on connect). Two helpers on the MPK showed both opening every port: Windows MIDI Services shares them, so the busy retry could not be run on the device.
