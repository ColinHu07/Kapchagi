import type { LocalAssetManifest } from './types';
import { canRescore, checkLayout, FEATURE_VERSION, frameLayout, hashDistance, LAYOUT_VERSION, loadVisualBank, rescoreAssessment, usableFrame, VISUAL_VERSION, type VisualAssessment, type VisualBank } from './visual-model';
import { likelyScreenCapture } from './story-engine';
import VisualWorker from '../workers/visual.worker?worker';
import { captureSample, clipPositions, frameFingerprint, openAssetMedia, savePoster } from './media-store';

type Progress = (message: string) => void;
// Keep a single connection per scan. Do not open and close IndexedDB twice
// per frame. Failure to cache never invalidates an otherwise good result.
async function openCache(): Promise<IDBDatabase | undefined> {
  if (!globalThis.indexedDB) return;
  return new Promise<IDBDatabase | undefined>(resolve => {
    const open = indexedDB.open('kapchagi-visual-v1', 1);
    let expired = false;
    const fail = () => { expired = true; clearTimeout(timer); resolve(undefined); };
    const timer = setTimeout(fail, 2000);
    open.onupgradeneeded = () => open.result.createObjectStore('features');
    open.onerror = open.onblocked = fail;
    open.onsuccess = () => {
      clearTimeout(timer);
      if (expired) { open.result.close(); return; }
      open.result.onversionchange = () => open.result.close();
      resolve(open.result);
    };
  }).catch(() => undefined);
}

async function cache(db: IDBDatabase | undefined, key: string, value?: VisualAssessment): Promise<VisualAssessment | undefined> {
  if (!db) return;
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(undefined), 2000);
    const finish = (result?: VisualAssessment) => { clearTimeout(timer); resolve(result); };
    try {
      const transaction = db.transaction('features', value ? 'readwrite' : 'readonly');
      const store = transaction.objectStore('features');
      const request = value ? store.put(value, key) : store.get(key);
      transaction.oncomplete = () => finish(value ?? request.result);
      transaction.onerror = transaction.onabort = () => finish();
    } catch { finish(); }
  });
}

function waitMedia(target: HTMLImageElement | HTMLVideoElement, event: string, signal: AbortSignal, start: () => void) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => { clearTimeout(timeout); target.removeEventListener(event, done); target.removeEventListener('error', fail); signal.removeEventListener('abort', abort); };
    const done = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error('This photo or clip could not be opened.')); };
    const abort = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
    const timeout = setTimeout(fail, 20000);
    target.addEventListener(event, done, { once: true }); target.addEventListener('error', fail, { once: true }); signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort(); else start();
  });
}

async function captureFrames(asset: LocalAssetManifest, signal: AbortSignal, positions: readonly number[] = clipPositions) {
  const canvas = document.createElement('canvas');
  if (asset.kind === 'image') {
    // Explicitly close decoded pixels instead of leaving hundreds of images in
    // the browser's decoded-image cache as the worker walks the library.
    if (asset.previewIsImage && asset.previewUrl) {
      try {
        const blob = await (await fetch(asset.previewUrl, { signal })).blob();
        const bitmap = await createImageBitmap(blob);
        try { return [captureSample(canvas, bitmap, bitmap.width, bitmap.height)]; }
        finally { bitmap.close(); canvas.width = canvas.height = 0; }
      } catch { signal.throwIfAborted(); }
    }
    const image = new Image();
    try { await waitMedia(image, 'load', signal, () => { image.src = asset.previewUrl!; }); return [captureSample(canvas, image, image.naturalWidth, image.naturalHeight)]; }
    finally { image.removeAttribute('src'); canvas.width = canvas.height = 0; }
  }
  const video = document.createElement('video'); video.muted = true; video.playsInline = true; video.preload = 'auto';
  try {
    await waitMedia(video, 'loadeddata', signal, () => { video.src = asset.previewUrl!; });
    const samples = [];
    for (const fraction of positions) {
      const time = Number.isFinite(video.duration) ? video.duration * fraction : 0;
      if (Math.abs(time - video.currentTime) > 0.01) await waitMedia(video, 'seeked', signal, () => { video.currentTime = time; });
      samples.push(captureSample(canvas, video, video.videoWidth, video.videoHeight));
    }
    return samples;
  } finally { video.pause(); video.removeAttribute('src'); video.load(); canvas.width = canvas.height = 0; }
}

async function identify(frame: ImageData) {
  const fingerprint = await frameFingerprint(frame);
  const source = document.createElement('canvas'); source.width = frame.width; source.height = frame.height;
  source.getContext('2d')!.putImageData(frame, 0, 0);
  const small = document.createElement('canvas'); small.width = 9; small.height = 8;
  const ctx = small.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(source, 0, 0, 9, 8);
  const pixels = ctx.getImageData(0, 0, 9, 8).data;
  source.width = source.height = small.width = small.height = 0;
  const gray = (i: number) => pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;
  let bits = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += gray((y * 9 + x) * 4) > gray((y * 9 + x + 1) * 4) ? '1' : '0';
  const perceptualHash = bits.match(/.{4}/g)!.map(n => parseInt(n, 2).toString(16)).join('');
  return { fingerprint, perceptualHash };
}

function compact(visual: VisualAssessment): VisualAssessment {
  if (visual.version !== VISUAL_VERSION || !Array.isArray(visual.embedding) || visual.embedding.length !== 512) return visual;
  if (!visual.embedding.every(n => Number.isInteger(n) && Math.abs(n) <= 127)) return visual;
  return { ...visual, embedding: Int8Array.from(visual.embedding) };
}

// Visit all months even if a large scan gets paused. Capture neighbors stay
// adjacent within each month so bursts can share one representative.
function scanOrder(assets: LocalAssetManifest[]) {
  const months = new Map<string, LocalAssetManifest[]>();
  for (const asset of assets) {
    const month = asset.captureTime.slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month)!.push(asset);
  }
  const groups = [...months.values()];
  for (const group of groups) group.sort((a, b) => a.captureTime.localeCompare(b.captureTime));
  const ordered: LocalAssetManifest[] = [];
  for (let i = 0; ordered.length < assets.length; i++) {
    for (const group of groups) if (i < group.length) ordered.push(group[i]);
  }
  return ordered;
}

function rejected(reason: VisualAssessment['reason'], label: string): VisualAssessment {
  return { version: VISUAL_VERSION, eligible: false, score: 0, reason, label, margin: 0, fingerprint: '', perceptualHash: '', embedding: [] };
}

// Never propagate a subject label from one picture to another. A near-identical
// burst neighbor can be skipped only after a good still has already qualified.
function burstNeighbor(previous: LocalAssetManifest | undefined, asset: LocalAssetManifest, hash: string, palette: number[]) {
  const visual = previous?.visual;
  if (!previous || !visual?.palette || asset.kind !== 'image' || asset.manual || asset.excluded) return false;
  const apart = Math.abs(Date.parse(previous.captureTime) - Date.parse(asset.captureTime));
  if (!Number.isFinite(apart) || apart > 20_000) return false;
  if (hashDistance(visual.perceptualHash, hash) > 6) return false;
  let difference = 0;
  for (let i = 0; i < palette.length; i++) difference += Math.abs(visual.palette[i] - palette[i]);
  return difference / palette.length <= 8;
}

// Bound sustained work as well as peak memory. On large, cold libraries give
// the machine time proportional to a single inference before running another.
export function inferenceRestMs(elapsed: number, count: number) {
  return count < 100 ? 75 : Math.max(75, Math.min(600, Math.ceil(elapsed * 0.75)));
}

async function rest(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  await new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
  signal.throwIfAborted();
}

export async function refreshSavedVisuals(assets: LocalAssetManifest[]) {
  const bank = assets.some(asset => canRescore(asset.visual?.version)) ? await loadVisualBank() : undefined;
  const refreshed: LocalAssetManifest[] = [];
  const { signal } = new AbortController();
  for (const asset of assets) {
    let visual = bank && asset.visual ? rescoreAssessment(asset.visual, bank) : asset.visual;
    // Read one small saved poster at a time, including for movies. Do not
    // reopen the original videos or rerun the model to update a draft.
    if ((visual?.eligible || visual?.supporting) && visual.layoutVersion !== LAYOUT_VERSION && asset.previewIsImage && asset.previewUrl) {
      try {
        const [poster] = await captureFrames({ ...asset, kind: 'image' }, signal);
        visual = checkLayout(visual, frameLayout(poster));
      } catch { /* Retain the semantic assessment if the poster is missing. */ }
    }
    refreshed.push({ ...asset, visual: visual && compact(visual) });
    if (refreshed.length % 48 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return refreshed;
}

export function needsClipReview(asset: LocalAssetManifest) {
  const v = asset.visual;
  return asset.kind === 'video' && !asset.excluded && !asset.manual && !asset.videoStill
    && !likelyScreenCapture(asset) && !!(asset.mediaKey || (!asset.previewIsImage && asset.previewUrl))
    && (!asset.durationMs || asset.durationMs >= 1800)
    && v?.version === VISUAL_VERSION && !v.eligible && !v.supporting && !v.duplicateOf
    && !v.provisional && !v.checkedAlternates && !['promo', 'document', 'unavailable'].includes(v.reason);
}

export async function analyzeVisuals(assets: LocalAssetManifest[], signal: AbortSignal, progress: Progress, onAsset: (asset: LocalAssetManifest) => void, revisitClips = false) {
  const scan = () => scanLibrary(assets, signal, progress, onAsset, revisitClips);
  if (!navigator.locks) return scan();
  return navigator.locks.request('kapchagi-visual-analysis', { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('Another tab is already finding highlights.');
    await scan();
  });
}

async function scanLibrary(assets: LocalAssetManifest[], signal: AbortSignal, progress: Progress, onAsset: (asset: LocalAssetManifest) => void, revisitClips = false) {
  let worker: Worker | undefined;
  let bank: VisualBank | undefined;

  const check = () => { if (signal.aborted) throw new DOMException('Cancelled', 'AbortError'); };
  const request = (message: object, timeoutMs: number, transfer: Transferable[] = []) => new Promise<VisualAssessment | undefined>((resolve, reject) => {
    const cleanup = () => { clearTimeout(timeout); signal.removeEventListener('abort', abort); worker!.onmessage = null; worker!.onerror = null; };
    const fail = (error: Error) => { cleanup(); reject(error); };
    const abort = () => fail(new DOMException('Cancelled', 'AbortError'));
    const stalled = () => fail(new Error('AI paused. Your imported photos are saved. Use Find highlights to continue.'));
    let timeout = setTimeout(stalled, timeoutMs);
    worker!.onerror = () => fail(new Error('The photo model could not run in this browser. Try a current Safari or Chrome, or review photos yourself.'));
    worker!.onmessage = ({ data }) => {
      if (data.type === 'progress') { clearTimeout(timeout); timeout = setTimeout(stalled, timeoutMs); progress(`Loading photo model · ${data.value}%`); return; }
      if (data.type === 'error') { fail(new Error(`Photo analysis stopped. ${data.message}`)); return; }
      if (data.type !== 'ready' && data.type !== 'result') return;
      cleanup(); resolve(data.assessment);
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort(); else worker!.postMessage(message, transfer);
  });
  const ordered = scanOrder(revisitClips ? assets.filter(needsClipReview) : assets);
  const representatives = new Map<string, LocalAssetManifest>();
  const ids = new Set(assets.map(a => a.id));
  let db: Promise<IDBDatabase | undefined> | undefined;
  const assess = async (image: ImageData, asset: LocalAssetManifest, status: string, keepPixels = false) => {
    check();
    if (!usableFrame(image.data)) return rejected('unclear', 'Blank or dark frame');
    const layout = frameLayout(image);
    if (layout.lawn) return rejected('ground', 'Empty ground');
    const identity = await identify(image);
    check();
    const previous = representatives.get(asset.captureTime.slice(0, 7));
    if (burstNeighbor(previous, asset, identity.perceptualHash, layout.palette)) {
      return { ...rejected('unclear', 'Similar shot'), ...identity, duplicateOf: previous!.id };
    }
    const key = `${FEATURE_VERSION}:${identity.fingerprint}`;
    db ??= openCache();
    let assessment = await cache(await db, key);
    check();
    if (assessment && canRescore(assessment.version)) {
      bank ??= await loadVisualBank();
      assessment = rescoreAssessment(assessment, bank);
      check();
    }
    if (!assessment || assessment.provisional || assessment.version !== VISUAL_VERSION) {
      if (!worker) {
        progress('Loading photo model · first download about 90 MB');
        worker = new VisualWorker();
        await request({ type: 'init' }, 90000);
        progress(status);
      }
      const pixels = keepPixels ? image.data.slice().buffer : image.data.buffer;
      const started = performance.now();
      assessment = (await request({ type: 'image', pixels, width: image.width, height: image.height, ...identity }, 45000, [pixels]))!;
      const delay = inferenceRestMs(performance.now() - started, assets.length);
      await Promise.all([cache(await db, key, assessment), rest(delay, signal)]);
    }
    return checkLayout(compact(assessment), layout);
  };

  const score = async (asset: LocalAssetManifest, status: string, revisit = false): Promise<VisualAssessment> => {
    if (asset.videoStill) return rejected('unclear', 'Still frame only');
    if (likelyScreenCapture(asset)) return rejected('document', 'Screen capture');
    // As on iPhone, look at the small saved poster first, even for movies.
    // The preview player and exporter still read the original video.
    let poster: ImageData | undefined;
    if (!revisit && asset.previewIsImage && asset.previewUrl) {
      try { [poster] = await captureFrames({ ...asset, kind: 'image' }, signal); }
      catch { check(); }
    }
    const fraction = asset.visual?.frameFraction ?? 0.5;
    if (poster) {
      if (asset.kind === 'image') return assess(poster, asset, status);
      if (usableFrame(poster.data) && !frameLayout(poster).lawn) {
        return { ...await assess(poster, asset, status), frameFraction: fraction };
      }
    }

    // A blank or ground-only midpoint shouldn't hide a good clip. Only open
    // these originals, and use at most one inference on a usable alternate.
    const positions = revisit ? [0.2, 0.8].filter(f => f !== fraction)
      : clipPositions.filter(f => !poster || f !== fraction);
    let images: ImageData[];
    try {
      const media = await openAssetMedia(asset);
      try { images = await captureFrames({ ...asset, previewUrl: media.url, previewIsImage: false }, signal, positions); }
      finally { media.release(); }
    } catch { check(); return rejected('unavailable', 'Could not open'); }
    if (asset.kind === 'image') return assess(images[0], asset, status);
    // One movie is open at a time. A deeper pass only replaces a
    // rejected poster with a frame that qualifies on its own.
    let index = -1;
    let visual: VisualAssessment | undefined;
    for (let i = 0; i < images.length; i++) {
      if (!usableFrame(images[i].data) || frameLayout(images[i]).lawn) continue;
      const result = await assess(images[i], asset, status, true);
      if (!revisit || result.eligible) { index = i; visual = result; break; }
    }
    if (!visual) return revisit ? asset.visual! : rejected('unclear', 'No clear frame');
    const image = images[index];
    if (asset.mediaKey && visual.eligible) {
      const canvas = document.createElement('canvas');
      try {
        canvas.width = image.width; canvas.height = image.height;
        canvas.getContext('2d')!.putImageData(image, 0, 0);
        const thumbnail = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
        check();
        if (thumbnail) {
          await savePoster(asset.mediaKey, thumbnail);
          asset.previewUrl = URL.createObjectURL(thumbnail);
          asset.previewIsImage = true;
        }
      } catch {
        // A poster is only a convenience. Preserve the selected time and
        // original clip if the browser has no room for an updated thumbnail.
        check();
      } finally { canvas.width = canvas.height = 0; }
    }
    return { ...visual, frameFraction: positions[index] };
  };

  try {
    for (let index = 0; index < ordered.length; index++) {
      check();
      const asset = { ...ordered[index] };
      const visual = asset.visual;
      if (revisitClips) {
        const status = `Checking other frames · ${index + 1} of ${ordered.length} clips`;
        progress(status);
        const alternate = await score(asset, status, true);
        check();
        if (alternate.reason !== 'unavailable') {
          asset.visual = { ...alternate, checkedAlternates: true };
          onAsset(asset);
        }
        continue;
      }
      if (!visual || visual.version !== VISUAL_VERSION || visual.provisional || visual.reason === 'unavailable'
        || (visual.duplicateOf && !ids.has(visual.duplicateOf))) {
        const status = `Looking through your photos · ${index + 1} of ${ordered.length}`;
        progress(status);
        asset.visual = await score(asset, status);
        onAsset(asset);
      }
      if (!asset.excluded && asset.kind === 'image' && !asset.videoStill && asset.visual?.eligible && !likelyScreenCapture(asset)) {
        representatives.set(asset.captureTime.slice(0, 7), asset);
      }
    }
    check();
  } finally {
    worker?.terminate();
    (await db)?.close();
  }
}
