import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { getSession } from "@/lib/auth";
import { todayIn } from "@/lib/dates";
import { ownerScope } from "@/lib/owner-scope";
import { readVisibility } from "@/lib/owner-visibility-store";
import { VisibilityDesk } from "./visibility-desk";
import "../organization.css";
import "./visibility.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Google visibility · Grun Leads", robots: { index: false, follow: false } };

export default async function VisibilityPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const session = await getSession();
  const db = await getDb();
  if (!(await ownerScope(session, db))) notFound();
  const { rows, pending } = await readVisibility(db, session, todayIn("America/Chicago"));
  const { view } = await searchParams;
  return <VisibilityDesk rows={rows} pending={pending}
    startView={view === "businesses" || view === "tracked" ? view : "contractors"} />;
}
