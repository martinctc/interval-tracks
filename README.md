# interval-track-maker

A CLI that generates interval-workout audio from code: bar-aligned techno under
bell cues and sparse spoken encouragement, mixed to one MP3.

```bash
npm install
npm approve-scripts esbuild onnxruntime-node ffmpeg-static sharp
npx playwright install chromium
npm test
node bin/itm.mjs preflight
node bin/itm.mjs render --preset classic-hiit-45-15
```

`preflight` checks everything the render path needs and says which piece is
missing. Run it first on a new machine.

## Related repos

This project is **three repos**, sitting side by side. Only the last is published.

| repo | what it is | published |
| --- | --- | --- |
| `interval-track-maker` | **this repo** — the generator: music, speech, mix, `itm render` / `itm publish` | no |
| `interval-track-editor` | a mini Strudel editor for live-coding a groove by ear before it becomes a score | no |
| `interval-tracks` | the published website (`index.html` + `tracks.json` + `covers/`) | **yes** |

Switch repo when the task changes layer:

- **Live-editing a groove by ear** → `../interval-track-editor` (`npm start`; see
  `docs/runbook.md` §1). The score it helps you write lands back here as
  `content/score.<style>`.
- **The website itself** → the deployed files live in `../interval-tracks`, but
  you normally change them only by running `itm publish` here and pushing the
  site repo (`docs/runbook.md` §4).

## Why the setup step exists

npm 11 blocks install scripts by default. Without `npm approve-scripts`, Vite
cannot run and Kokoro cannot load its ONNX weights, and both fail in ways that do
not name the real cause. `sharp` is in the list for the same reason.

Kokoro's 88 MB weight cache lives inside `node_modules`, so `rm -rf node_modules`
forces a re-download.

## Quick start

```bash
# the usual thing
itm render --preset classic-hiit-45-15 -o out/workout.mp3

# see the plan without rendering anything
itm render --preset classic-hiit-45-15 --dry-run

# bells and music only, no speech
itm render -r 8 -w 45 -R 15 --no-voice

# check the voice cache first, or lines will be silent
itm voices warm --preset classic-hiit-45-15
```

`--dry-run` is the primary debugging surface. It prints the resolved spec, the
segment table, the cue sheet with timestamps, the chosen BPM and whether it
snapped, and the music that would be rendered. Use it before anything expensive.

## How the music is generated (the stack)

Tracks are generated from code, not composed in a DAW or assembled from samples.
Two languages are in play, and it helps to know which is which before writing a
custom track:

- **Node ESM (JavaScript)** — the whole tool. Spec, bar-snapping, timeline, TTS and
  mixing are plain `.mjs` modules. All time arithmetic lives in
  `src/plan/timeline.mjs`.
- **Strudel** — the music. Strudel is a JavaScript live-coding language; a pattern
  is written in its mini-notation, e.g.
  `note("a2 ~ d3 ~ f3 ~ ~ a2").s("sawtooth")`, and **one cycle is one bar**. A style
  (`src/music/styles/<name>.mjs`) is a JS object whose `section()` returns Strudel
  source strings for `intro`/`build`/`work`/`drop`/`relief`/`outro`.

The pipeline for one render:

```
spec (zod-validated)
  -> snap the tempo so every interval boundary is a bar line
  -> timeline: segments and cues, in exact rationals
  -> Strudel source per bar, generated from the chosen style
  -> rendered in a real browser: Vite + Playwright Chromium running Web Audio
     OfflineAudioContext, in ~8 s slices (Strudel does not run in Node)
  -> bells (DSP) + speech (Kokoro, pre-cached) + drums (DSP or dirt-samples WAVs)
  -> mixed and ducked under speech, then encoded to MP3 (ffmpeg-static)
```

Consequences worth remembering:

- **This is not a Node audio library.** Strudel only runs in a browser, so every
  music render boots headless Chromium; `itm render` needs Playwright's Chromium.
- **The music is bar-aligned.** Tempo is derived, not chosen (see *Tempo is
  derived*, below), so an arrangement change lands exactly when the workout does.
- **Patterns cost render time quadratically in step count**, so grids stay at 4 or
  8 steps. See `docs/p0-findings.md` before changing `src/music/`.

For the vocabulary and its traps, run `itm score` — it prints the verified Strudel
list into the file header. The full stack table is in `AGENTS.md`.

## Commands

| command | what it does |
| --- | --- |
| `itm render` | build a track |
| `itm score` | print the music arrangement as editable text |
| `itm audition` | short samples for judging cues, drums and voices by ear |
| `itm voices list` | list available TTS voices |
| `itm voices warm` | pre-synthesise phrases so renders never touch the model |
| `itm publish` | render the catalogue to a static site (`dist/`) with a `tracks.json` manifest |
| `itm preflight` (alias `doctor`) | check ffmpeg, Chromium, Kokoro, drums, catalogue |

## Publishing a track site

`itm publish` renders a catalogue of tracks and assembles a static site — a card
grid with filters and a browser player — into `dist/`.

```bash
itm publish --dry-run              # list the catalogue, render nothing
itm publish                        # render every track, copy site/, write tracks.json
itm publish --matrix               # every preset × genre, not just the curated set
```

The published set is preset × genre pairs (`src/publish/catalogue.mjs`), so the
site's tracks are the same shapes and styles `render` produces. A publish reuses
the **exact** `renderAudio` pipeline, so the audio on the site is the audio
`itm render` would write — not a second implementation.

Re-publishing is idempotent: a track whose MP3 already exists is reused, and
`--no-timestamp` makes `tracks.json` byte-identical, so a re-run produces no diff.
`dist/` is a working site on its own: `index.html`, `tracks.json`, `covers/` and
`audio/*.mp3` with relative URLs, so previewing it needs no upload.

Audio ships **with** the site (`--assets local`, the default). Do not move it back
to GitHub Releases: iOS WebKit — Safari and Chrome-on-iOS — refuses release assets
because GitHub sends `application/octet-stream` with `Content-Disposition:
attachment`, while Pages serves `.mp3` as `audio/mp3`. Desktop Chromium sniffs the
bytes and plays anyway, so the breakage looks device-specific. `--assets releases
--base-url <url>` still works for a CDN that sets a real audio type.

A publish never synthesises speech, exactly like `render`: warm the cache first
(`itm voices warm --preset <preset>`) or the intros and lines are silent.

The site lives in `site/` (vanilla HTML/CSS/JS, no build) and consumes only
`tracks.json`: every card field, the filters, and the live **WORK / REST** readout
come from that one file. The full contract is in `docs/publish-scope.md`.

## The audio vocabulary

Four cues, each distinguishable while moving. The differences are pitch and
repetition, not timbre alone.

| cue | sound | means |
| --- | --- | --- |
| `workStart` | single bright bell, 880 Hz | go |
| `workEnd` | double low bell, 440 Hz | stop |
| `intervalMidpoint` | double high ping, 1320 Hz | halfway through *this* interval |
| `countdown` | short neutral beep, 660→770→880 Hz | the last three, two, one |

The countdown rises into 880 Hz, which is the work-start bell's fundamental, so
the count lands on the bell rather than stopping just short of it.

Two chimes (`introChime`, `outroChime`) frame the whole track. They are softer
and lower so they never read as cues.

`intervalMidpoint` is **not** the same as the halfway announcement. The ping is
positional — you are halfway through this work interval. "Halfway there" is
spoken and means progress through the whole workout. They are kept separate and
must stay that way.

## Presets

| preset | structure |
| --- | --- |
| `classic-hiit-45-15` | 12 × 45 s / 15 s |
| `emom-45-15` | 10 × 45 s / 15 s |
| `sprint-30-15` | 8 × 30 s / 15 s |
| `steady-30-30` | 8 × 30 s / 30 s |
| `bells-only-45-15` | 8 × 45 s / 15 s, no music |

Three shapes are published — 45/15, 30/15 and 30/30. `20/10` and `90/60` were
dropped as shapes nobody asked for, and there is no no-rest preset, because an
interval workout with no rest is not an interval workout. `-R 0` still works for
an ad-hoc continuous track, and any other `--work`/`--rest` pair is one flag away.

All of them name `techno` for now, but `-s/--style` switches between five
genres, each a genuinely distinct tune with its own key, mode, chord, tempo and
drums: `techno` (A minor), `house` (D dorian), `dnb` (F minor), `house-chill`
(G minor) and `dark-dubstep-dnb` (E phrygian). See **Styles and drums** under
render flags.

Presets describe uniform intervals only. A real Tabata's 20/10 then 40/20 halves
are not expressible in the current model.

## Tempo is derived, not chosen

The tempo is chosen by the arrangement: the algorithm picks the nearest tempo to
the style's target at which *every* interval boundary lands on a bar line —
work and rest both, plus lead-in and cool-down. `itm render --dry-run` prints
the chosen BPM and the reason.

```bash
itm render -r 8 -w 45 -R 15 --dry-run | grep -A1 alignment
```

Forcing a tempo with `--bpm` turns snapping off and says so. Use it when you want
a specific tempo more than you want the bells on the beat.

## Hand-authoring the music

The arrangement exists as text and can be edited without touching the generator.

```bash
itm score -o content/score.techno   # dump the current arrangement
# edit it
itm render --score content/score.techno
```

Six sections, one block each: `intro`, `build`, `work`, `drop`, `relief`,
`outro`. A block is ordinary Strudel — several lines become several layers.
**Sections your file does not mention keep the style default**, so a file
containing only `[work]` is a valid edit.

```ini
[work]
  stack(s("bd bd bd bd").gain(0.95),
        note("c4 eb4 g4 bb4").s("triangle").decay(0.25).gain(0.3)).room(0.3)
```

Two traps, both of which cost real time:

- **`gain` is a linear multiplier.** `gain(-12)` is a 12× amplification: it clips
  and gets louder, not quieter. Write the decimal, or `db(-12)`.
- **`.off()` and `sometimesBy()` take a function.** `.off(1/8, x => x.fast(2))`,
  not `.off(1/8, x.fast(2))`.

`itm score` prints the verified vocabulary into the file header. `arp()`,
`.cutoff()` and `.root()` do not work here.

## render flags

Structure: `-p/--preset`, `-r/--reps`, `-w/--work`, `-R/--rest`, `--lead-in`,
`--cool-down`, `-n/--name`, `--label`, `--seed`.

Music: `-s/--style`, `--drums`, `-b/--bpm`, `--no-snap`, `--bpm-tolerance`,
`--score`.

Voice: `-v/--voice-id`, `--voice-provider`, `--voice-speed`, `--no-voice`,
`--encouragement-every`, `--no-intro`, `--no-outro`.

Cues: `--no-boundary`, `--no-midpoint`, `--midpoint-voice`, `--no-countdown`,
`--no-progress`, `--no-encouragement`, `--halfway`.

Mix: `-o/--out`, `--format`, `--target-lufs`, `--duck-db`.

Output: `--dry-run`, `--json`, `--force`, `--keep-intermediates`.

`itm render --help` lists them all with defaults.

### Styles and drums

`-s/--style` selects one of five genres. They are separate tunes, not one bed
with different drums: each sets its own key, mode and chord in
`src/music/styles/<name>.mjs`, plus its own tempo and drum pattern.

| style | key | feel |
| --- | --- | --- |
| `techno` | A minor | four-on-the-floor, driving offbeat bass |
| `house` | D dorian | four-on-the-floor, offbeat IV stab |
| `dnb` | F minor | half-time breakbeat, sub + reese bass |
| `house-chill` | G minor | mellow rolling breakbeat, warm pad, soft sine sub |
| `dark-dubstep-dnb` | E phrygian | half-time, stepped wobble bass, dark stabs |

Before `key`/`scale`/`chordDegree` existed, every style was hard-wired to A
minor, so they rotated the same three bass pitches and the same chord stab and
were confusable by ear.

`house-chill` and `dark-dubstep-dnb` were ported from hand-written Strudel. The
wobble in `dark-dubstep-dnb` is a lowpass *pattern* on the eighth notes
(`lpf("120 900 ...")`), not an LFO: an LFO was tried and left the level
unchanged, so it was not actually modulating. That style also uses two effects
that measurably work — a driven bass (`.shape()`) and an echoed stab (`.delay()`
+ `delaytime`/`delayfeedback`) — re-levelled so the drive and delay do not push
the work sections past the target loudness.

`--drums dirt` (the default) fetches the 426 KB dirt-samples pack once, on the
first music render, then serves it locally — after that a render is offline. If
the pack is absent and cannot be fetched, the missing voices fall back to the
synthesized pack and the render warns, rather than playing no drums at all.
`--drums synth` skips the network entirely.

A style can also declare **extra drum banks**. `dark-dubstep-dnb` declares
`banks: ['TR909']`, so its drums come from the 909 kit (fetched per voice from
`ritchse/tidal-drum-machines` the first time that style renders, then cached). A
style with no `banks` fetches nothing extra. Banks are purely a naming prefix
(`.bank("TR909")` + `s("bd")` → sample id `TR909_bd`), so a bank works only if the
style's voices are registered locally; there is no online bank registry.

## What the tool will not do

It never names a body part, a movement, or a training discipline, and it never
infers an exercise from the interval numbers. The intro announces structure
through `--label` only. The catalogue loader **rejects** any phrase that breaks
this — it is a guard, not a warning, and it will fail the render if you add one.

Bells are boundaries and voice is commentary. The default is silence over
chatter; every spoken line has to earn its place.

## Troubleshooting

Build these from `preflight` output rather than guessing.

**`preflight` says Chromium is missing**
```bash
npx playwright install chromium
```

**`preflight` says Kokoro weights are not cached, or TTS fails oddly**
```bash
npm approve-scripts onnxruntime-node
```
The cache is inside `node_modules`; `rm -rf node_modules` forces a re-download.

**Vite cannot start / the harness page never loads**
```bash
npm approve-scripts esbuild
```

**A render says spoken clips are missing and left silent**

Copy the `itm voices warm …` line the render prints — it carries every flag that
changes which phrases get drawn, and a warm command missing one of them fetches a
different set:

```bash
itm voices warm --preset classic-hiit-45-15 --style house --seed 7
```

A render never synthesises speech — it only mixes. That is deliberate: rendering
must not hit the network or take a model dependency. `--style` is part of that set
because a genre's tempo range can snap the timeline differently, which moves the
rests and so changes which of them qualify for a line.

**`ffmpeg is not available`**
```bash
npm approve-scripts ffmpeg-static
```
It is bundled; no system ffmpeg is needed.

**A music render fails with `Unexpected token (line:column)`**
The pattern Strudel rejected is malformed. The column is often at the *end* of
the line before the real problem. Most often cause: a negative number passed to
`gain()`, or `db(...)` written inside a single-quoted string so it was never
interpolated. `npm test` guards both.

**The track is too quiet or too loud**
`--target-lufs` sets the master (default −14). Style gains live in
`src/music/styles/` and are currently set by measurement, not by ear.

**A track is the wrong length**
Every boundary must land on a bar line, so durations get rounded. `steady-30-30`
is exactly 7:50 rather than a rounder number because that is what the snapped
tempo makes the bars come to. `--dry-run` shows the rounding and the tempo.

## Layout

```
bin/itm.mjs            CLI entry, binary name `itm`
src/plan/              spec, bar snapping, timeline, presets
src/content/           phrase catalogue, selection
src/tts/               text to speech
src/audio/             DSP, bells, drum kits, mixing, ffmpeg
src/music/             Strudel generator, styles, renderer, score
src/publish/           the publish catalogue and the tracks.json manifest
site/                  the static publishing site (vanilla HTML/CSS/JS)
tests/                 vitest
spike/                 measurement scripts behind the comments in the code
docs/handover.md       current state and what is outstanding — start here
docs/decisions.md      binding design decisions D1-D9
docs/execution-plan.md phase plan
docs/p0-findings.md    measured Strudel behaviour
docs/publish-scope.md  the publishing site: itm publish + tracks.json
content/score.techno   hand-editable music
```

Everything in `docs/` and the comments in `src/` describes something that was
measured. Where a comment quotes a number, the number came out of a render, not
out of the source.

## Licensing note

Strudel is AGPL-3.0-or-later, which is fine for personal use. Do not assume this
code can be relicensed or shipped commercially without checking.