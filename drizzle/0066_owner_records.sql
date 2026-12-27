CREATE TABLE "owner_records" (
  "org_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "record_key" text NOT NULL,
  "revision" integer DEFAULT 1 NOT NULL,
  "content" jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "owner_records_key" ON "owner_records" ("org_id", "owner_id", "record_key");
--> statement-breakpoint
CREATE TABLE "owner_binding" (
  "singleton" boolean PRIMARY KEY DEFAULT true CONSTRAINT "single_owner" CHECK ("singleton"),
  "org_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE
);
--> statement-breakpoint
-- Pin the existing single administrator once. A future admin grant cannot
-- inherit the desk. An unconfigured or ambiguous installation stays closed.
INSERT INTO "owner_binding" ("org_id", "owner_id")
SELECT "org_id", "id" FROM "users"
WHERE "site_admin" AND "active" AND "role" = 'admin'
AND (SELECT count(*) FROM "users" WHERE "site_admin") = 1;
