import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { InvalidRequestError } from "../src/lib/errors.js";
import {
  UnsupportedPayloadError,
  UpstreamHttpError,
  UpstreamTimeoutError
} from "../src/lib/http.js";
import { createFileCache } from "../src/lib/persistence/fileCache.js";
import { createSessionStore } from "../src/lib/persistence/sessionStore.js";
import { searchInputSchema as explicitSearchInputSchema } from "../src/lib/schemas.js";
import { createSearchService } from "../src/services/searchService.js";
import { createServer, resolveAdapterOptionsFromEnv } from "../src/server.js";
import { createJpLitSearchTool as createExplicitJpLitSearchTool } from "../src/tools/jpLitSearch.js";
import type { SearchItem } from "../src/lib/types.js";
import type { SourceAdapter } from "../src/sources/types.js";
import {
  bindSchemaForLegacyTest,
  bindToolToCurrentSession
} from "./helpers/explicitSession.js";

const tempDirs: string[] = [];
const searchInputSchema = bindSchemaForLegacyTest(explicitSearchInputSchema);

function createJpLitSearchTool(
  ...args: Parameters<typeof createExplicitJpLitSearchTool>
) {
  const [service, cache, suppliedSessions, options] = args;
  const sessions = suppliedSessions ?? createSessionStore();
  return bindToolToCurrentSession(
    createExplicitJpLitSearchTool(service, cache, sessions, options),
    sessions
  );
}

const CROSS_SOURCE_NAMES = [
  "ndl_catalog",
  "ndl_digital",
  "ndl_articles",
  "ndl_articles_online",
  "cinii_articles",
  "jstage_articles",
  "cinii_books",
  "nihu_bridge"
] as const;

async function createTempDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "jp-lit-search-tool-"));
  tempDirs.push(dir);
  return dir;
}

function createSearchItem(
  source: SearchItem["source"],
  sourceId: string,
  title: string
): SearchItem {
  return {
    source,
    source_id: sourceId,
    title,
    subtitle: null,
    authors: [],
    publisher: null,
    issued_at: "1905",
    issued_at_label: "1905",
    issued_at_precision: "year",
    summary: null,
    url: null,
    availability: {
      online: source === "ndl_digital",
      digital_collection: true
    },
    journal_title: null,
    duplicate_key: null,
    duplicate_count: 1,
    related_records: []
  };
}

const CINII_SERVER_SEARCH_RESPONSE = {
  "@id": "https://cir.nii.ac.jp/opensearch/articles?q=server+wiring",
  "@type": "channel",
  "opensearch:totalResults": 1,
  items: [
    {
      "@id": "https://cir.nii.ac.jp/crid/1573387450265380480",
      title: "server wiring result",
      link: { "@id": "https://cir.nii.ac.jp/crid/1573387450265380480" },
      "dc:creator": ["テスト著者"],
      "dc:type": "Article",
      "prism:publicationDate": "2026"
    }
  ]
};

async function callCiniiSearchThroughServer(env: {
  CINII_RESEARCH_APP_ID?: string;
}) {
  const baseDir = await createTempDir();
  const originalCwd = process.cwd();
  process.chdir(baseDir);

  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(CINII_SERVER_SEARCH_RESPONSE), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" }
    })
  );
  vi.stubGlobal("fetch", fetchMock);

  const server = createServer({
    CINII_RESEARCH_BASE_URL:
      "https://cinii.example.test/opensearch/articles",
    ...env
  });
  const client = new Client({
    name: "jp-lit-cinii-appid-test-client",
    version: "1.0.0"
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const started = await client.callTool({
      name: "jp_lit_start_session",
      arguments: { research_goal: "server wiring test" }
    });
    const sessionId = (
      started.structuredContent as { session_id: string }
    ).session_id;

    const result = await client.callTool({
      name: "jp_lit_search",
      arguments: {
        session_id: sessionId,
        query: "server wiring",
        source: "cinii_articles",
        force_refresh: true
      }
    });

    return { result, fetchMock };
  } finally {
    await client.close();
    await server.close();
    vi.unstubAllGlobals();
    process.chdir(originalCwd);
    await rm(baseDir, { recursive: true, force: true });
  }
}

describe("createSearchService", () => {
  it("search 入力スキーマで source 省略時に既定値を補完する", () => {
    const parsed = searchInputSchema.parse({ query: "夏目漱石" });

    expect(parsed).toEqual({
      query: "夏目漱石",
      page: 1,
      force_refresh: false
    });
  });

  it("search 入力スキーマで不正な source / limit / page を拒否する", () => {
    const parsed = searchInputSchema.safeParse({
      query: "夏目漱石",
      source: "unknown_source",
      limit: 0,
      page: 0
    });

    expect(parsed.success).toBe(false);
  });

  it("search 入力スキーマで cinii_articles / cinii_dissertations / cinii_books source を受け付ける", () => {
    const articles = searchInputSchema.parse({
      query: "夏目漱石",
      source: "cinii_articles"
    });
    const dissertations = searchInputSchema.parse({
      query: "源氏物語",
      source: "cinii_dissertations"
    });
    const books = searchInputSchema.parse({
      query: "夏目漱石",
      source: "cinii_books"
    });

    expect(articles.source).toBe("cinii_articles");
    expect(dissertations.source).toBe("cinii_dissertations");
    expect(books.source).toBe("cinii_books");
  });

  it("search 入力スキーマで source=cinii_books + filters.cinii.category を受け付ける", () => {
    const parsed = searchInputSchema.parse({
      query: "日本文学",
      source: "cinii_books",
      filters: {
        cinii: {
          category: "910.26 910.268 KG311"
        }
      }
    });

    expect(parsed.filters?.cinii).toEqual({
      category: "910.26 910.268 KG311"
    });
  });

  it("search 入力スキーマで cinii_books 以外の source + filters.cinii を reject する", () => {
    const result = searchInputSchema.safeParse({
      query: "日本文学",
      source: "cinii_articles",
      filters: {
        cinii: {
          category: "910.26"
        }
      }
    });

    expect(result.success).toBe(false);
  });

  it("search 入力スキーマで irdb source を受け付ける", () => {
    const parsed = searchInputSchema.parse({
      query: "夏目漱石",
      source: "irdb"
    });

    expect(parsed.source).toBe("irdb");
  });

  it("search 入力スキーマで jdcat source を受け付ける", () => {
    const parsed = searchInputSchema.parse({
      query: "全国就業実態パネル調査",
      source: "jdcat"
    });

    expect(parsed.source).toBe("jdcat");
  });

  it("search 入力スキーマで sort_by / sort_order を受け付ける", () => {
    const parsed = searchInputSchema.parse({
      query: "夏目漱石",
      source: "ndl_catalog",
      sort_by: "title",
      sort_order: "desc"
    });

    expect(parsed.sort_by).toBe("title");
    expect(parsed.sort_order).toBe("desc");
  });

  it("search 入力スキーマで issued_from / issued_to を受け付ける", () => {
    const parsed = searchInputSchema.parse({
      query: "夏目漱石",
      source: "ndl_catalog",
      issued_from: "1900",
      issued_to: "1945"
    });

    expect(parsed.issued_from).toBe("1900");
    expect(parsed.issued_to).toBe("1945");
  });

  it("search 入力スキーマで NDL 系 source + filters.ndl を受け付ける", () => {
    const parsed = searchInputSchema.parse({
      query: "書店",
      source: "ndl_catalog",
      filters: {
        ndl: {
          subject: "書籍商",
          ndc: "024.1",
          ndlc: "UE111"
        }
      }
    });

    expect(parsed.filters?.ndl).toEqual({
      subject: "書籍商",
      ndc: "024.1",
      ndlc: "UE111"
    });
  });

  it("search 入力スキーマで jstage_articles source を受け付ける", () => {
    const parsed = searchInputSchema.parse({
      query: "夏目漱石",
      source: "jstage_articles"
    });

    expect(parsed.source).toBe("jstage_articles");
  });

  it("search 入力スキーマで japan_search source を受け付ける", () => {
    const parsed = searchInputSchema.parse({
      query: "夏目漱石",
      source: "japan_search"
    });

    expect(parsed.source).toBe("japan_search");
  });

  it("search 入力スキーマで ndl_catalog / ndl_articles / ndl_articles_online / ndl_reference_books source を受け付ける", () => {
    const catalog = searchInputSchema.parse({
      query: "夏目漱石",
      source: "ndl_catalog"
    });
    const articles = searchInputSchema.parse({
      query: "夏目漱石",
      source: "ndl_articles"
    });
    const articlesOnline = searchInputSchema.parse({
      query: "夏目漱石",
      source: "ndl_articles_online"
    });
    const referenceBooks = searchInputSchema.parse({
      query: "哲学",
      source: "ndl_reference_books"
    });

    expect(catalog.source).toBe("ndl_catalog");
    expect(articles.source).toBe("ndl_articles");
    expect(articlesOnline.source).toBe("ndl_articles_online");
    expect(referenceBooks.source).toBe("ndl_reference_books");
  });

  it("source=ndl_reference_booksではfilters.ndl未対応を明示する", () => {
    const result = searchInputSchema.safeParse({
      query: "哲学",
      source: "ndl_reference_books",
      filters: { ndl: { ndc: "103" } }
    });

    expect(result.success).toBe(false);
    if (result.success) {
      throw new Error("filters.ndl must be rejected for ndl_reference_books");
    }
    expect(result.error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ["filters", "ndl"],
          message: "filters.ndl は source=ndl_reference_books では未対応です"
        })
      ])
    );
  });

  it("source 指定ありで単一 source 検索を返す", async () => {
    const ndlSearchAdapter: SourceAdapter = {
      source: "ndl_search",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_search", "1", "吾輩は猫である")]
      }),
      getRecord: async () => null
    };
    const ndlDigitalAdapter: SourceAdapter = {
      source: "ndl_digital",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_digital", "2", "坊っちゃん")]
      }),
      getRecord: async () => null
    };
    const service = createSearchService([ndlSearchAdapter, ndlDigitalAdapter]);

    const result = await service.search({
      query: "夏目漱石",
      source: "ndl_search",
      limit: 10,
      page: 1
    });

    expect(result).toMatchObject({
      total: 1,
      items: [createSearchItem("ndl_search", "1", "吾輩は猫である")]
    });
  });

  it("tool handler が schema を通して検索結果を structuredContent で返す", async () => {
    const baseDir = await createTempDir();
    const ndlSearchAdapter: SourceAdapter = {
      source: "ndl_search",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_search", "1", "吾輩は猫である")],
        facets: {
          providers: { R100000002: 1 },
          ndc: { "9": 1 },
          issued_years: { "1905": 1 }
        }
      }),
      getRecord: async () => null
    };
    const service = createSearchService([ndlSearchAdapter]);
    const tool = createJpLitSearchTool(
      service,
      createFileCache(baseDir),
      createSessionStore(baseDir)
    );

    const result = await tool({
      query: "夏目漱石",
      source: "ndl_search",
      sort_by: "title",
      sort_order: "asc"
    });

    expect(result.structuredContent).toMatchObject({
      query: "夏目漱石",
      source: "ndl_search",
      page: 1,
      limit: 50,
      total: 1,
      items: [createSearchItem("ndl_search", "1", "吾輩は猫である")],
      facets: {
        providers: { R100000002: 1 },
        ndc: { "9": 1 },
        issued_years: { "1905": 1 }
      },
      interpretation: {
        matching_mode: "unknown",
        matching_basis: "unknown",
        breadth: "narrow"
      },
      cache: {
        hit: false,
        cache_key: expect.any(String),
        saved_at: expect.any(String),
        refresh_hint: null
      }
    });
    expect(result.content).toEqual([
      {
        type: "text",
        text: JSON.stringify(result.structuredContent, null, 2)
      }
    ]);

    await rm(baseDir, { recursive: true, force: true });
  });

  it("tool handler は issued_from / issued_to を searchService に渡す", async () => {
    const baseDir = await createTempDir();
    const search = vi.fn().mockResolvedValue({
      total: 0,
      items: []
    });
    const service = { search } as unknown as SearchService;
    const tool = createJpLitSearchTool(
      service,
      createFileCache(baseDir),
      createSessionStore(baseDir)
    );

    await tool({
      query: "夏目漱石",
      source: "ndl_catalog",
      issued_from: "1900",
      issued_to: "1945"
    });

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        issued_from: "1900",
        issued_to: "1945"
      })
    );

    await rm(baseDir, { recursive: true, force: true });
  });

  it("tool handler は filters.ndl を searchService に渡す", async () => {
    const baseDir = await createTempDir();
    const search = vi.fn().mockResolvedValue({
      total: 0,
      items: []
    });
    const service = { search } as unknown as SearchService;
    const tool = createJpLitSearchTool(
      service,
      createFileCache(baseDir),
      createSessionStore(baseDir)
    );

    await tool({
      query: "書店",
      source: "ndl_catalog",
      filters: {
        ndl: {
          subject: "書籍商",
          ndc: "024.1"
        }
      }
    });

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: {
          ndl: {
            subject: "書籍商",
            ndc: "024.1"
          }
        }
      })
    );

    await rm(baseDir, { recursive: true, force: true });
  });

  it("tool handler は filters.cinii を searchService に渡す", async () => {
    const baseDir = await createTempDir();
    const search = vi.fn().mockResolvedValue({
      total: 0,
      items: []
    });
    const service = { search } as unknown as SearchService;
    const tool = createJpLitSearchTool(
      service,
      createFileCache(baseDir),
      createSessionStore(baseDir)
    );

    await tool({
      query: "日本文学",
      source: "cinii_books",
      filters: {
        cinii: {
          category: "910.26"
        }
      }
    });

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: {
          cinii: {
            category: "910.26"
          }
        }
      })
    );

    await rm(baseDir, { recursive: true, force: true });
  });

  it("tool handler は source 未指定でも query/source/page/limit を返す", async () => {
    const ndlSearchAdapter: SourceAdapter = {
      source: "ndl_catalog",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_catalog", "1", "吾輩は猫である")]
      }),
      getRecord: async () => null
    };
    const service = createSearchService([ndlSearchAdapter]);
    const baseDir = await createTempDir();
    const tool = createJpLitSearchTool(service, createFileCache(baseDir), createSessionStore(baseDir));

    const result = await tool({ query: "夏目漱石" });

    expect(result.structuredContent).toMatchObject({
      query: "夏目漱石",
      source: null,
      page: 1,
      limit: 48,
      total: 1
    });
  });

  it("同一入力の再実行時は cache.hit=true を返す", async () => {
    const baseDir = await createTempDir();
    const ndlSearchAdapter: SourceAdapter = {
      source: "ndl_search",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_search", "1", "吾輩は猫である")]
      }),
      getRecord: async () => null
    };
    const service = createSearchService([ndlSearchAdapter]);
    const tool = createJpLitSearchTool(
      service,
      createFileCache(baseDir),
      createSessionStore(baseDir)
    );

    const first = await tool({ query: "夏目漱石", source: "ndl_search" });
    const second = await tool({ query: "夏目漱石", source: "ndl_search" });

    expect(first.structuredContent.cache?.hit).toBe(false);
    expect(second.structuredContent.cache?.hit).toBe(true);
    expect(second.structuredContent.cache?.refresh_hint).toContain("キャッシュ結果");
  });

  it("force_refresh=true のときはキャッシュがあっても再検索する", async () => {
    const baseDir = await createTempDir();
    const search = vi
      .fn()
      .mockResolvedValueOnce({
        total: 1,
        items: [createSearchItem("ndl_search", "1", "first")]
      })
      .mockResolvedValueOnce({
        total: 1,
        items: [createSearchItem("ndl_search", "2", "second")]
      });
    const service = { search } as unknown as SearchService;
    const tool = createJpLitSearchTool(
      service,
      createFileCache(baseDir),
      createSessionStore(baseDir)
    );

    const first = await tool({ query: "夏目漱石", source: "ndl_search" });
    const second = await tool({
      query: "夏目漱石",
      source: "ndl_search",
      force_refresh: true
    });

    expect(search).toHaveBeenCalledTimes(2);
    expect(first.structuredContent.cache?.hit).toBe(false);
    expect(second.structuredContent.cache?.hit).toBe(false);
    expect(second.structuredContent.items[0]?.source_id).toBe("2");
  });

  it("tool handler は 0 件でも requested limit を維持して schema error にならない", async () => {
    const baseDir = await createTempDir();
    const kokkaiAdapter: SourceAdapter = {
      source: "kokkai_minutes",
      search: async () => ({
        total: 0,
        items: []
      }),
      getRecord: async () => null
    };
    const service = createSearchService([kokkaiAdapter]);
    const tool = createJpLitSearchTool(
      service,
      createFileCache(baseDir),
      createSessionStore(baseDir)
    );

    const result = await tool({
      query: "存在しない語",
      source: "kokkai_minutes",
      limit: 3,
      page: 1
    });

    expect(result.structuredContent).toMatchObject({
      query: "存在しない語",
      source: "kokkai_minutes",
      page: 1,
      limit: 3,
      total: 0,
      items: []
    });

    await rm(baseDir, { recursive: true, force: true });
  });

  it.each([
    "cinii_articles",
    "cinii_dissertations",
    "cinii_books"
  ] as const)(
    "%s を明示した検索は appid 未設定でも続行し CINII_APP_ID_REQUIRED warning を返す",
    async (source) => {
      const baseDir = await createTempDir();
      const search = vi.fn().mockResolvedValue({
        total: 1,
        items: [createSearchItem(source, "1", "CiNii result")]
      });
      const adapter = {
        source,
        search,
        getRecord: async () => null
      } as SourceAdapter;
      const tool = createJpLitSearchTool(
        createSearchService([adapter]),
        createFileCache(baseDir),
        createSessionStore(baseDir),
        { ciniiAppIdPresent: false }
      );

      const result = await tool({ query: "日本文学", source });

      expect(search).toHaveBeenCalledOnce();
      expect(result.structuredContent.items).toEqual([
        createSearchItem(source, "1", "CiNii result")
      ]);
      expect(result.structuredContent.diagnostics).toContainEqual({
        level: "warning",
        code: "CINII_APP_ID_REQUIRED",
        message: expect.stringMatching(/公式.*appid.*必須/),
        hint: expect.stringMatching(/CINII_RESEARCH_APP_ID/)
      });

      await rm(baseDir, { recursive: true, force: true });
    }
  );

  it("source 未指定の横断検索は appid 未設定でも続行し CINII_APP_ID_REQUIRED warning を返す", async () => {
    const baseDir = await createTempDir();
    const search = vi.fn().mockResolvedValue({
      total: 1,
      items: [createSearchItem("cinii_articles", "1", "CiNii result")]
    });
    const adapter = {
      source: "cinii_articles",
      search,
      getRecord: async () => null
    } as SourceAdapter;
    const tool = createJpLitSearchTool(
      createSearchService([adapter]),
      createFileCache(baseDir),
      createSessionStore(baseDir),
      { ciniiAppIdPresent: false }
    );

    const result = await tool({ query: "日本文学" });

    expect(search).toHaveBeenCalledOnce();
    expect(result.structuredContent.items).toEqual([
      createSearchItem("cinii_articles", "1", "CiNii result")
    ]);
    expect(result.structuredContent.diagnostics).toContainEqual({
      level: "warning",
      code: "CINII_APP_ID_REQUIRED",
      message: expect.stringMatching(/公式.*appid.*必須/),
      hint: expect.stringMatching(/CINII_RESEARCH_APP_ID/)
    });

    await rm(baseDir, { recursive: true, force: true });
  });

  it("明示的な非 CiNii source は appid 未設定でも CINII_APP_ID_REQUIRED warning を返さない", async () => {
    const baseDir = await createTempDir();
    const ndlCatalogAdapter: SourceAdapter = {
      source: "ndl_catalog",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_catalog", "1", "NDL result")]
      }),
      getRecord: async () => null
    };
    const tool = createJpLitSearchTool(
      createSearchService([ndlCatalogAdapter]),
      createFileCache(baseDir),
      createSessionStore(baseDir),
      { ciniiAppIdPresent: false }
    );

    const result = await tool({ query: "日本文学", source: "ndl_catalog" });

    expect(result.structuredContent.diagnostics ?? []).not.toContainEqual(
      expect.objectContaining({ code: "CINII_APP_ID_REQUIRED" })
    );

    await rm(baseDir, { recursive: true, force: true });
  });

  it("CiNii source でも appid 設定済みなら CINII_APP_ID_REQUIRED warning を返さない", async () => {
    const baseDir = await createTempDir();
    const ciniiBooksAdapter: SourceAdapter = {
      source: "cinii_books",
      search: async () => ({
        total: 1,
        items: [createSearchItem("cinii_books", "1", "CiNii result")]
      }),
      getRecord: async () => null
    };
    const tool = createJpLitSearchTool(
      createSearchService([ciniiBooksAdapter]),
      createFileCache(baseDir),
      createSessionStore(baseDir),
      { ciniiAppIdPresent: true }
    );

    const result = await tool({ query: "日本文学", source: "cinii_books" });

    expect(result.structuredContent.diagnostics ?? []).not.toContainEqual(
      expect.objectContaining({ code: "CINII_APP_ID_REQUIRED" })
    );

    await rm(baseDir, { recursive: true, force: true });
  });

  it("cinii_articles の 0 件検索に ZERO_METADATA_CONJUNCTION diagnostic を付ける", async () => {
    const baseDir = await createTempDir();
    const ciniiArticlesAdapter: SourceAdapter = {
      source: "cinii_articles",
      search: async () => ({
        total: 0,
        items: []
      }),
      getRecord: async () => null
    };
    const tool = createJpLitSearchTool(
      createSearchService([ciniiArticlesAdapter]),
      createFileCache(baseDir),
      createSessionStore(baseDir)
    );

    const result = await tool({
      query: "日本文学 明治 受容",
      source: "cinii_articles"
    });

    expect(result.structuredContent.interpretation).toEqual({
      matching_mode: "metadata_conjunction",
      matching_basis: "jp_lit_source_interpretation",
      breadth: "none"
    });
    expect(result.structuredContent.diagnostics).toEqual([
      {
        level: "warning",
        code: "ZERO_METADATA_CONJUNCTION",
        message: expect.stringContaining("CiNii"),
        hint: expect.stringContaining("検索語")
      }
    ]);

    await rm(baseDir, { recursive: true, force: true });
  });

  it("CiNii への latin query に SCRIPT_LATIN_QUERY diagnostic を付ける", async () => {
    const baseDir = await createTempDir();
    const ciniiArticlesAdapter: SourceAdapter = {
      source: "cinii_articles",
      search: async () => ({
        total: 1,
        items: [createSearchItem("cinii_articles", "1", "近代文学")]
      }),
      getRecord: async () => null
    };
    const tool = createJpLitSearchTool(
      createSearchService([ciniiArticlesAdapter]),
      createFileCache(baseDir),
      createSessionStore(baseDir)
    );

    const result = await tool({
      query: "kindai bungaku",
      source: "cinii_articles"
    });

    expect(result.structuredContent.diagnostics).toContainEqual({
      level: "warning",
      code: "SCRIPT_LATIN_QUERY",
      message: expect.stringContaining("ローマ字"),
      hint: expect.stringContaining("漢字")
    });

    await rm(baseDir, { recursive: true, force: true });
  });

  it("CiNii への数字と記号だけの query には SCRIPT_LATIN_QUERY diagnostic を付けない", async () => {
    const baseDir = await createTempDir();
    const ciniiBooksAdapter: SourceAdapter = {
      source: "cinii_books",
      search: async () => ({
        total: 1,
        items: [createSearchItem("cinii_books", "1", "ISBN result")]
      }),
      getRecord: async () => null
    };
    const tool = createJpLitSearchTool(
      createSearchService([ciniiBooksAdapter]),
      createFileCache(baseDir),
      createSessionStore(baseDir)
    );

    const result = await tool({
      query: "978-4-00-000000-0",
      source: "cinii_books"
    });

    expect(result.structuredContent.diagnostics ?? []).not.toContainEqual(
      expect.objectContaining({
        code: "SCRIPT_LATIN_QUERY"
      })
    );

    await rm(baseDir, { recursive: true, force: true });
  });

  it("横断検索では facets を source 間で合算する", async () => {
    const ndlCatalogAdapter: SourceAdapter = {
      source: "ndl_catalog",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_catalog", "1", "吾輩は猫である")],
        facets: {
          providers: { R100000002: 2 },
          ndc: { "9": 1 },
          issued_years: { "1905": 1 }
        }
      }),
      getRecord: async () => null
    };
    const ndlDigitalAdapter: SourceAdapter = {
      source: "ndl_digital",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_digital", "2", "坊っちゃん")],
        facets: {
          providers: { R100000039: 3 },
          ndc: { "9": 2 },
          issued_years: { "1906": 1 }
        }
      }),
      getRecord: async () => null
    };
    const service = createSearchService([ndlCatalogAdapter, ndlDigitalAdapter]);

    const result = await service.search({
      query: "夏目漱石",
      limit: 10,
      page: 1
    });

    expect(result.facets).toEqual({
      providers: {
        R100000002: 2,
        R100000039: 3
      },
      ndc: {
        "9": 3
      },
      issued_years: {
        "1905": 1,
        "1906": 1
      }
    });
  });

  it("server 用の環境変数から adapter URL を解決し、legacy OpenSearch 入力も SRU へ正規化する", () => {
    const config = resolveAdapterOptionsFromEnv({
      NDL_SEARCH_BASE_URL: "https://search.example.test/api/opensearch",
      NDL_DIGITAL_BASE_URL: "https://digital.example.test/api/opensearch",
      CINII_BOOKS_HOLDINGS_BASE_URL:
        "https://ci.example.test/books/opensearch/holder"
    });

    expect(config).toEqual({
      ndlSearch: {
        searchBaseUrl: "https://search.example.test/api/sru",
        recordBaseUrl: "https://search.example.test/api/bib/external/search"
      },
      ndlDigital: {
        searchBaseUrl: "https://digital.example.test/api/sru",
        recordBaseUrl: "https://digital.example.test/api/bib/external/search"
      },
      ciniiResearch: {
        holdingsBaseUrl: "https://ci.example.test/books/opensearch/holder"
      },
      irdb: {},
      jdcat: {},
      jstage: {},
      japanSearch: {},
      kokkai: {},
      teikoku: {},
      nihuBridge: {},
      nijlArticles: {},
      kokusho: {},
      ninjalBibliography: {}
    });
  });

  it("server 用の環境変数から専門 DB adapter base URL を解決する", () => {
    const config = resolveAdapterOptionsFromEnv({
      NIJL_ARTICLES_BASE_URL: "https://ronbun.example.test",
      KOKUSHO_BASE_URL: "https://kokusho.example.test",
      NINJAL_BIBLIOGRAPHY_BASE_URL: "https://bibdb.example.test"
    });

    expect(config).toMatchObject({
      nijlArticles: {
        baseUrl: "https://ronbun.example.test"
      },
      kokusho: {
        baseUrl: "https://kokusho.example.test"
      },
      ninjalBibliography: {
        baseUrl: "https://bibdb.example.test"
      }
    });
  });

  it("path prefix 付きの base URL でも adapter URL の prefix を保持する", () => {
    const config = resolveAdapterOptionsFromEnv({
      NDL_SEARCH_BASE_URL: "https://search.example.test/prefix/api/opensearch",
      NDL_DIGITAL_BASE_URL:
        "https://digital.example.test/custom/api/bib/external/search"
    });

    expect(config).toEqual({
      ndlSearch: {
        searchBaseUrl: "https://search.example.test/prefix/api/sru",
        recordBaseUrl:
          "https://search.example.test/prefix/api/bib/external/search"
      },
      ndlDigital: {
        searchBaseUrl: "https://digital.example.test/custom/api/sru",
        recordBaseUrl:
          "https://digital.example.test/custom/api/bib/external/search"
      },
      ciniiResearch: {},
      irdb: {},
      jdcat: {},
      jstage: {},
      japanSearch: {},
      kokkai: {},
      teikoku: {},
      nihuBridge: {},
      nijlArticles: {},
      kokusho: {},
      ninjalBibliography: {}
    });
  });

  it("SRU URL を渡した場合はそのまま search / record URL を解決する", () => {
    const config = resolveAdapterOptionsFromEnv({
      NDL_SEARCH_BASE_URL: "https://search.example.test/prefix/api/sru",
      NDL_DIGITAL_BASE_URL: "https://digital.example.test/custom/api/sru"
    });

    expect(config).toEqual({
      ndlSearch: {
        searchBaseUrl: "https://search.example.test/prefix/api/sru",
        recordBaseUrl:
          "https://search.example.test/prefix/api/bib/external/search"
      },
      ndlDigital: {
        searchBaseUrl: "https://digital.example.test/custom/api/sru",
        recordBaseUrl:
          "https://digital.example.test/custom/api/bib/external/search"
      },
      ciniiResearch: {},
      irdb: {},
      jdcat: {},
      jstage: {},
      japanSearch: {},
      kokkai: {},
      teikoku: {},
      nihuBridge: {},
      nijlArticles: {},
      kokusho: {},
      ninjalBibliography: {}
    });
  });

  it("createServer 経由で tools/list に outputSchema を公開する", async () => {
    const server = createServer();
    const client = new Client({
      name: "jp-lit-search-test-client",
      version: "1.0.0"
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      const { tools } = await client.listTools();
      const searchTool = tools.find((tool) => tool.name === "jp_lit_search");
      const recordTool = tools.find((tool) => tool.name === "jp_lit_get_record");

      expect(searchTool?.outputSchema?.properties).toMatchObject({
        query: { type: "string" },
        source: {},
        page: { type: "integer" },
        limit: { type: "integer" },
        total: { type: "integer" },
        items: { type: "array" },
        source_errors: { type: "array" }
      });
      expect(recordTool?.outputSchema?.properties).toMatchObject({
        source: {},
        source_id: { type: "string" },
        title: { type: "string" },
        content_access: { type: "object" }
      });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("createServer は ndl_reference_books を単一source検索へ登録する", async () => {
    const baseDir = await createTempDir();
    const originalCwd = process.cwd();
    process.chdir(baseDir);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ hit: 1, list: [] }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    const server = createServer({
      NDL_SEARCH_BASE_URL: "https://ndl.example.test/api/bib/external/search"
    });
    const client = new Client({
      name: "jp-lit-reference-books-server-test-client",
      version: "1.0.0"
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const started = await client.callTool({
        name: "jp_lit_start_session",
        arguments: { research_goal: "reference books server wiring test" }
      });
      const sessionId = (started.structuredContent as { session_id: string }).session_id;
      const result = await client.callTool({
        name: "jp_lit_search",
        arguments: {
          session_id: sessionId,
          query: "哲学",
          source: "ndl_reference_books",
          force_refresh: true
        }
      });

      expect((result.structuredContent as { source: string }).source).toBe(
        "ndl_reference_books"
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      await client.close();
      await server.close();
      vi.unstubAllGlobals();
      process.chdir(originalCwd);
      await rm(baseDir, { recursive: true, force: true });
    }
  });

  it.each([
    {
      label: "未設定",
      env: {},
      warningExpected: true
    },
    {
      label: "空白",
      env: { CINII_RESEARCH_APP_ID: "   " },
      warningExpected: true
    },
    {
      label: "設定済み",
      env: { CINII_RESEARCH_APP_ID: "configured-for-test" },
      warningExpected: false
    }
  ])(
    "createServer は appid $label env を trim 判定し CiNii 検索を継続する",
    async ({ env, warningExpected }) => {
      const { result, fetchMock } = await callCiniiSearchThroughServer(env);
      const data = result.structuredContent as
        | {
            items?: Array<{ title?: string }>;
            diagnostics?: Array<{ code?: string }>;
          }
        | undefined;

      expect(fetchMock).toHaveBeenCalledOnce();
      expect(data?.items?.[0]?.title).toBe("server wiring result");
      if (warningExpected) {
        expect(data?.diagnostics).toContainEqual(
          expect.objectContaining({ code: "CINII_APP_ID_REQUIRED" })
        );
      } else {
        expect(data?.diagnostics ?? []).not.toContainEqual(
          expect.objectContaining({ code: "CINII_APP_ID_REQUIRED" })
        );
      }
    }
  );

  it("source 未指定では全 source を横断検索して件数を合算する", async () => {
    const ndlCatalogAdapter: SourceAdapter = {
      source: "ndl_catalog",
      search: async () => ({
        total: 2,
        items: [
          createSearchItem("ndl_catalog", "1", "吾輩は猫である"),
          createSearchItem("ndl_catalog", "2", "こころ")
        ]
      }),
      getRecord: async () => null
    };
    const ndlDigitalAdapter: SourceAdapter = {
      source: "ndl_digital",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_digital", "3", "坊っちゃん")]
      }),
      getRecord: async () => null
    };
    const service = createSearchService([ndlCatalogAdapter, ndlDigitalAdapter]);

    const result = await service.search({
      query: "夏目漱石",
      limit: 2,
      page: 1
    });

    expect(result.total).toBe(3);
    expect(result.items).toEqual([
      createSearchItem("ndl_catalog", "1", "吾輩は猫である"),
      createSearchItem("ndl_digital", "3", "坊っちゃん")
    ]);
  });

  it("横断検索は 1 source が timeout でも残り 7 source の結果を返す", async () => {
    const adapters = CROSS_SOURCE_NAMES.map((source): SourceAdapter => ({
      source,
      search: async () => {
        if (source === "jstage_articles") {
          throw new UpstreamTimeoutError(10_000);
        }

        return {
          total: 1,
          items: [createSearchItem(source, source, `${source}-result`)]
        };
      },
      getRecord: async () => null
    }));
    const service = createSearchService(adapters);

    const result = await service.search({
      query: "日本文学",
      limit: 48,
      page: 1
    });

    expect(result.items).toHaveLength(7);
    expect(result.source_errors).toEqual([
      {
        source: "jstage_articles",
        category: "timeout",
        message: expect.any(String),
        hint: expect.stringMatching(/再試行|source/)
      }
    ]);
  });

  it("横断検索は全 source 失敗時だけ source 順の CrossSourceSearchError を投げる", async () => {
    const adapters = CROSS_SOURCE_NAMES.map((source): SourceAdapter => ({
      source,
      search: async () => {
        throw new UpstreamTimeoutError(10_000);
      },
      getRecord: async () => null
    }));
    const service = createSearchService(adapters);

    await expect(
      service.search({ query: "日本文学", limit: 48, page: 1 })
    ).rejects.toMatchObject({
      name: "CrossSourceSearchError",
      message: "All cross-source searches failed",
      sourceErrors: CROSS_SOURCE_NAMES.map((source) => ({
        source,
        category: "timeout",
        message: expect.any(String),
        hint: expect.stringContaining("source")
      }))
    });
  });

  it("横断検索の source error を 4 category に分類し、上流の詳細を露出しない", async () => {
    const secret = "secret-token=do-not-leak";
    const errors = new Map<SearchItem["source"], Error>([
      ["ndl_digital", new UpstreamTimeoutError(12_345)],
      ["ndl_articles", new UpstreamHttpError(503, `Bearer ${secret}`)],
      ["ndl_articles_online", new UnsupportedPayloadError(`bad payload ${secret}`)],
      [
        "cinii_articles",
        new Error(`https://example.test/search?api_key=${secret}`, {
          cause: new Error(`Authorization: ${secret}`)
        })
      ]
    ]);
    const adapters = CROSS_SOURCE_NAMES.map((source): SourceAdapter => ({
      source,
      search: async () => {
        const error = errors.get(source);
        if (error) {
          throw error;
        }
        return { total: 0, items: [] };
      },
      getRecord: async () => null
    }));
    const service = createSearchService(adapters);

    const result = await service.search({
      query: "日本文学",
      limit: 48,
      page: 1
    });

    expect(result.source_errors).toEqual([
      expect.objectContaining({ source: "ndl_digital", category: "timeout" }),
      expect.objectContaining({ source: "ndl_articles", category: "http" }),
      expect.objectContaining({
        source: "ndl_articles_online",
        category: "invalid_payload"
      }),
      expect.objectContaining({ source: "cinii_articles", category: "unknown" })
    ]);
    expect(JSON.stringify(result.source_errors)).not.toContain(secret);
    expect(JSON.stringify(result.source_errors)).not.toContain("api_key");
    expect(JSON.stringify(result.source_errors)).not.toContain("Authorization");
    expect(JSON.stringify(result.source_errors)).not.toContain("example.test");
  });

  it("横断検索は 0 件を返した source も成功 source として扱う", async () => {
    const adapters = CROSS_SOURCE_NAMES.map((source): SourceAdapter => ({
      source,
      search: async () => {
        if (source === "ndl_catalog") {
          return { total: 0, items: [] };
        }
        throw new UpstreamTimeoutError(10_000);
      },
      getRecord: async () => null
    }));
    const service = createSearchService(adapters);

    const result = await service.search({
      query: "存在しない検索語",
      limit: 48,
      page: 1
    });

    expect(result).toMatchObject({
      total: 0,
      items: [],
      source_errors: CROSS_SOURCE_NAMES.slice(1).map((source) =>
        expect.objectContaining({ source })
      )
    });
  });

  it("明示 single-source 検索は既存の error identity をそのまま伝播する", async () => {
    const upstreamError = new UpstreamHttpError(503, "Service Unavailable");
    const adapter: SourceAdapter = {
      source: "ndl_catalog",
      search: async () => {
        throw upstreamError;
      },
      getRecord: async () => null
    };
    const service = createSearchService([adapter]);

    await expect(
      service.search({
        query: "日本文学",
        source: "ndl_catalog",
        limit: 50,
        page: 1
      })
    ).rejects.toBe(upstreamError);
  });

  it("横断検索の partial result と安全な source_errors を cache し、同一入力で再試行しない", async () => {
    const baseDir = await createTempDir();
    const secret = "private-query=do-not-cache";
    const catalogSearch = vi.fn().mockResolvedValue({
      total: 1,
      items: [createSearchItem("ndl_catalog", "1", "catalog-result")]
    });
    const jstageSearch = vi.fn().mockRejectedValue(
      new Error(`https://example.test/?token=${secret}`)
    );
    const cache = createFileCache(baseDir);
    const sessions = createSessionStore(baseDir);
    const tool = createJpLitSearchTool(
      createSearchService([
        {
          source: "ndl_catalog",
          search: catalogSearch,
          getRecord: async () => null
        },
        {
          source: "jstage_articles",
          search: jstageSearch,
          getRecord: async () => null
        }
      ]),
      cache,
      sessions
    );

    const first = await tool({ query: "日本文学" });
    const second = await tool({ query: "日本文学" });
    const cacheKey = first.structuredContent.cache?.cache_key;
    const cached = cacheKey
      ? await cache.read("jp_lit_search", cacheKey)
      : null;
    const session = await sessions.readCurrent();

    expect(first.structuredContent.source_errors).toEqual([
      expect.objectContaining({ source: "jstage_articles", category: "unknown" })
    ]);
    expect(second.structuredContent.source_errors).toEqual(
      first.structuredContent.source_errors
    );
    expect(second.structuredContent.cache?.hit).toBe(true);
    expect(catalogSearch).toHaveBeenCalledOnce();
    expect(jstageSearch).toHaveBeenCalledOnce();
    expect(JSON.stringify(first)).not.toContain(secret);
    expect(JSON.stringify(cached)).not.toContain(secret);
    expect(JSON.stringify(session)).not.toContain(secret);
  });

  it("横断検索では source ごとにラウンドロビンで結果を混在させる", async () => {
    const ndlCatalogAdapter: SourceAdapter = {
      source: "ndl_catalog",
      search: async () => ({
        total: 3,
        items: [
          createSearchItem("ndl_catalog", "1", "ndl-1"),
          createSearchItem("ndl_catalog", "2", "ndl-2"),
          createSearchItem("ndl_catalog", "3", "ndl-3")
        ]
      }),
      getRecord: async () => null
    };
    const ndlDigitalAdapter: SourceAdapter = {
      source: "ndl_digital",
      search: async () => ({
        total: 2,
        items: [
          createSearchItem("ndl_digital", "4", "digital-1"),
          createSearchItem("ndl_digital", "5", "digital-2")
        ]
      }),
      getRecord: async () => null
    };
    const ndlArticlesOnlineAdapter: SourceAdapter = {
      source: "ndl_articles_online",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_articles_online", "8", "online-1")]
      }),
      getRecord: async () => null
    };
    const ciniiBooksAdapter: SourceAdapter = {
      source: "cinii_books",
      search: async () => ({
        total: 2,
        items: [
          createSearchItem("cinii_books", "6", "book-1"),
          createSearchItem("cinii_books", "7", "book-2")
        ]
      }),
      getRecord: async () => null
    };
    const jstageArticlesAdapter: SourceAdapter = {
      source: "jstage_articles",
      search: async () => ({
        total: 1,
        items: [createSearchItem("jstage_articles", "9", "jstage-1")]
      }),
      getRecord: async () => null
    };
    const service = createSearchService([
      ndlCatalogAdapter,
      ndlDigitalAdapter,
      ndlArticlesOnlineAdapter,
      jstageArticlesAdapter,
      ciniiBooksAdapter
    ]);

    const result = await service.search({
      query: "夏目漱石",
      limit: 6,
      page: 1
    });

    expect(result.total).toBe(9);
    expect(result.items).toEqual([
      createSearchItem("ndl_catalog", "1", "ndl-1"),
      createSearchItem("ndl_digital", "4", "digital-1"),
      createSearchItem("ndl_articles_online", "8", "online-1"),
      createSearchItem("jstage_articles", "9", "jstage-1"),
      createSearchItem("cinii_books", "6", "book-1"),
      createSearchItem("ndl_catalog", "2", "ndl-2")
    ]);
  });

  it("横断検索では複数 source に跨る同一候補へ duplicate 情報を付ける", async () => {
    const ndlCatalogAdapter: SourceAdapter = {
      source: "ndl_catalog",
      search: async () => ({
        total: 1,
        items: [
          {
            ...createSearchItem("ndl_catalog", "1", "吾輩は猫である"),
            authors: [{ name: "夏目漱石", role: "author" }],
            issued_at: "1905"
          }
        ]
      }),
      getRecord: async () => null
    };
    const ciniiBooksAdapter: SourceAdapter = {
      source: "cinii_books",
      search: async () => ({
        total: 1,
        items: [
          {
            ...createSearchItem("cinii_books", "2", "吾輩は猫である"),
            authors: [{ name: "夏目 漱石", role: "author" }],
            issued_at: "1905"
          }
        ]
      }),
      getRecord: async () => null
    };
    const service = createSearchService([ndlCatalogAdapter, ciniiBooksAdapter]);

    const result = await service.search({
      query: "夏目漱石",
      limit: 10,
      page: 1
    });

    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      source: "ndl_catalog",
      duplicate_count: 2,
      related_records: [
        {
          source: "cinii_books",
          source_id: "2",
          title: "吾輩は猫である",
          url: null
        }
      ]
    });
    expect(result.items[1]).toMatchObject({
      source: "cinii_books",
      duplicate_count: 2,
      related_records: [
        {
          source: "ndl_catalog",
          source_id: "1",
          title: "吾輩は猫である",
          url: null
        }
      ]
    });
    expect(result.items[0]?.duplicate_key).toBeTruthy();
    expect(result.items[0]?.duplicate_key).toBe(result.items[1]?.duplicate_key);
  });

  it("単一 source 検索では duplicate 情報を既定値のまま返す", async () => {
    const ndlSearchAdapter: SourceAdapter = {
      source: "ndl_search",
      search: async () => ({
        total: 1,
        items: [
          {
            ...createSearchItem("ndl_search", "1", "吾輩は猫である"),
            duplicate_key: "unexpected",
            duplicate_count: 99
          }
        ]
      }),
      getRecord: async () => null
    };
    const service = createSearchService([ndlSearchAdapter]);

    const result = await service.search({
      query: "夏目漱石",
      source: "ndl_search",
      limit: 10,
      page: 1
    });

    expect(result.items).toEqual([createSearchItem("ndl_search", "1", "吾輩は猫である")]);
  });

  it("横断検索で page が 2 以上なら InvalidRequestError を投げる", async () => {
    const ndlCatalogAdapter: SourceAdapter = {
      source: "ndl_catalog",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_catalog", "1", "吾輩は猫である")]
      }),
      getRecord: async () => null
    };
    const ndlSearchAdapter: SourceAdapter = {
      source: "ndl_search",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_search", "9", "all-result")]
      }),
      getRecord: async () => null
    };
    const ndlDigitalAdapter: SourceAdapter = {
      source: "ndl_digital",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_digital", "2", "坊っちゃん")]
      }),
      getRecord: async () => null
    };
    const service = createSearchService([
      ndlCatalogAdapter,
      ndlSearchAdapter,
      ndlDigitalAdapter
    ]);

    await expect(
      service.search({
        query: "夏目漱石",
        limit: 10,
        page: 2
      })
    ).rejects.toThrow(InvalidRequestError);
  });

  it("横断検索の既定 source から ndl_search は除外する", async () => {
    const ndlSearchAdapter: SourceAdapter = {
      source: "ndl_search",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_search", "9", "all-result")]
      }),
      getRecord: async () => null
    };
    const ndlCatalogAdapter: SourceAdapter = {
      source: "ndl_catalog",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_catalog", "1", "catalog-result")]
      }),
      getRecord: async () => null
    };
    const service = createSearchService([ndlSearchAdapter, ndlCatalogAdapter]);

    const result = await service.search({
      query: "夏目漱石",
      limit: 10,
      page: 1
    });

    expect(result.total).toBe(1);
    expect(result.items).toEqual([
      createSearchItem("ndl_catalog", "1", "catalog-result")
    ]);
  });

  it("横断検索の既定 source から専門 DB source は除外する", async () => {
    const ndlCatalogAdapter: SourceAdapter = {
      source: "ndl_catalog",
      search: async () => ({
        total: 1,
        items: [createSearchItem("ndl_catalog", "1", "catalog-result")]
      }),
      getRecord: async () => null
    };
    const nijlArticlesSearch = vi.fn().mockResolvedValue({
      total: 1,
      items: [
        createSearchItem(
          "nijl_articles" as SearchItem["source"],
          "2",
          "nijl-result"
        )
      ]
    });
    const kokushoSearch = vi.fn().mockResolvedValue({
      total: 1,
      items: [
        createSearchItem("kokusho" as SearchItem["source"], "3", "kokusho-result")
      ]
    });
    const ninjalBibliographySearch = vi.fn().mockResolvedValue({
      total: 1,
      items: [
        createSearchItem(
          "ninjal_bibliography" as SearchItem["source"],
          "4",
          "ninjal-result"
        )
      ]
    });
    const nijlArticlesAdapter = {
      source: "nijl_articles",
      search: nijlArticlesSearch,
      getRecord: async () => null
    } as unknown as SourceAdapter;
    const kokushoAdapter = {
      source: "kokusho",
      search: kokushoSearch,
      getRecord: async () => null
    } as unknown as SourceAdapter;
    const ninjalBibliographyAdapter = {
      source: "ninjal_bibliography",
      search: ninjalBibliographySearch,
      getRecord: async () => null
    } as unknown as SourceAdapter;
    const service = createSearchService([
      ndlCatalogAdapter,
      nijlArticlesAdapter,
      kokushoAdapter,
      ninjalBibliographyAdapter
    ]);

    const result = await service.search({
      query: "源氏物語",
      limit: 10,
      page: 1
    });

    expect(result.total).toBe(1);
    expect(result.items).toEqual([
      createSearchItem("ndl_catalog", "1", "catalog-result")
    ]);
    expect(nijlArticlesSearch).not.toHaveBeenCalled();
    expect(kokushoSearch).not.toHaveBeenCalled();
    expect(ninjalBibliographySearch).not.toHaveBeenCalled();
  });

  it("search 入力スキーマで source=irdb + filters.irdb を受け付ける", () => {
    const parsed = searchInputSchema.parse({
      query: "夏目漱石",
      source: "irdb",
      filters: { irdb: { fulltext: true, title: "こころ", author: "夏目漱石" } }
    });
    expect(parsed.source).toBe("irdb");
    expect(parsed.filters?.irdb?.fulltext).toBe(true);
    expect(parsed.filters?.irdb?.title).toBe("こころ");
    expect(parsed.filters?.irdb?.author).toBe("夏目漱石");
  });

  it("search 入力スキーマで source=irdb + filters なしを受け付ける", () => {
    const parsed = searchInputSchema.parse({ query: "夏目漱石", source: "irdb" });
    expect(parsed.filters).toBeUndefined();
  });

  it("search 入力スキーマで source=ndl_catalog + filters.irdb を reject する", () => {
    const result = searchInputSchema.safeParse({
      query: "夏目漱石",
      source: "ndl_catalog",
      filters: { irdb: { fulltext: true } }
    });
    expect(result.success).toBe(false);
  });

  it("search 入力スキーマで source なし + filters.irdb を reject する", () => {
    const result = searchInputSchema.safeParse({
      query: "夏目漱石",
      filters: { irdb: { author: "夏目漱石" } }
    });
    expect(result.success).toBe(false);
  });

  it("search 入力スキーマで nihu_bridge source を受け付ける", () => {
    const parsed = searchInputSchema.parse({
      query: "源氏物語",
      source: "nihu_bridge"
    });
    expect(parsed.source).toBe("nihu_bridge");
  });

  it("search 入力スキーマで専門 DB source を明示指定として受け付ける", () => {
    const nijlArticles = searchInputSchema.parse({
      query: "源氏物語",
      source: "nijl_articles"
    });
    const kokusho = searchInputSchema.parse({
      query: "伊勢物語",
      source: "kokusho"
    });
    const ninjalBibliography = searchInputSchema.parse({
      query: "日本語教育",
      source: "ninjal_bibliography"
    });

    expect(nijlArticles.source).toBe("nijl_articles");
    expect(kokusho.source).toBe("kokusho");
    expect(ninjalBibliography.source).toBe("ninjal_bibliography");
  });

  it("search 入力スキーマで source=nihu_bridge + filters.nihu_bridge を受け付ける", () => {
    const parsed = searchInputSchema.parse({
      query: "源氏物語",
      source: "nihu_bridge",
      filters: {
        nihu_bridge: {
          institute: ["nijl"],
          normalize: false,
          period_from: "1185",
          period_to: "1600",
          bbox: { lat1: 35.02, lon1: 135.68, lat2: 34.94, lon2: 135.79 }
        }
      }
    });
    expect(parsed.source).toBe("nihu_bridge");
    expect(parsed.filters?.nihu_bridge?.institute).toEqual(["nijl"]);
    expect(parsed.filters?.nihu_bridge?.normalize).toBe(false);
    expect(parsed.filters?.nihu_bridge?.bbox?.lat1).toBeCloseTo(35.02);
  });

  it("search 入力スキーマで source=ndl_catalog + filters.nihu_bridge を reject する", () => {
    const result = searchInputSchema.safeParse({
      query: "源氏物語",
      source: "ndl_catalog",
      filters: { nihu_bridge: { institute: ["nijl"] } }
    });
    expect(result.success).toBe(false);
  });

  it("search 入力スキーマで source なし + filters.nihu_bridge を reject する", () => {
    const result = searchInputSchema.safeParse({
      query: "源氏物語",
      filters: { nihu_bridge: { institute: ["nijl"] } }
    });
    expect(result.success).toBe(false);
  });

  it("search 入力スキーマで NDL 系以外の source + filters.ndl を reject する", () => {
    const result = searchInputSchema.safeParse({
      query: "書店",
      source: "cinii_books",
      filters: { ndl: { subject: "書籍商" } }
    });

    expect(result.success).toBe(false);
  });
});
