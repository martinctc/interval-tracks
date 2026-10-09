/**
 * What can the generated code actually contain?
 *
 * @strudel/web is loaded whole, so in principle every Strudel control is
 * available. "In principle" is not evidence, and a melodic line that fails to
 * parse only shows up as "Unexpected token" pointing at a column in the middle of
 * an arrangement. So each candidate is evaluated and rendered on its own, and
 * the ones that work become the vocabulary offered to hand-authored scores.
 *
 * usage: node spike/p4-vocab.mjs
 */
import { parseSpec } from '../src/plan/schema.mjs';
import { buildTimeline } from '../src/plan/timeline.mjs';
import { generateMusic } from '../src/music/generate.mjs';
import { MusicRenderer } from '../src/music/render.mjs';
import { dirtSampleMap } from '../src/audio/dirt.mjs';
import { rms } from '../src/audio/dsp.mjs';

const spec = parseSpec({ reps: 2, work: 45, rest: 15, style: 'techno', leadIn: 0 });
const timeline = buildTimeline(spec);
const bpm = timeline.tempo.bpm.toString();
const samples = await dirtSampleMap();
const sampleStmt = `samples({${Object.entries(samples).map(([id, f]) => `${id}: '${f}'`).join(', ')})`;

const candidates = [
  ['drums: sample', `s("bd bd bd bd")`],
  ['drums: rests', `s("bd ~ ~ bd")`],
  ['drums: euclid', `s("bd").euclid(3,8)`],
  ['melody: note', `note("c3 e3 g3")`],
  ['melody: n + scale', `n("0 2 4").scale("c4:minor")`],
  ['melody: scale degrees', `note("0 3 7 10").scale("a:minor")`],
  ['melody: chords', `chord("<Cmin7 Amin7 Fmaj7 G7>")`],
  ['melody: arp', `note("c3 e3 g3 c4").arp("up").sound("triangle")`],
  ['melody: euclid melody', `note("c4 e4").euclid(5,8)`],
  ['melody: velocity', `note("c3 e3").legato(0.2)`],
  ['synth: sawtooth', `note("c3 e3").s("sawtooth").decay(0.2)`],
  ['synth: supersaw', `note("c3 e3").s("supersaw").decay(0.3)`],
  ['synth: pulse', `note("c2").s("pulse").decay(0.4)`],
  ['synth: sine sub', `note("c1").s("sine").decay(0.5)`],
  ['synth: noise hit', `noise().decay(0.15)`],
  ['env: adsr', `note("c3").s("sawtooth").attack(0.01).decay(0.2).sustain(0.3).release(0.3)`],
  ['env: cutoff sweep', `note("c3").s("sawtooth").cutoff(sine.range(300,3000)).lpf()`],
  ['fx: resonance', `note("c3").s("sawtooth").lpf(1200).resonance(8)`],
  ['fx: room', `note("c3").s("sawtooth").room(0.4)`],
  ['fx: pan', `note("c3 e3").s("sawtooth").pan(sine.range(0.3,0.7))`],
  ['fx: shape drive', `note("c3").s("sawtooth").decay(0.3).shape(0.3)`],
  ['structure: off', `note("c3").off(0.25, note("e3"))`],
  ['structure: ply', `note("<c3 e3>").ply(2)`],
  ['structure: superimpose', `superimpose(x => x.fast(2), note("c3 e3 g3"))`],
  ['structure: sometimes', `sometimesBy(0.3, x => x.fast(2), s("bd ~ bd"))`],
  ['structure: degradeBy', `s("bd sd bd sd").degradeBy(0.3)`],
  ['structure: seq', `seq([note("c3"), note("e3")])`],
  ['structure: slowcat', `slowcat(note("c3"), note("e3"), note("g3"))`],
  ['pitch: transpose', `note("c3 e3").add(12)`],
  ['pitch: root', `note("0 3 5").root(48)`],
];

console.log('expression                     ok      rms');
for (const [label, expr] of candidates) {
  // Through generateMusic, because a synthetic `samples()` + pattern string can
  // fail to parse for reasons that do not apply to the real render path. Whatever
  // a score file can contain is what this measures.
  const sources = { work: `stack(${expr})` };
  const renderer = await new MusicRenderer().start();
  try {
    const r = await renderer.render({
      codeFor: ({ fromBar, toBar }) =>
        generateMusic(timeline, { samples, seed: spec.seed, fromBar, toBar, sources }).code,
      bpm: timeline.tempo.bpm,
      barSeconds: timeline.tempo.barSeconds,
      totalSec: timeline.tempo.barSeconds.mul(4),
    });
    const level = rms(r.buffer);
    console.log(`${label.padEnd(30)} ${level > 0.0001 ? 'yes' : 'SILENT'}  ${level.toFixed(4)}`);
  } catch (err) {
    const why = /Strudel said: (.*)/s.exec(err.message);
    console.log(`${label.padEnd(30)} no   ${(why ? why[1] : err.message).replace(/\s+/g, ' ').slice(0, 46)}`);
  } finally {
    await renderer.stop?.();
  }
}