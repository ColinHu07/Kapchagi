// Estimate tone from a tiny thumbnail before committing memory to a second
// bitmap. A straight RGB screen lifts midtones while leaving black and white
// fixed. Overlay adds modest local contrast to flat, well-lit photographs.
function adjustment(rgba: Uint8ClampedArray) {
  const bins = new Uint16Array(256);
  let count = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 250) continue;
    bins[(54 * rgba[i] + 183 * rgba[i + 1] + 19 * rgba[i + 2]) >> 8]++;
    count++;
  }
  if (count < rgba.length / 4 * 0.95) return;
  const percentile = (fraction: number) => {
    let target = Math.ceil(count * fraction);
    for (let i = 0; i < bins.length; i++) {
      target -= bins[i];
      if (target <= 0) return i;
    }
    return 255;
  };
  const low = percentile(0.10), mid = percentile(0.50), high = percentile(0.90);
  if (high < 24 || high - low < 16 || mid > 175) return;
  if (mid < 92) {
    const amount = (104 - mid) * 0.0027 + Math.max(0, 175 - high) * 0.001;
    if (amount >= 0.055) return { mode: 'screen' as const, amount: Math.min(0.32, amount) };
  }
  if (mid >= 92 && low >= 28 && high - low < 122) {
    return { mode: 'overlay' as const, amount: 0.06 + (122 - (high - low)) * 0.001 };
  }
}

// Called only once during still preparation. Ownership passes to the caller
// even if this browser cannot blend layers or runs short of canvas memory.
export async function gradePhoto(source: ImageBitmap): Promise<ImageBitmap> {
  const { width, height } = source;
  if (!width || !height || Math.max(width, height) > 1600 || typeof document === 'undefined' || typeof createImageBitmap !== 'function') return source;
  const canvas = document.createElement('canvas');
  try {
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext('2d');
    if (!ctx?.getImageData) return source;
    ctx.drawImage(source, 0, 0, 32, 32);
    const correction = adjustment(ctx.getImageData(0, 0, 32, 32).data);
    if (!correction) return source;
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(source, 0, 0);
    ctx.globalCompositeOperation = correction.mode;
    if (ctx.globalCompositeOperation !== correction.mode) return source;
    ctx.globalAlpha = correction.amount;
    ctx.drawImage(source, 0, 0);
    const result = await createImageBitmap(canvas);
    if (result !== source) source.close();
    return result;
  } catch {
    // Blending is optional. Keep the original image usable on failure.
    return source;
  } finally {
    canvas.width = canvas.height = 0;
  }
}
