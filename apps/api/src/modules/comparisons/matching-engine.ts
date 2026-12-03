import type {
  ComparisonSummary,
  ExtractedInvoice,
  ExtractedLine,
  ExtractedPackingList,
  MatchStatus,
  PackingLine,
} from "@clearentry/shared";

export interface BuiltComparisonResult {
  invoiceLineKey: string | null;
  packingListLineKey: string | null;
  sku: string | null;
  productLabel: string;
  invoiceQuantity: number | null;
  packingListQuantity: number | null;
  quantityDifference: number | null;
  invoiceUnitOfMeasure: string | null;
  packingListUnitOfMeasure: string | null;
  invoiceDescription: string | null;
  packingListDescription: string | null;
  invoiceCountryOfOrigin: string | null;
  packingListCountryOfOrigin: string | null;
  matchStatus: MatchStatus;
  discrepancyCodes: string[];
  details: string;
}

function normalizeSku(value: string | null | undefined) {
  return value?.trim().toLowerCase() ?? "";
}

function normalizeDescription(value: string | null | undefined) {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUom(value: string | null | undefined) {
  return (value ?? "").trim().toLowerCase().replace(/\./g, "");
}

function productLabel(line: {
  sku: string | null;
  description: string | null;
}) {
  return line.sku?.trim() || line.description?.trim() || "Unnamed product";
}

function compareMatchedPair(
  invoiceLine: ExtractedLine,
  packingLine: PackingLine,
): BuiltComparisonResult {
  const codes: string[] = [];
  const details: string[] = [];
  const invoiceUom = normalizeUom(invoiceLine.unitOfMeasure);
  const packingUom = normalizeUom(packingLine.unitOfMeasure);

  let quantityDifference: number | null = null;
  let matchStatus: MatchStatus = "matched";

  if (
    invoiceLine.quantity == null ||
    packingLine.quantity == null
  ) {
    codes.push("missing_quantity_information");
    details.push(
      "Quantity is missing on one or both documents, so quantity cannot be confirmed.",
    );
    matchStatus = "not_comparable";
  } else if (invoiceUom && packingUom && invoiceUom !== packingUom) {
    codes.push("unit_of_measure_mismatch");
    details.push(
      `Unit of measure mismatch (${invoiceLine.unitOfMeasure} vs ${packingLine.unitOfMeasure}). Quantities were not compared directly.`,
    );
    matchStatus = "not_comparable";
  } else if (invoiceLine.quantity !== packingLine.quantity) {
    quantityDifference = invoiceLine.quantity - packingLine.quantity;
    codes.push("quantity_mismatch");
    details.push(
      `Quantity Mismatch — Difference: ${Math.abs(quantityDifference)} units (Invoice ${invoiceLine.quantity}, Packing List ${packingLine.quantity}).`,
    );
    matchStatus = "mismatch";
  }

  const invoiceDesc = normalizeDescription(invoiceLine.description);
  const packingDesc = normalizeDescription(packingLine.description);
  if (invoiceDesc && packingDesc && invoiceDesc !== packingDesc) {
    codes.push("description_mismatch");
    details.push("Product descriptions differ for the matched SKU/item.");
    if (matchStatus === "matched") {
      matchStatus = "mismatch";
    }
  }

  const invoiceOrigin = invoiceLine.countryOfOrigin?.trim().toLowerCase() ?? "";
  const packingOrigin =
    packingLine.countryOfOrigin?.trim().toLowerCase() ?? "";
  if (invoiceOrigin && packingOrigin && invoiceOrigin !== packingOrigin) {
    codes.push("country_of_origin_mismatch");
    details.push(
      `Country of origin mismatch (${invoiceLine.countryOfOrigin} vs ${packingLine.countryOfOrigin}).`,
    );
    if (matchStatus === "matched") {
      matchStatus = "mismatch";
    }
  }

  if (matchStatus === "matched") {
    details.push("SKU/item matched with consistent comparable fields.");
  }

  return {
    invoiceLineKey: invoiceLine.lineKey,
    packingListLineKey: packingLine.lineKey,
    sku: invoiceLine.sku ?? packingLine.sku,
    productLabel: productLabel(invoiceLine),
    invoiceQuantity: invoiceLine.quantity,
    packingListQuantity: packingLine.quantity,
    quantityDifference,
    invoiceUnitOfMeasure: invoiceLine.unitOfMeasure,
    packingListUnitOfMeasure: packingLine.unitOfMeasure,
    invoiceDescription: invoiceLine.description,
    packingListDescription: packingLine.description,
    invoiceCountryOfOrigin: invoiceLine.countryOfOrigin,
    packingListCountryOfOrigin: packingLine.countryOfOrigin,
    matchStatus,
    discrepancyCodes: codes,
    details: details.join(" "),
  };
}

export function buildDocumentComparison(
  invoice: ExtractedInvoice,
  packingList: ExtractedPackingList,
): { results: BuiltComparisonResult[]; summary: ComparisonSummary } {
  const invoiceLines = invoice.lines.filter((line) => line.selected !== false);
  const packingLines = packingList.lines.filter(
    (line) => line.selected !== false,
  );

  const packingBySku = new Map<string, PackingLine[]>();
  const packingByDescription = new Map<string, PackingLine[]>();
  for (const line of packingLines) {
    const sku = normalizeSku(line.sku);
    if (sku) {
      const list = packingBySku.get(sku) ?? [];
      list.push(line);
      packingBySku.set(sku, list);
    }
    const description = normalizeDescription(line.description);
    if (description) {
      const list = packingByDescription.get(description) ?? [];
      list.push(line);
      packingByDescription.set(description, list);
    }
  }

  const usedPackingKeys = new Set<string>();
  const results: BuiltComparisonResult[] = [];

  for (const invoiceLine of invoiceLines) {
    const sku = normalizeSku(invoiceLine.sku);
    let candidates: PackingLine[] = [];

    if (sku) {
      candidates = packingBySku.get(sku) ?? [];
    } else {
      const description = normalizeDescription(invoiceLine.description);
      candidates = description
        ? (packingByDescription.get(description) ?? [])
        : [];
    }

    const available = candidates.filter(
      (line) => !usedPackingKeys.has(line.lineKey),
    );

    if (available.length === 0) {
      if (!sku && !normalizeDescription(invoiceLine.description)) {
        results.push({
          invoiceLineKey: invoiceLine.lineKey,
          packingListLineKey: null,
          sku: invoiceLine.sku,
          productLabel: productLabel(invoiceLine),
          invoiceQuantity: invoiceLine.quantity,
          packingListQuantity: null,
          quantityDifference: null,
          invoiceUnitOfMeasure: invoiceLine.unitOfMeasure,
          packingListUnitOfMeasure: null,
          invoiceDescription: invoiceLine.description,
          packingListDescription: null,
          invoiceCountryOfOrigin: invoiceLine.countryOfOrigin,
          packingListCountryOfOrigin: null,
          matchStatus: "not_comparable",
          discrepancyCodes: ["missing_identity"],
          details:
            "Invoice line is missing SKU and description, so it cannot be compared reliably.",
        });
      } else {
        results.push({
          invoiceLineKey: invoiceLine.lineKey,
          packingListLineKey: null,
          sku: invoiceLine.sku,
          productLabel: productLabel(invoiceLine),
          invoiceQuantity: invoiceLine.quantity,
          packingListQuantity: null,
          quantityDifference: null,
          invoiceUnitOfMeasure: invoiceLine.unitOfMeasure,
          packingListUnitOfMeasure: null,
          invoiceDescription: invoiceLine.description,
          packingListDescription: null,
          invoiceCountryOfOrigin: invoiceLine.countryOfOrigin,
          packingListCountryOfOrigin: null,
          matchStatus: "missing",
          discrepancyCodes: ["missing_product"],
          details:
            "Product exists on the Commercial Invoice but was not found on the Packing List.",
        });
      }
      continue;
    }

    if (available.length > 1) {
      results.push({
        invoiceLineKey: invoiceLine.lineKey,
        packingListLineKey: null,
        sku: invoiceLine.sku,
        productLabel: productLabel(invoiceLine),
        invoiceQuantity: invoiceLine.quantity,
        packingListQuantity: null,
        quantityDifference: null,
        invoiceUnitOfMeasure: invoiceLine.unitOfMeasure,
        packingListUnitOfMeasure: null,
        invoiceDescription: invoiceLine.description,
        packingListDescription: null,
        invoiceCountryOfOrigin: invoiceLine.countryOfOrigin,
        packingListCountryOfOrigin: null,
        matchStatus: "requires_review",
        discrepancyCodes: ["ambiguous_match"],
        details: `Multiple packing list lines (${available.length}) could match this invoice item. Manual review is required.`,
      });
      continue;
    }

    const packingLine = available[0]!;
    usedPackingKeys.add(packingLine.lineKey);
    results.push(compareMatchedPair(invoiceLine, packingLine));
  }

  for (const packingLine of packingLines) {
    if (usedPackingKeys.has(packingLine.lineKey)) {
      continue;
    }
    results.push({
      invoiceLineKey: null,
      packingListLineKey: packingLine.lineKey,
      sku: packingLine.sku,
      productLabel: productLabel(packingLine),
      invoiceQuantity: null,
      packingListQuantity: packingLine.quantity,
      quantityDifference: null,
      invoiceUnitOfMeasure: null,
      packingListUnitOfMeasure: packingLine.unitOfMeasure,
      invoiceDescription: null,
      packingListDescription: packingLine.description,
      invoiceCountryOfOrigin: null,
      packingListCountryOfOrigin: packingLine.countryOfOrigin,
      matchStatus: "unexpected",
      discrepancyCodes: ["unexpected_product"],
      details:
        "Product exists on the Packing List but was not found on the Commercial Invoice.",
    });
  }

  const summary: ComparisonSummary = {
    totalCompared: results.length,
    matched: results.filter((row) => row.matchStatus === "matched").length,
    discrepancies: results.filter((row) => row.matchStatus === "mismatch")
      .length,
    missing: results.filter((row) => row.matchStatus === "missing").length,
    unexpected: results.filter((row) => row.matchStatus === "unexpected")
      .length,
    requiresReview: results.filter(
      (row) => row.matchStatus === "requires_review",
    ).length,
    notComparable: results.filter(
      (row) => row.matchStatus === "not_comparable",
    ).length,
  };

  return { results, summary };
}

export function compareHeaderFields(
  invoice: ExtractedInvoice,
  packingList: ExtractedPackingList,
): BuiltComparisonResult[] {
  const rows: BuiltComparisonResult[] = [];

  const supplierInvoice = invoice.supplier?.trim().toLowerCase() ?? "";
  const supplierPacking = packingList.supplier?.trim().toLowerCase() ?? "";
  if (supplierInvoice && supplierPacking && supplierInvoice !== supplierPacking) {
    rows.push({
      invoiceLineKey: null,
      packingListLineKey: null,
      sku: null,
      productLabel: "Supplier / Shipper",
      invoiceQuantity: null,
      packingListQuantity: null,
      quantityDifference: null,
      invoiceUnitOfMeasure: null,
      packingListUnitOfMeasure: null,
      invoiceDescription: invoice.supplier,
      packingListDescription: packingList.supplier,
      invoiceCountryOfOrigin: null,
      packingListCountryOfOrigin: null,
      matchStatus: "mismatch",
      discrepancyCodes: ["supplier_mismatch"],
      details: `Supplier mismatch (${invoice.supplier} vs ${packingList.supplier}).`,
    });
  }

  const consigneeInvoice = invoice.consignee?.trim().toLowerCase() ?? "";
  const consigneePacking = packingList.consignee?.trim().toLowerCase() ?? "";
  if (
    consigneeInvoice &&
    consigneePacking &&
    consigneeInvoice !== consigneePacking
  ) {
    rows.push({
      invoiceLineKey: null,
      packingListLineKey: null,
      sku: null,
      productLabel: "Consignee",
      invoiceQuantity: null,
      packingListQuantity: null,
      quantityDifference: null,
      invoiceUnitOfMeasure: null,
      packingListUnitOfMeasure: null,
      invoiceDescription: invoice.consignee,
      packingListDescription: packingList.consignee,
      invoiceCountryOfOrigin: null,
      packingListCountryOfOrigin: null,
      matchStatus: "mismatch",
      discrepancyCodes: ["consignee_mismatch"],
      details: `Consignee mismatch (${invoice.consignee} vs ${packingList.consignee}).`,
    });
  }

  return rows;
}
