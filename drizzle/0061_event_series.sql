ALTER TABLE event_tasks ADD COLUMN copied_from uuid;
--> statement-breakpoint
CREATE UNIQUE INDEX event_copy_once ON event_tasks(plan_id, copied_from);
--> statement-breakpoint
CREATE TABLE event_rules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 series text NOT NULL,
 since timestamptz,
 payload jsonb NOT NULL,
 applied jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX event_rules_series ON event_rules(org_id,series);
