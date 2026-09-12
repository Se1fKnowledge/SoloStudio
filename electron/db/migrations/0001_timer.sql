CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `work_sessions` ADD `paused_at` integer;--> statement-breakpoint
ALTER TABLE `work_sessions` ADD `paused_ms` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `work_sessions` ADD `auto_pause_reason` text;--> statement-breakpoint
ALTER TABLE `work_sessions` ADD `last_heartbeat_at` integer;--> statement-breakpoint
ALTER TABLE `work_sessions` ADD `is_amount_overridden` integer DEFAULT 0 NOT NULL;