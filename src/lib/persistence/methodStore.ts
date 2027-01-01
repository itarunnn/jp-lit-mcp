import { createHash, randomUUID } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { z } from "zod";
import { methodEvent, methodScope, reduceMethods, type MethodEvent } from "../methodLoop.js";
import { getPersistenceRoot } from "./paths.js";

const rowSchema = z.object({
  schema_version:z.literal(1), scope:methodScope, revision:z.number().int().positive(),
  recorded_at:z.string().datetime(), event:methodEvent
}).strict();
type Row = z.infer<typeof rowSchema>;

function directory(path:string, create:boolean) {
  if(create) {
    try { mkdirSync(path,{mode:0o700}); }
    catch(e){ if ((e as NodeJS.ErrnoException).code!=="EEXIST") throw e; }
  }
  const stat=lstatSync(path,{throwIfNoEntry:false});
  if(!stat && !create) return false;
  if(!stat?.isDirectory()) throw new Error("方法の保存先に実ディレクトリを指定してください");
  return true;
}

// 読み取り時はディレクトリを作らない。利用者の入力はパスに展開しない。
export function methodStore(baseDir:string, input:z.input<typeof methodScope>) {
  const scope=methodScope.parse(input);
  const key=createHash("sha256").update(JSON.stringify(scope)).digest("hex");
  const root=resolve(baseDir);
  const storage=getPersistenceRoot(root);
  const dir=join(storage,"methods",key);
  const ready=(create:boolean)=>[root,dirname(storage),storage,dirname(dir),dir].every(p=>directory(p,create));
  function read() {
    const history:Row[]=[];
    if (ready(false)) {
      const files=readdirSync(dir).filter(f=>!f.endsWith(".tmp")).sort();
      for(const file of files) {
        const path=join(dir,file);
        const revision=history.length+1;
        if(file!==filename(revision) || !lstatSync(path).isFile()) throw new Error("方法の履歴が不連続です");
        const row=rowSchema.parse(JSON.parse(readFileSync(path,"utf8")));
        if(row.revision!==revision || JSON.stringify(row.scope)!==JSON.stringify(scope)) {
          throw new Error("方法の履歴番号または範囲が一致しません");
        }
        history.push(row);
      }
    }
    return {history,revision:history.length,methods:reduceMethods(history.map(r=>r.event))};
  }
  function filename(revision:number) {
    return String(revision).padStart(12,"0")+".json";
  }
  function append(expected:number,event:MethodEvent) {
    const {history,revision}=read();
    if (revision!==expected) throw new Error("履歴を再読し、番号と内容を確認してください");
    // 旧履歴は記録順で再生し、新規の版指定なしの試行は初版にだけ結び付ける。
    const observed=event.op==="trial" ? {...event,method_version:event.method_version ?? 1} : event;
    const row=rowSchema.parse({schema_version:1,scope,event:observed,revision:revision+1,recorded_at:new Date().toISOString()});
    const methods=reduceMethods([...history.map(r=>r.event),row.event]);
    ready(true);
    const temp=join(dir,randomUUID()+".tmp");
    writeFileSync(temp,JSON.stringify(row)+"\n",{flag:"wx",mode:0o600});
    try {
      // 同じ番号の同時書込みは先着1件だけを公開する。
      linkSync(temp,join(dir,filename(row.revision)));
    } finally {
      unlinkSync(temp);
    }
    return {revision:row.revision,method:methods.find(m=>m.id===row.event.id)!};
  }
  return {read,append};
}
