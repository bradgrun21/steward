CREATE TABLE "site_maps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"image" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "focus_items" ADD COLUMN "vendor_done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "focus_items" ADD COLUMN "pin_map_id" uuid;--> statement-breakpoint
ALTER TABLE "focus_items" ADD COLUMN "pin_x" double precision;--> statement-breakpoint
ALTER TABLE "focus_items" ADD COLUMN "pin_y" double precision;--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "list_token" text;--> statement-breakpoint
ALTER TABLE "walkthrough_items" ADD COLUMN "pm_task_id" uuid;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "pin_map_id" uuid;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "pin_x" double precision;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "pin_y" double precision;--> statement-breakpoint
ALTER TABLE "site_maps" ADD CONSTRAINT "site_maps_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_maps_org_idx" ON "site_maps" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "focus_items" ADD CONSTRAINT "focus_items_pin_map_id_site_maps_id_fk" FOREIGN KEY ("pin_map_id") REFERENCES "public"."site_maps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "walkthrough_items" ADD CONSTRAINT "walkthrough_items_pm_task_id_pm_tasks_id_fk" FOREIGN KEY ("pm_task_id") REFERENCES "public"."pm_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_pin_map_id_site_maps_id_fk" FOREIGN KEY ("pin_map_id") REFERENCES "public"."site_maps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vendors_list_token_idx" ON "vendors" USING btree ("list_token");