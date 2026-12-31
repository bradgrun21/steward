ALTER TABLE "work_orders"
  ADD COLUMN "invoice_accounting" text,
  ADD COLUMN "invoice_multiple_locations" boolean NOT NULL DEFAULT false,
  ADD COLUMN "invoice_revision" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "bill_drafts" ADD COLUMN "revision" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "invoice_fingerprint" text;
--> statement-breakpoint
ALTER TABLE "inbound_files"
  ADD COLUMN "read_error" text,
  ADD COLUMN "started_at" timestamp with time zone,
  ADD COLUMN "ready_at" timestamp with time zone,
  ADD COLUMN "draft_count" integer NOT NULL DEFAULT 0,
  ADD COLUMN "recorded_count" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE "invoice_receipts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "email_id" text NOT NULL,
  "sender" text NOT NULL,
  "subject" text NOT NULL,
  "issues" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "finished_at" timestamp with time zone,
  UNIQUE ("org_id","email_id")
);
--> statement-breakpoint
CREATE INDEX "invoice_receipts_latest" ON "invoice_receipts" ("org_id","created_at");
--> statement-breakpoint
CREATE TABLE "invoice_exports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "entries" jsonb NOT NULL,
  "cents" bigint NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "confirmed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "invoice_exports_lookup" ON "invoice_exports" ("org_id","user_id","created_at");
