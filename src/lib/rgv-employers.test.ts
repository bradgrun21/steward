import assert from "node:assert/strict";
import test from "node:test";
import { getEmployers } from "./rgv-employers";

const header = '"area_fips","own_code","industry_code","agglvl_code","size_code","year","qtr","disclosure_code","qtrly_estabs","month1_emplvl"';
const day = 86_400_000;

test("county employer slices retain published private worksites, cache successes and isolate failures", async (t) => {
  let now = Date.UTC(2026, 11, 31);
  t.mock.method(Date, "now", () => now);
  const calls: string[] = [];
  let outage = false;
  let repaired = false;
  const signals = new Set<AbortSignal>();
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    calls.push(url);
    if (options.signal) signals.add(options.signal);
    if (outage) throw new Error("offline");
    const [, q, fips] = url.match(/^https:\/\/data\.bls\.gov\/cew\/data\/api\/2026\/(\d)\/area\/(\d{5})\.csv$/) ?? [];
    if (fips === "48427" && q === "2") return new Response(null, { status: 404 });
    if (!repaired && fips === "48489") return new Response("Access denied");
    if (!repaired && fips === "48061") return new Response(null, { status: 503 });
    return new Response([
      header,
      `"${fips}","5","238220","78","0","2026","${q}"," ",12,71`,
      `${fips},5,238210,78,0,2026,${q},N,2,0`,
      `${fips},5,236118,78,0,2026,${q},N,0,0`,
      `${fips},5,238160,78,0,2026,${q}, , ,0`,
      `${fips},5,238330,78,0,2026,${q}, ,-1,0`,
      `${fips},5,238310,78,0,2026,${q}, ,0,0`,
      `${fips},3,238220,78,0,2026,${q}, ,81,0`,
      `${fips},5,238220,78,1,2026,${q}, ,82,0`,
      `${fips},5,23822,77,0,2026,${q}, ,83,0`,
      `${fips},5,238220,78,0,2025,${q}, ,84,0`,
      `48001,5,238220,78,0,2026,${q}, ,85,0`,
    ].join("\r\n"));
  });
  const [first, concurrent] = await Promise.all([getEmployers(), getEmployers()]);
  assert.deepEqual(first, concurrent);
  assert.equal(calls.length, 5);
  assert.equal(signals.size, 1);
  assert.deepEqual(Object.keys(first).sort(), ["Hidalgo", "Starr"]);
  assert.equal(first.Starr.period, "2026 Q1");
  assert.equal(first.Starr.url, "https://data.bls.gov/cew/data/api/2026/1/area/48427.csv");
  assert.deepEqual(first.Hidalgo.counts, { "238220": 12, "238210": 2, "238310": 0 });
  assert.equal(first.Hidalgo.period, "2026 Q2");
  assert.equal(first.Hidalgo.url, "https://data.bls.gov/cew/data/api/2026/2/area/48215.csv");
  repaired = true;
  assert.deepEqual(await getEmployers(), first);
  assert.equal(calls.length, 5);
  now += 31 * 60_000;
  const recovered = await getEmployers();
  assert.deepEqual(Object.keys(recovered).sort(), ["Cameron", "Hidalgo", "Starr", "Willacy"]);
  assert.equal(calls.length, 7);
  outage = true;
  now += day;
  assert.deepEqual(await getEmployers(), recovered);
  assert.equal(calls.length, 11);
  now += 15 * day;
  assert.deepEqual(await getEmployers(), {});
});
