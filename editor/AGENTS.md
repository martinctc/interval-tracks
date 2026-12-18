# AGENTS.md

Mini Strudel live-coding editor for the Interval Tracks project. Part of the
monorepo; only `../site/` is published.

## Working here

```bash
npm install
npx playwright install chromium   # the browser the launcher opens
npm start                         # serves editor/, opens Chromium
```

- The drum kit and sample map are read from `../maker` — override with
  `ITM_MAKER`.
- **Nothing here renders or publishes.** When a loop is right, write it into
  `content/score.<style>` in **`maker/`** (its `docs/runbook.md` §2), then
  publish from there.
- **Site UI lives in `../site/`**; edit it directly there. `itm publish` writes
  only the manifest, audio and covers alongside it.
- **Editor syntax differs from a score file:** comments are `//` or `/* */`
  (**`#` is a parse error**), `$:` prefixes a layer, and samples are ids
  (`bd cp hh oh rim perc TR909_bd TR808_bd …`), never filenames.
- Do **not** open the page with a static server or `file://` — it imports
  `@strudel/web` by bare specifier, which only Vite (via `start.mjs`) resolves.
