# AGENTS.md

This is **one of three repos** in the Interval Tracks project. Only
`interval-tracks` is published.

| repo | what it is | published |
| --- | --- | --- |
| `interval-track-maker` | the generator — music, speech, mix, `itm publish` | no |
| `interval-track-editor` | **this repo** — live-code a groove by ear | no |
| `interval-tracks` | the published website | yes |

## Working here

```bash
npm install
npx playwright install chromium   # the browser the launcher opens
npm start                         # serves editor/, opens Chromium
```

- The drum kit and sample map are read from the maker repo, which must sit beside
  this one (`../interval-track-maker`) — override with `ITM_MAKER`.
- **Nothing here renders or publishes.** When a loop is right, write it into
  `content/score.<style>` in **`interval-track-maker`** (its `docs/runbook.md`
  §2), then publish from there.
- **Site UI changes are made in `interval-tracks`**, not here, and must be synced
  back into the maker's `site/` before the next publish — `itm publish` copies
  `site/` over `dist/`, so an unsynced fix is silently reverted.
- **Editor syntax differs from a score file:** comments are `//` or `/* */`
  (**`#` is a parse error**), `$:` prefixes a layer, and samples are ids
  (`bd cp hh oh rim perc TR909_bd …`), never filenames.
- Do **not** open the page with a static server or `file://` — it imports
  `@strudel/web` by bare specifier, which only Vite (via `start.mjs`) resolves.
