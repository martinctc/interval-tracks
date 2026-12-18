import { bassline, chordNotes, degreeToNote, euclid, gridPattern, PHRYGIAN, db, pumpGain } from './common.mjs';

/**
 * Dark dubstep x drum & bass's musical identity: E phrygian (E = semitone 4).
 * Phrygian's flat second is what makes it read as dark rather than merely minor;
 * the flattened 2nd under the tonic is the genre's signature. It is a fifth key
 * again - techno A minor, house D dorian, dnb F minor, house-chill G minor - so
 * nothing here can borrow another genre's tune.
 */
const KEY = 4; // e
const SCALE = PHRYGIAN;
const CHORD_DEGREE = 0;

/**
 * Dark dubstep x drum & bass.
 *
 * Half-time, like dnb, but heavier and slower-moving: one kick on the downbeat
 * with a second late in the bar, a clap on beat 3, sparse dark hats, and a
 * distorted saw bass whose lowpass steps through the bar to wobble. A sine sub
 * underneath, a short dark stab above, and a long atmospheric triad for air.
 *
 * The wobble is a lowpass *pattern* - eight filter values on the eighth notes,
 * `lpf("120 900 ...")` - rather than an LFO. An LFO was tried and left the level
 * unchanged, so it was not actually modulating; the stepped pattern measurably
 * did, and it is deterministic, which an unseeded LFO would not be.
 */

const BASSLINES = [
  [0, '~', '~', 0, '~', '~', 6, '~'],
  [0, '~', 0, '~', '~', 6, '~', '~'],
  [0, '~', '~', 6, '~', 0, '~', 3],
];

/** Eight lowpass values on the eighth notes; this is the wobble. */
const WOBBLE = '120 900 260 760 140 640 200 820';

/** i, VI, iv, II - dark, one triad per rotation. */
const PROGRESSION = [0, 5, 3, 1];

/** Half-time kick: the downbeat and a late second hit. */
const KICK = [0, 6];
/** Sparse dark hats on the offbeats. */
const HATS = [1, 3, 5, 7];

export const darkDubstepDnb = {
  name: 'dark-dubstep-dnb',
  targetBpm: 172,
  bpmRange: [164, 182],
  key: KEY,
  scale: SCALE,
  chordDegree: CHORD_DEGREE,
  // Extra kit, registered as a Strudel bank. `.bank("TR909")` needs the
  // `TR909_<voice>` ids in the local sample map; the renderer reads this list and
  // fetches just these voices, so a style that names no bank fetches nothing.
  banks: ['TR909'],

  section(kind, ctx) {
    const { barInSection, barsInSection, degree, seedIndex } = ctx;

    if (kind === 'intro') {
      return {
        drums: [`s("hh hh hh hh hh hh hh hh").bank("TR909").gain(${db(-18)}).lpf(1100).hpf(400)`],
        bass: [],
        chords: [atmos(db(-20))],
      };
    }

    if (kind === 'outro') {
      return {
        drums: [`s("${gridPattern([0, 4], { token: 'bd' })}").bank("TR909").gain(${db(-12)}).lpf(600)`],
        bass: [],
        chords: [atmos(db(-21))],
      };
    }

    if (kind === 'build') {
      const ramp = barsInSection <= 1 ? 1 : barInSection / (barsInSection - 1);
      const snares = euclid(3 + barInSection, 8, seedIndex % 4);
      return {
        drums: [
          `s("hh hh hh hh hh hh hh hh").bank("TR909").gain(${db(-18 + ramp * 4)})`,
          `s("${gridPattern(snares, { token: 'cp' })}").bank("TR909").gain(${db(-18 + ramp * 5)})`,
          barInSection >= barsInSection - 2 ? `s("~ ~ ~ ~ ~ ~ ~ oh").bank("TR909").gain(${db(-13)})` : '',
        ].filter(Boolean),
        bass: [
          `note("${degreeToNote(0, 1, SCALE, KEY)}").s("sawtooth").attack(0.005).release(0.5)` +
            `.lpf(${180 + ramp * 620}).shape(${0.3 + ramp * 0.25}).gain(${db(-16 + ramp * 4)})`,
        ],
        chords: [atmos(db(-21 + ramp * 6))],
      };
    }

    if (kind === 'relief') {
      // The break and the wobble drop out; a drone and sparse hats hold the mood.
      return {
        drums: [`s("${gridPattern(HATS, { token: 'hh' })}").bank("TR909").gain(${db(-13)}).hpf(6000)`],
        bass: [`note("${degreeToNote(0, 1, SCALE, KEY)}").s("sine").attack(0.02).release(0.6).gain(${db(-14)})`],
        chords: [atmos(db(-18))],
      };
    }

    // work and drop: half-time kick and clap, hats, the driven wobble, sub and
    // an echoed stab. The bass drive and the stab delay are the two fx that do
    // most of the work; their gains are set below the plain-vs-driven gain to
    // leave headroom for the RMS the fx add (measured with spike/p4-levels.mjs).
    const first = kind === 'drop';
    const bass = bassline(BASSLINES[degree % BASSLINES.length], { octave: 1, scale: SCALE, root: KEY });
    const sub = degreeToNote(0, 1, SCALE, KEY);
    return {
      drums: [
        `s("${gridPattern(KICK, { token: 'bd' })}").bank("TR909").gain(${first ? 0.71 : 0.63})`,
        `s("~ ~ ~ ~ cp ~ ~ ~").bank("TR909").gain(0.33)`,
        `s("${gridPattern(HATS, { token: 'hh' })}").bank("TR909").gain(0.17).hpf(7000)`,
      ],
      bass: [
        `note("${bass}").s("sawtooth").attack(0.005).sustain(0.3).release(0.22).lpf("${WOBBLE}").lpenv(4).shape(0.5).gain(${pumpGain(0.21, [0, 6])})`,
        `note("${sub}").s("sine").attack(0.01).release(0.5).gain(${pumpGain(0.27, [0, 6])})`,
      ],
      chords: [stab(PROGRESSION[degree % PROGRESSION.length], pumpGain(0.08, [0, 6])), atmos(db(-23))],
    };
  },
};

/** A short dark triad stab, echoed by a short dub delay. */
function stab(degree, gain) {
  const triad = chordNotes(degree, 3, SCALE, KEY);
  return (
    `note("[${triad.join(' ')}]").s("sawtooth").attack(0.01).release(0.35).lpf(700)` +
    `.delay(0.35).delaytime(0.375).delayfeedback(0.3).gain(${gain})`
  );
}

/** A long, quiet atmospheric triad for air between the hits. */
function atmos(gain) {
  const triad = chordNotes(0, 3, SCALE, KEY);
  return `note("[${triad.join(' ')}]").s("sawtooth").attack(1.5).release(3).lpf(520).gain(${gain})`;
}

export { PHRYGIAN };
