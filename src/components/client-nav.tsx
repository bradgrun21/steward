"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserMenu } from "./nav";

const LINKS = [
  { href: "/client", label: "Home" },
  { href: "/client/work", label: "All work" },
  { href: "/client/report", label: "Report a problem" },
];

export function ClientNav({ org, photo, name, logout }: { org: string; photo: string | null; name: string; logout: () => Promise<void> }) {
  const path = usePathname();
  return (
    <header className="no-print sticky top-0 z-20 border-b border-slate-200 bg-white">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-4 px-4 sm:flex-nowrap sm:px-6">
        <Link href="/client" className="flex min-w-0 flex-1 items-center gap-2.5 py-3 font-semibold text-slate-900 sm:flex-initial">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {photo && <img src={photo} alt="" className="size-9 shrink-0 rounded-lg object-cover" />}
          <span className="truncate">{org}</span>
        </Link>
        <nav aria-label="Main" className="order-last flex w-full gap-1 sm:order-none sm:ml-auto sm:w-auto">
          {LINKS.map((l) => {
            const here = path === l.href;
            return (
              <Link
                key={l.href}
                href={l.href}
                aria-current={here ? "page" : undefined}
                className={`whitespace-nowrap border-b-[3px] px-2.5 py-3 text-sm font-semibold sm:py-5 ${here ? "border-brand text-brand" : "border-transparent text-slate-600 hover:text-slate-900"}`}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>
        <UserMenu name={name} role="Client" links={[{ href: "/client/account", label: "Password" }]} logout={logout} />
      </div>
    </header>
  );
}
