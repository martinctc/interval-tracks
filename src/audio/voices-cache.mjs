import { writeFile, mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { hashObject, shortHash } from '../util/hash.mjs';
import { paths } from '../util/paths.mjs';
import { ensureDir, formatBytes } from '../util/fs.mjs';
import { getProvider } from '../tts/index.mjs';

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

const WAV_MAGIC = 'RIFF';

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

/** Minimal 32-bit float WAV writer - the format the TTS engines emit. */
export function encodeFloatWav({ audio, sampling_rate, channels = 1 }) {
  const bytesPerSample = 4;
  const dataSize = audio.length * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  // 3 = IEEE float, which is what both kokoro-js and superdough produce.
  buffer.writeUInt16LE(3, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampling_rate, 24);
  buffer.writeUInt32LE(sampling_rate * channels * bytesPerSample, 28);
  buffer.writeUInt16LE(channels * bytesPerSample, 32);
  buffer.writeUInt16LE(32, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < audio.length; i++) {
    buffer.writeFloatLE(audio[i], 44 + i * bytesPerSample);
  }
  return buffer;
}

/** Read a float (or int16) WAV back into `{ audio, sampling_rate, channels }`. */
export function decodeWav(buffer) {
  if (buffer.toString('ascii', 0, 4) !== WAV_MAGIC) throw new Error('not a RIFF file');
  const channels = buffer.readUInt16LE(22);
  const sampling_rate = buffer.readUInt32LE(24);
  const bits = buffer.readUInt16LE(34);
  const format = buffer.readUInt16LE(20);
  // Locate the data chunk rather than assuming a 44-byte header.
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

  const frames = dataSize / (channels * (bits / 8));
  const audio = new Float32Array(frames * channels);
  for (let i = 0; i < audio.length; i++) {
    const at = dataOffset + i * (bits / 8);
    if (format === 3 && bits === 32) audio[i] = buffer.readFloatLE(at);
    else if (bits === 16) audio[i] = buffer.readInt16LE(at) / 32768;
    else throw new Error(`unsupported WAV: format ${format}, ${bits} bit`);
  }
  return { audio, sampling_rate, channels };
}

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

    const buffer = encodeFloatWav({ audio, sampling_rate });
    const key = this.keyFor(text);
    const file = clipCachePath(key, this.dir);
    await ensureDir(path.dirname(file));
    await writeFile(file, buffer);
    this.stats.written++;
    this.stats.bytes += buffer.length;
    return { key, path: file, audio, sampling_rate, cached: false };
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
