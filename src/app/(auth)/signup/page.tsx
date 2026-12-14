import Link from "next/link";
import { redirect } from "next/navigation";
import { signup } from "@/app/actions/auth";
import { ActionForm, Submit } from "@/components/action-form";
import { TimezoneField } from "@/components/tz-field";
import { Card, Field, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { getSession } from "@/lib/auth";

export const metadata = { title: "Set up your organization" };

export default async function SignupPage() {
  if (await getSession()) redirect("/dashboard");
  const db = await getDb();
  if ((await db.select({ id: schema.users.id }).from(schema.users).limit(1)).length > 0) {
    return (
      <Card className="p-6">
        <h1 className="text-xl font-bold">Accounts are by invitation</h1>
        <p className="mt-2 text-sm text-slate-600">
          Ask your admin for an invite link. It lets you choose your own password and puts you on the right team.
        </p>
        <Link href="/login" className="mt-4 inline-block text-sm font-semibold text-brand hover:underline">
          Sign in
        </Link>
      </Card>
    );
  }
  return (
    <Card className="p-6">
      <h1 className="text-xl font-bold">Set up your organization</h1>
      <p className="mt-1 text-sm text-slate-600">You&apos;ll be the site administrator. You can invite your team afterwards.</p>
      <ActionForm action={signup} className="mt-4 space-y-4">
        <Field label="Organization name">
          <input name="orgName" required maxLength={120} placeholder="e.g. Grace Community Church" className={inputClass} />
        </Field>
        <Field label="Your name">
          <input name="name" required maxLength={120} autoComplete="name" className={inputClass} />
        </Field>
        <Field label="Email">
          <input name="email" type="email" required autoComplete="email" className={inputClass} />
        </Field>
        <Field label="Password" hint="At least 10 characters.">
          <input name="password" type="password" required minLength={10} autoComplete="new-password" className={inputClass} />
        </Field>
        <TimezoneField />
        <Submit className="w-full">Create account</Submit>
      </ActionForm>
      <p className="mt-5 text-sm text-slate-600">
        Already set up?{" "}
        <Link href="/login" className="font-semibold text-brand hover:underline">
          Sign in
        </Link>
      </p>
    </Card>
  );
}
