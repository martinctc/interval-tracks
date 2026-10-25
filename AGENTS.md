# AGENTS.md

Context for working in this repo. Read `docs/decisions.md` (binding design
constraints) and `docs/execution-plan.md` (phase plan) before changing anything.

## What this is

A CLI that generates interval-workout audio tracks from code: programmatically
generated techno/house/DnB music, bell and ping cues marking interval
boundaries, and sparse spoken encouragement — mixed and exported to MP3.

**Layout — three repos side by side, only one published:**

| Folder | What it is | Remote |
| --- | --- | --- |
| `interval-track-maker` | this repo — the generator | none (local-only) |
| `interval-track-editor` | the mini Strudel live-coding editor | none (local-only) |
| `interval-tracks` | the published Pages site (`index.html` + `tracks.json` + `covers/` + `audio/`) | `martinctc/interval-tracks` |

## Current state

**P0–P4 complete. P5 partly done. Publishing (phase A) implemented.** Read
`docs/handover.md` first — it says what is outstanding and what is deliberately
parked.

| Path | Status |
| --- | --- |
| `docs/handover.md` | **Start here to understand.** State, open items, and the bugs that cost the most time |
| `docs/runbook.md` | **Start here to *do*.** Copy-paste recipes: the Strudel editor, editing a score, auditioning, publishing/deploying |
| `docs/decisions.md` | Binding constraints D1–D9, open questions Q1–Q4 |
| `docs/execution-plan.md` | Phases P0–P6 with exit criteria |
| `docs/p0-findings.md` | Measured Strudel behaviour; **read before touching `src/music/`** |
| `docs/publish-scope.md` | Publishing site (`interval-tracks`): the `itm publish` + `tracks.json` contract |
| `content/catalogue.seed.json` | Phrase catalogue, no `form` category, plus `roundAck` |
| `content/score.techno` | Hand-editable music; see `itm score` |
| `bin/`, `src/util/`, `src/cli/` | CLI: `render`, `score`, `audition`, `voices`, `publish`, `preflight` |
| `src/plan/` | Schema, snap, timeline, presets |
| `src/content/`, `src/tts/` | Catalogue, phrase selection, TTS, voice cache |
| `src/audio/` | DSP, bells, drums, ffmpeg, mixer |
| `src/music/` | Strudel generator, styles, renderer, score |
| `src/publish/` | Publish catalogue + `tracks.json` manifest (pure, no rendering) |
| `site/` | The static site source (vanilla HTML/CSS/JS) consumed from `tracks.json`. `publish` copies it into `dist/`, so UI fixes made in the `interval-tracks` clone must be synced back here or the next publish reverts them |
| `spike/` | Measurement scripts behind the comments in the code |
| `../interval-track-editor` | Mini Strudel live-coding editor — **a separate local repo beside this one** (`npm start` opens Chromium). Not published. See `docs/runbook.md` §1 |

Working commands:

```bash
npm test                 # 398 passing
node bin/itm.mjs preflight
node bin/itm.mjs render --preset classic-hiit-45-15 --dry-run
node bin/itm.mjs render --preset classic-hiit-45-15       # 12 min track in ~55 s
node bin/itm.mjs score -o content/score.techno             # dump the music as text
node bin/itm.mjs render --score content/score.techno
node bin/itm.mjs voices warm --preset classic-hiit-45-15
node bin/itm.mjs audition                                 # judge cues, drums, voices by ear
node bin/itm.mjs publish --dry-run                        # list the site catalogue, render nothing
node bin/itm.mjs publish                                  # render + assemble dist/
node spike/editor.mjs                                    # (moved out) see ../interval-track-editor
node spike/p4-levels.mjs 2 45 15 techno --bars           # per-bar level by section
node spike/p4-align.mjs out/x.mp3 45 128                  # kick vs bell, in ms
```

A render never synthesises speech — it only mixes. Warm the cache first or the
lines are silent; the warning it prints is a runnable command.

## Setup on a fresh machine

```bash
npm install
npm approve-scripts esbuild onnxruntime-node ffmpeg-static sharp
npx playwright install chromium
```

npm 11 blocks install scripts by default. Without the approve step Vite cannot
run and Kokoro cannot load ONNX, and the failures are confusing.

## Stack

| Concern | Choice |
| --- | --- |
| Runtime | Node ≥ 20, ESM (`"type": "module"`) |
| CLI | `commander`, entry `bin/itm.mjs`, binary name `itm` |
| Schema validation | `zod` |
| Music | `@strudel/web` (`initStrudel` → `evaluate` → `renderPatternAudio`) |
| Music rendering | `vite` harness page + `playwright` Chromium (`OfflineAudioContext`) |
| TTS | `kokoro-js` (Kokoro-82M, in-process, `device: 'cpu'`) |
| Mixing | `ffmpeg-static` (no system ffmpeg required) |
| Tests | `vitest` |

**No UI. No framework. No database.**

## Conventions

- Files: `snake_case.mjs`. Directories: lowercase, no underscores.
- Modules: pure functions where possible; return data, don't log. Logging goes
  through `src/util/logger.mjs` only.
- **All time arithmetic lives in `src/plan/timeline.mjs`.** Nothing else computes
  seconds. This is the single most important structural rule in the repo.
- Seconds are stored as **exact rationals** (`src/util/rational.mjs`), not
  floats. Interval lengths are frequently non-integer and the bar-snap algorithm
  in `src/plan/snap.mjs` must be exact.
- TTS is a **batch step, not inline**. `voices warm` populates a content-hash
  cache; `render` only mixes. A render must never hit the network.
- Determinism is a feature: same seed + same spec ⇒ identical output. Any
  randomness goes through the seeded PRNG in `src/util/random.mjs` (mulberry32),
  never `Math.random()`.
- `loadCatalogue` throws on a catalogue that breaks D2. That is deliberate: the
  catalogue is user-editable and the guard must survive well-meaning edits.

## Invariants — do not violate

These come from `docs/decisions.md` and apply to every change:

1. **Workout-agnostic (D2).** Never name a body part, movement, or training
   discipline. Never infer an exercise from interval numbers. The intro
   announces structure via `--label` only. The `form` phrase category is deleted
   and must not be reintroduced.
2. **Bells are boundaries, voice is commentary (D3).** Default to silence over
   chatter. Adding a spoken cue needs a reason.
3. **`intervalMidpoint` ≠ `trackHalfway` (D4).** One is positional within a work
   interval; the other is progress through the workout. Do not merge them.
4. **BPM is derived, not chosen (D5).** The snap algorithm in `snap.mjs` owns
   tempo. `--bpm` is an override that must set `snapped: false` and warn.
   Alignment covers **the whole timeline**, not just work/rest: an
   incompatible lead-in is rounded to a whole bar, or every later boundary
   would sit a fraction of a bar late.
5. **Only voice ducks the music (P3.4).** The duck envelope is built from voice
   clip timings alone, in `mix.mjs`. Never route bells through it — ducking on
   bells would make the track pump at every boundary instead of only under
   speech.
6. **Phrases gate on the slot they land in.** A spoken clip must fit: enforce
   `minRestSec` / `maxDurationSec` and the cue's `deadline` from the timeline, so
   nothing is truncated mid-word. Silence is the correct fallback.
7. **D2 is enforced, not documented.** `loadCatalogue` rejects the `form`
   category and any phrase naming a body part or movement. Do not weaken this to
   a warning.

## Verifying changes

```bash
npm test              # vitest
node bin/itm.mjs preflight    # ffmpeg, Chromium, Kokoro cache
node bin/itm.mjs render --reps 8 --work 45 --rest 15 --dry-run
```

`--dry-run` is the primary debugging surface — it prints the resolved spec,
segment table, cue sheet with timestamps, the chosen BPM and whether it snapped,
and the Strudel code that would be rendered. Use it before anything expensive.

There is no lint or typecheck step configured. Do not add one uninvited.

## Known traps

All measured, not assumed. Details in `docs/p0-findings.md`.

- **In zod 4, `.default()` skips transforms; use `.prefault()` for rationals.**
  `rat().default(0)` substitutes a raw `Number`, so the field silently stops
  being a `Rat` and crashes downstream with "v.isPositive is not a function".
  `(0).toString()` looks like a valid fraction, so this hides from casual checks.
- **In zod 4, `z.object()` strips unknown keys.** Use `z.strictObject()` where a
  typo should be an error rather than a silent no-op.
- **Never reuse a short variable name for two things in one scope.** A
  `const c` for a Catmull-Rom coefficient shadowed the channel index `c` and
  threw "Cannot access 'c' before initialization" at first resample.
- **`undefined * 0` is `NaN`.** `spec.gapSec` is absent on single-hit bells, so
  `seconds + spec.gapSec * (hits - 1)` silently produced a zero-length buffer.
  Default it: `const gapSec = spec.gapSec ?? 0`.
- **A snapped tempo is only in range if the style's `bpmRange` allows it.** The
  maths may allow a tempo that no genre wants; the range is the real constraint.
- **`setcpm` takes cycles per minute, not BPM, and 1 cycle is 4 beats.** Use
  `setcpm(BPM / 4)` and `cps = BPM / 4 / 60`. Writing `setcpm(BPM * 4 / 60)`
  renders the whole track at a third of the intended tempo with **no error**.
  Verify tempo by measuring onset spacing in the output, never by reading code.
- **Render cost is quadratic in segment length.** 20 s of audio = 1.6 s of
  wall time; 60 s = 88 s; 300 s crashes the renderer. Segmentation is mandatory.
  ~20 s slices, chosen as a whole number of bars.
- **`renderPatternAudio()` is not re-entrant.** A second call in the same page
  logs "cannot connect to an AudioNode belonging to a different audio context"
  yet returns a normal-looking Blob. Use a fresh page per render.
- **Segment joins need asymmetric padding.** `renderPatternAudio` triggers only
  haps whose *onset* is in range, so notes ringing across a boundary are lost.
  Pad right on every slice except the last, left on every slice except the
  first, and trim the pad **in frames** (`padSeconds / cps * sampleRate`).
- **`renderPatternAudio()` returns `undefined`** and fires a synthetic
  `<a download>` click. Capture the Blob by overriding `URL.createObjectURL` and
  `preventDefault()` on `a[download]` clicks; do not wrap
  `document.createElement`, which superdough also uses.
- **Filter names are `lpf` / `hpf` / `bpf`.** There is no `hcut`.
- **`gain()` is a linear multiplier, not decibels.** `.gain(-20)` amplifies by
  20x and clips to full scale — measured RMS 0.946 at peak 1.0, which made the
  *quiet* sections the loudest thing in the mix and pinned every slice's peak at
  1.0. The `db` suffix is not an escape: `gain(-20db)` fails to parse and
  `gain("-20dB")` lands a factor of ten high. Use `db()` from
  `src/music/styles/common.mjs`, which emits a plain number literal.
- **A windowed pattern must be shifted to its absolute bar.** `generateMusic` emits
  bars at cycles `0..toBar-fromBar`, but the renderer queries at the slice's
  absolute cycles. `queryArc` does not clamp — it **tiles** the pattern across the
  window (measured 120 haps where 62 belonged), so the slice comes out louder and
  denser than the same bars rendered whole. `.late(fromBar)` fixes it; one cycle is
  one bar, so the shift is exact.
- **Slice index is not bar index.** In `MusicRenderer.render`, `i` counts slices
  but the window must be `i * sliceBars`. Using `i` raw made every slice after the
  first replay bars it had already played.
- **Trim pads through `cps`.** The pad is in cycles; frames are
  `padSeconds / cps * sampleRate`. Multiplying cycles straight by `sampleRate`
  trimmed 0.53 s of a 1 s pad at 128 BPM, so every slice kept most of its pad and
  the track came out 117 s instead of 105 s with every boundary drifting late.
- Strudel has **no built-in drum samples**. `bd`/`sd`/`hh` are not in the sound
  map; drum audio must be synthesized (D8) and served from a local path via
  `samples({ bd: 'kick.wav' }, baseUrl)`.
- **Never hand the renderer an empty sample map.** `dirtSampleMap()` runs with the
  network off and no fallback: with an uncached pack it returns `{}`, and because
  Strudel ships no drum samples that plays **no drums at all**, silently. Use
  `resolveDrumSamples()`, which fetches the pack once and falls back per voice to
  the synthesized pack. A render that loses the drum bed leaves only the melodic
  layer, which is where the "every genre sounds the same" bug came from.
- **The fx vocabulary was under-stated.** "Not verified" was not "not supported":
  `.distort()`, `.delay()`+`.delaytime`/`.delayfeedback`, `.tremolo()`, `.vowel()`
  and the filters all work. `.crush()`, `.coarse()`, `.chorus()` and `.roomsize()`
  parse but do nothing in this engine, and `.voicing()` renders silence. `.shape()`
  and `.distort()` raise the level a lot (`.distort(2)` pins the peak at 1.0), so a
  driven part must be re-levelled with `spike/p4-fx.mjs` / `spike/p4-levels.mjs`.
- **A bank is a name prefix, not a registry.** `.bank('X')` + `s('bd')` resolves
  sample id `X_bd`, so a bank works only if `X_bd` is in the local `samples({...})`
  map — the flat `publicDir` stays one directory. Machine kits are not in
  `tidalcycles/dirt-samples`; they come from `ritchse/tidal-drum-machines` (see
  `BANKS` in `src/audio/dirt.mjs`). A style declares `banks: ['TR909']` and the
  renderer fetches exactly those voices. Array values for `s('bd:1')`/`.n(1)`
  variants do not decode through this path.
- **No two styles may share a key.** `chordNotes()`/`bassline()` default to
  A minor (`root = 9`), so a style that forgets its `key`/`scale` silently plays
  techno's pitches and chord. Each style sets `key`/`scale`/`chordDegree`; the
  `style identity` tests guard that they stay distinct. Adding a style means adding
  it to `STYLES` in `src/music/generate.mjs`, to `src/plan/styles.mjs`, and to the
  test `GENRES`/`BREAKBEAT` lists.
- **A ported style is not a literal port.** The hand-written sources used `.bank()`
  (a no-op unless the bank is registered), `sd` (not in the kit — it is
  `bd cp hh oh rim perc`), `.voicing()` (renders silence here), and a `sine.range()`
  LFO (measured to not modulate). `.distort()`/`.delay*()` are fine — see the fx
  bullet above. Substitute what the harness has; for the dubstep wobble that was a
  lowpass *pattern* on the eighth notes.
- **Kokoro emits 24 kHz mono 32-bit float**, not 44.1 kHz. Resampling is
  mandatory. Strudel's renderer emits 44.1 kHz 16-bit int.
- **Do not use `kokoro-js`'s `list_voices()`** — it console.tables and returns
  `undefined`, and its table omits 26 of the 54 shipped voices.
- **A Kokoro voice id encodes accent in the first character**, not the second:
  `af_heart` is US female, `bm_george` is UK male, `jf_alpha` is Japanese female.
- **Kokoro weight cache lives inside `node_modules`** (88 MB). `rm -rf
  node_modules` forces a re-download.
- **`VoiceCache.dir` must be threaded through `clipCachePath(key, dir)`.** The
  helper defaults to the project cache dir, so ignoring it silently writes to the
  wrong place and a custom directory appears to do nothing.
- Strudel is AGPL-3.0-or-later. Fine for personal use; do not assume this code
  can be relicensed or shipped commercially without checking.