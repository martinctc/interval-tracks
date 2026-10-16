import { writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { paths } from '../util/paths.mjs';
import { ensureDir, formatBytes } from '../util/fs.mjs';
import { readWavFile, conform, bufferSeconds, writeWavFile } from './dsp.mjs';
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

/** The Strudel sound id each voice plays back as. */
export const DIRT_IDS = { kick: 'bd', clap: 'cp', closedHat: 'hh', openHat: 'oh', rim: 'rim', perc: 'perc' };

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

/** Where the synthesized fallback pack is written when dirt is unavailable. */
export function synthDir() {
  return path.join(paths.drums(), 'synth');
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
  const map = {};
  for (const [name, file] of Object.entries(files)) {
    map[DIRT_IDS[name]] = path.basename(file);
  }
  return map;
}

/** Write the synthesized voice to `dest` once, for the offline fallback path. */
async function writeSynthSample(name, dest) {
  if (existsSync(dest)) return;
  const { renderDrum } = await import('./drums.mjs');
  await writeWavFile(dest, renderDrum(name), { float32: false });
}

/**
 * Resolve the drums a render will actually play, as a servable directory plus
 * the `samples({...})` map that points at it.
 *
 * This exists because the render path used to call `dirtSampleMap()` with the
 * network disabled and no fallback: on a machine where the pack had never been
 * fetched, it returned `{}`, Strudel was told `samples({})`, and since Strudel
 * ships no drum samples *every* `s("bd")` was silent. The music that survived
 * was the melodic layer alone - which was identical across genres - so techno,
 * house and dnb rendered as the same track. Nothing warned.
 *
 * The contract now: never return a map missing a voice. `dirt`/`auto` fetch the
 * pack on first use if the network is allowed (426 KB, once - `preflight` and
 * the execution plan both describe this), and any voice still absent falls back
 * to the locally synthesized pack, which needs no network and is deterministic.
 * `synth` skips the network entirely.
 *
 * @returns {Promise<{ dir: string, map: Record<string,string>, source: string, fellBack: string[] }>}
 *   `dir` is the directory to serve as the renderer's publicDir; `map` names
 *   files inside it.
 */
export async function resolveDrumSamples({ source = 'dirt', allowNetwork = true } = {}) {
  if (source === 'synth') {
    const dir = synthDir();
    await ensureDir(dir);
    const map = {};
    for (const name of Object.keys(DIRT_PACK)) {
      const base = `${name}.wav`;
      await writeSynthSample(name, path.join(dir, base));
      map[DIRT_IDS[name]] = base;
    }
    return { dir, map, source: 'synth', fellBack: [] };
  }
  if (source !== 'dirt' && source !== 'auto') {
    throw new Error(`unknown drum source "${source}". Use dirt, synth, or auto`);
  }

  const { files } = await ensureDirtPack({ allowNetwork });
  const dir = dirtDir();
  await ensureDir(dir);
  const map = {};
  const fellBack = [];
  for (const name of Object.keys(DIRT_PACK)) {
    const file = files[name];
    if (file) {
      map[DIRT_IDS[name]] = path.basename(file);
      continue;
    }
    // Missing (offline, or a partial fetch): fall back to synth in place rather
    // than emit a pattern that plays nothing.
    const base = `${name}.wav`;
    await writeSynthSample(name, path.join(dir, base));
    map[DIRT_IDS[name]] = base;
    fellBack.push(name);
  }
  return { dir, map, source: 'dirt', fellBack };
}

