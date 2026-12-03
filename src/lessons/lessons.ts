import type { State } from '../state/store'

export interface Text {
  es: string
  en: string
}

export type StepCheck =
  /** Play these pitch classes in order (any octave). */
  | { kind: 'sequence'; notes: number[] }
  /** Hold these pitch classes together. */
  | { kind: 'chord'; notes: number[] }
  /** Play a number of notes or hits, optionally constrained. */
  | { kind: 'count'; source: 'keys' | 'pads'; amount: number; inScale?: boolean; pad?: number; velocitySpread?: number }
  /** Play pads in time with the click. `beats` are positions inside one bar (0-4). */
  | { kind: 'groove'; bpm: number; bars: number; parts: { pad: number; beats: number[] }[]; pass: number }
  /** Hear a short phrase and play it back. */
  | { kind: 'echo'; length: number; rounds: number }
  /** Do something once: move the octave, turn a knob, change a sound... */
  | { kind: 'signal'; name: string }
  /**
   * Reach a state of the app: a mode switched on, something recorded... `baseline` is the state when
   * the step began, so a step can ask for something done since then; toggles are turned off by `setup`.
   */
  | { kind: 'state'; check: (state: State, baseline: State) => boolean }

export interface LessonStep {
  text: Text
  /** How the same thing is done on the hardware. */
  onDevice?: Text
  check: StepCheck
  /** App settings applied when the step starts, so the exercise works as described. */
  setup?: Partial<State>
  /** True when the MPK does not report this mode over MIDI, so connected users confirm it manually. */
  hardwareUnreported?: boolean
}

export interface Lesson {
  id: string
  title: Text
  goal: Text
  minutes: number
  /** Show the loop tracks alongside the controller so the user can arm layers and pick sounds. */
  showTracks?: boolean
  steps: LessonStep[]
}

const C = 0, D = 2, E = 4, F = 5, G = 7, A = 9
const EIGHTHS = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]
const plain: Partial<State> = { scaleOn: false, chordOn: false, arpOn: false, noteRepeat: false, key: 0, scale: 'Maj' }
const keysWithNotes = (state: State) => state.tracks.filter((track) => track.kind === 'keys' && track.notes.length > 0).length
const countNotes = (state: State, kind: 'drums' | 'keys') =>
  state.tracks.filter((track) => track.kind === kind).reduce((sum, track) => sum + track.notes.length, 0)

export const LESSONS: Lesson[] = [
  {
    id: 'layout',
    title: { es: 'Conocé el terreno', en: 'Find your way around' },
    goal: { es: 'Ubicar el Do, tocar cinco notas seguidas y moverte de octava.', en: 'Find C, play five notes in a row and move between octaves.' },
    minutes: 5,
    steps: [
      {
        text: {
          es: 'Las teclas negras vienen en grupos de 2 y de 3. La blanca justo a la izquierda de cada grupo de 2 es Do (C). Tocá tres Do.',
          en: 'Black keys come in groups of 2 and 3. The white key just left of each group of 2 is C. Play three Cs.',
        },
        check: { kind: 'sequence', notes: [C, C, C] },
        setup: plain,
      },
      {
        text: { es: 'Ahora subí por las blancas: Do, Re, Mi, Fa, Sol.', en: 'Now walk up the white keys: C, D, E, F, G.' },
        check: { kind: 'sequence', notes: [C, D, E, F, G] },
      },
      {
        text: { es: 'El teclado tiene 25 teclas, pero llegás a todo el registro moviendo la octava. Subí o bajá una.', en: 'The keyboard has 25 keys, but the octave buttons reach the whole range. Move up or down one octave.' },
        onDevice: { es: 'OCT − / OCT +. Los dos a la vez vuelven a 0.', en: 'OCT − / OCT +. Press both together to reset.' },
        check: { kind: 'signal', name: 'octave' },
      },
    ],
  },
  {
    id: 'dynamics',
    title: { es: 'Fuerte y suave', en: 'Loud and soft' },
    goal: { es: 'Controlar la intensidad: es lo que hace que algo suene humano.', en: 'Control how hard you play: it is what makes a part sound human.' },
    minutes: 4,
    steps: [
      {
        text: {
          es: 'Las teclas miden qué tan fuerte las tocás (velocity). Tocá 8 notas mezclando golpes suaves y fuertes. En pantalla: cuanto más abajo hacés clic en la tecla, más fuerte suena.',
          en: 'The keys sense how hard you hit them (velocity). Play 8 notes mixing soft and hard hits. On screen: the lower you click on a key, the louder it plays.',
        },
        check: { kind: 'count', source: 'keys', amount: 8, velocitySpread: 0.2 },
        setup: plain,
      },
      {
        text: { es: 'Los pads también. Dale 6 golpes al pad 1 (bombo), alternando suave y fuerte.', en: 'Pads do too. Hit pad 1 (kick) 6 times, alternating soft and hard.' },
        onDevice: { es: 'SHIFT + LATCH activa Full Level: todos los golpes a máxima fuerza. Útil al empezar; apagalo para este ejercicio.', en: 'SHIFT + LATCH turns on Full Level: every hit at full velocity. Handy at first; keep it off here.' },
        check: { kind: 'count', source: 'pads', amount: 6, pad: 0, velocitySpread: 0.16 },
        setup: { fullLevel: false },
      },
    ],
  },
  {
    id: 'beat',
    title: { es: 'Tu primer ritmo', en: 'Your first beat' },
    goal: { es: 'Tocar bombo y redoblante a tiempo con el metrónomo.', en: 'Play kick and snare in time with the click.' },
    minutes: 8,
    steps: [
      {
        text: { es: 'Escuchá el clic: cuenta 1, 2, 3, 4. Después de la cuenta, tocá el bombo (pad 1) en el 1 y en el 3.', en: 'Listen to the click: it counts 1, 2, 3, 4. After the count-in, hit the kick (pad 1) on 1 and 3.' },
        check: { kind: 'groove', bpm: 84, bars: 2, parts: [{ pad: 0, beats: [0, 2] }], pass: 60 },
        setup: plain,
      },
      {
        text: { es: 'Ahora el redoblante (pad 2) en el 2 y en el 4.', en: 'Now the snare (pad 2) on 2 and 4.' },
        check: { kind: 'groove', bpm: 84, bars: 2, parts: [{ pad: 1, beats: [1, 3] }], pass: 60 },
      },
      {
        text: { es: 'Los dos juntos: bombo, redoblante, bombo, redoblante. Este es el esqueleto de casi toda la música popular.', en: 'Both together: kick, snare, kick, snare. This is the skeleton of most popular music.' },
        check: { kind: 'groove', bpm: 84, bars: 2, parts: [{ pad: 0, beats: [0, 2] }, { pad: 1, beats: [1, 3] }], pass: 60 },
      },
    ],
  },
  {
    id: 'hats',
    title: { es: 'Hi-hats y Note Repeat', en: 'Hi-hats and Note Repeat' },
    goal: { es: 'Mantener un pulso parejo y usar Note Repeat para que el MPK lo haga por vos.', en: 'Keep a steady pulse, then let Note Repeat do it for you.' },
    minutes: 6,
    steps: [
      {
        text: { es: 'El hi-hat (pad 3) marca las corcheas: dos golpes por cada clic.', en: 'The hi-hat (pad 3) plays eighth notes: two hits per click.' },
        check: { kind: 'groove', bpm: 80, bars: 2, parts: [{ pad: 2, beats: EIGHTHS }], pass: 55 },
        setup: plain,
      },
      {
        text: { es: 'Activá Note Repeat.', en: 'Turn on Note Repeat.' },
        onDevice: { es: 'Botón NOTE REPEAT. Manteniéndolo y tocando una tecla de división cambiás la velocidad.', en: 'NOTE REPEAT button. Hold it and press a Time Division key to change the rate.' },
        check: { kind: 'state', check: (state) => state.noteRepeat },
        setup: { noteRepeat: false },
        hardwareUnreported: true,
      },
      {
        text: { es: 'Mantené apretado el pad 3: se repite solo, a tempo, mientras no lo sueltes.', en: 'Hold pad 3: it retriggers by itself, in time, for as long as you hold it.' },
        check: { kind: 'count', source: 'pads', amount: 1, pad: 2 },
      },
    ],
  },
  {
    id: 'scale',
    title: { es: 'Escalas: sin notas equivocadas', en: 'Scales: no wrong notes' },
    goal: { es: 'Improvisar con Scale activado y repetir melodías de oído.', en: 'Improvise with Scale on and play melodies back by ear.' },
    minutes: 8,
    steps: [
      {
        text: { es: 'Una escala es un grupo de notas que suenan bien juntas. Activá Scale: las teclas fuera de la escala se corrigen solas.', en: 'A scale is a set of notes that sound good together. Turn Scale on: keys outside the scale correct themselves.' },
        onDevice: { es: 'SHIFT + PAD 7 activa Scale. SHIFT + PAD 8 abre la tónica y el tipo de escala.', en: 'SHIFT + PAD 7 turns Scale on. SHIFT + PAD 8 opens key and scale type.' },
        check: { kind: 'state', check: (state) => state.scaleOn },
        setup: { ...plain, key: 9, scale: 'Min P' },
      },
      {
        text: { es: 'Estás en La pentatónica menor: cinco notas, casi imposible que suene mal. Improvisá 16 notas, sin pensar.', en: 'You are in A minor pentatonic: five notes, very hard to sound bad. Improvise 16 notes without thinking.' },
        check: { kind: 'count', source: 'keys', amount: 16, inScale: true },
      },
      {
        text: { es: 'Juego de eco: escuchás una frase corta y la repetís. Siempre empieza en la tónica (el punto celeste). Tres frases.', en: 'Echo game: you hear a short phrase and play it back. It always starts on the root (the cyan dot). Three phrases.' },
        check: { kind: 'echo', length: 4, rounds: 3 },
      },
    ],
  },
  {
    id: 'chords',
    title: { es: 'Acordes con un dedo', en: 'Chords with one finger' },
    goal: { es: 'Entender qué es un acorde y tocar la progresión más usada del pop.', en: 'Understand what a chord is and play the most used progression in pop.' },
    minutes: 8,
    steps: [
      {
        text: { es: 'Un acorde son tres o más notas a la vez. Armá Do mayor a mano: mantené Do, Mi y Sol juntas (sin MPK: teclas A, D y G de la compu).', en: 'A chord is three or more notes at once. Build C major by hand: hold C, E and G together (no MPK: computer keys A, D and G).' },
        check: { kind: 'chord', notes: [C, E, G] },
        setup: plain,
      },
      {
        text: { es: 'Ahora activá Chord: cada tecla arma sola el acorde que corresponde a la escala.', en: 'Now turn Chord on: each key builds the chord that belongs to the scale.' },
        onDevice: { es: 'SHIFT + PAD 5 activa Chord. SHIFT + PAD 6 elige el tipo (1-3-5, +7, +7+9...).', en: 'SHIFT + PAD 5 turns Chord on. SHIFT + PAD 6 picks the type (1-3-5, +7, +7+9...).' },
        check: { kind: 'state', check: (state) => state.chordOn },
        setup: { chordOn: false },
      },
      {
        text: { es: 'Tocá estas cuatro teclas, una por compás: Do, Sol, La, Fa. Es I–V–vi–IV, la base de miles de canciones.', en: 'Play these four keys, one per bar: C, G, A, F. That is I–V–vi–IV, the base of thousands of songs.' },
        check: { kind: 'sequence', notes: [C, G, A, F] },
      },
    ],
  },
  {
    id: 'arp',
    title: { es: 'El arpegiador', en: 'The arpeggiator' },
    goal: { es: 'Convertir un acorde quieto en movimiento.', en: 'Turn a static chord into motion.' },
    minutes: 6,
    steps: [
      {
        text: { es: 'El arpegiador toca las notas de un acorde una por una, en loop y a tempo. Activalo.', en: 'The arpeggiator plays the notes of a chord one at a time, looping in tempo. Turn it on.' },
        onDevice: { es: 'Botón ARP. Mantener ARP + girar una perilla cambia el parámetro impreso debajo.', en: 'ARP button. Hold ARP and turn a knob to change the parameter printed under it.' },
        check: { kind: 'state', check: (state) => state.arpOn },
        setup: { ...plain, chordOn: true },
        hardwareUnreported: true,
      },
      {
        text: { es: 'Mantené una tecla (Chord sigue activado, así que es un acorde entero). Tocá cuatro acordes distintos.', en: 'Hold a key (Chord is still on, so it is a full chord). Play four different chords.' },
        check: { kind: 'count', source: 'keys', amount: 4 },
      },
      {
        text: { es: 'Activá Latch: el arpegio sigue sonando aunque sueltes las teclas y te deja la otra mano libre.', en: 'Turn Latch on: the arpeggio keeps going after you let go, freeing your other hand.' },
        onDevice: { es: 'Botón LATCH.', en: 'LATCH button.' },
        check: { kind: 'state', check: (state) => state.latch },
        setup: { latch: false },
        hardwareUnreported: true,
      },
    ],
  },
  {
    id: 'loop',
    title: { es: 'Tu primer loop', en: 'Your first loop' },
    goal: { es: 'Grabar batería, acordes y bajo, una capa a la vez.', en: 'Record drums, chords and bass, one layer at a time.' },
    minutes: 10,
    showTracks: true,
    steps: [
      {
        text: { es: 'Apretá el botón rojo de grabar. Cuenta 4 clics y empieza. Tocá bombo y redoblante con los pads; el loop se repite y lo que tocás queda grabado. Grabá al menos 4 golpes.', en: 'Press the red record button. It counts 4 clicks and starts. Play kick and snare on the pads; the loop repeats and keeps what you play. Record at least 4 hits.' },
        onDevice: { es: 'Podés asignar el botón RECORD del MPK en Configuración.', en: 'You can assign the MPK RECORD button in Setup.' },
        check: { kind: 'state', check: (state, baseline) => countNotes(state, 'drums') >= countNotes(baseline, 'drums') + 4 },
        setup: { ...plain, arpOn: false, latch: false },
      },
      {
        text: { es: 'Sin frenar, tocá acordes en el teclado: se graban en la capa armada (la del punto rojo). Activá Chord si querés ayuda.', en: 'Without stopping, play chords on the keys: they record into the armed layer (the one with the red dot). Turn Chord on if you want help.' },
        check: { kind: 'state', check: (state, baseline) => countNotes(state, 'keys') > countNotes(baseline, 'keys') },
      },
      {
        text: { es: 'Armá otra capa tocando su punto, elegí un bajo y grabá la nota raíz de cada acorde. Si algo sale mal, Deshacer borra la última toma.', en: 'Arm another layer by clicking its dot, pick a bass and record the root note of each chord. If a take goes wrong, Undo removes it.' },
        check: { kind: 'state', check: (state, baseline) => keysWithNotes(state) >= 2 && countNotes(state, 'keys') > countNotes(baseline, 'keys') },
      },
    ],
  },
  {
    id: 'sound',
    title: { es: 'Moldeá el sonido', en: 'Shape the sound' },
    goal: { es: 'Cambiar de instrumento y usar perillas y ruedas.', en: 'Change instruments and use the knobs and wheels.' },
    minutes: 5,
    showTracks: true,
    steps: [
      {
        text: { es: 'Cada capa tiene su propio instrumento y los pads su propio kit. Tocá el nombre del sonido de una capa y elegí otro.', en: 'Every layer has its own instrument and the pads their own kit. Click a layer sound name and pick another.' },
        check: { kind: 'signal', name: 'sound' },
        setup: plain,
      },
      {
        text: { es: 'Las 8 perillas cambian el carácter: brillo, resonancia, ataque, cola, reverb, delay y volúmenes. Girá una mientras tocás.', en: 'The 8 knobs change the character: brightness, resonance, attack, tail, reverb, delay and volumes. Turn one while you play.' },
        check: { kind: 'signal', name: 'knob' },
      },
      {
        text: { es: 'La rueda de pitch dobla la nota como una guitarra; la de modulación agrega vibrato. Mové una.', en: 'The pitch wheel bends the note like a guitar string; the mod wheel adds vibrato. Move one.' },
        check: { kind: 'signal', name: 'wheel' },
      },
    ],
  },
  {
    id: 'fullbeat',
    title: { es: 'Banco B y ritmo completo', en: 'Bank B and a full beat' },
    goal: { es: 'Usar los 16 sonidos y tocar bombo, redoblante y hi-hat juntos.', en: 'Use all 16 sounds and play kick, snare and hi-hat together.' },
    minutes: 8,
    steps: [
      {
        text: { es: 'Los 8 pads tienen dos bancos: 16 sonidos en total. Cambiá al banco B y probalos.', en: 'The 8 pads have two banks: 16 sounds in total. Switch to bank B and try them.' },
        onDevice: { es: 'Botón BANK A/B.', en: 'BANK A/B button.' },
        check: { kind: 'signal', name: 'bank' },
        setup: plain,
      },
      {
        text: { es: 'Volvé al banco A. Ritmo completo: hi-hat en corcheas, bombo en 1 y 3, redoblante en 2 y 4. Usá las dos manos.', en: 'Back to bank A. Full beat: hi-hat on eighths, kick on 1 and 3, snare on 2 and 4. Use both hands.' },
        check: {
          kind: 'groove', bpm: 76, bars: 2, pass: 55,
          parts: [{ pad: 2, beats: EIGHTHS }, { pad: 1, beats: [1, 3] }, { pad: 0, beats: [0, 2] }],
        },
        setup: { bank: 0 },
      },
    ],
  },
]

export const lessonById = (id: string) => LESSONS.find((lesson) => lesson.id === id)
