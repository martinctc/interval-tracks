// P3 verification: decode the rendered MP3 back to WAV and confirm the cues land
// at the times the plan says they should.
import { decodeToWav } from '../src/audio/ffmpeg.mjs';
import { readWavFile, toMono, bufferSeconds } from '../src/audio/dsp.mjs';
import { parseSpec } from '../src/plan/schema.mjs';
import { buildTimeline } from '../src/plan/timeline.mjs';
import { loadCatalogue } from '../src/content/catalogue.mjs';
import { selectPhrases } from '../src/content/select.mjs';
import { defaultPreset } from '../src/plan/presets.mjs';
import { cacheFromSpec } from '../src/audio/voices-cache.mjs';

const presetName = process.argv[2] ?? 'bells-only-45-15';
const mp3 = process.argv[3] ?? `out/${presetName}.mp3`;
const wav = `out/spike/${presetName}-decoded.wav`;

await decodeToWav({ input: mp3, output: wav });
const mono = toMono(await readWavFile(wav));
const sr = mono.sampling_rate;
console.log(`decoded ${mp3}: ${bufferSeconds(mono).toFixed(2)}s @ ${sr} Hz`);

// Onset detection: 30 ms RMS windows, thresholded against the noise floor.
const W = Math.floor(sr * 0.03);
const energy = [];
for (let w = 0; w * W < mono.audio.length; w++) {
  let sum = 0;
  for (let i = w * W; i < Math.min(mono.audio.length, (w + 1) * W); i++) sum += mono.audio[i] * mono.audio[i];
  energy.push(Math.sqrt(sum / W));
}
const sorted = [...energy].sort((a, b) => a - b);
const floor = sorted[Math.floor(sorted.length * 0.5)];
const peakE = sorted[Math.floor(sorted.length * 0.999)];
const threshold = Math.max(floor * 6, peakE * 0.12);

const onsets = [];
let inSound = false;
for (let i = 1; i < energy.length; i++) {
  if (!inSound && energy[i] > threshold && energy[i - 1] <= threshold) {
    onsets.push(i * 0.03);
    inSound = true;
  } else if (inSound && energy[i] <= threshold) {
    inSound = false;
  }
}
console.log(`detected ${onsets.length} onsets (threshold ${threshold.toFixed(4)})`);

// Expected cue times from the plan.
const spec = parseSpec(defaultPreset(presetName));
const timeline = buildTimeline(spec);
const selection = selectPhrases(timeline, await loadCatalogue(), { seed: spec.seed });
const expected = [
  ...selection.bells.map((b) => ({ kind: b.bell, at: b.cue.atSec.toNumber() })),
  ...selection.voiceClips.map((c) => ({ kind: `VOICE:${c.phrase.id}`, at: c.cue.atSec.toNumber() })),
].sort((a, b) => a.at - b.at);

// Cached voice buffers, for measuring how long each clip actually lasts.
const voiceClipsByText = new Map();
const cache = cacheFromSpec(spec);
for (const clip of selection.voiceClips) {
  const found = await cache.lookup(clip.text);
  if (found) voiceClipsByText.set(clip.text, found);
}

const TOLERANCE = 0.08;
let matched = 0;
const unmatched = [];
const usedOnsets = new Set();
const rows = [];
for (const cue of expected) {
  let best = -1;
  let bestDelta = Infinity;
  for (const [i, at] of onsets.entries()) {
    if (usedOnsets.has(i)) continue;
    const delta = Math.abs(at - cue.at);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = i;
    }
  }
  if (bestDelta <= TOLERANCE) {
    usedOnsets.add(best);
    matched++;
    rows.push({ kind: cue.kind, planned: cue.at, heard: onsets[best], delta: bestDelta });
  } else {
    unmatched.push({ kind: cue.kind, planned: cue.at, nearestDelta: bestDelta });
  }
}

console.log(`\nmatched ${matched}/${expected.length} cues within ${TOLERANCE}s`);
if (unmatched.length) {
  console.log(`\nunmatched:`);
  for (const u of unmatched) {
    console.log(`  ${u.kind.padEnd(28)} planned ${u.planned.toFixed(3)}s  nearest off by ${u.nearestDelta.toFixed(3)}s`);
  }
}

console.log(`\nsample of matched cues:`);
for (const r of rows.slice(0, 8)) {
  console.log(`  ${r.kind.padEnd(28)} planned ${r.planned.toFixed(3).padStart(8)}s  heard ${r.heard.toFixed(3).padStart(8)}s  delta ${(r.delta * 1000).toFixed(0)}ms`);
}
const worst = rows.reduce((a, b) => (b.delta > a.delta ? b : a), rows[0]);
if (worst) console.log(`\nworst matched delta: ${(worst.delta * 1000).toFixed(1)}ms (${worst.kind})`);

/**
 * Bells are transients, so the onset detector above suits them. Speech is not: it
 * is continuous, so it never crosses back below threshold and suppresses later
 * onsets. Voice is therefore checked as *energy in a window*, comparing the
 * planned span against the quietest nearby window that contains no other cue.
 */
const segRms = (from, to) => {
  const a = Math.floor(from * sr);
  const b = Math.min(mono.audio.length, Math.floor(to * sr));
  let sum = 0;
  let n = 0;
  for (let i = a; i < b; i++) { sum += mono.audio[i] * mono.audio[i]; n++; }
  return n ? Math.sqrt(sum / n) : 0;
};

const busTimes = [
  ...selection.bells.map((b) => b.cue.atSec.toNumber()),
  ...selection.voiceClips.map((c) => c.cue.atSec.toNumber()),
];

/** Quietest 1s window nearby, ignoring windows that contain any other cue. */
const localFloor = (at, spokenSec) => {
  const candidates = [];
  for (let offset = 2; offset <= 12; offset += 0.5) {
    for (const start of [at - offset, at + spokenSec + offset]) {
      if (start < 0 || start + 1 > bufferSeconds(mono)) continue;
      if (busTimes.some((t) => t > start - 1.2 && t < start + 1.2)) continue;
      candidates.push(start);
    }
  }
  if (candidates.length === 0) return 1e-5;
  let lowest = Infinity;
  for (const start of candidates) {
    const r = segRms(start, start + 1);
    if (r < lowest) lowest = r;
  }
  return Math.max(lowest, 1e-6);
};

console.log('\nvoice clips (energy check, not onset):');
let voicePresent = 0;
for (const clip of selection.voiceClips) {
  const at = clip.cue.atSec.toNumber();
  const cached = voiceClipsByText.get(clip.text);
  const spokenSec = cached ? bufferSeconds(cached) : 3;
  const during = segRms(at + 0.1, at + 0.1 + Math.min(3, spokenSec));
  const floor = localFloor(at, spokenSec);
  const ratio = during / floor;
  const present = ratio > 3;
  if (present) voicePresent++;
  console.log(
    `  ${(present ? 'ok  ' : 'MISS')} ${clip.phrase.id.padEnd(26)} ${at.toFixed(3).padStart(8)}s  ` +
      `rms ${during.toFixed(5)} vs floor ${floor.toFixed(6)}  ratio ${ratio.toFixed(0)}x  "${clip.text.slice(0, 32)}"`
  );
}
console.log(`\n${voicePresent}/${selection.voiceClips.length} spoken clips present in the render`);