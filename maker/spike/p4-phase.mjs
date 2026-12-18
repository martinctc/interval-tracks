// How much of a slice is page load vs Strudel init vs the actual offline render?
import { createServer } from 'vite';
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSpec } from '../src/plan/schema.mjs';
import { buildTimeline } from '../src/plan/timeline.mjs';
import { defaultPreset } from '../src/plan/presets.mjs';
import { generateMusic } from '../src/music/generate.mjs';
import { dirtDir, dirtSampleMap } from '../src/audio/dirt.mjs';
import { Rat } from '../src/util/rational.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'music', 'harness');
const samples = await dirtSampleMap();
const spec = parseSpec(defaultPreset('sprint-30-15'));
const timeline = buildTimeline(spec);
const code = generateMusic(timeline, { samples, seed: spec.seed, fromBar: 0, toBar: 11 }).code;
const cps = Rat.of(128).div(240).toNumber();

const server = await createServer({ root, publicDir: dirtDir(), logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });

const variants = [
  ['with room  ', code],
  ['no room    ', code.replace(/\.room\([^)]*\)/g, '')],
  ['no decay  ', code.replace(/\.decay\([^)]*\)/g, '')],
  ['no room/decay', code.replace(/\.room\([^)]*\)/g, '').replace(/\.decay\([^)]*\)/g, '')],
];

for (const [label, c] of variants) {
  const page = await browser.newPage();
  let t = Date.now();
  await page.goto(url, { waitUntil: 'load' });
  const gotoMs = Date.now() - t;
  t = Date.now();
  await page.waitForFunction(() => window.__itmReady, null, { timeout: 120000 });
  await page.evaluate(() => window.__itmReady);
  const initMs = Date.now() - t;
  t = Date.now();
  await page.evaluate((a) => window.__itmRender(a), { code: c, cps, beginCycle: 0, endCycle: 11 });
  const renderMs = Date.now() - t;
  console.log(`${label} goto ${String(gotoMs).padStart(5)}ms | init ${String(initMs).padStart(4)}ms | render ${String(renderMs).padStart(6)}ms`);
  await page.close();
}

await browser.close();
await server.close();
