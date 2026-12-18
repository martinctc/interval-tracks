# Decisions

Captured from the design discussion on 2026-10-06. This file is the record of
*why* the prototype is shaped the way it is. Superseded decisions should be
struck through rather than deleted, so the reasoning stays legible.

Status key: `accepted` = build to this, `open` = revisit during the phase noted.

---

## D1 — TTS provider: Kokoro for the prototype

**Status:** accepted (revisitable at P2)

Kokoro-82M via `kokoro-js`, running in-process in Node (`device: "cpu"`).
Apache-2.0, ~82M params, 28 English voices, `speed` control, fully offline after
a one-time weight download.

Rationale: it is genuinely free, which unblocks the prototype, and the
*architecture* does not depend on the choice — all TTS goes through one provider
interface.

Constraints this decision carries:

- **Batch, not inline.** The user is happy for TTS to be a separate one-off step.
  The pipeline is therefore `voices warm` (batch synthesis into a content-hash
  cache) followed by `render` (mix only). A render never calls the network.
- **Paid upgrade is acceptable if not ridiculous.** `openai/gpt-audio-mini` via
  OpenRouter costs $0.60/M input and $2.40/M output. A 20-minute track with ~30
  announcements is roughly 400 words ≈ 600 tokens ≈ **$0.002**. That is not
  ridiculous, so an `openrouter` provider is a planned provider — not a priority.

Rejected alternatives:

| Option | Why not |
| --- | --- |
| OpenCode Zen TTS | **Does not exist.** All 75 Zen models are text LLMs. No audio-output model is published. |
| Free OpenRouter audio models | Only `google/lyria-3-pro-preview` / `lyria-3-clip-preview` are $0, and they are text→**music** generation, not speech. |
| `edge-tts` | Very natural and free with no key, but needs network at synthesis time. Kept as an optional provider, not the default. |

## D2 — Workout-agnostic output: no form cues

**Status:** accepted

The tool must not assume what exercise is being performed. The `form` category
(`core tight`, `stay light on your feet`, `breathe through it`) was proposed in
the original brainstorm and has been **removed** from the catalogue.

Consequences that must hold across the whole codebase:

- No phrase may name a body part, movement, or training discipline as an
  instruction.
- Nothing infers the exercise from the interval numbers. `45/15` is not assumed
  to be HIIT, EMOM, or Tabata.
- The intro announces *structure only*, via a `--label` string the user supplies.
  Default `label` is `interval workout`.
- Genre, tempo, and interval arithmetic are the only things the tool knows.

## D3 — Bells at boundaries, sparse voice

**Status:** accepted

Bells are the primary work/rest boundary signal. Voice is reserved for things a
bell cannot convey. This is the "not too chatty" constraint, encoded as a
placement policy rather than left to a `--verbose` flag.

Default placement:

| Cue | Default signal |
| --- | --- |
| `t = 0` | intro voice |
| lead-in final 3s | countdown voice or beeps |
| **work start** | **single bright bell** |
| work midpoint | **double ping** (+ optional voice, off by default) |
| **work end / rest start** | **double low bell** |
| during rest | sparse encouragement voice |
| final round warning | voice, at the last work start |
| track 50% complete | voice (`halfway there`) |
| after final work | outro voice |

Believed-about-chat-level: roughly **4–8 spoken clips** for a 12-round track.
Achievable because progress and encouragement share slots rather than stacking.

### Where in a rest a line lands

A rest carries at most one spoken line, and the anchor depends on what the line is
about, because the two categories talk about different times:

| Category | Anchored | Why |
| --- | --- | --- |
| `roundAck` | onto the work-end bell: `ROUND_ACK_HEAD_GAP_SEC` (0.35 s) after it starts | Retrospective: "First round done." is a verdict on the work that just stopped. |
| `encouragement` | tail of the rest | Prospective: it reads as the cue for the round about to start, not commentary on the rest you are already in. |
| `progress` (derived) | tail of the rest, `PROGRESS_TAIL_GAP_SEC` before the next bell | Same reasoning as encouragement. |

Two consequences that are easy to get wrong:

- A head-anchored line **deliberately overlaps the work-end bell**. Waiting for the
  bell to finish is the trap: it runs 1.36 s (measured: -6 dB by 0.34 s, -12 dB by
  0.84 s, -20 dB by 1.28 s), so any gap wider than that leaves *no* overlap plus a
  beat of dead air, and the line reads as detached from the boundary it comments on.
  Starting at 0.35 s puts the voice over the bell's decay while the attack still
  lands clean - boundary first, then words.
- Head anchoring makes a line *earlier*, so it fits more easily than a tail-anchored
  one, but it must still be checked against the next work bell. A rest too short for
  both the bell and the line goes silent (D3).

## D4 — Two distinct "halfway" concepts

**Status:** accepted

The original brief listed *"halfway to go"* alongside *"half time notification at
20s into a 40s work interval"*. These are different signals and are modelled
separately, because conflating them produces confusing announcements.

- **`intervalMidpoint`** — a bell/ping at the temporal midpoint of *one* work
  interval (`work / 2`). Purely navigational: "you are halfway through this rep".
  Default signal is a **double ping**, distinct from the boundary bells.
  Overridable as an absolute offset: `--halfway-sec 20`.
- **`trackHalfway`** — a voice cue when ~50% of the *rounds* are complete
  (`halfway there`). Motivational and progress-flavoured, not navigational.

Both are independently toggleable.

## D5 — BPM snapped so intervals land on bar lines

**Status:** accepted

Interval boundaries must coincide with bar boundaries, so the arrangement can
change musically at exactly the moment the workout does.

Consequences:

- Tempo is **derived from the interval arithmetic**, not chosen freely. See the
  algorithm in `docs/execution-plan.md` §P1.3.
- `--bpm` remains available as an override. When overridden, snapping becomes
  best-effort and the render records `snapped: false` and warns.
- Genre presets supply a *target* BPM that the snap algorithm searches near, not
  a fixed value.
- **A style's range is the real constraint, and the target is only a preference.**
  The arithmetic admits far fewer tempi than it looks: 45/15 has a greatest common
  measure of 15 s, so every valid tempo is a multiple of 16 BPM. Techno's range
  was 118–142, which contained exactly one of them — 128 — so every techno preset
  was pinned to 128 or 120 whichever way the search fell, and it sounded sluggish
  beside the dnb-family at 176. Widening it to 124–150 admits 144, a canonical
  Detroit tempo, which every standard shape now selects *and* which aligns
  lead-in and cool-down as well, so the tracks are fully on the grid for the first
  time. The floor stays at 124 because shapes like 22.5/15 have 128 as their only
  valid tempo: aligned beats fast. Where a range admits several tempi, the target
  decides; where it admits one, that one is used even if it is far from the
  target.

## D6 — Genres: techno, house, drum & bass, house-chill, dark dubstep/dnb

**Status:** accepted for the prototype

Styles in `src/music/styles/`. Target BPM ranges:

| Style | Target BPM | Notes |
| --- | --- | --- |
| `techno` | 124–150 (target 140) | four-on-the-floor, driving offbeat bass, builds during rest |
| `house` | 116–132 | four-on-the-floor, offbeat chord stabs, swung hats |
| `dnb` | 165–182 | classic two-step: kick 1 / 3&, snare 2 / 4, sub + reese bass |
| `house-chill` | 166–182 | soft two-step breakbeat, warm pad, soft sine sub |
| `dark-dubstep-dnb` | 164–182 | half-time, stepped wobble bass, dark phrygian stabs |

**Amendment (groove decision).** `dnb` uses the classic two-step: kick on beat 1
and the "and" of 3, snare on beats 2 and 4 (`KICK_TWO_STEP = {0,5}`,
`SNARE = {2,6}` on an 8-step grid). An A/B in the editor compared this with the
old half-time feel and the two-step was clearly preferred. `house-chill` uses
the same skeleton at softer gains. Only `dark-dubstep-dnb` stays half-time,
because dubstep is built on that feel.

`bells-only` is also required as a genre since D3 makes bells-first a real
product (see the bells-only milestone at P3).

Each genre is its own tune, not just its own drum bed. A style declares
`key` / `scale` / `chordDegree` (techno A minor, house D dorian with the chord on
the IV, dnb F minor, house-chill G minor, dark-dubstep-dnb E phrygian) and
threads them through `bassline()` / `chordNotes()`. Until those fields existed
every style was hard-wired to A minor via `chordNotes(0, 4)`, so all three
rotated the same three bass pitches (a, d, f) and the same `<a4 c5 e5>` stab —
then written with angle brackets, which we now know alternate one note per bar;
the fix writes stacked `[a4 c5 e5]` chords. Different drums, identical tune,
and no way to tell them apart by ear. The
`style identity` tests enforce that no two styles share a key.

`house-chill` and `dark-dubstep-dnb` were ported from hand-written Strudel
programs. The port is not literal: the source used `.bank()` (no banks here),
`sd` (not in the kit), `.distort()`/`.delay*()`/`.voicing()` (not in the verified
vocabulary) and a `sine.range()` LFO for the wobble. Banks and unavailable fx
were dropped, `sd` became `cp`/`rim`, and the wobble became a lowpass *pattern*
on the eighth notes — measured to modulate where the LFO did not, and
deterministic.

The fx list was later re-measured (`spike/p4-fx.mjs`): `.distort()`, `.delay()`
+ `delaytime`/`delayfeedback`, `.tremolo()`, `.vowel()` and the filters **do**
work; only `.crush()`, `.coarse()`, `.chorus()`, `.roomsize()` (no-ops) and
`.voicing()` (silent) are unusable. `dark-dubstep-dnb` now uses a driven bass and
a delayed stab, re-levelled back to the techno target because drive and delay
raise RMS. Extra drum kits are available as banks (see D8).

**Amendment (sound design).** The tonal layer is no longer a bare oscillator:
bass is a filtered saw body plus a sine sub with ADSR and resonance; pads/stabs
use stacked `[...]` notes, `supersaw`, `lpenv` and short release. The classic
pump is a per-step gain pattern (`pumpGain()` in `styles/common.mjs`) because
Strudel's `duckorbit` fails in the offline renderer (negative stop time) and
`drive()` is a no-op here; `lpenv`, `swing`, `chord()` and `supersaw` were measured
working (`spike/p8-fx.mjs`).

## D7 — Output format: MP3

**Status:** accepted

`out/<name>.mp3`, `libmp3lame`, 192 kbps stereo, via `ffmpeg-static` (no system
ffmpeg install required). WAV is an intermediate only and is not retained by
default. Published tracks override the bitrate to 128 kbps.

**Amendment (master chain).** The master is high-passed at 25 Hz and passed
through a gentle glue compressor (`busCompress`, -8 dB threshold, 2.5:1) before
normalisation. The encode adds a -2 dB cut at 250 Hz before `loudnorm`. A short
render measured -15.2 LUFS integrated and -1.8 dBFS true peak against the -14
LUFS / -1.5 dBTP target — close enough for single-pass loudnorm. Bitrate stays
at 128 kbps for the workout use case.

Rationale: everything is reproducible from code, so archival fidelity is not a
requirement at prototype stage. A cue-sheet JSON manifest ships alongside each
track so the run is inspectable even without the audio.

## D8 — Drums: dirt-samples, with a locally synthesized fallback

**Status:** accepted — dirt won the A/B, so it is the default

Drum one-shots come from `tidalcycles/dirt-samples`, fetched **per voice** into
`cache/drums/dirt/` and served to Strudel from a local path. Only the six voices
we use are fetched: **426 KB**, not the ~17 MB of the machine-kit directories.

This keeps two properties the synthesized pack also had: no network at render
time **once the pack is cached**, and determinism (these are fixed files, unlike
Strudel's unseeded `noise()`).

The pack is fetched on the **first music render** if it is not already present
(426 KB, once), which is what `preflight` and the execution plan both describe.
If it cannot be fetched — no network, or a partial cache — the missing voices
fall back to the synthesized pack per voice and the render warns (`auto`
semantics). The one thing it must never do is emit `samples({})`: Strudel ships
no drum samples, so that plays **no drums at all**, silently. A render used to do
exactly that when the pack was absent, which left only the melodic layer — and
because that layer was identical across genres (see D6), every style rendered as
the same track. `resolveDrumSamples()` now guarantees a six-voice map.

Both kits were auditioned side by side via `itm audition --kits`. `--drums` now
defaults to `dirt`; `--drums synth` remains for fully offline use. Both expose
the same six voice names and are trimmed and levelled to the same targets, so
styles are interchangeable between them.

Two things the samples needed once they arrived: the dirt files are long as
recorded (BD0050 is 1.5 s, HT50 a full second), so each is trimmed to a hit
length — untrimmed, a four-on-the-floor kick rings for a second and a half and
smears the mix; and their levels are inconsistent (handclap peaks at 0.96, kick at
0.66), so each is normalised to match the synthesized targets.

### Extra kits: banks (added at P5)

A bank in Strudel is a name *prefix*: `.bank("X")` + `s("bd")` resolves sample id
`X_bd`, so an extra kit is simply more entries in the same local `samples({...})`
map (`TR909_bd -> TR909_bd.wav`), served from the same flat `publicDir`. Machine
kits are not in `tidalcycles/dirt-samples` (per-voice folders only) — they come
from `ritchse/tidal-drum-machines`, one folder per voice. `BANKS` in
`src/audio/dirt.mjs` lists the voices; a style declares e.g.
`banks: ['TR909', 'TR808']` and the renderer fetches exactly those, with the same
per-voice synth fallback as the base kit, so a style that names no bank fetches
nothing extra. `TR808` adds a deep kick that techno and house layer under the
909 click. The editor injects every registered bank, not just one. Multi-variant selection
(`s("bd:1")` / `.n(1)`) does not decode through this local map, so each voice is a
single file. See `spike/p4-fx.mjs` and `docs/p0-findings.md`.

## D9 — No UI; CLI + documentation only

**Status:** accepted

Scripts only. The interface is `itm <subcommand> --flags`, and every flag is
documented in `README.md` with a worked example. `README.md` is written at P4 and
is a deliverable, not an afterthought.

**Amendment (publishing scope).** D9 governs *this* repo's product surface: the
engine stays CLI + docs, with no web UI. It does not forbid shipping the
*rendered output* through a site. `interval-tracks` is a separate static publish
target that consumes the engine's output (`itm publish` → `tracks.json` + audio);
it adds no UI to the generator and changes no invariant. See
`docs/publish-scope.md`. A live in-browser generator would cross this line and is
out of scope.

---

## Open questions

| # | Question | Status |
| --- | --- | --- |
| Q1 | Encouragement deterministic per-rep, or shuffled per session under `--seed`? | **Resolved** — see Q1 below |
| Q2 | Does the midpoint ping need its own timbre, or can it reuse the work-start bell? | Open — needs an ear (P3) |
| Q3 | Should `--label` also drive the filename, or stay purely spoken? | **Resolved** — see Q3 below |
| Q4 | Loudness target: `-14 LUFS` (streaming-safe) vs punchier `-9 LUFS` (workout, gym speakers)? | **Parked** — measured, and the level is not the problem (below) |

### Q1 — Placement is deterministic; wording is seeded per session

**Resolved: keep the current split, and state it precisely.** A seed fixes *a
session's* wording, not a rep's. Two halves, not one choice:

- **Placement is per-rep deterministic.** Which rests carry a line is policy, not
  randomness: `EARLY_ROUND_REPS` (2) and `everyNthRest` (3) decide it
  (`src/content/select.mjs:349`). The same spec always speaks on the same rests, so
  timing is predictable before you press play.
- **Wording is drawn from one PRNG stream consumed in cue order**
  (`src/content/select.mjs:177`), so a seed reproduces a whole session's wordings
  exactly. Derived facts — progress and round counts — are computed, never drawn
  (`src/content/select.mjs:152`).

The per-rep-deterministic alternative was rejected on evidence rather than taste:
`tests/content/select.test.mjs:355` asserts that selection *varies with the seed*
as a requirement, per-rep determinism would leave `--seed` with nothing to do, and
combined with the no-repeat rule it would collapse a 12-round workout to one or
two distinct lines.

The sharper form of the determinism invariant, which is what the code actually
guarantees: **same seed + same spec ⇒ byte-identical output**. Anything weaker
would have made the TTS cache useless.

Known fragility, now fixed: `publish` used to pass **one seed for the whole
catalogue** (`src/cli/commands/publish.mjs`), so every track drew from the same
stream. Adding a track to `src/publish/catalogue.mjs` therefore changed every
*other* track's wording and invalidated their cached clips — which contradicted
the "re-publishing at the same seed is a no-op" claim in `docs/publish-scope.md`.
Each entry now draws with `trackSeed(baseSeed, slug)`, so a track's wording depends
only on `--seed` and its own slug — see "Seeds are per track" in
`docs/publish-scope.md` §5.

### Q3 — `--label` is spoken only; it never names a file

**Resolved: `label` stays purely spoken.** It is already the case, and three
things pin it:

- **D7 fixes the output name to `spec.name`**, not the label
  (`src/cli/commands/render.mjs:283`).
- **`label` is unconstrained free prose** (`z.string().min(1)`,
  `src/plan/schema.mjs:105`) and there is no slugifier in the repo. Letting it
  touch a path means sanitising `/`, spaces and accents — and D2 already forces
  the label to be user-supplied workout-agnostic text, so it is exactly the field
  most likely to contain a `/`.
- **Publish slugs are stable asset ids** (`classic-hiit-45-15--techno`) and
  deliberately exclude the label; the label rides along in `tracks.json` as
  metadata (`src/publish/manifest.mjs:98`). A rename on relabel would break every
  cached asset URL for no gain.

So a label change re-renders the audio but does not rename it. The one gap worth
noting: the site never displays `track.label` (`site/app.js` uses `styleLabel` and
`structure.label`), so the intro says something the card does not show.

### Q4 — Parked: the loudness target is not the problem

**Parked deliberately, on a measurement plus an ear.** `ffmpeg`'s `loudnorm`
analysis of the published catalogue:

| track | integrated | true peak |
| --- | --- | --- |
| `classic-hiit-45-15--techno` | −15.96 LUFS | −1.35 dBTP |
| `long-90-60--techno` | −16.05 LUFS | −1.28 dBTP |
| `emom-10-0--techno` | −16.02 LUFS | −1.47 dBTP |
| `bells-only-45-15--bells-only` | −13.72 LUFS | −1.94 dBTP |

So nothing meets either candidate target, and the music sits 3–4 LU *below*
−14 while the bells-only track sits just under it. Neither −14 (streaming) nor −9
(gym punch) was adopted, because listening to the renders did not identify level
as the thing making them feel wrong. **What did** was tempo: techno was pinned to
120–128 BPM by its range and read as sluggish next to the dnb-family. That is
fixed under D5, and Q4 stays parked until level is again the thing being noticed.

Left recorded, not fixed: bells-only measures ~2.3 LU louder than the music
tracks because it has no music bed to balance against. Worth revisiting if the
site ever mixes the two in one view.