import { writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { paths } from '../util/paths.mjs';
import { ensureDir, formatBytes } from '../util/fs.mjs';
import { readWavFile, conform, bufferSeconds } from './dsp.mjs';
import { log } from '../util/logger.mjs';

/**
 * The dirt-samples kit (D8 follow-up).
 *
 * Only the six voices we actually use are fetched, from their subdirectories in
 * tidalcycles/dirt-samples. The full repo is ~17 MB across the machine-kit
 * directories; this pack is 426 KB.
 *
 * Cached under cache/drums/dirt/ and served to Strudel as a local path, so the
 * cost is one small fetch on first use and then never again. Crucially this
 * keeps determinism: these are fixed files, unlike Strudel's unseeded `noise()`.
 *
 * Trailing digits in the 808 filenames are tuning - "50" is the pitch tuned to
 * 50 Hz, which is the standard 808 voicing and sits with a 128 BPM kick.
 */

export const DIRT_REPO = 'tidalcycles/dirt-samples';
export const DIRT_BRANCH = 'main';
const RAW_BASE = `https://raw.githubusercontent.com/${DIRT_REPO}/${DIRT_BRANCH}`;

export const DIRT_PACK = {
  kick: '808bd/BD0050.WAV',
  clap: 'cp/HANDCLP0.wav',
  closedHat: '808ht/HT50.WAV',
  openHat: '808oh/OH50.WAV',
  rim: '808sd/SD0050.WAV',
  perc: '808lt/LT50.WAV',
};

/**
 * Per-voice trim and target peak.
 *
 * The dirt files are long — BD0050 is 1.5 s and HT50 a full second — because
 * they were recorded for a sampler with per-voice gating. Left untrimmed a
 * four-on-the-floor kick rings 1.5 s and smears the whole mix. Levels are also
 * inconsistent (the handclap peaks at 0.96, the kick at 0.66), so each voice is
 * trimmed and levelled to match the synthesized pack's targets.
 */
const DIRT_TRIM_SEC = {
  kick: 0.6,
  clap: 0.45,
  closedHat: 0.11,
  openHat: 0.45,
  rim: 0.25,
  perc: 0.5,
};

const DIRT_PEAK = {
  kick: 0.95,
  clap: 0.7,
  closedHat: 0.42,
  openHat: 0.4,
  rim: 0.5,
  perc: 0.55,
};

export function dirtDir() {
  return path.join(paths.drums(), 'dirt');
}

/**
 * Flat cache layout: the basename only, not the upstream subdirectory.
 *
 * `dirtSampleMap` hands these names to Strudel as `samples({ bd: 'BD0050.WAV' },
 * baseUrl)` with baseUrl at the cache root, so the file has to sit directly in
 * that directory. Keeping the upstream subdirectory here would 404 at render time.
 */
export function dirtPathFor(name) {
  return path.join(dirtDir(), path.basename(DIRT_PACK[name]));
}

/** Which voices are already cached. */
export function cachedVoices() {
  return Object.keys(DIRT_PACK).filter((name) => existsSync(dirtPathFor(name)));
}

export function dirtComplete() {
  return cachedVoices().length === Object.keys(DIRT_PACK).length;
}

async function download(remote, dest) {
  const response = await fetch(`${RAW_BASE}/${remote}`);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${remote}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  await ensureDir(path.dirname(dest));
  await writeFile(dest, buffer);
  return buffer.length;
}

/**
 * Fetch any missing kit files into the cache.
 *
 * @param {object} options
 * @param {boolean} [options.allowNetwork] when false, only the cache is consulted
 * @returns {{ files: Record<string,string>, missing: string[], bytes: number, fetched: string[] }}
 */
export async function ensureDirtPack({ allowNetwork = true } = {}) {
  const files = {};
  const missing = [];
  const fetched = [];
  let bytes = 0;

  for (const [name, remote] of Object.entries(DIRT_PACK)) {
    const dest = dirtPathFor(name);
    if (existsSync(dest)) {
      files[name] = dest;
      bytes += (await stat(dest)).size;
      continue;
    }
    if (!allowNetwork) {
      missing.push(name);
      continue;
    }
    try {
      const size = await download(remote, dest);
      files[name] = dest;
      fetched.push(name);
      bytes += size;
      log.debug(`fetched ${remote} (${formatBytes(size)})`);
    } catch (err) {
      log.warn(`could not fetch ${remote}: ${err.message}`);
      missing.push(name);
    }
  }

  return { files, missing, bytes, fetched };
}

/**
 * Load the kit as audio buffers, ready to hand to Strudel.
 *
 * Falls back per-voice: if one file could not be fetched, that voice comes from
 * the synthesized pack instead, so a partial download still produces a usable kit.
 */
export async function loadDirtKit({ sampling_rate = 44100, channels = 2, allowNetwork = true } = {}) {
  const { files, missing } = await ensureDirtPack({ allowNetwork });
  if (missing.length) {
    log.warn(
      `dirt-samples unavailable for ${missing.join(', ')}; ` +
        'those voices will come from the synthesized pack'
    );
  }

  const kit = {};
  const { renderDrum } = await import('./drums.mjs');
  const { slice, normalise } = await import('./dsp.mjs');

  for (const [name, file] of Object.entries(files)) {
    try {
      let buf = await readWavFile(file);
      buf = conform(buf, { sampling_rate, channels });
      const trim = DIRT_TRIM_SEC[name];
      if (trim) {
        const full = bufferSeconds(buf);
        buf = trim < full ? slice(buf, 0, trim) : buf;
      }
      normalise(buf, DIRT_PEAK[name] ?? 0.7);
      kit[name] = buf;
    } catch (err) {
      log.warn(`could not decode ${file}: ${err.message}; falling back to synthesized ${name}`);
      kit[name] = renderDrum(name, { sampling_rate });
    }
  }
  for (const name of missing) {
    kit[name] = renderDrum(name, { sampling_rate });
    kit[name].synthFallback = true;
  }
  return { kit, missing };
}

/** Local sample map for Strudel: sound id -> filename, served from our cache. */
export async function dirtSampleMap() {
  const { files } = await ensureDirtPack({ allowNetwork: false });
  const ids = { kick: 'bd', clap: 'cp', closedHat: 'hh', openHat: 'oh', rim: 'rim', perc: 'perc' };
  const map = {};
  for (const [name, file] of Object.entries(files)) {
    map[ids[name]] = path.basename(file);
  }
  return map;
}

