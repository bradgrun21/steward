CREATE TABLE "invoice_line_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"work_order_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"share_cents" integer
);
--> statement-breakpoint
ALTER TABLE "invoice_line_assets" ADD CONSTRAINT "invoice_line_assets_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_assets" ADD CONSTRAINT "invoice_line_assets_line_id_invoice_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."invoice_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_assets" ADD CONSTRAINT "invoice_line_assets_work_order_id_work_orders_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_assets" ADD CONSTRAINT "invoice_line_assets_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_line_assets_line_idx" ON "invoice_line_assets" USING btree ("line_id");--> statement-breakpoint
CREATE INDEX "invoice_line_assets_asset_idx" ON "invoice_line_assets" USING btree ("asset_id");