import type { MailContent } from "./scheduled-store";

const labels = (s: string) => (s.match(/\[link \d+\]/g) ?? []).sort().join(" ");
export function emailProblem(body: MailContent, original: MailContent): string | null {
  if (!body || typeof body.subject !== "string" || typeof body.text !== "string" ||
    !body.subject.trim() || !body.text.trim()) return "Enter a subject and a message.";
  if (body.subject.length > 200 || body.text.length > 30000) return "Use up to 200 characters for the subject and 30,000 for the message.";
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(body.subject) || /\p{Cc}/u.test(body.text.replace(/\r?\n|\t/g, "")))
    return "Use a single line for the subject and plain text for the message.";
  if (labels(body.subject) || labels(body.text) !== labels(original.text))
    return "Keep each original link label exactly once in the message.";
  return null;
}
