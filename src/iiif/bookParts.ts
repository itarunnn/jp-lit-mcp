import { readBookStructure,protectBookOutput } from "./bookStructure.js";
import { parseBookStructure,structureId,type BookStructure } from "./bookStructureSchemas.js";

function orderByPage(book:BookStructure) {
  book.pages.sort((a,b)=>a.sequence_index-b.sequence_index);
  const order=new Map(book.pages.map(page=>[page.page_id,page.sequence_index]));
  // 安定ソートで頁内の原OCR順を保つ。
  book.lines.sort((a,b)=>order.get(a.page_id)!-order.get(b.page_id)!);
}

interface Part {structure_path:string;expected_sha256:string}

/** 分冊ごとの原入力と出力先を検査する。確認済みの単位は再判定しない。 */
export async function readBookParts(parts:Part[],out:string,protectedPaths:string[]):Promise<BookStructure> {
  const first=await readBookStructure(parts[0].structure_path,parts[0].expected_sha256);
  await protectBookOutput(out,first,[parts[0].structure_path,...protectedPaths]);
  if(first.profile==="literary")orderByPage(first);
  if(parts.length===1)return first;
  const inputs=new Map(first.inputs.map(i=>[i.path,i]));
  let last=Math.max(...first.pages.map(p=>p.sequence_index));
  let bytes=Buffer.byteLength(JSON.stringify(first,null,2));
  for(const part of parts.slice(1)){
    const next=await readBookStructure(part.structure_path,part.expected_sha256);
    if(first.profile!=="literary"||next.profile!=="literary"||first.workspace_id!==next.workspace_id||first.document_id!==next.document_id)
      throw Error("分冊は同じworkspace・資料のliteraryを指定してください");
    orderByPage(next);
    if(next.pages.some(p=>p.sequence_index<=last))throw Error("分冊の頁順序を通し番号で指定してください");
    last=Math.max(...next.pages.map(p=>p.sequence_index));
    bytes+=Buffer.byteLength(JSON.stringify(next,null,2));
    if(bytes>64*1024*1024)throw Error("分冊の合計が64 MiBを超えます");
    await protectBookOutput(out,next,[part.structure_path]);
    for(const i of next.inputs){
      const old=inputs.get(i.path);
      if(old&&old.sha256!==i.sha256)throw Error("分冊間で原入力hashが異なります");
      inputs.set(i.path,i);
    }
    for(const key of ["pages","lines","spans","regions","units","relations","reviews","revisions","diagnostics"] as const)
      for(const item of next[key]) (first[key] as unknown[]).push(item);
  }
  first.inputs=[...inputs.values()];
  first.structure_id=structureId("structure",parts.map(p=>p.expected_sha256));
  return parseBookStructure(first);
}
