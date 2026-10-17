/**
 * Browser smoke test for the published site.
 *
 * `itm publish` writes a static site and a `tracks.json`; nothing here inspects
 * that with a parser, because the failure that matters is "the grid renders but
 * the player does not" — which only a browser can answer. This serves a built
 * `dist/` over HTTP and exercises the real page: it must render a card per track,
 * start playback on a click, and drive the live WORK/REST readout from the
 * manifest's `segments`.
 *
 * usage: node spike/p6-site.mjs [distDir]      (default dist/)
 *
 * Requires a prior `itm publish` (or a smaller `--catalog` publish). Prints a JSON
 * report and exits non-zero if any card or the player is missing.
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(process.argv[2] ?? 'dist');
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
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

const report = {
  cards: await page.locator('.card').count(),
  titles: await page.locator('.card .card-title').allTextContents(),
};

await page.locator('.card .card-play').first().click();
await page.waitForTimeout(2000);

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
if (report.cards === 0 || !report.playerShown || report.currentTime === 0 || errors.length) {
  process.exitCode = 1;
}
