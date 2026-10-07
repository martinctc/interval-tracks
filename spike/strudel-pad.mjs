// Fix for the seam artefact: render each segment with a time pad on both sides
// (so notes straddling a boundary are fully triggered), then trim the pad off.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'harness');
const BPM = 128;
const CPS = BPM / 4 / 60;
const SR = 44100;
const BYTES_PER_FRAME = 4;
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
  console.log(`${label}: ${diff}/${n} differ (${((diff / n) * 100).toFixed(4)}%), max ${maxDiff}`);
  return diff;
}

async function main() {
  const padSec = Number(process.argv[2] || 1);
  const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  const browser = await chromium.launch({ headless: true });
  try {
    const whole = await renderOn(browser, url, 0, 40 * CPS);

    const pad = padSec * CPS;
    const padBytes = Math.round((padSec * SR) * BYTES_PER_FRAME);
    const segs = [];
    for (const [b, e] of [
      [0, 20],
      [20, 40],
    ]) {
      const raw = await renderOn(browser, url, b * CPS - pad, e * CPS + pad);
      segs.push(raw.subarray(padBytes, raw.length - padBytes));
    }
    const joined = Buffer.concat(segs);
    console.log(`pad=${padSec}s  continuous=${whole.length}B  segmented=${joined.length}B`);
    const diff = cmp('padded segmented vs continuous', whole, joined);

    // Also try an oversized pad to see whether it converges to LSB-only noise.
    const bigPad = 2;
    const bigPadBytes = Math.round((bigPad * SR) * BYTES_PER_FRAME);
    const segs2 = [];
    for (const [b, e] of [
      [0, 20],
      [20, 40],
    ]) {
      const raw = await renderOn(browser, url, b * CPS - bigPad * CPS, e * CPS + bigPad * CPS);
      segs2.push(raw.subarray(bigPadBytes, raw.length - bigPadBytes));
    }
    cmp(`padded(${bigPad}s) segmented vs continuous`, whole, Buffer.concat(segs2));
    console.log(diff < 200 ? 'PAD FIX WORKS (residual is LSB noise)' : 'STILL DIFFERENT');
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error('FAILED:', e.message || e);
  process.exit(1);
});