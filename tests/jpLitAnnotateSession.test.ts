import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createCacheKey } from "../src/lib/persistence/cacheKeys.js";
import { createSessionStore } from "../src/lib/persistence/sessionStore.js";
import { createJpLitAnnotateSessionTool } from "../src/tools/jpLitAnnotateSession.js";

const tempDirs: string[] = [];

function fixtureCacheKey(label: string) {
  return createCacheKey("jp_lit_search", { fixture: label });
}

async function createTempDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "jp-lit-annotate-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

describe("jp_lit_annotate_session", () => {
  it("stores selected items in the explicitly selected session", async () => {
    const baseDir = await createTempDir();
    const sessions = createSessionStore(baseDir);
    const tool = createJpLitAnnotateSessionTool(sessions);

    await sessions.appendEntry({
      tool: "jp_lit_search",
      input: { query: "foo" },
      cache_key: fixtureCacheKey("sha256-a"),
      result_ref: {
        tool: "jp_lit_search",
        cache_key: fixtureCacheKey("sha256-a")
      },
      selected_items: [],
      notes: []
    });

    const target = await sessions.readCurrent();
    const result = await tool({
      session_id: target.session_id,
      tool: "jp_lit_search",
      cache_key: fixtureCacheKey("sha256-a"),
      selected_items: [
        {
          source: "ndl_catalog",
          source_id: "123",
          title: "foo",
          label: "strong_candidate",
          note: "keep"
        }
      ],
      notes: ["checked"]
    });

    expect(result.structuredContent.annotated_count).toBe(1);

    const session = await sessions.readById(target.session_id);
    expect(session.entries[0]?.selected_items[0]?.label).toBe("strong_candidate");
  });

  it("stores entry trace and rejects caller-supplied timestamps", async () => {
    const baseDir = await createTempDir();
    const sessions = createSessionStore(baseDir);
    const tool = createJpLitAnnotateSessionTool(sessions);

    await sessions.appendEntry({
      tool: "jp_lit_search",
      input: { query: "foo" },
      cache_key: fixtureCacheKey("sha256-a"),
      result_ref: {
        tool: "jp_lit_search",
        cache_key: fixtureCacheKey("sha256-a")
      },
      selected_items: [],
      notes: []
    });

    await expect(
      tool({
        session_id: (await sessions.readCurrent()).session_id,
        tool: "jp_lit_search",
        cache_key: fixtureCacheKey("sha256-a"),
        selected_items: [],
        trace: {
          decisions: [
            {
              kind: "hold",
              target: { title: "foo" },
              reason: "caller should not provide created_at",
              evidence_refs: [],
              created_at: "2000-01-01T00:00:00.000Z"
            }
          ],
          evidence_scope: []
        }
      })
    ).rejects.toThrow();

    const target = await sessions.readCurrent();
    const result = await tool({
      session_id: target.session_id,
      tool: "jp_lit_search",
      cache_key: fixtureCacheKey("sha256-a"),
      selected_items: [],
      trace: {
        agent_label: "Japan Search 担当",
        task_scope: "昭和館巻号候補の切り分け",
        intent: "topic_literature_review",
        search_attempt: {
          source: "ndl_catalog",
          query: "foo",
          purpose: "初動確認",
          total: 1,
          returned_count: 1,
          extracted_count: 0,
          outcome: "partial"
        },
        decisions: [
          {
            kind: "hold",
            target: { title: "foo" },
            reason: "本文未確認のため保留",
            evidence_refs: []
          }
        ],
        evidence_scope: []
      }
    });

    const session = await sessions.readById(target.session_id);

    expect(result.structuredContent.annotated_count).toBe(0);
    expect(session.entries[0]?.trace?.agent_label).toBe("Japan Search 担当");
    expect(session.entries[0]?.trace?.task_scope).toBe("昭和館巻号候補の切り分け");
    expect(session.entries[0]?.trace?.intent).toBe("topic_literature_review");
    expect(session.entries[0]?.trace?.decisions[0]?.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

it("読解の位置と実際の確認を要求し、再確認と選別済みの文献を保持する", async () => {
  const sessions = createSessionStore(await createTempDir());
  const annotate = createJpLitAnnotateSessionTool(sessions);
  const { session_id } = await sessions.startSession({});
  const ref = { tool: "jp_lit_search", cache_key: fixtureCacheKey("reading") };
  const target = { source: "ndl_digital", source_id: "R100000039-I1000732" };
  const selected_items = [{...target, title:"名簿", label:"confirmed" as const, note:null}];
  await sessions.appendEntry({...ref, input:{}, result_ref:ref, selected_items, notes:[]},session_id);
  const reading = { method:"ocr", locator:"34コマ", finding:"列の対応は未確定" };
  const check = {target, checked:"fulltext", body_status:"confirmed", reading, evidence_refs:[target]};
  const save = (item: unknown) => annotate({ session_id, ...ref, selected_items, trace:{evidence_scope:[item]} });
  for (const patch of [{reading:{...reading, locator:" "}}, {reading:{...reading,finding:""}},
      {checked:"fulltext_snippet"}, {body_status:"not_checked"}, {evidence_refs:[]},
      {evidence_refs:[{source:"ndl_digital"}]}, {evidence_refs:[{url:"不明"}]}, {evidence_refs:[{tool:"x",cache_key:"不明"}]},
      {evidence_refs:[{evidence_type:"agent_web", stability:"ephemeral",discovery_source:"Web",query:"名簿",
        url:"https://example.org/post",author:"A",published_at:"2026-01-01T01:00:00Z",checked_at:"2026-01-01T02:00:00Z",
        linked_urls:["https://example.org/a"]}]}]) {
    await expect(save({...check,...patch})).rejects.toThrow();
  }
  await save(check);
  const corrected = {method:"page_image", locator:"34コマ右欄", finding:"松店は北丘"};
  await save({...check, reading:corrected});
  const entry = (await sessions.readCurrent()).entries[0];
  expect(entry.selected_items).toEqual(selected_items);
  expect(entry.trace?.evidence_scope.map(r=>r.reading)).toEqual([reading,corrected]);
});
