import assert from 'node:assert/strict';
import test from 'node:test';
import { createMosaicPlan } from './mosaic-plan.mjs';

for (const count of [33, 48, 62, 99]) {
  test(`${count} photos remain unique through every transition and loop boundary`, () => {
    const plan = createMosaicPlan(count);
    const active = [...plan.initial];
    const seen = new Set(active);
    let event = 0;
    for (let frame = 0; frame < plan.frameCount; frame++) {
      while (plan.events[event]?.endFrame <= frame) {
        const swap = plan.events[event++];
        assert.equal(active[swap.slot], swap.from);
        active[swap.slot] = swap.to;
      }
      const visible = [...active];
      const swap = plan.events[event];
      if (swap && frame > swap.startFrame) visible.push(swap.to);
      visible.forEach(id => seen.add(id));
      assert.equal(new Set(visible).size, visible.length, `Duplicate in frame ${frame}`);
    }
    assert.deepEqual(active, plan.initial);
    assert.equal(seen.size, count);
  });
}

test('requires a spare photo instead of reusing a visible one', () => {
  assert.throws(() => createMosaicPlan(32), /unused photo/);
});
