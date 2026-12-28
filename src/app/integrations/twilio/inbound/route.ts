import { after } from "next/server";
import { baseUrl } from "@/lib/base-url";
import { receiveText } from "@/lib/inbox";
import { validTwilioSignature } from "@/lib/sms";

// Twilio calls this address whenever someone texts the Steward number.
// Anything not signed by Twilio is turned away. What happens to a genuine
// message is decided in lib/inbox.

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") params[k] = v;
  const base = await baseUrl();
  if (!validTwilioSignature(`${base}/integrations/twilio/inbound`, params, req.headers.get("x-twilio-signature"))) {
    return new Response("Forbidden", { status: 403 });
  }
  let reply: string | null = null;
  try {
    reply = await receiveText(params, base, work => after(work));
  } catch {
    console.error("Incoming text could not be recorded");
    return new Response("Try again", { status: 503 });
  }
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${reply ? `<Message>${xml(reply)}</Message>` : ""}</Response>`, {
    headers: { "Content-Type": "text/xml" },
  });
}
