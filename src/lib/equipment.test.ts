import { test } from "node:test";
import assert from "node:assert/strict";
import { priceChange, readFindings, estimate, invoicePrice, identity } from "./equipment";

function source(quote: string, text = "Pricing|Original|supplier|2017|9200|catalog", url = "https://example.org/unit") {
  return readFindings(
    [
      {
        text,
        citations: [{ type: "web_search_result_location", title: null, url, cited_text: quote, encrypted_index: "" }],
      },
    ],
    "AB-123",
    2017,
    2026,
    ["Pricing", "Manuals"],
  );
}
const quote = "2017 AB123 USD 9,200";
test("prices require matching cited dollars, year and model", () => {
  assert.equal(source(quote)[0].price?.cents, 920000);
  for (const text of ["2017 AB123 $500", "AB123 $9200", "2017 AB1234 $9200", "2017 $9200"])
    assert.deepEqual(source(text), []);
  assert.deepEqual(source(quote, "Pricing|Original"), []);
  assert.deepEqual(source(quote, undefined, "javascript:alert()"), []);
  assert.deepEqual(
    readFindings([{ text: "Pricing|Original|supplier|2017|9200", citations: [] }], "AB123", 2017, 2026, ["Pricing"]),
    [],
  );
});
test("equipment-only exclusions apply to both invoices and web results", () => {
  const line = { description: "AB-123", detail: null, quantity: 2, amountCents: 1840000, unitCents: 920000 };
  assert.equal(invoicePrice(line, "AB123"), 920000);
  assert.equal(invoicePrice({ ...line, unitCents: null }, "AB123"), undefined);
  for (const detail of ["labor", "installed", "taxes", "permit", "shipping", "freight", "repair", "used", "delivery"]) {
    assert.equal(invoicePrice({ ...line, detail }, "AB123"), undefined);
    assert.deepEqual(source(quote + " " + detail), []);
  }
});
test("compare separate domains and keep comparable models out of exact ranges", () => {
  const a = source(quote),
    b = source("2017 AB123 $9500", "Pricing|Original|manufacturer|2017|9500|MSRP", "https://maker.example/item");
  const c = source("2017 XY100 $5500", "Pricing|Original|comparable|2017|5500|XY100");
  assert.equal(estimate(c, "Original")?.confidence, "Low");
  assert.deepEqual(estimate([...a, ...b, ...c], "Original"), {
    confidence: "High",
    low: 920000,
    high: 950000,
    sources: 2,
  });
  assert.equal(estimate(a, "Replacement"), null);
  assert.equal(estimate([...a, ...a], "Original")?.sources, 1);
});
test("replacement must be current and manuals must be requested", () => {
  assert.equal(source("AB123 $9100", "Pricing|Replacement|supplier|2026|9100|AB123").length, 1);
  assert.equal(source(quote, "Pricing|Replacement|supplier|2017|9200|AB123").length, 0);
  assert.equal(source("Owner guide", "Manuals|Owner guide").length, 1);
  assert.equal(source("Filter", "Parts|Filter").length, 0);
});
test("changing the unit invalidates findings", () => {
  const unit = { manufacturer: "A", model: "B", serialNumber: "C", installDate: null };
  assert.notEqual(identity(unit), identity({ ...unit, serialNumber: "D" }));
});

test("price change needs both periods", () => {
  const old = source(quote);
  assert.equal(priceChange(old), null);
  const current = source("AB123 $14,800", "Pricing|Replacement|supplier|2026|14800|unit");
  assert.equal(priceChange([...old, ...current]), "60.9%");
});
