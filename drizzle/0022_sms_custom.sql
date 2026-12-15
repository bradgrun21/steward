ALTER TABLE "organizations" ADD COLUMN "sms_name" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "sms_templates" jsonb DEFAULT '{}'::jsonb NOT NULL;