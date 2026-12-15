import {
  normalizeClientCountry,
  normalizeClientHtsDigits,
  normalizeClientProductName,
  type ClientHtsCompanyMappingResult,
  type ImportClientHtsReferenceRow,
} from "@clearentry/shared";
import { normalizeHtsForApproval } from "./hts-auto-approval";

export interface ParsedClientHtsWorkbookRow {
  productName: string;
  countryOfOrigin: string | null;
  documentHtsCode: string | null;
  modifiedHtsCode: string | null;
  referenceHtsCode: string | null;
  declarationsNeeded: string | null;
  sourceRowNumber: number;
  hasInternalConflict: boolean;
  notes: string | null;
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
    referenceHtsCode: row.referenceHtsCode.trim(),
    documentHtsCode: row.documentHtsCode,
    modifiedHtsCode: row.modifiedHtsCode,
    declarationsNeeded: row.declarationsNeeded,
    sourceRowNumber: row.sourceRowNumber,
    notes: row.notes,
  };
}

export function resolveJtComputersCompanyMapping(
  companies: Array<{ id: string; name: string; code: string }>,
  query = "JT Computers",
): ClientHtsCompanyMappingResult {
  const normalizedQuery = normalizeClientProductName(query);
  const candidates = companies.filter((company) => {
    const name = normalizeClientProductName(company.name);
    const code = normalizeClientProductName(company.code);
    return (
      name.includes("jt") &&
      (name.includes("computer") || name.includes("computers"))
    ) || code === "jtcomp" || code === "jt computers";
  });

  if (candidates.length === 1) {
    const match = candidates[0]!;
    return {
      status: "matched",
      query,
      matchedCompanyId: match.id,
      matchedCompanyName: match.name,
      matchedCompanyCode: match.code,
      candidates,
      message: `Mapped workbook to company ${match.name} (${match.code}).`,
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
      message:
        "Multiple companies resemble JT Computers. Import was not applied to live data; choose an explicit companyId in an isolated test environment.",
    };
  }

  // Broader name-only fallback for reporting, still not auto-applied.
  const loose = companies.filter((company) => {
    const name = normalizeClientProductName(company.name);
    return name.includes(normalizedQuery) || name.includes("jt");
  });

  return {
    status: loose.length > 0 ? "ambiguous" : "not_found",
    query,
    matchedCompanyId: null,
    matchedCompanyName: null,
    matchedCompanyCode: null,
    candidates: loose,
    message:
      loose.length > 0
        ? "JT Computers could not be identified unambiguously from company records. Report mapping before any live import."
        : "No company matching JT Computers was found. Create or select the company explicitly in an isolated test environment before importing references.",
  };
}

export function clientReferenceLookupKeys(input: {
  productName: string;
  countryOfOrigin?: string | null;
}) {
  return {
    normalizedProductName: normalizeClientProductName(input.productName),
    normalizedCountryOfOrigin: normalizeClientCountry(input.countryOfOrigin),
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
