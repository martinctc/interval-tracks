# Handover

Where this is, what is outstanding, and what is deliberately not done. Written to
be picked up cold — no need to read the git history first.

**To *do* something** (start the Strudel editor, edit a genre's music, audition it,
publish/deploy to the site), use **`docs/runbook.md`** — copy-paste recipes, no
source reading required.

**Last updated:** publishing (phase A) run end to end — the full 12-track
catalogue is rendered, browser-verified at scale and idempotent, and running it for
real exposed **two dropped-flag bugs that had 9 of the 12 tracks shipping silent
spoken lines** (`0ef196a`). Then: **techno was tempo-pinned to 120-128 BPM** by its
snap range and read as sluggish next to the dnb-family — now 144. 398 tests passing.

---

## Where it is

| Phase | State |
| --- | --- |
| P0 scaffolding, P1 plan/timeline, P2 content/TTS, P3 bells/mix | complete |
| P4 Strudel music | complete and verified |
| P5 polish | README done; preset JSON files not started |
| P6 publishing (phase A) | code complete, catalogue rendered end to end (11 tracks), browser-verified and **deployed to GitHub Pages**. Audio ships with the site in `audio/`; GitHub Release assets were abandoned because iOS WebKit refuses them (see `docs/publish-scope.md` §3) |

The prototype's definition of done is met: bells mark every work start, work end
and interval midpoint, and the boundaries coincide with bar lines — a kick lands
within **3 ms** of the bell (measured 44.997 s against the 45 s work bell,
59.996 s against the round-2 start).

A full 12-minute track renders in **~55 s**.

Two placement fixes landed since `a15477e`, both found by listening rather than by
reading code:

- **One line per rest.** Rest lines and the fixed cues were chosen independently, so
  a rest could carry two spoken lines at once — worst case the derived progress line
  overlapped a rest line by 1.27 s. A rest now takes one line.
- **A round acknowledgement is spoken on the work-end bell, not at the tail of the
  rest.** `roundAck` ("First round done. Settle in.") was anchored like encouragement,
  so it played ~11 s after the work bell on a 15 s rest, which read as commentary on
  the rest you were already in. It is retrospective, so it now follows the work-end
  bell by `ROUND_ACK_HEAD_GAP_SEC` (0.35 s), overlapping the bell's decay rather than
  waiting it out. `encouragement` and the derived `progress` line stay tail-anchored —
  they are prospective. The rule is written up under D3 in `docs/decisions.md`.

A caution that cost time: the render in `out/` is a snapshot, and the anchor fix
above was made *after* the last `out/sprint-30-15.mp3` was written, so the file did
not show the fix. **Re-render before judging a timing change**, or you are listening
to the previous behaviour.

Two more bugs, both found by asking "why do house, dnb and techno sound the same
when the code looks so different?" They compound, and each alone explains the
symptom:

- **Every genre was in the same key.** `techno`, `house` and `dnb` all called
  `chordNotes(0, 4)` and `bassline(..., { octave: 2 })` with the defaults, which
  are A minor, so each rotated the same three bass pitches (a, d, f) and the same
  `<a4 c5 e5>` stab (angle brackets alternate one note per bar; the fix writes
  stacked `[a4 c5 e5]`). Only the drums, filters and tempo differed — so the ear, which
  names a tune by its melody and harmony, heard one track. Each style now carries
  `key` / `scale` / `chordDegree` (techno A minor, house D dorian with the chord on
  the IV, dnb F minor). See D6.
- **A render could silently lose every drum hit.** The render path resolved its
  sample map with `dirtSampleMap()`, which runs with the network disabled and no
  fallback. On any machine where the dirt pack had never been fetched it returned
  `{}`, so Strudel was told `samples({})` — and since Strudel ships no drum samples,
  it played no drums at all. What survived was the melodic layer above, which was
  genre-identical, so the "same track" symptom was total. `render` now resolves
  drums through `resolveDrumSamples()`: one fetch on first use, per-voice fallback
  to the synthesized pack if that fails, and it never returns a map missing a voice.
  `--drums synth` is now honoured — it was accepted and ignored before. See D8.

Two new styles, `house-chill` and `dark-dubstep-dnb`, were ported from
hand-written Strudel programs. The port is not literal: the sources used
`.bank()`, `sd`, `.distort()`, `.delay*()`, `.voicing()` and a `sine.range()` LFO,
none of which work here. Banks and unavailable fx were dropped, `sd` became
`cp`/`rim`, and the dubstep wobble became a lowpass *pattern* on the eighth notes
(`lpf("120 900 …")`) — an LFO was tried first and left the level unchanged, i.e.
was not modulating, so the stepped pattern is both effective and deterministic.
Both styles were level-checked with `spike/p4-levels.mjs`: work ≈ 0.16–0.18 RMS,
relief dropping to ~30% of work, matching techno. See D6 and the README table.

**The fx and bank picture is now measured, not assumed.** `spike/p4-fx.mjs`
renders a sustained note through each superdough control: `.distort()`, `.delay*()`,
`.tremolo()`, `.vowel()` and the filters all work; `.crush()`, `.coarse()`,
`.chorus()` and `.roomsize()` are no-ops and `.voicing()` is silent. Banks turned
out to be just a name prefix (`.bank("TR909")` + `s("bd")` → id `TR909_bd`), so the
renderer registers the `TR909_*` ids from `BANKS` in `src/audio/dirt.mjs`, fetching
those voices from `ritchse/tidal-drum-machines` (only when a style declares
`banks`). `dark-dubstep-dnb` now uses the 909 kit and a driven, delayed stab, with
its gains re-levelled back to the techno target after the drive and delay added
RMS. Details in `docs/p0-findings.md`.

## What it does today

```bash
itm render --preset classic-hiit-45-15 -o out/workout.mp3
itm render --preset classic-hiit-45-15 --dry-run    # inspect without rendering
itm score -o content/score.techno                   # dump the music as editable text
itm render --score content/score.techno             # play an edited score back
itm audition                                          # judge cues/drums/voices by ear
itm preflight                                         # check ffmpeg/Chromium/Kokoro
itm publish --dry-run                                 # list the site catalogue, render nothing
itm publish                                           # render the catalogue + write ../site/
```

See `README.md` for the full flag list and the audio vocabulary.

Publishing (phase A) is done. `itm publish` renders preset × genre pairs from
`src/publish/catalogue.mjs` through the **same** `renderAudio` path `render` uses,
writes `tracks.json`, `audio/` and `covers/` directly into `../site/` — the single
contract the site reads. The site is vanilla HTML/CSS/JS: a card grid, filters, and a
mini player whose WORK/REST readout is driven by the manifest's `segments`. The
**whole catalogue has been rendered end to end** (11 tracks, 95.9 MB) and verified
in a real browser at full scale: 11 cards, playback advancing, live phase readout,
no console errors. Re-publishing is idempotent (every track reused, 0 re-rendered,
`tracks.json` byte-identical with `--no-timestamp`). The full
contract, plus the resolution of the two open questions (V1 audio hosting — since
superseded: audio ships with the site, because iOS refuses Release assets; V3 dnb
gate), is in
`docs/publish-scope.md`.

---

## Open items

### Needs your ears

| | |
| --- | --- |
| **Q2** midpoint ping timbre | `docs/decisions.md` marks it "(ear)". Does the 1320 Hz double ping stay distinguishable from the boundary bells *while moving*? Judge on `bells-only-45-15--bells-only` — bells and pings with no music to mask it. |
| ~~**Q4** loudness target~~ | **Parked.** Measured (`loudnorm`) and listened to; level was not what made the tracks feel wrong. Tempo was. See `docs/decisions.md` Q4. |
| **Voice density** | 10 spoken clips across 12 rounds. Does round 2 feel like where the hand-holding should stop? `EARLY_ROUND_REPS` in `src/content/select.mjs` is the dial. |

### Not started

- **P5 preset JSON files.** The plan asks for `presets/*.json`; presets are still
  hardcoded in `src/plan/presets.mjs`.

Q1 is resolved (wording is seeded per session, placement is per-rep
deterministic — see `docs/decisions.md`), and the fragility it exposed is fixed:
each published track now draws with `trackSeed(baseSeed, slug)`, so adding a
catalogue entry no longer re-words every other track or busts its cached clips.
`--seed` is a base, and `tracks.json` records the derived per-track value, so the
published audio differs from the first phase-A build.

### Deliberately parked

- **Non-techno styles in presets.** All presets still name `techno`. The
  original reason — the styles were indistinguishable by ear — no longer holds (see
  D6), so changing a preset's `style` is now a real choice rather than a no-op, but
  they remain unpreset for now. The genres now get exercised through the curated
  publish catalogue instead (`src/publish/catalogue.mjs`).
- **The `dnb` level "bug" was a stale measurement.** The parked note that dnb put
  its rest louder than its work (0.241 vs 0.19, "check before trusting it") did not
  reproduce: re-measured per bar, work is ≈ 0.140 RMS and relief ≈ 0.087, across
  45/15, 20/10 and 90/60. The 0.241 figure dated from the handover's first draft,
  before per-bar measurement replaced per-slice — and per-slice averages a loud bar
  into a quiet one, which is exactly how the real `build` fault had hidden. `dnb`
  is in the publish catalogue.
- **`spike/p3-verify.mjs` gives a false negative** on any music render: it
  reports 0 onsets because its threshold assumes a bells-only signal.
  `spike/p4-align.mjs` supersedes it for music.

---

## Where things went sideways, and what it cost

Five bugs in this phase shared a shape: **nothing announced itself.** Each looked
correct and produced plausible audio. They were found by measuring the render, not
by reading the code, and four of the five had been present while the output sounded
merely "a bit off" rather than broken.

| Commit | What was actually wrong |
| --- | --- |
| `2a47b92` | `gain()` is linear, so every decibels value was a *20× amplification*. Rest was the loudest thing in the mix. |
| `2a47b92` | A windowed pattern was tiled across the query window instead of clipped — 120 haps where 62 belonged. |
| `2a47b92` | The slice index was used as a bar index, so every slice replayed bars it had already played. |
| `f64bd82` | Sections were emitted as whole runs of differing length into one `stack()`, which misaligned them. |
| `a9095a0` | Hats and claps were 7 steps to the bar (0.571 beats), and the chord stab was a triplet. "Felt like experimental off-beat techno" — literally. |
| `0ef196a` | `voices warm --preset X --seed N` dropped the seed, so it warmed a *different* clip set than the render drew and reported a full cache. 9 of 12 published tracks had silent spoken lines. |

The `0ef196a` row is the same shape as the rest, and it is the one that makes the
rest of the list worth reading: a flag was accepted, then dropped, so the tool
printed **"warm these first: \<a command that could not have worked\>"** and then
produced audio with holes in it. It survived the 2-card smoke publish because the
2 tracks it covered happened to have every clip already cached. Nothing about the
audio looked wrong — silence where a line should be reads as a musical gap — so the
only way to see it was to run the thing at full size and read the warnings, which
were scrolling past in a 24-minute log.

Two more that were self-inflicted, all three worth remembering:

- `a2d914c` shipped a regression: `warmCommandFor(command, …)` was called inside
  a function that never had `command` in scope. **It survived because the
  verification path warmed the cache first**, so the broken branch never ran, and
  the tests covered the helper in isolation rather than the wiring that calls it.
  Testing a function is not the same as testing that it is called correctly. The
  same seam reopened in `0ef196a`, which is the argument for the
  `tests/publish/warm-contract.test.mjs` guard.
- Twice in one session a PowerShell replacement silently failed on backticks, and
  I believed the edit had landed. **Use the `write`/`edit` tools for source, not
  `Set-Content` string replacement.** `node --check` after every edit.
- `Set-Content -Encoding UTF8` on a UTF-8 file added a BOM *and* mangled every em
  dash in it, touching 110 lines of two docs to change three numbers. Reverted with
  `git checkout`, redone with the edit tool. In this shell `Get-FileHash` does not
  exist either — hash with `node -e`.

**Do not trust a passing smoke run as evidence about a batch.** The 2-card publish
passed, in a real browser, with no console errors, and 9 of the 12 real tracks were
wrong.

## Traps worth not re-learning

Full list in `AGENTS.md`. These are the ones that cost the most time:

- **`gain()` is a linear multiplier.** `gain(-12)` amplifies 12×. Use `db()` from
  `src/music/styles/common.mjs`. A negative number there is never attenuation.
- **A mini-notation sequence of N tokens spans one bar**, so its steps are `4/N`
  beats apart. N must divide 4 evenly. `npm test` now enforces this.
- **Strudel tiles a windowed pattern rather than clamping it.** `generateMusic`
  must `.late(fromBar)` to put bars at their absolute position.
- **All section chunks must be exactly one cycle.** Mixing chunk spans corrupts
  the arrangement. `slowcat` and `stack` were both tried and both wrong.
- **A `--dry-run` number can be real even when it looks absurd.** `itm score
  --preset X` was broken for *every* preset and the obvious smoke test passed,
  because the one path that worked was the one case never tried.

## Method that worked

- Measure the render. `spike/p4-levels.mjs` reports per-bar RMS by section and is
  how every level claim here was checked. `--bars` resolves to one bar, which is
  what exposed the build that was not building.
- Write the diagnostic spike before the fix. Half of these bugs were found by a
  probe that answered "is my measurement wrong or is the code wrong?" — and in
  two cases the answer was the measurement, which would otherwise have been
  "fixed" for no reason.
- Prefer a guard to a fix. The beat-grid test and the warm-command test each name
  the offending value in their failure message, and the grid test immediately
  caught a seventh off-grid pattern the spike had missed.

## Reproducing a check

```bash
npm test                                  # 398 passing
node bin/itm.mjs preflight
node bin/itm.mjs publish --dry-run                # the site catalogue, no render
node spike/p6-site.mjs dist                        # the published site, in a real browser
node spike/p4-levels.mjs 2 45 15 techno --bars   # per-bar level by section
node spike/p4-fx.mjs                      # which superdough fx are real vs no-op
node spike/p4-grid.mjs                    # any sequence off the beat grid
node spike/p4-align.mjs out/x.mp3 45 128  # kick vs bell, in ms
node spike/p4-query.mjs 7 10              # hap count vs query position
node spike/p4-vocab.mjs                   # which Strudel expressions actually render
node spike/p4-gain.mjs                    # linear vs dB, measured
```