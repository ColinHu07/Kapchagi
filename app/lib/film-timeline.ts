// Every reviewed photo gets a positive-duration scene, even in a fast montage.
export function filmTimeline(count: number, total: number, pulse = 0) {
  if (!Number.isInteger(count) || count < 1 || !Number.isFinite(total) || total <= 0) throw new Error('Choose photos and a playable song first.');
  const hold = total / count;
  let start = 0;
  return Array.from({ length: count }, (_, index) => {
    const natural = (index + 1) * hold;
    const snapped = pulse > 0 ? Math.round(natural / pulse) * pulse : natural;
    // Subtle beat alignment; never crush or skip a neighboring scene.
    const end = index === count - 1 ? total : Math.max(natural - hold * 0.2, Math.min(natural + hold * 0.2, snapped));
    const scene = { start, end, transition: Math.min(0.35, (end - start) * 0.25) };
    start = end;
    return scene;
  });
}
