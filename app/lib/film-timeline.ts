// Opposite orientations can crop away the entire subject of a moving shot.
export function fitWholeClip(width: number, height: number, portrait: boolean) {
  return portrait ? width > height : height > width;
}

// Share the same scene budget between the editor and the export. Keep a
// readable minimum for photos even if many clips make the cut.
export function filmTimeline(count: number, total: number, pulse = 0, clips: boolean[] = []) {
  if (!Number.isInteger(count) || count < 1 || !Number.isFinite(total) || total <= 0) throw new Error('Choose photos and a playable song first.');
  const videos = clips.slice(0, count).filter(Boolean).length;
  const average = total / count;
  const minimum = Math.min(0.4, average);
  const photo = videos && videos < count ? Math.max(minimum, total / (count + 2 * videos)) : average;
  const clip = videos ? (total - (count - videos) * photo) / videos : average;
  const hold = (i: number) => clips[i] ? clip : photo;
  let start = 0, natural = 0;
  return Array.from({ length: count }, (_, index) => {
    natural += hold(index);
    const snapped = pulse > 0 ? Math.round(natural / pulse) * pulse : natural;
    // Limit each beat adjustment by the shorter of the two adjacent scenes.
    const slack = Math.min(hold(index), hold(index + 1)) * 0.2;
    const end = index === count - 1 ? total : Math.max(natural - slack, Math.min(natural + slack, snapped));
    const scene = { start, end, transition: Math.min(0.35, (end - start) * 0.25) };
    start = end;
    return scene;
  });
}
