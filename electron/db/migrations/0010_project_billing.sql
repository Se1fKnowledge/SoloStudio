ALTER TABLE projects ADD COLUMN planned_minutes integer;
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN included_in_fee integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE report_charges (
  charge_key text PRIMARY KEY NOT NULL,
  report_id text NOT NULL REFERENCES reports(id) ON DELETE CASCADE
);
