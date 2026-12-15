import Link from "next/link";
import { LEGAL } from "@/lib/legal";

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-2xl px-5 py-10">
      <p className="mb-8 text-lg font-bold tracking-tight text-slate-900">{LEGAL.brand}</p>
      <article className="space-y-4 text-[15px] leading-relaxed text-slate-700 [&_h1]:text-3xl [&_h1]:font-bold [&_h1]:tracking-tight [&_h1]:text-slate-900 [&_h2]:pt-4 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-slate-900 [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1.5">
        {children}
      </article>
      <p className="mt-10 text-sm text-slate-500">&copy; {new Date().getFullYear()} {LEGAL.brand}</p>
      <footer className="mt-3 flex gap-5 border-t border-slate-200 pt-5 text-sm font-medium text-brand">
        <Link href="/privacy" className="hover:underline">Privacy Policy</Link>
        <Link href="/terms" className="hover:underline">Terms &amp; Conditions</Link>
        <Link href="/login" className="hover:underline">Sign in</Link>
      </footer>
    </main>
  );
}
