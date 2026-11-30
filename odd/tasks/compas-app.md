# Compas: desktop companion app for the Akai MPK mini IV

Objective: an Electron desktop app (Windows + macOS) to loop, play and learn with the MPK mini IV. Branch `feat/compas-app`.
Delivery: `exception-ok` (greenfield app, single local branch, no PR requested). Test runner: `npm test` (vitest), type check `npm run build`.

## Specs

- S1 "aplicación desktop" that "Debe ser compatible con mac o con windows". Electron (same Chromium on both), mac + win build targets configured. Assumption: the mac build cannot be produced or tested from this Windows machine.
- S2 "permita grabar loops". MIDI looper on the audio clock: count-in, metronome, record, overdub, undo/redo, quantize, mute/clear per track, save/load.
- S3 "elegir diferentes instrumentos/sonidos para las teclas y para los pads otro diferente". Independent sound per melodic track and a separate kit for the pads. Sounds are synthesized (offline, no downloads); pads also accept user audio files.
- S4 "usar el 100% de sus funcionalidades". Inventory from User Guide v1.1: 25 velocity keys, 8 velocity+pressure pads x banks A/B, 8 endless knobs (Abs/Rel), push encoder, pitch + mod wheels, sustain input, OCT -/+ (+-4), ARP (modes Up/Dwn/Exc/Inc/Ord/Rnd/Chor, div 1/4..1/32T, oct 1-4, swing 50-75, gate, latch, mutate, freeze, pattern mode), NOTE REPEAT, FULL LEVEL, TAP TEMPO/METRONOME, transport (UNDO/REDO, LOOP, STOP/PLAY, RECORD/QUANTIZE, OVERDUB), Scales mode (19 scales, Non-S Trans/Igno), Chords mode (1-3-5, +7, +7+9, Maj7, Min7, Dom7, inversions), pad modes Notes/CC#/Program Change, pad aftertouch Chan/Poly, 5 MIDI ports, clock Int/Ext. The manual states no CC or note numbers, so every control is handled through a data-driven mapping with MIDI learn and a MIDI monitor. Assumption: exact numbers are confirmed by the user with the real device; display/LED feedback over SysEx is out of scope (undocumented).
- S5 "pensada para ser usada por principiantes, que ayude a darte sugerencias y demas para poder aprender a mejorar usando el instrumento". Beginner mode with a coach that reads what the user actually plays (timing, dynamics, scale fit, loop content) and suggests one next step.
- S6 "que tenga lecciones para hacer ahi mismo". Interactive lessons validated against played notes and timing, with saved progress.
- S7 "que tambien tenga una forma pro de ser usado por quien ya tiene experiencia". Pro mode: same engine, more controls shown (mixer, sound shaping, arp/pattern config, mapping, MIDI monitor, export).
- S8 "Enfocate en tener una buena UI y buena user experience". Design language continues the artifact the user liked: graphite hardware, Akai red, RGB pad lights, Archivo. Fully usable without the device (mouse + computer keyboard).
- S9 "No debe ser tan compleja de usar como ableton ... que el software no sea una barrera". One screen to play and loop; no browser/arrangement/routing concepts. UI in Spanish and English.

## Tasks

- T1 (S1,S8) scaffold: Electron shell, Vite/React/TS, MIDI permission. inline.
- T2 (S3,S4) core logic + tests: theory (scales/chords), arp, mapping/MIDI parse. inline.
- T3 (S2) loop model + scheduler + tests. inline.
- T4 (S3) audio engine: instruments, kits, FX. inline.
- T5 (S4) MIDI I/O, learn, monitor, clock out. inline.
- T6 (S5,S6) evaluator, coach, lessons + tests. inline.
- T7 (S7,S8,S9) UI: play, learn, studio (pro), setup; es/en. inline.
- T8 (S1) run in Electron, verify, package config. inline.

Route: all inline (one coupled codebase, no parallel-writer reason).

## Log

- L1 (2026-11-30, user, verbatim): "Me gustó el artifact que creaste para la MPK Mini IV. Podrías crearme una aplicación desktop que permita grabar loops, elegir diferentes instrumentos/sonidos para las teclas y para los pads otro diferente y usar el 100% de sus funcionalidades? Quiero que al mismo tiempo esté pensada para ser usada por principiantes, que ayude a darte sugerencias y demas para poder aprender a mejorar usando el instrumento, que tenga lecciones para hacer ahi mismo, pero que tambien tenga una forma pro de ser usado por quien ya tiene experiencia. Enfocate en tener una buena UI y buena user experience tambien. Debe ser compatible con mac o con windows. No debe ser tan compleja de usar como ableton que es para quien ya tiene mas conocimiento, yo quiero aprender del instrumento y que el software no sea una barrera"
- L2 Decision: Electron over Tauri. Tauri on macOS uses WKWebView, which has no Web MIDI; Electron gives identical MIDI/audio behaviour on both systems.
- L3 Evidence: feature inventory read from the User Guide v1.1 PDF (24 pages). It documents no default CC/note numbers.
- L4 Verified (2026-11-30): `npm test` 20/20, `npm run build` clean. In the dev build: recorded pads and keys into the loop, punch-out kept it playing, undo enabled, coach tip changed to match the loop, lesson 1 step 1 rejected a wrong note and passed on three Cs. Electron window opened from `dist`, MIDI permission `granted`, `requestMIDIAccess` resolved (0 inputs: no device attached).
- L5 Not verified: anything with the real MPK (ports, pad/knob/transport numbers, clock out), groove and echo lesson steps, WAV/MIDI export, sample loading, the macOS build.
- Tasks T1-T8 done on `feat/compas-app`.
- L6 Review follow-up (2026-11-30): MIDI learn assigned every knob from one turn because a knob repeats its CC; moved to `learnStep` in `src/core/mapping.ts` with tests (23/23). Undo now restores the loop length. Verified after the fix: sound at the analyser for pad, key and arp; groove step scores 93 on time and 45 with "early" when rushed by 90 ms; WAV and MIDI export produce files; Electron opens on Play (8 pads, 25 keys) with audio running without a click; `electron-builder --win --dir` produces `release/win-arm64-unpacked/Compas.exe`, which starts.
- Still unverified: the real MPK, echo lesson step, sample loading, NSIS installer, macOS build.
- L7 (2026-11-30, user, verbatim): "Lo probe y toma bien el teclado. Hay algunos puntos a mejorar. 1. Si usando shift y el pad de chords o cualquier otro activo la funcionalidad, se activa, pero en el software aun aparece como no activada. 2. Los knobs fisicos no estan alterando los knobs del software, los knobs del software estan cambiando cuando toco las teclas de redo, global, continue, quantize o automation y esas teclas solo estan cambiando los knobs, pero no estan dando play o grabando como deberian. 3. las teclas de cambio de bank, marcar el tempo, note repeat, latch y ARP tampoco estan mostrando lo que deberían en el software, si yo marco el tempo en el teclado, no se refleja y el teclado muestra un bpm diferente al del soft 4. La baja o subida de octavas desde el teclado fisico, tampoco se refleja desde el software. 5. Tampoco funcionan las teclas de cambio de bank o el knob selector debajo de la pantallita del mpk mini"
- L8 Evidence: Akai's FL Studio script on this machine (`Documents/Image-Line/FL Studio/Settings/Hardware/Akai MPK Mini IV`) gives the DAW-mode numbers, all CC on channel 1 of the control ports: undo 73, loop 74, play 76, record 77, overdub 78, tap tempo 82, shift 17, encoder 14 (relative), encoder push 13, minus 80, plus 81, knobs 24-31 (relative two's complement). The old guessed knob CCs 70-77 collided with the transport buttons, which is the cause of item 2. Neither that script nor Ableton's exposes ARP, LATCH, NOTE REPEAT, BANK or OCT: the device does not send them.
- L9 Change: S4 mapping defaults replaced with those numbers (mapping version 2, saved guesses discarded); SHIFT tracked for Redo/Metronome/Quantize; encoder browses sounds, push arms the next layer, -/+ nudge tempo, LOOP steps loop length; device tempo followed from MIDI clock when sent; octave inferred from note range; Chords mode inferred from simultaneous notes; SHIFT+PAD 5/7 mirrored when the pad note arrives. Tests 27/27. With the device attached, the app lists `MPK mini IV` and `MIDIIN2-4` with SysEx access; button behaviour itself awaits the user's retest.
- L10 (2026-11-30, user): items 2 and 5 confirmed working on the device. Tap tempo sometimes one above the hardware (70 vs 71). SHIFT detected; SHIFT+pad sends SysEx on the control port, not a note. Captures: chords `f0 47 00 5d 6a 00 03 00 25 03 f7`, scales `f0 47 00 5d 6a 00 03 00 21 05 f7`, OCT- `f0 47 00 5d 3b 00 01 04 f7`, OCT+ `f0 47 00 5d 3b 00 01 05 f7`, bank `CC ch1 #12 = 0`, `f0 47 00 5d 3a 00 01 01 f7`, `CC ch1 #12 = 127`.
- L11 Change: SysEx reports decoded in `src/core/mapping.ts` (bank 0x3A, octave 0x3B, device parameters 0x6A with chord 0x25 and scale 0x21) and mirrored in the app; tap tempo truncates like the hardware. Tests 31/31. Open: the meaning of the chord/scale value byte (app toggles per report until on and off captures exist) and the octave centre (assumed 4, self-corrects from notes).
