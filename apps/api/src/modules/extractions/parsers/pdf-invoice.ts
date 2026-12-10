import type {
  ExtractedInvoice,
  ExtractionIssue,
} from "@clearentry/shared";
import { resolveExtractedLineAmounts } from "@clearentry/shared";
import { PDFParse } from "pdf-parse";
import type { OcrTextSegment } from "../ocr/types";
import { almostEqual, parseMajorAmount } from "./money-parse";
import { INVOICE_FIELD_LABELS } from "./field-labels";
import {
  looksLikeAddressNotIdentifier,
  recognizeLabeledField,
} from "./field-recognize";
import { recoverMissingFields } from "./missing-field-recovery";
import { requiredMissing } from "./tabular-invoice";
import {
  recognizeProductTable,
  shouldUsePackingBidExportParsers,
} from "./table-recognize";

export function extractInvoiceFromPdfText(
  text: string,
  options?: {
    documentId?: string | null;
    segments?: OcrTextSegment[];
    extractionMethod?: string | null;
  },
) {
  const warnings: ExtractionIssue[] = [];
  const errors: ExtractionIssue[] = [];
  const normalized = text.replace(/\r/g, "").trim();

  if (!normalized) {
    return {
      invoice: emptyInvoice(),
      warnings,
      errors: [
        {
          code: "pdf_no_text",
          message:
            "No extractable text was found. Scanned invoices require OCR preprocessing.",
        },
      ],
      missingFields: requiredMissing(emptyInvoice()),
      rawTextExcerpt: null,
      unsupported: true,
    };
  }

  const invoiceNumber = recognizeLabeledField({
    text: normalized,
    labels: INVOICE_FIELD_LABELS.invoiceNumber,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const invoiceDate = recognizeLabeledField({
    text: normalized,
    labels: INVOICE_FIELD_LABELS.invoiceDate,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const supplier = recognizeLabeledField({
    text: normalized,
    labels: INVOICE_FIELD_LABELS.supplier,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const consignee = recognizeLabeledField({
    text: normalized,
    labels: INVOICE_FIELD_LABELS.consignee,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const currencyField = recognizeLabeledField({
    text: normalized,
    labels: INVOICE_FIELD_LABELS.currency,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const origin = recognizeLabeledField({
    text: normalized,
    labels: INVOICE_FIELD_LABELS.countryOfOrigin,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const totalField = recognizeLabeledField({
    text: normalized,
    labels: INVOICE_FIELD_LABELS.invoiceTotal,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const incoterms = recognizeLabeledField({
    text: normalized,
    labels: INVOICE_FIELD_LABELS.incoterms,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const purchaseOrderReference = recognizeLabeledField({
    text: normalized,
    labels: INVOICE_FIELD_LABELS.purchaseOrderReference,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });

  for (const field of [
    invoiceNumber,
    invoiceDate,
    supplier,
    consignee,
    currencyField,
    origin,
    totalField,
    incoterms,
    purchaseOrderReference,
  ]) {
    for (const message of field.warnings) {
      warnings.push({
        code: "field_recognition_warning",
        message,
        severity: field.status === "ambiguous" ? "warning" : "warning",
      });
    }
  }

  const packingBidColumns = shouldUsePackingBidExportParsers(
    "invoice",
    normalized,
  );
  const table = recognizeProductTable({
    text: normalized,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
    mode: "invoice",
  });
  warnings.push(...table.warnings);
  errors.push(...table.errors);
  // Packing bid exports expose Ext.Bid as line total — derive unit price for
  // invoice review when qty × value is available (never invent amounts).
  const tableLines = packingBidColumns
    ? table.lines.map((line) => {
        const amounts = resolveExtractedLineAmounts(line);
        return {
          ...line,
          quantity: amounts.quantity,
          unitPrice: amounts.unitPrice,
          lineTotal: amounts.lineTotal,
        };
      })
    : table.lines;
  if (packingBidColumns && tableLines.length > 0) {
    warnings.push({
      code: "packing_columns_on_invoice",
      message:
        "Packing / bid-export columns detected on commercial invoice upload — product rows recovered from RCVD/Ext.Bid/Tariff table.",
      severity: "warning",
    });
  }

  let currency = currencyField.value
    ? currencyField.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3) ||
      null
    : null;
  let currencyStatus = currencyField.status;
  let currencySource = currencyField.source;
  // US commercial invoices often show "$" without a Currency label.
  // TD Synnex / bid exports label Ext.Bid US$$ without "$12" inline.
  if (
    !currency &&
    (/\$\s*\d/.test(normalized) ||
      /ext\.?\s*bid\s*us\$\$/i.test(normalized) ||
      /us\$\$/i.test(normalized))
  ) {
    currency = "USD";
    currencyStatus = "needs_review";
    currencySource = null;
  }

  let invoiceTotal = parseMajorAmount(totalField.value);

  let supplierValue = supplier.value;
  let supplierStatus = supplier.status;
  let supplierSource = supplier.source;
  if (!supplierValue) {
    const titleSupplier = normalized.match(
      /Commercial\s+Invoice\s*\n\s*([A-Z0-9][A-Z0-9&.,' \-]{2,80})/i,
    );
    const letterhead = normalized.match(
      /^([A-Z][A-Z0-9&.,'# \-]{2,60}?)\s*(?:#\s*\d+)?\s*\|?\s*$/m,
    );
    const candidate =
      titleSupplier?.[1]?.trim() ??
      letterhead?.[1]?.replace(/\s*\|$/, "").trim() ??
      null;
    if (
      candidate &&
      !/^(consignee|ship\s*to|sold\s*to|date|invoice|purchase|quantity|notes)/i.test(
        candidate,
      )
    ) {
      supplierValue = candidate;
      supplierStatus = "needs_review";
      supplierSource = null;
    }
  }

  let consigneeValue = consignee.value;
  // Prefer an explicit Consignee/Cosignee capture over a noisy Ship To merge.
  const labeledConsignee = recognizeLabeledField({
    text: normalized,
    labels: ["Consignee", "Cosignee"],
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  if (labeledConsignee.value) {
    consigneeValue = labeledConsignee.value;
  }
  const companyConsignee = normalized.match(
    /\bCOMPANY\s*:\s*([A-Z0-9][A-Z0-9&.,' \-]{2,80})/i,
  );
  if (
    companyConsignee?.[1] &&
    (!consigneeValue || /shark\s+marine/i.test(consigneeValue))
  ) {
    // Piedmont-style SOLD TO block uses COMPANY: rather than Consignee:
    consigneeValue = companyConsignee[1]
      .replace(/\bREFERE?RENCE\b.*$/i, "")
      .trim();
  }

  let originValue = origin.value;
  if (!originValue && tableLines.length > 0) {
    const origins = tableLines
      .map((line) => line.countryOfOrigin?.trim())
      .filter((value): value is string => Boolean(value));
    const uniqueOrigins = [...new Set(origins)];
    if (uniqueOrigins.length === 1) {
      originValue = uniqueOrigins[0]!;
    }
  }

  let incotermsValue = incoterms.value;
  if (incotermsValue) {
    const code = incotermsValue.match(
      /\b(EXW|FOB|CIF|CFR|DAP|DDP|FCA|CPT|CIP|DPU)\b/i,
    );
    if (code) {
      incotermsValue = code[1]!.toUpperCase();
    }
  }

  // Normalize short OCR dates like 8/28/26 when clearly labeled.
  let invoiceDateValue = invoiceDate.value;
  if (invoiceDateValue) {
    const shortDate = invoiceDateValue.match(
      /\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/,
    );
    if (shortDate) {
      invoiceDateValue = shortDate[0]!;
    }
  }

  let invoiceNumberValue = invoiceNumber.value;
  let invoiceNumberStatus = invoiceNumber.status;
  let invoiceNumberSource = invoiceNumber.source;
  if (
    invoiceNumberValue &&
    looksLikeAddressNotIdentifier(invoiceNumberValue)
  ) {
    invoiceNumberValue = null;
    invoiceNumberStatus = "missing";
    invoiceNumberSource = null;
  }
  if (!invoiceNumberValue || /^N\/A\b/i.test(invoiceNumberValue)) {
    const refMatch =
      normalized.match(/\b(SC-\d{5,})\b/i) ??
      normalized.match(
        /\bREFERE?RENCE\s+NUM(?:BER)?\s*(?:N\/A\s+)?([A-Z]{1,3}-\d{5,})/i,
      );
    if (refMatch?.[1]) {
      invoiceNumberValue = refMatch[1]!.trim();
      invoiceNumberStatus = "needs_review";
      invoiceNumberSource = null;
    }
  } else {
    const embedded = invoiceNumberValue.match(/\b([A-Z]{1,3}-\d{5,})\b/i);
    if (embedded?.[1]) {
      invoiceNumberValue = embedded[1]!;
    }
  }

  if (invoiceTotal == null && tableLines.length > 0) {
    const lineSum = tableLines.reduce(
      (sum, line) => sum + (line.lineTotal ?? 0),
      0,
    );
    if (lineSum > 0) {
      invoiceTotal = Number(lineSum.toFixed(2));
    }
  }

  const fieldSources: NonNullable<ExtractedInvoice["fieldSources"]> = {
    invoiceNumber: invoiceNumberSource,
    invoiceDate: invoiceDate.source,
    supplier: supplierSource,
    consignee: labeledConsignee.value
      ? labeledConsignee.source
      : consignee.source,
    currency: currencySource,
    countryOfOrigin: origin.source,
    invoiceTotal: totalField.source,
    incoterms: incoterms.source,
    purchaseOrderReference: purchaseOrderReference.source,
  };
  const fieldStatuses: NonNullable<ExtractedInvoice["fieldStatuses"]> = {
    invoiceNumber: invoiceNumberStatus,
    invoiceDate: invoiceDate.status,
    supplier: supplierStatus,
    consignee: labeledConsignee.value
      ? labeledConsignee.status
      : consignee.status,
    currency: currencyStatus,
    countryOfOrigin: originValue && !origin.value ? "needs_review" : origin.status,
    invoiceTotal: totalField.status,
    incoterms: incoterms.status,
    purchaseOrderReference: purchaseOrderReference.status,
  };

  let draftInvoice: ExtractedInvoice = {
    invoiceNumber: invoiceNumberValue,
    invoiceDate: invoiceDateValue,
    supplier: supplierValue,
    consignee: consigneeValue,
    currency,
    countryOfOrigin: originValue,
    invoiceTotal,
    incoterms: incotermsValue,
    purchaseOrderReference: purchaseOrderReference.value,
    lines: tableLines,
    fieldSources,
    fieldStatuses,
  };

  // Second-pass recovery for still-missing header fields (no invented values).
  const preliminaryMissing = requiredMissing(draftInvoice);
  if (preliminaryMissing.length > 0) {
    const recovery = recoverMissingFields({
      text: normalized,
      missingFields: preliminaryMissing,
      documentId: options?.documentId,
      segments: options?.segments,
      extractionMethod: options?.extractionMethod,
    });
    for (const item of recovery.recovered) {
      if (!item.value || item.status === "ambiguous") continue;
      const key = item.fieldPath as keyof ExtractedInvoice;
      if (key === "lines" || key === "fieldSources" || key === "fieldStatuses") {
        continue;
      }
      const current = draftInvoice[key];
      if (current != null && current !== "") continue;
      if (key === "invoiceTotal") {
        const parsed = parseMajorAmount(item.value);
        if (parsed == null) continue;
        draftInvoice = {
          ...draftInvoice,
          invoiceTotal: parsed,
          fieldStatuses: {
            ...draftInvoice.fieldStatuses,
            invoiceTotal: "needs_review",
          },
          fieldSources: {
            ...draftInvoice.fieldSources,
            invoiceTotal: item.source,
          },
        };
      } else {
        draftInvoice = {
          ...draftInvoice,
          [key]: item.value,
          fieldStatuses: {
            ...draftInvoice.fieldStatuses,
            [key]: "needs_review",
          },
          fieldSources: {
            ...draftInvoice.fieldSources,
            [key]: item.source,
          },
        } as ExtractedInvoice;
      }
      warnings.push({
        code: "field_recovered",
        message: `Recovered ${item.fieldPath} via second-pass label search`,
        field: item.fieldPath,
        severity: "warning",
      });
    }
  }

  const invoice = draftInvoice;

  const computed = tableLines.reduce((sum, line) => {
    if (line.lineTotal != null) return sum + line.lineTotal;
    if (line.quantity != null && line.unitPrice != null) {
      return sum + line.quantity * line.unitPrice;
    }
    return sum;
  }, 0);

  if (
    invoice.invoiceTotal != null &&
    tableLines.length > 0 &&
    !almostEqual(invoice.invoiceTotal, computed, 0.05)
  ) {
    warnings.push({
      code: "invoice_total_mismatch",
      message: "Invoice total does not match the sum of detected line amounts",
      field: "invoiceTotal",
      severity: "warning",
    });
  }

  return {
    invoice,
    warnings,
    errors,
    missingFields: requiredMissing(invoice),
    rawTextExcerpt: normalized.slice(0, 4000),
    unsupported: false,
  };
}

export async function extractInvoiceFromPdf(buffer: Buffer) {
  let text = "";
  try {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      text = result.text ?? "";
    } finally {
      await parser.destroy();
    }
  } catch {
    return {
      invoice: emptyInvoice(),
      warnings: [] as ExtractionIssue[],
      errors: [
        {
          code: "pdf_parse_failed",
          message: "Unable to read PDF text content",
        },
      ] as ExtractionIssue[],
      missingFields: requiredMissing(emptyInvoice()),
      rawTextExcerpt: null,
      unsupported: false,
    };
  }

  const cleaned = text.replace(/--\s*\d+\s+of\s+\d+\s*--/gi, "").trim();
  return extractInvoiceFromPdfText(cleaned, {
    extractionMethod: "pdf_text",
  });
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
    incoterms: null,
    purchaseOrderReference: null,
    lines: [],
    fieldSources: {},
    fieldStatuses: {},
  };
}
