import type { BeatGrid } from './beat-grid';
import type { LocalAssetManifest, StoryBeat } from './types';
import { filmTimeline } from './film-timeline';

type Shot = { beat: StoryBeat; asset: LocalAssetManifest };
type Effect = 'whip' | 'split' | 'zoom' | 'dissolve' | 'cut';
export type RecapScene = {
  indices: number[]; start: number; end: number; effect: Effect;
  transition: number; intro: number;
};

// Give a marked chorus up to eight extra bars to finish its vocal and decay.
export function recapDuration(preset: number, duration: number, count: number, grid?: BeatGrid, finish = true) {
  const extraBeats = grid?.lift && preset >= 60 ? 32 : 16;
  const close = grid && duration > preset && duration <= Math.min(90, preset + extraBeats * grid.period);
  const limit = finish && close && count * 4 >= duration ? duration : preset;
  return Math.min(limit, duration, count * 4);
}

// Allocate more shots per second after a marked lift. Split by total visual
// weight, so clips still get longer holds than single photos.
function partition(weights: number[], before: number, after: number, lift: boolean) {
  const target = weights.reduce((a, b) => a + b, 0) * before / (before + after * (lift ? (before + after > 90 ? 1.16 : 1.4) : 1));
  let index = 0, position = 0;
  while (index < weights.length - 1 && position < target) position += weights[index++];
  return index;
}

// Gather nearby landscape stills into strips, retaining order within each
// strip. Never move a shot across a caption, a lock or a chapter heading.
function groupShots(shots: Shot[], tall: boolean, reveal: boolean) {
  const groups = shots.map((_, i) => [i]);
  if (!tall) return groups;
  for (let first = reveal ? 1 : 0; first < shots.length; first++) {
    const lead = shots[first];
    if (lead.beat.locked || lead.beat.caption || lead.asset.kind !== 'image' || lead.asset.width <= lead.asset.height) continue;
    const nearby = [first];
    let fill = lead.asset.height / lead.asset.width, target = 0;
    for (let j = first + 1; j < Math.min(first + 12, shots.length) && nearby.length < 6; j++) {
      const { asset, beat } = shots[j];
      if (beat.locked || beat.caption || beat.chapterId !== lead.beat.chapterId) break;
      if (asset.kind !== 'image' || asset.width <= asset.height) continue;
      nearby.push(j);
      fill += asset.height / asset.width;
      if (!target && fill >= 2.15) target = nearby.length;
    }
    if (nearby.length < 2) continue;
    // Leave a pair for the next strip or take the last extra photo here.
    if (target && nearby.length >= target + 2) nearby.length = target;
    else if (nearby.length === 6) nearby.length = 3;
    for (const i of nearby) groups[i] = [];
    groups[first] = nearby;
    first = nearby[nearby.length - 1];
  }
  return groups.filter(g => g.length);
}

// Find the lowest-cost sequence of boundaries on the music grid. A smooth
// running-time penalty prevents a long run of clips from using up the tail.
// Use subdivisions only when there aren't enough beats for all the shots.
function timedEnds(weights: number[], total: number, grid: BeatGrid, intro: number, long = total > 90): number[] | undefined {
  const { period, offset, accents } = grid;
  const pickup = intro ? Math.round((intro - offset) / period) : 0;
  const length = (total - offset) / period - pickup;
  if (grid.lift && weights.length >= 4) {
    const cue = offset + grid.lift * period;
    if (cue > intro + 2 * period && cue < total - 2 * period) {
      const split = partition(weights, cue - intro, total - cue, true);
      const before = timedEnds(weights.slice(0, split), cue, grid, intro, long);
      const after = timedEnds(weights.slice(split), total, grid, cue, long);
      if (before && after) return before.concat(after);
    }
  }
  let divisions = 1;
  while (length * divisions < weights.length && divisions < 8) divisions *= 2;
  const ticks = Math.round(length * divisions);
  if (ticks < weights.length || ticks > 2500 || length <= 0) return;
  // Use beat positions to bound the search, but cost and return the
  // measured times. Each compulsory tick becomes a barrier: no scene can
  // cross it. Exclude intervening ticks to keep one shot per stressed word.
  const times = Float64Array.from({length: ticks + 1}, (_, i) => offset + (pickup + i / divisions) * period);
  times[0] = intro;
  times[ticks] = total;
  const toTick = (t: number) => Math.round(((t - offset) / period - pickup) * divisions);
  const strong = new Set<number>();
  const locked = new Set<number>();
  const blocked = new Set<number>();
  for (const t of grid.stresses ?? []) {
    const k = toTick(t);
    if (k > 0 && k < ticks && t > intro + 0.4 && t < total - 0.4) {
      strong.add(k);
      times[k] = t;
    }
  }
  for (const phrase of grid.phrases ?? []) {
    const keys = phrase.map(toTick);
    if (keys.length < 2 || keys.length >= weights.length ||
        !phrase.every((t,i) => t > intro + 0.5 && t < total - 0.5 &&
          keys[i] > 0 && keys[i] < ticks && (!i || (keys[i] > keys[i-1] && t - phrase[i-1] >= 0.5)))) continue;
    const first = keys[0], last = keys[keys.length - 1];
    if ([...locked].some(n => first <= n && n <= last) || blocked.has(first)) continue;
    for (let k = first; k <= last; k++) blocked.add(k);
    keys.forEach((k,i) => { times[k] = phrase[i]; locked.add(k); blocked.delete(k); });
  }
  const barrier = new Int32Array(ticks + 1);
  for (let k = 1; k <= ticks; k++) barrier[k] = locked.has(k - 1) ? k - 1 : barrier[k - 1];
  const sum = weights.reduce((a,b) => a + b, 0);
  const previous: Int32Array[] = [];
  const hits = new Set(accents);
  let costs = new Float64Array(ticks + 1).fill(Infinity);
  costs[0] = 0;
  let ideal = 0;
  for (let i = 0; i < weights.length; i++) {
    const span = weights[i] * ticks / sum;
    ideal += span;
    const next = new Float64Array(ticks + 1).fill(Infinity);
    const path = new Int32Array(ticks + 1);
    const last = i === weights.length - 1;
    const latest = ticks - (weights.length - 1 - i);
    for (let stop = last ? ticks : i + 1; stop <= latest; stop++) {
      if (blocked.has(stop)) continue;
      const beat = pickup + stop / divisions;
      const accent = hits.has(beat) ? 14 : strong.has(stop) ? 6 : (beat - (grid.lift ?? 0)) % 4 === 0 ? 0.32 : Number.isInteger(beat) ? 0.14 : 0;
      const penalty = 0.10 * ((stop - ideal) / divisions) ** 2 - accent;
      for (let j = Math.max(i, barrier[stop], stop - Math.ceil(span + 6 * divisions)); j < stop; j++) {
        // An accent can move a boundary, but shouldn't cause a flash
        // frame or stretch a single moment to fill the whole phrase.
        const hold = times[stop] - times[j];
        if (hold <= 0 || (hold < 0.55 && (locked.has(stop) || locked.has(j)))) continue;
        const pacing = long && weights.length > 8
          ? 30 * Math.max(0, Math.min(1.35, weights[i]) - hold) ** 2 +
            6 * Math.max(0, hold - Math.max(2.5, weights[i] * 2)) ** 2 : 0;
        const cost = costs[j] + pacing + penalty + ((stop - j - span) / divisions) ** 2 / Math.max(1, span / divisions);
        if (cost < next[stop]) { next[stop] = cost; path[stop] = j; }
      }
    }
    costs = next;
    previous.push(path);
  }
  if (!Number.isFinite(costs[ticks])) {
    // A sparse edit or a strip of many landscapes may lack enough shots.
    // Relax the phrase rather than duplicating a frame or dropping a clip.
    if (locked.size) return timedEnds(weights, total, { ...grid, phrases: undefined }, intro, long);
    return;
  }
  const ends = Array<number>(weights.length);
  for (let i = ends.length - 1, stop = ticks; i >= 0; i--) {
    ends[i] = times[stop];
    stop = previous[i][stop];
  }
  return ends;
}

// Reserve longer stretches for motion without allocating a five-second
// scene to a one-second clip. Both the player and recorder use this plan.
function shotWeight(shot: Shot, total: number) {
  if (shot.asset.kind !== 'video') return 1;
  if (total <= 90) return 1.95;
  const seconds = shot.asset.durationMs / 1000;
  return seconds > 0 ? Math.min(2.45, Math.max(0.65, seconds / 1.65)) : 2.2;
}

// With just a handful of wide shots spread through the year, make one
// chronological highlight strip at a musical break. Keep the opening and
// closing shots in place. A caption or lock preserves the original chapters.
function landscapeBreak(shots: Shot[], grid: BeatGrid, start: number, end: number, total: number) {
  if (shots.some(({beat}) => beat.locked || beat.caption)) return;
  const wide: number[] = [], regular: number[][] = [];
  shots.forEach(({asset}, i) => {
    if (i > 0 && i < shots.length - 1 && asset.kind === 'image' && asset.width > asset.height) wide.push(i);
    else regular.push([i]);
  });
  if (wide.length < 4 || wide.length > 5) return;
  const cue = (grid.lift ? [grid.lift] : grid.accents).map(n => grid.offset + n * grid.period).find(t => t >= start + 6 && t < end - 8);
  if (!cue) return;
  const ending = end < total ? regular.pop() : undefined;
  const weights = regular.map(([i]) => shotWeight(shots[i], total));
  const duration = grid.period * (wide.length + 1);
  const index = partition(weights, cue - start, end - cue - duration, !!grid.lift);
  const before = timedEnds(weights.slice(0, index), cue, grid, start, total > 90);
  const after = timedEnds(weights.slice(index), end, grid, cue + duration);
  if (!before || !after) return;
  regular.splice(index, 0, wide);
  if (ending) { regular.push(ending); after.push(total); }
  return { groups: regular, ends: [...before, cue + duration, ...after] };
}

export function planRecap(shots: Shot[], tall: boolean, total: number, grid?: BeatGrid): RecapScene[] {
  if (!shots.length || total <= 0) throw new Error('Choose photos and a playable song first.');
  const reveal = shots.length >= 16 && total >= 20;
  const intro = !reveal ? 0 : grid ? grid.offset + grid.period * (grid.period > 0.58 ? 4 : 8) : 3;
  // Let the closing vocal ring out on one shot when a producer marks a
  // short outro. Ignore markers beyond an intentionally shortened export.
  const last = grid?.accents.at(-1);
  const tail = grid?.release ?? (grid && last !== undefined ? grid.offset + grid.period * last : 0);
  const outro = reveal && total - tail >= 2 && total - tail <= 4;
  const interlude = tall && grid && reveal ? landscapeBreak(shots, grid, intro, outro ? tail : total, total) : undefined;
  const groups = interlude?.groups ?? groupShots(shots, tall, reveal);
  const weights = groups.map(indices => indices.length > 1 ? indices.length * 1.12 : shotWeight(shots[indices[0]], total));
  const timed = interlude?.ends ?? (grid && (outro
    ? timedEnds(weights.slice(0, -1), tail, grid, intro)?.concat(total)
    : timedEnds(weights, total, grid, intro)));
  const fallback = timed ? [] : filmTimeline(shots.length, total, 0, shots.map(s => s.asset.kind === 'video'));
  let cursor = 0, start = 0, previous = 0, change = -3;
  const ends = timed ?? groups.map(group => fallback[(cursor += group.length) - 1].end);
  const vocalCuts = new Set(grid?.phrases?.flat());
  const stresses = new Set(grid?.stresses);
  let effectIndex = 0;
  return groups.map((indices, i) => {
    const end = ends[i];
    const onset = grid ? (start - grid.offset) / grid.period : i;
    const accent = grid?.accents.includes(Math.round(onset)) && Math.abs(onset - Math.round(onset)) < 0.01;
    const barBeat = onset - (grid?.lift ?? 0);
    const span = Math.min(previous, end - start);
    let effect: Effect = 'cut';
    if (i && vocalCuts.has(start)) {
      // Let the consonant lead into a clean picture change on the vowel.
      change = i;
    } else if (i && grid?.lift && Math.abs(barBeat) < 0.01) {
      // Let the next scene appear gradually, reaching half opacity on the lift.
      effect = 'dissolve';
      change = i;
    } else if (i && span >= 0.38 && (accent || (i - change >= 3 && (indices.length > 1 || Math.abs(barBeat - Math.round(barBeat / 4) * 4) < 0.001)))) {
      effect = indices.length > 1 ? 'split' : (['whip', 'zoom', 'split', 'whip', 'zoom'] as const)[effectIndex++ % 5];
      if (i === groups.length - 1) effect = 'zoom';
      change = i;
    }
    let transition = effect === 'dissolve' ? Math.min(span * 0.8, (grid?.period ?? 0.5) * 1.5, 0.75)
      : effect === 'cut' ? 0 : Math.min(span * 0.40, (grid?.period ?? 0.5) * 0.55, 0.29);
    if (stresses.has(start)) transition = Math.min(transition, 0.16);
    const scene = { indices, start, end, effect, transition, intro: !i ? Math.min(intro, end * 0.94) : 0 };
    previous = end - start;
    start = end;
    return scene;
  });
}
