import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { guideRequest, guideUnits, organizeGuide } from "./guide-organize";
import { guideDraft } from "./guides";

test("guide organization accepts only a selected record, guide kind and bounded text", () => {
  const request = { targetType: "asset", targetId: randomUUID(), kind: "procedure", description: "  Set out chairs.  " };
  assert.equal(guideRequest.parse(request).description, "Set out chairs.");
  for (const invalid of [{ description: "" }, { description: " ".repeat(20) }, { description: "a".repeat(5001) },
    { targetId: "none" }, { targetType: "org" }, { kind: "question" }, { photo: "private" }]) {
    assert.equal(guideRequest.safeParse({ ...request, ...invalid }).success, false);
  }
});

test("organized steps, cautions and success criteria come from the exact staff wording", () => {
  const units = guideUnits("Sunday setup.\r\nBefore the service.\n1. Set out six chairs. 2. Place a sign by the door. All six chairs should be in place. If the door is blocked, stop and contact staff.");
  const draft = organizeGuide("procedure", units, {
    title: "Replace the door", labels: ["title", "when", "step", "step", "success", "stop"],
  });
  assert.deepEqual(draft, {
    kind: "procedure", title: "Sunday setup", when: "Before the service.",
    steps: ["1. Set out six chairs.", "2. Place a sign by the door."],
    success: "All six chairs should be in place.", stop: "If the door is blocked, stop and contact staff.",
  });
  assert.ok(guideDraft.safeParse(draft).success);
});

test("dictation can be grouped into symptoms and actions without losing warnings or inventing a solution", () => {
  const units = guideUnits("When the microphone is silent first check the mute light then check the volume you should hear your voice if there is still no sound stop and call the AV team");
  const draft = organizeGuide("troubleshooting", units,
    { title: "Wrong title", labels: ["when", "step", "step", "success", "stop"] });
  assert.deepEqual(draft, {
    kind: "troubleshooting", title: "When the microphone is silent", when: "When the microphone is silent",
    steps: ["first check the mute light", "then check the volume"], success: "you should hear your voice",
    stop: "if there is still no sound stop and call the AV team",
  });
  assert.ok(guideDraft.safeParse(draft).success);
  const incomplete = organizeGuide("troubleshooting", guideUnits("Do not\nmove the table. Check the width\nis 2.5 m."),
    { title: "move the table.", labels: ["step", "step", "continue"] });
  assert.deepEqual(incomplete?.steps, ["Do not move the table.", "Check the width is 2.5 m."]);
  assert.equal(incomplete?.title, "Do not move the table");
  assert.equal(incomplete?.stop, "");
  assert.equal(incomplete?.when, "");
  assert.equal(guideDraft.safeParse(incomplete).success, false);
});

test("missing, reordered, malformed or oversized fields never produce a truncated guide", () => {
  const units = guideUnits("Read the label. Stop and call staff.");
  for (const labels of [["step"], ["step", "stop", "step"], ["step", "title"], ["step", "when"],
    ["step", "unclear"], ["continue", "step"], ["success", "step"], ["title", "stop"], ["step", "invent"]]) {
    assert.equal(organizeGuide("procedure", units, { title: "", labels }), null);
  }
  assert.equal(organizeGuide("procedure", units, null), null);
  for (const [label, limit] of [["when", 240], ["title", 100], ["stop", 300], ["step", 400]] as const) {
    assert.equal(organizeGuide("procedure", ["a".repeat(limit + 1), "Read the label."],
      { title: "", labels: [label, "step"] }), null);
  }
  assert.equal(organizeGuide("procedure", Array(16).fill("Read the label."),
    { title: "", labels: Array(16).fill("step") }), null);
});
