import test from 'node:test';
import assert from 'node:assert/strict';
import { gradePhoto } from '../app/lib/recap-color.ts';

function fixture(t, range, { alpha = 255, fails = false, sample = true } = {}) {
  const source = { width: 900, height: 700, closed: 0, close() { this.closed++; } };
  const data = new Uint8ClampedArray(32 * 32 * 4);
  for (let i = 0; i < 1024; i++) {
    const c = range[i % range.length];
    data.set([c, c, c, alpha], i * 4);
  }
  const draws = [];
  const ctx = {
    drawImage(img) { assert.equal(img, source); draws.push([this.globalCompositeOperation, this.globalAlpha]); },
    getImageData: sample ? (...args) => { assert.deepEqual(args, [0, 0, 32, 32]); return { data }; } : undefined
  };
  const canvas = { getContext: () => ctx };
  const globals = {
    document: { createElement: () => canvas },
    createImageBitmap: async c => {
      assert.equal(c.width, source.width);
      assert.equal(c.height, source.height);
      if (fails) throw new Error('Bitmap allocation failed');
      return { width: c.width, height: c.height };
    }
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  t.after(() => assert.ok(canvas.width === 0 && canvas.height === 0));
  return { source, draws };
}

for (const [kind, range, mode, cap] of [
  ['dim', [4, 36, 62, 96, 254], 'screen', 0.32],
  ['flat', [72, 95, 120, 148, 155], 'overlay', 0.17]
]) {
  test('a ' + kind + ' shot gets one bounded tone pass and transfers ownership', async t => {
    const { source, draws } = fixture(t, range);
    const output = await gradePhoto(source);
    assert.notEqual(output, source);
    assert.equal(source.closed, 1);
    assert.equal(draws.length, 3);
    assert.equal(draws[2][0], mode);
    assert.ok(draws[2][1] > 0 && draws[2][1] <= cap);
  });
}

for (const [kind, range, options] of [
  ['balanced', [10, 60, 125, 185, 242]],
  ['high key', [130, 175, 200, 235, 251]],
  ['transparent', [10, 35, 50, 90, 120], { alpha: 170 }],
  ['missing pixel readback', [10, 35, 50, 90, 120], { sample: false }],
  ['bitmap allocation failure', [10, 35, 50, 90, 120], { fails: true }]
]) {
  test('grading leaves the original open for ' + kind, async t => {
    const { source, draws } = fixture(t, range, options);
    assert.equal(await gradePhoto(source), source);
    assert.equal(source.closed, 0);
    if (!options?.fails) assert.ok(draws.length <= 1);
  });
}
