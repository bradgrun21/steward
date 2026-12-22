CREATE TABLE "facility_guides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"location_id" uuid,
	"asset_id" uuid,
	"draft" jsonb NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"replaces" uuid,
	"proposed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"archived_by" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "facility_guides_one_target" CHECK (("facility_guides"."location_id" IS NULL) <> ("facility_guides"."asset_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "facility_guides" ADD CONSTRAINT "facility_guides_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_guides" ADD CONSTRAINT "facility_guides_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_guides" ADD CONSTRAINT "facility_guides_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_guides" ADD CONSTRAINT "facility_guides_replaces_facility_guides_id_fk" FOREIGN KEY ("replaces") REFERENCES "public"."facility_guides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_guides" ADD CONSTRAINT "facility_guides_proposed_by_users_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_guides" ADD CONSTRAINT "facility_guides_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_guides" ADD CONSTRAINT "facility_guides_archived_by_users_id_fk" FOREIGN KEY ("archived_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "facility_guides_location_idx" ON "facility_guides" USING btree ("org_id","location_id","state");--> statement-breakpoint
CREATE INDEX "facility_guides_asset_idx" ON "facility_guides" USING btree ("org_id","asset_id","state");