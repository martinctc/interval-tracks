# AGENTS.md

Monorepo for the Interval Tracks project. **Only `site/` is published** —
GitHub Pages deploys `main` via `.github/workflows/deploy.yml`, which uploads
`site/` as the Pages artifact.

| dir | what it is |
| --- | --- |
| `site/` | the published website — `index.html`, `app.js`, `styles.css`, `tracks.json`, `audio/`, `covers/` |
| `maker/` | the generator — music, speech, mix and `itm publish` |
| `editor/` | a mini Strudel editor for live-coding a groove by ear |

## Working here

- `site/tracks.json`, `site/audio/` and `site/covers/` are **produced by
  `itm publish`** in `maker/` and written straight into `site/`. Do **not**
  hand-edit `tracks.json` — regenerate it in `maker/` and re-publish.
- The UI files (`site/index.html`, `site/app.js`, `site/styles.css`) are edited
  directly in `site/`. `itm publish` only adds/updates the manifest, audio and
  covers, so UI edits are never overwritten. There is no separate site source
  to sync.
- To change the audio, the speech or the mix, work in **`maker/`** (its
  `docs/runbook.md` §4 is the publish/deploy runbook).
- To live-edit a groove by ear, run `cd editor && npm start`; it reads the
  maker at `../maker` (override with `ITM_MAKER`).
- Audio is served from `site/audio/` on Pages, **not** from GitHub Release
  assets: iOS refuses the `application/octet-stream` type GitHub sends for
  release files. See `README.md`.
- Deploy: push to `main`; the workflow publishes `site/` (including `audio/`).
  No build step.
