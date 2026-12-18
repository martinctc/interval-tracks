import { initStrudel, evaluate, renderPatternAudio } from '@strudel/web';
import { SKETCHES } from './sketches.js';

const code = document.getElementById('code');
const playBtn = document.getElementById('play');
const stopBtn = document.getElementById('stop');
const bpmInput = document.getElementById('bpm');
const sketchSel = document.getElementById('sketch');
const clickBox = document.getElementById('click');
const barEl = document.getElementById('bar');
const status = document.getElementById('status');
const errors = document.getElementById('errors');
const renderBtn = document.getElementById('render');

let repl = null;
let playing = false;
let debounce = null;
let barTimer = null;
let barEpoch = 0;

/** A quiet metronome layer, injected at compile time rather than into the textarea. */
const CLICK_LINE = '$: s("hh*4").gain(0.12).hpf(6000)';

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

function program() {
  return clickBox.checked ? `${code.value}\n${CLICK_LINE}` : code.value;
}

code.value = SKETCHES[0].code(sampleLine());

function startBar() {
  stopBar();
  barEpoch = performance.now();
  const tick = () => {
    if (!playing) return;
    const barSeconds = 240 / Number(bpmInput.value);
    const bar = Math.floor((performance.now() - barEpoch) / 1000 / barSeconds) + 1;
    barEl.textContent = String(bar);
  };
  barTimer = setInterval(tick, 100);
  tick();
}

function stopBar() {
  if (barTimer) clearInterval(barTimer);
  barTimer = null;
  barEl.textContent = '1';
}

function loadSketch(id) {
  const sketch = SKETCHES.find((s) => s.id === id) ?? SKETCHES[0];
  if (playing) stop();
  code.value = sketch.code(sampleLine());
  bpmInput.value = String(sketch.bpm);
  clearErrors();
  setStatus(`loaded: ${sketch.label}`);
}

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
async function compile(source = program()) {
  const pat = await evaluate(source);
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
  startBar();
  setStatus('playing', 'playing');
}

function stop() {
  if (repl) repl.stop();
  playing = false;
  playBtn.disabled = false;
  stopBtn.disabled = true;
  stopBar();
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
  if (repl && playing) {
    repl.setCps(Number(bpmInput.value) / 4 / 60);
    startBar();
  }
});

sketchSel.addEventListener('change', () => loadSketch(sketchSel.value));

clickBox.addEventListener('change', () => {
  clearErrors();
  if (playing) rerender();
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
    // The metronome is a live aid, not part of the exported loop.
    pat = await compile(code.value);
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