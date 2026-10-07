// P0.1 follow-up: how does renderPatternAudio behave as render length grows,
// and does a fresh page avoid the cross-AudioContext error seen when re-rendering
// in the same page?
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
  noise().fast(8).decay(0.02).hpf(9000).gain(0.12),
  note("c3 a2 f2 g2").s("triangle").decay(0.08).gain(0.25)
)
`;

async function main() {
  const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;

  const browser = await chromium.launch({ headless: true });
  try {
    for (const seconds of [30, 120, 300]) {
      const page = await browser.newPage();
      const errors = [];
      page.on('console', (m) => {
        const t = m.text();
        if (/error|Error/.test(t)) errors.push(t.slice(0, 120));
      });
      page.on('pageerror', (e) => errors.push(e.message.slice(0, 120)));
      await page.goto(url, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__itmReady, null, { timeout: 120000 });
      await page.evaluate(() => window.__itmReady);

      const heapMb = await page.evaluate(() => (performance.memory?.usedJSHeapSize ?? 0) / 1048576);
      const t0 = Date.now();
      let bytes = 0;
      try {
        const r = await page.evaluate(
          ({ code, cps, endCycle }) => window.__itmRender({ code, cps, beginCycle: 0, endCycle }),
          { code: CODE, cps: CPS, endCycle: seconds * CPS }
        );
        bytes = r.bytes;
      } catch (err) {
        console.log(`${seconds}s: FAILED ${err.message.split('\n')[0]}`);
        await page.close();
        continue;
      }
      const secs = (Date.now() - t0) / 1000;
      const expected = seconds * 44100 * 2 * 2 + 44;
      const realtime = seconds / secs;
      console.log(
        `${String(seconds).padStart(4)}s -> ${(bytes / 1048576).toFixed(1)}MB ` +
          `(expected ${(expected / 1048576).toFixed(1)}MB) in ${secs.toFixed(1)}s ` +
          `= ${realtime.toFixed(1)}x realtime | jsHeapAfterInit ${heapMb.toFixed(0)}MB | errors: ${errors.length}`
      );
      if (errors.length) console.log(`       first error: ${errors[0]}`);
      await page.close();
    }
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error('FAILED:', e.message || e);
  process.exit(1);
});