import { z } from "zod";

export const CBP_CROSS_SEARCH_URL = "https://rulings.cbp.gov/";
export const CBP_RULINGS_HUB_URL = "https://www.cbp.gov/trade/rulings";

/**
 * Automated CROSS retrieval is disabled by default.
 * Official site exposes https://rulings.cbp.gov/api but access from this
 * environment returned HTTP 403; Mode B must not invent scraping.
 */
export const CBP_CROSS_AUTOMATED_RETRIEVAL_ENABLED = false as const;

export const CBP_RULING_STATUSES = [
  "active_no_superseding_identified",
  "modified",
  "revoked",
  "superseded",
  "historical_requires_verification",
  "unknown_status",
] as const;
export const cbpRulingStatusSchema = z.enum(CBP_RULING_STATUSES);
export type CbpRulingStatus = z.infer<typeof cbpRulingStatusSchema>;

export const CBP_RULING_RELATIONSHIP_TYPES = [
  "modifies",
  "modified_by",
  "revokes",
  "revoked_by",
  "supersedes",
  "superseded_by",
  "related",
] as const;
export const cbpRulingRelationshipTypeSchema = z.enum(
  CBP_RULING_RELATIONSHIP_TYPES,
);
export type CbpRulingRelationshipType = z.infer<
  typeof cbpRulingRelationshipTypeSchema
>;

export const CBP_RULING_SIMILARITY_LABELS = [
  "highly_comparable_facts",
  "potentially_comparable",
  "material_differences_identified",
  "insufficient_information",
  "not_comparable",
] as const;
export const cbpRulingSimilarityLabelSchema = z.enum(
  CBP_RULING_SIMILARITY_LABELS,
);
export type CbpRulingSimilarityLabel = z.infer<
  typeof cbpRulingSimilarityLabelSchema
>;

export const importCbpRulingSchema = z.object({
  rulingNumber: z.string().trim().min(2).max(40),
  rulingDate: z.string().trim().max(40).nullable().optional(),
  officialUrl: z.string().url().max(500).nullable().optional(),
  productDescription: z.string().trim().min(1).max(4000),
  productType: z.string().trim().max(200).nullable().optional(),
  materials: z.string().trim().max(1000).nullable().optional(),
  intendedUse: z.string().trim().max(1000).nullable().optional(),
  technicalCharacteristics: z.string().trim().max(2000).nullable().optional(),
  htsCode: z.string().trim().max(20).nullable().optional(),
  reasoning: z.string().trim().max(8000).nullable().optional(),
  legalReferences: z.string().trim().max(2000).nullable().optional(),
  status: cbpRulingStatusSchema.optional().default("unknown_status"),
  statusNotes: z.string().trim().max(1000).nullable().optional(),
  importToken: z.string().trim().min(1).max(200),
  relatedRulings: z
    .array(
      z.object({
        relatedRulingNumber: z.string().trim().min(2).max(40),
        relationshipType: cbpRulingRelationshipTypeSchema,
        sourceReference: z.string().trim().max(500).nullable().optional(),
      }),
    )
    .max(20)
    .optional(),
});
export type ImportCbpRulingInput = z.infer<typeof importCbpRulingSchema>;

export const searchCbpRulingsSchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  htsCode: z.string().trim().min(1).max(20).optional(),
  status: cbpRulingStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type SearchCbpRulingsInput = z.infer<typeof searchCbpRulingsSchema>;

export const cbpRulingSchema = z.object({
  id: z.string(),
  rulingNumber: z.string(),
  rulingDate: z.string().nullable(),
  officialUrl: z.string().nullable(),
  productDescription: z.string(),
  productType: z.string().nullable(),
  materials: z.string().nullable(),
  intendedUse: z.string().nullable(),
  technicalCharacteristics: z.string().nullable(),
  htsCode: z.string().nullable(),
  reasoning: z.string().nullable(),
  legalReferences: z.string().nullable(),
  status: cbpRulingStatusSchema,
  statusNotes: z.string().nullable(),
  lastVerifiedAt: z.string().nullable(),
  sourceMode: z.enum(["manual", "automated_disabled", "automated"]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CbpRuling = z.infer<typeof cbpRulingSchema>;

export function cbpRulingStatusDisplay(status: CbpRulingStatus): string {
  switch (status) {
    case "active_no_superseding_identified":
      return "Active / No Superseding Decision Identified";
    case "modified":
      return "Modified";
    case "revoked":
      return "Revoked";
    case "superseded":
      return "Superseded";
    case "historical_requires_verification":
      return "Historical / Requires Verification";
    case "unknown_status":
      return "Unknown Status";
    default:
      return status;
  }
}

export function cbpRulingSimilarityDisplay(
  label: CbpRulingSimilarityLabel,
): string {
  switch (label) {
    case "highly_comparable_facts":
      return "Highly Comparable Facts";
    case "potentially_comparable":
      return "Potentially Comparable";
    case "material_differences_identified":
      return "Material Differences Identified";
    case "insufficient_information":
      return "Insufficient Information";
    case "not_comparable":
      return "Not Comparable";
    default:
      return label;
  }
}

export function normalizeRulingNumber(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, "");
}

export function buildCrossRulingUrl(rulingNumber: string): string {
  return `https://rulings.cbp.gov/ruling/${encodeURIComponent(
    normalizeRulingNumber(rulingNumber),
  )}`;
}
