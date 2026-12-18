/**
 * Why are relief and build louder than work?
 *
 * Measured per bar: work 0.36, relief 0.94, build 0.93 - while relief carries two
 * elements at -8 and -20 dB against work's four at up to 0.95. Gain arithmetic
 * says relief should be far quieter, so the level is coming from somewhere the
 * per-line numbers do not show.
 *
 * This renders one section kind in isolation and strips elements one at a time,
 * which is the only way to attribute it. The `.late()` the generator appends for
 * windowed output is stripped too, so each window plays from cycle 0.
 *
 * usage: node spike/p4-isolate.mjs <kind>
 */
import { parseSpec } from '../src/plan/schema.mjs';
import { buildTimeline } from '../src/plan/timeline.mjs';
import { generateMusic } from '../src/music/generate.mjs';
import { getStyle } from '../src/music/generate.mjs';
import { MusicRenderer } from '../src/music/render.mjs';
import { dirtSampleMap } from '../src/audio/dirt.mjs';
import { rms } from '../src/audio/dsp.mjs';

const kind = process.argv[2] ?? 'relief';
const spec = parseSpec({ reps: 2, work: 45, rest: 15, style: 'techno', leadIn: 0 });
const timeline = buildTimeline(spec);
const samples = await dirtSampleMap();
const style = getStyle('techno');

const ctx = { barIndex: 4, barInSection: 2, barsInSection: 6, degree: 1, seedIndex: 4 };
const { drums, bass, chords } = style.section(kind, ctx);

const variants = [
  ['as generated', [...drums, ...bass, ...chords]],
  ['drums only', drums],
  ['bass only', bass],
  ['chords only', chords],
  ['nothing', []],
];

console.log(`${kind}: ${drums.length} drum, ${bass.length} bass, ${chords.length} chord lines\n`);
for (const part of [...drums, ...bass, ...chords]) console.log(`  ${part}`);

for (const [label, parts] of variants) {
  const clean = parts.filter(Boolean);
  if (!clean.length && label !== 'nothing') continue;
  const body = clean.length === 1 ? clean[0] : `stack(${clean.join(', ')})`;
  const code = [
    `setcpm(${timeline.tempo.bpm.toString()} / 4)`,
    `samples({${Object.entries(samples).map(([id, f]) => `${id}: '${f}'`).join(', ')}})`,
    `${body}.room(${kind === 'work' || kind === 'drop' ? 0.3 : 0.2}).replicate(4)`,
  ].join('\n');

  const renderer = await new MusicRenderer().start();
  let level;
  try {
    const r = await renderer.render({
      codeFor: () => code,
      bpm: timeline.tempo.bpm,
      barSeconds: timeline.tempo.barSeconds,
      totalSec: timeline.tempo.barSeconds.mul(4),
    });
    level = rms(r.buffer).toFixed(4);
  } catch (err) {
    level = `FAILED: ${err.message.slice(0, 90)}`;
  } finally {
    await renderer.stop?.();
  }
  console.log(`${label.padEnd(14)} rms ${level}`);
}
