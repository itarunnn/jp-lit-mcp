import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { createCacheKey } from "../src/lib/persistence/cacheKeys.js";
import { createSessionExporter } from "../src/lib/persistence/exportSession.js";
import { createFileCache } from "../src/lib/persistence/fileCache.js";
import { getLegacySessionsRoot, getSessionsRoot } from "../src/lib/persistence/paths.js";
import { createSessionStore } from "../src/lib/persistence/sessionStore.js";
import type { SessionEntry } from "../src/lib/persistence/types.js";
import { createJpLitExportSessionTool } from "../src/tools/jpLitExportSession.js";
import { createJpLitRecordNdlBrowserSearchTool } from "../src/tools/jpLitRecordNdlBrowserSearch.js";

const observedAt = "2026-11-28T10:00:00+09:00";
const savedAt = "2026-11-28T01:10:00.000Z";
const ndlUrl = "https://ndlsearch.ndl.go.jp/books/R100000002-I000000000001";
const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "jp-lit-research-log-"));
  tempDirs.push(dir);
  const cache = createFileCache(dir);
  const sessions = createSessionStore(dir);
  const { session_id } = await sessions.startSession({
    research_goal: "近世の賭博を調べる",
    scope_note: "書誌と目次を中心に確認"
  });
  const exportTool = createJpLitExportSessionTool(sessions, createSessionExporter(cache, dir));
  const log = async (options: Record<string, unknown> = {}) => {
    const result = await exportTool({ session_id, profile: "research_log", ...options });
    return { ...result.structuredContent, markdown: await readFile(result.structuredContent.path, "utf8") };
  };
  return { dir, cache, sessions, session_id, exportTool, log };
}

function savedEntry(tool: string, input: Record<string, unknown>): SessionEntry {
  const cache_key = createCacheKey(tool, input);
  return { tool, input, cache_key, result_ref: { tool, cache_key }, selected_items: [], notes: [] };
}

it("reports source totals, fetched, included and extracted counts from their own records", async () => {
  const { cache, sessions, session_id, log } = await fixture();
  const entry = savedEntry("jp_lit_search", { query: "賭博 | 近世", page: 1, limit: 2 });
  const sources = [
    {
      source: "ndl_search" as const, outcome: "completed" as const, reported_total: 42,
      total_basis: "source_reported" as const, fetched_count: 20, included_count: 2, error_category: null,
      request: {
        api_kind: "ndl_sru" as const, parameters: { query: "title=賭博", maximumRecords: "20" },
        ignored_input_fields: ["filters.example"], matching_mode: "metadata_conjunction" as const,
        coverage_note: "検索結果の一部", attribution: null
      }
    },
    {
      source: "jstage_articles" as const, outcome: "failed" as const, reported_total: null,
      total_basis: "unknown" as const, fetched_count: null, included_count: 0, error_category: "http" as const,
      request: null
    },
    {
      source: "cinii_articles" as const, outcome: "completed" as const, reported_total: 0,
      total_basis: "source_reported" as const, fetched_count: 0, included_count: 0, error_category: null,
      request: null
    },
    {
      source: "irdb" as const, outcome: "completed" as const, reported_total: null,
      total_basis: "unknown" as const, fetched_count: 0, included_count: 0, error_category: null,
      request: null
    }
  ];
  entry.method_snapshot = {
    schema_version: 1, observed_at: observedAt, result_saved_at: savedAt, cache_hit: false,
    total: 42, returned_count: 2,
    context: {
      schema_version: 1, producer_version: "0.19.2", requested_query: "賭博 | 近世", query_script: "han",
      aggregation: "round_robin", fetch_limit_per_source: 20, total_semantics: "sum_of_source_totals", sources
    }
  };
  await sessions.appendEntry(entry, session_id);
  // 同じ条件の再記録は、新しいタイムライン行を増やさない。
  await sessions.appendEntry(entry, session_id);
  await cache.write(entry.tool, {
    version: 1, ...entry.result_ref, saved_at: "2026-11-28T04:00:00.000Z", input: entry.input,
    structured_content: { total: 999, items: [] }
  });
  await sessions.annotateEntry({
    ...entry.result_ref,
    selected_items: [{
      source: "ndl_search", source_id: "R100000002-I000000000001",
      title: "賭博史資料", label: "confirmed", note: "書誌の同定が完了"
    }],
    trace: {
      search_attempt: {
        source: null, query: "賭博 近世（表記ゆれ）", purpose: "候補探索", total: 42,
        returned_count: 2, extracted_count: 1, outcome: "partial", next_step: "別の表記も検索"
      },
      decisions: [{
        kind: "adopt", target: { title: "賭博史資料" }, reason: "地域と年代が一致",
        evidence_refs: [{ source_id: "R100000002-I000000000001", url: ndlUrl }]
      }],
      evidence_scope: [{
        target: { title: "賭博史資料" }, checked: "toc", body_status: "online_entry_unread",
        note: "目次を確認", evidence_refs: [{ url: ndlUrl }]
      }]
    }
  }, session_id);
  await sessions.updateTrace({
    source_plans: [
      { source: "ndl_search", status: "planned", reason: "書誌を探す" },
      { source: "ndl_search", status: "used", reason: "書誌を確認" },
      { source: "kokusho", status: "deferred", reason: "次回に回す" }
    ]
  }, session_id);

  const { markdown, search_count, item_count } = await log();
  expect(markdown.match(/^## .+$/gm)).toEqual(["## 検索概要", "## 今回の確認範囲", "## 調査ログ"]);
  expect({ search_count, item_count }).toEqual({ search_count: 1, item_count: 1 });
  for (const value of [
    "近世の賭博を調べる", "書誌と目次を中心に確認", "賭博史資料", "地域と年代が一致",
    "目次", "オンライン入口あり・本文未読", ndlUrl, "R100000002-I000000000001",
    "部分成功", "未実行（保留）", "賭博 近世（表記ゆれ）", "別の表記も検索",
    observedAt, savedAt, "title=賭博", "maximumRecords", "filters.example",
    "賭博 | 近世", entry.cache_key
  ]) expect(markdown).toContain(value);
  expect(markdown).toMatch(/ndl_search.*提供元総件数 42件.*取得件数 20件.*応答収録件数 2件/);
  expect(markdown).toMatch(/jstage_articles.*失敗.*提供元総件数 不明.*取得件数 不明/);
  expect(markdown).toMatch(/cinii_articles.*正常0件/);
  expect(markdown).toMatch(/irdb.*正常.*提供元総件数 不明.*取得件数 0件/);
  expect(markdown).toContain("抽出件数 1件");
  expect(markdown).not.toContain("999");
  expect(markdown).not.toMatch(/ndl_search.*未実行/);
});

it("keeps official screen observations distinct from Web references and save times", async () => {
  const { cache, sessions, session_id, log } = await fixture();
  const record = createJpLitRecordNdlBrowserSearchTool(cache, sessions);
  const browser = await record({
    session_id, query: "遊戯", page: 2, checked_at: observedAt, login_state: "logged_out",
    reported_total: null, total_relation: "observed_lower_bound",
    filters: { access_scopes: [], material_types: ["図書"], raw_labels: ["図書"] },
    items: [{
      pid: "123", title: "画面で見た候補", volume: null, authors: [], publisher: null,
      published: null, viewer_url: "https://dl.ndl.go.jp/pid/123",
      access_scope: "public", access_label: "公開", snippets: [], item_fulltext_state: "not_checked",
      hit_locations: [], content_state: "not_checked", print_file_state: "not_checked"
    }]
  });
  await cache.delete("jp_lit_record_ndl_browser_search", browser.structuredContent.cache!.cache_key);
  await sessions.updateTrace({
    open_questions: [{
      question: "原資料の所在", reason: "Webの外部参照を確認",
      evidence_refs: [{
        evidence_type: "agent_web", stability: "ephemeral", discovery_source: "web_search",
        query: "遊戯 書誌", url: "https://example.com/post", author: "観察者",
        published_at: "2026-11-27", checked_at: "2026-11-28T11:00:00+09:00",
        linked_urls: ["https://example.com/catalog"], quote_or_summary: "所在の手掛かり"
      }]
    }]
  }, session_id);
  const { markdown } = await log();
  for (const value of [
    "公式画面（手動観察）", "ndl_digital", "遊戯", "図書", observedAt,
    "画面で見た候補", "https://dl.ndl.go.jp/pid/123", "提供元総件数 不明", "観察件数 1件",
    "画面での確認範囲", "資料の閲覧状態は未確認",
    "外部Web", "https://example.com/post", "https://example.com/catalog", "2026-11-28T11:00:00+09:00",
    "所在の手掛かり", "記録日時", "結果保存日時"
  ]) expect(markdown).toContain(value);
  expect(markdown).not.toContain("正常0件");
});

it("reads a Next Digital Library total only from the original response and keeps a saved query intact", async () => {
  const { cache, sessions, session_id, log } = await fixture();
  const tool = "jp_lit_search_fulltext";
  for (const [keyword, raw] of [["第1語  第2語", { hit: 0 }], ["欠落", {}]] as const) {
    const entry = savedEntry(tool, { keyword, searchfield: "contentonly" });
    await sessions.appendEntry(entry, session_id);
    await cache.write(tool, {
      version: 1, ...entry.result_ref, input: entry.input, saved_at: savedAt,
      structured_content: { keyword, searchfield: "contentonly", total: 0, from: 0, items: [], raw }
    });
  }
  const { markdown } = await log();
  const entries = markdown.slice(markdown.indexOf("## 調査ログ"));
  expect(entries).toContain("次世代デジタルライブラリー API");
  expect(entries).toContain("第1語  第2語");
  expect(entries).toContain("正常0件 / 提供元総件数 0件");
  expect(entries).toContain("応答保存済み / 提供元総件数 不明 / 取得件数 不明 / 応答収録件数 0件");
});

it("keeps a local result limit separate from the downloaded Kokusho results", async () => {
  const { cache, sessions, session_id, log } = await fixture();
  const entry = savedEntry("jp_lit_search_kokusho_fulltext", { keyword: "近世", page: 2, limit: 1 });
  await sessions.appendEntry(entry, session_id);
  await cache.write(entry.tool, {
    version: 1, ...entry.result_ref, input: entry.input, saved_at: savedAt,
    structured_content: {
      keyword: "近世", page: 2, limit: 1, total: 20, items: [{ title: "近世書" }],
      raw: { endpoint: "fulltextSearch", upstream_total: 20, returned_count: 1 }
    }
  });
  const { markdown } = await log();
  expect(markdown).toContain("国書データベース API");
  expect(markdown).toContain("提供元総件数 不明 / 取得件数 20件 / 応答収録件数 1件");
});

it("preserves a failed search recorded without an entry and valid unexecuted plans", async () => {
  const { sessions, session_id, log } = await fixture();
  await sessions.updateTrace({
    source_plans: [
      { source: "jstage_articles", status: "planned", reason: "公式APIで探す予定" },
      { source: "cinii_books", status: "skipped", reason: "対象範囲外" }
    ],
    open_questions: [{
      question: "J-STAGEの検索結果が未確認", reason: "HTTP 403で停止",
      related_sources: ["jstage_articles"],
      evidence_refs: [{ url: "https://www.jstage.jst.go.jp/", quote_or_summary: "手動確認先" }]
    }],
    next_actions: [{ action: "公式画面で再確認", reason: "API応答なし", priority: "high", source: "jstage_articles" }]
  }, session_id);
  const { markdown, search_count } = await log();
  expect(search_count).toBe(0);
  expect(markdown).toContain("保存済みの操作記録は未記録");
  expect(markdown).toContain("HTTP 403で停止");
  expect(markdown).toContain("公式画面で再確認");
  expect(markdown).toContain("https://www.jstage.jst.go.jp/");
  expect(markdown).toContain("未実行（見送り）");
  expect(markdown).not.toMatch(/jstage_articles.*未実行/);
  expect(markdown).not.toContain("正常0件");
});

it("reads an old archive and treats the current cache and observation time independently", async () => {
  const { cache, dir, log } = await fixture();
  const session_id = "2026-04-30-101010";
  const entry = savedEntry("jp_lit_search", { query: "旧検索", source: "ndl_search" });
  const entryWithoutCache = savedEntry("jp_lit_search", { query: "旧検索・キャッシュ消失" });
  const root = getLegacySessionsRoot(dir);
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, `${session_id}.json`), JSON.stringify({
    session_id, created_at: savedAt, updated_at: savedAt, entries: [entry, entryWithoutCache]
  }), "utf8");
  await cache.write(entry.tool, {
    version: 1, ...entry.result_ref, saved_at: savedAt, input: entry.input,
    structured_content: { total: 0, items: [], source_errors: [{ source: "ndl_search", category: "http" }] }
  });
  const { markdown, search_count } = await log({ session_id });
  expect(search_count).toBe(2);
  expect(markdown).toContain("現在のキャッシュ");
  expect(markdown).toContain("観察日時 未記録");
  expect(markdown).toContain("旧検索・キャッシュ消失");
  expect(markdown).toContain("提供元総件数 不明");
  expect(markdown).toMatch(/ndl_search.*失敗.*http/);
  expect(markdown).not.toContain("正常0件");
});

it("exports only known search fields from legacy inputs, including nested filters", async () => {
  const { sessions, session_id, log } = await fixture();
  await sessions.appendEntry(savedEntry("jp_lit_search", {
    query: "東京  遊戯", source: "ndl_search", token: "PRIVATE_SENTINEL",
    filters: { ndl: { ndc: "9", token: "PRIVATE_SENTINEL" } }
  }), session_id);
  const { markdown } = await log();
  expect(markdown).toContain('"query": "東京  遊戯"');
  expect(markdown).toContain('"ndc": "9"');
  expect(markdown).not.toContain("PRIVATE_SENTINEL");
});

it("limits legacy headings and conditions to each tool's fields without adding defaults", async () => {
  const { sessions, session_id, log } = await fixture();
  const extra = "PRIVATE_SENTINEL";
  for (const entry of [
    savedEntry("jp_lit_search", { source: extra, keyword: extra }),
    savedEntry("jp_lit_search_fulltext", { keyword: "保存された語", token: extra, query: extra }),
    savedEntry("jp_lit_enrich_record", { title: "照合対象", doi: null, authors: [extra, { token: extra }] }),
    savedEntry("jp_lit_record_ndl_browser_search", {
      query: "画面の語", token: extra, filters: { raw_labels: [], token: extra }, items: []
    }),
    savedEntry("legacy_tool", { query: extra, source: extra, key: extra })
  ]) await sessions.appendEntry(entry, session_id);
  const { markdown } = await log();
  expect(markdown).toContain("保存された語");
  expect(markdown).toContain("照合対象");
  expect(markdown).toContain("画面の語");
  expect(markdown).not.toContain('"size"');
  expect(markdown).not.toContain(extra);
});

it("coexists with the default export and regenerates without changing saved data", async () => {
  const { dir, session_id, exportTool, log } = await fixture();
  const sessionPath = path.join(getSessionsRoot(dir), `${session_id}.json`);
  const before = await readFile(sessionPath, "utf8");
  const original = await exportTool({ session_id });
  const saved = await log();
  expect(path.basename(saved.path)).toBe(`${session_id}.research_log.md`);
  expect(path.basename(original.structuredContent.path)).toBe(`${session_id}.md`);
  await expect(log()).rejects.toThrow(/overwrite|exists/i);
  expect(await log({ overwrite: true })).toMatchObject({ markdown: saved.markdown, path: saved.path });
  expect(await readFile(sessionPath, "utf8")).toBe(before);
  for (const format of ["json", "csl-json"]) {
    await expect(log({ format })).rejects.toThrow(/research_log profile supports markdown/);
  }
});

it("精読した箇所と派生した問いを調査ログ・完全ログの両方に残す", async () => {
  const { sessions,session_id,exportTool,log } = await fixture();
  const entry = savedEntry("jp_lit_search", {query:"名簿"});
  const target = {source:"ndl_digital",source_id:"R100000039-I1000732"};
  const reading = {method:"page_image" as const,locator:"34コマ右欄",finding:"松店は北丘"};
  await sessions.appendEntry({...entry, trace:{decisions:[], evidence_scope:[{
    target,checked:"fulltext",body_status:"confirmed",reading,evidence_refs:[target]
  }]}},session_id);
  await sessions.updateTrace({open_questions:[
    {question:"開業年",reason:"記述なし"},
    {kind:"derived",question:"支店移転の背景",reason:"所在地の変化",evidence_refs:[target]}
  ]},session_id);
  const {markdown} = await log();
  expect(markdown).toMatch(/原画像.*34コマ右欄.*松店は北丘/);
  expect(markdown).toMatch(/未確認事項[\s\S]*開業年[\s\S]*資料から生まれた問い[\s\S]*支店移転の背景/);
  const full = await log({profile:"full_log"});
  expect(full.markdown).toContain("34コマ右欄");
  expect(full.markdown).toContain("derived");
  const json = await exportTool({session_id,profile:"full_log",format:"json",include_unselected:false});
  const data = JSON.parse(await readFile(json.structuredContent.path,"utf8"));
  expect(data.entries[0].trace.evidence_scope[0].reading).toEqual(reading);
  expect(data.trace.open_questions[1].kind).toBe("derived");
});
