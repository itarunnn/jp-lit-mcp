import type { ResolveAuthorityOutput } from "./schemas.js";

type Authority = ResolveAuthorityOutput["items"][number];
type Variant = NonNullable<Authority["name_variants"]>[number];

// 典拠間の同定には使わず、一文字ずつ置換した検索候補を作る。
const kanjiGroups = ["齋斎齊斉", "澤沢", "眞真", "髙高", "﨑崎", "邊邉辺", "廣広", "國国", "龍竜", "櫻桜", "齒歯", "學学", "榮栄", "壽寿", "豐豊", "德徳", "濱濵浜", "吉𠮷"];

function withoutDates(label: string) {
  return label.replace(/,\s*(?:\d{4}(?:-\d{0,4})?|-\d{4})\s*$/u, "").trim();
}

function term(label: string) {
  const clean = withoutDates(label).replace(/\s*[（(][ァ-ヶー・,\s]+[）)]/gu, "");
  return /\p{Script=Latin}/u.test(clean)
    ? clean.replace(/,\s*/g, " ").trim()
    : clean.replace(/[,\s]/g, "");
}

export function withNameVariants(item: Authority): Authority {
  if (item.type !== "person") return item;
  const variants: Variant[] = [];
  const seen = new Set<string>();
  function add(text: string, basis: Variant["basis"], uri: string | null = item.authority_uri) {
    const key = JSON.stringify([uri, text]);
    if (!text || seen.has(key) || variants.length >= 64) return;
    seen.add(key);
    variants.push({ term: text, basis, authority_uri: uri });
  }
  const name = term(item.label);
  add(name, "preferred");
  for (const linked of item.same_identity_names) add(term(linked.label), "linked_name", linked.authority_uri);
  const kana = term(item.label_reading ?? "");
  add(kana, "reading");
  const roman = withoutDates(item.label_romanized ?? "");
  add(term(roman), "romanized");
  for (const label of item.variant_labels) add(term(label), "alternate");
  const shift = (char: string, offset: number) => String.fromCharCode(char.charCodeAt(0) + offset);
  add(kana.replace(/[ァ-ヶ]/g, c => shift(c, -96)), "kana_conversion");
  add(kana.replace(/[ぁ-ゖ]/g, c => shift(c, 96)), "kana_conversion");

  const parts = roman.split(/,\s*/);
  const orders = [term(roman)];
  if (parts.length === 2 && parts.every(Boolean)) orders.push(parts.reverse().join(" "));
  for (const order of orders) {
    add(order, "romanization_variant");
    add(order.normalize("NFD").replace(/[\u0304\u0302]/gu, "").normalize("NFC"), "romanization_variant");
  }
  const letters = Array.from(name);
  for (const [i, letter] of letters.entries()) {
    if (variants.length >= 64) break;
    for (const other of kanjiGroups.find(group => group.includes(letter)) ?? "") {
      add([...letters.slice(0, i), other, ...letters.slice(i + 1)].join(""), "kanji_variant");
    }
  }
  return { ...item, name_variants: variants };
}
