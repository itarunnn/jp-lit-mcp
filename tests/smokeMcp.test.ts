import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  assertJstagePagination,
  DEFAULT_LIVE_RETRY_COUNT,
  EXPECTED_TOOL_NAMES,
  LOCAL_PERSISTENCE_SMOKE_DEFAULT_QUERY,
  LOCAL_PERSISTENCE_SMOKE_DEFAULT_SOURCE,
  LIVE_MATRIX_SOURCES,
  OFFLINE_SEARCH_FIXTURE_TITLE,
  getLiveErrorMessage,
  isSkippableLiveError,
  pickPreferredLiveRecord,
  resolveIllustrationFallbackKeyword,
  resolveLiveSmokeExtraTools,
  resolveLiveReportPath,
  resolveLiveRetryCount,
  resolveLocalPersistenceSmokeSearch,
  resolveOcrFallbackKeyword,
  resolveSmokeRunMode,
  resolveLiveSmokeSources,
  resolveLiveSmokeQuery,
  runDeterministicOfflineSmoke,
  withNetworkDenied,
  SUPPORTED_LIVE_EXTRA_TOOLS
} from "../scripts/smoke-mcp.js";
import { createServer } from "../src/server.js";
import { CACHED_TOOL_NAMES } from "../src/lib/persistence/cacheIdentity.js";

const packageJson = JSON.parse(readFileSync("package.json", "utf8")) as {
  version: string;
};

type JsonSchemaBranch = {
  type?: string;
  properties?: Record<string, JsonSchemaBranch>;
  items?: JsonSchemaBranch;
  required?: string[];
  additionalProperties?: boolean;
  anyOf?: JsonSchemaBranch[];
  const?: unknown;
};

function expectEvidenceRefUnion(schema: unknown) {
  const branches = (schema as JsonSchemaBranch | undefined)?.anyOf;
  expect(branches).toHaveLength(2);

  const agentWeb = branches?.find(
    (branch) => branch.properties?.evidence_type?.const === "agent_web"
  );
  const legacy = branches?.find((branch) => branch.properties?.tool);

  expect(legacy).toMatchObject({
    type: "object",
    properties: {
      tool: { type: "string" },
      cache_key: { type: "string" },
      source_id: { type: "string" },
      quote_or_summary: { type: "string" }
    },
    additionalProperties: false
  });
  expect(agentWeb).toMatchObject({
    type: "object",
    properties: {
      evidence_type: { const: "agent_web" },
      stability: { const: "ephemeral" },
      discovery_source: { type: "string" },
      query: { type: "string" },
      url: { type: "string", format: "uri" },
      author: { type: "string" },
      published_at: { type: "string", format: "date-time" },
      checked_at: { type: "string", format: "date-time" },
      linked_urls: { type: "array", minItems: 1 }
    },
    required: expect.arrayContaining([
      "evidence_type",
      "stability",
      "discovery_source",
      "query",
      "url",
      "author",
      "published_at",
      "checked_at",
      "linked_urls"
    ]),
    additionalProperties: false
  });
}

describe("J-STAGE live pagination smoke", () => {
  it("page 1/2 を limit=1 で呼び、異なる先頭 source_id を確認する", async () => {
    const callTool = vi
      .fn()
      .mockResolvedValueOnce({
        structuredContent: { items: [{ source_id: "page-1-id" }] }
      })
      .mockResolvedValueOnce({
        structuredContent: { items: [{ source_id: "page-2-id" }] }
      });

    await expect(
      assertJstagePagination({ callTool }, "癌", "test-session")
    ).resolves.toBeUndefined();

    expect(callTool).toHaveBeenNthCalledWith(1, {
      name: "jp_lit_search",
      arguments: {
        session_id: "test-session",
        query: "癌",
        source: "jstage_articles",
        limit: 1,
        page: 1
      }
    });
    expect(callTool).toHaveBeenNthCalledWith(2, {
      name: "jp_lit_search",
      arguments: {
        session_id: "test-session",
        query: "癌",
        source: "jstage_articles",
        limit: 1,
        page: 2
      }
    });
  });

  it("同一 source_id が page 1/2 に返ったら失敗する", async () => {
    const callTool = vi
      .fn()
      .mockResolvedValue({
        structuredContent: { items: [{ source_id: "same-id" }] }
      });

    await expect(assertJstagePagination({ callTool }, "癌", "test-session")).rejects.toThrow(
      /same-id/
    );
  });

  it("先頭 source_id が欠けていたら失敗する", async () => {
    const callTool = vi
      .fn()
      .mockResolvedValueOnce({ structuredContent: { items: [] } })
      .mockResolvedValueOnce({
        structuredContent: { items: [{ source_id: "page-2-id" }] }
      });

    await expect(assertJstagePagination({ callTool }, "癌", "test-session")).rejects.toThrow(
      /page 1.*source_id/i
    );
  });
});

describe("deterministic offline smoke", () => {
  it("uses a seeded search fixture through annotation, session trace, and export", async () => {
    await expect(runDeterministicOfflineSmoke()).resolves.toMatchObject({
      status: "passed",
      local: {
        title: OFFLINE_SEARCH_FIXTURE_TITLE,
        cacheHit: true,
        pidRecordCacheHit: true,
        annotatedCount: 1,
        tracedSessionFound: true,
        exportContainsSelection: true,
        startedNewSession: true,
        archivedSessionExported: true,
        methodsExported: true,
        batchRecordCount: 2
      }
    });
  });

  it("fails and restores fetch even if an adapter swallows the network error", async () => {
    const originalFetch = globalThis.fetch;

    await expect(
      withNetworkDenied(async () => {
        try {
          await fetch("https://example.invalid/offline-smoke");
        } catch {
          // Simulate an adapter swallowing the fetch failure.
        }
        return "continued";
      })
    ).rejects.toThrow(/offline smoke blocked network access.*example\.invalid/i);

    expect(globalThis.fetch).toBe(originalFetch);
  });
});

describe("smoke-mcp tool manifest", () => {
  it("publishes the package version in MCP serverInfo", async () => {
    const server = createServer();
    const client = new Client({
      name: "jp-lit-version-test-client",
      version: "1.0.0"
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      expect(client.getServerVersion()).toEqual({
        name: "jp-lit-mcp",
        version: packageJson.version
      });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("tracks all runtime tools exposed by the server", () => {
    expect(EXPECTED_TOOL_NAMES).toEqual([
      "jp_lit_annotate_session",
      "jp_lit_delete_cache",
      "jp_lit_enrich_record",
      "jp_lit_export_session",
      "jp_lit_export_view",
      "jp_lit_find_authority_terms_by_classification",
      "jp_lit_find_sessions",
      "jp_lit_get_fulltext",
      "jp_lit_get_record",
      "jp_lit_get_records",
      "jp_lit_get_text_coordinates",
      "jp_lit_list_cache",
      "jp_lit_list_sessions",
      "jp_lit_prune_cache",
      "jp_lit_record_method",
      "jp_lit_record_ndl_browser_search",
      "jp_lit_refine_results",
      "jp_lit_resolve_authority",
      "jp_lit_review_methods",
      "jp_lit_search",
      "jp_lit_search_cache_index",
      "jp_lit_search_fulltext",
      "jp_lit_search_guides_cases",
      "jp_lit_search_guides_manuals",
      "jp_lit_search_illustrations",
      "jp_lit_search_kaken_projects",
      "jp_lit_search_kokusho_fulltext",
      "jp_lit_search_kokusho_image_tags",
      "jp_lit_search_pages",
      "jp_lit_search_warp",
      "jp_lit_start_session",
      "jp_lit_suggest_classification_codes",
      "jp_lit_update_session_trace"
    ]);
  });

  it("publishes the browser observation recorder with a strict local-write manifest", async () => {
    const server = createServer();
    const client = new Client({
      name: "jp-lit-browser-observation-manifest-test-client",
      version: "0.1.0"
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const { tools } = await client.listTools();
      const tool = tools.find(
        (entry) => entry.name === "jp_lit_record_ndl_browser_search"
      );
      const inputSchema = tool?.inputSchema as JsonSchemaBranch | undefined;
      const outputSchema = tool?.outputSchema as JsonSchemaBranch | undefined;
      const itemSchema = inputSchema?.properties?.items?.items;

      expect(tool).toBeDefined();
      expect(tool?.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      });
      expect(inputSchema?.required).toEqual(expect.arrayContaining([
        "session_id",
        "query",
        "checked_at",
        "login_state",
        "page",
        "reported_total",
        "total_relation",
        "filters",
        "items"
      ]));
      expect(inputSchema?.additionalProperties).toBe(false);
      expect(inputSchema?.properties?.filters?.additionalProperties).toBe(false);
      expect(itemSchema?.additionalProperties).toBe(false);
      expect(itemSchema?.properties?.snippets?.items?.additionalProperties).toBe(false);
      expect(outputSchema?.required).toEqual(expect.arrayContaining([
        "query",
        "source",
        "page",
        "limit",
        "total",
        "items",
        "observation"
      ]));
      expect(outputSchema?.additionalProperties).toBe(false);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("publishes enrichment tool as a cached record verifier, not a search source", async () => {
    const server = createServer();
    const client = new Client({
      name: "jp-lit-enrich-record-schema-test-client",
      version: "0.1.0"
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      const { tools } = await client.listTools();
      const enrichTool = tools.find((tool) => tool.name === "jp_lit_enrich_record");
      const properties = enrichTool?.inputSchema.properties ?? {};

      expect(enrichTool?.description).toMatch(/read-only|Crossref|OpenAlex|文献検索 source ではなく/);
      expect(properties).toMatchObject({
        doi: { type: "string" },
        title: { type: "string" },
        authors: { type: "array" },
        issued_year: { type: "string" },
        providers: { type: "array" },
        force_refresh: { type: "boolean" }
      });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("publishes kokusho extended search tools", async () => {
    const server = createServer();
    const client = new Client({
      name: "jp-lit-kokusho-tools-test-client",
      version: "0.1.0"
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      const { tools } = await client.listTools();
      const fulltextTool = tools.find((tool) => tool.name === "jp_lit_search_kokusho_fulltext");
      const imageTagsTool = tools.find((tool) => tool.name === "jp_lit_search_kokusho_image_tags");

      expect(fulltextTool?.inputSchema.properties).toMatchObject({
        keyword: { type: "string" },
        limit: { type: "integer" },
        page: { type: "integer" },
        force_refresh: { type: "boolean" }
      });
      expect(imageTagsTool?.inputSchema.properties).toMatchObject({
        keyword: { type: "string" },
        limit: { type: "integer" },
        page: { type: "integer" },
        force_refresh: { type: "boolean" }
      });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("publishes force_refresh on cached lookup tools", async () => {
    const server = createServer();
    const client = new Client({
      name: "jp-lit-cache-schema-test-client",
      version: "0.1.0"
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    const cachedToolNames = [
      "jp_lit_get_record",
      "jp_lit_get_records",
      "jp_lit_get_fulltext",
      "jp_lit_get_text_coordinates",
      "jp_lit_search_pages",
      "jp_lit_search_warp",
      "jp_lit_search_fulltext",
      "jp_lit_search_illustrations",
      "jp_lit_search_guides_manuals",
      "jp_lit_search_guides_cases",
      "jp_lit_enrich_record",
      "jp_lit_resolve_authority",
      "jp_lit_find_authority_terms_by_classification",
      "jp_lit_suggest_classification_codes",
      "jp_lit_search_kaken_projects"
    ];

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      const { tools } = await client.listTools();
      for (const toolName of cachedToolNames) {
        const tool = tools.find((candidate) => candidate.name === toolName);
        expect(tool?.inputSchema.properties, toolName).toMatchObject({
          force_refresh: { type: "boolean" }
        });
      }
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("publishes batch record detail schema without a separate cache namespace", async () => {
    const server = createServer();
    const client = new Client({
      name: "jp-lit-get-records-schema-test-client",
      version: "0.1.0"
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const { tools } = await client.listTools();
      const tool = tools.find((candidate) => candidate.name === "jp_lit_get_records");

      expect(tool?.inputSchema.properties).toMatchObject({
        source: { type: "string" },
        source_ids: { type: "array", maxItems: 10, minItems: 1 },
        pids: { type: "array", maxItems: 10, minItems: 1 },
        force_refresh: { type: "boolean" }
      });
      const outputSchema = tool?.outputSchema as
        | {
            required?: string[];
            properties?: {
              items?: {
                items?: {
                  anyOf?: Array<{
                    properties?: {
                      status?: { const?: string };
                      record?: { required?: string[] };
                    };
                    required?: string[];
                  }>;
                };
              };
            };
          }
        | undefined;
      expect(outputSchema?.required).toEqual([
        "source",
        "requested_count",
        "unique_count",
        "success_count",
        "error_count",
        "items"
      ]);
      const itemBranches = outputSchema?.properties?.items?.items?.anyOf;
      expect(itemBranches?.map((branch) => branch.properties?.status?.const)).toEqual([
        "ok",
        "error"
      ]);
      const successBranch = itemBranches?.find(
        (branch) => branch.properties?.status?.const === "ok"
      );
      const errorBranch = itemBranches?.find(
        (branch) => branch.properties?.status?.const === "error"
      );
      expect(successBranch?.required).toEqual(
        expect.arrayContaining(["source_id", "status", "record"])
      );
      expect(successBranch?.properties?.record?.required).toContain("cache");
      expect(errorBranch?.required).toEqual(
        expect.arrayContaining(["source_id", "status", "error"])
      );
      expect(CACHED_TOOL_NAMES).not.toContain("jp_lit_get_records");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("publishes NDL PID inputs for single and batch record detail", async () => {
    const server = createServer();
    const client = new Client({
      name: "jp-lit-ndl-pid-schema-test-client",
      version: "0.1.0"
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const { tools } = await client.listTools();
      const recordTool = tools.find((tool) => tool.name === "jp_lit_get_record");
      const recordsTool = tools.find((tool) => tool.name === "jp_lit_get_records");

      expect(recordTool?.inputSchema.properties).toHaveProperty("pid");
      expect(recordsTool?.inputSchema.properties).toHaveProperty("pids");
      expect(recordTool?.description).toMatch(/source_id.*pid|pid.*source_id/i);
      expect(recordsTool?.description).toMatch(/source_ids.*pids|pids.*source_ids/i);
      expect(recordsTool?.description).toMatch(/1.?10/);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("publishes inline evidence_refs schemas for annotate trace", async () => {
    const server = createServer();
    const client = new Client({
      name: "jp-lit-schema-test-client",
      version: "0.1.0"
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      const { tools } = await client.listTools();
      const annotateTool = tools.find((tool) => tool.name === "jp_lit_annotate_session");
      const traceProperties = annotateTool?.inputSchema.properties?.trace as
        | {
            properties?: {
              decisions?: {
                items?: {
                  properties?: {
                    evidence_refs?: { items?: unknown };
                  };
                };
              };
              evidence_scope?: {
                items?: {
                  properties?: {
                    evidence_refs?: { items?: unknown };
                  };
                };
              };
            };
          }
        | undefined;

      const decisionEvidenceRefItems =
        traceProperties?.properties?.decisions?.items?.properties?.evidence_refs?.items;
      const scopeEvidenceRefItems =
        traceProperties?.properties?.evidence_scope?.items?.properties?.evidence_refs?.items;

      expectEvidenceRefUnion(decisionEvidenceRefItems);
      expectEvidenceRefUnion(scopeEvidenceRefItems);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("publishes agent scope and session-level evidence refs in trace schemas", async () => {
    const server = createServer();
    const client = new Client({
      name: "jp-lit-session-trace-schema-test-client",
      version: "0.1.0"
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      const { tools } = await client.listTools();
      const annotateTool = tools.find((tool) => tool.name === "jp_lit_annotate_session");
      const annotateTraceProperties = annotateTool?.inputSchema.properties?.trace as
        | {
            properties?: {
              agent_label?: unknown;
              task_scope?: unknown;
            };
          }
        | undefined;

      expect(annotateTraceProperties?.properties).toMatchObject({
        agent_label: { type: "string" },
        task_scope: { type: "string" }
      });

      const updateTool = tools.find((tool) => tool.name === "jp_lit_update_session_trace");
      const updateProperties = updateTool?.inputSchema.properties as
        | {
            open_questions?: {
              items?: {
                properties?: {
                  evidence_refs?: { items?: unknown };
                };
              };
            };
            next_actions?: {
              items?: {
                properties?: {
                  evidence_refs?: { items?: unknown };
                };
              };
            };
          }
        | undefined;

      const openQuestionEvidenceRefs =
        updateProperties?.open_questions?.items?.properties?.evidence_refs?.items;
      const nextActionEvidenceRefs =
        updateProperties?.next_actions?.items?.properties?.evidence_refs?.items;

      for (const evidenceRefItems of [
        openQuestionEvidenceRefs,
        nextActionEvidenceRefs
      ]) {
        expectEvidenceRefUnion(evidenceRefItems);
      }
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("publishes specialist explicit sources in search and record detail schemas", async () => {
    const server = createServer();
    const client = new Client({
      name: "jp-lit-source-schema-test-client",
      version: "0.1.0"
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      const { tools } = await client.listTools();
      const searchTool = tools.find((tool) => tool.name === "jp_lit_search");
      const recordTool = tools.find((tool) => tool.name === "jp_lit_get_record");
      const recordsTool = tools.find((tool) => tool.name === "jp_lit_get_records");
      const searchSourceEnum = (searchTool?.inputSchema.properties?.source as { enum?: string[] } | undefined)
        ?.enum;
      const recordSourceEnum = (recordTool?.inputSchema.properties?.source as { enum?: string[] } | undefined)
        ?.enum;
      const recordsSourceEnum = (recordsTool?.inputSchema.properties?.source as { enum?: string[] } | undefined)
        ?.enum;

      expect(searchSourceEnum).toEqual(
        expect.arrayContaining([
          "cinii_dissertations",
          "nijl_articles",
          "kokusho",
          "ninjal_bibliography"
        ])
      );
      expect(recordSourceEnum).toEqual(
        expect.arrayContaining([
          "cinii_dissertations",
          "nijl_articles",
          "kokusho",
          "ninjal_bibliography"
        ])
      );
      expect(recordsSourceEnum).toEqual(recordSourceEnum);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("uses source-specific default queries for sparse providers", () => {
    expect(resolveLiveSmokeQuery("jstage_articles", undefined)).toBe("癌");
    expect(resolveLiveSmokeQuery("ndl_catalog", undefined)).toBe("菊池寛");
    expect(resolveLiveSmokeQuery("kokkai_minutes", undefined)).toBe("賭博");
    expect(resolveLiveSmokeQuery("teikoku_minutes", undefined)).toBe("賭博");
    expect(resolveLiveSmokeQuery("national_archives", undefined)).toBe("太政官");
    expect(resolveLiveSmokeQuery("jacar", undefined)).toBe("台湾総督府");
    expect(resolveLiveSmokeQuery("cinii_dissertations", undefined)).toBe("源氏物語");
    expect(resolveLiveSmokeQuery("nijl_articles", undefined)).toBe("源氏物語");
    expect(resolveLiveSmokeQuery("kokusho", undefined)).toBe("伊勢物語");
    expect(resolveLiveSmokeQuery("ninjal_bibliography", undefined)).toBe("日本語教育");
    expect(resolveLiveSmokeQuery("jstage_articles", "材料")).toBe("材料");
  });

  it("uses a lightweight default source for local persistence smoke", () => {
    expect(LOCAL_PERSISTENCE_SMOKE_DEFAULT_SOURCE).toBe("cinii_books");
    expect(LOCAL_PERSISTENCE_SMOKE_DEFAULT_QUERY).toBe("夏目漱石");
    expect(resolveLocalPersistenceSmokeSearch({})).toEqual({
      source: "cinii_books",
      query: "夏目漱石"
    });
    expect(
      resolveLocalPersistenceSmokeSearch({
        SMOKE_LOCAL_SOURCE: "japan_search",
        SMOKE_LOCAL_QUERY: "菊池寛"
      })
    ).toEqual({
      source: "japan_search",
      query: "菊池寛"
    });
  });

  it("prefers ndl_digital records with next_digital_library.available=true", () => {
    const selected = pickPreferredLiveRecord("ndl_digital", [
      {
        source_id: "first",
        source_metadata: {
          next_digital_library: { available: false }
        }
      },
      {
        source_id: "second",
        source_metadata: {
          next_digital_library: { available: true }
        }
      }
    ]);

    expect(selected?.source_id).toBe("second");
  });

  it("live batch前に全candidateがexplicit sourceとbatch sourceへ一致することを要求する", async () => {
    const smokeModule = await import("../scripts/smoke-mcp.js");
    const assertLiveBatchCandidateSources = (
      smokeModule as typeof smokeModule & {
        assertLiveBatchCandidateSources?: (
          explicitSource: string,
          batchSource: string,
          candidates: Array<{ source?: string }>
        ) => void;
      }
    ).assertLiveBatchCandidateSources;

    expect(() =>
      assertLiveBatchCandidateSources?.("ndl_digital", "ndl_digital", [
        { source: "ndl_digital" },
        { source: "ndl_digital" }
      ])
    ).not.toThrow();
    expect(() =>
      assertLiveBatchCandidateSources?.("ndl_digital", "ndl_catalog", [
        { source: "ndl_catalog" }
      ])
    ).toThrow("Live smoke search returned mixed sources.");
    expect(() =>
      assertLiveBatchCandidateSources?.("ndl_digital", "ndl_digital", [
        { source: "ndl_digital" },
        { source: "ndl_catalog" }
      ])
    ).toThrow("Live smoke search returned mixed sources.");
  });

  it("live batch成功recordがbatch sourceへ一致することを要求する", async () => {
    const smokeModule = await import("../scripts/smoke-mcp.js");
    const assertLiveBatchRecordSources = (
      smokeModule as typeof smokeModule & {
        assertLiveBatchRecordSources?: (
          batchSource: string,
          records: Array<{ source?: string }>
        ) => void;
      }
    ).assertLiveBatchRecordSources;

    expect(() =>
      assertLiveBatchRecordSources?.("ndl_digital", [
        { source: "ndl_digital" },
        { source: "ndl_digital" }
      ])
    ).not.toThrow();
    expect(() =>
      assertLiveBatchRecordSources?.("ndl_digital", [
        { source: "ndl_digital" },
        { source: "ndl_catalog" }
      ])
    ).toThrow("Live smoke batch returned a record from another source.");
  });

  it("uses a stable OCR fallback keyword for ndl_digital", () => {
    expect(resolveOcrFallbackKeyword("ndl_digital", undefined)).toBe("大政奉還");
    expect(resolveOcrFallbackKeyword("ndl_digital", "文明開化")).toBe("文明開化");
  });

  it("uses a stable illustration fallback keyword for ndl_digital", () => {
    expect(resolveIllustrationFallbackKeyword("ndl_digital", undefined)).toBe("富士山");
    expect(resolveIllustrationFallbackKeyword("ndl_digital", "鳥居")).toBe("鳥居");
  });

  it("treats jdcat 503 as skippable live smoke failure", () => {
    expect(
      getLiveErrorMessage({
        isError: true,
        content: [{ type: "text", text: "Upstream request failed: 503 Service Temporarily Unavailable" }]
      })
    ).toBe("Upstream request failed: 503 Service Temporarily Unavailable");
    expect(
      isSkippableLiveError("jdcat", {
        isError: true,
        content: [{ type: "text", text: "Upstream request failed: 503 Service Temporarily Unavailable" }]
      })
    ).toBe(true);
    expect(
      isSkippableLiveError("kokkai_minutes", {
        isError: true,
        content: [{ type: "text", text: "Upstream request failed: 503 Service Temporarily Unavailable" }]
      })
    ).toBe(false);
  });

  it("treats explicit HTML and specialist source upstream blocks as skippable live smoke failures", () => {
    for (const source of [
      "national_archives",
      "jacar",
      "nijl_articles",
      "kokusho",
      "ninjal_bibliography"
    ]) {
      expect(
        isSkippableLiveError(source, {
          isError: true,
          content: [{ type: "text", text: "Upstream request failed: 429 Too Many Requests" }]
        })
      ).toBe(true);
      expect(
        isSkippableLiveError(source, {
          isError: true,
          content: [{ type: "text", text: "Upstream maintenance window" }]
        })
      ).toBe(true);
    }
  });

  it("exposes stable default live smoke matrix sources", () => {
    expect(LIVE_MATRIX_SOURCES).toEqual([
      "ndl_catalog",
      "ndl_digital",
      "cinii_books",
      "nihu_bridge",
      "jstage_articles",
      "kokkai_minutes",
      "teikoku_minutes",
      "irdb",
      "jdcat"
    ]);
    expect(LIVE_MATRIX_SOURCES).not.toContain("nijl_articles");
    expect(LIVE_MATRIX_SOURCES).not.toContain("kokusho");
    expect(LIVE_MATRIX_SOURCES).not.toContain("ninjal_bibliography");
    expect(LIVE_MATRIX_SOURCES).not.toContain("cinii_dissertations");
  });

  it("resolves live smoke sources from override or default matrix", () => {
    expect(resolveLiveSmokeSources(undefined)).toEqual(LIVE_MATRIX_SOURCES);
    expect(resolveLiveSmokeSources("ndl_catalog,jdcat")).toEqual([
      "ndl_catalog",
      "jdcat"
    ]);
    expect(
      resolveLiveSmokeSources("nijl_articles,kokusho,ninjal_bibliography")
    ).toEqual(["nijl_articles", "kokusho", "ninjal_bibliography"]);
  });

  it("resolves extra live smoke tools from override", () => {
    expect(SUPPORTED_LIVE_EXTRA_TOOLS).toContain("jp_lit_search_kaken_projects");
    expect(resolveLiveSmokeExtraTools(undefined)).toEqual([]);
    expect(
      resolveLiveSmokeExtraTools(
        "jp_lit_search_kaken_projects,jp_lit_search_kokusho_fulltext,jp_lit_search_kokusho_image_tags"
      )
    ).toEqual([
      "jp_lit_search_kaken_projects",
      "jp_lit_search_kokusho_fulltext",
      "jp_lit_search_kokusho_image_tags"
    ]);
  });

  it("runs matrix mode when SMOKE_LIVE_SOURCES is provided", () => {
    expect(resolveSmokeRunMode({ SMOKE_LIVE_MATRIX: "1" })).toBe("matrix");
    expect(
      resolveSmokeRunMode({
        SMOKE_LIVE: "1",
        SMOKE_LIVE_SOURCES: "nijl_articles,kokusho,ninjal_bibliography"
      })
    ).toBe("matrix");
    expect(resolveSmokeRunMode({ SMOKE_LIVE: "1" })).toBe("single");
    expect(resolveSmokeRunMode({})).toBe("single");
  });

  it("uses stable defaults for live retry count", () => {
    expect(DEFAULT_LIVE_RETRY_COUNT).toBe(2);
    expect(resolveLiveRetryCount(undefined)).toBe(2);
    expect(resolveLiveRetryCount("3")).toBe(3);
  });

  it("writes matrix report to exports by default", () => {
    const baseDir = path.resolve("test-workspace");
    expect(resolveLiveReportPath(baseDir, undefined)).toBe(
      path.resolve(baseDir, "exports", "live-smoke-report.json")
    );
    expect(
      resolveLiveReportPath(baseDir, path.resolve("custom-report.json"))
    ).toBe(path.resolve("custom-report.json"));
  });
});
