// Why is the real arrangement so much slower than the P0 spike pattern?
// P0 measured 1.6s for 20s of a 4-voice synth pattern. The real one has samples,
// more voices, and .room(). Isolate which.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'music', 'harness');
const { dirtDir } = await import('../src/audio/dirt.mjs');

const SAMPLES = `samples({bd: 'BD0050.WAV', cp: 'HANDCLP0.wav', hh: 'HT50.WAV', oh: 'OH50.WAV', rim: 'SD0050.WAV', perc: 'LT50.WAV'})`;
const KICK = `s("0 ~ ~ ~ 0 ~ ~ ~ 0 ~ ~ ~ 0 ~").gain(0.95)`;
const HATS = `s("0 ~ 0 ~ 0 ~ 0 ~ 0 ~ 0 ~ 0 ~ 0 ~").gain(0.34)`;
const BASS = `note("a2 ~ d3 ~ f3 ~ ~ a2").fast(2).s("sawtooth").decay(0.12).lpf(420).gain(0.5)`;
const CHORD = `note("a4 c5 e5").s("square").decay(0.09).lpf(2400).gain(0.16)`;
const HATSOH = `s("~ ~ oh ~ ~ ~ oh ~").gain(0.2)`;

const CASES = {
  'kick only (no samples)': `setcpm(32)\nstack(${KICK.replace('s(', 's("bd*4") && ')})`,
  'kick via sample': `setcpm(32)\n${SAMPLES}\n${KICK}`,
  'kick + hats': `setcpm(32)\n${SAMPLES}\nstack(${KICK}, ${HATS})`,
  'kick+hats+bass': `setcpm(32)\n${SAMPLES}\nstack(${KICK}, ${HATS}, ${BASS})`,
  'kick+hats+oh': `setcpm(32)\n${SAMPLES}\nstack(${KICK}, ${HATS}, ${HATSOH})`,
  'full, no room': `setcpm(32)\n${SAMPLES}\nstack(${KICK}, ${HATS}, ${HATSOH}, ${BASS}, ${CHORD})`,
  'full, room on stack': `setcpm(32)\n${SAMPLES}\nstack(${KICK}, ${HATS}, ${HATSOH}, ${BASS}, ${CHORD}).room(0.3)`,
  'full, room per layer': `setcpm(32)\n${SAMPLES}\nstack(${KICK}.room(0.3), ${HATS}.room(0.3), ${HATSOH}.room(0.3), ${BASS}.room(0.3), ${CHORD}.room(0.3))`,
};

const CYCLES = 11;
const CPS = 32 / 60;

const server = await createServer({ root, publicDir: dirtDir(), logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });

for (const [label, code] of Object.entries(CASES)) {
  const page = await browser.newPage();
  try {
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__itmReady, null, { timeout: 120000 });
    await page.evaluate(() => window.__itmReady);
    const t0 = Date.now();
    await page.evaluate((a) => window.__itmRender(a), { code, cps: CPS, beginCycle: 0, endCycle: CYCLES });
    const ms = Date.now() - t0;
    const audioSec = (CYCLES * 60) / 32;
    console.log(`${label.padEnd(24)} ${(ms / 1000).toFixed(1).padStart(7)}s for ${audioSec.toFixed(1)}s audio = ${(audioSec / (ms / 1000)).toFixed(2)}x realtime`);
  } catch (err) {
    console.log(`${label.padEnd(24)} FAILED ${err.message.split('\n')[0].slice(0, 80)}`);
  }
  await page.close();
}

await browser.close();
await server.close();