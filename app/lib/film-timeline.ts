// Opposite orientations can crop away the entire subject of a moving shot.
export function fitWholeClip(width: number, height: number, portrait: boolean) {
  return portrait ? width > height : height > width;
}

// Same cadence as MontageTimeline.swift. Give quick shots a clean cut so
// movement never consumes the entire scene.
function transitionAt(index: number, count: number, span: number) {
  if (index === 0 || span < 0.14) return 'cut';
  const boundary = index - 1;
  if (boundary === 0 || index === count - 1 || boundary % 12 === 8) return 'zoom';
  if (boundary % 12 === 3 || boundary % 12 === 10) return 'whip';
  if (boundary % 12 === 5) return 'split';
  return 'cut';
}

// Share the same scene budget between the editor and the export. Keep a
// readable minimum for photos even if many clips make the cut.
export function filmTimeline(count: number, total: number, pulse = 0, clips: boolean[] = []) {
  if (!Number.isInteger(count) || count < 1 || !Number.isFinite(total) || total <= 0) throw new Error('Choose photos and a playable song first.');
  const intro = count >= 16 && total >= 20 ? Math.min(3, total * 0.055) : 0;
  const rest = count - (intro ? 1 : 0);
  const available = total - intro;
  const videos = clips.slice(intro ? 1 : 0, count).filter(Boolean).length;
  const average = available / rest;
  const minimum = Math.min(0.4, average);
  const photo = videos && videos < rest ? Math.max(minimum, available / (rest + 2 * videos)) : average;
  const clip = videos ? (available - (rest - videos) * photo) / videos : average;
  const hold = (i: number) => i === 0 && intro ? intro : clips[i] ? clip : photo;
  let start = 0, natural = 0, previous = 0;
  return Array.from({ length: count }, (_, index) => {
    natural += hold(index);
    const snapped = pulse > 0 ? Math.round(natural / pulse) * pulse : natural;
    // Limit each beat adjustment by the shorter of the two adjacent scenes.
    const slack = Math.min(hold(index), hold(index + 1)) * 0.2;
    const end = index === count - 1 ? total : Math.max(natural - slack, Math.min(natural + slack, snapped));
    const span = Math.min(previous, end - start) * 0.42;
    const effect = transitionAt(index, count, span);
    const transition = effect === 'cut' ? 0 : Math.min(effect === 'split' ? 0.36 : 0.30, span);
    const scene = { start, end, transition, effect, reveal: !!intro && index === 0 };
    previous = end - start;
    start = end;
    return scene;
  });
}
