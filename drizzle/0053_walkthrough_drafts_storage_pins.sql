ALTER TABLE "storage_places" ADD COLUMN "pin_map_id" uuid;--> statement-breakpoint
ALTER TABLE "storage_places" ADD COLUMN "pin_x" double precision;--> statement-breakpoint
ALTER TABLE "storage_places" ADD COLUMN "pin_y" double precision;--> statement-breakpoint
ALTER TABLE "walkthrough_items" ADD COLUMN "title" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "walkthrough_items" ADD COLUMN "priority" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "walkthrough_items" ADD COLUMN "assigned_to_id" uuid;--> statement-breakpoint
ALTER TABLE "walkthrough_items" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "walkthrough_items" ADD COLUMN "due_date" date;--> statement-breakpoint
ALTER TABLE "walkthrough_items" ADD COLUMN "draft_flags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_places" ADD CONSTRAINT "storage_places_pin_map_id_site_maps_id_fk" FOREIGN KEY ("pin_map_id") REFERENCES "public"."site_maps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "walkthrough_items" ADD CONSTRAINT "walkthrough_items_assigned_to_id_users_id_fk" FOREIGN KEY ("assigned_to_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;