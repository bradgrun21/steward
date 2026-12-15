import { baseUrl } from "@/lib/base-url";
import { recordOptOut, validTwilioSignature } from "@/lib/sms";

// Twilio calls this address whenever someone texts the Steward number.
// For now it does one job: when a person replies STOP, their consent is
// cleared so no more texts are attempted. Twilio itself sends the STOP and
// HELP replies. Anything not signed by Twilio is turned away.

const STOP_WORDS = new Set(["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "revoke", "optout"]);

const EMPTY = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") params[k] = v;
  const url = `${await baseUrl()}/integrations/twilio/inbound`;
  if (!validTwilioSignature(url, params, req.headers.get("x-twilio-signature"))) {
    return new Response("Forbidden", { status: 403 });
  }
  const word = (params.Body ?? "").trim().toLowerCase().replace(/[^a-z]/g, "");
  if (params.OptOutType === "STOP" || STOP_WORDS.has(word)) await recordOptOut(params.From ?? "");
  return new Response(EMPTY, { headers: { "Content-Type": "text/xml" } });
}
