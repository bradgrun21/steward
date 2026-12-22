import { readScheduledEdits } from "./scheduled-edits";
import { customSms, type ScheduledSms } from "./scheduled-sms";

/** Resolve edits only for an automatic send. Keep the live template when unedited. */
export async function scheduledBody(orgId: string, template: ScheduledSms, link: string | null, original: string) {
  const edit = (await readScheduledEdits(orgId, [template.id])).get(template.id);
  return edit === undefined ? original : customSms(template, edit, link);
}
