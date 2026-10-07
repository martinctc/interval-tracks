// Which voice makes render cost blow up? Single duration, fresh browser per variant.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'harness');
const BPM = 128;
const CPS = BPM / 4 / 60;
const bar = (body) => `setcpm(${BPM / 4})\nstack(\n${body}\n)`;

const VARIANTS = {
  kick: bar('  note("c1").fast(4).s("sine").decay(0.09).gain(0.9)'),
  saw: bar('  note("c1").fast(4).s("sawtooth").decay(0.09).gain(0.9)'),
  triangle: bar('  note("c1").fast(4).s("triangle").decay(0.09).gain(0.9)'),
  square: bar('  note("c1").fast(4).s("square").decay(0.09).gain(0.9)'),
  sine_lpf: bar('  note("c1").fast(4).s("sine").decay(0.09).lpf(500).gain(0.9)'),
  sine_hpf: bar('  note("c1").fast(4).s("sine").decay(0.09).hpf(500).gain(0.9)'),
  noise: bar('  noise().fast(8).decay(0.02).gain(0.9)'),
  noise_hpf: bar('  noise().fast(8).decay(0.02).hpf(9000).gain(0.9)'),
  two_sines: bar('  note("c1").fast(4).s("sine").decay(0.09).gain(0.9),\n  note("c2").fast(4).s("sine").decay(0.05).gain(0.4)'),
  full: bar('  note("c1").fast(4).s("sine").decay(0.09).gain(0.9),\n  note("c2").fast(4).s("sawtooth").decay(0.05).lpf(500).gain(0.35),\n  noise().fast(8).decay(0.02).hpf(9000).gain(0.12),\n  note("c3 a2 f2 g2").s("triangle").decay(0.08).gain(0.25)'),
  full_nofilter: bar('  note("c1").fast(4).s("sine").decay(0.09).gain(0.9),\n  note("c2").fast(4).s("sawtooth").decay(0.05).gain(0.35),\n  noise().fast(8).decay(0.02).gain(0.12),\n  note("c3 a2 f2 g2").s("triangle").decay(0.08).gain(0.25)'),
};

async function main() {
  const seconds = Number(process.argv[2] || 60);
  const only = process.argv[3];
  const names = only ? only.split(',') : Object.keys(VARIANTS);
  const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  console.log(`duration=${seconds}s cps=${CPS.toFixed(5)}\n`);
  for (const name of names) {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(url, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__itmReady, null, { timeout: 120000 });
      await page.evaluate(() => window.__itmReady);
      const t0 = Date.now();
      try {
        await page.evaluate(
          ({ code, cps, endCycle }) => window.__itmRender({ code, cps, beginCycle: 0, endCycle }),
          { code: VARIANTS[name], cps: CPS, endCycle: seconds * CPS }
        );
        const s = (Date.now() - t0) / 1000;
        console.log(`${name.padEnd(14)} ${s.toFixed(1).padStart(7)}s = ${(seconds / s).toFixed(2).padStart(8)}x realtime`);
      } catch {
        console.log(`${name.padEnd(14)} CRASHED after ${((Date.now() - t0) / 1000).toFixed(0)}s`);
      }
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