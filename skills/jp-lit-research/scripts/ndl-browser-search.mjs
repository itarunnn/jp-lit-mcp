#!/usr/bin/env node
// Skill 単体のインストールでも動くように Node 標準機能だけを使う。
import { readFileSync } from "node:fs";

function check(ok, field) {
  if (!ok) throw new Error(field);
}
function fields(obj, names, field) {
  check(obj && typeof obj === "object" && !Array.isArray(obj) &&
    Object.keys(obj).every(k => names.includes(k)), field);
}
function text(value, field) {
  check(typeof value === "string" && value.trim(), field);
  return value.trim();
}
function list(values, field, allowed) {
  check(Array.isArray(values) && values.every(v => typeof v === "string" &&
    v.trim() && (!allowed || allowed.includes(v))), field);
  return values;
}
function plan(input) {
  fields(input, ["session_id","query","access","material_types"], "plan");
  const scopes = ["internet","ooc","inlibrary"];
  const access = list(input.access === undefined ? scopes : input.access, "access", scopes);
  check(access.length && new Set(access).size === access.length, "access");
  const query = text(input.query, "query");
  const url = new URL("https://dl.ndl.go.jp/ja/search/searchResult");
  url.search = new URLSearchParams({pageNum:"0",pageSize:"20",sortKey:"SCORE",
    fullText:"true",includeVolumeNum:"true",keyword:query,displayMode:"list"}).toString();
  for (const scope of access) url.searchParams.append("accessRestrictions", scope);
  return {
    url: url.href, executed:false, planned:{query, access, fullText:true},
    manual_filters:{material_types:list(input.material_types ?? [], "material_types")},
    observation:{session_id:input.session_id,query:null,checked_at:null,login_state:null,
      page:null,reported_total:null,total_relation:null,filters:null,items:[]}
  };
}

function item(input) {
  const defaults = {
    volume:null, authors:[], publisher:null, published:null, snippets:[], hit_locations:[],
    item_fulltext_state:"not_checked", content_state:"not_checked", print_file_state:"not_checked"
  };
  fields(input, ["pid","title","access_scope","access_label",...Object.keys(defaults)], "item");
  const row = {...defaults,...input};
  check(typeof row.pid === "string" && /^\d+$/.test(row.pid), "pid");
  text(row.title, "title");
  check(["public","transmission_unspecified","individual_transmission","library_transmission",
    "ndl_onsite_only","unknown"].includes(row.access_scope), "access_scope");
  check(typeof row.access_label === "string" && (row.access_scope === "unknown" ||
    row.access_label.trim()), "access_label");
  for (const key of ["volume","publisher","published"]) {
    if (row[key] !== null) text(row[key], key);
  }
  list(row.authors, "authors");
  check(["not_checked","unavailable","available","searched"].includes(row.item_fulltext_state), "item_fulltext_state");
  check(["not_checked","restricted","viewer_available","page_image_checked"].includes(row.content_state), "content_state");
  check(["not_checked","unavailable","dialog_available","generation_requested","pdf_ready","saved"]
    .includes(row.print_file_state), "print_file_state");
  check(list(row.hit_locations, "hit_locations").every(s => s.length <= 120) &&
    row.hit_locations.length <= 20, "hit_locations");
  check(Array.isArray(row.snippets) && row.snippets.length <= 5, "snippets");
  for (const s of row.snippets) {
    fields(s, ["text","locator_type","locator"], "snippet");
    text(s.text, "snippet.text");
    check(s.text.length <= 500 && ["content_index","koma","filename","unknown"].includes(s.locator_type)
      && (s.locator === null || typeof s.locator === "string"), "snippet");
  }
  return {...row, viewer_url:"https://dl.ndl.go.jp/pid/" + row.pid};
}

function record(input) {
  fields(input, ["session_id","query","checked_at","login_state","page","reported_total",
    "total_relation","filters","items"], "record");
  const {session_id,checked_at,login_state,page,reported_total = null,filters} = input;
  const total_relation = input.total_relation ?? "observed_lower_bound";
  const query = text(input.query,"query");
  const date = text(checked_at,"checked_at");
  check(date === checked_at && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(date)
    && Number.isFinite(Date.parse(date)) && new Date(date.slice(0,10)).toISOString().startsWith(date.slice(0,10)),
    "checked_at");
  check(["logged_out","logged_in_existing_session"].includes(login_state), "login_state");
  check(Number.isSafeInteger(page) && page > 0, "page");
  fields(filters, ["access_scopes","material_types","raw_labels"], "filters");
  const actual = {access_scopes:[],material_types:[],raw_labels:[],...filters};
  list(actual.access_scopes,"access_scopes",["public","transmission","ndl_onsite_only"]);
  list(actual.material_types,"material_types");
  list(actual.raw_labels,"raw_labels");
  check(Array.isArray(input.items) && input.items.length <= 100, "items");
  const items = input.items.map(item);
  check(new Set(items.map(i => i.pid)).size === items.length, "pid");
  check(reported_total === null
    ? items.length > 0 && total_relation === "observed_lower_bound"
    : Number.isSafeInteger(reported_total) && reported_total >= items.length &&
      ["reported_exact","reported_approximate"].includes(total_relation), "reported_total / total_relation");
  return {session_id,query,checked_at,login_state,page,reported_total,total_relation,filters:actual,items};
}

try {
  const mode = process.argv[2];
  check(process.argv.length === 3 && ["plan","record"].includes(mode), "plan | record");
  const input = JSON.parse(readFileSync(0,"utf8").replace(/^\uFEFF/,""));
  check(typeof input?.session_id === "string" &&
    /^\d{4}-\d{2}-\d{2}-\d{6}(?:-[0-9a-f]{8})?$/.test(input.session_id), "session_id");
  console.log(JSON.stringify(mode === "plan" ? plan(input) : record(input), null, 2));
} catch (error) {
  console.error("入力を確認してください", error instanceof SyntaxError ? "JSON" : error.message);
  process.exitCode = 1;
}
