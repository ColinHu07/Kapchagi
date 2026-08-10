import { env } from "cloudflare:workers";
import { ensureSchema } from "@/db/runtime";
import { requestUserId, unauthorized } from "../../../_lib/request-user";

const UPDATES = [
  { status: "queued", progress: 4 },
  { status: "preparing", progress: 26 },
  { status: "rendering", progress: 58 },
  { status: "packaging", progress: 88 },
  { status: "complete", progress: 100 },
] as const;

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const userId = requestUserId(request);
  if (!userId) return unauthorized();
  const { id } = await context.params;
  await ensureSchema(env.DB);
  const job = await env.DB.prepare(
    "SELECT id, approved_upload_ids_json FROM render_jobs WHERE id = ? AND user_id = ?",
  ).bind(id, userId).first<{ id: string; approved_upload_ids_json: string }>();
  if (!job) return Response.json({ error: "render_job_not_found" }, { status: 404 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      for (const update of UPDATES) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(update)}\n\n`));
        await env.DB.prepare("UPDATE render_jobs SET status = ?, progress = ?, updated_at = ? WHERE id = ? AND user_id = ?")
          .bind(update.status, update.progress, new Date().toISOString(), id, userId).run();
        await new Promise((resolve) => setTimeout(resolve, 420));
      }

      const uploadIds = JSON.parse(job.approved_upload_ids_json) as string[];
      for (const uploadId of uploadIds) {
        const media = await env.DB.prepare("SELECT object_key FROM media_objects WHERE id = ? AND user_id = ?")
          .bind(uploadId, userId).first<{ object_key: string }>();
        if (media) await env.MEDIA.delete(media.object_key);
        await env.DB.prepare("DELETE FROM media_objects WHERE id = ? AND user_id = ?").bind(uploadId, userId).run();
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
}

