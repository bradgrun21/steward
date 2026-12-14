import Link from "next/link";
import { resetPassword } from "@/app/actions/access";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Field, inputClass } from "@/components/ui";
import { findReset } from "@/lib/access";

export const metadata = { title: "Choose a new password", robots: { index: false } };

export default async function ResetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await findReset(token);
  if (!found) {
    return (
      <Card className="p-6">
        <h1 className="text-xl font-bold">This link has expired</h1>
        <p className="mt-2 text-sm text-slate-600">Reset links work once, for 24 hours. Ask for a new one.</p>
        <Link href="/forgot" className="mt-4 inline-block text-sm font-semibold text-brand hover:underline">
          Get a new link
        </Link>
      </Card>
    );
  }
  return (
    <Card className="p-6">
      <h1 className="text-xl font-bold">Choose a new password</h1>
      <p className="mt-1 text-sm text-slate-600">
        For <span className="font-medium text-slate-900">{found.user.email}</span>. Any device signed in with the old password
        will be signed out.
      </p>
      <ActionForm action={resetPassword.bind(null, token)} className="mt-4 space-y-4">
        <Field label="New password" hint="At least 10 characters.">
          <input name="password" type="password" required minLength={10} autoComplete="new-password" className={inputClass} />
        </Field>
        <Submit className="w-full">Save and sign in</Submit>
      </ActionForm>
    </Card>
  );
}
