import { readMediaDescriptor } from './browser-import';
import { analyzeMedia } from './analyze-media';
import type { LocalAssetManifest } from './types';
import { emptyImportReport, newestCapture, type ImportReport } from './import-report';
import { runImportQueue, type GoogleImportJob, type GoogleItem } from './google-import-queue';
import { importJob } from './google-import-store';
import { saveMedia, storedMedia, makeThumbnail } from './media-store';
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
  progress: (message: string, percent: number) => void;
  remember: (url: string) => string;
  onImport: (asset: LocalAssetManifest | undefined, report: ImportReport) => Promise<void>;
};
export async function pickGooglePhotos(options: ImportOptions & { flow: string; popup: Window | null; picker: (url: string) => void }) {
  let session: Picker | null = null;
  let savedJob = false;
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
    options.picker(''); options.progress('Reading your selection', 0);
    const job = await listSelection(session.id, session.expireTime, signal);
    if (!job.items.length) throw new Error(`None of the ${job.report.selected} selected files passed the 2026 date and camera filters. Check your selection and its camera metadata.`);
    await importJob('write', job); savedJob = true;
    return await downloadSelection(job, options);
  } finally {
    options.picker('');
    localStorage.removeItem(flowKey(flow));
    try { if (popup && !popup.closed) popup.close(); } catch { /* Google may isolate the picker window. */ }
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
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted();
    try {
      const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]), cache: 'no-store' });
      if (!response.ok) {
        if ([401, 403, 404, 410].includes(response.status)) throw new Error('This download link expired. Retry downloads to refresh it.');
        throw new Error(`Google download failed (${response.status}).`);
      }
      // Bound each transfer as well as aggregate library memory. Large clips stay in Google Photos.
      const limit = 64 * 1024 * 1024;
      if (Number(response.headers.get('content-length')) > limit) { await response.body?.cancel(); throw new Error('This file exceeds the 64 MB web import limit. Use a shorter clip.'); }
      const reader = response.body!.getReader(); const chunks: Uint8Array<ArrayBuffer>[] = []; let size = 0;
      try {
        while (true) {
          const { value, done } = await reader.read(); if (done) break;
          size += value.byteLength;
          if (size > limit) { await reader.cancel(); throw new Error('This file exceeds the 64 MB web import limit. Use a shorter clip.'); }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      return new Blob(chunks, { type: response.headers.get('content-type') || 'application/octet-stream' });
    } catch (error) {
      signal.throwIfAborted();
      if (attempt === 2 || error instanceof Error && /expired|64 MB/.test(error.message)) throw error;
      await pause(600 * (attempt + 1), signal);
    }
  }
  throw new Error('Download failed.');
}

async function downloadSelection(job: GoogleImportJob, options: ImportOptions) {
  const { signal } = options;
  const report = await runImportQueue(job, {
    signal, progress: options.progress,
    checkpoint: async (current, asset) => { await options.onImport(asset, structuredClone(current.report)); await importJob('write', current); },
    load: async item => {
      const mediaKey = `google-${item.id}`;
      const cached = await storedMedia(mediaKey);
      const blob = cached?.blob ?? await downloadBlob(item.contentUrl, signal);
      const url = URL.createObjectURL(blob);
      try {
        const file = new File([blob], item.name, { type: blob.type, lastModified: Date.parse(item.captureTime) });
        const descriptor = await readMediaDescriptor(file, mediaKey, url);
        signal.throwIfAborted();
        if (!descriptor.width || !descriptor.height) throw new Error('Downloaded, but this photo or video format could not be opened.');
        descriptor.captureTime = new Date(item.captureTime).toISOString(); descriptor.camera = item.camera;
        const thumbnail = cached?.thumbnail ?? await makeThumbnail(url, item.type === 'VIDEO' ? 'video' : 'image', signal);
        if (!cached) await saveMedia(mediaKey, blob, thumbnail);
        const [asset] = analyzeMedia([descriptor], 2026);
        return { ...asset, source: 'google-photos', mediaKey, previewIsImage: true, previewUrl: options.remember(URL.createObjectURL(thumbnail)) };
      } finally { URL.revokeObjectURL(url); }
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
