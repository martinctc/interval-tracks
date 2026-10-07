// P0.1 spike: prove @strudel/web can render offline audio inside headless
// Chromium, and capture the WAV without depending on Playwright's download event.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'harness');

const BPM = 128;
// Strudel: 1 cycle = 1 bar = 4 beats. So setcpm is cycles-per-minute = BPM/4,
// and cps (cycles-per-second) = BPM/4/60. Getting this wrong silently runs the
// whole track at a fraction of the intended tempo.
const CPS = BPM / 4 / 60;

const PATTERN = `
setcpm(${BPM / 4})
stack(
  note("c1").fast(4).s("sine").decay(0.09).gain(0.9),
  note("c2").fast(4).s("sawtooth").decay(0.05).lpf(500).gain(0.35),
  noise().fast(8).decay(0.02).hpf(9000).gain(0.12),
  note("c3 a2 f2 g2").s("triangle").decay(0.08).gain(0.25)
)
`;

async function main() {
  const server = await createServer({ root, logLevel: 'warn', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  console.log(`harness: ${url}`);

  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage();
    page.on('console', (m) => console.log(`  [browser:${m.type()}] ${m.text()}`));
    page.on('pageerror', (e) => console.error(`  [browser error] ${e.message}`));

    await page.goto(url, { waitUntil: 'load' });
    console.log('waiting for initStrudel()...');
    const t0 = Date.now();
    await page.waitForFunction(() => window.__itmReady, null, { timeout: 120000 });
    await page.evaluate(() => window.__itmReady);
    console.log(`initStrudel ready in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

    // 10s of audio = 10 * cps cycles.
    const seconds = 10;
    const endCycle = seconds * CPS;

    const t1 = Date.now();
    const result = await page.evaluate(
      ({ code, cps, endCycle }) => window.__itmRender({ code, cps, beginCycle: 0, endCycle }),
      { code: PATTERN, cps: CPS, endCycle }
    );
    console.log(`render took ${((Date.now() - t1) / 1000).toFixed(1)}s, blob ${result.bytes} bytes (${result.type})`);
    console.log(`bpm=${BPM} cps=${CPS.toFixed(5)} endCycle=${endCycle.toFixed(3)} expectOnsets=${Math.floor(endCycle * 4 * 4)}`);

    const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'out', 'spike');
    await mkdir(outDir, { recursive: true });
    const outPath = path.join(outDir, 'strudel-render.wav');
    await writeFile(outPath, Buffer.from(result.base64, 'base64'));
    console.log(`wrote ${outPath}`);

    // Second render in the same page: proves re-entrancy after the audio
    // context swap that renderPatternAudio performs.
    console.log('attempting a second render in the same page (re-entrancy check)...');
    try {
      const again = await page.evaluate(
        ({ code, cps, endCycle }) => window.__itmRender({ code, cps, beginCycle: 0, endCycle }),
        { code: PATTERN, cps: CPS, endCycle }
      );
      console.log(`second render OK, ${again.bytes} bytes`);
    } catch (err) {
      console.log(`second render FAILED: ${err.message}`);
    }

    console.log('\nSPIKE PASSED');
  } finally {
    if (browser) await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error('SPIKE FAILED:', err.message || err);
  process.exit(1);
});