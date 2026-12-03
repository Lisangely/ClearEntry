import {
  emptyPackingList,
  emptyTransportDocument,
  type ExtractedInvoice,
  type ExtractedPackingList,
  type ExtractedTransportDocument,
  type ExtractionIssue,
  type ExtractionKind,
} from "@clearentry/shared";
import {
  aiInvoiceResponseSchema,
  aiPackingResponseSchema,
  aiTransportResponseSchema,
} from "./schemas";
import { emptyInvoiceResult } from "../types";

function nullStr(value: string | null | undefined) {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function nullNum(value: number | null | undefined) {
  if (value == null) return null;
  return Number.isFinite(value) ? value : null;
}

export function parseAiJsonPayload(raw: string) {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  return JSON.parse(candidate) as unknown;
}

export function mapAiInvoice(payload: unknown): {
  invoice: ExtractedInvoice;
  warnings: ExtractionIssue[];
  missingFields: string[];
} {
  const parsed = aiInvoiceResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error(`Invalid AI invoice JSON: ${parsed.error.message}`);
  }
  const data = parsed.data;
  const warnings: ExtractionIssue[] = data.warnings.map((message) => ({
    code: "ai_warning",
    message,
  }));

  const lines = data.lines.map((line, index) => {
    if (line.uncertain) {
      warnings.push({
        code: "uncertain_value",
        message: `Line ${index + 1} contains uncertain extracted values`,
        lineIndex: index,
        lineKey: `ai-line-${index + 1}`,
      });
    }
    if (line.htsCode) {
      warnings.push({
        code: "hts_from_document",
        message:
          "HTS code was found on the document and preserved as text only; it was not auto-classified.",
        lineIndex: index,
      });
    }
    return {
      lineKey: `ai-line-${index + 1}`,
      sku: nullStr(line.sku),
      description: nullStr(line.description),
      quantity: nullNum(line.quantity),
      unitOfMeasure: nullStr(line.unitOfMeasure) ?? "EA",
      unitPrice: nullNum(line.unitPrice),
      lineTotal: nullNum(line.lineTotal),
      countryOfOrigin: nullStr(line.countryOfOrigin),
      selected: true,
    };
  });

  return {
    invoice: {
      invoiceNumber: nullStr(data.invoiceNumber),
      invoiceDate: nullStr(data.invoiceDate),
      supplier: nullStr(data.supplier) ?? nullStr(data.shipper),
      consignee: nullStr(data.consignee) ?? nullStr(data.buyer),
      currency: nullStr(data.currency)?.toUpperCase() ?? null,
      countryOfOrigin: nullStr(data.countryOfOrigin),
      invoiceTotal: nullNum(data.invoiceTotal),
      lines,
    },
    warnings,
    missingFields: data.missingFields,
  };
}

export function mapAiPacking(payload: unknown): {
  packingList: ExtractedPackingList;
  warnings: ExtractionIssue[];
  missingFields: string[];
} {
  const parsed = aiPackingResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error(`Invalid AI packing list JSON: ${parsed.error.message}`);
  }
  const data = parsed.data;
  const warnings: ExtractionIssue[] = data.warnings.map((message) => ({
    code: "ai_warning",
    message,
  }));

  const lines = data.lines.map((line, index) => {
    if (line.uncertain) {
      warnings.push({
        code: "uncertain_value",
        message: `Packing line ${index + 1} contains uncertain extracted values`,
        lineIndex: index,
        lineKey: `ai-pl-line-${index + 1}`,
      });
    }
    return {
      lineKey: `ai-pl-line-${index + 1}`,
      sku: nullStr(line.sku),
      description: nullStr(line.description),
      quantity: nullNum(line.quantity),
      unitOfMeasure: nullStr(line.unitOfMeasure) ?? "EA",
      unitPrice: null,
      lineTotal: null,
      countryOfOrigin: null,
      packages: nullNum(line.packages),
      packageReferences: nullStr(line.packageReferences),
      grossWeight: nullNum(line.grossWeight),
      netWeight: nullNum(line.netWeight),
      dimensions: nullStr(line.dimensions),
      selected: true,
    };
  });

  return {
    packingList: {
      packingListNumber: nullStr(data.packingListNumber),
      packingListDate: nullStr(data.packingListDate),
      supplier: nullStr(data.shipper),
      consignee: nullStr(data.consignee),
      shipmentReference: nullStr(data.shipmentReference),
      countryOfOrigin: null,
      totalPackages: nullNum(data.totalPackages),
      totalGrossWeight: nullNum(data.totalGrossWeight),
      totalNetWeight: nullNum(data.totalNetWeight),
      weightUnit: nullStr(data.weightUnit),
      lines,
    },
    warnings,
    missingFields: data.missingFields,
  };
}

export function mapAiTransport(payload: unknown): {
  transport: ExtractedTransportDocument;
  warnings: ExtractionIssue[];
  missingFields: string[];
} {
  const parsed = aiTransportResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error(`Invalid AI transport JSON: ${parsed.error.message}`);
  }
  const data = parsed.data;
  return {
    transport: {
      documentNumber: nullStr(data.documentNumber),
      documentDate: nullStr(data.documentDate),
      shipper: nullStr(data.shipper),
      consignee: nullStr(data.consignee),
      notifyParty: nullStr(data.notifyParty),
      carrier: nullStr(data.carrier),
      vesselName: nullStr(data.vesselName),
      voyageNumber: nullStr(data.voyageNumber),
      flightNumber: nullStr(data.flightNumber),
      portOfLoading: nullStr(data.portOfLoading),
      portOfDischarge: nullStr(data.portOfDischarge),
      placeOfDelivery: nullStr(data.placeOfDelivery),
      containerNumbers: data.containerNumbers,
      sealNumbers: data.sealNumbers,
      totalPackages: nullNum(data.totalPackages),
      grossWeight: nullNum(data.grossWeight),
      weightUnit: nullStr(data.weightUnit),
      cargoDescription: nullStr(data.cargoDescription),
      mode: data.mode,
    },
    warnings: data.warnings.map((message) => ({
      code: "ai_warning",
      message,
    })),
    missingFields: data.missingFields,
  };
}

export function extractionKindForDocumentType(
  documentType: string,
): ExtractionKind {
  switch (documentType) {
    case "packing_list":
      return "packing_list";
    case "bill_of_lading":
      return "bill_of_lading";
    case "air_waybill":
      return "air_waybill";
    case "commercial_invoice":
      return "commercial_invoice";
    default:
      return "commercial_invoice";
  }
}

export function emptyAiMapped(kind: ExtractionKind) {
  return {
    invoice: emptyInvoiceResult(),
    packingList: kind === "packing_list" ? emptyPackingList() : null,
    transport:
      kind === "bill_of_lading" ||
      kind === "air_waybill" ||
      kind === "transport_document"
        ? emptyTransportDocument()
        : null,
  };
}
