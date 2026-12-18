/**
 * `node start.mjs` — a mini Strudel editor for interval-track-maker.
 *
 * Serves `editor/` on Vite with the same drum-kit directory the renderer uses as
 * its publicDir, so the `samples({...})` map the page declares resolves to the
 * exact files `itm render` would have used. Then opens a visible Chromium page
 * and runs `@strudel/web` in live mode: edit the textarea, hear it.
 *
 * The page never hard-codes sample names; it reads `window.__itmSamples` injected
 * here, so the editor cannot drift from the renderer.
 *
 * The drum kit and the sample map live in the *maker* repo, which must be checked
 * out next to this one. Point `ITM_MAKER` at it if it lives anywhere else.
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAKER = process.env.ITM_MAKER
  ? path.resolve(process.env.ITM_MAKER)
  : path.resolve(HERE, '..', 'interval-track-maker');

const { resolveDrumSamples, BANK_NAMES } = await import(
  pathToFileURL(path.join(MAKER, 'src', 'audio', 'dirt.mjs')).href
);

const { dir, map, source, fellBack } = await resolveDrumSamples({ source: 'auto', banks: ['TR909'] });

const server = await createServer({
  root: path.join(HERE, 'editor'),
  publicDir: dir,
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0 },
  plugins: [
    {
      name: 'itm-config',
      transformIndexHtml(html) {
        return html.replace(
          '</body>',
          `<script>window.__itmSamples = ${JSON.stringify(map)};window.__itmBanks = ${JSON.stringify(BANK_NAMES)};</script>\n</body>`,
        );
      },
    },
  ],
});
await server.listen();
const port = server.httpServer.address().port;
const url = `http://127.0.0.1:${port}/`;

const browser = await chromium.launch({ headless: false });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__itmSamples && Object.keys(window.__itmSamples).length, null, { timeout: 30000 });

const kitInfo = `kit: ${source}${fellBack.length ? ` (fallback: ${fellBack.join(', ')})` : ''}; banks: ${BANK_NAMES.join(', ')}`;
console.log(`mini strudel → ${url}`);
console.log(`  maker: ${MAKER}`);
console.log(`  ${kitInfo}`);
console.log(`  edit editor/editor.mjs and editor.css; close the window to stop`);

await page.evaluate(({ kitInfo }) => {
  const status = document.getElementById('status');
  status.textContent = kitInfo;
  status.className = 'status';
  status.style.textTransform = 'none';
  status.style.letterSpacing = '0';
}, { kitInfo });

if (errors.length) console.error(`startup errors: ${errors.join('\n')}`);
