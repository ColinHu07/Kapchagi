import type { LocalAssetManifest } from './types';

type MediaRecord = { blob: Blob; thumbnail: Blob };
// Keep the existing store and string keys. Older records include their poster.
// New posters use compound keys so updating one never rewrites a movie.
type Original = { blob: Blob; thumbnail?: Blob };
const posterKey = (key: string) => ['poster', key];
let connection: Promise<IDBDatabase> | undefined;
function openDb(): Promise<IDBDatabase> {
  // Reuse the connection, including concurrent download workers. Safari can
  // close it when a tab sleeps, so discard the handle on close or upgrade.
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('kapchagi-media-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('media');
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => { connection = undefined; };
      db.onversionchange = () => { connection = undefined; db.close(); };
      resolve(db);
    };
    request.onerror = () => { connection = undefined; reject(new Error('Allow website storage to keep your imported photos.')); };
  });
  return connection;
}

async function mediaTransaction<T>(mode: IDBTransactionMode, issue: (store: IDBObjectStore) => () => T): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('media', mode);
    tx.onerror = tx.onabort = () => reject(new Error('Not enough website storage. Free some space, then retry the import.'));
    try {
      const result = issue(tx.objectStore('media'));
      tx.oncomplete = () => resolve(result());
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

export function saveMedia(key: string, blob: Blob, thumbnail: Blob) {
  return mediaTransaction('readwrite', store => {
    store.put({ blob }, key);
    store.put(thumbnail, posterKey(key));
    return () => undefined;
  });
}

export function savePoster(key: string, thumbnail: Blob) {
  return mediaTransaction('readwrite', store => {
    store.put(thumbnail, posterKey(key));
    return () => undefined;
  });
}

export function storedMedia(key: string) {
  return mediaTransaction<MediaRecord | undefined>('readonly', store => {
    const media = store.get(key);
    const poster = store.get(posterKey(key));
    return () => {
      const original: Original | undefined = media.result;
      const thumbnail = poster.result ?? original?.thumbnail;
      return original?.blob && thumbnail ? { blob: original.blob, thumbnail } : undefined;
    };
  });
}

export async function openAssetMedia(asset: LocalAssetManifest): Promise<{ url: string; release: () => void }> {
  if (asset.mediaKey) {
    const stored = await storedMedia(asset.mediaKey);
    if (stored) { const url = URL.createObjectURL(stored.blob); return { url, release: () => URL.revokeObjectURL(url) }; }
  }
  if (asset.previewUrl && !asset.mediaKey) return { url: asset.previewUrl, release() {} };
  throw new Error('This original is no longer saved in this browser. Add the photo again.');
}
export async function restoreThumbnails(assets: LocalAssetManifest[], remember: (url: string) => string) {
  const restored: LocalAssetManifest[] = [];
  // Only request small posters. Fall back to the original record for older
  // imports, in bounded batches instead of one transaction per photo.
  for (let offset = 0; offset < assets.length; offset += 24) {
    const batch = assets.slice(offset, offset + 24);
    const posters = await mediaTransaction('readonly', store => {
      const results: (Blob | undefined)[] = [];
      batch.forEach(({ mediaKey }, index) => {
        if (!mediaKey) return;
        const poster = store.get(posterKey(mediaKey));
        poster.onsuccess = () => {
          if (poster.result) { results[index] = poster.result; return; }
          const legacy = store.get(mediaKey);
          legacy.onsuccess = () => { results[index] = legacy.result?.thumbnail; };
        };
      });
      return () => results;
    });
    batch.forEach((asset, index) => {
      const poster = posters[index];
      restored.push({ ...asset, previewUrl: poster ? remember(URL.createObjectURL(poster)) : undefined, previewIsImage: !!poster });
    });
  }
  return restored;
}

// These positions and the 448px fingerprint must match existing saved drafts.
export const clipPositions = [0.2, 0.5, 0.8] as const;
export function captureSample(canvas: HTMLCanvasElement, media: CanvasImageSource, width: number, height: number) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const scale = Math.min(1, 448 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  ctx.drawImage(media, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export async function frameFingerprint(frame: ImageData) {
  const hash = await crypto.subtle.digest('SHA-256', frame.data as Uint8ClampedArray<ArrayBuffer>);
  return `${frame.width}x${frame.height}:` + [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('');
}

type FrameChoice = { frameFraction?: number; fingerprint?: string };

async function seekFrame(video: HTMLVideoElement, fraction: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const time = video.duration * fraction;
  if (Math.abs(video.currentTime - time) <= 0.01) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      video.onseeked = video.onerror = null;
      signal.removeEventListener('abort', abort);
    };
    const fail = () => { cleanup(); reject(new Error('Could not read the selected video frame.')); };
    const abort = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(fail, 4000);
    video.onseeked = () => { cleanup(); resolve(); };
    video.onerror = fail;
    signal.addEventListener('abort', abort, { once: true });
    video.currentTime = time;
  });
}

async function selectFrame(video: HTMLVideoElement, choice: FrameChoice | undefined, signal: AbortSignal) {
  if (choice?.frameFraction !== undefined && choice.frameFraction >= 0 && choice.frameFraction <= 1) {
    return seekFrame(video, choice.frameFraction, signal);
  }
  // Older drafts saved the chosen frame's fingerprint but no timestamp. Match
  // it locally, without running the AI again or decoding the whole movie.
  if (choice?.fingerprint) {
    const sample = document.createElement('canvas');
    try {
      for (const fraction of clipPositions) {
        await seekFrame(video, fraction, signal);
        const pixels = captureSample(sample, video, video.videoWidth, video.videoHeight);
        if (await frameFingerprint(pixels) === choice.fingerprint) return;
      }
    } finally { sample.width = sample.height = 0; }
  }
  await seekFrame(video, 0.5, signal);
}

export function clipStartSeconds(duration: number, hold: number, fraction: number, trimStartMs = 0) {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  const start = trimStartMs > 0 ? trimStartMs / 1000 : duration * fraction - hold / 2;
  return Math.max(0, Math.min(duration - hold, start));
}

// Seek during preparation, so playback starts on the selected moment instead
// of flashing the first frame or spending the scene waiting for a seek.
export async function cueClip(video: HTMLVideoElement, choice: FrameChoice | undefined, hold: number, trimStartMs: number, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!Number.isFinite(video.duration) || video.duration <= 0) return 0;
  let fraction = choice?.frameFraction ?? 0.5;
  if (!trimStartMs && choice?.frameFraction === undefined && choice?.fingerprint) {
    await selectFrame(video, choice, signal);
    fraction = video.currentTime / video.duration;
  }
  const start = clipStartSeconds(video.duration, hold, fraction, trimStartMs);
  await seekFrame(video, start / video.duration, signal);
  return start;
}

type PreviewSource = Pick<LocalAssetManifest, 'kind' | 'width' | 'height' | 'source'> & FrameChoice;
export async function editorPreview(blob: Blob, source: PreviewSource, signal: AbortSignal) {
  signal.throwIfAborted();
  // A portrait frame cropped to fill a wide Retina display may need 1440x2560.
  // Google stills already arrive at 1600px or smaller. Avoid another JPEG pass.
  const limit = 2560;
  const side = Math.max(source.width, source.height);
  if (source.kind === 'image' && (source.source === 'google-photos' || (side > 0 && side <= limit))) return blob;
  const preview = await enqueueDecode(blob, source.kind, signal, source, limit, source);
  return preview.thumbnail;
}

// Keep network transfers parallel, but never decode two full-size files together.
let decoder = Promise.resolve();
export function makeThumbnail(blob: Blob, kind: 'image' | 'video', signal: AbortSignal, known?: { width: number; height: number }) {
  return enqueueDecode(blob, kind, signal, known, 320);
}

function enqueueDecode(blob: Blob, kind: 'image' | 'video', signal: AbortSignal, known: { width: number; height: number } | undefined, maxSide: number, choice?: FrameChoice) {
  const result = decoder.then(() => decodePreview(blob, kind, signal, known, maxSide, choice));
  decoder = result.then(() => undefined, () => undefined);
  return result;
}

async function decodePreview(blob: Blob, kind: 'image' | 'video', signal: AbortSignal, known: { width: number; height: number } | undefined, maxSide: number, choice?: FrameChoice) {
  signal.throwIfAborted();
  let url: string | undefined;
  const resize = kind === 'image' && known && known.width > 0 && known.height > 0 && Math.max(known.width, known.height) > maxSide;
  const options: ImageBitmapOptions | undefined = resize ? {
    ...(known.width >= known.height ? { resizeWidth: maxSide } : { resizeHeight: maxSide }),
    resizeQuality: 'high',
  } : undefined;
  const image = kind === 'image' ? new Image() : document.createElement('video');
  const canvas = document.createElement('canvas');
  let bitmap: ImageBitmap | undefined;
  if (image instanceof HTMLVideoElement) { image.muted = true; image.playsInline = true; image.preload = 'auto'; }
  try {
    if (kind === 'image') {
      try { bitmap = await createImageBitmap(blob, options); }
      catch { signal?.throwIfAborted(); /* Fall back for formats supported only by the image element. */ }
    }
    if (!bitmap) {
      const src = url = URL.createObjectURL(blob);
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); image.onload = null; image.onerror = null; if (image instanceof HTMLVideoElement) image.onloadeddata = null; };
        const done = () => { cleanup(); resolve(); };
        const abort = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
        const fail = () => { cleanup(); reject(new Error('This format could not be opened in this browser.')); };
        const timer = setTimeout(fail, 20000);
        image.onload = done; image.onerror = fail; if (image instanceof HTMLVideoElement) image.onloadeddata = done;
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort(); else image.src = src;
      });
    }
    signal?.throwIfAborted();
    // Avoid saving the opening black frame as a clip's poster.
    if (image instanceof HTMLVideoElement && Number.isFinite(image.duration) && image.duration > 0.1) {
      try { await selectFrame(image, choice, signal); }
      catch (error) {
        signal.throwIfAborted();
        // Never discard a playable import just because the midpoint seek failed.
        // In the editor keep the existing poster instead of showing a wrong frame.
        if (choice) throw error;
      }
    }
    signal.throwIfAborted();
    const width = bitmap?.width ?? (image instanceof HTMLVideoElement ? image.videoWidth : image.naturalWidth);
    const height = bitmap?.height ?? (image instanceof HTMLVideoElement ? image.videoHeight : image.naturalHeight);
    if (!width || !height) throw new Error('This format could not be opened.');
    const scale = Math.min(1, maxSide / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap ?? image, 0, 0, canvas.width, canvas.height);
    bitmap?.close(); bitmap = undefined;
    const thumbnail = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not prepare a photo preview.')), 'image/jpeg', choice ? 0.96 : 0.8));
    signal.throwIfAborted();
    return { thumbnail, width: resize ? known.width : width, height: resize ? known.height : height,
      durationMs: image instanceof HTMLVideoElement && Number.isFinite(image.duration) ? Math.round(image.duration * 1000) : 0 };
  } finally {
    if (url) URL.revokeObjectURL(url);
    // Safari can retain canvas backing stores until a much later GC cycle.
    canvas.width = canvas.height = 0;
    bitmap?.close();
    image.removeAttribute('src');
    if (image instanceof HTMLVideoElement) { image.pause(); image.load(); }
  }
}
