// Copies the text reader (Tesseract) files into public/ocr so the browser loads them from our own site,
// not a third-party CDN. Runs after npm install (postinstall). The files are not committed.
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const out = path.join(root, "public", "ocr");
const nm = (p) => path.join(root, "node_modules", p);
const files = [
  [nm("tesseract.js/dist/worker.min.js"), "worker.min.js"],
  // LSTM-only builds for each kind of browser (the worker picks one).
  [nm("tesseract.js-core/tesseract-core-lstm.wasm.js"), "tesseract-core-lstm.wasm.js"],
  [nm("tesseract.js-core/tesseract-core-simd-lstm.wasm.js"), "tesseract-core-simd-lstm.wasm.js"],
  [nm("tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js"), "tesseract-core-relaxedsimd-lstm.wasm.js"],
  // English, the small "best_int" model (about 3 MB).
  [nm("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"), "eng.traineddata.gz"],
];
fs.mkdirSync(out, { recursive: true });
for (const [from, to] of files) {
  if (!fs.existsSync(from)) {
    console.warn(`copy-ocr-assets: missing ${from} (reading receipts will be off)`);
    continue;
  }
  fs.copyFileSync(from, path.join(out, to));
}
