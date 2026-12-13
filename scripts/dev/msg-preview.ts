import { isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { reminderMessage } from "@/lib/reminders";
(async () => {
  const db = await getDb();
  const [wo] = await db.select().from(schema.workOrders).where(isNotNull(schema.workOrders.reminderDays));
  const [org] = await db.select().from(schema.organizations);
  const m = await reminderMessage(org, wo, "https://your-site.example");
  console.log("SUBJECT:", m.subject, "\n\n" + m.text.replace(/\/v\/[\w-]+/, "/v/…"));
  process.exit(0);
})();
