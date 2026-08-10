export function requestUserId(request: Request) {
  const userId = request.headers.get("oai-authenticated-user-id");
  if (userId) return userId;
  const hostname = new URL(request.url).hostname;
  if (hostname === "localhost" || hostname === "127.0.0.1") return "local-preview";
  return null;
}

export function unauthorized() {
  return Response.json({ error: "authentication_required" }, { status: 401 });
}

