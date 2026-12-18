import { bassline, chordNotes, degreeToNote, KICK_4, HATS_OFFBEAT, HATS_8TH, MINOR, db, pumpGain } from './common.mjs';

/**
 * Techno's musical identity: A minor (A = semitone 9), straight minor, chord on
 * the tonic. The other two genres sit in different keys; see house.mjs and
 * dnb.mjs. Keep these in sync with the `key`/`scale`/`chordDegree` fields below.
 */
const KEY = 9; // a
const SCALE = MINOR;
const CHORD_DEGREE = 0;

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
  // Must match targetBpm/bpmRange in src/plan/styles.mjs, which is what snap.mjs
  // reads. A test asserts the two agree.
  targetBpm: 140,
  bpmRange: [124, 150],
  // 909 for the click and 808 for a low sub layer under the kick.
  banks: ['TR909', 'TR808'],
  key: KEY,
  scale: SCALE,
  chordDegree: CHORD_DEGREE,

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
      // The last bars of a rest, ramping into the next drop.
      //
      // This used to sweep only the riser's lowpass, 600 -> 3000 Hz, and it moved
      // nothing measurable (bars at 0.2100 then 0.2103, level with relief):
      // little white noise sits in that band, so a filter sweep is not a volume
      // ramp. It steps in gain now, and the open hat arrives on the last bar.
      //
      // It also needs one bar per chunk to land in the right order. With whole
      // runs as chunks and stack() on top, the second bar of a two-bar build
      // rendered at the first bar's time. One chunk per bar fixed that.
      const isLast = barInSection >= barsInSection - 1;
      const ramp = barsInSection <= 1 ? 1 : barInSection / (barsInSection - 1);
      return {
        drums: [
          `s("hh ~ hh ~ hh ~ hh ~").gain(${db(-9 + ramp * 5)}).lpf(${1800 + ramp * 900})`,
          isLast ? `s("~ ~ ~ ~ ~ ~ ~ oh").gain(${db(-5)})` : '',
        ].filter(Boolean),
        bass: [`note("${degreeToNote(0, 2, SCALE, KEY)}").s("sawtooth").decay(0.5).lpf(500).gain(${db(-15 + ramp * 4)})`],
        chords: [`noise().lpf(${900 + ramp * 2600}).gain(${db(-9 + ramp * 12)}).decay(0.2)`],
      };
    }

    if (kind === 'relief') {
      // Kick out, hats continue. Audible rest without silence.
      return {
        drums: [`s("hh ~ hh ~ hh ~ hh ~").gain(${db(-8)})`],
        bass: [`note("${degreeToNote(0, 1, SCALE, KEY)}").s("sine").decay(0.8).gain(${db(-20)})`],
        chords: [],
      };
    }

    // work and drop
    const first = kind === 'drop';
    const bass = bassline(BASSLINES[degree % BASSLINES.length], { octave: 2, scale: SCALE, root: KEY });
    const stab = chordNotes(CHORD_DEGREE, 4, SCALE, KEY);
    return {
      drums: [
        `s("TR909_bd*4").gain(${first ? 0.62 : 0.58})`,
        // 808 sub underneath the 909 click: fuller low end without losing the
        // transient that cuts through on a phone speaker.
        `s("TR808_bd*4").gain(0.18)`,
        // 8 steps, not 7. A 7-token sequence splits the bar into sevenths, so the
        // clap landed at 1.14 beats instead of 2 - which reads as deliberately
        // off-beat techno rather than as a clap.
        first ? `s("~ ~ cp ~ ~ ~ cp ~").gain(0.5)` : '',
        // Hats on the offbeats with the open hat on the "and" of 4. The old
        // `hh ~ hh ~ hh ~ ~ oh` hit beats 1, 2, 3 and 4&, which plods instead
        // of lifting the four-on-the-floor kick.
        `s("~ hh ~ hh ~ hh ~ oh").gain(0.34)`,
      ].filter(Boolean),
      // The offbeat bass rides between the kicks: a saw body with a short ADSR
      // and a sine sub, both ducked on every beat for the classic pump.
      bass: [
        `note("${bass}").s("sawtooth").attack(0.005).decay(0.18).sustain(0.2).release(0.08).lpf(420).resonance(3).gain(${pumpGain(0.3, [0, 2, 4, 6])})`,
        `note("${degreeToNote(0, 1, SCALE, KEY)}").s("sine").decay(0.35).gain(${pumpGain(0.18, [0, 2, 4, 6])})`,
      ],
      // Square brackets stack notes into one chord. Angle brackets are a
      // slowcat: `<a4 c5 e5>` plays one note per bar and was most of what made
      // the stabs read as beepy single plinks.
      chords: [
        `note("[${stab.join(' ')}]").s("sawtooth").attack(0.005).decay(0.12).release(0.12).lpf(2400).lpenv(4).gain(${pumpGain(0.12, [0, 2, 4, 6])})`,
      ],
    };
  },
};

export { MINOR };