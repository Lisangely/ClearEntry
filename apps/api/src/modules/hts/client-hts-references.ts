import {
  DB_IMPORTS_HISTORICAL_REFERENCE_LABEL,
  JT_COMPUTERS_HISTORICAL_REFERENCE_LABEL,
  normalizeClientCountry,
  normalizeClientHtsDigits,
  normalizeClientProductCode,
  normalizeClientProductName,
  type ClientHtsCompanyMappingResult,
  type ClientHtsImportPreviewSummary,
  type ImportClientHtsReferenceRow,
} from "@clearentry/shared";
import { normalizeHtsForApproval } from "./hts-auto-approval";

export interface ParsedClientHtsWorkbookRow {
  productName: string;
  countryOfOrigin: string | null;
  productCode: string | null;
  componentContents: string | null;
  parentProductCode: string | null;
  documentHtsCode: string | null;
  modifiedHtsCode: string | null;
  referenceHtsCode: string | null;
  declarationsNeeded: string | null;
  sourceRowNumber: number;
  hasInternalConflict: boolean;
  notes: string | null;
  excludedReason: string | null;
}

export interface ClientHtsWorkbookParseResult {
  sourceLabel: string;
  rows: ParsedClientHtsWorkbookRow[];
  acceptedRows: ImportClientHtsReferenceRow[];
  excluded: ParsedClientHtsWorkbookRow[];
  duplicates: ParsedClientHtsWorkbookRow[];
  flagged: ParsedClientHtsWorkbookRow[];
  summary: ClientHtsImportPreviewSummary;
}

/** Modest ranking aid — never fabricates confidence beyond existing score caps. */
export const CLIENT_HTS_REFERENCE_BOOST = 18;

export function clientHtsCodesConflict(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const a = normalizeHtsForApproval(left);
  const b = normalizeHtsForApproval(right);
  if (!a || !b) return false;
  return a !== b;
}

export function detectClientReferenceInternalConflict(input: {
  documentHtsCode?: string | null;
  modifiedHtsCode?: string | null;
  referenceHtsCode?: string | null;
}): boolean {
  const codes = [
    input.documentHtsCode,
    input.modifiedHtsCode,
    input.referenceHtsCode,
  ]
    .map((code) => normalizeHtsForApproval(code))
    .filter((code): code is string => Boolean(code));
  return new Set(codes).size > 1;
}

export function buildClientHtsImportRow(
  row: ParsedClientHtsWorkbookRow,
): ImportClientHtsReferenceRow | null {
  if (!row.productName.trim() || !row.referenceHtsCode) {
    return null;
  }
  const referenceDigits = normalizeClientHtsDigits(row.referenceHtsCode);
  if (!referenceDigits || referenceDigits.length < 4) {
    return null;
  }
  return {
    productName: row.productName.trim(),
    countryOfOrigin: row.countryOfOrigin,
    productCode: row.productCode,
    componentContents: row.componentContents,
    parentProductCode: row.parentProductCode,
    referenceHtsCode: row.referenceHtsCode.trim(),
    documentHtsCode: row.documentHtsCode,
    modifiedHtsCode: row.modifiedHtsCode,
    declarationsNeeded: row.declarationsNeeded,
    sourceRowNumber: row.sourceRowNumber,
    notes: row.notes,
  };
}

function mapCompanyByPredicates(
  companies: Array<{ id: string; name: string; code: string }>,
  query: string,
  predicates: Array<
    (company: { id: string; name: string; code: string }) => boolean
  >,
  messages: {
    matched: (company: { name: string; code: string }) => string;
    ambiguous: string;
    notFound: string;
    looseAmbiguous: string;
    looseFilter: (company: { id: string; name: string; code: string }) => boolean;
  },
): ClientHtsCompanyMappingResult {
  const candidates = companies.filter((company) =>
    predicates.some((predicate) => predicate(company)),
  );

  if (candidates.length === 1) {
    const match = candidates[0]!;
    return {
      status: "matched",
      query,
      matchedCompanyId: match.id,
      matchedCompanyName: match.name,
      matchedCompanyCode: match.code,
      candidates,
      message: messages.matched(match),
    };
  }

  if (candidates.length > 1) {
    return {
      status: "ambiguous",
      query,
      matchedCompanyId: null,
      matchedCompanyName: null,
      matchedCompanyCode: null,
      candidates,
      message: messages.ambiguous,
    };
  }

  const loose = companies.filter(messages.looseFilter);
  return {
    status: loose.length > 0 ? "ambiguous" : "not_found",
    query,
    matchedCompanyId: null,
    matchedCompanyName: null,
    matchedCompanyCode: null,
    candidates: loose,
    message: loose.length > 0 ? messages.looseAmbiguous : messages.notFound,
  };
}

export function resolveJtComputersCompanyMapping(
  companies: Array<{ id: string; name: string; code: string }>,
  query = "JT Computers",
): ClientHtsCompanyMappingResult {
  return mapCompanyByPredicates(
    companies,
    query,
    [
      (company) => {
        const name = normalizeClientProductName(company.name);
        const code = normalizeClientProductName(company.code);
        return (
          (name.includes("jt") &&
            (name.includes("computer") || name.includes("computers"))) ||
          code === "jtcomp" ||
          code === "jt computers"
        );
      },
    ],
    {
      matched: (match) =>
        `Mapped workbook to company ${match.name} (${match.code}).`,
      ambiguous:
        "Multiple companies resemble JT Computers. Import was not applied to live data; choose an explicit companyId in an isolated test environment.",
      notFound:
        "No company matching JT Computers was found. Create or select the company explicitly in an isolated test environment before importing references.",
      looseAmbiguous:
        "JT Computers could not be identified unambiguously from company records. Report mapping before any live import.",
      looseFilter: (company) => {
        const name = normalizeClientProductName(company.name);
        return name.includes("jt computers") || name.includes("jt computer");
      },
    },
  );
}

export function resolveDbImportsCompanyMapping(
  companies: Array<{ id: string; name: string; code: string }>,
  query = "DB Imports",
): ClientHtsCompanyMappingResult {
  return mapCompanyByPredicates(
    companies,
    query,
    [
      (company) => {
        const name = normalizeClientProductName(company.name);
        const code = normalizeClientProductCode(company.code);
        return (
          (name.includes("db") && name.includes("import")) ||
          code === "dbimports" ||
          code === "dbimport" ||
          code === "dbimp"
        );
      },
    ],
    {
      matched: (match) =>
        `Mapped workbook to company ${match.name} (${match.code}).`,
      ambiguous:
        "Multiple companies resemble DB Imports. Import was not applied to live data; choose an explicit companyId after reviewing candidates.",
      notFound:
        "No company matching DB Imports was found. Create or select the company explicitly before any live beta import.",
      looseAmbiguous:
        "DB Imports could not be identified unambiguously from company records. Report mapping candidates before any live import.",
      looseFilter: (company) => {
        const name = normalizeClientProductName(company.name);
        const code = normalizeClientProductCode(company.code);
        return (
          name.includes("db import") ||
          name.includes("dbimports") ||
          code.includes("dbimp")
        );
      },
    },
  );
}

export function resolveClientCompanyMapping(
  clientKey: "db_imports" | "jt_computers" | "generic",
  companies: Array<{ id: string; name: string; code: string }>,
  query?: string,
): ClientHtsCompanyMappingResult {
  if (clientKey === "db_imports") {
    return resolveDbImportsCompanyMapping(companies, query ?? "DB Imports");
  }
  if (clientKey === "jt_computers") {
    return resolveJtComputersCompanyMapping(companies, query ?? "JT Computers");
  }
  return {
    status: "not_found",
    query: query ?? "generic",
    matchedCompanyId: null,
    matchedCompanyName: null,
    matchedCompanyCode: null,
    candidates: [],
    message:
      "Generic client key requires an explicit companyId; no automatic mapping was applied.",
  };
}

export function defaultSourceLabelForClient(
  clientKey: "db_imports" | "jt_computers" | "generic",
): string {
  if (clientKey === "db_imports") return DB_IMPORTS_HISTORICAL_REFERENCE_LABEL;
  if (clientKey === "jt_computers") return JT_COMPUTERS_HISTORICAL_REFERENCE_LABEL;
  return "Client Historical Reference";
}

export function clientReferenceLookupKeys(input: {
  productName: string;
  countryOfOrigin?: string | null;
  productCode?: string | null;
}) {
  return {
    normalizedProductName: normalizeClientProductName(input.productName),
    normalizedCountryOfOrigin: normalizeClientCountry(input.countryOfOrigin),
    normalizedProductCode: normalizeClientProductCode(input.productCode),
  };
}

export function scoreClientHtsHintBoost(
  candidateNormalizedCode: string,
  clientHtsHint: string | null | undefined,
): { boost: number; matched: boolean } {
  if (!clientHtsHint || clientHtsHint.length < 4) {
    return { boost: 0, matched: false };
  }
  const code = candidateNormalizedCode;
  if (code === clientHtsHint) {
    return { boost: CLIENT_HTS_REFERENCE_BOOST, matched: true };
  }
  if (code.startsWith(clientHtsHint) || clientHtsHint.startsWith(code)) {
    const shared = Math.min(code.length, clientHtsHint.length);
    if (shared >= 8) {
      return { boost: Math.min(12, CLIENT_HTS_REFERENCE_BOOST - 6), matched: true };
    }
    if (shared >= 6) {
      return { boost: 6, matched: true };
    }
  }
  return { boost: 0, matched: false };
}

function headerIndex(headers: string[], aliases: string[]): number {
  const normalized = headers.map((header) =>
    normalizeClientProductName(String(header ?? "")),
  );
  for (const alias of aliases) {
    const target = normalizeClientProductName(alias);
    const exact = normalized.findIndex((header) => header === target);
    if (exact >= 0) return exact;
  }
  for (const alias of aliases) {
    const target = normalizeClientProductName(alias);
    const partial = normalized.findIndex(
      (header) => header.includes(target) || target.includes(header),
    );
    if (partial >= 0) return partial;
  }
  return -1;
}

function cellText(row: unknown[], index: number): string | null {
  if (index < 0 || index >= row.length) return null;
  const value = row[index];
  if (value == null) return null;
  const text = String(value).trim();
  return text === "" ? null : text;
}

function isTotalsOrSkidRow(
  row: unknown[],
  productName: string | null,
  referenceHtsCode: string | null,
  productCode: string | null,
): boolean {
  const joined = row
    .map((cell) => String(cell ?? "").toLowerCase())
    .join(" ");
  // Footer / reconciliation rows only — do not treat "1 box Skid A" product
  // packaging lines as totals.
  if (
    /total boxes|original order total|added from skid sheets|difference \(must be|skid summary|\ball skids\b/.test(
      joined,
    )
  ) {
    return true;
  }
  if (/^skid [ab]\b/.test(joined.trim()) || /\bskid summary\b/.test(joined)) {
    return true;
  }
  // Bare "Check" / blank footer rows without product identity.
  if (!productName && !referenceHtsCode && !productCode) {
    if (/\bcheck\b|total weight|total boxes/.test(joined)) return true;
  }
  // Explicit skid weight summary rows (no HS tariff / product code).
  if (
    !referenceHtsCode &&
    !productCode &&
    /^(skid [ab]|all skids)\b/.test(String(row[1] ?? "").trim().toLowerCase())
  ) {
    return true;
  }
  return false;
}

function parseComponentContents(value: string | null): {
  contents: string | null;
  position: number | null;
  ofTotal: number | null;
} {
  if (!value) return { contents: null, position: null, ofTotal: null };
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d+)\s*of\s*(\d+)$/i);
  if (!match) return { contents: trimmed, position: null, ofTotal: null };
  return {
    contents: `${match[1]} of ${match[2]}`,
    position: Number(match[1]),
    ofTotal: Number(match[2]),
  };
}

/**
 * Parse DB Imports commercial-invoice style workbooks (Sheet1).
 * Product lines only — totals/skids are excluded. Does not create shipments.
 */
export function parseDbImportsCommercialInvoiceWorkbook(
  sheetRows: unknown[][],
  options?: { sourceLabel?: string; headerRowIndex?: number },
): ClientHtsWorkbookParseResult {
  const sourceLabel =
    options?.sourceLabel?.trim() || DB_IMPORTS_HISTORICAL_REFERENCE_LABEL;
  const headerRowIndex = options?.headerRowIndex ?? 0;
  const headers = (sheetRows[headerRowIndex] ?? []).map((cell) =>
    String(cell ?? ""),
  );
  const productNameIdx = headerIndex(headers, ["Product Name"]);
  const countryIdx = headerIndex(headers, ["Country of Origin"]);
  const productCodeIdx = headerIndex(headers, ["Product Code"]);
  const htsIdx = headerIndex(headers, ["HS Tariff", "HTS", "HS Code"]);
  const contentsIdx = headerIndex(headers, ["Contents"]);
  const usmcaIdx = headerIndex(headers, [
    "USMC Compliant",
    "USMCA Compliant",
    "USMCA",
  ]);
  const descriptionIdx = headerIndex(headers, [
    "12. Specification of commodities (kind of packages, marks and numbers, general description and characteristics, i.e., grade, quality)",
    "Specification of commodities",
  ]);

  const parsed: ParsedClientHtsWorkbookRow[] = [];
  let openParentProductCode: string | null = null;
  let openParentOfTotal: number | null = null;

  for (let index = headerRowIndex + 1; index < sheetRows.length; index += 1) {
    const row = sheetRows[index] ?? [];
    const excelRow = index + 1;
    const productName = cellText(row, productNameIdx);
    const productCode = cellText(row, productCodeIdx);
    const countryOfOrigin = cellText(row, countryIdx);
    const referenceHtsCode = cellText(row, htsIdx);
    const contentsRaw = cellText(row, contentsIdx);
    const description = cellText(row, descriptionIdx);
    const usmca = cellText(row, usmcaIdx);
    const component = parseComponentContents(contentsRaw);

    if (isTotalsOrSkidRow(row, productName, referenceHtsCode, productCode)) {
      parsed.push({
        productName: productName ?? "",
        countryOfOrigin,
        productCode,
        componentContents: component.contents,
        parentProductCode: null,
        documentHtsCode: referenceHtsCode,
        modifiedHtsCode: null,
        referenceHtsCode,
        declarationsNeeded: null,
        sourceRowNumber: excelRow,
        hasInternalConflict: false,
        notes: "Excluded totals/skid summary row",
        excludedReason: "totals_or_skid",
      });
      continue;
    }

    if (!productName || !referenceHtsCode) {
      if (!productName && !referenceHtsCode && !productCode) {
        continue;
      }
      parsed.push({
        productName: productName ?? "",
        countryOfOrigin,
        productCode,
        componentContents: component.contents,
        parentProductCode: null,
        documentHtsCode: referenceHtsCode,
        modifiedHtsCode: null,
        referenceHtsCode,
        declarationsNeeded: null,
        sourceRowNumber: excelRow,
        hasInternalConflict: false,
        notes: "Missing product name or HS Tariff",
        excludedReason: "incomplete_product_line",
      });
      continue;
    }

    if (component.position === 1 && component.ofTotal && component.ofTotal > 1) {
      openParentProductCode = productCode;
      openParentOfTotal = component.ofTotal;
    } else if (
      component.position != null &&
      component.ofTotal != null &&
      openParentOfTotal === component.ofTotal &&
      component.position > 1
    ) {
      // keep open parent
    } else if (component.position === 1 || component.ofTotal === 1) {
      openParentProductCode = null;
      openParentOfTotal = null;
    }

    const parentProductCode =
      component.position != null &&
      component.position > 1 &&
      openParentProductCode
        ? openParentProductCode
        : null;

    // USMCA column is recorded for audit only — never drives auto-approval.
    const notesParts = [
      description ? `Spec: ${description}` : null,
      usmca ? `USMCA compliant (source column, not auto-applied): ${usmca}` : null,
      parentProductCode
        ? `Kit component of product code ${parentProductCode}`
        : null,
    ].filter(Boolean);

    parsed.push({
      productName,
      countryOfOrigin,
      productCode,
      componentContents: component.contents,
      parentProductCode,
      documentHtsCode: referenceHtsCode,
      modifiedHtsCode: null,
      referenceHtsCode,
      declarationsNeeded: null,
      sourceRowNumber: excelRow,
      hasInternalConflict: false,
      notes: notesParts.length > 0 ? notesParts.join(" | ") : null,
      excludedReason: null,
    });

    if (
      component.position != null &&
      component.ofTotal != null &&
      component.position >= component.ofTotal
    ) {
      openParentProductCode = null;
      openParentOfTotal = null;
    }
  }

  return summarizeParsedClientHtsRows(parsed, sourceLabel);
}

export function summarizeParsedClientHtsRows(
  parsed: ParsedClientHtsWorkbookRow[],
  sourceLabel: string,
): ClientHtsWorkbookParseResult {
  const excluded = parsed.filter((row) => row.excludedReason);
  const productLines = parsed.filter((row) => !row.excludedReason);
  const seen = new Set<string>();
  const acceptedRows: ImportClientHtsReferenceRow[] = [];
  const duplicates: ParsedClientHtsWorkbookRow[] = [];
  const flagged: ParsedClientHtsWorkbookRow[] = [];

  for (const row of productLines) {
    const importRow = buildClientHtsImportRow(row);
    if (!importRow) {
      flagged.push({
        ...row,
        excludedReason: row.excludedReason ?? "invalid_hts",
      });
      continue;
    }
    if (row.hasInternalConflict) {
      flagged.push(row);
    }
    const dedupeKey = [
      normalizeClientProductName(importRow.productName),
      normalizeClientCountry(importRow.countryOfOrigin) ?? "",
      normalizeClientProductCode(importRow.productCode),
      normalizeClientHtsDigits(importRow.referenceHtsCode) ?? "",
    ].join("|");
    if (seen.has(dedupeKey)) {
      duplicates.push(row);
      continue;
    }
    seen.add(dedupeKey);
    acceptedRows.push(importRow);
  }

  return {
    sourceLabel,
    rows: parsed,
    acceptedRows,
    excluded,
    duplicates,
    flagged,
    summary: {
      accepted: acceptedRows.length,
      excluded: excluded.length,
      duplicates: duplicates.length,
      flagged: flagged.length,
      totalSourceRows: parsed.length,
      productLineRows: productLines.length,
      sourceLabel,
      disclaimer:
        "Historical client/broker codes for ranking aids only. Not legally verified. USMCA source columns are never used for auto-approval.",
    },
  };
}
