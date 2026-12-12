import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { connect, honeywellConfigured, syncOrg } from "@/lib/honeywell";

// Step 2: Honeywell sends the admin back here with a one-time code.
export async function GET(req: Request) {
  const base = await baseUrl();
  const session = await getSession();
  if (!session) return NextResponse.redirect(`${base}/login`);
  const fail = (why: string) => NextResponse.redirect(`${base}/thermostats?error=${why}`);
  if (session.user.role !== "admin" || !honeywellConfigured()) return fail("not-allowed");

  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const jar = await cookies();
  const expected = jar.get("hw_state")?.value;
  jar.delete({ name: "hw_state", path: "/integrations/honeywell" });
  if (!code || !state || !expected || state !== expected) return fail("denied");
  try {
    await connect(session.org.id, code, base);
    await syncOrg(session.org, base);
  } catch (e) {
    console.error("Honeywell connect failed:", (e as Error).message);
    return fail("failed");
  }
  return NextResponse.redirect(`${base}/thermostats`);
}
