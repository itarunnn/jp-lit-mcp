import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveContainedCachePath } from "./cacheIdentity.js";
import { getPersistenceRoot } from "./paths.js";
import type { SearchEvent } from "./searchHistory.js";

export function historyFiles(baseDir: string, sessionId: string) {
  if (!/^\d{4}-\d{2}-\d{2}-\d{6}(?:-[0-9a-f]{8})?$/.test(sessionId)) throw new Error("Invalid history session id");
  const root = path.join(getPersistenceRoot(baseDir), "history");
  const dir = resolveContainedCachePath(baseDir, root, sessionId);
  const file = (name: string) => resolveContainedCachePath(baseDir, dir, name);
  const nameOf = (seq: number) => String(seq).padStart(10, "0") + ".json";

  async function count() {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
      throw error;
    }
    const entries = names.filter(name => name.endsWith(".json")).sort();
    if (entries.some((name, i) => name !== nameOf(i + 1))) throw new Error("History sequence gap");
    return entries.length;
  }

  function seal(seq: number, previous: string | null, event: SearchEvent) {
    const data = {schema_version:1, session_id:sessionId, seq, previous, event};
    const digest = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    return {...data, digest};
  }

  async function read(seq: number) {
    const raw = await readFile(file(nameOf(seq)), "utf8");
    const {previous, event} = JSON.parse(raw);
    const expected = seal(seq, previous, event);
    if (JSON.stringify(expected) !== raw) throw new Error("History integrity error at " + seq);
    return expected;
  }

  async function append(event: SearchEvent) {
    await mkdir(dir, {recursive:true});
    // 連番の取得競合時は新しい直前の記録で再計算し、完成したファイルを公開する。
    for (let seq = await count() + 1; ; seq++) {
      const previous = seq > 1 ? (await read(seq - 1)).digest : null;
      const temp = file(randomUUID() + ".tmp");
      const line = seal(seq, previous, event);
      try {
        await writeFile(temp, JSON.stringify(line), {flag:"wx", mode:0o600, flush:true});
        try {
          await link(temp, file(nameOf(seq)));
          return;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      } finally {
        await rm(temp, {force:true});
      }
    }
  }
  return {count, read, append};
}
