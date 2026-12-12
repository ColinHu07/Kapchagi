import type { LocalAssetManifest } from './types';
import { canRescore, checkLayout, FEATURE_VERSION, frameLayout, LAYOUT_VERSION, loadVisualBank, rescoreAssessment, usableFrame, VISUAL_VERSION, type VisualAssessment, type VisualBank } from './visual-model';
import VisualWorker from '../workers/visual.worker?worker';
import { captureSample, clipPositions, frameFingerprint, openAssetMedia, storedMedia, saveMedia } from './media-store';

type Progress = (message: string) => void;
// Only local, versioned image features are cached; the model never uploads pixels.
async function cache(action: 'read' | 'write', key: string, value?: VisualAssessment): Promise<VisualAssessment | undefined> {
  if (!globalThis.indexedDB) return;
  return new Promise(resolve => {
    let db: IDBDatabase | undefined;
    const timeout = setTimeout(() => { db?.close(); resolve(undefined); }, 2000);
    const finish = (result?: VisualAssessment) => { clearTimeout(timeout); db?.close(); resolve(result); };
    const open = indexedDB.open('kapchagi-visual-v1', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('features');
    open.onerror = () => finish();
    open.onblocked = () => finish();
    open.onsuccess = () => {
      db = open.result;
      try {
        const transaction = db.transaction('features', action === 'read' ? 'readonly' : 'readwrite');
        const store = transaction.objectStore('features');
        const request = action === 'read' ? store.get(key) : store.put(value, key);
        transaction.oncomplete = () => finish(action === 'read' ? request.result : value);
        transaction.onerror = () => finish();
        transaction.onabort = () => finish();
      } catch { finish(); }
    };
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

async function frames(asset: LocalAssetManifest, signal: AbortSignal) {
  // CLIP consumes 224px images. Analyze the saved thumbnail instead of decoding
  // every full-resolution original a second time while walking a large library.
  if (asset.kind === 'image' && asset.previewIsImage && asset.previewUrl) return captureFrames(asset, signal);
  const media = await openAssetMedia(asset);
  try { return await captureFrames({ ...asset, previewUrl: media.url }, signal); }
  finally { media.release(); }
}
async function captureFrames(asset: LocalAssetManifest, signal: AbortSignal) {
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
    for (const fraction of clipPositions) {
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

export async function refreshSavedVisuals(assets: LocalAssetManifest[]) {
  const bank = assets.some(asset => canRescore(asset.visual?.version)) ? await loadVisualBank() : undefined;
  const refreshed: LocalAssetManifest[] = [];
  const { signal } = new AbortController();
  for (const asset of assets) {
    let visual = bank && asset.visual ? rescoreAssessment(asset.visual, bank) : asset.visual;
    // Read one small saved poster at a time, including for movies. Do not
    // reopen the original videos or rerun the model to update a draft.
    if (visual?.eligible && visual.layoutVersion !== LAYOUT_VERSION && asset.previewIsImage && asset.previewUrl) {
      try {
        const [poster] = await captureFrames({ ...asset, kind: 'image' }, signal);
        visual = checkLayout(visual, frameLayout(poster));
      } catch { /* Retain the semantic assessment if the poster is missing. */ }
    }
    refreshed.push({ ...asset, visual });
    if (refreshed.length % 48 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return refreshed;
}

export async function analyzeVisuals(assets: LocalAssetManifest[], signal: AbortSignal, progress: Progress, onAsset: (asset: LocalAssetManifest) => void) {
  const scan = () => scanLibrary(assets, signal, progress, onAsset);
  if (!navigator.locks) return scan();
  return navigator.locks.request('kapchagi-visual-analysis', { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('Another tab is already finding highlights.');
    await scan();
  });
}

async function scanLibrary(assets: LocalAssetManifest[], signal: AbortSignal, progress: Progress, onAsset: (asset: LocalAssetManifest) => void) {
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
  try {
    for (let index = 0; index < assets.length; index++) {
      check();
      const asset = assets[index];
      if (asset.visual?.version === VISUAL_VERSION && !asset.visual.provisional && asset.visual.reason !== 'unavailable') continue;
      progress(`Looking through your photos · ${index + 1} of ${assets.length}`);
      let images: ImageData[];
      try { images = await frames(asset, signal); }
      catch {
        check();
        onAsset({ ...asset, visual: { version: VISUAL_VERSION, eligible: false, score: 0, reason: 'unavailable', label: 'Could not open', margin: 0, fingerprint: '', perceptualHash: '', embedding: [] } });
        continue;
      }
      const assessments: VisualAssessment[] = [];
      const framesByResult = new Map<VisualAssessment, ImageData>();
      for (const image of images) {
        check();
        const identity = await identify(image);
        check();
        const key = `${FEATURE_VERSION}:${identity.fingerprint}`;
        let assessment = await cache('read', key);
        check();
        const layout = frameLayout(image);
        if (assessment && canRescore(assessment.version)) {
          bank ??= await loadVisualBank();
          assessment = rescoreAssessment(assessment, bank);
          check();
        }
        if (!assessment || assessment.provisional || assessment.version !== VISUAL_VERSION) {
          if (!usableFrame(image.data)) continue;
          if (!worker) {
            progress('Loading photo model · first download about 90 MB');
            worker = new VisualWorker();
            await request({ type: 'init' }, 90000);
          }
          progress(`Looking through your photos · ${index + 1} of ${assets.length}`);
          const pixels = asset.kind === 'video' ? image.data.slice().buffer : image.data.buffer;
          assessment = (await request({ type: 'image', pixels, width: image.width, height: image.height, ...identity }, 45000, [pixels]))!;
          await cache('write', key, assessment);
          // Give low-power devices a break between inferences. The UI can
          // pause without waiting for the rest of the batch.
          await new Promise(resolve => setTimeout(resolve, 75));
        }
        assessment = checkLayout(assessment, layout);
        assessments.push(assessment);
        framesByResult.set(assessment, image);
      }
      if (!assessments.length) {
        onAsset({ ...asset, visual: { version: VISUAL_VERSION, eligible: false, score: 0, reason: 'unclear', label: 'Blank or dark frame', margin: 0, fingerprint: '', perceptualHash: '', embedding: [] } });
        continue;
      }
      // A clip can contain several moments; sample three points and keep its clearest highlight.
      const visual = assessments.sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score)[0];
      let previewUrl = asset.previewUrl;
      if (asset.kind === 'video' && asset.mediaKey && visual.eligible) {
        const frame = framesByResult.get(visual)!;
        const poster = document.createElement('canvas');
        try {
          poster.width = frame.width; poster.height = frame.height;
          poster.getContext('2d')!.putImageData(frame, 0, 0);
          const thumbnail = await new Promise<Blob | null>(resolve => poster.toBlob(resolve, 'image/jpeg', 0.9));
          const media = await storedMedia(asset.mediaKey);
          if (thumbnail && media) {
            await saveMedia(asset.mediaKey, media.blob, thumbnail);
            previewUrl = URL.createObjectURL(thumbnail);
          }
        } finally { poster.width = poster.height = 0; }
      }
      // Frame position belongs to this clip, not the shared assessment cache.
      const selected = asset.kind === 'video'
        ? { ...visual, frameFraction: clipPositions[images.indexOf(framesByResult.get(visual)!)] }
        : visual;
      onAsset({ ...asset, visual: selected, previewUrl });
    }
    check();
  } finally { worker?.terminate(); }
}
