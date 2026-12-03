# Sampled instruments

Objective: replace the flattest synthesized instruments and acoustic drum pads with recordings from open-license (CC0) community sample libraries, bundled with the app.
Branch: `feat/sampled-instruments` (worktree `../mpk-mini-worktrees/sampled-instruments`). Delivery: ask-on-risk. Test runner: Vitest (`npm test`).

## Specs

- S1. Use recordings from open-license community libraries: "usar las grabaciones que estos midi generados que suenan muy planos". Sources must be CC0 (VCSL, VSCO 2 CE). Samples ship inside the app; no network at runtime (the CSP stays closed).
- S2. "actualiza agents para incluir sonidos que sean de licencia abierta": AGENTS.md allows open-license recordings, says which licenses are accepted and how to add one.
- S3. "puedes incluir tambien un archivo de creditos y licencia como sugeris": a credits file lists every bundled library, its source and license.
- S4. "Haz lo que sea posible para mejorar la calidad de los sonidos": sampled instruments replace synth patches where a fitting recording exists; acoustic kits use recorded hits. Instrument and kit ids stay the same so saved loops and songs keep working.
- S5. (assumption) A sampled sound falls back to its synth patch until its recordings are loaded, never to silence; a loop export waits for the recordings it uses.
- S6. (assumption) The knobs (tone, attack, release, reverb, delay), pitch bend and mod wheel still act on sampled sounds.

## Tasks

| ID | Specs | Route | Status | Evidence |
| --- | --- | --- | --- | --- |
| T1 | S1, S4 | inline | done | `scripts/samples/build.py`; 15 instrument banks + 21 drum hits, 18.1 MB (c48e3c6) |
| T2 | S4, S5, S6 | inline | done | `src/core/samples.ts` + 10 tests; engine sampled voices and hits (c48e3c6) |
| T3 | S4 | inline | done | 9 instruments sampled, 6 new, room/rock/jazz/latin pads (c48e3c6, 9e6f627) |
| T4 | S2, S3 | inline | done | AGENTS.md "Recorded sounds", CREDITS.md, README |
| T5 | all | inline | done | 175 tests pass, build passes, offline render in dev server (L4) |

## Log

- L1 (2026-12-02, user, verbatim): "Si, encara este approach, actualiza agents para incluir sonidos que sean de licencia abierta, puedes incluir tambien un archivo de creditos y licencia como sugeris. Haz lo que sea posible para mejorar la calidad de los sonidos, porque es muy superior usar las grabaciones que estos midi generados que suenan muy planos"
- L2: Spike: `fetch` + `decodeAudioData` of a bundled Ogg Vorbis file works from a `file://` page in Electron under the app's CSP (`connect-src 'self'`). Plain static assets in `public/` are enough; no custom protocol.
- L3: VCSL README: "This collection is under a Creative Commons 0 license." GitHub reports CC0-1.0 for both `sgossner/VCSL` and `sgossner/VSCO-2-CE`. No electric piano, electric guitar or electric bass in either: those stay synthesized.
- L4: Verification in the dev server, rendering offline with the real engine: all 36 banks load in ~0.65 s; every sampled instrument sounds at the expected pitch (A4 rendered at MIDI 69.0; glockenspiel checked by spectrum, 81.1 for 81); sustained sounds hold a steady level over 6 s through their loops; gains level-matched against the synth patches (RMS 0.06-0.18). Not verified: how it sounds to a listener, live playing on the MPK, the packaged Windows build.
- L5: The pipeline renames a note a semitone off its file name only when all its layers measure the same shift (clarinet F#5, horn G1); other mismatches are pitch-detection errors on bells and plucks and keep the file's name.
- L6 (2026-12-02, user, verbatim): "Ya puedes hacer rabse y volver al worktree de main, para trabajar usando la ultima versión, si no es probable que algunas cosas las tengas que re adaptar al terminar" -> rebased on origin/main 9ecf891.
