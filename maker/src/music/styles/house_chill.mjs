import { bassline, chordNotes, degreeToNote, euclid, gridPattern, HATS_8TH, MINOR, db, pumpGain } from './common.mjs';

/**
 * House-chill's musical identity: G minor (G = semitone 7), a plain minor with
 * the tonic as the pad root. A key of its own - techno is A minor, house D
 * dorian, dnb F minor - so it cannot fall back into another genre's tune.
 */
const KEY = 7; // g
const SCALE = MINOR;
const CHORD_DEGREE = 0;

/**
 * House/chill.
 *
 * A mellow, rolling two-step breakbeat rather than a four-on-the-floor: the
 * kick lands on 1 and the "and" of 3, the clap answers on 2 and 4, and a warm
 * filtered pad carries the harmony. The low end is a soft sine sub, not a
 * driving offbeat bass - this is the genre you put on to stay under the bells,
 * not to compete with them.
 *
 * The name is house-chill, but the rhythm is really the chill end of the
 * breakbeat register; it was authored from a file that called itself "classic
 * drum & bass", and the classic two-step skeleton was kept.
 */

const BASSLINES = [
  [0, '~', '~', 0, '~', '~', 5, '~'],
  [0, '~', 3, '~', '~', 5, '~', '~'],
  [0, '~', '~', 5, '~', 3, '~', 7],
];

/** i, VI, iv, v - a mellow descending loop, one triad per rotation. */
const PROGRESSION = [0, 5, 3, 4];

/** Classic two-step kick: beat 1 and the "and" of 3. */
const KICK = [0, 5];
/** Backbeat clap on beats 2 and 4. */
const CLAP = [2, 6];

export const houseChill = {
  name: 'house-chill',
  targetBpm: 174,
  bpmRange: [166, 182],
  key: KEY,
  scale: SCALE,
  chordDegree: CHORD_DEGREE,

  section(kind, ctx) {
    const { barInSection, barsInSection, degree, seedIndex } = ctx;

    if (kind === 'intro') {
      // Filtered hats and a single pad swell, establishing the mood before a beat.
      return {
        drums: [`s("hh hh hh hh hh hh hh hh").gain(${db(-16)}).lpf(1500)`],
        bass: [],
        chords: [pad(0, db(-19))],
      };
    }

    if (kind === 'outro') {
      return {
        drums: [`s("${gridPattern(KICK, { token: 'bd' })}").gain(${db(-12)}).lpf(900)`],
        bass: [],
        chords: [pad(PROGRESSION[0], db(-20))],
      };
    }

    if (kind === 'build') {
      const ramp = barsInSection <= 1 ? 1 : barInSection / (barsInSection - 1);
      const snares = euclid(2 + barInSection, 8, seedIndex % 6);
      return {
        drums: [
          `s("hh hh hh hh hh hh hh hh").gain(${db(-14 + ramp * 5)})`,
          `s("${gridPattern(snares, { token: 'cp' })}").gain(${db(-14 + ramp * 6)})`,
          barInSection >= barsInSection - 2 ? `s("~ ~ ~ ~ ~ ~ ~ oh").gain(${db(-9)})` : '',
        ].filter(Boolean),
        bass: [`note("${degreeToNote(0, 1, SCALE, KEY)}").s("sine").decay(0.7).gain(${db(-19 + ramp * 5)})`],
        chords: [pad(PROGRESSION[0], db(-20 + ramp * 6))],
      };
    }

    if (kind === 'relief') {
      // The kick and sub step out; the pad and a light clap keep the tempo.
      return {
        drums: [
          `s("hh hh hh hh hh hh hh hh").gain(${db(-11)})`,
          `s("${gridPattern(CLAP, { token: 'cp' })}").gain(${db(-15)})`,
        ],
        bass: [],
        chords: [pad(PROGRESSION[degree % PROGRESSION.length], db(-17))],
      };
    }

    // work and drop: the full breakbeat, a soft sub and the pad.
    const first = kind === 'drop';
    const bass = bassline(BASSLINES[degree % BASSLINES.length], { octave: 1, scale: SCALE, root: KEY });
    const perc = euclid(3, 8, (seedIndex * 2) % 8);
    return {
      drums: [
        `s("${gridPattern(KICK, { token: 'bd' })}").gain(${first ? 0.95 : 0.88})`,
        `s("${gridPattern(CLAP, { token: 'cp' })}").gain(0.42)`,
        `s("${gridPattern(HATS_8TH, { token: 'hh' })}").gain(0.3).hpf(6500)`,
        `s("~ ~ ~ ~ ~ ~ ~ oh").gain(0.26)`,
        `s("${gridPattern(perc, { token: 'perc' })}").gain(${db(-21)})`,
      ],
      bass: [
        `note("${bass}").s("triangle").attack(0.01).decay(0.4).release(0.15).lpf(700).gain(${pumpGain(0.45, [0, 5])})`,
        `note("${degreeToNote(0, 1, SCALE, KEY)}").s("sine").decay(0.5).gain(${pumpGain(0.4, [0, 5])})`,
      ],
      chords: [pad(PROGRESSION[degree % PROGRESSION.length], db(-16))],
    };
  },
};

/** A warm sustained triad, voiced low so it sits under the bells. */
function pad(degree, gain) {
  const triad = chordNotes(degree, 3, SCALE, KEY);
  return `note("[${triad.join(' ')}]").s("supersaw").attack(0.6).release(2.4).lpf(950).gain(${gain})`;
}

export { MINOR };
