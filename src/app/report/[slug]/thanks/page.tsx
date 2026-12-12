import Link from "next/link";
import { secondaryButtonClass } from "@/components/ui";

export const metadata = { title: "Thank you" };

export default async function Thanks({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <main className="mx-auto w-full max-w-lg px-4 py-16 text-center">
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-brand-soft text-2xl text-brand">✓</div>
      <h1 className="mt-4 text-2xl font-bold tracking-tight">Thank you</h1>
      <p className="mt-2 text-slate-600">Your report has been sent to the facilities team.</p>
      <Link href={`/report/${encodeURIComponent(slug)}`} className={`${secondaryButtonClass} mt-6`}>
        Report something else
      </Link>
    </main>
  );
}
