import { and, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { memberResetLink, updateMember } from "@/app/actions/access";
import { ActionForm, Submit } from "@/components/action-form";
import { TabChecks } from "@/components/tab-checks";
import { Card, Field, PageHeader, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";

export const metadata = { title: "Team member" };

export default async function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  const { org, user } = await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = await getDb();
  const [m] = await db
    .select()
    .from(schema.users)
    .where(and(eq(schema.users.id, id), eq(schema.users.orgId, org.id)))
    .limit(1);
  if (!m || m.siteAdmin) notFound();
  const self = m.id === user.id;

  return (
    <>
      <PageHeader title={m.name} />
      <p className="-mt-3 mb-5 text-sm text-slate-500">
        {m.email}
        {!m.active && " · access removed"} ·{" "}
        <Link href="/settings" className="font-medium text-brand hover:underline">
          Back to Settings
        </Link>
      </p>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="font-semibold text-slate-900">Access</h2>
          <ActionForm action={updateMember.bind(null, m.id)} className="mt-3 space-y-4">
            <Field label="Level" hint="Admins can do everything in this organization, including inviting people.">
              <select name="role" defaultValue={m.role} disabled={self} className={inputClass}>
                <option value="staff">Staff</option>
                <option value="admin">Admin</option>
              </select>
            </Field>
            <TabChecks hidden={m.hiddenTabs} />
            <Submit>Save</Submit>
          </ActionForm>
        </Card>
        <Card className="h-fit p-5">
          <h2 className="font-semibold text-slate-900">Locked out?</h2>
          <p className="mt-1 text-sm text-slate-600">
            Make a one-time link that lets {m.name} choose a new password. Send it to them yourself. Their old password keeps
            working until they use it.
          </p>
          <ActionForm action={memberResetLink.bind(null, m.id)} className="mt-3">
            <Submit variant="secondary">Create reset link</Submit>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
