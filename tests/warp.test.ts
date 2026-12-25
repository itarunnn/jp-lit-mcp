import {afterEach, expect, it, vi} from "vitest";
import {mkdtemp, rm} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {searchWarpInputSchema} from "../src/lib/schemas.js";
import {createFileCache} from "../src/lib/persistence/fileCache.js";
import {createSessionStore} from "../src/lib/persistence/sessionStore.js";

const url = "https://www.ndl.go.jp/";
const map = `<https://www.ndl.go.jp/>; rel="original",
<https://warp.ndl.go.jp/collections/timemap/https://www.ndl.go.jp/>; rel="self"; type="application/link-format",
<https://warp.ndl.go.jp/web/20091207061002/https://www.ndl.go.jp/>; rel="first memento"; datetime="Mon, 07 Dec 2009 06:10:02 GMT",
<https://warp.ndl.go.jp/web/20100309030506/https://www.ndl.go.jp/>; rel="last memento"; datetime="Tue, 09 Mar 2010 03:05:06 GMT",`;
afterEach(() => vi.unstubAllGlobals());

it("TimeMapの指定日に近い保存版と全体の期間を返し、キャッシュから再利用する", async () => {
  const {createJpLitSearchWarpTool} = await import("../src/tools/jpLitSearchWarp.js");
  const dir = await mkdtemp(path.join(os.tmpdir(),"jp-lit-warp-"));
  try {
    const sessions = createSessionStore(dir);
    const tool = createJpLitSearchWarpTool(createFileCache(dir), sessions);
    const fetcher = vi.fn().mockResolvedValue(new Response(map,{headers:{"content-type":"application/link-format"}}));
    vi.stubGlobal("fetch", fetcher);
    const args = {session_id:(await sessions.startSession({})).session_id, url, near:"2010-03-01", limit:1};
    const result = (await tool(args)).structuredContent;
    expect(result.total).toBe(2);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({source_id:"20100309030506", captured_at:"2010-03-09T03:05:06.000Z"});
    expect(result.first).toBe("2009-12-07T06:10:02.000Z");
    expect((await tool(args)).structuredContent.cache?.hit).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0][0])).toBe("https://warp.ndl.go.jp/collections/timemap/" + url);
    expect(fetcher.mock.calls[0][1].redirect).toBe("error");
  } finally {await rm(dir,{recursive:true,force:true});}
});

it("保存リンク、日時、元URLが不正な応答を正常0件にしない", async () => {
  const {parseTimeMap} = await import("../src/sources/warp/client.js");
  for (const bad of ["blocked",map.replace("/web/","/other/"),map.replace("20091207","20091208"),
    map.replace("www.ndl","bad"),map.replace('datetime=', 'unknown=')]) {
    expect(() => parseTimeMap(bad, url)).toThrow();
  }
});

it("認証情報、私用URL、実在しない日付を送信前に拒む", () => {
  const args = {session_id:"2026-12-25-000000", url};
  for (const candidate of ["file:///a","https://u:p@public.example/","http://localhost/","https://a..example/","https://-a.example/","http://127.0.0.1/","https://a.example/?token=x",url+"#fragment"]) {
    expect(searchWarpInputSchema.safeParse({...args, url:candidate}).success).toBe(false);
  }
  expect(searchWarpInputSchema.safeParse({...args,near:"2026-02-29"}).success).toBe(false);
});
