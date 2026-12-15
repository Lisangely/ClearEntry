import {
  buildExtractionValidation,
  buildPackingListValidation,
  calculateInvoiceProductTotalMajor,
  emptyPackingList,
  emptyTransportDocument,
  fromMinorUnits,
  isPreviewableMimeType,
  isProductLineExtractionKind,
  normalizeLegacyExtractionStatus,
  toMinorUnits,
  type DocumentExtraction,
  type ExtractedInvoice,
  type ExtractedPackingList,
  type ExtractedTransportDocument,
  type ExtractionFormat,
  type ExtractionIssue,
  type ExtractionKind,
  type ExtractionProviderId,
  type ManualSourceMapping,
  type PackingLine,
} from "@clearentry/shared";
import type { documentExtractions } from "../../database/schema";

type ExtractionRow = typeof documentExtractions.$inferSelect;

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "number") {
    return new Date(value).toISOString();
  }
  return new Date(value).toISOString();
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (value == null || value === "") {
    return fallback;
  }
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function normalizeInvoice(
  value: Partial<ExtractedInvoice> | null | undefined,
): ExtractedInvoice {
  return {
    invoiceNumber: value?.invoiceNumber ?? null,
    invoiceDate: value?.invoiceDate ?? null,
    supplier: value?.supplier ?? null,
    consignee: value?.consignee ?? null,
    currency: value?.currency?.trim() || "USD",
    countryOfOrigin: value?.countryOfOrigin ?? null,
    invoiceTotal: value?.invoiceTotal ?? null,
    lines: (value?.lines ?? []).map((line) => ({
      ...line,
      selected: line.selected !== false,
      manuallyEdited: Boolean(line.manuallyEdited),
    })),
  };
}

function normalizePackingList(
  value: Partial<ExtractedPackingList> | null | undefined,
): ExtractedPackingList {
  return {
    packingListNumber: value?.packingListNumber ?? null,
    packingListDate: value?.packingListDate ?? null,
    supplier: value?.supplier ?? null,
    consignee: value?.consignee ?? null,
    shipmentReference: value?.shipmentReference ?? null,
    countryOfOrigin: value?.countryOfOrigin ?? null,
    totalPackages: value?.totalPackages ?? null,
    totalGrossWeight: value?.totalGrossWeight ?? null,
    totalNetWeight: value?.totalNetWeight ?? null,
    weightUnit: value?.weightUnit ?? null,
    lines: ((value?.lines ?? []) as PackingLine[]).map((line) => ({
      ...line,
      unitPrice: line.unitPrice ?? null,
      lineTotal: line.lineTotal ?? null,
      packages: line.packages ?? null,
      grossWeight: line.grossWeight ?? null,
      netWeight: line.netWeight ?? null,
      dimensions: line.dimensions ?? null,
      packageReferences: line.packageReferences ?? null,
      selected: line.selected !== false,
      manuallyEdited: Boolean(line.manuallyEdited),
    })),
  };
}

function normalizeTransport(
  value: Partial<ExtractedTransportDocument> | null | undefined,
): ExtractedTransportDocument {
  const base = emptyTransportDocument();
  return {
    ...base,
    ...value,
    containerNumbers: value?.containerNumbers ?? [],
    sealNumbers: value?.sealNumbers ?? [],
    mode: value?.mode ?? "unknown",
  };
}

export function mapExtraction(
  row: ExtractionRow,
  documentMeta: {
    originalFilename: string;
    mimeType: string;
    documentType: string;
  },
  shipmentCurrency?: string,
): DocumentExtraction {
  const status = normalizeLegacyExtractionStatus(row.status);
  const extractionKind = (row.extractionKind ??
    "commercial_invoice") as ExtractionKind;
  const lines = parseJson<ExtractedInvoice["lines"]>(row.linesJson, []);

  const invoice = normalizeInvoice({
    invoiceNumber: row.invoiceNumber,
    invoiceDate: row.invoiceDate,
    supplier: row.supplier,
    consignee: row.consignee,
    currency: row.currency,
    countryOfOrigin: row.countryOfOrigin,
    invoiceTotal:
      row.invoiceTotalMinor == null
        ? null
        : fromMinorUnits(row.invoiceTotalMinor),
    lines: extractionKind === "commercial_invoice" ? lines : [],
  });

  const packingList = isProductLineExtractionKind(extractionKind)
    ? normalizePackingList({
        packingListNumber: row.packingListNumber,
        packingListDate: row.packingListDate,
        supplier: row.supplier,
        consignee: row.consignee,
        shipmentReference: row.shipmentReference,
        countryOfOrigin: row.countryOfOrigin,
        totalPackages: row.totalPackages,
        totalGrossWeight: row.totalGrossWeight,
        totalNetWeight: row.totalNetWeight,
        weightUnit: row.weightUnit,
        lines: lines as PackingLine[],
      })
    : null;

  const originalInvoice = normalizeInvoice(
    parseJson<Partial<ExtractedInvoice> | null>(row.originalInvoiceJson, null) ??
      invoice,
  );

  const originalPackingList = isProductLineExtractionKind(extractionKind)
    ? normalizePackingList(
        parseJson<Partial<ExtractedPackingList> | null>(
          row.originalPackingJson,
          null,
        ) ??
          packingList ??
          emptyPackingList(),
      )
    : null;

  const isTransport =
    extractionKind === "bill_of_lading" ||
    extractionKind === "air_waybill" ||
    extractionKind === "transport_document";

  const transport = isTransport
    ? normalizeTransport(
        parseJson<Partial<ExtractedTransportDocument> | null>(
          row.transportJson,
          null,
        ),
      )
    : null;

  const originalTransport = isTransport
    ? normalizeTransport(
        parseJson<Partial<ExtractedTransportDocument> | null>(
          row.originalTransportJson,
          null,
        ) ?? transport,
      )
    : null;

  const warnings = parseJson<ExtractionIssue[]>(row.warningsJson, []);
  const errors = parseJson<ExtractionIssue[]>(row.errorsJson, []);
  const validation =
    isProductLineExtractionKind(extractionKind) && packingList
      ? buildPackingListValidation({ packingList })
      : buildExtractionValidation({
          invoice,
          shipmentCurrency,
          warningsAcknowledged: Boolean(row.warningsAcknowledged),
          documentType:
            row.confirmedDocumentType ??
            row.detectedDocumentType ??
            documentMeta.documentType,
        });

  const calculatedProductTotal =
    extractionKind === "commercial_invoice"
      ? calculateInvoiceProductTotalMajor(
          invoice.lines.filter((line) => line.selected !== false),
        )
      : null;
  const invoiceTotalMismatch =
    extractionKind === "commercial_invoice" &&
    invoice.invoiceTotal != null &&
    calculatedProductTotal != null &&
    Math.abs(
      toMinorUnits(invoice.invoiceTotal) - toMinorUnits(calculatedProductTotal),
    ) > 1;

  return {
    id: row.id,
    documentId: row.documentId,
    shipmentId: row.shipmentId,
    status,
    provider: row.provider as ExtractionProviderId,
    format: row.format as ExtractionFormat,
    extractionKind,
    documentType: documentMeta.documentType,
    originalFilename: documentMeta.originalFilename,
    mimeType: documentMeta.mimeType,
    downloadUrl: `/api/documents/${row.documentId}/download`,
    previewable: isPreviewableMimeType(documentMeta.mimeType),
    originalInvoice,
    invoice,
    originalPackingList,
    packingList,
    originalTransport,
    transport,
    modelId: row.modelId ?? null,
    jobId: row.jobId ?? null,
    detectedDocumentType: row.detectedDocumentType ?? null,
    confirmedDocumentType: row.confirmedDocumentType ?? null,
    detectionMethod: row.detectionMethod ?? null,
    detectionWarnings: parseJson<string[]>(row.detectionWarningsJson, []),
    processingDurationMs: row.processingDurationMs ?? null,
    warnings,
    errors,
    missingFields: parseJson<string[]>(row.missingFieldsJson, []),
    validation,
    calculatedProductTotal,
    invoiceTotalMismatch,
    warningsAcknowledged: Boolean(row.warningsAcknowledged),
    rejectedReason: row.rejectedReason,
    importedProductIds: parseJson<string[]>(row.importedProductIdsJson, []),
    importedAt: toIso(row.importedAt),
    rejectedAt: toIso(row.rejectedAt),
    manualMappings: parseJson<ManualSourceMapping[]>(
      row.manualMappingsJson,
      [],
    ).filter((mapping) => !mapping.revertedAt),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
  };
}
