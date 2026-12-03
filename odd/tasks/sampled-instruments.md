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
| T1 | S1, S4 | inline | pending | Sample pipeline script, encoded samples, size budget |
| T2 | S4, S5, S6 | inline | pending | Zone choice in `src/core` with tests; engine plays buffers, falls back to synth |
| T3 | S4 | inline | pending | Instruments and kits mapped to banks |
| T4 | S2, S3 | inline | pending | AGENTS.md, README, CREDITS.md |
| T5 | all | inline | pending | `npm test`, `npm run build`, offline render check, app run |

## Log

- L1 (2026-12-02, user, verbatim): "Si, encara este approach, actualiza agents para incluir sonidos que sean de licencia abierta, puedes incluir tambien un archivo de creditos y licencia como sugeris. Haz lo que sea posible para mejorar la calidad de los sonidos, porque es muy superior usar las grabaciones que estos midi generados que suenan muy planos"
- L2: Spike: `fetch` + `decodeAudioData` of a bundled Ogg Vorbis file works from a `file://` page in Electron under the app's CSP (`connect-src 'self'`). Plain static assets in `public/` are enough; no custom protocol.
- L3: VCSL README: "This collection is under a Creative Commons 0 license." GitHub reports CC0-1.0 for both `sgossner/VCSL` and `sgossner/VSCO-2-CE`. No electric piano, electric guitar or electric bass in either: those stay synthesized.
