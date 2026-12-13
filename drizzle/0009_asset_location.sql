ALTER TABLE "assets" ADD COLUMN "pin_map_id" uuid;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "pin_x" double precision;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "pin_y" double precision;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "lat" double precision;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "lng" double precision;--> statement-breakpoint
ALTER TABLE "site_maps" ADD COLUMN "geo" jsonb;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_pin_map_id_site_maps_id_fk" FOREIGN KEY ("pin_map_id") REFERENCES "public"."site_maps"("id") ON DELETE set null ON UPDATE no action;