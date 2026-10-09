import { initStrudel, evaluate, renderPatternAudio } from '@strudel/web';

let readyPromise = null;

function ensureReady() {
  if (!readyPromise) readyPromise = initStrudel();
  return readyPromise;
}

function blobToBase64(blob) {
  return blob.arrayBuffer().then((buf) => {
    const bytes = new Uint8Array(buf);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  });
}

// renderPatternAudio() returns undefined and triggers a synthetic <a download>
// click. Capture the Blob instead, and neutralise the click without wrapping
// document.createElement (which superdough also relies on).
function installBlobCapture() {
  const original = URL.createObjectURL.bind(URL);
  let captured = null;
  const swallowDownloads = (event) => {
    const el = event.target;
    if (el && el.tagName === 'A' && el.hasAttribute('download')) event.preventDefault();
  };
  document.addEventListener('click', swallowDownloads, true);
  URL.createObjectURL = (blob) => {
    captured = blob;
    return original(blob);
  };
  return {
    restore() {
      document.removeEventListener('click', swallowDownloads, true);
      URL.createObjectURL = original;
    },
    get() {
      return captured;
    },
  };
}

async function render({ code, cps, beginCycle = 0, endCycle, sampleRate = 44100 }) {
  await ensureReady();
  const pattern = await evaluate(code, false, false);
  if (!pattern) throw new Error('evaluate() returned no pattern');

  const capture = installBlobCapture();
  try {
    await renderPatternAudio(pattern, cps, beginCycle, endCycle, sampleRate, 512, false, 'itm-spike');
  } finally {
    capture.restore();
  }

  const blob = capture.get();
  if (!blob) throw new Error('renderPatternAudio() produced no blob');
  return { base64: await blobToBase64(blob), bytes: blob.size, type: blob.type };
}

/**
 * Split the two costs that matter when a render is slow: transpiling/evaluating
 * the pattern, versus querying and scheduling it. They behave very differently -
 * a pattern can be cheap to evaluate and expensive to render, or the reverse.
 */
window.__itmProfile = async ({ code, cps, endCycle, begin = 0 }) => {
  await ensureReady();
  const t0 = performance.now();
  const pattern = await evaluate(code, false, false);
  const t1 = performance.now();
  if (!pattern) return { evaluateMs: t1 - t0, ok: false };
  const haps = pattern.queryArc(begin, endCycle, { _cps: cps });
  const t2 = performance.now();
  const onsets = haps.filter((h) => h.hasOnset());
  return {
    evaluateMs: t1 - t0,
    queryMs: t2 - t1,
    haps: haps.length,
    onsets: onsets.length,
    ok: true,
  };
};

window.__itmRender = render;
window.__itmReady = ensureReady().then(() => true);