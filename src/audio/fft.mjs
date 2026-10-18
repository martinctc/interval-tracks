/**
 * A small FFT, for the cover art.
 *
 * Every card gets a square whose shape comes from that track's own spectrum, so
 * this has to be *real* spectral data — a decorative curve would be a different
 * picture for every track and mean nothing. Written by hand rather than pulled in
 * as a dependency for the same reason everything else in src/audio is: the repo
 * has no numerical dependencies and this is a prototype, not a DAW.
 *
 * Iterative radix-2 Cooley-Tukey, in place, on split real/imaginary arrays.
 * `fftSize` must be a power of two; `logBands` picks 2048 for that reason.
 */

/** In-place FFT. Length must be a power of two. */
export function fft(re, im) {
  const n = re.length;
  if (n !== im.length) throw new RangeError('fft() needs re and im the same length');
  if (n === 0 || (n & (n - 1)) !== 0) throw new RangeError(`fft() needs a power-of-two length, got ${n}`);

  // Bit-reversal permutation.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }

  // Butterflies, doubling the block size each pass.
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const aRe = re[i + k];
        const aIm = im[i + k];
        const bRe = re[i + k + len / 2] * curRe - im[i + k + len / 2] * curIm;
        const bIm = re[i + k + len / 2] * curIm + im[i + k + len / 2] * curRe;
        re[i + k] = aRe + bRe;
        im[i + k] = aIm + bIm;
        re[i + k + len / 2] = aRe - bRe;
        im[i + k + len / 2] = aIm - bIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
  return { re, im };
}

/** Magnitude spectrum of one frame, length `fftSize / 2`. */
export function magnitudeSpectrum(frame, { window = hann(frame.length) } = {}) {
  const n = frame.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = frame[i] * window[i];

  fft(re, im);
  const half = n / 2;
  const out = new Float64Array(half);
  for (let i = 0; i < half; i++) out[i] = Math.hypot(re[i], im[i]);
  return out;
}

/** Hann window: the standard choice, because spectral leakage is the enemy here. */
export function hann(n) {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  return out;
}

/**
 * Collapse a track into `bands` log-spaced bands, each normalised to 0..1.
 *
 * Log spacing because the cover is read as a picture, not as a measurement: on a
 * linear axis almost every track is a spike at the left. Frames are averaged
 * across the whole take, so the result describes the track rather than one lucky
 * moment in it, and dB with a floor keeps a silent passage from flattening the
 * whole thing.
 */
export function logBands({ samples, sampleRate, fftSize = 2048, bands = 64, minHz = 40, maxHz = 16000, floorDb = -78 }) {
  if (!Number.isInteger(fftSize) || (fftSize & (fftSize - 1)) !== 0) {
    throw new RangeError(`fftSize must be a power of two, got ${fftSize}`);
  }
  if (samples.length < fftSize) throw new RangeError(`need at least ${fftSize} samples, got ${samples.length}`);

  const window = hann(fftSize);
  const binHz = sampleRate / fftSize;
  const edges = new Array(bands + 1);
  const logMin = Math.log2(minHz);
  const logMax = Math.log2(maxHz);
  for (let i = 0; i <= bands; i++) edges[i] = 2 ** (logMin + ((logMax - logMin) * i) / bands);

  const sum = new Float64Array(bands);
  const count = new Float64Array(bands);
  // One frame per ~0.25 s of audio, capped so a 12-minute track is not 3000 FFTs.
  const hop = Math.max(fftSize, Math.floor(fftSize * (sampleRate / fftSize) * 0.25));
  let frames = 0;

  for (let start = 0; start + fftSize <= samples.length; start += hop) {
    const frame = samples.subarray(start, start + fftSize);
    const spectrum = magnitudeSpectrum(frame, { window });
    for (let b = 0; b < bands; b++) {
      const lo = Math.max(1, Math.floor(edges[b] / binHz));
      const hi = Math.min(spectrum.length - 1, Math.max(lo, Math.ceil(edges[b + 1] / binHz) - 1));
      let acc = 0;
      for (let bin = lo; bin <= hi; bin++) acc += spectrum[bin];
      sum[b] += acc / (hi - lo + 1);
      count[b] += 1;
    }
    frames++;
  }
  if (frames === 0) throw new RangeError('no complete frame fit in the samples given');

  const out = new Float64Array(bands);
  for (let b = 0; b < bands; b++) out[b] = count[b] > 0 ? sum[b] / count[b] : 0;

  // dB, then normalise between the floor and the track's own peak. Per-track
  // normalisation is what lets a quiet bells-only track still draw a shape: the
  // picture is relative, which is the only thing a cover can honestly be.
  let peak = 0;
  const db = new Float64Array(bands);
  for (let b = 0; b < bands; b++) {
    db[b] = 20 * Math.log10(out[b] || 1e-12);
    if (db[b] > peak) peak = db[b];
  }
  const ceiling = Math.max(peak, floorDb + 1);
  for (let b = 0; b < bands; b++) {
    out[b] = Math.min(1, Math.max(0, (db[b] - floorDb) / (ceiling - floorDb)));
  }
  return out;
}

/** Signed 16-bit little-endian PCM to mono Float32Array in -1..1. */
export function pcmToFloats(pcm) {
  const count = Math.floor(pcm.length / 2);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = pcm.readInt16LE(i * 2) / 32768;
  return out;
}