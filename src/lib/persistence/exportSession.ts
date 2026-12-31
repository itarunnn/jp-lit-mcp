import { searchHistory } from "./searchHistory.js";
import { buildSearchMethodsManifest, renderSearchMethodsMarkdown } from "./searchMethods.js";
import path from "node:path";

import { extractCandidateItems } from "../candidateResultAdapters.js";
import type { ExportSessionInput } from "../schemas.js";
import { resolveExportTarget, writeExportFile } from "./exportPath.js";
import { getExportsRoot } from "./paths.js";
import type { FileCache } from "./fileCache.js";
import type { CacheEnvelope, EvidenceRef, SessionDocument } from "./types.js";
import { renderResearchLogMarkdown } from "./researchLog.js";
import {
  extractCslSourceItems,
  findCslSourceItem,
  toCslItem,
  toFallbackSelectedItem
} from "./cslJson.js";

export interface SessionExporter {
  exportSession(input: {
    session: SessionDocument;
    format: ExportSessionInput["format"];
    profile: ExportSessionInput["profile"];
    checkpoint?: string;
    outputPath?: string;
    allowExternalPath: boolean;
    overwrite: boolean;
    includeUnselected: boolean;
  }): Promise<{ path: string; itemCount: number; searchCount?: number; checkpoint?: string | null }>;
}

function defaultExportPath(
  baseDir: string,
  sessionId: string,
  profile: ExportSessionInput["profile"],
  format: ExportSessionInput["format"]
) {
  const extension = format === "markdown" ? "md" : format === "csl-json" ? "csl.json" : "json";
  const basename =
    profile === "full_log" ? sessionId : `${sessionId}.${profile}`;
  return path.join(getExportsRoot(baseDir), `${basename}.${extension}`);
}

function extractUnselectedItems(envelope: CacheEnvelope<unknown> | null) {
  if (!envelope) {
    return [];
  }

  const candidateItems = extractCandidateItems(envelope);
  if (candidateItems) {
    return candidateItems as unknown as Array<Record<string, unknown>>;
  }

  const structuredContent = envelope.structured_content as {
    items?: Array<Record<string, unknown>>;
  };

  if (!Array.isArray(structuredContent?.items)) {
    return [];
  }

  return structuredContent.items;
}

function buildSelectedKey(source: unknown, sourceId: unknown) {
  if (typeof source !== "string" || typeof sourceId !== "string") {
    return null;
  }

  return `${source}::${sourceId}`;
}

function filterUnselectedItems(
  items: Array<Record<string, unknown>>,
  selectedItems: SessionDocument["entries"][number]["selected_items"]
) {
  const selectedKeys = new Set(
    selectedItems
      .map((item) => buildSelectedKey(item.source, item.source_id))
      .filter((value): value is string => value !== null)
  );

  return items.filter((item) => {
    const key = buildSelectedKey(item.source, item.source_id);
    return key === null || !selectedKeys.has(key);
  });
}

function renderUnselectedItem(item: Record<string, unknown>) {
  const title =
    typeof item.title === "string" && item.title.trim().length > 0
      ? item.title
      : "(untitled)";
  const source =
    typeof item.source === "string" && item.source.trim().length > 0
      ? item.source
      : "unknown";
  const sourceId =
    typeof item.source_id === "string" && item.source_id.trim().length > 0
      ? item.source_id
      : "unknown";

  return `- ${title} (${source}/${sourceId})`;
}

function hasSessionTrace(session: SessionDocument) {
  const trace = session.trace;
  return Boolean(
    trace?.research_goal ||
      trace?.scope_note ||
      trace?.source_plans?.length ||
      trace?.open_questions?.length ||
      trace?.next_actions?.length
  );
}

function hasEntryTrace(entry: SessionDocument["entries"][number]) {
  const trace = entry.trace;
  return Boolean(
    trace?.intent ||
      trace?.search_attempt ||
      trace?.decisions?.length ||
      trace?.evidence_scope?.length
  );
}

function renderTraceTarget(target: {
  source?: string;
  source_id?: string;
  cache_key?: string;
  title?: string;
}) {
  const parts = [
    target.title,
    target.source && target.source_id ? `${target.source}/${target.source_id}` : target.source,
    target.cache_key
  ].filter((value): value is string => Boolean(value));

  return parts.length > 0 ? parts.join(" | ") : "(target unspecified)";
}

function renderEvidenceRefs(refs: EvidenceRef[]) {
  if (refs.length === 0) {
    return "none";
  }

  return refs
    .map((ref) => {
      if (ref.evidence_type === "agent_web") {
        return [
          `${ref.evidence_type} / ${ref.stability}`,
          ref.discovery_source,
          `query: ${ref.query}`,
          `author: ${ref.author}`,
          `published_at: ${ref.published_at}`,
          `checked_at: ${ref.checked_at}`,
          `post: ${ref.url}`,
          `linked: ${ref.linked_urls.join(", ")}`,
          ref.quote_or_summary
        ]
          .filter((value): value is string => Boolean(value))
          .join(" | ");
      }

      const parts = [
        ref.tool && ref.cache_key ? `${ref.tool}/${ref.cache_key}` : ref.tool ?? ref.cache_key,
        ref.source && ref.source_id ? `${ref.source}/${ref.source_id}` : ref.source,
        ref.url,
        ref.quote_or_summary
      ].filter((value): value is string => Boolean(value));

      return parts.join(" | ");
    })
    .join("; ");
}

function renderSessionTrace(lines: string[], session: SessionDocument) {
  if (!hasSessionTrace(session)) {
    return;
  }

  const trace = session.trace;
  if (!trace) {
    return;
  }
  const sourcePlans = trace.source_plans ?? [];
  const openQuestions = trace.open_questions ?? [];
  const nextActions = trace.next_actions ?? [];

  if (trace.research_goal) {
    lines.push("## Research Goal", "", trace.research_goal, "");
  }

  if (trace.scope_note) {
    lines.push("## Scope Note", "", trace.scope_note, "");
  }

  if (sourcePlans.length > 0) {
    lines.push("## Source Plan", "");
    for (const plan of sourcePlans) {
      lines.push(
        `- [${plan.status}] ${plan.source} - ${plan.reason}${
          plan.expected_contribution ? ` (${plan.expected_contribution})` : ""
        }`
      );
    }
    lines.push("");
  }

  if (openQuestions.length > 0) {
    lines.push("## Open Questions", "");
    for (const question of openQuestions) {
      lines.push(`- ${question.kind === "derived" ? "[derived] " : ""}${question.question} - ${question.reason}`);
      if (question.evidence_refs?.length) {
        lines.push(`  - evidence: ${renderEvidenceRefs(question.evidence_refs)}`);
      }
    }
    lines.push("");
  }

  if (nextActions.length > 0) {
    lines.push("## Next Actions", "");
    for (const action of nextActions) {
      lines.push(
        `- [${action.priority}] ${action.action} - ${action.reason}${
          action.source ? ` (${action.source})` : ""
        }`
      );
      if (action.evidence_refs?.length) {
        lines.push(`  - evidence: ${renderEvidenceRefs(action.evidence_refs)}`);
      }
    }
    lines.push("");
  }
}

function renderEntryTrace(
  lines: string[],
  entry: SessionDocument["entries"][number]
) {
  if (!hasEntryTrace(entry) || !entry.trace) {
    return;
  }

  const trace = entry.trace;
  const decisions = trace.decisions ?? [];
  const evidenceScope = trace.evidence_scope ?? [];

  if (trace.agent_label || trace.task_scope) {
    lines.push("### Agent Scope", "");
    if (trace.agent_label) {
      lines.push(`- agent: ${trace.agent_label}`);
    }
    if (trace.task_scope) {
      lines.push(`- task_scope: ${trace.task_scope}`);
    }
    lines.push("");
  }

  if (trace.search_attempt) {
    const attempt = trace.search_attempt;
    lines.push("### Search Attempt", "");
    lines.push(`- source: ${attempt.source ?? "all"}`);
    lines.push(`- query: ${attempt.query}`);
    lines.push(`- purpose: ${attempt.purpose}`);
    lines.push(`- total: ${attempt.total ?? "unknown"}`);
    lines.push(`- returned_count: ${attempt.returned_count}`);
    lines.push(`- extracted_count: ${attempt.extracted_count}`);
    lines.push(`- outcome: ${attempt.outcome}`);
    if (attempt.next_step) {
      lines.push(`- next_step: ${attempt.next_step}`);
    }
    lines.push("");
  }

  if (decisions.length > 0) {
    lines.push("### Decisions", "");
    for (const decision of decisions) {
      lines.push(
        `- [${decision.kind}] ${renderTraceTarget(decision.target)} - ${decision.reason}`
      );
      lines.push(`  - evidence: ${renderEvidenceRefs(decision.evidence_refs)}`);
    }
    lines.push("");
  }

  if (evidenceScope.length > 0) {
    lines.push("### Evidence Scope", "");
    for (const scope of evidenceScope) {
      lines.push(
        `- ${renderTraceTarget(scope.target)} - ${scope.checked} / ${scope.body_status}${
          scope.note ? ` - ${scope.note}` : ""
        }`
      );
      if (scope.reading) {
        const { method, locator, finding } = scope.reading;
        lines.push(`  - reading: ${method} / ${locator} / ${finding}`);
      }
      lines.push(`  - evidence: ${renderEvidenceRefs(scope.evidence_refs)}`);
    }
    lines.push("");
  }
}

function renderMarkdown(
  session: SessionDocument,
  profile: "full_log" | "selected" | "unselected",
  includeUnselected: boolean,
  unresolvedItems: Map<string, Array<Record<string, unknown>>>
) {
  const lines: string[] = [
    `# Session ${session.session_id}`,
    "",
    `- Created: ${session.created_at}`,
    `- Updated: ${session.updated_at}`,
    ""
  ];

  renderSessionTrace(lines, session);

  for (const entry of session.entries) {
    lines.push(`## ${entry.tool}`);
    lines.push("");
    lines.push("### Input");
    lines.push("");
    lines.push("```json");
    lines.push(JSON.stringify(entry.input, null, 2));
    lines.push("```");
    lines.push("");

    const selectedItems = profile === "selected" || profile === "full_log"
      ? entry.selected_items
      : [];

    if (selectedItems.length > 0) {
      lines.push("### Selected Items");
      lines.push("");

      for (const item of selectedItems) {
        lines.push(
          `- [${item.label}] ${item.title} (${item.source}/${item.source_id})${
            item.note ? ` - ${item.note}` : ""
          }`
        );
      }

      lines.push("");
    }

    if (entry.notes.length > 0) {
      lines.push("### Notes");
      lines.push("");
      for (const note of entry.notes) {
        lines.push(`- ${note}`);
      }
      lines.push("");
    }

    renderEntryTrace(lines, entry);

    if ((profile === "full_log" && includeUnselected) || profile === "unselected") {
      const unselectedItems = filterUnselectedItems(
        unresolvedItems.get(entry.cache_key) ?? [],
        entry.selected_items
      );

      if (unselectedItems.length > 0) {
        lines.push("### Unselected Results");
        lines.push("");
        for (const item of unselectedItems) {
          lines.push(renderUnselectedItem(item));
        }
      } else {
        lines.push(
          `- Cached result reference: ${entry.result_ref.tool}/${entry.result_ref.cache_key}`
        );
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

function filterSelectedItems(
  entry: SessionDocument["entries"][number],
  profile: "full_log" | "selected" | "unselected"
) {
  if (profile === "unselected") {
    return [];
  }

  return entry.selected_items;
}

async function readEntryItems(
  cache: FileCache,
  entry: SessionDocument["entries"][number]
) {
  const envelope = await cache.read<unknown>(entry.result_ref.tool, entry.result_ref.cache_key);
  return extractCslSourceItems(envelope);
}

export function createSessionExporter(
  cache: FileCache,
  baseDir = process.cwd()
): SessionExporter {
  return {
    async exportSession({
      session,
      format,
      profile,
      checkpoint,
      outputPath,
      allowExternalPath,
      overwrite,
      includeUnselected
    }) {
      if (profile === "methods" && format === "csl-json") throw new Error("methods profile supports markdown or json");
      if (profile === "research_log" && format !== "markdown") throw new Error("research_log profile supports markdown only");
      const target = await resolveExportTarget({
        baseDir,
        outputPath: outputPath ?? defaultExportPath(baseDir, session.session_id, profile, format),
        allowExternalPath
      });
      if (profile === "history") {
        if (format !== "json") throw new Error("history profile supports json only");
        const history = await searchHistory(baseDir, session.session_id, checkpoint);
        await writeExportFile(target, JSON.stringify(history, null, 2), overwrite, {baseDir, allowExternalPath});
        const itemCount = history.executions.reduce((n, e) => n + ("result_ids" in e ? e.result_ids?.length ?? 0 : 0), 0);
        return {path: target, itemCount, searchCount:history.executions.length, checkpoint:history.checkpoint};
      }
      if (profile === "research_log") {
        const { markdown, itemCount, searchCount } = await renderResearchLogMarkdown(session, cache);
        await writeExportFile(target, markdown, overwrite, { baseDir, allowExternalPath });
        return { path: target, itemCount, searchCount };
      }
      if (profile === "methods") {
        const cacheByKey = new Map<string, CacheEnvelope<unknown> | null>();
        for (const entry of session.entries) {
          if (entry.tool === "jp_lit_search" && !entry.method_snapshot) {
            cacheByKey.set(`${entry.tool}/${entry.cache_key}`, await cache.read<unknown>(entry.tool, entry.cache_key));
          }
        }
        const manifest = buildSearchMethodsManifest(session, cacheByKey, new Date().toISOString());
        const text = format === "markdown" ? renderSearchMethodsMarkdown(manifest) : JSON.stringify(manifest, null, 2);
        await writeExportFile(target, text, overwrite, {baseDir, allowExternalPath});
        return {path: target, itemCount: 0, searchCount: manifest.search_count};
      }
      const unresolvedItems = new Map<string, Array<Record<string, unknown>>>();

      if ((profile === "full_log" && includeUnselected) || profile === "unselected") {
        for (const entry of session.entries) {
          const envelope = await cache.read<unknown>(entry.result_ref.tool, entry.result_ref.cache_key);
          unresolvedItems.set(entry.cache_key, extractUnselectedItems(envelope));
        }
      }

      let itemCount = session.entries.reduce((sum, entry) => {
        const selectedCount = filterSelectedItems(entry, profile).length;
        const shouldCountUnselected =
          format !== "csl-json" && profile === "full_log" && includeUnselected;
        const unselectedCount = shouldCountUnselected || profile === "unselected"
          ? filterUnselectedItems(
              unresolvedItems.get(entry.cache_key) ?? [],
              entry.selected_items
            ).length
          : 0;

        return sum + selectedCount + unselectedCount;
      }, 0);

      if (format === "csl-json") {
        const cslItems = [];

        for (const entry of session.entries) {
          const cachedItems = await readEntryItems(cache, entry);

          for (const selectedItem of filterSelectedItems(entry, profile)) {
            cslItems.push(toCslItem(selectedItem, findCslSourceItem(cachedItems, selectedItem)));
          }

          if (profile === "unselected") {
            for (const unselectedItem of filterUnselectedItems(cachedItems, entry.selected_items)) {
              cslItems.push(toCslItem(toFallbackSelectedItem(unselectedItem), unselectedItem));
            }
          }
        }

        itemCount = cslItems.length;
        await writeExportFile(target, JSON.stringify(cslItems, null, 2), overwrite, {
          baseDir,
          allowExternalPath
        });
      } else if (format === "json") {
        const payload = {
          ...session,
          entries: session.entries.map((entry) => {
            const baseEntry = {
              ...entry,
              selected_items: filterSelectedItems(entry, profile)
            };

            if ((profile === "full_log" && includeUnselected) || profile === "unselected") {
              return {
                ...baseEntry,
                unselected_items: filterUnselectedItems(
                  unresolvedItems.get(entry.cache_key) ?? [],
                  entry.selected_items
                )
              };
            }

            return baseEntry;
          })
        };

        await writeExportFile(target, JSON.stringify(payload, null, 2), overwrite, {
          baseDir,
          allowExternalPath
        });
      } else {
        await writeExportFile(
          target,
          renderMarkdown(session, profile, includeUnselected, unresolvedItems),
          overwrite,
          { baseDir, allowExternalPath }
        );
      }

      return {
        path: target,
        itemCount
      };
    }
  };
}
