# Runbook

Task recipes. Command-first, copy-paste, each one verified. Written so an agent
with little context can do the common jobs without reading the source.

Windows shell notes are at the end — some of these commands assume them.

---

## 1. Live-code the music (the mini Strudel editor)

The editor is a **separate local repo**, checked out next to the maker:

```
Misc Main/
  interval-track-maker/    <- this repo (the generator)
  interval-track-editor/   <- the editor
  interval-tracks/         <- the published site
```

```bash
cd ../interval-track-editor
npm start                  # or: node start.mjs  (opens Chromium automatically)
```

It serves its `editor/` page on Vite with the maker's resolved drum-kit directory
as `publicDir`, injects the `samples({...})` map, and **opens a visible Chromium
window** (Playwright, `headless: false`). Edit, press Play, hear it. The maker is
resolved as `../interval-track-maker`; set `ITM_MAKER` to point it elsewhere.

- **This is the only supported way to open the editor.** Do **not** serve the
  page with `python -m http.server` or open it over `file://`: it imports
  `@strudel/web` by bare specifier, which will not resolve — the page loads but
  **Play does nothing** (console: *"Failed to resolve module specifier"*).
- The editor is **not in this repo** and is not published. If
  `../interval-track-editor` is missing, there is nothing here to run — do not
  try to recreate it from the `spike/harness/` page.
- Editor syntax differs from a score file: comments are `//` or `/* */` (**`#` is
  a parse error**), `$:` prefixes a layer. Use sample ids (`bd cp hh oh rim perc
  TR909_bd …`), never filenames.

## 2. Write or edit a genre's music

- `content/score.<style>` is a section score: one block per
  `[intro] [drop] [work] [build] [relief] [outro]`.
- **One group = one bar.** Lines inside a group are layers (merged into
  `stack(...)`). A line holding only `|` starts the next bar. A trailing `*`
  makes that line play in **every** bar of the phrase.
- **`<>` alternation inside a single bar is FROZEN to its first alternative**
  (measured; see the header of `src/music/score.mjs`). To make movement survive,
  write a **two-bar phrase** separated by `|`. This is the single most common
  mistake: an in-bar `<>` looks like it alternates but only ever plays one value.
- `[drop]` is exactly 1 bar (the first work bar); `[work]` is the rest, so a
  phrase there repeats and restarts at each run of the section.
- A style only uses a score if `STYLE_SCORES` in `src/publish/catalogue.mjs`
  maps it (currently only `house: 'content/score.house'`). A score may declare
  its key for the card on its own comment line: `# key: A minor`.
- Inspect the result without rendering: `node bin/itm.mjs render --preset
  <preset> --style <style> --dry-run`.

## 3. Audition a score (never touches `dist/`)

```bash
node bin/itm.mjs render --preset classic-hiit-45-15 --style house \
  --score content/score.house -o out/house-audition.mp3
```

The music is seed-independent when a score overrides every section; the
**spoken lines are not** (they draw from the per-track seed).

## 4. Publish an updated track to the public site

Topology: `martinctc/interval-tracks`, branch **`main`** = the deployed Pages
site (`index.html`, `app.js`, `styles.css`, `tracks.json`, `covers/`, `audio/`,
`.github/workflows/deploy.yml`). The audio ships **with the site**, same-origin:
`tracks.json` holds relative `audio/<slug>.mp3` URLs and Pages serves them as
`audio/mp3`. Do not put the audio back on Release assets — iOS refuses them
(octet-stream + `Content-Disposition`), see `docs/publish-scope.md` §3. `gh` is
authenticated — check with `gh auth status`.

**a. Warm the voice cache for the published (derived) seed.** A publish never
synthesises: a missing clip renders as **silence**.

```bash
node bin/itm.mjs publish --dry-run        # read the per-track `seed` column
node bin/itm.mjs voices warm --preset <preset> --style <style> --seed <seed>
```

**b. Re-render only what changed.** ⚠️ `publish` **reuses any existing
`dist/audio/<slug>.mp3`**, so it will silently ship the old audio unless the file
is removed first (or `--force` is passed):

```bash
Remove-Item dist/audio/<slug>.mp3        # the tracks you actually changed
node bin/itm.mjs publish                 # default --assets local: relative URLs
```

**c. Sync the edited UI into `site/` before publishing** if the change was made
in the site clone. `publish` copies `site/` over `dist/`, so a UI fix that only
lives in `../interval-tracks` is otherwise reverted by the next publish:

```bash
Copy-Item ../interval-tracks/{index.html,app.js,styles.css} site/ -Force
```

**d. Update the site files** (`tracks.json`, `covers/` and `audio/`;
`index.html`, `app.js`, `styles.css` come from `site/`) into the site clone at
`../interval-tracks`, commit, and push `main`. Pages deploys automatically.

```bash
git -C ../interval-tracks pull --ff-only
Copy-Item dist/tracks.json ../interval-tracks/tracks.json -Force
Copy-Item dist/covers/*.svg ../interval-tracks/covers/ -Force
Copy-Item dist/audio/*.mp3 ../interval-tracks/audio/ -Force
git -C ../interval-tracks commit -am "publish: <what changed>"
git -C ../interval-tracks push origin main
```

**e. Verify the deploy, the live manifest and the audio headers:**

```bash
gh run list --repo martinctc/interval-tracks --limit 1     # or: gh run watch <id>
# fetch https://martinctc.github.io/interval-tracks/tracks.json
# the audio must answer with Content-Type: audio/mp3 (not application/octet-stream),
# otherwise iOS silently refuses to play it:
Invoke-WebRequest -Uri https://martinctc.github.io/interval-tracks/audio/<slug>.mp3 `
  -Method Head -UseBasicParsing | Select-Object -ExpandProperty Headers
```

## 5. Change which tracks are published

`src/publish/catalogue.mjs` — `PUBLISH_ENTRIES` (preset × style pairs),
`STYLE_SCORES`, `ACCENTS`, `MUSIC_STYLES`. `node bin/itm.mjs publish --dry-run`
prints the resolved catalogue, including each track's score and derived seed.

---

## Windows shell notes (PowerShell 5.1)

These cost real time; the environment is Windows.

- **`&&` is a parse error.** Use `;` or separate tool calls. Never chain with `&&`.
- **No `head` / `tail` / `grep` / `which`.** Use `Select-Object -First N`,
  `Select-String`, `Get-Command`.
- **`curl` is an alias for `Invoke-WebRequest`** and takes different flags. For a
  HEAD request: `Invoke-WebRequest -Uri <url> -Method Head -UseBasicParsing`.
- **`>` writes UTF-16.** Comparing a `git show ... > file` output to a real file
  gives false mismatches. Do byte/text comparisons in Node, not the shell.
- **A nonzero exit does not mean failure.** Git and gh print progress/notes to
  stderr, which PowerShell surfaces as an error (and a code-1 exit). Read the
  actual result line before concluding a command failed.
- **Never edit source with `Set-Content`** — it adds a BOM and mangles UTF-8
  (em dashes). Use the `edit`/`write` tools.
