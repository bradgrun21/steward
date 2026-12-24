import { changePassword } from "@/app/actions/settings";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Field, PageHeader, inputClass } from "@/components/ui";
import { requireClient } from "@/lib/auth";

export const metadata = { title: "Password" };

export default async function ClientAccount() {
  const { user, preview } = await requireClient();
  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Your password" subtitle={user.email} />
      <Card className="p-5">
        {preview ? (
          <p className="text-sm text-slate-600">A client changes their password here. Yours is in Settings.</p>
        ) : (
          <ActionForm action={changePassword} className="space-y-3">
            <Field label="Current password">
              <input name="current" type="password" required autoComplete="current-password" className={inputClass} />
            </Field>
            <Field label="New password" hint="At least 10 characters.">
              <input name="next" type="password" required minLength={10} autoComplete="new-password" className={inputClass} />
            </Field>
            <Submit>Change password</Submit>
          </ActionForm>
        )}
      </Card>
    </div>
  );
}
