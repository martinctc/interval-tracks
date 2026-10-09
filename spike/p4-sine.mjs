/**
 * A -20 dB sine measures 0.945 RMS, which is above full scale for a sine.
 * Narrow down which part of the expression does it.
 *
 * usage: node spike/p4-sine.mjs
 */
import { parseSpec } from '../src/plan/schema.mjs';
import { buildTimeline } from '../src/plan/timeline.mjs';
import { MusicRenderer } from '../src/music/render.mjs';
import { rms } from '../src/audio/dsp.mjs';

const spec = parseSpec({ reps: 1, work: 45, rest: 15, style: 'techno', leadIn: 0 });
const timeline = buildTimeline(spec);

const variants = [
  ['c1 sine decay .8 -20dB', 'note("c1").s("sine").decay(0.8).gain(-20)'],
  ['c1 sine decay .8 -40dB', 'note("c1").s("sine").decay(0.8).gain(-40)'],
  ['c1 sine no decay -20dB ', 'note("c1").s("sine").gain(-20)'],
  ['c2 sine decay .8 -20dB', 'note("c2").s("sine").decay(0.8).gain(-20)'],
  ['c4 sine decay .8 -20dB', 'note("c4").s("sine").decay(0.8).gain(-20)'],
  ['c1 saw decay .8 -20dB ', 'note("c1").s("sawtooth").decay(0.8).gain(-20)'],
  ['c1 sine decay .8 gain .1', 'note("c1").s("sine").decay(0.8).gain(0.1)'],
  ['c1 sine decay .8 gain .01', 'note("c1").s("sine").decay(0.8).gain(0.01)'],
  ['kick for reference', 's("bd bd bd bd").gain(0.95)'],
];

console.log('expression                          rms      peak');
for (const [label, expr] of variants) {
  const code = [
    `setcpm(${timeline.tempo.bpm.toString()} / 4)`,
    `${expr}.room(0.2).replicate(4)`,
  ].join('\n');
  const renderer = await new MusicRenderer().start();
  let out;
  try {
    const r = await renderer.render({
      codeFor: () => code,
      bpm: timeline.tempo.bpm,
      barSeconds: timeline.tempo.barSeconds,
      totalSec: timeline.tempo.barSeconds.mul(4),
    });
    let peak = 0;
    for (let i = 0; i < r.buffer.audio.length; i++) {
      const a = Math.abs(r.buffer.audio[i]);
      if (a > peak) peak = a;
    }
    out = `${rms(r.buffer).toFixed(4)}  ${peak.toFixed(4)}`;
  } catch (err) {
    out = `FAILED: ${err.message.slice(0, 70)}`;
  } finally {
    await renderer.stop?.();
  }
  console.log(`${label.padEnd(34)} ${out}`);
}
