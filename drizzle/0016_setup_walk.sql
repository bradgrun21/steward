CREATE TABLE "walk_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"walkthrough_id" uuid NOT NULL,
	"section_id" text NOT NULL,
	"item_id" text NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"name" text,
	"result" text,
	"failed_checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"capture" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_done" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"vendor_name" text,
	"later" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text,
	"priority" text,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "features" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "walkthroughs" ADD COLUMN "kind" text DEFAULT 'quick' NOT NULL;--> statement-breakpoint
ALTER TABLE "walkthroughs" ADD COLUMN "checklist_version" text;--> statement-breakpoint
ALTER TABLE "walkthroughs" ADD COLUMN "skipped_sections" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "walk_answers" ADD CONSTRAINT "walk_answers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "walk_answers" ADD CONSTRAINT "walk_answers_walkthrough_id_walkthroughs_id_fk" FOREIGN KEY ("walkthrough_id") REFERENCES "public"."walkthroughs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "walk_answers" ADD CONSTRAINT "walk_answers_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "walk_answers_item_idx" ON "walk_answers" USING btree ("walkthrough_id","item_id","seq");--> statement-breakpoint
CREATE INDEX "walk_answers_org_idx" ON "walk_answers" USING btree ("org_id");