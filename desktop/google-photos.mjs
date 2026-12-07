import { mkdir, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { jsonRequest } from './auth.mjs';

const pause = (ms, signal) => new Promise((resolve, reject) => {
  const abort = () => { clearTimeout(timer); reject(new Error('Cancelled')); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
});
export async function pickGooglePhotos({ account, openExternal, directory, signal, progress, onFile }) {
  const headers = { authorization: `Bearer ${account.access_token}`, 'content-type': 'application/json' };
  const root = 'https://photospicker.googleapis.com/v1';
  let session = await jsonRequest(`${root}/sessions`, { method: 'POST', headers, body: '{}', signal });
  const sessionId = session.id;
  const picker = new URL(session.pickerUri);
  if (picker.protocol !== 'https:' || picker.hostname !== 'photos.google.com') throw new Error('Google returned an unexpected picker URL.');
  await openExternal(picker.href);
  progress(0, 'Choose your photos in Google Photos, then click Done');
  const deadline = Date.now() + Math.min(15 * 60 * 1000, (parseFloat(session.pollingConfig?.timeoutIn) || 600) * 1000);
  let imported = 0;
  try {
    while (!session.mediaItemsSet) {
      if (Date.now() > deadline) throw new Error('Photo selection timed out. Connect Google Photos again.');
      await pause(Math.max(1000, (parseFloat(session.pollingConfig?.pollInterval) || 5) * 1000), signal);
      session = await jsonRequest(`${root}/sessions/${encodeURIComponent(sessionId)}`, { headers, signal });
    }
    await mkdir(directory, { recursive: true });
    let pageToken = '', items = [];
    do {
      const query = new URLSearchParams({ sessionId, pageSize: '100' });
      if (pageToken) query.set('pageToken', pageToken);
      const page = await jsonRequest(`${root}/mediaItems?${query}`, { headers, signal });
      items.push(...(page.mediaItems || [])); pageToken = page.nextPageToken || '';
    } while (pageToken);
    if (!items.length) throw new Error('No photos were selected.');
    for (const item of items) {
      const media = item.mediaFile;
      if (!media?.baseUrl) continue;
      const url = new URL(media.baseUrl);
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.googleusercontent.com')) throw new Error('Google returned an unexpected media host.');
      const video = item.type === 'VIDEO';
      const extension = video ? '.mp4' : '.jpg';
      const file = path.join(directory, `${randomUUID()}${extension}`);
      progress(Math.round(imported / items.length * 95), `Importing Google memory ${imported + 1} of ${items.length}`);
      const response = await fetch(`${media.baseUrl}${video ? '=dv' : '=d'}`, { headers: { authorization: headers.authorization }, signal });
      if (!response.ok || !response.body) throw new Error(`A Google Photos download failed (${response.status}). Try selecting those memories again.`);
      try { await pipeline(Readable.fromWeb(response.body), createWriteStream(file, { mode: 0o600 }), { signal }); }
      catch (error) { await rm(file, { force: true }); throw error; }
      await onFile(file, { name: media.filename || `Google memory ${imported + 1}${extension}`, captureTime: item.createTime, mediaMetadata: media.mediaFileMetadata, source: 'google-photos' });
      imported++;
    }
    return imported;
  } finally {
    // Selection sessions are temporary. Local copies remain until the user clears the project.
    await fetch(`${root}/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE', headers, signal: AbortSignal.timeout(10000) }).catch(() => {});
  }
}
