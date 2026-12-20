ALTER TABLE "assets" ADD COLUMN "estimated_original_cents" integer;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "applied_research" jsonb DEFAULT '[]'::jsonb NOT NULL;