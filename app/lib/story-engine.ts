import type {
  LocalAssetManifest,
  StoryBeat,
  StoryChapter,
  StoryProject,
} from "./types";
import { cosine, hashDistance, similarImages, VISUAL_VERSION } from './visual-model';
export const SELECTION_VERSION = 10;

const ACCENTS = ["#80563d", "#65704d", "#9b8a6f", "#6e7566"];
const QUARTER_COPY = [
  { title: "January – March", kicker: "" },
  { title: "April – June", kicker: "" },
  { title: "July – September", kicker: "" },
  { title: "October – December", kicker: "" },
];

export function createStoryProject(
  assets: LocalAssetManifest[],
  year: number,
  timezone: string,
  seconds = 60,
  previous?: StoryProject | null,
): StoryProject {
  // Aim for one still per second with extra room for clips. This is a
  // ceiling only. When the pool runs out, hold the best moments longer.
  const long = seconds > 90;
  const limit = long ? Math.round(seconds * 0.82) : Math.round(seconds * 1.7);
  const edited = new Set(previous?.beats.filter(b => b.locked || b.caption || b.trimStartMs).map(b => b.assetId));
  const pool = edited.size ? assets.map(a => edited.has(a.id) ? { ...a, manual: true } : a) : assets;
  const eligible = selectDiverseAssets(pool, Math.min(180, limit), long);
  const presentQuarters = [...new Set(eligible.map((asset) => asset.quarter))];
  const chapters: StoryChapter[] = presentQuarters.map((quarter) => ({
    id: `chapter-${quarter}`,
    title: QUARTER_COPY[quarter - 1].title,
    kicker: QUARTER_COPY[quarter - 1].kicker,
    quarter,
    accent: ACCENTS[quarter - 1],
  }));

  if (chapters.length === 0) {
    chapters.push({
      id: "chapter-1",
      title: "January – March",
      kicker: "",
      quarter: 1,
      accent: ACCENTS[0],
    });
  }

  const selected = eligible;
  const edits = new Map(previous?.beats.map(beat => [beat.assetId, beat]));
  const beats: StoryBeat[] = selected.map((asset, index) => ({
    id: `beat-${asset.id}`,
    assetId: asset.id,
    chapterId: `chapter-${asset.quarter}`,
    durationMs: asset.kind === "video" ? Math.min(4_800, Math.max(2_600, asset.durationMs || 3_200)) : 2_800,
    trimStartMs: 0,
    caption: "",
    locked: false,
    originalAudio: asset.kind === "video" && index % 4 === 0,
    cropLandscape: { x: 50, y: 50, zoom: 100 },
    cropPortrait: { x: 50, y: 50, zoom: asset.width > asset.height ? 135 : 105 },
    ...edits.get(asset.id),
    // Keep edits while updating chronological order after a new selection.
    order: index,
  }));

  const now = new Date().toISOString();
  return {
    id: previous?.id ?? crypto.randomUUID(),
    year,
    timezone,
    title: `${year}`,
    theme: "",
    musicTrackId: "warm-static",
    faceGroupingEnabled: false,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    revision: (previous?.revision ?? 0) + 1,
    chapters,
    beats,
    importReport: previous?.importReport,
    selectionVersion: SELECTION_VERSION,
  };
}

// Apply uncertain metadata checks only to automatic picks. A shared photo
// without EXIF stays reviewable, as do the images Google sent instead of clips.
const phoneScreens = new Set(['640x1136', '750x1334', '828x1792', '1125x2436', '1170x2532',
  '1179x2556', '1206x2622', '1242x2208', '1242x2688', '1284x2778', '1290x2796', '1320x2868',
  '1080x2340', '1080x2400', '1440x3120', '1440x3200']);
export function likelyScreenCapture(asset: LocalAssetManifest) {
  if (/screen[ _-]?(shot|record|capture|grab|cap\b)|snipping[ _-]?tool/i.test(asset.name)) return true;
  const short = Math.min(asset.width, asset.height), long = Math.max(asset.width, asset.height);
  // A phone-shaped PNG can keep an IMG name and device model even
  // after the picker converts it to a small JPEG rendition.
  if (asset.kind === 'image' && /\.png$/i.test(asset.name) && short >= 128 &&
    long / short >= 2.14 && long / short <= 2.24) return true;
  if (asset.camera) return false;
  if (asset.kind === 'image' && /^IMG_\d+\.png$/i.test(asset.name)) return true;
  if (phoneScreens.has(`${short}x${long}`)) return true;
  if (asset.kind !== 'image') return false;
  // Google may serve a resized JPEG while retaining the original filename.
  if (short >= 600 && long / short >= 2.14 && long / short <= 2.24) return true;
  return /\.png$/i.test(asset.name) && short >= 720 &&
    (Math.abs(long / short - 16 / 9) < 0.002 || Math.abs(long / short - 1.6) < 0.002);
}

function priority(asset: LocalAssetManifest) {
  return (asset.visual?.score ?? 0) + (asset.kind === 'video' ? 12 : 0);
}

function verified(asset: LocalAssetManifest) {
  const v = asset.visual;
  return !asset.excluded && !asset.videoStill && !likelyScreenCapture(asset)
    && v?.version === VISUAL_VERSION && !v.provisional && !v.duplicateOf;
}

// Only let an ambiguous candidate in if it resembles an independently
// strong shot from the same outing. Supporting shots cannot seed new ones.
function supportingMoment(asset: LocalAssetManifest, anchors: { time: number; visual: NonNullable<LocalAssetManifest['visual']> }[]) {
  const v = asset.visual!;
  if (v.reason !== 'unclear' || v.embedding.length !== 512 || !v.embedding.some(Boolean)) return false;
  if (v.supporting === 'standalone') return true;
  if (v.supporting !== 'event') return false;
  const when = Date.parse(asset.captureTime);
  return anchors.some(anchor => {
    if (!(Math.abs(anchor.time - when) <= 45 * 60000)) return false;
    const other = anchor.visual;
    return cosine(other.embedding, v.embedding) >= (other.label === v.label ? 0.61 : 0.71);
  });
}

export function selectDiverseAssets(assets: LocalAssetManifest[], limit: number, long = false) {
  const anchors = long ? assets.filter(a => verified(a) && a.visual!.eligible)
    .map(a => ({time: Date.parse(a.captureTime), visual: a.visual!})) : [];
  const candidates = assets.filter(asset => !asset.excluded && (asset.manual ||
    (verified(asset) && (asset.visual!.eligible || (long && supportingMoment(asset, anchors))))))
    .sort((a, b) => Number(!!b.manual) - Number(!!a.manual) || Number(!!b.visual?.eligible) - Number(!!a.visual?.eligible)
      || priority(b) - priority(a) || a.captureTime.localeCompare(b.captureTime));
  const unique: LocalAssetManifest[] = [];
  // Compare close neighbors by time and index potential copies across the year.
  const fingerprints = new Set<string>();
  // Re-saved copies may have a new date and slightly different pixels.
  // At most seven changed bits leave at least one byte unchanged.
  const bands = new Map<string, NonNullable<LocalAssetManifest['visual']>[]>();
  const windowMs = 48 * 60 * 60 * 1000;
  const groups = new Map<number, { visual: NonNullable<LocalAssetManifest['visual']>; time: number }[]>();
  const provisional: NonNullable<LocalAssetManifest['visual']>[] = [];
  for (const asset of candidates) {
    const visual = asset.visual;
    if (!visual) { unique.push(asset); continue; }
    const time = Date.parse(asset.captureTime);
    const bucket = Math.floor(time / windowMs);
    const hash = visual.perceptualHash;
    const keys = hash.length === 16 && visual.embedding.length === 512
      ? Array.from({length:8}, (_,i) => i + hash.slice(2*i,2*i+2)) : [];
    if (!asset.manual) {
      if (keys.some(key => bands.get(key)?.some(other =>
        hashDistance(hash, other.perceptualHash) <= 7 && cosine(visual.embedding, other.embedding) >= 0.955))) continue;
      if (visual.fingerprint && fingerprints.has(visual.fingerprint)) continue;
      if (provisional.some(other => similarImages(visual, other, Infinity))) continue;
      let similarViews = 0;
      const matches = (key: number) => groups.get(key)?.some(other => {
        const apart = Math.abs(time - other.time);
        // Limit runs of visually related frames from a single outing
        // even if the camera moved too far for a pixel-level match.
        if (long && apart < 6 * 3600_000 && visual.label === other.visual.label &&
            visual.embedding.length === 512) {
          const likeness = cosine(visual.embedding, other.visual.embedding);
          // Repeated plays at the same game share the venue but people
          // move more than in a posed group shot.
          const threshold = visual.label === 'Games & activities' ? 0.70 : 0.80;
          if (likeness >= threshold) similarViews++;
          if (similarViews >= 2) return true;
          if (apart < 2 * 3600_000 && likeness > 0.91 &&
              hashDistance(hash, other.visual.perceptualHash) <= 22) return true;
        }
        return similarImages(visual, other.visual, apart);
      });
      if (matches(bucket) || matches(bucket - 1) || matches(bucket + 1)) continue;
    }
    unique.push(asset);
    for (const key of keys) {
      if (!bands.has(key)) bands.set(key, []);
      bands.get(key)!.push(visual);
    }
    if (visual.fingerprint) fingerprints.add(visual.fingerprint);
    if (visual.provisional) provisional.push(visual);
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket)!.push({ visual, time });
  }
  const picked = unique.filter(asset => asset.manual);
  const remaining = unique.filter(asset => !asset.manual);
  // Match the review calendar even for evening photos recorded in UTC the next day.
  const calendar = new Map(unique.map(asset => {
    const date = new Date(asset.captureTime);
    return [asset, { month: date.getMonth(), day: date.toDateString() }];
  }));
  const months = new Map<number, number>(), days = new Map<string, number>(), categories = new Map<string, number>();
  const count = (asset: LocalAssetManifest, delta = 1) => {
    const { month, day } = calendar.get(asset)!;
    const category = asset.visual?.label ?? '';
    months.set(month, (months.get(month) ?? 0) + delta);
    days.set(day, (days.get(day) ?? 0) + delta);
    categories.set(category, (categories.get(category) ?? 0) + delta);
  };
  for (const asset of picked) count(asset);
  // Give every month with a verified, distinct highlight a place before
  // filling extra slots. Never relax the filters to fill an empty month.
  const uncovered = new Set(remaining.filter(a => a.visual?.eligible).map(a => calendar.get(a)!.month));
  for (const asset of picked) if (!likelyScreenCapture(asset)) uncovered.delete(calendar.get(asset)!.month);
  while (picked.length < limit && remaining.length) {
    const score = (asset: LocalAssetManifest) => {
      const { month, day } = calendar.get(asset)!;
      if (uncovered.size && (!uncovered.has(month) || !asset.visual?.eligible)) return -Infinity;
      const monthCount = months.get(month) ?? 0;
      const dayCount = days.get(day) ?? 0;
      const categoryCount = categories.get(asset.visual?.label ?? '') ?? 0;
      const supporting = long && !asset.visual?.eligible ? 18 + 5 * dayCount : 0;
      const movement = long && asset.kind === 'video' && asset.durationMs >= 3000 ? 5 : 0;
      return priority(asset) + movement - supporting + 24 / (1 + monthCount) + 18 / (1 + dayCount) + 6 / (1 + categoryCount);
    };
    let best = 0, bestScore = score(remaining[0]);
    for (let i = 1; i < remaining.length; i++) {
      const candidate = score(remaining[i]);
      if (candidate > bestScore) { best = i; bestScore = candidate; }
    }
    picked.push(...remaining.splice(best, 1));
    uncovered.delete(calendar.get(picked[picked.length - 1])!.month);
    count(picked[picked.length - 1]);
  }
  // Break close ties in favor of a landscape strip. Only swap comparable
  // stills in the same month, preserving clips, manual picks and coverage.
  const wide = (asset: LocalAssetManifest) => asset.kind === 'image' && asset.width > asset.height;
  let needed = Math.min(4, Math.floor(limit / 6)) - picked.filter(wide).length;
  for (const photo of remaining) {
    if (needed <= 0) break;
    if (!wide(photo) || photo.height <= 0 || photo.width < photo.height * 1.25) continue;
    const { month, day } = calendar.get(photo)!;
    const label = photo.visual!.label;
    let replace = -1;
    for (let i = 0; i < picked.length; i++) {
      const item = picked[i];
      if (item.manual || item.kind !== 'image' || wide(item) || calendar.get(item)!.month !== month) continue;
      if (priority(item) > priority(photo) + 4) continue;
      const oldDay = calendar.get(item)!.day, oldLabel = item.visual!.label;
      if (day !== oldDay && days.get(day) && days.get(oldDay) === 1) continue;
      if (label !== oldLabel && categories.get(label) && categories.get(oldLabel) === 1) continue;
      if (replace < 0 || priority(item) < priority(picked[replace])) replace = i;
    }
    if (replace >= 0) {
      count(picked[replace], -1);
      picked[replace] = photo;
      count(photo);
      needed--;
    }
  }
  return picked.sort((a, b) => a.captureTime.localeCompare(b.captureTime));
}

export function storyDuration(beats: StoryBeat[]) {
  return beats.reduce((total, beat) => total + beat.durationMs, 0);
}

