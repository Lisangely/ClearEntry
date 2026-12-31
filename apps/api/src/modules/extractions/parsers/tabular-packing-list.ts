import type {
  ExtractedPackingList,
  ExtractionIssue,
  PackingLine,
} from "@clearentry/shared";
import { emptyPackingList, packingRequiredMissing } from "@clearentry/shared";
import { parseMajorAmount } from "./money-parse";
import {
  divideDecimal,
  documentHtsKind,
  lookupHtsCode,
  preserveHtsCode,
} from "./decimal-divide";
import type { TabularParseContext } from "./tabular-invoice";
import { REPEATED_PRODUCT_NAME_NOTE } from "./tabular-invoice";
import { consolidateExtractedLines } from "./consolidate-source-rows";
import {
  classifyProductTableRows,
  type ProductTableColumnIndexes,
} from "./product-table-rows";

const HEADER_ALIASES: Record<string, string[]> = {
  packingListNumber: [
    "packing list number",
    "packing list no",
    "packing list #",
    "pl number",
    "pl no",
    "packing no",
  ],
  packingListDate: ["packing list date", "packing date", "pl date", "date"],
  supplier: ["supplier", "seller", "vendor", "shipper", "exporter"],
  consignee: ["consignee", "buyer", "bill to", "sold to", "customer", "importer"],
  shipmentReference: [
    "shipment reference",
    "shipment ref",
    "reference",
    "ref no",
    "po number",
    "order number",
  ],
  countryOfOrigin: [
    "country of origin",
    "origin country",
    "coo",
    "origin",
  ],
  totalPackages: [
    "total packages",
    "total pkgs",
    "total cartons",
    "total cases",
    "pkgs total",
  ],
  totalGrossWeight: [
    "total gross weight",
    "gross weight total",
    "total gw",
    "total gross",
  ],
  totalNetWeight: [
    "total net weight",
    "net weight total",
    "total nw",
    "total net",
  ],
  weightUnit: ["weight unit", "wt unit", "uom weight", "weight uom"],
  sku: [
    "sku",
    "item code",
    "product code",
    "part number",
    "part no",
    "item reference",
    "item",
  ],
  // Document HTS/HS stays advisory — never treat tariff columns as SKU.
  documentHtsCode: [
    "harmonized tariff code",
    "hs tariff classification",
    "hs tariff code",
    "tariff classification",
    "commodity code",
    "tariff code",
    "regular hts code",
    "regular hts",
    "hts number",
    "hts code",
    "htsus",
    "hs code",
    "hs tariff",
    "hts",
  ],
  chapter98HtsCode: [
    "chapter 98 hts code",
    "chapter 98 hts",
    "chapter 98",
    "returned goods hts",
    "special hts",
    "9801 hts",
    "hts 9801",
  ],
  description: [
    "item description",
    "product description",
    "description",
    "product",
    "goods",
    "commodity",
  ],
  quantity: [
    "rcvd qty",
    "received qty",
    "received quantity",
    "qty received",
    "quantity",
    "qty.",
    "qty",
    "qnty",
  ],
  unitOfMeasure: ["unit of measure", "uom", "u/m"],
  unitPrice: ["unit price", "price", "unit cost", "rate"],
  // Bid-export / liquidation sheets expose Ext.Bid as extended line value.
  lineTotal: [
    "line total",
    "total price",
    "amount",
    "extended",
    "ext price",
    "ext bid",
    "extended bid",
    "line amount",
    "net cost",
  ],
  contents: ["contents", "content", "kit contents", "package contents"],
  packages: [
    "packages",
    "cartons",
    "cases",
    "pkgs",
    "ctns",
    "number of cartons",
    "number of packages",
  ],
  grossWeight: ["gross weight", "gw", "gross wt", "g.w."],
  netWeight: ["net weight", "nw", "net wt", "n.w."],
  dimensions: ["dimensions", "dimension", "size", "lwh", "l x w x h"],
  packageReferences: [
    "package references",
    "package reference",
    "carton marks",
    "marks and numbers",
    "carton no",
  ],
};

type PackingHeaderField = keyof typeof HEADER_ALIASES;

function normalizeHeader(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[_:.$]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Prefer longer alias matches and claim each column once so "Product"
 * maps to description and "Tariff Code" maps to documentHtsCode (not SKU).
 */
export function mapPackingHeaderIndexes(headers: string[]) {
  const indexes: Partial<Record<PackingHeaderField, number>> = {};
  const normalized = headers.map(normalizeHeader);
  const claims: Array<{
    field: PackingHeaderField;
    index: number;
    aliasLength: number;
  }> = [];

  for (const [field, aliases] of Object.entries(HEADER_ALIASES) as Array<
    [PackingHeaderField, string[]]
  >) {
    let bestIndex = -1;
    let bestScore = -1;
    normalized.forEach((header, index) => {
      for (const alias of aliases) {
        const exact = header === alias;
        const partial = !exact && header.includes(alias);
        // "Total Packages" must not steal line-level Packages / Gross Weight columns.
        if (
          partial &&
          header.startsWith("total ") &&
          !alias.startsWith("total ")
        ) {
          continue;
        }
        if (!exact && !partial) continue;
        // Prefer exact header matches over substring matches of equal/longer totals.
        const score = exact ? alias.length + 1_000 : alias.length;
        if (score > bestScore) {
          bestIndex = index;
          bestScore = score;
        }
      }
    });
    if (bestIndex >= 0) {
      claims.push({
        field,
        index: bestIndex,
        aliasLength: bestScore,
      });
    }
  }

  claims.sort((a, b) => b.aliasLength - a.aliasLength);
  const claimed = new Set<number>();
  for (const claim of claims) {
    if (claimed.has(claim.index)) continue;
    claimed.add(claim.index);
    indexes[claim.field] = claim.index;
  }

  return indexes;
}

function packingHeaderMatchScore(headers: string[]) {
  const indexes = mapPackingHeaderIndexes(headers);
  let score = 0;
  if (indexes.description != null) score += 4;
  if (indexes.sku != null) score += 3;
  if (indexes.quantity != null) score += 3;
  if (indexes.packages != null) score += 2;
  if (indexes.grossWeight != null || indexes.netWeight != null) score += 2;
  if (indexes.countryOfOrigin != null) score += 1;
  if (indexes.documentHtsCode != null) score += 1;
  if (indexes.lineTotal != null || indexes.unitPrice != null) score += 1;
  return score;
}

/** Find the strongest packing-list header row. Title rows above the table are skipped. */
export function findPackingHeaderRow(rows: unknown[][], maxScan = 200) {
  let best: {
    index: number;
    score: number;
    indexes: ReturnType<typeof mapPackingHeaderIndexes>;
  } | null = null;
  const limit = Math.min(rows.length, maxScan);
  for (let i = 0; i < limit; i += 1) {
    const headers = (rows[i] ?? []).map((value) => String(value ?? ""));
    if (!headers.some((cell) => cell.trim())) continue;
    const score = packingHeaderMatchScore(headers);
    if (score < 4) continue;
    if (!best || score > best.score) {
      best = { index: i, score, indexes: mapPackingHeaderIndexes(headers) };
    }
  }
  return best;
}

function cell(row: unknown[], index: number | undefined): string | null {
  if (index == null || index < 0 || index >= row.length) {
    return null;
  }
  const value = row[index];
  if (value == null) {
    return null;
  }
  const text = String(value).trim();
  return text === "" ? null : text;
}

function parseNumber(value: string | null): number | null {
  if (value == null) {
    return null;
  }
  const normalized = value.replace(/,/g, "").replace(/[^\d.-]/g, "");
  if (!normalized) {
    return null;
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseTabularPackingList(
  rows: unknown[][],
  context: TabularParseContext = {},
): {
  packingList: ExtractedPackingList;
  warnings: ExtractionIssue[];
  errors: ExtractionIssue[];
  missingFields: string[];
} {
  const warnings: ExtractionIssue[] = [];
  const errors: ExtractionIssue[] = [];

  if (rows.length < 2) {
    errors.push({
      code: "empty_table",
      message: "Spreadsheet/CSV does not contain a header row and data rows",
    });
    return {
      packingList: emptyPackingList(),
      warnings,
      errors,
      missingFields: packingRequiredMissing(emptyPackingList()),
    };
  }

  const foundHeader = findPackingHeaderRow(rows);
  if (!foundHeader) {
    errors.push({
      code: "unrecognized_headers",
      message:
        "Could not recognize packing list line headers. Supported aliases include SKU, Description, Product, Quantity, RCVD QTY, Packages, Gross Weight, Net Weight, and COO.",
    });
    return {
      packingList: emptyPackingList(),
      warnings,
      errors,
      missingFields: packingRequiredMissing(emptyPackingList()),
    };
  }

  const indexes = foundHeader.indexes;
  if (
    indexes.description == null &&
    indexes.sku == null &&
    indexes.quantity == null &&
    indexes.packages == null
  ) {
    errors.push({
      code: "unrecognized_headers",
      message:
        "Could not recognize packing list line headers. Supported aliases include SKU, Description, Product, Quantity, RCVD QTY, Packages, Gross Weight, Net Weight, and COO.",
    });
    return {
      packingList: emptyPackingList(),
      warnings,
      errors,
      missingFields: packingRequiredMissing(emptyPackingList()),
    };
  }

  if (foundHeader.index > 0) {
    warnings.push({
      code: "header_row_detected",
      message: `Detected packing list headers on row ${foundHeader.index + 1}`,
    });
  }

  // Title / batch labels above the table (e.g. "TD 1ST BATCH OCT,26").
  const titleText = rows
    .slice(0, foundHeader.index)
    .map((row) =>
      (row as unknown[])
        .map((value) => String(value ?? "").trim())
        .filter(Boolean)
        .join(" "),
    )
    .filter(Boolean)
    .join(" | ");

  const headerLabels = (rows[foundHeader.index] ?? []).map((value) =>
    normalizeHeader(String(value ?? "")),
  );
  const dataRows: Array<{ row: unknown[]; absoluteIndex: number }> = [];
  for (
    let absoluteIndex = foundHeader.index + 1;
    absoluteIndex < rows.length;
    absoluteIndex += 1
  ) {
    const row = rows[absoluteIndex] ?? [];
    if (!row.some((value) => String(value ?? "").trim() !== "")) continue;
    const labels = row.map((value) => normalizeHeader(String(value ?? "")));
    const repeatedHeader =
      labels.filter(Boolean).length > 0 &&
      labels.every(
        (label, cellIndex) => !label || label === headerLabels[cellIndex],
      );
    if (
      repeatedHeader &&
      packingHeaderMatchScore(row.map((value) => String(value ?? ""))) >= 4
    ) {
      warnings.push({
        code: "repeated_header_skipped",
        message: `Skipped repeated header on row ${context.rowNumbers?.[absoluteIndex] ?? absoluteIndex + 1}`,
      });
      continue;
    }
    dataRows.push({ row, absoluteIndex });
  }

  const columnIndexes: ProductTableColumnIndexes = {
    description: indexes.description,
    sku: indexes.sku,
    quantity: indexes.quantity,
    unitPrice: indexes.unitPrice,
    lineTotal: indexes.lineTotal,
    countryOfOrigin: indexes.countryOfOrigin,
    documentHtsCode: indexes.documentHtsCode,
    unitOfMeasure: indexes.unitOfMeasure,
    packages: indexes.packages,
    contents: indexes.contents,
  };
  const tableClassification = classifyProductTableRows(
    dataRows.map((entry) => ({
      absoluteIndex: entry.absoluteIndex,
      sourceRowNumber:
        context.rowNumbers?.[entry.absoluteIndex] ?? entry.absoluteIndex + 1,
      cells: entry.row,
    })),
    columnIndexes,
    { headerCells: rows[foundHeader.index] ?? [] },
  );
  const productAbsoluteSet = new Set(tableClassification.productAbsoluteIndexes);
  if (tableClassification.boundaryAbsoluteIndex != null) {
    const boundaryRow =
      context.rowNumbers?.[tableClassification.boundaryAbsoluteIndex] ??
      tableClassification.boundaryAbsoluteIndex + 1;
    const skipped = tableClassification.classifications.filter(
      (row) => row.kind !== "PRODUCT_DETAIL",
    ).length;
    warnings.push({
      code: "product_table_boundary",
      message: `Product table ended before spreadsheet row ${boundaryRow}; skipped ${skipped} totals/summary/skid rows as non-products.`,
      severity: "warning",
    });
  }

  const lines: PackingLine[] = [];
  let packingListNumber: string | null = null;
  let packingListDate: string | null = null;
  let supplier: string | null = null;
  let consignee: string | null = null;
  let shipmentReference: string | null =
    titleText.trim() !== "" ? titleText.slice(0, 200) : null;
  let countryOfOrigin: string | null = null;
  let totalPackages: number | null =
    tableClassification.totals.totalBoxes ?? null;
  let totalGrossWeight: number | null =
    tableClassification.totals.totalWeight ?? null;
  let totalNetWeight: number | null = null;
  let weightUnit: string | null =
    tableClassification.totals.weightUnit ?? null;

  dataRows.forEach((entry, index) => {
    const row = entry.row;
    if (!productAbsoluteSet.has(entry.absoluteIndex)) {
      return;
    }
    const lineNumber = index + 1;
    const sourceRowNumber =
      context.rowNumbers?.[entry.absoluteIndex] ?? entry.absoluteIndex + 1;
    let sku = cell(row, indexes.sku);
    const description = cell(row, indexes.description);
    const quantity = parseNumber(cell(row, indexes.quantity));
    const unitOfMeasure = cell(row, indexes.unitOfMeasure) ?? "EA";
    let unitPrice = parseMajorAmount(cell(row, indexes.unitPrice));
    let lineTotal = parseMajorAmount(cell(row, indexes.lineTotal));
    let unitPriceDerived = false;
    // Ext.Bid / extended value only — derive unit price when qty is known.
    // Never invent amounts when either side is missing.
    if (
      unitPrice == null &&
      lineTotal != null &&
      quantity != null &&
      quantity !== 0
    ) {
      unitPrice = divideDecimal(lineTotal, quantity);
      unitPriceDerived = unitPrice != null;
    }
    const packages = parseNumber(cell(row, indexes.packages));
    const grossWeight = parseNumber(cell(row, indexes.grossWeight));
    const netWeight = parseNumber(cell(row, indexes.netWeight));
    const dimensions = cell(row, indexes.dimensions);
    const packageReferences = cell(row, indexes.packageReferences);
    const lineCountry = cell(row, indexes.countryOfOrigin);
    let documentHtsCode = preserveHtsCode(cell(row, indexes.documentHtsCode));
    const chapter98HtsCode = preserveHtsCode(cell(row, indexes.chapter98HtsCode));
    if (
      documentHtsCode &&
      /^\d{4}(\.\d{2}){0,3}$/.test(documentHtsCode.replace(/\s/g, ""))
    ) {
      documentHtsCode = preserveHtsCode(documentHtsCode);
    } else if (
      !documentHtsCode &&
      sku &&
      /^\d{4}(\.\d{2}){0,3}$/.test(sku.replace(/\s/g, ""))
    ) {
      documentHtsCode = preserveHtsCode(sku);
      sku = null;
    } else if (
      sku &&
      /^\d{4}(\.\d{2}){0,3}$/.test(sku.replace(/\s/g, ""))
    ) {
      // Prefer advisory HTS over using the tariff number as the product SKU.
      sku = null;
    }

    packingListNumber =
      packingListNumber ?? cell(row, indexes.packingListNumber);
    packingListDate = packingListDate ?? cell(row, indexes.packingListDate);
    supplier = supplier ?? cell(row, indexes.supplier);
    consignee = consignee ?? cell(row, indexes.consignee);
    shipmentReference =
      shipmentReference ?? cell(row, indexes.shipmentReference);
    countryOfOrigin = countryOfOrigin ?? lineCountry;
    totalPackages =
      totalPackages ?? parseNumber(cell(row, indexes.totalPackages));
    totalGrossWeight =
      totalGrossWeight ?? parseNumber(cell(row, indexes.totalGrossWeight));
    totalNetWeight =
      totalNetWeight ?? parseNumber(cell(row, indexes.totalNetWeight));
    weightUnit = weightUnit ?? cell(row, indexes.weightUnit);

    const looksLikeTotalRow =
      `${sku ?? ""} ${description ?? ""}`.toLowerCase().includes("total") &&
      !sku;

    if (looksLikeTotalRow) {
      if (packages != null) totalPackages = totalPackages ?? packages;
      if (grossWeight != null) {
        totalGrossWeight = totalGrossWeight ?? grossWeight;
      }
      if (netWeight != null) totalNetWeight = totalNetWeight ?? netWeight;
      warnings.push({
        code: "total_row_skipped",
        message: `Row ${lineNumber} looks like a totals row and was not imported as a product line`,
        lineIndex: index,
        severity: "warning",
      });
      return;
    }

    // Totals-only rows (Ext.Bid without product/qty) are not goods lines.
    if (!description && !sku && quantity == null && packages == null) {
      warnings.push({
        code: "skipped_empty_row",
        message: `Skipped empty row ${lineNumber}`,
        lineIndex: index,
      });
      return;
    }

    lines.push({
      lineKey: `line-${lineNumber}`,
      sku,
      description,
      quantity,
      unitOfMeasure,
      unitPrice,
      lineTotal,
      countryOfOrigin: lineCountry,
      documentHtsCode,
      documentHtsLookup: lookupHtsCode(documentHtsCode),
      documentHtsKind: documentHtsKind(documentHtsCode),
      chapter98HtsCode,
      packages,
      grossWeight,
      netWeight,
      dimensions,
      packageReferences,
      selected: true,
      sourceWorksheetName: context.worksheetName ?? null,
      sourceWorksheetIndex: context.worksheetIndex ?? null,
      sourceRowNumber,
      sourceProductName: description,
      sourceDescription: description,
      sourceQuantity: quantity,
      sourceExtendedValue: lineTotal,
      sourceCountryOfOrigin: lineCountry,
      sourceTariffCode: documentHtsCode,
      unitPriceDerived,
      importStatus: "ready",
      importWarnings: unitPriceDerived
        ? ["Unit price calculated from extended value ÷ quantity"]
        : [],
    });
  });

  const nameCounts = new Map<string, number>();
  for (const line of lines) {
    const key = (line.description ?? "").trim().toLowerCase();
    if (!key) continue;
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }
  for (const line of lines) {
    const key = (line.description ?? "").trim().toLowerCase();
    if (key && (nameCounts.get(key) ?? 0) > 1) {
      line.repeatedNameNote = REPEATED_PRODUCT_NAME_NOTE;
      line.importWarnings = [
        ...(line.importWarnings ?? []),
        REPEATED_PRODUCT_NAME_NOTE,
      ];
    }
  }

  const consolidated = consolidateExtractedLines(lines, {
    rowMeta: context.rowMeta,
    rowNumbers: context.rowNumbers,
  });
  lines.splice(0, lines.length, ...consolidated.lines);
  warnings.push(...consolidated.warnings);

  const packingList: ExtractedPackingList = {
    packingListNumber,
    packingListDate,
    supplier,
    consignee,
    shipmentReference,
    countryOfOrigin,
    totalPackages,
    totalGrossWeight,
    totalNetWeight,
    weightUnit,
    lines,
  };

  if (lines.length === 0) {
    errors.push({
      code: "no_lines",
      message: "No packing list product lines were detected in the table",
    });
  }

  return {
    packingList,
    warnings,
    errors,
    missingFields: packingRequiredMissing(packingList),
  };
}
