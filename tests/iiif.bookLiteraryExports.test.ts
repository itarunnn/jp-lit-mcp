import {afterEach,expect,it} from "vitest";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {literaryInput} from "./fixtures/iiif/literary.js";
import {digest} from "./fixtures/iiif/ocr.js";
import {applyBookProfile} from "../src/iiif/bookStructureProfiles.js";
import {exportBookStructure} from "../src/iiif/bookStructureTei.js";
import type {BookStructure} from "../src/iiif/bookStructureSchemas.js";

const dirs:string[]=[];
afterEach(async()=>{for(const d of dirs.splice(0))await rm(d,{recursive:true,force:true});});
async function setup(){
  const dir=await mkdtemp(path.join(tmpdir(),"literary-"));dirs.push(dir);
  async function part(b:BookStructure){
    const image=path.join(dir,b.structure_id+".png"),structure_path=path.join(dir,b.structure_id+".json");
    await writeFile(image,"fixture");
    for(const page of b.pages)if(page.coverage==="ready")Object.assign(page,{image_path:image,image_sha256:digest("fixture")});
    const data=JSON.stringify(b);
    await writeFile(structure_path,data);
    return {structure_path,expected_sha256:digest(data)};
  }
  const first=await part(applyBookProfile(literaryInput([["第一幕",130],["甲　待て。",105],["（退場）",85]]),"drama"));
  return {dir,first,part};
}
const run=(...args:string[])=>promisify(execFile)("uv",["run","--quiet","--directory",path.resolve("packages/book-structure"),"--frozen","--inexact","python",...args],{windowsHide:true,timeout:60000});

it("exports multi-part drama and verse to valid TEI and queryable SQLite",async()=>{
  const {dir,first,part}=await setup();
  const poem=applyBookProfile(literaryInput([["明日の",120],["空へ",100]],3),"verse");
  poem.pages.push({...poem.pages[0],sequence_index:2,page_id:"gap",coverage:"ocr_failed",text_id:null,image_path:null,image_sha256:null,canvas_xywh:null,image_width:null,image_height:null});
  const second=await part(poem);
  const third=await part(applyBookProfile(literaryInput([["翌朝。",120]],4)));
  const args={...first,additional_structures:[second,third]};
  const tei=await exportBookStructure({...args,format:"tei",output_dir:path.join(dir,"tei")});
  const xml=await readFile(tei.output_path,"utf8");
  for(const tag of ["sp","speaker","stage","lg","l","p"])expect(xml).toContain("<"+tag+" xml:id=");
  expect(xml).toContain('type="ocr_failed"');
  expect(JSON.parse(await readFile(tei.provenance_path,"utf8")).source_structures).toEqual([first,second,third]);
  await run("-m","book_structure.validate","--input",tei.output_path,"--schema",path.resolve("packages/book-structure/tests/fixtures/tei_all.rng"));
  const db=await exportBookStructure({...args,format:"sqlite",output_dir:path.join(dir,"db")});
  const sql="SELECT kind,role,raw_text FROM units JOIN fields USING(unit_id) WHERE role IN ('speaker','verse_line') ORDER BY fields.rowid";
  const {stdout}=await run("-c","import sys,sqlite3,json;print(json.dumps(sqlite3.connect(sys.argv[1]).execute(sys.argv[2]).fetchall()))",db.output_path,sql);
  expect(JSON.parse(stdout)).toEqual([["speech","speaker","甲"],["stanza","verse_line","明日の"],["stanza","verse_line","空へ"]]);
},60000);

it.each([false,true])("orders both TEI text layers by printed sequence when input order differs (multi=%s)",async multi=>{
  const {dir,part}=await setup();
  const a=literaryInput([["二頁目",100]],2),b=literaryInput([["一頁目",130],["一頁続き",110]],1);
  a.pages.push(...b.pages);a.lines.push(...b.lines);a.regions.push(...b.regions);a.spans.push(...b.spans);a.units.push(...b.units);
  const first=await part(applyBookProfile(a));
  const additional_structures=multi?[await part(applyBookProfile(literaryInput([["三頁目",100]],3)))]:[];
  const out=await exportBookStructure({...first,additional_structures,format:"tei",output_dir:path.join(dir,"ordered")});
  const xml=await readFile(out.output_path,"utf8");
  expect(xml.indexOf("一頁目")).toBeLessThan(xml.indexOf("一頁続き"));
  expect(xml.indexOf("一頁続き")).toBeLessThan(xml.indexOf("二頁目"));
  expect(xml.lastIndexOf("一頁続き")).toBeLessThan(xml.lastIndexOf("二頁目"));
  expect(xml.indexOf("https://example.org/c1")).toBeLessThan(xml.indexOf("https://example.org/c2"));
});
it("rejects repeated OCR candidates across blank parts even with distinct page IDs",async()=>{
  const {dir,part}=await setup();
  const a=applyBookProfile(literaryInput([],2)),b=applyBookProfile(literaryInput([],3));
  b.pages[0].text_id=a.pages[0].text_id;
  const output_dir=path.join(dir,"duplicate");
  await expect(exportBookStructure({...await part(a),additional_structures:[await part(b)],format:"tei",output_dir}))
    .rejects.toThrow(/OCR候補.*重複/);
  await expect(readFile(path.join(output_dir,"structure.json"))).rejects.toMatchObject({code:"ENOENT"});
});

it.each(["different","overlap","tampered"])("rejects %s parts before creating output",async mode=>{
  const {dir,first,part}=await setup();
  const b=applyBookProfile(literaryInput([["別の本文",100]],2));
  if(mode==="different")b.document_id="other";
  if(mode==="overlap")b.pages[0].sequence_index=1;
  const second=await part(b);
  if(mode==="tampered")await writeFile(second.structure_path,"{}");
  await expect(exportBookStructure({...first,additional_structures:[second],format:"tei",output_dir:path.join(dir,"out")})).rejects.toThrow(/分冊|hash/);
  await expect(readFile(path.join(dir,"out","structure.json"))).rejects.toMatchObject({code:"ENOENT"});
});
