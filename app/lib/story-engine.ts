import type {
  LocalAssetManifest,
  StoryBeat,
  StoryChapter,
  StoryProject,
} from "./types";
import { cosine, hashDistance, similarImages, VISUAL_VERSION } from './visual-model';
export const SELECTION_VERSION = 6;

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
  // Short montages cut rapidly. For a whole song, budget about two seconds
  // per pick before redistributing time from stills to moving clips.
  const long = seconds > 90;
  const limit = long ? Math.max(80, Math.round(seconds / 1.95)) : Math.round(seconds * 1.7);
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

// A longer story can include supporting angles from an outing. Only consider
// close calls against the neutral label, never a rejected subject or a burst.
function supportingMoment(asset: LocalAssetManifest) {
  const v = asset.visual;
  return v?.reason === 'unclear' && !v.duplicateOf && v.embedding.length === 512 &&
    v.score >= 54 && v.margin >= (asset.kind === 'video' ? -0.012 : -0.006);
}

export function selectDiverseAssets(assets: LocalAssetManifest[], limit: number, long = false) {
  const candidates = assets.filter(asset => !asset.excluded && (asset.manual ||
    (asset.visual?.version === VISUAL_VERSION && (asset.visual.eligible || (long && supportingMoment(asset))) && !asset.visual.provisional
      && !asset.videoStill && !likelyScreenCapture(asset))))
    .sort((a, b) => Number(!!b.manual) - Number(!!a.manual) || Number(!!b.visual?.eligible) - Number(!!a.visual?.eligible)
      || priority(b) - priority(a) || a.captureTime.localeCompare(b.captureTime));
  const unique: LocalAssetManifest[] = [];
  // Exact copies can occur months apart. Only compare 512-value vectors
  // inside the 48-hour window used by similarImages. A manually included
  // provisional assessment may still match a hash anywhere in the year.
  const fingerprints = new Set<string>();
  const windowMs = 48 * 60 * 60 * 1000;
  const groups = new Map<number, { visual: NonNullable<LocalAssetManifest['visual']>; time: number }[]>();
  const provisional: NonNullable<LocalAssetManifest['visual']>[] = [];
  for (const asset of candidates) {
    const visual = asset.visual;
    if (!visual) { unique.push(asset); continue; }
    const time = Date.parse(asset.captureTime);
    const bucket = Math.floor(time / windowMs);
    if (!asset.manual) {
      if (visual.fingerprint && fingerprints.has(visual.fingerprint)) continue;
      if (provisional.some(other => similarImages(visual, other, Infinity))) continue;
      const matches = (key: number) => groups.get(key)?.some(other => {
        const apart = Math.abs(time - other.time);
        if (!similarImages(visual, other.visual, apart)) return false;
        // Keep distinct footage from the same event if both the composition
        // and the capture time changed. Still suppress repeated poses.
        if (long && apart > 45000 && (asset.kind === 'video' || apart > 120000)
          && hashDistance(visual.perceptualHash, other.visual.perceptualHash) > 21
          && cosine(visual.embedding, other.visual.embedding) < 0.93) return false;
        return true;
      });
      if (matches(bucket) || matches(bucket - 1) || matches(bucket + 1)) continue;
    }
    unique.push(asset);
    if (visual.fingerprint) fingerprints.add(visual.fingerprint);
    if (visual.provisional) provisional.push(visual);
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket)!.push({ visual, time });
  }
  const picked = unique.filter(asset => asset.manual);
  const remaining = unique.filter(asset => !asset.manual);
  const months = new Map<string, number>(), days = new Map<string, number>(), categories = new Map<string, number>();
  const count = (asset: LocalAssetManifest, delta = 1) => {
    for (const [map, key] of [[months, asset.captureTime.slice(0, 7)], [days, asset.captureTime.slice(0, 10)], [categories, asset.visual?.label ?? '']] as const) map.set(key, (map.get(key) ?? 0) + delta);
  };
  for (const asset of picked) count(asset);
  while (picked.length < limit && remaining.length) {
    const score = (asset: LocalAssetManifest) => {
      const month = asset.captureTime.slice(0, 7), day = asset.captureTime.slice(0, 10);
      const monthCount = months.get(month) ?? 0;
      const dayCount = days.get(day) ?? 0;
      const categoryCount = categories.get(asset.visual?.label ?? '') ?? 0;
      const supporting = long && !asset.visual?.eligible ? 24 : 0;
      const movement = long && asset.kind === 'video' && asset.durationMs >= 3000 ? 5 : 0;
      return priority(asset) + movement - supporting + 24 / (1 + monthCount) + 18 / (1 + dayCount) + 6 / (1 + categoryCount);
    };
    let best = 0, bestScore = score(remaining[0]);
    for (let i = 1; i < remaining.length; i++) {
      const candidate = score(remaining[i]);
      if (candidate > bestScore) { best = i; bestScore = candidate; }
    }
    picked.push(...remaining.splice(best, 1));
    count(picked[picked.length - 1]);
  }
  // Break close ties in favor of a landscape strip. Only swap comparable
  // stills in the same month, preserving clips, manual picks and coverage.
  const wide = (asset: LocalAssetManifest) => asset.kind === 'image' && asset.width > asset.height;
  let needed = Math.min(4, Math.floor(limit / 6)) - picked.filter(wide).length;
  for (const photo of remaining) {
    if (needed <= 0) break;
    if (!wide(photo) || photo.height <= 0 || photo.width < photo.height * 1.25) continue;
    const month = photo.captureTime.slice(0, 7), day = photo.captureTime.slice(0, 10);
    const label = photo.visual!.label;
    let replace = -1;
    for (let i = 0; i < picked.length; i++) {
      const item = picked[i];
      if (item.manual || item.kind !== 'image' || wide(item) || !item.captureTime.startsWith(month)) continue;
      if (priority(item) > priority(photo) + 4) continue;
      const oldDay = item.captureTime.slice(0, 10), oldLabel = item.visual!.label;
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

