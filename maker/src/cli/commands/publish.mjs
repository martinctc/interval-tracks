/**
 * `itm publish` — render the catalogue and assemble a static site.
 *
 * This is a publish *target*, not a second generator (docs/publish-scope.md). It
 * builds the same specs and timelines `render` does, runs the same `renderAudio`
 * pipeline, and then writes the one thing the site needs: `tracks.json`, plus the
 * copied `site/` files. Nothing about the audio path is reimplemented here.
 *
 * Re-publishing is idempotent: an entry whose MP3 already exists is reused, and
 * with `--no-timestamp` the manifest is byte-identical, so a re-run produces no
 * diff.
 */

import path from 'node:path';
import { cp, readFile, stat } from 'node:fs/promises';
import { parseSpec } from '../../plan/schema.mjs';
import { buildTimeline, formatClock } from '../../plan/timeline.mjs';
import { defaultPreset, getPreset } from '../../plan/presets.mjs';
import { STYLE_NAMES } from '../../plan/styles.mjs';
import { loadCatalogue } from '../../content/catalogue.mjs';
import { selectPhrases } from '../../content/select.mjs';
import { ensureDir, exists, formatBytes, writeJson } from '../../util/fs.mjs';
import { fromRoot } from '../../util/paths.mjs';
import { sha256 } from '../../util/hash.mjs';
import { log } from '../../util/logger.mjs';
import { expandEntries, presetKind, scoreFor } from '../../publish/catalogue.mjs';
import { buildManifest, keyLabel, slugFor, structureLabel, trackEntry, trackSeed } from '../../publish/manifest.mjs';
import { renderAudio } from './render.mjs';
import { writeCover } from '../../publish/cover-file.mjs';
import { scoreKey } from '../../music/score.mjs';

const DEFAULT_REPO = 'martinctc/interval-tracks';

export async function publish(command) {
  const opts = command.opts();
  const outDir = path.resolve(opts.out ?? fromRoot('dist'));
  const siteDir = fromRoot('site');
  const baseSeed = Number.parseInt(opts.seed ?? '1', 10);
if (!Number.isFinite(baseSeed)) throw new Error(`--seed must be an integer, got "${opts.seed}"`);
  const bitrate = Number.parseInt(opts.bitrate ?? '128', 10);
  const baseUrl = resolveBaseUrl(opts);

  const entries = await resolveEntries(opts);
  const catalogue = await loadCatalogue();

  if (opts.matrix) log.warn(`  --matrix: ${entries.length} tracks. This is a long render; consider --dry-run first.`);

  // A score file may declare the key it plays in, which the card shows. Read
  // each one once, before the catalogue is planned.
  const scoreTexts = new Map();
  for (const entry of entries) {
    if (!entry.score) continue;
    const file = fromRoot(entry.score);
    if (!scoreTexts.has(file)) scoreTexts.set(file, await readFile(file, 'utf8'));
  }

  const planned = entries.map((entry) => {
    if (!getPreset(entry.preset)) throw new Error(`unknown preset "${entry.preset}"`);
    if (!STYLE_NAMES.includes(entry.style)) throw new Error(`unknown style "${entry.style}"`);
    const spec = parseSpec({
      ...defaultPreset(entry.preset),
      style: entry.style,
      // Per track, from {--seed, slug}: one shared stream would make each track's
      // wording depend on how many draws preceded it in the catalogue.
      seed: trackSeed(baseSeed, slugFor(entry.preset, entry.style)),
      mix: { format: 'mp3', bitrateKbps: bitrate },
    });
    // The score path is relative to the project root, so a publish from any
    // working directory resolves the same file.
    const scorePath = entry.score ? fromRoot(entry.score) : null;
    return {
      ...entry,
      spec,
      timeline: buildTimeline(spec),
      scorePath,
      key: scorePath ? scoreKey(scoreTexts.get(scorePath)) : null,
    };
  });

  if (opts.dryRun) {
    printCatalogue(planned, { outDir, bitrate, baseUrl, baseSeed });
    return 0;
  }

  await copySite(siteDir, outDir);
  const audioDir = path.join(outDir, 'audio');
  await ensureDir(audioDir);
  const coversDir = path.join(outDir, 'covers');
  await ensureDir(coversDir);

  const tracks = [];
  for (const item of planned) {
    const slug = slugFor(item.preset, item.style);
    const file = path.join(audioDir, `${slug}.mp3`);
    const reuse = !opts.force && (await exists(file));

    if (!reuse) {
      const selection = selectPhrases(item.timeline, catalogue, { seed: item.spec.seed });
      await renderAudio({
        spec: item.spec,
        timeline: item.timeline,
        selection,
        presetName: item.preset,
        // A score file replaces the style's own arrangement for this genre, so
        // the published track is the hand-written groove and not the generator's.
        opts: { out: file, score: item.scorePath },
        warmHint: `itm voices warm --preset ${item.preset} --style ${item.style} --seed ${item.spec.seed}`,
      });
    }

    const bytes = (await stat(file)).size;
    const audio = {
      url: assetUrl(baseUrl, slug),
      bytes,
      bitrate,
      mime: 'audio/mpeg',
      sha256: sha256(await readFile(file)),
    };
    const cover = await writeCover({
      file,
      outDir,
      slug,
      accent: item.spec.style?.accent || '#4cc9f0',
      seed: item.spec.seed,
      force: opts.force,
      audioHash: audio.sha256,
    });
    // Covers ship with the site (dist/covers/), not with the audio on Releases,
    // so the path is always site-relative. `assetUrl` is for MP3s only and would
    // prefix "audio/" and append ".mp3" here.
    const coverInfo = cover ? { ...cover, url: cover.src } : null;
    tracks.push(trackEntry({ ...item, audio, cover: coverInfo, key: item.key }));
    log.info(
      `  ${reuse ? 'reuse ' : 'render'} ${slug}  ${formatClock(item.timeline.totalSec)}  ${formatBytes(bytes)}${cover ? `  ${formatBytes(cover.bytes)} cover` : ''}${item.score ? `  score ${item.score}` : ''}`
    );
  }

  const manifest = buildManifest(tracks, {
    generatedAt: opts.timestamp ? new Date().toISOString() : null,
    app: { name: 'Interval Tracks', repo: opts.repo ?? DEFAULT_REPO, version: '0.1.0' },
  });

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
  } else {
    await writeJson(path.join(outDir, 'tracks.json'), manifest);
  }
  printSummary({ outDir, tracks, baseUrl, wrote: !opts.json });
  return 0;
}

async function resolveEntries(opts) {
  if (!opts.catalog) return expandEntries({ matrix: Boolean(opts.matrix) });
  const raw = JSON.parse(await readFile(opts.catalog, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.tracks;
  if (!Array.isArray(list)) throw new Error(`${opts.catalog} must be a JSON array of {preset, style} entries`);
  return list.map((e) => {
    const style = e.style ?? 'techno';
    return {
      preset: e.preset,
      style,
      kind: e.kind ?? presetKind(e.preset),
      // An entry may name its own score file; otherwise the style's own score
      // applies, so a custom catalogue still plays the hand-written groove.
      score: e.score ?? scoreFor(style),
    };
  });
}

/**
 * Resolve the audio base URL.
 *
 * `local` (the default) leaves URLs relative, so a publish is openable straight
 * from `dist/index.html` with no upload. `releases` points at immutable
 * per-publish Release assets (V1 resolved in docs/publish-scope.md): a fresh
 * date-stamped tag by default, which keeps every URL cacheable forever.
 */
function resolveBaseUrl(opts) {
  if (opts.baseUrl) return opts.baseUrl.replace(/\/+$/, '');
  if (opts.assets !== 'releases') return null;
  const repo = opts.repo ?? DEFAULT_REPO;
  const tag = opts.tag ?? `tracks-${dateStamp()}`;
  return `https://github.com/${repo}/releases/download/${tag}`;
}

function assetUrl(baseUrl, slug) {
  return baseUrl ? `${baseUrl}/${slug}.mp3` : `audio/${slug}.mp3`;
}

function dateStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

async function copySite(siteDir, outDir) {
  if (!(await exists(siteDir))) throw new Error(`site source not found at ${siteDir}`);
  await ensureDir(outDir);
  await cp(siteDir, outDir, { recursive: true });
}

function printCatalogue(planned, { outDir, bitrate, baseUrl, baseSeed }) {
  const pad = (v, n) => String(v).padEnd(n);
  log.info('');
  log.info(`  publish → ${outDir}`);
  log.info(`  ${planned.length} tracks, ${bitrate} kbps, ${baseUrl ? `assets: ${baseUrl}` : 'assets: local (relative URLs)'}`);
  log.info(`  base seed ${baseSeed}; each track draws from its own, derived from its slug`);
  log.info('');
  log.info(`    ${pad('slug', 38)}${pad('structure', 20)}${pad('style', 18)}${padL('dur', 10)}  ${padL('bpm', 5)}  ${padL('seed', 11)}  ${pad('key', 10)}  score`);
  for (const item of planned) {
    const { tempo } = item.timeline;
    log.info(
      `    ${pad(slugFor(item.preset, item.style), 38)}${pad(structureLabel(item.spec), 20)}` +
        `${pad(item.style, 18)}${padL(formatClock(item.timeline.totalSec), 10)}  ` +
        `${padL(tempo.bpm.toString(), 5)}  ${padL(item.spec.seed, 11)}  ${pad(item.key ?? keyLabel(item.style) ?? '—', 10)}  ${item.score ?? '—'}`
    );
  }
  log.info('');
  log.info('  dry run: nothing rendered, nothing written.');
  log.info('');
}

function padL(v, n) {
  return String(v).padStart(n);
}

function printSummary({ outDir, tracks, baseUrl, wrote }) {
  const total = tracks.reduce((n, t) => n + (t.audio?.bytes ?? 0), 0);
  log.info('');
  if (wrote) log.info(`  wrote ${path.join(outDir, 'tracks.json')}`);
  else log.info('  wrote the manifest to stdout (--json); files left as they were');
  log.info(`  ${tracks.length} tracks, ${formatBytes(total)} of audio`);
  if (baseUrl) log.info(`  audio URLs point at ${baseUrl}`);
  else log.info('  audio URLs are relative; open dist/index.html to preview, no upload needed');
  log.info('');
}

export function registerPublishCommand(program) {
  program
    .command('publish')
    .description('render the catalogue to a static site (dist/) with a tracks.json manifest')
    .option('-o, --out <dir>', 'output directory', 'dist')
    .option('--catalog <file>', 'JSON array of {preset, style} entries instead of the built-in set')
    .option('--matrix', 'publish every preset × genre (large)')
    .option('--seed <n>', 'base seed; each track derives its own from it and its slug', '1')
    .option('--bitrate <kbps>', 'web MP3 bitrate', '128')
    .option('--assets <mode>', 'releases | local', 'local')
    .option('--base-url <url>', 'Release asset base URL (implies --assets releases)')
    .option('--repo <owner/name>', 'GitHub repo for the default Release URL', DEFAULT_REPO)
    .option('--tag <tag>', 'Release tag for the default asset URL')
    .option('--no-timestamp', 'omit generatedAt so re-publishes are byte-identical')
    .option('--dry-run', 'list the catalogue and exit without rendering')
    .option('--json', 'print the manifest to stdout instead of writing it into dist/')
    .option('--force', 're-render tracks even when the MP3 already exists')
    .action(async (_options, command) => {
      process.exitCode = await publish(command);
    });
}
