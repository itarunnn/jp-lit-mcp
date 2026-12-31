import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, readdirSync, symlinkSync } from "node:fs";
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
