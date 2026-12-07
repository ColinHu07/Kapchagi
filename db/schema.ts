import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const projects = sqliteTable(
  "projects",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    year: integer("year").notNull(),
    title: text("title").notNull(),
    theme: text("theme").notNull(),
    projectJson: text("project_json").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_projects_user_updated").on(table.userId, table.updatedAt)],
);

export const mediaObjects = sqliteTable(
  "media_objects",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    projectId: text("project_id").notNull(),
    objectKey: text("object_key").notNull().unique(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    status: text("status").notNull(),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (table) => [
    index("idx_media_user_project").on(table.userId, table.projectId),
    index("idx_media_expires").on(table.expiresAt),
  ],
);

export const renderJobs = sqliteTable(
  "render_jobs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    projectId: text("project_id").notNull(),
    projectRevision: integer("project_revision").notNull(),
    outputsJson: text("outputs_json").notNull(),
    approvedUploadIdsJson: text("approved_upload_ids_json").notNull(),
    storyboardJson: text("storyboard_json").notNull(),
    musicTrackId: text("music_track_id").notNull(),
    status: text("status").notNull(),
    progress: integer("progress").notNull(),
    errorCode: text("error_code"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (table) => [
    index("idx_render_jobs_user_created").on(table.userId, table.createdAt),
    index("idx_render_jobs_status").on(table.status),
  ],
);


export const googleConnections = sqliteTable('google_connections', {
  userId: text('user_id').primaryKey(),
  version: text('version').notNull(),
  encryptedTokens: text('encrypted_tokens').notNull(),
  updatedAt: integer('updated_at').notNull(),
});
export const googlePickerSessions = sqliteTable('google_picker_sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  googleId: text('google_id').notNull(),
  connectionVersion: text('connection_version').notNull(),
  expiresAt: integer('expires_at').notNull(),
}, table => [index('idx_google_sessions_user').on(table.userId)]);
