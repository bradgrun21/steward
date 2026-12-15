import Link from "next/link";
import { LEGAL } from "@/lib/legal";

export const dynamic = "force-dynamic"; // company details come from settings read when the page is opened
export const metadata = { title: "Terms & Conditions" };

export default function TermsPage() {
  const { brand, email, phone, updated } = LEGAL;
  const contact = (
    <>
      {email ? <a href={`mailto:${email}`} className="font-medium text-brand hover:underline">{email}</a> : null}
      {email && phone ? " or " : null}
      {phone}
    </>
  );
  return (
    <>
      <h1>Terms &amp; Conditions</h1>
      <p className="text-sm text-slate-500">{brand} · Last updated {updated}</p>
      <p>
        These terms cover the use of this website and the SMS text messaging program run by {brand} (&quot;we&quot;, &quot;us&quot;). By using the
        website or agreeing to receive our texts, you agree to them.
      </p>

      <h2>SMS Terms</h2>
      <ul>
        <li>
          <strong>Program name:</strong> {brand} maintenance updates.
        </li>
        <li>
          <strong>What we send:</strong> messages about building maintenance work for our clients: new job notices, visit reminders, work order
          status updates, questions about a job and requests for photos or invoices. We do not send marketing messages.
        </li>
        <li>
          <strong>Who receives them:</strong> vendors, technicians and client staff who gave us their mobile number and agreed to receive job-related texts.
        </li>
        <li>
          <strong>Message frequency:</strong> varies with the amount of work. Most people receive a few messages per job.
        </li>
        <li>
          <strong>Cost:</strong> message and data rates may apply, depending on your mobile plan.
        </li>
        <li>
          <strong>To stop:</strong> reply STOP to any message. You will get one confirmation and no further texts. Reply START to join again.
        </li>
        <li>
          <strong>For help:</strong> reply HELP to any message{email || phone ? <>, or contact us at {contact}</> : null}.
        </li>
        <li>Mobile carriers are not liable for delayed or undelivered messages.</li>
        <li>Agreeing to receive texts is not a condition of buying any goods or services.</li>
      </ul>
      <p>
        How we handle your information is described in our <Link href="/privacy" className="font-medium text-brand hover:underline">Privacy Policy</Link>.
        We do not sell or share your SMS opt-in data or personal information with third parties for marketing purposes.
      </p>

      <h2>Using the website</h2>
      <ul>
        <li>Accounts are by invitation. Keep your password private, and tell us if you think someone else has used your account.</li>
        <li>Use the website only for the maintenance work it is meant for, and only with information you are allowed to share.</li>
        <li>Links sent to vendors open one job or visit list. Do not forward them to people who are not doing that work.</li>
      </ul>

      <h2>Availability and liability</h2>
      <p>
        We work to keep the website and messaging available, but they are provided as they are, without a guarantee that they will always be
        available or free of errors. A text message is not a substitute for calling emergency services. In an emergency, call 911.
      </p>

      <h2>Changes and contact</h2>
      <p>
        We may update these terms. The date at the top shows the latest version.
        {email || phone ? <> Questions can be sent to {brand} at {contact}.</> : null}
      </p>
    </>
  );
}
