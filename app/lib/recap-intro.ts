// Same chamfered numerals as public/hero/2026-mask.svg, in 300 × 600 units.
// Paths keep the edges sharp all the way through the final push-in.
const two = [60,0, 240,0, 300,60, 300,300, 240,360, 100,360, 100,500, 200,500, 200,440, 300,440, 300,600, 60,600, 0,540, 0,340, 60,280, 200,280, 200,100, 100,100, 100,180, 0,180, 0,60];
const zero = [60,0, 240,0, 300,60, 300,540, 240,600, 60,600, 0,540, 0,60];
const six = [60,0, 240,0, 300,60, 300,180, 200,180, 200,100, 100,100, 100,260, 240,260, 300,320, 300,540, 240,600, 60,600, 0,540, 0,60];
const glyphs = [two, zero, two, six];
type Rect = [number, number, number, number];
type Context = CanvasRenderingContext2D;

const halves: Rect[] = [[0,0,300,300], [0,300,300,300]];
const thirds: Rect[] = [[0,0,300,200], [0,200,300,200], [0,400,300,200]];
const whole: Rect[] = [[0,0,300,600]];
// Place the seams at corners and crossbars. Each of these windows sits
// inside a digit clip. The actual timeline shots are never cropped here.
const panels: Record<number, Rect[]> = {
  2: [[0,0,300,100], [0,100,300,180], [0,280,300,80], [0,360,100,240], [100,440,200,160]],
  0: [[0,0,300,100], [0,100,100,400], [200,100,100,200], [200,300,100,200], [0,500,300,100]],
  6: [[0,0,300,100], [0,100,300,160], [0,260,300,100], [0,360,300,140], [0,500,300,100]],
};

function smooth(t: number) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

function glyph(ctx: Context, index: number, x: number, y: number, w: number, h: number) {
  const points = glyphs[index];
  ctx.moveTo(x + w * points[0] / 300, y);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(x + w * points[i] / 300, y + h * points[i + 1] / 600);
  ctx.closePath();
  if (index === 1) ctx.rect(x + w / 3, y + h / 6, w / 3, h * 2 / 3);
  if (index === 3) ctx.rect(x + w / 3, y + h * 0.6, w / 3, h * 7 / 30);
}

// Crop each thumbnail in source pixels. Even at the end of the zoom the
// destination stays bounded and there is no extra full-size backing canvas.
function tile(ctx: Context, image: CanvasImageSource, x: number, y: number, width: number, height: number, time: number) {
  const source = image as ImageBitmap & HTMLVideoElement & HTMLImageElement;
  const iw = source.videoWidth || source.naturalWidth || source.width;
  const ih = source.videoHeight || source.naturalHeight || source.height;
  if (!iw || !ih) return;
  const scale = Math.max(width / iw, height / ih) * (1.055 + 0.05 * Math.cos(time));
  const sw = width / scale, sh = height / scale;
  ctx.drawImage(image, (iw - sw) * (0.5 + 0.12 * Math.sin(time)), (ih - sh) * 0.4, sw, sh, x, y, width, height);
}

export function createRecapIntro(width: number, height: number) {
  const portrait = height > width;
  const cols = portrait ? 2 : 4;
  const rows = 4 / cols;
  const gap = Math.min(width, height) * 0.032;
  const w = (width * 0.89 - gap * (cols - 1)) / cols;
  const h = (height * (portrait ? 0.8 : 0.78) - gap * (rows - 1)) / rows;
  // Push through the broad upright of the zero. The first live scene
  // already fills the frame underneath the collage and stays stationary.
  const focalX = (1 - (cols - 1) / 2) * (w + gap) - w / 3;
  const focalY = -(rows - 1) * (h + gap) / 2;
  let disposed = false;
  function draw(ctx: Context, progress: number, images: CanvasImageSource[], pulse: number) {
    if (disposed || progress >= 1) return;
    const beat = Math.max(0, pulse);
    const phase = beat % 1;
    const settle = (1 - smooth(progress / 0.24)) ** 2;
    const push = smooth((progress - 0.68) / 0.32);
    const zoom = 1 + 0.07 * settle + 0.019 * (1 - phase) ** 3 + (portrait ? 7 : 15) * push ** 3;
    const ox = width / 2 - focalX * smooth((progress - 0.68) / 0.25) * zoom;
    const oy = height / 2 - focalY * smooth((progress - 0.68) / 0.25) * zoom;
    const uniform = images.length >= 12 ? thirds : images.length >= 8 ? halves : whole;

    function position(i: number): Rect {
      const axis = i % cols - (cols - 1) / 2;
      const line = Math.floor(i / cols) - (rows - 1) / 2;
      const sign = i % 2 ? 1 : -1;
      const shift = sign * settle * h * 0.065;
      return [ox + zoom * (axis * (w + gap) - w / 2), oy + zoom * (line * (h + gap) - h / 2 + shift), w * zoom, h * zoom];
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    for (let i = 0; i < 4; i++) glyph(ctx, i, ...position(i));
    ctx.globalAlpha = 0.96 * (1 - smooth((progress - 0.89) / 0.11));
    ctx.fillStyle = '#0b090e';
    ctx.fill('evenodd');

    // Each beat advances one row of the contact sheet rather than the whole
    // mosaic. Permute all four tiles of that row together to avoid repeats.
    if (images.length >= 4 && progress < 0.77) {
      for (let i = 0; i < 4; i++) {
        const [x, y, dw, dh] = position(i);
        ctx.save();
        ctx.beginPath();
        glyph(ctx, i, x, y, dw, dh);
        ctx.clip('evenodd');
        const boxes = images.length >= 20 ? panels[Number('2026'[i])] : uniform;
        const slots = boxes.length;
        for (let j = 0; j < slots; j++) {
          const [u, v, a, b] = boxes[j];
          const step = Math.floor((beat + slots - j - 1) / slots);
          const source = images[4 * j + (i + step) % 4];
          ctx.globalAlpha = 1 - smooth((progress - 0.57 - j / slots * 0.08) / 0.12);
          if (ctx.globalAlpha > 0) tile(ctx, source, x + dw * u / 300, y + dh * v / 600, dw * a / 300 + 0.35, dh * b / 600 + 0.35, beat * 0.65 + j * 2 + i);
        }
        ctx.restore();
      }
    }
    ctx.restore();
  }
  return { draw, dispose() { disposed = true; } };
}
