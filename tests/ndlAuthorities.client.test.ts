import { describe, expect, it, vi } from "vitest";

import { UnsupportedPayloadError } from "../src/lib/http.js";
import { createNdlAuthoritiesClient } from "../src/sources/ndlAuthorities/client.js";

const IROKAWA_SPARQL_JSON = {
  head: {
    vars: ["authority", "label", "type", "altLabel", "pseudonymName", "pseudonymNameLabel"]
  },
  results: {
    bindings: [
      {
        authority: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlna/00020172" },
        label: { type: "literal", value: "色川, 武大, 1929-1989" },
        type: { type: "uri", value: "http://id.ndl.go.jp/auth#personalNames" },
        reading: {type: "literal", value: "イロカワ, タケヒロ, 1929-1989"},
        romanized: {type: "literal", value: "Irokawa, Takehiro, 1929-1989"},
        altLabel: { type: "literal", value: "色川, 武大 (イロカワ, ブダイ)" },
        pseudonymName: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlna/00001930" },
        pseudonymNameLabel: { type: "literal", value: "阿佐田, 哲也, 1929-1989" }
      },
      {
        authority: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlna/00020172" },
        label: { type: "literal", value: "色川, 武大, 1929-1989" },
        type: { type: "uri", value: "http://id.ndl.go.jp/auth#personalNames" },
        pseudonymName: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlna/00123456" },
        pseudonymNameLabel: { type: "literal", value: "井上, 志摩夫, 1929-1989" }
      }
    ]
  }
};

const ASADA_SPARQL_JSON = {
  head: {
    vars: [
      "authority",
      "label",
      "type",
      "altLabel",
      "pseudonymName",
      "pseudonymNameLabel",
      "realName",
      "realNameLabel"
    ]
  },
  results: {
    bindings: [
      {
        authority: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlna/00003403" },
        label: { type: "literal", value: "阿佐田, 哲也, 1929-1989" },
        type: { type: "uri", value: "http://id.ndl.go.jp/auth#personalNames" },
        realName: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlna/00020172" },
        realNameLabel: { type: "literal", value: "色川, 武大, 1929-1989" },
        pseudonymName: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlna/00664229" },
        pseudonymNameLabel: { type: "literal", value: "井上, 志摩夫, 1929-1989" }
      }
    ]
  }
};

const SUBJECT_SPARQL_JSON = {
  head: {
    vars: ["authority", "label", "type", "altLabel", "broader", "broaderLabel", "related", "relatedLabel"]
  },
  results: {
    bindings: [
      {
        authority: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlsh/00573140" },
        label: { type: "literal", value: "賭博" },
        type: { type: "uri", value: "http://id.ndl.go.jp/auth#topicalTerms" },
        altLabel: { type: "literal", value: "ギャンブル" },
        broader: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlsh/00562549" },
        broaderLabel: { type: "literal", value: "娯楽" },
        related: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlsh/01215654" },
        relatedLabel: { type: "literal", value: "カジノ" }
      }
    ]
  }
};

const NDC_596_7_SPARQL_JSON = {
  head: { vars: ["authority", "label", "type", "altLabel", "classification"] },
  results: {
    bindings: [
      {
        authority: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlsh/00566222" },
        label: { type: "literal", value: "コーヒー" },
        type: { type: "uri", value: "http://id.ndl.go.jp/auth#topicalTerms" },
        altLabel: { type: "literal", value: "珈琲" },
        classification: { type: "uri", value: "http://id.ndl.go.jp/class/ndc10/596.7" }
      },
      {
        authority: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlsh/00573562" },
        label: { type: "literal", value: "茶" },
        type: { type: "uri", value: "http://id.ndl.go.jp/auth#topicalTerms" },
        classification: { type: "uri", value: "http://id.ndl.go.jp/class/ndc10/596.7" }
      }
    ]
  }
};

const SUBJECT_WITH_CLASS_CODES_SPARQL_JSON = {
  head: { vars: ["authority", "label", "type", "altLabel", "classification"] },
  results: {
    bindings: [
      {
        authority: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlsh/00563962" },
        label: { type: "literal", value: "日本文学--歴史--明治以後" },
        type: { type: "uri", value: "http://id.ndl.go.jp/auth#topicalTerms" },
        altLabel: { type: "literal", value: "近代日本文学" },
        classification: { type: "uri", value: "http://id.ndl.go.jp/class/ndc10/910.26" }
      },
      {
        authority: { type: "uri", value: "https://id.ndl.go.jp/auth/ndlsh/00563962" },
        label: { type: "literal", value: "日本文学--歴史--明治以後" },
        type: { type: "uri", value: "http://id.ndl.go.jp/auth#topicalTerms" },
        classification: { type: "uri", value: "http://id.ndl.go.jp/class/ndlc/KG311" }
      }
    ]
  }
};

function jsonResponse(payload: unknown) {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    headers: new Headers({ "content-type": "application/sparql-results+json" }),
    json: async () => payload
  } as Response;
}

describe("ndl authorities client", () => {
  it("読点・空白なしの通常表記でも典拠ラベルに照合する検索式を作る", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ results: { bindings: [] } }));
    const client = createNdlAuthoritiesClient({ fetcher });

    await client.resolve({ query: "色川武大", type: "person", limit: 5 });

    const url = fetcher.mock.calls[0][0] as URL;
    const query = url.searchParams.get("query") ?? "";
    expect(query).toContain("色川武大");
    expect(query).toContain("dcndl:transcription ?reading");
    expect(query).toContain("dcndl:transcription ?romanized");
    expect(query).toContain('CONTAINS(STR(?label), "色川, 武大")');
  });

  it("色川武大の筆名を same_identity_names として正規化する", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(IROKAWA_SPARQL_JSON));
    const client = createNdlAuthoritiesClient({ fetcher });

    const result = await client.resolve({ query: "色川武大", type: "person", limit: 5 });

    expect(result.items[0]).toMatchObject({
      authority_uri: "https://id.ndl.go.jp/auth/ndlna/00020172",
      type: "person",
      label: "色川, 武大, 1929-1989",
      label_reading: "イロカワ, タケヒロ, 1929-1989",
      label_romanized: "Irokawa, Takehiro, 1929-1989",
      variant_labels: ["色川, 武大 (イロカワ, ブダイ)"]
    });
    expect(result.search_hints.variant_terms).toEqual(["色川武大"]);
    expect(result.items[0].same_identity_names).toEqual([
      {
        label: "阿佐田, 哲也, 1929-1989",
        authority_uri: "https://id.ndl.go.jp/auth/ndlna/00001930",
        relation: "pseudonym",
        relation_label: "筆名"
      },
      {
        label: "井上, 志摩夫, 1929-1989",
        authority_uri: "https://id.ndl.go.jp/auth/ndlna/00123456",
        relation: "pseudonym",
        relation_label: "筆名"
      }
    ]);
    expect(result.search_hints.same_identity_terms).toEqual([
      "阿佐田哲也",
      "井上志摩夫"
    ]);
  });

  it("筆名側から検索したとき本名も same_identity_names として正規化する", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(ASADA_SPARQL_JSON));
    const client = createNdlAuthoritiesClient({ fetcher });

    const result = await client.resolve({ query: "阿佐田哲也", type: "person", limit: 5 });

    expect(result.items[0].same_identity_names).toEqual([
      {
        label: "井上, 志摩夫, 1929-1989",
        authority_uri: "https://id.ndl.go.jp/auth/ndlna/00664229",
        relation: "pseudonym",
        relation_label: "筆名"
      },
      {
        label: "色川, 武大, 1929-1989",
        authority_uri: "https://id.ndl.go.jp/auth/ndlna/00020172",
        relation: "real_name",
        relation_label: "本名"
      }
    ]);
    expect(result.search_hints.same_identity_terms).toEqual([
      "井上志摩夫",
      "色川武大"
    ]);
  });

  it("件名の関連語を reference_terms として扱い same_identity_terms に入れない", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(SUBJECT_SPARQL_JSON));
    const client = createNdlAuthoritiesClient({ fetcher });

    const result = await client.resolve({ query: "賭博", type: "subject", limit: 5 });

    expect(result.items[0]).toMatchObject({
      type: "subject",
      label: "賭博",
      variant_labels: ["ギャンブル"],
      broader_terms: [{ label: "娯楽", authority_uri: "https://id.ndl.go.jp/auth/ndlsh/00562549" }],
      related_terms: [{ label: "カジノ", authority_uri: "https://id.ndl.go.jp/auth/ndlsh/01215654" }]
    });
    expect(result.search_hints.variant_terms).toEqual(["ギャンブル"]);
    expect(result.search_hints.reference_terms).toEqual(["娯楽", "カジノ"]);
    expect(result.search_hints.same_identity_terms).toEqual([]);
  });

  it("NDC から件名標目を探索語候補として返す", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(NDC_596_7_SPARQL_JSON));
    const client = createNdlAuthoritiesClient({ fetcher });

    const result = await client.findTermsByClassification({
      classification: "596.7",
      scheme: "NDC10",
      limit: 20
    });

    expect(fetcher.mock.calls[0][0].toString()).toContain("skos%3ArelatedMatch");
    expect(result.classification).toEqual({ scheme: "NDC10", notation: "596.7" });
    expect(result.items.map((item) => item.label)).toEqual(["コーヒー", "茶"]);
    expect(result.items[0].source_metadata).toEqual({
      classification: "http://id.ndl.go.jp/class/ndc10/596.7"
    });
    expect(result.search_hints.preferred_terms).toEqual(["コーヒー", "茶"]);
    expect(result.search_hints.reference_terms).toEqual(["珈琲"]);
  });

  it("件名語から NDC/NDLC 分類記号を CiNii Books category 候補として返す", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(SUBJECT_WITH_CLASS_CODES_SPARQL_JSON));
    const client = createNdlAuthoritiesClient({ fetcher });

    const result = await client.suggestClassificationCodes({
      term: "近代日本文学",
      schemes: ["NDC10", "NDLC"],
      concept_limit: 5,
      max_codes: 10
    });

    const query = (fetcher.mock.calls[0][0] as URL).searchParams.get("query") ?? "";
    expect(query).toContain("skos:relatedMatch");
    expect(result.suggested_category_param).toBe("910.26 KG311");
    expect(result.used_codes).toEqual([
      {
        scheme: "NDC10",
        notation: "910.26",
        uri: "http://id.ndl.go.jp/class/ndc10/910.26"
      },
      {
        scheme: "NDLC",
        notation: "KG311",
        uri: "http://id.ndl.go.jp/class/ndlc/KG311"
      }
    ]);
    expect(result.total_codes).toBe(2);
    expect(result.items[0]).toMatchObject({
      label: "日本文学--歴史--明治以後",
      classification_codes: [
        {
          scheme: "NDC10",
          notation: "910.26",
          uri: "http://id.ndl.go.jp/class/ndc10/910.26"
        },
        {
          scheme: "NDLC",
          notation: "KG311",
          uri: "http://id.ndl.go.jp/class/ndlc/KG311"
        }
      ]
    });
  });

  it("SPARQL JSON 以外の payload を UnsupportedPayloadError にする", async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: "OK",
      headers: new Headers({ "content-type": "text/html" }),
      json: async () => ({})
    } as Response);
    const client = createNdlAuthoritiesClient({ fetcher });

    await expect(client.resolve({ query: "色川武大", type: "person", limit: 5 })).rejects.toBeInstanceOf(
      UnsupportedPayloadError
    );
  });
});
