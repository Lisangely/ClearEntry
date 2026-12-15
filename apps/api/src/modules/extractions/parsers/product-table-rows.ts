/**
 * Shared product-table boundary detection and row classification for
 * tabular commercial invoices and packing lists (XLSX and CSV).
 *
 * Does not hardcode sheet-specific row numbers. A table ends when footer /
 * totals / skid-summary structure appears after product detail rows.
 */

export type ProductTableRowKind =
  | "PRODUCT_DETAIL"
  | "DOCUMENT_TOTAL"
  | "SECTION_HEADER"
  | "SKID_OR_PALLET_SUMMARY"
  | "CHECK_OR_RECONCILIATION"
  | "NON_PRODUCT";

export interface ProductTableColumnIndexes {
  description?: number;
  productName?: number;
  commoditySpecification?: number;
  sku?: number;
  quantity?: number;
  unitPrice?: number;
  lineTotal?: number;
  countryOfOrigin?: number;
  documentHtsCode?: number;
  unitOfMeasure?: number;
  packages?: number;
  /** Optional kit/contents column (e.g. "1 of 3"). */
  contents?: number;
  /** Optional free-text cells scanned for labels (e.g. Total Weight). */
  extraLabelCells?: number[];
}

export interface ProductTableRowInput {
  /** Absolute index in the sheet/CSV row array (0-based). */
  absoluteIndex: number;
  /** 1-based source row number when known. */
  sourceRowNumber: number;
  cells: unknown[];
}

export interface ClassifiedProductTableRow {
  kind: ProductTableRowKind;
  absoluteIndex: number;
  sourceRowNumber: number;
  reason: string;
}

export interface DocumentTableTotals {
  totalBoxes: number | null;
  totalAmount: number | null;
  totalWeight: number | null;
  weightUnit: string | null;
}

export interface ClassifyProductTableResult {
  classifications: ClassifiedProductTableRow[];
  /** Absolute indexes that should import as products. */
  productAbsoluteIndexes: number[];
  /** First absolute index after the last PRODUCT_DETAIL (table boundary). */
  boundaryAbsoluteIndex: number | null;
  totals: DocumentTableTotals;
}

function cellText(row: unknown[], index: number | undefined): string {
  if (index == null || index < 0 || index >= row.length) return "";
  const value = row[index];
  if (value == null) return "";
  return String(value).trim();
}

function allCellTexts(row: unknown[]): string[] {
  return row
    .map((value) => String(value ?? "").trim())
    .filter((value) => value !== "");
}

function joinedRowText(row: unknown[]): string {
  return allCellTexts(row).join(" ").replace(/\s+/g, " ").trim();
}

function parseLooseNumber(value: string | null | undefined): number | null {
  if (value == null) return null;
  const cleaned = value.replace(/,/g, "").replace(/[^\d.-]/g, "");
  if (!cleaned || cleaned === "-" || cleaned === ".") return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function looksLikeHts(value: string): boolean {
  return /^\d{4}(\.\d{2,4}){1,3}$/.test(value.replace(/\s/g, ""));
}

function looksLikeContentsToken(value: string): boolean {
  return /^\d+\s+of\s+\d+$/i.test(value.trim());
}

function looksLikeDimensionToken(value: string): boolean {
  return /^\d+(\.\d+)?\s*[x×]\s*\d+(\.\d+)?(\s*[x×]\s*\d+(\.\d+)?)?$/i.test(
    value.trim(),
  );
}

function looksLikeWeightLabel(value: string): boolean {
  return /\b(total\s+)?weight\b/i.test(value) || /\b(lbs?|kg|kilograms?)\b/i.test(value);
}

const DOCUMENT_TOTAL_PATTERNS = [
  /^total\s+boxes\b/i,
  /^total\s+packages\b/i,
  /^total\s+cartons\b/i,
  /^total\s+cases\b/i,
  /^total\s+weight\b/i,
  /^total\s+(qty|quantity|amount|price)\b/i,
  /^(grand\s+)?total\b/i,
  /^subtotal\b/i,
  /^invoice\s+total\b/i,
  /^original\s+order\s+total\b/i,
  /^amount\s+due\b/i,
];

const CHECK_PATTERNS = [
  /^difference\b/i,
  /^check\b/i,
  /\btotals?\s+(do\s+not\s+)?match\b/i,
  /^must\s+be\s+\$?0/i,
];

const SKID_SECTION_PATTERNS = [
  /^skid\s+summary\b/i,
  /^pallet\s+summary\b/i,
  /^shipment\s+summary\b/i,
  /^package\s+summary\b/i,
];

const SKID_ROW_PATTERNS = [
  /^skid\s*[a-z0-9-]*$/i,
  /^pallet\s*[a-z0-9-]*$/i,
  /^all\s+skids\b/i,
  /^all\s+pallets\b/i,
];

function matchesAny(text: string, patterns: RegExp[]): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return patterns.some((pattern) => pattern.test(trimmed));
}

function labelishTexts(
  row: unknown[],
  indexes: ProductTableColumnIndexes,
): string[] {
  const texts = [
    cellText(row, indexes.description),
    cellText(row, indexes.productName),
    cellText(row, indexes.commoditySpecification),
    cellText(row, indexes.sku),
  ];
  for (const index of indexes.extraLabelCells ?? []) {
    texts.push(cellText(row, index));
  }
  // Also scan every non-empty cell for footer labels that sit outside mapped columns.
  for (const text of allCellTexts(row)) {
    if (!texts.includes(text)) texts.push(text);
  }
  return texts.filter(Boolean);
}

function classifySingleRow(
  row: unknown[],
  indexes: ProductTableColumnIndexes,
): { kind: ProductTableRowKind; reason: string } {
  const labels = labelishTexts(row, indexes);
  const joined = joinedRowText(row);
  const description = cellText(row, indexes.description);
  const productName = cellText(row, indexes.productName);
  const sku = cellText(row, indexes.sku);
  const quantityText = cellText(row, indexes.quantity);
  const unitPriceText = cellText(row, indexes.unitPrice);
  const lineTotalText = cellText(row, indexes.lineTotal);
  const origin = cellText(row, indexes.countryOfOrigin);
  const hts = cellText(row, indexes.documentHtsCode);
  const contents =
    cellText(row, indexes.contents) ||
    labels.find((text) => looksLikeContentsToken(text)) ||
    "";

  if (matchesAny(joined, CHECK_PATTERNS) || labels.some((text) => matchesAny(text, CHECK_PATTERNS))) {
    return {
      kind: "CHECK_OR_RECONCILIATION",
      reason: "Reconciliation / totals-check label",
    };
  }

  if (labels.some((text) => matchesAny(text, SKID_SECTION_PATTERNS))) {
    return {
      kind: "SECTION_HEADER",
      reason: "Skid/pallet summary section header",
    };
  }

  // Skid summary mini-header rows (Boxes (list), Dimensions, …) after a skid section.
  const headerishCount = labels.filter((text) =>
    /^(boxes?\s*\(|dimensions?\b|product\s+weight\b|skid\s*\(|total\s+weight\b|boxes\s*\(written\))/i.test(
      text,
    ),
  ).length;
  if (headerishCount >= 2 && !looksLikeHts(hts) && !unitPriceText) {
    return {
      kind: "SECTION_HEADER",
      reason: "Footer section column labels",
    };
  }

  if (
    labels.some((text) => matchesAny(text, SKID_ROW_PATTERNS)) ||
    matchesAny(description, SKID_ROW_PATTERNS) ||
    matchesAny(productName, SKID_ROW_PATTERNS)
  ) {
    return {
      kind: "SKID_OR_PALLET_SUMMARY",
      reason: "Skid/pallet summary row",
    };
  }

  if (
    labels.some((text) => matchesAny(text, DOCUMENT_TOTAL_PATTERNS)) ||
    matchesAny(description, DOCUMENT_TOTAL_PATTERNS)
  ) {
    return {
      kind: "DOCUMENT_TOTAL",
      reason: "Document total / aggregate label",
    };
  }

  const quantity = parseLooseNumber(quantityText);
  const unitPrice = parseLooseNumber(unitPriceText);
  const lineTotal = parseLooseNumber(lineTotalText);
  const hasHts = looksLikeHts(hts);
  const hasOrigin = Boolean(origin) && /^[A-Za-z]{2,}$/.test(origin);
  const hasContents = looksLikeContentsToken(contents);
  const identity =
    [description, productName, sku].find(
      (value) =>
        value &&
        !matchesAny(value, DOCUMENT_TOTAL_PATTERNS) &&
        !matchesAny(value, SKID_ROW_PATTERNS) &&
        !matchesAny(value, CHECK_PATTERNS) &&
        !looksLikeDimensionToken(value) &&
        !looksLikeWeightLabel(value) &&
        !/^(boxes?\s*\(|dimensions?\b)/i.test(value),
    ) ?? null;

  // Strong product detail: commercial identity plus customs/pricing structure.
  const productSignals =
    Number(Boolean(identity)) +
    Number(unitPrice != null) +
    Number(hasHts) +
    Number(hasOrigin) +
    Number(hasContents) +
    Number(quantity != null && (unitPrice != null || lineTotal != null || hasHts));

  if (identity && productSignals >= 2) {
    return {
      kind: "PRODUCT_DETAIL",
      reason: "Product identity with pricing/HTS/origin/contents signals",
    };
  }

  if (identity && quantity != null && (hasHts || unitPrice != null || hasOrigin)) {
    return {
      kind: "PRODUCT_DETAIL",
      reason: "Product identity with quantity and customs/price field",
    };
  }

  // Bare identity with no corroborating goods fields after a boundary is non-product.
  if (!identity && (lineTotal != null || quantity != null)) {
    return {
      kind: "NON_PRODUCT",
      reason: "Numeric row without product identity",
    };
  }

  if (identity && productSignals < 2) {
    return {
      kind: "NON_PRODUCT",
      reason: "Weak product signals — likely footer or note",
    };
  }

  return {
    kind: "NON_PRODUCT",
    reason: "No product-detail structure",
  };
}

function extractTotalsFromRow(
  row: unknown[],
  indexes: ProductTableColumnIndexes,
  kind: ProductTableRowKind,
  totals: DocumentTableTotals,
): void {
  if (kind !== "DOCUMENT_TOTAL" && kind !== "SKID_OR_PALLET_SUMMARY") {
    return;
  }

  const labels = labelishTexts(row, indexes);
  const joined = joinedRowText(row).toLowerCase();
  const cells = allCellTexts(row);

  const lineTotal = parseLooseNumber(cellText(row, indexes.lineTotal));
  const quantity = parseLooseNumber(cellText(row, indexes.quantity));

  if (
    totals.totalAmount == null &&
    (matchesAny(joined, [/^total\b/i, /order\s+total/i, /invoice\s+total/i]) ||
      labels.some((text) => matchesAny(text, DOCUMENT_TOTAL_PATTERNS)))
  ) {
    // Prefer mapped line-total / amount column; else largest money-like cell.
    if (lineTotal != null && lineTotal > 0) {
      totals.totalAmount = lineTotal;
    } else {
      const amounts = cells
        .map((text) => parseLooseNumber(text))
        .filter((value): value is number => value != null && value >= 1);
      if (amounts.length > 0) {
        totals.totalAmount = Math.max(...amounts);
      }
    }
  }

  if (
    totals.totalBoxes == null &&
    labels.some((text) => /total\s+boxes|boxes?\s*\(/i.test(text) || /^total\s+packages\b/i.test(text))
  ) {
    // D51 puts box count in column A while "Total Boxes" sits in description.
    const firstNumeric = cells
      .map((text) => parseLooseNumber(text))
      .find((value) => value != null && value > 0 && value < 100_000);
    if (quantity != null && quantity > 0 && quantity < 100_000) {
      totals.totalBoxes = quantity;
    } else if (firstNumeric != null) {
      totals.totalBoxes = firstNumeric;
    }
  } else if (
    totals.totalBoxes == null &&
    /total\s+boxes/i.test(joined)
  ) {
    const boxCount = cells
      .map((text) => parseLooseNumber(text))
      .find((value) => value != null && Number.isInteger(value) && value > 0 && value < 10_000);
    if (boxCount != null) totals.totalBoxes = boxCount;
  }

    if (totals.totalWeight == null && /total\s+weight/i.test(joined)) {
    const weightCells = cells
      .map((text) => parseLooseNumber(text))
      .filter((value): value is number => value != null && value > 0);
    // Weight is usually the largest non-amount when amount already captured, or a 4+ digit decimal.
    const weight = weightCells
      .filter((value) => value !== totals.totalAmount)
      .sort((a, b) => b - a)[0];
    if (weight != null) {
      totals.totalWeight = weight;
      totals.weightUnit =
        totals.weightUnit ?? inferWeightUnit([...labels, joined]);
    }
  }
}

function inferWeightUnit(texts: string[]): string | null {
  const joined = texts.join(" ").toLowerCase();
  if (/\blbs?\b|\bpounds?\b/.test(joined)) return "lbs";
  if (/\bkgs?\b|\bkilograms?\b/.test(joined)) return "kg";
  return null;
}

/**
 * Classify every candidate data row and detect where the product table ends.
 * After the first footer/total/skid section following at least one product,
 * later rows stay non-product unless they regain strong product signals
 * (allows multi-table sheets without hardcoding a row number).
 */
export function classifyProductTableRows(
  rows: ProductTableRowInput[],
  indexes: ProductTableColumnIndexes,
  options: { headerCells?: unknown[] } = {},
): ClassifyProductTableResult {
  const classifications: ClassifiedProductTableRow[] = [];
  const productAbsoluteIndexes: number[] = [];
  const headerUnit = inferWeightUnit(
    (options.headerCells ?? []).map((value) => String(value ?? "")),
  );
  const totals: DocumentTableTotals = {
    totalBoxes: null,
    totalAmount: null,
    totalWeight: null,
    weightUnit: headerUnit,
  };

  let seenProduct = false;
  let pastBoundary = false;
  let boundaryAbsoluteIndex: number | null = null;

  for (const entry of rows) {
    let { kind, reason } = classifySingleRow(entry.cells, indexes);

    if (
      pastBoundary &&
      kind === "PRODUCT_DETAIL" &&
      // After a footer boundary, require stronger evidence to reopen the table.
      !(
        looksLikeHts(cellText(entry.cells, indexes.documentHtsCode)) &&
        parseLooseNumber(cellText(entry.cells, indexes.unitPrice)) != null
      )
    ) {
      kind = "NON_PRODUCT";
      reason = `Past product-table boundary (${reason})`;
    }

    if (
      seenProduct &&
      !pastBoundary &&
      (kind === "DOCUMENT_TOTAL" ||
        kind === "SECTION_HEADER" ||
        kind === "SKID_OR_PALLET_SUMMARY" ||
        kind === "CHECK_OR_RECONCILIATION")
    ) {
      pastBoundary = true;
      boundaryAbsoluteIndex = entry.absoluteIndex;
    }

    if (kind === "PRODUCT_DETAIL") {
      seenProduct = true;
      productAbsoluteIndexes.push(entry.absoluteIndex);
    } else {
      extractTotalsFromRow(entry.cells, indexes, kind, totals);
    }

    classifications.push({
      kind,
      absoluteIndex: entry.absoluteIndex,
      sourceRowNumber: entry.sourceRowNumber,
      reason,
    });
  }

  return {
    classifications,
    productAbsoluteIndexes,
    boundaryAbsoluteIndex,
    totals,
  };
}

/** Map classifier kinds onto existing ExtractedLine.rowRole values. */
export function rowRoleForKind(
  kind: ProductTableRowKind,
): "product" | "summary" | null {
  if (kind === "PRODUCT_DETAIL") return "product";
  if (
    kind === "DOCUMENT_TOTAL" ||
    kind === "SKID_OR_PALLET_SUMMARY" ||
    kind === "CHECK_OR_RECONCILIATION" ||
    kind === "SECTION_HEADER" ||
    kind === "NON_PRODUCT"
  ) {
    return "summary";
  }
  return null;
}
