// Keep only visited signed-in screens. No referrer, return URL or history length
// can send someone out of Steward or into another client's navigation.
export type Trail = { scope: string; pages: string[] };
export const emptyTrail: Trail = { scope: "", pages: [] };

function parts(url: string) {
  const [path, query] = url.split("?", 2);
  return { path, params: new URLSearchParams(query) };
}

function inventoryParent(params: URLSearchParams, keepItem = false) {
  const query = new URLSearchParams();
  for (const key of keepItem ? ["storage", "at", "item"] : ["storage", "at"]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  return "/inventory" + (query.size ? "?" + query.toString() : "");
}

export function parentPage(url: string): string {
  const { path, params } = parts(url);
  if (path === "/inventory") {
    if (params.has("item") || params.has("mode")) return inventoryParent(params, params.get("mode") === "edit");
    if (params.has("at") || params.has("storage")) return "/inventory";
  }
  if (path === "/inventory/walk") return inventoryParent(params);
  if (path === "/inventory/storage") return "/inventory";
  if (path === "/assist" || path === "/setup" || path.startsWith("/setup/")) return "/assets";
  if (path === "/assets/scan") return "/assets/new";
  if (path === "/map" && params.has("place")) return "/map?type=storage";
  if (path === "/map" && params.has("type")) return "/map";
  if (/^\/(maintenance|compliance)(\/|$)/.test(path)) return "/upkeep";
  if (path === "/upkeep/binder") return "/upkeep";
  if (path.startsWith("/settings/")) return "/settings";
  if (path.startsWith("/locations/notes/")) return "/locations";
  if (/^\/(assets|locations|walkthroughs)\/[^/]+\/(edit|add|report)$/.test(path)) return path.slice(0, path.lastIndexOf("/"));
  if (/^\/(assets|work-orders|walkthroughs|locations|projects|vendors|invoices|messages|price-book|utilities)\//.test(path))
    return "/" + path.split("/")[1];
  return "/dashboard";
}

// Filter and sort updates change the return address, not the number of taps
// needed to leave a list. An inventory item and its editor are separate screens.
function screen(url: string) {
  const { path, params } = parts(url);
  if (path === "/inventory") return inventoryParent(params, true) + "|" + (params.get("mode") ?? "");
  if (path === "/map") return path + "|" + (params.get("place") || params.get("type") || "");
  if (path === "/assets" && params.has("rename")) return path + "|rename";
  return path;
}

function isEditor(url: string) {
  const { path, params } = parts(url);
  return /\/(new|edit|add|quick)$/.test(path) || (path === "/inventory" && params.has("mode"));
}

export function visit(trail: Trail, scope: string, url: string): Trail {
  if (!scope || !/^\/[a-z]/.test(url) || url.includes("\\") || url.includes("#")) return emptyTrail;
  const pages = scope === trail.scope ? trail.pages : [];
  if (pages.at(-1) === url) return trail;
  const key = screen(url);
  if (key === "/dashboard") return { scope, pages: [url] };
  const found = pages.findIndex(page => screen(page) === key);
  if (found >= 0) return { scope, pages: [...pages.slice(0, found), url] };
  // A completed form can redirect to a newly-created record. Never reopen
  // the form on Back, or alternate endlessly between a record and its editor.
  const last = pages.at(-1);
  const returningToParent = last && screen(parentPage(last)) === key;
  const previous = last && (isEditor(last) || returningToParent) ? pages.slice(0, -1) : pages;
  return { scope, pages: [...previous.slice(-29), url] };
}

export function backTarget(trail: Trail): string {
  const current = trail.pages.at(-1) ?? "/dashboard";
  const previous = trail.pages.at(-2);
  const parent = parentPage(current);
  if (!previous || parent === current) return parent === current ? "/dashboard" : parent;
  return previous;
}
