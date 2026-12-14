import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { recordNdlBrowserSearchInputSchema } from "../src/lib/schemas.js";
import { projectNdlSruSearchResponse } from "../src/sources/ndlSearch/parseSru.js";
import { mapNdlDigitalSearchResponse } from "../src/sources/ndlDigital/mapSearch.js";

function classify(xml: string) {
  return mapNdlDigitalSearchResponse(projectNdlSruSearchResponse(xml)).items[0]?.source_metadata?.sru_access;
}
const catalog = readFileSync("tests/fixtures/ndl-sru/search-ndl-catalog.xml", "utf8");
test("SRU keeps both Item labels when onsite access and transmission coexist", () => {
  expect(classify(catalog)).toEqual({
    scope: "ooc", labels: ["国立国会図書館内限定公開", "図書館・個人送信対象"]
  });
});
test("SRU projects a public BibResource and treats missing rights as unknown", () => {
  expect(classify(readFileSync("tests/fixtures/ndl-sru/search-ndl-articles-online.xml", "utf8")))
    .toMatchObject({scope: "internet"});
  expect(classify(readFileSync("tests/fixtures/ndl-sru/search-ndl-digital.xml", "utf8")))
    .toEqual({scope: "unknown", labels: []});
});
test.each([["国立国会図書館内限定公開", "inlibrary"], ["インターネット公開", "unknown"], ["審査中", "unknown"]])(
  "SRU combines onsite with %s conservatively", (label, scope) => {
    expect(classify(catalog.replace("図書館・個人送信対象", label))).toMatchObject({scope});
  }
);
function run(mode: string, value: unknown) {
  return spawnSync(process.execPath, ["skills/jp-lit-research/scripts/ndl-browser-search.mjs", mode],
    {input: JSON.stringify(value), encoding: "utf8"});
}
const session_id = "2026-12-15-091500";
const query = "本 & # +?=字";
test("plan encodes only UI conditions and leaves observation fields empty", () => {
  const p = run("plan", {session_id, query, access: ["internet","ooc"], material_types: ["図書"]});
  expect(p.status, p.stderr).toBe(0);
  const plan = JSON.parse(p.stdout);
  const url = new URL(plan.url);
  expect(url.origin + url.pathname).toBe("https://dl.ndl.go.jp/ja/search/searchResult");
  expect(url.searchParams.get("keyword")).toBe(query);
  expect(url.searchParams.get("fullText")).toBe("true");
  expect(url.searchParams.getAll("accessRestrictions")).toEqual(["internet","ooc"]);
  expect(plan.manual_filters).toEqual({material_types:["図書"]});
  expect(plan.executed).toBe(false);
  expect(plan.observation).toMatchObject({session_id, query:null, filters:null, checked_at:null,items:[]});
  expect(run("record", plan.observation).status).not.toBe(0);
});
const item = {pid:"123",title:"資料",access_scope:"public",access_label:"インターネット公開"};
const observed = {
  session_id, query:"実際の語", login_state:"logged_out", checked_at:"2026-12-15T10:00:00+09:00",
  filters:{access_scopes:["public"]}, page:1, items:[item]
};
test("record supplies schema-valid defaults without inventing observations", () => {
  const p = run("record", observed);
  expect(p.status,p.stderr).toBe(0);
  expect(recordNdlBrowserSearchInputSchema.parse(JSON.parse(p.stdout))).toMatchObject({
    query:"実際の語", reported_total:null, total_relation:"observed_lower_bound",
    filters:{access_scopes:["public"],material_types:[],raw_labels:[]},
    items:[{viewer_url:"https://dl.ndl.go.jp/pid/123", item_fulltext_state:"not_checked",
      content_state:"not_checked",print_file_state:"not_checked", snippets:[]}]
  });
});
test("only observed zero is recorded as zero", () => {
  const p = run("record", {...observed,items:[],reported_total:0,total_relation:"reported_exact"});
  expect(p.status,p.stderr).toBe(0);
  expect(recordNdlBrowserSearchInputSchema.parse(JSON.parse(p.stdout)).reported_total).toBe(0);
});
test("an unreported total in the filled template becomes a lower bound", () => {
  const p = run("record", {...observed,reported_total:null,total_relation:null});
  expect(p.status,p.stderr).toBe(0);
  expect(recordNdlBrowserSearchInputSchema.parse(JSON.parse(p.stdout)).total_relation).toBe("observed_lower_bound");
});
test("plan rejects fields and access filters outside the public form", () => {
  for (const extra of [{access:["bad"]},{url:"https://example.com/"},{access:[]}]) {
    expect(run("plan",{session_id,query,...extra}).status).toBe(1);
  }
});
test.each([{items:[]},{checked_at:"2026-02-30T12:00:00Z"},{page:0},{filters:null},
  {items:[{...item,pid:"12/3"}]}, {items:[{...item,viewer_url:"https://dl.ndl.go.jp/pid/99"}]},
  {items:[item,item]}, {reported_total:0,total_relation:"reported_exact"}, {reported_total:10},
  {items:[{...item,content_state:"read"}]}, {extra:"sensitive-placeholder"}])(
  "rejects incomplete, contradictory or extraneous data %#", fields => {
    const p = run("record", {...observed,...fields});
    expect(p.status).toBe(1);
    expect(p.stdout).toBe("");
    expect(p.stderr).not.toContain("sensitive-placeholder");
  }
);
