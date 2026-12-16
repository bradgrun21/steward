CREATE TABLE "location_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pin_map_id" uuid,
	"pin_x" double precision,
	"pin_y" double precision,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "details" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "pm_tasks" ADD COLUMN "photo" text;--> statement-breakpoint
ALTER TABLE "thermostats" ADD COLUMN "manual" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "thermostats" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "thermostats" ADD COLUMN "photo" text;--> statement-breakpoint
ALTER TABLE "thermostats" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "location_notes" ADD CONSTRAINT "location_notes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_notes" ADD CONSTRAINT "location_notes_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_notes" ADD CONSTRAINT "location_notes_pin_map_id_site_maps_id_fk" FOREIGN KEY ("pin_map_id") REFERENCES "public"."site_maps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_notes" ADD CONSTRAINT "location_notes_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "location_notes_location_idx" ON "location_notes" USING btree ("location_id");--> statement-breakpoint
CREATE INDEX "location_notes_org_idx" ON "location_notes" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "thermostats" ADD CONSTRAINT "thermostats_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE set null ON UPDATE no action;