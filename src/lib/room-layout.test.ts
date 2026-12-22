import assert from "node:assert/strict";
import test from "node:test";
import {attachLayout,drawing,fit,make,materials,preset} from "./room-layout";
import type {EventDetails} from "@/db/schema";

test("Seating includes attached and standalone chairs without counting labels",()=>{
  const banquet=preset("banquet");
  assert.deepEqual(materials(banquet).map(x=>x.quantity),[12,96,1,1]);
  assert.deepEqual(materials(preset("rows")).map(x=>x.quantity),[84,1,1]);
  const table=make("long",100,100);
  assert.deepEqual(materials([table,{...table,seats:0},make("chair",50,70),make("label",10,80)]).map(x=>x.quantity),[2,7]);
});
test("Room bounds, schema limits and reusable floor attachment",()=>{
  const stage=fit({...make("stage",0,0),angle:90,scale:2,x:959,y:638});
  assert.ok(stage.y<=440&&stage.x<=890);
  const layout={name:"Setup",pieces:[stage],version:"1",floor:{filename:"Test.png",storedName:"test.png"}};
  assert.ok(drawing.safeParse(layout).success);
  for(const change of [{seats:99},{angle:360},{kind:"script"},{x:-1},{scale:3}]){
    assert.equal(drawing.safeParse({...layout,pieces:[{...stage,...change}]}).success,false);
  }
  assert.equal(drawing.safeParse({...layout,pieces:Array(401).fill(stage)}).success,false);
  const d:EventDetails={contact:"Contact"};
  attachLayout(d,layout);attachLayout(d,layout);
  assert.equal(d.files?.length,1);
  assert.equal(d.contact,"Contact");
});
