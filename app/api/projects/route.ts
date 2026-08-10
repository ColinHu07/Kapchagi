import { env } from "cloudflare:workers";
import { ensureSchema } from "@/db/runtime";
import { requestUserId, unauthorized } from "../_lib/request-user";

export async function GET(request: Request) {
  const userId = requestUserId(request);
  if (!userId) return unauthorized();
  await ensureSchema(env.DB);
  const rows = await env.DB.prepare(
    "SELECT id, year, title, theme, project_json, created_at, updated_at FROM projects WHERE user_id = ? ORDER BY updated_at DESC LIMIT 25",
  ).bind(userId).all();
  return Response.json({ projects: rows.results });
}

export async function POST(request: Request) {
  const userId = requestUserId(request);
  if (!userId) return unauthorized();
  const body = (await request.json()) as {
    id?: string;
    year?: number;
    title?: string;
    theme?: string;
    project?: unknown;
  };
  if (!body.id || !body.year || !body.title || !body.theme || !body.project) {
    return Response.json({ error: "invalid_project" }, { status: 400 });
  }
  await ensureSchema(env.DB);
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO projects (id, user_id, year, title, theme, project_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET title = excluded.title, theme = excluded.theme, project_json = excluded.project_json, updated_at = excluded.updated_at
     WHERE projects.user_id = excluded.user_id`,
  ).bind(body.id, userId, body.year, body.title, body.theme, JSON.stringify(body.project), now, now).run();
  return Response.json({ id: body.id, updatedAt: now });
}

