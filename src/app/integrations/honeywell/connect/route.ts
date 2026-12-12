import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { authorizeUrl, honeywellConfigured } from "@/lib/honeywell";

// Step 1 of "Connect Honeywell": send the admin to Honeywell to approve access.
export async function GET() {
  const base = await baseUrl();
  const session = await getSession();
  if (!session) return NextResponse.redirect(`${base}/login`);
  if (session.user.role !== "admin" || !honeywellConfigured()) return NextResponse.redirect(`${base}/thermostats`);
  // The state value proves the reply in step 2 belongs to this browser.
  const state = crypto.randomBytes(24).toString("base64url");
  (await cookies()).set("hw_state", state, { httpOnly: true, sameSite: "lax", path: "/integrations/honeywell", maxAge: 600 });
  return NextResponse.redirect(authorizeUrl(base, state));
}
