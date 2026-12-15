CREATE TABLE "inbound_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"email_id" text NOT NULL,
	"attachment_id" text NOT NULL,
	"stored_name" text NOT NULL,
	"filename" text NOT NULL,
	"from_email" text,
	"subject" text,
	"status" text DEFAULT 'new' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "bills_token" text;--> statement-breakpoint
ALTER TABLE "inbound_files" ADD CONSTRAINT "inbound_files_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_files_attachment_idx" ON "inbound_files" USING btree ("email_id","attachment_id");--> statement-breakpoint
CREATE INDEX "inbound_files_org_idx" ON "inbound_files" USING btree ("org_id","status");--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_bills_token_unique" UNIQUE("bills_token");