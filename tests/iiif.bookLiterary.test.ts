import {expect,it} from "vitest";
import {literaryInput} from "./fixtures/iiif/literary.js";
import {applyBookProfile} from "../src/iiif/bookStructureProfiles.js";

it("keeps front matter and every OCR character including unlocated and horizontal text",()=>{
  const source=literaryInput([["目次",130,10,7],["第一章　出発",120],["街の",105],["灯。",90],["朝。",75,22,150],["ふりがな",-1]]);
  const b=applyBookProfile(source);
  expect(b.units.map(u=>u.kind)).toEqual(["text","heading","paragraph","paragraph","text"]);
  expect(b.units.flatMap(u=>u.fields.map(f=>f.text)).join("")).toBe("目次第一章　出発街の灯。朝。ふりがな");
  expect(b.lines).toEqual(source.lines);
  expect(b.units[2].region_ids).toEqual(["r1-2","r1-3"]);
  expect(b.diagnostics.some(s=>s.includes("unlocated"))).toBe(true);
});

it("recognizes stanza gaps and retains all verse lines",()=>{
  const b=applyBookProfile(literaryInput([["花",130,10,50],["降る",115,10,70],["窓辺",80,10,60],["遠い明日の空",65]]));
  expect(b.units.map(u=>[u.kind,u.fields.map(f=>f.text)])).toEqual([["stanza",["花","降る"]],["stanza",["窓辺","遠い明日の空"]]]);
});
it("recognizes speakers, hanging lines and stage directions without losing spaces or Unicode",()=>{
  const b=applyBookProfile(literaryInput([["𠮷　行く",130],["よ。",115,20,160],["（暗転）",100,35,50],["乙　待て。",85],["𠮷　何だ。",70]]));
  expect(b.units.map(u=>u.kind)).toEqual(["speech","stage","speech","speech"]);
  expect(b.units[0].fields.map(f=>[f.role,f.text])).toEqual([["speaker","𠮷"],["dialogue","　行く"],["dialogue","よ。"]]);
  expect(b.spans.find(s=>s.span_id===b.units[0].fields[0].span_ids[0])?.range_cp).toEqual([0,1]);
});
it("respects forced verse on a short excerpt, isolating unlocated lines",()=>{
  const b=applyBookProfile(literaryInput([["風。",125],["欄外",-1],["空。",95]]),"verse");
  expect(b.units.map(u=>u.kind)).toEqual(["stanza","text","stanza"]);
});
it("keeps all 144 body lines even when the first two frames start mid-paragraph",()=>{
  const b=literaryInput([]);
  b.pages=[];
  for(let i=1;i<=6;i++){
    const p=literaryInput(Array.from({length:24},(_,j)=>["原文"+i+"行"+j,130-j*5]),i);
    b.pages.push(...p.pages); b.regions.push(...p.regions);b.units.push(...p.units);b.lines.push(...p.lines);b.spans.push(...p.spans);
  }
  const result=applyBookProfile(b);
  expect(result.units.flatMap(u=>u.fields.map(f=>f.text))).toEqual(b.lines.map(l=>l.raw_text));
  expect(result.units).toHaveLength(6);
});
