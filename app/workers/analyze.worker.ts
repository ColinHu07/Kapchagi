/// <reference lib="webworker" />

import type { AnalysisDescriptor, LocalAssetManifest } from "../lib/types";

const COLORS = ["#df7f65", "#839d78", "#708ea1", "#d2aa63", "#9a7ba6", "#6f8e87"];

self.onmessage = (event: MessageEvent<{ files: AnalysisDescriptor[]; year: number }>) => {
  const seen = new Map<string, string>();
  const assets: LocalAssetManifest[] = event.data.files.map((file, index) => {
    const date = new Date(file.captureTime);
    const month = Number.isNaN(date.valueOf()) ? index % 12 : date.getMonth();
    const quarter = (Math.floor(month / 3) + 1) as 1 | 2 | 3 | 4;
    const fingerprint = `${file.name.toLowerCase().replace(/[-_ ]?\d+/g, "")}:${file.size}:${file.width}x${file.height}`;
    const duplicateOf = seen.get(fingerprint);
    seen.set(fingerprint, file.id);

    return {
      id: file.id,
      name: file.name,
      source: "local",
      kind: file.mimeType.startsWith("video/") ? "video" : "image",
      mimeType: file.mimeType,
      size: file.size,
      captureTime: file.captureTime,
      width: file.width,
      height: file.height,
      durationMs: file.durationMs,
      color: COLORS[index % COLORS.length],
      tags: tagsFor(file.name, file.mimeType),
      qualityScore: qualityFor(file, duplicateOf),
      eventId: `${event.data.year}-${String(month + 1).padStart(2, "0")}`,
      quarter,
      duplicateOf,
      locationLabel: file.locationLabel,
      camera: file.camera,
    };
  });

  self.postMessage({ assets });
};

function tagsFor(name: string, mimeType: string) {
  const value = name.toLowerCase();
  const tags: string[] = [];
  if (/trip|travel|flight|hotel|beach|road|vacation|paris|tokyo|london/.test(value)) tags.push("travel");
  if (/friend|family|group|party|wedding|birthday|dinner/.test(value)) tags.push("people");
  if (/birthday|wedding|party|concert|graduation/.test(value)) tags.push("celebration");
  if (/hike|mountain|lake|park|garden|sunset|camp/.test(value)) tags.push("outdoors");
  if (/food|dinner|lunch|coffee|cake|restaurant/.test(value)) tags.push("food");
  if (mimeType.startsWith("video/")) tags.push("video");
  if (tags.length === 0) tags.push("everyday");
  return tags;
}

function qualityFor(file: AnalysisDescriptor, duplicateOf?: string) {
  if (duplicateOf) return 0;
  const pixels = file.width * file.height;
  const resolution = Math.min(1, pixels / 8_000_000);
  const orientationBonus = file.width && file.height ? 0.1 : 0;
  const videoBonus = file.mimeType.startsWith("video/") ? 0.08 : 0;
  return Number(Math.min(1, 0.42 + resolution * 0.4 + orientationBonus + videoBonus).toFixed(2));
}

export {};
