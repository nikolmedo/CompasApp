# Compas

Desktop companion for the Akai MPK mini IV: record loops, give the keys and the pads their own sounds, and learn the instrument with lessons that check what you actually play. Works without the controller too (mouse and computer keyboard).

## Run

```
npm install
npm run app        # build and open the desktop app
```

Development: `npm run dev` in one terminal, `npm run app:dev` in another.

## Package

```
npm run dist:win   # Windows installer (run on Windows)
npm run dist:mac   # macOS dmg (must be run on a Mac)
```

## First time with the MPK

1. Close any DAW: on Windows an open DAW locks the MIDI ports.
2. Open **Setup**. The device and its ports should be listed.
3. Use **Learn pads / knobs / buttons** and touch each control once. The User Guide does not publish the note and CC numbers, so the app learns them from the device.
4. Optional: enable **Send MIDI clock** and set Clock to Ext in the MPK arpeggiator menu so its Arp and Note Repeat follow the app tempo.

## Checks

`npm test` runs the unit tests (theory, arpeggiator, MIDI mapping, loop timing, lesson scoring, coach). `npm run build` type-checks and bundles.

## Layout

- `src/core` pure logic, no browser APIs
- `src/audio` synthesized instruments, drum kits and effects
- `src/state` app state and the performer (transport, recording, MIDI)
- `src/lessons` lesson content and the runner that validates it
- `src/ui` React views
- `electron/main.cjs` window and MIDI permission
