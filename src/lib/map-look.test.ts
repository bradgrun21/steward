import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanIcon, cleanLabel, pinText } from "./map-look";

test("map label is trimmed and kept short", () => {
  assert.equal(cleanLabel("  1 "), "1");
  assert.equal(cleanLabel("RTU-12B"), "RTU-1");
  assert.equal(cleanLabel("   "), null);
});

test("map icon takes one emoji and nothing else", () => {
  assert.equal(cleanIcon("❄️"), "❄️");
  assert.equal(cleanIcon("🌀🌀"), "🌀");
  assert.equal(cleanIcon("not an emoji"), null);
  assert.equal(cleanIcon("<b>"), null);
  assert.equal(cleanIcon(""), null);
});

test("pin text uses the unit's own number when it has one", () => {
  assert.equal(pinText(7), "7");
  assert.equal(pinText(7, "1"), "1");
  assert.equal(pinText(7, "1", "❄️"), "❄️1");
  assert.equal(pinText(7, null, "❄️"), "❄️7");
});
