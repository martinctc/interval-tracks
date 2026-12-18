// Definitive segmentation test: a 40s pattern rendered as one continuous call
// must equal the same 40s rendered as two 20s slices, sample for sample.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'harness');
const BPM = 128;
const CPS = BPM / 4 / 60;
const WITH_NOISE = `
setcpm(${BPM / 4})
stack(
  note("c1").fast(4).s("sine").decay(0.09).gain(0.9),
  note("c2").fast(4).s("sawtooth").decay(0.05).lpf(500).gain(0.35),
  noise().fast(8).decay(0.02).hpf(9000).gain(0.12),
  note("c3 a2 f2 g2").s("triangle").decay(0.08).gain(0.25)
)`;
const NO_NOISE = `
setcpm(${BPM / 4})
stack(
  note("c1").fast(4).s("sine").decay(0.09).gain(0.9),
  note("c2").fast(4).s("sawtooth").decay(0.05).lpf(500).gain(0.35),
  note("c3 a2 f2 g2").s("triangle").decay(0.08).gain(0.25)
)`;
const CODE = process.argv[2] === 'nonoise' ? NO_NOISE : WITH_NOISE;

async function renderOn(page, url, beginCycle, endCycle) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__itmReady, null, { timeout: 120000 });
  await page.evaluate(() => window.__itmReady);
  const r = await page.evaluate(
    ({ code, cps, beginCycle, endCycle }) => window.__itmRender({ code, cps, beginCycle, endCycle }),
    { code: CODE, cps: CPS, beginCycle, endCycle }
  );
  return Buffer.from(r.base64, 'base64').subarray(44);
}

async function main() {
  const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  const browser = await chromium.launch({ headless: true });
  try {
    const whole = await renderOn(await browser.newPage(), url, 0, 40 * CPS);
    const a = await renderOn(await browser.newPage(), url, 0, 20 * CPS);
    const b = await renderOn(await browser.newPage(), url, 20 * CPS, 40 * CPS);
    const joined = Buffer.concat([a, b]);

    console.log(`continuous ${whole.length} bytes | segmented ${joined.length} bytes`);
    let maxDiff = 0;
    let diffSamples = 0;
    const n = Math.min(whole.length, joined.length);
    for (let i = 0; i < n; i++) {
      const d = Math.abs(whole[i] - joined[i]);
      if (d > 0) diffSamples++;
      if (d > maxDiff) maxDiff = d;
    }
    console.log(`compared ${n} bytes: ${diffSamples} differ, max abs diff ${maxDiff}`);

    const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'out', 'spike');
    await mkdir(outDir, { recursive: true });
    await writeFile(path.join(outDir, 'seg-compare-whole.raw'), whole);
    console.log(maxDiff === 0 && diffSamples === 0 ? 'SEGMENTATION IS LOSSLESS' : 'SEGMENTATION DIFFERS');
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error('FAILED:', e.message || e);
  process.exit(1);
});