import { decisionFor, type Lead } from "./owner-model";

// Rebuild search links on Google. Never forward a research URL's extra
// parameters, saved contact details, notes, or a private record identifier.
function mapsSearch(href: string) {
  if (/^https:\/\/(?:(?:www|maps)\.)?google\.com\/maps\/search\/?\?/i.test(href)) {
    return new URL(href).searchParams;
  }
}

export function leadGoogleLinks(lead: Lead, selectedCity = "") {
  const city = lead.cities.find(c => c === selectedCity) ?? lead.cities[0];
  const query = `${lead.name}, ${city}, TX`;
  const search = "https://www.google.com/search?" + new URLSearchParams({ q: query });
  const portal = mapsSearch(lead.portal);
  const params = new URLSearchParams({ api: "1", query });

  // A saved place or permit address belongs to the original location.
  // Searching a different city should not force that same branch.
  if (city === lead.cities[0] && !lead.businessName && !lead.rejectedNumbers?.length) {
    const address = portal?.get("query");
    if (address) params.set("query", address);
    const sources = [lead.portal, lead.researched?.source, ...lead.sources.map(s => s.href),
      ...(decisionFor(lead)?.sources ?? [])];
    for (const href of sources) {
      const id = href && mapsSearch(href)?.get("query_place_id");
      if (id && /^[\w-]+$/.test(id)) {
        params.set("query_place_id", id);
        break;
      }
    }
  }
  return { maps: "https://www.google.com/maps/search/?" + params, search, portalIsMapsSearch: !!portal };
}
