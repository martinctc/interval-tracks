import { initStrudel, evaluate, renderPatternAudio } from '@strudel/web';

const code = document.getElementById('code');
const playBtn = document.getElementById('play');
const stopBtn = document.getElementById('stop');
const bpmInput = document.getElementById('bpm');
const status = document.getElementById('status');
const errors = document.getElementById('errors');
const renderBtn = document.getElementById('render');

let repl = null;
let playing = false;
let debounce = null;

function showError(text) {
  const div = document.createElement('div');
  div.textContent = text;
  div.className = 'error';
  errors.append(div);
  errors.hidden = false;
}

function clearErrors() {
  errors.textContent = '';
  errors.hidden = true;
}

function setStatus(text, kind = 'idle') {
  status.textContent = text;
  status.className = `status ${kind}`;
}

function sampleLine() {
  const map = window.__itmSamples ?? {};
  const ids = Object.entries(map).map(([id, file]) => `${id}:'${file}'`).join(', ');
  return `samples({${ids}})`;
}

const DEFAULT = `// Edit this. One bar loops live until you press Stop.
// Comments use // or /* */ - a # comment makes the whole pattern fail silently.
// Each unlabelled block replaces the last one; prefix a block with $: to layer.

${sampleLine()}

$: s("bd cp hh cp bd cp hh oh")
  .gain(0.65)
  .lpf(2200)
  .room(0.15)

$: note("a1 ~ d2 ~ f2 ~ ~ g1")
  .s("sawtooth")
  .decay(0.12)
  .lpf(500)
  .gain(0.45)`;

code.value = DEFAULT;

async function ensure() {
  if (!repl) repl = await initStrudel();
  return repl;
}

/**
 * Turn the textarea into a Pattern, or say why it could not be.
 *
 * evaluate() does not throw on a syntax error: it logs through console.error and
 * returns undefined. Left alone, that is a silent no-op - the page looks armed,
 * presses play, and nothing comes out. The most common cause is a `#` comment:
 * Strudel's parser does not know that character, so it fails on the space after
 * it. Only `//` and slash-star blocks are comments to it.
 */
async function compile() {
  const pat = await evaluate(code.value);
  if (!pat || typeof pat.queryArc !== 'function') {
    throw new Error(
      'The pattern did not evaluate. Check the syntax: comments must use // or /* */, not #.'
    );
  }
  return pat;
}

async function start() {
  clearErrors();
  const r = await ensure();
  let pat;
  try {
    pat = await compile();
  } catch (err) {
    showError(err.message);
    return;
  }
  r.setCps(Number(bpmInput.value) / 4 / 60);
  r.setPattern(pat, true);
  playing = true;
  playBtn.disabled = true;
  stopBtn.disabled = false;
  setStatus('playing', 'playing');
}

function stop() {
  if (repl) repl.stop();
  playing = false;
  playBtn.disabled = false;
  stopBtn.disabled = true;
  setStatus('stopped');
}

async function rerender() {
  clearErrors();
  const r = await ensure();
  let pat;
  try {
    pat = await compile();
  } catch (err) {
    showError(err.message);
    return;
  }
  r.setCps(Number(bpmInput.value) / 4 / 60);
  if (playing) r.setPattern(pat, true);
}

playBtn.addEventListener('click', () => start());
stopBtn.addEventListener('click', () => stop());
bpmInput.addEventListener('input', () => {
  if (repl && playing) repl.setCps(Number(bpmInput.value) / 4 / 60);
});
code.addEventListener('input', () => {
  clearErrors();
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => {
    debounce = null;
    rerender();
  }, 300);
});

renderBtn.addEventListener('click', async () => {
  clearErrors();
  const r = await ensure();
  const cps = Number(bpmInput.value) / 4 / 60;
  let pat;
  try {
    pat = await compile();
  } catch (err) {
    showError(err.message);
    return;
  }
  setStatus('rendering…', 'idle');
  const captured = [];
  const orig = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob) => { captured.push(blob); return orig(blob); };
  const swallow = (e) => {
    const el = e.target;
    if (el && el.tagName === 'A' && el.hasAttribute('download')) e.preventDefault();
  };
  document.addEventListener('click', swallow, true);
  try {
    await renderPatternAudio(pat, cps, 0, 4, 44100, 512, false, 'itm-editor');
  } finally {
    URL.createObjectURL = orig;
    document.removeEventListener('click', swallow, true);
  }
  const blob = captured[captured.length - 1];
  if (!blob) throw new Error('renderPatternAudio produced no blob');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'itm-loop-4bars.wav';
  a.textContent = 'download 4-bar WAV';
  a.style = 'margin-left: 0.5rem; color: var(--accent); text-decoration: underline; cursor: pointer';
  renderBtn.parentElement.append(a);
  setStatus('rendered 4 bars', 'idle');
  setTimeout(() => a.remove(), 30000);
});

window.addEventListener('strudel.log', (event) => {
  const d = event.detail || {};
  if (d.type === 'error' || /error/i.test(String(d.message || ''))) showError(String(d.message));
});

// Exposed for spike probes. evaluate() needs the repl to exist first, and it
// returns a Promise: the harness's __itmRender awaits it too.
window.__itmEval = (code) => evaluate(code, false, false);
window.__itmInit = () => ensure();
window.__itmReady = true;

setStatus('ready');