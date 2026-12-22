CREATE TABLE event_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key text NOT NULL, title text NOT NULL, location text NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'
);
--> statement-breakpoint
CREATE UNIQUE INDEX event_plan_occurrence ON event_plans (org_id, key);
--> statement-breakpoint
CREATE TABLE event_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES event_plans(id) ON DELETE CASCADE,
  title text NOT NULL, teardown boolean NOT NULL DEFAULT false,
  assigned_to_id uuid REFERENCES users(id) ON DELETE SET NULL,
  due date, done boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX event_tasks_org_plan ON event_tasks(org_id, plan_id);
