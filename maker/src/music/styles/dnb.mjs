import { bassline, chordNotes, degreeToNote, euclid, KICK_TWO_STEP, SNARE, MINOR, db, pumpGain } from './common.mjs';

/**
 * Drum and bass's musical identity: F minor (F = semitone 5), tonic chord. A
 * different key from techno's A minor and house's D dorian, so the sub, the
 * reese-flavoured bassline and the stab are all in their own register.
 */
const KEY = 5; // f
const SCALE = MINOR;
const CHORD_DEGREE = 0;

/**
 * Drum and bass.
 *
 * Breakbeat, not a four-on-the-floor. The classic two-step puts the kick on
 * beat 1 and the "and" of 3, with the snare on beats 2 and 4. Ghost snares
 * decorate that skeleton; the snare carries the interval as much as the bells do.
 *
 * Note the interval alignment here: at 174 BPM a bar is 1.379 s, so work
 * intervals come out as odd bar counts (33 bars for 45 s). The midpoint then falls
 * on beat 3 rather than a bar line. That is correct and audible as a "half-time"
 * position within the faster breakbeat, which suits the genre.
 *
 * Grids stay at 8 steps; see the note in techno.mjs about hap cost.
 */

const BASSLINES = [
  [0, '~', '~', '~', 0, '~', '~', 5],
  [0, '~', 3, '~', 0, '~', 7, '~'],
  [0, '~', '~', 5, '~', '~', 3, '~'],
];

const HATS_8 = new Set(Array.from({ length: 8 }, (_, i) => i));

export const dnb = {
  name: 'dnb',
  targetBpm: 174,
  bpmRange: [165, 182],
  key: KEY,
  scale: SCALE,
  chordDegree: CHORD_DEGREE,

  section(kind, ctx) {
    const { barInSection, barsInSection, degree, seedIndex } = ctx;

    if (kind === 'intro') {
      return { drums: [`s("hh hh hh hh hh hh hh hh").gain(${db(-20)}).lpf(1200)`], bass: [], chords: [] };
    }

    if (kind === 'outro') {
      return { drums: [`s("bd ~ ~ bd ~ ~ ~ ~").gain(${db(-12)}).lpf(700)`], bass: [], chords: [] };
    }

    if (kind === 'build') {
      // Rolling snare fill that thickens toward the drop.
      const snares = euclid(2 + barInSection, 8, seedIndex % 4);
      return {
        drums: [
          `s("hh hh hh hh hh hh hh hh").gain(${db(-12)})`,
          `s("${snaresAsSound(snares)}").gain(${db(-8)})`,
          barInSection >= barsInSection - 2 ? `s("~ ~ ~ ~ ~ ~ ~ oh").gain(${db(-9)})` : '',
        ].filter(Boolean),
        bass: [`note("${degreeToNote(0, 1, SCALE, KEY)}").s("sawtooth").decay(0.6).lpf(420).gain(${db(-17)})`],
        chords: [],
      };
    }

    if (kind === 'relief') {
      // Breakbeat drops away but the hats keep the tempo.
      return {
        drums: [`s("hh hh hh hh hh hh hh hh").gain(${db(-7)})`, `s("${snaresAsSound(SNARE)}").gain(${db(-6)})`],
        bass: [`note("${degreeToNote(0, 1, SCALE, KEY)}").s("sine").decay(0.7).gain(${db(-18)})`],
        chords: [],
      };
    }

    const first = kind === 'drop';
    const bass = bassline(BASSLINES[degree % BASSLINES.length], { octave: 2, scale: SCALE, root: KEY });
    const stab = chordNotes(CHORD_DEGREE, 4, SCALE, KEY);
    // A rotating ghost-snare placement keeps successive bars from sounding identical.
    const ghosts = euclid(2 + (seedIndex % 3), 8, (seedIndex * 3) % 8);
    return {
      drums: [
        `s("${grid(KICK_TWO_STEP, 'bd')}").gain(${first ? 1 : 0.92})`,
        `s("${grid(SNARE, 'rim')}").gain(0.5)`,
        `s("${grid(ghosts, 'rim')}").gain(0.14)`,
        `s("${grid(HATS_8, 'hh')}").gain(0.26)`,
      ],
      bass: [
        `note("${bass}").s("sawtooth").attack(0.005).decay(0.14).sustain(0.25).release(0.08).lpf(360).resonance(4).gain(${pumpGain(0.55, [0, 5])})`,
        `note("${degreeToNote(0, 1, SCALE, KEY)}").s("sine").decay(0.4).gain(${pumpGain(0.32, [0, 5])})`,
      ],
      chords: [
        `note("[${stab.join(' ')}]").s("sawtooth").attack(0.005).decay(0.09).release(0.1).lpf(2800).lpenv(4).gain(${pumpGain(0.12, [0, 5])})`,
      ],
    };
  },
};

/** Render a hit set as an 8-step drum pattern using the registered sound id. */
function grid(hits, sound) {
  const cells = new Array(8).fill('~');
  for (const h of hits) cells[h % 8] = sound;
  return cells.join(' ');
}

function snaresAsSound(hits) {
  return grid(hits, 'rim');
}

export { MINOR };