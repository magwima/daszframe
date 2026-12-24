/* DASZFRAME — speech to text (caption-worker.js)
   Runs the Whisper speech model in a background thread, on the device. The model
   comes from Hugging Face once and is then kept in the browser. Sound is never sent. */
import { pipeline, env } from '../vendor/transformers/transformers.min.js';

const vendor = new URL('../vendor/transformers/', import.meta.url).href;
env.allowLocalModels = false;
env.useWasmCache = false; // the engine is served with the app
env.backends.onnx.wasm.wasmPaths = { mjs: vendor + 'ort-wasm-simd-threaded.asyncify.mjs', wasm: vendor + 'ort-wasm-simd-threaded.asyncify.wasm' };
env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

let ready = null;
self.onmessage = async ({ data }) => {
  try {
    if (data.model) {
      const got = new Map();
      ready = pipeline('automatic-speech-recognition', data.model, {
        dtype: 'q8', device: 'wasm',
        progress_callback: (e) => {
          if (e.status !== 'progress' || !e.total) return;
          got.set(e.file, e.loaded);
          postMessage({ loaded: [...got.values()].reduce((a, b) => a + b, 0) });
        },
      });
      await ready;
      postMessage({ ready: true });
      return;
    }
    const hear = await ready;
    const out = await hear(data.sound, { language: data.language, task: 'transcribe', return_timestamps: 'word' });
    postMessage({ id: data.id, words: (out.chunks || []).map(c => ({ text: c.text, from: c.timestamp[0], to: c.timestamp[1] })) });
  } catch (err) { postMessage({ id: data.id, error: String((err && err.message) || err) }); }
};
