CREATE TABLE `reports` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`client_id` text NOT NULL,
	`number` integer NOT NULL,
	`period_from` text NOT NULL,
	`period_to` text NOT NULL,
	`issued_at` integer NOT NULL,
	`revoked_at` integer,
	`snapshot` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `reports_project_idx` ON `reports` (`project_id`);--> statement-breakpoint
CREATE INDEX `reports_client_idx` ON `reports` (`client_id`);--> statement-breakpoint
ALTER TABLE `work_sessions` ADD `report_id` text REFERENCES reports(id);--> statement-breakpoint
CREATE INDEX `work_sessions_report_idx` ON `work_sessions` (`report_id`);