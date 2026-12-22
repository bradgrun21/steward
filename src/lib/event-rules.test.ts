import { test } from "node:test";
import assert from "node:assert/strict";
import { campusFor, eventDay, readiness } from "./event-rules";

test("Setup readiness is separate from teardown and an empty plan stays unreviewed", () => {
  const setup = { teardown: false, done: true };
  const reset = { teardown: true, done: false };
  assert.equal(readiness([]), "Unreviewed");
  assert.equal(readiness([reset]), "Unreviewed");
  assert.equal(readiness([{ ...setup, done: false }, reset]), "1 setup open");
  assert.equal(readiness([setup, reset]), "Ready");
  assert.equal(readiness([setup, { ...reset, done: true }]), "Complete");
});
test("Campus override wins and local dates cross midnight correctly", () => {
  assert.equal(campusFor("", ["Mission › Hall"], "", "Training"), "Mission");
  assert.equal(campusFor("Edinburg", ["Mission"], "", ""), "Edinburg");
  assert.equal(campusFor("", [], "", ""), "Unspecified");
  assert.equal(eventDay(new Date("2026-12-25T02:00:00Z"), "America/Chicago"), "2026-12-24");
});
