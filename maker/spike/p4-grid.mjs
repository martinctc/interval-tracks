/**
 * Which mini-notation sequences land off the bar grid?
 *
 * "Sounds like experimental off-beat techno" is a subdivision complaint, and in
 * Strudel a sequence of N tokens spans one cycle = one 4/4 bar, so its steps are
 * 4/N beats apart. N=4, 8, 2, 16 are even divisions of the beat; N=3 is a
 * triplet, N=6 a triplet too, N=5 a quintuplet. Those sit against a
 * four-on-the-floor kick and read as deliberately syncopated - which is exactly
 * what "off-beat" means when someone describes it.
 *
 * usage: node spike/p4-grid.mjs
 */
import { parseSpec } from '../src/plan/schema.mjs';
import { buildTimeline } from '../src/plan/timeline.mjs';
import { generateMusic } from '../src/music/generate.mjs';
import { dirtSampleMap } from '../src/audio/dirt.mjs';

const spec = parseSpec({ reps: 1, work: 45, rest: 15, style: 'techno', leadIn: 0 });
const timeline = buildTimeline(spec);
const samples = await dirtSampleMap();

const EVEN = new Set([1, 2, 4, 8, 16, 32]);

for (const style of ['techno', 'house', 'dnb']) {
  const s = parseSpec({ reps: 1, work: 45, rest: 15, style, leadIn: 0 });
  const code = generateMusic(buildTimeline(s), { samples, seed: 1 }).code;
  const seen = new Map();
  for (const m of code.matchAll(/(?:s|note)\("([^"]*)"\)/g)) if (!seen.has(m[1])) seen.set(m[1], m[0]);

  console.log(`\n=== ${style} ===`);
  console.log('tokens  step      pattern');
  for (const [pattern] of seen) {
    // `[a4 c5 e5]` is one step holding a stacked chord, so collapse it before counting.
    const n = pattern.replace(/\[[^\]]*\]/g, '~').split(/\s+/).filter(Boolean).length;
    const step = 4 / n;
    const off = !EVEN.has(n);
    console.log(
      `${String(n).padStart(6)}  ${step.toFixed(3).padStart(6)}b  ${pattern.slice(0, 32).padEnd(34)}${off ? '  OFF-GRID' : ''}`,
    );
  }
}
void timeline;