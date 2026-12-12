import type { VisualAssessment } from './visual-model';
import type { ImportReport } from './import-report';
export type AssetKind = "image" | "video";
export type OutputRatio = "landscape" | "portrait";
export type RenderStatus =
  | "queued"
  | "preparing"
  | "rendering"
  | "packaging"
  | "complete"
  | "failed";

export interface LocalAssetManifest {
  id: string;
  name: string;
  source: "local" | "google-photos" | "demo";
  kind: AssetKind;
  mimeType: string;
  size: number;
  captureTime: string;
  width: number;
  height: number;
  durationMs: number;
  previewUrl?: string;
  mediaKey?: string;
  previewIsImage?: boolean;
  videoStill?: boolean;
  color: string;
  tags: string[];
  qualityScore: number;
  eventId: string;
  quarter: 1 | 2 | 3 | 4;
  duplicateOf?: string;
  locationLabel?: string;
  camera?: string;
  visual?: VisualAssessment;
  manual?: boolean;
  excluded?: boolean;
}

export interface CropPoint {
  x: number;
  y: number;
  zoom: number;
}

export interface StoryBeat {
  id: string;
  assetId: string;
  chapterId: string;
  order: number;
  durationMs: number;
  trimStartMs: number;
  caption: string;
  locked: boolean;
  originalAudio: boolean;
  cropLandscape: CropPoint;
  cropPortrait: CropPoint;
}

export interface StoryChapter {
  id: string;
  title: string;
  kicker: string;
  quarter: 1 | 2 | 3 | 4;
  accent: string;
}

export interface StoryProject {
  id: string;
  year: number;
  timezone: string;
  title: string;
  theme: string;
  musicTrackId: string;
  faceGroupingEnabled: boolean;
  createdAt: string;
  updatedAt: string;
  revision: number;
  chapters: StoryChapter[];
  beats: StoryBeat[];
  importReport?: ImportReport;
  selectionVersion?: number;
}

export interface RenderJob {
  id: string;
  projectId: string;
  projectRevision: number;
  outputs: OutputRatio[];
  status: RenderStatus;
  progress: number;
  errorCode?: string;
  expiresAt: string;
}

export interface PersistedLocalProject {
  project: StoryProject;
  assets: Omit<LocalAssetManifest, "previewUrl">[];
  savedAt: string;
}

export interface AnalysisDescriptor {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  captureTime: string;
  width: number;
  height: number;
  durationMs: number;
  locationLabel?: string;
  camera?: string;
}

