import assert from "node:assert/strict";
import { test } from "node:test";
import { briefDue, briefEmail, briefSms, localNow, parseEmails, parsePhones, type BriefSection } from "./brief-rules";

test("phone numbers are tidied and bad ones reported", () => {
  const r = parsePhones("(956) 555-0100\n+1 956 555 0101, 9565550100\n12345");
  assert.deepEqual(r.phones, ["9565550100", "9565550101"]);
  assert.deepEqual(r.bad, ["12345"]);
});

test("emails are tidied and bad ones reported", () => {
  const r = parseEmails("A@Example.com, b@example.com\nnot-an-email a@example.com");
  assert.deepEqual(r.emails, ["a@example.com", "b@example.com"]);
  assert.deepEqual(r.bad, ["not-an-email"]);
});

test("local time follows the organisation's time zone", () => {
  // 13:30 UTC on a Saturday is 7:30am in Chicago (CST)
  const n = localNow("America/Chicago", new Date("2026-12-19T13:30:00Z"));
  assert.deepEqual(n, { date: "2026-12-19", hour: 7, weekend: true, monday: false });
  assert.equal(localNow("America/Chicago", new Date("2026-12-21T13:30:00Z")).monday, true);
});

test("the brief goes once a day, after the chosen hour", () => {
  const s = { on: true, hour: 7, phones: ["9565550100"] };
  const at = (hour: number, weekend = false) => ({ date: "2026-12-17", hour, weekend });
  assert.equal(briefDue(s, null, at(6)), false);
  assert.equal(briefDue(s, null, at(7)), true);
  assert.equal(briefDue(s, "2026-12-16", at(9)), true);
  assert.equal(briefDue(s, "2026-12-17", at(9)), false);
  assert.equal(briefDue(s, null, at(22)), false);
  assert.equal(briefDue({ ...s, on: false }, null, at(8)), false);
  assert.equal(briefDue({ on: true, hour: 7 }, null, at(8)), false);
  assert.equal(briefDue({ ...s, weekdays: true }, null, at(8, true)), false);
  assert.equal(briefDue(s, null, at(8, true)), true);
});

const sections: BriefSection[] = [
  { key: "today", title: "On today", short: "on today", items: [{ text: "#12 Hood cleaning, Acme at 9:00", href: "/work-orders/a" }] },
  { key: "waiting", title: "Waiting on you", short: "waiting on you", items: [] },
  { key: "stuck", title: "Gone quiet", short: "stuck", items: [{ text: "#9 Leak", href: "/work-orders/b" }, { text: "#7 Door", href: "/work-orders/c" }] },
];

test("the text gives counts and the link", () => {
  assert.equal(
    briefSms("Grun Solutions LLC", sections, "https://x.test/brief", "Reply STOP to opt out, HELP for help."),
    "Grun Solutions LLC: Morning brief. 1 on today, 2 stuck. https://x.test/brief Reply STOP to opt out, HELP for help.",
  );
  assert.match(briefSms("G", [], null, "F"), /Nothing needs you today\. F$/);
});

test("the email lists every item with its link", () => {
  const e = briefEmail("Palm Valley", "Thu, Dec 17", sections, "https://x.test");
  assert.match(e.subject, /3 things today/);
  assert.match(e.text, /ON TODAY \(1\)\n- #12 Hood cleaning, Acme at 9:00\n {2}https:\/\/x\.test\/work-orders\/a/);
  assert.ok(!e.text.includes("WAITING ON YOU"));
  assert.match(briefEmail("P", "d", [], "").subject, /all clear/);
});
