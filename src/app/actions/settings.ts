"use server";

import bcrypt from "bcryptjs";
import { and, count, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin, requireSession } from "@/lib/auth";
import { int, oneOf, str, type ActionState } from "@/lib/form";
import { ownedId } from "@/lib/queries";

const { locations, users, organizations, assets } = schema;

export async function addLocation(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireSession();
  const name = str(fd, "name", 120);
  if (!name) return { error: "Enter a name." };
  const parentId = await ownedId(locations, org.id, str(fd, "parentId"));
  const db = await getDb();
  await db.insert(locations).values({ orgId: org.id, name, parentId });
  revalidatePath("/", "layout");
  return { ok: `Added ${name}` };
}

export async function deleteLocation(id: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireSession();
  const db = await getDb();
  const [{ n: rooms }] = await db
    .select({ n: count() })
    .from(locations)
    .where(and(eq(locations.parentId, id), eq(locations.orgId, org.id)));
  if (rooms > 0) return { error: "Remove the rooms inside it first." };
  const [{ n: used }] = await db
    .select({ n: count() })
    .from(assets)
    .where(and(eq(assets.locationId, id), eq(assets.orgId, org.id)));
  if (used > 0) return { error: `${used} asset${used === 1 ? " is" : "s are"} still listed here.` };
  await db.delete(locations).where(and(eq(locations.id, id), eq(locations.orgId, org.id)));
  revalidatePath("/", "layout");
  return { ok: "Removed" };
}

export async function updateOrg(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  const name = str(fd, "name", 120);
  const timezone = str(fd, "timezone", 60);
  if (!name) return { error: "Enter the organization's name." };
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    return { error: "That time zone isn't recognized. Use a name like America/Phoenix." };
  }
  const db = await getDb();
  await db
    .update(organizations)
    .set({ name, timezone, autoDispatch: fd.get("autoDispatch") === "on", requireApproval: fd.get("requireApproval") === "on", defaultNte: int(fd, "defaultNte") })
    .where(eq(organizations.id, org.id));
  revalidatePath("/", "layout");
  return { ok: "Saved" };
}

export async function addMember(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  const name = str(fd, "name", 120);
  const email = str(fd, "email", 200).toLowerCase();
  const password = String(fd.get("password") ?? "");
  if (!name) return { error: "Enter their name." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Enter a valid email address." };
  if (password.length < 10) return { error: "Use a starting password of at least 10 characters." };
  const db = await getDb();
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing.length) return { error: "Someone already has an account with that email." };
  await db.insert(users).values({
    orgId: org.id,
    name,
    email,
    passwordHash: await bcrypt.hash(password, 11),
    role: oneOf(fd, "role", ["admin", "staff"] as const, "staff"),
  });
  revalidatePath("/settings");
  return { ok: `Added ${name}. Give them their email and starting password.` };
}

export async function setMemberActive(id: string, active: boolean, _prev: ActionState): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  if (id === user.id) return { error: "You can't remove your own access." };
  const db = await getDb();
  if (!active) {
    const [{ n }] = await db
      .select({ n: count() })
      .from(users)
      .where(and(eq(users.orgId, org.id), eq(users.role, "admin"), eq(users.active, true), ne(users.id, id)));
    if (n === 0) return { error: "At least one admin must remain." };
  }
  await db.update(users).set({ active }).where(and(eq(users.id, id), eq(users.orgId, org.id)));
  revalidatePath("/settings");
  return { ok: active ? "Access restored" : "Access removed" };
}

export async function changePassword(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { user } = await requireSession();
  const current = String(fd.get("current") ?? "");
  const next = String(fd.get("next") ?? "");
  if (!(await bcrypt.compare(current, user.passwordHash))) return { error: "Your current password isn't right." };
  if (next.length < 10) return { error: "Use a new password of at least 10 characters." };
  const db = await getDb();
  await db.update(users).set({ passwordHash: await bcrypt.hash(next, 11) }).where(eq(users.id, user.id));
  return { ok: "Password changed" };
}
