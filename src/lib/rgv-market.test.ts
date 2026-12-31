import assert from "node:assert/strict";
import test from "node:test";
import { availability, capacityLabel, buildMarkets, marketTerm, parseMarketBatch, signal, trades, markets, readSlice, type MarketSlice } from "./rgv-market";

const today = "2026-12-31";
const point = (i: number, n: number) => [i,n,null,null,...Array(12).fill(n)];
const sample: MarketSlice = {city:"McAllen",kind:"direct",checked:today,end:"2026-11",points:[point(1, 520),point(2, 130)]};
const parse = (...slices: unknown[]) => parseMarketBatch(JSON.stringify({v:1,slices}),today);

test("all RGV markets and 50 English and Spanish terms address distinct pairs", () => {
  assert.equal(markets.length,48);
  assert.equal(new Set(markets).size,48);
  for (const city of ["Rio Grande City","Brownsville","Port Isabel","Peñitas","Starbase"]) assert.ok(markets.includes(city));
  assert.equal(trades.length,50);
  for (const kind of ["named","spanish"] as const)
    assert.equal(new Set(markets.flatMap(c=>trades.map((_,i)=>marketTerm(i,c,kind)))).size,2400);
  assert.equal(marketTerm(1,"Peñitas","named"), "plumber penitas tx");
  assert.equal(marketTerm(1,"Rio Grande City","direct"), "plumber near me");
});

test("reject malformed and duplicate snapshots, unknown cities, bad volumes and future observations", () => {
  assert.deepEqual(parse(sample),[sample]);
  for (const update of [{city:"Austin"}, {kind:"fake"}, {points:[point(50,20)]},{checked:"2027-01-01"},
    {end:"2027-02"}, {points:[point(0,-10)]}, {points:[[3,100]]}, {points:[point(2,10),point(2,30)]}])
    assert.throws(()=>parse({...sample,...update}));
  assert.throws(()=>parse(sample,sample));
  assert.equal(readSlice({ ...sample, notes:"test" }),undefined);
});

test("a regional comparison never becomes local volume and missing terms are not imputed as zero", () => {
  const all = buildMarkets([sample,{...sample,kind:"named",city:"Mission",points:[point(0,10)]}],today);
  const mission = all.find(c=>c.city==="Mission")!;
  assert.equal(mission.rows.length,50);
  assert.equal(mission.rows[0].name,"Air conditioning");
  assert.equal(mission.measured,1);
  assert.equal(mission.rows[1].shown?.city,"McAllen");
  assert.equal(mission.rows[1].sample,undefined);
  assert.equal(mission.rows[3].shown,undefined);
  assert.equal(all.find(c=>c.city==="Donna")?.measured,0);
  assert.ok(buildMarkets([sample],"2027-05-01").every(c=>!c.measured));
});

test("prioritize direct observations, keep languages separate, drop sparse trends and cap outliers", () => {
  const all = buildMarkets([sample, {...sample,kind:"named",points:[point(1,610),point(3,30)]},
    {...sample,kind:"spanish",points:[point(3,60)]}],today);
  const area = all.find(c=>c.city==="McAllen")!;
  assert.equal(area.measured,3);
  assert.equal(area.rows[0].sample?.volume,520);
  assert.equal(area.rows[2].sample?.volume,60);
  assert.equal(signal(point(2,10)).growth,null);
  assert.equal(signal(point(2,10)).cpc,null);
  const p = [1,50000,80000,1,...Array(9).fill(100),200,200,200];
  assert.equal(signal(p).growth,100);
  assert.equal(signal(p).score,100);
  assert.equal(signal([...p.slice(0,15),null]).growth,null);
  assert.equal(signal(p).score,signal([1,50000,80000,100,...p.slice(4)]).score);
});

test("availability requires actual replies, flags a sample and expires separately from demand", () => {
  const s = {city:"McAllen",index:3,checked:today,days:1,reached:3,available:0};
  assert.ok(availability.safeParse(s).success);
  assert.ok(!availability.safeParse({...s,available:4}).success);
  assert.ok(!availability.safeParse({...s,reached:0}).success);
  assert.match(capacityLabel({...s,revision:1},today),/Possible gap/);
  assert.doesNotMatch(capacityLabel({...s,reached:2,revision:1},today),/Possible gap/);
  assert.match(capacityLabel({...s,revision:1},"2027-02-01"),/Recheck/);
});
