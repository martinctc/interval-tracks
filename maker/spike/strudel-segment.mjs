// Validate the P4 segmentation strategy: render a continuous pattern as many
// short slices (absolute cycle ranges) on fresh pages, concatenate, and check
// the seams are musically seamless. Also tests whether re-calling initStrudel()
// in the same page avoids the cross-AudioContext error.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'harness');
const BPM = 128;
const CPS = BPM / 4 / 60;
const SEG = 20;
const N = 3;
const CODE = `
setcpm(${BPM / 4})
stack(
  note("c1").fast(4).s("sine").decay(0.09).gain(0.9),
  note("c2").fast(4).s("sawtooth").decay(0.05).lpf(500).gain(0.35),
  noise().fast(8).decay(0.02).hpf(9000).gain(0.12),
  note("c3 a2 f2 g2").s("triangle").decay(0.08).gain(0.25)
)`;

function wavFrames(buf) {
  const ch = buf.readUInt16LE(22);
  const bits = buf.readUInt16LE(34);
  const dataOff = 44;
  const dataSize = buf.readUInt32LE(40);
  return { ch, bits, dataOff, frames: dataSize / (ch * (bits / 8)) };
}

// Re-header a raw WAV body as a standalone WAV file.
function wrap(body, { ch, bits, sampleRate, frames }) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + body.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(ch, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * ch * (bits / 8), 28);
  header.writeUInt16LE(ch * (bits / 8), 32);
  header.writeUInt16LE(bits, 34);
  header.write('data', 36);
  header.writeUInt32LE(body.length, 40);
  return Buffer.concat([header, body]);
}

async function renderSegment(page, url, beginCycle, endCycle) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__itmReady, null, { timeout: 120000 });
  await page.evaluate(() => window.__itmReady);
  const r = await page.evaluate(
    ({ code, cps, beginCycle, endCycle }) => window.__itmRender({ code, cps, beginCycle, endCycle }),
    { code: CODE, cps: CPS, beginCycle, endCycle }
  );
  return Buffer.from(r.base64, 'base64');
}

async function main() {
  const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  const browser = await chromium.launch({ headless: true });
  try {
    const bodies = [];
    let info;
    const t0 = Date.now();
    for (let i = 0; i < N; i++) {
      const page = await browser.newPage();
      const buf = await renderSegment(page, url, i * SEG * CPS, (i + 1) * SEG * CPS);
      info = wavFrames(buf);
      bodies.push(buf.subarray(44));
      await page.close();
    }
    const wall = (Date.now() - t0) / 1000;
    const total = bodies.reduce((a, b) => a + b.length, 0);
    const joined = wrap(Buffer.concat(bodies), {
      ch: info.ch,
      bits: info.bits,
      sampleRate: 44100,
      frames: total / (info.ch * (info.bits / 8)),
    });
    const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'out', 'spike');
    await mkdir(outDir, { recursive: true });
    const outPath = path.join(outDir, 'segmented.wav');
    await writeFile(outPath, joined);
    console.log(`${N} x ${SEG}s segments in ${wall.toFixed(1)}s wall (${(N * SEG / wall).toFixed(1)}x realtime incl. page loads)`);
    console.log(`concatenated duration: ${(total / (info.ch * (info.bits / 8)) / 44100).toFixed(3)}s (expected ${N * SEG})`);
    console.log(`wrote ${outPath}`);

    // Seam continuity: compare energy either side of each internal boundary.
    const bytes = joined;
    const perFrame = info.ch * (info.bits / 8);
    const rms = (fromSec, toSec) => {
      const a = Math.floor(fromSec * 44100) * perFrame + 44;
      const b = Math.min(bytes.length, Math.floor(toSec * 44100) * perFrame + 44);
      let s = 0, n = 0;
      for (let i = a; i + 1 < b; i += 2) {
        const v = bytes.readInt16LE(i) / 32768;
        s += v * v;
        n++;
      }
      return n ? Math.sqrt(s / n) : 0;
    };
    for (let i = 1; i < N; i++) {
      const seam = i * SEG;
      const before = rms(seam - 0.25, seam);
      const after = rms(seam, seam + 0.25);
      console.log(
        `seam @${seam}s: rms before ${before.toFixed(4)} after ${after.toFixed(4)} ` +
          `ratio ${(after / before).toFixed(2)}`
      );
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