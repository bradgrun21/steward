CREATE TABLE "focus_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"pm_task_id" uuid,
	"work_order_id" uuid,
	"note" text,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"done" boolean DEFAULT false NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pm_tasks" ADD COLUMN "vendor_id" uuid;--> statement-breakpoint
ALTER TABLE "pm_tasks" ADD COLUMN "reminder_days" integer;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "reminder_days" integer;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "reminder_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "focus_items" ADD CONSTRAINT "focus_items_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "focus_items" ADD CONSTRAINT "focus_items_pm_task_id_pm_tasks_id_fk" FOREIGN KEY ("pm_task_id") REFERENCES "public"."pm_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "focus_items" ADD CONSTRAINT "focus_items_work_order_id_work_orders_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "focus_items" ADD CONSTRAINT "focus_items_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "focus_items_task_idx" ON "focus_items" USING btree ("pm_task_id");--> statement-breakpoint
CREATE INDEX "focus_items_wo_idx" ON "focus_items" USING btree ("work_order_id");--> statement-breakpoint
ALTER TABLE "pm_tasks" ADD CONSTRAINT "pm_tasks_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE set null ON UPDATE no action;