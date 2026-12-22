import assert from "node:assert/strict";
import { test } from "node:test";
import type { Organization, Vendor, WorkOrder } from "@/db/schema";
import { LEGAL } from "./legal";
import { briefText, cleaningText, customSms, reminderText } from "./scheduled-sms";
import { FOOTER } from "./sms-templates";

const org = {
  id: "org-a", smsName: "Campus team", smsTemplates: {},
  brief: { phones: ["2025550100", "2025550101"], hour: 7 },
} as Organization;
const vendor = { id: "vendor-a", phone: "2025550155" } as Vendor;
const wo = {
  id: "wo-a", number: 123, scheduledFor: "2027-01-05T09:30", dueDate: "2027-01-06",
  reminderDays: 1, vendorToken: "private-access-token",
} as WorkOrder;
const day = "2027-01-05";
const link = "https://example.test/visit/preview";

test("reminders track an occurrence and recipient, not mutable copy or link tokens", () => {
  const reminder = reminderText(org, wo, vendor);
  assert.match(reminder.id, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(reminder), /private-access-token|2025550155/);
  assert.equal(reminderText(org, { ...wo, vendorToken: "rotated", title: "New title" }, vendor).id, reminder.id);
  for (const change of [{ id: "wo-b" }, { scheduledFor: day }, { dueDate: day }, { reminderDays: 0 }]) {
    assert.notEqual(reminderText(org, { ...wo, ...change }, vendor).id, reminder.id);
  }
  for (const change of [{ id: "vendor-b" }, { phone: "2025550102" }]) {
    assert.notEqual(reminderText(org, wo, { ...vendor, ...change }).id, reminder.id);
  }
  assert.notEqual(reminderText({ ...org, id: "org-b" }, wo, vendor).id, reminder.id);
});

test("reminder defaults use the saved template and keep the job number during editing", () => {
  const t = reminderText(org, wo, vendor);
  assert.equal(customSms(t, t.defaultBody, link),
    `Campus team: Reminder, work order #123 is scheduled for Jan 5, 2027 at 9:30 AM. Details, and where to add the technician who needs them: ${link}. ${FOOTER}`);
  assert.equal(customSms(t, "Use the side door.", null), `Campus team: Reminder, work order #123 Use the side door. ${FOOTER}`);
  const custom = reminderText({ ...org, smsTemplates: { reminder: "Job #{number} {when}. Open: {link}." } }, wo, vendor);
  assert.equal(customSms(custom, custom.defaultBody, link), `Campus team: Job #123 is scheduled for Jan 5, 2027 at 9:30 AM. Open: ${link}. ${FOOTER}`);
  const inline = reminderText({ ...org, smsTemplates: { reminder: "Job #{number} {when}: {link}" } }, wo, vendor);
  assert.match(customSms(inline, "Call on arrival.", link), /^Campus team: Job #123 Call on arrival\. Details: https:/);
  const noToken = reminderText(org, { ...wo, vendorToken: null, scheduledFor: null }, vendor);
  assert.equal(customSms(noToken, noToken.defaultBody, null), `Campus team: Reminder, work order #123 is coming up. ${FOOTER}`);
});

test("cleaning dates and recipients identify a send even when the room count changes", () => {
  const clean = cleaningText(org, day, vendor, 1);
  assert.equal(cleaningText(org, day, vendor, 0).id, clean.id);
  assert.equal(cleaningText(org, day, { ...vendor, phone: "+1 (202) 555-0155" }, 8).id, clean.id);
  assert.notEqual(cleaningText(org, "2027-01-06", vendor, 1).id, clean.id);
  assert.notEqual(cleaningText(org, day, { ...vendor, id: "other" }, 1).id, clean.id);
  assert.notEqual(cleaningText(org, day, { ...vendor, phone: "2025550188" }, 1).id, clean.id);
  assert.notEqual(cleaningText({ ...org, id: "org-b" }, day, vendor, 1).id, clean.id);
  for (const [count, label] of [[0, "no rooms"], [1, "1 room"], [5, "5 rooms"]] as const) {
    const t = cleaningText(org, day, vendor, count);
    assert.equal(customSms(t, t.defaultBody, link), `Campus team: Cleaning list for Tue, Jan 5: ${label} to clean. Map and list: ${link} ${FOOTER}`);
  }
  assert.equal(customSms(clean, "Start upstairs.", null), `Campus team: Start upstairs. ${FOOTER}`);
});

test("briefs bind to the day, hour and phone set while the default summary stays live", () => {
  const brief = briefText(org, day);
  assert.equal(brief.defaultBody, "");
  assert.doesNotMatch(JSON.stringify(brief), /202555010/);
  assert.equal(briefText({ ...org, brief: { phones: ["2025550101", "2025550100"] } }, day).id, brief.id);
  assert.deepEqual(org.brief.phones, ["2025550100", "2025550101"]);
  assert.notEqual(briefText(org, "2027-01-06").id, brief.id);
  assert.notEqual(briefText({ ...org, brief: { ...org.brief, hour: 8 } }, day).id, brief.id);
  assert.notEqual(briefText({ ...org, brief: { phones: ["2025550100"] } }, day).id, brief.id);
  assert.notEqual(briefText({ ...org, id: "org-b" }, day).id, brief.id);
  assert.equal(customSms(brief, " Check the lobby. [link] ", link), `Campus team: Morning brief. Check the lobby. ${link} ${FOOTER}`);
  assert.equal(customSms(brief, "Check the lobby.", null), `Campus team: Morning brief. Check the lobby. ${FOOTER}`);
  assert.equal(briefText({ ...org, smsName: null }, day).prefix, LEGAL.brand + ": Morning brief.");
});
