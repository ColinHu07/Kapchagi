import { configuration, failure, googleFetch, ownedSession, requireUser } from '../../_lib/google-photos';
import { GooglePhotoError, unseal, validateMediaUrl } from '../../../lib/google-photos-core';
export async function GET(request: Request) {
  try {
    const user = requireUser(request); const ticket = new URL(request.url).searchParams.get('ticket');
    if (!ticket || ticket.length > 12000) throw new GooglePhotoError('invalid_ticket', 'Please choose this photo again.');
    const data = await unseal<{ sessionId: string; url: string; kind: string }>(ticket, configuration().key, user, 'media');
    const session = await ownedSession(user, data.sessionId);
    const fallback = new URL(request.url).searchParams.get('fallback') === '1';
    const url = validateMediaUrl(data.url) + (data.kind === 'VIDEO'
      ? fallback ? '=w1280-h1280-no' : '=dv'
      : fallback ? '=w1024-h1024' : '=w1600-h1600');
    const response = await googleFetch(user, url, {}, session.connection_version);
    const video = data.kind === 'VIDEO' && !fallback;
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const type = !mime || mime === 'application/octet-stream' ? (video ? 'video/mp4' : 'image/jpeg') : mime;
    if (!type.startsWith(video ? 'video/' : 'image/')) throw new GooglePhotoError('invalid_media', 'This photo could not be downloaded.', 502);
    return new Response(response.body, { headers: { 'content-type': type, 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' } });
  } catch(error) { return failure(error); }
}
