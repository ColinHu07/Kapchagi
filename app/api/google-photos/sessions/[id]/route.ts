import { failure, googleFetch, json, ownedSession, removeSession, requireUser } from '../../../_lib/google-photos';
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  try {
    const user = requireUser(request); const { id } = await context.params; const session = await ownedSession(user, id);
    const response = await googleFetch(user, `https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(session.google_id)}`, {}, session.connection_version);
    const data = await response.json() as { mediaItemsSet?: boolean; pollingConfig?: { pollInterval?: string; timeoutIn?: string } };
    return json({ id, mediaItemsSet: data.mediaItemsSet === true, pollingConfig: data.pollingConfig });
  } catch(error) { return failure(error); }
}
export async function DELETE(request: Request, context: Context) {
  try { const user = requireUser(request, true); await removeSession(user, (await context.params).id); return json({ deleted: true }); }
  catch(error) { return failure(error); }
}
