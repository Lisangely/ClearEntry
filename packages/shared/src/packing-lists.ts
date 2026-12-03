import { z } from "zod";
import {
  extractedLineSchema,
  type ExtractionIssue,
  type ExtractedLine,
} from "./extractions";
import {
  fieldReviewStatusSchema,
  sourceLocationSchema,
} from "./source-location";

export const EXTRACTION_KINDS = [
  "commercial_invoice",
  "packing_list",
  "customs_product_list",
  "bill_of_lading",
  "air_waybill",
  "transport_document",
] as const;
export const extractionKindSchema = z.enum(EXTRACTION_KINDS);
export type ExtractionKind = z.infer<typeof extractionKindSchema>;

/** Packing lists and customs product schedules share the product-line review/import path. */
export function isProductLineExtractionKind(
  kind: string | null | undefined,
): kind is "packing_list" | "customs_product_list" {
  return kind === "packing_list" || kind === "customs_product_list";
}

export const packingLineSchema = extractedLineSchema.extend({
  packages: z.number().nullable().optional(),
  grossWeight: z.number().nullable().optional(),
  netWeight: z.number().nullable().optional(),
  dimensions: z.string().nullable().optional(),
  packageReferences: z.string().nullable().optional(),
});
export type PackingLine = z.infer<typeof packingLineSchema>;

export const packingFieldSourcesSchema = z
  .object({
    packingListNumber: sourceLocationSchema.nullable().optional(),
    packingListDate: sourceLocationSchema.nullable().optional(),
    supplier: sourceLocationSchema.nullable().optional(),
    consignee: sourceLocationSchema.nullable().optional(),
    shipmentReference: sourceLocationSchema.nullable().optional(),
    totalPackages: sourceLocationSchema.nullable().optional(),
    totalGrossWeight: sourceLocationSchema.nullable().optional(),
    totalNetWeight: sourceLocationSchema.nullable().optional(),
  })
  .optional();

export const extractedPackingListSchema = z.object({
  packingListNumber: z.string().nullable(),
  packingListDate: z.string().nullable(),
  supplier: z.string().nullable(),
  consignee: z.string().nullable(),
  shipmentReference: z.string().nullable(),
  countryOfOrigin: z.string().nullable(),
  totalPackages: z.number().nullable(),
  totalGrossWeight: z.number().nullable(),
  totalNetWeight: z.number().nullable(),
  weightUnit: z.string().nullable(),
  lines: z.array(packingLineSchema),
  fieldSources: packingFieldSourcesSchema,
  fieldStatuses: z.record(z.string(), fieldReviewStatusSchema).optional(),
});
export type ExtractedPackingList = z.infer<typeof extractedPackingListSchema>;

export const updatePackingListDraftSchema = z.object({
  packingListNumber: z.string().trim().nullable().optional(),
  packingListDate: z.string().trim().nullable().optional(),
  supplier: z.string().trim().nullable().optional(),
  consignee: z.string().trim().nullable().optional(),
  shipmentReference: z.string().trim().nullable().optional(),
  countryOfOrigin: z.string().trim().nullable().optional(),
  totalPackages: z.number().nullable().optional(),
  totalGrossWeight: z.number().nullable().optional(),
  totalNetWeight: z.number().nullable().optional(),
  weightUnit: z.string().trim().nullable().optional(),
  lines: z.array(packingLineSchema).optional(),
  acknowledgeWarnings: z.boolean().optional(),
});
export type UpdatePackingListDraftInput = z.infer<
  typeof updatePackingListDraftSchema
>;

export function emptyPackingList(): ExtractedPackingList {
  return {
    packingListNumber: null,
    packingListDate: null,
    supplier: null,
    consignee: null,
    shipmentReference: null,
    countryOfOrigin: null,
    totalPackages: null,
    totalGrossWeight: null,
    totalNetWeight: null,
    weightUnit: null,
    lines: [],
    fieldSources: {},
    fieldStatuses: {},
  };
}

export function buildPackingListValidation(input: {
  packingList: ExtractedPackingList;
}): ExtractionIssue[] {
  const issues: ExtractionIssue[] = [];
  const { packingList } = input;

  // Supplier / consignee are optional on packing lists — many liquidation
  // and warehouse exports omit company headers. Products still import into
  // the shipment's existing company context.
  if (!packingList.supplier?.trim()) {
    issues.push({
      code: "missing_supplier",
      message:
        "Supplier / shipper was not found on the packing list (optional — products can still be saved).",
      field: "supplier",
      severity: "warning",
    });
  }
  if (!packingList.consignee?.trim()) {
    issues.push({
      code: "missing_consignee",
      message:
        "Consignee was not found on the packing list (optional — products can still be saved).",
      field: "consignee",
      severity: "warning",
    });
  }

  if (packingList.lines.length === 0) {
    issues.push({
      code: "missing_lines",
      message: "At least one packing list line is required",
      field: "lines",
      severity: "error",
    });
  }

  const selected = packingList.lines.filter((line) => line.selected !== false);
  let packagesSum = 0;
  let hasPackageValues = false;
  let grossSum = 0;
  let hasGrossValues = false;
  let netSum = 0;
  let hasNetValues = false;

  selected.forEach((line, index) => {
    if (!line.description?.trim() && !line.sku?.trim()) {
      issues.push({
        code: "missing_line_identity",
        message: `Line ${index + 1}: SKU or description is required`,
        field: "description",
        lineKey: line.lineKey,
        lineIndex: index,
        severity: "error",
      });
    }
    if (line.quantity == null) {
      issues.push({
        code: "missing_quantity",
        message: `Line ${index + 1}: quantity is missing`,
        field: "quantity",
        lineKey: line.lineKey,
        lineIndex: index,
        severity: "error",
      });
    } else if (!(line.quantity > 0)) {
      issues.push({
        code: "invalid_quantity",
        message: `Line ${index + 1}: quantity must be greater than 0`,
        field: "quantity",
        lineKey: line.lineKey,
        lineIndex: index,
        severity: "error",
      });
    }
    if (line.packages != null) {
      hasPackageValues = true;
      if (!(line.packages >= 0)) {
        issues.push({
          code: "invalid_packages",
          message: `Line ${index + 1}: package count is invalid`,
          field: "packages",
          lineKey: line.lineKey,
          lineIndex: index,
          severity: "error",
        });
      } else {
        packagesSum += line.packages;
      }
    }
    if (line.grossWeight != null) {
      hasGrossValues = true;
      if (!(line.grossWeight >= 0)) {
        issues.push({
          code: "invalid_gross_weight",
          message: `Line ${index + 1}: gross weight is invalid`,
          field: "grossWeight",
          lineKey: line.lineKey,
          lineIndex: index,
          severity: "error",
        });
      } else {
        grossSum += line.grossWeight;
      }
    }
    if (line.netWeight != null) {
      hasNetValues = true;
      if (!(line.netWeight >= 0)) {
        issues.push({
          code: "invalid_net_weight",
          message: `Line ${index + 1}: net weight is invalid`,
          field: "netWeight",
          lineKey: line.lineKey,
          lineIndex: index,
          severity: "error",
        });
      } else {
        netSum += line.netWeight;
      }
    }
    if (
      line.grossWeight != null &&
      line.netWeight != null &&
      line.netWeight > line.grossWeight
    ) {
      issues.push({
        code: "net_exceeds_gross",
        message: `Line ${index + 1}: net weight exceeds gross weight`,
        field: "netWeight",
        lineKey: line.lineKey,
        lineIndex: index,
        severity: "warning",
      });
    }
  });

  if (
    packingList.totalPackages != null &&
    hasPackageValues &&
    Math.abs(packingList.totalPackages - packagesSum) > 0.001
  ) {
    issues.push({
      code: "total_packages_mismatch",
      message:
        "Total packages differs from the sum of line package counts. Confirm whether the document includes additional packaging.",
      field: "totalPackages",
      severity: "warning",
    });
  }

  if (
    packingList.totalGrossWeight != null &&
    hasGrossValues &&
    Math.abs(packingList.totalGrossWeight - grossSum) > 0.05
  ) {
    issues.push({
      code: "total_gross_weight_mismatch",
      message:
        "Total gross weight differs from the sum of line gross weights.",
      field: "totalGrossWeight",
      severity: "warning",
    });
  }

  if (
    packingList.totalNetWeight != null &&
    hasNetValues &&
    Math.abs(packingList.totalNetWeight - netSum) > 0.05
  ) {
    issues.push({
      code: "total_net_weight_mismatch",
      message: "Total net weight differs from the sum of line net weights.",
      field: "totalNetWeight",
      severity: "warning",
    });
  }

  return issues;
}

export function packingLinesAsExtracted(lines: PackingLine[]): ExtractedLine[] {
  return lines.map((line) => ({
    lineKey: line.lineKey,
    sku: line.sku,
    description: line.description,
    quantity: line.quantity,
    unitOfMeasure: line.unitOfMeasure,
    unitPrice: line.unitPrice ?? null,
    lineTotal: line.lineTotal ?? null,
    countryOfOrigin: line.countryOfOrigin,
    selected: line.selected !== false,
    manuallyEdited: line.manuallyEdited,
  }));
}

export function packingRequiredMissing(packingList: ExtractedPackingList) {
  const missing: string[] = [];
  // Company header fields (supplier/consignee) are intentionally optional.
  if (packingList.lines.length === 0) {
    missing.push("lines");
  } else {
    packingList.lines.forEach((line, index) => {
      if (!line.sku && !line.description) {
        missing.push(`lines[${index}].identity`);
      }
      if (line.quantity == null) missing.push(`lines[${index}].quantity`);
    });
  }
  return missing;
}
