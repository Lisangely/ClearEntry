import { z } from "zod";
import { toMinorUnits } from "./money";

const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional();

const optionalNonNegativeNumber = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((value, ctx) => {
    if (value == null || value === "") {
      return null;
    }

    const numeric = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(numeric) || numeric < 0) {
      ctx.addIssue({
        code: "custom",
        message: "Must be a non-negative number",
      });
      return z.NEVER;
    }

    return numeric;
  });

const positiveQuantity = z.coerce.number().positive("Quantity must be greater than 0");

const nonNegativeUnitPriceMajor = z.coerce
  .number()
  .nonnegative("Unit price cannot be negative")
  .transform((value, ctx) => {
    const minor = toMinorUnits(value);
    if (minor < 0) {
      ctx.addIssue({
        code: "custom",
        message: "Unit price cannot be negative",
      });
      return z.NEVER;
    }
    return minor;
  });

export const createProductSchema = z.object({
  sku: z.string().trim().min(1, "SKU is required").max(64),
  /** Short commercial name; optional and separate from description. */
  productName: optionalText,
  description: z.string().trim().min(1, "Description is required").max(2000),
  htsCode: optionalText,
  countryOfOrigin: z
    .string()
    .trim()
    .min(1, "Country of origin is required")
    .max(100),
  quantity: positiveQuantity,
  unitOfMeasure: z
    .string()
    .trim()
    .min(1, "Unit of measure is required")
    .max(32),
  /** Accepted as major currency units; stored/returned as minor units. */
  unitPrice: nonNegativeUnitPriceMajor,
  grossWeight: optionalNonNegativeNumber,
  netWeight: optionalNonNegativeNumber,
  notes: optionalText,
});

export const updateProductSchema = createProductSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });

export const listProductsQuerySchema = z.object({
  search: z.string().trim().optional(),
});

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

export interface Product {
  id: string;
  shipmentId: string;
  sku: string;
  /** Short commercial name when distinct from description; null if not provided. */
  productName: string | null;
  description: string;
  htsCode: string | null;
  countryOfOrigin: string;
  quantity: number;
  unitOfMeasure: string;
  /** Integer minor currency units. */
  unitPrice: number;
  /** quantity × unitPrice, rounded to minor units. */
  lineTotal: number;
  currency: string;
  grossWeight: number | null;
  netWeight: number | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  /** Original document HTS. Distinct from the user-approved htsCode. */
  documentHtsCode?: string | null;
  /** Punctuation-free lookup copy. Does not replace documentHtsCode. */
  documentHtsLookup?: string | null;
  /** Exact tariff string captured from the source document. */
  sourceTariffCode?: string | null;
  sourceDocumentId?: string | null;
  sourceWorksheetName?: string | null;
  sourceWorksheetIndex?: number | null;
  sourceRowNumber?: number | null;
  sourceExtendedValue?: number | null;
  unitPriceDerived?: boolean;
  skuGenerated?: boolean;
  importOperationId?: string | null;
  isReturnedGoods?: boolean | null;
  documentChapter98HtsCode?: string | null;
  chapter98HtsCode?: string | null;
  chapter98ValidationStatus?: string | null;
  returnedGoodsStatus?: string | null;
  returnReason?: string | null;
  originalExportDate?: string | null;
  returnDate?: string | null;
  countryOfExport?: string | null;
  chapter98EligibilityStatus?: string | null;
  chapter98ReviewNotes?: string | null;
  chapter98ApprovalMethod?: string | null;
  chapter98HtsEdition?: string | null;
}

export interface ProductTotals {
  productCount: number;
  totalQuantity: number;
  totalDeclaredValue: number;
  currency: string;
}

export interface ProductListResponse {
  data: Product[];
  meta: ProductTotals;
}

export interface ProductResponse {
  data: Product;
  meta: ProductTotals;
}

const SKU_MAX_LENGTH = 64;

/**
 * Ensures shipment-unique SKUs. First occurrence keeps the base code;
 * later collisions get `#2`, `#3`, … (trimmed to max length).
 */
export function allocateUniqueSkus(
  desired: Array<string | null | undefined>,
  reserved: Iterable<string> = [],
): string[] {
  const used = new Set(
    [...reserved]
      .map((sku) => sku.trim().toLowerCase())
      .filter(Boolean),
  );

  return desired.map((raw) => {
    const base = String(raw ?? "").trim() || "SKU";
    let candidate = base.slice(0, SKU_MAX_LENGTH);
    let n = 2;
    while (used.has(candidate.toLowerCase())) {
      const suffix = `#${n}`;
      const maxBase = Math.max(1, SKU_MAX_LENGTH - suffix.length);
      candidate = `${base.slice(0, maxBase)}${suffix}`;
      n += 1;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}
