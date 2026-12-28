import { z } from "zod";
import { createHash } from "node:crypto";
import { officeDraft, type OfficeConflict } from "./office-conflicts";
import { emailProblem } from "./mail-content";
import { emailConfigured, sendEmailStatus } from "./notify";
import { finishReview, officeConflicts, setReview, type ReviewRow } from "./office-store";

export function reviewVersion(name: string, row: OfficeConflict) {
  return createHash("sha256").update(JSON.stringify([
    row.key, row.vendor, row.title, row.scheduled, officeDraft(name, row),
  ])).digest("hex");
}

export function officeRecipient(row: OfficeConflict) {
  if (row.issue.reason === "location") return null;
  return z.email().safeParse(row.vendor.email?.trim()).data ?? null;
}

const stale = { error: "The visit, hours or contact changed. Refresh and review this visit again." };

export async function reviewVisit(org: {id: string; name: string}, actor: string, today: string, fd: FormData) {
  const key = fd.get("key"), action = fd.get("action");
  if (typeof key !== "string" || !/^[0-9a-f]{64}$/.test(key)) return stale;
  const row = (await officeConflicts(org.id, today)).find(item => item.key === key);
  if (!row || reviewVersion(org.name, row) !== fd.get("version") || (row.state ?? "") !== fd.get("state")) return stale;
  if (action === "undo" || action === "contacted" || action === "access" || action === "verified") {
    if (!await setReview(org.id, actor, row, action)) return stale;
    return { ok: action === "undo" ? "Reopened for review." : "Visit updated." };
  }
  if (action !== "email" || row.state || fd.get("approve") !== "yes") return { error: "Review and approve the email first." };
  const to = officeRecipient(row);
  if (!to || !emailConfigured()) return { error: "Email is unavailable. Contact the vendor directly." };
  const subject = fd.get("subject"), text = fd.get("text");
  if (typeof subject !== "string" || typeof text !== "string") return { error: "Enter a subject and message." };
  const problem = emailProblem({ subject, text }, officeDraft(org.name, row));
  if (problem) return { error: problem };
  if (!await setReview(org.id, actor, row, "sending")) return stale;

  // A second check after acquiring the claim closes the race with a calendar
  // edit or a reassignment that landed while the request waited for the DB.
  const current = (await officeConflicts(org.id, today)).find(item => item.key === key);
  if (!current || current.state !== "sending" || reviewVersion(org.name, current) !== fd.get("version")) {
    await finishReview(org.id, key, "failed");
    return stale;
  }
  const state = await sendEmailStatus({ to, subject, text });
  await finishReview(org.id, key, state);
  if (state === "failed") return { error: "The email wasn’t sent. Check the address or call the vendor." };
  if (state === "uncertain") return { error: "Delivery is uncertain. Verify directly before contacting the vendor again." };
  return { ok: "Email sent." };
}

export function reviewLabel(state: ReviewRow["state"]) {
  switch (state) {
    case "access": return "Access arranged";
    case "contacted": return "Contacted directly";
    case "verified": return "Verified directly";
    case "sent": return "Email sent";
    case "sending": return "Email pending";
    case "uncertain": return "Delivery uncertain";
    default: return "Needs review";
  }
}
