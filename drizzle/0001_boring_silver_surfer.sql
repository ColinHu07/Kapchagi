CREATE TABLE `google_connections` (
	`user_id` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`encrypted_tokens` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `google_picker_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`google_id` text NOT NULL,
	`connection_version` text NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_google_sessions_user` ON `google_picker_sessions` (`user_id`);