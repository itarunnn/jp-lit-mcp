import { searchWarpInputSchema, searchWarpOutputSchema } from "../lib/schemas.js";
import type { FileCache } from "../lib/persistence/fileCache.js";
import type { SessionStore } from "../lib/persistence/sessionStore.js";
import { runCachedTool } from "../lib/persistence/runCachedTool.js";
import { withToolCache } from "../lib/toolCache.js";
import { getCaptures } from "../sources/warp/client.js";

export function createJpLitSearchWarpTool(cache: FileCache, sessions: SessionStore) {
  return async (input: unknown) => {
    const {session_id, force_refresh, ...conditions} = searchWarpInputSchema.parse(input);
    const result = await runCachedTool({
      tool:"jp_lit_search_warp", input:conditions, sessionId:session_id, bypassCache:force_refresh, cache, sessions,
      live: async () => {
        const {url, near, limit} = conditions;
        const captures = await getCaptures(url);
        const first = captures[0].captured_at;
        const last = captures[captures.length - 1].captured_at;
        if (near) {
          const target = Date.parse(near);
          const distance = (date:string) => Math.abs(Date.parse(date) - target);
          captures.sort((a,b) => distance(a.captured_at) - distance(b.captured_at));
        } else {
          captures.reverse();
        }
        return searchWarpOutputSchema.parse({
          url, near:near ?? null, first, last, total:captures.length, items:captures.slice(0, limit)
        });
      }
    });
    const structuredContent = searchWarpOutputSchema.parse(withToolCache(result.structuredContent, result));
    return {content:[{type:"text" as const, text:JSON.stringify(structuredContent,null,2)}], structuredContent};
  };
}
