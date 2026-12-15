import { asList, asObject, languageText, normalizeManifest, resourceId } from "./manifest.js";
import { publicHttpsUrl } from "./publicResource.js";
import type { IiifRequest, ResourceReceipt } from "./types.js";

export type PdfRequest = Extract<IiifRequest, { operation: "export_pdf" }>;

export function pdfSource(request: PdfRequest) {
  if (!request.image_permission_confirmed || request.first_canvas > request.last_canvas)
    throw new Error("画像取得の許可とコマ範囲を確認してください");
  const url = publicHttpsUrl(request.manifest_url);
  if (url.href !== request.manifest_url || /[?#]/.test(url.href))
    throw new Error("公開manifestの正規URLを指定してください");
  const ndl = url.hostname === "dl.ndl.go.jp";
  if (!ndl && /(?:^|\.)ndl\.go\.jp\.?$/i.test(url.hostname))
    throw new Error("デジタルコレクションの公開IIIF manifestを指定してください");
  const pid = ndl ? url.pathname.match(/^\/api\/iiif\/(\d+)\/manifest\.json$/)?.[1] : null;
  if (ndl && !pid) throw new Error("国立国会図書館の公開IIIF manifestを指定してください");
  return { pid: pid ?? null, manifest_url: url.href, origin: url.origin };
}

const publicDomain = /^(?:PDM|https?:\/\/creativecommons\.org\/publicdomain\/(?:mark|zero)\/1\.0\/?)$/i;
function texts(value: unknown) {
  return languageText(value).flatMap(t => t.values).map(v => v.trim());
}

// 認証サービスは正規化時に省かれることがあるため、取得した原データで先に検査する。
function checkAccess(raw: Record<string, unknown>, pid: string | null) {
  const signature = JSON.stringify(raw);
  if (/\/api\/auth\/|Auth(?:Cookie|Access|Probe|Logout|Login|Token|ClickThrough|External|Kiosk)|[?&][^&="#\s]*(?:token|key|signature|session|auth|credential|password|secret|cookie|sig)=/i.test(signature))
    throw new Error("認証や一時的なURLを含むmanifestは扱えません");
  let confirmed = false;
  function inspect(value: unknown, depth: number) {
    if (depth > 64) throw new Error("manifestの構造を確認できません");
    if (!value || typeof value !== "object") return;
    const entry = asObject(value);
    if (Object.keys(entry).some(k => /^(?:requiresAuthentication|authRequired|authentication|accessRights|accessRestrictions|restricted|authorization)$/i.test(k)))
      throw new Error("追加の認証・閲覧条件があります");
    for (const field of ["rights", "license"]) {
      if (!(field in entry)) continue;
      for (const right of asList(entry[field])) {
        if (typeof right === "string" && publicDomain.test(right)) {
          if (!pid && value === raw) confirmed = true;
        } else if (!(pid && value === raw && field === "license" && typeof right === "string" &&
          /^https:\/\/dl\.ndl\.go\.jp\/ja\/help_iiif(?:#[^?]*)?$/.test(right))) {
          throw new Error("権利表示を確認できません");
        }
      }
    }
    for (const meta of asList(entry.metadata)) {
      const labels = texts(meta.label);
      const values = texts(meta.value);
      if (pid && labels.includes("Persistent ID") && values.some(v => v !== "info:ndljp/pid/"+pid))
        throw new Error("manifestとPIDが一致しません");
      if (!labels.some(l => /access|rights|license|公開範囲|閲覧制限|利用条件|利用制限|著作権|権利/i.test(l))) continue;
      if (!values.length || values.some(v => !publicDomain.test(v)))
        throw new Error("公開範囲または権利表示を確認できません");
      if (pid && value === raw && labels.includes("Access Restrictions")) {
        if (!values.every(v => v === "PDM"))
          throw new Error("NDL の公開範囲が PDM ではありません");
        confirmed = true;
      }
    }
    for (const child of Object.values(value)) inspect(child, depth + 1);
  }
  inspect(raw, 0);
  if (!confirmed) throw new Error("資料のパブリックドメイン表示を確認できません");
}

export function preparePdfPages(request: PdfRequest, raw: unknown, receipt: ResourceReceipt) {
  const { pid, origin, manifest_url } = pdfSource(request);
  const m = asObject(raw);
  if (receipt.final_url !== manifest_url || resourceId(m) !== manifest_url)
    throw new Error("資料とmanifestのIDが一致しません");
  checkAccess(m, pid);
  const doc = normalizeManifest(m, receipt);
  if (doc.sequences.length !== 1 || request.last_canvas > doc.canvases.length)
    throw new Error("sequenceが単一の資料で、範囲内のコマを指定してください");

  const v2 = doc.presentation_version === "2";
  const originals = asList(v2 ? asList(m.sequences)[0].canvases : m.items);
  const seen = new Set<string>();
  const pages = doc.canvases.slice(request.first_canvas - 1, request.last_canvas).map(c => {
    // 正規化で落ちる非画像の painting や複数 body も含めて確認する。
    const original = originals[c.canvas_index_1based - 1];
    const paintings = v2 ? asList(original.images) : asList(original.items)
      .flatMap(page => {
        if (!Array.isArray(page?.items)) throw new Error("未展開のAnnotationPageがあります");
        return page.items;
      })
      .filter(annotation => asList(annotation.motivation).includes("painting"));
    if (paintings.length !== 1 || (v2 && paintings[0].motivation !== "sc:painting") ||
        asList(v2 ? paintings[0].resource : paintings[0].body).length !== 1)
      throw new Error("全画面の単一paintingを確認できません");
    const image = c.images[0];
    const service = image?.service;
    if (c.images.length !== 1 || image.target !== c.canvas_id || !service ||
        !["2","3"].includes(service.version) || !asList(service.profile).some(p =>
          typeof p === "string" && /^(?:https?:\/\/iiif.io\/api\/image\/[23]\/)?level[12](?:\.json)?$/.test(p)))
      throw new Error("単一の全画面画像と Image API 2/3 level1/2 が必要です");
    const id = service.service_id.replace(/\/$/, "");
    const url = publicHttpsUrl(id);
    if (url.origin !== origin || url.href !== id || /[?#]/.test(id) ||
        !image.image_id.startsWith(id + "/") ||
        !/^\/full\/[^/?#]+\/0\/default\.[a-z0-9]+$/i.test(image.image_id.slice(id.length)) ||
        seen.has(id))
      throw new Error("画像サービスの出典・重複を確認してください");
    if (pid && (!new RegExp("^/api/iiif/"+pid+"/[A-Za-z]?[0-9]+$").test(url.pathname) ||
        !new RegExp("^https://dl\\.ndl\\.go\\.jp/api/iiif/"+pid+"/canvas/[0-9]+$").test(c.canvas_id)))
      throw new Error("画像と資料のPIDが一致しません");
    seen.add(id);
    // 全体の幅だけを指定し、原画像の縦横比を維持する。
    const width = Math.min(request.width, Math.floor(c.width));
    if (!width || Math.ceil(width * c.height / c.width) * width > 16_000_000)
      throw new Error("コマの画像寸法が上限外です。幅を小さくしてください");
    return {
      canvas_index_1based:c.canvas_index_1based, canvas_id:c.canvas_id, label:c.label,
      image_url:id+"/full/"+width+",/0/default.jpg", width,
      height:Math.round(width*c.height/c.width), rights:[...c.rights,...image.rights]
    };
  });
  return { rights:doc.rights, label:doc.label, pages };
}
