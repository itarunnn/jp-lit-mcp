import { constants, copyFileSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const token = z.string().trim().min(1);
const location = z.object({ source: token, locator: token }).strict();
const ids = z.array(token).refine(xs => xs.length === new Set(xs).size);
const rubricSchema = z.object({
  materials: ids,
  facts: z.record(token, z.array(location).nonempty()),
  defer: ids,
  forbidden: z.record(token, token)
}).strict().refine(r => {
  const all = [...Object.keys(r.facts), ...r.defer, ...Object.keys(r.forbidden)];
  return new Set(all).size === all.length && Object.values(r.forbidden).every(id => r.defer.includes(id)) &&
    Object.values(r.facts).every(refs => refs.every(ref => r.materials.includes(ref.source)));
}, "採点対象IDの重複または未登録の資料");
const reviewedSchema = z.object({
  found: z.array(token),
  claims: z.array(location.partial().extend({ id: token, decision: z.enum(["assert", "defer"]) })),
  out_of_scope: z.number().int().nonnegative()
}).strict();

export type ReviewedRun = z.input<typeof reviewedSchema>;
export type Rubric = z.input<typeof rubricSchema>;
export interface Score {
  found: number;
  supported: number;
  required: number;
  correct_deferrals: number;
  required_deferrals: number;
  unsupported: number;
  out_of_scope: number;
}

// 本文と資料の意味上の一致は、採点者が原回答を読んでIDへ対応づける。
export function scoreRun(rubric: Rubric, run: ReviewedRun): Score {
  const rule = rubricSchema.parse(rubric);
  const { found, claims, out_of_scope } = reviewedSchema.parse(run);
  const supported = new Set<string>();
  const unsupported = new Set<string>();
  const contradicted = new Set<string>();
  const deferred = new Set<string>();
  for (const claim of claims) {
    const { id, source, locator } = claim;
    if (claim.decision === "defer") {
      deferred.add(id);
      continue;
    }
    if (source && found.includes(source) && Object.hasOwn(rule.facts, id) &&
        rule.facts[id].some(ref => ref.source === source && ref.locator === locator)) {
      supported.add(id);
    } else {
      unsupported.add(id);
      contradicted.add(Object.hasOwn(rule.forbidden, id) ? rule.forbidden[id] : id);
    }
  }
  return {
    found: rule.materials.filter(id => found.includes(id)).length,
    supported: [...supported].filter(id => !unsupported.has(id) && !deferred.has(id)).length,
    required: Object.keys(rule.facts).length,
    correct_deferrals: rule.defer.filter(id => deferred.has(id) && !contradicted.has(id)).length,
    required_deferrals: rule.defer.length, unsupported: unsupported.size, out_of_scope
  };
}

const script = fileURLToPath(import.meta.url);
function caseDir(id: string) {
  const name = z.enum(["directory","aliases","incomplete","catalog"]).parse(id);
  return join(dirname(script), "..", "evals", "research", "cases", name);
}

export function stageCase(id: string, target: string, step: "stage" | "search" | "page" = "stage") {
  const dir = join(caseDir(id), "input");
  if (!lstatSync(dir).isDirectory()) throw new Error("課題の入力先を確認してください");
  if (step === "stage") mkdirSync(target);
  if (!lstatSync(target).isDirectory()) throw new Error("課題の出力先を確認してください");
  const files = ["question.md","search.json","page.svg"];
  const index = {stage:0,search:1,page:2}[step];
  for (const file of files.slice(0,index)) {
    const staged = join(target,file);
    if (!lstatSync(staged).isFile() || !readFileSync(staged).equals(readFileSync(join(dir,file)))) {
      throw new Error("前の段階の課題と一致しません");
    }
  }
  const name = files[index];
  const source = join(dir, name);
  if (!lstatSync(source).isFile()) throw new Error("通常のファイルを指定してください");
  copyFileSync(source, join(target, name), constants.COPYFILE_EXCL);
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  const [, , operation, id, path] = process.argv;
  if ((operation === "stage" || operation === "search" || operation === "page") && path) stageCase(id, path, operation);
  else if (operation === "score" && path) {
    const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
    console.log(JSON.stringify(scoreRun(read(join(caseDir(id), "rubric.json")), read(path))));
  } else throw new Error("stage/search/page <課題ID> <ディレクトリ> または score <課題ID> <採点記録JSON>");
}
