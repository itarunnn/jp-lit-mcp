import { z } from "zod";
import type { SessionDocument } from "./persistence/types.js";

const label = z.string().trim().min(1).max(120);
const detail = z.string().trim().min(1).max(800);
export const methodScope = z.object({
  project: label, task: label, period: label.optional()
}).strict();

export const methodDefinition = z.object({
  condition: detail, action: detail, exception: detail
}).strict();

const signal = z.enum(["empty", "noisy", "partial", "failed", "reject", "reading"]);
const evidence = z.object({
  tool: label, cache_key: label, locator: detail,
  signal: signal.optional().describe("自動抽出時の評価。候補の根拠をそのまま使う場合に保持する。")
}).strict();
const observation = z.object({
  id: label, session_id: label, reason: detail, evidence
}).strict();
export const methodEvent = z.discriminatedUnion("op", [
  observation.extend({ op: z.literal("add"), method: methodDefinition }),
  observation.extend({ op: z.literal("revise"), method: methodDefinition }),
  observation.extend({
    op: z.literal("trial"), outcome: z.enum(["helped","neutral","hurt"]),
    method_version: z.number().int().positive().optional().describe("実際に試した方法の version。省略時の新規記録は初版のみ。")
  }),
  observation.extend({ op: z.literal("retire") })
]);
export type MethodEvent = z.infer<typeof methodEvent>;
type Method = z.infer<typeof methodDefinition>;
export function methodKey({condition,action,exception}: Method) {
  return JSON.stringify([condition,action,exception]);
}

type Status = "candidate" | "testing" | "effective" | "conditional" | "retired";
export interface MethodState {
  id: string;
  version: number;
  method: Method;
  origin: {session_id: string; evidence: MethodEvent["evidence"]; reason: string};
  status: Status;
  helped: number;
  neutral: number;
  hurt: number;
  trials: string[];
}

// 実行履歴がない旧ログでも、明示された評価だけから試す手順を取り出す。
const patterns = {
  empty: ["検索で候補がない", "長い検索式から条件を一つずつ外し、対象資料の再現を試す", "障害時は検索語の評価を保留する"],
  noisy: ["無関係な候補が多い", "識別に役立つ語や年代を一つ加えて候補の内訳を比べる", "表記揺れや別の版を落としていないか確認する"],
  partial: ["検索結果の一部だけを確認できた", "検索先ごとに確認できた範囲と未確認の範囲を分け、残った条件や経路を再検討する", "応答のない検索先を該当なしと数えない"],
  failed: ["取得に失敗した", "失敗した経路と未確認の範囲を分け、利用可能な別の典拠を探す", "失敗を該当なしと数えない"],
  reject: ["候補を取り違えた可能性がある", "候補を区別する項目を別の典拠で確認してから採用する", "名称の一致だけでは同定できない"],
  reading: ["特定の箇所を根拠にする", "主張ごとに資料、位置、読解手段を対応させる", "別の箇所や版へ判断を広げない"]
} as const;

export function deriveCandidates(session: SessionDocument) {
  const result: Array<{signal: keyof typeof patterns; method: Method;
    session_id: string; evidence: MethodEvent["evidence"]}> = [];
  session.entries.forEach(({trace,tool,cache_key}, index) => {
    if (!trace) return;
    const emit = (signal: keyof typeof patterns, field: string) => {
      const [condition,action,exception] = patterns[signal];
      result.push({ signal, method:{condition,action,exception}, session_id:session.session_id,
        evidence:{tool,cache_key,signal,locator:`entries[${index}].trace.${field}`} });
    };
    const outcome = trace.search_attempt?.outcome;
    if (outcome === "empty" || outcome === "noisy" || outcome === "failed" || outcome === "partial") {
      emit(outcome,"search_attempt");
    }
    trace.decisions?.forEach((d,i) => {
      if (d.kind === "reject") emit("reject",`decisions[${i}]`);
    });
    trace.evidence_scope?.forEach((e,i) => {
      if (e.checked === "fulltext" && e.body_status === "confirmed" &&
          e.reading?.locator?.trim() && e.reading.finding?.trim()) emit("reading",`evidence_scope[${i}].reading`);
    });
  });
  return result;
}

// 実績は各版の別セッションでの観察。相反する結果は改訂まで残す。
export function reduceMethods(events: readonly unknown[]): MethodState[] {
  const states = new Map<string, MethodState>();
  const definitions = new Set<string>();
  for (const raw of events) {
    const event = methodEvent.parse(raw);
    const { id, session_id, reason, evidence, op } = event;
    const prior = states.get(id);
    if (op === "add" ? prior : !prior || prior.status === "retired") {
      throw new Error("方法IDの重複、未登録または廃止済みです");
    }
    if (op === "add" || op === "revise") {
      // 過去の版も含め、同じ定義を別IDで再登録して実績を消すことを防ぐ。
      const definition = methodKey(event.method);
      if (definitions.has(definition)) throw new Error("同じ方法が既に履歴にあります");
      definitions.add(definition);
      states.set(id, { id, version:(prior?.version ?? 0)+1, method:event.method,
        origin:{session_id,reason,evidence}, status:"candidate", helped:0, neutral:0, hurt:0, trials:[] });
    } else if (prior && op === "retire") {
      prior.status = "retired";
    } else if (prior && op === "trial") {
      if (event.method_version !== undefined && event.method_version !== prior.version) {
        throw new Error("試した方法の版が現在の版と異なります");
      }
      if (prior.origin.session_id === session_id || prior.trials.includes(session_id)) {
        throw new Error("この版を別の未評価セッションで試してください");
      }
      prior.trials.push(session_id);
      prior[event.outcome]++;
      prior.status = prior.neutral || prior.hurt ? "conditional" :
        prior.helped >= 2 ? "effective" : "testing";
    }
  }
  return [...states.values()];
}

export function recommendations(states: MethodState[]) {
  const order: Status[] = ["effective","testing","candidate"];
  return order.flatMap(status => states.filter(s => s.status === status)).slice(0,3);
}
