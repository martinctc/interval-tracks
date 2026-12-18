# interval-track-editor

A mini Strudel live-coding editor for **interval-track-maker**. Edit a groove,
hear it loop live, and get the loop right by ear before turning it into a score.

```bash
npm install
npx playwright install chromium   # the browser the launcher opens
npm start                         # -> opens a Chromium window with the editor
```

`npm start` serves `editor/` on Vite with the maker's resolved drum-kit directory
as `publicDir`, injects the same `samples({...})` map `itm render` uses, and opens
a visible Chromium page running `@strudel/web` in live mode.

## Related repos

This project is **three repos**, sitting side by side. Only the last is published.

| repo | what it is | published |
| --- | --- | --- |
| `interval-track-maker` | the generator — owns the music, speech, mix, and `itm publish` | no |
| `interval-track-editor` | **this repo** — live-code a groove by ear, then write it into a score | no |
| `interval-tracks` | the published website | **yes** |

**This editor needs the maker repo checked out next to it**, because the drum kit
and sample map come straight from the maker's `src/audio/dirt.mjs`:

```
Misc Main/
  interval-track-maker/    <- the generator (this editor imports src/audio/dirt.mjs)
  interval-track-editor/   <- this repo
  interval-tracks/         <- the published site (separate)
```

If the maker lives elsewhere, point at it:

```bash
ITM_MAKER=/path/to/interval-track-maker npm start
```

When you have a loop you like, **switch to `interval-track-maker`** and write it
into `content/score.<style>` (see that repo's `docs/runbook.md` §2) — this repo
never renders or publishes anything.

## Editor notes

- Comments are `//` or `/* */`. **`#` is a parse error** and fails silently.
- `$:` prefixes a layer; without it the last block wins.
- Use sample ids (`bd cp hh oh rim perc TR909_bd …`), never filenames — the map
  is injected.
- Describe movement with `.slow()` or by layering; an in-bar `<…>` alternation
  is the editor's own behaviour, but a *score file* freezes it (see the maker's
  `docs/runbook.md`).

## Scope

This repo is local-only and is deliberately **not** published. The score it helps
you write is committed in the maker repo (`content/score.<style>`), and the public
site is built by the maker's publish step. The site's own UI lives in
**`interval-tracks`**; changes there must be copied back into the maker's `site/`
before the next publish (`itm publish` copies `site/` over `dist/`).
