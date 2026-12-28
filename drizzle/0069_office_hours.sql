CREATE TABLE "office_hours" (
  "org_id" uuid PRIMARY KEY REFERENCES "organizations"("id") ON DELETE CASCADE,
  "revision" uuid NOT NULL DEFAULT gen_random_uuid(),
  "settings" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "office_reviews" (
  "org_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "key" text NOT NULL,
  "day" date NOT NULL,
  "state" text NOT NULL,
  "actor" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "office_review_state" CHECK ("state" IN ('contacted','access','sending','sent','uncertain','verified'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "office_review_once" ON "office_reviews" ("org_id","key");
--> statement-breakpoint
CREATE INDEX "office_review_day" ON "office_reviews" ("org_id","day");
