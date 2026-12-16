import { baseUrl } from "@/lib/base-url";
import { LEGAL } from "@/lib/legal";
import { smsConfigured, toE164 } from "@/lib/sms";
import { contactCard } from "@/lib/text-signs";

// The maintenance texting number as a contact card. Opening it on a phone
// offers to add it to contacts, so replies show a name instead of a number.
export async function GET() {
  const number = smsConfigured() ? toE164(process.env.TWILIO_PHONE_NUMBER) : null;
  if (!number) return new Response("Not found", { status: 404 });
  const name = `${LEGAL.brand.replace(/,?\s+(LLC|Inc\.?|L\.L\.C\.)$/i, "")} Maintenance`;
  return new Response(contactCard(name, LEGAL.brand, number, `${await baseUrl()}/txt`), {
    headers: { "Content-Type": "text/vcard; charset=utf-8", "Content-Disposition": 'inline; filename="maintenance.vcf"', "Cache-Control": "no-store" },
  });
}
