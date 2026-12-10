<p align="center">
  <img src="docs/logo.png" alt="Compas logo" width="128" height="128">
</p>

<h1 align="center">Compas</h1>

<p align="center">
  <strong>Plug in your Akai MPK mini IV and start making loops in a minute.</strong><br>
  A desktop app that records what you play, gives the keys and the pads their own sounds,<br>
  and teaches you the instrument with lessons you pass by playing.
</p>

<p align="center">
  Windows and macOS · works offline · English and Spanish · no account, no setup wizard
</p>

![Compas playing a four-bar loop while a C major chord is held](docs/screenshots/play.png)

## Why Compas

A DAW is built for people who already know what a track, a clip and a routing matrix are. If you just bought a controller, that is a wall between you and the instrument.

Compas removes the wall. There is one screen. The red button records. What you play loops. Everything else is optional, and the app tells you what to try next.

| You want to | In Compas |
| --- | --- |
| Hear something right away | Open the app and press a key. Sounds are built in. |
| Start from something that already grooves | Load one of 17 starter loops (pop, rock, jazz, funk, trap, house, reggaeton and more) and play over it. |
| Build a beat with chords and bass | Press record, play the pads, then the keys. Each layer keeps its own sound. |
| Fix a note that landed late | Open edit mode and drag it. |
| Actually learn the MPK | Ten lessons that listen to you and score your timing. |
| Go deeper later | Switch to Pro: full arpeggiator, pattern editor, your own samples, WAV and MIDI export. |

## What you get

### A looper that stays out of the way

Layers for the pads and layers for the keys, each with its own sound: a new loop starts with one pad layer and three keys layers, and **+ Add layer** adds a regular layer (an instrument for the keys) or a pad layer (another kit), up to 8 in all. The armed pad layer is the one the pads play and record on, the armed keys layer the one the keys do; **−** next to a layer's name removes it (undo brings it back). Count-in, metronome, tap tempo, quantize, undo and redo. The loop is saved when you close the app.

The first recording in an empty loop sets its length. The timeline grows while you play, and when you stop recording every bar you reached is kept, at least 2 and at most 16. Stopping within the first beat of a new bar does not count that bar. After that the length only changes when you pick another one.

**Easy mode** is for when you are still learning to play in time. Turn it on next to Quantize and every note you record lands on the grid (1/16 when Quantize is off; beats and eighths pull from further away, so a hit a bit off the beat goes to the beat), lasts a whole number of steps, stretches to meet the next note when it stopped just short, and is cut where the same note plays again. A double hit on one step keeps the louder one. When the take ends, Easy mode looks at it as a whole: a stretch where you rushed or dragged by up to a sixteenth is moved back in time, and a hit one step away from where the same sound sits in two or more other bars goes back to the pattern. Undo takes back the whole take. With Easy mode on, *Snap what is recorded* tidies lengths too.

**Chord pads.** Switch the pads from *Drums* to *Chords* (the toggle above them) and they play the chords of the key on the armed keys layer: bank A the triads in order (I, ii, iii, IV, V, vi, vii° and I an octave up), bank B the same with a seventh. Each pad shows its chord and numeral and lights like a traffic light, on screen and on the MPK: green for home, yellow for away, red for tension. Lessons always keep drum pads. A chord pad holds its chord while you keep it pressed, and the pressure of your finger shapes it: press harder and it swells, ease off and it fades (a plugin gets that pressure as aftertouch, if it uses it). With note repeat on, how hard you press a held drum pad sets how hard its repeats hit.

**Scales, chords and key maps.** The on-screen keyboard offers 31 scales (the MPK's 19 plus Hijaz, Hirajoshi, Slendro, Neapolitan and others) and chords beyond the sevenths: sus2, sus4, add9, 6th, 11th, power and quartal, built from the scale's own degrees. *Key map* decides how the keys meet the scale: *Snap to scale* moves out-of-scale keys to the closest tone, *White keys* plays one scale degree per white key and silences the black keys, *Chromatic* ignores the scale, and *Follow the hand* turns the keys into a melody helper: each key moves on from the note before, in the direction and roughly the distance your hand moved, always in the scale, with leaps landing on the root, third or fifth. It has no randomness, so the same keys always play the same notes and a chorus repeats; after a second with every key up, the next key starts a new phrase. Follow works on the MPK's keys as soon as you pick it, using the app's key and scale (leave Scale and Chord off on the MPK itself, so its keys arrive as played). The other key maps apply to on-screen playing, or to the MPK once you turn that on in Setup.

**Step edit on the pads.** The same toggle has *Steps*: each pad becomes a sixteenth of one bar (bank A steps 1-8, bank B 9-16) and pressing it adds or removes a hit of the chosen drum sound, one undo step each. Pick the sound under the pads (it starts on the last pad you played) and move between bars with ‹ ›. Filled steps light in the sound's colour, empty ones go dark, and while the loop plays a white light walks over the steps, on screen and on the MPK.

Not sure where to begin? **Starter loops** fills the first pad layer and the first three keys layers with a beat, chords, a bass line and a melody in one of 17 styles, each with its own tempo, key and sounds. Mute a layer and play it yourself, or open edit mode and change it.

### A coach that reads what you play

In Guided mode the app watches your loop and your playing and suggests one next step: add a bass line, turn on Scale because several notes fell outside the key, turn on the metronome or Quantize. Most tips come with a button that does it for you.

The coach lives in the side panel, which Play and Groove share: in Play it holds the coach and the arpeggiator, in Groove a short guide to the sequencer, and in Pro both add **Samples**, your own audio files on the pads. The panel starts collapsed to a narrow strip of its tab names, so the loop or the grid gets the width; pick a name or the « button to open it. Turning Learn off in Setup also removes the coach's tab in Play.

### Lessons you pass by playing

Ten short lessons, from finding C to recording a full loop. Each step checks real input: note sequences, held chords, and rhythm against the click with a score and a note on whether you tend to rush or drag.

| Lesson path | A rhythm step, scored against the click |
| --- | --- |
| ![The ten lessons, three completed](docs/screenshots/lessons.png) | ![A lesson step showing the target rhythm for the kick](docs/screenshots/lesson.png) |

### Edit mode for the takes that were almost right

Drag a hit or a note to move it in time. It snaps to the quantize grid and wraps around the loop. Drag over empty space to select several, press Delete to remove them. **Duplicate** (Ctrl+D) copies the selection right after itself, a beat, half a bar or whole bars later, and selects the copy so you can drag it on. **Stretch ×2** and **Shrink ÷2** change how long the selection lasts, from its first note. Every change is one undo step.

![Edit mode with two notes selected in the melody layer](docs/screenshots/edit.png)

### Groove: a step sequencer of its own

The **Groove** tab is a groovebox-style sequencer with its own song, apart from the loop. Drum tracks (each one pad of the kit you pick) and synth tracks: a new song starts with four and three, and **+ Add track** adds a synth track or a drum track on another pad of the kit, up to 16 tracks. Each track has **S** (solo: only that track sounds, so you can follow one melody) and **M** (mute).

- A song is made of up to 8 **parts** (a verse, a chorus...), each with its own steps and a length of 16, 32 or 64 steps. Name them, duplicate one to start the next from it, and line them up in the **Song** lane, each repeated as many times as you want. Each track keeps its sound for the whole song, and has its own volume and knobs in each part, so a chorus can bring one instrument forward. A new part starts from the current part's knobs, then each part goes its own way; **Sync track** and **Sync all** copy the knobs of the part you are on to every other part.
- **Automation** (next to Follow) records knob moves: turn it on and record, and what you do with the picked track's knobs is written into the part playing, a quarter of a sixteenth at a time, and plays back with that part on every pass, in the Song and in the WAV. Moving a knob over what was recorded writes over it. The part's own knob settings stay as they were, so Stop brings them back. Under the track the bar shows which knobs are automated in this part, and **Clear automation** removes them. The volume, tone, reverb, delay and the other app-side knobs can be automated; a knob that turns a plugin's own parameter cannot yet, nor the wheels or the pedal.
- **Plays: Part / Song** loops the part you are editing or plays the whole song and starts over. With **Follow** on, the grid, the pads and the part shown move with the playhead.
- Click a step to turn a hit on. On a synth track, pick a step and play a key or a chord to put it there.
- A note repeated on consecutive synth steps is held, as if you kept the key down: the run is drawn as one bar, labelled on its first step. To hear it played again on a step, pick that step and press **Split** (the step gets a light edge); **Tie** joins it back. Only the notes a chord shares with the step before are held, and every pass of a part starts its notes again.
- Any step, drums included, can carry three options: right-click it (or click a synth step) and set them in the bar under the grid, next to **Split**. **Chance** plays the step only in that many passes out of 100 (drawn fainter on the grid); which passes play is fixed by the song, so the same song always plays and exports the same way. **Ratchet** repeats it 2, 3 or 4 times within its length (`×3`). **Accent** plays it louder (`>`). A ratcheted step, or one under 100 %, is never held into the next one.
- **Track steps** makes the picked track loop on fewer steps than the part, from 1 up: a 3-step hat against a 16-step kick drifts across the bar (polymeter), and starts again with each pass of the part. Steps past it are greyed out and do not play.
- **Track swing** gives the picked track its own swing, from 50 % (straight) to 75 %, so the hats can shuffle while the kick stays on the grid.
- On the MPK the 16 pads are the steps of the picked track on the page shown, lit in its colour, with a white light following the playhead. A drum pad turns its hit on or off; hold a synth pad and play keys to fill it.
- With **Record** on, what you play on the keys lands on the nearest step, as long as you held it; in Song mode, in the part playing at that moment.
- The encoder picks the track (SHIFT + encoder changes the kit), pushing it turns the page of steps and SHIFT + push moves to the next part. LOOP switches between Part and Song. Play, Record and Undo work as in the loop.
- There is no on-screen keyboard here: the eight knobs sit in a row with what each one does and where it stands, for the track you pick above them or on the grid. Every track, drum tracks included, keeps its own volume, tone, reverb and the rest in each part, starting from its sound's or kit's defaults (on a plugin track the knobs that turn a plugin parameter hold for the whole song); Pads volume turns the picked track's volume, since Groove has no volume shared by all tracks. On a plugin kit the drum tracks share the kit's macros, and a track's volume lowers its hits.
- **Generate** fills the picked track of the part you are editing with a new pattern (a Euclidean rhythm on drums, a melody in the song's key and scale on synths) and **Mutate** changes about 15 % of its hits: a scale degree up or down, one step earlier or later, or a little louder or softer, never adding or removing a hit. Each press gives a different result, and one undo takes it back.
- The **File** menu at the right end of the top bar saves, opens and exports. **Save** writes a `.compas` project file that opens back in Groove (one saved from Tocar opens in Tocar). **Song WAV** and **Part WAV** render the audio without playing it, plugin tracks included: each plugin is rendered by a separate copy opened from its current sound.

![Groove playing a song of two parts, A twice then B then A, with part A open on all seven tracks and the knob strip below](docs/screenshots/groove.png)

### Pro mode when you are ready

The same engine with every control visible: arpeggiator with thirteen modes (including Down/Up, Converge, Pinky, Thumb, Bounce and ScaleWalk, which walks the scale between the held notes), swing, gate, mutate and a 16-step pattern editor with accents, sustain and ratchets; per-layer volume; your own audio files on the pads; export to WAV or MIDI.

![Pro mode with the arpeggiator pattern editor open](docs/screenshots/pro.png)

### Your own VST3 instruments

Instrument plugins (VST3) installed on your computer show up in the sound picker next to the app's own sounds, in a **Built-in** and an **External** tab. Compas looks in your system's standard VST3 folder and in one more folder you choose in Setup, where you can also pick which library the pickers show: the app's, the external one, or both. A plugin plays like any instrument, live, in the loop and in Groove, through the app's own mix, and the small window button next to its name opens the plugin's own editor when it has one. Layers that use a plugin start opening it as soon as the app starts; until it is ready that button shows a spinner. Plugins run in a separate process, so one that crashes stops making sound instead of taking the app down; the next note starts it again.

The pads can play a plugin too: choose one for the drum layer (or the Groove kit) in the **External** tab, and pad 1 to 16 play notes 36 to 51, the General MIDI drum notes most drum plugins answer to. Each layer runs its own copy of its plugin, so two layers can use the same plugin with different presets. The sound you set in a plugin's editor is kept with its layer: after a restart, and inside saved songs. A layer that switches to another sound forgets its plugin settings.

On a layer playing a plugin, the Tone, Resonance, Attack and Release knobs turn the plugin's own first four parameters, and the knobs show their names (hover one, or look at the screen, for the plugin's own value); double-click a knob for the plugin's default. Reverb and Delay turn the plugin's own reverb or delay when it has one. A plugin that only offers macros, like AIR's Studio Instrument Collection, gets Macro 8 on Reverb and Macro 7 on Delay, where its panels put them; in a preset that uses those macros for something else, the knobs turn that instead. A plugin with neither keeps the app's. When the plugin names the sound it has selected, the layer shows that name next to the plugin's.

### Your own sounds

Choose a sound folder in **Setup → Sounds** and Compas plays what it holds, under **My sounds** at the top of the sound picker:

- **SFZ instruments** (`.sfz`), the open text format many free sample libraries use.
- **Decent Sampler instruments** (`.dspreset`), the format of [Pianobook](https://www.pianobook.co.uk/) and many free libraries.
- **Folders of audio files** (WAV, FLAC, OGG or MP3), each a kit whose first 16 files play on pads 1 to 16.

Each instrument plays its recordings across the keys and velocities its file gives them, with its tuning, level, loop and release, through the app's knobs and effects. What SFZ and Decent Sampler can do beyond that (scripts, envelopes, effects, controls, `#include`) is ignored. A sound loads the first time you play it, and until then plays a stand-in synth. The files stay in your folder: Compas only reads them, so a song that uses them needs the same folder to sound the same. Free libraries to start with: [sfzinstruments](https://sfzinstruments.github.io/), Pianobook, [Freesound](https://freesound.org/) (check each sound's license) and [VCSL](https://github.com/sgossner/VCSL).

### It speaks MPK mini IV

In DAW mode the controller and the app stay in sync in both directions.

| On the MPK | In Compas |
| --- | --- |
| Keys, pads (both banks), pitch and mod wheels, sustain pedal | Played with velocity, bend, vibrato and sustain |
| Mod wheel | Vibrato by default. Each keys layer and Groove synth track can give it another job: Strum, Swell, Shimmer, Density or Stutter |
| 8 knobs | Tone, resonance, attack, release, reverb, delay and volume of the armed layer; each layer keeps its own. Picking a sound for a layer arms it and sets the first six to that sound's recommended values. Pads volume is shared by the whole loop |
| RECORD, OVERDUB, PLAY, UNDO | The same actions. With SHIFT: Quantize, Redo |
| TAP TEMPO, and SHIFT + TAP | Sets the tempo, toggles the metronome |
| LOOP | Steps the loop length: 1, 2, 4, 8 bars |
| Encoder: turn, push | Browse sounds for the armed layer (SHIFT: drum kit), arm the next layer |
| − / + | Tempo down or up |
| OCT − / OCT +, BANK A/B, SHIFT + PAD 2, 3, 4, 5 and 7 | Octave, bank, pad mode, Chord and Scale are mirrored on screen |
| The screen | Shows transport state, what you are playing, tempo and key |
| The pad lights | Each pad takes the colour of its kind of sound in the chosen kit (kick red, snare orange, hi-hat yellow, your own samples grey), the same as on screen, and flashes white when it plays. Turn it off in Setup |
| The button lights | PLAY lit while the loop runs, RECORD while recording (blinking during the count-in), UNDO when there is something to undo, TAP TEMPO blinking the beat |

In Setup, *MPK screen colors* picks the palette of the three rows the app draws on the controller (the original, amber, olive LCD, paper, phosphor or ice).

In Setup → MIDI, **Clock** is *Internal* (the app sets the tempo, and can send MIDI clock so the MPK's arpeggiator follows it) or *Follow MIDI clock*: the tempo, Start, Continue, Stop and the song position then come from a DAW, a drum machine or the MPK, and the app sends no clock. **Clock and MIDI metronome to** sends the app's clock to the MPK's own port, its 5-pin DIN output, or both, and **Metronome as MIDI notes** also plays the click as notes 76 (bar) and 77 (beats) on channel 10 there.

Any loop layer or Groove track can also play external MIDI gear: under its sound, **MIDI out** picks a connected output (the MPK's DIN port included, its control ports not), a channel, and *MIDI only* (the app stays silent on that layer) or *MIDI and the app*. Pads send notes 36 and up. Notes are timed on the same clock as the app's sound, and every note gets its note off, also on Stop, when the layer is muted or when its output changes. A song keeps the port by name; if that port is not connected, the layer sends nothing and the menu says so.

The whole on-screen controller also works with a mouse and the computer keyboard, so you can use Compas with no hardware at all.

![The Device section of Setup with the detected ports and the MPK screen and light options](docs/screenshots/setup.png)

## Quick start

You need a current LTS release of [Node.js](https://nodejs.org).

```bash
npm install
npm run app
```

With an MPK mini IV:

1. Close any DAW first. On Windows an open DAW locks the MIDI ports. To hand the MPK to another program without closing Compas, press **Disconnect** in Setup.
2. Plug the MPK in and press **PLUGIN/DAW** until it lights red (DAW mode).
3. Open Compas. The device name appears in the top right corner.

Without a controller: `A W S E D F T G Y H U J K O L P` play notes, `1` to `8` hit the pads, `Z` and `X` change octave, `Space` plays and `R` records.

## Download

Installers are attached to each [release](../../releases): a `.exe` for Windows (x64 and ARM64) and a `.dmg` for macOS (one for Apple Silicon, one for Intel).

The builds are not code-signed yet, so the system asks before the first launch:

- **Windows:** on the SmartScreen notice choose **More info**, then **Run anyway**.
- **macOS:** open the app once, then allow it under **System Settings → Privacy & Security → Open Anyway**.

### Updates

The installed app looks for a newer release on GitHub shortly after it starts and every few hours.

- **Windows:** the new version downloads in the background and its checksum is verified. When it is ready, a banner offers **Restart**. If you keep playing instead, it installs the next time you close Compas.
- **macOS:** a banner offers the disk image for your Mac and the release notes; install it over the current version. The app cannot replace itself here because the build is not code-signed.

Talking to GitHub about updates is the only thing the app does on the internet, and it sends nothing about you. Turn it off, or check by hand, under **Setup → Updates**. Version 0.1.0 predates the background updater: update it by hand once.

## Build an installer yourself

```bash
npm run dist:win   # Windows installer, run on Windows
npm run dist:mac   # macOS dmg, run on a Mac
```

Output goes to `release/`. To include VST3 support and, on Windows, the MIDI helper, build the native helpers first (CMake and a C++ compiler: Visual Studio 2022 Build Tools on Windows, Xcode on macOS):

```bash
git submodule update --init
cmake -S native -B native/build -A x64        # on macOS leave out -A x64
cmake --build native/build --config Release
cmake --install native/build --config Release --prefix native/out
```

Without `native/out` the installer is built without them: the app reports that plugins are unavailable and, on Windows, falls back to Web MIDI, which freezes the window when the MPK is unplugged.

### Publishing a release

Create a release on GitHub with a version tag such as `v1.2.0` and publish it. The tag must be a full version number, and it must point to a commit that already contains the workflow file. The [release workflow](.github/workflows/release.yml) runs the tests, builds both platforms with that version number and attaches the installers to the release. To try a build without releasing, run the workflow by hand from the Actions tab; the files are kept as workflow artifacts.

To ship signed and notarized macOS builds, add these repository secrets: `MAC_CSC_LINK` (base64 of the Developer ID `.p12`, on one line: `base64 -w0` on Linux), `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`. Without them the workflow builds unsigned.

Installed apps see a new release once its installer for their platform is attached, so a release only reaches users after the workflow finishes.

## Good to know

- **Recorded and synthesized sounds.** 57 instruments and 16 drum kits ship inside the app and work offline. The grand piano, harpsichord, vibraphone, marimba, glockenspiel, kalimba, concert harp, string section, pizzicato strings, upright bass, flute, clarinet, tenor sax, trumpet and French horn play real recordings from the CC0 libraries VCSL and VSCO 2 CE (see [CREDITS.md](CREDITS.md)), and the room, rock, jazz and Latin kits play recorded snares, hats, toms, cymbals and hand percussion. The rest (electric pianos, organs, guitars, electric and synth basses, synths, pads, choirs and FX, some with their own tremolo, phaser, auto-wah or bitcrusher, and the electronic kits) are synthesized in the app. You can load your own audio files onto the pads, or a whole folder of your own instruments and kits (see [Your own sounds](#your-own-sounds)).
- **Everything is saved.** Settings, lessons completed, your loop and your Groove song are kept on your computer, across restarts and updates. **Save** (in the **File** menu at the right end of the transport, in Play and Groove) writes a `.compas` project file with the loop and the Groove song, which opens in the view it was saved from; older `.compas.json` files still open, and one without a Groove song leaves your current one as it is. A Groove pattern from before parts existed becomes part A. Groove and Learn can be turned off in **Setup → General**, under Tabs; turning one off keeps what it holds.
- **Scale, Chord and Arp run on the controller.** With the MPK connected, the notes arrive already processed. The app versions apply to on-screen playing, or to the MPK if you turn that on in Setup.
- **ARP, LATCH and NOTE REPEAT are not mirrored.** The controller does not report those buttons to the computer. They work on the device as usual.
- **Chord and Scale are mirrored as toggles.** The controller sends the same message for on and off, so if the two ever disagree, press the on-screen button once.
- **Using a custom preset on the MPK?** Setup has MIDI learn for pads, knobs and buttons, plus a monitor that shows every message the device sends.
- **VST3 only.** AAX plugins run only inside Pro Tools, and VST2 can no longer be licensed by new hosts. A plugin layer, drums included, is left out of **Export audio (WAV)**; export MIDI to render that part in a DAW. Live notes on a plugin sound about 45 ms later than on the app's own sounds (the audio is computed ahead of the playhead); notes in the loop are on time.
- **Plugin settings are kept up to about 3 MB per layer.** Plugins that keep their samples in their settings exceed that and open with their default sound. A change is saved about a second after the plugin reports it; one made in the second before quitting, or by a plugin that never reports its changes, is kept only when you save the song.
- **On Windows on ARM** Compas hosts the x64 version of your plugins, which most vendors ship.
- **macOS builds are produced by CI but have not been tested** on a Mac yet. That includes VST3 hosting there.

## Under the hood

Electron, React and TypeScript. Audio is the Web Audio API with a lookahead scheduler on the audio clock; MIDI is the Web MIDI API on macOS and a small WinMM helper process on Windows (Chromium's Web MIDI there freezes the window when the device is unplugged), including SysEx for the device reports and the screen. The core logic (music theory, arpeggiator, loop timing, MIDI mapping, lesson scoring) is pure TypeScript with unit tests.

```bash
npm test         # unit tests
npm run build    # type-check and bundle
npm run dev      # renderer dev server, pair with: npm run app:dev
```

Working on the code, with a human or an AI agent? Start with [AGENTS.md](AGENTS.md). It has the architecture map, the controller's MIDI protocol and the conventions.

## License

[MIT](LICENSE). Use it, change it, ship it.

## Not affiliated with Akai

Compas is an independent project. Akai Professional and MPK mini are trademarks of inMusic Brands, Inc. The control numbers the app uses were read from Akai's publicly distributed control scripts and from the device itself.
