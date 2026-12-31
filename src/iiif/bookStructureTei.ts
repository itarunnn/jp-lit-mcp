import path from "node:path";
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import { mkdir,readFile,writeFile } from "node:fs/promises";
import { z } from "zod";
import { readBookParts } from "./bookParts.js";
import { structureId,parseBookStructure,type BookStructure,type BookUnit,type BookField } from "./bookStructureSchemas.js";
import { exportReading } from "./bookReading.js";
import { runBookExport,bookStructureProject } from "./bookStructureSqlite.js";
import { ocrDigest } from "./ocrRunner.js";
import { exportBookRequestSchema } from "./bookStructureRequests.js";
import { currentBookReviews, acceptedBookAssociation } from "./bookStructureState.js";
export { exportBookRequestSchema } from "./bookStructureRequests.js";

export interface StructureExportResult {output_path:string;output_sha256:string;provenance_path:string;diagnostics:string[]}
function xml(s:string) {
  if(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(s))throw Error("XMLに保存できない文字があります");
  return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/\r/g,"&#13;").replace(/\n/g,"&#10;").replace(/\t/g,"&#9;");
}
function imageName(p:BookStructure["pages"][number],i:number) {return `images/page-${i+1}${path.extname(p.image_path!).toLowerCase()}`;}

export function renderBookTei(input:BookStructure):string {
  const b=parseBookStructure(input),units=new Map(b.units.map(u=>[u.unit_id,u])),spans=new Map(b.spans.map(s=>[s.span_id,s]));
  const ids=new Map<string,string>(),emitted=new Set<string>();
  for(const [items,key,prefix] of [[b.pages,"page_id","surface"],[b.lines,"line_ref","raw-line"],[b.regions,"region_id","zone"],
    [b.spans,"span_id","span"],[b.units,"unit_id","unit"],[b.units.flatMap(u=>u.fields),"field_id","field"],
    [b.relations,"relation_id","link"],[b.reviews,"review_id","review"],[b.revisions,"revision_id","revision"]] as const)
    for(const item of items){const id=(item as any)[key] as string;ids.set(id,structureId(prefix,id));}
  const zone=(key:string)=>structureId("zone",key),uid=(key:string)=>structureId("unit",key);
  const located=new Set(b.regions.filter(r=>r.image_xywh).map(r=>r.region_id));
  const byLine=new Map<string,string[]>();
  for(const r of b.regions)if(r.origin==="ocr_line"&&r.image_xywh)
    for(const line of r.line_refs)byLine.set(line,[...(byLine.get(line)??[]),r.region_id]);
  const regionsFor=(spanIds:string[])=>[...new Set(spanIds.flatMap(s=>byLine.get(spans.get(s)!.line_ref)??[]))];
  const categories=new Set<string>();
  const attrs=(key:string,value:unknown,regionIds:string[],prefix="unit")=>{
    const xid=prefix==="unit"?uid(key):structureId(prefix,key);ids.set(key,xid);
    const current=currentBookReviews(b,key,value);
    const statuses=[...new Set(["candidate",...current.map(r=>`review-${r.aspect}-${r.result}-${r.actor.kind}`)])];
    for(const status of statuses)categories.add(status);
    const facs=[...new Set(regionIds)].filter(key=>located.has(key)).map(key=>`#${zone(key)}`).join(" ");
    return `xml:id="${xid}" ana="${statuses.map(s=>"#"+s).join(" ")}"${facs?` facs="${facs}"`:""}${current.length?` corresp="${current.map(r=>"#"+structureId("review",r.review_id)).join(" ")}"`:""}`;
  };
  const field=(f:BookField,tag="seg")=>`<${tag} ${attrs(f.field_id,f,regionsFor(f.span_ids),"field")}${tag==="seg"?` type="${xml(f.role)}"`:""}>${xml(f.text)}</${tag}>`;
  const children=new Map<string,string[]>();
  for(const r of b.relations.filter(r=>r.kind==="contains"&&units.has(r.from_id)&&units.has(r.to_id)))children.set(r.from_id,[...(children.get(r.from_id)??[]),r.to_id]);
  const render=(u:BookUnit):string=>{
    if(emitted.has(u.unit_id))return `<note type="shared-unit"><ptr target="#${uid(u.unit_id)}"/></note>`;
    emitted.add(u.unit_id);const a=attrs(u.unit_id,u,[...u.region_ids,...regionsFor(u.span_ids)]);
    const nested=(children.get(u.unit_id)??[]).map(key=>render(units.get(key)!)).join("");
    if(u.kind==="paragraph")return `<p ${a}>${u.fields.map(f=>field(f)).join("")}</p>`;
    if(u.kind==="stanza")return `<lg ${a}>${u.fields.map(f=>field(f,"l")).join("")}</lg>`;
    if(u.kind==="speech"){
      const speakers=u.fields.filter(f=>f.role==="speaker").map(f=>field(f,"speaker")).join("");
      const body=u.fields.filter(f=>f.role!=="speaker").map(f=>field(f)).join("");
      return `<sp ${a}>${speakers}<p>${body}</p></sp>`;
    }
    if(u.kind==="stage")return `<stage ${a}>${u.fields.map(f=>field(f)).join("")}</stage>`;
    if(u.kind==="entry")return `<entryFree ${a}>${u.fields.map(f=>f.role==="headword"?`<form type="lemma">${field(f,"orth")}</form>`:
      f.role==="part_of_speech"?`<gramGrp>${field(f,"pos")}</gramGrp>`:field(f,"dictScrap")).join("")}${nested}</entryFree>`;
    if(u.kind==="sense")return `<sense ${a}>${u.fields.map(f=>field(f,f.role==="definition"?"def":"lbl")).join("")}${nested}</sense>`;
    if(u.kind==="example")return `<cit type="example" ${a}>${u.fields.map(f=>field(f,f.role==="quote"?"quote":"bibl")).join("")}${nested}</cit>`;
    if(u.kind==="figure"||u.kind==="table") {
      const captions=b.relations.filter(r=>r.kind==="caption_of"&&r.to_id===u.unit_id&&acceptedBookAssociation(b,r)).flatMap(r=>(units.get(r.from_id)?.fields??[]).map(f=>({f,r})));
      // キャプションの本体は元unitに一度だけ保存し、図側は参照する。
      return `<figure${u.kind==="table"?' type="table"':""} ${a}>${captions.map(({f,r})=>`<head corresp="#${structureId("field",f.field_id)} #${structureId("link",r.relation_id)}">${xml(f.text)}</head>`).join("")}${u.fields.map(f=>f.role==="caption"?field(f,"head"):`<ab type="transcription">${field(f)}</ab>`).join("")}${nested}</figure>`;
    }
    return `<ab type="${u.kind}" ${a}>${u.fields.map(f=>field(f)).join("")}${nested}</ab>`;
  };
  const childIds=new Set([...children.values()].flat());
  const roots=b.units.filter(u=>!childIds.has(u.unit_id));
  const root=(u:BookUnit)=>u.kind==="sense"?`<entryFree type="orphan-sense">${render(u)}</entryFree>`:
    u.kind==="figure"||u.kind==="table"?`<ab type="figure-container">${render(u)}</ab>`:render(u);
  const logical=roots.map(root).join("");
  const remaining=b.units.filter(u=>!emitted.has(u.unit_id)).map(root).join("");
  const raw=b.lines.map(l=>{
    return `<ab ${attrs(l.line_ref,l,byLine.get(l.line_ref)??[],"raw-line")} xml:space="preserve">${xml(l.raw_text)}</ab>`;
  }).join("");
  const surfaces=b.pages.map((p,i)=>{
    const a=attrs(p.page_id,p,[],"surface");
    if(p.coverage!=="ready")return `<surface ${a} sameAs="${xml(p.canvas_id)}" type="${p.coverage}"/>`;
    const [x,y,w,h]=p.canvas_xywh!;
    const zones=b.regions.filter(r=>r.page_id===p.page_id).map(r=>{
      const geometry=r.image_xywh?` ulx="${r.image_xywh[0]}" uly="${r.image_xywh[1]}" lrx="${r.image_xywh[0]+r.image_xywh[2]}" lry="${r.image_xywh[1]+r.image_xywh[3]}"`:"";
      return `<zone ${attrs(r.region_id,r,[],"zone")} type="${r.kind}"${geometry}/>`;
    }).join("");
    return `<surface ${a} sameAs="${xml(p.canvas_id)}#xywh=${[x,y,w,h].join(",")}" ulx="0" uly="0" lrx="${p.image_width}" lry="${p.image_height}"><graphic url="${imageName(p,i)}" width="${p.image_width}px" height="${p.image_height}px"/>${zones}</surface>`;
  }).join("");
  const sourceSpans=b.spans.map(s=>`<span ${attrs(s.span_id,s,regionsFor([s.span_id]),"span")} from="#${ids.get(s.line_ref)}" n="${s.range_cp.join(":")}"/>`).join("");
  const links=b.relations.map(r=>`<link ${attrs(r.relation_id,r,[],"link")} type="${r.kind}" target="#${ids.get(r.from_id)} #${ids.get(r.to_id)}"/>`).join("");
  const actors=new Map([...b.reviews,...b.revisions].map(r=>[structureId("actor",r.actor),r.actor]));
  const revisions=b.reviews.map(r=>`<change xml:id="${structureId("review",r.review_id)}" who="#${structureId("actor",r.actor)}" when="${r.recorded_at}" type="${r.aspect}" n="${r.result}" corresp="#${ids.get(r.subject_id)}">${xml(r.note)}</change>`).join("")+
    b.revisions.map(r=>`<change xml:id="${structureId("revision",r.revision_id)}" who="#${structureId("actor",r.actor)}" when="${r.recorded_at}" type="${r.operation}" corresp="#${ids.get(r.subject_id)}">${xml(JSON.stringify(r.payload))}</change>`).join("");
  categories.add("candidate");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader><fileDesc><titleStmt><title>位置と関係を持つ書籍構造</title>${[...actors].map(([id,a])=>`<respStmt xml:id="${id}"><resp>${a.kind}</resp><name>${xml(a.name)}</name></respStmt>`).join("")}</titleStmt><publicationStmt><p>候補構造と確認記録。出典と訂正履歴はstructure.jsonとprovenance.jsonを参照。</p></publicationStmt><sourceDesc><p>IIIF原画像と検証済みOCR。</p></sourceDesc></fileDesc><encodingDesc><classDecl><taxonomy xml:id="structure-status">${[...categories].map(c=>`<category xml:id="${c}"><catDesc>${c}</catDesc></category>`).join("")}</taxonomy></classDecl></encodingDesc>${revisions?`<revisionDesc>${revisions}</revisionDesc>`:""}</teiHeader><facsimile>${surfaces}</facsimile>${sourceSpans||links?`<standOff>${sourceSpans?`<spanGrp type="source-codepoint-ranges">${sourceSpans}</spanGrp>`:""}${links?`<linkGrp type="book-relations">${links}</linkGrp>`:""}</standOff>`:""}<text><group><text type="ocr-source"><body>${raw||"<p/>"}</body></text><text type="structure"><body>${logical+remaining||"<p/>"}</body></text></group></text></TEI>\n`;
}

export async function exportBookStructure(input:z.input<typeof exportBookRequestSchema>):Promise<StructureExportResult> {
  const r=exportBookRequestSchema.parse(input);
  if(r.writing_mode && r.format!=="epub")throw Error("writing_modeはEPUB出力で指定してください");
  const writingMode=r.writing_mode??"vertical-rl";
  const parts=[{structure_path:r.structure_path,expected_sha256:r.expected_sha256},...r.additional_structures];
  const b=await readBookParts(parts,r.output_dir,r.format==="sqlite"||r.format==="epub"?[await bookStructureProject()]:[]);
  const reading=r.format==="epub"||r.format==="markdown";
  if(reading&&b.profile!=="literary")throw Error("通読版はliteraryで構造化してください");
  if(!reading&&(r.title||r.author))throw Error("title・authorは通読版に指定してください");
  await mkdir(r.output_dir);const snapshot=path.join(r.output_dir,"structure.json");await writeFile(snapshot,JSON.stringify(b,null,2)+"\n",{flag:"wx"});
  const output=path.join(r.output_dir,{sqlite:"book.sqlite",tei:"structure.xml",markdown:"book.md",epub:"book.epub"}[r.format]);
  const artifacts:{path:string;sha256:string}[]=[];
  if(r.format==="sqlite")await runBookExport("sqlite",snapshot,output);
  else if(r.format==="epub"||r.format==="markdown")artifacts.push(...await exportReading(b,r.format,output,r.title,r.author,writingMode));
  else {
    await mkdir(path.join(r.output_dir,"images"));
    for(const [i,p]of b.pages.entries())if(p.image_path){const bytes=await readFile(p.image_path);if(ocrDigest(bytes)!==p.image_sha256)throw Error("保存画像のhashが一致しません");const image=imageName(p,i);await writeFile(path.join(r.output_dir,image),bytes,{flag:"wx"});artifacts.push({path:image,sha256:ocrDigest(bytes)});}
    await writeFile(output,renderBookTei(b),{flag:"wx"});
  }
  const hash=createHash("sha256");
  for await(const chunk of createReadStream(output))hash.update(chunk);
  const digest=hash.digest("hex"),provenance=path.join(r.output_dir,"provenance.json");
  const diagnostics=[...b.diagnostics,...b.units.filter(u=>u.kind==="table").map(u=>`table_region_without_cell_structure:${u.unit_id}`)];
  await writeFile(provenance,JSON.stringify({schema_version:"0.1",source_structure_sha256:r.expected_sha256,source_structures:parts,profile:b.profile,inputs:b.inputs,
    ...(r.format==="epub"?{writing_mode:writingMode}:{}),
    artifacts:[{path:path.basename(output),sha256:digest},...artifacts],diagnostics},null,2)+"\n",{flag:"wx"});
  return {output_path:output,output_sha256:digest,provenance_path:provenance,diagnostics};
}
