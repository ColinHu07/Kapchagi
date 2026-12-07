import { configuration, failure, requireUser } from '../../_lib/google-photos';
import { GOOGLE_SCOPE, challenge, oauthCookie, randomSecret, seal, validGoogleFlow } from '../../../lib/google-photos-core';
export async function GET(request: Request) {
  try {
    const c = configuration(); const user = requireUser(request);
    const site = request.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none') return new Response('Open Google Photos from Kapchagi.', { status: 403 });
    const state = randomSecret(); const verifier = randomSecret();
    const flow = new URL(request.url).searchParams.get('flow');
    const cookie = await seal({ state, verifier, ...(validGoogleFlow(flow) ? { flow } : {}) }, c.key, user, 'oauth', 600);
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: c.clientId, redirect_uri: c.redirectUri, response_type: 'code', scope: GOOGLE_SCOPE, access_type: 'offline', prompt: 'consent', state, code_challenge: await challenge(verifier), code_challenge_method: 'S256' }).toString();
    return new Response(null, { status: 302, headers: { location: url.href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'set-cookie': oauthCookie(cookie, c.origin.startsWith('https:')) } });
  } catch(error) { return failure(error); }
}
