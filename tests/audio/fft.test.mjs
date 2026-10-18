import { describe, it, expect } from 'vitest';
import { fft, hann, magnitudeSpectrum, logBands, pcmToFloats } from '../../src/audio/fft.mjs';

/** A steady sine, so a band's energy is predictable to the bin. */
function sine(freqHz, { sampleRate = 11025, seconds = 2, amplitude = 0.5 } = {}) {
  const n = sampleRate * seconds;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  return out;
}

/** Flat noise, for the opposite end of the spectrum's character. */
function noise(n, seed = 7) {
  let state = seed >>> 0;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    out[i] = ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1;
  }
  return out;
}

/** Index of the largest band, which is what the cover art actually draws. */
function loudestBand(bands) {
  let best = 0;
  for (let i = 1; i < bands.length; i++) if (bands[i] > bands[best]) best = i;
  return best;
}

describe('fft', () => {
  it('lands a tone on the exact bin its frequency names', () => {
    const size = 2048;
    const sampleRate = 44100;
    // Exactly bin 44, so there is no leakage to argue about: bin 44 * 21.53 Hz.
    const bin = 44;
    const freq = bin * (sampleRate / size);
    const frame = new Float64Array(size);
    for (let i = 0; i < size; i++) frame[i] = Math.sin((2 * Math.PI * freq * i) / sampleRate);

    const spectrum = magnitudeSpectrum(frame, { window: new Float64Array(size).fill(1) });
    let peak = 0;
    for (let i = 1; i < spectrum.length; i++) if (spectrum[i] > spectrum[peak]) peak = i;

    // Bin-for-bin, not to within half a Hz: the grid is only 21.5 Hz wide, so a
    // looser assertion would pass while the transform was off by a bin.
    expect(peak).toBe(bin);
  });

  it('is its own inverse up to n and a reversal', () => {
    // A round trip is the cheapest way to catch a sign or index slip that still
    // produces plausible magnitudes. Applying the DFT twice gives n * x[-k], so
    // the result is the input reversed — testing it that way would fail a
    // perfectly correct transform.
    const n = 8;
    const input = Float64Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const re = Float64Array.from(input);
    const im = new Float64Array(n);
    fft(re, im);
    fft(re, im);
    for (let i = 0; i < n; i++) {
      expect(re[i] / n, `real[${i}]`).toBeCloseTo(input[(n - i) % n], 10);
      expect(im[i] / n, `imag[${i}]`).toBeCloseTo(0, 10);
    }
  });

  it('refuses a length that is not a power of two', () => {
    expect(() => fft(new Float64Array(6), new Float64Array(6))).toThrow(/power-of-two/);
    expect(() => fft(new Float64Array(4), new Float64Array(8))).toThrow(/same length/);
  });

  it('windows to a Hann shape that starts and ends at zero', () => {
    const w = hann(8);
    expect(w[0]).toBeCloseTo(0, 10);
    expect(w[7]).toBeCloseTo(0, 10);
    expect(w[3]).toBeGreaterThan(w[0]);
  });
});

describe('logBands', () => {
  const opts = { sampleRate: 11025, fftSize: 2048, bands: 64 };

  it('puts a low tone in the low bands and a high tone in the high ones', () => {
    const low = logBands({ samples: sine(120, opts), ...opts });
    const high = logBands({ samples: sine(8000, opts), ...opts });
    expect(loudestBand(low)).toBeLessThan(16);
    expect(loudestBand(high)).toBeGreaterThan(44);
  });

  it('separates two tones that are only an octave apart', () => {
    const a = logBands({ samples: sine(500, opts), ...opts });
    const b = logBands({ samples: sine(1000, opts), ...opts });
    // Two bands apart on a 64-band log axis, at minimum; the point is that the
    // peak moves the right way rather than staying pinned to band zero.
    expect(loudestBand(b) - loudestBand(a)).toBeGreaterThanOrEqual(4);
  });

  it('gives noise a flatter shape than a tone', () => {
    const tone = logBands({ samples: sine(2000, opts), ...opts });
    const hiss = logBands({ samples: noise(11025 * 2), ...opts });
    const spread = (bands) => {
      let lo = 1;
      let hi = 0;
      for (const v of bands) {
        if (v > 0.5) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
      }
      return hi - lo;
    };
    expect(countHigh(hiss)).toBeGreaterThan(countHigh(tone));
  });

  it('always returns one normalised value per band', () => {
    const bands = logBands({ samples: sine(440, opts), ...opts });
    expect(bands).toHaveLength(64);
    for (const v of bands) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(Math.max(...bands)).toBeCloseTo(1, 5);
  });

  it('is deterministic, and differs between signals', () => {
    const a = logBands({ samples: noise(11025 * 2, 3), ...opts });
    const b = logBands({ samples: noise(11025 * 2, 3), ...opts });
    const c = logBands({ samples: noise(11025 * 2, 4), ...opts });
    expect([...a]).toEqual([...b]);
    expect([...a]).not.toEqual([...c]);
  });

  it('refuses to guess when there is not enough audio', () => {
    expect(() => logBands({ samples: new Float32Array(100), ...opts })).toThrow(/at least 2048 samples/);
    expect(() => logBands({ samples: sine(440, opts), ...opts, fftSize: 1000 })).toThrow(/power of two/);
  });
});

/** How many bands sit above half height — a crude "this is a spike vs a wash". */
function countHigh(bands) {
  return [...bands].filter((v) => v > 0.5).length;
}

describe('pcmToFloats', () => {
  it('maps the 16-bit range onto -1..1', () => {
    const pcm = Buffer.from([0x00, 0x00, 0x00, 0x80, 0xff, 0x7f]);
    const out = pcmToFloats(pcm);
    expect(out).toHaveLength(3);
    expect(out[0]).toBe(0);
    expect(out[1]).toBeCloseTo(-1, 3);
    expect(out[2]).toBeCloseTo(1, 4);
  });

  it('ignores a trailing odd byte rather than reading past the end', () => {
    expect(() => pcmToFloats(Buffer.from([0x01, 0x02, 0x03]))).not.toThrow();
    expect(pcmToFloats(Buffer.from([0x01, 0x02, 0x03]))).toHaveLength(1);
  });
});