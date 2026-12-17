import { createHash } from "node:crypto";
import type { DocumentLayoutKind } from "@clearentry/shared";

/** Normalize spreadsheet header cells for company fingerprint hashing. */
export function normalizeLayoutHeader(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Stable hash of normalized headers — company-scoped fingerprints, not global
 * hardcoded columns.
 */
export function computeLayoutFingerprintHash(headers: string[]): string {
  const normalized = headers
    .map(normalizeLayoutHeader)
    .filter(Boolean)
    .join("|");
  return createHash("sha256").update(normalized).digest("hex").slice(0, 40);
}

export function buildFieldToHeaderMapping(
  headers: string[],
  fieldIndexes: Partial<Record<string, number>>,
): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const [field, index] of Object.entries(fieldIndexes)) {
    if (index == null || index < 0 || index >= headers.length) continue;
    const label = String(headers[index] ?? "").trim();
    if (!label) continue;
    mapping[field] = label;
  }
  return mapping;
}

/**
 * Apply a company-stored header→field map over raw headers.
 * Fail-open: returns null when the mapping cannot resolve enough columns.
 */
export function applyCompanyLayoutMapping(
  headers: string[],
  mapping: Record<string, string>,
): Partial<Record<string, number>> | null {
  const normalizedHeaders = headers.map(normalizeLayoutHeader);
  const indexes: Partial<Record<string, number>> = {};
  for (const [field, headerLabel] of Object.entries(mapping)) {
    const want = normalizeLayoutHeader(headerLabel);
    if (!want) continue;
    const exact = normalizedHeaders.findIndex((header) => header === want);
    if (exact >= 0) {
      indexes[field] = exact;
      continue;
    }
    const partial = normalizedHeaders.findIndex(
      (header) => header.includes(want) || want.includes(header),
    );
    if (partial >= 0) indexes[field] = partial;
  }
  const hasDescription =
    indexes.description != null || indexes.commoditySpecification != null;
  const hasIdentity =
    indexes.sku != null ||
    indexes.productName != null ||
    indexes.documentHtsCode != null;
  if (!hasDescription && !hasIdentity) return null;
  return indexes;
}

export function productLearningFingerprint(input: {
  productName: string;
  countryOfOrigin?: string | null;
}): string {
  const name = normalizeLayoutHeader(input.productName);
  const coo = normalizeLayoutHeader(input.countryOfOrigin ?? "");
  return createHash("sha256").update(`${name}|${coo}`).digest("hex").slice(0, 32);
}

export function documentKindFromExtraction(
  kind: string | null | undefined,
): DocumentLayoutKind {
  if (kind === "commercial_invoice") return "commercial_invoice";
  if (kind === "packing_list") return "packing_list";
  if (kind === "customs_product_list") return "customs_product_list";
  return "other";
}
