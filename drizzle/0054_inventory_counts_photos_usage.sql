CREATE TABLE "inventory_stock" (
	"org_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"building_id" uuid NOT NULL,
	"storage_id" uuid,
	"spot" text NOT NULL,
	"quantity" integer,
	CONSTRAINT "stock_count_range" CHECK ("inventory_stock"."quantity" BETWEEN 0 AND 999999)
);
--> statement-breakpoint
CREATE TABLE "inventory_uses" (
	"org_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_entries" ADD COLUMN "quantity" integer;--> statement-breakpoint
ALTER TABLE "inventory_entries" ADD COLUMN "unit" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_entries" ADD COLUMN "purchase_urls" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_entries" ADD COLUMN "photo" text;--> statement-breakpoint
ALTER TABLE "inventory_entries" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_stock" ADD CONSTRAINT "inventory_stock_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_stock" ADD CONSTRAINT "inventory_stock_item_id_inventory_entries_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_stock" ADD CONSTRAINT "inventory_stock_building_id_locations_id_fk" FOREIGN KEY ("building_id") REFERENCES "public"."locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_stock" ADD CONSTRAINT "inventory_stock_storage_id_storage_places_id_fk" FOREIGN KEY ("storage_id") REFERENCES "public"."storage_places"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_uses" ADD CONSTRAINT "inventory_uses_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_uses" ADD CONSTRAINT "inventory_uses_item_id_inventory_entries_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_uses" ADD CONSTRAINT "inventory_uses_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_stock_item_idx" ON "inventory_stock" USING btree ("org_id","item_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_uses_idx" ON "inventory_uses" USING btree ("org_id","item_id","location_id");--> statement-breakpoint
ALTER TABLE "inventory_entries" ADD CONSTRAINT "inventory_count_range" CHECK ("inventory_entries"."quantity" BETWEEN 0 AND 999999);