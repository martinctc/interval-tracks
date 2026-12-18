import {
  createBuffer,
  noiseBuffer,
  sweptSine,
  decayEnvelope,
  attackEnvelope,
  highpass,
  lowpass,
  softClip,
  applyGain,
  fade,
  toStereo,
  PROJECT_RATE,
  dbToGain,
  resample,
} from './dsp.mjs';
import { log } from '../util/logger.mjs';

/**
 * Locally synthesized drum pack (D8).
 *
 * Strudel has no built-in drum sounds — `bd`, `sd` and `hh` are not in its
 * sound map — so the kit is generated here and handed to the renderer as local
 * sample files. Two reasons this is the right default rather than a
 * placeholder:
 *
 *   1. No network at render time.
 *   2. Deterministic. Strudel's own `noise()` is unseeded, so noise-based voices
 *      differ between renders (verified in docs/p0-findings.md). Our pack comes
 *      from a seeded PRNG, so the same spec always produces the same audio.
 *
 * These will not match the character of the dirt-samples pack, which is the
 * documented trade-off and the reason `--drums dirt` is planned.
 *
 * Each entry is mono 44.1 kHz. Strudel will load them by name:
 *   samples({ bd: 'kick.wav', cp: 'clap.wav', hh: 'closed-hat.wav' }, baseUrl)
 */

export const DRUM_NAMES = {
  kick: 'bd',
  clap: 'cp',
  closedHat: 'hh',
  openHat: 'oh',
  rim: 'rim',
  perc: 'perc',
};

/**
 * A 909-flavoured kick: a fast pitch drop for body, plus a short high-frequency
 * click for attack. The click matters more than it sounds - it is what makes a
 * kick cut through a mix on small speakers.
 */
function kick({ seconds = 0.62, sampling_rate = PROJECT_RATE, seed = 1 } = {}) {
  const body = sweptSine({
    seconds,
    sampling_rate,
    startHz: 132,
    endHz: 44,
    sweepSec: 0.055,
    amp: 1,
  });
  const bodyEnv = decayEnvelope(seconds, 0.19, sampling_rate);
  for (let i = 0; i < body.audio.length; i++) body.audio[i] *= bodyEnv[i];

  // Click: a couple of cycles of the noise generator, high-passed.
  const clickLen = Math.round(0.006 * sampling_rate);
  const click = noiseBuffer({ seconds: 0.02, sampling_rate, seed, amplitude: 1 });
  highpass(click, 2500);
  const clickEnv = decayEnvelope(0.02, 0.0022, sampling_rate);
  for (let i = 0; i < Math.min(click.audio.length, clickLen * 2); i++) click.audio[i] *= clickEnv[i];
  applyGain(click, 0.5);

  const out = createBuffer({ seconds, sampling_rate, channels: 1 });
  for (let i = 0; i < out.audio.length; i++) {
    out.audio[i] = body.audio[i] ?? 0;
  }
  for (let i = 0; i < click.audio.length && i < out.audio.length; i++) out.audio[i] += click.audio[i];

  softClip(out, 1.6);
  fade(out, { outSec: 0.01 });
  return out;
}

/**
 * Clap: several fast noise bursts a few milliseconds apart is what separates a
 * clap from a snare - the ear reads the retriggering as a hand clap rather than
 * a single hit.
 */
function clap({ seconds = 0.34, sampling_rate = PROJECT_RATE, seed = 1 } = {}) {
  const out = createBuffer({ seconds, sampling_rate, channels: 1 });
  const burstGapSec = 0.011;
  const burstTimes = [0, burstGapSec, burstGapSec * 2, burstGapSec * 3];
  const gapFrames = Math.round(burstGapSec * sampling_rate);

  burstTimes.forEach((at, index) => {
    // Each burst gets its own noise draw so they are not correlated.
    const burst = noiseBuffer({ seconds: 0.05, sampling_rate, seed: seed + index * 97, amplitude: 1 });
    highpass(burst, 1100);
    lowpass(burst, 7200);
    const env = decayEnvelope(0.05, 0.006, sampling_rate);
    for (let i = 0; i < burst.audio.length; i++) burst.audio[i] *= env[i];
    const offset = Math.round(at * sampling_rate);
    const level = dbToGain(-index * 2);
    for (let i = 0; i < burst.audio.length && offset + i < out.audio.length; i++) {
      out.audio[offset + i] += burst.audio[i] * level;
    }
  });

  // The tail: a longer noise burst is what makes it read as a room clap.
  const tail = noiseBuffer({ seconds, sampling_rate, seed: seed + 991, amplitude: 1 });
  highpass(tail, 1200);
  lowpass(tail, 6400);
  const tailEnv = decayEnvelope(seconds, 0.055, sampling_rate);
  for (let i = 0; i < tail.audio.length; i++) tail.audio[i] *= tailEnv[i] * 0.55;
  for (let i = 0; i < out.audio.length; i++) out.audio[i] += tail.audio[i];

  fade(out, { outSec: 0.01 });
  return out;
}

/** Hats are filtered noise. The only difference between closed and open is decay. */
function hat({ seconds, cutoff, tau, seed, sampling_rate = PROJECT_RATE }) {
  const buf = noiseBuffer({ seconds, sampling_rate, seed, amplitude: 1 });
  highpass(buf, cutoff);
  const env = decayEnvelope(seconds, tau, sampling_rate);
  for (let i = 0; i < buf.audio.length; i++) buf.audio[i] *= env[i];
  // A gentle high shelf keeps the noise from sounding like plain hiss.
  highpass(buf, cutoff * 1.4);
  fade(buf, { outSec: Math.min(0.02, seconds / 3) });
  return buf;
}

/** A rimshot: two short damped tones, which is what gives it the "tick". */
function rim({ seconds = 0.12, sampling_rate = PROJECT_RATE } = {}) {
  const out = createBuffer({ seconds, sampling_rate, channels: 1 });
  const partials = [
    { freq: 1720, gain: 1, tau: 0.014 },
    { freq: 2460, gain: 0.5, tau: 0.01 },
    { freq: 430, gain: 0.35, tau: 0.02 },
  ];
  for (const p of partials) {
    const env = decayEnvelope(seconds, p.tau, sampling_rate);
    for (let i = 0; i < out.audio.length; i++) {
      out.audio[i] += p.gain * env[i] * Math.sin((2 * Math.PI * p.freq * i) / sampling_rate);
    }
  }
  const attack = attackEnvelope(seconds, 0.0008, sampling_rate);
  for (let i = 0; i < out.audio.length; i++) out.audio[i] *= attack[i];
  fade(out, { outSec: 0.01 });
  return out;
}

/** A tuned mid percussion hit, for offbeat texture. */
function perc({ seconds = 0.26, sampling_rate = PROJECT_RATE } = {}) {
  const out = sweptSine({
    seconds,
    sampling_rate,
    startHz: 420,
    endHz: 300,
    sweepSec: 0.02,
    amp: 1,
  });
  const env = decayEnvelope(seconds, 0.06, sampling_rate);
  for (let i = 0; i < out.audio.length; i++) out.audio[i] *= env[i];
  // A touch of noise on the front for snap.
  const snap = noiseBuffer({ seconds, sampling_rate, seed: 7, amplitude: 1 });
  highpass(snap, 4000);
  const snapEnv = decayEnvelope(seconds, 0.004, sampling_rate);
  for (let i = 0; i < out.audio.length; i++) out.audio[i] += snap.audio[i] * snapEnv[i] * 0.3;
  fade(out, { outSec: 0.01 });
  return out;
}

const BUILDERS = {
  kick: () => kick({ seed: 11 }),
  clap: () => clap({ seed: 23 }),
  closedHat: () => hat({ seconds: 0.075, cutoff: 7200, tau: 0.011, seed: 31 }),
  openHat: () => hat({ seconds: 0.42, cutoff: 6800, tau: 0.11, seed: 37 }),
  rim: () => rim(),
  perc: () => perc(),
};

/** Normalise each hit to a consistent peak, so gains in the style stay comparable. */
const PEAKS = {
  kick: 0.95,
  clap: 0.7,
  closedHat: 0.42,
  openHat: 0.4,
  rim: 0.5,
  perc: 0.55,
};

export function renderDrum(name, { sampling_rate = PROJECT_RATE, seed = 1 } = {}) {
  const build = BUILDERS[name];
  if (!build) {
    throw new Error(`unknown drum "${name}". Available: ${Object.keys(BUILDERS).join(', ')}`);
  }
  const buf = build();
  const peak = PEAKS[name] ?? 0.7;
  let max = 0;
  for (let i = 0; i < buf.audio.length; i++) max = Math.max(max, Math.abs(buf.audio[i]));
  if (max > 0) applyGain(buf, peak / max);
  return toStereo(buf.sampling_rate === sampling_rate ? buf : resample(buf, sampling_rate));
}

/** Render the whole pack. */
export function renderDrumSet({ sampling_rate = PROJECT_RATE, seed = 1 } = {}) {
  const set = {};
  for (const name of Object.keys(BUILDERS)) {
    set[name] = renderDrum(name, { sampling_rate, seed: seed + name.length });
  }
  return set;
}

/**
 * Load a drum kit by name.
 *
 * `dirt` is the tidalcycles kit (see dirt.mjs) and is the default once cached;
 * `synth` is the locally synthesized pack, which needs no network and is fully
 * deterministic. `auto` prefers dirt and falls back per voice, so a partial
 * download or a missing network still yields a usable kit.
 *
 * @returns {Promise<{ kit: object, source: string, fellBack: string[] }>}
 */
export async function loadDrumKit({
  source = 'auto',
  sampling_rate = PROJECT_RATE,
  seed = 1,
  allowNetwork = true,
} = {}) {
  if (source === 'synth') {
    return { kit: renderDrumSet({ sampling_rate, seed }), source: 'synth', fellBack: [] };
  }
  if (source !== 'dirt' && source !== 'auto') {
    throw new Error(`unknown drum source "${source}". Use dirt, synth, or auto`);
  }

  const dirt = await import('./dirt.mjs');
  const { kit, missing } = await dirt.loadDirtKit({ sampling_rate, allowNetwork });
  const fellBack = [...missing];

  if (source === 'dirt' && missing.length) {
    log.warn(`--drums dirt requested but ${missing.join(', ')} could not be loaded; mixed in their place`);
  }
  return { kit, source: 'dirt', fellBack };
}

/** Filenames written to the drum cache, mapped to the ids Strudel will use. */
export function drumFileMap() {
  return Object.fromEntries(
    Object.entries(DRUM_NAMES).map(([name, id]) => [id, `${kebab(name)}.wav`])
  );
}

const kebab = (s) => s.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();