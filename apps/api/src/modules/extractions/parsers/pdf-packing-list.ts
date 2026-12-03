import type {
  ExtractedPackingList,
  ExtractionIssue,
} from "@clearentry/shared";
import { emptyPackingList, packingRequiredMissing } from "@clearentry/shared";
import { PDFParse } from "pdf-parse";
import type { OcrTextSegment } from "../ocr/types";
import { PACKING_FIELD_LABELS } from "./field-labels";
import { recognizeLabeledField } from "./field-recognize";
import { recoverMissingFields } from "./missing-field-recovery";
import { recognizeProductTable } from "./table-recognize";

function parseNumber(value: string | null | undefined): number | null {
  if (value == null || value.trim() === "") {
    return null;
  }
  const parsed = Number(value.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

export function extractPackingListFromPdfText(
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
      packingList: emptyPackingList(),
      warnings,
      errors: [
        {
          code: "pdf_no_text",
          message:
            "No extractable text was found. Scanned packing lists require OCR preprocessing.",
        },
      ],
      missingFields: packingRequiredMissing(emptyPackingList()),
      rawTextExcerpt: null,
      unsupported: true,
    };
  }

  const packingListNumber = recognizeLabeledField({
    text: normalized,
    labels: PACKING_FIELD_LABELS.packingListNumber,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const packingListDate = recognizeLabeledField({
    text: normalized,
    labels: PACKING_FIELD_LABELS.packingListDate,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const supplier = recognizeLabeledField({
    text: normalized,
    labels: PACKING_FIELD_LABELS.shipper,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const consignee = recognizeLabeledField({
    text: normalized,
    labels: PACKING_FIELD_LABELS.consignee,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const shipmentReference = recognizeLabeledField({
    text: normalized,
    labels: PACKING_FIELD_LABELS.shipmentReference,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const totalPackages = recognizeLabeledField({
    text: normalized,
    labels: [
      ...PACKING_FIELD_LABELS.totalPackages,
      ...PACKING_FIELD_LABELS.totalCartons,
    ],
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const totalGrossWeight = recognizeLabeledField({
    text: normalized,
    labels: PACKING_FIELD_LABELS.totalGrossWeight,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });
  const totalNetWeight = recognizeLabeledField({
    text: normalized,
    labels: PACKING_FIELD_LABELS.totalNetWeight,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  });

  const table = recognizeProductTable({
    text: normalized,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
    mode: "packing_list",
  });
  warnings.push(...table.warnings);
  errors.push(...table.errors);

  const summedPackages = table.lines.reduce(
    (sum, line) => sum + (line.packages ?? 0),
    0,
  );
  const summedNetWeight = table.lines.reduce(
    (sum, line) => sum + (line.netWeight ?? 0),
    0,
  );
  const parsedPackages = parseNumber(totalPackages.value);
  const parsedGross = parseNumber(totalGrossWeight.value);
  const parsedNet = parseNumber(totalNetWeight.value);
  const poMatch = shipmentReference.value?.match(/\b(PO[\s-]?\d+)\b/i);
  const shipmentReferenceValue = poMatch
    ? poMatch[1]!.replace(/\s+/g, "")
    : shipmentReference.value;

  const packingList: ExtractedPackingList = {
    packingListNumber: packingListNumber.value,
    packingListDate: packingListDate.value,
    supplier: supplier.value,
    consignee: consignee.value,
    shipmentReference: shipmentReferenceValue,
    countryOfOrigin: null,
    totalPackages:
      parsedPackages ?? (summedPackages > 0 ? summedPackages : null),
    totalGrossWeight: parsedGross,
    totalNetWeight:
      parsedNet ?? (summedNetWeight > 0 ? summedNetWeight : null),
    weightUnit: null,
    lines: table.lines,
    fieldSources: {
      packingListNumber: packingListNumber.source,
      packingListDate: packingListDate.source,
      supplier: supplier.source,
      consignee: consignee.source,
      shipmentReference: shipmentReference.source,
      totalPackages: totalPackages.source,
      totalGrossWeight: totalGrossWeight.source,
      totalNetWeight: totalNetWeight.source,
    },
    fieldStatuses: {
      packingListNumber: packingListNumber.status,
      packingListDate: packingListDate.status,
      supplier: supplier.status,
      consignee: consignee.status,
      shipmentReference: shipmentReference.status,
      totalPackages:
        totalPackages.status !== "missing"
          ? totalPackages.status
          : summedPackages > 0
            ? "extracted"
            : "missing",
      totalGrossWeight: totalGrossWeight.status,
      totalNetWeight:
        totalNetWeight.status !== "missing"
          ? totalNetWeight.status
          : summedNetWeight > 0
            ? "extracted"
            : "missing",
    },
  };

  for (const field of [
    packingListNumber,
    packingListDate,
    supplier,
    consignee,
    shipmentReference,
    totalPackages,
    totalGrossWeight,
    totalNetWeight,
  ]) {
    for (const message of field.warnings) {
      warnings.push({
        code: "field_recognition_warning",
        message,
        severity: "warning",
      });
    }
  }

  if (
    packingList.totalGrossWeight != null &&
    packingList.totalNetWeight != null &&
    packingList.totalGrossWeight < packingList.totalNetWeight
  ) {
    warnings.push({
      code: "weight_consistency",
      message: "Gross weight is less than net weight",
      severity: "warning",
    });
  }

  let packingResult = packingList;
  const preliminaryMissing = packingRequiredMissing(packingResult).filter(
    (field) => !field.startsWith("lines"),
  );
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
      const key = item.fieldPath as keyof ExtractedPackingList;
      if (key === "lines" || key === "fieldSources" || key === "fieldStatuses") {
        continue;
      }
      const current = packingResult[key];
      if (current != null && current !== "") continue;
      if (
        key === "totalPackages" ||
        key === "totalGrossWeight" ||
        key === "totalNetWeight"
      ) {
        const parsed = parseNumber(item.value);
        if (parsed == null) continue;
        packingResult = {
          ...packingResult,
          [key]: parsed,
          fieldStatuses: {
            ...packingResult.fieldStatuses,
            [key]: "needs_review",
          },
          fieldSources: {
            ...packingResult.fieldSources,
            [key]: item.source,
          },
        };
      } else {
        packingResult = {
          ...packingResult,
          [key]: item.value,
          fieldStatuses: {
            ...packingResult.fieldStatuses,
            [key]: "needs_review",
          },
          fieldSources: {
            ...packingResult.fieldSources,
            [key]: item.source,
          },
        } as ExtractedPackingList;
      }
      warnings.push({
        code: "field_recovered",
        message: `Recovered ${item.fieldPath} via second-pass label search`,
        field: item.fieldPath,
        severity: "warning",
      });
    }
  }

  return {
    packingList: packingResult,
    warnings,
    errors,
    missingFields: packingRequiredMissing(packingResult),
    rawTextExcerpt: normalized.slice(0, 4000),
    unsupported: false,
  };
}

export async function extractPackingListFromPdf(buffer: Buffer) {
  try {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      const cleaned = String(result.text ?? "")
        .replace(/--\s*\d+\s+of\s+\d+\s*--/gi, "")
        .trim();
      return extractPackingListFromPdfText(cleaned, {
        extractionMethod: "pdf_text",
      });
    } finally {
      await parser.destroy();
    }
  } catch {
    return {
      packingList: emptyPackingList(),
      warnings: [] as ExtractionIssue[],
      errors: [
        {
          code: "pdf_parse_failed",
          message: "Unable to read PDF text content",
        },
      ] as ExtractionIssue[],
      missingFields: packingRequiredMissing(emptyPackingList()),
      rawTextExcerpt: null,
      unsupported: false,
    };
  }
}
