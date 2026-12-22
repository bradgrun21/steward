CREATE TABLE asana_connections (
  org_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  owner uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  secret text NOT NULL, account text NOT NULL, actor text NOT NULL,
  workspace text NOT NULL, workspace_name text NOT NULL, rules jsonb NOT NULL,
  last_sync timestamptz, warning text
);
--> statement-breakpoint
CREATE TABLE asana_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  workspace text NOT NULL, gid text NOT NULL, data jsonb NOT NULL,
  task_id uuid UNIQUE REFERENCES event_tasks(id) ON DELETE SET NULL,
  dismissed boolean NOT NULL DEFAULT false, refreshed timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX asana_task_source ON asana_items(org_id, workspace, gid);
