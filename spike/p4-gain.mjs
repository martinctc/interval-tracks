/**
 * Strudel's gain() takes a linear multiplier, not decibels.
 *
 * `.gain(-20)` amplifies by 20x and clips to full scale; `.gain(-20db)` is the
 * -20 dB attenuation the number was always meant to be. Every style file uses
 * dB throughout, so this decides whether the mix is sane.
 *
 * usage: node spike/p4-gain.mjs
 */
import { parseSpec } from '../src/plan/schema.mjs';
import { buildTimeline } from '../src/plan/timeline.mjs';
import { MusicRenderer } from '../src/music/render.mjs';
import { rms } from '../src/audio/dsp.mjs';

const spec = parseSpec({ reps: 1, work: 45, rest: 15, style: 'techno', leadIn: 0 });
const timeline = buildTimeline(spec);
const base = 'note("c1").s("sine").decay(0.8)';

const variants = [
  ['gain(-20)', `${base}.gain(-20)`],
  ['gain(-20db)', `${base}.gain(-20db)`],
  ['gain("-20dB")', `${base}.gain("-20dB")`],
  ['gain(0.1)', `${base}.gain(0.1)`],
  ['gain(-6db)', `${base}.gain(-6db)`],
];

for (const [label, expr] of variants) {
  const code = [`setcpm(${timeline.tempo.bpm.toString()} / 4)`, `${expr}.room(0.2).replicate(4)`].join('\n');
  const renderer = await new MusicRenderer().start();
  try {
    const out = await renderer.render({
      codeFor: () => code,
      bpm: timeline.tempo.bpm,
      barSeconds: timeline.tempo.barSeconds,
      totalSec: timeline.tempo.barSeconds.mul(4),
    });
    let peak = 0;
    for (let i = 0; i < out.buffer.audio.length; i++) {
      const a = Math.abs(out.buffer.audio[i]);
      if (a > peak) peak = a;
    }
    console.log(`${label.padEnd(16)} rms ${rms(out.buffer).toFixed(4)}  peak ${peak.toFixed(4)}`);
  } catch (err) {
    console.log(`${label.padEnd(16)} FAILED: ${err.message.slice(0, 80)}`);
  } finally {
    await renderer.stop?.();
  }
}
