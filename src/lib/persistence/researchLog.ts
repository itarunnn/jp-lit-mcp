import { InvalidRequestError } from "../errors.js";
import type { ZodRawShape } from "zod";
import * as schemas from "../schemas.js";
import type { RecordNdlBrowserSearchInput } from "../schemas.js";
import { ndlPidToDigitalSourceId } from "../sourceId.js";
import type { SearchSourceContext } from "../searchContext.js";
import { cachedToolSchema, cacheKeySchema } from "./cacheIdentity.js";
import { extractCslSourceItems } from "./cslJson.js";
import type { FileCache } from "./fileCache.js";
import { readSearchMethod } from "./searchMethods.js";
import type { CacheEnvelope, EvidenceRef, SessionDocument, SessionEntry } from "./types.js";

const planStatus = {
  planned: "計画",
  used: "利用・試行",
  deferred: "保留",
  skipped: "見送り"
};
const decisionLabel = {
  adopt: "採用", hold: "保留", reject: "除外", deduplicate: "重複", needs_followup: "要追加確認"
};
const candidateLabel = {
  confirmed: "確認済み候補", strong_candidate: "有力候補", weak_candidate: "弱い候補"
};
const checkedLabel = {
  metadata: "書誌", abstract: "要旨", toc: "目次",
  fulltext_snippet: "本文スニペット", fulltext: "本文", external_review: "外部資料"
};
const bodyLabel = {
  not_checked: "本文未確認", online_entry_unread: "オンライン入口あり・本文未読",
  no_online_entry: "オンライン入口なし", restricted: "閲覧制限あり", confirmed: "本文確認済み"
};
const attemptLabel = {
  useful: "有用", partial: "部分成功", empty: "該当なし", noisy: "ノイズが多い", failed: "失敗・停止"
};
const browserContentLabel = {
  not_checked: "資料の閲覧状態は未確認",
  restricted: "閲覧制限あり",
  viewer_available: "閲覧画面の入口を確認",
  page_image_checked: "資料のページ画像を確認"
};

const routes: Readonly<Record<string, { name: string; source?: string; fields?: ZodRawShape }>> = {
  jp_lit_search_warp: { name: "WARP TimeMap API", source: "warp", fields: schemas.searchWarpInputSchema.shape },
  jp_lit_search: { name: "書誌検索 API" },
  jp_lit_record_ndl_browser_search: { name: "デジコレ公式画面（手動観察）", source: "ndl_digital", fields: schemas.recordNdlBrowserSearchInputSchema.innerType().shape },
  jp_lit_search_fulltext: { name: "次世代デジタルライブラリー API", source: "ndl_digital", fields: schemas.searchFulltextInputSchema.shape },
  jp_lit_search_pages: { name: "次世代デジタルライブラリー API", source: "ndl_digital", fields: schemas.searchPagesInputSchema.shape },
  jp_lit_get_fulltext: { name: "次世代デジタルライブラリー API", source: "ndl_digital", fields: schemas.fulltextInputSchema.shape },
  jp_lit_get_text_coordinates: { name: "次世代デジタルライブラリー API", source: "ndl_digital", fields: schemas.textCoordinatesInputSchema.shape },
  jp_lit_search_illustrations: { name: "次世代デジタルライブラリー API", source: "ndl_digital", fields: schemas.searchIllustrationsInputSchema.shape },
  jp_lit_get_record: { name: "書誌取得 API", fields: schemas.recordInputToolSchema.shape },
  jp_lit_enrich_record: { name: "書誌照合 API", fields: schemas.enrichRecordInputToolSchema.shape },
  jp_lit_resolve_authority: { name: "Web NDL Authorities API", source: "ndl_authorities", fields: schemas.resolveAuthorityInputSchema.shape },
  jp_lit_find_authority_terms_by_classification: { name: "Web NDL Authorities API", source: "ndl_authorities", fields: schemas.authorityTermsByClassificationInputSchema.shape },
  jp_lit_suggest_classification_codes: { name: "Web NDL Authorities API", source: "ndl_authorities", fields: schemas.suggestClassificationCodesInputSchema.shape },
  jp_lit_search_guides_cases: { name: "レファレンス協同データベース API", source: "crd", fields: schemas.guidesCasesInputSchema.shape },
  jp_lit_search_guides_manuals: { name: "レファレンス協同データベース API", source: "crd", fields: schemas.guidesManualsInputSchema.shape },
  jp_lit_search_kaken_projects: { name: "KAKEN API", source: "kaken", fields: schemas.searchKakenProjectsInputSchema.shape },
  jp_lit_search_kokusho_fulltext: { name: "国書データベース API", source: "kokusho", fields: schemas.searchKokushoFulltextInputSchema.shape },
  jp_lit_search_kokusho_image_tags: { name: "国書データベース API", source: "kokusho", fields: schemas.searchKokushoImageTagsInputSchema.shape }
};

// 旧入力の未知項目を出力せず、欠落した条件を現在の既定値で補わない。
function savedConditions(input: Record<string, unknown>, fields?: ZodRawShape) {
  const result: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(fields ?? {})) {
    if (["session_id", "force_refresh", "items"].includes(key) || !Object.hasOwn(input, key)) continue;
    const parsed = schema.safeParse(input[key]);
    if (parsed.success) result[key] = parsed.data;
  }
  return result;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function hasText(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

function asText(value: unknown): string | undefined {
  return hasText(value) ? value : undefined;
}

function asCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function arrayCount(value: unknown): number | undefined {
  return Array.isArray(value) ? value.length : undefined;
}

function count(value: number | null | undefined, absent = "不明"): string {
  return value == null ? absent : `${value}件`;
}

function inline(value: string): string {
  return value.replace(/\r\n|\r|\n/g, " ").trim()
    .replace(/[&<>]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character]!)
    .replace(/[\\`*[\]~]/g, "\\$&");
}

function urlRef(value: string): string {
  if (/^https?:\/\/[^<>\s]+$/i.test(value) && URL.canParse(value)) {
    return `<${value}>`;
  }
  return inline(value);
}

function jsonBlock(value: Record<string, unknown>): string[] {
  const json = JSON.stringify(value, null, 2);
  let fenceLength = 3;
  for (const [match] of json.matchAll(/`+/g)) fenceLength = Math.max(fenceLength, match.length + 1);
  const fence = "`".repeat(fenceLength);
  return ["", `${fence}json`, json, fence, ""];
}

function renderEvidenceRefs(lines: string[], refs: EvidenceRef[] | undefined) {
  for (const ref of refs ?? []) {
    if (ref.evidence_type === "agent_web") {
      lines.push(`  - 根拠 外部Web（エージェント観察・速報） / ${inline(ref.discovery_source)} / 検索語 ${inline(ref.query)} / ${urlRef(ref.url)}`);
      lines.push(`    - 投稿者 ${inline(ref.author)} / 公開日時 ${inline(ref.published_at)} / 観察日時 ${inline(ref.checked_at)}`);
      for (const url of ref.linked_urls) lines.push(`    - 投稿内の参照先 ${urlRef(url)}`);
      if (ref.quote_or_summary) lines.push(`    - ${inline(ref.quote_or_summary)}`);
      continue;
    }

    const reference = [
      [ref.tool, ref.cache_key].filter(Boolean).join("/"),
      [ref.source, ref.source_id].filter(Boolean).join("/")
    ].filter(Boolean).map(inline);
    if (ref.url) reference.push(urlRef(ref.url));
    if (ref.quote_or_summary) reference.push(inline(ref.quote_or_summary));
    if (reference.length) lines.push(`  - 根拠 ${reference.join(" / ")}`);
  }
}

type RecordTarget = { source?: string; source_id?: string; title?: string; cache_key?: string };
type CachedItem = RecordTarget & { url?: string };

function renderTarget(target: RecordTarget, items: CachedItem[]): string {
  const identity = [target.source, target.source_id].filter(Boolean).join("/");
  const item = target.source && target.source_id
    ? items.find(item => item.source === target.source && item.source_id === target.source_id)
    : undefined;
  const fields = [target.title ?? item?.title, identity, target.cache_key].filter(hasText).map(inline);
  if (item?.url) fields.push(urlRef(item.url));
  return fields.join(" / ") || "対象未記録";
}

function cachedItems(cache: CacheEnvelope<unknown> | null | undefined): CachedItem[] {
  function readItems() {
    try {
      return extractCslSourceItems(cache ?? null);
    } catch (error) {
      if (!(error instanceof InvalidRequestError)) throw error;
      // 旧形式の候補キャッシュでは、現在のスキーマで読めなくても保存済みの書誌識別子を参照できる。
      const items = asRecord(cache?.structured_content)?.items;
      return Array.isArray(items) ? items.map(asRecord).filter(item => item !== undefined) : [];
    }
  }
  return readItems().map(item => ({
    source: asText(item.source), source_id: asText(item.source_id),
    title: asText(item.title), url: asText(item.url) ?? asText(item.viewer_url)
  }));
}

function sourceTotal(source: SearchSourceContext) {
  return source.outcome !== "failed" && source.total_basis === "source_reported"
    ? source.reported_total : null;
}

function sourceOutcome(source: SearchSourceContext): string {
  if (source.outcome === "failed") return `失敗${source.error_category ? `（${source.error_category}）` : ""}`;
  if (source.outcome !== "completed") return "成否未記録";
  return sourceTotal(source) === 0 && source.fetched_count === 0 ? "正常0件" : "正常";
}

function combinedOutcome(sources: SearchSourceContext[]): string {
  if (!sources.length) return "成否未記録";
  if (sources.every(source => source.outcome === "failed")) return "失敗";
  if (sources.some(source => source.outcome === "failed")) {
    return sources.some(source => source.outcome === "completed" || (source.fetched_count ?? 0) > 0 || source.included_count > 0)
      ? "部分成功" : "失敗した経路あり・他の経路の成否未記録";
  }
  if (sources.every(source => sourceOutcome(source) === "正常0件")) return "正常0件";
  if (sources.every(source => source.outcome === "completed")) return "正常";
  return "一部または全経路の成否未記録";
}

function renderSearch(
  lines: string[], method: ReturnType<typeof readSearchMethod>,
  cache: CacheEnvelope<unknown> | null | undefined
) {
  const { snapshot, evidence_origin, sources } = method;
  lines.push(`- 観察日時 ${snapshot?.observed_at ?? "未記録"} / 結果保存日時 ${snapshot?.result_saved_at ?? cache?.saved_at ?? "未記録"}`);
  if (cache && evidence_origin !== "session_snapshot") {
    lines.push("- 応答と送信条件の参照元は現在のキャッシュ（当時の応答との同一性は未確認）。");
  }
  if (evidence_origin === "session_snapshot" && snapshot?.cache_hit) {
    lines.push("- セッションでの観察は保存済み応答の再利用。");
  }
  if (sources.length) {
    const outcome = combinedOutcome(sources);
    lines.push(`- 応答 ${outcome} / 応答収録件数 ${count(snapshot?.returned_count)}`);
    for (const source of sources) {
      lines.push(`- API / ${source.source} / ${sourceOutcome(source)} / 提供元総件数 ${count(sourceTotal(source))} / 取得件数 ${count(source.fetched_count)} / 応答収録件数 ${count(source.included_count)}`);
      if (source.request) {
        lines.push(`  - 送信条件（${source.request.api_kind}）`);
        lines.push(...jsonBlock(source.request.parameters).map(line => line ? `    ${line.replace(/\n/g, "\n    ")}` : ""));
        if (source.request.ignored_input_fields.length) {
          lines.push(`  - 適用外の入力 ${source.request.ignored_input_fields.map(inline).join("、")}`);
        }
        if (source.request.coverage_note) lines.push(`  - 範囲 ${inline(source.request.coverage_note)}`);
      } else {
        lines.push("  - 送信条件 未記録");
      }
    }
    return outcome;
  }

  const response = asRecord(cache?.structured_content);
  const sourceErrors = response?.source_errors;
  const errors = Array.isArray(sourceErrors) ? sourceErrors.map(asRecord).filter(error => error !== undefined) : [];
  let outcome = "成否未記録";
  if (errors.length) outcome = snapshot?.returned_count || response?.source === null ? "部分成功" : "失敗した経路あり";
  lines.push(`- 応答 ${outcome} / 提供元総件数 不明 / 取得件数 不明 / 応答収録件数 ${count(snapshot?.returned_count)} / 送信条件 未記録`);
  for (const error of errors) {
    lines.push(`- API / ${inline(asText(error.source) ?? "DB未記録")} / 失敗 / ${inline(asText(error.category) ?? "分類未記録")}`);
  }
  return outcome;
}

function renderOperation(
  lines: string[], entry: SessionEntry, cache: CacheEnvelope<unknown> | null | undefined,
  browser: RecordNdlBrowserSearchInput | undefined
): string {
  lines.push(`- 観察日時 ${browser?.checked_at ?? "未記録"} / 結果保存日時 ${cache?.saved_at ?? "未記録"}`);
  if (browser) {
    const { reported_total, total_relation, items } = browser;
    const outcome = total_relation === "reported_exact" && reported_total === 0 ? "正常0件" : "観察記録あり";
    const total = count(reported_total) + (total_relation === "reported_approximate" ? "（概数）" : "");
    lines.push(`- 応答 ${outcome} / 提供元総件数 ${total} / 観察件数 ${count(items.length)}`);
    return outcome;
  }

  const response = asRecord(cache?.structured_content);
  const raw = asRecord(response?.raw);
  const included = arrayCount(response?.items);
  let total: number | undefined;
  let fetched: number | undefined;
  if (entry.tool === "jp_lit_search_fulltext" || entry.tool === "jp_lit_search_pages" ||
      entry.tool === "jp_lit_search_illustrations") {
    total = asCount(raw?.hit ?? raw?.total);
    fetched = arrayCount(raw?.list ?? (entry.tool === "jp_lit_search_pages" ? raw?.results : undefined));
  } else if (entry.tool === "jp_lit_search_warp") {
    fetched = asCount(response?.total);
  } else if (entry.tool === "jp_lit_search_kokusho_fulltext") {
    fetched = asCount(raw?.upstream_total); // 取得配列の長さ。APIが報告した総件数とは区別する。
  } else if (entry.tool === "jp_lit_search_guides_cases" || entry.tool === "jp_lit_search_guides_manuals") {
    const reported = raw?.["opensearch:totalResults"] ?? raw?.["openSearch:totalResults"];
    total = asCount(typeof reported === "string" && /^\d+$/.test(reported.trim()) ? Number(reported) : reported);
    fetched = included; // 提供元の項目を省略せず正規化する。
  }
  if (cache) lines.push("- 応答の参照元は現在のキャッシュ（当時の応答との同一性は未確認）。");
  let outcome = response ? "応答保存済み" : "成否未記録";
  if (included === 0 && (total === 0 || (entry.tool === "jp_lit_search_kokusho_fulltext" && fetched === 0))) {
    outcome = "正常0件";
  }
  if (entry.trace?.search_attempt?.outcome === "failed") outcome = "失敗・停止（注釈）";
  const counts = isSearch(entry) ? ` / 提供元総件数 ${count(total)} / 取得件数 ${count(fetched)} / 応答収録件数 ${count(included)}` : "";
  lines.push(`- 応答 ${outcome}${counts}`);
  return outcome;
}

function renderEntry(
  lines: string[], scope: string[], entry: SessionEntry, index: number, sessionId: string,
  currentCache: CacheEnvelope<unknown> | null | undefined
) {
  const cache = entry.method_snapshot && currentCache?.saved_at !== entry.method_snapshot.result_saved_at
    ? null : currentCache;
  const { trace } = entry;
  const route = routes[entry.tool];
  const method = entry.tool === "jp_lit_search" ? readSearchMethod(entry, cache) : null;
  const input = method?.requested ?? savedConditions(entry.input, route?.fields);
  const observation = entry.tool === "jp_lit_record_ndl_browser_search"
    ? schemas.recordNdlBrowserSearchInputSchema.safeParse({ ...input, items: entry.input.items, session_id: sessionId })
    : undefined;
  const browser = observation?.success ? observation.data : undefined;
  const items = browser ? browser.items.map(item => ({
    source: "ndl_digital", source_id: ndlPidToDigitalSourceId(item.pid), title: item.title, url: item.viewer_url
  })) : cachedItems(cache);
  const sources = new Set([route?.source, asText(input.source), trace?.search_attempt?.source].filter(hasText));
  for (const source of method?.sources ?? []) sources.add(source.source);
  if (!sources.size) {
    for (const source of items.map(item => item.source).filter(hasText)) sources.add(source);
  }
  const heading = `### ${index + 1}. ${inline(entry.tool)}`;
  lines.push(heading, "");
  lines.push(`- 経路 ${route?.name ?? "未記録"} / DB・サービス ${[...sources].map(inline).join("、") || "未記録"}`);
  const query = asText(input.query) ?? asText(input.keyword);
  if (query) lines.push(`- 検索語 ${inline(query)}`);
  if (trace?.agent_label) lines.push(`- 担当 ${inline(trace.agent_label)}`);
  if (trace?.task_scope) lines.push(`- 担当範囲 ${inline(trace.task_scope)}`);
  if (trace?.intent) lines.push(`- 意図 ${inline(trace.intent)}`);
  const outcome = method ? renderSearch(lines, method, cache) : renderOperation(lines, entry, cache, browser);
  if (trace?.search_attempt) {
    const attempt = trace.search_attempt;
    lines.push(`- 検索試行の注釈 ${attemptLabel[attempt.outcome]} / ${inline(attempt.source ?? "経路横断")} / 検索語 ${inline(attempt.query)} / 目的 ${inline(attempt.purpose)}`);
    lines.push(`  - 総件数（申告） ${count(attempt.total)} / 取得件数 ${count(attempt.returned_count)} / 抽出件数 ${count(attempt.extracted_count)}`);
    if (attempt.next_step) lines.push(`  - 次の行動 ${inline(attempt.next_step)}`);
  } else if (isSearch(entry)) {
    lines.push("- 抽出件数 未記録");
  }
  lines.push(`- 保存結果の参照 ${inline(entry.result_ref.tool)}/${inline(entry.result_ref.cache_key)}${cache ? "" : "（キャッシュ参照不可）"}`);
  const { query: _query, keyword: _keyword, ...conditions } = input;
  if (query && /\s{2,}|[\r\n\t]/.test(query)) conditions[hasText(_query) ? "query" : "keyword"] = query;
  if (Object.keys(conditions).length) {
    lines.push("- 保存入力の条件", ...jsonBlock(conditions));
  }
  const records = browser || entry.tool === "jp_lit_get_record" ? items : entry.selected_items;
  for (const item of records) {
    lines.push(`- ${browser || entry.tool === "jp_lit_get_record" ? "元レコード" : "ラベル付き候補"} ${renderTarget(item, items)}`);
  }
  lines.push("");

  const decisions = trace?.decisions ?? [];
  const evidence = trace?.evidence_scope ?? [];
  if (entry.selected_items.length || decisions.length || evidence.length || entry.notes.length || browser?.items.length) {
    scope.push(heading, "");
    for (const item of entry.selected_items) {
      const checked = evidence.some(({ target }) => target.source_id
        ? target.source_id === item.source_id && (!target.source || target.source === item.source)
        : target.title === item.title && (!target.source || target.source === item.source));
      const fields = [candidateLabel[item.label], renderTarget(item, items), item.note ? inline(item.note) : null,
        checked ? null : "確認範囲未記録"];
      scope.push(`- ${fields.filter(Boolean).join(" / ")}`);
    }
    for (const decision of decisions) {
      scope.push(`- ${decisionLabel[decision.kind]} / ${renderTarget(decision.target, items)} / ${inline(decision.reason)} / 記録日時 ${inline(decision.created_at)}`);
      renderEvidenceRefs(scope, decision.evidence_refs);
    }
    for (const check of evidence) {
      scope.push(`- 確認範囲 ${renderTarget(check.target, items)} / ${checkedLabel[check.checked]} / ${bodyLabel[check.body_status]}${check.note ? ` / ${inline(check.note)}` : ""}`);
      if (check.reading) {
        const { method, locator, finding } = check.reading;
        const label = { ocr: "OCR", page_image: "原画像", text: "本文テキスト" }[method];
        scope.push(`  - 読解記録（申告） ${label} / ${inline(locator)} / ${inline(finding)}`);
      }
      renderEvidenceRefs(scope, check.evidence_refs);
    }
    for (const item of browser?.items ?? []) {
      const details = [browserContentLabel[item.content_state], inline(item.access_label)];
      if (item.snippets.length) details.push(`本文スニペット ${count(item.snippets.length)}`);
      scope.push(`- 画面での確認範囲 / ${inline(item.title)} / ${details.filter(Boolean).join(" / ")} / ${urlRef(item.viewer_url)}`);
    }
    for (const note of entry.notes) scope.push(`- 選別メモ ${inline(note)}`);
    scope.push("");
  }
  return { route: route?.name ?? "経路未記録", sources, outcome };
}

function isSearch(entry: SessionEntry): boolean {
  return entry.tool.startsWith("jp_lit_search_") || entry.tool === "jp_lit_search" ||
    entry.tool === "jp_lit_record_ndl_browser_search" || Boolean(entry.trace?.search_attempt);
}

export async function renderResearchLogMarkdown(session: SessionDocument, cache: FileCache) {
  const { trace } = session;
  const overview = [
    "# 調査記録",
    "",
    `- セッション ${inline(session.session_id)} / 開始 ${inline(session.created_at)} / 最終保存 ${inline(session.updated_at)}`,
    "",
    "## 検索概要",
    "",
    `- 調査目的 ${inline(trace?.research_goal ?? "未記録")}`,
    `- 対象範囲 ${inline(trace?.scope_note ?? "未記録")}`
  ];
  const scope = ["## 今回の確認範囲", ""];
  const log = [
    "## 調査ログ",
    "",
    "セッション内の保存順で表示します。同じ検索条件の記録は再利用時に更新される場合があります。",
    ""
  ];
  const executed = new Set<string>();
  const routeSummaries = new Map<string, Set<string>>();
  let itemCount = 0;
  let searchCount = 0;
  for (const [index, entry] of session.entries.entries()) {
    const { tool, cache_key } = entry.result_ref;
    const envelope = cachedToolSchema.safeParse(tool).success && cacheKeySchema.safeParse(cache_key).success
      ? await cache.read<unknown>(tool, cache_key) : null;
    const { route, sources, outcome } = renderEntry(log, scope, entry, index, session.session_id, envelope);
    for (const source of sources) executed.add(source);
    const name = [route, ...sources].map(inline).join(" / ");
    const outcomes = routeSummaries.get(name) ?? new Set<string>();
    outcomes.add(outcome);
    routeSummaries.set(name, outcomes);
    itemCount += entry.selected_items.length;
    if (isSearch(entry)) searchCount++;
  }

  overview.push(`- 保存検索 ${count(searchCount)} / ラベル付き候補 ${count(itemCount)}`);
  for (const [route, outcomes] of routeSummaries) overview.push(`- 利用経路 ${route} / ${[...outcomes].join("、")}`);
  for (const entry of session.entries) {
    for (const item of entry.selected_items) {
      overview.push(`- ${candidateLabel[item.label]} / ${renderTarget(item, [])}`);
    }
  }

  const plans = trace?.source_plans ?? [];
  for (const plan of plans) {
    if (plan.status === "used") executed.add(plan.source);
  }
  if (plans.length) overview.push("", "### 経路の計画と判断", "");
  for (const plan of plans) {
    let status = planStatus[plan.status];
    if (!executed.has(plan.source)) {
      if (plan.status === "planned") status = "計画（実行結果未記録）";
      if (plan.status === "deferred" || plan.status === "skipped") status = `未実行（${status}）`;
    }
    overview.push(`- ${inline(plan.source)} / ${status} / ${inline(plan.reason)}${plan.expected_contribution ? ` / ${inline(plan.expected_contribution)}` : ""} / 記録日時 ${inline(plan.created_at)}`);
  }

  if (scope.length === 2) scope.push("- 候補の採否・確認範囲は未記録。", "");
  const questions = trace?.open_questions ?? [];
  for (const derived of [false, true]) {
    const group = questions.filter(q => (q.kind === "derived") === derived);
    if (derived && !group.length) continue;
    scope.push(derived ? "### 資料から生まれた問い" : "### 未確認事項", "");
    if (!group.length) scope.push("- 未記録");
    for (const question of group) {
      const sources = question.related_sources?.map(inline).join("、");
      scope.push(`- ${inline(question.question)} / ${inline(question.reason)}${sources ? ` / ${sources}` : ""} / 記録日時 ${inline(question.created_at)}`);
      renderEvidenceRefs(scope, question.evidence_refs);
    }
    scope.push("");
  }
  scope.push("### 次の行動", "");
  for (const action of trace?.next_actions ?? []) {
    scope.push(`- ${inline(action.action)} / ${inline(action.reason)}${action.source ? ` / ${inline(action.source)}` : ""} / 優先度 ${action.priority} / 記録日時 ${inline(action.created_at)}`);
    renderEvidenceRefs(scope, action.evidence_refs);
  }
  if (!trace?.next_actions?.length) scope.push("- 未記録");
  if (!session.entries.length) log.push("保存済みの操作記録は未記録。未確認事項・次の行動に追記された経緯を参照してください。", "");

  return { markdown: [...overview, "", ...scope, "", ...log].join("\n"), itemCount, searchCount };
}
