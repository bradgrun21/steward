import Link from "next/link";
import { LEGAL } from "@/lib/legal";

export const dynamic = "force-dynamic"; // company details come from settings read when the page is opened
export const metadata = { title: "Privacy Policy" };

export default function PrivacyPage() {
  const { brand, email, phone, updated } = LEGAL;
  return (
    <>
      <h1>Privacy Policy</h1>
      <p className="text-sm text-slate-500">{brand} · Last updated {updated}</p>
      <p>
        {brand} (&quot;we&quot;, &quot;us&quot;) manages building maintenance for its clients and uses this website and text messaging to
        coordinate that work with client staff, vendors and technicians. This policy explains what information we collect and how we use it.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>Contact details: name, business name, email address and mobile phone number.</li>
        <li>Account details for people who sign in: email address and an encrypted password.</li>
        <li>Work records: maintenance requests, work orders, notes, photos, schedules, invoices and inspection reports.</li>
        <li>Text messages sent to and from our number, including photos, with the date and time and whether they were delivered.</li>
        <li>Your text messaging choices, such as when you agreed to receive texts and when you opted out.</li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To send, schedule, track and complete maintenance work.</li>
        <li>To send messages about that work: new job notices, visit reminders, status updates and requests for information or invoices.</li>
        <li>To answer your questions and provide support.</li>
        <li>To keep records for our clients and to meet legal and inspection requirements.</li>
      </ul>
      <p>We do not use your information for advertising, and we do not send marketing text messages.</p>

      <h2>Sharing</h2>
      <p>
        We do not sell or share your SMS opt-in data or personal information with third parties for marketing purposes. Mobile phone numbers and
        text messaging consent are never shared with or sold to third parties or affiliates for their own marketing.
      </p>
      <p>We share information only as needed to do the work:</p>
      <ul>
        <li>With the client whose building the work is for, and the vendor or technician assigned to it.</li>
        <li>With service providers that run this website and deliver our messages (hosting, text message and email delivery). They may use it only to provide that service to us.</li>
        <li>When the law requires it.</li>
      </ul>

      <h2>Text messaging</h2>
      <p>
        If you give us your mobile number and agree, we text you about maintenance work. Message frequency varies with the work. Message and data
        rates may apply. Reply STOP at any time to stop receiving texts, or HELP for help. See our <Link href="/terms" className="font-medium text-brand hover:underline">Terms &amp; Conditions</Link> for the full text messaging terms.
      </p>

      <h2>Keeping and protecting information</h2>
      <p>
        We keep work records for as long as we serve the client and as long afterward as record-keeping rules require. Access is limited to people
        who need it, each client&apos;s records are kept separate from every other client&apos;s, and passwords are stored encrypted. No system is
        perfectly secure, but we work to protect what we hold.
      </p>

      <h2>Your choices</h2>
      <p>You can ask us to see, correct or delete your contact details, and you can opt out of text messages at any time by replying STOP.</p>

      <h2>Contact</h2>
      <p>
        Questions about this policy can be sent to {brand}
        {email ? <> at <a href={`mailto:${email}`} className="font-medium text-brand hover:underline">{email}</a></> : null}
        {phone ? <>{email ? " or" : " at"} {phone}</> : null}
        {!email && !phone ? " through your usual contact with us" : null}.
      </p>
      <p>We may update this policy. The date at the top shows the latest version.</p>
    </>
  );
}
