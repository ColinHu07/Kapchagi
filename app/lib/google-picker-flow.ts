export type Picker = { id: string; pickerUri: string; expireTime: string; pollingConfig?: { pollInterval?: string; timeoutIn?: string } };
type FlowState = { createdAt: number } & ({ state: 'waiting' } | { state: 'ready'; session: Picker } | { state: 'error'; message: string });
type FlowStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const MAX_AGE = 60 * 60 * 1000;

export class PickerRequestError extends Error {
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
  readonly code?: string;
}

export async function googleJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, cache: 'no-store', signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000) });
  if (response.redirected || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Your Kapchagi sign-in expired. Refresh this page and sign in again.');
  const data = await response.json() as { message?: string; error?: string };
  if (!response.ok) throw new PickerRequestError(data.message || 'Google Photos could not finish. Please try again.', data.error);
  return data as T;
}
export function flowKey(id: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) throw new Error('Open Google Photos from your scrapbook to start a new selection.');
  return `kapchagi:google-picker:${id}`;
}
export function flowUrl(id: string) { flowKey(id); return `/google-photos?flow=${id}`; }
export function writeFlow(storage: FlowStorage, id: string, state: FlowState) { storage.setItem(flowKey(id), JSON.stringify(state)); }
export function readFlow(storage: FlowStorage, id: string): FlowState | null {
  const value = storage.getItem(flowKey(id));
  if (!value) return null;
  try {
    const state = JSON.parse(value) as FlowState;
    if (!Number.isFinite(state.createdAt) || Date.now() - state.createdAt > MAX_AGE) { storage.removeItem(flowKey(id)); return null; }
    return state;
  } catch { return null; }
}
export function startFlow(storage: FlowStorage, id: string) {
  try { writeFlow(storage, id, { state: 'waiting', createdAt: Date.now() }); }
  catch { throw new Error('Allow website storage in this browser to connect Google Photos.'); }
}
export function failFlow(storage: FlowStorage, id: string, message: string) {
  try { writeFlow(storage, id, { state: 'error', message, createdAt: Date.now() }); } catch { /* The connection page also displays this error. */ }
}

// The Google tab performs its own requests. It never depends on an opener
// staying active on iOS, or surviving Google's cross-origin opener policy.
// Only an expiring selection handle is shared; tokens remain on the server.
export async function preparePicker(id: string, storage: FlowStorage, request = googleJson, afterSignIn = false): Promise<string> {
  const saved = readFlow(storage, id);
  if (saved?.state === 'ready' && Date.parse(saved.session.expireTime) > Date.now()) return saved.session.pickerUri;
  startFlow(storage, id);
  const status = await request<{ configured: boolean; connected: boolean }>('/api/google-photos/status');
  if (!status.configured) throw new Error('Google Photos setup is not finished yet. Please try again shortly.');
  const signIn = `/api/google-photos/connect?flow=${id}`;
  if (!status.connected) {
    if (afterSignIn) throw new Error('Google sign-in could not be verified. Return to Kapchagi and try again.');
    return signIn;
  }
  let session: Picker;
  try {
    session = await request<Picker>('/api/google-photos/sessions', { method: 'POST' });
  } catch (error) {
    // Status only checks for a saved account. Creating the session is the
    // first request that refreshes it. Reuse this flow for one sign-in.
    if (!afterSignIn && error instanceof PickerRequestError && error.code === 'google_reconnect') return signIn;
    throw error;
  }
  writeFlow(storage, id, { state: 'ready', session, createdAt: Date.now() });
  return session.pickerUri;
}
