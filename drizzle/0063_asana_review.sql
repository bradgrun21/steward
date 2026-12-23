ALTER TABLE "asana_items" ADD COLUMN "approval" jsonb;
--> statement-breakpoint
ALTER TABLE "event_tasks" ADD COLUMN "category" text;
--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "asana_item_id" uuid UNIQUE;
--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "reporter_email" text;
