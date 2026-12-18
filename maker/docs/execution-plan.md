# Execution Plan

Prototype build order for `interval-track-maker`. Each phase ends with something
runnable, so progress is demonstrable without waiting for the end.

Read `docs/decisions.md` first — the constraints recorded there are binding on
the phases below.

---

## P0 — Scaffolding and de-risking

**Status: complete.** See [`docs/p0-findings.md`](p0-findings.md) for measured
results. Both spikes passed. Four results changed P4's design; the corrections
are listed at the end of that document and applied below.

**Goal:** an empty CLI that can prove the two risky integrations work on this
machine before anything is built on top of them.

Two spikes run *first*, in this order, because a failure in either one changes
the architecture:

### P0.1 Spike: Strudel offline render on Windows

Highest-risk item in the whole project. `@strudel/web` exports
`renderPatternAudio(pattern, cps, beginCycle, endCycle, sampleRate, maxPolyphony,
multiChannelOrbits, filename)`, which builds an `OfflineAudioContext`, calls
`startRendering()`, and WAV-encodes. It touches `window`, so it cannot run in
plain Node.

Spike must establish:

- A Vite dev server serving a ~30-line harness page that imports
  `@strudel/web`, calls `initStrudel()`, then `evaluate()`.
- Playwright + Chromium loading that page.
- **Blob capture without the download dance.** `renderPatternAudio` returns
  `undefined` and triggers a synthetic `<a download>` click. Rather than relying
  on Playwright's `download` event, inject an override of
  `URL.createObjectURL` that stashes the Blob and hands it back to Node as
  base64. Prefer this; fall back to `page.waitForEvent('download')` only if the
  override proves unreliable.
- Chromium's memory ceiling for a long `OfflineAudioContext`. This drives the
  P4 segmentation decision.
- `renderPatternAudio` resets global audio state; confirm `initStrudel()` can be
  re-called afterwards so a single process can render many segments.

Exit criterion: `spike/strudel-render.mjs` writes a 10-second techno kick
pattern to a WAV that is audibly correct.

### P0.2 Spike: Kokoro in Node 24

- `KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' })`
- `tts.generate(text, { voice: 'af_heart', speed })` → `audio.save(path)`
- Measure cold-start time (weight download) and warm synthesis time, to size the
  `voices warm` UX.
- Confirm `tts.list_voices()` output matches the 28 voices in the model card.
- Confirm `speed` behaves sanely at 0.9–1.15 — coach pacing, not chipmunk.

Exit criterion: `spike/kokoro-tts.mjs` synthesises one clip under 5s warm.

### P0.3 Scaffolding

- `package.json`: ESM (`"type": "module"`), Node ≥ 20, `bin/itm.mjs`.
- Dependency set: `commander`, `zod`, `vite`, `playwright`, `ffmpeg-static`,
  `kokoro-js`. `vitest` for tests. No framework, no UI dependencies.
- `src/util/{logger,hash,fs,rational}.mjs`
- **`src/util/rational.mjs` is built now, not later** — the snap algorithm in
  P1.3 needs exact arithmetic and retrofitting it is painful.
- `itm preflight` (alias `doctor`): checks ffmpeg resolution, Chromium
  availability, Kokoro weight cache, and reports actionable fixes.

Exit criterion: `node bin/itm.mjs preflight` reports green.

---

## P1 — Plan, timeline, and the bar-snap algorithm

**Status: complete.** 94 tests pass. `itm render --dry-run` and `--json` work;
rendering itself arrives in P2–P4.

**Goal:** correct time arithmetic and a `--dry-run` that explains itself. No
audio yet.

### P1.1 Spec schema (`src/plan/schema.mjs`, zod)

```
name, label, reps, work, rest, leadIn, coolDown,
style (techno|house|dnb|bells-only),
bpm?, snap (bool, default true), bpmTolerance (default 6),
halfway ( { frac: 0.5 } | { sec: 20 } | off ),
voice ( { enabled, provider, model, voiceId, speed } ),
cues ( { intro, boundary, midpoint, countdown, progress, encouragement, outro } ),
mix ( { musicGainDb, voiceGainDb, duckDb, targetLufs, format: 'mp3' } )
```

`work`, `rest`, `leadIn`, `coolDown` and the halfway offset accept decimal
seconds (`22.5`) and are stored as exact rationals.

### P1.2 Timeline (`src/plan/timeline.mjs`)

**Single source of truth for all time arithmetic.** Music generation, voice
placement, bell placement and the cue sheet all consume this one structure —
nothing else computes seconds.

```js
{ segments: [ { kind, index, rep, total, startSec, endSec, durationSec } ],
  workSpans, restSpans, cues: [ { id, atSec, ... } ] }
```

Required behaviours:

- `reps === 1` with no rest → single continuous work span, no rest bells.
- `rest === 0` → continuous work with periodic progress cues (EMOM-style).
- `leadIn`/`coolDown === 0` → no lead-in/outro bells.
- Boundary cues derived, never hand-placed: work start, work midpoint, work end.
- Every cue carries `deadline` = next boundary, so phrase eligibility can be
  checked against available room.

### P1.3 Bar-snap algorithm (`src/plan/snap.mjs`)

Goal: choose a bar length `L` such that every work and rest interval is a whole
number of bars, and `BPM = 240 / L` lands near the style's target.

```
L  = g / k            for integer k ≥ 1
g  = gcd(work, rest)  (exact rational gcd)
BPM = 240 / L = 240k / g
work bars = work / L = k · (work / g)      always an integer
rest bars = rest / L = k · (rest / g)      always an integer
```

Search `k` over the integers that put `BPM` inside the style's accepted range,
then score:

1. **Primary:** `|BPM - target|` — smallest wins.
2. **Secondary (tiebreak):** bonus if `leadIn / L` and `coolDown / L` are also
   integers.
3. **Tertiary:** prefer a round BPM.

This yields at least one candidate always (`k = 1` is valid for any `g`), so the
failure mode is only "all candidates are outside the BPM range" — in which case
fall back to `snap: false`, pick the style's default BPM, and warn.

Worked examples:

| work / rest | g | best k | BPM | L (s) | work bars | rest bars |
| --- | --- | --- | --- | --- | --- | --- |
| 45 / 15 | 15 | 8 | 128 | 1.875 | 24 | 8 |
| 40 / 20 | 20 | 11 | 132 | 1.818 | 22 | 11 |
| 20 / 10 | 10 | 5 | 120 | 2.0 | 10 | 5 |
| 45 / 15 @ DnB | 15 | 11 | 176 | 1.364 | 33 | 11 |
| 22.5 / 15 | 15 | 8 | 128 | 1.875 | 12 | 8 |

**The search space is bounded by the style's BPM range, not just the maths.**
Techno's range is 118–142, so for 45/15 only `k = 8` is legal. Aligning the
lead-in too would need `g = gcd(45,15,5) = 5`, giving `BPM = 48k`, and the only
`k` in range would be non-integer — so a 5 s lead-in is *not* achievable at a
musical tempo for 45 s intervals. See "alignment extends to the whole timeline"
below.

### Alignment extends to the whole timeline

Aligning work and rest is not sufficient on its own. If the lead-in is not a whole
number of bars, every later boundary is shifted off the grid by a fixed fraction
of a bar — with a 5 s lead-in at 128 BPM the work bells all land 2/3 of a bar
late, which is a 1.3-beat error on every single interval.

So `snap.mjs` searches two candidate sets, in priority order:

1. `g` over work + rest + lead-in + cool-down. If any tempo in range divides all
   four, the entire timeline sits on the grid untouched.
2. `g` over work + rest only, as a fallback. Lead-in and cool-down are then
   rounded to the nearest whole bar and the change is reported as a diagnostic,
   because leaving them alone would misalign everything after.

For `classic-hiit-45-15` (lead-in 5, cool-down 20) this moves the lead-in to
5.625 s and cool-down to 20.625 s at 128 BPM, and says so on stderr. An interval
boundary's bar position is therefore always an integer; only the countdown beeps
(1 s apart by design) and the midpoints of odd-bar-length intervals (beat 3) are
not.

Edge cases to handle explicitly: `work=50, rest=7` → `g = 1` → `BPM = 240k`,
every candidate out of range → fall back and warn. Must not crash. `rest = 0`
(continuous work) removes the second constraint entirely, so the bar only has to
divide work.

Unit tests cover: every work/rest span is a whole number of bars; the midpoint
lands on a bar line or beat 3; `gcd` over decimals; the out-of-range fallback; and
that a zero-length span counts as absent rather than unaligned.

### P1.4 CLI surface and `--dry-run`

```
itm render --reps 12 --work 45 --rest 15 [--preset ...] [flags]
itm presets list
itm phrases list [--category ...] [--json]
itm voices list | warm
itm preview ...
itm preflight
```

`--dry-run` prints the resolved spec, the segment table, the derived cue sheet
with exact timestamps, the chosen BPM/L with `snapped: true|false`, and the
Strudel code that *would* be rendered. This is the main debugging surface for
the whole project — it gets built early and used at every later phase.

Exit criterion: `itm render --reps 8 --work 45 --rest 15 --dry-run` produces a
correct, readable cue sheet at BPM 128.

---

## P2 — Phrase catalogue and TTS

**Status: complete.** 178 tests pass. `itm voices list`, `itm voices warm`, and a
`--dry-run` that reports what will be spoken and whether it is cached.

**Goal:** the content layer, complete and cached. Highest value per unit of
effort, and independent of the music engine.

### P2.1 Catalogue (`content/catalogue.json`)

Seeded from `content/catalogue.seed.json` (the brainstorm output, minus the
`form` category per D2).

Schema:

```json
{ "id": "enc.strong_work", "category": "encouragement",
  "text": "Strong work.", "weight": 1.0,
  "minRestSec": 8, "maxDurationSec": 4.0,
  "onlyAtRep": null, "notAfterRep": null }
```

`minRestSec` and `maxDurationSec` are the eligibility engine from the original
brief — a phrase is a *candidate* only if it fits the slot. Encouragement is
gated on `minRestSec: 8` so short rests stay silent rather than clipped.

D2 is the rule most likely to be broken by a well-meaning catalogue edit, so it
is enforced at load time rather than by convention: the `form` category is
rejected with a specific message if reintroduced, and any phrase naming a body
part or movement is rejected by term list. Also rejected: unknown categories,
duplicate ids, unknown template tokens, and mutually exclusive rep constraints.
`$comment` keys are stripped so a documented catalogue still validates strictly.

### P2.2 Templates and numbers (`src/content/`)

- Template expansion for `{label}` `{n}` `{total}` `{reps}` `{remaining}` `{done}`
  `{secs}` `{work}` `{rest}` `{rounds}` `{round}`.
- **Number-to-words** (`numbers.mjs`). Never hand a digit to TTS — "45" and
  "forty-five" are read inconsistently across engines, and the intro is the one
  line the user most needs to trust. English ordinals need care: irregulars to
  twenty, then only the *final* word changes ("forty-five" becomes "forty-fifth",
  and a tens word ending in y becomes "fortieth", not "fortyieth").
- Selection (`select.mjs`): filter by eligibility, then weighted pick without
  immediate repeats. Progress and round-count phrasing is **derived, not
  randomised** — "Two rounds left" is a fact, not a matter of taste.
- A phrase needing a token with no value for that cue (`{secs}` in an outro slot)
  is rejected rather than thrown on.

Default placement keeps a 12-round track to 8 spoken clips, inside D3's 4-8
target. Bells carry every boundary; the midpoint stays a ping unless
`--midpoint-voice` opts in.

### P2.3 Batch synthesis with cache (`src/tts/`, `src/audio/voices-cache.mjs`)

- Provider interface: `synthesise(text, { voiceId, speed }) -> { audio, sampling_rate }`.
- `kokoro.mjs` (default), `edge.mjs`, `sapi.mjs` (Windows `System.Speech`,
  zero-install last resort), `openrouter.mjs` (stub for D1's paid upgrade).
- Cache key = `sha256(provider|model|voice|speed|text)` via `src/util/hash.mjs`.
  It covers *everything* that changes the audio, so a voice change invalidates
  correctly instead of handing back the wrong voice. A render reads the cache
  only and never invokes a provider.
- Cache stores 32-bit float WAV at the **provider's native sample rate**
  (Kokoro is 24 kHz), so no resampling happens before the mixer asks for it.
- `itm voices warm --category <name>` or `--preset <name>` pre-renders.
- `itm voices list` reports availability and voices per provider, reading the
  shipped `voices/*.bin` files. **Do not call `kokoro-js`'s own `list_voices()`**:
  it console.tables and returns `undefined`, which breaks the no-logging rule in
  AGENTS.md, and its table omits 26 of the 54 shipped voices. Note also that the
  id encodes accent in the *first* character (`af_` is US female, `bm_` is UK
  male), not the second.
- Budget for ~1x realtime synthesis: 19 encouragement phrases take ~37 s.

### P2.4 `voices preview`

`voices warm --category` doubles as an audition: speak a handful of catalogue
lines through the chosen voice before committing to a full track. Answers D1's
"which voice" question empirically rather than by ear from a model card.

Exit criterion, met: `itm voices warm --category encouragement` renders, and a
second `render --dry-run` reports that every spoken clip is already cached.
---

## P3 — Bells, mixing, and the bells-only milestone

**Status: complete.** 252 tests pass. The `bells-only` preset renders a real MP3.

**Goal:** a complete, usable track with **no music engine**. This is the "simpler
track" from the original brief and it is a genuine deliverable, not a
placeholder — it de-risks the mixing pipeline before Strudel is involved.

### P3.1 `src/audio/dsp.mjs`

WAV codec (16-bit int and 32-bit float), cubic-Hermite resampler, buffer maths,
one-pole filters, and a swept-sine generator.

**A resampler is required, not optional.** Kokoro emits 24 kHz mono,
Strudel 44.1 kHz, so speech must be converted before mixing. Cubic rather than
linear interpolation: linear audibly dulls consonants, and the difference is
three lines. Linear *decimation* (nearest-neighbour) is what to avoid, and the
tests assert a constant signal survives resampling.

### P3.2 Bell synthesis (`src/audio/bells.mjs`)

Six cues, additive with inharmonic partials and per-partial decay — the reason a
bell sounds like metal rather than an organ.

| Cue | Character |
| --- | --- |
| workStart | single, bright, 880 Hz — "go" |
| workEnd | **double**, low, 440 Hz — "stop" |
| intervalMidpoint | **double**, high, 1320 Hz, drier — "halfway through this one" |
| countdown | single, very short, 660 Hz, pure — a tick, not a boundary |
| introChime / outroChime | soft, low, framing only |

The midpoint sits a fifth above the work-start bell with a shorter decay, so it
reads as a different event rather than a repeat (D4). Doubles **overlay** their
strikes rather than concatenating them.

### P3.3 Drum pack (`src/audio/drums.mjs`)

Kick, clap, closed/open hat, rim, perc — synthesized locally and seeded.
Two reasons this is not a placeholder: no network at render time, and
determinism. Strudel's own `noise()` is unseeded, so noise-based voices differ
between renders (verified, P0); our pack does not.

### P3.4 Mixing (`src/audio/mix.mjs`, `ffmpeg.mjs`)

Mixing, placement and ducking happen **in JS**. ffmpeg does the encode only
(`loudnorm` + `libmp3lame`).

**This changed from the plan, deliberately.** The plan said to duck with
`sidechaincompress`. By the time a sidechain filter runs, bells and speech are
already summed on one audio bus, so "only voice ducks the music" (AGENTS.md) would
be a convention rather than a guarantee. Here the duck envelope is constructed
from **voice clip timings alone**, so a bell cannot duck by construction.

Clips are conformed to 44.1 kHz stereo, placed by additive mixing, and the master
is normalised before encoding. Alongside each MP3 the plan can be emitted as a
cue-sheet manifest.

### P3.5 Genre stub

`bells-only` wired through as a real style. `render` on any other style explains
that the music engine arrives in P4 rather than writing a silent file; `--force`
overrides it to hear the cue layer alone.

Exit criterion, met: `itm render --preset bells-only-45-15` writes an MP3 whose
bells land within one analysis window of plan. Verified by decoding the MP3 back
to WAV and comparing onsets: **all 25 bells within 20 ms, all 7 spoken clips
present**. Reproduce with `node spike/p3-verify.mjs`.

---

## P4 — Strudel music

**Goal:** real music, bar-aligned to the interval structure.

### P4.1 Generator (`src/music/generate.mjs`)

Walks the timeline and emits a Strudel code string. One cycle = one bar, via
`setcpm(BPM / 4)`.

The arrangement is **generated per bar from the timeline**, not looped. That is
what lets the track change at the right moment:

- Build/riser during the final bars of rest.
- Drop the arrangement at each work start.
- Thin it out during rest (drop the kick, keep hats — audible relief).
- Full arrangement through the final work interval.
- Outro tail in `coolDown`.

### P4.2 Styles (`src/music/styles/{techno,house,dnb}.js`)

Each exports `{ targetBpm, bpmRange, voices }` where a voice is a Strudel pattern
expression. Drums route through the P3.3 local pack via `samples()`.

### P4.3 Renderer (`src/music/render.mjs`)

Playwright + Chromium + the P0.1 harness.

**Segmentation is mandatory, not an optimisation.** Render cost is quadratic in
segment length (measured: 60 s of audio took 88 s of wall time; 300 s crashed the
renderer outright). Render in ~20 s slices, each on a **fresh page** — re-entrancy
is broken despite `renderPatternAudio` returning successfully.

Three details that are not optional:

1. **Segment by whole bars, not by seconds.** A 20 s slice at 128 BPM is 10.67
   bars, which puts seams mid-bar. Choose a bar count targeting ~20 s so every
   seam lands on a bar line and the cycle maths stays integer-exact.
2. **Asymmetric padding.** Pad the right side of every slice except the last, and
   the left side of every slice except the first. A left pad on the first slice
   starts at negative cycle and adds audio a continuous render would not have.
3. **Trim the pad in frames**, not cycles. Trim errors silently produce a
   length-mismatched file.

Join quality measured at 70 dB SNR across the seam — indistinguishable from the
render's own LSB noise.

Exit criterion: a 12-round techno track whose kick enters exactly on the work
bell and whose arrangement thins during every rest.

---

## P5 — Polish and documentation

- Preset files (`presets/*.json`): `emom-45-15`, `tabata-20-10`,
  `classic-hiit-45-15`, `sprint-30-15`, `long-90-60`, `pyramid-40-20`.
- `--drums dirt` mode, cached locally on first use — the D8 follow-up.
- `README.md`: every subcommand, every flag, worked examples, the audio
  vocabulary (which bell means what), and a troubleshooting section built from
  real `preflight` failures.
- Resolve Q1–Q4 from `docs/decisions.md`.
- CI-less test suite green: `npm test`.

---

## P6 — Publishing (phase A)

The publish target: turn the engine's output into a static site. Full contract in
`docs/publish-scope.md`.

- `itm publish`: render preset × genre pairs (`src/publish/catalogue.mjs`) through
  the **same** `renderAudio` path as `render`, write `tracks.json` (into `../site/`).
- `tracks.json` is the single contract: every card field, the filters, and the
  live WORK/REST readout derive from it. `segments` (already computed by the
  timeline) drive the readout, so the browser recomputes no time.
- The site (`site/`) is vanilla HTML/CSS/JS — card grid, filters, mini player,
  Media Session, wake lock — with no build step.
- Idempotent re-publish. `itm publish` defaults to local assets: the MP3s ship in
  `audio/` with the site, because iOS WebKit refuses GitHub Release assets
  (`publish-scope.md` §3). `dnb`'s parked level inversion was re-measured
  per bar and did not reproduce (V3).

Exit criterion: `itm publish --dry-run` lists the catalogue; a real publish yields
a `site/` directory that plays in a browser with a correct live phase readout. Met.

---

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| ~~Chromium `OfflineAudioContext` memory ceiling~~ | ~~P4 blocked~~ | **Resolved in P0**: memory is not the binding constraint, time is. Quadratic cost -> mandatory ~20 s segmentation |
| `renderPatternAudio` global audio state is not re-entrant | Multi-segment renders fail | **Confirmed in P0.** Returns success anyway. Fresh page per render |
| Segment joins drop notes ringing across the boundary | Audible clicks at every seam | **Confirmed in P0.** `queryArc` filters on onset. Fixed by asymmetric padding; measured 70 dB |
| Kokoro first-run weight download is slow | Poor first impression | `preflight` reports cache state; document one-time cost |
| Midpoint ping not distinguishable from boundary bells while moving | Cue is useless | Distinct timbre (P3.2); audition during exercise, not at a desk |
| Synthesized drums sound wrong | Track is unpleasant | D8 makes this explicitly revisitable; `--drums dirt` planned |
| Snapped BPM lands far from genre character | Wrong-feeling music | `--bpm` override + `snapped: false` warning |
| Kokoro emits 24 kHz, music renders at 44.1 kHz | Mixing artefacts if ignored | Resampler in `dsp.mjs` (P3.1) |

## Definition of done for the prototype

1. `itm render --reps N --work S --rest T` produces an MP3 whose interval
   boundaries coincide with audible bar lines.
2. Bells mark every work start, work end, and interval midpoint.
3. Voice delivers the intro, ~4-8 encouragement/progress lines, and an outro.
4. Re-running the same command produces a bit-identical MP3 from cache.
5. `README.md` lets someone unfamiliar reproduce a track from scratch.
