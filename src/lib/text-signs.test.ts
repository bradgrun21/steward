import assert from "node:assert/strict";
import { test } from "node:test";
import { contactCard, placeRef, readRef, signText, smsLink } from "./text-signs";

test("text links and room codes", () => {
  assert.equal(smsLink("+19565550100"), "sms:+19565550100");
  assert.equal(smsLink("+19565550100", "Nursery: "), "sms:+19565550100?&body=Nursery%3A%20");
  const id = "41a971c6-a1fc-43e7-8a9e-c66b4f000000";
  assert.equal(placeRef(id), "41a971");
  const text = signText("Children's Building › Nursery", id) + "toilet is clogged";
  assert.deepEqual(readRef(text), { ref: "41a971", rest: "Children's Building › Nursery: toilet is clogged" });
  assert.equal(readRef("toilet is clogged"), null);
  assert.equal(readRef("see (ref page 4)"), null);
});

test("contact card", () => {
  const card = contactCard("Grun Solutions Maintenance", "Grun Solutions, LLC", "+19565550100", "https://x.example/txt");
  assert.ok(card.startsWith("BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Grun Solutions Maintenance\r\n"));
  assert.ok(card.includes("ORG:Grun Solutions\\, LLC\r\n"));
  assert.ok(card.includes("TEL;TYPE=CELL,TEXT:+19565550100\r\n"));
  assert.ok(card.endsWith("END:VCARD\r\n"));
});
