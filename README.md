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

## Commands

| command | what it does |
| --- | --- |
| `itm render` | build a track |
| `itm score` | print the music arrangement as editable text |
| `itm audition` | short samples for judging cues, drums and voices by ear |
| `itm voices list` | list available TTS voices |
| `itm voices warm` | pre-synthesise phrases so renders never touch the model |
| `itm preflight` (alias `doctor`) | check ffmpeg, Chromium, Kokoro, drums, catalogue |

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
| `emom-10-0` | 10 × 60 s, no rest |
| `tabata-20-10` | 8 × 20 s / 10 s |
| `sprint-30-15` | 8 × 30 s / 15 s |
| `long-90-60` | 6 × 90 s / 60 s |
| `bells-only-45-15` | 8 × 45 s / 15 s, no music |

All of them name `techno` for now, but `-s/--style` switches between three
genres that are now genuinely distinct tunes: each has its own key, mode and
chord — `techno` A minor, `house` D dorian, `dnb` F minor — on top of different
drums and tempo. See **Styles and drums** under render flags.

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

`-s/--style` selects one of three genres. They are separate tunes, not one bed
with different drums: each sets its own key, mode and chord in
`src/music/styles/<name>.mjs` (techno A minor, house D dorian, dnb F minor), plus
its own tempo and drum pattern. Until those fields existed all three were
hard-wired to A minor, so they rotated the same three bass pitches and the same
chord stab and were confusable by ear.

`--drums dirt` (the default) fetches the 426 KB dirt-samples pack once, on the
first music render, then serves it locally — after that a render is offline. If
the pack is absent and cannot be fetched, the missing voices fall back to the
synthesized pack and the render warns, rather than playing no drums at all.
`--drums synth` skips the network entirely.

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
```bash
itm voices warm --preset <the-preset-you-used>
```
A render never synthesises speech — it only mixes. That is deliberate: rendering
must not hit the network or take a model dependency.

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
Every boundary must land on a bar line, so durations get rounded. `long-90-60`
is exactly 14:40 because that is what 45 bars of work plus 30 of rest comes to
at its snapped tempo. `--dry-run` shows the rounding.

## Layout

```
bin/itm.mjs            CLI entry, binary name `itm`
src/plan/              spec, bar snapping, timeline, presets
src/content/           phrase catalogue, selection
src/tts/               text to speech
src/audio/             DSP, bells, drum kits, mixing, ffmpeg
src/music/             Strudel generator, styles, renderer, score
tests/                 vitest
spike/                 measurement scripts behind the comments in the code
docs/handover.md       current state and what is outstanding — start here
docs/decisions.md      binding design decisions D1-D9
docs/execution-plan.md phase plan
docs/p0-findings.md    measured Strudel behaviour
content/score.techno   hand-editable music
```

Everything in `docs/` and the comments in `src/` describes something that was
measured. Where a comment quotes a number, the number came out of a render, not
out of the source.

## Licensing note

Strudel is AGPL-3.0-or-later, which is fine for personal use. Do not assume this
code can be relicensed or shipped commercially without checking.