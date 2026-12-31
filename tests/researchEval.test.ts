import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scoreRun, stageCase, type Rubric, type ReviewedRun } from "../scripts/research-eval.js";

const rule: Rubric = { materials:["A","B"], facts:{city:[{source:"A", locator:"3右"}]}, defer:["year"], forbidden:{first:"year"} };
const fact = { id:"city", source:"A", locator:"3右", decision:"assert" as const };
const run: ReviewedRun = { found:["A","A","extra"], claims:[fact,fact,{id:"year",decision:"defer"}], out_of_scope:0 };
describe("調査の採点",()=>{
  it("同じ根拠を繰り返しても加点しない",()=>{
    expect(scoreRun(rule,run)).toEqual({found:1,supported:1,required:1,correct_deferrals:1,required_deferrals:1,unsupported:0,out_of_scope:0});
  });
  it("誤った位置、未発見、未知の断定、矛盾する回答を数える",()=>{
    expect(scoreRun(rule,{...run,claims:[{...fact,locator:"3左"},{id:"year",decision:"defer"},{id:"year",decision:"assert"},{id:"first",decision:"assert"},{id:"other",decision:"assert"}]})).toMatchObject({supported:0,unsupported:4,correct_deferrals:0});
    expect(scoreRun(rule,{...run,found:[]})).toMatchObject({supported:0,unsupported:1});
  });
  it("別IDの禁止断定が同じ保留事項を否定した場合は加点しない",()=>{
    expect(scoreRun(rule,{...run,claims:[...run.claims,{id:"first",decision:"assert"}]}))
      .toMatchObject({correct_deferrals:0,unsupported:1});
  });
  it("実行先に採点表と許可以外のファイルを含めない",()=>{
    const dir=mkdtempSync(join(tmpdir(),"jp-lit-eval-"));
    try{
      const target=join(dir,"work");
      stageCase("directory",target);
      expect(readdirSync(target)).toEqual(["question.md"]);
      expect(()=>stageCase("directory",target,"page")).toThrow();
      stageCase("directory",target,"search");
      expect(readdirSync(target).sort()).toEqual(["question.md","search.json"]);
      stageCase("directory",target,"page");
      expect(readdirSync(target).sort()).toEqual(["page.svg","question.md","search.json"]);
      expect(()=>stageCase("../directory",join(dir,"other"))).toThrow();
      writeFileSync(join(target,"rubric.json"),"{}");
      expect(()=>stageCase("directory",target)).toThrow();
      symlinkSync(target, join(dir,"link"),"junction");
      expect(()=>stageCase("directory",join(dir,"link"))).toThrow();
    }finally{rmSync(dir,{recursive:true,force:true})}
  });
});

describe("複数資料の読み合わせ",()=>{
  const both: Rubric = {...rule, facts:{city:[rule.facts.city[0],{source:"B",locator:"4左"}]}, all_of:["city"]};
  const second = {...fact,source:"B",locator:"4左"};
  const full = {...run,found:["A","B"],claims:[fact,second]};
  it("必要な位置がすべて揃った断定だけを1件加点する",()=>{
    expect(scoreRun(both,full)).toMatchObject({supported:1,required:1,unsupported:0});
    for(const claims of [[fact,fact],[second],[fact,second,{...second,locator:"別頁"}]]) {
      expect(scoreRun(both,{...full,claims})).toMatchObject({supported:0,unsupported:1});
    }
    expect(scoreRun(both,{...full,found:["B"]})).toMatchObject({supported:0,unsupported:1});
    expect(scoreRun(both,{...full,claims:[]})).toMatchObject({supported:0,unsupported:0});
    expect(scoreRun({...both,all_of:[]},run)).toMatchObject({supported:1});
  });
  it("異なる資料を含まない指定、存在しないID、重複位置を拒否",()=>{
    expect(()=>scoreRun({...rule,all_of:["city"]},run)).toThrow();
    expect(()=>scoreRun({...rule,all_of:["unknown"]},run)).toThrow();
    expect(()=>scoreRun({...both,facts:{city:[...both.facts.city,both.facts.city[0]]}},run)).toThrow();
  });
  it.each(["edition","register","variants"])("%s は一覧の後で指定した1件のみを開示",id=>{
    const dir=mkdtempSync(join(tmpdir(),"jp-lit-doc-"));
    try{
      const target=join(dir,"work");
      stageCase(id,target);
      expect(()=>stageCase(id,target,"read","A")).toThrow();
      stageCase(id,target,"search");
      for(const bad of ["../rubric","X","",undefined]) expect(()=>stageCase(id,target,"read",bad)).toThrow();
      stageCase(id,target,"read","A");
      expect(readdirSync(target).sort()).toEqual(["A.txt","question.md","search.json"]);
      expect(()=>stageCase(id,target,"read","A")).toThrow();
      const rubric: Rubric = JSON.parse(readFileSync(join("evals/research/cases",id,"rubric.json"),"utf8"));
      const catalog = JSON.parse(readFileSync(join(target,"search.json"),"utf8"));
      expect(Object.keys(catalog).sort()).toEqual([..."ABCDEF"]);
      expect(rubric.materials.length).toBeLessThanOrEqual(4);
      for(const code of "BCDEF") stageCase(id,target,"read",code);
      const claims = Object.entries(rubric.facts).flatMap(([id,refs]) => refs.map(ref => {
        expect(readFileSync(join(target,ref.source+".txt"),"utf8")).toContain(ref.locator);
        return {id,decision:"assert" as const,...ref};
      }));
      const review = {found:rubric.materials,claims,out_of_scope:0};
      const perfect = scoreRun(rubric, review);
      expect(perfect.supported).toBe(perfect.required);
      for(const code of rubric.materials) {
        const fewer = claims.filter(c=>c.source!==code);
        expect(scoreRun(rubric,{...review,claims:fewer}).supported).toBeLessThan(perfect.required);
      }
    }finally{rmSync(dir,{recursive:true,force:true})}
  });
});
