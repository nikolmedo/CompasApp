# UI/UX Audit & Polish

Branch: `feat/ui-ux-polish`
Goal: Complete UI/UX audit and implement highest-impact usability, onboarding, visual craft, and accessibility improvements for Compas.

## Specs

- **S1**: Complete UI and UX audit of the app covering onboarding, visual hierarchy, discoverability, accessibility, and new-user appeal ("hagas una auditoria completa de la UI y de la UX de esta app").
- **S2**: First-run & empty-state onboarding: add a compact dismissible Quick-Start card in empty Play (Load starter loop, Start Lesson 1, Open Guide) and an instant starter-groove CTA in empty Groove, and emphasize Starter Loops when tracks are empty.
- **S3**: Keyboard discoverability & hardware clarity: show subtle computer-keyboard keycaps (`A W S E...`, `1-8`, `Space`/`R`, `Z`/`X`) on keys/pads/transport when no MIDI device is connected (preserving `[data-key]`/`[data-pad]` hot paths), deep-link the Header device chip directly to Setup > Device, and label hardware-owned controller sections with a clear MPK badge when connected.
- **S4**: Unified searchable Sound Picker: extract `SoundPicker` from `Loop.tsx` into a shared component with instant search/filter across instruments, kits, user sounds, and plugins, and use it in both Play and Groove (replacing Groove's native `<select>`).
- **S5**: Visual polish, contrast, tactile micro-interactions & accessibility: fix WCAG AA contrast on `.lane.empty`, `.seq-ruler`, and `.badges`; add tactile `:active` press feedback and compositor-only popover open animation (`prefers-reduced-motion` aware); show live values + radial value arc on Play knobs; add keyboard slider a11y to `Wheel`; remove duplicate `title` on `Info`; add `<nav aria-label>`; refine narrow-window layout (`1040px`) and toast placement.
- **S6**: All UI copy added in both `es` and `en` (`src/i18n/strings.ts`); `src/core/` stays pure; `npm test` and `npm run build` pass.

## Tasks

- [x] T1 (S2, S6) — Quick-Start onboarding in Play & Groove (`generateGroovePart`, accented Starter loops, Quick-Start banner) | route: inline | commit: `a9962bd`
- [x] T2 (S3, S6) — Computer keyboard keycaps, Setup > Device deep-link, and MPK-owned badge | route: inline | commit: `c4f1329`
- [x] T3 (S4, S6) — Shared searchable `SoundPicker` for Play and Groove | route: inline | commit: `0cb0b34`
- [x] T4 (S5, S6) — Visual polish, WCAG AA contrast, knob value rings, tactile motion, and accessibility | route: inline | commit: `401cdc8`
- [x] T5 (S1, S6) — Full test suite (30 files, 600 tests passing), production build green, and final UI/UX audit report | route: inline | commit: N/A

## Log

- **L1**: "Quiero que hagas una auditoria completa de la UI y de la UX de esta app y hagas las mejoras que creas que aportarian mas facilidad de uso al usuario ademas de hacerla mas atractiva para atraer nuevos usuarios"
- **L2**: Baseline verified: `npm test` (30 files, 600 tests passing) and `npm run build` green. Research audit completed (`research` subagent). `modern-web-guidance` guides retrieved: `accessibility`, `natural-interactions`, `color`.
- **L3**: Kept `sidePanelOpen: false` default to preserve existing `store.test.ts` contract and narrow-window stage width; replaced first-run panel auto-open with an inline dismissible Quick-Start banner in empty Play + one-click starter groove CTA in empty Groove.
- **L4**: All 4 commits on `feat/ui-ux-polish` verified with `npm run build` and `npm test` (30 files, 600 tests passing).
