import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { requireSession } from "@/lib/auth";

export const metadata = { title: "More" };

const LINKS = [
  { href: "/calendar", label: "Calendar", hint: "Everything with a date, in one place" },
  { href: "/map", label: "Map", hint: "Open work pinned where it is" },
  { href: "/vendors", label: "Vendors", hint: "Contractors and their trades" },
  { href: "/compliance", label: "Compliance", hint: "Required inspections and their reports" },
  { href: "/invoices", label: "Invoices", hint: "Bills, accounting export, import" },
  { href: "/capital", label: "Capital plan", hint: "Replacement forecast and book value of equipment" },
  { href: "/utilities", label: "Utilities", hint: "Electric, water and gas bills" },
  { href: "/maintenance", label: "Maintenance", hint: "Recurring tasks" },
  { href: "/thermostats", label: "Thermostats", hint: "Live readings and alerts" },
  { href: "/locations", label: "Locations", hint: "Buildings and rooms" },
  { href: "/settings", label: "Settings", hint: "Organization, team, backup, password" },
];

// The phone's bottom bar has room for five things; the rest live here.
export default async function MorePage() {
  const { hidden, siteAdmin, user } = await requireSession();
  const links = [
    ...LINKS.filter((l) => !(hidden as string[]).includes(l.href.slice(1))),
    ...(user.role === "admin" ? [{ href: "/messages", label: "Messages", hint: "Texts with vendors and staff" }] : []),
    ...(siteAdmin
      ? [
          { href: "/setup", label: "Setup walk", hint: "First walk of a building, with the checklist" },
          { href: "/price-book", label: "Price book", hint: "What work should cost, from real bills" },
          { href: "/clients", label: "Clients", hint: "Every organization on this site" },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader title="More" />
      <Card className="divide-y divide-slate-100 overflow-hidden">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className="flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-slate-50">
            <span>
              <span className="block font-semibold text-slate-900">{l.label}</span>
              <span className="block text-sm text-slate-500">{l.hint}</span>
            </span>
            <span aria-hidden className="text-slate-400">›</span>
          </Link>
        ))}
      </Card>
    </>
  );
}
