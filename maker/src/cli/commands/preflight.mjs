import { existsSync } from 'node:fs';
import { ffmpegAvailable, ffmpegVersion } from '../../audio/ffmpeg.mjs';
import { paths } from '../../util/paths.mjs';
import { formatBytes } from '../../util/fs.mjs';
import { log } from '../../util/logger.mjs';

const KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';

async function checkNode() {
  const [major] = process.versions.node.split('.').map(Number);
  const ok = major >= 20;
  return {
    name: 'node',
    ok,
    detail: `v${process.versions.node}${ok ? '' : ' (need >= 20)'}`,
    fix: ok ? null : 'Install Node 20 or newer from https://nodejs.org',
  };
}

function checkFfmpeg() {
  if (!ffmpegAvailable()) {
    return {
      name: 'ffmpeg',
      ok: false,
      detail: 'no ffmpeg binary found',
      fix: 'Run: npm install  (ffmpeg-static downloads its binary on install)',
    };
  }
  return {
    name: 'ffmpeg',
    ok: true,
    detail: `${ffmpegVersion()} (bundled, no system install needed)`,
    fix: null,
  };
}

async function checkChromium() {
  let executablePath = null;
  try {
    const { chromium } = await import('playwright');
    executablePath = chromium.executablePath();
  } catch (err) {
    return { name: 'chromium', ok: false, detail: `playwright not loadable: ${err.message}`, fix: 'Run: npm install' };
  }
  const present = Boolean(executablePath) && existsSync(executablePath);
  return {
    name: 'chromium',
    ok: present,
    detail: present ? executablePath : `not installed (expected at ${executablePath})`,
    fix: present ? null : 'Run: npx playwright install chromium',
  };
}

async function checkKokoroCache() {
  const modelDir = `${paths.modelCache()}\\${KOKORO_MODEL.replaceAll('/', '\\')}`;
  const weights = `${modelDir}\\onnx\\model_quantized.onnx`;
  if (!existsSync(weights)) {
    return {
      name: 'kokoro',
      ok: false,
      warn: true,
      detail: 'model weights not cached',
      fix: 'Run: itm voices warm   (one-time ~90 MB download, then offline)',
    };
  }
  const { stat } = await import('node:fs/promises');
  const { size } = await stat(weights);
  return {
    name: 'kokoro',
    ok: true,
    detail: `weights cached (${formatBytes(size)})`,
    note: 'Cache lives inside node_modules — `rm -rf node_modules` forces a re-download',
  };
}

async function checkContent() {
  const seed = paths.catalogueSeed();
  const live = paths.catalogue();
  const hasSeed = existsSync(seed);
  const hasLive = existsSync(live);
  return {
    name: 'catalogue',
    ok: hasLive || hasSeed,
    detail: hasLive ? 'content/catalogue.json' : hasSeed ? 'content/catalogue.seed.json (seed only)' : 'missing',
    fix: hasLive || hasSeed ? null : 'Restore content/catalogue.seed.json',
  };
}

async function checkDirtKit() {
  const { cachedVoices, DIRT_PACK, dirtComplete } = await import('../../audio/dirt.mjs');
  const have = cachedVoices();
  const total = Object.keys(DIRT_PACK).length;
  if (dirtComplete()) {
    return { name: 'drums', ok: true, detail: `dirt-samples cached (${have.length}/${total} voices)` };
  }
  return {
    name: 'drums',
    ok: true,
    warn: true,
    detail: `dirt-samples ${have.length ? `${have.length}/${total}` : 'not cached'}`,
    fix: 'Fetched on first render that needs music (~426 KB). Use --drums synth for no network.',
  };
}

const SYMBOL = { ok: 'OK  ', fail: 'FAIL', warn: 'WARN' };

export async function preflight() {
  const checks = [
    await checkNode(),
    checkFfmpeg(),
    await checkChromium(),
    await checkKokoroCache(),
    await checkDirtKit(),
    await checkContent(),
  ];

  log.info('itm preflight\n');
  for (const check of checks) {
    const symbol = check.ok ? (check.warn ? SYMBOL.warn : SYMBOL.ok) : SYMBOL.fail;
    log.info(`  [${symbol}] ${check.name.padEnd(10)} ${check.detail}`);
    if (!check.ok && check.fix) log.info(`           -> ${check.fix}`);
    if (check.ok && check.note) log.info(`           note: ${check.note}`);
  }

  const blocking = checks.filter((c) => !c.ok && !c.warn);
  const warnings = checks.filter((c) => !c.ok && c.warn);

  log.info('');
  if (blocking.length) {
    log.error(`${blocking.length} blocking problem(s): ${blocking.map((c) => c.name).join(', ')}`);
    return 1;
  }
  if (warnings.length) {
    log.warn(`${warnings.length} warning(s) — the first run of the relevant command will fetch these.`);
    return 0;
  }
  log.info('All checks passed.');
  return 0;
}
