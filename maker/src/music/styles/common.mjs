/**
 * Shared material for the genre styles.
 *
 * A style does not own the timeline. It answers one question per section of the
 * workout — "what should be playing?" — and generate.mjs decides where the
 * sections are and stitches the answers together. Keeping that split means a
 * style is a bag of patterns and the arrangement logic exists once.
 */

/**
 * Scales, as semitone offsets.
 *
 * Each genre uses a different scale *and* a different root - see the `key`,
 * `scale` and `chordDegree` fields on each style. Until those existed, all three
 * were hard-wired to A minor with a chord from `chordNotes(0, 4)`, so the "three
 * melodic bits" (the bass pitches a, d and f) and the chord stab were identical
 * in every genre. The drums and filters differed, but the tune did not, which is
 * why the three were confusable by ear.
 */
export const MINOR = [0, 2, 3, 5, 7, 8, 10];
/** Dorian - the mode house leans on: a major IV chord over a minor tonic. */
export const DORIAN = [0, 2, 3, 5, 7, 9, 10];
/** Phrygian - dark minor, for the breakbeat register. */
export const PHRYGIAN = [0, 1, 3, 5, 7, 8, 10];

const NOTE_NAMES = ['c', 'cs', 'd', 'ds', 'e', 'f', 'fs', 'g', 'gs', 'a', 'as', 'b'];

/**
 * Turn a scale degree into a note name.
 *
 * @param {number} degree  0-indexed; negative and >6 wrap
 * @param {number} octave  3 is the middle of the register we use
 * @param {number[]} scale semitone offsets
 * @param {number} root    semitone offset of the root
 */
export function degreeToNote(degree, octave = 3, scale = MINOR, root = 9) {
  const index = ((degree % scale.length) + scale.length) % scale.length;
  const octaveShift = Math.floor(degree / scale.length);
  const semitone = root + scale[index] + 12 * (octave + octaveShift);
  return `${NOTE_NAMES[((semitone % 12) + 12) % 12]}${Math.floor(semitone / 12)}`;
}

/**
 * A chord as three note names, stacked in thirds from `degree`.
 *
 * `root` is threaded through to degreeToNote so a style can play the same chord
 * shape in its own key. Without it the stab was forced into A minor for every
 * genre - the reason house and dnb carried techno's `<a4 c5 e5>`.
 */
export function chordNotes(degree, octave = 4, scale = MINOR, root = 9) {
  return [
    degreeToNote(degree, octave, scale, root),
    degreeToNote(degree + 2, octave, scale, root),
    degreeToNote(degree + 4, octave, scale, root),
  ];
}

/**
 * Expand a compact step string into note names.
 *
 * Mini-notation steps arrive as `0 ~ 0 ~ -3 ~ ...` where `~` is a rest and any
 * other token is a scale degree. This turns that into `note("c2 ~ eb2 ~ ...")`
 * source. Keeping it in JS rather than in Strudel means the generated code is
 * readable and the same notes can be previewed without rendering.
 */
export function bassline(steps, { octave = 2, scale = MINOR, root = 9, wrap = 7 } = {}) {
  const notes = steps.map((step) => {
    if (step === '~' || step === null || step === undefined) return '~';
    if (typeof step === 'string' && /^cs?\d$/.test(step)) return step;
    const degree = typeof step === 'number' ? step : Number(step);
    if (!Number.isFinite(degree)) return '~';
    // Keep the bassline inside a narrow range by folding degrees back down.
    const folded = ((degree % wrap) + wrap) % wrap;
    return degreeToNote(folded, octave, scale, root);
  });
  return notes.join(' ');
}

/** Cycle a list of step-arrays to fill exactly `bars` bars. */
export function fillBars(stepArrays, bars) {
  const out = [];
  for (let i = 0; i < bars; i++) out.push(stepArrays[i % stepArrays.length]);
  return out;
}

/**
 * Render a step grid as a mini-notation string.
 *
 * `token` is what appears on each hit. It must differ by use: `note("0 ~ 0")`
 * reads 0 as a scale degree, whereas `s("bd ~ bd")` reads it as a *sound name*,
 * and a bare "0" there refers to a sample that does not exist. Drum patterns
 * therefore pass their registered id, not a zero.
 *
 * **Step count is the cost driver, not hit count.** Every step produces a hap,
 * including a rest, so a 16-step pattern costs 16 haps whether it has four kicks
 * or sixteen. At ~83 haps/bar Strudel's offline renderer runs at roughly 0.1x
 * realtime; ~25 haps/bar renders about 3x faster. Keep grids at 4 or 8 steps
 * wherever 16th detail is not audible.
 */
export function gridPattern(hits, { steps = 8, token = '0' } = {}) {
  const cells = new Array(steps).fill('~');
  for (const hit of hits) cells[hit % steps] = token;
  return cells.join(' ');
}

/**
 * Mini-notation for a sampled percussion voice.
 *
 * @param {Set<number>|number[]} hits step indices within `steps`
 * @param {string} sound registered sample id, e.g. 'bd'
 */
export function hitsToSound(hits, sound, { steps = 8, extra = '' } = {}) {
  return `s("${gridPattern(hits, { token: sound, steps })}")${extra}`;
}

/** Step grids at the resolution each voice actually needs. */
export const KICK_4 = new Set([0, 1, 2, 3]); // 4 steps = one per beat
export const HATS_8TH = new Set([0, 2, 4, 6]); // 8 steps = every 8th note
export const HATS_16TH = new Set(Array.from({ length: 8 }, (_, i) => i));
export const HATS_OFFBEAT = new Set([2, 6]); // 8 steps, on the "and" of 2 and 4
export const SIXTEENTH_HATS = HATS_16TH;
/** Classic DnB two-step: beat 1 and the "and" of 3, on an 8-step grid. */
export const KICK_TWO_STEP = new Set([0, 5]);
/** Backbeat snare on beats 2 and 4. The old `{2}` hit only beat 2. */
export const SNARE = new Set([2, 6]);

/** Euclidean rhythm, Bjorklund. Used for hats and percussion movement. */
export function euclid(pulses, steps, rotation = 0) {
  if (pulses <= 0) return new Set();
  if (pulses >= steps) return new Set(Array.from({ length: steps }, (_, i) => i));
  const out = new Set();
  let bucket = 0;
  for (let i = 0; i < steps; i++) {
    bucket += pulses;
    if (bucket >= steps) {
      bucket -= steps;
      out.add((i + rotation) % steps);
    }
  }
  return out;
}


/**
 * Section kinds the generator can present to a style. `build` and `drop` are
 * refinements the generator introduces, not timeline segments: the last couple of
 * bars of a rest, and the first bar of work.
 */
export const SECTION_KINDS = ['intro', 'build', 'work', 'drop', 'relief', 'outro'];

/**
 * Decibels to the linear multiplier Strudel's `gain` actually expects.
 *
 * `gain()` takes a linear multiplier, so `gain(-20)` amplifies by 20x and clips
 * to full scale rather than attenuating - measured RMS 0.946 at peak 1.0, which
 * made every quiet section louder than the mix and pinned every slice's peak at
 * 1.0. The `db` suffix is not a way out: `gain(-20db)` fails to parse and
 * `gain("-20dB")` lands a factor of ten high. Converting here keeps the style
 * files readable in decibels and leaves no string parsing to Strudel.
 */
export function db(decibels) {
  return Number((10 ** (decibels / 20)).toFixed(4));
}

/**
 * A per-step gain pattern that dips on kick steps, for a classic pump feel.
 *
 * Strudel's `gain()` *replaces* the previous gain control, so the pump has to be
 * folded into the part's own gain value rather than chained as a second call.
 * This returns a mini-notation gain string: the base level on ordinary steps and
 * 20% of it on the kick steps. P0 found `duckorbit` unusable in the offline
 * renderer (it schedules a negative stop time); this is the measured fallback.
 */
export function pumpGain(base, kickSteps, steps = 8) {
  const low = Number((base * 0.2).toFixed(4));
  const cells = new Array(steps).fill(base);
  for (const step of kickSteps) cells[step % steps] = low;
  return `"[${cells.join(' ')}]"`;
}