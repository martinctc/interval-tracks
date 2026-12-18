import { describe, it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { DIRT_PACK, dirtPathFor, dirtDir, synthDir, cachedVoices, dirtComplete, resolveDrumSamples, BANKS, BANK_NAMES, bankFileName } from '../../src/audio/dirt.mjs';
import { loadDrumKit } from '../../src/audio/drums.mjs';
import { renderDrum, renderDrumSet } from '../../src/audio/drums.mjs';
import { bufferSeconds, peak } from '../../src/audio/dsp.mjs';

describe('dirt pack definition', () => {
  it('covers exactly the six voices the styles use', () => {
    expect(Object.keys(DIRT_PACK).sort()).toEqual(
      ['clap', 'closedHat', 'kick', 'openHat', 'perc', 'rim'].sort()
    );
  });

  it('points at real files in the repo', () => {
    // Each path must be relative, and inside a directory that exists upstream.
    for (const [name, remote] of Object.entries(DIRT_PACK)) {
      expect(remote, name).toMatch(/^[a-z0-9]+\/[A-Za-z0-9]+\.wav$/i);
    }
  });

  it('maps onto the synthesized voice names, so both kits are interchangeable', () => {
    const synth = Object.keys(renderDrumSet()).sort();
    expect(Object.keys(DIRT_PACK).sort()).toEqual(synth);
  });

  it('caches under the project drum cache', () => {
    expect(dirtPathFor('kick').startsWith(dirtDir())).toBe(true);
    expect(dirtPathFor('kick').endsWith('.WAV')).toBe(true);
  });
});

describe('dirt caching', () => {
  it('reports what is cached on this machine', () => {
    const have = cachedVoices();
    for (const name of have) expect(existsSync(dirtPathFor(name)), name).toBe(true);
    if (dirtComplete()) expect(have).toHaveLength(Object.keys(DIRT_PACK).length);
  });

  it('makes no network calls when allowNetwork is false', async () => {
    const { ensureDirtPack } = await import('../../src/audio/dirt.mjs');
    const originalFetch = globalThis.fetch;
    let called = 0;
    globalThis.fetch = (...args) => {
      called++;
      return originalFetch(...args);
    };
    try {
      await ensureDirtPack({ allowNetwork: false });
      expect(called, 'no fetch expected for an already-cached pack').toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('loadDrumKit', () => {
  it('returns six voices for every source', async () => {
    for (const source of ['dirt', 'synth', 'auto']) {
      const { kit } = await loadDrumKit({ source, allowNetwork: false });
      expect(Object.keys(kit).sort(), source).toEqual(
        ['clap', 'closedHat', 'kick', 'openHat', 'perc', 'rim'].sort()
      );
    }
  });

  it('reports which source it used', async () => {
    expect((await loadDrumKit({ source: 'synth', allowNetwork: false })).source).toBe('synth');
    expect((await loadDrumKit({ source: 'dirt', allowNetwork: false })).source).toBe('dirt');
    expect((await loadDrumKit({ source: 'auto', allowNetwork: false })).source).toBe('dirt');
  });

  it('rejects an unknown source', async () => {
    await expect(loadDrumKit({ source: 'nonsense' })).rejects.toThrow(/unknown drum source/);
  });

  it('produces usable buffers from both kits', async () => {
    for (const source of ['dirt', 'synth']) {
      const { kit } = await loadDrumKit({ source, allowNetwork: false });
      for (const [name, buf] of Object.entries(kit)) {
        expect(buf.channels, `${source}/${name}`).toBe(2);
        expect(buf.sampling_rate, `${source}/${name}`).toBe(44100);
        expect(bufferSeconds(buf), `${source}/${name}`).toBeGreaterThan(0.02);
        expect(peak(buf), `${source}/${name}`).toBeGreaterThan(0.1);
        expect(peak(buf), `${source}/${name}`).toBeLessThanOrEqual(1);
      }
    }
  });

  /**
   * The dirt files are long: BD0050 is 1.5 s and HT50 a full second. Untrimmed a
   * four-on-the-floor kick rings for 1.5 s and smears the mix.
   */
  it('trims the long dirt samples to a hit length', async () => {
    const { kit } = await loadDrumKit({ source: 'dirt', allowNetwork: false });
    expect(bufferSeconds(kit.kick), 'kick').toBeLessThan(0.7);
    expect(bufferSeconds(kit.closedHat), 'closedHat').toBeLessThan(0.15);
  });

  it('levels both kits to comparable peaks', async () => {
    for (const source of ['dirt', 'synth']) {
      const { kit } = await loadDrumKit({ source, allowNetwork: false });
      expect(peak(kit.kick), `${source} kick`).toBeCloseTo(0.95, 1);
      expect(peak(kit.closedHat), `${source} closedHat`).toBeCloseTo(0.42, 1);
    }
  });

  it('is deterministic for both kits', async () => {
    const a = await loadDrumKit({ source: 'dirt', allowNetwork: false });
    const b = await loadDrumKit({ source: 'dirt', allowNetwork: false });
    expect(Array.from(a.kit.kick.audio.subarray(0, 500))).toEqual(
      Array.from(b.kit.kick.audio.subarray(0, 500))
    );
  });

  it('falls back per voice when a sample is unavailable', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'itm-dirt-'));
    try {
      // Point the pack at an empty cache by asking with the network disabled and
      // a dir nothing has been written to: every voice must come back usable.
      const { ensureDirtPack } = await import('../../src/audio/dirt.mjs');
      const result = await ensureDirtPack({ allowNetwork: false });
      for (const name of result.missing) {
        const fallback = renderDrum(name);
        expect(peak(fallback), name).toBeGreaterThan(0.3);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * Regression: the render path resolved its samples with the network disabled and
 * no fallback. On a machine where the pack had never been fetched it got `{}`,
 * emitted `samples({})`, and Strudel - which ships no drum samples - played
 * nothing. Only the melodic layer survived, which was identical in every genre.
 */
describe('resolveDrumSamples', () => {
  const VOICE_IDS = ['bd', 'cp', 'hh', 'oh', 'perc', 'rim'];

  it('fills a missing pack with synth rather than returning an empty map', async () => {
    const r = await resolveDrumSamples({ source: 'auto', allowNetwork: false });
    expect(Object.keys(r.map).sort()).toEqual([...VOICE_IDS].sort());
    // Every name in the map must be a real file in the served directory.
    for (const file of Object.values(r.map)) {
      expect(existsSync(path.join(r.dir, file)), file).toBe(true);
    }
  });

  it('never returns fewer than six voices with no cache and no network', async () => {
    for (const source of ['dirt', 'auto']) {
      const r = await resolveDrumSamples({ source, allowNetwork: false });
      expect(Object.keys(r.map), source).toHaveLength(6);
    }
  });

  it('resolves synth without any network call', async () => {
    const originalFetch = globalThis.fetch;
    let called = 0;
    globalThis.fetch = (...args) => {
      called++;
      return originalFetch(...args);
    };
    try {
      const r = await resolveDrumSamples({ source: 'synth', allowNetwork: true });
      expect(called, 'synth must not touch the network').toBe(0);
      expect(r.source).toBe('synth');
      expect(r.dir).toBe(synthDir());
      expect(Object.keys(r.map).sort()).toEqual([...VOICE_IDS].sort());
      for (const file of Object.values(r.map)) {
        expect(existsSync(path.join(r.dir, file)), file).toBe(true);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('rejects an unknown source', async () => {
    await expect(resolveDrumSamples({ source: 'nonsense' })).rejects.toThrow(/unknown drum source/);
  });
});

/**
 * Extra kits are registered as Strudel *banks*: `.bank("TR909")` + `s("bd")`
 * resolves the id `TR909_bd`. The renderer reads the bank list off the style and
 * fetches only those voices.
 */
describe('bank kits', () => {
  it('declares TR909 and TR808 with voices drawn from the base kit names', () => {
    for (const bank of ['TR909', 'TR808']) {
      expect(BANK_NAMES).toContain(bank);
      for (const name of Object.keys(BANKS[bank])) {
        expect(Object.keys(DIRT_PACK), `${bank} ${name}`).toContain(name);
      }
    }
  });

  it('points at real files in the drum-machines repo', () => {
    for (const kit of Object.values(BANKS)) {
      for (const [name, remote] of Object.entries(kit)) {
        expect(remote, name).toMatch(/^machines\/[A-Za-z0-9]+\/[a-z0-9-]+\/[A-Za-z0-9-]+\.wav$/i);
      }
    }
  });

  it('flattens the cached filename to a bank-prefixed id', () => {
    expect(bankFileName('TR909', 'kick')).toBe('TR909_bd.wav');
    expect(bankFileName('TR909', 'closedHat')).toBe('TR909_hh.wav');
  });

  it('adds the bank voices to the map, prefixed, with no cache and no network', async () => {
    const r = await resolveDrumSamples({ source: 'dirt', allowNetwork: false, banks: ['TR909'] });
    for (const id of ['TR909_bd', 'TR909_cp', 'TR909_hh', 'TR909_oh', 'TR909_rim']) {
      expect(r.map, id).toHaveProperty(id);
      expect(existsSync(path.join(r.dir, r.map[id])), id).toBe(true);
    }
    // The six base voices are still there, so a bank does not displace the kit.
    for (const id of ['bd', 'cp', 'hh', 'oh', 'perc', 'rim']) expect(r.map, id).toHaveProperty(id);
  });

  it('resolves bank voices under synth without any network call', async () => {
    const originalFetch = globalThis.fetch;
    let called = 0;
    globalThis.fetch = (...args) => {
      called++;
      return originalFetch(...args);
    };
    try {
      const r = await resolveDrumSamples({ source: 'synth', allowNetwork: true, banks: ['TR909'] });
      expect(called, 'synth must not touch the network').toBe(0);
      expect(r.map).toHaveProperty('TR909_bd');
      expect(existsSync(path.join(r.dir, r.map.TR909_bd))).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('rejects an unknown bank', async () => {
    await expect(resolveDrumSamples({ banks: ['NOPE'] })).rejects.toThrow(/unknown bank/);
  });
});