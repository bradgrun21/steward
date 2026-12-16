// Getting the texting number into people's hands: the link that opens a new
// text, the contact card, and the short code a room's sign puts in the text so
// it reaches the right room (and the right client). Pure.

/** A link that opens the phone's messages app with the number and the first words filled in. */
export function smsLink(number: string, body = ""): string {
  // "?&body=" is the form both iPhone and Android accept
  return `sms:${number}${body ? `?&body=${encodeURIComponent(body)}` : ""}`;
}

/** The short code for a room or building: the start of its id. */
export function placeRef(locationId: string): string {
  return locationId.replace(/-/g, "").slice(0, 6);
}

/** What a room's sign starts the text with: the place, its code, and room to type. */
export function signText(label: string, locationId: string): string {
  return `${label} (ref ${placeRef(locationId)}): `;
}

/** Pulls the room code out of a text. Returns the code and the text without it. */
export function readRef(body: string): { ref: string; rest: string } | null {
  const m = body.match(/\s*\(ref ([0-9a-f]{6})\)/i);
  if (!m) return null;
  return { ref: m[1].toLowerCase(), rest: body.replace(m[0], "").trim() };
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");

/** A contact card a phone can save: the name people will see when a reply comes in. */
export function contactCard(name: string, org: string, number: string, url: string): string {
  return ["BEGIN:VCARD", "VERSION:3.0", `FN:${esc(name)}`, `N:;${esc(name)};;;`, `ORG:${esc(org)}`, `TEL;TYPE=CELL,TEXT:${number}`, `URL:${url}`, `NOTE:${esc("Text a maintenance problem to this number, with a photo if you can.")}`, "END:VCARD", ""].join("\r\n");
}

export function prettyNumber(e164: string): string {
  const d = e164.replace(/\D/g, "").replace(/^1/, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : e164;
}
