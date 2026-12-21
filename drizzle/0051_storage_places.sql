CREATE TABLE "storage_places" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"name" text NOT NULL,
	"normalized" text NOT NULL,
	"proposed_by" uuid NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_entries" ADD COLUMN "storage_id" uuid;--> statement-breakpoint
ALTER TABLE "storage_places" ADD CONSTRAINT "storage_places_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storage_places" ADD CONSTRAINT "storage_places_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "storage_location_name_idx" ON "storage_places" USING btree ("org_id","location_id","normalized");--> statement-breakpoint
ALTER TABLE "inventory_entries" ADD CONSTRAINT "inventory_entries_storage_id_storage_places_id_fk" FOREIGN KEY ("storage_id") REFERENCES "public"."storage_places"("id") ON DELETE restrict ON UPDATE no action;