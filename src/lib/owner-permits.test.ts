import assert from "node:assert/strict";
import test from "node:test";
import { cities } from "./owner-model";
import { parsePermits, permitsUrl, readPermits } from "./owner-permits";

const day = "2026-12-27";
const record = {
  application_id: "1234",
  applicationstatus: "Received",
  license_type: "MB",
  trade_name: "Example Cafe",
  owner: "private field",
  address: "100 Sample St",
  address_2: "Suite 1",
  city: "Mcallen",
  state: "TX",
  submission_date: "2026-12-23T00:00:00.000",
};
const outlet = {
  outlet_name: "EXAMPLE CAFE",
  outlet_city: "MCALLEN",
  outlet_address: "100 SAMPLE STREET STE 1",
  outlet_state: "TX",
  outlet_naics_code: "722511",
  outlet_permit_issue_date: "2026-12-07T00:00:00.000",
};

test("public queries restrict premises fields, six cities and rolling date", () => {
  for (const source of ["TABC", "Texas sales permits"] as const) {
    const url = new URL(permitsUrl(source, day));
    assert.equal(url.origin, "https://data.texas.gov");
    const where = url.searchParams.get("$where")!;
    for (const city of cities) assert.ok(where.includes("'" + city.toUpperCase() + "'"));
    assert.ok(where.includes("2026-12-07T"));
    assert.doesNotMatch(url.searchParams.get("$select")!, /owner|taxpayer/);
  }
});
test("single prospect per venue across permits and applications, no personal fallback", () => {
  const rows = [
    record,
    { ...record, application_id: "8765", license_type: "FB" },
    ...[
      { trade_name: "" },
      { state: "NM" },
      { city: "Elsewhere" },
      { submission_date: "2026-12-06" },
      { submission_date: "2026-12-30" },
      { applicationstatus: "Withdrawn" },
      { address_2: "Apt 1" },
      { license_type: "NT" },
    ].map((change) => ({ ...record, ...change, trade_name: "trade_name" in change ? change.trade_name : "Other" })),
  ];
  const cards = parsePermits("TABC", JSON.stringify(rows), day);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].kind, "Permit");
  assert.equal(cards[0].cities[0], "McAllen");
  assert.doesNotMatch(JSON.stringify(cards), /private field/);
  assert.match(cards[0].reason, /No cleaning request confirmed/);
  assert.equal(new URL(cards[0].portal).hostname, "www.google.com");
  const sales = parsePermits(
    "Texas sales permits",
    JSON.stringify([outlet, { ...outlet, outlet_name: "Different", outlet_naics_code: "454110" }]),
    day,
  );
  assert.equal(sales.length, 1);
  assert.equal(sales[0].id, cards[0].id);
  assert.equal(parsePermits("Texas sales permits", JSON.stringify([outlet]), "2026-12-28").length, 0);
  assert.throws(() => parsePermits("TABC", '[{"changed":true}]', day));
});

test("pages both public feeds past empty matches and merges duplicate stores across pages", async () => {
  for (const source of ["TABC", "Texas sales permits"] as const) {
    const fields = source === "TABC" ? record : outlet;
    const key = source === "TABC" ? "trade_name" : "outlet_name";
    const limit = Number(new URL(permitsUrl(source, day)).searchParams.get("$limit"));
    const offsets: number[] = [];
    const batch = await readPermits(source, day, async (raw) => {
      const params = new URL(raw).searchParams;
      assert.match(params.get("$order")!, /,:id ASC$/);
      const offset = Number(params.get("$offset"));
      offsets.push(offset);
      if (!offset) return JSON.stringify(Array(limit).fill({ ...fields, [key]: "Mobile food truck" }));
      if (offset === limit) return JSON.stringify(Array(limit).fill(fields));
      assert.equal(offset, 2 * limit);
      return JSON.stringify([fields, { ...fields, [key]: "Second shop" }]);
    });
    assert.deepEqual(offsets, [0, limit, 2 * limit]);
    assert.equal(batch.length, 2);
    assert.equal(batch[1].name, "Second shop");
  }
});
test("repeated full pages and partial network failures reject the scan for retry", async () => {
  const limit = Number(new URL(permitsUrl("TABC", day)).searchParams.get("$limit"));
  const full = JSON.stringify(Array(limit).fill(record));
  let calls = 0;
  await assert.rejects(
    readPermits("TABC", day, async () => {
      assert.ok(++calls <= 2);
      return full;
    }),
    /repeated a page/,
  );
  assert.equal(calls, 2);
  await assert.rejects(
    readPermits("TABC", day, async (url) => {
      if (new URL(url).searchParams.get("$offset") !== "0") throw Error("unavailable");
      return full;
    }),
    /unavailable/,
  );
});
