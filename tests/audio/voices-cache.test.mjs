import { describe, it, expect } from 'vitest';
import {
  VoiceCache,
  clipCacheKey,
  encodeFloatWav,
  decodeWav,
} from '../../src/audio/voices-cache.mjs';
import { parseSpec } from '../../src/plan/schema.mjs';
import { paths } from '../../src/util/paths.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

describe('cache keys', () => {
  const base = { text: 'Halfway there.', provider: 'kokoro', model: 'm', voiceId: 'af_heart', speed: 1 };

  it('is stable for identical input', () => {
    expect(clipCacheKey(base)).toBe(clipCacheKey({ ...base }));
  });

  it('ignores surrounding whitespace in the text', () => {
    expect(clipCacheKey(base)).toBe(clipCacheKey({ ...base, text: '  Halfway there.  ' }));
  });

  it('changes with every input that affects the audio', () => {
    // Regression risk: omitting any of these would hand back a clip in the
    // wrong voice rather than regenerating.
    for (const patch of [{ text: 'Different.' }, { voiceId: 'am_michael' }, { speed: 1.1 }, { provider: 'edge' }, { model: 'other' }]) {
      expect(clipCacheKey({ ...base, ...patch }), JSON.stringify(patch)).not.toBe(clipCacheKey(base));
    }
  });

  it('treats trivial speed differences as equal', () => {
    expect(clipCacheKey({ ...base, speed: 1.00001 })).toBe(clipCacheKey({ ...base, speed: 1.00002 }));
  });
});

describe('WAV codec', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 0.25, -0.25, 0]);

  it('round-trips float32 audio at the native sample rate', () => {
    const buffer = encodeFloatWav({ audio: samples, sampling_rate: 24000 });
    expect(buffer.toString('ascii', 0, 4)).toBe('RIFF');
    expect(buffer.toString('ascii', 8, 12)).toBe('WAVE');
    const decoded = decodeWav(buffer);
    expect(decoded.sampling_rate).toBe(24000);
    expect(decoded.channels).toBe(1);
    expect(decoded.audio.length).toBe(samples.length);
    for (let i = 0; i < samples.length; i++) expect(decoded.audio[i]).toBeCloseTo(samples[i], 6);
  });

  it('preserves the 24 kHz rate Kokoro emits rather than assuming 44.1', () => {
    // docs/p0-findings.md: Kokoro is 24 kHz, Strudel is 44.1 kHz. Getting this
    // wrong resamples speech by ~1.84x.
    const decoded = decodeWav(encodeFloatWav({ audio: samples, sampling_rate: 24000 }));
    expect(decoded.sampling_rate).toBe(24000);
  });

  it('finds the data chunk rather than assuming a 44-byte header', () => {
    // Add a LIST chunk, as many real encoders do.
    const base = encodeFloatWav({ audio: samples, sampling_rate: 24000 });
    // A LIST chunk after fmt, as real encoders emit. Inserting before fmt would
    // be malformed and is not what this decoder has to survive.
    const listChunk = Buffer.alloc(12);
    listChunk.write('LIST', 0);
    listChunk.writeUInt32LE(4, 4);
    const padded = Buffer.concat([base.subarray(0, 36), listChunk, base.subarray(36)]);
    const decoded = decodeWav(padded);
    expect(decoded.audio.length).toBe(samples.length);
  });

  it('rejects a non-RIFF file', () => {
    expect(() => decodeWav(Buffer.from('not a wav file at all'))).toThrow(/not a RIFF/);
  });
});

describe('VoiceCache', () => {
  let dir;
  const opts = { provider: 'kokoro', model: 'test-model', voiceId: 'af_heart', speed: 1 };

  const withTempDir = async (fn) => {
    dir = await mkdtemp(path.join(tmpdir(), 'itm-cache-'));
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  it('reports a miss for uncached text', async () => {
    await withTempDir(async (d) => {
      const cache = await new VoiceCache({ ...opts, dir: d }).init();
      expect(await cache.lookup('nothing here')).toBeNull();
      expect(cache.stats.misses).toBe(1);
    });
  });

  it('returns cached audio on a second lookup', async () => {
    await withTempDir(async (d) => {
      const cache = await new VoiceCache({ ...opts, dir: d }).init();
      // Seed the cache without invoking a provider.
      const key = cache.keyFor('Halfway there.');
      const { writeFile } = await import('node:fs/promises');
      await writeFile(
        path.join(d, `${key}.wav`),
        encodeFloatWav({ audio: new Float32Array([0.1, 0.2, 0.3]), sampling_rate: 24000 })
      );

      const found = await cache.lookup('Halfway there.');
      expect(found.cached).toBe(true);
      expect(found.audio.length).toBe(3);
      expect(found.sampling_rate).toBe(24000);
      expect(cache.stats.hits).toBe(1);
    });
  });

  it('misses when the voice changes, since the key covers it', async () => {
    await withTempDir(async (d) => {
      const one = await new VoiceCache({ ...opts, dir: d }).init();
      const two = await new VoiceCache({ ...opts, voiceId: 'am_michael', dir: d }).init();
      expect(one.keyFor('Halfway there.')).not.toBe(two.keyFor('Halfway there.'));
    });
  });

  it('can report a miss without synthesising, for a render pass', async () => {
    // D1: a render must never invoke the provider, only read the cache.
    await withTempDir(async (d) => {
      const cache = await new VoiceCache({ ...opts, dir: d }).init();
      const result = await cache.ensure('Not synthesised yet', { synthesiseWhenMissing: false });
      expect(result.cached).toBe(false);
      expect(result.missing).toBe(true);
      expect(result.path).toBeNull();
    });
  });

  /**
   * Regression: ensure() returned a freshly synthesised clip without a
   * channels field. conform() and resample() both read it, so the first
   * synthesis of any phrase produced NaN frames and a silently mangled clip,
   * while a cache hit worked fine. It only surfaced on first use.
   */
  it('returns a conformable buffer from a fresh synthesis, not just a hit', async () => {
    await withTempDir(async (d) => {
      const cache = await new VoiceCache({ ...opts, dir: d }).init();
      const { getProvider } = await import('../../src/tts/index.mjs');
      const provider = getProvider('kokoro');
      const original = provider.synthesise;
      provider.synthesise = async () => ({ audio: new Float32Array([0.1, 0.2, 0.3, 0.4]), sampling_rate: 24000 });
      try {
        const result = await cache.ensure('a freshly synthesised line', { synthesiseWhenMissing: true });
        expect(result.channels, 'channels must be set on first synthesis').toBe(1);
        expect(result.audio.length).toBe(4);

        const { conform, bufferSeconds } = await import('../../src/audio/dsp.mjs');
        const conformed = conform(result, { sampling_rate: 44100, channels: 2 });
        expect(conformed.channels).toBe(2);
        expect(Number.isFinite(bufferSeconds(conformed))).toBe(true);
        expect(bufferSeconds(conformed)).toBeGreaterThan(0);
      } finally {
        provider.synthesise = original;
      }
    });
  });

  it('summarises the cache directory', async () => {
    await withTempDir(async (d) => {
      const cache = await new VoiceCache({ ...opts, dir: d }).init();
      const { writeFile } = await import('node:fs/promises');
      await writeFile(path.join(d, `${cache.keyFor('a')}.wav`), Buffer.alloc(44));
      await writeFile(path.join(d, `${cache.keyFor('b')}.wav`), Buffer.alloc(44));
      await writeFile(path.join(d, 'notes.txt'), 'ignored');
      const summary = await cache.summary();
      expect(summary.cachedClips).toBe(2);
    });
  });

});

describe('cacheFromSpec', () => {
  it('follows the spec voice settings', async () => {
    const { cacheFromSpec } = await import('../../src/audio/voices-cache.mjs');
    const spec = parseSpec({ work: 45, rest: 15, voice: { voiceId: 'bm_george', speed: 1.1 } });
    const cache = cacheFromSpec(spec);
    expect(cache.voiceId).toBe('bm_george');
    expect(cache.speed).toBe(1.1);
    expect(cache.providerId).toBe('kokoro');
  });
});
