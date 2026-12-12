import type { LocalAssetManifest } from './types';

type MediaRecord = { blob: Blob; thumbnail: Blob };
// Separate disk-backed blobs from small draft manifests. Never load the full library into RAM.
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('kapchagi-media-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('media');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Allow website storage to keep your imported photos.'));
  });
}
async function record<T>(key: string, action: 'read' | 'write', value?: MediaRecord): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('media', action === 'read' ? 'readonly' : 'readwrite');
      const request = action === 'read' ? transaction.objectStore('media').get(key) : transaction.objectStore('media').put(value, key);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(new Error('Not enough website storage. Free some space, then retry the import.'));
    });
  } finally { db.close(); }
}
export async function saveMedia(key: string, blob: Blob, thumbnail: Blob) { await record(key, 'write', { blob, thumbnail }); }
export async function storedMedia(key: string) { return record<MediaRecord | undefined>(key, 'read'); }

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
  for (const asset of assets) {
    const media = asset.mediaKey ? await storedMedia(asset.mediaKey) : undefined;
    restored.push({ ...asset, previewUrl: media ? remember(URL.createObjectURL(media.thumbnail)) : undefined, previewIsImage: !!media });
  }
  return restored;
}

export async function makeThumbnail(url: string, kind: 'image' | 'video', signal?: AbortSignal): Promise<Blob> {
  const image = kind === 'image' ? new Image() : document.createElement('video');
  const canvas = document.createElement('canvas');
  let bitmap: ImageBitmap | undefined;
  if (image instanceof HTMLVideoElement) { image.muted = true; image.playsInline = true; image.preload = 'auto'; }
  try {
    if (kind === 'image') {
      try { bitmap = await createImageBitmap(await (await fetch(url, { signal })).blob()); }
      catch { signal?.throwIfAborted(); /* Fall back for formats supported only by the image element. */ }
    }
    if (!bitmap) {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); image.onload = null; image.onerror = null; if (image instanceof HTMLVideoElement) image.onloadeddata = null; };
      const done = () => { cleanup(); resolve(); };
      const abort = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
      const fail = () => { cleanup(); reject(new Error('This format could not be opened in this browser.')); };
      const timer = setTimeout(fail, 20000);
      image.onload = done; image.onerror = fail; if (image instanceof HTMLVideoElement) image.onloadeddata = done;
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort(); else image.src = url;
    });
    }
    signal?.throwIfAborted();
    // Avoid saving the opening black frame as a clip's poster.
    if (image instanceof HTMLVideoElement && Number.isFinite(image.duration) && image.duration > 0.1) {
      await new Promise<void>(resolve => {
        const done = () => { clearTimeout(timer); image.onseeked = null; resolve(); };
        const timer = setTimeout(done, 2500);
        image.onseeked = done;
        image.currentTime = image.duration * 0.5;
      });
    }
    const width = bitmap?.width ?? (image instanceof HTMLVideoElement ? image.videoWidth : image.naturalWidth);
    const height = bitmap?.height ?? (image instanceof HTMLVideoElement ? image.videoHeight : image.naturalHeight);
    const scale = Math.min(1, 320 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext('2d')!.drawImage(bitmap ?? image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not prepare a photo preview.')), 'image/jpeg', 0.8));
  } finally {
    // Safari can retain canvas backing stores until a much later GC cycle.
    canvas.width = canvas.height = 0;
    bitmap?.close();
    image.removeAttribute('src');
    if (image instanceof HTMLVideoElement) { image.pause(); image.load(); }
  }
}
