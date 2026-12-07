import { configuration, failure, getConnection, json, requireUser } from '../../_lib/google-photos';
import { unseal, type GoogleTokens } from '../../../lib/google-photos-core';
export async function POST(request: Request) {
  try {
    const user = requireUser(request, true); const c = configuration(); const connection = await getConnection(user);
    if (connection) {
      const tokens = await unseal<GoogleTokens>(connection.encrypted_tokens, c.key, user, 'tokens');
      await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: tokens.refresh_token || tokens.access_token }), signal: AbortSignal.timeout(10000) }).catch(() => undefined);
      await c.db.batch([c.db.prepare('DELETE FROM google_connections WHERE user_id=?').bind(user), c.db.prepare('DELETE FROM google_picker_sessions WHERE user_id=?').bind(user)]);
    }
    return json({ connected: false });
  } catch(error) { return failure(error); }
}
