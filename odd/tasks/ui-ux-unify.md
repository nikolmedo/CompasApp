# UI/UX review: one layout for Play and Groove

Objective: make Play and Groove share one structure (transport, file menu, side panel) and cut what crowds them.
Branch: `feat/ui-ux-unify` (off `feat/track-fx-panel`). Delivery: work-unit commits, push and PR are the user's call. Tests: Vitest (`npm test`), `npm run build`, Electron screenshots.

## Specs

- S1 "Actualmente la pantalla de play y groove tienen diferencias en como muestran la parte de proyecto, guia, arp, archivo, etc. unifica esto de la mejor manera posible para las pantallas y para el usuario, que sea coherente y facil de usar."
- S2 "Revisa si las desiciones de UI/UX que se tomaron al inicio siguen teniendo sentido luego de tantos cambios y si hay mejoras logicas para aplicar que mejoren la experiencia del usuario y a la vez hagan que la app luzca mejor, mas ordenada y clara"
- S3 "Agrupa lo que debas agrupar, agrega popups en donde sea necesario, mejora iconos o botones, reduce textos que no sean necesarios o que se puedan mostrar de otra forma, ya sea con iconos o de cualquier otra manera."

## Audit (before)

- Play has a right side panel (Guide, Arp, Project); Groove has none and a separate "Archivo" menu in the transport. Project's Save/Open/Export live in a panel in Play and in a menu in Groove.
- The transport changes per view: Play adds bars, quantize and Easy mode; Groove adds the file menu. At the window's minimum width (1040) Play's transport wraps over the tracks bar.
- "Empezar de cero" appears twice in Play (tracks bar and Project). The header language button repeats Setup > General.
- Groove stacks four toolbar rows above the grid; the step options row is disabled until a step is picked, and track settings sit far from the track.
- The arpeggiator acts only on Play's keys (Groove keys skip it). Pad samples play in both views.
- Play Pro rows show two volumes (the knob's "Vol." and the fader `track.volume`): engine behaviour, reported, not merged.

## Tasks

- [x] T1 S1 inline: one transport for every view (loop-only settings move to Play's toolbar, icons for undo/redo/metronome), one File menu for Play and Groove. 18caa83
- [x] T2 S1 inline: one side panel for Play and Groove: Guide (coach in Play, how-to in Groove), Arp (Play), Samples (Pro, both). 18caa83
- [x] T3 S2-S3 inline: Groove toolbars by scope: part row, selected-track row, step options shown on pick. 18caa83
- [x] T4 S3 inline: smaller texts and icons (header language button, coach keyboard hint, edit hint as "i", automation clear only with lanes, first song slot off red), docs. README screenshots not refreshed.

## Log

- L1 (2026-12-06) "Hazle una revisión completa a la UI y la UX. Actualmente la pantalla de play y groove tienen diferencias en como muestran la parte de proyecto, guia, arp, archivo, etc. unifica esto de la mejor manera posible para las pantallas y para el usuario, que sea coherente y facil de usar. Revisa si las desiciones de UI/UX que se tomaron al inicio siguen teniendo sentido luego de tantos cambios y si hay mejoras logicas para aplicar que mejoren la experiencia del usuario y a la vez hagan que la app luzca mejor, mas ordenada y clara, creo que ahora parece un poco sobre cargadas en algunas partes o ante algunos usos. Agrupa lo que debas agrupar, agrega popups en donde sea necesario, mejora iconos o botones, reduce textos que no sean necesarios o que se puedan mostrar de otra forma, ya sea con iconos o de cualquier otra manera. Haz una revisión integra en la UI/UX de la app y mejora todo lo que puedas"
- L2 (2026-12-06) Done in 18caa83. Checked: `npm test` 599 passed, `npm run build`, Electron captures at 1347x845 and 1040x700 (Play, Groove, panels, File menu, edit mode, preset, 32 steps, picked synth and drum steps, English and Spanish). At 1040 the transport no longer wraps; Groove's parts and track bars wrap to a second line there. Not checked: sound, the MPK, a real save/open/export through the menu. The modern-web-guidance search was refused by the permission classifier; the menus reuse the app's existing popover pattern.
