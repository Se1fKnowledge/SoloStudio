ALTER TABLE `tasks` ADD `plan_order` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
-- Сохраняем прежний вид плана один раз. В дальнейшем у Ганта свой порядок.
WITH positions AS (
  SELECT id, row_number() OVER (
    PARTITION BY project_id ORDER BY board_order, created_at, rowid
  ) - 1 AS position
  FROM tasks
)
UPDATE tasks SET plan_order = positions.position
FROM positions WHERE tasks.id = positions.id;
