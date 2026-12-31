import { bookFixture } from "./bookStructure.js";
import type { BookStructure } from "../../../src/iiif/bookStructureSchemas.js";

export function literaryInput(rows:[string,number,number?,number?][], n=1):BookStructure {
  const b=bookFixture();
  Object.assign(b,{profile:"literary",structure_id:"book"+n,regions:[],lines:[],units:[],spans:[]});
  const page=b.pages[0];
  Object.assign(page,{page_id:"p"+n,sequence_index:n,printed_label:String(n),text_id:"t"+n,canvas_id:"https://example.org/c"+n});
  for(const [i,[text,x,y=10,h=170]] of rows.entries()){
    const id=n+"-"+i, line_ref="l"+id, region_id="r"+id, span_id="s"+id;
    const coords={page_id:page.page_id,image_xywh:x<0?null:[x,y,10,h],canvas_xywh:x<0?null:[100+2*x,200+2*y,20,2*h]};
    b.lines.push({...coords,line_ref,original_line_id:String(i),raw_text:text,source_locator:{}});
    b.regions.push({...coords,region_id,kind:"text",origin:"ocr_line",line_refs:[line_ref],source_locator:{}});
    b.spans.push({span_id,line_ref,range_cp:[0,Array.from(text).length]});
    b.units.push({unit_id:"u"+id,kind:"text",span_ids:[span_id],region_ids:[region_id],
      fields:[{field_id:"f"+id,role:"text",span_ids:[span_id],text,raw_text:text,normalized_text:text.normalize("NFC")}]});
  }
  return b;
}
