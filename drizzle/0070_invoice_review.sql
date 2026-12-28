ALTER TABLE "inbound_files" ADD COLUMN "reading_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "quote_cents" integer;
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "quote_scope" text;
