import { z } from "zod";

export const HTS_VALIDATION_STATUSES = [
  "valid_reference_code",
  "invalid_format",
  "code_not_found",
  "missing_hts_code",
  "needs_classification_review",
  "reference_data_unavailable",
] as const;
export const htsValidationStatusSchema = z.enum(HTS_VALIDATION_STATUSES);
export type HtsValidationStatus = z.infer<typeof htsValidationStatusSchema>;

export const HTS_REVIEW_STATUSES = [
  "draft",
  "flagged",
  "confirmed",
] as const;
export const htsReviewStatusSchema = z.enum(HTS_REVIEW_STATUSES);
export type HtsReviewStatus = z.infer<typeof htsReviewStatusSchema>;

export const HTS_CLASSIFICATION_LEVELS = [
  "chapter",
  "heading",
  "subheading",
  "tariff_line",
  "statistical",
  "other",
] as const;
export const htsClassificationLevelSchema = z.enum(HTS_CLASSIFICATION_LEVELS);
export type HtsClassificationLevel = z.infer<
  typeof htsClassificationLevelSchema
>;

export const htsSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  code: z.string().trim().min(1).max(20).optional(),
  description: z.string().trim().min(1).max(200).optional(),
  heading: z.string().trim().min(1).max(10).optional(),
  subheading: z.string().trim().min(1).max(15).optional(),
  editionId: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type HtsSearchQuery = z.infer<typeof htsSearchQuerySchema>;

export const HTS_IMPORT_STATUSES = [
  "pending",
  "completed",
  "partial",
  "failed",
] as const;
export const htsImportStatusSchema = z.enum(HTS_IMPORT_STATUSES);
export type HtsImportStatus = z.infer<typeof htsImportStatusSchema>;

export const importHtsReferenceSchema = z.object({
  editionLabel: z.string().trim().min(1).max(120),
  revisionNumber: z.string().trim().max(40).optional().nullable(),
  publicationDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Publication date must be YYYY-MM-DD")
    .optional()
    .nullable(),
  source: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .default("USITC Harmonized Tariff Schedule"),
  sourceUrl: z.string().trim().url().optional().nullable(),
  sourceFilename: z.string().trim().max(260).optional().nullable(),
  effectiveFrom: z.string().trim().optional().nullable(),
  effectiveTo: z.string().trim().optional().nullable(),
  /** Activate this edition after a successful import. */
  activateOnImport: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional()
    .transform((value) => {
      if (value === undefined) return true;
      if (typeof value === "boolean") return value;
      return value === "true" || value === "1";
    }),
  /**
   * When true, persist imports that contain rejected rows as partial.
   * Without confirmation, partial parses are rejected before writing.
   */
  confirmPartialImport: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional()
    .transform((value) => {
      if (value === undefined) return false;
      if (typeof value === "boolean") return value;
      return value === "true" || value === "1";
    }),
  /** Local MVP gate — not production auth. */
  importToken: z.string().trim().min(1).optional(),
});
export type ImportHtsReferenceInput = z.infer<typeof importHtsReferenceSchema>;

export const createHtsReviewSchema = z.object({
  selectedHtsCode: z.string().trim().min(1).max(20).nullable().optional(),
  reviewNotes: z.string().trim().max(2000).nullable().optional(),
  reviewStatus: htsReviewStatusSchema.optional(),
  flagForAdditionalReview: z.boolean().optional(),
});
export type CreateHtsReviewInput = z.infer<typeof createHtsReviewSchema>;

export const updateHtsReviewSchema = z.object({
  selectedHtsCode: z.string().trim().min(1).max(20).nullable().optional(),
  reviewNotes: z.string().trim().max(2000).nullable().optional(),
  reviewStatus: htsReviewStatusSchema.optional(),
  flagForAdditionalReview: z.boolean().optional(),
  applySelectedCodeToProduct: z.boolean().optional(),
});
export type UpdateHtsReviewInput = z.infer<typeof updateHtsReviewSchema>;

export interface HtsEdition {
  id: string;
  editionLabel: string;
  revisionNumber: string | null;
  publicationDate: string | null;
  source: string;
  sourceUrl: string | null;
  sourceFilename: string | null;
  fileFormat: "json" | "csv" | null;
  fileChecksum: string | null;
  importStatus: HtsImportStatus;
  isActive: boolean;
  rejectedCount: number;
  warningCount: number;
  importWarnings: string[];
  effectiveFrom: string | null;
  effectiveTo: string | null;
  importedAt: string;
  codeCount: number;
}

export interface HtsReferenceCode {
  id: string;
  editionId: string;
  htsCode: string;
  normalizedCode: string;
  parentCode: string | null;
  statisticalSuffix: string | null;
  description: string;
  indent: number | null;
  classificationLevel: HtsClassificationLevel;
  unitOfQuantity: string | null;
  generalRate: string | null;
  specialRate: string | null;
  column2Rate: string | null;
  quotaQuantity: string | null;
  additionalDuties: string | null;
  editionLabel: string;
  source: string;
  publicationDate: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
}

export interface HtsValidationResult {
  status: HtsValidationStatus;
  message: string;
  normalizedCode: string | null;
  reference: HtsReferenceCode | null;
  /** True when the code exists in reference data — not proof of correct classification. */
  existsInReference: boolean;
  consistencyNotes: string[];
}

export interface HtsClassificationReview {
  id: string;
  productId: string;
  shipmentId: string;
  originalHtsCode: string | null;
  selectedHtsCode: string | null;
  validationStatus: HtsValidationStatus;
  reviewStatus: HtsReviewStatus;
  reviewNotes: string | null;
  flaggedForAdditionalReview: boolean;
  referenceEditionId: string | null;
  referenceEditionLabel: string | null;
  confirmedAt: string | null;
  reviewerIdentifier: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HtsProductReviewPayload {
  product: {
    id: string;
    shipmentId: string;
    sku: string;
    description: string;
    countryOfOrigin: string;
    htsCode: string | null;
    quantity: number;
    unitOfMeasure: string;
    unitPrice: number;
    currency: string;
    sourceDocumentId: string | null;
    sourceDocumentFilename: string | null;
  };
  validation: HtsValidationResult;
  latestReview: HtsClassificationReview | null;
  reviewHistory: HtsClassificationReview[];
  disclaimer: string;
}

export interface HtsShipmentSummary {
  totalProducts: number;
  withHtsCodes: number;
  missingHtsCodes: number;
  invalidReferenceCodes: number;
  needsReview: number;
  confirmedClassifications: number;
  referenceEdition: HtsEdition | null;
  referenceDataAvailable: boolean;
  products: Array<{
    productId: string;
    sku: string;
    description: string;
    htsCode: string | null;
    officialDescription: string | null;
    validationStatus: HtsValidationStatus;
    reviewStatus: HtsReviewStatus | null;
    flaggedForAdditionalReview: boolean;
    latestReviewId: string | null;
  }>;
}

export interface HtsEditionListResponse {
  data: HtsEdition[];
}

export interface HtsSearchResponse {
  data: HtsReferenceCode[];
  meta: {
    edition: HtsEdition | null;
    referenceDataAvailable: boolean;
  };
}

export interface HtsCodeResponse {
  data: HtsReferenceCode | null;
  meta: {
    validation: HtsValidationResult;
  };
}

export interface HtsImportSummary {
  editionName: string;
  publicationDate: string | null;
  source: string;
  sourceUrl: string | null;
  sourceFilename: string | null;
  fileFormat: "json" | "csv" | null;
  fileChecksum: string;
  totalEntriesImported: number;
  rejectedRecords: number;
  importWarnings: string[];
  importStatus: HtsImportStatus;
  alreadyImported: boolean;
  activated: boolean;
}

export interface HtsImportResponse {
  data: {
    edition: HtsEdition;
    importedCount: number;
    summary: HtsImportSummary;
  };
}

export interface HtsProductReviewResponse {
  data: HtsProductReviewPayload;
}

export interface HtsReviewResponse {
  data: HtsClassificationReview;
}

export interface HtsShipmentSummaryResponse {
  data: HtsShipmentSummary;
}

export function htsValidationStatusLabel(status: HtsValidationStatus) {
  switch (status) {
    case "valid_reference_code":
      return "Valid Reference Code";
    case "invalid_format":
      return "Invalid Format";
    case "code_not_found":
      return "Code Not Found";
    case "missing_hts_code":
      return "Missing HTS Code";
    case "needs_classification_review":
      return "Needs Classification Review";
    case "reference_data_unavailable":
      return "Reference Data Unavailable";
    default:
      return status;
  }
}

export function htsReviewStatusLabel(status: HtsReviewStatus) {
  switch (status) {
    case "draft":
      return "Draft";
    case "flagged":
      return "Flagged for Review";
    case "confirmed":
      return "Confirmed";
    default:
      return status;
  }
}

export function htsClassificationLevelLabel(level: HtsClassificationLevel) {
  switch (level) {
    case "chapter":
      return "Chapter";
    case "heading":
      return "Heading";
    case "subheading":
      return "Subheading";
    case "tariff_line":
      return "Tariff Line";
    case "statistical":
      return "Statistical";
    default:
      return "Other";
  }
}

/** Strip punctuation for comparisons; keep digits only. */
export function normalizeHtsCode(value: string | null | undefined): string | null {
  if (value == null) return null;
  const digits = value.replace(/[^\d]/g, "");
  return digits.length > 0 ? digits : null;
}

/**
 * Accept common HTS display formats such as 8528.52.00 or 85285200.
 * This checks format only — not legal classification correctness.
 */
export function isValidHtsFormat(value: string | null | undefined): boolean {
  if (value == null || !value.trim()) return false;
  const trimmed = value.trim();
  if (!/^[\d.]+$/.test(trimmed)) return false;
  const digits = normalizeHtsCode(trimmed);
  if (!digits) return false;
  return digits.length >= 4 && digits.length <= 10 && digits.length % 2 === 0;
}

export function classifyHtsLevel(
  normalizedDigits: string,
  indent: number | null,
): HtsClassificationLevel {
  if (normalizedDigits.length <= 2) return "chapter";
  if (normalizedDigits.length === 4) return "heading";
  if (normalizedDigits.length === 6) return "subheading";
  if (normalizedDigits.length === 8) return "tariff_line";
  if (normalizedDigits.length === 10) return "statistical";
  if (indent != null && indent <= 0) return "heading";
  return "other";
}

export function formatHtsCodeDisplay(normalizedDigits: string | null): string | null {
  if (!normalizedDigits) return null;
  if (normalizedDigits.length <= 4) return normalizedDigits;
  if (normalizedDigits.length === 6) {
    return `${normalizedDigits.slice(0, 4)}.${normalizedDigits.slice(4)}`;
  }
  if (normalizedDigits.length === 8) {
    return `${normalizedDigits.slice(0, 4)}.${normalizedDigits.slice(4, 6)}.${normalizedDigits.slice(6)}`;
  }
  if (normalizedDigits.length === 10) {
    return `${normalizedDigits.slice(0, 4)}.${normalizedDigits.slice(4, 6)}.${normalizedDigits.slice(6, 8)}.${normalizedDigits.slice(8)}`;
  }
  return normalizedDigits;
}

export const HTS_CLASSIFICATION_DISCLAIMER =
  "A valid HTS reference code confirms the code exists in the selected USITC edition. It does not prove that the product is correctly classified for a specific import. Classification decisions require human review.";
