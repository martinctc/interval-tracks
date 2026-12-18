/**
 * Browser smoke test for the published site.
 *
 * `itm publish` writes a static site and a `tracks.json`; nothing here inspects
 * that with a parser, because the failure that matters is "the grid renders but
 * the player does not" — which only a browser can answer. This serves a built
 * site directory (`../site/` by default) over HTTP and exercises the real page: it must render a card per track,
 * start playback on a click, and drive the live WORK/REST readout from the
 * manifest's `segments`.
 *
 * usage: node spike/p6-site.mjs [siteDir] [--shot out.png]
 *
 * `--shot` writes a full-page PNG. Assertions on the DOM can tell you a card says
 * the right words; they cannot tell you whether the result is legible or elegant,
 * and this page is a design artefact as much as a functional one.
 *
 * Requires a prior `itm publish` (or a smaller `--catalog` publish). Prints a JSON
 * report and exits non-zero if any card or the player is missing.
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const shotIndex = process.argv.indexOf('--shot');
const shotPath = shotIndex === -1 ? null : process.argv[shotIndex + 1];
const dirArgs = process.argv.slice(2).filter((a, i) => a !== '--shot' && i !== shotIndex + 1);
const root = path.resolve(dirArgs[0] ?? path.join(import.meta.dirname, '..', '..', 'site'));
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml',
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\//, '');
    const file = path.join(root, rel);
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
});
await new Promise((resolve) => server.listen(0, resolve));
const port = server.address().port;

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});

await page.goto(`http://localhost:${port}/`);
await page.waitForSelector('.card', { timeout: 15000 });

if (shotPath) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.resolve(shotPath), fullPage: true });
}

const report = {
  cards: await page.locator('.card').count(),
  titles: await page.locator('.card .card-title').allTextContents(),
  meta: await page.locator('.card .card-meta').allTextContents(),
  filters: {
    genre: await page.locator('#f-genre option').allTextContents(),
    shape: await page.locator('#f-kind option').allTextContents(),
  },
  screenshot: null,
};

/*
 * A cover is only worth shipping if it actually decodes. Lazy loading means the
 * images below the fold have not necessarily been fetched by the time the card
 * count is read, so force them eager and wait before judging them.
 */
report.covers = await page.evaluate(async () => {
  const imgs = [...document.querySelectorAll('.card .card-cover')];
  await Promise.all(
    imgs.map((img) => {
      if (!img.complete) img.src = img.src;
      return img.complete
        ? Promise.resolve()
        : new Promise((resolve) => {
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
          });
    }),
  );
  return {
    images: imgs.length,
    loaded: imgs.filter((img) => img.naturalWidth > 0).length,
    failed: imgs.filter((img) => img.naturalWidth === 0).map((img) => img.getAttribute('src')),
  };
});

report.coverBox = await page.evaluate(() => {
  const box = document.querySelector('.card .card-cover')?.getBoundingClientRect();
  return box ? { width: Math.round(box.width), height: Math.round(box.height) } : null;
});

/*
 * A card is a scannable object, not a paragraph: the same fact stated twice is a
 * design defect that no test catches on its own. This reports what the grid
 * actually renders rather than what the manifest holds, so a regression shows up
 * as text on screen instead of as a design argument.
 */
report.repeats = await page.evaluate(() => {
  const found = [];
  for (const card of document.querySelectorAll('.card')) {
    const text = card.innerText.replace(/\s+/g, ' ').trim();
    const slug = card.dataset.slug;
    const genre = card.querySelector('.chip')?.textContent.trim() ?? '';
    const title = card.querySelector('.card-title')?.textContent.replace(/,\s.*$/, '').trim() ?? '';
    // A genre printed more than once on one card.
    const genreCount = text.split(genre).length - 1;
    if (genreCount > 1) found.push(`${slug}: genre "${genre}" x${genreCount}`);
    // The round count, or the shape, restated after the heading already gave them.
    const lead = new RegExp(`^(?:${title}\\b[^0-9]*)?(\\d+)\\s*(?:rounds|×)`);
    const restated = text.replace(title, '').match(lead);
    if (restated && restated[1] !== title.split('/')[0]) {
      found.push(`${slug}: round count restated (${restated[1]})`);
    }
  }
  return found;
});

await page.locator('.card .card-play').first().click();
await page
  .waitForFunction(() => document.getElementById('audio').currentTime > 0, null, { timeout: 20000 })
  .catch(() => {});
await page.waitForTimeout(500);

Object.assign(report, {
  playerShown: !(await page.locator('#player').isHidden()),
  phaseKind: await page.locator('#phase-kind').textContent(),
  phaseCount: await page.locator('#phase-count').textContent(),
  currentTime: Number((await page.locator('#audio').evaluate((a) => a.currentTime)).toFixed(2)),
  nowPlaying: await page.locator('#now').textContent(),
  errors,
});

await browser.close();
server.close();

console.log(JSON.stringify(report, null, 2));
if (
  report.cards === 0 ||
  report.covers.images !== report.cards ||
  report.covers.failed.length ||
  !report.coverBox ||
  report.coverBox.height > 160 ||
  !report.playerShown ||
  report.currentTime === 0 ||
  errors.length ||
  report.repeats.length
) {
  process.exitCode = 1;
}
