import { env } from "cloudflare:workers";
import { ensureSchema } from "@/db/runtime";
import { requestUserId, unauthorized } from "../../../_lib/request-user";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const userId = requestUserId(request);
  if (!userId) return unauthorized();
  const { id } = await context.params;
  await ensureSchema(env.DB);
  const rows = await env.DB.prepare("SELECT id, object_key FROM media_objects WHERE project_id = ? AND user_id = ?")
    .bind(id, userId).all<{ id: string; object_key: string }>();
  for (const row of rows.results) await env.MEDIA.delete(row.object_key);
  await env.DB.prepare("DELETE FROM media_objects WHERE project_id = ? AND user_id = ?").bind(id, userId).run();
  return Response.json({ deleted: rows.results.length });
}

