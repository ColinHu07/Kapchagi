import {
  Capacitor,
  registerPlugin,
  type PluginListenerHandle,
} from "@capacitor/core";
import type {
  LibraryAsset,
  MobileDraft,
  PhotoAccess,
  RecapScene,
} from "./library";
export interface KapchagiNative {
  authorization(): Promise<{ status: PhotoAccess }>;
  requestAuthorization(): Promise<{ status: PhotoAccess }>;
  openSettings(): Promise<void>;
  scan(options: {
    start: string;
    end: string;
    offset: number;
    limit: number;
  }): Promise<{
    assets: LibraryAsset[];
    nextOffset: number | null;
    total: number;
    status: PhotoAccess;
  }>;
  analyze(options: {
    ids: string[];
    completed: number;
    total: number;
  }): Promise<{ assets: LibraryAsset[]; failed: number }>;
  prepare(options: {
    ids: string[];
    avoidIds?: string[];
    deduplicate?: boolean;
    manual?: boolean;
  }): Promise<{
    assets: LibraryAsset[];
    skipped: number;
    failed: number;
    duplicates: number;
  }>;
  pickPhotos(options: { limit: number; excludeIds: string[] }): Promise<{ assets: LibraryAsset[]; skipped: number; failed: number }>;
  places(options: { ids: string[] }): Promise<{ assets: Pick<LibraryAsset,"id" | "place" | "captureDay">[] }>;
  chooseMusic(): Promise<{ path: string; name: string }>;
  render(options: {
    scenes: RecapScene[];
    seconds: number;
    portrait: boolean;
    musicPath?: string;
  }): Promise<{ path: string; duration: number }>;
  cancel(): Promise<void>;
  saveVideo(options: { path: string }): Promise<void>;
  shareVideo(options: { path: string }): Promise<void>;
  saveDraft(options: { draft: MobileDraft }): Promise<void>;
  loadDraft(): Promise<{ draft?: MobileDraft }>;
  addListener(
    name: "progress",
    listener: (value: { message: string; percent: number }) => void,
  ): Promise<PluginListenerHandle>;
}
export const native = registerPlugin<KapchagiNative>("KapchagiPhotos");
export const isNative = Capacitor.isNativePlatform();
export const fileUrl = (path: string) => Capacitor.convertFileSrc(path);
