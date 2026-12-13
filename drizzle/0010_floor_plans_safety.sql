CREATE TABLE "map_markers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"map_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "site_maps" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "site_maps" ADD COLUMN "floor" text;--> statement-breakpoint
ALTER TABLE "map_markers" ADD CONSTRAINT "map_markers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "map_markers" ADD CONSTRAINT "map_markers_map_id_site_maps_id_fk" FOREIGN KEY ("map_id") REFERENCES "public"."site_maps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "map_markers_org_idx" ON "map_markers" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "site_maps" ADD CONSTRAINT "site_maps_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE set null ON UPDATE no action;