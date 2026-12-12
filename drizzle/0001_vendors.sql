CREATE TABLE "vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"trades" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"site_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"contact_name" text,
	"email" text,
	"phone" text,
	"notes" text,
	"preferred" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "auto_dispatch" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "default_nte" integer;--> statement-breakpoint
ALTER TABLE "pm_tasks" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "vendor_id" uuid;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "vendor_token" text;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "vendor_status" text;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "dispatched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "scheduled_for" text;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "nte" integer;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "invoice_amount" integer;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "vendor_notes" text;--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendors_org_idx" ON "vendors" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "work_orders_vendor_token_idx" ON "work_orders" USING btree ("vendor_token");--> statement-breakpoint
UPDATE "work_orders" SET "category" = "assets"."category" FROM "assets" WHERE "work_orders"."asset_id" = "assets"."id" AND "work_orders"."category" IS NULL;