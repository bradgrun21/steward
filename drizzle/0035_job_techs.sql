CREATE TABLE "job_techs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"work_order_id" uuid NOT NULL,
	"vendor_id" uuid,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_techs" ADD CONSTRAINT "job_techs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_techs" ADD CONSTRAINT "job_techs_work_order_id_work_orders_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_techs" ADD CONSTRAINT "job_techs_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_techs_wo_idx" ON "job_techs" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX "job_techs_phone_idx" ON "job_techs" USING btree ("phone");--> statement-breakpoint
CREATE UNIQUE INDEX "job_techs_token_idx" ON "job_techs" USING btree ("token");