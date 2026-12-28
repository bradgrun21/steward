import { after } from "next/server";
import { inboundConfigured, takeEmail } from "@/lib/inbound";
import { validSignature } from "@/lib/inbound-mail";
import { processWaitingInvoices } from "@/lib/invoice-intake";

// The mail service calls this address when an email arrives at one of our
// invoice addresses. Anything not signed with our secret is turned away. The
// message itself is then fetched from the mail service, so nothing in the
// delivery is trusted beyond the message's id.

export async function POST(req: Request) {
  if (!inboundConfigured()) return new Response("Not set up", { status: 404 });
  const body = await req.text();
  const ok = validSignature(process.env.RESEND_WEBHOOK_SECRET!, { id: req.headers.get("svix-id"), timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature") }, body);
  if (!ok) return new Response("Forbidden", { status: 403 });
  let event: { type?: string; data?: { email_id?: string } };
  try {
    event = JSON.parse(body);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  if (event.type !== "email.received" || !event.data?.email_id) return Response.json({ ok: true });
  try {
    const result = await takeEmail(String(event.data.email_id));
    // The files are durable. Don't hold the webhook open for AI extraction.
    if (result.kept) after(() => processWaitingInvoices());
    return Response.json({ ok: true, ...result });
  } catch {
    console.error("Incoming email could not be saved. Requesting redelivery.");
    // ask the mail service to try again later
    return new Response("Try again", { status: 500 });
  }
}
