/**
 * Which superdough fx actually change the signal, and does a local `.bank()` work?
 *
 * AGENTS.md lists `.distort()`, `.delay*()`, `.voicing()` and `.bank()` as "not
 * in the verified vocabulary", but the whole of @strudel/web is loaded, and its
 * bundle contains all of them. "Not verified" is not "not supported". This
 * measures each control on a sustained saw note and reports the rms delta from
 * the dry note, so silence and no-op are distinguishable:
 *
 *   delta ~= 0   control parsed but did nothing (a no-op, like the sine LFO)
 *   delta  > 0   control changed the signal
 *   SILENT       the whole slice came back empty -> control not in the engine
 *
 * Also tries `.bank('TestBank')` against a bank-prefixed id registered locally,
 * which is how banks work: the bank is a name *prefix*, `bank_s`.
 *
 * usage: node spike/p4-fx.mjs
 */
import { parseSpec } from '../src/plan/schema.mjs';
import { buildTimeline } from '../src/plan/timeline.mjs';
import { generateMusic } from '../src/music/generate.mjs';
import { MusicRenderer } from '../src/music/render.mjs';
import { dirtSampleMap } from '../src/audio/dirt.mjs';
import { rms } from '../src/audio/dsp.mjs';

const spec = parseSpec({ reps: 2, work: 45, rest: 15, style: 'techno', leadIn: 0 });
const timeline = buildTimeline(spec);
const dirt = await dirtSampleMap();
const bd = dirt.bd;
const samples = {
  ...dirt,
  TestBank_bd: bd,
  TestBank_cp: dirt.cp,
  // A bank whose kick is deliberately a *different* file (a clap), so a level
  // change proves the bank resolved to its own sample rather than silently
  // falling back to the unprefixed id.
  AltBank_bd: dirt.cp,
  AltBank_cp: bd,
  // Two variants under one id, to test `s("x:1")` / `.n(1)` selection.
  multi_bd: [bd, dirt.cp],
};

const NOTE = `note("c2").s("sawtooth").attack(0.01).decay(2)`;
const DRY = `stack(s("bd ~ ~ bd").gain(0.9), ${NOTE})`;

const candidates = [
  ['dry (baseline)', DRY],
  ['bank() -> local prefix', `stack(s("bd ~ ~ bd").bank("TestBank").gain(0.9), ${NOTE})`],
  ['bank() distinct file', `stack(s("bd ~ ~ bd").bank("AltBank").gain(0.9), ${NOTE})`],
  ['sample variant :0', `stack(s("multi_bd:0").gain(0.9), ${NOTE})`],
  ['sample variant :1', `stack(s("multi_bd:1").gain(0.9), ${NOTE})`],
  ['sample variant .n(1)', `stack(s("multi_bd").n(1).gain(0.9), ${NOTE})`],
  ['shape(0.6)', DRY.replace(NOTE, `${NOTE}.shape(0.6)`)],
  ['distort(2)', DRY.replace(NOTE, `${NOTE}.distort(2)`)],
  ['distort("2:.5")', DRY.replace(NOTE, `${NOTE}.distort("2:.5")`)],
  ['crush(8)', DRY.replace(NOTE, `${NOTE}.crush(8)`)],
  ['coarse(4)', DRY.replace(NOTE, `${NOTE}.coarse(4)`)],
  ['lpf(700)', DRY.replace(NOTE, `${NOTE}.lpf(700)`)],
  ['lpf(900).resonance(12)', DRY.replace(NOTE, `${NOTE}.lpf(900).resonance(12)`)],
  ['hpf(500)', DRY.replace(NOTE, `${NOTE}.hpf(500)`)],
  ['bpf(800)', DRY.replace(NOTE, `${NOTE}.bpf(800)`)],
  ['delay(0.5)', DRY.replace(NOTE, `${NOTE}.delay(0.5)`)],
  ['delay(0.6)+time+fb', DRY.replace(NOTE, `${NOTE}.delay(0.6).delaytime(0.25).delayfeedback(0.4)`)],
  ['room(0.8)', DRY.replace(NOTE, `${NOTE}.room(0.8)`)],
  ['room(0.8).roomsize(4)', DRY.replace(NOTE, `${NOTE}.room(0.8).roomsize(4)`)],
  ['pan(0.25)', DRY.replace(NOTE, `${NOTE}.pan(0.25)`)],
  ['chorus(4)', DRY.replace(NOTE, `${NOTE}.chorus(4)`)],
  ['phaser(4)', DRY.replace(NOTE, `${NOTE}.phaser(4)`)],
  ['tremolo(8)', DRY.replace(NOTE, `${NOTE}.tremolo(8)`)],
  ['vowel("<a e i>")', DRY.replace(NOTE, `${NOTE}.vowel("<a e i>")`)],
  ['voicing() on chord', `chord("<Cmin7 Amin7>").voicing().s("sawtooth").decay(1).room(0.3)`],
  ['filterEnvelope', DRY.replace(NOTE, `${NOTE}.lpf(400).lpenv(6).lpattack(0.01).lpdecay(0.3)`)],
];

const renderer = await new MusicRenderer().start();
const bpm = timeline.tempo.bpm;
const barSeconds = timeline.tempo.barSeconds;
let dry = null;

console.log('expression                 level     delta    peak');
try {
  for (const [label, expr] of candidates) {
    try {
      const r = await renderer.render({
        codeFor: ({ fromBar, toBar }) =>
          generateMusic(timeline, {
            samples,
            seed: spec.seed,
            fromBar,
            toBar,
            sources: { drop: `stack(${expr})`, work: `stack(${expr})` },
          }).code,
        bpm,
        barSeconds,
        totalSec: barSeconds.mul(4),
      });
      const level = rms(r.buffer);
      const peak = r.buffer.audio.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      if (label.startsWith('dry')) dry = level;
      const delta = dry === null ? 0 : level - dry;
      const tag = level < 0.0001 ? 'SILENT' : delta.toFixed(4);
      console.log(`${label.padEnd(26)} ${level.toFixed(4)}  ${String(tag).padStart(9)}  ${peak.toFixed(3)}`);
    } catch (err) {
      const why = /Strudel said: (.*)/s.exec(err.message);
      console.log(`${label.padEnd(26)} no   ${(why ? why[1] : err.message).replace(/\s+/g, ' ').slice(0, 60)}`);
    }
  }
} finally {
  await renderer.stop();
}
