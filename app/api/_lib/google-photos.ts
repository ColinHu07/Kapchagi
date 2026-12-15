import { env } from 'cloudflare:workers';
import { requestUserId } from './request-user';
import { GOOGLE_SCOPE, GOOGLE_CALLBACK, GooglePhotoError, requireSameOrigin, seal, unseal, type GoogleTokens } from '../../lib/google-photos-core';

export type GoogleEnv = { DB: D1Database; GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; GOOGLE_TOKEN_ENCRYPTION_KEY?: string; GOOGLE_REDIRECT_URI?: string };
export type Connection = { user_id: string; version: string; encrypted_tokens: string };
export type PickerSession = { id: string; user_id: string; google_id: string; connection_version: string; expires_at: number };
export function environment() { return env as unknown as GoogleEnv; }
export function configuration() {
  const e = environment();
  if (!e.GOOGLE_CLIENT_ID || !e.GOOGLE_CLIENT_SECRET || !e.GOOGLE_TOKEN_ENCRYPTION_KEY || !e.GOOGLE_REDIRECT_URI) throw new GooglePhotoError('configuration_required', 'Google Photos setup is not finished yet.', 503);
  const redirect = new URL(e.GOOGLE_REDIRECT_URI);
  if (redirect.pathname !== GOOGLE_CALLBACK || (redirect.protocol !== 'https:' && redirect.hostname !== 'localhost')) throw new Error('Invalid Google redirect configuration');
  return { db: e.DB, clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET, key: e.GOOGLE_TOKEN_ENCRYPTION_KEY, redirectUri: redirect.href, origin: redirect.origin };
}
export function requireUser(request: Request, mutation = false) {
  const user = requestUserId(request);
  if (!user) throw new GooglePhotoError('authentication_required', 'Sign in to Kapchagi first.', 401);
  if (mutation) requireSameOrigin(request, configuration().origin);
  return user;
}
export function json(value: unknown, status = 200) { return Response.json(value, { status, headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } }); }
export function failure(error: unknown, operation = 'request') {
  if (error instanceof GooglePhotoError) return json({ error: error.code, message: error.message }, error.status);
  // Do not log provider response bodies, URLs, cookies, or credentials.
  console.error('Google Photos request failed', { operation, kind: error instanceof Error ? error.name : 'unknown' });
  return json({ error: 'google_unavailable', message: 'Google Photos could not finish this request. Please try again.' }, 502);
}
export async function getConnection(user: string) {
  return configuration().db.prepare('SELECT user_id, version, encrypted_tokens FROM google_connections WHERE user_id = ?').bind(user).first<Connection>();
}
export async function saveConnection(user: string, tokens: GoogleTokens, version = crypto.randomUUID()) {
  const c = configuration();
  const encrypted = await seal(tokens, c.key, user, 'tokens');
  await c.db.prepare('INSERT INTO google_connections (user_id, version, encrypted_tokens, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET version=excluded.version, encrypted_tokens=excluded.encrypted_tokens, updated_at=excluded.updated_at').bind(user, version, encrypted, Date.now()).run();
  return { version, tokens };
}
export async function tokenExchange(params: URLSearchParams) {
  const c = configuration();
  params.set('client_id', c.clientId); params.set('client_secret', c.clientSecret);
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: params, signal: AbortSignal.timeout(15000) });
  const data = await response.json() as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string };
  if (!response.ok || !data.access_token) {
    // Only a rejected grant invalidates the saved connection. Rate limits and
    // provider failures must not delete the user's refresh token.
    if (data.error === 'invalid_grant' && params.get('grant_type') === 'refresh_token') {
      throw new GooglePhotoError('google_reconnect', 'Your Google connection expired. Please connect again.', 401);
    }
    throw new GooglePhotoError('google_unavailable', 'Google could not verify the connection. Try again in a moment.', 502);
  }
  if (data.scope && !data.scope.split(' ').includes(GOOGLE_SCOPE)) throw new GooglePhotoError('scope_required', 'Allow access to the photos you select to continue.', 403);
  return { access_token: data.access_token, refresh_token: data.refresh_token, expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000, scope: data.scope || GOOGLE_SCOPE };
}
export async function access(user: string, forceRefresh = false) {
  const connection = await getConnection(user);
  if (!connection) throw new GooglePhotoError('google_reconnect', 'Connect Google Photos to choose photos.', 401);
  const tokens = await unseal<GoogleTokens>(connection.encrypted_tokens, configuration().key, user, 'tokens');
  if (!forceRefresh && tokens.expiresAt > Date.now() + 60000) return { tokens, version: connection.version };
  if (!tokens.refresh_token) {
    await configuration().db.prepare('DELETE FROM google_connections WHERE user_id=? AND version=?').bind(user, connection.version).run();
    throw new GooglePhotoError('google_reconnect', 'Please connect Google Photos again.', 401);
  }
  let renewed;
  try { renewed = await tokenExchange(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })); }
  catch(error) {
    if (error instanceof GooglePhotoError && error.code === 'google_reconnect') await configuration().db.prepare('DELETE FROM google_connections WHERE user_id=? AND version=?').bind(user, connection.version).run();
    throw error;
  }
  renewed.refresh_token ||= tokens.refresh_token;
  const encrypted = await seal(renewed, configuration().key, user, 'tokens');
  const updated = await configuration().db.prepare('UPDATE google_connections SET encrypted_tokens=?, updated_at=? WHERE user_id=? AND version=?').bind(encrypted, Date.now(), user, connection.version).run();
  if (!updated.meta.changes) throw new GooglePhotoError('google_reconnect', 'Google account changed. Please choose photos again.', 409);
  return { tokens: renewed, version: connection.version };
}
export async function googleFetch(user: string, url: string, init: RequestInit = {}, expectedVersion?: string) {
  let account = await access(user);
  if (expectedVersion && account.version !== expectedVersion) throw new GooglePhotoError('expired_session', 'Please choose your photos again.', 410);
  // This Worker's compatibility date supports manual redirects, not "error".
  // Keep the bearer token on the validated host; non-2xx responses fail below.
  const perform = (token: string) => fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(30000), headers: { ...Object.fromEntries(new Headers(init.headers)), authorization: `Bearer ${token}` } });
  let response = await perform(account.tokens.access_token);
  if (response.status === 401) {
    account = await access(user, true);
    if (expectedVersion && account.version !== expectedVersion) throw new GooglePhotoError('expired_session', 'Please choose your photos again.', 410);
    response = await perform(account.tokens.access_token);
  }
  // Media servers can return signed CDN links. Never forward OAuth headers.
  if (new URL(url).hostname.endsWith('.googleusercontent.com')) {
    for (let hop = 0; hop < 3 && [301,302,303,307,308].includes(response.status); hop++) {
      const location = response.headers.get('location');
      if (!location) break;
      const target = new URL(location, url);
      if (target.protocol !== 'https:' || target.port || target.username || target.password ||
          !/\.(googleusercontent|googlevideo)\.com$/.test(target.hostname)) break;
      await response.body?.cancel();
      url = target.href;
      response = await fetch(url, { redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(30000) });
    }
    if (!response.ok) {
      console.warn('Google media response', { status: response.status });
      await response.body?.cancel();
      throw new GooglePhotoError('media_failed', `Google could not deliver this file (${response.status}).`, response.status === 429 ? 429 : 502);
    }
  }
  if (!response.ok) throw new GooglePhotoError(response.status === 403 ? 'google_permission' : 'google_request_failed', response.status === 403 ? 'Google Photos access was not granted. Connect again and allow selected photos.' : response.status === 429 ? 'Google Photos is busy. Wait a moment and try again.' : 'Google Photos could not open this selection. Please choose your photos again.', response.status === 429 ? 429 : 502);
  return response;
}
export async function ownedSession(user: string, id: string) {
  const row = await configuration().db.prepare('SELECT * FROM google_picker_sessions WHERE id=? AND user_id=? AND expires_at>?').bind(id, user, Date.now()).first<PickerSession>();
  if (!row) throw new GooglePhotoError('expired_session', 'This photo selection expired. Please choose your photos again.', 404);
  return row;
}
export async function removeSession(user: string, id: string) {
  const session = await configuration().db.prepare('SELECT * FROM google_picker_sessions WHERE id=? AND user_id=?').bind(id, user).first<PickerSession>();
  if (!session) return;
  await googleFetch(user, `https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(session.google_id)}`, { method: 'DELETE' }, session.connection_version).catch(() => undefined);
  await configuration().db.prepare('DELETE FROM google_picker_sessions WHERE id=? AND user_id=?').bind(id, user).run();
}
