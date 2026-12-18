ALTER TABLE "vendor_contacts" ADD COLUMN "text_ok_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vendor_contacts" ADD COLUMN "by_vendor" boolean DEFAULT false NOT NULL;