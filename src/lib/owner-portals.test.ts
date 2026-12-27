import assert from "node:assert/strict";
import test from "node:test";
import { parseEcon, parseFour } from "./owner-portals";

const today = "2027-01-01";
const table = (rows: string) =>
  `<table><tr><th>Project</th><th>Owner</th><th>Bids due</th><th>Status</th></tr>${rows}</table>`;
const bid = (city: string, day = 2, status = "Open") => `<tr><td><strong>Water &amp; Power</strong>
<span>RFP No. 001 &middot; Main Road, ${city}, TX</span><ul><li>Plans</li></ul></td>
<td>City of Edinburg</td><td>January ${day}, 2027</td><td><span>${status}</span></td></tr>`;

test("E-CON uses the project location and future open dates, excluding owner and footer cities", () => {
  const rows = bid("McAllen") + bid("Houston") + bid("Mission", 1) + bid("Edinburg", 3, "Closed");
  const found = parseEcon(table(rows) + "<p>Pharr, TX</p>", today);
  assert.equal(found.length, 1);
  assert.equal(found[0].name, "E-CON Group · Water & Power");
  assert.deepEqual(found[0].cities, ["McAllen"]);
  assert.equal(found[0].deadline, "2027-01-02");
  assert.match(found[0].reason, /unconfirmed/);
  assert.equal(found[0].id, parseEcon(table(bid("McAllen", 5)), today)[0].id);
  assert.deepEqual(parseEcon(table("<tr><td>No open bids right now.</td></tr>"), today), []);
  assert.throws(() => parseEcon(table(bid("Edinburg", 32)), today));
  assert.throws(() => parseEcon("<html>Unavailable</html>", today));
});

const list = `<button>See all <!-- -->4<!-- --> communities</button><ul>
<li><b>Lake</b><span>PHARR, TX</span>Framing &middot; Landscaping</li>
<li>Hills Palmview, TX Trim</li><li>East Donna, TX Landscaping</li>
<li>West Weslaco, TX Landscaping</li></ul><h3>Already Working With Us?</h3>`;

test("Four Pillars combines only local landscaping packages and rejects broken responses", () => {
  const found = parseFour(list, today);
  assert.equal(found.length, 1);
  assert.equal(found[0].id, "four-pillars");
  assert.deepEqual(found[0].cities, ["Pharr", "Weslaco"]);
  assert.match(found[0].reason, /Lake, West/);
  assert.deepEqual(parseFour(list.replaceAll("Landscaping", "Framing"), today), []);
  assert.throws(() => parseFour(list.replace("4", "5"), today));
  assert.throws(() => parseFour("<html>Unavailable</html>", today));
});
