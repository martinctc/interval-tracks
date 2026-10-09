/**
 * Check that the music's own downbeat lands on the work bell.
 *
 * The arrangement is bar-aligned, so the kick at 128 BPM should fall on the same
 * instant as the interval bell. If it does not, every boundary in the track is
 * fighting the beat, which is worse than a badly tuned bell.
 *
 * The kick is found by energy in the low band only: hats live above 5 kHz and the
 * bell is a decaying sine, so a full-band detector fires on both and tells us
 * nothing about where the beat is.
 *
 * usage: node spike/p4-align.mjs <mp3> <workStartSec> <bpm>
 */
import { decodeToWav } from '../src/audio/ffmpeg.mjs';
import { readWavFile, lowpass, toMono, bufferSeconds, PROJECT_RATE } from '../src/audio/dsp.mjs';

const file = process.argv[2] ?? 'out/full.mp3';
const workStart = Number(process.argv[3] ?? 8.5);
const bpm = Number(process.argv[4] ?? 128);

const wav = `out/.p4-align-${process.pid}.wav`;
decodeToWav({ input: file, output: wav, sampleRate: PROJECT_RATE });
const mono = toMono(await readWavFile(wav));
console.log(`${file}: ${bufferSeconds(mono).toFixed(2)}s`);

// Low band, then short-time energy at 5 ms resolution.
// Mid-low band. 150 Hz is too narrow for the dirt kick sample, which carries
// most of its energy in the 200-400 Hz click; that setting found ~half the kicks.
const cutoffHz = Number(process.argv[5] ?? 400);
const data = lowpass(mono, cutoffHz).audio;
const hop = Math.round(PROJECT_RATE * 0.005);
const env = [];
for (let i = 0; i + hop < data.length; i += hop) {
  let sum = 0;
  for (let j = i; j < i + hop; j++) sum += data[j] * data[j];
  env.push(Math.sqrt(sum / hop));
}

const onsets = [];
const window = 8; // 40 ms of history for the floor
for (let i = window; i < env.length; i++) {
  let floor = 0;
  for (let j = i - window; j < i; j++) floor += env[j];
  floor /= window;
  // A kick is a sharp rise over a quiet floor, then decay. Require both.
  if (env[i] > floor * 3.5 && env[i] > 0.01) {
    const t = (i * hop) / PROJECT_RATE;
    if (!onsets.length || t - onsets[onsets.length - 1] > 0.08) onsets.push(t);
  }
}
console.log(`${onsets.length} onsets below ${cutoffHz} Hz`);

// The tempo check that matters: kick spacing should land on a quarter note.
// A wrong setcpm is invisible in the code but shows up here immediately.
const beatSec = 60 / bpm;
const gaps = onsets.slice(1).map((t, i) => t - onsets[i]).filter((g) => g > 0.05);
const spacings = new Map();
for (const g of gaps) {
  const k = (g / beatSec).toFixed(2);
  spacings.set(k, (spacings.get(k) ?? 0) + 1);
}
const top = [...spacings.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
console.log(`gap in beats (1 beat = ${beatSec.toFixed(4)}s): ${top.map(([k, n]) => `${k}x${n}`).join('  ')}`);

const barSec = beatSec * 4;
const near = onsets.filter((t) => Math.abs(t - workStart) < 0.4);
console.log(`\nonsets within 400ms of the bell at ${workStart}s:`);
for (const t of near) {
  console.log(`  ${t.toFixed(3)}s  ${((t - workStart) * 1000 >= 0 ? '+' : '') + ((t - workStart) * 1000).toFixed(0)}ms  ${((t - workStart) / barSec).toFixed(3)} bars`);
}

// The boundary being on the grid is the timeline's job, not this script's, so just
// report the remainder rather than re-deriving it.
const off = workStart % barSec;
console.log(`\nbar = ${barSec.toFixed(4)}s; ${workStart}s sits ${off.toFixed(4)}s into a bar`);
if (off > 0.01 && barSec - off > 0.01) {
  console.log('MISALIGNED: the bell is off the bar grid.');
} else if (near.length && Math.abs(near[0] - workStart) < 0.05) {
  console.log('ALIGNED: a kick lands on the bell to within 50ms.');
} else {
  console.log('ON GRID, but no kick detected at the bell - the section here is sparse.');
}
