/**
 * Conversion Worker (module)
 * Reuses the production WASM engine from the website (heic_converter.js + .wasm).
 */
import HeicConverter from './wasm/heic_converter.js';

let wasmModule = null;
let initPromise = null;

async function ensureModule() {
  if (wasmModule) return wasmModule;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    wasmModule = await HeicConverter({
      // Resolve the .wasm asset relative to this worker file (extension URL).
      locateFile: (path) => new URL('./wasm/' + path, import.meta.url).href,
    });
    return wasmModule;
  })();
  return initPromise;
}

async function convert(buffer, { quality = 90, fastMode = false }) {
  const m = await ensureModule();

  const inputPtr = m._malloc(buffer.byteLength);
  m.HEAPU8.set(new Uint8Array(buffer), inputPtr);
  const outPtrPtr = m._malloc(4);
  const outSizePtr = m._malloc(4);

  try {
    const result = m._heic_to_jpeg(
      inputPtr,
      buffer.byteLength,
      outPtrPtr,
      outSizePtr,
      quality,
      fastMode ? 1 : 0,
    );
    if (result !== 0) {
      const msg = m.ccall('get_last_error', 'string', [], []);
      throw new Error(msg || `Conversion failed (code ${result})`);
    }
    const outPtr = m.HEAPU32[outPtrPtr / 4];
    const outSize = m.HEAPU32[outSizePtr / 4];
    const out = new Uint8Array(outSize);
    out.set(m.HEAPU8.subarray(outPtr, outPtr + outSize));
    m._free_buffer(outPtr);
    return out.buffer;
  } finally {
    m._free(inputPtr);
    m._free(outPtrPtr);
    m._free(outSizePtr);
  }
}

self.onmessage = async (e) => {
  const { id, type, data } = e.data;
  try {
    if (type === 'warmup') {
      await ensureModule();
      self.postMessage({ id, type: 'ready' });
      return;
    }
    if (type === 'convert') {
      self.postMessage({ id, type: 'progress', progress: 15 });
      const out = await convert(data.buffer, { quality: data.quality, fastMode: data.fastMode });
      self.postMessage({ id, type: 'done', buffer: out }, [out]);
    }
  } catch (err) {
    self.postMessage({ id, type: 'error', error: String(err && err.message || err) });
  }
};
