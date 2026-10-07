// Decision metric: is the segmented-vs-continuous difference audible?
// Report error SNR in dB, plus where in the timeline the error sits.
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

function analyse(a, b, label) {
  const n = Math.min(a.length, b.length);
  let se = 0;
  let ss = 0;
  let peak = 0;
  const bucket = new Map();
  for (let i = 0; i < n; i++) {
    const s = ((a[i] << 24) >> 24) / 128;
    const e = s - ((b[i] << 24) >> 24) / 128;
    se += e * e;
    ss += s * s;
    if (Math.abs(e) > peak) peak = Math.abs(e);
    if (e !== 0) {
      const sec = Math.floor((i / BPF / SR) * 2) * 0.5;
      bucket.set(sec, (bucket.get(sec) || 0) + 1);
    }
  }
  const snr = 10 * Math.log10(ss / (se || 1e-30));
  console.log(`${label}\n  signal rms ${(Math.sqrt(ss / (n / BPF))).toFixed(5)} | error rms ${(Math.sqrt(se / (n / BPF))).toFixed(7)}`);
  console.log(`  error SNR: ${snr.toFixed(1)} dB | error peak ${peak.toFixed(5)} (${(20 * Math.log10(peak || 1e-9)).toFixed(1)} dBFS)`);
  const worst = [...bucket.entries()].sort((x, y) => y[1] - x[1]).slice(0, 6);
  console.log(`  worst 0.5s buckets (sec: differing bytes): ${worst.map(([k, v]) => `${k}:${v}`).join(' ')}`);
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
    const padBytes = Math.round(padSec * SR * BPF);
    const segs = [];
    for (const [b, e] of [
      [0, 20],
      [20, 40],
    ]) {
      const raw = await renderOn(browser, url, b * CPS - pad, e * CPS + pad);
      segs.push(raw.subarray(padBytes, raw.length - padBytes));
    }
    analyse(whole, Buffer.concat(segs), `unpadded-free segmented (pad ${padSec}s) vs continuous:`);

    const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'out', 'spike');
    await mkdir(outDir, { recursive: true });
    await writeFile(path.join(outDir, 'pad-a-whole.raw'), whole);
    await writeFile(path.join(outDir, 'pad-b-seg.raw'), Buffer.concat(segs));
    console.log('\nwrote out/spike/pad-a-whole.raw and pad-b-seg.raw for listening');
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error('FAILED:', e.message || e);
  process.exit(1);
});