# Publish scope — the `interval-tracks` site

A static web app that publishes rendered tracks from this generator: a card grid
with filters and a browser mini player, aimed at someone in a gym who opens the
site, taps a track, and starts their workout. This is the *publishing target*, not
a rewrite of the engine — the CLI renders as it does today, and the site consumes
its output.

**Status:** phase A implemented, **run end to end, and deployed** to Pages.
`itm publish`, `tracks.json` and the `site/` grid + player exist; the catalogue has
been rendered end to end (11 tracks, 95.9 MB) and verified in a real browser at
full scale — 11 cards, playback advancing, live phase readout, no console errors.
A second run reused every track and left `tracks.json` byte-identical. The audio
ships same-origin in `audio/`, not as Release assets (§3). This document remains
the contract.

## 1. Decisions locked

| Decision | Choice |
| --- | --- |
| Name | **Interval Tracks** (repo `interval-tracks`, URL `martinctc.github.io/interval-tracks/`) |
| Hosting | GitHub Pages, static (HTML/CSS/JS + `tracks.json` + `covers/` + `audio/`) |
| Audio | shipped with the site in `audio/`, referenced by relative URL |
| Web encode | MP3 **128 kbps** CBR (`--bitrate` to raise); "about as good as Spotify" |
| Site source | lives in **this** repo under `site/`; `itm publish` assembles `dist/` |
| Site stack | vanilla HTML/CSS/JS, no framework, no build (matches the repo ethos) |
| Licensing | not gated. The tracks and the tool are open; Strudel is AGPL-3.0-or-later and the drum packs are mixed-provenance, accepted as-is for a non-commercial open project |

The name is deliberately genre-neutral. The catalogue is five genres and D2 keeps
the product workout-agnostic, so `interval-techno-tracks` would have been both
narrow and wrong the moment a house track landed on the page.

## 2. Why this direction, not a browser generator

The two directions differ by an order of magnitude in risk:

- **This one is a publish target.** The CLI already produces the artefact (an
  MP3) and has all the metadata in memory. Publishing reuses the pipeline as-is.
- **An in-browser generator is a port of the pipeline.** `plan/` and the offline
  render are already browser-friendly (the harness *is* Chromium
  `OfflineAudioContext`), but TTS (88 MB Kokoro weights, in-process) and
  mixing/loudness/MP3 (`ffmpeg-static`) are not. It becomes either a server render
  farm or a WASM rewrite, and every internal invariant (D2 guard, bar-snap,
  ducking, voice cache) turns into a user-facing failure mode.

A live Strudel *playground* — edit the score, hear it in the browser, no TTS or
mix — is the tractable version of that idea and is parked as phase C (section 9).

## 3. Topology

```
interval-track-maker            this repo — engine + `site/` source + `itm publish`
  site/                         static site source (HTML/CSS/JS), versioned with the code
  dist/                         (generated) site files + tracks.json + audio/*.mp3

martinctc/interval-tracks       the Pages repo — built site only
  index.html, app.js, styles.css, tracks.json, covers/
  audio/*.mp3                   the rendered tracks, served same-origin
```

The Pages repo now carries the audio. `itm publish` defaults to
`--assets local` and emits `tracks.json` with relative `audio/<slug>.mp3` URLs,
so deploying is pushing the static files plus `audio/`.

**Why not Release assets:** V1 pointed `tracks.json` at immutable Release tags.
That works on desktop but **not on iOS**: GitHub serves release files as
`Content-Type: application/octet-stream` with `Content-Disposition: attachment`,
and iOS WebKit — Safari *and* Chrome-on-iOS — refuses to play media with a
non-audio type, so `play()` never starts and the player sits at `0:00`.
Desktop Chromium sniffs the bytes and plays it, which is why the fault looked
device-specific. GitHub Pages serves `.mp3` as `audio/mp3` with `Accept-Ranges:
bytes`, which iOS accepts, so the audio ships with the site instead. `--assets
releases` still exists for anyone hosting audio on a CDN that sets a real audio
type.

## 4. The contract: `tracks.json`

The single interface between the engine and the site. Filters and the live phase
readout both derive from it.

### Schema

```jsonc
{
  "schema": 1,
  "generatedAt": "2026-10-17T09:00:00.000Z",
  "app": { "name": "Interval Tracks", "repo": "martinctc/interval-tracks", "version": "0.1.0" },
  "tracks": [
    {
      "slug": "classic-hiit-45-15--techno",          // stable id + audio filename
      "title": "Classic HIIT 45/15 — Techno",         // human, from structure + genre
      "structure": {
        "label": "12 × 45s / 15s",                    // shown on the card
        "kind": "hiit",                               // hiit|tabata|emom|sprint|long|bells
        "workSec": 45, "restSec": 15, "reps": 12,
        "continuous": false                           // restSec === 0 (EMOM-style)
      },
      "durationSec": 730.9,
      "style": "techno", "styleLabel": "Techno",
      "bpm": 128, "snapped": true, "key": "A minor",
      "music": "dirt",                                // drum source actually used
      "seed": 1,
      "label": "steady",                              // the intro --label (structure only, per D2)
      "audio": {
        "url": "audio/classic-hiit-45-15--techno.mp3",
        "bytes": 11200000, "bitrate": 128, "mime": "audio/mpeg",
        "sha256": "…"
      },
      "segments": [ { "kind": "work", "startSec": 5.45, "endSec": 50.45, "rep": 1 }, … ],
      "cues":     [ { "kind": "workStart", "atSec": 5.45, "rep": 1 }, … ],
      "accent": "#4cc9f0"
    }
  ]
}
```

### Notes

- **`segments` is the important one.** It is already computed (`buildTimeline`)
  and is what the player uses to show "WORK · 0:23 left" from `currentTime`. It is
  inlined so the phase readout needs no per-track fetch. A 12-minute track is ~26
  segments and ~42 cues — a few KB, well within reason. If the index ever gets
  large, `cues` can move to `cues/<slug>.json`; `segments` stays inline.
- **`structure.kind`/`continuous`** are the filter inputs. They are derived from
  the spec (`reps`, `work`, `rest`) plus a per-entry `structure` label, not
  guessed at render time. `continuous` is `rest === 0`, which no published track
  uses any more — see §7.
- **`key` is derived, not stored.** The style modules carry `key` (a semitone)
  and `scale` (offsets) for the *generator*; the manifest turns those into a
  display label ("A minor", "D dorian") for the card. `bpm`/`snapped` come from
  the resolved `tempo`.
- **`sha256`** gives the site a cache-busting key and lets `itm publish` skip work.
- **Never a body part, movement, or discipline anywhere in this file** (D2). The
  only free text is `label`, which names structure.

## 5. `itm publish`

Renders the catalogue and assembles `dist/`. It does not reimplement rendering; it
calls the same `renderAudio` path and adds the manifest.

```
itm publish [options]

  -o, --out <dir>      output directory                         (default dist/)
  --catalog <file>     JSON list of entries; default the built-in curated set
  --matrix             ignore --catalog; render presets × styles for the MVP set
  --seed <n>           base seed; each track derives its own     (default 1)
  --bitrate <kbps>     web MP3 bitrate                          (default 128)
  --assets <mode>      releases | local                         (default local)
  --base-url <url>     asset base URL for --assets releases
  --dry-run            print the catalogue + expected durations, render nothing
  --force              re-render even when the output hash matches
  --json               write tracks.json to stdout instead of the file
```

**Behaviour**

1. Resolve each catalog entry to a spec, build the timeline, and compute a
   content key over `{preset, style, seed, label, bitrate}` (determinism is a
   repo invariant, so this key is exact).
2. Render the **WAV master** for the entry (`--format wav`), keeping it as an
   intermediate. The web MP3 is encoded **from the master**, never transcoded from
   the 192 kbps render — transcoding would throw quality away for nothing.
3. Encode `dist/audio/<slug>.mp3` at `--bitrate`. Skip the whole render when the
   file exists and its hash matches, unless `--force`.
4. Emit `dist/tracks.json`. With the default `--assets local`, `audio.url` is
   relative (`audio/<slug>.mp3`), so the site and its audio deploy together. With
   `--assets releases`, it is `--base-url + <slug>.mp3` and the MP3s land in
   `dist/audio/` for uploading — but see §3: iOS cannot play Release assets.
5. `--dry-run` prints the catalogue (slug, structure, duration, style) and exits
   before any render — the debugging surface, as `render --dry-run` is today.

**Output layout**

```
dist/
  index.html app.js styles.css      copied from site/
  tracks.json
  audio/<slug>.mp3                  default: committed to Pages and served same-origin
```

**Determinism & the voice cache.** A publish never synthesises speech — the same
rule as `render`. If a clip is missing it warns with the `voices warm` command, as
`render` does. Re-publishing the same catalogue at the same seed is a no-op.

**Seeds are per track, derived from the slug.** `--seed` is a *base*: each entry
draws with `trackSeed(baseSeed, slug)` (FNV-1a over `"<baseSeed>:<slug>"`, mapped
to 1..2^31-1), and `tracks.json` records that derived value as the track's `seed`.
This is not cosmetic. `selectPhrases` consumes one PRNG stream per workout, so a
shared base seed made a track's wording depend on how many draws preceded it in
the catalogue: adding one entry silently re-worded every other track and
invalidated their cached clips, which is exactly what "re-publishing at the same
seed is a no-op" forbids. Deriving from the slug makes each track's wording a
function of `{--seed, slug}` alone. The published audio therefore differs from the
first phase-A build, which used the base seed directly.

## 6. The site

Static, vanilla, mobile-first. The gym device is a phone.

```
site/
  index.html      single page: filters, card grid, mini player
  app.js          fetch tracks.json; filter/sort; player + phase logic
  styles.css
```

**Cards** — responsive grid. The card is a scannable object, not a paragraph, so
every fact appears **once**:

| element | content |
| --- | --- |
| heading | the shape alone — `45/15`, from `structure.workSec` / `restSec` |
| chip | the genre (`styleLabel`) |
| meta line | `12 rounds · 12 min · 144 BPM · A minor`, dot-separated, unlabelled |
| button | play |

The manifest's own `title` ("12 × 45s / 15s — Techno") is a track's stable
identity and stays in `tracks.json`, but nothing user-facing prints it verbatim:
it carries the genre, which the chip already shows — which is also why the
now-playing bar and the lock-screen metadata used to print the genre twice.
`presetSummary` is likewise not rendered; it restated the heading in prose, so the
round count and the interval each appeared twice per card. The seconds unit is
stated once for the whole page, in the shape filter's label, rather than on all
eleven cards. Bells-only omits tempo and key entirely, because it has no music
engine: 120 is only the nominal bar length the cue arithmetic uses, and printing
"120 BPM forced" read as a tempo someone had pinned.

An accent colour (from `accent`, defaulting per style) keeps scanning fast. Five
cards share the heading `45/15`, so each carries the genre in visually-hidden text
for anyone not looking at the chip, and `spike/p6-site.mjs` asserts the grid
renders no repeated fact — duplication cannot come back unnoticed. The shape
filter is built from the shapes actually in the manifest, not from a table of
preset names: it used to list `kind` values, which named training disciplines
("HIIT", "Tabata", "Sprint") against D2.

**Filters** — all over `tracks.json`, no backend:
- length bucket — under 10 / 10–20 / 20+ minutes
- genre — from `styleLabel`
- work / rest — the shapes actually present, e.g. `30/15`, `30/30`, `45/15`
- sort by duration or BPM

**Mini player** — a sticky bottom bar: play/pause, seek, ±15 s, prev/next, title.
Built on a plain `<audio>` element, served same-origin; Pages answers range
requests, so seeking and streaming work without downloading the whole file.
Failures are stated in the bar (`role="alert"`): a `MediaError` or a rejected
`play()` used to be swallowed, which made an unloadable track look like a dead
button.

**Live phase readout — the reason to use this instead of a music app.** From
`segments` + `audio.currentTime` it shows the current phase and the countdown to
the next boundary: `WORK · 0:23` / `REST · 0:08`, plus "Round 7 of 12". This is
the product, not a nicety.

**Gym features**
- **Media Session API** — lock-screen and earbud controls with title/artwork.
- **Screen Wake Lock** — the display stays on for the session.
- Last-played remembered in `localStorage`; the tracks carry their own lead-in, so
  tapping play is enough to start.
- Large touch targets (≥ 44 px, including the seek slider); keyboard-operable;
  respects `prefers-reduced-motion`.

## 7. Content plan and gates

The catalogue is 11 tracks at a fixed seed (`src/publish/catalogue.mjs` is the
authority; the table is its shape):

| | techno | house | dnb | house-chill | dark-dubstep-dnb |
| --- | --- | --- | --- | --- | --- |
| `classic-hiit-45-15` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `sprint-30-15` | ✓ | | ✓ | | |
| `steady-30-30` | ✓ | ✓ | ✓ | | |
| `bells-only-45-15` | ✓ (bells-only) | | | | |

**Three interval shapes, and that is a decision rather than a default.** The
catalogue is deliberately narrowed to 45/15, 30/15 and 30/30 — `tabata-20-10`
(20/10) and `long-90-60` (90/60) were removed as shapes nobody asked for, and an
interval workout with no rest was removed earlier. The point of a first public
release is to learn which music people want to train to, and every extra shape is
another thing to render, host and review that teaches nothing until the music
itself is liked. Within that, 45/15 carries all five genres as the flagship, and
30/15 puts techno and dnb side by side at the same shape so a listener answers
"which of these do I want" rather than "is this genre any good". 30/30 is an even
split: a different feel at the same tempo, which is a cheaper A/B than a
different interval length.

**No continuous track is published.** `emom-10-0` (10 × 60 s, no rest gap) was
removed from both the presets and this catalogue: an interval workout with no rest
is not an interval workout. The schema still accepts `rest: 0` for an ad-hoc
`-R 0`, and `structure.continuous` stays in the contract so the site keeps
rendering that case correctly — it is simply always `false` for a published
track, which a test now asserts.

**The `dnb` gate is lifted.** The parked bug where `dnb`'s rest measured louder
than its work (0.241 vs 0.19) did not reproduce when re-measured per bar: work is
≈ 0.140 RMS, relief ≈ 0.087, across 45/15, 20/10 and 90/60. The figure dated from
the handover's first draft, before per-bar measurement replaced the per-slice
reading that averaged a loud bar into a quiet one. `dnb` is in the catalogue.

## 8. Deployment

- **Rendering stays out of CI.** It needs Playwright Chromium + ffmpeg + the
  88 MB TTS weights, and a full range × styles is slow. `itm publish` is a
  local/manual step; the resulting files (including `audio/`) are committed and
  deployed as static assets.
- **CI only deploys static files.** A workflow in `interval-tracks` runs
  `actions/upload-pages-artifact` + `deploy-pages` on push to `main`.
- **The site repo carries the audio (~96 MB for 11 tracks).** Pages limits a site
  to 1 GB and 100 MB per file, with ~100 GB/month of bandwidth (soft); at ~11 MB
  per full track that is fine for this catalogue. If bandwidth ever bites, move
  `audio/` to a CDN that sets a real audio `Content-Type` and publish with
  `--assets releases --base-url <cdn-url>` — the manifest is the only thing that
  changes.
- **Flow:** run `itm publish` (default `--assets local`) → copy
  `index.html`, `app.js`, `styles.css`, `tracks.json`, `covers/` and `audio/`
  into `interval-tracks` → push (Pages deploys). Keep `site/` in step with the
  site clone: `publish` copies `site/` over `dist/`, so a UI fix that only lives
  in `interval-tracks` is reverted by the next publish (`runbook.md` §4c).

## 9. Phasing

- **A — MVP.** *Built, rendered and deployed.* `itm publish` + `tracks.json`; an
  11-track catalogue across three interval shapes; card grid, filters, mini
  player, phase readout, Media Session, wake lock. Verified in a real browser and
  live on Pages (§8).
- **B — Polish.** Full preset × style matrix (`--matrix` exists; the curated
  default does not use it); PWA install + offline cache of the last track;
  URL-encoded filter state (shareable views); per-track cue visualisation.
- **C — Parked.** The live Strudel playground: edit `itm score` text, hear it in
  the browser via `@strudel/web` (no TTS, no mix), with "render to MP3" as a
  server queue that shells out to this CLI.

## 10. Open questions

| # | Question | Status |
| --- | --- | --- |
| V1 | One Release per publish, or one rolling `tracks-latest`? | **Superseded.** Immutable `tracks-<YYYYMMDD>` tags were chosen and shipped, then abandoned: GitHub serves release assets as `application/octet-stream` + `Content-Disposition: attachment`, which iOS WebKit refuses to play (§3). Audio now ships in `audio/` with the site. `--assets releases` remains for a CDN that sets a real audio type. |
| V2 | Inline `cues` in the index, or a per-track file? | Inlined for now (a 12-min track is ~40 cues). Revisit if the matrix catalogue lands. |
| V3 | Fix `dnb` levels, or publish `dark-dubstep-dnb`? | **Resolved: no fix needed.** The inversion did not reproduce; `dnb` is published. |
| V4 | MP3 everywhere, or AAC/`.m4a` at a lower bitrate? | Open; optional, phase B. |

## 11. Non-goals

- No accounts, no database, no analytics.
- No in-browser rendering or TTS in phase A or B.
- No non-uniform interval structures (pyramid, Tabata's 40/20 halves) — that is a
  generator limitation, not a site one.
- No body-part, movement, or discipline naming anywhere (D2), in the site or the
  manifest.
