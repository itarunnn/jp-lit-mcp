import { it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, readdirSync, writeFileSync, symlinkSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createSessionStore } from "../src/lib/persistence/sessionStore.js";
import { createMethodTools } from "../src/tools/jpLitMethods.js";

const roots:string[]=[];
function setup(){
  const root=mkdtempSync(join(tmpdir(),"methods-"));
  roots.push(root);
  const sessions=createSessionStore(root);
  const api=createMethodTools(sessions,root);
  return {root,sessions,...api};
}
afterEach(()=>{for(const dir of roots.splice(0)) rmSync(dir,{recursive:true,force:true});});
const scope={project:"local",task:"dialects"};
const request={mode:"methods",scope};
const ref={tool:"jp_lit_search",cache_key:"sha256-"+"a".repeat(64)};
async function prepare(store:ReturnType<typeof createSessionStore>){
  const {session_id}=await store.startSession({});
  await store.appendEntry({...ref, input:{},result_ref:ref,selected_items:[],notes:[],
    trace:{decisions:[],evidence_scope:[],search_attempt:{source:null,query:"港",purpose:"調査",total:0,returned_count:0,extracted_count:0,outcome:"empty"}}},session_id);
  return session_id;
}

it("セッションの経験を取り出し、再起動して別の調査で試す。全履歴は明示時に返す",async()=>{
  const {root,sessions,review,record}=setup();
  const session_id=await prepare(sessions);
  const first=(await review({...request,session_id})).structuredContent;
  expect(first.candidates[0].signal).toBe("empty");
  const {method,evidence}=first.candidates[0];
  const event={op:"add",id:"m",method,session_id,evidence,reason:"語が多い"};
  await expect(record({...request,event,expected_revision:1})).rejects.toThrow();
  const race=await Promise.allSettled([1,2].map(()=>record({...request,event,expected_revision:0})));
  expect(race.filter(x=>x.status==="fulfilled")).toHaveLength(1);
  const next=createMethodTools(createSessionStore(root),root);
  const current=(await next.review(request)).structuredContent;
  expect(current.suggestions[0].method).toEqual(method);
  expect(current.history).toBeUndefined();
  const trial={...event,op:"trial",method:undefined,session_id:await prepare(sessions),outcome:"neutral",reason:"同じ資料"};
  await next.record({...request,event:JSON.parse(JSON.stringify(trial)),expected_revision:1});
  const report=(await next.review({...request,include_history:true,session_id})).structuredContent;
  expect(report.history).toHaveLength(2);
  expect(report.methods[0].status).toBe("conditional");
  expect(report.candidates).toEqual([]);
  expect(report.suggestions).toEqual([]);
  for(const separate of [{...scope,project:"else"},{...scope,task:"other"},{...scope,period:"明治"}]){
    expect((await review({...request,scope:separate})).structuredContent.revision).toBe(0);
  }
});
it("範囲限定時はセッションや台帳を読まず、参照先のない観察を書かない",async()=>{
  const {root,sessions,review,record}=setup();
  const r=await review({mode:"restricted",scope,session_id:"missing"});
  expect(r.structuredContent.suggestions).toEqual([]);
  expect(readdirSync(root)).toEqual([]);
  const session_id=await prepare(sessions);
  const event={op:"add",session_id,id:"k",method:{condition:"A",action:"B",exception:"C"},
    reason:"根拠",evidence:{...ref,locator:"検索結果",tool:"unrelated"}};
  await expect(record({...request,expected_revision:0,event})).rejects.toThrow();
  await expect(record({...request,mode:"off",expected_revision:0,event})).rejects.toThrow();
  expect((await review(request)).structuredContent.revision).toBe(0);
});
it("保存先のリンクと壊れた台帳を上書きしない",async()=>{
  const {root,review}=setup();
  const dir=join(root,".cache","jp-lit-mcp");
  mkdirSync(dir,{recursive:true});
  symlinkSync(root,join(dir,"methods"),"junction");
  await expect(review(request)).rejects.toThrow();
  const other=setup();
  const id=await prepare(other.sessions);
  const {method,evidence}=(await other.review({...request,session_id:id})).structuredContent.candidates[0];
  await other.record({...request,expected_revision:0,event:{id:"x",method,evidence,op:"add",session_id:id,reason:"a"}});
  const store=join(other.root,".cache","jp-lit-mcp","methods");
  const sub=join(store,readdirSync(store)[0]);
  writeFileSync(join(sub,readdirSync(sub)[0]),"{}");
  await expect(other.review(request)).rejects.toThrow();
});
