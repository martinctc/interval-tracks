import { bassline, chordNotes, KICK_4, HATS_OFFBEAT, HATS_8TH, MINOR, db } from './common.mjs';

/**
 * Techno.
 *
 * Four to the floor, a rolling offbeat bassline, and the arrangement changes hard
 * at each boundary rather than gradually - which is the whole point of snapping
 * intervals to bar lines. Rest periods are not silence: the kick drops out and
 * the hats carry on, so the listener hears relief without hearing nothing.
 *
 * Grids are kept to 4 or 8 steps. Every step of a Strudel pattern becomes a hap,
 * including rests, and Strudel's offline renderer is quadratic in hap count - a
 * 16-step arrangement rendered at about a tenth of realtime. The 16th-note detail
 * that matters here is the bassline, which gets 8 steps; the drums do not need
 * more than 8.
 */

const BASSLINES = [
  [0, '~', '~', 3, '~', '~', 5, '~'],
  [0, '~', 3, '~', 5, '~', '~', 7],
  [0, '~', '~', '~', 5, '~', 3, '~'],
];

export const techno = {
  name: 'techno',
  targetBpm: 128,
  bpmRange: [118, 142],

  /**
   * @param {string} kind one of SECTION_KINDS
   * @param {object} ctx { barIndex, barInSection, barsInSection, degree }
   */
  section(kind, ctx) {
    const { barInSection, barsInSection, degree } = ctx;

    if (kind === 'intro') {
      // Filtered and distant: establishes the pulse before anything lands.
      return {
        drums: [`s("~ hh ~ hh ~ hh ~ hh").gain(${db(-16)}).lpf(1600)`],
        bass: [],
        chords: [],
      };
    }

    if (kind === 'outro') {
      return {
        drums: [`s("bd bd bd bd").gain(${db(-10)}).lpf(900)`],
        bass: [],
        chords: [],
      };
    }

    if (kind === 'build') {
      // Last bars of a rest: keep the pulse, pull the filter open so the drop lands.
      const riserOn = barInSection >= barsInSection - 2;
      const cutoff = 700 + barInSection * 500;
      return {
        drums: [
          `s("hh ~ hh ~ hh ~ hh").gain(${db(-13)}).lpf(2200)`,
          riserOn ? `s("~ ~ ~ ~ ~ ~ ~ oh").gain(${db(-9)})` : '',
        ].filter(Boolean),
        bass: [`note("c2").s("sawtooth").decay(0.5).lpf(500).gain(${db(-18)})`],
        chords: riserOn ? [`noise().lpf(${cutoff}).gain(${db(-14)}).decay(0.2)`] : [],
      };
    }

    if (kind === 'relief') {
      // Kick out, hats continue. Audible rest without silence.
      return {
        drums: [`s("hh ~ hh ~ hh ~ hh").gain(${db(-8)})`],
        bass: [`note("c1").s("sine").decay(0.8).gain(${db(-20)})`],
        chords: [],
      };
    }

    // work and drop
    const first = kind === 'drop';
    const bass = bassline(BASSLINES[degree % BASSLINES.length], { octave: 2 });
    const stab = chordNotes(0, 4);
    return {
      drums: [
        `s("bd bd bd bd").gain(${first ? 1 : 0.95})`,
        first ? 's("~ ~ cp ~ ~ ~ cp").gain(0.5)' : '',
        // Open hat folded into the hat line rather than a sixth voice.
        `s("hh ~ hh ~ hh oh hh").gain(0.34)`,
      ].filter(Boolean),
      // The offbeat bass is the genre's signature: it rides between the kicks.
      bass: [`note("${bass}").s("sawtooth").decay(0.12).lpf(420).gain(0.5)`],
      chords: [`note("${stab.join(' ')}").s("square").decay(0.09).lpf(2400).gain(0.16)`],
    };
  },
};

export { MINOR };