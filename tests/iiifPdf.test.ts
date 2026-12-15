import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import jpeg from "jpeg-js";
import { PDFDocument } from "pdf-lib";
import { runIiifCli } from "../src/iiif/cli.js";
import * as resources from "../src/iiif/publicResource.js";
import { parseIiifRequest } from "../src/iiif/schemas.js";

const root = "https://dl.ndl.go.jp/api/iiif/123";
const manifest_url = root + "/manifest.json";
const pdm = "https://creativecommons.org/publicdomain/mark/1.0/";
const access = {label:"Access Restrictions", value:"PDM"};
const manifest = () => ({
  "@id":manifest_url,"@type":"sc:Manifest",
  metadata:[{label:"Persistent ID",value:"info:ndljp/pid/123"},{...access}],
  license:"https://dl.ndl.go.jp/ja/help_iiif#api-terms",
  attribution:"国立国会図書館",
  sequences:[{canvases:[1,2,3].map(i=>{
    const on=root+"/canvas/"+i, id=root+"/R000000"+i;
    return {"@id":on,"@type":"sc:Canvas",width:800,height:i===3?400:1200,
      images:[{"@type":"oa:Annotation",motivation:"sc:painting",on,resource:{
        "@id":id+"/full/full/0/default.jpg","@type":"dctypes:Image",format:"image/jpeg",
        service:{"@context":"http://iiif.io/api/image/2/context.json","@id":id,
          profile:"http://iiif.io/api/image/2/level1.json"}
      }}]};
  })}]
});
let dir:string,output_dir:string;
const request = () => ({api_version:"0.1",operation:"export_pdf",manifest_url,
  first_canvas:2,last_canvas:3,width:320,output_dir,image_permission_confirmed:true});
const calls:string[]=[];
const digest=(b:Uint8Array)=>createHash("sha256").update(b).digest("hex");
function fixture(data:unknown, failure?:string) {
  const load = vi.spyOn(resources,"loadPublicResource").mockImplementation(async (url,policy)=>{
    calls.push(url);
    const image=policy.kind==="image";
    if (failure==="late" && calls.length===3) throw Error("resource HTTP 429");
    if(image && failure && /^\d+$/.test(failure)) throw Error("resource HTTP "+failure);
    const height=url.includes("R0000003") ? 160 : 480;
    let body=image ? jpeg.encode({width:320,height,data:Buffer.alloc(320*height*4,127)}).data
      : Buffer.from(JSON.stringify(data));
    if(image && failure==="corrupt") body=body.subarray(0,body.length-100);
    return {body,content_type:image?"image/jpeg":"application/json",
      receipt:{requested_url:url,final_url:url,bytes:body.length,sha256:digest(body),retrieved_at:"2026-12-15T04:00:00.000Z"}};
  });
  return load;
}
async function run(extra:object={}) {
  await writeFile(path.join(dir,"request.json"),JSON.stringify({...request(),...extra}));
  const out:string[]=[];
  const code=await runIiifCli(["--request","request.json"],{cwd:dir,stdout:s=>out.push(s),stderr:()=>{}});
  return {code,...JSON.parse(out.join(""))};
}
beforeEach(async()=>{
  calls.length=0;
  dir=await mkdtemp(path.join(tmpdir(),"iiif-pdf-"));
  output_dir=path.join(dir,"pdf");
});
afterEach(async()=>{
  vi.restoreAllMocks();
  await rm(dir,{recursive:true,force:true});
});
test("exports an inclusive range as ordered JPEG pages with source receipts",async()=>{
  const load=fixture(manifest());
  const start=Date.now();
  const {code,result,error}=await run();
  expect(code,error).toBe(0);
  expect(Date.now()-start).toBeGreaterThanOrEqual(1900);
  expect(calls).toEqual([manifest_url, root+"/R0000002/full/320,/0/default.jpg",root+"/R0000003/full/320,/0/default.jpg"]);
  expect(load.mock.calls.every(([,p])=>p.max_redirects===0)).toBe(true);
  const bytes=await readFile(result.pdf_path);
  const pdf=await PDFDocument.load(bytes);
  const sizes=pdf.getPages().map(p=>p.getWidth()/p.getHeight());
  expect(sizes).toHaveLength(2);
  expect(sizes[0]).toBeCloseTo(2/3,12);
  expect(sizes[1]).toBeCloseTo(2,12);
  const source=JSON.parse(await readFile(result.source_path,"utf8"));
  expect(source).toMatchObject({pid:"123",manifest_url,pdf_sha256:digest(bytes),
    manifest:{retrieved_at:"2026-12-15T04:00:00.000Z"},
    pages:[{canvas_index_1based:2,width:320,height:480},{canvas_index_1based:3,width:320,height:160}]});
  expect(source.pages[0].image.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(source.rights)).toContain("PDM");
},15000);
test("supports a public Presentation 3 manifest marked as public domain",async()=>{
  const base="https://archive.example/item";
  const service=base+"/image";
  fixture({id:base,type:"Manifest",rights:pdm,items:[{id:base+"/1",type:"Canvas",width:320,height:480,
    items:[{type:"AnnotationPage",items:[{type:"Annotation",motivation:"painting",target:base+"/1",body:{
      type:"Image",id:service+"/full/max/0/default.jpg",service:[{id:service,type:"ImageService3",profile:"level1"}]
    }}]}]}]});
  const r=await run({manifest_url:base,first_canvas:1,last_canvas:1});
  expect(r.code,r.error).toBe(0);
  expect(calls).toEqual([base,service+"/full/320,/0/default.jpg"]);
});
test.each(["missing","other-mark"])("NDL requires its own PDM access statement: %s",async problem=>{
  const m=manifest();
  Object.assign(m,{rights:pdm});
  if(problem==="missing")m.metadata.pop();
  else m.metadata[1].value=pdm;
  fixture(m);
  expect((await run()).ok).toBe(false);
  expect(calls).toEqual([manifest_url]);
});
test.each(["second-painting","mixed-bodies","rotated","quality","unresolved-page"])("does not silently replace a Presentation 3 painting: %s",async problem=>{
  const base="https://archive.example/item";
  const service=base+"/image";
  const target=base+"/1";
  const image={type:"Image",id:service+"/full/max/0/default.jpg",service:[{id:service,type:"ImageService3",profile:"level1"}]};
  const text={type:"TextualBody",value:"別の内容"};
  if(problem==="rotated")image.id=service+"/full/max/90/default.jpg";
  if(problem==="quality")image.id=service+"/full/max/0/gray.jpg";
  const items:unknown[]=[{type:"Annotation",motivation:"painting",target,
    body:problem==="mixed-bodies" ? [image,text] : image}];
  if(problem==="second-painting")items.push({type:"Annotation",motivation:"painting",target,body:text});
  const pages:unknown[]=[{type:"AnnotationPage",items}];
  if(problem==="unresolved-page")pages.push({id:base+"/annotations",type:"AnnotationPage"});
  fixture({id:base,type:"Manifest",rights:pdm,items:[{id:target,type:"Canvas",width:320,height:480,items:pages}]});
  expect((await run({manifest_url:base,first_canvas:1,last_canvas:1})).ok).toBe(false);
  expect(calls).toEqual([base]);
});
test.each([{first_canvas:0},{width:0},{width:4097},{image_permission_confirmed:false},
  {first_canvas:2.1},{last_canvas:0},{output_dir:"relative"},{overwrite:true},{image_permission_confirmed:undefined}])(
  "rejects malformed or unconfirmed input %#", extra=>{
    expect(()=>parseIiifRequest({...request(),...extra})).toThrow();
  }
);
test.each([{first_canvas:4},{manifest_url:manifest_url+"?token=private"},{manifest_url:"http://localhost/manifest"},
  {manifest_url:"https://dl.ndl.go.jp/pid/123"}])("no request before local checks %#",async extra=>{
  fixture(manifest());
  expect((await run(extra)).ok).toBe(false);
  expect(calls).toEqual([]);
});
test("never writes to an existing output directory",async()=>{
  fixture(manifest());
  await mkdir(output_dir);
  await writeFile(path.join(output_dir,"document.pdf"),"keep");
  expect((await run()).ok).toBe(false);
  expect(calls).toEqual([]);
  expect(await readFile(path.join(output_dir,"document.pdf"),"utf8")).toBe("keep");
});
test.each(["ooc","inlibrary","個人送信対象","館内限定","unknown","internet",""])(
  "requires explicit public domain evidence: %s",async value=>{
    const m=manifest();m.metadata[1].value=value;fixture(m);
    expect((await run()).ok).toBe(false);
    expect(calls).toEqual([manifest_url]);
  }
);
test.each(["auth","pid","different-service","rights","partial","duplicate","wrong-target","wrong-manifest","access","profile",
  "nested-access","auth-required","auth-header","annotation","private-label","missing-rights","ndl-route"])(
  "checks even the last canvas before any image downloads: %s",async problem=>{
    const m=manifest(), cs=m.sequences[0].canvases, c=cs[2], a=c.images[0], s=a.resource.service;
    if(problem==="auth")Object.assign(s,{service:[{type:"AuthCookieService1"}]});
    if(problem==="pid")m.metadata[0].value="info:ndljp/pid/555";
    if(problem==="different-service")s["@id"]=root.replace("123","321")+"/R0000003";
    if(problem==="rights")Object.assign(a.resource,{rights:"In Copyright"});
    if(problem==="partial")a.on+="#xywh=1,2,3,4";
    if(problem==="duplicate")c.images=cs[1].images.map(img=>({...img,on:c["@id"]}));
    if(problem==="wrong-target")a.resource["@id"]="https://elsewhere.example/image.jpg";
    if(problem==="wrong-manifest")m["@id"]=root+"/other";
    if(problem==="access")Object.assign(c,{metadata:[{label:"公開範囲",value:"図書館送信"}]});
    if(problem==="profile")s.profile="level0";
    if(problem==="nested-access")Object.assign(s,{accessRights:"inlibrary"});
    if(problem==="auth-required")Object.assign(c,{requiresAuthentication:true});
    if(problem==="auth-header")Object.assign(c,{metadata:[{label:"link",value:"https://example.org/?access_token=placeholder"}]});
    if(problem==="annotation")a.motivation="commenting";
    if(problem==="private-label")Object.assign(c,{metadata:[{label:"閲覧制限",value:"個人送信対象"}]});
    if(problem==="missing-rights")m.metadata.pop();
    if(problem==="ndl-route") {
      s["@id"]=root+"/manifest";
      a.resource["@id"]=s["@id"]+"/full/full/0/default.jpg";
    }
    fixture(m);
    expect((await run()).ok).toBe(false);
    expect(calls).toEqual([manifest_url]);
  }
);
test.each(["401","403","429","503","corrupt"])("stops without retry or partial PDF: %s",async failure=>{
  fixture(manifest(),failure);
  const r=await run();
  expect(r.ok).toBe(false);
  expect(calls).toHaveLength(2);
  expect(await readdir(output_dir)).toEqual(["failure.json"]);
  const log=JSON.parse(await readFile(path.join(output_dir,"failure.json"),"utf8"));
  expect(log.failed_canvas).toBe(2);
  if(failure!=="corrupt")expect(r.error).toContain(failure);
});
test("stops at a range outside the manifest",async()=>{
  fixture(manifest());
  expect((await run({last_canvas:4})).ok).toBe(false);
  expect(calls).toEqual([manifest_url]);
});
test("a late 429 leaves only a failure receipt with the first completed page",async()=>{
  fixture(manifest(),"late");
  const r=await run();
  expect(r.code).toBe(4);
  expect(r.error).toContain("429");
  expect(calls).toHaveLength(3);
  expect(await readdir(output_dir)).toEqual(["failure.json"]);
  expect(JSON.parse(await readFile(path.join(output_dir,"failure.json"),"utf8")))
    .toMatchObject({failed_canvas:3,http_status:429,completed_images:1});
},15000);
