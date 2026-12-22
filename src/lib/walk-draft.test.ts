import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { POST } from "@/app/api/walkthroughs/draft/route";
import { walkDraftGate } from "./walk-draft-access";
import { resolveWalkDraft, walkReading } from "./walk-draft";

const input = {
  note: "Lobby. Two lights out above the desk. Have Alex handle this before Sunday. High priority.",
  userId: "casey", locationId: null, today: "2026-12-21",
  team: [{ id: "casey", name: "Casey Reed" }, { id: "alex", name: "Alex Gómez" }],
  locations: [{ id: "lobby", name: "Lobby" }, { id: "office", name: "Office" }],
  trades: ["HVAC", "Electrical"],
};
const reading = walkReading.parse({
  title: "Replace lights above welcome desk", note: "Two lights out.", priority: "high",
  assignee: "Alex", room: "Lobby", category: "electrical", deadline: "before Sunday", dueDate: "2026-12-27",
});

test("walkthrough draft resolves a spoken assignment, room and local deadline without accepting model IDs", () => {
  const extra = walkReading.parse({ ...reading, assignedToId: "fake", locationId: "fake", send: true });
  assert.deepEqual(resolveWalkDraft(extra, input), {
    draft: {
      title: reading.title, note: reading.note, priority: "high", assignedToId: "alex",
      locationId: "lobby", category: "Electrical", dueDate: "2026-12-26",
    },
    flags: [],
  });
  assert.equal(walkReading.safeParse({ ...reading, priority: "dispatch" }).success, false);
  assert.equal(resolveWalkDraft({ ...reading, title: " " }, input), null);
  assert.equal(resolveWalkDraft(reading, { ...input, locationId: "foreign" }), null);
  const manual = resolveWalkDraft(reading, { ...input, locationId: "office" })!;
  assert.equal(manual.draft.locationId, "office");
  assert.match(manual.flags.join(" "), /room/);
});

test("walkthrough drafts leave photo-only details unassigned and ambiguous staff and rooms unresolved", () => {
  const photo = resolveWalkDraft({ ...reading, category: "not a trade" }, { ...input, note: "" })!.draft;
  assert.equal(photo.category, null);
  assert.equal(photo.assignedToId, null);
  assert.equal(photo.dueDate, null);
  assert.equal(photo.locationId, null);
  const ambiguous = {
    ...input, team: [...input.team, { id: "second", name: "Alex Alvarez" }],
    locations: [...input.locations, { id: "other", name: "Lobby" }],
  };
  const result = resolveWalkDraft(reading, ambiguous)!;
  assert.equal(result.draft.assignedToId, null);
  assert.equal(result.draft.locationId, null);
  assert.equal(result.flags.length, 2);
  const fullName = resolveWalkDraft({ ...reading, assignee: "Alex Gomez" },
    { ...ambiguous, note: "Have Alex Gomez check it." })!;
  assert.equal(fullName.draft.assignedToId, "alex");
  assert.equal(resolveWalkDraft(reading, { ...input, note: "Have Alexandra check it" })!.draft.assignedToId, null);
  const self = resolveWalkDraft({ ...reading, assignee: "me" }, { ...input, note: "Assign it to me" })!;
  assert.equal(self.draft.assignedToId, "casey");
});

test("walkthrough deadlines respect local day boundaries and reject impossible and past dates", () => {
  const due = (deadline: string, dueDate: string | null = null) =>
    resolveWalkDraft({ ...reading, deadline, dueDate }, { ...input, note: "Handle this " + deadline })!.draft.dueDate;
  assert.equal(due("today"), "2026-12-21");
  assert.equal(due("tomorrow"), "2026-12-22");
  assert.equal(due("by Sunday"), "2026-12-27");
  assert.equal(due("by February 30", "2027-02-30"), null);
  assert.equal(due("by yesterday", "2026-12-20"), null);
});

test("paid walkthrough drafting requires both tabs, the authorized pilot account and a configured site", () => {
  const orgId = randomUUID(), id = randomUUID(), site = randomUUID();
  const session = { user: { id, orgId, active: true }, org: { id: orgId }, home: null, hidden: [] };
  const env = {
    STEWARD_INVENTORY_ENABLED: "true", STEWARD_ASSIST_USER_IDS: id, STEWARD_ASSIST_ORG_ID: orgId,
    STEWARD_MISSION_NORTH_ID: site, STEWARD_TEACH_ENABLED: "true", ANTHROPIC_API_KEY: "test-only",
  };
  assert.ok(walkDraftGate(session, site, env));
  assert.equal(walkDraftGate(session, randomUUID(), env), null);
  for (const hidden of ["assets", "locations", "work-orders", "walkthroughs"]) {
    assert.equal(walkDraftGate({ ...session, hidden: [hidden] }, site, env), null);
  }
  assert.equal(walkDraftGate({ ...session, home: {} }, site, env), null);
  assert.equal(walkDraftGate(session, site, { ...env, STEWARD_TEACH_ENABLED: "false" }), null);
  assert.equal(walkDraftGate(session, site, { ...env, ANTHROPIC_API_KEY: "" }), null);
  assert.equal(walkDraftGate(session, site, { ...env, STEWARD_ASSIST_USER_IDS: randomUUID() }), null);
});

test("walkthrough draft endpoint refuses cross-site and oversized posts before paid processing", async () => {
  const post = async (headers: Record<string, string>) =>
    (await POST(new Request("https://example.test/api/walkthroughs/draft", { method: "POST", headers }))).status;
  assert.equal(await post({}), 403);
  assert.equal(await post({ "x-steward-draft": "1", "sec-fetch-site": "cross-site" }), 403);
  assert.equal(await post({ "x-steward-draft": "1", "content-length": "850001" }), 413);
});
