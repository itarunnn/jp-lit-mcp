import { z } from "zod";
import { deriveCandidates, methodEvent, methodKey, methodScope, recommendations } from "../lib/methodLoop.js";
import { methodStore } from "../lib/persistence/methodStore.js";
import type { SessionStore } from "../lib/persistence/sessionStore.js";

export const reviewMethodsInput = z.object({
  mode:z.enum(["methods","off","restricted"]), scope:methodScope,
  session_id:z.string().min(1).optional(), include_history:z.boolean().optional()
}).strict();
export const recordMethodInput = z.object({
  mode:z.literal("methods"), scope:methodScope, expected_revision:z.number().int().nonnegative(),
  event:methodEvent
}).strict();

function response<T extends Record<string, unknown>>(data:T) {
  return { content:[{type:"text" as const,text:JSON.stringify(data,null,2)}],structuredContent:data };
}

export function createMethodTools(sessions:Pick<SessionStore,"readById">,baseDir=process.cwd()) {
  async function readSession(id:string) {
    const session=await sessions.readById(id);
    if (session.session_id!==id) throw new Error("指定の調査と記録が一致しません");
    return session;
  }
  async function review(raw:unknown) {
    const {mode,scope,session_id,include_history}=reviewMethodsInput.parse(raw);
    const enabled=mode==="methods";
    const {revision,methods,history}=enabled ? methodStore(baseDir,scope).read() :
      {revision:0,methods:[],history:[]};
    const known=new Set(history.flatMap(({event})=>"method" in event ? [methodKey(event.method)] : []));
    const candidates=enabled && session_id ? deriveCandidates(await readSession(session_id))
      .filter(c=>!known.has(methodKey(c.method))) : [];
    return response({schema_version:1,scope,enabled,revision,methods,
      suggestions:recommendations(methods),candidates,
      ...(enabled && include_history ? {history} : {})});
  }
  async function record(raw:unknown) {
    const {scope,expected_revision,event}=recordMethodInput.parse(raw);
    const session=await readSession(event.session_id);
    const {tool,cache_key}=event.evidence;
    if (!session.entries.some(e=>e.tool===tool && e.cache_key===cache_key)) {
      throw new Error("根拠のツールと保存キーが指定セッションにありません");
    }
    const {signal,locator}=event.evidence;
    if (signal && !deriveCandidates(session).some(candidate =>
      candidate.signal===signal && candidate.evidence.locator===locator &&
      candidate.evidence.tool===tool && candidate.evidence.cache_key===cache_key)) {
      throw new Error("抽出時の評価と現在の注釈が一致しません。調査記録を再確認してください");
    }
    const saved=methodStore(baseDir,scope).append(expected_revision,event);
    return response({schema_version:1,scope,...saved});
  }
  return {review,record};
}
