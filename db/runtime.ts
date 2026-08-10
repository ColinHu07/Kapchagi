const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    year INTEGER NOT NULL,
    title TEXT NOT NULL,
    theme TEXT NOT NULL,
    project_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_projects_user_updated ON projects(user_id, updated_at)`,
  `CREATE TABLE IF NOT EXISTS media_objects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    object_key TEXT NOT NULL UNIQUE,
    file_name TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_media_user_project ON media_objects(user_id, project_id)`,
  `CREATE INDEX IF NOT EXISTS idx_media_expires ON media_objects(expires_at)`,
  `CREATE TABLE IF NOT EXISTS render_jobs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    project_revision INTEGER NOT NULL,
    outputs_json TEXT NOT NULL,
    approved_upload_ids_json TEXT NOT NULL,
    storyboard_json TEXT NOT NULL,
    music_track_id TEXT NOT NULL,
    status TEXT NOT NULL,
    progress INTEGER NOT NULL,
    error_code TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_render_jobs_user_created ON render_jobs(user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_render_jobs_status ON render_jobs(status)`,
];

let initialized = false;

export async function ensureSchema(db: D1Database) {
  if (initialized) return;
  await db.batch(STATEMENTS.map((statement) => db.prepare(statement)));
  initialized = true;
}

