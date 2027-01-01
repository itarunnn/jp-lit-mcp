import { describe, expect, it } from "vitest";
import { deriveCandidates, reduceMethods, recommendations } from "../src/lib/methodLoop.js";
import type { SessionDocument } from "../src/lib/persistence/types.js";

const method = { condition:"地名の変遷", action:"旧町名を対照表で照合", exception:"同名の郡に注意" };
const evidence = {tool:"search",cache_key:"k",locator:"台帳1行"};
const base = {id:"town", session_id:"a", reason:"旧称の確認不足", evidence};
const add = {...base, op:"add", method};
const trial = (session_id:string,outcome="helped")=>({...base,op:"trial",session_id,outcome});
const state = (...more:unknown[])=>reduceMethods([add,...more])[0];

describe("調査方法の見直し",()=>{
  it("提示と再検証を区別し、異なる2件で改善した場合だけ有効とする",()=>{
    expect(state().status).toBe("candidate");
    expect(state(trial("b")).status).toBe("testing");
    expect(state(trial("b"),trial("c"))).toMatchObject({status:"effective",helped:2});
    for (const outcome of ["neutral","hurt"]) {
      expect(state(trial("b"),trial("c"),trial("d",outcome)).status).toBe("conditional");
    }
  });
  it("自己評価の水増し、未登録、同じIDの再登録、不正な外部フィールドを拒否",()=>{
    for(const changes of [[trial("a")],[trial("b"),trial("b")],[add],[{...trial("b"),id:"other"}],
      [{...trial("b"),status:"effective"}],[{...trial("b"),reason:" "}]]){
      expect(()=>state(...changes)).toThrow();
    }
  });
  it("改訂前後の実績と廃止を区別する",()=>{
    const revise={...add,op:"revise",method:{...method,action:"地図と対照表を照合"}};
    expect(state(trial("b"),revise)).toMatchObject({status:"candidate",version:2,helped:0});
    const retired={...base,op:"retire"};
    expect(recommendations([state(retired)])).toEqual([]);
    expect(()=>state(retired,trial("c"))).toThrow();
    expect(()=>state(revise,trial("b"),revise)).toThrow();
  });
  it("多数の候補では有効な方法を優先し、条件付きは自動提示しない",()=>{
    const candidate=state(), valid=state(trial("b"),trial("c"));
    expect(recommendations([candidate,candidate,candidate,valid,state(trial("b","hurt"))])).toEqual([valid,candidate,candidate]);
    expect(recommendations([state(trial("b","neutral"))])).toEqual([]);
  });
  it("旧注釈の結果と読解の失敗点を分ける。自由記述や未評価の件数を根拠にしない",()=>{
    const entry = (trace:unknown)=>({tool:"search",cache_key:"k",trace});
    const s = {session_id:"s",entries:[entry({}),entry({search_attempt:{total:0}}),
      ...["empty","noisy","partial","failed"].map(outcome=>entry({search_attempt:{outcome,query:"非公開"}})),
      entry({decisions:[{kind:"reject",reason:"非公開"}]}),
      entry({evidence_scope:[{checked:"fulltext",body_status:"confirmed",reading:{locator:"p1",finding:"非公開"}}]})
    ]} as SessionDocument;
    const candidates=deriveCandidates(s);
    expect(candidates.map(c=>c.signal)).toEqual(["empty","noisy","partial","failed","reject","reading"]);
    expect(candidates[0]).toMatchObject({session_id:"s",evidence:{tool:"search",cache_key:"k"}});
    expect(JSON.stringify(candidates)).not.toContain("非公開");
  });
});

it("条件付き・廃止済みの方法を別IDや改訂で復活させない",()=>{
  for(const stop of [trial("b","hurt"),{...base,op:"retire"}]){
    const duplicate={...add,id:"alternate",method:{...method,action:" "+method.action}};
    expect(()=>state(stop,duplicate)).toThrow();
    const other={...duplicate,method:{...method,action:"対照地図を参照"}};
    expect(()=>state(stop,other,{...duplicate,op:"revise"})).toThrow();
    expect(()=>state(stop,other)).not.toThrow();
  }
});
it("検索の評価に紛れた読解や却下を取り出さない",()=>{
  const partial={session_id:"sample",entries:["reading","reject","toString"].map(outcome=>({
    tool:"search",cache_key:"k",trace:{search_attempt:{outcome}}
  }))} as unknown as SessionDocument;
  expect(deriveCandidates(partial)).toEqual([]);
});

it("横断検索の部分成功では未確認の検索先を切り分ける",()=>{
  const attempt={source:null,query:"架空の商業年表",purpose:"旧版の特定",total:null,
    returned_count:1,extracted_count:0,outcome:"partial",next_step:"応答したNDLの1件を検討し、停止したCiNiiは後で確認"};
  const session={session_id:"s",entries:[{tool:"jp_lit_search",cache_key:"k",
    trace:{search_attempt:attempt}}]} as unknown as SessionDocument;
  const [candidate]=deriveCandidates(session);
  expect(candidate.method.action).toContain("検索先");
  expect(candidate.method.action).not.toContain("本文");
});
