import "../(app)/workspace.css";
import Link from "next/link";
import { logout } from "@/app/actions/auth";
import { ClientNav } from "@/components/client-nav";
import { requireClient } from "@/lib/auth";
import { LEGAL } from "@/lib/legal";

export const metadata = { title: "Your buildings", description: "Work, spending and upcoming inspections at your buildings." };

// Everything a client's login can open. Nothing outside this folder answers to it (see src/lib/auth.ts).
export default async function ClientLayout({ children }: { children: React.ReactNode }) {
  const { user, org, preview } = await requireClient();
  return (
    <div className="steward-shell flex min-h-screen flex-col" style={{ paddingLeft: 0 }}>
      <a href="#workspace" className="st-skip no-print">
        Skip to content
      </a>
      {preview && (
        <p className="no-print bg-amber-100 px-4 py-2 text-center text-sm text-amber-950">
          This is what a client at <strong>{org.name}</strong> sees. Nothing you press here is sent.{" "}
          <Link href="/settings" className="font-semibold underline">
            Back to Settings
          </Link>
        </p>
      )}
      <ClientNav org={org.name} photo={org.coverPhoto ? "/client/photo/cover" : null} name={user.name} logout={logout} />
      <main id="workspace" className="mx-auto w-full max-w-5xl flex-1 px-4 pb-10 pt-6 sm:px-6">
        {children}
      </main>
      <footer className="mx-auto w-full max-w-5xl px-4 pb-8 text-xs text-slate-500 sm:px-6">
        Maintenance for {org.name} is managed by {LEGAL.brand}.
      </footer>
    </div>
  );
}
