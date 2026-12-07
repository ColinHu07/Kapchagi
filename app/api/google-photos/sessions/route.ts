import { access, configuration, failure, googleFetch, json, requireUser } from '../../_lib/google-photos';
import { validatePickerUrl } from '../../../lib/google-photos-core';
export async function POST(request: Request) {
  try {
    const user = requireUser(request, true); const c = configuration(); const account = await access(user);
    // Old metadata is no longer useful after Google's session expiry.
    await c.db.prepare('DELETE FROM google_picker_sessions WHERE user_id=? AND expires_at<=?').bind(user, Date.now()).run();
    const response = await googleFetch(user, 'https://photospicker.googleapis.com/v1/sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, account.version);
    const data = await response.json() as { id: string; pickerUri: string; expireTime?: string; pollingConfig?: { pollInterval?: string; timeoutIn?: string } };
    const pickerUri = validatePickerUrl(data.pickerUri); const id = crypto.randomUUID();
    const expires = Math.min(Date.now() + 60 * 60 * 1000, Date.parse(data.expireTime || '') || Infinity);
    await c.db.prepare('INSERT INTO google_picker_sessions (id, user_id, google_id, connection_version, expires_at) VALUES (?, ?, ?, ?, ?)').bind(id, user, data.id, account.version, expires).run();
    return json({ id, pickerUri, pollingConfig: data.pollingConfig, expireTime: new Date(expires).toISOString() });
  } catch(error) { return failure(error, 'create_picker'); }
}
