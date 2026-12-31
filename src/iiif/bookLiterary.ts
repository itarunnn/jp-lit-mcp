import { illustrationUnits } from "./bookStructureIllustrations.js";
import { parseBookStructure, structureId, type BookStructure, type BookUnit } from "./bookStructureSchemas.js";

export type LiteraryMode = "auto" | "prose" | "verse" | "drama";
type Line = BookStructure["lines"][number];
type Kind = BookUnit["kind"];
const chapter = /^(?:第[〇零一二三四五六七八九十百千壱弐参0-9０-９]+[章節編部幕場回巻]|序章|終章|序文|あとがき|まえがき)(?:$|[\s　、．.・―—：:])/u;
const cue = /^([\p{Script=Han}ぁ-ゖァ-ヺー々・]{1,12})(?=　| {2,}|[「『])/u;
const stage = /^[（〔【(].*[）〕】)]$/u;

function median(values:number[], fallback:number) {
  if (!values.length) return fallback;
  const a = values.sort((a,b)=>a-b);
  return a[Math.floor((a.length-1)/2)];
}

function vertical(l:Line) {
  const r = l.image_xywh;
  return r && (r[3] > 1.3*r[2] || (Array.from(l.raw_text).length===1 && r[3]>=r[2]));
}

// 参照した閾値は docs/third-party-notices.md の ndl-tate-epub に由来する。
// 読み順は検証済みOCRに従い、文字や頁を除外する条件には使わない。
function measure(lines:Line[], mode:LiteraryMode) {
  const widths = lines.map(l=>l.image_xywh![2]);
  const size = median(widths,1);
  const top = Math.min(...lines.map(l=>l.image_xywh![1]));
  const bottom = Math.max(...lines.map(l=>l.image_xywh![1]+l.image_xywh![3]));
  const pitches = lines.slice(1).map((l,i)=>Math.abs(l.image_xywh![0]-lines[i].image_xywh![0]));
  const pitch = median(pitches.filter(p=>p>0),size);
  const rows = lines.map((line,i)=>{
    const [,y,,h] = line.image_xywh!;
    return {line, indent:(y-top)/size, short:bottom-y-h>1.5*size, gap:i?pitches[i-1]/pitch:0,
      speaker:cue.exec(line.raw_text)?.[1], direction:stage.test(line.raw_text.trim())};
  });
  const short = rows.filter(r=>r.short);
  const open = short.filter(r=>!/[。、？！…」』）!?]$/u.test(r.line.raw_text.trimEnd()));
  const following = rows.filter((_,i)=>i>0&&!rows[i-1].short);
  const hanging = following.filter(r=>r.indent>=.3 && r.indent<1.4);
  const starts = rows.filter(r=>r.indent<.3);
  const speakers = starts.filter(r=>r.speaker);
  const drama = speakers.length>=2 && (rows.some(r=>r.direction) ||
    (following.length>=3 && hanging.length>=following.length*.6) ||
    (speakers.length>=3 && speakers.length>=rows.length/2));
  const verse = rows.length>=4 && short.length>=rows.length/2 && open.length>short.length/2;
  const genre = mode==="auto" ? drama?"drama":verse?"verse":"prose" : mode;
  return {rows,genre};
}

/** 各原行を一つの論理単位に割り当てる。話者だけは行内を文字範囲で分ける。 */
export function applyLiteraryProfile(b:BookStructure,mode:LiteraryMode,titles:string[]):BookStructure {
  const key=(s:string)=>s.normalize("NFKC").replace(/\s+/gu,"");
  const toc=new Map(titles.map(t=>[key(t),t]));
  const matches=new Map<string,Line[]>();
  for(const line of b.lines){
    const k=key(line.raw_text);
    if(k&&toc.has(k)){
      if(!matches.has(k))matches.set(k,[]);
      matches.get(k)!.push(line);
    }
  }
  const spans = new Map(b.spans.map(s=>[s.line_ref,s.span_id]));
  const regions = new Map(b.regions.filter(r=>r.origin==="ocr_line").map(r=>[r.line_refs[0],r.region_id]));
  const heads = new Set(b.regions.filter(r=>r.kind==="heading" && r.source_locator.type!=="柱").flatMap(r=>r.line_refs));
  for(const [k,title] of toc){
    const found=matches.get(k)??[];
    if(found.length===1)heads.add(found[0].line_ref);
    else b.diagnostics.push((found.length?"ambiguous_toc:":"unmatched_toc:")+title);
  }
  const figures = illustrationUnits(b.regions,true);
  b.units = [];
  b.diagnostics.push("literary_mode:"+mode);
  for (const page of [...b.pages].sort((a,b)=>a.sequence_index-b.sequence_index)) {
    const lines = b.lines.filter(l=>l.page_id===page.page_id);
    let current:BookUnit|undefined;
    function append(line:Line,kind:Kind,join=false,speaker?:string) {
      const full=spans.get(line.line_ref)!;
      if(!join || !current || current.kind!==kind) {
        const prior=current;
        current={unit_id:structureId("unit",kind,line.line_ref),kind,region_ids:[],span_ids:[],fields:[]};
        b.units.push(current);
        if(prior) b.relations.push({relation_id:structureId("relation","precedes",prior.unit_id,current.unit_id),
          kind:"precedes",from_id:prior.unit_id,to_id:current.unit_id,reasons:["original_ocr_order"],score:null,state:"candidate"});
      }
      current.region_ids.push(regions.get(line.line_ref)!);
      current.span_ids.push(full);
      const add = (role:string,text:string,span:string) => current!.fields.push({
        field_id:structureId("field",current!.unit_id,span,role),role,span_ids:[span],raw_text:text,text,normalized_text:text.normalize("NFC")});
      if(speaker) {
        const split=Array.from(speaker).length;
        const range=(start:number,end:number)=>{
          const span_id=structureId("span",line.line_ref,start,end);
          b.spans.push({span_id,line_ref:line.line_ref,range_cp:[start,end]});
          return span_id;
        };
        add("speaker",speaker,range(0,split));
        add("dialogue",line.raw_text.slice(speaker.length),range(split,Array.from(line.raw_text).length));
      } else add(kind==="stanza"?"verse_line":kind==="speech"?"dialogue":kind,line.raw_text,full);
    }
    let group:Line[]=[];
    const flush=()=>{
      if(!group.length)return;
      const {rows,genre}=measure(group,mode);
      for(const [i,r] of rows.entries()){
        const prev=rows[i-1];
        if(genre==="verse") append(r.line,"stanza",i>0&&r.gap<=1.6);
        else if(genre==="drama"&&r.direction) append(r.line,"stage");
        else if(genre==="drama"&&r.speaker) append(r.line,"speech",false,r.speaker);
        else if(genre==="drama"&&prev&&current?.kind==="speech"&&r.indent>=.3&&r.indent<1.4)append(r.line,"speech",true);
        else if(genre==="drama"&&r.indent>=1.4)append(r.line,"stage",!!prev&&!prev.short);
        else append(r.line,"paragraph",!!prev&&!prev.short&&r.indent-prev.indent<.5&&r.gap<=1.8&&!/^[　]/u.test(r.line.raw_text));
      }
      group=[];
    };
    for(const line of lines){
      const text=line.raw_text.trim();
      const heading=heads.has(line.line_ref)||(text.length<=48&&chapter.test(text));
      if(heading||!vertical(line)){
        flush();
        if(!line.image_xywh)b.diagnostics.push("literary_unlocated:"+line.line_ref);
        append(line,heading?"heading":"text");
      } else {
        const last=group.at(-1)?.image_xywh;
        if(last&&Math.abs(last[1]-line.image_xywh![1])>8*last[2])flush();
        group.push(line);
      }
    }
    flush();
    b.units.push(...figures.filter(u=>b.regions.some(r=>r.region_id===u.region_ids[0]&&r.page_id===page.page_id)));
  }
  return parseBookStructure(b);
}
