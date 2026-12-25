import { randomUUID } from "node:crypto";
import { readPackageVersion } from "../packageInfo.js";
import { CrossSourceSearchError, NotFoundError } from "../errors.js";
import { UnsupportedPayloadError, UpstreamHttpError, UpstreamTimeoutError } from "../http.js";
import { historyFiles } from "./historyFiles.js";
import { safeContext } from "./searchMethods.js";

type Fields = Record<string, unknown>;
type Identifier = { source: string; source_id: string };
type Start = {
  invocation_id: string;
  tool: string;
  input: Fields;
  force_refresh: boolean;
  cache_key: string;
  started_at: string;
  version: string;
};
type Finish = {
  invocation_id: string;
  finished_at: string;
  outcome: "completed" | "partial" | "failed";
  cache_hit: boolean | null;
  result_saved_at: string | null;
  total: number | null;
  result_ids: (Identifier | null)[] | null;
  context: ReturnType<typeof safeContext>;
  error_category: string | null;
  failed_sources: string[];
};
export type SearchEvent = Start | Finish;

function record(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {};
}

function identifier(tool: string, value: unknown, pid: unknown): Identifier | null {
  const item = record(value);
  let source = tool;
  let id = item.source_id;
  switch (tool) {
    case "jp_lit_search":
      if (typeof item.source !== "string") return null;
      source = item.source;
      break;
    case "jp_lit_search_pages": {
      const page = item.page ?? item.pageNum ?? item.koma;
      if (typeof pid !== "string" || !Number.isSafeInteger(Number(page)) || !/^\d+$/.test(String(page))) return null;
      id = pid + "/" + String(page);
      break;
    }
    case "jp_lit_search_fulltext": id = item.pid; break;
    case "jp_lit_search_kaken_projects": id = item.project_id; break;
    case "jp_lit_search_guides_cases":
    case "jp_lit_search_guides_manuals":
    case "jp_lit_search_illustrations": id = item.id; break;
    case "jp_lit_resolve_authority":
    case "jp_lit_find_authority_terms_by_classification": id = item.authority_uri; break;
  }
  if (typeof id !== "string" || !id.trim() || /^missing-(?:crid|(?:jstage|jps|kokusho|jdcat|irdb)-id)$/.test(id)) return null;
  return {source, source_id:id};
}

function category(error: unknown) {
  if (error instanceof UpstreamTimeoutError) return "timeout";
  if (error instanceof UpstreamHttpError) return "http";
  if (error instanceof UnsupportedPayloadError) return "invalid_payload";
  if (error instanceof NotFoundError) return "not_found";
  if (error instanceof CrossSourceSearchError) return "all_sources_failed";
  return "unknown";
}

export function recordsSearch(tool: string) {
  return /^jp_lit_search(?:_|$)/.test(tool) || tool === "jp_lit_resolve_authority"
    || tool === "jp_lit_find_authority_terms_by_classification";
}

export async function startSearch(baseDir: string, sessionId: string,
  args: Pick<Start, "tool" | "cache_key" | "input" | "force_refresh">) {
  const files = historyFiles(baseDir, sessionId);
  const invocation_id = randomUUID();
  // input は各ツールの検証済み検索条件。HTTP 設定、応答本文、例外メッセージを記録しない。
  await files.append({...args, invocation_id, started_at:new Date().toISOString(), version:readPackageVersion()});
  return {
    async finish(result: {structuredContent:unknown; cacheHit:boolean; savedAt:string} | null, error?: unknown) {
      const body = record(result?.structuredContent);
      const failures = error instanceof CrossSourceSearchError ? error.sourceErrors
        : Array.isArray(body.source_errors) ? body.source_errors : [];
      const context = safeContext(body.search_context);
      const failed = new Set(failures.map(f => record(f).source).filter((s): s is string => typeof s === "string"));
      for (const source of context?.sources ?? []) {
        if (source.outcome === "failed") failed.add(source.source);
      }
      const allFailed = !!context?.sources.length && context.sources.every(s => s.outcome === "failed");
      await files.append({
        invocation_id, finished_at:new Date().toISOString(),
        outcome: !result || allFailed ? "failed" : failed.size ? "partial" : "completed",
        cache_hit:result?.cacheHit ?? null, result_saved_at:result?.savedAt ?? null,
        total: !allFailed && typeof body.total === "number" ? body.total : null,
        result_ids: !allFailed && Array.isArray(body.items) ? body.items.map(item => identifier(args.tool, item, body.pid)) : null,
        context,
        error_category: allFailed ? "all_sources_failed" : result ? null : category(error),
        failed_sources: [...failed]
      });
    }
  };
}

function difference(before: Finish, after: Finish) {
  if (!before.result_ids || !after.result_ids || before.result_ids.includes(null) || after.result_ids.includes(null)) return null;
  const distinct = (ids: (Identifier | null)[]) => new Map(ids.map(id => [JSON.stringify(id), id]));
  const first = distinct(before.result_ids);
  const last = distinct(after.result_ids);
  const a = [...first.keys()];
  const b = [...last.keys()];
  return {
    previous_invocation_id: before.invocation_id,
    added: b.filter(k => !first.has(k)).map(k => last.get(k)),
    removed: a.filter(k => !last.has(k)).map(k => first.get(k)),
    order_changed: JSON.stringify(a.filter(k => last.has(k))) !== JSON.stringify(b.filter(k => first.has(k)))
  };
}

export async function searchHistory(baseDir: string, sessionId: string, checkpoint?: string) {
  const files = historyFiles(baseDir, sessionId);
  const count = await files.count();
  const starts = new Map<string, Start>();
  const ends = new Map<string, Finish>();
  let last: string | null = null;
  let matched = checkpoint === undefined;
  for (let i = 1; i <= count; i++) {
    const {previous, digest, event} = await files.read(i);
    if (last !== previous) throw new Error("History integrity error at " + i);
    last = digest;
    if (checkpoint === i + ":" + digest) matched = true;
    const id = event.invocation_id;
    if ("started_at" in event && !starts.has(id)) starts.set(id, event);
    else if ("finished_at" in event && starts.has(id) && !ends.has(id)) ends.set(id, event);
    else throw new Error("Invalid history event order");
  }

  if (!matched) throw new Error("History checkpoint mismatch");
  const latest = new Map<string, Finish>();
  const executions = Array.from(starts.values(), start => {
    const end = ends.get(start.invocation_id);
    if (!end) return {...start, outcome:"unfinished" as const, diff:null};
    const previous = latest.get(start.cache_key);
    if (end.outcome !== "failed") latest.set(start.cache_key, end);
    return {...start, ...end, diff:previous ? difference(previous, end) : null};
  });
  return {schema_version:1, session_id:sessionId, checkpoint:last ? count + ":" + last : null, executions};
}
