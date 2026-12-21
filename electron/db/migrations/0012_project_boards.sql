ALTER TABLE projects ADD COLUMN boards text NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN board_id text NOT NULL DEFAULT 'main';
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN lane_id text;
