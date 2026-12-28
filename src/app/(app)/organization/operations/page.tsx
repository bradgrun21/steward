import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { getSession } from "@/lib/auth";
import { ownerScope } from "@/lib/owner-scope";
import { operations } from "@/lib/owner-operations";
import { Queue } from "./queue";
import "../organization.css";
import "./operations.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Steward Operations", robots: { index: false, follow: false } };

export default async function OperationsPage() {
  const session = await getSession();
  const db = await getDb();
  if (!(await ownerScope(session, db))) notFound();
  return <Queue data={await operations(db, session)} />;
}
