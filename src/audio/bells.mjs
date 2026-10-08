import {
  createBuffer,
  additiveBuffer,
  attackEnvelope,
  applyGain,
  bufferSeconds,
  normalise,
  fade,
  toStereo,
  PROJECT_RATE,
  dbToGain,
} from './dsp.mjs';

/**
 * Bell and ping cues.
 *
 * Four cues plus two chimes, and they have to be distinguishable *while moving*.
 * That is the whole design constraint: a listener at speed cannot read a
 * waveform, so timbre and register carry the meaning.
 *
 *   workStart        single, bright, 880 Hz   "go"
 *   workEnd          double, low, 440 Hz      "stop"
 *   intervalMidpoint double, high, 1320 Hz   "you are halfway through this one"
 *   countdown        single, short, 660 Hz   neutral tick
 *
 * The midpoint deliberately sits a fifth above the work-start bell and uses a
 * shorter, drier decay, so it reads as a different event rather than a repeat
 * (D4 - it is not a track-halfway announcement).
 *
 * Synthesis is additive with inharmonic partials and per-partial decay. Real
 * bells have partials at slightly inharmonic ratios that decay at different
 * rates, which is why they sound like metal rather than an organ.
 */

/**
 * Partial ratios for a struck bell. A real bell's ratios are
 * 0.5 (hum), 1.0 (prime), 1.2 (minor third), 1.5 (fifth), 2.0 (nominal), and
 * further inharmonic components above.
 */
const BELL_PARTIALS = [
  { ratio: 0.5, gain: 0.55, decayScale: 1.8 },
  { ratio: 1.0, gain: 1.0, decayScale: 1.0 },
  { ratio: 1.19, gain: 0.42, decayScale: 0.75 },
  { ratio: 1.56, gain: 0.28, decayScale: 0.55 },
  { ratio: 2.0, gain: 0.35, decayScale: 0.42 },
  { ratio: 2.51, gain: 0.16, decayScale: 0.3 },
  { ratio: 2.66, gain: 0.11, decayScale: 0.26 },
];

/** A short, dry ring - closer to a woodblock than a bell. */
const PING_PARTIALS = [
  { ratio: 1.0, gain: 1.0, decayScale: 1.0 },
  { ratio: 2.76, gain: 0.3, decayScale: 0.5 },
  { ratio: 5.4, gain: 0.12, decayScale: 0.3 },
];

/** A pure, plain beep for the countdown. No partials: it must not be mistaken for a boundary. */
const BEEP_PARTIALS = [{ ratio: 1.0, gain: 1.0, decayScale: 1.0 }];

/** Chimes frame the whole track; softer and lower so they do not read as cues. */
const CHIME_PARTIALS = [
  { ratio: 0.5, gain: 0.4, decayScale: 1.6 },
  { ratio: 1.0, gain: 0.8, decayScale: 1.0 },
  { ratio: 1.5, gain: 0.3, decayScale: 0.7 },
  { ratio: 2.0, gain: 0.2, decayScale: 0.5 },
];

function strike({ fundamental, tau, seconds, partials, attackSec = 0.002, sampling_rate = PROJECT_RATE }) {
  return additiveBuffer({
    seconds,
    sampling_rate,
    amplitude: 1,
    partials: partials.map((p) => ({
      freq: fundamental * p.ratio,
      gain: p.gain,
      tau: tau * p.decayScale,
    })),
  });
}

function applyAttack(buf, attackSec) {
  const env = attackEnvelope(bufferSeconds(buf), attackSec, buf.sampling_rate);
  for (let i = 0; i < buf.audio.length; i++) buf.audio[i] *= env[i];
  return buf;
}

/** Shared shape: strike, shape the attack, normalise, and widen for placement. */
function finish(buf, { peakLevel = 0.85, decayFadeSec = 0.01 } = {}) {
  applyAttack(buf, 0.002);
  // Trim the long exponential tail so the clip ends cleanly at zero. Without
  // this a bell rings into the next boundary cue.
  const frames = buf.audio.length;
  const fadeFrames = Math.min(frames, Math.round(decayFadeSec * buf.sampling_rate));
  for (let i = 0; i < fadeFrames; i++) {
    const at = frames - fadeFrames + i;
    buf.audio[at] *= 1 - i / fadeFrames;
  }
  normalise(buf, peakLevel);
  fade(buf, { inSec: 0.001, outSec: decayFadeSec });
  return toStereo(buf);
}

/**
 * The cue vocabulary. `hits` is how many strikes, and `gapSec` the space
 * between them - that is what makes "workEnd" a double and "workStart" a single.
 */
export const BELL_SPECS = {
  workStart: {
    fundamental: 880,
    tau: 0.42,
    seconds: 1.1,
    hits: 1,
    partials: BELL_PARTIALS,
    peak: 0.85,
  },
  workEnd: {
    fundamental: 440,
    tau: 0.5,
    seconds: 1.2,
    hits: 2,
    gapSec: 0.16,
    partials: BELL_PARTIALS,
    peak: 0.8,
  },
  intervalMidpoint: {
    fundamental: 1320,
    tau: 0.2,
    seconds: 0.62,
    hits: 2,
    gapSec: 0.1,
    partials: PING_PARTIALS,
    peak: 0.6,
  },
  countdown: {
    fundamental: 660,
    tau: 0.09,
    seconds: 0.16,
    hits: 1,
    partials: BEEP_PARTIALS,
    peak: 0.5,
    attackSec: 0.003,
  },
  introChime: {
    fundamental: 587.33,
    tau: 0.9,
    seconds: 1.8,
    hits: 1,
    partials: CHIME_PARTIALS,
    peak: 0.45,
  },
  outroChime: {
    fundamental: 440,
    tau: 1.1,
    seconds: 2.2,
    hits: 1,
    partials: CHIME_PARTIALS,
    peak: 0.42,
  },
};

/**
 * Countdown pitch per ordinal.
 *
 * Three ticks at one pitch are just a buzz; what makes a count legible is the
 * line climbing into the work bell. Ordinal 3 is lowest and ordinal 1 lands on
 * 880 Hz, which is exactly the work-start bell's fundamental - so the count
 * resolves rather than stopping.
 */
export const COUNTDOWN_FREQUENCIES = { 3: 660, 2: 770, 1: 880 };

/**
 * Render one cue.
 *
 * @param {string} name  a key of BELL_SPECS
 * @param {object} options
 * @param {number} [options.ordinal]  for `countdown`, 3/2/1. Picks the pitch that
 *   makes the three ticks read as a count rather than a buzz.
 * @returns {{ audio: Float32Array, sampling_rate: number, channels: number }}
 */
export function renderBell(name, { sampling_rate = PROJECT_RATE, ordinal = null } = {}) {
  const spec = BELL_SPECS[name];
  if (!spec) {
    throw new Error(
      `unknown bell "${name}". Available: ${Object.keys(BELL_SPECS).join(', ')}`
    );
  }

  const fundamental = name === 'countdown' && ordinal && COUNTDOWN_FREQUENCIES[ordinal]
    ? COUNTDOWN_FREQUENCIES[ordinal]
    : spec.fundamental;

  const hit = () =>
    strike({
      fundamental,
      tau: spec.tau,
      seconds: spec.seconds,
      partials: spec.partials,
      attackSec: spec.attackSec,
      sampling_rate,
    });

  // Strikes are *overlaid*, not concatenated: the second hit of a double lands
  // gapSec after the first and rings on top of it.
  // gapSec is absent on single-hit cues, and undefined * 0 is NaN, which would
  // produce a zero-length buffer.
  const gapSec = spec.gapSec ?? 0;
  const totalSeconds = spec.seconds + gapSec * (spec.hits - 1);
  const buf = createBuffer({ seconds: totalSeconds, sampling_rate, channels: 1 });

  for (let i = 0; i < spec.hits; i++) {
    const one = hit();
    // Later hits are quieter, as a hand-struck double would be.
    applyGain(one, dbToGain(-2.5 * i));
    const offset = Math.round(i * gapSec * sampling_rate);
    const limit = Math.min(one.audio.length, buf.audio.length - offset);
    for (let n = 0; n < limit; n++) buf.audio[offset + n] += one.audio[n];
  }

  return finish(buf, { peakLevel: spec.peak });
}

/**
 * Render every distinct cue once. Called once per render rather than per cue,
 * since a 12-round track wants the same 39 bells.
 */
export function renderBellSet({ sampling_rate = PROJECT_RATE } = {}) {
  const set = {};
  for (const name of Object.keys(BELL_SPECS)) set[name] = renderBell(name, { sampling_rate });
  return set;
}

/**
 * Human-readable vocabulary, surfaced in `--dry-run` and the README.
 */
export const BELL_VOCABULARY = {
  workStart: 'single bright bell - the interval begins',
  workEnd: 'double low bell - the interval is over, rest begins',
  intervalMidpoint: 'double high ping - you are halfway through this one',
  countdown: 'short neutral beep - lead-in tick',
  introChime: 'soft chime under the spoken intro',
  outroChime: 'soft chime under the spoken outro',
};