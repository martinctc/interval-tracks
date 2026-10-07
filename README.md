# interval-track-maker

Generate interval-workout audio tracks from code: programmatic techno / house /
drum-and-bass, bell and ping cues on every interval boundary, sparse spoken
encouragement and progress markers, mixed down and exported to MP3.

No UI. Scripts and flags only.

```
itm render --reps 12 --work 45 --rest 15 --style techno
```

## Status

**P0 complete** — scaffolding, environment checks, and the two de-risking
spikes. P1 (plan, timeline, bar-snap) not started.

- [`docs/decisions.md`](docs/decisions.md) — the binding design decisions and
  why they were made
- [`docs/execution-plan.md`](docs/execution-plan.md) — phased build plan,
  P0 through P5, with risks and exit criteria
- [`docs/p0-findings.md`](docs/p0-findings.md) — **measured** P0 results;
  read before starting P4
- [`content/catalogue.seed.json`](content/catalogue.seed.json) — the phrase
  catalogue brainstorm
- [`AGENTS.md`](AGENTS.md) — repo conventions and constraints for contributors
  and coding agents

`README.md` will be expanded at P5, once the CLI surface is final.

## Setup

```bash
npm install
npm approve-scripts esbuild onnxruntime-node ffmpeg-static sharp
npx playwright install chromium
node bin/itm.mjs preflight
```

The `approve-scripts` step is **required**: npm 11 blocks install scripts by
default, and without it Vite cannot run and Kokoro cannot load ONNX. No system
ffmpeg install is needed — `ffmpeg-static` ships its own binary.

## The idea in one paragraph

You describe a workout as rounds, work seconds, and rest seconds. The tool works
out a tempo at which every interval boundary lands exactly on a bar line,
generates an arrangement that builds during rest and drops at each work start,
synthesises bell cues at the boundaries (including a ping at the midpoint of each
work interval), speaks a short intro plus a handful of encouragement and progress
lines, mixes it all with the music ducking under the voice, and writes an MP3.