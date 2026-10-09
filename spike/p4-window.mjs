/**
 * Render single bar windows one at a time and report level.
 *
 * The per-slice table in p4-levels showed levels rising from 0.29 to 0.95 even
 * though the work-section code is structurally identical round to round. This
 * renders one window per fresh renderer so there is no cross-slice state at all,
 * which separates "this bar is louder" from "the renderer drifts".
 *
 * usage: node spike/p4-window.mjs <fromBar> <toBar> [...]
 */
import { parseSpec } from '../src/plan/schema.mjs';
import { buildTimeline } from '../src/plan/timeline.mjs';
import { generateMusic } from '../src/music/generate.mjs';
import { MusicRenderer } from '../src/music/render.mjs';
import { dirtSampleMap } from '../src/audio/dirt.mjs';
import { rms } from '../src/audio/dsp.mjs';

const windows = process.argv.slice(2).map((a) => a.split('-').map(Number));
if (!windows.length) windows.push([3, 6], [7, 10], [15, 18], [33, 36]);

const spec = parseSpec({ reps: 2, work: 45, rest: 15, style: 'techno', leadIn: 0 });
const timeline = buildTimeline(spec);
const samples = await dirtSampleMap();
const barSec = timeline.tempo.barSeconds.toNumber();

console.log('bars        kind      seconds   rms      peak');
for (const [fromBar, toBar] of windows) {
  const plan = generateMusic(timeline, { samples, seed: spec.seed, fromBar, toBar });
  const renderer = await new MusicRenderer().start();
  let buf;
  try {
    const r = await renderer.render({
      codeFor: () => plan.code,
      bpm: timeline.tempo.bpm,
      barSeconds: timeline.tempo.barSeconds,
      totalSec: timeline.tempo.barSeconds.mul(toBar - fromBar),
    });
    buf = r.buffer;
  } finally {
    await renderer.stop?.();
  }
  let peak = 0;
  for (let i = 0; i < buf.audio.length; i++) {
    const a = Math.abs(buf.audio[i]);
    if (a > peak) peak = a;
  }
  const secs = buf.audio.length / buf.channels / buf.sampling_rate;
  console.log(
    `${String(fromBar).padStart(2)}-${String(toBar).padEnd(3)} ` +
    `${plan.sections.map((s) => s.kind).join(',').padEnd(9)} ` +
    `${secs.toFixed(2).padStart(7)}  ${rms(buf).toFixed(4)}  ${peak.toFixed(4)}`,
  );
  console.log(`   (expected ${((toBar - fromBar) * barSec).toFixed(2)}s)`);
}
