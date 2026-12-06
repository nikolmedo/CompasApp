# T9 / S5 design: Groove knob automation lanes (first slice)

Design for task T9 in `odd/tasks/open-mpk4-coverage.md`, written 2026-12-06 against `feat/open-mpk4-coverage`.
First slice: the seven app-side knobs (including a plugin track's volume and its unmapped Reverb/Delay), with record,
playback, Song mode, WAV export and clear. Deferred: plugin parameters, wheels and pedal, automation sent as MIDI CC.

## Data shape

- `GroovePart.automation?: Record<trackId, TrackLanes>`, `TrackLanes = { [knob: number]: AutomationLane }`, knob = layer
  knob index 0-6 in `grooveKnobs` order (tone, resonance, attack, release, reverb, delay, volume).
- `AutomationLane = [at: number, value: number][]`: `at` in sixteenths of the part, quantized to 1/4 sixteenth,
  0 <= at < 64; `value` 0..1; sorted, no duplicate `at`.
- Keyed by track id, not index: `removeGrooveTrack` drops the track's lanes (ids are reused by `freeGrooveId`);
  `addPart` copies lanes on a copy, none on an empty part; `validateGroove` cleans the field. Absent when empty, so old
  songs and deep-equality tests are unchanged. Project file stays `version: 2`.
- Bounds: 256 points per lane (one per grid point over 64 steps), 4096 per song (the song is persisted to localStorage
  beside plugin states). A write over the cap is refused and the screen says so.

## Semantics

- Linear interpolation; before the first point the first value holds, after the last the last. A lane owns its knob for
  the whole pass of its part.
- Timeline: the part's (`positionAt` without `track`), not the track's own wrap. Points past a shorter part are kept, silent.
- Volume and sends: sampled on a 1/4-sixteenth grid of the absolute timeline; a sample is emitted when it differs from
  the previous grid point, and always at each pass start (stateless, so independent of scheduler windows); applied with
  `setVolume` / `setSends` at their time.
- Shape knobs (tone, resonance, attack, release): `setShape` has no time and a note reads it when scheduled, so they are
  evaluated at each note's `event.at` and set right before `playNote`. A held note does not sweep (documented limit).
- A lane overrides the part's base knob only while that part plays; recording writes the lane only, never
  `parts[p].knobs`, so Stop restores the base. Sync, Sync all and a sound change leave lanes alone.
- Song mode: each slot plays its part's lanes; at a part change `applyGrooveMix` uses the lanes' values at step 0.
- Plugin parameters deferred (state is the plugin's, edits are immediate, offline render takes notes only); the
  `setKnob` plugin branch already returns early, so those turns are not recorded.
- Plugin-kit drum tracks: `grooveDrumHit` gets an `at` so automated volume scales the hit's velocity.

## Recording

With `grooveAutomation` on (store, not persisted, default off), recording and playing past the count-in, `setKnob`:
1. takes the fractional position (`beatAt(audioTime()) * 4`, the fraction `positionAt` floors away) in the playing part;
2. writes with `writeAutomation`, which erases points in `(lastWrite, at]` then inserts;
3. keeps the lane latched (`trackId:knob`) until its part's pass wraps or Record goes off; a latched lane is left out of
   playback;
4. on the first latch, `cancelMix` on the channel (up to 120 ms of old values are queued);
5. sets the live value and updates the screen.
`endRecording` thins the written lanes. A take is already one undo step (`toggleRecord` calls `pushUndo()`); Clear goes
through `editGroove`.

## Stop and refreshMix

- `stop()` in Groove always cancels the Groove channels' mix, then `refreshMix` (today only Song mode restores).
- `refreshMix` while playing applies lane values at the current position; stopped, the base knobs.

## Pure core: `src/core/automation.ts`

```ts
export const AUTOMATION_GRID = 4, MAX_LANE_POINTS = 256, MAX_SONG_POINTS = 4096
laneValue(lane: AutomationLane, at: number): number | null
automatedKnobs(groove, index, part, at: number, base: number[]): number[]
writeAutomation(groove, index, knob, part, from: number | null, at: number, value: number): Groove
thinLane(lane, tolerance = 1/256): AutomationLane
clearAutomation(groove, index, part = groove.part): Groove
automatedKnobsOf(groove, index, part): number[]
automationSamples(groove, from: number, to: number, mode: PlayMode): { track: number; part: number; at: number; knob: number; value: number }[]
validAutomation(raw: unknown, tracks: GrooveTrack[]): GroovePart['automation']
```
Grid points are q/4 for q in [ceil(from*4), to*4): windows partition them, none doubled. Scheduler and
`exportGrooveWav` share this sampler.

## Files

New `src/core/automation.ts`, `src/core/automation.test.ts`. `src/core/groove.ts` (type, prune in `removeGrooveTrack`,
copy in `addPart`, `validateGroove` hook). `src/state/performer.ts` (`setKnob`, `stop`, `endRecording`,
`applyGrooveMix`/`refreshMix`, `grooveDrumHit`, `scheduleGroove`: part-change mix, then samples, then shape before each
note; `exportGrooveWav` the same; `toggleGrooveAutomation`, `clearGrooveAutomation`). `src/state/store.ts` flag.
`src/ui/Groove.tsx`: Automation toggle (aria-pressed) by the transport, lane indicator under the selected track
("Tone · Vol"), Clear automation button. Strings es + en. AGENTS.md ("Groove automation", note under Groove knobs), README.

## Tests (RED first)

Core: `laneValue` hold/linear; `writeAutomation` quantize, sort, erase `(from, at]`, wrap starts a new segment, clamp,
caps refused; `automatedKnobs` overrides only laned knobs; `automationSamples` one-sixteenth and random windows equal one
call, emits at pass start, Song vs Part mode, track length has no effect, points past the part silent; `thinLane` keeps
ends, drops collinear; `validateGroove` old song deep-equal, bad ids/points dropped, sorted, capped, empty -> absent;
`removeGrooveTrack` prunes, `addPart` copies on copy only.
Performer (`grooveKnobs.test.ts` harness): toggle on writes the lane not the base, off writes the base; Song mode writes
the playing part; a take and Clear are one undo step each; playback `setVolume` times and `setShape` before `playNote`;
Stop in Part mode restores base volume; mapped plugin knobs not recorded, plugin track volume recorded; `refreshMix`
while playing applies the lane.

## Risks

Scheduler ordering (item 4); the Swell wheel effect ramps to `channel.volume` (needs a test); merge with clock/MIDI-out
work in `stop`, `scheduleGroove`, `validateGroove` (keep hooks to a line or two); localStorage size (song cap); live keys
take the last sampled shape; no CC to external gear.
