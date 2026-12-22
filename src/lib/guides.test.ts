import { test } from "node:test";
import assert from "node:assert/strict";
import { handoff, searchGuides, guideMatches, type Guide } from "./guides";

const guide: Guide = {
  id:"1", target:{type:"asset", id:"2", name:"Stage microphone", context:"West End · Booth", locationId:"3", buildingId:"4"},
  draft:{kind:"troubleshooting",title:"No sound",when:"The microphone is silent",steps:["Read the display.", "Check the mute light."],
    stop:"Call the AV lead if still silent.", success:"You hear your voice."},
  state:"approved",replaces:null,author:"Facilities",reviewer:"Lead",updatedAt:new Date().toISOString(),
};

test("spoken searches find an approved guide by symptom, target or exact context", () => {
  const rows:Guide[] = [{...guide,id:"9",state:"pending"},guide];
  assert.deepEqual(searchGuides(rows,"The mic has no audio"),[guide]);
  assert.deepEqual(searchGuides(rows,"West End booth"),[guide]);
  assert.deepEqual(searchGuides(rows,"South booth"),[]);
  assert.deepEqual(searchGuides(rows,""),[guide]);
  assert.ok(guideMatches(guide.target,{type:"location",id:"3"}));
  assert.ok(guideMatches(guide.target,{type:"location",id:"4"}));
  assert.ok(!guideMatches(guide.target,{type:"asset",id:"3"}));
});

test("work order draft identifies only the selected step without inferring completed checks", () => {
  const report = handoff(guide,2);
  assert.match(report.details,/Stopped at step 2 of 2: Check the mute light/);
  assert.doesNotMatch(report.details,/Read the display/);
  assert.match(report.details,/Call the AV lead/);
  for (const index of [-1,0,3,1.1,NaN]) assert.doesNotMatch(handoff(guide,index).details,/Stopped at step/);
});
