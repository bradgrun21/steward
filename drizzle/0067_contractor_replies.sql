-- Private inbound ledger. A reply has no tenant until the job is identified.
CREATE TABLE "contractor_replies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "provider_id" text NOT NULL,
  "phone" text NOT NULL,
  "body" text NOT NULL,
  "photos" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "org_id" uuid REFERENCES "organizations"("id") ON DELETE CASCADE,
  "work_order_id" uuid REFERENCES "work_orders"("id") ON DELETE CASCADE,
  "vendor_id" uuid,
  "tech_id" uuid,
  "sender" text NOT NULL DEFAULT '',
  "reason" text NOT NULL DEFAULT '',
  "candidates" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "insight" jsonb NOT NULL,
  "received_at" timestamptz NOT NULL DEFAULT clock_timestamp(),
  "reviewed_at" timestamptz,
  "resolved_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  CONSTRAINT "reply_scope" CHECK (("org_id" IS NULL) = ("work_order_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_replies_provider_idx" ON "contractor_replies" ("provider_id");
--> statement-breakpoint
CREATE INDEX "contractor_replies_work_idx" ON "contractor_replies" ("work_order_id", "received_at");
--> statement-breakpoint
CREATE INDEX "contractor_replies_review_idx" ON "contractor_replies" ("reviewed_at");
