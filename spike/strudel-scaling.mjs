// Isolate the super-linear render cost. Fresh browser per duration so runs cannot
// contaminate each other.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'harness');
const BPM = 128;
const CPS = BPM / 4 / 60;

const VARIANTS = {
  full: `
setcpm(${BPM / 4})
stack(
  note("c1").fast(4).s("sine").decay(0.09).gain(0.9),
  note("c2").fast(4).s("sawtooth").decay(0.05).lpf(500).gain(0.35),
  noise().fast(8).decay(0.02).hpf(9000).gain(0.12),
  note("c3 a2 f2 g2").s("triangle").decay(0.08).gain(0.25)
)`,
  dry: `setcpm(${BPM / 4})
note("c1").fast(4).s("sine").decay(0.09).gain(0.9)`,
};

async function main() {
  const durations = [20, 40, 60, 90].map(Number);
  const variant = process.argv[2] || 'full';
  const code = VARIANTS[variant];
  if (!code) throw new Error(`unknown variant ${variant}`);

  const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  console.log(`variant=${variant}`);

  for (const seconds of durations) {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message.slice(0, 100)));
      await page.goto(url, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__itmReady, null, { timeout: 120000 });
      await page.evaluate(() => window.__itmReady);
      const t0 = Date.now();
      let bytes = 0;
      let failed = false;
      try {
        const r = await page.evaluate(
          ({ code, cps, endCycle }) => window.__itmRender({ code, cps, beginCycle: 0, endCycle }),
          { code, cps: CPS, endCycle: seconds * CPS }
        );
        bytes = r.bytes;
      } catch {
        failed = true;
      }
      const secs = (Date.now() - t0) / 1000;
      if (failed) console.log(`${String(seconds).padStart(4)}s -> FAILED (crash/OOM) after ${secs.toFixed(0)}s`);
      else
        console.log(
          `${String(seconds).padStart(4)}s -> ${secs.toFixed(1)}s wall = ${(seconds / secs).toFixed(2)}x realtime` +
            ` | ${(bytes / 1048576).toFixed(1)}MB | errors ${errors.length}`
        );
    } finally {
      await browser.close().catch(() => {});
    }
  }
  await server.close().catch(() => {});
}

main().catch((e) => {
  console.error('FAILED:', e.message || e);
  process.exit(1);
});