import assert from "node:assert/strict";
import test from "node:test";
import { checkVisit, officeDraft } from "./office-conflicts";
import { editHours, emptyHours, hoursIssue, type OfficeHours } from "./office-hours";
import { vendorVisits } from "./office-visits";

const today = "2026-12-28";
const day = "2026-12-29";
const sites = new Map([["n", "North"], ["s", "South"]]);
const vendor = { id: "v", name: "Mats", email: "vendor@example.org", phone: null };
const [visit] = vendorVisits([{
  id: "mats", title: "Swap mats", vendorId: vendor.id, assetId: null, locationId: "n",
  nextDueDate: "2026-12-15", intervalUnit: "week", intervalValue: 2, active: true,
}], [], today, "2027-01-03");
function form(values: Record<string, string>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(values)) fd.set(key, value);
  return fd;
}
function save(settings: OfficeHours, values: Record<string, string>) {
  const result = editHours(settings, form(values), [...sites.keys()], today);
  if ("error" in result) assert.fail(result.error);
  return result.value;
}
const closure = { action: "change", mode: "closed", site: "", from: today, through: "2027-01-03", note: "Internal PTO" };
const week = {
  action: "week", site: "", mode0:"closed", mode1:"unset", mode2:"open", open2:"08:00", close2:"17:00",
  mode3:"unset", mode4:"unset", mode5:"unset", mode6:"unset",
};

test("an all-building holiday covers an alternating visit without requiring regular hours", () => {
  assert.equal(hoursIssue(emptyHours(), "n", day), null);
  const saved = save(emptyHours(), closure);
  const row = checkVisit("org", saved, visit, vendor, "n", sites);
  assert.ok(row);
  assert.equal(row.issue.reason, "closed");
  assert.equal(row.at, day);
  assert.equal(hoursIssue(saved, "s", "2027-01-03T20:00")?.reason, "closed");
  assert.equal(hoursIssue(saved, "s", "2027-01-04"), null);
  const draft = officeDraft("Chapel", row);
  assert.match(draft.text, /Dec 29, 2026/);
  assert.match(draft.text, /North/);
  assert.doesNotMatch(draft.text, /PTO|Internal|Swap mats/);
  assert.match(draft.text, /regular visit/);
  const removed = save(saved, { action:"remove", id:saved.changes[0].id });
  assert.equal(checkVisit("org", removed, visit, vendor, "n", sites), null);
});

test("opening is inclusive, closing is exclusive, untimed visits are not assumed to arrive at midnight", () => {
  const regular = save(emptyHours(), week);
  assert.equal(hoursIssue(regular, "s", day), null);
  for (const time of ["08:00","11:00","16:59"]) assert.equal(hoursIssue(regular, "n", day + "T" + time), null);
  for (const time of ["07:59","17:00","21:45"]) assert.equal(hoursIssue(regular, "n", day + "T" + time)?.reason, "outside");
  const changed = save(regular, {...week, close2:"15:00"});
  assert.equal(hoursIssue(changed, "s", day)?.reason, "verify");
  assert.equal(hoursIssue(changed, "s", "2027-02-02"), null);
  assert.equal(hoursIssue(changed, "s", "2027-02-02T16:00")?.reason, "outside");
});

test("building exceptions override client closures and regular rules, with no guessing about unknown locations", () => {
  const regular = save(save(emptyHours(), week), {...week, site:"s", close2:"19:00"});
  assert.equal(hoursIssue(regular, "s", day + "T18:00"), null);
  const saved = save(save(regular, closure), {...closure, site:"s", mode:"open", open:"12:00", close:"14:00"});
  assert.equal(hoursIssue(saved, "s", day + "T13:00"), null);
  assert.equal(hoursIssue(saved, "s", day + "T15:00")?.reason, "outside");
  assert.equal(hoursIssue(saved, "s", day)?.reason, "verify");
  assert.equal(hoursIssue(saved, "n", day + "T13:00")?.reason, "closed");
  assert.equal(checkVisit("org", saved, visit, vendor, "", sites)?.issue.reason, "location");
});

test("reject invalid dates, overlap, invalid times, stale changes and foreign buildings", () => {
  const saved = save(emptyHours(), closure);
  for (const invalid of [
    {...closure, through:"2027-02-29"}, {...closure, through:"2026-12-26"}, {...closure, through:"2028-01-01"},
    {...closure, site:"unknown"}, {...closure, site:"n", mode:"open", open:"12:00",close:"12:00"},
    {...closure, from:"2027-01-03", through:"2027-01-10"}, {...closure, id:"gone"},
    {...week, open2:"29:00"}, {...week, open2:"17:30"},
  ]) assert.ok("error" in editHours(saved, form(invalid), [...sites.keys()], today));
});

test("changing an unrelated note retains the review while different hours, date, vendor or client invalidate it", () => {
  const saved = save(emptyHours(), closure);
  const key = checkVisit("org", saved, visit, vendor, "n", sites)!.key;
  const edit = {...closure, id:saved.changes[0].id, note:"Updated"};
  assert.equal(checkVisit("org", save(saved, edit), visit, vendor, "n", sites)?.key, key);
  const shorter = save(saved, {...edit, mode:"open",open:"09:00",close:"10:00"});
  for (const row of [
    checkVisit("org", shorter, visit, vendor, "n", sites),
    checkVisit("org", saved, {...visit, at:day + "T10:00"}, vendor, "n", sites),
    checkVisit("org", saved, visit, {...vendor, email:"new@example.org"}, "n", sites),
    checkVisit("other", saved, visit, vendor, "n", sites),
  ]) assert.ok(row && row.key !== key);
});
