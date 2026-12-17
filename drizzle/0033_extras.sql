ALTER TABLE "organizations" ADD COLUMN "extras" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
UPDATE "organizations" o SET "extras" = (
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (
    SELECT 'thermostats' AS x WHERE EXISTS (SELECT 1 FROM "thermostats" t WHERE t."org_id" = o."id") OR EXISTS (SELECT 1 FROM "integrations" i WHERE i."org_id" = o."id")
    UNION ALL
    SELECT 'utilities' AS x WHERE EXISTS (SELECT 1 FROM "utility_accounts" u WHERE u."org_id" = o."id")
  ) s
);
