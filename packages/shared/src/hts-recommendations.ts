import { z } from "zod";

export const HTS_RECOMMENDATION_ALGORITHM_VERSION = "local-v5" as const;

export const HTS_CANDIDATE_LABELS = [
  "strong_candidate",
  "possible_candidate",
  "requires_more_information",
  "potentially_inconsistent",
  "weak_unrelated",
] as const;
export const htsCandidateLabelSchema = z.enum(HTS_CANDIDATE_LABELS);
export type HtsCandidateLabel = z.infer<typeof htsCandidateLabelSchema>;

export const HTS_RECOMMENDATION_RUN_STATUSES = [
  "pending",
  "completed",
  "failed",
  "outdated",
] as const;
export const htsRecommendationRunStatusSchema = z.enum(
  HTS_RECOMMENDATION_RUN_STATUSES,
);
export type HtsRecommendationRunStatus = z.infer<
  typeof htsRecommendationRunStatusSchema
>;

export const HTS_CANDIDATE_REVIEW_STATUSES = [
  "suggested",
  "flagged_for_research",
  "selected",
  "rejected",
  "confirmed",
] as const;
export const htsCandidateReviewStatusSchema = z.enum(
  HTS_CANDIDATE_REVIEW_STATUSES,
);
export type HtsCandidateReviewStatus = z.infer<
  typeof htsCandidateReviewStatusSchema
>;

/** Extra classification facts — separate from commercial invoice description. */
export const productClassificationAttributesSchema = z.object({
  material: z.string().trim().max(200).nullable().optional(),
  intendedUse: z.string().trim().max(400).nullable().optional(),
  productType: z.string().trim().max(200).nullable().optional(),
  technicalSpecs: z.string().trim().max(1000).nullable().optional(),
  capacityRaw: z.string().trim().max(80).nullable().optional(),
  capacityLiters: z.number().positive().nullable().optional(),
  dimensions: z.string().trim().max(200).nullable().optional(),
  weight: z.string().trim().max(80).nullable().optional(),
  composition: z.string().trim().max(400).nullable().optional(),
  powerRating: z.string().trim().max(120).nullable().optional(),
  isCompleteUnit: z.boolean().nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});
export type ProductClassificationAttributes = z.infer<
  typeof productClassificationAttributesSchema
>;

/** Phrases only returned when they appear verbatim in document text. */
const DOCUMENT_MATERIAL_PHRASES = [
  "stainless steel",
  "carbon steel",
  "aluminum",
  "aluminium",
  "brass",
  "copper",
  "nylon",
  "plastic",
  "rubber",
  "leather",
  "cotton",
  "glass",
  "wood",
  "steel",
  "iron",
] as const;

/**
 * Returns a material phrase only if it appears in the provided document text.
 * Does not invent materials that are not written on the document.
 */
export function inferMaterialFromDocumentText(
  text: string | null | undefined,
): string | null {
  const haystack = String(text ?? "").toLowerCase();
  if (!haystack.trim()) return null;
  for (const phrase of DOCUMENT_MATERIAL_PHRASES) {
    if (haystack.includes(phrase)) {
      return phrase;
    }
  }
  return null;
}

type ExtractedLineLike = {
  description?: string | null;
  productName?: string | null;
  commoditySpecification?: string | null;
  unitWeight?: string | null;
  documentHtsCode?: string | null;
  fdaReference?: string | null;
  sectionLabel?: string | null;
};

/**
 * Maps invoice line document fields into classification attributes for HTS matching.
 * Only copies values present on the line — never invents weight/HTS/material.
 * Product name is stored as productType for matching when a dedicated DB column
 * is also written on import.
 */
export function classificationAttributesFromExtractedLine(
  line: ExtractedLineLike,
): ProductClassificationAttributes {
  const productName = productNameFromExtractedLine(line);
  const commodity = productDescriptionFromExtractedLine(line) || null;
  const unitWeight = line.unitWeight?.trim() || null;
  const documentHts = line.documentHtsCode?.trim() || null;
  const material = inferMaterialFromDocumentText(
    [commodity, productName].filter(Boolean).join(" "),
  );

  const attrs: ProductClassificationAttributes = {};
  if (productName) attrs.productType = productName.slice(0, 200);
  // Keep technicalSpecs as the long description/commodity text when it differs
  // from the short product name — never overwrite name with description.
  if (
    commodity &&
    (!productName ||
      commodity.toLowerCase() !== productName.toLowerCase())
  ) {
    attrs.technicalSpecs = commodity.slice(0, 1000);
  }
  if (unitWeight) attrs.weight = unitWeight.slice(0, 80);
  if (material) attrs.material = material;
  const noteParts: string[] = [];
  if (documentHts) {
    noteParts.push(`Document HS Tariff: ${documentHts.slice(0, 40)}`);
    const lookup = documentHts.replace(/[^0-9A-Za-z]/g, "");
    if (lookup) noteParts.push(`Document HTS lookup: ${lookup.slice(0, 40)}`);
  }
  const fda = line.fdaReference?.trim();
  if (fda) {
    noteParts.push(`Document FDA#: ${fda.slice(0, 40)}`);
  }
  const section = line.sectionLabel?.trim();
  if (section) {
    noteParts.push(`Document section: ${section.slice(0, 40)}`);
  }
  if (noteParts.length > 0) {
    attrs.notes = noteParts.join(" | ").slice(0, 2000);
  }
  return productClassificationAttributesSchema.parse(attrs);
}

/** Short commercial name when present; does not fall back to description. */
export function productNameFromExtractedLine(
  line: ExtractedLineLike,
): string | null {
  const name = line.productName?.trim() || null;
  return name ? name.slice(0, 200) : null;
}

/**
 * Long product description / commodity text for persistence.
 * Prefers description/commodity over product name so the two fields stay distinct.
 * Falls back to product name only when no description exists (NOT NULL column).
 */
export function productDescriptionFromExtractedLine(
  line: ExtractedLineLike,
): string {
  const description =
    line.description?.trim() ||
    line.commoditySpecification?.trim() ||
    "";
  if (description) return description.slice(0, 2000);
  return (line.productName?.trim() || "").slice(0, 2000);
}

export const requestHtsRecommendationsSchema = z.object({
  description: z.string().trim().min(1).max(1000).optional(),
  attributes: productClassificationAttributesSchema.optional(),
  editionId: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  includeExpandable: z.boolean().optional(),
});
export type RequestHtsRecommendationsInput = z.infer<
  typeof requestHtsRecommendationsSchema
>;

export const bulkHtsRecommendationsSchema = z.object({
  productIds: z.array(z.string().min(1)).max(200).optional(),
  limitPerProduct: z.coerce.number().int().min(1).max(25).optional(),
  editionId: z.string().trim().min(1).optional(),
});
export type BulkHtsRecommendationsInput = z.infer<
  typeof bulkHtsRecommendationsSchema
>;

export const confirmHtsRecommendationSchema = z.object({
  recommendationRunId: z.string().min(1),
  candidateId: z.string().min(1),
  selectedHtsCode: z.string().trim().min(1).max(20),
  reviewNotes: z.string().trim().max(2000).nullable().optional(),
  applyToProduct: z.boolean().optional(),
  /** Only saves to verified library when true AND applyToProduct is true. Requires importToken. */
  saveToVerifiedLibrary: z.boolean().optional(),
  importToken: z.string().trim().min(1).max(200).optional(),
  cbpRulingNumbers: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  cbpRulingUrls: z.array(z.string().url().max(500)).max(10).optional(),
});
export type ConfirmHtsRecommendationInput = z.infer<
  typeof confirmHtsRecommendationSchema
>;

export const htsClassificationQuestionSchema = z.object({
  id: z.string(),
  attributeKey: z.string(),
  question: z.string(),
  reason: z.string(),
});
export type HtsClassificationQuestion = z.infer<
  typeof htsClassificationQuestionSchema
>;

export interface HtsRecommendationCandidate {
  id: string;
  recommendationRunId: string;
  htsEntryId: string;
  htsCode: string;
  officialDescription: string;
  hierarchicalDescription: string;
  classificationLevel: string;
  generalRate: string | null;
  specialRate: string | null;
  /** Retrieval similarity only — not legal classification confidence. */
  searchRelevanceScore: number;
  candidateLabel: HtsCandidateLabel;
  matchingAttributes: string[];
  missingAttributes: string[];
  conflictFlags: string[];
  recommendationReason: string;
  reviewStatus: HtsCandidateReviewStatus;
  officialSourceUrl: string | null;
  editionLabel: string;
}

export interface HtsProductUnderstandingView {
  mainProductType: string;
  primaryFunction: string;
  intendedUse: string | null;
  targetObject: string | null;
  explicitMaterial: string | null;
  inferredMaterialPossibilities: string[];
  categories: string[];
  missingCriticalInformation: string[];
  ambiguities: string[];
  explicitFacts: string[];
  inferredPossibilities: string[];
  isKitOrSet?: boolean;
  commercialModifiers?: string[];
  keywordRoles?: Array<{ token: string; role: string; note: string }>;
}

export interface HtsRecommendationRun {
  id: string;
  productId: string;
  shipmentId: string;
  htsEditionId: string;
  htsEditionLabel: string;
  searchQuery: string;
  inputAttributes: ProductClassificationAttributes;
  algorithmVersion: string;
  status: HtsRecommendationRunStatus;
  createdAt: string;
  questions: HtsClassificationQuestion[];
  /** Credible recommendations only (excludes weak/unrelated). */
  candidates: HtsRecommendationCandidate[];
  /** Lower-ranked retrieval hits kept for transparency, not recommended. */
  otherSearchResults: HtsRecommendationCandidate[];
  productUnderstanding: HtsProductUnderstandingView | null;
  disclaimer: string;
}

export interface HtsBulkRecommendationSummaryRow {
  productId: string;
  sku: string;
  description: string;
  currentHtsCode: string | null;
  recommendationRunId: string | null;
  topSuggestedHtsCode: string | null;
  additionalCandidateCount: number;
  matchingStatus: "completed" | "failed" | "skipped";
  requiresAdditionalInformation: boolean;
  autoApprovalStatus?: string | null;
}

export const HTS_RECOMMENDATION_DISCLAIMER =
  "Search Relevance Score measures text and attribute retrieval similarity against the imported USITC HTS dataset. It is not a legal classification determination or confidence percentage. A human reviewer must confirm any HTS code. Official reference: https://hts.usitc.gov/";

export function htsCandidateLabelDisplay(label: HtsCandidateLabel): string {
  switch (label) {
    case "strong_candidate":
      return "Strong Candidate";
    case "possible_candidate":
      return "Possible Candidate";
    case "requires_more_information":
      return "Requires More Information";
    case "potentially_inconsistent":
      return "Potentially Inconsistent";
    case "weak_unrelated":
      return "Weak / Unrelated";
    default:
      return label;
  }
}
