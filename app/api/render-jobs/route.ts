import { env } from "cloudflare:workers";
import { ensureSchema } from "@/db/runtime";
import { requestUserId, unauthorized } from "../_lib/request-user";

export async function POST(request: Request) {
  const userId = requestUserId(request);
  if (!userId) return unauthorized();
  const body = (await request.json()) as {
    projectId?: string;
    projectRevision?: number;
    outputs?: string[];
    approvedUploadIds?: string[];
    storyboard?: unknown[];
    musicTrackId?: string;
  };
  const validOutputs = body.outputs?.every((output) => output === "landscape" || output === "portrait");
  if (!body.projectId || !body.projectRevision || !validOutputs || !body.storyboard || body.storyboard.length === 0) {
    return Response.json({ error: "invalid_render_request" }, { status: 400 });
  }
  await ensureSchema(env.DB);
  const id = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare(
    `INSERT INTO render_jobs (id, user_id, project_id, project_revision, outputs_json, approved_upload_ids_json, storyboard_json, music_track_id, status, progress, created_at, updated_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?)`,
  ).bind(
    id,
    userId,
    body.projectId,
    body.projectRevision,
    JSON.stringify(body.outputs),
    JSON.stringify(body.approvedUploadIds ?? []),
    JSON.stringify(body.storyboard),
    body.musicTrackId ?? "warm-static",
    now.toISOString(),
    now.toISOString(),
    expiresAt,
  ).run();
  return Response.json({ id, status: "queued", progress: 0, expiresAt }, { status: 202 });
}

