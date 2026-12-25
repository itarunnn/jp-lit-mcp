import { normalizeDoi } from "../externalWork/matching.js";
import { summarizeSearchTotal } from "../../lib/searchContext.js";
import { normalizeIssuedAt } from "../../lib/date.js";
import type { SearchItem, SourceName } from "../../lib/types.js";
import { normalizeText } from "../../lib/normalize.js";
import type { SearchResult } from "../types.js";

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as JsonRecord;
}

function readString(value: unknown): string | null {
  if (typeof value === "string") {
    return normalizeText(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      const text = readString(entry);

      if (text) {
        return text;
      }
    }

    return null;
  }

  const record = asRecord(value);
  if (!record) {
    return null;
  }

  return (
    readString(record["@value"]) ??
    readString(record["@id"]) ??
    readString(record.title) ??
    readString(record.name) ??
    readString(record.link)
  );
}

function readStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => readStringList(entry)).filter(Boolean);
  }

  const text = readString(value);

  return text ? [text] : [];
}

function readAuthors(value: unknown) {
  const entries = Array.isArray(value) ? value : value == null ? [] : [value];

  return entries.flatMap((entry) => {
    const record = asRecord(entry);
    const name =
      readString(record?.["foaf:name"]) ??
      readString(record?.name) ??
      readString(entry);

    return name
      ? [
          {
            name,
            role: "author"
          }
        ]
      : [];
  });
}

function readIdentifiers(value: unknown): Record<string, unknown> {
  const entries = Array.isArray(value) ? value : value == null ? [] : [value];
  const identifiers: Record<string, unknown> = {};

  for (const entry of entries) {
    const record = asRecord(entry);
    const identifierRecord = asRecord(record?.identifier) ?? record;
    const type = readString(identifierRecord?.["@type"]);
    const identifierValue =
      readString(identifierRecord?.["@value"]) ?? readString(identifierRecord);

    if (!type || !identifierValue) {
      continue;
    }

    identifiers[type.toLowerCase()] = identifierValue;
  }

  return identifiers;
}

function readCrid(record: JsonRecord): string {
  const rawId =
    readString(record["@id"]) ??
    readString(asRecord(record.link)?.["@id"]) ??
    readString(asRecord(record["rdfs:seeAlso"])?.["@id"]);

  if (!rawId) {
    return "missing-crid";
  }

  return rawId
    .replace(/\.json$/i, "")
    .replace(/\.rdf$/i, "")
    .split("/")
    .filter(Boolean)
    .at(-1) ?? rawId;
}

function toIssuedFields(value: string | null) {
  const dateInfo = normalizeIssuedAt(value);

  if (dateInfo.issuedAtPrecision === "unknown") {
    return {
      issued_at: null,
      issued_at_label: dateInfo.issuedAtLabel,
      issued_at_precision: "unknown" as const
    };
  }

  return {
    issued_at: dateInfo.issuedAt,
    issued_at_label: dateInfo.issuedAtLabel,
    issued_at_precision: dateInfo.issuedAtPrecision
  };
}

function toCiniiSource(source: SourceName): SearchItem["source"] {
  if (
    source === "cinii_articles" ||
    source === "cinii_dissertations" ||
    source === "cinii_books"
  ) {
    return source;
  }

  return "cinii_articles";
}

function doiMetadata(record: JsonRecord) {
  const values = (value: unknown): unknown[] => Array.isArray(value) ? value : [value];
  const candidates = [...values(record["prism:doi"])];
  for (const value of values(record["dc:identifier"])) {
    const id = asRecord(value);
    if (id?.["@type"] === "cir:DOI") candidates.push(id["@value"]);
  }
  const dois = [...new Set(candidates.map(value => normalizeDoi(readString(value)))
    .filter((doi): doi is string => !!doi && /^10\.\d{4,9}\/[^\s\x00-\x1f]+$/u.test(doi)))];
  if (!dois.length) return {};
  return { source_metadata: dois.length === 1 ? { doi: dois[0] } : { doi_candidates: dois } };
}

export function mapCiniiResearchSearchEntry(
  entry: unknown,
  source: SourceName = "cinii_articles"
): SearchItem {
  const record = asRecord(entry) ?? {};
  const issuedSource =
    readString(record["prism:publicationDate"]) ??
    readString(record["dc:date"]);
  const rawUrl =
    readString(asRecord(record.link)?.["@id"]) ??
    readString(record["@id"]) ??
    null;
  const url = rawUrl ? rawUrl.replace(/\.json$/i, "") : null;

  return {
    source: toCiniiSource(source),
    source_id: readCrid(record),
    ...doiMetadata(record),
    title:
      readString(record.title) ??
      readString(record["dc:title"]) ??
      readString(record["prism:publicationName"]) ??
      "Untitled",
    subtitle: null,
    title_reading: null,
    authors: readAuthors(record["dc:creator"] ?? record.creator),
    publisher:
      readString(record["dc:publisher"]) ??
      readString(record.publisher) ??
      null,
    journal_title: readString(record["prism:publicationName"]) ?? null,
    ...toIssuedFields(issuedSource),
    summary:
      readString(record.description) ??
      readString(record["dc:description"]) ??
      null,
    url,
    availability: {
      online: Boolean(url),
      digital_collection: false
    },
    material_type: readString(record["dc:type"]) ?? null,
    subjects: [],
    table_of_contents: [],
    duplicate_key: null,
    duplicate_count: 1,
    related_records: []
  };
}

export function mapCiniiResearchSearchResponse(payload: unknown): SearchResult {
  return mapCiniiSearchResponseForSource(payload, "cinii_articles");
}

export function mapCiniiSearchResponseForSource(
  payload: unknown,
  source: SourceName
): SearchResult {
  const record = asRecord(payload) ?? {};
  const items = Array.isArray(record.items)
    ? record.items.map((entry) => mapCiniiResearchSearchEntry(entry, source))
    : [];
  const total = Number(record["opensearch:totalResults"]);

  return {
    summary: summarizeSearchTotal(record["opensearch:totalResults"], "completed", Number.isFinite(total) ? "unknown" : "returned_count"),
    total: Number.isFinite(total) ? total : items.length,
    items
  };
}

export function readCiniiIdentifiers(payload: unknown) {
  return readIdentifiers(payload);
}

export function readCiniiString(payload: unknown) {
  return readString(payload);
}

export function readCiniiStringList(payload: unknown) {
  return readStringList(payload);
}

export function readCiniiAuthors(payload: unknown) {
  return readAuthors(payload);
}
