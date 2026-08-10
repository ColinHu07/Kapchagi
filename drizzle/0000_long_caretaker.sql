CREATE TABLE `media_objects` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`project_id` text NOT NULL,
	`object_key` text NOT NULL,
	`file_name` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_objects_object_key_unique` ON `media_objects` (`object_key`);--> statement-breakpoint
CREATE INDEX `idx_media_user_project` ON `media_objects` (`user_id`,`project_id`);--> statement-breakpoint
CREATE INDEX `idx_media_expires` ON `media_objects` (`expires_at`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`year` integer NOT NULL,
	`title` text NOT NULL,
	`theme` text NOT NULL,
	`project_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_projects_user_updated` ON `projects` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `render_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`project_id` text NOT NULL,
	`project_revision` integer NOT NULL,
	`outputs_json` text NOT NULL,
	`approved_upload_ids_json` text NOT NULL,
	`storyboard_json` text NOT NULL,
	`music_track_id` text NOT NULL,
	`status` text NOT NULL,
	`progress` integer NOT NULL,
	`error_code` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_render_jobs_user_created` ON `render_jobs` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_render_jobs_status` ON `render_jobs` (`status`);