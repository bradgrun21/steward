CREATE TABLE "scheduled_text_edits" (
	"org_id" uuid NOT NULL,
	"occurrence_id" text NOT NULL,
	"day" date NOT NULL,
	"body" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"editor_id" uuid,
	CONSTRAINT "scheduled_text_body_length" CHECK (char_length("scheduled_text_edits"."body") BETWEEN 1 AND 480)
);
--> statement-breakpoint
ALTER TABLE "scheduled_text_edits" ADD CONSTRAINT "scheduled_text_edits_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_text_edits" ADD CONSTRAINT "scheduled_text_edits_editor_id_users_id_fk" FOREIGN KEY ("editor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scheduled_text_occurrence_idx" ON "scheduled_text_edits" USING btree ("org_id","occurrence_id");