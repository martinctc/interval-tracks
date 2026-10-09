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
      // One bar, not a ramp. A two-bar build exists as `cat(quiet, loud)`, and
      // the top-level stack() places that second bar at the *first* bar's time,
      // so the pair renders as loud,loud - measured flat at 0.2100 then 0.2103,
      // indistinguishable from relief. A single-bar run is placed correctly (drop
      // is one bar and its kick lands on the work bell to 3 ms), so the build is
      // one louder bar that steps up into the drop instead of a two-bar ramp that
      // never arrives.
      //
      // Opening a filter alone is not enough either: sweeping the riser's lowpass
      // from 600 to 3000 Hz moved nothing measurable, because little white noise
      // sits in that band. The step comes from gain.
      return {
        drums: [
          `s("hh ~ hh ~ hh ~ hh ~").gain(${db(-8)}).lpf(2600)`,
          `s("~ ~ ~ ~ ~ ~ ~ oh").gain(${db(-5)})`,
        ],
        bass: [`note("c2").s("sawtooth").decay(0.5).lpf(500).gain(${db(-16)})`],
        chords: [`noise().lpf(3200).gain(${db(-5)}).decay(0.2)`],
      };
    }

    if (kind === 'relief') {
      // Kick out, hats continue. Audible rest without silence.
      return {
        drums: [`s("hh ~ hh ~ hh ~ hh ~").gain(${db(-8)})`],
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
        // 8 steps, not 7. A 7-token sequence splits the bar into sevenths, so the
        // clap landed at 1.14 beats instead of 2 - which reads as deliberately
        // off-beat techno rather than as a clap.
        first ? `s("~ ~ cp ~ ~ ~ cp ~").gain(0.5)` : '',
        // Hats on 1, 2 and 3 with the open hat on the "and" of 4. This was 7
        // tokens, which put the hats at 0.57-beat intervals and made them drift
        // across every bar against the kick.
        `s("hh ~ hh ~ hh ~ ~ oh").gain(0.34)`,
      ].filter(Boolean),
      // The offbeat bass is the genre's signature: it rides between the kicks.
      bass: [`note("${bass}").s("sawtooth").decay(0.12).lpf(420).gain(0.5)`],
      // Angle brackets make the three notes simultaneous: `<a4 c5 e5>` is one step
      // holding a chord. Without them it is three separate steps, which divides
      // the bar into thirds - a triplet arpeggio over a four-on-the-floor kick,
      // which is most of what made the track read as experimental.
      chords: [`note("<${stab.join(' ')}>").s("square").decay(0.09).lpf(2400).gain(0.16)`],
    };
  },
};

export { MINOR };