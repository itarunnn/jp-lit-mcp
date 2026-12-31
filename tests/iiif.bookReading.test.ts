import {afterEach,expect,it,vi} from "vitest";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {makeBookRun} from "./fixtures/iiif/bookRun.js";
import {literaryInput} from "./fixtures/iiif/literary.js";
import {digest} from "./fixtures/iiif/ocr.js";
import {runIiifCli} from "../src/iiif/cli.js";
import {applyBookProfile} from "../src/iiif/bookStructureProfiles.js";
import {exportBookStructure} from "../src/iiif/bookStructureTei.js";
import {structureFingerprint} from "../src/iiif/bookStructureSchemas.js";
import {reviewBookStructure} from "../src/iiif/bookStructureReview.js";

// 大容量の成果物を丸ごと再読できない環境でもハッシュを算出できること。
vi.mock("node:fs/promises",async importOriginal=>{
  const fs=await importOriginal<typeof import("node:fs/promises")>();
  return {...fs,readFile:(file:string,...args:unknown[])=>{
    if(String(file).endsWith("book.epub"))throw Error("EPUB全体の一括読込を検出");
    return (fs.readFile as Function)(file,...args);
  }};
});

const dirs:string[]=[];
afterEach(async()=>{for(const d of dirs.splice(0))await rm(d,{recursive:true,force:true});});
async function setup(){
  const dir=await mkdtemp(path.join(tmpdir(),"文学 試験-"));dirs.push(dir);
  const image_path=path.join(dir,"input.png");
  const bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64");
  await writeFile(image_path,bytes);
  const b=applyBookProfile(literaryInput([["第一章　雪",130],["𠮷　<雪>&",115],["（幕）",90],["空",-1]]),"drama");
  Object.assign(b.pages[0],{image_path,image_sha256:digest(bytes)});
  b.pages.push({...b.pages[0],page_id:"gap",sequence_index:2,printed_label:"二",coverage:"ocr_failed",text_id:null,image_path:null,image_sha256:null,image_width:null,image_height:null,canvas_xywh:null});
  const structure_path=path.join(dir,"structure.json"),data=JSON.stringify(b);
  await writeFile(structure_path,data);
  return {dir,b,source:{structure_path,expected_sha256:digest(data)}};
}

it("builds literary OCR and exports a Markdown edition with working facsimile links via the CLI",async()=>{
  const {dir}=await setup(),f=await makeBookRun(dir);
  const cli=async(input:object)=>{
    const file=path.join(dir,"request.json");let stdout="";
    await writeFile(file,JSON.stringify({api_version:"0.1",...input}));
    const code=await runIiifCli(["--request",file],{cwd:dir,stdout:s=>{stdout+=s;},stderr:()=>{}});
    expect(code,stdout).toBe(0);
    return JSON.parse(stdout).result;
  };
  const built=await cli({toc_titles:["圖一 花の圖","続編"],operation:"build_book_structure",profile:"literary",literary_mode:"verse",text_ids:[f.textId],workspace_path:f.workspacePath,output_dir:path.join(dir,"build")});
  const out=await cli({operation:"export_book_structure",structure_path:built.structure_path,expected_sha256:built.structure_sha256,
    format:"markdown",title:"試験",output_dir:path.join(dir,"md")});
  const md=await readFile(out.output_path,"utf8");
  expect(md.match(/本文。圖一を見よ。/g)).toHaveLength(1);
  expect(md).toContain("## 圖一　花の圖");
  expect(md).toContain("[圖一　花の圖](#u1)");
  expect(out.diagnostics).toContain("unmatched_toc:続編");
  expect(md).toContain("source-1.html#u2");
  const facs=await readFile(path.join(dir,"md","source-1.html"),"utf8");
  expect(facs).toContain('id="u2"');
  expect(facs).toContain('href="book.md#u2"');
  expect(facs).toContain('href="book.md#p1"');
  expect(md).toContain('id="p1"');
  expect(md).toContain('id="u2"');
  expect(facs).toContain('x="130" y="10"');
  const provenance=JSON.parse(await readFile(out.provenance_path,"utf8"));
  for(const a of provenance.artifacts)expect(digest(await readFile(path.join(dir,"md",a.path)))).toBe(a.sha256);
});

it("renders a missing-page label as text even if it contains Markdown image syntax",async()=>{
  const {dir,b,source}=await setup();
  b.pages[1].printed_label="![図](https://example.org/i)";
  const data=JSON.stringify(b);
  await writeFile(source.structure_path,data);
  const out=await exportBookStructure({...source,expected_sha256:digest(data),format:"markdown",output_dir:path.join(dir,"md")});
  expect(await readFile(out.output_path,"utf8")).not.toContain("![図](");
});
it("keeps speaker spacing and verse indentation out of Markdown code blocks",async()=>{
  const {dir,b,source}=await setup();
  const changed=applyBookProfile(literaryInput([["甲  行く。",130],["    幕。",100]]),"drama");
  changed.pages=b.pages;
  const data=JSON.stringify(changed);
  await writeFile(source.structure_path,data);
  const out=await exportBookStructure({...source,expected_sha256:digest(data),format:"markdown",output_dir:path.join(dir,"md")});
  const md=await readFile(out.output_path,"utf8");
  expect(md).toContain("**甲**&#160;&#160;行く。");
  expect(md).not.toContain("\n    幕。");
});
it("rejects a same-page source swap before writing a reading edition",async()=>{
  const {dir,b,source}=await setup();
  const [heading,speech]=b.units;
  [heading.region_ids,speech.region_ids]=[speech.region_ids,heading.region_ids];
  const data=JSON.stringify(b),output_dir=path.join(dir,"swapped");
  await writeFile(source.structure_path,data);
  await expect(exportBookStructure({...source,expected_sha256:digest(data),format:"markdown",output_dir}))
    .rejects.toThrow(/原行.*領域/);
  await expect(readFile(path.join(output_dir,"structure.json"))).rejects.toMatchObject({code:"ENOENT"});
});

it("rejects a snapshot with an omitted OCR line",async()=>{
  const {dir,b,source}=await setup();
  b.units.pop(); b.relations.pop();
  const data=JSON.stringify(b);
  await writeFile(source.structure_path,data);
  await expect(exportBookStructure({...source,expected_sha256:digest(data),format:"epub",output_dir:path.join(dir,"lost")})).rejects.toThrow(/原行/);
});

it("uses reviewed text, escapes Markdown, and records missing and unlocated sources",async()=>{
  const {dir,b,source}=await setup(),field=b.units[1].fields[1];
  const revised=await reviewBookStructure({...source,output_dir:path.join(dir,"review"),decisions:[{subject_id:field.field_id,subject_sha256:structureFingerprint(field),
    aspect:"transcription",replacement_text:"　<script>![x](https://example.org)",result:"needs_review",actor:{kind:"human",name:"本人"},note:"再確認"}]});
  const args={structure_path:revised.structure_path,expected_sha256:revised.structure_sha256,format:"markdown" as const,output_dir:path.join(dir,"md")};
  const out=await exportBookStructure(args),md=await readFile(out.output_path,"utf8");
  expect(md).not.toContain("<script>");
  expect(md).not.toContain("![x]");
  expect(md).toContain("script");
  expect(md).toContain("ocr_failed");
  expect(md).toContain("空");
  expect(md).toContain("座標なし");
  await expect(exportBookStructure(args)).rejects.toThrow();
});

it.each(["markdown","tei","sqlite"] as const)("rejects EPUB writing mode for %s before writing output",async format=>{
  const {dir,source}=await setup(),output_dir=path.join(dir,"other");
  await expect(exportBookStructure({...source,format,writing_mode:"horizontal-tb",output_dir})).rejects.toThrow(/writing_mode.*EPUB/);
  await expect(readFile(path.join(output_dir,"structure.json"))).rejects.toMatchObject({code:"ENOENT"});
});

it("keeps one text and source index across distinct horizontal and vertical editions",async()=>{
  const {dir,source}=await setup();
  const ids:string[]=[];
  for(const writing_mode of [undefined,"vertical-rl","horizontal-tb"] as const){
    const output_dir=path.join(dir,writing_mode??"default");
    const result=await exportBookStructure({...source,format:"epub",...(writing_mode?{writing_mode}:{}),output_dir});
    const opf=await readFile(path.join(output_dir,"EPUB","package.opf"),"utf8");
    ids.push(opf.match(/<dc:identifier[^>]*>([^<]+)</)![1]);
    expect(JSON.parse(await readFile(result.provenance_path,"utf8")).writing_mode).toBe(writing_mode??"vertical-rl");
    if(writing_mode)for(const file of ["reading-index.json","EPUB/book.xhtml","EPUB/nav.xhtml","EPUB/source-1.xhtml"]){
      expect(await readFile(path.join(output_dir,file),"utf8")).toBe(await readFile(path.join(dir,"default",file),"utf8"));
    }
  }
  expect(ids[0]).toEqual(ids[1]);
  expect(ids[0]).not.toEqual(ids[2]);
},60000);

it.each([[undefined,"vertical-rl","rtl"],["horizontal-tb","horizontal-tb","ltr"]] as const)(
  "writes EPUB with writing_mode %s, matching spine and working links",async(writing_mode,cssMode,direction)=>{
  const {dir,source}=await setup();
  const out=await exportBookStructure({...source,format:"epub",...(writing_mode?{writing_mode}:{}),title:"雪 & 風",author:"試験者",output_dir:path.join(dir,"epub")});
  const fs=await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  expect(out.output_sha256).toBe(digest(await fs.readFile(out.output_path)));
  const check=String.raw`import sys,zipfile,xml.etree.ElementTree as ET
from pathlib import PurePosixPath
z=zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
assert z.infolist()[0].filename=='mimetype' and not z.infolist()[0].compress_type
assert z.read('mimetype')==b'application/epub+zip'
assert not any(s.endswith('.json') for s in z.namelist())
files={n:ET.fromstring(z.read(n)) for n in z.namelist() if n.endswith(('.xml','.xhtml','.opf'))}
opf=files['EPUB/package.opf']
assert opf.find('{*}spine').get('page-progression-direction')==sys.argv[3]
assert opf.find('.//{*}title').text=='雪 & 風'
assert opf.find('.//{*}creator').text=='試験者'
css=z.read('EPUB/book.css').decode().split('}',1)[0]
assert 'html {' in css and ' writing-mode: '+sys.argv[2]+';' in css and '-epub-writing-mode: '+sys.argv[2]+';' in css
assert '第一章' in ''.join(files['EPUB/nav.xhtml'].itertext())
body=''.join(files['EPUB/book.xhtml'].itertext())
assert body.count('𠮷')==1 and '<雪>&' in body and '（幕）' in body and '個人送信' not in body
assert any('source-1.xhtml#' in a.get('href','') for a in files['EPUB/book.xhtml'].iter())
for n,tree in files.items():
 for el in tree.iter():
  for key,value in el.attrib.items():
   if key.split('}')[-1] in ('href','src'):
    file,_,anchor=value.partition('#')
    target=str(PurePosixPath(n).parent/file) if file else n
    assert target in z.namelist(),target
    if anchor: assert any(x.get('id')==anchor for x in files[target].iter()),value
`;
  await promisify(execFile)("uv",["run","--quiet","--directory",path.resolve("packages/book-structure"),"--frozen","--inexact","python","-X","utf8","-c",check,out.output_path,cssMode,direction],{windowsHide:true,timeout:60000});
},60000);
