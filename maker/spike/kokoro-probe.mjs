import { KokoroTTS } from 'kokoro-js';

const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });
const a = await tts.generate('Halfway there.', { voice: 'af_heart', speed: 1.0 });
console.log('ctor:', a?.constructor?.name);
console.log('keys:', Object.keys(a));
for (const k of Object.keys(a)) {
  const v = a[k];
  console.log(' ', k, '=>', v?.constructor?.name, typeof v === 'number' ? v : ArrayBuffer.isView(v) ? `len ${v.length}` : '');
}
console.log('toWav:', typeof a.toWav, 'save:', typeof a.save);
console.log('audio length:', a.audio?.length, 'sampling_rate:', a.sampling_rate);
console.log('seconds:', (a.audio.length / a.sampling_rate).toFixed(3));
