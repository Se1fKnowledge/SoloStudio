CREATE TABLE `timer_runs` (
	`session_id` text PRIMARY KEY NOT NULL,
	`plan` text NOT NULL,
	`completed` integer DEFAULT 0 NOT NULL,
	`last_break_ms` integer DEFAULT 0 NOT NULL,
	`break_ends_at` integer,
	`resumed_at` integer,
	FOREIGN KEY (`session_id`) REFERENCES `work_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
