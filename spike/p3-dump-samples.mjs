// Write the six drum voices out as individual WAVs so each can be auditioned on
// its own, both kits, trimmed and levelled exactly as the mix uses them.
import { writeWavFile, bufferSeconds, peak, rms } from '../src/audio/dsp.mjs';
import { loadDrumKit } from '../src/audio/drums.mjs';
import { ensureDir } from '../src/util/fs.mjs';

const outDir = 'out/audition/samples';
await ensureDir(outDir);

for (const source of ['dirt', 'synth']) {
  const { kit } = await loadDrumKit({ source, allowNetwork: true });
  for (const [name, buf] of Object.entries(kit)) {
    await writeWavFile(`${outDir}/${source}-${name}.wav`, buf, { float32: false });
    console.log(
      `  ${`${source}-${name}`.padEnd(24)} ${bufferSeconds(buf).toFixed(3)}s  peak ${peak(buf).toFixed(2)}  rms ${rms(buf).toFixed(3)}`
    );
  }
}
console.log(`\nwrote ${outDir}/*.wav`);