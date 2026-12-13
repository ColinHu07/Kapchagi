import test from 'node:test';
import assert from 'node:assert/strict';
import { checkpointDue, runRecapWork } from '../app/lib/recap-work.ts';

test('a second tab does not start or enqueue a competing media job', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    let available = false;
    const locks = { request(name, options, handler) {
      assert.equal(name, 'kapchagi-media-work');
      assert.equal(options.ifAvailable, true);
      return handler(available ? {} : null);
    }};
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {locks} });
    let count = 0;
    const work = async () => ++count;
    await assert.rejects(runRecapWork(work), /Another tab/);
    assert.equal(count, 0);
    available = true;
    assert.equal(await runRecapWork(work), 1);
    delete navigator.locks;
    assert.equal(await runRecapWork(work), 2);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'navigator', previous);
    else delete globalThis.navigator;
  }
});

test('fast scans batch checkpoints, slow scans save on elapsed time', () => {
  assert.equal(checkpointDue(0, 16500), false);
  assert.equal(checkpointDue(1, 15000), true);
  assert.equal(checkpointDue(47, 10000), false);
  assert.equal(checkpointDue(48, 10000), true);
});
