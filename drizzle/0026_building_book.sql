CREATE TABLE "book_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"location_id" uuid,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_date" date,
	"due_date" date,
	"notes" text,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pin_map_id" uuid,
	"pin_x" double precision,
	"pin_y" double precision,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "book_items" ADD CONSTRAINT "book_items_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_items" ADD CONSTRAINT "book_items_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_items" ADD CONSTRAINT "book_items_pin_map_id_site_maps_id_fk" FOREIGN KEY ("pin_map_id") REFERENCES "public"."site_maps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_items" ADD CONSTRAINT "book_items_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_items_org_idx" ON "book_items" USING btree ("org_id","kind");--> statement-breakpoint
CREATE INDEX "book_items_location_idx" ON "book_items" USING btree ("location_id");