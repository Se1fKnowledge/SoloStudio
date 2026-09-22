CREATE TABLE `client_tags` (
	`client_id` text NOT NULL,
	`tag_id` text NOT NULL,
	PRIMARY KEY(`client_id`, `tag_id`),
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `clients` ADD `avatar` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `links` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `completed_at` integer;