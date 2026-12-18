// Correct segmentation: asymmetric padding.
//   - first segment: no LEFT pad (nothing exists before cycle 0, and a left pad
//     would trigger notes that ring into t=0 which a continuous render omits)
//   - every segment: RIGHT pad, so tails survive the cut
//   - later segments: LEFT pad, so notes straddling the boundary are triggered
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'harness');
const BPM = 128;
const CPS = BPM / 4 / 60;
const SR = 44100;
const BPF = 4;
const SEG = 20;
const TOTAL = 40;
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

function analyse(a, b, label, fromSec = 0, toSec = Infinity) {
  const i0 = Math.max(0, Math.floor(fromSec * SR)) * BPF;
  const i1 = Math.min(a.length, b.length, Math.floor(toSec * SR) * BPF);
  let se = 0;
  let ss = 0;
  let diff = 0;
  for (let i = i0; i < i1; i++) {
    const s = ((a[i] << 24) >> 24) / 128;
    const e = s - ((b[i] << 24) >> 24) / 128;
    se += e * e;
    ss += s * s;
    if (e !== 0) diff++;
  }
  const n = (i1 - i0) / BPF;
  const snr = 10 * Math.log10(ss / (se || 1e-30));
  console.log(
    `  ${label.padEnd(26)} SNR ${snr.toFixed(1).padStart(7)} dB | err rms ${Math.sqrt(se / n).toExponential(2)} | ${diff} differing bytes`
  );
}

async function main() {
  const padSec = Number(process.argv[2] || 1);
  const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  const browser = await chromium.launch({ headless: true });
  try {
    const whole = await renderOn(browser, url, 0, TOTAL * CPS);

    const pad = padSec * CPS;
    const padB = Math.round(padSec * SR * BPF);
    const pieces = [];
    for (let i = 0; i * SEG < TOTAL; i++) {
      const b = i * SEG;
      const e = Math.min(TOTAL, (i + 1) * SEG);
      const left = i === 0 ? 0 : pad;
      const right = e === TOTAL ? 0 : pad;
      const raw = await renderOn(browser, url, b * CPS - left, e * CPS + right);
      pieces.push(raw.subarray(Math.round((left / CPS) * SR * BPF), raw.length - Math.round((right / CPS) * SR * BPF)));
    }
    const joined = Buffer.concat(pieces);
    console.log(`pad=${padSec}s  continuous=${whole.length}B segmented=${joined.length}B`);
    console.log('segmented vs continuous:');
    analyse(whole, joined, 'whole file');
    analyse(whole, joined, 'excluding first 0.5s', 0.5);
    analyse(whole, joined, 'seam window 18-22s', 18, 22);
    analyse(whole, joined, 'after seam 22-40s', 22);

    const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'out', 'spike');
    await mkdir(outDir, { recursive: true });
    await writeFile(path.join(outDir, 'asym-whole.raw'), whole);
    await writeFile(path.join(outDir, 'asym-seg.raw'), joined);
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error('FAILED:', e.message || e);
  process.exit(1);
});