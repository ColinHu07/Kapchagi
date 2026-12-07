import { readMediaDescriptor } from './browser-import';
import { analyzeMedia } from './analyze-media';
import type { LocalAssetManifest } from './types';
import { flowKey, flowUrl, googleJson, readFlow, type Picker } from './google-picker-flow';
export { googleJson } from './google-picker-flow';

type GoogleItem = { id: string; name: string; type: 'PHOTO' | 'VIDEO'; captureTime: string; width: number; height: number; camera: string; contentUrl: string };
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
  });
}
export async function pickGooglePhotos(options: {
  flow: string;
  popup: Window | null;
  signal: AbortSignal;
  progress: (message: string, percent: number) => void;
  picker: (url: string) => void;
  remember: (url: string) => string;
}) {
  let session: Picker | null = null;
  const urls: string[] = [];
  let completed = false;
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
    const items: GoogleItem[] = []; let pageToken = ''; let skipped = 0;
    do {
      const query = pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : '';
      const page = await googleJson<{ items: GoogleItem[]; skipped: number; nextPageToken: string }>(`/api/google-photos/sessions/${session.id}/media${query}`, { signal });
      items.push(...page.items); skipped += page.skipped; pageToken = page.nextPageToken;
    } while (pageToken);
    if (!items.length) throw new Error('No camera photos or videos from 2026 were selected. Screenshots and photos without camera metadata are skipped.');
    const assets: LocalAssetManifest[] = [];
    let failed = 0;
    for (let index = 0; index < items.length; index++) {
      signal.throwIfAborted();
      const item = items[index];
      options.progress(`Importing ${index + 1} of ${items.length}`, Math.round(index / items.length * 100));
      try {
        const response = await fetch(item.contentUrl, { signal, cache: 'no-store' });
        if (!response.ok) throw new Error('Download failed');
        const blob = await response.blob();
        const file = new File([blob], item.name, { type: blob.type || (item.type === 'VIDEO' ? 'video/mp4' : 'image/jpeg'), lastModified: Date.parse(item.captureTime) });
        const url = options.remember(URL.createObjectURL(blob)); urls.push(url);
        const descriptor = await readMediaDescriptor(file, `google-${item.id}`, url);
        if (!descriptor.width || !descriptor.height) { URL.revokeObjectURL(url); failed++; continue; }
        descriptor.captureTime = item.captureTime; descriptor.camera = item.camera;
        const [asset] = analyzeMedia([descriptor], 2026);
        assets.push({ ...asset, source: 'google-photos', previewUrl: url });
      } catch(error) { if (signal.aborted) throw error; failed++; }
    }
    if (!assets.length) throw new Error('The selected files could not be downloaded. Please try a smaller selection or import them from your device.');
    completed = true;
    return { assets, skipped, failed };
  } finally {
    if (!completed) urls.forEach(url => URL.revokeObjectURL(url));
    options.picker('');
    localStorage.removeItem(flowKey(flow));
    try { if (popup && !popup.closed) popup.close(); } catch { /* Google may isolate the picker window. */ }
    if (session) await fetch(`/api/google-photos/sessions/${session.id}`, { method: 'DELETE', signal: AbortSignal.timeout(10000) }).catch(() => undefined);
  }
}
