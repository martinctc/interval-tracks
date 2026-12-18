import { bassline, chordNotes, degreeToNote, DORIAN, HATS_OFFBEAT, MINOR, db, pumpGain } from './common.mjs';

/**
 * House's musical identity: D dorian (D = semitone 2), chord on the IV (degree
 * 3), which is the major stab over a minor tonic that makes house sound like
 * house. Deliberately not techno's A minor - the two were the same tune before.
 */
const KEY = 2; // d
const SCALE = DORIAN;
const CHORD_DEGREE = 3; // the IV stab

/**
 * House.
 *
 * Same four to the floor, but swung offbeat chords instead of mid-register stabs,
 * a deeper bassline, and slower hats. Where techno thins out in rest, house keeps
 * more of the groove running and simply drops the low end - which suits the
 * longer intervals house tends to be used for.
 *
 * Grids stay at 4 or 8 steps; see the note in techno.mjs about hap cost.
 */

const BASSLINES = [
  [0, '~', '~', 0, '~', 5, '~', '~'],
  [0, '~', 7, '~', 5, '~', '~', 3],
  [0, '~', 0, '~', 0, '~', 5, '~'],
];

export const house = {
  name: 'house',
  targetBpm: 124,
  bpmRange: [116, 132],
  key: KEY,
  scale: SCALE,
  chordDegree: CHORD_DEGREE,
  // The 909 kick is the house signature here, and content/score.house writes
  // s("TR909_bd*4"). The bank has to be declared on the style or the render
  // never fetches those voices and the kick is silent.
  banks: ['TR909', 'TR808'],

  section(kind, ctx) {
    const { barInSection, barsInSection, degree } = ctx;

    if (kind === 'intro') {
      return {
        drums: [`s("~ hh ~ hh ~ hh ~ hh").gain(${db(-15)}).lpf(1400)`],
        bass: [],
        chords: [],
      };
    }

    if (kind === 'outro') {
      return {
        drums: [`s("bd bd bd bd").gain(${db(-11)}).lpf(800)`],
        bass: [],
        chords: [],
      };
    }

    if (kind === 'build') {
      const open = barInSection >= barsInSection - 2;
      return {
        drums: [
          `s("~ hh ~ hh ~ hh ~ hh").gain(${db(-11)})`,
          open ? `s("~ ~ ~ ~ ~ ~ ~ oh").gain(${db(-8)})` : '',
        ].filter(Boolean),
        bass: [`note("${degreeToNote(0, 2, SCALE, KEY)}").s("sawtooth").decay(0.4).lpf(600).gain(${db(-16)})`],
        chords: open ? [`noise().lpf(900).gain(${db(-12)}).decay(0.2)`] : [],
      };
    }

    if (kind === 'relief') {
      // Keep the groove, lose the sub. House rests are not a break in the music.
      return {
        drums: [`s("hh hh hh hh hh hh hh hh").gain(${db(-9)})`, 's("~ ~ cp ~ ~ ~ cp ~").gain(0.42)'],
        bass: [],
        chords: [],
      };
    }

    const first = kind === 'drop';
    const bass = bassline(BASSLINES[degree % BASSLINES.length], { octave: 2, scale: SCALE, root: KEY });
    const stab = chordNotes(CHORD_DEGREE, 4, SCALE, KEY);
    return {
      drums: [
        `s("TR909_bd*4").gain(${first ? 0.64 : 0.6})`,
        `s("TR808_bd*4").gain(0.18)`,
        's("~ ~ cp ~ ~ ~ cp ~").gain(0.42)',
        `s("~ hh ~ hh ~ hh ~ oh").gain(0.32).swing(4)`,
      ],
      bass: [
        `note("${bass}").s("sawtooth").attack(0.005).decay(0.2).sustain(0.2).release(0.08).lpf(520).resonance(3).gain(${pumpGain(0.34, [0, 2, 4, 6])})`,
        `note("${degreeToNote(0, 1, SCALE, KEY)}").s("sine").decay(0.4).gain(${pumpGain(0.2, [0, 2, 4, 6])})`,
      ],
      // The offbeat chord stab is the house signature, now a stacked 7th-ish
      // voicing with a short filter envelope and a pump on the beat.
      chords: [
        `note("~ ~ ~ [${stab.join(' ')}] ~ ~ ~ [${stab.join(' ')}]").s("sawtooth").attack(0.005).decay(0.14).release(0.12).lpf(2400).lpenv(4).gain(${pumpGain(0.12, [0, 2, 4, 6])})`,
      ],
    };
  },
};

export { MINOR };