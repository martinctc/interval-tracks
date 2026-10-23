/**
 * Per-bar level report for the music layer, labelled with each bar's section.
 *
 * p4-levels reported per slice, which hid the fault: one slice straddling a
 * boundary averaged a loud build with quiet work. Bars are the unit that
 * actually matters, because that is what a section change lands on.
 *
 * usage: node spike/p4-levels.mjs [reps] [work] [rest] [style] [score file]
 */
import { readFile } from 'node:fs/promises';
import { parseSpec } from '../src/plan/schema.mjs';
import { buildTimeline } from '../src/plan/timeline.mjs';
import { generateMusic, getStyle } from '../src/music/generate.mjs';
import { parseScore } from '../src/music/score.mjs';
import { MusicRenderer } from '../src/music/render.mjs';
import { resolveDrumSamples } from '../src/audio/dirt.mjs';
import { rms, writeWavFile } from '../src/audio/dsp.mjs';

const [reps = '2', work = '45', rest = '15', styleName = 'techno', scoreFile = ''] = process.argv.slice(2);

const spec = parseSpec({ reps: Number(reps), work: Number(work), rest: Number(rest), style: styleName, leadIn: 0 });
const timeline = buildTimeline(spec);
// Resolve the same served dir + sample map the renderer uses, including any bank
// the style declares, so a `.bank("TR909")` style measures its real drums.
const drums = await resolveDrumSamples({ banks: getStyle(styleName).banks ?? [] });
const samples = drums.map;
// A score file replaces the style's own arrangement, so the levels it produces
// are the levels the published track will have.
const sources = scoreFile ? parseScore(await readFile(scoreFile, 'utf8')) : null;
const plan = generateMusic(timeline, { samples, seed: spec.seed, sources });

const renderer = await new MusicRenderer({ publicDir: drums.dir }).start();
let buf;
try {
  const r = await renderer.render({
    codeFor: ({ fromBar, toBar }) => generateMusic(timeline, { samples, seed: spec.seed, fromBar, toBar, sources }).code,
    bpm: timeline.tempo.bpm,
    barSeconds: timeline.tempo.barSeconds,
    totalSec: timeline.totalSec,
  });
  buf = r.buffer;
} finally {
  await renderer.stop?.();
}

const { audio, channels, sampling_rate: sr } = buf;
await writeWavFile('out/.p4-music.wav', buf);
const barSec = timeline.tempo.barSeconds.toNumber();
const barFrames = Math.round(barSec * sr);
console.log(`\n${(audio.length / channels / sr).toFixed(2)}s, expected ${timeline.totalSec.toString()}s\n`);

// Sections are contiguous runs, so a bar's kind is the last run that starts at or
// before it. Repeats are elided so the shape of the arrangement is readable.
const runs = plan.sections;
const rows = [];
for (let bar = 0; bar * barFrames * channels < audio.length; bar++) {
  const from = bar * barFrames * channels;
  const to = Math.min(audio.length, from + barFrames * channels);
  const part = { audio: audio.subarray(from, to), channels, sampling_rate: sr };
  const run = runs.filter((s) => s.startBar <= bar).pop();
  rows.push({ bar, kind: run ? run.kind : '?', rms: rms(part) });
}

let last = null;
let runStart = null;
for (const r of rows) {
  if (r.kind !== last) {
    if (last) console.log(`${String(runStart).padStart(3)}-${String(r.bar - 1).padEnd(3)} ${last.padEnd(7)} mean rms ${meanOf(rows.filter((x) => x.bar >= runStart && x.bar < r.bar)).toFixed(4)}`);
    last = r.kind;
    runStart = r.bar;
  }
}
console.log(`${String(runStart).padStart(3)}-${String(rows[rows.length - 1].bar).padEnd(3)} ${last.padEnd(7)} mean rms ${meanOf(rows.filter((x) => x.bar >= runStart)).toFixed(4)}`);

// A build is only BUILD_BARS long, so a section mean hides whether it ramps at
// all. Per bar is the only resolution that can answer that.
if (process.argv.includes('--bars')) {
  console.log('\nper bar:');
  for (const r of rows) console.log(`  ${String(r.bar).padStart(3)}  ${r.kind.padEnd(7)} ${r.rms.toFixed(4)}`);
}

function meanOf(list) {
  return list.length ? list.reduce((sum, x) => sum + x.rms, 0) / list.length : 0;
}
