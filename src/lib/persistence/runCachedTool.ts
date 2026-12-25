import { recordsSearch } from "./searchHistory.js";
import { createCacheKey, normalizeCacheInput } from "./cacheKeys.js";
import type { FileCache } from "./fileCache.js";
import type { SessionStore } from "./sessionStore.js";
import type { CacheEnvelope, SessionEntry } from "./types.js";

interface RunCachedToolOptions<T> {
  tool: string;
  input: Record<string, unknown>;
  sessionId: string;
  live: () => Promise<T>;
  cache: FileCache;
  sessions: SessionStore;
  bypassCache?: boolean;
  createSessionEntry?: (args: {
    input: Record<string, unknown>;
    cacheKey: string;
    structuredContent: T;
    cacheHit: boolean;
    savedAt: string;
  }) => SessionEntry;
}

export async function runCachedTool<T>(options: RunCachedToolOptions<T>) {
  const {tool, sessions, sessionId} = options;
  if (!recordsSearch(tool) || !sessions.startSearch) return execute(options);

  const input = normalizeCacheInput(options.input);
  const search = await sessions.startSearch(sessionId, {
    tool, input, cache_key: createCacheKey(tool, input), force_refresh: options.bypassCache ?? false
  });
  let result;
  try {
    result = await execute(options);
  } catch (error) {
    await search.finish(null, error);
    throw error;
  }
  await search.finish(result);
  return result;
}

async function execute<T>({
  tool,
  input,
  sessionId,
  live,
  cache,
  sessions,
  bypassCache = false,
  createSessionEntry
}: RunCachedToolOptions<T>) {
  const normalizedInput = normalizeCacheInput(input);
  const cacheKey = createCacheKey(tool, normalizedInput);
  const cached = bypassCache ? null : await cache.read<T>(tool, cacheKey);

  function entryFor(structuredContent: T, cacheHit: boolean, savedAt: string): SessionEntry {
    return createSessionEntry?.({input: normalizedInput, cacheKey, structuredContent, cacheHit, savedAt}) ?? {
      tool, input: normalizedInput, cache_key: cacheKey, result_ref: {tool, cache_key: cacheKey}, selected_items: [], notes: []
    };
  }

  if (cached) {
    await sessions.appendEntry(entryFor(cached.structured_content, true, cached.saved_at), sessionId);

    return {
      cacheKey,
      cacheHit: true,
      savedAt: cached.saved_at,
      structuredContent: cached.structured_content
    };
  }

  const structuredContent = await live();
  const envelope: CacheEnvelope<T> = {
    version: 1,
    tool,
    cache_key: cacheKey,
    saved_at: new Date().toISOString(),
    input: normalizedInput,
    structured_content: structuredContent
  };

  await cache.write(tool, envelope);
  await sessions.appendEntry(entryFor(structuredContent, false, envelope.saved_at), sessionId);

  return {
    cacheKey,
    cacheHit: false,
    savedAt: envelope.saved_at,
    structuredContent
  };
}
