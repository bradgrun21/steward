ALTER TABLE "thermostats" ADD COLUMN "manual" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "thermostats" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "thermostats" ADD COLUMN "photo" text;--> statement-breakpoint
ALTER TABLE "thermostats" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "thermostats" ADD CONSTRAINT "thermostats_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE set null ON UPDATE no action;