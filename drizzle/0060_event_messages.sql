ALTER TABLE "organizations" ADD COLUMN "events_token" text UNIQUE;
--> statement-breakpoint
CREATE TABLE "event_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "plan_id" uuid REFERENCES "event_plans"("id") ON DELETE CASCADE,
  "source" text NOT NULL UNIQUE,
  "kind" text NOT NULL,
  "sender" text NOT NULL,
  "subject" text NOT NULL,
  "body" text NOT NULL,
  "state" text NOT NULL DEFAULT 'review',
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "event_messages_review" ON "event_messages" ("org_id","state");
