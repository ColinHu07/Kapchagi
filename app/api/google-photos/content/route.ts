import { configuration, failure, googleFetch, ownedSession, requireUser } from '../../_lib/google-photos';
import { GooglePhotoError, unseal, validateMediaUrl } from '../../../lib/google-photos-core';
export async function GET(request: Request) {
  try {
    const user = requireUser(request); const ticket = new URL(request.url).searchParams.get('ticket');
    if (!ticket || ticket.length > 12000) throw new GooglePhotoError('invalid_ticket', 'Please choose this photo again.');
    const data = await unseal<{ sessionId: string; url: string; kind: string }>(ticket, configuration().key, user, 'media');
    const session = await ownedSession(user, data.sessionId);
    const url = validateMediaUrl(data.url) + (data.kind === 'VIDEO' ? '=dv' : '=w2048-h2048');
    const response = await googleFetch(user, url, {}, session.connection_version);
    const type = response.headers.get('content-type') || (data.kind === 'VIDEO' ? 'video/mp4' : 'image/jpeg');
    if (!/^(image|video)\//i.test(type)) throw new GooglePhotoError('invalid_media', 'This photo could not be downloaded.', 502);
    return new Response(response.body, { headers: { 'content-type': type, 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' } });
  } catch(error) { return failure(error); }
}
