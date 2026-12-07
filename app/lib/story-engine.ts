import type {
  LocalAssetManifest,
  StoryBeat,
  StoryChapter,
  StoryProject,
} from "./types";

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
): StoryProject {
  const eligible = assets
    .filter((asset) => !asset.duplicateOf)
    .sort((a, b) => a.captureTime.localeCompare(b.captureTime));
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

  const selected = selectDiverseAssets(eligible, 60);
  const beats: StoryBeat[] = selected.map((asset, index) => ({
    id: `beat-${asset.id}`,
    assetId: asset.id,
    chapterId: `chapter-${asset.quarter}`,
    order: index,
    durationMs: asset.kind === "video" ? Math.min(4_800, Math.max(2_600, asset.durationMs || 3_200)) : 2_800,
    trimStartMs: 0,
    caption: "",
    locked: false,
    originalAudio: asset.kind === "video" && index % 4 === 0,
    cropLandscape: { x: 50, y: 50, zoom: 100 },
    cropPortrait: { x: 50, y: 50, zoom: asset.width > asset.height ? 135 : 105 },
  }));

  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    year,
    timezone,
    title: `${year}`,
    theme: "",
    musicTrackId: "warm-static",
    faceGroupingEnabled: false,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    chapters,
    beats,
  };
}

function selectDiverseAssets(assets: LocalAssetManifest[], limit: number) {
  if (assets.length <= limit) return assets;
  const buckets = new Map<number, LocalAssetManifest[]>();
  for (const asset of assets) {
    const bucket = buckets.get(asset.quarter) ?? [];
    bucket.push(asset);
    buckets.set(asset.quarter, bucket);
  }

  const picked: LocalAssetManifest[] = [];
  const perQuarter = Math.ceil(limit / Math.max(1, buckets.size));
  for (const bucket of buckets.values()) {
    picked.push(
      ...bucket
        .sort((a, b) => b.qualityScore - a.qualityScore)
        .slice(0, perQuarter),
    );
  }
  return picked
    .sort((a, b) => a.captureTime.localeCompare(b.captureTime))
    .slice(0, limit);
}

export function storyDuration(beats: StoryBeat[]) {
  return beats.reduce((total, beat) => total + beat.durationMs, 0);
}

