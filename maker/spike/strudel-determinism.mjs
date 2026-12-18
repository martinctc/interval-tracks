// Two identical renders in fresh pages: are they bit-identical?
// If no, Strudel has unseeded randomness (reverb impulse, etc.) and we must
// work around it. If yes, the earlier diff came from segment boundaries.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'harness');
const BPM = 128;
const CPS = BPM / 4 / 60;
const CODE = `
setcpm(${BPM / 4})
stack(
  note("c1").fast(4).s("sine").decay(0.09).gain(0.9),
  note("c2").fast(4).s("sawtooth").decay(0.05).lpf(500).gain(0.35),
  note("c3 a2 f2 g2").s("triangle").decay(0.08).gain(0.25)
)`;

async function renderOn(browser, url, beginCycle, endCycle) {
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__itmReady, null, { timeout: 120000 });
  await page.evaluate(() => window.__itmReady);
  const r = await page.evaluate(
    ({ code, cps, beginCycle, endCycle }) => window.__itmRender({ code, cps, beginCycle, endCycle }),
    { code: CODE, cps: CPS, beginCycle, endCycle }
  );
  await page.close();
  return Buffer.from(r.base64, 'base64').subarray(44);
}

function cmp(label, a, b) {
  const n = Math.min(a.length, b.length);
  let diff = 0;
  let maxDiff = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d) diff++;
    if (d > maxDiff) maxDiff = d;
  }
  console.log(`${label}: ${diff}/${n} bytes differ (${((diff / n) * 100).toFixed(3)}%), max ${maxDiff}`);
}

async function main() {
  const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  const browser = await chromium.launch({ headless: true });
  try {
    const r1 = await renderOn(browser, url, 0, 20 * CPS);
    const r2 = await renderOn(browser, url, 0, 20 * CPS);
    cmp('same range, two fresh pages', r1, r2);

    const r3 = await renderOn(browser, url, 20 * CPS, 40 * CPS);
    const r4 = await renderOn(browser, url, 20 * CPS, 40 * CPS);
    cmp('segment 2, two fresh pages ', r3, r4);

    const s1 = await renderOn(browser, url, 0, 40 * CPS);
    cmp('0-40 continuous vs 0-40 again', s1, await renderOn(browser, url, 0, 40 * CPS));
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error('FAILED:', e.message || e);
  process.exit(1);
});