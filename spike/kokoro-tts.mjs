// P0.2 spike: Kokoro-82M in-process in Node. Measures cold start, warm
// synthesis time, the real voice list, and whether `speed` is usable.
import { KokoroTTS } from 'kokoro-js';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'out', 'spike');

async function main() {
  console.log('loading model (first run downloads weights from HuggingFace)...');
  const t0 = Date.now();
  const tts = await KokoroTTS.from_pretrained(MODEL, { dtype: 'q8', device: 'cpu' });
  const loadMs = Date.now() - t0;
  console.log(`model loaded in ${(loadMs / 1000).toFixed(1)}s\n`);

  // NOTE: kokoro-js list_voices() console.tables and returns undefined, so we
  // read the shipped voice files directly instead of using it.
  const { readdirSync } = await import('node:fs');
  const voiceDir = new URL('../node_modules/kokoro-js/voices/', import.meta.url);
  const voices = readdirSync(voiceDir).filter((f) => f.endsWith('.bin')).map((f) => f.replace(/\.bin$/, ''));
  console.log(`voice files shipped: ${voices.length}`);
  console.log(`  en-* only: ${voices.filter((v) => v.startsWith('en')).length}`);

  const ENGLISH = ['af_heart', 'af_bella', 'am_michael', 'bm_george'];

  await mkdir(OUT, { recursive: true });

  const SAMPLE = 'This is a HIIT workout with forty five seconds work, fifteen seconds rest.';
  console.log('\nwarm synthesis (sample rate from model):');
  const timings = [];
  for (const voice of ENGLISH) {
    const t1 = Date.now();
    const audio = await tts.generate(SAMPLE, { voice, speed: 1.0 });
    const ms = Date.now() - t1;
    timings.push({ voice, ms });
    const audioSec = audio.audio.length / audio.sampling_rate;
    console.log(
      `  ${voice.padEnd(11)} ${ms} ms | ${audioSec.toFixed(2)}s audio | ` +
        `sr ${audio.sampling_rate} | ch 1 | realtime x${(audioSec / (ms / 1000)).toFixed(1)}`
    );
    await audio.save(path.join(OUT, `kokoro-${voice}.wav`));
  }

  console.log('\nspeed sweep (af_heart):');
  for (const speed of [0.85, 0.95, 1.0, 1.1, 1.25]) {
    const audio = await tts.generate(SAMPLE, { voice: 'af_heart', speed });
    console.log(`  speed ${speed.toFixed(2)} -> ${(audio.audio.length / audio.sampling_rate).toFixed(2)}s audio`);
  }

  console.log('\nnumber reading check (must not say digits):');
  for (const text of ['Forty five seconds work.', '45 seconds work.', 'Forty five seconds work.']) {
    const audio = await tts.generate(text, { voice: 'af_heart' });
    console.log(`  "${text}" -> ${(audio.audio.length / audio.sampling_rate).toFixed(2)}s`);
  }

  console.log(`\nmean warm synth time: ${(timings.reduce((a, b) => a + b.ms, 0) / timings.length).toFixed(0)} ms`);
  console.log(`wrote samples to ${OUT}`);
  console.log('\nSPIKE PASSED');
}

main().catch((err) => {
  console.error('SPIKE FAILED:', err.message || err);
  process.exit(1);
});