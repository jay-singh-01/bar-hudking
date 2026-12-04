// Read the text on a bill photo, on the device (Tesseract.js, free). The
// library and its English model (~10 MB, cached by the browser after the first
// scan) load only when someone taps "Scan bill".

/** Downscale and greyscale big phone photos: faster and usually more accurate. */
async function prepare(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.filter = "grayscale(1) contrast(1.35)";
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    return await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b ?? file), "image/png"));
  } catch {
    return file;
  }
}

export async function readBillImage(file: File, onProgress?: (fraction: number, label: string) => void): Promise<string> {
  onProgress?.(0, "Preparing photo");
  const image = await prepare(file);
  onProgress?.(0.05, "Loading the reader");
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    logger: (m: { status: string; progress: number }) => {
      if (m.status === "recognizing text") onProgress?.(0.3 + m.progress * 0.7, "Reading the bill");
      else if (m.status.includes("loading")) onProgress?.(0.05 + m.progress * 0.25, "Loading the reader");
    },
  });
  try {
    // Bills are columns of text: treat the photo as one block, keep spacing.
    await worker.setParameters({ preserve_interword_spaces: "1" } as Record<string, string>);
    const { data } = await worker.recognize(image);
    return data.text ?? "";
  } finally {
    await worker.terminate();
  }
}
