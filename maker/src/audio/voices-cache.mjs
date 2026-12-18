import { writeFile, mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { hashObject, shortHash } from '../util/hash.mjs';
import { paths } from '../util/paths.mjs';
import { ensureDir, formatBytes } from '../util/fs.mjs';
import { getProvider } from '../tts/index.mjs';
import { encodeWav, decodeWav } from './dsp.mjs';

/**
 * Content-addressed cache of synthesised voice clips.
 *
 * TTS is a batch step, not inline (D1). `voices warm` populates this cache;
 * `render` only reads from it and mixes. The cache key covers everything that
 * changes the audio - provider, model, voice, speed, and the exact text - so a
 * re-render is reproducible and a voice change correctly invalidates.
 *
 * The cache stores 32-bit float WAV, the format Kokoro emits, preserving the
 * provider's native sample rate. Resampling happens at mix time.
 */

export function clipCacheKey({ text, provider, model, voiceId, speed }) {
  return hashObject({
    v: 1,
    text: String(text).trim(),
    provider,
    model,
    voiceId,
    speed: Number(speed.toFixed(4)),
  });
}

export function clipCachePath(key, dir = paths.voices()) {
  return path.join(dir, `${key}.wav`);
}

/**
 * The cache stores 32-bit float, which is what both TTS engines emit. A named
 * wrapper rather than a bare alias, because `encodeWav` defaults to int16 and an
 * alias would silently change the stored format.
 */
const encodeFloatWav = (buf) => encodeWav(buf, { float32: true });
export { encodeFloatWav, decodeWav };

export class VoiceCache {
  constructor({ dir = paths.voices(), provider = 'kokoro', model, voiceId, speed = 1 } = {}) {
    this.dir = dir;
    this.providerId = provider;
    this.model = model;
    this.voiceId = voiceId;
    this.speed = speed;
    this.stats = { hits: 0, misses: 0, written: 0, bytes: 0 };
  }

  async init() {
    await ensureDir(this.dir);
    return this;
  }

  keyFor(text) {
    return clipCacheKey({
      text,
      provider: this.providerId,
      model: this.model,
      voiceId: this.voiceId,
      speed: this.speed,
    });
  }

  /** Cached audio for `text`, or null. Records the hit/miss statistic. */
  async lookup(text) {
    const key = this.keyFor(text);
    const file = clipCachePath(key, this.dir);
    if (!existsSync(file)) {
      this.stats.misses++;
      return null;
    }
    const buffer = await readFileSafe(file);
    this.stats.hits++;
    return { key, path: file, cached: true, missing: false, ...decodeWav(buffer) };
  }

  /**
   * Ensure `text` is in the cache, synthesising if needed.
   *
   * @param {object} options
   * @param {boolean} options.synthesiseWhenMissing set false for a render pass
   *   that must not touch the network or the model (D1).
   */
  async ensure(text, { synthesiseWhenMissing = true, onProgress = null } = {}) {
    const existing = await this.lookup(text);
    if (existing) return { ...existing, cached: true };

    if (!synthesiseWhenMissing) {
      return { key: this.keyFor(text), path: null, cached: false, missing: true };
    }

    if (onProgress) onProgress(text);
    const provider = getProvider(this.providerId);
    const { audio, sampling_rate } = await provider.synthesise(text, {
      voiceId: this.voiceId,
      speed: this.speed,
    });

    const buffer = encodeFloatWav({ audio, sampling_rate, channels: 1 });
    const key = this.keyFor(text);
    const file = clipCachePath(key, this.dir);
    await ensureDir(path.dirname(file));
    await writeFile(file, buffer);
    this.stats.written++;
    this.stats.bytes += buffer.length;
    // channels must be present here as well as on a cache hit: conform() and
    // resample() both read it, and omitting it yields NaN frame counts and a
    // silently mangled clip on first synthesis.
    return { key, path: file, audio, sampling_rate, channels: 1, cached: false, missing: false };
  }

  /** Warm a list of texts, reporting progress. */
  async warmAll(texts, { onProgress = null } = {}) {
    await this.init();
    for (const text of texts) {
      await this.ensure(text, { synthesiseWhenMissing: true });
      if (onProgress) onProgress(text, this.stats);
    }
    return this.stats;
  }

  async summary() {
    const count = existsSync(this.dir) ? (await readdir(this.dir)).filter((f) => f.endsWith('.wav')).length : 0;
    return { dir: this.dir, cachedClips: count, ...this.stats, cacheBytes: formatBytes(this.stats.bytes) };
  }
}

async function readFileSafe(file) {
  const { readFile } = await import('node:fs/promises');
  return readFile(file);
}

/** Build a cache configured from a spec's voice settings. */
export function cacheFromSpec(spec) {
  const { provider, model, voiceId, speed } = spec.voice;
  return new VoiceCache({ provider, model, voiceId, speed });
}
