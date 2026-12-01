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
  Windows and macOS · works offline · English and Spanish · no account, no plugins, no setup wizard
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

One row for the pads and three layers for the keys, each with its own instrument. Count-in, metronome, tap tempo, quantize, undo and redo. The loop is saved when you close the app.

**Easy mode** is for when you are still learning to play in time. Turn it on next to Quantize and every note you record lands on the grid (1/16 when Quantize is off), lasts a whole number of steps, stretches to meet the next note when it stopped just short, and is cut where the same note plays again. A double hit on one step keeps the louder one. With Easy mode on, *Snap what is recorded* tidies lengths too.

Not sure where to begin? **Starter loops** fills all four layers with a beat, chords, a bass line and a melody in one of 17 styles, each with its own tempo, key and sounds. Mute a layer and play it yourself, or open edit mode and change it.

### A coach that reads what you play

In Guided mode the app watches your loop and your playing and suggests one next step: add a bass line, turn on Scale because several notes fell outside the key, slow down because you are rushing the beat. Most tips come with a button that does it for you.

### Lessons you pass by playing

Ten short lessons, from finding C to recording a full loop. Each step checks real input: note sequences, held chords, and rhythm against the click with a score and a note on whether you tend to rush or drag.

| Lesson path | A rhythm step, scored against the click |
| --- | --- |
| ![The ten lessons, three completed](docs/screenshots/lessons.png) | ![A lesson step showing the target rhythm for the kick](docs/screenshots/lesson.png) |

### Edit mode for the takes that were almost right

Drag a hit or a note to move it in time. It snaps to the quantize grid and wraps around the loop. Drag over empty space to select several, press Delete to remove them. Every change is one undo step.

![Edit mode with two notes selected in the melody layer](docs/screenshots/edit.png)

### Pro mode when you are ready

The same engine with every control visible: arpeggiator with seven modes, swing, gate, mutate and a 16-step pattern editor with accents, sustain and ratchets; per-layer volume; your own audio files on the pads; export to WAV or MIDI.

![Pro mode with the arpeggiator pattern editor open](docs/screenshots/pro.png)

### It speaks MPK mini IV

In DAW mode the controller and the app stay in sync in both directions.

| On the MPK | In Compas |
| --- | --- |
| Keys, pads (both banks), pitch and mod wheels, sustain pedal | Played with velocity, bend, vibrato and sustain |
| 8 knobs | Tone, resonance, attack, release, reverb, delay, keys volume, pads volume |
| RECORD, OVERDUB, PLAY, UNDO | The same actions. With SHIFT: Quantize, Redo |
| TAP TEMPO, and SHIFT + TAP | Sets the tempo, toggles the metronome |
| LOOP | Steps the loop length: 1, 2, 4, 8 bars |
| Encoder: turn, push | Browse sounds for the armed layer (SHIFT: drum kit), arm the next layer |
| − / + | Tempo down or up |
| OCT − / OCT +, BANK A/B, SHIFT + PAD 2, 3, 4, 5 and 7 | Octave, bank, pad mode, Chord and Scale are mirrored on screen |
| The screen | Shows transport state, what you are playing, tempo and key |

The whole on-screen controller also works with a mouse and the computer keyboard, so you can use Compas with no hardware at all.

![Setup view with the detected ports, options and control assignment](docs/screenshots/setup.png)

## Quick start

You need a current LTS release of [Node.js](https://nodejs.org).

```bash
npm install
npm run app
```

With an MPK mini IV:

1. Close any DAW first. On Windows an open DAW locks the MIDI ports.
2. Plug the MPK in and press **PLUGIN/DAW** until it lights red (DAW mode).
3. Open Compas. The device name appears in the top right corner.

Without a controller: `A W S E D F T G Y H U J K` play notes, `1` to `8` hit the pads, `Z` and `X` change octave, `Space` plays and `R` records.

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

Output goes to `release/`.

### Publishing a release

Create a release on GitHub with a version tag such as `v1.2.0` and publish it. The tag must be a full version number, and it must point to a commit that already contains the workflow file. The [release workflow](.github/workflows/release.yml) runs the tests, builds both platforms with that version number and attaches the installers to the release. To try a build without releasing, run the workflow by hand from the Actions tab; the files are kept as workflow artifacts.

To ship signed and notarized macOS builds, add these repository secrets: `MAC_CSC_LINK` (base64 of the Developer ID `.p12`, on one line: `base64 -w0` on Linux), `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`. Without them the workflow builds unsigned.

Installed apps see a new release once its installer for their platform is attached, so a release only reaches users after the workflow finishes.

## Good to know

- **Sounds are synthesized.** 22 instruments (keys, overdriven and clean guitars, electric, upright, slap and 808 basses, synths, pads) and six drum kits are generated in the app, which is why it is small and works offline. They are good for practice and sketching, not a replacement for sampled instruments. You can load your own audio files onto the pads.
- **Scale, Chord and Arp run on the controller.** With the MPK connected, the notes arrive already processed. The app versions apply to on-screen playing, or to the MPK if you turn that on in Setup.
- **ARP, LATCH and NOTE REPEAT are not mirrored.** The controller does not report those buttons to the computer. They work on the device as usual.
- **Chord and Scale are mirrored as toggles.** The controller sends the same message for on and off, so if the two ever disagree, press the on-screen button once.
- **Using a custom preset on the MPK?** Setup has MIDI learn for pads, knobs and buttons, plus a monitor that shows every message the device sends.
- **macOS builds are produced by CI but have not been tested** on a Mac yet.

## Under the hood

Electron, React and TypeScript. Audio is the Web Audio API with a lookahead scheduler on the audio clock; MIDI is the Web MIDI API, including SysEx for the device reports and the screen. The core logic (music theory, arpeggiator, loop timing, MIDI mapping, lesson scoring) is pure TypeScript with unit tests.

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
