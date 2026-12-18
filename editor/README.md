# interval-track-editor

A mini Strudel live-coding editor for **interval-track-maker** (now `../maker` in
the Interval Tracks monorepo). Edit a groove, hear it loop live, and get the
loop right by ear before turning it into a score.

```bash
npm install
npx playwright install chromium   # the browser the launcher opens
npm start                         # -> opens a Chromium window with the editor
```

`npm start` serves `editor/` on Vite with the maker's resolved drum-kit directory
as `publicDir`, injects the same `samples({...})` map `itm render` uses, and opens
a visible Chromium page running `@strudel/web` in live mode.

The **sketch** selector loads short one-bar templates for each genre, including
two DnB variants (`classic two-step` and `half-time A/B`) so the feel can be
compared by ear. The **click** checkbox adds a quiet metronome layer, and the
**bar** readout counts bars at the current BPM. `Render 4 bars to WAV` still
exports the current loop.

## Layout

This editor is part of the Interval Tracks monorepo:

```
interval-tracks/
  site/       <- the published website
  maker/      <- the generator (this editor imports src/audio/dirt.mjs)
  editor/     <- this editor
```

The editor reads the drum kit and sample map from `../maker`. If the maker lives
elsewhere, point at it:

```bash
ITM_MAKER=/path/to/maker npm start
```

When you have a loop you like, **switch to `maker/`** and write it into
`content/score.<style>` (see `maker/docs/runbook.md` §2) — this editor never
renders or publishes anything.

## Editor notes

- Comments are `//` or `/* */`. **`#` is a parse error** and fails silently.
- `$:` prefixes a layer; without it the last block wins.
- Use sample ids (`bd cp hh oh rim perc TR909_bd TR808_bd …`), never filenames — the map
  is injected.
- Describe movement with `.slow()` or by layering; an in-bar `<…>` alternation
  is the editor's own behaviour, but a *score file* freezes it (see the maker's
  `docs/runbook.md`).

## Scope

The editor is not published. The score it helps you write is committed in
`maker/content/score.<style>`, and the public site is built by the maker's
publish step into `site/`.
