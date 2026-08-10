import { env } from "cloudflare:workers";
import { requestUserId, unauthorized } from "../../../_lib/request-user";

function accessToken() {
  return (env as unknown as { GOOGLE_PHOTOS_ACCESS_TOKEN?: string }).GOOGLE_PHOTOS_ACCESS_TOKEN;
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return proxySession(request, context, "GET");
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  return proxySession(request, context, "DELETE");
}

async function proxySession(request: Request, context: { params: Promise<{ id: string }> }, method: "GET" | "DELETE") {
  const userId = requestUserId(request);
  if (!userId) return unauthorized();
  const token = accessToken();
  if (!token) return Response.json({ error: "configuration_required" }, { status: 503 });
  const { id } = await context.params;
  if (!/^[a-zA-Z0-9_-]{8,256}$/.test(id)) return Response.json({ error: "invalid_session" }, { status: 400 });
  const response = await fetch(`https://photospicker.googleapis.com/v1/sessions/${id}`, {
    method,
    headers: { authorization: `Bearer ${token}` },
  });
  if (response.status === 204) return new Response(null, { status: 204 });
  return new Response(response.body, { status: response.status, headers: { "content-type": "application/json" } });
}

