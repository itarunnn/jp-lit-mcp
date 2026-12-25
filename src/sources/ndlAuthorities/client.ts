import {
  fetchWithTimeout,
  UnsupportedPayloadError,
  UpstreamHttpError
} from "../../lib/http.js";
import type {
  AuthorityTermsByClassificationInput,
  AuthorityTermsByClassificationOutput,
  ResolveAuthorityInput,
  ResolveAuthorityOutput,
  SuggestClassificationCodesInput,
  SuggestClassificationCodesOutput
} from "../../lib/schemas.js";

const DEFAULT_SPARQL_URL = "https://id.ndl.go.jp/auth/ndla/sparql";

type Fetcher = (input: string | URL, init?: RequestInit) => Promise<Response>;

interface NdlAuthoritiesClientOptions {
  sparqlUrl?: string;
  fetcher?: Fetcher;
}

interface SparqlBindingValue {
  type: string;
  value: string;
}

interface SparqlResponse {
  results?: {
    bindings?: Record<string, SparqlBindingValue>[];
  };
}

type ResolveAuthorityQueryInput = Omit<
  ResolveAuthorityInput,
  "force_refresh" | "session_id"
>;
type AuthorityTermsByClassificationQueryInput = Omit<
  AuthorityTermsByClassificationInput,
  "force_refresh" | "session_id"
>;
type SuggestClassificationCodesQueryInput = Omit<
  SuggestClassificationCodesInput,
  "force_refresh" | "session_id"
>;

const CLASS_CODE_URI_PATTERN =
  /^https?:\/\/id\.ndl\.go\.jp\/class\/(ndc10|ndc9|ndc8|ndlc)\/(.+)$/i;

function bindingValue(binding: Record<string, SparqlBindingValue>, key: string) {
  return binding[key]?.value ?? null;
}

function normalizeAuthorityType(value: string | null): ResolveAuthorityOutput["items"][number]["type"] {
  if (!value) return "unknown";
  if (value.includes("personalNames")) return "person";
  if (value.includes("corporateNames")) return "corporate";
  if (value.includes("topicalTerms")) return "subject";
  if (value.includes("uniformTitles")) return "uniform_title";
  if (value.includes("genreForms")) return "genre";
  return "unknown";
}

function normalizeRelation(label: string | null) {
  if (label === "筆名") return "pseudonym" as const;
  if (label === "旧名") return "former_name" as const;
  if (label === "本名") return "real_name" as const;
  if (label) return "related_name" as const;
  return "unknown" as const;
}

function compactAuthorityTerm(label: string) {
  return label
    .replace(/,\s*\d{4}-\d{4}$/, "")
    .replace(/\s*[（(][ァ-ヶー・,\s]+[）)]/g, "")
    .replace(/[,\s]/g, "")
    .trim();
}

function unique(values: string[]) {
  return Array.from(new Set(values.filter((value) => value.length > 0)));
}

function escapeSparqlLiteral(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function buildLabelCandidates(query: string) {
  const compacted = compactAuthorityTerm(query);
  const candidates = [query, compacted];

  if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(compacted)) {
    const maxSplit = Math.min(compacted.length - 1, 4);
    for (let split = 1; split <= maxSplit; split += 1) {
      candidates.push(`${compacted.slice(0, split)}, ${compacted.slice(split)}`);
    }
  }

  return unique(candidates).map(escapeSparqlLiteral);
}

function normalizeClassificationScheme(value: string | null) {
  if (!value) return null;
  const normalized = value.toLowerCase();
  if (normalized === "ndc10") return "NDC10" as const;
  if (normalized === "ndc9") return "NDC9" as const;
  if (normalized === "ndc8") return "NDC8" as const;
  if (normalized === "ndlc") return "NDLC" as const;
  return null;
}

function parseClassificationCodeUri(uri: string | null) {
  if (!uri) return null;
  const match = uri.match(CLASS_CODE_URI_PATTERN);
  if (!match) return null;
  const scheme = normalizeClassificationScheme(match[1]);
  if (!scheme) return null;

  return {
    scheme,
    notation: decodeURIComponent(match[2]),
    uri
  };
}

async function readSparqlJson(response: Response): Promise<SparqlResponse> {
  const contentType = response.headers?.get("content-type") ?? null;
  if (contentType && !contentType.toLowerCase().includes("json")) {
    throw new UnsupportedPayloadError(
      `SPARQL JSON payload required but received ${contentType}`
    );
  }

  try {
    return (await response.json()) as SparqlResponse;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new UnsupportedPayloadError(
        "SPARQL JSON payload required but upstream returned non-JSON content"
      );
    }

    throw error;
  }
}

function buildSparqlQuery(input: ResolveAuthorityQueryInput) {
  const candidateFilters = buildLabelCandidates(input.query)
    .map(
      (candidate) =>
        `CONTAINS(STR(?label), "${candidate}") || EXISTS {
    ?authority xl:altLabel ?altNode .
    ?altNode xl:literalForm ?altMatch .
    FILTER(CONTAINS(STR(?altMatch), "${candidate}"))
  }`
    )
    .join(" ||\n    ");
  const typeFilter =
    input.type === "person"
      ? 'FILTER(CONTAINS(STR(?type), "personalNames"))'
      : input.type === "corporate"
        ? 'FILTER(CONTAINS(STR(?type), "corporateNames"))'
        : input.type === "subject"
          ? 'FILTER(CONTAINS(STR(?type), "topicalTerms"))'
          : input.type === "uniform_title"
            ? 'FILTER(CONTAINS(STR(?type), "uniformTitles"))'
            : input.type === "genre"
              ? 'FILTER(CONTAINS(STR(?type), "genreForms"))'
              : "";

  return `
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX xl: <http://www.w3.org/2008/05/skos-xl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX dcndl: <http://ndl.go.jp/dcndl/terms/>
SELECT ?authority ?label ?type ?reading ?romanized ?altLabel ?pseudonymName ?pseudonymNameLabel ?realName ?realNameLabel ?broader ?broaderLabel ?narrower ?narrowerLabel ?related ?relatedLabel
WHERE {
  ?authority rdfs:label ?label ;
             skos:inScheme ?type .
  FILTER(${candidateFilters})
  ${typeFilter}
  OPTIONAL { ?authority xl:prefLabel/dcndl:transcription ?reading . FILTER(LANGMATCHES(LANG(?reading), "ja-Kana")) }
  OPTIONAL { ?authority xl:prefLabel/dcndl:transcription ?romanized . FILTER(LANGMATCHES(LANG(?romanized), "ja-Latn")) }
  OPTIONAL { ?authority xl:altLabel ?alt . ?alt xl:literalForm ?altLabel . }
  OPTIONAL { ?authority dcndl:pseudonym ?pseudonymName . ?pseudonymName rdfs:label ?pseudonymNameLabel . }
  OPTIONAL { ?authority dcndl:realName ?realName . ?realName rdfs:label ?realNameLabel . }
  OPTIONAL { ?authority skos:broader ?broader . ?broader rdfs:label ?broaderLabel . }
  OPTIONAL { ?authority skos:narrower ?narrower . ?narrower rdfs:label ?narrowerLabel . }
  OPTIONAL { ?authority skos:related ?related . ?related rdfs:label ?relatedLabel . }
}
LIMIT ${input.limit * 20}
`;
}

function buildClassificationSparqlQuery(input: AuthorityTermsByClassificationQueryInput) {
  const escaped = input.classification.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const schemeUri =
    input.scheme === "NDC10"
      ? "http://id.ndl.go.jp/class/ndc10"
      : input.scheme === "NDC9"
        ? "http://id.ndl.go.jp/class/ndc9"
        : input.scheme === "NDC8"
          ? "http://id.ndl.go.jp/class/ndc8"
          : "http://id.ndl.go.jp/class/ndc6";

  return `
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX xl: <http://www.w3.org/2008/05/skos-xl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?authority ?label ?type ?altLabel ?classification
WHERE {
  ?authority rdfs:label ?label ;
             skos:inScheme ?type ;
             skos:relatedMatch ?classification .
  FILTER(CONTAINS(STR(?type), "topicalTerms"))
  FILTER(STR(?classification) = "${escaped}" || STRENDS(STR(?classification), "/${escaped}"))
  FILTER(CONTAINS(STR(?classification), "${schemeUri}"))
  OPTIONAL { ?authority xl:altLabel ?alt . ?alt xl:literalForm ?altLabel . }
}
LIMIT ${input.limit * 10}
`;
}

function buildClassificationCodesByTermQuery(input: SuggestClassificationCodesQueryInput) {
  const termFilters = buildLabelCandidates(input.term)
    .map(
      (candidate) =>
        `CONTAINS(STR(?label), "${candidate}") || EXISTS {
    ?authority xl:altLabel ?altNode .
    ?altNode xl:literalForm ?altMatch .
    FILTER(CONTAINS(STR(?altMatch), "${candidate}"))
  }`
    )
    .join(" ||\n    ");
  const schemeFilters = input.schemes
    .map((scheme) => {
      const path =
        scheme === "NDC10"
          ? "ndc10"
          : scheme === "NDC9"
            ? "ndc9"
            : scheme === "NDC8"
              ? "ndc8"
              : "ndlc";

      return `CONTAINS(STR(?classification), "http://id.ndl.go.jp/class/${path}/")`;
    })
    .join(" || ");

  return `
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX xl: <http://www.w3.org/2008/05/skos-xl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?authority ?label ?type ?altLabel ?classification
WHERE {
  ?authority rdfs:label ?label ;
             skos:inScheme ?type ;
             skos:relatedMatch ?classification .
  FILTER(CONTAINS(STR(?type), "topicalTerms"))
  FILTER(${termFilters})
  FILTER(${schemeFilters})
  OPTIONAL { ?authority xl:altLabel ?alt . ?alt xl:literalForm ?altLabel . }
}
LIMIT ${input.concept_limit * 20}
`;
}

function addLinkedTerm(
  items: { label: string; authority_uri: string | null }[],
  label: string | null,
  authorityUri: string | null
) {
  if (!label) return;
  if (items.some((item) => item.label === label && item.authority_uri === authorityUri)) return;
  items.push({ label, authority_uri: authorityUri });
}

function buildCaution(
  requestedType: ResolveAuthorityQueryInput["type"],
  items: ResolveAuthorityOutput["items"] = []
) {
  const itemTypes = new Set(items.map((item) => item.type));
  const identityOnly =
    requestedType === "person" ||
    requestedType === "corporate" ||
    (requestedType === "all" &&
      itemTypes.size > 0 &&
      Array.from(itemTypes).every((type) => type === "person" || type === "corporate"));

  if (identityOnly) {
    return "same_identity_terms は同一人物・同一団体の別名義です。名義別に探す場合とまとめて探す場合を分けてください。";
  }
  if (requestedType === "uniform_title") {
    return "variant_terms は同一著作の翻訳タイトル・別タイトル候補です。タイトルに含まれる語だけでなく著作典拠として確認してください。";
  }
  if (requestedType === "genre") {
    return "genre は資料のテーマではなく形式・ジャンルです。漫画についての研究書を探す場合は subject も確認してください。";
  }
  return "reference_terms は上位語・下位語・関連語を含み、調査意図を広げる可能性があります。必要時のみ使ってください。";
}

export function createNdlAuthoritiesClient(options: NdlAuthoritiesClientOptions = {}) {
  const sparqlUrl = options.sparqlUrl ?? DEFAULT_SPARQL_URL;
  const fetcher: Fetcher =
    options.fetcher ?? ((input, init) => fetchWithTimeout(input, init));

  return {
    async resolve(input: ResolveAuthorityQueryInput): Promise<ResolveAuthorityOutput> {
      const url = new URL(sparqlUrl);
      url.searchParams.set("query", buildSparqlQuery(input));
      url.searchParams.set("format", "application/sparql-results+json");

      const response = await fetcher(url, {
        headers: { accept: "application/sparql-results+json, application/json" }
      });
      if (!response.ok) {
        throw new UpstreamHttpError(response.status, response.statusText);
      }

      const payload = await readSparqlJson(response);
      const bindings = payload.results?.bindings;
      if (!Array.isArray(bindings)) {
        throw new UnsupportedPayloadError("SPARQL JSON results are required");
      }

      const byUri = new Map<string, ResolveAuthorityOutput["items"][number]>();
      for (const binding of bindings) {
        const authorityUri = bindingValue(binding, "authority");
        const label = bindingValue(binding, "label");
        if (!authorityUri || !label) continue;

        const item =
          byUri.get(authorityUri) ??
          {
            authority_uri: authorityUri,
            id: authorityUri.split("/").pop() ?? null,
            type: normalizeAuthorityType(bindingValue(binding, "type")),
            label,
            label_reading: null,
            label_romanized: null,
            variant_labels: [],
            same_identity_names: [],
            broader_terms: [],
            narrower_terms: [],
            related_terms: [],
            source_metadata: {}
          };

        item.label_reading ??= bindingValue(binding, "reading");
        item.label_romanized ??= bindingValue(binding, "romanized");
        const altLabel = bindingValue(binding, "altLabel");
        if (altLabel && !item.variant_labels.includes(altLabel)) {
          item.variant_labels.push(altLabel);
        }

        if (item.type === "person" || item.type === "corporate") {
          const linkedNames = [
            {
              label: bindingValue(binding, "pseudonymNameLabel"),
              authority_uri: bindingValue(binding, "pseudonymName"),
              relation: normalizeRelation("筆名"),
              relation_label: "筆名"
            },
            {
              label: bindingValue(binding, "realNameLabel"),
              authority_uri: bindingValue(binding, "realName"),
              relation: normalizeRelation("本名"),
              relation_label: "本名"
            }
          ];
          for (const linked of linkedNames) {
            if (!linked.label) continue;
            if (!item.same_identity_names.some((entry) => entry.label === linked.label)) {
              item.same_identity_names.push({
                label: linked.label,
                authority_uri: linked.authority_uri,
                relation: linked.relation,
                relation_label: linked.relation_label
              });
            }
          }
        }

        addLinkedTerm(item.broader_terms, bindingValue(binding, "broaderLabel"), bindingValue(binding, "broader"));
        addLinkedTerm(item.narrower_terms, bindingValue(binding, "narrowerLabel"), bindingValue(binding, "narrower"));
        if (item.type !== "person" && item.type !== "corporate") {
          addLinkedTerm(item.related_terms, bindingValue(binding, "relatedLabel"), bindingValue(binding, "related"));
        }
        byUri.set(authorityUri, item);
      }

      const total = byUri.size;
      const items = Array.from(byUri.values()).slice(0, input.limit);
      const preferredTerms = unique(items.map((item) => compactAuthorityTerm(item.label)));
      const variantTerms = unique(items.flatMap((item) => item.variant_labels.map(compactAuthorityTerm)));
      const sameIdentityTerms = unique(
        items.flatMap((item) => item.same_identity_names.map((name) => compactAuthorityTerm(name.label)))
      );
      const referenceTerms = unique(
        items.flatMap((item) => [
          ...item.broader_terms.map((term) => compactAuthorityTerm(term.label)),
          ...item.narrower_terms.map((term) => compactAuthorityTerm(term.label)),
          ...item.related_terms.map((term) => compactAuthorityTerm(term.label))
        ])
      );

      return {
        query: input.query,
        type: input.type,
        total,
        limit: input.limit,
        items,
        search_hints: {
          preferred_terms: preferredTerms,
          variant_terms: variantTerms,
          same_identity_terms: sameIdentityTerms,
          reference_terms: referenceTerms,
          caution: buildCaution(input.type, items)
        }
      };
    },

    async findTermsByClassification(
      input: AuthorityTermsByClassificationQueryInput
    ): Promise<AuthorityTermsByClassificationOutput> {
      const url = new URL(sparqlUrl);
      url.searchParams.set("query", buildClassificationSparqlQuery(input));
      url.searchParams.set("format", "application/sparql-results+json");

      const response = await fetcher(url, {
        headers: { accept: "application/sparql-results+json, application/json" }
      });
      if (!response.ok) {
        throw new UpstreamHttpError(response.status, response.statusText);
      }

      const payload = await readSparqlJson(response);
      const bindings = payload.results?.bindings;
      if (!Array.isArray(bindings)) {
        throw new UnsupportedPayloadError("SPARQL JSON results are required");
      }

      const byUri = new Map<string, ResolveAuthorityOutput["items"][number]>();
      for (const binding of bindings) {
        const authorityUri = bindingValue(binding, "authority");
        const label = bindingValue(binding, "label");
        if (!authorityUri || !label) continue;

        const item =
          byUri.get(authorityUri) ??
          {
            authority_uri: authorityUri,
            id: authorityUri.split("/").pop() ?? null,
            type: normalizeAuthorityType(bindingValue(binding, "type")),
            label,
            label_reading: null,
            label_romanized: null,
            variant_labels: [],
            same_identity_names: [],
            broader_terms: [],
            narrower_terms: [],
            related_terms: [],
            source_metadata: {
              classification: bindingValue(binding, "classification")
            }
          };
        const altLabel = bindingValue(binding, "altLabel");
        if (altLabel && !item.variant_labels.includes(altLabel)) {
          item.variant_labels.push(altLabel);
        }
        byUri.set(authorityUri, item);
      }

      const total = byUri.size;
      const items = Array.from(byUri.values()).slice(0, input.limit);
      return {
        classification: {
          scheme: input.scheme,
          notation: input.classification
        },
        total,
        limit: input.limit,
        items,
        search_hints: {
          preferred_terms: unique(items.map((item) => compactAuthorityTerm(item.label))),
          reference_terms: unique(items.flatMap((item) => item.variant_labels.map(compactAuthorityTerm))),
          caution:
            "分類から得た件名標目は未知文献探索の入口です。分類範囲が広い場合や NDC の版が異なる場合は、年代・資料種別・分類前方一致などと組み合わせて絞り込んでください。"
        }
      };
    },

    async suggestClassificationCodes(
      input: SuggestClassificationCodesQueryInput
    ): Promise<SuggestClassificationCodesOutput> {
      const url = new URL(sparqlUrl);
      url.searchParams.set("query", buildClassificationCodesByTermQuery(input));
      url.searchParams.set("format", "application/sparql-results+json");

      const response = await fetcher(url, {
        headers: { accept: "application/sparql-results+json, application/json" }
      });
      if (!response.ok) {
        throw new UpstreamHttpError(response.status, response.statusText);
      }

      const payload = await readSparqlJson(response);
      const bindings = payload.results?.bindings;
      if (!Array.isArray(bindings)) {
        throw new UnsupportedPayloadError("SPARQL JSON results are required");
      }

      const byUri = new Map<string, SuggestClassificationCodesOutput["items"][number]>();
      for (const binding of bindings) {
        const authorityUri = bindingValue(binding, "authority");
        const label = bindingValue(binding, "label");
        const code = parseClassificationCodeUri(bindingValue(binding, "classification"));
        if (!authorityUri || !label || !code || !input.schemes.includes(code.scheme)) {
          continue;
        }

        const item =
          byUri.get(authorityUri) ??
          {
            authority_uri: authorityUri,
            id: authorityUri.split("/").pop() ?? null,
            label,
            variant_labels: [],
            classification_codes: []
          };

        const altLabel = bindingValue(binding, "altLabel");
        if (altLabel && !item.variant_labels.includes(altLabel)) {
          item.variant_labels.push(altLabel);
        }
        if (!item.classification_codes.some((entry) => entry.uri === code.uri)) {
          item.classification_codes.push(code);
        }
        byUri.set(authorityUri, item);
      }

      const items = Array.from(byUri.values()).slice(0, input.concept_limit);
      for (const item of items) {
        item.classification_codes.sort((a, b) => {
          const schemeOrder =
            input.schemes.indexOf(a.scheme) - input.schemes.indexOf(b.scheme);
          if (schemeOrder !== 0) {
            return schemeOrder;
          }

          return a.notation.localeCompare(b.notation, "ja");
        });
      }

      const allCodes = items.flatMap((item) => item.classification_codes);
      const orderedCodes = input.schemes.flatMap((scheme) =>
        allCodes
          .filter((code) => code.scheme === scheme)
          .sort((a, b) => a.notation.localeCompare(b.notation, "ja"))
      );
      const seenNotations = new Set<string>();
      const distinctCodes = orderedCodes.filter((code) => {
        if (seenNotations.has(code.notation)) {
          return false;
        }
        seenNotations.add(code.notation);
        return true;
      });
      const usedCodes = distinctCodes.slice(0, input.max_codes);
      const suggestedCategoryParam = usedCodes.map((code) => code.notation).join(" ");

      return {
        term: input.term,
        schemes: input.schemes,
        concept_limit: input.concept_limit,
        max_codes: input.max_codes,
        total_concepts: byUri.size,
        total_codes: distinctCodes.length,
        used_codes: usedCodes,
        items,
        suggested_category_param: suggestedCategoryParam,
        suggested_search: suggestedCategoryParam
          ? {
              tool: "jp_lit_search",
              args: {
                query: input.term,
                source: "cinii_books",
                filters: {
                  cinii: {
                    category: suggestedCategoryParam
                  }
                }
              }
            }
          : null,
        caution:
          "分類記号は未知の図書探索を広げる補助線です。CiNii Books category は分類記号に基づく絞り込みなので、候補は NDL / CiNii detail / 所蔵情報で再確認してください。"
      };
    }
  };
}

export type NdlAuthoritiesClient = ReturnType<typeof createNdlAuthoritiesClient>;
