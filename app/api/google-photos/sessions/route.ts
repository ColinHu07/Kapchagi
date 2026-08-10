import { env } from "cloudflare:workers";
import { requestUserId, unauthorized } from "../../_lib/request-user";

function accessToken() {
  return (env as unknown as { GOOGLE_PHOTOS_ACCESS_TOKEN?: string }).GOOGLE_PHOTOS_ACCESS_TOKEN;
}

export async function POST(request: Request) {
  const userId = requestUserId(request);
  if (!userId) return unauthorized();
  const token = accessToken();
  if (!token) {
    return Response.json(
      { error: "configuration_required", message: "Google Photos is ready to connect once its OAuth credential is added." },
      { status: 503 },
    );
  }
  const response = await fetch("https://photospicker.googleapis.com/v1/sessions", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: "{}",
  });
  const payload = await response.json();
  return Response.json(payload, { status: response.status });
}

