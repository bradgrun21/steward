// Countywide employer worksites, not available crews or individual contractors.
// https://www.bls.gov/cew/additional-resources/open-data/csv-data-slices.htm
export type EmployerData = Record<string, { period: string; url: string; counts: Record<string, number> }>;

const counties = { Starr: "48427", Hidalgo: "48215", Willacy: "48489", Cameron: "48061" };
const fields = "area_fips,own_code,industry_code,agglvl_code,size_code,year,qtr,disclosure_code,qtrly_estabs";
const day = 86_400_000;

// QCEW's numeric and code fields contain no embedded delimiters. Validate the
// slice layout, geographic level and period before accepting any observations.
function readCounts(csv: string, fips: string, year: string, quarter: string) {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  if (header.replaceAll('"', "").split(",", 9).join(",") !== fields) return;
  const counts: Record<string, number> = {};
  for (const line of lines) {
    const [area, owner, industry, level, size, y, q, disclosure, value] =
      line.split(",", 9).map((s) => s.replace(/^"(.*)"$/, "$1").trim());
    if (area !== fips || owner !== "5" || level !== "78" || size !== "0" ||
        y !== year || q !== quarter || !/^\d{6}$/.test(industry)) continue;
    // BLS can withhold employment and wages (N) but still publish a count.
    // Never use a missing value or suppressed zero as evidence of no supply.
    if (!/^\d{1,8}$/.test(value) || (disclosure && (disclosure !== "N" || Number(value) === 0))) continue;
    counts[industry] = Number(value);
  }
  if (Object.keys(counts).length) return counts;
}

async function countySnapshot(fips: string, target: number, signal: AbortSignal) {
  for (const index of [target, target - 1]) {
    const year = String(Math.floor(index / 4));
    const quarter = String(index % 4 + 1);
    const url = `https://data.bls.gov/cew/data/api/${year}/${quarter}/area/${fips}.csv`;
    const response = await fetch(url, {
      signal, cache: "no-store", redirect: "error",
      headers: { Accept: "text/csv, text/plain", "User-Agent": "Steward/1.0 (RGV county employment statistics)" },
    });
    if (response.status === 404) continue; // New quarter not published yet.
    if (!response.ok) return;
    const counts = readCounts(await response.text(), fips, year, quarter);
    if (counts) return { period: `${year} Q${quarter}`, url, counts };
    return;
  }
}

type Cached = { snapshot?: EmployerData[string]; refreshed: number; retryAt: number };
const cache = new Map<string, Cached>();
let inFlight: Promise<EmployerData> | undefined;

async function refresh() {
  const now = Date.now();
  const date = new Date(now);
  // Full files normally appear five to six months after the quarter ends.
  const target = date.getUTCFullYear() * 4 + Math.floor((date.getUTCMonth() - 5) / 3) - 1;
  const signal = AbortSignal.timeout(3200); // One shared budget, including fallbacks.
  const result: EmployerData = {};
  await Promise.all(Object.entries(counties).map(async ([name, fips]) => {
    let entry = cache.get(name);
    if (!entry || now >= entry.retryAt) {
      const snapshot = await countySnapshot(fips, target, signal).catch(() => undefined);
      entry = snapshot
        ? { snapshot, refreshed: now, retryAt: now + day }
        : { snapshot: entry?.snapshot, refreshed: entry?.refreshed ?? 0, retryAt: now + 30 * 60_000 };
      cache.set(name, entry);
    }
    // Preserve the actual period on a transient failure, then omit stale data.
    if (entry.snapshot && now - entry.refreshed < 14 * day) result[name] = entry.snapshot;
  }));
  return result;
}

export async function getEmployers(): Promise<EmployerData> {
  inFlight ??= refresh().finally(() => { inFlight = undefined; });
  return inFlight;
}
