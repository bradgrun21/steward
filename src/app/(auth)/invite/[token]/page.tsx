import { LEGAL } from "@/lib/legal";
import { SmsConsent } from "@/components/sms-consent";
import Link from "next/link";
import { acceptInvite } from "@/app/actions/access";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Field, inputClass } from "@/components/ui";
import { findInvite } from "@/lib/access";

export const metadata = { title: "Join your team", robots: { index: false } };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await findInvite(token);
  if (!found) {
    return (
      <Card className="p-6">
        <h1 className="text-xl font-bold">This invitation has expired</h1>
        <p className="mt-2 text-sm text-slate-600">
          It may have been used already, cancelled, or be more than 7 days old. Ask the person who invited you for a new link.
        </p>
        <Link href="/login" className="mt-4 inline-block text-sm font-semibold text-brand hover:underline">
          Sign in
        </Link>
      </Card>
    );
  }
  const { invite, orgName } = found;
  return (
    <Card className="p-6">
      <h1 className="text-xl font-bold">Join {orgName}</h1>
      <p className="mt-1 text-sm text-slate-600">
        You&apos;ll sign in as <span className="font-medium text-slate-900">{invite.email}</span>. Choose a password to finish.
      </p>
      <ActionForm action={acceptInvite.bind(null, token)} className="mt-4 space-y-4">
        <Field label="Your name">
          <input name="name" required maxLength={120} defaultValue={invite.name ?? ""} autoComplete="name" className={inputClass} />
        </Field>
        <Field label="Password" hint="At least 10 characters.">
          <input name="password" type="password" required minLength={10} autoComplete="new-password" className={inputClass} />
        </Field>
        <Field label="Mobile number (optional)">
          <input name="phone" type="tel" maxLength={40} autoComplete="tel" className={inputClass} />
        </Field>
        <SmsConsent brand={LEGAL.brand} phoneField="phone" />
        <Submit className="w-full">Create my account</Submit>
      </ActionForm>
    </Card>
  );
}
