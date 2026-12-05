// Browser-only helpers for the receipt screenshot: shrink it, and read the reference number from it.
import { readReference } from "./read-reference";
import { PROOF_MAX_BYTES } from "./proof-limits";

/** Shrink a screenshot/photo to a JPEG of at most PROOF_MAX_BYTES (receipts stay readable). */
export async function shrinkImage(file: File): Promise<Blob> {
  const bitmap = await loadImage(file);
  let width = bitmap.width;
  let height = bitmap.height;
  const scale = Math.min(1, 1080 / width, 2400 / height);
  width = Math.round(width * scale);
  height = Math.round(height * scale);
  for (const quality of [0.8, 0.7, 0.6, 0.5, 0.4]) {
    const blob = await draw(bitmap, width, height, quality);
    if (blob.size <= PROOF_MAX_BYTES) return blob;
    if (quality <= 0.6) { width = Math.round(width * 0.8); height = Math.round(height * 0.8); }
  }
  throw new Error("too big");
}

async function loadImage(file: File): Promise<CanvasImageSource & { width: number; height: number }> {
  if ("createImageBitmap" in window) {
    try { return await createImageBitmap(file); } catch { /* fall back to <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function draw(src: CanvasImageSource, width: number, height: number, quality: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("no canvas"));
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(src, 0, 0, width, height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no blob"))), "image/jpeg", quality));
}

/**
 * Read the reference number from the picture, in this browser (the picture is not sent anywhere for this).
 * The text reader's files come from our own site (/ocr, about 7 MB the first time, then cached).
 */
export async function readReferenceFromImage(image: Blob): Promise<string | null> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    workerPath: "/ocr/worker.min.js",
    corePath: "/ocr",
    langPath: "/ocr",
    workerBlobURL: false,
  });
  try {
    const { data } = await worker.recognize(image);
    return readReference(data.text);
  } finally {
    await worker.terminate();
  }
}
