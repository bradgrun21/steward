import assert from "node:assert/strict";
import { test } from "node:test";
import { fill, nameProblem, preview, senderName, templateProblem, templateText, TEMPLATES } from "./sms-templates";

const dispatch = TEMPLATES.find((t) => t.key === "dispatch")!;

test("standard wording is used until an organisation writes its own", () => {
  assert.equal(templateText(null, "dispatch", { place: "Gym", link: "https://x/v/1" }), "There is a new work order for Gym. Details: https://x/v/1.");
  const org = { smsName: "Palm Valley Church", smsTemplates: { dispatch: "New job at {place}: {link}" } };
  assert.equal(templateText(org, "dispatch", { place: "Gym", link: "https://x/v/1" }), "New job at Gym: https://x/v/1");
  assert.equal(senderName(org, "Operator"), "Palm Valley Church");
  assert.equal(senderName({ smsName: "  ", smsTemplates: {} }, "Operator"), "Operator");
});

test("a sentence whose blank has no value is left out", () => {
  assert.equal(fill("New job at {place}. Details: {link}.", { place: "Gym", link: null }), "New job at Gym.");
  assert.equal(fill("{title}. Done", { title: "A {link} b" }), "A {link} b. Done");
});

test("broken wording is refused, and ignored if it was stored", () => {
  assert.match(templateProblem(dispatch, "New job at {place}.")!, /Keep \{link\}/);
  assert.match(templateProblem(dispatch, "Hi {name}, {link}")!, /\{name\}/);
  assert.match(templateProblem(dispatch, "Hi {link} }")!, /stray/);
  assert.equal(templateProblem(dispatch, "Job at {place}: {link}"), null);
  const org = { smsName: null, smsTemplates: { dispatch: "no link here" } };
  assert.equal(templateText(org, "dispatch", { place: "Gym", link: "L" }), "There is a new work order for Gym. Details: L.");
});

test("sender names are short and plain", () => {
  assert.equal(nameProblem("Palm Valley Church"), null);
  assert.equal(nameProblem("St. Mary's & Co"), null);
  assert.ok(nameProblem("ab"));
  assert.ok(nameProblem("Visit http://x.com/now"));
  assert.ok(nameProblem("x".repeat(41)));
});

test("previews show the name, sample values and the stop line for vendors", () => {
  const p = preview(dispatch, "", "Palm Valley Church");
  assert.ok(p.startsWith("Palm Valley Church: There is a new work order for Worship Center."));
  assert.ok(p.endsWith("Reply STOP to opt out, HELP for help."));
});
