import { configuration, requireUser, saveConnection, tokenExchange } from '../../_lib/google-photos';
import { oauthCookie, unseal, validGoogleFlow } from '../../../lib/google-photos-core';
export async function GET(request: Request) {
  const c = configuration();
  let outcome = 'error';
  let flow: string | undefined;
  try {
    const user = requireUser(request); const url = new URL(request.url);
    const cookie = request.headers.get('cookie')?.split(';').map(part => part.trim()).find(part => part.startsWith('kapchagi_google_oauth='))?.slice('kapchagi_google_oauth='.length);
    if (!cookie) throw new Error('Missing OAuth session');
    const saved = await unseal<{ state: string; verifier: string; flow?: string }>(cookie, c.key, user, 'oauth');
    if (validGoogleFlow(saved.flow)) flow = saved.flow;
    if (!url.searchParams.get('state') || saved.state !== url.searchParams.get('state')) throw new Error('Invalid OAuth state');
    if (url.searchParams.get('error') === 'access_denied') outcome = 'cancelled';
    else {
      const code = url.searchParams.get('code'); if (!code) throw new Error('Missing code');
      const tokens = await tokenExchange(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: c.redirectUri, code_verifier: saved.verifier }));
      await saveConnection(user, tokens);
      await c.db.prepare('DELETE FROM google_picker_sessions WHERE user_id=?').bind(user).run();
      outcome = 'connected';
    }
  } catch { /* Never reflect Google codes, tokens or provider errors into HTML or URLs. */ }
  const destination = flow ? `/google-photos?flow=${flow}&google=${outcome}` : `/?google=${outcome}`;
  return new Response(null, { status: 303, headers: { location: c.origin + destination, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'set-cookie': oauthCookie('', c.origin.startsWith('https:'), 0) } });
}
