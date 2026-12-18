import { writeFile, readFile } from 'node:fs/promises';
import { createRandom } from '../util/random.mjs';

/**
 * Audio primitives.
 *
 * A buffer is `{ audio: Float32Array, sampling_rate: number, channels: number }`
 * with interleaved samples, matching transformers.js's RawAudio so TTS output
 * drops straight in. Two formats and one sample rate are in play:
 *
 *   44.1 kHz  16-bit int   Strudel's offline renderer
 *   24 kHz    32-bit float Kokoro
 *
 * so the resampler is a hard requirement, not an optimisation (docs/p0-findings.md).
 *
 * Mixing happens here in JS rather than in ffmpeg. The reason is ducking: the
 * rule that only *voice* ducks the music (AGENTS.md) is enforced by constructing
 * the envelope from voice clips alone, which is impossible to get wrong from an
 * audio bus where bells and speech are already summed.
 */

export const PROJECT_RATE = 44100;
export const DEFAULT_CHANNELS = 2;

export function createBuffer({ seconds = 1, sampling_rate = PROJECT_RATE, channels = DEFAULT_CHANNELS }) {
  const frames = Math.max(1, Math.round(seconds * sampling_rate));
  return { audio: new Float32Array(frames * channels), sampling_rate, channels };
}

export function bufferFrames(buf) {
  return buf.audio.length / buf.channels;
}

export function bufferSeconds(buf) {
  return bufferFrames(buf) / buf.sampling_rate;
}

/** Slice out a time range as a new buffer. */
export function slice(buf, startSec, endSec) {
  const start = Math.max(0, Math.round(startSec * buf.sampling_rate));
  const end = Math.min(bufferFrames(buf), Math.round(endSec * buf.sampling_rate));
  const frames = Math.max(0, end - start);
  const out = createBuffer({ seconds: 0, sampling_rate: buf.sampling_rate, channels: buf.channels });
  out.audio = new Float32Array(frames * buf.channels);
  out.audio.set(buf.audio.subarray(start * buf.channels, end * buf.channels));
  return out;
}

export function toMono(buf) {
  if (buf.channels === 1) return { ...buf, audio: Float32Array.from(buf.audio) };
  const frames = bufferFrames(buf);
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < buf.channels; c++) sum += buf.audio[i * buf.channels + c];
    out[i] = sum / buf.channels;
  }
  return { audio: out, sampling_rate: buf.sampling_rate, channels: 1 };
}

/** Stereo duplicate, so a mono clip can be placed into a stereo bed. */
export function toStereo(buf) {
  if (buf.channels === 2) return { ...buf, audio: Float32Array.from(buf.audio) };
  const frames = bufferFrames(buf);
  const out = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    out[i * 2] = buf.audio[i];
    out[i * 2 + 1] = buf.audio[i];
  }
  return { audio: out, sampling_rate: buf.sampling_rate, channels: 2 };
}

export function withChannels(buf, channels) {
  if (buf.channels === channels) return buf;
  return channels === 1 ? toMono(buf) : toStereo(buf);
}

/**
 * Resample by cubic Hermite interpolation.
 *
 * Deliberately not a windowed sinc: these are speech and bell cues whose highest
 * content is a few kHz, and the ratios involved (24k to 44.1k, 22.05k to
 * 44.1k) are the simple 2x and 11:7 cases. Linear interpolation audibly dulls
 * consonants; cubic does not, and it is a few lines.
 */
export function resample(buf, targetRate) {
  if (targetRate === buf.sampling_rate) return buf;
  const inFrames = bufferFrames(buf);
  const outFrames = Math.max(1, Math.round((inFrames * targetRate) / buf.sampling_rate));
  const ratio = buf.sampling_rate / targetRate;
  const out = createBuffer({ seconds: 0, sampling_rate: targetRate, channels: buf.channels });
  out.audio = new Float32Array(outFrames * buf.channels);
  const last = inFrames - 1;

  for (let i = 0; i < outFrames; i++) {
    const src = i * ratio;
    const i1 = Math.min(last, Math.floor(src));
    const t = src - i1;
    const i0 = Math.max(0, i1 - 1);
    const i2 = Math.min(last, i1 + 1);
    const i3 = Math.min(last, i1 + 2);
    for (let c = 0; c < buf.channels; c++) {
      const p0 = buf.audio[i0 * buf.channels + c];
      const p1 = buf.audio[i1 * buf.channels + c];
      const p2 = buf.audio[i2 * buf.channels + c];
      const p3 = buf.audio[i3 * buf.channels + c];
      // Catmull-Rom basis. Named k0..k3 rather than a/b/c so the coefficients do
      // not shadow the channel index `c`.
      const k0 = -0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3;
      const k1 = p0 - 2.5 * p1 + 2 * p2 - 0.5 * p3;
      const k2 = -0.5 * p0 + 0.5 * p2;
      out.audio[i * buf.channels + c] = k0 * t * t * t + k1 * t * t + k2 * t + p1;
    }
  }
  return out;
}

export function applyGain(buf, linear) {
  for (let i = 0; i < buf.audio.length; i++) buf.audio[i] *= linear;
  return buf;
}

export const dbToGain = (db) => 10 ** (db / 20);
export const gainToDb = (gain) => 20 * Math.log10(Math.max(gain, 1e-12));

/**
 * Soft clip, for adding weight to a kick without the digital crack of hard
 * clipping. Output is clamped to unity: normalising by tanh(drive) alone
 * overshoots for inputs well beyond full scale, which would quietly amplify
 * transients into clipping.
 */
export function softClip(buf, drive = 1) {
  const ceiling = Math.tanh(drive);
  for (let i = 0; i < buf.audio.length; i++) {
    const v = Math.tanh(buf.audio[i] * drive) / ceiling;
    buf.audio[i] = Math.max(-1, Math.min(1, v));
  }
  return buf;
}

/**
 * Gentle bus glue: a feed-forward compressor over the whole mix.
 *
 * Below-threshold samples pass through untouched. Above it, gain is reduced
 * according to `ratio`, with an envelope follower for attack/release. This is
 * deliberately not a limiter - `loudnorm` already clips the true peak at -1.5
 * dBTP - and it never raises gain, so quiet passages keep their noise floor.
 */
export function busCompress(
  buf,
  { thresholdDb = -8, ratio = 2.5, attackSec = 0.005, releaseSec = 0.15 } = {},
) {
  const threshold = dbToGain(thresholdDb);
  const attack = 1 - Math.exp(-1 / (Math.max(1e-4, attackSec) * buf.sampling_rate));
  const release = 1 - Math.exp(-1 / (Math.max(1e-4, releaseSec) * buf.sampling_rate));
  const reduction = 1 - 1 / Math.max(1, ratio);
  for (let c = 0; c < buf.channels; c++) {
    let env = 0;
    for (let i = c; i < buf.audio.length; i += buf.channels) {
      const x = Math.abs(buf.audio[i]);
      env += (x > env ? attack : release) * (x - env);
      const over = Math.max(0, env - threshold);
      const wanted = env - over * reduction;
      const gain = env > 1e-8 ? Math.min(1, wanted / env) : 1;
      buf.audio[i] *= gain;
    }
  }
  return buf;
}

export function peak(buf) {
  let max = 0;
  for (let i = 0; i < buf.audio.length; i++) {
    const v = Math.abs(buf.audio[i]);
    if (v > max) max = v;
  }
  return max;
}

export function rms(buf) {
  if (buf.audio.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < buf.audio.length; i++) sum += buf.audio[i] * buf.audio[i];
  return Math.sqrt(sum / buf.audio.length);
}

/**
 * Scale so the loudest sample lands exactly on `targetPeak`, in either direction.
 *
 * Pass `{ allowRampUp: false }` to only ever attenuate, which is what you want
 * before a loudness-normalising encode - letting the encoder do the raising
 * avoids amplifying the noise floor here.
 */
export function normalise(buf, targetPeak = 0.99, { allowRampUp = true } = {}) {
  const p = peak(buf);
  if (p === 0) return buf;
  const wanted = targetPeak / p;
  if (!allowRampUp && wanted > 1) return buf;
  return applyGain(buf, wanted);
}

export function normaliseToRms(buf, targetRms) {
  const r = rms(buf);
  if (r === 0) return buf;
  return applyGain(buf, targetRms / r);
}

/**
 * Linear fades, in seconds, applied in place.
 *
 * The endpoints reach exactly 0 and 1: a fade that stops one step short leaves a
 * DC step at the clip boundary, which is a click.
 */
export function fade(buf, { inSec = 0, outSec = 0 } = {}) {
  const frames = bufferFrames(buf);
  const inFrames = Math.min(frames, Math.round(inSec * buf.sampling_rate));
  const outFrames = Math.min(frames, Math.round(outSec * buf.sampling_rate));
  const span = (n) => (n > 1 ? n - 1 : 1);
  for (let i = 0; i < inFrames; i++) {
    const g = i / span(inFrames);
    for (let c = 0; c < buf.channels; c++) buf.audio[i * buf.channels + c] *= g;
  }
  for (let i = 0; i < outFrames; i++) {
    const at = frames - outFrames + i;
    const g = 1 - i / span(outFrames);
    for (let c = 0; c < buf.channels; c++) buf.audio[at * buf.channels + c] *= g;
  }
  return buf;
}

/**
 * Sum `source` into `target` at `atSec`, clipping rather than extending.
 * Overlapping cues therefore mix additively, which is what a bell landing on top
 * of a note should do.
 */
export function mixInto(target, source, { atSec = 0, gainDb = 0 } = {}) {
  const gain = dbToGain(gainDb);
  const offset = Math.round(atSec * target.sampling_rate);
  const frames = bufferFrames(source);
  const targetFrames = bufferFrames(target);
  const sourceChannels = source.channels;
  const targetChannels = target.channels;

  for (let i = 0; i < frames; i++) {
    const at = offset + i;
    if (at < 0 || at >= targetFrames) continue;
    for (let c = 0; c < targetChannels; c++) {
      // Mono sources feed both channels; stereo stay put.
      const srcChannel = sourceChannels === 1 ? 0 : c;
      target.audio[at * targetChannels + c] += source.audio[i * sourceChannels + srcChannel] * gain;
    }
  }
  return target;
}

export function concat(buffers) {
  const first = buffers[0];
  const totalFrames = buffers.reduce((sum, b) => sum + bufferFrames(b), 0);
  const out = createBuffer({ seconds: 0, sampling_rate: first.sampling_rate, channels: first.channels });
  out.audio = new Float32Array(totalFrames * first.channels);
  let at = 0;
  for (const b of buffers) {
    const frames = bufferFrames(b);
    // Concatenation only makes sense at one rate.
    if (b.sampling_rate !== out.sampling_rate || b.channels !== out.channels) {
      throw new Error('concat requires uniform sample rate and channel count');
    }
    out.audio.set(b.audio, at * out.channels);
    at += frames;
  }
  return out;
}

/**
 * White noise from the seeded PRNG.
 *
 * Never Math.random(): determinism is a project invariant, and a drum pack built
 * from unseeded noise would differ on every render.
 */
export function noiseBuffer({ seconds, sampling_rate = PROJECT_RATE, channels = 1, seed = 1, amplitude = 1 }) {
  const buf = createBuffer({ seconds, sampling_rate, channels });
  const random = createRandom(seed);
  for (let i = 0; i < buf.audio.length; i++) buf.audio[i] = (random.next() * 2 - 1) * amplitude;
  return buf;
}

/**
 * Exponential percussive decay envelope, 1 at the start falling to ~0.
 * `tau` is the time constant in seconds; the buffer is zeroed where it decays
 * below -80 dB so the tail is not wasted on silence.
 */
export function decayEnvelope(seconds, tau, sampling_rate = PROJECT_RATE) {
  const frames = Math.round(seconds * sampling_rate);
  const env = new Float32Array(frames);
  const cutoff = Math.min(frames, Math.round(5 * tau * sampling_rate));
  for (let i = 0; i < frames; i++) {
    env[i] = i < cutoff ? Math.exp(-i / (tau * sampling_rate)) : 0;
  }
  return env;
}

/** Short raised-cosine attack, so a bell does not click on its first sample. */
export function attackEnvelope(seconds, attackSec, sampling_rate = PROJECT_RATE) {
  const frames = Math.round(seconds * sampling_rate);
  const env = new Float32Array(frames);
  const attackFrames = Math.max(1, Math.round(attackSec * sampling_rate));
  for (let i = 0; i < frames; i++) {
    env[i] = i >= attackFrames ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * i) / attackFrames);
  }
  return env;
}

/** Additive oscillator bank with per-partial decay. */
export function additiveBuffer({ seconds, sampling_rate, partials, amplitude = 1 }) {
  const buf = createBuffer({ seconds, sampling_rate, channels: 1 });
  for (const partial of partials) {
    const { freq, gain = 1, tau, phase = 0 } = partial;
    const env = decayEnvelope(seconds, tau, sampling_rate);
    const w = 2 * Math.PI * freq;
    for (let i = 0; i < env.length; i++) {
      buf.audio[i] += gain * env[i] * Math.sin(w * i / sampling_rate + phase);
    }
  }
  return applyGain(buf, amplitude);
}

/**
 * One-pole high-pass. Adequate for shaping hat and clap noise, where a biquad
 * would add cost without a meaningful difference.
 */
export function highpass(buf, cutoffHz) {
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / buf.sampling_rate;
  const alpha = rc / (rc + dt);
  for (let c = 0; c < buf.channels; c++) {
    let prevIn = buf.audio[c] ?? 0;
    let prevOut = 0;
    for (let i = c; i < buf.audio.length; i += buf.channels) {
      const x = buf.audio[i];
      prevOut = alpha * (prevOut + x - prevIn);
      prevIn = x;
      buf.audio[i] = prevOut;
    }
  }
  return buf;
}

/** One-pole low-pass. */
export function lowpass(buf, cutoffHz) {
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / buf.sampling_rate;
  const alpha = dt / (rc + dt);
  for (let c = 0; c < buf.channels; c++) {
    let prev = buf.audio[c] ?? 0;
    for (let i = c; i < buf.audio.length; i += buf.channels) {
      prev += alpha * (buf.audio[i] - prev);
      buf.audio[i] = prev;
    }
  }
  return buf;
}

/**
 * A swept sine, used for the kick's pitch drop. Frequency glides exponentially
 * from `startHz` to `endHz` over `sweepSec`; the phase is accumulated rather than
 * computed from instantaneous frequency so the sweep stays continuous.
 */
export function sweptSine({ seconds, sampling_rate, startHz, endHz, sweepSec, amp = 1 }) {
  const frames = Math.round(seconds * sampling_rate);
  const audio = new Float32Array(frames);
  let phase = 0;
  const sweepFrames = Math.max(1, Math.round(sweepSec * sampling_rate));
  for (let i = 0; i < frames; i++) {
    const t = Math.min(1, i / sweepFrames);
    const freq = startHz * (endHz / startHz) ** t;
    phase += (2 * Math.PI * freq) / sampling_rate;
    audio[i] = Math.sin(phase) * amp;
  }
  return { audio, sampling_rate, channels: 1 };
}

// ---- WAV codec -----------------------------------------------------------
// Handles both formats in play: 16-bit int PCM (Strudel) and 32-bit IEEE float
// (Kokoro). Writes 16-bit int by default for the encoder handoff.

export function encodeWav(buf, { float32 = false } = {}) {
  const channels = buf.channels ?? 1;
  const { sampling_rate } = buf;
  const bytesPerSample = float32 ? 4 : 2;
  const dataSize = buf.audio.length * bytesPerSample;
  const out = Buffer.alloc(44 + dataSize);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + dataSize, 4);
  out.write('WAVE', 8);
  out.write('fmt ', 12);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(float32 ? 3 : 1, 20);
  out.writeUInt16LE(channels, 22);
  out.writeUInt32LE(sampling_rate, 24);
  out.writeUInt32LE(sampling_rate * channels * bytesPerSample, 28);
  out.writeUInt16LE(channels * bytesPerSample, 32);
  out.writeUInt16LE(bytesPerSample * 8, 34);
  out.write('data', 36);
  out.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < buf.audio.length; i++) {
    if (float32) {
      out.writeFloatLE(buf.audio[i], 44 + i * bytesPerSample);
    } else {
      const clamped = Math.max(-1, Math.min(1, buf.audio[i]));
      out.writeInt16LE(Math.round(clamped * 32767), 44 + i * bytesPerSample);
    }
  }
  return out;
}

/** Read a WAV, walking the chunk list rather than assuming a 44-byte header. */
export function decodeWav(buffer) {
  if (buffer.toString('ascii', 0, 4) !== 'RIFF') throw new Error('not a RIFF file');
  const channels = buffer.readUInt16LE(22);
  const sampling_rate = buffer.readUInt32LE(24);
  const bits = buffer.readUInt16LE(34);
  const format = buffer.readUInt16LE(20);

  let offset = 12;
  let dataOffset = null;
  let dataSize = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(size, buffer.length - dataOffset);
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (dataOffset === null) throw new Error('WAV file has no data chunk');

  const bytesPerSample = bits / 8;
  const count = Math.floor(dataSize / bytesPerSample);
  const audio = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const at = dataOffset + i * bytesPerSample;
    if (format === 3 && bits === 32) audio[i] = buffer.readFloatLE(at);
    else if (format === 3 && bits === 64) audio[i] = buffer.readDoubleLE(at);
    else if (format === 1 && bits === 16) audio[i] = buffer.readInt16LE(at) / 32768;
    else throw new Error(`unsupported WAV: format ${format}, ${bits} bit`);
  }
  return { audio, sampling_rate, channels };
}

export async function writeWavFile(file, buf, options) {
  await writeFile(file, encodeWav(buf, options));
  return file;
}

export async function readWavFile(file) {
  return decodeWav(await readFile(file));
}

/** Bring any buffer to the project's rate and channel count for mixing. */
export function conform(buf, { sampling_rate = PROJECT_RATE, channels = DEFAULT_CHANNELS } = {}) {
  return withChannels(resample(buf, sampling_rate), channels);
}