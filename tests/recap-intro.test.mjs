import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecapIntro } from '../app/lib/recap-intro.ts';

const images = Array.from({ length: 20 }, (_, i) => ({ width: 320, height: 180 + i * 18 }));

function render(intro, progress, beat, sources = images) {
  const draws = [], points = [], stack = [], alpha = [];
  const point = (x, y) => points.push([x, y]);
  const ctx = {
    globalAlpha: 1,
    save() { stack.push(this.globalAlpha); },
    restore() { this.globalAlpha = stack.pop(); },
    beginPath() {}, closePath() {},
    moveTo: point, lineTo: point,
    rect(x, y, w, h) { point(x, y); point(x + w, y + h); },
    fill(rule) { assert.equal(rule, 'evenodd'); alpha.push(this.globalAlpha); },
    clip(rule) { assert.equal(rule, 'evenodd'); },
    drawImage(source, sx, sy, sw, sh, x, y, w, h) {
      assert.ok(sx >= 0 && sy >= 0 && sw > 0 && sh > 0);
      assert.ok(sx + sw <= source.width && sy + sh <= source.height);
      assert.ok([x, y, w, h].every(Number.isFinite) && w > 0 && h > 0);
      draws.push(source);
    },
  };
  intro.draw(ctx, progress, sources, beat);
  assert.equal(ctx.globalAlpha, 1);
  assert.equal(stack.length, 0);
  return { draws, points, alpha };
}

test('portrait and landscape posters show four complete digits from the first frame', () => {
  for (const [width, height] of [[720, 1280], [1280, 720], [1080, 1080]]) {
    const intro = createRecapIntro(width, height);
    const { draws, points } = render(intro, 0, -0.192);
    assert.equal(draws.length, 20);
    assert.equal(new Set(draws).size, 20);
    assert.ok(points.every(([x, y]) => x >= 0 && x <= width && y >= 0 && y <= height));
  }
});

test('one set of four images advances on each beat without simultaneous repeats', () => {
  const intro = createRecapIntro(1080, 1920);
  for (const count of [4, 8, 12, 20]) {
    const sources = images.slice(0, count);
    for (const beat of [1, 2, 3, 4]) {
      const before = render(intro, 0.4, beat - 0.001, sources).draws;
      const after = render(intro, 0.4, beat, sources).draws;
      assert.equal(new Set(after).size, count);
      assert.equal(after.filter((source, index) => source !== before[index]).length, 4);
    }
  }
});

test('the underlying shot takes over during the push and stays visible after disposal', () => {
  const intro = createRecapIntro(720, 1280);
  assert.equal(render(intro, 0.25, 2, []).draws.length, 0);
  assert.equal(render(intro, 0.8, 6).draws.length, 0);
  assert.ok(render(intro, 0.98, 7.8).alpha[0] < 0.1);
  assert.equal(render(intro, 1, 8).points.length, 0);
  intro.dispose();
  assert.equal(render(intro, 0, 0).points.length, 0);
});
