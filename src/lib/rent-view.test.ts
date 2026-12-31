import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { analyze, trades, type Keyword, type Search } from "./rent-finder";
import { bundleResearch, parseRentBatch, reviewInput } from "./rent-input";
import { csv, linkTo, paramsOf, selectRows } from "./rent-view";

const today = "2026-12-31";
const city = "McAllen", service = "Crane rental";
const keyword: Keyword = {
  city, service, term:"crane rental", checked:today, end:"2026-11", kind:"direct", volume:70, cpc:1.2,
};
const sample: Search = {
  city, service, query:"crane rental McAllen TX", checked:today,
  results:["one","two","three"].map(n=>({url:"https://" + n + ".example/", title:n, kind:"local"})),
};
const batch = {v:1,keywords:[keyword],searches:[sample]};
const pack = (data: unknown) => "gz:" + gzipSync(JSON.stringify(data)).toString("base64");
const review = {city, service, checked:today, note:"Private detail", buyer:"Interested", stage:"Shortlist"} as const;
const rows = analyze({today, keywords:[keyword], searches:[sample], employers:{},
  buyers:[{id:"ref",name:"Testing",cities:[city],service:"crane rental"}],
  reviews:[{...review,revision:1},{...review,city:"Mission",stage:"Pass",revision:2}]});

test("private import validates identity, dates, sources and distinct hosts before accepting a batch", () => {
  assert.deepEqual(parseRentBatch(pack(batch),today),{keywords:[keyword],searches:[sample]});
  for (const invalid of [
    {v:1,keywords:[],searches:[]}, {...batch,keywords:[keyword,keyword]},
    {...batch,keywords:[{...keyword,city:"Laredo"}]}, {...batch,keywords:[{...keyword,volume:0}]},
    {...batch,keywords:[{...keyword,checked:"2027-01-01"}]}, {...batch,searches:[sample,sample]},
    {...batch,searches:[{...sample,city:"Mission"}]},
    ...["javascript:void(0)","https://www.two.example/","https://one.example/?x=1"].map(url=>({
      ...batch,searches:[{...sample,results:[{...sample.results[0],url}, ...sample.results.slice(1)]}],
    })),
  ]) assert.throws(()=>parseRentBatch(pack(invalid),today));
  assert.throws(()=>parseRentBatch("gz:broken",today));
  assert.throws(()=>parseRentBatch("x".repeat(120001),today));
});

test("reviews accept only valid stages, partners and bounded private notes", () => {
  assert.equal(reviewInput.safeParse(review).success,true);
  for (const patch of [{buyer:"Sold"},{stage:"Deleted"},{service:"Not listed"},{note:"X".repeat(501)},{ownerId:"test"}])
    assert.equal(reviewInput.safeParse({...review,...patch}).success,false);
});

test("city, county, bilingual and coverage filters keep each research pair separate", () => {
  assert.equal(selectRows(rows,{show:"All stages"}).length,9600);
  assert.equal(selectRows(rows,{service}).length,47);
  assert.equal(selectRows(rows,{city}).length,200);
  assert.equal(selectRows(rows,{city:"Hidalgo County",show:"Pass"})[0].city,"Mission");
  const q = trades.find(t=>t.name===service)!.es.normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  for (const show of ["Demand + web","Has demand","Web sample","Partner matches","Shortlist"]) {
    assert.deepEqual(selectRows(rows,{q,city,show}).map(r=>r.trade.name),[service]);
  }
  assert.equal(selectRows(rows,{show:"Needs research",service,city}).length,0);
  assert.equal(selectRows(rows,{sort:"Most searches"})[0].demand?.volume,70);
  assert.equal(selectRows(rows,{city:"Unknown"}).length,0);
});

test("links encode filter text and drop old pages, exports exclude partner names and private notes", () => {
  const filters = paramsOf({city:" McAllen ",q:"R & R",show:["bad"],page:"7",bad:"ignored"});
  assert.equal(linkTo(filters,{},true),"/organization/rank-rent/export?city=McAllen&q=R+%26+R");
  const [r] = selectRows(rows,{show:"Shortlist"});
  const value = csv([{...r,demand:{...keyword,term:'=1+"test"'}}]);
  assert.equal(value.split("\r\n").length,2);
  assert.match(value,/"'=?1\+""test"""/);
  assert.doesNotMatch(value,/Private detail|Testing/);
  assert.match(value,/mcallencranerental\.com/);
});


test("a multi-file private import combines source lists and rejects incomplete or repeated data", () => {
  const parts = [JSON.stringify([keyword]),JSON.stringify([sample])];
  const parsed = parseRentBatch(bundleResearch(parts),today);
  assert.deepEqual(parsed, {keywords:[keyword], searches:[sample]});
  assert.deepEqual(parseRentBatch(bundleResearch([pack(batch)]),today),parsed);
  assert.throws(()=>bundleResearch([]));
  assert.throws(()=>bundleResearch([...parts, "[]"]));
  assert.throws(()=>bundleResearch([...parts, "[{}]"]));
  assert.throws(()=>parseRentBatch(bundleResearch([...parts,parts[1]]),today));
});
