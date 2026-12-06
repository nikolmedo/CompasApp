# OPEN MPK4 source notes

Read 2026-12-06 from `giusmarci/open-mpk4` (MIT, CHANGELOG v1.0.0, "firmware 40.07") through a summarizing fetcher:
code below is paraphrased, line numbers approximate. Reference for the work packages in `open-mpk4-coverage.md`.
Use the ideas, not the code verbatim; nothing here was observed on a device.

## Device facts (for D1, C3)

- One USB MIDI port, VID 0x09E8 PID 0x005D (same as Akai), manufacturer and product string "OPEN MPK4", jack "MIDI Port"
  (`firmware/src/usb_descriptors.c`). Not the stock five ports. A port name containing "OPEN MPK4" identifies it.
- SysEx it handles: identity request (`F0 7E xx 06 01 F7`), Akai reset `F0 47 xx 5D 74` (enters update mode: never send),
  a debug id `7D 4F`. It does NOT handle or send 0x10, 0x14, 0x19, 0x1C, 0x70, 0x2A, 0x3A, 0x3B, 0x6A: no screen, no pad
  lights, no device reports.
- Identity reply copies the stock layout on purpose: `F0 7E 7F 06 02 47 5D 00 19 00 <4 version bytes> 00 00 00 00
  <16-byte NUL-padded serial> F7`. Only version and serial may differ, so the identity reply alone cannot tell
  OPEN MPK4 from stock; the port name can.

## Scales (`firmware/core/theory.c`), intervals from the root

Major 0 2 4 5 7 9 11; Minor 0 2 3 5 7 8 10; Dorian 0 2 3 5 7 9 10; Phrygian 0 1 3 5 7 8 10; Lydian 0 2 4 6 7 9 11;
Mixolydian 0 2 4 5 7 9 10; Locrian 0 1 3 5 6 8 10; Harmonic minor 0 2 3 5 7 8 11; Melodic minor 0 2 3 5 7 9 11;
Major pentatonic 0 2 4 7 9; Minor pentatonic 0 3 5 7 10; Blues 0 3 5 6 7 10; Major blues 0 2 3 4 7 9;
Afro pentatonic 0 2 4 7 10; Japanese 0 1 5 7 8; Hirajoshi 0 2 3 7 8; Kumoi 0 2 3 7 9; Pelog 0 1 3 7 8; Slendro 0 2 5 7 9;
Egyptian 0 2 5 7 10; Hijaz 0 1 4 5 7 8 10; Bhairav 0 1 4 5 7 8 11; Hungarian 0 2 3 6 7 8 11; Neapolitan 0 1 3 5 7 8 11;
Lydian dominant 0 2 4 6 7 9 10; Bebop 0 2 4 5 7 9 10 11; Chromatic (all 12).

## Chords

- Chord pads: pads 1-7 = diatonic chords I..VII of the scale, pad 8 = I an octave up.
- Flavours, as scale-degree steps above the chord root, built diatonically: Triad 0,2,4; 7th 0,2,4,6; 9th 0,2,4,6,8;
  Sus2 0,1,4; Sus4 0,3,4; 6th 0,2,4,5; Add9 0,2,4,8; 11th 0,2,4,6,8,10 (assumed: rows not read); Quartal (4ths) 0,3,6
  (assumed); Power = root, +7, +12 semitones. Scales with fewer than 7 notes: step = (step*size+3)/7. Notes forced
  ascending (+12 when not above the previous).
- 53 "chord styles" = a scale plus 8 hand-picked chord slots, grouped Pop, Emotional, Jazz & soul, Retro/electronic,
  World. Not copied: write our own if wanted.

## Arpeggiator (`firmware/core/arp.c`), held C4 E4 G4 = 60 64 67, one octave

- Down/Up (no repeated ends): 67 64 60 64.
- Converge (outside in): 60 67 64.
- Pinky (top note between each): 60 67 64 67.
- Thumb (bottom note between each): 60 64 60 67.
- Bounce (each note then the next): 60 64 64 67 67.
- ScaleWalk: walks every scale degree from the lowest held note to the highest (if equal, up `octaves` octaves);
  C major over C E G gives C D E F G. Without a scale it plays Up.
- Gate 5-100 % of the step (min 5 ms). Accent: on step % 4 == 0 velocity +20 (cap 127), else -15 when above 20.
  Swing 50-75 %: odd steps delayed len*(swing-50)/50. Ratchet: step split into N equal retriggers.

## Mod wheel effects (`firmware/core/wheelfx.c`, `fx.c`, `src/app_wheel.c`); w = 0..127, steps(w, n) = w*(n+1)/128

- GLIDE: pitch bend sinks toward -depth (damped spring ~1.2 s) with a slow wow LFO; depth = glide depth semitones.
- BLOOM: steps(w,4) layers: +12, scale fifth above that, ninth; at the top random sparkles +12/+24 at 2/5 velocity.
- RISE: steps(w,8): lowest chord voice up an octave per step.
- SHIMMER: echoes per note at +12, fifth above +12, +24 (1-3 by step), velocity ~3/4 fading.
- SWELL: new notes softer (vel 128 down to 85) and CC 11 ramps 0 to 127 quadratically over up to one bar from each attack.
- SPREAD: steps(w,3): voice rank r raised 12*(r*spread/(n-1)).
- STRUM: delay between chord notes up to a 1/32 note scaled by w; from w >= 96 strokes alternate up and down.
- DENSITY: arp division doubled up to twice (clamped at 1/32), ratchets up to 4.
- STUTTER: steps(w,4): slice off, 1/4, 1/8, 1/16, 1/32; restrikes voices every slice and wraps loop playback inside it.

## Step sequencer, Generate, Mutate (`firmware/core/looper.c`, `gen.c`)

- Per step: probability 0-100 %, ratchet 1-8, accent (+24 velocity, clamp 1-127). Probability: skip when rnd%100 >= p
  (one continuous xorshift32; Compas seeds per pass instead, so export and live agree).
- Generate: up to 4 unique bars then copies; chord stabs on Euclidean rhythms (3/8, 2/8, 5/16, 3/16, 4/16, random
  rotation, vel 88+rnd(14)); melody 5-9 hits over 16 steps, Euclidean, 18 % rests, scale-degree random walk
  {-2,-1,-1,0,1,1,2,3,-3,1} kept in MIDI 64-86, vel 72+rnd(26), +14 on beats.
- Mutate: each note picked with probability `percent` (~15 %); one op uniformly: pitch ±1 scale degree, timing ±1 step,
  velocity ±25 (clamp 20-127). One undo step.
