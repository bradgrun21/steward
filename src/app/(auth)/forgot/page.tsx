import Link from "next/link";
import { forgot } from "@/app/actions/access";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Field, inputClass } from "@/components/ui";
import { emailConfigured } from "@/lib/notify";

export const metadata = { title: "Forgot password" };
// whether email is set up is asked when the page opens, not when the site is built
export const dynamic = "force-dynamic";

export default function ForgotPage() {
  return (
    <Card className="p-6">
      <h1 className="text-xl font-bold">Forgot your password?</h1>
      {emailConfigured() ? (
        <>
          <p className="mt-1 text-sm text-slate-600">Enter your email and we&apos;ll send a link to choose a new one.</p>
          <ActionForm action={forgot} className="mt-4 space-y-4">
            <Field label="Email">
              <input name="email" type="email" autoComplete="email" required className={inputClass} />
            </Field>
            <Submit className="w-full">Send reset link</Submit>
          </ActionForm>
        </>
      ) : (
        <p className="mt-2 text-sm text-slate-600">
          Ask an admin on your team to make you a reset link. They&apos;ll find it in Settings, under Team, next to your name.
          The link lets you choose a new password.
        </p>
      )}
      <Link href="/login" className="mt-5 inline-block text-sm font-semibold text-brand hover:underline">
        Back to sign in
      </Link>
    </Card>
  );
}
