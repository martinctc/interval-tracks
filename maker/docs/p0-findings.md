# P0 findings

Measured on this machine (Windows, Node 24.19.0, ffmpeg 6.1.1 bundled,
Chrome for Testing 153 / Playwright chromium-1243). P0 exists to de-risk the two
integrations before anything is built on them; this is what it found.

**Both spikes passed.** Several results contradicted the assumptions in the
execution plan, and four of them change P4's design.

---

## P0.1 — Strudel offline render

Reproduce with:

```bash
node spike/strudel-render.mjs      # end-to-end offline render -> WAV
node spike/strudel-isolate.mjs 60  # per-voice render cost
node spike/strudel-determinism.mjs # run-to-run reproducibility
node spike/strudel-asym.mjs 1      # segmented vs continuous, error SNR
```

### The `setcpm` trap (cost me a wasted run)

`setcpm` takes **cycles** per minute, and 1 cycle = 4 beats. So:

```
setcpm(BPM / 4)      cycles per minute
cps     = BPM / 4 / 60   cycles per second
```

I first wrote `setcpm(BPM * 4 / 60)`, which silently ran the whole track at
34 BPM instead of 128. Nothing errors — the audio just renders at a fraction of
the intended tempo, which is the dangerous part. **Verify tempo by measuring
onset spacing in the output, not by reading the code.**

### Filter names

`lpf`, `hpf`, `bpf` exist. **`hcut` does not** and fails loudly at `evaluate()`
time, which is the good failure mode. Vocab: `sine`, `triangle`, `sawtooth`,
`square`, `pulse`, `supersaw`, `noise`, `pink`, `crush`, `shape`.

### Blob capture

Overriding `URL.createObjectURL` captures the WAV, and a capture-phase listener
that `preventDefault()`s `a[download]` clicks suppresses the synthetic download.
This is better than the reference implementation's approach of wrapping
`document.createElement`, because superdough also depends on that function.

### Re-entrancy: broken

A second `renderPatternAudio()` call in the same page logs

```
Failed to execute 'connect' on 'AudioNode': cannot connect to an AudioNode
belonging to a different audio context
```

...yet still returns a same-sized Blob. **Do not trust a successful return from
a reused page.** Use a fresh page per render. Page load costs ~0.7 s, which is
acceptable given the render cost findings below.

### Render cost is ~quadratic in segment length

This is the most important finding. Same page, fresh browser per run, 4-voice
techno pattern at 128 BPM:

| Segment | Wall time | Ratio | vs 20 s segment |
| --- | --- | --- | --- |
| 20 s | 1.6 s | 12.3x realtime | 1.0x |
| 40 s | 8.6 s | 4.7x realtime | 5.4x |
| 60 s | 88 s | 0.68x realtime | 55x |
| 90 s | 252 s | 0.36x realtime | 158x |
| 120 s | 303 s | 0.40x realtime | 189x |
| 300 s | — | **renderer crashed (OOM)** | — |

Doubling the segment length costs ~5x, then ~10x, then ~60x. Doubling output
cost 189x. Not a fixed overhead — genuinely super-linear.

Cause: `renderPatternAudio` schedules every hap into the `OfflineAudioContext`
before `startRendering()`, and the context retains every node it has ever
created. Cost is therefore proportional to (number of haps) x (total samples),
and haps grows with duration — a quadratic term. It is not caused by any
particular voice:

| Voice at 60 s | Wall time | Ratio |
| --- | --- | --- |
| sine kick | 1.8 s | 32.7x |
| triangle | 1.7 s | 34.9x |
| square | 1.7 s | 36.3x |
| sawtooth | 1.8 s | 32.5x |
| sine + `lpf` | 2.5 s | 23.9x |
| sine + `hpf` | 2.8 s | 21.8x |
| noise | 3.8 s | 15.9x |
| noise + `hpf` | 5.3 s | 11.2x |
| two sines | 3.1 s | 19.4x |
| **4-voice stack** | **37.4 s** | **1.6x** |
| 4-voice stack, no filters | 30.2 s | 2.0x |

Filters cost roughly 20%; **voice count is what matters**. A single sine kick
renders 90 s in 4.8 s. So a real arrangement must be segmented, and there is no
point stripping filters to save time.

**Consequence for P4:** total cost of rendering duration T in segments of length
S is proportional to `T * S`, i.e. linear in S. Smaller segments are strictly
cheaper in aggregate, bounded only by per-render fixed overhead. Measured
optimum is around 20 s: a 30-minute track is 90 segments, about 3 minutes of
rendering including page loads.

**Change to the plan:** P4.3's default `--segment-seconds 120` is wrong. Use
**20 s**, and see the bar-alignment note below.

### Segment by bars, not by seconds

With 20 s segments and a 1.875 s bar (128 BPM), a segment is 10.67 bars — seams
land mid-bar. **Choose segment length as a whole number of cycles**, targeting
~20 s. That keeps every seam on a bar line for free and makes the slice maths
integer-exact.

### Determinism: good

Two identical renders on fresh pages differ by ~22 bytes in 3.5 M (0.001%), max
delta 1 LSB. That is float32 -> int16 quantisation in Chromium's audio thread,
not randomness. **`noise()` is not a determinism problem** — I suspected it and
was wrong.

### Segmentation artefact, and the fix

Comparing a continuous 40 s render against the same 40 s rendered as two 20 s
slices gave **20150 differing bytes (0.29 %)**.

Cause: `renderPatternAudio` filters with `if (hap.hasOnset())`, so only notes
whose **onset** falls inside `[beginCycle, endCycle)` are triggered. A note that
starts just before a boundary and rings across it is never triggered in the
right-hand segment, so its tail is missing. Every seam drops a short fragment.

Padding both sides cuts this 9x (to 0.032%) but does not eliminate it, and the
residual error was dominated by **t=0, not by the seam**. That is the clue: a
left pad on the *first* segment starts rendering at negative cycle, which
triggers notes from before t=0 that ring into the start — audio a continuous
render from 0 never plays.

**Fix: asymmetric padding.**

| | left pad | right pad |
| --- | --- | --- |
| first segment | **none** (nothing exists before cycle 0) | yes |
| middle segments | yes | yes |
| last segment | yes | **none** (no boundary to protect) |

With that, and trimming the pad off in frames:

| Region | Error SNR | Error floor |
| --- | --- | --- |
| whole file | 41.7 dB | -47 dBFS |
| seam window (18-22 s) | **70.2 dB** | -84 dBFS |
| after seam (22-40 s) | 38.3 dB | -49 dBFS |

The seam itself is clean to 70 dB, i.e. indistinguishable from the ~70 dB of
LSB noise inherent to the render. The whole-file residual is a tiny interior
difference, and since we ship the segmented render rather than mixing both, it
is not audible in the output.

One bug of my own worth recording: I trimmed the pad using cycles where frames
were needed, producing a 164 kB size mismatch. Trim in **frames**, derived as
`padSeconds / cps * sampleRate`.

### superdough fx: which controls actually do something

`@strudel/web` is loaded whole, so the full superdough control set is present —
but AGENTS.md had marked `.distort()`, `.delay*()`, `.voicing()` and `.bank()` as
"not in the verified vocabulary", which was really "not yet probed". Reproduce
with `node spike/p4-fx.mjs`, which renders a sustained saw note through each
control and reports the rms delta from the dry note — a no-op and a working
control are otherwise indistinguishable by reading code:

| Control | delta rms | note |
| --- | --- | --- |
| `.shape(0.6)` | +0.107 | waveshaper drive; peak 0.63 -> 0.94 |
| `.distort(2)` | +0.199 | **peak pinned at 1.0 — clips**; `"2:.5"` gentler (+0.059) |
| `.delay(0.5)` (+ `delaytime` / `delayfeedback`) | +0.018 | audible repeats; tail under the 1 s slice pad |
| `.tremolo(8)` / `.vowel("<a e i>")` | -0.012 / -0.013 | work |
| `.lpf` / `.hpf` / `.bpf` + `.resonance`, `.lpenv` | timbre moves | rms is a blunt detector for filters |
| `.crush()` `.coarse()` `.chorus()` `.roomsize()` | ~0 | **parse but no-op in this engine** |
| `.voicing()` | **silent** | renders no audio at all |

Consequence: drive and delay are usable, but `.shape()`/`.distort()` raise the
level enough to clip, so a driven part has to be re-levelled with
`spike/p4-levels.mjs` — the same RMS discipline as the `gain()` trap below.

### Banks are a name prefix

`.bank("X")` + `s("bd")` resolves sample id `X_bd`; there is no bank registry.
Registering `X_bd` in the local `samples({...})` map is therefore enough to make a
bank work, and the served `publicDir` stays a single flat directory. Machine kits
are not in `tidalcycles/dirt-samples` (per-voice folders only) — they come from
`ritchse/tidal-drum-machines`, one folder per voice. One real limitation: a map
value that is an *array* (`{ bd: [a.wav, b.wav] }`, selected with `s("bd:1")` or
`.n(1)`) fails to decode through this path, so banks register one file per voice.

---

## P0.2 — Kokoro in Node

Reproduce with `node spike/kokoro-tts.mjs`.

| Measurement | Result |
| --- | --- |
| Cold load (incl. ~90 MB download) | 14.4 s |
| Warm load | 1.0 s |
| Synthesis speed | **~1x realtime** (4.0-5.5 s to produce 5.0-5.7 s of audio) |
| Output format | mono, **24 000 Hz**, 32-bit float WAV |
| Voices shipped | 54 `.bin` files in `node_modules/kokoro-js/voices/` |
| `speed` control | monotonic: 0.85 -> 5.70 s, 1.00 -> 5.05 s, 1.25 -> 4.33 s |

### Findings that affect design

- **24 kHz, not 44.1 kHz.** Everything must be resampled to the project rate
  before mixing. `src/audio/dsp.mjs` needs a resampler, and it is not optional.
- **~1x realtime synthesis is slow.** A 12-round track with ~8 clips of ~5 s is
  ~40 s of speech, so roughly 40 s of batch synthesis. Acceptable for
  `voices warm`, and another reason TTS must stay a batch step (D1).
- **`list_voices()` console.tables and returns `undefined`.** Under our
  conventions modules must not log, so `itm voices list` must read the shipped
  `voices/*.bin` filenames itself. The published node build's table also lists
  only 28 voices while 54 files ship — do not treat its table as authoritative.
- **Voice path resolution uses `__dirname` if defined, else
  `import.meta.dirname`.** Under `node -e`, `__dirname` is the cwd, and voice
  loading fails with a path two directories up. Only an issue for throwaway
  scripts; real modules are fine.
- **Digits are read acceptably**: "45 seconds work." (2.10 s) vs "Forty five
  seconds work." (2.08 s). Still ship `numbers.mjs` for control over phrasing
  ("Forty-five" vs "Forty five" vs "2 for 5"), but Kokoro will not embarrass us.
- **Weights cache inside `node_modules`** at
  `node_modules/@huggingface/transformers/.cache/` (88 MB). `rm -rf node_modules`
  forces a re-download. `preflight` reports this.

---

## P0.3 — Scaffolding and environment gotchas

Three environment traps cost time and belong in the README:

1. **npm 11 blocks install scripts by default.** `esbuild`, `onnxruntime-node`,
   `ffmpeg-static` and `sharp` all failed silently-ish. Without approval Vite
   cannot run and Kokoro cannot load ONNX. Fix:
   ```bash
   npm approve-scripts esbuild onnxruntime-node ffmpeg-static sharp
   ```
   Recorded in `package.json` conventions; `preflight` should surface it.
2. **Playwright does not auto-download Chromium here.** Needs an explicit
   `npx playwright install chromium` (195 MB + 115 MB headless shell).
3. **Chromium also needs `--autoplay-policy=no-user-gesture-required`** when
   rendering without a user gesture.

### Delivered

| Path | Purpose |
| --- | --- |
| `bin/itm.mjs` | CLI entry, `itm` binary |
| `src/cli/index.mjs` | Commander program |
| `src/cli/commands/preflight.mjs` | `preflight` / `doctor` |
| `src/util/rational.mjs` | exact rationals, `greatestCommonMeasure` |
| `src/util/hash.mjs` | content hashing for the voice cache |
| `src/util/logger.mjs` | the only place that writes to the console |
| `src/util/paths.mjs` | project path resolution |
| `src/util/fs.mjs` | fs helpers |
| `tests/util/*.test.mjs` | 30 tests, all passing |

`npm test` -> 30 passed. `node bin/itm.mjs preflight` -> all checks green.

One design bug found by the tests: `Rat.of()` could not parse its own
`toString()` output, so a rational could not round-trip through a serialised
cache key or config file. `parseDecimal` now accepts `"n/d"` as well as decimals.

---

## Carry-forward for the execution plan

| Plan says | Change to |
| --- | --- |
| P4.3 `--segment-seconds 120` | **20 s**, and segment by whole bars |
| P3.4 assumes 44.1 kHz throughout | Kokoro arrives at 24 kHz; resampling required |
| P2.3 provider returns "Float32Array" | It returns a transformers.js `RawAudio`; audio is 24 kHz mono |
| P2.3 `list_voices()` for `voices list` | Reads `voices/*.bin`; kokoro-js's own method logs and returns void |
| P4 assumes one long render | Quadratic cost makes segmentation mandatory, not optional |
| — | Fresh page per render; re-entrancy is broken despite returning success |
| — | Asymmetric segment padding is required for seamless joins |
