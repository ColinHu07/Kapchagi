import assert from 'node:assert/strict';
import test from 'node:test';
import { ambience, drawStack, transitionFrame } from '../app/lib/recap-motion.ts';

// Track the coverage of each opaque layer, including flipped end washes.
function canvas(width, height) {
  const draws = [], stack = [];
  const ctx = {
    canvas: { width, height }, globalAlpha: 1, imageSmoothingEnabled: false, x: 0, y: 0, sign: 1,
    save() {
      const { globalAlpha, imageSmoothingEnabled, x, y, sign } = this;
      stack.push({ globalAlpha, imageSmoothingEnabled, x, y, sign });
    },
    restore() { Object.assign(this, stack.pop()); },
    translate(x, y) { this.x += x; this.y += y; },
    scale(x, y) { assert.equal(x, 1); this.sign *= y; },
    drawImage(image, ...args) {
      const [left, top, w = image.width, h = image.height] = args.slice(-4);
      const x = left + this.x, y = this.sign === 1 ? this.y + top : this.y - top - h;
      draws.push({ image, x, y, w, h, alpha: this.globalAlpha, args });
    },
  };
  const restored = () => {
    assert.equal(stack.length, 0);
    assert.equal(ctx.x, 0);
    assert.equal(ctx.y, 0);
    assert.equal(ctx.sign, 1);
    assert.equal(ctx.globalAlpha, 1);
    assert.equal(ctx.imageSmoothingEnabled, false);
  };
  return { ctx, draws, restored };
}

function installWashes(t) {
  const calls = [];
  const old = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => old ? Object.defineProperty(globalThis, 'document', old) : delete globalThis.document);
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return { getContext: () => ({ drawImage: source => calls.push(source), fillRect() {} }) };
    }
  };
  return calls;
}

test('a backdrop samples its source only once, even on a moving clip', t => {
  const calls = installWashes(t);
  const image = { width: 4000, height: 3000 };
  const wash = ambience(image);
  assert.equal(ambience(image), wash);
  assert.notEqual(ambience({ ...image }), wash);
  assert.deepEqual(calls, [image, image]);
  assert.ok(wash.width * wash.height <= 64);
});

test('each landscape shot is shown whole with no seams throughout a one-way slide', t => {
  const calls = installWashes(t);
  const width = 721, height = 1281;
  for (const ratios of [[3, 2], [16/9, 16/9, 16/9], [4/3, 3/2, 4/3, 16/9], [1.03, 4/3, 3/2, 16/9, 4/3]]) {
    const images = ratios.map(ratio => ({ width: 1080 * ratio, height: 1080 }));
    const duration = images.length * 15;
    const visible = new Map(images.map(image => [image, 0]));
    let previous = Infinity;
    const { ctx, draws, restored } = canvas(width, height);
    const before = calls.length;
    for (let frame = 0; frame < duration; frame++) {
      draws.length = 0;
      const p = frame / duration;
      drawStack(ctx, images, p, p * images.length);
      restored();
      let bottom = 0;
      for (const { image, x, y, w, h, args } of [...draws].sort((a, b) => a.y - b.y)) {
        assert.equal(x, 0);
        assert.equal(w, width);
        assert.equal(args.length, 4, 'no source cropping');
        assert.equal(Math.max(y, 0), bottom);
        bottom = y + h;
        if (!visible.has(image)) continue;
        assert.ok(Math.abs(image.height * width / image.width - h) <= 0.5);
        if (y >= 0 && bottom <= height) visible.set(image, visible.get(image) + 1);
      }
      assert.ok(bottom >= height);
      const first = draws.find(d => visible.has(d.image));
      const offset = first.y - images.slice(0, images.indexOf(first.image))
        .reduce((sum, image) => sum + Math.round(image.height * width / image.width), 0);
      assert.ok(offset <= previous, 'a beat never sends the strip backwards');
      previous = offset;
    }
    assert.ok([...visible.values()].every(count => count >= 4));
    assert.ok(calls.length - before <= 2, 'only two edge washes, reused for the entire scene');
  }
});

test('one-way movement accelerates on the music grid', t => {
  installWashes(t);
  const images = Array.from({ length: 4 }, () => ({ width: 1600, height: 900 }));
  const position = beat => {
    const { ctx, draws } = canvas(720, 1280);
    drawStack(ctx, images, beat / 4, beat);
    return draws.find(d => d.image === images[1]).y;
  };
  const speed = beat => position(beat - 0.1) - position(beat + 0.1);
  assert.ok(speed(2) > 2 * speed(1.5));
  assert.ok(speed(2) > 2 * speed(2.5));
});

test('transitions cover both formats edge-to-edge without decoding the incoming scene twice', () => {
  for (const [width, height] of [[720, 1280], [1281, 719]]) {
    const outgoing = { width, height }, incoming = { width, height };
    for (const effect of ['whip', 'split', 'zoom', 'dissolve']) for (const dir of [1, -1]) {
      for (let frame = 0; frame <= 12; frame++) {
        const { ctx, draws, restored } = canvas(width, height);
        transitionFrame(ctx, outgoing, () => ctx.drawImage(incoming, 0, 0), frame / 12, effect, dir);
        restored();
        assert.equal(draws.filter(d => d.image === incoming).length, frame === 0 ? 0 : 1);
        if (frame === 0 || frame === 12) {
          assert.equal(draws.length, 1);
          assert.equal(draws[0].image, frame === 0 ? outgoing : incoming);
        }
        const layers = draws.filter(d => d.alpha === 1 && d.y <= 0 && d.y + d.h >= height);
        let edge = 0;
        for (const { x, w } of layers.sort((a, b) => a.x - b.x)) {
          assert.ok(x <= edge);
          edge = Math.max(edge, x + w);
        }
        assert.ok(edge >= width);
        if (effect === 'dissolve' && frame === 6) {
          assert.deepEqual(draws.map(d => d.alpha), [1, 0.5]);
        }
        if (effect === 'split') {
          for (const { args } of draws.filter(d => d.args.length === 8)) {
            assert.equal(args[0], args[4]);
            assert.equal(args[2], args[6]);
            assert.ok(args[0] + args[2] <= width);
          }
        }
      }
    }
  }
});
