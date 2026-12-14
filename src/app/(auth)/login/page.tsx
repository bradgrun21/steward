import Link from "next/link";
import { redirect } from "next/navigation";
import { login } from "@/app/actions/auth";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Field, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { getSession } from "@/lib/auth";

export const metadata = { title: "Sign in" };

export default async function LoginPage() {
  if (await getSession()) redirect("/dashboard");
  const db = await getDb();
  const fresh = (await db.select({ id: schema.users.id }).from(schema.users).limit(1)).length === 0;
  return (
    <Card className="p-6">
      <h1 className="text-xl font-bold">Sign in</h1>
      <ActionForm action={login} className="mt-4 space-y-4">
        <Field label="Email">
          <input name="email" type="email" autoComplete="email" required className={inputClass} />
        </Field>
        <Field label="Password">
          <input name="password" type="password" autoComplete="current-password" required className={inputClass} />
        </Field>
        <Submit className="w-full">Sign in</Submit>
      </ActionForm>
      <p className="mt-5 text-sm text-slate-600">
        <Link href="/forgot" className="font-semibold text-brand hover:underline">
          Forgot your password?
        </Link>
      </p>
      {fresh ? (
        <p className="mt-2 text-sm text-slate-600">
          New site?{" "}
          <Link href="/signup" className="font-semibold text-brand hover:underline">
            Set up your organization
          </Link>
        </p>
      ) : (
        <p className="mt-2 text-xs text-slate-500">New accounts are by invitation. Ask your admin for an invite link.</p>
      )}
    </Card>
  );
}
