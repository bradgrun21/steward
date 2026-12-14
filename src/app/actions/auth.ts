"use server";

import bcrypt from "bcryptjs";
import { count, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { createSession, destroySession } from "@/lib/auth";
import { rateLimited, str, type ActionState } from "@/lib/form";

const { users, organizations } = schema;

let dummyHash: string | undefined;

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "org"
  );
}

export async function signup(_prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("signup", 10, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const orgName = str(fd, "orgName", 120);
  const name = str(fd, "name", 120);
  const email = str(fd, "email", 200).toLowerCase();
  const password = String(fd.get("password") ?? "");
  const timezone = str(fd, "timezone", 60) || "America/Chicago";
  if (!orgName || !name) return { error: "Enter your name and your organization's name." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Enter a valid email address." };
  if (password.length < 10) return { error: "Use a password of at least 10 characters." };

  const db = await getDb();
  // Sign-up is by invitation. This form only works once, for the person setting the site up.
  const [{ n }] = await db.select({ n: count() }).from(users);
  if (n > 0) return { error: "New accounts are by invitation only. Ask your admin for an invite link." };

  let slug = slugify(orgName);
  for (let i = 2; ; i++) {
    const taken = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.slug, slug)).limit(1);
    if (!taken.length) break;
    slug = `${slugify(orgName)}-${i}`;
  }
  const passwordHash = await bcrypt.hash(password, 11);
  const created = await db.transaction(async (tx) => {
    const [org] = await tx.insert(organizations).values({ name: orgName, slug, timezone }).returning();
    const [user] = await tx
      .insert(users)
      .values({ orgId: org.id, name, email, passwordHash, role: "admin", siteAdmin: true })
      .returning();
    return user;
  });
  await createSession(created);
  redirect("/dashboard");
}

export async function login(_prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("login", 10, 15 * 60 * 1000)) return { error: "Too many attempts. Try again in 15 minutes." };
  const email = str(fd, "email", 200).toLowerCase();
  const password = String(fd.get("password") ?? "");
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  // Compare against a dummy hash when the user is unknown so timing is similar.
  const hash = user?.passwordHash ?? (dummyHash ??= await bcrypt.hash("not-a-real-password", 11));
  const ok = await bcrypt.compare(password, hash);
  if (!user || !ok || !user.active) return { error: "That email and password don't match." };
  await createSession(user);
  redirect("/dashboard");
}

export async function logout() {
  await destroySession();
  redirect("/login");
}
