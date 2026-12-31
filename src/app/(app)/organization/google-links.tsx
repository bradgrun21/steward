import type { leadGoogleLinks } from "@/lib/owner-google";

export function GoogleLinks({ name, links }: { name: string; links: ReturnType<typeof leadGoogleLinks> }) {
  return (
    <span className="gl-google">
      {(["maps", "search"] as const).map(key => {
        const label = key === "maps" ? "Google Maps" : "Google Search";
        return (
          <a key={key} href={links[key]} target="_blank" rel="noopener noreferrer" aria-label={`${label} for ${name}`}>
            {label}
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 12 12 4M4 4h8v8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
        );
      })}
    </span>
  );
}
