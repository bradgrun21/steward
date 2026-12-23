import { z } from "zod";
import { str } from "./form";
import { toE164 } from "./sms";

export function requester(fd: FormData) {
  const reporterName = str(fd, "requester", 120) || null;
  const reporterEmail = str(fd, "email", 254) || null;
  const raw = str(fd, "phone", 40);
  const reporterContact = toE164(raw);
  const reporterSmsConsent = fd.has("consent");
  if (reporterEmail && !z.email().safeParse(reporterEmail).success) return null;
  if ((raw || reporterSmsConsent) && !reporterContact) return null;
  return { reporterName, reporterEmail, reporterContact, reporterSmsConsent };
}
