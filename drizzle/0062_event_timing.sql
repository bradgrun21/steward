ALTER TABLE event_tasks ADD COLUMN schedule_key text, ADD COLUMN relative_minutes integer;
--> statement-breakpoint
CREATE UNIQUE INDEX event_schedule_once ON event_tasks(plan_id,schedule_key);
