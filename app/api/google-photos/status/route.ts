import { configuration, environment, failure, getConnection, json, requireUser } from '../../_lib/google-photos';
export async function GET(request: Request) {
  try {
    const user = requireUser(request); const e = environment();
    if (!e.GOOGLE_CLIENT_ID || !e.GOOGLE_CLIENT_SECRET || !e.GOOGLE_TOKEN_ENCRYPTION_KEY || !e.GOOGLE_REDIRECT_URI) return json({ configured: false, connected: false });
    configuration();
    return json({ configured: true, connected: !!await getConnection(user) });
  } catch(error) { return failure(error); }
}
