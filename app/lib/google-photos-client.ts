import { analyzeMedia } from './analyze-media';
import type { LocalAssetManifest } from './types';
import { emptyImportReport, newestCapture, type ImportReport } from './import-report';
import { runImportQueue, type GoogleImportJob, type GoogleItem } from './google-import-queue';
import { importJob } from './google-import-store';
import { saveMedia, savePoster, storedMedia, makeThumbnail } from './media-store';
import { readMediaResponse } from './google-media-transfer';
import { loadLatestLocalProject } from './local-project-store';
import { VISUAL_VERSION, LAYOUT_VERSION } from './visual-model';
import { flowKey, flowUrl, googleJson, readFlow, type Picker } from './google-picker-flow';
export { googleJson } from './google-picker-flow';

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
  });
}
type ImportOptions = {
  signal: AbortSignal;
  previous?: readonly LocalAssetManifest[];
  progress: (message: string, percent: number) => void;
  remember: (url: string) => string;
  onImport: (asset: LocalAssetManifest | undefined, report: ImportReport, flush: boolean) => Promise<void>;
};
export async function pickGooglePhotos(options: ImportOptions & { flow: string; popup: Window | null; picker: (url: string) => void }) {
  let session: Picker | null = null;
  let savedJob = false, submitted = false;
  const { signal, popup, flow } = options;
  try {
    options.progress('Choose photos in Google Photos', 0);
    options.picker(flowUrl(flow));
    const authDeadline = Date.now() + 10 * 60 * 1000;
    while (!session) {
      signal.throwIfAborted();
      const result = readFlow(localStorage, flow);
      if (result?.state === 'error') throw new Error(result.message);
      if (result?.state === 'ready') { session = result.session; break; }
      if (Date.now() > authDeadline) throw new Error('Google sign-in timed out. Please try again.');
      await pause(1000, signal);
    }
    options.picker(session.pickerUri);
    const deadline = Math.min(Date.now() + (parseFloat(session.pollingConfig?.timeoutIn || '') || 900) * 1000, Date.parse(session.expireTime));
    let ready = false;
    let interval = Math.max(1000, (parseFloat(session.pollingConfig?.pollInterval || '') || 5) * 1000);
    while (!ready) {
      await pause(interval, signal);
      if (Date.now() > deadline) throw new Error('Photo selection timed out. Please choose your photos again.');
      const state = await googleJson<{ mediaItemsSet: boolean; pollingConfig?: { pollInterval?: string } }>(`/api/google-photos/sessions/${session.id}`, { signal });
      ready = state.mediaItemsSet;
      if (state.pollingConfig?.pollInterval) interval = Math.max(1000, parseFloat(state.pollingConfig.pollInterval) * 1000);
    }
    submitted = true;
    options.picker(''); options.progress('Reading your selection', 0);
    const job = await listSelection(session.id, session.expireTime, signal);
    if (!job.items.length) throw new Error(`None of the ${job.report.selected} selected files were supported 2026 photos or videos. Check the dates and try again.`);
    await importJob('write', job); savedJob = true;
    return await downloadSelection(job, options);
  } finally {
    options.picker('');
    localStorage.removeItem(flowKey(flow));
    try { if (!submitted && popup && !popup.closed) popup.close(); } catch { /* Google may isolate the picker window. */ }
    if (session && !savedJob) await fetch(`/api/google-photos/sessions/${session.id}`, { method: 'DELETE', signal: AbortSignal.timeout(10000) }).catch(() => undefined);
  }
}

async function listSelection(sessionId: string, expiresAt: string, signal: AbortSignal): Promise<GoogleImportJob> {
  const report = emptyImportReport('google-photos');
  const items: GoogleItem[] = []; let pageToken = '';
  const seenPages = new Set<string>();
  do {
    const query = pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : '';
    const page = await googleJson<{ items: GoogleItem[]; selected: number; skippedReasons: ImportReport['skipped']; latestSelected?: string; nextPageToken: string }>(`/api/google-photos/sessions/${sessionId}/media${query}`, { signal });
    items.push(...page.items); report.selected += page.selected;
    for (const key of Object.keys(report.skipped) as (keyof ImportReport['skipped'])[]) report.skipped[key] += page.skippedReasons[key];
    report.latestSelected = newestCapture([report.latestSelected, page.latestSelected]);
    pageToken = page.nextPageToken;
    if (pageToken && seenPages.has(pageToken)) throw new Error('Google repeated a results page. Please try the selection again.');
    seenPages.add(pageToken);
  } while (pageToken);
  report.eligible = items.length; report.pending = items.length;
  return { sessionId, expiresAt, items, completed: [], report };
}

async function downloadBlob(url: string, signal: AbortSignal): Promise<Blob> {
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    try {
      const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]), cache: 'no-store' });
      if (!response.ok) {
        if ([401, 403, 404, 410].includes(response.status)) throw new Error('This download link expired. Retry downloads to refresh it.');
        const detail = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(detail?.message || `Google download failed (${response.status}).`);
      }
      return await readMediaResponse(response);
    } catch (error) {
      signal.throwIfAborted();
      if (attempt === 1 || error instanceof Error && /expired|64 MB|could not deliver|could not be downloaded/.test(error.message)) throw error;
      await pause(600 * (attempt + 1), signal);
    }
  }
  throw new Error('Download failed.');
}

// Only trust a visual when both the Google selection and the file already
// saved on this device match the draft that produced it. Never copy edits,
// object URLs or additional items from that draft into a fresh selection.
function priorAnalysis(item: GoogleItem, blob: Blob, previous?: LocalAssetManifest) {
  const video = blob.type.startsWith('video/');
  const visual = previous?.visual;
  const key = `google-${item.id}`;
  if (!previous || previous.id !== key || previous.mediaKey !== key || previous.source !== 'google-photos' ||
      previous.name !== item.name || previous.captureTime !== new Date(item.captureTime).toISOString() ||
      previous.kind !== (video ? 'video' : 'image') || previous.mimeType !== blob.type ||
      previous.size !== blob.size || !blob.size || !!previous.videoStill !== (item.type === 'VIDEO' && !video) ||
      (item.type === 'PHOTO' && video) || previous.width <= 0 || previous.height <= 0 ||
      !visual || visual.version !== VISUAL_VERSION || visual.provisional || visual.reason === 'unavailable' ||
      (visual.eligible && visual.layoutVersion !== LAYOUT_VERSION)) return;
  if (video && (!(previous.durationMs > 0) ||
      (visual.eligible && !(visual.frameFraction !== undefined && visual.frameFraction >= 0 && visual.frameFraction <= 1)))) return;
  return { visual, width: previous.width, height: previous.height, durationMs: previous.durationMs };
}

async function downloadSelection(job: GoogleImportJob, options: ImportOptions) {
  const { signal } = options;
  const previous = options.previous?.length ? options.previous
    : (await loadLatestLocalProject().catch(() => null))?.assets ?? [];
  const known = new Map(previous.filter(asset => asset.source === 'google-photos').map(asset => [asset.id, asset]));
  let buffered = 0, first = true, lastSave = Date.now();
  const report = await runImportQueue(job, {
    signal, concurrency: 2, progress: options.progress,
    checkpoint: async (current, asset) => {
      const flush = signal.aborted || first || current.report.complete || ++buffered >= 24 || Date.now() - lastSave >= 5000;
      first = false;
      await options.onImport(asset, structuredClone(current.report), flush);
      if (flush) { await importJob('write', current); buffered = 0; lastSave = Date.now(); }
    },
    load: async item => {
      const mediaKey = `google-${item.id}`;
      const cached = await storedMedia(mediaKey);
      signal.throwIfAborted();
      async function prepare(fallback: boolean) {
        const blob = (!fallback && cached?.blob) || await downloadBlob(item.contentUrl + (fallback ? '&fallback=1' : ''), signal);
        const video = blob.type.startsWith('video/');
        const reuse = !fallback && cached ? priorAnalysis(item, blob, known.get(mediaKey)) : undefined;
        const preview = reuse && cached ? { ...reuse, thumbnail: cached.thumbnail }
          : !fallback && cached && !video && item.width && item.height
          ? { thumbnail: cached.thumbnail, width: item.width, height: item.height, durationMs: 0 }
          : await makeThumbnail(blob, video ? 'video' : 'image', signal, item);
        signal.throwIfAborted();
        const { thumbnail, width, height, durationMs } = preview;
        if (!cached || fallback) await saveMedia(mediaKey, blob, thumbnail);
        else if (video && !reuse) await savePoster(mediaKey, thumbnail);
        const [asset] = analyzeMedia([{ id: mediaKey, name: item.name, mimeType: blob.type, size: blob.size,
          width, height, durationMs, captureTime: new Date(item.captureTime).toISOString(), camera: item.camera }], 2026);
        return { ...asset, source: 'google-photos' as const, mediaKey, visual: reuse?.visual, videoStill: item.type === 'VIDEO' && !video,
          previewIsImage: true, previewUrl: options.remember(URL.createObjectURL(thumbnail)) };
      }
      try { return await prepare(false); }
      catch (error) {
        signal.throwIfAborted();
        if (error instanceof Error && /website storage|expired|busy|connect again/i.test(error.message)) throw error;
        return prepare(true);
      }
    },
  });
  if (!report.failed.length) {
    await importJob('clear');
    await fetch(`/api/google-photos/sessions/${job.sessionId}`, { method: 'DELETE', signal: AbortSignal.timeout(10000) }).catch(() => undefined);
  }
  return report;
}
export async function resumeGoogleImport(options: ImportOptions) {
  const job = await importJob('read');
  if (!job) throw new Error('No unfinished import on this browser.');
  if (Date.parse(job.expiresAt) <= Date.now()) throw new Error('Google’s selection has expired. Your downloaded photos are saved; choose the missing photos in Google Photos again.');
  // Refresh short-lived media URLs before retrying; retain successes and the original counts.
  const refreshed = await listSelection(job.sessionId, job.expiresAt, options.signal);
  job.items = refreshed.items; job.report.skipped = refreshed.report.skipped; job.report.selected = refreshed.report.selected; job.report.eligible = refreshed.items.length; job.report.latestSelected = refreshed.report.latestSelected;
  return downloadSelection(job, options);
}
