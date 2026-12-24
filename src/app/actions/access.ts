"use server";

import { and, count, eq, ne, sql } from "drizzle-orm";
import { sendSms, WELCOME_SMS } from "@/lib/sms";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { EMAIL_RE, createInvite, createReset, findInvite, findReset, hashPassword } from "@/lib/access";
import { createSession, requireAdmin, requireSiteAdmin } from "@/lib/auth";
import { APP_NAME } from "@/lib/constants";
import { oneOf, rateLimited, str, type ActionState } from "@/lib/form";
import { emailConfigured, sendEmail } from "@/lib/notify";
import { hiddenFromForm } from "@/lib/tabs";

const { users, organizations, invites, passwordResets } = schema;

async function emailTaken(email: string): Promise<boolean> {
  const db = await getDb();
  return (await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1)).length > 0;
}

// ---- invitations ----

export async function invite(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user, siteAdmin } = await requireAdmin();
  const name = str(fd, "name", 120) || null;
  const email = str(fd, "email", 200).toLowerCase();
  const role = oneOf(fd, "role", ["admin", "staff", "client"] as const, "staff");
  if (!EMAIL_RE.test(email)) return { error: "Enter a valid email address." };
  if (await emailTaken(email)) return { error: "Someone already has an account with that email." };
  // the address named as the site's administrator can't be handed out by a client
  if (email === process.env.SITE_ADMIN_EMAIL?.trim().toLowerCase() && !siteAdmin) return { error: "That email address can't be invited." };
  const { link, emailed } = await createInvite({
    orgId: org.id,
    orgName: org.name,
    email,
    name,
    role,
    hiddenTabs: hiddenFromForm(fd),
    canApprove: fd.get("canApprove") === "on",
    invitedById: user.id,
  });
  revalidatePath("/settings");
  return {
    ok: emailed
      ? `Invitation emailed to ${email}. You can also send them this link yourself:`
      : `Send this link to ${email}. It works for 7 days and is shown only once:`,
    link,
  };
}

export async function revokeInvite(id: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireAdmin();
  const db = await getDb();
  await db.delete(invites).where(and(eq(invites.id, id), eq(invites.orgId, org.id)));
  revalidatePath("/settings");
  return { ok: "Invitation cancelled" };
}

export async function acceptInvite(token: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("invite", 20, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const found = await findInvite(token);
  if (!found) return { error: "This invitation is no longer valid. Ask for a new one." };
  const name = str(fd, "name", 120);
  const password = String(fd.get("password") ?? "");
  if (!name) return { error: "Enter your name." };
  if (password.length < 10) return { error: "Use a password of at least 10 characters." };
  if (await emailTaken(found.invite.email)) return { error: "An account with this email already exists. Sign in instead." };
  const phone = str(fd, "phone", 40) || null;
  const smsConsent = fd.get("smsConsent") === "on";
  if (smsConsent && (phone ?? "").replace(/\D/g, "").length < 10)
    return { error: "To get text messages, enter your mobile number with area code. Or untick the text message box." };
  const db = await getDb();
  const passwordHash = await hashPassword(password);
  const created = await db.transaction(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({
        orgId: found.invite.orgId,
        name,
        email: found.invite.email,
        passwordHash,
        role: found.invite.role,
        hiddenTabs: found.invite.hiddenTabs,
        canApprove: found.invite.canApprove,
        phone,
        smsConsentAt: smsConsent ? new Date() : null,
      })
      .returning();
    await tx.update(invites).set({ acceptedAt: new Date() }).where(eq(invites.id, found.invite.id));
    return u;
  });
  if (smsConsent) await sendSms(phone, WELCOME_SMS, { orgId: created.orgId, userId: created.id });
  await createSession(created);
  redirect("/dashboard");
}

// ---- team members ----

/** Changes a person's level and, for staff, which screens they can open. */
export async function updateMember(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  const db = await getDb();
  const [member] = await db.select().from(users).where(and(eq(users.id, id), eq(users.orgId, org.id))).limit(1);
  if (!member) return { error: "That person isn't on this team." };
  if (member.siteAdmin) return { error: "The site administrator's access can't be changed here." };
  const role = oneOf(fd, "role", ["admin", "staff", "client"] as const, member.role);
  if (member.id === user.id && role !== "admin") return { error: "You can't lower your own access. Ask another admin." };
  if (member.role === "admin" && role !== "admin" && member.active) {
    const [{ n }] = await db
      .select({ n: count() })
      .from(users)
      .where(and(eq(users.orgId, org.id), eq(users.role, "admin"), eq(users.active, true), ne(users.id, id)));
    if (n === 0) return { error: "At least one admin must remain." };
  }
  await db
    .update(users)
    .set({ role, canDirect:role==="staff" && fd.get("canDirect")==="on", hiddenTabs: role === "staff" ? hiddenFromForm(fd) : [], canApprove: role === "client" && fd.get("canApprove") === "on" })
    .where(eq(users.id, member.id));
  revalidatePath("/dashboard","layout");
  revalidatePath("/settings", "layout");
  return { ok: "Saved" };
}

/** An admin makes a reset link to hand to someone who is locked out. */
export async function memberResetLink(id: string, _prev: ActionState): Promise<ActionState> {
  const { org, siteAdmin } = await requireAdmin();
  const db = await getDb();
  const [member] = await db.select().from(users).where(and(eq(users.id, id), eq(users.orgId, org.id))).limit(1);
  if (!member || !member.active) return { error: "That person isn't on this team." };
  if (member.siteAdmin && !siteAdmin) return { error: "Only the site administrator can reset this password." };
  const link = await createReset(member);
  return { ok: `Give this link to ${member.name}. It works once, for 24 hours:`, link };
}

// ---- forgotten passwords ----

export async function forgot(_prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("forgot", 5, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const email = str(fd, "email", 200).toLowerCase();
  if (!EMAIL_RE.test(email)) return { error: "Enter a valid email address." };
  if (!emailConfigured()) {
    return { error: "This site can't send email yet. Ask an admin on your team to make you a reset link from Settings." };
  }
  const db = await getDb();
  const [user] = await db.select().from(users).where(and(eq(users.email, email), eq(users.active, true))).limit(1);
  if (user) {
    const link = await createReset(user);
    await sendEmail({
      to: user.email,
      subject: `Reset your ${APP_NAME} password`,
      text: `Hi ${user.name},\n\nChoose a new password here (the link works once, for 24 hours):\n${link}\n\nIf you didn't ask for this, you can ignore this email.\n`,
    });
  }
  // The same answer either way, so this can't be used to find out who has an account.
  return { ok: "If that email has an account, a reset link is on its way. Check your inbox." };
}

export async function resetPassword(token: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("reset", 20, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const found = await findReset(token);
  if (!found) return { error: "This link is no longer valid. Ask for a new one." };
  const password = String(fd.get("password") ?? "");
  if (password.length < 10) return { error: "Use a password of at least 10 characters." };
  const db = await getDb();
  const passwordHash = await hashPassword(password);
  const [updated] = await db
    .update(users)
    .set({ passwordHash, tokenVersion: sql`${users.tokenVersion} + 1` })
    .where(eq(users.id, found.user.id))
    .returning();
  await db.update(passwordResets).set({ usedAt: new Date() }).where(eq(passwordResets.id, found.reset.id));
  await createSession(updated);
  redirect("/dashboard");
}

// ---- clients (site administrator only) ----

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "org"
  );
}

export async function createClient(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { user } = await requireSiteAdmin();
  const orgName = str(fd, "orgName", 120);
  const timezone = str(fd, "timezone", 60) || "America/Chicago";
  const name = str(fd, "name", 120) || null;
  const email = str(fd, "email", 200).toLowerCase();
  const role = oneOf(fd, "role", ["client", "admin"] as const, "client");
  if (!orgName) return { error: "Enter the client's name." };
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    return { error: "That time zone isn't recognized. Use a name like America/Phoenix." };
  }
  if (email) {
    if (!EMAIL_RE.test(email)) return { error: "Enter a valid email address, or leave it blank." };
    if (await emailTaken(email)) return { error: "Someone already has an account with that email." };
  }
  const db = await getDb();
  let slug = slugify(orgName);
  for (let i = 2; ; i++) {
    const taken = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.slug, slug)).limit(1);
    if (!taken.length) break;
    slug = `${slugify(orgName)}-${i}`;
  }
  const [org] = await db.insert(organizations).values({ name: orgName, slug, timezone }).returning();
  revalidatePath("/clients");
  if (!email) return { ok: `Added ${orgName}. Open it to set it up, and invite their people from Settings when you're ready.` };
  const { link, emailed } = await createInvite({
    orgId: org.id,
    orgName,
    email,
    name,
    role,
    hiddenTabs: [],
    canApprove: fd.get("canApprove") === "on",
    invitedById: user.id,
  });
  return {
    ok: emailed
      ? `Added ${orgName} and emailed an invitation to ${email}. You can also send this link yourself:`
      : `Added ${orgName}. Send this link to ${email} so they can sign in (works for 7 days, shown once):`,
    link,
  };
}

/** Opens a client: from here on every screen shows that client's data. */
export async function openClient(orgId: string) {
  const { user, home, org } = await requireSiteAdmin();
  const db = await getDb();
  const [target] = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
  if (!target) redirect("/clients");
  const homeId = home?.id ?? org.id;
  await createSession(user, target.id === homeId ? null : target.id);
  redirect("/dashboard");
}

/** Back to the site administrator's own organisation. */
export async function closeClient() {
  const { user } = await requireSiteAdmin();
  await createSession(user, null);
  redirect("/clients");
}
