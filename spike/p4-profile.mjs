// Time the real generated code: how much is evaluate() versus queryArc()?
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
const full = generateMusic(timeline, { samples, seed: spec.seed });

const CYCLES = 11;
const CPS = Rat.of(128).div(240).toNumber();

const server = await createServer({ root, publicDir: dirtDir(), logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });

const variants = [
  ['whole track', full.code],
  ['slice 0-11', generateMusic(timeline, { samples, seed: spec.seed, fromBar: 0, toBar: 11 }).code],
  ['slice 0-11 no room', generateMusic(timeline, { samples, seed: spec.seed, fromBar: 0, toBar: 11 }).code.replace(/\.room\([^)]*\)/g, '')],
  ['slice 0-11 no replicate', generateMusic(timeline, { samples, seed: spec.seed, fromBar: 0, toBar: 11 }).code.replace(/\.replicate\(\d+\)/g, '')],
];

for (const [label, code] of variants) {
  const page = await browser.newPage();
  try {
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__itmReady, null, { timeout: 120000 });
    await page.evaluate(() => window.__itmReady);
    const r = await page.evaluate((a) => window.__itmProfile(a), { code, cps: CPS, endCycle: CYCLES });
    console.log(
      `${label.padEnd(16)} code ${(code.length / 1024).toFixed(1).padStart(5)}KB | evaluate ${r.evaluateMs.toFixed(0).padStart(6)}ms | queryArc ${r.queryMs.toFixed(0).padStart(7)}ms | haps ${r.haps} onsets ${r.onsets}`
    );
  } catch (err) {
    console.log(`${label.padEnd(16)} FAILED ${err.message.split('\n')[0].slice(0, 80)}`);
  }
  await page.close();
}

await browser.close();
await server.close();