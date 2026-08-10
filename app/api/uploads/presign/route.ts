import { env } from "cloudflare:workers";
import { ensureSchema } from "@/db/runtime";
import { requestUserId, unauthorized } from "../../_lib/request-user";

const MAX_FILE_SIZE = 4 * 1024 * 1024 * 1024;

export async function POST(request: Request) {
  const userId = requestUserId(request);
  if (!userId) return unauthorized();
  const body = (await request.json()) as {
    projectId?: string;
    fileName?: string;
    contentType?: string;
    size?: number;
  };
  if (!body.projectId || !body.fileName || !body.contentType || !body.size || body.size > MAX_FILE_SIZE) {
    return Response.json({ error: "invalid_upload" }, { status: 400 });
  }
  await ensureSchema(env.DB);
  const uploadId = crypto.randomUUID();
  const safeName = body.fileName.replace(/[^a-zA-Z0-9._-]/g, "-").slice(-120);
  const objectKey = `${userId}/${body.projectId}/${uploadId}-${safeName}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare(
    `INSERT INTO media_objects (id, user_id, project_id, object_key, file_name, content_type, size, status, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'ticketed', ?, ?)`,
  ).bind(uploadId, userId, body.projectId, objectKey, body.fileName, body.contentType, body.size, now.toISOString(), expiresAt).run();
  return Response.json({
    uploadId,
    uploadUrl: `/api/uploads/content/${uploadId}`,
    expiresAt,
  });
}

