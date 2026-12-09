import { emptyImportReport, newestCapture } from '../../../../../lib/import-report';
import { configuration, failure, googleFetch, json, ownedSession, requireUser } from '../../../../_lib/google-photos';
import { googleItemEligible, googleItemSkipReason, seal, validateMediaUrl, type PickedItem } from '../../../../../lib/google-photos-core';
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = requireUser(request); const session = await ownedSession(user, (await context.params).id);
    const query = new URLSearchParams({ sessionId: session.google_id, pageSize: '100' });
    const pageToken = new URL(request.url).searchParams.get('pageToken');
    if (pageToken) { if (pageToken.length > 4096) return json({ message: 'Invalid page.' }, 400); query.set('pageToken', pageToken); }
    const response = await googleFetch(user, `https://photospicker.googleapis.com/v1/mediaItems?${query}`, {}, session.connection_version);
    const page = await response.json() as { mediaItems?: PickedItem[]; nextPageToken?: string };
    const original = page.mediaItems || []; const eligible = original.filter(googleItemEligible);
    const skippedReasons = emptyImportReport('google-photos').skipped;
    for (const item of original) { const reason = googleItemSkipReason(item); if (reason) skippedReasons[reason]++; }
    const latestSelected = newestCapture(original.filter(item => /^2026-/.test(item.createTime)).map(item => item.createTime));
    const items = await Promise.all(eligible.map(async item => {
      const url = validateMediaUrl(item.mediaFile.baseUrl);
      const ticket = await seal({ sessionId: session.id, url, kind: item.type }, configuration().key, user, 'media', 3600);
      const metadata = item.mediaFile.mediaFileMetadata;
      return { id: item.id, name: item.mediaFile.filename || (item.type === 'VIDEO' ? 'Google video.mp4' : 'Google photo.jpg'), type: item.type, captureTime: new Date(item.createTime).toISOString(), width: metadata?.width || 0, height: metadata?.height || 0, camera: [metadata?.cameraMake, metadata?.cameraModel].filter(Boolean).join(' '), contentUrl: `/api/google-photos/content?ticket=${encodeURIComponent(ticket)}` };
    }));
    return json({ items, selected: original.length, skippedReasons, latestSelected, skipped: original.length - eligible.length, nextPageToken: page.nextPageToken || '' });
  } catch(error) { return failure(error); }
}
