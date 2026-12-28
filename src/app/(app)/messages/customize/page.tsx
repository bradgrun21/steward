import { automaticVendorSends } from "@/lib/vendor-switch";
import { saveSmsName, saveSmsTemplates } from "@/app/actions/messages";
import { ActionForm, Submit } from "@/components/action-form";
import { TemplateField } from "@/components/template-field";
import { Card, Field, PageHeader, inputClass } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { LEGAL } from "@/lib/legal";
import { WELCOME_SMS } from "@/lib/sms";
import { MAX_NAME, senderName, TEMPLATES } from "@/lib/sms-templates";

export const metadata = { title: "Customize messages" };

export default async function CustomizeMessagesPage() {
  const { org } = await requireAdmin();
  const name = senderName(org, LEGAL.brand);
  return (
    <>
      <PageHeader
        title="Customize messages"
        subtitle={`The name and wording of the texts ${org.name} sends.`}
        back={{ href: "/messages", label: "Messages" }}
      />
      <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Name on your texts</h2>
            <p className="mt-1 text-sm text-slate-600">
              Every text template starts with this name and a colon, so people know who is texting. Right now they start with{" "}
              <strong data-current-name>{name}:</strong>
            </p>
            <ActionForm action={saveSmsName} className="mt-3">
              <Field label="Name" hint={`Leave blank to use ${LEGAL.brand}.`}>
                <input name="smsName" defaultValue={org.smsName ?? ""} maxLength={MAX_NAME} placeholder={org.name} className={inputClass} />
              </Field>
              <Submit className="mt-3">Save name</Submit>
            </ActionForm>
          </Card>

          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Text templates</h2>
            <p className="mt-1 text-sm text-slate-600">
              {!automaticVendorSends && "Staff must send vendor work orders and reminders manually. "}
              Reword any of these. Words in curly brackets are blanks Steward fills in. Clear a box and save to go back to the standard wording.
            </p>
            <ActionForm action={saveSmsTemplates} className="mt-4">
              <div className="divide-y divide-slate-100">
                {TEMPLATES.map((t) => (
                  <TemplateField key={t.key} template={t} value={org.smsTemplates[t.key] ?? t.text} name={name} />
                ))}
              </div>
              <Submit className="mt-4">Save messages</Submit>
            </ActionForm>
          </Card>
        </div>

        <div className="space-y-5">
          <Card className="h-fit p-5">
            <h2 className="font-semibold text-slate-900">What can&apos;t be changed</h2>
            <p className="mt-2 text-sm text-slate-600">The sign-up text is registered with the phone carriers word for word, so it stays as it is:</p>
            <p data-welcome className="mt-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-800">{WELCOME_SMS}</p>
            <p className="mt-3 text-sm text-slate-600">
              Texts to vendors always end with &ldquo;Reply STOP to opt out, HELP for help.&rdquo; The carriers require it.
            </p>
            <p className="mt-3 text-sm text-slate-600">Messages you type yourself in a conversation go out exactly as typed.</p>
          </Card>
          <Card className="h-fit p-5">
            <h2 className="font-semibold text-slate-900">Keep in mind</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-slate-600">
              <li>Keep texts about the job. No offers or promotions.</li>
              <li>Don&apos;t put door or alarm codes in a text.</li>
              <li>Short is better: long texts are split into several.</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
