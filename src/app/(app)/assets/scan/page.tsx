import { redirect } from "next/navigation";

// Scanning a nameplate is now the first step of "Add equipment".
export default async function ScanPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { saved } = await searchParams;
  redirect(saved && /^[0-9a-f-]{36}$/.test(saved) ? `/assets/new?saved=${saved}` : "/assets/new");
}
