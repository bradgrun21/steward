"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin, requireTab } from "@/lib/auth";
import { ASSET_CATEGORIES } from "@/lib/constants";
import { readTable, uploadedText } from "@/lib/csv";
import { optional, str, type ActionState } from "@/lib/form";

const { vendors, vendorContacts } = schema;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const key = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");

export async function addContact(vendorId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("vendors");
  if (!UUID.test(vendorId)) return { error: "Not found." };
  const name = str(fd, "name", 120);
  const email = str(fd, "email", 200).toLowerCase();
  const phone = str(fd, "phone", 40);
  if (!name && !email && !phone) return { error: "Enter a name, an email or a phone number." };
  if (email && !EMAIL.test(email)) return { error: "That email address doesn't look right." };
  const db = await getDb();
  const [vendor] = await db
    .select({ id: vendors.id })
    .from(vendors)
    .where(and(eq(vendors.id, vendorId), eq(vendors.orgId, org.id)));
  if (!vendor) return { error: "That vendor no longer exists." };
  await db.insert(vendorContacts).values({ orgId: org.id, vendorId, name, email: email || null, phone: phone || null, notes: optional(fd, "notes", 500) });
  revalidatePath(`/vendors/${vendorId}`);
  return { ok: "Contact added" };
}

export async function removeContact(id: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("vendors");
  if (!UUID.test(id)) return { error: "Not found." };
  const db = await getDb();
  const gone = await db
    .delete(vendorContacts)
    .where(and(eq(vendorContacts.id, id), eq(vendorContacts.orgId, org.id)))
    .returning({ vendorId: vendorContacts.vendorId });
  if (gone.length) revalidatePath(`/vendors/${gone[0].vendorId}`);
  return undefined;
}

type Person = { name: string; email: string | null; phone: string | null; notes: string | null };
type Draft = {
  id: string | null; // null = new vendor
  name: string;
  trades: string[];
  address: string | null;
  notes: string | null;
  main: Person | null;
  /** contacts already saved for this vendor, to spot repeats */
  known: Person[];
  added: Person[];
  changed: boolean;
};

const same = (a: Person, b: Person) =>
  (!!a.email && a.email === b.email) || (!!key(a.name) && key(a.name) === key(b.name)) || (!a.name && !a.email && !!digits(a.phone) && digits(a.phone) === digits(b.phone));

/** Fills blanks on a contact we already have. Returns true when something was added. */
function fill(into: Person, from: Person): boolean {
  let did = false;
  for (const k of ["name", "email", "phone"] as const) {
    if (!into[k] && from[k]) {
      into[k] = from[k]!;
      did = true;
    }
  }
  return did;
}

const addNote = (have: string | null, more: string | null) => (!more || (have ?? "").includes(more) ? have : have ? `${have}\n${more}` : more);

/**
 * Loads vendors and their contacts from a spreadsheet. A company can appear on
 * several rows, one per person. Uploading the same file twice adds nothing.
 */
export async function importVendors(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  let text: string | null;
  try {
    text = await uploadedText(fd.get("file"));
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!text) return { error: "Choose a spreadsheet file (CSV)." };
  const table = readTable(text);
  const companyCols = ["company", "company name", "vendor", "vendor name", "business", "business name"];
  if (!companyCols.some((c) => table.headers.includes(c.replace(/ /g, "")))) {
    return { error: 'The file needs a "Company" column. Download the template to see the layout.' };
  }
  if (table.rows.length > 2000) return { error: "Import up to 2,000 rows at a time." };

  const db = await getDb();
  const [vendorRows, contactRows] = await Promise.all([
    db.select().from(vendors).where(eq(vendors.orgId, org.id)),
    db.select().from(vendorContacts).where(eq(vendorContacts.orgId, org.id)),
  ]);
  const drafts = new Map<string, Draft>();
  for (const v of vendorRows) {
    drafts.set(key(v.name), {
      id: v.id,
      name: v.name,
      trades: [...v.trades],
      address: v.address,
      notes: v.notes,
      main: v.contactName || v.email || v.phone ? { name: v.contactName ?? "", email: v.email, phone: v.phone, notes: null } : null,
      known: contactRows.filter((c) => c.vendorId === v.id).map((c) => ({ name: c.name, email: c.email, phone: c.phone, notes: c.notes })),
      added: [],
      changed: false,
    });
  }
  const tradeByKey = new Map(ASSET_CATEGORIES.map((c) => [key(c), c]));
  const problems: string[] = [];
  let newVendors = 0;
  let newContacts = 0;
  let repeats = 0;

  for (const r of table.rows) {
    const company = r.get(...companyCols).trim().slice(0, 200);
    if (!company) {
      if (r.get("contact", "email", "phone")) problems.push(`line ${r.line} (no company name)`);
      continue;
    }
    let email: string | null = r.get("email", "email address", "e-mail").trim().toLowerCase().slice(0, 200) || null;
    if (email && !EMAIL.test(email)) {
      problems.push(`line ${r.line} (email left out: not understood)`);
      email = null;
    }
    const joined = [r.get("first name"), r.get("last name")].filter(Boolean).join(" ");
    const name = (r.get("contact", "point of contact", "contact name", "contact person", "poc") || joined).trim().slice(0, 120);
    const title = r.get("title", "role", "position", "job title").trim();
    const note = [title, r.get("notes", "note", "comments", "comment").trim()].filter(Boolean).join(". ").slice(0, 500) || null;
    const person: Person = { name, email, phone: r.get("phone", "phone number", "cell", "mobile", "telephone").trim().slice(0, 40) || null, notes: note };
    const hasPerson = !!(person.name || person.email || person.phone);
    const address =
      (r.get("address", "street address", "mailing address") || [r.get("street"), r.get("city"), [r.get("state"), r.get("zip", "zip code", "postal code")].filter(Boolean).join(" ")].filter(Boolean).join(", "))
        .trim()
        .slice(0, 300) || null;
    const trades = r
      .get("trade", "trades", "category", "service", "services")
      .split(/[;,/|]/)
      .map((t) => tradeByKey.get(key(t)))
      .filter((t): t is (typeof ASSET_CATEGORIES)[number] => !!t);

    let d = drafts.get(key(company));
    if (!d) {
      d = { id: null, name: company, trades: [], address: null, notes: null, main: null, known: [], added: [], changed: true };
      drafts.set(key(company), d);
      newVendors++;
    }
    for (const t of trades) {
      if (!d.trades.includes(t)) {
        d.trades.push(t);
        d.changed = true;
      }
    }
    if (address && !d.address) {
      d.address = address;
      d.changed = true;
    }
    if (!hasPerson) {
      const notes = addNote(d.notes, note);
      if (notes !== d.notes) {
        d.notes = notes;
        d.changed = true;
      }
      continue;
    }
    if (!d.main) {
      // the first person listed becomes the main contact; their note sits with the vendor
      d.main = { ...person, notes: null };
      d.notes = addNote(d.notes, note);
      d.changed = true;
    } else if (same(d.main, person)) {
      const notes = addNote(d.notes, note);
      if (fill(d.main, person) || notes !== d.notes) d.changed = true;
      else repeats++;
      d.notes = notes;
    } else if ([...d.known, ...d.added].some((c) => same(c, person))) {
      repeats++;
    } else {
      d.added.push(person);
      newContacts++;
    }
  }

  const touched = [...drafts.values()].filter((d) => d.changed || d.added.length);
  if (touched.length) {
    await db.transaction(async (tx) => {
      for (const d of touched) {
        const values = {
          trades: d.trades,
          address: d.address,
          notes: d.notes,
          contactName: d.main?.name || null,
          email: d.main?.email ?? null,
          phone: d.main?.phone ?? null,
        };
        if (d.id) {
          if (d.changed) await tx.update(vendors).set(values).where(eq(vendors.id, d.id));
        } else {
          const [v] = await tx
            .insert(vendors)
            .values({ ...values, orgId: org.id, name: d.name })
            .returning({ id: vendors.id });
          d.id = v.id;
        }
        if (d.added.length) {
          await tx.insert(vendorContacts).values(d.added.map((c) => ({ orgId: org.id, vendorId: d.id!, name: c.name, email: c.email, phone: c.phone, notes: c.notes })));
        }
      }
    });
  }
  revalidatePath("/", "layout");
  const updated = touched.filter((d) => d.changed).length - newVendors;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const parts = [`Added ${plural(newVendors, "vendor")} and ${plural(newContacts, "extra contact")}.`];
  if (updated > 0) parts.push(`Filled in missing details on ${plural(updated, "vendor")} already here.`);
  if (repeats) parts.push(`Left out ${plural(repeats, "row")} already in the system.`);
  if (problems.length) parts.push(`Check ${problems.slice(0, 8).join(", ")}${problems.length > 8 ? " and more" : ""}.`);
  const noTrade = touched.filter((d) => !d.trades.length).length;
  if (noTrade) parts.push(`${plural(noTrade, "vendor")} ${noTrade === 1 ? "has" : "have"} no trade yet; set one so work orders can be routed to them.`);
  return touched.length || repeats ? { ok: parts.join(" ") } : { error: `Nothing was imported. ${parts.slice(1).join(" ")}` };
}
