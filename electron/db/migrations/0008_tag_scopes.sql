DROP INDEX `tags_name_unique`;--> statement-breakpoint
ALTER TABLE `tags` ADD `scope` text;--> statement-breakpoint
ALTER TABLE `tags` ADD `outlined` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `tags` ADD `archived_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `tags_scope_name_unique` ON `tags` (`scope`,`name`) WHERE "tags"."archived_at" is null;