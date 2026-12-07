/// <reference lib="webworker" />
import { analyzeMedia } from "../lib/analyze-media";
import type { AnalysisDescriptor } from "../lib/types";
self.onmessage = (event: MessageEvent<{ files: AnalysisDescriptor[]; year: number }>) => {
  self.postMessage({ assets: analyzeMedia(event.data.files, event.data.year) });
};
