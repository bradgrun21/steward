import assert from "node:assert/strict";
import test from "node:test";
import { leadGoogleLinks } from "./owner-google";
import { initial, opportunity, type Lead } from "./owner-model";

const lead: Lead = {
  ...opportunity.parse({
    id: "private-key", name: "A&B's Painting #3", cities: ["Peñitas", "Mission"], kind: "Referral",
    service: "Painting", reason: "Referral", phone: "956-555-0123", checked: "2026-12-31",
  }),
  ...initial, revision: 1, notes: "private notes", person: "Private Name",
};
const place = "https://www.google.com/maps/search/?api=1&query=A&query_place_id=ChIJ-demo_123&token=ignored";

test("Google links encode the public name and local city without passing lead or contact data", () => {
  const links = leadGoogleLinks(lead, "Not a selected lead city");
  const query = "A&B's Painting #3, Peñitas, TX";
  assert.equal(new URL(links.maps).origin, "https://www.google.com");
  assert.equal(new URL(links.search).origin, "https://www.google.com");
  assert.deepEqual(Object.fromEntries(new URL(links.maps).searchParams), { api: "1", query });
  assert.deepEqual(Object.fromEntries(new URL(links.search).searchParams), { q: query });
  assert.equal(links.portalIsMapsSearch, false);
});

test("use a saved Google place ID, but never pin a different city to that location", () => {
  const found = { ...lead, sources: [{ label: "Listing", href: place }] };
  const saved = new URL(leadGoogleLinks(found).maps);
  assert.equal(saved.searchParams.get("query_place_id"), "ChIJ-demo_123");
  assert.equal(saved.searchParams.has("token"), false);
  const other = leadGoogleLinks(found, "Mission");
  assert.equal(new URL(other.maps).searchParams.has("query_place_id"), false);
  assert.equal(new URL(other.search).searchParams.get("q"), "A&B's Painting #3, Mission, TX");
  const spoof = place.replace("google.com", "google.com.example.org");
  assert.deepEqual(leadGoogleLinks({ ...lead, portal: spoof }), leadGoogleLinks(lead));
});

test("preserve permit addresses, prefer saved place IDs and keep standalone website links", () => {
  const query = "Example, 100 First St, Mission, TX";
  const portal = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(query);
  const permit = leadGoogleLinks({ ...lead, kind: "Permit", portal });
  assert.equal(new URL(permit.maps).searchParams.get("query"), query);
  assert.equal(permit.portalIsMapsSearch, true);
  const contact = leadGoogleLinks({ ...lead, portal: "https://example.com",
    decision: { role: "Owner", best: "Call", checked: lead.checked, sources: [place], person: "",
      direct: "", email: "", office: "", officeEmail: "", note: "" } });
  assert.equal(new URL(contact.maps).searchParams.get("query_place_id"), "ChIJ-demo_123");
  assert.equal(contact.portalIsMapsSearch, false);
});
