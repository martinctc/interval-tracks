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

window.__itmRender = render;
window.__itmReady = ensureReady().then(() => true);