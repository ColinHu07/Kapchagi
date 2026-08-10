import { env } from "cloudflare:workers";
import { ensureSchema } from "@/db/runtime";
import { requestUserId, unauthorized } from "../../../_lib/request-user";

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const userId = requestUserId(request);
  if (!userId) return unauthorized();
  const { id } = await context.params;
  await ensureSchema(env.DB);
  const row = await env.DB.prepare(
    "SELECT object_key, content_type, size, status FROM media_objects WHERE id = ? AND user_id = ?",
  ).bind(id, userId).first<{ object_key: string; content_type: string; size: number; status: string }>();
  if (!row) return Response.json({ error: "upload_not_found" }, { status: 404 });
  if (!request.body) return Response.json({ error: "empty_upload" }, { status: 400 });
  await env.MEDIA.put(row.object_key, request.body, {
    httpMetadata: { contentType: row.content_type },
    customMetadata: { uploadId: id, ownerId: userId },
  });
  await env.DB.prepare("UPDATE media_objects SET status = 'uploaded' WHERE id = ? AND user_id = ?")
    .bind(id, userId).run();
  return Response.json({ uploadId: id, status: "uploaded" });
}

