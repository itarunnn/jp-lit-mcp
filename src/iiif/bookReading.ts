import path from "node:path";
import {mkdir,writeFile} from "node:fs/promises";
import {ocrDigest,readOcrFile} from "./ocrRunner.js";
import {runBookExport} from "./bookStructureSqlite.js";
import type {BookStructure,BookUnit} from "./bookStructureSchemas.js";

type WritingMode = "vertical-rl" | "horizontal-tb";
const css = (mode:WritingMode) => `html { writing-mode: ${mode}; -epub-writing-mode: ${mode}; }
body { font-family: serif; line-height: 1.85; margin: 5%; }
p { margin: ${mode==="vertical-rl"?"0 .3em":".3em 0"}; white-space: pre-wrap; }
h1,h2 { line-height: 1.4; }
.stanza { margin: 1em; }
.stage { margin-block: 1em; padding-inline-start: 2em; }
.source { font-size: .7em; color: #396274; text-decoration: none; }
.page { font-size: .8em; }
figure { margin: 1em; }
figure svg { max-width: 75vw; max-height: 70vh; }
.facs { writing-mode: horizontal-tb; }
.facs svg { max-height: 78vh; width: 100%; }
rect { fill: none; }
g:target rect { stroke: #d33920; stroke-width: 2; fill: #e6ad20; fill-opacity: .16; }`;
function xml(s:string) {
  if(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(s))
    throw Error("通読版に保存できない文字があります");
  return s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
}
function md(s:string) {
  return xml(s).replace(/([\\*_[\]{}()#`~!|>+.-])/gu,"\\$1")
    .replace(/^[ \t]+|[ \t]{2,}|\t/gm,space=>"&#160;".repeat(space.replaceAll("\t","    ").length))
    .replace(/\r\n?|\n/g,"  \n");
}
function html(title:string,content:string,source=false) {
  return `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="ja" xml:lang="ja">
<head><meta charset="utf-8"/><title>${xml(title)}</title><link rel="stylesheet" type="text/css" href="book.css"/></head>
<body${source?' class="facs"':""}>${content}</body></html>`;
}

function block(u:BookUnit,epub:boolean,id:string,link:string,svg:string) {
  const verse=u.kind==="stanza",heading=u.kind==="heading";
  const text=u.fields.map(f=>{
    const s=epub?xml(f.text):md(f.text);
    return f.role==="speaker"?(epub?`<strong>${s}</strong>`:`**${s}**`):s;
  }).join(verse?(epub?"<br/>":"  \n"):"");
  const label=u.kind==="figure"?"図版":u.kind==="table"?"表":"";
  if(!epub)return `<a id="${id}"></a>\n\n${heading?"## ":u.kind==="stage"?"> ":""}${text||label}  \n${link}\n\n`;
  if(label)return `<figure id="${id}">${svg}<figcaption>${label} ${link}</figcaption></figure>`;
  const tag=heading?"h2":"p";
  return `<${tag} id="${id}" class="${u.kind}">${text}${link}</${tag}>`;
}

export async function exportReading(b:BookStructure,format:"markdown"|"epub",output:string,title="書籍構造からの通読版",author?:string,writingMode:WritingMode="vertical-rl") {
  const epub=format==="epub",dir=path.dirname(output);
  const book=epub?"book.xhtml":"book.md";
  const files:{path:string;sha256:string}[]=[];
  const resources:string[]=[],spine:string[]=[],toc:string[]=[],body:string[]=[];
  const references:object[]=[];
  const save=async(file:string,data:string|Buffer)=>{
    await writeFile(path.join(dir,file),data,{flag:"wx"});
    files.push({path:file,sha256:ocrDigest(data)});
  };
  if(epub){
    await mkdir(path.join(dir,"EPUB"));
    await mkdir(path.join(dir,"META-INF"));
    await save("META-INF/container.xml",'<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  }
  const resource=async(id:string,name:string,type:string,data:string|Buffer,properties="")=>{
    await save((epub?"EPUB/":"")+name,data);
    resources.push(`<item id="${id}" href="${name}" media-type="${type}"${properties?` properties="${properties}"`:""}/>`);
  };
  await resource("css","book.css","text/css",css(writingMode));
  const regions=new Map(b.regions.map(r=>[r.region_id,r]));
  const units=new Map<string,BookUnit[]>();
  const spans=new Map(b.spans.map(s=>[s.span_id,s]));
  const offsets=new Map<string,number>();
  const lines=new Map(b.lines.map(l=>[l.line_ref,l]));
  for(const u of b.units){
    const page=regions.get(u.region_ids[0])?.page_id;
    if(!page||u.region_ids.some(id=>regions.get(id)?.page_id!==page))throw Error("文学の単位と原頁が対応していません");
    for(const field of u.fields)for(const key of field.span_ids){
      const span=spans.get(key)!;
      if(span.range_cp[0] !== (offsets.get(span.line_ref)??0) || lines.get(span.line_ref)!.page_id!==page)
        throw Error("通読版の原行と文字範囲が重複または不一致です");
      offsets.set(span.line_ref,span.range_cp[1]);
    }
    if(!units.has(page))units.set(page,[]);
    units.get(page)!.push(u);
  }

  if(b.lines.some(l=>offsets.get(l.line_ref)!==Array.from(l.raw_text).length))throw Error("通読版に欠落した原行があります");
  let index=0,hasFigure=false;
  const pages=[...b.pages].sort((a,b)=>a.sequence_index-b.sequence_index);
  for(const [i,p] of pages.entries()){
    const n=i+1,label=p.printed_label||String(p.sequence_index);
    const source=`source-${n}.${epub?"xhtml":"html"}`;
    const pageTitle=`原頁 ${label}${p.coverage==="ready"?"":" · "+p.coverage}`;
    if(!p.image_path || p.coverage!=="ready"){
      body.push(epub?`<p class="page">${xml(pageTitle)}</p>`:`原頁 ${md(label)} · ${p.coverage}\n\n`);
      continue;
    }
    const bytes=await readOcrFile(p.image_path);
    if(ocrDigest(bytes)!==p.image_sha256)throw Error("通読版の原画像hashが一致しません");
    const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    if(!png&&!(bytes[0]===255&&bytes[1]===216&&bytes[2]===255))throw Error("通読版はPNGかJPEGの原画像を指定してください");
    const image=`image-${n}.${png?"png":"jpg"}`;
    await resource("img"+n,image,png?"image/png":"image/jpeg",bytes);
    const svg=(box:number[],overlay:string)=>`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${box.join(" ")}" role="img" aria-label="${xml(pageTitle)}"><title>${xml(pageTitle)}</title><image xlink:href="${image}" width="${p.image_width}" height="${p.image_height}"/>${overlay}</svg>`;
    const overlays:string[]=[],backlinks:string[]=[];
    body.push(epub?`<p class="page" id="p${n}"><a href="${source}">${xml(pageTitle)}</a></p>`:`<a id="p${n}"></a>\n\n[${md(pageTitle)}](${source})\n\n`);
    for(const u of units.get(p.page_id)??[]){
      const id="u"+(++index);
      const rects=u.region_ids.map(r=>regions.get(r)!).filter(r=>r.image_xywh);
      const origin=rects.length?source+"#"+id:source;
      const marker=rects.length?"原図":"原頁・座標なし";
      const link=epub?`<a class="source" href="${origin}">〔${marker}〕</a>`:`[${marker}](${origin})`;
      references.push({anchor:id,unit_id:u.unit_id,page_id:p.page_id,printed_label:label,canvas_id:p.canvas_id,
        regions:u.region_ids.map(key=>{const r=regions.get(key)!;return {region_id:key,line_refs:r.line_refs,canvas_xywh:r.canvas_xywh,image_xywh:r.image_xywh};})});
      if(rects.length)overlays.push(`<g id="${id}">${rects.map(r=>{
        const [x,y,w,h]=r.image_xywh!;
        return `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`;
      }).join("")}</g>`);
      backlinks.push(`<a href="${book}#${id}">${index}</a>`);
      if(u.kind==="heading"){
        const text=u.fields.map(f=>f.text).join("")||pageTitle;
        toc.push(epub?`<li><a href="book.xhtml#${id}">${xml(text)}</a></li>`:`- [${md(text)}](#${id})`);
      }
      const figure=(u.kind==="figure"||u.kind==="table")&&rects.length?svg(rects[0].image_xywh!,""):"";
      hasFigure ||= !!figure;
      body.push(block(u,epub,id,link,figure));
    }
    const back=`<p><a href="${book}#p${n}">本文へ</a>　${backlinks.join(" ")}</p>`;
    const facs=html(pageTitle,`<h1>${xml(pageTitle)}</h1>${svg([0,0,p.image_width!,p.image_height!],overlays.join(""))}${back}`,true);
    await resource("src"+n,source,"application/xhtml+xml",facs,"svg");
    spine.push(`<itemref idref="src${n}" linear="no"/>`);
  }
  const note="OCRから作成した構造候補です。原画像と照合してください。";
  if(epub){
    await resource("book","book.xhtml","application/xhtml+xml",html(title,`<h1>${xml(title)}</h1>${author?`<p>${xml(author)}</p>`:""}<p>${note}</p>${body.join("\n")}`),hasFigure?"svg":"");
    await resource("nav","nav.xhtml","application/xhtml+xml",html("目次",`<nav epub:type="toc"><h1>目次</h1><ol><li><a href="book.xhtml">${xml(title)}</a></li>${toc.join("")}</ol></nav>`),"nav");
    const date=new Date().toISOString().replace(/\.\d+Z$/,"Z");
    // 既定の縦書き版は従来の識別子を保ち、横書き版は同じ資料から作った別版として扱う。
    const vertical=writingMode==="vertical-rl";
    const identifier=ocrDigest(JSON.stringify(vertical?b:{writingMode,book:b}));
    await save("EPUB/package.opf",`<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="ja">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:sha256:${identifier}</dc:identifier>
<dc:title>${xml(title)}</dc:title>${author?`<dc:creator>${xml(author)}</dc:creator>`:""}<dc:language>ja</dc:language>
<meta property="dcterms:modified">${date}</meta></metadata><manifest>${resources.join("")}</manifest>
<spine page-progression-direction="${vertical?"rtl":"ltr"}"><itemref idref="nav"/><itemref idref="book"/>${spine.join("")}</spine></package>`);
    await save("epub-files.json",JSON.stringify(files));
    await runBookExport("epub",path.join(dir,"epub-files.json"),output);
  }else{
    await writeFile(output,`# ${md(title)}\n\n${author?md(author)+"\n\n":""}${note}\n\n${toc.join("\n")}\n\n${body.join("")}`,{flag:"wx"});
  }
  await save("reading-index.json",JSON.stringify(references,null,2)+"\n");
  return files;
}
