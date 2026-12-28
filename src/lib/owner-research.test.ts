import assert from "node:assert/strict";
import test from "node:test";
import { readCandidates, researchInput } from "./owner-research";

const phone = "(956) 555-0123";
const email = "office@example.org";
const href = "https://example.org/mission";
const quote = "Mission office " + phone + " " + email;
function citation(cited_text = quote, url = href) {
  return { type: "web_search_result_location" as const, title: null, encrypted_index: "test", cited_text, url };
}
const line = { text: phone + "|" + email + "|Mission office", citations: [citation()] };

test("research sends just the selected business name and cities", () => {
  const lead = { name: "Example Hall", cities: ["Mission" as const], notes: "Private", id: "123", phone, email };
  assert.deepEqual(JSON.parse(researchInput(lead)), { name: lead.name, cities: lead.cities });
});

test("a split block needs one citation containing all returned contact fields", () => {
  assert.deepEqual(
    readCandidates([{ text: phone + "|", citations: null }, { ...line, text: email + "|Mission office" }, line]),
    [{ phone, email, contact: "Mission office", href, quote }],
  );
  assert.deepEqual(readCandidates([{ ...line, citations: [citation(phone), citation(email)] }]), []);
  assert.deepEqual(readCandidates([{ ...line, citations: null }]), []);
  assert.deepEqual(readCandidates([{ ...line, text: "9565550123|" + email + "|" }]), []);
  assert.deepEqual(readCandidates([{ ...line, text: "|fice@example.org|" }]), []);
});

test("rejects unsafe links, personal numbers, injected fields and unsubstantiated roles", () => {
  for (const url of [
    "http://example.org",
    "https://person@example.org",
    "javascript:alert(1)",
    "https://127.0.0.1",
    "https://example.local",
    "https://example.org\\a",
  ])
    assert.deepEqual(readCandidates([{ ...line, citations: [citation(quote, url)] }]), []);
  for (const label of ["Cell", "Fax", "Mobile", "Personal", "Emergency"])
    assert.deepEqual(readCandidates([{ ...line, citations: [citation(label + " " + quote)] }]), []);
  assert.deepEqual(readCandidates([{ ...line, text: "|office@example.org?bcc=other@example.org|" }]), []);
  const result = readCandidates([
    { ...line, text: phone + "||Director" },
    { ...line, text: "|" + email + "|" },
  ]);
  assert.deepEqual(
    result.map((r) => [r.contact, r.phone, r.email]),
    [
      ["Business contact", phone, ""],
      ["Business contact", "", email],
    ],
  );
});

test("deduplicates equivalent numbers and caps results", () => {
  const byPhone = (number: string) => ({ text: number + "||", citations: [citation(number)] });
  const records = [phone, "956.555.0123", "956-555-0124", "956-555-0125", "956-555-0126"].map(byPhone);
  assert.deepEqual(
    readCandidates(records).map((r) => r.phone),
    [phone, "956-555-0124", "956-555-0125"],
  );
});

test("only a named public manager with a cited role can be attached to a candidate", () => {
  const find = (name: string) =>
    readCandidates([{ text: phone + "||Manager|" + name, citations: [citation("Manager Alex Sample " + phone)] }])[0];
  assert.equal(find("Alex Sample").person, "Alex Sample");
  assert.equal(find("Unknown Name").person, undefined);
});
