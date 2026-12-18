import { parseDecimal } from '../src/util/rational.mjs';
import { resolveDrumSamples } from '../src/audio/dirt.mjs';
import { MusicRenderer } from '../src/music/render.mjs';
import { rms, peak } from '../src/audio/dsp.mjs';

const drums = await resolveDrumSamples({ source: 'auto', banks: [] });
const ids = Object.entries(drums.map).map(([id, file]) => `${id}:'${file}'`).join(',');
const head = `setcpm(120 / 4)\nsamples({${ids}})`;
const chord = `note("[a3 c4 e4]").s("sawtooth").gain(0.25)`;
const kick = `s("bd bd bd bd").gain(0.5)`;

const variants = {
  'chord only': chord,
  'chord + kick': `stack(${chord}, ${kick})`,
  'chord orbit2 + kick duck': `stack(${chord}.orbit(2), ${kick}.duckorbit(2).duckattack(0.1).duckdepth(0.9))`,
  'bass plain': `note("a2 ~ a2 ~ a2 ~ a2 ~").s("sawtooth").decay(0.2).lpf(500).gain(0.4)`,
  'bass drive': `note("a2 ~ a2 ~ a2 ~ a2 ~").s("sawtooth").decay(0.2).lpf(500).gain(0.4).drive(1.5)`,
  'bass lpenv': `note("a2 ~ a2 ~ a2 ~ a2 ~").s("sawtooth").decay(0.2).lpf(500).lpenv(4).gain(0.4)`,
  'hats plain': `s("hh hh hh hh hh hh hh hh").gain(0.3)`,
  'hats swing': `s("hh hh hh hh hh hh hh hh").gain(0.3).swing(4)`,
  'chord gain4': `note("[a3 c4 e4]").s("sawtooth").gain(0.25)`,
  'chord pump4': `note("[a3 c4 e4]").s("sawtooth").gain("[0.05 0.25 0.25 0.25]")`,
  'bass pump8': `note("a2 ~ a2 ~ a2 ~ a2 ~").s("sawtooth").decay(0.2).lpf(500).gain("[0.12 0.4 0.4 0.4 0.12 0.4 0.4 0.4]")`,
  'chord chained pump': `note("[a3 c4 e4]").s("sawtooth").gain(0.25).gain("[0.2 1 1 1]")`,
  'supersaw pad': `note("[a3 c4 e4]").s("supersaw").attack(0.4).release(2).lpf(950).gain(0.12)`,
  'chord fn': `chord("<Amin7>").s("sawtooth").decay(0.3).gain(0.2)`,
};

const renderer = await new MusicRenderer().start();
try {
  for (const [label, body] of Object.entries(variants)) {
    const code = `${head}\n${body}`;
    try {
      const result = await renderer.render({
        codeFor: () => code,
        bpm: parseDecimal('120'),
        barSeconds: parseDecimal('2'),
        totalSec: parseDecimal('4'),
      });
      console.log(label.padEnd(26), `rms=${rms(result.buffer).toFixed(4)} peak=${peak(result.buffer).toFixed(4)}`);
    } catch (err) {
      console.log(label.padEnd(26), `FAILED: ${err.message.split('\n')[0].slice(0, 140)}`);
    }
  }
} finally {
  await renderer.stop();
}
