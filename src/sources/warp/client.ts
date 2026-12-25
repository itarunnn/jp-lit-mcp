import { setTimeout as wait } from "node:timers/promises";
import { UnsupportedPayloadError, UpstreamHttpError, UpstreamTimeoutError } from "../../lib/http.js";

const endpoint = "https://warp.ndl.go.jp/collections/timemap/";
const maxBytes = 2 * 1024 * 1024;
const timeout = 20_000;
let pending = Promise.resolve();
let nextRequest = 0;

export function parseTimeMap(text: string, original: string) {
  const captures = new Map<string, {source_id:string; captured_at:string; url:string}>();
  let confirmed = false;
  const invalid = () => new UnsupportedPayloadError("WARP TimeMap の元URL・保存日時・リンクを確認できません。");
  for (const entry of text.trim().split(/,\s*(?=<)/)) {
    const match = /^<([^<>]+)>\s*;\s*rel="([^"]+)"(.*)$/u.exec(entry.trim());
    if (!match) throw invalid();
    const [, url, relation, attributes] = match;
    if (relation === "original") {
      if (url !== original) throw invalid();
      confirmed = true;
    } else if (relation.split(/\s+/).includes("memento")) {
      const stamp = /^https:\/\/warp\.ndl\.go\.jp\/web\/(\d{14})\/(.+)$/u.exec(url);
      const date = /;\s*datetime="([^"]+)"/.exec(attributes)?.[1];
      if (!stamp || stamp[2] !== original || !date) throw invalid();
      const parsed = new Date(date);
      if (!Number.isFinite(parsed.valueOf()) || parsed.toUTCString() !== date) throw invalid();
      const captured_at = parsed.toISOString();
      if (stamp[1] !== captured_at.replace(/\D/g, "").slice(0,14)) throw invalid();
      captures.set(stamp[1], {source_id:stamp[1], captured_at, url});
    } else if (!["self","timegate"].includes(relation)) {
      throw invalid();
    }
  }
  if (!confirmed || !captures.size) throw invalid();
  return [...captures.values()].sort((a,b) => a.source_id.localeCompare(b.source_id));
}

async function readMap(url: string) {
  const signal = AbortSignal.timeout(timeout);
  try {
    const response = await fetch(endpoint + url, {
      headers:{accept:"application/link-format"}, redirect:"error", signal
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new UpstreamHttpError(response.status, response.statusText);
    }
    if (!response.body || response.headers.get("content-type")?.split(";")[0].trim() !== "application/link-format") {
      await response.body?.cancel();
      throw new UnsupportedPayloadError("WARP TimeMap が必要です。");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maxBytes) {
        await reader.cancel();
        throw new UnsupportedPayloadError("WARP TimeMap が 2 MiB を超えました。");
      }
      chunks.push(value);
    }
    return parseTimeMap(Buffer.concat(chunks).toString("utf8"), url);
  } catch (error) {
    if (signal.aborted) throw new UpstreamTimeoutError(timeout);
    throw error;
  }
}

// WARP への接続をプロセス内で直列化し、取得終了から次の接続まで間隔を置く。
export function getCaptures(url: string) {
  const result = pending.then(async () => {
    if (nextRequest > Date.now()) await wait(nextRequest - Date.now());
    try {
      return await readMap(url);
    } finally {
      nextRequest = Date.now() + 3000;
    }
  });
  pending = result.then(() => undefined, () => undefined);
  return result;
}
