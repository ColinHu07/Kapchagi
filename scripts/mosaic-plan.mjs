// Keep every on-screen tile unique, including both sides of a crossfade.
export function createMosaicPlan(photoCount, slotCount = 32) {
  if (!Number.isInteger(photoCount) || photoCount <= slotCount) {
    throw new Error('The mosaic needs at least one unused photo for transitions.');
  }
  const initial = Array.from({ length: slotCount }, (_, i) => i);
  const active = [...initial];
  const unused = Array.from({ length: photoCount - slotCount }, (_, i) => i + slotCount);
  const forward = [];
  const count = Math.max(slotCount, photoCount - slotCount);
  for (let i = 0; i < count; i++) {
    const slot = (i * 13) % slotCount;
    const to = unused.shift();
    const from = active[slot];
    forward.push({ slot, from, to });
    active[slot] = to;
    unused.push(from);
  }
  // Retrace the swaps so the final frame meets the first frame seamlessly.
  const swaps = [...forward, ...forward.toReversed().map(({ slot, from, to }) => ({ slot, from: to, to: from }))];
  const stepFrames = 9, fadeFrames = 6, fps = 24;
  return { fps, frameCount: swaps.length * stepFrames, initial,
    events: swaps.map((swap, i) => ({ ...swap, startFrame: i * stepFrames + 1, endFrame: i * stepFrames + 1 + fadeFrames })) };
}
