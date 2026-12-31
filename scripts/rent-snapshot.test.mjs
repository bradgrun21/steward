import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { prepare } from "./rent-snapshot.mjs";

const checked = "2025-12-01";
const monthly_searches = Object.fromEntries(Array.from({ length: 12 }, (_, i) =>
  [new Date(Date.UTC(2024, 11 + i, 1)).toISOString().slice(0, 7), i * 10]));
const row = (keyword = "plumber near me", changes = {}) => ({
  keyword, search_volume: 50, cpc: 9.21, monthly_searches, ...changes,
});
const page = (region = {}, keywords = [row()]) => ({
  searched: { language: "English", country: "United States", region: "Texas", currency: "USD", city: "McAllen", ...region },
  keywords,
});
const sample = {
  city: "McAllen", service: "Plumbing", checked, query: "plumber McAllen TX",
  results: ["local", "directory", "other"].map(kind => ({ kind, title: kind, url: "https://" + kind + ".example/" })),
};
const unpack = packed => {
  assert.ok(packed.startsWith("gz:"));
  return JSON.parse(gunzipSync(Buffer.from(packed.slice(3), "base64")));
};
const prepareData = input => unpack(prepare(input, checked));

test("keeps direct, state, Spanish and national observations separate, including normalized Peñitas", () => {
  const named = row("plumber penitas tx", { cpc: null });
  const pages = [
    { result: page({ city: "Peñitas" }) },
    page({ city: null }, [named]),
    page({ city: undefined, language: "Spanish" }, [row("plomero Peñitas tx")]),
    page({ city: undefined, region: undefined }, [named]),
  ];
  const result = prepareData({ pages, searches: [sample] });
  assert.equal(result.v, 1);
  assert.deepEqual(result.searches, [sample]);
  assert.deepEqual(result.keywords.map(k => k.kind), ["direct", "named", "spanish", "national"]);
  assert.deepEqual(result.keywords[0], { city: "Peñitas", service: "Plumbing", term: "plumber near me",
    kind: "direct", volume: 50, cpc: 9.21, end: "2025-11", checked });
  assert.equal(result.keywords[1].cpc, null);
  assert.ok(result.keywords.every(r => r.city === "Peñitas" && r.service === "Plumbing"));
});

test("maps every trade on a partial city scan, skips unavailable volume and drops unrelated metadata", () => {
  const { trades } = JSON.parse(readFileSync(new URL("../src/lib/rent-catalog.json", import.meta.url)));
  const pages = [page({}, trades.map((t, i) => row(t.en, { search_volume: i === 0 ? null : i === 1 ? 0 : 1,
    internal: "discard" })))];
  const result = prepareData({ pages });
  assert.equal(result.keywords.length, 198);
  assert.deepEqual(result.keywords.map(r => r.service), trades.slice(2).map(t => t.name));
  assert.ok(!JSON.stringify(result).includes("discard"));
  assert.deepEqual(result.searches, []);
  assert.deepEqual(prepareData({ searches: [sample] }).keywords, []);
});

test("rejects empty, duplicate, malformed, out-of-area, future and stale batches", () => {
  const badPages = [
    [], [page(), page()], [page({}, [])], [page({ country: "Mexico" })], [page({ region: "Florida" })],
    [page({ currency: "MXN" })], [page({ city: "Laredo" })], [page({ language: "Spanish" })],
    [page({ city: null, region: null, language: "Spanish" }, [row("plomero mission tx")])],
    [page({ region: null })], [page({ city: null })], [page({}, [row("plumber near me"), row("PLUMBER NEAR ME")])],
    [page({}, [row("unknown")])],
  ];
  for (const pages of badPages) assert.throws(() => prepareData({ pages }));
  for (const changes of [
    { search_volume: undefined }, { search_volume: null }, { search_volume: 0 }, { search_volume: -1 },
    { cpc: -0.1 }, { monthly_searches: {} }, { monthly_searches: { ...monthly_searches, "2025-01": -1 } },
    { monthly_searches: { ...monthly_searches, "2025-13": null } },
    { monthly_searches: { ...monthly_searches, "2025-11": undefined } },
  ]) assert.throws(() => prepareData({ pages: [page({}, [row(undefined, changes)])] }));
  const gap = { ...monthly_searches, "2024-10": 20 };
  delete gap["2025-03"];
  assert.throws(() => prepareData({ pages: [page({}, [row(undefined, { monthly_searches: gap })])] }));
  for (const day of ["2025-02-30", "2025-11-30", "2026-04-01", "2099-04-01"])
    assert.throws(() => prepare({ pages: [page()] }, day));
  assert.throws(() => prepareData({ pages: null }));
  assert.throws(() => prepareData({ unrelated: [], searches: [sample] }));
});

test("requires distinct public HTTPS sources, valid cities, reviewed samples and clean result fields", () => {
  const result = sample.results[0];
  for (const changes of [
    { url: "http://local.example/" }, { url: "https://www.other.example/different" },
    { url: "https://local.example:444/path" }, { url: "https://local.example/?q=abc" },
    { url: "https://name@local.example/" }, { url: "https://127.0.0.1/" }, { url: "javascript:alert(1)" },
    { kind: "ad" }, { title: "" }, { notes: "discard" },
  ]) assert.throws(() => prepareData({ searches: [{ ...sample, results: [{ ...result, ...changes }, ...sample.results.slice(1)] }] }));
  for (const changes of [
    { city: "Houston" }, { service: "Unknown" }, { checked: "2025-12-02" }, { checked: "2025-07-01" },
    { results: [result] }, { query: "plumber Austin TX" }, { personal: "discard" },
  ]) assert.throws(() => prepareData({ searches: [{ ...sample, ...changes }] }));
  assert.throws(() => prepareData({ searches: [sample, sample] }));
});

test("CLI writes only a delivery envelope, or fails without printing source data", () => {
  const cli = fileURLToPath(new URL("./rent-snapshot.mjs", import.meta.url));
  const run = input => spawnSync(process.execPath, [cli, checked], { input, encoding: "utf8" });
  const ok = run(JSON.stringify({ searches: [sample] }));
  assert.equal(ok.status, 0);
  assert.equal(ok.stderr, "");
  assert.deepEqual(unpack(ok.stdout), { v: 1, keywords: [], searches: [sample] });
  const fail = run("discard");
  assert.equal(fail.status, 1);
  assert.equal(fail.stdout, "");
  assert.ok(!fail.stderr.includes("discard"));
});
