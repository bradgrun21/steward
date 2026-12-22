CREATE TABLE "scheduled_deliveries" (
	"org_id" uuid NOT NULL,
	"delivery_key" text NOT NULL,
	"day" date NOT NULL,
	"state" text DEFAULT 'sending' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scheduled_delivery_state" CHECK ("scheduled_deliveries"."state" IN ('sending', 'sent', 'uncertain'))
);
--> statement-breakpoint
CREATE TABLE "scheduled_email_edits" (
	"org_id" uuid NOT NULL,
	"occurrence_id" text NOT NULL,
	"day" date NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"editor_id" uuid
);
--> statement-breakpoint
ALTER TABLE "scheduled_deliveries" ADD CONSTRAINT "scheduled_deliveries_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_email_edits" ADD CONSTRAINT "scheduled_email_edits_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_email_edits" ADD CONSTRAINT "scheduled_email_edits_editor_id_users_id_fk" FOREIGN KEY ("editor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scheduled_delivery_key_idx" ON "scheduled_deliveries" USING btree ("org_id","delivery_key");--> statement-breakpoint
CREATE UNIQUE INDEX "scheduled_email_occurrence_idx" ON "scheduled_email_edits" USING btree ("org_id","occurrence_id");