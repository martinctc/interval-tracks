import { bassline, chordNotes, HATS_OFFBEAT, MINOR, db } from './common.mjs';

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
        bass: [`note("c2").s("sawtooth").decay(0.4).lpf(600).gain(${db(-16)})`],
        chords: open ? [`noise().lpf(900).gain(${db(-12)}).decay(0.2)`] : [],
      };
    }

    if (kind === 'relief') {
      // Keep the groove, lose the sub. House rests are not a break in the music.
      return {
        drums: [`s("hh hh hh hh hh hh hh hh").gain(${db(-9)})`, 's("~ ~ ~ cp ~ ~ ~ cp").gain(0.3)'],
        bass: [],
        chords: [],
      };
    }

    const first = kind === 'drop';
    const bass = bassline(BASSLINES[degree % BASSLINES.length], { octave: 2 });
    const stab = chordNotes(0, 4);
    return {
      drums: [
        `s("bd bd bd bd").gain(${first ? 1 : 0.94})`,
        's("~ ~ ~ cp ~ ~ ~ cp").gain(0.42)',
        `s("~ hh ~ hh ~ hh ~ oh").gain(0.32)`,
      ],
      bass: [`note("${bass}").s("sawtooth").decay(0.14).lpf(520).gain(0.52)`],
      // The offbeat chord stab is the house signature.
      chords: [`note("~ ~ ~ <${stab.join(' ')}> ~ ~ ~ <${stab.join(' ')}>").s("sawtooth").decay(0.1).lpf(2400).gain(0.18)`],
    };
  },
};

export { MINOR };