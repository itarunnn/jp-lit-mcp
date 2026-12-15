import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import jpeg from "jpeg-js";
import { PDFDocument } from "pdf-lib";
import { pdfSource, preparePdfPages, type PdfRequest } from "./pdfSource.js";
import { loadPublicResource } from "./publicResource.js";
import { atomicWrite } from "./workspace.js";
import type { ResourceReceipt } from "./types.js";

const limits = { max_bytes:10*1024*1024, timeout_ms:15000, max_redirects:0 };
const sha256 = (bytes:Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export async function exportPdf(request: PdfRequest) {
  const {pid,manifest_url} = pdfSource(request);
  const {output_dir,first_canvas,last_canvas,width} = request;
  const pdf_path = path.join(output_dir,"document.pdf");
  const source_path = path.join(output_dir,"source.json");
  await mkdir(path.dirname(output_dir), {recursive:true});
  await mkdir(output_dir);
  const source = { pid,manifest_url,first_canvas,last_canvas,requested_width:width };
  let manifest: ResourceReceipt | undefined;
  let failed_canvas: number | null = null;
  const pages = [];
  try {
    const resource = await loadPublicResource(manifest_url,{...limits,kind:"json"});
    manifest = resource.receipt;
    const raw = JSON.parse(Buffer.from(resource.body).toString("utf8"));
    const plan = preparePdfPages(request,raw,manifest);
    const pdf = await PDFDocument.create();
    pdf.setTitle(plan.label.flatMap(l=>l.values).join(" ") || manifest_url);
    pdf.setSubject(manifest_url + " ("+first_canvas+"-"+last_canvas+")");
    pdf.setCreator("jp-lit-iiif");
    let total = 0;
    for (const page of plan.pages) {
      failed_canvas = page.canvas_index_1based;
      await delay(1000);
      const image = await loadPublicResource(page.image_url,{
        ...limits,kind:"image",max_pixels:16_000_000
      });
      total += image.body.byteLength;
      if (total > 192*1024*1024) throw new Error("画像合計が192 MiBを超えます。幅または範囲を小さくしてください");
      if (image.receipt.final_url !== page.image_url || image.content_type !== "image/jpeg" ||
          image.body.at(-2) !== 0xff || image.body.at(-1) !== 0xd9)
        throw new Error("取得したJPEGの形式または出典が不正です");
      // PDFへの埋め込みだけでは走査データの欠落を検出できない。
      const decoded = jpeg.decode(image.body, {
        useTArray:true, tolerantDecoding:false, maxResolutionInMP:16, maxMemoryUsageInMB:256
      });
      if (decoded.width !== page.width || Math.abs(decoded.height-page.height) > 1)
        throw new Error("画像寸法が指定したコマと一致しません");
      const embedded = await pdf.embedJpg(Uint8Array.from(image.body));
      const size = embedded.scale(72/150);
      pdf.addPage([size.width,size.height]).drawImage(embedded,{x:0,y:0,...size});
      pages.push({...page,height:decoded.height,image:image.receipt});
    }
    failed_canvas = null;
    const bytes = await pdf.save();
    const evidence = { ...source, manifest, rights:plan.rights, label:plan.label, pages,
      created_at:new Date().toISOString(), pdf_sha256:sha256(bytes) };
    await atomicWrite(source_path,JSON.stringify(evidence,null,2)+"\n");
    await atomicWrite(pdf_path,bytes);
    return {pdf_path,source_path,page_count:pages.length};
  } catch (error) {
    const message = error instanceof Error ? error.message : "取得失敗";
    const status = message.match(/^resource HTTP (\d{3})$/)?.[1];
    const failed = { ...source, manifest, failed_canvas, http_status:status ? Number(status) : null,
      completed_images:pages.length, failed_at:new Date().toISOString() };
    await atomicWrite(path.join(output_dir,"failure.json"), JSON.stringify(failed,null,2)+"\n");
    throw new Error((failed_canvas ? "コマ"+failed_canvas+"で停止。":"") + message);
  }
}
