import type {
  ExtractedInvoice,
  ExtractedLine,
  ExtractionIssue,
} from "@clearentry/shared";
import { almostEqual, parseMajorAmount } from "./money-parse";
import {
  divideDecimal,
  documentHtsKind,
  lookupHtsCode,
  preserveHtsCode,
} from "./decimal-divide";
import { consolidateExtractedLines } from "./consolidate-source-rows";
import {
  applyCompanyLayoutMapping,
  computeLayoutFingerprintHash,
} from "../../hts/layout-fingerprint";
import {
  classifyProductTableRows,
  type ProductTableColumnIndexes,
} from "./product-table-rows";

export interface CompanyLayoutHint {
  fingerprintHash: string;
  mapping: Record<string, string>;
}

export interface TabularLayoutSnapshot {
  headers: string[];
  fieldIndexes: Partial<Record<string, number>>;
  fingerprintHash: string;
  usedCompanyFingerprint: boolean;
}

export interface TabularParseContext {
  rowNumbers?: number[];
  worksheetName?: string | null;
  worksheetIndex?: number | null;
  rowMeta?: import("./workbook-sheet").WorkbookRowMeta[];
  /** Preloaded company layout fingerprints (hash → header→field map). */
  companyLayouts?: CompanyLayoutHint[];
}

export const REPEATED_PRODUCT_NAME_NOTE =
  "Repeated product name — separate source rows.";

const HEADER_ALIASES: Record<string, string[]> = {
  invoiceNumber: ["invoice number", "invoice no", "invoice #", "inv no", "inv #"],
  invoiceDate: ["invoice date", "date", "inv date"],
  supplier: ["supplier", "seller", "vendor", "shipper", "exporter", "certifier"],
  consignee: [
    "consignee",
    "buyer",
    "bill to",
    "sold to",
    "customer",
    "importer",
  ],
  currency: ["currency", "curr", "ccy"],
  invoiceTotal: ["invoice total", "total amount", "grand total", "amount due"],
  sku: [
    "sku",
    "item code",
    "product code",
    "part number",
    "part no",
    "item",
    // COO sheets often only expose HS as the line identifier.
    "hs tariff classification",
    "hs tariff",
    "tariff classification",
    "hts code",
    "hts",
    "hs code",
  ],
  commoditySpecification: [
    "specification of commodities",
    "commodity specification",
    "spec of commodities",
    "commodities specification",
    "marks and numbers",
  ],
  description: [
    "product description",
    "description of goods",
    "item description",
    "goods description",
    "description",
    // TD Synnex / bid-export packing sheets use a short "Product" column.
    "product",
    "goods",
  ],
  productName: [
    "product name",
    "item name",
    "goods name",
    "trade name",
    "commercial name",
    "name",
  ],
  // Keep "product description" distinct from short "product name".
  unitWeight: [
    "unit weight",
    "weight per unit",
    "weight/unit",
    "unit wt",
    "net weight each",
  ],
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
  quantity: [
    "rcvd qty",
    "received qty",
    "received quantity",
    "qty received",
    "quantity",
    "qty",
    "qty.",
    "qnty",
  ],
  unitOfMeasure: ["unit of measure", "uom", "u/m"],
  unitPrice: ["unit price", "price", "unit cost", "rate"],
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
  countryOfOrigin: [
    "country of origin",
    "origin country",
    "coo",
    "country of",
  ],
};

type HeaderField = keyof typeof HEADER_ALIASES;

/**
 * Prefer longer alias matches and claim each column at most once so
 * "Unit Weight" is not stolen by a bare "unit" UOM alias.
 */
export function mapHeaderIndexes(headers: string[]) {
  const indexes: Partial<Record<HeaderField, number>> = {};
  const normalized = headers.map(normalizeHeader);
  const claims: Array<{ field: HeaderField; index: number; aliasLength: number }> =
    [];

  for (const [field, aliases] of Object.entries(HEADER_ALIASES) as Array<
    [HeaderField, string[]]
  >) {
    let bestIndex = -1;
    let bestAliasLength = -1;
    normalized.forEach((header, index) => {
      for (const alias of aliases) {
        if (
          (header === alias || header.includes(alias)) &&
          alias.length > bestAliasLength
        ) {
          bestIndex = index;
          bestAliasLength = alias.length;
        }
      }
    });
    if (bestIndex >= 0) {
      claims.push({
        field,
        index: bestIndex,
        aliasLength: bestAliasLength,
      });
    }
  }

  claims.sort((a, b) => b.aliasLength - a.aliasLength);
  const claimedColumns = new Set<number>();
  for (const claim of claims) {
    // Allow shared columns for HS-as-SKU (COO) and commodity-as-description.
    if (
      (claim.field === "documentHtsCode" && indexes.sku === claim.index) ||
      (claim.field === "sku" && indexes.documentHtsCode === claim.index) ||
      (claim.field === "description" &&
        indexes.commoditySpecification === claim.index) ||
      (claim.field === "commoditySpecification" &&
        indexes.description === claim.index)
    ) {
      indexes[claim.field] = claim.index;
      continue;
    }
    if (claimedColumns.has(claim.index)) continue;
    claimedColumns.add(claim.index);
    indexes[claim.field] = claim.index;
  }

  return indexes;
}

function headerMatchScore(headers: string[]) {
  const indexes = mapHeaderIndexes(headers);
  let score = 0;
  if (indexes.description != null || indexes.commoditySpecification != null) {
    score += 4;
  }
  if (indexes.sku != null) score += 3;
  if (indexes.productName != null) score += 1;
  if (indexes.unitWeight != null) score += 1;
  if (indexes.quantity != null) score += 2;
  if (indexes.unitPrice != null || indexes.lineTotal != null) score += 2;
  if (indexes.countryOfOrigin != null) score += 2;
  return score;
}

/** Find the strongest invoice/COO header row. Title rows above the table are skipped. */
export function findTabularHeaderRow(rows: unknown[][], maxScan = 200) {
  let best: { index: number; score: number; indexes: ReturnType<typeof mapHeaderIndexes> } | null =
    null;
  const limit = Math.min(rows.length, maxScan);
  for (let i = 0; i < limit; i += 1) {
    const headers = (rows[i] ?? []).map((value) => String(value ?? ""));
    if (!headers.some((cell) => cell.trim())) continue;
    const score = headerMatchScore(headers);
    if (score < 4) continue;
    if (!best || score > best.score) {
      best = { index: i, score, indexes: mapHeaderIndexes(headers) };
    }
  }
  return best;
}

function normalizeHeader(value: string) {
  // Match packing-list normalization so "RCVD. QTY." / "Ext.Bid US$$" align.
  return value
    .trim()
    .toLowerCase()
    .replace(/[_:.$]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * TD Synnex packing/bid-export columns on a commercial-invoice upload.
 * Require RCVD/Ext.Bid-style headers — a plain HS Tariff column is not enough.
 */
function isPackingBidExportLayout(headers: string[]): boolean {
  const normalized = headers.map(normalizeHeader);
  const hasRcvd = normalized.some(
    (header) =>
      header.includes("rcvd qty") ||
      header.includes("received qty") ||
      header === "rcvd. qty." ||
      header.includes("rcvd"),
  );
  const hasExtBid = normalized.some(
    (header) =>
      header.includes("ext bid") ||
      header.includes("extended bid") ||
      header.includes("ext.bid"),
  );
  return hasRcvd && hasExtBid;
}

function cell(
  row: unknown[],
  index: number | undefined,
): string | null {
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

function resolveIndexesWithCompanyLayout(
  headers: string[],
  fallbackIndexes: Partial<Record<string, number>>,
  companyLayouts: CompanyLayoutHint[] | undefined,
): {
  indexes: Partial<Record<string, number>>;
  fingerprintHash: string;
  usedCompanyFingerprint: boolean;
} {
  const fingerprintHash = computeLayoutFingerprintHash(headers);
  const match = companyLayouts?.find(
    (layout) => layout.fingerprintHash === fingerprintHash,
  );
  if (match) {
    const applied = applyCompanyLayoutMapping(headers, match.mapping);
    if (applied) {
      return {
        indexes: { ...fallbackIndexes, ...applied },
        fingerprintHash,
        usedCompanyFingerprint: true,
      };
    }
  }
  return {
    indexes: fallbackIndexes,
    fingerprintHash,
    usedCompanyFingerprint: false,
  };
}

export function parseTabularInvoice(
  rows: unknown[][],
  context: TabularParseContext = {},
): {
  invoice: ExtractedInvoice;
  warnings: ExtractionIssue[];
  errors: ExtractionIssue[];
  missingFields: string[];
  layoutSnapshot?: TabularLayoutSnapshot;
} {
  const warnings: ExtractionIssue[] = [];
  const errors: ExtractionIssue[] = [];

  if (rows.length < 2) {
    errors.push({
      code: "empty_table",
      message: "Spreadsheet/CSV does not contain a header row and data rows",
    });
    return {
      invoice: emptyInvoice(),
      warnings,
      errors,
      missingFields: requiredMissing(emptyInvoice()),
    };
  }

  const foundHeader = findTabularHeaderRow(rows);
  if (!foundHeader) {
    errors.push({
      code: "unrecognized_headers",
      message:
        "Could not recognize line headers. Supported aliases include Description of Goods, HS Tariff Classification, SKU, Description, Quantity, Unit Price, Net Cost, and Country of Origin.",
    });
    return {
      invoice: emptyInvoice(),
      warnings,
      errors,
      missingFields: requiredMissing(emptyInvoice()),
    };
  }

  const headerRowValues = (rows[foundHeader.index] ?? []).map((value) =>
    String(value ?? ""),
  );
  const resolvedLayout = resolveIndexesWithCompanyLayout(
    headerRowValues,
    foundHeader.indexes,
    context.companyLayouts,
  );
  const indexes = resolvedLayout.indexes;
  if (foundHeader.index > 0) {
    warnings.push({
      code: "header_row_detected",
      message: `Detected table headers on row ${foundHeader.index + 1}`,
    });
  }
  if (resolvedLayout.usedCompanyFingerprint) {
    warnings.push({
      code: "company_layout_fingerprint_applied",
      message:
        "Applied company-scoped document layout fingerprint for field mapping.",
      severity: "warning",
    });
  }
  const layoutSnapshot: TabularLayoutSnapshot = {
    headers: headerRowValues,
    fieldIndexes: indexes,
    fingerprintHash: resolvedLayout.fingerprintHash,
    usedCompanyFingerprint: resolvedLayout.usedCompanyFingerprint,
  };
  const packingBidLayout = isPackingBidExportLayout(headerRowValues);
  if (packingBidLayout) {
    warnings.push({
      code: "packing_columns_on_invoice",
      message:
        "Packing / bid-export columns detected on commercial invoice upload — product rows recovered from RCVD/Ext.Bid/Tariff table.",
      severity: "warning",
    });
  }

  const preamble = extractPartiesFromPreamble(rows.slice(0, foundHeader.index));
  const headerLabels = headerRowValues.map((value) => normalizeHeader(value));
  const dataRows: Array<{ row: unknown[]; absoluteIndex: number }> = [];
  for (let absoluteIndex = foundHeader.index + 1; absoluteIndex < rows.length; absoluteIndex += 1) {
    const row = rows[absoluteIndex] ?? [];
    if (!row.some((value) => String(value ?? "").trim() !== "")) continue;
    const labels = row.map((value) => normalizeHeader(String(value ?? "")));
    const repeatedHeader =
      labels.filter(Boolean).length > 0 &&
      labels.every((label, cellIndex) => !label || label === headerLabels[cellIndex]);
    if (repeatedHeader && headerMatchScore(row.map((value) => String(value ?? ""))) >= 4) {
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
    productName: indexes.productName,
    commoditySpecification: indexes.commoditySpecification,
    sku: indexes.sku,
    quantity: indexes.quantity,
    unitPrice: indexes.unitPrice,
    lineTotal: indexes.lineTotal,
    countryOfOrigin: indexes.countryOfOrigin,
    documentHtsCode: indexes.documentHtsCode,
    unitOfMeasure: indexes.unitOfMeasure,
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
    { headerCells: headerRowValues },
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
  if (
    tableClassification.totals.totalAmount != null ||
    tableClassification.totals.totalBoxes != null ||
    tableClassification.totals.totalWeight != null
  ) {
    const parts: string[] = [];
    if (tableClassification.totals.totalBoxes != null) {
      parts.push(`boxes ${tableClassification.totals.totalBoxes}`);
    }
    if (tableClassification.totals.totalAmount != null) {
      parts.push(`amount ${tableClassification.totals.totalAmount}`);
    }
    if (tableClassification.totals.totalWeight != null) {
      const unit = tableClassification.totals.weightUnit
        ? ` ${tableClassification.totals.weightUnit}`
        : "";
      parts.push(`weight ${tableClassification.totals.totalWeight}${unit}`);
    }
    warnings.push({
      code: "document_totals_detected",
      message: `Document totals detected (${parts.join(", ")}) and not imported as products.`,
      severity: "warning",
    });
  }

  /** USMCA / COO grids: goods + HS + origin/net cost, no classic qty/unit price. */
  const certificateStyle =
    indexes.quantity == null &&
    indexes.unitPrice == null &&
    (indexes.description != null || indexes.commoditySpecification != null) &&
    (indexes.sku != null || indexes.countryOfOrigin != null);

  if (certificateStyle) {
    warnings.push({
      code: "certificate_of_origin_layout",
      message:
        "Detected certificate-of-origin goods table. Footer/certification text is ignored; invoice number is not expected.",
    });
  }

  const lines: ExtractedLine[] = [];
  let invoiceNumber: string | null = null;
  let invoiceDate: string | null = null;
  let supplier: string | null = preamble.supplier;
  let consignee: string | null = preamble.consignee;
  let currency: string | null = null;
  let invoiceTotal: number | null = null;
  let countryOfOrigin: string | null = null;
  let goodsLineNumber = 0;

  if (invoiceTotal == null && tableClassification.totals.totalAmount != null) {
    invoiceTotal = tableClassification.totals.totalAmount;
  }

  for (let index = 0; index < dataRows.length; index += 1) {
    const row = dataRows[index]?.row ?? [];
    const absoluteIndex = dataRows[index]?.absoluteIndex ?? index;
    if (!productAbsoluteSet.has(absoluteIndex)) {
      continue;
    }
    const sourceRowNumber =
      context.rowNumbers?.[absoluteIndex] ?? absoluteIndex + 1;
    let sku = cell(row, indexes.sku);
    const productName = cell(row, indexes.productName);
    let commoditySpecification = cell(row, indexes.commoditySpecification);
    const unitWeight = cell(row, indexes.unitWeight);
    let documentHtsCode = preserveHtsCode(cell(row, indexes.documentHtsCode));
    const chapter98HtsCode = preserveHtsCode(cell(row, indexes.chapter98HtsCode));
    // Keep Product Name and Description as separate fields when both exist.
    // Only fall back across fields when one column is missing.
    let description =
      cell(row, indexes.description) ?? commoditySpecification ?? null;
    if (!description && productName) {
      description = productName;
    }
    if (!commoditySpecification && description && description !== productName) {
      commoditySpecification = description;
    }
    const quantityText = cell(row, indexes.quantity);
    let quantity =
      quantityText == null ? null : Number(quantityText.replace(/,/g, ""));
    if (quantity != null && !Number.isFinite(quantity)) {
      quantity = null;
    }
    const unitOfMeasure = cell(row, indexes.unitOfMeasure) ?? "EA";
    let unitPrice = parseMajorAmount(cell(row, indexes.unitPrice));
    let lineTotal = parseMajorAmount(cell(row, indexes.lineTotal));
    let unitPriceDerived = false;
    // Bid-export sheets expose Ext.Bid as line total — derive unit price for
    // invoice review when qty × value is available (never invent amounts).
    if (
      packingBidLayout &&
      unitPrice == null &&
      lineTotal != null &&
      quantity != null &&
      quantity !== 0
    ) {
      unitPrice = divideDecimal(lineTotal, quantity);
      unitPriceDerived = unitPrice != null;
    }
    const lineOrigin = cell(row, indexes.countryOfOrigin);
    const rowJoined = (row as unknown[])
      .map((value) => String(value ?? "").trim())
      .filter(Boolean)
      .join(" ");

    invoiceNumber = invoiceNumber ?? cell(row, indexes.invoiceNumber);
    invoiceDate = invoiceDate ?? cell(row, indexes.invoiceDate);
    supplier = supplier ?? cell(row, indexes.supplier);
    consignee = consignee ?? cell(row, indexes.consignee);
    const rowCurrency = cell(row, indexes.currency);
    currency = currency ?? (rowCurrency ? rowCurrency.toUpperCase() : null);
    const rowInvoiceTotal = parseMajorAmount(cell(row, indexes.invoiceTotal));
    invoiceTotal = invoiceTotal ?? rowInvoiceTotal;
    countryOfOrigin = countryOfOrigin ?? lineOrigin;

    // Skip blank / section spacer rows between certificate goods lines.
    if (
      !description &&
      !sku &&
      !productName &&
      quantity == null &&
      lineTotal == null
    ) {
      continue;
    }

    // Stop once the USMCA certification / signature block begins.
    if (isGoodsTableTerminator(description, rowJoined)) {
      warnings.push({
        code: "goods_table_truncated",
        message: `Stopped reading goods rows at spreadsheet row after header + ${index + 1} (certification/footer section).`,
      });
      break;
    }

    if (sku && /^\d{4}(\.\d{2}){0,3}$/.test(sku.replace(/\s/g, ""))) {
      // Keep HS as SKU-like identifier for review / HTS matching.
      sku = sku.replace(/\s/g, "");
    }
    if (
      documentHtsCode &&
      /^\d{4}(\.\d{2}){0,3}$/.test(documentHtsCode.replace(/\s/g, ""))
    ) {
      documentHtsCode = preserveHtsCode(documentHtsCode);
    } else if (
      !documentHtsCode &&
      sku &&
      /^\d{4}(\.\d{2}){0,3}$/.test(sku)
    ) {
      documentHtsCode = preserveHtsCode(sku);
    }
    // Packing/bid exports: Tariff Code is advisory HTS — never product SKU.
    if (
      packingBidLayout &&
      documentHtsCode &&
      sku &&
      sku.replace(/\s/g, "") === documentHtsCode
    ) {
      sku = null;
    }

    if (
      !isLikelyGoodsLine({
        certificateStyle,
        description,
        sku,
        quantity,
        unitPrice,
        lineTotal,
        lineOrigin,
      })
    ) {
      continue;
    }

    goodsLineNumber += 1;
    const lineNumber = goodsLineNumber;

    // Certificate-of-origin style: description + HS + origin, no qty/price.
    if (
      description &&
      quantity == null &&
      unitPrice == null &&
      lineTotal != null
    ) {
      quantity = 1;
      unitPrice = lineTotal;
      warnings.push({
        code: "coo_quantity_defaulted",
        message: `Row ${lineNumber}: quantity defaulted to 1 using Net Cost as unit/line amount (certificate style).`,
        lineIndex: lines.length,
      });
    } else if (
      description &&
      quantity == null &&
      unitPrice == null &&
      certificateStyle
    ) {
      quantity = 1;
      warnings.push({
        code: "coo_quantity_defaulted",
        message: `Row ${lineNumber}: quantity defaulted to 1 (no qty column on certificate/goods table).`,
        lineIndex: lines.length,
      });
    }

    if (quantity != null && !Number.isFinite(quantity)) {
      errors.push({
        code: "invalid_quantity",
        message: `Invalid quantity on row ${lineNumber}`,
        field: "quantity",
        lineIndex: lines.length,
      });
    }

    if (
      quantity != null &&
      unitPrice != null &&
      lineTotal != null &&
      !almostEqual(quantity * unitPrice, lineTotal)
    ) {
      warnings.push({
        code: "line_total_mismatch",
        message: `Line ${lineNumber} total does not match quantity × unit price`,
        field: "lineTotal",
        lineIndex: lines.length,
      });
    }

    lines.push({
      lineKey: `line-${lineNumber}`,
      sku,
      description,
      productName,
      commoditySpecification,
      unitWeight,
      documentHtsCode,
      documentHtsLookup: lookupHtsCode(documentHtsCode),
      documentHtsKind: documentHtsKind(documentHtsCode),
      chapter98HtsCode,
      quantity: quantity != null && Number.isFinite(quantity) ? quantity : null,
      unitOfMeasure,
      unitPrice,
      lineTotal,
      countryOfOrigin: lineOrigin,
      selected: true,
      sourceWorksheetName: context.worksheetName ?? null,
      sourceWorksheetIndex: context.worksheetIndex ?? null,
      sourceRowNumber,
      sourceProductName: productName ?? description,
      sourceDescription: description,
      sourceQuantity: quantity != null && Number.isFinite(quantity) ? quantity : null,
      sourceExtendedValue: lineTotal,
      sourceCountryOfOrigin: lineOrigin,
      sourceTariffCode: documentHtsCode,
      unitPriceDerived,
      importStatus: "ready",
      importWarnings: unitPriceDerived
        ? ["Unit price calculated from extended value ÷ quantity"]
        : [],
    });
  }

  const nameCounts = new Map<string, number>();
  for (const line of lines) {
    const key = (line.description ?? line.productName ?? "").trim().toLowerCase();
    if (!key) continue;
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }
  for (const line of lines) {
    const key = (line.description ?? line.productName ?? "").trim().toLowerCase();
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

  const invoice: ExtractedInvoice = {
    invoiceNumber,
    invoiceDate,
    supplier,
    consignee,
    currency: currency ?? (lines.some((line) => line.lineTotal != null) ? "USD" : null),
    countryOfOrigin,
    invoiceTotal,
    lines,
  };

  if (!currency && invoice.currency === "USD") {
    warnings.push({
      code: "currency_assumed_usd",
      message:
        "Currency was not labeled on the sheet; USD was assumed for review and can be corrected.",
      field: "currency",
    });
  }

  if (lines.length === 0) {
    errors.push({
      code: "no_lines",
      message: "No product lines were detected in the table",
    });
  }

  const computedLinesTotal = lines.reduce((sum, line) => {
    if (line.lineTotal != null) {
      return sum + line.lineTotal;
    }
    if (line.quantity != null && line.unitPrice != null) {
      return sum + line.quantity * line.unitPrice;
    }
    return sum;
  }, 0);

  if (
    invoiceTotal != null &&
    lines.length > 0 &&
    !almostEqual(invoiceTotal, computedLinesTotal, 0.05)
  ) {
    warnings.push({
      code: "invoice_total_mismatch",
      message:
        "Invoice total does not match the sum of detected line amounts",
      field: "invoiceTotal",
    });
  }

  return {
    invoice,
    warnings,
    errors,
    missingFields: requiredMissing(invoice),
    layoutSnapshot,
  };
}

function emptyInvoice(): ExtractedInvoice {
  return {
    invoiceNumber: null,
    invoiceDate: null,
    supplier: null,
    consignee: null,
    currency: null,
    countryOfOrigin: null,
    invoiceTotal: null,
    lines: [],
  };
}

const GOODS_TABLE_STOP_PATTERNS = [
  /^certification(\/declaration)?\b/i,
  /^i certify that\b/i,
  /^i further certify\b/i,
  /^signatory\b/i,
  /^name of authorized signatory\b/i,
  /^place and date of issue\b/i,
  /^signature\b/i,
  /^authorized signature\b/i,
];

function isGoodsTableTerminator(
  description: string | null,
  rowJoined: string,
): boolean {
  const candidates = [description ?? "", rowJoined];
  return candidates.some((text) =>
    GOODS_TABLE_STOP_PATTERNS.some((pattern) => pattern.test(text.trim())),
  );
}

function isLikelyGoodsLine(input: {
  certificateStyle: boolean;
  description: string | null;
  sku: string | null;
  quantity: number | null;
  unitPrice: number | null;
  lineTotal: number | null;
  lineOrigin: string | null;
}): boolean {
  const {
    certificateStyle,
    description,
    sku,
    quantity,
    unitPrice,
    lineTotal,
    lineOrigin,
  } = input;

  if (!description && !sku) {
    return false;
  }

  if (!certificateStyle) {
    return Boolean(description || sku);
  }

  const hsSku =
    Boolean(sku) && /^\d{4}(\.\d{2}){0,3}$/.test(String(sku).replace(/\s/g, ""));
  if (hsSku && description) {
    return true;
  }
  if (
    description &&
    lineOrigin &&
    (lineTotal != null || unitPrice != null || quantity != null)
  ) {
    return true;
  }
  return false;
}

/** Pull exporter/importer/certifier names from USMCA-style preamble rows. */
function extractPartiesFromPreamble(rows: unknown[][]): {
  supplier: string | null;
  consignee: string | null;
} {
  let supplier: string | null = null;
  let consignee: string | null = null;

  for (let i = 0; i < rows.length; i += 1) {
    const cells = (rows[i] ?? []).map((value) =>
      String(value ?? "").trim(),
    );
    const joined = cells.join(" | ").toLowerCase();
    const next = (rows[i + 1] ?? []).map((value) =>
      String(value ?? "").trim(),
    );

    if (!supplier && /\b(exporter|certifier)\b/.test(joined)) {
      const labelIndex = cells.findIndex((cell) =>
        /^(exporter|certifier)$/i.test(cell),
      );
      const named =
        (labelIndex >= 0
          ? next[labelIndex] || next[labelIndex + 1] || cells[labelIndex + 1]
          : null) ||
        next.find((cell) => cell && !/^\d/.test(cell) && cell.length > 2);
      if (named && !/exporter|certifier|producer|tax|phone|email/i.test(named)) {
        supplier = named;
      }
    }

    if (!consignee && /\b(importer|consignee|buyer)\b/.test(joined)) {
      const labelIndex = cells.findIndex((cell) =>
        /^(importer|consignee|buyer)$/i.test(cell),
      );
      const named =
        (labelIndex >= 0
          ? next[labelIndex] || next[labelIndex + 1] || cells[labelIndex + 1]
          : null) ||
        [...next].reverse().find(
          (cell) => cell && !/^\d/.test(cell) && cell.length > 2,
        );
      if (
        named &&
        !/importer|consignee|buyer|tax|phone|email|ein|producer/i.test(named)
      ) {
        consignee = named;
      }
    }
  }

  return { supplier, consignee };
}

export function requiredMissing(invoice: ExtractedInvoice) {
  const missing: string[] = [];
  // Invoice number, supplier, and currency are optional header fields.
  // Currency defaults to USD when absent; they must not block approve/import.
  if (invoice.lines.length === 0) {
    missing.push("lines");
  } else {
    invoice.lines.forEach((line, index) => {
      if (!line.description) missing.push(`lines[${index}].description`);
      if (line.quantity == null) missing.push(`lines[${index}].quantity`);
      if (line.unitPrice == null) missing.push(`lines[${index}].unitPrice`);
      if (!line.countryOfOrigin) {
        missing.push(`lines[${index}].countryOfOrigin`);
      }
      if (!line.sku) missing.push(`lines[${index}].sku`);
    });
  }
  return missing;
}
