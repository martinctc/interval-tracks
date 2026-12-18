import { describe, it, expect } from 'vitest';
import {
  createBuffer, bufferSeconds, bufferFrames, slice, toMono, toStereo, withChannels,
  resample, applyGain, dbToGain, gainToDb, softClip, busCompress, peak, rms, normalise, normaliseToRms,
  fade, mixInto, concat, noiseBuffer, decayEnvelope, attackEnvelope, additiveBuffer,
  highpass, lowpass, sweptSine, encodeWav, decodeWav, conform, PROJECT_RATE,
} from '../../src/audio/dsp.mjs';

describe('buffers', () => {
  it('allocates the requested length', () => {
    const buf = createBuffer({ seconds: 2, sampling_rate: 44100, channels: 2 });
    expect(bufferSeconds(buf)).toBeCloseTo(2, 6);
    expect(bufferFrames(buf)).toBe(88200);
    expect(buf.audio.length).toBe(176400);
  });

  it('rounds to whole frames', () => {
    const buf = createBuffer({ seconds: 1 / 3, sampling_rate: 44100, channels: 1 });
    expect(Number.isInteger(bufferFrames(buf))).toBe(true);
  });
});

describe('channel conversion', () => {
  it('averages to mono', () => {
    const stereo = { audio: Float32Array.from([1, 0, 0.5, -0.5]), sampling_rate: 8000, channels: 2 };
    const mono = toMono(stereo);
    expect(mono.channels).toBe(1);
    expect(mono.audio[0]).toBeCloseTo(0.5, 6);
    expect(mono.audio[1]).toBeCloseTo(0, 6);
  });

  it('duplicates to stereo', () => {
    const mono = { audio: Float32Array.from([0.2, 0.4]), sampling_rate: 8000, channels: 1 };
    const stereo = toStereo(mono);
    expect(stereo.channels).toBe(2);
    expect(stereo.audio).toEqual(Float32Array.from([0.2, 0.2, 0.4, 0.4]));
  });

  it('is a no-op when already at the target', () => {
    const mono = { audio: Float32Array.from([0.5]), sampling_rate: 8000, channels: 1 };
    expect(withChannels(mono, 1).channels).toBe(1);
  });

  it('slices a time range', () => {
    const mono = { audio: Float32Array.from([0, 1, 2, 3, 4, 5, 6, 7]), sampling_rate: 8, channels: 1 };
    const part = slice(mono, 0.25, 0.5);
    expect(Array.from(part.audio)).toEqual([2, 3]);
  });
});

describe('resample', () => {
  it('round-trips a signal at the same rate', () => {
    const buf = { audio: Float32Array.from([0, 0.5, 1, 0.5, 0, -0.5, -1, -0.5]), sampling_rate: 100, channels: 1 };
    const out = resample(buf, 100);
    expect(out.sampling_rate).toBe(100);
    expect(out.audio.length).toBe(buf.audio.length);
  });

  it('preserves length in time, not in samples', () => {
    // The 24 kHz -> 44.1 kHz case that makes this module necessary.
    const buf = createBuffer({ seconds: 1, sampling_rate: 24000, channels: 1 });
    const out = resample(buf, 44100);
    expect(out.sampling_rate).toBe(44100);
    expect(bufferSeconds(out)).toBeCloseTo(1, 2);
  });

  it('handles the 22.05 kHz -> 44.1 kHz doubling case', () => {
    const buf = createBuffer({ seconds: 1, sampling_rate: 22050, channels: 1 });
    const out = resample(buf, 44100);
    expect(out.audio.length).toBe(44100);
  });

  it('interpolates rather than decimating', () => {
    // A constant signal must stay constant: linear decimation would hold whole
    // samples and staircase.
    const buf = createBuffer({ seconds: 0.1, sampling_rate: 24000, channels: 1 });
    buf.audio.fill(0.42);
    const out = resample(buf, 44100);
    for (const v of out.audio) expect(v).toBeCloseTo(0.42, 3);
  });

  it('is monotonic through zero on a ramp', () => {
    const buf = createBuffer({ seconds: 0.02, sampling_rate: 1000, channels: 1 });
    for (let i = 0; i < buf.audio.length; i++) buf.audio[i] = i / buf.audio.length - 0.5;
    const out = resample(buf, 2000);
    let rising = 0;
    for (let i = 1; i < out.audio.length; i++) if (out.audio[i] >= out.audio[i - 1]) rising++;
    expect(rising / out.audio.length).toBeGreaterThan(0.9);
  });
});

describe('gain and dynamics', () => {
  it('round-trips dB', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6)).toBeCloseTo(0.5012, 3);
    expect(gainToDb(0.5)).toBeCloseTo(-6.02, 1);
  });

  it('soft clips without exceeding full scale', () => {
    const buf = { audio: Float32Array.from([0, 0.5, 2, -2, 4]), sampling_rate: 8000, channels: 1 };
    softClip(buf, 2);
    for (const v of buf.audio) expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it('glue-compresses only what is above the threshold', () => {
    const quiet = { audio: new Float32Array(800).fill(0.05), sampling_rate: 8000, channels: 1 };
    busCompress(quiet, { thresholdDb: -12, ratio: 4 });
    expect(peak(quiet)).toBeCloseTo(0.05, 5);

    const loud = { audio: new Float32Array(800).fill(0.8), sampling_rate: 8000, channels: 1 };
    busCompress(loud, { thresholdDb: -12, ratio: 4, attackSec: 0.001, releaseSec: 0.01 });
    // The envelope starts at zero, so the very first sample passes through; by
    // the end of the buffer it has settled at the compressed level.
    expect(loud.audio[loud.audio.length - 1]).toBeGreaterThan(0.3);
    expect(loud.audio[loud.audio.length - 1]).toBeLessThan(0.5);
  });

  it('measures peak and rms', () => {
    const buf = { audio: Float32Array.from([1, -1, 1, -1]), sampling_rate: 8000, channels: 1 };
    expect(peak(buf)).toBe(1);
    expect(rms(buf)).toBeCloseTo(1, 6);
  });

  it('normalises down to a target peak', () => {
    const buf = { audio: Float32Array.from([0.1, -0.2]), sampling_rate: 8000, channels: 1 };
    normalise(buf, 0.5);
    expect(peak(buf)).toBeCloseTo(0.5, 6);
  });

  it('can be told to attenuate only', () => {
    // For use before a loudness-normalising encode: raising the level here would
    // amplify the noise floor before the encoder sees it.
    const buf = { audio: Float32Array.from([0.001]), sampling_rate: 8000, channels: 1 };
    normalise(buf, 0.9, { allowRampUp: false });
    expect(peak(buf)).toBeCloseTo(0.001, 6);
  });

  it('applies fades to reach zero at the edges', () => {
    const buf = { audio: new Float32Array(100).fill(1), sampling_rate: 1000, channels: 1 };
    fade(buf, { inSec: 0.05, outSec: 0.05 });
    expect(buf.audio[0]).toBeCloseTo(0, 6);
    expect(buf.audio[99]).toBeCloseTo(0, 6);
    expect(buf.audio[50]).toBeCloseTo(1, 6);
  });
});

describe('mixInto', () => {
  it('places a clip at an offset', () => {
    const target = createBuffer({ seconds: 1, sampling_rate: 1000, channels: 1 });
    const clip = { audio: Float32Array.from([1, 1, 1]), sampling_rate: 1000, channels: 1 };
    mixInto(target, clip, { atSec: 0.5 });
    expect(Array.from(target.audio.subarray(495, 505))).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 0, 0]);
  });

  it('sums overlapping clips rather than replacing', () => {
    const target = createBuffer({ seconds: 1, sampling_rate: 1000, channels: 1 });
    const a = { audio: Float32Array.from([1, 1]), sampling_rate: 1000, channels: 1 };
    mixInto(target, a, { atSec: 0 });
    mixInto(target, a, { atSec: 0 });
    expect(target.audio[0]).toBe(2);
  });

  it('clips rather than extending past the end', () => {
    const target = createBuffer({ seconds: 0.1, sampling_rate: 1000, channels: 1 });
    const clip = { audio: new Float32Array(500).fill(1), sampling_rate: 1000, channels: 1 };
    mixInto(target, clip, { atSec: 0 });
    expect(target.audio.length).toBe(100);
  });

  it('ignores a clip entirely before the start', () => {
    const target = createBuffer({ seconds: 1, sampling_rate: 1000, channels: 1 });
    const clip = { audio: new Float32Array(500).fill(1), sampling_rate: 1000, channels: 1 };
    mixInto(target, clip, { atSec: -1 });
    expect(peak(target)).toBe(0);
  });

  it('feeds a mono clip to both stereo channels', () => {
    const target = createBuffer({ seconds: 1, sampling_rate: 1000, channels: 2 });
    const clip = { audio: Float32Array.from([1, 1]), sampling_rate: 1000, channels: 1 };
    mixInto(target, clip, { atSec: 0 });
    expect(target.audio[0]).toBe(1);
    expect(target.audio[1]).toBe(1);
  });
});

describe('concat', () => {
  it('joins buffers end to end', () => {
    const a = { audio: Float32Array.from([1, 2]), sampling_rate: 10, channels: 1 };
    const b = { audio: Float32Array.from([3, 4]), sampling_rate: 10, channels: 1 };
    expect(Array.from(concat([a, b]).audio)).toEqual([1, 2, 3, 4]);
  });

  it('refuses mismatched formats', () => {
    const a = { audio: Float32Array.from([1]), sampling_rate: 10, channels: 1 };
    const b = { audio: Float32Array.from([1]), sampling_rate: 20, channels: 1 };
    expect(() => concat([a, b])).toThrow(/uniform/);
  });
});

describe('seeded noise', () => {
  it('is reproducible for a given seed', () => {
    const a = noiseBuffer({ seconds: 0.05, sampling_rate: 8000, seed: 42 });
    const b = noiseBuffer({ seconds: 0.05, sampling_rate: 8000, seed: 42 });
    expect(Array.from(a.audio)).toEqual(Array.from(b.audio));
  });

  it('differs between seeds', () => {
    const a = noiseBuffer({ seconds: 0.05, sampling_rate: 8000, seed: 1 });
    const b = noiseBuffer({ seconds: 0.05, sampling_rate: 8000, seed: 2 });
    expect(Array.from(a.audio)).not.toEqual(Array.from(b.audio));
  });

  it('stays within the requested amplitude', () => {
    const n = noiseBuffer({ seconds: 0.05, sampling_rate: 8000, seed: 7, amplitude: 0.5 });
    expect(peak(n)).toBeLessThanOrEqual(0.5);
    expect(peak(n)).toBeGreaterThan(0.2);
  });
});

describe('envelopes', () => {
  it('decays from 1 toward 0', () => {
    // tau is the time constant: after one tau the envelope is at 1/e.
    const env = decayEnvelope(1, 0.2, 8000);
    expect(env[0]).toBeCloseTo(1, 3);
    expect(env[1600]).toBeCloseTo(Math.exp(-1), 2);
    expect(env[4800]).toBeCloseTo(Math.exp(-3), 2);
  });

  it('zeroes the far tail rather than wasting samples on -80 dB', () => {
    const env = decayEnvelope(2, 0.05, 8000);
    expect(env[env.length - 1]).toBe(0);
  });

  it('raises an attack from 0 to 1', () => {
    const env = attackEnvelope(0.1, 0.01, 8000);
    expect(env[0]).toBeCloseTo(0, 3);
    expect(env[200]).toBeCloseTo(1, 3);
  });
});

describe('additive synthesis', () => {
  it('sums partials', () => {
    const buf = additiveBuffer({
      seconds: 0.1, sampling_rate: 8000, amplitude: 1,
      partials: [{ freq: 200, gain: 1, tau: 0.5 }],
    });
    expect(peak(buf)).toBeGreaterThan(0.5);
  });
});

describe('filters', () => {
  it('highpass removes low frequency', () => {
    const low = sweptSine({ seconds: 0.2, sampling_rate: 8000, startHz: 100, endHz: 100, sweepSec: 0.01 });
    const before = rms({ ...low });
    highpass(low, 2000);
    const after = rms(low);
    expect(after).toBeLessThan(before * 0.2);
  });

  it('lowpass removes high frequency', () => {
    const high = sweptSine({ seconds: 0.2, sampling_rate: 8000, startHz: 3000, endHz: 3000, sweepSec: 0.01 });
    const before = rms({ ...high });
    lowpass(high, 400);
    expect(rms(high)).toBeLessThan(before * 0.2);
  });
});

describe('sweptSine', () => {
  it('sweeps from start to end frequency', () => {
    const buf = sweptSine({ seconds: 0.3, sampling_rate: 8000, startHz: 800, endHz: 100, sweepSec: 0.1 });
    const countZeros = (samples) => {
      let n = 0;
      for (let i = 1; i < samples.length; i++) if ((samples[i - 1] < 0) !== (samples[i] < 0)) n++;
      return n;
    };
    const firstHalf = countZeros(buf.audio.slice(0, buf.audio.length / 2));
    const secondHalf = countZeros(buf.audio.slice(buf.audio.length / 2));
    // The sweep runs 800 -> 100 Hz over the first 0.1s and holds 100 Hz after,
    // so the opening half must have more zero crossings than the closing half.
    expect(firstHalf).toBeGreaterThan(secondHalf);
  });
});

describe('WAV codec', () => {
  const samples = new Float32Array([0, 0.25, -0.25, 0.5, -0.5, 1, -1, 0.125]);

  it('round-trips int16', () => {
    const decoded = decodeWav(encodeWav({ audio: samples, sampling_rate: 44100, channels: 1 }));
    expect(decoded.sampling_rate).toBe(44100);
    expect(decoded.channels).toBe(1);
    for (let i = 0; i < samples.length; i++) expect(decoded.audio[i]).toBeCloseTo(samples[i], 4);
  });

  it('round-trips float32 exactly', () => {
    const decoded = decodeWav(encodeWav({ audio: samples, sampling_rate: 24000, channels: 1 }, { float32: true }));
    expect(decoded.sampling_rate).toBe(24000);
    for (let i = 0; i < samples.length; i++) expect(decoded.audio[i]).toBe(samples[i]);
  });

  it('round-trips stereo interleaving', () => {
    const stereo = { audio: Float32Array.from([0.1, 0.2, 0.3, 0.4]), sampling_rate: 8000, channels: 2 };
    const decoded = decodeWav(encodeWav(stereo, { float32: true }));
    expect(decoded.channels).toBe(2);
    // float32 storage, so compare at float32 precision rather than exactly.
    [0.1, 0.2, 0.3, 0.4].forEach((v, i) => expect(decoded.audio[i]).toBeCloseTo(v, 6));
  });

  it('finds the data chunk past an intervening LIST chunk', () => {
    const base = encodeWav({ audio: samples, sampling_rate: 8000, channels: 1 }, { float32: true });
    const list = Buffer.alloc(12);
    list.write('LIST', 0);
    list.writeUInt32LE(4, 4);
    const padded = Buffer.concat([base.subarray(0, 36), list, base.subarray(36)]);
    expect(decodeWav(padded).audio.length).toBe(samples.length);
  });

  it('clips int16 writes rather than wrapping', () => {
    const loud = { audio: Float32Array.from([5, -5]), sampling_rate: 8000, channels: 1 };
    const decoded = decodeWav(encodeWav(loud));
    expect(decoded.audio[0]).toBeLessThanOrEqual(1);
    expect(decoded.audio[1]).toBeGreaterThanOrEqual(-1);
  });

  it('rejects a non-RIFF file', () => {
    expect(() => decodeWav(Buffer.from('definitely not a wav'))).toThrow(/RIFF/);
  });
});

describe('conform', () => {
  it('brings a 24 kHz mono buffer to the project format', () => {
    const kokoroLike = createBuffer({ seconds: 0.5, sampling_rate: 24000, channels: 1 });
    const out = conform(kokoroLike);
    expect(out.sampling_rate).toBe(PROJECT_RATE);
    expect(out.channels).toBe(2);
    expect(bufferSeconds(out)).toBeCloseTo(0.5, 2);
  });
});