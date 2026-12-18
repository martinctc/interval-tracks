/**
 * Does the query window position matter?
 *
 * generateMusic(fromBar, toBar) emits a pattern whose content sits at cycles
 * 0..(toBar-fromBar). MusicRenderer then queries it at absolute cycles
 * (begin - pad)..(end + pad), tens of cycles later. If queryArc clamps to the
 * pattern's span those slices are silent; if it repeats, the level and the bar
 * alignment both drift. Measured, not reasoned about.
 *
 * usage: node spike/p4-query.mjs <bars> [queryBegin] [queryEnd]
 */
import { parseSpec } from '../src/plan/schema.mjs';
import { buildTimeline } from '../src/plan/timeline.mjs';
import { generateMusic } from '../src/music/generate.mjs';
import { dirtSampleMap } from '../src/audio/dirt.mjs';
import { MusicRenderer } from '../src/music/render.mjs';

const fromBar = Number(process.argv[2] ?? 7);
const toBar = Number(process.argv[3] ?? 10);
const queryBegin = Number(process.argv[4] ?? 31.47);
const queryEnd = Number(process.argv[5] ?? 36.53);

const spec = parseSpec({ reps: 2, work: 45, rest: 15, style: 'techno', leadIn: 0 });
const timeline = buildTimeline(spec);
const samples = await dirtSampleMap();
const plan = generateMusic(timeline, { samples, seed: spec.seed, fromBar, toBar });

const renderer = await new MusicRenderer().start();
try {
  const page = await renderer.browser.newPage();
  await page.goto(renderer.url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__itmReady, null, { timeout: 120000 });
  await page.evaluate(() => window.__itmReady);

  for (const [label, b, e] of [
    ['in span   ', 0, toBar - fromBar],
    ['at slice 9', queryBegin, queryEnd],
  ]) {
    const r = await page.evaluate(
      ({ code, cps, endCycle, begin }) => window.__itmProfile({ code, cps, endCycle, begin }),
      { code: plan.code, cps: timeline.tempo.bpm.toNumber() / 240, endCycle: e, begin: b },
    );
    console.log(`${label}  cycles ${b}-${e}: ${r.haps} haps, ${r.onsets} onsets`);
  }
} finally {
  await renderer.stop?.();
}
