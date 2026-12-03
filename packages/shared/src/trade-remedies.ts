import { z } from "zod";

export const TARIFF_MEASURE_TYPES = [
  "chapter_99",
  "section_301",
  "section_232",
  "other_additional",
] as const;
export const tariffMeasureTypeSchema = z.enum(TARIFF_MEASURE_TYPES);
export type TariffMeasureType = z.infer<typeof tariffMeasureTypeSchema>;

export const TARIFF_DATA_STATUSES = [
  "current",
  "historical",
  "superseded",
  "unverified",
] as const;
export const tariffDataStatusSchema = z.enum(TARIFF_DATA_STATUSES);
export type TariffDataStatus = z.infer<typeof tariffDataStatusSchema>;

export const APPLICABILITY_STATUSES = [
  "potentially_applicable",
  "applicable_verified",
  "not_applicable_verified",
  "requires_additional_information",
  "requires_manual_review",
  "reference_data_unavailable",
] as const;
export const applicabilityStatusSchema = z.enum(APPLICABILITY_STATUSES);
export type ApplicabilityStatus = z.infer<typeof applicabilityStatusSchema>;

export const ADCVD_CASE_TYPES = ["AD", "CVD", "AD_CVD"] as const;
export const adcvdCaseTypeSchema = z.enum(ADCVD_CASE_TYPES);
export type AdcvdCaseType = z.infer<typeof adcvdCaseTypeSchema>;

export const ADCVD_ORDER_STATUSES = [
  "investigation",
  "order",
  "administrative_review",
  "revoked",
  "unknown",
] as const;
export const adcvdOrderStatusSchema = z.enum(ADCVD_ORDER_STATUSES);
export type AdcvdOrderStatus = z.infer<typeof adcvdOrderStatusSchema>;

export const ADCVD_SCOPE_REVIEW_STATUSES = [
  "not_started",
  "potential_exposure",
  "requires_manual_review",
  "in_scope_confirmed",
  "out_of_scope_confirmed",
  "insufficient_information",
] as const;
export const adcvdScopeReviewStatusSchema = z.enum(ADCVD_SCOPE_REVIEW_STATUSES);
export type AdcvdScopeReviewStatus = z.infer<
  typeof adcvdScopeReviewStatusSchema
>;

export const importTariffMeasureSchema = z.object({
  measureType: tariffMeasureTypeSchema,
  officialIdentifier: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(2000),
  countryScope: z.string().trim().max(200).nullable().optional(),
  htsScope: z.string().trim().max(500).nullable().optional(),
  legalConditions: z.string().trim().max(4000).nullable().optional(),
  effectiveFrom: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  effectiveTo: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  publicationDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  rawRateExpression: z.string().trim().max(500).nullable().optional(),
  sourceUrl: z.string().trim().url(),
  sourceDocument: z.string().trim().max(500).nullable().optional(),
  dataStatus: tariffDataStatusSchema.default("unverified"),
  exclusionNotes: z.string().trim().max(4000).nullable().optional(),
  cumulativeTreatment: z
    .enum(["unknown", "cumulative", "alternative", "exception"])
    .default("unknown"),
  /** Local MVP gate — not production auth. */
  importToken: z.string().trim().min(1).optional(),
});
export type ImportTariffMeasureInput = z.infer<typeof importTariffMeasureSchema>;

export const importTariffMeasuresBatchSchema = z.object({
  measures: z.array(importTariffMeasureSchema.omit({ importToken: true })).min(1),
  importToken: z.string().trim().min(1),
});
export type ImportTariffMeasuresBatchInput = z.infer<
  typeof importTariffMeasuresBatchSchema
>;

export const reviewProductTariffSchema = z.object({
  tariffMeasureId: z.string().trim().min(1),
  applicabilityStatus: applicabilityStatusSchema,
  evidenceReference: z.string().trim().min(1).max(1000).optional().nullable(),
  notes: z.string().trim().max(4000).nullable().optional(),
  entryDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  htsCode: z.string().trim().max(20).nullable().optional(),
  originCountry: z.string().trim().max(100).nullable().optional(),
});
export type ReviewProductTariffInput = z.infer<typeof reviewProductTariffSchema>;

export const importAdcvdCaseSchema = z.object({
  caseNumber: z.string().trim().min(1).max(80),
  caseType: adcvdCaseTypeSchema,
  country: z.string().trim().min(1).max(100),
  productDescription: z.string().trim().min(1).max(2000),
  scopeText: z.string().trim().min(1).max(8000),
  orderStatus: adcvdOrderStatusSchema.default("unknown"),
  effectiveDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  htsReferences: z.string().trim().max(1000).nullable().optional(),
  sourceUrl: z.string().trim().url(),
  sourceDocument: z.string().trim().max(500).nullable().optional(),
  cashDepositNotes: z.string().trim().max(2000).nullable().optional(),
  importToken: z.string().trim().min(1).optional(),
});
export type ImportAdcvdCaseInput = z.infer<typeof importAdcvdCaseSchema>;

export const importAdcvdCasesBatchSchema = z.object({
  cases: z.array(importAdcvdCaseSchema.omit({ importToken: true })).min(1),
  importToken: z.string().trim().min(1),
});
export type ImportAdcvdCasesBatchInput = z.infer<
  typeof importAdcvdCasesBatchSchema
>;

export const reviewProductAdcvdSchema = z.object({
  adcvdCaseId: z.string().trim().min(1),
  producer: z.string().trim().max(200).nullable().optional(),
  exporter: z.string().trim().max(200).nullable().optional(),
  manufacturer: z.string().trim().max(200).nullable().optional(),
  scopeReviewStatus: adcvdScopeReviewStatusSchema,
  reviewNotes: z.string().trim().max(4000).nullable().optional(),
  supportingEvidence: z.string().trim().max(2000).nullable().optional(),
  entryDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});
export type ReviewProductAdcvdInput = z.infer<typeof reviewProductAdcvdSchema>;

export interface TariffMeasure {
  id: string;
  measureType: TariffMeasureType;
  officialIdentifier: string;
  description: string;
  countryScope: string | null;
  htsScope: string | null;
  legalConditions: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  publicationDate: string | null;
  rawRateExpression: string | null;
  sourceUrl: string;
  sourceDocument: string | null;
  verifiedAt: string | null;
  dataStatus: TariffDataStatus;
  exclusionNotes: string | null;
  cumulativeTreatment: "unknown" | "cumulative" | "alternative" | "exception";
  retrievedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProductTariffReview {
  id: string;
  shipmentId: string;
  productId: string;
  tariffMeasureId: string;
  applicabilityStatus: ApplicabilityStatus;
  evidenceReference: string | null;
  notes: string | null;
  htsCode: string | null;
  htsEditionId: string | null;
  originCountry: string | null;
  entryDate: string | null;
  reviewVersion: number;
  reviewedAt: string | null;
  isStale: boolean;
  createdAt: string;
  updatedAt: string;
  measure?: TariffMeasure;
}

export interface AdcvdCase {
  id: string;
  caseNumber: string;
  caseType: AdcvdCaseType;
  country: string;
  productDescription: string;
  scopeText: string;
  orderStatus: AdcvdOrderStatus;
  effectiveDate: string | null;
  htsReferences: string | null;
  sourceUrl: string;
  sourceDocument: string | null;
  cashDepositNotes: string | null;
  sourceVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProductAdcvdReview {
  id: string;
  productId: string;
  shipmentId: string;
  adcvdCaseId: string;
  producer: string | null;
  exporter: string | null;
  manufacturer: string | null;
  scopeReviewStatus: AdcvdScopeReviewStatus;
  reviewNotes: string | null;
  supportingEvidence: string | null;
  entryDate: string | null;
  reviewVersion: number;
  reviewedAt: string | null;
  isStale: boolean;
  createdAt: string;
  updatedAt: string;
  adcvdCase?: AdcvdCase;
}

export interface AdditionalTariffFinding {
  measure: TariffMeasure;
  applicabilityStatus: ApplicabilityStatus;
  reasons: string[];
  missingInformation: string[];
  latestReview: ProductTariffReview | null;
}

export interface ProductAdditionalTariffsPayload {
  product: {
    id: string;
    shipmentId: string;
    sku: string;
    description: string;
    htsCode: string | null;
    countryOfOrigin: string;
  };
  entryDate: string | null;
  htsEditionLabel: string | null;
  classificationConfirmed: boolean;
  findings: AdditionalTariffFinding[];
  chapter99Candidates: Array<{
    htsCode: string;
    description: string;
    generalRate: string | null;
    editionLabel: string;
  }>;
  warnings: string[];
  disclaimer: string;
}

export interface ProductAdcvdPayload {
  product: {
    id: string;
    shipmentId: string;
    sku: string;
    description: string;
    htsCode: string | null;
    countryOfOrigin: string;
  };
  potentialCases: Array<{
    adcvdCase: AdcvdCase;
    matchReasons: string[];
    scopeReviewStatus: AdcvdScopeReviewStatus;
    latestReview: ProductAdcvdReview | null;
    message: string;
  }>;
  missingInformation: string[];
  warnings: string[];
  disclaimer: string;
}

export interface TradeRemediesShipmentSummary {
  totalProducts: number;
  productsRequiringAdditionalTariffReview: number;
  verifiedAdditionalMeasures: number;
  potentialAdcvdCases: number;
  unresolvedFindings: number;
  reviewedProducts: number;
  products: Array<{
    productId: string;
    sku: string;
    htsCode: string | null;
    countryOfOrigin: string;
    baseDutyAmount: number | null;
    additionalTariffStatus: string;
    adcvdStatus: string;
    reviewStatus: string;
  }>;
  disclaimer: string;
}

export const TRADE_REMEDY_DISCLAIMER =
  "Additional tariff and AD/CVD findings are research aids. An HTS or country match is not proof of legal applicability. Scope language, effective dates, exclusions, and official Commerce/CBP instructions control. Unverified measures are never added to duty totals.";

export const ADCVD_DISCLAIMER =
  "AD/CVD exposure screening uses manually verified case records. HTS references in an order do not determine scope. Producer/exporter-specific rates are never applied automatically when parties are unknown. Absence of a stored case is not proof that no order applies.";

export function applicabilityStatusLabel(status: ApplicabilityStatus) {
  switch (status) {
    case "potentially_applicable":
      return "Potentially Applicable";
    case "applicable_verified":
      return "Applicable — Verified";
    case "not_applicable_verified":
      return "Not Applicable — Verified";
    case "requires_additional_information":
      return "Requires Additional Information";
    case "requires_manual_review":
      return "Requires Manual Review";
    case "reference_data_unavailable":
      return "Reference Data Unavailable";
    default:
      return status;
  }
}

export function tariffMeasureTypeLabel(type: TariffMeasureType) {
  switch (type) {
    case "chapter_99":
      return "Chapter 99";
    case "section_301":
      return "Section 301";
    case "section_232":
      return "Section 232";
    case "other_additional":
      return "Other Additional Measure";
    default:
      return type;
  }
}

export function adcvdScopeReviewStatusLabel(status: AdcvdScopeReviewStatus) {
  switch (status) {
    case "not_started":
      return "Not Started";
    case "potential_exposure":
      return "Potential Exposure";
    case "requires_manual_review":
      return "Requires Manual Review";
    case "in_scope_confirmed":
      return "In Scope — Confirmed";
    case "out_of_scope_confirmed":
      return "Out of Scope — Confirmed";
    case "insufficient_information":
      return "Insufficient Information";
    default:
      return status;
  }
}
