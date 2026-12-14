type Context = CanvasRenderingContext2D;

function smooth(value: number) {
  const x = Math.min(1, Math.max(0, value));
  return x * x * (3 - 2 * x);
}

// Very short stacks sometimes leave space at the ends. Extend the light and
// color of the adjacent photograph without duplicating the subject or running
// a full-resolution blur on each frame.
const washes = new WeakMap<CanvasImageSource, HTMLCanvasElement>();
export function ambience(image: CanvasImageSource): HTMLCanvasElement {
  let tiny = washes.get(image);
  if (!tiny) {
    tiny = document.createElement('canvas');
    tiny.width = 8;
    tiny.height = 8;
    const brush = tiny.getContext('2d');
    if (!brush) throw new Error('The photo backdrop could not start.');
    brush.imageSmoothingQuality = 'high';
    brush.drawImage(image, 0, 0, tiny.width, tiny.height);
    brush.fillStyle = 'rgba(12, 10, 18, 0.34)';
    brush.fillRect(0, 0, tiny.width, tiny.height);
    washes.set(image, tiny);
  }
  return tiny;
}

// One continuous vertical strip of original landscape photos. The first
// and last sit fully on screen at either end, even for a very tall strip.
// Use the integral of a cosine speed curve so each beat gives the strip a
// gentle push without reversing direction or changing the total travel.
export function drawStack(ctx: Context, images: ImageBitmap[], progress: number, beats: number) {
  if (!images.length) return;
  const { width, height } = ctx.canvas;
  const heights = images.map(image => Math.max(1, Math.min(height, Math.round(width * image.height / image.width))));
  const total = heights.reduce((sum, n) => sum + n, 0);
  const p = Math.min(1, Math.max(0, progress));
  const radians = 2 * Math.PI * beats;
  const accented = p + 0.68 * Math.sin(radians) / Math.max(4 * Math.PI, p ? radians / p : 0);
  const travel = smooth((accented - 0.15) / 0.72);
  const distance = Math.max(total - height, height * 0.24);
  let y = Math.round((height - total) / 2 + (0.5 - travel) * distance);

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  if (y > 0 || y + total < height) {
    // Reflect only the color field so moving edges meet matching hues.
    ctx.save();
    ctx.scale(1, -1);
    if (y > 0) ctx.drawImage(ambience(images[0]), 0, -y, width, height);
    if (y + total < height) ctx.drawImage(ambience(images[images.length - 1]), 0, -y - total - height, width, height);
    ctx.restore();
  }
  for (let i = 0; i < images.length; i++) {
    const h = heights[i];
    if (y < height && y + h > 0) {
      const image = images[i];
      // Protect unusual aspect ratios, such as an incorrectly tagged portrait.
      const w = h === height ? Math.max(1, Math.min(width, Math.round(h * image.width / image.height))) : width;
      if (w < width) ctx.drawImage(ambience(image), 0, y, width, h);
      ctx.drawImage(image, Math.floor((width - w) / 2), y, w, h);
    }
    y += h;
  }
  ctx.restore();
}

// The outgoing frame is a single snapshot. Each transition paints the live
// incoming scene once and reuses that snapshot for the moving layers.
export function transitionFrame(
  ctx: Context, outgoing: HTMLCanvasElement, paint: () => void,
  p: number, effect: 'whip' | 'split' | 'zoom' | 'dissolve', direction: number,
) {
  if (p <= 0) { ctx.drawImage(outgoing, 0, 0); return; }
  if (p >= 1) { paint(); return; }
  const { width, height } = ctx.canvas;
  const sign = direction < 0 ? -1 : 1;
  ctx.save();
  if (effect === 'dissolve') {
    paint();
    ctx.globalAlpha *= 1 - smooth(p);
    ctx.drawImage(outgoing, 0, 0);
  } else if (effect === 'whip') {
    // Two speeds give a parallax swipe. Match the leading edge to a pixel
    // boundary so the seam never reveals the previous animation frame.
    const slide = smooth(p);
    ctx.drawImage(outgoing, -sign * Math.round(width * slide * 0.42), 0);
    ctx.translate(sign * Math.round(width * (1 - slide)), 0);
    paint();
  } else if (effect === 'split') {
    // Release the inner pair of shutters just ahead of the outer pair.
    paint();
    for (let i = 0; i < 4; i++) {
      const x = Math.round(i * width / 4);
      const w = Math.round((i + 1) * width / 4) - x;
      const delay = i === 0 || i === 3 ? 0.14 : 0;
      const shift = Math.round(height * smooth((p - delay) / 0.86));
      if (shift < height && w) {
        ctx.drawImage(outgoing, x, 0, w, height, x, (i % 2 ? sign : -sign) * shift, w, height);
      }
    }
  } else {
    // Fast lens push on the departing frame. The new shot stays at its
    // native composition throughout, including the handoff to a film strip.
    paint();
    const push = 0.27 * p * p;
    ctx.globalAlpha *= 1 - smooth((p - 0.08) / 0.87);
    ctx.drawImage(outgoing, -width * push / 2, -height * push / 2, width * (1 + push), height * (1 + push));
  }
  ctx.restore();
}
