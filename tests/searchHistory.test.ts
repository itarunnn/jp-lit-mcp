import { mkdtemp, readFile, rm, writeFile, readdir, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createSessionStore } from "../src/lib/persistence/sessionStore.js";
import { createFileCache } from "../src/lib/persistence/fileCache.js";
import { runCachedTool } from "../src/lib/persistence/runCachedTool.js";
import { createSessionExporter } from "../src/lib/persistence/exportSession.js";
import { createJpLitExportSessionTool } from "../src/tools/jpLitExportSession.js";

let root: string;
let sid: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "search-history-"));
  sid = (await createSessionStore(root).startSession({})).session_id;
});
afterEach(async () => { await rm(root, {recursive:true, force:true}); });

function call(live: () => Promise<unknown>, bypassCache = true, query = "歴史") {
  return runCachedTool({tool:"jp_lit_search", input:{query, page:1}, sessionId:sid,
    cache:createFileCache(root), sessions:createSessionStore(root), live, bypassCache});
}

async function history(options = {}) {
  const tool = createJpLitExportSessionTool(createSessionStore(root), createSessionExporter(createFileCache(root), root));
  const {structuredContent} = await tool({session_id:sid, profile:"history", format:"json", overwrite:true, ...options});
  const doc = JSON.parse(await readFile(structuredContent.path, "utf8"));
  expect(structuredContent.search_count).toBe(doc.executions.length);
  return doc;
}

const ids = (...keys:string[]) => keys.map(source_id => ({source:"ndl_search", source_id}));

it("キャッシュ削除後も同条件の再検索、部分成功、失敗、ID順と差分を復元する", async () => {
  await call(async () => ({items:ids("a","b","c"), total:55, raw:"do-not-copy"}));
  await call(async () => { throw Error("cache miss"); }, false);
  await expect(call(async () => { throw Error("sensitive-message"); })).rejects.toThrow("sensitive-message");
  await call(async () => ({items:ids("b","a","d"), total:55, source_errors:[{source:"irdb",message:"private-error"}]}));
  await call(async () => ({items:[],total:0}), true, "別条件");
  await createFileCache(root).clear();
  const doc = await history();
  expect(doc.executions.map((e:any) => e.outcome)).toEqual(["completed","completed","failed","partial","completed"]);
  expect(doc.executions[1]).toMatchObject({cache_hit:true, total:55, result_ids:ids("a","b","c"), input:{query:"歴史"}});
  expect(doc.executions[3].diff).toMatchObject({added:ids("d"), removed:ids("c"), order_changed:true});
  expect(doc.executions[4]).toMatchObject({diff:null,total:0});
  expect(JSON.stringify(doc)).not.toMatch(/sensitive-message|do-not-copy|private-error/);
  expect((await createSessionStore(root).readById(sid)).entries).toHaveLength(2);
});

it("未記録と処理中、並行する別インスタンスの全実行を区別する", async () => {
  expect((await history()).executions).toEqual([]);
  let resolve!: () => void;
  const barrier = new Promise<void>(done => {resolve=done;});
  let started!: () => void;
  const running = new Promise<void>(done => {started=done;});
  const blocked = call(async () => { started(); await barrier; return {items:ids("x"),total:1}; });
  await running;
  try {
    expect((await history()).executions[0].outcome).toBe("unfinished");
  } finally {
    resolve();
    await blocked;
  }
  const calls = Array.from({length:6}, (_,i) => call(async () => ({items:ids(String(i)), total:1}), true, "条件"+i));
  await Promise.all(calls);
  const doc = await history();
  expect(doc.executions).toHaveLength(7);
  expect(new Set(doc.executions.map((e:any) => e.invocation_id)).size).toBe(7);
  expect(doc.executions.every((e:any) => e.outcome==="completed")).toBe(true);
});

it("履歴は専用 JSON のみ書き出す", async () => {
  await expect(history({format:"markdown"})).rejects.toThrow(/history.*json/);
});

function directory() { return path.join(root,".cache","jp-lit-mcp","history",sid); }

it("独立保存した検証値に対して以降の正常な追加を認め、末尾欠落を検出する", async () => {
  await call(async () => ({items:ids("x"), total:1}));
  const first = (await history()).checkpoint;
  expect(first).toMatch(/^2:[a-f0-9]{64}$/);
  await call(async () => ({items:ids("y"), total:1}));
  const latest = (await history({history_checkpoint:first})).checkpoint;
  expect(latest).toMatch(/^4:[a-f0-9]{64}$/);
  const tail = (await readdir(directory())).sort().at(-1)!;
  await rm(path.join(directory(),tail));
  await expect(history({history_checkpoint:latest})).rejects.toThrow(/checkpoint/);
  await expect(history({history_checkpoint:"2:"+"0".repeat(64)})).rejects.toThrow(/checkpoint/);
});

it("記録内容の改変と連番の欠落を検出し、直前の正常な出力を温存する", async () => {
  await call(async () => ({items:ids("x"), total:1}));
  const before = await history();
  const filename = path.join(directory(),(await readdir(directory())).sort()[0]);
  await writeFile(filename,(await readFile(filename,"utf8")).replace("歴史","改変"));
  await expect(history()).rejects.toThrow(/integrity/);
  await rm(filename);
  await expect(history()).rejects.toThrow(/sequence/);
  expect(JSON.parse(await readFile(path.join(root,"exports",sid+".history.json"),"utf8"))).toEqual(before);
});

it("セッション別の履歴ディレクトリが外部を指す場合は書き込まない", async () => {
  const other = await mkdtemp(path.join(os.tmpdir(),"outside-history-"));
  try {
    await call(async () => ({items:[],total:0}));
    await rm(directory(), {recursive:true});
    await symlink(other,directory(),"junction");
    await expect(call(async () => ({items:[],total:0}))).rejects.toThrow(/path/);
    expect(await readdir(other)).toEqual([]);
  } finally { await rm(other,{recursive:true,force:true}); }
});

it("J-STAGE のエラー応答を正常0件や前回候補の消失として扱わない", async () => {
  const {createJpLitSearchTool} = await import("../src/tools/jpLitSearch.js");
  const {createSearchService} = await import("../src/services/searchService.js");
  const {mapJstageSearchResponse} = await import("../src/sources/jstage/mapSearch.js");
  const adapter = {
    source: "jstage_articles" as const,
    search: async () => mapJstageSearchResponse("<feed><result><status>1</status></result></feed>"),
    getRecord: async () => null
  };
  const tool = createJpLitSearchTool(createSearchService([adapter, {
    source:"ndl_catalog", search:async () => ({items:[],total:0}), getRecord:async () => null
  }]), createFileCache(root),createSessionStore(root));
  await tool({session_id:sid,source:"jstage_articles",query:"明治"});
  await tool({session_id:sid,query:"明治"});
  const {executions} = await history();
  expect(executions[0]).toMatchObject({outcome:"failed",total:null,failed_sources:["jstage_articles"],result_ids:null,diff:null});
  expect(executions[1]).toMatchObject({outcome:"partial",failed_sources:["jstage_articles"]});
});

it("代替IDがある候補は順序だけ残し差分を保留する", async () => {
  await call(async () => ({items:ids("x"),total:1}));
  await call(async () => ({items:[{source:"cinii_articles",source_id:"missing-crid"}],total:1}));
  expect((await history()).executions[1]).toMatchObject({result_ids:[null],diff:null});
});

it("同じ資料の複数ヒットは全順位を保存し、ID差分は初出順の集合で比較する", async () => {
  await call(async () => ({items:ids("a","a","b","c","c"),total:5}));
  await call(async () => ({items:ids("a","b","d","d"),total:4}));
  const {executions} = await history();
  expect(executions[1].result_ids).toEqual(ids("a","b","d","d"));
  expect(executions[1].diff).toMatchObject({added:ids("d"),removed:ids("c"),order_changed:false});
});
