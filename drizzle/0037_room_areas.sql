ALTER TABLE "locations" ADD COLUMN "area_map_id" uuid;--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "area" jsonb;--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_area_map_id_site_maps_id_fk" FOREIGN KEY ("area_map_id") REFERENCES "public"."site_maps"("id") ON DELETE set null ON UPDATE no action;