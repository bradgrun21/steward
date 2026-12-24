import { createHash, timingSafeEqual } from "node:crypto";

// The private token lives exclusively in the marketing site's secret store.
// This route accepts only authenticated walkthrough and service alerts for a single team inbox.
const tokenFingerprint = Buffer.from("b8c4fd0afd8f7004588ddd04e8b35719fb3de7a1aa1f08e7c4026ca37c4e21dd", "hex");
const inbox = "facilities@grunsolutionstx.com";
const bookings = "https://grun-solutions-facilities.workspace-336229.chatgpt.site/bookings";
const response = (ok: boolean, status: number) =>
  Response.json({ ok }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const auth = request.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ") || auth.length > 160 ||
      !timingSafeEqual(createHash("sha256").update(auth.slice(7)).digest(), tokenFingerprint)) {
    return response(false, 401);
  }
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) return response(false, 503);
  if (Number(request.headers.get("content-length")) > 16384) return response(false, 413);
  const raw = await request.text();
  if (raw.length > 12000) return response(false, 413);
  let data;
  try { data = JSON.parse(raw); } catch { return response(false, 400); }
  if (data?.action === "check") return response(true, 200);
  // A fixed link and a server-generated reference keep details and uploads in the owner dashboard.
  if (data?.action === "service") {
    const id = data.id;
    if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return response(false, 400);
    }
    const ref = "GS-" + id.slice(0,8).toUpperCase();
    const dashboard = new URL("/requests", bookings);
    dashboard.hash = ref;
    const message = [
      "A new one-time service request is ready for review.", "Reference " + ref, "",
      "Sign in as the site owner to see the project, contact details and any photos.",
      dashboard.href
    ].join("\n");
    try {
      const result = await fetch("https://api.resend.com/emails", {
        method: "POST", redirect: "error",
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json",
          "Idempotency-Key": "grun-service-" + id },
        body: JSON.stringify({from, to:[inbox], subject:"Grun service request · " + ref, text:message}),
        signal: AbortSignal.timeout(6000),
      });
      if (result.ok && (await result.json()).id) return response(true, 200);
    } catch { /* The private inbox offers an alert retry. */ }
    return response(false, 502);
  }
  const b = data?.booking;
  if (data?.action !== "book" || !b ||
      ![b.id,b.email,b.company,b.person,b.slot,b.address].every(s => typeof s === "string" &&
        s.length > 0 && s.length <= 200 && !/[\r\n]/.test(s)) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.id) ||
      !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(b.email) ||
      !/^\d{4}-\d{2}-\d{2}T(09|11|14):00$/.test(b.slot) || !Number.isInteger(b.quantity)) {
    return response(false, 400);
  }
  const [date,hour] = b.slot.split("T");
  const when = date+" at "+(hour==="14:00"?"2 PM":hour==="09:00"?"9 AM":"11 AM")+" Central";
  const plan = b.interest === "full" ? "Full management" : b.interest === "preventive" ? "Preventive maintenance" : "Help me choose";
  const text = [
    "Free walkthrough booked · "+when+" · 1 hour", "Reference "+b.id.slice(0,8).toUpperCase(),
    "", "Manage your calendar", bookings, "",
    "Customer-provided details", b.company, b.address, b.person+" · "+b.email,
    "Language · "+(b.language==="es"?"Spanish":"English"), "Locations · "+b.quantity, "Plan · "+plan,
    "", b.note || "", b.brief || ""
  ].join("\n");
  try {
    const sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer "+key, "Content-Type": "application/json",
        "Idempotency-Key": "grun-walkthrough-"+b.id },
      body: JSON.stringify({ from, to:[inbox], subject: "Grun walkthrough · "+when, text, reply_to: b.email }),
      signal: AbortSignal.timeout(6000),
    });
    if (sent.ok && (await sent.json()).id) return response(true, 200);
  } catch { /* The booking stays on the website for manual follow-up. */ }
  return response(false, 502);
}
