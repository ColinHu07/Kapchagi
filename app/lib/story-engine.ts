import type {
  LocalAssetManifest,
  StoryBeat,
  StoryChapter,
  StoryProject,
} from "./types";

const ACCENTS = ["#ff6948", "#f7bf4f", "#8dcf9b", "#7ea7ff"];
const QUARTER_COPY = [
  { title: "The year opened", kicker: "new light, new routines" },
  { title: "We went further", kicker: "days that grew longer" },
  { title: "The middle was golden", kicker: "the people, the places" },
  { title: "What stayed with us", kicker: "the moments worth keeping" },
];

const CAPTIONS: Record<string, string[]> = {
  travel: ["we took the long way", "somewhere new", "miles became memories"],
  people: ["the people who showed up", "better together", "our kind of crowd"],
  celebration: ["we had reasons to celebrate", "this deserved confetti", "a very good night"],
  outdoors: ["we followed the light", "outside felt like home", "the wide-open days"],
  food: ["we always found a table", "worth gathering for", "seconds, obviously"],
  video: ["and then it moved", "the part we can still hear", "one more time"],
  everyday: ["the small things stayed", "ordinary, in the best way", "this was the good part"],
};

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
      title: "The year opened",
      kicker: "a place for your memories",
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
    caption: captionFor(asset, index),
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
    title: `${year}, in motion`,
    theme: inferTheme(eligible),
    musicTrackId: "warm-static",
    faceGroupingEnabled: false,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    chapters,
    beats,
  };
}

export function regenerateUnlocked(
  project: StoryProject,
  assets: LocalAssetManifest[],
): StoryProject {
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  return {
    ...project,
    revision: project.revision + 1,
    updatedAt: new Date().toISOString(),
    beats: project.beats.map((beat, index) => {
      if (beat.locked) return beat;
      const asset = assetById.get(beat.assetId);
      return asset
        ? { ...beat, caption: captionFor(asset, index + project.revision) }
        : beat;
    }),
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

function captionFor(asset: LocalAssetManifest, seed: number) {
  const tag = asset.tags.find((candidate) => CAPTIONS[candidate]) ?? "everyday";
  const options = CAPTIONS[tag];
  return options[seed % options.length];
}

function inferTheme(assets: LocalAssetManifest[]) {
  const counts = new Map<string, number>();
  for (const asset of assets) {
    for (const tag of asset.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const winner = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (winner === "travel") return "the long way around";
  if (winner === "people") return "the people who showed up";
  if (winner === "outdoors") return "we followed the light";
  return "the small things stayed";
}

export function storyDuration(beats: StoryBeat[]) {
  return beats.reduce((total, beat) => total + beat.durationMs, 0);
}

